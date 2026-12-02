const env = require("./config/env");
const { checkConnection } = require("./config/database");
const { createApp } = require("./expressApp");

async function start() {
  // Dev mode opens the UI even if a local database is not configured.
  // Data pages then use built-in demo content instead of crashing.
  await checkConnection();

  const app = createApp();
  app.listen(env.port, env.host, () => {
    console.log(`THE TAJ server running at http://${env.host}:${env.port}/`);
    if (!require("./config/database").isDatabaseAvailable) {
      console.log("Demo mode: configure DATABASE_URL or DB_* in .env to enable live data.");
    }
  });
}

start();
