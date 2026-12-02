const router = require("express").Router();
const { requireAuth, requireStaff } = require("../middleware/auth");
const controller = require("../controllers/financeController");
router.get("/receipts/:pk/", requireAuth, controller.receipt);
router.get("/refunds/", requireStaff({ perm: "refunds.approve" }), controller.refunds);
router.post("/refunds/", requireStaff({ perm: "refunds.approve" }), controller.refunds);
router.post("/bookings/:pk/refund-request/", requireStaff({ perm: "payments.record" }), controller.requestRefund);
module.exports = router;
