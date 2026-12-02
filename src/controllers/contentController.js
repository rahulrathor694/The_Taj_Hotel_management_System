const { query, queryOne } = require("../config/database");
const db = require("../config/database");
const { getSiteSettings } = require("../services/siteService");
const { normalizeFields } = require("../utils/formHelpers");

async function policyText(slug) {
  const s = await getSiteSettings();
  const policies = {
    booking: ["Booking conditions", `Reservations are priced for the selected room, dates and guest count. Review the quoted room charges, discounts and configured taxes before submitting. Reservations remain pending until the hotel confirms them. The only supported payment method is Pay at Hotel: cash is collected by authorized reception or accounts staff, and a receipt is issued. Confirmation alone does not mark a reservation as paid. Contact the hotel before arranging early arrival, late departure, an additional bed or accessibility support; availability and any extra charges must be agreed first.`],
    cancellation: ["Cancellation and changes", `Cancel or change an eligible reservation from your account. Changes close ${s.modify_hours} hours before arrival. Confirmed reservations may be cancelled without a cancellation fee at least ${s.free_cancel_hours} hours before arrival. After this window, the configured cancellation fee is ${Number(s.cancel_fee_percent)}% of the room booking total. Any cash refund is reviewed and recorded by authorized hotel staff; there is no automatic bank refund. Your reservation record shows the applicable fee and outstanding balance.`],
    privacy: ["Privacy information", "The system stores account contact details, reservations, service requests, payment receipts and employee records to operate the property. Staff access is limited by assigned permissions. The application does not ask for card numbers, CVV, PINs or online payment credentials. Contact the configured hotel contact to request a correction or ask about retention and deletion. Financial records may need to remain available for reconciliation. This operational notice must be reviewed and completed by the hotel owner before a public launch."],
    terms: ["Terms of use", "Use your own account and provide accurate guest and contact details. Keep your password and account invitation links private. Room and venue reservations are subject to availability and confirmation. Do not use the system to access another guest's or employee's information. Prices and configured policies are shown during reservation. THE TAJ in this repository is a fictional independent hotel project and has no affiliation with any existing hotel brand. Property-specific legal terms must be reviewed by the hotel owner before launch."],
    accessibility: ["Accessibility", "The website supports keyboard navigation, visible focus and readable layouts at different screen sizes. To discuss a room, route through the property, bathroom layout, dietary needs or assistance during your stay, contact the hotel before booking. Physical accessibility features have not been verified in this project; do not assume a room meets a particular access requirement without confirmation from the property."],
    "check-in": ["Arrival and departure", "Standard arrival is from 14:00 and departure is by 11:00 in the property's configured local time. Bring the identity documents requested by the hotel and your booking reference. Room access depends on a confirmed reservation and completion of room preparation. Early check-in, late check-out and room reassignment require reception approval. Settle outstanding room and service charges in cash before departure and collect your final invoice."],
    "guest-policy": ["Guest policy", "Guests must present valid government-issued photo identification at check-in. Registered guests are responsible for their visitors and adherence to room occupancy limits. Quiet hours are observed from 22:00 to 07:00 across all guest floors."],
    "payment-policy": ["Payment policy", "THE TAJ operates exclusively on a Pay at Hotel basis. No online card, UPI, or advance gateway payment is collected on this website. Room, dining, and service charges are settled in cash at reception or accounts, and an itemized receipt is issued for every payment."],
    "hotel-rules": ["Hotel rules", "Smoking is prohibited inside guest rooms and enclosed public areas. Pets are not permitted unless explicitly approved in advance by management. Damage to hotel property or missing items will be assessed and billed to the guest folio prior to departure."],
    "cookie-policy": ["Cookie policy", "This website uses essential session and security cookies (including CSRF protection) required for authentication, reservation configuration, and portal navigation. No third-party advertising or tracking cookies are used."],
  };
  return policies[slug];
}

function sanitizePolicyText(value) {
  return String(value || "")
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "")
    .trim();
}

async function about(req, res, next) { try { res.render("public/about", { title: "About the hotel" }); } catch (err) { next(err); } }
async function policy(req, res, next) {
  try {
    const slug = req.params.slug;
    const defaults = await policyText(slug);
    if (!defaults) return res.status(404).render("errors/404");

    const cms = res.locals.cms || {};
    const preview = Boolean(res.locals.isCmsPreview);
    const cmsPolicy =
      cms[slug] ||
      cms[`policy_${slug}`] ||
      cms[`policy-${slug}`] ||
      (cms.policies && cms.policies[slug]) ||
      null;

    let cmsTitle = "";
    let cmsBody = "";
    if (cmsPolicy && typeof cmsPolicy === "object") {
      const source = preview && cmsPolicy.draft && typeof cmsPolicy.draft === "object" ? cmsPolicy.draft : cmsPolicy;
      const isPublished = preview || !cmsPolicy.status || String(cmsPolicy.status).toUpperCase() === "PUBLISHED";
      if (isPublished) {
        cmsTitle = sanitizePolicyText(source.title || source.heading || "");
        cmsBody = sanitizePolicyText(source.body || source.content || "");
      }
    }

    const custom = !cmsBody && db.isDatabaseAvailable
      ? await queryOne("SELECT title, body FROM content_pages WHERE slug = ?", [slug])
      : null;

    const finalTitle = cmsTitle || sanitizePolicyText(custom?.title) || defaults[0];
    const finalBody = cmsBody || sanitizePolicyText(custom?.body) || defaults[1];

    res.render("public/policy", { title: finalTitle, body: finalBody, policySlug: slug });
  } catch (err) { next(err); }
}
async function compare(req, res, next) {
  try {
    const types = db.isDatabaseAvailable ? await query("SELECT * FROM room_types WHERE is_active = 1 ORDER BY price") : require("../config/demoData").DEMO_ROOM_TYPES;
    const roomTypes = await require("./publicController").attachRoomTypeCovers(types);
    res.render("public/compare", { title: "Compare rooms and suites", roomTypes });
  } catch (err) { next(err); }
}
async function edit(req, res, next) {
  try {
    const slug = String(req.query.slug || req.body.slug || "booking");
    const defaults = await policyText(slug);
    if (!defaults) return res.status(404).render("errors/404");
    let values = await queryOne("SELECT title, body FROM content_pages WHERE slug = ?", [slug]) || { title: defaults[0], body: defaults[1] };
    if (req.method === "POST") {
      const title = String(req.body.title || "").trim().slice(0, 120);
      const body = String(req.body.body || "").trim().slice(0, 30000);
      if (title && body) {
        await require("../config/database").withTransaction(async (conn) => {
          await query("INSERT IGNORE INTO content_pages (slug, title, body) VALUES (?, ?, ?)", [slug, title, body], conn);
          await query("UPDATE content_pages SET title = ?, body = ?, updated_at = NOW(6) WHERE slug = ?", [title, body, slug], conn);
          await query("INSERT INTO activity_logs (user_id, action) VALUES (?, ?)", [req.user.id, `Updated website policy: ${slug}`], conn);
        });
        req.flash("success", "Website content saved."); return res.redirect(`/panel/content/?slug=${slug}`);
      }
      req.flash("error", "A title and body are required."); values = { title, body };
    }
    res.render("shared/form", { title: "Website policies", button: "Publish content", nonFieldErrors: [], passwordLink: false, fields: normalizeFields([
      { name: "slug", type: "select", label: "Page (select and save to edit)", options: ["booking", "cancellation", "privacy", "terms", "accessibility", "check-in", "guest-policy", "payment-policy", "hotel-rules", "cookie-policy"].map((s) => ({ value: s, label: s })) },
      { name: "title", label: "Page title", required: true, maxLength: 120 },
      { name: "body", type: "textarea", label: "Content", rows: 12, required: true },
    ], { ...values, slug }) });
  } catch (err) { next(err); }
}
module.exports = { about, policy, compare, edit };
