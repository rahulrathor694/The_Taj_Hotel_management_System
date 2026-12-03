/**
 * Pure business rules (framework-agnostic).
 * Uses integer paise arithmetic to match Decimal ROUND_HALF_UP behavior.
 */

const CHECK_IN_HOUR = 14;
const CHECK_IN_MINUTE = 0;
const BLOCKING_STATUSES = ["PENDING", "CONFIRMED", "CHECKED_IN"];
const MAX_NIGHTS = 30;

const TRANSITIONS = {
  PENDING: new Set(["CONFIRMED", "CANCELLED"]),
  CONFIRMED: new Set(["CHECKED_IN", "CANCELLED"]),
  CHECKED_IN: new Set(["CHECKED_OUT"]),
  CHECKED_OUT: new Set(),
  CANCELLED: new Set(),
};

function toPaise(value) {
  if (value === null || value === undefined || value === "") return 0;
  const str = String(value).trim();
  const num = Number(str);
  if (!Number.isFinite(num)) throw new Error(`Invalid numeric value: ${value}`);
  const sign = num < 0 ? -1 : 1;
  return sign * Math.round((Math.abs(num) + 1e-12) * 100);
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
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(input || "").trim());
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

function formatDisplayDateTime(input, withSeconds = false) {
  if (!input) return "";
  const d = new Date(String(input).replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return String(input);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  if (!withSeconds) return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss}`;
}

function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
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
  const arrival = new Date(ci.getUTCFullYear(), ci.getUTCMonth(), ci.getUTCDate(), CHECK_IN_HOUR, CHECK_IN_MINUTE, 0, 0);
  const diffMs = arrival.getTime() - now.getTime();
  if (diffMs >= freeHours * 3600 * 1000) {
    return 0;
  }
  return percentOf(total, feePercent);
}

function hoursUntilArrival(checkIn, now = new Date()) {
  const ci = parseIsoDate(checkIn);
  const arrival = new Date(ci.getUTCFullYear(), ci.getUTCMonth(), ci.getUTCDate(), CHECK_IN_HOUR, CHECK_IN_MINUTE, 0, 0);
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
