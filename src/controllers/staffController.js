const database = require("../config/database");
const { query, queryOne } = database;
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

async function dashboard(req, res, next) {
  try {
    const today = rules.todayIso();
    const usingDemo = !database.isDatabaseAvailable;
    if (!usingDemo) await bookingService.refreshReservations();

    const tasks = usingDemo
      ? DEMO_TASKS.filter((t) => t.status !== "DONE" && (t.assigned_to_id === req.user.id || (hasPerm(req.user, "housekeeping") && t.kind === "HOUSEKEEPING") || (hasPerm(req.user, "maintenance") && t.kind === "MAINTENANCE")))
      : await query(
          `SELECT t.*, r.number AS room_number
           FROM tasks t LEFT JOIN rooms r ON t.room_id = r.id
           WHERE t.assigned_to_id = ? AND t.status <> 'DONE'
           ORDER BY t.created_at DESC`,
          [req.user.id]
        );
    const profile = usingDemo
      ? req.user.staffProfile || null
      : await queryOne("SELECT * FROM staff WHERE user_id = ?", [req.user.id]);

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

    const activeRow = usingDemo
      ? { cnt: DEMO_BOOKINGS.filter((b) => ["PENDING", "CONFIRMED", "CHECKED_IN"].includes(b.status)).length }
      : await queryOne("SELECT COUNT(*) AS cnt FROM bookings WHERE status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')");
    const queueRow = usingDemo
      ? { cnt: DEMO_TASKS.filter((t) => t.status !== "DONE").length }
      : await queryOne("SELECT COUNT(*) AS cnt FROM tasks WHERE status <> 'DONE'");
    const arrivalTodayAll = usingDemo
      ? (() => {
          const list = DEMO_BOOKINGS.filter((b) => b.check_in === today && b.status !== "CANCELLED");
          return { total: list.length, checked_in: list.filter((b) => b.status === "CHECKED_IN").length };
        })()
      : await queryOne(
          "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'CHECKED_IN' THEN 1 ELSE 0 END) AS checked_in FROM bookings WHERE check_in = ? AND status <> 'CANCELLED'",
          [today]
        );

    let arrivals = null;
    let departures = null;
    let recentReservations = [];
    let recentTransactions = [];

    if (hasPerm(req.user, "checkin_checkout") || hasPerm(req.user, "view_bookings")) {
      if (usingDemo) {
        arrivals = DEMO_BOOKINGS.filter((b) => ["PENDING", "CONFIRMED"].includes(b.status) && b.check_in === today);
        departures = DEMO_BOOKINGS.filter((b) => b.status === "CHECKED_IN" && b.check_out <= today);
        recentReservations = DEMO_BOOKINGS.slice(0, 8);
      } else {
        arrivals = await query(
          `SELECT b.*, u.full_name AS customer_name, r.number AS room_number
           FROM bookings b JOIN users u ON b.customer_id = u.id JOIN rooms r ON b.room_id = r.id
           WHERE b.status IN ('PENDING', 'CONFIRMED') AND b.check_in = ?
           ORDER BY b.created_at DESC`,
          [today]
        );
        departures = await query(
          `SELECT b.*, u.full_name AS customer_name, r.number AS room_number
           FROM bookings b JOIN users u ON b.customer_id = u.id JOIN rooms r ON b.room_id = r.id
           WHERE b.status = 'CHECKED_IN' AND b.check_out <= ?
           ORDER BY b.check_out ASC`,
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

    const kpis = {
      activeBookings: Number(activeRow?.cnt || 0),
      availableRooms: roomCounts.AVAILABLE,
      totalRooms,
      occupiedRooms: roomCounts.OCCUPIED,
      cleaningRooms: roomCounts.CLEANING,
      expectedArrivals: Number(arrivalTodayAll?.total || 0),
      checkedInArrivals: Number(arrivalTodayAll?.checked_in || 0),
      housekeepingQueue: Number(queueRow?.cnt || 0),
    };

    res.render("staff/dashboard", {
      title: "Staff dashboard",
      tasks,
      profile,
      arrivals,
      departures,
      recentReservations,
      recentTransactions,
      kpis,
    });
  } catch (err) {
    next(err);
  }
}

async function bookingList(req, res, next) {
  try {
    const q = String(req.query.q || "").trim();
    let bookings;
    if (!database.isDatabaseAvailable) {
      const needle = q.toLowerCase();
      bookings = DEMO_BOOKINGS.filter((b) => {
        if (needle) {
          return `${b.reference} ${b.customer_name} ${b.room_number}`.toLowerCase().includes(needle);
        }
        return ["PENDING", "CONFIRMED", "CHECKED_IN"].includes(b.status);
      });
    } else {
      let sql = `
        SELECT b.*, u.full_name AS customer_name, r.number AS room_number
        FROM bookings b
        JOIN users u ON b.customer_id = u.id
        JOIN rooms r ON b.room_id = r.id
      `;
      const params = [];
      if (q) {
        sql += " WHERE (b.reference LIKE ? OR u.full_name LIKE ? OR LOWER(r.number) = LOWER(?))";
        params.push(`%${q}%`, `%${q}%`, q);
      } else {
        sql += " WHERE b.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')";
      }
      sql += " ORDER BY b.check_in ASC LIMIT 100";
      bookings = await query(sql, params);
    }
    res.render("staff/bookings", { title: "Bookings", bookings, q });
  } catch (err) {
    next(err);
  }
}

async function bookingDetail(req, res, next) {
  try {
    const pk = parsePositiveInt(req.params.pk);
    if (!pk) return res.status(404).render("errors/404");
    const usingDemo = !database.isDatabaseAvailable;
    const b = usingDemo
      ? DEMO_BOOKINGS.find((item) => item.id === pk) || null
      : await queryOne(
          `SELECT b.*, u.full_name AS customer_name, u.mobile AS customer_mobile,
                  r.number AS room_number, rt.name AS room_type_name
           FROM bookings b
           JOIN users u ON b.customer_id = u.id
           JOIN rooms r ON b.room_id = r.id
           JOIN room_types rt ON r.room_type_id = rt.id
           WHERE b.id = ?`,
          [pk]
        );
    if (!b) return res.status(404).render("errors/404");

    const bill = await billingService.statement(b);
    const payments = usingDemo
      ? DEMO_PAYMENTS.filter((p) => p.booking_id === b.id)
      : await query("SELECT * FROM payments WHERE booking_id = ? ORDER BY created_at DESC", [b.id]);
    const refunds = usingDemo ? [] : await query("SELECT * FROM refunds WHERE booking_id = ? ORDER BY created_at DESC", [b.id]);
    res.render("staff/booking_detail", {
      title: b.reference,
      b,
      bill,
      payFields: buildPaymentFields(),
      payments,
      refunds,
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
      confirm: "checkin_checkout",
      checkin: "checkin_checkout",
      checkout: "checkin_checkout",
      pay: "manage_payments",
    };
    if (!needed[action] || !hasPerm(req.user, needed[action])) {
      return res.status(403).render("errors/403");
    }
    const usingDemo = !database.isDatabaseAvailable;
    const obj = usingDemo
      ? DEMO_BOOKINGS.find((item) => item.id === pk) || null
      : await queryOne("SELECT * FROM bookings WHERE id = ?", [pk]);
    if (!obj) return res.status(404).render("errors/404");

    try {
      if (action === "pay") {
        const amount = Number(req.body.amount);
        const method = String(req.body.method || "").trim();
        const reference = String(req.body.reference || "").trim();
        if (!Number.isFinite(amount) || amount < 1 || !["UPI", "CARD", "CASH"].includes(method) || isCardNumberLike(reference)) {
          throw new billingService.PaymentError("Enter a valid amount and reference.");
        }
        await billingService.recordPayment(pk, { amount, method, reference, verifiedBy: req.user });
      } else if (usingDemo) {
        applyDemoBookingAction(obj, action, req.user);
      } else if (action === "confirm") {
        await bookingService.confirmBooking(pk, req.user);
      } else if (action === "checkin") {
        await bookingService.checkIn(pk, req.user);
      } else {
        await bookingService.checkOut(pk, req.user);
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

    const roomList = usingDemo
      ? getDemoRoomsWithTypes()
      : await query(
          `SELECT r.*, rt.name AS room_type_name
           FROM rooms r JOIN room_types rt ON r.room_type_id = rt.id
           WHERE r.is_active = 1 ORDER BY r.number`
        );
    const myTaskRooms = usingDemo
      ? []
      : await query(
          "SELECT DISTINCT room_id FROM tasks WHERE assigned_to_id = ? AND status <> 'DONE' AND room_id IS NOT NULL",
          [req.user.id]
        );
    const mine = new Set(myTaskRooms.map((t) => t.room_id));

    return res.render("staff/rooms", {
      title: "Rooms",
      rooms: roomList,
      allowed,
      mine,
    });
  } catch (err) {
    return next(err);
  }
}

async function tasks(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    const staffTaskFilter = (t) => {
      if (req.user.role !== "STAFF") return true;
      const kinds = ["GENERAL"];
      if (hasPerm(req.user, "housekeeping")) kinds.push("HOUSEKEEPING");
      if (hasPerm(req.user, "maintenance")) kinds.push("MAINTENANCE");
      return t.assigned_to_id === req.user.id || kinds.includes(t.kind);
    };

    if (usingDemo) {
      if (req.method === "POST") {
        const taskId = parsePositiveInt(req.body.task);
        if (!taskId) return res.status(404).render("errors/404");
        const task = DEMO_TASKS.find((t) => t.id === taskId && staffTaskFilter(t));
        if (!task) return res.status(404).render("errors/404");
        const status = String(req.body.status || "");
        if (TASK_STATUSES.includes(status)) {
          task.status = status;
          if (!task.assigned_to_id) {
            task.assigned_to_id = req.user.id;
            task.assigned_name = req.user.full_name;
          }
          if (status === "DONE" && task.kind === "HOUSEKEEPING" && task.room_id) {
            const rm = DEMO_ROOMS.find((r) => r.id === task.room_id && r.status === "CLEANING");
            if (rm) rm.status = "AVAILABLE";
          }
        }
        return res.redirect("/staff/tasks/");
      }
      const list = DEMO_TASKS.filter(staffTaskFilter);
      return res.render("staff/tasks", {
        title: "Tasks, housekeeping and maintenance",
        tasks: list,
        statuses: TASK_STATUSES,
      });
    }

    let whereSql = "1=1";
    const params = [];
    if (req.user.role === "STAFF") {
      const kinds = [];
      if (hasPerm(req.user, "housekeeping")) kinds.push("HOUSEKEEPING");
      if (hasPerm(req.user, "maintenance")) kinds.push("MAINTENANCE");
      if (kinds.length > 0) {
        whereSql = `(t.assigned_to_id = ? OR t.kind IN (${kinds.map(() => "?").join(",")}))`;
        params.push(req.user.id, ...kinds);
      } else {
        whereSql = "t.assigned_to_id = ?";
        params.push(req.user.id);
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
      if (TASK_STATUSES.includes(status)) {
        const assignedId = task.assigned_to_id || req.user.id;
        await query("UPDATE tasks SET status = ?, assigned_to_id = ? WHERE id = ?", [status, assignedId, task.id]);
        await audit(req, `Task ${task.id} set to ${status}`);
        if (status === "DONE" && task.kind === "HOUSEKEEPING" && task.room_id && task.room_status === "CLEANING") {
          try {
            await bookingService.setRoomStatus(task.room_id, "AVAILABLE", req.user);
          } catch (err) {
            if (err instanceof bookingService.BookingError) req.flash("error", err.message);
            else throw err;
          }
        }
      }
      return res.redirect("/staff/tasks/");
    }

    const list = await query(
      `SELECT t.*, r.number AS room_number, u.full_name AS assigned_name
       FROM tasks t
       LEFT JOIN rooms r ON t.room_id = r.id
       LEFT JOIN users u ON t.assigned_to_id = u.id
       WHERE ${whereSql}
       ORDER BY t.created_at DESC LIMIT 100`,
      params
    );
    return res.render("staff/tasks", {
      title: "Tasks, housekeeping and maintenance",
      tasks: list,
      statuses: TASK_STATUSES,
    });
  } catch (err) {
    return next(err);
  }
}

async function taskNew(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    const roomsList = usingDemo
      ? getDemoRoomsWithTypes()
      : await query("SELECT id, number FROM rooms ORDER BY number");
    let values = { kind: "GENERAL", title: "", details: "", room: "", priority: "NORMAL" };
    const errors = {};

    if (req.method === "POST") {
      values = {
        kind: String(req.body.kind || "").trim(),
        title: String(req.body.title || "").trim().slice(0, 150),
        details: String(req.body.details || "").trim(),
        room: String(req.body.room || "").trim(),
        priority: String(req.body.priority || "").trim(),
      };
      if (!TASK_KINDS.includes(values.kind)) errors.kind = ["Invalid task type."];
      if (!values.title) errors.title = ["This field is required."];
      if (!TASK_PRIORITIES.includes(values.priority)) errors.priority = ["Invalid priority."];
      let roomId = null;
      if (values.room) {
        roomId = parsePositiveInt(values.room);
        if (!roomId) errors.room = ["Select a valid room."];
      }

      if (Object.keys(errors).length === 0) {
        if (usingDemo) {
          const id = DEMO_TASKS.reduce((max, t) => Math.max(max, Number(t.id) || 0), 0) + 1;
          const roomObj = roomId ? roomsList.find((r) => r.id === roomId) : null;
          DEMO_TASKS.unshift({
            id,
            kind: values.kind,
            title: values.title,
            details: values.details,
            room_id: roomId,
            room_number: roomObj ? roomObj.number : null,
            assigned_to_id: req.user.id,
            assigned_name: req.user.full_name,
            priority: values.priority,
            status: "OPEN",
            created_at: new Date().toISOString(),
          });
        } else {
          const resInsert = await query(
            "INSERT INTO tasks (kind, title, details, room_id, priority, status) VALUES (?, ?, ?, ?, ?, 'OPEN')",
            [values.kind, values.title, values.details, roomId, values.priority]
          );
          await audit(req, `Raised task ${resInsert.insertId}: ${values.title}`);
        }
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
          options: TASK_KINDS.map((k) => ({ value: k, label: k.charAt(0) + k.slice(1).toLowerCase() })),
        },
        { name: "title", label: "Title", type: "text", required: true, maxLength: 150 },
        { name: "details", label: "Details", type: "textarea", rows: 3 },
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
  try {
    const usingDemo = !database.isDatabaseAvailable;
    if (req.method === "POST") {
      const compId = parsePositiveInt(req.body.complaint);
      if (!compId) return res.status(404).render("errors/404");
      const obj = usingDemo
        ? DEMO_COMPLAINTS.find((c) => Number(c.id) === Number(compId)) || null
        : await queryOne("SELECT * FROM complaints WHERE id = ?", [compId]);
      if (!obj) return res.status(404).render("errors/404");
      const status = String(req.body.status || "");
      if (COMPLAINT_STATUSES.includes(status)) {
        const responseText = String(req.body.response || "").slice(0, 2000);
        if (usingDemo) {
          obj.status = status;
          obj.response = responseText;
        } else {
          await query("UPDATE complaints SET status = ?, response = ? WHERE id = ?", [status, responseText, obj.id]);
        }
        await notify(
          obj.customer_id,
          `Your complaint '${obj.subject}' is ${status.toLowerCase().replace(/_/g, " ")}.`
        );
        await audit(req, `Complaint ${obj.id} set to ${status}`);
      }
      return res.redirect("/staff/complaints/");
    }

    const complaintList = usingDemo
      ? DEMO_COMPLAINTS
      : await query(
          `SELECT c.*, u.full_name AS customer_name, b.reference AS booking_reference
           FROM complaints c
           JOIN users u ON c.customer_id = u.id
           LEFT JOIN bookings b ON c.booking_id = b.id
           ORDER BY c.created_at DESC LIMIT 100`
        );
    const tickets = usingDemo
      ? DEMO_TICKETS
      : await query(
          `SELECT st.*, u.full_name AS customer_name
           FROM support_tickets st JOIN users u ON st.customer_id = u.id
           ORDER BY st.created_at DESC LIMIT 100`
        );
    return res.render("staff/complaints", {
      title: "Complaints and support",
      complaints: complaintList,
      statuses: COMPLAINT_STATUSES,
      tickets,
    });
  } catch (err) {
    return next(err);
  }
}

async function ticket(req, res, next) {
  try {
    const pk = parsePositiveInt(req.params.pk);
    if (!pk) return res.status(404).render("errors/404");
    const usingDemo = !database.isDatabaseAvailable;
    const obj = usingDemo
      ? DEMO_TICKETS.find((t) => Number(t.id) === Number(pk)) || null
      : await queryOne(
          `SELECT st.*, u.full_name AS customer_name
           FROM support_tickets st JOIN users u ON st.customer_id = u.id
           WHERE st.id = ?`,
          [pk]
        );
    if (!obj) return res.status(404).render("errors/404");

    if (req.method === "POST") {
      const msg = String(req.body.message || "").trim().slice(0, 2000);
      if (msg) {
        const newStatus = req.body.close ? "CLOSED" : "ANSWERED";
        if (usingDemo) {
          if (!Array.isArray(obj.messages)) obj.messages = [];
          obj.messages.push({
            id: obj.messages.length + 1,
            sender_id: req.user.id,
            sender_name: req.user.full_name,
            body: msg,
            created_at: new Date().toISOString(),
          });
          obj.status = newStatus;
        } else {
          await query("INSERT INTO support_messages (ticket_id, sender_id, body) VALUES (?, ?, ?)", [
            obj.id,
            req.user.id,
            msg,
          ]);
          await query("UPDATE support_tickets SET status = ? WHERE id = ?", [newStatus, obj.id]);
        }
        await notify(obj.customer_id, `New reply on ticket '${obj.subject}'.`);
        await audit(req, `Replied to ticket ${pk}`);
        return res.redirect(`/staff/tickets/${pk}/`);
      }
    }

    const ticketMessages = usingDemo
      ? obj.messages || []
      : await query(
          `SELECT sm.*, u.full_name AS sender_name
           FROM support_messages sm JOIN users u ON sm.sender_id = u.id
           WHERE sm.ticket_id = ? ORDER BY sm.created_at ASC, sm.id ASC`,
          [obj.id]
        );
    return res.render("shared/ticket", {
      title: "Support ticket",
      ticket: obj,
      ticketMessages,
      staffView: true,
    });
  } catch (err) {
    return next(err);
  }
}

async function services(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    if (req.method === "POST") {
      const orderId = parsePositiveInt(req.body.order);
      if (!orderId) return res.status(404).render("errors/404");
      const order = usingDemo
        ? DEMO_SERVICE_ORDERS.find(
            (o) => Number(o.id) === Number(orderId) && ["REQUESTED", "IN_PROGRESS"].includes(o.status)
          ) || null
        : await queryOne(
            "SELECT * FROM service_orders WHERE id = ? AND status IN ('REQUESTED', 'IN_PROGRESS')",
            [orderId]
          );
      if (!order) return res.status(404).render("errors/404");
      const status = String(req.body.status || "");
      if (SERVICE_ORDER_STATUSES.includes(status)) {
        if (usingDemo) {
          order.status = status;
        } else {
          await query("UPDATE service_orders SET status = ? WHERE id = ?", [status, order.id]);
        }
        await audit(req, `Service order ${order.id} set to ${status}`);
      }
      return res.redirect("/staff/services/");
    }

    const orders = usingDemo
      ? DEMO_SERVICE_ORDERS
      : await query(
          `SELECT so.*, b.reference AS booking_reference, r.number AS room_number, s.name AS service_name
           FROM service_orders so
           JOIN bookings b ON so.booking_id = b.id
           JOIN rooms r ON b.room_id = r.id
           JOIN services s ON so.service_id = s.id
           ORDER BY so.created_at DESC LIMIT 100`
        );
    return res.render("staff/services", {
      title: "Service requests",
      orders,
      statuses: SERVICE_ORDER_STATUSES,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  dashboard,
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
