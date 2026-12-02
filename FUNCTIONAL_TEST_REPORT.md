# THE TAJ Hotel Management System — Functional & Website Management Test Report

**Test Date:** 2026-12-02  
**Automated Test Suite:** `npm test` — **67 / 67 passed** across 15 suites (0 failed, 0 skipped).

## 1. Website Management & Dynamic CMS (`/panel/website/`)

- **Sidebar & RBAC**: **Website Management** (globe icon) appears immediately above **Settings** for `ADMIN` only; non-admin roles (e.g. `HOTEL_MANAGER`) do not see the link and receive HTTP `403` on direct navigation to `/panel/website/`.
- **15 Internal Tabs**: `General Information`, `Contact & Support`, `Homepage`, `About Us`, `Rooms & Suites`, `Dining`, `Banquets & Events`, `Amenities`, `Gallery & Media`, `Header & Footer`, `FAQs`, `Policies & Legal`, `SEO & Metadata`, `Announcements`, and `Revision History`.
- **Database Schema (`src/scripts/cmsSchema.js`)**: `cms_blocks`, `cms_revisions`, `cms_media`, `cms_announcements`, `cms_faqs`, plus additive draft/publish columns on `content_pages`.
- **Security**: CSRF protection, `requireAdmin` enforcement, URL scheme validation (blocking `javascript:`, `vbscript:`, `data:`, `file:`), rich-text HTML sanitization, magic-byte image upload validation, and in-use media deletion protection.
- **SEO Endpoints**: `GET /robots.txt` (`200 OK`, disallows `/panel/`, `/staff/`, `/account/`, `/login/`, `/register/`, `/api/`) and `GET /sitemap.xml` (`200 OK`, XML `<urlset>` of published public routes).

## 2. All 9 Role Demo Accounts Verified (`Taj@Demo2026`)

| No. | Role | Email | Status |
|---|---|---|---|
| 01 | Customer | `guest@thetaj.example` | Active (`CUSTOMER`), password verified |
| 02 | Admin | `admin@thetaj.example` | Active (`ADMIN`), logged in via Playwright |
| 03 | Hotel Manager | `manager@thetaj.example` | Active (`STAFF` / `HOTEL_MANAGER`), logged in via Playwright |
| 04 | Department Manager | `deptmanager@thetaj.example` | Active (`STAFF` / `DEPARTMENT_MANAGER`), logged in via Playwright |
| 05 | Receptionist | `reception@thetaj.example` | Active (`STAFF` / `RECEPTIONIST`), password verified |
| 06 | Housekeeping | `housekeeping@thetaj.example` | Active (`STAFF` / `HOUSEKEEPING_STAFF`), password verified |
| 07 | Maintenance | `maintenance@thetaj.example` | Active (`STAFF` / `MAINTENANCE_STAFF`), password verified |
| 08 | Accounts | `accounts@thetaj.example` | Active (`STAFF` / `ACCOUNTS_STAFF`), password verified |
| 09 | Restaurant Staff | `restaurant@thetaj.example` | Active (`STAFF` / `RESTAURANT_STAFF`), logged in via Playwright |

## 3. Cash-Only Policy & Operational Integrity
- Cash / Pay at Hotel remains the sole payment method across public, customer, staff, and CMS policy workflows.
- Room pricing/inventory, menu items/stock, and banquet hall capacity/pricing remain connected to their respective operational modules.
