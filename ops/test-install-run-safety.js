const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const script = fs.readFileSync(path.join(__dirname, "../install_run.sh"), "utf8");
const refScript = fs.readFileSync(path.join(__dirname, "../install_run_ref.sh"), "utf8");

assert.ok(script.startsWith("#!/usr/bin/env bash\n"), "the deployment script must have a valid first-line shebang");
assert.match(script, /PORT="\$\{1:-\$\{PORT:-\$\{ENV_PORT:-3789\}\}\}"/);
assert.match(script, /NODE_ENV=production/);
assert.match(script, /DB_PATH 必须是仓库外的绝对路径/);
assert.match(script, /\/proc\/\$\{pid\}\/cmdline/);
assert.match(script, /\/proc\/\$\{pid\}\/cwd/);
assert.match(script, /kill -TERM \$\{OCCUPYING_PIDS\}/);
assert.doesNotMatch(script, /kill\s+-9/);
assert.match(script, /pnpm install --frozen-lockfile/);
for (const [name, content] of [["install_run.sh", script], ["install_run_ref.sh", refScript]]) {
  assert.match(content, /node ops\/database-release-check\.js/, name);
  assert.match(content, /--compare "\$\{REPORT_PATH\}"/, name);
  assert.match(content, /mkdir -p -m 700 "\$\{BACKUP_DIR\}"/, name);
  assert.match(content, /chmod 700 "\$\{BACKUP_DIR\}"/, name);
  assert.match(content, /chmod 600 "\$\{DB_PATH_ABS\}" "\$\{REPORT_PATH\}" "\$\{BACKUP_PATH\}"/, name);
  assert.match(
    content,
    /if ! node ops\/database-release-check\.js --db "\$\{DB_PATH_ABS\}" --compare "\$\{REPORT_PATH\}"; then[\s\S]*kill -TERM "\$\{APP_PID\}"[\s\S]*fail /,
    name
  );
  assert.match(content, /release-before-\$\{STAMP\}\.json/, name);
  assert.match(content, /before-\$\{STAMP\}\.db/, name);
}
assert.match(script, /\/api\/health/);

const installIndex = script.indexOf("pnpm install --frozen-lockfile");
const stopIndex = script.indexOf("kill -TERM ${OCCUPYING_PIDS}");
assert.ok(installIndex >= 0 && stopIndex > installIndex, "dependency installation must finish before stopping production");

console.log("install_run deployment safety tests passed");
