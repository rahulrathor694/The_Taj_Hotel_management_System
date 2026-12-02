const { query } = require("../config/database");
const { can } = require("../services/authorizationService");
const operations = require("../services/operationsService");

async function customerOptions() {
  return query("SELECT id, full_name, email FROM users WHERE role = 'CUSTOMER' AND is_active = 1 ORDER BY full_name LIMIT 500");
}
async function stays(actor, manager) {
  return query(`SELECT b.id, b.reference, r.number AS room_number, b.customer_id FROM bookings b JOIN rooms r ON b.room_id = r.id WHERE b.status = 'CHECKED_IN' ${manager ? "" : "AND b.customer_id = ?"} ORDER BY r.number`, manager ? [] : [actor.id]);
}
async function restaurant(req, res, next) {
  try {
    const actor = req.user, manager = can(actor, "restaurant.manage", { department: "RESTAURANT" });
    if (actor.role !== "CUSTOMER" && !manager) return res.status(403).render("errors/403");
    if (req.method === "POST") {
      const action = String(req.body.action || "");
      if (action === "add_table") await operations.saveVenue(actor, "RESTAURANT", req.body);
      else if (action === "add_menu") await operations.saveMenuItem(actor, req.body);
      else if (action === "toggle_menu") await operations.toggleMenuItem(actor, req.body.item_id);
      else if (action === "reserve") await operations.reserveVenue(actor, "RESTAURANT", req.body);
      else if (action === "reservation_status") await operations.changeReservation(actor, req.body.reservation_id, req.body.status);
      else if (action === "order") await operations.createOrder(actor, req.body);
      else if (action === "order_status") await operations.changeOrder(actor, req.body.order_id, req.body.status, req.body.cancellation_reason);
      else throw operations.problem("Unknown restaurant action.");
      req.flash("success", "Restaurant request saved.");
      return res.redirect("/operations/restaurant/");
    }
    const [tables, menu, orders, reservations, activeStays, customers, inventory] = await Promise.all([
      query("SELECT * FROM restaurant_tables WHERE is_active = 1 ORDER BY name"),
      query(`SELECT * FROM menu_items ${manager ? "" : "WHERE is_available = 1"} ORDER BY category, name`),
      query(`SELECT o.*, u.full_name AS guest_name, b.reference AS booking_reference, t.name AS table_name FROM restaurant_orders o JOIN users u ON o.customer_id = u.id LEFT JOIN bookings b ON o.booking_id = b.id LEFT JOIN restaurant_tables t ON o.table_id = t.id ${manager ? "" : "WHERE o.customer_id = ?"} ORDER BY o.created_at DESC LIMIT 100`, manager ? [] : [actor.id]),
      query(`SELECT v.*, t.name AS venue_name, u.full_name AS guest_name FROM venue_reservations v JOIN restaurant_tables t ON v.venue_id = t.id JOIN users u ON v.customer_id = u.id WHERE v.kind = 'RESTAURANT' ${manager ? "" : "AND v.customer_id = ?"} ORDER BY v.starts_at DESC LIMIT 100`, manager ? [] : [actor.id]),
      stays(actor, manager), manager ? customerOptions() : Promise.resolve([]),
      manager ? query("SELECT id, name, unit, quantity FROM inventory ORDER BY name") : Promise.resolve([]),
    ]);
    const lines = orders.length ? await query(`SELECT l.*, m.name FROM restaurant_order_lines l JOIN menu_items m ON l.item_id = m.id WHERE l.order_id IN (${orders.map(() => "?").join(",")}) ORDER BY l.id`, orders.map((o) => o.id)) : [];
    for (const order of orders) order.lines = lines.filter((line) => String(line.order_id) === String(order.id));
    let restaurantMetrics;
    if (manager) {
      const today = require('../services/rulesService').todayIso();
      const start = new Date(`${today}T00:00:00+05:30`), end = new Date(start.getTime() + 86400000);
      const [metrics] = await query(`SELECT
        SUM(CASE WHEN created_at >= ? AND created_at < ? THEN 1 ELSE 0 END) AS today_orders,
        SUM(CASE WHEN status IN ('REQUESTED','ACCEPTED') THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'PREPARING' THEN 1 ELSE 0 END) AS preparing,
        SUM(CASE WHEN status = 'READY' THEN 1 ELSE 0 END) AS ready,
        SUM(CASE WHEN status = 'COMPLETED' AND created_at >= ? AND created_at < ? THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status IN ('DELIVERED','COMPLETED') AND created_at >= ? AND created_at < ? THEN total ELSE 0 END) AS revenue
        FROM restaurant_orders`, [start,end,start,end,start,end]);
      const money = require('../services/rulesService').inr;
      restaurantMetrics = [["Today's Orders",Number(metrics.today_orders||0)],['Pending Orders',Number(metrics.pending||0)],['Preparing',Number(metrics.preparing||0)],['Ready to Serve',Number(metrics.ready||0)],['Completed Orders',Number(metrics.completed||0)],["Today's Served Revenue",money(metrics.revenue||0)]];
    }
    res.render("operations/restaurant", { title: "Restaurant & Kitchen", manager, tables, menu, orders, reservations, activeStays, customers, inventory, restaurantMetrics });
  } catch (err) { handleError(err, req, res, next, "/operations/restaurant/"); }
}

async function banquet(req, res, next) {
  try {
    const actor = req.user, manager = can(actor, "banquet.manage", { department: "MANAGEMENT" });
    if (actor.role !== "CUSTOMER" && !manager) return res.status(403).render("errors/403");
    if (req.method === "POST") {
      const action = String(req.body.action || "");
      if (action === "add_hall") await operations.saveVenue(actor, "BANQUET", req.body);
      else if (action === "reserve") await operations.reserveVenue(actor, "BANQUET", req.body);
      else if (action === "reservation_status") await operations.changeReservation(actor, req.body.reservation_id, req.body.status);
      else throw operations.problem("Unknown event action.");
      req.flash("success", "Event request saved.");
      return res.redirect("/operations/banquet/");
    }
    const [halls, reservations, customers] = await Promise.all([
      query("SELECT * FROM banquet_halls WHERE is_active = 1 ORDER BY name"),
      query(`SELECT v.*, h.name AS venue_name, u.full_name AS guest_name FROM venue_reservations v JOIN banquet_halls h ON v.venue_id = h.id JOIN users u ON v.customer_id = u.id WHERE v.kind = 'BANQUET' ${manager ? "" : "AND v.customer_id = ?"} ORDER BY v.starts_at DESC LIMIT 100`, manager ? [] : [actor.id]),
      manager ? customerOptions() : Promise.resolve([]),
    ]);
    let eventMetrics = [];
    if (manager) {
      const settings = await require('../services/siteService').getSiteSettings();
      const [summary] = await query(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN starts_at >= ? AND status IN ('PENDING','CONFIRMED') THEN 1 ELSE 0 END) AS upcoming,
        SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'CONFIRMED' THEN 1 ELSE 0 END) AS confirmed
        FROM venue_reservations WHERE kind = 'BANQUET'`, [new Date()]);
      const [outstanding] = await query(`SELECT COALESCE(SUM(CASE WHEN v.status='CANCELLED' THEN 0 ELSE
        GREATEST(COALESCE(f.rental_amount,v.quoted_amount) + ROUND(COALESCE(f.rental_amount,v.quoted_amount)*COALESCE(f.tax_rate,?)/100,2)
        + COALESCE((SELECT SUM(c.amount+ROUND(c.amount*c.tax_rate/100,2)) FROM event_charges c WHERE c.reservation_id=v.id),0)
        - COALESCE((SELECT SUM(CASE WHEN e.kind='COLLECT' THEN e.amount ELSE -e.amount END) FROM event_cash_entries e WHERE e.reservation_id=v.id),0),0) END),0) AS balance
        FROM venue_reservations v LEFT JOIN event_folios f ON f.reservation_id=v.id WHERE v.kind='BANQUET'`, [settings.service_gst]);
      const [available] = await query(`SELECT COUNT(*) AS n FROM banquet_halls h WHERE h.is_active=1 AND NOT EXISTS
        (SELECT 1 FROM venue_reservations v WHERE v.kind='BANQUET' AND v.venue_id=h.id AND v.status IN ('PENDING','CONFIRMED') AND v.starts_at<=? AND v.ends_at>?)`, [new Date(),new Date()]);
      eventMetrics = [['Total Events',Number(summary.total)],['Upcoming Events',Number(summary.upcoming||0)],['Pending Enquiries',Number(summary.pending||0)],['Confirmed Events',Number(summary.confirmed||0)],['Available Halls',Number(available.n)],['Outstanding Amount',require('../services/rulesService').inr(outstanding.balance)]];
    }
    res.render("operations/banquet", { title: "Banquets & Events", manager, halls, reservations, customers, eventMetrics });
  } catch (err) { handleError(err, req, res, next, "/operations/banquet/"); }
}

async function workforce(req, res, next) {
  try {
    if (!["STAFF", "ADMIN"].includes(req.user.role)) return res.status(403).render("errors/403");
    const actor = req.user, scope = operations.workforceScope(actor);
    if (req.method === "POST") {
      const action = String(req.body.action || "");
      if (action === "assign_shift") await operations.assignShift(actor, req.body);
      else if (action === "modify_shift") await operations.modifyShift(actor, req.body);
      else if (action === "clock_in" || action === "clock_out") await operations.clockAttendance(actor, action);
      else if (action === "leave") await operations.requestLeave(actor, req.body);
      else if (action === "leave_status") await operations.decideLeave(actor, req.body.leave_id, req.body.status);
      else if (action === "payroll") await operations.generatePayroll(actor, req.body);
      else throw operations.problem("Unknown workforce action.");
      req.flash("success", "Workforce record saved.");
      return res.redirect("/operations/workforce/");
    }
    const todayIso = require("../services/rulesService").todayIso();
    let selectedDate = String(req.query.date || todayIso).trim();
    try { selectedDate = require('../services/rulesService').formatIsoDate(selectedDate); } catch { selectedDate = todayIso; }
    const selectedView = req.query.view === 'week' ? 'week' : 'day';
    const periodStart = new Date(`${selectedDate}T00:00:00+05:30`);
    const periodEnd = new Date(periodStart.getTime() + (selectedView === 'week' ? 7 : 1) * 86400000);
    const selectedDept = String(req.query.department || "").trim();
    const shiftConditions = [`(${scope.sql})`];
    const shiftParams = [...scope.params];
    if (selectedDate) {
      shiftConditions.push("sh.starts_at < ? AND sh.ends_at > ?");
      shiftParams.push(periodEnd, periodStart);
    }
    if (selectedDept) {
      shiftConditions.push("s.department = ?");
      shiftParams.push(selectedDept);
    }
    const [employees, shifts, attendance, leaveRequests, scheduledRow, onDutyRow, onLeaveRow, pendingRow] = await Promise.all([
      query(`SELECT s.user_id, s.department, u.full_name FROM staff s JOIN users u ON s.user_id = u.id WHERE u.is_active = 1 AND (${scope.sql}) ORDER BY u.full_name`, scope.params),
      query(`SELECT sh.*, u.full_name, s.department FROM shifts sh JOIN staff s ON sh.user_id = s.user_id JOIN users u ON sh.user_id = u.id WHERE ${shiftConditions.join(" AND ")} ORDER BY sh.starts_at DESC LIMIT 100`, shiftParams),
      query(`SELECT a.*, u.full_name, s.department FROM attendance a JOIN staff s ON a.user_id = s.user_id JOIN users u ON a.user_id = u.id WHERE (${scope.sql}) ORDER BY a.work_date DESC, a.clock_in DESC LIMIT 100`, scope.params),
      query(`SELECT l.*, u.full_name, s.department FROM leave_requests l JOIN staff s ON l.user_id = s.user_id JOIN users u ON l.user_id = u.id WHERE (${scope.sql}) ORDER BY l.starts_on DESC LIMIT 100`, scope.params),
      query(`SELECT COUNT(*) AS count FROM shifts sh JOIN staff s ON sh.user_id = s.user_id WHERE (${scope.sql}) AND DATE(sh.starts_at) <= ? AND DATE(sh.ends_at) >= ?`, [...scope.params, todayIso, todayIso]),
      query(`SELECT COUNT(*) AS count FROM attendance a JOIN staff s ON a.user_id = s.user_id WHERE (${scope.sql}) AND a.work_date = ? AND a.clock_out IS NULL`, [...scope.params, todayIso]),
      query(`SELECT COUNT(*) AS count FROM leave_requests l JOIN staff s ON l.user_id = s.user_id WHERE (${scope.sql}) AND l.status = 'APPROVED' AND l.starts_on <= ? AND l.ends_on >= ?`, [...scope.params, todayIso, todayIso]),
      query(`SELECT COUNT(*) AS count FROM leave_requests l JOIN staff s ON l.user_id = s.user_id WHERE (${scope.sql}) AND l.status = 'PENDING'`, scope.params),
    ]);
    const [absent] = await query(`SELECT COUNT(DISTINCT sh.user_id) AS n FROM shifts sh JOIN staff s ON s.user_id=sh.user_id
      WHERE (${scope.sql}) AND sh.starts_at >= ? AND sh.ends_at <= ?
      AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.user_id=sh.user_id AND a.work_date=?)
      AND NOT EXISTS (SELECT 1 FROM leave_requests l WHERE l.user_id=sh.user_id AND l.status='APPROVED' AND l.starts_on<=? AND l.ends_on>=?)`,
      [...scope.params,new Date(`${todayIso}T00:00:00+05:30`),new Date(),todayIso,todayIso,todayIso]);
    const kpis = {
      absent: Number(absent.n||0),
      scheduledToday: Number(scheduledRow[0]?.count || 0),
      onDuty: Number(onDutyRow[0]?.count || 0),
      onLeave: Number(onLeaveRow[0]?.count || 0),
      pendingRequests: Number(pendingRow[0]?.count || 0),
    };
    const departments = [...new Set(employees.map((e) => e.department).filter(Boolean))].sort();
    const payrollManager = scope.manager && can(actor, "staff.salary");
    let payrolls = [];
    if (payrollManager) {
      payrolls = await query(`SELECT p.*, u.full_name, s.department FROM payroll_runs p JOIN staff s ON p.user_id = s.user_id JOIN users u ON p.user_id = u.id WHERE (${scope.sql}) ORDER BY p.period_month DESC, u.full_name LIMIT 100`, scope.params);
      payrolls = payrolls.filter((record) => can(actor, "staff.salary", { department: record.department, assigned_to_id: record.user_id }));
    } else payrolls = await query("SELECT p.*, u.full_name FROM payroll_runs p JOIN users u ON p.user_id = u.id WHERE p.user_id = ? ORDER BY p.period_month DESC LIMIT 100", [actor.id]);
    const toLocalInput = value => new Date(new Date(value).getTime()+19800000).toISOString().slice(0,16);
    res.render("operations/workforce", { title: "Shifts & Leave", manager: scope.manager, employees, shifts, attendance, leaveRequests, payrollManager, payrolls, kpis, wfKpis: kpis, departments, selectedDate, selectedDept, selectedView, todayIso, toLocalInput });
  } catch (err) { handleError(err, req, res, next, "/operations/workforce/"); }
}

async function banquetQuotation(req, res, next) {
  try {
    const reservationId = operations.id(req.params.pk, "reservation");
    const actor = req.user, manager = can(actor, "banquet.manage", { department: "MANAGEMENT" });
    if (actor.role !== "CUSTOMER" && !manager) return res.status(403).render("errors/403");
    const rows = await query(`SELECT v.*, h.name AS venue_name, u.full_name AS guest_name FROM venue_reservations v JOIN banquet_halls h ON v.venue_id = h.id JOIN users u ON v.customer_id = u.id WHERE v.id = ? AND v.kind = 'BANQUET' ${manager ? "" : "AND v.customer_id = ?"}`, manager ? [reservationId] : [reservationId, actor.id]);
    const reservation = rows[0];
    if (!reservation) return res.status(404).render("errors/404");
    const settings = await require("../services/siteService").getSiteSettings();
    const rules = require("../services/rulesService");
    const data = [
      ["Reference", `EVENT-QUOTE-${reservation.id}`], ["Hotel", settings.hotel_name],
      ["Guest", reservation.guest_name], ["Hall", reservation.venue_name],
      ["Start (India Standard Time)", rules.formatDisplayDateTime(reservation.starts_at)],
      ["End (India Standard Time)", rules.formatDisplayDateTime(reservation.ends_at)],
      ["Guests", reservation.guests], ["Hall rental", `INR ${rules.moneyStr(reservation.quoted_amount)}`],
      ["Requirements", reservation.requirements || "No additional requirements recorded"],
      ["Scope", "Hall rental estimate only. Catering, decoration, services and applicable taxes require an agreed final quotation."],
      ["Payment", "Pay at Hotel. This quotation is not a payment receipt or final invoice."],
      ["Status", reservation.status],
    ];
    const buffer = await require("../services/pdfService").reportPdf("Event hall rental quotation", ["Detail", "Value"], data);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="event-quotation-${reservation.id}.pdf"`);
    return res.send(buffer);
  } catch (err) { return next(err); }
}

async function eventFolio(req, res, next) {
  const returnTo = `/operations/banquet/${encodeURIComponent(req.params.pk)}/folio/`;
  try {
    const eventId = operations.id(req.params.pk, "event reservation");
    if (req.method === "POST") {
      const action = String(req.body.action || "");
      if (action === "collect") await operations.recordEventCash(req.user, eventId, req.body);
      else if (action === "refund") await operations.refundEventCash(req.user, eventId, req.body);
      else if (action === "charge") await operations.addEventCharge(req.user, eventId, req.body);
      else if (action === "invoice") await operations.finalizeEventInvoice(req.user, eventId);
      else throw operations.problem("Unknown event folio action.");
      req.flash("success", "Event financial record saved.");
      return res.redirect(returnTo);
    }
    const statement = await operations.eventStatement(req.user, eventId);
    const manager = can(req.user, "banquet.manage", { department: "MANAGEMENT" });
    res.render("operations/event_folio", { title: `Event #${eventId} · folio`, statement, manager, cashKey: require("crypto").randomUUID(), refundKey: require("crypto").randomUUID() });
  } catch (err) { handleError(err, req, res, next, returnTo); }
}

async function eventReceipt(req, res, next) {
  try {
    const { entry, event } = await operations.readEventCash(req.user, req.params.pk);
    const settings = await require("../services/siteService").getSiteSettings();
    const rules = require("../services/rulesService");
    const rows = [["Receipt", `EVENT-CASH-${entry.id}`], ["Hotel", settings.hotel_name], ["Event", `#${event.id}`], ["Type", entry.kind === "COLLECT" ? "Cash collected at hotel" : "Approved manual cash refund"], ["Amount", `INR ${rules.moneyStr(entry.amount)}`], ["Date (IST)", rules.formatDisplayDateTime(entry.created_at)], ["Note", entry.note], ["Recorded by user", entry.actor_id]];
    const buffer = await require("../services/pdfService").reportPdf(entry.kind === "COLLECT" ? "Event cash receipt" : "Event cash refund receipt", ["Detail", "Value"], rows);
    res.type("pdf").set("Content-Disposition", `attachment; filename="event-cash-${entry.id}.pdf"`);
    return res.send(buffer);
  } catch (err) { return next(err); }
}

async function eventInvoice(req, res, next) {
  try {
    const statement = await operations.eventStatement(req.user, req.params.pk);
    if (!statement.invoice) throw operations.problem("A final event invoice has not been issued yet.", 404);
    const invoice = statement.invoice, data = JSON.parse(invoice.data);
    const rules = require("../services/rulesService");
    const rows = [["Invoice", invoice.number], ["Hotel", data.hotel], ["Address", data.address], ["Guest", data.guest], ["Email", data.email], ["Event", `#${data.event_id}`], ["Status", data.status], ["Issued", data.issued_on]];
    for (const line of data.lines) rows.push([line.label, `INR ${rules.moneyStr(line.amount)} · tax ${line.tax_rate}%`]);
    rows.push(["Subtotal", `INR ${rules.moneyStr(data.subtotal)}`], ["Configured tax", `INR ${rules.moneyStr(data.tax)}`], ["Invoice total", `INR ${rules.moneyStr(data.total)}`], ["Cash collected at issue", `INR ${rules.moneyStr(data.collected)}`], ["Refunded at issue", `INR ${rules.moneyStr(data.refunded)}`], ["Balance at issue", `INR ${rules.moneyStr(data.balance)}`], ["Payment", "Pay at Hotel. Subsequent cash receipts are listed separately in the event folio."]);
    const buffer = await require("../services/pdfService").reportPdf("Final event invoice", ["Detail", "Value"], rows);
    res.type("pdf").set("Content-Disposition", `attachment; filename="${invoice.number}.pdf"`);
    return res.send(buffer);
  } catch (err) { return next(err); }
}

async function payslip(req, res, next) {
  try {
    const payroll = await operations.readPayroll(req.user, req.params.pk);
    const settings = await require("../services/siteService").getSiteSettings();
    const rules = require("../services/rulesService");
    const rows = [["Payslip", payroll.number], ["Hotel", settings.hotel_name], ["Employee", payroll.full_name], ["Department", payroll.department], ["Month", payroll.period_month], ["Monthly salary snapshot", `INR ${rules.moneyStr(payroll.salary)}`], ["Scheduled workdays", payroll.scheduled_days], ["Completed attendance days", payroll.paid_days], ["Basic payroll amount", `INR ${rules.moneyStr(payroll.net_amount)}`], ["Calculation", "Monthly salary × completed attendance days ÷ scheduled workdays, rounded to the nearest minor unit."], ["Scope", "Basic attendance-based calculation only. Statutory deductions, benefits, paid-leave rules and compliance are not calculated."], ["Payment", "This payslip is a calculation record and does not confirm that salary has been paid."]];
    const buffer = await require("../services/pdfService").reportPdf("Monthly payslip", ["Detail", "Value"], rows);
    res.type("pdf").set("Content-Disposition", `attachment; filename="${payroll.number}.pdf"`);
    return res.send(buffer);
  } catch (err) { return next(err); }
}

async function tableOrderBill(req, res, next) {
  const returnTo = `/operations/restaurant/orders/${encodeURIComponent(req.params.pk)}/bill/`;
  try {
    const orderId = operations.id(req.params.pk, "restaurant order");
    if (req.method === "POST") {
      if (req.body.action === "collect") await operations.recordTableOrderCash(req.user, orderId, req.body);
      else if (req.body.action === "refund") await operations.refundTableOrderCash(req.user, orderId, req.body);
      else throw operations.problem("Unknown restaurant cash action.");
      req.flash("success", "Restaurant cash record saved.");
      return res.redirect(returnTo);
    }
    const statement = await operations.tableOrderStatement(req.user, orderId);
    res.render("operations/table_bill", { title: `Restaurant order #${orderId} · bill`, statement, manager: can(req.user, "restaurant.manage", { department: "RESTAURANT" }), cashKey: require("crypto").randomUUID(), refundKey: require("crypto").randomUUID() });
  } catch (err) { handleError(err, req, res, next, returnTo); }
}

async function tableOrderReceipt(req, res, next) {
  try {
    const { entry, order } = await operations.readTableOrderCash(req.user, req.params.pk);
    const settings = await require("../services/siteService").getSiteSettings(), rules = require("../services/rulesService");
    const rows = [["Receipt", `DIN-CASH-${entry.id}`], ["Hotel", settings.hotel_name], ["Restaurant order", `#${order.id}`], ["Type", entry.kind === "COLLECT" ? "Cash collected at hotel" : "Approved manual cash refund"], ["Amount", `INR ${rules.moneyStr(entry.amount)}`], ["Date (IST)", rules.formatDisplayDateTime(entry.created_at)], ["Note", entry.note], ["Recorded by user", entry.actor_id]];
    const buffer = await require("../services/pdfService").reportPdf("Restaurant cash receipt", ["Detail", "Value"], rows);
    return res.type("pdf").set("Content-Disposition", `attachment; filename="restaurant-cash-${entry.id}.pdf"`).send(buffer);
  } catch (err) { return next(err); }
}

async function tableOrderInvoice(req, res, next) {
  try {
    const statement = await operations.tableOrderStatement(req.user, req.params.pk);
    if (!statement.bill.invoice_data) throw operations.problem("A final restaurant invoice is available when the order is delivered or cancelled.", 404);
    const data = JSON.parse(statement.bill.invoice_data), rules = require("../services/rulesService");
    const rows = [["Invoice", statement.bill.invoice_number], ["Hotel", data.hotel], ["Address", data.address], ["Guest", data.guest], ["Restaurant order", `#${data.order_id}`], ["Status", data.status], ["Issued", data.issued_on]];
    for (const line of data.lines) rows.push([`${line.name} × ${line.quantity}`, `INR ${rules.moneyStr(rules.fromPaise(rules.toPaise(line.unit_price) * Number(line.quantity)))}`]);
    rows.push(["Subtotal", `INR ${rules.moneyStr(data.subtotal)}`], [`Configured service tax (${data.tax_rate}%)`, `INR ${rules.moneyStr(data.tax)}`], ["Total", `INR ${rules.moneyStr(data.total)}`], ["Payment", "Pay at Hotel. Cash receipts and refunds are listed separately on the restaurant bill."]);
    const buffer = await require("../services/pdfService").reportPdf("Final restaurant invoice", ["Detail", "Value"], rows);
    return res.type("pdf").set("Content-Disposition", `attachment; filename="${statement.bill.invoice_number}.pdf"`).send(buffer);
  } catch (err) { return next(err); }
}

async function inventory(req, res, next) {
  const service = require("../services/operationsInventoryService");
  try {
    operations.operationAccess(req.user, "inventory.manage", "INVENTORY");
    if (req.method === "POST") {
      const action = String(req.body.action || "");
      if (action === "supplier") await service.createSupplier(req.user, req.body);
      else if (action === "item") await service.createInventoryItem(req.user, req.body);
      else if (action === "purchase") await service.createPurchaseOrder(req.user, { ...req.body, lines: [{ item_id: req.body.item_id, quantity: req.body.quantity, unit_cost: req.body.unit_cost }] });
      else if (action === "receive") {
        const lines = Object.entries(req.body).filter(([name, value]) => /^receive_\d+$/.test(name) && Number(value) > 0).map(([name, value]) => ({ line_id: name.slice(8), quantity: value }));
        await service.receivePurchaseOrder(req.user, req.body.order_id, { ...req.body, lines });
      } else if (action === "cancel_purchase") await service.cancelPurchaseOrder(req.user, req.body.order_id);
      else if (action === "movement") await service.moveInventory(req.user, req.body);
      else throw operations.problem("Unknown inventory action.");
      req.flash("success", "Inventory record saved.");
      return res.redirect("/operations/inventory/");
    }
    const [items, suppliers, orders, movements, receipts, departments] = await Promise.all([
      query("SELECT i.*, s.name AS supplier_name, COALESCE((SELECT sm.unit_cost FROM stock_movements sm WHERE sm.item_id = i.id AND sm.kind = 'PURCHASE' ORDER BY sm.date DESC, sm.id DESC LIMIT 1), 0) AS last_cost FROM inventory i LEFT JOIN suppliers s ON i.supplier_id = s.id ORDER BY i.name"),
      query("SELECT * FROM suppliers ORDER BY name"),
      query("SELECT p.*, s.name AS supplier_name FROM purchase_orders p JOIN suppliers s ON p.supplier_id = s.id ORDER BY p.created_at DESC LIMIT 100"),
      query("SELECT o.*, i.name AS item_name, i.unit, u.full_name AS actor_name FROM inventory_operations o JOIN inventory i ON o.item_id = i.id JOIN users u ON o.actor_id = u.id ORDER BY o.created_at DESC LIMIT 100"),
      query("SELECT g.*, s.name AS supplier_name, u.full_name AS actor_name FROM goods_receipts g JOIN purchase_orders p ON g.order_id = p.id JOIN suppliers s ON p.supplier_id = s.id JOIN users u ON g.actor_id = u.id ORDER BY g.created_at DESC LIMIT 100"),
      query("SELECT name FROM departments ORDER BY name"),
    ]);
    const lines = orders.length ? await query(`SELECT l.*, i.name, i.unit FROM purchase_order_lines l JOIN inventory i ON l.item_id = i.id WHERE l.order_id IN (${orders.map(() => "?").join(",")}) ORDER BY l.id`, orders.map((order) => order.id)) : [];
    const receiptLines = receipts.length ? await query(`SELECT r.*, l.item_id, i.name, i.unit FROM goods_receipt_lines r JOIN purchase_order_lines l ON r.order_line_id = l.id JOIN inventory i ON l.item_id = i.id WHERE r.receipt_id IN (${receipts.map(() => "?").join(",")}) ORDER BY r.id`, receipts.map((receipt) => receipt.id)) : [];
    for (const order of orders) { order.lines = lines.filter((line) => String(line.order_id) === String(order.id)); order.receiptKey = require("crypto").randomUUID(); }
    for (const receipt of receipts) receipt.lines = receiptLines.filter((line) => String(line.receipt_id) === String(receipt.id));
    const rules = require("../services/rulesService");
    const valuation = rules.fromPaise(items.reduce((sum, item) => sum + rules.toPaise(item.last_cost) * Number(item.quantity), 0));
    res.render("operations/inventory", { title: "Inventory & purchasing", items, suppliers, orders, movements, receipts, departments, valuation, purchaseKey: require("crypto").randomUUID(), movementKey: require("crypto").randomUUID() });
  } catch (err) { handleError(err, req, res, next, "/operations/inventory/"); }
}

function handleError(err, req, res, next, returnTo) {
  if (err.status === 403) return res.status(403).render("errors/403");
  if (err.status === 404) return res.status(404).render("errors/404");
  if ((err.status && err.status < 500) || ["23505", "ER_DUP_ENTRY"].includes(err.code)) {
    req.flash("error", err.code ? "A record with that name already exists." : err.message);
    return res.redirect(returnTo);
  }
  return next(err);
}

module.exports = { restaurant, banquet, workforce, banquetQuotation, eventFolio, eventReceipt, eventInvoice, payslip, tableOrderBill, tableOrderReceipt, tableOrderInvoice, inventory };
