'use strict';
// Isolated sequence run. The learner fills the real questionnaire, reaches the
// pretest, and finishes the common operation guide through the browser.
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {chromium}=require('playwright-core');
const measures=require('../lib/assessments/three-arm-measures-registry').current();
const root=path.resolve(__dirname,'..');

async function main(){
  const output=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cq-survey-guide-')));
  let version,dbDir;
  for(let i=0;i<20;i++){
    version='r'+crypto.randomInt(1000,10000);
    dbDir=path.join(root,'data/rehearsal/team-test',version);
    try{fs.mkdirSync(dbDir,{mode:0o700});break;}catch(error){if(error.code!=='EEXIST'||i===19)throw error;}
  }
  const port=await new Promise(resolve=>{const socket=net.createServer();socket.listen(0,'127.0.0.1',()=>{const p=socket.address().port;socket.close(()=>resolve(p));});});
  const base='http://127.0.0.1:'+port+'/calculus_quest';
  const adminToken=crypto.randomBytes(32).toString('hex'),password='QA-'+crypto.randomBytes(16).toString('hex');
  const env={...process.env,NODE_ENV:'development',HOST:'127.0.0.1',BASE_PATH:'/calculus_quest',
    TEAM_TEST_CHANNEL:'sequence',TEAM_TEST_PUBLIC_ORIGIN:'',LOCAL_REVIEW_MODE:'false',
    DB_PATH:path.join(dbDir,'sequence-'+version+'.db'),TEAM_TEST_LOCAL_VERSION:version,
    ADMIN_TOKEN:adminToken,LOCAL_ADMIN_AUTH_BYPASS:'false',LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',
    ASSESSMENT_LLM_ENABLED:'false',COACH_NARRATION_LLM_ENABLED:'false',MAIN_LEARNING_PROTOCOL_FILE:'',
    PROACTIVE_EXPERIMENT_ID:path.basename(output),APP_VERSION:'isolated-survey-guide',RATE_LIMIT_MAX:'5000',
    SENTRY_DSN:'',SERVER_SENTRY_DSN:'',BROWSER_SENTRY_DSN:''};
  const log=fs.openSync(path.join(output,'server.log'),'w',0o600);
  const instance=spawn(process.execPath,[path.join(root,'server.js'),String(port)],{cwd:root,env,stdio:['ignore',log,log]});
  let browser,page;
  const errors=[];
  async function api(route,body,token){
    const response=await fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Study-Arm':'assigned',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
    const json=await response.json();assert.equal(response.status,200,route+': '+(json.code||json.message||response.status));return json;
  }
  try{
    for(let i=0;i<150;i++){
      try{if((await fetch(base+'/api/health')).ok)break;}catch{}
      if(instance.exitCode!==null)throw Error('Isolated service could not start');
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const invitation=(await api('/api/admin/three-arm/team-invitation',{arm:'B',sessionId:'QA-survey-guide'},adminToken)).data;
    const registration=invitation.registrationUrl.split('#registration=')[1];
    const token=(await api('/api/auth/register',{password,registrationToken:decodeURIComponent(registration)})).token;
    await api('/api/study/enroll',{},token);
    browser=await chromium.launch({channel:'chrome'});
    page=await browser.newPage({viewport:{width:1470,height:836}});
    page.setDefaultTimeout(25000);
    page.on('pageerror',error=>errors.push(error.message));
    const raw=fs.readFileSync(path.join(root,'index.html'),'utf8');
    const files=[...raw.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m=>m[1].split('?')[0]).filter(file=>!file.startsWith('app/main/error-monitoring.js'));
    const bundle=files.map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n;\n');
    await page.route('**/assets/learning-runtime.js*',route=>route.fulfill({contentType:'text/javascript',body:bundle}));
    await page.goto(base+'/?study=assigned');
    for(const file of ['app/main/learner-setup.css','app/main/learning-workspace.css'])await page.addStyleTag({path:path.join(root,file)});
    await page.locator('#login-identifier').fill(invitation.code);await page.locator('#login-password').fill(password);
    await page.locator('#login-submit').click();await page.locator('#auth-gate').waitFor({state:'hidden'});
    const survey=page.locator('#three-arm-dialog[open].study-survey-dialog');
    if(!await survey.isVisible())await page.locator('[data-view=learn]').first().click();
    await survey.waitFor();
    assert.equal(await survey.locator('legend').filter({hasText:/^[BPF]\d+\s/}).count(),0,'visible codes should not leak into item wording');
    assert.ok(await survey.locator('[data-study-question]').count()>0,'stable instrument IDs remain in the form');
    const widths=[{width:1470,height:836},{width:800,height:620},{width:390,height:740}];
    for(const size of widths){
      await page.setViewportSize(size);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const fit=await survey.evaluate(n=>{
        const short=[...n.querySelectorAll('.study-choice-short')].filter(x=>x.getClientRects().length);
        return {overflow:n.scrollWidth>n.clientWidth+1,labels:short.filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>x.textContent),orphan:short.filter(x=>{
          const text=x.firstChild;if(!text||text.nodeType!==Node.TEXT_NODE||text.length<2)return false;
          const r=document.createRange();r.setStart(text,text.length-1);r.setEnd(text,text.length);const last=r.getBoundingClientRect();
          r.setStart(text,text.length-2);r.setEnd(text,text.length-1);return last.top>r.getBoundingClientRect().top+1;
        }).map(x=>x.textContent)};
      });
      assert.deepEqual(fit,{overflow:false,labels:[],orphan:[]},JSON.stringify(size));
      await page.screenshot({path:path.join(output,'survey-'+size.width+'.png')});
    }
    await page.setViewportSize(widths[0]);
    for(const field of await survey.locator('[data-study-question]').all()){
      if(!await field.isVisible())continue;
      const textarea=field.locator('textarea');
      if(await textarea.count())await textarea.fill('合成测试回答');
      else await field.locator('input').first().check();
    }
    await survey.getByRole('button',{name:'保存并继续',exact:true}).click();
    await page.waitForFunction(()=>LearnerSetup.preparation?.stage==='pretest'&&!document.querySelector('#three-arm-dialog[open]'));
    await page.locator('#lesson-player .question-card[data-question]').first().waitFor();
    assert.equal(await page.evaluate(()=>currentUnitId),'V14-C1-pre');
    // The former race: loading an already-cached chapter followed by a
    // same-unit navigation must not replace the live questions with a spinner.
    await page.evaluate(async()=>{await ensureChapterLoaded('V14-C1');selectUnit('V14-C1-pre');});
    assert.equal(await page.locator('#lesson-player .loading-state').count(),0);
    assert.ok(await page.locator('#lesson-player .question-card').count()>0);
    // Recovery must work even if a stale loading state already exists.
    assert.equal(await page.evaluate(()=>{renderLoadingStatus('函数与极限');return selectUnit('V14-C1-pre');}),true);
    assert.equal(await page.locator('#lesson-player .loading-state').count(),0);
    const saved=await api('/api/study/survey?stage=baseline',null,token);
    assert.ok(saved.data.saved&&Object.keys(saved.data.saved.answers).length>0);
    // Exercise a real blocked resource response. The UI must leave loading
    // when the 15-second fetch deadline expires and offer an inline retry.
    let heldRoute;
    const stall=route=>{heldRoute=route;};
    await page.route('**/api/course/multi-scene-learning-route',stall);
    await page.evaluate(()=>{multiSceneLearningRoute=null;void LearnerSetup.resumePreparation();});
    const retry=page.locator('#learner-setup[open][data-mode=entry-error]');
    await retry.waitFor({timeout:20000});
    assert.match(await retry.innerText(),/重试/);
    await page.unroute('**/api/course/multi-scene-learning-route',stall);
    if(heldRoute)await heldRoute.abort().catch(()=>{});
    await retry.getByRole('button',{name:'重试',exact:true}).click();
    await retry.waitFor({state:'hidden'});
    await page.locator('#lesson-player .question-card[data-question]').first().waitFor();
    assert.equal(await page.evaluate(()=>currentUnitId),'V14-C1-pre');
    assert.deepEqual((await api('/api/study/survey?stage=baseline',null,token)).data.saved.answers,saved.data.saved.answers);
    for(const card of await page.locator('.question-card[data-question]:visible').all()){
      const unknown=card.locator('[data-short-unknown],input[value="__unknown__"]');
      if(await unknown.count())await unknown.first().check();else await card.locator('input[type=radio],input[type=checkbox]').first().check();
    }
    await page.locator('[data-submit-quiz]:visible').first().click();
    await page.waitForFunction(()=>state.submittedQuizzes.includes('V14-C1-pre'));
    await page.locator('[data-quiz-path-action=pilot-next]:visible').last().click();
    const tour=page.locator('#workspace-operation-tour');
    await tour.waitFor();
    for(const expected of ['learn','help']){
      assert.equal(await tour.getAttribute('data-step'),expected);
      await tour.locator('[data-guide-next]').click();
    }
    assert.equal(await tour.getAttribute('data-step'),'confirm');
    for(const size of [{width:1470,height:836},{width:800,height:550},{width:390,height:640}]){
      await page.setViewportSize(size);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const geometry=await tour.evaluate(n=>{
        const body=n.querySelector('[data-guide-body]'),foot=n.querySelector('footer');
        body.scrollTop=body.scrollHeight;
        const b=body.getBoundingClientRect(),f=foot.getBoundingClientRect(),last=n.querySelector('.guide-understanding-checks fieldset:last-child').getBoundingClientRect();
        return {overlap:b.bottom>f.top+1,lastReachable:last.bottom<=b.bottom+1,overflow:n.scrollWidth>n.clientWidth+1,footerVisible:f.bottom<=Math.min(innerHeight,n.getBoundingClientRect().bottom)+1};
      });
      assert.deepEqual(geometry,{overlap:false,lastReachable:true,overflow:false,footerVisible:true},JSON.stringify(size));
      await page.screenshot({path:path.join(output,'guide-'+size.width+'.png')});
    }
    assert.equal(await tour.locator('[data-guide-next]').isDisabled(),true);
    const first=measures.onboardingChecks[0];
    assert.equal(first.id,'operation_help_entry');
    assert.equal(measures.onboardingChecks.length,4);
    assert.equal(first.correctValue,'proactive_trigger');
    assert.match(first.options.find(o=>o.value===first.correctValue).label,/可能根据学习线索和设置主动提醒/);
    assert.match(first.options.find(o=>o.value===first.correctValue).label,/我也能主动打开/);
    const firstField=tour.locator('[data-guide-demo] fieldset').first();
    assert.equal(await firstField.locator('legend').innerText(),first.text);
    assert.ok((await firstField.innerText()).includes(first.options.find(o=>o.value===first.correctValue).label));
    for(const q of measures.onboardingChecks)await tour.locator('input[name="guide-'+q.id+'"][value="'+q.correctValue+'"]').check();
    assert.match(await tour.locator('[data-guide-count]').innerText(),new RegExp(measures.onboardingChecks.length+' / '+measures.onboardingChecks.length));
    await tour.locator('input[name="guide-'+first.id+'"][value="'+first.options.find(o=>o.value!==first.correctValue).value+'"]').check();
    await tour.locator('[data-guide-next]').click();
    await tour.locator('[data-guide-feedback]').waitFor();
    assert.match(await tour.locator('[data-guide-feedback]').innerText(),new RegExp(first.explanation.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
    await tour.locator('input[name="guide-'+first.id+'"][value="'+first.correctValue+'"]').check();
    await tour.locator('[data-guide-next]').click();
    await page.locator('#learner-setup[open]').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS questionnaire stable IDs + responsive options, same-unit pretest recovery + real submission, guide non-overlapping footer + configuration');
    console.log('QA evidence:',output);
  }catch(error){
    if(page&&!page.isClosed()){
      await page.screenshot({path:path.join(output,'failed.png')}).catch(()=>{});
      console.error('UI',await page.evaluate(()=>({view:typeof currentView==='string'?currentView:'',unit:typeof currentUnitId==='string'?currentUnitId:'',modal:document.querySelector('dialog:modal')?.innerText?.slice(0,500),stage:window.LearnerSetup?.preparation?.stage})).catch(()=>null));
    }
    console.error('QA evidence:',output);throw error;
  }finally{
    if(browser)await browser.close();
    if(instance.exitCode===null){const closed=new Promise(resolve=>instance.once('exit',resolve));instance.kill('SIGTERM');await closed;}
    fs.closeSync(log);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
