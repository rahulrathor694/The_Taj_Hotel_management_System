const mysql = require("mysql2/promise");
const env = require("./env");

const pool = mysql.createPool({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.database,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  dateStrings: true,
  timezone: "local",
  decimalNumbers: false,
});

/**
 * Execute a query directly against the pool or an existing transaction connection.
 */
async function query(sql, params = [], conn = null) {
  const executor = conn || pool;
  const [rows] = await executor.query(sql, params);
  return rows;
}

async function queryOne(sql, params = [], conn = null) {
  const rows = await query(sql, params, conn);
  return rows[0] || null;
}

/**
 * Run a callback inside a MySQL transaction with automatic commit/rollback.
 */
async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = {
  pool,
  query,
  queryOne,
  withTransaction,
};
