'use strict';
// Normal sequence account in an isolated local database. An independent browser
// resumes the same saved core task, and the actual quiz endpoint verifies it.
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {chromium}=require('playwright-core');
const bankRegistry=require('../lib/assessments/functions-limits-registry');
const measures=require('../lib/assessments/three-arm-measures-registry').current();
const contract=require('../app/shared/core-learning-task');
const root=path.resolve(__dirname,'..');

async function main(){
  const temp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cq-core-sequence-')));
  let version,dbDir;
  for(let i=0;i<20;i++){
    version='r'+crypto.randomInt(1000,10000);
    dbDir=path.join(root,'data/rehearsal/team-test',version);
    try{fs.mkdirSync(dbDir,{mode:0o700});break;}catch(error){if(error.code!=='EEXIST'||i===19)throw error;}
  }
  const dbPath=path.join(dbDir,'sequence-'+version+'.db');
  const port=await new Promise(resolve=>{const socket=net.createServer();socket.listen(0,'127.0.0.1',()=>{const p=socket.address().port;socket.close(()=>resolve(p));});});
  const base='http://127.0.0.1:'+port+'/calculus_quest';
  const adminToken=crypto.randomBytes(32).toString('hex'),password='QA-'+crypto.randomBytes(16).toString('hex');
  const env={...process.env,NODE_ENV:'development',HOST:'127.0.0.1',BASE_PATH:'/calculus_quest',
    TEAM_TEST_CHANNEL:'sequence',TEAM_TEST_PUBLIC_ORIGIN:'',LOCAL_REVIEW_MODE:'false',DB_PATH:dbPath,
    TEAM_TEST_LOCAL_VERSION:version,
    ADMIN_TOKEN:adminToken,LOCAL_ADMIN_AUTH_BYPASS:'false',LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',
    ASSESSMENT_LLM_ENABLED:'false',COACH_NARRATION_LLM_ENABLED:'false',MAIN_LEARNING_PROTOCOL_FILE:'',
    PROACTIVE_EXPERIMENT_ID:path.basename(temp),APP_VERSION:'isolated-core-learning-r41',RATE_LIMIT_MAX:'5000',
    SENTRY_DSN:'',SERVER_SENTRY_DSN:'',BROWSER_SENTRY_DSN:''};
  const log=fs.openSync(path.join(temp,'server.log'),'w');
  const instance=spawn(process.execPath,[path.join(root,'server.js'),String(port)],{cwd:root,env,stdio:['ignore',log,log]});
  let browser,page;
  const errors=[];
  async function api(route,body,token,expected=200){
    const response=await fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Study-Arm':'assigned',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
    const json=await response.json();assert.equal(response.status,expected,route+': '+(json.code||json.message||response.status));return json;
  }
  async function loadBrowser(context,url){
    const page=await context.newPage();page.setDefaultTimeout(25000);
    page.on('pageerror',error=>errors.push(error.message));
    if(process.env.CORE_TEST_SOURCE==='true'){
      const raw=fs.readFileSync(path.join(root,'index.html'),'utf8');
      const files=[...raw.matchAll(/<script src="([^"]+)"><\/script>/g)]
        .map(m=>m[1].split('?')[0]).filter(file=>!file.startsWith('app/main/error-monitoring.js'));
      const bundle=files.map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n;\n');
      await page.route('**/assets/learning-runtime.js*',route=>route.fulfill({contentType:'text/javascript',body:bundle}));
    }
    await page.goto(url);
    if(process.env.CORE_TEST_SOURCE==='true')for(const file of ['app/main/learning-workspace.css','app/main/core-learning-activity.css'])await page.addStyleTag({path:path.join(root,file)});
    return page;
  }
  async function guide(page){
    const tour=page.locator('#workspace-operation-tour');
    await tour.waitFor();
    const before=await page.evaluate(()=>({unit:currentUnitId,completed:[...state.completed],submitted:[...state.submittedQuizzes],scenes:{...state.selectedKnowledgeScenes}}));
    for(const expected of ['learn','help','confirm']){
      const next=tour.locator('[data-guide-next]');const step=await tour.getAttribute('data-step');
      assert.equal(step,expected);
      assert.equal(await tour.evaluate(n=>n.matches(':modal')),true);
      assert.deepEqual(await page.evaluate(()=>({unit:currentUnitId,completed:[...state.completed],submitted:[...state.submittedQuizzes],scenes:{...state.selectedKnowledgeScenes}})),before,'guide demonstration must leave the underlying lesson untouched');
      await page.screenshot({path:path.join(temp,'guide-'+step+'.png')});
      if(step==='help'){
        const pet=tour.locator('.guide-zhidi-demo-button');
        assert.equal(await pet.locator('.zhidi-pet-avatar').count(),1);
        await pet.click();assert.equal(await pet.getAttribute('aria-expanded'),'false');
        await pet.click();assert.equal(await pet.getAttribute('aria-expanded'),'true');
        await tour.getByRole('button',{name:'我先自己试',exact:true}).click();
        await tour.getByRole('button',{name:'重新看看演示',exact:true}).click();
        await tour.getByRole('button',{name:'请知点讲一下',exact:true}).click();
        await tour.getByRole('button',{name:'回到当前任务',exact:true}).click();
        await tour.getByRole('button',{name:'独立检验',exact:true}).click();
        assert.match(await tour.locator('.guide-help-copy').innerText(),/自己作答/);
      }
      if(step==='confirm'){
        assert.equal(await next.isDisabled(),true);
        for(const q of measures.onboardingChecks)await tour.locator('input[name="guide-'+q.id+'"][value="'+q.correctValue+'"]').check();
        await next.click();
        await page.locator('#learner-setup[open]').waitFor();
        return;
      }
      assert.equal(await next.isEnabled(),true);
      await next.click();
    }
  }
  try{
    for(let i=0;i<150;i++){
      try{if((await fetch(base+'/api/health')).ok)break;}catch{}
      if(instance.exitCode!==null)throw Error('Isolated service could not start');
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const invitation=(await api('/api/admin/three-arm/team-invitation',{arm:'B',sessionId:'QA-core-sequence'},adminToken)).data;
    const registration=invitation.registrationUrl.split('#registration=')[1];
    assert.ok(registration);
    const token=(await api('/api/auth/register',{password,registrationToken:decodeURIComponent(registration)})).token;
    await api('/api/study/enroll',{},token);
    const pending=(await api('/api/study/state',null,token)).data;
    const survey=(await api('/api/study/survey?stage=baseline',null,token)).data;
    await api('/api/study/survey',{stage:'baseline',answers:Object.fromEntries(survey.items.map(q=>[q.id,q.type==='text'?'合成回答':q.type==='choice'?1:3]))},token);
    const bank=bankRegistry.forVersion(bankRegistry.versionForRun(pending.run));
    const preAnswers=bank.questions('pre',pending.run.assessmentOrder[0]).map(q=>({questionId:q.id,response:q.type==='short_answer'?'__unknown__':q.type==='multiple'?q.answer:q.answer[0]}));
    await api('/api/learning/quiz/submit',{chapterId:'V14-C1',unitId:'V14-C1-pre',phase:'pre',answers:preAnswers},token);
    assert.equal((await api('/api/study/state',null,token)).data.run.arm,'B');
    browser=await chromium.launch({channel:'chrome'});
    const context=await browser.newContext({viewport:{width:1440,height:1000}});
    page=await loadBrowser(context,base+'/?study=assigned');
    await page.locator('#login-identifier').fill(invitation.code);await page.locator('#login-password').fill(password);
    await page.locator('#login-submit').click();await page.locator('#auth-gate').waitFor({state:'hidden'});
    const orientation=page.locator('#learner-setup[open][data-mode=orientation],#workspace-operation-tour');
    try{await page.locator('[data-view=learn]').first().click({timeout:3000});}catch(error){if(!await orientation.isVisible())throw error;}
    if(!await orientation.isVisible()&&await page.locator('[data-quiz-path-action=pilot-next]:visible').count())await page.locator('[data-quiz-path-action=pilot-next]:visible').last().click();
    await orientation.first().waitFor();
    if(await page.locator('#learner-setup[open][data-mode=orientation]').isVisible()){
      for(const q of measures.onboardingChecks)await page.locator('input[name="orientation-'+q.id+'"][value="'+q.correctValue+'"]').check();
      await page.getByRole('button',{name:'确认操作方法，继续',exact:true}).click();
    }
    await guide(page);
    await page.getByRole('button',{name:'先使用全部默认设置',exact:true}).click();
    await page.getByRole('button',{name:'保存并开始学习',exact:true}).click();
    await page.locator('#learner-setup').waitFor({state:'hidden'});
    await page.waitForFunction(()=>getUnit()?.id==='GH-01-K01'&&ThreeArmStudyUI.run?.configuredAt);
    const point='GH-01-K01',task=contract.definitions[point];
    const premature=await api('/api/learning/quiz/submit',{chapterId:'V14-C1',unitId:point+'-formative',phase:'formative',answers:[{questionId:'placeholder',response:'A'}]},token,409);
    assert.equal(premature.code,'core_learning_task_required');
    const next=page.locator('#learning-action-dock [data-learning-primary-action]:visible');
    const accelerator=page.locator('[data-core-lecture-acceleration]:visible');
    const accelerationEvidence=await page.evaluate(()=>({
      eligible:StudyAcceleration.eligible(getUnit()),
      score:ThreeArmStudyUI.run?.allocatedObjectiveScore,
      submitted:state.submittedQuizzes.includes('V14-C1-pre'),
    }));
    console.log('Accelerated route evidence',JSON.stringify(accelerationEvidence));
    assert.equal(accelerationEvidence.eligible,true);
    await accelerator.waitFor();await accelerator.click();
    const host=page.locator('[data-original-core-task]:visible');
    await host.waitFor();
    const liveFrame=await (await host.locator('iframe').elementHandle()).contentFrame();
    assert.equal(await next.isDisabled(),true);
    await liveFrame.locator('#input-grid button').filter({hasText:/^2$/}).click();
    await liveFrame.locator('#out-a').fill('5');
    await page.waitForFunction(()=>Object.keys(state.analytics.interactionEvidence['GH-01-K01']?.nativeCoursewareDrafts||{}).length>0);
    await page.screenshot({path:path.join(temp,'core-desktop.png')});
    await page.evaluate(()=>{OperationGuide.open({previewStudyTour:true});});
    const reminder=page.locator('#workspace-operation-tour');await reminder.waitFor();
    await reminder.locator('[data-guide-pause]').click();
    assert.equal(await liveFrame.locator('#out-a').inputValue(),'5','reviewing the guide must preserve the actual native task');
    await page.evaluate(async()=>{await analyticsFlushUntilSettled();await syncLearningSnapshot('core-qa-resume');});
    const snapshot=(await api('/api/learning/snapshot',null,token)).snapshot;
    const draft=Object.values(snapshot.analytics.interactionEvidence[point].nativeCoursewareDrafts||{})[0];
    assert.ok(draft?.fields.some(field=>field.id==='out-a'&&field.value==='5'));
    assert.equal(snapshot.selectedKnowledgeScenes[point],'core');
    await context.close();
    const restoredContext=await browser.newContext({viewport:{width:Number(process.env.CORE_RESTORE_WIDTH)||1440,height:Number(process.env.CORE_RESTORE_HEIGHT)||900}});
    page=await loadBrowser(restoredContext,base+'/?study=assigned');
    await page.locator('#login-identifier').fill(invitation.code);await page.locator('#login-password').fill(password);await page.locator('#login-submit').click();await page.locator('#auth-gate').waitFor({state:'hidden'});
    await page.waitForFunction(id=>getUnit()?.id===id,point);
    const restored=page.locator('[data-original-core-task]:visible');
    await restored.waitFor();
    const restoredFrame=await(await restored.locator('iframe').elementHandle()).contentFrame();
    await restoredFrame.waitForFunction(()=>document.getElementById('out-a')?.value==='5');
    await restoredFrame.waitForFunction(()=>!window.__cqRestoringProgress);
    await page.waitForFunction(()=>document.querySelector('[data-original-core-task] iframe')?.dataset.interactionReady==='true');
    await page.waitForFunction(()=>!document.querySelector('[data-original-core-task] iframe')?.hasAttribute('data-native-progress-restoring'));
    assert.equal(await restoredFrame.locator('#out-a').inputValue(),'5');
    await restoredFrame.locator('#out-b').fill('7');
    const nativeSubmit=restoredFrame.locator('button[onclick="submitComparison()"]');
    await nativeSubmit.scrollIntoViewIfNeeded();const buttonRect=await nativeSubmit.boundingBox();
    console.log('Restored native submit hit',JSON.stringify(await page.evaluate(r=>({at:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML.slice(0,200),rect:r}),buttonRect)));
    await nativeSubmit.click();
    await restoredFrame.waitForFunction(()=>document.getElementById('conclusion-section')?.style.display!=='none');
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===1);
    assert.equal(await page.locator('#learning-action-dock [data-learning-primary-action]:visible').isDisabled(),true,'first calculation alone must not complete the multi-stage task');
    await restoredFrame.locator('#options-container button').first().click();
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===2);
    await restoredFrame.locator('.r7-continue:visible').click();
    await restoredFrame.locator('#input-grid button').filter({hasText:/^0$/}).click();
    await restoredFrame.locator('#out-a').fill('-1');await restoredFrame.locator('#out-b').fill('1');
    await restoredFrame.locator('button[onclick="submitComparison()"]:visible').click();
    await restoredFrame.locator('#options-container button').first().click();
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===4);
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.correct===true);
    await page.waitForFunction(()=>LearningWorkspace.knowledgePrimaryAction()?.kind==='complete');
    await page.screenshot({path:path.join(temp,'core-mobile.png')});
    const advance=page.locator('#learning-action-dock [data-learning-primary-action]:visible');
    const decline=restoredFrame.getByRole('button',{name:'继续当前学习',exact:true});
    const outerDecline=page.getByRole('button',{name:'继续当前学习',exact:true});
    if(await decline.isVisible()||await outerDecline.isVisible()){
      const body=page.locator('.support-inquiry [data-support-body]:visible');
      if(await body.count())await body.first().scrollIntoViewIfNeeded();
      const visible=await page.evaluate(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return Boolean(s.supportCycle?.inquiry?.exposure||s.offer&&s.offer.qualifiedVisible);});
      if(visible){await advance.click();assert.equal(await page.evaluate(()=>getUnit()?.id),point,'a qualified invitation remains on its own task');}
      if(await decline.isVisible())await decline.click();else if(await outerDecline.isVisible())await outerDecline.click();
    }
    await page.waitForFunction(()=>!KnowledgeAssistant.designSpaceSnapshot().offer);
    await advance.click();
    await page.waitForFunction(id=>getUnit()?.id===id,point+'-formative');
    for(const card of await page.locator('.question-card[data-question]:visible').all()){
      await card.locator('input[type=radio]').first().check();
    }
    const received=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/learning/quiz/submit'));
    await page.locator('[data-submit-quiz]:visible').first().click();
    assert.equal((await received).status(),200);
    await page.waitForFunction(id=>state.submittedQuizzes.includes(id),point+'-formative');
    const finalSnapshot=(await api('/api/learning/snapshot',null,token)).snapshot;
    assert.equal(contract.summarizeOriginal(point,finalSnapshot.analytics.interactionEvidence[point].coreOriginal.events)?.correct,true,'Original challenge result saved before quiz receipt');
    assert.deepEqual(errors,[]);
    console.log('PASS normal local sequence: onboarding, lecture or eligible fast track, server core prerequisite, fresh-browser core task restoration, final event receipt and formative quiz');
    console.log('QA evidence:',temp);
  }catch(error){
    if(page&&!page.isClosed()){
      await page.screenshot({path:path.join(temp,'failed.png')}).catch(()=>{});
      const ui=await page.evaluate(()=>({unit:typeof getUnit==='function'?getUnit()?.id:'',stage:window.LearnerSetup?.preparation?.stage,group:window.ThreeArmStudyUI?.run?.arm,modal:document.querySelector('dialog:modal h2')?.textContent,view:typeof currentView==='string'?currentView:'',error:document.querySelector('.learner-error')?.textContent})).catch(()=>null);
      console.error('QA UI',JSON.stringify(ui));
    }
    console.error('QA evidence:',temp);
    throw error;
  }finally{
    if(browser)await browser.close();
    if(instance.exitCode===null){const closed=new Promise(resolve=>instance.once('exit',resolve));instance.kill('SIGTERM');await closed;}
    fs.closeSync(log);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
