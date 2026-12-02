const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const env = require("../config/env");

const SALT_ROUNDS = 10;

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), SALT_ROUNDS);
}

async function verifyPassword(plain, hashed) {
  if (!plain || !hashed) return false;
  return bcrypt.compare(String(plain), String(hashed));
}

function validatePasswordStrength(password, { email = "", fullName = "" } = {}) {
  const pwd = String(password || "");
  const errors = [];
  if (Buffer.byteLength(pwd, "utf8") > 72) errors.push("Password must be at most 72 UTF-8 bytes.");
  if (pwd.length < 8) {
    errors.push("Password must be at least 8 characters long.");
  }
  if (/^\d+$/.test(pwd)) {
    errors.push("Password cannot be entirely numeric.");
  }
  const common = new Set(["password", "12345678", "123456789", "qwerty123", "taj12345", "admin123"]);
  if (common.has(pwd.toLowerCase())) {
    errors.push("Password is too common.");
  }
  const lower = pwd.toLowerCase();
  const emailPart = String(email || "").split("@")[0].toLowerCase();
  const nameParts = String(fullName || "").toLowerCase().split(/\s+/).filter((p) => p.length >= 3);
  if (emailPart && emailPart.length >= 3 && lower.includes(emailPart)) {
    errors.push("Password is too similar to your email.");
  }
  if (nameParts.some((p) => lower.includes(p))) {
    errors.push("Password is too similar to your name.");
  }
  return errors;
}

/**
 * Create a stateless signed token for email verification or password reset.
 * Includes a slice of the user's current password hash so changing password invalidates old tokens.
 */
function createActionToken(user, purpose, expiresMinutes = 60 * 24) {
  const exp = Date.now() + expiresMinutes * 60 * 1000;
  const pwdHint = String(user.password || "").slice(-12);
  const payload = Buffer.from(JSON.stringify({ id: user.id, p: purpose, exp, h: pwdHint })).toString("base64url");
  const sig = crypto.createHmac("sha256", env.secretKey).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyActionToken(token, purpose) {
  if (!token || !String(token).includes(".")) return null;
  const [payload, sig] = String(token).split(".", 2);
  const expected = crypto.createHmac("sha256", env.secretKey).update(payload).digest("base64url");
  if (Buffer.byteLength(sig) !== Buffer.byteLength(expected)) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (data.p !== purpose || Date.now() > Number(data.exp)) return null;
    return data;
  } catch {
    return null;
  }
}

module.exports = {
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  createActionToken,
  verifyActionToken,
};
