'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright-core');
module.exports=async function frontendClassroom({clients,base,dir}){
 const browser=await chromium.launch({channel:'chrome',headless:true}),pages=[],errors=[],metrics=[],networkFailures=[],pending=new Map();let peakOpen=0;
 try{
  for(let offset=0;offset<clients.length;offset+=5){
   const results=await Promise.allSettled(clients.slice(offset,offset+5).map(async c=>{
    // Keep the desktop layout while limiting raster memory for the 100
    // independent renderers running on a single test host.
    const page=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:0.75});pages.push(page);peakOpen=Math.max(peakOpen,pages.length);page.setDefaultTimeout(60000);page.on('pageerror',e=>errors.push({worker:c.worker,message:e.message}));
    await page.addInitScript(()=>{
      document.addEventListener('click',event=>{
        if(!event.target.closest?.('#lesson-rail-toggle'))return;
        const start=performance.now();
        const before=document.getElementById('lesson-rail-toggle').getAttribute('aria-expanded');
        window.railTiming={inputDelayMs:start-event.timeStamp};
        requestAnimationFrame(()=>{
          window.railTiming.nextFrameMs=performance.now()-start;
          window.railTiming.toggled=before!==document.getElementById('lesson-rail-toggle').getAttribute('aria-expanded');
        });
      },true);
    });
    page.on('response',r=>{if(r.status()===429||r.status()>=500)networkFailures.push({worker:c.worker,path:new URL(r.url()).pathname,status:r.status()});});
    page.on('request',r=>pending.set(r,{worker:c.worker,path:new URL(r.url()).pathname,startedAt:Date.now()}));page.on('requestfinished',r=>pending.delete(r));page.on('requestfailed',r=>{networkFailures.push({...pending.get(r),error:r.failure()?.errorText});pending.delete(r);});
    const started=performance.now();await page.goto(base+'/?study='+c.arm);await page.locator('#login-identifier').fill(c.nickname);await page.locator('#login-password').fill(c.password);await page.locator('#login-submit').click();await page.locator('#auth-gate').waitFor({state:'hidden'});await page.locator('[data-view=learn]').first().click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().signedIn&&Boolean(document.querySelector('.core-learning-workspace'))&&Boolean(window.ThreeArmStudyUI?.run?.id));metrics.push({worker:c.worker,loginAndLessonMs:performance.now()-started});
    const identity=await page.evaluate(()=>ThreeArmStudyUI.run.id);assert.equal(identity,c.runId);
    const lessonStarted=performance.now();
    const first='GH-01-K01';
    await page.waitForFunction(id=>getUnit()?.id===id||document.querySelector('#learning-action-dock [data-quiz-path-action="pilot-next"]'),first);
    if(await page.evaluate(()=>getUnit()?.id)!==first)await page.locator('#learning-action-dock [data-quiz-path-action="pilot-next"]').click();
    await page.waitForFunction(id=>getUnit()?.id===id&&document.querySelector('[data-openmaic-state=ready],[data-openmaic-state=fallback]'),first);
    const reloaded=await page.locator('[data-openmaic-state=fallback]').isVisible();
    if(reloaded){
      await page.getByRole('button',{name:'重新加载讲解页',exact:true}).click();
      await page.locator('[data-openmaic-state=ready]').first().waitFor();
    }
    const scene=c.worker%5===0?'game':'slide';
    if(scene==='game'){
      const primary=page.locator('#learning-action-dock [data-learning-primary-action]:visible');
      for(let i=0;i<5;i++){
        await page.waitForFunction(()=>['lecture_next','enter_interaction','attempt_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
        if(await page.evaluate(()=>LearningWorkspace.knowledgePrimaryAction().kind)==='attempt_interaction')break;
        await primary.click();
      }
      const iframe=page.locator('iframe[data-core-scene=true]:visible');
      const native=await (await iframe.elementHandle()).contentFrame();
      await native.waitForFunction(()=>window.OpenMaicLearningEvidence&&window.__calculusQuestContextBridge);
      const frame=page.frameLocator('iframe[data-core-scene=true]');
      await frame.locator('#input-grid button').filter({hasText:/^2$/}).click();
      await frame.locator('#out-a').fill('5');
      await frame.locator('#out-b').fill('5');
      await frame.locator('button[onclick="submitComparison()"]').click();
      await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.latestCorrect===false);
      await frame.locator('#out-b').fill('7');
      await frame.locator('button[onclick="submitComparison()"]').click();
      await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===1);
    }
    metrics.push({worker:c.worker,unitId:first,scene,reloaded,lessonLoaded:true,lessonLoadMs:performance.now()-lessonStarted});
   }));const failed=results.findIndex(r=>r.status==='rejected');
   if(failed>=0){
     await pages[offset+failed].screenshot({path:path.join(dir,'未完成会话.png')}).catch(()=>{});
     throw Error('worker '+clients[offset+failed].worker+' '+results[failed].reason.stack);
   }
   console.log('浏览器学习会话已打开 '+pages.length+'/'+clients.length);
  }
  const interactions=await Promise.allSettled(pages.map(async(page,i)=>{
    const started=performance.now();
    await page.locator('#lesson-rail-toggle').click();
    const clickMs=performance.now()-started;
    await page.waitForFunction(()=>window.railTiming?.toggled===true);
    assert(await page.evaluate(()=>analyticsFlushUntilSettled(60000)));
    return {worker:i,clickMs,interactionMs:performance.now()-started,...await page.evaluate(()=>({...window.railTiming,overflow:document.documentElement.scrollWidth>innerWidth+1}))};
  }));
  const failures=interactions.filter(r=>r.status==='rejected');assert.equal(failures.length,0,failures.map(r=>r.reason.message).join('\n'));assert.deepEqual(errors,[]);
  assert.deepEqual(networkFailures.filter(r=>r.status),[]);
  assert.equal(peakOpen,clients.length);assert.equal(interactions.filter(r=>r.value?.overflow).length,0);
  await pages[0].screenshot({path:path.join(dir,'同时在线-电脑端.png')});
  assert.equal(metrics.filter(r=>r.lessonLoaded).length,clients.length);
  assert.equal(metrics.filter(r=>r.lessonLoaded&&r.scene!=='slide').length,Math.ceil(clients.length/5));
  fs.writeFileSync(path.join(dir,'前端百会话.json'),JSON.stringify({passed:true,synthetic:true,peakOpen,errors,metrics,interactions:interactions.map(r=>r.value),scope:'单机 Chrome 隔离浏览器会话，分批登录第一课，每五人中一人完成核心互动的首错和纠正，随后同时收起路径并同步日志。'},null,2));
 }catch(e){await pages[0]?.screenshot({path:path.join(dir,'会话失败.png')}).catch(()=>{});fs.writeFileSync(path.join(dir,'前端百会话失败.json'),JSON.stringify({error:e.message,peakOpen,errors,metrics,networkFailures,pending:[...pending.values()].slice(-100)},null,2));throw e;}finally{await browser.close();}
};
