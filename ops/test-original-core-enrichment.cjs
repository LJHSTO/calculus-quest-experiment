'use strict';
// Real local browser: a learner who solves every required stage still receives
// a proactive opportunity and can open and solve a substantive extension.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require('playwright-core');
const base=process.env.ZHIDI_LOCAL_URL||'http://127.0.0.1:8787/calculus_quest/';
assert.match(base,/^http:\/\/(localhost|127\.0\.0\.1):\d+\//);
async function main(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'cq-original-enrichment-'));
  page.setDefaultTimeout(30000);page.on('pageerror',error=>errors.push(error.message));
  try{
    await page.goto(base+'?study=B');
    await page.getByLabel('体验环节').selectOption('GH-01-K01');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(()=>getUnit()?.id==='GH-01-K01');
    const next=page.locator('[data-learning-primary-action]:visible');
    await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    if(await page.evaluate(()=>LearningWorkspace.knowledgePrimaryAction().kind)==='lecture_next')await next.click();
    await page.waitForFunction(()=>LearningWorkspace.knowledgePrimaryAction()?.kind==='enter_interaction');await next.click();
    const iframe=page.locator('[data-original-core-task] iframe[data-core-scene]:visible');await iframe.waitFor();
    assert.match(await iframe.getAttribute('src'),/cqCoreScene=openmaic-core-v2/);
    const frame=await(await iframe.elementHandle()).contentFrame();
    await frame.waitForFunction(()=>Boolean(window.OpenMaicLearningEvidence));
    const start=frame.getByRole('button',{name:'开始挑战',exact:true});if(await start.isVisible())await start.click();
    const solve=async(x,a,b)=>{
      await frame.locator('#input-grid button').filter({hasText:new RegExp('^'+x+'$')}).click();
      await frame.locator('#out-a').fill(String(a));await frame.locator('#out-b').fill(String(b));
      await frame.locator('button[onclick="submitComparison()"]').click();
      const reason=x===2?'同一个新输入得到不同输出，所以两条规则不同。':'2(x − 1)(x − 2)';
      await frame.getByRole('button',{name:reason,exact:true}).click();
    };
    await solve(2,5,7);
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===2);
    assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false);
    const advance=frame.locator('.r7-continue:visible');if(await advance.count())await advance.click();
    await solve(0,-1,1);
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.completed===true);
    const coreResult=await page.evaluate(()=>{const r=CoreLearningActivity.originalResult(getUnit());return {correct:r.correct,stages:r.stageCount,required:r.requiredCount};});
    assert.deepEqual(coreResult,{correct:true,stages:4,required:4});
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.inquiry?.purpose==='enrichment_opportunity',null,{timeout:25000});
    const invite=page.locator('.support-inquiry:visible');await invite.waitFor();
    await invite.scrollIntoViewIfNeeded();
    assert.equal(await next.innerText(),'暂不挑战，进入检测');
    await page.screenshot({path:path.join(output,'success-invitation.png')});
    await invite.getByRole('button',{name:'想挑战一下',exact:true}).click();
    const challenge=page.locator('[data-core-advanced-challenge]:visible');await challenge.waitFor();
    assert.match(await challenge.innerText(), /g\(x\).*h\(x\)/s);
    const help=page.locator('.task-support-panel:visible');
    await help.waitFor({state:'hidden'});
    assert.equal(await page.locator('.knowledge-proactive-inline-offer:visible,.support-goal-message:visible').count(),0);
    assert.doesNotMatch(await challenge.innerText(),/新增积为|h\(0\)=1−6k|先观察新增项|看个例子/);
    await page.locator('#auth-menu-toggle').click();
    await page.getByRole('button',{name:'查看知点设置'}).click();
    const settings=page.locator('#learner-setup[open] .learner-settings-overview');
    await settings.waitFor();
    assert.equal(await settings.locator('[data-dimension]').count(),6);
    await page.getByRole('button',{name:'返回学习',exact:true}).click();
    await page.setViewportSize({width:1440,height:520});
    assert.equal(await challenge.locator('[name=r]').isEnabled(),true);
    await page.setViewportSize({width:1440,height:900});
    await challenge.locator('[name=r]').fill('-2');
    await challenge.locator('[name=s]').fill('3');
    await challenge.locator('[name=k]').selectOption('0');
    await challenge.locator('[name=value]').fill('1');
    await challenge.getByRole('button',{name:'核验我的挑战'}).click();
    await challenge.locator('[data-correct=false]').waitFor();
    await challenge.locator('[name=k]').selectOption('1');await challenge.locator('[name=value]').fill('-5');
    await challenge.getByRole('button',{name:'核验我的挑战'}).click();
    await challenge.locator('[data-correct=true]').waitFor();
    await challenge.evaluate(node=>node.scrollIntoView({block:'start',behavior:'instant'}));
    await page.screenshot({path:path.join(output,'advanced-challenge.png')});
    await challenge.getByRole('button',{name:'查看核心互动',exact:true}).click();
    await iframe.waitFor({state:'visible'});
    assert.equal(await page.evaluate(()=>CoreLearningActivity.originalResult(getUnit()).stageCount),4);
    await challenge.getByRole('button',{name:'收起核心互动',exact:true}).click();
    await iframe.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>state.analytics.interactionEvidence[getUnit().id].advancedChallenge.attempts.at(-1).correct),true);
    assert.deepEqual(errors,[]);console.log('PASS full successful core + actual proactive enrichment + advanced construction',output);
  }catch(error){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});console.log('QA screenshots:',output);throw error;}
  finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
