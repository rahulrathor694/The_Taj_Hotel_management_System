# THE TAJ Hotel Management System — Production Readiness Checklist

**Date:** 2026-12-02  
**Production Dependencies:** `npm audit --omit=dev` -> **0 vulnerabilities**

## 1. Architecture & Build Verification
- [x] Express + EJS + PostgreSQL/MySQL abstraction verified (`src/server.js`, `src/expressApp.js`).
- [x] Additive schema migrations (`npm run db:upgrade`) include operational, PMS support, and CMS tables (`cms_blocks`, `cms_revisions`, `cms_media`, `cms_announcements`, `cms_faqs`, `content_pages` draft/publish columns).
- [x] All 9 demo role accounts seeded for local development (`guest`, `admin`, `manager`, `deptmanager`, `reception`, `housekeeping`, `maintenance`, `accounts`, `restaurant`) in `src/scripts/seedDemo.js` (guarded by `DEBUG=true`).
- [x] `GET /robots.txt`, `GET /sitemap.xml`, favicon metadata, and `no-store` headers on private routes configured.
- [x] Cash / Pay at Hotel remains the sole payment method across all modules.
- [x] Responsive UI verified with **0 horizontal overflow** across 12 viewports (`320px`–`2560px`) and **0 console/CSP errors** in Playwright.

## 2. External Infrastructure Requirements (Before Live Deployment)
1. Provision managed PostgreSQL (`DATABASE_URL`) and run `npm run db:init && npm run db:upgrade`.
2. Configure production `SECRET_KEY`, `APP_URL` (HTTPS), `NODE_ENV=production`, and `DEBUG=false`.
3. Configure external SMTP credentials (`EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`) if real email delivery is required.
