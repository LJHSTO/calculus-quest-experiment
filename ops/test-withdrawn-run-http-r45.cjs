'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
async function main(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cq-withdraw-http-r45-')),dbPath=path.join(dir,'synthetic.db');
  const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  const base='http://127.0.0.1:'+port,admin='synthetic-withdrawal-admin';
  const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'test',HOST:'127.0.0.1',BASE_PATH:'',DB_PATH:dbPath,ADMIN_TOKEN:admin,LOCAL_ADMIN_AUTH_BYPASS:'false',
    LOCAL_REVIEW_MODE:'false',MAIN_LEARNING_PROTOCOL_FILE:'',LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',COACH_NARRATION_LLM_ENABLED:'false',
    PROACTIVE_EXPERIMENT_ID:'synthetic-withdrawal-r45-'+path.basename(dir),PROACTIVE_EXPERIMENT_CHAPTER_ID:'V14-C1',PROACTIVE_POLICY_MODE:'active',
    PROACTIVE_ASSIGNMENT_SALT:'synthetic',PROACTIVE_PARTICIPATION_MODE:'implicit-pilot',PROACTIVE_EXPERIMENT_ARMS:'treatment_full',PROACTIVE_DISPLAY_ARMS:'treatment_full',
    PROACTIVE_ADAPTER_VERSION:'functions-limits-adapter-r11',PROACTIVE_OUTCOME_INSTRUMENT_VERSION:'functions-limits-delayed-r11-20261107',
    RESEARCH_CONTROLS_ENABLED:'true',RESEARCH_CONTROLS_DEMO:'true',LEARNER_ONBOARDING_REQUIRED:'true',APP_VERSION:'synthetic-withdrawal-r45',RATE_LIMIT_MAX:'5000'};
  const logfile=fs.openSync(path.join(dir,'server.log'),'w');
  const child=spawn(process.execPath,['server.js',String(port)],{cwd:root,env,stdio:['ignore',logfile,logfile]});
  let token='',runId='',browser;
  async function api(route,body,credential=token,arm='assigned'){
    const response=await fetch(base+route,{method:body===null?'GET':'POST',headers:{'Content-Type':'application/json',...(credential?{Authorization:'Bearer '+credential}:{}),...(arm?{'X-Study-Arm':arm}:{})},...(body===null?{}:{body:JSON.stringify(body)})});
    return {status:response.status,...await response.json()};
  }
  function ok(r,label){assert.equal(r.status,200,label+' '+JSON.stringify({status:r.status,message:r.message,code:r.code}));return r.data;}
  try{
    for(let i=0;i<150;i++){if(child.exitCode!==null)throw Error('synthetic server stopped; '+dir);try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
    ok(await api('/api/admin/three-arm/baseline',{reviewer:'Synthetic fixture only',confirmed:true},admin,''),'approve synthetic protocol');
    const issued=ok(await api('/api/admin/three-arm/registration-link',{receiptRef:'synthetic-http-receipt',version:'synthetic-consent',sessionId:'synthetic-session',dataUse:'human_pilot',verified:true},admin,''),'issue synthetic participant');
    const registrationToken=new URL(issued.registrationUrl,base).searchParams.get('registration');
    const registered=await api('/api/auth/register',{password:'synthetic-password-withdraw-r45',registrationToken},'','');
    ok(registered,'register synthetic participant');token=registered.token;
    const run=ok(await api('/api/study/enroll',{}),'enroll');runId=run.id;
    const survey=ok(await api('/api/study/survey?stage=baseline',null),'baseline survey');
    const answers=Object.fromEntries(survey.items.map(q=>[q.id,q.type==='text'?'synthetic before withdrawal':q.type==='choice'?Math.min(2,q.options.length):3]));
    ok(await api('/api/study/survey',{stage:'baseline',answers}),'save baseline');
    const previous=ok(await api('/api/study/state',null),'active run').run;
    assert.equal(previous.id,runId);
    ok(await api('/api/learning/proactive/participation',{chapterId:'V14-C1',action:'withdraw'}),'withdraw');
    const terminal=ok(await api('/api/study/state',null),'terminal state');
    assert.equal(terminal.run.id,runId);assert.equal(terminal.run.status,'withdrawn');
    assert.equal(terminal.run.dataDisposition,'retention_pending');
    assert.equal(terminal.withdrawn,true);
    const blocked=[
      ['/api/study/enroll',{}],['/api/study/review',null],['/api/study/survey',{stage:'baseline',answers}],
      ['/api/learning/snapshot',{generation:1,baseRevision:0,snapshot:{marker:'forbidden-write'}}],
      ['/api/learning/quiz/submit',{chapterId:'V14-C1',unitId:'V14-C1-pre',phase:'pre',answers:[]}],
      ['/api/learning/events',{events:[]}],['/api/learning/assistant/ask',{question:'forbidden post-withdraw question'}],
      ['/api/learning/learner-preferences',null]
    ];
    for(const [route,body]of blocked){const result=await api(route,body);assert.equal(result.status,409,route);assert.equal(result.code,'study_withdrawn',route);}
    // The account remains usable outside the selected research run.
    const ordinary=await api('/api/learning/snapshot',null,token,'');
    assert.equal(ordinary.status,200);
    ok(await api('/api/learning/proactive/participation',{chapterId:'V14-C1',action:'withdraw'}),'repeat withdrawal');
    const raw=ok(await api('/api/admin/three-arm/export',null,admin,''),'research export');
    assert(!JSON.stringify(raw).includes(runId),'withdrawn run must not leak through full export');
    assert.equal(raw.withdrawnCounts.reduce((n,row)=>n+row.count,0),1);
    if(process.env.WITHDRAWAL_BROWSER==='true'){
      const {chromium}=require('playwright-core');
      browser=await chromium.launch({channel:'chrome',headless:true});
      const page=await browser.newPage({viewport:{width:1440,height:900}});
      // Use current source rather than the shared generated bundle if asked.
      if(process.env.WITHDRAWAL_BROWSER_SOURCE==='true'){
        const scripts=[...fs.readFileSync(path.join(root,'index.html'),'utf8').matchAll(/<script src="([^"]+)"><\/script>/g)].map(match=>match[1].split('?')[0]).filter(file=>file!=='app/main/error-monitoring.js');
        const bundle=scripts.map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n;\n');
        await page.route('**/assets/learning-runtime.js*',route=>route.fulfill({contentType:'text/javascript',body:bundle}));
      }
      await page.goto(base+'/?study=assigned');
      await page.locator('#login-identifier').fill(issued.code);
      await page.locator('#login-password').fill('synthetic-password-withdraw-r45');
      await page.locator('#login-submit').click();
      const dialog=page.locator('dialog[data-withdrawn-run]');
      await dialog.waitFor({state:'visible'});
      assert.match(await dialog.innerText(),/本轮研究已结束/);
      assert.equal(await dialog.getAttribute('data-withdrawn-run'),runId);
      await page.reload();
      await dialog.waitFor({state:'visible'});
      await dialog.getByRole('button',{name:'返回普通学习',exact:true}).click();
      await page.waitForURL(url=>!url.searchParams.has('study'));
      await page.waitForFunction(()=>isSignedIn()&&state.participant.participantId&&!state.participant.study);
      assert.notEqual(await page.evaluate(()=>state.participant.participantId),runId);
      assert.equal(await page.locator('dialog[data-withdrawn-run]:visible').count(),0);
      const storage=await page.evaluate(()=>({key:STORAGE_KEY,participant:state.participant?.participantId}));
      assert(!storage.key.includes(':study:'));
      await page.goto(base+'/?study=assigned');
      await dialog.waitFor({state:'visible'});
      await browser.close();browser=null;
      console.log('PASS withdrawn participant can re-login, refresh, leave for an independent ordinary learning account, and return to terminal page');
    }
  }finally{
    if(browser)await browser.close();
    if(child.exitCode===null){const stopped=new Promise(resolve=>child.once('exit',resolve));child.kill();await stopped;}
    fs.closeSync(logfile);
  }
  const SQL=await require('sql.js')(),database=new SQL.Database(fs.readFileSync(dbPath));
  const saved=database.exec('SELECT kind,slot,document FROM three_arm_records WHERE run_id=? ORDER BY kind',[runId])[0].values;
  assert(saved.some(r=>r[0]==='survey'&&r[1]==='baseline'));
  assert.equal(saved.filter(r=>r[0]==='withdrawal').length,1);
  assert(!saved.some(r=>r[0]==='review_opened'));
  assert.equal(database.exec('SELECT count(*) FROM quiz_results WHERE user_id=?',[runId])[0].values[0][0],0);
  assert.equal(database.exec('SELECT count(*) FROM learning_assistant_messages WHERE user_id=?',[runId])[0].values[0][0],0);
  database.close();
  console.log('PASS withdrawal is terminal across study and ordinary learning API paths, repeat is idempotent, raw research export excludes the run; original audit and baseline remain');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
