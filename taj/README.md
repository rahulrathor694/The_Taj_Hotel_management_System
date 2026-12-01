# THE TAJ – Hotel Booking & Management System

Final-year B.Tech IT project built with **Node.js**, **Express**, **EJS**, and **MySQL**. THE TAJ is a **fictional** hotel; the project is not affiliated with Taj Hotels or any other brand.

## 1. Requirements
- **Node.js** 18+ (includes `npm`)
- **MySQL Server** 8.0+ running on `localhost:3306`

## 2. Project Structure
```text
taj/
├── package.json
├── .env
├── database/
│   ├── create_database.sql     # Root SQL to create taj_hotel DB & taj_user
│   └── schema.sql              # Full MySQL schema (26 tables)
├── public/
│   ├── css/                    # Theme stylesheet
│   ├── js/                     # Client-side scripts (chatbot, confirms)
│   ├── img/                    # Branding & gallery assets
│   └── uploads/                # Room, gallery & review uploads
├── src/
│   ├── app.js                  # Express app, session store, CSRF, middleware, routes
│   ├── server.js               # Server entry point (localhost:8000)
│   ├── config/                 # Environment, MySQL pool, constants
│   ├── middleware/             # Auth/RBAC, CSRF, locals, Multer uploads, errors
│   ├── services/               # Business rules, bookings, billing, reports, PDF, mail
│   ├── controllers/            # Public, Auth, Customer, Staff, Admin & API handlers
│   ├── routes/                 # Modular Express routers
│   ├── utils/                  # Password hashing/tokens, validators, form helpers
│   ├── scripts/                # initDb.js & seedDemo.js
│   └── views/                  # EJS templates (layouts, partials, portals)
└── tests/
    └── rules.test.js           # Built-in node:test suite
```

## 3. Setup & Run
1. Create the MySQL database and user (run as MySQL `root`):
   ```sql
   source database/create_database.sql
   ```
   Or update `DB_USER` / `DB_PASSWORD` / `DB_NAME` in `.env` to match your MySQL credentials.
2. Install dependencies, initialize tables, and seed demo data:
   ```powershell
   cd taj
   npm.cmd install
   npm.cmd run db:init
   npm.cmd run db:seed
   ```
3. Start the server:
   ```powershell
   npm.cmd run dev
   ```
   Open <http://localhost:8000/>.

## 4. Demo Logins
Password for all demo accounts: `Taj@Demo2026` (`DEBUG=True` required for seeding).

| Role | Email |
|---|---|
| Admin | `admin@thetaj.example` |
| Reception | `reception@thetaj.example` |
| Housekeeping | `housekeeping@thetaj.example` |
| Maintenance | `maintenance@thetaj.example` |
| Accounts | `accounts@thetaj.example` |
| Customer | `guest@thetaj.example` |

## 5. Testing
```powershell
npm.cmd test
```
