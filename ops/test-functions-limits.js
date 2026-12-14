"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const registry = require("../lib/assessments/functions-limits-registry");
const assessment = require("../lib/course-assessment");
const adapter = require("../lib/proactive-policy/adapters/functions-limits-r37");
const checks = require("../lib/assessments/functions-limits-checks-r37");

const root = path.resolve(__dirname, "..");
const rawRoute = JSON.parse(fs.readFileSync(path.join(root, "data/multi-scene-learning-route.json"), "utf8"));
const route = registry.routeFor(rawRoute, registry.version);
const chapter = route.chapters.find((item) => item.id === "V14-C1");
const bank = registry.forVersion(registry.version);
assert.ok(chapter && bank);
assert.deepEqual(chapter.modules.flatMap((module) => module.knowledgePoints).map((point) => point.id), bank.ids);

for (const phase of ["pre", "post"]) {
  const form = phase === "pre" ? "X" : "Y";
  const questions = chapter.flow[`${phase}Quiz`].questions;
  assert.deepEqual(questions.map((item) => item.id), bank.questions(phase, form).map((item) => item.id));
  assert.equal(questions.length, 8);
  assert.equal(questions.reduce((sum, item) => sum + item.points, 0), 10);
  assert.equal(questions.filter((item) => item.type === "single").length, 6);
  assert.equal(questions.filter((item) => item.type === "short_answer").length, 2);
  for (const item of questions) {
    assert.equal(item.instrumentVersion, registry.version);
    if (item.type === "single") {
      assert.equal(item.options.filter((option) => option.value === "__unknown__").length, 1);
      assert.equal(assessment.scoreObjectiveQuestion(item, item.answer).score, item.points);
      assert.equal(assessment.scoreObjectiveQuestion(item, "__unknown__").score, 0);
    } else {
      assert.ok(item.referenceAnswer && item.rubric?.length);
    }
  }
}

for (const point of chapter.modules.flatMap((module) => module.knowledgePoints)) {
  assert.equal(point.formativeQuiz.questions.length, 2, `${point.id}: formative pair`);
  assert.ok(point.formativeQuiz.questions.every((item) => item.instrumentVersion));
  assert.ok(adapter.supportsUnit(point.id));
  const check = adapter.publicVerificationCheck(point.id, "L2");
  assert.ok(check);
  assert.equal(adapter.gradeVerificationCheck({
    knowledgePointId: point.id,
    supportLevel: "L2",
    checkId: check.id,
    response: "__unknown__"
  }).correct, false);
}

assert.equal(checks.common.length + checks.specific.length, 96);
for (const [id, version] of [
  ["fl-r14-pre-X-1", "functions-limits-readable-r14-20261112"],
  ["fl-r37-pre-X-1", "functions-limits-blueprint-r37-20261119"],
  ["fl-r52-pre-X-1", registry.version],
  ["V14-C1-fl-r2-pre-1", "functions-limits-assessment-r4"]
]) assert.equal(registry.versionForQuestionId(id), version);

console.log(`函数与极限校验通过：r52 前后测各 8 题/10 分、6 个知识点各 2 道形成题及 ${checks.common.length + checks.specific.length} 道 r37 历史独立检查。`);

const r50Checks = require('../lib/assessments/functions-limits-checks-r50');
const r50Adapter = require('../lib/proactive-policy/adapters/functions-limits-r50');
const { createHash } = require('node:crypto');
const frozenCommon = new Set([9, 10, 11, 16, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 40, 41, 42, 43, 48]);
const frozenSpecific = new Set([25, 26, 27, 28]);

// Solutions of the revised prompts, in order with the frozen figures/tables omitted.
const commonSolutions = [
  '−1', '2', '−2', '唯一输出为 11', '2', '给 x = 4 指定一个确定的实数输出', '10', '不能；两式在 x = 2 恒为 2 和 0',
  '只有 P', '只有 Q', 'P、Q 都在', 'P、Q 都不在',
  '前两个输入已否定严格上升', '严格上升和严格下降都被反驳', '全区间不可能严格上升', 'f(2) = 10',
  'x = −1 与 x = 2', '0 与 1', '这两个不同输入的输出相同，足以反驳严格上升', 'x = 1 与 x = 3',
  '−1', '两侧分别趋近 1、2，指定 f(1) 无法产生共同极限', '6', '没有双侧有限极限；左侧无界，右侧趋近 2',
  '改为 −2', '只改点值无法修复', '定义 f(3) = 4', '改为 3'
];
const targetedSolutions = [
  '10', '−3', '−1/3', 'b 可以取任意实数，两条规则的输入范围不重合',
  '直径 20 毫米有甲、乙两个输出', '这是函数，每个 x ≥ 0 恰好得到一个费用', '不构成函数；原输出 5 可给出两个原输入', '满足，允许不同学号共享输出',
  '在 x ≠ 0 时相同，f 在 0 无定义而 g(0) = −1', '0 与 1', 'x ≥ −1 且 x ≠ 2', 'g 有点 (−2, 0)，f 在这一列没有点',
  '在 y = 1 画空心点，在 y = −2 画实心点', '在 (−2, −4) 画空心点，在 (−2, 0) 画实心点', '在 y = 2 画实心点，在 y = 4 画空心点', '原点画空心点，(0, 1) 画实心点',
  '不能，已记录点之间可能多一次上升和回落', '6 米', '依次用线段连结 (0, 0)、(0.5, 2)、(1, 1)、(2, 4)', '能，直线斜率为 2，因此严格上升',
  '这两点否定全程严格上升', '新记录与 f(2) 一起反驳严格下降', 'f 在 [0, 3] 严格下降，因为整段斜率为 −4/3', '第 1 到 4 分钟净减少 5 升',
  '1，0', '1/4，2', '3，−1', '−2，5',
  '任何设定都无效，两侧趋近值分别为 1 和 3', '左极限为 1，右极限为 0，无共同极限', '左侧趋近 2、右侧趋近 −2，两侧数值不同', '不能，切换前趋近 2，切换后趋近 6',
  '两侧输出都无界增大，没有双侧有限极限', '两侧都向负方向无界，点值为 0 也不会产生有限极限', '左侧向负方向无界，右侧向正方向无界', '左侧极限为 1，右侧无界增大，双侧有限极限不存在',
  '连续，两侧极限与点值均为 2', '连续，两侧趋近 5，点值也为 5', '不连续，极限为 3 而点值为 0', '连续，两侧极限和接点的值都为 4',
  '无法做到，左侧趋近 −1、右侧趋近 2', '只接上右侧，函数在 −1 仍不连续', '把右段改为 x + 4，并定义 f(4) = 8', '前后分别接向 4 与 6，仍存在跳变'
];

function solveFrozen(item) {
  if (item.table) {
    const [[, ...inputs], [, ...outputs]] = item.table;
    const x = Number(item.prompt.match(/(?:输入|靠近)\s*(\d+)/)[1]);
    const samples = inputs.map((value, i) => [Number(value), Number(outputs[i])]);
    const slopes = samples.filter(([value]) => value !== x).map(([input, output]) => output / input);
    assert(slopes.every(slope => Math.abs(slope - slopes[0]) < 1e-9), item.id);
    const limit = Math.round(x * slopes[0]);
    return item.stage === 'after_support' ? `附近的输出看起来接近 ${limit}` : String(limit);
  }
  const pairs = Array.from(item.figure.alt.matchAll(/\((-?\d+),(-?\d+)\)/g), ([, x, y]) => [Number(x), Number(y)]);
  if (item.subSkill === 'point_membership') {
    const [p, q] = pairs.slice(-2), f = x => 2 * x + 1;
    assert.equal(f(p[0]), p[1]);
    assert.notEqual(f(q[0]), q[1]);
    return `只有P在图像上；Q的纵坐标应为${f(q[0])}`;
  }
  const [, [leftX, left], [rightX, right]] = pairs;
  assert.equal(leftX, rightX);
  if (item.subSkill === 'side_value_separation') {
    assert.notEqual(left, right);
    return `不能，两侧分别趋近${left}和${right}`;
  }
  assert.equal(item.subSkill, 'continuity_repair');
  assert.equal(left, right);
  assert.notEqual(pairs.at(-1)[1], left);
  return `可以，改为${left}并与共同极限相等`;
}

function gradeWith(adapter, item, response, supportLevel = 'L2') {
  return adapter.gradeVerificationCheck({ knowledgePointId: item.knowledgePointId, supportLevel, checkId: item.id, response });
}

assert.equal(r50Adapter.version, 'functions-limits-adapter-r50');
assert.equal(r50Checks.version, 'functions-limits-checks-r50-20261208');
const ids = new Set();
for (const [kind, frozen, solutions] of [['common', frozenCommon, commonSolutions], ['specific', frozenSpecific, targetedSolutions]]) {
  assert.equal(r50Checks[kind].length, 48);
  let solved = 0;
  for (const [index, item] of r50Checks[kind].entries()) {
    const original = checks[kind][index];
    assert(!ids.has(item.id), item.id);
    ids.add(item.id);
    assert.equal(item.id, `${original.id}-r50`);
    assert.equal(item.previousId, original.id);
    for (const field of ['knowledgePointId', 'sourceQuestionId', 'stage', 'subSkill']) assert.equal(item[field], original[field], item.id);
    assert.deepEqual(item.options.filter(option => option.value === '__unknown__'), [{ value: '__unknown__', label: '我不会' }]);
    assert.equal(new Set(item.options.map(option => option.label)).size, item.options.length, item.id);
    assert(item.options.every(option => typeof option.label === 'string' && option.label.trim()), item.id);
    let expected;
    if (frozen.has(index + 1)) {
      for (const field of ['figure', 'table', 'prompt', 'options', 'answer', 'analysis']) assert.deepEqual(item[field], original[field], item.id);
      assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root, item.figure.src))).digest('hex'), item.figure.sha256);
      expected = solveFrozen(item);
    } else {
      assert.notEqual(item.prompt, original.prompt, item.id);
      assert.notEqual(item.analysis, original.analysis, item.id);
      expected = solutions[solved++];
    }
    const view = r50Adapter.publicVerificationCheck(item.knowledgePointId, 'L2', item.id);
    assert.equal(view.instrumentVersion, r50Checks.version);
    assert.equal(view.prompt, item.prompt);
    assert(!Object.hasOwn(view, 'answer') && !Object.hasOwn(view, 'analysis'), item.id);
    const grades = item.options.map(({ value }) => gradeWith(r50Adapter, item, value));
    assert.deepEqual(grades.filter(result => result.correct).map(result => result.responseLabel), [expected], item.id);
    assert(grades.every(result => result.correctResponse === item.answer && result.explanation === item.analysis));
    assert.equal(gradeWith(r50Adapter, item, 'invalid'), null);
    assert.deepEqual(gradeWith(r50Adapter, original, original.answer), gradeWith(adapter, original, original.answer), original.id);
  }
  assert.equal(solved, solutions.length);
}
assert.equal(ids.size, 96);
for (const item of r50Checks.specific) {
  const next = r50Adapter.nextVerificationCheck(item.knowledgePointId, 'L3', '', [], item.sourceQuestionId);
  assert.equal(next.sourceQuestionId, item.sourceQuestionId);
  const another = r50Adapter.nextVerificationCheck(item.knowledgePointId, 'L3', '', [next.id], item.sourceQuestionId);
  assert.notEqual(another.id, next.id);
}

const delayed = require('../lib/assessments/functions-limits-delayed-r50');
const r34Delayed = require('../lib/assessments/functions-limits-delayed-r34');
const outcome = require('../lib/proactive-outcomes/functions-limits-r50');
assert.equal(delayed.version, 'functions-limits-delayed-r50-20261208');
assert.equal(outcome.version, delayed.version);
assert.strictEqual(outcome.forVersion(r34Delayed.version), require('../lib/proactive-outcomes/functions-limits-r34'));
assert.equal(registry.delayedVersion('functions-limits-blueprint-r37-20261119'), r34Delayed.version);
for (const [stage, keys] of [['retention', ['B', 'A', 'C', 'B', 'D', 'A']], ['transfer', ['A', 'A', 'C']]]) {
  const items = delayed[stage];
  assert.equal(items.length, keys.length);
  const responses = {};
  for (const [index, item] of items.entries()) {
    const historical = r34Delayed[stage][index];
    assert.equal(item.id, `fl-r50-${stage}-${index + 1}`);
    assert.equal(item.points, 1);
    assert.deepEqual(item.answer, [keys[index]]);
    assert.equal(item.knowledgePointId, historical.knowledgePointId);
    assert.deepEqual(item.knowledgePointIds, historical.knowledgePointIds);
    assert.deepEqual(item.options.at(-1), { value: '__unknown__', label: '我不会' });
    assert.notEqual(item.question, historical.question);
    assert.notEqual(item.analysis, historical.analysis);
    responses[item.id] = keys[index];
  }
  assert(outcome.publicStage(stage).items.every(item => !Object.hasOwn(item, 'answer') && !Object.hasOwn(item, 'analysis')));
  assert.equal(outcome.grade(stage, responses).score, items.length);
  assert.equal(outcome.grade(stage, Object.fromEntries(items.map(item => [item.id, '__unknown__']))).score, 0);
}
console.log('r50：96 道独立检查逐项验证答案、解析、历史题 ID 和冻结图表；9 道延迟题验证答案、分数和历史版本。');

// Compare the student-facing text against the solutions checked above.
// Relabelling a distractor can invalidate a key even if its ID still exists.
const liveChecks = require('../lib/assessments/functions-limits-checks-r52');
const liveAdapter = require('../lib/proactive-policy/adapters/functions-limits-r52');
const revisedSolutions = {
  common: {
    8: '不能，两式在 x = 2 的值一直不同', 15: 'P、Q 都不在图上', 37: '不能，两侧的趋近值不同',
    45: '只改点值无法让两侧相接', 48: '可以，改为两侧的趋近值 13'
  },
  specific: {
    9: '两式在非零输入处相同，只有 g 在零处有值', 11: '从 −1 开始，取所有实数但去掉 2',
    19: '连结 (0, 0)、(0.5, 2)、(1, 1)、(2, 4)', 33: '改点值无效，两侧仍趋近不同的值',
    38: '两侧都无界减小，双侧有限极限不存在', 45: '只填一个点值无法让两侧接上'
  }
};
for (const kind of ['common', 'specific']) {
  for (const [index, item] of liveChecks[kind].entries()) {
    const old = r50Checks[kind][index];
    const oldLabel = old.options.find(option => option.value === old.answer).label;
    let expected = revisedSolutions[kind][index + 1] ?? oldLabel;
    if (item.figure) {
      assert.deepEqual(item.figure, old.figure);
      assert.deepEqual(item.table, old.table);
      if (item.subSkill === 'point_membership') {
        assert.match(solveFrozen(item), /^只有P在图像上/);
        expected = '只有 P 在图上';
      }
      if (item.subSkill === 'side_value_separation') {
        expected = solveFrozen(item).replace(/两侧分别趋近(\d+)和(\d+)/, '左右仍分别趋近 $1 和 $2');
      }
    }
    if (kind === 'common' && index === 36) assert.match(item.prompt, /只改 f\(1\).*双侧有限极限存在/);
    const publicItem = liveAdapter.publicVerificationCheck(item.knowledgePointId, 'L2', item.id);
    const grades = publicItem.options.map(option => gradeWith(liveAdapter, item, option.value));
    assert.deepEqual(grades.filter(result => result.correct).map(result => result.responseLabel.replace(/^b = /, '')), [expected], item.id);
    assert(grades.every(result => result.explanation === item.analysis && result.correctLabel === grades.find(g => g.correct).responseLabel));
  }
}
console.log('通过当前 96 道独立检查的逐选项判分、图表复算与解析核对。');
for (const i of [9, 10, 11, 16]) {
  const item=liveChecks.common[i-1];
  for(const option of item.options){
    const old=Object.freeze({checkId:item.id, response:option.value, responseLabel:option.label,
      correct:option.label==='P、Q 都在图上', instrumentVersion:'functions-limits-checks-r52-20261208'});
    const revised=liveChecks.reviewGrade(old);
    assert.equal(revised.correct,option.label==='只有 P 在图上');
    assert.equal(revised.scoringCorrection.originalCorrect,old.correct);
    assert.equal(revised.correctLabel,'只有 P 在图上');
    assert.strictEqual(liveChecks.reviewGrade(revised),revised);
    const skipped={...old,response:null,status:'skipped'};
    assert.strictEqual(liveChecks.reviewGrade(skipped),skipped);
  }
}
