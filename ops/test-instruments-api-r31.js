'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const net=require('node:net');
const {spawn,spawnSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const temp=fs.mkdtempSync(path.join(root,'data/rehearsal/api-verification-'));
const port=()=>new Promise(resolve=>{const s=net.createServer().listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
async function server(mode){
  const p=await port(),url=`http://127.0.0.1:${p}`;
  const child=spawn(process.execPath,['server.js',String(p)],{cwd:root,env:{...process.env,HOST:'127.0.0.1',PORT:String(p),BASE_PATH:'',LOCAL_REVIEW_MODE:String(mode),DB_PATH:path.join(temp,mode?'audit.db':'formal.db'),LLM_PROVIDER:'mock',PROACTIVE_EXPERIMENT_ID:'test-r31-'+randomUUID()},stdio:'ignore'});
  for(let n=0;n<80;n++){if(child.exitCode!==null)throw Error('Test server stopped');try{if((await fetch(url+'/api/health')).ok)return {child,url};}catch{}await new Promise(r=>setTimeout(r,100));}
  child.kill();throw Error('Test server unavailable');
}
async function stop(child){child.kill();await Promise.race([new Promise(r=>child.once('exit',r)),new Promise(r=>setTimeout(r,4000))]);if(child.exitCode===null)child.kill('SIGKILL');}
const contexts=new Map();
async function call(url,endpoint,token,body){const r=await fetch(url+endpoint,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token,...contexts.get(token)}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json()};}
(async()=>{
 const invalid=spawnSync(process.execPath,['-e',"require('./lib/rehearsal-mode')"],{cwd:root,env:{...process.env,LOCAL_REVIEW_MODE:'true',HOST:'127.0.0.1',DB_PATH:path.join(os.tmpdir(),'formal.db')},encoding:'utf8'});
 assert.notEqual(invalid.status,0,'Audit mode must refuse a database outside its own directory');
 const formal=await server(false);
 try{assert.equal((await call(formal.url,'/api/rehearsal/start',null,{arm:'A'})).status,404);assert.doesNotMatch(await (await fetch(formal.url+'/')).text(),/window\.LOCAL_REVIEW=true/);}finally{await stop(formal.child);}
 const local=await server(true);
 try{
  assert.match(await (await fetch(local.url+'/')).text(),/window\.LOCAL_REVIEW=true/);
  for(const arm of ['A','B','C']){
   const start=await call(local.url,'/api/rehearsal/start',null,{arm,round:randomUUID()});assert.equal(start.status,200);const token=start.data.token;contexts.set(token,{'X-Study-Arm':arm,'X-Study-Run':start.data.participant.participantId});
   const state=await call(local.url,'/api/study/state',token);assert.equal(state.status,200);assert.equal(state.data.data.run.arm,arm);assert.equal(state.data.data.run.mode,'preview');assert.equal(state.data.data.run.rehearsal,true);
   const checks=require('../lib/assessments/three-arm-measures-r32').onboardingChecks;
   const orient=await call(local.url,'/api/study/state',token);
   assert.equal(orient.data.data.orientation.items.length,4);
   const wrong=Object.fromEntries(checks.map(q=>[q.id,q.options.find(o=>o.value!==q.correctValue).value]));
   const retry=await call(local.url,'/api/study/orientation',token,{answers:wrong});assert.equal(retry.status,400);
   const ready=await call(local.url,'/api/study/orientation',token,{answers:Object.fromEntries(checks.map(q=>[q.id,q.correctValue]))});assert.equal(ready.status,200);
   const proactive=await call(local.url,'/api/learning/proactive/state?chapterId=V14-C1',token);assert.ok(proactive.data.data.assignment,'Audit must have help and measurement access before completing a pretest');
   for(const destination of ['review-mid','V14-C1-post','review-final','final','retention','transfer','regulation','followup','answers'])assert.equal((await call(local.url,'/api/study/rehearse',token,{destination})).status,200,arm+destination);
   const review=(await call(local.url,'/api/study/review',token)).data.data;assert.equal(review.reviewExperience.length,0);assert.equal(review.reviewFactsPolicy,'timeline-self-review');
   const outcomes=await call(local.url,'/api/learning/proactive/outcomes?chapterId=V14-C1',token);assert.equal(outcomes.status,200);for(const id of ['retention','transfer'])assert.equal(outcomes.data.data.stages.find(s=>s.id===id)?.status,'available',arm+id);
   const opened=await call(local.url,'/api/learning/proactive/outcomes/start',token,{stageId:'retention',chapterId:'V14-C1'});assert.equal(opened.status,200,arm+' retention start');assert.ok(opened.data.data.activeSession);
   assert.equal((await call(local.url,'/api/study/rehearse',token,{destination:'regulation'})).status,200);
   const regulation=await call(local.url,'/api/study/regulation',token,{action:'start',runId:start.data.participant.participantId,revision:0,requestId:randomUUID()});assert.equal(regulation.status,200,arm+' regulation '+regulation.data.message);
   assert.equal((await call(local.url,'/api/study/rehearse',token,{destination:'GH-01-K01'})).status,200);
   assert.equal((await call(local.url,'/api/study/state',token)).data.data.run.regulationActive,false,arm+' audit return to learning');
   assert.equal((await call(local.url,'/api/study/rehearse',token,{destination:'regulation'})).status,200);
   assert.equal((await call(local.url,'/api/study/regulation',token)).data.data.status,'active',arm+' resume saved audit task');
   const survey=await call(local.url,'/api/study/survey?stage=followup',token);assert.equal(survey.status,200,arm+' followup');
   const items=survey.data.data.items,answers=Object.fromEntries(items.map(q=>[q.id,q.type==='text'?'':q.type==='multi_choice'?[1,2]:q.type==='choice'?2:3]));
   const bad=await call(local.url,'/api/study/survey',token,{stage:'followup',answers:{...answers,followup_math_help:[1,9]}});assert.equal(bad.status,400,'exclusive multiple choices rejected');
   answers.followup_math_help=[9];const saved=await call(local.url,'/api/study/survey',token,{stage:'followup',answers});assert.equal(saved.status,200,JSON.stringify(saved.data));
   const restored=(await call(local.url,'/api/study/survey?stage=followup',token)).data.data.saved.answers;assert.deepEqual(restored.followup_resources,[1,2]);assert.deepEqual(restored.followup_math_help,[9]);
   const baseline=(await call(local.url,'/api/study/survey?stage=baseline',token)).data.data.items;assert.equal(baseline.length,7);
   const final=(await call(local.url,'/api/study/survey?stage=final',token)).data.data.items;assert.equal(final.length,arm==='A'?19:22);
   assert.equal(state.data.data.run.regulationVersion,require('../lib/regulation-transfer-session').version);

  }
  console.log('PASS: A/B/C full-stage access, separate preview runs, delayed task access without prerequisites; formal site refuses audit entry; database isolation enforced.');
 }finally{await stop(local.child);}
})().catch(e=>{console.error(e);process.exitCode=1;});
