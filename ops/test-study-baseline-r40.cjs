'use strict';
const assert = require('node:assert/strict');
const registry = require('../lib/assessments/three-arm-measures-registry');
const prior = require('../lib/assessments/three-arm-measures-r39');
const current = require('../lib/assessments/three-arm-measures-r40');
const baseline = bank => bank.surveys.filter(q => q.time === '前测前');

async function main() {
  assert.deepEqual(baseline(current).map(q => q.code),
    ['B01','B02','B04','B05','B06','B07','B08','B09','B10','B11','B12','B13','B03','B14','B15','B16','B17']);
  assert.deepEqual(current.surveys.filter(q => q.time !== '前测前'), prior.surveys.filter(q => q.time !== '前测前'));
  assert.deepEqual(baseline(registry.forVersion(prior.version)), baseline(prior));
  const SQL = await require('sql.js')(), db = new SQL.Database();
  const database = {getDbSync: () => db, saveNow() {}, upsertUser() {},
    currentLearningGeneration: () => 1, getQuizResultsByUser: () => []};
  const preferences = require('../lib/learner-preferences').createStore({db: database});
  // Exercise the isolated sequence-channel contract against an in-memory database.
  require('../lib/team-test').channel = 'sequence';
  const store = require('../lib/three-arm-study').createStore({db: database, preferences});
  const currentProtocol = store.protocol();
  const oldProtocol = {...currentProtocol, id: 'old-protocol', fingerprint: 'legacy-team-site',
    instruments: prior, measuresVersion: prior.version};
  db.run('INSERT INTO three_arm_protocols VALUES(?,?)', [oldProtocol.id, JSON.stringify(oldProtocol)]);
  function oldRun(id, baselineAt) {
    const run = {id, ownerId: id+'-owner', studyId: oldProtocol.id, studyVersion: currentProtocol.version,
      protocolFingerprint: oldProtocol.fingerprint, mode: 'formal', arm: 'pending', status: 'active',
      dataUse: 'team_test', configuredAt: null, baselineAt};
    db.run('INSERT INTO three_arm_runs VALUES(?,?,?,?,?,?)',
      [id, run.ownerId, run.studyId, run.mode, run.arm, JSON.stringify(run)]);
    return run;
  }
  const done = oldRun('done', '2026-10-01T08:00:00.000Z');
  const original = store.record(done.id, 'survey', 'baseline', {instrumentVersion: prior.version,
    answers: {pa_expect_trigger: 2}});
  store.resolveBound({id: done.ownerId}, done.id, 'assigned');
  assert.equal(store.surveyItems(done.id, 'baseline').length, 11);
  assert.deepEqual(store.submitSurvey(done.id, 'baseline', {answers: {}}), original);
  assert.equal(store.get(done.id).baselineAt, done.baselineAt);
  const pending = oldRun('pending', null);
  store.resolveBound({id: pending.ownerId}, pending.id, 'assigned');
  const questions = store.surveyItems(pending.id, 'baseline');
  assert.equal(questions.length, 17);
  assert(!questions.some(q => q.id === 'pa_expect_trigger'));
  assert.equal(store.surveyItems(pending.id,'final').length, registry.current().surveys.filter(q => q.time === '即时后测后' && q.group==='A B C').length);
  const answers = Object.fromEntries(questions.map(q => [q.id,1]));
  const revised=registry.current();
  answers.pa_experience = 4;
  assert.throws(() => store.submitSurvey(pending.id, 'baseline', {instrumentVersion: prior.version,answers}), /已更新/);
  for (const wrong of [0,6,'na','unknown']) {
    assert.throws(() => store.submitSurvey(pending.id,'baseline',{answers:{...answers,prior_trust_goal:wrong}}));
  }
  assert.throws(() => store.submitSurvey(pending.id,'baseline',{answers:{...answers,ai_experience:2,pa_experience:null}}));
  const receipt = JSON.parse(JSON.stringify(store.submitSurvey(pending.id,'baseline',{instrumentVersion:revised.version,answers})));
  assert.equal(receipt.instrumentVersion, revised.version);
  assert.equal(receipt.items.length, 17);
  assert.equal(receipt.answers.pa_experience, null);
  assert.equal(receipt.answers.prior_trust_goal, 1);
  assert.equal(store.get(pending.id).studyId, oldProtocol.id);
  assert.deepEqual(store.submitSurvey(pending.id,'baseline',{answers:{}}),receipt);
  db.close();
  console.log('Baseline edition, 17 items, conditional skip, revised response options, atomic survey receipt, and archived r39 replay verified.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
