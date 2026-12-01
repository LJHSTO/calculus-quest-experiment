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
  ["fl-r37-pre-X-1", registry.version],
  ["V14-C1-fl-r2-pre-1", "functions-limits-assessment-r4"]
]) assert.equal(registry.versionForQuestionId(id), version);

console.log(`函数与极限 r37 校验通过：前后测各 8 题/10 分、6 个知识点各 2 道形成题、${checks.common.length + checks.specific.length} 道 r37 独立检查。`);
