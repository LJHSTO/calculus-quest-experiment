'use strict';
const assert = require('node:assert/strict');
const { createStore } = require('../lib/three-arm-study');
const { build } = require('../lib/three-arm-analysis');
(async () => {
  const SQL = await require('sql.js')(), database = new SQL.Database();
  const db = { getDbSync: () => database, saveNow() {} };
  let release = 'synthetic-release-one';
  const study = createStore({ db, preferences: {}, runtimeManifest: () => ({ version: release }) });
  // The analysis endpoint calls exportData directly: no preceding page visit,
  // protocol(), or study state request is allowed to initialize this fixture.
  const first = study.exportData();
  assert.equal(first.protocols.length, 1);
  assert(first.protocols.some(p => p.fingerprint === first.protocol.fingerprint));
  assert.equal(build(first).counts.assigned, 0, 'first-ever empty analysis must work');
  const approved = study.approveBaseline({ reviewer: 'synthetic-reviewer', confirmed: true });
  release = 'synthetic-release-two';
  const upgraded = study.exportData();
  assert.equal(upgraded.protocols.length, 2, 'first export after a release retains both versions');
  assert.notEqual(upgraded.protocol.fingerprint, first.protocol.fingerprint);
  assert.equal(upgraded.protocol.teacherReview.status, 'pending', 'a new release cannot inherit approval');
  assert.deepEqual(upgraded.protocols.find(p => p.fingerprint === first.protocol.fingerprint), approved, 'historical protocol is unchanged');
  assert.equal(build(upgraded).counts.assigned, 0, 'first analysis after version change must work');
  assert.equal(build(upgraded, { protocolFingerprint: first.protocol.fingerprint }).counts.assigned, 0);
  assert(upgraded.instrumentsByVersion[upgraded.protocol.measuresVersion].some(item => item.protocolFingerprint === upgraded.protocol.fingerprint), 'instrument archive includes current snapshot');
  assert.throws(() => build(upgraded, { protocolFingerprint: 'unknown-version' }), error => error.status === 404, 'unknown versions remain rejected');
  assert.equal(study.exportData().protocols.length, 2, 'repeat reads do not duplicate versions');
  if (process.env.STUDENT_UX_BASE_URL) {
    const response = await fetch(process.env.STUDENT_UX_BASE_URL + '/api/admin/three-arm/analysis');
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(payload.data.counts.assigned, 0);
    const rejected = await fetch(process.env.STUDENT_UX_BASE_URL + '/api/admin/three-arm/analysis?fingerprint=unknown-version');
    assert.equal(rejected.status, 404);
  }
  console.log('r24 首次分析导出通过：空库首次成功、升级首次成功、旧快照和审阅状态保留、未知版本仍拒绝。');
})().catch(error => { console.error(error); process.exitCode = 1; });
