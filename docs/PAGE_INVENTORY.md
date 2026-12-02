# Page & Route Inventory

Complete inventory of all HTTP routes defined in `src/routes/*.js` (mounted in `src/routes/index.js`) and their corresponding EJS templates in `src/views/**/*.ejs`.

## 1. Public Routes (`src/routes/publicRoutes.js`, mounted at `/`)

| Method | Path | Controller | Auth / Middleware | EJS Template / Response |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/` | `publicController.home` | Public | `src/views/public/home.ejs` |
| `GET` | `/rooms/` | `publicController.roomList` | Public | `src/views/public/rooms.ejs` |
| `GET` | `/rooms/:pk/` | `publicController.roomDetail` | Public | `src/views/public/room_detail.ejs` (404: `errors/404.ejs`) |
| `GET` | `/search/` | `publicController.search` | Public | `src/views/public/search.ejs` |
| `GET` | `/about/` | `contentController.about` | Public | `src/views/public/about.ejs` |
| `GET` | `/compare/` | `contentController.compare` | Public | `src/views/public/compare.ejs` |
| `GET` | `/policies/:slug/` | `contentController.policy` | Public | `src/views/public/policy.ejs` (404: `errors/404.ejs`) |
| `GET` | `/dining/` | `publicController.makeSectionHandler("dining")` | Public | `src/views/public/section.ejs` |
| `GET` | `/banquets/` | `publicController.makeSectionHandler("banquets")` | Public | `src/views/public/section.ejs` |
| `GET` | `/facilities/` | `publicController.makeSectionHandler("facilities")` | Public | `src/views/public/section.ejs` |
| `GET` | `/gallery/` | `publicController.makeSectionHandler("gallery")` | Public | `src/views/public/section.ejs` |
| `GET` | `/contact/` | `publicController.contact` | Public | `src/views/public/contact.ejs` |
| `GET` | `/reviews/` | `publicController.reviews` | Public | `src/views/public/reviews.ejs` |
| `GET` | `/faq/` | `publicController.faq` | Public | `src/views/public/faq.ejs` |
| `GET` | `/health` | `publicController.health` | Public | JSON health status |

## 2. Authentication & Shared Account Routes (`src/routes/authRoutes.js`, mounted at `/`)

| Method | Path | Controller | Auth / Middleware | EJS Template / Response |
| :--- | :--- | :--- | :--- | :--- |
| `GET` / `POST` | `/activate/:token/` | `employeeController.activate` | Public (rate-limited) | `src/views/shared/form.ejs` / Redirect |
| `GET` | `/login/` | `authController.loginGet` | Public (rate-limited) | `src/views/account/login.ejs` |
| `POST` | `/login/` | `authController.loginPost` | Public (rate-limited) | `src/views/account/login.ejs` or Redirect to role home |
| `GET` | `/staff/login/` | Inline redirect | Public | Redirects to `/login/` (preserving query string) |
| `GET` | `/panel/login/` | Inline redirect | Public | Redirects to `/login/` (preserving query string) |
| `POST` | `/logout/` | `authController.logout` | Public (CSRF protected) | Redirects to `/` |
| `GET` / `POST` | `/register/` | `authController.registerGet` / `registerPost` | Public (rate-limited) | `src/views/shared/form.ejs` / Redirect `/login/` |
| `GET` | `/verify/:token/` | `authController.verifyEmail` | Public | Redirects to `/login/` |
| `GET` / `POST` | `/password/` | `authController.changePasswordGet` / `Post` | `requireAuth` | `src/views/shared/form.ejs` / Redirect |
| `GET` | `/notifications/` | `authController.notifications` | `requireAuth` | `src/views/shared/notifications.ejs` |
| `GET` / `POST` | `/profile/motion/` | `authController.profileMotionGet` / `Post` | `requireAuth` | `src/views/account/profile_motion.ejs` |
| `GET` / `POST` | `/password-reset/` | `authController.passwordResetGet` / `Post` | Public (rate-limited) | `src/views/registration/reset.ejs` / Redirect |
| `GET` | `/password-reset/sent/` | `authController.passwordResetDone` | Public | `src/views/registration/reset_done.ejs` |
| `GET` | `/reset/complete/` | `authController.passwordResetComplete` | Public | `src/views/registration/reset_complete.ejs` |
| `GET` / `POST` | `/reset/:token/` | `authController.passwordResetConfirmGet` / `Post` | Public | `src/views/registration/reset_confirm.ejs` / Redirect |

## 3. Customer Routes (`src/routes/customerRoutes.js`, mounted at `/account`)

All routes require `requireCustomer` (`role === "CUSTOMER"`).

| Method | Path | Controller | EJS Template / Response |
| :--- | :--- | :--- | :--- |
| `GET` | `/account/` | `customerController.dashboard` | `src/views/customer/dashboard.ejs` |
| `GET` / `POST` | `/account/profile/` | `customerController.profileGet` / `Post` | `src/views/shared/form.ejs` / Redirect |
| `GET` / `POST` | `/account/book/:roomId/` | `customerController.book` | `src/views/customer/book.ejs` / Redirect |
| `GET` | `/account/bookings/` | `customerController.bookingList` | `src/views/customer/bookings.ejs` |
| `GET` | `/account/bookings/:pk/` | `customerController.bookingDetail` | `src/views/customer/booking_detail.ejs` |
| `GET` / `POST` | `/account/bookings/:pk/modify/` | `customerController.bookingModify` | `src/views/shared/form.ejs` / Redirect |
| `POST` | `/account/bookings/:pk/cancel/` | `customerController.bookingCancel` | Redirect |
| `POST` | `/account/bookings/:pk/pay/` | `customerController.pay` | Redirect |
| `POST` | `/account/bookings/:pk/service/` | `customerController.orderService` | Redirect |
| `GET` | `/account/bookings/:pk/invoice/` | `customerController.invoice` | PDF stream (`application/pdf`) |
| `GET` / `POST` | `/account/bookings/:pk/review/` | `customerController.reviews` (`reviewUploadMiddleware` on POST) | `src/views/customer/reviews.ejs` / Redirect |
| `GET` | `/account/reviews/` | `customerController.reviews` | `src/views/customer/reviews.ejs` |
| `GET` / `POST` | `/account/support/` | `customerController.support` | `src/views/customer/support.ejs` / Redirect |
| `GET` / `POST` | `/account/support/:pk/` | `customerController.ticket` | `src/views/shared/ticket.ejs` / Redirect |

## 4. Staff Portal Routes (`src/routes/staffRoutes.js`, mounted at `/staff`)

All routes require `requireStaff` (`role` in `["STAFF", "ADMIN"]`) plus granular permission checks where specified.

| Method | Path | Permission Middleware | EJS Template / Response |
| :--- | :--- | :--- | :--- |
| `GET` | `/staff/` | `requireStaff()` | `src/views/staff/dashboard.ejs` |
| `GET` | `/staff/bookings/` | `anyPerm: ["view_bookings", "checkin_checkout", "manage_payments"]` | `src/views/staff/bookings.ejs` |
| `GET` | `/staff/bookings/:pk/` | `anyPerm: ["view_bookings", "checkin_checkout", "manage_payments"]` | `src/views/staff/booking_detail.ejs` |
| `POST` | `/staff/bookings/:pk/:action/` | `requireStaff()` (controller checks `can(...)`) | Redirect |
| `GET` | `/staff/payments/` | `perm: "manage_payments"` | `src/views/staff/payments.ejs` |
| `POST` | `/staff/payments/:pk/:result/` | `perm: "manage_payments"` | Redirect |
| `GET` / `POST` | `/staff/rooms/` | `anyPerm: ["update_room_status", "housekeeping", "maintenance"]` | `src/views/staff/rooms.ejs` / Redirect |
| `GET` / `POST` | `/staff/tasks/` | `requireStaff()` | `src/views/staff/tasks.ejs` / Redirect |
| `GET` / `POST` | `/staff/tasks/new/` | `anyPerm: ["maintenance", "housekeeping", "checkin_checkout"]` | `src/views/shared/form.ejs` / Redirect |
| `GET` / `POST` | `/staff/complaints/` | `perm: "complaints"` | `src/views/staff/complaints.ejs` / Redirect |
| `GET` / `POST` | `/staff/tickets/:pk/` | `perm: "complaints"` | `src/views/shared/ticket.ejs` / Redirect |
| `GET` / `POST` | `/staff/services/` | `perm: "service_requests"` | `src/views/staff/services.ejs` / Redirect |

## 5. Admin & Management Panel Routes (`src/routes/adminRoutes.js`, mounted at `/panel`)

### Delegated Staff/Admin Routes
| Method | Path | Permission Middleware | EJS Template / Response |
| :--- | :--- | :--- | :--- |
| `GET` | `/panel/reports/` | `requireStaff({ perm: "view_reports" })` | `src/views/manage/reports.ejs` or PDF/XLSX download |
| `GET` / `POST` | `/panel/access/` | `requireStaff({ perm: "staff.assign_permissions" })` | `src/views/manage/access.ejs` / Redirect |
| `GET` | `/panel/staff/` | `requireStaff({ perm: "staff.view" })` | `src/views/manage/staff.ejs` |
| `GET` / `POST` | `/panel/staff/add/` | `requireStaff({ perm: "staff.create" })` | `src/views/shared/form.ejs` / Redirect |
| `GET` / `POST` | `/panel/staff/:pk/` | `requireStaff({ perm: "staff.update" })` | `src/views/shared/form.ejs` / Redirect |

### Admin-Only Routes (`router.use(requireAdmin)`)
| Method | Path | Controller | EJS Template / Response |
| :--- | :--- | :--- | :--- |
| `GET` / `POST` | `/panel/content/` | `contentController.edit` | `src/views/shared/form.ejs` / Redirect |
| `GET` | `/panel/` | `adminController.dashboard` | `src/views/manage/dashboard.ejs` |
| `GET` | `/panel/bookings/` | `adminController.bookingList` | `src/views/manage/bookings.ejs` |
| `GET` / `POST` | `/panel/bookings/new/` | `adminController.bookingNew` | `src/views/shared/form.ejs` / Redirect |
| `GET` | `/panel/bookings/:pk/` | `adminController.bookingDetail` | `src/views/manage/booking_detail.ejs` |
| `GET` | `/panel/bookings/:pk/invoice/` | `adminController.invoice` | PDF stream |
| `POST` | `/panel/bookings/:pk/:action/` | `adminController.bookingAction` | Redirect |
| `GET` | `/panel/payments/` | `adminController.payments` | `src/views/manage/payments.ejs` |
| `GET` | `/panel/customers/` | `adminController.customers` | `src/views/manage/customers.ejs` |
| `GET` / `POST` | `/panel/customers/:pk/` | `adminController.customerDetail` | `src/views/manage/customer.ejs` / Redirect |
| `GET` / `POST` | `/panel/feedback/` | `adminController.feedback` | `src/views/manage/feedback.ejs` / Redirect |
| `GET` / `POST` | `/panel/settings/` | `adminController.settingsView` | `src/views/shared/form.ejs` / Redirect |
| `GET` | `/panel/activity/` | `adminController.activity` | `src/views/manage/activity.ejs` |
| `GET` | `/panel/data/:slug/` | `adminController.crudList` | `src/views/manage/list.ejs` |
| `GET` / `POST` | `/panel/data/:slug/add/` | `adminController.crudEdit` (`crudUploadMiddleware`) | `src/views/shared/form.ejs` / Redirect |
| `GET` / `POST` | `/panel/data/:slug/:pk/` | `adminController.crudEdit` (`crudUploadMiddleware`) | `src/views/shared/form.ejs` / Redirect |
| `POST` | `/panel/data/:slug/:pk/delete/` | `adminController.crudDelete` | Redirect |

Supported `:slug` values in `src/controllers/adminCrudConfig.js`: `rooms`, `room-types`, `room-images`, `amenities`, `offers`, `services`, `tasks`, `suppliers`, `inventory`, `stock`, `expense-categories`, `expenses`, `gallery`, `faqs`.

## 6. Operations & Finance Routes (`src/routes/operationsRoutes.js`, `src/routes/financeRoutes.js`)

| Method | Path | Auth / Permission | EJS Template / Response |
| :--- | :--- | :--- | :--- |
| `GET` / `POST` | `/operations/restaurant/` | `requireAuth` (Customer or `restaurant.manage`) | `src/views/operations/restaurant.ejs` |
| `GET` / `POST` | `/operations/restaurant/orders/:pk/bill/` | `requireAuth` | `src/views/operations/table_bill.ejs` |
| `GET` | `/operations/restaurant/orders/:pk/invoice/` | `requireAuth` | PDF stream |
| `GET` | `/operations/restaurant-receipts/:pk/` | `requireAuth` | PDF stream |
| `GET` / `POST` | `/operations/banquet/` | `requireAuth` (Customer or `banquet.manage`) | `src/views/operations/banquet.ejs` |
| `GET` | `/operations/banquet/:pk/quotation/` | `requireAuth` | PDF stream |
| `GET` / `POST` | `/operations/banquet/:pk/folio/` | `requireAuth` | `src/views/operations/event_folio.ejs` |
| `GET` | `/operations/banquet/:pk/invoice/` | `requireAuth` | PDF stream |
| `GET` | `/operations/event-receipts/:pk/` | `requireAuth` | PDF stream |
| `GET` / `POST` | `/operations/workforce/` | `requireAuth` (`STAFF` or `ADMIN`) | `src/views/operations/workforce.ejs` |
| `GET` | `/operations/workforce/payslips/:pk/` | `requireAuth` (`STAFF` or `ADMIN`) | PDF stream |
| `GET` / `POST` | `/operations/inventory/` | `requireAuth` (`inventory.manage`) | `src/views/operations/inventory.ejs` |
| `GET` | `/finance/receipts/:pk/` | `requireAuth` (Owner customer or `payments.view`/`payments.record`) | PDF stream |
| `GET` / `POST` | `/finance/refunds/` | `requireStaff({ perm: "refunds.approve" })` | `src/views/manage/refunds.ejs` / Redirect |
| `POST` | `/finance/bookings/:pk/refund-request/` | `requireStaff({ perm: "payments.record" })` | Redirect |

## 7. Layouts, Partials & Error Templates

- **Layouts**: `src/views/layouts/top.ejs`, `src/views/layouts/bottom.ejs`
- **Errors**: `src/views/errors/403.ejs`, `src/views/errors/404.ejs`, `src/views/errors/500.ejs`, `src/views/errors/message.ejs`
- **Partials**: `src/views/partials/bill.ejs`, `formFields.ejs`, `messages.ejs`, `paymentsTable.ejs`, `roomCard.ejs`, `searchForm.ejs`, `src/views/operations/_guest.ejs`, `src/views/operations/_reservations.ejs`
