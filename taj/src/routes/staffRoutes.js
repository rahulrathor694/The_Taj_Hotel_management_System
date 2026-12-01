const express = require("express");
const staff = require("../controllers/staffController");
const { requireStaff } = require("../middleware/auth");

const router = express.Router();

router.get("/", requireStaff(), staff.dashboard);

router.get("/bookings/", requireStaff({ anyPerm: ["view_bookings", "checkin_checkout", "manage_payments"] }), staff.bookingList);
router.get("/bookings/:pk/", requireStaff({ anyPerm: ["view_bookings", "checkin_checkout", "manage_payments"] }), staff.bookingDetail);
router.post("/bookings/:pk/:action/", requireStaff(), staff.bookingAction);

router.get("/payments/", requireStaff({ perm: "manage_payments" }), staff.payments);
router.post("/payments/:pk/:result/", requireStaff({ perm: "manage_payments" }), staff.paymentVerify);

router.get("/rooms/", requireStaff({ anyPerm: ["update_room_status", "housekeeping", "maintenance"] }), staff.rooms);
router.post("/rooms/", requireStaff({ anyPerm: ["update_room_status", "housekeeping", "maintenance"] }), staff.rooms);

router.get("/tasks/", requireStaff(), staff.tasks);
router.post("/tasks/", requireStaff(), staff.tasks);
router.get("/tasks/new/", requireStaff({ anyPerm: ["maintenance", "housekeeping", "checkin_checkout"] }), staff.taskNew);
router.post("/tasks/new/", requireStaff({ anyPerm: ["maintenance", "housekeeping", "checkin_checkout"] }), staff.taskNew);

router.get("/complaints/", requireStaff({ perm: "complaints" }), staff.complaints);
router.post("/complaints/", requireStaff({ perm: "complaints" }), staff.complaints);
router.get("/tickets/:pk/", requireStaff({ perm: "complaints" }), staff.ticket);
router.post("/tickets/:pk/", requireStaff({ perm: "complaints" }), staff.ticket);

router.get("/services/", requireStaff({ perm: "service_requests" }), staff.services);
router.post("/services/", requireStaff({ perm: "service_requests" }), staff.services);

module.exports = router;
