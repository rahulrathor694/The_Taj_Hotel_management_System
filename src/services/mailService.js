const nodemailer = require("nodemailer");
const env = require("../config/env");

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  if (env.email.host) {
    transporter = nodemailer.createTransport({
      host: env.email.host,
      port: env.email.port,
      secure: env.email.port === 465,
      auth: env.email.user ? { user: env.email.user, pass: env.email.password } : undefined,
    });
  } else {
    if (env.production || !env.debug) throw new Error("SMTP delivery is not configured. Set EMAIL_HOST and sender credentials.");
    transporter = nodemailer.createTransport({
      streamTransport: true,
      newline: "unix",
      buffer: true,
    });
  }
  return transporter;
}

async function sendMail({ to, subject, text }) {
  const tx = getTransporter();
  const info = await tx.sendMail({
    from: env.email.from,
    to,
    subject,
    text,
  });
  if (!env.email.host && env.debug && info.message) {
    console.log("=== EMAIL (Console Fallback) ===");
    console.log(info.message.toString());
    console.log("================================");
  }
  return info;
}

module.exports = { sendMail };
