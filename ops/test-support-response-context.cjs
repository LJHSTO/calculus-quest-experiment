'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {chromium}=require('playwright-core');
const source=fs.readFileSync(path.resolve(__dirname,'../app/main/knowledge-assistant.js'),'utf8');
const start=source.indexOf('  function supportResponseStillCurrent('),end=source.indexOf('  function applyProactiveStudy(',start);
assert(start>=0&&end>start);
const isolated=vm.createContext({});vm.runInContext(source.slice(start,end),isolated);
const before={active:true,signedIn:true,locked:false,ownerKey:'synthetic',generation:1,learningGeneration:1,runId:'run',scopeKey:'GH-01-K01',unitId:'GH-01-K01',sceneType:'game',supportCycle:{id:'old'}};
assert.equal(isolated.supportResponseStillCurrent(before,{...before},'old'),true);
for(const field of ['ownerKey','generation','learningGeneration','runId','scopeKey','unitId','sceneType','stageId','lecturePage'])assert.equal(isolated.supportResponseStillCurrent(before,{...before,[field]:'changed'},'old'),false,field);
assert.equal(isolated.supportResponseStillCurrent(before,{...before,supportCycle:{id:'new'}},'old'),false);
assert.equal(isolated.supportResponseStillCurrent(before,{...before,supportCycle:{id:'server-result'}},'server-result'),true);
assert.equal(isolated.supportResponseStillCurrent(before,{...before,locked:true},'old'),false);

(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844}});await page.setContent('<main id="support"></main>');
    await page.addScriptTag({path:path.resolve(__dirname,'../app/main/support-cycle.js')});
    await page.evaluate(()=>{
      window.pending=[];window.fixture=null;
      window.KnowledgeAssistant={refreshSupportSurface(){const host=document.querySelector('#support');const body=SupportCycleUI.render(fixture),footer=document.createElement('footer');host.replaceChildren(body,footer);SupportCycleUI.cycleFooter(fixture,fixture.supportCycle,null,body,footer);},supportCycleRequest(command){return new Promise((resolve,reject)=>pending.push({command,resolve,reject}));}};
      window.draw=next=>{fixture=next;KnowledgeAssistant.refreshSupportSurface();};
    });
    const snapshot=(scene,id)=>({...before,sceneType:scene,taskReady:true,unitType:'knowledge',researchControls:{enabled:true},view:{format:'plain'},supportCycle:{id,scope:before.scopeKey,sceneType:scene,status:'offered',rounds:1,profile:{supportFollowups:1},plan:{primaryGoal:'cognitive'},content:{message:'核对当前结果。',nextStep:'比较两个输出。'}}});
    await page.evaluate(value=>draw(value),snapshot('game','old'));
    await page.getByRole('button',{name:'再拆细一点',exact:true}).click();
    assert.equal(await page.evaluate(()=>SupportCycleUI.busy),true);
    await page.evaluate(value=>draw(value),snapshot('simulation','new'));
    assert.equal(await page.evaluate(()=>SupportCycleUI.busy),false,'another scene must not inherit a loading lock');
    await page.getByRole('button',{name:'用一道题独立检验',exact:true}).click();
    assert.equal(await page.evaluate(()=>SupportCycleUI.busy),true);
    await page.evaluate(()=>pending[0].reject(Error('旧操作不可用了')));
    await page.waitForTimeout(80);assert.equal(await page.evaluate(()=>SupportCycleUI.busy),true,'old response must not clear a newer loading state');
    assert.equal(await page.getByText('旧操作不可用了').count(),0);
    await page.evaluate(()=>pending[1].resolve({}));await page.waitForFunction(()=>!SupportCycleUI.busy);
    await page.getByRole('button',{name:'再拆细一点',exact:true}).click();
    await page.evaluate(value=>draw(value),snapshot('simulation','newer'));
    assert.equal(await page.evaluate(()=>SupportCycleUI.busy),false,'replacement cycle cannot inherit old busy state');
    await page.evaluate(()=>pending[2].resolve({stale:true}));
    assert.equal(await page.locator('[data-support-cycle-id="newer"]').count(),1);
    console.log('PASS late support response isolation: session, generation, lesson, scene, replaced cycle and new busy state');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
