const http = require("http");
const env = require("./config/env");
const { checkConnection } = require("./config/database");
const { createApp } = require("./expressApp");

const RETRYABLE_LISTEN_CODES = new Set(["EADDRINUSE", "EACCES", "EADDRNOTAVAIL"]);

function tryListen(app, host, port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    const onError = (err) => {
      server.removeListener("listening", onListening);
      server.close();
      reject(err);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      resolve({ server, host, port });
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

/**
 * Bind to the configured host/port, falling back to 127.0.0.1 and adjacent ports
 * when IPv6 localhost or the default port is already reserved on Windows.
 */
async function listenWithFallback(app, preferredHost, preferredPort) {
  const candidates = [];
  for (let offset = 0; offset <= 20; offset += 1) {
    const port = preferredPort + offset;
    if (preferredHost === "localhost") {
      candidates.push(["127.0.0.1", port]);
    }
    candidates.push([preferredHost, port]);
  }

  let lastErr;
  for (const [host, port] of candidates) {
    try {
      return await tryListen(app, host, port);
    } catch (err) {
      lastErr = err;
      if (!RETRYABLE_LISTEN_CODES.has(err.code)) throw err;
    }
  }
  throw lastErr;
}

async function start() {
  // Dev mode opens the UI even if a local database is not configured.
  // Data pages then use built-in demo content instead of crashing.
  await checkConnection();

  const app = createApp();
  const { host, port } = await listenWithFallback(app, env.host, env.port);
  console.log(`THE TAJ server running at http://${host}:${port}/`);
  if (!require("./config/database").isDatabaseAvailable) {
    console.log("Demo mode: configure DATABASE_URL or DB_* in .env to enable live data.");
  }
}

start();
