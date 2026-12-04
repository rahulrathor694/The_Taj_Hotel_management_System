const fs = require("fs");
const path = require("path");
const env = require("../config/env");
const { pool, query, queryOne, withTransaction } = require("../config/database");
const { hashPassword } = require("../utils/password");
const { addTestUser } = require("./addTestUser");
const rules = require("../services/rulesService");

const DEMO_PASSWORD = "Taj@Demo2026";

function copyAssetToUploads(folder, filename) {
  const src = path.join(env.publicDir, "img", filename);
  const destDir = path.join(env.uploadsDir, folder);
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, filename);
  if (fs.existsSync(src) && !fs.existsSync(dest)) {
    fs.copyFileSync(src, dest);
  }
  return `${folder}/${filename}`;
}

async function ensureSiteSettings(conn) {
  const existing = await queryOne("SELECT id FROM site_settings WHERE id = 1", [], conn);
  if (!existing) {
    await query(
      `INSERT INTO site_settings (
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
  }
}

async function ensureUser(conn, { email, fullName, role, mobile, passwordHash }) {
  const existing = await queryOne("SELECT * FROM users WHERE email = ?", [email], conn);
  if (existing) return existing;
  const res = await query(
    "INSERT INTO users (email, password, full_name, mobile, role, is_active) VALUES (?, ?, ?, ?, ?, 1)",
    [email, passwordHash, fullName, mobile, role],
    conn
  );
  return queryOne("SELECT * FROM users WHERE id = ?", [res.insertId], conn);
}

async function seedDemo() {
  if (!env.debug) {
    throw new Error("Demo accounts use a public password; seed only with DEBUG=True.");
  }
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const today = rules.todayIso();

  await withTransaction(async (conn) => {
    await ensureSiteSettings(conn);

    await ensureUser(conn, {
      email: "admin@thetaj.example",
      fullName: "Aditi Sharma",
      role: "ADMIN",
      mobile: "9000000001",
      passwordHash,
    });

    const staffSpecs = [
      [
        "reception@thetaj.example",
        "Rahul Verma",
        "9000000002",
        "RECEPTION",
        ["view_bookings", "checkin_checkout", "update_room_status", "complaints", "service_requests", "manage_payments"],
        "RECEPTIONIST",
        "Reception executive",
      ],
      ["housekeeping@thetaj.example", "Meena Kumari", "9000000003", "HOUSEKEEPING", ["housekeeping"], "HOUSEKEEPING_STAFF", "Housekeeping executive"],
      ["maintenance@thetaj.example", "Imran Khan", "9000000004", "MAINTENANCE", ["maintenance"], "MAINTENANCE_STAFF", "Maintenance executive"],
      ["accounts@thetaj.example", "Neha Iyer", "9000000005", "ACCOUNTS", ["view_bookings", "manage_payments", "view_reports"], "ACCOUNTS_STAFF", "Accounts executive"],
      ["manager@thetaj.example", "Vikram Singh", "9000000007", "MANAGEMENT", ["view_bookings", "checkin_checkout", "update_room_status", "complaints", "service_requests", "manage_payments", "housekeeping", "maintenance", "view_reports"], "HOTEL_MANAGER", "Hotel Manager"],
      ["deptmanager@thetaj.example", "Ananya Rao", "9000000008", "HOUSEKEEPING", ["housekeeping", "maintenance", "service_requests"], "DEPARTMENT_MANAGER", "Department Manager"],
      ["restaurant@thetaj.example", "Manish Gupta", "9000000009", "RESTAURANT", ["restaurant"], "RESTAURANT_STAFF", "Restaurant Staff"],
    ];

    const staffMap = {};
    for (const [email, fullName, mobile, dept, perms, roleName, designation] of staffSpecs) {
      const user = await ensureUser(conn, { email, fullName, role: "STAFF", mobile, passwordHash });
      if (!staffMap[dept]) staffMap[dept] = user;
      const sp = await queryOne("SELECT id FROM staff WHERE user_id = ?", [user.id], conn);
      if (!sp) {
        await query(
          "INSERT INTO staff (user_id, department, designation, permissions, salary, joined_on) VALUES (?, ?, ?, ?, 28000.00, '2025-04-01')",
          [user.id, dept, designation, JSON.stringify(perms)],
          conn
        );
      }
      if (roleName) {
        const r = await queryOne("SELECT id FROM roles WHERE name = ?", [roleName], conn);
        if (r) {
          const existingRole = await queryOne("SELECT user_id FROM user_roles WHERE user_id = ? AND role_id = ?", [user.id, r.id], conn);
          if (!existingRole) {
            await query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [user.id, r.id], conn);
          }
        }
      }
    }

    const guest = await ensureUser(conn, {
      email: "guest@thetaj.example",
      fullName: "Priya Nair",
      role: "CUSTOMER",
      mobile: "9000000006",
      passwordHash,
    });
    const cp = await queryOne("SELECT id FROM customers WHERE user_id = ?", [guest.id], conn);
    if (!cp) {
      await query(
        "INSERT INTO customers (user_id, city, state) VALUES (?, 'Kochi', 'Kerala')",
        [guest.id],
        conn
      );
    }

    const amenityNames = [
      "Free Wi-Fi",
      "Air conditioning",
      "LED TV",
      "Tea/coffee maker",
      "Mini fridge",
      "Work desk",
      "Bathtub",
      "Living area",
      "Balcony",
    ];
    const amenityIds = {};
    for (const name of amenityNames) {
      let row = await queryOne("SELECT id FROM amenities WHERE name = ?", [name], conn);
      if (!row) {
        const res = await query("INSERT INTO amenities (name) VALUES (?)", [name], conn);
        row = { id: res.insertId };
      }
      amenityIds[name] = row.id;
    }

    const baseAmenities = ["Free Wi-Fi", "Air conditioning", "LED TV"];
    const roomSpecs = [
      [1, "standard", "Standard Room", 2000, 2, [], "A calm, compact room for short stays."],
      [2, "deluxe", "Deluxe Room", 3500, 2, ["Tea/coffee maker", "Work desk"], "More space, a work desk and warm Rajasthani accents."],
      [3, "premium", "Premium Room", 5000, 3, ["Tea/coffee maker", "Mini fridge", "Balcony"], "A bright room with a private balcony."],
      [4, "suite", "Suite Room", 8000, 3, ["Living area", "Bathtub", "Mini fridge", "Balcony"], "A separate living area for long, unhurried stays."],
      [5, "family", "Family Room", 6000, 5, ["Mini fridge", "Living area", "Tea/coffee maker"], "Two large beds and room for the whole family."],
    ];

    for (const [floor, key, name, price, capacity, extra, text] of roomSpecs) {
      let rt = await queryOne("SELECT * FROM room_types WHERE name = ?", [name], conn);
      if (!rt) {
        const res = await query(
          "INSERT INTO room_types (name, description, price, capacity, is_active) VALUES (?, ?, ?, ?, 1)",
          [name, text, price, capacity],
          conn
        );
        rt = { id: res.insertId, name, price };
        for (const aName of [...baseAmenities, ...extra]) {
          await query(
            "INSERT IGNORE INTO room_amenities (roomtype_id, amenity_id) VALUES (?, ?)",
            [rt.id, amenityIds[aName]],
            conn
          );
        }
        const imgSpecs = [
          [`${key}.jpg`, "Bedroom", 1],
          [`${key}-twin.jpg`, "Adjoining Twin Bedroom", 2],
          [`${key}-bath.jpg`, "Sandstone Bathroom", 3],
        ];
        for (const [assetFile, caption, pos] of imgSpecs) {
          if (fs.existsSync(path.join(env.publicDir, "img", assetFile))) {
            const imgRel = copyAssetToUploads("rooms", assetFile);
            await query(
              "INSERT INTO room_images (room_type_id, image, caption, position) VALUES (?, ?, ?, ?)",
              [rt.id, imgRel, caption, pos],
              conn
            );
          }
        }
      }
      for (let n = 1; n <= 4; n += 1) {
        const number = `${floor}0${n}`;
        const room = await queryOne("SELECT id FROM rooms WHERE number = ?", [number], conn);
        if (!room) {
          await query(
            "INSERT INTO rooms (number, floor, room_type_id, status, is_active) VALUES (?, ?, ?, 'AVAILABLE', 1)",
            [number, floor, rt.id],
            conn
          );
        }
      }
    }

    const galleryCount = await queryOne("SELECT COUNT(*) AS cnt FROM gallery_images", [], conn);
    if (galleryCount.cnt === 0) {
      const galleryItems = [
        ["BANNER", "THE TAJ at dusk", "", "banner-titled.jpg"],
        ["DINING", "The Verandah Restaurant", "North and South Indian cuisine beneath carved arches, 7 AM to 11 PM.", "dining-photo.jpg"],
        ["DINING", "Lakeside Candlelit Dining", "Intimate lakeside terrace dining at twilight.", "lakeside-dining.jpg"],
        ["BANQUET", "Grand Darbar Banquet Hall", "Weddings and conferences for up to 300 guests.", "banquet-photo.jpg"],
        ["BANQUET", "Royal Wedding & Event Lawn", "Outdoor palace celebration lawn for weddings and galas.", "wedding-lawn.jpg"],
        ["FACILITY", "Swimming pool", "Open 6 AM to 8 PM.", "pool-photo.jpg"],
        ["FACILITY", "Fitness centre", "Open 24 hours for staying guests.", "gym-photo.jpg"],
        ["FACILITY", "Valet & Parking", "Covered arrival porch with 24/7 valet service.", "parking-photo.jpg"],
        ["GALLERY", "The courtyard palace", "Golden sandstone courtyard and lotus fountain.", "courtyard-photo.jpg"],
        ["GALLERY", "Palace Facade at Dusk", "Evening architectural illumination.", "palace-dusk.jpg"],
      ];
      for (let i = 0; i < galleryItems.length; i += 1) {
        const [section, title, text, filename] = galleryItems[i];
        const imgRel = copyAssetToUploads("gallery", filename);
        await query(
          "INSERT INTO gallery_images (section, title, text, image, position, is_active) VALUES (?, ?, ?, ?, ?, 1)",
          [section, title, text, imgRel, i],
          conn
        );
      }
    }

    for (const [name, price] of [
      ["Breakfast buffet", 450],
      ["Airport pickup", 1200],
      ["Laundry", 300],
      ["Extra bed", 800],
    ]) {
      await query("INSERT IGNORE INTO services (name, price, is_active) VALUES (?, ?, 1)", [name, price], conn);
    }

    const offer = await queryOne("SELECT id FROM offers WHERE code = 'STAY3'", [], conn);
    if (!offer) {
      await query(
        "INSERT INTO offers (code, title, percent, min_nights, valid_from, valid_to, is_active) VALUES ('STAY3', '10% off on 3 nights or more', 10.00, 3, ?, ?, 1)",
        [today, rules.addDaysIso(today, 180)],
        conn
      );
    }

    const faqs = [
      ["What are the check-in and check-out timings?", "Check-in from 2:00 PM; check-out by 11:00 AM."],
      ["What is the cancellation policy?", "Free cancellation until the window shown on your booking; a fee applies after that."],
      ["Which payment methods are accepted?", "UPI, debit/credit card and cash. Payments count once verified by the hotel."],
      ["Do you provide parking?", "Yes, free on-site parking for staying guests."],
      ["Is identification required at check-in?", "Please carry a valid government photo ID."],
    ];
    for (let i = 0; i < faqs.length; i += 1) {
      const [q, a] = faqs[i];
      const exists = await queryOne("SELECT id FROM faqs WHERE question = ?", [q], conn);
      if (!exists) {
        await query("INSERT INTO faqs (question, answer, position) VALUES (?, ?, ?)", [q, a, i], conn);
      }
    }

    let supplier = await queryOne("SELECT id FROM suppliers WHERE name = 'Udaipur Hotel Supplies'", [], conn);
    if (!supplier) {
      const res = await query(
        "INSERT INTO suppliers (name, mobile) VALUES ('Udaipur Hotel Supplies', '9000000010')",
        [],
        conn
      );
      supplier = { id: res.insertId };
    }
    for (const [name, unit, qty, level] of [
      ["Bath towels", "pcs", 80, 30],
      ["Toiletry kits", "kits", 12, 25],
      ["Bed sheets", "pcs", 90, 40],
    ]) {
      await query(
        "INSERT IGNORE INTO inventory (name, unit, quantity, reorder_level, supplier_id) VALUES (?, ?, ?, ?, ?)",
        [name, unit, qty, level, supplier.id],
        conn
      );
    }

    await query("INSERT IGNORE INTO expense_categories (name) VALUES ('Utilities'), ('Repairs')", [], conn);
    const utilities = await queryOne("SELECT id FROM expense_categories WHERE name = 'Utilities'", [], conn);
    const expExists = await queryOne("SELECT id FROM expenses WHERE description = 'Sample electricity bill'", [], conn);
    if (!expExists && utilities) {
      await query(
        "INSERT INTO expenses (category_id, description, amount, date) VALUES (?, 'Sample electricity bill', 18500.00, ?)",
        [utilities.id, today],
        conn
      );
    }

    const taskExists = await queryOne("SELECT id FROM tasks WHERE title = 'Check corridor lights'", [], conn);
    if (!taskExists) {
      await query(
        "INSERT INTO tasks (kind, title, details, assigned_to_id, priority, status) VALUES ('MAINTENANCE', 'Check corridor lights', '', ?, 'NORMAL', 'OPEN')",
        [staffMap.MAINTENANCE.id],
        conn
      );
    }

    // Sample bookings (only if none exist)
    const bCount = await queryOne("SELECT COUNT(*) AS cnt FROM bookings", [], conn);
    if (bCount.cnt === 0) {
      const reception = staffMap.RECEPTION;
      const room201 = await queryOne(
        "SELECT r.*, rt.price, rt.name AS room_type_name FROM rooms r JOIN room_types rt ON r.room_type_id = rt.id WHERE r.number = '201'",
        [],
        conn
      );
      const pastIn = rules.addDaysIso(today, -6);
      const pastOut = rules.addDaysIso(today, -4);
      const qPast = rules.quote(room201.price, pastIn, pastOut);
      const pastRes = await query(
        `INSERT INTO bookings (
          reference, customer_id, room_id, check_in, check_out, guests, status,
          nightly_rate, nights, room_charge, discount, tax_rate, tax, total, special_requests
        ) VALUES ('TAJ-DEMO-0001', ?, ?, ?, ?, 2, 'CHECKED_OUT', ?, ?, ?, ?, ?, ?, ?, '')`,
        [
          guest.id,
          room201.id,
          pastIn,
          pastOut,
          qPast.nightly_rate,
          qPast.nights,
          qPast.room_charge,
          qPast.discount,
          qPast.tax_rate,
          qPast.tax,
          qPast.total,
        ],
        conn
      );
      const pastId = pastRes.insertId;
      await query("INSERT INTO booking_guests (booking_id, full_name, mobile) VALUES (?, ?, ?)", [pastId, guest.full_name, guest.mobile], conn);
      await query("INSERT INTO checkins (booking_id, staff_id) VALUES (?, ?)", [pastId, reception.id], conn);
      await query("INSERT INTO checkouts (booking_id, staff_id) VALUES (?, ?)", [pastId, reception.id], conn);
      await query(
        "INSERT INTO payments (booking_id, amount, method, status, verified_at, verified_by_id) VALUES (?, ?, 'CASH', 'SUCCESS', NOW(6), ?)",
        [pastId, qPast.total, reception.id],
        conn
      );
      await query("INSERT INTO booking_history (booking_id, actor_id, action) VALUES (?, ?, 'Demo stay loaded by seedDemo')", [pastId, reception.id], conn);
      const invData = {
        subtotal: rules.moneyStr(qPast.room_charge),
        discount: rules.moneyStr(qPast.discount),
        tax: rules.moneyStr(qPast.tax),
        cgst: rules.moneyStr(qPast.tax / 2),
        sgst: rules.moneyStr(qPast.tax - rules.money(qPast.tax / 2)),
        payable: rules.moneyStr(qPast.total),
        paid: rules.moneyStr(qPast.total),
        refunded: "0.00",
        net_paid: rules.moneyStr(qPast.total),
        pending: "0.00",
        balance: "0.00",
        refund_due: "0.00",
        state: "Paid",
        lines: [{ label: `Room 201 (${room201.room_type_name}) × ${qPast.nights} night(s)`, amount: rules.moneyStr(qPast.room_charge) }],
        hotel: "THE TAJ",
        address: "12 Lake View Road, Udaipur, Rajasthan 313001",
        gstin: "",
        customer: guest.full_name,
        email: guest.email,
        reference: "TAJ-DEMO-0001",
        check_in: rules.formatDisplayDate(pastIn),
        check_out: rules.formatDisplayDate(pastOut),
        date: rules.formatDisplayDate(today),
      };
      const invNum = `INV-${today.slice(0, 4)}-${String(pastId).padStart(6, "0")}`;
      await query(
        "INSERT INTO invoices (number, booking_id, data, total) VALUES (?, ?, ?, ?)",
        [invNum, pastId, JSON.stringify(invData), qPast.total],
        conn
      );
      await query(
        "INSERT INTO reviews (booking_id, kind, rating, comment, photo, response, is_published) VALUES (?, 'HOTEL', 5, 'Sample review: courteous staff and a comfortable room.', '', '', 1)",
        [pastId],
        conn
      );
      await query(
        "INSERT INTO reviews (booking_id, kind, rating, comment, photo, response, is_published) VALUES (?, 'ROOM', 4, 'Sample review: spacious desk and a quiet night.', '', '', 1)",
        [pastId],
        conn
      );

      // Arrival due today (CONFIRMED)
      const room101 = await queryOne(
        "SELECT r.*, rt.price FROM rooms r JOIN room_types rt ON r.room_type_id = rt.id WHERE r.number = '101'",
        [],
        conn
      );
      const arrIn = today;
      const arrOut = rules.addDaysIso(today, 2);
      const qArr = rules.quote(room101.price, arrIn, arrOut);
      const arrRef = `TAJ-${today.slice(2, 4)}${today.slice(5, 7)}-DEMO0101`;
      const arrRes = await query(
        `INSERT INTO bookings (
          reference, customer_id, room_id, check_in, check_out, guests, status,
          nightly_rate, nights, room_charge, discount, tax_rate, tax, total, special_requests
        ) VALUES (?, ?, ?, ?, ?, 2, 'CONFIRMED', ?, ?, ?, ?, ?, ?, ?, '')`,
        [arrRef, guest.id, room101.id, arrIn, arrOut, qArr.nightly_rate, qArr.nights, qArr.room_charge, qArr.discount, qArr.tax_rate, qArr.tax, qArr.total],
        conn
      );
      await query("INSERT INTO booking_guests (booking_id, full_name, mobile) VALUES (?, ?, ?)", [arrRes.insertId, guest.full_name, guest.mobile], conn);
      await query("UPDATE rooms SET status = 'RESERVED' WHERE id = ?", [room101.id], conn);
      await query("INSERT INTO booking_history (booking_id, actor_id, action) VALUES (?, ?, 'Booking confirmed')", [arrRes.insertId, reception.id], conn);

      // Future request (PENDING)
      const room401 = await queryOne(
        "SELECT r.*, rt.price FROM rooms r JOIN room_types rt ON r.room_type_id = rt.id WHERE r.number = '401'",
        [],
        conn
      );
      const futIn = rules.addDaysIso(today, 10);
      const futOut = rules.addDaysIso(today, 13);
      const qFut = rules.quote(room401.price, futIn, futOut);
      const futRef = `TAJ-${today.slice(2, 4)}${today.slice(5, 7)}-DEMO0401`;
      const futRes = await query(
        `INSERT INTO bookings (
          reference, customer_id, room_id, check_in, check_out, guests, status,
          nightly_rate, nights, room_charge, discount, tax_rate, tax, total, special_requests
        ) VALUES (?, ?, ?, ?, ?, 2, 'PENDING', ?, ?, ?, ?, ?, ?, ?, '')`,
        [futRef, guest.id, room401.id, futIn, futOut, qFut.nightly_rate, qFut.nights, qFut.room_charge, qFut.discount, qFut.tax_rate, qFut.tax, qFut.total],
        conn
      );
      await query("INSERT INTO booking_guests (booking_id, full_name, mobile) VALUES (?, ?, ?)", [futRes.insertId, guest.full_name, guest.mobile], conn);
      await query("INSERT INTO booking_history (booking_id, actor_id, action) VALUES (?, ?, 'Booking created for room 401')", [futRes.insertId, guest.id], conn);
    }
  });

  if (process.env.ENABLE_MANUAL_TEST_ACCOUNT === "true") await addTestUser();

  console.log(`Demo data ready. Password for demo accounts: ${DEMO_PASSWORD}`);

}

if (require.main === module) {
  seedDemo()
    .then(async () => {
      await pool.end();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error("Seed failed:", err);
      await pool.end();
      process.exit(1);
    });
}

module.exports = { seedDemo };
