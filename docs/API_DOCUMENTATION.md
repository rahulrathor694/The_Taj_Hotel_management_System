# API & Endpoint Documentation

All endpoints are mounted via `src/routes/index.js`. JSON API endpoints live under `/api` (`src/routes/apiRoutes.js`, `src/controllers/apiController.js`); HTML/form/PDF/XLSX endpoints are organized under `/`, `/account`, `/staff`, `/panel`, `/operations`, and `/finance`.

> **CSRF Requirement**: All state-changing `POST` requests (including `/api/bookings/` and `/api/bookings/:pk/cancel/`) require a valid CSRF token via `_csrf` body field or `x-csrf-token` / `x-csrftoken` header, paired with the `taj.sid` session cookie.

## 1. JSON API Endpoints (`/api`, `src/routes/apiRoutes.js`)

### `GET /api/room-types/`
- **Auth**: Public
- **Response (`200 OK`)**: Array of active room types ordered by `price`, each with `id`, `name`, `description`, `price`, `capacity`, and `amenities` (`string[]`).

### `GET /api/availability/`
- **Auth**: Public
- **Query Params**: `check_in` (required, `YYYY-MM-DD`), `check_out` (required, `YYYY-MM-DD`), `guests` (optional), `room_type` (optional ID), `max_price` (optional).
- **Response (`200 OK`)**: Array of `{ room_id, number, category, total }`.
- **Errors (`400 Bad Request`)**: `{ check_in: ["Required"], check_out: ["Required"] }` or validation error map.

### `GET /api/bookings/`
- **Auth**: `CUSTOMER` session required (`403` `{ detail: "Authentication credentials were not provided." }` otherwise).
- **Response (`200 OK`)**: Array of serialized bookings (`id`, `reference`, `room_number`, `check_in`, `check_out`, `guests`, `status`, `nights`, `room_charge`, `discount`, `tax`, `total`).

### `POST /api/bookings/`
- **Auth**: `CUSTOMER` session required (`403` otherwise).
- **Body**: `{ room_id, check_in, check_out, guests?, offer_code? }`.
- **Validation**: `room_id` positive int, `guests` integer `1..10`.
- **Responses**:
  - `201 Created`: Serialized booking object.
  - `400 Bad Request`: `{ detail: "Invalid booking parameters." }`.
  - `404 Not Found`: `{ detail: "Room not found." }`.
  - `409 Conflict`: `{ detail: "<BookingError message>" }`.

### `POST /api/bookings/:pk/cancel/`
- **Auth**: `CUSTOMER` session required (`403` otherwise), booking must belong to `req.user.id`.
- **Responses**:
  - `200 OK`: Updated serialized booking object.
  - `404 Not Found`: `{ detail: "Not found." }`.
  - `409 Conflict`: `{ detail: "<BookingError message>" }`.

## 2. Health Endpoint (`src/routes/publicRoutes.js`)

- `GET /health` -> JSON health check (`publicController.health`).

## 3. Portal & Operations Endpoints Summary

| Prefix | Route File | Primary Capabilities |
| :--- | :--- | :--- |
| `/` | `publicRoutes.js` | Hotel showcase, room catalog (`/rooms/`, `/rooms/:pk/`), availability search (`/search/`), static content (`/about/`, `/compare/`, `/policies/:slug/`, `/dining/`, `/banquets/`, `/facilities/`, `/gallery/`, `/contact/`, `/reviews/`, `/faq/`). |
| `/` | `authRoutes.js` | Login (`/login/`), registration (`/register/`), email verification (`/verify/:token/`), employee activation (`/activate/:token/`), password change (`/password/`), password reset (`/password-reset/`, `/reset/:token/`), notifications (`/notifications/`), profile appearance (`/profile/motion/`). |
| `/account` | `customerRoutes.js` | Customer dashboard, profile, room booking (`/account/book/:roomId/`), booking management (`modify/`, `cancel/`, `pay/`, `service/`, `invoice/` PDF), reviews with image upload, support tickets. |
| `/staff` | `staffRoutes.js` | Staff dashboard, scoped booking views & check-in/out actions, cash payment verification (`/staff/payments/`), room status updates, housekeeping/maintenance tasks, complaints, tickets, service orders. |
| `/panel` | `adminRoutes.js` | Admin dashboard, RBAC management (`/panel/access/`), staff management (`/panel/staff/*`), reports (`/panel/reports/` with PDF/XLSX), bookings, payments, customers, feedback, settings, content policies, activity logs, and generic CRUD (`/panel/data/:slug/`). |
| `/operations` | `operationsRoutes.js` | Restaurant POS & table billing/invoices/receipts, banquet halls & event folios/quotations/invoices/receipts, workforce shifts/attendance/leave/payroll/payslips, inventory & purchasing. |
| `/finance` | `financeRoutes.js` | Payment PDF receipts (`/finance/receipts/:pk/`), cash refund requests (`/finance/bookings/:pk/refund-request/`), and refund approvals (`/finance/refunds/`). |
