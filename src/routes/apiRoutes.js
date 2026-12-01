const express = require("express");
const api = require("../controllers/apiController");

const router = express.Router();

router.get("/room-types/", api.roomTypes);
router.get("/availability/", api.availability);
router.get("/bookings/", api.myBookingsGet);
router.post("/bookings/", api.myBookingsPost);
router.post("/bookings/:pk/cancel/", api.cancelBooking);

module.exports = router;
