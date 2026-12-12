const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

async function waitForHealth(baseUrl, child, logs) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`server exited early (${child.exitCode})\n${logs.join("")}`);
    }
    try {
      const response = await fetch(baseUrl + "/api/health");
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`server health timeout\n${logs.join("")}`);
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.once("exit", resolve)),
    new Promise((resolve) => setTimeout(resolve, 4000))
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

async function main() {
  const root = path.resolve(__dirname, "..");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cq-rate-limit-"));
  const dbPath = path.join(tmpDir, "rate-limit.db");
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const logs = [];
  let child;

  try {
    child = spawn(process.execPath, ["server.js", String(port)], {
      cwd: root,
      env: {
        ...process.env,
        DB_PATH: dbPath,
        LOCAL_REVIEW_MODE: "false",
        HOST: "127.0.0.1",
        LLM_PROVIDER: "mock",
        NODE_ENV: "development",
        AUTH_TRUSTED_PROXY_IP: "127.0.0.1",
        RATE_LIMIT_WINDOW_MS: "150",
        RATE_LIMIT_MAX: "3"
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    child.stdout.on("data", (chunk) => logs.push(chunk.toString()));
    child.stderr.on("data", (chunk) => logs.push(chunk.toString()));
    await waitForHealth(baseUrl, child, logs);

    const headers = { "X-Forwarded-For": "203.0.113.10" };
    for (let index = 0; index < 3; index += 1) {
      const response = await fetch(baseUrl + "/api/research/config", { headers });
      assert.equal(response.status, 200, `request ${index + 1} must remain inside the budget`);
    }
    const exhausted = await fetch(baseUrl + "/api/research/config", {
      headers: {"X-Forwarded-For": "198.51.100.8, 203.0.113.10"}
    });
    assert.equal(exhausted.status, 429);
    for(const path of ['/api/health','/api/announcements','/api/course/multi-scene-learning-route']){
      const other=await fetch(baseUrl+path,{headers});
      assert.equal(other.status,200,`${path} must retain its own classroom startup budget`);
      await other.body.cancel();
    }
    const limited = await exhausted.json();
    assert.equal(limited.retryAfterSeconds, 1, "the short active window must report one remaining second");
    assert.equal(exhausted.headers.get("retry-after"), String(limited.retryAfterSeconds));

    await new Promise((resolve) => setTimeout(resolve, 220));
    const reset = await fetch(baseUrl + "/api/research/config", { headers });
    assert.equal(reset.status, 200, "the next window must start at resetAt, not one window later");

    console.log("rate limit window tests passed");
  } finally {
    await stopChild(child);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
