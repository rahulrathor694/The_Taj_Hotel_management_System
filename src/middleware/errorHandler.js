function notFoundHandler(req, res) {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ detail: "Not found." });
  }
  return res.status(404).render("errors/404");
}

function errorHandler(err, req, res, _next) {
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
  if (status >= 500) console.error(err);
  if (req.path && req.path.startsWith("/api/")) {
    return res.status(err.status || 500).json({ detail: err.status && err.status < 500 ? err.message : "Service unavailable. Please try again later." });
  }
  if (!res.locals.site) return res.status(status).send("The hotel service is temporarily unavailable. Please try again later.");
  if (err.status === 403) {
    return res.status(403).render("errors/403");
  }
  if (err.status === 404) {
    return res.status(404).render("errors/404");
  }
  if (status < 500) return res.status(status).render("errors/message", { title: "Please review your request", errorMessage: err.message });
  return res.status(status).render("errors/500");
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
