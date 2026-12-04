// Isolated PostgreSQL engine: never connects to a configured hotel database.
process.env.NODE_ENV = "test";
process.env.LOCAL_DATABASE_PATH = ":memory:";
process.env.DB_ENGINE = "postgres";
process.env.DATABASE_URL = "";
process.env.POSTGRES_URL = "";
process.env.DEMO_MODE = "false";
process.env.DEBUG = "true";
process.env.SECURE_COOKIES = "false";
process.env.EMAIL_VERIFICATION = "false";
process.env.SECRET_KEY = "integration-only-secret-that-is-not-a-deployment-credential";
process.env.VERCEL = "";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const request = require("supertest");
const db = require("../src/config/database");
const { upgradeDatabase } = require("../src/scripts/upgradeDb");
const { createApp } = require("../src/expressApp");
const bookingService = require("../src/services/bookingService");
const billingService = require("../src/services/billingService");
const taskService = require("../src/services/taskService");
const { loadGrants, can, canDelegate } = require("../src/services/authorizationService");
const { hashPassword } = require("../src/utils/password");
const rules = require("../src/services/rulesService");
const operations = require("../src/services/operationsService");

let app;
let admin;
let guest;
let otherGuest;
let housekeeper;
let reception;
let roomType;
let nextRoom = 100;
let nextBrowser = 1;
const PASSWORD = "Integration$Room2027";

async function addUser(email, role, department) {
  const password = await hashPassword(PASSWORD);
  const result = await db.query("INSERT INTO users (email, password, full_name, mobile, role) VALUES (?, ?, ?, ?, ?)",
    [email, password, "Integration Guest", "9876543210", role]);
  const user = await db.queryOne("SELECT * FROM users WHERE id = ?", [result.insertId]);
  if (role === "CUSTOMER") await db.query("INSERT INTO customers (user_id) VALUES (?)", [user.id]);
  if (role === "STAFF") {
    await db.query("INSERT INTO staff (user_id, department) VALUES (?, ?)", [user.id, department]);
    user.staffProfile = await db.queryOne("SELECT * FROM staff WHERE user_id = ?", [user.id]);
  }
  return user;
}

async function assignTemplate(user, name) {
  const role = await db.queryOne("SELECT id FROM roles WHERE name = ?", [name]);
  await db.query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [user.id, role.id]);
  await loadGrants(user);
}

async function makeRoom(status = "AVAILABLE") {
  const result = await db.query("INSERT INTO rooms (number, room_type_id, status) VALUES (?, ?, ?)", [String(nextRoom++), roomType.id, status]);
  return db.queryOne("SELECT * FROM rooms WHERE id = ?", [result.insertId]);
}

async function reserve(room, customer = guest, checkIn = rules.addDaysIso(rules.todayIso(), 7), checkOut = rules.addDaysIso(checkIn, 2)) {
  return bookingService.createBooking({ customer, actor: customer, roomId: room.id, checkIn, checkOut, guests: 2 });
}

function csrfFrom(response) {
  const token = /name="_csrf"\s+value="([^"]+)"/.exec(response.text)?.[1];
  assert.ok(token, `Expected a CSRF token in HTTP ${response.status}`);
  return token;
}

async function signIn(user) {
  // Each simulated browser has a distinct documentation-range address. Keep the
  // real rate limiter enabled without treating this entire suite as one client.
  const agent = request.agent(app).set("X-Forwarded-For", `192.0.2.${nextBrowser++}`);
  const initial = await agent.get("/login/").expect(200);
  await agent.post("/login/").type("form").send({ _csrf: csrfFrom(initial), email: user.email, password: PASSWORD }).expect(302);
  return agent;
}

describe("PostgreSQL-backed hotel integration", { concurrency: false }, () => {
  before(async () => {
    await db.pool.embedded.exec(fs.readFileSync(path.join(__dirname, "../database/schema_postgres.sql"), "utf8"));
    await upgradeDatabase();
    admin = await addUser("owner@integration.example", "ADMIN");
    guest = await addUser("guest@integration.example", "CUSTOMER");
    otherGuest = await addUser("other@integration.example", "CUSTOMER");
    housekeeper = await addUser("housekeeping@integration.example", "STAFF", "HOUSEKEEPING");
    reception = await addUser("reception@integration.example", "STAFF", "RECEPTION");
    await assignTemplate(housekeeper, "HOUSEKEEPING_STAFF");
    await assignTemplate(reception, "RECEPTIONIST");
    const result = await db.query("INSERT INTO room_types (name, description, price, capacity) VALUES (?, ?, ?, ?)",
      ["Integration room", "Database-backed test room", "2000.10", 2]);
    roomType = await db.queryOne("SELECT * FROM room_types WHERE id = ?", [result.insertId]);
    app = createApp();
  });

  after(async () => { await db.pool.end(); });

  it("reapplies the additive upgrade without changing administrator-modified roles", async () => {
    const role = await db.queryOne("SELECT id FROM roles WHERE name = 'HOUSEKEEPING_STAFF'");
    await db.query("UPDATE roles SET description = ? WHERE id = ?", ["Retain local configuration", role.id]);
    await upgradeDatabase();
    assert.equal((await db.queryOne("SELECT description FROM roles WHERE id = ?", [role.id])).description, "Retain local configuration");
  });

  it("renders actual public data and rejects missing CSRF credentials", async () => {
    const home = await request(app).get("/").expect(200);
    assert.match(home.text, /Integration room/);
    assert.equal(home.headers["x-content-type-options"], "nosniff");
    assert.equal(home.headers["x-powered-by"], undefined);
    await request(app).post("/login/").type("form").send({ email: guest.email, password: PASSWORD }).expect(403);
  });

  it("keeps guest accounts out of administrative and employee routes", async () => {
    const agent = await signIn(guest);
    await agent.get("/panel/").expect(403);
    await agent.get("/staff/").expect(403);
    await agent.get("/account/").expect(200);
  });

  it("shows failed sign-in errors in the login page and retains persistent lockout protection", async () => {
    const browser = request.agent(app).set("X-Forwarded-For", "198.51.100.18");
    const initial = await browser.get("/login/").expect(200);
    const token = csrfFrom(initial);
    for (let attempt = 0; attempt < 6; attempt++) {
      const response = await browser.post("/login/").type("form").send({
        _csrf: token, email: "invalid-login@integration.example", password: "Invalid-test-password-only",
      }).expect(200);
      assert.match(response.text, /auth-split-shell/);
      assert.match(response.text, attempt < 5 ? /Invalid email or password/ : /Too many failed attempts/);
    }
    const attempts = await db.queryOne("SELECT COUNT(*) AS cnt FROM login_attempts WHERE email = ?", ["invalid-login@integration.example"]);
    assert.equal(Number(attempts.cnt), 5);
  });

  it("loads saved website content and preserves other settings during row edits and visibility changes", async () => {
    const browser = await signIn(admin);
    const page = await browser.get('/panel/website/').expect(200);
    const token = csrfFrom(page);
    const original = await db.queryOne("SELECT * FROM cms_blocks WHERE block_key = 'general'");
    const payload = { ...JSON.parse(original?.published_json || '{}'), hotel_name: 'Integration Hotel', tagline: 'Saved website tagline', layout_option: 'preserve-me' };
    await db.query("INSERT IGNORE INTO cms_blocks (block_key, published_json, draft_json, status) VALUES ('general', ?, ?, 'PUBLISHED')", [JSON.stringify(payload), JSON.stringify(payload)]);
    await db.query("UPDATE cms_blocks SET published_json = ?, draft_json = ? WHERE block_key = 'general'", [JSON.stringify(payload), JSON.stringify(payload)]);
    const savedPage = await browser.get('/panel/website/').expect(200);
    assert.match(savedPage.text, /value="Saved website tagline"/);
    await browser.post('/panel/website/save/').type('form').send({ _csrf: token, section: 'general', intent: 'publish', tagline: 'Edited website tagline' }).expect(302);
    const edited = JSON.parse((await db.queryOne("SELECT published_json FROM cms_blocks WHERE block_key = 'general'")).published_json);
    assert.equal(edited.tagline, 'Edited website tagline');
    assert.equal(edited.hotel_name, payload.hotel_name);
    assert.equal(edited.layout_option, 'preserve-me');
    await browser.post('/panel/website/faqs/save/').type('form').send({ _csrf: token, question: 'CMS visibility regression?', answer: 'Saved actual content.', is_visible: '0' }).expect(302);
    const faq = await db.queryOne("SELECT * FROM cms_faqs WHERE question = 'CMS visibility regression?'");
    assert.equal(Number(faq.is_published), 0);
    await browser.post('/panel/website/faqs/save/').type('form').send(`_csrf=${token}&id=${faq.id}&is_visible=0&is_visible=1`).expect(302);
    assert.equal(Number((await db.queryOne('SELECT is_published FROM cms_faqs WHERE id = ?', [faq.id])).is_published), 1);
    await browser.post('/panel/website/policies/').type('form').send({ _csrf: token, slug: 'booking', title: 'Booking terms', body: 'All charges are payable at reception.', intent: 'draft' }).expect(302);
    const policies = await browser.get('/panel/website/?tab=policies').expect(200);
    assert.match(policies.text, /value="Booking terms"/);
  });

  it("renders the public, administration and department navigation routes with real records", async () => {
    for (const route of ["/rooms/", `/rooms/${roomType.id}/`, "/search/", "/about/", "/compare/", "/dining/", "/banquets/", "/facilities/", "/gallery/", "/contact/", "/reviews/", "/faq/"]) {
      await request(app).get(route).expect(200);
    }
    const browser = await signIn(admin);
    for (const route of ["/panel/", "/panel/bookings/", "/panel/bookings/new/", "/panel/customers/", "/panel/staff/", "/panel/staff/add/", "/panel/payments/", "/panel/reports/", "/panel/feedback/", "/panel/settings/", "/panel/activity/", "/panel/access/", "/panel/content/", "/staff/", "/staff/tasks/", "/staff/rooms/", "/staff/complaints/", "/staff/services/", "/operations/restaurant/", "/operations/banquet/", "/operations/workforce/"]) {
      await browser.get(route).expect(200);
    }
    for (const slug of ["rooms", "room-types", "room-images", "amenities", "tasks", "inventory", "stock", "suppliers", "expenses", "expense-categories", "services", "gallery", "offers", "faqs"]) {
      await browser.get(`/panel/data/${slug}/`).expect(200);
    }
    const employee = await signIn(housekeeper);
    await employee.get("/staff/tasks/").expect(200);
    await employee.get("/operations/workforce/").expect(200);
    await employee.get("/operations/restaurant/").expect(403);
    await employee.get("/operations/banquet/").expect(403);
  });

  it("enforces customer ownership on HTML, API and invoice routes", async () => {
    const booking = await reserve(await makeRoom(), otherGuest);
    const agent = await signIn(guest);
    await agent.get(`/account/bookings/${booking.id}/`).expect(404);
    await agent.get(`/account/bookings/${booking.id}/invoice/`).expect(404);
    const bookings = await agent.get("/api/bookings/").expect(200);
    assert.equal(bookings.body.some((b) => String(b.id) === String(booking.id)), false);
    const account = await agent.get("/account/");
    await agent.post(`/api/bookings/${booking.id}/cancel/`).set("x-csrf-token", csrfFrom(account)).send({}).expect(404);
    await assert.rejects(bookingService.cancelBooking(booking.id, guest), { status: 404 });
  });

  it("smokes every registered GET route as administrator, guest and assigned staff without server errors", async () => {
    const mounts = [["", "publicRoutes"], ["", "authRoutes"], ["/account", "customerRoutes"],
      ["/staff", "staffRoutes"], ["/panel", "adminRoutes"], ["/api", "apiRoutes"],
      ["/operations", "operationsRoutes"], ["/finance", "financeRoutes"]];
    const paths = new Set(["/api/search"]);
    for (const [prefix, name] of mounts) {
      for (const layer of require(`../src/routes/${name}`).stack) {
        if (!layer.route?.methods.get) continue;
        const route = prefix + layer.route.path;
        paths.add(route.replace(/:([A-Za-z_]+)/g, (_, param) => {
          if (param === "token") return "invalid-expired-token";
          if (param === "slug") return route.startsWith("/panel/data/") ? "rooms" : "privacy";
          return String(roomType.id);
        }));
      }
    }
    for (const user of [admin, guest, housekeeper]) {
      const browser = await signIn(user);
      for (const route of paths) {
        const response = await browser.get(route);
        assert.ok(response.status < 500, `${user.role} GET ${route} returned ${response.status}`);
      }
    }
  });

  it("rejects overlapping reservations and permits adjacent stays", async () => {
    const room = await makeRoom();
    const first = await reserve(room);
    await assert.rejects(reserve(room), /already booked/);
    const adjacent = await reserve(room, guest, rules.addDaysIso(rules.todayIso(), 9), rules.addDaysIso(rules.todayIso(), 10));
    assert.notEqual(String(adjacent.id), String(first.id));
  });

  it("allows one winner when concurrent requests compete for the same room", async () => {
    const room = await makeRoom();
    const results = await Promise.allSettled([reserve(room), reserve(room, otherGuest)]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(results.filter((r) => r.status === "rejected").length, 1);
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM bookings WHERE room_id = ?", [room.id])).n), 1);
  });

  it("validates capacity and blocks operationally unavailable rooms", async () => {
    const room = await makeRoom();
    await assert.rejects(bookingService.createBooking({ customer: guest, actor: guest, roomId: room.id,
      checkIn: rules.addDaysIso(rules.todayIso(), 1), checkOut: rules.addDaysIso(rules.todayIso(), 2), guests: 3 }), /guests/);
    for (const status of ["DIRTY", "CLEANING", "INSPECTION", "MAINTENANCE", "UNAVAILABLE"]) {
      await assert.rejects(reserve(await makeRoom(status)), /not open/);
    }
  });

  it("confirms without marking a reservation paid and rejects guest/online collection", async () => {
    const booking = await reserve(await makeRoom());
    await bookingService.confirmBooking(booking.id, admin);
    const statement = await billingService.statement(booking);
    assert.equal(statement.state, "Unpaid");
    assert.equal(statement.net_paid, 0);
    await assert.rejects(billingService.recordPayment(booking.id, { amount: 100, method: "CASH", verifiedBy: guest, idempotencyKey: crypto.randomUUID() }), { status: 403 });
    for (const method of ["UPI", "CARD", "PAYPAL"]) {
      await assert.rejects(billingService.recordPayment(booking.id, { amount: 100, method, verifiedBy: admin, idempotencyKey: crypto.randomUUID() }), /Only cash/);
    }
  });

  it("deduplicates cash collection retries and rejects over-collection", async () => {
    const booking = await reserve(await makeRoom());
    const key = crypto.randomUUID();
    const first = await billingService.recordPayment(booking.id, { amount: "100.01", method: "CASH", verifiedBy: admin, idempotencyKey: key });
    const retry = await billingService.recordPayment(booking.id, { amount: "100.01", method: "CASH", verifiedBy: admin, idempotencyKey: key });
    assert.equal(String(retry.id), String(first.id));
    assert.equal((await billingService.statement(booking)).net_paid, 100.01);
    await assert.rejects(billingService.recordPayment(booking.id, { amount: 100000, method: "CASH", verifiedBy: admin, idempotencyKey: crypto.randomUUID() }), /at most/);
    await assert.rejects(billingService.recordPayment(booking.id, { amount: 100.02, method: "CASH", verifiedBy: admin, idempotencyKey: key }), /already used/);
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM payments WHERE booking_id = ?", [booking.id])).n), 1);
  });

  it("limits cash refunds to the eligible credit and records the remaining balance", async () => {
    const booking = await reserve(await makeRoom());
    await billingService.recordPayment(booking.id, { amount: "100.01", method: "CASH", verifiedBy: admin, idempotencyKey: crypto.randomUUID() });
    await assert.rejects(billingService.recordRefund(booking.id, { amount: "1.00", method: "CASH", actor: admin, reason: "No eligible credit" }), /at most/);
    await bookingService.cancelBooking(booking.id, guest);
    const refund = await billingService.recordRefund(booking.id, { amount: "75.00", method: "CASH", actor: admin, reason: "Cancelled stay" });
    assert.equal(Number(refund.amount), 75);
    assert.equal((await billingService.statement(booking)).refund_due, 25.01);
    await assert.rejects(billingService.recordRefund(booking.id, { amount: "25.02", method: "CASH", actor: admin, reason: "Exceeds credit" }), /at most/);
  });

  it("requires settlement before checkout and creates an inspection-gated cleaning task", async () => {
    const room = await makeRoom();
    const today = rules.todayIso();
    const booking = await reserve(room, guest, today, rules.addDaysIso(today, 1));
    await bookingService.confirmBooking(booking.id, admin);
    await bookingService.checkIn(booking.id, admin);
    await assert.rejects(bookingService.checkOut(booking.id, admin), /pending balance/);
    const statement = await billingService.statement(booking);
    await billingService.recordPayment(booking.id, { amount: statement.balance, method: "CASH", verifiedBy: admin, idempotencyKey: crypto.randomUUID() });
    await bookingService.checkOut(booking.id, admin);
    assert.equal((await db.queryOne("SELECT status FROM rooms WHERE id = ?", [room.id])).status, "DIRTY");
    const task = await db.queryOne("SELECT * FROM tasks WHERE room_id = ? AND kind = 'HOUSEKEEPING'", [room.id]);
    assert.ok(task);
    await taskService.assignTask(task.id, housekeeper.id, admin);
    await taskService.updateTask(task.id, "IN_PROGRESS", housekeeper);
    await assert.rejects(taskService.updateTask(task.id, "DONE", housekeeper), /completion notes/);
    await taskService.updateTask(task.id, "DONE", housekeeper, "Bathroom, linen, surfaces, supplies and safety checked.");
    assert.equal((await db.queryOne("SELECT status FROM rooms WHERE id = ?", [room.id])).status, "INSPECTION");
    await assert.rejects(taskService.updateTask(task.id, "INSPECTED", housekeeper), { status: 403 });
    await taskService.updateTask(task.id, "INSPECTED", admin, "Room inspected and released.");
    assert.equal((await db.queryOne("SELECT status FROM rooms WHERE id = ?", [room.id])).status, "AVAILABLE");
    assert.ok(await db.queryOne("SELECT id FROM invoices WHERE booking_id = ?", [booking.id]));
  });

  it("does not restore legacy grants when an assigned role has no permissions", async () => {
    const restricted = await addUser('empty-role@example.invalid', 'STAFF', 'HOUSEKEEPING');
    restricted.staffProfile.permissions = ['manage_payments'];
    const role = await db.query("INSERT INTO roles (name) VALUES ('QA_EMPTY_ROLE')");
    await db.query('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [restricted.id, role.insertId]);
    await loadGrants(restricted);
    assert.deepEqual(restricted.grants, []);
    assert.equal(can(restricted, 'payments.record'), false);
  });

  it("denies other employees' tasks and honors permission changes without redeployment", async () => {
    const task = await db.query("INSERT INTO tasks (kind, title, assigned_to_id) VALUES ('HOUSEKEEPING', 'Private task', ?)", [reception.id]);
    await assert.rejects(taskService.updateTask(task.insertId, "IN_PROGRESS", housekeeper), { status: 403 });
    assert.equal(can(reception, "payments.record"), true);
    await db.query("INSERT INTO user_permission_overrides (user_id, permission_code, scope, allowed) VALUES (?, 'payments.record', 'hotel', 0)", [reception.id]);
    await loadGrants(reception);
    assert.equal(can(reception, "payments.record"), false);
    assert.equal(canDelegate(reception, "settings.manage", "hotel"), false);
  });

  it("prevents conflicting table and hall reservations and enforces guest ownership", async () => {
    for (const kind of ["RESTAURANT", "BANQUET"]) {
      const venueId = await operations.saveVenue(admin, kind, { name: `${kind} integration venue`, capacity: 10, price: "10000.15" });
      const date = rules.addDaysIso(rules.todayIso(), 12);
      const body = { venue_id: venueId, starts_at: `${date}T12:00`, ends_at: `${date}T14:00`, guests: 4, requirements: "A quiet table" };
      const reservationId = await operations.reserveVenue(guest, kind, body);
      await assert.rejects(operations.reserveVenue(otherGuest, kind, body), { status: 409 });
      await assert.rejects(operations.changeReservation(otherGuest, reservationId, "CANCELLED"), { status: 404 });
      await assert.rejects(operations.changeReservation(guest, reservationId, "CONFIRMED"), { status: 403 });
      await operations.changeReservation(admin, reservationId, "CONFIRMED");
      await operations.changeReservation(guest, reservationId, "CANCELLED");
      const replacement = await operations.reserveVenue(otherGuest, kind, body);
      assert.ok(replacement);
    }
  });

  it("uses configured menu prices, consumes stock once and posts delivered room service to the folio", async () => {
    const room = await makeRoom();
    const today = rules.todayIso();
    const booking = await reserve(room, guest, today, rules.addDaysIso(today, 1));
    await bookingService.confirmBooking(booking.id, admin);
    await bookingService.checkIn(booking.id, admin);
    const stock = await db.query("INSERT INTO inventory (name, quantity, reorder_level) VALUES ('Kitchen integration stock', 4, 1)");
    const itemId = await operations.saveMenuItem(admin, { name: "Integration meal", category: "Main", price: "120.15", inventory_id: stock.insertId });
    const orderId = await operations.createOrder(guest, { booking_id: booking.id, [`qty_${itemId}`]: 2, total: "0.01" });
    const order = await db.queryOne("SELECT * FROM restaurant_orders WHERE id = ?", [orderId]);
    assert.equal(Number(order.total), 240.30);
    await assert.rejects(operations.changeOrder(otherGuest, orderId, "CANCELLED"), { status: 404 });
    await operations.changeOrder(admin, orderId, "PREPARING");
    assert.equal(Number((await db.queryOne("SELECT quantity FROM inventory WHERE id = ?", [stock.insertId])).quantity), 2);
    await assert.rejects(operations.changeOrder(admin, orderId, "PREPARING"), { status: 409 });
    await operations.changeOrder(admin, orderId, "READY");
    await operations.changeOrder(admin, orderId, "DELIVERED");
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM folio_charges WHERE booking_id = ?", [booking.id])).n), 1);
    const statement = await billingService.statement(booking);
    assert.ok(statement.lines.some((line) => line.label.includes(`order #${orderId}`)));
    await assert.rejects(operations.changeOrder(admin, orderId, "DELIVERED"), { status: 409 });
    assert.equal(Number((await db.queryOne("SELECT quantity FROM inventory WHERE id = ?", [stock.insertId])).quantity), 2);
    const failedOrder = await operations.createOrder(guest, { booking_id: booking.id, [`qty_${itemId}`]: 3 });
    await assert.rejects(operations.changeOrder(admin, failedOrder, "PREPARING"), { status: 409 });
    assert.equal(Number((await db.queryOne("SELECT quantity FROM inventory WHERE id = ?", [stock.insertId])).quantity), 2);
    assert.equal((await db.queryOne("SELECT status FROM restaurant_orders WHERE id = ?", [failedOrder])).status, "REQUESTED");
  });

  it("records attendance once and rejects overlapping shifts and unauthorized leave approvals", async () => {
    await operations.clockAttendance(housekeeper, "clock_in");
    await assert.rejects(operations.clockAttendance(housekeeper, "clock_in"), { status: 409 });
    await operations.clockAttendance(housekeeper, "clock_out");
    await assert.rejects(operations.clockAttendance(housekeeper, "clock_out"), { status: 409 });
    const date = rules.addDaysIso(rules.todayIso(), 3);
    const shift = { user_id: housekeeper.id, starts_at: `${date}T08:00`, ends_at: `${date}T16:00`, note: "Morning" };
    await operations.assignShift(admin, shift);
    await assert.rejects(operations.assignShift(admin, shift), { status: 409 });
    await assert.rejects(operations.assignShift(reception, shift), { status: 403 });
    await operations.requestLeave(housekeeper, { starts_on: date, ends_on: date, reason: "Personal leave" });
    const leave = await db.queryOne("SELECT * FROM leave_requests WHERE user_id = ?", [housekeeper.id]);
    await assert.rejects(operations.decideLeave(housekeeper, leave.id, "APPROVED"), { status: 403 });
    await assert.rejects(operations.decideLeave(reception, leave.id, "APPROVED"), { status: 403 });
    await operations.decideLeave(admin, leave.id, "APPROVED");
    assert.equal((await db.queryOne("SELECT status FROM leave_requests WHERE id = ?", [leave.id])).status, "APPROVED");
  });

  it("revokes a session after password change and blocks inactive employees", async () => {
    const employee = await addUser("revoked@integration.example", "STAFF", "HOUSEKEEPING");
    await assignTemplate(employee, "HOUSEKEEPING_STAFF");
    const agent = await signIn(employee);
    await db.query("UPDATE users SET is_active = 0 WHERE id = ?", [employee.id]);
    await agent.get("/staff/").expect(302);
    const guestAgent = await signIn(otherGuest);
    await db.query("UPDATE users SET password = ? WHERE id = ?", [await hashPassword("Changed$Guest2028"), otherGuest.id]);
    await guestAgent.get("/account/").expect(302);
  });

  it("enforces expiring, single-use employee activation without privileged self-registration", async () => {
    const employee = await addUser("invited@integration.example", "STAFF", "RECEPTION");
    await db.query("UPDATE users SET is_active = 0 WHERE id = ?", [employee.id]);
    await db.query("INSERT INTO employee_details (user_id, employee_code, employment_status) VALUES (?, ?, 'INVITED')", [employee.id, "QA-INVITED-01"]);
    const token = crypto.randomBytes(32).toString("base64url");
    await db.query("INSERT INTO employee_invitations (user_id, token_hash, expires_at) VALUES (?, ?, ?)",
      [employee.id, crypto.createHash("sha256").update(token).digest("hex"), new Date(Date.now() + 60000)]);
    const browser = request.agent(app);
    const page = await browser.get(`/activate/${token}/`).expect(200);
    await browser.post(`/activate/${token}/`).type("form").send({ _csrf: csrfFrom(page), password: "Standalone$Secret2029", confirm_password: "Standalone$Secret2029" }).expect(302);
    const active = await db.queryOne("SELECT is_active, role FROM users WHERE id = ?", [employee.id]);
    assert.equal(Number(active.is_active), 1);
    assert.equal(active.role, "STAFF");
    await browser.get(`/activate/${token}/`).expect(400);
    const expiredToken = crypto.randomBytes(32).toString("base64url");
    await db.query("UPDATE employee_details SET employment_status = 'INVITED' WHERE user_id = ?", [employee.id]);
    await db.query("INSERT INTO employee_invitations (user_id, token_hash, expires_at) VALUES (?, ?, ?)",
      [employee.id, crypto.createHash("sha256").update(expiredToken).digest("hex"), new Date(Date.now() - 60000)]);
    await browser.get(`/activate/${expiredToken}/`).expect(400);
    const register = await browser.get("/register/").expect(200);
    await browser.post("/register/").type("form").send({ _csrf: csrfFrom(register), full_name: "New Person", email: "new@integration.example", mobile: "9876543210", password: PASSWORD, confirm_password: PASSWORD, role: "ADMIN" }).expect(302);
    assert.equal((await db.queryOne("SELECT role FROM users WHERE email = 'new@integration.example'")).role, "CUSTOMER");
  });

  it("denies manager role editing, self-escalation and undelegable permission grants", async () => {
    const manager = await addUser("limited-manager@integration.example", "STAFF", "RECEPTION");
    const subordinate = await addUser("subordinate@integration.example", "STAFF", "RECEPTION");
    const role = await db.query("INSERT INTO roles (name) VALUES ('QA_LIMITED_MANAGER')");
    await db.query("INSERT INTO role_permissions (role_id, permission_code, scope, delegable) VALUES (?, 'staff.assign_permissions', 'department', 0)", [role.insertId]);
    await db.query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [manager.id, role.insertId]);
    const browser = await signIn(manager);
    const access = await browser.get("/panel/access/").expect(200);
    const csrf = csrfFrom(access);
    await browser.post("/panel/access/").type("form").send({ _csrf: csrf, action: "role", name: "Escalation", permissions: "settings.manage", scope: "hotel" }).expect(403);
    await browser.post("/panel/access/").type("form").send({ _csrf: csrf, action: "override", user_id: manager.id, code: "settings.manage", effect: "allow", scope: "hotel" }).expect(403);
    await browser.post("/panel/access/").type("form").send({ _csrf: csrf, action: "override", user_id: subordinate.id, code: "settings.manage", effect: "allow", scope: "hotel" }).expect(403);
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM user_permission_overrides WHERE user_id IN (?, ?)", [manager.id, subordinate.id])).n), 0);
  });

  it("rejects renamed non-image uploads and multipart writes without CSRF", async () => {
    const browser = await signIn(admin);
    const page = await browser.get("/panel/data/room-images/add/").expect(200);
    const beforeCount = Number((await db.queryOne("SELECT COUNT(*) AS n FROM room_images")).n);
    await browser.post("/panel/data/room-images/add/").field("_csrf", csrfFrom(page)).field("room_type_id", roomType.id).field("caption", "Invalid upload")
      .attach("image", Buffer.from("<script>alert('not an image')</script>"), { filename: "renamed.png", contentType: "image/png" }).expect(302);
    await browser.post("/panel/data/room-images/add/").field("room_type_id", roomType.id)
      .attach("image", Buffer.from("not an image"), { filename: "no-csrf.png", contentType: "image/png" }).expect(403);
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM room_images")).n), beforeCount);
  });

  it("deduplicates event cash, limits manual refunds and preserves final invoice snapshots", async () => {
    const venueId = await operations.saveVenue(admin, "BANQUET", { name: "Cash test hall", capacity: 20, price: "1000.10" });
    const date = rules.addDaysIso(rules.todayIso(), 15);
    const eventId = await operations.reserveVenue(guest, "BANQUET", { venue_id: venueId, starts_at: `${date}T12:00`, ends_at: `${date}T14:00`, guests: 10, requirements: "Tea service" });
    const key = crypto.randomUUID();
    const entry = await operations.recordEventCash(admin, eventId, { amount: "100.01", key, note: "Cash advance" });
    const retry = await operations.recordEventCash(admin, eventId, { amount: "100.01", key, note: "Cash advance retry" });
    assert.equal(String(retry.id), String(entry.id));
    await assert.rejects(operations.recordEventCash(guest, eventId, { amount: "1.00", key: crypto.randomUUID(), note: "Not staff" }), { status: 403 });
    await assert.rejects(operations.recordEventCash(admin, eventId, { amount: "100000.00", key: crypto.randomUUID(), note: "Over collection" }), { status: 409 });
    await operations.addEventCharge(admin, eventId, { amount: "50.25", label: "Tea service" });
    await operations.changeReservation(admin, eventId, "CONFIRMED");
    await operations.changeReservation(admin, eventId, "COMPLETED");
    const invoice = await operations.finalizeEventInvoice(admin, eventId);
    const originalData = typeof invoice.data === "string" ? JSON.parse(invoice.data) : invoice.data;
    const reissued = await operations.finalizeEventInvoice(admin, eventId);
    assert.equal(String(reissued.id), String(invoice.id));
    assert.deepEqual(typeof reissued.data === "string" ? JSON.parse(reissued.data) : reissued.data, originalData);
    await assert.rejects(operations.addEventCharge(admin, eventId, { amount: "1.00", label: "After final invoice" }), { status: 409 });
    await assert.rejects(operations.readEventCash(otherGuest, entry.id), { status: 404 });
    const cancelledId = await operations.reserveVenue(guest, "BANQUET", { venue_id: venueId, starts_at: `${date}T15:00`, ends_at: `${date}T17:00`, guests: 5, requirements: "" });
    await operations.recordEventCash(admin, cancelledId, { amount: "100.01", key: crypto.randomUUID(), note: "Advance" });
    await operations.changeReservation(guest, cancelledId, "CANCELLED");
    const refundKey = crypto.randomUUID();
    const refund = await operations.refundEventCash(admin, cancelledId, { amount: "75.00", key: refundKey, note: "Approved cash refund" });
    const refundRetry = await operations.refundEventCash(admin, cancelledId, { amount: "75.00", key: refundKey, note: "Retry" });
    assert.equal(String(refund.id), String(refundRetry.id));
    assert.equal((await operations.eventStatement(guest, cancelledId)).refund_due, 25.01);
    await assert.rejects(operations.refundEventCash(admin, cancelledId, { amount: "25.02", key: crypto.randomUUID(), note: "Excess" }), { status: 409 });
    const browser = await signIn(guest);
    await browser.get(`/operations/banquet/${eventId}/folio/`).expect(200);
    await browser.get(`/operations/event-receipts/${entry.id}/`).expect("Content-Type", /application\/pdf/).expect(200);
    await browser.get(`/operations/banquet/${eventId}/invoice/`).expect("Content-Type", /application\/pdf/).expect(200);
  });

  it("snapshots attendance-based payroll once and protects other employees' payslips", async () => {
    const employee = await addUser("payroll@integration.example", "STAFF", "RECEPTION");
    await db.query("UPDATE staff SET salary = ? WHERE user_id = ?", ["2200.20", employee.id]);
    for (const day of ["2026-01-10", "2026-01-11"]) {
      await db.query("INSERT INTO attendance (user_id, work_date, clock_in, clock_out) VALUES (?, ?, ?, ?)", [employee.id, day, `${day}T08:00:00+05:30`, `${day}T16:00:00+05:30`]);
    }
    const payroll = await operations.generatePayroll(admin, { user_id: employee.id, month: "2026-01", scheduled_days: 20 });
    assert.equal(Number(payroll.paid_days), 2);
    assert.equal(Number(payroll.net_amount), 220.02);
    await assert.rejects(operations.generatePayroll(admin, { user_id: employee.id, month: "2026-01", scheduled_days: 20 }), { status: 409 });
    await assert.rejects(operations.generatePayroll(reception, { user_id: employee.id, month: "2026-01", scheduled_days: 20 }), { status: 403 });
    await assert.rejects(operations.readPayroll(housekeeper, payroll.id), { status: 404 });
    const own = await operations.readPayroll(employee, payroll.id);
    assert.equal(Number(own.net_amount), 220.02);
    await db.query("UPDATE staff SET salary = 99999 WHERE user_id = ?", [employee.id]);
    assert.equal(Number((await operations.readPayroll(admin, payroll.id)).salary), 2200.20);
    const browser = await signIn(employee);
    await browser.get(`/operations/workforce/payslips/${payroll.id}/`).expect("Content-Type", /application\/pdf/).expect(200);
    const outsider = await signIn(housekeeper);
    await outsider.get(`/operations/workforce/payslips/${payroll.id}/`).expect(404);
  });

  it("approves eligible refund requests once and protects cash receipt downloads", async () => {
    const customer = await addUser("finance-guest@integration.example", "CUSTOMER");
    const outsider = await addUser("finance-outsider@integration.example", "CUSTOMER");
    const cashier = await addUser("finance-cashier@integration.example", "STAFF", "ACCOUNTS");
    await assignTemplate(cashier, "ACCOUNTS_STAFF");
    const booking = await reserve(await makeRoom(), customer);
    const payment = await billingService.recordPayment(booking.id, { amount: "100.01", method: "CASH", verifiedBy: admin, idempotencyKey: crypto.randomUUID() });
    const ownerBrowser = await signIn(customer);
    await ownerBrowser.get(`/finance/receipts/${payment.id}/`).expect("Content-Type", /application\/pdf/).expect(200);
    const outsiderBrowser = await signIn(outsider);
    await outsiderBrowser.get(`/finance/receipts/${payment.id}/`).expect(404);
    await bookingService.cancelBooking(booking.id, customer);
    const cashierBrowser = await signIn(cashier);
    const page = await cashierBrowser.get("/notifications/").expect(200);
    await cashierBrowser.get("/finance/refunds/").expect(403);
    await cashierBrowser.post(`/finance/bookings/${booking.id}/refund-request/`).type("form").send({ _csrf: csrfFrom(page), amount: "60.01", reason: "Cancelled reservation cash return" }).expect(302);
    const refundRequest = await db.queryOne("SELECT * FROM refund_requests WHERE booking_id = ?", [booking.id]);
    assert.equal(refundRequest.status, "PENDING");
    assert.equal((await billingService.statement(booking)).state, "Refund pending");
    const approver = await signIn(admin);
    const approvalPage = await approver.get("/finance/refunds/").expect(200);
    const csrf = csrfFrom(approvalPage);
    await approver.post("/finance/refunds/").type("form").send({ _csrf: csrf, request_id: refundRequest.id, action: "approve" }).expect(302);
    await approver.post("/finance/refunds/").type("form").send({ _csrf: csrf, request_id: refundRequest.id, action: "approve" }).expect(302);
    const processed = await db.queryOne("SELECT * FROM refund_requests WHERE id = ?", [refundRequest.id]);
    assert.equal(processed.status, "APPROVED");
    assert.ok(processed.refund_id);
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM refunds WHERE booking_id = ?", [booking.id])).n), 1);
    assert.equal((await billingService.statement(booking)).refund_due, 40);
    await cashierBrowser.post(`/finance/bookings/${booking.id}/refund-request/`).type("form").send({ _csrf: csrfFrom(page), amount: "40.01", reason: "Exceeds remaining credit" }).expect(400);
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM refund_requests WHERE booking_id = ?", [booking.id])).n), 1);
  });

  it("allows explicit departmental delegation while rejecting cross-department changes", async () => {
    const manager = await addUser("housekeeping-manager@integration.example", "STAFF", "HOUSEKEEPING");
    const teammate = await addUser("housekeeping-teammate@integration.example", "STAFF", "HOUSEKEEPING");
    const technician = await addUser("other-department@integration.example", "STAFF", "MAINTENANCE");
    const role = await db.query("INSERT INTO roles (name) VALUES ('QA_DELEGATING_MANAGER')");
    await db.query("INSERT INTO role_permissions (role_id, permission_code, scope, delegable) VALUES (?, 'staff.assign_permissions', 'department', 0)", [role.insertId]);
    await db.query("INSERT INTO role_permissions (role_id, permission_code, scope, delegable) VALUES (?, 'housekeeping.update', 'department', 1)", [role.insertId]);
    await db.query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [manager.id, role.insertId]);
    const browser = await signIn(manager);
    const page = await browser.get("/panel/access/").expect(200);
    const csrf = csrfFrom(page);
    await browser.post("/panel/access/").type("form").send({ _csrf: csrf, action: "override", user_id: teammate.id, code: "housekeeping.update", effect: "allow", scope: "assigned" }).expect(302);
    await loadGrants(teammate);
    assert.equal(can(teammate, "housekeeping.update", { assigned_to_id: teammate.id, department: "HOUSEKEEPING" }), true);
    assert.equal(can(teammate, "housekeeping.update", { assigned_to_id: housekeeper.id, department: "HOUSEKEEPING" }), false);
    await browser.post("/panel/access/").type("form").send({ _csrf: csrf, action: "override", user_id: technician.id, code: "housekeeping.update", effect: "allow", scope: "assigned" }).expect(403);
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM user_permission_overrides WHERE user_id = ?", [technician.id])).n), 0);
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM permission_audit WHERE actor_id = ?", [manager.id])).n), 1);
  });

  it("lets authorized managers invite only delegable departmental employees without salary escalation", async () => {
    const manager = await addUser("onboarding-manager@integration.example", "STAFF", "HOUSEKEEPING");
    const role = await db.query("INSERT INTO roles (name) VALUES ('QA_ONBOARDING_MANAGER')");
    for (const code of ["staff.view", "staff.create", "staff.update"]) {
      await db.query("INSERT INTO role_permissions (role_id, permission_code, scope, delegable) VALUES (?, ?, 'department', 0)", [role.insertId, code]);
    }
    for (const code of ["housekeeping.view", "housekeeping.update", "services.view"]) {
      await db.query("INSERT INTO role_permissions (role_id, permission_code, scope, delegable) VALUES (?, ?, 'department', 1)", [role.insertId, code]);
    }
    await db.query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [manager.id, role.insertId]);
    const employeeRole = await db.queryOne("SELECT id FROM roles WHERE name = 'HOUSEKEEPING_STAFF'");
    const privilegedRole = await db.queryOne("SELECT id FROM roles WHERE name = 'HOTEL_MANAGER'");
    const browser = await signIn(manager);
    const page = await browser.get("/panel/staff/add/").expect(200);
    assert.doesNotMatch(page.text, /name="salary"/);
    const body = { _csrf: csrfFrom(page), full_name: "Team Newcomer", email: "manager-invite@integration.example", mobile: "9876543210", employee_code: "QA-TEAM-NEW", department: "HOUSEKEEPING", designation: "Room attendant", reporting_to_id: manager.id, role_id: employeeRole.id, employment_status: "INVITED", salary: "99999.99" };
    const env = require("../src/config/env");
    const previousDebug = env.debug;
    env.debug = false; // Exercise truthful SMTP-unconfigured handling without printing setup tokens.
    try {
      const response = await browser.post("/panel/staff/add/").type("form").send(body);
      const errors = [...response.text.matchAll(/errorlist[^>]*>([\s\S]*?)<\/ul>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim());
      assert.equal(response.status, 302, `Employee invitation validation: ${errors.join('; ')}`);
    }
    finally { env.debug = previousDebug; }
    const employee = await db.queryOne("SELECT u.*, s.salary FROM users u JOIN staff s ON s.user_id = u.id WHERE u.email = ?", [body.email]);
    assert.ok(employee);
    assert.equal(employee.role, "STAFF");
    assert.equal(Number(employee.is_active), 0);
    assert.equal(Number(employee.salary), 0);
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM employee_invitations WHERE user_id = ? AND used_at IS NULL", [employee.id])).n), 1);
    await browser.post("/panel/staff/add/").type("form").send({ ...body, email: "forged-dept@integration.example", employee_code: "QA-FORGED-DEPT", department: "MAINTENANCE" }).expect(200);
    await browser.post("/panel/staff/add/").type("form").send({ ...body, email: "forged-role@integration.example", employee_code: "QA-FORGED-ROLE", role_id: privilegedRole.id }).expect(200);
    assert.equal(Number((await db.queryOne("SELECT COUNT(*) AS n FROM users WHERE email IN ('forged-dept@integration.example', 'forged-role@integration.example')")).n), 0);
    const managerProfile = await db.queryOne("SELECT id FROM staff WHERE user_id = ?", [manager.id]);
    await browser.get(`/panel/staff/${managerProfile.id}/`).expect(403);
    const otherDepartment = await addUser("private-technician@integration.example", "STAFF", "MAINTENANCE");
    const privateProfile = await db.queryOne("SELECT id FROM staff WHERE user_id = ?", [otherDepartment.id]);
    await browser.get(`/panel/staff/${privateProfile.id}/`).expect(403);
    const list = await browser.get("/panel/staff/").expect(200);
    assert.match(list.text, /Team Newcomer/);
    assert.doesNotMatch(list.text, /private-technician@integration\.example/);
    assert.doesNotMatch(list.text, /<th>Salary<\/th>/);
  });
});
