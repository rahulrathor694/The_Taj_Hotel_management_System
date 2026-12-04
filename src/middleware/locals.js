const database = require("../config/database");
const { queryOne } = database;
const { DEMO_NOTIFICATIONS } = require("../config/demoData");
const { STAFF_PERMISSIONS, badgeClass, displayLabel } = require("../config/constants");
const { CODES } = require("../config/permissions");
const { getSiteSettings } = require("../services/siteService");
const { DEFAULT_CMS, getCmsBundle, getActiveAnnouncements } = require("../services/cmsService");
const { hasPerm } = require("./auth");
const { ensureCsrfToken } = require("./csrf");
const rules = require("../services/rulesService");

function mediaUrl(relPath) {
  if (!relPath) return "";
  const s = String(relPath).replace(/\\/g, "/");
  if (s.startsWith("http://") || s.startsWith("https://") || s.startsWith("/")) return s;
  return `/uploads/${s}`;
}

function stars(value) {
  const n = Math.max(0, Math.min(5, Number(value || 0)));
  return "★".repeat(n) + "☆".repeat(5 - n);
}

function truncateWords(text, count = 22) {
  const words = String(text || "").trim().split(/\s+/);
  if (words.length <= count) return String(text || "");
  return words.slice(0, count).join(" ") + "…";
}

function nl2br(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r?\n/g, "<br>");
}

function getInitials(name) {
  const parts = String(name || "T")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "TJ";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

async function injectLocals(req, res, next) {
  try {
    req.flash = (tags, text) => {
      if (!req.session) return;
      if (!Array.isArray(req.session.messages)) req.session.messages = [];
      req.session.messages.push({ tags, text: String(text) });
    };

    const messages = req.session && Array.isArray(req.session.messages) ? req.session.messages : [];
    if (req.session) req.session.messages = [];

    const user = req.user || null;
    const isCmsPreview = req.query?.preview === "1" && user?.role === "ADMIN";
    // These reads are independent. Keep permission/session checks fresh while
    // avoiding an extra database round trip for each shared page component.
    const [site, unreadRow, announcements] = await Promise.all([
      getSiteSettings(),
      user && database.isDatabaseAvailable
        ? queryOne("SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0", [user.id])
        : Promise.resolve(null),
      getActiveAnnouncements({ preview: isCmsPreview }),
    ]);

    const can = {};
    for (const p of STAFF_PERMISSIONS) {
      can[p.code] = hasPerm(user, p.code);
    }
    for (const p of CODES) can[p] = hasPerm(user, p);
    res.locals.demoMode = require("../config/env").demoMode;
    res.locals.previewMode = process.env.PREVIEW_MODE === "true";
    res.locals.profilePreset = req.session?.profilePreset || "ivory-cal";

    let unread = 0;
    if (user && database.isDatabaseAvailable) {
      unread = Number(unreadRow?.cnt || 0);
    } else if (user) {
      unread = DEMO_NOTIFICATIONS.filter((n) => Number(n.user_id) === Number(user.id) && !n.is_read).length;
    }

    const reqPath = req.path || "/";
    const isPanel =
      ["/panel/", "/staff/", "/account/", "/operations/", "/finance/", "/password/", "/notifications/", "/profile/"].some((prefix) =>
        reqPath.startsWith(prefix)
      ) && !reqPath.endsWith("/login/");

    res.locals.site = site;
    res.locals.user = user;
    let cms = DEFAULT_CMS;
    let cmsAnnouncements = [];
    try {
      [cms, cmsAnnouncements] = await Promise.all([
        getCmsBundle({ preview: isCmsPreview }),
        Promise.resolve(announcements),
      ]);
    } catch {
      cms = DEFAULT_CMS;
      cmsAnnouncements = [];
    }
    res.locals.isCmsPreview = isCmsPreview;
    res.locals.cms = cms;
    res.locals.cmsAnnouncements = cmsAnnouncements;
    res.locals.can = can;
    res.locals.unread = unread;
    res.locals.publicPage = !isPanel;
    res.locals.messages = messages;
    res.locals.csrfToken = ensureCsrfToken(req);
    res.locals.currentPath = reqPath;
    res.locals.queryString = req.originalUrl.includes("?") ? req.originalUrl.split("?")[1] : "";

    res.locals.inr = rules.inr;
    res.locals.stars = stars;
    res.locals.badge = badgeClass;
    res.locals.displayLabel = displayLabel;
    res.locals.formatDate = rules.formatDisplayDate;
    res.locals.formatDateTime = rules.formatDisplayDateTime;
    res.locals.mediaUrl = mediaUrl;
    res.locals.truncateWords = truncateWords;
    res.locals.nl2br = nl2br;
    res.locals.initials = getInitials;
    res.locals.todayDisplay = rules.formatDisplayDate(rules.todayIso());
    res.locals.title = site.hotel_name;

    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  injectLocals,
  mediaUrl,
  stars,
  truncateWords,
  nl2br,
};
