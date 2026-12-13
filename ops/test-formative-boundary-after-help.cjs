'use strict';
// Exercise actual native task, optional local check, and the formative quiz.
// A fresh browser on the local teacher rehearsal path creates test records only.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {withStudyServer} = require('./r47-browser-fixture.cjs');

async function main(base){
  assert.match(base,/^http:\/\/(localhost|127\.0\.0\.1):\d+\//);
  const browser = await chromium.launch({channel:'chrome',headless:true});
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(35000);
  try {
    await page.goto(base+'?study=B');
    const picker=page.getByLabel('体验环节');
    await picker.selectOption('GH-01-K01');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(()=>getUnit()?.id==='GH-01-K01');
    const configured=await page.evaluate(async()=>{
      await syncLearningSnapshot('qa-selective-reminders');
      const url='api/learning/learner-preferences',headers={Authorization:`Bearer ${state.authToken}`,'Content-Type':'application/json'};
      const current=(await (await fetch(url,{headers})).json()).data.record;
      const answers=structuredClone(current.answers);
      answers.D1={value:'selective',reason:'false_alarm',note:''};
      const response=await fetch(url,{method:'POST',headers,body:JSON.stringify({answers,selectionSource:'defaults_button',priorities:['independent_space'],expectedRevision:current.revision})});
      const payload=await response.json();
      if(!response.ok)throw Error(payload.message);
      await KnowledgeAssistant.reloadLearnerPolicy();
      return payload.data.record.profile?.interventionFocus;
    });
    assert.equal(configured,'retry_first');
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
    await frame.getByRole('button',{name:'2',exact:true}).click();
    await frame.locator('#out-a').fill('0');await frame.locator('#out-b').fill('0');
    const candidateResponse=page.waitForResponse(r=>r.url().endsWith('/api/learning/assistant/intervention')&&r.request().postDataJSON()?.signal?.kind==='task_difficulty');
    await frame.getByRole('button',{name:'比较并提交',exact:true}).click();
    const first=await (await candidateResponse).json();
    assert.equal(first.study.deliveryDecision,'stay_silent');
    assert(!first.study.supportCycles.some(c=>c.status==='awaiting_confirmation'),
      JSON.stringify({ d2:first.study.observation?.d2, cycles:first.study.supportCycles.map(c=>c.status) }));
    await frame.locator('#out-a').fill('1');
    const secondResponse=page.waitForResponse(r=>r.url().endsWith('/api/learning/assistant/intervention')&&r.request().postDataJSON()?.signal?.kind==='task_difficulty');
    await frame.getByRole('button',{name:'比较并提交',exact:true}).click();
    const second=await (await secondResponse).json();
    assert.ok(second.study.supportCycles.some(cycle=>cycle.status==='awaiting_confirmation'),
      JSON.stringify(second.study.observation?.d2?.reasons));
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status==='awaiting_confirmation');
    const invite=page.locator('.support-inquiry:visible').first();
    await invite.getByRole('button',{name:'请知点点拨一下',exact:true}).click();
    await page.waitForFunction(()=>['offered','engaged'].includes(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status),null,{timeout:90000});
    const check=page.getByRole('button',{name:'用一道题独立检验',exact:true}).filter({visible:true}).first();
    await check.click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status==='awaiting_check');
    await page.getByRole('button',{name:'结束本轮帮助',exact:true}).filter({visible:true}).first().click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status==='closed');
    const closed=await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle);
    assert.equal(closed.checkResult.status,'skipped');assert.equal(closed.checkResult.correct,null);assert.equal(closed.checkResult.response,null);
    assert.ok(Date.parse(closed.blockedUntil)>Date.now(),'old check has passive cooldown');
    const feedback=page.locator('.knowledge-proactive-check-feedback:visible').first();
    await feedback.waitFor();
    assert.match(await feedback.innerText(),/本轮检查已跳过/);assert.doesNotMatch(await feedback.innerText(),/回答已保存/);
    const continueButton=feedback.getByRole('button',{name:'继续学习',exact:true});if(await continueButton.count())await continueButton.click();

    // Finish all stages of the actual task (the first incorrect computation
    // has already been submitted), then use ordinary navigation to the quiz.
    await frame.locator('#out-a').fill('5');
    await frame.locator('#out-b').fill('7');
    await frame.getByRole('button',{name:'比较并提交',exact:true}).click();
    await frame.getByRole('button',{name:'同一个新输入得到不同输出，所以两条规则不同。',exact:true}).click();
    await frame.getByRole('button',{name:'读完反馈，继续',exact:true}).click();
    await frame.getByRole('button',{name:'0',exact:true}).click();
    await frame.locator('#out-a').fill('-1');await frame.locator('#out-b').fill('1');
    await frame.getByRole('button',{name:'比较并提交',exact:true}).click();
    await frame.getByRole('button',{name:'2(x − 1)(x − 2)',exact:true}).click();
    await page.waitForFunction(()=>CoreLearningActivity.isComplete(getUnit()));
    const rail=page.locator('#lesson-rail');
    if(!await rail.isVisible())await page.locator('#lesson-rail-toggle').click();
    const formative=rail.locator('[data-unit="GH-01-K01-formative"]');
    const group=formative.locator('xpath=ancestor::details[1]');
    if(await group.count()&&await group.getAttribute('open')===null)await group.locator('summary').click();
    await formative.click();
    await page.waitForFunction(()=>getUnit()?.id==='GH-01-K01-formative');
    const cards=page.locator('.question-card');await cards.first().waitFor();
    for(const card of await cards.all())await card.locator('input[value="__unknown__"], [data-short-unknown]').first().check();
    const quizResponse=page.waitForResponse(r=>r.url().endsWith('/api/learning/assistant/intervention')&&r.request().postDataJSON()?.signal?.kind==='formative_outcome');
    await page.locator('[data-submit-quiz]').click();
    const delivered=await quizResponse,body=delivered.request().postDataJSON(),payload=await delivered.json();
    assert.equal(payload.study.deliveryDecision,'intervene',JSON.stringify(payload.study.observation||{}));
    assert.equal(payload.decision.intervene,true);
    await page.waitForFunction(()=>Boolean(KnowledgeAssistant.designSpaceSnapshot().offer?.questionId));
    const offer=page.locator('.knowledge-proactive-inline-offer:visible').first();
    await offer.getByRole('button',{name:'请知点点拨一下',exact:true}).waitFor();
    const duplicate=await page.evaluate(async(body)=>{
      const r=await fetch('api/learning/assistant/intervention',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.authToken},body:JSON.stringify(body)});return await r.json();
    },body);
    assert.equal(duplicate.study.deliveryDecision,'stay_silent','the same submitted quiz cannot create a second offer');
    assert.notEqual(duplicate.study.deliveryDecision,'intervene');
    console.log('PASS: numeric first error, fresh second failure, optional check honest missing result, new formative error despite old passive cooldown, duplicate submission candidate blocked');
  } finally {await browser.close();}
}
const run = process.env.ZHIDI_LOCAL_URL ? main(process.env.ZHIDI_LOCAL_URL) : withStudyServer('jump', ({base}) => main(base+'/'));
run.catch(e=>{console.error(e);process.exitCode=1;});
