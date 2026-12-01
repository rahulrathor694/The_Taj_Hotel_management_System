# Project documentation – THE TAJ

## Abstract
A web-based hotel booking and management system with a public website and separate customer, staff and administrator panels, built with Django and MySQL.

## Objectives
- Let guests search availability and book online without double booking.
- Give front-desk, housekeeping and maintenance staff only the actions they are authorised for.
- Give administrators live control of rooms, money, stock and content, with reports.

## Technology
Python, Django, Django REST Framework, MySQL, HTML/CSS/JavaScript, Bootstrap 5, Chart.js, Pillow, Pandas, OpenPyXL, ReportLab.

## Architecture
Browser → URL routing → views (one module per role) → services (business rules) → Django ORM → MySQL.

| Layer | Files |
|---|---|
| Pure rules (no Django) | `hotel/services/rules.py` |
| Transactions | `hotel/services/booking.py`, `billing.py` |
| Reporting | `hotel/services/reports.py`, `pdf.py` |
| Access control | `hotel/permissions.py` |
| Presentation | `hotel/views/`, `templates/`, `hotel/api.py` |

## Booking workflow
`PENDING → CONFIRMED → CHECKED_IN → CHECKED_OUT`; `PENDING` or `CONFIRMED → CANCELLED`.

- Two stays overlap when `a.check_in < b.check_out` and `b.check_in < a.check_out`, so same-day turnover is allowed.
- Booking creation locks the room row (`SELECT … FOR UPDATE`) inside a transaction and re-checks availability while locked.
- Check-out requires a settled balance (an admin may override), sends the room to Cleaning, creates a housekeeping task and freezes the invoice.

## Pricing
Nights × rate, plus an optional Friday/Saturday surcharge, less offer discount. GST slab is chosen from the average per-night value after discount (threshold and rates editable in Settings; split equally into CGST and SGST). Cancellation is free outside the configured window; inside it a confirmed booking pays the configured percentage.

## Roles and permissions
Admin has all rights. Staff rights are ticked per account: view bookings, check-in/out, room availability, housekeeping, maintenance, complaints, service requests, payments, reports. Customers reach only their own records.

## Database
Main tables: users, customers, staff, room_types, rooms, room_images, amenities, room_amenities, bookings, booking_guests, booking_history, checkins, checkouts, invoices, payments, refunds, services, service_orders, reviews, complaints, support_tickets, support_messages, tasks, notifications, activity_logs, suppliers, inventory, stock_movements, expense_categories, expenses, offers, site_settings, gallery_images, faqs, login_attempts.
Roles and permissions are stored as `users.role` and `staff.permissions` (JSON), not as separate tables.

## Diagrams
![ER diagram](diagrams/er_diagram.png)
![Use case diagram](diagrams/use_case_diagram.png)
![DFD level 0](diagrams/dfd_level0.png)
![DFD level 1](diagrams/dfd_level1.png)

## Limitations
See README section 6 and the test status at the top of the README.

## Future scope
Payment gateway integration, multi-room bookings, online identity verification, SMS/WhatsApp notices, channel-manager integration, AI assistant, production deployment.
