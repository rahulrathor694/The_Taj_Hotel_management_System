const db = require("../config/database");
const env = require("../config/env");
const { sendMail } = require("../services/mailService");

async function deliverPending(limit = 50) {
  if (!env.email.host) throw new Error("Configure SMTP before running the email worker.");
  let sent = 0;
  for (let i = 0; i < limit; i += 1) {
    const found = await db.withTransaction(async (conn) => {
      const message = await db.queryOne(`SELECT eo.*, u.email FROM email_outbox eo JOIN users u ON eo.user_id = u.id
        WHERE eo.status IN ('PENDING','FAILED') AND eo.attempts < 5 ORDER BY eo.id LIMIT 1 FOR UPDATE SKIP LOCKED`, [], conn);
      if (!message) return false;
      try {
        await sendMail({ to: message.email, subject: message.subject, text: message.body });
        await db.query("UPDATE email_outbox SET status = 'SENT', attempts = attempts + 1 WHERE id = ?", [message.id], conn);
        sent += 1;
      } catch {
        await db.query("UPDATE email_outbox SET status = 'FAILED', attempts = attempts + 1 WHERE id = ?", [message.id], conn);
      }
      return true;
    });
    if (!found) break;
  }
  return sent;
}
if (require.main === module) deliverPending().then((sent) => console.log(`Delivered ${sent} queued emails.`)).catch((err) => { console.error(err.message); process.exitCode = 1; }).finally(() => db.pool.end());
module.exports = { deliverPending };
