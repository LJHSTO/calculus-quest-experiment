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
 CREATE TABLE learning_assistant_messages(id,user_id,learning_generation,unit_id,role,context_json,conversation_id,created_at,provider);
 CREATE TABLE learner_support_rounds(id,user_id,document);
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
 const checkReceipt={checkId:'GH-01-K02-probe-r13-v1-support-r37-r52',response:'0',isCorrect:false,
   instrumentVersion:'functions-limits-checks-r52-20261208',itemSnapshot:{options:[{value:'0',label:'只有 P 在图上'}]}};
 const addReceipt=(eventType,data)=>put('events','used',1,JSON.stringify({eventType,unitId:'GH-01-K02',data}));
 addReceipt('proactive_verification_submitted',checkReceipt);
 const cycleCheck={...checkReceipt,checkId:'GH-01-K02-probe-r13-v2-support-r37-r52',correct:false,status:'incorrect'};
 put('learner_support_cycles','used','cycle-check',1,'GH-01-K02',JSON.stringify({checkResult:cycleCheck}));
 addReceipt('support_cycle_check_result',{cycleId:'cycle-check',result:cycleCheck});
 const reviewed=query('formal','used').dashboard.followups.checks;
 assert.deepEqual(reviewed,{total:2,submitted:2,correct:2,incorrect:0,skipped:0,corrected:2});
 const stored=db.prepare("SELECT payload FROM events WHERE user_id='used' AND json_extract(payload,'$.data.checkId')=?").get(checkReceipt.checkId);
 assert.deepEqual(JSON.parse(stored.payload).data,checkReceipt);
 // Real provider identity, local guards, mock, fallback, cancellation and
 // unknown historical data are separate outcome categories. Duplicate and
 // previous-generation receipts must not increase the current count.
 const finished=(requestId,data,generation=1)=>put('events','used',generation,JSON.stringify({eventType:'assistant_request_finished',unitId:'GH-01-K01',data:{requestId,...data}}));
 const saved=(requestId,provider,modelAudit={})=>put('learning_assistant_messages','a-'+requestId,'used',1,'GH-01-K01','assistant',JSON.stringify({requestId,modelAudit}),'conv','today',provider);
 const live={status:'completed',responseProvider:'openai-compatible',requestedModel:'gpt-6-luna',reportedModel:'gpt-6-luna',queueMs:5,totalMs:2000};
 finished('live',live);finished('live',live);finished('old-generation',live,2);
 finished('rule',{status:'completed',totalMs:1});saved('rule','grounding-guard');
 finished('guard',{status:'fallback',requestedModel:'gpt-6-luna',reportedModel:'gpt-6-luna',totalMs:3000});saved('guard','course-math-guard',{responseValidation:{valid:false}});
 finished('mock',{status:'fallback',responseProvider:'mock',totalMs:1});
 finished('fallback',{status:'fallback',responseProvider:'fallback',attempts:2,totalMs:10000});
 finished('failed',{status:'failed',attempts:1,totalMs:4000});
 finished('cancelled',{status:'cancelled',queueMs:20,totalMs:20});
 finished('legacy-unknown',{status:'completed',totalMs:1});
 put('learner_support_rounds','round-1','used',JSON.stringify({id:'round-1',generation:1,content:{audit:{provider:'openai-compatible',fallback:false,model:{requestedModel:'gpt-6-luna',reportedModel:'gpt-6-luna'},latencyMs:6000}}}));
 put('learner_support_rounds','round-2','used',JSON.stringify({id:'round-2',generation:1,content:{audit:{provider:'mock',fallback:true,latencyMs:2}}}));
 put('learner_support_rounds','round-3','used',JSON.stringify({id:'round-3',generation:2,content:{audit:{provider:'openai-compatible',fallback:false,model:{requestedModel:'gpt-6-luna',reportedModel:'gpt-6-luna'}}}}));
 const mq=query('formal','used').dashboard.modelQuality;
 assert.deepEqual(Object.fromEntries(['totalRequests','liveCompleted','courseGuard','ruleOnly','mock','fallback','failed','cancelled','unknown'].map(k=>[k,mq[k]])),{totalRequests:10,liveCompleted:2,courseGuard:1,ruleOnly:1,mock:2,fallback:1,failed:1,cancelled:1,unknown:1});
 assert.equal(mq.totalTimingN,6);assert.equal(mq.queueTimingN,2);
 run('high','formal','active',true);
 const highDoc=JSON.parse(db.prepare('SELECT document FROM three_arm_runs WHERE id=?').get('high').document);highDoc.allocatedObjectiveScore=6;
 db.prepare('UPDATE three_arm_runs SET document=? WHERE id=?').run(JSON.stringify(highDoc),'high');
 put('proactive_decisions','high-cue','high','GH-01-K01',1,'support','mastery_enrichment');
 put('proactive_interventions','high','high-cue',JSON.stringify({authority:{level:'A2'}}));
 put('events','high',1,JSON.stringify({eventType:'proactive_surface_visible',unitId:'GH-01-K01',data:{decisionId:'high-cue',exposureKind:'support_content',qualifiedVisible:true}}));
 const strata=query('formal','used','high').dashboard.sources.byPretestStratum;
 assert.deepEqual([strata.low0to3.observed,strata.low0to3.seenStudents,strata.high4to6.observed,strata.high4to6.seenStudents],[1,0,1,1]);
 assert.deepEqual([strata.low0to3.byLesson[0].observed,strata.low0to3.byLesson[0].seenStudents,strata.high4to6.byLesson[0].observed,strata.high4to6.byLesson[0].seenStudents],[1,0,1,1]);
 assert.equal(strata.high4to6.byLesson[1].observed,0,'unvisited knowledge points must not be counted as zero exposure');
 const delivery=require('../app/shared/model-delivery-metrics');
 assert.equal(delivery.classify({...live,reportedModel:'gpt-6-luna-2026-01-01',identityMatch:'dated_snapshot'}),'liveCompleted');
 assert.equal(delivery.classify({...live,reportedModel:'another-model'}),'unknown');
 assert.equal(delivery.classify({status:'completed'}),'unknown');
 assert.equal(delivery.classify(delivery.fromSupportAudit({provider:'courseware',fallback:false})),'ruleOnly');
 assert.equal(delivery.classify(delivery.fromSupportAudit({provider:'courseware',fallback:true})),'fallback');
 const measures=require('../lib/assessments/three-arm-measures-registry').current();
 const regulation=require('../lib/assessments/regulation-transfer-r55');
 run('current','human_pilot','active',true);
 const currentDoc=JSON.parse(db.prepare('SELECT document FROM three_arm_runs WHERE id=?').get('current').document);
 const currentProtocol={fingerprint:'test-r55',measuresVersion:measures.version,instruments:measures};
 put('three_arm_protocols','current-protocol',JSON.stringify(currentProtocol));
 Object.assign(currentDoc,{studyId:'current-protocol',protocolFingerprint:currentProtocol.fingerprint,regulationVersion:regulation.version});
 db.prepare('UPDATE three_arm_runs SET study_id=?,document=? WHERE id=?').run(currentDoc.studyId,JSON.stringify(currentDoc),'current');
 put('regulation_transfer_sessions','current',JSON.stringify({instrumentVersion:regulation.version,events:[e('sensor','reflection_saved'),e('rule_evidence','reflection_saved')]}));
 put('regulation_transfer_final_scores','current',JSON.stringify({instrumentVersion:regulation.version,status:'human_frozen',behaviorScore:8}));
 put('three_arm_records','current','survey','final',JSON.stringify({instrumentVersion:measures.version,answers:{agent_control:'unknown',missed_proactive_help:4}}));
 put('three_arm_records','current','survey','followup',JSON.stringify({instrumentVersion:measures.version,answers:{
   followup_practice:2,followup_duration:1,followup_resources:[1,2],followup_math_help:[9],followup_regulation_help:[2,3],
   followup_interruption:2,followup_issue_detail:'private pilot note',followup_peer_discussion:1
 }}));
 put('events','current',1,JSON.stringify({eventType:'courseware_interaction_change',unitId:'GH-01-K02',sceneType:'mindMap',research:{beforeFirstLessonCalibration:true}}));
 const report=query('human_pilot','current'),evidence=report.dashboard.evidence[0];
 assert.equal(report.participants[0].scores.regulation.value,8);
 assert.equal(evidence.surveyCompleted.followup.complete,1);
 assert.equal(evidence.surveys['F04②'].counts[2],1);
 assert.equal(evidence.surveys['F07②'].excluded,1);
 assert.equal(evidence.surveys.P20.unknown,1);
 assert.equal(evidence.surveys.P21.counts[3],1);
 assert.equal(evidence.logs.blocked,1);
 assert.equal(evidence.scenes['GH-01-K02/mindMap'],undefined);
 assert(!JSON.stringify(report).includes('private pilot note'));
 db.exec('DROP TABLE learning_state_versions');
 assert.deepEqual(query('formal','old').participants[0].visibility,{status:'unknown',count:null,seen:null});
 console.log('PASS: authenticated multi-selection, deduplication, withdrawal/cohort rejection, empty vs zero, frozen scores, per-stage completion, version-matched visibility, and response size limit.');
 }finally{db.close();if(server.listening)await new Promise(done=>server.close(done));fs.rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1});
