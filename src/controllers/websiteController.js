const fs = require("fs/promises");
const path = require("path");
const db = require("../config/database");
const { query, queryOne, withTransaction } = db;
const env = require("../config/env");
const { createImageUploader } = require("../middleware/upload");
const { audit } = require("../services/auditService");
const { getSiteSettings } = require("../services/siteService");
const { isEmail, isValidPinCode, parsePositiveInt } = require("../utils/validators");

const VALID_SECTIONS = [
  "general",
  "contact",
  "homepage",
  "about",
  "rooms",
  "dining",
  "banquets",
  "amenities",
  "header_footer",
  "seo",
];

const VALID_INTENTS = ["draft", "publish", "reset"];
function postedFlag(value) { return Array.isArray(value) ? value[value.length - 1] : value; }
const SECTION_ALIASES = {
  general: { short_description: "about", checkin_time: "check_in_time", checkout_time: "check_out_time", currency_label: "currency_symbol" },
  homepage: { hero_image_url: "hero_image", intro_heading: "intro_title", intro_body: "intro_body" },
  about: { page_title: "title", story_body: "story_html" },
  rooms: { page_title: "title", intro_body: "intro_html", inclusions_note: "policy_note" },
  dining: { page_title: "title", intro_body: "intro_html", hours_note: "timings_note" },
  banquets: { page_title: "title", intro_body: "intro_html" },
  amenities: { page_title: "title", intro_body: "intro_html" },
};

const POLICY_SLUGS = [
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

const SYNCABLE_SITE_FIELDS = [
  "hotel_name",
  "tagline",
  "about",
  "address",
  "city",
  "state",
  "pin_code",
  "phone",
  "email",
];

const SITE_FIELD_LIMITS = {
  hotel_name: 80,
  tagline: 150,
  about: 4000,
  address: 200,
  city: 80,
  state: 80,
  pin_code: 6,
  phone: 20,
  email: 254,
};

const VALID_ANNOUNCEMENT_VARIANTS = new Set(["info", "warning", "success", "danger", "gold"]);

const cmsImageUploader = createImageUploader("cms").single("image");

function mediaUploadMiddleware(req, res, next) {
  if (!req.is("multipart/form-data")) return next();
  return cmsImageUploader(req, res, (err) => {
    if (err) {
      req.flash("error", err.message || "Invalid image upload.");
      return res.redirect("/panel/website/?tab=media");
    }
    return next();
  });
}

function invalidateCmsCache() {
  try {
    const cmsService = require("../services/cmsService");
    if (cmsService && typeof cmsService.invalidateCmsCache === "function") {
      cmsService.invalidateCmsCache();
    }
  } catch {
    // cmsService may not be loaded in isolated environments.
  }
}

function parseJsonSafe(raw, fallback = {}) {
  if (raw && typeof raw === "object") return raw;
  try {
    const parsed = JSON.parse(String(raw || ""));
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function sanitizeText(value, maxLen = 1000) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/<[^>]*>/g, "")
    .trim()
    .slice(0, maxLen);
}

function isSafeUrl(value, { allowContactSchemes = false } = {}) {
  const raw = String(value ?? "").trim();
  if (!raw) return true;
  const cleaned = raw.replace(/[\u0000-\u0020]+/g, "");
  if (/^(javascript|vbscript|data|file):/i.test(cleaned)) return false;
  if (raw.startsWith("/") && !raw.startsWith("//")) return true;
  if (allowContactSchemes && (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(raw) || /^tel:[+\d\s()-]{5,25}$/i.test(raw))) {
    return true;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function sanitizeUrl(value, maxLen = 500, options = {}) {
  const raw = String(value ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxLen);
  if (!raw) return "";
  return isSafeUrl(raw, options) ? raw : "";
}

function sanitizeRichText(value, maxLen = 30000) {
  let html = String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();

  // Drop executable or active container elements along with their inner content.
  html = html.replace(
    /<\s*(script|style|iframe|object|embed|form|input|textarea|button|select|meta|link|base|svg|math)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
    ""
  );
  html = html.replace(
    /<\s*(script|style|iframe|object|embed|form|input|textarea|button|select|meta|link|base|svg|math)\b[^>]*\/?>/gi,
    ""
  );

  const allowedTags = new Set([
    "p",
    "br",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "ul",
    "ol",
    "li",
    "h2",
    "h3",
    "h4",
    "blockquote",
    "a",
    "hr",
    "span",
  ]);

  html = html.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, rawTag, rawAttrs) => {
    const tag = rawTag.toLowerCase();
    if (!allowedTags.has(tag)) return "";
    if (full.startsWith("</")) return `</${tag}>`;
    if (tag === "br" || tag === "hr") return `<${tag}>`;
    if (tag === "a") {
      const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(rawAttrs || "");
      const candidate = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "") : "";
      const safeHref = sanitizeUrl(candidate, 500, { allowContactSchemes: true });
      if (!safeHref) return "<a>";
      const escapedHref = safeHref.replace(/"/g, "&quot;");
      const external = /^https?:\/\//i.test(safeHref) ? ' target="_blank" rel="noopener noreferrer"' : "";
      return `<a href="${escapedHref}"${external}>`;
    }
    return `<${tag}>`;
  });

  return html.slice(0, maxLen);
}

function isUrlFieldName(key) {
  return /(?:^|_)(url|href|link|image|img|logo|banner|favicon|photo|src)$/i.test(key);
}

function isRichTextFieldName(key) {
  return /(?:^|_)(body|content|html|description|about|story|bio|rich_text)$/i.test(key);
}

function sanitizeSectionValue(key, rawValue, errors) {
  if (Array.isArray(rawValue)) {
    return rawValue.map((item) => sanitizeSectionValue(key, item, errors));
  }
  if (rawValue && typeof rawValue === "object") {
    const out = {};
    for (const [k, v] of Object.entries(rawValue)) {
      out[k] = sanitizeSectionValue(k, v, errors);
    }
    return out;
  }
  const str = String(rawValue ?? "");
  if (isUrlFieldName(key)) {
    const trimmed = str.trim();
    if (trimmed && !isSafeUrl(trimmed, { allowContactSchemes: true })) {
      errors.push(`Invalid URL provided for ${key}.`);
      return "";
    }
    return sanitizeUrl(trimmed, 500, { allowContactSchemes: true });
  }
  if (isRichTextFieldName(key)) {
    return sanitizeRichText(str);
  }
  return sanitizeText(str, 2000);
}

function parseIsoDate(value) {
  const s = String(value ?? "").trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const dt = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== s) return undefined;
  return s;
}

function containsOnlinePaymentAllowance(text) {
  const s = String(text || "");
  if (!s) return false;
  const pattern =
    /\b(razorpay|stripe|paypal|paytm|phonepe|gpay|google\s*pay|net\s*banking|upi|credit\s*card|debit\s*card|online\s*payment|payment\s*gateway)\b/gi;
  let match;
  while ((match = pattern.exec(s)) !== null) {
    const prefix = s.slice(Math.max(0, match.index - 45), match.index).toLowerCase();
    const negated = /\b(no|not|never|without|zero|prohibit(?:ed)?|disallow(?:ed)?|disabled|unavailable|exclude[sd]?)\b/.test(
      prefix
    );
    if (!negated) return true;
  }
  return false;
}

async function syncSiteSettingsFromBlock(payload, conn) {
  const updates = [];
  const params = [];
  for (const field of SYNCABLE_SITE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(payload, field)) continue;
    const raw = payload[field];
    if (raw === undefined || raw === null) continue;
    const cleaned = sanitizeText(raw, SITE_FIELD_LIMITS[field] || 500);
    if (field === "hotel_name" && !cleaned) continue;
    updates.push(`${field} = ?`);
    params.push(cleaned);
  }
  if (updates.length === 0) return;
  await query(`UPDATE site_settings SET ${updates.join(", ")} WHERE id = 1`, params, conn);
}

async function dashboard(req, res, next) {
  try {
    const activeTab = String(req.query.tab || "general").trim();

    if (!db.isDatabaseAvailable) {
      return res.render("manage/website", {
        title: "Website Management",
        activeTab,
        blocks: {},
        cmsBlocks: [],
        media: [],
        faqs: [],
        announcements: [],
        policies: [],
        revisions: [],
        siteSettings: await getSiteSettings(),
        sections: VALID_SECTIONS,
        policySlugs: POLICY_SLUGS,
      });
    }

    const [cmsBlocks, media, faqs, announcements, policies, revisions, siteSettings, legacyMedia, legacyFaqs] = await Promise.all([
      query("SELECT * FROM cms_blocks ORDER BY block_key ASC"),
      query("SELECT * FROM cms_media ORDER BY sort_order ASC, id DESC"),
      query("SELECT * FROM cms_faqs ORDER BY sort_order ASC, id ASC"),
      query("SELECT * FROM cms_announcements ORDER BY sort_order ASC, id DESC"),
      query("SELECT * FROM content_pages ORDER BY slug ASC"),
      query(
        `SELECT r.*, u.full_name AS actor_name, u.email AS actor_email
         FROM cms_revisions r
         LEFT JOIN users u ON r.actor_id = u.id
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT 50`
      ),
      getSiteSettings(),
      query("SELECT id, title, section, image FROM gallery_images ORDER BY position, id"),
      query("SELECT id, question, answer FROM faqs ORDER BY position, id"),
    ]);

    const blocks = {};
    for (const row of cmsBlocks) {
      blocks[row.block_key] = {
        ...row,
        draft: parseJsonSafe(row.draft_json, {}),
        published: parseJsonSafe(row.published_json, {}),
      };
    }

    const sections = {};
    const sectionMeta = {};
    const { DEFAULT_CMS } = require("../services/cmsService");
    for (const key of VALID_SECTIONS) {
      const block = blocks[key];
      const saved = { ...(block?.published || {}), ...(block?.draft || {}) };
      const fallback = { ...(DEFAULT_CMS[key] || {}) };
      if (key === "general" || key === "contact") {
        for (const field of Object.keys(fallback)) {
          if (siteSettings[field] !== undefined) fallback[field] = siteSettings[field];
        }
      }
      sections[key] = { ...fallback, ...saved };
      for (const [editorKey, publicKey] of Object.entries(SECTION_ALIASES[key] || {})) {
        if (!Object.hasOwn(saved, editorKey)) sections[key][editorKey] = sections[key][publicKey] ?? "";
      }
      sectionMeta[key] = { hasDraft: block?.status === "DRAFT", updatedAt: block?.updated_at || null };
    }

    return res.render("manage/website", {
      title: "Website Management",
      activeTab,
      blocks,
      cmsBlocks,
      media: media.map((row) => ({ ...row, is_visible: row.is_published })),
      faqs: faqs.map((row) => ({ ...row, is_visible: row.is_published })),
      announcements: announcements.map((row) => ({ ...row, is_active: row.is_visible, start_date: row.starts_at, end_date: row.ends_at })),
      policies,
      revisions: revisions.map((row) => ({ ...row, section: row.entity_key, author_name: row.actor_name })),
      siteSettings,
      sections,
      sectionMeta,
      legacyMedia,
      legacyFaqs,
      policySlugs: POLICY_SLUGS,
    });
  } catch (err) {
    return next(err);
  }
}

async function saveSection(req, res, next) {
  try {
    const section = String(req.body.section || req.query.tab || "").trim();
    if (!VALID_SECTIONS.includes(section)) {
      req.flash("error", "Invalid website section.");
      return res.redirect("/panel/website/");
    }

    const intent = String(req.body.intent || "draft").trim().toLowerCase();
    if (!VALID_INTENTS.includes(intent)) {
      req.flash("error", "Invalid save action.");
      return res.redirect(`/panel/website/?tab=${encodeURIComponent(section)}`);
    }

    const existing = await queryOne("SELECT * FROM cms_blocks WHERE block_key = ?", [section]);

    if (intent === "reset") {
      const publishedJson = existing ? existing.published_json : "{}";
      await withTransaction(async (conn) => {
        if (existing) {
          await query(
            `UPDATE cms_blocks
             SET draft_json = published_json, status = 'PUBLISHED', updated_by = ?, updated_at = CURRENT_TIMESTAMP
             WHERE block_key = ?`,
            [req.user.id, section],
            conn
          );
        } else {
          await query(
            `INSERT INTO cms_blocks (block_key, draft_json, published_json, status, updated_by, updated_at)
             VALUES (?, '{}', '{}', 'PUBLISHED', ?, CURRENT_TIMESTAMP)`,
            [section, req.user.id],
            conn
          );
        }
        await query(
          `INSERT INTO cms_revisions (entity_type, entity_key, action, snapshot_json, note, actor_id)
           VALUES ('block', ?, 'reset', ?, 'Reset draft to published', ?)`,
          [section, publishedJson, req.user.id],
          conn
        );
      });
      await audit(req, `Reset website section draft: ${section}`);
      invalidateCmsCache();
      req.flash("success", "Draft reset to published version.");
      return res.redirect(`/panel/website/?tab=${encodeURIComponent(section)}`);
    }

    const errors = [];
    const payload = { ...parseJsonSafe(existing?.published_json, {}), ...parseJsonSafe(existing?.draft_json, {}) };
    const ignoredKeys = new Set(["_csrf", "section", "intent", "note"]);
    for (const [key, val] of Object.entries(req.body || {})) {
      if (ignoredKeys.has(key)) continue;
      if (!/^[a-zA-Z0-9_]{1,64}$/.test(key)) continue;
      if (["__proto__", "prototype", "constructor"].includes(key)) continue;
      payload[key] = sanitizeSectionValue(key, key.startsWith('show_') ? postedFlag(val) : val, errors);
      const publicKey = SECTION_ALIASES[section]?.[key];
      if (publicKey) payload[publicKey] = payload[key];
    }

    if (Object.prototype.hasOwnProperty.call(payload, "hotel_name") && !String(payload.hotel_name || "").trim()) {
      errors.push("Hotel name is required.");
    }
    if (Object.prototype.hasOwnProperty.call(payload, "email") && payload.email && !isEmail(payload.email)) {
      errors.push("Enter a valid contact email address.");
    }
    if (Object.prototype.hasOwnProperty.call(payload, "pin_code") && payload.pin_code && !isValidPinCode(payload.pin_code)) {
      errors.push("Enter a valid 6-digit PIN code.");
    }

    if (errors.length > 0) {
      req.flash("error", errors[0]);
      return res.redirect(`/panel/website/?tab=${encodeURIComponent(section)}`);
    }

    const jsonStr = JSON.stringify(payload);
    const note = sanitizeText(req.body.note || "", 255);

    await withTransaction(async (conn) => {
      if (intent === "publish") {
        if (existing) {
          await query(
            `UPDATE cms_blocks
             SET draft_json = ?, published_json = ?, status = 'PUBLISHED',
                 updated_by = ?, published_by = ?, published_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
             WHERE block_key = ?`,
            [jsonStr, jsonStr, req.user.id, req.user.id, section],
            conn
          );
        } else {
          await query(
            `INSERT INTO cms_blocks
               (block_key, draft_json, published_json, status, updated_by, published_by, published_at, updated_at)
             VALUES (?, ?, ?, 'PUBLISHED', ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [section, jsonStr, jsonStr, req.user.id, req.user.id],
            conn
          );
        }
        await syncSiteSettingsFromBlock(payload, conn);
      } else {
        if (existing) {
          await query(
            `UPDATE cms_blocks
             SET draft_json = ?, status = 'DRAFT', updated_by = ?, updated_at = CURRENT_TIMESTAMP
             WHERE block_key = ?`,
            [jsonStr, req.user.id, section],
            conn
          );
        } else {
          await query(
            `INSERT INTO cms_blocks
               (block_key, draft_json, published_json, status, updated_by, updated_at)
             VALUES (?, ?, '{}', 'DRAFT', ?, CURRENT_TIMESTAMP)`,
            [section, jsonStr, req.user.id],
            conn
          );
        }
      }

      await query(
        `INSERT INTO cms_revisions (entity_type, entity_key, action, snapshot_json, note, actor_id)
         VALUES ('block', ?, ?, ?, ?, ?)`,
        [section, intent, jsonStr, note, req.user.id],
        conn
      );
    });

    await audit(req, `${intent === "publish" ? "Published" : "Saved draft for"} website section: ${section}`);
    invalidateCmsCache();
    req.flash("success", intent === "publish" ? "Section published to live website." : "Section draft saved.");
    return res.redirect(`/panel/website/?tab=${encodeURIComponent(section)}`);
  } catch (err) {
    return next(err);
  }
}

async function manageMedia(req, res, next) {
  try {
    if (req.body.is_visible !== undefined && req.body.is_published === undefined) req.body.is_published = postedFlag(req.body.is_visible);
    const action = String(req.body.action || (req.file ? "upload" : "")).trim().toLowerCase();

    if (action === "upload") {
      if (!req.file || !req.file.storedPath) {
        req.flash("error", "Please select a valid JPEG, PNG, or WebP image (max 5 MB).");
        return res.redirect("/panel/website/?tab=media");
      }

      const stored = String(req.file.storedPath);
      const url = /^https?:\/\//i.test(stored) || stored.startsWith("/") ? stored : `/uploads/${stored}`;
      const baseName = path.basename(req.file.originalname || "cms-image", path.extname(req.file.originalname || ""));
      const title = sanitizeText(req.body.title || baseName || "Website image", 150) || "Website image";
      const altText = sanitizeText(req.body.alt_text || title, 255);
      const category = sanitizeText(req.body.category || req.body.page_target || "general", 40) || "general";
      const sortOrder = Number.isFinite(Number(req.body.sort_order)) ? Math.trunc(Number(req.body.sort_order)) : 0;
      const isPublished = String(req.body.is_published ?? "1") === "0" ? 0 : 1;

      await query(
        `INSERT INTO cms_media (title, alt_text, category, url, sort_order, is_published, uploaded_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [title, altText, category, url, sortOrder, isPublished, req.user.id]
      );
      await audit(req, `Uploaded CMS media: ${title}`);
      invalidateCmsCache();
      req.flash("success", "Media image uploaded.");
      return res.redirect("/panel/website/?tab=media");
    }

    if (action === "update") {
      const id = parsePositiveInt(req.body.id || req.body.media_id);
      if (!id) {
        req.flash("error", "Invalid media item.");
        return res.redirect("/panel/website/?tab=media");
      }
      const existing = await queryOne("SELECT * FROM cms_media WHERE id = ?", [id]);
      if (!existing) {
        req.flash("error", "Media item not found.");
        return res.redirect("/panel/website/?tab=media");
      }

      const title = sanitizeText(req.body.title ?? existing.title, 150);
      if (!title) {
        req.flash("error", "Media title is required.");
        return res.redirect("/panel/website/?tab=media");
      }
      const altText = sanitizeText(req.body.alt_text ?? existing.alt_text, 255);
      const category = sanitizeText(req.body.category || req.body.page_target || existing.category, 40) || "general";
      const sortOrder = Number.isFinite(Number(req.body.sort_order))
        ? Math.trunc(Number(req.body.sort_order))
        : existing.sort_order;
      const isPublished =
        req.body.is_published !== undefined
          ? (["1", "true", "on"].includes(String(req.body.is_published).toLowerCase()) ? 1 : 0)
          : existing.is_published;

      await query(
        `UPDATE cms_media
         SET title = ?, alt_text = ?, category = ?, sort_order = ?, is_published = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [title, altText, category, sortOrder, isPublished, id]
      );
      await audit(req, `Updated CMS media #${id}: ${title}`);
      invalidateCmsCache();
      req.flash("success", "Media details updated.");
      return res.redirect("/panel/website/?tab=media");
    }

    if (action === "delete") {
      const id = parsePositiveInt(req.body.id || req.body.media_id);
      if (!id) {
        req.flash("error", "Invalid media item.");
        return res.redirect("/panel/website/?tab=media");
      }
      const existing = await queryOne("SELECT * FROM cms_media WHERE id = ?", [id]);
      if (!existing) {
        req.flash("error", "Media item not found.");
        return res.redirect("/panel/website/?tab=media");
      }

      const needles = new Set([existing.url]);
      if (existing.url.startsWith("/uploads/")) {
        needles.add(existing.url.slice("/uploads/".length));
      } else if (!existing.url.startsWith("http")) {
        needles.add(`/uploads/${existing.url}`);
      }

      const publishedBlocks = await query(
        "SELECT block_key, published_json FROM cms_blocks WHERE published_json IS NOT NULL AND published_json != '' AND published_json != '{}'"
      );
      for (const block of publishedBlocks) {
        for (const needle of needles) {
          if (needle && block.published_json.includes(needle)) {
            req.flash("error", `Cannot delete media: still referenced in published "${block.block_key}" section.`);
            return res.redirect("/panel/website/?tab=media");
          }
        }
      }

      const announcements = await query("SELECT id, title, message, link_url FROM cms_announcements");
      for (const ann of announcements) {
        for (const needle of needles) {
          if (needle && (String(ann.link_url || "").includes(needle) || String(ann.message || "").includes(needle))) {
            req.flash("error", `Cannot delete media: still referenced in announcement "${ann.title}".`);
            return res.redirect("/panel/website/?tab=media");
          }
        }
      }

      await query("DELETE FROM cms_media WHERE id = ?", [id]);
      if (existing.url.startsWith("/uploads/cms/")) {
        const diskPath = path.join(env.uploadsDir, "cms", path.basename(existing.url));
        await fs.unlink(diskPath).catch(() => {});
      }
      await audit(req, `Deleted CMS media #${id}: ${existing.title}`);
      invalidateCmsCache();
      req.flash("success", "Media item deleted.");
      return res.redirect("/panel/website/?tab=media");
    }

    req.flash("error", "Unsupported media action.");
    return res.redirect("/panel/website/?tab=media");
  } catch (err) {
    return next(err);
  }
}

async function manageFaqs(req, res, next) {
  try {
    if (req.body.is_visible !== undefined && req.body.is_published === undefined) req.body.is_published = postedFlag(req.body.is_visible);
    const action = String(req.body.action || "create").trim().toLowerCase();

    if (action === "create") {
      const category = sanitizeText(req.body.category || "General", 60) || "General";
      const question = sanitizeText(req.body.question || "", 300);
      const answer = sanitizeRichText(req.body.answer || "", 10000);
      const sortOrder = Number.isFinite(Number(req.body.sort_order)) ? Math.trunc(Number(req.body.sort_order)) : 0;
      const isPublished = String(req.body.is_published ?? "1") === "0" ? 0 : 1;

      if (!question || !answer) {
        req.flash("error", "Question and answer are required.");
        return res.redirect("/panel/website/?tab=faqs");
      }

      await query(
        `INSERT INTO cms_faqs (category, question, answer, sort_order, is_published, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [category, question, answer, sortOrder, isPublished, req.user.id]
      );
      await audit(req, `Created FAQ: ${question.slice(0, 80)}`);
      invalidateCmsCache();
      req.flash("success", "FAQ added.");
      return res.redirect("/panel/website/?tab=faqs");
    }

    if (action === "update") {
      const id = parsePositiveInt(req.body.id || req.body.faq_id);
      if (!id) {
        req.flash("error", "Invalid FAQ ID.");
        return res.redirect("/panel/website/?tab=faqs");
      }
      const existing = await queryOne("SELECT * FROM cms_faqs WHERE id = ?", [id]);
      if (!existing) {
        req.flash("error", "FAQ not found.");
        return res.redirect("/panel/website/?tab=faqs");
      }

      const category = sanitizeText(req.body.category ?? existing.category, 60) || "General";
      const question = sanitizeText(req.body.question ?? existing.question, 300);
      const answer = sanitizeRichText(req.body.answer ?? existing.answer, 10000);
      const sortOrder = Number.isFinite(Number(req.body.sort_order))
        ? Math.trunc(Number(req.body.sort_order))
        : existing.sort_order;
      const isPublished =
        req.body.is_published !== undefined
          ? (["1", "true", "on"].includes(String(req.body.is_published).toLowerCase()) ? 1 : 0)
          : existing.is_published;

      if (!question || !answer) {
        req.flash("error", "Question and answer are required.");
        return res.redirect("/panel/website/?tab=faqs");
      }

      await query(
        `UPDATE cms_faqs
         SET category = ?, question = ?, answer = ?, sort_order = ?, is_published = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [category, question, answer, sortOrder, isPublished, req.user.id, id]
      );
      await audit(req, `Updated FAQ #${id}`);
      invalidateCmsCache();
      req.flash("success", "FAQ updated.");
      return res.redirect("/panel/website/?tab=faqs");
    }

    if (action === "delete") {
      const id = parsePositiveInt(req.body.id || req.body.faq_id);
      if (!id) {
        req.flash("error", "Invalid FAQ ID.");
        return res.redirect("/panel/website/?tab=faqs");
      }
      await query("DELETE FROM cms_faqs WHERE id = ?", [id]);
      await audit(req, `Deleted FAQ #${id}`);
      invalidateCmsCache();
      req.flash("success", "FAQ deleted.");
      return res.redirect("/panel/website/?tab=faqs");
    }

    if (action === "reorder") {
      const updates = [];
      if (typeof req.body.order === "string") {
        const parsed = parseJsonSafe(req.body.order, null);
        if (Array.isArray(parsed)) {
          parsed.forEach((item, idx) => {
            if (typeof item === "object" && item !== null) {
              const id = parsePositiveInt(item.id);
              const order = Number.isFinite(Number(item.sort_order)) ? Math.trunc(Number(item.sort_order)) : idx;
              if (id) updates.push([order, id]);
            } else {
              const id = parsePositiveInt(item);
              if (id) updates.push([idx, id]);
            }
          });
        } else {
          req.body.order.split(",").forEach((rawId, idx) => {
            const id = parsePositiveInt(rawId);
            if (id) updates.push([idx, id]);
          });
        }
      } else if (req.body.orders && typeof req.body.orders === "object") {
        for (const [rawId, rawOrder] of Object.entries(req.body.orders)) {
          const id = parsePositiveInt(rawId);
          const order = Number.isFinite(Number(rawOrder)) ? Math.trunc(Number(rawOrder)) : 0;
          if (id) updates.push([order, id]);
        }
      } else if (Array.isArray(req.body.ids)) {
        req.body.ids.forEach((rawId, idx) => {
          const id = parsePositiveInt(rawId);
          const order = Array.isArray(req.body.sort_orders) && Number.isFinite(Number(req.body.sort_orders[idx]))
            ? Math.trunc(Number(req.body.sort_orders[idx]))
            : idx;
          if (id) updates.push([order, id]);
        });
      }

      if (updates.length === 0) {
        req.flash("error", "No FAQ order values provided.");
        return res.redirect("/panel/website/?tab=faqs");
      }

      await withTransaction(async (conn) => {
        for (const [order, id] of updates) {
          await query(
            "UPDATE cms_faqs SET sort_order = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            [order, req.user.id, id],
            conn
          );
        }
      });
      await audit(req, "Reordered website FAQs");
      invalidateCmsCache();
      req.flash("success", "FAQ order updated.");
      return res.redirect("/panel/website/?tab=faqs");
    }

    req.flash("error", "Unsupported FAQ action.");
    return res.redirect("/panel/website/?tab=faqs");
  } catch (err) {
    return next(err);
  }
}

async function managePolicies(req, res, next) {
  try {
    const slug = String(req.body.slug || "").trim().toLowerCase();
    if (!POLICY_SLUGS.includes(slug)) {
      req.flash("error", "Invalid policy page.");
      return res.redirect("/panel/website/?tab=policies");
    }

    const intent = String(req.body.intent || "draft").trim().toLowerCase();
    if (!["draft", "publish"].includes(intent)) {
      req.flash("error", "Invalid policy action.");
      return res.redirect(`/panel/website/?tab=policies&slug=${encodeURIComponent(slug)}`);
    }

    if (
      req.body.allow_online_payment === "1" ||
      req.body.allow_online_payment === "true" ||
      req.body.online_payment === "1" ||
      req.body.payment_gateway ||
      req.body.upi_id
    ) {
      req.flash("error", "Online payment methods are not allowed. THE TAJ supports Pay at Hotel only.");
      return res.redirect(`/panel/website/?tab=policies&slug=${encodeURIComponent(slug)}`);
    }

    const title = sanitizeText(req.body.title || "", 150);
    const body = sanitizeRichText(req.body.body || "", 30000);
    if (!title || !body) {
      req.flash("error", "Policy title and content are required.");
      return res.redirect(`/panel/website/?tab=policies&slug=${encodeURIComponent(slug)}`);
    }

    if (containsOnlinePaymentAllowance(`${title} ${body}`)) {
      req.flash("error", "Online payment methods are not allowed in policies. Only Pay at Hotel is supported.");
      return res.redirect(`/panel/website/?tab=policies&slug=${encodeURIComponent(slug)}`);
    }

    const effectiveDate = parseIsoDate(req.body.effective_date);
    if (effectiveDate === undefined) {
      req.flash("error", "Effective date must be a valid YYYY-MM-DD date.");
      return res.redirect(`/panel/website/?tab=policies&slug=${encodeURIComponent(slug)}`);
    }

    const note = sanitizeText(req.body.note || "", 255);
    const status = intent === "publish" ? "PUBLISHED" : "DRAFT";
    const snapshotJson = JSON.stringify({ slug, title, body, effective_date: effectiveDate, status });

    await withTransaction(async (conn) => {
      await query(
        "INSERT IGNORE INTO content_pages (slug, title, body) VALUES (?, ?, ?)",
        [slug, title.slice(0, 120), body],
        conn
      );

      if (intent === "publish") {
        await query(
          `UPDATE content_pages
           SET title = ?, body = ?, draft_title = ?, draft_body = ?, status = 'PUBLISHED',
               effective_date = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
           WHERE slug = ?`,
          [title.slice(0, 120), body, title, body, effectiveDate, req.user.id, slug],
          conn
        );
      } else {
        await query(
          `UPDATE content_pages
           SET draft_title = ?, draft_body = ?, status = 'DRAFT',
               effective_date = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
           WHERE slug = ?`,
          [title, body, effectiveDate, req.user.id, slug],
          conn
        );
      }

      await query(
        `INSERT INTO cms_revisions (entity_type, entity_key, action, snapshot_json, note, actor_id)
         VALUES ('policy', ?, ?, ?, ?, ?)`,
        [slug, intent, snapshotJson, note, req.user.id],
        conn
      );
    });

    await audit(req, `${intent === "publish" ? "Published" : "Saved draft for"} policy: ${slug}`);
    invalidateCmsCache();
    req.flash("success", intent === "publish" ? "Policy published." : "Policy draft saved.");
    return res.redirect(`/panel/website/?tab=policies&slug=${encodeURIComponent(slug)}`);
  } catch (err) {
    return next(err);
  }
}

async function manageAnnouncements(req, res, next) {
  try {
    if (req.body.is_active !== undefined && req.body.is_visible === undefined) req.body.is_visible = postedFlag(req.body.is_active);
    if (req.body.start_date !== undefined && req.body.starts_at === undefined) req.body.starts_at = req.body.start_date;
    if (req.body.end_date !== undefined && req.body.ends_at === undefined) req.body.ends_at = req.body.end_date;
    const action = String(req.body.action || "create").trim().toLowerCase();

    if (action === "create" || action === "update") {
      const id = action === "update" ? parsePositiveInt(req.body.id || req.body.announcement_id) : null;
      if (action === "update" && !id) {
        req.flash("error", "Invalid announcement ID.");
        return res.redirect("/panel/website/?tab=announcements");
      }

      const title = sanitizeText(req.body.title || "", 160);
      const message = sanitizeText(req.body.message || "", 4000);
      const rawVariant = String(req.body.variant || "info").trim().toLowerCase();
      const variant = VALID_ANNOUNCEMENT_VARIANTS.has(rawVariant) ? rawVariant : "info";
      const linkLabel = sanitizeText(req.body.link_label || "", 80);
      const rawLinkUrl = String(req.body.link_url || "").trim();
      if (rawLinkUrl && !isSafeUrl(rawLinkUrl)) {
        req.flash("error", "Announcement link URL is invalid.");
        return res.redirect("/panel/website/?tab=announcements");
      }
      const linkUrl = sanitizeUrl(rawLinkUrl, 500);
      const startsAt = parseIsoDate(req.body.starts_at);
      const endsAt = parseIsoDate(req.body.ends_at);
      if (startsAt === undefined || endsAt === undefined) {
        req.flash("error", "Announcement start and end dates must be valid YYYY-MM-DD dates.");
        return res.redirect("/panel/website/?tab=announcements");
      }
      if (startsAt && endsAt && endsAt < startsAt) {
        req.flash("error", "End date cannot be earlier than start date.");
        return res.redirect("/panel/website/?tab=announcements");
      }
      if (!title || !message) {
        req.flash("error", "Announcement title and message are required.");
        return res.redirect("/panel/website/?tab=announcements");
      }

      const isVisible = ["0", "false", "off"].includes(String(req.body.is_visible ?? "1").toLowerCase()) ? 0 : 1;
      const sortOrder = Number.isFinite(Number(req.body.sort_order)) ? Math.trunc(Number(req.body.sort_order)) : 0;

      if (action === "update") {
        await query(
          `UPDATE cms_announcements
           SET title = ?, message = ?, variant = ?, link_label = ?, link_url = ?,
               starts_at = ?, ends_at = ?, is_visible = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [title, message, variant, linkLabel, linkUrl, startsAt, endsAt, isVisible, sortOrder, id]
        );
        await audit(req, `Updated announcement #${id}: ${title}`);
        req.flash("success", "Announcement updated.");
      } else {
        await query(
          `INSERT INTO cms_announcements
             (title, message, variant, link_label, link_url, starts_at, ends_at, is_visible, sort_order, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          [title, message, variant, linkLabel, linkUrl, startsAt, endsAt, isVisible, sortOrder, req.user.id]
        );
        await audit(req, `Created announcement: ${title}`);
        req.flash("success", "Announcement created.");
      }
      invalidateCmsCache();
      return res.redirect("/panel/website/?tab=announcements");
    }

    if (action === "toggle") {
      const id = parsePositiveInt(req.body.id || req.body.announcement_id);
      if (!id) {
        req.flash("error", "Invalid announcement ID.");
        return res.redirect("/panel/website/?tab=announcements");
      }
      const existing = await queryOne("SELECT id, title, is_visible FROM cms_announcements WHERE id = ?", [id]);
      if (!existing) {
        req.flash("error", "Announcement not found.");
        return res.redirect("/panel/website/?tab=announcements");
      }
      const nextVisible = existing.is_visible ? 0 : 1;
      await query(
        "UPDATE cms_announcements SET is_visible = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [nextVisible, id]
      );
      await audit(req, `${nextVisible ? "Enabled" : "Disabled"} announcement #${id}: ${existing.title}`);
      invalidateCmsCache();
      req.flash("success", `Announcement ${nextVisible ? "shown" : "hidden"}.`);
      return res.redirect("/panel/website/?tab=announcements");
    }

    if (action === "delete") {
      const id = parsePositiveInt(req.body.id || req.body.announcement_id);
      if (!id) {
        req.flash("error", "Invalid announcement ID.");
        return res.redirect("/panel/website/?tab=announcements");
      }
      await query("DELETE FROM cms_announcements WHERE id = ?", [id]);
      await audit(req, `Deleted announcement #${id}`);
      invalidateCmsCache();
      req.flash("success", "Announcement deleted.");
      return res.redirect("/panel/website/?tab=announcements");
    }

    req.flash("error", "Unsupported announcement action.");
    return res.redirect("/panel/website/?tab=announcements");
  } catch (err) {
    return next(err);
  }
}

async function restoreRevision(req, res, next) {
  try {
    const revId = parsePositiveInt(req.params.revId);
    if (!revId) {
      req.flash("error", "Invalid revision ID.");
      return res.redirect("/panel/website/?tab=revisions");
    }

    const rev = await queryOne("SELECT * FROM cms_revisions WHERE id = ?", [revId]);
    if (!rev) {
      req.flash("error", "Revision not found.");
      return res.redirect("/panel/website/?tab=revisions");
    }

    const snapshot = parseJsonSafe(rev.snapshot_json, null);
    if (!snapshot) {
      req.flash("error", "Revision snapshot is corrupted or empty.");
      return res.redirect("/panel/website/?tab=revisions");
    }

    const publishNow =
      String(req.body.intent || "").trim().toLowerCase() === "publish" ||
      ["1", "true", "on"].includes(String(req.body.publish || "").toLowerCase());

    await withTransaction(async (conn) => {
      if (rev.entity_type === "block") {
        const blockKey = rev.entity_key;
        const existing = await queryOne("SELECT block_key FROM cms_blocks WHERE block_key = ?", [blockKey], conn);
        if (publishNow) {
          if (existing) {
            await query(
              `UPDATE cms_blocks
               SET draft_json = ?, published_json = ?, status = 'PUBLISHED',
                   updated_by = ?, published_by = ?, published_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
               WHERE block_key = ?`,
              [rev.snapshot_json, rev.snapshot_json, req.user.id, req.user.id, blockKey],
              conn
            );
          } else {
            await query(
              `INSERT INTO cms_blocks
                 (block_key, draft_json, published_json, status, updated_by, published_by, published_at, updated_at)
               VALUES (?, ?, ?, 'PUBLISHED', ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
              [blockKey, rev.snapshot_json, rev.snapshot_json, req.user.id, req.user.id],
              conn
            );
          }
          await syncSiteSettingsFromBlock(snapshot, conn);
        } else if (existing) {
          await query(
            `UPDATE cms_blocks
             SET draft_json = ?, status = 'DRAFT', updated_by = ?, updated_at = CURRENT_TIMESTAMP
             WHERE block_key = ?`,
            [rev.snapshot_json, req.user.id, blockKey],
            conn
          );
        } else {
          await query(
            `INSERT INTO cms_blocks
               (block_key, draft_json, published_json, status, updated_by, updated_at)
             VALUES (?, ?, '{}', 'DRAFT', ?, CURRENT_TIMESTAMP)`,
            [blockKey, rev.snapshot_json, req.user.id],
            conn
          );
        }
      } else if (rev.entity_type === "policy") {
        const slug = rev.entity_key;
        const title = sanitizeText(snapshot.title || "", 150);
        const body = sanitizeRichText(snapshot.body || "", 30000);
        const effectiveDate = parseIsoDate(snapshot.effective_date) || null;
        if (containsOnlinePaymentAllowance(`${title} ${body}`)) {
          throw Object.assign(new Error("Revision contains disallowed online payment methods."), { status: 400 });
        }
        await query(
          "INSERT IGNORE INTO content_pages (slug, title, body) VALUES (?, ?, ?)",
          [slug, title.slice(0, 120) || slug, body || ""],
          conn
        );
        if (publishNow) {
          await query(
            `UPDATE content_pages
             SET title = ?, body = ?, draft_title = ?, draft_body = ?, status = 'PUBLISHED',
                 effective_date = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
             WHERE slug = ?`,
            [title.slice(0, 120), body, title, body, effectiveDate, req.user.id, slug],
            conn
          );
        } else {
          await query(
            `UPDATE content_pages
             SET draft_title = ?, draft_body = ?, status = 'DRAFT',
                 effective_date = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
             WHERE slug = ?`,
            [title, body, effectiveDate, req.user.id, slug],
            conn
          );
        }
      }

      await query(
        `INSERT INTO cms_revisions (entity_type, entity_key, action, snapshot_json, note, actor_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          rev.entity_type,
          rev.entity_key,
          publishNow ? "restore_publish" : "restore_draft",
          rev.snapshot_json,
          `Restored from revision #${revId}`,
          req.user.id,
        ],
        conn
      );
    });

    await audit(req, `Restored CMS revision #${revId} (${rev.entity_type}:${rev.entity_key})${publishNow ? " and published" : ""}`);
    invalidateCmsCache();
    req.flash("success", publishNow ? "Revision restored and published." : "Revision restored to draft.");
    const targetTab = rev.entity_type === "policy" ? `policies&slug=${encodeURIComponent(rev.entity_key)}` : rev.entity_key;
    return res.redirect(`/panel/website/?tab=${targetTab}`);
  } catch (err) {
    if (err && err.status === 400) {
      req.flash("error", err.message);
      return res.redirect("/panel/website/?tab=revisions");
    }
    return next(err);
  }
}

module.exports = {
  mediaUploadMiddleware,
  dashboard,
  saveSection,
  manageMedia,
  manageFaqs,
  managePolicies,
  manageAnnouncements,
  restoreRevision,
};
