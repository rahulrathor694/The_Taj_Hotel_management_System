# THE TAJ – Hotel Booking & Management System

Final-year B.Tech IT project built with **Node.js**, **Express**, **EJS**, **Supabase (PostgreSQL)** / **MySQL**, and **Vercel**. THE TAJ is a **fictional** hotel; the project is not affiliated with Taj Hotels or any other brand.

## 1. Requirements
- **Node.js** 18+ (`npm`)
- **Supabase (PostgreSQL)** (recommended for Vercel) or local **MySQL 8.0+**

## 2. Project Structure
```text
├── api/
│   └── index.js                # Vercel Serverless Express entry point
├── vercel.json                 # Vercel routing config
├── package.json
├── .env.example
├── database/
│   ├── create_database.sql     # Local MySQL root setup
│   ├── schema.sql              # MySQL schema
│   └── schema_postgres.sql     # Supabase PostgreSQL schema
├── public/
│   ├── css/                    # Theme & luxury portal UI stylesheet
│   ├── js/                     # Client-side scripts (chatbot, sidebar, filters)
│   ├── img/                    # Branding & gallery assets
│   └── uploads/                # Local image uploads (Supabase Storage on Vercel)
├── src/
│   ├── app.js                  # Express app, Pg/MySQL session store, CSRF, routes
│   ├── server.js               # Local HTTP server entry point (localhost:8000)
│   ├── config/                 # Env, dual Postgres/MySQL pool, Supabase client, constants
│   ├── middleware/             # Auth/RBAC, CSRF, locals, Multer/Supabase uploads, errors
│   ├── services/               # Business rules, bookings, billing, reports, PDF, Higgsfield
│   ├── controllers/            # Public, Auth, Customer, Staff, Admin & API handlers
│   ├── routes/                 # Modular Express routers
│   ├── utils/                  # Password hashing/tokens, validators, form helpers
│   ├── scripts/                # initDb.js & seedDemo.js
│   └── views/                  # EJS templates (layouts, partials, luxury portals)
└── tests/                      # Built-in node:test unit tests
```

## 3. Supabase + Vercel Deployment
1. In **Vercel**, import this GitHub repository (root directory `.`).
2. Add these **Environment Variables** in Vercel (and in local `.env`):
   - `DB_ENGINE=postgres`
   - `DATABASE_URL=<your Supabase Postgres pooler connection string>`
   - `SUPABASE_URL=<your Supabase project URL>`
   - `SUPABASE_PUBLISHABLE_KEY=<your Supabase publishable key>`
   - `SUPABASE_SECRET_KEY=<your Supabase secret key>`
   - `SUPABASE_STORAGE_BUCKET=taj-media`
   - `SECRET_KEY=<random 50+ char string>`
   - `SECURE_COOKIES=True`
   - Optional: `HF_CREDENTIALS=<key-id>:<key-secret>` for Higgsfield Seedance profile motion. Keep the real value in ignored `.env.local`; never commit it.
3. Run `database/schema_postgres.sql` in **Supabase → SQL Editor** (or run `npm.cmd run db:init` locally with `DATABASE_URL` set), then run `npm.cmd run db:seed` with `DEBUG=True`.

### Higgsfield Seedance verification
Set a rotated `HF_CREDENTIALS` value in `.env.local`, then run `npm.cmd run higgsfield:seedance-demo`. The script waits for Seedance 2.5 to finish and prints a video URL only when the response status is `completed`.

## 4. Local Run & Testing
```powershell
npm.cmd install
npm.cmd test
npm.cmd run dev
```
Open <http://localhost:8000/>.

## 5. Demo Logins
Password for all demo accounts: `Taj@Demo2026` (`DEBUG=True` required for seeding).

| Role | Email |
|---|---|
| Admin | `admin@thetaj.example` |
| Reception | `reception@thetaj.example` |
| Housekeeping | `housekeeping@thetaj.example` |
| Maintenance | `maintenance@thetaj.example` |
| Accounts | `accounts@thetaj.example` |
| Customer | `guest@thetaj.example` |
