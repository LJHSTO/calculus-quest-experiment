'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const sessions = require('../lib/regulation-transfer-session');
const current = require('../lib/assessments/regulation-transfer-r55');
const prior = require('../lib/assessments/regulation-transfer-r54');
const { build } = require('../lib/three-arm-analysis');

function checkEvidence() {
  let cases = 0;
  for (const [id, keyRecords] of [['sensor', ['left', 'right']], ['rule_evidence', ['four', 'five']]]) {
    const choices = current.publicTask(id).evidence.map(option => option.value);
    const plans = choices.flatMap((key, index) => [[key], ...choices.slice(index + 1).map(other => [key, other])]);
    const operations = [[], ...choices.flatMap(key => [[key], ...choices.filter(other => key !== other).map(other => [key, other])])];
    const coverage = selected => selected.filter(key => keyRecords.includes(key)).length;
    for (const plan of plans) {
      const responses = { [id]: { initialReason: plan } };
      const saved = { taskId: id, type: 'initial_attempt_saved', plannedInspections: plan };
      const pending = current.automaticEvidence({ responses, events: [saved] }).behavior[id];
      assert.deepEqual(pending.scores, [coverage(plan), null]);
      assert.equal(pending.planExecution.opened, null);
      assert.equal(pending.planExecution.relation, null);
      for (const opened of operations) {
        const task = current.publicTask(id, 'support', { inspections: opened });
        assert.equal(task.closureBanner, undefined);
        const expected = id === 'sensor' ? (coverage(opened) === 2 ? 'different' : 'insufficient')
          : ['one', 'two', 'three'][2 - coverage(opened)];
        for (const answer of opened.length ? task.inspectionConclusions.map(option => option.value) : [null]) {
          const events = [saved, { taskId: id, type: 'support_action_saved', inspections: opened, inspectionConclusion: answer }];
          const result = current.automaticEvidence({ responses, events }).behavior[id];
          const execution = result.planExecution;
          assert.deepEqual(execution.opened, opened);
          assert.deepEqual(execution.overlap, opened.filter(key => plan.includes(key)));
          assert.equal(execution.changed, [...plan].sort().join() !== [...opened].sort().join());
          assert.equal(execution.directContinue, opened.length === 0);
          assert.deepEqual(result.scores, [coverage(plan), coverage(opened)]);
          assert.deepEqual(result.inspectionJudgment, answer ? { choice: answer, correct: answer === expected } : null);
          cases++;
        }
      }
    }
  }
  return cases;
}

function checkSettings() {
  const examples = {
    pause_case: [[{ D2: 'quiet' }, 0], [{ D2: 'quiet', D4: 'sidebar' }, 1], [{ D1: 'selective', D5: 'ask' }, 1],
      [{ D1: 'cautious', D4: 'sidebar' }, 2], [{ D4: 'sidebar', D5: 'ask' }, 2]],
    impasse_case: [[{ D2: 'boundary' }, 0], [{ D6: 'followup' }, 1], [{ D3: 'example', D6: 'adaptive' }, 1],
      [{ D1: 'selective', D3: 'guided' }, 2], [{ D1: 'standard', D3: 'guided' }, 2]]
  };
  for (const [id, cases] of Object.entries(examples)) {
    const task = current.publicTask(id);
    const events = [{ taskId: id, type: 'scenario_saved' }];
    for (const [configPlan, points] of cases) {
      const response = current.normalizeSubmission(id, {
        choice: 'change', configPlan, reasonChoice: task.reasonOptions[0].value,
        verificationChoice: task.verificationOptions[0].value, evidenceChoice: task.evidenceOptions[0].value
      }, { complete: true });
      assert.equal(response.reasonPreset, task.reasonOptions[0].label);
      assert.deepEqual(current.automaticEvidence({ events, responses: { [id]: response } }).scenarioBreakdown[id], [2, points, 2]);
    }
    const extra = Object.fromEntries(task.dimensions.slice(0, 3).map(d => [d.id, d.options.find(([value]) => value !== task.currentSettings[d.id])[0]]));
    assert.throws(() => current.normalizeSubmission(id, { configPlan: extra }), { status: 400 });
  }
}

async function checkResume() {
  const SQL = await require('sql.js')();
  let database = new SQL.Database();
  let time = Date.parse('2026-12-11T00:00:00Z');
  const runs = Object.fromEntries([prior, current].map(({ version }) => [version, {
    id: version, arm: 'C', status: 'active', mode: 'preview', protocolFingerprint: version, regulationVersion: version
  }]));
  const create = () => sessions.createStore({
    db: { getDbSync: () => database, saveNow() {} }, study: { get: id => runs[id] },
    eligibility: () => ({ eligible: true }), clock: () => time
  });
  let store = create();
  function send(id, action, answers, extra = {}) {
    const state = store.state(id);
    const input = { runId: id, taskId: state.taskId ?? null, phase: state.phase, revision: state.revision || 0,
      requestId: randomUUID(), action, answers, ...extra };
    return store.action(id, input);
  }
  try {
    assert.equal(sessions.version, require('../lib/assessments/regulation-transfer-r65').version);
    for (const id of Object.keys(runs)) {
      send(id, 'start');
      send(id, 'begin');
      send(id, 'next', { initialReason: ['right', 'left'], initialAnswer: 'B' });
      send(id, 'inspect', { inspection: 'outer' });
    }
    const saved = database.export();
    database.close();
    database = new SQL.Database(saved);
    store = create();
    const id = current.version;
    const old = store.state(prior.version);
    assert.equal(old.instrument.inspectionPlanHandoff, undefined);
    assert.equal(old.task.inspectionConclusions, undefined);
    assert.deepEqual(old.draft.inspections, ['outer']);
    send(prior.version, 'inspect', { inspection: 'hint' });
    assert.equal(send(prior.version, 'next').phase, 'check');
    assert.throws(() => send(id, 'next'), { status: 400 });
    assert.throws(() => send(id, 'draft', { initialReason: ['outer'] }), { status: 409 });
    assert.throws(() => send(id, 'skip_inspections'), { status: 400 });
    const first = store.state(id);
    assert.deepEqual(first.draft.initialReason, ['left', 'right']);
    assert.deepEqual(first.draft.inspections, ['outer']);
    send(id, 'draft', { inspectionConclusion: 'same' });
    const second = send(id, 'inspect', { inspection: 'hint' });
    assert.equal(second.draft.inspectionConclusion, undefined);
    assert.equal(second.observationReceipts.length, 2);
    assert.equal(send(id, 'inspect', { inspection: 'hint' }).revision, second.revision);
    assert.throws(() => send(id, 'inspect', { inspection: 'right' }), { status: 400 });
    const receiptId = first.receipt.id;
    assert.throws(() => send(id, 'visible', undefined, { receiptId }), { status: 409 });
    time += 1200;
    for (const receipt of second.observationReceipts) send(id, 'visible', undefined, { receiptId: receipt.id });
    assert.ok(store.state(id).observationReceipts.every(receipt => receipt.visible));
    assert.equal(send(id, 'next', { inspectionConclusion: 'insufficient' }).phase, 'check');
    assert.throws(() => send(id, 'visible', undefined, { receiptId }), { status: 409 });
    const exported = store.exportRecords();
    const latest = exported.sessions.find(session => session.runId === id);
    const legacy = exported.sessions.find(session => session.runId === prior.version);
    assert.deepEqual(legacy.automaticEvidence.behavior.sensor.scores, [2, 1]);
    assert.deepEqual(latest.automaticEvidence.behavior.sensor.scores, [2, 0]);
    assert.equal(latest.events.filter(event => event.type === 'observation_opened').length, 2);
    const raw = structuredClone(latest);
    delete raw.automaticEvidence;
    const analysis = build({
      protocol: { fingerprint: id, regulationVersion: id }, runs: [runs[id]], records: [], tables: {},
      regulationTransfer: { sessions: [raw] }
    }, { mode: 'preview' }).participants[0];
    assert.deepEqual(analysis.regulationInspectionPlans.sensor, {
      planned: ['left', 'right'], opened: ['outer', 'hint'], overlap: [], relation: 'replaced', changed: true, directContinue: false
    });
    assert.deepEqual(analysis.regulationInspectionJudgments.sensor, { choice: 'insufficient', correct: true });
    assert.equal(analysis.regulationInspectionJudgments.rule_evidence, null);
  } finally { database.close(); }
}

async function main() {
  const cases = checkEvidence();
  checkSettings();
  await checkResume();
  console.log(`PASS ${cases} plan, action and judgment combinations, scenario rules, r54/r55 resumption, visibility and analysis replay`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
