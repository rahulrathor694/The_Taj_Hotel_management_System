const database = require("../config/database");
const { query, queryOne, withTransaction } = database;
const { ROLE_HOME } = require("../config/constants");
const env = require("../config/env");
const { DEMO_NOTIFICATIONS, DEMO_PASSWORD, DEMO_USERS } = require("../config/demoData");
const { audit } = require("../services/auditService");
const { getSiteSettings } = require("../services/siteService");
const { sendMail } = require("../services/mailService");
const {
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  createActionToken,
  verifyActionToken,
} = require("../utils/password");
const { isEmail, cleanMobile } = require("../utils/validators");
const { normalizeFields } = require("../utils/formHelpers");

function safeNextUrl(nextVal) {
  const target = String(nextVal || "").trim();
  if (target.startsWith("/") && !target.startsWith("//") && !/[\\\r\n]/.test(target)) return target;
  return "";
}

async function loginGet(req, res) {
  const fields = normalizeFields([
    { name: "email", label: "Email", type: "email", required: true },
    { name: "password", label: "Password", type: "password", required: true },
  ]);
  res.render("account/login", { title: "Sign in", fields, nextUrl: safeNextUrl(req.query.next) });
}

async function loginPost(req, res, next) {
  try {
    const nextUrl = safeNextUrl(req.query.next || req.body.next);
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const errors = {};
    if (!isEmail(email)) errors.email = ["Enter a valid email address."];
    if (!password) errors.password = ["This field is required."];

    const fields = normalizeFields(
      [
        { name: "email", label: "Email", type: "email", required: true },
        { name: "password", label: "Password", type: "password", required: true },
      ],
      { email },
      errors
    );

    if (Object.keys(errors).length > 0) {
      return res.render("account/login", { title: "Sign in", fields, nextUrl });
    }

    if (!database.isDatabaseAvailable) {
      if (!env.demoMode) {
        req.flash("error", "Authentication service is temporarily unavailable. Please try again later.");
        return res.status(503).render("account/login", { title: "Sign in", fields, nextUrl });
      }
      const reg = req.session?.registeredDemoUser;
      const pool = reg ? [...DEMO_USERS, reg] : DEMO_USERS;
      const demoUser = pool.find((u) => u.email.toLowerCase() === email && u.is_active);
      const validDemo =
        demoUser &&
        (demoUser.password ? await verifyPassword(password, demoUser.password) : password === DEMO_PASSWORD);
      if (validDemo) {
        return req.session.regenerate((regenErr) => {
          if (regenErr) return next(regenErr);
          req.session.userId = demoUser.id;
          const nextTarget = safeNextUrl(req.query.next);
          return res.redirect(nextTarget || ROLE_HOME[demoUser.role] || "/");
        });
      }
      req.flash("error", "Invalid email or password.");
      return res.render("account/login", { title: "Sign in", fields, nextUrl });
    }

    const site = await getSiteSettings();
    const cutoff = new Date(Date.now() - Number(site.lockout_minutes || 15) * 60 * 1000);
    const attemptRow = await queryOne(
      "SELECT COUNT(*) AS cnt FROM login_attempts WHERE email = ? AND created_at >= ?",
      [email, cutoff]
    );
    if (Number(attemptRow?.cnt || 0) >= site.login_max_attempts) {
      req.flash("error", `Too many failed attempts. Try again in ${site.lockout_minutes} minutes.`);
      return res.render("account/login", { title: "Sign in", fields, nextUrl });
    }

    const user = await queryOne("SELECT * FROM users WHERE LOWER(email) = ?", [email]);
    const valid = user && user.is_active && (await verifyPassword(password, user.password));
    if (valid) {
      await query("DELETE FROM login_attempts WHERE email = ?", [email]);
      await query("UPDATE users SET last_login = NOW(6) WHERE id = ?", [user.id]);
      const pendingBooking = req.session.pendingBooking;
      await new Promise((resolve, reject) => req.session.regenerate((err) => err ? reject(err) : resolve()));
      req.session.userId = user.id;
      req.session.authHash = user.password;
      if (pendingBooking) req.session.pendingBooking = pendingBooking;
      await audit(req, "Signed in", user);
      await new Promise((resolve, reject) => req.session.save((err) => err ? reject(err) : resolve()));
      return res.redirect(nextUrl || ROLE_HOME[user.role] || "/");
    }

    await query("INSERT INTO login_attempts (email, ip) VALUES (?, ?)", [
      email,
      (req.ip || "").slice(0, 45),
    ]);
    req.flash("error", "Invalid email or password.");
    return res.render("account/login", { title: "Sign in", fields, nextUrl });
  } catch (err) {
    return next(err);
  }
}

async function logout(req, res, next) {
  try {
    if (req.user) {
      await audit(req, "Signed out");
    }
    req.session.destroy(() => {
      res.redirect("/");
    });
  } catch (err) {
    next(err);
  }
}

function registerGet(req, res) {
  res.render("account/register", {
    title: "Create your account",
    values: {},
    errors: {},
    nextUrl: safeNextUrl(req.query.next),
  });
}

async function registerPost(req, res, next) {
  try {
    const nextUrl = safeNextUrl(req.query.next || req.body.next);
    const fullName = String(req.body.full_name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const rawMobile = String(req.body.mobile || "").trim();
    const password = String(req.body.password || "");
    const confirmPassword = String(req.body.confirm_password || "");
    const errors = {};

    if (!fullName) errors.full_name = ["This field is required."];
    if (!isEmail(email)) {
      errors.email = ["Enter a valid email address."];
    } else {
      const existing = database.isDatabaseAvailable
        ? await queryOne("SELECT id FROM users WHERE LOWER(email) = ?", [email])
        : DEMO_USERS.find((u) => u.email.toLowerCase() === email);
      if (existing) errors.email = ["An account with this email already exists."];
    }

    let mobile = "";
    try {
      mobile = cleanMobile(rawMobile);
    } catch (err) {
      errors.mobile = [err.message];
    }

    if (!password) {
      errors.password = ["This field is required."];
    } else {
      const pwdErrors = validatePasswordStrength(password, { email, fullName });
      if (pwdErrors.length > 0) errors.password = pwdErrors;
    }
    if (password && password !== confirmPassword) {
      errors.confirm_password = ["Passwords do not match."];
    }

    if (Object.keys(errors).length > 0) {
      return res.render("account/register", {
        title: "Create your account",
        values: { full_name: fullName, email, mobile: rawMobile },
        errors,
        nextUrl,
      });
    }

    const passwordHash = await hashPassword(password);

    if (!database.isDatabaseAvailable) {
      const nextId = DEMO_USERS.reduce((max, u) => Math.max(max, Number(u.id) || 0), 9000) + 1;
      const newUser = {
        id: nextId,
        email,
        password: passwordHash,
        full_name: fullName,
        mobile,
        role: "CUSTOMER",
        is_active: 1,
        avatar_url: "",
        animation_url: "",
        animation_preset: "aurora-gold",
      };
      DEMO_USERS.push(newUser);
      if (req.session) req.session.registeredDemoUser = newUser;
      req.flash("success", "Account created. Please sign in.");
      return res.redirect("/login/");
    }

    const isActive = env.emailVerification ? 0 : 1;

    const user = await withTransaction(async (conn) => {
      const result = await query(
        "INSERT INTO users (email, password, full_name, mobile, role, is_active) VALUES (?, ?, ?, ?, 'CUSTOMER', ?)",
        [email, passwordHash, fullName, mobile, isActive],
        conn
      );
      await query("INSERT INTO customers (user_id) VALUES (?)", [result.insertId], conn);
      return queryOne("SELECT * FROM users WHERE id = ?", [result.insertId], conn);
    });

    await audit(req, "Registered", user);
    if (env.emailVerification) {
      const token = createActionToken(user, "verify", 60 * 48);
      const link = `${env.appUrl}/verify/${encodeURIComponent(token)}/`;
      await sendMail({
        to: user.email,
        subject: "Verify your account",
        text: `Open this link to activate your account:\n${link}`,
      });
      req.flash("success", "Check your email for the verification link.");
      return res.redirect(nextUrl ? `/login/?next=${encodeURIComponent(nextUrl)}` : "/login/");
    }
    if (nextUrl) {
      const pendingBooking = req.session.pendingBooking;
      await new Promise((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
      req.session.userId = user.id;
      req.session.authHash = user.password;
      if (pendingBooking) req.session.pendingBooking = pendingBooking;
      await new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));
      req.flash("success", "Account created. Continue with your reservation.");
      return res.redirect(nextUrl);
    }
    req.flash("success", "Account created. Please sign in.");
    return res.redirect("/login/");
  } catch (err) {
    return next(err);
  }
}

async function verifyEmail(req, res, next) {
  try {
    const data = verifyActionToken(req.params.token, "verify");
    if (data) {
      const user = await queryOne("SELECT * FROM users WHERE id = ? AND role = 'CUSTOMER'", [data.id]);
      if (user && !user.last_login && String(user.password || "").slice(-12) === data.h) {
        await query("UPDATE users SET is_active = 1 WHERE id = ?", [user.id]);
        req.flash("success", "Email verified. You can sign in now.");
        return res.redirect("/login/");
      }
    }
    req.flash("error", "This verification link is invalid or has expired.");
    return res.redirect("/login/");
  } catch (err) {
    return next(err);
  }
}

function changePasswordFields(errors = {}) {
  return normalizeFields(
    [
      { name: "old_password", label: "Current password", type: "password", required: true },
      { name: "new_password1", label: "New password", type: "password", required: true },
      { name: "new_password2", label: "Confirm new password", type: "password", required: true },
    ],
    {},
    errors
  );
}

function changePasswordGet(req, res) {
  res.render("shared/form", {
    title: "Change password",
    button: "Update password",
    fields: changePasswordFields(),
    nonFieldErrors: [],
    passwordLink: false,
  });
}

async function changePasswordPost(req, res, next) {
  try {
    const oldPwd = String(req.body.old_password || "");
    const new1 = String(req.body.new_password1 || "");
    const new2 = String(req.body.new_password2 || "");
    const errors = {};

    const validOld = req.user.password
      ? await verifyPassword(oldPwd, req.user.password)
      : !database.isDatabaseAvailable && oldPwd === DEMO_PASSWORD;
    if (!validOld) {
      errors.old_password = ["Your current password was entered incorrectly."];
    }
    const pwdErrors = validatePasswordStrength(new1, {
      email: req.user.email,
      fullName: req.user.full_name,
    });
    if (pwdErrors.length > 0) errors.new_password1 = pwdErrors;
    if (new1 !== new2) errors.new_password2 = ["The two password fields didn't match."];

    if (Object.keys(errors).length > 0) {
      return res.render("shared/form", {
        title: "Change password",
        button: "Update password",
        fields: changePasswordFields(errors),
        nonFieldErrors: [],
        passwordLink: false,
      });
    }

    const newHash = await hashPassword(new1);
    await query("UPDATE users SET password = ? WHERE id = ?", [newHash, req.user.id]);
    req.session.authHash = newHash;
    await audit(req, "Changed password");
    req.flash("success", "Password changed.");
    return res.redirect(ROLE_HOME[req.user.role] || "/");
  } catch (err) {
    return next(err);
  }
}

async function notifications(req, res, next) {
  try {
    let items;
    if (!database.isDatabaseAvailable) {
      items = DEMO_NOTIFICATIONS.filter((n) => Number(n.user_id) === Number(req.user.id))
        .slice()
        .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
        .slice(0, 50);
      for (const n of DEMO_NOTIFICATIONS) {
        if (Number(n.user_id) === Number(req.user.id)) n.is_read = 1;
      }
    } else {
      items = await query("SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50", [
        req.user.id,
      ]);
      await query("UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0", [req.user.id]);
    }
    res.locals.unread = 0;
    res.render("shared/notifications", { title: "Notifications", items });
  } catch (err) {
    next(err);
  }
}

function passwordResetGet(req, res) {
  const fields = normalizeFields([{ name: "email", label: "Email", type: "email", required: true }]);
  res.render("registration/reset", { title: "Reset password", fields });
}

async function passwordResetPost(req, res, next) {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const user = !database.isDatabaseAvailable
      ? DEMO_USERS.find((u) => u.email.toLowerCase() === email && u.is_active !== 0) || null
      : await queryOne("SELECT * FROM users WHERE LOWER(email) = ? AND is_active = 1", [email]);
    if (user) {
      const token = createActionToken(user, "reset", 60);
      const link = `${env.appUrl}/reset/${encodeURIComponent(token)}/`;
      const site = await getSiteSettings();
      await sendMail({
        to: user.email,
        subject: `Password reset on ${site.hotel_name}`,
        text: `Open this link to choose a new password:\n${link}`,
      });
    }
    return res.redirect("/password-reset/sent/");
  } catch (err) {
    return next(err);
  }
}

function passwordResetDone(req, res) {
  res.render("registration/reset_done", { title: "Reset link sent" });
}

async function passwordResetConfirmGet(req, res, next) {
  try {
    const data = verifyActionToken(req.params.token, "reset");
    let validlink = false;
    if (data) {
      const user = !database.isDatabaseAvailable
        ? DEMO_USERS.find((u) => Number(u.id) === Number(data.id) && u.is_active !== 0) || null
        : await queryOne("SELECT * FROM users WHERE id = ? AND is_active = 1", [data.id]);
      validlink = Boolean(user && String(user.password || "").slice(-12) === data.h);
    }
    const fields = normalizeFields([
      { name: "new_password1", label: "New password", type: "password", required: true },
      { name: "new_password2", label: "Confirm new password", type: "password", required: true },
    ]);
    res.render("registration/reset_confirm", { title: "Choose a new password", validlink, fields });
  } catch (err) {
    next(err);
  }
}

async function passwordResetConfirmPost(req, res, next) {
  try {
    const data = verifyActionToken(req.params.token, "reset");
    const user = data
      ? !database.isDatabaseAvailable
        ? DEMO_USERS.find((u) => Number(u.id) === Number(data.id) && u.is_active !== 0) || null
        : await queryOne("SELECT * FROM users WHERE id = ? AND is_active = 1", [data.id])
      : null;
    const validlink = Boolean(user && String(user.password || "").slice(-12) === data.h);
    if (!validlink) {
      return res.render("registration/reset_confirm", { title: "Choose a new password", validlink: false, fields: [] });
    }

    const new1 = String(req.body.new_password1 || "");
    const new2 = String(req.body.new_password2 || "");
    const errors = {};
    const pwdErrors = validatePasswordStrength(new1, { email: user.email, fullName: user.full_name });
    if (pwdErrors.length > 0) errors.new_password1 = pwdErrors;
    if (new1 !== new2) errors.new_password2 = ["Passwords do not match."];

    if (Object.keys(errors).length > 0) {
      const fields = normalizeFields(
        [
          { name: "new_password1", label: "New password", type: "password", required: true },
          { name: "new_password2", label: "Confirm new password", type: "password", required: true },
        ],
        {},
        errors
      );
      return res.render("registration/reset_confirm", { title: "Choose a new password", validlink: true, fields });
    }

    const hash = await hashPassword(new1);
    if (!database.isDatabaseAvailable) {
      user.password = hash;
    } else {
      await query("UPDATE users SET password = ? WHERE id = ?", [hash, user.id]);
    }
    await audit(req, "Reset password", user);
    return res.redirect("/reset/complete/");
  } catch (err) {
    return next(err);
  }
}

function passwordResetComplete(req, res) {
  res.render("registration/reset_complete", { title: "Password updated" });
}

const PROFILE_PRESETS = [
  { id: "aurora-gold", name: "Aurora Gold" },
  { id: "ivory-cal", name: "Ivory Calm" },
  { id: "midnight-blue", name: "Midnight Blue" },
];

function profileMotionGet(req, res) {
  res.render("account/profile_motion", {
    title: "Profile appearance",
    presets: PROFILE_PRESETS,
    activePreset: (req.session && req.session.profilePreset) || "aurora-gold",
  });
}

async function profileMotionPost(req, res, next) {
  try {
    const preset = String(req.body.preset || "aurora-gold");
    const validPreset = PROFILE_PRESETS.some((p) => p.id === preset) ? preset : "aurora-gold";
    req.session.profilePreset = validPreset;

    const avatarUrl = String(req.body.avatar_url || "").trim().slice(0, 500);
    const animationUrl = String(req.body.animation_url || "").trim().slice(0, 500);

    if (!database.isDatabaseAvailable) {
      const target = DEMO_USERS.find((u) => u.id === req.user.id);
      if (target) {
        target.avatar_url = avatarUrl;
        target.animation_url = animationUrl;
        target.animation_preset = validPreset;
      }
      if (req.session) {
        req.session.demoProfilePatch = {
          ...(req.session.demoProfilePatch || {}),
          avatar_url: avatarUrl,
          animation_url: animationUrl,
          animation_preset: validPreset,
        };
      }
    } else {
      await query("UPDATE users SET avatar_url = ?, animation_url = ? WHERE id = ?", [
        avatarUrl,
        animationUrl,
        req.user.id,
      ]);
      await audit(req, `Updated profile appearance (${validPreset})`);
    }
    req.flash("success", "Profile appearance settings saved.");
    return res.redirect("/profile/motion/");
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  loginGet,
  loginPost,
  logout,
  registerGet,
  registerPost,
  verifyEmail,
  changePasswordGet,
  changePasswordPost,
  notifications,
  passwordResetGet,
  passwordResetPost,
  passwordResetDone,
  passwordResetConfirmGet,
  passwordResetConfirmPost,
  passwordResetComplete,
  profileMotionGet,
  profileMotionPost,
};
