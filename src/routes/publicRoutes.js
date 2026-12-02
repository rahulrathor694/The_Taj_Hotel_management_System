const express = require("express");
const pub = require("../controllers/publicController");

const router = express.Router();
const content = require("../controllers/contentController");
router.get("/about/", content.about);
router.get("/compare/", content.compare);
router.get("/policies/:slug/", content.policy);

router.get("/", pub.home);
router.get("/rooms/", pub.roomList);
router.get("/rooms/:pk/", pub.roomDetail);
router.get("/search/", pub.search);
router.get("/reserve/:roomTypeId/", pub.reserve);
router.post("/reserve/:roomTypeId/", pub.reserve);
router.get("/dining/", pub.makeSectionHandler("dining"));
router.get("/banquets/", pub.makeSectionHandler("banquets"));
router.get("/facilities/", pub.makeSectionHandler("facilities"));
router.get("/gallery/", pub.makeSectionHandler("gallery"));
router.get("/contact/", pub.contact);
router.get("/reviews/", pub.reviews);
router.get("/faq/", pub.faq);
router.get("/health", pub.health);
router.get("/robots.txt", pub.robotsTxt);
router.get("/sitemap.xml", pub.sitemapXml);

module.exports = router;
