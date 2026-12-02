// Explicit local preview with isolated, labelled sample data. No remote services.
process.env.NODE_ENV = "development";
process.env.LOCAL_DATABASE_PATH = require("path").resolve(__dirname, "../../.data/codex-preview");
process.env.DB_ENGINE = "postgres";
process.env.DATABASE_URL = "";
process.env.POSTGRES_URL = "";
process.env.DEMO_MODE = "false";
process.env.PREVIEW_MODE = "true";
process.env.DEBUG = "true";
process.env.SECURE_COOKIES = "false";
process.env.EMAIL_HOST = "";
process.env.EMAIL_VERIFICATION = "false";
process.env.SECRET_KEY = require("crypto").randomBytes(48).toString("hex");
process.env.PORT = process.env.PREVIEW_PORT || "8000";
process.env.HOST = "localhost";
process.env.APP_URL = `http://localhost:${process.env.PORT}`;
const db = require("../config/database");
async function start() {
  await db.checkConnection();
  await require("./initDb").initDatabase();
  if (!Number((await db.queryOne("SELECT COUNT(*) AS n FROM users")).n)) await require("./seedDemo").seedDemo();
  await require('./seedPreviewRoles').seedPreviewRoles();
  const app = require("../expressApp").createApp();
  const server = app.listen(Number(process.env.PORT), process.env.HOST, () => console.log(`Local sample preview: ${process.env.APP_URL}`));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => db.pool.end().then(() => process.exit(0))));
}
start().catch((err) => { console.error(err.message); process.exitCode = 1; });
