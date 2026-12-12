'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const route = require('../data/multi-scene-learning-route.json');
const preferences = require('../app/shared/learner-preferences');
const regulation = require('../lib/assessments/regulation-transfer-r55');
const historical = require('../lib/assessments/regulation-transfer-r51');
const { build } = require('../lib/flow-test-materials');
const outcome = require('../lib/proactive-outcomes/functions-limits-r52');
const verification = require('../lib/proactive-policy/adapters/functions-limits-r52');
const checks = require('../lib/assessments/functions-limits-checks-r52');

const catalog = build({ route, protocol: { fingerprint: 'synthetic-item-audit', arms: ['A', 'B', 'C'], primaryOutcome: 'behavior_12' } });
const counts = {
  'onboarding-checks': 4, 'form-x': 8, 'form-y': 8, formative: 12, 'support-checks': 48, 'targeted-checks': 48,
  retention: 6, transfer: 3, regulation: 4, 'baseline-survey': 17, 'orientation-survey': 1, 'registration-survey': 13, 'final-survey': 26, 'followup-survey': 9
};
const sections = new Map(catalog.sections.map(section => [section.id, section.items]));
const labelOf = option => typeof option === 'string' ? option : option.label;
const tokenCount = text => [...text.replace(/\s/gu, '')].length;
const wordCount = text => [...text.replace(/[\s\p{P}]/gu, '')].length;
const parentheses = /[（(][^）)]+[）)]/u;
const multiCue = /哪两项|哪两[个种条]|最多\s*[2２两二]\s*[项个条]|多选|[四4]\s*选\s*[二2]|勾选[^。]*[1１]\s*[–—~至到-]\s*[2２]\s*项/u;
const staleCopy = /连续[（(]填\s*5[）)]|取左右平均判定趋近|1\s*号图刚才右侧跳变/u;
let audited = 0;
let scoredGroups = 0;

function item({ id, prompt, options = [], answer, kind = 'single', maxSelect }) {
  assert.equal(typeof prompt, 'string', id);
  assert.ok(prompt.trim(), id);
  assert.doesNotMatch(prompt, staleCopy, id);
  for (const option of options) {
    assert.ok(labelOf(option)?.trim(), id);
    assert.doesNotMatch(labelOf(option), staleCopy, id);
  }
  assert.equal(new Set(options.map(labelOf)).size, options.length, `${id} contains duplicate choices`);
  if (kind === 'multiple') assert.ok(Number.isInteger(maxSelect) && maxSelect >= 1 && maxSelect <= options.length, id);
  if (multiCue.test(prompt)) assert.equal(kind, 'multiple', `${id} needs checkboxes and a selection limit`);
  audited++;
  if (answer === undefined || kind === 'text' || !options.length) return;
  const keys = new Set(Array.isArray(answer) ? answer : [answer]);
  const correct = options.filter(option => keys.has(option.value));
  const distractors = options.filter(option => !keys.has(option.value) && !String(option.value).startsWith('__'));
  assert.equal(correct.length, keys.size, `${id} answer must identify real choices`);
  assert.ok(distractors.length, id);
  const average = distractors.reduce((sum, option) => sum + tokenCount(option.label), 0) / distractors.length;
  for (const option of correct) {
    assert.ok(tokenCount(option.label) <= average * 1.45, `${id} answer length ratio ${(tokenCount(option.label) / average).toFixed(2)}`);
    assert.ok(!parentheses.test(option.label) || distractors.some(row => parentheses.test(row.label)), `${id} has parentheses only in the correct choice`);
  }
  scoredGroups++;
}

for (const [id, count] of Object.entries(counts)) {
  const rows = sections.get(id);
  assert.equal(rows?.length, count, id);
  if (id === 'regulation') continue;
  for (const question of rows) {
    const kind = question.type === 'multi_choice' ? 'multiple' : ['text', 'short_answer'].includes(question.type) ? 'text' : 'single';
    item({ id: question.id, prompt: question.prompt || question.question || question.text, options: question.options,
      answer: id.endsWith('survey') ? undefined : question.answer, kind,
      maxSelect: kind === 'multiple' ? question.maxSelect ?? question.options.length : undefined });
  }
}

const cases = { pause_case: ['independent_and_crowded', 'independent_and_visible'], impasse_case: ['repeated_after_hint', 'independent_and_unstuck'] };
const plans = { sensor: ['left', 'right'], rule_evidence: ['four', 'five'] };
const canonical = Object.fromEntries(preferences.dimensions.map(({ id, short }) => [id, { short, options: preferences.optionsFor(id, true) }]));
const initialEvent = taskId => [{ taskId, type: 'initial_attempt_saved' }];
for (const task of sections.get('regulation')) {
  const { id } = task;
  if (task.kind === 'scenario') {
    const [evidence, verification] = cases[id];
    for (const [key, correct] of [['evidence', evidence], ['verification', verification]]) {
      assert.equal(task[key + 'Options'].length, 4, id);
      assert.ok(task[key + 'Options'].every(option => wordCount(option.label) >= 20 && wordCount(option.label) <= 26), id);
      item({ id: `${id}-${key}`, prompt: task[key + 'Prompt'], options: task[key + 'Options'], answer: correct });
    }
    const [settings] = task.causalEpisode;
    assert.equal(task.causalEpisode.length, 3, id);
    assert.equal(settings.pills.length, 6, id);
    assert.ok(settings.pills.every(pill => !Object.hasOwn(pill, 'highlight')), id);
    for (const [index, dimension] of task.dimensions.entries()) {
      const official = canonical[dimension.id];
      assert.deepEqual(dimension.options, official.options, dimension.id);
      assert.equal(dimension.label, official.short, dimension.id);
      assert.equal(settings.pills[index].value, official.options.find(([value]) => value === task.currentSettings[dimension.id])[1], dimension.id);
    }
    item({ id: `${id}-choice`, prompt: task.prompt, options: task.planChoices });
    item({ id: `${id}-reason`, prompt: task.reasonPrompt, options: task.reasonOptions });
    continue;
  }
  const [attempt, support, check, reflect] = task.phases;
  for (const phase of [attempt, check]) item({ id: phase.question.id, prompt: phase.question.prompt, options: phase.question.options, answer: phase.answer });
  assert.equal(attempt.evidence.length, 4, id);
  assert.deepEqual(attempt.evidence, support.actions, id);
  assert.deepEqual(attempt.evidenceSelection, { type: 'multiple', minSelect: 1, maxSelect: 2, order: 'natural' }, id);
  assert.equal(support.maxInspections, attempt.evidenceSelection.maxSelect, id);
  item({ id: `${id}-inspection`, prompt: support.inspectionPrompt, options: support.inspectionConclusions });
  item({ id: `${id}-conclusion`, prompt: reflect.conclusionPrompt, options: reflect.conclusions });
  item({ id: `${id}-plan`, prompt: attempt.evidencePrompt, options: attempt.evidence, answer: plans[id], kind: 'multiple', maxSelect: attempt.evidenceSelection.maxSelect });
  item({ id: `${id}-decision`, prompt: '选择结论和下次回应知点的做法', options: reflect.decisions, answer: task.rubric.decisionReference.best });
  item({ id: `${id}-reason`, prompt: reflect.reasonPrompt, options: reflect.reasonOptions });
  const keys = attempt.evidence.map(option => option.value);
  const pairs = keys.flatMap((key, index) => [[key], ...keys.slice(index + 1).map(other => [key, other])]);
  for (const selection of pairs) {
    const normalized = regulation.normalizeSubmission(id, { initialReason: [...selection].reverse() });
    assert.deepEqual(normalized.initialReason, selection);
    const points = regulation.automaticEvidence({ events: initialEvent(id), responses: { [id]: normalized } }).behavior[id].scores[0];
    assert.equal(points, selection.filter(key => plans[id].includes(key)).length, `${id}/${selection}`);
  }
  for (const selection of [keys.slice(0, 3), [keys[0], keys[0]], ['unknown'], 'A'])
    assert.throws(() => regulation.normalizeSubmission(id, { initialReason: selection }), { status: 400 });
}

const checksIds = new Set();
for (const question of [...checks.common, ...checks.specific]) {
  assert.ok(!checksIds.has(question.id), question.id);
  checksIds.add(question.id);
  const input = { knowledgePointId: question.knowledgePointId, supportLevel: 'L1', checkId: question.id, response: question.answer };
  assert.equal(verification.gradeVerificationCheck(input).correct, true, question.id);
  assert.deepEqual(verification.publicVerificationCheck(input.knowledgePointId, input.supportLevel, question.id).options, question.options);
}
for (const stage of outcome.stageIds) {
  const items = sections.get(stage);
  assert.deepEqual(outcome.publicStage(stage).items.map(question => question.id), items.map(question => question.id));
  assert.equal(outcome.grade(stage, Object.fromEntries(items.map(question => [question.id, question.answer[0]]))).score, items.length, stage);
}
assert.equal(historical.normalizeSubmission('sensor', { initialReason: 'A' }, { partial: true }).initialReason, 'A');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const position = canonical.D4.options.find(([value]) => value === 'inline')[1];
assert.match(read('app/main/proactive-surface.js'), new RegExp(`inline:\\s*"${position}"`));
assert.doesNotMatch(read('app/main/proactive-surface.js'), /inline:\s*["']任务内["']/u);
assert.match(read('app/main/three-arm-study.js'), /input.type='checkbox'/);
assert.match(read('app/main/regulation-transfer.js'), /multiple\?'checkbox':'radio'/);
assert.match(read('lib/three-arm-study.js'), /v\.length>\(q\.maxSelect\?\?q\.options\.length\)/);
console.log(`PASS ${audited} item groups, ${scoredGroups} keyed comparisons, 96 live verification paths, 9 delayed items, and r55 regulation selection/scoring contracts`);
