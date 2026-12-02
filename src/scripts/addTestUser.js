// Creates or refreshes the shared test account used for manual QA.
// The password is stored only as a bcrypt hash (never in plain text).
const { pool, query, queryOne, withTransaction } = require("../config/database");
const { hashPassword } = require("../utils/password");

const TEST_USER = {
  email: process.env.TEST_ACCOUNT_EMAIL || "",
  password: process.env.TEST_ACCOUNT_PASSWORD || "",
  fullName: "Bhanu Pratap Jonwar",
  mobile: "9000000009",
  role: "ADMIN",
  department: "MANAGEMENT",
  designation: "General Manager",
  // Legacy permission codes kept for the staff profile editor. ADMIN already
  // bypasses permission checks, so this also works as a manager-level account.
  permissions: [
    "view_bookings",
    "checkin_checkout",
    "update_room_status",
    "housekeeping",
    "maintenance",
    "complaints",
    "service_requests",
    "manage_payments",
    "view_reports",
  ],
};

async function addTestUser() {
  const env = require("../config/env");
  if (env.production || !env.embeddedDb || !env.debug || !TEST_USER.email || TEST_USER.password.length < 12) {
    throw new Error("Manual test accounts require a local embedded development database, DEBUG=true, TEST_ACCOUNT_EMAIL and a 12+ character TEST_ACCOUNT_PASSWORD.");
  }
  const passwordHash = await hashPassword(TEST_USER.password);

  return withTransaction(async (conn) => {
    const existing = await queryOne("SELECT id FROM users WHERE LOWER(email) = ?", [TEST_USER.email], conn);

    let userId;
    if (existing) {
      userId = existing.id;
      await query(
        `UPDATE users
         SET password = ?, full_name = ?, mobile = ?, role = ?, is_active = 1
         WHERE id = ?`,
        [passwordHash, TEST_USER.fullName, TEST_USER.mobile, TEST_USER.role, userId],
        conn
      );
    } else {
      const inserted = await query(
        `INSERT INTO users (email, password, full_name, mobile, role, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`,
        [TEST_USER.email, passwordHash, TEST_USER.fullName, TEST_USER.mobile, TEST_USER.role],
        conn
      );
      userId = inserted.insertId;
    }

    // Give the account a staff profile so it also appears in Staff management
    // and can use the manager/staff panel.
    const staffProfile = await queryOne("SELECT id FROM staff WHERE user_id = ?", [userId], conn);
    if (staffProfile) {
      await query(
        `UPDATE staff
         SET department = ?, designation = ?, permissions = ?
         WHERE user_id = ?`,
        [TEST_USER.department, TEST_USER.designation, JSON.stringify(TEST_USER.permissions), userId],
        conn
      );
    } else {
      await query(
        `INSERT INTO staff (user_id, department, designation, permissions, salary, joined_on)
         VALUES (?, ?, ?, ?, 0.00, ?)`,
        [userId, TEST_USER.department, TEST_USER.designation, JSON.stringify(TEST_USER.permissions), new Date().toISOString().slice(0, 10)],
        conn
      );
    }

    // Attach the HOTEL_MANAGER role template when the authorization tables exist.
    // ADMIN ignores role grants, but this keeps employee management consistent.
    const managerRole = await queryOne("SELECT id FROM roles WHERE name = ?", ["HOTEL_MANAGER"], conn);
    if (managerRole) {
      await query("DELETE FROM user_roles WHERE user_id = ?", [userId], conn);
      await query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [userId, managerRole.id], conn);
    }

    return queryOne("SELECT id, email, full_name, role, is_active FROM users WHERE id = ?", [userId], conn);
  });
}

if (require.main === module) {
  addTestUser()
    .then(async (user) => {
      console.log(`Test user ready: ${user.email} (role: ${user.role}, active: ${user.is_active})`);

      await pool.end();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error("Could not create test user:", err.message);
      await pool.end();
      process.exit(1);
    });
}

module.exports = { addTestUser, TEST_USER };
