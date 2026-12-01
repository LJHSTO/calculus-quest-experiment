const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const modulePath = path.resolve(__dirname, "../app/main/proactive-learning.js");
assert.ok(fs.existsSync(modulePath), "主动伴学策略模块尚未实现");

const { createProactiveCoach } = require(modulePath);

{
  const coach=createProactiveCoach();coach.consume({eventType:'unit_enter',unitId:'GH-01-K01',unitType:'knowledge',sceneType:'simulation',data:{}},0);
  for(let i=0;i<12;i++)assert.equal(coach.consume({eventType:'courseware_exploration_observed',unitId:'GH-01-K01',unitType:'knowledge',sceneType:'simulation',data:{scene_type:'simulation',evidence_scope:'free_exploration_observation',independent:false,parameters:{channel:'input',value:i}}},4000*(i+1)),null,'正常探索不能生成主动帮助候选');
}

function unitEvent(unitId = "KP1", overrides = {}) {
  return {
    eventType: "unit_enter",
    unitId,
    unitLabel: "导数的局部变化",
    unitType: "knowledge",
    sceneType: "simulation",
    data: {},
    ...overrides
  };
}

function parameterEvent(at, {
  unitId = "KP1",
  parameter = "步长 h",
  oldValue = "0.5",
  newValue = "0.1"
} = {}) {
  return {
    eventType: "parameter_commit",
    unitId,
    unitType: "knowledge",
    sceneType: "simulation",
    value: { parameter, oldValue, newValue },
    timing: { clientAt: new Date(at).toISOString() },
    data: {}
  };
}

{
  const coach = createProactiveCoach({
    repeatCount: 3,
    repeatWindowMs: 45_000,
    dwellThresholdMs: 90_000,
    cooldownMs: 10 * 60_000
  });
  coach.consume(unitEvent(), 0);
  assert.equal(coach.consume(parameterEvent(1_000, { oldValue: "1", newValue: "0.5" }), 1_000), null);
  assert.equal(coach.consume(parameterEvent(12_000, { oldValue: "0.5", newValue: "0.2" }), 12_000), null);
  const suggestion = coach.consume(parameterEvent(30_000, { oldValue: "0.2", newValue: "0.1" }), 30_000);
  assert.equal(suggestion.kind, "repeated_parameter");
  assert.match(suggestion.title, /步长 h/);
  assert.match(suggestion.question, /重点观察/);
  assert.equal(coach.getSuggestion()?.id, suggestion.id);
  assert.equal(
    coach.consume(parameterEvent(30_400, { oldValue: "0.1", newValue: "0.08" }), 30_400),
    null,
    "触发提示后的同类参数提交不应在学生看清提示前立即将其关闭"
  );
  assert.equal(
    coach.getSuggestion()?.id,
    suggestion.id,
    "连续调参仍属于原卡点证据，主动提示应保持可见"
  );
  assert.equal(coach.takeResolution(), null);

  coach.resolve("dismiss", 31_000);
  assert.equal(coach.getSuggestion(), null);
  coach.consume(parameterEvent(40_000, { oldValue: "0.1", newValue: "0.2" }), 40_000);
  coach.consume(parameterEvent(50_000, { oldValue: "0.2", newValue: "0.3" }), 50_000);
  assert.equal(
    coach.consume(parameterEvent(60_000, { oldValue: "0.3", newValue: "0.4" }), 60_000),
    null,
    "同一单元冷却期间不应再次打扰"
  );
}

{
  const coach = createProactiveCoach({ repeatCount: 3, repeatWindowMs: 45_000 });
  coach.consume(unitEvent(), 0);
  coach.consume(parameterEvent(1_000, { newValue: "0.4" }), 1_000);
  coach.consume(parameterEvent(1_300, { newValue: "0.4" }), 1_300);
  coach.consume(parameterEvent(10_000, { parameter: "观察角度", newValue: "30" }), 10_000);
  assert.equal(
    coach.consume(parameterEvent(20_000, { oldValue: "0.4", newValue: "0.4" }), 20_000),
    null,
    "重复上报、不同参数和没有实际变化的提交不应凑成三次"
  );
}

{
  const coach = createProactiveCoach({ dwellThresholdMs: 90_000 });
  coach.consume(unitEvent(), 0);
  assert.equal(coach.tick(89_999), null);
  const suggestion = coach.tick(90_000);
  assert.equal(suggestion.kind, "quiet_dwell");
  assert.match(suggestion.question, /应该先观察哪里/);
}

{
  const coach = createProactiveCoach({
    dwellThresholdMs: 90_000,
    readingDwellThresholdMs: 150_000
  });
  coach.consume(unitEvent("SLIDE1", {
    unitLabel: "导数图像讲解",
    unitType: "knowledge",
    sceneType: "slide"
  }), 0);
  assert.equal(
    coach.tick(90_000),
    null,
    "学生阅读 Slide 时不应按互动课件的 90 秒阈值过早打断"
  );
  assert.equal(coach.tick(149_999), null);
  assert.equal(coach.tick(150_000).kind, "quiet_dwell");
}

{
  const coach = createProactiveCoach({ dwellThresholdMs: 90_000 });
  coach.consume(unitEvent(), 0);
  coach.consume({ eventType: "interactive_click", unitId: "KP1" }, 30_000);
  assert.equal(coach.tick(119_999), null);
  assert.equal(coach.tick(120_000).kind, "quiet_dwell");
}

{
  const coach = createProactiveCoach();
  coach.consume(unitEvent("Q1", { unitType: "quiz", unitLabel: "函数小测" }), 0);
  assert.equal(coach.tick(10 * 60_000), null, "未提交 Quiz 不应主动介入");
  coach.consume(parameterEvent(1_000, { unitId: "Q1", oldValue: "1", newValue: "0.5" }), 1_000);
  coach.consume(parameterEvent(2_000, { unitId: "Q1", oldValue: "0.5", newValue: "0.2" }), 2_000);
  assert.equal(
    coach.consume(parameterEvent(3_000, { unitId: "Q1", oldValue: "0.2", newValue: "0.1" }), 3_000),
    null,
    "未提交 Quiz 的杂散互动信号不能污染提交后的主动决策"
  );
  assert.equal(coach.getSuggestion(), null);
  assert.equal(
    coach.consume({
      eventType: "quiz_submit_success",
      unitId: "Q1",
      unitLabel: "函数小测",
      unitType: "quiz",
      data: { incorrect: 0, correct: 4, questionCount: 4 }
    }, 20_000),
    null,
    "全对时不应制造额外复盘负担"
  );
  const pendingSuggestion = coach.consume({
    eventType: "quiz_submit_success",
    unitId: "Q1",
    unitLabel: "函数小测",
    unitType: "quiz",
    data: { incorrect: 2, correct: 2, pendingReview: 1, questionCount: 5 }
  }, 30_000);
  assert.equal(
    pendingSuggestion,
    null,
    "存在待批改简答题时，不应提前弹出只包含客观题的错题复盘"
  );
  const suggestion = coach.consume({
    eventType: "quiz_review_ready",
    unitId: "Q1",
    unitLabel: "函数小测",
    unitType: "quiz",
    data: { incorrect: 3, correct: 2, pendingReview: 0, questionCount: 5 }
  }, 31_000);
  assert.equal(suggestion.kind, "quiz_review");
  assert.match(suggestion.title, /3 道错题/);
  assert.doesNotMatch(suggestion.body, /仍在批改|待批改/);
  assert.equal(suggestion.pendingReview, 0);
  assert.equal(suggestion.question, "");
}

{
  const coach = createProactiveCoach();
  coach.consume(unitEvent("KP1-formative", {
    unitType: "quiz",
    unitLabel: "小矩形逼近形成性测验"
  }), 0);
  const successfulOutcome = coach.consume({
    eventType: "quiz_submit_success",
    unitId: "KP1-formative",
    unitLabel: "小矩形逼近形成性测验",
    unitType: "quiz",
    data: {
      phase: "formative",
      incorrect: 0,
      correct: 2,
      pendingReview: 0,
      questionCount: 2
    }
  }, 20_000);
  assert.equal(successfulOutcome.kind, "formative_outcome");
  assert.equal(successfulOutcome.incorrect, 0);
  assert.equal(successfulOutcome.correct, 2);
  assert.equal(successfulOutcome.phase, "formative");
  coach.resolve("outcome-recorded", 21_000);
  assert.equal(
    coach.getPreference().cooldownUntil,
    0,
    "服务端只记录形成性结果而不展示时，客户端不应制造十分钟冷却"
  );
}

{
  const coach = createProactiveCoach({ repeatCount: 3 });
  coach.consume(unitEvent("KP1"), 0);
  coach.consume(parameterEvent(1_000, { oldValue: "1", newValue: "0.5" }), 1_000);
  coach.consume(parameterEvent(2_000, { oldValue: "0.5", newValue: "0.2" }), 2_000);
  assert.equal(
    coach.consume(
      parameterEvent(3_000, { oldValue: "0.2", newValue: "0.1" }),
      3_000
    ).kind,
    "repeated_parameter"
  );
  coach.resolve("accept", 4_000);
  const independentOutcome = coach.consume({
    eventType: "courseware_challenge_result",
    unitId: "KP1",
    unitType: "knowledge",
    sceneType: "simulation",
    data: {
      challenge_id: "challenge-1",
      attempt_id: "attempt-1",
      independent: true,
      is_correct: false
    }
  }, 10_000);
  assert.equal(
    independentOutcome.kind,
    "independent_attempt_outcome",
    "接受支架后的独立任务结果必须绕过展示冷却并交给服务端生命周期判断"
  );
  assert.equal(independentOutcome.success, false);
  assert.equal(independentOutcome.attemptId, "attempt-1");
}

for (const invalid of [
  { independent: undefined },
  { independent: false },
  { independent: "true" },
  { hint_count: 1 },
  { reset_count: 1 },
  { error_type: "missed_expression" },
  { selected_zone: "missed" }
]) {
  const coach = createProactiveCoach();
  coach.consume(unitEvent("KP1"), 0);
  assert.equal(coach.consume({
    eventType: "courseware_challenge_result",
    unitId: "KP1",
    data: { is_correct: false, independent: true, ...invalid }
  }, 1000), null, `不能把非独立作答或漏接转为独立验证：${JSON.stringify(invalid)}`);
}

{
  const coach = createProactiveCoach({ dwellThresholdMs: 90_000 });
  coach.consume(unitEvent(), 0);
  assert.equal(coach.tick(90_000).kind, "quiet_dwell");
  coach.consume({ eventType: "interactive_click", unitId: "KP1" }, 91_000);
  assert.equal(coach.getSuggestion(), null, "学生恢复课件操作后，旧的停留建议必须立即失效");
  const ignored = coach.takeResolution();
  assert.equal(ignored.resolution, "ignore");
  assert.equal(ignored.dismissStreak, 0);
  assert.equal(ignored.cooldownUntil, 0);
  assert.equal(coach.tick(180_999), null, "恢复操作不等于拒绝；仍需新的完整停留证据");
  assert.equal(coach.tick(181_000).kind, "quiet_dwell");
}

{
  const coach = createProactiveCoach({ dwellThresholdMs: 90_000 });
  coach.consume(unitEvent(), 0);
  coach.consume({ eventType: "knowledge_context_selected", unitId: "KP1" }, 50_000);
  coach.consume({ eventType: "assistant_open", unitId: "KP1" }, 100_000);
  assert.equal(coach.tick(189_999), null, "选区提问和打开知点都应重置停留计时");
  assert.equal(coach.tick(190_000).kind, "quiet_dwell");
}

{
  const coach = createProactiveCoach({ dwellThresholdMs: 90_000 });
  coach.consume(unitEvent("KP1"), 0);
  coach.consume(unitEvent("KP2", { unitLabel: "函数图像" }), 30_000);
  assert.equal(coach.tick(90_000), null, "切换单元后停留计时必须重新开始");
  assert.equal(coach.tick(120_000).unitId, "KP2");
}

{
  const coach = createProactiveCoach({ repeatCount: 3, dwellThresholdMs: 90_000 });
  coach.consume(unitEvent("KP1", { sceneType: "simulation" }), 0);
  coach.consume(parameterEvent(1_000, { oldValue: "1", newValue: "0.5" }), 1_000);
  coach.consume(parameterEvent(2_000, { oldValue: "0.5", newValue: "0.2" }), 2_000);
  coach.consume({
    eventType: "knowledge_scene_select",
    unitId: "KP1",
    unitType: "knowledge",
    sceneType: "game",
    data: { sceneType: "game" }
  }, 30_000);
  assert.equal(
    coach.consume(parameterEvent(31_000, { oldValue: "0.2", newValue: "0.1" }), 31_000),
    null,
    "不同互动场景的参数次数不能合并"
  );
  assert.equal(coach.tick(120_999), null, "切换互动场景后的有效操作应重新开始停留计时");
  assert.equal(coach.tick(121_000).kind, "quiet_dwell");
}

{
  const coach = createProactiveCoach({ dwellThresholdMs: 90_000 });
  coach.consume(unitEvent(), 0);
  coach.consume({ eventType: "visibility", unitId: "KP1", data: { hidden: true } }, 30_000);
  coach.consume({ eventType: "visibility", unitId: "KP1", data: { hidden: false } }, 300_000);
  assert.equal(coach.tick(389_999), null, "后台停留时间不能计入卡点判断");
  assert.equal(coach.tick(390_000).kind, "quiet_dwell");
}

{
  const coach = createProactiveCoach({ dwellThresholdMs: 90_000 });
  coach.consume(unitEvent(), 0);
  coach.consume({ eventType: "view_change", unitId: "KP1", data: { view: "home", prev: "learn" } }, 20_000);
  coach.consume({ eventType: "view_change", unitId: "KP1", data: { view: "learn", prev: "home" } }, 200_000);
  assert.equal(coach.tick(289_999), null, "离开学习页的时间不能计入卡点判断");
  assert.equal(coach.tick(290_000).kind, "quiet_dwell");
}

{
  const coach = createProactiveCoach({ dwellThresholdMs: 90_000, cooldownMs: 10 * 60_000 });
  coach.consume(unitEvent(), 0);
  assert.equal(coach.tick(90_000).kind, "quiet_dwell");
  coach.resolve("dismiss", 90_000);
  coach.reset({ clearCooldowns: true });
  coach.consume(unitEvent(), 100_000);
  assert.equal(coach.tick(190_000).kind, "quiet_dwell", "切换账号后不能继承上一位学生的单元冷却");
}

{
  const coach = createProactiveCoach({ dwellThresholdMs: 90_000, cooldownMs: 10 * 60_000 });
  coach.consume(unitEvent(), 0);
  const first = coach.tick(90_000);
  assert.equal(first.dismissStreak, 0);
  coach.resolve("dismiss", 90_000);
  const second = coach.tick(690_000);
  assert.equal(second.dismissStreak, 1);
  const secondResolution = coach.resolve("dismiss", 690_000);
  assert.equal(secondResolution.cooldownUntil, 1_290_000, "重复拒绝仍使用同一冷却窗口，不累乘");
  assert.equal(coach.tick(1_289_999), null);
  const third = coach.tick(1_290_000);
  assert.equal(third.dismissStreak, 2);
  coach.resolve("accept", 1_290_000);
  assert.equal(coach.getPreference().dismissStreak, 0, "accepting help should reset the dismissal streak");
}

{
  const coach = createProactiveCoach({dwellThresholdMs:90_000,cooldownMs:1000});
  coach.consume(unitEvent(),0);
  assert.equal(coach.tick(90_000).kind,'quiet_dwell');
  const closed=coach.resolve('cue_closed',90_000);
  assert.equal(closed.resolution,'cue_closed');assert.equal(closed.dismissStreak,0);
  assert.equal(closed.cooldownUntil,91_000);
  assert.equal(coach.tick(180_000).kind,'quiet_dwell');
  const snoozed=coach.resolve('snooze',180_000);
  assert.equal(snoozed.dismissStreak,0);assert.equal(snoozed.cooldownUntil,1_080_000);
}


{
  const coach = createProactiveCoach({dwellThresholdMs:90_000});
  coach.consume(unitEvent(), 0);
  const suggestion = coach.tick(90_000);
  coach.markPresented(suggestion.id);
  for (const eventType of ['interactive_pointer_move', 'interactive_scroll', 'ui_wheel']) {
    coach.consume({eventType, unitId:suggestion.unitId}, 91_000);
    assert.equal(coach.getSuggestion()?.id, suggestion.id);
    assert.equal(coach.takeResolution(), null);
  }
  assert.equal(coach.resolve('dismiss', 92_000).resolution, 'dismiss');
  assert.equal(coach.getSuggestion(), null);
}

console.log("proactive learning policy tests passed");
