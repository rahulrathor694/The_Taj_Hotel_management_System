const globals = require("globals");

module.exports = [
  { ignores: ["node_modules/**", ".data/**", ".vercel/**", "public/js/bootstrap.bundle.min.js"] },
  {
    files: ["api/**/*.js", "src/**/*.js", "src/**/*.cjs", "tests/**/*.js", "*.cjs"],
    languageOptions: { sourceType: "commonjs", globals: globals.node },
    rules: { "no-undef": "error", "no-unreachable": "error", "no-dupe-keys": "error", "no-dupe-args": "error" },
  },
  {
    files: ["public/js/**/*.js"],
    languageOptions: { sourceType: "script", globals: { ...globals.browser, bootstrap: "readonly" } },
    rules: { "no-undef": "error", "no-unreachable": "error", "no-dupe-keys": "error", "no-dupe-args": "error" },
  },
  {
    files: ["src/scripts/pmsBrowserAudit.cjs"],
    languageOptions: { globals: { document: "readonly", innerWidth: "readonly" } },
  },
];
