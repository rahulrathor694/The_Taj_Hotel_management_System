const env = require("./env");

let pool = null;

function convertSqlToPostgres(sql) {
  let out = String(sql);
  // Replace MySQL NOW(6) -> NOW()
  out = out.replace(/NOW\(6\)/gi, "NOW()");

  // Handle INSERT IGNORE INTO table (...) VALUES (...)
  let isInsertIgnore = false;
  if (/^\s*INSERT\s+IGNORE\s+INTO\b/i.test(out)) {
    isInsertIgnore = true;
    out = out.replace(/^\s*INSERT\s+IGNORE\s+INTO\b/i, "INSERT INTO");
  }

  // Convert ? placeholders outside single quotes to $1, $2, ...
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

  if (env.dbEngine === "postgres") {
    const { Pool, types } = require("pg");
    // Return DATE (1082) as plain 'YYYY-MM-DD' string like mysql2 dateStrings: true
    types.setTypeParser(1082, (val) => val);
    // Return NUMERIC (1700) as string to preserve decimal precision
    types.setTypeParser(1700, (val) => val);

    const poolConfig = env.databaseUrl
      ? {
          connectionString: env.databaseUrl,
          ssl: env.databaseUrl.includes("localhost") ? false : { rejectUnauthorized: false },
          max: 10,
        }
      : {
          host: env.db.host,
          port: env.db.port,
          user: env.db.user,
          password: env.db.password,
          database: env.db.database,
          ssl: env.db.host === "localhost" ? false : { rejectUnauthorized: false },
          max: 10,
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
  const activePool = getPool();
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

module.exports = {
  get pool() {
    return getPool();
  },
  getPool,
  query,
  queryOne,
  withTransaction,
  convertSqlToPostgres,
};
