'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {chromium}=require('playwright-core');

(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,channel:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?undefined:(process.env.PLAYWRIGHT_CHROMIUM_CHANNEL||'chrome')});
  try{
    const page=await browser.newPage({viewport:{width:960,height:700}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.setContent(`<style>body{margin:20px}button{height:42px}#learn-view{width:800px}.task-support-panel{height:160px}.learning-support-surface{height:160px}.core-task-section,.workspace-canvas-toolbar{display:block;min-height:42px}.workspace-chat-pane{display:block}</style>
    <div id="learn-view"><div class="player-top"></div><div class="workspace-canvas-toolbar"></div><div class="multi-scene-scene-panel"><div data-core-learning-task>
    <section class="core-task-section" data-core-step="prediction">Core prediction</section><section class="core-task-section" data-core-step="exploration"><button id="course-control">Continue this step</button></section>
    </div><iframe data-courseware-frame srcdoc="<button>Frame control</button>" style="height:60px"></iframe></div><div class="workspace-chat-pane"></div><div class="classroom-footer"><span id="notice-status"></span><button id="workspace-support-notice" hidden></button></div><div id="scroll-test" style="height:100px;width:200px;overflow:auto"><div style="height:500px"><div id="scroll-origin">Scroll origin</div></div></div></div>`);
    await page.evaluate(()=>{
      window.pressed=0;window.helpPressed=0;window.current={id:'GH-01-K01'};
      window.getUnit=()=>current;window.CoreLearningActivity={currentStep:()=> 'prediction'};
      window.SupportCycleUI={active:c=>Boolean(c&&c.status==='offered'),deferInquiry:()=>false,canOpenManual:()=>false,manualOpen:()=>false,sync(){}};
      window.KnowledgeAssistant={createSupportContent(){const n=document.createElement('div'),b=document.createElement('button');b.textContent='Help action';b.onclick=()=>helpPressed++;n.append(b);return n;},observeSupportOffer(){},unobserveSupportOffer(){},trackSupportSurface(){},designSpaceSnapshot(){return window.currentSnapshot;}};
      KnowledgeAssistant.createCompanionAvatar=()=>document.createElement('span');
      window.document.getElementById('course-control').onclick=()=>pressed++;
    });
    await page.addScriptTag({path:path.resolve(__dirname,'../app/main/task-support.js')});
    await page.addScriptTag({path:path.resolve(__dirname,'../app/main/proactive-surface.js')});
    const workspaceSource=fs.readFileSync(path.resolve(__dirname,'../app/main/learning-workspace.js'),'utf8');
    const start=workspaceSource.indexOf('  let pendingSnapshot = null;'),end=workspaceSource.indexOf("  supportNotice.addEventListener('click',async()=>",start);
    assert.ok(start>=0&&end>start,'workspace notice harness uses production functions');
    await page.addScriptTag({content:`(()=>{const global=window,shell=document.querySelector('#learn-view'),$=selector=>shell.querySelector(selector),manualHelp=document.createElement('button'),ongoingSupport=document.createElement('button'),assistantBadge=document.createElement('span'),supportNotice=document.querySelector('#workspace-support-notice'),noticeStatus=document.querySelector('#notice-status');let toolsCollapsed=false,tab='chat';window.workspaceCollapsed=false;window.layoutChanges=0;const compactWorkspace=()=>false,setMobilePane=()=>{},setToolsCollapsed=value=>{toolsCollapsed=value;window.workspaceCollapsed=value;window.layoutChanges++;},selectTab=value=>{tab=value;},updateToolsIndicator=()=>{};${workspaceSource.slice(start,end)}\nwindow.syncWorkspace=syncSupportNotice;})();`});
    const base={ownerKey:'synthetic',generation:1,unitId:'GH-01-K01',scopeKey:'GH-01-K01',sceneType:'game',learningSurface:'interactive',unitType:'knowledge',signedIn:true,active:true,locked:false,taskReady:true,researchControls:{enabled:true},view:{placement:'inline',format:'plain',modality:'tip'},taskMessages:[],assistantOpen:true};
    const offer={id:'offer-a',decisionId:'decision-a',authority:{level:'A1'}};
    const sync=next=>page.evaluate(next=>{window.currentSnapshot=next;window.ProactiveSurface.sync(next);window.syncWorkspace(next);},next);
    await sync(base);
    const button=page.locator('#course-control'),before=await button.boundingBox();
    await page.mouse.move(before.x+before.width/2,before.y+before.height/2);await page.mouse.down();
    await sync({...base,offer});
    const during=await button.boundingBox();
    assert.equal(during.y,before.y,'new task-adjacent help must not move a held course control');
    assert.equal(await page.locator('.task-support-panel').count(),0,'first insertion waits until gesture completes');
    assert.equal(await page.evaluate(()=>workspaceCollapsed),false,'inline help must not collapse open rail during original course gesture');
    assert.equal(await page.locator('#workspace-support-notice').isVisible(),false,'footer locator does not insert during held course gesture');
    await page.mouse.up();
    assert.equal(await page.evaluate(()=>pressed),1,'original course click is delivered');
    await page.locator('.task-support-panel').waitFor();
    await page.waitForFunction(()=>workspaceCollapsed);
    const helpButton=page.getByRole('button',{name:'Help action'}),helpBefore=await helpButton.boundingBox();
    await page.mouse.move(helpBefore.x+helpBefore.width/2,helpBefore.y+helpBefore.height/2);await page.mouse.down();
    await sync({...base,offer,taskError:'new update'});
    assert.deepEqual(await helpButton.boundingBox(),helpBefore,'held help control survives asynchronous redraw');
    await page.mouse.up();assert.equal(await page.evaluate(()=>helpPressed),1);
    await page.waitForTimeout(160);
    // Independent checking / ownership change must not wait on the old gesture.
    const nextHelp=await helpButton.boundingBox();await page.mouse.move(nextHelp.x+nextHelp.width/2,nextHelp.y+nextHelp.height/2);await page.mouse.down();
    await sync({...base,offer,locked:true});assert.equal(await page.locator('.task-support-panel').count(),0);
    assert.equal(await page.locator('#learn-view').getAttribute('data-assistant-locked'),'true','protected state applies immediately');
    assert.equal(await page.locator('#workspace-support-notice').isVisible(),false,'protected state immediately hides stale locator');
    await page.mouse.up();assert.equal(await page.evaluate(()=>helpPressed),1);
    await sync(base);
    const sidebar={...base,view:{...base.view,placement:'sidebar'}};
    await sync(sidebar);
    const courseBefore=await button.boundingBox();await page.mouse.move(courseBefore.x+courseBefore.width/2,courseBefore.y+courseBefore.height/2);await page.mouse.down();
    await sync({...sidebar,offer:{...offer,id:'offer-b',decisionId:'decision-b'}});
    assert.equal(await page.locator('.learning-support-surface').count(),0,'new sidebar support waits on the course gesture');
    assert.equal(await page.evaluate(()=>workspaceCollapsed),true,'sidebar auto-expand waits on original course gesture');
    await page.mouse.up();await page.locator('.learning-support-surface').waitFor();
    assert.equal(await page.evaluate(()=>pressed),2);
    await page.waitForFunction(()=>!workspaceCollapsed);
    await sync(base);
    const actualFrame=page.frames().find(f=>f!==page.mainFrame());
    await actualFrame.evaluate(()=>parent.postMessage({type:'cq:interaction-busy',busy:true},'*'));
    await page.waitForFunction(()=>TaskSupport.layoutInteractionHeld);
    await sync({...base,offer});assert.equal(await page.locator('.task-support-panel').count(),0);
    await actualFrame.evaluate(()=>parent.postMessage({type:'cq:interaction-busy',busy:false},'*'));
    await page.locator('.task-support-panel').waitFor();
    // A student may reject help and immediately press a native task control
    // while the asynchronous close response returns. Closing the panel must
    // follow exactly the same gesture guard as opening or replacing it.
    const frameControl=actualFrame.getByRole('button',{name:'Frame control'});
    await frameControl.evaluate(n=>{window.nativePresses=0;n.onclick=()=>nativePresses++;});
    const nativeBounds=await frameControl.boundingBox();
    await page.mouse.move(nativeBounds.x+nativeBounds.width/2,nativeBounds.y+nativeBounds.height/2);await page.mouse.down();
    await actualFrame.evaluate(()=>parent.postMessage({type:'cq:interaction-busy',busy:true},'*'));
    await page.waitForFunction(()=>TaskSupport.layoutInteractionHeld);
    await sync(base);
    assert.equal(await page.locator('.task-support-panel').count(),1,'closing inline help waits on the same native gesture');
    assert.deepEqual(await frameControl.boundingBox(),nativeBounds,'native button stays under pointer while help closes');
    await page.mouse.up();
    assert.equal(await actualFrame.evaluate(()=>nativePresses),1,'closing help cannot swallow next native click');
    await actualFrame.evaluate(()=>parent.postMessage({type:'cq:interaction-busy',busy:false},'*'));
    await page.locator('.task-support-panel').waitFor({state:'detached'});
    const scrollStayed=await page.evaluate(()=>{
      const host=document.querySelector('#scroll-test');host.scrollTop=20;
      const restore=TaskSupport.captureScroll(document.querySelector('#scroll-origin'));
      host.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:100}));host.scrollTop=120;
      restore();return host.scrollTop;
    });
    assert.equal(scrollStayed,120,'a late help redraw cannot overwrite a newer intentional scroll');
    assert.deepEqual(errors,[]);
    console.log('Help layout held pointer: first inline/sidebar insertion, active update, native courseware gesture, new-scroll preservation, old protected action and click delivery passed');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
