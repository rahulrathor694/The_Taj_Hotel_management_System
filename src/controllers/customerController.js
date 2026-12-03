const database = require("../config/database");
const { query, queryOne, withTransaction } = database;
const { ID_TYPES, PAYMENT_METHODS, REVIEW_KINDS } = require("../config/constants");
const {
  DEMO_BOOKINGS,
  DEMO_COMPLAINTS,
  DEMO_PAYMENTS,
  DEMO_REFUNDS,
  DEMO_REVIEWS,
  DEMO_ROOMS,
  DEMO_ROOM_TYPES,
  DEMO_SERVICES,
  DEMO_SERVICE_ORDERS,
  DEMO_TICKETS,
  createDemoBooking,
  getDemoRoomsWithTypes,
  modifyDemoBooking,
} = require("../config/demoData");
const { audit } = require("../services/auditService");
const billingService = require("../services/billingService");
const bookingService = require("../services/bookingService");
const pdfService = require("../services/pdfService");
const rules = require("../services/rulesService");
const { getSiteSettings } = require("../services/siteService");
const { normalizeFields, buildSearchFormData } = require("../utils/formHelpers");
const { cleanMobile, isValidIdLast4, isValidPinCode, isCardNumberLike, parsePositiveInt } = require("../utils/validators");

function getDemoRoom(roomId) {
  const room = DEMO_ROOMS.find((r) => r.id === Number(roomId) && r.is_active);
  if (!room) return null;
  const rt = DEMO_ROOM_TYPES.find((t) => t.id === room.room_type_id);
  if (!rt) return null;
  return {
    ...room,
    room_type_name: rt.name,
    room_type_price: rt.price,
    room_type_capacity: rt.capacity,
    cover: rt.cover || null,
  };
}

async function ownBooking(userId, pk) {
  const id = parsePositiveInt(pk);
  if (!id) return null;
  if (!database.isDatabaseAvailable) {
    return DEMO_BOOKINGS.find((b) => b.id === id && b.customer_id === userId) || null;
  }
  return queryOne(
    `SELECT b.*, r.number AS room_number, rt.name AS room_type_name, rt.id AS room_type_id
     FROM bookings b
     JOIN rooms r ON b.room_id = r.id
     JOIN room_types rt ON r.room_type_id = rt.id
     WHERE b.id = ? AND b.customer_id = ?`,
    [id, userId]
  );
}

async function sendInvoicePdf(res, booking) {
  const finalInvoice = await queryOne("SELECT * FROM invoices WHERE booking_id = ?", [booking.id]);
  let data;
  let number;
  if (finalInvoice) {
    data = typeof finalInvoice.data === "string" ? JSON.parse(finalInvoice.data) : finalInvoice.data;
    number = finalInvoice.number;
  } else {
    data = await billingService.invoiceData(booking);
    number = booking.reference;
  }
  const buffer = await pdfService.invoicePdf(data, number, Boolean(finalInvoice));
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${number}.pdf"`);
  return res.send(buffer);
}

function buildPaymentFields(values = {}, errors = {}) {
  return normalizeFields(
    [
      { name: "amount", label: "Amount", type: "number", step: "0.01", min: 1, required: true },
      { name: "method", label: "Method", type: "select", options: PAYMENT_METHODS, required: true },
      {
        name: "reference",
        label: "UPI / card transaction reference",
        type: "text",
        maxLength: 60,
        helpText: "Never enter a card number, CVV, PIN or OTP.",
      },
    ],
    values,
    errors
  );
}

async function dashboard(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    const myDemoBookings = usingDemo ? DEMO_BOOKINGS.filter((b) => b.customer_id === req.user.id) : [];
    const upcoming = usingDemo
      ? myDemoBookings.filter((b) => ["PENDING", "CONFIRMED", "CHECKED_IN"].includes(b.status))
      : await query(
          `SELECT b.*, r.number AS room_number, rt.name AS room_type_name
           FROM bookings b
           JOIN rooms r ON b.room_id = r.id
           JOIN room_types rt ON r.room_type_id = rt.id
           WHERE b.customer_id = ? AND b.status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN')
           ORDER BY b.check_in ASC`,
          [req.user.id]
        );
    const counts = usingDemo
      ? {
          total: myDemoBookings.length,
          stays: myDemoBookings.filter((b) => b.status === "CHECKED_OUT").length,
        }
      : await queryOne(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN status = 'CHECKED_OUT' THEN 1 ELSE 0 END) AS stays
           FROM bookings WHERE customer_id = ?`,
          [req.user.id]
        );
    const ticketCnt = await queryOne(
      "SELECT COUNT(*) AS cnt FROM support_tickets WHERE customer_id = ? AND status <> 'CLOSED'",
      [req.user.id]
    );
    res.render("customer/dashboard", {
      title: "Your stay",
      upcoming,
      total: Number(counts?.total || 0),
      stays: Number(counts?.stays || 0),
      tickets: Number(ticketCnt?.cnt || 0),
    });
  } catch (err) {
    next(err);
  }
}

function profileFields(values = {}, errors = {}) {
  return normalizeFields(
    [
      { name: "full_name", label: "Full name", type: "text", required: true, maxLength: 120 },
      { name: "mobile", label: "Mobile", type: "text", required: true, maxLength: 15 },
      { name: "address", label: "Address", type: "text", maxLength: 200 },
      { name: "city", label: "City", type: "text", maxLength: 80 },
      { name: "state", label: "State", type: "text", maxLength: 80 },
      { name: "pin_code", label: "PIN code", type: "text", maxLength: 6 },
      {
        name: "id_type",
        label: "ID type",
        type: "select",
        options: [{ value: "", label: "---------" }, ...ID_TYPES.map((t) => ({ value: t, label: t.replace(/_/g, " ") }))],
      },
      { name: "id_last4", label: "ID last 4 characters", type: "text", maxLength: 4 },
    ],
    values,
    errors
  );
}

async function ensureCustomerProfile(user) {
  if (!database.isDatabaseAvailable) {
    return (
      user.customerProfile || {
        address: "",
        city: "Udaipur",
        state: "Rajasthan",
        pin_code: "",
        id_type: "",
        id_last4: "",
      }
    );
  }
  let profile = await queryOne("SELECT * FROM customers WHERE user_id = ?", [user.id]);
  if (!profile) {
    await query("INSERT INTO customers (user_id) VALUES (?)", [user.id]);
    profile = await queryOne("SELECT * FROM customers WHERE user_id = ?", [user.id]);
  }
  return profile || { address: "", city: "", state: "", pin_code: "", id_type: "", id_last4: "" };
}

async function profileGet(req, res, next) {
  try {
    const profile = await ensureCustomerProfile(req.user);
    const values = {
      full_name: req.user.full_name,
      mobile: req.user.mobile,
      address: profile.address,
      city: profile.city,
      state: profile.state,
      pin_code: profile.pin_code,
      id_type: profile.id_type,
      id_last4: profile.id_last4,
    };
    res.render("shared/form", {
      title: "My profile",
      button: "Save",
      fields: profileFields(values),
      nonFieldErrors: [],
      passwordLink: true,
    });
  } catch (err) {
    next(err);
  }
}

async function profilePost(req, res, next) {
  try {
    await ensureCustomerProfile(req.user);
    const values = {
      full_name: String(req.body.full_name || "").trim(),
      mobile: String(req.body.mobile || "").trim(),
      address: String(req.body.address || "").trim(),
      city: String(req.body.city || "").trim(),
      state: String(req.body.state || "").trim(),
      pin_code: String(req.body.pin_code || "").trim(),
      id_type: String(req.body.id_type || "").trim(),
      id_last4: String(req.body.id_last4 || "").trim(),
    };
    const errors = {};
    if (!values.full_name) errors.full_name = ["This field is required."];
    let mobile = "";
    try {
      mobile = cleanMobile(values.mobile);
    } catch (err) {
      errors.mobile = [err.message];
    }
    if (!isValidPinCode(values.pin_code)) errors.pin_code = ["Enter a 6-digit PIN code."];
    if (!isValidIdLast4(values.id_last4)) errors.id_last4 = ["Enter only the last 4 characters of the ID."];
    if (values.id_type && !ID_TYPES.includes(values.id_type)) errors.id_type = ["Select a valid ID type."];

    if (Object.keys(errors).length > 0) {
      return res.render("shared/form", {
        title: "My profile",
        button: "Save",
        fields: profileFields(values, errors),
        nonFieldErrors: [],
        passwordLink: true,
      });
    }

    if (!database.isDatabaseAvailable) {
      const customerProfile = {
        address: values.address,
        city: values.city,
        state: values.state,
        pin_code: values.pin_code,
        id_type: values.id_type,
        id_last4: values.id_last4,
      };
      const { DEMO_USERS } = require("../config/demoData");
      const target = DEMO_USERS.find((u) => u.id === req.user.id);
      if (target) {
        target.full_name = values.full_name;
        target.mobile = mobile;
        target.customerProfile = customerProfile;
      }
      if (req.session) {
        req.session.demoProfilePatch = {
          ...(req.session.demoProfilePatch || {}),
          full_name: values.full_name,
          mobile,
          customerProfile,
        };
      }
    } else {
      await withTransaction(async (conn) => {
        await query("UPDATE users SET full_name = ?, mobile = ? WHERE id = ?", [values.full_name, mobile, req.user.id], conn);
        await query(
          "UPDATE customers SET address = ?, city = ?, state = ?, pin_code = ?, id_type = ?, id_last4 = ? WHERE user_id = ?",
          [values.address, values.city, values.state, values.pin_code, values.id_type, values.id_last4, req.user.id],
          conn
        );
      });
      await audit(req, "Updated profile");
    }
    req.flash("success", "Profile saved.");
    return res.redirect("/account/profile/");
  } catch (err) {
    return next(err);
  }
}

function bookFields(values = {}, errors = {}) {
  return normalizeFields(
    [
      { name: "guest_name", label: "Guest name", type: "text", required: true, maxLength: 120 },
      { name: "guest_mobile", label: "Guest mobile", type: "text", required: true, maxLength: 15 },
      { name: "offer_code", label: "Offer code", type: "text", maxLength: 20 },
      { name: "special_requests", label: "Special requests", type: "textarea", rows: 3, maxLength: 500 },
    ],
    values,
    errors
  );
}

async function book(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    const roomId = parsePositiveInt(req.params.roomId);
    if (!roomId) return res.status(404).render("errors/404");

    let room = null;
    if (usingDemo) {
      room = getDemoRoom(roomId);
    } else {
      room = await queryOne(
        `SELECT r.*, rt.name AS room_type_name, rt.price AS room_type_price
         FROM rooms r JOIN room_types rt ON r.room_type_id = rt.id
         WHERE r.id = ? AND r.is_active = 1`,
        [roomId]
      );
      if (room) {
        room.cover = await queryOne(
          "SELECT * FROM room_images WHERE room_type_id = ? ORDER BY position, id LIMIT 1",
          [room.room_type_id]
        );
      }
    }
    if (!room) return res.status(404).render("errors/404");

    const searchData = buildSearchFormData(req.query, []);
    if (!req.query.check_in || !req.query.check_out || !searchData.isValid) {
      req.flash("error", "Choose valid dates first.");
      return res.redirect("/search/");
    }

    const stay = {
      check_in: searchData.values.check_in,
      check_out: searchData.values.check_out,
      guests: Number(searchData.values.guests),
    };
    const quote = await bookingService.price(room.room_type_price, stay.check_in, stay.check_out);

    let values = { guest_name: req.user.full_name, guest_mobile: req.user.mobile, offer_code: "", special_requests: "" };
    let errors = {};

    if (req.method === "POST") {
      values = {
        guest_name: String(req.body.guest_name || "").trim(),
        guest_mobile: String(req.body.guest_mobile || "").trim(),
        offer_code: String(req.body.offer_code || "").trim(),
        special_requests: String(req.body.special_requests || "").trim().slice(0, 500),
      };
      if (!values.guest_name) errors.guest_name = ["This field is required."];
      let cleanedMobile = "";
      try {
        cleanedMobile = cleanMobile(values.guest_mobile);
      } catch (err) {
        errors.guest_mobile = [err.message];
      }

      if (Object.keys(errors).length === 0) {
        try {
          const obj = usingDemo
            ? await createDemoBooking({
                customer: req.user,
                roomId: room.id,
                checkIn: stay.check_in,
                checkOut: stay.check_out,
                guests: stay.guests,
                offerCode: values.offer_code,
                specialRequests: values.special_requests,
                guestName: values.guest_name,
                guestMobile: cleanedMobile,
              })
            : await bookingService.createBooking({
                customer: req.user,
                roomId: room.id,
                checkIn: stay.check_in,
                checkOut: stay.check_out,
                guests: stay.guests,
                actor: req.user,
                offerCode: values.offer_code,
                specialRequests: values.special_requests,
                guestName: values.guest_name,
                guestMobile: cleanedMobile,
              });
          if (!usingDemo) await audit(req, `Created booking ${obj.reference}`);
          req.flash("success", "Booking received. Add your payment details to get it confirmed.");
          return res.redirect(`/account/bookings/${obj.id}/`);
        } catch (err) {
          if (err instanceof bookingService.BookingError) {
            req.flash("error", err.message);
          } else {
            throw err;
          }
        }
      }
    }

    return res.render("customer/book", {
      title: `Book room ${room.number}`,
      room,
      stay,
      quote,
      fields: bookFields(values, errors),
    });
  } catch (err) {
    return next(err);
  }
}

async function bookingList(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    const bookings = usingDemo
      ? DEMO_BOOKINGS.filter((b) => b.customer_id === req.user.id)
      : await query(
          `SELECT b.*, r.number AS room_number, rt.name AS room_type_name
           FROM bookings b
           JOIN rooms r ON b.room_id = r.id
           JOIN room_types rt ON r.room_type_id = rt.id
           WHERE b.customer_id = ? ORDER BY b.created_at DESC`,
          [req.user.id]
        );
    const payments = usingDemo
      ? DEMO_PAYMENTS.filter((p) => bookings.some((b) => b.id === p.booking_id))
      : await query(
          `SELECT p.*, b.reference AS booking_reference
           FROM payments p JOIN bookings b ON p.booking_id = b.id
           WHERE b.customer_id = ? ORDER BY p.created_at DESC`,
          [req.user.id]
        );
    const refunds = usingDemo
      ? []
      : await query(
          `SELECT rf.*, b.reference AS booking_reference
           FROM refunds rf JOIN bookings b ON rf.booking_id = b.id
           WHERE b.customer_id = ? ORDER BY rf.created_at DESC`,
          [req.user.id]
        );
    res.render("customer/bookings", {
      title: "My bookings",
      bookings,
      payments,
      refunds,
      showBooking: true,
    });
  } catch (err) {
    next(err);
  }
}

async function bookingDetail(req, res, next) {
  try {
    const b = await ownBooking(req.user.id, req.params.pk);
    if (!b) return res.status(404).render("errors/404");

    const usingDemo = !database.isDatabaseAvailable;
    const bill = await billingService.statement(b);
    const siteSettings = await getSiteSettings();
    const payments = usingDemo
      ? DEMO_PAYMENTS.filter((p) => p.booking_id === b.id)
      : await query("SELECT * FROM payments WHERE booking_id = ? ORDER BY created_at DESC", [b.id]);
    const refunds = usingDemo
      ? DEMO_REFUNDS.filter((rf) => rf.booking_id === b.id)
      : await query("SELECT * FROM refunds WHERE booking_id = ? ORDER BY created_at DESC", [b.id]);
    const services = usingDemo
      ? DEMO_SERVICES.filter((s) => s.is_active !== 0)
      : await query("SELECT id, name, price FROM services WHERE is_active = 1 ORDER BY name");

    const payFields = buildPaymentFields();
    const serviceFields = normalizeFields([
      {
        name: "service",
        label: "Service",
        type: "select",
        required: true,
        options: services.map((s) => ({ value: String(s.id), label: `${s.name} (₹${s.price})` })),
      },
      { name: "quantity", label: "Quantity", type: "number", min: 1, max: 50, value: 1, required: true },
      { name: "note", label: "Note", type: "text", maxLength: 200 },
    ]);

    res.render("customer/booking_detail", {
      title: b.reference,
      b,
      bill,
      payFields,
      serviceFields,
      siteSettings,
      payments,
      refunds,
      showBooking: false,
    });
  } catch (err) {
    next(err);
  }
}

async function bookingModify(req, res, next) {
  try {
    const obj = await ownBooking(req.user.id, req.params.pk);
    if (!obj) return res.status(404).render("errors/404");
    const usingDemo = !database.isDatabaseAvailable;

    const rooms = usingDemo
      ? getDemoRoomsWithTypes()
      : await query(
          `SELECT r.id, r.number, rt.name AS room_type_name
           FROM rooms r JOIN room_types rt ON r.room_type_id = rt.id
           WHERE r.is_active = 1 ORDER BY r.number`
        );
    let values = {
      check_in: obj.check_in,
      check_out: obj.check_out,
      guests: String(obj.guests),
      room: String(obj.room_id),
    };
    const errors = {};

    if (req.method === "POST") {
      values = {
        check_in: String(req.body.check_in || "").trim(),
        check_out: String(req.body.check_out || "").trim(),
        guests: String(req.body.guests || "").trim(),
        room: String(req.body.room || "").trim(),
      };
      const roomId = parsePositiveInt(values.room);
      const guests = Number(values.guests);
      if (!values.check_in) errors.check_in = ["This field is required."];
      if (!values.check_out) errors.check_out = ["This field is required."];
      if (!Number.isInteger(guests) || guests < 1 || guests > 10) errors.guests = ["Guests must be 1 to 10."];
      if (!roomId) errors.room = ["Select a valid room."];

      if (Object.keys(errors).length === 0) {
        try {
          if (usingDemo) {
            await modifyDemoBooking(obj, {
              roomId,
              checkIn: values.check_in,
              checkOut: values.check_out,
              guests,
              actor: req.user,
            });
          } else {
            await bookingService.modifyBooking(obj.id, {
              roomId,
              checkIn: values.check_in,
              checkOut: values.check_out,
              guests,
              actor: req.user,
            });
            await audit(req, `Modified booking ${obj.reference}`);
          }
          req.flash("success", "Booking updated and repriced.");
          return res.redirect(`/account/bookings/${obj.id}/`);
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
      title: `Change ${obj.reference}`,
      button: "Check availability and update",
      fields,
      nonFieldErrors: [],
      passwordLink: false,
    });
  } catch (err) {
    return next(err);
  }
}

async function bookingCancel(req, res, next) {
  try {
    const obj = await ownBooking(req.user.id, req.params.pk);
    if (!obj) return res.status(404).render("errors/404");
    try {
      if (!database.isDatabaseAvailable) {
        if (!["PENDING", "CONFIRMED"].includes(obj.status)) {
          throw new bookingService.BookingError("This booking cannot be cancelled now.");
        }
        obj.status = "CANCELLED";
        obj.cancellation_fee = 0;
        obj.cancelled_at = new Date().toISOString();
      } else {
        await bookingService.cancelBooking(obj.id, req.user);
        await audit(req, `Cancelled booking ${obj.reference}`);
      }
      req.flash("success", "Booking cancelled.");
    } catch (err) {
      if (err instanceof bookingService.BookingError) {
        req.flash("error", err.message);
      } else {
        throw err;
      }
    }
    return res.redirect(`/account/bookings/${obj.id}/`);
  } catch (err) {
    return next(err);
  }
}

async function pay(req, res, next) {
  try {
    const obj = await ownBooking(req.user.id, req.params.pk);
    if (!obj) return res.status(404).render("errors/404");

    const amount = Number(req.body.amount);
    const method = String(req.body.method || "").trim();
    const reference = String(req.body.reference || "").trim();

    if (obj.status === "CANCELLED" && Number(obj.cancellation_fee) === 0) {
      req.flash("error", "Nothing is payable on this booking.");
    } else if (!Number.isFinite(amount) || amount < 1 || !["UPI", "CARD", "CASH"].includes(method)) {
      req.flash("error", "Enter a valid payment amount and method.");
    } else if (isCardNumberLike(reference)) {
      req.flash("error", "That looks like a card number. Enter the transaction reference.");
    } else {
      try {
        await billingService.recordPayment(obj.id, { amount, method, reference });
        await audit(req, `Submitted payment for ${obj.reference}`);
        req.flash("info", "Payment submitted. It stays PENDING until the hotel verifies it.");
      } catch (err) {
        if (err instanceof billingService.PaymentError) {
          req.flash("error", err.message);
        } else {
          throw err;
        }
      }
    }
    return res.redirect(`/account/bookings/${obj.id}/`);
  } catch (err) {
    return next(err);
  }
}

async function orderService(req, res, next) {
  try {
    const obj = await ownBooking(req.user.id, req.params.pk);
    if (!obj) return res.status(404).render("errors/404");

    if (obj.status !== "CHECKED_IN") {
      req.flash("error", "Services can be requested during your stay.");
      return res.redirect(`/account/bookings/${obj.id}/`);
    }

    const serviceId = parsePositiveInt(req.body.service);
    const quantity = Number(req.body.quantity);
    const note = String(req.body.note || "").trim().slice(0, 200);
    const service = serviceId
      ? !database.isDatabaseAvailable
        ? DEMO_SERVICES.find((s) => s.id === serviceId && s.is_active !== 0) || null
        : await queryOne("SELECT * FROM services WHERE id = ? AND is_active = 1", [serviceId])
      : null;

    if (!service || !Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      req.flash("error", "Check the service and quantity.");
    } else {
      const site = await getSiteSettings();
      if (!database.isDatabaseAvailable) {
        const nextId = DEMO_SERVICE_ORDERS.reduce((m, o) => Math.max(m, Number(o.id) || 0), 0) + 1;
        DEMO_SERVICE_ORDERS.unshift({
          id: nextId,
          booking_id: obj.id,
          booking_reference: obj.reference,
          room_number: obj.room_number,
          service_id: service.id,
          service_name: service.name,
          quantity,
          unit_price: service.price,
          tax_rate: site.service_gst,
          status: "REQUESTED",
          note,
          created_at: new Date().toISOString(),
        });
      } else {
        await query(
          "INSERT INTO service_orders (booking_id, service_id, quantity, unit_price, tax_rate, status, note) VALUES (?, ?, ?, ?, ?, 'REQUESTED', ?)",
          [obj.id, service.id, quantity, service.price, site.service_gst, note]
        );
      }
      req.flash("success", "Request sent to our team.");
    }
    return res.redirect(`/account/bookings/${obj.id}/`);
  } catch (err) {
    return next(err);
  }
}

async function invoice(req, res, next) {
  try {
    const obj = await ownBooking(req.user.id, req.params.pk);
    if (!obj) return res.status(404).render("errors/404");
    return sendInvoicePdf(res, obj);
  } catch (err) {
    return next(err);
  }
}

async function reviews(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    const mine = usingDemo
      ? DEMO_REVIEWS.filter(
          (r) =>
            Number(r.customer_id) === Number(req.user.id) ||
            DEMO_BOOKINGS.some((b) => b.id === r.booking_id && Number(b.customer_id) === Number(req.user.id))
        )
      : await query(
          `SELECT r.* FROM reviews r
           JOIN bookings b ON r.booking_id = b.id
           WHERE b.customer_id = ? ORDER BY r.created_at DESC`,
          [req.user.id]
        );
    const eligible = usingDemo
      ? DEMO_BOOKINGS.filter((b) => b.customer_id === req.user.id && b.status === "CHECKED_OUT")
      : await query(
          "SELECT id, reference FROM bookings WHERE customer_id = ? AND status = 'CHECKED_OUT' ORDER BY created_at DESC",
          [req.user.id]
        );

    let booking = null;
    let formFields = null;

    if (req.params.pk) {
      booking = await ownBooking(req.user.id, req.params.pk);
      if (!booking) return res.status(404).render("errors/404");
      if (booking.status !== "CHECKED_OUT") {
        req.flash("error", "Only completed stays can be reviewed.");
        return res.redirect("/account/reviews/");
      }

      let values = { kind: "HOTEL", rating: "5", comment: "" };
      const errors = {};
      if (req.method === "POST") {
        values = {
          kind: String(req.body.kind || "").trim(),
          rating: String(req.body.rating || "").trim(),
          comment: String(req.body.comment || "").trim(),
        };
        const rating = Number(values.rating);
        if (!REVIEW_KINDS.includes(values.kind)) errors.kind = ["Invalid review type."];
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) errors.rating = ["Select a rating from 1 to 5."];
        if (!values.comment || values.comment.length > 2000) errors.comment = ["Enter your review comment (up to 2000 chars)."];

        if (!errors.kind) {
          const dup = usingDemo
            ? DEMO_REVIEWS.find((r) => Number(r.booking_id) === Number(booking.id) && r.kind === values.kind)
            : await queryOne("SELECT id FROM reviews WHERE booking_id = ? AND kind = ?", [
                booking.id,
                values.kind,
              ]);
          if (dup) errors.kind = ["You have already submitted this review."];
        }

        if (Object.keys(errors).length === 0) {
          const photoPath = req.file ? (req.file.storedPath || `reviews/${req.file.filename}`) : "";
          if (usingDemo) {
            const nextId = DEMO_REVIEWS.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
            DEMO_REVIEWS.unshift({
              id: nextId,
              booking_id: booking.id,
              customer_id: req.user.id,
              customer_name: req.user.full_name,
              room_number: booking.room_number,
              room_type_name: booking.room_type_name,
              kind: values.kind,
              rating,
              comment: values.comment,
              photo: photoPath,
              response: "",
              is_published: 1,
              created_at: new Date().toISOString(),
            });
          } else {
            await query(
              "INSERT INTO reviews (booking_id, kind, rating, comment, photo, response, is_published) VALUES (?, ?, ?, ?, ?, '', 1)",
              [booking.id, values.kind, rating, values.comment, photoPath]
            );
          }
          req.flash("success", "Thank you for your review.");
          return res.redirect("/account/reviews/");
        }
      }

      formFields = normalizeFields(
        [
          {
            name: "kind",
            label: "Kind",
            type: "select",
            required: true,
            options: [
              { value: "HOTEL", label: "Hotel" },
              { value: "ROOM", label: "Room" },
            ],
          },
          {
            name: "rating",
            label: "Rating",
            type: "select",
            required: true,
            options: [5, 4, 3, 2, 1].map((i) => ({ value: String(i), label: `${i} star${i > 1 ? "s" : ""}` })),
          },
          { name: "comment", label: "Comment", type: "textarea", rows: 4, required: true, maxLength: 2000 },
          { name: "photo", label: "Photo", type: "file", accept: "image/*" },
        ],
        values,
        errors
      );
    }

    return res.render("customer/reviews", {
      title: "Reviews & feedback",
      reviews: mine,
      formFields,
      booking,
      eligible,
    });
  } catch (err) {
    return next(err);
  }
}

async function support(req, res, next) {
  try {
    const usingDemo = !database.isDatabaseAvailable;
    const userBookings = usingDemo
      ? DEMO_BOOKINGS.filter((b) => b.customer_id === req.user.id)
      : await query("SELECT id, reference FROM bookings WHERE customer_id = ? ORDER BY created_at DESC", [
          req.user.id,
        ]);
    let ticketValues = { subject: "", message: "" };
    const ticketErrors = {};
    let complaintValues = { booking: "", subject: "", details: "" };
    const complaintErrors = {};

    if (req.method === "POST") {
      const kind = req.body.kind;
      if (kind === "ticket") {
        ticketValues = {
          subject: String(req.body.subject || "").trim().slice(0, 150),
          message: String(req.body.message || "").trim().slice(0, 2000),
        };
        if (!ticketValues.subject) ticketErrors.subject = ["This field is required."];
        if (!ticketValues.message) ticketErrors.message = ["This field is required."];
        if (Object.keys(ticketErrors).length === 0) {
          if (usingDemo) {
            const nextId = DEMO_TICKETS.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0) + 1;
            const now = new Date().toISOString();
            DEMO_TICKETS.unshift({
              id: nextId,
              customer_id: req.user.id,
              customer_name: req.user.full_name,
              subject: ticketValues.subject,
              status: "OPEN",
              created_at: now,
              messages: [
                {
                  id: 1,
                  sender_id: req.user.id,
                  sender_name: req.user.full_name,
                  body: ticketValues.message,
                  created_at: now,
                },
              ],
            });
            req.flash("success", "Ticket submitted.");
            return res.redirect(`/account/support/${nextId}/`);
          }
          const tRes = await query(
            "INSERT INTO support_tickets (customer_id, subject, status) VALUES (?, ?, 'OPEN')",
            [req.user.id, ticketValues.subject]
          );
          await query(
            "INSERT INTO support_messages (ticket_id, sender_id, body) VALUES (?, ?, ?)",
            [tRes.insertId, req.user.id, ticketValues.message]
          );
          req.flash("success", "Ticket submitted.");
          return res.redirect(`/account/support/${tRes.insertId}/`);
        }
      } else if (kind === "complaint") {
        complaintValues = {
          booking: String(req.body.booking || "").trim(),
          subject: String(req.body.subject || "").trim().slice(0, 150),
          details: String(req.body.details || "").trim().slice(0, 2000),
        };
        if (!complaintValues.subject) complaintErrors.subject = ["This field is required."];
        if (!complaintValues.details) complaintErrors.details = ["This field is required."];
        let bookingId = null;
        let owned = null;
        if (complaintValues.booking) {
          owned = await ownBooking(req.user.id, complaintValues.booking);
          if (!owned) complaintErrors.booking = ["Select a valid booking."];
          else bookingId = owned.id;
        }
        if (Object.keys(complaintErrors).length === 0) {
          if (usingDemo) {
            const nextId = DEMO_COMPLAINTS.reduce((m, c) => Math.max(m, Number(c.id) || 0), 0) + 1;
            DEMO_COMPLAINTS.unshift({
              id: nextId,
              customer_id: req.user.id,
              customer_name: req.user.full_name,
              booking_id: bookingId,
              booking_reference: owned?.reference || "",
              subject: complaintValues.subject,
              details: complaintValues.details,
              status: "OPEN",
              response: "",
              created_at: new Date().toISOString(),
            });
          } else {
            await query(
              "INSERT INTO complaints (customer_id, booking_id, subject, details, status, response) VALUES (?, ?, ?, ?, 'OPEN', '')",
              [req.user.id, bookingId, complaintValues.subject, complaintValues.details]
            );
          }
          req.flash("success", "Complaint registered.");
          return res.redirect("/account/support/");
        }
      }
    }

    const ticketFields = normalizeFields(
      [
        { name: "subject", label: "Subject", type: "text", required: true, maxLength: 150 },
        { name: "message", label: "Message", type: "textarea", rows: 4, required: true, maxLength: 2000 },
      ],
      ticketValues,
      ticketErrors
    );
    const complaintFields = normalizeFields(
      [
        {
          name: "booking",
          label: "Booking",
          type: "select",
          options: [{ value: "", label: "---------" }, ...userBookings.map((b) => ({ value: String(b.id), label: b.reference }))],
        },
        { name: "subject", label: "Subject", type: "text", required: true, maxLength: 150 },
        { name: "details", label: "Details", type: "textarea", rows: 4, required: true, maxLength: 2000 },
      ],
      complaintValues,
      complaintErrors
    );

    const tickets = usingDemo
      ? DEMO_TICKETS.filter((t) => Number(t.customer_id) === Number(req.user.id))
      : await query("SELECT * FROM support_tickets WHERE customer_id = ? ORDER BY created_at DESC", [req.user.id]);
    const complaints = usingDemo
      ? DEMO_COMPLAINTS.filter((c) => Number(c.customer_id) === Number(req.user.id))
      : await query("SELECT * FROM complaints WHERE customer_id = ? ORDER BY created_at DESC", [req.user.id]);

    return res.render("customer/support", {
      title: "Help & support",
      ticketFields,
      complaintFields,
      tickets,
      complaints,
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
      ? DEMO_TICKETS.find((t) => Number(t.id) === Number(pk) && Number(t.customer_id) === Number(req.user.id)) || null
      : await queryOne("SELECT * FROM support_tickets WHERE id = ? AND customer_id = ?", [pk, req.user.id]);
    if (!obj) return res.status(404).render("errors/404");

    if (req.method === "POST") {
      const msg = String(req.body.message || "").trim().slice(0, 2000);
      if (msg) {
        if (usingDemo) {
          if (!Array.isArray(obj.messages)) obj.messages = [];
          obj.messages.push({
            id: obj.messages.length + 1,
            sender_id: req.user.id,
            sender_name: req.user.full_name,
            body: msg,
            created_at: new Date().toISOString(),
          });
          obj.status = "OPEN";
        } else {
          await query("INSERT INTO support_messages (ticket_id, sender_id, body) VALUES (?, ?, ?)", [
            obj.id,
            req.user.id,
            msg,
          ]);
          await query("UPDATE support_tickets SET status = 'OPEN' WHERE id = ?", [obj.id]);
        }
        return res.redirect(`/account/support/${obj.id}/`);
      }
    }

    const messagesList = usingDemo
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
      ticketMessages: messagesList,
      staffView: false,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  sendInvoicePdf,
  buildPaymentFields,
  dashboard,
  profileGet,
  profilePost,
  book,
  bookingList,
  bookingDetail,
  bookingModify,
  bookingCancel,
  pay,
  orderService,
  invoice,
  reviews,
  support,
  ticket,
};
