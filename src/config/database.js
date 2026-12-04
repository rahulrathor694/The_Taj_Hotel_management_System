const env = require("./env");

let pool = null;
// Vercel deployments without DATABASE_URL run in read-only demo mode.
let databaseAvailable = !env.demoMode;
let connectionChecked = false;

function convertSqlToPostgres(sql) {
  let out = String(sql);
  out = out.replace(/NOW\(6\)/gi, "NOW()");

  let isInsertIgnore = false;
  if (/^\s*INSERT\s+IGNORE\s+INTO\b/i.test(out)) {
    isInsertIgnore = true;
    out = out.replace(/^\s*INSERT\s+IGNORE\s+INTO\b/i, "INSERT INTO");
  }

  let idx = 0;
  let inSingle = false;
  let converted = "";
  for (let i = 0; i < out.length; i += 1) {
    const ch = out[i];
    if (ch === "'") {
      if (inSingle && out[i + 1] === "'") {
        converted += "''";
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      converted += ch;
    } else if (ch === "?" && !inSingle) {
      idx += 1;
      converted += `$${idx}`;
    } else {
      converted += ch;
    }
  }

  if (isInsertIgnore && !/\bON\s+CONFLICT\b/i.test(converted)) {
    converted = `${converted.trim().replace(/;$/, "")} ON CONFLICT DO NOTHING`;
  }

  const trimmed = converted.trim().replace(/;$/, "");
  if (/^INSERT\s+INTO\b/i.test(trimmed) && !/\bRETURNING\b/i.test(trimmed)) {
    return { text: `${trimmed} RETURNING *`, isInsert: true };
  }
  return { text: converted, isInsert: false };
}

function getPool() {
  if (pool) return pool;
  if (env.embeddedDb && !env.production) {
    const { PGlite } = require("@electric-sql/pglite");
    const db = new PGlite({ dataDir: env.embeddedDb === ":memory:" ? undefined : env.embeddedDb, parsers: { 1082: (v) => v, 1700: (v) => v } });
    pool = { query: (...args) => db.query(...args), end: () => db.close(), embedded: db };
    return pool;
  }
  if (env.isVercel && !env.databaseUrl && env.dbEngine === "postgres") {
    throw new Error("DATABASE_URL is required for PostgreSQL on Vercel.");
  }

  if (env.dbEngine === "postgres") {
    const { Pool, types } = require("pg");
    types.setTypeParser(1082, (val) => val);
    types.setTypeParser(1700, (val) => val);

    const pgSsl = env.db.sslCa ? { rejectUnauthorized: true, ca: env.db.sslCa } : { rejectUnauthorized: false };
    const poolConfig = env.databaseUrl
      ? {
          connectionString: env.databaseUrl,
          ssl: /localhost|127\.0\.0\.1/.test(env.databaseUrl) ? false : pgSsl,
          max: 10,
          connectionTimeoutMillis: 3000,
        }
      : {
          host: env.db.host,
          port: env.db.port,
          user: env.db.user,
          password: env.db.password,
          database: env.db.database,
          ssl: env.db.host === "localhost" ? false : pgSsl,
          max: 10,
          connectionTimeoutMillis: 3000,
        };
    pool = new Pool(poolConfig);
  } else {
    const mysql = require("mysql2/promise");
    pool = mysql.createPool({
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
  }
  return pool;
}

async function query(sql, params = [], conn = null) {
  if (!databaseAvailable) throw Object.assign(new Error("Database unavailable. Please try again later."), { status: 503 });
  const executor = conn || getPool();
  if (env.dbEngine === "postgres") {
    const { text, isInsert } = convertSqlToPostgres(sql);
    const res = await executor.query(text, params);
    if (isInsert) {
      const rows = res.rows || [];
      rows.insertId = rows[0]?.id ?? null;
      rows.affectedRows = res.rowCount;
      return rows;
    }
    return res.rows;
  }
  const [rows] = await executor.query(sql, params);
  return rows;
}

async function queryOne(sql, params = [], conn = null) {
  const rows = await query(sql, params, conn);
  return rows[0] || null;
}

async function withTransaction(fn) {
  if (!databaseAvailable) throw Object.assign(new Error("Database unavailable."), { status: 503 });
  const activePool = getPool();
  if (activePool.embedded) {
    return activePool.embedded.transaction(async (tx) => fn({ query: (...args) => tx.query(...args) }));
  }
  if (env.dbEngine === "postgres") {
    const client = await activePool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  const conn = await activePool.getConnection();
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

async function checkConnection() {
  if (connectionChecked) return databaseAvailable;
  connectionChecked = true;
  try {
    await getPool().query("SELECT 1");
    databaseAvailable = true;
    return true;
  } catch (err) {
    databaseAvailable = false;
    if (!env.demoMode) throw new Error("Database connection failed. Configure DATABASE_URL, or explicitly set DEMO_MODE=true for a read-only preview.");
    return false;
  }
}

// Used by the development server to recover from a corrupt embedded database.
async function resetConnection() {
  try {
    if (pool && typeof pool.end === "function") await pool.end();
  } catch {
    // The old handle may already be unusable.
  }
  pool = null;
  connectionChecked = false;
  databaseAvailable = !env.demoMode;
}

module.exports = {
  get pool() {
    return getPool();
  },
  getPool,
  get isDatabaseAvailable() {
    return databaseAvailable;
  },
  get isConnectionChecked() {
    return connectionChecked;
  },
  checkConnection,
  resetConnection,
  query,
  queryOne,
  withTransaction,
  convertSqlToPostgres,
};
