const { query } = require("../config/database");
const { hasPerm } = require("../middleware/auth");

const MODULE_LIMIT = 5;
const MAX_TOTAL_RESULTS = 30;

function hasAnyPerm(user, perms) {
  if (user.role === "ADMIN") return true;
  if (user.role !== "STAFF") return false;
  return perms.some((p) => hasPerm(user, p));
}

function parsePositiveId(q) {
  if (!/^\d+$/.test(q)) return null;
  const n = Number(q);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function formatDate(val) {
  if (!val) return "";
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

async function searchReservations(user, like, numericId) {
  const isCustomer = user.role === "CUSTOMER";
  if (!isCustomer && !hasAnyPerm(user, ["view_bookings", "bookings.view", "checkin_checkout"])) {
    return [];
  }

  const conditions = [
    "LOWER(b.reference) LIKE ?",
    "LOWER(b.status) LIKE ?",
    "LOWER(u.full_name) LIKE ?",
    "LOWER(u.email) LIKE ?",
    "LOWER(r.number) LIKE ?",
    "LOWER(rt.name) LIKE ?",
  ];
  const params = [like, like, like, like, like, like];
  if (numericId !== null) {
    conditions.push("b.id = ?");
    params.push(numericId);
  }

  let whereSql = `(${conditions.join(" OR ")})`;
  if (isCustomer) {
    whereSql = `b.customer_id = ? AND ${whereSql}`;
    params.unshift(user.id);
  }

  const rows = await query(
    `SELECT b.id, b.reference, b.status, b.check_in, b.check_out,
            u.full_name AS customer_name, r.number AS room_number, rt.name AS room_type_name
     FROM bookings b
     JOIN users u ON b.customer_id = u.id
     JOIN rooms r ON b.room_id = r.id
     JOIN room_types rt ON r.room_type_id = rt.id
     WHERE ${whereSql}
     ORDER BY b.created_at DESC, b.id DESC
     LIMIT ${MODULE_LIMIT}`,
    params
  );

  const prefix = user.role === "ADMIN" ? "/panel/bookings" : isCustomer ? "/account/bookings" : "/staff/bookings";
  return rows.map((row) => ({
    id: row.id,
    title: `${row.reference} — ${row.customer_name}`,
    subtitle: `Room ${row.room_number} (${row.room_type_name}) · ${formatDate(row.check_in)} to ${formatDate(row.check_out)}`,
    badge: row.status,
    url: `${prefix}/${row.id}/`,
  }));
}

async function searchGuests(user, like, q, numericId) {
  if (!hasAnyPerm(user, ["guests.view", "view_bookings"])) {
    return [];
  }

  const conditions = [
    "LOWER(u.full_name) LIKE ?",
    "LOWER(u.email) LIKE ?",
    "LOWER(u.mobile) LIKE ?",
    "LOWER(COALESCE(c.city, '')) LIKE ?",
  ];
  const params = [like, like, like, like];
  if (numericId !== null) {
    conditions.push("u.id = ?");
    params.push(numericId);
  }

  const rows = await query(
    `SELECT u.id, u.full_name, u.email, u.mobile, u.is_active, c.city
     FROM users u
     LEFT JOIN customers c ON c.user_id = u.id
     WHERE u.role = 'CUSTOMER' AND (${conditions.join(" OR ")})
     ORDER BY u.full_name ASC, u.id DESC
     LIMIT ${MODULE_LIMIT}`,
    params
  );

  const encodedQ = encodeURIComponent(q);
  return rows.map((row) => ({
    id: row.id,
    title: row.full_name,
    subtitle: [row.email, row.mobile, row.city].filter(Boolean).join(" · "),
    badge: row.is_active ? "ACTIVE" : "INACTIVE",
    url: user.role === "ADMIN" ? `/panel/customers/${row.id}/` : `/staff/guests/?q=${encodedQ}`,
  }));
}

async function searchRooms(user, like, q, numericId) {
  if (!hasAnyPerm(user, ["rooms.view", "update_room_status"])) {
    return [];
  }

  const conditions = [
    "LOWER(r.number) LIKE ?",
    "LOWER(r.status) LIKE ?",
    "LOWER(rt.name) LIKE ?",
  ];
  const params = [like, like, like];
  if (numericId !== null) {
    conditions.push("r.floor = ?");
    params.push(numericId);
  }

  const rows = await query(
    `SELECT r.id, r.number, r.floor, r.status, rt.name AS room_type_name, rt.price
     FROM rooms r
     JOIN room_types rt ON r.room_type_id = rt.id
     WHERE ${conditions.join(" OR ")}
     ORDER BY r.number ASC
     LIMIT ${MODULE_LIMIT}`,
    params
  );

  const encodedQ = encodeURIComponent(q);
  return rows.map((row) => ({
    id: row.id,
    title: `Room ${row.number} (${row.room_type_name})`,
    subtitle: `Floor ${row.floor}`,
    badge: row.status,
    url: `/staff/rooms/?q=${encodedQ}`,
  }));
}

async function searchEmployees(user, like, q, numericId) {
  if (!hasAnyPerm(user, ["staff.view"])) {
    return [];
  }

  const conditions = [
    "LOWER(u.full_name) LIKE ?",
    "LOWER(u.email) LIKE ?",
    "LOWER(COALESCE(ed.employee_code, '')) LIKE ?",
    "LOWER(COALESCE(s.department, '')) LIKE ?",
    "LOWER(COALESCE(s.designation, '')) LIKE ?",
  ];
  const params = [like, like, like, like, like];
  if (numericId !== null) {
    conditions.push("u.id = ?");
    params.push(numericId);
  }

  const rows = await query(
    `SELECT u.id, u.full_name, u.email, u.role, s.department, s.designation, ed.employee_code
     FROM users u
     LEFT JOIN staff s ON s.user_id = u.id
     LEFT JOIN employee_details ed ON ed.user_id = u.id
     WHERE u.role IN ('STAFF', 'ADMIN') AND (${conditions.join(" OR ")})
     ORDER BY u.full_name ASC, u.id DESC
     LIMIT ${MODULE_LIMIT}`,
    params
  );

  const encodedQ = encodeURIComponent(q);
  return rows.map((row) => ({
    id: row.id,
    title: row.employee_code ? `${row.full_name} (${row.employee_code})` : row.full_name,
    subtitle: [row.designation, row.department, row.email].filter(Boolean).join(" · "),
    badge: row.department || row.role,
    url: `/panel/staff/manage/?q=${encodedQ}`,
  }));
}

async function searchTasks(user, like, q, numericId) {
  if (user.role !== "ADMIN" && user.role !== "STAFF") {
    return [];
  }

  const canViewAllTasks = hasAnyPerm(user, ["housekeeping", "maintenance"]);
  const conditions = [
    "LOWER(t.title) LIKE ?",
    "LOWER(t.details) LIKE ?",
    "LOWER(t.kind) LIKE ?",
    "LOWER(t.status) LIKE ?",
    "LOWER(COALESCE(r.number, '')) LIKE ?",
  ];
  const params = [like, like, like, like, like];
  if (numericId !== null) {
    conditions.push("t.id = ?");
    params.push(numericId);
  }

  let whereSql = `(${conditions.join(" OR ")})`;
  if (!canViewAllTasks) {
    whereSql = `t.assigned_to_id = ? AND ${whereSql}`;
    params.unshift(user.id);
  }

  const rows = await query(
    `SELECT t.id, t.kind, t.title, t.priority, t.status, r.number AS room_number
     FROM tasks t
     LEFT JOIN rooms r ON t.room_id = r.id
     WHERE ${whereSql}
     ORDER BY t.created_at DESC, t.id DESC
     LIMIT ${MODULE_LIMIT}`,
    params
  );

  const encodedQ = encodeURIComponent(q);
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    subtitle: [row.kind, row.room_number ? `Room ${row.room_number}` : null, row.priority].filter(Boolean).join(" · "),
    badge: row.status,
    url: `/staff/tasks/?q=${encodedQ}`,
  }));
}

async function searchServiceRequests(user, like, numericId) {
  const isCustomer = user.role === "CUSTOMER";
  if (!isCustomer && !hasAnyPerm(user, ["service_requests", "services.view", "services.update", "services.manage"])) {
    return [];
  }

  const conditions = [
    "LOWER(sv.name) LIKE ?",
    "LOWER(so.note) LIKE ?",
    "LOWER(so.status) LIKE ?",
    "LOWER(b.reference) LIKE ?",
    "LOWER(r.number) LIKE ?",
    "LOWER(u.full_name) LIKE ?",
  ];
  const params = [like, like, like, like, like, like];
  if (numericId !== null) {
    conditions.push("so.id = ?");
    params.push(numericId);
  }

  let whereSql = `(${conditions.join(" OR ")})`;
  if (isCustomer) {
    whereSql = `b.customer_id = ? AND ${whereSql}`;
    params.unshift(user.id);
  }

  const rows = await query(
    `SELECT so.id, so.quantity, so.status, so.note, sv.name AS service_name,
            b.reference AS booking_reference, r.number AS room_number, u.full_name AS customer_name
     FROM service_orders so
     JOIN services sv ON so.service_id = sv.id
     JOIN bookings b ON so.booking_id = b.id
     JOIN rooms r ON b.room_id = r.id
     JOIN users u ON b.customer_id = u.id
     WHERE ${whereSql}
     ORDER BY so.created_at DESC, so.id DESC
     LIMIT ${MODULE_LIMIT}`,
    params
  );

  return rows.map((row) => ({
    id: row.id,
    title: `${row.service_name} × ${row.quantity}`,
    subtitle: `${row.booking_reference} · Room ${row.room_number} · ${row.customer_name}`,
    badge: row.status,
    url: isCustomer ? "/account/bookings/" : "/staff/services/",
  }));
}

async function searchComplaints(user, like, numericId) {
  const isCustomer = user.role === "CUSTOMER";
  if (!isCustomer && !hasAnyPerm(user, ["complaints", "support.manage"])) {
    return [];
  }

  const conditions = [
    "LOWER(c.subject) LIKE ?",
    "LOWER(c.details) LIKE ?",
    "LOWER(c.status) LIKE ?",
    "LOWER(u.full_name) LIKE ?",
  ];
  const params = [like, like, like, like];
  if (numericId !== null) {
    conditions.push("c.id = ?");
    params.push(numericId);
  }

  let whereSql = `(${conditions.join(" OR ")})`;
  if (isCustomer) {
    whereSql = `c.customer_id = ? AND ${whereSql}`;
    params.unshift(user.id);
  }

  const rows = await query(
    `SELECT c.id, c.subject, c.status, u.full_name AS customer_name
     FROM complaints c
     JOIN users u ON c.customer_id = u.id
     WHERE ${whereSql}
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT ${MODULE_LIMIT}`,
    params
  );

  return rows.map((row) => ({
    id: row.id,
    title: row.subject,
    subtitle: isCustomer ? `Complaint #${row.id}` : `${row.customer_name} · Complaint #${row.id}`,
    badge: row.status,
    url: isCustomer ? "/account/support/" : "/staff/complaints/",
  }));
}

async function searchPayments(user, like, numericId) {
  const isCustomer = user.role === "CUSTOMER";
  if (!isCustomer && !hasAnyPerm(user, ["manage_payments", "payments.view"])) {
    return [];
  }

  const conditions = [
    "LOWER(p.reference) LIKE ?",
    "LOWER(p.method) LIKE ?",
    "LOWER(p.status) LIKE ?",
    "LOWER(b.reference) LIKE ?",
    "LOWER(COALESCE(inv.number, '')) LIKE ?",
    "LOWER(u.full_name) LIKE ?",
  ];
  const params = [like, like, like, like, like, like];
  if (numericId !== null) {
    conditions.push("p.id = ?");
    params.push(numericId);
  }

  let whereSql = `(${conditions.join(" OR ")})`;
  if (isCustomer) {
    whereSql = `b.customer_id = ? AND ${whereSql}`;
    params.unshift(user.id);
  }

  const rows = await query(
    `SELECT p.id, p.amount, p.method, p.status, p.reference,
            b.reference AS booking_reference, u.full_name AS customer_name, inv.number AS invoice_number
     FROM payments p
     JOIN bookings b ON p.booking_id = b.id
     JOIN users u ON b.customer_id = u.id
     LEFT JOIN invoices inv ON inv.booking_id = b.id
     WHERE ${whereSql}
     ORDER BY p.created_at DESC, p.id DESC
     LIMIT ${MODULE_LIMIT}`,
    params
  );

  const url = user.role === "ADMIN" ? "/panel/payments/" : isCustomer ? "/account/bills/" : "/staff/payments/";
  return rows.map((row) => ({
    id: row.id,
    title: `${row.booking_reference} · ₹${row.amount} (${row.method})`,
    subtitle: [row.customer_name, row.invoice_number, row.reference].filter(Boolean).join(" · "),
    badge: row.status,
    url,
  }));
}

async function searchRestaurantOrders(user, like, numericId) {
  const isCustomer = user.role === "CUSTOMER";
  if (!isCustomer && !hasAnyPerm(user, ["restaurant.manage"])) {
    return [];
  }

  const conditions = [
    "LOWER(ro.status) LIKE ?",
    "LOWER(u.full_name) LIKE ?",
    "LOWER(COALESCE(rt.name, '')) LIKE ?",
    "LOWER(COALESCE(b.reference, '')) LIKE ?",
  ];
  const params = [like, like, like, like];
  if (numericId !== null) {
    conditions.push("ro.id = ?");
    params.push(numericId);
  }

  let whereSql = `(${conditions.join(" OR ")})`;
  if (isCustomer) {
    whereSql = `ro.customer_id = ? AND ${whereSql}`;
    params.unshift(user.id);
  }

  const rows = await query(
    `SELECT ro.id, ro.status, ro.total, u.full_name AS customer_name,
            rt.name AS table_name, b.reference AS booking_reference
     FROM restaurant_orders ro
     JOIN users u ON ro.customer_id = u.id
     LEFT JOIN restaurant_tables rt ON ro.table_id = rt.id
     LEFT JOIN bookings b ON ro.booking_id = b.id
     WHERE ${whereSql}
     ORDER BY ro.created_at DESC, ro.id DESC
     LIMIT ${MODULE_LIMIT}`,
    params
  );

  return rows.map((row) => ({
    id: row.id,
    title: `Order #${row.id} — ${row.customer_name}`,
    subtitle: [row.table_name, row.booking_reference, `₹${row.total}`].filter(Boolean).join(" · "),
    badge: row.status,
    url: "/operations/restaurant/",
  }));
}

async function searchBanquets(user, like, numericId) {
  const isCustomer = user.role === "CUSTOMER";
  if (!isCustomer && !hasAnyPerm(user, ["banquet.manage"])) {
    return [];
  }

  const conditions = [
    "LOWER(bh.name) LIKE ?",
    "LOWER(vr.status) LIKE ?",
    "LOWER(vr.requirements) LIKE ?",
    "LOWER(u.full_name) LIKE ?",
  ];
  const params = [like, like, like, like];
  if (numericId !== null) {
    conditions.push("vr.id = ?");
    params.push(numericId);
  }

  let whereSql = `vr.kind = 'BANQUET' AND (${conditions.join(" OR ")})`;
  if (isCustomer) {
    whereSql = `vr.customer_id = ? AND ${whereSql}`;
    params.unshift(user.id);
  }

  const rows = await query(
    `SELECT vr.id, vr.starts_at, vr.guests, vr.status, bh.name AS hall_name, u.full_name AS customer_name
     FROM venue_reservations vr
     JOIN banquet_halls bh ON vr.venue_id = bh.id
     JOIN users u ON vr.customer_id = u.id
     WHERE ${whereSql}
     ORDER BY vr.starts_at DESC, vr.id DESC
     LIMIT ${MODULE_LIMIT}`,
    params
  );

  return rows.map((row) => ({
    id: row.id,
    title: `${row.hall_name} — ${row.customer_name}`,
    subtitle: `${formatDate(row.starts_at)} · ${row.guests} guests`,
    badge: row.status,
    url: "/operations/banquet/",
  }));
}

async function search(req, res, next) {
  try {
    if (!req.user || !req.user.is_active) {
      return res.status(401).json({ ok: false, error: "Authentication required." });
    }

    const q = String(req.query.q || "").trim();
    if (q.length < 1) {
      return res.json({ ok: true, query: "", groups: [] });
    }

    const like = `%${q.toLowerCase()}%`;
    const numericId = parsePositiveId(q);

    const moduleDefs = [
      ["Reservations", () => searchReservations(req.user, like, numericId)],
      ["Guests", () => searchGuests(req.user, like, q, numericId)],
      ["Rooms & Inventory", () => searchRooms(req.user, like, q, numericId)],
      ["Employees & Staff", () => searchEmployees(req.user, like, q, numericId)],
      ["Tasks", () => searchTasks(req.user, like, q, numericId)],
      ["Service Requests", () => searchServiceRequests(req.user, like, numericId)],
      ["Complaints & Support", () => searchComplaints(req.user, like, numericId)],
      ["Invoices & Payments", () => searchPayments(req.user, like, numericId)],
      ["Restaurant Orders", () => searchRestaurantOrders(req.user, like, numericId)],
      ["Banquets & Events", () => searchBanquets(req.user, like, numericId)],
    ];

    const settled = await Promise.all(moduleDefs.map(([, fn]) => fn()));
    const groups = [];
    let total = 0;

    for (let i = 0; i < moduleDefs.length; i += 1) {
      if (total >= MAX_TOTAL_RESULTS) break;
      const items = settled[i];
      if (!items || items.length === 0) continue;
      const remaining = MAX_TOTAL_RESULTS - total;
      const sliced = items.slice(0, remaining);
      groups.push({ module: moduleDefs[i][0], items: sliced });
      total += sliced.length;
    }

    return res.json({ ok: true, query: q, groups });
  } catch (err) {
    return next(err);
  }
}

module.exports = { search };
