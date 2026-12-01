"use strict";

const assert = require("node:assert/strict");
const registry = require("../lib/assessments/functions-limits-registry");
const route = require("../lib/assessments/functions-limits-registry").routeFor(
  require("../data/multi-scene-learning-route.json"),
  registry.version
);
const chapter = route.chapters.find((item) => item.id === "V14-C1");
const bank = registry.forVersion(registry.version);

for (const phase of ["pre", "post"]) {
  const form = phase === "pre" ? "X" : "Y";
  const expected = bank.questions(phase, form);
  const actual = chapter.flow[`${phase}Quiz`].questions;
  assert.equal(actual.length, expected.length);
  for (const [index, item] of expected.entries()) {
    assert.equal(actual[index].id, item.id);
    assert.equal(actual[index].question, item.question);
    assert.deepEqual(actual[index].options, item.options);
    assert.deepEqual(actual[index].answer, item.answer);
    assert.equal(actual[index].instrumentVersion, registry.version);
  }
}

const pre = chapter.flow.preQuiz.questions;
const post = chapter.flow.postQuiz.questions;
for (const [index, item] of pre.entries()) {
  assert.equal(item.pairId, post[index].pairId, `pair ${index + 1}`);
  assert.equal(item.points, post[index].points, `points ${index + 1}`);
  assert.deepEqual(item.knowledgePointIds, post[index].knowledgePointIds, `construct ${index + 1}`);
  assert.notEqual(item.question, post[index].question, `surface form ${index + 1}`);
}

assert.equal(registry.versionForQuestionIds([
  "fl-r37-pre-X-1", "fl-r14-pre-X-1", "fl-r14-post-Y-1"
]), registry.version, "newest saved item determines the active historical bank");
assert.equal(registry.versionForQuestionId("unknown-question-id"), null);

const publicRoute = require("../lib/course-assessment").buildPublicLearningRoute(chapter);
assert.ok(publicRoute.flow.preQuiz.questions.every((item) => item.answer === undefined && item.analysis === undefined));

console.log("函数与极限历史题库解析、r37 前后测配对、学生端答案隐藏通过。");
