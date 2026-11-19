'use strict';
const assert = require('node:assert/strict');
(async () => {
  const SQL = await require('sql.js')(), database = new SQL.Database();
  database.run('CREATE TABLE three_arm_protocols(id TEXT,document TEXT);CREATE TABLE three_arm_runs(id TEXT,mode TEXT,arm TEXT,study_id TEXT,document TEXT);CREATE TABLE three_arm_records(run_id TEXT,kind TEXT,slot TEXT,document TEXT);CREATE TABLE quiz_results(id TEXT,user_id TEXT,question_id TEXT,phase TEXT,question_type TEXT,response TEXT);CREATE TABLE events(user_id TEXT,payload TEXT)');
  const privateBody = 'DO_NOT_SEND_RAW_BODY_' + 'x'.repeat(100000);
  const protocol = { id: 'current', fingerprint: 'current-fingerprint', instruments: { body: privateBody } };
  database.run('INSERT INTO three_arm_protocols VALUES(?,?)', [protocol.id, JSON.stringify(protocol)]);
  for (let i = 0; i < 98; i++) {
    const id = 'synthetic-' + i;
    database.run('INSERT INTO three_arm_runs VALUES(?,?,?,?,?)', [id, 'preview', 'B', protocol.id, JSON.stringify({ protocolFingerprint: protocol.fingerprint, ownerId: 'PRIVATE_OWNER', createdAt: '2026-11-16', status: 'active', runtimeManifest: privateBody })]);
    database.run('INSERT INTO three_arm_records VALUES(?,?,?,?)', [id, 'survey', 'final', JSON.stringify({ answers: { scenario_timing: privateBody } })]);
    database.run('INSERT INTO quiz_results VALUES(?,?,?,?,?,?)', ['answer-' + i, id, 'question', 'post', 'short_answer', privateBody]);
    database.run('INSERT INTO events VALUES(?,?)', [id, privateBody]);
  }
  database.run('INSERT INTO quiz_results VALUES(?,?,?,?,?,?)', ['unrelated', 'ordinary-user', 'question', 'post', 'short_answer', privateBody]);
  const queries = [], tracked = { prepare(query) { queries.push(query); return database.prepare(query); } };
  const started = performance.now(), catalog = require('../lib/admin-study-catalog').build(tracked, protocol), elapsedMs = performance.now() - started;
  const serialized = JSON.stringify(catalog), bytes = Buffer.byteLength(serialized);
  assert.equal(catalog.runs.length, 98); assert.equal(catalog.mathResponses.length, 98); assert.equal(catalog.finalSurveys.length, 98);
  assert.deepEqual(Object.keys(catalog.protocol), ['id', 'fingerprint']); assert.deepEqual(Object.keys(catalog.protocols[0]), ['id', 'fingerprint']);
  assert(!serialized.includes('DO_NOT_SEND_RAW_BODY_')); assert(!serialized.includes('PRIVATE_OWNER')); assert(!serialized.includes('unrelated'));
  assert(bytes < 60000, '98 runs should be a small navigation response');
  assert(!queries.some(q => /FROM events|SELECT document|response\s+FROM/i.test(q)), 'navigation must not fetch raw bodies');
  console.log(JSON.stringify({ passed: true, runs: 98, catalogBytes: bytes, elapsedMs: Math.round(elapsedMs), excludes: ['raw answers', 'instrument snapshots', 'event bodies', 'owner identity'] }));
})().catch(error => { console.error(error); process.exitCode = 1; });
