'use strict';

// Run with the isolated local team jump service (ops/start-team-test.js).
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');

async function main() {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    const base = process.env.ZHIDI_LOCAL_URL || 'http://127.0.0.1:8787/calculus_quest/';
    assert.match(base, /^http:\/\/(127\.0\.0\.1|localhost):\d+\//);
    await page.goto(new URL('?study=B', base).href);
    await page.getByLabel('体验环节').selectOption('GH-01-K03');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(() => typeof getUnit === 'function' && getUnit()?.id === 'GH-01-K03');
    await page.evaluate(()=>LearningWorkspace.openCore());
    const game = page.frameLocator('iframe[data-core-scene=true]').first();
    const submit = game.locator('button[onclick="checkConstruction()"]');
    await submit.waitFor();
    assert.equal(await game.getByRole('button',{name:'向知点提问'}).count(),0);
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
    // Cross the former reminder threshold while a learning invitation is visible.
    await page.route('**/api/study/phase-clock',route => route.fulfill({json:{ok:true,data:{elapsedSeconds:1079,ended:false}}}));
    await page.evaluate(() => ThreeArmStudyUI.updatePhaseClock('GH-01-K03'));
    await page.waitForTimeout(1100);
    assert.equal(await page.locator('#study-phase-advice').count(),0);
    assert(await invite.isVisible());

    assert.equal(await page.evaluate(() => KnowledgeAssistant.designSpaceSnapshot().supportCycle?.id),id);
    await invite.getByRole('button',{name:'我先自己试'}).click();
    await invite.waitFor({state:'hidden'});
    await construct([7,5,1]);
    await next.click();
    assert.match(await game.locator('#level-info').innerText(),/3/);
    assert.equal(await page.locator('#study-phase-advice,.support-inquiry:visible').count(),0);
    console.log('PASS level 2 invitation stayed visible across the timing threshold without a phase banner.');
  } finally {
    await browser.close();
  }
}
main().catch(error => {console.error(error.message); process.exitCode=1;});
