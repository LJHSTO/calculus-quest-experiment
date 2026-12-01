'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');
const base = new URL(process.argv[2] || 'http://127.0.0.1:8787/calculus_quest/');
assert(['127.0.0.1', 'localhost'].includes(base.hostname), 'Use a local rehearsal site');
const output = process.env.CQ_EVIDENCE_DIR;

async function jump(page, unit) {
  await page.getByLabel('体验环节').selectOption(unit);
  await page.getByRole('button', {name:'进入环节',exact:true}).click();
  await page.waitForFunction(unit => getUnit()?.id === unit && KnowledgeAssistant.designSpaceSnapshot().loaded, unit);
  await page.locator('#lesson-title').click();
}

async function tick(page, seconds) {
  return page.evaluate(seconds => {
    const original = Date.now;
    const start = window.helpTestTime || Date.now();
    let simulated = start;
    Date.now = () => simulated;
    try {
      window.helpReadingTick();
      for (let i=0; i<seconds; i+=5) { simulated+=5000; window.helpReadingTick(); }
      window.helpTestTime = simulated;
      return !document.getElementById('workspace-pause-entry').hidden;
    } finally { Date.now = original; }
  }, seconds);
}

async function check(browser, width) {
  const page = await browser.newPage({viewport:{width,height:900}});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    const original = window.setInterval;
    window.setInterval = function(fn,...args) {
      if(fn.name==='tickHelpEntry') window.helpReadingTick = fn;
      return original.call(this,fn,...args);
    };
  });
  try {
    await page.goto(base.href+'?study=B');
    await page.locator('#rehearsal-toolbar').waitFor();
    await jump(page,'GH-01-K01');
    assert(await page.locator('#workspace-tools-toggle').isVisible());
    assert.match(await page.locator('#workspace-tools-toggle').innerText(),/向知点提问/);
    assert(await page.locator('#workspace-tools-toggle').evaluate(button => {
      const region=button.getBoundingClientRect(),label=button.querySelector('span').getBoundingClientRect();
      return label.left>=region.left && label.right<=region.right;
    }), 'the complete entry label fits inside its button');
    assert.equal(await tick(page,85),false);
    assert.equal(await tick(page,5),true);
    const entry = page.locator('#workspace-pause-entry');
    const text = await entry.innerText();
    const box = await entry.boundingBox();
    assert(box.y >= 0 && box.y+box.height <= 900 && box.x+box.width <= width, 'visible on the reading screen');
    if(output) await page.screenshot({path:path.join(output,'ppt-help-'+width+'.png')});
    await page.mouse.move(box.x+10,box.y+10);
    await page.mouse.move(10,10,{steps:15});
    assert.equal(await entry.innerText(),text);
    assert(await entry.isVisible());
    assert.equal(await page.locator('.support-inquiry:visible,.knowledge-proactive-inline-offer:visible').count(),0);
    const ask = entry.getByRole('button',{name:'向知点提问'});
    await ask.focus(); await page.keyboard.press('Enter');
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().assistantOpen);
    assert(!await entry.isVisible());
    await page.evaluate(()=>KnowledgeAssistant.close());
    if(width<1000) await page.getByRole('tab',{name:'课件',exact:true}).click();
    await page.locator('#lesson-title').click();
    assert.equal(await tick(page,200),false,'one navigation reminder per lesson');
    await jump(page,'GH-01-K02');
    // The app reads these values from the policy and cycle service. Hold each
    // input constant while exercising the same browser timer and rendering path.
    await page.evaluate(()=>{
      const current=KnowledgeAssistant.designSpaceSnapshot;
      window.helpTestAssistant=window.KnowledgeAssistant;
      window.KnowledgeAssistant={...window.helpTestAssistant, designSpaceSnapshot:()=>({...current(), researchControls:{profile:{proactivity:'reactive'}}})};
    });
    assert.equal(await tick(page,120),false,'manual help only');
    await page.evaluate(()=>{
      window.KnowledgeAssistant=window.helpTestAssistant;
      document.hasFocus=()=>false;
    });
    assert.equal(await tick(page,120),false,'unfocused');
    await page.evaluate(()=>{delete document.hasFocus;});
    await page.evaluate(()=>document.getElementById('learner-preferences-button').click());
    await page.locator('#learner-setup[open]').waitFor();
    assert.equal(await tick(page,120),false,'settings dialog protects reading');
    await page.evaluate(()=>{
      document.getElementById('learner-setup').close();
      const current=window.helpTestAssistant.designSpaceSnapshot;
      window.KnowledgeAssistant={...window.helpTestAssistant, designSpaceSnapshot:()=>({...current(),supportCycle:{status:'closed',closeReason:'student_closed'}})};
    });
    assert.equal(await tick(page,120),false,'closed help');
    await page.evaluate(()=>{window.KnowledgeAssistant=window.helpTestAssistant;});
    assert.equal(await tick(page,120),false,'closed help stays closed when the service retires the cycle');
    await page.getByLabel('体验环节').selectOption('V14-C1-pre');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(()=>getUnit()?.id==='V14-C1-pre');
    assert.equal(await tick(page,120),false,'independent test protects reading');
    assert.deepEqual(errors,[]);
    console.log('PASS PPT help entry '+width+'px');
  } finally { await page.close(); }
}
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try { for(const width of [1440,390]) await check(browser,width); }
  finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
