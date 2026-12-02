# Verification

This repository is a Node.js/Express/EJS application. Older Django/Python test instructions do not apply.

## Automated tests

```powershell
npm.cmd ci
npm.cmd test
```

The suite includes pure rules/formatting/PDF tests and `tests/integration.test.js`. Integration tests create a new in-memory PostgreSQL engine with PGlite, apply the real PostgreSQL schema plus additive upgrade, and insert isolated test users. They do **not** read or mutate hotel production data. Tests set their own environment before importing application modules.

The integration scenarios cover:

- Real public-page rendering and CSRF rejection.
- Guest exclusion from employee/admin routes.
- Customer ownership for booking pages, invoices, cancellation APIs and services.
- Reservation overlap, adjacent stays, competing requests, capacity and unavailable rooms.
- Confirmation without payment; cash-only authorization; collection retry deduplication and over-collection prevention.
- Eligible refund limits.
- Settlement before checkout, cleaning task creation, completion notes and manager inspection before room release.
- Assigned task boundaries and dynamic permission denial.
- Table/hall reservation conflicts and guest ownership.
- Server-side menu prices, stock consumption, rollback on shortage and room folio posting.
- Attendance, conflicting shifts and leave approval authorization.
- Password/session invalidation and inactive employee access.
- Single-use invitation expiry/replay, rejection of privileged self-registration and manager escalation attempts.
- Decoded-image validation and multipart CSRF rejection.
- Event cash retry protection, over-collection/refund caps, final invoice snapshots and downloadable receipts/invoices.
- Salary snapshot, payroll uniqueness and own-payslip/other-employee access boundaries.

PGlite executes real PostgreSQL SQL and transactions but serializes work within one embedded process. A passing competing-request test is useful regression coverage, **not** proof of multi-connection or distributed concurrency behavior. Before release, repeat reservation, cash collection, stock and venue races against an actual PostgreSQL/MySQL server using separate connections.

## Deployment verification still required

Run the following with production-like configuration and a restored, anonymized database copy:

1. Apply the additive upgrade twice; inspect row counts and financial totals before/after.
2. Exercise each configured staff role, including department and assigned-record boundaries.
3. Test invitation expiry/replay, verification, password reset and session revocation on every running application instance.
4. Verify real SMTP delivery, failure/retry behavior and sensitive token redaction from logs.
5. Complete a reservation, check-in, service order, cash receipt, cancellation/refund and checkout; independently reconcile invoices and cash reports.
6. Check 360px, 768px and desktop layouts in an actual browser, keyboard-only navigation, focus management, accessible names and contrast. Automated template compilation alone does not establish WCAG conformance.
7. Upload valid and invalid images; verify type checks, size limits, CSRF protection and persistence after a restart/deployment.
8. Verify exports open correctly and spreadsheet formula neutralization remains intact.
9. Stop the database and mail server; confirm honest readiness/error responses and no successful writes.
10. Perform an encrypted backup and an actual restore, then reconcile records. A backup button or SQL dump file alone is not a tested recovery capability.

Do not use demo accounts or their published password in a real deployment. The system's fictional sample hotel information is not verified official business information.
