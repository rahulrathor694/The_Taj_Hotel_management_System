// Frontend-only fallback content used when no database is configured.
// It keeps `npm run dev` usable for UI work without seeding PostgreSQL/MySQL.
const DEMO_ROOM_TYPES = [
  {
    id: 1,
    name: "Standard Room",
    slug: "standard",
    description: "A calm, elegant room with modern comforts and a queen bed.",
    price: 6500,
    capacity: 2,
    size_sqm: 28,
    bed_type: "Queen",
    cover: { image: "/img/standard.jpg", caption: "Standard Room" },
    images: [
      { image: "/img/standard.jpg", caption: "Heritage Queen Bedroom" },
      { image: "/img/standard-bath.jpg", caption: "Sandstone En-suite Bathroom" },
    ],
    amenities: ["Wi-Fi", "Air conditioning", "Breakfast optional"],
  },
  {
    id: 2,
    name: "Deluxe Room",
    slug: "deluxe",
    description: "More space, refined interiors and an upgraded bathroom.",
    price: 9500,
    capacity: 3,
    size_sqm: 36,
    bed_type: "King",
    cover: { image: "/img/deluxe.jpg", caption: "Deluxe Room" },
    images: [
      { image: "/img/deluxe.jpg", caption: "Deluxe Heritage King Room" },
      { image: "/img/deluxe-bath.jpg", caption: "Sandstone En-suite Bathroom" },
    ],
    amenities: ["Wi-Fi", "Mini bar", "Breakfast included"],
  },
  {
    id: 3,
    name: "Premium Room",
    slug: "premium",
    description: "A spacious premium stay with lounge access and city views.",
    price: 13500,
    capacity: 3,
    size_sqm: 44,
    bed_type: "King",
    cover: { image: "/img/premium.jpg", caption: "Premium Room" },
    images: [
      { image: "/img/premium.jpg", caption: "Premium Jharokha Suite" },
      { image: "/img/premium-bath.jpg", caption: "Sandstone En-suite Bathroom" },
    ],
    amenities: ["Wi-Fi", "Lounge access", "Bathtub"],
  },
  {
    id: 4,
    name: "Family Suite",
    slug: "family",
    description: "Two bedrooms and a living area for a comfortable family stay.",
    price: 18500,
    capacity: 5,
    size_sqm: 62,
    bed_type: "King + Twin",
    cover: { image: "/img/family.jpg", caption: "Family Suite" },
    images: [
      { image: "/img/family.jpg", caption: "Master Bedroom & Living Lounge" },
      { image: "/img/family-twin.jpg", caption: "Adjoining Twin Bedroom" },
      { image: "/img/family-bath.jpg", caption: "Sandstone En-suite Bathroom" },
    ],
    amenities: ["Wi-Fi", "Kitchenette", "Breakfast included"],
  },
  {
    id: 5,
    name: "Royal Suite",
    slug: "suite",
    description: "A signature suite with a separate living room and butler service.",
    price: 28000,
    capacity: 4,
    size_sqm: 88,
    bed_type: "King",
    cover: { image: "/img/suite.jpg", caption: "Royal Suite" },
    images: [
      { image: "/img/suite.jpg", caption: "Royal Heritage Suite & Salon" },
      { image: "/img/suite-bath.jpg", caption: "Sandstone En-suite Bathroom" },
    ],
    amenities: ["Wi-Fi", "Butler service", "Private dining"],
  },
];

const DEMO_GALLERY = [
  { id: 1, section: "DINING", title: "The Verandah Restaurant", text: "Regional Rajasthani and contemporary Indian cuisine served beneath carved sandstone arches.", image: "/img/dining-photo.jpg", position: 1 },
  { id: 2, section: "DINING", title: "Lakeside Candlelit Dining", text: "Intimate lakeside terrace dining curated by our executive chef at twilight.", image: "/img/lakeside-dining.jpg", position: 2 },
  { id: 3, section: "BANQUET", title: "Grand Darbar Banquet Hall", text: "Crystal chandelier heritage hall for royal receptions, galas and conferences.", image: "/img/banquet-photo.jpg", position: 3 },
  { id: 4, section: "BANQUET", title: "Royal Wedding & Event Lawn", text: "Bespoke outdoor celebration lawn framed by palace lights and floral mandaps.", image: "/img/wedding-lawn.jpg", position: 4 },
  { id: 5, section: "FACILITY", title: "Courtyard Swimming Pool", text: "Turquoise courtyard swimming pool with sun loungers and poolside service.", image: "/img/pool-photo.jpg", position: 5 },
  { id: 6, section: "FACILITY", title: "Wellness & Fitness Studio", text: "Arched heritage gym overlooking the courtyard with modern cardio and strength equipment.", image: "/img/gym-photo.jpg", position: 6 },
  { id: 7, section: "FACILITY", title: "Valet & Arrival Porch", text: "Covered heritage porte-cochere with 24/7 concierge and valet service.", image: "/img/parking-photo.jpg", position: 7 },
  { id: 8, section: "GALLERY", title: "Sandstone Fountain Courtyard", text: "Golden carved stone arches and lotus fountain at the heart of the palace.", image: "/img/courtyard-photo.jpg", position: 8 },
  { id: 9, section: "GALLERY", title: "Palace Facade at Dusk", text: "Illuminated jharokhas, domes and reflecting pools at blue hour.", image: "/img/palace-dusk.jpg", position: 9 },
];

const DEMO_REVIEWS = [
  { id: 1, booking_id: 1000, customer_id: 9006, kind: "HOTEL", room_type_name: "Royal Suite", room_number: "501", rating: 5, comment: "Warm hospitality and a beautifully maintained property.", response: "", is_published: 1, customer_name: "Aarav S.", created_at: "2026-10-12" },
  { id: 2, booking_id: 1000, customer_id: 9006, kind: "ROOM", room_type_name: "Deluxe Room", room_number: "201", rating: 5, comment: "The room was spacious and the breakfast was excellent.", response: "", is_published: 1, customer_name: "Meera P.", created_at: "2026-09-28" },
  { id: 3, booking_id: 1000, customer_id: 9006, kind: "HOTEL", room_type_name: "Standard Room", room_number: "101", rating: 4, comment: "Quiet, comfortable and close to the city centre.", response: "", is_published: 1, customer_name: "Rohan G.", created_at: "2026-08-15" },
];

const DEMO_OFFERS = [
  { id: 1, title: "Weekend Escape", code: "WEEKEND15", percent: 15, min_nights: 1, description: "Save 15% on weekend stays.", discount_type: "PERCENT", discount_value: 15, valid_from: "2026-01-01", valid_to: "2027-12-31", is_active: 1 },
];

const DEMO_FAQS = [
  { id: 1, position: 1, question: "What time is check-in?", answer: "Check-in is from 2:00 PM and check-out is by 11:00 AM." },
  { id: 2, position: 2, question: "Is breakfast included?", answer: "Breakfast is included with Deluxe, Premium and Suite rooms." },
  { id: 3, position: 3, question: "Can I cancel a booking?", answer: "Yes, cancel from your bookings page before check-in, subject to the cancellation policy." },
];

const DEMO_ROOMS = [
  { id: 101, number: "101", floor: 1, room_type_id: 1, status: "AVAILABLE", is_active: 1 },
  { id: 102, number: "102", floor: 1, room_type_id: 1, status: "AVAILABLE", is_active: 1 },
  { id: 201, number: "201", floor: 2, room_type_id: 2, status: "AVAILABLE", is_active: 1 },
  { id: 202, number: "202", floor: 2, room_type_id: 2, status: "AVAILABLE", is_active: 1 },
  { id: 301, number: "301", floor: 3, room_type_id: 3, status: "AVAILABLE", is_active: 1 },
  { id: 302, number: "302", floor: 3, room_type_id: 3, status: "AVAILABLE", is_active: 1 },
  { id: 401, number: "401", floor: 4, room_type_id: 4, status: "AVAILABLE", is_active: 1 },
  { id: 402, number: "402", floor: 4, room_type_id: 4, status: "AVAILABLE", is_active: 1 },
  { id: 501, number: "501", floor: 5, room_type_id: 5, status: "AVAILABLE", is_active: 1 },
  { id: 502, number: "502", floor: 5, room_type_id: 5, status: "AVAILABLE", is_active: 1 },
];

const DEMO_PASSWORD = "Taj@Demo2026";

const DEMO_USERS = [
  {
    id: 9001,
    email: "admin@thetaj.example",
    full_name: "Aditi Sharma",
    mobile: "9000000001",
    role: "ADMIN",
    is_active: 1,
    avatar_url: "",
    animation_url: "",
    animation_preset: "aurora-gold",
  },
  {
    id: 9002,
    email: "reception@thetaj.example",
    full_name: "Rahul Verma",
    mobile: "9000000002",
    role: "STAFF",
    is_active: 1,
    avatar_url: "",
    animation_url: "",
    animation_preset: "aurora-gold",
    staffProfile: {
      department: "RECEPTION",
      designation: "Reception executive",
      permissions: ["view_bookings", "checkin_checkout", "update_room_status", "complaints", "service_requests", "manage_payments"],
    },
  },
  {
    id: 9003,
    email: "housekeeping@thetaj.example",
    full_name: "Meena Kumari",
    mobile: "9000000003",
    role: "STAFF",
    is_active: 1,
    avatar_url: "",
    animation_url: "",
    animation_preset: "aurora-gold",
    staffProfile: { department: "HOUSEKEEPING", designation: "Housekeeping executive", permissions: ["housekeeping"] },
  },
  {
    id: 9004,
    email: "maintenance@thetaj.example",
    full_name: "Imran Khan",
    mobile: "9000000004",
    role: "STAFF",
    is_active: 1,
    avatar_url: "",
    animation_url: "",
    animation_preset: "aurora-gold",
    staffProfile: { department: "MAINTENANCE", designation: "Maintenance executive", permissions: ["maintenance"] },
  },
  {
    id: 9005,
    email: "accounts@thetaj.example",
    full_name: "Neha Iyer",
    mobile: "9000000005",
    role: "STAFF",
    is_active: 1,
    avatar_url: "",
    animation_url: "",
    animation_preset: "aurora-gold",
    staffProfile: { department: "ACCOUNTS", designation: "Accounts executive", permissions: ["view_bookings", "manage_payments", "view_reports"] },
  },
  {
    id: 9006,
    email: "guest@thetaj.example",
    full_name: "Priya Nair",
    mobile: "9000000006",
    role: "CUSTOMER",
    is_active: 1,
    avatar_url: "",
    animation_url: "",
    animation_preset: "aurora-gold",
  },
];

const DEMO_BOOKINGS = [
  {
    id: 1000,
    reference: "TAJ-1000",
    customer_id: 9006,
    customer_name: "Priya Nair",
    customer_email: "guest@thetaj.example",
    customer_mobile: "9000000006",
    room_id: 302,
    room_number: "302",
    room_type_id: 3,
    room_type_name: "Premium Room",
    check_in: "2026-12-03",
    check_out: "2026-12-05",
    guests: 2,
    nights: 2,
    room_charge: 27000,
    discount: 0,
    tax: 4860,
    total: 31860,
    cancellation_fee: 0,
    status: "CONFIRMED",
    guest_name: "Priya Nair",
    guest_mobile: "9000000006",
    special_requests: "Early courtyard tea service",
    created_at: "2026-12-02T14:30:00.000Z",
    history: [
      { actor_name: "Priya Nair", action: "Booking created", created_at: "2026-12-02T14:30:00.000Z" },
      { actor_name: "Aditi Sharma", action: "Booking confirmed", created_at: "2026-12-02T15:00:00.000Z" },
    ],
  },
];

const DEMO_PAYMENTS = [
  {
    id: 500,
    booking_id: 1000,
    booking_reference: "TAJ-1000",
    customer_name: "Priya Nair",
    amount: 31860,
    method: "UPI",
    status: "SUCCESS",
    reference: "tajdemo01@upi",
    verified_at: "2026-12-02T15:00:00.000Z",
    created_at: "2026-12-02T14:35:00.000Z",
  },
];

function getDemoRoomsWithTypes() {
  const typeMap = new Map(DEMO_ROOM_TYPES.map((rt) => [rt.id, rt]));
  return DEMO_ROOMS.map((r) => {
    const rt = typeMap.get(r.room_type_id);
    return {
      ...r,
      room_type_name: rt ? rt.name : "",
      room_type_price: rt ? rt.price : 0,
      room_type_capacity: rt ? rt.capacity : 2,
    };
  });
}

function applyDemoBookingAction(booking, action, actor, opts = {}) {
  const now = new Date().toISOString();
  const room = DEMO_ROOMS.find((r) => r.id === booking.room_id);
  if (!Array.isArray(booking.history)) booking.history = [];
  if (action === "confirm") {
    booking.status = "CONFIRMED";
    booking.history.push({ actor_name: actor?.full_name || "Staff", action: "Confirmed booking", created_at: now });
  } else if (action === "checkin") {
    booking.status = "CHECKED_IN";
    if (room) room.status = "OCCUPIED";
    booking.history.push({ actor_name: actor?.full_name || "Staff", action: "Checked in guest", created_at: now });
  } else if (action === "checkout") {
    booking.status = "CHECKED_OUT";
    if (room) room.status = "CLEANING";
    booking.history.push({ actor_name: actor?.full_name || "Staff", action: "Checked out guest", created_at: now });
  } else if (action === "cancel") {
    booking.status = "CANCELLED";
    booking.cancellation_fee = opts.waive ? 0 : Number(booking.cancellation_fee || 0);
    booking.cancelled_at = now;
    if (room && room.status === "RESERVED") room.status = "AVAILABLE";
    booking.history.push({ actor_name: actor?.full_name || "Staff", action: "Cancelled booking", created_at: now });
  }
  return booking;
}

async function createDemoBooking({ customer, roomId, checkIn, checkOut, guests, offerCode = "", specialRequests = "", guestName = "", guestMobile = "" }) {
  const rules = require("../services/rulesService");
  const bookingService = require("../services/bookingService");
  const rooms = getDemoRoomsWithTypes();
  const room = rooms.find((r) => r.id === Number(roomId) && r.is_active);
  if (!room) throw new bookingService.BookingError("Room not found.");
  if (guests < 1 || guests > room.room_type_capacity) {
    throw new bookingService.BookingError(`This room takes 1 to ${room.room_type_capacity} guests.`);
  }
  const overlapping = DEMO_BOOKINGS.some(
    (b) =>
      b.room_id === room.id &&
      rules.BLOCKING_STATUSES.includes(b.status) &&
      rules.overlaps(b.check_in, b.check_out, checkIn, checkOut)
  );
  if (overlapping) {
    throw new bookingService.BookingError("Sorry, this room is already booked for those dates.");
  }

  let discountPercent = 0;
  const baseQuote = await bookingService.price(room.room_type_price, checkIn, checkOut);
  if (offerCode) {
    const offer = DEMO_OFFERS.find((o) => o.code.toLowerCase() === String(offerCode).trim().toLowerCase());
    if (!offer) throw new bookingService.BookingError("That offer code is not valid today.");
    if (baseQuote.nights < Number(offer.min_nights || 1)) {
      throw new bookingService.BookingError(`This offer needs at least ${offer.min_nights} nights.`);
    }
    discountPercent = Number(offer.discount_value || offer.percent || 0);
  }
  const finalQuote = await bookingService.price(room.room_type_price, checkIn, checkOut, discountPercent);
  const id = DEMO_BOOKINGS.reduce((max, b) => Math.max(max, b.id), 1000) + 1;
  const now = new Date().toISOString();
  const obj = {
    id,
    reference: `TAJ-${id}`,
    customer_id: customer.id,
    customer_name: customer.full_name,
    customer_email: customer.email,
    customer_mobile: customer.mobile,
    room_id: room.id,
    room_number: room.number,
    room_type_id: room.room_type_id,
    room_type_name: room.room_type_name,
    check_in: checkIn,
    check_out: checkOut,
    guests,
    nights: finalQuote.nights,
    room_charge: finalQuote.room_charge,
    discount: finalQuote.discount,
    tax: finalQuote.tax,
    total: finalQuote.total,
    cancellation_fee: 0,
    status: "PENDING",
    guest_name: guestName || customer.full_name,
    guest_mobile: guestMobile || customer.mobile,
    special_requests: specialRequests,
    created_at: now,
    history: [{ actor_name: customer.full_name, action: "Booking created", created_at: now }],
  };
  DEMO_BOOKINGS.unshift(obj);
  return obj;
}

const DEMO_AMENITIES = [
  { id: 1, name: "Wi-Fi" },
  { id: 2, name: "Air conditioning" },
  { id: 3, name: "Breakfast optional" },
  { id: 4, name: "Mini bar" },
  { id: 5, name: "Breakfast included" },
  { id: 6, name: "Lounge access" },
  { id: 7, name: "Bathtub" },
  { id: 8, name: "Kitchenette" },
  { id: 9, name: "Butler service" },
  { id: 10, name: "Private dining" },
];

const DEMO_SERVICES = [
  { id: 1, name: "Breakfast buffet", price: 450, is_active: 1 },
  { id: 2, name: "Airport pickup", price: 1200, is_active: 1 },
  { id: 3, name: "Laundry", price: 300, is_active: 1 },
  { id: 4, name: "Extra bed", price: 800, is_active: 1 },
];

const DEMO_SUPPLIERS = [{ id: 1, name: "Udaipur Hotel Supplies", mobile: "9000000010", email: "supplies@thetaj.example" }];
const DEMO_INVENTORY = [
  { id: 1, name: "Bath towels", unit: "pcs", quantity: 80, reorder_level: 30, supplier_id: 1, supplier_name: "Udaipur Hotel Supplies" },
  { id: 2, name: "Bed sheets", unit: "pcs", quantity: 90, reorder_level: 40, supplier_id: 1, supplier_name: "Udaipur Hotel Supplies" },
];
const DEMO_EXPENSE_CATEGORIES = [
  { id: 1, name: "Utilities" },
  { id: 2, name: "Repairs" },
];
const DEMO_EXPENSES = [];
const DEMO_STOCK = [];
const DEMO_TASKS = [
  {
    id: 1,
    kind: "HOUSEKEEPING",
    title: "Turndown & linen refresh",
    details: "Prepare fresh towels and evening turndown service.",
    room_id: 302,
    room_number: "302",
    assigned_to_id: 9003,
    assigned_name: "Meena Kumari",
    priority: "NORMAL",
    status: "OPEN",
    created_at: "2026-12-03T08:30:00.000Z",
  },
  {
    id: 2,
    kind: "MAINTENANCE",
    title: "Check balcony latch & AC thermostat",
    details: "Routine pre-arrival inspection.",
    room_id: 201,
    room_number: "201",
    assigned_to_id: 9004,
    assigned_name: "Imran Khan",
    priority: "HIGH",
    status: "IN_PROGRESS",
    created_at: "2026-12-03T09:00:00.000Z",
  },
];

function buildDemoRoomImages() {
  const rows = [];
  let idx = 1;
  for (const rt of DEMO_ROOM_TYPES) {
    let pos = 1;
    for (const img of rt.images || []) {
      rows.push({
        id: idx++,
        room_type_id: rt.id,
        room_type_name: rt.name,
        image: String(img.image || "").replace(/^\/img\//, "rooms/"),
        caption: img.caption || rt.name,
        position: pos++,
      });
    }
  }
  return rows;
}
const DEMO_ROOM_IMAGES = buildDemoRoomImages();

function getDemoCrudStore(slug) {
  const stores = {
    rooms: DEMO_ROOMS,
    "room-types": DEMO_ROOM_TYPES,
    "room-images": DEMO_ROOM_IMAGES,
    amenities: DEMO_AMENITIES,
    offers: DEMO_OFFERS,
    services: DEMO_SERVICES,
    tasks: DEMO_TASKS,
    suppliers: DEMO_SUPPLIERS,
    inventory: DEMO_INVENTORY,
    stock: DEMO_STOCK,
    "expense-categories": DEMO_EXPENSE_CATEGORIES,
    expenses: DEMO_EXPENSES,
    gallery: DEMO_GALLERY,
    faqs: DEMO_FAQS,
  };
  return stores[slug] || null;
}

function getDemoCrudList(slug) {
  if (slug === "rooms") return getDemoRoomsWithTypes();
  if (slug === "room-types") {
    return DEMO_ROOM_TYPES.map((rt) => ({ ...rt, is_active: rt.is_active === undefined ? 1 : rt.is_active }));
  }
  if (slug === "gallery") {
    return DEMO_GALLERY.map((g) => ({ ...g, is_active: g.is_active === undefined ? 1 : g.is_active }));
  }
  return getDemoCrudStore(slug) || [];
}

function findDemoCrudItem(slug, id) {
  const store = getDemoCrudStore(slug);
  if (!store) return null;
  const item = store.find((row) => Number(row.id) === Number(id));
  if (!item) return null;
  if (slug === "room-types") {
    const amenityIds = (item.amenities || [])
      .map((name) => DEMO_AMENITIES.find((a) => a.name.toLowerCase() === String(name).toLowerCase())?.id)
      .filter(Boolean)
      .map(String);
    return {
      ...item,
      is_active: item.is_active === undefined ? 1 : item.is_active,
      amenities: amenityIds,
    };
  }
  if (slug === "gallery") {
    return { ...item, is_active: item.is_active === undefined ? 1 : item.is_active };
  }
  return { ...item };
}

function saveDemoCrudItem(slug, { existing = null, body = {}, file = null }) {
  const store = getDemoCrudStore(slug);
  if (!store) return { errors: { _: ["Unsupported catalog section."] } };

  const target = existing ? store.find((row) => Number(row.id) === Number(existing.id)) : null;
  const id = target ? target.id : store.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1;
  const record = target || { id };

  const skipKeys = new Set(["_csrf"]);
  for (const [k, v] of Object.entries(body)) {
    if (skipKeys.has(k)) continue;
    if (k === "price" || k === "capacity" || k === "floor" || k === "position" || k === "min_nights" || k === "percent" || k === "quantity" || k === "reorder_level" || k === "amount") {
      record[k] = Number(v || 0);
    } else if (k === "room_type_id" || k === "supplier_id" || k === "category_id" || k === "assigned_to_id" || k === "room_id") {
      record[k] = v ? Number(v) : null;
    } else {
      record[k] = typeof v === "string" ? v.trim() : v;
    }
  }
  if ("is_active" in body || slug === "rooms" || slug === "room-types" || slug === "offers" || slug === "services" || slug === "gallery") {
    record.is_active = body.is_active ? 1 : 0;
  }
  if (file) {
    record.image = `/uploads/${slug === "room-images" ? "rooms" : "gallery"}/${file.filename}`;
  }

  if (slug === "room-types") {
    const amIds = [].concat(body.amenities || []).map(Number).filter(Boolean);
    record.amenities = amIds
      .map((aid) => DEMO_AMENITIES.find((a) => a.id === aid)?.name)
      .filter(Boolean);
    if (!record.cover && existing?.cover) record.cover = existing.cover;
    if (!record.images && existing?.images) record.images = existing.images;
  }
  if (slug === "offers" && body.percent !== undefined) {
    record.discount_value = Number(body.percent || 0);
    record.discount_type = "PERCENT";
  }

  if (!target) store.push(record);
  return { id: record.id };
}

function deleteDemoCrudItem(slug, id) {
  const store = getDemoCrudStore(slug);
  if (!store) return false;
  const idx = store.findIndex((row) => Number(row.id) === Number(id));
  if (idx === -1) return false;
  store.splice(idx, 1);
  return true;
}

const DEMO_REFUNDS = [];
const DEMO_INVOICES = [];

async function modifyDemoBooking(booking, { roomId, checkIn, checkOut, guests, actor }) {
  const rules = require("../services/rulesService");
  const bookingService = require("../services/bookingService");
  if (!["PENDING", "CONFIRMED"].includes(booking.status)) {
    throw new bookingService.BookingError("This booking can no longer be changed.");
  }
  try {
    rules.validateStay(checkIn, checkOut);
  } catch (err) {
    throw new bookingService.BookingError(err.message);
  }

  const room = getDemoRoomsWithTypes().find((r) => r.id === Number(roomId) && r.is_active);
  if (!room) throw new bookingService.BookingError("Room not found.");
  if (guests < 1 || guests > room.room_type_capacity) {
    throw new bookingService.BookingError(`This room takes 1 to ${room.room_type_capacity} guests.`);
  }
  const overlapping = DEMO_BOOKINGS.some(
    (b) =>
      b.id !== booking.id &&
      b.room_id === room.id &&
      rules.BLOCKING_STATUSES.includes(b.status) &&
      rules.overlaps(b.check_in, b.check_out, checkIn, checkOut)
  );
  if (overlapping) {
    throw new bookingService.BookingError("Sorry, that room is already booked for those dates.");
  }

  const quote = await bookingService.price(room.room_type_price, checkIn, checkOut);
  booking.room_id = room.id;
  booking.room_number = room.number;
  booking.room_type_id = room.room_type_id;
  booking.room_type_name = room.room_type_name;
  booking.check_in = checkIn;
  booking.check_out = checkOut;
  booking.guests = guests;
  booking.nights = quote.nights;
  booking.room_charge = quote.room_charge;
  booking.discount = quote.discount;
  booking.tax = quote.tax;
  booking.total = quote.total;
  if (!Array.isArray(booking.history)) booking.history = [];
  booking.history.push({
    actor_name: actor?.full_name || "Staff",
    action: `Updated stay to Room ${room.number} (${checkIn} to ${checkOut})`,
    created_at: new Date().toISOString(),
  });
  return booking;
}

const DEMO_TICKETS = [
  {
    id: 1,
    customer_id: 9006,
    customer_name: "Priya Nair",
    subject: "Airport pickup timing",
    status: "OPEN",
    created_at: "2026-12-03T08:00:00.000Z",
    messages: [
      { id: 1, sender_id: 9006, sender_name: "Priya Nair", body: "Could you confirm airport pickup at 1:30 PM?", created_at: "2026-12-03T08:00:00.000Z" },
    ],
  },
];
const DEMO_COMPLAINTS = [];
const DEMO_SERVICE_ORDERS = [];
const DEMO_NOTIFICATIONS = [
  { id: 1, user_id: 9006, message: "Welcome to THE TAJ! Your reservation TAJ-1000 is confirmed.", is_read: 0, created_at: "2026-12-02T15:00:00.000Z" },
  { id: 2, user_id: 9001, message: "Payment received for reservation TAJ-1000.", is_read: 0, created_at: "2026-12-02T15:00:00.000Z" },
];
const DEMO_ACTIVITY_LOGS = [
  { id: 1, user_id: 9001, user_email: "admin@thetaj.example", user_role: "ADMIN", action: "Confirmed booking TAJ-1000", ip: "127.0.0.1", created_at: "2026-12-02T15:00:00.000Z" },
];

module.exports = {
  DEMO_PASSWORD,
  DEMO_USERS,
  DEMO_BOOKINGS,
  DEMO_PAYMENTS,
  DEMO_REFUNDS,
  DEMO_INVOICES,
  DEMO_TICKETS,
  DEMO_COMPLAINTS,
  DEMO_SERVICE_ORDERS,
  DEMO_NOTIFICATIONS,
  DEMO_ACTIVITY_LOGS,
  DEMO_ROOM_TYPES,
  DEMO_ROOMS,
  DEMO_AMENITIES,
  DEMO_SERVICES,
  DEMO_SUPPLIERS,
  DEMO_INVENTORY,
  DEMO_EXPENSE_CATEGORIES,
  DEMO_EXPENSES,
  DEMO_STOCK,
  DEMO_TASKS,
  DEMO_GALLERY,
  DEMO_REVIEWS,
  DEMO_OFFERS,
  DEMO_FAQS,
  getDemoRoomsWithTypes,
  applyDemoBookingAction,
  createDemoBooking,
  modifyDemoBooking,
  getDemoCrudList,
  findDemoCrudItem,
  saveDemoCrudItem,
  deleteDemoCrudItem,
};
