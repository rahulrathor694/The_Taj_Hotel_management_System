const { checkConnection } = require("../src/config/database");
const { createApp } = require("../src/app");

let appPromise = null;

async function getApp() {
  if (!appPromise) {
    appPromise = checkConnection()
      .catch((err) => {
        console.error("DB check failed:", err && err.message ? err.message : err);
      })
      .then(() => createApp());
  }
  return appPromise;
}

module.exports = async (req, res) => {
  try {
    const app = await getApp();
    return app(req, res);
  } catch (err) {
    console.error("Serverless app error:", err && err.stack ? err.stack : err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end("Internal Server Error");
    }
  }
};
