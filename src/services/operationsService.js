const { query, queryOne, withTransaction } = require("../config/database");
const { can, assertCan } = require("./authorizationService");
const { notify } = require("./auditService");
const rules = require("./rulesService");
const { parsePositiveInt } = require("../utils/validators");

function problem(message, status = 400) { return Object.assign(new Error(message), { status }); }
function id(value, label = "record") {
  const parsed = parsePositiveInt(value);
  if (!parsed) throw problem(`Select a valid ${label}.`);
  return parsed;
}
function integer(value, min, max, label) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw problem(`${label} must be ${min} to ${max}.`);
  return n;
}
function text(value, max, label, required = true) {
  const s = String(value || "").trim();
  if ((required && !s) || s.length > max) throw problem(`${label} is required and must be at most ${max} characters.`);
  return s;
}
function instant(value) {
  let raw = String(value || "").trim();
  // HTML datetime-local inputs represent hotel time, never the server's timezone.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) raw += ":00+05:30";
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) throw problem("Enter a valid date and time.");
  try { rules.parseIsoDate(raw.slice(0, 10)); } catch { throw problem("Enter a valid calendar date."); }
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) throw problem("Enter a valid date and time.");
  return date;
}
function range(startsAt, endsAt, maxHours = 72) {
  const start = instant(startsAt), end = instant(endsAt);
  if (end <= start || end - start > maxHours * 3600000) throw problem(`End time must follow the start, within ${maxHours} hours.`);
  return { start, end };
}
function hotelDate(value) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(value);
}
function operationAccess(actor, permission, department) {
  assertCan(actor, permission, { department });
}
async function log(actor, action, conn) {
  await query("INSERT INTO activity_logs (user_id, action) VALUES (?, ?)", [actor.id, action.slice(0, 250)], conn);
}
function venueConfig(kind) {
  if (kind === "RESTAURANT") return { table: "restaurant_tables", permission: "restaurant.manage", department: "RESTAURANT" };
  if (kind === "BANQUET") return { table: "banquet_halls", permission: "banquet.manage", department: "MANAGEMENT" };
  throw problem("Unknown reservation type.");
}

async function saveVenue(actor, kind, body) {
  const cfg = venueConfig(kind);
  operationAccess(actor, cfg.permission, cfg.department);
  const name = text(body.name, 80, "Name"), capacity = integer(body.capacity, 1, 10000, "Capacity");
  let price = 0;
  if (kind === "BANQUET") {
    try { price = rules.toPaise(body.price); } catch { throw problem("Enter a valid hall rental amount."); }
    if (!Number.isSafeInteger(price) || price < 0) throw problem("Enter a non-negative hall rental amount.");
  }
  const result = kind === "BANQUET"
    ? await query("INSERT INTO banquet_halls (name, capacity, price) VALUES (?, ?, ?)", [name, capacity, rules.fromPaise(price)])
    : await query("INSERT INTO restaurant_tables (name, capacity) VALUES (?, ?)", [name, capacity]);
  await log(actor, `Created ${kind.toLowerCase()} venue ${result.insertId}`);
  return result.insertId;
}

async function saveMenuItem(actor, body) {
  operationAccess(actor, "restaurant.manage", "RESTAURANT");
  const name = text(body.name, 100, "Item name"), category = text(body.category, 60, "Category");
  let amount;
  try { amount = rules.toPaise(body.price); } catch { throw problem("Enter a valid menu price."); }
  if (!Number.isSafeInteger(amount) || amount < 0) throw problem("Enter a non-negative menu price.");
  const inventoryId = body.inventory_id ? id(body.inventory_id, "inventory item") : null;
  if (inventoryId && !await queryOne("SELECT id FROM inventory WHERE id = ?", [inventoryId])) throw problem("Inventory item not found.");
  const result = await query("INSERT INTO menu_items (category, name, price, inventory_id) VALUES (?, ?, ?, ?)", [category, name, rules.fromPaise(amount), inventoryId]);
  await log(actor, `Created menu item ${result.insertId}`);
  return result.insertId;
}

async function toggleMenuItem(actor, itemId) {
  operationAccess(actor, "restaurant.manage", "RESTAURANT");
  return withTransaction(async (conn) => {
    const item = await queryOne("SELECT * FROM menu_items WHERE id = ? FOR UPDATE", [id(itemId)], conn);
    if (!item) throw problem("Menu item not found.", 404);
    await query("UPDATE menu_items SET is_available = ? WHERE id = ?", [item.is_available ? 0 : 1, item.id], conn);
    await log(actor, `Menu item ${item.id} availability changed`, conn);
  });
}

async function reserveVenue(actor, kind, body) {
  const cfg = venueConfig(kind), venueId = id(body.venue_id, "venue");
  const customerId = actor.role === "CUSTOMER" ? actor.id : id(body.customer_id, "guest");
  if (actor.role !== "CUSTOMER") operationAccess(actor, cfg.permission, cfg.department);
  const { start, end } = range(body.starts_at, body.ends_at, kind === "RESTAURANT" ? 4 : 72);
  if (start < new Date()) throw problem("Reservations must start in the future.");
  const guests = integer(body.guests, 1, 10000, "Guests"), requirements = text(body.requirements, 2000, "Requirements", false);
  return withTransaction(async (conn) => {
    const venue = await queryOne(`SELECT * FROM ${cfg.table} WHERE id = ? FOR UPDATE`, [venueId], conn);
    if (!venue?.is_active || guests > venue.capacity) throw problem("The venue is unavailable or the party exceeds its capacity.");
    const customer = await queryOne("SELECT id FROM users WHERE id = ? AND role = 'CUSTOMER' AND is_active = 1", [customerId], conn);
    if (!customer) throw problem("Select an active guest account.");
    const conflict = await queryOne("SELECT id FROM venue_reservations WHERE kind = ? AND venue_id = ? AND status IN ('PENDING', 'CONFIRMED') AND starts_at < ? AND ends_at > ? LIMIT 1", [kind, venue.id, end, start], conn);
    if (conflict) throw problem("This venue is already reserved during that time. Select another time or venue.", 409);
    const result = await query("INSERT INTO venue_reservations (kind, venue_id, customer_id, starts_at, ends_at, guests, requirements, quoted_amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [kind, venue.id, customerId, start, end, guests, requirements, kind === "BANQUET" ? venue.price : 0], conn);
    if (kind === "BANQUET") {
      const settings = await require("./siteService").getSiteSettings(conn);
      await query("INSERT INTO event_folios (reservation_id, rental_amount, tax_rate) VALUES (?, ?, ?)", [result.insertId, venue.price, settings.service_gst], conn);
    }
    await notify(customerId, `${kind === "BANQUET" ? "Event enquiry" : "Table reservation"} #${result.insertId} received. The hotel will confirm availability and requirements.`, conn);
    await log(actor, `Created ${kind.toLowerCase()} reservation ${result.insertId}`, conn);
    return result.insertId;
  });
}

async function changeReservation(actor, reservationId, status) {
  return withTransaction(async (conn) => {
    const candidate = await queryOne("SELECT * FROM venue_reservations WHERE id = ?", [id(reservationId)], conn);
    if (!candidate) throw problem("Reservation not found.", 404);
    const cfg = venueConfig(candidate.kind);
    if (actor.role === "CUSTOMER") {
      if (String(candidate.customer_id) !== String(actor.id)) throw problem("Reservation not found.", 404);
      if (status !== "CANCELLED") throw problem("Guests can cancel their own reservations only.", 403);
    } else operationAccess(actor, cfg.permission, cfg.department);
    // Same order as reservation creation prevents competing confirmations from bypassing the hold.
    await queryOne(`SELECT id FROM ${cfg.table} WHERE id = ? FOR UPDATE`, [candidate.venue_id], conn);
    const reservation = await queryOne("SELECT * FROM venue_reservations WHERE id = ? FOR UPDATE", [candidate.id], conn);
    const transitions = { PENDING: ["CONFIRMED", "CANCELLED"], CONFIRMED: ["COMPLETED", "CANCELLED"], CANCELLED: [], COMPLETED: [] };
    if (!transitions[reservation.status]?.includes(status)) throw problem("This reservation cannot move to that status.", 409);
    await query("UPDATE venue_reservations SET status = ? WHERE id = ?", [status, reservation.id], conn);
    await notify(reservation.customer_id, `${reservation.kind === "BANQUET" ? "Event" : "Table"} reservation #${reservation.id}: ${status.toLowerCase()}.`, conn);
    await log(actor, `Reservation ${reservation.id}: ${reservation.status} → ${status}`, conn);
  });
}

async function createOrder(actor, body) {
  if (actor.role !== "CUSTOMER") operationAccess(actor, "restaurant.manage", "RESTAURANT");
  const customerId = actor.role === "CUSTOMER" ? actor.id : id(body.customer_id, "guest");
  const bookingId = body.booking_id ? id(body.booking_id, "stay") : null;
  const tableId = body.table_id ? id(body.table_id, "table") : null;
  if (bookingId && tableId) throw problem("Choose room service or a restaurant table.");
  if (!bookingId && !tableId) throw problem("Select an in-house stay or restaurant table.");
  const items = Object.entries(body).filter(([key]) => /^qty_\d+$/.test(key))
    .map(([key, value]) => ({ itemId: id(key.slice(4), "menu item"), quantity: integer(value || 0, 0, 50, "Quantity") }))
    .filter((line) => line.quantity > 0).sort((a, b) => a.itemId - b.itemId);
  if (!items.length || items.length > 50) throw problem("Select between one and fifty menu items.");
  return withTransaction(async (conn) => {
    const customer = await queryOne("SELECT id FROM users WHERE id = ? AND role = 'CUSTOMER' AND is_active = 1", [customerId], conn);
    if (!customer) throw problem("Select an active guest account.");
    if (bookingId) {
      const booking = await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [bookingId], conn);
      if (!booking || booking.status !== "CHECKED_IN" || String(booking.customer_id) !== String(customerId)) throw problem("Room service requires the guest's checked-in stay.");
    } else {
      const table = await queryOne("SELECT * FROM restaurant_tables WHERE id = ? AND is_active = 1", [tableId], conn);
      if (!table) throw problem("Table is unavailable.");
    }
    let totalPaise = 0;
    for (const line of items) {
      const item = await queryOne("SELECT * FROM menu_items WHERE id = ? AND is_available = 1 FOR UPDATE", [line.itemId], conn);
      if (!item) throw problem("A selected menu item is unavailable. Reload the menu.");
      line.unitPrice = item.price;
      totalPaise += rules.toPaise(item.price) * line.quantity;
    }
    if (!Number.isSafeInteger(totalPaise)) throw problem("Order amount is too large.");
    const result = await query("INSERT INTO restaurant_orders (customer_id, booking_id, table_id, total) VALUES (?, ?, ?, ?)", [customerId, bookingId, tableId, rules.fromPaise(totalPaise)], conn);
    for (const line of items) await query("INSERT INTO restaurant_order_lines (order_id, item_id, quantity, unit_price) VALUES (?, ?, ?, ?)", [result.insertId, line.itemId, line.quantity, line.unitPrice], conn);
    if (!bookingId) {
      const settings = await require("./siteService").getSiteSettings(conn);
      const subtotal = rules.fromPaise(totalPaise), tax = rules.percentOf(subtotal, settings.service_gst);
      await query("INSERT INTO restaurant_bills (order_id, subtotal, tax_rate, tax, total, invoice_data) VALUES (?, ?, ?, ?, ?, '')", [result.insertId, subtotal, settings.service_gst, tax, rules.fromPaise(totalPaise + rules.toPaise(tax))], conn);
    }
    await notify(customerId, `Restaurant order #${result.insertId} received. Pay at Hotel.`, conn);
    await log(actor, `Created restaurant order ${result.insertId}`, conn);
    return result.insertId;
  });
}

async function changeOrder(actor, orderId, status, cancellationReason = "") {
  return withTransaction(async (conn) => {
    const candidate = await queryOne("SELECT booking_id FROM restaurant_orders WHERE id = ?", [id(orderId)], conn);
    if (!candidate) throw problem("Order not found.", 404);
    // Checkout also locks the booking, so a delivered folio charge cannot race its invoice.
    const booking = candidate.booking_id ? await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [candidate.booking_id], conn) : null;
    const order = await queryOne("SELECT * FROM restaurant_orders WHERE id = ? FOR UPDATE", [orderId], conn);
    if (actor.role === "CUSTOMER") {
      if (String(order.customer_id) !== String(actor.id)) throw problem("Order not found.", 404);
      if (status !== "CANCELLED") throw problem("Guests can cancel unstarted orders only.", 403);
    } else operationAccess(actor, "restaurant.manage", "RESTAURANT");
    const transitions = { REQUESTED: ["ACCEPTED", "PREPARING", "CANCELLED"], ACCEPTED: ["PREPARING", "CANCELLED"], PREPARING: ["READY"], READY: ["DELIVERED"], DELIVERED: ["COMPLETED"], COMPLETED: [], CANCELLED: [] };
    if (!transitions[order.status]?.includes(status)) throw problem("This order cannot move to that status.", 409);
    if (status === "CANCELLED" && !String(cancellationReason).trim()) throw problem("Enter a cancellation reason.");
    if (booking && booking.status !== "CHECKED_IN" && status !== "COMPLETED") throw problem("This room folio is closed. Contact accounts before fulfilling the order.", 409);
    if (status === "PREPARING") {
      const lines = await query("SELECT ol.*, m.inventory_id FROM restaurant_order_lines ol JOIN menu_items m ON ol.item_id = m.id WHERE ol.order_id = ? ORDER BY m.inventory_id, ol.id", [order.id], conn);
      const consumption = new Map();
      for (const line of lines) if (line.inventory_id) consumption.set(String(line.inventory_id), (consumption.get(String(line.inventory_id)) || 0) + Number(line.quantity));
      for (const [stockId, quantity] of consumption) {
        const stock = await queryOne("SELECT * FROM inventory WHERE id = ? FOR UPDATE", [stockId], conn);
        if (!stock || Number(stock.quantity) < quantity) throw problem(`Insufficient stock for ${stock?.name || "a menu item"}.`, 409);
        await query("UPDATE inventory SET quantity = quantity - ? WHERE id = ?", [quantity, stockId], conn);
        await query("INSERT INTO stock_movements (item_id, kind, quantity, unit_cost, date, note) VALUES (?, 'ISSUE', ?, 0, ?, ?)", [stockId, quantity, rules.todayIso(), `Restaurant order #${order.id}`], conn);
      }
    }
    if (status === "DELIVERED" && booking) {
      const settings = await require("./siteService").getSiteSettings(conn);
      const tax = rules.percentOf(order.total, settings.service_gst);
      await query("INSERT INTO folio_charges (booking_id, source, label, amount, tax, actor_id) VALUES (?, ?, ?, ?, ?, ?)", [booking.id, `restaurant:${order.id}`, `Restaurant / room service order #${order.id}`, order.total, tax, actor.id], conn);
    }
    await query("UPDATE restaurant_orders SET status = ? WHERE id = ?", [status, order.id], conn);
    if (!booking && ["DELIVERED", "CANCELLED"].includes(status)) await finalizeTableBill(actor, order.id, conn);
    await notify(order.customer_id, `Restaurant order #${order.id}: ${status.toLowerCase()}.`, conn);
    await log(actor, `Restaurant order ${order.id}: ${order.status} → ${status}`, conn);
    if (status === "CANCELLED") await log(actor, `Restaurant order ${order.id} cancellation: ${text(cancellationReason, 200, "Cancellation reason")}`, conn);
  });
}

function workforceScope(actor, alias = "s") {
  if (actor.role === "ADMIN" || actor.grants?.some((g) => g.code === "hr.manage" && g.scope === "hotel")) return { sql: "1=1", params: [], manager: true };
  if (actor.grants?.some((g) => g.code === "hr.manage" && g.scope === "department")) return { sql: `${alias}.department = ?`, params: [actor.staffProfile?.department || ""], manager: true };
  return { sql: `${alias}.user_id = ?`, params: [actor.id], manager: false };
}
async function scopedEmployee(actor, employeeId, conn) {
  const scope = workforceScope(actor);
  if (!scope.manager) throw problem("HR management permission required.", 403);
  const employee = await queryOne(`SELECT s.user_id FROM staff s JOIN users u ON s.user_id = u.id WHERE s.user_id = ? AND u.is_active = 1 AND (${scope.sql}) FOR UPDATE`, [id(employeeId, "employee"), ...scope.params], conn);
  if (!employee) throw problem("Employee not found in your authorized department.", 404);
  return employee;
}
async function assignShift(actor, body) {
  const { start, end } = range(body.starts_at, body.ends_at, 24);
  return withTransaction(async (conn) => {
    const employee = await scopedEmployee(actor, body.user_id, conn);
    const clash = await queryOne("SELECT id FROM shifts WHERE user_id = ? AND starts_at < ? AND ends_at > ? LIMIT 1", [employee.user_id, end, start], conn);
    if (clash) throw problem("The employee already has a shift during those hours.", 409);
    const leave = await queryOne("SELECT id FROM leave_requests WHERE user_id = ? AND status = 'APPROVED' AND starts_on <= ? AND ends_on >= ? LIMIT 1", [employee.user_id, hotelDate(new Date(end.getTime()-1)), hotelDate(start)], conn);
    if (leave) throw problem('The employee has approved leave during this shift.', 409);
    await query("INSERT INTO shifts (user_id, starts_at, ends_at, note) VALUES (?, ?, ?, ?)", [employee.user_id, start, end, text(body.note, 200, "Shift note", false)], conn);
    await notify(employee.user_id, "Your shift schedule has been updated. Open Workforce for details.", conn);
    await log(actor, `Assigned shift to employee ${employee.user_id}`, conn);
  });
}
async function modifyShift(actor, body) {
  const { start, end } = range(body.starts_at, body.ends_at, 24);
  return withTransaction(async (conn) => {
    const shift = await queryOne('SELECT * FROM shifts WHERE id = ? FOR UPDATE', [id(body.shift_id, 'shift')], conn);
    if (!shift) throw problem('Shift not found.', 404);
    await scopedEmployee(actor, shift.user_id, conn);
    const clash = await queryOne('SELECT id FROM shifts WHERE user_id = ? AND id <> ? AND starts_at < ? AND ends_at > ? LIMIT 1', [shift.user_id, shift.id, end, start], conn);
    if (clash) throw problem('The employee already has a shift during those hours.', 409);
    const leave = await queryOne("SELECT id FROM leave_requests WHERE user_id = ? AND status = 'APPROVED' AND starts_on <= ? AND ends_on >= ? LIMIT 1", [shift.user_id, hotelDate(new Date(end.getTime()-1)), hotelDate(start)], conn);
    if (leave) throw problem('The employee has approved leave during this shift.', 409);
    await query('UPDATE shifts SET starts_at = ?, ends_at = ?, note = ? WHERE id = ?', [start, end, text(body.note, 200, 'Shift note', false), shift.id], conn);
    await notify(shift.user_id, 'Your shift assignment was modified. Review Shifts & Leave.', conn);
    await log(actor, `Modified shift ${shift.id} for employee ${shift.user_id}`, conn);
  });
}
async function clockAttendance(actor, action) {
  if (actor.role !== "STAFF" || !["clock_in", "clock_out"].includes(action)) throw problem("Only active employees can record attendance.", 403);
  return withTransaction(async (conn) => {
    await queryOne("SELECT id FROM users WHERE id = ? FOR UPDATE", [actor.id], conn);
    const today = rules.todayIso();
    const attendance = await queryOne("SELECT * FROM attendance WHERE user_id = ? AND work_date = ? FOR UPDATE", [actor.id, today], conn);
    if (action === "clock_in") {
      if (attendance) throw problem("Attendance has already been recorded today.", 409);
      await query("INSERT INTO attendance (user_id, work_date, clock_in) VALUES (?, ?, NOW(6))", [actor.id, today], conn);
    } else {
      if (!attendance || attendance.clock_out) throw problem("No open attendance entry exists today.", 409);
      await query("UPDATE attendance SET clock_out = NOW(6) WHERE id = ?", [attendance.id], conn);
    }
    await log(actor, `Attendance ${action} on ${today}`, conn);
  });
}
async function requestLeave(actor, body) {
  if (actor.role !== "STAFF") throw problem("Only employees can request leave.", 403);
  let start, end;
  try { start = rules.formatIsoDate(body.starts_on); end = rules.formatIsoDate(body.ends_on); } catch { throw problem("Enter valid leave dates."); }
  if (end < start || start < rules.todayIso()) throw problem("Leave dates must start today or later and end after the start.");
  const reason = text(body.reason, 500, "Leave reason");
  return withTransaction(async (conn) => {
    await queryOne("SELECT id FROM users WHERE id = ? FOR UPDATE", [actor.id], conn);
    const clash = await queryOne("SELECT id FROM leave_requests WHERE user_id = ? AND status IN ('PENDING', 'APPROVED') AND starts_on <= ? AND ends_on >= ? LIMIT 1", [actor.id, end, start], conn);
    if (clash) throw problem("You already have a leave request for those dates.", 409);
    await query("INSERT INTO leave_requests (user_id, starts_on, ends_on, reason) VALUES (?, ?, ?, ?)", [actor.id, start, end, reason], conn);
    await log(actor, `Leave requested ${start} to ${end}`, conn);
  });
}
async function decideLeave(actor, requestId, status) {
  if (!["APPROVED", "REJECTED"].includes(status)) throw problem("Choose approve or reject.");
  return withTransaction(async (conn) => {
    const candidate = await queryOne("SELECT user_id FROM leave_requests WHERE id = ?", [id(requestId)], conn);
    if (!candidate) throw problem("Leave request not found.", 404);
    if (String(candidate.user_id) === String(actor.id)) throw problem("Employees cannot approve their own leave.", 403);
    await scopedEmployee(actor, candidate.user_id, conn);
    const request = await queryOne("SELECT * FROM leave_requests WHERE id = ? FOR UPDATE", [requestId], conn);
    if (request.status !== "PENDING") throw problem("This leave request has already been decided.", 409);
    await query("UPDATE leave_requests SET status = ?, approved_by = ? WHERE id = ?", [status, actor.id, request.id], conn);
    await notify(request.user_id, `Leave request #${request.id}: ${status.toLowerCase()}.`, conn);
    await log(actor, `Leave request ${request.id}: ${status}`, conn);
  });
}

async function loadEvent(actor, reservationId, conn, lock = false) {
  const event = await queryOne(`SELECT * FROM venue_reservations WHERE id = ? AND kind = 'BANQUET'${lock ? " FOR UPDATE" : ""}`, [id(reservationId, "event reservation")], conn);
  if (!event) throw problem("Event reservation not found.", 404);
  if (actor.role === "CUSTOMER") {
    if (String(event.customer_id) !== String(actor.id)) throw problem("Event reservation not found.", 404);
  } else operationAccess(actor, "banquet.manage", "MANAGEMENT");
  return event;
}

async function eventStatementInTransaction(actor, reservationId, conn) {
  const event = await loadEvent(actor, reservationId, conn, true);
  let folio = await queryOne("SELECT * FROM event_folios WHERE reservation_id = ?", [event.id], conn);
  // Existing reservations receive a persistent tax snapshot on their first financial action.
  if (!folio) {
    const settings = await require("./siteService").getSiteSettings(conn);
    await query("INSERT INTO event_folios (reservation_id, rental_amount, tax_rate) VALUES (?, ?, ?)", [event.id, event.quoted_amount, settings.service_gst], conn);
    folio = await queryOne("SELECT * FROM event_folios WHERE reservation_id = ?", [event.id], conn);
  }
  const charges = await query("SELECT * FROM event_charges WHERE reservation_id = ? ORDER BY id", [event.id], conn);
  const entries = await query("SELECT * FROM event_cash_entries WHERE reservation_id = ? ORDER BY id", [event.id], conn);
  let subtotal = rules.toPaise(folio.rental_amount), tax = rules.toPaise(rules.percentOf(folio.rental_amount, folio.tax_rate));
  const lines = [{ label: "Hall rental", amount: rules.money(folio.rental_amount), tax_rate: rules.money(folio.tax_rate) }];
  for (const charge of charges) {
    subtotal += rules.toPaise(charge.amount);
    tax += rules.toPaise(rules.percentOf(charge.amount, charge.tax_rate));
    lines.push({ label: charge.label, amount: rules.money(charge.amount), tax_rate: rules.money(charge.tax_rate) });
  }
  if (event.status === "CANCELLED") { subtotal = 0; tax = 0; }
  let collected = 0, refunded = 0;
  for (const entry of entries) {
    if (entry.kind === "COLLECT") collected += rules.toPaise(entry.amount);
    else refunded += rules.toPaise(entry.amount);
  }
  const total = subtotal + tax, net = collected - refunded;
  const invoice = await queryOne("SELECT * FROM event_invoices WHERE reservation_id = ?", [event.id], conn);
  return { event, lines, entries, invoice, subtotal: rules.fromPaise(subtotal), tax: rules.fromPaise(tax), total: rules.fromPaise(total), collected: rules.fromPaise(collected), refunded: rules.fromPaise(refunded), balance: rules.fromPaise(Math.max(total - net, 0)), refund_due: rules.fromPaise(Math.max(net - total, 0)), state: net > total ? "Refund pending" : refunded > 0 ? net === 0 ? "Refunded" : "Partially refunded" : net === total && total > 0 ? "Paid" : net > 0 ? "Partially paid" : "Unpaid" };
}

async function eventStatement(actor, reservationId) {
  return withTransaction((conn) => eventStatementInTransaction(actor, reservationId, conn));
}

function cashAmount(value) {
  let amount;
  try { amount = rules.toPaise(value); } catch { throw problem("Enter a valid cash amount."); }
  if (!Number.isSafeInteger(amount) || amount <= 0) throw problem("Cash amount must be above zero.");
  return amount;
}

async function eventCash(actor, reservationId, body, kind) {
  operationAccess(actor, "banquet.manage", "MANAGEMENT");
  assertCan(actor, kind === "COLLECT" ? "payments.record" : "refunds.approve");
  const amount = cashAmount(body.amount), note = text(body.note, 200, "Cash collection or refund reason");
  const entryKey = String(body.key || "");
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(entryKey)) throw problem("Reload the cash form and try again.");
  return withTransaction(async (conn) => {
    const statement = await eventStatementInTransaction(actor, reservationId, conn);
    const previous = await queryOne("SELECT * FROM event_cash_entries WHERE entry_key = ?", [entryKey], conn);
    if (previous) {
      if (String(previous.reservation_id) !== String(statement.event.id) || previous.kind !== kind || rules.toPaise(previous.amount) !== amount) throw problem("This cash collection key was already used for another entry.", 409);
      return previous;
    }
    if (kind === "COLLECT") {
      if (statement.event.status === "CANCELLED" || amount > rules.toPaise(statement.balance)) throw problem("Cash collection exceeds this event's outstanding amount.", 409);
    } else if (statement.event.status !== "CANCELLED" || amount > rules.toPaise(statement.refund_due)) {
      throw problem("Only cancelled events with an eligible collected balance can receive a manual cash refund.", 409);
    }
    const result = await query("INSERT INTO event_cash_entries (reservation_id, kind, amount, entry_key, note, actor_id) VALUES (?, ?, ?, ?, ?, ?)", [statement.event.id, kind, rules.fromPaise(amount), entryKey, note, actor.id], conn);
    await notify(statement.event.customer_id, `Event #${statement.event.id}: ${kind === "COLLECT" ? "cash collection" : "approved cash refund"} INR ${rules.moneyStr(body.amount)}. Receipt EVENT-CASH-${result.insertId}.`, conn);
    await log(actor, `Event ${statement.event.id}: ${kind} cash ${rules.moneyStr(body.amount)} receipt ${result.insertId}`, conn);
    return queryOne("SELECT * FROM event_cash_entries WHERE id = ?", [result.insertId], conn);
  });
}
async function recordEventCash(actor, reservationId, body) { return eventCash(actor, reservationId, body, "COLLECT"); }
async function refundEventCash(actor, reservationId, body) { return eventCash(actor, reservationId, body, "REFUND"); }

async function addEventCharge(actor, reservationId, body) {
  operationAccess(actor, "banquet.manage", "MANAGEMENT");
  const amount = cashAmount(body.amount), label = text(body.label, 150, "Service charge description");
  return withTransaction(async (conn) => {
    const statement = await eventStatementInTransaction(actor, reservationId, conn);
    if (statement.invoice || ["CANCELLED", "COMPLETED"].includes(statement.event.status)) throw problem("The event folio is closed to additional charges.", 409);
    const settings = await require("./siteService").getSiteSettings(conn);
    await query("INSERT INTO event_charges (reservation_id, label, amount, tax_rate, actor_id) VALUES (?, ?, ?, ?, ?)", [statement.event.id, label, rules.fromPaise(amount), settings.service_gst, actor.id], conn);
    await log(actor, `Event ${statement.event.id}: added ${label} INR ${rules.moneyStr(body.amount)}`, conn);
  });
}

async function finalizeEventInvoice(actor, reservationId) {
  operationAccess(actor, "banquet.manage", "MANAGEMENT");
  assertCan(actor, "payments.view");
  return withTransaction(async (conn) => {
    const statement = await eventStatementInTransaction(actor, reservationId, conn);
    if (statement.invoice) return statement.invoice;
    if (!["COMPLETED", "CANCELLED"].includes(statement.event.status)) throw problem("Complete or cancel the event before issuing a final invoice.", 409);
    const settings = await require("./siteService").getSiteSettings(conn);
    const guest = await queryOne("SELECT full_name, email FROM users WHERE id = ?", [statement.event.customer_id], conn);
    const number = `EVT-INV-${rules.todayIso().slice(0, 4)}-${String(statement.event.id).padStart(6, "0")}`;
    const lines = statement.event.status === "CANCELLED" ? statement.lines.map((line) => ({ label: `${line.label} (waived on cancellation)`, amount: 0, tax_rate: 0 })) : statement.lines;
    const data = { hotel: settings.hotel_name, address: [settings.address, settings.city, settings.state, settings.pin_code].filter(Boolean).join(", "), guest: guest.full_name, email: guest.email, event_id: statement.event.id, status: statement.event.status, lines, subtotal: statement.subtotal, tax: statement.tax, total: statement.total, collected: statement.collected, refunded: statement.refunded, balance: statement.balance, issued_on: rules.todayIso() };
    const result = await query("INSERT INTO event_invoices (reservation_id, number, data, total, issued_by) VALUES (?, ?, ?, ?, ?)", [statement.event.id, number, JSON.stringify(data), statement.total, actor.id], conn);
    await log(actor, `Issued event invoice ${number}`, conn);
    return queryOne("SELECT * FROM event_invoices WHERE id = ?", [result.insertId], conn);
  });
}

async function readEventCash(actor, cashId) {
  const entry = await queryOne("SELECT * FROM event_cash_entries WHERE id = ?", [id(cashId, "cash receipt")]);
  if (!entry) throw problem("Receipt not found.", 404);
  const event = await loadEvent(actor, entry.reservation_id);
  return { entry, event };
}

async function generatePayroll(actor, body) {
  const month = String(body.month || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || Number(month.slice(0, 4)) < 1900) throw problem("Select a valid payroll month.");
  const start = `${month}-01`, end = rules.addDaysIso(`${month}-${new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate()}`, 1);
  if (end > rules.todayIso()) throw problem("Payroll can be finalized only after the month has ended.");
  const daysInMonth = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate();
  const scheduledDays = integer(body.scheduled_days, 1, daysInMonth, "Scheduled workdays");
  return withTransaction(async (conn) => {
    const employee = await scopedEmployee(actor, body.user_id, conn);
    const profile = await queryOne("SELECT * FROM staff WHERE user_id = ?", [employee.user_id], conn);
    assertCan(actor, "staff.salary", { department: profile.department, assigned_to_id: employee.user_id });
    const existing = await queryOne("SELECT id FROM payroll_runs WHERE user_id = ? AND period_month = ?", [employee.user_id, month], conn);
    if (existing) throw problem("Payroll for this employee and month has already been finalized.", 409);
    const attended = await queryOne("SELECT COUNT(*) AS n FROM attendance WHERE user_id = ? AND work_date >= ? AND work_date < ? AND clock_out IS NOT NULL", [employee.user_id, start, end], conn);
    const paidDays = Math.min(Number(attended.n), scheduledDays), salary = rules.toPaise(profile.salary);
    const net = Math.floor((salary * paidDays + Math.floor(scheduledDays / 2)) / scheduledDays);
    if (!Number.isSafeInteger(net)) throw problem("Payroll amount exceeds the supported range.");
    const number = `PAY-${month.replace("-", "")}-${employee.user_id}`;
    const result = await query("INSERT INTO payroll_runs (user_id, period_month, salary, scheduled_days, paid_days, net_amount, number, issued_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [employee.user_id, month, rules.fromPaise(salary), scheduledDays, paidDays, rules.fromPaise(net), number, actor.id], conn);
    await log(actor, `Finalized payroll ${number}`, conn);
    await notify(employee.user_id, `Payslip ${number} is available in Workforce.`, conn);
    return queryOne("SELECT * FROM payroll_runs WHERE id = ?", [result.insertId], conn);
  });
}

async function readPayroll(actor, payrollId) {
  const record = await queryOne("SELECT p.*, u.full_name, s.department FROM payroll_runs p JOIN users u ON p.user_id = u.id JOIN staff s ON p.user_id = s.user_id WHERE p.id = ?", [id(payrollId, "payslip")]);
  if (!record) throw problem("Payslip not found.", 404);
  if (String(record.user_id) !== String(actor.id)) {
    const scope = workforceScope(actor);
    if (!scope.manager || (actor.role !== "ADMIN" && !actor.grants?.some((g) => g.code === "hr.manage" && (g.scope === "hotel" || g.scope === "department" && record.department === actor.staffProfile?.department)))) throw problem("Payslip not found.", 404);
    assertCan(actor, "staff.salary", { department: record.department, assigned_to_id: record.user_id });
  }
  return record;
}

async function tableOrderStatementInTransaction(actor, orderId, conn) {
  const order = await queryOne("SELECT * FROM restaurant_orders WHERE id = ? FOR UPDATE", [id(orderId, "restaurant order")], conn);
  if (!order) throw problem("Restaurant order not found.", 404);
  if (actor.role === "CUSTOMER") {
    if (String(actor.id) !== String(order.customer_id)) throw problem("Restaurant order not found.", 404);
  } else operationAccess(actor, "restaurant.manage", "RESTAURANT");
  if (order.booking_id) throw problem("Room service is billed through the guest's room folio. Separate table-order cash collection is not allowed.", 409);
  let bill = await queryOne("SELECT * FROM restaurant_bills WHERE order_id = ?", [order.id], conn);
  if (!bill) {
    const settings = await require("./siteService").getSiteSettings(conn);
    const tax = rules.percentOf(order.total, settings.service_gst);
    await query("INSERT INTO restaurant_bills (order_id, subtotal, tax_rate, tax, total, invoice_data) VALUES (?, ?, ?, ?, ?, '')", [order.id, order.total, settings.service_gst, tax, rules.fromPaise(rules.toPaise(order.total) + rules.toPaise(tax))], conn);
    bill = await queryOne("SELECT * FROM restaurant_bills WHERE order_id = ?", [order.id], conn);
  }
  const lines = await query("SELECT l.*, m.name FROM restaurant_order_lines l JOIN menu_items m ON l.item_id = m.id WHERE l.order_id = ? ORDER BY l.id", [order.id], conn);
  const entries = await query("SELECT * FROM restaurant_cash_entries WHERE order_id = ? ORDER BY id", [order.id], conn);
  let collected = 0, refunded = 0;
  for (const entry of entries) if (entry.kind === "COLLECT") collected += rules.toPaise(entry.amount); else refunded += rules.toPaise(entry.amount);
  const total = order.status === "CANCELLED" ? 0 : rules.toPaise(bill.total), net = collected - refunded;
  return { order, bill, lines, entries, subtotal: order.status === "CANCELLED" ? 0 : rules.money(bill.subtotal), tax: order.status === "CANCELLED" ? 0 : rules.money(bill.tax), total: rules.fromPaise(total), collected: rules.fromPaise(collected), refunded: rules.fromPaise(refunded), balance: rules.fromPaise(Math.max(total - net, 0)), refund_due: rules.fromPaise(Math.max(net - total, 0)), state: net > total ? "Refund pending" : refunded > 0 ? net === 0 ? "Refunded" : "Partially refunded" : total > 0 && net === total ? "Paid" : net > 0 ? "Partially paid" : order.status === "CANCELLED" ? "Cancelled — no balance" : "Unpaid" };
}

async function finalizeTableBill(actor, orderId, conn) {
  const statement = await tableOrderStatementInTransaction(actor, orderId, conn);
  if (statement.bill.invoice_data) return;
  const settings = await require("./siteService").getSiteSettings(conn);
  const guest = await queryOne("SELECT full_name, email FROM users WHERE id = ?", [statement.order.customer_id], conn);
  const number = `DIN-INV-${rules.todayIso().slice(0, 4)}-${String(statement.order.id).padStart(6, "0")}`;
  const data = { hotel: settings.hotel_name, address: [settings.address, settings.city, settings.state].filter(Boolean).join(", "), guest: guest.full_name, email: guest.email, order_id: statement.order.id, status: statement.order.status, subtotal: statement.subtotal, tax_rate: rules.money(statement.bill.tax_rate), tax: statement.tax, total: statement.total, lines: statement.lines.map((line) => ({ name: line.name, quantity: line.quantity, unit_price: statement.order.status === "CANCELLED" ? 0 : line.unit_price })), issued_on: rules.todayIso() };
  await query("UPDATE restaurant_bills SET invoice_number = ?, invoice_data = ? WHERE order_id = ?", [number, JSON.stringify(data), statement.order.id], conn);
  await log(actor, `Issued restaurant invoice ${number}`, conn);
}

async function tableOrderStatement(actor, orderId) { return withTransaction((conn) => tableOrderStatementInTransaction(actor, orderId, conn)); }

async function tableOrderCash(actor, orderId, body, kind) {
  operationAccess(actor, "restaurant.manage", "RESTAURANT");
  assertCan(actor, kind === "COLLECT" ? "payments.record" : "refunds.approve");
  const amount = cashAmount(body.amount), note = text(body.note, 200, "Cash collection or refund note"), entryKey = String(body.key || "");
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(entryKey)) throw problem("Reload the cash form and try again.");
  return withTransaction(async (conn) => {
    const statement = await tableOrderStatementInTransaction(actor, orderId, conn);
    const previous = await queryOne("SELECT * FROM restaurant_cash_entries WHERE entry_key = ?", [entryKey], conn);
    if (previous) {
      if (String(previous.order_id) !== String(statement.order.id) || previous.kind !== kind || rules.toPaise(previous.amount) !== amount) throw problem("This cash key was already used for another transaction.", 409);
      return previous;
    }
    if (kind === "COLLECT") {
      if (statement.order.status === "CANCELLED" || amount > rules.toPaise(statement.balance)) throw problem("Cash collection exceeds the restaurant bill's outstanding amount.", 409);
    } else if (statement.order.status !== "CANCELLED" || amount > rules.toPaise(statement.refund_due)) throw problem("Refund only the eligible cash balance on a cancelled order.", 409);
    const result = await query("INSERT INTO restaurant_cash_entries (order_id, kind, amount, entry_key, note, actor_id) VALUES (?, ?, ?, ?, ?, ?)", [statement.order.id, kind, rules.fromPaise(amount), entryKey, note, actor.id], conn);
    await log(actor, `Restaurant order ${statement.order.id}: ${kind} cash ${rules.moneyStr(body.amount)} receipt DIN-CASH-${result.insertId}`, conn);
    await notify(statement.order.customer_id, `Restaurant order #${statement.order.id}: ${kind === "COLLECT" ? "cash received" : "approved cash refund"} INR ${rules.moneyStr(body.amount)}. Receipt DIN-CASH-${result.insertId}.`, conn);
    return queryOne("SELECT * FROM restaurant_cash_entries WHERE id = ?", [result.insertId], conn);
  });
}
async function recordTableOrderCash(actor, orderId, body) { return tableOrderCash(actor, orderId, body, "COLLECT"); }
async function refundTableOrderCash(actor, orderId, body) { return tableOrderCash(actor, orderId, body, "REFUND"); }
async function readTableOrderCash(actor, cashId) {
  const entry = await queryOne("SELECT * FROM restaurant_cash_entries WHERE id = ?", [id(cashId, "restaurant receipt")]);
  if (!entry) throw problem("Restaurant receipt not found.", 404);
  const statement = await tableOrderStatement(actor, entry.order_id);
  return { entry, order: statement.order };
}

module.exports = { problem, id, integer, instant, range, venueConfig, operationAccess, workforceScope, saveVenue, saveMenuItem, toggleMenuItem, reserveVenue, changeReservation, createOrder, changeOrder, assignShift, modifyShift, clockAttendance, requestLeave, decideLeave, eventStatement, recordEventCash, refundEventCash, addEventCharge, finalizeEventInvoice, readEventCash, generatePayroll, readPayroll, tableOrderStatement, recordTableOrderCash, refundTableOrderCash, readTableOrderCash };
