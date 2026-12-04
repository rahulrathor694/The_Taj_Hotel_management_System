const database = require("../config/database");
const { query, queryOne } = database;
const { getCmsBundle } = require("./cmsService");

const DEMO_SITE = {
  id: 1,
  hotel_name: "THE TAJ",
  tagline: "An independent Indian retreat",
  about: "THE TAJ is a fictional hotel created for an academic project.",
  address: "",
  city: "",
  state: "",
  pin_code: "",
  phone: "",
  email: "",
  gstin: "",
  latitude: 0,
  longitude: 0,
  upi_id: "",
  gst_threshold: 7500,
  gst_low: 5,
  gst_high: 18,
  service_gst: 5,
  weekend_surcharge: 0,
  free_cancel_hours: 48,
  cancel_fee_percent: 50,
  modify_hours: 24,
  login_max_attempts: 5,
  lockout_minutes: 15,
};

async function getSiteSettings(conn = null) {
  if (!database.isDatabaseAvailable) return DEMO_SITE;
  let row = await queryOne("SELECT * FROM site_settings WHERE id = 1", [], conn);
  if (!row) {
    await query(
      `INSERT IGNORE INTO site_settings (
        id, hotel_name, tagline, about, address, city, state, pin_code,
        phone, email, gstin, latitude, longitude, upi_id,
        gst_threshold, gst_low, gst_high, service_gst, weekend_surcharge,
        free_cancel_hours, cancel_fee_percent, modify_hours, login_max_attempts, lockout_minutes
      ) VALUES (
        1, 'THE TAJ', 'An independent Indian retreat',
        'THE TAJ is a fictional hotel created for an academic project.',
        '12 Lake View Road', 'Udaipur', 'Rajasthan', '313001',
        '+91 90000 00000', 'stay@thetaj.example', '', 24.585400, 73.712500, '',
        7500.00, 5.00, 18.00, 5.00, 0.00, 48, 50.00, 24, 5, 15
      )`,
      [],
      conn
    );
    row = await queryOne("SELECT * FROM site_settings WHERE id = 1", [], conn);
  }
  const base = row || { ...DEMO_SITE };
  try {
    const cms = await getCmsBundle({ preview: false, conn });
    const g = cms?.general || {};
    const c = cms?.contact || {};
    const publicOverrides = {};
    for (const key of ["hotel_name", "tagline", "about"]) {
      if (typeof g[key] === "string" && g[key].trim()) publicOverrides[key] = g[key].trim();
    }
    for (const key of ["address", "city", "state", "pin_code", "phone", "email"]) {
      if (typeof c[key] === "string" && c[key].trim()) publicOverrides[key] = c[key].trim();
    }
    if (Number.isFinite(Number(c.latitude))) publicOverrides.latitude = Number(c.latitude);
    if (Number.isFinite(Number(c.longitude))) publicOverrides.longitude = Number(c.longitude);
    return { ...base, ...publicOverrides };
  } catch {
    return base;
  }
}

module.exports = { getSiteSettings };
