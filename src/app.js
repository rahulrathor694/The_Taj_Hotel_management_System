const express = require("express");
const session = require("express-session");
const env = require("./config/env");
const { getPool } = require("./config/database");
const { loadUser } = require("./middleware/auth");
const { globalCsrfMiddleware } = require("./middleware/csrf");
const { injectLocals } = require("./middleware/locals");
const { errorHandler, notFoundHandler } = require("./middleware/errorHandler");
const routes = require("./routes");

function buildSessionStore() {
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
  if (env.isVercel) {
    console.warn("DATABASE_URL not set on Vercel; falling back to in-memory session store.");
    return undefined;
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

  app.use(loadUser);
  app.use(globalCsrfMiddleware);
  app.use(injectLocals);

  app.use("/", routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
