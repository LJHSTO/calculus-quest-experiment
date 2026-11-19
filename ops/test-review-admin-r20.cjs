'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const registry = require('../lib/assessments/functions-limits-registry');
const measures = require('../lib/assessments/three-arm-design-v1');
const catalogue = require('../lib/flow-test-materials');
const analysis = require('../lib/three-arm-analysis');
const hash = x => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function main() {
  const route = registry.routeFor(require('../data/multi-scene-learning-route.json'));
  const protocol = { fingerprint: 'current', primaryOutcome: 'behavior_12', instruments: measures, measuresVersion: measures.version };
  const materials = catalogue.build({ route, protocol });
  assert.equal(materials.counts.currentMathItems, 50);
  assert.equal(materials.sections.find(s => s.id === 'targeted-checks').items.length, 48);
  assert.equal(materials.sections.find(s => s.id === 'support-checks').items.length, 48);
  const currentMeasures = require('../lib/assessments/three-arm-measures-registry').current();
  assert.equal(materials.sections.find(s => s.id === 'baseline-survey').items.length, currentMeasures.surveys.filter(q => q.time === '前测前').length);
  assert.equal(materials.sections.find(s => s.id === 'final-survey').items.length, currentMeasures.surveys.filter(q => q.time === '即时后测后').length);
  const SQL = await require('sql.js')(), database = new SQL.Database();
  const run = { id: 'run-B', mode: 'formal', arm: 'B', protocolFingerprint: 'current', assessmentVersion: registry.version, assessmentOrder: 'XY', regulationVersion: require('../lib/assessments/regulation-transfer-r11').version, delayedVersion: registry.delayedVersion(registry.version) };
  const questions = registry.forVersion().questions('post', 'Y');
  const quiz = questions.map((q, i) => ({ id: 'row-' + i, user_id: run.id, question_id: q.id, question_type: q.type, phase: 'post', learning_generation: 1,
    response: q.type === 'short_answer' ? '合成回答：我用具体条件说明。' : '__unknown__', score: 0, max_score: q.points, status: q.type === 'short_answer' ? 'pending_review' : 'incorrect', is_correct: q.type === 'short_answer' ? -1 : 0,
    research_context_json: JSON.stringify({ instrumentVersion: q.instrumentVersion, questionDigest: hash(q) }) }));
  const db = { getDbSync: () => database, saveNow() {}, getQuizResultsByUser: id => id === run.id ? quiz : [] };
  const study = { get: id => id === run.id ? run : null };
  const math = require('../lib/study-math-rating').createStore({ db, study });
  for (const q of questions.filter(q => q.type === 'short_answer')) {
    const row = quiz.find(r => r.question_id === q.id), packet = math.packet(run.id, row.id), input = { runId: run.id, recordId: row.id, responseFingerprint: packet.responseFingerprint, scores: [0, 0, 0, 0] };
    assert.throws(() => math.finalize({ ...input, reviewer: 'reviewer', confirmed: true }), /两份/);
    math.rate({ ...input, rater: 'rater1' }); math.rate({ ...input, rater: 'rater2' });
    const frozen = math.finalize({ ...input, reviewer: 'reviewer', confirmed: true }); assert.equal(frozen.score, 0);
    assert.throws(() => math.rate({ ...input, scores: [1, 0, 0, 0], rater: 'rater1' }), /覆盖/);
    assert.throws(() => math.finalize({ ...input, scores: [1, 0, 0, 0], reviewer: 'reviewer', confirmed: true }), /覆盖/);
  }
  const regulation = require('../lib/regulation-transfer-session').createStore({ db, study }); regulation.exportRecords();
  const responses = Object.fromEntries(['sensor', 'junction', 'pause_case', 'worked_example_case'].map(id => [id, { reason: '合成有效回答' }]));
  database.run('INSERT INTO regulation_transfer_sessions VALUES(?,?)', [run.id, JSON.stringify({ runId: run.id, status: 'submitted', instrumentVersion: run.regulationVersion, responses, events: [], receipts: [], requests: [] })]);
  const scores = Object.fromEntries(Object.keys(responses).map(id => [id, [0, 0, 0]]));
  assert.throws(() => regulation.finalize(run.id, { scores, reviewer: 'lead', confirmed: true }), /两位/);
  regulation.rate(run.id, { scores, rater: 'first' }); regulation.rate(run.id, { scores, rater: 'second' });
  assert.equal(regulation.finalize(run.id, { scores, reviewer: 'lead', confirmed: true }).behaviorScore, 0);
  const baselineAnswers = Object.fromEntries(measures.surveys.filter(q => q.time === '前测前').map(q => [q.id, q.type === 'text' ? '' : q.type === 'choice' ? 1 : 3]));
  const finalAnswers = Object.fromEntries(measures.surveys.filter(q => q.time === '即时后测后').map(q => [q.id, q.type === 'text' ? '' : 3])); finalAnswers.agent_trust = 'na';
  const bundle = { protocol, protocols: [protocol], runs: [run, { ...run, id: 'missing-C', arm: 'C' }, { ...run, id: 'preview', mode: 'preview' }, { ...run, id: 'old', protocolFingerprint: 'old' }],
    records: [{ run_id: run.id, kind: 'survey', slot: 'baseline', document: { instrumentVersion: protocol.measuresVersion, answers: baselineAnswers } }, { run_id: run.id, kind: 'survey', slot: 'final', document: { instrumentVersion: protocol.measuresVersion, answers: finalAnswers } }],
    tables: { quiz_results: quiz, proactive_outcome_attempts: [{ user_id: run.id, stage: 'retention', instrument_version: run.delayedVersion, score_complete: 1, score: 0 }, { user_id: run.id, stage: 'transfer', instrument_version: run.delayedVersion, score_complete: 0, score: 0 }] },
    mathRatings: math.exportRecords(), regulationTransfer: regulation.exportRecords() };
  const report = analysis.build(bundle);
  assert.equal(report.participants.length, 2, '体验及不同协议不得混入正式分析');
  assert.equal(report.participants[0].behaviorScore, 0, '已冻结真实零分保留');
  assert.equal(report.participants[1].behaviorScore, null, '没有测量不记零分');
  assert.equal(report.participants[0].postScore, 0, 'AI待评不妨碍独立人工冻结分数');
  assert.equal(report.participants[0].postCandidateTotal, null, 'AI候选分仍待评分');
  assert.equal(report.participants[0].postScoreState, 'human_final_complete');
  assert.equal(report.participants[0].postCandidateScoreState, 'missing_or_unverified');
  assert(!report.participants[0].qualityFlags.includes('后测缺失或需核对'));
  assert.equal(report.participants[0].retentionScore, 0); assert.equal(report.participants[0].transferScore, null);
  assert.equal(report.surveyRows.find(r => r.runId === run.id && r.itemId === 'agent_trust').responseState, 'not_applicable');
  assert.equal(report.groups.find(g => g.arm === 'C').metrics.behaviorScore.missing, 1);
  assert.equal(report.analysisPlan.primaryContrast, 'B - C');
  quiz.find(r => r.question_type === 'short_answer').response = '作答已改变';
  assert.equal(analysis.build(bundle).participants[0].postScore, null, '原作答变化后旧终评分失效');
  if (process.env.STUDENT_UX_BASE_URL) {
    const base = process.env.STUDENT_UX_BASE_URL;
    for (const route of ['/flow-test', '/api/admin/auth/status', '/api/course/flow-test-materials', '/teacher-review/experiment-review.html', '/teacher-review/materials-review.html', '/api/admin/three-arm/analysis']) {
      const response = await fetch(base + route); assert.equal(response.status, 200, route);
      if (route === '/api/admin/auth/status') assert.equal((await response.json()).data.localBypass, true);
    }
    assert.equal((await fetch(base + '/api/course/flow-test-materials', { headers: { Origin: 'https://outside.example' } })).status, 403);
    assert.equal((await fetch(base + '/teacher-review/materials-review.html', { headers: { Origin: 'https://outside.example' } })).status, 403);
  }
  console.log('review/admin r20: registered material coverage, two-rater freeze, immutable provenance, missing vs zero, protocol/mode isolation, survey NA and local access passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
