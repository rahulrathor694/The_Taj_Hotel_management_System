const express = require("express");
const pub = require("../controllers/publicController");

const router = express.Router();

router.get("/", pub.home);
router.get("/rooms/", pub.roomList);
router.get("/rooms/:pk/", pub.roomDetail);
router.get("/search/", pub.search);
router.get("/dining/", pub.makeSectionHandler("dining"));
router.get("/banquets/", pub.makeSectionHandler("banquets"));
router.get("/facilities/", pub.makeSectionHandler("facilities"));
router.get("/gallery/", pub.makeSectionHandler("gallery"));
router.get("/contact/", pub.contact);
router.get("/reviews/", pub.reviews);
router.get("/faq/", pub.faq);
router.post("/chat/", pub.chat);
router.get("/health", pub.health);

module.exports = router;
