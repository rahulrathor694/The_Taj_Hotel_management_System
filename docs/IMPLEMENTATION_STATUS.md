# Implementation and release status

Updated 2 December 2026. This record separates implemented code from verified operational readiness. It is not a declaration that all requested modules are complete.

## Implemented foundation under integration verification

- Central session authentication with CSRF, security headers, request-size limits, login rate limiting, session regeneration and password-based invalidation.
- Database-backed role templates, permissions, mappings, scoped overrides and permission audit structures.
- Additive PostgreSQL/MySQL upgrade path without dropping historical financial tables.
- Server-side booking ownership, availability locking, capacity checks and lifecycle checks.
- Pay at Hotel-only customer flow; authorized CASH collection with idempotency keys and eligible-credit refund limits.
- Guest folio statements, immutable invoice snapshots and existing PDF/Excel reporting.
- Checkout-triggered cleaning, assigned task authorization, completion notes and inspection-gated room release.
- Restaurant menu/order/stock/folio workflows, table reservations, banquet venue enquiries/reservations and basic attendance/shifts/leave workflows.
- Restaurant table-order cash billing with GST, printable invoice/receipt downloads and duplicate-collection protection; room service remains posted to the guest folio.
- Inventory purchasing: suppliers, purchase orders, goods receipt, department issues, damage/expiry/adjustment movements and last-purchase-cost valuation.
- Banquet folios, cash advances/manual refunds, service charges, final invoice snapshots and receipt/invoice downloads.
- Basic attendance-based payroll snapshots and own-payslip downloads with salary access checks; statutory payroll is not calculated.
- Single-use employee invitations, reporting relationships, employment status management and grouped role/override administration.
- Public/dashboard interface improvements, configurable policy content, room comparison and grouped navigation.

## Automated evidence

`npm.cmd test` runs both the original unit scenarios and new PostgreSQL-backed HTTP/service integration scenarios. The final execution result must be checked in the latest test output. A checklist entry or implemented route is not evidence that a scenario passed.

At the latest QA checkpoint on 2 December 2026, `npm.cmd test` passed **48 tests across 12 suites** in approximately 10 seconds. This included actual HTTP PDF downloads for event receipts/invoices and payslips. Database tests used isolated PGlite, not external PostgreSQL/MySQL or a deployed environment.

## Remaining scope and external release gates

The full requested enterprise property management system includes functionality beyond the current foundational change set. Review the final repository before treating any of these as complete:

- Full multi-room booking, adult/child/extra-bed pricing, seasonal date-specific rates, no-show/expiry automation and room reassignment policies.
- Authorized-manager employee onboarding, comprehensive delegation, weekly-offs, paid-leave payroll rules and performance records.
- Configurable banquet catering packages, decoration catalogs, event staff allocation and legally reviewed event cancellation/financial policies.
- Preventive-maintenance schedules and depreciation/accounting-grade inventory valuation (operational purchasing, receiving and department allocation are implemented).
- Loyalty/membership earning/redemption.
- Durable email outbox dispatch, retries, delivery observability, scheduled check-in reminders and operational alert delivery.
- Formal cash reconciliation, credit-note workflows, fiscal/legal invoice review and configurable verified tax behavior.
- Real backup scheduling, encrypted storage, restore permissions and a rehearsed recovery procedure.
- Complete real-browser interaction coverage, WCAG 2.2 AA audit, production load tests, cross-instance session behavior and multi-connection concurrency tests.
- Production PostgreSQL/MySQL, SMTP, persistent media storage and a deployed HTTPS environment with real secrets and verified business information.

Existing functioning capabilities should be preserved and extended. Unsupported features must be described honestly rather than represented by decorative navigation, fake statistics, placeholder transactions or fabricated reviews.
