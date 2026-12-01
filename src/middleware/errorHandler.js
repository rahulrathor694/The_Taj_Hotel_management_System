function notFoundHandler(req, res) {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ detail: "Not found." });
  }
  return res.status(404).render("errors/404");
}

function errorHandler(err, req, res, _next) {
  console.error(err);
  if (req.path && req.path.startsWith("/api/")) {
    return res.status(err.status || 500).json({ detail: err.message || "Internal server error." });
  }
  if (err.status === 403) {
    return res.status(403).render("errors/403");
  }
  if (err.status === 404) {
    return res.status(404).render("errors/404");
  }
  return res.status(500).render("errors/500");
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
