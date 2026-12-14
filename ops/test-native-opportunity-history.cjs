'use strict';

const assert = require('node:assert/strict');
const policy = require('../lib/proactive-policy');
const controls = require('../lib/research-controls');
const preferences = require('../app/shared/learner-preferences');
const { createStore, inquiryEvidence } = require('../lib/support-cycle');
const classroom = require('../lib/proactive-policy/classroom-opportunities');
const core = require('../app/shared/core-learning-task');
const goals = require('../lib/support-goals');

const point = 'GH-01-K01';
const taskId = `${point}-original-v2`;
let time = Date.parse('2026-11-25T12:00:00Z');
let seq = 0;
const config = policy.configFromEnv({ PROACTIVE_POLICY_MODE: 'active', PROACTIVE_EXPERIMENT_ID: 'native-opportunity-history',
  PROACTIVE_EXPERIMENT_CHAPTER_ID: 'V14-C1', PROACTIVE_ASSIGNMENT_SALT: 'test-only',
  PROACTIVE_EXPERIMENT_ARMS: 'treatment', PROACTIVE_DISPLAY_ARMS: 'treatment' });
function profile({ cautious = false, quiet = false, requestOnly = false } = {}) {
  return preferences.profile(Object.fromEntries(preferences.dimensions.map(d => [d.id, {
    value: d.id === 'D1' && cautious ? 'cautious' : d.id === 'D2' && quiet ? 'quiet' : d.id === 'D5' && requestOnly ? 'request' : d.default,
    reason: 'default', note: ''
  }])), controls.defaults);
}
function opportunity({ stageId = 'second', attemptId = `attempt-${++seq}`, completed = true, correct = true,
  latestCorrect = correct, comparisonVerified = true, reflectionEligible = false, capturedAt = time, conceptualError = latestCorrect===false } = {}) {
  return { verified: true, originalScene: true, originalVersion: 'openmaic-core-v2', taskId, stageId, attemptId,
    completed, correct, latestCorrect, verifiedAttempt: true, comparisonVerified, reflectionEligible,
    distinctFailures: latestCorrect === false ? 1 : 0, conceptualError, latestAt: capturedAt,
    latestType: 'courseware_challenge_result', curiosity: '还可以比较另一组输入吗？', reflectionPrompt: '核对两次操作。',
    sources: [{ id: `evidence-${++seq}`, taskId, stageId, attemptId, serverRechecked: true,
      capturedAt: new Date(capturedAt).toISOString(), eventType: 'courseware_challenge_result' }] };
}
function evidence(opp, extra = {}) {
  return { classroomOpportunity: opp, evidenceRefs: opp.sources, naturalBoundary: true,
    boundaryEventType: opp.latestType, families: ['process', 'task'], familyStrength: {process: 1, task: .8}, ...extra };
}
function decide(kind, opp, p = profile(), extra = {}, policyState = {}, scope = point) {
  return policy.evaluate({ config: controls.effectiveConfig(config, { profile: p }), assignment: {condition: 'treatment'},
    context: {chapterId: 'V14-C1', unitId: scope, knowledgePointId: scope, sceneType: core.originalScenes[scope].sceneType, isQuiz: false},
    signal: {kind}, evidence: evidence(opp, extra), policyState, budget: {remaining: 10}, now: time });
}

(async () => {
  const SQL = await require('sql.js')(), database = new SQL.Database();
  const store = createStore({db: {getDbSync: () => database, insertEvent() {}, saveNow() {}}, clock: () => time,
    experimentId: 'native-opportunity-history'});
  function invite(user, kind, opp, p = profile(), extra = {}) {
    return store.invite(user, point, 1, {evidence: evidence(opp, extra), signal: {kind}, decisionId: `decision-${++seq}`,
      profile: p, profileRevision: 1, sceneType: 'game'});
  }
  function originalRecord(scope, eventType, evidenceScope, parameters, offset, detail = {}) {
    const attemptId = `native-record-${++seq}`;
    const scene = core.originalScenes[scope].sceneType;
    return {id: attemptId, created_at: new Date(time + offset).toISOString(), payload: {
      eventType, unitId: scope, sceneType: scene, data: {
        core_scene_version: 'openmaic-core-v2', resource_id: `${scope}:${scene}`, knowledge_point_id: scope,
        scene_type: scene, independent: false, attempt_id: attemptId,
        evidence_scope: evidenceScope, parameters, ...detail
      }
    }};
  }
  const challenge='courseware_challenge_result';
  const game=(scope,task,round,values,offset)=>originalRecord(scope,challenge,'openmaic_game_attempt',{task,round,values},offset,
    {feedback_version: scope==='GH-02-K03'?'openmaic-continuity-repair-r40':'openmaic-games-20261102-v1'});
  const coordinate=(index,rule,x,height,offset)=>originalRecord('GH-01-K02',challenge,'coordinate_height_practice',{
    task_id:'coordinate-height',case_index:index,rule,x,height,method:'number'},offset,{task_version:'coordinate-height-v2'});
  const samples=[1.4,1.9,2.7,2.1].map(x=>({x,fx:x+2}));
  const side=(mode,offset,judgment)=>{
    const left_x=.75,right_x=1.25,a=1,epsilon=.25;
    const fn=x=>mode===0?x+a:mode===1?x+(x<a?2:-1):1/Math.abs(x-a);
    return originalRecord('GH-02-K02',judgment?challenge:'courseware_observable_evidence_captured',
      judgment?'native_left_right_classification_v2':'native_left_right_comparison_v1',
      {mode,a,epsilon,left_x,right_x,left_y:fn(left_x),right_y:fn(right_x),...(judgment?{judgment}:{})},offset);
  };
  const nativeRecords = [game(point,'outputs',0,[-2,-3,3],-4000),game(point,'reason',0,[0],-3000),
    game(point,'outputs',1,[3,8,10],-2000),game(point,'reason',1,[0],-1000)];
  const firstStage = classroom.collect(nativeRecords.slice(0,1),point,time);
  assert.equal(firstStage.originalVersion,'openmaic-core-v2');
  assert.equal(firstStage.stageId,'outputs:0');
  assert.equal(firstStage.completed,false);
  assert.equal(decide('mastery_enrichment',firstStage).displayAllowed,false);
  const finalStage = classroom.collect(nativeRecords,point,time);
  const wrongFirst=game(point,'outputs',0,[-2,-3,4],-5000).payload;
  const skipped=[wrongFirst,...nativeRecords.slice(1).map(r=>r.payload)];
  assert.equal(core.summarizeOriginal(point,skipped).stageCount,0,'later answers cannot replace a failed first step');
  const longDraft=[wrongFirst,...nativeRecords.slice(0,3).map(r=>r.payload),
    ...Array.from({length:180},()=>game(point,'reason',1,[2],-1000).payload),nativeRecords.at(-1).payload];
  const compact=core.boundedOriginalDraft(point,longDraft);
  assert(compact.length<=160&&compact.includes(wrongFirst));
  const resumed=core.summarizeOriginal(point,compact);
  assert(resumed.completed);
  assert.equal(core.firstPassMastery(resumed),false);
  assert.equal(finalStage.completed,true);
  assert.equal(finalStage.correct,true);
  assert.equal(finalStage.comparisonVerified,true);
  assert.equal(decide('mastery_enrichment',finalStage,profile({cautious:true})).displayAllowed,true);
  assert.equal(finalStage.observed.studentReason,'2(x − 1)(x − 2)');
  assert.equal(finalStage.observed.chosenNewInput,undefined,'理由步骤不可伪装成当前的数值计算步骤');
  const outputError=classroom.collect([...nativeRecords.slice(0,2),game(point,'outputs',1,[3,0,10],-1000)],point,time);
  const reasonError=classroom.collect([...nativeRecords.slice(0,3),game(point,'reason',1,[2],-1000)],point,time);
  assert.equal(outputError.conceptualError,false);
  assert.equal(decide('task_difficulty',outputError).displayAllowed,true,'standard 设置可在首次核验错误后提供提醒');
  assert.equal(decide('task_difficulty',outputError,profile({cautious:true})).displayAllowed,false,'cautious 设置等待更多困难线索');
  assert.ok(invite('single-calculation','task_difficulty',outputError));
  const repeated=classroom.collect([...nativeRecords.slice(0,2),game(point,'outputs',1,[3,0,10],-1500),game(point,'outputs',1,[3,1,10],-1000)],point,time);
  assert.equal(repeated.distinctFailures,2);
  assert.equal(decide('task_difficulty',repeated).displayAllowed,true);
  const identical=classroom.collect([...nativeRecords.slice(0,2),game(point,'outputs',1,[3,0,10],-1500),game(point,'outputs',1,[3,0,10],-1000)],point,time);
  assert.equal(identical.distinctFailures,1);
  assert.equal(decide('task_difficulty',identical).displayAllowed,true);
  assert.equal(reasonError.conceptualError,true);
  assert.equal(decide('task_difficulty',reasonError).displayAllowed,true,'有可核对的明确概念误解');
  const supportInput=found=>({scope:point,sceneType:'game',need:{need:'concept',note:''},
    exploration:{purpose:'difficulty_support',observed:found.observed},
    plan:{primaryGoal:'cognitive',strategy:'concept_hint',dose:'brief',knowledgeScaffoldLevel:'L2'}});
  const complete=async()=>({text:JSON.stringify({message:'我们可以重新核对刚才记录的两个条件。',nextStep:'点击对应的按钮。'}),provider:'mock-test'});
  const liveOutput=await goals.generateSupport(supportInput(outputError),{complete});
  assert.match(liveOutput.nextStep,/把 3 代入丙的规则 3x−1/);
  assert.match(goals.fallbackFor(supportInput(outputError)).nextStep,/代入丙的规则/);
  const liveReason=await goals.generateSupport(supportInput(reasonError),{complete});
  assert.match(liveReason.nextStep,/两个旧输入分别代入你选的新增项条件/);
  assert.doesNotMatch(liveReason.nextStep,/NaN|undefined|重新算一次这一项输出/);
  assert.match(goals.fallbackFor(supportInput(reasonError)).nextStep,/两个旧输入/);
  const slowRecords=nativeRecords.map((row,i)=>i===0?{...row,created_at:new Date(time-420000).toISOString()}:row);
  assert.equal(classroom.collect(slowRecords,point,time).completed,true,'前置阶段不能因为本节学得慢而丢失');
  const invalidFinal=classroom.collect(nativeRecords.slice(-1),point,time);
  assert.equal(invalidFinal.verifiedAttempt,false);
  assert.equal(decide('mastery_enrichment',invalidFinal).displayAllowed,false);
  const sideRecords=[side(0,-6000),side(0,-5000,'same'),side(1,-4000),side(1,-3000,'different'),side(2,-2000),side(2,-1000,'unbounded')];
  const reflectionStage=classroom.collect(sideRecords.slice(0,3),'GH-02-K02',time);
  assert.equal(reflectionStage.stageId,'observe:different');
  assert.equal(reflectionStage.reflectionEligible,true);
  assert.equal(decide('exploration_reflection',reflectionStage,profile({cautious:true}),{}, {},'GH-02-K02').displayAllowed,true);
  const scopes={
    'GH-01-K02':[coordinate(0,'linear',2,5,-3000),coordinate(1,'quadratic',-2,4,-2000),coordinate(2,'holeAssigned',2,1,-1000)],
    'GH-01-K03':[game('GH-01-K03','construction',0,[-4,-2,-3,0],-3000),game('GH-01-K03','construction',1,[4,2,3,0],-2000),
      game('GH-01-K03','reason',2,['B'],-1000)],
    'GH-02-K01':[originalRecord('GH-02-K01','courseware_attempt_submitted','table_prediction_practice',{
      task_id:'predict-limit',stage:'after_table_observations',func_index:0,initial_estimate:3,final_estimate:4,observations:samples,point_change:'unchanged'},-1000)],
    'GH-02-K02':sideRecords,
    'GH-02-K03':[game('GH-02-K03','repair_decision',0,[-1,4,'cannot'],-2000),game('GH-02-K03','repair_value',1,[5,5,5],-1000)]
  };
  const actual={};
  for(const [scope,rows] of Object.entries(scopes)){
    const completed=actual[scope]=classroom.collect(rows,scope,time);
    assert.equal(completed.completed,true,scope);
    assert.equal(completed.correct,true,scope);
    assert.equal(completed.stageCount,core.requiredOriginalStages[scope].length,scope);
    assert.equal(decide('mastery_enrichment',completed,profile({cautious:true}),{}, {},scope).displayAllowed,true,scope);
  }
  assert.equal(actual['GH-01-K02'].completed,true);
  assert.equal(actual['GH-01-K03'].observed.studentReason,'比较两端的纵坐标，右端更高就是上升，右端更低就是下降');
  const reason=classroom.observedOriginal('GH-01-K01',{task:'reason',round:0,values:['more_samples']},core.originalVersion);
  assert.equal(reason.studentReason,'新输入的输出不同，说明其中一条规则算错了。');
  assert.equal(reason.misconception,'different_rules_as_error');
  assert.deepEqual(actual['GH-02-K01'].observed.rightNear,samples[3]);
  assert.equal(actual['GH-02-K01'].observed.studentPointChangeJudgment,'趋近值保持不变');
  assert.equal(actual['GH-02-K02'].observed.comparisons.length,6);
  assert.equal(actual['GH-02-K03'].observed.studentRepairValue,5);

  const earlyError = opportunity({stageId: 'first', completed: false, correct: null, latestCorrect: false});
  assert.equal(decide('task_difficulty', earlyError).displayAllowed, true, '真实中间阶段错误可触发帮助');
  assert.equal(decide('task_difficulty', earlyError, profile({cautious:true})).displayAllowed, false);
  assert.equal(decide('task_difficulty', {...earlyError, distinctFailures: 2}, profile({cautious:true})).displayAllowed, true);
  assert.equal(decide('mastery_enrichment', opportunity({stageId:'first', completed:false,correct:null,latestCorrect:true})).displayAllowed, false);
  assert.equal(decide('mastery_enrichment', opportunity({comparisonVerified:false})).displayAllowed, false);
  assert.equal(decide('task_difficulty', opportunity({completed:true, correct:false, latestCorrect:true})).displayAllowed, false,
    '较早阶段错误不能被误当成当前刚完成的正确阶段');

  const final = opportunity();
  assert.equal(decide('mastery_enrichment', final, profile({cautious:true})).displayAllowed, true);
  assert.equal(decide('mastery_enrichment', final, profile({requestOnly:true})).displayAllowed, false);
  assert.equal(decide('mastery_enrichment', final, profile(), {}, {studentPreference:'off'}).displayAllowed, false);
  assert.equal(decide('mastery_enrichment', {...final,sources:[]}).displayAllowed, false, '当前阶段的原始证据不可缺失');

  const first = invite('learner', 'task_difficulty', earlyError);
  assert.ok(first);
  assert.equal(first.inquiry.stage.stageId, 'first');
  store.forDelivery('learner',1);
  time += 1000;
  assert.equal(store.optionalOpportunityBlock('learner',point,1,opportunity()), 'point_help_active');
  assert.equal(invite('learner', 'mastery_enrichment', opportunity()), null, '未结帮助不叠加');
  store.act('learner',first.id,1,{action:'close'},{});
  time += 1000;
  const duringCooldown = opportunity();
  assert.equal(store.optionalOpportunityBlock('learner',point,1,duringCooldown), 'point_help_cooling_down');
  assert.equal(store.blocksAutomatic('learner',point,1,{evidence:{freshFormativeSubmission:true},profile:profile({quiet:true})}),false,
    '已关闭课件帮助的冷却不吞掉新的形成测提交');
  assert.equal(invite('learner','mastery_enrichment',duringCooldown),null);
  time += 60001;
  assert.equal(store.optionalOpportunityBlock('learner',point,1,final),'classroom_opportunity_new_stage_absent',
    '在上一轮结束之前已经完成的证据不能补发一个重复邀请');
  const replay = opportunity({stageId:'first',attemptId:earlyError.attemptId});
  assert.equal(store.optionalOpportunityBlock('learner',point,1,replay),'classroom_opportunity_attempt_already_offered');
  const next = opportunity();
  const priorPointHelp = store.hasPointExposure('learner',point,1);
  const optionalOpportunityBlock = store.optionalOpportunityBlock('learner',point,1,next);
  assert.equal(priorPointHelp,true);
  assert.equal(optionalOpportunityBlock,'');
  assert.equal(decide('mastery_enrichment',next,profile(),{priorPointHelp,optionalOpportunityBlock}).displayAllowed,true);
  const another = invite('learner','mastery_enrichment',next,profile(),{priorPointHelp,optionalOpportunityBlock});
  assert.ok(another,'困难帮助结束和冷却后，可邀请该学生拓展新完成的任务');
  store.act('learner',another.id,1,{action:'decline'},{});
  time += 120001;
  const reflection = opportunity({completed:false,correct:null,latestCorrect:null,reflectionEligible:true});
  assert.equal(store.optionalOpportunityBlock('learner',point,1,reflection),'point_optional_opportunity_already_offered');
  assert.equal(invite('learner','exploration_reflection',reflection),null,'每知识点只有一次可选主动机会，目的更换不能重发');

  const declined = invite('declined','task_difficulty',opportunity({stageId:'first',correct:false}));
  store.act('declined',declined.id,1,{action:'decline'},{});
  time += 60001;
  assert.equal(invite('declined','mastery_enrichment',opportunity()),null,'显式拒绝的两分钟间隔不能绕过');
  time += 60001;
  assert.ok(invite('declined','mastery_enrichment',opportunity()),'拒绝冷却结束后的新完成证据可形成不同用途邀请');

  const quiet = profile({quiet:true});
  const quietFirst = invite('quiet','task_difficulty',opportunity({stageId:'first',correct:false}),quiet);
  store.act('quiet',quietFirst.id,1,{action:'close'},{});
  time += 119999;
  assert.equal(invite('quiet','mastery_enrichment',opportunity(),quiet),null,'同阶段结束后，安静设置等待两分钟');
  time += 2;
  assert.ok(invite('quiet','mastery_enrichment',opportunity(),quiet));

  const legacy = {...final, originalVersion: 'openmaic-core-v1'};
  assert.equal(inquiryEvidence(evidence(legacy,{priorPointHelp:true}),{kind:'mastery_enrichment'}),null);
  assert.equal(decide('mastery_enrichment',legacy,profile(),{priorPointHelp:true}).displayAllowed,false,'历史 v1 仍保持原来的抑制语义');
  console.log('PASS: native stages, final evidence, cautious/decline/cooldown, no overlap, fresh source and one optional opportunity per point');
})().catch(error => { console.error(error); process.exitCode = 1; });
