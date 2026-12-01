'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net'),crypto=require('node:crypto');
const {spawn}=require('node:child_process'),{chromium}=require('playwright-core'),core=require('../app/shared/core-learning-task');
const root=path.resolve(__dirname,'..');
const preferenceContract=require('../app/shared/learner-preferences');
const configuration=process.env.CORE_TEST_CONFIGURATION?.split(',');
const depthFor={hint:'L2',guided:'L3',example:'L5'};
(async()=>{
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'cq-original-core-'));
  const db=fs.mkdtempSync(path.join(root,'data/rehearsal/original-core-'));
  const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  const base='http://127.0.0.1:'+port+'/calculus_quest/';
  const log=fs.openSync(path.join(output,'server.log'),'w');
  const server=spawn(process.execPath,['server.js',String(port)],{cwd:root,env:{...process.env,NODE_ENV:'development',HOST:'127.0.0.1',BASE_PATH:'/calculus_quest',
    LOCAL_REVIEW_MODE:'true',TEAM_TEST_CHANNEL:'',TEAM_TEST_PUBLIC_ORIGIN:'',DB_PATH:path.join(db,'test.db'),ADMIN_TOKEN:crypto.randomBytes(32).toString('hex'),
    LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',COACH_NARRATION_LLM_ENABLED:'false',MAIN_LEARNING_PROTOCOL_FILE:'',
    PROACTIVE_EXPERIMENT_ID:path.basename(output),APP_VERSION:'isolated-original-core-r43',RATE_LIMIT_MAX:'5000'},stdio:['ignore',log,log]});
  let browser,page;
  const failures=[];
  try{
    for(let i=0;i<150;i++){try{if((await fetch(base+'api/health')).ok)break;}catch{}if(server.exitCode!==null)throw Error('Service failed');await new Promise(resolve=>setTimeout(resolve,100));}
    browser=await chromium.launch({channel:'chrome'});
    page=await browser.newPage({viewport:{width:Number(process.env.CORE_TEST_WIDTH)||1440,height:Number(process.env.CORE_TEST_HEIGHT)||900}});page.setDefaultTimeout(22000);
    page.on('pageerror',error=>failures.push(error.message));
    if(process.env.CORE_TEST_TRACE==='true')await page.addInitScript(()=>{
      window.qaPointerEvents=[];
      for(const type of ['pointerdown','pointerup','click','submit','scroll'])window.addEventListener(type,e=>{
        window.qaPointerEvents.push({type,target:e.target.id||e.target.className||e.target.tagName,
          x:e.clientX,y:e.clientY,scroll:window.scrollY,at:Date.now()});
      },true);
      if(window===parent){
        const trace=()=>{
          const frame=document.querySelector('[data-original-core-task] iframe');
          if(frame)window.qaPointerEvents.push({type:'layout',inert:frame.inert,ready:!!frame.dataset.interactionReady,
            rect:frame.getBoundingClientRect().toJSON(),scroll:window.scrollY,at:Date.now()});
        };
        window.addEventListener('cq:support-layout-settled',trace);
        window.addEventListener('cq:learning-canvas-layout',trace);
      }
    });
    if(process.env.CORE_TEST_SOURCE==='true'){
      const raw=fs.readFileSync(path.join(root,'index.html'),'utf8');
      const files=[...raw.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m=>m[1].split('?')[0]).filter(x=>!x.startsWith('app/main/error-monitoring'));
      await page.route('**/assets/learning-runtime.js*',route=>route.fulfill({contentType:'text/javascript',body:files.map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n;\n')}));
      await page.route('**/assets/learning-runtime.css*',async route=>{
        const response=await route.fetch();
        await route.fulfill({response,body:(await response.text())+'\n'+fs.readFileSync(path.join(root,'styles.css'),'utf8')});
      });
    }
    for(const [point,scene] of Object.entries(core.originalScenes)){
      if(process.env.CORE_TEST_POINT&&point!==process.env.CORE_TEST_POINT)continue;
      await page.goto(base+'?study=B');
      if(configuration){
        const [placement,authority,depth,followup='stop']=configuration;
        await page.waitForFunction(()=>Boolean(state.authToken&&ThreeArmStudyUI.run));
        const saved=await page.evaluate(async ({placement,authority,depth,followup,answers})=>{
          for(const [id,value] of Object.entries({D3:depth,D4:placement,D5:authority,D6:followup})) answers[id].value=value;
          const headers={Authorization:'Bearer '+state.authToken,'Content-Type':'application/json'};
          const url='api/learning/learner-preferences';
          const prior=await fetch(url,{headers}).then(r=>r.json());
          const response=await fetch(url,{method:'POST',headers,body:JSON.stringify({answers,expectedRevision:prior.data.record?.revision||0})});
          return {status:response.status,...await response.json()};
        },{placement,authority,depth,followup,answers:Object.fromEntries(Object.entries(preferenceContract.defaults()).map(([id,a])=>[id,{...a,reason:'try'}]))});
        assert.equal(saved.status,200,saved.message);
        assert.equal(saved.data.record.profile.placement,placement);
        await page.reload();
        await page.getByLabel('体验环节').selectOption('settings');
        await page.getByRole('button',{name:'进入环节',exact:true}).click();
        const settings=page.locator('#learner-setup[open]');
        await settings.waitFor();
        for(const [name,group,value] of [
          ['讲解方式','D3',depth],
          ['提示位置','D4-placement',placement],
          ['帮助授权','D5',authority],
          ['帮助后怎么继续','D6',followup]
        ]){
          await settings.getByRole('button',{name,exact:true}).click();
          assert.equal(await settings.locator(`input[name="${group}"]:checked`).inputValue(),value);
        }
        await page.keyboard.press('Escape');
        await settings.waitFor({state:'hidden'});
      }
      if(process.env.CORE_TEST_RESUME==='true'&&!process.env.CORE_TEST_POINT&&point==='GH-02-K03'){
        await page.waitForFunction(()=>getUnit()?.id==='GH-02-K02'&&learningSnapshotReady);
        await page.evaluate(()=>syncLearningSnapshot('test_previous_position'));
        await page.route('**/api/learning/snapshot',route=>route.request().method()==='POST'?route.abort():route.continue());
      }
      await page.getByLabel('体验环节').selectOption(point);
      await page.getByRole('button',{name:'进入环节',exact:true}).click();
      await page.waitForFunction(id=>getUnit()?.id===id,point);
      if(process.env.CORE_TEST_SOURCE==='true')await page.addStyleTag({path:path.join(root,'app/main/core-learning-activity.css')});
      const next=page.locator('#learning-action-dock [data-learning-primary-action]:visible');
      for(let i=0;i<4;i++){
        await page.waitForFunction(()=>['lecture_next','enter_interaction','attempt_interaction','complete'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
        const action=await page.evaluate(()=>LearningWorkspace.knowledgePrimaryAction().kind);
        if(action==='lecture_next'){await next.click();continue;}
        if(action==='enter_interaction')await next.click();
        break;
      }
      const iframe=page.locator('[data-original-core-task]:visible iframe[data-core-scene=true]');
      await iframe.waitFor({state:'visible'});
      assert.equal(await iframe.getAttribute('data-context-scene-type'),scene.sceneType);
      assert.match(await iframe.getAttribute('src'),/cqCoreScene=openmaic-core-v2/);
      let frame=await (await iframe.elementHandle()).contentFrame();
      await frame.waitForFunction(()=>Boolean(window.OpenMaicLearningEvidence&&window.__calculusQuestContextBridge));
      assert.equal(await frame.getByRole('button',{name:'向知点提问',exact:true}).count(),0);
      assert.equal(await frame.locator('button[onclick*="resetGame("]:visible,#reset-btn:visible,#resetBtn:visible').count(),0);
      assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false);
      assert.equal(await next.isDisabled(),true);
      const fill=async(id,value)=>frame.locator(id).fill(String(value));
      const click=async target=>{
        const control=typeof target==='string'?frame.locator(target):target;
        await control.evaluate(node=>node.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'}));
        // A sandboxed frame can move into the viewport before Chromium has
        // painted its hit region. Scroll before the gesture, as a learner does.
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        await control.click();
      };
      const restoreFrame=async predicate=>{
        await page.waitForFunction(unitId=>Object.entries(localStorage).some(([k,v])=>k.startsWith('cq-courseware-progress-r12:')&&k.includes(unitId)&&JSON.parse(v)._coreSceneVersion==='openmaic-core-v2'),point);
        await frame.waitForTimeout(120);
        await page.reload();await page.waitForFunction(id=>getUnit()?.id===id,point);
        await iframe.waitFor({state:'visible'});frame=await (await iframe.elementHandle()).contentFrame();
        await frame.waitForFunction(predicate);
        await page.waitForFunction(()=>!document.querySelector('iframe[data-native-progress-restoring]'));
      };
      const traceOnFailure=async promise=>{
        try{await promise;}
        catch(error){if(process.env.CORE_TEST_TRACE==='true')console.error('native pointer trace',{outer:await page.evaluate(()=>qaPointerEvents.slice(-40)),scrollCalls:await page.evaluate(()=>qaPointerEvents.filter(e=>e.type==='scrollTo'||e.type==='scrollIntoView').slice(-24)),inner:await frame.evaluate(()=>qaPointerEvents.slice(-12))});throw error;}
      };
      const decline=async()=>{const btn=page.getByRole('button',{name:'我先自己试',exact:true}).first();if(await btn.isVisible())await btn.click();};
      if(point==='GH-01-K01'){
        await frame.locator('#input-grid button').filter({hasText:/^2$/}).click();
        await fill('#out-a',5);await fill('#out-b',5);await click('button[onclick="submitComparison()"]');
        assert.match(await frame.locator('#feedback').innerText(),/代入乙/);
        assert.doesNotMatch(await frame.locator('#feedback').innerText(),/时是|\b7\b/);
        await frame.locator('#input-grid button').filter({hasText:/^-2$/}).click();
        assert.equal(await frame.locator('#feedback').isVisible(),false);
        await frame.locator('#input-grid button').filter({hasText:/^2$/}).click();
        await click('button[onclick="submitComparison()"]');
        await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===1);
        assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false);
        await click('#core-output-continue');
        if(process.env.CORE_TEST_ACTIVE_RETURN==='true'||configuration){
          await frame.locator('#options-container button').first().click();
          await click('.r7-continue');
        }else{
          await frame.locator('#options-container button').nth(1).click();await click('#core-reason-continue');
        }
        assert.equal(await frame.locator('#rule-a-name').innerText(),'规则 丙');
        assert.equal(await frame.locator('#rule-b-name').innerText(),'规则 丁');
        await frame.locator('#input-grid button').filter({hasText:/^3$/}).click();
        if(configuration){
          const [placement,authority,depth,followup='stop']=configuration;
          await fill('#out-a',1);await fill('#out-b',2);await click('button[onclick="submitComparison()"]');
          await fill('#out-a',2);await click('button[onclick="submitComparison()"]');
          const snapshot=()=>page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot());
          await page.waitForFunction(authority=>{const s=KnowledgeAssistant.designSpaceSnapshot();return authority==='ask'?s.supportCycle?.status==='awaiting_confirmation':s.offer?.kind==='task_difficulty';},authority,{timeout:35000});
          const host=placement==='sidebar'?page.locator('.learning-support-surface[data-placement=sidebar]:visible'):page.locator('.task-support-panel:visible');
          const notice=page.locator('#workspace-support-notice:visible');
          if(placement==='sidebar'){
            await host.first().or(notice).first().waitFor();
            if(await notice.isVisible())await notice.click();
          }
          await host.first().waitFor();
          let s=await snapshot();
          assert.equal(s.view.placement,placement);
          assert.equal(s.researchControls.profile.initialSupportLevel,depthFor[depth]);
          assert.equal(s.researchControls.profile.supportFollowups,followup==='followup'?1:0);
          if(authority==='ask'){
            assert.equal(s.supportCycle.content,null);
            assert.equal(await host.locator('.support-goal-message:not(.support-inquiry) [data-support-body]:visible').count(),0);
            await host.getByRole('button',{name:'请知点讲一下',exact:true}).click();
            await host.locator('.support-goal-message:not(.support-inquiry) [data-support-body]:visible').waitFor();
            s=await snapshot();
            assert.equal(s.supportCycle.plan.knowledgeScaffoldLevel,depthFor[depth]);
            assert.equal(await host.getByRole('button',{name:'还没弄懂，再讲一步',exact:true}).count(),followup==='followup'?1:0);
          }else{
            assert.equal(s.offer.authority.level,'A2');
            assert.equal(s.offer.supportLevel,depthFor[depth]);
            assert.equal(await host.locator('.support-inquiry:visible').count(),0);
            await host.locator('.knowledge-proactive-inline-offer-detail:visible').waitFor();
          }
          if(depth==='hint')assert.equal(await host.locator('.support-activity:visible').count(),0);
          const optionalTools=host.locator('.support-optional-tools > summary');
          if(await optionalTools.isVisible())await optionalTools.click();
          const tool=host.locator('.support-assistance-tool').first();
          await tool.locator('summary').click();
          assert.equal(await tool.locator('.support-assistance-result').count(),0);
          await tool.getByRole('button',{name:'允许这一次',exact:true}).click();
          await tool.locator('.support-assistance-result:visible').waitFor();
          await tool.getByRole('button',{name:'收起本次演示结果',exact:true}).click();
          await tool.locator('.support-assistance-result').waitFor({state:'hidden'});
          console.log('PASS current OpenMAIC configuration',configuration.join('/'));
          continue;
        }
        if(process.env.CORE_TEST_ACTIVE_RETURN==='true'){
          await fill('#out-a',1);await fill('#out-b',2);await click('button[onclick="submitComparison()"]');
          await fill('#out-a',2);await click('button[onclick="submitComparison()"]');
          const active=()=>frame.evaluate(()=>CQCoursewareProgress.get().state);
          const before=await active();
          await page.waitForFunction(()=>['awaiting_confirmation','offered','engaged'].includes(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status),null,{timeout:35000});
          const accept=page.getByRole('button',{name:'请知点讲一下',exact:true}).first();
          if(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle.status==='awaiting_confirmation')){
            await accept.waitFor({state:'visible'});
            await accept.click();
          }
          await page.waitForFunction(()=>['offered','engaged'].includes(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status),null,{timeout:65000});
          const back=page.getByRole('button',{name:'回到当前任务',exact:true}).first();
          await page.locator('[data-workspace-canvas=slide]').click();
          await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().sceneType==='slide');
          await back.click();
          await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().sceneType==='game');
          await frame.waitForFunction(()=>document.activeElement.id==='out-a');
          assert.deepEqual(await active(),before,'real support return preserves exact incorrect level and draft');
          const end=page.getByRole('button',{name:'结束这轮帮助',exact:true}).first();
          if(!await end.isVisible())await page.locator('#zhidi-floating-companion:visible').click();
          await end.click();
          await page.waitForFunction(()=>!SupportCycleUI.active(KnowledgeAssistant.designSpaceSnapshot().supportCycle));
          console.log('PASS K01 real help return after incorrect second level');
        }
        if(process.env.CORE_TEST_RESUME==='true'){
          await fill('#out-a',1);await fill('#out-b',2);
          await click('button[onclick="submitComparison()"]');
          const stage=()=>frame.evaluate(()=>CQCoursewareProgress.get().state);
          const before=await stage();
          assert.equal(before.currentLevelIdx,1);
          assert.equal(before.selectedInput,3);
          await page.waitForFunction(()=>Object.entries(localStorage).some(([k,v])=>k.startsWith('cq-courseware-progress-r12:')&&JSON.parse(v).custom?.state?.currentLevelIdx===1&&JSON.parse(v).custom?.state?.outA==='1'));
          await page.evaluate(()=>renderAll());
          assert.deepEqual(await stage(),before,'renderAll preserves live task');
          await page.locator('[data-workspace-canvas=slide]').click();
          await page.locator('[data-workspace-canvas=interactive]').click();
          assert.deepEqual(await stage(),before,'switching tabs preserves live task');
          await page.reload();await page.waitForFunction(()=>getUnit()?.id==='GH-01-K01');
          await iframe.waitFor({state:'visible'});frame=await (await iframe.elementHandle()).contentFrame();
          await frame.waitForFunction(()=>window.CQCoursewareProgress?.get?.().state?.currentLevelIdx===1);
          assert.deepEqual(await stage(),before,'refresh restores exact incorrect stage and values');
          console.log('PASS K01 second level draft after render, switch, refresh');
        }
        await fill('#out-a',8);await fill('#out-b',10);await click('button[onclick="submitComparison()"]');
        assert.equal(await frame.locator('#compare-rule-a').innerText(),'丙');
        assert.equal(await frame.locator('#compare-rule-b').innerText(),'丁');
        assert.match(await frame.locator('#reason-question').innerText(),/既不同于丙也不同于丁/);
        await click(frame.locator('#options-container button').first());
      }else if(point==='GH-01-K02'){
        if(process.env.CORE_TEST_RESUME==='true'){
          await fill('#height-answer',5);
          await page.waitForFunction(()=>Object.entries(localStorage).some(([key,value])=>key.startsWith('cq-courseware-progress-r12:')&&key.includes('GH-01-K02')&&JSON.parse(value).simulation?.state?.heightDraft==='5'));
          await page.evaluate(()=>{
            const [key,value]=Object.entries(localStorage).find(([key,value])=>key.startsWith('cq-courseware-progress-r12:')&&key.includes('GH-01-K02')&&JSON.parse(value).simulation?.state?.heightDraft==='5');
            const saved=JSON.parse(value),{state}=saved.simulation;
            delete state.coordinateCase;
            delete state.heightAttempted;
            Object.assign(state,{ended:true,started:true,heightFeedback:'点在 (2, 5)。把 2 代入规则，2 × 2 + 1 = 5。',dots:[{x:2,y:5,locked:true}]});
            saved._savedAt=Date.now();
            localStorage.setItem(key,JSON.stringify(saved));
          });
          await restoreFrame(()=>document.getElementById('height-feedback').textContent.includes('已恢复上次填写'));
          assert.equal(await frame.locator('#height-answer').inputValue(),'5');
          assert.equal(await frame.locator('#height-task button[type=submit]').isEnabled(),true);
          assert.equal(await page.evaluate(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount||0),0);
        }
        await fill('#height-answer',5);await click('#height-task button[type=submit]');
        await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===1);
        assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false);
        await click('#height-next-case');
        if(process.env.CORE_TEST_RESUME==='true'){
          await fill('#height-answer',3);
          await restoreFrame(()=>document.getElementById('height-question')?.textContent.includes('第二组')&&document.getElementById('height-answer')?.value==='3');
        }
        await fill('#height-answer',4);await click('#height-task button[type=submit]');
        if(process.env.CORE_TEST_TRACE==='true'){
          try{await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===2,{},{timeout:3000});}
          catch(error){console.error('native second submission diagnostic',{outer:await page.evaluate(()=>qaPointerEvents.slice(-20)),inner:await frame.evaluate(()=>qaPointerEvents.slice(-20))});throw error;}
        }
      }else if(point==='GH-01-K03'){
        for(let i=0;i<3;i++)await frame.locator('#input-controls input').nth(i).fill(String([-8,-9,-1][i]));
        await page.screenshot({path:path.join(output,'K03-high-values.png')});
        await click('button[onclick="checkConstruction()"]');
        try{await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===1);}
        catch(error){if(process.env.CORE_TEST_TRACE==='true')console.error({outer:await page.evaluate(()=>qaPointerEvents.slice(-30)),inner:await frame.evaluate(()=>qaPointerEvents.slice(-30))});throw error;}
        // A single ordinary construction error gives the learner a chance to
        // revise. A different second erroneous construction can justify help.
        await page.waitForTimeout(800);
        const wrongOffer=page.getByRole('button',{name:'我先自己试',exact:true}).first();
        assert.equal(await wrongOffer.isVisible(),false,'ordinary first construction error must not interrupt');
        // Stay within the widget's mathematical range, and keep the first
        // segment decreasing below the axis.
        await frame.locator('#input-controls input').nth(0).fill('-6');
        await frame.locator('#input-controls input').nth(1).fill('-9');
        await click('button[onclick="checkConstruction()"]');
        await wrongOffer.waitFor({state:'visible'});
        await frame.evaluate(()=>{window.qaTaskClicks=[];for(const type of ['pointerdown','pointerup','click'])document.addEventListener(type,event=>{if(window.qaTaskClicks.length<30)qaTaskClicks.push({type,target:event.target.tagName,className:String(event.target.className||''),text:event.target.textContent?.slice(0,35),x:event.clientX,y:event.clientY});},true);});
        await wrongOffer.click();
        await click('.r7-continue');
        try{await frame.waitForFunction(()=>document.getElementById('level-info').textContent==='关卡 2');}
        catch(error){console.error('native continuation diagnostic',await frame.evaluate(()=>({clicks:qaTaskClicks,level:document.getElementById('level-info').textContent,continue:document.querySelector('.r7-continue')?.getBoundingClientRect().toJSON()})),process.env.CORE_TEST_TRACE==='true'?await page.evaluate(()=>qaPointerEvents.slice(-30)):null);throw error;}
        for(let i=0;i<3;i++)await frame.locator('#input-controls input').nth(i).fill(String([4,1,3][i]));
        if(process.env.CORE_TEST_RESUME==='true')await restoreFrame(()=>document.getElementById('level-info')?.textContent==='关卡 2'&&Array.from(document.querySelectorAll('#input-controls input')).map(n=>n.value).join(',')==='4,1,3');
        await click('button[onclick="checkConstruction()"]');
        await traceOnFailure(page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===2));
        await decline();
        await click('.r7-continue');
        assert.equal(await frame.locator('button[onclick="checkConstruction()"]').isVisible(),false,'reason stage has no dead construction button');
        assert.equal(await frame.locator('#input-controls input').first().isVisible(),false);
        await click('button[onclick*="checkExplanation(\'B\')"]');
        assert.equal(await frame.locator('button[onclick*="checkExplanation(\'B\')"]').isDisabled(),true);
        assert.equal(await frame.locator('#level-info').innerText(),'关卡 3','no automatic fourth exercise');
      }else if(point==='GH-02-K01'){
        await fill('#x-position-slider',1.9);await fill('#prediction-input',4);await click('#prediction-panel button');
        assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false);
        for(const x of [1.2,2.8,2.1])await fill('#x-position-slider',x);
        assert.equal(await frame.locator('#core-sample-status .sample-slot.recorded').count(),4);
        await click('#table-options summary');assert.equal(await frame.locator('.func-btn').first().isVisible(),false);await click('#table-options summary');
        // More observations than fit in the stored draft must not erase previously collected left-side evidence.
        await frame.evaluate(()=>{const slider=document.getElementById('x-position-slider');for(let i=0;i<120;i++){slider.value=String(2.3+i/200);slider.dispatchEvent(new Event('input',{bubbles:true}));}const saved=CQSimulationProgress.get();if(saved.state.records.length>100)throw Error('oversized table draft');CQSimulationProgress.set(saved);});
        assert.equal(await frame.locator('#core-sample-status .sample-slot.recorded').count(),4);
        await frame.locator('#core-point-change').selectOption('unchanged');
        if(process.env.CORE_TEST_RESUME==='true')await restoreFrame(()=>document.querySelectorAll('#core-sample-status .sample-slot.recorded').length===4&&document.getElementById('core-point-change')?.value==='unchanged');
        await click('#prediction-panel button');
      }else if(point==='GH-02-K02'){
        assert.equal(await frame.locator('.preset-btn:visible').count(),3);
        await click('#core-side-options summary');
        await frame.locator('#approach_speed-slider').fill('3');
        await click('#core-side-options summary');
        for(let mode=0;mode<3;mode++){
          if(mode)await frame.locator('.preset-btn').nth(mode).click();
          await click('#mainBtn');await frame.waitForFunction(()=>document.getElementById('statusBadge').textContent==='观察完成');
          await frame.locator('#core-side-judgment').selectOption(['same','different','unbounded'][mode]);await click('#core-side-classification button');
          await page.waitForFunction(n=>CoreLearningActivity.originalResult(getUnit())?.stageCount===n,mode+1);
          assert.equal(await frame.locator('.preset-btn[data-submitted=true]:visible').count(),mode+1);
          if(mode===1){
            await frame.evaluate(()=>{const draft=CQSimulationProgress.get();CQSimulationProgress.set(draft);});
            assert.equal(await frame.locator('.preset-btn[data-submitted=true]:visible').count(),2);
            if(process.env.CORE_TEST_RESUME==='true')await restoreFrame(()=>Array.from(document.querySelectorAll('.preset-btn[data-submitted=true]')).filter(n=>n.getClientRects().length).length===2);
          }
          if(mode<2)assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false);
        }
      }else{
        await fill('#jump-left',-1);await fill('#jump-right',4);await frame.locator('#jump-choice').selectOption('can');
        await click(frame.getByRole('button',{name:'提交判断',exact:true}));
        await click('#jump-next-case');
        if(process.env.CORE_TEST_RESUME==='true'){
          await fill('#hole-left',5);
          await restoreFrame(()=>document.getElementById('repair-hole')?.classList.contains('active')&&document.getElementById('hole-left')?.value==='5');
        }
        for(const id of ['#hole-left','#hole-right','#hole-fix'])await fill(id,5);
        await click(frame.getByRole('button',{name:'提交修复方案',exact:true}));
      }
      await page.waitForFunction(()=>CoreLearningActivity.isComplete(getUnit()));
      const summary=await page.evaluate(()=>CoreLearningActivity.originalResult(getUnit()));
      assert.equal(summary.completed,true);
      assert.equal(summary.stageCount,core.requiredOriginalStages[point].length);
      assert.equal(summary.correct,!['GH-01-K01','GH-01-K03','GH-02-K03'].includes(point));
      await page.waitForFunction(()=>LearningWorkspace.knowledgePrimaryAction()?.kind==='complete');
      assert.match(await page.locator('[data-original-core-status]').innerText(),/已完成/);
      await page.screenshot({path:path.join(output,point+'.png')});
      console.log('PASS',point,scene.sceneType,summary.correct,summary.comparisonCount);
      if (process.env.CORE_TEST_RESUME==='true' && !process.env.CORE_TEST_POINT && point==='GH-02-K02') {
        const skipSuggestion=page.locator('.support-inquiry:visible').getByRole('button',{name:/^(我先自己试|继续当前学习)$/});
        if (await skipSuggestion.count()) {
          await skipSuggestion.first().click();
          await skipSuggestion.first().waitFor({state:'hidden'});
        }
      }
      const pendingHelp=page.getByRole('button',{name:/^(我先自己试|继续当前学习|收起这条提示)$/}).filter({visible:true});
      if(await pendingHelp.count()){
        await pendingHelp.first().click();
        await pendingHelp.first().waitFor({state:'hidden'});
      }
    }
    assert.deepEqual(failures,[]);
    console.log('Original courseware evidence:',output);
  }catch(error){if(page&&!page.isClosed()){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});console.error(await page.evaluate(()=>({unit:getUnit()?.id,state:CoreLearningActivity.originalResult(getUnit()),scene:selectedKnowledgeSceneType(getUnit()),page:currentView})).catch(()=>null));}console.error('Evidence:',output);throw error;}
  finally{await browser?.close();if(server.exitCode===null){const closed=new Promise(resolve=>server.once('exit',resolve));server.kill('SIGTERM');await closed;}fs.closeSync(log);}
})().catch(error=>{console.error(error);process.exitCode=1;});
