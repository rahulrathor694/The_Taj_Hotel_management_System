const express = require("express");
const publicRoutes = require("./publicRoutes");
const authRoutes = require("./authRoutes");
const customerRoutes = require("./customerRoutes");
const staffRoutes = require("./staffRoutes");
const adminRoutes = require("./adminRoutes");
const apiRoutes = require("./apiRoutes");

const router = express.Router();

router.use("/", publicRoutes);
router.use("/", authRoutes);
router.use("/account", customerRoutes);
router.use("/staff", staffRoutes);
router.use("/panel", adminRoutes);
router.use("/api", apiRoutes);

module.exports = router;
