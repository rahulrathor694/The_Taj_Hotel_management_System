/**
 * Pure business rules (framework-agnostic).
 * Uses integer paise arithmetic to match Decimal ROUND_HALF_UP behavior.
 */

const CHECK_IN_HOUR = 14;
const CHECK_IN_MINUTE = 0;
const BLOCKING_STATUSES = ["PENDING", "CONFIRMED", "CHECKED_IN"];
const MAX_NIGHTS = 30;

const TRANSITIONS = {
  PENDING: new Set(["CONFIRMED", "CANCELLED", "EXPIRED"]),
  CONFIRMED: new Set(["CHECKED_IN", "CANCELLED", "NO_SHOW"]),
  CHECKED_IN: new Set(["CHECKED_OUT"]),
  CHECKED_OUT: new Set(),
  CANCELLED: new Set(),
  NO_SHOW: new Set(),
  EXPIRED: new Set(),
};

function toPaise(value) {
  if (value === null || value === undefined || value === "") return 0;
  const str = String(value).trim();
  const match = /^(-?)([0-9]+)(?:\.([0-9]+))?$/.exec(str);
  if (!match) throw new Error("Enter a valid decimal amount.");
  const fraction = (match[3] || "").padEnd(3, "0");
  const minor = BigInt(match[2]) * 100n + BigInt(fraction.slice(0, 2)) + (Number(fraction[2]) >= 5 ? 1n : 0n);
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Amount exceeds the supported limit.");
  return Number(minor) * (match[1] ? -1 : 1);
}

function fromPaise(paise) {
  return Number((paise / 100).toFixed(2));
}

function money(value) {
  return fromPaise(toPaise(value));
}

function moneyStr(value) {
  return money(value).toFixed(2);
}

function percentOf(amount, percent) {
  const amtPaise = toPaise(amount);
  const pctNum = Number(percent || 0);
  // Half-up rounding on paise: (amtPaise * pctNum) / 100
  const raw = (amtPaise * pctNum) / 100;
  const sign = raw < 0 ? -1 : 1;
  return fromPaise(sign * Math.round(Math.abs(raw) + 1e-9));
}

function parseIsoDate(input) {
  if (input instanceof Date) {
    return new Date(Date.UTC(input.getFullYear(), input.getMonth(), input.getDate()));
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(input || "").trim());
  if (!match) throw new Error("Invalid date format (expected YYYY-MM-DD).");
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m || dt.getUTCDate() !== d) {
    throw new Error("Invalid calendar date.");
  }
  return dt;
}

function formatIsoDate(dt) {
  const d = parseIsoDate(dt);
  return d.toISOString().slice(0, 10);
}

function formatDisplayDate(input) {
  if (!input) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(input));
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return String(input);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function dateTimeParts(input) {
  let value = input;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(value)) {
    value = value.replace(" ", "T");
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) value += process.env.HOTEL_UTC_OFFSET || "+05:30";
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Invalid timestamp.");
  return Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: process.env.HOTEL_TIMEZONE || "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date).map((p) => [p.type, p.value]));
}
function hotelDateIso(input) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(input))) return String(input);
  const p = dateTimeParts(input);
  return `${p.year}-${p.month}-${p.day}`;
}
function formatDisplayDateTime(input, withSeconds = false) {
  if (!input) return "";
  try {
    const p = dateTimeParts(input);
    return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}` + (withSeconds ? `:${p.second}` : "");
  } catch { return "Invalid date"; }
}

function todayIso() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: process.env.HOTEL_TIMEZONE || "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addDaysIso(isoDate, days) {
  const dt = parseIsoDate(isoDate);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function nightsBetween(checkIn, checkOut) {
  const a = parseIsoDate(checkIn);
  const b = parseIsoDate(checkOut);
  const nights = Math.round((b.getTime() - a.getTime()) / (24 * 60 * 60 * 1000));
  if (nights < 1) {
    throw new Error("Check-out must be after check-in.");
  }
  return nights;
}

function validateStay(checkIn, checkOut, today = todayIso()) {
  const a = parseIsoDate(checkIn);
  const t = parseIsoDate(today);
  if (a.getTime() < t.getTime()) {
    throw new Error("Check-in date cannot be in the past.");
  }
  const nights = nightsBetween(checkIn, checkOut);
  if (nights > MAX_NIGHTS) {
    throw new Error(`A single booking can be at most ${MAX_NIGHTS} nights.`);
  }
  return nights;
}

function overlaps(aIn, aOut, bIn, bOut) {
  const a1 = parseIsoDate(aIn).getTime();
  const a2 = parseIsoDate(aOut).getTime();
  const b1 = parseIsoDate(bIn).getTime();
  const b2 = parseIsoDate(bOut).getTime();
  return a1 < b2 && b1 < a2;
}

function canTransition(oldStatus, newStatus) {
  const allowed = TRANSITIONS[oldStatus];
  return Boolean(allowed && allowed.has(newStatus));
}

function quote(
  rate,
  checkIn,
  checkOut,
  { discountPercent = 0, weekendSurcharge = 0, gstThreshold = 7500, gstLow = 5, gstHigh = 18 } = {}
) {
  const nights = nightsBetween(checkIn, checkOut);
  const baseRatePaise = toPaise(rate);
  const start = parseIsoDate(checkIn);
  let roomChargePaise = 0;
  for (let offset = 0; offset < nights; offset += 1) {
    const night = new Date(start.getTime());
    night.setUTCDate(start.getUTCDate() + offset);
    // UTC day: 0=Sun, 5=Fri, 6=Sat
    const day = night.getUTCDay();
    const extraPaise = day === 5 || day === 6 ? toPaise(percentOf(fromPaise(baseRatePaise), weekendSurcharge)) : 0;
    roomChargePaise += baseRatePaise + extraPaise;
  }
  const roomCharge = fromPaise(roomChargePaise);
  const discount = percentOf(roomCharge, discountPercent);
  const taxable = fromPaise(roomChargePaise - toPaise(discount));
  const avgPerNight = taxable / nights;
  const taxRate = money(avgPerNight <= Number(gstThreshold) ? gstLow : gstHigh);
  const tax = percentOf(taxable, taxRate);
  const total = fromPaise(toPaise(taxable) + toPaise(tax));
  return {
    nights,
    nightly_rate: fromPaise(baseRatePaise),
    room_charge: roomCharge,
    discount,
    taxable,
    tax_rate: taxRate,
    tax,
    total,
  };
}

function cancellationFee(total, checkIn, now = new Date(), { freeHours = 48, feePercent = 50 } = {}) {
  const ci = parseIsoDate(checkIn);
  const arrival = new Date(`${ci.toISOString().slice(0, 10)}T14:00:00${process.env.HOTEL_UTC_OFFSET || "+05:30"}`);
  const diffMs = arrival.getTime() - now.getTime();
  if (diffMs >= freeHours * 3600 * 1000) {
    return 0;
  }
  return percentOf(total, feePercent);
}

function hoursUntilArrival(checkIn, now = new Date()) {
  const ci = parseIsoDate(checkIn);
  const arrival = new Date(`${ci.toISOString().slice(0, 10)}T14:00:00${process.env.HOTEL_UTC_OFFSET || "+05:30"}`);
  return (arrival.getTime() - now.getTime()) / (3600 * 1000);
}

function normaliseMobile(value) {
  const digits = String(value || "").replace(/[\s\-()]/g, "");
  const match = /^(?:\+91|91|0)?([6-9]\d{9})$/.exec(digits);
  if (!match) {
    throw new Error("Enter a valid 10-digit Indian mobile number.");
  }
  return match[1];
}

function inr(value) {
  const amount = money(value || 0);
  const sign = amount < 0 ? "-" : "";
  const [wholeRaw, paise] = Math.abs(amount).toFixed(2).split(".");
  let whole = wholeRaw;
  if (whole.length > 3) {
    const head = whole.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ",");
    const tail = whole.slice(-3);
    whole = `${head},${tail}`;
  }
  return `${sign}₹${whole}.${paise}`;
}

function safeCell(value) {
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(value)) {
    return "'" + value;
  }
  return value;
}

module.exports = {
  hotelDateIso,
  toPaise,
  fromPaise,
  BLOCKING_STATUSES,
  MAX_NIGHTS,
  TRANSITIONS,
  toPaise,
  fromPaise,
  money,
  moneyStr,
  percentOf,
  parseIsoDate,
  formatIsoDate,
  formatDisplayDate,
  formatDisplayDateTime,
  todayIso,
  addDaysIso,
  nightsBetween,
  validateStay,
  overlaps,
  canTransition,
  quote,
  cancellationFee,
  hoursUntilArrival,
  normaliseMobile,
  inr,
  safeCell,
};
