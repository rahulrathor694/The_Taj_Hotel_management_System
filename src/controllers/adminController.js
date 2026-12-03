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

async function dashboard(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    if (!usingDemo) await bookingService.refreshReservations();
    const { stats, moneyStats, charts } = await reportService.dashboard();
    const today = rules.todayIso();

    let recent;
    let recentTransactions;
    let activeCount;
    let queueCount;
    let arrivalTotal;
    let arrivalCheckedIn;
    let lowStock;
    let pendingPaymentsCount;

    if (usingDemo) {
      recent = DEMO_BOOKINGS.slice(0, 8);
      recentTransactions = DEMO_PAYMENTS.slice(0, 6);
      activeCount = DEMO_BOOKINGS.filter((b) => ["PENDING", "CONFIRMED", "CHECKED_IN"].includes(b.status)).length;
      queueCount = DEMO_TASKS.filter((t) => t.status !== "DONE").length;
      const arrivalsToday = DEMO_BOOKINGS.filter((b) => b.check_in === today && b.status !== "CANCELLED");
      arrivalTotal = arrivalsToday.length;
      arrivalCheckedIn = arrivalsToday.filter((b) => b.status === "CHECKED_IN").length;
      lowStock = [];
      pendingPaymentsCount = DEMO_PAYMENTS.filter((p) => p.status === "PENDING").length;
    } else {
      recent = await query(
        `SELECT b.*, u.full_name AS customer_name, r.number AS room_number, rt.name AS room_type_name
         FROM bookings b
         JOIN users u ON b.customer_id = u.id
         JOIN rooms r ON b.room_id = r.id
         JOIN room_types rt ON r.room_type_id = rt.id
         ORDER BY b.created_at DESC LIMIT 8`
      );
      recentTransactions = await query(
        `SELECT p.*, u.full_name AS customer_name, b.reference AS booking_reference
         FROM payments p
         JOIN bookings b ON p.booking_id = b.id
         JOIN users u ON b.customer_id = u.id
         ORDER BY p.created_at DESC LIMIT 6`
      );
      const activeRow = await queryOne(
        "SELECT COUNT(*) AS cnt FROM bookings WHERE status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')"
      );
      const queueRow = await queryOne("SELECT COUNT(*) AS cnt FROM tasks WHERE status <> 'DONE'");
      const arrivalTodayAll = await queryOne(
        "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'CHECKED_IN' THEN 1 ELSE 0 END) AS checked_in FROM bookings WHERE check_in = ? AND status <> 'CANCELLED'",
        [today]
      );
      lowStock = await query("SELECT * FROM inventory WHERE quantity <= reorder_level ORDER BY name");
      const pendingRow = await queryOne("SELECT COUNT(*) AS cnt FROM payments WHERE status = 'PENDING'");
      activeCount = Number(activeRow?.cnt || 0);
      queueCount = Number(queueRow?.cnt || 0);
      arrivalTotal = Number(arrivalTodayAll?.total || 0);
      arrivalCheckedIn = Number(arrivalTodayAll?.checked_in || 0);
      pendingPaymentsCount = Number(pendingRow?.cnt || 0);
    }

    const statMap = Object.fromEntries(stats);
    const kpis = {
      activeBookings: activeCount,
      availableRooms: Number(statMap["Available rooms"] || 0),
      totalRooms: Number(statMap["Total rooms"] || 0),
      occupiedRooms: Number(statMap["Occupied rooms"] || 0),
      expectedArrivals: arrivalTotal,
      checkedInArrivals: arrivalCheckedIn,
      housekeepingQueue: queueCount,
    };

    res.render("manage/dashboard", {
      title: "Admin dashboard",
      stats,
      moneyStats,
      charts,
      recent,
      recentTransactions,
      kpis,
      lowStock,
      pendingPayments: pendingPaymentsCount,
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

async function bookingList(req, res, next) {
  try {
    const status = String(req.query.status || "").trim();
    const q = String(req.query.q || "").trim();
    let bookings;
    if (!database.isDatabaseAvailable) {
      const needle = q.toLowerCase();
      bookings = DEMO_BOOKINGS.filter((b) => {
        if (status && BOOKING_STATUSES.includes(status) && b.status !== status) return false;
        if (needle) {
          const hay = `${b.reference} ${b.customer_name} ${b.customer_email || ""} ${b.room_number}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });
    } else {
      const conds = [];
      const params = [];
      if (status && BOOKING_STATUSES.includes(status)) {
        conds.push("b.status = ?");
        params.push(status);
      }
      if (q) {
        conds.push("(b.reference LIKE ? OR u.full_name LIKE ? OR u.email LIKE ?)");
        params.push(`%${q}%`, `%${q}%`, `%${q}%`);
      }
      const whereSql = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      bookings = await query(
        `SELECT b.*, u.full_name AS customer_name, r.number AS room_number, rt.name AS room_type_name
         FROM bookings b
         JOIN users u ON b.customer_id = u.id
         JOIN rooms r ON b.room_id = r.id
         JOIN room_types rt ON r.room_type_id = rt.id
         ${whereSql}
         ORDER BY b.created_at DESC LIMIT 100`,
        params
      );
    }

    const rows = [];
    for (const b of bookings) {
      rows.push({ booking: b, bill: await billingService.statement(b) });
    }
    res.render("manage/bookings", {
      title: "Bookings",
      rows,
      statuses: BOOKING_STATUSES,
      status,
      q,
    });
  } catch (err) {
    next(err);
  }
}

async function bookingNew(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    const rooms = usingDemo
      ? getDemoRoomsWithTypes()
      : await query(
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
          const obj = usingDemo
            ? await createDemoBooking({
                customer,
                roomId,
                checkIn: values.check_in,
                checkOut: values.check_out,
                guests,
              })
            : await bookingService.createBooking({
                customer,
                roomId,
                checkIn: values.check_in,
                checkOut: values.check_out,
                guests,
                actor: req.user,
              });
          if (!usingDemo) await audit(req, `Created booking ${obj.reference}`);
          return res.redirect(`/panel/bookings/${obj.id}/`);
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
    const usingDemo = !database.isDatabaseAvailable;
    const b = usingDemo
      ? DEMO_BOOKINGS.find((item) => item.id === pk) || null
      : await queryOne(
          `SELECT b.*, u.full_name AS customer_name, r.number AS room_number, rt.name AS room_type_name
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
    const refunds = usingDemo
      ? DEMO_REFUNDS.filter((rf) => rf.booking_id === b.id)
      : await query("SELECT * FROM refunds WHERE booking_id = ? ORDER BY created_at DESC", [b.id]);
    const history = usingDemo
      ? b.history || []
      : await query(
          `SELECT bh.*, u.full_name AS actor_name
           FROM booking_history bh LEFT JOIN users u ON bh.actor_id = u.id
           WHERE bh.booking_id = ? ORDER BY bh.created_at ASC, bh.id ASC`,
          [b.id]
        );
    const rooms = usingDemo
      ? getDemoRoomsWithTypes()
      : await query(
          "SELECT r.id, r.number, rt.name AS room_type_name FROM rooms r JOIN room_types rt ON r.room_type_id = rt.id WHERE r.is_active = 1 ORDER BY r.number"
        );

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
      if (action === "pay") {
        const amount = Number(req.body.amount);
        const method = String(req.body.method || "").trim();
        const reference = String(req.body.reference || "").trim();
        if (!Number.isFinite(amount) || amount < 1 || !["UPI", "CARD", "CASH"].includes(method) || isCardNumberLike(reference)) {
          throw new billingService.PaymentError("Enter a valid amount and reference.");
        }
        await billingService.recordPayment(pk, { amount, method, reference, verifiedBy: req.user });
      } else if (action === "refund") {
        const amount = Number(req.body.amount);
        const method = String(req.body.method || "").trim();
        const reason = String(req.body.reason || "").trim();
        const reference = String(req.body.reference || "").trim();
        if (!Number.isFinite(amount) || amount < 1 || !["UPI", "CARD", "CASH"].includes(method) || !reason) {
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

    const openBills = [];
    for (const b of allBookings) {
      const bill = await billingService.statement(b);
      if (bill.balance > 0 || bill.refund_due > 0) {
        openBills.push({ booking: b, bill });
      }
      if (openBills.length >= 200) break;
    }

    res.render("manage/payments", {
      title: "Payments and billing",
      payments: paymentList,
      status,
      openBills,
      refunds,
      invoices,
    });
  } catch (err) {
    next(err);
  }
}

async function customers(req, res, next) {
  try {
    const q = String(req.query.q || "").trim();
    let list;
    if (!database.isDatabaseAvailable) {
      const needle = q.toLowerCase();
      list = DEMO_USERS.filter((u) => {
        if (u.role !== "CUSTOMER") return false;
        if (!needle) return true;
        return `${u.full_name} ${u.email} ${u.mobile}`.toLowerCase().includes(needle);
      }).map((u) => ({
        ...u,
        n: DEMO_BOOKINGS.filter((b) => b.customer_id === u.id).length,
      }));
    } else {
      const params = [];
      let whereSql = "WHERE u.role = 'CUSTOMER'";
      if (q) {
        whereSql += " AND (u.full_name LIKE ? OR u.email LIKE ? OR u.mobile LIKE ?)";
        params.push(`%${q}%`, `%${q}%`, `%${q}%`);
      }
      list = await query(
        `SELECT u.*, COUNT(b.id) AS n
         FROM users u LEFT JOIN bookings b ON b.customer_id = u.id
         ${whereSql}
         GROUP BY u.id ORDER BY u.full_name LIMIT 200`,
        params
      );
    }
    res.render("manage/customers", { title: "Customers", customers: list, q });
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
    let staff;
    if (!database.isDatabaseAvailable) {
      staff = DEMO_USERS.filter((u) => u.role === "STAFF").map((u) => ({
        id: u.id,
        user_id: u.id,
        full_name: u.full_name,
        email: u.email,
        is_active: u.is_active,
        department: u.staffProfile?.department || "RECEPTION",
        designation: u.staffProfile?.designation || "Staff",
        permissions: u.staffProfile?.permissions || [],
      }));
    } else {
      const rows = await query(
        `SELECT s.*, u.full_name, u.email, u.is_active
         FROM staff s JOIN users u ON s.user_id = u.id
         ORDER BY u.full_name`
      );
      staff = rows.map((s) => {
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
    }
    res.render("manage/staff", { title: "Staff", staff });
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
      { name: "upi_id", label: "UPI ID", type: "text", maxLength: 60 },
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
      values = { ...req.body };
      if (!String(values.hotel_name || "").trim()) errors.hotel_name = ["Required."];
      if (Number(values.login_max_attempts) < 3) errors.login_max_attempts = ["Minimum is 3."];
      if (Number(values.lockout_minutes) < 1) errors.lockout_minutes = ["Minimum is 1."];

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

    return res.render("shared/form", {
      title: "Hotel, tax, pricing and security settings",
      button: "Save settings",
      fields: normalizeFields(specs, values, errors),
      nonFieldErrors: [],
      passwordLink: true,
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

    const { title, columns, rows } = await reportService.build(kind, start, end);
    const fmt = req.query.format;

    if (fmt === "pdf" || fmt === "xlsx") {
      await audit(req, `Exported ${kind} report as ${fmt}`);
      if (fmt === "pdf") {
        const buffer = await pdfService.reportPdf(`${title} (${start} to ${end})`, columns, rows.slice(0, 2000));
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
