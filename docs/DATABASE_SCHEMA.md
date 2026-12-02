# Database Schema & Relationships

Core schema is defined in `database/schema_postgres.sql` and extended additively by `src/scripts/upgradeDb.js`, `src/scripts/operationsSchema.js`, and `src/scripts/multiBookingSchema.js`.

## 1. Identity, RBAC & Workforce

| Table | Source | Key Columns & Relationships |
| :--- | :--- | :--- |
| `users` | `schema_postgres.sql` | `id` (PK), `email` (UNIQUE), `password`, `full_name`, `mobile`, `role` (`ADMIN`/`STAFF`/`CUSTOMER`), `is_active`, `last_login`, `date_joined`, `avatar_url`, `animation_url`. |
| `customers` | `schema_postgres.sql` | `user_id` -> `users(id)` (UNIQUE, CASCADE), `address`, `city`, `state`, `pin_code`, `id_type`, `id_last4`. |
| `staff` | `schema_postgres.sql` | `user_id` -> `users(id)` (UNIQUE, CASCADE), `department`, `designation`, `permissions` (JSONB legacy), `salary`, `joined_on`. |
| `login_attempts` | `schema_postgres.sql` | `email`, `ip`, `created_at` (indexed for lockout checks). |
| `permissions` | `upgradeDb.js` | `code` (PK, `VARCHAR(80)`). |
| `roles` | `upgradeDb.js` | `id` (PK), `name` (UNIQUE), `description`. |
| `departments` | `upgradeDb.js` | `id` (PK), `name` (UNIQUE). |
| `user_roles` | `upgradeDb.js` | Composite PK `(user_id, role_id)` -> `users(id)`, `roles(id)`. |
| `role_permissions` | `upgradeDb.js` | Composite PK `(role_id, permission_code)` -> `roles(id)`, `permissions(code)`, `scope`, `delegable`. |
| `user_permission_overrides` | `upgradeDb.js` | Composite PK `(user_id, permission_code)` -> `users(id)`, `permissions(code)`, `scope`, `allowed`. |
| `employee_details` | `upgradeDb.js` | `user_id` (PK -> `users(id)`), `employee_code` (UNIQUE), `reporting_to_id` -> `users(id)`, `employment_status`. |
| `employee_invitations` | `upgradeDb.js` | `user_id` -> `users(id)`, `token_hash` (UNIQUE), `expires_at`, `used_at`. |
| `permission_audit` | `upgradeDb.js` | `actor_id` -> `users(id)`, `subject`, `before_value`, `after_value`, `created_at`. |
| `shifts` | `upgradeDb.js` | `user_id` -> `users(id)`, `starts_at`, `ends_at` (`CHECK(ends_at > starts_at)`), `note`. |
| `attendance` | `upgradeDb.js` | `user_id` -> `users(id)`, `work_date`, `clock_in`, `clock_out`, `UNIQUE(user_id, work_date)`. |
| `leave_requests` | `upgradeDb.js` | `user_id` -> `users(id)`, `starts_on`, `ends_on`, `reason`, `status`, `approved_by` -> `users(id)`. |
| `payroll_runs` | `operationsSchema.js` | `user_id` -> `users(id)`, `period_month`, `salary`, `scheduled_days`, `paid_days`, `net_amount`, `number` (UNIQUE), `issued_by` -> `users(id)`, `UNIQUE(user_id, period_month)`. |

## 2. Rooms, Reservations & Guest Stay

| Table | Source | Key Columns & Relationships |
| :--- | :--- | :--- |
| `amenities` | `schema_postgres.sql` | `id` (PK), `name` (UNIQUE). |
| `room_types` | `schema_postgres.sql` | `id` (PK), `name` (UNIQUE), `description`, `price`, `capacity`, `is_active`. |
| `room_amenities` | `schema_postgres.sql` | `roomtype_id` -> `room_types(id)`, `amenity_id` -> `amenities(id)`, `UNIQUE(roomtype_id, amenity_id)`. |
| `room_images` | `schema_postgres.sql` | `room_type_id` -> `room_types(id)`, `image`, `caption`, `position`. |
| `rooms` | `schema_postgres.sql` | `id` (PK), `number` (UNIQUE), `floor`, `room_type_id` -> `room_types(id)`, `status`, `is_active`. |
| `offers` | `schema_postgres.sql` | `id` (PK), `code` (UNIQUE), `title`, `percent`, `min_nights`, `valid_from`, `valid_to`, `is_active`. |
| `bookings` | `schema_postgres.sql` | `id` (PK), `reference` (UNIQUE), `customer_id` -> `users(id)`, `room_id` -> `rooms(id)`, `check_in`, `check_out` (`CHECK(check_out > check_in)`), `status`, pricing columns, `offer_id` -> `offers(id)`. |
| `booking_guests` | `schema_postgres.sql` | `booking_id` -> `bookings(id)` (CASCADE), `full_name`, `mobile`, `age`. |
| `booking_history` | `schema_postgres.sql` | `booking_id` -> `bookings(id)` (CASCADE), `actor_id` -> `users(id)`, `action`, `created_at`. |
| `checkins` / `checkouts` | `schema_postgres.sql` | `booking_id` -> `bookings(id)` (UNIQUE), `staff_id` -> `users(id)`, `at`. |
| `reservation_groups` | `multiBookingSchema.js` | `reference` (UNIQUE), `customer_id` -> `users(id)`, `idempotency_key`, `request_hash`, `check_in`, `check_out`, `guests_per_room`. |
| `group_bookings` | `multiBookingSchema.js` | Composite PK `(group_id, booking_id)` -> `reservation_groups(id)`, `bookings(id)` (UNIQUE). |

## 3. Billing, Payments, Refunds & Services

| Table | Source | Key Columns & Relationships |
| :--- | :--- | :--- |
| `invoices` | `schema_postgres.sql` | `number` (UNIQUE), `booking_id` -> `bookings(id)` (UNIQUE), `data` (JSONB), `total`, `issued_at`. |
| `payments` | `schema_postgres.sql` | `booking_id` -> `bookings(id)`, `amount`, `method`, `status`, `reference`, `verified_at`, `verified_by_id` -> `users(id)`. |
| `payment_keys` | `upgradeDb.js` | `key_value` (PK), `booking_id` -> `bookings(id)`, `payment_id` -> `payments(id)`. |
| `refunds` | `schema_postgres.sql` | `booking_id` -> `bookings(id)`, `amount`, `method`, `reference`, `reason`, `processed_by_id` -> `users(id)`. |
| `refund_requests` | `upgradeDb.js` | `booking_id` -> `bookings(id)`, `amount`, `reason`, `requested_by` -> `users(id)`, `status`, `approved_by` -> `users(id)`, `refund_id` -> `refunds(id)`. |
| `folio_charges` | `upgradeDb.js` | `booking_id` -> `bookings(id)`, `source` (UNIQUE), `label`, `amount`, `tax`, `actor_id` -> `users(id)`. |
| `services` | `schema_postgres.sql` | `id` (PK), `name` (UNIQUE), `price`, `is_active`. |
| `service_orders` | `schema_postgres.sql` | `booking_id` -> `bookings(id)`, `service_id` -> `services(id)`, `quantity`, `unit_price`, `tax_rate`, `status`, `note`. |

## 4. Restaurant, Banquets & Operations

| Table | Source | Key Columns & Relationships |
| :--- | :--- | :--- |
| `restaurant_tables` | `upgradeDb.js` | `id` (PK), `name` (UNIQUE), `capacity`, `is_active`. |
| `menu_items` | `upgradeDb.js` | `id` (PK), `category`, `name`, `price`, `is_available`, `inventory_id` -> `inventory(id)`. |
| `restaurant_orders` | `upgradeDb.js` | `customer_id` -> `users(id)`, `booking_id` -> `bookings(id)`, `table_id` -> `restaurant_tables(id)`, `status`, `total`. |
| `restaurant_order_lines` | `upgradeDb.js` | `order_id` -> `restaurant_orders(id)`, `item_id` -> `menu_items(id)`, `quantity`, `unit_price`. |
| `restaurant_bills` | `operationsSchema.js` | `order_id` (PK -> `restaurant_orders(id)`), `subtotal`, `tax_rate`, `tax`, `total`, `invoice_number` (UNIQUE), `invoice_data`. |
| `restaurant_cash_entries` | `operationsSchema.js` | `order_id` -> `restaurant_bills(order_id)`, `kind` (`COLLECT`/`REFUND`), `amount`, `entry_key` (UNIQUE), `actor_id` -> `users(id)`. |
| `banquet_halls` | `upgradeDb.js` | `id` (PK), `name` (UNIQUE), `capacity`, `price`, `is_active`. |
| `venue_reservations` | `upgradeDb.js` | `kind`, `venue_id`, `customer_id` -> `users(id)`, `starts_at`, `ends_at`, `guests`, `requirements`, `quoted_amount`, `status`. |
| `event_folios` | `operationsSchema.js` | `reservation_id` (PK -> `venue_reservations(id)`), `rental_amount`, `tax_rate`. |
| `event_charges` | `operationsSchema.js` | `reservation_id` -> `event_folios(reservation_id)`, `label`, `amount`, `tax_rate`, `actor_id` -> `users(id)`. |
| `event_cash_entries` | `operationsSchema.js` | `reservation_id` -> `event_folios(reservation_id)`, `kind` (`COLLECT`/`REFUND`), `amount`, `entry_key` (UNIQUE), `actor_id` -> `users(id)`. |
| `event_invoices` | `operationsSchema.js` | `reservation_id` -> `event_folios(reservation_id)` (UNIQUE), `number` (UNIQUE), `data`, `total`, `issued_by` -> `users(id)`. |

## 5. Housekeeping, Maintenance, Inventory, Support & System

| Table | Source | Key Columns & Relationships |
| :--- | :--- | :--- |
| `tasks` | `schema_postgres.sql` | `kind`, `title`, `details`, `room_id` -> `rooms(id)`, `assigned_to_id` -> `users(id)`, `priority`, `status`. |
| `task_details` | `upgradeDb.js` | `task_id` (PK -> `tasks(id)`), `due_at`, `checklist`, `resolution`, `inspected_by` -> `users(id)`, `inspected_at`. |
| `reviews` | `schema_postgres.sql` | `booking_id` -> `bookings(id)` (CASCADE), `kind`, `rating`, `comment`, `photo`, `response`, `is_published`, `UNIQUE(booking_id, kind)`. |
| `complaints` | `schema_postgres.sql` | `customer_id` -> `users(id)`, `booking_id` -> `bookings(id)`, `subject`, `details`, `status`, `response`. |
| `support_tickets` / `support_messages` | `schema_postgres.sql` | `support_tickets.customer_id` -> `users(id)`; `support_messages.ticket_id` -> `support_tickets(id)`, `sender_id` -> `users(id)`. |
| `suppliers` / `inventory` / `stock_movements` | `schema_postgres.sql` | `inventory.supplier_id` -> `suppliers(id)`; `stock_movements.item_id` -> `inventory(id)`. |
| `purchase_orders` / `purchase_order_lines` | `operationsSchema.js` | `purchase_orders.supplier_id` -> `suppliers(id)`, `entry_key` (UNIQUE); `purchase_order_lines` -> `purchase_orders(id)`, `inventory(id)`. |
| `goods_receipts` / `goods_receipt_lines` | `operationsSchema.js` | `goods_receipts.order_id` -> `purchase_orders(id)`; `goods_receipt_lines` -> `goods_receipts(id)`, `purchase_order_lines(id)`, `stock_movements(id)`. |
| `inventory_operations` | `operationsSchema.js` | `item_id` -> `inventory(id)`, `kind` (`ISSUE`/`DAMAGE`/`EXPIRY`/`ADJUST`), `delta`, `department`, `entry_key` (UNIQUE), `stock_movement_id` -> `stock_movements(id)`. |
| `expense_categories` / `expenses` | `schema_postgres.sql` | `expenses.category_id` -> `expense_categories(id)`, `supplier_id` -> `suppliers(id)`. |
| `notifications` / `activity_logs` / `email_outbox` | `schema_postgres.sql`, `upgradeDb.js` | `user_id` -> `users(id)`. |
| `site_settings` / `gallery_images` / `faqs` / `content_pages` | `schema_postgres.sql`, `upgradeDb.js` | Hotel configuration, gallery media, FAQs, and CMS policy pages (`slug` PK). |
| `user_sessions` | `schema_postgres.sql` | `sid` (PK), `sess` (JSON), `expire` (PostgreSQL `connect-pg-simple` session store). |
