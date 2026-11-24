'use strict';

// Run with the isolated local team jump service (ops/start-team-test.js).
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');

async function main() {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    await page.goto('http://127.0.0.1:8787/calculus_quest/?study=B');
    await page.getByLabel('体验环节').selectOption('GH-01-K03');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(() => typeof getUnit === 'function' && getUnit()?.id === 'GH-01-K03');
    await page.locator('[data-workspace-canvas=interactive]:visible').first().click();
    await page.locator('[data-knowledge-scene=game]:visible').first().click();
    const game = page.frameLocator('iframe[data-courseware-frame]').first();
    const submit = game.getByRole('button',{name:'提交构造'});
    await game.getByRole('button',{name:'向知点提问'}).waitFor();
    assert.equal(await game.locator('.r10-explanation:visible,button[onclick="showHint()"]:visible').count(),0);

    async function construct(values) {
      const inputs = game.locator('#input-controls input');
      for (const [index,value] of values.entries()) await inputs.nth(index).fill(String(value));
      await submit.click();
    }
    await construct([-3,-1,-2]);
    const next = game.locator('.r7-continue:visible');
    await next.click();
    assert.match(await game.locator('#level-info').innerText(),/2/);
    const invite = page.locator('.support-inquiry:visible').first();
    for (const answer of [[0,2,2],[-1,3,2],[3,4,5],[1,4,5]]) {
      await construct(answer);
      if (await invite.isVisible()) break;
      await invite.waitFor({timeout:1400}).catch(() => {});
      if (await invite.isVisible()) break;
    }
    await invite.waitFor();
    await page.waitForFunction(() => Boolean(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.inquiry?.exposure?.at));
    const id = await page.evaluate(() => KnowledgeAssistant.designSpaceSnapshot().supportCycle.id);

    await page.mouse.move(701,400,{steps:5});
    await page.mouse.wheel(0,180);
    // Exercise the normal reminder UI without a real-time 18-minute wait.
    await page.route('**/api/study/phase-clock',route => route.fulfill({json:{ok:true,data:{elapsedSeconds:1079,ended:false}}}));
    await page.evaluate(() => ThreeArmStudyUI.updatePhaseClock('GH-01-K03'));
    await page.locator('#study-phase-advice').waitFor();
    assert(await invite.isVisible());

    await construct([7,5,1]);
    await next.click();
    assert.match(await game.locator('#level-info').innerText(),/3/);
    // A normal state refresh runs every five seconds. Observe the surfaced
    // invitation across two refreshes after the new successful attempt.
    for(let sample=0;sample<12;sample++) {
      await page.waitForTimeout(1000);
      assert(await invite.isVisible(),'A visible invitation disappeared after a correct answer or level change');
      assert.equal(await page.evaluate(() => KnowledgeAssistant.designSpaceSnapshot().supportCycle?.id),id);
    }
    await invite.getByRole('button',{name:'我先自己试'}).click();
    await invite.waitFor({state:'hidden'});
    console.log('PASS level 2 invitation persisted through motion, phase reminder, successful attempt, step change and polling; explicit decline closed it.');
  } finally {
    await browser.close();
  }
}
main().catch(error => {console.error(error.message); process.exitCode=1;});
