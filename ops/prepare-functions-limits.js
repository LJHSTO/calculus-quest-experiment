"use strict";

// Validate the selected instrument without rewriting the route or historical data.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const registry = require("../lib/assessments/functions-limits-registry");
const policy = require("../lib/proactive-policy");

const root = path.resolve(__dirname, "..");
const routePath = path.join(root, "data/multi-scene-learning-route.json");
const route = JSON.parse(fs.readFileSync(routePath, "utf8"));
const version = process.env.FUNCTIONS_LIMITS_VERSION || registry.version;
const bank = registry.forVersion(version);
assert.ok(bank, `未知函数与极限题库版本：${version}`);
const selected = registry.routeFor(route, version);
const chapter = selected.chapters.find((item) => item.id === "V14-C1");
assert.ok(chapter, "缺少 V14-C1 章节");
assert.deepEqual(
  chapter.modules.flatMap((module) => module.knowledgePoints).map((point) => point.id),
  bank.ids
);

for (const phase of ["pre", "post"]) {
  const form = phase === "pre" ? "X" : "Y";
  const expected = bank.questions(phase, form);
  const actual = chapter.flow[`${phase}Quiz`].questions;
  assert.deepEqual(actual.map((item) => item.id), expected.map((item) => item.id));
  assert.equal(actual.length, expected.length);
  assert.equal(
    actual.reduce((sum, item) => sum + Number(item.points || 0), 0),
    expected.reduce((sum, item) => sum + Number(item.points || 0), 0)
  );
  assert.ok(actual.every((item) => item.instrumentVersion === version));
}

for (const point of chapter.modules.flatMap((module) => module.knowledgePoints)) {
  const questions = point.formativeQuiz?.questions || [];
  assert.equal(questions.length, 2, `${point.id} 的形成测应有 2 题`);
  assert.ok(questions.every((item) => item.instrumentVersion));
}

assert.equal(
  policy.configFromEnv({ PROACTIVE_ADAPTER_VERSION: "functions-limits-adapter-r37" }).adapterVersion,
  "functions-limits-adapter-r37"
);
console.log(`函数与极限题库校验通过：${version}，前后测各 ${chapter.flow.preQuiz.questions.length} 题，路线未写回。`);
