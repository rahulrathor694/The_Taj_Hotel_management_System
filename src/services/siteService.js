const { query, queryOne } = require("../config/database");

async function getSiteSettings(conn = null) {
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
  return row;
}

module.exports = { getSiteSettings };
