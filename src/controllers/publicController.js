const database = require("../config/database");
const { query, queryOne } = database;
const bookingService = require("../services/bookingService");
const { getSiteSettings } = require("../services/siteService");
const rules = require("../services/rulesService");
const { buildSearchFormData } = require("../utils/formHelpers");
const { parsePositiveInt } = require("../utils/validators");
const { DEMO_ROOM_TYPES, DEMO_ROOMS, DEMO_GALLERY, DEMO_REVIEWS, DEMO_OFFERS, DEMO_FAQS } = require("../config/demoData");

const SECTIONS = {
  dining: { title: "Restaurant & Dining", codes: ["DINING"] },
  banquets: { title: "Banquets & Weddings", codes: ["BANQUET"] },
  facilities: { title: "Hotel Facilities", codes: ["FACILITY"] },
  gallery: { title: "Gallery", codes: ["GALLERY", "DINING", "BANQUET", "FACILITY"] },
};

const imagePath = (value) => (typeof value === "string" ? { image: value } : value || null);

async function attachRoomTypeCovers(roomTypes) {
  if (!roomTypes.length) return [];
  if (!database.isDatabaseAvailable) {
    return roomTypes.map((rt) => ({
      ...rt,
      images: rt.images || [imagePath(rt.image_path)].filter(Boolean),
      cover: rt.cover || imagePath(rt.image_path) || (rt.images || [])[0] || null,
      amenities: rt.amenities || [],
    }));
  }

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
    const usingDemo = !database.isDatabaseAvailable;
    const defaultBanner = {
      image: "/img/courtyard-photo.jpg",
      title: "THE TAJ",
      subtitle: "Luxury rooms, dining & event spaces",
    };
    const banner = usingDemo
      ? defaultBanner
      : (await queryOne(
          "SELECT * FROM gallery_images WHERE section = 'BANNER' AND is_active = 1 ORDER BY position, id LIMIT 1"
        )) || defaultBanner;
    const rawRoomTypes = usingDemo
      ? DEMO_ROOM_TYPES
      : await query("SELECT * FROM room_types WHERE is_active = 1 ORDER BY price");
    const roomTypes = await attachRoomTypeCovers(rawRoomTypes);
    const offers = usingDemo
      ? []
      : await query(
          "SELECT * FROM offers WHERE is_active = 1 AND valid_from <= ? AND valid_to >= ? ORDER BY valid_to DESC",
          [today, today]
        );
    const highlights = usingDemo
      ? DEMO_GALLERY
      : await query(
          "SELECT * FROM gallery_images WHERE is_active = 1 AND section <> 'BANNER' ORDER BY section, position, id"
        );
    const reviews = usingDemo
      ? []
      : await query(
          `SELECT r.*, u.full_name AS customer_name
           FROM reviews r
           JOIN bookings b ON r.booking_id = b.id
           JOIN users u ON b.customer_id = u.id
           WHERE r.is_published = 1 AND r.kind = 'HOTEL'
           ORDER BY r.created_at DESC LIMIT 3`
        );
    const rating = usingDemo
      ? { avg: null, n: 0 }
      : await queryOne(
          "SELECT AVG(rating) AS avg, COUNT(*) AS n FROM reviews WHERE is_published = 1 AND kind = 'HOTEL'"
        );
    const faqs = usingDemo
      ? DEMO_FAQS.slice(0, 5)
      : await query("SELECT * FROM faqs ORDER BY position, id LIMIT 5");
    const searchForm = buildSearchFormData({}, rawRoomTypes);

    res.render("public/home", {
      banner,
      roomTypes,
      offers,
      highlights,
      reviews,
      faqs,
      rating: { avg: rating?.avg ? Number(rating.avg) : null, n: Number(rating?.n || 0) },
      searchForm,
    });
  } catch (err) {
    next(err);
  }
}

async function roomList(req, res, next) {
  try {
    const rawRoomTypes = !database.isDatabaseAvailable
      ? DEMO_ROOM_TYPES
      : await query("SELECT * FROM room_types WHERE is_active = 1 ORDER BY price");
    const roomTypes = await attachRoomTypeCovers(rawRoomTypes);
    res.render("public/rooms", { title: "Rooms & Suites", roomTypes });
  } catch (err) {
    next(err);
  }
}

async function roomDetail(req, res, next) {
  try {
    const pk = parsePositiveInt(req.params.pk);
    if (!pk) return res.status(404).render("errors/404");
    const usingDemo = !database.isDatabaseAvailable;
    const rt = usingDemo
      ? DEMO_ROOM_TYPES.find((item) => item.id === pk)
      : await queryOne("SELECT * FROM room_types WHERE id = ? AND is_active = 1", [pk]);
    if (!rt) return res.status(404).render("errors/404");

    const [type] = await attachRoomTypeCovers([rt]);
    const reviews = usingDemo
      ? []
      : await query(
          `SELECT r.*, u.full_name AS customer_name
           FROM reviews r
           JOIN bookings b ON r.booking_id = b.id
           JOIN rooms rm ON b.room_id = rm.id
           JOIN users u ON b.customer_id = u.id
           WHERE r.is_published = 1 AND r.kind = 'ROOM' AND rm.room_type_id = ?
           ORDER BY r.created_at DESC LIMIT 20`,
          [pk]
        );
    const allRoomTypes = usingDemo
      ? DEMO_ROOM_TYPES
      : await query("SELECT * FROM room_types WHERE is_active = 1 ORDER BY price");
    const searchForm = buildSearchFormData({ room_type: String(pk) }, allRoomTypes);
    res.render("public/room_detail", { title: type.name, type, reviews, searchForm });
  } catch (err) {
    next(err);
  }
}

async function search(req, res, next) {
  try {
    const allRoomTypes = !database.isDatabaseAvailable
      ? DEMO_ROOM_TYPES
      : await query("SELECT * FROM room_types WHERE is_active = 1 ORDER BY price");
    const searchForm = buildSearchFormData(req.query, allRoomTypes);
    let results = null;
    let categoryResults = null;

    if (searchForm.hasParams && searchForm.isValid) {
      if (database.isDatabaseAvailable) {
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
        const grouped = new Map();

        results = [];
        const categoryQuotes = new Map();
        for (const room of rooms) {
          const rt = typeMap.get(room.room_type_id);
          const quoteKey = `${room.room_type_id}:${room.room_type_price}`;
          if (!categoryQuotes.has(quoteKey)) {
            categoryQuotes.set(quoteKey, await bookingService.price(room.room_type_price, check_in, check_out));
          }
          const quote = categoryQuotes.get(quoteKey);
          results.push({
            room: { ...room, room_type: rt },
            quote,
          });
          if (!grouped.has(room.room_type_id)) {
            grouped.set(room.room_type_id, {
              room_type: rt,
              available_count: 0,
              first_room_id: room.id,
              quote,
            });
          }
          grouped.get(room.room_type_id).available_count += 1;
        }
        categoryResults = Array.from(grouped.values());
      } else {
        results = [];
        categoryResults = [];
      }
    }

    res.render("public/search", { title: "Search Availability", searchForm, results, categoryResults });
  } catch (err) {
    next(err);
  }
}

function makeSectionHandler(name) {
  return async (req, res, next) => {
    try {
      const cfg = SECTIONS[name];
      const items = !database.isDatabaseAvailable
        ? DEMO_GALLERY.filter((item) => cfg.codes.includes(item.section))
        : await query(
            `SELECT * FROM gallery_images WHERE is_active = 1 AND section IN (${cfg.codes.map(() => "?").join(",")}) ORDER BY section, position, id`,
            cfg.codes
          );
      res.render("public/section", { title: cfg.title, sectionKey: name, items });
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
      title: "Contact & Location",
      mapUrl: site.latitude && site.longitude ? `https://www.openstreetmap.org/export/embed.html?${params.toString()}` : "",
    });
  } catch (err) {
    next(err);
  }
}

async function reviews(req, res, next) {
  try {
    const list = !database.isDatabaseAvailable
      ? []
      : await query(
          `SELECT r.*, u.full_name AS customer_name, rt.name AS room_type_name
           FROM reviews r
           JOIN bookings b ON r.booking_id = b.id
           JOIN users u ON b.customer_id = u.id
           JOIN rooms rm ON b.room_id = rm.id
           JOIN room_types rt ON rm.room_type_id = rt.id
           WHERE r.is_published = 1
           ORDER BY r.created_at DESC LIMIT 50`
        );
    const rating = !database.isDatabaseAvailable
      ? { avg: null, n: 0 }
      : await queryOne("SELECT AVG(rating) AS avg, COUNT(*) AS n FROM reviews WHERE is_published = 1");
    res.render("public/reviews", {
      title: "Guest Reviews",
      reviews: list,
      rating: { avg: rating?.avg ? Number(rating.avg) : null, n: Number(rating?.n || 0) },
    });
  } catch (err) {
    next(err);
  }
}

async function faq(req, res, next) {
  try {
    const faqs = !database.isDatabaseAvailable ? DEMO_FAQS : await query("SELECT * FROM faqs ORDER BY position, id");
    res.render("public/faq", { title: "Frequently Asked Questions", faqs });
  } catch (err) {
    next(err);
  }
}

async function reserve(req, res, next) {
  try {
    const pk = parsePositiveInt(req.params.roomTypeId);
    if (!pk) return res.status(404).render("errors/404");
    const usingDemo = !database.isDatabaseAvailable;
    const rt = usingDemo
      ? DEMO_ROOM_TYPES.find((item) => item.id === pk)
      : await queryOne("SELECT * FROM room_types WHERE id = ? AND is_active = 1", [pk]);
    if (!rt) return res.status(404).render("errors/404");
    const [roomType] = await attachRoomTypeCovers([rt]);
    const services = usingDemo ? [] : await query("SELECT * FROM services WHERE is_active = 1 ORDER BY name");

    const src = req.method === "POST" ? req.body : req.query;
    const defaultIn = rules.todayIso();
    const defaultOut = rules.addDaysIso(defaultIn, 1);
    const checkIn = String(src.check_in || req.session?.pendingBooking?.checkIn || defaultIn).trim();
    const checkOut = String(src.check_out || req.session?.pendingBooking?.checkOut || defaultOut).trim();
    const adults = Math.max(1, Math.min(10, Number(src.adults || src.guests || req.session?.pendingBooking?.adults || 1) || 1));
    const children = Math.max(0, Math.min(10, Number(src.children ?? req.session?.pendingBooking?.children ?? 0) || 0));
    const childrenAges = String(src.children_ages || req.session?.pendingBooking?.childrenAges || "").trim().slice(0, 60);
    const roomsCount = Math.max(1, Math.min(6, Number(src.rooms || src.rooms_count || req.session?.pendingBooking?.roomsCount || 1) || 1));
    const mealPlan = ["ROOM_ONLY", "BREAKFAST", "HALF_BOARD"].includes(String(src.meal_plan || ""))
      ? String(src.meal_plan)
      : (req.session?.pendingBooking?.mealPlan || "ROOM_ONLY");
    const bedType = ["KING", "QUEEN", "TWIN"].includes(String(src.bed_type || ""))
      ? String(src.bed_type)
      : (req.session?.pendingBooking?.bedType || "KING");
    const extraBed = Boolean(src.extra_bed === "1" || src.extra_bed === "on" || (!src.check_in && req.session?.pendingBooking?.extraBed));
    const selectedServiceIds = [].concat(src.service_ids || []).map(parsePositiveInt).filter(Boolean);
    const offerCode = String(src.offer_code || req.session?.pendingBooking?.offerCode || "").trim().toUpperCase().slice(0, 20);
    const specialRequests = String(src.special_requests || req.session?.pendingBooking?.specialRequests || "").trim().slice(0, 500);

    let stayError = "";
    let nights = 1;
    try {
      nights = rules.validateStay(checkIn, checkOut);
    } catch (err) {
      stayError = err.message;
    }

    const totalGuestsPerRoom = Math.ceil((adults + children) / roomsCount);
    if (!stayError && totalGuestsPerRoom > Number(roomType.capacity || 2)) {
      stayError = `Maximum capacity is ${roomType.capacity} guest(s) per room. Increase number of rooms or reduce guests.`;
    }

    let availableRooms = [];
    if (!stayError && !usingDemo) {
      availableRooms = await bookingService.availableRooms(checkIn, checkOut, totalGuestsPerRoom, roomType.id, null);
      if (availableRooms.length < roomsCount) {
        stayError = availableRooms.length
          ? `Only ${availableRooms.length} room(s) available in ${roomType.name} for these dates.`
          : `No rooms available in ${roomType.name} for these dates.`;
      }
    }

    let offer = null;
    let offerError = "";
    if (offerCode && !usingDemo && !stayError) {
      try {
        offer = await bookingService.findOffer(offerCode, checkIn, checkOut);
      } catch (err) {
        offerError = err.message;
      }
    }

    const baseQuote = await bookingService.price(roomType.price, checkIn, stayError ? rules.addDaysIso(checkIn, 1) : checkOut, offer ? Number(offer.percent) : 0);
    const mealPerNight = mealPlan === "BREAKFAST" ? 650 : mealPlan === "HALF_BOARD" ? 1450 : 0;
    const mealCharge = mealPerNight * (adults + children) * nights;
    const extraBedCharge = extraBed ? 1200 * roomsCount * nights : 0;
    const selectedServices = services.filter((s) => selectedServiceIds.includes(Number(s.id)));
    const servicesCharge = selectedServices.reduce((sum, s) => sum + Number(s.price || 0), 0);

    const roomSubtotal = Number(baseQuote.room_charge || 0) * roomsCount;
    const discountTotal = Number(baseQuote.discount || 0) * roomsCount;
    const taxTotal = Number(baseQuote.tax || 0) * roomsCount;
    const grandTotal = Math.round((roomSubtotal - discountTotal + taxTotal + mealCharge + extraBedCharge + servicesCharge) * 100) / 100;

    const config = {
      roomTypeId: roomType.id,
      checkIn,
      checkOut,
      adults,
      children,
      childrenAges,
      roomsCount,
      mealPlan,
      bedType,
      extraBed,
      serviceIds: selectedServices.map((s) => s.id),
      offerCode: offer ? offer.code : offerCode,
      specialRequests,
    };

    if (req.method === "POST" && !stayError && !offerError && !usingDemo) {
      req.session.pendingBooking = config;
      await new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));
      if (!req.user || req.user.role !== "CUSTOMER") {
        req.flash("info", "Sign in or create an account to complete your reservation.");
        return res.redirect("/login/?next=/account/checkout/");
      }
      return res.redirect("/account/checkout/");
    }

    return res.render("public/reserve", {
      title: `Configure Stay · ${roomType.name}`,
      roomType,
      services,
      selectedServices,
      availableCount: availableRooms.length,
      config,
      stayError,
      offerError,
      offer,
      pricing: {
        nights: baseQuote.nights,
        nightlyRate: baseQuote.nightly_rate,
        roomSubtotal,
        discountTotal,
        taxRate: baseQuote.tax_rate,
        taxTotal,
        mealCharge,
        extraBedCharge,
        servicesCharge,
        grandTotal,
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function health(_req, res) {
  try {
    await query("SELECT 1");
    return res.json({ status: "ok", database: "ready" });
  } catch { return res.status(503).json({ status: "unavailable", database: "not_ready" }); }
}

function getBaseUrl(req) {
  const host = req.get("host");
  if (!host) return "";
  const proto = req.headers["x-forwarded-proto"] ? String(req.headers["x-forwarded-proto"]).split(",")[0].trim() : req.protocol;
  return `${proto}://${host}`;
}

function robotsTxt(req, res) {
  const baseUrl = getBaseUrl(req);
  const sitemapUrl = baseUrl ? `${baseUrl}/sitemap.xml` : "/sitemap.xml";
  const lines = [
    "User-agent: *",
    "Disallow: /panel/",
    "Disallow: /staff/",
    "Disallow: /account/",
    "Disallow: /login/",
    "Disallow: /register/",
    "Disallow: /api/",
    "",
    `Sitemap: ${sitemapUrl}`,
  ];
  res.type("text/plain").send(lines.join("\n"));
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sitemapXml(req, res) {
  const baseUrl = getBaseUrl(req);
  const cms = res.locals.cms || {};
  const isSectionEnabled = (key) => {
    const entry = cms[key];
    if (!entry || typeof entry !== "object") return true;
    return entry.is_visible !== false && entry.visible !== false && entry.status !== "DRAFT";
  };

  const staticPaths = [
    "/",
    "/rooms/",
    "/compare/",
    "/about/",
    ...(isSectionEnabled("dining") ? ["/dining/"] : []),
    ...(isSectionEnabled("banquets") ? ["/banquets/"] : []),
    ...(isSectionEnabled("amenities") ? ["/facilities/"] : []),
    ...(isSectionEnabled("gallery") ? ["/gallery/"] : []),
    "/contact/",
    "/faq/",
    "/reviews/",
  ];

  const policySlugs = [
    "booking",
    "cancellation",
    "privacy",
    "terms",
    "accessibility",
    "check-in",
    "guest-policy",
    "payment-policy",
    "hotel-rules",
    "cookie-policy",
  ];

  const urls = [
    ...staticPaths,
    ...policySlugs.map((slug) => `/policies/${slug}/`),
  ].map((p) => `${baseUrl}${p}`);

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((u) => `  <url><loc>${escapeXml(u)}</loc></url>`),
    "</urlset>",
  ].join("\n");

  res.type("application/xml").send(xml);
}

module.exports = {
  attachRoomTypeCovers,
  home,
  roomList,
  roomDetail,
  search,
  reserve,
  makeSectionHandler,
  contact,
  reviews,
  faq,
  health,
  robotsTxt,
  sitemapXml,
};
