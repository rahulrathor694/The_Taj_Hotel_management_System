const database = require("../config/database");
const { query } = database;
const rules = require("./rulesService");

const SENSITIVE_KEY_PATTERN = /(password|passwd|secret|api_?key|token|private_?key|smtp_?pass|db_?pass|credential)/i;

const DEFAULT_CMS = Object.freeze({
  general: {
    hotel_name: "THE TAJ",
    tagline: "An independent Indian retreat",
    about: "THE TAJ is an independent Indian retreat offering serene lakeside suites, regional dining, and warm hospitality.",
    check_in_time: "2:00 PM",
    check_out_time: "11:00 AM",
    currency_symbol: "₹",
    hero_badge: "Udaipur · Lake Pichola",
  },
  contact: {
    address: "12 Lake View Road",
    city: "Udaipur",
    state: "Rajasthan",
    pin_code: "313001",
    phone: "+91 90000 00000",
    email: "stay@thetaj.example",
    reservations_email: "reservations@thetaj.example",
    concierge_phone: "+91 90000 00001",
    latitude: 24.5854,
    longitude: 73.7125,
    map_label: "12 Lake View Road, Udaipur",
  },
  homepage: {
    hero_eyebrow: "An Independent Indian Retreat",
    hero_title: "Quiet luxury on the water's edge",
    hero_subtitle: "Thoughtfully appointed suites, seasonal Rajasthani dining, and timeless courtyard hospitality in the heart of Udaipur.",
    hero_cta_label: "Book a Stay",
    hero_cta_url: "/rooms/",
    hero_secondary_label: "Explore Dining",
    hero_secondary_url: "/dining/",
    hero_image: "",
    intro_title: "A sanctuary shaped by stone, water, and light",
    intro_body: "Designed for unhurried stays, every corner of THE TAJ pairs handcrafted regional architecture with attentive, personal service.",
    featured_rooms_title: "Suites & Accommodations",
    featured_rooms_subtitle: "Each room is appointed with natural textiles, private sit-outs, and curated local amenities.",
    experiences_title: "Dining, Gatherings & Wellness",
    experiences_subtitle: "From wood-fired courtyard dinners to intimate lakeside celebrations.",
    cta_banner_title: "Plan your stay with us",
    cta_banner_body: "Reserve directly for flexible cancellation, priority check-in, and tailored concierge arrangements.",
    cta_banner_label: "Check Availability",
    cta_banner_url: "/rooms/",
  },
  about: {
    eyebrow: "Our Story",
    title: "Rooted in Udaipur's lakeside heritage",
    subtitle: "An independent property dedicated to quiet craft, regional cuisine, and restorative stays.",
    story_html: "<p>Set along the tranquil western shore, <strong>THE TAJ</strong> brings together traditional sandstone craftsmanship and contemporary comfort.</p><p>Whether you are visiting for a weekend retreat, a family celebration, or an extended work stay, our team tailors every detail to your pace.</p>",
    heritage_title: "Craft & Architecture",
    heritage_body: "Hand-carved arches, shaded verandas, and native courtyard gardens keep the property naturally cool through every season.",
    hospitality_quote: "True hospitality is felt in the quiet details—a warm welcome, a unhurried meal, and a room that feels immediately yours.",
    hospitality_author: "THE TAJ Hospitality Team",
  },
  rooms: {
    eyebrow: "Accommodations",
    title: "Rooms & Suites",
    subtitle: "Restful spaces designed with natural stone, handloom cottons, and private views.",
    intro_html: "<p>All stays include complimentary morning breakfast, high-speed Wi-Fi, and access to our courtyard pool and wellness lounge.</p>",
    inclusions_title: "Included with every stay",
    policy_note: "Standard check-in is at 2:00 PM and check-out is at 11:00 AM. Early check-in is subject to availability.",
  },
  dining: {
    eyebrow: "Culinary",
    title: "Dining at THE TAJ",
    subtitle: "Seasonal Indian plates, wood-fired breads, and lakeside evening service.",
    intro_html: "<p>Our kitchen sources heirloom grains, organic produce, and regional spices from local farms around Mewar.</p>",
    timings_note: "Breakfast 7:30 AM – 10:30 AM · All-Day Dining 12:00 PM – 10:30 PM",
    dress_code: "Smart casual attire is welcomed in all dining rooms.",
  },
  banquets: {
    eyebrow: "Celebrations & Events",
    title: "Banquets & Gatherings",
    subtitle: "Intimate courtyards and sunlit halls for weddings, retreats, and private dinners.",
    intro_html: "<p>Our dedicated events team coordinates bespoke menus, floral styling, and guest accommodations under one roof.</p>",
    inquiry_note: "Reach out at least 14 days in advance for custom banquet menus and group room blocks.",
    capacity_note: "Venues accommodate from 20 guests for private dining up to 250 guests for courtyard receptions.",
  },
  amenities: {
    eyebrow: "Experiences",
    title: "Amenities & Wellness",
    subtitle: "Thoughtful facilities to help you unwind, work comfortably, or explore Udaipur.",
    intro_html: "<p>Enjoy our temperature-controlled courtyard pool, Ayurvedic spa therapies, curated city walks, and private airport transfers.</p>",
    highlights: [
      { title: "Courtyard Pool", description: "Heated stone pool overlooking the inner garden." },
      { title: "Wellness & Spa", description: "Traditional Ayurvedic massages and steam suites." },
      { title: "Concierge & Transfers", description: "Private car transfers and guided heritage walks." },
    ],
  },
  header_footer: {
    brand_subtext: "Udaipur",
    footer_tagline: "An independent Indian retreat on the shores of Lake Pichola.",
    footer_copyright: "THE TAJ. All rights reserved.",
    support_hours: "24/7 Front Desk & Reservations",
    social_instagram: "",
    social_facebook: "",
    social_x: "",
  },
  seo: {
    meta_title: "THE TAJ · Independent Indian Retreat in Udaipur",
    meta_description: "Book suites, regional dining, and lakeside banquet venues at THE TAJ in Udaipur, Rajasthan.",
    meta_keywords: "THE TAJ, Udaipur hotel, luxury retreat, lakeside suites, Indian dining, banquets",
    og_image: "",
  },
});

const CMS_SECTIONS = Object.keys(DEFAULT_CMS);
const ALLOWED_TAGS = new Set(["p", "br", "strong", "em", "ul", "ol", "li", "h3", "h4", "a"]);

let publishedCache = null;

function cloneDefaults() {
  return JSON.parse(JSON.stringify(DEFAULT_CMS));
}

function sanitizeText(v, max = 500) {
  if (v === null || v === undefined) return "";
  let s = String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (Number.isFinite(max) && max > 0 && s.length > max) {
    s = s.slice(0, max);
  }
  return s;
}

function isSafeUrl(url) {
  if (url === null || url === undefined) return false;
  const s = String(url).trim();
  if (!s) return false;
  // Reject control chars or whitespace inside scheme
  if (/[\u0000-\u001F\u007F]/.test(s)) return false;
  if (s.startsWith("/") && !s.startsWith("//")) return true;
  if (/^https?:\/\//i.test(s)) return true;
  return false;
}

function escapeAttr(val) {
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sanitizeRichHtml(html) {
  if (html === null || html === undefined) return "";
  let out = String(html);
  // Remove dangerous blocks and their contents completely
  out = out.replace(/<(script|style|iframe|object|embed|svg|form|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  // Remove any standalone dangerous tags
  out = out.replace(/<(script|style|iframe|object|embed|svg|form|noscript)\b[^>]*\/?>/gi, "");
  // Strip HTML comments
  out = out.replace(/<!--[\s\S]*?-->/g, "");

  // Process remaining tags: allow only ALLOWED_TAGS, strip all attributes except safe href on <a>
  out = out.replace(/<\/?([a-zA-Z0-9-]+)(\s[^>]*)?\/?>/g, (full, rawTag, rawAttrs = "") => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return "";
    const isClosing = full.startsWith("</");
    if (isClosing) {
      return tag === "br" ? "" : `</${tag}>`;
    }
    if (tag === "br") return "<br>";
    if (tag === "a") {
      const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(rawAttrs);
      const rawHref = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "") : "";
      const decodedHref = rawHref.replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/&#([0-9]+);?/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
        .trim();
      if (!isSafeUrl(decodedHref)) {
        return "<a>";
      }
      return `<a href="${escapeAttr(decodedHref)}" rel="noopener noreferrer">`;
    }
    return `<${tag}>`;
  });

  return out.trim();
}

function stripSensitiveFields(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) continue;
    clean[k] = v;
  }
  return clean;
}

function mergeSection(defaults, incoming) {
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return defaults;
  const safeIncoming = stripSensitiveFields(incoming);
  const merged = { ...defaults };
  for (const [key, defaultVal] of Object.entries(defaults)) {
    if (!(key in safeIncoming) || safeIncoming[key] === undefined || safeIncoming[key] === null) continue;
    const val = safeIncoming[key];
    if (Array.isArray(defaultVal)) {
      if (Array.isArray(val)) merged[key] = val;
    } else if (typeof defaultVal === "number") {
      const n = Number(val);
      if (Number.isFinite(n)) merged[key] = n;
    } else if (typeof defaultVal === "string") {
      merged[key] = key.endsWith("_html") ? sanitizeRichHtml(val) : String(val);
    } else {
      merged[key] = val;
    }
  }
  for (const [key, val] of Object.entries(safeIncoming)) {
    if (key in merged || val === undefined || val === null) continue;
    if (typeof val === "string") {
      merged[key] = key.endsWith("_html") ? sanitizeRichHtml(val) : String(val);
    } else if (typeof val === "number" || typeof val === "boolean" || Array.isArray(val)) {
      merged[key] = val;
    }
  }
  return merged;
}

function invalidateCmsCache() {
  publishedCache = null;
}

async function getCmsBundle({ preview = false, conn = null } = {}) {
  if (!conn && !preview && publishedCache) {
    return publishedCache;
  }

  const bundle = cloneDefaults();
  if (!database.isDatabaseAvailable) {
    return bundle;
  }

  try {
    const col = preview ? "draft_json" : "published_json";
    const rows = await query(`SELECT block_key, ${col} AS payload FROM cms_blocks`, [], conn);
    for (const row of rows || []) {
      const key = String(row.block_key || "");
      if (!Object.prototype.hasOwnProperty.call(bundle, key)) continue;
      if (!row.payload) continue;
      try {
        const parsed = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
        bundle[key] = mergeSection(bundle[key], parsed);
      } catch {
        // Ignore malformed JSON for a block and keep defaults
      }
    }
    // Never cache a transaction's uncommitted content across requests.
    if (!conn && !preview) {
      publishedCache = bundle;
    }
  } catch {
    // Safe fallback if cms_blocks is not initialized yet
  }

  return bundle;
}

async function getActiveAnnouncements({ preview = false } = {}) {
  if (!database.isDatabaseAvailable) return [];
  try {
    if (preview) {
      return await query(
        "SELECT id, title, message, variant, link_label, link_url, starts_at, ends_at, is_visible, sort_order, created_at, updated_at FROM cms_announcements ORDER BY sort_order ASC, id DESC"
      );
    }
    const today = rules.todayIso();
    return await query(
      `SELECT id, title, message, variant, link_label, link_url, starts_at, ends_at, is_visible, sort_order
       FROM cms_announcements
       WHERE is_visible = 1
         AND (starts_at IS NULL OR starts_at <= ?)
         AND (ends_at IS NULL OR ends_at >= ?)
       ORDER BY sort_order ASC, id DESC`,
      [today, today]
    );
  } catch {
    return [];
  }
}

async function getFaqs({ includeUnpublished = false } = {}) {
  if (!database.isDatabaseAvailable) return [];
  try {
    const where = includeUnpublished ? "" : "WHERE is_published = 1";
    return await query(
      `SELECT id, category, question, answer, sort_order, is_published, updated_at
       FROM cms_faqs ${where}
       ORDER BY sort_order ASC, id ASC`
    );
  } catch {
    return [];
  }
}

async function getMedia({ includeUnpublished = false } = {}) {
  if (!database.isDatabaseAvailable) return [];
  try {
    const where = includeUnpublished ? "" : "WHERE is_published = 1";
    return await query(
      `SELECT id, title, alt_text, category, url, sort_order, is_published, created_at, updated_at
       FROM cms_media ${where}
       ORDER BY sort_order ASC, id DESC`
    );
  } catch {
    return [];
  }
}

async function getRevisions(limit = 30) {
  if (!database.isDatabaseAvailable) return [];
  const safeLimit = Math.max(1, Math.min(200, Number.parseInt(limit, 10) || 30));
  try {
    return await query(
      `SELECT r.id, r.entity_type, r.entity_key, r.action, r.snapshot_json, r.note, r.actor_id, r.created_at, u.name AS actor_name
       FROM cms_revisions r
       LEFT JOIN users u ON u.id = r.actor_id
       ORDER BY r.id DESC
       LIMIT ?`,
      [safeLimit]
    );
  } catch {
    return [];
  }
}

module.exports = {
  DEFAULT_CMS,
  CMS_SECTIONS,
  sanitizeText,
  sanitizeRichHtml,
  isSafeUrl,
  getCmsBundle,
  invalidateCmsCache,
  getActiveAnnouncements,
  getFaqs,
  getMedia,
  getRevisions,
};
