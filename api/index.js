const { checkConnection } = require("../src/config/database");
const { createApp } = require("../src/app");

let appPromise = null;

async function getApp() {
  if (!appPromise) {
    appPromise = checkConnection().then(() => createApp());
  }
  return appPromise;
}

module.exports = async (req, res) => {
  const app = await getApp();
  return app(req, res);
};
