const { normaliseMobile } = require("../services/rulesService");

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

function cleanMobile(value) {
  return normaliseMobile(value);
}

function isValidPinCode(pin) {
  const s = String(pin || "").trim();
  if (!s) return true;
  return /^[1-9]\d{5}$/.test(s);
}

function isValidIdLast4(value) {
  const s = String(value || "").trim();
  if (!s) return true;
  return /^[a-zA-Z0-9]{4}$/.test(s);
}

function isCardNumberLike(reference) {
  const digits = String(reference || "").replace(/[\s-]/g, "");
  return /^\d{13,}$/.test(digits);
}

function parsePositiveInt(val) {
  const s = String(val ?? "").trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

module.exports = {
  isEmail,
  cleanMobile,
  isValidPinCode,
  isValidIdLast4,
  isCardNumberLike,
  parsePositiveInt,
};
