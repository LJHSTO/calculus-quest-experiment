'use strict';
// Local-only browser QA: a synthetic study account, normal student controls,
// deliberate interruptions, and retained evidence/one help round.
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require('playwright-core');
const task=require('../app/shared/core-learning-task').definitions['GH-01-K01'];
const base=process.env.ZHIDI_LOCAL_URL||'http://127.0.0.1:8787/calculus_quest/';
assert.match(base,/^http:\/\/(localhost|127\.0\.0\.1):\d+\//);
const dest=fs.mkdtempSync(path.join(os.tmpdir(),'cq-interruption-'));

async function main(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  const page=await context.newPage();page.setDefaultTimeout(25000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const activity=page.locator('[data-core-learning-task]:visible');
  const invite=page.locator('.support-inquiry:visible');
  const snapshot=()=>page.evaluate(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return {id:s.supportCycle?.id,status:s.supportCycle?.status,scene:s.sceneType,unit:getUnit()?.id,core:structuredClone(CoreLearningActivity.progress(getUnit())),run:ThreeArmStudyUI.run?.id};});
  const screen=name=>page.screenshot({path:path.join(dest,name+'.png')});
  try{
    await page.goto(base+'?study=B');
    await page.getByLabel('体验环节').selectOption('V14-C1-pre');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(()=>getUnit()?.assessmentPhase==='pre');
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#zhidi-floating-companion:visible').count(),0,'Independent pretest should be free of launcher');
    await screen('independent-pretest');
    await page.getByLabel('体验环节').selectOption('GH-01-K01');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(()=>getUnit()?.id==='GH-01-K01');
    const next=page.locator('#learning-action-dock [data-learning-primary-action]:visible');
    await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    for(let i=0;i<5&&(await next.innerText())==='继续本节讲解';i++){
      await next.click();await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    }
    await next.click();await activity.waitFor();
    await activity.locator('.core-task-section').nth(0).locator('[data-choice="uncertain"]').click();
    for(const group of task.groups){await activity.locator('[data-core-condition="'+task.conditions.find(c=>c.group===group).id+'"]').click();}
    if(!await invite.isVisible()){
      await activity.locator('.core-task-section').nth(2).locator('[data-choice="'+task.correct+'"]').click();
      await activity.locator('[data-core-submit]').click();
    }
    await invite.waitFor({timeout:35000});
    const before=await snapshot();assert(before.id&&before.core.comparison.length===task.groups.length);
    await page.mouse.move(700,400,{steps:6});await page.mouse.wheel(0,100);
    await page.waitForTimeout(200);
    assert.equal((await snapshot()).id,before.id);
    assert.equal(await invite.count(),1);
    const host=invite.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " task-support-panel ")][1]');
    assert.equal(await host.count(),1,'D4 inline help is a card in task content');
    assert(await activity.isVisible());
    await screen('inline-invitation');
    // Navigate away and resume via actual nav buttons, without answering the invitation.
    await page.locator('.nav-button[data-view=home]').click();
    await page.locator('.nav-button[data-view=learn]').click();
    await invite.waitFor();
    const resumed=await snapshot();assert.equal(resumed.id,before.id);assert.equal(resumed.run,before.run);assert.deepEqual(resumed.core.comparison,before.core.comparison);
    await page.evaluate(async()=>{await analyticsFlushUntilSettled();await syncLearningSnapshot('qa-invitation-reload');});
    await page.reload();await invite.waitFor({timeout:35000});
    assert.equal((await snapshot()).id,before.id,'Same invitation restored after reload');
    assert.deepEqual((await snapshot()).core.comparison,before.core.comparison);
    // Starting another unit from the home page must not bypass the same guard.
    await page.locator('#zhidi-floating-companion:visible').click();
    await invite.locator('[data-support-body]').scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>Boolean(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.inquiry?.exposure));
    await page.locator('.nav-button[data-view=home]').click();
    assert.equal(await page.evaluate(()=>selectUnit('GH-01-K02')),false);
    await invite.waitFor();
    assert.equal((await snapshot()).id,before.id);
    // Fail the first accept request at the browser network boundary, then retry.
    let injected=0;
    const failFirst=async route=>{let data;try{data=route.request().postDataJSON();}catch{}
      if(data?.action==='report'&&data?.confirmed===true&&injected===0){injected++;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,message:'QA simulated interruption'})});}
      else await route.continue();};
    await page.route('**/api/learning/support-cycle',failFirst);
    const accept=invite.getByRole('button',{name:/请知点讲一下|请知点带我整理|看看提示|想挑战一下/});
    await accept.click();await page.waitForFunction(()=>!SupportCycleUI.busy);
    assert.equal(injected,1);assert.equal((await snapshot()).id,before.id);assert(await accept.isEnabled());
    await page.unroute('**/api/learning/support-cycle',failFirst);
    // The server commits the next request, but the response never reaches the
    // client. A retry must use the same request identifier/round.
    const receiptIds=[];let dropped=false;
    const dropReceipt=async route=>{let data;try{data=route.request().postDataJSON();}catch{}
      if(data?.action==='report'&&data?.confirmed){receiptIds.push(data.requestId);if(!dropped){dropped=true;const res=await route.fetch({timeout:60000});assert.equal(res.status(),200);await route.abort('failed');return;}}
      await route.continue();};
    await page.route('**/api/learning/support-cycle',dropReceipt);
    await accept.click();await page.waitForFunction(()=>!SupportCycleUI.busy,null,{timeout:70000});
    if(await accept.isVisible())await accept.click();
    await page.waitForFunction(()=>['engaged','offered'].includes(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status),null,{timeout:60000});
    await page.unroute('**/api/learning/support-cycle',dropReceipt);
    assert(dropped&&receiptIds.length&&receiptIds.every(id=>id===before.id),'Report retry identifier must stay bound to original inquiry');
    const offered=await snapshot();assert.equal(offered.id,before.id);
    const model=await page.evaluate(()=>{const c=KnowledgeAssistant.designSpaceSnapshot().supportCycle;return {provider:c?.content?.audit?.provider,fallback:c?.content?.audit?.fallback,model:c?.content?.audit?.model?.requestedModel,rounds:c?.rounds};});
    assert.equal(model.rounds,1);console.log('MODEL support',JSON.stringify(model));
    await page.locator('[data-workspace-canvas=slide]').click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().sceneType==='slide');
    assert.equal((await snapshot()).id,before.id,'Switching surface within the lesson must not close help');
    const back=page.getByRole('button',{name:/回到当前任务|回课件试一试|回课件操作/,exact:true}).first();
    await back.click();
    await activity.waitFor();assert.deepEqual((await snapshot()).core.comparison,before.core.comparison);
    assert.equal((await snapshot()).id,before.id);
    await screen('return-to-task');
    // Block an attempted cross-unit transition; active help and data remain.
    assert.equal(await page.evaluate(()=>selectUnit('GH-01-K02')),false);
    assert.equal((await snapshot()).unit,'GH-01-K01');assert.equal((await snapshot()).id,before.id);
    await page.getByRole('button',{name:'结束这轮帮助',exact:true}).first().click();
    await page.waitForFunction(()=>!SupportCycleUI.active(KnowledgeAssistant.designSpaceSnapshot().supportCycle));
    assert.deepEqual((await snapshot()).core.comparison,before.core.comparison);
    assert.deepEqual(errors,[]);
    console.log('PASS independent measurement, inline task card, mouse/scroll, home return, full reload, failed request retry, task location and cross-unit guard');
    console.log('QA evidence:',dest);
  }catch(e){await screen('failed').catch(()=>{});console.log('QA evidence:',dest);throw e;}
  finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
