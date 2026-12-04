const fs = require("fs");
const path = require("path");
const express = require("express");
const session = require("express-session");
const env = require("./config/env");
const database = require("./config/database");
const { getPool } = database;
const { createCookieSessionMiddleware } = require("./config/cookieSession");
const { loadUser } = require("./middleware/auth");
const { globalCsrfMiddleware } = require("./middleware/csrf");
const { injectLocals } = require("./middleware/locals");
const { errorHandler, notFoundHandler } = require("./middleware/errorHandler");
const routes = require("./routes");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");

// Small file-backed store for local development. nodemon restarts (for example
// while another tool edits source files) would otherwise drop every login and
// CSRF token because the default store lives in memory.
class FileSessionStore extends session.Store {
  constructor(file) {
    super();
    this.file = file;
    this.sessions = {};
    try {
      this.sessions = JSON.parse(fs.readFileSync(file, "utf8")) || {};
    } catch {
      this.sessions = {};
    }
  }

  persist() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.sessions));
    } catch (err) {
      console.error("Could not save local sessions:", err.message);
    }
  }

  expired(value) {
    const expires = value && value.cookie && value.cookie.expires;
    return Boolean(expires && new Date(expires).getTime() <= Date.now());
  }

  get(sid, callback) {
    const value = this.sessions[sid];
    if (!value) return callback(null, null);
    if (this.expired(value)) {
      delete this.sessions[sid];
      this.persist();
      return callback(null, null);
    }
    return callback(null, value);
  }

  set(sid, value, callback) {
    this.sessions[sid] = value;
    this.persist();
    callback(null);
  }

  destroy(sid, callback) {
    delete this.sessions[sid];
    this.persist();
    callback(null);
  }

  touch(sid, value, callback) {
    this.sessions[sid] = value;
    this.persist();
    callback(null);
  }

  clear(callback) {
    this.sessions = {};
    this.persist();
    callback(null);
  }

  length(callback) {
    callback(null, Object.keys(this.sessions).length);
  }
}

function buildSessionStore() {
  if (env.embeddedDb && !env.production) {
    console.log("Using file-backed local session store.");
    return new FileSessionStore(path.join(env.rootDir, ".data", "sessions.json"));
  }
  // On Vercel (or when DB is offline) use in-memory store so the site renders.
  if (env.demoMode) {
    console.warn("Local preview session store active; production uses persistent sessions.");
    return undefined;
  }
  try {
    if (env.dbEngine === "postgres") {
      const PgSession = require("connect-pg-simple")(session);
      const store = new PgSession({
        pool: getPool(),
        tableName: "user_sessions",
        createTableIfMissing: true,
      });
      store.on?.("error", (err) => console.error("Session store error:", err.message));
      return store;
    }
    const { MySQLSessionStore } = require("./services/mysqlSessionStore");
    return new MySQLSessionStore(getPool());
  } catch (err) {
    throw new Error("Persistent session store could not be initialized.");
  }
}

function createApp() {
  if (env.production && (env.secretKey.length < 48 || !env.secureCookies || !env.appUrl.startsWith("https://"))) {
    throw new Error("Production requires SECRET_KEY (48+ characters), secure cookies and an HTTPS APP_URL.");
  }
  if (env.production && (env.demoMode || env.embeddedDb)) {
    throw new Error("Production requires a persistent remote database; disable DEMO_MODE and LOCAL_DATABASE_PATH.");
  }
  const app = express();

  app.set("view engine", "ejs");
  app.set("views", env.viewsDir);
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  if (!env.production && process.env.NODE_ENV !== "test") app.use((req, res, next) => {
    if (/^127\.0\.0\.1(?::\d+)?$/.test(req.get("host") || "")) return res.redirect(308, `http://localhost:${env.port}${req.originalUrl}`);
    return next();
  });
  app.use(helmet({ contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'", "https://cdn.jsdelivr.net"],
    styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net", "https://fonts.googleapis.com"],
    fontSrc: ["'self'", "https://fonts.gstatic.com"], imgSrc: ["'self'", "data:", "https:"],
    frameSrc: ["https://www.openstreetmap.org"], frameAncestors: ["'none'"],
    upgradeInsecureRequests: env.production ? [] : null,
  } }, referrerPolicy: { policy: "strict-origin-when-cross-origin" }, strictTransportSecurity: env.production }));
  app.use((req, res, next) => {
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (/^\/(panel|staff|account|api|login|register|password-reset|activate)(\/|$)/.test(req.path)) {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    }
    return next();
  });
  const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false });
  const apiLimit = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false });
  app.use(["/login", "/staff/login", "/register", "/password-reset", "/activate"], authLimit);
  app.use("/api/", apiLimit);

  app.use(express.static(env.publicDir));
  app.use("/static", express.static(env.publicDir));
  app.use("/media", express.static(env.uploadsDir));

  app.use(express.urlencoded({ extended: false, limit: "100kb" }));
  app.use(express.json({ limit: "100kb" }));

  if (env.isVercel && !database.isDatabaseAvailable) {
    app.use(
      createCookieSessionMiddleware({
        name: "taj.sid",
        secret: env.secretKey,
        maxAge: 4 * 60 * 60 * 1000,
        secure: env.secureCookies,
      })
    );
  } else {
    app.use(
      session({
        name: "taj.sid",
        secret: env.secretKey,
        store: buildSessionStore(),
        resave: false,
        saveUninitialized: false,
        cookie: {
          httpOnly: true,
          sameSite: "lax",
          secure: env.secureCookies,
          maxAge: 4 * 60 * 60 * 1000,
        },
      })
    );
  }

  app.use(loadUser);
  app.use(injectLocals);
  app.use(globalCsrfMiddleware);
  app.use((req, res, next) => {
    if (req.user) res.set("Cache-Control", "no-store");
    if (env.demoMode && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      return res.status(503).send("Read-only preview. Configure a database to enable transactions.");
    }
    next();
  });

  app.use("/", routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
