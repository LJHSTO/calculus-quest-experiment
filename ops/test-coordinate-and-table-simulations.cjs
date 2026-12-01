'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const route = require('../data/multi-scene-learning-route.json');
const evidence = require('../lib/assisted-game-evidence');
const { createProactiveCoach } = require('../app/main/proactive-learning');

const base = new URL(process.argv[2] || 'http://127.0.0.1:8787/calculus_quest/');
const points = route.chapters.find(c => c.id === 'V14-C1').modules.flatMap(m => m.knowledgePoints);
assert(['localhost','127.0.0.1'].includes(base.hostname), 'Use a local test site');

async function lesson(page, id) {
  const scene = points.find(p => p.id === id).resourceCandidates.find(r => r.type === 'simulation');
  const iframe = page.locator('iframe');
  const url = new URL('resources/' + scene.root + '/' + scene.file + '?cqContextBridge=1', base);
  await iframe.evaluate((el, url) => { el.src = url; }, url.href);
  const frame = await (await iframe.elementHandle()).contentFrame();
  await frame.waitForFunction(id => document.body.dataset.activityPoint === id && window.__cqTaskSupport, id);
  return frame;
}

async function sendHelp(page, scope, type) {
  await page.evaluate(({scope,type}) => {
    const msg = {type,scope,sceneType:'simulation',channel:'test-simulation',revision:1,
      tree:{tag:'p',children:[{text:'先比较图上的两个值。'}]}};
    document.querySelector('iframe').contentWindow.postMessage(msg,'*');
  }, {scope,type});
}

async function coordinates(page) {
  const id = 'GH-01-K02', frame = await lesson(page,id);
  const field = frame.locator('#height-answer'), submit = frame.locator('#height-task button');
  assert(await field.isVisible());
  assert(!await frame.locator('#snap_tolerance-slider').isVisible());
  for (const guess of ['2','2','4','5']) {
    await field.fill(guess); await submit.click();
  }
  assert.match(await frame.locator('#height-feedback').innerText(), /2, 5/);
  await frame.locator('#placement-options summary').click();
  await frame.locator('button[onclick*="quadratic"]').click();
  await frame.locator('#back-to-height').click();
  await field.fill('3'); await field.focus();
  await sendHelp(page,id,'cq:task-show');
  await frame.locator('#height-task + [data-cq-embedded-help="task"]').waitFor();
  assert.equal(await field.inputValue(),'3');
  await sendHelp(page,id,'cq:task-clear');
  await frame.locator('[data-cq-embedded-help]').waitFor({state:'detached'});

  const canvas = frame.locator('#canvas'); await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  const pos = await frame.evaluate(() => [0,3,5].map(y => m2c(2,y)));
  for(let i=0;i<2;i++) {
    await page.mouse.move(box.x+pos[i].x, box.y+pos[i].y); await page.mouse.down();
    await page.mouse.move(box.x+pos[i+1].x,box.y+pos[i+1].y,{steps:8}); await page.mouse.up();
    assert.match(await frame.locator('#height-feedback').innerText(), i===0?/继续拖/:/2, 5/);
  }
  const events = await page.evaluate(() => window.testEvents.filter(e =>
    e.evidence_scope === 'coordinate_height_practice' && e.event_type !== 'attempt_submitted'));
  assert.deepEqual(events.map(e => e.event_type),[
    ...Array(4).fill('challenge_result'),'exploration_observed','challenge_result']);
  assert.deepEqual(events.map(e => evidence.grade(e,id)), [false,false,false,true,null,true]);
  assert(events.every(e => e.independent === false));
  const at=Date.now(), rows=events.map((e,i) => ({
    id:e.event_id, created_at:new Date(at-1000+i).toISOString(),
    payload:{eventType:'courseware_'+e.event_type,data:e}
  }));
  assert.equal(evidence.collect(rows.slice(0,2),id,at,'simulation').failures.length,1);
  assert.equal(evidence.collect(rows.slice(0,3),id,at,'simulation').failures.length,2);
  assert.equal(evidence.collect(rows,id,at,'simulation').failures.length,0);
  assert.equal(evidence.grade({...events[0], is_correct:true},id),false);
  assert.equal(evidence.grade({...events[0], task_version:'other'},id),null);
  const coach=createProactiveCoach();coach.consume({eventType:'unit_enter',unitId:id,unitType:'knowledge',sceneType:'simulation'},at-1500);
  const preview=rows.slice(0,3).map(row=>coach.consume({...row.payload,unitId:id},Date.parse(row.created_at)));
  assert.deepEqual(preview.map(s=>s?.kind||null),[null,null,'task_difficulty']);
  assert(!await frame.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2));
}

async function table(page) {
  const id='GH-02-K01', frame=await lesson(page,id);
  const input=frame.locator('#prediction-input'), submit=frame.locator('#prediction-panel button');
  await input.fill('3'); await submit.click();
  assert.match(await frame.locator('#pred-result').innerText(), /先移动/);
  await input.focus(); await sendHelp(page,id,'cq:task-show');
  await frame.locator('#prediction-panel + [data-cq-embedded-help="task"]').waitFor();
  assert.equal(await input.inputValue(),'3');
  await frame.locator('.dir-btn.left').click(); await frame.locator('.dir-btn.right').click();
  await sendHelp(page,id,'cq:task-clear');
  assert.equal(await input.inputValue(),'3');
  assert.equal(await frame.locator('#table-body tr').count(),2);
  await input.fill('4'); await submit.click();
  assert.match(await frame.locator('#pred-result').innerText(), /判断正确/);
  assert(await submit.isDisabled());
  await frame.evaluate(() => CQSimulationProgress.set(CQSimulationProgress.get()));
  assert(await submit.isDisabled());
  await frame.locator('#table-options summary').click();
  await frame.locator('.func-btn').nth(1).click();
  await frame.locator('.dir-btn.right').click();
  await input.fill('1'); await submit.click();
  const events=await page.evaluate(()=>window.testEvents.filter(e=>e.evidence_scope==='table_prediction_practice'));
  assert.deepEqual(events.map(e=>[e.event_type,e.parameters.initial_estimate,e.parameters.final_estimate??null]),[
    ['prediction_made',3,null],['attempt_submitted',3,4],['attempt_submitted',null,1]]);
  assert(events.every(e=>e.independent===false));
  assert(!await frame.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2));
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome'});
  try {
    for(const width of [1366,390]) {
      const page=await browser.newPage({viewport:{width,height:800}});page.setDefaultTimeout(6500);
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(new URL('api/health',base).href);
      await page.setContent('<style>body{margin:0}iframe{width:100%;height:750px;border:0}</style><iframe sandbox="allow-scripts allow-forms"></iframe>');
      await page.evaluate(()=>{window.testEvents=[];addEventListener('message',event=>{
        if(event.data?.type==='maic_learning_event')testEvents.push(event.data.payload);
      });});
      await coordinates(page);await table(page);assert.deepEqual(errors,[]);
      console.log('PASS',width,'坐标输入与拖动、双端困难判定、数表初猜和最终提交、嵌入帮助与草稿恢复');await page.close();
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
