# Testing & Viewport Verification Checklist

## 1. Automated Test Suite (`npm test`)

Command: `node --test tests/*.test.js`

- `tests/rules.test.js`: Covers overlap rules, stay validation (past/zero/negative/>30 nights), pricing & GST slabs (5% / 18% at 7500 boundary, weekend surcharge), 48h cancellation fee rules, booking workflow transitions, INR formatting / mobile normalization / spreadsheet formula sanitization, and PDF generation.
- `tests/app_modules.test.js`: Covers application module loading and routes (currently blocked by syntax error at `src/utils/formHelpers.js:60`).
- `tests/integration.test.js`: Covers end-to-end HTTP integration via Supertest & PGlite (currently blocked by syntax error at `src/utils/formHelpers.js:60`).

## 2. Role-by-Role Functional Checklist

### Public / Unauthenticated Guest
- [ ] `GET /` renders hero, room types, and search bar (`public/home.ejs`).
- [ ] `GET /rooms/` and `GET /rooms/:pk/` display room rates, amenities, and gallery (`public/rooms.ejs`, `public/room_detail.ejs`).
- [ ] `GET /search/` validates dates and filters available rooms (`public/search.ejs`).
- [ ] `GET /about/`, `/compare/`, `/policies/:slug/`, `/dining/`, `/banquets/`, `/facilities/`, `/gallery/`, `/contact/`, `/reviews/`, `/faq/` render without 500 errors.
- [ ] `GET /health` returns JSON health status.
- [ ] `POST /register/` creates `CUSTOMER` account, enforces password strength, and sets CSRF protection.
- [ ] `POST /login/` enforces rate limit (30 req / 15 min) and DB lockout (`login_attempts`).

### Customer (`CUSTOMER` -> `/account/`)
- [ ] `GET /account/` displays customer dashboard (`customer/dashboard.ejs`).
- [ ] `GET /account/profile/` & `POST /account/profile/` update contact and ID details.
- [ ] `GET /account/book/:roomId/` & `POST /account/book/:roomId/` create booking with Pay at Hotel flow.
- [ ] `GET /account/bookings/:pk/` shows booking details, bill summary, and actions.
- [ ] `POST /account/bookings/:pk/modify/`, `cancel/`, `pay/`, `service/` enforce ownership and booking status transitions.
- [ ] `GET /account/bookings/:pk/invoice/` downloads PDF invoice.
- [ ] `POST /account/bookings/:pk/review/` uploads optional image via `multer` + `verifyCsrfToken`.
- [ ] `GET /account/support/` & `/account/support/:pk/` create and reply to support tickets.
- [ ] `GET /operations/restaurant/` & `/operations/banquet/` allow customer dining orders and banquet inquiries.
- [ ] Accessing `/staff/*` or `/panel/*` returns `403` (`errors/403.ejs`).

### Staff (`STAFF` -> `/staff/`)
- [ ] `GET /staff/` renders staff dashboard (`staff/dashboard.ejs`) with scoped cards.
- [ ] Reception (`RECEPTIONIST` / `FRONT_OFFICE_MANAGER`): `/staff/bookings/`, check-in, check-out, `/staff/rooms/`.
- [ ] Housekeeping (`HOUSEKEEPING_STAFF` / `HOUSEKEEPING_MANAGER`): `/staff/tasks/` filtered by `assigned` vs `department` scope, task completion & inspection.
- [ ] Maintenance (`MAINTENANCE_STAFF` / `MAINTENANCE_MANAGER`): `/staff/tasks/`, `/staff/tasks/new/`, resolution & approval.
- [ ] Accounts (`ACCOUNTS_STAFF` / `ACCOUNTS_MANAGER`): `/staff/payments/` verification, `/finance/bookings/:pk/refund-request/`, `/finance/refunds/` approval, `/panel/reports/`.
- [ ] Restaurant (`RESTAURANT_STAFF` / `RESTAURANT_MANAGER`): `/operations/restaurant/`, `/operations/restaurant/orders/:pk/bill/`, `/staff/services/`.
- [ ] Inventory (`INVENTORY_MANAGER`): `/operations/inventory/` POs, goods receipts, and stock adjustments.
- [ ] Workforce: `/operations/workforce/` clock-in/out, leave requests, and `/operations/workforce/payslips/:pk/`.

### Admin (`ADMIN` -> `/panel/`)
- [ ] `GET /panel/` displays KPIs, charts, recent bookings/transactions, and low-stock alerts (`manage/dashboard.ejs`).
- [ ] `GET /panel/bookings/new/` creates bookings on behalf of customers.
- [ ] `GET /panel/access/` manages roles, `role_permissions`, `user_permission_overrides`, and `permission_audit`.
- [ ] `GET /panel/staff/add/` & `/panel/staff/:pk/` create/invite and update employees.
- [ ] `GET /panel/data/:slug/` CRUD works for all 14 slugs (`rooms`, `room-types`, `room-images`, `amenities`, `offers`, `services`, `tasks`, `suppliers`, `inventory`, `stock`, `expense-categories`, `expenses`, `gallery`, `faqs`).
- [ ] `GET /panel/settings/`, `/panel/content/`, `/panel/activity/`, `/panel/reports/` (PDF & XLSX export).

## 3. Viewport-by-Viewport Responsive Checklist

Verify layout integrity (no horizontal overflow, readable typography, accessible navigation, usable tables/forms) at each breakpoint:

| Viewport Width | Target Device Class | Key Checks |
| :--- | :--- | :--- |
| **1920px** | Large Desktop | Max-width container alignment, multi-column dashboard KPIs & charts, full navbar links. |
| **1440px** | Standard Desktop | Hero section proportions, room cards grid, admin/operations side-by-side forms and tables. |
| **1280px** | Laptop | Navbar items do not wrap awkwardly; data tables fit without clipping action buttons. |
| **1024px** | Small Laptop / Tablet Landscape | Grid columns collapse cleanly; filter bars and modal/form fields remain aligned. |
| **768px** | Tablet Portrait | Collapsed/mobile navigation toggle works; tables scroll horizontally inside responsive wrappers; booking summary stacks cleanly. |
| **390px** | Mobile Phone | Single-column card stacking, touch-friendly form inputs/buttons, no horizontal page scroll (`overflow-x`), readable invoice/bill tables. |
