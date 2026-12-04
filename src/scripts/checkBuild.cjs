// Express/EJS runs directly on Node; validate deployable sources without a database.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const ejs = require("ejs");
const root = path.resolve(__dirname, "../..");
let scripts = 0;
let templates = 0;
function inspect(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) inspect(file);
    else if (/\.(js|cjs)$/.test(file)) {
      const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error(result.stderr || `Invalid JavaScript: ${file}`);
      scripts++;
    } else if (file.endsWith(".ejs")) {
      ejs.compile(fs.readFileSync(file, "utf8"), { filename: file });
      templates++;
    }
  }
}
for (const dir of ["src", "api", "public/js"]) inspect(path.join(root, dir));
console.log(`Build validation passed: ${scripts} JavaScript files, ${templates} EJS templates.`);
