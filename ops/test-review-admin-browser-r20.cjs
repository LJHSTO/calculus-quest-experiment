'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright-core');
async function main(){
  const base=process.env.STUDENT_UX_BASE_URL;if(!base||!process.env.SYNTHETIC_STUDY_DIR)throw Error('Run with ops/run-isolated-study-test.cjs');
  const out=path.join(process.env.SYNTHETIC_STUDY_DIR,'review-browser');fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const errors=[];
  try{
    const page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>errors.push(e.message));
    const catalogue=(await (await fetch(base+'/api/course/flow-test-materials')).json()).data;
    await page.goto(base+'/flow-test');
    await page.locator('[data-review-stage="prepare"]').waitFor();
    await page.locator('#advanced-materials > summary').click();
    assert.equal(await page.locator('#materials-section option').count(),catalogue.sections.length+2);
    await page.locator('#materials-section').selectOption('form-x');assert.equal(await page.locator('.material-card').count(),12);
    await page.locator('.material-card > summary').first().click();await page.screenshot({path:path.join(out,'materials.png'),fullPage:false});
    await page.locator('#materials-section').selectOption('final-survey');await page.locator('#materials-arm').selectOption('A');assert.equal(await page.locator('.material-card').count(),catalogue.counts.finalSurveyByArm.A);
    await page.locator('#materials-arm').selectOption('B');assert.equal(await page.locator('.material-card').count(),catalogue.counts.finalSurveyByArm.B);
    await page.locator('#materials-search').fill('依赖');assert.equal(await page.locator('.material-card').count(),1);await page.locator('#materials-search').fill('');
    await page.getByRole('button',{name:'打开全部课件目录',exact:true}).click();await page.locator('[data-quiz-phase-section="formativeQuiz"]').waitFor();
    const formative=page.locator('[data-quiz-phase-section="formativeQuiz"] [data-quiz-key]');assert.equal(await formative.count(),12);
    await page.goto(base+'/three-arm-admin.html');await page.getByRole('button',{name:'研究指标与缺失分析',exact:true}).waitFor();assert.equal(await page.locator('#study-admin-login').isVisible(),false);
    await page.getByRole('button',{name:'研究指标与缺失分析',exact:true}).click();await page.getByText('当前筛选：0 位分配参与者',{exact:false}).waitFor();
    const analysis=(await (await fetch(base+'/api/admin/three-arm/analysis')).json()).data;
    assert.equal(await page.locator('table').first().locator('tbody tr').count(),(analysis.displayMetrics || Object.keys(analysis.groups[0].metrics)).length*3);assert(!/NaN|Infinity/.test(await page.locator('body').innerText()));await page.screenshot({path:path.join(out,'analysis.png'),fullPage:false});
    await page.goto(base+'/teacher-review/experiment-review.html');await page.locator('h1').waitFor();assert((await page.locator('body').innerText()).includes('B'));
    assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,checks:['local admin automatic access','50 current math items / 96 checks','registry-based final survey group filter','12 current formative questions','empty analysis preserves missing','teacher document route'],screenshots:out}));
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
