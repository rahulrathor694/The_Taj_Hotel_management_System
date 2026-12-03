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

function buildSessionStore() {
  // On Vercel (or when DB is offline) use in-memory store so the site renders.
  if (env.isVercel || !database.isDatabaseAvailable) {
    console.warn("Using in-memory session store (Vercel or database offline).");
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
    const MySQLStore = require("express-mysql-session")(session);
    return new MySQLStore(
      {
        clearExpired: true,
        checkExpirationInterval: 15 * 60 * 1000,
        expiration: 4 * 60 * 60 * 1000,
        createDatabaseTable: true,
      },
      getPool()
    );
  } catch (err) {
    console.warn("Session store init failed; using in-memory store.", err && err.message ? err.message : err);
    return undefined;
  }
}

function createApp() {
  const app = express();

  app.set("view engine", "ejs");
  app.set("views", env.viewsDir);
  app.set("trust proxy", 1);

  app.use(express.static(env.publicDir));
  app.use("/static", express.static(env.publicDir));
  app.use("/media", express.static(env.uploadsDir));

  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());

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
  app.use(globalCsrfMiddleware);
  app.use(injectLocals);

  app.use("/", routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
