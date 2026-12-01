const { query } = require("../config/database");

async function audit(req, action, explicitUser = null) {
  const user = explicitUser || req.user || null;
  const userId = user ? user.id : null;
  const ip = (req.ip || req.socket?.remoteAddress || "").slice(0, 45);
  await query(
    "INSERT INTO activity_logs (user_id, action, ip) VALUES (?, ?, ?)",
    [userId, String(action || "").slice(0, 250), ip]
  );
}

async function notify(userId, message, conn = null) {
  await query(
    "INSERT INTO notifications (user_id, message, is_read) VALUES (?, ?, 0)",
    [userId, String(message || "").slice(0, 250)],
    conn
  );
}

module.exports = { audit, notify };
