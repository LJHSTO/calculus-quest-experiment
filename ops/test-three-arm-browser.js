'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net'),crypto=require('node:crypto');
const {spawn}=require('node:child_process'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const points=Object.keys(require('../app/shared/core-learning-task').originalScenes);
const bank=require('../lib/assessments/functions-limits-registry').forVersion();
const primary=page=>page.locator('#learning-action-dock .primary:visible').last();
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const studentTerms=/[δε]|\\(?:delta|epsilon)\b|\blim\b|误差倍率|六维(?:观察台|控制台)|测试登录编号|团队内部学习测试记录|当前为课程备用内容|尚未逐步评判|不作为掌握证明|研究测验暂不提供|仅供(?:研究|测试|参考)|免责声明/u;
async function checkCopy(scope){const text=await scope.locator('body').innerText(),hit=text.match(studentTerms);assert.ok(!hit,'学生可见文案：'+(hit?text.slice(Math.max(0,hit.index-18),hit.index+36):''));}

async function survey(page,count){
  const dialog=page.locator('.study-survey-dialog[open]'),fields=dialog.locator('[data-study-question]');await fields.first().waitFor();assert.equal(await fields.count(),count);
  await checkCopy(page);
  for(const field of await fields.all()){
    if(!await field.isVisible())continue;
    if(await field.locator('textarea').count())await field.locator('textarea').fill('希望先对照图上的读数。');
    else {
      const unknown=field.getByRole('radio',{name:'遇到过但无法判断',exact:true});
      if(await unknown.count())await unknown.check();
      else {const options=field.locator('input');await options.nth(Math.min(1,await options.count()-1)).check();}
    }
  }
  const receipt=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/study/survey'));
  await button(dialog,'保存并继续').click();const saved=await receipt;assert.equal(saved.status(),200);await dialog.waitFor({state:'hidden'});
  return (await saved.json()).data.answers;
}
async function quiz(page,id,questions,{wrong=0}={}){
  await page.waitForFunction(id=>getUnit()?.id===id,id);
  const cards=page.locator('.question-card[data-question]');await cards.first().waitFor();assert.equal(await cards.count(),questions.length);
  if(id.endsWith('-formative')&&page.viewportSize().width>=1180){
    const status=page.locator('#workspace-tools-toggle[data-companion-state="paused"]');
    await status.waitFor();
    const fits=await status.evaluate(control=>{
      const label=control.querySelector('span');
      const rect=label.getBoundingClientRect(),button=control.getBoundingClientRect();
      return rect.left>=button.left-1&&rect.right<=button.right+1&&button.right<=innerWidth+1
        &&control.scrollWidth<=control.clientWidth+1&&control.disabled&&label.innerText==='知点已暂停';
    });
    assert(fits,id+' 的知点暂停状态应在右上角完整显示');
    if(process.env.ZHIDI_QA_OUTPUT&&id==='GH-01-K02-formative'){
      await page.screenshot({path:path.join(process.env.ZHIDI_QA_OUTPUT,`quiz-${await page.evaluate(()=>ThreeArmStudyUI.run.arm)}.png`)});
    }
  }
  for(const [index,q] of questions.entries()){
    const card=page.locator(`.question-card[data-question="${q.id}"]`);
    if(q.type==='short_answer')await card.locator('[data-short-unknown]').check();
    else for(const value of index<wrong?[q.options.find(o=>!q.answer.includes(o.value)).value]:[].concat(q.answer))await card.locator(`input[value="${value}"]`).check();
  }
  await checkCopy(page);
  const saved=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/learning/quiz/submit'));
  await page.locator('[data-submit-quiz]:visible').click();assert.equal((await saved).status(),200);
  await page.waitForFunction(id=>state.submittedQuizzes.includes(id),id);await checkCopy(page);
}
async function guidance(page,arm){
  const tour=page.locator('#workspace-operation-tour'),setup=page.locator('#learner-setup[open]');
  await tour.waitFor();
  assert.equal(await tour.getAttribute('data-step'),'learn');
  const next=tour.locator('[data-guide-next]');await next.click();
  assert.equal(await tour.getAttribute('data-step'),'sandbox');
  assert.equal(await next.isEnabled(),false);
  await button(tour,'我先自己试').click();
  await button(tour,'现在打开帮助').click();
  await button(tour,'先不演示，我自己算').click();
  await button(tour,'← 回到题目自己试').click();
  await button(tour,'用一道题独立检验').click();
  await button(tour,'换一个相同的输入分别计算').click();
  assert.equal(await next.isEnabled(),false);
  const rule=tour.locator('[data-study-question=baseline_rule_boundary] input');
  assert.equal(await rule.count(),4);
  assert.equal(await rule.filter({visible:true}).count(),4);
  await rule.nth(3).check();
  await next.click();
  await setup.waitFor();await checkCopy(page);await page.keyboard.press('Escape');assert.ok(await setup.isVisible());
  if(arm==='A'){assert.equal(await setup.locator('input,select').count(),0);await button(setup,'我已了解，开始学习').click();}
  else {
    if(arm==='C'){
      await setup.locator('input[name=D1][value=cautious]').check();
      const reason=setup.locator('[name=preference-reason]');
      assert.equal(await button(setup,'下一项').isEnabled(),false);
      await reason.selectOption('other');
      assert.equal(await button(setup,'下一项').isEnabled(),false);
      await setup.locator('[name=preference-note]').fill('我想在看过自己的作答以后再求助。');
      await button(setup,'提醒间隔').click();await reason.selectOption('thinking_rhythm');
      await button(setup,'讲解方式').click();
      await setup.locator('input[value=guided]').check();await reason.selectOption('find_reason');
      await button(setup,'显示位置').click();
      await setup.locator('input[value=sidebar]').check();await reason.selectOption('continue_dialogue');
      await button(setup,'提醒方式').click();
      assert.match(await setup.locator('label:has(input[value=cue])').innerText(),/拆成小步骤引导/);
      await setup.locator('input[value=cue]').check();await reason.selectOption('effort_to_open');
      await button(setup,'继续帮助').click();await reason.selectOption('end_control');
      await button(setup,'核对选择').click();
      assert.equal(await button(setup,'保存并开始学习').isEnabled(),false);
      await setup.locator('.learner-priorities input[value=other]').check();
      assert.equal(await button(setup,'保存并开始学习').isEnabled(),false);
      await setup.locator('[name=priority-note]').fill('想先找到自己算错的那一步。');
    }else{
      await button(setup,'先使用全部默认设置').click();
      await setup.locator('.learner-priorities input[value=try_default]').check();
    }
    assert.equal(await setup.locator('[data-dimension]').count(),6);
    await button(setup,'保存并开始学习').click();
  }
  await setup.waitFor({state:'hidden'});
}
async function nativeLesson(page,id,arm,{openQuiz=true}={}){
  await page.waitForFunction(id=>getUnit()?.id===id,id);
  const next=primary(page);const host=page.locator('[data-original-core-task]:visible');
  for(let i=0;i<8&&!await host.isVisible();i++){
    await page.waitForFunction(()=>['lecture_next','enter_interaction','attempt_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    if(await page.evaluate(()=>LearningWorkspace.knowledgePrimaryAction()?.kind==='enter_interaction')){
      const example=page.frameLocator('[data-openmaic-page="2"] iframe[data-openmaic-slide]');
      await page.evaluate(()=>{
        window.lastLectureReveal=null;
        window.addEventListener('cq:learning-signal',function record({detail}){
          if(detail.event.eventType!=='lecture_reasoning_step')return;
          window.lastLectureReveal=detail.event.unitId;
          window.removeEventListener('cq:learning-signal',record);
        });
      });
      await example.locator('#rv').click();
      await page.waitForFunction(point=>window.lastLectureReveal===point,id,{timeout:5000});
    }
    await next.click();
  }
  const iframe=host.locator('iframe[data-core-scene=true]');await iframe.waitFor();const frame=await (await iframe.elementHandle()).contentFrame();
  await frame.waitForFunction(()=>window.OpenMaicLearningEvidence&&window.__calculusQuestContextBridge);await checkCopy(frame);
  assert.equal(await next.isDisabled(),true);assert.equal(await button(page,'向知点求助').isVisible(),false);
  const fill=(selector,value)=>frame.locator(selector).fill(String(value));
  const click=async target=>{const control=typeof target==='string'?frame.locator(target):target;await control.scrollIntoViewIfNeeded();await control.click();};
  if(id===points[0]){
    await click(frame.locator('#input-grid button').filter({hasText:/^2$/}));await fill('#out-a',5);
    if(arm==='B'){
      for(const wrong of [4,6]){await fill('#out-b',wrong);await click('button[onclick="submitComparison()"]');}
      const invite=page.locator('.support-inquiry:visible');await invite.waitFor({timeout:35000});await button(invite,'请知点点拨一下').click();
      const help=page.locator('.support-goal-message:not(.support-inquiry):visible');await help.locator('[data-support-body]').waitFor();
      await button(page.locator('.task-support-panel:visible'),'结束本轮帮助').click();await help.waitFor({state:'hidden'});
    }
    await fill('#out-b',7);await click('button[onclick="submitComparison()"]');await click(button(frame,'同一个新输入得到不同输出，所以两条规则不同。'));await click('.r7-continue:visible');
    await click(frame.locator('#input-grid button').filter({hasText:/^0$/}));await fill('#out-a',-1);await fill('#out-b',1);await click('button[onclick="submitComparison()"]');await click(button(frame,'2(x − 1)(x − 2)'));
  }else if(id===points[1]){
    for(const [i,value]of [5,4,1].entries()){if(i)await click('#height-next-case');if(i===0){await fill('#coordinate-rule-b',6);}if(i===2)await fill('#coordinate-hole',4);await fill('#height-answer',value);await click('#height-task button[type=submit]');}
  }else if(id===points[2]){
    for(const values of [[-5,-2,-3],[4,1,3]]){for(const [i,n]of values.entries())await frame.locator('#input-controls input').nth(i).fill(String(n));await click('button[onclick="checkConstruction()"]');await click('.r7-continue:visible');}
    await click('button[onclick*="checkExplanation(\'B\')"]');
  }else if(id===points[3]){
    await fill('#x-position-slider',1.9);await fill('#prediction-input',4);await click('#prediction-panel button[type=submit]');for(const x of [1.2,2.8,2.1])await fill('#x-position-slider',x);
    await click('#prediction-panel button[type=submit]');await click('#table-point-options button[value=unchanged]');
  }else if(id===points[4]){
    await click('#core-side-options summary');await fill('#approach_speed-slider',3);await click('#core-side-options summary');
    for(const [i,value]of ['same','different','unbounded'].entries()){if(i)await click(frame.locator('.preset-btn').nth(i));await click('#mainBtn');await frame.waitForFunction(()=>document.getElementById('statusBadge').textContent==='观察完成');await frame.locator('#core-side-judgment').selectOption(value);await frame.locator('#side-basis').selectOption('each');await click('#core-side-classification button[type=submit]');}
  }else{
    await fill('#jump-left',-1);await fill('#jump-right',4);await frame.locator('#jump-choice').selectOption('cannot');await click(button(frame,'提交判断'));await click('#jump-next-case');
    for(const selector of ['#hole-left','#hole-right','#hole-fix'])await fill(selector,5);await click(button(frame,'提交修复方案'));
  }
  await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.correct===true);await checkCopy(frame);
  await page.waitForFunction(()=>LearningWorkspace.knowledgePrimaryAction()?.kind==='complete');
  if(!openQuiz)return;
  const formative=page.locator(`[data-submit-quiz="${id}-formative"]`);
  await next.click();
  await formative.waitFor();
}
async function effort(page){const d=page.locator('#three-arm-dialog[open]');await d.getByText('这一阶段的学习感受',{exact:true}).waitFor();await d.locator('input[value="3"]').check();await button(d,'保存并继续').click();}
async function review(page,arm,final){
  const d=page.locator('.study-review-dialog[open]');await d.locator('.study-card-review').waitFor();
  await checkCopy(page);assert.equal(await button(d,'查看示例回顾').count(),0);
  if(arm==='B'){assert.ok(await d.locator('.study-review-hero').count());assert.equal(await d.locator('.study-review-insight').count(),final?0:1);if(!final)assert.equal(await d.locator('.study-episode-step:visible').count(),4);}
  else{assert.equal(await d.locator('.study-unlinked-grid > article').count(),arm==='C'?2:3);assert.equal(await d.locator('.study-episode-step,.study-review-hero').count(),0);}
  const options=d.locator('.study-decision-cards [role=radio]');assert.equal(await options.count(),arm!=='A'&&!final?2:0);
  assert.equal(await d.locator('.study-decision-cards [aria-checked=true]').count(),0);
  if(final)assert.equal(await d.locator(arm==='B'?'tr[data-knowledge-point]':'.study-unlinked-grid .study-result-row').count(),6);
  const save=button(d,final?'完成回顾并进入问卷':'确认并继续下一阶段');assert.equal(await save.isEnabled(),false,'reading period is enforced');
  const anchors=d.locator('.study-focus-anchors [role=radio]');assert.equal(await anchors.count(),4);
  assert.equal(await d.locator('.study-setting-moments article').count(),arm==='A'?0:final?3:2);
  if(final)assert.equal(await d.locator('#study-decision-reason').count(),0);
  if(final&&process.env.ZHIDI_QA_OUTPUT){
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:900});
      await d.evaluate(n=>{n.scrollTop=0;});
      assert(await d.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
      await page.screenshot({path:path.join(process.env.ZHIDI_QA_OUTPUT,`review-${arm}-${width}.png`)});
    }
    await page.setViewportSize({width:1440,height:900});
  }
  await d.locator('.study-review-timer').filter({hasText:'请先点选一条'}).waitFor({timeout:85000});
  assert.equal(await save.isEnabled(),false);
  const focusAnchor=arm==='B'?'matched_well':'mostly_independent';
  const chosen=d.locator(`.study-focus-anchors [data-value=${focusAnchor}]`);
  const draftReceipt=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/study/review-pulse')&&r.request().postDataJSON()?.draft?.focusAnchor===focusAnchor);
  await chosen.click();assert.equal(await chosen.getAttribute('aria-checked'),'true');assert.equal((await draftReceipt).status(),200);
  if(arm!=='A'&&!final){
    assert.equal(await save.isEnabled(),false);assert.match(await d.locator('.study-review-timer').innerText(),/请选择保留或调整/);
    const note=d.locator('#study-decision-reason');
    await options.nth(arm==='C'?0:1).click();
    await d.locator('.study-quick-tags button').first().click();
    assert((await note.inputValue()).length>0);
    await options.nth(arm==='C'?1:0).click();
    assert.equal(await note.inputValue(),'');
    assert.equal(await save.isEnabled(),false);assert.match(await d.locator('.study-review-timer').innerText(),/请选择一个理由/);
    if(arm==='B')await d.locator('.study-quick-tags button').first().click();
    else await note.fill('我想多试一步再看提示。');
  }
  const receipt=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/study/review'),{timeout:90000});
  await save.click({timeout:85000});
  const submitted=await receipt;assert.equal(submitted.status(),200);assert.equal(submitted.request().postDataJSON().focusAnchor,focusAnchor);
  if(arm==='C'&&!final){const settings=page.locator('#learner-setup[open]');await settings.waitFor();await button(settings,'先使用全部默认设置').click();await settings.locator('.learner-priorities input[value=less_interrupt]').check();await button(settings,'保存修改并返回学习').click();await settings.waitFor({state:'hidden'});}
}
async function main(){
  const scratch=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cq-three-arm-sequence-')));
  const version='r46',dbDir=path.join(scratch,'data/rehearsal/team-test',version);
  // The sequence service checks the database location against its working directory.
  // Give it a fresh data directory and the same course assets as the learner site.
  fs.mkdirSync(dbDir,{mode:0o700,recursive:true});
  for(const name of ['app','assets','lib','ops','resources','admin'])fs.symlinkSync(path.join(root,name),path.join(scratch,name),'junction');
  const entryPages=fs.readdirSync(root).filter(name=>name.endsWith('.html'));
  for(const name of ['server.js','db.js','styles.css','package.json','favicon.ico',...entryPages])fs.copyFileSync(path.join(root,name),path.join(scratch,name));
  for(const name of ['multi-scene-learning-route.json','knowledge-graph.json','functions-limits-courseware-contracts.json','proactive-courseware-contracts.json'])fs.copyFileSync(path.join(root,'data',name),path.join(scratch,'data',name));
  const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  const base=`http://127.0.0.1:${port}/calculus_quest`,admin=crypto.randomUUID();const child=spawn(process.execPath,[path.join(root,'server.js'),String(port)],{cwd:scratch,stdio:'ignore',env:{...process.env,
    NODE_ENV:'development',HOST:'127.0.0.1',BASE_PATH:'/calculus_quest',TEAM_TEST_CHANNEL:'sequence',TEAM_TEST_PUBLIC_ORIGIN:'',LOCAL_REVIEW_MODE:'false',TEAM_TEST_LOCAL_VERSION:version,DB_PATH:path.join(dbDir,'sequence-'+version+'.db'),
    ADMIN_TOKEN:admin,LOCAL_ADMIN_AUTH_BYPASS:'false',LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',COACH_NARRATION_LLM_ENABLED:'false',MAIN_LEARNING_PROTOCOL_FILE:'',PROACTIVE_EXPERIMENT_CHAPTER_ID:'V14-C1',PROACTIVE_POLICY_MODE:'active',PROACTIVE_PARTICIPATION_MODE:'implicit-pilot',PROACTIVE_ASSIGNMENT_SALT:'synthetic-sequence',PROACTIVE_EXPERIMENT_ARMS:'treatment_full',PROACTIVE_DISPLAY_ARMS:'treatment_full',PROACTIVE_ADAPTER_VERSION:'functions-limits-adapter-r37',PROACTIVE_OUTCOME_INSTRUMENT_VERSION:'functions-limits-retention-r4',RESEARCH_CONTROLS_ENABLED:'true',RESEARCH_CONTROLS_DEMO:'true',PROACTIVE_EXPERIMENT_ID:path.basename(scratch),APP_VERSION:'isolated-three-arm-'+version,RATE_LIMIT_MAX:'10000',SENTRY_DSN:'',SERVER_SENTRY_DSN:'',BROWSER_SENTRY_DSN:''}});
  let browser;
  async function api(route,body,token,expected=200){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Study-Arm':'assigned',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});const json=await r.json();assert.equal(r.status,expected,route+' '+(json.code||''));return json.data||json;}
  async function armJourney(arm){
    const context=await browser.newContext({viewport:{width:1440,height:900}}),page=await context.newPage(),errors=[];let step='入组';
    page.setDefaultTimeout(18000);page.on('pageerror',e=>errors.push(e.message));
    const consoleErrors=[],expectedPaths=new Set(),gateReceipts=[];
    page.on('response',r=>{
      if(r.status()<400)return;
      const pathname=new URL(r.url()).pathname;
      if(step!=='入组'||r.status()!==409){errors.push('HTTP '+r.status()+' '+pathname+' '+step);return;}
      // A signed-in but unenrolled account cannot load run-scoped resources.
      // Require the actual server reason, including for autosync POST requests.
      gateReceipts.push((async()=>{
        let timer;
        try{
          const json=await Promise.race([r.json(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('receipt timeout')),5000);})]);
          if(json.code==='study_enrollment_required')expectedPaths.add(pathname);
          else errors.push('HTTP 409 '+pathname+' '+(json.code||'unknown'));
        }catch{errors.push('无法读取入组回执 '+pathname);}finally{clearTimeout(timer);}
      })());
    });
    page.on('console',m=>{if(m.type()==='error')consoleErrors.push({text:m.text(),url:m.location().url});});
    try{
      const invite=await api('/api/admin/three-arm/team-invitation',{arm,sessionId:'Wave4-'+arm},admin),password=crypto.randomUUID();
      const {token}=await api('/api/auth/register',{password,registrationToken:decodeURIComponent(invite.registrationUrl.split('#registration=')[1])});
      const gate=await api('/api/study/state',null,token,409);assert.equal(gate.code,'study_enrollment_required');
      await page.goto(base+'/?study=assigned');await page.locator('#login-identifier').fill(invite.code);await page.locator('#login-password').fill(password);await page.locator('#login-submit').click();await page.locator('#auth-gate').waitFor({state:'hidden'});
      const enter=button(page,'确认并继续');await enter.waitFor();await checkCopy(page);
      const enrolled=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/study/enroll'));
      await enter.click();assert.equal((await enrolled).status(),200);
      assert.equal((await api('/api/learning/learner-preferences',null,token)).preparation.stage,'baseline');
      step='基线';const baseline=await api('/api/study/survey?stage=baseline',null,token);const baselineAnswers=await survey(page,baseline.items.length);
      for(const id of ['prior_trust_correctness','prior_trust_detection','prior_trust_goal'])assert.equal(baselineAnswers[id],2);
      const pre=await api('/api/study/state',null,token);step='前测';await quiz(page,'V14-C1-pre',bank.questions('pre',pre.run.assessmentOrder[0]));
      step='操作指引与配置';await guidance(page,arm);
      const initial=await api('/api/learning/learner-preferences',null,token);assert.equal(initial.study.arm,arm);assert.equal(initial.preparation.stage,'ready');assert.equal(initial.enabled,false);
      if(arm==='C')assert.equal(initial.record.priorityNote,'想先找到自己算错的那一步。');
      if(arm==='C')assert.deepEqual(initial.record.answers.D1,{value:'cautious',reason:'other',note:'我想在看过自己的作答以后再求助。'});
      await api('/api/learning/learner-preferences',{answers:initial.record.answers,expectedRevision:initial.record.revision},token,403);
      const formal=require('../lib/assessments/functions-limits-registry').routeFor(require('../data/multi-scene-learning-route.json')).chapters.find(c=>c.id==='V14-C1');
      for(const [i,id] of points.entries()){
        step=id;console.log(arm,id);await nativeLesson(page,id,arm);const point=formal.modules.flatMap(m=>m.knowledgePoints).find(q=>q.id===id);
        if(i===0){
          const routeChoice=await api('/api/learning/core-formative-choice',{unitId:id,action:'eligibility'},token);
          assert.equal(routeChoice.eligible,false);
        }
        const cautiousCase=arm==='C' && i<2;
        const delivered=cautiousCase?page.waitForResponse(async r=>{
          if(!r.url().endsWith('/api/learning/assistant/intervention') || r.request().postDataJSON()?.signal?.kind!=='formative_outcome')return false;
          return (await r.json()).study?.deliveryDecision==='intervene';
        },{timeout:62000}):null;
        const [,response]=await Promise.all([
          quiz(page,id+'-formative',point.formativeQuiz.questions,{wrong:cautiousCase?i+1:0}),
          delivered
        ]);
        if(delivered){
          assert.equal(response.request().postDataJSON().signal.formativeReviewRecheck,i===0);
          const cue=page.locator('.knowledge-proactive-inline-offer:visible');
          try{await cue.waitFor();}catch(error){
            const debug=await page.evaluate(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return {offer:s.offer?.kind,stage:s.stageId,scene:s.sceneType,ready:s.surfaceReady,locked:s.locked,view:s.view,body:document.querySelector('.workspace-chat-pane')?.innerText.slice(0,300)};});
            throw new Error(JSON.stringify({debug,errors:errors.slice(0,3),consoleErrors:consoleErrors.slice(0,3),reason:error.message}));
          }
          assert.match(await cue.innerText(),/分步引导/);
          await page.getByRole('button',{name:'结束本轮帮助',exact:true}).filter({visible:true}).first().click();
          await cue.waitFor({state:'hidden'});
        }
        if(i===0 && arm!=='A'){
          const calibration=page.locator('.first-lesson-calibration:visible').first();await calibration.waitFor();
          assert.equal(await page.getByRole('button',{name:'下一节',exact:true}).count(),0);
          assert.equal(await calibration.locator('[data-calibration]').count(),3);
          assert.equal(await primary(page).innerText(),'填写第 1 课反馈');
          await primary(page).click();
          assert(await calibration.evaluate(card=>card===document.activeElement));
          assert.equal(await page.locator('#lesson-list [data-unit="GH-01-K01-formative"] em').innerText(),'待反馈');
          const nextLesson=page.locator('#lesson-list [data-unit="GH-01-K02"]');
          assert.equal(await nextLesson.locator('em').innerText(),'未解锁');
          assert(await nextLesson.isDisabled());
          await page.locator('#lesson-list [data-unit="GH-01-K01"]').click();
          await page.waitForFunction(()=>getUnit()?.id==='GH-01-K01');
          assert.equal(await primary(page).innerText(),'返回第 1 课反馈');
          assert.equal(await page.evaluate(()=>selectUnit('GH-01-K02')),false);
          assert.equal(await page.evaluate(()=>getUnit().id),'GH-01-K01');
          await primary(page).click();
          await page.waitForFunction(()=>document.activeElement?.classList.contains('first-lesson-calibration'));
          assert.equal(await page.evaluate(()=>getUnit().id),'GH-01-K01-formative');
          assert.equal(await page.evaluate(()=>completeAndAdvanceCurrentUnit()),false);
          assert.equal(await page.evaluate(()=>selectUnit('GH-01-K02')),false);
          assert.equal(await page.evaluate(()=>agenticGuardNavigation('V14-C1-post',{silent:true})),false);
          assert.equal((await api('/api/study/state',null,token)).run.firstLessonCalibrationRequired,true);
          if(arm==='B'){
            await button(calibration,'调整设置').click();const settings=page.locator('#learner-setup[open]');await settings.waitFor();
            await button(settings,'稍后继续').click();
            await settings.waitFor({state:'hidden'});
            assert.equal(await page.evaluate(()=>selectUnit('GH-01-K02')),false);
            assert.equal((await api('/api/study/state',null,token)).run.firstLessonCalibratedAt,null);
            await button(calibration,'调整设置').click();await settings.waitFor();
            for(const [dim,label,value] of [['D1','提醒条件','selective'],['D6','继续帮助','adaptive']]){
              await settings.getByRole('button',{name:label,exact:true}).click();
              const choices=settings.locator(`[data-group=${dim}] label`);assert.equal(await choices.count(),3);
              for(const [width,height] of [[1440,900],[1280,800],[390,844]]){
                await page.setViewportSize({width,height});
                for(const choice of await choices.all()){
                  await choice.scrollIntoViewIfNeeded();assert(await choice.evaluate(n=>n.scrollWidth<=n.clientWidth+1 && [...n.querySelectorAll('small,strong')].every(t=>t.getBoundingClientRect().right<=n.getBoundingClientRect().right+1)));
                }
              }
              await page.setViewportSize({width:1440,height:900});await settings.locator(`input[value="${value}"]`).check();
              await settings.locator('[name=preference-reason]').selectOption(dim==='D1'?'mistaken_need':'sufficient_help');
            }
            await button(settings,'核对选择').click();const priority=settings.locator('.learner-priorities input[value=try_default]');await priority.uncheck();await settings.locator('.learner-priorities input[value=independent_space]').check();await button(settings,'保存修改并返回学习').click();await settings.waitFor({state:'hidden'});
          }else{
            await page.evaluate(()=>syncLearningSnapshot('first_lesson_pending'));
            await page.reload();
            await page.waitForFunction(()=>learningSnapshotReady && ThreeArmStudyUI.run?.firstLessonCalibrationRequired);
            await calibration.waitFor();
            assert.equal(await button(page,'下一节').count(),0);
            assert.equal(await page.evaluate(()=>selectUnit('GH-01-K02')),false);
            await button(calibration,'保留当前设置').click();
          }
          await page.waitForFunction(()=>getUnit()?.id==='GH-01-K02');assert.ok((await api('/api/study/state',null,token)).run.firstLessonCalibratedAt);
        }else {
          if(i===0)assert.equal(await page.locator('.first-lesson-calibration').count(),0);
          if(i===2||i===5){
            assert.equal(await primary(page).innerText(),'填写本阶段学习感受');
            assert.equal(await button(page,'下一节').count(),0);
          }
          await primary(page).click();
        }
        if(i===2||i===5){step='阶段努力 '+id;await effort(page);if(i===2){step='中段回顾';await review(page,arm,false);
          if(arm==='A'){
            await page.waitForFunction(()=>currentUnitId==='GH-02-K01');
            const stage=(await api('/api/study/state',null,token)).run;
            assert.deepEqual(stage.phaseEffortStages,['S1']);
            assert.deepEqual(stage.reviewedStages,['S1']);
            await page.evaluate(()=>syncLearningSnapshot('s1_boundary_reload'));
            await page.reload();
            await page.waitForFunction(()=>learningSnapshotReady&&ThreeArmStudyUI.run?.phaseEffortStages.includes('S1')&&currentUnitId==='GH-02-K01');
            assert.equal(await page.locator('#three-arm-dialog[open]').count(),0);
          }
        }}
      }
      step='后测';await quiz(page,'V14-C1-post',bank.questions('post',pre.run.assessmentOrder[1]));await primary(page).click();step='最终回顾';await review(page,arm,true);
      step='结束问卷';const final=await api('/api/study/survey?stage=final',null,token);const finalAnswers=await survey(page,final.items.length);
      for(const id of ['post_trust_correctness','post_trust_detection','post_trust_goal'])assert.equal(finalAnswers[id],2);
      assert.equal(finalAnswers.agent_control,'unknown');
      assert.equal(Object.hasOwn(finalAnswers,'configuration_burden'),arm!=='A');
      const result=await api('/api/study/state',null,token);assert.ok(result.run.finalSurveyAt);assert.ok(result.run.finalReviewAt);
      const exported=await api('/api/admin/three-arm/export?mode=preview',null,admin);
      const firstLesson=exported.records.filter(row=>row.run_id===result.run.id&&row.kind==='first_lesson_calibration');
      assert.deepEqual(firstLesson.map(row=>row.document.action),arm==='A'?[]:[arm==='B'?'change':'keep']);
      const savedReviews=exported.records.filter(row=>row.run_id===result.run.id&&['review','final_review'].includes(row.kind));
      assert.deepEqual(savedReviews.map(row=>row.slot).sort(),['S1','final']);
      assert(savedReviews.every(row=>row.document.focusAnchor===(arm==='B'?'matched_well':'mostly_independent')));
      assert(savedReviews.every(row=>arm==='A'||row.slot==='final'?row.document.reason===null:
        row.document.reason===(arm==='B'?'提醒出现的时间适合我':'我想多试一步再看提示。')));
      const lastReview=savedReviews.find(row=>row.slot==='final').document;
      assert.equal(lastReview.decision,null);assert.equal(lastReview.decisionStatus,'not_applicable');
      assert.equal(result.run.pendingConfiguration,null);
      const waiting=page.locator('.study-followup[data-state=waiting]');await waiting.waitFor();
      assert.match(await waiting.innerText(),/一天后.*回来/s);
      assert.equal(await waiting.locator('time').getAttribute('datetime'),result.regulation.unlockAt);
      if(process.env.ZHIDI_QA_OUTPUT)await page.screenshot({path:path.join(process.env.ZHIDI_QA_OUTPUT,`followup-${arm}.png`)});
      await Promise.all(gateReceipts);for(const m of consoleErrors){if(m.text.startsWith('Failed to load resource:')&&m.url&&expectedPaths.has(new URL(m.url).pathname))continue;errors.push(m.text);}
      assert.deepEqual(errors,[]);console.log('PASS '+arm+' 入组、前测、配置门禁、6课原版互动、6次形成测、S1/S2、两次回顾、后测和 '+final.items.length+' 项结束问卷');
    }catch(e){throw new Error(arm+' '+step+' '+e.message+' '+e.stack?.split('\n').find(line=>line.includes('armJourney'))+' 当前界面 '+JSON.stringify(await page.evaluate(()=>({unit:typeof currentUnitId==='string'?currentUnitId:'',controls:[...document.querySelectorAll('dialog[open] button,#learning-action-dock button,.quiz-nav-buttons button')].filter(n=>n.getClientRects().length).map(n=>n.innerText).slice(-16),heading:document.querySelector('dialog[open] h2')?.textContent,help:window.KnowledgeAssistant?.designSpaceSnapshot().supportCycle?.status,warning:document.querySelector('.task-navigation-warning')?.textContent})).catch(()=>null)));}finally{await context.close();}
  }
  try{
    for(let i=0;i<150;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}assert.equal(child.exitCode,null);await new Promise(r=>setTimeout(r,100));}
    browser=await chromium.launch({channel:'chrome'});
    const runs=await Promise.allSettled(['A','B','C'].map(armJourney));const errors=runs.filter(r=>r.status==='rejected').map(r=>r.reason.message);assert.deepEqual(errors,[]);
    const roster=await api('/api/admin/study-data/roster',null,admin);
    const keys=roster.participants.filter(member=>member.type==='study').map(member=>member.key);
    assert.equal(keys.length,3);
    const summary=await api('/api/admin/study-data/selection',{cohort:'team_test',keys},admin);
    assert.equal(summary.dashboard.evidence.length,3);
    for(const group of summary.dashboard.evidence){
      assert.equal(group.surveyCompleted.baseline.complete,1);
      assert.equal(group.surveyCompleted.orientation.complete,1);
      assert.equal(group.surveyCompleted.final.complete,1);
      assert.equal(group.surveys.P24.excluded,Number(group.arm==='A'));
      assert.equal(group.pairs.B03.n,1);
      assert.equal(Object.keys(group.pairs).length,9);
      assert.equal(group.effort.n,1);
      assert(group.logs.clicks>0&&group.logs.changes>0);
      assert.equal(group.logs.issues,0);
      assert(group.lessons.every(l=>group.scenes[l.id+'/slide']?.reveals===1),JSON.stringify(group.scenes));
      if(group.arm==='B'){
        assert.equal(group.lessons[0].firstWrong,1);
        assert.equal(group.lessons[0].recovered,1);
      }
      assert(group.lessons.every(l=>l.completed===1&&l.checks===2),JSON.stringify(group.lessons));
      assert(group.settings.every(s=>s.n===1));
    }
    const adminPage=await browser.newPage({viewport:{width:1440,height:900}});
    adminPage.on('pageerror',error=>errors.push(error.message));
    await adminPage.goto(base+'/admin.html');
    await adminPage.locator('#admin-token-input').fill(admin);
    await adminPage.locator('#login-btn').click();
    await adminPage.locator('#login-gate').waitFor({state:'hidden'});
    await adminPage.locator('[data-cohort-all]').check({timeout:15000});
    const evidence=adminPage.locator('.study-evidence');
    await evidence.waitFor({timeout:15000});
    assert.equal(await evidence.locator('option').count(),3);
    for(const [width,height] of [[1440,900],[390,844]]){
      await adminPage.setViewportSize({width,height});
      for(const title of ['学习变化','问卷分布','逐题作答','课件与知点','设置与调节']){
        await button(evidence,title).click();
        assert.equal(await button(evidence,title).getAttribute('aria-pressed'),'true');
        assert(await evidence.locator('tbody tr').count()>0);
        assert(await evidence.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1),title+' exceeds viewport at '+width);
        if(process.env.STUDY_DASHBOARD_SCREENSHOTS)await evidence.screenshot({path:path.join(process.env.STUDY_DASHBOARD_SCREENSHOTS,`${width}-${title}.png`)});
      }
    }
    assert.deepEqual(errors,[]);
    await adminPage.close();
    console.log('PASS 三组学习记录与管理看板逐项对照、桌面与窄屏切换');
  }finally{await browser?.close();if(child.exitCode===null){const stopped=new Promise(resolve=>child.once('exit',resolve));child.kill();await stopped;}fs.rmSync(dbDir,{recursive:true,force:true});fs.rmSync(scratch,{recursive:true,force:true});}
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={nativeLesson, survey, quiz, guidance};
