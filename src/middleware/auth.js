const { queryOne } = require("../config/database");
const { loadGrants, can } = require("../services/authorizationService");
const { LEGACY } = require("../config/permissions");

async function loadUser(req, res, next) {
  try {
    req.user = null;
    if (req.session && req.session.userId) {
      const user = await queryOne("SELECT * FROM users WHERE id = ? AND is_active = 1", [req.session.userId]);
      if (user && req.session.authHash === user.password) {
        if (user.role === "STAFF") {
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
        await loadGrants(user);
        req.user = user;
      } else {
        req.session.destroy(() => {});
      }
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

function hasPerm(user, code) {
  if (LEGACY[code]) return LEGACY[code].some((p) => can(user, p));
  return can(user, code);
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
