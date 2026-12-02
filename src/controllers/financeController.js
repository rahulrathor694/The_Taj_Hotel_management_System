const { query, queryOne, withTransaction } = require("../config/database");
const { assertCan, can } = require("../services/authorizationService");
const billing = require("../services/billingService");
const rules = require("../services/rulesService");
const pdf = require("../services/pdfService");
const { parsePositiveInt } = require("../utils/validators");
const { audit } = require("../services/auditService");

async function receipt(req, res, next) {
  try {
    const payment = await queryOne(`SELECT p.*, b.reference AS booking_reference, b.customer_id, u.full_name AS customer_name
      FROM payments p JOIN bookings b ON p.booking_id = b.id JOIN users u ON b.customer_id = u.id WHERE p.id = ? AND p.status = 'SUCCESS'`, [parsePositiveInt(req.params.pk)]);
    if (!payment) return res.status(404).render("errors/404");
    if (req.user.role === "CUSTOMER") {
      if (String(req.user.id) !== String(payment.customer_id)) return res.status(404).render("errors/404");
    } else if (!can(req.user, "payments.view", { department: "ACCOUNTS" }) && !can(req.user, "payments.record", { department: "ACCOUNTS" })) return res.status(403).render("errors/403");
    const number = `RCPT-${String(payment.id).padStart(8, "0")}`;
    const buffer = await pdf.reportPdf(`Cash receipt ${number}`, ["Description", "Value"], [
      ["Booking", payment.booking_reference], ["Guest", payment.customer_name], ["Cash collected", rules.moneyStr(payment.amount)], ["Collected at", rules.formatDisplayDateTime(payment.verified_at || payment.created_at)], ["Method", payment.method], ["Reference", payment.reference],
    ]);
    res.type("application/pdf").attachment(`${number}.pdf`).send(buffer);
  } catch (err) { next(err); }
}

async function refunds(req, res, next) {
  try {
    assertCan(req.user, "refunds.approve", { department: "ACCOUNTS" });
    if (req.method === "POST") {
      if (!["approve", "reject"].includes(req.body.action)) throw Object.assign(new Error("Choose approve or reject."), { status: 400 });
      const requestId = parsePositiveInt(req.body.request_id);
      if (!requestId) throw Object.assign(new Error("Choose a refund request."), { status: 400 });
      const candidate = await queryOne("SELECT booking_id FROM refund_requests WHERE id = ?", [requestId]);
      if (!candidate) return res.status(404).render("errors/404");
      if (req.body.action === "reject") {
        const changed = await query("UPDATE refund_requests SET status = 'REJECTED', approved_by = ? WHERE id = ? AND status = 'PENDING'", [req.user.id, requestId]);
        if (!changed.affectedRows) throw Object.assign(new Error("Refund request already processed."), { status: 409 });
      } else {
        // recordRefund uses its own booking lock; request remains pending until cash is recorded.
        // Serialize approvals on a dedicated request transaction and pass its connection through.
        await withTransaction(async (conn) => {
          await queryOne("SELECT id FROM bookings WHERE id = ? FOR UPDATE", [candidate.booking_id], conn);
          const request = await queryOne("SELECT * FROM refund_requests WHERE id = ? FOR UPDATE", [requestId], conn);
          if (request.status !== "PENDING") throw Object.assign(new Error("Refund request already processed."), { status: 409 });
          const refund = await billing.recordRefund(request.booking_id, { amount: request.amount, method: "CASH", reason: request.reason, actor: req.user, reference: `APPROVAL-${request.id}` }, conn);
          await query("UPDATE refund_requests SET status = 'APPROVED', approved_by = ?, refund_id = ? WHERE id = ?", [req.user.id, refund.id, request.id], conn);
        });
      }
      await audit(req, `${req.body.action} cash refund request ${requestId}`);
      req.flash("success", "Refund request processed."); return res.redirect("/finance/refunds/");
    }
    const requests = await query("SELECT rr.*, b.reference, u.full_name AS customer_name FROM refund_requests rr JOIN bookings b ON rr.booking_id = b.id JOIN users u ON b.customer_id = u.id ORDER BY rr.id DESC LIMIT 100");
    res.render("manage/refunds", { title: "Cash refund approvals", requests });
  } catch (err) { if ([400, 409].includes(err.status)) { req.flash("error", err.message); return res.redirect("/finance/refunds/"); } next(err); }
}

async function requestRefund(req, res, next) {
  try {
    assertCan(req.user, "payments.record", { department: "ACCOUNTS" });
    const id = parsePositiveInt(req.params.pk);
    await withTransaction(async (conn) => {
      const booking = await queryOne("SELECT id FROM bookings WHERE id = ? FOR UPDATE", [id], conn);
      if (!booking) throw Object.assign(new Error("Booking not found."), { status: 404 });
      const stmt = await billing.statement(id, conn);
      const amount = rules.toPaise(req.body.amount);
      const reason = String(req.body.reason || "").trim();
      const pending = await queryOne("SELECT COALESCE(SUM(amount),0) AS amount FROM refund_requests WHERE booking_id = ? AND status = 'PENDING'", [id], conn);
      if (amount <= 0 || amount + rules.toPaise(pending.amount) > rules.toPaise(stmt.refund_due) || !reason || reason.length > 200) throw Object.assign(new Error("Refund requests must fit the eligible credit and include a reason."), { status: 400 });
      await query("INSERT INTO refund_requests (booking_id, amount, reason, requested_by) VALUES (?, ?, ?, ?)", [id, rules.fromPaise(amount), reason, req.user.id], conn);
    });
    await audit(req, `Requested cash refund review for booking ${id}`);
    req.flash("success", "Cash refund sent for approval."); res.redirect(`/staff/bookings/${id}/`);
  } catch (err) { next(err); }
}
module.exports = { receipt, refunds, requestRefund };
