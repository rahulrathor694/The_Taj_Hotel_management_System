const fs = require("fs");
const path = require("path");
const env = require("../config/env");

async function initDatabase() {
  if (env.dbEngine === "postgres") {
    const { getPool } = require("../config/database");
    const schemaPath = path.join(env.rootDir, "database", "schema_postgres.sql");
    const schemaSql = fs.readFileSync(schemaPath, "utf8");
    const pool = getPool();
    if (pool.embedded) await pool.embedded.exec(schemaSql);
    else await pool.query(schemaSql);
    await require("./upgradeDb").upgradeDatabase();
    console.log("Supabase/PostgreSQL schema initialized cleanly.");
    return;
  }

  const mysql = require("mysql2/promise");
  const schemaPath = path.join(env.rootDir, "database", "schema.sql");
  const schemaSql = fs.readFileSync(schemaPath, "utf8");

  const conn = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    multipleStatements: true,
  });

  try {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${env.db.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await conn.query(`USE \`${env.db.database}\``);
    await conn.query(schemaSql);
    await require("./upgradeDb").upgradeDatabase();
    console.log(`MySQL database '${env.db.database}' and all tables are ready.`);
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  initDatabase()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Database initialization failed:", err.message);
      process.exit(1);
    });
}

module.exports = { initDatabase };
