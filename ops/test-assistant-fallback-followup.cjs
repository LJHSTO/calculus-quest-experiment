'use strict';

const assert=require('node:assert/strict');
const {mockAssistantAnswer,buildCourseContextIndex,resolveAssistantContext}=require('../lib/learning-assistant');
const route=require('../data/multi-scene-learning-route.json');
const supports=require('../lib/courseware/functions-limits-r10/supports');
const index=buildCourseContextIndex(route);

for(const [unitId,point] of Object.entries(supports)){
  const resolved=resolveAssistantContext({index,chapterId:'V14-C1',unitId,sceneType:'game'});
  const context={scaffoldLevel:'L5',preferences:{maximumLevel:'L5'},previousSupport:{message:point.conceptHint,nextStep:point.nextStepPrompt}};
  const previous=[{role:'assistant',content:point.conceptHint}];
  const first=mockAssistantAnswer({resolved,question:'请换一种解释，并举一个例子',assistantIntent:'rephrase',supportContext:context,history:previous});
  assert.ok(first.includes(point.partialExamplePrompt),`${unitId}: fallback must respect the request for an unseen example`);
  const history=[...previous,{role:'assistant',content:first}];
  const next=mockAssistantAnswer({resolved,question:'换个例子，这一步还不懂',supportContext:context,history});
  assert.notEqual(next,first,`${unitId}: fallback must not duplicate the previous reply`);
  assert.ok(!next.includes(point.partialExamplePrompt),`${unitId}: do not repeat the same worked example`);
  const deeperBlocked=mockAssistantAnswer({resolved,question:'请直接演示例子',supportContext:{...context,scaffoldLevel:'L5',preferences:{maximumLevel:'L2'}},history:previous});
  for(const blocked of [point.partialExamplePrompt,point.subgoalPrompt,point.nextStepPrompt]) assert.ok(!deeperBlocked.includes(blocked),`${unitId}: respect the maximum configured scaffold level`);
  const levelOne=mockAssistantAnswer({resolved,question:'请直接讲答案',supportContext:{scaffoldLevel:'L1',preferences:{maximumLevel:'L1'}}});
  assert.equal(levelOne,point.selfExplanationPrompt,`${unitId}: L1 should ask learner to explain instead of giving solution`);
}

const checkContext={lastCompletedCheck:{checkId:'check-a',response:'我的选项',correctAnswer:'正确选项',explanation:'这道检查的课程解析。'}};
const resolved={isQuiz:true,unit:{quizQuestions:[{id:'q1',analysis:'不相关课程题的解析'}]},contextRef:{questionId:'q1'}};
const checkHistory=[{role:'assistant',questionId:'q1',discussionTarget:'completed_independent_check',activeCheckId:'check-a',content:checkContext.lastCompletedCheck.explanation},
  {role:'assistant',questionId:'q1',discussionTarget:'completed_independent_check',activeCheckId:'check-b',content:'对照刚才的检查：你提交的是“我的选项”，正确关系是“正确选项”。先核对这两种判断的依据。'}];
const check=mockAssistantAnswer({resolved,quizSubmitted:true,question:'再解释一下',supportContext:checkContext,completedCheckFocus:true,history:checkHistory});
assert.match(check,/我的选项/);
assert.match(check,/正确选项/);
assert.doesNotMatch(check,/不相关课程题的解析/);
const exhausted=mockAssistantAnswer({resolved,quizSubmitted:true,question:'再解释一下',supportContext:checkContext,completedCheckFocus:true,history:[...checkHistory,{role:'assistant',questionId:'q1',discussionTarget:'completed_independent_check',activeCheckId:'check-a',content:check}]});
assert.match(exhausted,/课程解析已经看过/);
const guarded=mockAssistantAnswer({resolved,quizSubmitted:false,question:'给答案',supportContext:checkContext,completedCheckFocus:true});
assert.doesNotMatch(guarded,/正确选项|课程解析/);

console.log('Assistant authored fallback follow-up: six points, scaffold depth, separate completed check, assessment guard passed');
