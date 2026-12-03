const ExcelJS = require("exceljs");
const database = require("../config/database");
const { query, queryOne } = database;
const { ROOM_STATUSES, displayLabel } = require("../config/constants");
const {
  DEMO_BOOKINGS,
  DEMO_EXPENSES,
  DEMO_EXPENSE_CATEGORIES,
  DEMO_PAYMENTS,
  DEMO_REFUNDS,
  DEMO_ROOMS,
  DEMO_STOCK,
  DEMO_TASKS,
  DEMO_USERS,
} = require("../config/demoData");
const rules = require("./rulesService");

const TITLES = {
  daily: "Daily revenue",
  weekly: "Weekly revenue",
  monthly: "Monthly revenue",
  yearly: "Yearly revenue",
  occupancy: "Room occupancy",
  bookings: "Bookings",
  customers: "Customers",
  staff: "Staff",
  payments: "Payments",
  cancellations: "Cancelled bookings",
  expenses: "Expenses",
  profit: "Profit and revenue summary",
};

function spanBounds(start, end) {
  return [`${start} 00:00:00`, `${end} 23:59:59.999999`];
}

async function revenueBetween(start, end) {
  if (!database.isDatabaseAvailable) {
    const paidPaise = DEMO_PAYMENTS.filter((p) => {
      if (p.status !== "SUCCESS") return false;
      const dt = String(p.verified_at || p.created_at || "").slice(0, 10);
      return dt >= start && dt <= end;
    }).reduce((sum, p) => sum + rules.toPaise(p.amount), 0);
    const refPaise = DEMO_REFUNDS.filter((r) => {
      const dt = String(r.created_at || "").slice(0, 10);
      return dt >= start && dt <= end;
    }).reduce((sum, r) => sum + rules.toPaise(r.amount), 0);
    return rules.fromPaise(paidPaise - refPaise);
  }
  const [fromDt, toDt] = spanBounds(start, end);
  const payRow = await queryOne(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE status = 'SUCCESS' AND verified_at BETWEEN ? AND ?",
    [fromDt, toDt]
  );
  const refRow = await queryOne(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE created_at BETWEEN ? AND ?",
    [fromDt, toDt]
  );
  return rules.fromPaise(rules.toPaise(payRow?.total) - rules.toPaise(refRow?.total));
}

function isoWeekKey(dateStr) {
  const dt = rules.parseIsoDate(dateStr);
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt - yearStart) / 86400000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function periodKey(dateStr, kind) {
  const iso = String(dateStr).slice(0, 10);
  if (kind === "daily") return iso;
  if (kind === "weekly") return isoWeekKey(iso);
  if (kind === "monthly") return iso.slice(0, 7);
  return iso.slice(0, 4);
}

async function revenueRows(kind, start, end) {
  let payments;
  let refunds;
  if (!database.isDatabaseAvailable) {
    payments = DEMO_PAYMENTS.filter((p) => {
      if (p.status !== "SUCCESS") return false;
      const dt = String(p.verified_at || p.created_at || "").slice(0, 10);
      return dt >= start && dt <= end;
    }).map((p) => ({ verified_at: p.verified_at || p.created_at, amount: p.amount }));
    refunds = DEMO_REFUNDS.filter((r) => {
      const dt = String(r.created_at || "").slice(0, 10);
      return dt >= start && dt <= end;
    });
  } else {
    const [fromDt, toDt] = spanBounds(start, end);
    payments = await query(
      "SELECT verified_at, amount FROM payments WHERE status = 'SUCCESS' AND verified_at BETWEEN ? AND ?",
      [fromDt, toDt]
    );
    refunds = await query("SELECT created_at, amount FROM refunds WHERE created_at BETWEEN ? AND ?", [fromDt, toDt]);
  }

  const buckets = new Map();
  const ensure = (k) => {
    if (!buckets.has(k)) buckets.set(k, [0, 0]);
    return buckets.get(k);
  };
  for (const p of payments) {
    ensure(periodKey(p.verified_at, kind))[0] += rules.toPaise(p.amount);
  }
  for (const r of refunds) {
    ensure(periodKey(r.created_at, kind))[1] += rules.toPaise(r.amount);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, [rec, ref]]) => [
      k,
      rules.moneyStr(rules.fromPaise(rec)),
      rules.moneyStr(rules.fromPaise(ref)),
      rules.moneyStr(rules.fromPaise(rec - ref)),
    ]);
}

async function occupancyRows(start, end) {
  let total;
  let stays;
  if (!database.isDatabaseAvailable) {
    total = DEMO_ROOMS.filter((r) => r.is_active !== 0).length;
    stays = DEMO_BOOKINGS.filter(
      (b) => ["CHECKED_IN", "CHECKED_OUT"].includes(b.status) && b.check_in <= end && b.check_out > start
    );
  } else {
    const totalRow = await queryOne("SELECT COUNT(*) AS cnt FROM rooms WHERE is_active = 1");
    total = Number(totalRow?.cnt || 0);
    stays = await query(
      "SELECT check_in, check_out FROM bookings WHERE status IN ('CHECKED_IN', 'CHECKED_OUT') AND check_in <= ? AND check_out > ?",
      [end, start]
    );
  }

  const rows = [];
  let cursor = start;
  while (cursor <= end) {
    const nextDay = rules.addDaysIso(cursor, 1);
    let sold = 0;
    for (const s of stays) {
      if (rules.overlaps(s.check_in, s.check_out, cursor, nextDay)) sold += 1;
    }
    const pct = total ? ((sold * 100) / total).toFixed(1) : "0.0";
    rows.push([rules.formatDisplayDate(cursor), sold, total, `${pct}%`]);
    cursor = nextDay;
  }
  return rows;
}

async function build(kind, start, end) {
  const title = TITLES[kind];
  const [fromDt, toDt] = spanBounds(start, end);

  if (["daily", "weekly", "monthly", "yearly"].includes(kind)) {
    return {
      title,
      columns: ["Period", "Received", "Refunded", "Net revenue"],
      rows: await revenueRows(kind, start, end),
    };
  }
  if (kind === "occupancy") {
    const maxEnd = rules.addDaysIso(start, 366);
    const boundedEnd = end < maxEnd ? end : maxEnd;
    return {
      title,
      columns: ["Date", "Rooms sold", "Total rooms", "Occupancy"],
      rows: await occupancyRows(start, boundedEnd),
    };
  }
  if (kind === "bookings" || kind === "cancellations") {
    const list = !database.isDatabaseAvailable
      ? DEMO_BOOKINGS.filter((b) => {
          if (kind === "cancellations") {
            const dt = String(b.cancelled_at || b.created_at || "").slice(0, 10);
            return b.status === "CANCELLED" && dt >= start && dt <= end;
          }
          const dt = String(b.created_at || "").slice(0, 10);
          return dt >= start && dt <= end;
        }).map((b) => ({ ...b, full_name: b.customer_name || b.guest_name }))
      : await query(
          kind === "cancellations"
            ? `SELECT b.*, u.full_name, r.number AS room_number
               FROM bookings b JOIN users u ON b.customer_id = u.id JOIN rooms r ON b.room_id = r.id
               WHERE b.status = 'CANCELLED' AND b.cancelled_at BETWEEN ? AND ? ORDER BY b.created_at DESC`
            : `SELECT b.*, u.full_name, r.number AS room_number
               FROM bookings b JOIN users u ON b.customer_id = u.id JOIN rooms r ON b.room_id = r.id
               WHERE b.created_at BETWEEN ? AND ? ORDER BY b.created_at DESC`,
          [fromDt, toDt]
        );
    return {
      title,
      columns: ["Reference", "Guest", "Room", "Check-in", "Check-out", "Status", "Total", "Cancel fee"],
      rows: list.map((b) => [
        b.reference,
        b.full_name,
        b.room_number,
        rules.formatDisplayDate(b.check_in),
        rules.formatDisplayDate(b.check_out),
        displayLabel(b.status),
        rules.moneyStr(b.total),
        rules.moneyStr(b.cancellation_fee || 0),
      ]),
    };
  }
  if (kind === "customers") {
    const list = !database.isDatabaseAvailable
      ? DEMO_USERS.filter((u) => u.role === "CUSTOMER").map((u) => ({
          ...u,
          date_joined: u.date_joined || "2026-12-01",
          booking_count: DEMO_BOOKINGS.filter((b) => b.customer_id === u.id).length,
        }))
      : await query(
          `SELECT u.*, COUNT(b.id) AS booking_count
           FROM users u LEFT JOIN bookings b ON b.customer_id = u.id
           WHERE u.role = 'CUSTOMER' AND u.date_joined BETWEEN ? AND ?
           GROUP BY u.id ORDER BY u.full_name`,
          [fromDt, toDt]
        );
    return {
      title,
      columns: ["Name", "Email", "Mobile", "Joined", "Bookings", "Active"],
      rows: list.map((u) => [
        u.full_name,
        u.email,
        u.mobile,
        rules.formatDisplayDate(u.date_joined),
        u.booking_count,
        u.is_active ? "Yes" : "No",
      ]),
    };
  }
  if (kind === "staff") {
    const list = !database.isDatabaseAvailable
      ? DEMO_USERS.filter((u) => u.role === "STAFF").map((u) => ({
          full_name: u.full_name,
          department: u.staffProfile?.department || "RECEPTION",
          designation: u.staffProfile?.designation || "Staff",
          is_active: u.is_active,
          tasks_done: DEMO_TASKS.filter((t) => Number(t.assigned_to_id) === Number(u.id) && t.status === "DONE").length,
        }))
      : await query(
          `SELECT s.*, u.full_name, u.is_active,
                  COUNT(CASE WHEN t.status = 'DONE' THEN 1 END) AS tasks_done
           FROM staff s
           JOIN users u ON s.user_id = u.id
           LEFT JOIN tasks t ON t.assigned_to_id = u.id
           GROUP BY s.id, u.id
           ORDER BY u.full_name`
        );
    return {
      title,
      columns: ["Name", "Department", "Designation", "Tasks done", "Active"],
      rows: list.map((s) => [
        s.full_name,
        displayLabel(s.department),
        s.designation,
        s.tasks_done,
        s.is_active ? "Yes" : "No",
      ]),
    };
  }
  if (kind === "payments") {
    const list = !database.isDatabaseAvailable
      ? DEMO_PAYMENTS.filter((p) => {
          const dt = String(p.created_at || p.verified_at || "").slice(0, 10);
          return dt >= start && dt <= end;
        }).map((p) => {
          const b = DEMO_BOOKINGS.find((x) => x.id === p.booking_id);
          return { ...p, booking_ref: p.booking_ref || b?.reference || `#${p.booking_id}` };
        })
      : await query(
          `SELECT p.*, b.reference AS booking_ref
           FROM payments p JOIN bookings b ON p.booking_id = b.id
           WHERE p.created_at BETWEEN ? AND ? ORDER BY p.created_at DESC`,
          [fromDt, toDt]
        );
    return {
      title,
      columns: ["Date", "Booking", "Method", "Reference", "Amount", "Status"],
      rows: list.map((p) => [
        rules.formatDisplayDateTime(p.created_at || p.verified_at),
        p.booking_ref,
        displayLabel(p.method),
        p.reference,
        rules.moneyStr(p.amount),
        displayLabel(p.status),
      ]),
    };
  }
  if (kind === "expenses") {
    const list = !database.isDatabaseAvailable
      ? DEMO_EXPENSES.filter((e) => {
          const dt = String(e.date || "").slice(0, 10);
          return dt >= start && dt <= end;
        }).map((e) => ({
          ...e,
          category_name:
            e.category_name || DEMO_EXPENSE_CATEGORIES.find((c) => c.id === Number(e.category_id))?.name || "General",
        }))
      : await query(
          `SELECT e.*, ec.name AS category_name
           FROM expenses e JOIN expense_categories ec ON e.category_id = ec.id
           WHERE e.date BETWEEN ? AND ? ORDER BY e.date DESC, e.id DESC`,
          [start, end]
        );
    return {
      title,
      columns: ["Date", "Category", "Description", "Amount"],
      rows: list.map((e) => [rules.formatDisplayDate(e.date), e.category_name, e.description, rules.moneyStr(e.amount)]),
    };
  }

  // profit
  const revenue = await revenueBetween(start, end);
  let expTotal = 0;
  let purTotal = 0;
  if (!database.isDatabaseAvailable) {
    expTotal = DEMO_EXPENSES.filter((e) => {
      const dt = String(e.date || "").slice(0, 10);
      return dt >= start && dt <= end;
    }).reduce((sum, e) => sum + Number(e.amount || 0), 0);
    purTotal = DEMO_STOCK.filter((s) => {
      const dt = String(s.date || "").slice(0, 10);
      return s.kind === "PURCHASE" && dt >= start && dt <= end;
    }).reduce((sum, s) => sum + Number(s.quantity || 0) * Number(s.unit_cost || 0), 0);
  } else {
    const expRow = await queryOne("SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE date BETWEEN ? AND ?", [
      start,
      end,
    ]);
    const purRow = await queryOne(
      "SELECT COALESCE(SUM(quantity * unit_cost), 0) AS total FROM stock_movements WHERE kind = 'PURCHASE' AND date BETWEEN ? AND ?",
      [start, end]
    );
    expTotal = expRow?.total || 0;
    purTotal = purRow?.total || 0;
  }
  const expenses = rules.money(expTotal);
  const purchases = rules.money(purTotal);
  const surplus = rules.fromPaise(rules.toPaise(revenue) - rules.toPaise(expenses) - rules.toPaise(purchases));
  return {
    title,
    columns: ["Measure", "Amount"],
    rows: [
      ["Net revenue received (includes GST collected)", rules.moneyStr(revenue)],
      ["Recorded expenses", rules.moneyStr(expenses)],
      ["Inventory purchases", rules.moneyStr(purchases)],
      ["Cash surplus / deficit", rules.moneyStr(surplus)],
    ],
  };
}

async function toExcel(title, columns, rows) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(String(title).slice(0, 31));
  sheet.addRow(columns);
  sheet.getRow(1).font = { bold: true };
  for (const row of rows) {
    sheet.addRow(row.map((v) => rules.safeCell(v)));
  }
  sheet.columns.forEach((col) => {
    col.width = 22;
  });
  return workbook.xlsx.writeBuffer();
}

async function dashboard() {
  const today = rules.todayIso();
  const monthStart = `${today.slice(0, 7)}-01`;
  const yearStart = `${today.slice(0, 4)}-01-01`;

  const usingDemo = !database.isDatabaseAvailable;
  let roomRows;
  if (usingDemo) {
    const map = new Map();
    for (const r of DEMO_ROOMS) {
      map.set(r.status, (map.get(r.status) || 0) + 1);
    }
    roomRows = Array.from(map.entries()).map(([status, cnt]) => ({ status, cnt }));
  } else {
    roomRows = await query("SELECT status, COUNT(*) AS cnt FROM rooms WHERE is_active = 1 GROUP BY status");
  }
  const counts = Object.fromEntries(ROOM_STATUSES.map((s) => [s, 0]));
  let totalRooms = 0;
  for (const r of roomRows) {
    counts[r.status] = Number(r.cnt);
    totalRooms += Number(r.cnt);
  }

  const custCnt = usingDemo
    ? { cnt: DEMO_USERS.filter((u) => u.role === "CUSTOMER").length }
    : await queryOne("SELECT COUNT(*) AS cnt FROM users WHERE role = 'CUSTOMER'");
  const staffCnt = usingDemo
    ? { cnt: DEMO_USERS.filter((u) => u.role === "STAFF").length }
    : await queryOne("SELECT COUNT(*) AS cnt FROM users WHERE role = 'STAFF'");
  const checkinsToday = usingDemo
    ? { cnt: DEMO_BOOKINGS.filter((b) => b.status !== "CANCELLED" && b.check_in === today).length }
    : await queryOne(
        "SELECT COUNT(*) AS cnt FROM bookings WHERE status <> 'CANCELLED' AND check_in = ?",
        [today]
      );
  const checkoutsToday = usingDemo
    ? { cnt: DEMO_BOOKINGS.filter((b) => b.status !== "CANCELLED" && b.check_out === today).length }
    : await queryOne(
        "SELECT COUNT(*) AS cnt FROM bookings WHERE status <> 'CANCELLED' AND check_out = ?",
        [today]
      );
  const bookingsToday = usingDemo
    ? { cnt: DEMO_BOOKINGS.filter((b) => String(b.created_at || "").slice(0, 10) === today).length }
    : await queryOne(
        "SELECT COUNT(*) AS cnt FROM bookings WHERE created_at BETWEEN ? AND ?",
        spanBounds(today, today)
      );
  const bookingsMonth = usingDemo
    ? { cnt: DEMO_BOOKINGS.filter((b) => String(b.created_at || "").slice(0, 10) >= monthStart).length }
    : await queryOne(
        "SELECT COUNT(*) AS cnt FROM bookings WHERE created_at BETWEEN ? AND ?",
        spanBounds(monthStart, today)
      );

  const stats = [
    ["Total rooms", totalRooms],
    ["Available rooms", counts.AVAILABLE],
    ["Occupied rooms", counts.OCCUPIED],
    ["Reserved rooms", counts.RESERVED],
    ["Unavailable rooms", counts.UNAVAILABLE + counts.MAINTENANCE + counts.CLEANING],
    ["Total customers", Number(custCnt?.cnt || 0)],
    ["Total staff", Number(staffCnt?.cnt || 0)],
    ["Today's check-ins", Number(checkinsToday?.cnt || 0)],
    ["Today's check-outs", Number(checkoutsToday?.cnt || 0)],
    ["Today's bookings", Number(bookingsToday?.cnt || 0)],
    ["Monthly bookings", Number(bookingsMonth?.cnt || 0)],
    ["Occupancy", `${totalRooms ? ((counts.OCCUPIED * 100) / totalRooms).toFixed(1) : "0.0"}%`],
  ];

  const moneyStats = [
    ["Revenue today", await revenueBetween(today, today)],
    ["Revenue this month", await revenueBetween(monthStart, today)],
    ["Revenue this year", await revenueBetween(yearStart, today)],
  ];

  const months = [];
  const baseDate = rules.parseIsoDate(monthStart);
  for (let i = 5; i >= 0; i -= 1) {
    const dt = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth() - i, 1));
    months.push(dt);
  }

  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const labels = [];
  const revenue = [];
  const volume = [];

  for (const mStart of months) {
    const mEnd = new Date(Date.UTC(mStart.getUTCFullYear(), mStart.getUTCMonth() + 1, 0));
    const sIso = mStart.toISOString().slice(0, 10);
    const eIso = mEnd.toISOString().slice(0, 10);
    labels.push(`${monthNames[mStart.getUTCMonth()]} ${mStart.getUTCFullYear()}`);
    revenue.push(await revenueBetween(sIso, eIso));
    const vol = usingDemo
      ? {
          cnt: DEMO_BOOKINGS.filter((b) => {
            const dt = String(b.created_at || "").slice(0, 10);
            return dt >= sIso && dt <= eIso;
          }).length,
        }
      : await queryOne("SELECT COUNT(*) AS cnt FROM bookings WHERE created_at BETWEEN ? AND ?", spanBounds(sIso, eIso));
    volume.push(Number(vol?.cnt || 0));
  }

  const charts = {
    months: labels,
    revenue,
    bookings: volume,
    roomLabels: ROOM_STATUSES.map((s) => displayLabel(s)),
    roomCounts: ROOM_STATUSES.map((s) => counts[s]),
  };

  return { stats, moneyStats, charts };
}

module.exports = {
  TITLES,
  revenueBetween,
  build,
  toExcel,
  dashboard,
};
