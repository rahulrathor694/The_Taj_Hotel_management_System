const session = require("express-session");

// Uses the application's maintained mysql2 pool, avoiding a second bundled driver.
class MySQLSessionStore extends session.Store {
  constructor(pool) {
    super();
    this.pool = pool;
    this.ready = pool.query("CREATE TABLE IF NOT EXISTS hotel_sessions_v2 (sid VARCHAR(128) PRIMARY KEY, expires BIGINT NOT NULL, data MEDIUMTEXT NOT NULL, INDEX hotel_session_expiry (expires))");
  }
  get(sid, callback) {
    this.ready.then(() => this.pool.query("SELECT data FROM hotel_sessions_v2 WHERE sid = ? AND expires > ?", [sid, Date.now()]))
      .then(([rows]) => callback(null, rows.length ? JSON.parse(rows[0].data) : null)).catch(callback);
  }
  set(sid, value, callback = () => {}) {
    const expires = value.cookie?.expires ? new Date(value.cookie.expires).getTime() : Date.now() + 4 * 3600000;
    const data = JSON.stringify(value);
    this.ready.then(() => this.pool.query("INSERT INTO hotel_sessions_v2 (sid, expires, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE expires = ?, data = ?", [sid, expires, data, expires, data])).then(() => callback()).catch(callback);
  }
  destroy(sid, callback = () => {}) {
    this.ready.then(() => this.pool.query("DELETE FROM hotel_sessions_v2 WHERE sid = ?", [sid])).then(() => callback()).catch(callback);
  }
  touch(sid, value, callback = () => {}) {
    const expires = value.cookie?.expires ? new Date(value.cookie.expires).getTime() : Date.now() + 4 * 3600000;
    this.ready.then(() => this.pool.query("UPDATE hotel_sessions_v2 SET expires = ? WHERE sid = ?", [expires, sid])).then(() => callback()).catch(callback);
  }
}
module.exports = { MySQLSessionStore };
