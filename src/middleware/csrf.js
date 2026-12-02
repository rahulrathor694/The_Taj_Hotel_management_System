const crypto = require("crypto");

function ensureCsrfToken(req) {
  if (!req.session) return "";
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString("hex");
  }
  return req.session.csrfToken;
}

function verifyCsrfToken(req, res, next) {
  const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
  if (safeMethods.has(req.method)) return next();

  const expected = ensureCsrfToken(req);
  const supplied =
    (req.body && req.body._csrf) ||
    req.get("x-csrf-token") ||
    req.get("x-csrftoken") ||
    "";

  if (typeof supplied !== "string" || !expected || Buffer.byteLength(supplied) !== Buffer.byteLength(expected)) {
    return res.status(403).render("errors/403");
  }
  if (!crypto.timingSafeEqual(Buffer.from(String(supplied)), Buffer.from(String(expected)))) {
    return res.status(403).render("errors/403");
  }
  return next();
}

function globalCsrfMiddleware(req, res, next) {
  ensureCsrfToken(req);
  if (req.is("multipart/form-data")) {
    // Multipart bodies are parsed by multer per-route; those routes run verifyCsrfToken after multer.
    return next();
  }
  return verifyCsrfToken(req, res, next);
}

module.exports = {
  ensureCsrfToken,
  verifyCsrfToken,
  globalCsrfMiddleware,
};
