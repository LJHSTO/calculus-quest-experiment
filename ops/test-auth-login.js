const assert = require("node:assert/strict");
const crypto = require("node:crypto");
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

async function requestJson(baseUrl, pathname, body, token = "") {
  const response = await fetch(baseUrl + pathname, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? {Authorization:"Bearer "+token} : {}) },
    body: JSON.stringify(body)
  });
  return {
    response,
    payload: await response.json().catch(() => ({}))
  };
}

async function waitForHealth(baseUrl, child, logs) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cq-auth-login-"));
  const dbPath = path.join(tmpDir, "auth-login.db");
  const previousDbPath = process.env.DB_PATH;
  process.env.DB_PATH = dbPath;

  const db = require("../db");
  await db.getDb();
  const legacyTimestamp = "2026-07-09T15:49:39.972+08:00";
  db.upsertUser("legacy-login-test", "历史学习者", legacyTimestamp, legacyTimestamp, {
    nickname: "历史学习者",
    nicknameNorm: "历史学习者",
    email: "",
    emailNorm: "",
    passwordHash: ""
  });
  const reportedId = "participant-1a7648bc484b";
  const strong = "Aster!Cove29";
  function seedAccount(id, nickname, password) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(password, salt, 64).toString("hex");
    db.upsertUser(id, nickname, legacyTimestamp, legacyTimestamp, {nicknameNorm:nickname,
      passwordHash:["scrypt",16384,8,1,64,salt,hash].join("$")});
    db.createSession(id+"-session", id, legacyTimestamp);
  }
  seedAccount(reportedId, "合成受影响账号", strong);
  seedAccount("old-strong", "旧强密码账号", strong);
  seedAccount("old-weak", "旧短密码账号", "short-fixt");
  db.saveNow();
  db.getDbSync().close();

  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const logs = [];
  let child;

  const admin = crypto.randomUUID();
  async function start() {
    child = spawn(process.execPath, ["server.js", String(port)], {
      cwd: path.resolve(__dirname, ".."),
      env: {
        ...process.env,
        NODE_ENV:"production", LOCAL_REVIEW_MODE:"false", BASE_PATH:"", ADMIN_TOKEN:admin, ADMIN_AUTH_MODE:"open",
        PROACTIVE_EXPERIMENT_ID:"auth-hardening-fixture", PROACTIVE_POLICY_MODE:"off",
        DB_PATH: dbPath,
        HOST: "127.0.0.1",
        LLM_PROVIDER: "mock"
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    child.stdout.on("data", (chunk) => logs.push(chunk.toString()));
    child.stderr.on("data", (chunk) => logs.push(chunk.toString()));
    await waitForHealth(baseUrl, child, logs);

  }
  const post = (route, body, token) => requestJson(baseUrl, "/api/"+route, body, token);
  try {
    await start();
    const teacherLink = await fetch(baseUrl+"/teacher-review/materials-review", {redirect:"manual"});
    assert.equal(teacherLink.status,302);
    assert.equal(teacherLink.headers.get("location"),"/flow-test");
    assert.equal((await fetch(baseUrl+"/flow-test")).status,200);
    const invite = async count => {
      const result = await post("admin/registration-invites", {count}, admin);
      assert.equal(result.response.status, 200);
      return result.payload.data.codes;
    };
    const login = (identifier, password) => post("auth/login", {identifier,password});
    const me = token => post("auth/me", {}, token);
    const reset = id => post("admin/participant-password", {participantId:id}, admin);
    const register = (nickname, password, inviteCode, email="") => post("auth/register", {nickname,email,password,inviteCode});
    assert.equal((await post("admin/registration-invites", {count:1})).response.status,403);
    assert.equal((await post("admin/participant-password", {participantId:reportedId})).response.status,403);
    assert.equal((await register("合成新账号", strong)).response.status,403);
    assert.equal((await me(reportedId+"-session")).response.status,401);
    assert.equal((await me("old-strong-session")).response.status,401);
    assert.equal((await login("旧强密码账号", strong)).response.status,200);
    assert.equal((await login("旧短密码账号", "short-fixt")).response.status,403);
    const missing = await login("未创建的账号", strong);
    for (const identifier of ["合成受影响账号","历史学习者"]) {
      const denied = await login(identifier,strong);
      assert.equal(denied.response.status,401);
      assert.deepEqual(denied.payload,missing.payload);
    }
    const [codeA, codeB, codeC] = await invite(3);
    const linkedReceipt={receiptRef:"synthetic-linked-receipt",version:"consent-v1",sessionId:"session-test",verified:true};
    const issued=await post("admin/three-arm/registration-link",linkedReceipt,admin);
    assert.equal(issued.response.status,200,JSON.stringify(issued.payload));
    assert.match(issued.payload.data.registrationUrl,/^\/\?study=assigned&registration=[A-Za-z0-9_-]{32}$/);
    const registrationToken=new URL(issued.payload.data.registrationUrl,"http://localhost").searchParams.get("registration");
    const expiringReceipt={receiptRef:"synthetic-expiring-receipt",version:"consent-v1",sessionId:"session-test",verified:true};
    const expiringIssued=await post("admin/three-arm/registration-link",expiringReceipt,admin);
    assert.equal(expiringIssued.response.status,200,JSON.stringify(expiringIssued.payload));
    const expiringToken=new URL(expiringIssued.payload.data.registrationUrl,"http://localhost").searchParams.get("registration");
    const linked=await post("auth/register",{password:strong,registrationToken});
    assert.equal(linked.response.status,200,JSON.stringify(linked.payload));
    assert.equal(linked.payload.participant.nickname,issued.payload.data.code);
    assert.equal((await post("auth/register",{password:strong,registrationToken})).response.status,403);
    const claimed=await post("admin/three-arm/wjx-code",linkedReceipt,admin);
    assert.equal(claimed.payload.data.claimed,true);
    assert.equal((await post("admin/three-arm/baseline",{reviewer:"synthetic reviewer",note:"synthetic test",confirmed:true},admin)).response.status,200);
    const enrolled=await post("study/enroll",{},linked.payload.token);
    assert.equal(enrolled.response.status,200,JSON.stringify(enrolled.payload));
    assert.equal(enrolled.payload.data.mode,"formal");
    assert.equal((await register("历史学习者",strong,codeA)).response.status,409);
    for(const weak of ["short-fixt", "fixture".padEnd(22), "7".repeat(18), "qwertyuiopasdfghjkl", "ab".repeat(9)]) {
      assert.equal((await register("课堂参与者",weak,codeA)).response.status,400);
    }
    const email = "returning@example.invalid";
    const registered = await register("课堂参与者",strong,codeA,email);
    assert.equal(registered.response.status,200);
    assert.equal((await register("多余名额",strong,codeA)).response.status,403);
    const race = await Promise.all(["并发甲","并发乙"].map(name=>register(name,strong,codeB)));
    assert.deepEqual(race.map(r=>r.response.status).sort(),[200,403]);
    const existing = registered.payload.token;
    const change = (from,to,token) => post("auth/password", {currentPassword:from,newPassword:to},token);
    assert.equal((await change(strong,"8".repeat(20),existing)).response.status,400);
    const newPass = crypto.randomUUID();
    const older = (await login("课堂参与者",strong)).payload.token;
    assert.equal((await change(strong,newPass,existing)).response.status,200);
    assert.equal((await me(older)).response.status,401);
    for(let i=0;i<5;i++) {
      const denied = await login(i%2?email:"课堂参与者","incorrect-fixture");
      assert.equal(denied.response.status,401);
      assert.deepEqual(denied.payload,missing.payload);
    }
    const recovered = await reset(reportedId);
    assert.equal(recovered.response.status,200);
    const restored = await login("合成受影响账号",recovered.payload.data.password);
    assert.equal(restored.payload.participant.participantId,reportedId);
    await stopChild(child);
    // Advance only this synthetic invitation's expiry while the server is stopped.
    const SQL = await require("sql.js")();
    const fixture = new SQL.Database(fs.readFileSync(dbPath));
    fixture.run("UPDATE registration_invites SET expires_ms=0");
    fixture.run("UPDATE registration_links SET expires_ms=0");
    fs.writeFileSync(dbPath,fixture.export()); fixture.close();
    await start();
    assert.equal((await register("过期名额",strong,codeC)).response.status,403);
    assert.equal((await post("auth/register",{password:strong,registrationToken:expiringToken})).response.status,403);
    const blocked = await login(email,newPass);
    assert.equal(blocked.response.status,429);
    assert.ok(Number(blocked.response.headers.get("Retry-After"))>0);
    assert.equal((await me(existing)).response.status,200);
    assert.equal((await me(restored.payload.token)).response.status,200);
    assert.equal((await reset(registered.payload.participant.participantId)).response.status,200);
    assert.equal((await me(existing)).response.status,401);
    console.log("auth login tests passed");
  } finally {
    await stopChild(child);
    if (previousDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = previousDbPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
