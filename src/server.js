const fs = require("fs");
const path = require("path");
const env = require("./config/env");
const database = require("./config/database");
const { createApp } = require("./expressApp");

let httpServer = null;

async function openDatabase() {
  // Fail visibly and preserve all data on connection errors. Recovery is an explicit operator action.
  await database.checkConnection();
}

async function prepareDatabase() {
  await openDatabase();

  // Local development can run on the bundled embedded PostgreSQL (PGlite).
  // Create the schema and demo content automatically the first time it starts.
  if (!env.embeddedDb) return;

  const usersTable = await database.queryOne("SELECT to_regclass('public.users') AS table_name");
  if (!usersTable || !usersTable.table_name) {
    console.log("Embedded database is empty. Creating schema...");
    await require("./scripts/initDb").initDatabase();
  } else {
    await require("./scripts/upgradeDb").upgradeDatabase();
  }

  if (env.debug) {
    const count = await database.queryOne("SELECT COUNT(*) AS cnt FROM users");
    if (Number(count?.cnt || 0) === 0) {
      console.log("Loading demo data...");
      await require("./scripts/seedDemo").seedDemo();
    } else if (process.env.ENABLE_MANUAL_TEST_ACCOUNT === "true") {
      const { addTestUser, TEST_USER } = require("./scripts/addTestUser");
      const testUser = await database.queryOne("SELECT id FROM users WHERE LOWER(email) = ?", [TEST_USER.email]);
      if (!testUser) await addTestUser();
    }
  }
}

async function shutdown(signal) {
  console.log(`\n${signal} received. Closing local database...`);
  if (httpServer) httpServer.close();
  try {
    if (database.isConnectionChecked) await database.pool.end();
  } catch {
    // Ignore close errors while shutting down.
  }
  process.exit(0);
}

async function start() {
  try {
    await prepareDatabase();
  } catch (err) {
    // Development should still boot the UI when no database is configured.
    if (env.production) throw err;
    env.demoMode = true;
    console.warn(`Database unavailable: ${err.message}`);
    console.warn("Starting in read-only demo mode. Set LOCAL_DATABASE_PATH for a local database.");
  }

  const app = createApp();
  httpServer = app.listen(env.port, env.host, () => {
    console.log(`THE TAJ server running at http://localhost:${env.port}/`);
    if (!database.isDatabaseAvailable) {
      console.log("Demo mode: configure DATABASE_URL or DB_* in .env to enable live data.");
    }
  });
  httpServer.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error(`Port ${env.port} is already in use. Stop the other server and try again.`);
      process.exit(1);
    }
    throw err;
  });
}

["SIGINT", "SIGTERM", "SIGUSR2"].forEach((signal) => process.on(signal, () => shutdown(signal)));

start();
