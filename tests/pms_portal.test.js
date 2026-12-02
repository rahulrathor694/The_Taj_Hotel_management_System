// Regression tests always use an isolated in-memory PostgreSQL engine.
Object.assign(process.env, {NODE_ENV:'test',LOCAL_DATABASE_PATH:':memory:',DB_ENGINE:'postgres',DATABASE_URL:'',POSTGRES_URL:'',DEMO_MODE:'false',DEBUG:'true',SECURE_COOKIES:'false',EMAIL_VERIFICATION:'false',SECRET_KEY:'pms-regression-only-secret-not-for-production',VERCEL:''});
const {describe,it,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const request=require('supertest');
const db=require('../src/config/database');
const {hashPassword}=require('../src/utils/password');
const {createApp}=require('../src/expressApp');
const {upgradeDatabase}=require('../src/scripts/upgradeDb');
const rules=require('../src/services/rulesService');
const bookings=require('../src/services/bookingService');
const {loadGrants}=require('../src/services/authorizationService');
const password='Pms$Regression2026';
let app,admin,reception,hk,manager,guest,room,booking,adminBrowser;
let browserNumber=1;
function csrf(res){const token=/name="_csrf"\s+value="([^"]+)"/.exec(res.text)?.[1];assert.ok(token);return token;}
async function addUser(email,role,name,department,template){
 const result=await db.query('INSERT INTO users(email,password,full_name,role,is_active) VALUES(?,?,?,?,1)',[email,await hashPassword(password),name,role]);
 const u=await db.queryOne('SELECT * FROM users WHERE id=?',[result.insertId]);
 if(role==='CUSTOMER')await db.query('INSERT INTO customers(user_id) VALUES(?)',[u.id]);
 if(role==='STAFF'){
  await db.query('INSERT INTO staff(user_id,department) VALUES(?,?)',[u.id,department]);
  const r=await db.queryOne('SELECT id FROM roles WHERE name=?',[template]);
  await db.query('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)',[u.id,r.id]);
  u.staffProfile=await db.queryOne('SELECT * FROM staff WHERE user_id=?',[u.id]); await loadGrants(u);
 }return u;
}
async function login(u){const browser=request.agent(app).set('X-Forwarded-For',`198.51.100.${browserNumber++}`);const page=await browser.get('/login/').expect(200);await browser.post('/login/').type('form').send({_csrf:csrf(page),email:u.email,password}).expect(302);return browser;}
describe('PMS portal regressions',{concurrency:false},()=>{
 before(async()=>{
  await db.pool.embedded.exec(fs.readFileSync(path.resolve(__dirname,'../database/schema_postgres.sql'),'utf8'));await upgradeDatabase();
  admin=await addUser('admin@pms.test','ADMIN','Portal Administrator');
  reception=await addUser('reception@pms.test','STAFF','Portal Reception','RECEPTION','RECEPTIONIST');
  hk=await addUser('hk@pms.test','STAFF','Portal Housekeeper','HOUSEKEEPING','HOUSEKEEPING_STAFF');
  manager=await addUser('manager@pms.test','STAFF','Portal Manager','HOUSEKEEPING','HOUSEKEEPING_MANAGER');
  guest=await addUser('guest@pms.test','CUSTOMER','Sensitive Guest Name');
  for(let i=0;i<11;i++)await addUser(`extra${i}@pms.test`,'CUSTOMER',`Directory Extra ${i}`);
  const type=await db.query("INSERT INTO room_types(name,description,price,capacity) VALUES('PMS test room','Test',2500,2)");
  const result=await db.query("INSERT INTO rooms(number,room_type_id,status) VALUES('PMS101',?,'AVAILABLE')",[type.insertId]);room=await db.queryOne('SELECT * FROM rooms WHERE id=?',[result.insertId]);
  booking=await bookings.createBooking({customer:guest,actor:guest,roomId:room.id,checkIn:rules.addDaysIso(rules.todayIso(),10),checkOut:rules.addDaysIso(rules.todayIso(),12),guests:1});
  await db.query("INSERT INTO tasks(kind,title,room_id,assigned_to_id) VALUES('HOUSEKEEPING','Own HK task',?,?)",[room.id,hk.id]);
  await db.query("INSERT INTO tasks(kind,title,assigned_to_id) VALUES('HOUSEKEEPING','Other employee task',?)",[manager.id]);
  await db.query("INSERT INTO tasks(kind,title,assigned_to_id) VALUES('GENERAL','Admin personal task',?)",[admin.id]);
  app=createApp();adminBrowser=await login(admin);
 });
 after(async()=>db.pool.end());
 it('renders a full guest directory with real pagination and a selected-record fetch action',async()=>{
  const page=await adminBrowser.get('/panel/customers/').expect(200);
  assert.match(page.text,/Page 1 of 2/);assert.match(page.text,/data-pms-drawer-url="\/staff\/guests\/\d+\/details\//);
  assert.doesNotMatch(page.text,/id="guest-detail-(?:panel|drawer)"/);assert.doesNotMatch(page.text,/No guest selected/);
  const filtered=await adminBrowser.get('/panel/customers/?q=Sensitive&sort=stays').expect(200);
  assert.match(filtered.text,/Sensitive Guest Name/);assert.doesNotMatch(filtered.text,/Directory Extra 0/);
  await adminBrowser.get('/panel/customers/?q=%3Cscript%3E&sort=invalid&page=999').expect(200);
 });
 it('protects guest details and hides financial tabs from reception',async()=>{
  const worker=await login(hk);await worker.get(`/staff/guests/${guest.id}/details/`).expect(403);
  const desk=await login(reception);const details=await desk.get(`/staff/guests/${guest.id}/details/`).expect(200);
  assert.match(details.text,/Sensitive Guest Name/);assert.doesNotMatch(details.text,/>Billing<\/button>/);
  await desk.get('/staff/guests/not-a-number/details/').expect(404);
 });
 it('restricts My Tasks to the authenticated employee even for an administrator',async()=>{
  const page=await adminBrowser.get('/staff/tasks/?scope=mine').expect(200);
  assert.match(page.text,/Admin personal task/);assert.doesNotMatch(page.text,/Other employee task|Own HK task/);
 });
 it('keeps manager team tasks separate and rejects edits to other assignments through My Tasks',async()=>{
  const browser=await login(manager);const all=await browser.get('/staff/tasks/?scope=management').expect(200);assert.match(all.text,/Own HK task/);
  const own=await browser.get('/staff/tasks/?scope=mine').expect(200);assert.doesNotMatch(own.text,/Own HK task/);
  const task=await db.queryOne("SELECT id FROM tasks WHERE title='Own HK task'");
  await browser.post('/staff/tasks/?scope=mine').type('form').send({_csrf:csrf(own),task:task.id,status:'IN_PROGRESS'}).expect(404);
 });
 it('does not expose guest identities in assigned housekeeping room inventory',async()=>{
  const browser=await login(hk);const page=await browser.get('/staff/rooms/').expect(200);
  assert.match(page.text,/PMS101/);assert.doesNotMatch(page.text,/Sensitive Guest Name|guest@pms\.test/);
 });
 it('serves contextual reservation drawer content without the page shell',async()=>{
  const page=await adminBrowser.get(`/panel/bookings/${booking.id}/`).set('X-Requested-With','XMLHttpRequest').expect(200);
  assert.doesNotMatch(page.text,/<!doctype|id="pms-sidebar"/i);assert.match(page.text,/Guest Folio/);
  assert.doesNotMatch(page.text,/action="[^\"]*\/checkin\/"/);assert.match(page.text,/name="idempotency_key"/);
 });
 it('validates settings and preserves the historical payment setting',async()=>{
  await require('../src/services/siteService').getSiteSettings();await db.query("UPDATE site_settings SET upi_id='legacy-retained-value' WHERE id=1");
  const page=await adminBrowser.get('/panel/settings/').expect(200);assert.doesNotMatch(page.text,/name="upi_id"|UPI ID/);
  const res=await adminBrowser.post('/panel/settings/').type('form').send({_csrf:csrf(page),gst_low:'999',email:'bad-address'}).expect(200);
  assert.match(res.text,/percentage between 0 and 100|valid email/);
  assert.equal((await db.queryOne('SELECT upi_id FROM site_settings WHERE id=1')).upi_id,'legacy-retained-value');
 });
});
