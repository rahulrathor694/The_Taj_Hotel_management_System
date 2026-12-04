const database = require("../config/database");
const { query, queryOne, withTransaction } = database;
const {
  COMPLAINT_STATUSES,
  SERVICE_ORDER_STATUSES,
  STAFF_ROOM_STATUSES,
  TASK_KINDS,
  TASK_PRIORITIES,
  TASK_STATUSES,
} = require("../config/constants");
const {
  DEMO_BOOKINGS,
  DEMO_COMPLAINTS,
  DEMO_PAYMENTS,
  DEMO_ROOMS,
  DEMO_SERVICE_ORDERS,
  DEMO_TASKS,
  DEMO_TICKETS,
  applyDemoBookingAction,
  getDemoRoomsWithTypes,
} = require("../config/demoData");
const { hasPerm } = require("../middleware/auth");
const { audit, notify } = require("../services/auditService");
const billingService = require("../services/billingService");
const bookingService = require("../services/bookingService");
const rules = require("../services/rulesService");
const { normalizeFields } = require("../utils/formHelpers");
const { isCardNumberLike, parsePositiveInt } = require("../utils/validators");
const { buildPaymentFields } = require("./customerController");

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

    await bookingService.refreshReservations();

    const tasks = await query(
      `SELECT t.*, r.number AS room_number
       FROM tasks t LEFT JOIN rooms r ON t.room_id = r.id
       WHERE t.assigned_to_id = ? AND t.status NOT IN ('DONE', 'INSPECTED')
       ORDER BY t.created_at DESC`,
      [req.user.id]
    );
    const profile = await queryOne("SELECT * FROM staff WHERE user_id = ?", [req.user.id]);
    const activeRow = await queryOne(
      "SELECT COUNT(*) AS cnt FROM bookings WHERE status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')"
    );

    const roomCounts = { AVAILABLE: 0, OCCUPIED: 0, RESERVED: 0, CLEANING: 0, MAINTENANCE: 0, UNAVAILABLE: 0 };
    let totalRooms = 0;
    if (usingDemo) {
      for (const r of DEMO_ROOMS) {
        roomCounts[r.status] = (roomCounts[r.status] || 0) + 1;
        totalRooms += 1;
      }
    } else {
      const roomRows = await query("SELECT status, COUNT(*) AS cnt FROM rooms WHERE is_active = 1 GROUP BY status");
      for (const r of roomRows) {
        roomCounts[r.status] = Number(r.cnt);
        totalRooms += Number(r.cnt);
      }
    }
    const queueRow = await queryOne(
      "SELECT COUNT(*) AS cnt FROM tasks WHERE status NOT IN ('DONE', 'INSPECTED')"
    );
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
    const roomsList = await query(
      `SELECT r.id, r.number, r.floor, r.status, rt.name AS room_type_name
       FROM rooms r
       JOIN room_types rt ON r.room_type_id = rt.id
       WHERE r.is_active = 1
       ORDER BY r.number
       LIMIT 18`
    );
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

    let arrivals = null;
    let departures = null;
    let recentReservations = [];
    let recentTransactions = [];

    if (hasPerm(req.user, "checkin_checkout") || hasPerm(req.user, "view_bookings")) {
      arrivals = await query(
        `SELECT b.*, u.full_name AS customer_name, r.number AS room_number
         FROM bookings b JOIN users u ON b.customer_id = u.id JOIN rooms r ON b.room_id = r.id
         WHERE b.check_in = ? AND b.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')
         ORDER BY b.created_at DESC`,
        [today]
      );
      departures = await query(
        `SELECT b.*, u.full_name AS customer_name, r.number AS room_number
         FROM bookings b JOIN users u ON b.customer_id = u.id JOIN rooms r ON b.room_id = r.id
         WHERE b.check_out = ? AND b.status IN ('CHECKED_IN', 'CHECKED_OUT')
         ORDER BY b.check_out ASC, b.created_at DESC`,
        [today]
      );
      recentReservations = await query(
        `SELECT b.*, u.full_name AS customer_name, r.number AS room_number, rt.name AS room_type_name
         FROM bookings b
         JOIN users u ON b.customer_id = u.id
         JOIN rooms r ON b.room_id = r.id
         JOIN room_types rt ON r.room_type_id = rt.id
         ORDER BY b.created_at DESC LIMIT 8`
      );
    }

    if (hasPerm(req.user, "manage_payments")) {
      recentTransactions = usingDemo
        ? DEMO_PAYMENTS.slice(0, 6)
        : await query(
            `SELECT p.*, u.full_name AS customer_name, b.reference AS booking_reference
             FROM payments p
             JOIN bookings b ON p.booking_id = b.id
             JOIN users u ON b.customer_id = u.id
             ORDER BY p.created_at DESC LIMIT 6`
          );
    }

    const occupiedRooms = roomCounts.OCCUPIED;
    const expectedArrivals = Number(arrivalTodayAll?.total || 0);
    const expectedDepartures = Number(departureTodayAll?.total || 0);

    const kpis = {
      occupancyPct: totalRooms ? Math.round((occupiedRooms / totalRooms) * 100) : 0,
      activeBookings: Number(activeRow?.cnt || 0),
      availableRooms: roomCounts.AVAILABLE,
      totalRooms,
      occupiedRooms,
      cleaningRooms: roomCounts.CLEANING,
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

    res.render("staff/dashboard", {
      title: "Staff dashboard",
      tasks,
      profile,
      arrivals,
      departures,
      recentReservations,
      recentTransactions,
      kpis,
      roomsList,
      roomsGrid: roomsList,
      calendarSummary,
      calendarEvents,
      housekeepingStats,
      maintenanceStats,
      revenueOverview,
      revenueRanges,
      todayIso: today,
      todayDisplay: new Date(`${today}T00:00:00+05:30`).toLocaleDateString("en-IN", {
        weekday: "short",
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      }),
    });
  } catch (err) {
    next(err);
  }
}

async function frontDesk(req, res, next) {
  try {
    await bookingService.refreshReservations();
    const today = rules.todayIso();

    const roomRows = await query("SELECT status, COUNT(*) AS cnt FROM rooms WHERE is_active = 1 GROUP BY status");
    const roomCounts = { AVAILABLE: 0, OCCUPIED: 0, RESERVED: 0, CLEANING: 0, MAINTENANCE: 0, UNAVAILABLE: 0 };
    let totalRooms = 0;
    for (const r of roomRows) {
      roomCounts[r.status] = Number(r.cnt || 0);
      totalRooms += Number(r.cnt || 0);
    }

    const bookingSelect = `
      SELECT b.*, u.full_name AS customer_name, u.full_name AS guest_name,
             u.mobile AS guest_mobile, u.email AS guest_email,
             r.number AS room_number, r.floor AS room_floor, r.status AS room_status,
             r.room_type_id, rt.name AS room_type_name
      FROM bookings b
      JOIN users u ON b.customer_id = u.id
      JOIN rooms r ON b.room_id = r.id
      JOIN room_types rt ON r.room_type_id = rt.id
    `;

    const [arrivals, departures, queueRows, allRooms] = await Promise.all([
      query(
        `${bookingSelect}
         WHERE b.check_in = ? AND b.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')
         ORDER BY CASE b.status WHEN 'CONFIRMED' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END, b.created_at DESC`,
        [today]
      ),
      query(
        `${bookingSelect}
         WHERE b.check_out = ? AND b.status IN ('CHECKED_IN', 'CHECKED_OUT')
         ORDER BY CASE b.status WHEN 'CHECKED_IN' THEN 0 ELSE 1 END, b.created_at DESC`,
        [today]
      ),
      query(
        `${bookingSelect}
         WHERE b.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')
         ORDER BY CASE b.status WHEN 'CONFIRMED' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END, b.check_in ASC, b.id DESC
         LIMIT 60`
      ),
      query(
        `SELECT r.id, r.number, r.floor, r.status, r.room_type_id,
                rt.name AS room_type_name, rt.price, rt.capacity
         FROM rooms r
         JOIN room_types rt ON r.room_type_id = rt.id
         WHERE r.is_active = 1 AND rt.is_active = 1
         ORDER BY rt.price ASC, r.number ASC`
      ),
    ]);

    const enrichBooking = async (b) => {
      b.nights = b.nights ?? rules.nightsBetween(b.check_in, b.check_out);
      b.bill = await billingService.statement(b);
      return b;
    };

    await Promise.all([
      ...arrivals.map(enrichBooking),
      ...departures.map(enrichBooking),
      ...queueRows.map(enrichBooking),
    ]);

    const eligibleRoomsByType = {};
    for (const r of allRooms) {
      if (r.status === "AVAILABLE") {
        const key = String(r.room_type_id);
        if (!eligibleRoomsByType[key]) eligibleRoomsByType[key] = [];
        eligibleRoomsByType[key].push(r);
      }
    }

    const inHouse = roomCounts.OCCUPIED;
    const kpis = {
      inHouse,
      occupancyPct: totalRooms ? Math.round((inHouse / totalRooms) * 100) : 0,
      totalRooms,
      arrivalsCount: arrivals.length,
      confirmedArrivals: arrivals.filter((a) => a.status === "CONFIRMED" || a.status === "CHECKED_IN").length,
      departuresCount: departures.length,
      availableRooms: roomCounts.AVAILABLE,
    };

    return res.render("staff/front_desk", {
      title: "Front Desk",
      kpis,
      arrivals,
      departures,
      queue: queueRows,
      eligibleRoomsByType,
      rooms: allRooms,
      todayIso: today,
    });
  } catch (err) {
    return next(err);
  }
}

async function guests(req, res, next) {
  try {
    const today = rules.todayIso();
    const q = String(req.query.q || "").trim();
    const conds = ["u.role = 'CUSTOMER'"];
    const params = [];
    if (q) {
      conds.push("(u.full_name LIKE ? OR u.email LIKE ? OR u.mobile LIKE ? OR COALESCE(c.city, '') LIKE ?)");
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }

    const [guestRows, statRows, bookingRows, kpiRow] = await Promise.all([
      query(
        `SELECT u.id, u.full_name, u.email, u.mobile, u.is_active, u.date_joined,
                c.address, c.city, c.state, c.pin_code, c.id_type, c.id_last4
         FROM users u
         LEFT JOIN customers c ON c.user_id = u.id
         WHERE ${conds.join(" AND ")}
         ORDER BY u.date_joined DESC, u.id DESC
         LIMIT 200`,
        params
      ),
      query(
        `SELECT b.customer_id,
                COUNT(*) AS total_bookings,
                SUM(CASE WHEN b.status <> 'CANCELLED' THEN 1 ELSE 0 END) AS stay_count,
                SUM(CASE WHEN b.status = 'CHECKED_IN' THEN 1 ELSE 0 END) AS in_house_count,
                SUM(CASE WHEN b.status IN ('PENDING', 'CONFIRMED') AND b.check_in >= ? THEN 1 ELSE 0 END) AS upcoming_count
         FROM bookings b
         GROUP BY b.customer_id`,
        [today]
      ),
      query(
        `SELECT b.id, b.reference, b.customer_id, b.check_in, b.check_out, b.status, b.total,
                r.number AS room_number, r.floor AS floor, rt.name AS room_type_name,
                (SELECT COALESCE(SUM(p.amount), 0) FROM payments p WHERE p.booking_id = b.id AND p.status = 'SUCCESS') AS paid
         FROM bookings b
         LEFT JOIN rooms r ON b.room_id = r.id
         LEFT JOIN room_types rt ON r.room_type_id = rt.id
         ORDER BY b.created_at DESC, b.id DESC`
      ),
      queryOne(
        `SELECT
           COUNT(*) AS total_guests,
           SUM(CASE WHEN COALESCE(c.id_type, '') <> '' AND COALESCE(c.id_last4, '') <> '' THEN 1 ELSE 0 END) AS verified_guests
         FROM users u
         LEFT JOIN customers c ON c.user_id = u.id
         WHERE u.role = 'CUSTOMER'`
      ),
    ]);

    const statsByCustomer = new Map();
    let inHouseGuests = 0;
    let upcomingArrivals = 0;
    for (const row of statRows) {
      statsByCustomer.set(String(row.customer_id), row);
      if (Number(row.in_house_count || 0) > 0) inHouseGuests += 1;
      if (Number(row.upcoming_count || 0) > 0) upcomingArrivals += 1;
    }

    const bookingsByCustomer = new Map();
    for (const b of bookingRows) {
      const key = String(b.customer_id);
      const list = bookingsByCustomer.get(key) || [];
      const paid = Number(b.paid || 0);
      const total = Number(b.total || 0);
      list.push({
        id: b.id,
        reference: b.reference,
        room_number: b.room_number || "",
        room_type: b.room_type_name || "",
        room_type_name: b.room_type_name || "",
        floor: b.floor != null ? b.floor : "",
        check_in: toIsoDate(b.check_in),
        check_out: toIsoDate(b.check_out),
        status: b.status,
        total,
        paid,
        balance: Math.max(0, Number((total - paid).toFixed(2))),
        nights: b.check_in && b.check_out ? rules.nightsBetween(toIsoDate(b.check_in), toIsoDate(b.check_out)) : 0,
      });
      bookingsByCustomer.set(key, list);
    }

    const guestList = guestRows.map((g) => {
      const stats = statsByCustomer.get(String(g.id));
      const allBookings = bookingsByCustomer.get(String(g.id)) || [];
      const inHouseBooking = allBookings.find((b) => b.status === "CHECKED_IN") || null;
      const upcomingBooking = allBookings.find((b) => ["PENDING", "CONFIRMED"].includes(b.status) && b.check_in >= today) || null;
      const currentStay = inHouseBooking || upcomingBooking || allBookings[0] || null;
      const isInHouse = Number(stats?.in_house_count || 0) > 0;
      const hasUpcoming = Number(stats?.upcoming_count || 0) > 0;
      const hasCheckedOut = allBookings.some((b) => b.status === "CHECKED_OUT");
      const guestStatus = isInHouse ? "IN_HOUSE" : (hasUpcoming ? "UPCOMING" : (hasCheckedOut ? "CHECKED_OUT" : "REGISTERED"));
      const isVerified = Boolean(g.id_type && g.id_last4);
      return {
        ...g,
        stayCount: Number(stats?.stay_count || 0),
        total_stays: Number(stats?.stay_count || 0),
        totalBookings: Number(stats?.total_bookings || 0),
        isInHouse,
        hasUpcoming,
        isVerified,
        verified: isVerified,
        guest_status: guestStatus,
        latestBooking: currentStay,
        current_stay: currentStay,
        recent_bookings: allBookings.slice(0, 10),
      };
    });

    const roomTypes = [...new Set(guestList.map((g) => g.current_stay?.room_type_name).filter(Boolean))].sort();
    const floors = [...new Set(guestList.map((g) => g.current_stay?.floor).filter((f) => f !== null && f !== undefined && f !== ""))]
      .sort((a, b) => Number(a) - Number(b) || String(a).localeCompare(String(b)));

    const kpis = {
      totalGuests: Number(kpiRow?.total_guests || 0),
      inHouseGuests,
      upcomingArrivals,
      verifiedGuests: Number(kpiRow?.verified_guests || 0),
    };

    return res.render("staff/guests", {
      title: "Guests",
      guests: guestList,
      kpis,
      q,
      roomTypes,
      floors,
    });
  } catch (err) {
    return next(err);
  }
}

async function bookingList(req, res, next) {
  try {
    const { can } = require("../services/authorizationService");
    if (!["bookings.view", "guests.checkin", "guests.checkout"].some((p) => can(req.user, p, { department: "RECEPTION" })) && !can(req.user, "payments.record", { department: "ACCOUNTS" }) && !can(req.user, "payments.view", { department: "ACCOUNTS" })) return res.status(403).render("errors/403");
    const q = String(req.query.q || "").trim();
    const dateParam = String(req.query.date || "").trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : "";
    const statusParam = String(req.query.status || "").trim().toUpperCase();
    const validStatuses = ["PENDING", "CONFIRMED", "CHECKED_IN", "CHECKED_OUT", "CANCELLED"];
    const status = validStatuses.includes(statusParam) ? statusParam : "";
    const roomType = parsePositiveInt(req.query.room_type) || "";
    const fromParam = String(req.query.from || "").trim();
    const from = /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? fromParam : "";
    const toParam = String(req.query.to || "").trim();
    const to = /^\d{4}-\d{2}-\d{2}$/.test(toParam) ? toParam : "";
    const isCsv = String(req.query.export || "").trim().toLowerCase() === "csv";

    const [countRows, roomTypes] = await Promise.all([
      query("SELECT status, COUNT(*) AS cnt FROM bookings GROUP BY status"),
      query("SELECT id, name FROM room_types WHERE is_active = 1 ORDER BY price ASC, name ASC"),
    ]);
    const counts = {
      total: 0,
      PENDING: 0,
      CONFIRMED: 0,
      CHECKED_IN: 0,
      CHECKED_OUT: 0,
      CANCELLED: 0,
    };
    for (const row of countRows) {
      const cnt = Number(row.cnt || 0);
      counts.total += cnt;
      if (Object.prototype.hasOwnProperty.call(counts, row.status)) {
        counts[row.status] = cnt;
      }
    }

    let sql = `
      SELECT b.*, u.full_name AS customer_name, u.mobile AS customer_mobile,
             r.number AS room_number, r.room_type_id, rt.name AS room_type_name
      FROM bookings b
      JOIN users u ON b.customer_id = u.id
      JOIN rooms r ON b.room_id = r.id
      JOIN room_types rt ON r.room_type_id = rt.id
    `;
    const conds = [];
    const params = [];
    if (q) {
      conds.push("(b.reference LIKE ? OR u.full_name LIKE ? OR LOWER(r.number) = LOWER(?))");
      params.push(`%${q}%`, `%${q}%`, q);
    }
    if (status) {
      conds.push("b.status = ?");
      params.push(status);
    }
    if (roomType) {
      conds.push("r.room_type_id = ?");
      params.push(roomType);
    }
    if (from) {
      conds.push("b.check_in >= ?");
      params.push(from);
    }
    if (to) {
      conds.push("b.check_out <= ?");
      params.push(to);
    }
    if (date) {
      conds.push("(b.check_in = ? OR b.check_out = ? OR (b.check_in <= ? AND b.check_out > ? AND b.status = 'CHECKED_IN'))");
      conds.push("b.status <> 'CANCELLED'");
      params.push(date, date, date, date);
    } else if (!q && !status && !roomType && !from && !to) {
      conds.push("b.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')");
    }
    if (conds.length) {
      sql += ` WHERE ${conds.join(" AND ")}`;
    }
    sql += ` ORDER BY b.check_in ASC LIMIT ${isCsv ? 2000 : 100}`;
    const bookings = await query(sql, params);

    if (isCsv) {
      const cell = (value) => '"' + String(rules.safeCell(value ?? "")).replace(/"/g, '""') + '"';
      const headers = ["Reference", "Guest", "Mobile", "Room", "Room Type", "Check-in", "Check-out", "Nights", "Guests", "Status", "Total"];
      const lines = [
        headers.map(cell).join(","),
        ...bookings.map((b) =>
          [
            b.reference,
            b.customer_name,
            b.customer_mobile || "",
            b.room_number,
            b.room_type_name || "",
            toIsoDate(b.check_in),
            toIsoDate(b.check_out),
            b.nights ?? rules.nightsBetween(b.check_in, b.check_out),
            b.guests,
            b.status,
            b.total ?? "",
          ]
            .map(cell)
            .join(",")
        ),
      ];
      return res.type("text/csv").attachment(`bookings_${rules.todayIso()}.csv`).send("\uFEFF" + lines.join("\r\n"));
    }

    res.render("staff/bookings", {
      title: "Bookings",
      bookings,
      q,
      date,
      status,
      roomType,
      from,
      to,
      counts,
      roomTypes,
    });
  } catch (err) {
    next(err);
  }
}

async function bookingDetail(req, res, next) {
  try {
    const { can } = require("../services/authorizationService");
    if (!["bookings.view", "guests.checkin", "guests.checkout"].some((p) => can(req.user, p, { department: "RECEPTION" })) && !can(req.user, "payments.record", { department: "ACCOUNTS" }) && !can(req.user, "payments.view", { department: "ACCOUNTS" })) return res.status(403).render("errors/403");
    const pk = parsePositiveInt(req.params.pk);
    if (!pk) return res.status(404).render("errors/404");
    const b = await queryOne(
      `SELECT b.*, u.full_name AS customer_name, u.mobile AS customer_mobile,
              r.number AS room_number, r.room_type_id, rt.name AS room_type_name
       FROM bookings b
       JOIN users u ON b.customer_id = u.id
       JOIN rooms r ON b.room_id = r.id
       JOIN room_types rt ON r.room_type_id = rt.id
       WHERE b.id = ?`,
      [pk]
    );
    if (!b) return res.status(404).render("errors/404");

    const financial = can(req.user, "payments.view", { department: "ACCOUNTS" }) || can(req.user, "payments.record", { department: "ACCOUNTS" }) || can(req.user, "guests.checkout", { department: "RECEPTION" });
    const bill = financial ? await billingService.statement(b) : null;
    const payments = financial ? await query("SELECT * FROM payments WHERE booking_id = ? ORDER BY created_at DESC", [b.id]) : [];
    const refunds = financial ? await query("SELECT * FROM refunds WHERE booking_id = ? ORDER BY created_at DESC", [b.id]) : [];
    const history = await query(
      `SELECT bh.*, u.full_name AS actor_name
       FROM booking_history bh LEFT JOIN users u ON bh.actor_id = u.id
       WHERE bh.booking_id = ? ORDER BY bh.created_at ASC, bh.id ASC`,
      [b.id]
    );
    const roomInventory = await bookingService.getRoomInventoryForBooking(b);
    if (req.get('X-Requested-With') === 'XMLHttpRequest') return res.render('partials/reservationDetails', {
      b, bill, payments, refunds, history, roomInventory, paymentKey: require('crypto').randomUUID(), today: rules.todayIso(),
    });
    res.render("staff/booking_detail", {
      title: b.reference,
      b,
      bill,
      payFields: buildPaymentFields(),
      payments,
      refunds,
      history,
      roomInventory,
      showBooking: false,
    });
  } catch (err) {
    next(err);
  }
}

async function bookingAction(req, res, next) {
  try {
    const pk = parsePositiveInt(req.params.pk);
    if (!pk) return res.status(404).render("errors/404");
    const action = req.params.action;
    const needed = {
      confirm: ["bookings.confirm"],
      reject: ["bookings.confirm", "bookings.cancel"],
      reassign: ["bookings.update"],
      checkin: ["guests.checkin"],
      checkout: ["guests.checkout"],
      cancel: ["bookings.cancel"],
      modify: ["bookings.update"],
      pay: ["payments.record"],
      refund: ["refunds.approve"],
      issue: ["payments.record", "guests.checkout"],
    };
    const perms = needed[action];
    if (!perms) {
      return res.status(404).render("errors/404");
    }
    if (!perms.some((p) => hasPerm(req.user, p))) {
      return res.status(403).render("errors/403");
    }
    const usingDemo = !database.isDatabaseAvailable;
    const obj = usingDemo
      ? DEMO_BOOKINGS.find((item) => item.id === pk) || null
      : await queryOne("SELECT * FROM bookings WHERE id = ?", [pk]);
    if (!obj) return res.status(404).render("errors/404");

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
      } else if (action === "cancel") {
        await bookingService.cancelBooking(pk, req.user, Boolean(req.body.waive));
      } else if (action === "modify") {
        const roomId = parsePositiveInt(req.body.room || req.body.room_id);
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
    return res.redirect(`/staff/bookings/${pk}/`);
  } catch (err) {
    return next(err);
  }
}

async function payments(req, res, next) {
  try {
    const list = !database.isDatabaseAvailable
      ? DEMO_PAYMENTS.filter((p) => p.status === "PENDING")
      : await query(
          `SELECT p.*, b.reference AS booking_reference, b.id AS booking_id, u.full_name AS customer_name
           FROM payments p
           JOIN bookings b ON p.booking_id = b.id
           JOIN users u ON b.customer_id = u.id
           WHERE p.status = 'PENDING' ORDER BY p.created_at DESC`
        );
    res.render("staff/payments", { title: "Payments awaiting verification", payments: list });
  } catch (err) {
    next(err);
  }
}

async function paymentVerify(req, res, next) {
  try {
    const pk = parsePositiveInt(req.params.pk);
    const result = req.params.result;
    if (!["approve", "reject"].includes(result)) return res.status(403).render("errors/403");
    if (!pk) return res.status(404).render("errors/404");
    const usingDemo = !database.isDatabaseAvailable;
    const existing = usingDemo
      ? DEMO_PAYMENTS.find((p) => p.id === pk) || null
      : await queryOne("SELECT id FROM payments WHERE id = ?", [pk]);
    if (!existing) return res.status(404).render("errors/404");

    try {
      await billingService.verifyPayment(pk, req.user, result === "approve");
      if (!usingDemo) await audit(req, `Payment ${pk} ${result}d`);
      req.flash("success", "Payment updated.");
    } catch (err) {
      if (err instanceof billingService.PaymentError || err instanceof bookingService.BookingError) {
        req.flash("error", err.message);
      } else {
        throw err;
      }
    }
    return res.redirect("/staff/payments/");
  } catch (err) {
    return next(err);
  }
}

async function rooms(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    if (!usingDemo) await bookingService.refreshReservations();
    let allowed = [];
    if (hasPerm(req.user, "update_room_status")) {
      allowed = [...STAFF_ROOM_STATUSES];
    } else {
      if (hasPerm(req.user, "housekeeping")) allowed.push("AVAILABLE", "CLEANING");
      if (hasPerm(req.user, "maintenance")) allowed.push("MAINTENANCE", "AVAILABLE");
      allowed = [...new Set(allowed)];
    }

    if (req.method === "POST") {
      const roomId = parsePositiveInt(req.body.room);
      if (!roomId) return res.status(404).render("errors/404");
      const room = usingDemo
        ? DEMO_ROOMS.find((r) => r.id === roomId)
        : await queryOne("SELECT * FROM rooms WHERE id = ?", [roomId]);
      if (!room) return res.status(404).render("errors/404");

      const status = String(req.body.status || "");
      const limited = !hasPerm(req.user, "update_room_status");
      const ownHolds = [
        ...(hasPerm(req.user, "housekeeping") ? ["CLEANING"] : []),
        ...(hasPerm(req.user, "maintenance") ? ["MAINTENANCE"] : []),
      ];
      if (!allowed.includes(status) || (limited && status === "AVAILABLE" && !ownHolds.includes(room.status))) {
        return res.status(403).render("errors/403");
      }
      try {
        if (usingDemo) {
          room.status = status;
        } else {
          await bookingService.setRoomStatus(room.id, status, req.user);
          await audit(req, `Room ${room.number} set to ${status}`);
        }
        req.flash("success", `Room ${room.number} updated.`);
      } catch (err) {
        if (err instanceof bookingService.BookingError) {
          req.flash("error", err.message);
        } else {
          throw err;
        }
      }
      return res.redirect("/staff/rooms/");
    }

    const fullRooms = require("../services/authorizationService").can(req.user, "rooms.view", { department: "RECEPTION" });
    allowed = require("../services/authorizationService").can(req.user, "rooms.update", { department: "RECEPTION" }) ? [...STAFF_ROOM_STATUSES] : [];
    const roomList = await query(
      `SELECT r.*, rt.name AS room_type_name, rt.capacity, rt.price,
              (SELECT image FROM room_images WHERE room_type_id = rt.id ORDER BY position, id LIMIT 1) AS room_cover
       FROM rooms r JOIN room_types rt ON r.room_type_id = rt.id
       WHERE r.is_active = 1 ${fullRooms ? "" : "AND r.id IN (SELECT room_id FROM tasks WHERE assigned_to_id = ?)"} ORDER BY r.number`, fullRooms ? [] : [req.user.id]
    );
    const myTaskRooms = await query(
      "SELECT DISTINCT room_id FROM tasks WHERE assigned_to_id = ? AND status NOT IN ('DONE', 'INSPECTED') AND room_id IS NOT NULL",
      [req.user.id]
    );
    const mine = new Set(myTaskRooms.map((t) => t.room_id));

    if (roomList.length && require('../services/authorizationService').can(req.user, 'guests.view', { department: 'RECEPTION' })) {
      const roomIds = roomList.map((r) => r.id);
      const placeholders = roomIds.map(() => "?").join(", ");

      const activeBookings = await query(
        `SELECT b.*, u.full_name AS guest_name, u.email AS guest_email, u.mobile AS guest_mobile
         FROM bookings b
         JOIN users u ON b.customer_id = u.id
         WHERE b.room_id IN (${placeholders}) AND b.status IN ('CHECKED_IN', 'CONFIRMED', 'PENDING')
         ORDER BY CASE b.status WHEN 'CHECKED_IN' THEN 0 WHEN 'CONFIRMED' THEN 1 ELSE 2 END, b.check_in ASC, b.id DESC`,
        roomIds
      );
      const activeByRoom = new Map();
      for (const b of activeBookings) {
        if (!activeByRoom.has(b.room_id)) {
          activeByRoom.set(b.room_id, b);
        }
      }

      const historyRows = await query(
        `SELECT b.*, u.full_name AS guest_name, u.email AS guest_email, u.mobile AS guest_mobile
         FROM bookings b
         JOIN users u ON b.customer_id = u.id
         WHERE b.room_id IN (${placeholders})
         ORDER BY b.check_in DESC, b.id DESC`,
        roomIds
      );
      const historyByRoom = new Map();
      for (const h of historyRows) {
        const list = historyByRoom.get(h.room_id) || [];
        if (list.length < 5) {
          list.push(h);
          historyByRoom.set(h.room_id, list);
        }
      }

      await Promise.all(
        roomList.map(async (room) => {
          const b = activeByRoom.get(room.id) || null;
          if (b) {
            const [bill, services] = await Promise.all([
              billingService.statement(b),
              query(
                `SELECT so.*, s.name AS service_name
                 FROM service_orders so
                 JOIN services s ON so.service_id = s.id
                 WHERE so.booking_id = ?
                 ORDER BY so.created_at DESC`,
                [b.id]
              ),
            ]);
            b.nights = b.nights ?? rules.nightsBetween(b.check_in, b.check_out);
            b.bill = bill;
            b.services = services;
          }
          room.activeBooking = b;
          room.upcoming = activeBookings.filter(item => String(item.room_id) === String(room.id) && item.status !== 'CHECKED_IN');
          room.history = historyByRoom.get(room.id) || [];
        })
      );
    }

    const roomCounts = {
      total: roomList.length,
      AVAILABLE: 0,
      OCCUPIED: 0,
      RESERVED: 0,
      CLEANING: 0,
      MAINTENANCE: 0,
    };
    for (const r of roomList) {
      if (Object.prototype.hasOwnProperty.call(roomCounts, r.status)) {
        roomCounts[r.status] += 1;
      }
    }
    const roomTypes = [...new Set(roomList.map((r) => r.room_type_name).filter(Boolean))].sort();
    const floors = [...new Set(roomList.map((r) => r.floor).filter((f) => f !== null && f !== undefined && f !== ""))]
      .sort((a, b) => Number(a) - Number(b) || String(a).localeCompare(String(b)));
    const taskRows = roomList.length ? await query(`SELECT t.id, t.room_id, t.kind, t.title, t.status, t.priority, t.created_at,
      u.full_name AS assigned_name, td.inspected_at FROM tasks t LEFT JOIN users u ON u.id=t.assigned_to_id
      LEFT JOIN task_details td ON td.task_id=t.id WHERE t.room_id IN (${roomList.map(() => '?').join(',')})
      ORDER BY t.created_at DESC`, roomList.map(r => r.id)) : [];
    for (const room of roomList) room.operationalTasks = taskRows.filter(t => String(t.room_id) === String(room.id));

    return res.render("staff/rooms", {
      title: "Rooms & Inventory",
      rooms: roomList,
      allowed,
      mine,
      roomCounts,
      counts: roomCounts,
      roomTypes,
      floors,
    });
  } catch (err) {
    return next(err);
  }
}

async function tasks(req, res, next) {
  try {
    const today = rules.todayIso();
    const isMyTasks = req.query.scope === 'mine' || req.path.startsWith('/my-tasks');
    let whereSql = "1=1";
    const params = [];
    if (req.user.role === "STAFF" || isMyTasks) {
      whereSql = "t.assigned_to_id = ?";
      params.push(req.user.id);
      const managed = [];
      if (require("../services/authorizationService").can(req.user, "housekeeping.assign", { department: "HOUSEKEEPING" })) managed.push("HOUSEKEEPING");
      if (require("../services/authorizationService").can(req.user, "maintenance.assign", { department: "MAINTENANCE" })) managed.push("MAINTENANCE");
      if (managed.length && !isMyTasks) {
        whereSql = `(t.assigned_to_id = ? OR t.kind IN (${managed.map(() => "?").join(",")}))`;
        params.push(...managed);
      }
    }

    if (req.method === "POST") {
      const taskId = parsePositiveInt(req.body.task);
      if (!taskId) return res.status(404).render("errors/404");
      const task = await queryOne(
        `SELECT t.*, r.status AS room_status FROM tasks t LEFT JOIN rooms r ON t.room_id = r.id WHERE (${whereSql}) AND t.id = ?`,
        [...params, taskId]
      );
      if (!task) return res.status(404).render("errors/404");

      const status = String(req.body.status || "");
      try {
        if (req.body.action === "assign") await require("../services/taskService").assignTask(task.id, parsePositiveInt(req.body.employee), req.user);
        else await require("../services/taskService").updateTask(task.id, status, req.user, req.body.resolution);
      } catch (err) {
        if (err.status && err.status < 500) req.flash("error", err.message);
        else throw err;
      }
      const kindRedirect = TASK_KINDS.includes(String(req.query.kind || "").trim().toUpperCase())
        ? `?kind=${encodeURIComponent(String(req.query.kind).trim().toUpperCase())}`
        : "";
      return res.redirect(`/staff/tasks/${kindRedirect}${kindRedirect ? '&' : '?'}scope=${isMyTasks ? 'mine' : 'management'}`);
    }

    const kindParam = String(req.query.kind || "").trim().toUpperCase();
    const kind = TASK_KINDS.includes(kindParam) ? kindParam : "";
    const q = String(req.query.q || "").trim();
    const floorParam = String(req.query.floor || "").trim();
    const floor = /^-?\d+$/.test(floorParam) ? floorParam : "";
    const statusParam = String(req.query.status || "").trim().toUpperCase();
    const statusFilter = TASK_STATUSES.includes(statusParam) ? statusParam : "";
    const priorityParam = String(req.query.priority || "").trim().toUpperCase();
    const priority = TASK_PRIORITIES.includes(priorityParam) ? priorityParam : "";

    const kpiConds = [`(${whereSql})`];
    const kpiParams = [...params];
    if (kind) {
      kpiConds.push("t.kind = ?");
      kpiParams.push(kind);
    }

    const listConds = [...kpiConds];
    const listParams = [...kpiParams];
    if (q) {
      listConds.push("(t.title LIKE ? OR t.details LIKE ? OR COALESCE(r.number, '') LIKE ? OR COALESCE(u.full_name, '') LIKE ?)");
      listParams.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (floor !== "") {
      listConds.push("r.floor = ?");
      listParams.push(Number(floor));
    }
    if (statusFilter) {
      listConds.push("t.status = ?");
      listParams.push(statusFilter);
    }
    if (priority) {
      listConds.push("t.priority = ?");
      listParams.push(priority);
    }
    const employee = parsePositiveInt(req.query.employee);
    if (employee && !isMyTasks) { listConds.push('t.assigned_to_id = ?'); listParams.push(employee); }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? req.query.date : '';
    if (date) { listConds.push('DATE(td.due_at) = ?'); listParams.push(date); }

    const [kpiTasks, list, floorRows, employees] = await Promise.all([
      query(
        `SELECT t.status, t.kind, t.created_at, td.due_at, td.inspected_at,
           (SELECT MAX(al.created_at) FROM activity_logs al WHERE al.action LIKE CONCAT('Task ', t.id, ': %DONE%')) AS completed_at
         FROM tasks t LEFT JOIN task_details td ON td.task_id = t.id
         WHERE ${kpiConds.join(" AND ")}`,
        kpiParams
      ),
      query(
        `SELECT t.*, r.number AS room_number, r.floor AS floor, r.floor AS room_floor, u.full_name AS assigned_name,
                td.due_at, td.checklist, td.resolution, td.inspected_by, td.inspected_at,
                (SELECT MAX(al.created_at) FROM activity_logs al WHERE al.action LIKE CONCAT('Task ', t.id, ': %DONE%')) AS completed_at
         FROM tasks t
         LEFT JOIN rooms r ON t.room_id = r.id
         LEFT JOIN users u ON t.assigned_to_id = u.id
         LEFT JOIN task_details td ON td.task_id = t.id
         WHERE ${listConds.join(" AND ")}
         ORDER BY t.created_at DESC LIMIT 100`,
        listParams
      ),
      query("SELECT DISTINCT floor FROM rooms WHERE is_active = 1 AND floor IS NOT NULL ORDER BY floor ASC"),
      hasPerm(req.user, "housekeeping.assign") || hasPerm(req.user, "maintenance.assign")
        ? query("SELECT u.id, u.full_name, s.department FROM users u JOIN staff s ON u.id = s.user_id WHERE u.is_active = 1 AND s.department IN ('HOUSEKEEPING', 'MAINTENANCE') ORDER BY u.full_name")
        : Promise.resolve([]),
    ]);

    const taskKpis = {
      assigned: kpiTasks.length,
      open: 0,
      housekeeping: 0,
      maintenance: 0,
      completed: 0,
      toClean: 0,
      inProgress: 0,
      completedToday: 0,
      dueToday: 0,
      overdue: 0,
    };
    for (const t of kpiTasks) {
      const dueDate = toIsoDate(t.due_at);
      if (t.kind === 'HOUSEKEEPING') taskKpis.housekeeping += 1;
      if (t.kind === 'MAINTENANCE') taskKpis.maintenance += 1;
      if (t.status !== 'DONE' && t.status !== 'INSPECTED') taskKpis.open += 1;
      if (t.status === "OPEN") taskKpis.toClean += 1;
      if (t.status === "IN_PROGRESS") taskKpis.inProgress += 1;
      if (t.status === "DONE" || t.status === "INSPECTED") {
        taskKpis.completed += 1;
        if (toIsoDate(t.completed_at || t.inspected_at) === today) taskKpis.completedToday += 1;
      } else {
        if (dueDate === today) taskKpis.dueToday += 1;
        else if (dueDate && dueDate < today) taskKpis.overdue += 1;
      }
    }
    const floors = floorRows.map((r) => r.floor);

    return res.render("staff/tasks", {
      isMyTasks,
      myTasks: isMyTasks,
      heading: isMyTasks ? 'My Tasks' : 'Housekeeping & Maintenance',
      kpis: taskKpis,
      todayIso: today,
      title: kind === "HOUSEKEEPING" ? "Housekeeping" : kind === "MAINTENANCE" ? "Maintenance" : "Tasks, housekeeping and maintenance",
      tasks: list,
      statuses: TASK_STATUSES,
      priorities: TASK_PRIORITIES,
      kinds: TASK_KINDS,
      employees,
      taskKpis,
      floors,
      filters: {
        kind,
        q,
        floor,
        status: statusFilter,
        priority,
        employee: employee || '',
        date,
        scope: isMyTasks ? 'mine' : 'management',
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function taskNew(req, res, next) {
  try {
    const { can, assertCan } = require('../services/authorizationService');
    const allowedKinds = TASK_KINDS.filter(kind => kind === 'GENERAL' ? req.user.role === 'ADMIN' : can(req.user, `${kind === 'MAINTENANCE' ? 'maintenance' : 'housekeeping'}.assign`, { department: kind }));
    if (!allowedKinds.length) return res.status(403).render('errors/403');
    const roomsList = await query("SELECT id, number FROM rooms ORDER BY number");
    let values = { kind: allowedKinds[0], title: "", details: "", room: "", priority: "NORMAL", due_at: '', checklist: '' };
    const errors = {};

    if (req.method === "POST") {
      values = {
        kind: String(req.body.kind || "").trim(),
        title: String(req.body.title || "").trim().slice(0, 150),
        details: String(req.body.details || "").trim(),
        room: String(req.body.room || "").trim(),
        priority: String(req.body.priority || "").trim(),
        due_at: String(req.body.due_at || '').trim(),
        checklist: String(req.body.checklist || '').trim().slice(0, 2000),
      };
      if (!TASK_KINDS.includes(values.kind)) errors.kind = ["Invalid task type."];
      if (!allowedKinds.includes(values.kind)) return res.status(403).render('errors/403');
      if (!values.title) errors.title = ["This field is required."];
      if (!TASK_PRIORITIES.includes(values.priority)) errors.priority = ["Invalid priority."];
      let roomId = null;
      if (values.room) {
        roomId = parsePositiveInt(values.room);
        if (!roomId) errors.room = ["Select a valid room."];
        else if (!await queryOne('SELECT id FROM rooms WHERE id = ? AND is_active = 1', [roomId])) errors.room = ['Choose an active room.'];
      }
      const dueAt = values.due_at ? new Date(`${values.due_at}+05:30`) : null;
      if (dueAt && Number.isNaN(dueAt.getTime())) errors.due_at = ['Enter a valid due date and time.'];

      if (Object.keys(errors).length === 0) {
        const resInsert = await withTransaction(async conn => {
          const room = roomId ? await queryOne('SELECT id, status FROM rooms WHERE id = ? FOR UPDATE', [roomId], conn) : null;
          const result = await query("INSERT INTO tasks (kind, title, details, room_id, priority, status) VALUES (?, ?, ?, ?, ?, 'OPEN')", [values.kind, values.title, values.details, roomId, values.priority], conn);
          await query("INSERT INTO task_details (task_id, due_at, checklist, resolution) VALUES (?, ?, ?, '')", [result.insertId, dueAt, values.checklist], conn);
          if (room && room.status !== 'OCCUPIED' && ['HOUSEKEEPING', 'MAINTENANCE'].includes(values.kind)) await query('UPDATE rooms SET status = ? WHERE id = ?', [values.kind === 'MAINTENANCE' ? 'MAINTENANCE' : 'CLEANING', room.id], conn);
          return result;
        });
        await audit(req, `Raised task ${resInsert.insertId}: ${values.title}`);
        req.flash("success", "Request logged.");
        return res.redirect("/staff/tasks/");
      }
    }

    const fields = normalizeFields(
      [
        {
          name: "kind",
          label: "Kind",
          type: "select",
          required: true,
          options: allowedKinds.map((k) => ({ value: k, label: rules.formatDisplayDate ? k : k })).map((x) => ({
            value: x.value,
            label: x.value.charAt(0) + x.value.slice(1).toLowerCase(),
          })),
        },
        { name: "title", label: "Title", type: "text", required: true, maxLength: 150 },
        { name: "details", label: "Details", type: "textarea", rows: 3 },
        { name: 'due_at', label: 'Due date and time (hotel local time)', type: 'datetime-local' },
        { name: 'checklist', label: 'Task checklist', type: 'textarea', rows: 3, maxLength: 2000 },
        {
          name: "room",
          label: "Room",
          type: "select",
          options: [
            { value: "", label: "---------" },
            ...roomsList.map((r) => ({
              value: String(r.id),
              label: r.room_type_name ? `Room ${r.number} · ${r.room_type_name}` : `Room ${r.number}`,
            })),
          ],
        },
        {
          name: "priority",
          label: "Priority",
          type: "select",
          required: true,
          options: TASK_PRIORITIES.map((p) => ({ value: p, label: p.charAt(0) + p.slice(1).toLowerCase() })),
        },
      ],
      values,
      errors
    );

    return res.render("shared/form", {
      title: "New maintenance or housekeeping request",
      button: "Submit",
      fields,
      nonFieldErrors: [],
      passwordLink: false,
    });
  } catch (err) {
    return next(err);
  }
}

async function complaints(req, res, next) {
  const support = require('../services/supportOperationsService');
  try {
    if (req.method === 'POST') {
      const kind = req.body.case_kind === 'TICKET' ? 'TICKET' : 'COMPLAINT';
      await support.updateCase(req.user, kind, req.body.record_id || req.body.complaint, req.body);
      req.flash('success','Support record updated.');
      return res.redirect('/staff/complaints/');
    }
    const filters = { q:String(req.query.q||'').trim().slice(0,120), status:String(req.query.status||''), department:String(req.query.department||''), priority:String(req.query.priority||'') };
    const [complaintData,ticketData,options] = await Promise.all([
      support.list(req.user,'COMPLAINT',filters),support.list(req.user,'TICKET',filters),support.options(req.user,'COMPLAINT')
    ]);
    const tickets=ticketData.records;
    const messages=tickets.length ? await query(`SELECT m.*,u.full_name AS sender_name FROM support_messages m JOIN users u ON u.id=m.sender_id WHERE m.ticket_id IN (${tickets.map(()=>'?').join(',')}) ORDER BY m.created_at,m.id`,tickets.map(t=>t.id)) : [];
    for(const ticket of tickets) ticket.messages=messages.filter(m=>String(m.ticket_id)===String(ticket.id));
    const stats = ['total','pending','assigned','inProgress','completed','high','escalated','overdue'].reduce((obj,key)=>{obj[key]=complaintData.metrics[key]+ticketData.metrics[key];return obj;},{});
    return res.render('staff/complaints',{title:'Complaints & Support',complaints:complaintData.records,tickets,filters,metrics:stats,...options});
  } catch(err) {
    if(req.method==='POST'&&err.status&&err.status<500){req.flash('error',err.message);return res.redirect('/staff/complaints/');}
    next(err);
  }
}

async function ticket(req, res, next) {
  const support=require('../services/supportOperationsService');
  try {
    const id=parsePositiveInt(req.params.pk);
    if(!id)return res.status(404).render('errors/404');
    const obj=await queryOne(`SELECT t.*,u.full_name AS customer_name,d.department,d.assigned_to_id FROM support_tickets t JOIN users u ON u.id=t.customer_id LEFT JOIN support_ticket_details d ON d.ticket_id=t.id WHERE t.id=?`,[id]);
    if(!obj)return res.status(404).render('errors/404');
    if(!support.hasAccess(req.user,'TICKET',{...obj,department:obj.department||'RECEPTION'}))return res.status(403).render('errors/403');
    if(req.method==='POST'){
      if(req.body.case_action)await support.updateCase(req.user,'TICKET',id,req.body);
      else await support.replyTicket(req.user,id,req.body);
      req.flash('success','Support ticket updated.');
      return res.redirect(`/staff/tickets/${id}/`);
    }
    const ticketMessages=await query('SELECT m.*,u.full_name AS sender_name FROM support_messages m JOIN users u ON u.id=m.sender_id WHERE m.ticket_id=? ORDER BY m.created_at,m.id',[id]);
    return res.render('shared/ticket',{title:'Support Ticket',ticket:obj,ticketMessages,staffView:true,canReopen:support.canManage(req.user,'TICKET',obj)});
  }catch(err){
    if(req.method==='POST'&&err.status&&err.status<500){req.flash('error',err.message);return res.redirect(`/staff/tickets/${req.params.pk}/`);}
    next(err);
  }
}

async function services(req, res, next) {
  const support=require('../services/supportOperationsService');
  try {
    if(req.method==='POST'){
      if(req.body.action==='create')await support.createService(req.user,req.body);
      else await support.updateCase(req.user,'SERVICE',req.body.record_id||req.body.order,req.body);
      req.flash('success','Service request saved.');
      return res.redirect('/staff/services/');
    }
    const filters={q:String(req.query.q||'').trim().slice(0,120),status:String(req.query.status||''),department:String(req.query.department||''),priority:String(req.query.priority||'')};
    const [data,options,catalog]=await Promise.all([support.list(req.user,'SERVICE',filters),support.options(req.user,'SERVICE'),query('SELECT id,name,price,is_active FROM services ORDER BY name')]);
    const canCreate=support.canManage(req.user,'SERVICE');
    const activeStays=canCreate?await query(`SELECT b.id,b.reference,u.full_name,r.number AS room_number FROM bookings b JOIN users u ON u.id=b.customer_id JOIN rooms r ON r.id=b.room_id WHERE b.status='CHECKED_IN' ORDER BY r.number`):[];
    return res.render('staff/services',{title:'Service Requests',orders:data.records,metrics:data.metrics,recordCount:data.total,...options,catalog,activeStays,canCreate,filters,requestKey:support.newKey(),statuses:SERVICE_ORDER_STATUSES});
  }catch(err){
    if(req.method==='POST'&&err.status&&err.status<500){req.flash('error',err.message);return res.redirect('/staff/services/');}
    next(err);
  }
}

module.exports = {
  dashboard,
  frontDesk,
  guests,
  bookingList,
  bookingDetail,
  bookingAction,
  payments,
  paymentVerify,
  rooms,
  tasks,
  taskNew,
  complaints,
  ticket,
  services,
};
