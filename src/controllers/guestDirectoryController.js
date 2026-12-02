const { query, queryOne } = require('../config/database');
const { can } = require('../services/authorizationService');
const rules = require('../services/rulesService');

function allowed(req) {
  return can(req.user, 'guests.view', { department: 'RECEPTION' });
}

async function directory(req, res, next) {
  try {
    if (!allowed(req)) return res.status(403).render('errors/403');
    const today = rules.todayIso();
    const q = String(req.query.q || '').trim().slice(0, 120);
    const status = ['IN_HOUSE', 'UPCOMING', 'CHECKED_OUT', 'REGISTERED'].includes(req.query.status) ? req.query.status : '';
    const verification = ['verified', 'pending'].includes(req.query.verification) ? req.query.verification : '';
    const pageSize = [10, 25, 50].includes(Number(req.query.size)) ? Number(req.query.size) : 10;
    const sort = ['name', 'newest', 'stays'].includes(req.query.sort) ? req.query.sort : 'name';
    const base = `SELECT u.id, u.full_name, u.email, u.mobile, u.is_active, u.date_joined,
      
      CASE WHEN COALESCE(c.id_type, '') <> '' AND COALESCE(c.id_last4, '') <> '' THEN 1 ELSE 0 END AS verified,
      (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = u.id AND b.status IN ('CHECKED_IN','CHECKED_OUT')) AS total_stays,
      (SELECT r.number FROM bookings b JOIN rooms r ON r.id = b.room_id WHERE b.customer_id = u.id AND b.status = 'CHECKED_IN' ORDER BY b.id DESC LIMIT 1) AS room_number,
      CASE WHEN EXISTS (SELECT 1 FROM bookings b WHERE b.customer_id = u.id AND b.status = 'CHECKED_IN') THEN 'IN_HOUSE'
      WHEN EXISTS (SELECT 1 FROM bookings b WHERE b.customer_id = u.id AND b.status IN ('PENDING','CONFIRMED') AND b.check_in >= ?) THEN 'UPCOMING'
      WHEN EXISTS (SELECT 1 FROM bookings b WHERE b.customer_id = u.id AND b.status = 'CHECKED_OUT') THEN 'CHECKED_OUT'
      ELSE 'REGISTERED' END AS guest_status
      FROM users u LEFT JOIN customers c ON c.user_id = u.id WHERE u.role = 'CUSTOMER'`;
    const conditions = [];
    const params = [today];
    if (q) {
      conditions.push('(g.full_name LIKE ? OR g.email LIKE ? OR g.mobile LIKE ? OR g.id = ?)');
      const guestId = Number(q.replace(/^G-/i, ''));
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, Number.isSafeInteger(guestId) && guestId > 0 ? guestId : -1);
    }
    if (status) { conditions.push('g.guest_status = ?'); params.push(status); }
    if (verification) { conditions.push('g.verified = ?'); params.push(verification === 'verified' ? 1 : 0); }
    const filtered = `FROM (${base}) g ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''}`;
    const count = await queryOne(`SELECT COUNT(*) AS n ${filtered}`, params);
    const total = Number(count.n);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pages, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
    const order = { name: 'g.full_name ASC, g.id ASC', newest: 'g.date_joined DESC, g.id DESC', stays: 'g.total_stays DESC, g.id ASC' }[sort];
    const [guestsRaw, totals] = await Promise.all([
      query(`SELECT g.* ${filtered} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]),
      queryOne(`SELECT COUNT(*) AS total, SUM(g.verified) AS verified,
        SUM(CASE WHEN g.guest_status = 'IN_HOUSE' THEN 1 ELSE 0 END) AS in_house,
        SUM(CASE WHEN g.guest_status = 'UPCOMING' THEN 1 ELSE 0 END) AS upcoming FROM (${base}) g`, [today]),
    ]);

    const guestIds = guestsRaw.map((g) => g.id);
    const bookingsByCustomer = new Map();
    if (guestIds.length) {
      const ph = guestIds.map(() => '?').join(', ');
      const bRows = await query(
        `SELECT b.id, b.reference, b.customer_id, b.check_in, b.check_out, b.status, b.total,
                r.number AS room_number, r.floor AS floor, rt.name AS room_type_name,
                (SELECT COALESCE(SUM(p.amount), 0) FROM payments p WHERE p.booking_id = b.id AND p.status = 'SUCCESS') AS paid
         FROM bookings b
         LEFT JOIN rooms r ON b.room_id = r.id
         LEFT JOIN room_types rt ON r.room_type_id = rt.id
         WHERE b.customer_id IN (${ph})
         ORDER BY b.created_at DESC, b.id DESC`,
        guestIds
      );
      for (const b of bRows) {
        const key = String(b.customer_id);
        const list = bookingsByCustomer.get(key) || [];
        const paid = Number(b.paid || 0);
        const totalAmt = Number(b.total || 0);
        const ci = b.check_in instanceof Date ? b.check_in.toISOString().slice(0, 10) : String(b.check_in || '').slice(0, 10);
        const co = b.check_out instanceof Date ? b.check_out.toISOString().slice(0, 10) : String(b.check_out || '').slice(0, 10);
        list.push({
          id: b.id,
          reference: b.reference,
          room_number: b.room_number || '',
          room_type: b.room_type_name || '',
          room_type_name: b.room_type_name || '',
          floor: b.floor != null ? b.floor : '',
          check_in: ci,
          check_out: co,
          status: b.status,
          total: totalAmt,
          paid,
          balance: Math.max(0, Number((totalAmt - paid).toFixed(2))),
          nights: ci && co ? rules.nightsBetween(ci, co) : 0,
        });
        bookingsByCustomer.set(key, list);
      }
    }

    const guests = guestsRaw.map((g) => {
      const allBookings = bookingsByCustomer.get(String(g.id)) || [];
      const inHouseBooking = allBookings.find((b) => b.status === 'CHECKED_IN') || null;
      const upcomingBooking = allBookings.find((b) => ['PENDING', 'CONFIRMED'].includes(b.status) && b.check_in >= today) || null;
      const currentStay = inHouseBooking || upcomingBooking || allBookings[0] || null;
      return {
        ...g,
        verified: Boolean(g.verified),
        current_stay: currentStay,
        recent_bookings: allBookings.slice(0, 10),
      };
    });

    const roomTypes = [...new Set(guests.map((g) => g.current_stay?.room_type_name).filter(Boolean))].sort();
    const floors = [...new Set(guests.map((g) => g.current_stay?.floor).filter((f) => f !== null && f !== undefined && f !== ''))]
      .sort((a, b) => Number(a) - Number(b) || String(a).localeCompare(String(b)));

    return res.render('staff/guests', { title: 'Guests', guests, q, roomTypes, floors, filters: { q, status, verification, sort },
      pagination: { page, pages, total, pageSize }, kpis: { totalGuests: Number(totals.total), verifiedGuests: Number(totals.verified || 0),
        inHouseGuests: Number(totals.in_house || 0), upcomingArrivals: Number(totals.upcoming || 0) } });
  } catch (err) { next(err); }
}

async function details(req, res, next) {
  try {
    if (!allowed(req)) return res.status(403).render('errors/403');
    const id = Number(req.params.pk);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(404).render('errors/404');
    const guest = await queryOne(`SELECT u.id, u.full_name, u.email, u.mobile, u.date_joined,
      c.address, c.city, c.state, c.pin_code,
      CASE WHEN COALESCE(c.id_type,'') <> '' AND COALESCE(c.id_last4,'') <> '' THEN 1 ELSE 0 END AS verified
      FROM users u LEFT JOIN customers c ON c.user_id = u.id WHERE u.id = ? AND u.role = 'CUSTOMER'`, [id]);
    if (!guest) return res.status(404).render('errors/404');
    const [bookings, services] = await Promise.all([
      query(`SELECT b.id, b.reference, b.check_in, b.check_out, b.status, b.total, r.number AS room_number,
        (SELECT COALESCE(SUM(p.amount),0) FROM payments p WHERE p.booking_id=b.id AND p.status='SUCCESS') AS paid
        FROM bookings b JOIN rooms r ON r.id=b.room_id WHERE b.customer_id=? ORDER BY b.check_in DESC, b.id DESC`, [id]),
      query(`SELECT so.id, so.quantity, so.status, so.created_at, s.name, b.reference FROM service_orders so
        JOIN services s ON s.id=so.service_id JOIN bookings b ON b.id=so.booking_id WHERE b.customer_id=? ORDER BY so.created_at DESC`, [id]),
    ]);
    return res.render('partials/guestDetails', { guest, bookings, services, showBilling: can(req.user, 'payments.view', { department: 'ACCOUNTS' }) });
  } catch (err) { next(err); }
}
module.exports = { directory, details };
