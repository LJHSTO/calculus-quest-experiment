'use strict';
// Exercise actual native task, optional local check, and the formative quiz.
// A fresh browser on the local teacher rehearsal path creates test records only.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const base = process.env.ZHIDI_LOCAL_URL || 'http://127.0.0.1:8787/calculus_quest/';
assert.match(base,/^http:\/\/(localhost|127\.0\.0\.1):\d+\//);

async function main(){
  const browser = await chromium.launch({channel:'chrome',headless:true});
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(35000);
  try {
    await page.goto(base+'?study=B');
    const picker=page.getByLabel('体验环节');
    await picker.selectOption('GH-01-K01');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(()=>getUnit()?.id==='GH-01-K01');
    const primary=page.locator('#learning-action-dock [data-learning-primary-action]:visible');
    for(let i=0;i<5;i++){
      await page.waitForFunction(()=>['lecture_next','enter_interaction','attempt_interaction','complete'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
      const kind=await page.evaluate(()=>LearningWorkspace.knowledgePrimaryAction().kind);
      if(kind==='lecture_next'){await primary.click();continue;}
      if(kind==='enter_interaction')await primary.click();break;
    }
    const frame=page.frameLocator('iframe[data-core-scene]:visible');
    const start=frame.locator('#start-screen .btn-main');
    if(await start.isVisible())await start.click();
    await frame.locator('#input-grid button').first().click();
    await frame.locator('#out-a').fill('0');await frame.locator('#out-b').fill('0');
    const candidateResponse=page.waitForResponse(r=>r.url().endsWith('/api/learning/assistant/intervention')&&r.request().postDataJSON()?.signal?.kind==='task_difficulty');
    await frame.getByRole('button',{name:'比较并提交',exact:true}).click();
    const first=await (await candidateResponse).json();
    assert.equal(first.study.deliveryDecision,'stay_silent');
    assert(!first.study.supportCycles.some(c=>c.status==='awaiting_confirmation'),'first numeric error stays silent');
    await frame.locator('#out-a').fill('1');
    await frame.getByRole('button',{name:'比较并提交',exact:true}).click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status==='awaiting_confirmation');
    const invite=page.locator('.support-inquiry:visible').first();
    await invite.getByRole('button',{name:'请知点讲一下',exact:true}).click();
    await page.waitForFunction(()=>['offered','engaged'].includes(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status),null,{timeout:90000});
    const check=page.getByRole('button',{name:'独立检验',exact:true}).filter({visible:true}).first();
    await check.click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status==='awaiting_check');
    await page.getByRole('button',{name:'结束本轮帮助',exact:true}).filter({visible:true}).first().click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status==='closed');
    const closed=await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle);
    assert.equal(closed.checkResult.status,'skipped');assert.equal(closed.checkResult.correct,null);assert.equal(closed.checkResult.response,null);
    assert.ok(Date.parse(closed.blockedUntil)>Date.now(),'old check has passive cooldown');
    const feedback=page.locator('.knowledge-proactive-check-feedback:visible').first();
    await feedback.waitFor();
    assert.match(await feedback.innerText(),/没有提交/);assert.doesNotMatch(await feedback.innerText(),/回答已保存/);
    const continueButton=feedback.getByRole('button',{name:'继续学习',exact:true});if(await continueButton.count())await continueButton.click();

    // Finish all stages of the actual task (the first incorrect computation
    // has already been submitted), then use ordinary navigation to the quiz.
    await frame.locator('#core-output-continue').click();
    await frame.locator('#options-container button').first().click();
    const nextLevel=frame.locator('.r7-continue');if(await nextLevel.isVisible())await nextLevel.click();
    await frame.locator('#input-grid button').filter({hasText:/^3$/}).click();
    await frame.locator('#out-a').fill('8');await frame.locator('#out-b').fill('10');
    await frame.getByRole('button',{name:'比较并提交',exact:true}).click();
    await frame.locator('#options-container button').first().click();
    if(await nextLevel.isVisible())await nextLevel.click();
    await page.waitForFunction(()=>CoreLearningActivity.isComplete(getUnit()));
    await primary.click();
    await page.waitForFunction(()=>getUnit()?.id==='GH-01-K01-formative');
    const cards=page.locator('.question-card');await cards.first().waitFor();
    for(const card of await cards.all())await card.locator('input[value="__unknown__"], [data-short-unknown]').first().check();
    const quizResponse=page.waitForResponse(r=>r.url().endsWith('/api/learning/assistant/intervention')&&r.request().postDataJSON()?.signal?.kind==='formative_outcome');
    await page.locator('[data-submit-quiz]').click();
    const delivered=await quizResponse,body=delivered.request().postDataJSON(),payload=await delivered.json();
    assert.equal(payload.study.deliveryDecision,'intervene',JSON.stringify(payload.study.observation||{}));
    assert.equal(payload.decision.intervene,true);
    await page.waitForFunction(()=>Boolean(KnowledgeAssistant.designSpaceSnapshot().offer?.questionId));
    assert.ok(await page.getByRole('button',{name:'看看知点的提示',exact:true}).filter({visible:true}).count());
    const duplicate=await page.evaluate(async(body)=>{
      const r=await fetch('api/learning/assistant/intervention',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.authToken},body:JSON.stringify(body)});return await r.json();
    },body);
    assert.equal(duplicate.study.deliveryDecision,'stay_silent','the same submitted quiz cannot create a second offer');
    assert.notEqual(duplicate.study.deliveryDecision,'intervene');
    console.log('PASS: numeric first error, fresh second failure, optional check honest missing result, new formative error despite old passive cooldown, duplicate submission candidate blocked');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
