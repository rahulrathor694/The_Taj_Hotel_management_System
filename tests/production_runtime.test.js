const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

function runtime(overrides, source) {
  return spawnSync(process.execPath, ["-e", source], {
    cwd: path.resolve(__dirname, ".."), encoding: "utf8", timeout: 10000,
    env: {
      ...process.env, NODE_ENV: "production", VERCEL: "1", VERCEL_URL: "runtime-test.vercel.app",
      APP_URL: "https://runtime-test.vercel.app", SECRET_KEY: "isolated-runtime-test-secret-with-at-least-forty-eight-characters",
      DATABASE_URL: "postgresql://test:test@127.0.0.1:1/test", POSTGRES_URL: "",
      LOCAL_DATABASE_PATH: "", DEMO_MODE: "false", SECURE_COOKIES: "true", ...overrides,
    },
  });
}

test("serverless entry point imports with explicit production configuration without connecting to a database", () => {
  const result = runtime({}, "const app = require('./api'); if (typeof app !== 'function') process.exit(1); process.exit(0);");
  assert.equal(result.status, 0, result.stderr);
});

test("missing production signing secret cannot fall back to public deployment metadata", () => {
  const result = runtime({ SECRET_KEY: "" }, "require('./api');");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Production requires SECRET_KEY/);
});

test("missing database URL never automatically enables demo mode", () => {
  const result = runtime({ DATABASE_URL: "", POSTGRES_URL: "", DEMO_MODE: "" },
    "const env = require('./src/config/env'); if (env.demoMode) process.exit(1); process.exit(0);");
  assert.equal(result.status, 0, result.stderr);
});

test("database pool uses the configured CA while keeping certificate verification enabled", () => {
  const result = runtime({ DATABASE_URL: "postgresql://test:test@database.example:5432/test", DATABASE_SSL_CA: "test-only-ca" },
    "const db = require('./src/config/database'); const ssl = db.getPool().options.ssl; if (ssl.ca !== 'test-only-ca' || ssl.rejectUnauthorized !== true) process.exit(1); process.exit(0);");
  assert.equal(result.status, 0, result.stderr);
});

for (const override of [{ DEMO_MODE: "true" }, { LOCAL_DATABASE_PATH: ".data/local-only" }]) {
  test(`production rejects ${Object.keys(override)[0]} instead of using local or demo sessions`, () => {
    const result = runtime(override, "require('./api');");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Production requires a persistent remote database/);
  });
}
