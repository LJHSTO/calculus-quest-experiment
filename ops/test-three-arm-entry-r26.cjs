'use strict';
// Real isolated HTTP preparation and real browser onboarding/configuration.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),net=require('node:net'),crypto=require('node:crypto');
const {spawn}=require('node:child_process'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..'),measures=require('../lib/assessments/three-arm-measures-registry').current(),registry=require('../lib/assessments/functions-limits-registry');
(async()=>{
  const output=fs.mkdtempSync(path.join(root,'tmp/three-arm-entry-r26-'));
  const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});}),base=`http://127.0.0.1:${port}`;
  const env={...process.env,NODE_ENV:'test',HOST:'127.0.0.1',BASE_PATH:'',DB_PATH:path.join(output,'synthetic.db'),ADMIN_TOKEN:crypto.randomBytes(24).toString('hex'),LOCAL_ADMIN_AUTH_BYPASS:'false',MAIN_LEARNING_PROTOCOL_FILE:'',LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',COACH_NARRATION_LLM_ENABLED:'false',PROACTIVE_EXPERIMENT_ID:path.basename(output),PROACTIVE_EXPERIMENT_CHAPTER_ID:'V14-C1',PROACTIVE_POLICY_MODE:'active',PROACTIVE_ASSIGNMENT_SALT:'synthetic-r26',PROACTIVE_PARTICIPATION_MODE:'implicit-pilot',PROACTIVE_EXPERIMENT_ARMS:'treatment_full',PROACTIVE_DISPLAY_ARMS:'treatment_full',RESEARCH_CONTROLS_ENABLED:'true',RESEARCH_CONTROLS_DEMO:'true',LEARNER_ONBOARDING_REQUIRED:'true',APP_VERSION:'isolated-three-arm-entry-r26',RATE_LIMIT_MAX:'5000'};
  const log=fs.openSync(path.join(output,'server.log'),'w'),server=spawn(process.execPath,['server.js',String(port)],{cwd:root,env,stdio:['ignore',log,log]});
  let browser,page,token;const errors=[],checks=[],introductions=[];
  const account={nickname:'三组入课合成'+Date.now(),password:crypto.randomBytes(18).toString('hex')};
  const api=async(route,arm,body)=>{const response=await fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Study-Arm':arm,...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});const payload=await response.json();assert.equal(response.status,200,route+': '+JSON.stringify(payload));return payload;};
  async function completeTour(){
    const tour=page.locator('#workspace-operation-tour');await tour.waitFor();
    for(let count=0;count<10&&await tour.count();count++){
      const key=await tour.getAttribute('data-step'),next=tour.locator('[data-guide-next]');
      if(!await next.isEnabled()){
        if(key==='path'){await page.locator('#lesson-rail-toggle').click();await page.locator('#lesson-rail-toggle').click();}
        if(key==='lecture'){await page.locator('[data-openmaic-state=ready]').first().waitFor();await page.locator('[data-classroom-action=play]').click();}
        if(key==='scenes'){await page.locator('[data-knowledge-scene=simulation]').click();await page.locator('iframe[data-courseware-frame]').waitFor({state:'visible'});}
        if(key==='assistant')await page.locator('#workspace-tools-toggle').click();
        if(key==='help')await require('./operation-guide-help.cjs')(tour);
        if(key==='notes'){await tour.locator('[data-guide-note-blank]').click();await page.locator('[data-knowledge-note-input]').fill('合成共同操作指引');await page.locator('[data-knowledge-note-save]').click();}
      }
      await next.click();
    }
    await page.locator('#learner-setup[open]').waitFor();
  }
  try{
    for(let i=0;i<150;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}if(server.exitCode!==null)throw Error('隔离服务启动失败');await new Promise(resolve=>setTimeout(resolve,100));}
    token=(await api('/api/auth/register','A',account)).token;
    browser=await chromium.launch({channel:'chrome',headless:true});
    for(const arm of ['A','B','C']){
      const state=(await api('/api/study/state',arm)).data,survey=(await api('/api/study/survey?stage=baseline',arm)).data;
      await api('/api/study/survey',arm,{stage:'baseline',answers:Object.fromEntries(survey.items.map(q=>[q.id,q.type==='text'?'合成回答':q.type==='choice'?Math.min(2,q.options.length):3]))});
      const bank=registry.forVersion(registry.versionForRun(state.run));
      await api('/api/learning/quiz/submit',arm,{chapterId:'V14-C1',unitId:'V14-C1-pre',phase:'pre',answers:bank.questions('pre',state.run.assessmentOrder[0]).map(q=>({questionId:q.id,response:q.type==='short_answer'?'__unknown__':q.type==='multiple'?q.answer:q.answer[0]}))});
      assert.equal((await api('/api/study/state',arm)).data.preparation.stage,'orientation');
      const context=await browser.newContext({viewport:{width:1440,height:1000}});page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(arm+': '+e.message));
      await page.goto(base+'/?study='+arm);await page.locator('#app-loader.hidden').waitFor({state:'attached'});await page.locator('#login-identifier').fill(account.nickname);await page.locator('#login-password').fill(account.password);await page.locator('#login-submit').click();await page.locator('#auth-gate').waitFor({state:'hidden'});
      try{await page.locator('[data-view=learn]').first().click({timeout:2500});}catch(error){if(!await page.locator('#learner-setup[open][data-mode=orientation]').isVisible())throw error;}
      if(!await page.locator('#learner-setup[open][data-mode=orientation]').isVisible())await page.locator('[data-quiz-path-action=pilot-next]').last().click();
      await page.locator('#learner-setup[open][data-mode=orientation]').waitFor();introductions.push(await page.locator('#learner-setup .learner-setup-body').innerText());
      assert.equal((await api('/api/study/state',arm)).data.run.firstSessionClock.pausedForConfiguration,false);
      for(const q of measures.onboardingChecks)await page.locator(`input[name="orientation-${q.id}"][value="${q.options.find(o=>o.value!==q.correctValue).value}"]`).check();
      await page.getByRole('button',{name:'确认操作方法，继续',exact:true}).click();await page.locator('.learner-orientation-feedback').first().waitFor();assert.equal((await api('/api/study/state',arm)).data.orientation.status,'pending');
      for(const q of measures.onboardingChecks)await page.locator(`input[name="orientation-${q.id}"][value="${q.correctValue}"]`).check();
      await page.getByRole('button',{name:'确认操作方法，继续',exact:true}).click();await completeTour();
      await page.waitForFunction(()=>ThreeArmStudyUI.run?.firstSessionClock?.pausedForConfiguration===true);
      assert.equal(await page.locator('#learner-setup').getAttribute('data-mode'),arm==='A'?'fixed':'preferences');
      if(arm==='A')assert.equal(await page.locator('#learner-setup input[type=radio],#learner-setup select').count(),0);
      const initial=(await api('/api/study/state',arm)).data.run.firstSessionClock;
      if(arm==='A'){
        await page.waitForTimeout(5400);const continued=(await api('/api/study/state',arm)).data.run.firstSessionClock;
        assert(continued.elapsedSeconds-initial.elapsedSeconds<=1,'配置时间不挤占共同活动预算');assert(continued.excludedConfigurationSeconds>=5);assert.equal(continued.pausedForConfiguration,true);
      }
      await page.getByRole('button',{name:'稍后继续',exact:true}).click();
      await page.waitForFunction(()=>ThreeArmStudyUI.run?.firstSessionClock?.pausedForConfiguration===false);
      assert.equal((await api('/api/study/state',arm)).data.run.configurationTiming.active,null);
      await page.locator('#auth-menu-toggle').click();await page.locator('#account-learning-preferences').click();await page.locator('#learner-setup[open]').waitFor();
      await page.waitForFunction(()=>ThreeArmStudyUI.run?.firstSessionClock?.pausedForConfiguration===true);
      if(arm==='A')await page.getByRole('button',{name:'我已了解，开始学习',exact:true}).click();
      else{await page.getByRole('button',{name:'先使用全部默认设置',exact:true}).click();await page.getByRole('button',{name:'保存并开始学习',exact:true}).click();}
      await page.locator('#learner-setup').waitFor({state:'hidden'});await page.locator('[data-openmaic-state=ready]').first().waitFor();
      const configured=(await api('/api/study/state',arm)).data;assert.equal(configured.preparation.stage,'ready');assert.equal(configured.run.firstSessionClock.pausedForConfiguration,false);assert.equal(configured.run.configurationTiming.active,null);assert(configured.run.configurationTiming.episodes.some(e=>e.status==='completed'));
      await page.waitForFunction(()=>state.analytics?.interactionEvidence?.['GH-01-K01']?.lecturePagesSeen?.pages?.includes(1));
      await page.locator('.openmaic-page-nav').getByRole('button',{name:'下一讲解页',exact:true}).click();await page.locator('[data-openmaic-state=ready]').first().waitFor();
      await page.waitForFunction(()=>state.analytics?.interactionEvidence?.['GH-01-K01']?.lecturePagesSeen?.pages?.includes(2));
      await page.locator('[data-workspace-canvas=interactive]').click();await page.locator('[data-knowledge-scene=simulation]').click();
      const iframe=page.locator('.multi-scene-scene-panel:not([hidden]) iframe[data-courseware-frame]');await iframe.waitFor({state:'visible'});const frame=await(await iframe.elementHandle()).contentFrame();await frame.locator('.r8-figure').waitFor();
      const figure=await frame.locator('.r8-figure').boundingBox();assert(figure.width>180&&figure.height>180,'真实入课互动图形不能折叠为空白');
      await page.screenshot({path:path.join(output,arm+'-完成准备进入互动.png')});checks.push({arm,orientationRetries:true,configurationTiming:true,readOnly:arm==='A',interactiveFigure:figure});
      await context.close();
    }
    assert.equal(introductions[0],introductions[1]);assert.equal(introductions[1],introductions[2]);assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed:true,scope:'baseline/pretest via real HTTP; common introduction, retry, shared operation guide, configuration pause/resume/save and interactive entry via browser',checks,errors},null,2));
    console.log(JSON.stringify({passed:true,output,checks,errors}));
  }catch(error){if(page&&!page.isClosed()){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({message:error.message,checks,errors,ui:await page.evaluate(()=>({mode:document.querySelector('#learner-setup')?.dataset.mode,step:document.querySelector('#workspace-operation-tour')?.dataset.step,unit:typeof currentUnitId==='string'?currentUnitId:null})).catch(()=>null)},null,2));}throw error;}
  finally{if(browser)await browser.close();if(server.exitCode===null){const closed=new Promise(resolve=>server.once('exit',resolve));server.kill();await closed;}fs.closeSync(log);}
})().catch(error=>{console.error(error);process.exitCode=1});
