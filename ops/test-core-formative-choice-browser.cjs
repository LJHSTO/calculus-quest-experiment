'use strict';

const assert=require('node:assert/strict');
const {once}=require('node:events');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {spawn}=require('node:child_process');
const net=require('node:net');
const {chromium}=require('playwright-core');
const registry=require('../lib/assessments/functions-limits-registry');

async function main(){
  const folder=mkdtempSync(join(tmpdir(),'cq-formative-choice-'));
  const listener=net.createServer().listen(0,'127.0.0.1');
  await once(listener,'listening');
  const {port}=listener.address();
  await new Promise(resolve=>listener.close(resolve));
  const base=`http://127.0.0.1:${port}/`;
  const server=spawn(process.execPath,['server.js',String(port)],{stdio:['ignore','ignore','inherit'],
    env:{...process.env,NODE_ENV:'development',HOST:'127.0.0.1',BASE_PATH:'',DB_PATH:join(folder,'learning.db'),
      TEAM_TEST_CHANNEL:'',LOCAL_REVIEW_MODE:'false',LEARNER_ONBOARDING_REQUIRED:'false',MAIN_LEARNING_PROTOCOL_FILE:'',
      LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',
      PROACTIVE_POLICY_MODE:'off',PROACTIVE_EXPERIMENT_CHAPTER_ID:'V14-C1'}});
  let browser;
  try{
    for(let attempt=0;attempt<100;attempt++){
      if(await fetch(base+'api/health').then(r=>r.ok).catch(()=>false))break;
      if(server.exitCode!==null)throw Error('Learning service stopped');
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    browser=await chromium.launch({channel:'chrome'});
    const scenarios=[
      {pretestMisses:1,reviseCore:false,eligible:true},
      {pretestMisses:2,reviseCore:false,eligible:false},
      {pretestMisses:1,reviseCore:true,eligible:false},
      {pretestMisses:1,reviseCore:false,eligible:false,leaveCoreError:true}
    ];
    let reminderPage;
    for(const {pretestMisses,reviseCore,eligible,leaveCoreError=false} of scenarios){
      const page=await browser.newPage();
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(base);
      await page.locator('[data-auth-mode=register]').click();
      await page.locator('#nickname').fill(`路线验收-${Date.now()}`);
      await page.locator('#register-password').fill('routing-fixture-pass-782');
      await page.locator('#register-password-confirm').fill('routing-fixture-pass-782');
      await page.locator('#login-submit').click();
      await page.waitForFunction(()=>learningSnapshotReady&&isSignedIn());
      const questions=registry.forVersion(registry.legacyVersion).questions('pre');
      let wrongAnswersRemaining=pretestMisses;
      await page.evaluate(()=>{switchView('learn');selectUnit('V14-C1-pre');});
      for(const q of questions){
        const card=page.locator(`[data-question="${q.id}"]`);
        if(q.type==='short_answer')await card.locator('textarea').fill('按题给的定义比较输入范围与输出，再核对临界点。');
        else {
          const wrong=wrongAnswersRemaining>0;
          if(wrong)wrongAnswersRemaining--;
          const value=wrong?q.options.find(o=>!q.answer.includes(o.value)).value:q.answer[0];
          await card.locator(`input[value="${value}"]`).check();
        }
      }
      await page.locator('[data-submit-quiz=V14-C1-pre]').click();
      await page.waitForFunction(()=>state.submittedQuizzes.includes('V14-C1-pre'));
      // Set only the route position. Pretest and core receipts come from the actual submissions.
      const point='GH-02-K01';
      await page.evaluate(id=>{
        ensureAgenticPath().pendingPlan=null;agenticUnlockUnit(id,'formative_choice_test');
        currentUnitId=id;renderAll();LearningWorkspace.openCore();
      },point);
      const iframe=page.locator('[data-original-core-task] iframe[data-interaction-ready=true]');
      await iframe.waitFor();
      if(eligible){
        const avatar=page.locator('#zhidi-floating-companion');
        await avatar.click();
        await page.locator('#knowledge-assistant-panel').waitFor({state:'visible'});
        assert.equal(await page.evaluate(()=>document.querySelector('#knowledge-assistant-root').classList.contains('is-open')),true);
        await page.locator('#workspace-tools-toggle').click();
      }
      const frame=iframe.contentFrame();
      for(const x of ['1.9','1.2','2.8','2.1'])await frame.locator('#x-position-slider').fill(x);
      assert.equal(await frame.locator('#core-sample-status .sample-slot.recorded').count(),4);
      const estimate=frame.locator('#prediction-input');
      const submitTrend=frame.locator('#prediction-panel button[type=submit]');
      if(reviseCore){
        await estimate.fill('5');
        await submitTrend.click();
        await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.latestCorrect===false);
      }
      await estimate.fill('4');
      await submitTrend.scrollIntoViewIfNeeded();
      await submitTrend.click();
      const next=page.locator('[data-learning-primary-action]');
      if(leaveCoreError){
        await frame.locator('#table-point-options button:not([value=unchanged])').first().click();
        await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.latestCorrect===false);
        assert(await next.isDisabled());
        assert.equal(await page.evaluate(()=>currentUnitId),point);
      }
      await frame.locator('#table-point-options button[value=unchanged]').click();
      await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.correct===true
        && LearningWorkspace.knowledgePrimaryAction()?.kind==='complete');
      await next.click();
      if(eligible){
        const choice=page.getByRole('dialog',{name:'选择下一步'});
        await choice.getByRole('button',{name:'选做延伸挑战'}).click();
        const challenge=page.locator('[data-core-advanced-challenge]');
        await challenge.waitFor();
        const verify=challenge.getByRole('button',{name:'核验我的挑战'});
        await challenge.locator('[name=scale]').fill('2');
        await challenge.locator('[name=offset]').fill('-1');
        await challenge.locator('[name=limit]').fill('5');
        await challenge.locator('[name=point]').fill('-5');
        await verify.click();
        const failure=await challenge.locator('[data-correct=false]').innerText();
        assert.match(failure,/已满足 3 \/ 4 项.*校准后的附近趋势/);
        assert(await verify.isEnabled());
        assert.doesNotMatch(failure,/8\.6|9\.4|−5|趋近 9/);
        await challenge.locator('[name=limit]').fill('9');
        await verify.click();
        assert.match(await challenge.locator('[data-correct=true]').innerText(),/挑战完成/);
        await challenge.getByRole('button',{name:'收起挑战',exact:true}).click();
        await next.click();
        await choice.getByRole('button',{name:'跳过检测，进入下一节'}).click();
        await page.waitForFunction(()=>currentUnitId==='GH-02-K02'&&CoreLearningActivity.hasFormativeSkip('GH-02-K01'));
        await page.evaluate(()=>syncLearningSnapshot('formative_skip_browser'));
        await page.reload();
        await page.waitForFunction(()=>learningSnapshotReady&&currentUnitId==='GH-02-K02');
        assert(await page.evaluate(()=>CoreLearningActivity.hasFormativeSkip('GH-02-K01')));
        assert.equal(await page.evaluate(()=>state.submittedQuizzes.includes('GH-02-K01-formative')),false);
      }else{
        await page.waitForFunction(()=>currentUnitId==='GH-02-K01-formative');
        assert.equal(await page.locator('.core-next-choice').count(),0);
      }
      assert.deepEqual(errors,[]);
      if(leaveCoreError)reminderPage=page;
      else await page.close();
    }
    await reminderPage.bringToFront();
    await reminderPage.waitForFunction(()=>!document.hidden);
    const shown=await reminderPage.evaluate(()=>{
      const clock={elapsedSeconds:3840,posttestReserveFromSeconds:3840,maximumSeconds:5040,enforce:false};
      currentChapterId='V14-C1';currentUnitId='GH-02-K01';currentView='learn';
      document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());
      const reminder=()=>Boolean(document.querySelector('.first-session-budget-reminder'));
      FirstSessionBudget.update({id:'budget-preview',mode:'preview',firstSessionClock:clock});
      const preview=reminder();
      currentUnitId='GH-02-K01-formative';
      const formal={id:'budget-formal',mode:'formal',firstSessionClock:clock};
      FirstSessionBudget.update(formal);
      const inQuiz=reminder();
      currentUnitId='GH-02-K01';
      const overlay=document.createElement('dialog');document.body.append(overlay);overlay.showModal();
      FirstSessionBudget.update(formal);
      const duringDialog=reminder();
      overlay.close();overlay.remove();
      FirstSessionBudget.update(formal);
      const inLesson=reminder();
      FirstSessionBudget.update({...formal,firstSessionClock:{...clock,elapsedSeconds:5041}});
      return {preview,inQuiz,duringDialog,inLesson,overBudget:reminder(),closed:FirstSessionBudget.closed};
    });
    assert.deepEqual(shown,{preview:false,inQuiz:false,duringDialog:false,inLesson:false,overBudget:false,closed:false});
    await reminderPage.reload();
    await reminderPage.waitForFunction(()=>learningSnapshotReady&&isSignedIn()&&window.FirstSessionBudget&&getUnit('GH-02-K01')?.type==='knowledge');
    assert.equal(await reminderPage.evaluate(()=>{
      currentChapterId='V14-C1';currentUnitId='GH-02-K01';currentView='learn';
      document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());
      FirstSessionBudget.update({id:'budget-formal',mode:'formal',firstSessionClock:{elapsedSeconds:3840,posttestReserveFromSeconds:3840,maximumSeconds:5040,enforce:false}});
      return Boolean(document.querySelector('.first-session-budget-reminder'));
    }),false);
    await reminderPage.evaluate(()=>{
      const enforced={id:'budget-enforced',mode:'formal',firstSessionClock:{elapsedSeconds:5400,maximumSeconds:5400,enforce:true}};
      FirstSessionBudget.update(enforced);
      FirstSessionBudget.update(enforced);
    });
    assert.equal(await reminderPage.locator('.first-session-budget-dialog[open]').count(),1);
    assert.equal(await reminderPage.evaluate(()=>FirstSessionBudget.closed),true);
    await reminderPage.close();
    console.log('PASS graded pretest and first-pass core mastery, optional challenge, skip receipt, and regular formative route');
  }finally{
    await browser?.close();
    if(server.exitCode===null){const exited=once(server,'exit');server.kill();await exited;}
    rmSync(folder,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
