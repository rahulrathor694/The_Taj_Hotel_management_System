const { query } = require("../config/database");
const { CODES, LEGACY } = require("../config/permissions");

async function loadGrants(user) {
  if (user.role !== "STAFF") return;
  const roles = await query("SELECT role_id FROM user_roles WHERE user_id = ?", [user.id]);
  const grants = roles.length ? await query(`SELECT rp.permission_code AS code, rp.scope, rp.delegable
    FROM role_permissions rp JOIN user_roles ur ON rp.role_id = ur.role_id WHERE ur.user_id = ?`, [user.id]) :
    (user.staffProfile?.permissions || []).flatMap((p) => (LEGACY[p] || []).map((code) => ({ code, scope: /^(housekeeping|maintenance)\./.test(code) ? "assigned" : "hotel", delegable: 0 })));
  const overrides = await query("SELECT permission_code AS code, scope, allowed FROM user_permission_overrides WHERE user_id = ?", [user.id]);
  const denied = new Set(overrides.filter((p) => !p.allowed).map((p) => p.code));
  user.grants = grants.concat(overrides.filter((p) => p.allowed)).filter((p) => CODES.includes(p.code) && !denied.has(p.code));
}

function can(user, code, resource = null) {
  if (!user?.is_active || !CODES.includes(code)) return false;
  if (user.role === "ADMIN") return true;
  if (user.role !== "STAFF") return false;
  return (user.grants || []).some((g) => {
    if (g.code !== code) return false;
    if (!resource) return true;
    if (g.scope === "hotel") return true;
    if (g.scope === "department") return resource.department === user.staffProfile?.department;
    return String(resource.assigned_to_id) === String(user.id);
  });
}

function assertCan(user, code, resource = null) {
  if (!can(user, code, resource)) throw Object.assign(new Error("You do not have permission for this operation."), { status: 403 });
}

function canDelegate(actor, code, scope) {
  if (actor?.role === "ADMIN" && actor.is_active) return CODES.includes(code);
  return (actor?.grants || []).some((g) => g.code === code && g.delegable &&
    (g.scope === "hotel" || (g.scope === "department" && scope !== "hotel")));
}
module.exports = { loadGrants, can, assertCan, canDelegate };
