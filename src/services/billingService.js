const database = require("../config/database");
const { query, queryOne, withTransaction } = database;
const { DEMO_BOOKINGS, DEMO_INVOICES, DEMO_PAYMENTS, DEMO_REFUNDS } = require("../config/demoData");
const { getSiteSettings } = require("./siteService");
const { notify } = require("./auditService");
const rules = require("./rulesService");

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
  if (booking.status === "CANCELLED" && netPaidPaise >= payablePaise) {
    state = netPaidPaise > payablePaise ? "Refund due" : "Settled";
  } else if (netPaidPaise >= payablePaise) {
    state = "Paid";
  } else if (netPaidPaise > 0) {
    state = "Partially paid";
  } else {
    state = pendingPaise > 0 ? "Verification pending" : "Unpaid";
  }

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
    const payment = await queryOne("SELECT * FROM payments WHERE id = ? FOR UPDATE", [paymentId], conn);
    if (!payment) throw new PaymentError("Payment not found.");
    if (payment.status !== "PENDING") {
      throw new PaymentError("This payment has already been processed.");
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
    if (success && booking.status === "PENDING") {
      await bookingService.confirmBooking(booking.id, actor, conn);
    }
    return queryOne("SELECT * FROM payments WHERE id = ?", [payment.id], conn);
  };
  return existingConn ? run(existingConn) : withTransaction(run);
}

async function recordPayment(bookingId, { amount, method, reference = "", verifiedBy = null }) {
  if (!database.isDatabaseAvailable) {
    const booking = DEMO_BOOKINGS.find((b) => b.id === Number(bookingId));
    if (!booking) throw new PaymentError("Booking not found.");
    const s = await statement(booking);
    const amt = rules.money(amount);
    const openAmount = rules.money(s.balance - s.pending);
    if (amt <= 0 || amt > openAmount) {
      throw new PaymentError(`Amount must be above zero and at most ${Math.max(openAmount, 0).toFixed(2)}.`);
    }
    const cleanRef = String(reference || "").trim();
    if (method !== "CASH" && cleanRef.length < 6) {
      throw new PaymentError("Enter the UPI or card transaction reference (at least 6 characters).");
    }
    const payment = {
      id: DEMO_PAYMENTS.length + 1,
      booking_id: booking.id,
      booking_reference: booking.reference,
      customer_name: booking.customer_name,
      amount: amt,
      method,
      status: verifiedBy ? "SUCCESS" : "PENDING",
      reference: cleanRef || `CASH-${booking.id}`,
      verified_at: verifiedBy ? new Date().toISOString() : null,
      created_at: new Date().toISOString(),
    };
    DEMO_PAYMENTS.unshift(payment);
    if (verifiedBy && booking.status === "PENDING") booking.status = "CONFIRMED";
    return payment;
  }
  return withTransaction(async (conn) => {
    const booking = await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [bookingId], conn);
    if (!booking) throw new PaymentError("Booking not found.");
    const s = await statement(booking, conn);
    const amt = rules.money(amount);
    const openAmount = rules.money(s.balance - s.pending);
    if (amt <= 0 || amt > openAmount) {
      throw new PaymentError(`Amount must be above zero and at most ${Math.max(openAmount, 0).toFixed(2)}.`);
    }
    const cleanRef = String(reference || "").trim();
    if (method !== "CASH") {
      if (cleanRef.length < 6) {
        throw new PaymentError("Enter the UPI or card transaction reference (at least 6 characters).");
      }
      const dup = await queryOne(
        "SELECT id FROM payments WHERE LOWER(reference) = LOWER(?) AND status <> 'FAILED' LIMIT 1",
        [cleanRef],
        conn
      );
      if (dup) {
        throw new PaymentError("That transaction reference has already been used.");
      }
    }
    const res = await query(
      "INSERT INTO payments (booking_id, amount, method, status, reference) VALUES (?, ?, ?, 'PENDING', ?)",
      [booking.id, amt, method, cleanRef],
      conn
    );
    if (verifiedBy) {
      return verifyPayment(res.insertId, verifiedBy, true, conn);
    }
    return queryOne("SELECT * FROM payments WHERE id = ?", [res.insertId], conn);
  });
}

async function recordRefund(bookingId, { amount, method, reason, actor, reference = "" }) {
  const bookingService = require("./bookingService");
  if (!database.isDatabaseAvailable) {
    const booking = DEMO_BOOKINGS.find((b) => b.id === Number(bookingId));
    if (!booking) throw new PaymentError("Booking not found.");
    const amt = rules.money(amount);
    const s = await statement(booking);
    if (amt <= 0 || amt > s.net_paid) {
      throw new PaymentError(`Refund must be above zero and at most ${s.net_paid.toFixed(2)}.`);
    }
    const created = {
      id: DEMO_REFUNDS.length + 1,
      booking_id: booking.id,
      booking_reference: booking.reference,
      amount: amt,
      method,
      reference: String(reference || "").trim(),
      reason: String(reason || "").trim(),
      processed_by_id: actor?.id || null,
      created_at: new Date().toISOString(),
    };
    DEMO_REFUNDS.unshift(created);
    if (!Array.isArray(booking.history)) booking.history = [];
    booking.history.push({
      actor_name: actor?.full_name || "Staff",
      action: `Refund of Rs. ${rules.moneyStr(amt)} recorded`,
      created_at: created.created_at,
    });
    return created;
  }
  return withTransaction(async (conn) => {
    const booking = await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [bookingId], conn);
    if (!booking) throw new PaymentError("Booking not found.");
    const amt = rules.money(amount);
    const s = await statement(booking, conn);
    if (amt <= 0 || amt > s.net_paid) {
      throw new PaymentError(`Refund must be above zero and at most ${s.net_paid.toFixed(2)}.`);
    }
    const res = await query(
      "INSERT INTO refunds (booking_id, amount, method, reference, reason, processed_by_id) VALUES (?, ?, ?, ?, ?, ?)",
      [booking.id, amt, method, String(reference || "").trim(), String(reason || "").trim(), actor.id],
      conn
    );
    await bookingService.logHistory(booking.id, actor.id, `Refund of Rs. ${rules.moneyStr(amt)} recorded`, conn);
    await notify(booking.customer_id, `A refund of Rs. ${rules.moneyStr(amt)} was recorded for ${booking.reference}.`, conn);
    return queryOne("SELECT * FROM refunds WHERE id = ?", [res.insertId], conn);
  });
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
