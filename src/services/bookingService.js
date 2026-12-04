const crypto = require("crypto");
const database = require("../config/database");
const { query, queryOne, withTransaction } = database;
const { STAFF_ROOM_STATUSES, displayLabel } = require("../config/constants");
const { getSiteSettings } = require("./siteService");
const { notify } = require("./auditService");
const billingService = require("./billingService");
const rules = require("./rulesService");
const { assertCan, can } = require("./authorizationService");

function authorizeBooking(actor, booking, permission) {
  if (actor?.role === "CUSTOMER") {
    if (String(actor.id) !== String(booking.customer_id)) throw Object.assign(new Error("Booking not found."), { status: 404 });
  } else assertCan(actor, permission, { department: "RECEPTION" });
}

class BookingError extends Error {
  constructor(message) {
    super(message);
    this.name = "BookingError";
  }
}

async function logHistory(bookingId, actorId, action, conn = null) {
  await query(
    "INSERT INTO booking_history (booking_id, actor_id, action) VALUES (?, ?, ?)",
    [bookingId, actorId || null, String(action || "").slice(0, 250)],
    conn
  );
}

async function getRoomInventoryForBooking(booking) {
  const rooms = await query(
    `SELECT r.id, r.number, r.floor, r.status,
            rt.id AS room_type_id, rt.name AS room_type_name, rt.capacity, rt.price
     FROM rooms r
     JOIN room_types rt ON r.room_type_id = rt.id
     WHERE r.is_active = 1 AND rt.is_active = 1
     ORDER BY rt.price ASC, r.number ASC`
  );

  const today = rules.todayIso();
  const checkIn = booking.check_in instanceof Date ? booking.check_in.toISOString().slice(0, 10) : String(booking.check_in).slice(0, 10);
  const checkOut = booking.check_out instanceof Date ? booking.check_out.toISOString().slice(0, 10) : String(booking.check_out).slice(0, 10);
  const params = [...rules.BLOCKING_STATUSES, checkOut, checkIn];
  let cond = `(status IN (?, ?, ?) AND check_in < ? AND check_out > ?)`;
  if (checkIn <= today) {
    cond = `(${cond} OR status = 'CHECKED_IN')`;
  }
  let overlapSql = `SELECT room_id, status, reference FROM bookings WHERE ${cond}`;
  if (booking.id) {
    overlapSql += " AND id <> ?";
    params.push(booking.id);
  }
  const overlapping = await query(overlapSql, params);

  const overlapByRoom = new Map();
  for (const row of overlapping) {
    const key = String(row.room_id);
    const existing = overlapByRoom.get(key);
    if (!existing || row.status === "CHECKED_IN") {
      overlapByRoom.set(key, row);
    }
  }

  const currentRoom = rooms.find((r) => String(r.id) === String(booking.room_id));
  const bookingRoomTypeId = booking.room_type_id ?? currentRoom?.room_type_id ?? null;

  const summary = {
    total: 0,
    available: 0,
    reserved: 0,
    occupied: 0,
    cleaning: 0,
    maintenance: 0,
    unavailable: 0,
  };

  const enriched = rooms.map((r) => {
    const overlap = overlapByRoom.get(String(r.id));
    let dateStatus = "AVAILABLE";
    let isEligible = true;
    let unavailableReason = null;

    if (overlap) {
      if (overlap.status === "CHECKED_IN") {
        dateStatus = "OCCUPIED";
        unavailableReason = `Occupied by ${overlap.reference}`;
      } else {
        dateStatus = "RESERVED";
        unavailableReason = `Reserved for ${overlap.reference}`;
      }
      isEligible = false;
    } else if (r.status === "MAINTENANCE") {
      dateStatus = "MAINTENANCE";
      isEligible = false;
      unavailableReason = "Room is under maintenance";
    } else if (r.status === "UNAVAILABLE") {
      dateStatus = "UNAVAILABLE";
      isEligible = false;
      unavailableReason = "Room is unavailable";
    } else if (["CLEANING", "DIRTY", "INSPECTION"].includes(r.status)) {
      dateStatus = "CLEANING";
      isEligible = false;
      unavailableReason = `Room is ${displayLabel(r.status).toLowerCase()}`;
    } else if (Number(r.capacity) < Number(booking.guests)) {
      isEligible = false;
      unavailableReason = `Capacity (${r.capacity}) is below ${booking.guests} guests`;
    } else if (bookingRoomTypeId !== null && String(r.room_type_id) !== String(bookingRoomTypeId)) {
      isEligible = false;
      unavailableReason = `Different room type (${r.room_type_name})`;
    }

    summary.total += 1;
    summary[dateStatus.toLowerCase()] += 1;

    return {
      ...r,
      dateStatus,
      isEligible,
      unavailableReason,
    };
  });

  return { rooms: enriched, summary };
}

async function blockedRoomIds(checkIn, checkOut, excludeBookingId = null, conn = null) {
  const today = rules.todayIso();
  if (!database.isDatabaseAvailable) {
    const { DEMO_BOOKINGS } = require("../config/demoData");
    return DEMO_BOOKINGS.filter((b) => {
      if (excludeBookingId && Number(b.id) === Number(excludeBookingId)) return false;
      const overlapsActive = rules.BLOCKING_STATUSES.includes(b.status) && b.check_in < checkOut && b.check_out > checkIn;
      const liveStay = checkIn <= today && b.status === "CHECKED_IN";
      return overlapsActive || liveStay;
    }).map((b) => b.room_id);
  }
  const params = [...rules.BLOCKING_STATUSES, checkOut, checkIn];
  let cond = `(status IN (?, ?, ?) AND check_in < ? AND check_out > ?)`;
  if (checkIn <= today) {
    cond = `(${cond} OR status = 'CHECKED_IN')`;
  }
  let sql = `SELECT room_id FROM bookings WHERE ${cond}`;
  if (excludeBookingId) {
    sql += " AND id <> ?";
    params.push(excludeBookingId);
  }
  if (conn) sql += " FOR UPDATE";
  const rows = await query(sql, params, conn);
  return rows.map((r) => r.room_id);
}

async function availableRooms(checkIn, checkOut, guests = 1, roomTypeId = null, maxPrice = null) {
  const blocked = await blockedRoomIds(checkIn, checkOut);
  if (!database.isDatabaseAvailable) {
    const { getDemoRoomsWithTypes } = require("../config/demoData");
    const blockedSet = new Set(blocked.map(Number));
    return getDemoRoomsWithTypes()
      .filter((r) => {
        if (r.is_active === 0 || r.room_type_is_active === 0) return false;
        if (Number(r.room_type_capacity || 0) < Number(guests || 1)) return false;
        if (["MAINTENANCE", "UNAVAILABLE"].includes(r.status)) return false;
        if (blockedSet.has(Number(r.id))) return false;
        if (roomTypeId && Number(r.room_type_id) !== Number(roomTypeId)) return false;
        if (maxPrice !== null && maxPrice !== undefined && maxPrice !== "" && Number(r.room_type_price) > Number(maxPrice)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => Number(a.room_type_price) - Number(b.room_type_price) || String(a.number).localeCompare(String(b.number)));
  }
  const params = [guests];
  let sql = `
    SELECT r.*, rt.name AS room_type_name, rt.price AS room_type_price,
           rt.capacity AS room_type_capacity, rt.description AS room_type_description
    FROM rooms r
    JOIN room_types rt ON r.room_type_id = rt.id
    WHERE r.is_active = 1
      AND rt.is_active = 1
      AND rt.capacity >= ?
      AND r.status NOT IN ('MAINTENANCE', 'UNAVAILABLE', 'DIRTY', 'INSPECTION', 'CLEANING')
  `;
  if (blocked.length > 0) {
    sql += ` AND r.id NOT IN (${blocked.map(() => "?").join(",")})`;
    params.push(...blocked);
  }
  if (roomTypeId) {
    sql += " AND r.room_type_id = ?";
    params.push(roomTypeId);
  }
  if (maxPrice !== null && maxPrice !== undefined && maxPrice !== "") {
    sql += " AND rt.price <= ?";
    params.push(Number(maxPrice));
  }
  sql += " ORDER BY rt.price ASC, r.number ASC";
  return query(sql, params);
}

async function findOffer(code, checkIn, checkOut, conn = null) {
  const trimmed = String(code || "").trim();
  if (!trimmed) return null;
  const today = rules.todayIso();
  const offer = await queryOne(
    "SELECT * FROM offers WHERE LOWER(code) = LOWER(?) AND is_active = 1 AND valid_from <= ? AND valid_to >= ? LIMIT 1",
    [trimmed, today, today],
    conn
  );
  if (!offer) {
    throw new BookingError("That offer code is not valid today.");
  }
  if (rules.nightsBetween(checkIn, checkOut) < offer.min_nights) {
    throw new BookingError(`This offer needs at least ${offer.min_nights} nights.`);
  }
  return offer;
}

async function price(rate, checkIn, checkOut, discountPercent = 0, conn = null) {
  const s = await getSiteSettings(conn);
  return rules.quote(rate, checkIn, checkOut, {
    discountPercent,
    weekendSurcharge: Number(s.weekend_surcharge),
    gstThreshold: Number(s.gst_threshold),
    gstLow: Number(s.gst_low),
    gstHigh: Number(s.gst_high),
  });
}

async function lockRoom(roomId, checkIn, checkOut, guests, excludeBookingId = null, conn = null) {
  const room = await queryOne(
    `SELECT r.*, rt.name AS room_type_name, rt.price AS room_type_price,
            rt.capacity AS room_type_capacity, rt.is_active AS room_type_active
     FROM rooms r
     JOIN room_types rt ON r.room_type_id = rt.id
     WHERE r.id = ? FOR UPDATE`,
    [roomId],
    conn
  );
  if (!room) throw new BookingError("Room not found.");
  if (!room.is_active || !room.room_type_active || ["MAINTENANCE", "UNAVAILABLE", "DIRTY", "INSPECTION", "CLEANING"].includes(room.status)) {
    throw new BookingError("This room is not open for booking.");
  }
  if (!Number.isInteger(guests) || guests < 1 || guests > room.room_type_capacity) {
    throw new BookingError(`This room takes 1 to ${room.room_type_capacity} guests.`);
  }
  const blocked = await blockedRoomIds(checkIn, checkOut, excludeBookingId, conn);
  if (blocked.includes(room.id)) {
    throw new BookingError("Sorry, this room is already booked for some of those dates.");
  }
  return room;
}

async function markReserved(booking, conn = null) {
  const today = rules.todayIso();
  if (booking.status === "CONFIRMED" && booking.check_in <= today && today < booking.check_out) {
    await query("UPDATE rooms SET status = 'RESERVED' WHERE id = ? AND status = 'AVAILABLE'", [booking.room_id], conn);
  }
}

async function releaseReserved(roomId, conn = null) {
  const today = rules.todayIso();
  const stillDue = await queryOne(
    "SELECT id FROM bookings WHERE room_id = ? AND status = 'CONFIRMED' AND check_in <= ? AND check_out > ? LIMIT 1",
    [roomId, today, today],
    conn
  );
  if (!stillDue) {
    await query("UPDATE rooms SET status = 'AVAILABLE' WHERE id = ? AND status = 'RESERVED'", [roomId], conn);
  }
}

async function refreshReservations(conn = null) {
  const today = rules.todayIso();
  const dueRows = await query(
    "SELECT DISTINCT room_id FROM bookings WHERE status = 'CONFIRMED' AND check_in <= ? AND check_out > ?",
    [today, today],
    conn
  );
  const ids = dueRows.map((r) => r.room_id);
  if (ids.length > 0) {
    const placeholders = ids.map(() => "?").join(",");
    await query(`UPDATE rooms SET status = 'RESERVED' WHERE id IN (${placeholders}) AND status = 'AVAILABLE'`, ids, conn);
    await query(`UPDATE rooms SET status = 'AVAILABLE' WHERE status = 'RESERVED' AND id NOT IN (${placeholders})`, ids, conn);
  } else {
    await query("UPDATE rooms SET status = 'AVAILABLE' WHERE status = 'RESERVED'", [], conn);
  }
}

async function createBooking({
  customer,
  roomId,
  checkIn,
  checkOut,
  guests,
  actor,
  offerCode = "",
  specialRequests = "",
  guestName = "",
  guestMobile = "",
}) {
  if (actor?.role === "CUSTOMER") {
    if (String(actor.id) !== String(customer.id)) throw Object.assign(new Error("Unauthorized guest."), { status: 403 });
  } else assertCan(actor, "bookings.create", { department: "RECEPTION" });
  return withTransaction(async (conn) => {
    try {
      rules.validateStay(checkIn, checkOut, rules.todayIso());
    } catch (err) {
      throw new BookingError(err.message);
    }
    const room = await lockRoom(roomId, checkIn, checkOut, guests, null, conn);
    const offer = await findOffer(offerCode, checkIn, checkOut, conn);
    const percent = offer ? Number(offer.percent) : 0;
    const q = await price(room.room_type_price, checkIn, checkOut, percent, conn);
    const today = rules.todayIso();
    const ref = `TAJ-${today.slice(2, 4)}${today.slice(5, 7)}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

    const res = await query(
      `INSERT INTO bookings (
        reference, customer_id, room_id, check_in, check_out, guests, status,
        nightly_rate, nights, room_charge, discount, tax_rate, tax, total,
        offer_id, discount_percent, cancellation_fee, special_requests
      ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.00, ?)`,
      [
        ref,
        customer.id,
        room.id,
        checkIn,
        checkOut,
        guests,
        q.nightly_rate,
        q.nights,
        q.room_charge,
        q.discount,
        q.tax_rate,
        q.tax,
        q.total,
        offer ? offer.id : null,
        percent,
        String(specialRequests || "").slice(0, 500),
      ],
      conn
    );
    const bookingId = res.insertId;
    await query(
      "INSERT INTO booking_guests (booking_id, full_name, mobile) VALUES (?, ?, ?)",
      [bookingId, guestName || customer.full_name, guestMobile || customer.mobile || ""],
      conn
    );
    await logHistory(bookingId, actor.id, `Booking created for room ${room.number}`, conn);
    await notify(customer.id, `Booking ${ref} received and awaiting confirmation.`, conn);
    return queryOne("SELECT * FROM bookings WHERE id = ?", [bookingId], conn);
  });
}

async function modifyBooking(bookingId, { roomId, checkIn, checkOut, guests, actor }) {
  return withTransaction(async (conn) => {
    const booking = await queryOne(
      `SELECT b.*, r.number AS old_room_number, r.room_type_id AS old_room_type_id
       FROM bookings b JOIN rooms r ON b.room_id = r.id
       WHERE b.id = ? FOR UPDATE`,
      [bookingId],
      conn
    );
    if (!booking) throw new BookingError("Booking not found.");
    authorizeBooking(actor, booking, "bookings.update");
    if (!["PENDING", "CONFIRMED"].includes(booking.status)) {
      throw new BookingError("Only pending or confirmed bookings can be changed.");
    }
    if (actor.role === "CUSTOMER") {
      const s = await getSiteSettings(conn);
      if (rules.hoursUntilArrival(booking.check_in, new Date()) < s.modify_hours) {
        throw new BookingError(`Online changes close ${s.modify_hours} hours before arrival. Please contact us.`);
      }
    }
    try {
      if (checkIn !== booking.check_in) {
        rules.validateStay(checkIn, checkOut, rules.todayIso());
      } else {
        if (rules.nightsBetween(checkIn, checkOut) > rules.MAX_NIGHTS) throw new Error("Maximum stay is 30 nights.");
      }
    } catch (err) {
      throw new BookingError(err.message);
    }

    const oldRoomId = booking.room_id;
    const room = await lockRoom(roomId, checkIn, checkOut, guests, booking.id, conn);
    const rate = room.room_type_id === booking.old_room_type_id ? booking.nightly_rate : room.room_type_price;

    let percent = Number(booking.discount_percent);
    let offerId = booking.offer_id;
    if (offerId) {
      const offer = await queryOne("SELECT min_nights FROM offers WHERE id = ?", [offerId], conn);
      if (offer && rules.nightsBetween(checkIn, checkOut) < offer.min_nights) {
        percent = 0;
        offerId = null;
      }
    }

    const q = await price(rate, checkIn, checkOut, percent, conn);
    const summary = `Changed from room ${booking.old_room_number}, ${booking.check_in} to ${booking.check_out} into room ${room.number}, ${checkIn} to ${checkOut}`;

    await query(
      `UPDATE bookings
       SET room_id = ?, check_in = ?, check_out = ?, guests = ?, offer_id = ?, discount_percent = ?,
           nights = ?, nightly_rate = ?, room_charge = ?, discount = ?, tax_rate = ?, tax = ?, total = ?
       WHERE id = ?`,
      [
        room.id,
        checkIn,
        checkOut,
        guests,
        offerId,
        percent,
        q.nights,
        q.nightly_rate,
        q.room_charge,
        q.discount,
        q.tax_rate,
        q.tax,
        q.total,
        booking.id,
      ],
      conn
    );

    const updated = await queryOne("SELECT * FROM bookings WHERE id = ?", [booking.id], conn);
    await releaseReserved(oldRoomId, conn);
    await markReserved(updated, conn);
    await logHistory(booking.id, actor.id, summary, conn);
    await notify(booking.customer_id, `Booking ${booking.reference} was updated.`, conn);
    return updated;
  });
}

function assertTransition(oldStatus, newStatus) {
  if (!rules.canTransition(oldStatus, newStatus)) {
    throw new BookingError(`A ${displayLabel(oldStatus)} booking cannot move to ${displayLabel(newStatus)}.`);
  }
}

async function confirmBooking(bookingId, actor, existingConn = null, options = {}) {
  assertCan(actor, "bookings.confirm", { department: "RECEPTION" });
  const run = async (conn) => {
    const booking = await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [bookingId], conn);
    if (!booking) throw new BookingError("Booking not found.");
    assertTransition(booking.status, "CONFIRMED");

    let room = null;
    if (options && options.roomId) {
      room = await lockRoom(options.roomId, booking.check_in, booking.check_out, booking.guests, booking.id, conn);
      if (String(room.id) !== String(booking.room_id)) {
        await query("UPDATE bookings SET status = 'CONFIRMED', room_id = ? WHERE id = ?", [room.id, booking.id], conn);
        booking.room_id = room.id;
      } else {
        await query("UPDATE bookings SET status = 'CONFIRMED' WHERE id = ?", [booking.id], conn);
      }
    } else {
      await query("UPDATE bookings SET status = 'CONFIRMED' WHERE id = ?", [booking.id], conn);
      room = await queryOne("SELECT * FROM rooms WHERE id = ?", [booking.room_id], conn);
    }

    booking.status = "CONFIRMED";
    await markReserved(booking, conn);
    const note = options && options.note ? String(options.note).trim() : "";
    const historyMsg = options && options.roomId
      ? (note ? `Booking confirmed with Room ${room.number} (${note})` : `Booking confirmed with Room ${room.number}`)
      : (note ? `Booking confirmed (${note})` : "Booking confirmed");
    await logHistory(booking.id, actor.id, historyMsg, conn);
    const notifyMsg = options && options.roomId
      ? `Booking ${booking.reference} confirmed with Room ${room.number}.`
      : `Booking ${booking.reference} is confirmed.`;
    await notify(booking.customer_id, notifyMsg, conn);
    return booking;
  };
  return existingConn ? run(existingConn) : withTransaction(run);
}

async function rejectBooking(bookingId, actor, reason) {
  if (!can(actor, "bookings.confirm", { department: "RECEPTION" }) && !can(actor, "bookings.cancel", { department: "RECEPTION" })) {
    throw Object.assign(new Error("You do not have permission for this operation."), { status: 403 });
  }
  const trimmedReason = String(reason || "").trim();
  if (!trimmedReason) {
    throw new BookingError("Provide a reason for rejecting this booking.");
  }
  return withTransaction(async (conn) => {
    const booking = await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [bookingId], conn);
    if (!booking) throw new BookingError("Booking not found.");
    if (booking.status !== "PENDING") {
      throw new BookingError("Only pending bookings can be rejected.");
    }
    assertTransition(booking.status, "CANCELLED");

    await query(
      "UPDATE bookings SET status = 'CANCELLED', cancellation_fee = 0, cancelled_at = NOW(6) WHERE id = ?",
      [booking.id],
      conn
    );
    await query(
      "UPDATE service_orders SET status = 'CANCELLED' WHERE booking_id = ? AND status IN ('REQUESTED', 'IN_PROGRESS')",
      [booking.id],
      conn
    );
    await releaseReserved(booking.room_id, conn);
    await logHistory(booking.id, actor.id, `Booking rejected: ${trimmedReason}`, conn);
    await notify(booking.customer_id, `Booking ${booking.reference} was rejected. Reason: ${trimmedReason}`, conn);
    return queryOne("SELECT * FROM bookings WHERE id = ?", [booking.id], conn);
  });
}

async function reassignRoom(bookingId, newRoomId, actor, reason) {
  assertCan(actor, "bookings.update", { department: "RECEPTION" });
  const trimmedReason = String(reason || "").trim();
  if (!trimmedReason) {
    throw new BookingError("Provide a reason for reassigning the room.");
  }
  if (!newRoomId) {
    throw new BookingError("Select a valid room to reassign.");
  }
  return withTransaction(async (conn) => {
    const booking = await queryOne(
      `SELECT b.*, r.number AS old_room_number
       FROM bookings b
       JOIN rooms r ON b.room_id = r.id
       WHERE b.id = ? FOR UPDATE`,
      [bookingId],
      conn
    );
    if (!booking) throw new BookingError("Booking not found.");
    if (!["PENDING", "CONFIRMED", "CHECKED_IN"].includes(booking.status)) {
      throw new BookingError("Only active bookings can be reassigned.");
    }
    if (String(booking.room_id) === String(newRoomId)) {
      throw new BookingError("Booking is already assigned to this room.");
    }

    const oldRoomId = booking.room_id;
    const newRoom = await lockRoom(newRoomId, booking.check_in, booking.check_out, booking.guests, booking.id, conn);
    await query("UPDATE bookings SET room_id = ? WHERE id = ?", [newRoom.id, booking.id], conn);

    if (booking.status === "CHECKED_IN") {
      await query("UPDATE rooms SET status = 'AVAILABLE' WHERE id = ? AND status = 'OCCUPIED'", [oldRoomId], conn);
      await query("UPDATE rooms SET status = 'OCCUPIED' WHERE id = ?", [newRoom.id], conn);
    } else {
      await releaseReserved(oldRoomId, conn);
      booking.room_id = newRoom.id;
      await markReserved(booking, conn);
    }

    await logHistory(
      booking.id,
      actor.id,
      `Room reassigned from ${booking.old_room_number} to ${newRoom.number}: ${trimmedReason}`,
      conn
    );
    await notify(
      booking.customer_id,
      `Room for booking ${booking.reference} changed from ${booking.old_room_number} to ${newRoom.number}. Reason: ${trimmedReason}`,
      conn
    );
    return queryOne("SELECT * FROM bookings WHERE id = ?", [booking.id], conn);
  });
}

async function cancelBooking(bookingId, actor, waiveFee = false) {
  return withTransaction(async (conn) => {
    const booking = await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [bookingId], conn);
    if (!booking) throw new BookingError("Booking not found.");
    authorizeBooking(actor, booking, "bookings.cancel");
    if (waiveFee && !can(actor, "refunds.approve")) throw Object.assign(new Error("Fee waivers require refund approval permission."), { status: 403 });
    assertTransition(booking.status, "CANCELLED");

    const s = await getSiteSettings(conn);
    let fee = 0;
    const confirmedBefore = await queryOne(
      "SELECT id FROM booking_history WHERE booking_id = ? AND action LIKE 'Booking confirmed%' LIMIT 1",
      [booking.id],
      conn
    );
    if (!waiveFee && confirmedBefore) {
      fee = rules.cancellationFee(booking.total, booking.check_in, new Date(), {
        freeHours: s.free_cancel_hours,
        feePercent: Number(s.cancel_fee_percent),
      });
    }

    await query(
      "UPDATE bookings SET status = 'CANCELLED', cancellation_fee = ?, cancelled_at = NOW(6) WHERE id = ?",
      [fee, booking.id],
      conn
    );
    await query(
      "UPDATE service_orders SET status = 'CANCELLED' WHERE booking_id = ? AND status IN ('REQUESTED', 'IN_PROGRESS')",
      [booking.id],
      conn
    );
    await releaseReserved(booking.room_id, conn);
    await logHistory(booking.id, actor.id, `Booking cancelled; fee ${rules.inr(fee)}`, conn);
    await notify(booking.customer_id, `Booking ${booking.reference} cancelled. Fee: ${rules.inr(fee)}.`, conn);
    return queryOne("SELECT * FROM bookings WHERE id = ?", [booking.id], conn);
  });
}

async function checkIn(bookingId, actor, checks = {}) {
  assertCan(actor, "guests.checkin", { department: "RECEPTION" });
  if (checks && checks.requireExplicit === true) {
    if (!(checks.identityVerified && checks.roomReady && checks.occupancyVerified)) {
      throw new BookingError("Complete all check-in verification checks (identity, room readiness, and occupancy) before checking in.");
    }
  }
  return withTransaction(async (conn) => {
    const booking = await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [bookingId], conn);
    if (!booking) throw new BookingError("Booking not found.");
    const room = await queryOne("SELECT * FROM rooms WHERE id = ? FOR UPDATE", [booking.room_id], conn);
    if (!room) throw new BookingError("Room not found.");
    const today = rules.todayIso();
    if (!(booking.check_in <= today && today < booking.check_out)) {
      throw new BookingError("Check-in is only possible during the booked dates.");
    }
    if (["CLEANING", "MAINTENANCE", "UNAVAILABLE", "DIRTY", "INSPECTION"].includes(room.status) || !["AVAILABLE", "RESERVED"].includes(room.status)) {
      throw new BookingError(`Room ${room.number} is ${displayLabel(room.status)}; it is not ready.`);
    }
    assertTransition(booking.status, "CHECKED_IN");
    await query("UPDATE bookings SET status = 'CHECKED_IN' WHERE id = ?", [booking.id], conn);
    await query("UPDATE rooms SET status = 'OCCUPIED' WHERE id = ?", [room.id], conn);
    await query("INSERT INTO checkins (booking_id, staff_id) VALUES (?, ?)", [booking.id, actor.id], conn);
    await logHistory(booking.id, actor.id, "Guest checked in", conn);
    await notify(booking.customer_id, `Welcome! You are checked in to Room ${room.number} for booking ${booking.reference}.`, conn);
    return queryOne("SELECT * FROM bookings WHERE id = ?", [booking.id], conn);
  });
}

async function checkOut(bookingId, actor, allowDue = false) {
  assertCan(actor, "guests.checkout", { department: "RECEPTION" });
  if (allowDue && !can(actor, "refunds.approve")) throw Object.assign(new Error("Outstanding balance override requires accounts approval."), { status: 403 });
  return withTransaction(async (conn) => {
    const booking = await queryOne("SELECT * FROM bookings WHERE id = ? FOR UPDATE", [bookingId], conn);
    if (!booking) throw new BookingError("Booking not found.");
    const room = await queryOne("SELECT * FROM rooms WHERE id = ? FOR UPDATE", [booking.room_id], conn);
    assertTransition(booking.status, "CHECKED_OUT");

    const openOrders = await queryOne(
      "SELECT id FROM service_orders WHERE booking_id = ? AND status IN ('REQUESTED', 'IN_PROGRESS') LIMIT 1",
      [booking.id],
      conn
    );
    if (openOrders) {
      throw new BookingError("Close all open service requests before check-out.");
    }
    const kitchenOrders = await queryOne("SELECT id FROM restaurant_orders WHERE booking_id = ? AND status IN ('REQUESTED', 'ACCEPTED', 'PREPARING', 'READY') LIMIT 1", [booking.id], conn);
    if (kitchenOrders) throw new BookingError("Complete or cancel restaurant orders before check-out.");
    const stmt = await billingService.statement(booking, conn);
    if (stmt.balance > 0 && !allowDue) {
      throw new BookingError(`Collect the pending balance of ${rules.inr(stmt.balance)} before check-out.`);
    }

    await query("UPDATE bookings SET status = 'CHECKED_OUT' WHERE id = ?", [booking.id], conn);
    await query("UPDATE rooms SET status = 'DIRTY' WHERE id = ?", [room.id], conn);
    await query("INSERT INTO checkouts (booking_id, staff_id) VALUES (?, ?)", [booking.id, actor.id], conn);
    await query(
      "INSERT INTO tasks (kind, room_id, title, details, priority, status) VALUES ('HOUSEKEEPING', ?, ?, '', 'HIGH', 'OPEN')",
      [room.id, `Clean room ${room.number}`],
      conn
    );
    await billingService.issueInvoice(booking, conn);
    await logHistory(booking.id, actor.id, "Guest checked out; room sent to cleaning", conn);
    await notify(booking.customer_id, `Thank you for staying. Your invoice for ${booking.reference} is ready.`, conn);
    return queryOne("SELECT * FROM bookings WHERE id = ?", [booking.id], conn);
  });
}

async function setRoomStatus(roomId, status, actor) {
  assertCan(actor, "rooms.update", { department: "RECEPTION" });
  return withTransaction(async (conn) => {
    const room = await queryOne("SELECT * FROM rooms WHERE id = ? FOR UPDATE", [roomId], conn);
    if (!room) throw new BookingError("Room not found.");
    if (!STAFF_ROOM_STATUSES.includes(status)) {
      throw new BookingError("Occupied and Reserved are set by check-in and booking workflows.");
    }
    const occupied = await queryOne(
      "SELECT id FROM bookings WHERE room_id = ? AND status = 'CHECKED_IN' LIMIT 1",
      [room.id],
      conn
    );
    if (occupied) {
      throw new BookingError("A guest is checked in to this room. Check them out first.");
    }
    if (status === "AVAILABLE") {
      const unfinished = await queryOne("SELECT id FROM tasks WHERE room_id = ? AND kind IN ('HOUSEKEEPING', 'MAINTENANCE') AND status <> 'INSPECTED' LIMIT 1", [room.id], conn);
      if (unfinished) throw new BookingError("Inspect and approve all housekeeping and maintenance tasks before releasing this room.");
    }
    await query("UPDATE rooms SET status = ? WHERE id = ?", [status, room.id], conn);
    if (status === "AVAILABLE") {
      await query(
        "UPDATE tasks SET status = 'DONE' WHERE room_id = ? AND kind = 'HOUSEKEEPING' AND status <> 'DONE'",
        [room.id],
        conn
      );
      await refreshReservations(conn);
    }
    return queryOne("SELECT * FROM rooms WHERE id = ?", [room.id], conn);
  });
}

module.exports = {
  BookingError,
  logHistory,
  getRoomInventoryForBooking,
  blockedRoomIds,
  availableRooms,
  findOffer,
  price,
  createBooking,
  modifyBooking,
  refreshReservations,
  confirmBooking,
  rejectBooking,
  reassignRoom,
  cancelBooking,
  checkIn,
  checkOut,
  setRoomStatus,
};
