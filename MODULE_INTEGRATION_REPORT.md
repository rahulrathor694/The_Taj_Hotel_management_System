# THE TAJ Hotel Management System — Module Integration Report

**Verification Date:** 2026-12-02  
**Database Engine:** PostgreSQL (`PGlite` local embedded / Supabase Postgres compatible)  
**Test Coverage:** 67/67 automated unit & integration tests passing + Playwright multi-role E2E verification.

## Verified Inter-Module Workflows

1. **Reservation → Room Allocation → Check-In → Folio → Cash Settlement → Check-Out → Housekeeping**:
   - Creating a reservation validates date range, capacity, and room availability inside a database transaction (`bookingService.js`, `multiBookingService.js`), preventing overlapping bookings under concurrent requests.
   - Confirming a booking allocates physical rooms without marking the booking paid.
   - Cash collection (`payments` table) records Cash / Pay at Hotel only, prevents over-collection, and updates folio balance.
   - Check-out requires settlement and automatically creates an inspection-gated cleaning task (`tasks` table), updating room status until housekeeping inspection completes.

2. **Housekeeping & Maintenance → Room Readiness**:
   - Tasks created manually or via check-out appear in `/staff/tasks/?scope=management` and the assigned employee's `/staff/tasks/?scope=mine`.
   - 5 clickable KPI cards (`Open / To Clean`, `In Progress`, `Completed (Today)`, `Due Today`, `Overdue`) filter live task rows.
   - Completing and inspecting a task updates room operational readiness in `/staff/rooms/`.

3. **Staff Account Management → Authentication → Workforce (Shifts, Attendance, Leave, Payroll)**:
   - Authorized managers create subordinate operational staff accounts via `/panel/staff/manage/create/` (`employeeController.js`), auto-generating `EMP-XXXX`, creating `employee_invitations` single-use tokens, and logging to `activity_logs` & `permission_audit`.
   - Backend enforces strict RBAC: Managers are blocked (`403`) from creating Admin/Manager/undelegable Accounts roles or modifying themselves.
   - Active employees immediately appear in `/operations/workforce/` shift assignment and `/staff/tasks/` assignment dropdowns.
   - Deactivated employees lose login access immediately while preserving historical records.

4. **Restaurant, Room Service, Service Requests & Banquets → Folio & Billing**:
   - Restaurant & room service orders decrement inventory stock once and post delivered charges to the booking folio (`folio_charges`).
   - Service requests post charges once upon authorized completion.
   - Banquet hall reservations check time overlaps, generate quotations, and track event cash folios.

5. **Global Search (`GET /api/search/`)**:
   - Unified header search bar queries live database records across Reservations, Guests, Rooms, Employees, Tasks, Service Requests, Complaints, Invoices/Payments, Restaurant Orders, and Banquet Events.
   - Results are strictly scoped by `req.user.role` and `can(req.user, ...)` permissions (e.g., Customers only see their own bookings/orders/tickets).

## Key Files Modified in This Cycle
- Backend & Routes: [searchController.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/controllers/searchController.js), [routes/index.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/routes/index.js), [employeeController.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/controllers/employeeController.js), [operationsController.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/controllers/operationsController.js), [staffController.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/controllers/staffController.js), [guestDirectoryController.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/controllers/guestDirectoryController.js)
- Views: [top.ejs](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/views/layouts/top.ejs), [staff_management.ejs](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/views/manage/staff_management.ejs), [workforce.ejs](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/views/operations/workforce.ejs), [staff/tasks.ejs](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/views/staff/tasks.ejs), [staff/rooms.ejs](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/views/staff/rooms.ejs), [staff/guests.ejs](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/views/staff/guests.ejs), [banquet.ejs](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/src/views/operations/banquet.ejs), plus CSP inline-script cleanup across auth, manage, operations, and staff views.
- Assets: [public/css/theme.css](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/public/css/theme.css), [public/css/pms.css](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/public/css/pms.css), [public/js/app.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/public/js/app.js), [public/js/pms.js](file:///c:/Users/Bhanu%20Pratap%20Jonwar/Downloads/THE_TAJ_HOTEL_MANAGEMENT_SYSTEM/public/js/pms.js)
