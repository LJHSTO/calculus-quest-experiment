'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const contract=require('../app/shared/core-learning-task');

async function main(){
 const browser=await chromium.launch({channel:'chrome'});
 const base=`http://127.0.0.1:${process.env.CORE_TEST_PORT||8787}/calculus_quest/`;
 try{
  const cases=[['GH-01-K01','reflection_opportunity'],['GH-01-K02','difficulty_support'],['GH-02-K03','enrichment_opportunity']];
  for(const [point,purpose] of cases){
    const context=await browser.newContext({viewport:{width:1440,height:900}}),page=await context.newPage();
    const task=contract.definitions[point],errors=[],results=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',async r=>{if(r.url().includes('/api/learning/assistant/intervention')){try{const data=await r.json();results.push({kind:r.request().postDataJSON().signal.kind,status:r.status(),reasons:data.study?.observation?.d2?.reasons});}catch{}}});
    await page.goto(base+'?study=B');await page.getByLabel('体验环节').selectOption(point);await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(id=>getUnit()?.id===id,point);
    const next=page.locator('#learning-action-dock [data-learning-primary-action]:visible');await next.waitFor();
    await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    for(let i=0;i<5&&(await next.innerText())==='继续本节讲解';i++){
      await next.click();await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    }
    await next.click();
    const activity=page.locator('[data-core-learning-task]:visible');await activity.waitFor();
    await page.waitForFunction(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return s.loaded&&s.active&&s.taskReady&&s.sceneType==='core'&&s.collectionEnabled;});
    const prediction=purpose==='reflection_opportunity'?task.predictions.find(p=>p.id!=='uncertain'&&p.id!==task.predictionForCorrect).id:task.predictionForCorrect;
    await activity.locator('.core-task-section').nth(0).locator('[data-choice="'+prediction+'"]').click();
    for(const group of task.groups){const cell=task.conditions.find(c=>c.group===group);await activity.locator('[data-core-condition="'+cell.id+'"]').click();}
    if(purpose!=='reflection_opportunity'){
      const answer=purpose==='difficulty_support'?task.answers.find(o=>o.id!==task.correct).id:task.correct;
      await activity.locator('.core-task-section').nth(2).locator('[data-choice="'+answer+'"]').click();
      await activity.locator('[data-core-submit]').click();
    }
    try{await page.waitForFunction(purpose=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.inquiry?.purpose===purpose,purpose,{timeout:12_000});}
    catch(error){console.log('candidate diagnostics',point,purpose,results,await page.evaluate(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return {active:s.active,loaded:s.loaded,collection:s.collectionEnabled,taskReady:s.taskReady,scene:s.sceneType,cycle:s.supportCycle?.status,offer:s.offer?.kind};}));throw error;}
    const inquiry=page.locator('.support-inquiry:visible');await inquiry.waitFor();
    await page.waitForFunction(()=>Boolean(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.inquiry?.exposure?.at));
    const id=await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle.id);
    await page.mouse.move(900,500);await page.mouse.wheel(0,160);await page.waitForTimeout(300);
    assert.equal(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle.id),id);
    assert.equal(await inquiry.count(),1);assert.deepEqual(errors,[]);
    if(purpose==='difficulty_support'){
      await inquiry.getByRole('button',{name:'请知点讲一下',exact:true}).click();
      await page.waitForFunction(()=>['offered','engaged'].includes(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status),null,{timeout:60000});
      const reply=page.locator('.task-response-form:visible').first();await reply.locator('textarea').fill('能再解释一下，我怎样用刚才的坐标记录核对选择？');
      await reply.locator('button[type=submit]').click();
      await page.waitForFunction(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();const last=s.taskMessages.at(-1);return !s.busy&&last?.role==='assistant'&&!last.error&&Boolean(last.content);},null,{timeout:60000});
      const messages=await page.evaluate(async point=>{const r=await fetch(`api/learning/assistant/history?chapterId=V14-C1&unitId=${point}&sceneType=core`,{headers:{Authorization:`Bearer ${state.authToken}`}});return (await r.json()).messages;},point);
      const last=messages.slice(-2);
      assert.deepEqual(last.map(m=>m.role),['user','assistant']);
      assert.ok(last.every(m=>m.contextRef.supportCycleId===id&&m.contextRef.supportRound===1));
      assert.equal(last[1].contextRef.modelAudit.contextAudit.supportCycleId,id);
      await page.getByRole('button',{name:'结束这轮帮助',exact:true}).first().click();
      console.log('PASS follow-up request, both stored chat messages and model context linked to same authenticated support cycle');
    }else await inquiry.getByRole('button',{name:purpose==='enrichment_opportunity'?'继续当前学习':'我先自己试',exact:true}).click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status==='closed');
    console.log('PASS',point,purpose,'through normal core activity, one qualified visible receipt, stable on movement, explicit decline');
    await context.close();
  }
  const context=await browser.newContext({viewport:{width:1440,height:900}}),page=await context.newPage();
  const point='GH-01-K03',task=contract.definitions[point];
  await page.goto(base+'?study=B');await page.getByLabel('体验环节').selectOption(point);await page.getByRole('button',{name:'进入环节',exact:true}).click();
  await page.waitForFunction(id=>getUnit()?.id===id,point);
  // Set through the authenticated learner configuration API for this isolated preview account.
  const profile=await page.evaluate(async()=>{
    await syncLearningSnapshot('qa-configuration');
    const path='api/learning/learner-preferences',headers={Authorization:`Bearer ${state.authToken}`,'Content-Type':'application/json'};
    const existing=(await (await fetch(path,{headers})).json()).data.record;
    const answers=structuredClone(existing.answers);answers.D5={value:'cue',reason:'effort_to_open',note:''};
    const r=await fetch(path,{method:'POST',headers,body:JSON.stringify({answers,expectedRevision:existing.revision})});
    const payload=await r.json();if(!r.ok)throw new Error(payload.message);await KnowledgeAssistant.reloadLearnerPolicy();return payload.data.record.profile;
  });
  assert.equal(profile.authorityLevel,'A2');
  const next=page.locator('#learning-action-dock [data-learning-primary-action]:visible');await next.waitFor();
  await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
  for(let i=0;i<5&&(await next.innerText())==='继续本节讲解';i++){
    await next.click();await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
  }
  await next.click();const activity=page.locator('[data-core-learning-task]:visible');await activity.waitFor();
  await activity.locator('.core-task-section').nth(0).locator('[data-choice="'+task.predictionForCorrect+'"]').click();
  for(const group of task.groups){const cell=task.conditions.find(c=>c.group===group);await activity.locator('[data-core-condition="'+cell.id+'"]').click();}
  await activity.locator('.core-task-section').nth(2).locator('[data-choice="'+task.answers.find(o=>o.id!==task.correct).id+'"]').click();
  await activity.locator('[data-core-submit]').click();
  await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().offer?.authority?.level==='A2');
  const offer=await page.evaluate(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return {decisionId:s.offer.decisionId,tools:s.offer.assistanceActions};});
  assert.ok(offer.tools.length);
  const tool=page.locator('.support-assistance-tool:visible').first();await tool.locator('summary').click();
  await tool.getByRole('button',{name:'允许这一次',exact:true}).click();
  await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().offer?.toolActions?.some(t=>t.status==='authorized'));
  assert.ok(await tool.locator('.support-assistance-result').isVisible());
  await page.evaluate(async()=>{await analyticsFlushUntilSettled();await syncLearningSnapshot('qa-direct-offer-resume');});
  // Verify the authenticated server projection before checking the browser reload.
  const recovered=await page.evaluate(async()=>{const r=await fetch('api/learning/proactive/state?chapterId=V14-C1',{headers:{Authorization:`Bearer ${state.authToken}`}});return (await r.json()).data.directOffers;});
  assert.equal(recovered[0]?.decisionId,offer.decisionId);assert.equal(recovered[0]?.toolActions[0]?.status,'authorized');
  await page.reload();
  await page.waitForFunction(id=>KnowledgeAssistant.designSpaceSnapshot().offer?.decisionId===id,offer.decisionId);
  assert.equal(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().offer.toolActions[0].status),'authorized');
  console.log('PASS direct cue D5, explicit tool authorization, persisted server receipt, offer restored after reload');
  await context.close();
  for(const arm of ['A','C']){
    const c=await browser.newContext({viewport:{width:1440,height:900}}),p=await c.newPage();
    await p.goto(base+'?study='+arm);await p.getByLabel('体验环节').selectOption('review-mid');await p.getByRole('button',{name:'进入环节',exact:true}).click();
    const review=p.locator('dialog.study-review-dialog:visible');await review.waitFor();
    await review.getByRole('heading',{name:'自己回顾一下',exact:true}).waitFor();
    const q=review.locator('.study-structured-review');await q.waitFor();
    assert.equal(await review.locator('[data-linked-feedback]').count(),0);
    assert.equal(await q.locator('input[name=review-decision]').count(),arm==='A'?0:2);
    if(arm==='A'){
      const policy=await p.evaluate(async()=>{const r=await fetch('api/learning/learner-preferences',{headers:{Authorization:'Bearer '+state.authToken}});const j=(await r.json()).data;return {allowed:j.configurationWindow.allowed,enabled:j.enabled,kind:j.configurationWindow.kind};});
      assert.deepEqual(policy,{allowed:false,enabled:false,kind:'fixed_configuration'});
    }
    console.log('PASS',arm,'structured self-review; linked record withheld; settings',arm==='A'?'fixed':'keep/change');await c.close();
  }
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
