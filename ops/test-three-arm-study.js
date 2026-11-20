"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),C=require('../app/shared/learner-preferences'),registry=require('../lib/assessments/functions-limits-registry'),measures=require('../lib/assessments/three-arm-measures-registry').current();
const surveyAnswers=items=>Object.fromEntries(items.map(q=>[q.id,q.type==='text'?'合成回答':q.type==='choice'?Math.min(2,q.options.length):3]));
async function main(){
 const output=path.join(root,'output/三组实验上线验收');fs.mkdirSync(output,{recursive:true});const dir=fs.mkdtempSync(path.join(output,'接口隔离-'));
 let port=await new Promise(r=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
 let base=`http://127.0.0.1:${port}`;const admin='synthetic-three-arm-admin';
 const env={...process.env,NODE_ENV:'test',LOCAL_REVIEW_MODE:'false',THREE_ARM_REVIEW_MIN_SECONDS:'0',HOST:'127.0.0.1',BASE_PATH:'',DB_PATH:path.join(dir,'synthetic.db'),ADMIN_TOKEN:admin,LOCAL_ADMIN_AUTH_BYPASS:'false',MAIN_LEARNING_PROTOCOL_FILE:'',LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',COACH_NARRATION_LLM_ENABLED:'false',PROACTIVE_EXPERIMENT_ID:path.basename(dir),PROACTIVE_EXPERIMENT_CHAPTER_ID:'V14-C1',PROACTIVE_POLICY_MODE:'active',PROACTIVE_ASSIGNMENT_SALT:'synthetic-only',PROACTIVE_PARTICIPATION_MODE:'implicit-pilot',PROACTIVE_EXPERIMENT_ARMS:'treatment_full',PROACTIVE_DISPLAY_ARMS:'treatment_full',PROACTIVE_ADAPTER_VERSION:'functions-limits-adapter-r2',PROACTIVE_OUTCOME_INSTRUMENT_VERSION:'functions-limits-retention-r4',RESEARCH_CONTROLS_ENABLED:'true',RESEARCH_CONTROLS_DEMO:'true',LEARNER_ONBOARDING_REQUIRED:'true',RATE_LIMIT_MAX:'5000'};
 const log=fs.openSync(path.join(dir,'server.log'),'w');let server;
 const checks=[];let token='';
 async function api(route,body,arm='',auth=token){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(auth?{Authorization:`Bearer ${auth}`} :{}),...(arm?{'X-Study-Arm':arm}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,...await r.json()};}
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
   assert.equal((await api('/api/study/orientation',{answers:Object.fromEntries(measures.onboardingChecks.map(q=>[q.id,q.correctValue]))},arm)).status,200);
   const ready=(await api('/api/learning/learner-preferences',null,arm)).data;assert.equal(ready.preparation.stage,'configuration');assert.equal(ready.enabled,arm!=='A');
   const sessionId='configuration-http-'+arm;
   const opened=await api('/api/study/configuration-time',{action:'open',sessionId},arm);assert.equal(opened.status,200);assert.equal(opened.data.run.firstSessionClock.pausedForConfiguration,false);
   await new Promise(resolve=>setTimeout(resolve,40));
   const paused=await api('/api/study/configuration-time',{action:'pause',sessionId},arm);assert.equal(paused.status,200);assert.equal(paused.data.run.firstSessionClock.pausedForConfiguration,false);assert(paused.data.timing.creditedMs>0);
   assert.equal((await api('/api/study/configuration-time',{action:'open',sessionId},arm)).status,200);
   if(arm==='A'){
    assert.equal((await api('/api/learning/learner-preferences',{answers:C.defaults(),expectedRevision:1},arm)).status,403);
    assert.equal((await api('/api/study/confirm-defaults',{},arm)).status,200);
   }else{const saved=await api('/api/learning/learner-preferences',{answers:ready.record.answers,expectedRevision:1},arm);assert.equal(saved.status,200,JSON.stringify(saved));}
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
  assert.equal((await api('/api/learning/quiz/submit',{...answer,answers:answer.answers.slice(0,1)},'B')).status,400,'不能仅答第一道就完成检测');
  const complete=await api('/api/learning/quiz/submit',answer,'B');assert.equal(complete.status,200,JSON.stringify(complete));
  assert.equal((await api('/api/study/review',null,'B')).status,409);assert.equal((await api('/api/study/review',null,'C')).status,409);check('共同检测整批提交；只完成一个知识点仍不能提前回顾');
  const before=(await api('/api/learning/learner-preferences',null,'C')).data.record;
  const changed=structuredClone(before.answers);changed.D4={value:'sidebar',reason:'try',note:''};
  assert.equal((await api('/api/learning/learner-preferences',{answers:changed,expectedRevision:before.revision},'C')).status,403,'C在普通学习中不可修改');
  assert.equal((await api('/api/learning/learner-preferences',null,'B')).data.record.answers.D4.value,'inline');
  assert.equal((await api('/api/learning/learner-preferences',{answers:changed,expectedRevision:2},'B')).status,403,'B与C采用相同修改窗口');check('学习中前后端均锁定B/C设置');
  for(const module of require('../app/shared/study-stages').stages.map(s=>({...s,knowledgePoints:s.points.map(id=>course.modules.flatMap(m=>m.knowledgePoints).find(p=>p.id===id))}))){
   for(const p of module.knowledgePoints){const result=await api('/api/learning/quiz/submit',{chapterId:course.id,unitId:p.id+'-formative',phase:'formative',answers:p.formativeQuiz.questions.map(q=>({questionId:q.id,response:q.type==='multiple'?q.answer:q.answer[0]}))},'C');assert.equal(result.status,200,JSON.stringify(result));}
   if(!module.review)continue;
   assert.equal((await api('/api/learning/learner-preferences',null,'C')).data.enabled,false,'检测完成也要等回顾决策后开放');
   const decision={stage:module.id,review_understanding:4,review_action:4,review_next_focus:'合成回答：先核对左右两侧的趋势',decision:'change'};
   assert.equal((await api('/api/study/review',{...decision,decision:'bypass'},'C')).status,400);
   assert.equal((await api('/api/study/review',decision,'C')).status,200);
   const open=(await api('/api/learning/learner-preferences',null,'C')).data;assert.equal(open.enabled,true);assert.equal(open.configurationWindow.kind,'stage_review_configuration');
   const blocked=await api('/api/learning/quiz/submit',{chapterId:course.id,unitId:point.id+'-formative',phase:'formative',answers:answer.answers},'C');assert.equal(blocked.status,409,'尚未保存配置不能绕过窗口提交');
   assert.equal((await api('/api/learning/learner-preferences',{answers:changed,expectedRevision:open.record.revision-1},'C')).status,409,'窗口内旧版本不能覆盖');
   assert.equal((await api('/api/learning/learner-preferences',{answers:changed,expectedRevision:open.record.revision},'C')).status,200);
   assert.equal((await api('/api/learning/learner-preferences',null,'C')).data.enabled,false,'保存后立即关闭窗口');
  }
  check('阶段回顾后的配置窗口、旧版本冲突与保存后锁定均由服务器执行');
  for(const module of require('../app/shared/study-stages').stages.map(s=>({...s,knowledgePoints:s.points.map(id=>course.modules.flatMap(m=>m.knowledgePoints).find(p=>p.id===id))}))){
   for(const p of module.knowledgePoints){if(p.id===point.id)continue;const result=await api('/api/learning/quiz/submit',{chapterId:course.id,unitId:p.id+'-formative',phase:'formative',answers:p.formativeQuiz.questions.map(q=>({questionId:q.id,response:q.type==='multiple'?q.answer:q.answer[0]}))},'B');assert.equal(result.status,200,JSON.stringify(result));}
   if(!module.review)continue;
   const review=(await api('/api/study/review',null,'B')).data;assert.equal(review.pendingStage.id,module.id);assert.equal(review.reviewFactsPolicy,'linked-help-experience');assert(Array.isArray(review.configurationHistory));assert.deepEqual(review.phases.map(p=>p.id),[module.id]);assert.equal(review.linked,null);
   const ordinaryFacts=(await api('/api/study/review',null,'C')).data;assert.equal(ordinaryFacts.reviewFactsPolicy,'linked-help-experience');assert.equal(ordinaryFacts.configurationHistory,undefined);assert.equal(ordinaryFacts.phases,undefined);assert.deepEqual(ordinaryFacts.results,[]);assert.equal(ordinaryFacts.linked,null);
   const saved=await api('/api/study/review',{stage:module.id,review_understanding:4,review_action:4,review_next_focus:'合成回答：先核对左右两侧的趋势',decision:'keep',reason:'合成测试：保持并观察下一阶段独立作答'},'B');assert.equal(saved.status,200,JSON.stringify(saved));
  }
  assert.equal((await api('/api/study/survey',{stage:'final',answers:{}},'B')).status,409);
  const postForm=(await api('/api/study/state',null,'B')).data.run.assessmentOrder[1],postQuestions=registry.forVersion(registry.version).questions('post',postForm);
  assert.equal((await api('/api/learning/quiz/submit',{chapterId:course.id,unitId:course.id+'-post',phase:'post',answers:postQuestions.map(q=>({questionId:q.id,response:q.type==='short_answer'?'__unknown__':q.type==='multiple'?q.answer:q.answer[0]}))},'B')).status,200);
  const final=(await api('/api/study/survey?stage=final',null,'B')).data;assert.equal(final.items.length,measures.surveys.filter(q=>q.time==='即时后测后'&&q.group.split(' ').includes('B')).length);assert(final.items.every(q=>!q.scoringGuide));const finalAnswers=surveyAnswers(final.items);assert.equal((await api('/api/study/survey',{stage:'final',answers:finalAnswers},'B')).status,409,'后测后须先回顾');assert.equal((await api('/api/study/review',{stage:'final'},'B')).status,409,'须先打开回顾');assert.equal((await api('/api/study/review',{stage:'final'},'B')).status,409,'失败的确认不能伪造打开回顾记录');assert.equal((await api('/api/study/review',null,'B')).data.finalReview,true);assert.equal((await api('/api/study/review',{stage:'final'},'B')).status,200);assert.equal((await api('/api/study/review',{stage:'final'},'B')).status,200,'确认回顾可安全重试');assert.equal((await api('/api/study/survey',{stage:'final',answers:surveyAnswers(final.items)},'B')).status,200);
  assert.equal((await api('/api/study/survey?stage=final',null,'A')).data.items.length,measures.surveys.filter(q=>q.time==='即时后测后'&&q.group.split(' ').includes('A')).length);
  const aFinal=(await api('/api/study/survey?stage=final',null,'A')).data.items;
  assert.ok(aFinal.some(q=>q.id==='configuration_understood')&&!aFinal.some(q=>q.id==='configuration_burden'),'A组了解所用设置，只有可编辑组回答配置负担');
  const outcomes='/api/learning/proactive/outcomes';
  assert.equal((await api('/api/study/final-feedback',null,'B')).status,409,'独立测量结束前不能读取答案');
  assert.equal((await api('/api/study/survey?stage=followup',null,'B')).status,409,'随访问卷在调节任务后开放');
  assert.equal((await api(outcomes+'/start',{chapterId:course.id,stageId:'transfer'},'B')).status,409);
  assert.equal((await api('/api/study/judgment',{action:'start'},'B')).status,409);check('阶段回顾、分组问卷及三天门槛');
  await stop();const SQL=await require('sql.js')(),database=new SQL.Database(fs.readFileSync(env.DB_PATH));database.run("UPDATE quiz_results SET created_at=? WHERE user_id=? AND phase='post'",[new Date(Date.now()-73*3600000).toISOString(),ids.B]);fs.writeFileSync(env.DB_PATH,Buffer.from(database.export()));database.close();await boot();
  for(const stageId of ['retention','transfer']){
   const started=await api(outcomes+'/start',{chapterId:course.id,stageId},'B');assert.equal(started.status,200,JSON.stringify(started));
   const state=(await api(outcomes+'?chapterId='+course.id,null,'B')).data,stage=state.stages.find(s=>s.id===stageId);assert.ok(stage.items.length);
   const done=await api(outcomes+'/submit',{chapterId:course.id,stageId,sessionId:started.sessionId,responses:Object.fromEntries(stage.items.map(q=>[q.id,q.options?.[0]?.value||'A']))},'B');assert.equal(done.status,200,JSON.stringify(done));
  }
  assert.equal((await api('/api/study/final-feedback',null,'B')).status,409,'调节迁移结束前不能读取答案');
  let regulation=(await api('/api/study/regulation',null,'B')).data;assert.equal(regulation.status,'available');
  const regulate=async(action,answers)=>{const body={runId:ids.B,revision:regulation.revision||0,requestId:crypto.randomUUID(),action,...(action==='start'?{}:{taskId:regulation.taskId,phase:regulation.phase}),...(answers?{answers}:{})};const result=await api('/api/study/regulation',body,'B');assert.equal(result.status,200,JSON.stringify(result));regulation=result.data;return body;};
  await regulate('start');await regulate('begin');assert.equal((await api('/api/learning/assistant/ask',{question:'调节任务期间索要提示'},'B')).status,409);
  const blockedSkip={runId:ids.B,revision:regulation.revision,requestId:crypto.randomUUID(),action:'skip',taskId:regulation.taskId,phase:regulation.phase};
  assert.equal((await api('/api/study/regulation',blockedSkip,'B')).status,409);
  while(regulation.phase!=='summary'){
   if(regulation.task.kind==='scenario')await regulate('next',{choice:regulation.task.options[0].value,reason:'合成理由',verification:'撤去帮助后换例核验'});
   else if(regulation.phase==='attempt'){
    assert(!('rubric' in regulation.task)&&!('mathKeys' in regulation.task));
    if(regulation.taskId==='rule_evidence')assert.deepEqual(regulation.task.question.options.map(o=>o.label),['只有甲有可能','甲和乙都有可能','只有乙有可能']);
    await regulate('next',{initialAnswer:regulation.task.question.options[0].value,initialReason:regulation.task.evidence[0].value});
   }
   else if(regulation.phase==='support'){
    await regulate('inspect',{inspection:regulation.taskId==='sensor'?'left':'four'});
    await regulate('next');
   }
   else if(regulation.phase==='check')await regulate('next',{checkAnswer:regulation.task.question.options[0].value});
   else if(regulation.phase==='reflect'){await regulate('update',{reflectionDecision:regulation.task.decisions[0].value});await regulate('next',{reflectionReason:'合成测试：依据新记录更新决定'});}
   else assert.fail('未预期的调节任务阶段：'+regulation.phase);
  }
  const regulationFinish=await regulate('finish');assert.equal(regulation.status,'submitted');assert.equal((await api('/api/study/regulation',regulationFinish,'B')).data.status,'submitted');
  assert.equal((await api('/api/study/final-feedback',null,'B')).status,409,'随访问卷提交前不能读取答案');
  const beforeFollowup=(await api(outcomes+'?chapterId='+course.id,null,'B')).data;
  assert.equal(beforeFollowup.answerReviewReleased,false);
  assert(beforeFollowup.stages.every(stage=>stage.review.items.every(item=>!Object.hasOwn(item,'correctOption'))));
  const followup=(await api('/api/study/survey?stage=followup',null,'B')).data;
  assert.equal(followup.items.length,7);
  const answers={...surveyAnswers(followup.items),followup_practice:2,followup_resources:[2,3],followup_math_help:[9],followup_regulation_help:[9],followup_interruption:1};
  for(const value of [[10],[1,9]])assert.equal((await api('/api/study/survey',{stage:'followup',answers:{...answers,followup_math_help:value}},'B')).status,400);
  const savedFollowup=await api('/api/study/survey',{stage:'followup',answers},'B');
  assert.equal(savedFollowup.status,200,JSON.stringify(savedFollowup));
  assert.equal(savedFollowup.data.answers.followup_issue_detail,null);
  const finalFeedback=await api('/api/study/final-feedback',null,'B');assert.equal(finalFeedback.status,200,JSON.stringify(finalFeedback));assert(finalFeedback.data.available);assert.deepEqual(finalFeedback.data.phases.map(p=>p.phase),['pre','post']);assert(finalFeedback.data.phases.every(p=>p.items.some(q=>q.submitted&&q.correctAnswer)));assert(finalFeedback.data.phases[0].items.some(q=>q.submitted&&q.rubric&&q.correct===null),'未评分简答保留待评分状态');assert.deepEqual(finalFeedback.data.delayed.map(p=>p.id),['retention','transfer']);
  assert.equal((await api('/api/study/final-feedback',null,'A')).status,409,'其他轮次不能读取已完成轮次的反馈');
  const scores=Object.fromEntries(require('../lib/assessments/regulation-transfer-r36').taskOrder.map(id=>[id,[2,1,2]]));
  const packet=await api('/api/admin/three-arm/regulation-rating?runId='+encodeURIComponent(ids.B),null,'',admin);assert.equal(packet.status,200,JSON.stringify(packet));assert(!('runId'in packet.data));
  assert.equal(packet.data.rubric.filter(card=>card.kind==='behavior').flatMap(card=>card.scoringAnchors).length,18);
  const regulationRating=await api('/api/admin/three-arm/regulation-rating',{runId:ids.B,rater:'synthetic_rater',scores},'',admin);assert.equal(regulationRating.status,200,JSON.stringify(regulationRating));assert.equal(regulationRating.data.behaviorScore,10);assert.equal(regulationRating.data.scenarioScore,5);assert.equal((await api('/api/admin/three-arm/regulation-rating',{runId:ids.B,rater:'synthetic_rater',scores},'',admin)).data.behaviorScore,10);check('两道行为任务、一道情境题、答案保护和盲评分提交通过');
  const browser=await require('playwright-core').chromium.launch({channel:'chrome',headless:true});
  try{
   const student=await browser.newPage({viewport:{width:1366,height:900}});await student.goto(base+'/?study=B');await student.locator('#login-identifier').fill('三组隔离验收');await student.locator('#login-password').fill('synthetic-test-password');await student.locator('#login-submit').click();await student.locator('#auth-gate').waitFor({state:'hidden'});await student.evaluate(()=>ThreeArmStudyUI.openTasks());await student.getByRole('button',{name:'查看独立测量反馈',exact:true}).click();await student.getByRole('heading',{name:'独立测量教学反馈',exact:true}).waitFor();assert(await student.locator('#three-arm-dialog').getByText('等待人工评分',{exact:false}).count());await student.screenshot({path:path.join(dir,'学生端-独立测量教学反馈.png')});await student.close();check('学生端完成后反馈展示已提交作答并保留待人工评分状态');
   const page=await browser.newPage({viewport:{width:1366,height:900}});
   await page.goto(base+'/three-arm-admin.html');if(await page.locator('#study-admin-token').isVisible()){await page.locator('#study-admin-token').fill(admin);await page.locator('#study-admin-enter').click();}
   await page.getByRole('button',{name:'打开匿名调节迁移评分',exact:true}).click();await page.getByRole('heading',{name:'调节迁移盲法评分',exact:true}).waitFor();await page.getByLabel('评分人编号',{exact:true}).fill('synthetic_browser_rater');for(const select of await page.locator('fieldset').nth(2).locator('select').all())await select.selectOption('2');await page.screenshot({path:path.join(dir,'管理端-匿名调节迁移盲法评分.png')});await page.getByRole('button',{name:'保存这份盲法评分',exact:true}).first().click();await page.getByText('评分已保存：行为调节 尚有缺失；情境判断 6/6。原始盲评分保留，终评分需另行复核冻结。',{exact:true}).waitFor();await page.getByRole('button',{name:'返回管理',exact:true}).click();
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
  assert.equal(exported.data.manifest.schemaVersion,'three-arm-export-v2');assert.equal(exported.data.manifest.summaries.length,4);assert.equal(exported.data.manifest.summaries.find(r=>r.runId===ids.B).staffRecords,1);assert.ok('grading_regrade_audits' in exported.data.tables);
  const observation={runId:ids.B,category:'technical',operator:'合成主试',note:'合成幂等记录',requestId:'synthetic-retry-observation'};
  assert.equal((await api('/api/admin/three-arm/observation',observation,'B')).status,403);
  for(let i=0;i<2;i++)assert.equal((await api('/api/admin/three-arm/observation',observation,'',admin)).status,200);
  assert.equal((await api('/api/admin/three-arm/export',null,'',admin)).data.records.filter(r=>r.kind==='staff_observation'&&r.slot===observation.requestId).length,1,'主试记录重试不重复');check('逐表导出、字段字典、核查摘要及主试协助记录通过真实管理界面与权限检查');
  const issueCode=async receiptRef=>{const issued=await api('/api/admin/three-arm/wjx-code',{receiptRef,version:'synthetic-consent',verified:true},'',admin);assert.equal(issued.status,200,JSON.stringify(issued));return issued.data.code;};
  const unapproved=await issueCode('synthetic-pre-approval');
  assert.equal((await api('/api/study/enroll',{code:unapproved},'assigned')).status,409);
  assert.equal((await api('/api/admin/three-arm/baseline',{reviewer:'仅合成环境的教师确认',confirmed:true},'',admin)).status,200);
  const allocated=[];for(let i=0;i<6;i++){const reg=await api('/api/auth/register',{nickname:'合成正式分配'+i,password:'synthetic-test-password'},'','');const code=await issueCode('synthetic-verified-signature-'+i);const formal=await api('/api/study/enroll',{code},'assigned',reg.token);assert.equal(formal.status,200,JSON.stringify(formal));allocated.push(formal.data.arm);assert.equal((await api('/api/study/enroll',{code,arm:'A'},'assigned',reg.token)).data.id,formal.data.id);}
  for(const arm of ['A','B','C'])assert.equal(allocated.filter(x=>x===arm).length,2);check('正式分配区组平衡、同一账号不能自行换组、体验与正式数据分离');
  await stop();await boot();for(const arm of ['A','B','C'])assert.equal((await api('/api/study/state',null,arm)).data.run.id,ids[arm]);check('服务重启后轮次、配置和隔离关系保留');
  fs.writeFileSync(path.join(dir,'验收结果.json'),JSON.stringify({passed:true,checks},null,2));
 }finally{await stop();fs.closeSync(log);}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
