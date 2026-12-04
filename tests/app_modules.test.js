const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  createActionToken,
  verifyActionToken,
} = require("../src/utils/password");
const {
  isEmail,
  cleanMobile,
  isValidPinCode,
  isValidIdLast4,
  isCardNumberLike,
  parsePositiveInt,
} = require("../src/utils/validators");
const { normalizeFields, buildSearchFormData } = require("../src/utils/formHelpers");
const { badgeClass, displayLabel, STAFF_PERMISSIONS } = require("../src/config/constants");
const { convertSqlToPostgres } = require("../src/config/database");

describe("Password hashing & action tokens", () => {
  it("hashes and verifies passwords", async () => {
    const hash = await hashPassword("Taj@Demo2026");
    assert.ok(hash.startsWith("$2"));
    assert.equal(await verifyPassword("Taj@Demo2026", hash), true);
    assert.equal(await verifyPassword("WrongPassword", hash), false);
  });

  it("enforces password strength rules", () => {
    assert.ok(validatePasswordStrength("short").length > 0);
    assert.ok(validatePasswordStrength("12345678").length > 0);
    assert.ok(validatePasswordStrength("password").length > 0);
    assert.ok(validatePasswordStrength("priya12345", { fullName: "Priya Nair" }).length > 0);
    assert.equal(validatePasswordStrength("Taj@Demo2026", { email: "guest@thetaj.example", fullName: "Priya Nair" }).length, 0);
  });

  it("creates, verifies, and rejects tampered action tokens", async () => {
    const hash = await hashPassword("Taj@Demo2026");
    const user = { id: 42, password: hash };
    const token = createActionToken(user, "reset", 60);
    const decoded = verifyActionToken(token, "reset");
    assert.equal(decoded.id, 42);
    assert.equal(verifyActionToken(token, "verify"), null);
    assert.equal(verifyActionToken(token + "x", "reset"), null);
  });
});

describe("Input validators", () => {
  it("validates email, PIN code, ID last4, card-number reference, and positive ints", () => {
    assert.equal(isEmail("guest@thetaj.example"), true);
    assert.equal(isEmail("bad-email"), false);
    assert.equal(cleanMobile("+91 98765 43210"), "9876543210");
    assert.equal(isValidPinCode("313001"), true);
    assert.equal(isValidPinCode("013001"), false);
    assert.equal(isValidIdLast4("12AB"), true);
    assert.equal(isValidIdLast4("123"), false);
    assert.equal(isCardNumberLike("4111 1111 1111 1111"), true);
    assert.equal(isCardNumberLike("UPI123456"), false);
    assert.equal(parsePositiveInt("12"), 12);
    assert.equal(parsePositiveInt("-5"), null);
    assert.equal(parsePositiveInt("abc"), null);
  });
});

describe("Form helpers & constants", () => {
  it("defaults to the current hotel date, next-day checkout, one adult and one room", () => {
    const rules = require("../src/services/rulesService");
    const form = buildSearchFormData();
    assert.equal(form.values.check_in, rules.todayIso());
    assert.equal(form.values.check_out, rules.addDaysIso(rules.todayIso(), 1));
    assert.equal(form.values.guests, "1");
    assert.equal(form.values.rooms, "1");
    assert.equal(form.values.children, "0");
    assert.equal(form.defaultDates, true);
    const custom = buildSearchFormData({ check_in: "2027-03-04", guests: "3", rooms: "2" });
    assert.equal(custom.values.check_out, "2027-03-05");
    assert.equal(custom.values.guests, "3");
    assert.equal(custom.values.rooms, "2");
    assert.equal(custom.defaultDates, false);
  });
  it("builds search form data and validates stay constraints", () => {
    const valid = buildSearchFormData(
      { check_in: "2027-03-01", check_out: "2027-03-03", guests: "2" },
      [{ id: 1, name: "Standard Room" }]
    );
    assert.equal(valid.hasParams, true);
    assert.equal(valid.isValid, true);

    const invalid = buildSearchFormData(
      { check_in: "2027-03-05", check_out: "2027-03-02", guests: "2" },
      []
    );
    assert.equal(invalid.isValid, false);
  });

  it("normalizes declarative field configs", () => {
    const fields = normalizeFields([{ name: "title", label: "Title", type: "text" }], { title: "Suite" }, {});
    assert.equal(fields[0].id, "id_title");
    assert.equal(fields[0].value, "Suite");
  });

  it("maps display labels, badges, and staff permissions", () => {
    assert.equal(displayLabel("CHECKED_IN"), "Checked In");
    assert.equal(displayLabel("CARD"), "Debit/Credit Card");
    assert.equal(badgeClass("CONFIRMED"), "success");
    assert.equal(badgeClass("CANCELLED"), "danger");
    assert.equal(STAFF_PERMISSIONS.length, 9);
  });
});

describe("Postgres SQL converter", () => {
  it("converts MySQL placeholders, NOW(6), and INSERT IGNORE to Postgres", () => {
    const sel = convertSqlToPostgres("SELECT * FROM users WHERE email = ? AND is_active = ?");
    assert.equal(sel.text, "SELECT * FROM users WHERE email = $1 AND is_active = $2");
    assert.equal(sel.isInsert, false);

    const ins = convertSqlToPostgres("INSERT IGNORE INTO services (name, price) VALUES (?, ?)");
    assert.equal(ins.text, "INSERT INTO services (name, price) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING *");
    assert.equal(ins.isInsert, true);

    const ts = convertSqlToPostgres("UPDATE users SET last_login = NOW(6) WHERE id = ?");
    assert.equal(ts.text, "UPDATE users SET last_login = NOW() WHERE id = $1");
  });
});
