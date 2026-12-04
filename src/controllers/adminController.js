const crypto = require("crypto");
const database = require("../config/database");
const { query, queryOne, withTransaction } = database;
const {
  BOOKING_STATUSES,
  DEPARTMENTS,
  PAYMENT_METHODS,
  STAFF_PERMISSIONS,
} = require("../config/constants");
const {
  DEMO_ACTIVITY_LOGS,
  DEMO_BOOKINGS,
  DEMO_COMPLAINTS,
  DEMO_INVOICES,
  DEMO_PAYMENTS,
  DEMO_REFUNDS,
  DEMO_REVIEWS,
  DEMO_TASKS,
  DEMO_USERS,
  applyDemoBookingAction,
  createDemoBooking,
  deleteDemoCrudItem,
  findDemoCrudItem,
  getDemoCrudList,
  getDemoRoomsWithTypes,
  modifyDemoBooking,
  saveDemoCrudItem,
} = require("../config/demoData");
const { audit } = require("../services/auditService");
const billingService = require("../services/billingService");
const bookingService = require("../services/bookingService");
const pdfService = require("../services/pdfService");
const reportService = require("../services/reportService");
const { getSiteSettings } = require("../services/siteService");
const rules = require("../services/rulesService");
const { createImageUploader } = require("../middleware/upload");
const { verifyCsrfToken } = require("../middleware/csrf");
const { normalizeFields } = require("../utils/formHelpers");
const { hashPassword, validatePasswordStrength } = require("../utils/password");
const { cleanMobile, isCardNumberLike, isEmail, parsePositiveInt } = require("../utils/validators");
const { buildPaymentFields, sendInvoicePdf } = require("./customerController");
const { getCrudSpecs, loadCrudLookups } = require("./adminCrudConfig");

function dashboardBounds(start, end) {
  const offset = process.env.HOTEL_UTC_OFFSET || "+05:30";
  if (require("../config/env").dbEngine === "mysql") {
    return [`${start} 00:00:00`, `${end} 23:59:59.999999`];
  }
  return [`${start}T00:00:00${offset}`, `${end}T23:59:59.999999${offset}`];
}

async function safeRevenueSum(sql, params) {
  try {
    const row = await queryOne(sql, params);
    return Number(row?.total || 0);
  } catch (_err) {
    return 0;
  }
}

function addDaysIso(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function toIsoDate(val) {
  if (!val) return "";
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

async function computeRevenueRange(bounds) {
  const [roomRevenue, restaurantRevenue, banquetRevenue, otherServices] = await Promise.all([
    safeRevenueSum(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE status = 'SUCCESS' AND COALESCE(verified_at, created_at) BETWEEN ? AND ?",
      bounds
    ),
    safeRevenueSum(
      "SELECT COALESCE(SUM(total), 0) AS total FROM restaurant_orders WHERE status <> 'CANCELLED' AND created_at BETWEEN ? AND ?",
      bounds
    ),
    safeRevenueSum(
      "SELECT COALESCE(SUM(quoted_amount), 0) AS total FROM venue_reservations WHERE kind = 'BANQUET' AND status <> 'CANCELLED' AND starts_at BETWEEN ? AND ?",
      bounds
    ),
    safeRevenueSum(
      "SELECT COALESCE(SUM(quantity * unit_price), 0) AS total FROM service_orders WHERE status <> 'CANCELLED' AND created_at BETWEEN ? AND ?",
      bounds
    ),
  ]);
  const totalRevenue = Number((roomRevenue + restaurantRevenue + banquetRevenue + otherServices).toFixed(2));
  return { roomRevenue, restaurantRevenue, banquetRevenue, otherServices, totalRevenue };
}

async function buildCalendarEvents(today, todaySummary) {
  const rangeStart = addDaysIso(today, -45);
  const rangeEnd = addDaysIso(today, 45);
  const events = {};
  for (let offset = -45; offset <= 45; offset += 1) {
    events[addDaysIso(today, offset)] = { arrivals: 0, departures: 0, stayOvers: 0 };
  }
  const rows = await query(
    "SELECT check_in, check_out FROM bookings WHERE status <> 'CANCELLED' AND check_out >= ? AND check_in <= ?",
    [rangeStart, rangeEnd]
  );
  for (const row of rows) {
    const ci = toIsoDate(row.check_in);
    const co = toIsoDate(row.check_out);
    if (events[ci]) events[ci].arrivals += 1;
    if (events[co]) events[co].departures += 1;
    if (ci && co && ci < co) {
      const stayStart = ci < rangeStart ? rangeStart : addDaysIso(ci, 1);
      const stayEnd = co > rangeEnd ? rangeEnd : addDaysIso(co, -1);
      for (let cur = stayStart; cur <= stayEnd; cur = addDaysIso(cur, 1)) {
        if (events[cur]) events[cur].stayOvers += 1;
      }
    }
  }
  events[today] = {
    arrivals: todaySummary.arrivalsCount,
    departures: todaySummary.departuresCount,
    stayOvers: todaySummary.stayOvers,
  };
  return events;
}

async function dashboard(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    if (!usingDemo) await bookingService.refreshReservations();
    const { stats, moneyStats, charts } = await reportService.dashboard();
    const recent = await query(
      `SELECT b.*, u.full_name AS customer_name, r.number AS room_number, rt.name AS room_type_name
       FROM bookings b
       JOIN users u ON b.customer_id = u.id
       JOIN rooms r ON b.room_id = r.id
       JOIN room_types rt ON r.room_type_id = rt.id
       ORDER BY b.created_at DESC LIMIT 8`
    );
    const recentTransactions = await query(
      `SELECT p.*, u.full_name AS customer_name, b.reference AS booking_reference
       FROM payments p
       JOIN bookings b ON p.booking_id = b.id
       JOIN users u ON b.customer_id = u.id
       ORDER BY p.created_at DESC LIMIT 6`
    );
    const activeRow = await queryOne(
      "SELECT COUNT(*) AS cnt FROM bookings WHERE status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')"
    );
    const queueRow = await queryOne("SELECT COUNT(*) AS cnt FROM tasks WHERE status NOT IN ('DONE', 'INSPECTED')");
    const today = rules.todayIso();
    const [calYear, calMonth] = today.split("-").map(Number);
    const monthStart = `${today.slice(0, 7)}-01`;
    const monthEnd = new Date(Date.UTC(calYear, calMonth, 0)).toISOString().slice(0, 10);
    const monthLabel = new Date(Date.UTC(calYear, calMonth - 1, 1)).toLocaleString("en-US", {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    const todayBounds = dashboardBounds(today, today);
    const monthBounds = dashboardBounds(monthStart, monthEnd);
    const yearBounds = dashboardBounds(`${calYear}-01-01`, `${calYear}-12-31`);

    const arrivalTodayAll = await queryOne(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'CHECKED_IN' THEN 1 ELSE 0 END) AS checked_in, SUM(CASE WHEN status IN ('CONFIRMED', 'CHECKED_IN') THEN 1 ELSE 0 END) AS confirmed FROM bookings WHERE check_in = ? AND status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')",
      [today]
    );
    const departureTodayAll = await queryOne(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'CHECKED_OUT' THEN 1 ELSE 0 END) AS checked_out FROM bookings WHERE check_out = ? AND status IN ('CHECKED_IN', 'CHECKED_OUT')",
      [today]
    );
    const stayOverRow = await queryOne(
      "SELECT COUNT(*) AS cnt FROM bookings WHERE status = 'CHECKED_IN' AND check_out > ?",
      [today]
    );
    const lowStock = await query("SELECT * FROM inventory WHERE quantity <= reorder_level ORDER BY name");
    const pendingRow = await queryOne("SELECT COUNT(*) AS cnt FROM payments WHERE status = 'PENDING'");
    const roomsList = await query(
      `SELECT r.id, r.number, r.floor, r.status, rt.name AS room_type_name
       FROM rooms r JOIN room_types rt ON r.room_type_id = rt.id
       WHERE r.is_active = 1
       ORDER BY r.number LIMIT 18`
    );
    const todayArrivals = await query(
      `SELECT b.id, b.reference, b.guests, b.status, u.full_name AS customer_name, r.number AS room_number
       FROM bookings b JOIN users u ON b.customer_id = u.id JOIN rooms r ON b.room_id = r.id
       WHERE b.check_in = ? AND b.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')
       ORDER BY b.created_at DESC`,
      [today]
    );
    const todayDepartures = await query(
      `SELECT b.id, b.reference, b.guests, b.status, u.full_name AS customer_name, r.number AS room_number
       FROM bookings b JOIN users u ON b.customer_id = u.id JOIN rooms r ON b.room_id = r.id
       WHERE b.check_out = ? AND b.status IN ('CHECKED_IN', 'CHECKED_OUT')
       ORDER BY b.check_out ASC, b.created_at DESC`,
      [today]
    );
    const taskSummary = await query("SELECT kind, status, COUNT(*) AS cnt FROM tasks GROUP BY kind, status");
    const hkRow = await queryOne(
      `SELECT
         SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END) AS to_clean,
         SUM(CASE WHEN status = 'IN_PROGRESS' THEN 1 ELSE 0 END) AS in_progress,
         SUM(CASE WHEN status IN ('DONE', 'INSPECTED') THEN 1 ELSE 0 END) AS completed
       FROM tasks
       WHERE kind = 'HOUSEKEEPING'`
    );
    const maintRow = await queryOne(
      `SELECT
         SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END) AS open_cnt,
         SUM(CASE WHEN status = 'IN_PROGRESS' THEN 1 ELSE 0 END) AS in_progress,
         SUM(CASE WHEN status IN ('DONE', 'INSPECTED') AND created_at BETWEEN ? AND ? THEN 1 ELSE 0 END) AS resolved_today
       FROM tasks
       WHERE kind = 'MAINTENANCE'`,
      todayBounds
    );

    const [todayRev, monthRev, yearRev] = await Promise.all([
      computeRevenueRange(todayBounds),
      computeRevenueRange(monthBounds),
      computeRevenueRange(yearBounds),
    ]);
    const revenueToday = todayRev.roomRevenue;
    const roomRevenue = monthRev.roomRevenue;
    const revenueRanges = {
      today: todayRev,
      month: monthRev,
      year: yearRev,
    };

    const statMap = Object.fromEntries(stats);
    const totalRooms = Number(statMap["Total rooms"] || 0);
    const occupiedRooms = Number(statMap["Occupied rooms"] || 0);
    const expectedArrivals = Number(arrivalTodayAll?.total || 0);
    const expectedDepartures = Number(departureTodayAll?.total || 0);

    const kpis = {
      occupancyPct: totalRooms ? Math.round((occupiedRooms / totalRooms) * 100) : 0,
      activeBookings: Number(activeRow?.cnt || 0),
      availableRooms: Number(statMap["Available rooms"] || 0),
      totalRooms,
      occupiedRooms,
      expectedArrivals,
      confirmedArrivals: Number(arrivalTodayAll?.confirmed || 0),
      checkedInArrivals: Number(arrivalTodayAll?.checked_in || 0),
      expectedDepartures,
      checkedOutDepartures: Number(departureTodayAll?.checked_out || 0),
      revenueToday,
      revenueMonth: roomRevenue,
      housekeepingQueue: Number(queueRow?.cnt || 0),
    };

    const calendarSummary = {
      today,
      monthLabel,
      arrivalsCount: expectedArrivals,
      departuresCount: expectedDepartures,
      stayOvers: Number(stayOverRow?.cnt || 0),
    };
    const calendarEvents = await buildCalendarEvents(today, calendarSummary);

    const housekeepingStats = {
      toClean: Number(hkRow?.to_clean || 0),
      inProgress: Number(hkRow?.in_progress || 0),
      completed: Number(hkRow?.completed || 0),
    };

    const maintenanceStats = {
      open: Number(maintRow?.open_cnt || 0),
      inProgress: Number(maintRow?.in_progress || 0),
      resolvedToday: Number(maintRow?.resolved_today || 0),
    };

    const revenueOverview = monthRev;

    res.render("manage/dashboard", {
      title: "Admin dashboard",
      stats,
      moneyStats,
      charts,
      recent,
      recentReservations: recent,
      recentTransactions,
      kpis,
      lowStock,
      pendingPayments: Number(pendingRow?.cnt || 0),
      roomsGrid: roomsList,
      roomsList,
      todayArrivals,
      todayDepartures,
      taskSummary,
      calendarSummary,
      calendarEvents,
      housekeepingStats,
      maintenanceStats,
      revenueOverview,
      revenueRanges,
      todayIso: today,
    });
  } catch (err) {
    next(err);
  }
}

async function crudList(req, res, next) {
  try {
    const lookups = await loadCrudLookups();
    const specs = getCrudSpecs(lookups);
    const cfg = specs[req.params.slug];
    if (!cfg) return res.status(404).render("errors/404");

    const q = String(req.query.q || "").trim();
    let list;
    if (!database.isDatabaseAvailable) {
      const source = getDemoCrudList(req.params.slug);
      const needle = q.toLowerCase();
      list = needle
        ? source.filter((item) => JSON.stringify(item).toLowerCase().includes(needle))
        : source;
    } else {
      let sql = cfg.listQuery;
      const params = [];
      if (q) {
        sql += ` WHERE ${cfg.searchCol} LIKE ?`;
        params.push(`%${q}%`);
      }
      sql += ` ORDER BY ${cfg.orderBy} LIMIT 300`;
      list = await query(sql, params);
    }
    const rows = list.map((obj) => [obj.id, cfg.columns.map((c) => c.get(obj))]);

    return res.render("manage/list", {
      title: cfg.title,
      slug: req.params.slug,
      headings: cfg.columns.map((c) => c.heading),
      rows,
      q,
      editable: cfg.editable,
      deletable: cfg.deletable,
    });
  } catch (err) {
    return next(err);
  }
}

function crudUploadMiddleware(req, res, next) {
  const slug = req.params.slug;
  if (slug === "room-images" || slug === "gallery") {
    const subfolder = slug === "room-images" ? "rooms" : "gallery";
    const uploader = createImageUploader(subfolder).single("image");
    return uploader(req, res, (err) => {
      if (err) {
        req.flash("error", err.message || "Invalid image upload.");
        return res.redirect(req.originalUrl);
      }
      return verifyCsrfToken(req, res, next);
    });
  }
  return next();
}

async function crudEdit(req, res, next) {
  try {
    const lookups = await loadCrudLookups();
    const specs = getCrudSpecs(lookups);
    const cfg = specs[req.params.slug];
    if (!cfg) return res.status(404).render("errors/404");

    const pk = req.params.pk ? parsePositiveInt(req.params.pk) : null;
    if (req.params.pk && (!pk || !cfg.editable)) return res.status(404).render("errors/404");

    const usingDemo = !database.isDatabaseAvailable;
    const existing = pk
      ? usingDemo
        ? findDemoCrudItem(req.params.slug, pk)
        : await queryOne(`SELECT * FROM ${cfg.table} WHERE id = ?`, [pk])
      : null;
    if (pk && !existing) return res.status(404).render("errors/404");

    let values = {};
    if (existing) {
      values = { ...existing };
      if (!usingDemo && cfg.loadExtra) {
        Object.assign(values, await cfg.loadExtra(existing));
      }
    }

    let errors = {};
    if (req.method === "POST") {
      values = { ...req.body };
      const result = usingDemo
        ? saveDemoCrudItem(req.params.slug, { existing, body: req.body, file: req.file })
        : await cfg.validateAndSave({ body: req.body, file: req.file, existing });
      if (result.errors) {
        errors = result.errors;
      } else {
        if (!usingDemo) await audit(req, `Saved ${req.params.slug} #${result.id}`);
        req.flash("success", "Saved.");
        return res.redirect(`/panel/data/${req.params.slug}/`);
      }
    }

    const fields = normalizeFields(cfg.fields, values, errors);
    return res.render("shared/form", {
      title: `${pk ? "Edit" : "Add"}: ${cfg.title}`,
      button: "Save",
      fields,
      nonFieldErrors: [],
      passwordLink: false,
    });
  } catch (err) {
    if (err && (err.code === "ER_DUP_ENTRY" || err.code === "23505")) {
      req.flash("error", "A record with that unique value already exists.");
      return res.redirect(req.originalUrl);
    }
    return next(err);
  }
}

async function crudDelete(req, res, next) {
  try {
    const lookups = await loadCrudLookups();
    const specs = getCrudSpecs(lookups);
    const cfg = specs[req.params.slug];
    const pk = parsePositiveInt(req.params.pk);
    if (!cfg || !cfg.deletable || !pk) return res.status(404).render("errors/404");

    if (!database.isDatabaseAvailable) {
      if (!deleteDemoCrudItem(req.params.slug, pk)) return res.status(404).render("errors/404");
      req.flash("success", "Deleted.");
      return res.redirect(`/panel/data/${req.params.slug}/`);
    }

    const existing = await queryOne(`SELECT id FROM ${cfg.table} WHERE id = ?`, [pk]);
    if (!existing) return res.status(404).render("errors/404");

    try {
      await query(`DELETE FROM ${cfg.table} WHERE id = ?`, [pk]);
      await audit(req, `Deleted ${req.params.slug} #${pk}`);
      req.flash("success", "Deleted.");
    } catch (err) {
      if (err && (err.code === "ER_ROW_IS_REFERENCED_2" || err.errno === 1451 || err.code === "23503")) {
        req.flash("error", "This record has history and cannot be deleted. Mark it inactive instead.");
      } else {
        throw err;
      }
    }
    return res.redirect(`/panel/data/${req.params.slug}/`);
  } catch (err) {
    return next(err);
  }
}

function csvCell(val) {
  const s = val == null ? "" : String(val);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function bookingList(req, res, next) {
  try {
    const status = String(req.query.status || "").trim();
    const roomType = String(req.query.room_type || "").trim();
    const q = String(req.query.q || "").trim();
    const dateParam = String(req.query.date || "").trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : "";
    const fromParam = String(req.query.from || "").trim();
    const from = /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? fromParam : "";
    const toParam = String(req.query.to || "").trim();
    const to = /^\d{4}-\d{2}-\d{2}$/.test(toParam) ? toParam : "";
    const isCsv = String(req.query.export || "").trim().toLowerCase() === "csv";

    const conds = [];
    const params = [];
    if (status && BOOKING_STATUSES.includes(status)) {
      conds.push("b.status = ?");
      params.push(status);
    }
    if (roomType) {
      conds.push("rt.name = ?");
      params.push(roomType);
    }
    if (q) {
      conds.push("(b.reference LIKE ? OR u.full_name LIKE ? OR u.email LIKE ? OR r.number LIKE ?)");
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (date) {
      conds.push("(b.check_in = ? OR b.check_out = ? OR (b.check_in <= ? AND b.check_out > ? AND b.status = 'CHECKED_IN'))");
      params.push(date, date, date, date);
      if (!status) {
        conds.push("b.status <> 'CANCELLED'");
      }
    }
    if (from) {
      conds.push("b.check_in >= ?");
      params.push(from);
    }
    if (to) {
      conds.push("b.check_in <= ?");
      params.push(to);
    }
    const whereSql = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const limitSql = isCsv ? "" : "LIMIT 100";

    const [bookings, countRows, rtRows] = await Promise.all([
      query(
        `SELECT b.*, u.full_name AS customer_name, u.email AS customer_email, r.number AS room_number, rt.name AS room_type_name
         FROM bookings b
         JOIN users u ON b.customer_id = u.id
         JOIN rooms r ON b.room_id = r.id
         JOIN room_types rt ON r.room_type_id = rt.id
         ${whereSql}
         ORDER BY b.created_at DESC ${limitSql}`,
        params
      ),
      query("SELECT status, COUNT(*) AS cnt FROM bookings GROUP BY status"),
      query("SELECT name FROM room_types ORDER BY name"),
    ]);

    const counts = {
      total: 0,
      PENDING: 0,
      CONFIRMED: 0,
      CHECKED_IN: 0,
      CHECKED_OUT: 0,
      CANCELLED: 0,
    };
    for (const cr of countRows) {
      const cnt = Number(cr.cnt || 0);
      counts.total += cnt;
      if (Object.prototype.hasOwnProperty.call(counts, cr.status)) {
        counts[cr.status] = cnt;
      }
    }
    const roomTypes = rtRows.map((r) => r.name);

    const rows = [];
    for (const b of bookings) {
      rows.push({ booking: b, bill: await billingService.statement(b) });
    }

    if (isCsv) {
      const header = [
        "Reference",
        "Guest Name",
        "Email",
        "Room",
        "Room Type",
        "Check-in",
        "Check-out",
        "Guests",
        "Amount",
        "Status",
        "Payment Status",
      ];
      const lines = [header.map(csvCell).join(",")];
      for (const { booking: b, bill } of rows) {
        lines.push(
          [
            b.reference,
            b.customer_name,
            b.customer_email || "",
            b.room_number,
            b.room_type_name || "",
            toIsoDate(b.check_in),
            toIsoDate(b.check_out),
            b.guests,
            Number(bill?.payable ?? b.total ?? 0).toFixed(2),
            b.status,
            bill?.state || "",
          ]
            .map(csvCell)
            .join(",")
        );
      }
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="reservations.csv"');
      return res.send(lines.join("\r\n"));
    }

    res.render("manage/bookings", {
      title: "Reservations",
      rows,
      counts,
      roomTypes,
      statuses: BOOKING_STATUSES,
      status,
      roomType,
      q,
      date,
      from,
      to,
    });
  } catch (err) {
    next(err);
  }
}

async function bookingNew(req, res, next) {
  try {
    require('../services/authorizationService').assertCan(req.user, 'bookings.create', { department: 'RECEPTION' });
    const rooms = await query(
      `SELECT r.id, r.number, rt.name AS room_type_name
       FROM rooms r JOIN room_types rt ON r.room_type_id = rt.id
       WHERE r.is_active = 1 ORDER BY r.number`
    );
    let values = {
      email: "",
      full_name: "",
      mobile: "",
      check_in: rules.addDaysIso(rules.todayIso(), 1),
      check_out: rules.addDaysIso(rules.todayIso(), 2),
      guests: "2",
      room: "",
    };
    const errors = {};

    if (req.method === "POST") {
      values = {
        email: String(req.body.email || "").trim().toLowerCase(),
        full_name: String(req.body.full_name || "").trim(),
        mobile: String(req.body.mobile || "").trim(),
        check_in: String(req.body.check_in || "").trim(),
        check_out: String(req.body.check_out || "").trim(),
        guests: String(req.body.guests || "").trim(),
        room: String(req.body.room || "").trim(),
      };
      if (!isEmail(values.email)) errors.email = ["Enter a valid email address."];
      const roomId = parsePositiveInt(values.room);
      const guests = Number(values.guests);
      if (!roomId) errors.room = ["Select a room."];
      if (!Number.isInteger(guests) || guests < 1 || guests > 10) errors.guests = ["Guests must be 1 to 10."];
      if (!values.check_in) errors.check_in = ["Required."];
      if (!values.check_out) errors.check_out = ["Required."];

      let existingUser = null;
      let cleanedMobile = "";
      if (!errors.email) {
        existingUser = usingDemo
          ? DEMO_USERS.find((u) => u.email.toLowerCase() === values.email) || null
          : await queryOne("SELECT * FROM users WHERE LOWER(email) = ?", [values.email]);
        if (existingUser && existingUser.role !== "CUSTOMER") {
          errors.email = ["This email belongs to a staff or admin account."];
        } else if (!existingUser) {
          if (!values.full_name) errors.full_name = ["Required for a new customer."];
          try {
            cleanedMobile = cleanMobile(values.mobile);
          } catch (err) {
            errors.mobile = [err.message];
          }
        }
      }

      if (Object.keys(errors).length === 0) {
        try {
          let customer = existingUser;
          if (!customer) {
            const pwdHash = await hashPassword(crypto.randomBytes(18).toString("base64url"));
            if (usingDemo) {
              const nextId = DEMO_USERS.reduce((max, u) => Math.max(max, Number(u.id) || 0), 9000) + 1;
              customer = {
                id: nextId,
                email: values.email,
                password: pwdHash,
                full_name: values.full_name,
                mobile: cleanedMobile,
                role: "CUSTOMER",
                is_active: 1,
                avatar_url: "",
                animation_url: "",
                animation_preset: "aurora-gold",
              };
              DEMO_USERS.push(customer);
            } else {
              customer = await withTransaction(async (conn) => {
                const ins = await query(
                  "INSERT INTO users (email, password, full_name, mobile, role, is_active) VALUES (?, ?, ?, ?, 'CUSTOMER', 1)",
                  [values.email, pwdHash, values.full_name, cleanedMobile],
                  conn
                );
                await query("INSERT INTO customers (user_id) VALUES (?)", [ins.insertId], conn);
                return queryOne("SELECT * FROM users WHERE id = ?", [ins.insertId], conn);
              });
            }
          }
          const obj = await bookingService.createBooking({
            customer,
            roomId,
            checkIn: values.check_in,
            checkOut: values.check_out,
            guests,
            actor: req.user,
          });
          await audit(req, `Created booking ${obj.reference}`);
          return res.redirect(`/${req.user.role === 'ADMIN' ? 'panel' : 'staff'}/bookings/${obj.id}/`);
        } catch (err) {
          if (err instanceof bookingService.BookingError) {
            req.flash("error", err.message);
          } else {
            throw err;
          }
        }
      }
    }

    const fields = normalizeFields(
      [
        { name: "email", label: "Customer email", type: "email", required: true },
        { name: "full_name", label: "Name (new customers)", type: "text", maxLength: 120 },
        { name: "mobile", label: "Mobile (new customers)", type: "text", maxLength: 15 },
        { name: "check_in", label: "Check in", type: "date", required: true },
        { name: "check_out", label: "Check out", type: "date", required: true },
        { name: "guests", label: "Guests", type: "number", min: 1, max: 10, required: true },
        {
          name: "room",
          label: "Room",
          type: "select",
          required: true,
          options: rooms.map((r) => ({ value: String(r.id), label: `${r.number} – ${r.room_type_name}` })),
        },
      ],
      values,
      errors
    );

    return res.render("shared/form", {
      title: "New booking",
      button: "Create booking",
      fields,
      nonFieldErrors: [],
      passwordLink: false,
    });
  } catch (err) {
    return next(err);
  }
}

async function bookingDetail(req, res, next) {
  try {
    const pk = parsePositiveInt(req.params.pk);
    if (!pk) return res.status(404).render("errors/404");
    const b = await queryOne(
      `SELECT b.*, u.full_name AS customer_name, r.number AS room_number, r.room_type_id, rt.name AS room_type_name
       FROM bookings b
       JOIN users u ON b.customer_id = u.id
       JOIN rooms r ON b.room_id = r.id
       JOIN room_types rt ON r.room_type_id = rt.id
       WHERE b.id = ?`,
      [pk]
    );
    if (!b) return res.status(404).render("errors/404");

    const bill = await billingService.statement(b);
    const payments = await query("SELECT * FROM payments WHERE booking_id = ? ORDER BY created_at DESC", [b.id]);
    const refunds = await query("SELECT * FROM refunds WHERE booking_id = ? ORDER BY created_at DESC", [b.id]);
    const history = await query(
      `SELECT bh.*, u.full_name AS actor_name
       FROM booking_history bh LEFT JOIN users u ON bh.actor_id = u.id
       WHERE bh.booking_id = ? ORDER BY bh.created_at ASC, bh.id ASC`,
      [b.id]
    );
    const roomInventory = await bookingService.getRoomInventoryForBooking(b);
    const rooms = roomInventory.rooms;

    const modifyFields = normalizeFields(
      [
        { name: "check_in", label: "Check in", type: "date", required: true },
        { name: "check_out", label: "Check out", type: "date", required: true },
        { name: "guests", label: "Guests", type: "number", min: 1, max: 10, required: true },
        {
          name: "room",
          label: "Room",
          type: "select",
          required: true,
          options: rooms.map((r) => ({ value: String(r.id), label: `${r.number} – ${r.room_type_name}` })),
        },
      ],
      { check_in: b.check_in, check_out: b.check_out, guests: String(b.guests), room: String(b.room_id) }
    );

    const refundFields = normalizeFields([
      { name: "amount", label: "Amount", type: "number", step: "0.01", min: 1, required: true },
      { name: "method", label: "Method", type: "select", options: PAYMENT_METHODS, required: true },
      { name: "reason", label: "Reason", type: "text", required: true, maxLength: 200 },
      { name: "reference", label: "Reference", type: "text", maxLength: 60 },
    ]);

    if (req.get('X-Requested-With') === 'XMLHttpRequest') return res.render('partials/reservationDetails', {
      b, bill, payments, refunds, history, roomInventory, paymentKey: crypto.randomUUID(), today: rules.todayIso(),
    });
    return res.render("manage/booking_detail", {
      title: b.reference,
      b,
      bill,
      payFields: buildPaymentFields(),
      refundFields,
      modifyFields,
      payments,
      refunds,
      history,
      roomInventory,
      showBooking: false,
    });
  } catch (err) {
    return next(err);
  }
}

async function bookingAction(req, res, next) {
  try {
    const pk = parsePositiveInt(req.params.pk);
    if (!pk) return res.status(404).render("errors/404");
    const usingDemo = !database.isDatabaseAvailable;
    const obj = usingDemo
      ? DEMO_BOOKINGS.find((item) => item.id === pk) || null
      : await queryOne("SELECT * FROM bookings WHERE id = ?", [pk]);
    if (!obj) return res.status(404).render("errors/404");

    const action = req.params.action;
    try {
      if (action === "confirm") {
        const roomId = parsePositiveInt(req.body.room_id);
        const note = String(req.body.reason || "").trim();
        if (roomId || note) {
          await bookingService.confirmBooking(pk, req.user, null, {
            ...(roomId ? { roomId } : {}),
            ...(note ? { note } : {}),
          });
        } else {
          await bookingService.confirmBooking(pk, req.user);
        }
      } else if (action === "reject") {
        await bookingService.rejectBooking(pk, req.user, req.body.reason);
      } else if (action === "reassign") {
        const newRoomId = parsePositiveInt(req.body.room_id || req.body.new_room_id || req.body.room);
        await bookingService.reassignRoom(pk, newRoomId, req.user, req.body.reason);
      } else if (action === "cancel") {
        await bookingService.cancelBooking(pk, req.user, Boolean(req.body.waive));
      } else if (action === "checkin") {
        const checks = req.body.require_explicit === "1"
          ? {
              requireExplicit: true,
              identityVerified: req.body.identity_verified === "1" || req.body.identity_verified === "true" || req.body.identity_verified === "on",
              roomReady: req.body.room_ready === "1" || req.body.room_ready === "true" || req.body.room_ready === "on",
              occupancyVerified: req.body.occupancy_verified === "1" || req.body.occupancy_verified === "true" || req.body.occupancy_verified === "on",
            }
          : {};
        await bookingService.checkIn(pk, req.user, checks);
      } else if (action === "checkout") {
        await bookingService.checkOut(pk, req.user, Boolean(req.body.allow_due));
      } else if (action === "modify") {
        const roomId = parsePositiveInt(req.body.room);
        const checkIn = String(req.body.check_in || "").trim();
        const checkOut = String(req.body.check_out || "").trim();
        const guests = Number(req.body.guests);
        if (!roomId || !checkIn || !checkOut || !Number.isInteger(guests) || guests < 1 || guests > 10) {
          throw new bookingService.BookingError("Enter valid dates, guests and room.");
        }
        await bookingService.modifyBooking(pk, { roomId, checkIn, checkOut, guests, actor: req.user });
      } else if (action === "pay") {
        const amount = Number(req.body.amount);
        const method = String(req.body.method || "").trim();
        const reference = String(req.body.reference || "").trim();
        if (!Number.isFinite(amount) || amount < 1 || method !== "CASH" || isCardNumberLike(reference)) {
          throw new billingService.PaymentError("Enter a valid amount and reference.");
        }
        await billingService.recordPayment(pk, { amount, method, reference, verifiedBy: req.user, idempotencyKey: req.body.idempotency_key });
      } else if (action === "refund") {
        const amount = Number(req.body.amount);
        const method = String(req.body.method || "").trim();
        const reason = String(req.body.reason || "").trim();
        const reference = String(req.body.reference || "").trim();
        if (!Number.isFinite(amount) || amount < 1 || method !== "CASH" || !reason) {
          throw new billingService.PaymentError("Enter a valid amount and reason.");
        }
        await billingService.recordRefund(pk, { amount, method, reason, actor: req.user, reference });
      } else if (action === "issue") {
        await billingService.issueInvoice(obj);
      } else if (action === "modify") {
        const roomId = parsePositiveInt(req.body.room);
        const checkIn = String(req.body.check_in || "").trim();
        const checkOut = String(req.body.check_out || "").trim();
        const guests = Number(req.body.guests);
        if (!roomId || !checkIn || !checkOut || !Number.isInteger(guests) || guests < 1 || guests > 10) {
          throw new bookingService.BookingError("Enter valid dates, guests and room.");
        }
        if (usingDemo) {
          await modifyDemoBooking(obj, { roomId, checkIn, checkOut, guests, actor: req.user });
        } else {
          await bookingService.modifyBooking(pk, { roomId, checkIn, checkOut, guests, actor: req.user });
        }
      } else if (usingDemo) {
        if (!["confirm", "cancel", "checkin", "checkout"].includes(action)) {
          return res.status(404).render("errors/404");
        }
        applyDemoBookingAction(obj, action, req.user, { waive: Boolean(req.body.waive) });
      } else if (action === "confirm") {
        await bookingService.confirmBooking(pk, req.user);
      } else if (action === "cancel") {
        await bookingService.cancelBooking(pk, req.user, Boolean(req.body.waive));
      } else if (action === "checkin") {
        await bookingService.checkIn(pk, req.user);
      } else if (action === "checkout") {
        await bookingService.checkOut(pk, req.user, Boolean(req.body.allow_due));
      } else {
        return res.status(404).render("errors/404");
      }

      if (!usingDemo) await audit(req, `${action} on booking ${obj.reference}`);
      req.flash("success", "Done.");
    } catch (err) {
      if (err instanceof bookingService.BookingError || err instanceof billingService.PaymentError) {
        req.flash("error", err.message);
      } else {
        throw err;
      }
    }
    return res.redirect(`/panel/bookings/${pk}/`);
  } catch (err) {
    return next(err);
  }
}

async function invoice(req, res, next) {
  try {
    const pk = parsePositiveInt(req.params.pk);
    if (!pk) return res.status(404).render("errors/404");
    const obj = !database.isDatabaseAvailable
      ? DEMO_BOOKINGS.find((item) => item.id === pk) || null
      : await queryOne(
          `SELECT b.*, r.number AS room_number, rt.name AS room_type_name
           FROM bookings b JOIN rooms r ON b.room_id = r.id JOIN room_types rt ON r.room_type_id = rt.id
           WHERE b.id = ?`,
          [pk]
        );
    if (!obj) return res.status(404).render("errors/404");
    return sendInvoicePdf(res, obj);
  } catch (err) {
    return next(err);
  }
}

async function payments(req, res, next) {
  try {
    const status = String(req.query.status || "").trim();
    const usingDemo = !database.isDatabaseAvailable;
    let paymentList;
    let allBookings;
    let refunds = [];
    let invoices = [];

    if (usingDemo) {
      paymentList = DEMO_PAYMENTS.filter((p) => !status || p.status === status);
      allBookings = DEMO_BOOKINGS;
      refunds = DEMO_REFUNDS;
      invoices = DEMO_INVOICES;
    } else {
      const params = [];
      let sql = `
        SELECT p.*, b.reference AS booking_reference, b.id AS booking_id, u.full_name AS customer_name
        FROM payments p
        JOIN bookings b ON p.booking_id = b.id
        JOIN users u ON b.customer_id = u.id
      `;
      if (status && ["PENDING", "SUCCESS", "FAILED"].includes(status)) {
        sql += " WHERE p.status = ?";
        params.push(status);
      }
      sql += " ORDER BY p.created_at DESC LIMIT 200";
      paymentList = await query(sql, params);

      allBookings = await query(
        `SELECT b.*, u.full_name AS customer_name
         FROM bookings b JOIN users u ON b.customer_id = u.id
         ORDER BY b.created_at DESC`
      );
      refunds = await query(
        "SELECT rf.*, b.reference AS booking_reference FROM refunds rf JOIN bookings b ON rf.booking_id = b.id ORDER BY rf.created_at DESC LIMIT 100"
      );
      invoices = await query(
        "SELECT i.*, u.full_name AS customer_name FROM invoices i JOIN bookings b ON i.booking_id = b.id JOIN users u ON b.customer_id = u.id ORDER BY i.issued_at DESC LIMIT 100"
      );
    }

    const allBookings = await query(
      `SELECT b.*, u.full_name AS customer_name, r.number AS room_number
       FROM bookings b JOIN users u ON b.customer_id = u.id JOIN rooms r ON b.room_id = r.id
       ORDER BY b.created_at DESC`
    );
    const folios = await Promise.all(allBookings.map(async booking => ({booking,bill:await billingService.statement(booking)})));
    const openBills = folios.filter(({bill})=>bill.balance > 0 || bill.refund_due > 0);

    const operationsFinance = require('../services/operationsService');
    const eventRows = await query(`SELECT v.id,u.full_name FROM event_folios ef JOIN venue_reservations v ON v.id=ef.reservation_id JOIN users u ON u.id=v.customer_id ORDER BY v.id DESC`);
    const tableRows = await query(`SELECT o.id,u.full_name FROM restaurant_bills rb JOIN restaurant_orders o ON o.id=rb.order_id JOIN users u ON u.id=o.customer_id WHERE o.booking_id IS NULL ORDER BY o.id DESC`);
    const operationalFolios = [];
    for (const event of eventRows) {
      const bill=await operationsFinance.eventStatement(req.user,event.id);
      operationalFolios.push({reference:`EVENT-${event.id}`,guest:event.full_name,source:'Event',url:`/operations/banquet/${event.id}/folio/`,total:bill.total,paid:bill.collected-bill.refunded,balance:bill.balance,refund_due:bill.refund_due});
    }
    for (const order of tableRows) {
      const bill=await operationsFinance.tableOrderStatement(req.user,order.id);
      operationalFolios.push({reference:`DINING-${order.id}`,guest:order.full_name,source:'Restaurant',url:`/operations/restaurant/orders/${order.id}/bill/`,total:bill.total,paid:bill.collected-bill.refunded,balance:bill.balance,refund_due:bill.refund_due});
    }
    const refunds = await query(
      "SELECT rf.*, b.reference AS booking_reference FROM refunds rf JOIN bookings b ON rf.booking_id = b.id ORDER BY rf.created_at DESC LIMIT 100"
    );
    const invoices = await query(
      "SELECT i.*, u.full_name AS customer_name FROM invoices i JOIN bookings b ON i.booking_id = b.id JOIN users u ON b.customer_id = u.id ORDER BY i.issued_at DESC LIMIT 100"
    );

    const otherCash = await query(`SELECT e.id, e.amount, e.kind, e.created_at, e.note AS reference,
      v.id AS target_id, u.full_name AS customer_name, 'EVENT' AS source
      FROM event_cash_entries e JOIN venue_reservations v ON v.id=e.reservation_id JOIN users u ON u.id=v.customer_id
      UNION ALL SELECT e.id, e.amount, e.kind, e.created_at, e.note AS reference,
      o.id AS target_id, u.full_name AS customer_name, 'RESTAURANT' AS source
      FROM restaurant_cash_entries e JOIN restaurant_orders o ON o.id=e.order_id JOIN users u ON u.id=o.customer_id
      ORDER BY created_at DESC LIMIT 200`);
    const roomCash = paymentList.map(p=>({...p, source:'ROOM', receipt_url:`/finance/receipts/${p.id}/`, folio_url:`/panel/bookings/${p.booking_id}/`}));
    const cashTransactions = roomCash.concat(otherCash.map(p=>({...p, method:'CASH', status:'SUCCESS',
      booking_reference:p.source+'-'+p.target_id, amount:p.kind==='REFUND'?-Number(p.amount):Number(p.amount),
      receipt_url:p.source==='EVENT'?`/operations/event-receipts/${p.id}/`:`/operations/restaurant-receipts/${p.id}/`,
      folio_url:p.source==='EVENT'?`/operations/banquet/${p.target_id}/folio/`:`/operations/restaurant/orders/${p.target_id}/bill/`
    }))).filter(p=>!status||p.status===status).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    const operationalInvoiceRows=await query(`SELECT i.number,i.total,i.created_at AS issued_at,i.reservation_id AS target_id,u.full_name AS customer_name,'EVENT' AS source
      FROM event_invoices i JOIN venue_reservations v ON v.id=i.reservation_id JOIN users u ON u.id=v.customer_id
      UNION ALL SELECT rb.invoice_number AS number,rb.total,rb.created_at AS issued_at,rb.order_id AS target_id,u.full_name AS customer_name,'RESTAURANT' AS source
      FROM restaurant_bills rb JOIN restaurant_orders o ON o.id=rb.order_id JOIN users u ON u.id=o.customer_id WHERE rb.invoice_data <> ''`);
    const allInvoices=invoices.map(i=>({...i,pdf_url:`/panel/bookings/${i.booking_id}/invoice/`})).concat(operationalInvoiceRows.map(i=>({...i,pdf_url:i.source==='EVENT'?`/operations/banquet/${i.target_id}/invoice/`:`/operations/restaurant/orders/${i.target_id}/invoice/`}))).sort((a,b)=>new Date(b.issued_at)-new Date(a.issued_at));
    const allRefunds=refunds.concat(otherCash.filter(p=>p.kind==='REFUND').map(p=>({...p,booking_reference:p.source+'-'+p.target_id,reason:p.reference}))).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    const bounds = dashboardBounds(rules.todayIso(), rules.todayIso());
    const [collections, returned, invoiced, pending] = await Promise.all([
      queryOne("SELECT COALESCE(SUM(amount),0) AS amount FROM payments WHERE status = 'SUCCESS' AND method = 'CASH' AND COALESCE(verified_at,created_at) BETWEEN ? AND ?", bounds),
      queryOne("SELECT COALESCE(SUM(amount),0) AS amount FROM refunds WHERE created_at BETWEEN ? AND ?", bounds),
      queryOne("SELECT COALESCE(SUM(total),0) AS amount FROM invoices"),
      queryOne("SELECT COUNT(*) AS n FROM payments WHERE status = 'PENDING'")
    ]);
    const operationalCash = await queryOne(`SELECT COALESCE(SUM(CASE WHEN kind='COLLECT' THEN amount ELSE 0 END),0) AS collected,
      COALESCE(SUM(CASE WHEN kind='REFUND' THEN amount ELSE 0 END),0) AS refunded
      FROM (SELECT kind,amount,created_at FROM event_cash_entries UNION ALL SELECT kind,amount,created_at FROM restaurant_cash_entries) entries
      WHERE created_at BETWEEN ? AND ?`, bounds);
    const operationalInvoices = await queryOne(`SELECT
      (SELECT COALESCE(SUM(total),0) FROM event_invoices) +
      (SELECT COALESCE(SUM(total),0) FROM restaurant_bills WHERE invoice_data <> '') AS total`);
    collections.amount=Number(collections.amount)+Number(operationalCash.collected);
    returned.amount=Number(returned.amount)+Number(operationalCash.refunded);
    invoiced.amount=Number(invoiced.amount)+Number(operationalInvoices.total);
    res.render("manage/payments", {
      title: "Billing & Finance", folios, operationalFolios,
      financeStats: { cash: Number(collections.amount), net: Number(collections.amount)-Number(returned.amount), invoiced: Number(invoiced.amount), pending: Number(pending.n), outstanding: folios.reduce((s,x)=>s+x.bill.balance,0)+operationalFolios.reduce((s,x)=>s+x.balance,0), refunds: folios.reduce((s,x)=>s+x.bill.refund_due,0)+operationalFolios.reduce((s,x)=>s+x.refund_due,0) },
      payments: cashTransactions,
      status,
      openBills,
      refunds: allRefunds,
      invoices: allInvoices,
    });
  } catch (err) {
    next(err);
  }
}

async function customers(req, res, next) {
  try {
    const q = String(req.query.q || "").trim();
    const today = rules.todayIso();
    const params = [];
    let whereSql = "WHERE u.role = 'CUSTOMER'";
    if (q) {
      whereSql += " AND (u.full_name LIKE ? OR u.email LIKE ? OR u.mobile LIKE ?)";
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const [rawList, totalRow, inHouseRow, upcomingRow, verifiedRow] = await Promise.all([
      query(
        `SELECT u.*, c.id_type, c.id_last4, c.address, c.city, c.state, c.pin_code,
                COUNT(b.id) AS n
         FROM users u
         LEFT JOIN customers c ON c.user_id = u.id
         LEFT JOIN bookings b ON b.customer_id = u.id
         ${whereSql}
         GROUP BY u.id, c.id_type, c.id_last4, c.address, c.city, c.state, c.pin_code
         ORDER BY u.full_name LIMIT 200`,
        params
      ),
      queryOne("SELECT COUNT(*) AS cnt FROM users WHERE role = 'CUSTOMER'"),
      queryOne("SELECT COUNT(DISTINCT customer_id) AS cnt FROM bookings WHERE status = 'CHECKED_IN'"),
      queryOne(
        "SELECT COUNT(DISTINCT customer_id) AS cnt FROM bookings WHERE status IN ('PENDING', 'CONFIRMED') AND check_in >= ?",
        [today]
      ),
      queryOne(
        "SELECT COUNT(*) AS cnt FROM users u JOIN customers c ON c.user_id = u.id WHERE u.role = 'CUSTOMER' AND c.id_type <> '' AND c.id_last4 <> ''"
      ),
    ]);

    const userIds = rawList.map((u) => u.id);
    const bookingsByCustomer = new Map();
    if (userIds.length) {
      const placeholders = userIds.map(() => "?").join(",");
      const bookingRows = await query(
        `SELECT b.id, b.customer_id, b.reference, b.check_in, b.check_out, b.guests, b.total, b.status, b.created_at,
                r.number AS room_number, rt.name AS room_type
         FROM bookings b
         JOIN rooms r ON b.room_id = r.id
         JOIN room_types rt ON r.room_type_id = rt.id
         WHERE b.customer_id IN (${placeholders})
         ORDER BY b.created_at DESC`,
        userIds
      );
      for (const b of bookingRows) {
        if (!bookingsByCustomer.has(b.customer_id)) {
          bookingsByCustomer.set(b.customer_id, []);
        }
        bookingsByCustomer.get(b.customer_id).push(b);
      }
    }

    const list = rawList.map((u) => {
      const allBookings = bookingsByCustomer.get(u.id) || [];
      const activeBooking = allBookings.find((b) => b.status === "CHECKED_IN") || null;
      const upcomingBooking = allBookings.find(
        (b) => (b.status === "PENDING" || b.status === "CONFIRMED") && toIsoDate(b.check_in) >= today
      );
      const current_stay = activeBooking
        ? {
            room_number: activeBooking.room_number,
            room_type: activeBooking.room_type,
            check_in: toIsoDate(activeBooking.check_in),
            check_out: toIsoDate(activeBooking.check_out),
            status: activeBooking.status,
          }
        : null;
      const recent_bookings = allBookings.slice(0, 10).map((b) => ({
        id: b.id,
        reference: b.reference,
        room_number: b.room_number,
        room_type: b.room_type,
        check_in: toIsoDate(b.check_in),
        check_out: toIsoDate(b.check_out),
        guests: Number(b.guests || 1),
        total: Number(b.total || 0),
        status: b.status,
        created_at: toIsoDate(b.created_at),
      }));
      const guest_status = current_stay
        ? "IN_HOUSE"
        : upcomingBooking
          ? "UPCOMING"
          : allBookings.length
            ? "CHECKED_OUT"
            : "REGISTERED";

      return {
        ...u,
        id_type: u.id_type || "",
        id_last4: u.id_last4 || "",
        address: u.address || "",
        city: u.city || "",
        state: u.state || "",
        pin_code: u.pin_code || "",
        total_stays: Number(u.n || 0),
        verified: Boolean(u.id_type && u.id_last4),
        guest_status,
        current_stay,
        recent_bookings,
      };
    });

    const kpis = {
      totalGuests: Number(totalRow?.cnt || 0),
      inHouseGuests: Number(inHouseRow?.cnt || 0),
      upcomingArrivals: Number(upcomingRow?.cnt || 0),
      verifiedGuests: Number(verifiedRow?.cnt || 0),
    };

    res.render("manage/customers", {
      title: "Guests Management",
      customers: list,
      kpis,
      q,
    });
  } catch (err) {
    next(err);
  }
}

async function customerDetail(req, res, next) {
  try {
    const pk = parsePositiveInt(req.params.pk);
    if (!pk) return res.status(404).render("errors/404");
    const usingDemo = !database.isDatabaseAvailable;
    const c = usingDemo
      ? DEMO_USERS.find((u) => u.id === pk && u.role === "CUSTOMER") || null
      : await queryOne("SELECT * FROM users WHERE id = ? AND role = 'CUSTOMER'", [pk]);
    if (!c) return res.status(404).render("errors/404");

    if (req.method === "POST") {
      const nextActive = c.is_active ? 0 : 1;
      if (usingDemo) {
        c.is_active = nextActive;
      } else {
        await query("UPDATE users SET is_active = ? WHERE id = ?", [nextActive, c.id]);
        await audit(req, `Customer ${c.email} active=${Boolean(nextActive)}`);
      }
      return res.redirect(`/panel/customers/${pk}/`);
    }

    let profile = null;
    let bookings;
    let payList;
    let refList = [];
    let revs = [];
    let comps = [];

    if (usingDemo) {
      bookings = DEMO_BOOKINGS.filter((b) => b.customer_id === c.id);
      payList = DEMO_PAYMENTS.filter((p) => bookings.some((b) => b.id === p.booking_id));
    } else {
      profile = await queryOne("SELECT * FROM customers WHERE user_id = ?", [c.id]);
      bookings = await query(
        "SELECT b.*, r.number AS room_number FROM bookings b JOIN rooms r ON b.room_id = r.id WHERE b.customer_id = ? ORDER BY b.created_at DESC",
        [c.id]
      );
      payList = await query(
        "SELECT p.*, b.reference AS booking_reference FROM payments p JOIN bookings b ON p.booking_id = b.id WHERE b.customer_id = ? ORDER BY p.created_at DESC",
        [c.id]
      );
      refList = await query(
        "SELECT rf.*, b.reference AS booking_reference FROM refunds rf JOIN bookings b ON rf.booking_id = b.id WHERE b.customer_id = ? ORDER BY rf.created_at DESC",
        [c.id]
      );
      revs = await query(
        "SELECT r.* FROM reviews r JOIN bookings b ON r.booking_id = b.id WHERE b.customer_id = ? ORDER BY r.created_at DESC",
        [c.id]
      );
      comps = await query("SELECT * FROM complaints WHERE customer_id = ? ORDER BY created_at DESC", [c.id]);
    }

    return res.render("manage/customer", {
      title: c.full_name,
      c,
      profile,
      bookings,
      payments: payList,
      refunds: refList,
      reviews: revs,
      complaints: comps,
      showBooking: true,
    });
  } catch (err) {
    return next(err);
  }
}

async function staffList(req, res, next) {
  try {
    const { can, assertCan } = require("../services/authorizationService");
    assertCan(req.user, "staff.view", { department: req.user.staffProfile?.department });
    const hotelScope = req.user.role === "ADMIN" || (req.user.grants || []).some(g => g.code === "staff.view" && g.scope === "hotel");
    const rows = await query(
      `SELECT s.*, u.full_name, u.email, u.mobile, u.is_active, ed.employee_code, ed.employment_status,
         (SELECT full_name FROM users WHERE id = ed.reporting_to_id) AS manager_name,
         (SELECT MAX(a.clock_in) FROM attendance a WHERE a.user_id=s.user_id) AS last_clock_in,
         (SELECT MIN(sh.starts_at) FROM shifts sh WHERE sh.user_id=s.user_id AND sh.ends_at >= CURRENT_TIMESTAMP) AS next_shift,
         (SELECT COUNT(*) FROM attendance a WHERE a.user_id = s.user_id AND a.work_date = ? AND a.clock_out IS NULL) AS on_duty,
         (SELECT COUNT(*) FROM leave_requests l WHERE l.user_id = s.user_id AND l.status = 'APPROVED' AND l.starts_on <= ? AND l.ends_on >= ?) AS on_leave,
         (SELECT MIN(ro.name) FROM user_roles ur JOIN roles ro ON ur.role_id = ro.id WHERE ur.user_id = s.user_id) AS assigned_role
       FROM staff s JOIN users u ON s.user_id = u.id LEFT JOIN employee_details ed ON ed.user_id = u.id
       ${hotelScope ? "" : "WHERE s.department = ?"} ORDER BY u.full_name`, [rules.todayIso(), rules.todayIso(), rules.todayIso(), ...(hotelScope ? [] : [req.user.staffProfile.department])]
    );
    const staff = rows.map((s) => {
      let perms = s.permissions;
      if (typeof perms === "string") {
        try {
          perms = JSON.parse(perms);
        } catch {
          perms = [];
        }
      }
      return { ...s, permissions: Array.isArray(perms) ? perms : [] };
    });
    res.render("manage/staff", { title: "Employees & HR", staff });
  } catch (err) {
    next(err);
  }
}

async function staffEdit(req, res, next) {
  try {
    const pk = req.params.pk ? parsePositiveInt(req.params.pk) : null;
    if (req.params.pk && !pk) return res.status(404).render("errors/404");
    const usingDemo = !database.isDatabaseAvailable;
    let existing = null;
    if (pk) {
      if (usingDemo) {
        const u = DEMO_USERS.find((item) => item.id === pk && item.role === "STAFF");
        if (u) {
          existing = {
            id: u.id,
            user_id: u.id,
            full_name: u.full_name,
            email: u.email,
            mobile: u.mobile,
            is_active: u.is_active,
            department: u.staffProfile?.department || "RECEPTION",
            designation: u.staffProfile?.designation || "",
            salary: u.staffProfile?.salary ?? 28000,
            joined_on: u.staffProfile?.joined_on || "2025-04-01",
            permissions: u.staffProfile?.permissions || [],
          };
        }
      } else {
        existing = await queryOne(
          "SELECT s.*, u.full_name, u.email, u.mobile, u.is_active FROM staff s JOIN users u ON s.user_id = u.id WHERE s.id = ?",
          [pk]
        );
      }
    }
    if (pk && !existing) return res.status(404).render("errors/404");

    let values = existing
      ? {
          full_name: existing.full_name,
          email: existing.email,
          mobile: existing.mobile,
          is_active: Boolean(existing.is_active),
          department: existing.department,
          designation: existing.designation,
          salary: existing.salary,
          joined_on: existing.joined_on || "",
          permissions:
            typeof existing.permissions === "string"
              ? JSON.parse(existing.permissions || "[]")
              : existing.permissions || [],
        }
      : { is_active: true, salary: "0.00", permissions: [] };

    const errors = {};
    if (req.method === "POST") {
      const selectedPerms = [].concat(req.body.permissions || []).filter((p) => STAFF_PERMISSIONS.some((sp) => sp.code === p));
      values = {
        full_name: String(req.body.full_name || "").trim(),
        email: String(req.body.email || "").trim().toLowerCase(),
        mobile: String(req.body.mobile || "").trim(),
        password: String(req.body.password || ""),
        is_active: Boolean(req.body.is_active),
        department: String(req.body.department || ""),
        designation: String(req.body.designation || "").trim(),
        salary: String(req.body.salary || "0"),
        joined_on: String(req.body.joined_on || "").trim(),
        permissions: selectedPerms,
      };

      if (!values.full_name) errors.full_name = ["This field is required."];
      if (!isEmail(values.email)) {
        errors.email = ["Enter a valid email address."];
      } else {
        const clash = usingDemo
          ? DEMO_USERS.find((u) => u.email.toLowerCase() === values.email && (!existing || u.id !== existing.user_id))
          : existing
            ? await queryOne("SELECT id FROM users WHERE LOWER(email) = ? AND id <> ?", [values.email, existing.user_id])
            : await queryOne("SELECT id FROM users WHERE LOWER(email) = ?", [values.email]);
        if (clash) errors.email = ["Email already in use."];
      }
      let mobile = "";
      try {
        mobile = cleanMobile(values.mobile);
      } catch (err) {
        errors.mobile = [err.message];
      }
      if (!values.password && !existing) {
        errors.password = ["Set a password for the new account."];
      } else if (values.password) {
        const pwdErrs = validatePasswordStrength(values.password, { email: values.email, fullName: values.full_name });
        if (pwdErrs.length) errors.password = pwdErrs;
      }
      if (!DEPARTMENTS.includes(values.department)) errors.department = ["Select a department."];
      const salaryNum = Number(values.salary);
      if (!Number.isFinite(salaryNum) || salaryNum < 0) errors.salary = ["Enter a valid salary."];

      if (Object.keys(errors).length === 0) {
        const pwdHash = values.password ? await hashPassword(values.password) : null;
        if (usingDemo) {
          const target = existing ? DEMO_USERS.find((u) => u.id === existing.user_id) : null;
          if (target) {
            target.full_name = values.full_name;
            target.email = values.email;
            target.mobile = mobile;
            target.is_active = values.is_active ? 1 : 0;
            if (pwdHash) target.password = pwdHash;
            target.staffProfile = {
              department: values.department,
              designation: values.designation,
              salary: salaryNum,
              joined_on: values.joined_on || "2025-04-01",
              permissions: selectedPerms,
            };
          } else {
            const nextId = DEMO_USERS.reduce((max, u) => Math.max(max, Number(u.id) || 0), 9000) + 1;
            DEMO_USERS.push({
              id: nextId,
              email: values.email,
              password: pwdHash,
              full_name: values.full_name,
              mobile,
              role: "STAFF",
              is_active: values.is_active ? 1 : 0,
              avatar_url: "",
              animation_url: "",
              animation_preset: "aurora-gold",
              staffProfile: {
                department: values.department,
                designation: values.designation,
                salary: salaryNum,
                joined_on: values.joined_on || "2025-04-01",
                permissions: selectedPerms,
              },
            });
          }
          req.flash("success", "Staff account saved.");
          return res.redirect("/panel/staff/");
        }
        await withTransaction(async (conn) => {
          let userId;
          if (existing) {
            userId = existing.user_id;
            if (pwdHash) {
              await query(
                "UPDATE users SET full_name = ?, email = ?, mobile = ?, is_active = ?, password = ? WHERE id = ?",
                [values.full_name, values.email, mobile, values.is_active ? 1 : 0, pwdHash, userId],
                conn
              );
            } else {
              await query(
                "UPDATE users SET full_name = ?, email = ?, mobile = ?, is_active = ? WHERE id = ?",
                [values.full_name, values.email, mobile, values.is_active ? 1 : 0, userId],
                conn
              );
            }
            await query(
              "UPDATE staff SET department = ?, designation = ?, salary = ?, joined_on = ?, permissions = ? WHERE id = ?",
              [
                values.department,
                values.designation,
                salaryNum,
                values.joined_on || null,
                JSON.stringify(selectedPerms),
                existing.id,
              ],
              conn
            );
          } else {
            const ins = await query(
              "INSERT INTO users (email, password, full_name, mobile, role, is_active) VALUES (?, ?, ?, ?, 'STAFF', ?)",
              [values.email, pwdHash, values.full_name, mobile, values.is_active ? 1 : 0],
              conn
            );
            userId = ins.insertId;
            await query(
              "INSERT INTO staff (user_id, department, designation, salary, joined_on, permissions) VALUES (?, ?, ?, ?, ?, ?)",
              [
                userId,
                values.department,
                values.designation,
                salaryNum,
                values.joined_on || null,
                JSON.stringify(selectedPerms),
              ],
              conn
            );
          }
        });
        await audit(req, `Saved staff ${values.email} perms=${selectedPerms.join(",")}`);
        req.flash("success", "Staff account saved.");
        return res.redirect("/panel/staff/");
      }
    }

    const fields = normalizeFields(
      [
        { name: "full_name", label: "Full name", type: "text", required: true, maxLength: 120 },
        { name: "email", label: "Email", type: "email", required: true },
        { name: "mobile", label: "Mobile", type: "text", required: true, maxLength: 15 },
        {
          name: "password",
          label: "Password",
          type: "password",
          helpText: "Required for new staff. Leave blank to keep the current one.",
        },
        { name: "is_active", label: "Account active", type: "checkbox" },
        {
          name: "department",
          label: "Department",
          type: "select",
          required: true,
          options: DEPARTMENTS.map((d) => ({ value: d, label: d.charAt(0) + d.slice(1).toLowerCase() })),
        },
        { name: "designation", label: "Designation", type: "text", maxLength: 80 },
        { name: "salary", label: "Salary", type: "number", step: "0.01", min: 0, required: true },
        { name: "joined_on", label: "Joined on", type: "date" },
        {
          name: "permissions",
          label: "Permissions",
          type: "checkboxes",
          options: STAFF_PERMISSIONS.map((p) => ({ value: p.code, label: p.label })),
        },
      ],
      values,
      errors
    );

    return res.render("shared/form", {
      title: "Staff account",
      button: "Save",
      fields,
      nonFieldErrors: [],
      passwordLink: false,
    });
  } catch (err) {
    return next(err);
  }
}

async function feedback(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    if (req.method === "POST") {
      const reviewId = parsePositiveInt(req.body.review);
      if (!reviewId) return res.status(404).render("errors/404");
      const review = usingDemo
        ? DEMO_REVIEWS.find((r) => Number(r.id) === Number(reviewId)) || null
        : await queryOne("SELECT id FROM reviews WHERE id = ?", [reviewId]);
      if (!review) return res.status(404).render("errors/404");
      const responseText = String(req.body.response || "").slice(0, 2000);
      const isPublished = req.body.published ? 1 : 0;
      if (usingDemo) {
        review.response = responseText;
        review.is_published = isPublished;
      } else {
        await query("UPDATE reviews SET response = ?, is_published = ? WHERE id = ?", [responseText, isPublished, review.id]);
      }
      await audit(req, `Responded to review ${review.id}`);
      return res.redirect("/panel/feedback/");
    }

    let reviews;
    let avgRating = null;
    let totalReviews = 0;
    let spread = [0, 0, 0, 0, 0];
    let openComplaints = 0;

    if (usingDemo) {
      reviews = DEMO_REVIEWS;
      totalReviews = reviews.length;
      if (totalReviews > 0) {
        avgRating = reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / totalReviews;
      }
      spread = [1, 2, 3, 4, 5].map((star) => reviews.filter((r) => Number(r.rating) === star).length);
      openComplaints = DEMO_COMPLAINTS.filter((c) => c.status !== "RESOLVED").length;
    } else {
      reviews = await query(
        `SELECT r.*, u.full_name AS customer_name, rm.number AS room_number, rt.name AS room_type_name
         FROM reviews r
         JOIN bookings b ON r.booking_id = b.id
         JOIN users u ON b.customer_id = u.id
         JOIN rooms rm ON b.room_id = rm.id
         JOIN room_types rt ON rm.room_type_id = rt.id
         ORDER BY r.created_at DESC LIMIT 100`
      );
      const summaryRow = await queryOne("SELECT AVG(rating) AS avg, COUNT(*) AS n FROM reviews");
      const spreadRows = await query("SELECT rating, COUNT(*) AS cnt FROM reviews GROUP BY rating");
      const spreadMap = new Map(spreadRows.map((r) => [Number(r.rating), Number(r.cnt)]));
      spread = [1, 2, 3, 4, 5].map((i) => spreadMap.get(i) || 0);
      const openComp = await queryOne("SELECT COUNT(*) AS cnt FROM complaints WHERE status <> 'RESOLVED'");
      avgRating = summaryRow?.avg ? Number(summaryRow.avg) : null;
      totalReviews = Number(summaryRow?.n || 0);
      openComplaints = Number(openComp?.cnt || 0);
    }

    return res.render("manage/feedback", {
      title: "Reviews and satisfaction",
      reviews,
      summary: { avg: avgRating, n: totalReviews },
      chart: { labels: ["1★", "2★", "3★", "4★", "5★"], values: spread },
      openComplaints,
    });
  } catch (err) {
    return next(err);
  }
}

async function settingsView(req, res, next) {
  try {
    const site = await getSiteSettings();
    let values = { ...site };
    const errors = {};

    const specs = [
      { name: "hotel_name", label: "Hotel name", type: "text", required: true, maxLength: 80 },
      { name: "tagline", label: "Tagline", type: "text", required: true, maxLength: 150 },
      { name: "about", label: "About", type: "textarea", rows: 3, required: true },
      { name: "address", label: "Address", type: "text", required: true, maxLength: 200 },
      { name: "city", label: "City", type: "text", required: true, maxLength: 80 },
      { name: "state", label: "State", type: "text", required: true, maxLength: 80 },
      { name: "pin_code", label: "Pin code", type: "text", required: true, maxLength: 6 },
      { name: "phone", label: "Phone", type: "text", required: true, maxLength: 20 },
      { name: "email", label: "Email", type: "email", required: true },
      { name: "gstin", label: "GSTIN", type: "text", maxLength: 15 },
      { name: "latitude", label: "Latitude", type: "number", step: "0.000001", required: true },
      { name: "longitude", label: "Longitude", type: "number", step: "0.000001", required: true },
      { name: "upi_id", label: "Legacy payment setting", type: "hidden", maxLength: 60 },
      { name: "gst_threshold", label: "GST threshold", type: "number", step: "0.01", min: 0, required: true },
      { name: "gst_low", label: "GST low (%)", type: "number", step: "0.01", min: 0, required: true },
      { name: "gst_high", label: "GST high (%)", type: "number", step: "0.01", min: 0, required: true },
      { name: "service_gst", label: "Service GST (%)", type: "number", step: "0.01", min: 0, required: true },
      { name: "weekend_surcharge", label: "Weekend surcharge (%)", type: "number", step: "0.01", min: 0, required: true },
      { name: "free_cancel_hours", label: "Free cancel hours", type: "number", min: 0, required: true },
      { name: "cancel_fee_percent", label: "Cancel fee percent", type: "number", step: "0.01", min: 0, required: true },
      { name: "modify_hours", label: "Modify hours", type: "number", min: 0, required: true },
      { name: "login_max_attempts", label: "Login max attempts", type: "number", min: 3, required: true },
      { name: "lockout_minutes", label: "Lockout minutes", type: "number", min: 1, required: true },
    ];

    if (req.method === "POST") {
      values = { ...site, ...req.body, upi_id: site.upi_id || '' };
      if (!String(values.hotel_name || "").trim()) errors.hotel_name = ["Required."];
      if (Number(values.login_max_attempts) < 3) errors.login_max_attempts = ["Minimum is 3."];
      if (Number(values.lockout_minutes) < 1) errors.lockout_minutes = ["Minimum is 1."];
      for (const spec of specs) {
        const value = String(values[spec.name] ?? '').trim();
        if (spec.required && !value) errors[spec.name] = ['This field is required.'];
        if (spec.maxLength && value.length > spec.maxLength) errors[spec.name] = [`Use at most ${spec.maxLength} characters.`];
        if (spec.type === 'number' && (!Number.isFinite(Number(value)) || (spec.min !== undefined && Number(value) < spec.min))) errors[spec.name] = ['Enter a valid number within the allowed range.'];
      }
      if (!isEmail(String(values.email || '').trim())) errors.email = ['Enter a valid email address.'];
      if (!/^\d{6}$/.test(String(values.pin_code || '').trim())) errors.pin_code = ['Enter a six-digit pin code.'];
      if (Math.abs(Number(values.latitude)) > 90) errors.latitude = ['Latitude must be between -90 and 90.'];
      if (Math.abs(Number(values.longitude)) > 180) errors.longitude = ['Longitude must be between -180 and 180.'];
      for (const name of ['gst_low','gst_high','service_gst','weekend_surcharge','cancel_fee_percent']) {
        if (Number(values[name]) > 100) errors[name] = ['Use a percentage between 0 and 100.'];
      }
      for (const name of ['free_cancel_hours','modify_hours','login_max_attempts','lockout_minutes']) {
        if (!Number.isInteger(Number(values[name])) || Number(values[name]) > 32767) errors[name] = ['Enter a whole number up to 32767.'];
      }

      if (Object.keys(errors).length === 0) {
        if (!database.isDatabaseAvailable) {
          Object.assign(site, Object.fromEntries(specs.map((s) => [s.name, values[s.name] ?? ""])));
        } else {
          await query(
            `UPDATE site_settings SET
              hotel_name = ?, tagline = ?, about = ?, address = ?, city = ?, state = ?, pin_code = ?,
              phone = ?, email = ?, gstin = ?, latitude = ?, longitude = ?, upi_id = ?,
              gst_threshold = ?, gst_low = ?, gst_high = ?, service_gst = ?, weekend_surcharge = ?,
              free_cancel_hours = ?, cancel_fee_percent = ?, modify_hours = ?, login_max_attempts = ?, lockout_minutes = ?
             WHERE id = 1`,
            specs.map((s) => values[s.name] ?? "")
          );
          await audit(req, "Updated hotel settings");
        }
        req.flash("success", "Settings saved.");
        return res.redirect("/panel/settings/");
      }
    }

    return res.render("manage/settings", {
      title: "Settings",
      button: "Save settings",
      fields: normalizeFields(specs, values, errors),
      nonFieldErrors: [],
      passwordLink: true,
      policyPages: await query("SELECT slug, title, body FROM content_pages WHERE slug IN ('check-in','booking','cancellation')"),
      mailConfigured: Boolean(require('../config/env').email?.host || process.env.EMAIL_HOST),
    });
  } catch (err) {
    return next(err);
  }
}

async function activity(req, res, next) {
  try {
    const q = String(req.query.q || "").trim();
    if (!database.isDatabaseAvailable) {
      const ql = q.toLowerCase();
      const logs = DEMO_ACTIVITY_LOGS.filter(
        (al) =>
          !ql ||
          String(al.user_email || "").toLowerCase().includes(ql) ||
          String(al.action || "").toLowerCase().includes(ql)
      )
        .slice()
        .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
        .slice(0, 300);
      return res.render("manage/activity", { title: "Activity logs", logs, q });
    }
    const params = [];
    let sql = `SELECT al.*, u.email AS user_email, u.role AS user_role FROM activity_logs al LEFT JOIN users u ON al.user_id = u.id`;
    if (q) {
      sql += " WHERE (u.email LIKE ? OR al.action LIKE ?)";
      params.push(`%${q}%`, `%${q}%`);
    }
    sql += " ORDER BY al.created_at DESC LIMIT 300";
    const logs = await query(sql, params);
    res.render("manage/activity", { title: "Activity logs", logs, q });
  } catch (err) {
    next(err);
  }
}

async function reportView(req, res, next) {
  try {
    require("../services/authorizationService").assertCan(req.user, "reports.view", { department: "ACCOUNTS" });
    const today = rules.todayIso();
    const kind = String(req.query.kind || "daily");
    if (!reportService.TITLES[kind]) return res.status(404).render("errors/404");

    const kinds = Object.fromEntries(
      Object.entries(reportService.TITLES).filter(([k]) => req.user.role === "ADMIN" || k !== "staff")
    );
    if (!kinds[kind]) return res.status(404).render("errors/404");

    const parseDate = (val, fallback) => {
      try {
        return rules.formatIsoDate(val);
      } catch {
        return fallback;
      }
    };

    let start = parseDate(req.query.start, `${today.slice(0, 7)}-01`);
    let end = parseDate(req.query.end, today);
    if (start > end) [start, end] = [end, start];
    if (kind === 'occupancy' && end > rules.addDaysIso(start,366)) end=rules.addDaysIso(start,366);

    const { title, columns, rows } = await reportService.build(kind, start, end);
    const fmt = req.query.format;

    if (fmt === "pdf" || fmt === "xlsx" || fmt === "csv") {
      require("../services/authorizationService").assertCan(req.user, "reports.export", { department: "ACCOUNTS" });
      await audit(req, `Exported ${kind} report as ${fmt}`);
      if (fmt === "csv") {
        const cell = (value) => '"' + String(rules.safeCell(value ?? "")).replace(/"/g, '""') + '"';
        const csv = [columns, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
        return res.type("text/csv").attachment(`${kind}_${start}_${end}.csv`).send("\uFEFF" + csv);
      }
      if (fmt === "pdf") {
        const buffer = await pdfService.reportPdf(`${title} (${start} to ${end})`, columns, rows);
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="${kind}_${start}_${end}.pdf"`);
        return res.send(buffer);
      }
      const buffer = await reportService.toExcel(title, columns, rows);
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${kind}_${start}_${end}.xlsx"`);
      return res.send(Buffer.from(buffer));
    }

    return res.render("manage/reports", {
      title,
      columns,
      rows,
      kinds,
      kind,
      start,
      end,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  dashboard,
  crudList,
  crudUploadMiddleware,
  crudEdit,
  crudDelete,
  bookingList,
  bookingNew,
  bookingDetail,
  bookingAction,
  invoice,
  payments,
  customers,
  customerDetail,
  staffList,
  staffEdit,
  feedback,
  settingsView,
  activity,
  reportView,
};
