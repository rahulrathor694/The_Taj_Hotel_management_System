# RBAC & Permission Matrix

Role-Based Access Control (RBAC) is defined in `src/config/permissions.js`, enforced in `src/middleware/auth.js` and `src/services/authorizationService.js`, and persisted across `roles`, `permissions`, `departments`, `user_roles`, `role_permissions`, `user_permission_overrides`, and `permission_audit`.

## 1. User Roles (`src/config/constants.js`)

| Role | Home Route | Access Model |
| :--- | :--- | :--- |
| `ADMIN` | `/panel/` | Full system access; `can(user, code)` and `canDelegate(actor, code, scope)` always return `true` when `is_active` is truthy. |
| `STAFF` | `/staff/` | Scoped access derived from `user_roles` -> `role_permissions`, legacy `staff.permissions` fallback, and `user_permission_overrides`. |
| `CUSTOMER` | `/account/` | Self-service portal access (`/account/*`, `/api/bookings/*`, and customer-facing `/operations/restaurant/`, `/operations/banquet/`). |

## 2. Departments (`src/config/constants.js` & `src/scripts/upgradeDb.js`)

`RECEPTION`, `HOUSEKEEPING`, `MAINTENANCE`, `ACCOUNTS`, `RESTAURANT`, `INVENTORY`, `MANAGEMENT`

## 3. Permission Groups & Codes (`src/config/permissions.js`)

| Group | Actions | Full Permission Codes |
| :--- | :--- | :--- |
| `rooms` | `view`, `create`, `update`, `delete` | `rooms.view`, `rooms.create`, `rooms.update`, `rooms.delete` |
| `bookings` | `view`, `create`, `update`, `cancel`, `confirm` | `bookings.view`, `bookings.create`, `bookings.update`, `bookings.cancel`, `bookings.confirm` |
| `guests` | `view`, `checkin`, `checkout` | `guests.view`, `guests.checkin`, `guests.checkout` |
| `payments` | `view`, `record`, `verify` | `payments.view`, `payments.record`, `payments.verify` |
| `refunds` | `approve` | `refunds.approve` |
| `housekeeping` | `view`, `assign`, `update`, `inspect` | `housekeeping.view`, `housekeeping.assign`, `housekeeping.update`, `housekeeping.inspect` |
| `maintenance` | `view`, `assign`, `update`, `approve` | `maintenance.view`, `maintenance.assign`, `maintenance.update`, `maintenance.approve` |
| `staff` | `view`, `create`, `update`, `assign_permissions`, `salary` | `staff.view`, `staff.create`, `staff.update`, `staff.assign_permissions`, `staff.salary` |
| `reports` | `view`, `export` | `reports.view`, `reports.export` |
| `inventory` | `manage` | `inventory.manage` |
| `restaurant` | `manage` | `restaurant.manage` |
| `banquet` | `manage` | `banquet.manage` |
| `hr` | `manage` | `hr.manage` |
| `settings` | `manage` | `settings.manage` |
| `audit_logs` | `view` | `audit_logs.view` |
| `content` | `manage` | `content.manage` |
| `expenses` | `manage` | `expenses.manage` |
| `support` | `manage` | `support.manage` |

## 4. Legacy Permission Mapping (`LEGACY` in `src/config/permissions.js`)

For backward compatibility with installations storing legacy codes in `staff.permissions`:

| Legacy Code | Mapped Granular Codes |
| :--- | :--- |
| `view_bookings` | `bookings.view`, `guests.view` |
| `checkin_checkout` | `bookings.confirm`, `guests.checkin`, `guests.checkout` |
| `update_room_status` | `rooms.view`, `rooms.update` |
| `housekeeping` | `housekeeping.view`, `housekeeping.update` |
| `maintenance` | `maintenance.view`, `maintenance.update` |
| `complaints` | `support.manage` |
| `service_requests` | `restaurant.manage` |
| `manage_payments` | `payments.view`, `payments.record`, `payments.verify` |
| `view_reports` | `reports.view`, `reports.export` |

## 5. Seeded Role Templates (`templates` in `src/config/permissions.js`)

| Role Template | Default Scope (`upgradeDb.js`) | Granted Permission Codes |
| :--- | :--- | :--- |
| `HOTEL_MANAGER` | `hotel` | All `CODES` except `staff.assign_permissions`, `staff.salary`, `settings.manage`, `audit_logs.view` |
| `FRONT_OFFICE_MANAGER` | `hotel` | `rooms.view`, `rooms.update`, `bookings.view`, `bookings.create`, `bookings.update`, `bookings.cancel`, `bookings.confirm`, `guests.view`, `guests.checkin`, `guests.checkout`, `support.manage` |
| `RECEPTIONIST` | `hotel` | `rooms.view`, `bookings.view`, `bookings.create`, `bookings.confirm`, `guests.view`, `guests.checkin`, `guests.checkout`, `payments.record` |
| `RESERVATION_STAFF` | `hotel` | `rooms.view`, `bookings.view`, `bookings.create`, `bookings.update`, `bookings.confirm`, `bookings.cancel` |
| `HOUSEKEEPING_MANAGER` | `department` | `housekeeping.view`, `housekeeping.assign`, `housekeeping.update`, `housekeeping.inspect` |
| `HOUSEKEEPING_STAFF` | `assigned` | `housekeeping.view`, `housekeeping.update` |
| `MAINTENANCE_MANAGER` | `department` | `maintenance.view`, `maintenance.assign`, `maintenance.update`, `maintenance.approve` |
| `MAINTENANCE_STAFF` | `assigned` | `maintenance.view`, `maintenance.update` |
| `ACCOUNTS_MANAGER` | `hotel` | `payments.view`, `payments.record`, `payments.verify`, `refunds.approve`, `reports.view`, `reports.export`, `expenses.manage` |
| `ACCOUNTS_STAFF` | `hotel` | `payments.view`, `payments.record`, `reports.view` |
| `RESTAURANT_MANAGER` | `hotel` | `restaurant.manage` |
| `RESTAURANT_STAFF` | `hotel` | `restaurant.manage` |
| `INVENTORY_MANAGER` | `assigned` | `inventory.manage` |

## 6. Enforcement Layers

1. **Session & Identity (`loadUser` in `src/middleware/auth.js`)**: Verifies `req.session.userId`, `is_active = 1`, and `req.session.authHash === user.password`. Calls `loadGrants(user)` to attach effective grants.
2. **Route-Level Middleware (`src/middleware/auth.js`)**:
   - `requireAuth`: Redirects unauthenticated users to `/login/?next=...`.
   - `requireCustomer` / `requireAdmin`: Enforces `user.role === "CUSTOMER"` or `"ADMIN"`.
   - `requireStaff({ perm, anyPerm })`: Allows `"STAFF"` or `"ADMIN"`, checking `hasPerm` (which resolves `LEGACY` aliases via `can()`).
3. **Service-Level Scoped Checks (`src/services/authorizationService.js`)**:
   - `can(user, code, resource)` / `assertCan(user, code, resource)`: Evaluates `scope`:
     - `hotel`: Always allowed for that code.
     - `department`: Allowed when `resource.department === user.staffProfile?.department`.
     - `assigned`: Allowed when `String(resource.assigned_to_id) === String(user.id)`.
   - `user_permission_overrides`: Explicit `allowed = 0` denies the permission even if granted by a role.
   - `canDelegate(actor, code, scope)`: Staff can only delegate permissions marked `delegable = 1` within their own scope (cannot delegate `hotel` scope from a `department` grant), and `accessController.js` blocks self-modification or cross-department overrides for non-ADMIN actors.
