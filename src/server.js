const env = require("./config/env");
const { pool } = require("./config/database");
const { createApp } = require("./app");

async function start() {
  try {
    await pool.query("SELECT 1");
  } catch (err) {
    console.error("Failed to connect to MySQL:", err.message);
    console.error("Verify DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD in .env and run: npm run db:init");
    process.exit(1);
  }

  const app = createApp();
  app.listen(env.port, env.host, () => {
    console.log(`THE TAJ server running at http://${env.host}:${env.port}/`);
  });
}

start();
