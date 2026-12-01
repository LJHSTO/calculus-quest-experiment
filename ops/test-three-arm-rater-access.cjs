'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),net=require('node:net');
const {spawn}=require('node:child_process'),{chromium}=require('playwright-core'),registry=require('../lib/assessments/functions-limits-registry');
const root=path.resolve(__dirname,'..');
const digest=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function main(){
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'cq-rater-http-'));
  const dbPath=path.join(fs.mkdtempSync(path.join(root,'data/rehearsal/rater-http-')),'test.db');
  const port=await new Promise(resolve=>{const server=net.createServer();server.listen(0,'127.0.0.1',()=>{const address=server.address();server.close(()=>resolve(address.port));});});
  const base=`http://127.0.0.1:${port}/calculus_quest/`,admin=crypto.randomBytes(32).toString('hex');
  const log=fs.openSync(path.join(output,'server.log'),'w');let server,browser;
  const start=async()=>{server=spawn(process.execPath,['server.js',String(port)],{cwd:root,env:{...process.env,NODE_ENV:'development',HOST:'127.0.0.1',BASE_PATH:'/calculus_quest',LOCAL_REVIEW_MODE:'true',LOCAL_ADMIN_AUTH_BYPASS:'false',TEAM_TEST_CHANNEL:'',TEAM_TEST_PUBLIC_ORIGIN:'',DB_PATH:dbPath,ADMIN_TOKEN:admin,LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',MAIN_LEARNING_PROTOCOL_FILE:'',APP_VERSION:'isolated-blind-rating-test',RATE_LIMIT_MAX:'1000'},stdio:['ignore',log,log]});
    for(let i=0;i<150;i++){try{if((await fetch(base+'api/health')).ok)return;}catch{}if(server.exitCode!==null)break;await new Promise(r=>setTimeout(r,100));}throw Error('Isolated server did not start');};
  const stop=async()=>{if(server&&server.exitCode===null){const done=new Promise(r=>server.once('exit',r));server.kill('SIGTERM');await done;}server=null;};
  async function api(route,token,body,headers={}){const r=await fetch(base+'api/'+route,{method:body?'POST':'GET',headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json',...headers},...(body?{body:JSON.stringify(body)}:{})});const payload=await r.json().catch(()=>({}));return {status:r.status,data:payload.data,message:payload.message};}
  const expect=async(route,token,body,code=200,headers={})=>{const result=await api(route,token,body,headers);assert.equal(result.status,code,`${route}: ${result.message||''}`);return result.data;};
  try{
    await start();const overview=await expect('admin/three-arm',admin),p=overview.protocol;assert.match(p.fingerprint,/^[a-f0-9]{64}$/);await stop();
    // Populate only the isolated test fixture with realistic version-bound
    // records; never use real participant answers or live databases.
    const SQL=await require('sql.js')(),db=new SQL.Database(fs.readFileSync(dbPath));
    const date=new Date().toISOString(),old={...p,id:'synthetic-historic-protocol',fingerprint:'f'.repeat(64)};
    db.run('INSERT INTO three_arm_protocols VALUES(?,?)',[old.id,JSON.stringify(old)]);
    const q=registry.forVersion(p.assessmentVersion).questions('pre','X').find(q=>q.type==='short_answer');
    const ids={main:'synthetic-formal-private-id',pilot:'synthetic-pilot-private-id',withdrawn:'synthetic-withdrawn-private-id',old:'synthetic-historic-private-id'};
    for(const [key,id] of Object.entries(ids)){
      const protocol=key==='old'?old:p,run={id,ownerId:id,studyId:protocol.id,mode:'formal',arm:'B',dataUse:key==='pilot'?'human_pilot':'formal',status:key==='withdrawn'?'withdrawn':'active',protocolFingerprint:protocol.fingerprint,assessmentVersion:p.assessmentVersion,assessmentOrder:'XY',regulationVersion:p.regulationVersion};
      db.run('INSERT INTO users(id,nickname,created_at) VALUES(?,?,?)',[id,'Synthetic '+key,date]);db.run('INSERT INTO three_arm_runs VALUES(?,?,?,?,?,?)',[id,id,protocol.id,'formal','B',JSON.stringify(run)]);
      db.run(`INSERT INTO quiz_results(id,user_id,chapter_id,unit_id,question_id,question_type,phase,points,response,is_correct,status,score,max_score,learning_generation,created_at,research_context_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [`record-${key}`,id,'V14-C1','V14-C1-pre',q.id,'short_answer','pre',q.points,'合成学生回答 '+key,-1,'pending_review',null,q.points,1,date,JSON.stringify({instrumentVersion:q.instrumentVersion,questionDigest:digest(q)})]);
    }
    db.run('CREATE TABLE IF NOT EXISTS regulation_transfer_sessions(run_id TEXT PRIMARY KEY,document TEXT NOT NULL);');
    const instrument=require('../lib/assessments/regulation-transfer-r37');assert.equal(p.regulationVersion,instrument.version);
    const responses={sensor:{initialReason:'A',initialAnswer:'A',inspections:['left','right'],reflectionDecision:'revise',reflectionReason:'根据新证据重新检查。'},rule_evidence:{initialReason:'D',initialAnswer:'A',inspections:['left','right'],reflectionDecision:'revise',reflectionReason:'重新核对规则。'},pause_case:{choice:'B',reason:'根据最近一次观察。',verification:'再独立验证一次。'}};
    const events=['sensor','rule_evidence'].flatMap(taskId=>['initial_attempt_saved','support_action_saved','reflection_saved'].map((type,i)=>({taskId,type,sequence:i+1,at:date,inspections:['left','right']})));
    db.run('INSERT INTO regulation_transfer_sessions VALUES(?,?)',[ids.main,JSON.stringify({runId:ids.main,status:'submitted',instrumentVersion:p.regulationVersion,responses,events,receipts:[],presentedOptionOrder:{}})]);
    fs.writeFileSync(dbPath,Buffer.from(db.export()));db.close();await start();

    await expect('three-arm-rater/queue',null,null,403);await expect('three-arm-rater/queue',admin,null,403);
    const issue=(name,scopes=['math','regulation'],fingerprint=p.fingerprint)=>expect('admin/three-arm/raters',admin,{name,cohort:'formal',fingerprint,scopes});
    const a=await issue('teacherA'),b=await issue('teacherB');assert.notEqual(a.token,b.token);assert.notEqual(a.credential.id,b.credential.id);
    await expect('admin/three-arm/raters',admin,{name:'teacherA',cohort:'formal',fingerprint:p.fingerprint,scopes:['math']},409);
    const list=await expect('admin/three-arm/raters',admin);assert(!JSON.stringify(list).includes(a.token));
    for(const route of ['admin/three-arm/catalog','admin/three-arm/export','admin/three-arm/raters'])await expect(route,a.token,null,403);
    await expect('admin/three-arm/math-finalize',a.token,{runId:ids.main,recordId:'record-main'},403);
    await expect('three-arm-rater/queue',a.token,null,403,{'sec-fetch-site':'cross-site'});
    const queueA=await expect('three-arm-rater/queue',a.token),queueB=await expect('three-arm-rater/queue',b.token);
    assert.equal(queueA.items.length,2);assert.equal(queueB.items.length,2);
    const look=(queue,scope)=>queue.items.find(i=>i.scope===scope).blindId;
    const idA=look(queueA,'math'),idB=look(queueB,'math');assert.notEqual(idA,idB);
    await expect('three-arm-rater/packet?case='+idA,b.token,null,404);
    const mathA=await expect('three-arm-rater/packet?case='+idA,a.token),mathB=await expect('three-arm-rater/packet?case='+idB,b.token);
    for(const data of [queueA,queueB,mathA,mathB]){const json=JSON.stringify(data);for(const key of Object.values(ids))assert(!json.includes(key));assert(!json.includes('record-main'));for(const key of ['runId','arm','final','raterCount','questionId','user_id'])assert(!Object.hasOwn(data,key));}
    const scores=mathA.question.rubric.map(c=>c.points),submission={blindId:idA,responseFingerprint:mathA.responseFingerprint,scores};
    await expect('three-arm-rater/submit',a.token,{...submission,rater:b.credential.id},400);
    const tampered=await expect('three-arm-rater/packet?case='+idA+'&purpose=adjudicate&rater='+b.credential.id,a.token);
    assert.deepEqual(tampered,mathA);
    await expect('three-arm-rater/submit',a.token,{...submission,responseFingerprint:'wrong'},409);
    // Actual restricted page renders and submits an independent math rating.
    browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:900}});
    await page.goto(base+'three-arm-rater.html');await page.getByLabel('教师评分凭证').fill(a.token);await page.getByRole('button',{name:'进入',exact:true}).click();
    await page.getByLabel('选择匿名评分任务').selectOption(idA);await page.getByRole('button',{name:'打开任务'}).click();
    for(const [i,c] of mathA.question.rubric.entries())await page.getByRole('combobox',{name:c.criterion,exact:true}).selectOption(String(scores[i]));
    await page.screenshot({path:path.join(output,'math-rating.png')});await page.getByRole('button',{name:'保存这份独立评分'}).click();await page.getByText('评分已提交，原始独立记录已保存。').waitFor();
    assert.equal((await expect('three-arm-rater/packet?case='+idA,a.token)).status,'saved');
    assert.equal((await expect('three-arm-rater/packet?case='+idB,b.token)).myRating,null);
    await expect('three-arm-rater/submit',a.token,submission);await expect('three-arm-rater/submit',a.token,{...submission,scores:scores.map(()=>0)},409);
    const final={runId:ids.main,recordId:'record-main',responseFingerprint:mathA.responseFingerprint,scores,reviewer:'lead',confirmed:true};
    await expect('admin/three-arm/math-rating',admin,{...final,rater:'forged'},403);await expect('admin/three-arm/math-finalize',admin,final,409);
    await expect('three-arm-rater/submit',b.token,{blindId:idB,responseFingerprint:mathB.responseFingerprint,scores});
    await expect('admin/three-arm/math-finalize',admin,{...final,reviewer:'teacherB'},409);
    await expect('admin/three-arm/math-finalize',admin,final);
    const after=await expect('three-arm-rater/packet?case='+idB,b.token);assert(!Object.hasOwn(after,'final'));assert.equal(after.status,'saved');

    const regA=look(queueA,'regulation'),regB=look(queueB,'regulation');const ra=await expect('three-arm-rater/packet?case='+regA,a.token),rb=await expect('three-arm-rater/packet?case='+regB,b.token);
    const rs=Object.fromEntries(ra.tasks.map(task=>[task.id,task.criteria.map((_,i)=>task.automaticPoints&&i<2?null:1)]));
    assert.equal(ra.tasks.length,3);assert(!JSON.stringify(ra).includes(ids.main));assert(!JSON.stringify(ra).includes(date));
    await page.getByLabel('选择匿名评分任务').selectOption(regA);await page.getByRole('button',{name:'打开任务'}).click();
    for(const task of ra.tasks)for(const [i,c] of task.criteria.entries())if(!task.automaticPoints||i>=2)await page.getByRole('combobox',{name:task.title+'：'+c.label,exact:true}).selectOption('1');
    await page.screenshot({path:path.join(output,'regulation-rating.png')});await page.getByRole('button',{name:'保存这份独立评分'}).click();await page.getByText('评分已提交，原始独立记录已保存。').waitFor();
    const regFinal={runId:ids.main,scores:rs,reviewer:'lead',confirmed:true,note:'核对两份独立评分'};
    await expect('admin/three-arm/regulation-rating',admin,{runId:ids.main,rater:'forged',scores:rs},403);
    await expect('admin/three-arm/regulation-finalize',admin,regFinal,409);
    await expect('three-arm-rater/submit',b.token,{blindId:regB,responseFingerprint:rb.responseFingerprint,scores:rs});
    await expect('admin/three-arm/regulation-finalize',admin,{...regFinal,reviewer:'teacherA'},409);
    await expect('admin/three-arm/raters/revoke',admin,{id:a.credential.id});await expect('three-arm-rater/queue',a.token,null,403);
    await expect('three-arm-rater/packet?case='+regA,a.token,null,403);await expect('three-arm-rater/submit',a.token,{blindId:regA,responseFingerprint:ra.responseFingerprint,scores:rs},403);
    // A revoked teacher's completed authenticated records remain valid; a
    // replacement credential must not become a third independent identity.
    await expect('admin/three-arm/regulation-finalize',admin,regFinal);
    const replacement=await issue('teacherA');assert.equal(replacement.credential.id,a.credential.id);assert.notEqual(replacement.token,a.token);
    assert.equal((await expect('three-arm-rater/packet?case='+regA,replacement.token)).status,'saved');
    // Legacy scope can continue; activating new authenticated policy after old
    // ratings have begun is refused (no retroactive change to the protocol).
    const oldPacket=await expect('admin/three-arm/math-rating?runId='+ids.old+'&recordId=record-old',admin);
    await expect('admin/three-arm/math-rating',admin,{runId:ids.old,recordId:'record-old',responseFingerprint:oldPacket.responseFingerprint,rater:'oldTeacher',scores});
    await expect('admin/three-arm/raters',admin,{name:'historicalNew',cohort:'formal',fingerprint:old.fingerprint,scopes:['math']},409);
    await expect('admin/three-arm/math-rating',admin,{runId:ids.old,recordId:'record-old',responseFingerprint:oldPacket.responseFingerprint,rater:'oldTeacher2',scores});
    await expect('admin/three-arm/math-finalize',admin,{runId:ids.old,recordId:'record-old',responseFingerprint:oldPacket.responseFingerprint,reviewer:'lead',confirmed:true,scores});
    const adminPage=await browser.newPage();await adminPage.goto(base+'three-arm-admin.html');
    await adminPage.getByLabel('管理员密码').fill(admin);await adminPage.getByRole('button',{name:'进入',exact:true}).click();
    await adminPage.getByRole('button',{name:'独立教师盲评凭证'}).click();await adminPage.getByLabel('独立教师编号').fill('teacherC');
    await adminPage.getByLabel('冻结协议').selectOption(p.fingerprint);await adminPage.getByLabel('数据来源').selectOption('formal');
    await adminPage.getByRole('button',{name:'生成教师评分凭证'}).click();const newToken=adminPage.getByLabel('本次新发放的教师凭证');await newToken.waitFor({state:'visible'});
    assert.match(await newToken.inputValue(),/^[A-Za-z0-9_-]{43}$/);
    await newToken.evaluate(element=>{element.value='已隐藏测试凭证';});
    await adminPage.screenshot({path:path.join(output,'admin-credentials.png')});
    console.log('PASS isolated HTTP access, two independent credentials, anonymous packet/submission, no peer/final leakage, authenticated finalization, revocation, historical scope and real browser math/regulation',output);
  }catch(error){console.error('QA',output);throw error;}
  finally{await browser?.close();await stop();fs.closeSync(log);}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
