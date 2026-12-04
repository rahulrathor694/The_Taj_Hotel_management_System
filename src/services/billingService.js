const database = require("../config/database");
const { query, queryOne, withTransaction } = database;
const { DEMO_BOOKINGS, DEMO_INVOICES, DEMO_PAYMENTS, DEMO_REFUNDS } = require("../config/demoData");
const { getSiteSettings } = require("./siteService");
const { notify } = require("./auditService");
const rules = require("./rulesService");
const { assertCan } = require("./authorizationService");

class PaymentError extends Error {
  constructor(message) {
    super(message);
    this.name = "PaymentError";
  }
}

async function loadBookingForStatement(bookingOrId, conn = null) {
  if (!database.isDatabaseAvailable) {
    if (bookingOrId && typeof bookingOrId === "object") return bookingOrId;
    return DEMO_BOOKINGS.find((b) => b.id === Number(bookingOrId)) || null;
  }
  const id = typeof bookingOrId === "object" ? bookingOrId.id : bookingOrId;
  return queryOne(
    `SELECT b.*, r.number AS room_number, rt.name AS room_type_name,
            u.full_name AS customer_name, u.email AS customer_email
     FROM bookings b
     JOIN rooms r ON b.room_id = r.id
     JOIN room_types rt ON r.room_type_id = rt.id
     JOIN users u ON b.customer_id = u.id
     WHERE b.id = ?`,
    [id],
    conn
  );
}

async function statement(bookingOrId, conn = null) {
  const booking = await loadBookingForStatement(bookingOrId, conn);
  if (!booking) throw new PaymentError("Booking not found.");

  const lines = [];
  let subtotalPaise = 0;
  let discountPaise = 0;
  let taxPaise = 0;

  if (booking.status === "CANCELLED") {
    const fee = rules.money(booking.cancellation_fee);
    lines.push({ label: "Cancellation fee", amount: fee });
    subtotalPaise = rules.toPaise(fee);
  } else {
    const roomCharge = rules.money(booking.room_charge);
    lines.push({
      label: `Room ${booking.room_number} (${booking.room_type_name}) × ${booking.nights} night(s)`,
      amount: roomCharge,
    });
    subtotalPaise = rules.toPaise(roomCharge);
    discountPaise = rules.toPaise(booking.discount);
    taxPaise = rules.toPaise(booking.tax);

    const orders = database.isDatabaseAvailable
      ? await query(
          `SELECT so.*, s.name AS service_name
           FROM service_orders so
           JOIN services s ON so.service_id = s.id
           WHERE so.booking_id = ? AND so.status = 'DELIVERED'
           ORDER BY so.created_at DESC`,
          [booking.id],
          conn
        )
      : [];
    for (const order of orders) {
      const amount = rules.money(Number(order.unit_price) * Number(order.quantity));
      lines.push({ label: `${order.service_name} × ${order.quantity}`, amount });
      subtotalPaise += rules.toPaise(amount);
      taxPaise += rules.toPaise(rules.percentOf(amount, order.tax_rate));
    }
  }

  const extras = await query("SELECT label, amount, tax FROM folio_charges WHERE booking_id = ? ORDER BY id", [booking.id], conn);
  for (const extra of extras) {
    lines.push({ label: extra.label, amount: rules.money(extra.amount) });
    subtotalPaise += rules.toPaise(extra.amount);
    taxPaise += rules.toPaise(extra.tax);
  }
  const payablePaise = subtotalPaise - discountPaise + taxPaise;
  const tax = rules.fromPaise(taxPaise);
  const cgst = rules.money(tax / 2);
  const sgst = rules.fromPaise(taxPaise - rules.toPaise(cgst));

  let payTotals;
  let refTotals;
  if (!database.isDatabaseAvailable) {
    const mine = DEMO_PAYMENTS.filter((p) => p.booking_id === booking.id);
    const myRefunds = DEMO_REFUNDS.filter((r) => r.booking_id === booking.id);
    payTotals = {
      paid: mine.filter((p) => p.status === "SUCCESS").reduce((s, p) => s + Number(p.amount), 0),
      pending: mine.filter((p) => p.status === "PENDING").reduce((s, p) => s + Number(p.amount), 0),
    };
    refTotals = {
      refunded: myRefunds.reduce((s, r) => s + Number(r.amount), 0),
    };
  } else {
    payTotals = await queryOne(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END), 0) AS paid,
         COALESCE(SUM(CASE WHEN status = 'PENDING' THEN amount ELSE 0 END), 0) AS pending
       FROM payments WHERE booking_id = ?`,
      [booking.id],
      conn
    );
    refTotals = await queryOne(
      "SELECT COALESCE(SUM(amount), 0) AS refunded FROM refunds WHERE booking_id = ?",
      [booking.id],
      conn
    );
  }

  const paidPaise = rules.toPaise(payTotals?.paid || 0);
  const refundedPaise = rules.toPaise(refTotals?.refunded || 0);
  const netPaidPaise = paidPaise - refundedPaise;
  const pendingPaise = rules.toPaise(payTotals?.pending || 0);

  let state;
  const refundPending = await queryOne("SELECT COUNT(*) AS n FROM refund_requests WHERE booking_id = ? AND status = 'PENDING'", [booking.id], conn);
  if (booking.status === "CANCELLED" && netPaidPaise >= payablePaise) {
    state = netPaidPaise > payablePaise ? "Refund due" : "Settled";
  } else if (netPaidPaise >= payablePaise) {
    state = "Paid";
  } else if (netPaidPaise > 0) {
    state = "Partially paid";
  } else {
    state = pendingPaise > 0 ? "Verification pending" : "Unpaid";
  }

  if (Number(refundPending.n)) state = "Refund pending";
  else if (refundedPaise > 0) state = netPaidPaise === 0 ? "Refunded" : "Partially refunded";
  return {
    lines,
    subtotal: rules.fromPaise(subtotalPaise),
    discount: rules.fromPaise(discountPaise),
    tax,
    cgst,
    sgst,
    payable: rules.fromPaise(payablePaise),
    paid: rules.fromPaise(paidPaise),
    refunded: rules.fromPaise(refundedPaise),
    net_paid: rules.fromPaise(netPaidPaise),
    pending: rules.fromPaise(pendingPaise),
    balance: rules.fromPaise(Math.max(payablePaise - netPaidPaise, 0)),
    refund_due: rules.fromPaise(Math.max(netPaidPaise - payablePaise, 0)),
    state,
  };
}

async function invoiceData(bookingOrId, conn = null) {
  const booking = await loadBookingForStatement(bookingOrId, conn);
  const s = await statement(booking, conn);
  const site = await getSiteSettings(conn);

  return {
    subtotal: rules.moneyStr(s.subtotal),
    discount: rules.moneyStr(s.discount),
    tax: rules.moneyStr(s.tax),
    cgst: rules.moneyStr(s.cgst),
    sgst: rules.moneyStr(s.sgst),
    payable: rules.moneyStr(s.payable),
    paid: rules.moneyStr(s.paid),
    refunded: rules.moneyStr(s.refunded),
    net_paid: rules.moneyStr(s.net_paid),
    pending: rules.moneyStr(s.pending),
    balance: rules.moneyStr(s.balance),
    refund_due: rules.moneyStr(s.refund_due),
    state: s.state,
    lines: s.lines.map((x) => ({ label: x.label, amount: rules.moneyStr(x.amount) })),
    hotel: site.hotel_name,
    address: `${site.address}, ${site.city}, ${site.state} ${site.pin_code}`,
    gstin: site.gstin || "",
    customer: booking.customer_name,
    email: booking.customer_email,
    reference: booking.reference,
    check_in: rules.formatDisplayDate(booking.check_in),
    check_out: rules.formatDisplayDate(booking.check_out),
    date: rules.formatDisplayDate(rules.todayIso()),
  };
}

async function issueInvoice(bookingOrId, existingConn = null) {
  const id = typeof bookingOrId === "object" ? bookingOrId.id : bookingOrId;
  if (!database.isDatabaseAvailable) {
    const booking = await loadBookingForStatement(bookingOrId);
    if (!booking) throw new PaymentError("Booking not found.");
    const existing = DEMO_INVOICES.find((inv) => inv.booking_id === booking.id);
    if (existing) return existing;
    if (!["CHECKED_OUT", "CANCELLED"].includes(booking.status)) {
      throw new PaymentError("A final invoice is issued after check-out or cancellation.");
    }
    const data = await invoiceData(booking);
    const number = `INV-${rules.todayIso().slice(0, 4)}-${String(booking.id).padStart(6, "0")}`;
    const created = {
      id: DEMO_INVOICES.length + 1,
      number,
      booking_id: booking.id,
      customer_name: booking.customer_name,
      data,
      total: Number(data.payable),
      issued_at: new Date().toISOString(),
    };
    DEMO_INVOICES.unshift(created);
    return created;
  }
  const run = async (conn) => {
    const booking = await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [id], conn);
    if (!booking) throw new PaymentError("Booking not found.");
    const existing = await queryOne("SELECT * FROM invoices WHERE booking_id = ?", [booking.id], conn);
    if (existing) {
      if (typeof existing.data === "string") existing.data = JSON.parse(existing.data);
      return existing;
    }
    if (!["CHECKED_OUT", "CANCELLED"].includes(booking.status)) {
      throw new PaymentError("A final invoice is issued after check-out or cancellation.");
    }
    const data = await invoiceData(booking, conn);
    const number = `INV-${rules.todayIso().slice(0, 4)}-${String(booking.id).padStart(6, "0")}`;
    const res = await query(
      "INSERT INTO invoices (number, booking_id, data, total) VALUES (?, ?, ?, ?)",
      [number, booking.id, JSON.stringify(data), Number(data.payable)],
      conn
    );
    const created = await queryOne("SELECT * FROM invoices WHERE id = ?", [res.insertId], conn);
    if (created && typeof created.data === "string") created.data = JSON.parse(created.data);
    return created;
  };
  return existingConn ? run(existingConn) : withTransaction(run);
}

async function verifyPayment(paymentId, actor, success, existingConn = null) {
  assertCan(actor, "payments.verify", { department: "ACCOUNTS" });
  const bookingService = require("./bookingService");
  if (!database.isDatabaseAvailable) {
    const payment = DEMO_PAYMENTS.find((p) => p.id === Number(paymentId));
    if (!payment) throw new PaymentError("Payment not found.");
    if (payment.status !== "PENDING") throw new PaymentError("This payment has already been processed.");
    payment.status = success ? "SUCCESS" : "FAILED";
    payment.verified_at = new Date().toISOString();
    payment.verified_by_id = actor?.id || null;
    const booking = DEMO_BOOKINGS.find((b) => b.id === payment.booking_id);
    if (booking && success && booking.status === "PENDING") {
      booking.status = "CONFIRMED";
    }
    return payment;
  }
  const run = async (conn) => {
    const candidate = await queryOne("SELECT booking_id FROM payments WHERE id = ?", [paymentId], conn);
    if (!candidate) throw new PaymentError("Payment not found.");
    await queryOne("SELECT id FROM bookings WHERE id = ? FOR UPDATE", [candidate.booking_id], conn);
    const payment = await queryOne("SELECT * FROM payments WHERE id = ? FOR UPDATE", [paymentId], conn);
    if (!payment) throw new PaymentError("Payment not found.");
    if (payment.status !== "PENDING") {
      throw new PaymentError("This payment has already been processed.");
    }
    if (success) {
      if (payment.method !== "CASH") throw new PaymentError("Only cash payments may be verified. Preserve historical entries for review.");
      const balance = await statement(candidate.booking_id, conn);
      if (rules.toPaise(payment.amount) > rules.toPaise(balance.balance)) throw new PaymentError("This payment exceeds the outstanding balance.");
    }
    const newStatus = success ? "SUCCESS" : "FAILED";
    await query(
      "UPDATE payments SET status = ?, verified_at = NOW(6), verified_by_id = ? WHERE id = ?",
      [newStatus, actor.id, payment.id],
      conn
    );
    const booking = await queryOne("SELECT * FROM bookings WHERE id = ?", [payment.booking_id], conn);
    await bookingService.logHistory(booking.id, actor.id, `Payment of Rs. ${rules.moneyStr(payment.amount)} marked ${newStatus}`, conn);
    const statusLabel = newStatus.charAt(0) + newStatus.slice(1).toLowerCase();
    await notify(
      booking.customer_id,
      `Payment of Rs. ${rules.moneyStr(payment.amount)} for ${booking.reference}: ${statusLabel}.`,
      conn
    );

    return queryOne("SELECT * FROM payments WHERE id = ?", [payment.id], conn);
  };
  return existingConn ? run(existingConn) : withTransaction(run);
}

async function recordPayment(bookingId, { amount, method, reference = "", verifiedBy, idempotencyKey }) {
  assertCan(verifiedBy, "payments.record", { department: "ACCOUNTS" });
  if (method !== "CASH") throw new PaymentError("Only cash collected at the hotel is supported.");
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(String(idempotencyKey || ""))) throw new PaymentError("Missing collection key. Reload the form and try again.");
  return withTransaction(async (conn) => {
    const booking = await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [bookingId], conn);
    if (!booking) throw new PaymentError("Booking not found.");
    const previous = await queryOne("SELECT * FROM payment_keys WHERE key_value = ?", [idempotencyKey], conn);
    if (previous) {
      const payment = await queryOne("SELECT * FROM payments WHERE id = ?", [previous.payment_id], conn);
      if (String(previous.booking_id) !== String(booking.id) || rules.toPaise(payment.amount) !== rules.toPaise(amount)) throw new PaymentError("Collection key already used for another transaction.");
      return payment;
    }
    const s = await statement(booking, conn);
    const amt = rules.toPaise(amount);
    const open = rules.toPaise(s.balance) - rules.toPaise(s.pending);
    if (amt <= 0 || amt > open) throw new PaymentError(`Collect an amount above zero and at most ${rules.fromPaise(Math.max(open, 0)).toFixed(2)}.`);
    const result = await query("INSERT INTO payments (booking_id, amount, method, status, reference, verified_at, verified_by_id) VALUES (?, ?, 'CASH', 'SUCCESS', ?, NOW(6), ?)",
      [booking.id, rules.fromPaise(amt), String(reference).trim().slice(0, 60), verifiedBy.id], conn);
    await query("INSERT INTO payment_keys (key_value, booking_id, payment_id) VALUES (?, ?, ?)", [idempotencyKey, booking.id, result.insertId], conn);
    await require("./bookingService").logHistory(booking.id, verifiedBy.id, `Cash collected: ${rules.moneyStr(amount)}; receipt RCPT-${result.insertId}`, conn);
    await notify(booking.customer_id, `Cash receipt RCPT-${result.insertId}: ${rules.moneyStr(amount)} collected for ${booking.reference}.`, conn);
    return queryOne("SELECT * FROM payments WHERE id = ?", [result.insertId], conn);
  });
}

async function recordRefund(bookingId, { amount, method, reason, actor, reference = "" }, existingConn = null) {
  assertCan(actor, "refunds.approve", { department: "ACCOUNTS" });
  if (method !== "CASH" || !String(reason || "").trim()) throw new PaymentError("A cash refund requires a reason.");
  const bookingService = require("./bookingService");
  const run = async (conn) => {
    const booking = await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [bookingId], conn);
    if (!booking) throw new PaymentError("Booking not found.");
    const amt = rules.money(amount);
    const s = await statement(booking, conn);
    if (amt <= 0 || amt > s.refund_due) {
      throw new PaymentError(`Refund must be above zero and at most ${s.refund_due.toFixed(2)}.`);
    }
    const res = await query(
      "INSERT INTO refunds (booking_id, amount, method, reference, reason, processed_by_id) VALUES (?, ?, ?, ?, ?, ?)",
      [booking.id, amt, method, String(reference || "").trim(), String(reason || "").trim(), actor.id],
      conn
    );
    await bookingService.logHistory(booking.id, actor.id, `Refund of Rs. ${rules.moneyStr(amt)} recorded`, conn);
    await notify(booking.customer_id, `A refund of Rs. ${rules.moneyStr(amt)} was recorded for ${booking.reference}.`, conn);
    return queryOne("SELECT * FROM refunds WHERE id = ?", [res.insertId], conn);
  };
  return existingConn ? run(existingConn) : withTransaction(run);
}

module.exports = {
  PaymentError,
  statement,
  invoiceData,
  issueInvoice,
  recordPayment,
  verifyPayment,
  recordRefund,
};
