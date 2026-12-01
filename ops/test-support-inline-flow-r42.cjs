'use strict';
// Local fixture: real core workbench, support surfaces and controls; delayed
// transitions simulate lost replies and rapid/competing student actions.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
async function main(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
  page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(8000);
  try{
    await page.route('http://localhost:41732/**',route=>route.fulfill({contentType:'text/html',body:'<!DOCTYPE html><html lang="zh-CN"><meta charset="UTF-8"><body><div id="learn-view"><div class="core-learning-workspace"><div class="workspace-canvas-toolbar"></div><main class="player"><div class="multi-scene-scene-panel"><div class="multi-scene-selected-resource has-resource"><div data-core-learning-task data-knowledge-scene-stage class="core-learning-activity"></div></div></div></main><aside class="workspace-chat-pane" hidden></aside></div></div></body></html>'}));
    await page.goto('http://localhost:41732/');
    await page.addStyleTag({path:path.join(root,'app/main/core-learning-activity.css')});
    await page.addStyleTag({path:path.join(root,'app/main/learning-workspace.css')});
    await page.addStyleTag({content:'[hidden]{display:none!important}.core-learning-workspace{display:block!important}.core-learning-activity{height:680px;overflow:auto}.workspace-chat-pane{position:fixed;right:0;top:0;width:360px;height:90vh;overflow:auto;background:white;z-index:20}.support-cycle button{white-space:normal}'});
    await page.evaluate(()=>{
      window.unit={id:'GH-01-K01',chapterId:'V14-C1',type:'knowledge'};
      window.currentUnitId=unit.id;window.currentView='learn';window.getUnit=()=>unit;
      window.state={participant:{participantId:'synthetic-inline-flow'},analytics:{interactionEvidence:{}}};
      window.learningSnapshotGeneration=1;window.ThreeArmStudyUI={run:{id:'synthetic-inline-round'}};
      window.analyticsEvidenceBucket=id=>state.analytics.interactionEvidence[id]||=( {} );
      window.analyticsTrack=()=>{};window.saveState=()=>{};window.knowledgeSceneDisplayLabel=type=>type;
      window.commands=[];window.sent=[];window.reportCommitted=false;window.reportId='';
      window.snap={ownerKey:'synthetic-inline-flow',runId:'synthetic-inline-round',learningGeneration:1,generation:1,scopeKey:unit.id,unitId:unit.id,unitType:'knowledge',sceneType:'core',signedIn:true,active:true,locked:false,taskReady:true,view:{placement:'inline',modality:'tip',format:'plain'},researchControls:{enabled:true,revision:1},taskMessages:[],supportCycle:{id:'9d4c61d4-3914-4822-9d6d-ba2cdef88692',scope:unit.id,sceneType:'core',status:'awaiting_confirmation',inquiry:{purpose:'difficulty',text:'一起核对这个输入对应几个输出。',exposure:{at:new Date().toISOString()}},rounds:0,profile:{supportFollowups:1}}};
      window.switchView=view=>{currentView=view;snap={...snap,active:view==='learn'};KnowledgeAssistant.refreshSupportSurface();};
      window.LearningWorkspace={showTask({hideAssistant=false}={}){if(hideAssistant)document.querySelector('.workspace-chat-pane').hidden=true;},showHelp(){document.querySelector('.workspace-chat-pane').hidden=false;},openCore(){return true;},refreshCoreTaskGate(){}};
      window.KnowledgeAssistant={
        designSpaceSnapshot:()=>snap,
        createSupportContent(){return SupportCycleUI.render(snap);},
        refreshSupportSurface(){snap={...snap,supportBusy:SupportCycleUI.busy};ProactiveSurface.sync(snap);},observeSupportOffer(){},trackSupportSurface(){},finishTaskDiscussion(){},
        createTaskMessage(m){const n=document.createElement('p');n.textContent=m.content;return n;},
        async supportCycleRequest(command){
          commands.push({...command});await new Promise(r=>setTimeout(r,120));
          const cycle=snap.supportCycle;let update={};
          if(command.action==='report'){
            if(!reportCommitted){reportCommitted=true;reportId=command.requestId;throw new Error('模拟响应中断，请重试');}
            if(command.requestId!==reportId)throw new Error('重复建立帮助轮次');
            update={status:'offered',rounds:1,content:{message:'先比较同一个输入在两台机器中的输出。',nextStep:'再换一个输入观察。'},plan:{primaryGoal:'cognitive'},assistanceActions:[{id:'example',label:'演示一组计算',preview:'展示一个不同输入的输出。'}]};
          }else if(command.action==='accept')update={status:'engaged'};
          else if(command.action==='start_check')update={status:'awaiting_check',check:{id:'q-check',prompt:'选出与图像相符的一项。',options:[{value:'a',label:'选项甲'},{value:'b',label:'选项乙'}]}};
          else if(['submit_check','skip_check','close','decline'].includes(command.action))update={status:'closed'};
          snap={...snap,supportCycle:{...cycle,...update}};return {cycles:[snap.supportCycle]};
        },
        async askInTask(text){sent.push(text);snap={...snap,busy:true,responsePending:true};this.refreshSupportSurface();await new Promise(r=>setTimeout(r,120));snap={...snap,busy:false,responsePending:false,taskMessages:[{id:'u',role:'user',content:text,contextRef:{supportCycleId:snap.supportCycle.id}},{id:'a',role:'assistant',content:'比较其他输入，找一个反例。',contextRef:{supportCycleId:snap.supportCycle.id}}]};return true;}
      };
    });
    for(const file of ['app/shared/core-learning-task.js','app/main/core-learning-activity.js','app/main/support-cycle.js','app/main/task-support.js','app/main/proactive-surface.js'])await page.addScriptTag({path:path.join(root,file)});
    await page.evaluate(()=>{CoreLearningActivity.mount(document.querySelector('[data-core-learning-task]'),unit);KnowledgeAssistant.refreshSupportSurface();});
    const core=page.locator('[data-core-learning-task]'),panel=core.locator(':scope > .task-support-panel');
    await panel.waitFor();
    assert.equal(await panel.evaluate(n=>n.previousElementSibling.dataset.coreStep),'prediction');
    await page.evaluate(()=>window.originalPanel=document.querySelector('.task-support-panel'));
    await core.locator('[data-core-step=prediction] [data-choice=uncertain]').click();
    assert.equal(await panel.evaluate(n=>n.previousElementSibling.dataset.coreStep),'exploration');
    assert(await panel.evaluate(n=>n===originalPanel),'redraw must retain the help DOM');
    await core.locator('[data-core-condition]').first().click();
    assert(await panel.evaluate(n=>n===originalPanel),'exploring cannot detach the active invitation');
    assert.equal(await page.evaluate(()=>TaskSupport.canLeaveUnit('next-lesson')),false);
    const accept=panel.getByRole('button',{name:'请知点讲一下',exact:true});
    await accept.evaluate(n=>{n.click();n.click();});
    await page.waitForFunction(()=>!SupportCycleUI.busy);
    assert.equal(await page.evaluate(()=>commands.filter(c=>c.action==='report').length),1);
    assert.match(await panel.innerText(),/模拟响应中断/);
    await accept.click();await page.waitForFunction(()=>snap.supportCycle.status==='offered'&&!SupportCycleUI.busy);
    assert.equal(await page.evaluate(()=>new Set(commands.filter(c=>c.action==='report').map(c=>c.requestId)).size),1,'retry must keep the same request id');
    const progress=await page.evaluate(()=>structuredClone(CoreLearningActivity.progress(unit)));
    await panel.getByRole('button',{name:'回到当前任务',exact:true}).click();
    await page.waitForFunction(()=>snap.supportCycle.status==='engaged'&&document.activeElement?.dataset.coreStep==='exploration');
    assert.deepEqual(await page.evaluate(()=>CoreLearningActivity.progress(unit)),progress,'focus does not alter the learner attempt');
    assert.equal(await panel.locator('.support-assistance-tool').first().isVisible(),false,'optional tool permission does not crowd the help');
    await panel.locator('.task-compose-details summary').click();
    const draft=panel.getByRole('textbox',{name:'向知点提问'});
    await draft.fill('还要看哪些输入？');
    await page.evaluate(()=>{snap={...snap,pilotRevision:1};KnowledgeAssistant.refreshSupportSurface();});
    assert.equal(await draft.inputValue(),'还要看哪些输入？');
    await draft.evaluate(n=>{n.form.requestSubmit();n.form.requestSubmit();});
    await page.waitForFunction(()=>sent.length===1);
    assert.equal(await page.evaluate(()=>TaskSupport.canSwitchScene('slide')),false,'pending response cannot be discarded on tab change');
    await page.waitForFunction(()=>!snap.responsePending);
    await panel.getByText('比较其他输入，找一个反例。',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>sent.length),1);
    // Move the same cycle to the independent right-hand tray. Closing the
    // tray returns to the task; locating the cycle opens it again.
    await page.evaluate(()=>{snap={...snap,view:{...snap.view,placement:'sidebar'}};KnowledgeAssistant.refreshSupportSurface();TaskSupport.locate();});
    const sidebar=page.locator('.workspace-chat-pane>.learning-support-surface:not([hidden])');
    await sidebar.waitFor();assert.equal(await panel.count(),0);
    assert.equal(await sidebar.locator('[data-support-cycle-id]').count(),1);
    await sidebar.getByRole('button',{name:'回到当前任务',exact:true}).click();
    await page.locator('.workspace-chat-pane').waitFor({state:'hidden'});
    await page.evaluate(()=>TaskSupport.locate());await sidebar.waitFor();
    await sidebar.getByRole('button',{name:'独立检验',exact:true}).click();
    await sidebar.locator('[data-independent-check="true"]').waitFor();
    assert.equal(await core.isVisible(),false,'answer-bearing workbench hidden during independent check');
    assert.equal(await sidebar.locator('.task-response-form').count(),0,'check is independent');
    assert.equal(await page.evaluate(()=>TaskSupport.canLeaveUnit('next-lesson')),false);
    await sidebar.getByRole('button',{name:'选项甲',exact:true}).click();
    await sidebar.getByRole('button',{name:'提交独立检查',exact:true}).evaluate(n=>{n.click();n.click();});
    await page.waitForFunction(()=>snap.supportCycle.status==='closed'&&!SupportCycleUI.busy);
    assert.equal(await page.evaluate(()=>commands.filter(c=>c.action==='submit_check').length),1);
    assert(await core.isVisible());assert.equal(await page.evaluate(()=>TaskSupport.canLeaveUnit('next-lesson')),true);
    await page.evaluate(()=>{snap={...snap,supportCycle:{...snap.supportCycle,status:'engaged'}};KnowledgeAssistant.refreshSupportSurface();switchView('home');});
    assert.equal(await page.evaluate(()=>TaskSupport.canLeaveUnit('next-lesson')),false,'home navigation must not bypass an unresolved visible help');
    await page.waitForFunction(()=>currentView==='learn');
    assert.deepEqual(errors,[]);
    console.log('PASS r42 inline anchor, retry idempotency, task focus, draft/rapid-submit guards, distinct sidebar, independent check, home guard');
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
