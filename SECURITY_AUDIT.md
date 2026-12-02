# THE TAJ Hotel Management System — Security Audit Report

**Audit Date:** 2026-12-02  
**Dependency Vulnerability Scan (`npm audit --omit=dev`):** **0 vulnerabilities** (`info: 0, low: 0, moderate: 0, high: 0, critical: 0`).

## 1. Security Controls Implemented & Verified

| Category | Control | Implementation Location |
|---|---|---|
| **CSP & Browser Headers** | `Helmet` with `defaultSrc: ['self']`, `scriptSrc: ['self', 'https://cdn.jsdelivr.net']`, `frameAncestors: ['none']`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Strict-Transport-Security` (prod), `x-powered-by` disabled | [expressApp.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/expressApp.js) |
| **CSP Inline-Script Compliance** | Removed CSP-blocked inline `<script>` blocks from EJS views (`login.ejs`, `register.ejs`, `staff.ejs`, `customers.ejs`, `manage/booking_detail.ejs`, `staff/bookings.ejs`, `staff/booking_detail.ejs`, `staff/tasks.ejs`, `restaurant.ejs`); wired via external `app.js` and `pms.js` | [app.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/public/js/app.js), [pms.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/public/js/pms.js) |
| **Private Response Caching** | `Cache-Control: no-store, no-cache, must-revalidate, private` on `/panel`, `/staff`, `/account`, `/api`, `/login`, `/register`, `/password-reset`, `/activate` | [expressApp.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/expressApp.js) |
| **Session & Cookies** | `taj.sid` HttpOnly cookie, `sameSite: 'lax'`, `secure` in production, 4h maxAge, DB/file session store | [expressApp.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/expressApp.js) |
| **CSRF Protection** | Server-side CSRF token validation (`_csrf` / `x-csrf-token`) on state-changing POST/multipart requests | [csrf.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/middleware/csrf.js) |
| **Rate Limiting** | `authLimit` (30 req / 15 min) on `/login`, `/staff/login`, `/register`, `/password-reset`, `/activate`; `apiLimit` (120 req / min) on `/api/` | [expressApp.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/expressApp.js) |
| **RBAC & Delegation** | Centralized `can()`, `assertCan()`, `canDelegate()` across routes, Global Search (`/api/search/`), Staff Management (blocks Manager -> Admin/Manager/Self/Accounts escalation with `403`), and Website Management (`requireAdmin`) | [authorizationService.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/services/authorizationService.js), [employeeController.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/controllers/employeeController.js), [searchController.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/controllers/searchController.js) |
| **CMS Input & Upload Hardening** | URL scheme validation (`http`/`https`/single-slash `/` only), rich-text tag/attribute allowlist sanitization, `multer` + Sharp magic-byte image validation, in-use media delete guard | [cmsService.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/services/cmsService.js), [websiteController.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/controllers/websiteController.js) |
| **SQL Injection Prevention** | Parameterized `?` placeholders converted safely to `$1..$n` for PostgreSQL | [database.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/config/database.js) |
| **Cash-Only Enforcement** | Cash / Pay at Hotel only; online gateways rejected in billing and CMS policies | [websiteController.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/controllers/websiteController.js), [bookingService.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/services/bookingService.js) |

## 2. Production Configuration Reminders
- Set `NODE_ENV=production`, `DEBUG=false`, a strong `SECRET_KEY`, and `DATABASE_URL` (PostgreSQL/Supabase) in production.
- Configure SMTP (`EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`) for live external email delivery (local dev safely logs/queues to `email_outbox`).
- Do not run `db:seed` in production (`seedDemo.js` already throws if `DEBUG !== true`).
