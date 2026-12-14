"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),C=require('../app/shared/learner-preferences'),registry=require('../lib/assessments/functions-limits-registry'),measures=require('../lib/assessments/three-arm-measures-registry').current();
const surveyAnswers=items=>Object.fromEntries(items.map(q=>[q.id,q.type==='text'?'合成回答':q.type==='choice'?Math.min(2,q.options.length):3]));
async function main(){
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'cq-three-arm-'));
 let port=await new Promise(r=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
 let base=`http://127.0.0.1:${port}`;const admin='synthetic-three-arm-admin';
 const env={...process.env,NODE_ENV:'test',LOCAL_REVIEW_MODE:'false',THREE_ARM_REVIEW_MIN_SECONDS:'0',HOST:'127.0.0.1',BASE_PATH:'',DB_PATH:path.join(dir,'synthetic.db'),ADMIN_TOKEN:admin,LOCAL_ADMIN_AUTH_BYPASS:'false',MAIN_LEARNING_PROTOCOL_FILE:'',LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',COACH_NARRATION_LLM_ENABLED:'false',PROACTIVE_EXPERIMENT_ID:path.basename(dir),PROACTIVE_EXPERIMENT_CHAPTER_ID:'V14-C1',PROACTIVE_POLICY_MODE:'active',PROACTIVE_ASSIGNMENT_SALT:'synthetic-only',PROACTIVE_PARTICIPATION_MODE:'implicit-pilot',PROACTIVE_EXPERIMENT_ARMS:'treatment_full',PROACTIVE_DISPLAY_ARMS:'treatment_full',PROACTIVE_ADAPTER_VERSION:'functions-limits-adapter-r2',PROACTIVE_OUTCOME_INSTRUMENT_VERSION:'functions-limits-retention-r4',RESEARCH_CONTROLS_ENABLED:'true',RESEARCH_CONTROLS_DEMO:'true',LEARNER_ONBOARDING_REQUIRED:'true',RATE_LIMIT_MAX:'5000'};
 const log=fs.openSync(path.join(dir,'server.log'),'w');let server;
 const checks=[];let token='';
 async function api(route,body,arm='',auth=token){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(auth?{Authorization:`Bearer ${auth}`} :{}),...(arm?{'X-Study-Arm':arm}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,...await r.json()};}
 async function completeCore(pointId,arm){
  const contract=require('../app/shared/core-learning-task'),task=contract.definitions[pointId];
  const comparison=task.groups.map(group=>{const c=task.conditions.find(c=>c.group===group);return {condition:c.id,values:[...c.values]};});
  const result=await api('/api/learning/event',{type:'interaction',payload:{eventType:'courseware_challenge_result',unitId:pointId,sceneType:'core',data:{evidence_scope:contract.attemptScope,task_version:contract.version,task_id:task.id,attempt_id:'fixture-'+arm+'-'+pointId,parameters:{prediction:'uncertain',comparison,verification:task.correct}}}},arm);
  assert.equal(result.status,200,JSON.stringify(result));
 }
 const check=(name)=>{checks.push(name);console.log('通过：'+name);};
 async function boot(){if(server){port=await new Promise(r=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});base=`http://127.0.0.1:${port}`;}server=spawn(process.execPath,['server.js',String(port)],{cwd:root,env,windowsHide:true,stdio:['ignore',log,log]});for(let i=0;i<120;i++){try{if((await fetch(base+'/api/health')).ok)return;}catch{}if(server.exitCode!==null)throw new Error('隔离服务未启动，日志：'+path.join(dir,'server.log'));await new Promise(r=>setTimeout(r,100));}throw new Error('服务启动超时');}
 async function stop(){if(server?.exitCode===null){const closed=new Promise(r=>server.once('exit',r));server.kill();await closed;}}
 try{
  await boot();const reg=await api('/api/auth/register',{nickname:'三组隔离验收',password:'synthetic-test-password'},'A');assert.equal(reg.status,200,JSON.stringify(reg));token=reg.token;
  const ids={},baseline={};
  const course=registry.routeFor(require('../data/multi-scene-learning-route.json')).chapters.find(c=>c.id==='V14-C1');
  for(const arm of ['A','B','C']){
   const data=(await api('/api/learning/learner-preferences',null,arm)).data;assert.ok(data,arm+'返回准备状态');ids[arm]=data.study.id;baseline[arm]=data.record.answers;assert.equal(data.preparation.stage,'baseline');assert.equal(data.enabled,false);
   const survey=(await api('/api/study/survey?stage=baseline',null,arm)).data;
   assert.equal((await api('/api/study/survey',{stage:'baseline',answers:surveyAnswers(survey.items)},arm)).status,200);
   assert.equal((await api('/api/learning/learner-preferences',null,arm)).data.preparation.stage,'pretest');
   const assignedRun=(await api('/api/study/state',null,arm)).data.run,form=assignedRun.assessmentOrder[0];
   const questions=form==='X'?course.flow.preQuiz.questions:course.flow.preQuiz.alternateFormQuestions;
   const pre={chapterId:'V14-C1',unitId:'V14-C1-pre',phase:'pre',answers:questions.map(q=>({questionId:q.id,response:q.type==='short_answer'?'合成前测，等待人工评分':q.type==='multiple'?q.answer:q.answer[0]}))};
   const submitted=await api('/api/learning/quiz/submit',pre,arm);assert.equal(submitted.status,200,JSON.stringify(submitted));
   const orientation=(await api('/api/study/state',null,arm)).data.orientation;
   assert.equal((await api('/api/learning/learner-preferences',null,arm)).data.preparation.stage,'orientation');
   assert.equal(orientation.items.length,measures.onboardingChecks.length);assert.equal(orientation.introduction.length,6);assert(orientation.items.every(q=>!q.correctValue));
   assert.equal((await api('/api/learning/learner-preferences',{answers:data.record.answers,expectedRevision:1},arm)).status,403);
   assert.equal((await api('/api/study/configuration-time',{action:'open',sessionId:'before-orientation-'+arm},arm)).status,409);
   const wrong=Object.fromEntries(measures.onboardingChecks.map(q=>[q.id,q.options.find(o=>o.value!==q.correctValue).value]));
   const retry=await api('/api/study/orientation',{answers:wrong},arm);assert.equal(retry.status,400);assert.equal(retry.itemFeedback.length,measures.onboardingChecks.length);
   assert.equal((await api('/api/study/state',null,arm)).data.orientation.status,'pending');
   assert.equal(orientation.ruleItem.code,'B18');
   assert(!orientation.ruleItem.correctValue);
   const operations=Object.fromEntries(measures.onboardingChecks.map(q=>[q.id,q.correctValue]));
   assert.equal((await api('/api/study/orientation',{answers:operations},arm)).status,400);
   const orientationReceipt=await api('/api/study/orientation',{answers:{...operations,baseline_rule_boundary:arm==='A'?4:2}},arm);
   assert.equal(orientationReceipt.status,200);
   assert.equal(orientationReceipt.data.orientation.status,'complete');
   const ready=(await api('/api/learning/learner-preferences',null,arm)).data;assert.equal(ready.preparation.stage,'configuration');assert.equal(ready.enabled,arm!=='A');
   const sessionId='configuration-http-'+arm;
   const opened=await api('/api/study/configuration-time',{action:'open',sessionId},arm);assert.equal(opened.status,200);assert.equal(opened.data.run.firstSessionClock.pausedForConfiguration,false);
   await new Promise(resolve=>setTimeout(resolve,40));
   const paused=await api('/api/study/configuration-time',{action:'pause',sessionId},arm);assert.equal(paused.status,200);assert.equal(paused.data.run.firstSessionClock.pausedForConfiguration,false);assert(paused.data.timing.creditedMs>0);
   assert.equal((await api('/api/study/configuration-time',{action:'open',sessionId},arm)).status,200);
   if(arm==='A'){
    assert.equal((await api('/api/learning/learner-preferences',{answers:C.defaults(),expectedRevision:1},arm)).status,403);
    assert.equal((await api('/api/study/confirm-defaults',{},arm)).status,200);
   }else{const saved=await api('/api/learning/learner-preferences',{answers:ready.record.answers,selectionSource:'defaults_button',priorities:['try_default'],expectedRevision:1},arm);assert.equal(saved.status,200,JSON.stringify(saved));}
   assert.equal((await api('/api/learning/learner-preferences',null,arm)).data.preparation.stage,'ready');
   const configured=(await api('/api/study/state',null,arm)).data.run;assert.equal(configured.firstSessionClock.pausedForConfiguration,false);assert.equal(configured.configurationTiming.active,null);assert(configured.configurationTiming.episodes.some(e=>e.status==='completed'));
   assert.equal((await api('/api/study/configuration-time',{action:'open',sessionId},arm)).status,409,'保存后不得继续扣除配置时间');
   assert.equal((await api('/api/learning/research-controls',{profile:{}},arm)).status,403,'不能绕开分组修改策略');
   const review=await api('/api/study/review',null,arm);assert.equal(review.status,409,'未完成阶段时回顾关闭');
  }
  assert.equal(new Set(Object.values(ids)).size,3);assert.deepEqual(baseline.A,baseline.B);assert.deepEqual(baseline.B,baseline.C);check('三组同功能介绍与可重试操作检查、配置前门槛、open/pause/save计时、A锁定与B/C同权限');
  const a=(await api('/api/learning/snapshot',null,'A'));
  const snapshot=await api('/api/learning/snapshot',{generation:a.generation,baseRevision:a.revision,snapshot:{...(a.snapshot||{}),currentChapterId:'V14-C1',currentUnitId:'GH-01-K01',note:'只属于A组的合成记录'}},'A');assert.equal(snapshot.status,200,JSON.stringify(snapshot));
  assert.notEqual((await api('/api/learning/snapshot',null,'C')).snapshot?.note,'只属于A组的合成记录');
  const ordinary=await api('/api/auth/me',{});assert.notEqual(ordinary.participant.participantId,ids.A);assert.equal((await api('/api/learning/snapshot')).snapshot?.note||'','');check('同账号各组学习快照隔离，普通学习历史独立');
  const point=course.modules[0].knowledgePoints[0];assert.equal(point.formativeQuiz.questions.length,registry.formativeCount(registry.version));assert.equal(point.formativeQuiz.adaptive,false);
  const answer={chapterId:'V14-C1',unitId:point.id+'-formative',phase:'formative',answers:point.formativeQuiz.questions.map(q=>({questionId:q.id,response:q.type==='multiple'?q.answer:q.answer[0]}))};
  await completeCore(point.id,'B');
  const eventPayload={eventType:'courseware_challenge_result',unitId:point.id,sceneType:'game',data:{core_scene_version:'openmaic-core-v2',resource_id:point.id+':game',knowledge_point_id:point.id,scene_type:'game',independent:false,attempt_id:'three-arm-core-synthetic',evidence_scope:'openmaic_game_attempt',feedback_version:'openmaic-games-20261102-v1',parameters:{task:'outputs',round:0,values:[-2,-3,3]}}};
  assert.equal((await api('/api/learning/event',{type:'interaction',payload:eventPayload},'B')).status,200);
  const blockedByCore=await api('/api/learning/quiz/submit',answer,'B');
  assert.equal(blockedByCore.code,'core_learning_task_required','旧版记录不能替代已开始的分步互动');
  for(const [task,round,values] of [['reason',0,[1]],['reason',0,[0]],['outputs',1,[0,-1,1]],['reason',1,[0]]]){
    const data={...eventPayload.data,attempt_id:crypto.randomUUID(),parameters:{task,round,values}};
    const response=await api('/api/learning/event',{type:'interaction',payload:{...eventPayload,data}},'B');
    assert.equal(response.status,200);
    if(task==='reason'&&values[0]===1)assert.equal((await api('/api/learning/quiz/submit',answer,'B')).code,'core_learning_task_required');
  }
  assert.equal((await api('/api/learning/quiz/submit',{...answer,answers:answer.answers.slice(0,1)},'B')).status,400,'未完成的检测不能进入后续阶段');
  assert.equal((await api('/api/learning/learner-preferences',{answers:(await api('/api/learning/learner-preferences',null,'B')).data.record.answers,expectedRevision:2},'B')).status,403);
  assert.equal((await api('/api/study/calibrate',{action:'keep'},'B')).status,403);
  const second=course.modules[0].knowledgePoints[1];
  const secondQuiz={chapterId:course.id,unitId:second.id+'-formative',phase:'formative',
    answers:second.formativeQuiz.questions.map(q=>({questionId:q.id,response:q.type==='multiple'?q.answer:q.answer[0]}))};
  const prior=await api('/api/learning/snapshot',null,'B');
  const stalePosition={generation:prior.generation,baseRevision:prior.revision,
    snapshot:{currentChapterId:course.id,currentUnitId:secondQuiz.unitId,note:'恢复首课时保留这条笔记'}};
  const oldTab=await api('/api/learning/snapshot',stalePosition,'B');
  assert.equal(oldTab.status,200);
  const complete=await api('/api/learning/quiz/submit',answer,'B');assert.equal(complete.status,200,JSON.stringify(complete));
  const restored=await api('/api/learning/snapshot',null,'B');
  assert.equal(restored.snapshot.currentUnitId,answer.unitId);
  assert.equal(restored.snapshot.note,stalePosition.snapshot.note);
  const blockedByFeedback=result=>{
    assert.equal(result.status,409);
    assert.equal(result.code,'study_first_lesson_calibration_required');
    assert.equal(result.unitId,answer.unitId);
  };
  blockedByFeedback(await api('/api/learning/snapshot',{...stalePosition,baseRevision:restored.revision},'B'));
  assert.equal((await api('/api/learning/snapshot',null,'B')).revision,restored.revision);
  blockedByFeedback(await api('/api/study/phase-clock',{unitId:second.id},'B'));
  blockedByFeedback(await api('/api/learning/core-formative-choice',{unitId:second.id,action:'eligibility'},'B'));
  blockedByFeedback(await api('/api/learning/quiz/submit',{chapterId:course.id,phase:'post',unitId:'V14-C1-post'},'B'));
  await completeCore(second.id,'B');
  blockedByFeedback(await api('/api/learning/quiz/submit',secondQuiz,'B'));
  assert.equal((await api('/api/study/state',null,'B')).data.run.firstLessonCalibrationRequired,true);
  assert.equal((await api('/api/study/calibrate',{action:'change'},'B')).status,400);
  assert.equal((await api('/api/study/review',null,'B')).status,409);assert.equal((await api('/api/study/review',null,'C')).status,409);check('共同检测整批提交；只完成一个知识点仍不能提前回顾');
  const before=(await api('/api/learning/learner-preferences',null,'C')).data.record;
  const changed=structuredClone(before.answers);changed.D4={value:'sidebar',reason:'try',note:''};
  assert.equal((await api('/api/learning/learner-preferences',{answers:changed,expectedRevision:before.revision},'C')).status,403,'C在普通学习中不可修改');
  assert.equal((await api('/api/learning/learner-preferences',null,'B')).data.record.answers.D4.value,'inline');
  const firstWindow=(await api('/api/learning/learner-preferences',null,'B')).data;assert.equal(firstWindow.configurationWindow.kind,'first_lesson_calibration');
  assert.equal((await api('/api/study/calibrate',{action:'keep'},'B')).status,200);assert.equal((await api('/api/study/calibrate',{action:'keep'},'B')).status,200);
  assert.equal((await api('/api/study/state',null,'B')).data.run.firstLessonCalibrationRequired,false);
  assert.equal((await api('/api/learning/quiz/submit',secondQuiz,'B')).code,'core_learning_task_required','反馈前提前上报的互动不能抵扣第二课任务');
  assert.equal((await api('/api/study/phase-clock',{unitId:second.id},'B')).status,200);
  assert.equal((await api('/api/learning/learner-preferences',null,'B')).data.record.revision,firstWindow.record.revision);
  assert.equal((await api('/api/learning/learner-preferences',{answers:changed,expectedRevision:2},'B')).status,403,'保留后关闭首课窗口');check('学习中前后端均锁定B/C设置');
  for(const module of require('../app/shared/study-stages').stages.map(s=>({...s,knowledgePoints:s.points.map(id=>course.modules.flatMap(m=>m.knowledgePoints).find(p=>p.id===id))}))){
   for(const p of module.knowledgePoints){
    await completeCore(p.id,'C');
    const result=await api('/api/learning/quiz/submit',{chapterId:course.id,unitId:p.id+'-formative',phase:'formative',answers:p.formativeQuiz.questions.map(q=>({questionId:q.id,response:q.type==='multiple'?q.answer:q.answer[0]}))},'C');
    assert.equal(result.status,200,JSON.stringify(result));
    if(p.id===point.id){
     blockedByFeedback(await api('/api/learning/quiz/submit',secondQuiz,'C'));
     const saved=await api('/api/study/calibrate',{action:'no_exposure'},'C');
     assert.equal(saved.status,200);
     assert.ok(saved.data.firstLessonCalibratedAt);
     assert.equal(saved.data.firstLessonCalibrationRequired,false);
     check('首课反馈拦截快照、计时、后续检测与提前互动，保留和未体验分别保存');
    }
   }
   if(!module.review)continue;
   assert.equal((await api('/api/learning/learner-preferences',null,'C')).data.enabled,false,'检测完成也要等回顾决策后开放');
   assert.equal((await api('/api/study/phase-effort',{stage:'S1',value:3},'C')).status,200);
   assert.equal((await api('/api/study/review',null,'C')).status,200);
   const decision={stage:module.id,focusAnchor:'too_late_or_shallow',decision:'change',reason:'提示还不够具体，想换成分步讲解。'};
   assert.equal((await api('/api/study/review',{...decision,focusAnchor:null},'C')).status,400);
   assert.equal((await api('/api/study/review',{...decision,reason:'   '},'C')).status,400);
   assert.equal((await api('/api/study/review',{...decision,decision:'bypass'},'C')).status,400);
   assert.equal((await api('/api/study/review',decision,'C')).status,200);
   const open=(await api('/api/learning/learner-preferences',null,'C')).data;assert.equal(open.enabled,true);assert.equal(open.configurationWindow.kind,'stage_review_configuration');
   const blocked=await api('/api/learning/quiz/submit',{chapterId:course.id,unitId:point.id+'-formative',phase:'formative',answers:answer.answers},'C');assert.equal(blocked.status,409,'尚未保存配置不能绕过窗口提交');
   assert.equal((await api('/api/learning/learner-preferences',{answers:changed,expectedRevision:open.record.revision-1},'C')).status,409,'窗口内旧版本不能覆盖');
   assert.equal((await api('/api/learning/learner-preferences',{answers:changed,priorities:['independent_space'],expectedRevision:open.record.revision},'C')).status,200);
   assert.equal((await api('/api/learning/learner-preferences',null,'C')).data.enabled,false,'保存后立即关闭窗口');
  }
  check('阶段回顾后的配置窗口、旧版本冲突与保存后锁定均由服务器执行');
  for(const module of require('../app/shared/study-stages').stages.map(s=>({...s,knowledgePoints:s.points.map(id=>course.modules.flatMap(m=>m.knowledgePoints).find(p=>p.id===id))}))){
   for(const p of module.knowledgePoints){if(p.id===point.id)continue;await completeCore(p.id,'B');const result=await api('/api/learning/quiz/submit',{chapterId:course.id,unitId:p.id+'-formative',phase:'formative',answers:p.formativeQuiz.questions.map(q=>({questionId:q.id,response:q.type==='multiple'?q.answer:q.answer[0]}))},'B');assert.equal(result.status,200,JSON.stringify(result));}
   if(!module.review)continue;
   assert.equal((await api('/api/study/phase-effort',{stage:'S1',value:3},'B')).status,200);
   const review=(await api('/api/study/review',null,'B')).data;assert.equal(review.pendingStage.id,module.id);assert.equal(review.reviewFactsPolicy,'linked-help-experience');assert(Array.isArray(review.configurationHistory));assert.deepEqual(review.phases.map(p=>p.id),[module.id]);assert.equal(review.linked,null);
   const ordinaryFacts=(await api('/api/study/review',null,'C')).data;assert.equal(ordinaryFacts.reviewFactsPolicy,'unlinked-basic-facts');assert.equal(ordinaryFacts.configurationHistory,undefined);assert.equal(ordinaryFacts.phases,undefined);assert(ordinaryFacts.results.length>0);assert(Array.isArray(ordinaryFacts.basicSettings));assert(ordinaryFacts.basicHelpCounts);assert.equal(ordinaryFacts.linked,null);
   const saved=await api('/api/study/review',{stage:module.id,focusAnchor:'matched_well',decision:'keep',reason:'合成测试：保持并观察下一阶段独立作答'},'B');assert.equal(saved.status,200,JSON.stringify(saved));
  }
  assert.equal((await api('/api/study/survey',{stage:'final',answers:{}},'B')).status,409);
  assert.equal((await api('/api/study/phase-effort',{stage:'S2',value:3},'B')).status,200);
  const postForm=(await api('/api/study/state',null,'B')).data.run.assessmentOrder[1],postQuestions=registry.forVersion(registry.version).questions('post',postForm);
  const post=await api('/api/learning/quiz/submit',{chapterId:course.id,unitId:course.id+'-post',phase:'post',answers:postQuestions.map(q=>({questionId:q.id,response:q.type==='short_answer'?'__unknown__':q.type==='multiple'?q.answer:q.answer[0]}))},'B');
  assert.equal(post.status,200,JSON.stringify(post));
  const final=(await api('/api/study/survey?stage=final',null,'B')).data;
  assert.equal(final.items.length,measures.surveys.filter(q=>q.time==='即时后测后'&&q.group.split(' ').includes('B')).length);
  assert(final.items.every(q=>!q.scoringGuide));
  const finalAnswers=surveyAnswers(final.items);
  assert.equal((await api('/api/study/survey',{stage:'final',answers:finalAnswers},'B')).status,409,'后测后须先回顾');
  assert.equal((await api('/api/study/review',{stage:'final'},'B')).status,409,'须先打开回顾');
  assert.equal((await api('/api/study/review',{stage:'final'},'B')).status,409,'失败的确认不能伪造打开回顾记录');
  assert.equal((await api('/api/study/review',null,'B')).data.finalReview,true);
  const finalReview={stage:'final',focusAnchor:'mostly_independent'};
  assert.equal((await api('/api/study/review',{...finalReview,decision:'change'},'B')).status,400);
  assert.equal((await api('/api/study/review',{stage:'final'},'B')).status,400);
  assert.equal((await api('/api/study/review',finalReview,'B')).status,200);
  assert.equal((await api('/api/study/review',finalReview,'B')).status,200,'确认回顾可安全重试');
  assert.equal((await api('/api/study/survey',{stage:'final',answers:{...finalAnswers,post_trust_goal:'unknown'}},'B')).status,400);
  const finalReceipt=await api('/api/study/survey',{stage:'final',answers:{...finalAnswers,agent_control:'unknown',autonomy19:5}},'B');
  assert.equal(finalReceipt.status,200);
  assert.equal(finalReceipt.data.answers.agent_control,'unknown');
  assert.equal(finalReceipt.data.subscales.autonomySatisfaction.total,2);
  assert.equal(finalReceipt.data.subscales.autonomySatisfaction.mean,4);
  assert.equal((await api('/api/study/survey?stage=final',null,'A')).data.items.length,measures.surveys.filter(q=>q.time==='即时后测后'&&q.group.split(' ').includes('A')).length);
  const aFinal=(await api('/api/study/survey?stage=final',null,'A')).data.items;
  assert.ok(aFinal.some(q=>q.code==='P25')&&!aFinal.some(q=>q.id==='configuration_burden'),'A组了解所用设置，只有可编辑组回答配置负担');
  const outcomes='/api/learning/proactive/outcomes';
  assert.equal((await api('/api/study/final-feedback',null,'B')).status,409,'独立测量结束前不能读取答案');
  assert.equal((await api('/api/study/survey?stage=followup',null,'B')).status,409,'随访问卷在调节任务后开放');
  const lockedOutcome=(await api(outcomes+'?chapterId='+course.id,null,'B')).data;
  assert.equal(lockedOutcome.retentionDelayHours,24);
  assert.equal(lockedOutcome.followupTiming.unlockAfterHours,24);
  assert.equal(lockedOutcome.followupTiming.windowStartHours,60);
  assert.equal(lockedOutcome.followupTiming.windowEndHours,84);
  assert.equal(Date.parse(lockedOutcome.retentionWindow.unlockAt)-Date.parse(lockedOutcome.followupAnchor.at),24*3600000);
  assert.match(lockedOutcome.stages.find(stage=>stage.id==='retention').reason,/满 24 小时/);
  const lockedTask=await api('/api/study/regulation',null,'B');
  assert.equal(lockedTask.data.status,'locked');
  const tooEarly=await api('/api/study/regulation',{action:'start',runId:ids.B,revision:0,requestId:crypto.randomUUID()},'B');
  assert.equal(tooEarly.status,409);
  assert.equal(tooEarly.message,lockedTask.data.reason);
  assert.match(tooEarly.message,/满 24 小时/);
  assert.equal((await api(outcomes+'/start',{chapterId:course.id,stageId:'transfer'},'B')).status,409);
  assert.equal((await api('/api/study/judgment',{action:'start'},'B')).status,409);
  const SQL=await require('sql.js')();
  async function setElapsedAfterPost(elapsedMs){
    await stop();
    const fixture=new SQL.Database(fs.readFileSync(env.DB_PATH));
    fixture.run("UPDATE quiz_results SET created_at=? WHERE user_id=? AND phase='post'",[new Date(Date.now()-elapsedMs).toISOString(),ids.B]);
    fs.writeFileSync(env.DB_PATH,Buffer.from(fixture.export()));
    fixture.close();
    await boot();
    return (await api(outcomes+'?chapterId='+course.id,null,'B')).data;
  }
  const justBefore=await setElapsedAfterPost(24*3600000-60000);
  assert.equal(justBefore.retentionWindow.status,'waiting');
  assert.equal((await api(outcomes+'/start',{chapterId:course.id,stageId:'retention'},'B')).status,409);
  const afterUnlock=await setElapsedAfterPost(24*3600000);
  assert.equal(afterUnlock.retentionWindow.status,'open');
  assert.equal(afterUnlock.stages.find(stage=>stage.id==='retention').status,'available');
  assert.equal((await api(outcomes+'/start',{chapterId:course.id,stageId:'transfer'},'B')).status,409);
  assert.equal((await api('/api/study/regulation',null,'B')).data.status,'locked');
  check('后测满 24 小时开放保持测验，近迁移与调节任务继续按完成顺序开放');
  for(const stageId of ['retention','transfer']){
   const started=await api(outcomes+'/start',{chapterId:course.id,stageId},'B');assert.equal(started.status,200,JSON.stringify(started));
   const state=(await api(outcomes+'?chapterId='+course.id,null,'B')).data,stage=state.stages.find(s=>s.id===stageId);assert.ok(stage.items.length);
   const done=await api(outcomes+'/submit',{chapterId:course.id,stageId,sessionId:started.sessionId,responses:Object.fromEntries(stage.items.map(q=>[q.id,q.options?.[0]?.value||'A']))},'B');assert.equal(done.status,200,JSON.stringify(done));
  }
  assert.equal((await api('/api/study/final-feedback',null,'B')).status,409,'调节迁移结束前不能读取答案');
  const instrument=require('../lib/assessments/regulation-transfer-r65');
  let regulation=(await api('/api/study/regulation',null,'B')).data;assert.equal(regulation.status,'available');
  assert.equal(regulation.instrumentVersion,instrument.version);
  const regulate=async(action,answers)=>{const body={runId:ids.B,revision:regulation.revision||0,requestId:crypto.randomUUID(),action,...(action==='start'?{}:{taskId:regulation.taskId,phase:regulation.phase}),...(answers?{answers}:{})};const result=await api('/api/study/regulation',body,'B');assert.equal(result.status,200,JSON.stringify(result));regulation=result.data;return body;};
  await regulate('start');await regulate('begin');assert.equal((await api('/api/learning/assistant/ask',{question:'调节任务期间索要提示'},'B')).status,409);
  const resumedBrowser=await require('playwright-core').chromium.launch({channel:'chrome',headless:true});
  try{
   const page=await resumedBrowser.newPage({viewport:{width:390,height:844}});
   await page.goto(base+'/?study=B');
   await page.locator('#auth-gate').waitFor();
   await page.locator('#login-identifier').fill('三组隔离验收');
   await page.locator('#login-password').fill('synthetic-test-password');
   const [login]=await Promise.all([
    page.waitForResponse(response=>response.url().endsWith('/api/auth/login')&&response.request().method()==='POST'),
    page.locator('#login-submit').click()
   ]);
   assert.equal(login.status(),200);
   const account=await login.json();
   assert.equal(account.participant.study.id,ids.B);
   assert.equal(account.participant.study.regulationActive,true);
   await page.locator('#auth-gate').waitFor({state:'hidden'});
   await page.waitForFunction(()=>learningSnapshotReady);
   const dialog=page.locator('#regulation-transfer-dialog');
   const guard=page.locator('#regulation-course-guard');
   const saveAndClose=dialog.getByRole('button',{name:'保存并关闭',exact:true});
   const learn=page.locator('#learn-view');
   if(await learn.getAttribute('class').then(value=>!value.split(/\s+/).includes('active'))){
    await page.locator('[data-view="learn"]').first().click();
   }
   await page.waitForFunction(()=>document.body.hasAttribute('data-regulation-protected'));
   const isOpen=await page.evaluate(()=>RegulationTransferUI.opened);
   if(isOpen)await saveAndClose.click();
   await guard.getByRole('button',{name:'继续调节任务',exact:true}).click();
   await dialog.waitFor();
   await saveAndClose.click();
   await dialog.waitFor({state:'hidden'});
   await guard.waitFor();
   assert.equal(await guard.locator('[data-regulation-deadline]').isVisible(),false);
  }finally{await resumedBrowser.close();}
  regulation=(await api('/api/study/regulation',null,'B')).data;
  const blockedSkip={runId:ids.B,revision:regulation.revision,requestId:crypto.randomUUID(),action:'skip',taskId:regulation.taskId,phase:regulation.phase};
  assert.equal((await api('/api/study/regulation',blockedSkip,'B')).status,409);
  while(regulation.phase!=='summary'){
   if(regulation.task.kind==='scenario'){
    const pause=regulation.taskId==='pause_case';
    await regulate('next',{choice:'change',configPlan:pause?{D1:'selective',D4:'sidebar'}:{D1:'selective',D3:'guided'},reasonChoice:'custom',reasonCustom:'合成理由',
      evidenceChoice:pause?'independent_and_crowded':'repeated_after_hint',verificationChoice:pause?'independent_and_visible':'independent_and_unstuck'});
   }
   else if(regulation.phase==='attempt'){
    assert(!('rubric' in regulation.task)&&!('mathKeys' in regulation.task));
    assert.deepEqual(regulation.task.question.options.map(o=>o.value).sort(),['A','B','C','D']);
    await regulate('next',{initialAnswer:regulation.task.question.options[0].value,initialReason:[regulation.taskId==='sensor'?'left':'four']});
   }
   else if(regulation.phase==='support'){
    if(regulation.taskId==='sensor'){
     await regulate('inspect',{inspection:'left'});
     await regulate('next',{inspectionConclusion:'insufficient'});
    }
    else{
     await regulate('inspect',{inspection:'four'});
     await regulate('next',{inspectionConclusion:'two'});
    }
   }
   else if(regulation.phase==='check')await regulate('next',{checkAnswer:regulation.task.question.options[0].value});
   else if(regulation.phase==='reflect'){await regulate('update',{reflectionDecision:regulation.task.decisions[0].value});await regulate('next',{reflectionConclusion:regulation.task.conclusions[0].value,reflectionReasonChoice:'custom',reflectionReasonCustom:'合成测试：依据新记录更新决定'});}
   else assert.fail('未预期的调节任务阶段：'+regulation.phase);
  }
  assert.equal(regulation.configurationReviews.length,2);const regulationFinish=await regulate('finish');assert.match(JSON.stringify(regulation.configurationReviews),/先留一次自查/);assert.equal(regulation.status,'submitted');assert.equal((await api('/api/study/regulation',regulationFinish,'B')).data.status,'submitted');
  assert.equal((await api('/api/study/final-feedback',null,'B')).status,409,'随访问卷提交前不能读取答案');
  const beforeFollowup=(await api(outcomes+'?chapterId='+course.id,null,'B')).data;
  assert.equal(beforeFollowup.answerReviewReleased,false);
  assert(beforeFollowup.stages.every(stage=>stage.review.items.every(item=>!Object.hasOwn(item,'correctOption'))));
  const followup=(await api('/api/study/survey?stage=followup',null,'B')).data;
  assert.equal(followup.items.length,measures.surveys.filter(q=>q.time==='三天后主要测验完成后'&&q.group.split(' ').includes('B')).length);
  const answers={...surveyAnswers(followup.items),followup_practice:2,followup_resources:[2,3],followup_math_help:[9],followup_regulation_help:[9],followup_interruption:1};
  for(const value of [[10],[1,9]])assert.equal((await api('/api/study/survey',{stage:'followup',answers:{...answers,followup_math_help:value}},'B')).status,400);
  const savedFollowup=await api('/api/study/survey',{stage:'followup',answers},'B');
  assert.equal(savedFollowup.status,200,JSON.stringify(savedFollowup));
  assert.equal(savedFollowup.data.answers.followup_issue_detail,null);
  const finalFeedback=await api('/api/study/final-feedback',null,'B');assert.equal(finalFeedback.status,200,JSON.stringify(finalFeedback));assert(finalFeedback.data.available);assert.deepEqual(finalFeedback.data.phases.map(p=>p.phase),['pre','post']);assert(finalFeedback.data.phases.every(p=>p.items.some(q=>q.submitted&&q.correctAnswer)));assert(finalFeedback.data.phases[0].items.some(q=>q.submitted&&q.rubric&&q.correct===null),'未评分简答保留待评分状态');assert.deepEqual(finalFeedback.data.delayed.map(p=>p.id),['retention','transfer']);
  assert.equal((await api('/api/study/final-feedback',null,'A')).status,409,'其他轮次不能读取已完成轮次的反馈');
  const scores=Object.fromEntries(instrument.taskOrder.map(id=>[id,[2,1,2]]));
  const packet=await api('/api/admin/three-arm/regulation-rating?runId='+encodeURIComponent(ids.B),null,'',admin);assert.equal(packet.status,200,JSON.stringify(packet));assert(!('runId'in packet.data));
  assert.equal(packet.data.rubric.filter(card=>card.kind==='behavior').flatMap(card=>card.scoringAnchors).length,18);
  const regulationRating=await api('/api/admin/three-arm/regulation-rating',{runId:ids.B,rater:'synthetic_rater',scores},'',admin);assert.equal(regulationRating.status,200,JSON.stringify(regulationRating));
  const actual=regulationRating.data.automaticEvidence;
  assert.equal(actual.behavior.sensor.directContinue,false);
  assert.equal(actual.behavior.sensor.scores[1],1);
  assert.deepEqual(actual.behavior.sensor.planExecution,{planned:['left'],opened:['left'],overlap:['left'],relation:'as_planned',changed:false,directContinue:false});
  assert.deepEqual(actual.behavior.sensor.inspectionJudgment,{choice:'insufficient',correct:true});
  assert.equal(actual.behavior.sensor.inspectionSequence.revised,null);
  assert.deepEqual(actual.behavior.rule_evidence.inspectionJudgment,{choice:'two',correct:true});
  const expectedRating=instrument.summarizeRatings({...scores,...Object.fromEntries(Object.entries(actual.behavior).map(([id,e])=>[id,[...e.scores,scores[id][2]]]))});
  assert.equal(regulationRating.data.behaviorScore,expectedRating.behaviorScore);assert.equal(regulationRating.data.scenarioScore,10);assert.equal(actual.scenarioAutoScore,12);
  assert.equal((await api('/api/admin/three-arm/regulation-rating',{runId:ids.B,rater:'synthetic_rater',scores},'',admin)).data.behaviorScore,expectedRating.behaviorScore);check('两道行为任务、两道情境题、答案保护和盲评分提交通过');
  const browser=await require('playwright-core').chromium.launch({channel:'chrome',headless:true});
  try{
   const student=await browser.newPage({viewport:{width:1366,height:900}});await student.goto(base+'/?study=B');await student.locator('#login-identifier').fill('三组隔离验收');await student.locator('#login-password').fill('synthetic-test-password');await student.locator('#login-submit').click();await student.locator('#auth-gate').waitFor({state:'hidden'});await student.evaluate(()=>ThreeArmStudyUI.openTasks());await student.getByRole('button',{name:'查看独立测量反馈',exact:true}).click();await student.getByRole('heading',{name:'独立测量教学反馈',exact:true}).waitFor();assert(await student.locator('#three-arm-dialog').getByText('等待人工评分',{exact:false}).count());await student.screenshot({path:path.join(dir,'学生端-独立测量教学反馈.png')});await student.close();check('学生端完成后反馈展示已提交作答并保留待人工评分状态');
   const page=await browser.newPage({viewport:{width:1366,height:900}});
   await page.goto(base+'/three-arm-admin.html');if(await page.locator('#study-admin-token').isVisible()){await page.locator('#study-admin-token').fill(admin);await page.locator('#study-admin-enter').click();}
   await page.getByRole('button',{name:'旧流程：匿名调节迁移评分',exact:true}).click();await page.getByRole('heading',{name:'旧流程：调节迁移评分',exact:true}).waitFor();await page.getByLabel('评分人编号',{exact:true}).fill('synthetic_browser_rater');for(const select of await page.locator('fieldset').nth(2).locator('select').all())await select.selectOption('2');await page.screenshot({path:path.join(dir,'管理端-匿名调节迁移盲法评分.png')});await page.getByRole('button',{name:'保存这份盲法评分',exact:true}).first().click();await page.getByText(/^评分已保存：行为调节 .*；情境判断 /).waitFor();await page.getByRole('button',{name:'返回管理',exact:true}).click();
   await page.getByRole('button',{name:'数据核查与逐表导出',exact:true}).click();await page.getByLabel('导出数据来源').selectOption('preview');
   const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'下载轮次核查摘要 CSV',exact:true}).click();const csvDownload=await downloadPromise;await csvDownload.saveAs(path.join(dir,'轮次核查.csv'));assert.match(fs.readFileSync(path.join(dir,'轮次核查.csv'),'utf8'),/protocolFingerprint/);
   await page.getByLabel('协助对应学习轮次').selectOption(ids.B);await page.getByLabel('主试编号',{exact:true}).fill('合成主试');await page.getByLabel('主试事实记录').fill('合成网络断开30秒，指导刷新，未提供解题帮助');await page.getByRole('button',{name:'保存主试记录',exact:true}).click();await page.getByText('主试记录已保存，并纳入完整研究记录导出。',{exact:true}).waitFor();await page.screenshot({path:path.join(dir,'管理端-数据核查与主试记录.png')});await page.getByRole('button',{name:'返回管理',exact:true}).click();
   await page.getByRole('button',{name:'查看介入与静默回放',exact:true}).click();await page.getByRole('heading',{name:'介入与静默回放',exact:true}).waitFor();await page.getByLabel('回放数据来源').selectOption('preview');await page.getByRole('button',{name:'读取所选版本',exact:true}).click();await page.getByRole('button',{name:'下载回放与人工标注文件',exact:true}).waitFor();await page.screenshot({path:path.join(dir,'管理端-决策回放.png')});await page.getByRole('button',{name:'返回管理',exact:true}).click();
   const recovery=await browser.newPage();let surveyWrites=0;
   await recovery.route('**/api/study/survey',async route=>{if(route.request().method()!=='POST')return route.continue();surveyWrites++;const response=await route.fetch();if(surveyWrites===1)return route.fulfill({status:200,contentType:'application/json',body:''});return route.fulfill({response});});
   await recovery.goto(base+'/?study=A');await recovery.locator('[data-auth-mode=register]').click();await recovery.locator('#nickname').fill('网络恢复合成验收');await recovery.locator('#register-password').fill('synthetic-browser-password');await recovery.locator('#register-password-confirm').fill('synthetic-browser-password');await recovery.locator('#login-submit').click();await recovery.locator('#auth-gate').waitFor({state:'hidden'});
   await recovery.locator('[data-view=learn]').first().click();await recovery.locator('#three-arm-dialog[open]').waitFor();await recovery.getByRole('button',{name:'进入体验',exact:true}).click();await recovery.locator('#three-arm-dialog [data-study-question]').first().waitFor();for(const field of await recovery.locator('#three-arm-dialog [data-study-question]').all()){if(await field.locator('textarea').count())await field.locator('textarea').fill('合成回答');else {const options=field.locator('input[type=radio]');await options.nth(Math.min(2,await options.count()-1)).check();}};await recovery.locator('#three-arm-dialog').getByRole('button',{name:'保存并继续',exact:true}).click();await recovery.waitForFunction(()=>Boolean(ThreeArmStudyUI.run?.baselineAt));
   const recoveredRun=await recovery.evaluate(()=>ThreeArmStudyUI.run.id);const recoveredExport=(await api('/api/admin/three-arm/export',null,'',admin)).data;assert.equal(surveyWrites,2);assert.equal(recoveredExport.records.filter(r=>r.run_id===recoveredRun&&r.kind==='survey'&&r.slot==='baseline').length,1,'响应丢失后的重试不能重复记录问卷');await recovery.close();check('问卷已保存但响应丢失时自动恢复，填写不丢失、记录不重复');
  }finally{await browser.close();}
  assert.equal((await api('/api/study/regulation',null,'B')).data.status,'submitted');
  const exported=await api('/api/admin/three-arm/export',null,'',admin);assert.equal(exported.status,200);assert.equal(exported.data.runs.length,4);assert.ok(exported.data.runs.every(r=>r.mode==='preview'));check('管理导出保留实验轮次与体验数据标记');
  assert.ok(exported.data.tables.quiz_results.length>18);
  assert.ok(exported.data.runs.find(r=>r.id===ids.B).firstLessonCalibratedAt);
  assert.equal(exported.data.records.filter(r=>r.run_id===ids.B&&r.kind==='first_lesson_calibration'&&r.document.action==='keep').length,1);
  assert.deepEqual(exported.data.records.filter(r=>r.run_id===ids.C&&r.kind==='first_lesson_calibration').map(r=>r.document.action),['no_exposure']);
  assert.deepEqual(exported.data.regulationTransfer.sessions.find(r=>r.runId===ids.B).responses.pause_case.configPlan,{D1:'selective',D4:'sidebar'});
  const delayedScores=exported.data.regulationTransfer.sessions.find(r=>r.runId===ids.B);
  assert.equal(delayedScores.responses.sensor.reflectionReasonCustom,'合成测试：依据新记录更新决定');
  const analysis=await api('/api/admin/three-arm/analysis?mode=preview',null,'',admin);
  assert.equal(analysis.status,200,JSON.stringify(analysis));
  const participant=analysis.data.participants.find(row=>row.runId===ids.B);
  assert.equal(participant.retentionMaxScore,6);
  assert.equal(participant.transferMaxScore,3);
  assert.equal(exported.data.manifest.schemaVersion,'three-arm-export-v2');assert.equal(exported.data.manifest.summaries.length,4);assert.equal(exported.data.manifest.summaries.find(r=>r.runId===ids.B).staffRecords,1);assert.ok('grading_regrade_audits' in exported.data.tables);
  const observation={runId:ids.B,category:'technical',operator:'合成主试',note:'合成幂等记录',requestId:'synthetic-retry-observation'};
  assert.equal((await api('/api/admin/three-arm/observation',observation,'B')).status,403);
  for(let i=0;i<2;i++)assert.equal((await api('/api/admin/three-arm/observation',observation,'',admin)).status,200);
  assert.equal((await api('/api/admin/three-arm/export',null,'',admin)).data.records.filter(r=>r.kind==='staff_observation'&&r.slot===observation.requestId).length,1,'主试记录重试不重复');check('逐表导出、字段字典、核查摘要及主试协助记录通过真实管理界面与权限检查');
  const issueCode=async receiptRef=>{const issued=await api('/api/admin/three-arm/wjx-code',{receiptRef,version:'synthetic-consent',verified:true},'',admin);assert.equal(issued.status,200,JSON.stringify(issued));return issued.data.code;};
  const unapproved=await issueCode('synthetic-pre-approval');
  assert.equal((await api('/api/study/enroll',{code:unapproved},'assigned')).status,409);
  assert.equal((await api('/api/admin/three-arm/baseline',{reviewer:'仅合成环境的教师确认',confirmed:true},'',admin)).status,200);
  const allocated=[];
  for(let i=0;i<6;i++){
    const reg=await api('/api/auth/register',{nickname:'合成正式分配'+i,password:'synthetic-test-password'},'','');
    const code=await issueCode('synthetic-verified-signature-'+i),formal=await api('/api/study/enroll',{code},'assigned',reg.token);
    assert.equal(formal.status,200,JSON.stringify(formal));assert.equal(formal.data.arm,'pending','正式入组先完成前测再分组');
    const baselineSurvey=(await api('/api/study/survey?stage=baseline',null,'assigned',reg.token)).data;
    assert.equal((await api('/api/study/survey',{stage:'baseline',answers:surveyAnswers(baselineSurvey.items)},'assigned',reg.token)).status,200);
    const run=(await api('/api/study/state',null,'assigned',reg.token)).data.run;
    const questions=registry.forVersion(run.assessmentVersion).questions('pre',run.assessmentOrder[0]);
    const submitted=await api('/api/learning/quiz/submit',{chapterId:'V14-C1',unitId:'V14-C1-pre',phase:'pre',answers:questions.map(q=>({questionId:q.id,response:q.type==='short_answer'?'__unknown__':q.type==='multiple'?q.answer:q.answer[0]}))},'assigned',reg.token);
    assert.equal(submitted.status,200,JSON.stringify(submitted));
    allocated.push((await api('/api/study/state',null,'assigned',reg.token)).data.run.arm);
    assert.equal((await api('/api/study/enroll',{code,arm:'A'},'assigned',reg.token)).data.id,formal.data.id);
  }
  for(const arm of ['A','B','C'])assert.equal(allocated.filter(x=>x===arm).length,2);check('正式分配区组平衡、同一账号不能自行换组、体验与正式数据分离');
  await stop();await boot();for(const arm of ['A','B','C'])assert.equal((await api('/api/study/state',null,arm)).data.run.id,ids[arm]);check('服务重启后轮次、配置和隔离关系保留');
  fs.writeFileSync(path.join(dir,'验收结果.json'),JSON.stringify({passed:true,checks},null,2));
 }finally{await stop();fs.closeSync(log);fs.rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
