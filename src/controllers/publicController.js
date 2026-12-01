const { query, queryOne } = require("../config/database");
const bookingService = require("../services/bookingService");
const chatbotService = require("../services/chatbotService");
const { getSiteSettings } = require("../services/siteService");
const rules = require("../services/rulesService");
const { buildSearchFormData } = require("../utils/formHelpers");
const { parsePositiveInt } = require("../utils/validators");

const SECTIONS = {
  dining: { title: "Restaurant & Dining", codes: ["DINING"] },
  banquets: { title: "Banquets & Weddings", codes: ["BANQUET"] },
  facilities: { title: "Facilities", codes: ["FACILITY"] },
  gallery: { title: "Gallery", codes: ["GALLERY", "DINING", "BANQUET", "FACILITY", "BANNER"] },
};

async function attachRoomTypeCovers(roomTypes) {
  if (!roomTypes.length) return [];
  const ids = roomTypes.map((rt) => rt.id);
  const placeholders = ids.map(() => "?").join(",");
  const imgs = await query(
    `SELECT * FROM room_images WHERE room_type_id IN (${placeholders}) ORDER BY position, id`,
    ids
  );
  const amenities = await query(
    `SELECT ra.roomtype_id, a.name
     FROM room_amenities ra JOIN amenities a ON ra.amenity_id = a.id
     WHERE ra.roomtype_id IN (${placeholders}) ORDER BY a.name`,
    ids
  );
  const imgMap = new Map();
  for (const img of imgs) {
    if (!imgMap.has(img.room_type_id)) imgMap.set(img.room_type_id, []);
    imgMap.get(img.room_type_id).push(img);
  }
  const amMap = new Map();
  for (const a of amenities) {
    if (!amMap.has(a.roomtype_id)) amMap.set(a.roomtype_id, []);
    amMap.get(a.roomtype_id).push(a.name);
  }
  return roomTypes.map((rt) => ({
    ...rt,
    images: imgMap.get(rt.id) || [],
    cover: (imgMap.get(rt.id) || [])[0] || null,
    amenities: amMap.get(rt.id) || [],
  }));
}

async function home(req, res, next) {
  try {
    const today = rules.todayIso();
    const banner = await queryOne(
      "SELECT * FROM gallery_images WHERE section = 'BANNER' AND is_active = 1 ORDER BY position, id LIMIT 1"
    );
    const rawRoomTypes = await query("SELECT * FROM room_types WHERE is_active = 1 ORDER BY price");
    const roomTypes = await attachRoomTypeCovers(rawRoomTypes);
    const offers = await query(
      "SELECT * FROM offers WHERE is_active = 1 AND valid_from <= ? AND valid_to >= ? ORDER BY valid_to DESC",
      [today, today]
    );
    const highlights = await query(
      "SELECT * FROM gallery_images WHERE is_active = 1 AND section <> 'BANNER' ORDER BY section, position, id"
    );
    const reviews = await query(
      `SELECT r.*, u.full_name AS customer_name
       FROM reviews r
       JOIN bookings b ON r.booking_id = b.id
       JOIN users u ON b.customer_id = u.id
       WHERE r.is_published = 1 AND r.kind = 'HOTEL'
       ORDER BY r.created_at DESC LIMIT 3`
    );
    const rating = await queryOne(
      "SELECT AVG(rating) AS avg, COUNT(*) AS n FROM reviews WHERE is_published = 1 AND kind = 'HOTEL'"
    );
    const searchForm = buildSearchFormData({}, rawRoomTypes);

    res.render("public/home", {
      banner,
      roomTypes,
      offers,
      highlights,
      reviews,
      rating: { avg: rating?.avg ? Number(rating.avg) : null, n: Number(rating?.n || 0) },
      searchForm,
    });
  } catch (err) {
    next(err);
  }
}

async function roomList(req, res, next) {
  try {
    const rawRoomTypes = await query("SELECT * FROM room_types WHERE is_active = 1 ORDER BY price");
    const roomTypes = await attachRoomTypeCovers(rawRoomTypes);
    res.render("public/rooms", { title: "Rooms & suites", roomTypes });
  } catch (err) {
    next(err);
  }
}

async function roomDetail(req, res, next) {
  try {
    const pk = parsePositiveInt(req.params.pk);
    if (!pk) return res.status(404).render("errors/404");
    const rt = await queryOne("SELECT * FROM room_types WHERE id = ? AND is_active = 1", [pk]);
    if (!rt) return res.status(404).render("errors/404");

    const [type] = await attachRoomTypeCovers([rt]);
    const reviews = await query(
      `SELECT r.*, u.full_name AS customer_name
       FROM reviews r
       JOIN bookings b ON r.booking_id = b.id
       JOIN rooms rm ON b.room_id = rm.id
       JOIN users u ON b.customer_id = u.id
       WHERE r.is_published = 1 AND r.kind = 'ROOM' AND rm.room_type_id = ?
       ORDER BY r.created_at DESC LIMIT 20`,
      [pk]
    );
    const allRoomTypes = await query("SELECT * FROM room_types WHERE is_active = 1 ORDER BY price");
    const searchForm = buildSearchFormData({ room_type: String(pk) }, allRoomTypes);
    res.render("public/room_detail", { title: type.name, type, reviews, searchForm });
  } catch (err) {
    next(err);
  }
}

async function search(req, res, next) {
  try {
    const allRoomTypes = await query("SELECT * FROM room_types WHERE is_active = 1 ORDER BY price");
    const searchForm = buildSearchFormData(req.query, allRoomTypes);
    let results = null;

    if (searchForm.hasParams && searchForm.isValid) {
      const { check_in, check_out, guests, room_type, max_price } = searchForm.values;
      const rooms = await bookingService.availableRooms(
        check_in,
        check_out,
        Number(guests),
        room_type ? Number(room_type) : null,
        max_price !== "" ? Number(max_price) : null
      );
      const enrichedTypes = await attachRoomTypeCovers(allRoomTypes);
      const typeMap = new Map(enrichedTypes.map((t) => [t.id, t]));

      results = [];
      for (const room of rooms) {
        const quote = await bookingService.price(room.room_type_price, check_in, check_out);
        results.push({
          room: { ...room, room_type: typeMap.get(room.room_type_id) },
          quote,
        });
      }
    }

    res.render("public/search", { title: "Find your room", searchForm, results });
  } catch (err) {
    next(err);
  }
}

function makeSectionHandler(name) {
  return async (req, res, next) => {
    try {
      const cfg = SECTIONS[name];
      const placeholders = cfg.codes.map(() => "?").join(",");
      const items = await query(
        `SELECT * FROM gallery_images WHERE is_active = 1 AND section IN (${placeholders}) ORDER BY section, position, id`,
        cfg.codes
      );
      res.render("public/section", { title: cfg.title, items });
    } catch (err) {
      next(err);
    }
  };
}

async function contact(req, res, next) {
  try {
    const site = await getSiteSettings();
    const lat = Number(site.latitude);
    const lon = Number(site.longitude);
    const params = new URLSearchParams({
      bbox: `${lon - 0.02},${lat - 0.02},${lon + 0.02},${lat + 0.02}`,
      marker: `${lat},${lon}`,
    });
    res.render("public/contact", {
      title: "Contact & location",
      mapUrl: `https://www.openstreetmap.org/export/embed.html?${params.toString()}`,
    });
  } catch (err) {
    next(err);
  }
}

async function reviews(req, res, next) {
  try {
    const list = await query(
      `SELECT r.*, u.full_name AS customer_name, rt.name AS room_type_name
       FROM reviews r
       JOIN bookings b ON r.booking_id = b.id
       JOIN users u ON b.customer_id = u.id
       JOIN rooms rm ON b.room_id = rm.id
       JOIN room_types rt ON rm.room_type_id = rt.id
       WHERE r.is_published = 1
       ORDER BY r.created_at DESC LIMIT 50`
    );
    const rating = await queryOne("SELECT AVG(rating) AS avg, COUNT(*) AS n FROM reviews WHERE is_published = 1");
    res.render("public/reviews", {
      title: "Guest reviews",
      reviews: list,
      rating: { avg: rating?.avg ? Number(rating.avg) : null, n: Number(rating?.n || 0) },
    });
  } catch (err) {
    next(err);
  }
}

async function faq(req, res, next) {
  try {
    const faqs = await query("SELECT * FROM faqs ORDER BY position, id");
    res.render("public/faq", { title: "Frequently asked questions", faqs });
  } catch (err) {
    next(err);
  }
}

async function chat(req, res, next) {
  try {
    if (!req.body || typeof req.body.message !== "string") {
      return res.status(400).json({ error: "Invalid request" });
    }
    const message = req.body.message.slice(0, 300);
    const replyText = await chatbotService.reply(message);
    return res.json({ reply: replyText });
  } catch (err) {
    return next(err);
  }
}

function health(_req, res) {
  return res.json({ status: "ok" });
}

module.exports = {
  home,
  roomList,
  roomDetail,
  search,
  makeSectionHandler,
  contact,
  reviews,
  faq,
  chat,
  health,
};
