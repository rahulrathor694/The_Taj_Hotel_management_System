const express = require("express");
const customer = require("../controllers/customerController");
const { requireCustomer } = require("../middleware/auth");
const { verifyCsrfToken } = require("../middleware/csrf");
const { createImageUploader } = require("../middleware/upload");

const router = express.Router();
const reviewUploader = createImageUploader("reviews").single("photo");

function reviewUploadMiddleware(req, res, next) {
  return reviewUploader(req, res, (err) => {
    if (err) {
      req.flash("error", err.message || "Invalid image upload.");
      return res.redirect(req.originalUrl);
    }
    return verifyCsrfToken(req, res, next);
  });
}

router.use(requireCustomer);

router.get("/", customer.dashboard);
router.get("/profile/", customer.profileGet);
router.post("/profile/", customer.profilePost);
router.get("/book/:roomId/", customer.book);
router.post("/book/:roomId/", customer.book);
router.get("/checkout/", customer.checkout);
router.post("/checkout/", customer.checkout);
router.get("/bookings/", customer.bookingList);
router.get("/bookings/:pk/", customer.bookingDetail);
router.get("/bookings/:pk/modify/", customer.bookingModify);
router.post("/bookings/:pk/modify/", customer.bookingModify);
router.post("/bookings/:pk/cancel/", customer.bookingCancel);
router.post("/bookings/:pk/pay/", customer.pay);
router.post("/bookings/:pk/service/", customer.orderService);
router.get("/bookings/:pk/invoice/", customer.invoice);
router.get("/bookings/:pk/review/", customer.reviews);
router.post("/bookings/:pk/review/", reviewUploadMiddleware, customer.reviews);
router.get("/reviews/", customer.reviews);
router.get("/housekeeping/", customer.housekeeping);
router.post("/housekeeping/", customer.housekeeping);
router.get("/bills/", customer.bills);
router.get("/support/", customer.support);
router.post("/support/", customer.support);
router.get("/support/:pk/", customer.ticket);
router.post("/support/:pk/", customer.ticket);

module.exports = router;
