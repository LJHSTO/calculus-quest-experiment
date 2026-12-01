'use strict';
// Real original OpenMAIC task + real local model + same lesson recovery.
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require('playwright-core');
const base=process.env.ZHIDI_LOCAL_URL||'http://127.0.0.1:8787/calculus_quest/';
assert.match(base,/^http:\/\/(127\.0\.0\.1|localhost):\d+\//);

async function main(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(30000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'cq-original-help-'));
  try{
    await page.goto(base+'?study=B');
    await page.getByLabel('体验环节').selectOption('GH-01-K01');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(()=>getUnit()?.id==='GH-01-K01');
    const next=page.locator('#learning-action-dock [data-learning-primary-action]:visible');
    await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    if(await next.innerText()==='继续本节讲解')await next.click();
    await page.waitForFunction(()=>LearningWorkspace.knowledgePrimaryAction()?.kind==='enter_interaction');
    await next.click();
    const host=page.locator('iframe[data-core-scene]:visible');
    await host.waitFor();
    assert.match(decodeURIComponent(await host.getAttribute('src')),/函数极限-OpenMAIC修订\/GH-01-K01\.html/);
    const frame=page.frameLocator('iframe[data-core-scene]');
    const start=frame.locator('#start-screen .btn-main');
    if(await start.isVisible())await start.click();
    await frame.locator('#input-grid button').first().click();
    await frame.locator('#out-a').fill('0');await frame.locator('#out-b').fill('0');
    await page.screenshot({path:path.join(output,'original-game.png')});
    await frame.getByRole('button',{name:'比较并提交',exact:true}).click();
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.latestCorrect===false);
    assert.equal(await page.evaluate(()=>SupportCycleUI.active(KnowledgeAssistant.designSpaceSnapshot().supportCycle)),false,'单次代入计算错误先让学生自主重试');
    await frame.locator('#out-a').fill('1');
    await frame.getByRole('button',{name:'比较并提交',exact:true}).click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status==='awaiting_confirmation',null,{timeout:35000});
    const invitation=page.locator('.support-inquiry:visible');
    await invitation.waitFor();
    const offer=await page.evaluate(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return {id:s.supportCycle.id,scene:s.sceneType,inquiry:s.supportCycle.inquiry};});
    assert.equal(offer.scene,'game');assert.equal(offer.inquiry.purpose,'difficulty_support');
    await invitation.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'original-invitation.png')});
    await invitation.getByRole('button',{name:'请知点讲一下',exact:true}).click();
    await page.waitForFunction(()=>['offered','engaged'].includes(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status),null,{timeout:65000});
    const actual=await page.evaluate(()=>{const s=KnowledgeAssistant.designSpaceSnapshot(),c=s.supportCycle;return {id:c.id,provider:c.content?.audit?.provider,fallback:c.content?.audit?.fallback,model:c.content?.audit?.model?.requestedModel,rounds:c.rounds};});
    assert.equal(actual.id,offer.id);console.log('LIVE original-scene help',JSON.stringify(actual));
    const back=page.getByRole('button',{name:'回到当前任务',exact:true}).first();
    await back.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'original-help.png')});
    // The physical scene is preserved through the lecture tab and return.
    await page.locator('[data-workspace-canvas=slide]').click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().sceneType==='slide');
    await back.click();await host.waitFor();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().sceneType==='game');
    assert.equal(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.id),offer.id);
    // End only this round, then open the B review with the actual original task.
    await page.locator('#zhidi-floating-companion:visible').click();
    await page.getByRole('button',{name:'结束这轮帮助',exact:true}).first().click();
    await page.waitForFunction(()=>!SupportCycleUI.active(KnowledgeAssistant.designSpaceSnapshot().supportCycle));
    await page.getByLabel('体验环节').selectOption('review-mid');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    const review=page.locator('dialog.study-review-dialog:visible');await review.waitFor();
    assert.match(await review.innerText(),/核心互动/);
    const recorded=await page.evaluate(async()=>{
      const response=await fetch('api/study/review',{headers:{Authorization:'Bearer '+state.authToken}});return (await response.json()).data?.phases?.flatMap(p=>p.coreResults||[]);
    });
    assert(recorded?.some(r=>r.activity?.includes('反例挑战')&&r.details?.some(d=>d.includes('输出'))),'Actual original game record must appear in B review');
    await page.screenshot({path:path.join(output,'original-review.png')});
    assert.deepEqual(errors,[]);console.log('PASS original iframe, task evidence, live help, return from lecture, B review');
    console.log('QA screenshots:',output);
  }catch(error){await page.screenshot({path:path.join(output,'failed.png')}).catch(()=>{});console.log('QA screenshots:',output);throw error;}
  finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
