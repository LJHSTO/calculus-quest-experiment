"use strict";

const crypto = require("node:crypto");
const coreTasks = require('../app/shared/core-learning-task');
const goals = require("./support-goals");
const opportunityRules = require('./proactive-policy/classroom-opportunity-rules');
const {responseTiming,responseGate,SNOOZE_MS}=require('./proactive-policy/intervention-resolution');
const activeStatuses = ["awaiting_confirmation", "queued", "offered", "engaged", "awaiting_check", "postponed"];
function applyAssistanceTool(scope, actions, input, {round, at,stageId}) {
  const catalog=require('./agent-assistance-actions');
  if(!catalog.list(scope,stageId).some(tool=>tool.id===input.toolId))throw new Error('该学习辅助操作与当前知识点不匹配');
  const operation=input.operation;
  if(!['authorize','decline','undo'].includes(operation))throw new Error('请选择有效的授权操作');
  const prior=actions.find(a=>a.round===round&&a.toolId===input.toolId);
  const status=({authorize:'authorized',decline:'declined',undo:'undone'})[operation];
  if(prior?.status===status)return {changed:false,actions,receipt:prior};
  if(operation==='undo'&&prior?.status!=='authorized')throw new Error('只有已执行的演示可以收起');
  if(operation==='decline'&&prior?.status==='authorized')throw new Error('已执行的演示可以选择收起');
  const receipt={toolId:input.toolId,round,status,at,stageId,
    ...(operation==='authorize'?{authorizedAt:at,result:catalog.execute(scope,input.toolId,stageId)}:operation==='undo'?{undoneAt:at}: {declinedAt:at})};
  return {changed:true,actions:[...actions.filter(a=>a!==prior),receipt],receipt};
}
function inquiryAllowed(profile, inquiry) {
  return profile.proactivity !== "reactive" && profile.supportInquiryEnabled === true;
}

// An invitation is a question about support, never a diagnosis of its cause.
function inquiryEvidence(evidence = {}, signal = {}, scope = signal.unitId) {
  const refs=(evidence.evidenceRefs||[]).filter(r=>r.id&&r.capturedAt);
  const opportunity=evidence.classroomOpportunity;
  if(['exploration_reflection','mastery_enrichment'].includes(signal.kind)){
    const extension=signal.kind==='mastery_enrichment';
    const nativeV2=opportunityRules.isNativeV2(opportunity);
    const stage=nativeV2?opportunityRules.optionalOpportunityRef(opportunity):null;
    if(!opportunity?.verified||!evidence.naturalBoundary
      ||(nativeV2?(!stage||evidence.optionalOpportunityBlock):evidence.priorPointHelp)
      ||extension&&(!opportunity.completed||opportunity.correct!==true||nativeV2&&!opportunity.verifiedAttempt)
      ||!extension&&!opportunity.reflectionEligible&&(nativeV2||opportunity.completed||opportunity.predictionMismatch!==true))return null;
    const sources=refs.filter(r=>r.serverRechecked&&r.taskId===opportunity.taskId);
    if(!sources.length)return null;
    const basis=extension?'core_enrichment':opportunity.originalScene?'original_scene_comparison':'core_prediction_comparison';
    const challenge=extension&&require('../app/shared/core-advanced-challenge').tasks[scope];
    return {version:'support-inquiry-v3',purpose:extension?'enrichment_opportunity':'reflection_opportunity',basis,
      ...(stage?{stage}:{}),
      sourceIds:sources.map(r=>r.id),sources,boundary:evidence.boundaryEventType,signalKind:signal.kind,psychologicalState:'unknown',calibrated:false,
      text:extension?`你已完成这次任务。${challenge?.invitation||opportunity.curiosity}`:opportunity.originalScene?`你刚才实际观察了${nativeV2?opportunity.comparisonCount:'两'}种情况。${opportunity.reflectionPrompt}`:`你已经观察了 ${opportunity.comparisonCount} 种情况，有证据可以重新核对最初的判断。一起找找哪条记录最有说服力？`,
      observed:opportunity.observed,guide:extension?opportunity.curiosity:opportunity.reflectionPrompt,
      fingerprint:crypto.createHash('sha256').update(JSON.stringify(sources.map(r=>r.id).sort())).digest('hex')};
  }
  const onSlide=evidence.slideDwellTriggered===true || [evidence.sceneType,evidence.unitType,signal.sceneType].includes('slide') || evidence.boundaryEventType==='slide_reading_pause';
  const reading=onSlide && (evidence.slideDwellTriggered===true || (evidence.slideDwellTriggered!==false && evidence.minimumDwellSeconds>0 && evidence.dwellSeconds>=evidence.minimumDwellSeconds));
  if(signal.kind==='quiet_dwell' && evidence.naturalBoundary && refs.length && (reading || evidence.unproductiveStageDwell)) {
    return {version:'support-inquiry-v3',purpose:'difficulty_support',basis:reading?'verified_slide_dwell':'unproductive_stage_dwell',
      sources:refs,sourceIds:refs.map(r=>r.id),boundary:evidence.boundaryEventType,signalKind:signal.kind,
      signalFamily:reading?(evidence.slideBacktrackFromFailure?'slideBacktrackFromFailure':'slide_dwell'):'unproductive_stage_dwell',
      ...(reading?{observed:{slidePage:evidence.slidePage||1}}:{}),
      text:reading?'这一页的信息量不小。要不要用一个简单的数字例子，把这页的核心关系顺一遍？':'刚才你试了几次操作。选一个量盯着看，再动一次，会看到什么变化？',
      fingerprint:crypto.createHash('sha256').update(JSON.stringify([evidence.boundaryToken||refs[0].id,evidence.stageId])).digest('hex')};
  }
  const coreError=opportunityRules.verifiedTaskError(opportunity);
  if(coreError&&evidence.naturalBoundary){
    const sources=refs.filter(r=>r.serverRechecked&&r.taskId===opportunity.taskId);
    if(!sources.length)return null;
    return {version:'support-inquiry-v3',purpose:'difficulty_support',basis:'core_task_error',sourceIds:sources.map(r=>r.id),sources,
      ...(opportunityRules.stageRef(opportunity)?{stage:opportunityRules.stageRef(opportunity)}:{}),
      boundary:evidence.boundaryEventType,signalKind:signal.kind,psychologicalState:'unknown',calibrated:false,
      recovery:evidence.coreRecovery?.waited?'same_attempt_pause':evidence.coreRecovery?.repeated?'repeated_attempts':null,
      text:(evidence.coreRecovery?'这一关还可以再试一个办法。':'')+(opportunity.invitation||coreTasks.perspectiveCollision(scope,opportunity.errorFocus,opportunity.observed)),
      observed:opportunity.observed,guide:opportunity.reflectionPrompt,
      fingerprint:crypto.createHash('sha256').update(JSON.stringify(sources.map(r=>r.id).sort())).digest('hex')};
  }
  const gap=Number(evidence.confirmedGapCount||0)>0;
  const failures=Number(evidence.sceneAttemptFailures||0)>=2;
  const currentPractice=opportunityRules.verifiedTaskError(evidence.practiceOpportunity)||Number(evidence.assistedTaskFailures||0)>=2;
  if((evidence.commonProbe?.correct===true&&!currentPractice) || evidence.independentAttemptSuccess===true)return null;
  if(!gap&&!failures&&signal.kind==='quiet_dwell'&&evidence.minimumDwellSeconds===45&&evidence.dwellSeconds>=45
    &&evidence.naturalBoundary&&evidence.families?.includes('time')&&refs.length){
    return {version:'support-inquiry-v3',purpose:'difficulty_support',basis:'verified_interactive_dwell',sources:refs,
      sourceIds:refs.map(r=>r.id),boundary:evidence.boundaryEventType,signalKind:signal.kind,
      text:'想在这里停一下，一起看看接下来怎么做吗？',
      fingerprint:crypto.createHash('sha256').update(JSON.stringify(refs.map(r=>r.id).sort())).digest('hex')};
  }
  if((!gap&&!failures&&!currentPractice)||!refs.length)return null;
  if(!evidence.naturalBoundary)return null;
  const useGap=gap&&!currentPractice;
  const selected=refs.filter(r=>useGap?["quiz_result","common_independent_probe"].includes(r.sourceType):/challenge_result|formative_check/.test(r.eventType||""));
  if(!selected.length)return null;
  const sources=selected.map(r=>({...r}));
  return {version:"support-inquiry-v2",purpose:"difficulty_support",basis:useGap?"unresolved_recorded_answer":evidence.assistedTaskFailures===1?"verified_practice_error":"repeated_task_failures",
    sourceIds:sources.map(r=>r.id),sources,boundary:evidence.boundaryEventType,
    signalKind:signal.kind,psychologicalState:"unknown",calibrated:false,
    text:useGap?"回想刚才作答时你最犹豫的一步。要一起找个小例子检验它吗？":coreTasks.perspectiveCollision(scope,evidence.practiceOpportunity?.errorFocus,evidence.practiceOpportunity?.observed),
    fingerprint:crypto.createHash("sha256").update(JSON.stringify(sources.map(r=>r.id).sort())).digest("hex")};
}

function createStore({ db, clock = Date.now, experimentId, presentCheck = (user, check) => check }) {
  const history=require('./support-history').createStore({db});
  let initialized = false;
  const pending = new Map();
  function sql() {
    const d = db.getDbSync();
    if (!initialized) {
      d.run(`CREATE TABLE IF NOT EXISTS learner_support_cycles (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, scope TEXT NOT NULL,
        generation INTEGER NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL,
        payload_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS learner_support_owner ON learner_support_cycles(user_id,generation,scope,updated_at);`);
      initialized = true;
    }
    return d;
  }
  const now = () => new Date(clock()).toISOString();
  function rows(query, args) {
    const stmt = sql().prepare(query), result = [];
    try { stmt.bind(args); while (stmt.step()) result.push(stmt.getAsObject()); } finally { stmt.free(); }
    return result.map(r => ({ ...JSON.parse(r.payload_json), id: r.id, status: r.status, revision: r.revision }));
  }
  function current(user, scope, generation) {
    return expireInquiry(user,rows("SELECT * FROM learner_support_cycles WHERE user_id=? AND scope=? AND generation=? ORDER BY rowid DESC LIMIT 1", [user, scope, generation])[0] || null);
  }
  function issuedChecks(user,scope,generation){
    if(!user)return [];
    const seen=rows('SELECT * FROM learner_support_cycles WHERE user_id=? AND scope=? AND generation=?',[user,scope,generation]).flatMap(c=>[...(c.issuedCheckIds||[]),c.check?.id,c.checkResult?.checkId]);
    const policy=db.getProactivePolicyState?.(user,experimentId,scope);let lifecycle={};try{lifecycle=JSON.parse(policy?.lifecycle_json||'{}');}catch{}
    return [...new Set([...seen,...(lifecycle.issuedVerificationCheckIds||[]),lifecycle.lastVerificationCheckId,lifecycle.activeVerificationCheckId].filter(Boolean))];
  }
  function get(user, id, generation) {
    return expireInquiry(user,rows("SELECT * FROM learner_support_cycles WHERE user_id=? AND id=? AND generation=?", [user, id, generation])[0] || null);
  }
  function audit(user, cycle, eventType, extra = {}) {
    db.insertEvent({ id: crypto.randomUUID(), user_id: user, type: "interaction", created_at: now(), payload: {
      schemaVersion: 1, eventType: `support_cycle_${eventType}`, source: "support_cycle_server",
      chapterId: "V14-C1", unitId: cycle.scope, generation: cycle.generation,
      research: { experimentId, ...history.research(user) },
      data: { cycleId: cycle.id, round:cycle.rounds, profileRevision:cycle.profileRevision, sceneType:cycle.sceneType, revision: cycle.revision, status: cycle.status, at: now(), ...extra }
    } });
  }
  function save(user, cycle, eventType, extra) {
    if (["closed", "expired"].includes(cycle.status)) cycle.pendingContent = null;
    cycle.revision = (cycle.revision || 0) + 1;
    cycle.updatedAt = now();
    sql().run(`INSERT INTO learner_support_cycles VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET status=excluded.status,revision=excluded.revision,payload_json=excluded.payload_json,updated_at=excluded.updated_at`,
    [cycle.id, user, cycle.scope, cycle.generation, cycle.status, cycle.revision, JSON.stringify(cycle), cycle.createdAt, cycle.updatedAt]);
    history.capture(user,cycle,eventType,extra);
    audit(user, cycle, eventType, extra); db.saveNow(); return cycle;
  }
  function expireInquiry(user,c){
    if(c?.status==='awaiting_confirmation'&&c.inquiry?.basis==='exploration_comparison')return save(user,{...c,status:'expired',closeReason:'automatic_reflection_disabled'},'inquiry_expired');
    return c;
  }
  function responseFields(c,resolution) {
    const {streak,cooldownMs}=responseTiming(resolution,c.dismissStreak,c.profile.cooldownSeconds);
    const at=clock();
    return {dismissStreak:streak,blockedUntil:new Date(at+cooldownMs).toISOString(),responseAt:new Date(at).toISOString()};
  }
  function cycleGate(c,evidence={},kind) {
    if (!c || c.snoozeReleasedAt) return '';
    const gate=responseGate({resolution:c.status==='postponed'?'postponed':c.closeReason,stageId:c.snoozeStageId||c.stageId||c.inquiry?.stage?.stageId,sceneType:c.sceneType,
      at:c.responseAt||c.updatedAt,until:c.blockedUntil},evidence,kind,clock());
    if (gate==='policy_cooldown_active' && !c.stageId && !c.inquiry?.stage && c.closeReason==='student_closed' && c.profile.cooldownSeconds<=60 && evidence.assistedTaskFailures>=2
      && (evidence.evidenceRefs||[]).filter(r=>r.serverRechecked && Date.parse(r.capturedAt)>Date.parse(c.updatedAt)).length>=2) return '';
    return gate;
  }
  function releasePostponedCycle(user,c,evidence) {
    if(c?.status!=='postponed'||cycleGate(c,evidence)!=='stage_progression_unlocked')return c;
    return save(user,{...c,status:'closed',closeReason:'stage_changed',pendingContent:null,blockedUntil:null,snoozeReleasedAt:now()},'snooze_ended',{reason:'stage_changed'});
  }
  function invite(user,scope,generation,{evidence,signal,decisionId,profile,profileRevision,sceneType=""}){
    if(!goals.CURRICULUM[scope])return null;
    if (signal.kind==='task_difficulty') {
      const task=evidence.classroomOpportunity||evidence.practiceOpportunity;
      if(task && !evidence.coreRecovery && !opportunityRules.verifiedTaskError(task,{interventionFocus:profile.interventionFocus,cautious:profile.minimumEvidenceFamilies>1,confirmedGapCount:evidence.confirmedGapCount}))return null;
    }
    const cue=inquiryEvidence(evidence,signal,scope);if(!cue)return null;
    if(!inquiryAllowed(profile,cue))return null;
    const history=rows("SELECT * FROM learner_support_cycles WHERE user_id=? AND generation=? ORDER BY rowid DESC",[user,generation]);
    if(history.some(c=>activeStatuses.includes(expireInquiry(user,c)?.status)))return null;
    const prior=history.find(c=>c.scope===scope);
    const scopeEvidence={...evidence,sceneType:sceneType||evidence.sceneType,stageId:evidence.stageId||evidence.classroomOpportunity?.stageId,
      lastStageFailureAt:evidence.lastStageFailureAt || (opportunityRules.verifiedTaskError(evidence.classroomOpportunity)?evidence.classroomOpportunity.latestAt:0)};
    const gate=cycleGate(prior,scopeEvidence,signal.kind);
    if(gate && !['stage_progression_unlocked','core_stage_recovery'].includes(gate))return null;
    const freshErrors=cue.basis==='repeated_task_failures' && !scopeEvidence.stageId && profile.cooldownSeconds<=60;
    const previous=history.filter(c=>c.scope===scope&&c.inquiry);
    if(opportunityRules.optionalPurposes.has(cue.purpose)){
      if(opportunityRules.isNativeV2(evidence.classroomOpportunity)){
        if(opportunityRules.optionalOpportunityBlock(evidence.classroomOpportunity,history.filter(c=>c.scope===scope),clock()))return null;
      }else if(previous.some(c=>c.inquiry.dispatchedAt||c.inquiry.exposure||c.inquiry.purpose===cue.purpose))return null;
    }
    const sameAttempt=c=>cue.stage?c.inquiry.stage?.taskId===cue.stage.taskId
      &&c.inquiry.stage.stageId===cue.stage.stageId&&c.inquiry.stage.attemptId===cue.stage.attemptId
      :c.inquiry.fingerprint===cue.fingerprint;
    const earlier=previous.filter(sameAttempt);
    const retrySameAttempt=Boolean(earlier.length&&cue.recovery==='same_attempt_pause'&&gate==='core_stage_recovery'
      && !earlier.some(c=>c.inquiry.recovery==='same_attempt_pause'));
    if(earlier.length&&!retrySameAttempt)return null;
    if(previous.some(c=>c.inquiry.fingerprint===cue.fingerprint)&&!retrySameAttempt)return null;
    // A longer list containing the old error is not itself new evidence.
    const latest=previous[0];
    if(latest&&!retrySameAttempt&&!cue.sources.some(r=>!previous.some(c=>c.inquiry.sourceIds.includes(r.id))&&Date.parse(r.capturedAt)>Date.parse(latest.createdAt)))return null;
    if(latest&&freshErrors&&cue.sources.filter(r=>!previous.some(c=>c.inquiry.sourceIds.includes(r.id))&&Date.parse(r.capturedAt)>Date.parse(latest.updatedAt||latest.createdAt)).length<2)return null;
    const at=now();
    const errorFocus=opportunityRules.turnFocus(signal.kind,evidence),distinctFailures=evidence.distinctFailures??evidence.classroomOpportunity?.distinctFailures??evidence.assistedTaskFailures??0;
    return save(user,{id:crypto.randomUUID(),experimentId,scope,sceneType,generation,stageId:scopeEvidence.stageId||'',errorFocus,distinctFailures,
      dismissStreak:prior?.dismissStreak||0,createdAt:at,revision:0,status:"awaiting_confirmation",
      initiation:"agent_initiated_confirmation",inquiry:{...cue,decisionId,proposedAt:at,exposure:null},need:null,plan:null,
      profile:{...opportunityRules.turnProfile(profile,errorFocus,distinctFailures)},profileRevision,contentVersion:goals.VERSION,expiresAt:null,expiryPolicy:"until_context_or_choice",
      rounds:0,content:null,feedback:null,check:null,checkResult:null,exposure:null},"inquiry_offered",{cue,decisionId,profileRevision,delivery:"offered_not_exposure"});
  }
  function report(user, scope, generation, input, profile, profileRevision) {
    if (!goals.CURRICULUM[scope]) throw new Error("知识点无效");
    const need = goals.validateNeed(input);
    const prior = current(user, scope, generation);
    const requestId=typeof input.requestId==="string"&&/^[a-zA-Z0-9-]{16,80}$/.test(input.requestId)?input.requestId:null;
    if(requestId&&prior?.requestId===requestId)return prior;
    if(input.inquiryId){
      if(prior?.id!==input.inquiryId||prior.status!=="awaiting_confirmation")throw Object.assign(new Error("这次询问已结束或过期；仍可主动选择需要"),{status:409});
      if(prior.profileRevision!==profileRevision)throw Object.assign(new Error("设置已变化，请重新选择需要"),{status:409});
      const plan=goals.selectPlan(need,profile),at=clock();
      return save(user,{...prior,requestId,need,plan,confirmedAt:now(),inquiry:{...prior.inquiry,response:need.need,responseAt:now()},
        status:plan?"queued":"closed",closeReason:plan?null:need.need==="none"?"student_declined":"need_unresolved",
        ...(plan?{blockedUntil:null}:responseFields(prior,'student_declined')),
        dueAt:now(),expiresAt:new Date(at+profile.ttlSeconds*1000).toISOString()},"inquiry_confirmed",{need,plan,inquiryId:prior.id});
    }
    if (prior?.status === "awaiting_check") throw Object.assign(new Error("请先完成独立检查，或结束本轮帮助"), { status: 409 });
    if (prior && activeStatuses.includes(prior.status)) save(user, { ...prior, status: "closed", closeReason: "student_revised_need" }, "superseded");
    const plan = goals.selectPlan(need, profile), at = clock();
    const cycle = { id: crypto.randomUUID(), requestId, experimentId, scope, stageId:input.stageId||'', sceneType:typeof input.sceneType==='string'?input.sceneType.slice(0,80):'', generation, createdAt: now(), revision: 0,
      status: plan ? "queued" : "closed", closeReason: need.need === "none" ? "student_declined" : plan ? null : "need_unresolved",
      blockedUntil:need.need==="none"?new Date(at+profile.cooldownSeconds*1000).toISOString():null,
      errorFocus:need.need==='enrichment'?'enrichment':'concept',need, plan, profile: { ...profile }, profileRevision, contentVersion: goals.VERSION,
      dueAt: new Date(at + (profile.timingMode === "delayed" ? profile.delaySeconds * 1000 : 0)).toISOString(),
      expiresAt: new Date(at + profile.ttlSeconds * 1000).toISOString(), rounds: 0, content: null,
      feedback: null, check: null, checkResult: null, exposure: null,
      initiation: "student_confirmed_need", evidenceBoundary: "自述不是诊断；操作次数不用于推断动机；自评不等于掌握" };
    return save(user, cycle, "need_confirmed", { need, plan, profile: cycle.profile, profileRevision, initiation: cycle.initiation });
  }
  function checkOwner(user, id, generation, revision) {
    const cycle = get(user, id, generation);
    if (!cycle) throw Object.assign(new Error("学习支持记录不存在或不属于当前账号与轮次"), { status: 404 });
    if (current(user, cycle.scope, generation)?.id !== id) throw Object.assign(new Error("本轮帮助已更新，请重新读取"), { status: 409 });
    if (revision !== undefined && revision !== cycle.revision) throw Object.assign(new Error("记录已在另一页面更新，请重新读取"), { status: 409 });
    return cycle;
  }
  function gateReason(cycle, guard) {
    if (guard.protected) return "independent_assessment";
    if (guard.profileRevision !== cycle.profileRevision) return "configuration_changed";
    if (guard.disabled) return "student_or_protocol_disabled";
    if (guard.occupied) return "another_support_cycle_active";
    if (Date.parse(cycle.expiresAt) <= clock()) return "expired";
    if (Date.parse(cycle.dueAt) > clock()) return "waiting_for_due_time";
    if (cycle.profile.boundaryOnly && !guard.boundary) return "waiting_for_boundary";
    return null;
  }
  async function advance(user, scope, generation, { guard, generate, memory = [] }) {
    const key = `${user}:${scope}:${generation}`;
    if (pending.has(key)) return pending.get(key);
    const task = (async () => {
      let cycle = current(user, scope, generation);
      if (!cycle || !["queued", "postponed"].includes(cycle.status)) return cycle;
      const initialGuard = guard();
      cycle=releasePostponedCycle(user,cycle,initialGuard);
      if(cycle.status==='closed')return cycle;
      const reason = cycle.pendingContent && cycle.pendingContextKey !== initialGuard.contextKey ? "context_changed" : gateReason(cycle, initialGuard);
      if (reason) {
        if (["expired", "configuration_changed", "context_changed"].includes(reason)) cycle.status = "expired";
        if (cycle.lastGate !== reason) save(user, { ...cycle, lastGate: reason }, "decision_silent", { reason });
        return current(user, scope, generation);
      }
      cycle = save(user, { ...cycle, lastGate: "eligible", generationStartedAt: now() }, cycle.pendingContent ? "decision_reuse" : "decision_generate", {
        decisionSource: "confirmed_need_and_rule", plan: cycle.plan, evidence: cycle.need, memory,
        modelDoesNotChoosePermissions: true, calibratedPsychologicalInference: false
      });
      const version = cycle.revision;
      const invitedNeed={enrichment_opportunity:'enrichment',reflection_opportunity:'reflection'}[cycle.inquiry?.purpose];
      const content = cycle.pendingContent || await generate({ scope, sceneType:cycle.sceneType||'slide', need: cycle.need, plan: cycle.plan, memory,
        lecturePage:initialGuard.lecturePage,
        exploration:cycle.inquiry?.observed&&(!invitedNeed||invitedNeed===cycle.need.need)?cycle.inquiry:null,
        previous: cycle.content && { message: cycle.content.message, nextStep:cycle.content.nextStep, feedback: cycle.feedback } });
      const fresh = current(user, scope, generation);
      if (fresh?.id !== cycle.id || fresh.revision !== version) {
        audit(user, cycle, "generation_discarded", { reason: "cycle_changed", audit: content.audit }); db.saveNow(); return fresh;
      }
      const finalGuard = guard();
      const released=releasePostponedCycle(user,fresh,finalGuard);
      if(released.status==='closed')return released;
      // Ageing alone cannot revoke a boundary at which generation was admitted.
      // A later task action changes/removes its token and still defers delivery.
      const sameBoundary = initialGuard.boundaryToken && initialGuard.boundaryToken === finalGuard.boundaryToken;
      const contextChanged = initialGuard.contextKey !== finalGuard.contextKey;
      const after = contextChanged ? "context_changed" : gateReason(fresh, { ...finalGuard, boundary: finalGuard.boundary || Boolean(sameBoundary) });
      if (after) return save(user, { ...fresh, lastGate: after,
        pendingContent: after === "waiting_for_boundary" ? content : null, pendingContextKey: initialGuard.contextKey,
        status: ["expired", "configuration_changed", "context_changed"].includes(after) ? "expired" : fresh.status },
        after === "waiting_for_boundary" ? "generation_deferred" : "generation_discarded", { reason: after, audit: content.audit });
      const context=history.research(user);
      const supportSpec=require('./support-spec').create({id:fresh.id+':'+(fresh.rounds+1),run:context.runId?{id:context.runId,mode:context.kind,protocolFingerprint:context.protocolFingerprint}:null,
        scope,sceneType:fresh.sceneType,profileRevision:fresh.profileRevision,profile:fresh.profile,content,plan:fresh.plan,expiresAt:fresh.expiresAt,contentVersion:fresh.contentVersion,
        source:content.audit?.provider==='courseware'?'courseware':content.audit?.fallback?'fallback_template':'model'});
      return save(user, { ...fresh, status: "offered", content, supportSpec,
        ...(initialGuard.lecturePage && { lecturePage: initialGuard.lecturePage }),
        pendingContent: null, exposure:null, activityState:null, rounds: fresh.rounds + 1, offeredAt: now(), lastGate: "eligible" }, "offered", {
        plan: fresh.plan, content, decisionSource: "confirmed_need_and_rule", delivery: "offered_not_exposure"
      });
    })();
    pending.set(key, task);
    try { return await task; } finally { pending.delete(key); }
  }
  function act(user, id, generation, input, { adapter }) {
    const c = checkOwner(user, id, generation, input.revision);
    const action = input.action;
    if(action==='tool'){
      if(!['offered','engaged'].includes(c.status)||input.round!==c.rounds)throw new Error('请在当前帮助轮次内使用演示');
      const result=applyAssistanceTool(c.scope,Array.isArray(c.toolActions)?c.toolActions:[],input,{round:c.rounds,at:now(),stageId:c.stageId});
      const opened=result.receipt.status==='authorized'&&c.status==='offered';
      return result.changed?save(user,{...c,toolActions:result.actions,...(opened?{status:'engaged',acceptedAt:now()}: {})},`tool_${result.receipt.status}`,{receipt:result.receipt,opened:result.receipt.status==='authorized'}):c;
    }
    if(action==="activity"){
      if(!["offered","engaged"].includes(c.status))throw new Error("请先打开当前帮助；独立检查期间不能操作提示");
      if(input.round!==c.rounds)throw new Error("帮助轮次已经更新，请使用当前这一轮");
      const activities=require('./support-activity'),result=activities.apply(c.content?.activity,c.activityState,input);
      if(!result.changed)return c;
      const activityState={...result.state,...(result.state.delta!==null?{feedback:activities.rangeFeedback(result.state.delta,c.content.activity)}:{})};
      return save(user,{...c,activityState},"activity_interaction",{activityVersion:activities.VERSION,activityId:input.activityId,operation:input.operation,itemId:input.itemId||null,value:result.state.delta,state:activityState,evidenceScope:result.evidenceScope,independent:false,notMasteryEvidence:true});
    }
    if(action==="inquiry_exposed"){
      if(c.status!=="awaiting_confirmation"||c.inquiry.exposure)return c;
      if(!Number.isFinite(input.visibleMs)||!Number.isFinite(input.visibleFraction)||input.visibleMs<1000||input.visibleFraction<.5||input.visibleFraction>1)throw new Error("尚未达到可见曝光标准");
      return save(user,{...c,inquiry:{...c.inquiry,exposure:{at:now(),visibleMs:1000,minimumFraction:.5,source:"client_visibility_receipt"}}},"inquiry_exposed",{notAttentionProof:true});
    }
    if(action==="postpone"&&c.closeReason==='inquiry_postponed')return c;
    if(action==="postpone"&&c.status==="awaiting_confirmation")return save(user,{...c,status:"closed",closeReason:"inquiry_postponed",snoozeStageId:input.snoozeStageId,
      ...responseFields(c,'inquiry_postponed')},"inquiry_postponed",{requiresNewEvidence:true});
    if (action === "exposed") {
      if(input.round!==undefined&&input.round!==c.rounds)throw Object.assign(new Error("提示轮次已更新"),{status:409});
      if (!["offered", "engaged"].includes(c.status) || c.exposure) return c;
      if (!Number.isFinite(input.visibleMs) || !Number.isFinite(input.visibleFraction) || input.visibleMs < 1000 || input.visibleFraction < .5 || input.visibleFraction > 1) throw new Error("尚未达到可见曝光标准");
      return save(user, { ...c, exposure: { at: now(), round:c.rounds, source: "client_visibility_receipt", visibleMs: 1000, minimumFraction: .5 } }, "exposed", { source: "client_visibility_receipt", round:c.rounds, notAttentionProof: true });
    }
    if (action === "close" || action === "decline") {
      if (!activeStatuses.includes(c.status)) return c;
      return save(user, { ...c, status: "closed", ...responseFields(c,action==='close'?'student_closed':'student_declined'), closeReason: action === "close" ? "student_closed" : "student_declined" }, "closed", { reason: action });
    }
    if (action === "postpone") {
      if (!["offered", "engaged", "queued"].includes(c.status)) throw new Error("当前状态不能暂缓");
      const response=responseFields(c,'postponed');
      return save(user,{...c,status:"postponed",snoozeStageId:input.snoozeStageId,...response,dueAt:response.blockedUntil,
        expiresAt:new Date(clock()+Math.max(SNOOZE_MS,c.profile.ttlSeconds*1000)).toISOString()},"postponed",{delaySeconds:SNOOZE_MS/1000});
    }
    if (action === "accept") {
      if(c.status==='engaged')return c;
      if (c.status !== "offered") throw new Error("当前没有可接受的帮助");
      return save(user, { ...c, status: "engaged", acceptedAt: now() }, "accepted",input.source==='in_task_reply'?{source:'in_task_reply'}:{});
    }
    if (action === "feedback") {
      if (!["offered", "engaged"].includes(c.status)) throw new Error("请先查看当前帮助");
      if (!["helped", "not_helped", "mismatch", "prefer_stop"].includes(input.result)) throw new Error("请选择反馈");
      const requestMore = input.requestMore === true;
      const feedback = { result: input.result, requestMore, ratings: goals.ratings(input.ratings), note: String(input.note || "").trim().slice(0, 600),
        perceivedGoal: Object.hasOwn(goals.GOALS, input.perceivedGoal) ? input.perceivedGoal : null, at: now(), selfReportNotLearningGain: true };
      const follow = requestMore && input.result !== "prefer_stop" && c.rounds <= c.profile.supportFollowups;
      const delayMs=follow?0:c.profile.cooldownSeconds*1000;
      return save(user, { ...c, feedback, status: follow ? "queued" : "engaged",
        ...(follow?{plan:goals.selectPlan(c.need,c.profile,feedback.note)}:{}),
        followupRequestedAt:follow?now():null,
        dueAt: new Date(clock() + delayMs).toISOString(),
        expiresAt: new Date(clock() + delayMs + c.profile.ttlSeconds * 1000).toISOString(),
        closeReason: input.result === "prefer_stop" ? "student_stop" : null,
        ...(input.result === "prefer_stop" ? { status: "closed",...responseFields(c,'student_stop') } : {}) }, "feedback", { feedback, followupQueued: follow, followupLimit: c.profile.supportFollowups });
    }
    if (action === "start_check") {
      if (!["offered", "engaged"].includes(c.status)) throw new Error("当前没有可检查的帮助");
      const seen=issuedChecks(user,c.scope,generation);
      // Current levels share a common independent pool; support intensity is not test difficulty.
      const stageId=c.inquiry?.stage?.stageId||c.inquiry?.observed?.stageId||c.stageId;
      const check = presentCheck(user, adapter.nextVerificationCheck(c.scope, "L1", c.check?.id,seen,'',{stageId}),c.scope,seen.length,adapter);
      if (!check) throw new Error("本知识点暂无可用独立检查");
      return save(user, { ...c, status: "awaiting_check", check, issuedCheckIds:[...new Set([...(c.issuedCheckIds||[]),check.id])],checkStartedAt: now() }, "check_started", { check, evidenceScope: "local_independent_probe_not_common_outcome",coursewareHiddenDuringCheck:true });
    }
    if (action === "submit_check" || action === "skip_check") {
      // Retrying after a lost response returns the saved result, never another grade.
      if(c.status === "closed" && c.checkResult?.checkId === input.checkId) return c;
      if (c.status !== "awaiting_check" || input.checkId !== c.check.id) throw Object.assign(new Error("独立检查已更新"), { status: 409 });
      const grade = action === "skip_check" ? null : adapter.gradeVerificationCheck({ knowledgePointId: c.scope, supportLevel: "L1", checkId: c.check.id, response: input.response });
      if (action !== "skip_check" && !grade) throw new Error("请选择有效答案");
      const result = { checkId: c.check.id, instrumentVersion:c.check.instrumentVersion, ...(c.check.presentedOptionOrder && { presentedOptionOrder:c.check.presentedOptionOrder }), response: grade?.response ?? null, correct: grade?.correct ?? null,
        prompt: c.check.prompt, responseLabel: grade?.responseLabel || "", correctLabel: grade?.correctLabel || "",
        explanation: grade?.explanation || "", unitId:c.scope, sceneType:c.sceneType || "slide",
        status: grade ? grade.correct ? "correct" : "incorrect" : "skipped", at: now(), evidenceScope: "local_independent_probe_not_mastery" };
      return save(user, { ...c, status: "closed",...responseFields(c,'independent_check_finished'), closeReason: "independent_check_finished", checkResult: result }, "check_result", { result });
    }
    throw new Error("不支持的学习帮助操作");
  }
  function state(user, generation) {
    return rows("SELECT * FROM learner_support_cycles WHERE user_id=? AND generation=? ORDER BY rowid DESC LIMIT 60", [user, generation]).map(c=>expireInquiry(user,c));
  }
  function deferredReviews(user, generation) {
    return rows(`SELECT * FROM learner_support_cycles WHERE user_id=? AND generation=?
      AND json_extract(payload_json,'$.closeReason')='inquiry_postponed'
      AND json_extract(payload_json,'$.deferredReviewCompletedAt') IS NULL ORDER BY rowid DESC`, [user,generation]);
  }
  function completeDeferredReview(user, generation, id) {
    const cycle = get(user,id,generation);
    if(cycle?.closeReason!=='inquiry_postponed'||cycle.experimentId!==experimentId)return false;
    if(!cycle.deferredReviewCompletedAt)save(user,{...cycle,deferredReviewCompletedAt:now()},'deferred_review_completed');
    return true;
  }
  function forDelivery(user,generation){
    return state(user,generation).map(c=>{
      if(c.status!=='awaiting_confirmation'||c.inquiry.dispatchedAt)return c;
      // Commit before sending the response. Rendering and the qualified visibility receipt
      // can reach different requests in either order. Dispatch is not a visibility receipt.
      return save(user,{...c,inquiry:{...c.inquiry,dispatchedAt:now()}},'inquiry_dispatched');
    });
  }
  function cancel(user,generation,reason){for(const c of state(user,generation))if(activeStatuses.includes(c.status))save(user,{...c,status:"closed",closeReason:reason},"closed",{reason});}
  return { current, report, invite, cycleGate, advance, act, state, forDelivery, cancel, issuedChecks, deferredReviews, completeDeferredReview, earlierTurns:history.earlierTurns,
    hasPointExposure(user,scope,generation){return state(user,generation).some(c=>c.scope===scope&&(c.inquiry?.exposure||c.inquiry?.dispatchedAt||c.exposure||c.rounds>0));},
    optionalOpportunityBlock(user,scope,generation,opportunity){
      const previous=rows('SELECT * FROM learner_support_cycles WHERE user_id=? AND scope=? AND generation=? ORDER BY rowid DESC',[user,scope,generation]);
      return opportunityRules.optionalOpportunityBlock(opportunity,previous,clock());
    },
    leaveContext(user,generation,scope,sceneType){for(const c of state(user,generation)){
      if(!c.snoozeReleasedAt && c.closeReason==='inquiry_postponed' && Date.parse(c.blockedUntil)>clock() && c.scope!==scope)
        save(user,{...c,blockedUntil:null,snoozeReleasedAt:now()},'snooze_ended',{reason:'context_changed'});
      if(activeStatuses.includes(c.status)&&c.status!=='awaiting_check'&&c.scope!==scope)
        save(user,{...c,status:'closed',closeReason:'scene_changed',pendingContent:null,
          ...(c.status==='postponed'?{blockedUntil:null,snoozeReleasedAt:now()}:{})},'closed',{reason:'scene_changed',fromScene:c.sceneType,toScene:sceneType});
    }},
    retractInquiry(user,scope,generation,reason){
      const c=current(user,scope,generation);
      if(c?.status!=="awaiting_confirmation")return c;
      if(reason==='evidence_resolved'&&(c.inquiry.dispatchedAt||c.inquiry.exposure))return c;
      return save(user,{...c,status:"closed",closeReason:reason},"inquiry_retracted",{reason});
    },
    leaveTaskStage(user, scope, generation, stage, passed) {
      const cycle=current(user,scope,generation);
      if(!cycle||!activeStatuses.includes(cycle.status)||require('../app/shared/core-learning-task').helpMatchesStage(scope,cycle,stage,passed))return;
      const reason=passed?'core_step_completed':'stage_changed';
      return save(user,{...cycle,status:'closed',closeReason:reason,pendingContent:null,blockedUntil:null},'closed',{reason,stage});
    },
    leaveLecturePage(user, scope, generation, page) {
      const cycle = current(user, scope, generation);
      if (!cycle || cycle.sceneType !== 'slide' || !activeStatuses.includes(cycle.status) || cycle.status === 'awaiting_check') return;
      const sourcePage = cycle.lecturePage ?? cycle.content?.lecturePage ?? cycle.inquiry?.observed?.slidePage;
      if (sourcePage === page) return;
      return save(user, { ...cycle, status: 'closed', closeReason: 'lecture_page_changed' }, 'closed', { reason: 'lecture_page_changed' });
    },
    protects: (user, generation) => state(user, generation).some(c => c.status === "awaiting_check"),
    active: (user, scope, generation) => activeStatuses.includes(current(user, scope, generation)?.status),
    blocksAutomatic(user,scope,generation,{evidence,profile}={}){
      const c=releasePostponedCycle(user,current(user,scope,generation),evidence);if(!c)return false;
      if(activeStatuses.includes(c.status))return true;
      const gate=cycleGate(c,evidence,evidence?.signalKind);
      return Boolean(gate && !['stage_progression_unlocked','core_stage_recovery'].includes(gate));
    },
    cancelForConfiguration(user, generation) {cancel(user,generation,"configuration_changed");}
  };
}
module.exports = { createStore, activeStatuses, inquiryEvidence, inquiryAllowed, applyAssistanceTool };
