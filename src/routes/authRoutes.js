const express = require("express");
const auth = require("../controllers/authController");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();
const employee = require("../controllers/employeeController");
router.get("/activate/:token/", employee.activate);
router.post("/activate/:token/", employee.activate);

router.get("/login/", auth.loginGet);
router.post("/login/", auth.loginPost);
router.get("/staff/login/", (req, res) => {
  const qs = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
  res.redirect(`/login/${qs}`);
});
router.get("/panel/login/", (req, res) => {
  const qs = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
  res.redirect(`/login/${qs}`);
});
router.post("/logout/", auth.logout);
router.get("/register/", auth.registerGet);
router.post("/register/", auth.registerPost);
router.get("/verify/:token/", auth.verifyEmail);

router.get("/password/", requireAuth, auth.changePasswordGet);
router.post("/password/", requireAuth, auth.changePasswordPost);
router.get("/notifications/", requireAuth, auth.notifications);
router.get("/profile/motion/", requireAuth, auth.profileMotionGet);
router.post("/profile/motion/", requireAuth, auth.profileMotionPost);

router.get("/password-reset/", auth.passwordResetGet);
router.post("/password-reset/", auth.passwordResetPost);
router.get("/password-reset/sent/", auth.passwordResetDone);
router.get("/reset/complete/", auth.passwordResetComplete);
router.get("/reset/:token/", auth.passwordResetConfirmGet);
router.post("/reset/:token/", auth.passwordResetConfirmPost);

module.exports = router;
