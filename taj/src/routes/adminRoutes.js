const express = require("express");
const admin = require("../controllers/adminController");
const { requireAdmin, requireStaff } = require("../middleware/auth");

const router = express.Router();

router.get("/reports/", requireStaff({ perm: "view_reports" }), admin.reportView);

router.use(requireAdmin);

router.get("/", admin.dashboard);
router.get("/bookings/", admin.bookingList);
router.get("/bookings/new/", admin.bookingNew);
router.post("/bookings/new/", admin.bookingNew);
router.get("/bookings/:pk/", admin.bookingDetail);
router.get("/bookings/:pk/invoice/", admin.invoice);
router.post("/bookings/:pk/:action/", admin.bookingAction);

router.get("/payments/", admin.payments);
router.get("/customers/", admin.customers);
router.get("/customers/:pk/", admin.customerDetail);
router.post("/customers/:pk/", admin.customerDetail);

router.get("/staff/", admin.staffList);
router.get("/staff/add/", admin.staffEdit);
router.post("/staff/add/", admin.staffEdit);
router.get("/staff/:pk/", admin.staffEdit);
router.post("/staff/:pk/", admin.staffEdit);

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
