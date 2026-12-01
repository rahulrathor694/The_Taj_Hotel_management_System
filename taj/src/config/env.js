const path = require("path");
const dotenv = require("dotenv");

const ROOT_DIR = path.resolve(__dirname, "../..");
dotenv.config({ path: path.join(ROOT_DIR, ".env") });

function envBool(name, fallback = false) {
  const val = process.env[name];
  if (val === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(String(val).trim().toLowerCase());
}

const config = {
  rootDir: ROOT_DIR,
  publicDir: path.join(ROOT_DIR, "public"),
  uploadsDir: path.join(ROOT_DIR, "public", "uploads"),
  viewsDir: path.join(ROOT_DIR, "src", "views"),

  debug: envBool("DEBUG", false),
  port: Number(process.env.PORT || 8000),
  host: process.env.HOST || "localhost",
  secretKey: process.env.SECRET_KEY || "dev-secret-change-me",
  secureCookies: envBool("SECURE_COOKIES", false),

  db: {
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "taj_user",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "taj_hotel",
  },

  emailVerification: envBool("EMAIL_VERIFICATION", false),
  email: {
    host: process.env.EMAIL_HOST || "",
    port: Number(process.env.EMAIL_PORT || 587),
    user: process.env.EMAIL_HOST_USER || "",
    password: process.env.EMAIL_HOST_PASSWORD || "",
    secure: envBool("EMAIL_USE_TLS", true),
    from: process.env.DEFAULT_FROM_EMAIL || "no-reply@thetaj.example",
  },
};

module.exports = config;
