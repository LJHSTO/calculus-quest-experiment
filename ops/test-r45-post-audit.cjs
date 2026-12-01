'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const { createProtocolSourceDigest } = require('../lib/protocol-source-digest');
const protocolDeps = require('../lib/protocol-dependencies');
const { buildRaterProvenance, resolveScopeFilters } = require('../lib/three-arm-rater-access');
const analysisCodeVersion = require('../lib/analysis-code-version');
const registry = require('../lib/assessments/functions-limits-registry');
const regulationInstrument = require('../lib/assessments/regulation-transfer-r37');
const { syncAdminAssetVersions } = require('./sync-admin-asset-versions');

const jsonDigest = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const shaHash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function testMultiFileDigestAndManifestCoverage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-multi-digest-'));
  try {
    const fileA = path.join(dir, 'a.js');
    const fileB = path.join(dir, 'b.js');
    const fileC = path.join(dir, 'c.js');
    fs.writeFileSync(fileA, 'export const a = 1;\n', 'utf8');
    fs.writeFileSync(fileB, 'export const b = 2;\n', 'utf8');
    fs.writeFileSync(fileC, 'export const c = 3;\n', 'utf8');

    const digest = createProtocolSourceDigest(dir);
    assert.equal(
      digest('a.js'),
      crypto.createHash('sha256').update(fs.readFileSync(fileA)).digest('hex'),
      'single-file digest must preserve raw sha256 output'
    );
    assert.deepEqual(
      ['a.js', 'b.js', 'c.js'].map(digest),
      [digest('a.js'), digest('b.js'), digest('c.js')],
      'Array.prototype.map(protocolSourceDigest) must hash each path independently'
    );

    const baseMulti = digest('a.js', 'b.js', 'c.js');
    assert.notEqual(baseMulti, digest('a.js'));

    fs.writeFileSync(fileA, 'export const a = 10;\n', 'utf8');
    assert.notEqual(digest('a.js', 'b.js', 'c.js'), baseMulti, 'editing first file must change multi-file digest');
    fs.writeFileSync(fileA, 'export const a = 1;\n', 'utf8');

    fs.writeFileSync(fileB, 'export const b = 20;\n', 'utf8');
    assert.notEqual(digest('a.js', 'b.js', 'c.js'), baseMulti, 'editing middle file must change multi-file digest');
    fs.writeFileSync(fileB, 'export const b = 2;\n', 'utf8');

    fs.writeFileSync(fileC, 'export const c = 30;\n', 'utf8');
    assert.notEqual(digest('a.js', 'b.js', 'c.js'), baseMulti, 'editing last file must change multi-file digest');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const serverSource = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const startTeamSource = fs.readFileSync(path.join(root, 'ops/start-team-test.js'), 'utf8');
  assert.ok(serverSource.includes('protocolDeps.buildProactiveSourceDigests'));
  assert.ok(serverSource.includes('protocolDeps.collectThreeArmManifestFiles'));
  assert.ok(startTeamSource.includes('protocolDeps.computeTeamTestBuildDigest'));
  assert.ok(startTeamSource.includes("const localVersion=process.env.TEAM_TEST_LOCAL_VERSION||'r43'"));

  const proactiveFileSet = new Set(protocolDeps.PROACTIVE_SOURCE_SPECS.flatMap(([, ...paths]) => paths));
  const manifestFileSet = new Set(protocolDeps.collectThreeArmManifestFiles(root));
  const pureAnalysisFiles = [
    'app/shared/model-delivery-metrics.js',
    'lib/study-data-eligibility.js',
    'lib/study-data-selection.js',
    'lib/study-data-reader.js',
    'lib/three-arm-analysis.js',
    'lib/three-arm-rater-access.js',
    'lib/study-math-rating.js',
    'lib/study-scenario-rating.js',
    'lib/analysis-code-version.js'
  ];
  for (const pureFile of pureAnalysisFiles) {
    assert(!proactiveFileSet.has(pureFile), `student proactive sources must exclude ${pureFile}`);
    assert(!manifestFileSet.has(pureFile), `student runtime manifest must exclude ${pureFile}`);
  }

  // Prove in-memory that mutating pure analysis code does NOT change team-test digest,
  // while mutating intervention resolution or PROTOCOL_ENV_KEYS DOES change it.
  const baseTeamDigest = protocolDeps.computeTeamTestBuildDigest(root, { ...process.env, LLM_PROVIDER: 'mock' });
  const envMutatedDigest = protocolDeps.computeTeamTestBuildDigest(root, { ...process.env, LLM_PROVIDER: 'openai-compatible' });
  assert.notEqual(envMutatedDigest, baseTeamDigest, 'PROTOCOL_ENV_KEYS change must alter team-test build digest');
  for (const [key, val] of [
    ['PROACTIVE_HELP_NEED_THRESHOLD', '0.55'],
    ['PROACTIVE_INTERRUPTIBILITY_THRESHOLD', '0.6'],
    ['PROACTIVE_UNCERTAINTY_THRESHOLD', '0.45'],
    ['PROACTIVE_ARM_PROFILES_JSON', JSON.stringify({ treatment: { maxSupportLevel: 'L3' } })],
    ['PROACTIVE_EXPERIMENT_COHORT', 'formal-cohort-shift']
  ]) {
    const changed = protocolDeps.computeTeamTestBuildDigest(root, { ...process.env, LLM_PROVIDER: 'mock', [key]: val });
    assert.notEqual(changed, baseTeamDigest, `${key} change must alter team-test build digest`);
  }

  const origReadFileSync = fs.readFileSync;
  const mockEdit = (targetRel, extraBytes) => {
    const absTarget = path.join(root, targetRel);
    fs.readFileSync = function patchedRead(filePath, ...rest) {
      const data = origReadFileSync.apply(this, [filePath, ...rest]);
      if (path.resolve(String(filePath)) === path.resolve(absTarget)) {
        return Buffer.isBuffer(data) ? Buffer.concat([data, Buffer.from(extraBytes)]) : `${data}${extraBytes}`;
      }
      return data;
    };
    try {
      return protocolDeps.computeTeamTestBuildDigest(root, { ...process.env, LLM_PROVIDER: 'mock' });
    } finally {
      fs.readFileSync = origReadFileSync;
    }
  };
  assert.equal(mockEdit('lib/three-arm-analysis.js', '\n// harmless analysis edit\n'), baseTeamDigest, 'editing pure analysis file must NOT bump team-test release');
  assert.notEqual(mockEdit('lib/proactive-policy/intervention-resolution.js', '\n// intervention change\n'), baseTeamDigest, 'editing student protocol dependency MUST bump team-test release');

  const analysisMeta = analysisCodeVersion.current(root);
  assert.match(analysisMeta.fingerprint, /^[a-f0-9]{64}$/);
  assert.ok(analysisMeta.files['app/shared/model-delivery-metrics.js']);
  assert.ok(analysisMeta.files['lib/study-data-eligibility.js']);
  assert.ok(analysisMeta.files['lib/three-arm-rater-access.js']);
  console.log('PASS unified protocol dependencies, team-test alignment, and pure analysis separation');
}

function testNegativeProvenanceCases() {
  const fp = 'a'.repeat(64);
  const now = '2026-11-27T01:00:00.000Z';
  const earlier = '2026-11-27T00:00:00.000Z';
  const later = '2026-12-27T00:00:00.000Z';
  const runs = [{ id: 'run-1', mode: 'formal', dataUse: 'formal', status: 'active', protocolFingerprint: fp }];
  const policies = [{ fingerprint: fp, cohort: 'formal', scope: 'math', activated_at: earlier }];
  const creds = [
    { id: 'rater_1', name: '老师一', name_key: '老师一', fingerprint: fp, cohort: 'formal', scopes_json: '["math"]', token_hash: 'h1', blind_seed: 's1', created_at: earlier, expires_at: later, revoked_at: '' },
    { id: 'rater_2', name: '老师二', name_key: '老师二', fingerprint: fp, cohort: 'formal', scopes_json: '["math"]', token_hash: 'h2', blind_seed: 's2', created_at: earlier, expires_at: later, revoked_at: '' }
  ];
  const raw1 = { runId: 'run-1', recordId: 'rec-1', rater: 'rater_1', scores: [2], responseFingerprint: 'dig-1' };
  const raw2 = { runId: 'run-1', recordId: 'rec-1', rater: 'rater_2', scores: [2], responseFingerprint: 'dig-1' };
  const receipts = [
    { rater_id: 'rater_1', scope: 'math', run_id: 'run-1', record_id: 'rec-1', response_digest: 'dig-1', at: now },
    { rater_id: 'rater_2', scope: 'math', run_id: 'run-1', record_id: 'rec-1', response_digest: 'dig-1', at: now }
  ];
  const validFinal = {
    status: 'human_frozen',
    responseFingerprint: 'dig-1',
    reviewer: 'lead',
    sourceRaters: ['rater_1', 'rater_2'],
    sourceRatingsDigest: shaHash(JSON.stringify([raw1, raw2]))
  };
  const mathItems = [{ runId: 'run-1', recordId: 'rec-1', responseDigest: 'dig-1', finalized: true, finalRecord: validFinal }];
  const persistedRatings = [
    { recordId: 'rec-1', rater: 'rater_1', responseFingerprint: 'dig-1', rawDoc: raw1 },
    { recordId: 'rec-1', rater: 'rater_2', responseFingerprint: 'dig-1', rawDoc: raw2 }
  ];

  // Control: all checks valid -> completed
  const good = buildRaterProvenance({ runs, policies, credentials: creds, receipts, mathItems, mathRatings: persistedRatings });
  assert.equal(good.itemAudits[0].dualRated, true);
  assert.equal(good.itemAudits[0].finalizedVerified, true);
  assert.equal(good.scopeSummaries.find((s) => s.scope === 'math').policyStatus, 'credential_policy_completed');

  // Counterexample 1 (Codex repro): 2 receipts WITHOUT credentials or persisted scores
  const noCreds = buildRaterProvenance({ runs, policies, credentials: [], receipts, mathItems, mathRatings: [] });
  assert.equal(noCreds.itemAudits[0].dualRated, false);
  assert.equal(noCreds.itemAudits[0].finalizedVerified, false);
  assert.equal(noCreds.scopeSummaries.find((s) => s.scope === 'math').policyStatus, 'credential_policy_active_incomplete');

  // Counterexample 2: valid credentials, missing actual persisted ratings
  const noPersisted = buildRaterProvenance({ runs, policies, credentials: creds, receipts, mathItems, mathRatings: [] });
  assert.equal(noPersisted.itemAudits[0].dualRated, false);
  assert.equal(noPersisted.scopeSummaries.find((s) => s.scope === 'math').policyStatus, 'credential_policy_active_incomplete');

  // Counterexample 3: stale responseDigest on 1 receipt
  const staleReceipt = buildRaterProvenance({
    runs, policies, credentials: creds,
    receipts: [receipts[0], { ...receipts[1], response_digest: 'dig-old' }],
    mathItems, mathRatings: persistedRatings
  });
  assert.equal(staleReceipt.itemAudits[0].independentRaterCount, 1);
  assert.equal(staleReceipt.itemAudits[0].dualRated, false);

  // Counterexample 4: tampered final score (wrong sourceRatingsDigest or reviewer collision)
  for (const badFinal of [
    { ...validFinal, sourceRatingsDigest: 'tampered' },
    { ...validFinal, reviewer: '老师一' },
    { ...validFinal, sourceRaters: ['rater_1'] }
  ]) {
    const badRes = buildRaterProvenance({
      runs, policies, credentials: creds, receipts,
      mathItems: [{ ...mathItems[0], finalRecord: badFinal }],
      mathRatings: persistedRatings
    });
    assert.equal(badRes.itemAudits[0].dualRated, true);
    assert.equal(badRes.itemAudits[0].finalizedVerified, false);
    assert.equal(badRes.scopeSummaries.find((s) => s.scope === 'math').policyStatus, 'credential_policy_active_incomplete');
  }

  // Historical scope grant preservation: rater_1's current credential narrowed to ['regulation'],
  // but rater_1's math receipt submitted BEFORE revocation during an earlier ['math'] grant remains valid;
  // a receipt forged AFTER re-issuance under ['regulation'] must be rejected.
  const narrowedCreds = [
    { ...creds[0], scopes_json: '["regulation"]', created_at: '2026-11-27T02:00:00.000Z', revoked_at: '' },
    creds[1]
  ];
  const historicalGrants = [
    { grant_id: 'g1', rater_id: 'rater_1', fingerprint: fp, cohort: 'formal', scopes_json: '["math"]', issued_at: earlier, expires_at: later, revoked_at: '2026-11-27T01:30:00.000Z' },
    { grant_id: 'g2', rater_id: 'rater_1', fingerprint: fp, cohort: 'formal', scopes_json: '["regulation"]', issued_at: '2026-11-27T02:00:00.000Z', expires_at: later, revoked_at: '' },
    { grant_id: 'g3', rater_id: 'rater_2', fingerprint: fp, cohort: 'formal', scopes_json: '["math"]', issued_at: earlier, expires_at: later, revoked_at: '' }
  ];
  const preservedGrantRes = buildRaterProvenance({
    runs, policies, credentials: narrowedCreds, grants: historicalGrants, receipts, mathItems, mathRatings: persistedRatings
  });
  assert.equal(preservedGrantRes.itemAudits[0].dualRated, true);
  assert.equal(preservedGrantRes.itemAudits[0].finalizedVerified, true);
  assert.equal(preservedGrantRes.scopeSummaries.find((s) => s.scope === 'math').policyStatus, 'credential_policy_completed');

  const postNarrowForged = buildRaterProvenance({
    runs, policies, credentials: narrowedCreds, grants: historicalGrants,
    receipts: [{ ...receipts[0], at: '2026-11-27T02:05:00.000Z' }, receipts[1]],
    mathItems, mathRatings: persistedRatings
  });
  assert.equal(postNarrowForged.itemAudits[0].dualRated, false);
  assert.equal(postNarrowForged.scopeSummaries.find((s) => s.scope === 'math').policyStatus, 'credential_policy_active_incomplete');

  // Conflicting filter rejection
  assert.throws(() => resolveScopeFilters({ mode: 'formal', cohort: 'human_pilot' }), (err) => err.status === 400);
  assert.throws(() => resolveScopeFilters({ mode: 'preview', cohort: 'formal' }), (err) => err.status === 400);
  console.log('PASS negative blind-rating provenance checks, grant history & conflicting filter validation');
}

async function testDatabaseReleaseCheckAndRollback() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-db-release-r45-'));
  const dbFile = path.join(dir, 'external.db');
  const protectedDir = path.join(dir, 'backups');
  const reportFile = path.join(protectedDir, 'before.json');
  const backupFile = path.join(protectedDir, 'before.backup.db');
  try {
    const SQL = await require('sql.js')();
    const database = new SQL.Database();
    database.run(`
      CREATE TABLE users(id TEXT PRIMARY KEY, nickname TEXT, created_at TEXT);
      CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id TEXT, expires_at TEXT, created_at TEXT);
      CREATE TABLE events(id TEXT PRIMARY KEY, user_id TEXT, created_at TEXT);
      CREATE TABLE agent_tasks(id TEXT PRIMARY KEY, status TEXT, created_at TEXT);
      CREATE TABLE three_arm_rater_access(id TEXT PRIMARY KEY, name TEXT, name_key TEXT, fingerprint TEXT, cohort TEXT, scopes_json TEXT, token_hash TEXT, blind_seed TEXT, created_at TEXT, expires_at TEXT, revoked_at TEXT);
      CREATE TABLE three_arm_authenticated_ratings(rater_id TEXT NOT NULL, scope TEXT NOT NULL, run_id TEXT NOT NULL, record_id TEXT NOT NULL, response_digest TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(rater_id, scope, run_id, record_id));
    `);
    database.run('INSERT INTO users VALUES(?,?,?)', ['secret-user-pk-1', '学生1', '2026-11-26T00:00:00Z']);
    database.run('INSERT INTO users VALUES(?,?,?)', ['secret-user-pk-2', '学生2', '2026-11-26T01:00:00Z']);
    database.run('INSERT INTO sessions VALUES(?,?,?,?)', ['s1', 'secret-user-pk-1', '2026-12-01T00:00:00Z', '2026-11-26T00:00:00Z']);
    database.run('INSERT INTO sessions VALUES(?,?,?,?)', ['s2', 'secret-user-pk-2', '2026-11-26T02:00:00Z', '2026-11-26T01:00:00Z']);
    database.run('INSERT INTO events VALUES(?,?,?)', ['e1', 'secret-user-pk-1', '2026-11-26T00:00:00Z']);
    database.run('INSERT INTO agent_tasks VALUES(?,?,?)', ['secret-task-pk-1', 'pending', '2026-11-26T00:00:00Z']);
    database.run('INSERT INTO three_arm_authenticated_ratings VALUES(?,?,?,?,?,?)', ['r1', 'math', 'run1', 'rec1', 'dig1', '2026-11-26T00:00:00Z']);
    fs.writeFileSync(dbFile, Buffer.from(database.export()));
    database.close();

    fs.mkdirSync(protectedDir, { recursive: true, mode: 0o700 });
    fs.copyFileSync(dbFile, backupFile);
    const beforeCheck = spawnSync(
      process.execPath,
      ['ops/database-release-check.js', '--db', dbFile, '--assert-external', '--write-report', reportFile],
      { cwd: root, encoding: 'utf8' }
    );
    assert.equal(beforeCheck.status, 0, beforeCheck.stderr);
    const reportRaw = fs.readFileSync(reportFile, 'utf8');
    const report = JSON.parse(reportRaw);
    assert.equal(report.integrity, 'ok');
    assert.equal(report.pkHashScheme, 'hmac-sha256-128');
    assert.equal(fs.statSync(protectedDir).mode & 0o777, 0o700, 'report parent dir must be 0700');
    assert.equal(fs.statSync(reportFile).mode & 0o777, 0o600, 'report JSON must be 0600');
    assert(!reportRaw.includes('secret-user-pk-1'), 'report JSON must not expose plaintext primary keys');
    assert(!reportRaw.includes('secret-task-pk-1'), 'report JSON must not expose plaintext agent_tasks PK');
    assert.equal(report.tables.sessions.transient, true);
    assert.equal(report.tables.agent_tasks.transient, false, 'agent_tasks must be treated as permanent table');
    assert(!Object.hasOwn(report.tables.users, 'primaryKeys'));
    assert.equal(report.tables.users.pkDigests.length, 2);
    assert.deepEqual(report.tables.three_arm_authenticated_ratings.pkColumns, ['rater_id', 'scope', 'run_id', 'record_id']);

    // Expired transient session cleanup + permanent growth must succeed on normal --compare.
    const db2 = new SQL.Database(fs.readFileSync(dbFile));
    db2.run('DELETE FROM sessions WHERE token=?', ['s2']);
    db2.run('INSERT INTO users VALUES(?,?,?)', ['secret-user-pk-3', '学生3', '2026-11-27T00:00:00Z']);
    fs.writeFileSync(dbFile, Buffer.from(db2.export()));
    db2.close();
    const transientShrink = spawnSync(
      process.execPath,
      ['ops/database-release-check.js', '--db', dbFile, '--compare', reportFile],
      { cwd: root, encoding: 'utf8' }
    );
    assert.equal(transientShrink.status, 0, transientShrink.stderr);

    // Expect-unchanged still rejects transient/file changes.
    const unchangedFail = spawnSync(
      process.execPath,
      ['ops/database-release-check.js', '--db', dbFile, '--compare', reportFile, '--expect-unchanged'],
      { cwd: root, encoding: 'utf8' }
    );
    assert.notEqual(unchangedFail.status, 0);

    // Deleting or swapping a row in agent_tasks must FAIL compare.
    const dbTaskSwap = new SQL.Database(fs.readFileSync(backupFile));
    dbTaskSwap.run('DELETE FROM agent_tasks WHERE id=?', ['secret-task-pk-1']);
    dbTaskSwap.run('INSERT INTO agent_tasks VALUES(?,?,?)', ['secret-task-pk-2', 'pending', '2026-11-27T00:00:00Z']);
    fs.writeFileSync(dbFile, Buffer.from(dbTaskSwap.export()));
    dbTaskSwap.close();
    const taskSwapFail = spawnSync(
      process.execPath,
      ['ops/database-release-check.js', '--db', dbFile, '--compare', reportFile],
      { cwd: root, encoding: 'utf8' }
    );
    assert.notEqual(taskSwapFail.status, 0);
    assert.match(taskSwapFail.stderr, /agent_tasks: missing 1 existing primary key digest/i);

    // Same row count on permanent table, but replacing secret-user-pk-2 with secret-user-pk-4 must FAIL PK digest check!
    const db3 = new SQL.Database(fs.readFileSync(backupFile));
    db3.run('DELETE FROM users WHERE id=?', ['secret-user-pk-2']);
    db3.run('INSERT INTO users VALUES(?,?,?)', ['secret-user-pk-4', '替换学生', '2026-11-27T01:00:00Z']);
    fs.writeFileSync(dbFile, Buffer.from(db3.export()));
    db3.close();
    const pkSwapFail = spawnSync(
      process.execPath,
      ['ops/database-release-check.js', '--db', dbFile, '--compare', reportFile],
      { cwd: root, encoding: 'utf8' }
    );
    assert.notEqual(pkSwapFail.status, 0);
    assert.match(pkSwapFail.stderr, /users: missing 1 existing primary key digest/i);
    assert(!pkSwapFail.stderr.includes('secret-user-pk-2'), 'error message must also use digest prefix, not plaintext PK');

    // Corrupted SQLite file must fail integrity check.
    const corruptFile = path.join(dir, 'corrupt.db');
    fs.writeFileSync(corruptFile, Buffer.from('not-a-valid-sqlite-header-or-corrupt-pages'));
    const corruptRun = spawnSync(
      process.execPath,
      ['ops/database-release-check.js', '--db', corruptFile],
      { cwd: root, encoding: 'utf8' }
    );
    assert.notEqual(corruptRun.status, 0);

    // Legacy report formats (< schemaVersion 3 or transient agent_tasks) must be rejected cleanly.
    const legacyReportFile = path.join(protectedDir, 'legacy-report.json');
    fs.writeFileSync(legacyReportFile, JSON.stringify({
      schemaVersion: 2,
      integrity: 'ok',
      sha256: report.sha256,
      tables: {
        users: { rows: 2 },
        agent_tasks: { rows: 1, transient: true }
      }
    }));
    const legacyCompareFail = spawnSync(
      process.execPath,
      ['ops/database-release-check.js', '--db', backupFile, '--compare', legacyReportFile],
      { cwd: root, encoding: 'utf8' }
    );
    assert.notEqual(legacyCompareFail.status, 0);
    assert.match(legacyCompareFail.stderr, /regenerate the baseline report/i);

    // Verify install_run.sh rollback semantics stop newly launched child and keep backup.
    const rollbackScript = `
      set -euo pipefail
      BACKUP_PATH="${backupFile}"
      DB_PATH_ABS="${dbFile}"
      REPORT_PATH="${reportFile}"
      sleep 60 &
      APP_PID=$!
      echo "$APP_PID" > "${dir}/child.pid"
      if ! node ops/database-release-check.js --db "\${DB_PATH_ABS}" --compare "\${REPORT_PATH}"; then
        kill -TERM "\${APP_PID}" 2>/dev/null || true
        wait "\${APP_PID}" || true
        exit 9
      fi
    `;
    const rollbackTest = spawnSync('bash', ['-c', rollbackScript], { cwd: root, encoding: 'utf8' });
    assert.equal(rollbackTest.status, 9);
    const killedPid = Number(fs.readFileSync(path.join(dir, 'child.pid'), 'utf8').trim());
    assert.throws(() => process.kill(killedPid, 0), 'child process must be stopped when release check fails');
    assert.equal(fs.existsSync(backupFile), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('PASS database integrity_check, PK preservation, transient cleanup allowance, and deploy failure stop');
}

async function main() {
  await testMultiFileDigestAndManifestCoverage();
  testNegativeProvenanceCases();
  await testDatabaseReleaseCheckAndRollback();

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-r45-post-audit-'));
  const dbPath = path.join(dir, 'post-audit.db');
  const port = await getFreePort();
  const basePath = '/calculus_quest';
  const base = `http://127.0.0.1:${port}${basePath}/`;
  const admin = crypto.randomBytes(32).toString('hex');
  const logFd = fs.openSync(path.join(dir, 'server.log'), 'w');
  let child = null;
  let browser = null;

  const startServer = async () => {
    child = spawn(process.execPath, ['server.js', String(port)], {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        HOST: '127.0.0.1',
        BASE_PATH: basePath,
        LOCAL_REVIEW_MODE: 'false',
        LOCAL_ADMIN_AUTH_BYPASS: 'false',
        TEAM_TEST_CHANNEL: '',
        TEAM_TEST_PUBLIC_ORIGIN: '',
        DB_PATH: dbPath,
        ADMIN_TOKEN: admin,
        LLM_PROVIDER: 'mock',
        GRADING_LLM_PROVIDER: 'mock',
        ASSESSMENT_LLM_ENABLED: 'false',
        COACH_NARRATION_LLM_ENABLED: 'false',
        MAIN_LEARNING_PROTOCOL_FILE: '',
        PROACTIVE_EXPERIMENT_ID: 'synthetic-post-audit-' + path.basename(dir),
        PROACTIVE_EXPERIMENT_CHAPTER_ID: 'V14-C1',
        PROACTIVE_POLICY_MODE: 'active',
        PROACTIVE_ASSIGNMENT_SALT: 'synthetic-salt',
        PROACTIVE_PARTICIPATION_MODE: 'implicit-pilot',
        APP_VERSION: 'r45-post-audit-test',
        RATE_LIMIT_MAX: '5000'
      },
      stdio: ['ignore', logFd, logFd]
    });
    for (let i = 0; i < 150; i += 1) {
      try {
        if ((await fetch(base + 'api/health')).ok) return;
      } catch {}
      if (child.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Isolated post-audit server failed to start');
  };

  const stopServer = async () => {
    if (child && child.exitCode === null) {
      const done = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGTERM');
      await done;
    }
    child = null;
  };

  async function api(route, token, body = null, headers = {}) {
    const res = await fetch(base + 'api/' + route, {
      method: body === null ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...headers
      },
      ...(body === null ? {} : { body: JSON.stringify(body) })
    });
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, headers: res.headers, json, data: json.data, text };
  }

  const ok = (res, label) => {
    assert.equal(res.status, 200, `${label}: status=${res.status} ${res.json?.message || res.text}`);
    return res.data;
  };

  try {
    // 1. Static asset versioning check & Chrome load with old cached ?v= simulation
    assert.equal(syncAdminAssetVersions(root, { checkOnly: true }).mismatches.length, 0, 'all admin/rater HTML ?v= hashes must be synced');
    await startServer();
    const overview = ok(await api('admin/three-arm', admin), 'overview');
    const currentProtocol = overview.protocol;
    assert.match(currentProtocol.fingerprint, /^[a-f0-9]{64}$/);
    const expectedManifestPaths = [
      'lib/proactive-policy/intervention-resolution.js',
      'lib/proactive-policy/lifecycle.js',
      'app/main/learning-workspace.js',
      'app/main/learning-workspace.css',
      'app/main/support-cycle.js'
    ];
    for (const p of expectedManifestPaths) {
      assert.match(currentProtocol.runtime.files[p] || '', /^[a-f0-9]{64}$/, `manifest missing ${p}`);
    }
    assert.match(currentProtocol.runtime.proactiveDefinition.sourceDigests.interventionResolution || '', /^[a-f0-9]{64}$/);

    for (const htmlName of ['admin.html', 'three-arm-admin.html', 'three-arm-rater.html', 'pilot-workbench.html']) {
      const res = await fetch(base + htmlName);
      assert.equal(res.status, 200, htmlName);
      assert.match(res.headers.get('cache-control') || '', /no-store/, `${htmlName} must be no-store`);
      const body = await res.text();
      assert(!body.includes('20261126-stage2'), `${htmlName} must not reference stale 20261126-stage2 cache key`);
      assert(!body.includes('20261126-model-delivery'), `${htmlName} must not reference stale 20261126-model-delivery cache key`);
      assert(!body.includes('20261118-auth2'), `${htmlName} must not reference stale 20261118-auth2 cache key`);
    }

    const raterHtml = await (await fetch(base + 'three-arm-rater.html')).text();
    const raterJsMatch = raterHtml.match(/admin\/three-arm-rater\.js\?v=([a-f0-9]{12})/);
    assert.ok(raterJsMatch, 'three-arm-rater.html must have 12-char content hash version');
    const cachedAssetRes = await fetch(`${base}admin/three-arm-rater.js?v=${raterJsMatch[1]}`);
    assert.match(cachedAssetRes.headers.get('cache-control') || '', /immutable/);

    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const browserErrors = [];
    const badResponses = [];
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // Simulate an outdated cached version key from a prior release never blocking fresh content-hash URLs.
    await context.route('**/*.js*', async (route) => {
      if (route.request().url().includes('v=20261126-stage2')) {
        return route.fulfill({ status: 200, contentType: 'text/javascript', body: 'throw new Error("stale cache should never be requested");' });
      }
      return route.continue();
    });
    for (const pageName of ['three-arm-rater.html', 'three-arm-admin.html', 'admin.html']) {
      const page = await context.newPage();
      page.on('pageerror', (err) => browserErrors.push(`${pageName}: ${err.message}`));
      page.on('response', (res) => {
        if (res.status() >= 400 && !res.url().includes('/api/admin/')) {
          badResponses.push(`${pageName}: ${res.status()} ${res.url()}`);
        }
      });
      await page.goto(base + pageName, { waitUntil: 'networkidle' });
      await page.close();
    }
    await context.close();
    await browser.close();
    browser = null;
    assert.deepEqual(browserErrors, [], `unexpected pageerror: ${browserErrors.join('; ')}`);
    assert.deepEqual(badResponses, [], `unexpected HTTP error responses: ${badResponses.join('; ')}`);
    console.log('PASS content-hash admin/rater assets and headless Chrome old-cache check');

    // 2. Seed historical protocol mismatch + multi-cohort + dual-rated/incomplete/withdrawn provenance
    await stopServer();
    const SQL = await require('sql.js')();
    const db = new SQL.Database(fs.readFileSync(dbPath));
    const now = new Date().toISOString();
    const oldFingerprint = 'e'.repeat(64);
    const oldProtocol = {
      ...currentProtocol,
      id: 'synthetic-legacy-protocol-r45-audit',
      fingerprint: oldFingerprint
    };
    db.run('INSERT INTO three_arm_protocols VALUES(?,?)', [oldProtocol.id, JSON.stringify(oldProtocol)]);
    const shortQ = registry.forVersion(currentProtocol.assessmentVersion).questions('pre', 'X').find((q) => q.type === 'short_answer');
    assert.ok(shortQ, 'expected short answer question');

    const runSpecs = [
      { id: 'run-formal-done', ownerId: 'owner-formal-done', mode: 'formal', dataUse: 'formal', protocol: currentProtocol, status: 'active' },
      { id: 'run-pilot-open', ownerId: 'owner-pilot-open', mode: 'formal', dataUse: 'human_pilot', protocol: currentProtocol, status: 'active' },
      { id: 'run-pilot-withdrawn', ownerId: 'owner-pilot-withdrawn', mode: 'formal', dataUse: 'human_pilot', protocol: currentProtocol, status: 'withdrawn' },
      { id: 'run-preview-withdrawn', ownerId: 'owner-preview-withdrawn', mode: 'preview', dataUse: 'team_test', protocol: currentProtocol, status: 'withdrawn' },
      { id: 'run-formal-withdrawn', ownerId: 'owner-formal-withdrawn', mode: 'formal', dataUse: 'formal', protocol: currentProtocol, status: 'active' },
      { id: 'run-formal-legacy', ownerId: 'owner-formal-legacy', mode: 'formal', dataUse: 'formal', protocol: oldProtocol, status: 'active' }
    ];
    for (const spec of runSpecs) {
      db.run('INSERT INTO users(id,nickname,created_at,last_seen_at) VALUES(?,?,?,?)', [spec.ownerId, '学生-' + spec.ownerId, now, now]);
      db.run('INSERT INTO users(id,nickname,created_at,last_seen_at) VALUES(?,?,?,?)', [spec.id, '轮次-' + spec.id, now, now]);
      const runDoc = {
        id: spec.id,
        ownerId: spec.ownerId,
        studyId: spec.protocol.id,
        mode: spec.mode,
        arm: 'B',
        dataUse: spec.dataUse,
        status: spec.status,
        protocolFingerprint: spec.protocol.fingerprint,
        assessmentVersion: currentProtocol.assessmentVersion,
        assessmentOrder: 'XY',
        regulationVersion: regulationInstrument.version,
        createdAt: now
      };
      db.run('INSERT INTO three_arm_runs VALUES(?,?,?,?,?,?)', [spec.id, spec.ownerId, spec.protocol.id, spec.mode, 'B', JSON.stringify(runDoc)]);
      db.run(
        `INSERT INTO quiz_results(id,user_id,chapter_id,unit_id,question_id,question_type,phase,points,response,is_correct,status,score,max_score,learning_generation,created_at,research_context_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [`q-${spec.id}`, spec.id, 'V14-C1', 'V14-C1-pre', shortQ.id, 'short_answer', 'pre', shortQ.points, '合成学生答案 ' + spec.id, -1, 'pending_review', null, shortQ.points, 1, now, JSON.stringify({ instrumentVersion: shortQ.instrumentVersion, questionDigest: jsonDigest(shortQ) })]
      );
    }
    const legacySessionToken = 'legacy-session-token-resume';
    db.run('INSERT INTO sessions(token,user_id,created_at,last_seen_at) VALUES(?,?,?,?)', [legacySessionToken, 'owner-formal-legacy', now, now]);

    db.run('CREATE TABLE IF NOT EXISTS regulation_transfer_sessions(run_id TEXT PRIMARY KEY, document TEXT NOT NULL);');
    const regResponses = {
      sensor: { initialReason: 'A', initialAnswer: 'A', inspections: ['left', 'right'], reflectionDecision: 'revise', reflectionReason: '根据新证据重新检查。' },
      rule_evidence: { initialReason: 'D', initialAnswer: 'A', inspections: ['left', 'right'], reflectionDecision: 'revise', reflectionReason: '重新核对规则。' },
      pause_case: { choice: 'B', reason: '根据最近一次观察。', verification: '再独立验证一次。' }
    };
    const regEvents = ['sensor', 'rule_evidence'].flatMap((taskId) =>
      ['initial_attempt_saved', 'support_action_saved', 'reflection_saved'].map((type, i) => ({ taskId, type, sequence: i + 1, at: now, inspections: ['left', 'right'] }))
    );
    db.run('INSERT INTO regulation_transfer_sessions VALUES(?,?)', ['run-formal-done', JSON.stringify({
      runId: 'run-formal-done',
      status: 'submitted',
      instrumentVersion: regulationInstrument.version,
      responses: regResponses,
      events: regEvents,
      receipts: [],
      presentedOptionOrder: {}
    })]);
    fs.writeFileSync(dbPath, Buffer.from(db.export()));
    db.close();
    await startServer();

    // Historical account ordinary snapshot works; resolving frozen historical formal run rejects with 409 study_runtime_mismatch.
    const ordinaryLegacy = await api('learning/snapshot', legacySessionToken, null, {});
    assert.equal(ordinaryLegacy.status, 200, 'ordinary learning account resume must keep working');
    const mismatchRes = await api('study/state', legacySessionToken, null, { 'X-Study-Arm': 'assigned' });
    assert.equal(mismatchRes.status, 409);
    assert.equal(mismatchRes.json.code, 'study_runtime_mismatch');
    console.log('PASS historical frozen protocol protection (409 study_runtime_mismatch) and historical account resume');

    // Legacy unmanaged rating on historical protocol
    const legacyPacket = ok(await api('admin/three-arm/math-rating?runId=run-formal-legacy&recordId=q-run-formal-legacy', admin), 'legacy packet');
    const scores = legacyPacket.question.rubric.map((c) => c.points);
    ok(await api('admin/three-arm/math-rating', admin, { runId: 'run-formal-legacy', recordId: 'q-run-formal-legacy', responseFingerprint: legacyPacket.responseFingerprint, rater: 'legacyRaterOne', scores }), 'legacy rate 1');
    ok(await api('admin/three-arm/math-rating', admin, { runId: 'run-formal-legacy', recordId: 'q-run-formal-legacy', responseFingerprint: legacyPacket.responseFingerprint, rater: 'legacyRaterTwo', scores }), 'legacy rate 2');
    ok(await api('admin/three-arm/math-finalize', admin, { runId: 'run-formal-legacy', recordId: 'q-run-formal-legacy', responseFingerprint: legacyPacket.responseFingerprint, reviewer: 'leadReviewer', confirmed: true, scores }), 'legacy finalize');

    // Issue isolated credentials for formal & human_pilot
    const secretTeacherA = '保密教师甲姓名';
    const secretTeacherB = '保密教师乙姓名';
    const secretTeacherPilot = '预试教师丙姓名';
    const formalA = ok(await api('admin/three-arm/raters', admin, { name: secretTeacherA, cohort: 'formal', fingerprint: currentProtocol.fingerprint, scopes: ['math', 'regulation'] }), 'issue A');
    const formalB = ok(await api('admin/three-arm/raters', admin, { name: secretTeacherB, cohort: 'formal', fingerprint: currentProtocol.fingerprint, scopes: ['math', 'regulation'] }), 'issue B');
    const pilotRater = ok(await api('admin/three-arm/raters', admin, { name: secretTeacherPilot, cohort: 'human_pilot', fingerprint: currentProtocol.fingerprint, scopes: ['math'] }), 'issue pilot');

    // Rate BOTH run-formal-done and run-formal-withdrawn BEFORE withdrawing run-formal-withdrawn
    const qA = ok(await api('three-arm-rater/queue', formalA.token), 'queue A');
    const qB = ok(await api('three-arm-rater/queue', formalB.token), 'queue B');
    const mathReceiptsDone = [];
    for (const [cred, queue] of [[formalA, qA], [formalB, qB]]) {
      for (const item of queue.items) {
        const pkt = ok(await api('three-arm-rater/packet?case=' + item.blindId, cred.token), 'packet');
        if (item.scope === 'math') {
          ok(await api('three-arm-rater/submit', cred.token, { blindId: item.blindId, responseFingerprint: pkt.responseFingerprint, scores }), 'submit math');
          if (pkt.response.includes('run-formal-done')) mathReceiptsDone.push(cred.credential.id);
        } else {
          const regScores = Object.fromEntries(pkt.tasks.map((task) => [task.id, task.criteria.map((_, i) => (task.automaticPoints && i < 2 ? null : 1))]));
          ok(await api('three-arm-rater/submit', cred.token, { blindId: item.blindId, responseFingerprint: pkt.responseFingerprint, scores: regScores }), 'submit reg');
        }
      }
    }
    assert.equal(mathReceiptsDone.length, 2);

    // Finalize run-formal-done math & regulation
    const doneMathPkt = ok(await api('admin/three-arm/math-rating?runId=run-formal-done&recordId=q-run-formal-done', admin), 'done math packet');
    ok(await api('admin/three-arm/math-finalize', admin, { runId: 'run-formal-done', recordId: 'q-run-formal-done', responseFingerprint: doneMathPkt.responseFingerprint, reviewer: 'leadReviewer', confirmed: true, scores }), 'finalize done math');
    const doneRegPkt = ok(await api('admin/three-arm/regulation-rating?runId=run-formal-done', admin), 'done reg packet');
    const doneRegScores = Object.fromEntries(doneRegPkt.rubric.map((card) => [card.id, card.criteria.map((_, i) => (doneRegPkt.automaticEvidence?.[card.id] && i < 2 ? null : 1))]));
    ok(await api('admin/three-arm/regulation-finalize', admin, { runId: 'run-formal-done', scores: doneRegScores, reviewer: 'leadReviewer', confirmed: true, note: '双人盲评完成' }), 'finalize done reg');

    // Withdraw run-formal-withdrawn AFTER authenticated ratings existed!
    await stopServer();
    const dbW = new SQL.Database(fs.readFileSync(dbPath));
    const withdrawnRow = JSON.parse(dbW.exec("SELECT document FROM three_arm_runs WHERE id='run-formal-withdrawn'")[0].values[0][0]);
    dbW.run("UPDATE three_arm_runs SET document=? WHERE id='run-formal-withdrawn'", [JSON.stringify({ ...withdrawnRow, status: 'withdrawn', withdrawnAt: now })]);
    fs.writeFileSync(dbPath, Buffer.from(dbW.export()));
    dbW.close();
    await startServer();

    // Check Export Path 1: /api/admin/three-arm/export (unfiltered & scoped + conflict 400 + withdrawnCounts isolation)
    const expAll = ok(await api('admin/three-arm/export', admin), 'export all');
    const expFormalCur = ok(await api(`admin/three-arm/export?mode=formal&fingerprint=${currentProtocol.fingerprint}`, admin), 'export formal current');
    const expFormalOld = ok(await api(`admin/three-arm/export?mode=formal&fingerprint=${oldFingerprint}`, admin), 'export formal old');
    const expPilotCur = ok(await api(`admin/three-arm/export?mode=human_pilot&fingerprint=${currentProtocol.fingerprint}`, admin), 'export pilot current');
    const expPreviewCur = ok(await api(`admin/three-arm/export?mode=preview&fingerprint=${currentProtocol.fingerprint}`, admin), 'export preview current');
    const conflict1 = await api('admin/three-arm/export?mode=formal&cohort=human_pilot', admin);
    assert.equal(conflict1.status, 400, 'conflicting mode=formal&cohort=human_pilot must return 400');
    const conflict2 = await api('admin/three-arm/export?mode=preview&cohort=formal', admin);
    assert.equal(conflict2.status, 400, 'conflicting mode=preview&cohort=formal must return 400');

    // Check withdrawnCounts isolation across cohorts
    assert.equal(expFormalCur.withdrawnCounts.reduce((n, r) => n + r.count, 0), 1);
    assert.ok(expFormalCur.withdrawnCounts.every((r) => r.dataUse === 'formal'));
    assert.equal(expPilotCur.withdrawnCounts.reduce((n, r) => n + r.count, 0), 1);
    assert.ok(expPilotCur.withdrawnCounts.every((r) => r.dataUse === 'human_pilot'));
    assert.equal(expPreviewCur.withdrawnCounts.reduce((n, r) => n + r.count, 0), 1);
    assert.ok(expPreviewCur.withdrawnCounts.every((r) => r.dataUse === 'team_test'));
    for (const analysisFile of ['lib/three-arm-analysis.js', 'lib/study-math-rating.js', 'lib/study-scenario-rating.js', 'lib/study-data-eligibility.js']) {
      assert(!Object.hasOwn(currentProtocol.runtime.files, analysisFile), `runtime manifest must not contain ${analysisFile}`);
    }

    // Check Export Path 2: /api/admin/study-data/export (formal & human_pilot)
    const sdFormalRes = await api('admin/study-data/export?cohort=formal', admin);
    assert.equal(sdFormalRes.status, 200);
    const sdFormal = sdFormalRes.json;
    const sdPilotRes = await api('admin/study-data/export?cohort=human_pilot', admin);
    assert.equal(sdPilotRes.status, 200);
    const sdPilot = sdPilotRes.json;

    const allJson = JSON.stringify([expAll, expFormalCur, expFormalOld, expPilotCur, sdFormal, sdPilot]);
    for (const secret of [secretTeacherA, secretTeacherB, secretTeacherPilot, formalA.token, formalB.token, pilotRater.token, 'blind_seed', 'token_hash', 'run-formal-withdrawn', 'q-run-formal-withdrawn', 'run-pilot-withdrawn', 'run-preview-withdrawn']) {
      assert(!allJson.includes(secret), `research export must NEVER expose ${secret}`);
    }

    assert.equal(expAll.analysisVersions.fingerprint, analysisCodeVersion.current(root).fingerprint);
    assert.equal(sdFormal.analysisVersions.fingerprint, analysisCodeVersion.current(root).fingerprint);
    assert.equal(expFormalCur.raterProvenance.authenticatedRatings.length, 4, '2 math + 2 regulation receipts for run-formal-done');
    assert.ok(expFormalCur.raterProvenance.authenticatedRatings.every((r) => r.runId === 'run-formal-done'));
    assert.ok(expFormalCur.raterProvenance.raters.every((r) => r.cohort === 'formal' && r.fingerprint === currentProtocol.fingerprint));
    assert.equal(expFormalCur.raterProvenance.raters.length, 2);
    assert.deepEqual(
      expFormalCur.raterProvenance.scopeSummaries.map((s) => `${s.scope}:${s.policyStatus}`).sort(),
      ['math:credential_policy_completed', 'regulation:credential_policy_completed']
    );

    assert.equal(expFormalOld.raterProvenance.raters.length, 0);
    assert.equal(expFormalOld.raterProvenance.authenticatedRatings.length, 0);
    assert.deepEqual(
      expFormalOld.raterProvenance.scopeSummaries.map((s) => `${s.scope}:${s.policyStatus}`).sort(),
      ['math:legacy_unmanaged', 'regulation:legacy_unmanaged']
    );

    assert.equal(expPilotCur.raterProvenance.raters.length, 1);
    assert.equal(expPilotCur.raterProvenance.raters[0].raterId, pilotRater.credential.id);
    assert.equal(
      expPilotCur.raterProvenance.scopeSummaries.find((s) => s.scope === 'math')?.policyStatus,
      'credential_policy_active_incomplete'
    );

    assert.equal(sdFormal.raterProvenance.school.anonymized, true);
    assert.equal(sdFormal.raterProvenance.school.raters.length, 2);
    assert.equal(sdFormal.raterProvenance.school.authenticatedRatings.length, 4);
    assert.ok(sdFormal.raterProvenance.school.scopeSummaries.some((s) => s.protocolFingerprint === oldFingerprint && s.policyStatus === 'legacy_unmanaged'));
    assert.ok(sdFormal.raterProvenance.school.scopeSummaries.some((s) => s.protocolFingerprint === currentProtocol.fingerprint && s.scope === 'math' && s.policyStatus === 'credential_policy_completed'));
    const formalDonePacket = sdFormal.participants.find((p) => p.member.id === 'run-formal-done');
    assert.equal(formalDonePacket.tables.three_arm_authenticated_ratings.length, 4);
    assert.equal(formalDonePacket.raterProvenance.anonymized, true);

    assert.equal(sdPilot.raterProvenance.school.raters.length, 1);
    assert.equal(sdPilot.raterProvenance.school.raters[0].cohort, 'human_pilot');
    assert.equal(sdPilot.raterProvenance.school.authenticatedRatings.length, 0);
    assert.equal(sdPilot.raterProvenance.school.scopeSummaries.find((s) => s.scope === 'math')?.policyStatus, 'credential_policy_active_incomplete');

    // Revoke formalA and re-issue with narrower ['regulation'] scope ONLY:
    // new queue hides 'math', yet completed historical 'math' dual-rating stays completed in BOTH exports!
    ok(await api('admin/three-arm/raters/revoke', admin, { id: formalA.credential.id }), 'revoke formalA');
    const narrowedA = ok(await api('admin/three-arm/raters', admin, {
      name: secretTeacherA,
      cohort: 'formal',
      fingerprint: currentProtocol.fingerprint,
      scopes: ['regulation']
    }), 'reissue narrower regulation-only credential');
    const narrowedQueue = ok(await api('three-arm-rater/queue', narrowedA.token), 'narrowed queue');
    assert(narrowedQueue.items.every((item) => item.scope === 'regulation'), 'reissued regulation-only token must only see regulation scope');
    const expFormalAfterNarrow = ok(await api(`admin/three-arm/export?mode=formal&fingerprint=${currentProtocol.fingerprint}`, admin), 'export after narrowing');
    assert.deepEqual(
      expFormalAfterNarrow.raterProvenance.scopeSummaries.map((s) => `${s.scope}:${s.policyStatus}`).sort(),
      ['math:credential_policy_completed', 'regulation:credential_policy_completed']
    );
    const sdFormalAfterNarrow = (await api('admin/study-data/export?cohort=formal', admin)).json;
    assert.equal(
      sdFormalAfterNarrow.raterProvenance.school.scopeSummaries.find((s) => s.protocolFingerprint === currentProtocol.fingerprint && s.scope === 'math')?.policyStatus,
      'credential_policy_completed'
    );

    console.log('PASS scoped anonymized rater provenance & policy isolation across both research export paths');
  } finally {
    if (browser) await browser.close();
    await stopServer();
    fs.closeSync(logFd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});
