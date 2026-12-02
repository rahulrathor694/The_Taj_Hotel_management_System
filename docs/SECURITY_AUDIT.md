# Security Audit Summary

Security controls verified directly in `src/expressApp.js`, `src/middleware/csrf.js`, `src/middleware/auth.js`, `src/utils/password.js`, `src/controllers/authController.js`, `src/services/authorizationService.js`, `src/controllers/accessController.js`, `src/config/database.js`, and `src/scripts/upgradeDb.js`.

## 1. CSRF Protection (`src/middleware/csrf.js`, `src/expressApp.js`)
- `globalCsrfMiddleware` runs globally on all requests after session initialization (`taj.sid`).
- Generates a 24-byte random hex token (`crypto.randomBytes(24).toString("hex")`) stored in `req.session.csrfToken`.
- Safe methods (`GET`, `HEAD`, `OPTIONS`) bypass token verification.
- Unsafe methods (`POST`, etc.) validate `req.body._csrf`, `x-csrf-token`, or `x-csrftoken` using `crypto.timingSafeEqual` (after byte-length check); failures render `403` (`errors/403.ejs`).
- Multipart forms (`multipart/form-data`) defer verification to `verifyCsrfToken` immediately after `multer` parses the body (e.g., `reviewUploadMiddleware` in `src/routes/customerRoutes.js` and `crudUploadMiddleware` in `src/routes/adminRoutes.js`).

## 2. Helmet & HTTP Security Headers (`src/expressApp.js`)
- `app.disable("x-powered-by")` removes the Express header.
- `helmet` configures Content Security Policy (CSP):
  - `defaultSrc`: `["'self'"]`
  - `scriptSrc`: `["'self'", "https://cdn.jsdelivr.net"]`
  - `styleSrc`: `["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net", "https://fonts.googleapis.com"]`
  - `fontSrc`: `["'self'", "https://fonts.gstatic.com"]`
  - `imgSrc`: `["'self'", "data:", "https:"]`
  - `frameSrc`: `["https://www.openstreetmap.org"]`
  - `upgradeInsecureRequests`: enabled in production (`env.production ? [] : null`).
- `strictTransportSecurity`: enabled in production (`env.production`).
- Authenticated responses set `Cache-Control: no-store`.
- Request body limits: `100kb` for both `express.urlencoded` and `express.json`.

## 3. Password Hashing, Strength & Action Tokens (`src/utils/password.js`, `src/controllers/authController.js`)
- Passwords are hashed using `bcryptjs` (`SALT_ROUNDS = 10`).
- `validatePasswordStrength` enforces: max 72 UTF-8 bytes, minimum 8 characters, not entirely numeric, rejects common passwords (`password`, `12345678`, `123456789`, `qwerty123`, `taj12345`, `admin123`), and rejects passwords containing email local-part or name tokens.
- `createActionToken` / `verifyActionToken` use HMAC-SHA256 signed base64url payloads (`env.secretKey`) verified with `crypto.timingSafeEqual`, embedding the last 12 characters of the user's current password hash so password changes invalidate outstanding reset/verification tokens.
- Production startup (`src/expressApp.js`) fails fast unless `SECRET_KEY` is at least 48 characters, `secureCookies` is enabled, and `APP_URL` starts with `https://`.

## 4. Session Management, Lockout & Revocation (`src/expressApp.js`, `src/middleware/auth.js`, `src/controllers/authController.js`)
- Session cookie `taj.sid`: `httpOnly: true`, `sameSite: "lax"`, `secure: env.secureCookies`, `maxAge: 4 * 60 * 60 * 1000` (4 hours).
- Persistent stores: `connect-pg-simple` (`user_sessions` table) on PostgreSQL, `MySQLSessionStore` on MySQL, or `FileSessionStore` (`.data/sessions.json`) for embedded PGlite development.
- Login regenerates the session ID (`req.session.regenerate`) to prevent session fixation.
- **Session Revocation**: `loginPost` stores `req.session.authHash = user.password`. On every request, `loadUser` checks `is_active = 1` and `req.session.authHash === user.password`; if a user is deactivated or their password changes, `req.session.destroy` revokes the session.
- **Brute-Force Protection**: `express-rate-limit` limits `/login`, `/register`, `/password-reset`, and `/activate` to 30 requests per 15-minute window, alongside DB-backed `login_attempts` lockout (`site_settings.login_max_attempts`, `lockout_minutes`).

## 5. RBAC Delegation Limits (`src/services/authorizationService.js`, `src/controllers/accessController.js`, `src/controllers/employeeController.js`)
- `canDelegate(actor, code, scope)` allows `ADMIN` to delegate any valid code in `CODES`, while `STAFF` can only delegate codes where `delegable` is truthy in their own grants and cannot escalate `department` scope to `hotel` scope.
- `accessController.js` restricts role-template editing to `ADMIN`, blocks staff from modifying their own permissions (`String(targetId) === String(req.user.id)`), and blocks non-`ADMIN` staff from overriding permissions for employees outside their department.
- `employeeController.js` blocks staff from editing their own employee record and verifies `canDelegate` for all assigned role permissions.

## 6. SQL Parameterization & Row-Level Security (`src/config/database.js`, `src/scripts/upgradeDb.js`)
- Database access uses parameterized queries (`?` placeholders in MySQL, converted by `convertSqlToPostgres` to `$1, $2, ...` positional parameters in PostgreSQL/PGlite) with `params` arrays passed to `pool.query`.
- `upgradeDb.js` and `multiBookingSchema.js` enable PostgreSQL Row-Level Security (`ALTER TABLE "..." ENABLE ROW LEVEL SECURITY`) on all application tables in the `public` schema so browser Data API roles have no direct table access.
