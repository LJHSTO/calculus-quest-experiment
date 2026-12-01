'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright-core');

async function main(){
  const base=process.env.ZHIDI_LOCAL_URL||'http://127.0.0.1:8787/calculus_quest/';
  assert.match(base,/^http:\/\/(127\.0\.0\.1|localhost):\d+\//,'Use the local rehearsal service');
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(25000);
  if(process.env.ZHIDI_TEST_SOURCE==='true'){
    const root=path.resolve(__dirname,'..'),html=fs.readFileSync(path.join(root,'index.html'),'utf8');
    const files=[...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m=>m[1].split('?')[0]).filter(file=>file!=='app/main/error-monitoring.js');
    await page.route('**/assets/learning-runtime.js*',route=>route.fulfill({contentType:'text/javascript',body:files.map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n;\n')}));
    const styles=[...html.matchAll(/<link rel="stylesheet" href="([^"]+)" \/>/g)].map(m=>m[1].split('?')[0]);
    const css=await require('esbuild').build({absWorkingDir:root,stdin:{contents:styles.map(file=>'@import "./'+file+'";').join('\n'),loader:'css',resolveDir:root},bundle:true,write:false,outfile:path.join(root,'assets/learning-runtime.css'),plugins:[{name:'local-css-media',setup(build){build.onResolve({filter:/.*/},args=>{if(args.kind!=='url-token'||/^(data:|https?:|#)/.test(args.path))return;const clean=args.path.split(/[?#]/)[0],asset=path.resolve(args.resolveDir,clean);return {path:'../'+path.relative(root,asset).replaceAll(path.sep,'/')+args.path.slice(clean.length),external:true};});}}]});
    await page.route('**/assets/learning-runtime.css*',route=>route.fulfill({contentType:'text/css',body:css.outputFiles[0].text}));
  }
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const launcher=page.locator('#zhidi-floating-companion');
  const output=process.env.ZHIDI_QA_OUTPUT;
  if(output)fs.mkdirSync(output,{recursive:true});
  const capture=async name=>{if(output)await page.screenshot({path:path.join(output,name)});};
  // Move the pointer to a parent-document element (not a sandboxed courseware
  // iframe, where headless Chrome can keep the parent's stale :hover state).
  const away=async()=>{
    const p=await page.evaluate(()=>{const n=document.querySelector('#lesson-title')||document.querySelector('.app-header');const r=n.getBoundingClientRect();return {x:Math.round(r.left+Math.min(40,r.width/2)),y:Math.round(r.top+r.height/2)};});
    await page.mouse.move(p.x,p.y,{steps:4});
  };
  const goto=async destination=>{
    await page.getByLabel('体验环节').selectOption(destination);
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(unitId=>getUnit()?.id===unitId,destination);
    await page.waitForFunction(()=>document.body.dataset.zhidiMode==='floating');
  };
  const placementTrace=[];
  const sameRect=(before,after,label,axes=['x','y','width','height'])=>{
    assert(before&&after,`${label}: both rectangles must exist`);
    placementTrace.push({label,before,after,axes});
    assert(axes.every(axis=>Math.abs(before[axis]-after[axis])<=2),`${label}: ${JSON.stringify({before,after,axes})}`);
  };
  const heldRect=async()=>{
    await page.waitForTimeout(60);
    assert.equal(await page.locator('body.zhidi-drag-in-progress').count(),1,'Drag is actually active before release');
    return launcher.boundingBox();
  };
  const settledRect=async()=>{await page.waitForTimeout(280);return launcher.boundingBox();};
  const dragCenterTo=async(x,y)=>{
    const initial=await launcher.boundingBox();
    await page.mouse.move(initial.x+initial.width/2,initial.y+initial.height/2);
    await page.mouse.down();await page.mouse.move(x,y,{steps:12});
    const before=await heldRect();
    await page.mouse.up();
    const after=await launcher.boundingBox();
    sameRect(before,after,'Free placement stays on the release point (immediate)');
    sameRect(before,await settledRect(),'Free placement stays on the release point (after layout settles)');
    assert(Math.abs(after.x+after.width/2-x)<=2&&Math.abs(after.y+after.height/2-y)<=2,'Manual drop must follow the mouse: '+JSON.stringify({x,y,after}));
    return after;
  };
  const accessible=async({manual=false}={})=>{
    await launcher.waitFor({state:'visible'});
    await page.waitForTimeout(160); // Layout/scroll collision solving is frame-batched.
    assert.equal(await page.locator('#workspace-tools-toggle:visible,[data-knowledge-open]:visible,.zhidi-pinned-companion:visible').count(),0,'No duplicate launcher');
    const result=await launcher.evaluate(node=>{
      const r=node.getBoundingClientRect(),shell=document.querySelector('.core-learning-workspace'),s=shell.getBoundingClientRect(),header=document.querySelector('.app-header').getBoundingClientRect();
      const fullscreen=Boolean(document.fullscreenElement||shell.classList.contains('is-local-fullscreen-target'));
      const target=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      const covered=[];
      const prev=node.style.pointerEvents;node.style.pointerEvents='none';
      for(const x of [r.left+5,r.left+r.width/2,r.right-5])for(const y of [r.top+5,r.top+r.height/2,r.bottom-5]){
        const hit=document.elementFromPoint(x,y);
        if(hit?.closest('button,input,select,textarea,a[href],summary,[role=button],[role=tab],canvas,.assessment-figure,.core-task-graphic,.task-response-form'))covered.push(hit.closest('button,input,select,textarea,a[href],summary,[role=button],[role=tab],canvas,.assessment-figure,.core-task-graphic,.task-response-form')?.outerHTML.slice(0,100));
      }
      node.style.pointerEvents=prev;
      const openPanel=document.querySelector('.knowledge-assistant-panel[aria-hidden=false]'),panelRect=openPanel?.getBoundingClientRect();
      const coversChat=Boolean(panelRect?.width&&panelRect?.height&&r.left<panelRect.right&&r.right>panelRect.left&&r.top<panelRect.bottom&&r.bottom>panelRect.top);
      const note=document.querySelector('.workspace-reading-note');
      let coversReadingNote=false;
      if(note?.getClientRects().length){const range=document.createRange();range.selectNodeContents(note);coversReadingNote=Array.from(range.getClientRects()).some(t=>r.left<t.right&&r.right>t.left&&r.top<t.bottom&&r.bottom>t.top);}
      return {within:r.left>=0&&r.right<=innerWidth+1&&r.top>=(fullscreen?0:header.top)&&r.bottom<=innerHeight,
        noGutter:s.width>=document.documentElement.clientWidth-2,clickable:target===node||node.contains(target),
        painted:getComputedStyle(document.querySelector('#learn-view')).backgroundColor!=='rgba(0, 0, 0, 0)',
        avatar:Boolean(node.querySelector('.pet-visor')&&node.querySelector('.pet-integral')),
        transparent:getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)',manual:node.dataset.manualPlacement==='true',covered,coversChat,coversReadingNote,
        x:r.left,y:r.top,w:r.width,h:r.height};
    });
    assert(result.within&&result.noGutter&&result.clickable&&result.painted&&result.transparent&&result.avatar,JSON.stringify(result));
    assert.equal(result.manual,manual,'Expected '+(manual?'intentional manual placement':'automatic collision-aware placement'));
    // An intentional placement is an explicit learner choice. The default
    // automatic position must still respect every protected surface.
    if(!manual)assert(!result.covered.length&&!result.coversChat&&!result.coversReadingNote,JSON.stringify(result));
    return result;
  };
  const manualAccessible=()=>accessible({manual:true});
  try{
    await page.goto(base+'?study=B');
    await goto('V14-C1-pre');
    await launcher.waitFor({state:'hidden'});
    assert.equal(await page.locator('#workspace-tools-toggle:visible').count(),0);
    await goto('GH-01-K01');
    await accessible();
    await capture('zhidi-pet-default-desktop.png');
    const initial=await page.locator('#knowledge-assistant-root').evaluate(node=>node.classList.contains('is-open'));
    await dragCenterTo(840,550);
    assert.equal(await page.locator('body.zhidi-drag-in-progress').count(),0,'Drag shield restores courseware interaction');
    const state=await manualAccessible();
    assert(state.x>130&&state.x<1120,'The pet can remain at an interior position: '+JSON.stringify({state,stored:await page.evaluate(()=>localStorage.getItem('calculus-quest-zhidi-pet-v2'))}));
    assert.equal(await page.locator('#knowledge-assistant-root').evaluate(node=>node.classList.contains('is-open')),initial,'Dragging must not open or close the conversation');
    const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('calculus-quest-zhidi-pet-v2')));
    assert(saved.x>.3&&saved.x<.8&&saved.y>0&&saved.y<1);
    // Intentionally place the companion over a real courseware control.
    // This exercises the collision that previously caused a huge drop-time
    // jump; only the user should decide to move it away now.
    const obstruction=page.locator('[data-classroom-action=focus-canvas]:visible');
    await obstruction.waitFor({state:'visible'});
    const obstructionBox=await obstruction.boundingBox();
    assert(await obstruction.isEnabled(),'Actual focus-canvas control is enabled');
    const obstructionX=obstructionBox.x+obstructionBox.width/2,obstructionY=obstructionBox.y+obstructionBox.height/2;
    const blocked=await dragCenterTo(obstructionX,obstructionY);
    assert((await manualAccessible()).covered.some(html=>html.includes('data-classroom-action')||html.includes('classroom-icon-button')),'Manual drop really reaches and overlaps the courseware control');
    assert(await launcher.evaluate((node,{x,y})=>node.contains(document.elementFromPoint(x,y)),{x:obstructionX,y:obstructionY}),'Companion stays in front at the chosen coordinate');
    // Dispatch the same layout notification used by the production reflow
    // path, and exercise an actual scrollable courseware or lesson-rail area.
    await page.evaluate(()=>window.dispatchEvent(new Event('cq:learning-layout-change')));
    sameRect(blocked,await settledRect(),'Manual position survives layout event even over a control');
    const scroll=await page.evaluate(()=>{
      const candidates=[document.querySelector('#lesson-rail'),document.querySelector('#lesson-player'),...document.querySelectorAll('#learn-view .core-learning-workspace *')];
      const node=candidates.find(el=>el&&el.getClientRects().length&&el.scrollHeight>el.clientHeight+30&&/auto|scroll/.test(getComputedStyle(el).overflowY));
      if(!node)return null;
      const from=node.scrollTop;node.scrollTop=from>20?0:Math.min(100,node.scrollHeight-node.clientHeight);
      return {from,to:node.scrollTop,tag:node.id||node.tagName};
    });
    assert(scroll&&Math.abs(scroll.to-scroll.from)>10,'Exercise actual courseware/lesson rail scrolling: '+JSON.stringify(scroll));
    sameRect(blocked,await settledRect(),'Manual position survives actual scroll');
    await page.reload();await goto('GH-01-K01');
    sameRect(blocked,await settledRect(),'Manual position and size survive reload in unchanged viewport');
    await manualAccessible();
    await dragCenterTo(840,550);
    const clearRect=await settledRect();
    assert(await obstruction.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));}),'Moving the companion away restores the actual control hit target');
    const wasFocused=await obstruction.getAttribute('aria-pressed');
    await obstruction.click();
    await page.waitForFunction(value=>document.querySelector('[data-classroom-action=focus-canvas]').getAttribute('aria-pressed')!==value,wasFocused);
    sameRect(clearRect,await settledRect(),'Manual position remains stable during real focus-canvas reflow');
    await obstruction.click();
    await page.waitForFunction(value=>document.querySelector('[data-classroom-action=focus-canvas]').getAttribute('aria-pressed')===value,wasFocused);
    await launcher.focus();await page.keyboard.press('ArrowLeft');
    await manualAccessible();
    const keyboardSaved=await page.evaluate(()=>JSON.parse(localStorage.getItem('calculus-quest-zhidi-pet-v2')));
    assert(keyboardSaved.x<saved.x);
    await page.waitForTimeout(420);
    // Native click and keyboard activation both use the same single launcher.
    await launcher.click();
    await page.waitForFunction(value=>document.querySelector('#knowledge-assistant-root').classList.contains('is-open')!==Boolean(value),initial);
    await manualAccessible();await capture('zhidi-pet-chat-desktop.png');
    await launcher.focus();await page.keyboard.press('Enter');
    await page.waitForFunction(value=>document.querySelector('#knowledge-assistant-root').classList.contains('is-open')===Boolean(value),initial);
    await capture('zhidi-pet-desktop.png');
    const fullButton=page.locator('[data-classroom-action=fullscreen]:visible');
    if(await fullButton.count()){
      await fullButton.click();
      await page.waitForFunction(()=>document.querySelector('.core-learning-workspace').contains(document.querySelector('#zhidi-floating-companion')));
      await manualAccessible();await capture('zhidi-pet-fullscreen.png');
      await page.keyboard.press('Escape');
      await page.waitForFunction(()=>document.querySelector('#zhidi-floating-companion').parentNode===document.body);
      await manualAccessible();
      // Also exercise browser-denied native fullscreen, where the app opens
      // its own fixed full-window shell that has a higher stacking context.
      await page.evaluate(()=>{
        const shell=document.querySelector('.core-learning-workspace');
        shell.requestFullscreen=async()=>{throw new Error('Simulated browser fullscreen denial');};
      });
      await fullButton.click();
      await page.waitForFunction(()=>document.querySelector('.core-learning-workspace.is-local-fullscreen-target')?.contains(document.querySelector('#zhidi-floating-companion')));
      await manualAccessible();await capture('zhidi-pet-local-fullscreen.png');
      await page.keyboard.press('Escape');
      await page.waitForFunction(()=>document.querySelector('#zhidi-floating-companion').parentNode===document.body);
      await page.evaluate(()=>delete document.querySelector('.core-learning-workspace').requestFullscreen);
      await manualAccessible();
    }
    // Responsive resize and reload must keep the manual placement reachable.
    await page.setViewportSize({width:390,height:850});
    await manualAccessible();
    await capture('zhidi-pet-mobile.png');
    await launcher.click();
    await page.waitForFunction(()=>document.querySelector('.core-learning-workspace').dataset.workspacePane==='assistant');
    await launcher.waitFor({state:'hidden'});await capture('zhidi-pet-chat-mobile.png');
    await page.locator('[data-knowledge-close]:visible').click();
    await page.waitForFunction(()=>document.querySelector('.core-learning-workspace').dataset.workspacePane==='course');
    await manualAccessible();
    // Real touch dispatch exercises pointer capture/default scroll handling.
    const cdp=await page.context().newCDPSession(page);
    const touchBox=await launcher.boundingBox();
    const touchX=Math.round(touchBox.x+touchBox.width/2),touchY=Math.round(touchBox.y+touchBox.height/2);
    const touchEnd=touchX<195?310:80;
    const initialTouchOpen=await page.locator('#knowledge-assistant-root').evaluate(node=>node.classList.contains('is-open'));
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:touchX,y:touchY}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:touchEnd,y:touchY+30}]});
    const touchHeld=await heldRect();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    assert.equal(await page.locator('body.zhidi-drag-in-progress').count(),0,'Touch drag shield restores courseware interaction');
    sameRect(touchHeld,await settledRect(),'Touch drop stays on release point');
    await manualAccessible();
    assert.equal(await page.locator('#knowledge-assistant-root').evaluate(node=>node.classList.contains('is-open')),initialTouchOpen,'Touch-drag must not activate chat');
    const touchSaved=await page.evaluate(()=>JSON.parse(localStorage.getItem('calculus-quest-zhidi-pet-v2')));
    assert(Math.abs(touchSaved.x-keyboardSaved.x)>.1,'Touch drag stores a new horizontal position');
    await cdp.detach();
    await page.setViewportSize({width:820,height:600});
    await manualAccessible();
    await page.reload();
    await goto('GH-01-K01');
    await manualAccessible();
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('calculus-quest-zhidi-pet-v2'))),touchSaved);
    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(()=>document.body.removeAttribute('data-zhidi-touch'));
    await manualAccessible();

    // 1. Operation guide includes edge-docking hint without extra steps.
    await page.evaluate(()=>{OperationGuide.open({previewStudyTour:true});});
    const guideDialog=page.locator('dialog#workspace-operation-tour:visible');
    await guideDialog.waitFor();
    await guideDialog.locator('[data-guide-next]').click();
    assert.match(await guideDialog.textContent(),/将知点拖到屏幕边缘可以收起，点击即可使用/);
    await guideDialog.locator('[data-guide-pause]').click();
    await page.waitForFunction(()=>!document.body.classList.contains('operation-guide-active'));

    // 2. Pure vertical drag near right border must NOT trigger edge docking.
    const freeRightRect=await launcher.boundingBox();
    await page.mouse.move(freeRightRect.x+freeRightRect.width/2,freeRightRect.y+freeRightRect.height/2);
    await page.mouse.down();await page.mouse.move(1365,360,{steps:10});await page.mouse.up();
    await page.waitForTimeout(160);
    assert.equal(await launcher.getAttribute('data-docked-edge'),null);
    const nearRightBox=await launcher.boundingBox();
    await page.mouse.move(nearRightBox.x+nearRightBox.width/2,nearRightBox.y+nearRightBox.height/2);
    await page.mouse.down();await page.mouse.move(nearRightBox.x+nearRightBox.width/2,nearRightBox.y+nearRightBox.height/2+110,{steps:10});await page.mouse.up();
    await away();
    await page.waitForTimeout(180);
    assert.equal(await launcher.getAttribute('data-docked-edge'),null,'Vertical-only drag near border stays undocked');
    await manualAccessible();

    // 3. Dragging into right 10px edge zone snaps semi-hidden with zero horizontal scrollbars.
    const beforeDockBox=await launcher.boundingBox();
    await page.mouse.move(beforeDockBox.x+beforeDockBox.width/2,beforeDockBox.y+beforeDockBox.height/2);
    await page.mouse.down();await page.mouse.move(1436,420,{steps:12});
    const rightHeld=await heldRect();await page.mouse.up();
    sameRect(rightHeld,await launcher.boundingBox(),'Right dock preview equals drop position');
    await away();
    await launcher.evaluate(el=>el.blur());
    await page.waitForTimeout(260);
    sameRect(rightHeld,await launcher.boundingBox(),'Right dock preserves release height/size', ['y','width','height']);
    const dockedRight=await launcher.evaluate(node=>{
      const r=node.getBoundingClientRect();
      const midY=Math.round(r.top+r.height/2),hitX=innerWidth-18;
      const hit=document.elementFromPoint(hitX,midY);
      return {
        edge:node.dataset.dockedEdge||null,left:r.left,right:r.right,top:r.top,height:r.height,
        visiblePeek:innerWidth-r.left,scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,
        clickablePeek:hit===node||node.contains(hit),midY
      };
    });
    assert.equal(dockedRight.edge,'right');
    assert(dockedRight.right>1470,'Expected right half hidden: '+JSON.stringify(dockedRight));
    assert(dockedRight.visiblePeek>=28&&dockedRight.visiblePeek<=44,'Expected ~36px desktop peek: '+JSON.stringify(dockedRight));
    assert(dockedRight.scrollWidth<=dockedRight.clientWidth,'Edge dock must not add horizontal scrollbars');
    assert(dockedRight.clickablePeek,'Visible peek strip must stay clickable');
    await capture('zhidi-pet-docked-right-idle.png');

    // Hover slides full companion out and checks full icon footprint against controls.
    await page.mouse.move(1422,dockedRight.midY);
    await page.waitForTimeout(280);
    const hoverBox=await manualAccessible();
    assert(hoverBox.x+hoverBox.w<=1442,'Hovering docked pet reveals full icon within viewport: '+JSON.stringify(hoverBox));
    await capture('zhidi-pet-docked-right-hover.png');
    await launcher.focus();await page.keyboard.press('ArrowRight');
    assert.equal(await launcher.getAttribute('data-docked-edge'),'right','Same-side arrow retains right dock');
    await launcher.evaluate(n=>n.blur());

    // Moving away re-tucks; clicking visible tucked handle toggles chat immediately.
    await away();await page.waitForTimeout(420);
    const retuck=await launcher.evaluate(n=>({right:n.getBoundingClientRect().right,w:innerWidth,edge:n.dataset.dockedEdge,revealed:n.dataset.dockRevealed,state:n.dataset.companionState,hover:n.matches(':hover'),focus:n.matches(':focus-visible'),active:document.activeElement===n,transform:getComputedStyle(n).transform}));
    assert(retuck.right>retuck.w+20,'Re-tuck after hover: '+JSON.stringify(retuck));
    await page.mouse.click(1422,dockedRight.midY);
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().assistantOpen===true);

    // 4. Single-click non-drag toggle restores floating and re-docks without dragging.
    const dockToggle=page.locator('[data-knowledge-dock-toggle]:visible');
    await dockToggle.waitFor();
    assert.equal(await dockToggle.getAttribute('aria-pressed'),'true');
    await dockToggle.click();
    await page.waitForTimeout(200);
    assert.equal(await launcher.getAttribute('data-docked-edge'),null);
    await manualAccessible();
    assert.equal(await dockToggle.getAttribute('aria-pressed'),'false');
    await dockToggle.click();
    await away();
    await page.waitForTimeout(260);
    assert.equal(await launcher.getAttribute('data-docked-edge'),'right');
    assert.equal(await page.locator('#knowledge-assistant-root.is-open').count(),0);

    // 5. Proactive offer & active help auto-reveal full icon with zero fake move logs, then re-tuck on idle.
    const nextAction=page.locator('#learning-action-dock [data-learning-primary-action]:visible');
    await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    for(let i=0;i<5&&(await nextAction.innerText())==='继续本节讲解';i++){
      await nextAction.click();
      await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    }
    assert.equal(await nextAction.innerText(),'开始核心互动');
    await nextAction.click();
    await away();await page.waitForTimeout(260);
    const pinnedBeforeOffer=await launcher.boundingBox();
    await page.evaluate(()=>{
      window.__movedEventsDuringReveal=0;
      const orig=window.analyticsTrack;
      window.__origAnalyticsTrack=orig;
      window.analyticsTrack=(type,...rest)=>{if(type==='knowledge_launcher_moved')window.__movedEventsDuringReveal++;return orig.call(window,type,...rest);};
    });
    // The current route uses the native OpenMAIC iframe task (same flow as
    // ops/test-original-scene-help.cjs) to earn a real proactive invitation.
    const host=page.locator('iframe[data-core-scene]:visible');
    await host.waitFor();
    const frame=page.frameLocator('iframe[data-core-scene]');
    const start=frame.locator('#start-screen .btn-main');
    if(await start.isVisible())await start.click();
    await frame.locator('#input-grid button').first().click();
    await frame.locator('#out-a').fill('0');await frame.locator('#out-b').fill('0');
    await frame.getByRole('button',{name:'比较并提交',exact:true}).click();
    // A single arithmetic error is not sufficient evidence of difficulty.
    await frame.locator('#out-a').fill('1');await frame.locator('#out-b').fill('0');
    await frame.getByRole('button',{name:'比较并提交',exact:true}).click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status==='awaiting_confirmation',null,{timeout:35000});
    const invitation=page.locator('.support-inquiry:visible').first();
    await invitation.waitFor({timeout:30000});
    await away();
    await page.waitForTimeout(320);
    const offerReveal=await launcher.evaluate(node=>{
      const r=node.getBoundingClientRect();
      return {
        edge:node.dataset.dockedEdge||null,suspended:node.dataset.dockSuspended||null,
        preferred:JSON.parse(localStorage.getItem('calculus-quest-zhidi-pet-v2')||'null')?.dock||null,
        state:node.dataset.companionState,revealed:node.dataset.dockRevealed,
        label:node.querySelector('.zhidi-floating-label')?.textContent,right:r.right,
        chatOpen:document.querySelector('#knowledge-assistant-root')?.classList.contains('is-open'),
        activeFocused:document.activeElement===node,moves:window.__movedEventsDuringReveal
      };
    });
    await capture('zhidi-pet-proactive-offer.png');
    assert.equal(offerReveal.preferred,'right','Automatic reveal preserves the student’s stored dock: '+JSON.stringify(offerReveal));
    assert.equal(offerReveal.edge,'right','Manual dock keeps the selected edge during an offer: '+JSON.stringify(offerReveal));
    assert.equal(offerReveal.suspended,null,'A manual dock must not temporarily relocate');
    assert.equal(offerReveal.state,'offer');
    assert.equal(offerReveal.revealed,'true');
    assert.equal(offerReveal.label,'新建议');
    assert(offerReveal.right<=1442,'Proactive offer auto-slides docked companion out: '+JSON.stringify(offerReveal));
    assert(!offerReveal.chatOpen&&!offerReveal.activeFocused,'Auto reveal must not open chat or steal focus');
    assert.equal(offerReveal.moves,0,'Auto reveal must not emit fake knowledge_launcher_moved events');
    await manualAccessible();
    sameRect(pinnedBeforeOffer,await launcher.boundingBox(),'Offer may expand horizontally but may not change manual dock height/size',['y','width','height']);
    // Accepting offer stays revealed in active help, then closing help re-tucks to edge.
    await invitation.getByRole('button',{name:'请知点讲一下',exact:true}).click();
    await page.waitForFunction(()=>['offered','engaged'].includes(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status),null,{timeout:65000});
    await away();
    await page.waitForTimeout(320);
    assert.equal(await launcher.getAttribute('data-companion-state'),'active');
    assert.equal(await launcher.getAttribute('data-dock-revealed'),'true');
    assert(await launcher.evaluate(n=>n.getBoundingClientRect().right<=1442));
    sameRect(pinnedBeforeOffer,await launcher.boundingBox(),'Accepted help may not relocate manually docked companion',['y','width','height']);
    const endHelp=page.getByRole('button',{name:'结束这轮帮助',exact:true}).first();
    if(!await endHelp.isVisible())await launcher.click();
    await endHelp.click();
    await page.waitForFunction(()=>!SupportCycleUI.active(KnowledgeAssistant.designSpaceSnapshot().supportCycle));
    await away();await launcher.evaluate(el=>el.blur());
    await page.waitForTimeout(360);
    assert.equal(await launcher.getAttribute('data-dock-revealed'),'false');
    const afterHelp=await launcher.evaluate(n=>({edge:n.dataset.dockedEdge||null,suspended:n.dataset.dockSuspended||null,
      right:n.getBoundingClientRect().right,preferred:JSON.parse(localStorage.getItem('calculus-quest-zhidi-pet-v2')||'null')?.dock||null}));
    assert.equal(afterHelp.preferred,'right','Closing help preserves the selected edge');
    assert.equal(afterHelp.suspended,null);
    assert(afterHelp.edge==='right'&&afterHelp.right>1440,'Closing help returns to manually chosen dock: '+JSON.stringify(afterHelp));
    sameRect(pinnedBeforeOffer,await launcher.boundingBox(),'Closing help restores the same idle dock');
    assert.equal(await page.evaluate(()=>window.__movedEventsDuringReveal),0);
    await page.evaluate(()=>{if(window.__origAnalyticsTrack)window.analyticsTrack=window.__origAnalyticsTrack;});

    // The user-selected dock persists even when switching to a different
    // courseware surface, without an automatic obstacle-based relocation.
    await page.locator('[data-workspace-canvas=slide]').click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().sceneType==='slide');
    const prevSlide=page.getByRole('button',{name:'上一讲解页',exact:true});
    await prevSlide.waitFor({state:'visible'});
    if(await prevSlide.isEnabled())await prevSlide.click();
    await away();await launcher.evaluate(n=>n.blur());await page.waitForTimeout(320);
    await capture('zhidi-pet-return-to-slide.png');
    const restoredDock=await launcher.evaluate(n=>({edge:n.dataset.dockedEdge||null,suspended:n.dataset.dockSuspended||null,peekOnly:n.dataset.dockPeekOnly||null,
      x:n.getBoundingClientRect().left,right:n.getBoundingClientRect().right,top:n.getBoundingClientRect().top,
      preferred:JSON.parse(localStorage.getItem('calculus-quest-zhidi-pet-v2')||'null')?.dock||null,state:n.dataset.companionState}));
    assert.equal(restoredDock.edge,'right','Return to slide: '+JSON.stringify(restoredDock));
    sameRect(pinnedBeforeOffer,await launcher.boundingBox(),'Changing courseware does not relocate manual dock');
    assert(await launcher.evaluate(n=>n.getBoundingClientRect().right>1440),'Returning to safe slide restores tucked dock');

    // 6. Vertical drag along docked edge preserves dock, reload recovers, inward drag & left dock & ArrowRight undock.
    const dockedBeforeSlide=JSON.parse(await page.evaluate(()=>localStorage.getItem('calculus-quest-zhidi-pet-v2')));
    const slideStartY=await launcher.evaluate(n=>Math.round(n.getBoundingClientRect().top+n.getBoundingClientRect().height/2));
    await page.mouse.move(1422,slideStartY);await page.mouse.down();
    await page.mouse.move(1432,Math.max(120,slideStartY-130),{steps:10});
    const rightSlideHeld=await heldRect();await page.mouse.up();
    sameRect(rightSlideHeld,await launcher.boundingBox(),'Right dock vertical drag matches preview');
    await away();await page.waitForTimeout(220);
    const rightSlideSavedRect=await launcher.boundingBox();
    sameRect(rightSlideHeld,rightSlideSavedRect,'Right dock y stays at manual release height',['y','width','height']);
    const dockedAfterSlide=JSON.parse(await page.evaluate(()=>localStorage.getItem('calculus-quest-zhidi-pet-v2')));
    assert.equal(dockedAfterSlide.dock,'right');
    assert(Math.abs(dockedAfterSlide.y-dockedBeforeSlide.y)>.05,'Vertical drag updates docked y ratio');
    await page.reload();
    await goto('GH-01-K01');
    await page.waitForTimeout(260);
    assert.equal(await launcher.getAttribute('data-docked-edge'),'right');
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('calculus-quest-zhidi-pet-v2'))),dockedAfterSlide);
    sameRect(rightSlideSavedRect,await launcher.boundingBox(),'Manual right dock survives unchanged viewport reload');

    const undockY=await launcher.evaluate(n=>Math.round(n.getBoundingClientRect().top+n.getBoundingClientRect().height/2));
    await page.mouse.move(1422,undockY);await page.mouse.down();
    await page.mouse.move(1260,undockY,{steps:12});
    const rightUndockHeld=await heldRect();await page.mouse.up();
    await page.waitForTimeout(200);
    sameRect(rightUndockHeld,await launcher.boundingBox(),'Dragging out of a dock preserves the exact release rectangle');
    assert.equal(await launcher.getAttribute('data-docked-edge'),null);
    await manualAccessible();

    const leftDragStart=await launcher.boundingBox();
    await page.mouse.move(leftDragStart.x+leftDragStart.width/2,leftDragStart.y+leftDragStart.height/2);
    await page.mouse.down();await page.mouse.move(2,420,{steps:14});
    const leftHeld=await heldRect();await page.mouse.up();
    sameRect(leftHeld,await launcher.boundingBox(),'Left dock preview equals drop position');
    await away();await launcher.evaluate(el=>el.blur());await page.waitForTimeout(260);
    sameRect(leftHeld,await launcher.boundingBox(),'Left dock preserves release height/size',['y','width','height']);
    const dockedLeft=await launcher.evaluate(n=>{const r=n.getBoundingClientRect();return {edge:n.dataset.dockedEdge||null,left:r.left,right:r.right};});
    assert.equal(dockedLeft.edge,'left');
    assert(dockedLeft.left<0&&dockedLeft.right>=28&&dockedLeft.right<=44,'Expected left edge tucked; dense layouts may use the compact avatar: '+JSON.stringify(dockedLeft));
    const leftSlideStartY=await launcher.evaluate(n=>Math.round(n.getBoundingClientRect().top+n.getBoundingClientRect().height/2));
    await page.mouse.move(18,leftSlideStartY);await page.mouse.down();
    await page.mouse.move(8,leftSlideStartY+95,{steps:10});
    const leftSlideHeld=await heldRect();await page.mouse.up();
    sameRect(leftSlideHeld,await launcher.boundingBox(),'Left dock vertical drag matches preview');
    await away();await page.waitForTimeout(220);
    sameRect(leftSlideHeld,await launcher.boundingBox(),'Left dock y stays at manual release height',['y','width','height']);
    assert.equal(await launcher.getAttribute('data-docked-edge'),'left');
    await launcher.focus();await page.keyboard.press('ArrowLeft');
    assert.equal(await launcher.getAttribute('data-docked-edge'),'left','Same-side arrow retains left dock');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(200);
    assert.equal(await launcher.getAttribute('data-docked-edge'),null,'ArrowRight undocks left-docked pet');
    await manualAccessible();

    // 7. Touch >=44px target, orientation/resize/fullscreen exit, mid-drag quiz interruption, and shared-PC isolation.
    await page.setViewportSize({width:390,height:850});await manualAccessible();
    const cdp2=await page.context().newCDPSession(page);
    const mBox=await launcher.boundingBox();
    await cdp2.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:Math.round(mBox.x+mBox.width/2),y:Math.round(mBox.y+mBox.height/2)}]});
    await cdp2.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:388,y:340}]});
    await cdp2.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.waitForTimeout(260);
    const touchDockRight=await launcher.evaluate(n=>{const r=n.getBoundingClientRect();return {edge:n.dataset.dockedEdge||null,peek:innerWidth-r.left,right:r.right};});
    assert.equal(touchDockRight.edge,'right');
    assert(touchDockRight.peek>=43,'Touch target >= 44px on right dock: '+JSON.stringify(touchDockRight));
    const mobileDockY=await launcher.evaluate(n=>Math.round(n.getBoundingClientRect().top+n.getBoundingClientRect().height/2));
    await cdp2.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:372,y:mobileDockY}]});
    await cdp2.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:220,y:mobileDockY}]});
    await cdp2.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.waitForTimeout(200);
    assert.equal(await launcher.getAttribute('data-docked-edge'),null,'Touch inward drag >=16px undocks cleanly');
    const mUndocked=await launcher.boundingBox();
    await cdp2.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:Math.round(mUndocked.x+mUndocked.width/2),y:Math.round(mUndocked.y+mUndocked.height/2)}]});
    await cdp2.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:2,y:340}]});
    await cdp2.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.waitForTimeout(260);
    assert.equal(await launcher.getAttribute('data-docked-edge'),'left');
    assert(await launcher.evaluate(n=>n.getBoundingClientRect().right>=43),'Touch target >= 44px on left dock');
    await cdp2.detach();

    await page.setViewportSize({width:850,height:390});await page.waitForTimeout(200);
    assert.equal(await launcher.getAttribute('data-docked-edge'),'left','Dock survives landscape rotation');
    await page.setViewportSize({width:1100,height:760});await page.waitForTimeout(200);
    assert.equal(await launcher.getAttribute('data-docked-edge'),'left','Dock survives resize');
    const fsBtn=page.locator('[data-classroom-action=fullscreen]:visible');
    if(await fsBtn.count()){
      await fsBtn.click();await page.waitForTimeout(200);
      await page.keyboard.press('Escape');await page.waitForTimeout(220);
      assert.equal(await launcher.getAttribute('data-docked-edge'),'left','Dock survives fullscreen exit');
    }

    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(()=>document.body.removeAttribute('data-zhidi-touch'));
    await page.waitForTimeout(260);
    // Mid-drag scene switch and quiz entry both abort active drag cleanly.
    const dragMidTop=await launcher.evaluate(n=>Math.round(n.getBoundingClientRect().top+n.getBoundingClientRect().height/2));
    await page.mouse.move(18,dragMidTop);await page.mouse.down();
    await page.mouse.move(90,dragMidTop,{steps:6});
    assert.equal(await page.locator('body.zhidi-drag-in-progress').count(),1);
    await page.evaluate(()=>Rehearsal.go('GH-01-K02'));
    await page.mouse.up();
    await page.waitForFunction(unitId=>getUnit()?.id===unitId,'GH-01-K02');
    assert.equal(await page.locator('body.zhidi-drag-in-progress').count(),0,'Scene change mid-drag cleans drag state');
    assert.equal(await launcher.getAttribute('data-docked-edge'),'left');

    const dragQuizTop=await launcher.evaluate(n=>Math.round(n.getBoundingClientRect().top+n.getBoundingClientRect().height/2));
    await page.mouse.move(18,dragQuizTop);await page.mouse.down();
    await page.mouse.move(90,dragQuizTop,{steps:6});
    assert.equal(await page.locator('body.zhidi-drag-in-progress').count(),1);
    await page.evaluate(()=>Rehearsal.go('V14-C1-pre'));
    await page.mouse.up();
    await page.waitForFunction(unitId=>getUnit()?.id===unitId,'V14-C1-pre');
    assert.equal(await page.locator('body.zhidi-drag-in-progress').count(),0,'Quiz entry mid-drag cleans drag state');
    await launcher.waitFor({state:'hidden'});

    // New participant on same browser profile gets clean default undocked placement.
    await page.evaluate(()=>sessionStorage.setItem('teacher-rehearsal-round:'+StudyEntry.arm,crypto.randomUUID()));
    await page.reload();
    await goto('GH-01-K01');
    await accessible();
    assert.equal(await page.evaluate(()=>localStorage.getItem('calculus-quest-zhidi-pet-v2')),null,'New participant must not inherit prior participant dock');
    assert.equal(await launcher.getAttribute('data-docked-edge'),null);

    // 8. A real invitation arriving during an ongoing drag must not move the
    // control out from under the pointer. A drag completed during the live
    // invitation still keeps the icon fully discoverable before refusal.
    const secondNext=page.locator('#learning-action-dock [data-learning-primary-action]:visible');
    await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    for(let i=0;i<5&&await secondNext.innerText()==='继续本节讲解';i++){
      await secondNext.click();
      await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    }
    await secondNext.click();
    await page.locator('iframe[data-core-scene]:visible').waitFor();
    const secondFrame=page.frameLocator('iframe[data-core-scene]');
    const secondStart=secondFrame.locator('#start-screen .btn-main');
    if(await secondStart.isVisible())await secondStart.click();
    await secondFrame.locator('#input-grid button').first().click();
    await secondFrame.locator('#out-a').fill('0');await secondFrame.locator('#out-b').fill('0');
    await secondFrame.getByRole('button',{name:'比较并提交',exact:true}).click();
    await secondFrame.locator('#out-a').fill('1');await secondFrame.locator('#out-b').fill('0');
    let releaseDelayed,arrived;
    const gate=new Promise(resolve=>{releaseDelayed=resolve;});
    const intercepted=new Promise(resolve=>{arrived=resolve;});
    const interception='**/api/learning/assistant/intervention';
    const delayOffer=async route=>{arrived();await gate;await route.continue();};
    await page.route(interception,delayOffer);
    try{
      await secondFrame.getByRole('button',{name:'比较并提交',exact:true}).click();
      await Promise.race([intercepted,new Promise((_,reject)=>setTimeout(()=>reject(Error('Real invitation request not observed')),25000).unref())]);
      const ready=await launcher.boundingBox();
      await page.mouse.move(ready.x+ready.width/2,ready.y+ready.height/2);
      await page.mouse.down();await page.mouse.move(1436,400,{steps:12});
      const held=await launcher.boundingBox();
      assert.equal(await page.locator('body.zhidi-drag-in-progress').count(),1);
      releaseDelayed();
      await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status==='awaiting_confirmation',null,{timeout:35000});
      const afterOffer=await launcher.boundingBox();
      assert(Math.abs(held.x-afterOffer.x)<=2&&Math.abs(held.y-afterOffer.y)<=2,'A new invitation must not shift the pointer-held control');
      await page.mouse.up();
      await away();await page.waitForTimeout(300);
      assert.equal(await launcher.getAttribute('data-companion-state'),'offer');
      assert.equal(await launcher.getAttribute('data-dock-revealed'),'true');
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('calculus-quest-zhidi-pet-v2'))?.dock),'right');
      await manualAccessible();
      sameRect(held,await launcher.boundingBox(),'Delayed offer may only expand the chosen dock horizontally',['y','width','height']);
      const refusal=page.locator('.support-inquiry:visible').first().getByRole('button',{name:'我先自己试',exact:true});
      await refusal.click();
      await page.waitForFunction(()=>!SupportCycleUI.active(KnowledgeAssistant.designSpaceSnapshot().supportCycle));
      await away();await page.waitForTimeout(300);
      assert.equal(await launcher.getAttribute('data-dock-revealed'),'false');
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('calculus-quest-zhidi-pet-v2'))?.dock),'right');
    }finally{releaseDelayed();await page.unroute(interception,delayOffer);}

    await goto('V14-C1-post');
    await launcher.waitFor({state:'hidden'});
    assert.equal(await page.locator('#workspace-tools-toggle:visible').count(),0);
    await page.getByLabel('体验环节').selectOption('review-mid');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.locator('dialog.study-review-dialog:visible').waitFor();
    await launcher.waitFor({state:'hidden'});
    assert.deepEqual(errors,[]);
    console.log('PASS floating learning pet: independent measurements, single transparent mascot, exact intentional drop, automatic collision avoidance, touch/keyboard, responsive/fullscreen, saved placement, modal.');
  }finally{
    if(output)fs.writeFileSync(path.join(output,'zhidi-manual-position-trace.json'),JSON.stringify(placementTrace,null,2)+'\n');
    await browser.close();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
