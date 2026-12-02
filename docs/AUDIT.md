# Repository audit — 2 December 2026

## Architecture inspected

The application is an Express 4 server with EJS server-rendered pages, session cookies, CSRF middleware, dual PostgreSQL/MySQL query support, local uploads/Supabase Storage, Nodemailer, PDFKit and ExcelJS. Entry points are `src/server.js` and `api/index.js`. PostgreSQL and MySQL base schemas are separate. Authentication is centralized in `src/middleware/auth.js`; roles originally consisted of ADMIN, STAFF and CUSTOMER with JSON staff permission arrays.

The source inventory was recursively enumerated, including routes, controllers, services, middleware, configuration, schemas, templates, browser code, deployment configuration and tests. Existing local room/gallery photographs were preserved. This audit is source review plus the explicitly recorded automated scenarios; it does not claim every browser interaction, every deployment platform, or every external integration has been independently verified.

## Baseline findings

| Finding | Impact | Change/verification direction |
|---|---|---|
| Billing/report services used unexported `toPaise`/`fromPaise` helpers | Runtime failures were absent from the original unit suite | Helpers exported; database-backed statement/collection/refund/checkout tests added |
| Failed database connections silently returned empty arrays/null and could run transaction callbacks without a connection | False success, misleading availability/statistics and broken transactional guarantees | Explicit read-only preview; failures throw instead of pretending successful queries |
| Vercel always selected memory-only session storage | Login state would not reliably persist across instances | Persistent database sessions used for configured deployments |
| Customer UI accepted UPI/card references and could submit payments | Violated required Pay at Hotel-only model | Customer payment submission disabled; service restricts collection to authorized staff and CASH |
| Cash submissions lacked a retry identity | Repeated submissions could duplicate a collection | Booking-locked idempotency keys and over-collection checks |
| Refunds could consume all collected money regardless of current guest credit | Unjustified refunds | Refund ceiling derived from actual eligible credit |
| Staff JSON permissions gave broad department/task access | Other workers' task records could be changed | Database roles/permissions/overrides and assigned-task checks |
| Completing housekeeping immediately released the room | Cleaning completion could bypass inspection | Separate completion and inspection with task/room transaction |
| Original suite had 23 unit tests and no actual database/request coverage | Critical runtime/authorization bugs escaped verification | Isolated PostgreSQL-backed integration suite |
| Old testing guide referenced Python/Django files absent from this repository | Instructions could not be executed | Replaced with current Node.js commands and practical release checks |

## Findings requiring release review

The implementation is being expanded in parallel. Treat the status document as a tracked scope record, not a production certification. In particular:

- Validate every permission with resource/department context; a navigation check or permission string alone does not establish record-level authorization.
- Prevent generic room/task CRUD from bypassing occupancy, cleaning or inspection workflow rules.
- Inspect all operational status queries when adding DIRTY, INSPECTION and INSPECTED; queue and unavailable-room totals must include the right states.
- Retain historical UPI/card financial records while disallowing new non-cash transactions.
- Review schema constraints and indexes on a real database. PGlite cannot establish multi-connection locking behavior or MySQL compatibility.
- SQL authentication and Supabase browser authentication are different models. Direct Data API access to hotel tables must remain denied; enabling RLS without verified policies is not authorization for frontend access.
- Verify official hotel contact details, tax configuration, policies, photo provenance and consent for published guest names before real use. Fictional/demo reviews must never appear as verified customer feedback.
- A claim of payroll compliance, tested disaster recovery, WCAG conformance, security certification or a guaranteed 10/10 evaluation would require evidence beyond this change set.

## Local environment observations

At the initial inspection, no usable `DATABASE_URL` or SMTP host was configured. Docker was installed but its daemon was unavailable. Test execution therefore uses isolated embedded PostgreSQL and does not prove external database, SMTP, Supabase Storage or deployed Vercel behavior.
