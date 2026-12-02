// Independent embedded database; no deployed hotel data or credentials are used.
Object.assign(process.env, { NODE_ENV: 'test', LOCAL_DATABASE_PATH: ':memory:', DB_ENGINE: 'postgres', DATABASE_URL: '', POSTGRES_URL: '', DEMO_MODE: 'false', DEBUG: 'true', SECURE_COOKIES: 'false', EMAIL_VERIFICATION: 'false', SECRET_KEY: 'customer-bills-isolated-regression-secret', VERCEL: '' });
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const db = require('../src/config/database');
const { hashPassword } = require('../src/utils/password');
const bookingService = require('../src/services/bookingService');
const billingService = require('../src/services/billingService');
const rules = require('../src/services/rulesService');
let browser;
let ownBooking;
let otherBooking;

describe('Customer billing directory', () => {
  before(async () => {
    await db.pool.embedded.exec(fs.readFileSync(path.join(__dirname, '../database/schema_postgres.sql'), 'utf8'));
    await require('../src/scripts/upgradeDb').upgradeDatabase();
    const password = await hashPassword('Bills$Regression2026');
    const addGuest = async (email) => {
      const result = await db.query("INSERT INTO users (email,password,full_name,mobile,role) VALUES (?,?,?,'9876543210','CUSTOMER')", [email,password,'Billing Guest']);
      await db.query('INSERT INTO customers (user_id) VALUES (?)', [result.insertId]);
      return db.queryOne('SELECT * FROM users WHERE id=?', [result.insertId]);
    };
    const guest = await addGuest('bills@regression.example');
    const other = await addGuest('other-bills@regression.example');
    const type = await db.query("INSERT INTO room_types (name,description,price,capacity) VALUES ('Billing regression','Isolated room',2345.67,2)");
    const makeBooking = async (number, customer) => {
      const room = await db.query('INSERT INTO rooms (number,room_type_id,status) VALUES (?,?,?)', [number,type.insertId,'AVAILABLE']);
      const checkIn=rules.addDaysIso(rules.todayIso(),7);
      return bookingService.createBooking({customer,actor:customer,roomId:room.insertId,checkIn,checkOut:rules.addDaysIso(checkIn,2),guests:1});
    };
    ownBooking=await makeBooking('B101',guest);
    otherBooking=await makeBooking('B102',other);
    await db.query("INSERT INTO payments (booking_id,amount,method,status) VALUES (?,100,'CASH','PENDING')", [ownBooking.id]);
    browser=request.agent(require('../src/expressApp').createApp());
    const login=await browser.get('/login/').expect(200);
    const csrf=/name="_csrf"\s+value="([^"]+)"/.exec(login.text)[1];
    await browser.post('/login/').type('form').send({_csrf:csrf,email:guest.email,password:'Bills$Regression2026'}).expect(302);
  });
  after(async () => db.pool.end());

  it('shows real folio amounts without opening details or fabricating an invoice', async () => {
    const response=await browser.get('/account/bills/').expect(200);
    const statement=await billingService.statement(ownBooking);
    assert.ok(response.text.includes(ownBooking.reference));
    assert.ok(response.text.includes(rules.inr(statement.payable)));
    assert.ok(response.text.includes(rules.inr(statement.balance)));
    assert.ok(response.text.includes('Not issued'));
    assert.ok(response.text.includes(`data-drawer-open="guest-folio-${ownBooking.id}"`));
    assert.doesNotMatch(response.text, /<dialog[^>]*\sopen(?:\s|>)/);
    assert.ok(!response.text.includes(`INV-${ownBooking.reference}`));
    assert.ok(!response.text.includes(otherBooking.reference));
    assert.equal(statement.net_paid,0);
  });

  it('does not expose another guest through obsolete booking selector parameters', async () => {
    const response=await browser.get(`/account/bills/?booking=${otherBooking.id}&booking_id=${otherBooking.id}`).expect(200);
    assert.ok(!response.text.includes(otherBooking.reference));
    await browser.get(`/account/bookings/${otherBooking.id}/invoice/`).expect(404);
  });
});
