/**
 * Lightweight declarative form builder for EJS views.
 * Field shape: { name, label, type, value, options, required, helpText, rows, min, max, step, maxLength, placeholder }
 */

function normalizeFields(specs, values = {}, errors = {}) {
  return specs.map((spec) => {
    const val = values[spec.name] !== undefined ? values[spec.name] : spec.value ?? "";
    return {
      ...spec,
      id: `id_${spec.name}`,
      value: val,
      errors: errors[spec.name] || [],
    };
  });
}

function buildSearchFormData(query = {}, roomTypes = []) {
  const { todayIso, addDaysIso } = require("../services/rulesService");
  const today = todayIso();
  const defaultIn = today;
  let defaultOut = addDaysIso(today, 1);
  if (query.check_in) {
    try { defaultOut = addDaysIso(query.check_in, 1); } catch { /* Date validation below reports invalid input. */ }
  }

  const values = {
    check_in: query.check_in || defaultIn,
    check_out: query.check_out || defaultOut,
    guests: query.guests || "1",
    room_type: query.room_type || "",
    max_price: query.max_price || "",
    children: query.children || "0",
    rooms: query.rooms || "1",
  };
  const errors = {};
  const hasParams = Boolean(query.check_in || query.check_out || query.guests || query.room_type || query.max_price || query.children || query.rooms);

  if (hasParams) {
    const { parseIsoDate, nightsBetween } = require("../services/rulesService");
    try {
      const ci = parseIsoDate(values.check_in).toISOString().slice(0, 10);
      const co = parseIsoDate(values.check_out).toISOString().slice(0, 10);
      if (ci < today) errors.check_in = ["Check-in cannot be in the past."];
      const n = nightsBetween(ci, co);
      if (n < 1 || n > 30) errors.check_out = ["Stay must be 1 to 30 nights."];
    } catch {
      errors.check_in = ["Choose valid check-in and check-out dates."];
    }
    const g = Number(values.guests);
    if (!Number.isInteger(g) || g < 1 || g > 10) {
      errors.guests = ["Guests must be between 1 and 10."];
    }
    const c = Number(values.children);
    if (!Number.isInteger(c) || c < 0 || c > 10) {
      errors.children = ["Children must be between 0 and 10."];
    }
    const r = Number(values.rooms);
    if (!Number.isInteger(r) || r < 1 || r > 10) {
      errors.rooms = ["Rooms must be between 1 and 10."];
    }
    if (values.max_price !== "" && (Number.isNaN(Number(values.max_price)) || Number(values.max_price) < 0)) {
      errors.max_price = ["Enter a valid non-negative price."];
    }
  }

  const fields = normalizeFields(
    [
      { name: "check_in", label: "Check in", type: "date", min: today, required: true },
      { name: "check_out", label: "Check out", type: "date", min: defaultOut, required: true },
      { name: "guests", label: "Adults", type: "number", min: 1, max: 10, required: true },
      { name: "children", label: "Children", type: "number", min: 0, max: 10 },
      { name: "room_type", label: "Room type", type: "select", options: [{ value: "", label: "Any category" }, ...roomTypes.map((rt) => ({ value: String(rt.id), label: rt.name }))] },
      { name: "rooms", label: "Rooms", type: "number", min: 1, max: 10 },
      { name: "max_price", label: "Max price per night", type: "number", min: 0 },
    ],
    values,
    errors
  );

  return {
    timeZone: process.env.HOTEL_TIMEZONE || "Asia/Kolkata",
    defaultDates: !query.check_in && !query.check_out,
    fields,
    values,
    errors,
    isValid: Object.keys(errors).length === 0,
    hasParams,
  };
}

module.exports = {
  normalizeFields,
  buildSearchFormData,
};
