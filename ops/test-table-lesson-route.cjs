'use strict';

const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');

async function main() {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    await page.goto('http://127.0.0.1:8787/calculus_quest/?study=B');
    await page.getByLabel('体验环节').selectOption('GH-02-K01');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(() => getUnit()?.id === 'GH-02-K01');
    const next = page.locator('#learning-action-dock [data-learning-primary-action]:visible');
    await next.waitFor();
    const loaded = () => page.waitForFunction(() => ['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    await loaded();
    for (let i=0; i<5 && (await next.innerText()) === '继续本节讲解'; i++) {
      await next.click();
      await loaded();
    }
    assert.equal(await next.innerText(), '进入互动探索');
    await next.click();
    await page.locator('[data-knowledge-scene="simulation"]:visible').first().click();
    const slider = page.frameLocator('iframe[data-courseware-frame]').locator('#x-position-slider');
    await page.locator('iframe[data-courseware-frame][data-interaction-ready="true"]').waitFor();
    await slider.waitFor();
    assert(await next.isDisabled(), '打开课件还没有完成核心操作');
    await page.route('**/api/study/phase-clock',route=>route.fulfill({json:{ok:true,data:{stage:'S2',elapsedSeconds:1081,ended:false}}}));
    await page.evaluate(()=>ThreeArmStudyUI.updatePhaseClock('GH-02-K01'));
    const note=page.locator('#study-phase-advice');
    await note.waitFor();
    assert.match(await note.innerText(),/三节课已用约 18 分钟/);
    assert(await next.isDisabled(), '时间提醒不会代替课件操作');
    const initialValue = await slider.inputValue();
    const sliderBounds = await slider.boundingBox();
    await slider.click({position:{x:Math.round(sliderBounds.width * 0.17), y:Math.round(sliderBounds.height / 2)}});
    assert.notEqual(await slider.inputValue(), initialValue, '学生的第一次调整改变了输入值');
    await page.waitForFunction(() => LearningWorkspace.knowledgePrimaryAction().kind === 'complete');
    assert.match(await next.innerText(), /先读数表/);
    await next.click();
    await page.waitForFunction(() => getUnit()?.id === 'GH-02-K01-formative');
    assert.equal(await page.locator('.question-card:visible').count(), 2);
    await note.waitFor({state:'hidden'});
    await page.locator('#lesson-list [data-unit="GH-02-K01"]').first().click();
    await page.waitForFunction(()=>getUnit()?.id==='GH-02-K01');
    await page.evaluate(()=>ThreeArmStudyUI.updatePhaseClock('GH-02-K01'));
    await page.waitForTimeout(150);
    assert.equal(await note.count(),0,'已看过的阶段提醒不会再次出现');
    console.log('PASS 数表讲解 → 互动探索 → 调整输入 → 两道形成测；同阶段只提醒一次');
  } finally {
    await browser.close();
  }
}
main().catch(error => {console.error(error);process.exitCode=1;});
