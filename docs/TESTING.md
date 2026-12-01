# Testing

## Commands (project folder, after setup)
```
.venv\Scripts\python.exe scripts\static_check.py
.venv\Scripts\python.exe -m unittest discover -s tests_pure -v
.venv\Scripts\python.exe manage.py test hotel -v 2
```
The last command needs MySQL rights on `test_taj_hotel` (granted by `create_database.sql`), or `DB_ENGINE=sqlite`.

## Status at delivery
Only the first two were run (both passed). `manage.py test hotel` has **not** been run.

## Manual checklist – fill in after your own run
| # | Test | Expected | Result |
|---|---|---|---|
| 1 | Sign in as admin, staff, customer on the same `/login/` page | Own dashboard opens | |
| 2 | Customer opens `/panel/` and `/staff/` | 403 | |
| 3 | Register with mobile `12345` | Validation error | |
| 4 | Book the same room twice for overlapping dates | Second refused | |
| 5 | Change dates of a booking | Total recalculated | |
| 6 | Cancel a confirmed booking close to arrival | Fee shown | |
| 7 | Pay, verify, check in, check out | Invoice created, room Cleaning | |
| 8 | Admin: cancel a booking, press *Issue final invoice* | Invoice listed under Payments | |
| 9 | Review a completed stay, with photo | Appears on Reviews page | |
| 10 | Upload a text file renamed `.png` | Rejected | |
| 11 | Open every report, export PDF and Excel | Files open | |
| 12 | Open a support ticket and reply from staff | Status changes | |
| 13 | Stop the MySQL service and reload | Error page, no data shown (with DEBUG=False) | |
| 14 | Narrow the browser to phone width | Layout stays usable | |
