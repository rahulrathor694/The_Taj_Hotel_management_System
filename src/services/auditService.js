const database = require("../config/database");
const { query } = database;
const { DEMO_ACTIVITY_LOGS, DEMO_NOTIFICATIONS } = require("../config/demoData");

async function audit(req, action, explicitUser = null) {
  const user = explicitUser || req.user || null;
  const userId = user ? user.id : null;
  const ip = (req.ip || req.socket?.remoteAddress || "").slice(0, 45);
  const text = String(action || "").slice(0, 250);
  if (!database.isDatabaseAvailable) {
    DEMO_ACTIVITY_LOGS.unshift({
      id: DEMO_ACTIVITY_LOGS.length + 1,
      user_id: userId,
      user_email: user?.email || "",
      user_role: user?.role || "",
      action: text,
      ip,
      created_at: new Date().toISOString(),
    });
    return;
  }
  await query("INSERT INTO activity_logs (user_id, action, ip) VALUES (?, ?, ?)", [userId, text, ip]);
}

async function notify(userId, message, conn = null) {
  await query(
    "INSERT INTO notifications (user_id, message, is_read) VALUES (?, ?, 0)",
    [userId, String(message || "").slice(0, 250)],
    conn
  );
  await query("INSERT INTO email_outbox (user_id, subject, body) VALUES (?, ?, ?)", [userId, "Hotel account update", String(message || "").slice(0, 4000)], conn);
}

module.exports = { audit, notify };
