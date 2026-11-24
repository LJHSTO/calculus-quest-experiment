'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-visible-offer-')), 'synthetic.db');
process.env.NODE_ENV = 'test';
const db = require('../db');
(async () => {
  await db.getDb();
  const at = '2026-11-16T12:00:00Z', expired = '2026-11-16T12:02:00Z', later = '2026-11-16T12:20:00Z';
  db.upsertUser('synthetic', '本机合成邀请测试', at, at);
  db.upsertUser('other', '另一合成账号', at, at);
  for (const id of ['shown', 'unseen']) {
    db.insertProactiveDecision({ id, user_id: 'synthetic', experiment_id: 'r22', condition: 'treatment_full', policy_mode: 'active', chapter_id: 'V14-C1', unit_id: id, scope_key: id, scene_type: 'quiz', candidate_kind: 'quiz_review', policy_version: 'test', contract_version: 'test', adapter_version: 'test', decision: 'offer', delivery_decision: 'intervene', action: 'offer_hint', support_level: 'L2', created_at: at, expires_at: expired });
    db.insertProactiveIntervention({ id: 'i-' + id, decision_id: id, user_id: 'synthetic', status: 'offered', created_at: at });
  }
  db.resolveProactiveIntervention({ userId: 'synthetic', decisionId: 'shown', resolution: 'shown', resolvedAt: at });
  assert.equal(db.expireProactiveInterventions({ at: later, userId: 'synthetic', experimentId: 'r22' }), 1);
  assert.equal(db.getProactiveIntervention('i-unseen').status, 'expired');
  assert.equal(db.getProactiveIntervention('i-shown').status, 'shown');
  assert.equal(db.getOpenProactiveInterventionForScope('synthetic', 'r22', 'shown', later).id, 'i-shown');
  const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  const start = source.indexOf('function proactiveDecisionInteractionAccess(');
  const end = source.indexOf('\nfunction policyAssistantInterventionAccess(', start);
  assert(start > 0 && end > start);
  const context = { db: { ...db, currentLearningGeneration: () => 1, getProactiveParticipation: () => ({ status: 'enrolled' }) }, proactiveStudyConfig: { experimentId: 'r22', chapterId: 'V14-C1', mode: 'active' }, proactiveExperimentRuntime: () => ({ status: 'active' }), proactiveStudentPreference: () => 'standard', activeProactiveOutcomeSession: () => null };
  vm.createContext(context); vm.runInContext(source.slice(start, end), context);
  assert.equal(context.proactiveDecisionInteractionAccess('synthetic', db.getProactiveDecision('shown'), Date.parse(later)).ok, true, '已显示邀请过旧TTL仍可接受');
  assert.equal(context.proactiveDecisionInteractionAccess('synthetic', db.getProactiveDecision('unseen'), Date.parse(later)).reason, 'expired');
  const decision = db.getProactiveDecision('shown');
  for (const change of [{user_id:'other'},{experiment_id:'other'},{chapter_id:'other'},{delivery_decision:'stay_silent'},{learning_generation:2}]) assert.equal(context.proactiveDecisionInteractionAccess('synthetic',{...decision,...change},Date.parse(later)).ok,false,JSON.stringify(change));
  context.proactiveStudyConfig.mode='off'; assert.equal(context.proactiveDecisionInteractionAccess('synthetic',decision).ok,false); context.proactiveStudyConfig.mode='active';
  context.proactiveExperimentRuntime=()=>({status:'paused'});assert.equal(context.proactiveDecisionInteractionAccess('synthetic',decision).reason,'paused');context.proactiveExperimentRuntime=()=>({status:'active'});
  context.proactiveStudentPreference=()=>'off';assert.equal(context.proactiveDecisionInteractionAccess('synthetic',decision).ok,false);context.proactiveStudentPreference=()=>'standard';
  context.activeProactiveOutcomeSession=()=>({id:'protected'});assert.equal(context.proactiveDecisionInteractionAccess('synthetic',decision).ok,false);context.activeProactiveOutcomeSession=()=>null;
  context.db.getProactiveParticipation=()=>({status:'withdrawn'});assert.equal(context.proactiveDecisionInteractionAccess('synthetic',decision).ok,false);context.db.getProactiveParticipation=()=>({status:'enrolled'});
  assert.equal(db.resolveProactiveIntervention({ userId:'other',decisionId:'shown',resolution:'accepted',resolvedAt:later }).ok,false,'跨owner不得接受');
  assert.equal(db.resolveProactiveIntervention({ userId: 'synthetic', decisionId: 'shown', resolution: 'accepted', resolvedAt: later }).ok, true);
  assert.equal(db.getOpenProactiveInterventionForScope('synthetic', 'r22', 'shown', later), null, '明确接受后不再作为未处理提醒');
  assert.equal(db.resolveProactiveIntervention({ userId:'synthetic',decisionId:'shown',resolution:'accepted',resolvedAt:later }).ok,false,'接受不能重放');
  // Extract exactly the production restore functions; exercise owner, scene,
  // generation, lifecycle and active measurement checks with synthetic records.
  const restoreEnd=source.indexOf('\nfunction normalizeAssistantQuizReviewProgress(',end);
  const restoreDecision={...decision,unit_id:'unit',scope_key:'unit',scene_type:'game',action:'offer_hint',adapter_version:'adapter'};
  const restoreIntervention={id:'restorable',user_id:'synthetic',decision_id:decision.id,status:'accepted',presentation:JSON.stringify({assistantPrompt:'原帮助',interactionMode:'student_reply'})};
  let life={phase:'accepted_pending_response',activeDecisionId:decision.id,activeInterventionId:'restorable'};
  context.proactiveStudyConfig.adapterVersion='adapter';
  context.parseStoredJson=(v,f)=>{try{return JSON.parse(v)}catch{return f}};
  context.proactivePolicy={lifecycle:{isLifecycleAction:()=>true,normalize:v=>v}};
  context.issueAssistantIntervention=(user,resolved,p,at,ids)=>ids.id;
  context.db={...context.db,getProactivePolicyState:(user)=>user==='synthetic'?{lifecycle_json:JSON.stringify(life)}:null,getProactiveDecisionForUser:(user,id)=>user==='synthetic'&&id===decision.id?restoreDecision:null,getProactiveIntervention:()=>restoreIntervention};
  vm.runInContext(source.slice(end,restoreEnd),context);
  const restore=()=>context.restoreAcceptedSupportPrompt('synthetic',{unit:{id:'unit'}},'game');
  assert.equal(restore().interventionId,'restorable');
  assert.equal(context.restoreAcceptedSupportPrompt('other',{unit:{id:'unit'}},'game'),null);
  assert.equal(context.restoreAcceptedSupportPrompt('synthetic',{unit:{id:'other'}},'game'),null);
  assert.equal(context.restoreAcceptedSupportPrompt('synthetic',{unit:{id:'unit'}},'slide'),null);
  for(const [key,value]of [['user_id','other'],['decision_id','other'],['status','shown']]){const old=restoreIntervention[key];restoreIntervention[key]=value;assert.equal(restore(),null,key);restoreIntervention[key]=old;}
  for(const [key,value]of [['learning_generation',2],['adapter_version','old'],['experiment_id','other']]){const old=restoreDecision[key];restoreDecision[key]=value;assert.equal(restore(),null,key);restoreDecision[key]=old;}
  life={...life,phase:'completed'};assert.equal(restore(),null);life.phase='accepted_pending_response';
  context.activeProactiveOutcomeSession=()=>({id:'protected'});assert.equal(restore(),null);context.activeProactiveOutcomeSession=()=>null;
  context.proactiveExperimentRuntime=()=>({status:'paused'});assert.equal(restore(),null);context.proactiveExperimentRuntime=()=>({status:'active'});
  context.proactiveStudentPreference=()=>'off';assert.equal(restore(),null);context.proactiveStudentPreference=()=>'standard';
  // A displayed invitation still closes on a real context change; other owners
  // and generations are not touched by that update.
  context.db=db; context.supportCycles={leaveContext(){}};context.nowIso=()=>later;
  const leaveStart=source.indexOf('function leaveHelpContext('),leaveEnd=source.indexOf('\nconst proactiveGlobalPreferenceControlEnabled',leaveStart);
  vm.runInContext(source.slice(leaveStart,leaveEnd),context);
  for(const [id,user,generation]of [['ctx','synthetic',1],['other-owner','other',1],['other-generation','synthetic',2]]){
    db.insertProactiveDecision({...decision,id,user_id:user,scope_key:'old-unit',unit_id:'old-unit',scene_type:'game',learning_generation:generation});
    db.insertProactiveIntervention({id:'i-'+id,decision_id:id,user_id:user,status:'offered',created_at:at});
    db.resolveProactiveIntervention({userId:user,decisionId:id,resolution:'shown',resolvedAt:at});
  }
  context.leaveHelpContext('synthetic',1,'old-unit','slide');
  assert.equal(db.getProactiveIntervention('i-ctx').status,'shown','同一课的讲解保留原活动上的直接提示');
  context.leaveHelpContext('synthetic',1,'old-unit','game');
  assert.equal(db.getProactiveIntervention('i-ctx').status,'shown');
  context.leaveHelpContext('synthetic',1,'new-unit','game');
  assert.equal(db.getProactiveIntervention('i-ctx').status,'ignored');
  assert.equal(db.getProactiveIntervention('i-other-owner').status,'shown');
  assert.equal(db.getProactiveIntervention('i-other-generation').status,'shown');
  const ui=fs.readFileSync(path.join(__dirname,'../app/main/knowledge-assistant.js'),'utf8');
  const a=ui.indexOf('  function mergeSupportCycles('),b=ui.indexOf('  function applyProactiveStudy(',a);
  assert.ok(a>0&&b>a);vm.runInContext(ui.slice(a,b),context);
  const read=(states,known)=>JSON.parse(JSON.stringify(context.mergeSupportCycles(states,known)));
  const old={id:'first',status:'awaiting_confirmation',revision:2,createdAt:at};
  const accepted={...old,status:'offered',revision:5,content:{message:'原来的讲解'}};
  const closed={...accepted,status:'closed',revision:6};
  assert.deepEqual(read([old],[accepted]),[accepted],'迟到的轮询不会让正文变回询问');
  assert.deepEqual(read([],[accepted]),[accepted],'迟到的空状态不会短暂移除帮助');
  assert.deepEqual(read([accepted],[closed]),[closed],'明确结束后不能由旧回包重新打开');
  const check={...accepted,status:'awaiting_check',revision:8};
  assert.equal(read([check],[accepted])[0].content,null,'独立检查期间遮盖提示正文');
  db.saveNow(); db.releaseWriteLock();
  console.log('r22 已显示邀请保留测试通过：未显示候选仍过期、已显示不自动拒绝、超时接受、owner/scene/generation/paused/withdrawn/measurement边界、原帮助恢复、换上下文终止。');
})().catch(error => { console.error(error); db.releaseWriteLock(); process.exitCode = 1; });
