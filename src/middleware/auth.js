const database = require("../config/database");
const { queryOne } = database;
const { DEMO_USERS } = require("../config/demoData");

async function loadUser(req, res, next) {
  try {
    req.user = null;
    if (req.session && req.session.userId) {
      let user = null;
      if (!database.isDatabaseAvailable) {
        const reg = req.session.registeredDemoUser;
        const pool = reg ? [...DEMO_USERS, reg] : DEMO_USERS;
        const found = pool.find((u) => u.id === Number(req.session.userId)) || null;
        if (found) {
          const patch = req.session.demoProfilePatch;
          user = patch ? { ...found, ...patch } : found;
        }
      } else {
        user = await queryOne("SELECT * FROM users WHERE id = ? AND is_active = 1", [req.session.userId]);
        if (user && user.role === "STAFF") {
          const staff = await queryOne("SELECT * FROM staff WHERE user_id = ?", [user.id]);
          if (staff) {
            let perms = staff.permissions;
            if (typeof perms === "string") {
              try {
                perms = JSON.parse(perms);
              } catch {
                perms = [];
              }
            }
            staff.permissions = Array.isArray(perms) ? perms : [];
            user.staffProfile = staff;
          }
        }
      }
      if (user) {
        req.user = user;
      } else {
        delete req.session.userId;
      }
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

function hasPerm(user, code) {
  if (!user || !user.is_active) return false;
  if (user.role === "ADMIN") return true;
  if (user.role !== "STAFF") return false;
  const perms = user.staffProfile ? user.staffProfile.permissions : [];
  return perms.includes(code);
}

function requireRole(...roles) {
  return (options = {}) => {
    const { perm = null, anyPerm = [] } = options;
    return (req, res, next) => {
      const user = req.user;
      if (!user) {
        const nextUrl = encodeURIComponent(req.originalUrl || "/");
        return res.redirect(`/login/?next=${nextUrl}`);
      }
      if (!roles.includes(user.role)) {
        return res.status(403).render("errors/403");
      }
      if (perm && !hasPerm(user, perm)) {
        return res.status(403).render("errors/403");
      }
      if (anyPerm.length > 0 && !anyPerm.some((p) => hasPerm(user, p))) {
        return res.status(403).render("errors/403");
      }
      return next();
    };
  };
}

const requireAuth = (req, res, next) => {
  if (!req.user) {
    const nextUrl = encodeURIComponent(req.originalUrl || "/");
    return res.redirect(`/login/?next=${nextUrl}`);
  }
  return next();
};

const requireAdmin = requireRole("ADMIN")();
const requireCustomer = requireRole("CUSTOMER")();
const requireStaff = (options = {}) => requireRole("STAFF", "ADMIN")(options);

module.exports = {
  loadUser,
  hasPerm,
  requireAuth,
  requireAdmin,
  requireCustomer,
  requireStaff,
};
