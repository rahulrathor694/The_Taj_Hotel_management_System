// Each test process uses its own embedded database; never a hotel connection.
process.env.NODE_ENV = 'test';
process.env.DB_ENGINE = 'postgres';
process.env.LOCAL_DATABASE_PATH = ':memory:';
process.env.DATABASE_URL = '';
process.env.POSTGRES_URL = '';
process.env.VERCEL = '';
process.env.SECURE_COOKIES = 'false';
process.env.EMAIL_VERIFICATION = 'false';
process.env.SECRET_KEY = 'operations-regression-test-only-session-secret';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const db = require('../src/config/database');
const operations = require('../src/services/operationsService');
const tasks = require('../src/services/taskService');
const support = require('../src/services/supportOperationsService');
let admin, employee, guest, booking, service;

describe('Operational redesign regressions', { concurrency:false }, () => {
  before(async () => {
    await db.pool.embedded.exec(fs.readFileSync(path.resolve(__dirname,'../database/schema_postgres.sql'),'utf8'));
    await require('../src/scripts/upgradeDb').upgradeDatabase();
    await db.query("INSERT INTO users(email,password,full_name,role) VALUES ('admin@ops.test','unused','Operations Admin','ADMIN')");
    await db.query("INSERT INTO users(email,password,full_name,role) VALUES ('staff@ops.test','unused','Housekeeping Employee','STAFF')");
    admin=await db.queryOne("SELECT * FROM users WHERE email='admin@ops.test'");
    employee=await db.queryOne("SELECT * FROM users WHERE email='staff@ops.test'");
    await db.query("INSERT INTO staff(user_id,department) VALUES (?,'HOUSEKEEPING')",[employee.id]);
    employee.staffProfile={department:'HOUSEKEEPING'};
    employee.grants=[{code:'services.view',scope:'assigned'},{code:'services.update',scope:'assigned'}];
    await db.query("INSERT INTO users(email,password,full_name,role) VALUES ('guest@ops.test','unused','Operations Guest','CUSTOMER')");
    guest=await db.queryOne("SELECT * FROM users WHERE email='guest@ops.test'");
    const rt=await db.query("INSERT INTO room_types(name,description,price,capacity) VALUES ('Operational room','Isolated regression test',2000,2)");
    const room=await db.query("INSERT INTO rooms(number,room_type_id,status) VALUES ('OPS-101',?,'OCCUPIED')",[rt.insertId]);
    const stay=await db.query("INSERT INTO bookings(reference,customer_id,room_id,check_in,check_out,status) VALUES ('OPS-SERVICE',?,?,'2027-03-01','2027-03-04','CHECKED_IN')",[guest.id,room.insertId]);
    booking=await db.queryOne('SELECT * FROM bookings WHERE id=?',[stay.insertId]);
    const svc=await db.query("INSERT INTO services(name,price) VALUES ('Laundry bag',100)");
    service=await db.queryOne('SELECT * FROM services WHERE id=?',[svc.insertId]);
  });
  after(async()=>db.pool.end());

  it('modifies a shift while rejecting overlap and unauthorized employees',async()=>{
    await operations.assignShift(admin,{user_id:employee.id,starts_at:'2027-03-01T08:00',ends_at:'2027-03-01T16:00',note:'Morning'});
    await operations.assignShift(admin,{user_id:employee.id,starts_at:'2027-03-01T16:00',ends_at:'2027-03-01T23:00',note:'Evening'});
    const shifts=await db.query('SELECT * FROM shifts ORDER BY id');
    await assert.rejects(operations.modifyShift(admin,{shift_id:shifts[0].id,starts_at:'2027-03-01T09:00',ends_at:'2027-03-01T17:00'}),e=>e.status===409);
    await assert.rejects(operations.modifyShift(employee,{shift_id:shifts[0].id,starts_at:'2027-03-01T09:00',ends_at:'2027-03-01T15:00'}),e=>e.status===403);
    await operations.modifyShift(admin,{shift_id:shifts[0].id,starts_at:'2027-03-01T09:00',ends_at:'2027-03-01T15:00',note:'Adjusted'});
    assert.equal((await db.queryOne('SELECT note FROM shifts WHERE id=?',[shifts[0].id])).note,'Adjusted');
  });

  it('rejects assigning or moving a shift onto approved leave using hotel dates',async()=>{
    await db.query("INSERT INTO leave_requests(user_id,starts_on,ends_on,reason,status) VALUES (?,'2027-03-02','2027-03-02','Approved leave','APPROVED')",[employee.id]);
    await assert.rejects(operations.assignShift(admin,{user_id:employee.id,starts_at:'2027-03-02T00:30',ends_at:'2027-03-02T08:00'}),e=>e.status===409);
    const shift=await db.queryOne('SELECT id FROM shifts ORDER BY id LIMIT 1');
    await assert.rejects(operations.modifyShift(admin,{shift_id:shift.id,starts_at:'2027-03-02T00:30',ends_at:'2027-03-02T08:00'}),e=>e.status===409);
  });

  it('preserves completion notes through inspection and audits task reassignment',async()=>{
    const result=await db.query("INSERT INTO tasks(kind,title,status) VALUES ('HOUSEKEEPING','Public area checklist','OPEN')");
    await tasks.assignTask(result.insertId,employee.id,admin);
    await tasks.updateTask(result.insertId,'IN_PROGRESS',admin);
    await assert.rejects(tasks.updateTask(result.insertId,'DONE',admin,''),e=>e.status===400);
    await tasks.updateTask(result.insertId,'DONE',admin,'Floors cleaned; safety checked.');
    await tasks.updateTask(result.insertId,'INSPECTED',admin);
    assert.equal((await db.queryOne('SELECT resolution FROM task_details WHERE task_id=?',[result.insertId])).resolution,'Floors cleaned; safety checked.');
    assert.ok(await db.queryOne("SELECT id FROM activity_logs WHERE action LIKE ?",[`Task ${result.insertId}: assigned employee %`]));
  });

  it('creates a real service request once and posts its charge only on authorized completion',async()=>{
    const body={booking:booking.id,service:service.id,quantity:2,department:'HOUSEKEEPING',employee:employee.id,priority:'HIGH',note:'Two laundry bags',request_key:support.newKey()};
    const id=await support.createService(admin,body);
    assert.equal(await support.createService(admin,body),id);
    assert.equal(Number((await db.queryOne('SELECT COUNT(*) AS n FROM service_orders')).n),1);
    const viewer={...employee,grants:[{code:'services.view',scope:'assigned'}]};
    await assert.rejects(support.updateCase(viewer,'SERVICE',id,{status:'IN_PROGRESS'}),e=>e.status===403);
    let statement=await require('../src/services/billingService').statement(booking.id);
    assert.equal(Number(statement.subtotal),0);
    await assert.rejects(support.updateCase(employee,'SERVICE',id,{status:'DELIVERED'}),e=>e.status===409);
    await support.updateCase(employee,'SERVICE',id,{status:'IN_PROGRESS',internal_notes:'Laundry accepted'});
    await support.updateCase(employee,'SERVICE',id,{status:'DELIVERED',internal_notes:'Delivered clean laundry'});
    statement=await require('../src/services/billingService').statement(booking.id);
    assert.equal(Number(statement.subtotal),200);
    await assert.rejects(support.updateCase(admin,'SERVICE',id,{case_action:'reopen'}),e=>e.status===409);
    const history=await db.query('SELECT * FROM service_request_history WHERE service_order_id=?',[id]);
    assert.equal(history.length,3);
  });

  it('enforces service ownership and validates assignment and closed bookings',async()=>{
    const body={booking:booking.id,service:service.id,quantity:1,department:'RECEPTION',employee:employee.id,request_key:support.newKey()};
    await assert.rejects(support.createService(admin,body),e=>e.status===400);
    const unassigned=await support.createService(admin,{...body,department:'HOUSEKEEPING',employee:'',request_key:support.newKey()});
    await assert.rejects(support.updateCase(employee,'SERVICE',unassigned,{status:'IN_PROGRESS'}),e=>e.status===403);
    assert.equal((await support.list(employee,'SERVICE')).records.length,1);
    const invalid={...body,quantity:0,request_key:support.newKey()};
    await assert.rejects(support.createService(admin,invalid),e=>e.status===400);
    await db.query("UPDATE bookings SET status='CHECKED_OUT' WHERE id=?",[booking.id]);
    await assert.rejects(support.createService(admin,{...body,department:'HOUSEKEEPING',employee:'',request_key:support.newKey()}),e=>e.status===409);
    await db.query("UPDATE bookings SET status='CHECKED_IN' WHERE id=?",[booking.id]);
  });

  it('requires resolution and escalation notes and retains complaint history on reopening',async()=>{
    const result=await db.query("INSERT INTO complaints(customer_id,booking_id,subject,details) VALUES (?,?,'Noise concern','Noise outside the room')",[guest.id,booking.id]);
    await assert.rejects(support.updateCase(admin,'COMPLAINT',result.insertId,{status:'RESOLVED'}),e=>e.status===400);
    await assert.rejects(support.updateCase(admin,'COMPLAINT',result.insertId,{case_action:'escalate'}),e=>e.status===400);
    await support.updateCase(admin,'COMPLAINT',result.insertId,{status:'IN_PROGRESS',department:'HOUSEKEEPING',employee:employee.id,priority:'HIGH',internal_notes:'Supervisor requested',case_action:'escalate'});
    assert.ok((await db.queryOne('SELECT escalated_at FROM complaint_details WHERE complaint_id=?',[result.insertId])).escalated_at);
    await support.updateCase(admin,'COMPLAINT',result.insertId,{status:'RESOLVED',response:'Guest moved to a quiet room',internal_notes:'Guest confirmed resolution'});
    await assert.rejects(support.updateCase(employee,'COMPLAINT',result.insertId,{case_action:'reopen'}),e=>e.status===403);
    await support.updateCase(admin,'COMPLAINT',result.insertId,{case_action:'reopen',internal_notes:'Guest requests follow-up'});
    const row=await db.queryOne('SELECT status,response FROM complaints WHERE id=?',[result.insertId]);
    assert.equal(row.status,'OPEN');assert.equal(row.response,'Guest moved to a quiet room');
    assert.equal((await db.query('SELECT id FROM complaint_history WHERE complaint_id=?',[result.insertId])).length,3);
  });

  it('renders operational lists and drawers from actual service and complaint records',async()=>{
    const password='Operations$Regression2027';
    await db.query('UPDATE users SET password=? WHERE id=?',[await require('../src/utils/password').hashPassword(password),admin.id]);
    const app=require('../src/expressApp').createApp();
    const browser=require('supertest').agent(app);
    const login=await browser.get('/login/').expect(200);
    const csrf=/name="_csrf"\s+value="([^"]+)"/.exec(login.text)?.[1];
    assert.ok(csrf);
    await browser.post('/login/').type('form').send({_csrf:csrf,email:admin.email,password}).expect(302);
    const services=await browser.get('/staff/services/').expect(200);
    assert.match(services.text,/Laundry bag/);
    assert.match(services.text,/data-drawer-open="service-/);
    assert.match(services.text,/new-service-request/);
    const complaints=await browser.get('/staff/complaints/').expect(200);
    assert.match(complaints.text,/Noise concern/);
    assert.match(complaints.text,/Supervisor requested/);
    assert.match(complaints.text,/data-drawer-open="case-COMPLAINT-/);
    await browser.get('/operations/restaurant/').expect(200);
    await browser.get('/operations/banquet/').expect(200);
    const workforce=await browser.get('/operations/workforce/?date=2027-03-01&view=week').expect(200);
    assert.match(workforce.text,/edit-shift-/);
    assert.match(workforce.text,/data-tab-target="workforce-calendar"/);
  });
});
