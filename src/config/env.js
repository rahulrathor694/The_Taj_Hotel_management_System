const path = require("path");
const crypto = require("crypto");
const dotenv = require("dotenv");

const ROOT_DIR = path.resolve(__dirname, "../..");
dotenv.config({ path: path.join(ROOT_DIR, ".env.local") });
dotenv.config({ path: path.join(ROOT_DIR, ".env") });

function envBool(name, fallback = false) {
  const val = process.env[name];
  if (val === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(String(val).trim().toLowerCase());
}

const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
const dbEngine = databaseUrl
  ? "postgres"
  : (process.env.DB_ENGINE || "mysql").trim().toLowerCase() === "postgres"
    ? "postgres"
    : "mysql";
const isVercel = Boolean(process.env.VERCEL);
const vercelFallbackSecret = isVercel
  ? crypto.createHmac("sha256", process.env.VERCEL_GIT_COMMIT_SHA || "taj-vercel-preview").update(process.env.VERCEL_URL || "the-taj").digest("hex")
  : "dev-secret-change-me";

const config = {
  rootDir: ROOT_DIR,
  publicDir: path.join(ROOT_DIR, "public"),
  uploadsDir: path.join(ROOT_DIR, "public", "uploads"),
  viewsDir: path.join(ROOT_DIR, "src", "views"),
  isVercel,
  production: process.env.NODE_ENV === "production" || isVercel,
  demoMode: envBool("DEMO_MODE", Boolean(isVercel && !databaseUrl)),
  appUrl: process.env.APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:8000"),
  embeddedDb: process.env.LOCAL_DATABASE_PATH || "",

  debug: envBool("DEBUG", false),
  port: Number(process.env.PORT || 8000),
  host: process.env.HOST || "localhost",
  secretKey: process.env.SECRET_KEY || vercelFallbackSecret,
  secureCookies: Boolean(process.env.VERCEL) || envBool("SECURE_COOKIES", false),

  dbEngine,
  databaseUrl,
  db: {
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || (dbEngine === "postgres" ? 5432 : 3306)),
    user: process.env.DB_USER || (dbEngine === "postgres" ? "postgres" : "taj_user"),
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || (dbEngine === "postgres" ? "postgres" : "taj_hotel"),
  },

  supabase: {
    url: process.env.SUPABASE_URL || "",
    publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || "",
    secretKey: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "",
    bucket: process.env.SUPABASE_STORAGE_BUCKET || "taj-media",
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
