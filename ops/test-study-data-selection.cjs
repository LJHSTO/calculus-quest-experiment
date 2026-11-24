'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const http=require('node:http'), crypto=require('node:crypto'), {DatabaseSync}=require('node:sqlite');
const {selection}=require('../lib/study-data-selection');
const {archive}=require('../lib/study-data-reader');
const {serve}=require('../lib/study-data-http');
const math=require('../lib/assessments/functions-limits-registry');
const reg=require('../lib/assessments/regulation-transfer-r37');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cq-selected-')), file=path.join(dir,'school.db');
async function main(){
 const db=new DatabaseSync(file),sources=[{id:'school',file,team:false}];
 const key=id=>'school/study/'+id;
 const query=(cohort,...ids)=>selection({sources,cohort,keys:ids.map(key)});
 const server=http.createServer((req,res)=>serve(req,res,new URL(req.url,'http://localhost'),{
   db:{databaseSafetyInfo:()=>({path:file})},checkAdmin:r=>r.headers.authorization==='Bearer staff',
   sendJson:(r,status,body)=>{r.writeHead(status,{'Content-Type':'application/json'});r.end(JSON.stringify(body));}
 }));
 try{
 db.exec(`CREATE TABLE three_arm_runs(id,owner_id,mode,arm,study_id,document);
 CREATE TABLE three_arm_protocols(id,document);
 CREATE TABLE three_arm_wjx_codes(code,owner_id,session_id,data_use,verified_at,receipt_ref,consent_version);
 CREATE TABLE three_arm_records(run_id,kind,slot,document);
 CREATE TABLE learning_state_versions(user_id,generation);
 CREATE TABLE learner_support_cycles(user_id,id,generation,scope,payload_json);
 CREATE TABLE proactive_decisions(id,user_id,scope_key,learning_generation,action,candidate_kind);
 CREATE TABLE proactive_interventions(user_id,decision_id,presentation);
 CREATE TABLE events(user_id,learning_generation,payload);
 CREATE TABLE learning_assistant_messages(id,user_id,learning_generation,unit_id,role,context_json,conversation_id,created_at);
 CREATE TABLE quiz_results(id,user_id,phase,unit_id,question_id,response,research_context_json,learning_generation,points,max_score,score,is_correct,question_type,status);
 CREATE TABLE proactive_outcome_attempts(user_id,stage,instrument_version,response_json,submitted_at,learning_generation);
 CREATE TABLE regulation_transfer_sessions(run_id,document);
 CREATE TABLE regulation_transfer_final_scores(run_id,document);`);
 const put=(table,...values)=>db.prepare('INSERT INTO '+table+' VALUES('+values.map(()=>'?').join(',')+')').run(...values);
 function run(id,cohort,status,known){
   const doc={id,mode:'formal',dataUse:cohort,configuredAt:'today',status,assessmentOrder:'XY',assessmentVersion:math.version,
     delayedVersion:math.delayedVersion(math.version),regulationVersion:reg.version,runtimeManifest:{exposureSchema:known?'qualified-offer-and-direct-v1':null}};
   put('three_arm_runs',id,'owner-'+id,'formal','A','p',JSON.stringify(doc));
   put('learning_state_versions',id,1);put('three_arm_wjx_codes','CQ-'+id,'owner-'+id,'s',cohort,'today','r-'+id,'v1');
   if(id!=='empty')put('events',id,1,JSON.stringify({eventType:'unit_enter',unitId:'GH-01-K01'}));
 }
 run('used','formal','active',true);run('old','formal','active',false);run('empty','formal','active',true);
 run('pilot','human_pilot','active',true);run('gone','formal','withdrawn',true);
 put('three_arm_protocols','p',JSON.stringify({assessmentVersion:math.version}));
 put('three_arm_wjx_codes','CQ-unclaimed',null,'s','formal','today','unclaimed','v1');
 for(const phase of ['pre','post'])for(const q of math.forVersion(math.version).questions(phase,phase==='pre'?'X':'Y')){
   const answer=phase==='post'&&q.type==='short_answer'?'reason':'__unknown__';
   put('quiz_results',phase+q.id,'used',phase,'quiz',q.id,answer,
     JSON.stringify({instrumentVersion:q.instrumentVersion,questionDigest:crypto.createHash('sha256').update(JSON.stringify(q)).digest('hex')}),
     1,q.points,q.points,0,0,q.type,'graded');
 }
 const e=(id,type)=>({taskId:id,type});
 put('regulation_transfer_sessions','used',JSON.stringify({instrumentVersion:reg.version,events:[e('sensor','reflection_saved'),e('rule_evidence','reflection_saved'),e('sensor','reflection_saved')]}));
 put('regulation_transfer_final_scores','used',JSON.stringify({instrumentVersion:reg.version,status:'human_frozen',behaviorScore:0}));
 const q=math.formative(0)[0];
 put('quiz_results',q.id,'used','formative','GH-01-K01-formative',q.id,'answer','{}',1,1,1,1,1,'choice','graded');
 const rk='school/registration/'+crypto.createHash('sha256').update('unclaimed').digest('hex').slice(0,24);
 const keys=[key('used'),key('old'),key('empty'),rk,key('used')];
 const r=selection({sources,cohort:'formal',keys});
 assert.equal(r.participants.length,4);assert.equal(r.groups.find(g=>g.arm==='A').observed,1);
 const [u,old,empty,registration]=r.participants;assert.equal(u.activity.visibleInvites,0);assert.equal(u.activity.directHints,0);
 assert.equal(old.activity.visibleInvites,null);assert.equal(empty.activity.lessonCount,null);
 assert.deepEqual(u.scores.pre,{value:0,max:10,scale:math.version+'/X'});assert.equal(u.scores.post,null);
 assert.deepEqual(u.progress.post,{answered:8,total:8,complete:true});
 assert.deepEqual(u.progress.formative,{answered:1,total:12,complete:false});
 assert.deepEqual(u.progress.regulation,{answered:2,total:2,complete:true});assert.equal(u.scores.regulation.value,0);
 assert.deepEqual(u.progress.transfer,{answered:0,total:3,complete:false});assert.equal(registration.progress.pre.answered,null);
 assert.equal(query('human_pilot','pilot').participants[0].activity.visibleInvites,0);
 assert.deepEqual(u.visibility,{status:'exact',count:0,seen:false});
 assert.deepEqual(empty.visibility,{status:'unknown',count:null,seen:null});
 assert.deepEqual(r.visibility,{observed:1,seenStudents:0,visibleTotal:0,exact:1,partial:0,unknown:2,zero:1});
 assert.throws(()=>query('formal','used','pilot'),e=>e.status===404);
 assert.throws(()=>query('formal','used','gone'),e=>e.status===409);
 assert.throws(()=>query('formal','nonexistent'),e=>e.status===404);
 assert(!JSON.stringify(r).includes('owner-'));assert(!JSON.stringify(r).includes('__unknown__'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const endpoint='http://127.0.0.1:'+server.address().port+'/api/admin/study-data/selection';
 const send=(text,token='staff')=>fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+token},body:text});
 assert.equal((await send(JSON.stringify({cohort:'formal',keys}),'bad')).status,403);
 const actual=await (await send(JSON.stringify({cohort:'formal',keys}))).json();assert.deepEqual(actual.data.participants,r.participants);
 assert.equal((await send('x'.repeat(42*1024))).status,413);assert.equal((await send('{}')).status,400);
 assert.equal((await send(JSON.stringify({cohort:'formal',keys:[key('gone')]}))).status,409);
 // The first generation is lazy. The old deployment only has positive invitation receipts.
 db.prepare('DELETE FROM learning_state_versions WHERE user_id=?').run('old');
 const invitation=(id,unit,generation,decisionId=id)=>put('learner_support_cycles','old',id,generation,unit,
   JSON.stringify({initiation:'agent_initiated_confirmation',inquiry:{decisionId,exposure:{at:'today'}}}));
 for(let i=1;i<=4;i++)invitation('ask'+i,'GH-01-K01',1);
 invitation('duplicate','GH-01-K01',1,'ask1');
 invitation('reset','GH-01-K01',2);
 invitation('outside','GH-09-K01',1);
 const partial=query('formal','old','used','empty'),one=partial.participants[0];
 assert.deepEqual(one.visibility,{status:'at_least',count:4,seen:true});
 assert.equal(one.activity.visibleInvites,4);assert.equal(one.activity.directHints,null);
 assert.deepEqual(partial.visibility,{observed:2,seenStudents:1,visibleTotal:4,exact:1,partial:1,unknown:1,zero:1});
 const group=partial.groups.find(g=>g.arm==='A');
 for(const [field,value] of Object.entries(partial.visibility))assert.equal(group[field],value);
 const packet=JSON.parse([...archive(sources,'formal',key('old'))].join('')).participants[0];
 assert.deepEqual(packet.courseEvidence.visibility,one.visibility);
 assert.deepEqual(packet.courseEvidence.lessons,{'GH-01-K01':one.visibility});
 assert.equal(packet.courseEvidence.generation,1);
 assert.equal(packet.tables.learner_support_cycles.length,7);
 db.exec('DROP TABLE learning_state_versions');
 assert.deepEqual(query('formal','old').participants[0].visibility,{status:'unknown',count:null,seen:null});
 console.log('PASS: authenticated multi-selection, deduplication, withdrawal/cohort rejection, empty vs zero, frozen scores, per-stage completion, version-matched visibility, and response size limit.');
 }finally{db.close();if(server.listening)await new Promise(done=>server.close(done));fs.rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1});
