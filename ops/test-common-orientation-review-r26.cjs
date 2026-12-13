'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..'),prefs=require('../app/shared/learner-preferences');
const measures=require('../lib/assessments/three-arm-measures-r26');
const output=path.join(root,'tmp/common-orientation-review-r26');fs.mkdirSync(output,{recursive:true});
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1366,height:900}}),errors=[],writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  let arm='A',stage='orientation',run,review,timingGate=null;
  const timingVisibility=[];
  const orientation=()=>({required:true,status:stage==='orientation'?'pending':'complete',version:measures.version,introduction:measures.commonFeatureIntroduction,items:measures.onboardingChecks.map(({id,text,options})=>({id,prompt:text,options}))});
  const reply=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{ok:true,data}:data)});
  try{
    await page.route('http://localhost/**',async route=>{
      const request=route.request(),pathname=new URL(request.url()).pathname,body=request.method()==='POST'?request.postDataJSON():null;
      if(body)writes.push({arm,path:pathname,body});
      if(pathname==='/api/learning/learner-preferences'){if(body){stage='ready';run={...run,configuredAt:'2026-11-16T10:01:00Z',pausedForConfiguration:false};}return reply(route,{study:run,generation:1,record:{generation:1,revision:body?2:1,answers:body?.answers||prefs.defaults()},enabled:arm!=='A',configurationWindow:{kind:stage==='configuration'?'initial_configuration':'fixed_configuration'},preparation:{required:true,stage}});}
      if(pathname==='/api/study/state')return reply(route,{run,orientation:orientation(),preparation:{required:true,stage},judgment:{status:'locked',unlockAt:null},posttestComplete:false});
      if(pathname==='/api/study/orientation'){
        const bad=measures.onboardingChecks.filter(q=>body.answers[q.id]!==q.correctValue);
        if(bad.length)return reply(route,{ok:false,message:'请看操作说明，再试一次。',itemFeedback:bad.map(q=>({id:q.id,correct:false,explanation:q.explanation}))},400);
        stage='configuration';run={...run,functionOrientationAt:'2026-11-16T10:00:00Z'};return reply(route,{run,orientation:orientation(),preparation:{required:true,stage}});
      }
      if(pathname==='/api/study/configuration-time'){
        if(body.action==='open'){
          timingVisibility.push({arm,visible:await page.locator('#learner-setup').isVisible(),mode:await page.locator('#learner-setup').getAttribute('data-mode')});
          if(timingGate){const gate=timingGate;timingGate=null;gate.started();await gate.promise;}
        }
        run={...run,pausedForConfiguration:body.action==='open'};return reply(route,{run,preparation:{required:true,stage},timing:{}});
      }
      if(pathname==='/api/study/confirm-defaults'){stage='ready';run={...run,configuredAt:'2026-11-16T10:01:00Z',pausedForConfiguration:false};return reply(route,run);}
      if(pathname==='/api/study/review')return reply(route,review);
      if(pathname==='/api/study/review-pulse')return reply(route,{remainingSeconds:0});
      return route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta charset="utf-8"><body></body></html>'});
    });
    const load=async()=>{
      await page.goto('http://localhost/');await page.evaluate(()=>localStorage.clear());
      for(const css of ['styles.css','app/main/learner-setup.css'])await page.addStyleTag({path:path.join(root,css)});
      await page.addScriptTag({path:path.join(root,'app/shared/learner-preferences.js')});
      await page.evaluate(arm=>{
        window.StudyEntry={arm};window.state={authToken:'synthetic',participant:{participantId:'synthetic-'+arm},submittedQuizzes:[],completed:[]};
        window.currentView='home';window.currentUnitId='GH-01-K01';window.StudyStages={reviewWindow:()=>({allowed:true})};
        window.getUnit=()=>({id:'GH-01-K01',type:'knowledge',label:'输入、输出和函数规则'});
        window.switchView=view=>currentView=view;window.ensureChapterLoaded=async()=>{};window.syncLearningSnapshot=async()=>{};window.agenticUnlockUnit=()=>{};
        window.clockUpdates=[];window.FirstSessionBudget={update:run=>clockUpdates.push(run?.pausedForConfiguration)};window.OperationGuide={open:async()=>true};window.KnowledgeAssistant={reloadLearnerPolicy:async()=>{},refreshSupportSurface(){}};
      },arm);
      for(const file of ['three-arm-study.js','learner-setup.js'])await page.addScriptTag({path:path.join(root,'app/main',file)});
    };
    const introductions=[];
    for(arm of ['A','B','C']){
      stage='orientation';run={id:'synthetic-'+arm,arm,editable:arm!=='A',linkedFeedback:arm==='B',configurationTimingPolicy:'exclude_configuration_ui_v1'};await load();
      await page.evaluate(()=>LearnerSetup.open());
      assert.equal(await page.locator('[data-function-dimension]').count(),6);
      assert.equal(await page.locator('[data-orientation-item]').count(),2);
      introductions.push(await page.locator('#learner-setup .learner-setup-body').innerText());
      assert.equal(writes.filter(w=>w.arm===arm&&w.path.endsWith('configuration-time')).length,0,'共同功能介绍不能排除出共同活动时钟');
      if(arm==='A'){await page.screenshot({path:path.join(output,'三组共同功能介绍.png')});await page.setViewportSize({width:390,height:844});assert(await page.locator('#learner-setup').evaluate(n=>n.scrollWidth<=n.clientWidth+1),'窄屏介绍不得横向溢出');await page.setViewportSize({width:1366,height:900});}
      for(const q of measures.onboardingChecks)await page.locator(`input[name="orientation-${q.id}"][value="${q.options.find(o=>o.value!==q.correctValue).value}"]`).check();
      await page.getByRole('button',{name:'确认操作方法，继续',exact:true}).click();
      await page.locator('.learner-orientation-feedback').first().waitFor();
      assert.equal(await page.locator('#learner-setup').getAttribute('data-mode'),'orientation');
      assert.equal(await page.locator('.learner-orientation-feedback').count(),2,'每组均得到相同操作性纠正');
      for(const q of measures.onboardingChecks)await page.locator(`input[name="orientation-${q.id}"][value="${q.correctValue}"]`).check();
      await page.getByRole('button',{name:'确认操作方法，继续',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('#learner-setup').dataset.mode!=='orientation');
      if(arm==='A'){
        assert.equal(await page.locator('#learner-setup').getAttribute('data-mode'),'fixed');
        assert.equal(await page.locator('#learner-setup input[type=radio],#learner-setup select').count(),0,'A不得制造配置选择或理由');
        assert.equal(await page.locator('.learner-settings-overview [data-dimension]').count(),6);
        assert.equal(writes.filter(w=>w.arm==='A'&&w.path.includes('confirm-defaults')).length,0,'必须明确读过之后才确认');
        await page.screenshot({path:path.join(output,'A-统一配置只读.png')});
        await page.waitForTimeout(5100);
        const pulses=writes.filter(w=>w.arm==='A'&&w.path.endsWith('configuration-time'));assert(pulses.length>=2,'可见配置窗口每5秒续租');assert(pulses.every(w=>w.body.action==='open'&&w.body.sessionId===pulses[0].body.sessionId));
        await page.getByRole('button',{name:'我已了解，开始学习',exact:true}).click();
        await page.locator('#learner-setup').waitFor({state:'hidden'});
        assert.equal(writes.filter(w=>w.arm==='A'&&w.path.includes('learner-preferences')).length,0);
        assert.equal(writes.filter(w=>w.arm==='A'&&w.path.endsWith('configuration-time')&&w.body.action==='pause').length,0,'成功确认由服务端收尾，不额外pause');
      }else{
        assert.equal(await page.locator('#learner-setup').getAttribute('data-mode'),'preferences');
        assert(await page.locator('#learner-setup input[type=radio]').count()>0);
        await page.getByRole('button',{name:'稍后继续',exact:true}).click();await page.waitForTimeout(80);
        const pulses=writes.filter(w=>w.arm===arm&&w.path.endsWith('configuration-time'));assert(pulses.some(w=>w.body.action==='open'));assert.equal(pulses.at(-1).body.action,'pause','关闭卡片暂停配置计时');assert.equal(pulses[0].body.sessionId,pulses.at(-1).body.sessionId);
      }
    }
    assert.equal(introductions[0],introductions[1]);assert.equal(introductions[1],introductions[2]);
    // A slow timing response must not leave a blank interval counted as visible
    // configuration, and a quick save must wait for the already-sent open.
    for(arm of ['A','B','C']){
      stage='configuration';run={id:'slow-timing-'+arm,arm,editable:arm!=='A',linkedFeedback:arm==='B',configurationTimingPolicy:'exclude_configuration_ui_v1'};await load();
      let release,started;const opened=new Promise(resolve=>{started=resolve;});timingGate={started,promise:new Promise(resolve=>{release=resolve;})};
      await page.evaluate(()=>{LearnerSetup.open();});await opened;
      assert(await page.locator('#learner-setup').isVisible(),'计时请求回包之前配置卡已经可见');
      const before=writes.length;
      if(arm==='A')await page.getByRole('button',{name:'我已了解，开始学习',exact:true}).click();
      else{await page.getByRole('button',{name:'先使用全部默认设置',exact:true}).click();await page.locator('.learner-priorities input[value=try_default]').check();await page.getByRole('button',{name:/保存修改并返回学习|保存并开始学习/}).click();}
      await page.waitForTimeout(80);
      assert(!writes.slice(before).some(w=>w.path.endsWith('confirm-defaults')||w.path.endsWith('learner-preferences')),'确认/保存不得越过待回包的计时open');
      release();await page.locator('#learner-setup').waitFor({state:'hidden'});
      assert(writes.slice(before).some(w=>w.path.endsWith(arm==='A'?'confirm-defaults':'learner-preferences')));
    }
    assert(timingVisibility.every(entry=>entry.visible&&['fixed','preferences'].includes(entry.mode)),'三组只能在配置卡实际显示后启动配置计时');
    const phase={id:'first',title:'第一阶段',points:['GH-01-K01'],started:true,configuration:{revision:1,at:'2026-11-16T10:00:00Z',answers:prefs.defaults()},results:[],rounds:[{id:'help-1',at:'2026-11-16T10:01:00Z',scope:'GH-01-K01',sceneType:'simulation',initiator:'agent_ask',response:'accepted',seen:true,depth:'L2',helpSeenAt:'2026-11-16T10:02:00Z',check:'incorrect',checkAt:'2026-11-16T10:03:00Z',followups:1}]};
    phase.results=[{id:'answer-1',unitId:'GH-01-K01-formative',questionId:'q1',correct:false,at:'2026-11-16T10:05:00Z'}];
    const records=[];
    for(arm of ['B','C']){
      run={id:'synthetic-'+arm,arm,editable:true,linkedFeedback:arm==='B'};
      review={run,reviewFactsPolicy:'matched-facts-r26',ordinary:{answered:1,scored:1,correct:0},results:phase.results,configurationHistory:[phase.configuration],phases:[phase],linked:arm==='B'?[]:null,pendingStage:{id:'first',title:'第一阶段'},reviewWindow:{remainingSeconds:0,minimumSeconds:90}};
      await page.evaluate(async run=>{ThreeArmStudyUI.setRun(run);await ThreeArmStudyUI.openReview();},run);
      assert.equal(await page.locator('[data-linked-feedback]').count(),arm==='B'?1:0);
      assert.equal(await page.locator('input[name=review-decision]').count(),2,'B/C配置机会相同');
      if(arm==='B')await page.getByRole('button',{name:'查看原始记录',exact:true}).click();
      assert(await page.locator('[data-review-facts]').isVisible());
      assert.equal(await page.locator('[data-fact-kind=configuration]').count(),1);
      assert.equal(await page.locator('[data-fact-kind=help]').count(),1);
      assert.equal(await page.locator('[data-fact-kind=check]').count(),1);
      assert.equal(await page.locator('[data-fact-kind=assessment]').count(),1);
      records.push(await page.locator('[data-review-facts]').innerText());
      await page.screenshot({path:path.join(output,arm+'-同等原始记录.png')});
      await page.getByRole('button',{name:'返回学习',exact:true}).click();await page.waitForTimeout(60);
    }
    assert.equal(records[0],records[1],'B/C原始事实与可访问记录应完全相同');
    stage='ready';run={id:'old-preview',arm:'C',mode:'preview',editable:true,linkedFeedback:false,previewProtocolUpdateAvailable:true};
    await page.evaluate(async run=>{ThreeArmStudyUI.setRun(run);await ThreeArmStudyUI.openTasks();},run);
    assert((await page.locator('.study-preview-update').innerText()).includes('本轮保留旧版题目与记录'));
    await page.getByRole('button',{name:'开始新一轮体验（保留本轮记录）',exact:true}).click();
    await page.getByRole('button',{name:'确认从头开始',exact:true}).waitFor();
    assert.equal(writes.filter(w=>w.path.endsWith('preview/new')).length,0,'打开新版提示或确认页不能自动新建轮次');
    assert.deepEqual(errors,[]);console.log('r26共同准备与回顾通过：三组同介绍同操作检查及纠正、A只读确认、B/C等事实等配置机会、B仅多关联视图。');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
