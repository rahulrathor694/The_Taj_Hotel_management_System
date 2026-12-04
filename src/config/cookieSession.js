const crypto = require("crypto");

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function signPayload(dataB64, secret) {
  return crypto.createHmac("sha256", secret).update(dataB64).digest("base64url");
}

function decodeCookie(raw, secret) {
  if (!raw || typeof raw !== "string") return {};
  const dot = raw.indexOf(".");
  if (dot <= 0) return {};
  const dataB64 = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = signPayload(dataB64, secret);
  if (sig.length !== expected.length) return {};
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return {};
  try {
    const parsed = JSON.parse(Buffer.from(dataB64, "base64url").toString("utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function encodeCookie(data, secret) {
  const dataB64 = Buffer.from(JSON.stringify(data), "utf8").toString("base64url");
  return `${dataB64}.${signPayload(dataB64, secret)}`;
}

/**
 * Signed stateless cookie session middleware for serverless Demo mode when
 * no PostgreSQL/MySQL session store is configured.
 */
function createCookieSessionMiddleware({ name = "taj.sid", secret, maxAge = 4 * 60 * 60 * 1000, secure = false }) {
  return (req, res, next) => {
    const cookies = parseCookies(req.headers.cookie);
    const initial = decodeCookie(cookies[name], secret);
    const initialSnapshot = JSON.stringify(initial);
    let destroyed = false;

    const session = { ...initial };
    Object.defineProperty(session, "destroy", {
      enumerable: false,
      value(cb) {
        destroyed = true;
        for (const k of Object.keys(session)) delete session[k];
        if (typeof cb === "function") cb();
      },
    });
    req.session = session;

    const origWriteHead = res.writeHead.bind(res);
    res.writeHead = function patchedWriteHead(...args) {
      if (!res.headersSent) {
        let cookieStr = null;
        if (destroyed) {
          cookieStr = `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
        } else if (JSON.stringify(session) !== initialSnapshot) {
          const val = encodeURIComponent(encodeCookie(session, secret));
          const maxAgeSec = Math.floor(maxAge / 1000);
          cookieStr = `${name}=${val}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
        }
        if (cookieStr) {
          const existing = res.getHeader("Set-Cookie");
          const list = Array.isArray(existing) ? existing : existing ? [existing] : [];
          res.setHeader("Set-Cookie", [...list, cookieStr]);
        }
      }
      return origWriteHead(...args);
    };

    return next();
  };
}

module.exports = { createCookieSessionMiddleware, decodeCookie, encodeCookie };
