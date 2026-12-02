const express = require("express");
const staff = require("../controllers/staffController");
const { requireStaff } = require("../middleware/auth");

const router = express.Router();

router.get("/", requireStaff(), staff.dashboard);

router.get("/front-desk/", requireStaff({ anyPerm: ["view_bookings", "checkin_checkout"] }), staff.frontDesk);
router.get("/guests/", requireStaff({ perm: "guests.view" }), require('../controllers/guestDirectoryController').directory);
router.get("/guests/:pk/details/", requireStaff({ perm: "guests.view" }), require('../controllers/guestDirectoryController').details);

router.get("/bookings/", requireStaff({ anyPerm: ["view_bookings", "checkin_checkout", "manage_payments"] }), staff.bookingList);
router.get('/bookings/new/', requireStaff({ perm: 'bookings.create' }), require('../controllers/adminController').bookingNew);
router.post('/bookings/new/', requireStaff({ perm: 'bookings.create' }), require('../controllers/adminController').bookingNew);
router.get("/bookings/:pk/", requireStaff({ anyPerm: ["view_bookings", "checkin_checkout", "manage_payments"] }), staff.bookingDetail);
router.post("/bookings/:pk/:action/", requireStaff(), staff.bookingAction);

router.get("/payments/", requireStaff({ perm: "manage_payments" }), staff.payments);
router.post("/payments/:pk/:result/", requireStaff({ perm: "manage_payments" }), staff.paymentVerify);

router.get("/rooms/", requireStaff({ anyPerm: ["rooms.view", "update_room_status", "housekeeping", "maintenance"] }), staff.rooms);
router.post("/rooms/", requireStaff({ anyPerm: ["update_room_status", "housekeeping", "maintenance"] }), staff.rooms);

router.get("/tasks/", requireStaff(), staff.tasks);
router.post("/tasks/", requireStaff(), staff.tasks);
router.get("/my-tasks/", requireStaff(), staff.tasks);
router.post("/my-tasks/", requireStaff(), staff.tasks);
router.get("/tasks/new/", requireStaff({ anyPerm: ["maintenance.assign", "housekeeping.assign"] }), staff.taskNew);
router.post("/tasks/new/", requireStaff({ anyPerm: ["maintenance.assign", "housekeeping.assign"] }), staff.taskNew);

router.get("/complaints/", requireStaff({ perm: "complaints" }), staff.complaints);
router.post("/complaints/", requireStaff({ perm: "complaints" }), staff.complaints);
router.get("/tickets/:pk/", requireStaff({ perm: "complaints" }), staff.ticket);
router.post("/tickets/:pk/", requireStaff({ perm: "complaints" }), staff.ticket);

router.get("/services/", requireStaff({ anyPerm: ["service_requests", "services.view", "services.update", "services.manage"] }), staff.services);
router.post("/services/", requireStaff({ anyPerm: ["service_requests", "services.update", "services.manage"] }), staff.services);

module.exports = router;
