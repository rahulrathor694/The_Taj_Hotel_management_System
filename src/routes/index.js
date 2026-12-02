const express = require("express");
const publicRoutes = require("./publicRoutes");
const authRoutes = require("./authRoutes");
const customerRoutes = require("./customerRoutes");
const staffRoutes = require("./staffRoutes");
const adminRoutes = require("./adminRoutes");
const apiRoutes = require("./apiRoutes");
const searchController = require("../controllers/searchController");

const router = express.Router();

router.use("/", publicRoutes);
router.use("/", authRoutes);
router.use("/account", customerRoutes);
router.use("/staff", staffRoutes);
router.use("/panel", adminRoutes);
router.get("/api/search", searchController.search);
router.use("/api", apiRoutes);
router.use("/operations", require("./operationsRoutes"));
router.use("/finance", require("./financeRoutes"));

module.exports = router;
