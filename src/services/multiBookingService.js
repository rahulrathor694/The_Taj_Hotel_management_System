const crypto = require("crypto");
const { query, queryOne, withTransaction } = require("../config/database");
const bookingService = require("./bookingService");
const rules = require("./rulesService");
const { parsePositiveInt, cleanMobile } = require("../utils/validators");
const { notify } = require("./auditService");

class MultiBookingError extends Error {
  constructor(message, status = 400) { super(message); this.name = "MultiBookingError"; this.status = status; }
}

function normalizeSelection(input) {
  const ids = [].concat(input.roomIds || []).map(parsePositiveInt);
  if (!ids.length || ids.length > 6 || ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    throw new MultiBookingError("Select between one and six different rooms.");
  }
  ids.sort((a, b) => a - b);
  const guests = parsePositiveInt(input.guestsPerRoom);
  if (!guests || guests > 10) throw new MultiBookingError("Enter between one and ten guests for each room.");
  const checkIn = String(input.checkIn || "").trim();
  const checkOut = String(input.checkOut || "").trim();
  try { rules.validateStay(checkIn, checkOut); } catch (err) { throw new MultiBookingError(err.message); }
  const guestName = String(input.guestName || "").trim();
  if (!guestName || guestName.length > 120) throw new MultiBookingError("Enter the lead guest's name, up to 120 characters.");
  let guestMobile;
  try { guestMobile = cleanMobile(input.guestMobile); } catch (err) { throw new MultiBookingError(err.message); }
  return {
    roomIds: ids, checkIn, checkOut, guestsPerRoom: guests, guestName, guestMobile,
    offerCode: String(input.offerCode || "").trim().toUpperCase().slice(0, 20),
    specialRequests: String(input.specialRequests || "").trim().slice(0, 500),
  };
}

async function quoteSelection(input) {
  const selection = normalizeSelection(input);
  const rooms = await bookingService.availableRooms(selection.checkIn, selection.checkOut, selection.guestsPerRoom);
  const selectedRooms = selection.roomIds.map((id) => rooms.find((r) => String(r.id) === String(id)));
  if (selectedRooms.some((room) => !room)) throw new MultiBookingError("One of the selected rooms is no longer available. Search again to choose your rooms.", 409);
  let offer;
  try { offer = await bookingService.findOffer(selection.offerCode, selection.checkIn, selection.checkOut); }
  catch (err) { throw new MultiBookingError(err.message); }
  const rows = [];
  let totalMinor = 0;
  for (const room of selectedRooms) {
    const quote = await bookingService.price(room.room_type_price, selection.checkIn, selection.checkOut, offer ? Number(offer.percent) : 0);
    rows.push({ room, quote });
    totalMinor += rules.toPaise(quote.total);
  }
  return { selection, rows, total: rules.fromPaise(totalMinor) };
}

async function loadGroup(groupId, customerId, conn = null) {
  const id = parsePositiveInt(groupId);
  if (!id) return null;
  const group = await queryOne("SELECT * FROM reservation_groups WHERE id = ? AND customer_id = ?", [id, customerId], conn);
  if (!group) return null;
  const bookings = await query(`SELECT b.*, r.number AS room_number, rt.name AS room_type_name
    FROM group_bookings gb JOIN bookings b ON gb.booking_id = b.id
    JOIN rooms r ON b.room_id = r.id JOIN room_types rt ON r.room_type_id = rt.id
    WHERE gb.group_id = ? AND b.customer_id = ? ORDER BY r.number`, [group.id, customerId], conn);
  return { group, bookings };
}

async function createMultiBooking(input) {
  const { customer, actor } = input;
  if (!customer?.is_active || actor?.role !== "CUSTOMER" || String(actor.id) !== String(customer.id)) {
    throw new MultiBookingError("Only an active guest can reserve rooms for their own account.", 403);
  }
  const selection = normalizeSelection(input);
  const key = String(input.idempotencyKey || "");
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(key)) throw new MultiBookingError("Reload the reservation page before submitting.");
  let expectedMinor;
  try { expectedMinor = rules.toPaise(input.expectedTotal); } catch { throw new MultiBookingError("Review your selected rooms before reserving."); }
  if (expectedMinor <= 0) throw new MultiBookingError("Review the stay total before reserving.");
  const requestHash = crypto.createHash("sha256").update(JSON.stringify({ ...selection, expectedMinor })).digest("hex");
  return withTransaction(async (conn) => {
    // Serializes retry keys for this customer. Room locks are acquired in ascending order below.
    const currentUser = await queryOne("SELECT id, role, is_active FROM users WHERE id = ? FOR UPDATE", [customer.id], conn);
    if (!currentUser?.is_active || currentUser.role !== "CUSTOMER") throw new MultiBookingError("Your account is not available for reservations.", 403);
    const previous = await queryOne("SELECT * FROM reservation_groups WHERE customer_id = ? AND idempotency_key = ?", [customer.id, key], conn);
    if (previous) {
      if (previous.request_hash !== requestHash) throw new MultiBookingError("This request was already used for different reservation details. Start a new search.", 409);
      const existing = await loadGroup(previous.id, customer.id, conn);
      return { ...existing, replayed: true };
    }
    const groupReference = `STAY-${crypto.randomBytes(8).toString("hex").toUpperCase()}`;
    const groupResult = await query(`INSERT INTO reservation_groups
      (reference, customer_id, idempotency_key, request_hash, check_in, check_out, guests_per_room)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, [groupReference, customer.id, key, requestHash, selection.checkIn, selection.checkOut, selection.guestsPerRoom], conn);
    let actualMinor = 0;
    for (const roomId of selection.roomIds) {
      let booking;
      try {
        booking = await bookingService.createBooking({
          customer, actor, roomId, checkIn: selection.checkIn, checkOut: selection.checkOut,
          guests: selection.guestsPerRoom, guestName: selection.guestName,
          guestMobile: selection.guestMobile, offerCode: selection.offerCode, specialRequests: selection.specialRequests,
        }, conn);
      } catch (err) {
        if (err instanceof bookingService.BookingError) throw new MultiBookingError(err.message, 409);
        throw err;
      }
      actualMinor += rules.toPaise(booking.total);
      await query("INSERT INTO group_bookings (group_id, booking_id) VALUES (?, ?)", [groupResult.insertId, booking.id], conn);
    }
    // No partially accepted selection or silently changed price is committed.
    if (actualMinor !== expectedMinor) throw new MultiBookingError("The stay price has changed. Review the updated quote before reserving.", 409);
    await notify(customer.id, `${groupReference}: ${selection.roomIds.length} room reservation(s) received. Pay cash at the hotel; no payment has been collected.`, conn);
    return { ...(await loadGroup(groupResult.insertId, customer.id, conn)), replayed: false };
  });
}

module.exports = { MultiBookingError, normalizeSelection, quoteSelection, loadGroup, createMultiBooking };
