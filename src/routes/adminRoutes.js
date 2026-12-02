const express = require("express");
const admin = require("../controllers/adminController");
const employee = require("../controllers/employeeController");
const website = require("../controllers/websiteController");
const { requireAdmin, requireStaff } = require("../middleware/auth");

const router = express.Router();

router.get("/reports/", requireStaff({ perm: "view_reports" }), admin.reportView);
router.get("/access/", requireStaff({ perm: "staff.assign_permissions" }), require("../controllers/accessController").manage);
router.post("/access/", requireStaff({ perm: "staff.assign_permissions" }), require("../controllers/accessController").manage);
router.get("/staff/", requireStaff({ perm: "staff.view" }), admin.staffList);
router.get("/staff/manage/", requireStaff({ perm: "staff.view" }), employee.manageList);
router.post("/staff/manage/create/", requireStaff({ perm: "staff.create" }), employee.manageCreate);
router.get("/staff/add/", requireStaff({ perm: "staff.create" }), employee.edit);
router.post("/staff/add/", requireStaff({ perm: "staff.create" }), employee.edit);
router.post("/staff/:pk/toggle-status/", requireStaff({ perm: "staff.update" }), employee.toggleStatus);
router.post("/staff/:pk/send-reset/", requireStaff({ perm: "staff.update" }), employee.sendReset);
router.get("/staff/:pk/", requireStaff({ perm: "staff.update" }), employee.edit);
router.post("/staff/:pk/", requireStaff({ perm: "staff.update" }), employee.edit);

router.use(requireAdmin);
router.get("/website/", website.dashboard);
router.post("/website/save/", website.saveSection);
router.post("/website/media/", website.mediaUploadMiddleware, website.manageMedia);
router.post("/website/media/upload/", website.mediaUploadMiddleware, (req, res, next) => { req.body = req.body || {}; req.body.action = req.body.action || "upload"; return website.manageMedia(req, res, next); });
router.post("/website/media/update/", (req, res, next) => { req.body = req.body || {}; req.body.action = req.body.action || "update"; return website.manageMedia(req, res, next); });
router.post("/website/media/delete/", (req, res, next) => { req.body = req.body || {}; req.body.action = req.body.action || "delete"; return website.manageMedia(req, res, next); });
router.post("/website/faqs/", website.manageFaqs);
router.post("/website/faqs/save/", (req, res, next) => { req.body = req.body || {}; req.body.action = req.body.action || (req.body.id ? "update" : "create"); return website.manageFaqs(req, res, next); });
router.post("/website/faqs/delete/", (req, res, next) => { req.body = req.body || {}; req.body.action = "delete"; return website.manageFaqs(req, res, next); });
router.post("/website/policies/", website.managePolicies);
router.post("/website/announcements/", website.manageAnnouncements);
router.post("/website/announcements/save/", (req, res, next) => { req.body = req.body || {}; req.body.action = req.body.action || (req.body.id ? "update" : "create"); return website.manageAnnouncements(req, res, next); });
router.post("/website/announcements/delete/", (req, res, next) => { req.body = req.body || {}; req.body.action = "delete"; return website.manageAnnouncements(req, res, next); });
router.post("/website/restore/:revId/", website.restoreRevision);
router.post("/website/revisions/restore/", (req, res, next) => { req.params.revId = req.body?.revId || req.body?.revision_id || req.body?.id; return website.restoreRevision(req, res, next); });
router.get("/content/", require("../controllers/contentController").edit);
router.post("/content/", require("../controllers/contentController").edit);

router.get("/", admin.dashboard);
router.get("/bookings/", admin.bookingList);
router.get("/bookings/new/", admin.bookingNew);
router.post("/bookings/new/", admin.bookingNew);
router.get("/bookings/:pk/", admin.bookingDetail);
router.get("/bookings/:pk/invoice/", admin.invoice);
router.post("/bookings/:pk/:action/", admin.bookingAction);

router.get("/payments/", admin.payments);
router.get("/customers/", require('../controllers/guestDirectoryController').directory);
router.get("/customers/:pk/", admin.customerDetail);
router.post("/customers/:pk/", admin.customerDetail);


router.get("/feedback/", admin.feedback);
router.post("/feedback/", admin.feedback);
router.get("/settings/", admin.settingsView);
router.post("/settings/", admin.settingsView);
router.get("/activity/", admin.activity);

router.get("/data/:slug/", admin.crudList);
router.get("/data/:slug/add/", admin.crudEdit);
router.post("/data/:slug/add/", admin.crudUploadMiddleware, admin.crudEdit);
router.get("/data/:slug/:pk/", admin.crudEdit);
router.post("/data/:slug/:pk/", admin.crudUploadMiddleware, admin.crudEdit);
router.post("/data/:slug/:pk/delete/", admin.crudDelete);

module.exports = router;
