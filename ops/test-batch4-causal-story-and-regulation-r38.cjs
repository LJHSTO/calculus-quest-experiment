'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { chromium, devices } = require('playwright-core');
const initSql = require('sql.js');
const r38 = require('../lib/assessments/regulation-transfer-r38');
const r48 = require('../lib/assessments/regulation-transfer-r48');
const r49 = require('../lib/assessments/regulation-transfer-r49');
const r50 = require('../lib/assessments/regulation-transfer-r50');
const r51 = require('../lib/assessments/regulation-transfer-r51');
const instrument = require('../lib/assessments/regulation-transfer-r65');
const previous = require('../lib/assessments/regulation-transfer-r37');
const core = require('../app/shared/core-learning-task');
const optionOrder = require('../lib/assessment-option-order');
const exploration = require('../resources/open-maic/主动探索证据/exploration-model');
const { deriveStudyProcessMetrics } = require('../lib/research/process-metrics');
const { build } = require('../lib/three-arm-analysis');

const root = path.join(__dirname, '..');
const point = 'GH-01-K01', other = 'GH-01-K02';
const forbidden = 'BATCH4_PRIVATE_MATH_RESPONSE_737';
const baseTime = Date.now() - 3600000;
const iso = offset => new Date(baseTime + offset).toISOString();
const button = (host, name) => host.getByRole('button', { name, exact: true });
const scenarioAnswers = {
  pause_case: { evidenceChoice: 'independent_and_crowded', choice: 'change', configPlan: { D4: 'sidebar', D1: 'selective' }, verificationChoice: 'independent_and_visible', reason: '小林已有独立读图能力，把帮助移到右侧并留一次自查机会。', verification: '收起提示后独立读一张新图，同时查看图面空间。' },
  impasse_case: { evidenceChoice: 'repeated_after_hint', choice: 'change', configPlan: { D3: 'guided', D6: 'adaptive' }, verificationChoice: 'independent_and_unstuck', reason: '简短提示后仍混淆，请用小步骤并保留追问入口。', verification: '用新题检查能否独立说明两侧趋近，并观察原来的卡点。' }
};

function scoreCases() {
  assert.deepEqual(r38.taskOrder, ['sensor', 'rule_evidence', 'pause_case', 'impasse_case']);
  for (const id of r38.taskOrder.slice(0, 2)) for (const phase of ['attempt', 'support', 'check', 'reflect']) {
    assert.deepEqual(r38.publicTask(id, phase), { ...previous.publicTask(id, phase), instrumentVersion: r38.version });
  }
  assert.equal(previous.taskOrder.length, 3);
  assert.throws(() => previous.normalizeSubmission('pause_case', scenarioAnswers.pause_case));
  const events = Object.keys(scenarioAnswers).map(taskId => ({ type: 'scenario_saved', taskId }));
  const assess = (pause, impasse) => r38.automaticEvidence({ events, responses: {
    pause_case: { ...scenarioAnswers.pause_case, ...pause }, impasse_case: { ...scenarioAnswers.impasse_case, ...impasse }
  } });
  assert.equal(assess().scenarioAutoScore, 12);
  assert.deepEqual(assess({ evidenceChoice: 'first_error', configPlan: { D1: 'cautious', D5: 'ask' }, verificationChoice: 'reminder_count' },
    { evidenceChoice: 'missed_check', configPlan: { D6: 'followup' }, verificationChoice: 'likes_explanation' }).scenarioBreakdown,
  { pause_case: [1, 1, 1], impasse_case: [1, 1, 1] });
  assert.equal(assess({ evidenceChoice: 'chart_type', choice: 'keep', verificationChoice: 'axis_titles' },
    { evidenceChoice: 'lesson_topic', configPlan: { D4: 'inline' }, verificationChoice: 'plot_colors' }).scenarioAutoScore, 0);
  assert.equal(r38.automaticEvidence({ responses: scenarioAnswers, events: [] }).scenarioAutoScore, null);
  for (const id of Object.keys(scenarioAnswers)) {
    const task = r38.publicTask(id);
    for (const key of ['evidenceOptions', 'verificationOptions']) {
      const orders = Array.from({ length: 12 }, (_, i) => optionOrder.orderedOptions({ id: `r38-fixture-${i}`, optionOrderRandomized: true }, `${id}-attempt-${key}`, task[key]).map(option => option.value).join(','));
      assert.ok(new Set(orders).size > 2);
    }
  }
  const scenarioSession = { responses: scenarioAnswers, events };
  assert.deepEqual(r49.automaticEvidence(scenarioSession), r38.automaticEvidence(scenarioSession));
  for (const [id, answer] of Object.entries(scenarioAnswers)) {
    const { verification, ...single } = answer;
    assert.throws(() => r38.normalizeSubmission(id, single, { complete: true }));
    assert.deepEqual(r49.normalizeSubmission(id, single, { complete: true }), { ...single, verification: '' });
    for (const configPlan of [{}, { D4: r38.publicTask(id).currentSettings.D4 }, { D1: 'standard', D3: 'example', D6: 'followup' }]) {
      assert.throws(() => r49.normalizeSubmission(id, { ...single, configPlan }, { complete: true }));
    }
    for (const key of ['currentSettings', 'evidenceOptions', 'verificationOptions']) {
      assert.deepEqual(r49.publicTask(id)[key], r38.publicTask(id)[key]);
    }
  }
  for (const [id, initial, initialReason, check, cases] of [
    ['sensor', 'B', 'A', 'C', [[[], 0], [['left'], 1], [['hint'], 1], [['left', 'right'], 2]]],
    ['rule_evidence', 'B', 'D', 'D', [[[], 1], [['three'], 1], [['hint'], 1], [['four'], 2]]]
  ]) {
    assert.equal(r49.gradeMath(id, 'initial', initial).correct, true);
    assert.equal(r49.gradeMath(id, 'check', check).correct, true);
    const responses = { [id]: { initialAnswer: initial, initialReason } };
    for (const [inspections, score] of cases) {
      const session = { responses, events: [{ type: 'initial_attempt_saved', taskId: id }, { type: 'support_action_saved', taskId: id, inspections }] };
      assert.deepEqual(r49.automaticEvidence(session).behavior[id].scores, [2, score]);
      if (id === 'sensor' && !inspections.length) assert.deepEqual(r38.automaticEvidence(session).behavior[id].scores, [2, 2]);
    }
    assert.deepEqual(r49.automaticEvidence({ responses, events: [] }).behavior[id].scores, [null, null]);
  }
  assert.equal(r49.mathSummary({ sensor: { initial: 'B', check: 'C' }, rule_evidence: { initial: 'B', check: 'D' } }).score, 4);
  assert.equal(r49.summarizeRatings({ sensor: [2, 2, 2], rule_evidence: [2, 2, 2] }).behaviorScore, 12);
}

function scoreR50() {
  assert.deepEqual(r50.taskOrder, r49.taskOrder);
  for (const [id, evidence, probes, alternatives] of [
    ['sensor', 'A', ['left', 'right'], [['hint'], ['outer']]],
    ['rule_evidence', 'D', ['near_right', 'four'], [['four'], ['left_near', 'three']]]
  ]) {
    const support = r50.publicTask(id, 'support');
    const codeList = ['A', 'B', 'C', 'D'];
    assert.equal(support.maxInspections, 2);
    assert.equal(support.actions.length, 4);
    assert.equal(r49.publicTask(id, 'support').maxInspections, undefined);
    for (const phase of ['attempt', 'check']) assert.deepEqual(r50.publicTask(id, phase).question.options.map(o => o.value), codeList);
    assert.deepEqual(r50.publicTask(id, 'reflect').decisions.map(o => o.value), codeList);
    assert.equal(r50.publicTask(id, 'support', { inspections: probes.slice(0, 1) }).closureBanner, undefined);
    assert.ok(r50.publicTask(id, 'support', { inspections: probes }).closureBanner);
    assert.deepEqual(r50.normalizeSubmission(id, {initialAnswer: 'D', checkAnswer: 'A', reflectionDecision: 'D'}), {initialAnswer: 'D', checkAnswer: 'A', reflectionDecision: 'D'});
    assert.throws(() => r50.normalizeSubmission(id, {initialAnswer: 'E'}), {status: 400});
    const responses = { [id]: { initialReason: evidence, initialAnswer: 'B' } };
    for (const [inspections, score] of [[[], 0], [probes, 2], [alternatives[0], 1], [alternatives[1], 0]]) {
      const events = [{ taskId: id, type: 'initial_attempt_saved' }, { taskId: id, type: 'support_action_saved', inspections }];
      assert.deepEqual(r50.automaticEvidence({ responses, events }).behavior[id].scores, [2, score]);
    }
  }
  for (const [id, zeroEvidence, zeroVerification] of [
    ['pause_case', 'hint_too_shallow', 'panel_dwell_time'], ['impasse_case', 'sidebar_attention_split', 'faster_click_rate']
  ]) {
    const task = r50.publicTask(id);
    assert.equal(task.evidenceOptions.length, 4);
    assert.equal(task.verificationOptions.length, 4);
    assert.equal(task.causalEpisode.length, 3);
    assert.throws(() => r50.normalizeSubmission(id, { evidenceChoice: 'chart_type' }), {status: 400});
    const responses = { [id]: { ...scenarioAnswers[id], evidenceChoice: zeroEvidence, verificationChoice: zeroVerification } };
    const events = [{ taskId: id, type: 'scenario_saved' }];
    assert.deepEqual(r50.automaticEvidence({ responses, events }).scenarioBreakdown[id], [0, 2, 0]);
  }
}

function verifyStructuredRationales() {
  for (const [id, answer, choice, text] of [
    ['sensor', { initialAnswer:'B', initialReason:'A', checkAnswer:'C', reflectionDecision:'B' }, 'reflectionReasonChoice', 'reflectionReason'],
    ['rule_evidence', { initialAnswer:'B', initialReason:'D', checkAnswer:'D', reflectionDecision:'A' }, 'reflectionReasonChoice', 'reflectionReason'],
    ...Object.entries(scenarioAnswers).map(([id, { reason, ...answer }]) => [id, answer, 'reasonChoice', 'reason'])
  ]) {
    const task = r51.publicTask(id, choice === 'reasonChoice' ? 'attempt' : 'reflect');
    const [preset] = task.reasonOptions;
    assert.equal(task.reasonOptions.length, 4);
    assert.equal(r51.normalizeSubmission(id, { ...answer, [choice]: preset.value }, { complete:true })[text], preset.label);
    assert.throws(() => r51.normalizeSubmission(id, { ...answer, [choice]:'custom', [text]:'  ' }, { complete:true }), { status:400 });
    for (const mode of [{}, { [choice]:preset.value }, { [choice]:'custom' }]) {
      assert.equal(r51.normalizeSubmission(id, { ...answer, ...mode, [text]:'  自填内容  ' }, { complete:true })[text], '自填内容');
    }
  }
}

async function historicalSessions() {
  const SQL = await initSql(), database = new SQL.Database();
  try {
    // The same database dispatches each session to the instrument the run originally received.
    const runs = Object.fromEntries([r38, r48, r49, r50, r51].map(item => [item.version, { id: item.version, regulationVersion: item.version, mode: 'preview', arm: 'B' }]));
    const store = require('../lib/regulation-transfer-session').createStore({
      db: { getDbSync: () => database, saveNow() {} },
      study: { get: id => runs[id] }, eligibility: () => ({ eligible: true })
    });
    for (const version of Object.keys(runs)) {
      let session = store.state(version);
      const send = (action, answers) => {
        session = store.action(version, {
          runId: version, revision: session.revision || 0, requestId: randomUUID(),
          taskId: session.taskId ?? null, phase: session.phase, action, answers
        });
      };
      send('start');
      send('begin');
      for (const [initialReason, checkAnswer, correct, incorrect] of [['A', 'C', 'B', 'A'], ['D', 'D', 'A', 'B']]) {
        send('next', { initialAnswer: 'B', initialReason });
        send('next');
        const sandbox = [r49.version, r50.version, r51.version].includes(version);
        const answer = sandbox ? 'A' : checkAnswer;
        const label = session.task.question.options.find(option => option.value === answer).label;
        send('draft', { checkAnswer: answer });
        assert.equal(session.task.previousCheck, undefined);
        send('next');
        if (sandbox) {
          assert.equal(session.task.checkFeedback, undefined);
          assert.deepEqual(session.task.previousCheck, { answer, label });
        } else {
          assert.equal(session.task.previousCheck, undefined);
          assert.equal(session.task.checkFeedback.correct, true);
        }
        send('update', { reflectionDecision: incorrect });
        if (version === r38.version) {
          assert.throws(() => send('draft', { reflectionDecision: correct }), /请点击要执行的操作/);
          assert.throws(() => send('update', { reflectionDecision: correct }));
          send('next', { reflectionReason: '保留刚才已经执行的决定。' });
        } else {
          send('update', { reflectionDecision: correct });
          send('next', { reflectionDecision: correct, reflectionReason: '根据新数据更新决定。' });
        }
      }
      for (const response of Object.values(scenarioAnswers)) {
        const { verification, ...oneSentence } = response;
        if (version === r38.version) assert.throws(() => send('next', oneSentence));
        send('next', version === r38.version ? response : oneSentence);
      }
      send('finish');
      const packet = store.ratingPacket(version);
      assert.equal(packet.automaticEvidence.scenarioAutoScore, 12);
      assert.equal(packet.responses.pause_case.verification, version === r38.version ? scenarioAnswers.pause_case.verification : '');
      assert.equal(packet.events.filter(event => event.type === 'update_executed').length, version === r38.version ? 2 : 4);
      const protocol = { fingerprint: version, regulationVersion: version };
      // Recompute from historical raw records without a cached automatic score.
      const rawSession = database.exec('SELECT document FROM regulation_transfer_sessions')[0].values
        .map(([document]) => JSON.parse(document)).find(record => record.runId === version);
      delete rawSession.automaticEvidence;
      const analysis = build({
        protocol, runs: [{ ...runs[version], protocolFingerprint: version }], records: [], tables: {},
        regulationTransfer: { sessions: [rawSession] }
      }, { mode: 'preview' });
      assert.equal(analysis.participants[0].scenarioAutoScore, 12);
      assert.deepEqual(analysis.participants[0].scenarioAutoBreakdown, { pause_case: [2, 2, 2], impasse_case: [2, 2, 2] });
    }
  } finally { database.close(); }
}

function fixtures() {
  function event(offset, type, data, scope = point, source = 'test') {
    return { id: randomUUID(), created_at: iso(offset), payload: { eventType: type, unitId: scope, source, data } };
  }
  function attempt(offset, output) {
    const data = { core_scene_version: core.originalVersion, resource_id: `${point}:game`, knowledge_point_id: point,
      scene_type: 'game', independent: false, attempt_id: randomUUID(), evidence_scope: 'openmaic_game_attempt',
      feedback_version: 'openmaic-games-20261102-v1', parameters: { task: 'outputs', round: 0, values: [2, 5, output] }, privateResponse: forbidden };
    assert.equal(core.verifyOriginalEvent(point, data, 'courseware_challenge_result').correct, output === 7);
    return event(offset, 'courseware_challenge_result', data);
  }
  const cycle = { id: randomUUID(), generation: 1, scope: point, sceneType: 'game', profileRevision: 1, revision: 4,
    status: 'closed', initiation: 'agent_initiated_confirmation', errorFocus: 'concept', rounds: 2, createdAt: iso(2000), updatedAt: iso(3200),
    confirmedAt: iso(2200), inquiry: { response: 'step', responseAt: iso(2200), exposure: { at: iso(2100) }, boundary: true },
    plan: { knowledgeScaffoldLevel: 'L2' }, offeredAt: iso(2250), exposure: { at: iso(2300) }, content: { message: forbidden },
    checkResult: { correct: true, status: 'correct', at: iso(3200), checkId: 'check-fixture', prompt: forbidden, responseLabel: forbidden } };
  const decline = { id: randomUUID(), generation: 1, scope: other, sceneType: 'slide', profileRevision: 2, revision: 3,
    status: 'closed', initiation: 'agent_initiated_confirmation', errorFocus: 'dwell', rounds: 0, createdAt: iso(6000), updatedAt: iso(6200),
    closeReason: 'student_declined', inquiry: { response: 'none', responseAt: iso(6200), exposure: { at: iso(6100) } } };
  const predictions = [event(2350, 'predicted_question_shown', { impressionId: 'p1', signalFamily: 'task', index: 0 }),
    event(2360, 'predicted_question_shown', { impressionId: 'p1', signalFamily: 'task', index: 1 }),
    event(2410, 'predicted_question_clicked', { impressionId: 'p1', signalFamily: 'task', index: 1 }),
    event(2420, 'predicted_question_clicked', { impressionId: 'p1', signalFamily: 'task', index: 1 }),
    event(2440, 'predicted_question_shown', { impressionId: 'p2', signalFamily: 'reading', index: 0 })];
  const probeData = { cycleId: cycle.id, round: 2 };
  const events = [attempt(1000, 6), ...predictions, event(2500, 'counterexample_probe_triggered', probeData),
    event(2700, 'counterexample_probe_completed', probeData), attempt(2800, 7)];
  const quizResults = [[1500, point, 0], [6500, other, 1], [9000, other, 0]].map(([offset, scope, correct], i) => ({
    id: randomUUID(), unit_id: `${scope}-formative`, question_id: `batch4-q${i}`, phase: 'formative', is_correct: correct, created_at: iso(offset)
  }));
  const configurations = [{ revision: 1, at: iso(0), window: 'common_baseline' },
    { revision: 2, at: iso(5000), window: 'first_lesson_calibration' }, { revision: 3, at: iso(11000), window: 'final_review_configuration' }];
  const records = [{ kind: 'review', slot: 'S1', document: { decision: 'keep', at: iso(8000) } }];
  const cycles = [cycle, decline].map(c => ({ id: c.id, scope: c.scope, generation: c.generation, payload_json: JSON.stringify(c) }));
  return { events, cycles, quizResults, configurations, records };
}

function verifyMetrics(actual) {
  assert.deepEqual([actual.proactiveCtr.shown, actual.proactiveCtr.accepted, actual.proactiveCtr.rate], [2, 1, 0.5]);
  assert.equal(actual.proactiveCtr.byErrorFocus.concept.rate, 1);
  assert.equal(actual.proactiveCtr.byErrorFocus.dwell.declineRate, 1);
  assert.equal(actual.proactiveCtr.byErrorFocus.enrichment.rate, null);
  assert.deepEqual([actual.predictedQuestionCtr.shown, actual.predictedQuestionCtr.clicked, actual.predictedQuestionCtr.bySignalFamily.task.rate], [3, 1, 0.5]);
  assert.deepEqual(actual.counterexampleProbeRate, { triggered: 1, completed: 1, rate: 1 });
  assert.deepEqual(actual.helpResolutionTimeMs, { opportunities: 2, samples: 1, meanMs: 600, medianMs: 600 });
  const [first, middle, final] = actual.postCalibrationGainScore;
  assert.deepEqual([first.window, first.gainScore, first.interruptionDeclineRateDelta], ['first_lesson_calibration', 0.5, 1]);
  assert.deepEqual([middle.window, middle.action, middle.gainScore], ['stage_review_configuration', 'keep', -1]);
  assert.deepEqual([final.window, final.gainScore, final.post.attempts], ['final_review_configuration', null, 0]);
}

function metricsFixture() {
  const data = fixtures();
  verifyMetrics(deriveStudyProcessMetrics(data));
  const reasoning = exploration.reasoningMetrics(data.events.map(row => ({ type: row.payload.eventType, data: row.payload.data, scope: row.payload.unitId })));
  assert.equal(reasoning.predictedQuestionCtr.bySignalFamily.reading.rate, 0);
  assert.equal(reasoning.counterexampleProbeRate.rate, 1);
  const orphan = deriveStudyProcessMetrics({ events: data.events.filter(row => row.payload.eventType.endsWith('clicked') || row.payload.eventType.endsWith('completed')) });
  assert.equal(orphan.predictedQuestionCtr.rate, null);
  assert.equal(orphan.counterexampleProbeRate.completed, 0);
}

function directProcessFixture() {
  const cases = [
    { scope: point, id:'quiz-help', authority:'A1', candidate:'quiz_review', start:1000, accepted:1100, check:1300 },
    { scope: other, id:'cue-help', authority:'A2', candidate:'mastery_enrichment', start:2000, accepted:2300, check:2700 },
    { scope: other, id:'unseen', authority:'A1', candidate:'quiz_review', start:3000 }
  ];
  const decisions = cases.map(row => ({ id:row.id, scope_key:row.scope, candidate_kind:row.candidate }));
  const interventions = cases.map(row => ({ id:row.id, decision_id:row.id, created_at:iso(row.start),
    shown_at:row.accepted?iso(row.start):'', resolved_at:row.accepted?iso(row.accepted):'', resolution:row.accepted?'accepted':'',
    presentation:JSON.stringify({authority:{level:row.authority}}) }));
  const events = cases.filter(row => row.check).map(row => ({ created_at:iso(row.check), payload:{ source:'proactive_policy',
    unitId:row.scope, eventType:'proactive_verification_submitted', data:{ decisionId:row.id, interventionId:row.id, isCorrect:true } } }));
  const actual = deriveStudyProcessMetrics({decisions,interventions,events});
  assert.equal(actual.proactiveCtr.shown, 1);
  assert.equal(actual.proactiveCtr.byErrorFocus.review.accepted, 1);
  assert.deepEqual(actual.helpResolutionTimeMs, { opportunities:2, samples:2, meanMs:300, medianMs:300 });
  const action = fixtures().cycles[0];
  action.payload_json = JSON.stringify({...JSON.parse(action.payload_json),inquiry:{decisionId:'quiz-help',response:'step',responseAt:iso(2200)}});
  const linked = deriveStudyProcessMetrics({cycles:[action],decisions,interventions,events});
  assert.equal(linked.proactiveCtr.shown, 1);
  assert.equal(linked.proactiveCtr.byErrorFocus.concept.accepted, 1);
}

async function seed(file, actors, data) {
  const SQL = await initSql();
  const db = new SQL.Database(fs.readFileSync(file));
  const pref = require('../app/shared/learner-preferences');
  for (const actor of Object.values(actors)) {
    const user = actor.participant.participantId;
    db.run('DELETE FROM learner_preference_history WHERE user_id=?', [user]);
    for (const config of data.configurations) {
      const answers = pref.defaults();
      answers.D1.value = 'selective'; answers.D6.value = 'adaptive';
      const doc = { revision: config.revision, at: config.at, configurationWindow: { kind: config.window }, answers };
      db.run('INSERT INTO learner_preference_history VALUES (?,?,?,?)', [randomUUID(), user, config.at, JSON.stringify(doc)]);
    }
    for (const { kind, slot, document } of data.records) db.run('INSERT INTO three_arm_records VALUES (?,?,?,?,?)', [randomUUID(), user, kind, slot, JSON.stringify(document)]);
    const cycleIds = new Map(data.cycles.map(row => [row.id, randomUUID()]));
    for (const row of data.events) {
      const payload = structuredClone(row.payload);
      if (payload.data.cycleId) payload.data.cycleId = cycleIds.get(payload.data.cycleId);
      const {eventType, data: fields, unitId} = payload;
      const clientReasoning = /^(predicted_question|counterexample_probe)/.test(eventType);
      db.run('INSERT INTO events (id,user_id,type,payload,created_at) VALUES (?,?,?,?,?)', [randomUUID(), user, clientReasoning ? eventType : 'interaction', JSON.stringify(clientReasoning ? {unitId,...fields} : payload), row.created_at]);
    }
    for (const row of data.quizResults) db.run('INSERT INTO quiz_results (id,user_id,chapter_id,unit_id,question_id,phase,is_correct,response,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      [randomUUID(), user, 'V14-C1', row.unit_id, row.question_id, row.phase, row.is_correct, forbidden, row.created_at]);
    for (const row of data.cycles) {
      const cycle = { ...JSON.parse(row.payload_json), id: cycleIds.get(row.id) };
      db.run('INSERT INTO learner_support_cycles VALUES (?,?,?,?,?,?,?,?,?)',
        [cycle.id, user, row.scope, cycle.generation, cycle.status, cycle.revision, JSON.stringify(cycle), cycle.createdAt, cycle.updatedAt]);
    }
  }
  fs.writeFileSync(file, Buffer.from(db.export()));
  db.close();
}

async function regulationJourney(page, api, actor) {
  const token = actor.token, runId = actor.participant.participantId;
  const dialog = page.locator('#regulation-transfer-dialog[open]');
  await button(dialog, '开始任务 1 →').click();
  await dialog.locator('input[name=reg-initialAnswer]').first().waitFor();
  const selected = (field, value) => dialog.locator(`input[name="reg-${field}"][value="${value}"]`).check();
  const state = () => api('study/regulation', { token, arm: actor.arm });
  const go = name => clickAndSave(page, dialog, name);
  for (const [id, initial, evidence, independent, update] of [['sensor', 'B', ['left','right'], 'C', 'B'], ['rule_evidence', 'B', ['four','five'], 'D', 'A']]) {
    assert.equal((await state()).taskId, id);
    if (id === 'sensor') await dialog.locator('[data-visual=zoom_track_1]').waitFor();
    await selected('initialAnswer', initial);
    for (const key of evidence) await selected('initialReason', key);
    await go('保存计划，开始核查');
    for (const key of id === 'sensor' ? ['left', 'right'] : ['four', 'five']) {
      await dialog.locator(`[data-inspection=${key}]`).click();
      await dialog.locator(`[data-inspection=${key}] .reg-inspected`).waitFor();
      if(key===evidence[0])await selected('inspectionConclusion',id==='sensor'?'insufficient':'two');
    }
    await selected('inspectionConclusion', id === 'sensor' ? 'different' : 'one');
    await go('继续做一道新题');
    await selected('checkAnswer', independent);
    await go('保存，继续下一步');
    await selected('reflectionConclusion', id === 'sensor' ? 'discontinuous' : 'model_d');
    await selected('reflect-decision', update);
    await selected('reflectionReasonChoice', id === 'sensor' ? 'two_sided_mismatch' : 'divergence_match');
    await go('保存，进入下一任务');
  }
  for (const id of ['pause_case', 'impasse_case']) {
    const response = { ...scenarioAnswers[id] }, session = await state();
    if (id === 'impasse_case') response.configPlan = { D1: 'standard', D3: 'guided' };
    assert.equal(session.taskId, id);
    assert.doesNotMatch(JSON.stringify(session), /scenarioAutoScore|evidencePoints|automaticScoringRules/);
    for (const key of ['evidenceOptions', 'verificationOptions']) {
      const expected = optionOrder.orderedOptions({ id: runId, optionOrderRandomized: true }, `${id}-attempt-${key}`, instrument.publicTask(id)[key]);
      assert.deepEqual(session.task[key], expected);
    }
    const { reason, verification, ...choices } = response;
    await api('study/regulation', { token, arm: actor.arm, status: 400, body: { action: 'next', runId, revision: session.revision, taskId: id, phase: session.phase, requestId: randomUUID(), answers: { ...choices, reasonChoice: 'custom', reasonCustom: reason, verificationChoice: '' } } });
    await selected('evidenceChoice', response.evidenceChoice);
    for (const [key, value] of Object.entries(response.configPlan)) {
      const picker = dialog.getByRole('radiogroup', { name: session.task.dimensions.find(item => item.id === key).label });
      await picker.locator(`input[value=${value}]`).check();
    }
    await selected('reasonChoice', id === 'pause_case' ? 'self_check_and_view' : 'repeated_needs_steps');
    await selected('verificationChoice', response.verificationChoice);
    await go('保存，进入下一任务');
  }
  await go('提交本次任务');
  assert.equal((await state()).status, 'submitted');
  const packet = await api(`admin/three-arm/regulation-rating?runId=${encodeURIComponent(runId)}`);
  assert.equal(packet.automaticEvidence.scenarioAutoScore, 12);
  assert.deepEqual(packet.automaticEvidence.scenarioBreakdown, { pause_case: [2,2,2], impasse_case: [2,2,2] });
  assert.deepEqual(packet.automaticEvidence.behavior.sensor.scores, [2,2]);
  assert.deepEqual(packet.automaticEvidence.behavior.rule_evidence.scores, [2,2]);
  assert.equal(packet.rubric.length, 4);
  assert.equal(Object.hasOwn(packet, 'arm'), false);
  assert.deepEqual(packet.responses.impasse_case.configPlan, { D1: 'standard', D3: 'guided' });
  assert.equal(packet.presentedOptionOrder['impasse_case:attempt'].verificationOptions.length, 4);
  assert.deepEqual(packet.presentedOptionOrder['impasse_case:attempt'].options, ['change', 'keep', 'observe']);
  const scores = { sensor:[0,0,2], rule_evidence:[0,0,2], pause_case:[2,1,1], impasse_case:[2,2,1] };
  for (const rater of [`r52_a_${actor.arm}`, `r52_b_${actor.arm}`]) await api('admin/three-arm/regulation-rating', { body: { runId, rater, scores } });
  const final = await api('admin/three-arm/regulation-finalize', { body: { runId, reviewer:'r52_adjudicator', confirmed:true, scores } });
  assert.equal(final.behaviorScore, 12);
  assert.equal(final.scenarioScore, 9);
  assert.equal(final.automaticEvidence.scenarioAutoScore, 12);
}

async function clickAndSave(page, dialog, name) {
  const [response] = await Promise.all([page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/study/regulation') && !['draft','visible'].includes(r.request().postDataJSON().action)), button(dialog, name).click()]);
  assert.equal(response.status(), 200, await response.text());
}

async function browserJourney() {
  const folder = fs.mkdtempSync(path.join(root, 'data/rehearsal/qa-causal-story-'));
  const file = path.join(folder, 'isolated.db');
  const portFinder = net.createServer().listen(0, '127.0.0.1');
  await once(portFinder, 'listening');
  const port = portFinder.address().port;
  await new Promise(resolve => portFinder.close(resolve));
  const base = `http://127.0.0.1:${port}/`, adminToken = randomUUID();
  const env = { ...process.env, HOST: '127.0.0.1', BASE_PATH: '', NODE_ENV: 'development', LOCAL_REVIEW_MODE: 'true',
    TEAM_TEST_CHANNEL: '', TEAM_TEST_PUBLIC_ORIGIN: '', LOCAL_ADMIN_AUTH_BYPASS:'true', DB_PATH: file, ADMIN_TOKEN: adminToken, MAIN_LEARNING_PROTOCOL_FILE: '',
    LLM_PROVIDER: 'mock', GRADING_LLM_PROVIDER: 'mock', ASSESSMENT_LLM_ENABLED: 'false',
    PROACTIVE_POLICY_MODE: 'active', PROACTIVE_EXPERIMENT_ID: 'batch4-isolated', PROACTIVE_EXPERIMENT_CHAPTER_ID: 'V14-C1',
    PROACTIVE_PARTICIPATION_MODE: 'implicit-pilot', PROACTIVE_ASSIGNMENT_SALT: 'batch4', PROACTIVE_EXPERIMENT_ARMS: 'treatment_full',
    PROACTIVE_DISPLAY_ARMS: 'treatment_full', PROACTIVE_ADAPTER_VERSION: 'functions-limits-adapter-r37', RESEARCH_CONTROLS_ENABLED: 'true', RESEARCH_CONTROLS_DEMO: 'true' };
  let child, browser, diagnostics = '';
  async function start() {
    child = spawn(process.execPath, ['server.js', String(port)], { cwd: root, env, stdio: ['ignore','ignore','pipe'] });
    child.stderr.on('data', chunk => diagnostics += chunk);
    for (let i = 0; i < 150; i++) {
      if (await fetch(base + 'api/health').then(res => res.ok).catch(() => false)) return;
      assert.equal(child.exitCode, null, diagnostics);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('Isolated server failed to start');
  }
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const done = once(child, 'exit'); child.kill(); await done;
  }
  async function api(route, { token = adminToken, arm = 'B', body, status = 200 } = {}) {
    const response = await fetch(base + 'api/' + route, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`,
      'X-Study-Arm': arm, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, status, `${route} ${JSON.stringify(result).slice(0, 400)}`);
    return result.data ?? result;
  }
  const errors = [];
  const actors = {};
  async function learner(actor, mobile) {
    const opts = mobile ? devices['iPhone 13'] : { viewport: { width: 1440, height: 940 } };
    const page = await browser.newPage(opts);
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(({ arm, round }) => sessionStorage.setItem(`teacher-rehearsal-round:${arm}`, round), actor);
    assert.equal((await page.goto(base + '?study=' + actor.arm)).status(), 200);
    await page.waitForFunction(() => learningSnapshotReady && document.querySelector('#app-loader.hidden') && window.LOCAL_REVIEW);
    return page;
  }
  async function destination(page, value) {
    await page.getByLabel('体验环节').selectOption(value);
    await button(page, '进入环节').click();
  }
  try {
    await start();
    for (const arm of ['A','B','C']) {
      const round = randomUUID(), actor = await api('rehearsal/start', { arm, body: { arm, round } });
      assert.equal(actor.participant.study.regulationVersion, instrument.version);
      actors[arm] = { ...actor, arm, round };
      await api('study/state', { token: actor.token, arm });
    }
    await stop();
    await seed(file, actors, fixtures());
    await start();
    browser = await chromium.launch({ channel: 'chrome' });
    for (const [arm, mobile] of [['B',false],['B',true],['A',false],['C',true]]) {
      const actor = actors[arm], page = await learner(actor, mobile);
      await page.setViewportSize(mobile ? { width:390, height:844 } : { width:1440, height:900 });
      await destination(page, 'review-mid');
      const modal = page.locator('.study-review-dialog[open]');
      await modal.waitFor();
      const review = await api('study/review', { arm, token: actor.token });
      assert.doesNotMatch(JSON.stringify(review), new RegExp(forbidden));
      const anchors = modal.locator('.study-focus-anchors');
      assert.equal(await anchors.locator('[role=radio]').count(), 4);
      assert.equal(await modal.getByRole('heading', { name: '哪句话最像你刚才的经历？' }).count(), 1);
      const decision = modal.locator('.study-decision-cards [role=radio]');
      assert.equal(await decision.count(), arm === 'A' ? 0 : 2);
      if (arm !== 'A') assert.equal(await modal.getByRole('heading', { name: '接下来三节课，你想怎么设置知点？' }).count(), 1);
      for (const radios of [anchors.locator('[role=radio]'), ...(arm === 'A' ? [] : [decision])]) {
        const index = (await radios.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-checked')))).indexOf('false');
        const control = radios.nth(index);
        assert.equal(await control.evaluate(node => getComputedStyle(node, '::before').content), '"○"');
        await control.click();
        assert.equal(await control.evaluate(node => getComputedStyle(node, '::before').content), '"●"');
      }
      if (process.env.CQ_R51_SCREENSHOTS) {
        await anchors.scrollIntoViewIfNeeded();
        await page.screenshot({ scale: 'css', path: path.join(process.env.CQ_R51_SCREENSHOTS, `review-${arm}-${mobile ? 'mobile' : 'desktop'}.png`) });
      }
      assert.equal(await anchors.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length), mobile ? 1 : 2);
      assert.ok(await anchors.evaluate(node => [node, ...node.querySelectorAll('[role=radio]')].every(el => el.scrollWidth <= el.clientWidth + 1)));
      const card = modal.locator('.study-causal-story-card');
      if (arm === 'B') {
        await card.waitFor();
        assert.equal(await card.locator('p').count(), 3);
        assert.match(await card.innerText(), /核心互动.*概念核对/);
        assert.match(await card.innerText(), /先留一次自查.*课件或题目旁.*先询问.*接受.*关键线索.*追问了 1 次/s);
        assert.match(await card.innerText(), /随后你独立答对了检查小题/);
        assert.doesNotMatch(await card.innerText(), /调整「|多拆一步/);
        assert.equal(await card.evaluate(node => getComputedStyle(node).borderLeftWidth), '3px');
        assert.equal(await card.evaluate(node => node.scrollWidth <= node.clientWidth+1), true);
        await modal.locator('.help-experience-list button').nth(1).click();
        assert.match(await card.innerText(), /同一页讲义.*选择先回题自己试.*暂无独立作答记录/s);
        assert.doesNotMatch(await modal.innerText(), new RegExp(forbidden));
      } else {
        await modal.locator('.study-unlinked-grid').waitFor();
        assert.equal(await card.count(), 0);
        assert.equal(review.phases, undefined);
        assert.equal(review.causalStoryCards, undefined);
      }
      await page.close();
    }
    for (const [arm, mobile] of [['B',false], ['C',true]]) {
      const actor = actors[arm], page = await learner(actor, mobile);
      console.log(`Checking r65 learner and rater flow for ${arm} (${mobile?'mobile':'desktop'})`);
      await destination(page, 'regulation');
      await regulationJourney(page, api, actor);
      await page.close();
    }
    const catalog = await api('course/flow-test-materials');
    assert.equal(catalog.regulationVersion, instrument.version);
    assert.deepEqual(catalog.sections.find(item => item.id === 'regulation').items.map(item => item.id), instrument.taskOrder);
    for (const mobile of [false,true]) {
      const opts = mobile ? devices['iPhone 13'] : { viewport:{ width:1440, height:940 } };
      const flow = await browser.newPage(opts);
      flow.on('pageerror', error => errors.push(error.message));
      assert.equal((await flow.goto(base + 'flow-test')).status(), 200);
      for (const id of instrument.taskOrder) {
        const item = flow.locator(`[data-key="regulation:${id}"]`);
        await item.locator('summary').click();
        await item.locator('.item-body').waitFor();
      }
      const materials = await flow.locator('#section-regulation').innerText();
      assert.match(materials, /直接展示所选讲解.*高度会相同.*现有记录还不能判断/s);
      assert.match(materials, /较短等待.*模型甲.*几种模型符合已看到的实测/s);
      assert.match(materials, /独立检验[\s\S]*?知点已自动安静收起/);
      assert.match(materials, /分叉点数据到齐.*方案丙.*方案丁.*实测输出/s);
      assert.match(materials, /设置与学习记录.*当时的设置.*三道题的过程.*独立检查与感受/s);
      assert.match(materials, /原设置对应的知点行为/);
      assert.match(materials, /客观计分规则/);
      assert.match(materials, /☐\s*放大[\s\S]*?左侧近处/);
      assert.match(materials, /此阶段可见的记录/);
      assert.doesNotMatch(materials, /\[object Object\]|reflectionReasonChoice|curves_abc|independent_and_crowded/);
      assert.equal(await flow.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      assert.equal(await flow.locator('#section-onboarding-sandbox details').count(), 3);
      const xForm = catalog.sections.find(section => section.id === 'form-x');
      const [x1] = xForm.items;
      const objective = flow.locator(`[data-key="form-x:${x1.id}"]`);
      await objective.locator('summary').click();
      const label = x1.options.find(option => option.value === x1.answer[0]).label;
      assert.ok((await objective.locator('.answer-box').innerText()).includes(label));
      const shortAnswer = xForm.items.find(item => item.type === 'short_answer');
      const written = flow.locator(`[data-key="form-x:${shortAnswer.id}"]`);
      await written.locator('summary').click();
      await written.locator('.item-body').waitFor();
      assert.ok(await written.getByText('本题满分 2 分',{exact:true}).isVisible());
      assert.equal(await written.locator('.rubric td:nth-child(2)').allTextContents().then(values=>values.join(',')),'1,1');
      assert.ok(await written.locator('.question-text .katex').count());
      assert.equal(await flow.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      for (const id of ['D1','D6']) {
        const item = flow.locator(`[data-key="common-introduction:${id}"]`);
        await item.locator('summary').click();
        await item.locator('.item-body').waitFor();
      }
      assert.match(await flow.locator('#section-common-introduction').innerText(), /较早提醒[\s\S]*先留一次自查[\s\S]*多条线索后提醒[\s\S]*先自己试[\s\S]*需要时再问[\s\S]*选择下一步/);
      await flow.close();
    }
    const exportData = await api('admin/three-arm/export?mode=preview');
    const b = actors.B.participant.participantId;
    const { math } = exportData.regulationTransfer.sessions.find(session => session.runId === b);
    assert.equal(math.instrumentVersion, instrument.version);
    assert.equal(math.score, 4);
    assert.equal(math.maxScore, 4);
    assert.equal(math.separateFromRegulationScore, true);
    verifyMetrics(exportData.processMetrics.find(row => row.runId === b));
    const analysis = await api('admin/three-arm/analysis?mode=preview');
    const participant = analysis.participants.find(row => row.runId === b);
    verifyMetrics(participant);
    const replay = build({ ...exportData, processMetrics: undefined }, { mode:'preview' });
    verifyMetrics(replay.participants.find(row => row.runId === b));
    assert.equal(participant.scenarioAutoScore, 12);
    assert.deepEqual(participant.regulationInspectionPlans.sensor.opened, ['left', 'right']);
    assert.equal(participant.regulationInspectionPlans.rule_evidence.relation, 'as_planned');
    assert.deepEqual(participant.regulationInspectionJudgments.rule_evidence, { choice: 'one', correct: true });
    assert.equal(participant.scenarioScore, 9);
    assert.equal(participant.bArmTrajectory.length, 4);
    assert.equal(analysis.participants.find(row => row.arm === 'C').bArmTrajectory.length, 0);
    for (const mobile of [false,true]) {
      const admin = await browser.newPage(mobile ? devices['iPhone 13'] : { viewport:{ width:1440, height:940 } });
      admin.on('pageerror', error => errors.push(error.message));
      assert.equal((await admin.goto(base + 'three-arm-admin')).status(), 200);
      const metrics = button(admin, '研究指标与缺失分析');
      if (await admin.locator('#study-admin-token').isVisible()) {
        await admin.locator('#study-admin-token').fill(adminToken);
        await admin.locator('#study-admin-enter').click();
      }
      await metrics.click();
      await admin.getByLabel('分析数据来源').selectOption('preview');
      const process = admin.locator('#study-process-metrics');
      const expanded = process.locator('details').filter({ hasText: `${b.slice(-8)} · B 组` });
      await expanded.locator('summary').click();
      const text = await expanded.innerText();
      assert.match(text, /CTR.*50\.0%[\s\S]*Time-to-Solution.*0\.60 秒[\s\S]*客观分 12.*人工冻结分 9[\s\S]*Gain Score[\s\S]*B 组配置轨迹/);
      assert.doesNotMatch(text, /\b(?:null|undefined)\b/);
      await admin.close();
    }
    assert.deepEqual(errors, []);
    const intervention=process.argv.find(arg=>arg==='--intervention-regression'||arg.startsWith('--intervention-regression='));
    if (intervention) {
      const cases=intervention.split('=')[1]?.split(',')||[];
      const exit = await once(spawn(process.execPath, ['ops/test-intervention-panel-replies.cjs', ...cases], {
        cwd: root, stdio:'inherit', env:{ ...env, ZHIDI_LOCAL_URL:base }
      }), 'exit');
      assert.equal(exit[0], 0);
    }
  } catch (error) {
    if (diagnostics) console.error(diagnostics);
    throw error;
  } finally {
    await browser?.close();
    await stop();
    fs.rmSync(folder, { recursive:true, force:true });
  }
}

(async () => {
  scoreCases();
  scoreR50(); verifyStructuredRationales(); metricsFixture(); directProcessFixture(); await historicalSessions(); await browserJourney();
  console.log('PASS Batch 4: B-only causal stories, historical score compatibility, r65 learner/rater/export flow, process metrics, desktop and mobile');
})().catch(error => { console.error(error); process.exitCode = 1; });
