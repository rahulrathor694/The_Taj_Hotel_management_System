const { query } = require("../config/database");
const { getSiteSettings } = require("./siteService");
const { inr } = require("./rulesService");

async function reply(message) {
  const words = new Set((String(message || "").toLowerCase().match(/[a-z]+/g) || []));
  const site = await getSiteSettings();
  const has = (...keys) => keys.some((k) => words.has(k));

  if (has("cancel", "cancellation", "refund")) {
    return (
      `Cancellation is free until ${site.free_cancel_hours} hours before 2:00 PM on arrival day. ` +
      `After that, a confirmed booking is charged ${Number(site.cancel_fee_percent)}%.`
    );
  }
  if (has("timing", "timings", "time", "checkin", "checkout")) {
    return "Check-in is from 2:00 PM and check-out is by 11:00 AM.";
  }
  if (has("price", "prices", "rate", "rates", "cost", "tariff")) {
    const types = await query("SELECT name, price FROM room_types WHERE is_active = 1 ORDER BY price");
    return "Per night before GST: " + types.map((r) => `${r.name} ${inr(r.price)}`).join("; ");
  }
  if (has("category", "categories", "rooms", "types")) {
    const types = await query("SELECT name FROM room_types WHERE is_active = 1 ORDER BY price");
    return "Our room categories: " + types.map((r) => r.name).join(", ") + ".";
  }
  if (has("facility", "facilities", "amenities", "pool", "gym", "parking", "wifi")) {
    const amenities = await query("SELECT name FROM amenities ORDER BY name");
    return `Room facilities include ${amenities.map((a) => a.name).join(", ")}. See the Facilities page for pool, gym and parking.`;
  }
  if (has("contact", "phone", "email", "support", "help")) {
    return `Call ${site.phone}, email ${site.email}, or raise a ticket from your account.`;
  }
  if (has("book", "booking", "reserve", "reservation")) {
    return "Open 'Book a Room', pick dates and guests, choose a room, then sign in to confirm.";
  }

  const faqs = await query("SELECT question, answer FROM faqs ORDER BY position, id");
  for (const faq of faqs) {
    const keys = (String(faq.question || "").toLowerCase().match(/[a-z]+/g) || []).filter((w) => w.length > 4);
    if (keys.some((k) => words.has(k))) {
      return faq.answer;
    }
  }
  return `I can help with rooms, prices, facilities, timings and cancellation. Or call ${site.phone}.`;
}

module.exports = { reply };
