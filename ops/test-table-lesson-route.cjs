'use strict';

const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {withStudyServer,openRehearsal,button} = require('./r47-browser-fixture.cjs');
const {nativeLesson} = require('./test-three-arm-browser');

async function main({base}) {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    await openRehearsal(page,base);
    await page.getByLabel('体验环节').selectOption('GH-02-K01');
    await button(page,'进入环节').click();
    await page.waitForFunction(() => getUnit()?.id === 'GH-02-K01' && ThreeArmStudyUI.run?.id
      && KnowledgeAssistant.designSpaceSnapshot().loaded && LearningWorkspace.knowledgePrimaryAction()?.kind==='lecture_next');
    const next = page.locator('#learning-action-dock [data-learning-primary-action]:visible');
    await next.waitFor();
    const entries=[];
    await page.route('**/api/study/phase-clock',async route=>{
      entries.push(route.request().postDataJSON().unitId);
      const response=await route.fetch();
      const json=await response.json();
      assert.equal(json.data.stage,'S2');
      await route.fulfill({response,json:{...json,data:{...json.data,elapsedSeconds:1081,ended:false}}});
    });
    const note=page.locator('#study-phase-advice,.first-session-budget-reminder');
    await next.click({trial:true});
    const position=await next.boundingBox();
    assert(position,'阶段计时开始前，课件操作按钮应已显示');
    await page.evaluate(()=>ThreeArmStudyUI.updatePhaseClock('GH-02-K01'));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert(entries.includes('GH-02-K01'),'进入课件时仍记录阶段用时');
    assert.equal(await note.count(),0,'超过阶段建议用时后，课件内保持安静');
    const after=await next.boundingBox();
    assert(after && Object.keys(position).every(key=>Math.abs(position[key]-after[key])<1),
      '阶段计时更新不应移动底部操作按钮');
    await nativeLesson(page,'GH-02-K01','B',{openQuiz:false});
    assert.equal(await note.count(),0);
    await next.click();
    await page.waitForFunction(() => getUnit()?.id === 'GH-02-K01-formative');
    assert.equal(await page.locator('.question-card:visible').count(), 2);
    assert.equal(await note.count(),0);
    await page.locator('#lesson-list [data-unit="GH-02-K01"]').first().click();
    await page.waitForFunction(()=>getUnit()?.id==='GH-02-K01');
    await page.evaluate(()=>ThreeArmStudyUI.updatePhaseClock('GH-02-K01'));
    assert.equal(await note.count(),0,'返回课件时保持安静');
    console.log('PASS 数表课计时、核心互动、两道形成测和返回课件，全程无用时提示');
  } finally {
    await browser.close();
  }
}
withStudyServer('jump',main).catch(error => {console.error(error);process.exitCode=1;});
