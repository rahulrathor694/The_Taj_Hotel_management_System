# PMS operations changes — 2 December 2026

The existing Express/EJS, PostgreSQL/MySQL and cash-only billing infrastructure is retained. Customer restaurant and banquet views remain available. Staff use full-width operational tables with native, on-demand details drawers.

## Implemented workflows

- Restaurant: orders, kitchen queue, table reservations, configured tables, menu availability and room service. New-order, reservation, table and menu forms open in drawers.
- Kitchen transitions: `REQUESTED → ACCEPTED → PREPARING → READY → DELIVERED → COMPLETED`. `DELIVERED` retains its historical database meaning and displays as Served in the manager queue. The old direct `REQUESTED → PREPARING` service transition remains compatible. Room charges post once at delivery; table orders retain their cash-bill workflow.
- Events: actual reservations, chronological calendar, pending enquiries, hall configuration, printable hall quotations and existing event cash folios. Hall overlap and capacity validation remain server enforced.
- Shifts: full-width schedule with daily/weekly date filtering, department filter, chronological calendar, attendance, leave and protected payroll. Assign Shift and Request Leave open drawers. Managers can modify shifts; overlaps, employee scope and approved leave are validated transactionally.
- Tasks: separate assigned-only My Tasks presentation and management presentation; employee/date filters, department metrics and task drawers. Completion notes survive inspection, and reassignment is audited.
- Services: configured catalog, checked-in-booking creation, idempotent retries, department/employee assignment, due dates, priorities, internal notes and history. A delivered service contributes its original price/tax snapshot to the existing guest folio. Completed service records cannot be reopened into duplicate billable work.
- Complaints/support: full-width filtered lists, separate tabs, conversation drawers, internal notes, assignment, escalation, resolution and authorized reopening. Guest responses and internal histories remain separate.

## Additive database upgrade

`src/scripts/pmsSupportSchema.js` is called by the existing `npm run db:upgrade` path. It creates:

| Table | Parent |
| --- | --- |
| `service_request_details` / `service_request_history` | `service_orders` |
| `complaint_details` / `complaint_history` | `complaints` |
| `support_ticket_details` / `support_ticket_history` | `support_tickets` |

Metadata stores assignment, department, priority, due date, escalation/resolution dates and internal notes. Service metadata has a unique request key. History rows record actor, action, before/after status, notes and time. Explicit foreign keys protect the parent and actor references. The upgrade adds these tables to the existing PostgreSQL RLS-enable list and never drops, resets or rewrites historical bookings or finances. It is repeatable. These changes were verified against isolated embedded PostgreSQL, not a remote hotel database.

## Permission changes

`services.view`, `services.update` and `services.manage` separate reading, progressing an authorized assignment and management. Existing legacy `service_requests` / `restaurant.manage` access remains compatible. New `GUEST_SERVICES_STAFF` uses assigned scope; `GUEST_SERVICES_MANAGER` uses department scope. Existing saved role grants are never automatically expanded: an administrator must deliberately assign new permissions to an existing role/account. Department and assigned-user scope is checked again by the server on each mutation.

## Verification and limits

The dedicated `tests/operations_regression.test.js` suite verifies shift modification/conflicts/leave, task completion-note preservation, service idempotency, folio charging, view-only and other-employee denial, booking validity, and complaint escalation/resolution/reopening. The full existing integration suite was also run with these changes: The existing 25 integration tests passed; all 7 operational regressions passed separately, including authenticated HTML rendering with non-empty service/complaint records.

Current operational lists retain a 100-row cap for restaurant/events/shifts and a 250-row filtered display cap for support/services. Metrics use the full authorized dataset. Event and shift calendars are chronological schedules; a drag-and-drop monthly calendar and an independent quotation-version editor are not implemented. Restaurant served revenue represents fulfilled orders, not verified cash collections; cash reconciliation remains in finance. A quotation is a hall rental estimate; event folios support agreed additional charges. There is no fabricated employee assignment for historical records; unassigned requests explicitly display Unassigned.
