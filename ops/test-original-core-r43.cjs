'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net'),crypto=require('node:crypto');
const {spawn}=require('node:child_process'),{chromium}=require('playwright-core'),core=require('../app/shared/core-learning-task');
const root=path.resolve(__dirname,'..');
const preferenceContract=require('../app/shared/learner-preferences');
const configuration=process.env.CORE_TEST_CONFIGURATION?.split(',');
const depthFor={hint:'L2',guided:'L3',example:'L5'};
const extensionAnswers={
  'GH-01-K01':{r:-2,s:3,k:1,value:-5},
  'GH-01-K02':{x:1,hole:3,point:-2,rule:'a'},
  'GH-01-K03':{y0:-3,y1:-1,y2:2,y3:2},
  'GH-02-K01':{scale:2,offset:-1,limit:9,point:-5},
  'GH-02-K02':{mean:3,right:3,exists:'b',basis:'pair'},
  'GH-02-K03':{offset:2,point:5,height:3}
};
(async()=>{
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'cq-original-core-'));
  const db=fs.mkdtempSync(path.join(root,'data/rehearsal/temp-original-core-'));
  const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  const base='http://127.0.0.1:'+port+'/calculus_quest/';
  const adminToken=crypto.randomUUID();
  const log=fs.openSync(path.join(output,'server.log'),'w');
  const server=spawn(process.execPath,['server.js',String(port)],{cwd:root,env:{...process.env,NODE_ENV:'development',HOST:'127.0.0.1',BASE_PATH:'/calculus_quest',
    LOCAL_REVIEW_MODE:'true',TEAM_TEST_CHANNEL:'',TEAM_TEST_PUBLIC_ORIGIN:'',DB_PATH:path.join(db,'test.db'),ADMIN_TOKEN:adminToken,
    LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',COACH_NARRATION_LLM_ENABLED:'false',MAIN_LEARNING_PROTOCOL_FILE:'',
    PROACTIVE_EXPERIMENT_CHAPTER_ID:'V14-C1',PROACTIVE_POLICY_MODE:'active',PROACTIVE_PARTICIPATION_MODE:'implicit-pilot',
    PROACTIVE_ASSIGNMENT_SALT:'synthetic-only',PROACTIVE_EXPERIMENT_ARMS:'treatment_full',PROACTIVE_DISPLAY_ARMS:'treatment_full',
    PROACTIVE_ADAPTER_VERSION:'functions-limits-adapter-r37',RESEARCH_CONTROLS_ENABLED:'true',RESEARCH_CONTROLS_DEMO:'true',
    PROACTIVE_EXPERIMENT_ID:path.basename(output),APP_VERSION:'isolated-original-core-r43',RATE_LIMIT_MAX:'5000'},stdio:['ignore',log,log]});
  let browser,page;
  const failures=[];
  try{
    for(let i=0;i<150;i++){try{if((await fetch(base+'api/health')).ok)break;}catch{}if(server.exitCode!==null)throw Error('Service failed');await new Promise(resolve=>setTimeout(resolve,100));}
    browser=await chromium.launch({channel:'chrome'});
    const openPage=async()=>{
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
    };
    for(const [point,scene] of Object.entries(core.originalScenes)){
      if(process.env.CORE_TEST_POINT&&point!==process.env.CORE_TEST_POINT)continue;
      if(!page||process.env.CORE_TEST_RESUME!=='true'){
        await page?.close();
        await openPage();
      }
      await page.goto(base+'?study=B');
      if(configuration||point==='GH-01-K03'){
        const [placement,authority,depth,followup='stop']=configuration||['inline','ask','hint'];
        await page.waitForFunction(()=>Boolean(state.authToken&&ThreeArmStudyUI.run));
        const saved=await page.evaluate(async ({point,placement,authority,depth,followup,answers})=>{
          for(const [id,value] of Object.entries({D3:depth,D4:placement,D5:authority,D6:followup})) answers[id].value=value;
          if(point==='GH-01-K03'){answers.D1.value='cautious';answers.D2.value='boundary';}
          const headers={Authorization:'Bearer '+state.authToken,'Content-Type':'application/json'};
          const url='api/learning/learner-preferences';
          const prior=await fetch(url,{headers}).then(r=>r.json());
          const response=await fetch(url,{method:'POST',headers,body:JSON.stringify({answers,priorities:['independent_space'],expectedRevision:prior.data.record?.revision||0})});
          return {status:response.status,...await response.json()};
        },{point,placement,authority,depth,followup,answers:Object.fromEntries(Object.entries(preferenceContract.defaults()).map(([id,a])=>[id,{...a,reason:'try'}]))});
        assert.equal(saved.status,200,saved.message);
        assert.equal(saved.data.record.profile.placement,placement);
        await page.reload();
        if(configuration){
          await page.getByLabel('体验环节').selectOption(point);
          await page.getByRole('button',{name:'进入环节',exact:true}).click();
          await page.waitForFunction(id=>getUnit()?.id===id,point);
          await page.getByLabel('体验环节').selectOption('settings');
          await page.getByRole('button',{name:'进入环节',exact:true}).click();
          const settings=page.locator('#learner-setup[open]');
          await settings.waitFor();
          for(const [group,value] of [
            ['D3',depth],['D4',placement],['D5',authority],['D6',followup]
          ]){
            const dimension=preferenceContract.dimensions.find(dimension=>dimension.id===group);
            const label=dimension.options.find(([id])=>id===value)[1];
            assert.equal(await settings.locator(`[data-dimension="${group}"] > strong`).innerText(),label);
          }
          await page.keyboard.press('Escape');
          await settings.waitFor({state:'hidden'});
        }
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
        assert.match(await frame.locator('#feedback').innerText(),/乙栏的数和对应算式/);
        assert.doesNotMatch(await frame.locator('#feedback').innerText(),/时是|\b7\b/);
        await frame.locator('#input-grid button').filter({hasText:/^-2$/}).click();
        assert.equal(await frame.locator('#feedback').isVisible(),false);
        await frame.locator('#input-grid button').filter({hasText:/^2$/}).click();
        await click('button[onclick="submitComparison()"]');
        await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.latestCorrect===false);
        assert.equal(await page.evaluate(()=>CoreLearningActivity.originalResult(getUnit()).stageCount),0);
        assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false);
        assert.equal(await frame.locator('#core-output-continue').count(),0);
        await fill('#out-b',7);await click('button[onclick="submitComparison()"]');
        if(!configuration && process.env.CORE_TEST_ACTIVE_RETURN!=='true'){
          const mistake=frame.getByRole('button',{name:'两个已知输入的输出都相同，所以两条规则相同。',exact:true});
          await click(mistake);
          assert(await mistake.isDisabled());
          assert.equal(await frame.locator('#core-reason-continue,.r7-continue').count(),0);
          assert.equal(await next.isDisabled(),true);
          await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===1);
          await decline();
        }
        await click(frame.getByRole('button',{name:'同一个新输入得到不同输出，所以两条规则不同。',exact:true}));
        await click('.r7-continue');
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
          assert.equal(s.researchControls.profile.supportFollowups,followup==='stop'?0:1);
          if(authority==='ask'){
            assert.equal(s.supportCycle.content,null);
            assert.equal(await host.locator('.support-goal-message:not(.support-inquiry) [data-support-body]:visible').count(),0);
            await host.getByRole('button',{name:'请知点点拨一下',exact:true}).click();
            await host.locator('.support-goal-message:not(.support-inquiry) [data-support-body]:visible').waitFor();
            s=await snapshot();
            assert.equal(s.supportCycle.plan.knowledgeScaffoldLevel,depthFor[depth]);
            const followupButton=host.locator('[data-support-choice=followup]');
            assert.equal(await followupButton.count(),followup==='stop'?0:1);
            if(followup!=='stop')assert.equal(await followupButton.innerText(),followup==='adaptive'?'还没懂':'再拆细一点');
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
          const accept=page.getByRole('button',{name:'请知点点拨一下',exact:true}).first();
          if(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle.status==='awaiting_confirmation')){
            await accept.waitFor({state:'visible'});
            await accept.click();
          }
          await page.waitForFunction(()=>['offered','engaged'].includes(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status),null,{timeout:65000});
          const back=page.getByRole('button',{name:'← 回到课件继续练',exact:true}).first();
          await back.click();
          await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().sceneType==='game');
          await frame.waitForFunction(()=>document.activeElement.matches('#input-grid button'));
          const retry=await active();
          assert.equal(retry.currentLevelIdx,before.currentLevelIdx);
          assert.equal(retry.selectedInput,null);
          assert.equal(retry.outA,'');assert.equal(retry.outB,'');
          assert.equal(await frame.locator('#feedback').isVisible(),false);
          await click(frame.locator('#input-grid button').filter({hasText:/^3$/}));
          const end=page.getByRole('button',{name:'结束本轮帮助',exact:true}).first();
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
        assert.match(await frame.locator('#reason-question').innerText(),/x = 0 的输出要与丙、丁都不同/);
        await click(frame.getByRole('button',{name:'2(x − 1)(x − 2)',exact:true}));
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
        await fill('#coordinate-rule-b',6);
        await fill('#height-answer',3);await click('#height-task button[type=submit]');
        assert.equal(await frame.locator('#height-next-case').isVisible(),false);
        assert.equal(await next.isDisabled(),true);
        await decline();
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
        assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false);
        await click('#height-next-case');
        await fill('#coordinate-hole',4);
        await fill('#height-answer',1);await click('#height-task button[type=submit]');
        await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.correct===true);
      }else if(point==='GH-01-K03'){
        await frame.locator('#input-controls input').first().fill('');
        await click('button[onclick="checkConstruction()"]');
        assert.match(await frame.locator('#feedback').innerText(),/−9 到 9/);
        assert.equal(await page.evaluate(()=>CoreLearningActivity.originalResult(getUnit())?.records.length||0),0);
        for(let i=0;i<3;i++)await frame.locator('#input-controls input').nth(i).fill(String([-8,-9,-1][i]));
        assert.equal(await frame.locator('#feedback').isVisible(),false);
        await page.screenshot({path:path.join(output,'K03-high-values.png')});
        await click('button[onclick="checkConstruction()"]');
        try{await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.records.length===1);}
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
        for(const [index,height] of [-3,-1,-2].entries())await frame.locator('#input-controls input').nth(index).fill(String(height));
        await click('button[onclick="checkConstruction()"]');
        await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===1);
        await click('.r7-continue');
        try{await frame.waitForFunction(()=>/第 2 \/ 3 关/.test(document.getElementById('level-info').textContent));}
        catch(error){console.error('native continuation diagnostic',await frame.evaluate(()=>({clicks:qaTaskClicks,level:document.getElementById('level-info').textContent,continue:document.querySelector('.r7-continue')?.getBoundingClientRect().toJSON()})),process.env.CORE_TEST_TRACE==='true'?await page.evaluate(()=>qaPointerEvents.slice(-30)):null);throw error;}
        for(let i=0;i<3;i++)await frame.locator('#input-controls input').nth(i).fill(String([4,1,3][i]));
        if(process.env.CORE_TEST_RESUME==='true')await restoreFrame(()=>/第 2 \/ 3 关/.test(document.getElementById('level-info')?.textContent)&&Array.from(document.querySelectorAll('#input-controls input')).map(n=>n.value).join(',')==='4,1,3');
        await click('button[onclick="checkConstruction()"]');
        await traceOnFailure(page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===2));
        await decline();
        await click('.r7-continue');
        assert.equal(await frame.locator('button[onclick="checkConstruction()"]').isVisible(),false,'reason stage has no dead construction button');
        assert.equal(await frame.locator('#input-controls input').first().isVisible(),false);
        await click('button[onclick*="checkExplanation(\'B\')"]');
        assert.equal(await frame.locator('button[onclick*="checkExplanation(\'B\')"]').isDisabled(),true);
        assert.match(await frame.locator('#level-info').innerText(),/第 3 \/ 3 关/,'no automatic fourth exercise');
      }else if(point==='GH-02-K01'){
        await fill('#x-position-slider',1.9);await fill('#prediction-input',4);await click('#prediction-panel button[type=submit]');
        assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false);
        for(const x of [1.2,2.8,2.1])await fill('#x-position-slider',x);
        assert.equal(await frame.locator('#core-sample-status .sample-slot.recorded').count(),4);
        await click('#table-options summary');assert.equal(await frame.locator('.func-btn').first().isVisible(),false);await click('#table-options summary');
        // More observations than fit in the stored draft must not erase previously collected left-side evidence.
        await frame.evaluate(()=>{const slider=document.getElementById('x-position-slider');for(let i=0;i<120;i++){slider.value=String(2.3+i/200);slider.dispatchEvent(new Event('input',{bubbles:true}));}const saved=CQSimulationProgress.get();if(saved.state.records.length>100)throw Error('oversized table draft');CQSimulationProgress.set(saved);});
        assert.equal(await frame.locator('#core-sample-status .sample-slot.recorded').count(),4);
        await click('#prediction-panel button[type=submit]');
        assert.equal(await frame.locator('#prediction-input').isVisible(),false);
        if(process.env.CORE_TEST_RESUME==='true')await restoreFrame(()=>document.querySelectorAll('#core-sample-status .sample-slot.recorded').length===4&&!document.getElementById('core-point-question')?.hidden);
        await click('#table-point-options button[value=unchanged]');
      }else if(point==='GH-02-K02'){
        assert.equal(await frame.locator('.preset-btn:visible').count(),3);
        await click('#core-side-options summary');
        await frame.locator('#approach_speed-slider').fill('3');
        await click('#core-side-options summary');
        for(let mode=0;mode<3;mode++){
          if(mode)await frame.locator('.preset-btn').nth(mode).click();
          await click('#mainBtn');await frame.waitForFunction(()=>document.getElementById('statusBadge').textContent==='观察完成');
          if(mode===0){
            assert(await frame.evaluate(()=>{
              const box=id=>document.getElementById(id).getBoundingClientRect();
              return (innerWidth<740||box('canvasWrapper').right<=box('core-side-classification').left)
                &&getComputedStyle(document.querySelector('.controls-panel')).overflowY==='visible';
            }));
            const originalSize=page.viewportSize();
            await page.setViewportSize({width:1024,height:610});
            await click('#core-side-options summary');
            const box=await iframe.boundingBox();
            await page.mouse.move(box.x+box.width*.78,box.y+box.height*.60);
            await page.mouse.wheel(0,2200);
            await frame.waitForFunction(()=>scrollY>0);
            await page.mouse.wheel(0,-2200);
            await frame.waitForFunction(()=>scrollY===0);
            await page.setViewportSize(originalSize);
            await click('#core-side-options summary');
          }
          await frame.locator('#core-side-judgment').selectOption(['same','different','unbounded'][mode]);
          await frame.locator('#side-basis').selectOption('each');await click('#core-side-classification button[type=submit]');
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
        assert.equal(await frame.locator('#jump-next-case').isVisible(),false);
        await frame.locator('#jump-choice').selectOption('cannot');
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
      assert.equal(summary.stageCount,summary.requiredStages.length);
      assert.equal(summary.correct,true);
      await page.waitForFunction(()=>LearningWorkspace.knowledgePrimaryAction()?.kind==='complete');
      assert.match(await page.locator('[data-original-core-status]').innerText(),summary.correct===false?/有结果需要核对/:/已完成/);
      await page.screenshot({path:path.join(output,point+'.png')});
      console.log('PASS',point,scene.sceneType,summary.correct,summary.comparisonCount);
      if (process.env.CORE_TEST_RESUME==='true' && !process.env.CORE_TEST_POINT && point==='GH-02-K02') {
        const skipSuggestion=page.locator('.support-inquiry:visible').getByRole('button',{name:/^(我先自己试|继续当前学习)$/});
        if (await skipSuggestion.count()) {
          await skipSuggestion.first().click();
          await skipSuggestion.first().waitFor({state:'hidden'});
        }
      }
      const pendingHelp=page.getByRole('button',{name:/^(我先自己试|继续当前学习|结束本轮帮助)$/}).filter({visible:true});
      if(await pendingHelp.count()){
        await pendingHelp.first().click();
        await pendingHelp.first().waitFor({state:'hidden'});
      }
      if(process.env.CORE_TEST_EXTENSIONS==='true'){
        assert(await page.evaluate(()=>CoreAdvancedChallenge.open(getUnit(),{source:'synthetic_audit'})));
        const extension=page.locator('[data-core-advanced-challenge]');
        assert.equal(await page.locator('#learning-action-dock').getByText('选做延伸挑战',{exact:true}).count(),0);
        const fillChallenge=async answer=>{
          for(const [field,value] of Object.entries(answer)){
            const input=extension.locator(`[name="${field}"]`);
            if(await input.evaluate(node=>node.tagName)==='SELECT')await input.selectOption(String(value));
            else await input.fill(String(value));
          }
        };
        if(point==='GH-01-K02'){
          const charts=extension.locator('.core-advanced-graph figure');
          assert.equal(await charts.count(),2);
          assert.equal(await charts.first().locator('circle').count(),2);
          assert.equal(await charts.last().locator('circle').count(),0);
        }
        if(point==='GH-02-K02')assert.match(await extension.locator('svg').getAttribute('aria-label'),/左侧趋近 2.*右侧趋近 4/);
        const correct=extensionAnswers[point];
        const [firstField,firstValue]=Object.entries(correct)[0];
        const route=point==='GH-01-K03';
        const wrong=route?{y0:-6,y1:-3,y2:3,y3:3}:{...correct,[firstField]:firstValue+1};
        await fillChallenge(wrong);
        if(route){
          await extension.locator('[name=y0]').fill('');
          assert.equal(await extension.locator('svg circle').count(),3);
          await extension.locator('[name=y0]').fill('-6.0');
        }
        const submit=extension.getByRole('button',{name:'核验我的挑战',exact:true});
        await submit.click();
        const feedback=extension.getByRole('status');
        assert.equal(await feedback.getAttribute('data-correct'),'false');
        assert.match(await feedback.innerText(),/修改后/);
        const solution=require('../app/shared/core-advanced-challenge').tasks[point].answer;
        assert(!(await feedback.innerText()).includes(solution));
        if(route){
          assert.match(await feedback.innerText(),/3 − \(−6\) = 9/);
          assert.equal(await extension.locator('[data-passed=true]').count(),3);
          assert.equal(await extension.locator('[data-passed=false]').getAttribute('data-condition'),'total_rise');
          await page.screenshot({path:path.join(output,'route-diagnosis.png')});
          await extension.locator('.core-advanced-close').click();
          assert(await page.evaluate(()=>CoreLearningActivity.openExtension(getUnit())));
          assert.match(await feedback.innerText(),/3 − \(−6\) = 9/);
          await submit.click();
        }
        await fillChallenge(correct);
        assert.equal(await feedback.isVisible(),false);
        await submit.click();
        assert.equal(await feedback.getAttribute('data-correct'),'true');
        await extension.getByRole('button',{name:'查看核心互动',exact:true}).click();
        await extension.getByRole('button',{name:'收起挑战',exact:true}).click();
        assert(await page.evaluate(()=>analyticsFlushUntilSettled(15000)));
        const userId=await page.evaluate(()=>state.participant.participantId);
        const receipt=await fetch(base+'api/admin/research/selected-participants',{
          method:'POST',headers:{Authorization:`Bearer ${adminToken}`,'Content-Type':'application/json'},
          body:JSON.stringify({userIds:[userId]})
        });
        assert.equal(receipt.status,200);
        const {data:{tables}}=await receipt.json();
        const events=tables.events.map(row=>({id:row.id,generation:row.learning_generation,...JSON.parse(row.payload)}));
        const pointEvents=events.filter(event=>event.unitId===point);
        const checked=pointEvents.filter(event=>event.eventType==='core_extension_submitted');
        assert.deepEqual(checked.map(event=>event.data.is_correct).sort(),[false,true]);
        assert(checked.every(event=>event.data.measured_outcome===false&&event.data.attempt_id&&event.generation>0));
        for(const event of checked){
          assert.equal(Object.values(event.data.conditions).every(Boolean),event.data.is_correct);
          assert.deepEqual(event.data.response,event.data.is_correct?correct:wrong);
        }
        if(route){
          const retry=pointEvents.find(event=>event.eventType==='core_extension_rechecked');
          assert.equal(retry.data.attempt_id,checked.find(event=>!event.data.is_correct).data.attempt_id);
        }
        for(const type of ['opened','core_reference_changed','closed']){
          assert(pointEvents.some(event=>event.eventType==='core_extension_'+type),type);
        }
        for(const record of summary.records){
          const row=pointEvents.find(event=>event.eventId===record.entry.eventId);
          assert(row?.id&&row.generation>0&&row.sceneType===scene.sceneType&&row.data.resource_id,point+' verified core receipt');
          if(row.data.parameters.task==='construction')assert.equal(row.data.parameters.values.length,3);
          if(scene.sceneType==='game')assert.equal(require('../lib/assisted-game-evidence').grade(row.data,point),record.value.correct);
        }
        if(point==='GH-01-K03'){
          const decisions=tables.proactive_decisions.filter(row=>row.unit_id===point&&row.candidate_kind==='task_difficulty');
          const refs=decisions.flatMap(row=>JSON.parse(row.evidence_refs_json));
          assert(refs.some(ref=>ref.serverRechecked&&pointEvents.some(event=>event.id===ref.id)),
            point+' decision evidence joins to a submitted event');
        }
        console.log('PASS extension, core receipts and selected export',point);
      }
    }
    assert.deepEqual(failures,[]);
    console.log('Original courseware evidence:',output);
  }catch(error){if(page&&!page.isClosed()){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});console.error(await page.evaluate(()=>({unit:getUnit()?.id,state:CoreLearningActivity.originalResult(getUnit()),scene:selectedKnowledgeSceneType(getUnit()),page:currentView})).catch(()=>null));}console.error('Evidence:',output);throw error;}
  finally{await browser?.close();if(server.exitCode===null){const closed=new Promise(resolve=>server.once('exit',resolve));server.kill('SIGTERM');await closed;}fs.closeSync(log);fs.rmSync(db,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
