const crypto = require("crypto");
const { query, queryOne, withTransaction } = require("../config/database");
const { hashPassword, validatePasswordStrength } = require("../utils/password");
const { normalizeFields } = require("../utils/formHelpers");
const { isEmail, cleanMobile, parsePositiveInt } = require("../utils/validators");
const { sendMail } = require("../services/mailService");
const { audit } = require("../services/auditService");
const env = require("../config/env");
const { assertCan, can, canDelegate } = require("../services/authorizationService");

const digest = (token) => crypto.createHash("sha256").update(token).digest("hex");
async function invitation(userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const user = await queryOne("SELECT email FROM users WHERE id = ?", [userId]);
  await withTransaction(async (conn) => {
    await query("UPDATE employee_invitations SET used_at = NOW(6) WHERE user_id = ? AND used_at IS NULL", [userId], conn);
    await query("INSERT INTO employee_invitations (user_id, token_hash, expires_at) VALUES (?, ?, ?)", [userId, digest(token), new Date(Date.now() + 24 * 3600000)], conn);
  });
  const activationUrl = `${env.appUrl}/activate/${token}/`;
  await sendMail({
    to: user.email,
    subject: "Your hotel employee account invitation",
    text: `Set your password using this single-use link within 24 hours:\n${activationUrl}\nIf you did not expect this invitation, contact your manager.`,
  });
  return { token, activationUrl };
}

function redirectBackStaff(req, res) {
  const referer = String(req.get("referer") || "");
  const returnTo = String(req.body?.return_to || "");
  if (returnTo === "manage" || referer.includes("/panel/staff/manage")) {
    return res.redirect("/panel/staff/manage/");
  }
  return res.redirect("/panel/staff/");
}

function isPrivilegedRoleName(name) {
  return /^(ADMIN|SUPER_ADMIN|.*MANAGER.*)$/i.test(String(name || "").trim());
}

async function getManageScope(actor) {
  const isAdmin = actor.role === "ADMIN";
  const [allRoles, allDepts] = await Promise.all([
    query("SELECT id, name, description FROM roles ORDER BY name"),
    query("SELECT name FROM departments ORDER BY name"),
  ]);
  if (isAdmin) {
    return {
      isAdmin: true,
      departments: allDepts.map((d) => d.name),
      delegableDepartments: allDepts.map((d) => d.name),
      delegableRoles: allRoles,
    };
  }
  const isHotelStaffManager =
    can(actor, "staff.create") &&
    (actor?.grants || []).some((g) => g.code === "staff.create" && g.scope === "hotel");
  const delegableDepartments = allDepts
    .map((d) => d.name)
    .filter((name) => {
      if (isHotelStaffManager && /^(ADMINISTRATION|MANAGEMENT|ACCOUNTS|FINANCE)$/i.test(name)) {
        return canDelegate(actor, "staff.create", "hotel") || canDelegate(actor, "staff.update", "hotel");
      }
      return can(actor, "staff.create", { department: name }) || can(actor, "staff.update", { department: name });
    });
  const delegableRoles = [];
  for (const role of allRoles) {
    if (isPrivilegedRoleName(role.name)) continue;
    const isAccountsRole = /^(ACCOUNTS|FINANCE)/i.test(role.name);
    const grants = await query("SELECT permission_code, scope FROM role_permissions WHERE role_id = ?", [role.id]);
    const allDelegable = grants.every((g) => canDelegate(actor, g.permission_code, g.scope));
    const hotelManagerSubset =
      isHotelStaffManager &&
      !isAccountsRole &&
      grants.every((g) => can(actor, g.permission_code));
    if (allDelegable || hotelManagerSubset) {
      delegableRoles.push(role);
    }
  }
  return {
    isAdmin: false,
    departments: allDepts.map((d) => d.name),
    delegableDepartments,
    delegableRoles,
  };
}

async function generateNextEmployeeCode(conn = null) {
  const rows = await query("SELECT employee_code FROM employee_details", [], conn);
  let maxNum = 1000;
  for (const row of rows) {
    const match = /^EMP-(\d+)$/i.exec(String(row.employee_code || "").trim());
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `EMP-${String(maxNum + 1).padStart(4, "0")}`;
}

async function edit(req, res, next) {
  try {
    const id = req.params.pk ? parsePositiveInt(req.params.pk) : null;
    const existing = id ? await queryOne(`SELECT s.*, u.full_name, u.email, u.mobile, u.is_active, ed.employee_code, ed.reporting_to_id, ed.employment_status
      FROM staff s JOIN users u ON s.user_id = u.id LEFT JOIN employee_details ed ON s.user_id = ed.user_id WHERE s.id = ?`, [id]) : null;
    if (req.params.pk && !existing) return res.status(404).render("errors/404");
    assertCan(req.user, existing ? "staff.update" : "staff.create", { department: existing?.department || req.user.staffProfile?.department });
    if (existing && String(existing.user_id) === String(req.user.id)) return res.status(403).render("errors/403");
    let [roles, departments, managers] = await Promise.all([
      query("SELECT id, name FROM roles ORDER BY name"), query("SELECT name FROM departments ORDER BY name"),
      query("SELECT u.id, u.full_name FROM users u WHERE u.role IN ('ADMIN', 'STAFF') AND u.is_active = 1 ORDER BY u.full_name"),
    ]);
    const salaryAccess = can(req.user, "staff.salary", { department: existing?.department || req.user.staffProfile?.department });
    if (req.user.role !== "ADMIN") {
      departments = departments.filter((d) => can(req.user, existing ? "staff.update" : "staff.create", { department: d.name }));
      const permissible = [];
      for (const role of roles) {
        const grants = await query("SELECT permission_code, scope FROM role_permissions WHERE role_id = ?", [role.id]);
        if (grants.every((g) => canDelegate(req.user, g.permission_code, g.scope))) permissible.push(role);
      }
      roles = permissible;
      managers = managers.filter((m) => String(m.id) === String(req.user.id));
    }
    const selected = existing ? await queryOne("SELECT role_id FROM user_roles WHERE user_id = ? LIMIT 1", [existing.user_id]) : null;
    let values = existing ? { ...existing, role_id: selected?.role_id || "" } : { employment_status: "INVITED", salary: "0.00" };
    const errors = {};
    if (req.method === "POST") {
      values = { ...req.body };
      const name = String(values.full_name || "").trim();
      const email = String(values.email || "").trim().toLowerCase();
      const code = String(values.employee_code || "").trim();
      const roleId = parsePositiveInt(values.role_id);
      const managerId = parsePositiveInt(values.reporting_to_id);
      const status = String(values.employment_status || "INVITED");
      const salary = salaryAccess ? Number(values.salary) : Number(existing?.salary || 0);
      let mobile;
      if (!name || name.length > 120) errors.full_name = ["Enter a name of up to 120 characters."];
      if (!isEmail(email)) errors.email = ["Enter a valid official email address."];
      try { mobile = cleanMobile(values.mobile); } catch (err) { errors.mobile = [err.message]; }
      if (!/^[A-Za-z0-9_-]{2,40}$/.test(code)) errors.employee_code = ["Use 2–40 letters, numbers, hyphens or underscores."];
      if (!roles.some((r) => String(r.id) === String(roleId))) errors.role_id = ["Choose a role."];
      if (!departments.some((d) => d.name === values.department)) errors.department = ["Choose a department."];
      if (req.user.role !== "ADMIN" && existing) {
        const targetGrants = await query("SELECT rp.permission_code, rp.scope FROM role_permissions rp JOIN user_roles ur ON rp.role_id = ur.role_id WHERE ur.user_id = ?", [existing.user_id]);
        if (!targetGrants.every((g) => canDelegate(req.user, g.permission_code, g.scope))) return res.status(403).render("errors/403");
      }
      if (managerId && (!managers.some((m) => String(m.id) === String(managerId)) || String(managerId) === String(existing?.user_id))) errors.reporting_to_id = ["Choose a different active manager."];
      if (!["INVITED", "ACTIVE", "SUSPENDED", "INACTIVE"].includes(status)) errors.employment_status = ["Choose a valid status."];
      if (!existing && status === "ACTIVE") errors.employment_status = ["New employees must activate their invitation first."];
      if (existing && !existing.is_active && status === "ACTIVE") errors.employment_status = ["Use Invited and resend the setup invitation to reactivate this account securely."];
      if (!Number.isFinite(salary) || salary < 0 || salary > 99999999) errors.salary = ["Enter a valid monthly salary."];
      if (managerId && existing) {
        const visited = new Set([String(existing.user_id)]);
        let cursor = managerId;
        while (cursor) {
          if (visited.has(String(cursor))) { errors.reporting_to_id = ["Reporting relationships cannot form a cycle."]; break; }
          visited.add(String(cursor));
          cursor = (await queryOne("SELECT reporting_to_id FROM employee_details WHERE user_id = ?", [cursor]))?.reporting_to_id;
        }
      }
      if (!Object.keys(errors).length) {
        const userId = await withTransaction(async (conn) => {
          let uid = existing?.user_id;
          const previous = existing ? await query("SELECT role_id FROM user_roles WHERE user_id = ?", [uid], conn) : [];
          // Rotation on suspension/deactivation permanently invalidates every prior session and setup token.
          const inactiveHash = status !== "ACTIVE" ? await hashPassword(crypto.randomBytes(32).toString("base64url")) : null;
          if (existing) {
            await query("UPDATE users SET full_name = ?, email = ?, mobile = ?, is_active = ? WHERE id = ?", [name, email, mobile, status === "ACTIVE" ? 1 : 0, uid], conn);
            if (inactiveHash) await query("UPDATE users SET password = ? WHERE id = ?", [inactiveHash, uid], conn);
            await query("UPDATE staff SET department = ?, designation = ?, salary = ?, permissions = ? WHERE id = ?", [values.department, String(values.designation || "").slice(0, 80), salary.toFixed(2), "[]", existing.id], conn);
          } else {
            const ins = await query("INSERT INTO users (email, password, full_name, mobile, role, is_active) VALUES (?, ?, ?, ?, 'STAFF', 0)", [email, inactiveHash, name, mobile], conn);
            uid = ins.insertId;
            await query("INSERT INTO staff (user_id, department, designation, salary, permissions) VALUES (?, ?, ?, ?, ?)", [uid, values.department, String(values.designation || "").slice(0, 80), salary.toFixed(2), "[]"], conn);
          }
          await query("INSERT IGNORE INTO employee_details (user_id, employee_code, employment_status) VALUES (?, ?, ?)", [uid, code, status], conn);
          await query("UPDATE employee_details SET employee_code = ?, reporting_to_id = ?, employment_status = ? WHERE user_id = ?", [code, managerId, status, uid], conn);
          if (status !== "INVITED") await query("UPDATE employee_invitations SET used_at = NOW(6) WHERE user_id = ? AND used_at IS NULL", [uid], conn);
          await query("DELETE FROM user_roles WHERE user_id = ?", [uid], conn);
          await query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [uid, roleId], conn);
          await query("INSERT INTO permission_audit (actor_id, subject, before_value, after_value) VALUES (?, ?, ?, ?)", [req.user.id, `Employee ${code}`, JSON.stringify(previous), JSON.stringify({ roleId, department: values.department, status })], conn);
          return uid;
        });
        if (status === "INVITED") {
          try { await invitation(userId); req.flash("success", "Employee saved. A password setup invitation was sent."); }
          catch { req.flash("warning", "Employee saved, but email delivery failed. Configure SMTP and resend the invitation."); }
        } else req.flash("success", "Employee saved. Permission changes apply immediately.");
        await audit(req, `Updated employee ${code}`);
        return res.redirect("/panel/staff/");
      }
    }
    return res.render("shared/form", { title: existing ? "Manage employee" : "Invite employee", button: "Save employee", passwordLink: false, nonFieldErrors: [], fields: normalizeFields([
      { name: "employee_code", label: "Employee ID", required: true, maxLength: 40 },
      { name: "full_name", label: "Full name", required: true, maxLength: 120 },
      { name: "email", label: "Official email", type: "email", required: true },
      { name: "mobile", label: "Phone", required: true, maxLength: 15 },
      { name: "department", label: "Department", type: "select", required: true, options: departments.map((d) => ({ value: d.name, label: d.name })) },
      { name: "designation", label: "Designation", maxLength: 80 },
      { name: "reporting_to_id", label: "Reporting manager", type: "select", options: [{ value: "", label: "No reporting manager" }, ...managers.map((m) => ({ value: m.id, label: m.full_name }))] },
      { name: "role_id", label: "Role", type: "select", options: roles.map((r) => ({ value: r.id, label: r.name.replace(/_/g, " ") })) },
      { name: "employment_status", label: "Employment status", type: "select", helpText: "Invited sends a secure setup link. Suspended and inactive accounts lose all active sessions.", options: ["INVITED", "ACTIVE", "SUSPENDED", "INACTIVE"].map((s) => ({ value: s, label: s })) },
      { name: "salary", label: "Monthly salary", type: "number", step: "0.01", min: 0, required: true },
    ].filter((field) => salaryAccess || field.name !== "salary"), values, errors) });
  } catch (err) {
    if (["23505", "ER_DUP_ENTRY"].includes(err.code)) { req.flash("error", "Employee ID or email already exists."); return res.redirect(req.originalUrl); }
    next(err);
  }
}

async function activate(req, res, next) {
  try {
    const token = String(req.params.token || "");
    if (!/^[\w-]{43}$/.test(token)) return res.status(400).send("Invalid invitation.");
    const invite = await queryOne(`SELECT ei.*, u.email, u.full_name FROM employee_invitations ei JOIN users u ON ei.user_id = u.id
      JOIN employee_details ed ON ed.user_id = u.id WHERE ei.token_hash = ? AND ei.used_at IS NULL AND ei.expires_at > ? AND ed.employment_status = 'INVITED'`, [digest(token), new Date()]);
    if (!invite) return res.status(400).send("This invitation has expired or has been used. Ask your manager for a new invitation.");
    const errors = {};
    if (req.method === "POST") {
      const password = String(req.body.password || "");
      const strength = validatePasswordStrength(password, { email: invite.email, fullName: invite.full_name });
      if (strength.length) errors.password = strength;
      if (password !== req.body.confirm_password) errors.confirm_password = ["Passwords do not match."];
      if (!Object.keys(errors).length) {
        const passwordHash = await hashPassword(password);
        await withTransaction(async (conn) => {
          const current = await queryOne("SELECT * FROM employee_invitations WHERE id = ? FOR UPDATE", [invite.id], conn);
          if (current.used_at || new Date(current.expires_at) <= new Date()) throw Object.assign(new Error("Invitation already used or expired."), { status: 400 });
          const employee = await queryOne("SELECT employment_status FROM employee_details WHERE user_id = ? FOR UPDATE", [invite.user_id], conn);
          if (employee?.employment_status !== "INVITED") throw Object.assign(new Error("This employee invitation has been revoked."), { status: 400 });
          await query("UPDATE employee_invitations SET used_at = NOW(6) WHERE id = ?", [invite.id], conn);
          await query("UPDATE users SET password = ?, is_active = 1 WHERE id = ?", [passwordHash, invite.user_id], conn);
          await query("UPDATE employee_details SET employment_status = 'ACTIVE' WHERE user_id = ?", [invite.user_id], conn);
        });
        req.flash("success", "Your employee account is active. Sign in with your registered email.");
        return res.redirect("/login/");
      }
    }
    res.render("shared/form", { title: `Activate your account, ${invite.full_name}`, button: "Set password and activate", passwordLink: false, nonFieldErrors: [], fields: normalizeFields([
      { name: "password", label: "Create password", type: "password", required: true },
      { name: "confirm_password", label: "Confirm password", type: "password", required: true },
    ], {}, errors) });
  } catch (err) { next(err); }
}
async function manageableEmployee(req) {
  const employee = await queryOne(
    "SELECT s.*, u.full_name, u.email, u.role AS user_role, u.is_active FROM staff s JOIN users u ON s.user_id = u.id WHERE s.id = ?",
    [parsePositiveInt(req.params.pk)]
  );
  if (!employee) throw Object.assign(new Error("Employee not found."), { status: 404 });
  assertCan(req.user, "staff.update", { department: employee.department });
  if (String(employee.user_id) === String(req.user.id)) {
    throw Object.assign(new Error("You cannot change your own account status."), { status: 403 });
  }
  if (req.user.role !== "ADMIN") {
    if (employee.user_role === "ADMIN") {
      throw Object.assign(new Error("You cannot manage an administrator account."), { status: 403 });
    }
    const grants = await query(
      "SELECT rp.permission_code, rp.scope, ro.name AS role_name FROM user_roles ur JOIN roles ro ON ur.role_id = ro.id LEFT JOIN role_permissions rp ON ur.role_id = rp.role_id WHERE ur.user_id = ?",
      [employee.user_id]
    );
    if (grants.some((g) => isPrivilegedRoleName(g.role_name))) {
      throw Object.assign(new Error("You cannot manage a manager or administrator account."), { status: 403 });
    }
    if (!grants.filter((g) => g.permission_code).every((g) => canDelegate(req.user, g.permission_code, g.scope))) {
      throw Object.assign(new Error("You cannot manage this employee's access."), { status: 403 });
    }
  }
  return employee;
}

async function toggleStatus(req, res, next) {
  try {
    const employee = await manageableEmployee(req);
    const nextActive = employee.is_active ? 0 : 1;
    await withTransaction(async (conn) => {
      if (nextActive === 0) {
        const rotated = await hashPassword(crypto.randomBytes(32).toString("base64url"));
        await query("UPDATE users SET is_active = 0, password = ? WHERE id = ?", [rotated, employee.user_id], conn);
        await query("UPDATE employee_details SET employment_status = 'INACTIVE' WHERE user_id = ?", [employee.user_id], conn);
        await query("UPDATE employee_invitations SET used_at = NOW(6) WHERE user_id = ? AND used_at IS NULL", [employee.user_id], conn);
      } else {
        await query("UPDATE users SET is_active = 1 WHERE id = ?", [employee.user_id], conn);
        await query("UPDATE employee_details SET employment_status = 'ACTIVE' WHERE user_id = ?", [employee.user_id], conn);
      }
    });
    await audit(req, `${nextActive ? "Activated" : "Deactivated"} employee ${employee.full_name} (${employee.user_id})`);
    req.flash(
      "success",
      nextActive
        ? `${employee.full_name} has been activated.`
        : `${employee.full_name} has been deactivated and existing sessions were revoked.`
    );
    return redirectBackStaff(req, res);
  } catch (err) {
    next(err);
  }
}

async function sendReset(req, res, next) {
  try {
    const employee = await manageableEmployee(req);
    await withTransaction(async (conn) => {
      await query("UPDATE employee_details SET employment_status = 'INVITED' WHERE user_id = ?", [employee.user_id], conn);
    });
    const invite = await invitation(employee.user_id);
    await audit(req, `Sent password reset/activation link to ${employee.email} (${employee.user_id})`);
    const devNote = !env.email.host && env.debug ? ` Activation link: ${invite.activationUrl}` : "";
    req.flash("success", `Password setup / reset link sent to ${employee.email}.${devNote}`);
    return redirectBackStaff(req, res);
  } catch (err) {
    next(err);
  }
}

async function manageList(req, res, next) {
  try {
    assertCan(req.user, "staff.view", { department: req.user.staffProfile?.department });
    const hotelScope =
      req.user.role === "ADMIN" ||
      (req.user.grants || []).some((g) => g.code === "staff.view" && g.scope === "hotel");

    const rows = await query(
      `SELECT s.id, s.user_id, s.department, s.designation, s.salary, s.joined_on,
              u.full_name, u.email, u.mobile, u.role AS user_role, u.is_active, u.date_joined, u.last_login,
              ed.employee_code, ed.reporting_to_id, ed.employment_status,
              (SELECT full_name FROM users WHERE id = ed.reporting_to_id) AS manager_name,
              (SELECT ro.id FROM user_roles ur JOIN roles ro ON ur.role_id = ro.id WHERE ur.user_id = s.user_id LIMIT 1) AS role_id,
              (SELECT ro.name FROM user_roles ur JOIN roles ro ON ur.role_id = ro.id WHERE ur.user_id = s.user_id LIMIT 1) AS assigned_role,
              (SELECT MAX(ei.expires_at) FROM employee_invitations ei WHERE ei.user_id = s.user_id AND ei.used_at IS NULL) AS pending_invite_expires_at
       FROM staff s
       JOIN users u ON s.user_id = u.id
       LEFT JOIN employee_details ed ON ed.user_id = u.id
       ${hotelScope ? "" : "WHERE s.department = ?"}
       ORDER BY u.full_name ASC`,
      hotelScope ? [] : [req.user.staffProfile?.department || ""]
    );

    const { isAdmin, departments, delegableDepartments, delegableRoles } = await getManageScope(req.user);
    const delegableRoleIds = new Set(delegableRoles.map((r) => String(r.id)));
    const delegableDeptSet = new Set(delegableDepartments);

    const employees = rows.map((row) => {
      const isSelf = String(row.user_id) === String(req.user.id);
      const isTargetAdminOrManager = row.user_role === "ADMIN" || isPrivilegedRoleName(row.assigned_role);
      const canManage = isAdmin
        ? !isSelf
        : !isSelf &&
          !isTargetAdminOrManager &&
          can(req.user, "staff.update", { department: row.department }) &&
          delegableDeptSet.has(row.department) &&
          (!row.role_id || delegableRoleIds.has(String(row.role_id)));

      return {
        ...row,
        canManage,
        isSelf,
        roleLabel: row.assigned_role ? row.assigned_role.replace(/_/g, " ") : (row.designation || "Staff"),
      };
    });

    const kpis = {
      totalStaff: employees.length,
      activeStaff: employees.filter((e) => Boolean(e.is_active)).length,
      inactiveStaff: employees.filter((e) => !e.is_active).length,
      departmentsCount: new Set(employees.map((e) => e.department).filter(Boolean)).size,
    };

    const nextEmployeeCode = await generateNextEmployeeCode();
    const roleOptions = Array.from(
      new Set(employees.map((e) => e.assigned_role).filter(Boolean))
    ).sort();

    return res.render("manage/staff_management", {
      title: "Staff Management",
      employees,
      kpis,
      departments,
      delegableDepartments,
      delegableRoles,
      roleOptions,
      nextEmployeeCode,
      isAdmin,
      canCreate: isAdmin || (can(req.user, "staff.create") && delegableDepartments.length > 0 && delegableRoles.length > 0),
      filters: {
        q: String(req.query.q || ""),
        department: String(req.query.department || ""),
        role: String(req.query.role || ""),
        status: String(req.query.status || ""),
      },
    });
  } catch (err) {
    next(err);
  }
}

async function manageCreate(req, res, next) {
  try {
    const requestedDept = String(req.body?.department || "").trim();
    assertCan(req.user, "staff.create", { department: requestedDept || req.user.staffProfile?.department });

    const { isAdmin, delegableDepartments, delegableRoles } = await getManageScope(req.user);
    const fullName = String(req.body?.full_name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const designation = String(req.body?.designation || "").trim().slice(0, 80);
    const joiningDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.joining_date || ""))
      ? String(req.body.joining_date)
      : new Date().toISOString().slice(0, 10);
    const rawActive = String(req.body?.is_active ?? "1").trim().toUpperCase();
    const isInitialInactive = rawActive === "0" || rawActive === "INACTIVE" || rawActive === "FALSE";

    if (!fullName || fullName.length > 120) {
      req.flash("error", "Enter a full name of up to 120 characters.");
      return res.redirect("/panel/staff/manage/");
    }
    if (!isEmail(email)) {
      req.flash("error", "Enter a valid official email address.");
      return res.redirect("/panel/staff/manage/");
    }

    let mobile;
    try {
      mobile = cleanMobile(req.body?.mobile);
    } catch (err) {
      req.flash("error", err.message);
      return res.redirect("/panel/staff/manage/");
    }

    if (!delegableDepartments.includes(requestedDept)) {
      return res.status(403).render("errors/403");
    }

    const requestedRoleId = parsePositiveInt(req.body?.role_id);
    const requestedRoleScope = String(req.body?.role_scope || "").trim().toUpperCase();
    let matchedRole = null;
    if (requestedRoleId) {
      matchedRole = delegableRoles.find((r) => String(r.id) === String(requestedRoleId));
    } else if (requestedRoleScope) {
      matchedRole = delegableRoles.find((r) => r.name.toUpperCase() === requestedRoleScope);
    }
    if (!matchedRole) {
      if (!isAdmin) return res.status(403).render("errors/403");
      req.flash("error", "Select a valid staff role.");
      return res.redirect("/panel/staff/manage/");
    }
    if (!isAdmin && isPrivilegedRoleName(matchedRole.name)) {
      return res.status(403).render("errors/403");
    }

    const employmentStatus = isInitialInactive ? "INACTIVE" : "INVITED";
    const { userId, employeeCode } = await withTransaction(async (conn) => {
      const code = await generateNextEmployeeCode(conn);
      const unusablePassword = await hashPassword(crypto.randomBytes(32).toString("base64url"));
      const userInsert = await query(
        "INSERT INTO users (email, password, full_name, mobile, role, is_active) VALUES (?, ?, ?, ?, 'STAFF', 0)",
        [email, unusablePassword, fullName, mobile],
        conn
      );
      const uid = userInsert.insertId;
      await query(
        "INSERT INTO staff (user_id, department, designation, permissions, salary, joined_on) VALUES (?, ?, ?, ?, ?, ?)",
        [uid, requestedDept, designation || matchedRole.name.replace(/_/g, " "), "[]", "0.00", joiningDate],
        conn
      );
      await query(
        "INSERT INTO employee_details (user_id, employee_code, reporting_to_id, employment_status) VALUES (?, ?, ?, ?)",
        [uid, code, req.user.id, employmentStatus],
        conn
      );
      await query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [uid, matchedRole.id], conn);
      await query(
        "INSERT INTO permission_audit (actor_id, subject, before_value, after_value) VALUES (?, ?, ?, ?)",
        [
          req.user.id,
          `Employee ${code}`,
          JSON.stringify([]),
          JSON.stringify({ roleId: matchedRole.id, roleName: matchedRole.name, department: requestedDept, status: employmentStatus }),
        ],
        conn
      );
      return { userId: uid, employeeCode: code };
    });

    await audit(req, `Created staff account ${employeeCode} (${email}) in ${requestedDept}`);

    if (!isInitialInactive) {
      try {
        const invite = await invitation(userId);
        const devNote = !env.email.host && env.debug ? ` Activation link: ${invite.activationUrl}` : "";
        req.flash("success", `Staff account ${employeeCode} created and activation invitation sent to ${email}.${devNote}`);
      } catch {
        req.flash("warning", `Staff account ${employeeCode} created, but email delivery failed. Resend the setup link once SMTP is configured.`);
      }
    } else {
      req.flash("success", `Staff account ${employeeCode} created as Inactive.`);
    }

    return res.redirect("/panel/staff/manage/");
  } catch (err) {
    if (["23505", "ER_DUP_ENTRY"].includes(err.code)) {
      req.flash("error", "An employee with this email address or employee ID already exists.");
      return res.redirect("/panel/staff/manage/");
    }
    next(err);
  }
}

module.exports = { edit, activate, toggleStatus, sendReset, manageList, manageCreate };
