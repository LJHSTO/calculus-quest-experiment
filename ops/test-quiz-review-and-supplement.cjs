'use strict';

const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {withStudyServer,openRehearsal,button} = require('./r47-browser-fixture.cjs');
const bank = require('../lib/assessments/functions-limits-registry');

async function lesson(browser,base,point,viewport={width:1470,height:835}) {
  const page = await browser.newPage({viewport});
  page.setDefaultTimeout(12000);
  await openRehearsal(page,base);
  await page.getByLabel('体验环节').selectOption(point);
  await button(page,'进入环节').click();
  await page.waitForFunction(id=>getUnit()?.id===id && KnowledgeAssistant.designSpaceSnapshot().loaded,point);
  return page;
}

async function checkMap(browser,base) {
  for (const [width,height] of [[1470,835],[1280,720],[390,844]]) {
    const page = await lesson(browser,base,'GH-02-K01',{width,height});
    try {
      await page.getByLabel('教师体验其他课件').selectOption('mindMap');
      const frame = page.locator('iframe[data-context-scene-type=mindMap][data-interaction-ready=true]');
      const map = frame.contentFrame();
      await map.locator('#node-input').waitFor();
      const nodes = map.locator('.node-group.visible');
      assert.equal(await nodes.count(),8);
      for (const node of await nodes.all()) {
        await node.click();
        assert.equal(await node.getAttribute('aria-pressed'),'true');
        assert.equal(await map.locator('#sidebar-title').innerText(),await node.getAttribute('aria-label'));
      }
      await map.locator('#node-input').click();
      if (width>1180) {
        const box=await frame.boundingBox(), dock=await page.locator('.classroom-footer').boundingBox();
        assert(box.y+box.height<=dock.y+1,'the bottom of the activity must fit above the player');
      }
      await map.locator('#btn-next').click();
      assert.equal(await map.locator('#step-info').innerText(),'2 / 8');
      await map.locator('#btn-prev').click();
      await map.locator('#close-sidebar').click();
      await map.locator('#toggle-sidebar').click();
      await map.locator('#sidebar').waitFor();
      const range=map.getByRole('slider',{name:'取样离 8 的距离'});
      await range.press('Home');
      await range.press('ArrowRight');
      assert.equal(await range.inputValue(),'0.02');
      assert.equal(await map.locator('#step-info').innerText(),'1 / 8');
      await button(map,'只改中央的读数').click();
      await button(map,'左右两侧的读数变了').click();
      assert.match(await map.locator('.r9-feedback').innerText(),/再对照/);
      await button(map,'中央的读数变了').click();
      assert.match(await map.locator('.r9-feedback').innerText(),/相邻输入仍按原来的规则/);
      assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false);
      console.log('PASS',width,'第四课八个节点、前后切换、详情收放、取样键盘、错后改对');
    } finally { await page.close(); }
  }
}

async function checkFinalStep(browser,base) {
  const page = await lesson(browser,base,'GH-01-K01');
  try {
    await page.evaluate(()=>LearningWorkspace.openCore());
    const task=page.frameLocator('[data-original-core-task] iframe[data-interaction-ready=true]');
    for (const [x,a,b] of [[2,5,7],[0,-1,1]]) {
      await button(task,String(x)).click();
      await task.locator('#out-a').fill(String(a));
      await task.locator('#out-b').fill(String(b));
      await button(task,'比较并提交').click();
      if (x===2) {
        await task.locator('[data-reason=counterexample]').click();
        await task.locator('.r7-continue').click();
      }
    }
    await task.locator('[data-reason=single_product]').click();
    assert.match(await task.locator('#feedback').innerText(),/保留旧记录/);
    assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false);
    await page.evaluate(()=>{
      window.addEventListener('message',event=>{
        if(event.data?.type==='cq:progress-save' && event.data.saved?.custom?.scope==='GH-01-K01') {
          window.savedRound=event.data.saved.custom.state.currentLevelIdx;
        }
      });
    });
    await task.locator('[data-reason=double_product]').click();
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===4);
    const result=task.locator('#game-screen.active [data-reason=double_product][aria-pressed=true]');
    await result.waitFor();
    assert.match(await task.locator('#feedback').innerText(),/−1 \+ 4 = 3/);
    assert.equal(await task.locator('#result-screen:visible').count(),0);
    await page.waitForFunction(()=>window.savedRound===2);
    await page.evaluate(()=>syncLearningSnapshot('test_completed_explanation'));
    await page.reload();
    await result.waitFor();
    assert.match(await task.locator('#feedback').innerText(),/−1 \+ 4 = 3/);
    assert.equal(await task.locator('[data-reason=single_product]').getAttribute('aria-invalid'),'true');
    console.log('PASS 第一课先错后对，原题、选择与最终解释刷新后可见');
  } finally { await page.close(); }
}

async function checkLateOffer(browser,placement,authority) {
  const {learner}=require('./test-intervention-panel-replies.cjs');
  const page=await learner(browser,placement,authority,'GH-01-K03');
  let release;
  const paused=new Promise(resolve=>{release=resolve;});
  try {
    const unit='GH-01-K03-formative';
    await page.evaluate(async id=>{
      ensureAgenticPath().pendingPlan=null;
      agenticUnlockUnit(id,'review_race_test');
      selectUnit(id);
      await syncLearningSnapshot('review_race_test');
    },unit);
    const questions=bank.formative(2,bank.version);
    for(const [index,q] of questions.entries()) {
      const value=index===0?q.answer[0]:q.options.find(o=>!q.answer.includes(o.value)).value;
      await page.locator(`[data-question="${q.id}"] input[value="${value}"]`).check();
    }
    let resolveOffer;
    const issued=new Promise(resolve=>{resolveOffer=resolve;});
    const resolutions=[];
    page.on('request',r=>{if(r.url().endsWith('/resolution'))resolutions.push(r.postDataJSON().resolution);});
    await page.route('**/api/learning/assistant/intervention',async route=>{
      const response=await route.fetch(),payload=await response.json();
      if(payload.decision?.intervene){resolveOffer(payload.decisionId);await paused;}
      await route.fulfill({response});
    });
    await page.route('**/api/learning/proactive/state**',async route=>{
      const response=await route.fetch();
      if((await response.json()).data?.directOffers?.length)await paused;
      await route.fulfill({response});
    });
    const arrived=page.waitForResponse(r=>r.url().endsWith('/api/learning/assistant/intervention'));
    await page.locator('[data-submit-quiz]:visible').click();
    const decisionId=await Promise.race([issued,arrived.then(()=>null)]);
    assert(decisionId,'expected a real initial invitation');
    const wrong=page.locator(`[data-question="${questions[1].id}"]`);
    await button(wrong,'请知点讲这道题').click();
    const panel=page.locator('.learning-support-surface:visible,.task-support-panel:visible').first();
    const form=panel.locator('.task-response-form');
    await panel.locator('[data-latest-reply] [role=note]').waitFor();
    await form.locator('textarea').fill('为什么 A 不对？');
    await button(form,'发送').click();
    await page.waitForFunction(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return !s.busy&&s.taskMessages.length===4;});
    release();
    await arrived;
    await page.unroute('**/api/learning/proactive/state**');
    const recovered=await page.evaluate(async id=>{
      const response=await fetch('api/learning/proactive/state?chapterId=V14-C1&unitId='+id,{headers:{Authorization:'Bearer '+state.authToken}});
      return (await response.json()).data.directOffers.map(o=>o.decisionId);
    },unit);
    assert(!recovered.includes(decisionId),'the original offer must not be restored by a later poll');
    await page.waitForTimeout(1200);
    assert.equal(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().offer),null);
    assert.match(await panel.locator('.task-conversation-reply[data-latest-reply]').innerText(),/为什么 A 不对/);
    assert.equal(await button(panel,'请知点点拨一下').count(),0);
    assert.deepEqual(resolutions,[],'manual questions must not fabricate an exposure or acceptance');
    console.log('PASS',placement,authority,'迟到的邀请和状态回包均未覆盖两轮实际问答');
  } finally { release(); await page.close(); }
}

withStudyServer('jump',async ({base})=>{
  process.env.ZHIDI_LOCAL_URL=base+'/';
  const browser=await chromium.launch({channel:'chrome'});
  try {
    await checkMap(browser,base);
    await checkFinalStep(browser,base);
    await checkLateOffer(browser,'sidebar','ask');
    await checkLateOffer(browser,'inline','cue');
  } finally { await browser.close(); }
}).catch(error=>{console.error(error);process.exitCode=1;});
