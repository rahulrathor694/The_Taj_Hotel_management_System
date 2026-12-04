const database = require("../config/database");
const { query, queryOne } = database;
const bookingService = require("../services/bookingService");
const rules = require("../services/rulesService");
const { buildSearchFormData } = require("../utils/formHelpers");
const { parsePositiveInt } = require("../utils/validators");
const {
  DEMO_BOOKINGS,
  DEMO_ROOM_TYPES,
  applyDemoBookingAction,
  createDemoBooking,
} = require("../config/demoData");

async function roomTypes(req, res, next) {
  try {
    if (!database.isDatabaseAvailable) {
      const demoTypes = DEMO_ROOM_TYPES.filter((t) => t.is_active !== 0).map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        price: t.price,
        capacity: t.capacity,
        amenities: t.amenities || [],
      }));
      return res.json(demoTypes);
    }
    const types = await query("SELECT id, name, description, price, capacity FROM room_types WHERE is_active = 1 ORDER BY price");
    const ids = types.map((t) => t.id);
    const amMap = new Map();
    if (ids.length > 0) {
      const rows = await query(
        `SELECT ra.roomtype_id, a.name
         FROM room_amenities ra JOIN amenities a ON ra.amenity_id = a.id
         WHERE ra.roomtype_id IN (${ids.map(() => "?").join(",")}) ORDER BY a.name`,
        ids
      );
      for (const r of rows) {
        if (!amMap.has(r.roomtype_id)) amMap.set(r.roomtype_id, []);
        amMap.get(r.roomtype_id).push(r.name);
      }
    }
    return res.json(types.map((t) => ({ ...t, amenities: amMap.get(t.id) || [] })));
  } catch (err) {
    return next(err);
  }
}

async function availability(req, res, next) {
  try {
    const allRoomTypes = !database.isDatabaseAvailable
      ? DEMO_ROOM_TYPES.filter((t) => t.is_active !== 0)
      : await query("SELECT * FROM room_types WHERE is_active = 1 ORDER BY price");
    const form = buildSearchFormData({ ...req.query, check_in: req.query.check_in || "", check_out: req.query.check_out || "" }, allRoomTypes);
    if (!req.query.check_in || !req.query.check_out) {
      return res.status(400).json({ check_in: ["Required"], check_out: ["Required"] });
    }
    if (!form.isValid) {
      return res.status(400).json(form.errors);
    }
    const { check_in, check_out, guests, room_type, max_price } = form.values;
    const rooms = await bookingService.availableRooms(
      check_in,
      check_out,
      Number(guests),
      room_type ? Number(room_type) : null,
      max_price !== "" ? Number(max_price) : null
    );
    const out = [];
    for (const r of rooms) {
      const q = await bookingService.price(r.room_type_price, check_in, check_out);
      out.push({
        room_id: r.id,
        number: r.number,
        category: r.room_type_name,
        total: rules.moneyStr(q.total),
      });
    }
    return res.json(out);
  } catch (err) {
    return next(err);
  }
}

function serializeBooking(b, roomNumber) {
  return {
    id: b.id,
    reference: b.reference,
    room_number: roomNumber,
    check_in: b.check_in,
    check_out: b.check_out,
    guests: b.guests,
    status: b.status,
    nights: b.nights,
    room_charge: b.room_charge,
    discount: b.discount,
    tax: b.tax,
    total: b.total,
  };
}

async function myBookingsGet(req, res, next) {
  try {
    if (!req.user || req.user.role !== "CUSTOMER") {
      return res.status(403).json({ detail: "Authentication credentials were not provided." });
    }
    if (!database.isDatabaseAvailable) {
      const rows = DEMO_BOOKINGS.filter((b) => Number(b.customer_id) === Number(req.user.id));
      return res.json(rows.map((r) => serializeBooking(r, r.room_number)));
    }
    const rows = await query(
      `SELECT b.*, r.number AS room_number
       FROM bookings b JOIN rooms r ON b.room_id = r.id
       WHERE b.customer_id = ? ORDER BY b.created_at DESC`,
      [req.user.id]
    );
    return res.json(rows.map((r) => serializeBooking(r, r.room_number)));
  } catch (err) {
    return next(err);
  }
}

async function myBookingsPost(req, res, next) {
  try {
    if (!req.user || req.user.role !== "CUSTOMER") {
      return res.status(403).json({ detail: "Authentication credentials were not provided." });
    }
    const roomId = parsePositiveInt(req.body.room_id);
    const checkIn = String(req.body.check_in || "").trim();
    const checkOut = String(req.body.check_out || "").trim();
    const guests = Number(req.body.guests || 1);
    const offerCode = String(req.body.offer_code || "").slice(0, 20);

    if (!roomId || !checkIn || !checkOut || !Number.isInteger(guests) || guests < 1 || guests > 10) {
      return res.status(400).json({ detail: "Invalid booking parameters." });
    }
    try {
      if (!database.isDatabaseAvailable) {
        const obj = await createDemoBooking({
          customer: req.user,
          roomId,
          checkIn,
          checkOut,
          guests,
          offerCode,
        });
        return res.status(201).json(serializeBooking(obj, obj.room_number));
      }
      const obj = await bookingService.createBooking({
        customer: req.user,
        roomId,
        checkIn,
        checkOut,
        guests,
        actor: req.user,
        offerCode,
      });
      const rm = await queryOne("SELECT number FROM rooms WHERE id = ?", [obj.room_id]);
      return res.status(201).json(serializeBooking(obj, rm.number));
    } catch (err) {
      if (err instanceof bookingService.BookingError) {
        const status = err.message === "Room not found." ? 404 : 409;
        return res.status(status).json({ detail: err.message });
      }
      throw err;
    }
  } catch (err) {
    return next(err);
  }
}

async function cancelBooking(req, res, next) {
  try {
    if (!req.user || req.user.role !== "CUSTOMER") {
      return res.status(403).json({ detail: "Authentication credentials were not provided." });
    }
    const pk = parsePositiveInt(req.params.pk);
    if (!pk) return res.status(404).json({ detail: "Not found." });
    if (!database.isDatabaseAvailable) {
      const existing = DEMO_BOOKINGS.find(
        (b) => Number(b.id) === Number(pk) && Number(b.customer_id) === Number(req.user.id)
      );
      if (!existing) return res.status(404).json({ detail: "Not found." });
      if (!["PENDING", "CONFIRMED"].includes(existing.status)) {
        return res.status(409).json({ detail: "This booking can no longer be cancelled." });
      }
      const updated = applyDemoBookingAction(existing, "cancel", req.user);
      return res.json(serializeBooking(updated, existing.room_number));
    }
    const existing = await queryOne(
      "SELECT b.*, r.number AS room_number FROM bookings b JOIN rooms r ON b.room_id = r.id WHERE b.id = ? AND b.customer_id = ?",
      [pk, req.user.id]
    );
    if (!existing) return res.status(404).json({ detail: "Not found." });
    try {
      const updated = await bookingService.cancelBooking(existing.id, req.user);
      return res.json(serializeBooking(updated, existing.room_number));
    } catch (err) {
      if (err instanceof bookingService.BookingError) {
        return res.status(409).json({ detail: err.message });
      }
      throw err;
    }
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  roomTypes,
  availability,
  myBookingsGet,
  myBookingsPost,
  cancelBooking,
};
