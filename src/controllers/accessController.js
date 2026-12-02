const { query, queryOne, withTransaction } = require("../config/database");
const { GROUPS, CODES } = require("../config/permissions");
const { canDelegate, assertCan } = require("../services/authorizationService");
const { parsePositiveInt } = require("../utils/validators");

async function manage(req, res, next) {
  try {
    if (req.user.role !== "ADMIN") assertCan(req.user, "staff.assign_permissions", { department: req.user.staffProfile?.department });
    if (req.method === "POST") {
      const action = String(req.body.action || "");
      const scope = String(req.body.scope || "assigned");
      if (!["assigned", "department", "hotel"].includes(scope)) throw Object.assign(new Error("Invalid permission scope."), { status: 400 });
      if (action === "role") {
        if (req.user.role !== "ADMIN") return res.status(403).render("errors/403");
        const name = String(req.body.name || "").trim();
        const roleId = parsePositiveInt(req.body.role_id);
        const codes = [...new Set([].concat(req.body.permissions || []))];
        if (!name || name.length > 80 || codes.some((c) => !CODES.includes(c))) throw Object.assign(new Error("Enter a role name and valid permissions."), { status: 400 });
        await withTransaction(async (conn) => {
          let id = roleId;
          let before = [];
          if (id) {
            const role = await queryOne("SELECT id FROM roles WHERE id = ? FOR UPDATE", [id], conn);
            if (!role) throw Object.assign(new Error("Role not found."), { status: 404 });
            before = await query("SELECT * FROM role_permissions WHERE role_id = ?", [id], conn);
            await query("UPDATE roles SET name = ? WHERE id = ?", [name, id], conn);
            await query("DELETE FROM role_permissions WHERE role_id = ?", [id], conn);
          } else {
            id = (await query("INSERT INTO roles (name, description) VALUES (?, '')", [name], conn)).insertId;
          }
          for (const code of codes) await query("INSERT INTO role_permissions (role_id, permission_code, scope, delegable) VALUES (?, ?, ?, ?)", [id, code, scope, req.body.delegable ? 1 : 0], conn);
          await query("INSERT INTO permission_audit (actor_id, subject, before_value, after_value) VALUES (?, ?, ?, ?)", [req.user.id, `Role ${id}`, JSON.stringify(before), JSON.stringify({ name, codes, scope, delegable: Boolean(req.body.delegable) })], conn);
        });
      } else if (action === "override") {
        const targetId = parsePositiveInt(req.body.user_id);
        const code = String(req.body.code || "");
        const effect = String(req.body.effect || "");
        if (!targetId || !CODES.includes(code) || !["allow", "deny", "inherit"].includes(effect)) throw Object.assign(new Error("Choose an employee, permission and effect."), { status: 400 });
        const employee = await queryOne("SELECT s.*, u.role FROM staff s JOIN users u ON s.user_id = u.id WHERE s.user_id = ?", [targetId]);
        if (!employee || employee.role !== "STAFF" || String(targetId) === String(req.user.id)) return res.status(403).render("errors/403");
        if (req.user.role !== "ADMIN" && (employee.department !== req.user.staffProfile?.department || !canDelegate(req.user, code, scope))) return res.status(403).render("errors/403");
        await withTransaction(async (conn) => {
          await queryOne("SELECT id FROM users WHERE id = ? FOR UPDATE", [targetId], conn);
          const before = await query("SELECT * FROM user_permission_overrides WHERE user_id = ? AND permission_code = ?", [targetId, code], conn);
          await query("DELETE FROM user_permission_overrides WHERE user_id = ? AND permission_code = ?", [targetId, code], conn);
          if (effect !== "inherit") await query("INSERT INTO user_permission_overrides (user_id, permission_code, scope, allowed) VALUES (?, ?, ?, ?)", [targetId, code, scope, effect === "allow" ? 1 : 0], conn);
          await query("INSERT INTO permission_audit (actor_id, subject, before_value, after_value) VALUES (?, ?, ?, ?)", [req.user.id, `User ${targetId}: ${code}`, JSON.stringify(before), JSON.stringify({ effect, scope })], conn);
        });
      } else throw Object.assign(new Error("Unknown access action."), { status: 400 });
      req.flash("success", "Access policy saved. Changes take effect on the next request.");
      return res.redirect("/panel/access/");
    }
    const roles = req.user.role === "ADMIN" ? await query("SELECT * FROM roles ORDER BY name") : [];
    const roleId = parsePositiveInt(req.query.role);
    const selectedRole = roles.find((r) => String(r.id) === String(roleId)) || null;
    const grants = selectedRole ? await query("SELECT * FROM role_permissions WHERE role_id = ?", [selectedRole.id]) : [];
    const employees = req.user.role === "ADMIN" ? await query("SELECT s.user_id, u.full_name, s.department FROM staff s JOIN users u ON s.user_id = u.id ORDER BY u.full_name") : await query("SELECT s.user_id, u.full_name, s.department FROM staff s JOIN users u ON s.user_id = u.id WHERE s.department = ? ORDER BY u.full_name", [req.user.staffProfile.department]);
    const history = req.user.role === "ADMIN" ? await query("SELECT pa.*, u.full_name AS actor FROM permission_audit pa JOIN users u ON pa.actor_id = u.id ORDER BY pa.id DESC LIMIT 50") : [];
    const overrides = req.user.role === "ADMIN" ? await query("SELECT o.*, u.full_name FROM user_permission_overrides o JOIN users u ON o.user_id = u.id ORDER BY u.full_name") : [];
    res.render("manage/access", { title: "Roles and permissions", groups: GROUPS, roles, selectedRole, grants, employees, history, overrides });
  } catch (err) {
    if (err.status === 400 || ["23505", "ER_DUP_ENTRY"].includes(err.code)) { req.flash("error", err.status === 400 ? err.message : "A role with that name already exists."); return res.redirect("/panel/access/"); }
    next(err);
  }
}
module.exports = { manage };
