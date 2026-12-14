const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");
const zlib = require("zlib");
// Load .env (if present) using shared parser aligned with ops/start-team-test.js.
const protocolDeps = require("./lib/protocol-dependencies");
protocolDeps.loadEnvIntoProcess(process.cwd());

const rehearsal=require('./lib/rehearsal-mode');
const teamTest=require('./lib/team-test');
const teamInvitations=require('./lib/team-participant-invitations');
const registrationLinkPolicy=require('./lib/registration-link-policy');
const registrationLinksEnabled=process.env.STUDY_REGISTRATION_LINKS_ENABLED!=='false';
const errorMonitoring = require("./lib/error-monitoring").init();
const db = require("./db");
const agentRuntime = require("./lib/proactive-agent-runtime").createRuntime({db,
  canPrepare:(user,scope,generation)=>db.currentLearningGeneration(user)===generation
    && proactiveStudyConfig.mode==="active"
    && proactiveExperimentRuntime()?.status!=="paused"
    && researchControlStore.read(user)?.profile.proactivity!=="reactive"
    && proactiveStudentPreference(user,scope)!=="off"
    && proactiveParticipationForUser(user,{createImplicit:false})?.status!=="withdrawn"});
const { extractBehaviorFeatures } = require("./lib/proactive-policy/behavior-features");
const courseAssessment = require("./lib/course-assessment");
const mathInstruments=require('./lib/assessments/functions-limits-registry');
const firstSession=require('./lib/first-session-budget');
const learningAssistant = require("./lib/learning-assistant");
const assistantPrompt = require("./lib/assistant-prompt-r17");
const learnerMemory = require("./lib/learner-memory");
const researchFeedback = require("./lib/research-feedback");
const proactivePolicy = require("./lib/proactive-policy");
const proactiveEvidenceAudit = require("./lib/proactive-policy/evidence-audit");
const representationChoice = require("./lib/proactive-policy/representation-choice");
const proactivity = require("./lib/proactive-policy/proactivity");
const outcomeRegistry = process.env.PROACTIVE_EXPERIMENT_CHAPTER_ID === "V14-C3"
  ? require("./lib/proactive-outcomes/v14-c3")
  : require("./lib/proactive-outcomes/functions-limits-r65");
const proactiveOutcomes = outcomeRegistry.forVersion(
  process.env.PROACTIVE_OUTCOME_INSTRUMENT_VERSION || outcomeRegistry.version
);
if (!proactiveOutcomes) throw new Error("未知研究测量版本，请检查 PROACTIVE_OUTCOME_INSTRUMENT_VERSION。");
const llm = require("./lib/llm");
const kg = require("./lib/kg");
const coach = require("./lib/agentic-coach");
const orchestrator = require("./lib/agent-orchestrator");
const grading = require("./lib/agents/grading");
const gradingRegrade = require("./lib/grading-regrade");
const researchAnalysis = require("./lib/research-analysis-export");
const quizReconciliation = require("./lib/quiz-reconciliation");
const feedback = require("./lib/feedback");
const systemAnnouncementApi = require("./lib/system-announcement-api");
const root = process.cwd();
const proSupplementAssets=require('./lib/courseware/pro-supplement-integrity-r11').verify(root);
const researchSitesHttp = require("./lib/research-sites/http").createHttp({ db, root, readJsonBody, sendJson, authenticate, checkAdmin,
  providerInfo: assistantProviderInfo, complete: llm.completeChat, consumeQuota: consumeAssistantQuota, releaseQuota: releaseAssistantQuota,
  canUseStandalone:user=>learnerEnrollment(user)?.status!=='active'&&!threeArmStudy.get(user) });
const proactiveStudyConfig = proactivePolicy.configFromEnv();
const researchControls = require("./lib/research-controls");
const engineeringControlStore = researchControls.createStore({root,config:proactiveStudyConfig});
const learnerPreferences = require('./lib/learner-preferences').createStore({db});
const studyStages = require('./app/shared/study-stages');
let threeArmRuntimeManifest;
const {createStore:createThreeArmStudy,followupSchedule}=require('./lib/three-arm-study');
const threeArmStudy = createThreeArmStudy({db,preferences:learnerPreferences,runtimeManifest:()=>{
  if(!threeArmRuntimeManifest){
    const files=protocolDeps.collectThreeArmManifestFiles(root,{mathFigurePaths:mathInstruments.figurePaths,proSupplementAssets});
    threeArmRuntimeManifest={exposureSchema:'qualified-offer-and-direct-v1',learningRoutePolicy:'common-original-scenes-r44',accelerationPolicy:'pretest-aggregate-5-of-6-optional-lecture-common-core',appVersion:process.env.APP_VERSION||'development',proactiveFingerprint:proactiveProtocolFingerprint,proactiveDefinition:proactiveProtocolDefinition,files:Object.fromEntries(files.map(f=>[f,protocolSourceDigest(f)]))};
  }
  return threeArmRuntimeManifest;
}});
const learnerDesign = require('./lib/pilot-study').LEARNER_DESIGN;
const studyMathRatings=require('./lib/study-math-rating').createStore({db,study:threeArmStudy});
const studyScenarioRatings=require('./lib/study-scenario-rating').createStore({db,study:threeArmStudy});
const regulationTransfer=require('./lib/regulation-transfer-session').createStore({db,study:threeArmStudy,eligibility:regulationEligibility});
const threeArmRaters=require('./lib/three-arm-rater-access').createStore({db,study:threeArmStudy,mathRatings:studyMathRatings,regulation:regulationTransfer,teamDatabase:Boolean(teamTest.channel)});
function regulationEligibility(user){
  if(rehearsal.is(threeArmStudy.get(user)))return {eligible:true,unlockAt:new Date(0).toISOString(),reason:'本地审核：调节任务已开放。'};
  const outcome=proactiveOutcomeState(user,proactiveStudyConfig.chapterId),unlockAt=outcome.retentionWindow?.unlockAt;
  const nextOutcome=['retention','transfer'].map(id=>outcome.stages.find(stage=>stage.id===id)).find(stage=>stage?.status!=='submitted');
  const complete=outcome.stages.filter(stage=>['retention','transfer'].includes(stage.id)&&stage.status==='submitted').length===2;
  const unlockedAt=Date.parse(unlockAt),now=Date.now();
  const waiting=Number.isFinite(unlockedAt)&&now<unlockedAt;
  const reason=waiting?`后测提交满 ${outcome.retentionDelayHours} 小时后开放回访。`:'完成延迟概念检测和近迁移后，即可进入调节任务。';
  return {eligible:Number.isFinite(unlockedAt)&&!waiting&&complete,unlockAt,reason,delayHours:outcome.retentionDelayHours,
    nextOutcome:nextOutcome?{id:nextOutcome.id,status:nextOutcome.status}:null};
}
function recordFirstSessionLimit(user){
  const run=threeArmStudy.get(user),budget=firstSession.project(run);
  if(!budget?.enforce||!budget.expired||threeArmStudy.readRecord(user,'time_limit_cleanup'))return budget;
  threeArmStudy.record(user,'time_limit_end','once',{reason:'first_session_time_limit',deadlineAt:budget.deadlineAt,observedAt:nowIso(),completed:false,missingNotScoredAsZero:true});
  const generation=db.currentLearningGeneration(user);
  supportCycles.cancel(user,generation,'first_session_time_limit');
  db.closeOpenProactiveInterventionsForUser({userId:user,experimentId:proactiveStudyConfig.experimentId,resolution:'first_session_time_limit',resolvedAt:nowIso(),followupOutcome:{outcome:'first_session_time_limit'}});
  for(const row of db.listProactivePolicyStates(user,proactiveStudyConfig.experimentId)){
    const life=proactivePolicy.lifecycle.normalize(parseStoredJson(row.lifecycle_json||'{}',{}));
    if(!['accepted_pending_response','awaiting_independent_attempt'].includes(life.phase))continue;
    db.upsertProactivePolicyState(proactivePolicyStateRecord(row,{userId:user,scopeKey:row.scope_key,updatedAt:nowIso(),lastReasonCode:'first_session_time_limit',lifecycle:{...life,phase:'closed',lastOutcome:'time_limit',lastOutcomeAt:nowIso()}}));
  }
  threeArmStudy.record(user,'time_limit_cleanup','once',{reason:'first_session_time_limit',deadlineAt:budget.deadlineAt,completedAt:nowIso(),completed:true});
  db.saveNow();return budget;
}
function assertFirstSessionOpen(user){recordFirstSessionLimit(user);firstSession.assertOpen(threeArmStudy.get(user));}
function rejectFirstSessionClosed(res,user){try{assertFirstSessionOpen(user);return false;}catch(error){sendJson(res,error.status||409,{ok:false,code:error.code,message:error.message});return true;}}
function learnerEnrollment(user){const e=pilotStudy.latest(user);return e?.studyDesign===learnerDesign?e:null;}
function firstLessonBlocks(run, unitId, results) {
  return studyStages.followsFirstLesson(unitId) && threeArmStudy.firstLessonCalibrationRequired(run, results);
}
function rejectPendingFirstLesson(res, run, unitId, results) {
  if (!firstLessonBlocks(run, unitId, results)) return false;
  sendJson(res, 409, {
    ok: false, code: 'study_first_lesson_calibration_required',
    unitId: studyStages.firstLessonCheck,
    message: '请先回到第 1 课检测结果，确认知点的帮助方式。若仍看到“下一节”，请刷新页面。'
  });
  return true;
}
function restoreStudyPosition(run, snapshot) {
  // Older pages could save a position beyond the unanswered first-lesson card.
  if (!firstLessonBlocks(run, snapshot.currentUnitId)) return snapshot;
  return {...snapshot, currentUnitId: studyStages.firstLessonCheck, returnToQuiz: null, learningSurface: ''};
}
function configurationSnapshot(user, run) {
  const raw = db.getLearningSnapshotState(user, nowIso()).snapshot?.data;
  return restoreStudyPosition(run, parseSnapshotDataValue(raw));
}
const assignedPretestIds = new Map();
function pretestIdsForRun(run) {
  const version = mathInstruments.versionForRun(run);
  const form = (run.assessmentOrder || 'XY')[0];
  const key = version + '/' + form;
  if (!assignedPretestIds.has(key)) {
    const items = mathInstruments.forVersion(version).questions('pre', form);
    assignedPretestIds.set(key, items.map(item => item.id));
  }
  return assignedPretestIds.get(key);
}
function ordinaryPreparation(user){
  const chapterId=proactiveStudyConfig.chapterId;
  const run=threeArmStudy.get(user);
  if(rehearsal.is(run))return {required:true,chapterId,stage:'ready',configured:true,rehearsal:true};
  const questions=run&&chapterId==='V14-C1'?null:mathIndexesForUser(user).route.chapters.find(c=>c.id===chapterId)?.flow?.preQuiz?.questions||[];
  if(run){
    const assigned=questions?questions.map(q=>q.id):pretestIdsForRun(run);
    const results=db.getQuizResultsByUser(user);
    const complete=assigned.every(id=>results.some(r=>r.phase==='pre'&&r.question_id===id&&r.chapter_id===chapterId));
    return {required:true,chapterId,stage:!run.baselineAt?'baseline':!complete?'pretest':run.configuredAt?'ready':threeArmStudy.orientation(user).status==='pending'?'orientation':'configuration',configured:Boolean(run.configuredAt),version:'three-arm-common-preparation-r26'};
  }
  return require('./lib/learner-journey').preparation({required:process.env.LEARNER_ONBOARDING_REQUIRED==='true'&&researchControlStore.enabled,enrollment:learnerEnrollment(user),chapterId,questionIds:questions.map(q=>q.id),results:db.getQuizResultsByUser(user),record:learnerPreferences.read(user),generation:db.currentLearningGeneration(user),entry:learnerPreferences.readEntry(user),entryRequired:true});
}
function pilotAdmission(user,version){
  const questions=mathIndexesForUser(user).route.chapters.find(c=>c.id===proactiveStudyConfig.chapterId)?.flow?.preQuiz?.questions||[];
  return require('./lib/learner-journey').admission(db.getQuizResultsByUser(user).filter(q=>q.chapter_id===proactiveStudyConfig.chapterId),questions.map(q=>q.id),version.allowPretestReuse===true,version.useMode==='internal_rehearsal');
}
function learnerStudyBlocked(user){const e=learnerEnrollment(user);return Boolean(e&&(e.status!=='active'||e.generation!==db.currentLearningGeneration(user)||e.stage!=='ready'||e.arm==='control'));}
function rejectUnpreparedLearner(res,user,assessment,{manualConceptAfterPretest=false}={}){
  if(rejectFirstSessionClosed(res,user))return true;
  const e=learnerEnrollment(user),p=ordinaryPreparation(user),chapter=proactiveStudyConfig.chapterId;
  const pretest=assessment?.phase==='pre'&&assessment?.chapterId===chapter&&assessment?.unitId===chapter+'-pre';
  const ordinaryBlocked=p.required&&p.stage!=='ready'&&(!pretest||['entry','baseline'].includes(p.stage))&&(!assessment?.chapterId||assessment.chapterId===chapter);
  const manualConceptAllowed=manualConceptAfterPretest===true&&p.required&&p.stage==='configuration';
  const allowedPretest=pretest&&(e?.stage==='pretest'||(assessment?.existingPretestGrade===true&&e?.stage==='configuration'));
  if(ordinaryBlocked&&!manualConceptAllowed||(e?.status==='active'&&((e.stage!=='ready'&&!allowedPretest)||e.generation!==db.currentLearningGeneration(user)))){
    sendJson(res,409,{ok:false,code:'learner_preparation_required',stage:p.stage||e?.stage,message:p.stage==='entry'?'请先输入加入码并确认参加，或选择普通学习，再完成知识前测。':ordinaryBlocked?'请先完成知识前测，点击“开始学习”，按引导确认学习方式后继续。':'请按引导完成学习前问卷、知识前测和本组准备，再开始学习。'});return true;
  }return false;
}
const researchControlStore = {
  enabled:engineeringControlStore.enabled,
  canEdit:user=>engineeringControlStore.canEdit(user),
  // Study learning access is independent of the engineering control panel.
  canUseSupport(user){const run=threeArmStudy.get(user);return run?run.status==='active':this.canEdit(user);},
  read(user){const e=learnerEnrollment(user);if(e){const r=e.configuration||{revision:0,profile:{...researchControls.defaults},kind:'learner_pilot'};
    const profile=learnerStudyBlocked(user)?{...researchControls.defaults,proactivity:'reactive',supportInquiryEnabled:false}:r.profile;
    return {...r,profile,hash:crypto.createHash('sha256').update(JSON.stringify(profile)).digest('hex'),studyArm:e.arm,studyVersion:e.versionId};}
    const r=learnerPreferences.read(user)||engineeringControlStore.read(user),p=ordinaryPreparation(user);
    return p.required&&p.stage!=='ready'?{...r,profile:{...researchControls.defaults,proactivity:'reactive',supportInquiryEnabled:false},kind:'preparation_required'}:r;},
  describe(user){const r=this.read(user),engineering=engineeringControlStore.describe(user);return {...engineering,...(r||{}),
    // Displaying the student's saved support is independent of engineering edit access.
    enabled:this.canUseSupport(user)&&Boolean(r||engineering.enabled),engineeringEditable:this.canEdit(user),
    kind:r?.kind||'engineering-only',learnerStudy:learnerEnrollment(user)?{arm:learnerEnrollment(user).arm,stage:learnerEnrollment(user).stage}:null};},
  save:(...args)=>engineeringControlStore.save(...args)
};
const supportGoals = require("./lib/support-goals");
const supportCycles = require("./lib/support-cycle").createStore({db,experimentId:proactiveStudyConfig.experimentId,presentCheck:presentVerificationCheck});
const lectureSupport = require('./lib/courseware/lecture-support');
const pilotStudy = require("./lib/pilot-study").createStore({db,implementation:Object.fromEntries(
  ["server.js","lib/pilot-study.js","lib/support-cycle.js","lib/support-goals.js","lib/research-controls.js",
    "lib/proactive-policy/index.js","lib/proactive-policy/timing-gate.js","lib/proactive-policy/evidence-package.js",
    "app/main/pilot-study.js","app/main/learner-setup.js","app/main/quiz.js","app/main/learning-workspace.js","app/shared/learner-preferences.js","lib/learner-preferences.js","lib/learner-journey.js","lib/pilot-replay.js","admin/pilot.js","data/multi-scene-learning-route.json"]
    .map(file=>[file,crypto.createHash("sha256").update(fs.readFileSync(path.join(root,file))).digest("hex")]))});
const pilotReplay=require('./lib/pilot-replay').createReplay({db,pilot:pilotStudy});
function cancelLearnerSupport(user,generation){
  supportCycles.cancelForConfiguration(user,generation);
  db.closeOpenProactiveInterventionsForUser({userId:user,experimentId:proactiveStudyConfig.experimentId,resolution:'configuration_changed',resolvedAt:nowIso(),followupOutcome:{outcome:'configuration_changed'}});
  for(const t of agentRuntime.state(user,generation).tasks.filter(t=>['queued','ready'].includes(t.status)))agentRuntime.settle(t.id,user,'cancelled','configuration_changed');
  db.saveNow();
}
function pilotRuntime(user) {
  const control=researchControlStore.describe(user);
  return {experimentId:proactiveStudyConfig.experimentId,mode:proactiveStudyConfig.mode,controlRevision:control.revision,
    profile:control.profile,profileHash:control.hash,protocolFingerprint:proactiveProtocolFingerprint,
    supportContentVersion:supportGoals.VERSION,provider:assistantProviderInfo().id,
    model:assistantProviderInfo().model,
    rules:{maximumInquiriesPerKnowledgePoint:2,clientRecheckSeconds:10},notCalibrated:true};
}
function hasPendingProactiveCheck(row) {
  const life=proactivePolicy.lifecycle.normalize(parseStoredJson(row?.lifecycle_json||"{}",{}));
  // A wrong answer can leave the support episode awaiting a new offer. It is
  // not an unanswered check: only a separately issued, unsubmitted item locks help.
  return life.phase==="awaiting_independent_attempt"
    && (life.activeVerificationCheckId ? life.activeVerificationCheckId!==life.lastVerificationCheckId
      : !life.lastVerificationCheckId || !life.lastOutcome);
}
const proactiveCheckSubmissions=new Map();
function pilotProtection(user,generation) {
  return Boolean(regulationTransfer.protects(user)||threeArmStudy.protects(user)||researchSitesHttp.store.protects(user)||activeProactiveOutcomeSession(user)||mainLearningStudy.manages(user)||studyWorkbench.protects(user)
    ||supportCycles.protects(user,generation)||db.listProactivePolicyStates(user,proactiveStudyConfig.experimentId)
      .some(hasPendingProactiveCheck));
}
function pilotFacts(user,scope,unitId,generation) {
  const events=db.recentInteractionEventsForUnit(user,unitId,40).filter(r=>Number(r.learning_generation||1)===generation)
    .map(r=>{const p=r.payload||parseStoredJson(r.payload_json||"{}",{}),details=p.data||p;return {at:r.created_at,type:p.eventType||r.type,
      parameter:details.parameter||details.parameterName||null,value:details.value??null,correct:details.correct??details.result?.correct??null,
      response:boundedLearningText(details.response||details.answer||"",600)};});
  return {scope,courseFacts:supportGoals.CURRICULUM[scope],events,
    evidenceLimit:"只显示作答和操作事实；未记录的困难和心理状态均为未知，不据此猜测动机。"};
}
function learnerModelAudit(audit){
  if(!audit)return audit;
  const {promptSnapshot,replacedModelText,unvalidatedModelText,originalNextStep,...visible}=audit;
  return visible;
}
function publicSupportCycles(user,generation,{deliver=true}={}){
  const rows=deliver?supportCycles.forDelivery(user,generation):supportCycles.state(user,generation),protectedCheck=rows.some(c=>c.status==="awaiting_check");
  return rows.map(({pendingContent,...c})=>({...c,checkResult:require('./lib/assessments/functions-limits-checks-r52').reviewGrade(c.checkResult),
    content:protectedCheck?null:c.content&&{...c.content,audit:learnerModelAudit(c.content.audit)},
    ...(!protectedCheck&&['offered','engaged'].includes(c.status)&&c.rounds>1?supportCycles.earlierTurns(user,c):{}),
    assistanceActions:!protectedCheck&&c.need?.need!=='enrichment'&&['offered','engaged'].includes(c.status)?require('./lib/agent-assistance-actions').list(c.scope,c.stageId):[],
    toolActions:protectedCheck?[]:c.toolActions||[]}));
}
function publicDeferredReviews(user, generation) {
  if(activeProactiveOutcomeSession(user)||regulationTransfer.protects(user)||threeArmStudy.protects(user)
    ||mainLearningStudy.manages(user)||studyWorkbench.protects(user)||supportCycles.protects(user,generation)
    ||db.listProactivePolicyStates(user,proactiveStudyConfig.experimentId).some(hasPendingProactiveCheck))return [];
  const units = assistantIndexForUser(user).units;
  const pageForReview = (unitId, sceneType, page) =>
    sceneType === 'slide' ? lectureSupport.lecturePage(unitId, page)?.page : undefined;
  const cycles = supportCycles.deferredReviews(user, generation)
    .filter(c => c.experimentId === proactiveStudyConfig.experimentId)
    .map(c => ({
      id: c.id, source: "support_cycle", unitId: c.scope, sceneType: c.sceneType,
      lecturePage: pageForReview(c.scope, c.sceneType, c.lecturePage ?? c.inquiry?.observed?.slidePage),
      prompt: c.inquiry?.text || "", savedAt: c.responseAt
    }));
  const offers = db.deferredProactiveReviews(user, proactiveStudyConfig.experimentId, generation).map(row => {
    const offer = parseStoredJson(row.presentation || "{}", {});
    return {
      id: row.decision_id, source: "offer", unitId: row.unit_id, sceneType: row.scene_type,
      lecturePage: pageForReview(row.unit_id, row.scene_type, offer.lecturePage),
      questionId: offer.questionId || offer.questionContext?.questionId || "",
      prompt: offer.invitation || offer.title || "", savedAt: row.resolved_at
    };
  });
  return [...cycles, ...offers]
    .filter(item => units.has(item.unitId))
    .map(item => ({...item, title: units.get(item.unitId).unitLabel}))
    .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}

function snapshotHelpScene(snapshot){
  if(snapshot.learningSurface==='slide')return 'slide';
  const selected=snapshot.selectedKnowledgeScenes?.[snapshot.currentUnitId]||'slide';
  if(selected!=='core')return selected;
  return require('./app/shared/core-learning-task').originalScenes[snapshot.currentUnitId]?.sceneType||selected;
}
function leaveHelpContext(user,generation,scope,sceneType='',retainedQuizId=''){
  supportCycles.leaveContext(user,generation,scope,sceneType||'slide');
  for(const row of db.listProactivePolicyStates(user,proactiveStudyConfig.experimentId)){
    if(!(Date.parse(row.cooldown_until)>Date.now()))continue;
    const life=parseStoredJson(row.lifecycle_json||'{}',{}),prior=life.lastTimedResponse;
    if(prior?.resolution==='snoozed' && row.scope_key!==scope){
      const released=nowIso();
      db.upsertProactivePolicyState(proactivePolicyStateRecord(row,{userId:user,scopeKey:row.scope_key,updatedAt:released,cooldownUntil:'',
        lifecycle:{...life,lastTimedResponse:{...prior,until:released}}}));
    }
  }
  const s=db.getDbSync().prepare("SELECT d.id FROM proactive_decisions d JOIN proactive_interventions i ON i.decision_id=d.id WHERE d.user_id=? AND d.learning_generation=? AND i.status IN ('offered','shown') AND d.unit_id NOT IN (?,?)");
  const ids=[];try{s.bind([user,generation,scope,retainedQuizId]);while(s.step())ids.push(s.getAsObject().id);}finally{s.free();}
  for(const id of ids)db.resolveProactiveIntervention({userId:user,decisionId:id,resolution:'ignored',resolvedAt:nowIso(),followupOutcome:{outcome:'context_changed'}});
}
const proactiveGlobalPreferenceControlEnabled = ["1", "true", "yes", "on"].includes(
  String(process.env.PROACTIVE_GLOBAL_PREFERENCE_CONTROL || "").trim().toLowerCase()
);
const configuredRetentionDelayHours = Number(
  process.env.PROACTIVE_RETENTION_DELAY_HOURS
);
const proactiveRetentionDelayHours = Number.isFinite(
  configuredRetentionDelayHours
)
  ? Math.max(proactiveOutcomes.version === outcomeRegistry.version || proactiveOutcomes.version.startsWith("functions-limits-retention-") ? 72 : 0,
      Math.min(24 * 365, configuredRetentionDelayHours))
  : 24 * 3;
const configuredRetentionCloseHours = Number(
  process.env.PROACTIVE_RETENTION_CLOSE_HOURS
);
// Zero or an omitted deadline keeps retention available after its unlock time.
const proactiveRetentionCloseHours = Number.isFinite(configuredRetentionCloseHours)
  && configuredRetentionCloseHours > 0 ? Math.max(
    proactiveRetentionDelayHours,
    Math.min(24 * 365, configuredRetentionCloseHours)
  ) : null;
const proactiveRetentionReminderHours = Array.from(new Set(
  String(process.env.PROACTIVE_RETENTION_REMINDER_HOURS || "72,96")
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => (
      Number.isFinite(value)
      && value >= proactiveRetentionDelayHours
      && (proactiveRetentionCloseHours === null || value < proactiveRetentionCloseHours)
    ))
    .map((value) => Math.round(value * 1000) / 1000)
)).sort((left, right) => left - right);
let proactiveProtocolDefinition = null;
let proactiveProtocolFingerprint = "";
let proactiveProtocolSnapshot = null;
let coursewareLearningEvidenceScript = "";
let coursewareBridgeScript = "";
try {
  coursewareLearningEvidenceScript = fs.readFileSync(
    path.join(root, "app", "main", "courseware-learning-evidence.js"),
    "utf8"
  );
} catch (error) {
  console.warn("Courseware learning evidence load skipped:", error.message);
}
try {
  coursewareBridgeScript = fs.readFileSync(
    path.join(root, "app", "main", "courseware-bridge.js"),
    "utf8"
  );
  coursewareBridgeScript += "\n" + fs.readFileSync(path.join(root, "app/main/courseware-micro-activity.js"), "utf8");
  coursewareBridgeScript += "\n" + fs.readFileSync(path.join(root, "app/main/courseware-inline-support.js"), "utf8");
  coursewareBridgeScript += "\n" + fs.readFileSync(path.join(root, "app/main/courseware-task-support.js"), "utf8");
} catch (error) {
  console.warn("Courseware context bridge load skipped:", error.message);
}
const learningRoutePath = path.join(root, "data", "multi-scene-learning-route.json");
const learningRouteApiPaths = new Set([
  "/api/course/multi-scene-learning-route",
  // Cached clients from the previous release may still request this alias.
  "/api/course/openmaic-v14-route"
]);
const flowTestRouteApiPath = "/api/course/flow-test-route";
let learningRoute = null;
let publicLearningRouteJson = "";
let flowTestRouteJson = "";
let assessmentIndex = new Map();
let courseAssessmentFingerprint = "";
let assistantContextIndex = { routeVersion: "", units: new Map(), questions: new Map() };
let archivedLearningRoute=null;
const mathRouteIndexes=new Map();
const optionOrder=require('./lib/assessment-option-order');
const studyChecksR37=require('./lib/proactive-policy/adapters/functions-limits-r37');
const studyChecksR50=require('./lib/proactive-policy/adapters/functions-limits-r50');
const studyChecksR52=require('./lib/proactive-policy/adapters/functions-limits-r52');
function verificationAdapter(chapter,user){
  const run=chapter==='V14-C1'&&user ? threeArmStudy.get(user) : null;
  const regulationRelease=Number(run?.regulationVersion?.match(/^regulation-transfer-r(\d+)-/)?.[1]);
  if(regulationRelease>=52)return {...studyChecksR52,
    nextVerificationCheck(scope,level,last,seen,questionId,context={}){
      if(questionId||!require('./app/shared/core-learning-task').validStage(scope,context.stageId))
        return studyChecksR52.nextVerificationCheck(scope,level,last,seen,questionId);
      const generation=db.currentLearningGeneration(user);
      const cycles=supportCycles.state(user,generation).filter(c=>c.scope===scope&&c.checkResult);
      const outcomes=agentRuntime.state(user,generation).memory.filter(r=>r.scope===scope&&r.payload.outcome?.checkId);
      const results=[...cycles.map(c=>c.checkResult),...outcomes.map(r=>r.payload.outcome)]
        .sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
      const core=require('./app/shared/core-learning-task');
      const attempt=db.coreLearningTaskSubmissionRows(user,scope).map(e=>core.verifyOriginalEvent(scope,e.data,e.eventType))
        .findLast(a=>a?.completionStage===context.stageId);
      const observed=attempt&&classroomTasks.observedOriginal(scope,attempt.observed,attempt.sceneVersion);
      return studyChecksR52.nextVerificationCheck(scope,level,last,seen,'',{...context,results,correct:attempt?.correct,
        misconception:attempt?.correct===false?observed?.misconception:null});
    }
  };
  if(regulationRelease>=50)return studyChecksR50;
  const adapter=proactivePolicy.adapterForChapter(chapter);
  if(run&&(optionOrder.enabled(run)||[studyChecksR50.version,studyChecksR52.version].includes(adapter?.version)))return studyChecksR37;
  return adapter;
}
const assessmentFigureDigests=mathInstruments.verifyFigureAssets(root);
function presentVerificationCheck(user,check,point,attempt,adapter){
  if(!check?.options?.length)return check;
  const correctValue=check.options.find(option=>adapter.gradeVerificationCheck({knowledgePointId:point,supportLevel:check.supportLevel,checkId:check.id,response:option.value})?.correct)?.value;
  const options=optionOrder.verification(check.options,{learner:threeArmStudy.get(user)?.id||user,itemId:check.id,point,level:check.supportLevel,attempt,correctValue});
  return {...check,options,presentedOptionOrder:options.map(option=>option.value)};
}
function mathVersionFor(user){
  const run=user?threeArmStudy.get(user):null;
  if(run){const version=mathInstruments.versionForRun(run);if(!version)throw Object.assign(new Error('本轮数学测量版本不可用，原记录保留。'),{status:409});return version;}
  const ids=user?db.getQuizResultsByUser(user).filter(r=>r.chapter_id==='V14-C1').map(r=>r.question_id||''):[];
  const recordedVersion=mathInstruments.versionForQuestionIds(ids);
  if(recordedVersion)return recordedVersion;
  // Ordinary learning and its pre-existing snapshots retain the archived bank.
  // The r11 rollout is explicit in a newly created study run.
  return mathInstruments.legacyVersion;
}
function mathIndexesForVersion(version){
  if(!mathRouteIndexes.has(version)){
    const route=mathInstruments.routeFor(archivedLearningRoute,version);
    mathRouteIndexes.set(version,{route,assessmentIndex:courseAssessment.buildAssessmentIndex(route),assistantContextIndex:learningAssistant.buildCourseContextIndex(route),fingerprint:courseAssessment.assessmentFingerprint(route)});
  }return mathRouteIndexes.get(version);
}
function mathIndexesForUser(user){return db.memoizeRequestRead(`math-index:${user||''}`,()=>mathIndexesForVersion(mathVersionFor(user)));}
function assistantIndexForUser(user){return mathIndexesForUser(user).assistantContextIndex;}
try {
  archivedLearningRoute = JSON.parse(fs.readFileSync(learningRoutePath, "utf8"));
  learningRoute = mathInstruments.routeFor(archivedLearningRoute,mathInstruments.version);
  courseAssessmentFingerprint = courseAssessment.assessmentFingerprint(learningRoute);
  const publicLearningRoute = proactivePolicy.projectRoute(
    learningRoute,
    proactiveStudyConfig
  );
  publicLearningRouteJson = JSON.stringify({
    ...courseAssessment.buildPublicLearningRoute(publicLearningRoute),
    courseAssessmentFingerprint
  });
  flowTestRouteJson = JSON.stringify(learningRoute);
  assessmentIndex = courseAssessment.buildAssessmentIndex(learningRoute);
  for(const [id,entry] of courseAssessment.buildAssessmentIndex(archivedLearningRoute))if(!assessmentIndex.has(id))assessmentIndex.set(id,entry);
  for(const version of mathInstruments.versions){
    for(const [id,entry] of mathIndexesForVersion(version).assessmentIndex)if(!assessmentIndex.has(id))assessmentIndex.set(id,entry);
  }
  assistantContextIndex = learningAssistant.buildCourseContextIndex(learningRoute);
} catch (error) {
  console.warn("Multi-scene learning route load skipped:", error.message);
}
const protocolSourceDigest = require("./lib/protocol-source-digest").createProtocolSourceDigest(root);

const commonLearningResources = (learningRoute?.chapters.find(chapter => chapter.id === "V14-C1")?.modules || [])
    .flatMap(module => module.knowledgePoints || []).map(point => {
      const resource = point.resourceCandidates.find(item => item.widgetType === "simulation") || point.resourceCandidates[0];
      const relative = resource?.root && resource?.file ? `resources/${resource.root}/${resource.file}` : resource?.path || resource?.src || "";
      return { knowledgePointId: point.id, url: relative ? `/${relative.replace(/^\/+/, "")}?cqContextBridge=1` : "", digest: relative ? protocolSourceDigest(relative) : "missing", bridgeDigest: ["app/main/courseware-bridge.js","app/main/courseware-task-support.js","app/main/courseware-inline-support.js"].map((p) => protocolSourceDigest(p)).join(":"), courseDigest: protocolSourceDigest("data/multi-scene-learning-route.json") };
    });
const studyWorkbench = require("./lib/study-workbench").createWorkbench({
  db, env: process.env,
  implementationDigest: ["lib/study-workbench.js", "lib/study-allocation.js", "study-workbench.html", "app/main/study-workbench.js", "app/main/study-workbench.css", "app/main/courseware-inline-support.js", "server.js", "db.js"].map((p) => protocolSourceDigest(p)).join(":"),
  resources: commonLearningResources
});
const mainLearningStudy = require("./lib/study-workbench").createWorkbench({
  db, env:process.env,mainEntry:true,resources:commonLearningResources,
  humanProtocol:process.env.MAIN_LEARNING_PROTOCOL_FILE?JSON.parse(fs.readFileSync(path.resolve(process.env.MAIN_LEARNING_PROTOCOL_FILE),"utf8")):null,
  implementationDigest:["lib/study-workbench.js","lib/study-allocation.js","app/main/common-learning.js","app/main/openmaic-classroom.css","app/main/learning-workspace.js","server.js","db.js"].map((p) => protocolSourceDigest(p)).join(":")
});

const proactiveStoppingRules = Object.freeze({
  advisoryOnly: true,
  protectedAssessmentDisplays: 0,
  nonDisplayArmDisplays: 0,
  postWithdrawalDisplays: 0,
  optOutDisplays: 0,
  incompleteEvidenceChains: 0,
  repeatDisplayWindowMs: 2 * 60 * 1000,
  unresolvedOfferThreshold: 10,
  unresolvedOfferAgeMs: 30 * 60 * 1000,
  balancedAssignmentMaximumGap: 1
});

{
  const {
    mode: _runtimeMode,
    assignmentReady: _assignmentReady,
    activationReady: _activationReady,
    ...frozenPolicy
  } = proactivePolicy.adminConfig(proactiveStudyConfig);
  const modelRuntime = llm.runtimeInfo();
  const gradingRuntime = gradingRuntimeInfo();
  proactiveProtocolDefinition = {
    schemaVersion: 1,
    experimentId: proactiveStudyConfig.experimentId,
    engineeringControlsEnabled: researchControlStore.enabled,
    chapterId: proactiveStudyConfig.chapterId,
    policy: frozenPolicy,
    assignmentSaltDigest: crypto
      .createHash("sha256")
      .update(proactiveStudyConfig.assignmentSalt)
      .digest("hex"),
    decisionTtlMs: proactiveStudyConfig.decisionTtlMs,
    courseRouteVersion: learningRoute?.versionId || "",
    courseRouteDigest: protocolSourceDigest("data/multi-scene-learning-route.json"),
    courseAssessmentFingerprint,
    assessmentVersions:mathInstruments.versions,
    assessmentFigureDigests,
    proSupplementAssets,
    courseAssessmentVersion: learningRoute?.chapters?.find(
      (chapter) => chapter.id === proactiveStudyConfig.chapterId
    )?.assessmentRevision?.version || "",
    outcomeInstrumentVersion: proactiveOutcomes.version,
    verificationInstrumentVersion: proactivePolicy.adapterForChapter(proactiveStudyConfig.chapterId)?.verificationVersion || "",
    outcomeFigureDigests: Object.fromEntries(proactiveOutcomes.stageIds.flatMap((stageId) => (
      proactiveOutcomes.publicStage(stageId).items.flatMap((item) => (
        item.figure?.src ? [[item.figure.src, protocolSourceDigest(item.figure.src)]] : []
      ))
    ))),
    retentionDelayHours: proactiveRetentionDelayHours,
    retentionCloseHours: proactiveRetentionCloseHours,
    retentionReminderHours: proactiveRetentionReminderHours,
    stoppingRules: proactiveStoppingRules,
    measurementProtection: {
      agentAssistanceAllowed: false,
      stages: ["pre", "post", ...proactiveOutcomes.stageIds],
      immediateFeedback: false
    },
    studentAutonomy: {
      globalPreferenceControl: proactiveGlobalPreferenceControlEnabled,
      scopeMuteAndRestore: true,
      snooze: true,
      alternativeHelp: true,
      studyWithdrawal: true
    },
    modelRuntime: {
      provider: modelRuntime.provider || "",
      liveConfigured: modelRuntime.liveConfigured === true,
      model: modelRuntime.model || "",
      wireApi: modelRuntime.wireApi || "",
      enableThinking: modelRuntime.enableThinking ?? null,
      scheduler: {...require('./lib/model-scheduler').shared.limits},
      outageProtection: {...require('./lib/model-circuit-breaker').shared.limits},
      connectionRetry: { maximumRetries:1, retryBeforeConnectionOnly:true, sharesExecutionTimeout:true },
      assistantDailyQuota:Math.max(1,Math.min(10000,Number(process.env.LEARNING_ASSISTANT_DAILY_QUOTA||120)||120)),
      ...(modelRuntime.reasoningEffort ? {reasoningEffort:modelRuntime.reasoningEffort} : {}),
      assistantTemperature:modelRuntime.reasoningEffort ? null : 0.2,
      supportTemperature:modelRuntime.reasoningEffort ? null : 0.2
    },
    modelRoles: {
      assistantRequestedModel: process.env.LEARNING_ASSISTANT_MODEL || modelRuntime.model || "",
      coachRequestedModel: process.env.COACH_NARRATION_MODEL || modelRuntime.model || "",
      assessmentRequestedModel: process.env.ASSESSMENT_MODEL || modelRuntime.model || "",
      assessmentEnabled: String(process.env.ASSESSMENT_LLM_ENABLED || "").trim().toLowerCase() === "true",
      coachNarrationEnabled: String(process.env.COACH_NARRATION_LLM_ENABLED || "").trim().toLowerCase() === "true",
      grading: {
        provider: gradingRuntime.provider,
        scheduler: {...require('./lib/agents/grading').queueLimits},
        requestedModel: gradingRuntime.model,
        wireApi: gradingRuntime.wireApi,
        enableThinking: gradingRuntime.enableThinking ?? null,
        liveConfigured: gradingRuntime.liveConfigured
      }
    },
    sourceDigests: protocolDeps.buildProactiveSourceDigests(protocolSourceDigest)
  };
  proactiveProtocolFingerprint = crypto
    .createHash("sha256")
    .update(JSON.stringify(proactiveProtocolDefinition))
    .digest("hex");
}

function freezeProactiveProtocol() {
  const frozenAt = new Date().toISOString();
  const protocolResult = db.ensureProactiveProtocolSnapshot({
    experiment_id: proactiveStudyConfig.experimentId,
    chapter_id: proactiveStudyConfig.chapterId,
    protocol_fingerprint: proactiveProtocolFingerprint,
    protocol: proactiveProtocolDefinition,
    created_at: frozenAt
  });
  if (!protocolResult.ok) {
    const error = new Error(
      `实验 ${proactiveStudyConfig.experimentId} 的协议指纹与已冻结快照不一致；请恢复原配置，或使用新的 PROACTIVE_EXPERIMENT_ID。`
    );
    error.code = "PROACTIVE_PROTOCOL_FINGERPRINT_MISMATCH";
    throw error;
  }
  proactiveProtocolSnapshot = protocolResult.snapshot;
  db.ensureProactiveExperimentRuntime({
    experimentId: proactiveStudyConfig.experimentId,
    updatedAt: frozenAt
  });
  db.saveNow();
}
const coursewareFeedbackTargetLookup = feedback.buildCoursewareFeedbackTargetLookup(
  learningRoute,
  kg.nodeById
);
const packageInfo = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const port = Number(process.argv[2] || process.env.PORT || 8765);
const host = process.env.HOST || "127.0.0.1";

function isLoopbackHost(value = "") {
  let normalized = String(value || "").trim().toLowerCase();
  if (normalized.startsWith("[") && normalized.includes("]")) {
    normalized = normalized.slice(1, normalized.indexOf("]"));
  }
  if (normalized.startsWith("::ffff:")) normalized = normalized.slice(7);
  if (normalized === "localhost" || normalized === "::1") return true;
  return net.isIPv4(normalized) && normalized.startsWith("127.");
}

function requestHostname(req) {
  const header = String(req.headers.host || "").trim();
  if (!header) return "";
  try {
    return new URL(`http://${header}`).hostname;
  } catch {
    return "";
  }
}

const localAdminAuthBypassEnabled = (
  !["0", "false", "no", "off"].includes(
    String(process.env.LOCAL_ADMIN_AUTH_BYPASS ?? "true").trim().toLowerCase()
  )
  && isLoopbackHost(host)
);
function isSameOriginAdminRequest(req) {
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (site && !['same-origin', 'none'].includes(site)) return false;
  if (req.headers.origin) {
    try { if (new URL(req.headers.origin).host !== req.headers.host) return false; }
    catch { return false; }
  }
  return Boolean(requestHostname(req));
}

function isDirectLocalDevelopmentRequest(req) {
  return ["development", "test"].includes(process.env.NODE_ENV)
    && isLoopbackHost(host) && isLoopbackHost(req.socket.remoteAddress)
    && isLoopbackHost(requestHostname(req))
    && !Object.keys(req.headers).some(name => name === "forwarded" || name.startsWith("x-forwarded-") || name === "x-real-ip");
}

function isLocalDevelopmentRequest(req) {
  return isDirectLocalDevelopmentRequest(req) && isSameOriginAdminRequest(req);
}

function isLocalTeamPortalNavigation(req) {
  if (teamTest.access.origin || teamTest.channel !== 'jump' || req.method !== 'GET' || !isDirectLocalDevelopmentRequest(req)) return false;
  if (req.headers.host !== '127.0.0.1:'+teamTest.ports.jump || req.headers['sec-fetch-mode'] !== 'navigate') return false;
  try {
    return new URL(req.headers.referer).origin === new URL(teamTest.portal(basePath)).origin;
  } catch { return false; }
}

function canUseTestChannel(req) {
  return teamTest.access.origin ? teamTest.access.authorized(req) : isLocalDevelopmentRequest(req);
}
function isLoopbackAdminRequest(req) {
  return localAdminAuthBypassEnabled && isLocalDevelopmentRequest(req);
}

const configuredBasePath = String(process.env.BASE_PATH || "").trim();
const gradingRegradeInFlightIds = new Set();
const normalizedBasePath = configuredBasePath.replace(/^\/+|\/+$/g, "");
const basePath = normalizedBasePath ? `/${normalizedBasePath}` : "";
const researchConfig = {
  appVersion: String(process.env.APP_VERSION || packageInfo.version || "").slice(0, 80),
  experimentId: String(process.env.EXPERIMENT_ID || "").slice(0, 120),
  condition: String(process.env.EXPERIMENT_CONDITION || "").slice(0, 120),
  cohort: String(process.env.EXPERIMENT_COHORT || "").slice(0, 120),
  proactive: proactivePolicy.publicConfig(proactiveStudyConfig)
};
const maxBodyBytes = 1024 * 1024;
const maxBufferedStaticBytes = 512 * 1024;
const maxGzipBytes = 4 * 1024 * 1024;
const gzipCache = new Map();
const maxGzipCacheEntries = 32;
const sessionTtlMs = 30 * 24 * 60 * 60 * 1000;
const authAttemptWindowMs = 5 * 60 * 1000;
const maxFailedAuthAttempts = 5;
const assistantRateLimitMap = new Map();
const assistantInterventionRegistry = new Map();
const assistantRateLimitWindowMs = 60 * 1000;
const assistantRateLimitMax = 20;
const assistantInterventionTtlMs = 15 * 60 * 1000;
const proactiveGlobalScopeKey = "__chapter__";
const proactiveStudentPreferences = new Set(["standard", "reduced", "off"]);
const proactiveNaturalBoundaryEventTypes = new Set([
  "parameter_commit",
  "interactive_submit",
  "courseware_attempt_submitted",
  "courseware_interaction_complete",
  "courseware_formative_check_submitted",
  "courseware_challenge_result",
  "courseware_independent_check_completed",
  "courseware_exploration_observed",
  "courseware_observable_evidence_captured",
  "slide_page_view"
]);
const assistantInterventionRegistryLimit = 5000;
const assistantHistoryMessageLimit = 60;
const assistantConversationTurnLimit = 30;
const assistantDailyQuotaLimit = Math.max(
  1,
  Math.min(10000, Number(process.env.LEARNING_ASSISTANT_DAILY_QUOTA || 120) || 120)
);
const assistantDailyInterventionLimit = Math.max(
  0,
  Math.min(100, Number(process.env.LEARNING_ASSISTANT_DAILY_INTERVENTIONS || 24) || 24)
);
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf"
};
const publicRootFiles = new Set([
  "index.html",
  "pilot-workbench.html",
  "study-workbench.html",
  "research-study.html",
  "research-rater.html",
  "admin.html",
  "three-arm-admin.html",
  "three-arm-rater.html",
  "flow-test.html",
  "styles.css",
  "favicon.ico"
]);
const publicFlowTestFiles = new Set([
  "app/flow-test/flow-test.css",
  "app/flow-test/flow-test.js",
  "data/knowledge-graph.json"
]);
const learningRuntimeHtml = require("./lib/learning-runtime").loadLearningRuntime(root);
const coursewareModules = require("./lib/courseware-module-assets").loadCoursewareModules(root);
const publicOpenMaicRendererFiles = new Set([
  "assets/openmaic-classroom/frame.html",
  "assets/openmaic-classroom/renderer.js",
  "assets/openmaic-classroom/renderer.css",
  "assets/openmaic-classroom/renderer.js.LEGAL.txt",
  "assets/openmaic-classroom/highlighter.js",
  "assets/openmaic-classroom/highlighter.js.LEGAL.txt"
]);
const publicLearningRouteStaticPath = "/data/multi-scene-learning-route.json";
const publicLibFiles = new Set([
  "lib/katex.min.css",
  "lib/katex.min.js",
  "lib/question-math.js",
  "lib/chart.umd.min.js",
  "lib/interaction-policy.js",
  "lib/active-time-policy.js",
  "lib/quiz-question-order.js",
  "lib/course-playback.js",
  "lib/courseware-semantics.js"
]);
const publicOutcomeFigureFiles = new Set([
  outcomeRegistry,
  outcomeRegistry.forVersion("v14-c3-outcomes-v3"),
  outcomeRegistry.forVersion("v14-c3-outcomes-v2")
].filter(Boolean).flatMap((instrument) => instrument.stageIds.flatMap((stageId) => (
  instrument.publicStage(stageId).items.flatMap((item) => item.figure ? [item.figure.src] : [])
))).concat(mathInstruments.figurePaths));
const publicResourceExtensions = new Set([
  ".html",
  ".htm",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".webp",
  ".mp3",
  ".wav",
  ".m4a",
  ".mp4"
]);
const publicAssetExtensions = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".webp",
  ".ico"
]);
const publicFontExtensions = new Set([".woff", ".woff2", ".ttf"]);

function send(res, status, body, type = "text/plain; charset=utf-8", extraHeaders = {}) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  res.end(body);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  const persisted = db.flushResponseSaves();
  if (persisted) {
    // Admission creates several related records; acknowledge their shared durable write.
    persisted.then(() => send(res, status, body, "application/json; charset=utf-8")).catch(error => {
      errorMonitoring.captureException(error);
      console.error("Response persistence failed:", error.message);
      if (!res.headersSent) send(res, 500, JSON.stringify({ok:false,message:"保存失败，请稍后重试。"}), "application/json; charset=utf-8");
      else res.destroy();
    });
    return;
  }
  send(res, status, body, "application/json; charset=utf-8");
}

function acceptsGzip(req) {
  return String(req.headers["accept-encoding"] || "").split(",").some((entry) => {
    const [encoding, ...parameters] = entry.trim().split(";");
    const quality = parameters.map((part) => part.trim()).find((part) => part.startsWith("q="));
    return encoding === "gzip" && (!quality || Number(quality.slice(2)) > 0);
  });
}

function shouldCompress(req, type, size) {
  if (!/\btext\/|javascript|json|svg|xml/.test(type)) return false;
  if (!acceptsGzip(req)) return false;
  return size > 1024 && size <= maxGzipBytes;
}

function sendPublicLearningRoute(req, res) {
  const auth=authenticate(req),order=auth?.study?.assessmentOrder||'XY';
  const selected=mathIndexesForUser(auth?.participant.id);
  const json=JSON.stringify({...courseAssessment.buildPublicLearningRoute(proactivePolicy.projectRoute(selected.route,proactiveStudyConfig),order,auth?.study),courseAssessmentFingerprint:selected.fingerprint});
  const compressed=acceptsGzip(req),body=compressed?zlib.gzipSync(json):json;
  send(res,200,req.method==='HEAD'?'':body,'application/json; charset=utf-8',{'Cache-Control':'private, no-store, max-age=0','Content-Length':String(Buffer.byteLength(body)),Vary:'Authorization, X-Study-Arm, X-Study-Run, Accept-Encoding',...(compressed?{'Content-Encoding':'gzip'}:{})});
}
function assessmentReceipt(row){
  const id=row.questionId||row.question_id||'';
  if(!researchFeedback.isProtectedQuestionId(id))return row;
  const out={...row,status:'submitted',isCorrect:null,is_correct:-1,score:null,feedbackPolicy:'acknowledgement_only'};
  for(const key of ['answer','answerText','analysis','commentPrompt','rubric','referenceAnswer','optionFeedback','ai_score','aiScore','ai_feedback','aiFeedback','aiReasoning','ai_reasoning','aiWeakConcepts'])delete out[key];
  return out;
}

function cacheControlFor(filePath, url) {
  const relative = path.relative(root, filePath).replaceAll(path.sep, "/");
  const ext = path.extname(filePath).toLowerCase();
  if (coursewareModules.files.has(relative)) return "public, max-age=604800, immutable";
  if (
    relative === "index.html"
    || relative === "admin.html"
    || relative === "pilot-workbench.html"
    || relative === "three-arm-admin.html"
    || relative === "three-arm-rater.html"
    || relative === "flow-test.html"
    || relative === "study-workbench.html"
    || relative === "research-study.html"
    || relative === "research-rater.html"
    || relative === "assets/openmaic-classroom/frame.html"
    || publicFlowTestFiles.has(relative)
  ) return "no-store, max-age=0, no-transform";
  if (
    relative.startsWith("resources/open-maic/")
    && (ext === ".html" || ext === ".htm")
    && url?.searchParams.has("cqContextBridge")
  ) return "no-store, max-age=0, no-transform";
  // Versioned assets (cache-busted with ?v= param) can be cached aggressively.
  if (url && url.searchParams.has("v") && (ext === ".js" || ext === ".css")) return "public, max-age=604800, immutable";
  if (ext === ".js" || ext === ".css") return "no-store, max-age=0";
  if (relative.startsWith("resources/") && ext === ".json") return "public, max-age=3600";
  if (relative.startsWith("resources/")) return "public, max-age=86400";
  return "public, max-age=3600";
}

function contentSecurityPolicyFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext !== ".html") return null;
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' data: https://cdn.jsdelivr.net",
    "style-src 'self' 'unsafe-inline' data: https://cdn.jsdelivr.net",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: about:",
    "media-src 'self' data: blob: https:",
    "frame-src 'self' http://localhost:3000 http://127.0.0.1:3000 http://localhost:3001 http://127.0.0.1:3001 http://localhost:8765 http://127.0.0.1:8765",
    "child-src 'self' http://localhost:3000 http://127.0.0.1:3000 http://localhost:3001 http://127.0.0.1:3001 http://localhost:8765 http://127.0.0.1:8765",
    "worker-src 'self' blob:",
    "connect-src 'self'"
  ].join("; ");
}

function staticHeaders(filePath, url, extraHeaders = {}) {
  const headers = {
    "Cache-Control": cacheControlFor(filePath, url),
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders
  };
  const relative = path.relative(root, filePath).replaceAll(path.sep, "/");
  if (relative.startsWith("lib/fonts/") && publicFontExtensions.has(path.extname(filePath).toLowerCase())) {
    headers["Access-Control-Allow-Origin"] = "*";
  }
  if (coursewareModules.files.has(relative)) headers["Access-Control-Allow-Origin"] = "*";
  const csp = contentSecurityPolicyFor(filePath);
  if (csp) headers["Content-Security-Policy"] = csp;
  return headers;
}

function gzipCacheKey(filePath, data) {
  try {
    const stat = fs.statSync(filePath);
    return `${filePath}:${stat.mtimeMs}:${data.length}`;
  } catch {
    return `${filePath}:${data.length}`;
  }
}

function rememberGzip(key, value) {
  if (value.length > maxGzipBytes) return;
  gzipCache.set(key, value);
  if (gzipCache.size <= maxGzipCacheEntries) return;
  const oldest = gzipCache.keys().next().value;
  if (oldest) gzipCache.delete(oldest);
}

function isBlockedStaticResource(filePath) {
  const relative = path.relative(root, filePath).replaceAll(path.sep, "/");
  return /^resources\/open-maic\/.+\/manifest\.json$/.test(relative);
}

function isCoursewareHtml(filePath) {
  if (
    (!coursewareLearningEvidenceScript && !coursewareBridgeScript)
    || path.extname(filePath).toLowerCase() !== ".html"
  ) return false;
  const relative = path.relative(root, filePath).replaceAll(path.sep, "/");
  return /^resources\/open-maic\/.+\.html$/i.test(relative);
}

const rewriteCoursewareFonts = require("./lib/courseware-font-assets").createCoursewareFontRewriter(root);

function injectCoursewareBridge(data, filePath) {
  if (!coursewareLearningEvidenceScript && !coursewareBridgeScript) return data;
  const original = Buffer.isBuffer(data) ? data.toString("utf8") : String(data || "");
  const source = coursewareModules.rewrite(rewriteCoursewareFonts(original, filePath), filePath);
  if (
    /data-openmaic-learning-evidence-runtime/i.test(source)
    || /data-cq-context-bridge/i.test(source)
  ) return Buffer.from(source, "utf8");
  const evidenceInjection = coursewareLearningEvidenceScript
    ? `\n<script data-openmaic-learning-evidence-runtime="1">\n${coursewareLearningEvidenceScript.replace(/<\/script/gi, "<\\/script")}\n</script>\n`
    : "";
  const bridgeInjection = coursewareBridgeScript
    ? `\n<script data-cq-context-bridge="1">\n${coursewareBridgeScript.replace(/<\/script/gi, "<\\/script")}\n</script>\n`
    : "";
  const injection = `${evidenceInjection}${bridgeInjection}`;
  const closeBodyAt = source.toLowerCase().lastIndexOf("</body>");
  const html = closeBodyAt >= 0
    ? `${source.slice(0, closeBodyAt)}${injection}${source.slice(closeBodyAt)}`
    : `${source}${injection}`;
  return Buffer.from(html, "utf8");
}


function streamStaticFile(req, res, filePath, type, url, stat, extraHeaders = {}) {
  const headers = staticHeaders(filePath, url, {
    "Content-Length": String(stat.size),
    ...extraHeaders
  });
  // Browsers seek within one recording when the learner drags the lesson timeline.
  let range;
  if (type.startsWith("audio/")) {
    headers["Accept-Ranges"] = "bytes";
    const match = req.method === "GET" && !req.headers["if-range"]
      && /^bytes=(\d*)-(\d*)$/i.exec(req.headers.range || "");
    if (match && (match[1] || match[2])) {
      const start = match[1] ? Number(match[1]) : Math.max(0, stat.size - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start > end || start >= stat.size) {
        send(res, 416, "", type, {...headers, "Content-Length":"0", "Content-Range":`bytes */${stat.size}`});
        return;
      }
      range = {start, end};
      headers["Content-Length"] = String(end - start + 1);
      headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
    }
  }
  res.writeHead(range ? 206 : 200, {
    "Content-Type": type,
    ...headers
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath, range);
  res.once("close", () => stream.destroy());
  stream.on("error", (error) => {
    console.error("Static stream error:", error.message);
    if (!res.headersSent) send(res, 500, "服务器内部错误。");
    else res.destroy(error);
  });
  stream.pipe(res);
}

function getDateRange(url) {
  const range = url.searchParams.get("range") || "";
  // Every admin stats handler funnels through here, so the active-chapter scope
  // rides along with the date scope. Default: the chapter currently under study.
  // `chapter=all` widens it; an explicit id narrows it.
  const requestedChapter = String(url.searchParams.get("chapter") || "").trim();
  const chapterId = requestedChapter
    || String(process.env.PROACTIVE_EXPERIMENT_CHAPTER_ID || "").trim()
    || "V14-C1";
  if (range) {
    const now = new Date();
    const fmt = (date) => new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const startOfDay = (date) => `${fmt(date)}T00:00:00.000+08:00`;
    const endOfDay = (date) => `${fmt(date)}T23:59:59.999+08:00`;
    let start, end;
    switch (range) {
      case "today":
        start = startOfDay(now); end = endOfDay(now);
        break;
      case "yesterday": {
        const y = new Date(now.getTime() - 86400000);
        start = startOfDay(y); end = endOfDay(y);
        break;
      }
      case "24h":
        start = beijingIso(new Date(now.getTime() - 86400000));
        end = beijingIso(now);
        break;
      case "14d": {
        const d = new Date(now.getTime() - 14 * 86400000);
        start = startOfDay(d); end = endOfDay(now);
        break;
      }
      case "30d": {
        const d = new Date(now.getTime() - 30 * 86400000);
        start = startOfDay(d); end = endOfDay(now);
        break;
      }
      case "month": {
        start = `${fmt(now).slice(0, 7)}-01T00:00:00.000+08:00`;
        end = endOfDay(now);
        break;
      }
      default:
        start = ""; end = "";
    }
    return { startDate: start, endDate: end, chapterId };
  }
  const start = url.searchParams.get("start_date") || "";
  const end = url.searchParams.get("end_date") || "";
  const startInclusive = start ? `${start}T00:00:00.000+08:00` : "";
  const endInclusive = end ? `${end}T23:59:59.999+08:00` : "";
  return { startDate: startInclusive, endDate: endInclusive, chapterId };
}

function beijingIso(date = new Date()) {
  const bj = new Date(date.getTime() + 8 * 3600 * 1000);
  return bj.toISOString().slice(0, -1) + "+08:00";
}

function nowIso() {
  return beijingIso();
}

function futureIso(msFromNow) {
  return beijingIso(new Date(Date.now() + msFromNow));
}

function trustedClientEventTime(item = {}, receivedAt = new Date()) {
  const candidate = item?.payload?.timing?.clientAt;
  const parsed = Date.parse(String(candidate || ""));
  if (!Number.isFinite(parsed)) return receivedAt.getTime();
  const delta = parsed - receivedAt.getTime();
  const maxPastSkewMs = 7 * 24 * 60 * 60 * 1000;
  const maxFutureSkewMs = 10 * 60 * 1000;
  // Small device-clock jitter must not make an event we already received
  // disappear from the causal window. Larger future dates remain quarantined.
  if(delta>0 && delta<=5000)return receivedAt.getTime();
  return delta >= -maxPastSkewMs && delta <= maxFutureSkewMs
    ? parsed
    : receivedAt.getTime();
}

function clientEventId(userId = "", item = {}) {
  const raw = String(item.eventId || item.payload?.eventId || "").trim();
  if (!raw || raw.length > 200 || !/^[A-Za-z0-9:._-]+$/.test(raw)) {
    return crypto.randomUUID();
  }
  return `${userId}:${raw}`;
}

function cleanNickname(value = "") {
  return String(value).trim().replace(/\s+/g, " ").slice(0, 24);
}

function isValidNickname(value = "") {
  return !value || (Array.from(String(value)).length >= 2 && Array.from(String(value)).length <= 24);
}

function cleanEmail(value = "") {
  return String(value).trim().toLowerCase().slice(0, 254);
}

function normalizeIdentity(value = "") {
  return String(value || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeEmail(value = "") {
  return cleanEmail(value).normalize("NFKC");
}

function isValidEmail(value = "") {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function cleanLoginIdentifier(value = "") {
  return String(value).trim().replace(/\s+/g, " ").slice(0, 254);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const params = { N: 16384, r: 8, p: 1, keylen: 64 };
  const hash = crypto.scryptSync(String(password), salt, params.keylen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: 32 * 1024 * 1024
  }).toString("hex");
  return `scrypt$${params.N}$${params.r}$${params.p}$${params.keylen}$${salt}$${hash}`;
}

function verifyPassword(password, stored = "") {
  try {
    const parts = String(stored || "").split("$");
    if (parts.length !== 7 || parts[0] !== "scrypt") return false;
    const [, n, r, p, keylen, salt, expectedHex] = parts;
    const params = {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      keylen: Number(keylen)
    };
    if (!params.N || !params.r || !params.p || !params.keylen || params.keylen > 128) return false;
    if (!/^[a-f0-9]+$/i.test(expectedHex) || expectedHex.length !== params.keylen * 2) return false;
    const expected = Buffer.from(expectedHex, "hex");
    const actual = crypto.scryptSync(String(password), salt, params.keylen, {
      N: params.N,
      r: params.r,
      p: params.p,
      maxmem: 32 * 1024 * 1024
    });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

const passwordGuidance = "请设置 12–72 个字符的密码，可使用长短语；请避开账号信息、纯数字、常见或重复序列。";
const dummyPasswordHash = hashPassword(crypto.randomBytes(32).toString("hex"));

function isUsablePassword(value, nickname, email, minLength = 12) {
  if (typeof value !== "string" || value.length > 144) return false;
  const length = Array.from(value).length;
  if (length < minLength || length > 72) return false;
  const normalized = normalizeIdentity(value);
  const compact = normalized.replace(/[^\p{L}\p{N}]/gu, "");
  if (Array.from(normalized).length < minLength || !compact || /^\p{N}+$/u.test(compact)) return false;
  if (new Set(normalized).size < 3 || /^(\S{1,8})\1+$/u.test(compact)) return false;
  if (/^(?:password|letmein|qwerty(?:uiop)?|abcdefgh(?:ijklmnopqrstuvwxyz)?|iloveyou|welcome|admin|calculusquest)[0-9]*$/.test(compact)) return false;
  if (["qwertyuiopasdfghjklzxcvbnm","abcdefghijklmnopqrstuvwxyz"].some(sequence => sequence.includes(compact) && compact.length >= 8)) return false;
  return ![nickname, email, String(email || "").split("@")[0]].filter(Boolean).some(identity =>
    normalized === normalizeIdentity(identity) || compact === normalizeIdentity(identity).replace(/[^\p{L}\p{N}]/gu, ""));
}

function publicDisplayName(row) {
  return row?.nickname || row?.email || "未命名用户";
}

function safePublicParticipant(row) {
  if (!row) return null;
  return {
    participantId: row.id,
    loginMode: "password",
    nickname: row.nickname || "",
    email: row.email || "",
    displayName: publicDisplayName(row),
    profileUpdatedAt: row.profile_updated_at || "",
    canEditProfile: !row.profile_updated_at,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at
  };
}

function summaryFromData(data) {
  if (!data) return {};
  const parsed = typeof data === "string" ? JSON.parse(data) : data;
  return {
    completed: Array.isArray(parsed.completed) ? parsed.completed.length : 0,
    quizResults: Array.isArray(parsed.quizResults) ? parsed.quizResults.length : 0,
    logs: Array.isArray(parsed.logs) ? parsed.logs.length : 0,
    currentChapterId: parsed.currentChapterId || "",
    currentUnitId: parsed.currentUnitId || "",
    hasNote: Boolean(parsed.note)
  };
}

// Simple in-memory rate limiter for API routes.
const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW = Math.max(
  100,
  Number(process.env.RATE_LIMIT_WINDOW_MS || 60000) || 60000
);
const RATE_LIMIT_MAX = Math.max(
  1,
  Number(process.env.RATE_LIMIT_MAX || 120) || 120
);
// A room of learners behind one address loads each of these public resources
// at startup. Keep a bounded budget per known route, independent of sessions.
const classroomPublicReads = new Set([
  '/api/health', '/api/research/config', '/api/announcements', '/api/announcements/stream',
  '/api/course/openmaic-audio-map', '/api/course/multi-scene-learning-route'
]);

function clientNetwork(req) {
  const peer = req.socket.remoteAddress || "unknown";
  if (process.env.AUTH_TRUSTED_PROXY_IP && peer === process.env.AUTH_TRUSTED_PROXY_IP) {
    const lastHop = String(req.headers["x-forwarded-for"] || "").split(",").pop().trim();
    if (net.isIP(lastHop)) return lastHop;
  }
  return peer;
}

function checkRateLimit(req, pathname = "") {
  const ip = clientNetwork(req);
  // Students on a classroom NAT must not consume one another's API budget.
  // Login/registration stay bounded by network; verified session checks share
  // the account read budget even when auth/me is called with POST.
  const authRoute = pathname.startsWith('/api/auth/');
  const sessionCheck = pathname === '/api/auth/me';
  const account = authRoute && !sessionCheck ? null : authenticate(req)?.participant.id;
  // Polling and event/snapshot synchronization must not spend the quota needed
  // to submit answers or save preferences. Every bucket remains bounded, and
  // all sessions of the same verified account still share those limits.
  const traffic = ['/api/learning/event','/api/learning/events','/api/learning/snapshot'].includes(pathname)
    ? 'sync' : sessionCheck || req.method === 'GET' ? 'read' : 'action';
  let networkBudget=authRoute?'auth':traffic;
  if(req.method==='GET'&&classroomPublicReads.has(pathname))networkBudget=pathname;
  if(pathname==='/api/auth/register')networkBudget='registration';
  const key = account ? 'user:'+account+':'+traffic : 'ip:'+ip+':'+networkBudget;
  const now = Date.now();
  let entry = rateLimitMap.get(key);
  if (!entry || now >= entry.resetAt) {
    entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW };
    rateLimitMap.set(key, entry);
  }
  entry.count++;
  req.rateLimitRetryAfterSeconds = entry.count > RATE_LIMIT_MAX
    ? Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) : 0;
  if (req.rateLimitRetryAfterSeconds) return false;

 // Cleanup stale entries periodically
 if (rateLimitMap.size > 5000) {
   for (const [key, val] of rateLimitMap) {
     if (now >= val.resetAt) rateLimitMap.delete(key);
   }
 }
  return true;
}

function checkAssistantRateLimit(userId = "") {
  const key = String(userId || "unknown");
  const now = Date.now();
  let entry = assistantRateLimitMap.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + assistantRateLimitWindowMs };
    assistantRateLimitMap.set(key, entry);
  }
  entry.count += 1;
  if (assistantRateLimitMap.size > 5000) {
    for (const [itemKey, item] of assistantRateLimitMap) {
      if (now > item.resetAt) assistantRateLimitMap.delete(itemKey);
    }
  }
  return {
    ok: entry.count <= assistantRateLimitMax,
    retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
  };
}

function authBucket(operation, identity) {
  return crypto.createHash("sha256").update(operation + ":" + identity).digest("hex");
}

function authThrottled(res, bucket) {
  const now = Date.now();
  const row = db.authFailure(bucket, now);
  if (!row || row.count < maxFailedAuthAttempts) return false;
  const retryAfterSeconds = Math.ceil((row.until_ms - now) / 1000);
  res.setHeader("Retry-After", String(retryAfterSeconds));
  sendJson(res, 429, {ok:false, message:"尝试次数过多，请稍后再试。", retryAfterSeconds});
  return true;
}

function readRequestBody(req, parse) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        reject(new Error("Request body is too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(parse(raw));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function readJsonBody(req) {
  return readRequestBody(req, raw => {
    try { return JSON.parse(raw); }
    catch { throw new Error("Invalid JSON body"); }
  });
}

function bearerToken(req, body = {}) {
  const header = req.headers.authorization || "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  return String(body.token || "").trim();
}

const sessionTouchIntervalMs = 60 * 1000;

function studyRunForRequest(req,participant){
  const choice=String(req.headers['x-study-arm']||'');
  const bound=String(req.headers['x-study-run']||'');
  if(choice&&bound)return threeArmStudy.resolveBound(participant,bound,choice);
  return choice?threeArmStudy.resolve(participant,choice):null;
}
function studyRunWithRegulation(run) {
  return { ...threeArmStudy.publicRun(run), regulationActive: regulationTransfer.protects(run.id) };
}
function publicParticipantForRequest(req,participant){
  let run;
  try{run=studyRunForRequest(req,participant);}catch(e){if(e.code!=='study_enrollment_required')throw e;}
  const cqCode=threeArmStudy.registrationCodeForOwner(participant.id);
  return {...safePublicParticipant(participant),...(cqCode?{cqCode,displayName:cqCode,canEditProfile:false}:{}),
    ...(run?{participantId:run.id,study:studyRunWithRegulation(run)}:{})};
}
function authenticate(req, body = {}) {
  const token = bearerToken(req, body);
  if (!token) return null;
  const session = db.getSession(token);
  if (!session) return null;
  const ts = nowIso();
  if (session.revoked_at) return null;
  if (session.expires_at && session.expires_at < ts) return null;
  const participant = db.getUser(session.user_id);
  if (!participant) return null;
  const lastSeenMs = Date.parse(session.last_seen_at || "");
  if (!Number.isFinite(lastSeenMs) || Date.now() - lastSeenMs >= sessionTouchIntervalMs) {
    db.touchSession(token, ts);
    db.upsertUser(participant.id, participant.nickname || "", participant.created_at, ts, {
      nicknameNorm: participant.nickname_norm || normalizeIdentity(participant.nickname || ""),
      email: participant.email || "",
      emailNorm: participant.email_norm || normalizeEmail(participant.email || ""),
      passwordHash: participant.password_hash || "",
      passwordUpdatedAt: participant.password_updated_at || "",
      profileUpdatedAt: participant.profile_updated_at || ""
    });
  }
  const accountRoute=/\/api\/(auth\/|study\/enroll)/.test(req.url)||/\/api\/admin\//.test(req.url);
  const run=accountRoute?null:studyRunForRequest(req,participant);
  // A later request from this learner must see previous clicks, submissions
  // and decisions even if its HTTP connection overtakes the earlier receipt.
  db.flushPendingEvidence(run?.id || participant.id);
  if(run?.status==='withdrawn'){
    const pathname=new URL(req.url||'/', 'http://localhost').pathname;
    const terminalState=req.method==='GET'&&pathname.endsWith('/api/study/state');
    // The rate limiter authenticates once before the body is read. The
    // endpoint authenticates again with the actual body before any write.
    const repeatWithdrawal=req.method==='POST'&&pathname.endsWith('/api/learning/proactive/participation')&&(arguments.length===1||String(body.action||'').toLowerCase()==='withdraw');
    if(!terminalState&&!repeatWithdrawal)throw Object.assign(new Error('你已退出本次研究，当前学习轮次已结束。'),{status:409,code:'study_withdrawn'});
  }
  return { participant:run?db.getUser(run.id):participant, account:participant, study:run, token };
}

function findUserByIdentifier(identifier = "") {
  const cleaned = cleanLoginIdentifier(identifier);
  if (!cleaned) return null;
  const emailNorm = normalizeEmail(cleaned);
  if (isValidEmail(emailNorm)) {
    const byEmail = db.getUserByEmailNorm(emailNorm);
    if (byEmail) return byEmail;
  }
  if(/^CQ-[0-9A-F]{20}$/i.test(cleaned)){
    const ownerId=threeArmStudy.ownerForRegistrationCode(cleaned);
    if(ownerId)return db.getUser(ownerId);
  }
  return db.getUserByNicknameNorm(normalizeIdentity(cleaned));
}

function uniqueUsers(rows = []) {
  const seen = new Set();
  return rows.filter((row) => {
    if (!row?.id || seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

function usersForIdentity(nicknameNorm = "", emailNorm = "") {
  return {
    nicknameOwners: uniqueUsers(nicknameNorm ? db.getUsersByNicknameNorm(nicknameNorm) : []),
    emailOwners: uniqueUsers(emailNorm ? db.getUsersByEmailNorm(emailNorm) : [])
  };
}

function firstOtherUser(rows = [], existingId = "") {
  return rows.find((row) => row?.id && row.id !== existingId) || null;
}

function profileConflict(nicknameNorm = "", emailNorm = "", existingId = "") {
  const { nicknameOwners, emailOwners } = usersForIdentity(nicknameNorm, emailNorm);
  const nicknameOwner = firstOtherUser(nicknameOwners, existingId);
  const emailOwner = firstOtherUser(emailOwners, existingId);
  if (nicknameOwner) return { field: "nickname", message: "这个昵称已经被使用。" };
  if (emailOwner) return { field: "email", message: "这个邮箱已经被使用。" };
  return null;
}

function sendIdentityConstraintError(res, error) {
  const message = String(error?.message || "");
  if (!/UNIQUE constraint failed/i.test(message)) return false;
  const field = message.includes("users.nickname_norm") ? "nickname"
    : message.includes("users.email_norm") ? "email"
      : "identity";
  sendJson(res, 409, {
    ok: false,
    field,
    message: field === "nickname"
      ? "这个昵称已经被使用。"
      : field === "email"
        ? "这个邮箱已经被使用。"
        : "账号信息已经被使用。"
  });
  return true;
}

function issueSession(participantId, timestamp) {
  const token = crypto.randomBytes(32).toString("hex");
  db.createSession(token, participantId, timestamp, futureIso(sessionTtlMs));
  return token;
}

function persistGradingResults(participant, results = []) {
  if (!participant || !Array.isArray(results)) return;
  results.forEach((gr) => {
    if (!gr?.questionId) return;
    const quizResultIds = db.updateQuizResultAiGrading(gr.questionId, participant.id, {
      unitId: gr.unitId || gr.unit_id || "",
      aiScore: gr.score,
      aiConfidence: gr.confidence,
      aiFeedback: gr.feedback,
      aiErrorType: gr.errorType
    });
    db.insertAgentDecision({
      id: crypto.randomUUID(),
      user_id: participant.id,
      agent_type: "grading",
      decision_type: "grade",
      input_summary: { questionId: gr.questionId, unitId: gr.unitId || "", chapterId: gr.chapterId || "",
        quizResultIds: quizResultIds || [] },
      output_summary: {
        score: gr.score, confidence: gr.confidence, errorType: gr.errorType,
        needsReview: Boolean(gr.needsReview), gradingAudit: gr.gradingAudit || null,
        rubricScores: gr.rubricScores || []
      },
      confidence: gr.confidence,
      llm_provider: gr.provider || "",
      latency_ms: 0,
      created_at: nowIso()
    });
  });
}

function parseSnapshotDataValue(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function reconcileSnapshotQuizResultsForUser(userId, snapshot, generation, fallbackTimestamp = "") {
  const resolvedGeneration = Number(generation) > 0 ? Number(generation) : 1;
  const run = threeArmStudy.get(userId);
  // Study submissions are persisted and scored by the submission endpoint.
  // Snapshots retain drafts and position, and cannot create graded study rows.
  if (run && !rehearsal.is(run) && run.structuredStageGate) {
    return {inserted:0,updated:0,skipped:0,total:0,candidates:0,reason:'study_server_submissions_only'};
  }
  const budget=firstSession.project(run);
  const receivedAt=Date.parse(fallbackTimestamp||'');
  if(budget?.enforce&&Number.isFinite(receivedAt)&&receivedAt>Date.parse(budget.deadlineAt))return {inserted:0,updated:0,skipped:0,total:0,candidates:0,reason:'first_session_time_limit_draft_only'};
  return quizReconciliation.reconcileSnapshotQuizResults({
    db,
    userId,
    generation: resolvedGeneration,
    snapshot: db.normalizeLearningSnapshot(parseSnapshotDataValue(snapshot)),
    assessmentIndex:mathIndexesForUser(userId).assessmentIndex,
    courseAssessment,
    assessmentFingerprint: mathIndexesForUser(userId).fingerprint,
    fallbackTimestamp
  });
}

function reconcileStoredSnapshotQuizResults() {
  const totals = {
    users: 0,
    snapshots: 0,
    candidates: 0,
    inserted: 0,
    updated: 0,
    skipped: 0
  };
  db.listUsers().forEach((user) => {
    totals.users += 1;
    try {
      const snapshots = db.listLearningSnapshots(user.id);
      snapshots.forEach((snapshot) => {
        totals.snapshots += 1;
        // Generation 0 is the pre-versioning legacy snapshot format.  It
        // belongs to the first learning generation, not to a later reset.
        const generation = Number(snapshot.generation) > 0 ? Number(snapshot.generation) : 1;
        const result = reconcileSnapshotQuizResultsForUser(
          user.id,
          snapshot.data,
          generation,
          snapshot.created_at
        );
        totals.inserted += result.inserted;
        totals.updated += result.updated;
        totals.skipped += result.skipped;
        totals.candidates += result.candidates;
      });
    } catch (error) {
      console.error(`Stored snapshot quiz reconciliation skipped for ${user.id}:`, error.message);
    }
  });
  return totals;
}

function gradingRuntimeInfo() {
  const runtime = grading.gradingRuntimeInfo();
  return {
    provider: runtime.provider,
    model: String(runtime.model || "").slice(0, 120),
    wireApi: runtime.wireApi || "",
    enableThinking: runtime.enableThinking ?? null,
    credentialSource: runtime.credentialSource || "",
    liveConfigured: runtime.liveConfigured === true
  };
}

function getAdminToken() {
  if (process.env.ADMIN_TOKEN) return process.env.ADMIN_TOKEN;
  try {
    const tokenFile = path.join(root, "data", "admin-token.txt");
    if (fs.existsSync(tokenFile)) return fs.readFileSync(tokenFile, "utf8").trim();
  } catch (e) {
    console.error("Failed to read admin-token.txt:", e.message);
  }
  return "";
}

function checkAdmin(req) {
  if (!isSameOriginAdminRequest(req)) return false;
  if (isLoopbackAdminRequest(req)) return true;
  const configuredToken = getAdminToken();
  if (!configuredToken) return false;
  const requestedToken = bearerToken(req) || "";
  return requestedToken === configuredToken;
}

function canReviewMaterials(req) {
  if (teamTest.access.authorized(req) || checkAdmin(req)) return true;
  const token = process.env.TEACHER_REVIEW_TOKEN;
  return Boolean(token && isSameOriginAdminRequest(req) && bearerToken(req) === token);
}

function safeStaticPath(urlPath) {
  let decoded = "/";
  try {
    decoded = decodeURIComponent(urlPath);
  } catch (e) {
    console.error("Failed to decode URL path:", urlPath, e.message);
    return null;
  }
  const publicPath =
    decoded === "/" ? "index.html"
    : decoded === "/admin" ? "admin.html"
    : decoded === "/flow-test" ? "flow-test.html"
    : decoded === "/three-arm-admin" ? "three-arm-admin.html"
    : /^\/studies\/(?:index|authorization|timing|recheck|clarification|value|memory|placement|efficacy|design-space)\/$/.test(decoded) ? "research-study.html"
    : decoded.replace(/^\/+/, "");
  const normalized = publicPath.replaceAll("\\", "/");
  const extension = path.extname(normalized).toLowerCase();
  const isManifest = /^resources\/open-maic\/.+\/manifest\.json$/.test(normalized);
  const isPublicResource = normalized.startsWith("resources/open-maic/")
    && !/^resources\/open-maic\/(?:prompts|versions)(?:\/|$)/.test(normalized)
    && (
      normalized === "resources/open-maic/course-index.json"
      || ["resources/open-maic/主动探索证据/native-task-observation.js","resources/open-maic/主动探索证据/exploration-model.js","resources/open-maic/主动探索证据/exploration-runtime.js","resources/open-maic/主动探索证据/free-exploration.js","resources/open-maic/主动探索证据/free-exploration-runtime.js","resources/open-maic/主动探索证据/课件工作区.css"].includes(normalized)
      || /^resources\/open-maic\/函数极限-OpenMAIC修订\/(?:课件布局\.css|课件交互\.js|字体-[a-f0-9]{10}\.css|依赖-[a-f0-9]{10}\.js)$/.test(normalized)
      || publicResourceExtensions.has(extension)
    );
  const allowed = publicRootFiles.has(normalized)
    || publicOutcomeFigureFiles.has(normalized)
    || publicOpenMaicRendererFiles.has(normalized)
    || coursewareModules.files.has(normalized)
    || normalized === "assets/learning-runtime.js"
    || normalized === "assets/learning-runtime.css"
    || publicFlowTestFiles.has(normalized)
    || normalized.startsWith("app/") && (extension === ".js" || extension === ".css")
    || normalized.startsWith("admin/") && (extension === ".js" || extension === ".css")
    || normalized.startsWith("assets/") && publicAssetExtensions.has(extension)
    || publicLibFiles.has(normalized)
    || normalized.startsWith("lib/fonts/") && publicFontExtensions.has(extension)
    || isManifest
    || isPublicResource;
  if (!allowed || normalized.split("/").some((part) => !part || part === "." || part === "..")) return null;
  const filePath = path.resolve(root, publicPath);
  return filePath === root || filePath.startsWith(root + path.sep) ? filePath : null;
}

function snapshotVersion(body = {}) {
  const generation = Number(body.generation);
  const baseRevision = Number(body.baseRevision);
  return {
    generation,
    baseRevision,
    validGeneration: Number.isInteger(generation) && generation > 0,
    validBaseRevision: Number.isInteger(baseRevision) && baseRevision >= 0
  };
}

function sendSnapshotConflict(res, result) {
  const generationConflict = result.conflict === "generation";
  sendJson(res, 409, {
    ok: false,
    code: generationConflict ? "snapshot_generation_conflict" : "snapshot_revision_conflict",
    message: generationConflict
      ? "学习记录已在其他页面重置或更新，请刷新后继续。"
      : "学习记录已在其他页面更新，已拒绝当前页面的旧版本覆盖。",
    generation: result.generation,
    revision: result.revision
  });
}

function assistantProviderInfo() {
  const runtime = llm.runtimeInfo();
  const id = runtime.provider;
  const live = runtime.live === true && runtime.liveConfigured === true;
  return {
    id,
    live,
    model: String(runtime.model || "").slice(0, 120),
    wireApi: runtime.wireApi || "",
    credentialSource: runtime.credentialSource || "",
    verification: live ? "pending" : "local",
    label: live ? "知点" : "课程提示"
  };
}

function beijingDateKey(date = new Date()) {
  return new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function assistantQuotaInfo(userId, date = new Date()) {
  const usageDate = beijingDateKey(date);
  const used = db.getLearningAssistantDailyUsage(userId, usageDate).requestCount;
  return {
    usageDate,
    limit: assistantDailyQuotaLimit,
    used,
    remaining: Math.max(0, assistantDailyQuotaLimit - used)
  };
}

function sendAssistantQuizLocked(res, userId) {
  sendJson(res, 403, {
    ok: false,
    code: "assistant_quiz_locked_until_submit",
    message: "提交本次测验后即可使用知点复盘。",
    quizSubmitted: false,
    quota: assistantQuotaInfo(userId)
  });
}

function assistantRequestConsumesQuota(providerInfo = assistantProviderInfo()) {
  return Boolean(
    providerInfo.live
    || process.env.LEARNING_ASSISTANT_COUNT_MOCK_USAGE === "true"
  );
}

function consumeAssistantQuota(userId, date = new Date()) {
  const usageDate = beijingDateKey(date);
  return {
    usageDate,
    ...db.consumeLearningAssistantDailyQuota(
      userId,
      usageDate,
      assistantDailyQuotaLimit,
      date.toISOString()
    )
  };
}

function releaseAssistantQuota(userId, date = new Date()) {
  const usageDate = beijingDateKey(date);
  return {
    usageDate,
    ...db.releaseLearningAssistantDailyQuota(
      userId,
      usageDate,
      assistantDailyQuotaLimit,
      new Date().toISOString()
    )
  };
}

function consumeAssistantInterventionBudget(userId, date = new Date()) {
  const usageDate = beijingDateKey(date);
  return {
    usageDate,
    ...db.consumeLearningAssistantInterventionBudget(
      userId,
      usageDate,
      assistantDailyInterventionLimit,
      date.toISOString()
    )
  };
}

function proactiveInterventionBudgetInfo(userId, date = new Date()) {
  const usageDate = beijingDateKey(date);
  const used = db.getLearningAssistantDailyUsage(userId, usageDate).interventionCount;
  return {
    usageDate,
    limit: assistantDailyInterventionLimit,
    used,
    remaining: Math.max(0, assistantDailyInterventionLimit - used)
  };
}

function publicProactiveAssignment(assignment = null) {
  if (!assignment) return null;
  return {
    experimentId: assignment.experiment_id || "",
    cohort: assignment.cohort || "",
    assignmentVersion: assignment.assignment_version || "",
    assignedAt: assignment.assigned_at || ""
  };
}

function publicProactiveParticipation(participation = null) {
  const status = participation?.status === "withdrawn"
    ? "withdrawn"
    : participation?.status === "enrolled"
      ? "enrolled"
      : "not_enrolled";
  return {
    mode: proactiveStudyConfig.participationMode,
    ready: proactiveStudyConfig.participationReady,
    status,
    enrolled: status === "enrolled",
    withdrawn: status === "withdrawn",
    canEnroll: status === "not_enrolled"
      && proactiveStudyConfig.participationMode === "explicit-consent"
      && proactiveStudyConfig.participationReady,
    canWithdraw: status === "enrolled",
    consentVersion: proactiveStudyConfig.consentVersion,
    consentNoticeUrl: proactiveStudyConfig.consentNoticeUrl,
    enrollmentBasis: participation?.enrollment_basis || "",
    consentedAt: participation?.consented_at || "",
    withdrawnAt: participation?.withdrawn_at || "",
    withdrawalReason: participation?.withdrawal_reason || ""
  };
}

function proactiveParticipationForUser(userId, options = {}) {
  const existing = db.getProactiveParticipation(
    userId,
    proactiveStudyConfig.experimentId
  );
  if (existing || options.createImplicit === false) return existing;
  if (proactiveStudyConfig.participationMode !== "implicit-pilot") return null;
  const recordedAt = nowIso();
  return db.enrollProactiveParticipation({
    user_id: userId,
    experiment_id: proactiveStudyConfig.experimentId,
    enrollment_basis: "implicit_engineering_pilot",
    consent_version: proactiveStudyConfig.consentVersion,
    consented_at: recordedAt,
    updated_by: "system",
    created_at: recordedAt,
    updated_at: recordedAt
  }).participation;
}

function proactiveExperimentRuntime() {
  return db.getProactiveExperimentRuntime(
    proactiveStudyConfig.experimentId
  ) || db.ensureProactiveExperimentRuntime({
    experimentId: proactiveStudyConfig.experimentId,
    updatedAt: nowIso()
  });
}

function publicProactiveRuntime(runtime = proactiveExperimentRuntime()) {
  const status = runtime?.status === "paused" ? "paused" : "active";
  return {
    status,
    paused: status === "paused",
    reason: status === "paused" ? runtime.pause_reason || "" : "",
    pausedAt: status === "paused" ? runtime.paused_at || "" : "",
    updatedAt: runtime?.updated_at || ""
  };
}

function adminProactiveRuntime(runtime = proactiveExperimentRuntime()) {
  return {
    ...publicProactiveRuntime(runtime),
    updatedBy: runtime?.updated_by || "",
    changed: runtime?.changed === true
  };
}

function proactiveProtocolPayload(experimentId = proactiveStudyConfig.experimentId) {
  const snapshot = experimentId === proactiveStudyConfig.experimentId
    ? proactiveProtocolSnapshot
    : db.getProactiveProtocolSnapshot(experimentId);
  if (!snapshot) return null;
  const definition = parseStoredJson(snapshot.protocol_json || "{}", {});
  return {
    experimentId: snapshot.experiment_id || experimentId,
    chapterId: snapshot.chapter_id || definition.chapterId || "",
    fingerprint: snapshot.protocol_fingerprint || "",
    frozenAt: snapshot.created_at || "",
    definition,
    currentMatches: experimentId === proactiveStudyConfig.experimentId
      ? snapshot.protocol_fingerprint === proactiveProtocolFingerprint
      : null
  };
}

function assignedAssessmentEntry(entry,userId){
  const needsMembership=entry.chapterId==='V14-C1'&&['pre','post','formative'].includes(entry.phase);
  const needsOrder=/^fl-r\d+-(pre|post)-/.test(entry.question.id);
  if(!needsMembership&&!needsOrder)return true;
  const assigned=db.memoizeRequestRead(`assessment-membership:${userId||''}`,()=>({
    index:mathIndexesForUser(userId).assessmentIndex,
    order:(userId?threeArmStudy.get(userId)?.assessmentOrder:null)||'XY'
  }));
  if(needsMembership){
    // A new reading version may reuse an unchanged formative bank. Resolve
    // membership from the frozen registry instead of matching revision digits.
    if(!assigned.index.has(entry.question.id))return false;
  }
  if(!needsOrder)return true;
  return entry.question.form===assigned.order[entry.phase==='pre'?0:1];
}
function proactiveAssessmentQuestionCount(phase = "") {
  const normalizedPhase = boundedLearningText(phase, 40).toLowerCase();
  return Array.from(assessmentIndex.values()).filter((entry) => (
    entry.chapterId === proactiveStudyConfig.chapterId
    && entry.phase === normalizedPhase
    && entry.unitId === `${proactiveStudyConfig.chapterId}-${normalizedPhase}`
    && assignedAssessmentEntry(entry)
  )).length;
}

function proactiveIntegrityReport(experimentId = proactiveStudyConfig.experimentId) {
  const protocol = proactiveProtocolPayload(experimentId);
  const policy = protocol?.definition?.policy || proactivePolicy.adminConfig(
    proactiveStudyConfig
  );
  const rules = protocol?.definition?.stoppingRules || proactiveStoppingRules;
  const metrics = db.proactiveIntegrityDiagnostics({
    experimentId,
    experimentArms: policy.experimentArms || [],
    displayArms: policy.displayArms || [],
    assignmentStrategy: policy.assignmentStrategy || "hash",
    repeatWindowMs: Number(
      rules.repeatDisplayWindowMs || proactiveStoppingRules.repeatDisplayWindowMs
    ),
    unresolvedThreshold: Number(
      rules.unresolvedOfferThreshold || proactiveStoppingRules.unresolvedOfferThreshold
    ),
    unresolvedAgeMs: Number(
      rules.unresolvedOfferAgeMs || proactiveStoppingRules.unresolvedOfferAgeMs
    )
  });
  const signal = (id, label, severity, count, detail, flagged = count > 0) => ({
    id,
    label,
    severity,
    status: flagged ? severity : "ok",
    count: Number(count || 0),
    detail
  });
  const signals = [
    signal(
      "protected_assessment_display",
      "受保护测量阶段出现展示",
      "critical",
      metrics.protectedDisplays,
      "前测、后测与独立迁移/保持测量期间不得展示主动帮助。"
    ),
    signal(
      "non_display_arm_display",
      "非展示实验臂出现展示",
      "critical",
      metrics.nonDisplayArmDisplays,
      "Control 或协议中 display=false 的实验臂不得收到主动提示。"
    ),
    signal(
      "post_withdrawal_display",
      "退出研究后仍出现展示",
      "critical",
      metrics.postWithdrawalDisplays,
      "学生退出研究后仍可继续正常学习，但不得再收到主动实验提示。"
    ),
    signal(
      "opt_out_display",
      "学生关闭后仍出现展示",
      "critical",
      metrics.optOutDisplays,
      "全局关闭或知识点静音后，后续展示视为自主权违规。"
    ),
    signal(
      "incomplete_evidence_chain",
      "应介入决策缺少证据链",
      "critical",
      metrics.incompleteEvidence,
      "应介入判断必须同时保留结构化证据引用与证据快照。"
    ),
    signal(
      "rapid_repeat_display",
      "同知识点短时间重复展示",
      "warning",
      metrics.repeatedDisplays,
      `同一学生同一知识点 ${Math.round(metrics.repeatWindowMs / 60000)} 分钟内重复展示需要人工复核。`
    ),
    signal(
      "unresolved_offer_backlog",
      "未决主动提示积压",
      "warning",
      metrics.unresolvedOffers,
      `未决提示达到 ${metrics.unresolvedThreshold} 条，或最早一条超过 ${Math.round(metrics.unresolvedAgeMs / 60000)} 分钟时建议暂停排查。`,
      metrics.unresolvedOffers >= metrics.unresolvedThreshold
        || metrics.unresolvedOldestAgeMs >= metrics.unresolvedAgeMs
    ),
    signal(
      "assignment_imbalance",
      "分层实验臂明显失衡",
      "warning",
      metrics.imbalancedStrata.length,
      "该信号只提示分配可行性风险，不自动判定因果分析失效。"
    )
  ];
  return {
    advisoryOnly: true,
    generatedAt: metrics.generatedAt,
    summary: {
      critical: signals.filter((entry) => entry.status === "critical").length,
      warning: signals.filter((entry) => entry.status === "warning").length,
      ok: signals.filter((entry) => entry.status === "ok").length
    },
    signals,
    metrics
  };
}

function proactivePretestStratum(userId) {
  const pretestUnitId = `${proactiveStudyConfig.chapterId}-pre`;
  const expectedEntries = Array.from(mathIndexesForUser(userId).assessmentIndex.values())
    .filter((entry) => (
      entry.chapterId === proactiveStudyConfig.chapterId
      && entry.phase === "pre"
      && entry.unitId === pretestUnitId
      && assignedAssessmentEntry(entry,userId)
    ));
  const basis = "server_scored_objective_items";
  if (!expectedEntries.length) {
    return { ready: false, stratum: "unstratified", basis };
  }
  const expectedIds = new Set(expectedEntries.map((entry) => entry.question.id));
  const latest = new Map();
  db.getQuizResultsByUser(userId, 500).forEach((row) => {
    if (
      row.chapter_id === proactiveStudyConfig.chapterId
      && row.phase === "pre"
      && row.unit_id === pretestUnitId
      && expectedIds.has(row.question_id)
      && !latest.has(row.question_id)
    ) {
      latest.set(row.question_id, row);
    }
  });
  if (latest.size < expectedIds.size) {
    return {
      ready: false,
      stratum: "unstratified",
      submitted: latest.size,
      expected: expectedIds.size,
      basis
    };
  }
  const objectiveIds = new Set(
    expectedEntries
      .filter((entry) => entry.question.type !== "short_answer")
      .map((entry) => entry.question.id)
  );
  const scored = Array.from(latest.values())
    .filter((row) => (
      objectiveIds.has(row.question_id)
      && Number(row.is_correct) >= 0
      && Number(row.max_score || 0) > 0
    ));
  const earned = scored.reduce((sum, row) => sum + Number(row.score || 0), 0);
  const possible = scored.reduce((sum, row) => sum + Number(row.max_score || 0), 0);
  const accuracy = possible > 0 ? earned / possible : null;
  return {
    ready: true,
    stratum: accuracy !== null && accuracy >= 0.6 ? "pre-high" : "pre-low",
    accuracy,
    submitted: latest.size,
    expected: expectedIds.size,
    stratificationQuestions: objectiveIds.size,
    earned,
    possible,
    basis
  };
}

function proactiveAssessmentCompletion(userId, phase = "") {
  const normalizedPhase = boundedLearningText(phase, 40).toLowerCase();
  const unitId = `${proactiveStudyConfig.chapterId}-${normalizedPhase}`;
  const expectedEntries = Array.from(assessmentIndex.values())
    .filter((entry) => (
      entry.chapterId === proactiveStudyConfig.chapterId
      && entry.phase === normalizedPhase
      && entry.unitId === unitId
      && assignedAssessmentEntry(entry,userId)
    ));
  if (!expectedEntries.length) {
    return {
      ready: false,
      phase: normalizedPhase,
      unitId,
      submitted: 0,
      expected: 0,
      completedAt: ""
    };
  }
  const expectedIds = new Set(
    expectedEntries.map((entry) => entry.question.id)
  );
  const latest = new Map();
  db.getQuizResultsByUser(userId, 500).forEach((row) => {
    if (
      row.chapter_id === proactiveStudyConfig.chapterId
      && row.phase === normalizedPhase
      && row.unit_id === unitId
      && expectedIds.has(row.question_id)
      && !latest.has(row.question_id)
    ) {
      latest.set(row.question_id, row);
    }
  });
  const completedAt = Array.from(latest.values())
    .map((row) => row.created_at || "")
    .filter(Boolean)
    .sort()
    .at(-1) || "";
  return {
    ready: latest.size >= expectedIds.size,
    phase: normalizedPhase,
    unitId,
    submitted: latest.size,
    expected: expectedIds.size,
    completedAt
  };
}

function publicProactiveOutcomeSession(session = null) {
  if (!session) return null;
  return {
    id: session.id,
    stageId: session.stage,
    status: session.status,
    startedAt: session.started_at || "",
    endedAt: session.ended_at || "",
    learningGeneration: Number(session.learning_generation || 1),
    instrumentVersion: session.instrument_version || "",
    protocolFingerprint: session.protocol_fingerprint || "",
    withdrawalReason: session.withdrawal_reason || "",
    pausedAt: session.paused_at || "",
    pauseCount: Number(session.pause_count || 0),
    pausedDurationMs: Number(session.paused_duration_ms || 0),
    responses: session.status === "active"
      ? parseStoredJson(session.draft_response_json || "{}", {})
      : {}
  };
}

const proactiveOutcomeAnswerKeyCache = new Map();

function proactiveOutcomeAnswerKey(stageId = "", instrument = proactiveOutcomes) {
  const cacheKey = `${instrument.version}:${stageId}`;
  if (proactiveOutcomeAnswerKeyCache.has(cacheKey)) {
    return proactiveOutcomeAnswerKeyCache.get(cacheKey);
  }
  const stage = instrument.publicStage(stageId);
  const answers = {};
  if (stage?.items?.length) {
    const baseline = Object.fromEntries(
      stage.items.map((item) => [item.id, item.options?.[0]?.value || ""])
    );
    stage.items.forEach((item) => {
      const correctOption = (item.options || []).find((option) => {
        const graded = instrument.grade(stageId, {
          ...baseline,
          [item.id]: option.value
        });
        return graded?.results?.find((result) => result.itemId === item.id)?.correct === true;
      });
      if (correctOption) answers[item.id] = correctOption.value;
    });
  }
  proactiveOutcomeAnswerKeyCache.set(cacheKey, answers);
  return answers;
}

function proactiveOutcomeReview(stageId, attempt, answersReleased) {
  if (!attempt) return null;
  const instrument = outcomeRegistry.forVersion(attempt.instrument_version || "");
  const stage = instrument?.publicStage(stageId);
  if (!stage) return {
    unavailable: true,
    reason: "该记录的原题库版本暂不可用，不能用当前题目解释旧作答。",
    instrumentVersion: attempt.instrument_version || "",
    items: []
  };
  const responses = parseStoredJson(attempt.response_json || "{}", {});
  const resultRows = parseStoredJson(attempt.item_results_json || "[]", []);
  const resultByItem = new Map(
    (Array.isArray(resultRows) ? resultRows : []).map((row) => [row.itemId, row])
  );
  const answerKey = answersReleased ? proactiveOutcomeAnswerKey(stageId, instrument) : {};
  return {
    instrumentVersion: instrument.version,
    answersReleased,
    submittedAt: attempt.submitted_at || "",
    ...(answersReleased
      ? {
          score: attempt.score == null ? null : Number(attempt.score),
          maxScore: Number(attempt.max_score || 0),
          accuracy: attempt.accuracy == null ? null : Number(attempt.accuracy),
          complete: attempt.score_complete !== 0 && attempt.score != null
        }
      : {}),
    items: stage.items.map((item) => {
      const response = String(responses[item.id] || "");
      const responseOption = item.options.find((option) => option.value === response || (response === 'skip' && option.value === '__skip__'));
      const result = resultByItem.get(item.id) || null;
      const correctOption = answersReleased ? String(answerKey[item.id] || "") : "";
      const correctOptionEntry = answersReleased
        ? item.options.find((option) => option.value === correctOption)
        : null;
      return {
        id: item.id,
        constructId: item.constructId,
        prompt: item.prompt,
        options: item.options,
        ...(item.figure ? { figure: item.figure } : {}),
        response,
        responseLabel: responseOption?.label || "未作答",
        ...(answersReleased
          ? {
              isCorrect: typeof result?.correct === 'boolean' ? result.correct : null,
              correctOption,
              correctOptionLabel: correctOptionEntry?.label || "",
              explanation: instrument.explanation?.(stageId,item.id) || ""
            }
          : {})
      };
    })
  };
}

function studyFinalFeedback(userId) {
  const state = proactiveOutcomeState(userId, proactiveStudyConfig.chapterId);
  if (!rehearsal.is(threeArmStudy.get(userId))&&!state.answerReviewReleased) return { available: false, reason: state.answerReviewPolicy };
  const run = threeArmStudy.get(userId);
  if (!run) return { available: false, reason: "当前没有三组学习轮次。" };
  const bank = mathInstruments.forVersion(mathVersionFor(userId));
  if (!bank) throw Object.assign(new Error("本轮原题库版本暂不可用，原作答已保留。"), { status: 409 });
  const order = run.assessmentOrder || "XY";
  const rows = db.getQuizResultsByUser(userId);
  const phases = ["pre", "post"].map((phase) => {
    const questions = bank.questions(phase, order[phase === "pre" ? 0 : 1]);
    return {
      phase,
      label: phase === "pre" ? "知识前测" : "结业后测",
      items: questions.map((q) => {
        const row = rows.find((r) => r.phase === phase && r.question_id === q.id);
        if (!row) return { id: q.id, submitted: false };
        const correctValues = Array.isArray(q.answer) ? q.answer : [q.answer];
        const correctOption = (q.options || []).filter((option) => correctValues.includes(option.value));
        return {
          id: q.id, submitted: true, prompt: q.question,
          ...(q.figure ? { figure: q.figure } : {}),
          response: ['unanswered','__unanswered__'].includes(row.response) ? '交卷时留空' :
            correctValues.length && q.options?.find(option => option.value === row.response)?.label || row.response || "",
          correctAnswer: q.type === "short_answer" ? q.analysis || q.referenceAnswer || "" : correctOption.map((option) => option.label).join("、"),
          explanation: q.analysis || "",
          correct: row.is_correct == null ? null : [0, 1].includes(Number(row.is_correct)) ? Number(row.is_correct) === 1 : null,
          ...(q.type === "short_answer" ? { rubric: q.rubric || [] } : {})
        };
      })
    };
  });
  return { available: true, phases, delayed: state.stages.filter((stage) => ["retention", "transfer"].includes(stage.id)).map((stage) => ({ id: stage.id, label: stage.label, review: stage.review })) };
}

function proactiveOutcomeState(
  userId,
  chapterId,
  now = Date.now()
) {
  const managed = chapterId === proactiveStudyConfig.chapterId
    && proactiveOutcomes.chapterId === proactiveStudyConfig.chapterId;
  const participation = managed
    ? proactiveParticipationForUser(userId)
    : null;
  const assignment = managed ? proactiveAssignmentForUser(userId) : null;
  const posttest = managed
    ? proactiveAssessmentCompletion(userId, "post")
    : { ready: false, completedAt: "", submitted: 0, expected: 0 };
  const outcomeRun=threeArmStudy.get(userId),firstClock=firstSession.project(outcomeRun,now);
  const timedOutMissingPost=Boolean(outcomeRun?.regulationVersion&&firstClock?.enforce&&firstClock.expired&&!posttest.ready);
  const followupEligible=rehearsal.is(outcomeRun)||posttest.ready||timedOutMissingPost;
  const postCompletedAt = Date.parse(timedOutMissingPost?firstClock.deadlineAt:posttest.completedAt||'');
  const isThreeArm=Boolean(outcomeRun),followupDelay=optionOrder.enabled(outcomeRun)?followupSchedule.unlockAfterHours:proactiveRetentionDelayHours;
  const followupAnchor={kind:timedOutMissingPost?'first_session_deadline_after_time_limit':'posttest_completed',at:Number.isFinite(postCompletedAt)?new Date(postCompletedAt).toISOString():null,posttestMissing:!posttest.ready};
  if(timedOutMissingPost)threeArmStudy.record(userId,'followup_anchor','once',followupAnchor);
  const retentionUnlockAt = rehearsal.is(outcomeRun)?0:Number.isFinite(postCompletedAt)
    ? postCompletedAt + followupDelay * 60 * 60 * 1000
    : NaN;
  const retentionCloseAt = !optionOrder.enabled(outcomeRun) && proactiveRetentionCloseHours !== null && Number.isFinite(postCompletedAt)
    ? postCompletedAt + proactiveRetentionCloseHours * 60 * 60 * 1000
    : NaN;

  if (managed && Number.isFinite(retentionCloseAt) && now >= retentionCloseAt) {
    const retentionSession = db.getProactiveOutcomeSession(
      userId,
      proactiveStudyConfig.experimentId,
      "retention"
    );
    if (retentionSession?.status === "active") {
      db.expireProactiveOutcomeSession({
        userId,
        sessionId: retentionSession.id,
        reason: "retention_window_expired",
        endedAt: new Date(retentionCloseAt).toISOString()
      });
    }
  }
  const attempts = managed
    ? db.listProactiveOutcomeAttempts(
        userId,
        proactiveStudyConfig.experimentId
      )
    : [];
  const sessions = managed
    ? db.listProactiveOutcomeSessions(
        userId,
        proactiveStudyConfig.experimentId
      )
    : [];
  const attemptByStage = new Map(
    attempts.map((attempt) => [attempt.stage, attempt])
  );
  const sessionByStage = new Map(
    sessions.map((session) => [session.stage, session])
  );
  const activeSession = sessions.find(
    (session) => session.status === "active"
  ) || null;
  const terminalSessionStatuses = new Set([
    "submitted",
    "skipped",
    "withdrawn",
    "expired"
  ]);
  const stageTerminal = (stageId) => (
    attemptByStage.has(stageId)
    || terminalSessionStatuses.has(sessionByStage.get(stageId)?.status)
  );
  const frozenRun=threeArmStudy.get(userId);
  const frozenOutcomeVersion=frozenRun?.delayedVersion||frozenRun?.runtimeManifest?.proactiveDefinition?.outcomeInstrumentVersion||(chapterId==='V14-C1'?mathInstruments.delayedVersion(mathVersionFor(userId)):proactiveOutcomes.version);
  const priorVersion = sessions[0]?.instrument_version || attempts[0]?.instrument_version || frozenOutcomeVersion;
  const priorWorkflow=priorVersion?outcomeRegistry.forVersion(priorVersion):null;
  const legacyPostWithoutVersion=!priorVersion&&!posttest.ready&&proactiveOutcomes.version==='functions-limits-delayed-r10'
    &&db.getQuizResultsByUser(userId,500).some(row=>row.chapter_id===chapterId&&row.phase==='post'&&!/^fl-r10-post-/.test(row.question_id||''));
  const versionUnavailable=Boolean(priorVersion&&!priorWorkflow)||legacyPostWithoutVersion;
  const workflow = priorWorkflow || proactiveOutcomes;
  const transferComplete = workflow.stageIds
    .filter((stageId) => stageId !== "retention").every(stageTerminal);
  const followupRequired = Boolean(frozenRun?.regulationVersion && threeArmStudy.surveyItems(userId, 'followup').length);
  const answerReviewReleased = researchFeedback.finalFeedbackOpen({
    outcomesTerminal: workflow.stageIds.every(stageTerminal),
    studyRun: frozenRun,
    regulationStatus: frozenRun?.regulationVersion ? regulationTransfer.completionStatus(userId) : "",
    judgmentStatus: frozenRun && !frozenRun.regulationVersion ? threeArmStudy.judgmentState(userId).status : "",
    followupRequired: followupRequired && !rehearsal.is(frozenRun)
  });
  const reminderHistory = managed
    ? db.proactiveRetentionReminderHistory(
        userId,
        proactiveStudyConfig.experimentId
      )
    : [];
  const shownReminderHours = new Set(
    reminderHistory
      .filter((row) => row.action === "shown")
      .map((row) => Number(row.milestoneHours))
      .filter(Number.isFinite)
  );
  const elapsedRetentionHours = Number.isFinite(postCompletedAt)
    ? Math.max(0, (now - postCompletedAt) / (60 * 60 * 1000))
    : 0;
  // The three-arm study starts with retention. Other workflows do transfer first.
  const retentionPrerequisitesMet = isThreeArm || transferComplete;
  const dueReminderHours = retentionPrerequisitesMet
    && Number.isFinite(retentionUnlockAt)
    && now >= retentionUnlockAt
    && (!Number.isFinite(retentionCloseAt) || now < retentionCloseAt)
    && !stageTerminal("retention")
    ? proactiveRetentionReminderHours.filter((hours) => (
        elapsedRetentionHours >= hours && !shownReminderHours.has(hours)
      ))
    : [];
  const nextReminderHours = proactiveRetentionReminderHours.find(
    (hours) => hours > elapsedRetentionHours && !shownReminderHours.has(hours)
  );
  const retentionWindowStatus = !followupEligible
    ? "not_scheduled"
    : stageTerminal("retention")
      ? attemptByStage.has("retention") ? "completed" : sessionByStage.get("retention")?.status || "closed"
      : Number.isFinite(retentionCloseAt) && now >= retentionCloseAt
        ? "expired"
        : Number.isFinite(retentionUnlockAt) && now < retentionUnlockAt
          ? "waiting"
          : retentionPrerequisitesMet
            ? "open"
            : "waiting_for_transfer";

  const stages = workflow.stageIds.map((stageId) => {
    const attempt = attemptByStage.get(stageId) || null;
    const session = sessionByStage.get(stageId) || null;
    const instrumentVersion = attempt
      ? attempt.instrument_version || ""
      : session ? session.instrument_version || "" : workflow.version;
    const stageInstrument = outcomeRegistry.forVersion(instrumentVersion);
    const instrument = stageInstrument?.publicStage(stageId) || workflow.publicStage(stageId);
    let status = "locked";
    let reason = "完成章后测后开放。";
    let unlockAt = "";
    if (attempt || session?.status === "submitted") {
      status = "submitted";
      reason = answerReviewReleased
        ? "已提交；现在可以回看对错、正确答案和总分。"
        : "已提交；可以回看自己的作答，全部测量完成后统一开放对错和答案。";
    } else if (["skipped", "withdrawn", "expired"].includes(session?.status)) {
      status = session.status;
      reason = session.status === "skipped"
        ? "已永久跳过本阶段；缺失原因已记录，后续阶段仍可继续。"
        : session.status === "expired"
          ? "本阶段已超过作答窗口；超窗状态已记录。"
          : "已随研究退出结束本阶段；该失访状态会保留在研究记录中。";
    } else if (session?.status === "active") {
      status = "active";
      reason = session.paused_at
        ? "本阶段已暂时离开；作答草稿已保留，继续时恢复同一会话。"
        : "测量进行中；刷新或换设备后会继续同一会话。";
    } else if (activeSession) {
      reason = "请先完成或退出当前正在进行的独立测量。";
    } else if (participation?.status === "withdrawn") {
      reason = "你已退出本章研究；课程与主动提问仍可继续使用。";
    } else if (!rehearsal.is(outcomeRun)&&participation?.status !== "enrolled") {
      reason = "加入本章研究并完成章前测后开放。";
    } else if (!rehearsal.is(outcomeRun)&&!assignment) {
      reason = "完成章前测并进入本章实验后开放。";
    } else if (!followupEligible) {
      reason = "完成章后测后开放。";
    } else if (
      stageId === "representation_transfer"
      && !stageTerminal("near_transfer")
    ) {
      reason = "完成或明确跳过近迁移测量后按路径开放。";
    } else if(isThreeArm && now < retentionUnlockAt){
      unlockAt=new Date(retentionUnlockAt).toISOString();reason=`后测提交满 ${followupDelay} 小时后开放延迟概念检测与近迁移。`;
    } else if(isThreeArm && !rehearsal.is(outcomeRun) && stageId==='transfer'&&!stageTerminal('retention')){
      reason='先完成独立保持测验，再进入迁移测验。';
    } else if (stageId === "retention" && !transferComplete && !isThreeArm) {
      reason = "完成或明确跳过两项迁移测量后进入延迟保持阶段。";
    } else if (
      stageId === "retention"
      && Number.isFinite(retentionUnlockAt)
      && now < retentionUnlockAt
    ) {
      unlockAt = new Date(retentionUnlockAt).toISOString();
      reason = proactiveRetentionCloseHours === null
        ? `章后测提交满${proactiveRetentionDelayHours}小时后开放，开放后不设截止时间。`
        : "将在延迟窗口结束后开放。";
    } else if (
      stageId === "retention"
      && Number.isFinite(retentionCloseAt)
      && now >= retentionCloseAt
    ) {
      status = "expired";
      reason = "延迟保持测量已超过作答窗口；超窗状态已记录。";
    } else {
      status = "available";
      reason = "可独立作答；本阶段不提供知点提示、路径建议或即时反馈。"
        + (stageId === "retention" && proactiveRetentionCloseHours === null ? "开放后不设截止时间。" : "");
    }
    if (versionUnavailable || (!stageInstrument && ["active", "available"].includes(status))) {
      status = "locked";
      reason = "该会话的题库版本暂不可用，请联系管理员恢复原版本；已有草稿不会被替换。";
    }
    return {
      instrumentVersion,
      id: instrument.id,
      label: optionOrder.enabled(outcomeRun)&&stageId==='retention'?'延迟概念检测':instrument.label,
      purpose: instrument.purpose,
      itemCount: instrument.itemCount,
      agentAssistanceAllowed: false,
      feedbackPolicy: instrument.feedbackPolicy,
      status,
      reason,
      unlockAt: stageId === "retention" && Number.isFinite(retentionUnlockAt) ? new Date(retentionUnlockAt).toISOString() : unlockAt,
      closeAt: stageId === "retention" && Number.isFinite(retentionCloseAt)
        ? new Date(retentionCloseAt).toISOString()
        : "",
      windowStatus: stageId === "retention" ? retentionWindowStatus : "",
      sessionId: session?.id || "",
      startedAt: session?.started_at || "",
      submittedAt: attempt?.submitted_at || "",
      endedAt: session?.ended_at || "",
      withdrawalReason: session?.withdrawal_reason || "",
      review: attempt
        ? proactiveOutcomeReview(stageId, attempt, answerReviewReleased)
        : null,
      ...(["available", "active"].includes(status)
        ? { items: instrument.items.map(item=>optionOrder.project(outcomeRun,item)) }
        : {})
    };
  });
  return {
    managed,
    chapterId,
    followupAnchor,
    ...(optionOrder.enabled(outcomeRun)&&Number.isFinite(postCompletedAt)?{followupTiming:{
      ...followupSchedule,hoursSincePosttest:Math.max(0,(now-postCompletedAt)/3600000),
      afterWindow:now-postCompletedAt>followupSchedule.windowEndHours*3600000}}:{}),
    instrumentVersion: versionUnavailable ? (priorVersion || null) : workflow.version,
    versionUnavailable,
    protocolFingerprint: proactiveProtocolFingerprint,
    retentionDelayHours: followupDelay,
    retentionCloseHours: proactiveRetentionCloseHours,
    retentionReminderHours: proactiveRetentionReminderHours,
    retentionWindow: {
      status: retentionWindowStatus,
      // The client must not trust its own clock for a countdown: devices drift,
      // and the retention deadline is a measurement-protection boundary. Send the
      // server's own "now" so the page can derive a one-shot offset and keep the
      // server as the sole authority on whether a window is open.
      serverNow: new Date(now).toISOString(),
      unlockAt: Number.isFinite(retentionUnlockAt)
        ? new Date(retentionUnlockAt).toISOString()
        : "",
      closeAt: Number.isFinite(retentionCloseAt)
        ? new Date(retentionCloseAt).toISOString()
        : "",
      closePolicy: Number.isFinite(retentionCloseAt) ? "fixed" : "open-ended",
      // Countdown target, in ms. null means "no countdown applies" — the window is
      // not scheduled yet, has already ended, or is open with no deadline.
      remainingMs: (() => {
        if (["completed", "closed", "expired", "not_scheduled", "waiting_for_transfer"]
          .includes(retentionWindowStatus)) return null;
        if (retentionWindowStatus === "waiting") {
          return Number.isFinite(retentionUnlockAt) ? Math.max(0, retentionUnlockAt - now) : null;
        }
        if (retentionWindowStatus === "open") {
          return Number.isFinite(retentionCloseAt) ? Math.max(0, retentionCloseAt - now) : null;
        }
        return null;
      })(),
      windowVersion: "retention-v1",
      dueReminderHours,
      nextReminderHours: Number.isFinite(nextReminderHours)
        ? nextReminderHours
        : null,
      reminders: reminderHistory
    },
    posttest,
    participation: publicProactiveParticipation(participation),
    assignmentPending: Boolean(
      managed
      && participation?.status === "enrolled"
      && !assignment
    ),
    activeSession: publicProactiveOutcomeSession(activeSession),
    agentAssistanceBlocked: Boolean(activeSession),
    answerReviewReleased,
    answerReviewPolicy: followupRequired
      ? "完成保持、近迁移和调节任务，再提交随访问卷，就可以查看独立测量反馈。"
      : "独立测量和最后的调节任务结束后统一开放已提交阶段的对错和正确答案。",
    stages
  };
}

function closeProactiveSupportForOutcomeSession(userId, startedAt) {
  supportCycles.cancel(userId,db.currentLearningGeneration(userId),"measurement_started");
  const closedInterventions = db.closeOpenProactiveInterventionsForUser({
    userId,
    experimentId: proactiveStudyConfig.experimentId,
    resolution: "measurement_started",
    resolvedAt: startedAt,
    followupOutcome: {
      outcome: "measurement_started",
      startedAt
    }
  });
  let closedLifecycleEpisodes = 0;
  db.listProactivePolicyStates(
    userId,
    proactiveStudyConfig.experimentId
  ).forEach((row) => {
    if (row.scope_key === proactiveGlobalScopeKey) return;
    const lifecycleState = proactivePolicy.lifecycle.normalize(
      parseStoredJson(row.lifecycle_json || "{}", {})
    );
    if (![
      "accepted_pending_response",
      "awaiting_independent_attempt"
    ].includes(lifecycleState.phase)) return;
    closedLifecycleEpisodes += 1;
    db.upsertProactivePolicyState(proactivePolicyStateRecord(row, {
      userId,
      scopeKey: row.scope_key,
      updatedAt: startedAt,
      lastReasonCode: "measurement_started",
      currentLevel: "L0",
      lifecycle: {
        ...lifecycleState,
        phase: "closed",
        supportLevel: "L0",
        activeAction: "",
        activeDecisionId: "",
        activeInterventionId: "",
        reasonCode: "measurement_started",
        lastOutcome: "measurement_started",
        lastOutcomeAt: startedAt
      }
    }));
  });
  return { closedInterventions, closedLifecycleEpisodes };
}

function closeProactiveSupportForStudyWithdrawal(userId, withdrawnAt) {
  abortAssistantRequestsForWithdrawal(userId);
  supportCycles.cancel(userId,db.currentLearningGeneration(userId),"study_withdrawn");
  for(const task of agentRuntime.state(userId,db.currentLearningGeneration(userId)).tasks.filter(t=>['queued','ready'].includes(t.status)))agentRuntime.settle(task.id,userId,'cancelled','study_withdrawn');
  const closedInterventions = db.closeOpenProactiveInterventionsForUser({
    userId,
    experimentId: proactiveStudyConfig.experimentId,
    resolution: "study_withdrawn",
    resolvedAt: withdrawnAt,
    followupOutcome: {
      outcome: "study_withdrawn",
      withdrawnAt
    }
  });
  let closedLifecycleEpisodes = 0;
  db.listProactivePolicyStates(
    userId,
    proactiveStudyConfig.experimentId
  ).forEach((row) => {
    if (row.scope_key === proactiveGlobalScopeKey) return;
    const lifecycleState = proactivePolicy.lifecycle.normalize(
      parseStoredJson(row.lifecycle_json || "{}", {})
    );
    const lifecycleActive = [
      "accepted_pending_response",
      "awaiting_independent_attempt"
    ].includes(lifecycleState.phase);
    if (lifecycleActive) closedLifecycleEpisodes += 1;
    db.upsertProactivePolicyState(proactivePolicyStateRecord(row, {
      userId,
      scopeKey: row.scope_key,
      updatedAt: withdrawnAt,
      lastReasonCode: "study_withdrawn",
      currentLevel: lifecycleActive ? "L0" : row.current_level || "L0",
      pendingCandidateKind: "",
      pendingCandidateAt: "",
      pendingCandidateExpiresAt: "",
      pendingEvidence: {},
      lifecycle: lifecycleActive
        ? {
            ...lifecycleState,
            phase: "closed",
            supportLevel: "L0",
            activeAction: "",
            activeDecisionId: "",
            activeInterventionId: "",
            reasonCode: "study_withdrawn",
            lastOutcome: "study_withdrawn",
            lastOutcomeAt: withdrawnAt
          }
        : lifecycleState
    }));
  });
  const withdrawnOutcomeSessions = db
    .withdrawActiveProactiveOutcomeSessionsForUser({
      userId,
      experimentId: proactiveStudyConfig.experimentId,
      reason: "consent_withdrawal",
      endedAt: withdrawnAt
    });
  return {
    closedInterventions,
    closedLifecycleEpisodes,
    withdrawnOutcomeSessions
  };
}

function activeProactiveOutcomeSession(userId) {
  return db.getActiveProactiveOutcomeSession(
    userId,
    proactiveStudyConfig.experimentId
  );
}

function rejectAgentAssistanceDuringOutcome(res, userId, { completingCheck=false, checkRoute=false }={}) {
  if(rejectFirstSessionClosed(res,userId))return true;
  if(regulationTransfer.protects(userId)){sendJson(res,409,{ok:false,code:'regulation_transfer_protected',message:'调节任务进行中，请在任务内使用规定的固定线索。'});return true;}
  if(!completingCheck && supportCycles.protects(userId,db.currentLearningGeneration(userId))) {
    sendJson(res,409,{ok:false,code:"support_cycle_check_protected",message:"独立检查进行中，请先完成或跳过，期间暂停学习帮助。"});return true;
  }
  if(!checkRoute && db.listProactivePolicyStates(userId,proactiveStudyConfig.experimentId).some(hasPendingProactiveCheck)) {
    sendJson(res,409,{ok:false,code:"independent_check_in_progress",message:"请先完成或暂不检查已有的独立题，再继续使用学习帮助。"});return true;
  }
  if (researchSitesHttp.store.protects(userId) || studyWorkbench.protects(userId) || mainLearningStudy.protects(userId) || mainLearningStudy.manages(userId)) {
    sendJson(res, 409, { ok: false, code: "common_probe_protected", message: "共同探针作答期间暂不提供助教解答，请完成或跳过当前题目。" });
    return true;
  }
  const session = activeProactiveOutcomeSession(userId);
  if (!session) return false;
  sendJson(res, 409, {
    ok: false,
    code: "proactive_outcome_session_active",
    message: "独立测量进行中，知点、主动提示和路径建议暂时关闭。",
    session: publicProactiveOutcomeSession(session)
  });
  return true;
}

function proactiveAssignmentForUser(userId) {
  const run=threeArmStudy.get(userId);
  if(run){if(!rehearsal.is(run)&&!proactivePretestStratum(userId).ready)return null;return {user_id:userId,experiment_id:proactiveStudyConfig.experimentId,condition:proactiveStudyConfig.displayArms.includes('treatment_full')?'treatment_full':proactiveStudyConfig.displayArms[0],assignment_digest:run.id,assigned_at:run.createdAt,stratum:'three_arm_'+run.arm,assignment_basis:run.studyId,protocol_fingerprint:proactiveProtocolFingerprint};}
  const pilot=learnerEnrollment(userId);
  if(pilot&&pilot.status==='active'&&pilot.generation===db.currentLearningGeneration(userId)&&pilot.arm){
    if(!proactivePretestStratum(userId).ready)return null;
    const condition=pilot.arm==='control'?'control':proactiveStudyConfig.displayArms[0];
    return {user_id:userId,experiment_id:proactiveStudyConfig.experimentId,condition,assignment_digest:pilot.id,
      assigned_at:pilot.allocatedAt,stratum:'pilot_random_10_10',assignment_basis:learnerDesign,protocol_fingerprint:proactiveProtocolFingerprint};
  }
  const participation = proactiveParticipationForUser(userId);
  if (participation?.status !== "enrolled") return null;
  const existing = db.getExperimentAssignment(userId, proactiveStudyConfig.experimentId);
  const pretest = proactivePretestStratum(userId);
  if (
    existing
    && !["", "unassigned", "unstratified"].includes(String(existing.stratum || ""))
  ) {
    return existing;
  }
  if (!proactiveStudyConfig.assignmentReady) return null;
  if (!pretest.ready) return null;
  const assignmentCounts = proactiveStudyConfig.assignmentStrategy === "stratified-balanced"
    ? db.proactiveAssignmentCountsByStratum(
        proactiveStudyConfig.experimentId,
        pretest.stratum
      )
    : {};
  const proposed = proactivePolicy.createAssignment({
    userId,
    config: proactiveStudyConfig,
    stratum: pretest.stratum,
    assignmentCounts,
    assignedAt: nowIso()
  });
  const assigned = existing
    ? db.finalizeExperimentAssignment(proposed)
    : db.getOrCreateExperimentAssignment(proposed);
  db.saveNow();
  return assigned;
}

function proactiveGlobalPreference(userId) {
  const row = db.getProactivePolicyState(
    userId,
    proactiveStudyConfig.experimentId,
    proactiveGlobalScopeKey
  );
  const preference = String(row?.student_preference || "standard");
  return proactiveStudentPreferences.has(preference) ? preference : "standard";
}

function proactiveScopePreference(userId, scopeKey = "") {
  if (!scopeKey || scopeKey === proactiveGlobalScopeKey) return "standard";
  const row = db.getProactivePolicyState(
    userId,
    proactiveStudyConfig.experimentId,
    scopeKey
  );
  const preference = String(row?.scope_preference || "standard");
  return ["standard", "off"].includes(preference) ? preference : "standard";
}

function proactiveStudentPreference(userId, scopeKey = "") {
  const globalPreference = proactiveGlobalPreference(userId);
  if (globalPreference === "off") return "off";
  if (proactiveScopePreference(userId, scopeKey) === "off") return "off";
  return globalPreference === "reduced" ? "reduced" : "standard";
}

function proactiveEventType(row = {}) {
  const payload = row.payload || {};
  return String(payload.eventType || payload.data?.eventType || "");
}

function proactiveEventAt(row = {}) {
  const parsed = Date.parse(row.created_at || "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function currentLecturePage(user, scope, generation = db.currentLearningGeneration(user)) {
  if (!lectureSupport.lecturePage(scope, 1)) return undefined;
  const visit = db.recentInteractionEventsForUnit(user, scope, 800).find(row =>
    Number(row.learning_generation || 1) === generation &&
    ['slide_page_view', 'classroom_surface_enter', 'unit_enter', 'repeat_unit_enter', 'unit_exit'].includes(proactiveEventType(row))
  );
  if (!visit || proactiveEventType(visit) === 'unit_exit') return null;
  const { payload } = visit;
  if (proactiveEventType(visit) !== 'slide_page_view' && (payload.data?.sceneType || payload.sceneType) !== 'slide') return null;
  return lectureSupport.lecturePage(scope, payload.data?.page ?? 1)?.page ?? null;
}

function refreshLectureHelp(user, scope, generation) {
  const page = currentLecturePage(user, scope, generation);
  if (!page) return;
  supportCycles.leaveLecturePage(user, scope, generation, page);
  const offer = db.getOpenProactiveInterventionForScope(user, proactiveStudyConfig.experimentId, scope, nowIso());
  if (!offer) return;
  const decision = db.getProactiveDecisionForUser(user, offer.decision_id);
  const presentation = parseStoredJson(offer.presentation || '{}', {});
  if (decision?.scene_type === 'slide' && presentation.lecturePage !== page) {
    db.resolveProactiveIntervention({userId:user,decisionId:decision.id,resolution:'ignored',resolvedAt:nowIso(),
      followupOutcome:{outcome:'lecture_page_changed'}});
  }
}

function refreshTaskHelp(user, events) {
  const core=require('./app/shared/core-learning-task');
  const scopes=new Set();
  for(const event of events){
    const {unitId,eventType,data}=event.payload||{};
    if(event.type!=='interaction'||!core.originalScenes[unitId])continue;
    if(eventType==='courseware_stage_enter'||core.verifyOriginalEvent(unitId,data,eventType)?.correct)scopes.add(unitId);
  }
  for(const scope of scopes){
    const generation=db.currentLearningGeneration(user);
    const rows=db.coreLearningTaskSubmissionRows(user,scope,{includePractice:true});
    const last=rows.findLast(({eventType,data})=>eventType==='courseware_stage_enter'&&core.validStage(scope,data?.stageId)
      ||core.verifyOriginalEvent(scope,data,eventType)?.kind==='attempt');
    if(!last)continue;
    const result=core.verifyOriginalEvent(scope,last.data,last.eventType);
    const stage=result?.completionStage||last.data.stageId;
    const passed=result?.correct===true;
    supportCycles.leaveTaskStage(user,scope,generation,stage,passed);
    const offer=db.getOpenProactiveInterventionForScope(user,proactiveStudyConfig.experimentId,scope,nowIso());
    if(!offer)continue;
    const presentation=parseStoredJson(offer.presentation||'{}',{});
    presentation.kind ||= db.getProactiveDecisionForUser(user,offer.decision_id)?.candidate_kind;
    if(!core.helpMatchesStage(scope,presentation,stage,passed)){
      db.resolveProactiveIntervention({userId:user,decisionId:offer.decision_id,resolution:'ignored',resolvedAt:nowIso(),
        followupOutcome:{outcome:passed?'core_step_completed':'stage_changed',stage}});
    }
  }
}

function proactivePendingQuietCandidate(row = {}, now = Date.now()) {
  return proactiveEvidenceAudit.pendingCandidate(row, now);
}

function proactiveParameter(row = {}) {
  const payload = row.payload || {};
  const data = payload.data || {};
  const value = payload.value || data.value || data.state || data.contextRef?.state || {};
  return boundedLearningText(
    value.parameter || value.param || data.parameter || data.param || data.label,
    120
  );
}

function proactiveIndependentAttemptResult(row = {}) {
  const payload = row.payload || {};
  const data = payload.data || {};
  if ((proactiveEventType(row) === "courseware_challenge_result" && data.independent !== true)
    || data.independent === false
    || Number(data.hint_count ?? data.hintCount) > 0
    || Number(data.reset_count ?? data.resetCount) > 0
    || data.error_type === "missed_expression"
    || data.selected_zone === "missed") return null;
  const raw = data.is_correct
    ?? data.isCorrect
    ?? data.correct
    ?? data.success
    ?? data.passed
    ?? data.completed
    ?? data.result;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw > 0;
  const normalized = boundedLearningText(raw, 40).toLowerCase();
  if (["correct", "success", "passed", "pass", "completed", "true"].includes(normalized)) {
    return true;
  }
  if (["incorrect", "failed", "fail", "wrong", "false"].includes(normalized)) {
    return false;
  }
  const score = Number(data.score);
  const maxScore = Number(data.max_score ?? data.maxScore);
  if (Number.isFinite(score) && Number.isFinite(maxScore) && maxScore > 0) {
    return score >= maxScore * 0.6;
  }
  return null;
}

function proactiveConfirmedGapCount(userId, knowledgePointId = "", now = Date.now(), refs = []) {
  if (!knowledgePointId) return {current:0,baseline:0};
  const latest = new Map();
  db.getQuizResultsByUser(userId, 500).forEach((row) => {
    if (
      row.chapter_id !== proactiveStudyConfig.chapterId
      || proactiveEventAt(row) <= 0 || proactiveEventAt(row) > now
      || latest.has(row.question_id)
    ) return;
    latest.set(row.question_id, row);
  });
  let current = 0, baseline=0;
  latest.forEach((row) => {
    if (Number(row.is_correct) !== 0 || row.status==='pending_review') return;
    const entry = assessmentIndex.get(row.question_id);
    const ids = entry?.question?.knowledgePointIds || [];
    if (ids.includes(knowledgePointId)) {
      if(row.phase==='pre')baseline++;
      else if(row.phase==='formative' && now-proactiveEventAt(row)<=30*60*1000){
        current++;
        refs.push({ id: row.id, sourceType: "quiz_result", capturedAt: row.created_at });
      }
    }
  });
  return {current,baseline};
}

function pointDirectExposureEvents(userId, pointId, generation) {
  return [pointId, `${pointId}-formative`].flatMap(unitId => db.recentInteractionEventsForUnit(userId,unitId,2000).filter(row=>{
    const p = row.payload || {}, d=p.data||{};
    return Number(row.learning_generation||1)===generation&&p.eventType==='proactive_surface_visible'
      &&d.qualifiedVisible===true&&['support_content','offer'].includes(d.exposureKind);
  }));
}

function directOpportunityBlock(userId, pointId, generation, opportunity, lifecycleState, now) {
  const dispatch=require('./lib/proactive-policy/intervention-resolution');
  const issued=dispatch.issuedForPoint(db.getDbSync(),{
    userId,scope:pointId,generation,experimentId:proactiveStudyConfig.experimentId
  });
  return dispatch.directOpportunityBlock(issued,opportunity,lifecycleState,now,
    researchControlStore.read(userId)?.profile.cooldownSeconds||60);
}

function proactiveEvidenceForRequest({
  userId,
  resolved,
  signal = {},
  quizAttempt = null,
  policyState = {},
  now = Date.now()
}) {
  const evidenceGeneration=db.currentLearningGeneration(userId);
  const evidenceProfile=researchControlStore.read(userId)?.profile;
  const cautious=(evidenceProfile?.minimumEvidenceFamilies||1)>1;
  const activeScene=resolved.scene?.type || resolved.contextRef?.sceneType || (resolved.isQuiz?'quiz':'slide');
  const minimumDwellSeconds=assistantMinimumDwellSeconds(resolved,activeScene,{cautious});
  const pointId=resolved.unit.knowledgePointId||resolved.unit.id;
  const rows = db.recentInteractionEventsForUnit(userId, resolved.unit.id, 800)
    .filter(row=>Number(row.learning_generation || 1)===evidenceGeneration);
  const pendingQuiet = proactiveEvidenceAudit.pendingForContext(proactivePendingQuietCandidate(policyState, now),{
    unitId:resolved.unit.id,scopeKey:pointId,generation:evidenceGeneration,profileRevision:researchControlStore.read(userId)?.revision||0,
    protocolFingerprint:proactiveProtocolFingerprint
  });
  const lifecycleState = proactivePolicy.lifecycle.normalize(
    parseStoredJson(policyState.lifecycle_json || "{}", {})
  );
  // Struggle that shows up in the courseware rather than in a quiz. Computed once
  // here because both `quiet_dwell` and `representation_switch` gate on it, and
  // two independent computations would be free to drift apart.
  const struggleWindowMs = 5 * 60 * 1000;
  const struggleRows = rows.filter((row) => {
    const at = proactiveEventAt(row);
    return at > 0 && at <= now && now - at <= struggleWindowMs;
  });
  const coursewareParameterCommits = struggleRows.filter(
    (row) => proactiveEventType(row) === "parameter_commit"
      && require("./lib/courseware-semantics").parameterRelevant(resolved.unit.knowledgePointId||resolved.unit.id,proactiveParameter(row))
  ).length;
  let coursewareAttemptCount = 0;
  let coursewareAttemptFailures = 0;
  for (const row of struggleRows) {
    if (!["courseware_challenge_result", "courseware_formative_check_submitted"]
      .includes(proactiveEventType(row))) continue;
    const result = proactiveIndependentAttemptResult(row);
    if (typeof result !== "boolean") continue;
    coursewareAttemptCount += 1;
    if (result === false) coursewareAttemptFailures += 1;
  }
  const refs = [];
  const gap=proactiveConfirmedGapCount(userId,pointId,now,refs);
  const families = new Set();
  const evidence = {
    families: [],
    // 每个证据族的强度（0–1）。原来只有"在不在集合里"，没有"多强"——于是必须靠
    // `singleConfirmedResult` 这类特例绕过门槛。现在强度随证据一起传，门槛按强度判。
    familyStrength: {},
    evidenceRefs: refs,
    parameterCommitCount: 0,
    taskProgressSinceFirstCommit: 0,
    confirmedIncorrect: Number(quizAttempt?.incorrect || 0),
    confirmedCorrect: Number(quizAttempt?.correct || 0),
    pendingReview: Number(quizAttempt?.pendingReview || 0),
    questionCount: Number(quizAttempt?.total || 0),
    confirmedGapCount: gap.current,
    historicalBaselineGapCount:gap.baseline,
    dwellSeconds: 0,
    minimumDwellSeconds,
    naturalBoundary: false,
    pendingCandidateValid: pendingQuiet.valid,
    pendingCandidateAt: pendingQuiet.candidateAtIso,
    pendingCandidateExpiresAt: pendingQuiet.expiresAtIso,
    pendingMinimumDwellSeconds:pendingQuiet.valid?Number(pendingQuiet.evidence.minimumDwellSeconds||0):0,
    boundaryEventType: ""
  };
  const commonTarget=mainLearningStudy.latestEvidence(userId,resolved.unit.knowledgePointId||resolved.unit.id);
  const currentTarget=commonTarget?.outcome||commonTarget?.current||commonTarget?.initial;
  evidence.educationalTaskMapped=Boolean(require("./lib/courseware-semantics").definitions[resolved.unit.knowledgePointId||resolved.unit.id]);
  if(currentTarget && Date.parse(currentTarget.at)<=now && now-Date.parse(currentTarget.at)<=30*60*1000){
    evidence.commonProbe={id:currentTarget.id,subSkill:commonTarget.subSkill,correct:currentTarget.correct,independent:currentTarget.independent,serverGraded:true,at:currentTarget.at};
    refs.push({id:currentTarget.id,sourceType:"common_independent_probe",capturedAt:currentTarget.at,subSkill:commonTarget.subSkill});
    if(currentTarget.correct===false){evidence.confirmedGapCount++;families.add("result");}
    if(commonTarget.initial?.correct===false && Date.parse(commonTarget.initial.at)<=now)evidence.recoveryTarget={knowledgePointId:resolved.unit.knowledgePointId||resolved.unit.id,subSkill:commonTarget.subSkill,evidenceScope:"sub_skill",evidenceRef:commonTarget.initial.id};
  }
  if (["quiz_review", "formative_outcome"].includes(signal.kind)) {
    if (evidence.questionCount > 0) families.add("result");
    if (
      signal.kind === "formative_outcome"
      && [
        "accepted_pending_response",
        "awaiting_independent_attempt"
      ].includes(lifecycleState.phase)
    ) {
      families.add("history");
      if (lifecycleState.activeInterventionId) {
        refs.push({
          id: lifecycleState.activeInterventionId,
          sourceType: "proactive_intervention",
          capturedAt: lifecycleState.responseSubmittedAt
            || lifecycleState.acceptedAt
        });
      }
    }
    const currentQuizResults=db.getQuizResultsByUserUnit(userId, resolved.unit.id);
    currentQuizResults.slice(0, 30).forEach((row) => refs.push({
        id: row.id,
        sourceType: "quiz_result",
        capturedAt: row.created_at
      }));
    if(resolved.unit.phase==='formative')evidence.lastFormativeSubmissionAt=Math.max(0,...currentQuizResults.map(proactiveEventAt).filter(at=>at<=now));
    if (resolved.unit.phase==='formative'&&evidence.confirmedIncorrect>0&&Number(evidence.pendingReview||0)===0) {
      // A completed formative submission is a new learning boundary, not a
      // replay of the preceding lesson's practice/check. Use server results
      // and deliveries to give each submission at most one initial offer.
      const submittedAt=evidence.lastFormativeSubmissionAt;
      if(submittedAt>0){
        const prior=db.getDbSync().prepare(`SELECT 1 FROM proactive_decisions WHERE user_id=? AND learning_generation=? AND unit_id=?
          AND candidate_kind IN ('quiz_review','formative_outcome') AND delivery_decision='intervene'
          AND julianday(created_at)>=julianday(?) LIMIT 1`);
        try {
          prior.bind([userId,evidenceGeneration,resolved.unit.id,new Date(submittedAt).toISOString()]);
          evidence.formativeAlreadyDelivered=prior.step();
          evidence.freshFormativeSubmission=!evidence.formativeAlreadyDelivered;
        } finally {prior.free();}
        const discussion=db.getDbSync().prepare(`SELECT 1 FROM learning_assistant_messages
          WHERE user_id=? AND learning_generation=? AND unit_id=? AND quiz_submitted=1
            AND role='user' AND julianday(created_at)>=julianday(?) LIMIT 1`);
        try {
          discussion.bind([userId,evidenceGeneration,resolved.unit.id,new Date(submittedAt).toISOString()]);
          evidence.formativeDiscussionStarted=discussion.step();
        } finally {discussion.free();}
        evidence.naturalBoundary=true;
        evidence.boundaryEventType='formative_submission';
        if(signal.formativeReviewRecheck===true && now-submittedAt<=300000){
          evidence.formativeReviewSeconds=Math.floor((now-submittedAt)/1000);
        }
      }
    }
  }

  const eventEntries = rows.filter(row=>{
    const p=row.payload||{},d=p.data||{};
    if(d.counts_as_student_evidence===false||d.source==='authored_playback'||d.emission_source==='authored_playback')return false;
    if(proactiveEventType(row)==='courseware_exploration_observed' && d.evidence_scope==='core_comparison_v1')
      return Boolean(require('./app/shared/core-learning-task').verifyObservation(pointId,d));
    if(proactiveEventType(row)==='courseware_challenge_result' && d.evidence_scope==='core_task_v1')
      return Boolean(require('./app/shared/core-learning-task').verifyAttempt(pointId,d));
    return true;
  }).map((row) => ({ row, at: proactiveEventAt(row), type: proactiveEventType(row) }));
  const boundaryState = require("./lib/support-boundary").latestBoundary(eventEntries, proactiveNaturalBoundaryEventTypes, now);
  const latestEvent = eventEntries
    .filter((entry) => entry.at > 0 && entry.at <= now && (proactiveNaturalBoundaryEventTypes.has(entry.type)
      || ['unit_enter','repeat_unit_enter','knowledge_scene_select','knowledge_scene_selected','visibility','switch_view','view_change',
        'interactive_input','interactive_drag_start','interactive_drag_end','interactive_scroll','interactive_wheel','parameter_change','answer_select','short_answer_input','knowledge_context_selected','knowledge_question_asked','knowledge_answer_received'].includes(entry.type)))
    .sort((left, right) => right.at - left.at)[0] || null;
  if (latestEvent) {
    evidence.dwellSeconds = Math.max(0, Math.floor((now - latestEvent.at) / 1000));
    if(!evidence.freshFormativeSubmission){
      evidence.naturalBoundary = boundaryState.active;
      evidence.boundaryToken = boundaryState.token;
      evidence.boundaryEventType = evidence.naturalBoundary ? boundaryState.entry.type : "";
    }
  }
  const opportunityRules=require('./lib/proactive-policy/classroom-opportunity-rules');
  const visit=require('./lib/proactive-policy/dwell-evidence').visitEvidence(eventEntries,pointId,activeScene,now);
  const reading=activeScene==='slide' || resolved.unit.type==='slide';
  evidence.sceneType=activeScene;
  evidence.stageId=resolved.isQuiz?resolved.unit.id:(visit?.stageId || (reading?'slide:1':'scene:'+activeScene));
  evidence.activeLearningUnit=Boolean(visit && resolved.unit.type==='knowledge');
  evidence.lastStageFailureAt=visit?.lastStageFailureAt || 0;
  evidence.lastContextChangeAt=Math.max(0,...eventEntries.filter(e=>e.at<=now&&(e.type==='unit_exit'||(e.type==='classroom_surface_enter'&&e.row.payload?.data?.sceneType!==activeScene))).map(e=>e.at));
  const classroomOpportunity=classroomTasks.collect(rows,pointId,now,activeScene||'slide');
  if(classroomOpportunity&&['exploration_reflection','mastery_enrichment','task_difficulty','quiet_dwell'].includes(signal.kind))evidence.classroomOpportunity=classroomOpportunity;
  if(['exploration_reflection','mastery_enrichment'].includes(signal.kind)){
    const laterActivity=classroomOpportunity&&eventEntries.some(e=>e.at>classroomOpportunity.latestAt&&['interactive_input','interactive_drag_start','parameter_change','unit_exit','knowledge_scene_select'].includes(e.type));
    evidence.naturalBoundary=Boolean(classroomOpportunity&&now-classroomOpportunity.latestAt<=60000&&!laterActivity);
    evidence.boundaryEventType=evidence.naturalBoundary?classroomOpportunity.latestType:'';
    const directExposure=pointDirectExposureEvents(userId,pointId,evidenceGeneration);
    evidence.priorPointHelp=supportCycles.hasPointExposure(userId,pointId,evidenceGeneration)||directExposure.length>0;
    if(opportunityRules.isNativeV2(classroomOpportunity)){
      evidence.optionalOpportunityBlock=supportCycles.optionalOpportunityBlock(userId,pointId,evidenceGeneration,classroomOpportunity)
        || directOpportunityBlock(userId,pointId,evidenceGeneration,classroomOpportunity,lifecycleState,now);
    }
    if(classroomOpportunity){families.add('process');if(evidence.naturalBoundary)families.add('task');refs.push(...classroomOpportunity.sources);}
  }
  if(signal.kind === "task_difficulty") {
    const practice=require('./lib/assisted-game-evidence').collect(rows,resolved.unit.knowledgePointId||resolved.unit.id,now,resolved.scene?.type||resolved.contextRef?.sceneType);
    evidence.assistedTaskFailures=practice.failures.length;
    evidence.sceneAttemptFailures=practice.failures.length;
    evidence.sceneAttemptCount=practice.attempts.length;
    evidence.practiceEvidenceScope='server_rechecked_assisted_process_not_mastery';
    const last=practice.latest;
    if (last?.correct===false) {
      const d=last.row.payload.data,stageId=d.stage_id || d.stageId || d.challenge_id || evidence.stageId;
      evidence.practiceOpportunity={verified:true,completed:true,correct:false,latestAt:last.at,stageId,distinctFailures:practice.failures.length,
        conceptualError:['concept_exploration_attempt','assisted_game_attempt'].includes(d.evidence_scope)||Boolean(d.parameters?.task==='reason')};
      evidence.stageId=stageId;evidence.lastStageFailureAt=last.at;
    }
    const laterInput=rows.some(row=>proactiveEventAt(row)>last?.at && ['interactive_input','interactive_drag_start','parameter_change','unit_exit'].includes(proactiveEventType(row)));
    evidence.naturalBoundary=Boolean(last&&!last.correct&&now-last.at<=12000&&!laterInput);
    evidence.boundaryEventType=evidence.naturalBoundary?'courseware_challenge_result':'';
    if(practice.failures.length>=(cautious?2:1)&&evidence.naturalBoundary){families.add('process');families.add('task');}
    for(const entry of practice.failures)refs.push({id:entry.row.id,sourceType:'interaction',eventType:'courseware_challenge_result',capturedAt:entry.row.created_at,assisted:true,serverRechecked:true});
    if(opportunityRules.verifiedTaskError(classroomOpportunity) && (!last || classroomOpportunity.latestAt>=last.at)){
      evidence.stageId=classroomOpportunity.stageId||evidence.stageId; evidence.lastStageFailureAt=classroomOpportunity.latestAt;
      evidence.assistedTaskFailures=Math.max(evidence.assistedTaskFailures,classroomOpportunity.distinctFailures);
      evidence.sceneAttemptFailures=Math.max(evidence.sceneAttemptFailures,classroomOpportunity.distinctFailures);
      const laterAction=eventEntries.some(e=>e.at>classroomOpportunity.latestAt&&(
        ['interactive_input','interactive_drag_start','parameter_change','unit_exit','knowledge_scene_select','classroom_surface_enter'].includes(e.type)
        ||e.type==='courseware_stage_enter'&&e.row.payload?.data?.stageId!==classroomOpportunity.stageId));
      evidence.naturalBoundary=now-classroomOpportunity.latestAt<=24000&&!laterAction;
      evidence.boundaryEventType=evidence.naturalBoundary?classroomOpportunity.latestType:'';
      if(signal.attemptId===classroomOpportunity.attemptId){
        evidence.coreRecovery=opportunityRules.recoveryEvidence(classroomOpportunity,visit,now,
          {stalled:signal.stageRecovery===true,submissionBoundary:evidence.naturalBoundary});
        if(evidence.coreRecovery?.waited){
          evidence.naturalBoundary=true;
          evidence.boundaryEventType='verified_core_stage_pause';
          evidence.dwellSeconds=Math.floor((now-classroomOpportunity.latestAt)/1000);
          families.add('time');
        }
      }
      families.add('process');if(evidence.naturalBoundary)families.add('task');refs.push(...classroomOpportunity.sources);
    }else if(opportunityRules.isNativeV2(classroomOpportunity)&&classroomOpportunity.latestAt>=(last?.at||0)){
      // A newer verified native stage supersedes older practice errors. Don't
      // deliver a stale error invitation just because the older widget grade
      // didn't understand a new kind of correct stage submission.
      evidence.assistedTaskFailures=0;
      evidence.sceneAttemptFailures=0;
      evidence.naturalBoundary=false;
      evidence.boundaryEventType='';
    }else if(last && classroomOpportunity && last.at>classroomOpportunity.latestAt){
      delete evidence.classroomOpportunity;
    }
  }
  if (signal.kind === "quiet_dwell") {
    const coreScene=activeScene==='core'||activeScene===require('./app/shared/core-learning-task').originalScenes[pointId]?.sceneType;
    evidence.coreTaskActivity=coreScene?Boolean(visit?.lastStageFailureAt||visit?.taskActions>=2):null;
    evidence.parameterCommitCount = coursewareParameterCommits;
    evidence.sceneAttemptCount = coursewareAttemptCount;
    evidence.sceneAttemptFailures = coursewareAttemptFailures;
    if(opportunityRules.verifiedTaskError(classroomOpportunity)){
      evidence.sceneAttemptFailures=opportunityRules.isNativeV2(classroomOpportunity)
        ? Math.max(1,classroomOpportunity.distinctFailures) : evidence.sceneAttemptFailures+classroomOpportunity.distinctFailures;
      refs.push(...classroomOpportunity.sources);
    }else if(opportunityRules.isNativeV2(classroomOpportunity)){
      // A single numeric slip (or a recovered stage) is not a difficulty cue
      // even if the quiet-dwell request also sees the raw widget result.
      evidence.sceneAttemptFailures=0;
    }
    if (!signal.boundaryRecheck && !resolved.isQuiz && (evidenceProfile || evidence.activeLearningUnit)) {
      evidence.slideDwellTriggered=false;
      if (visit) {
        const {slideBacktrackFromFailure,slideThrashing,lastSlideActivityAt,lastMicroActivityAt,lastProgressAt}=visit;
        Object.assign(evidence,{slideBacktrackFromFailure,slideThrashing,lastSlideActivityAt,lastProgressEventAt:lastProgressAt,lastMicroEventAt:lastMicroActivityAt});
        const timing=require('./app/shared/proactive-timing');
        const thresholds=timing.thresholds({minimumEvidenceFamilies:cautious?2:1});
        evidence.minimumDwellSeconds=reading?timing.readingThresholdMs(thresholds,visit.slideMetadata&&resolved.unit.slideReadingMetadata?.[visit.page-1],slideBacktrackFromFailure||slideThrashing)/1000:thresholds.dwellThresholdMs/1000;
        const stall=!reading&&evidence.coreTaskActivity!==false&&signal.unproductiveStageDwell===true
          && now-Math.max(lastProgressAt,visit.stageReadingUntil)>=thresholds.unproductiveThresholdMs && now-lastMicroActivityAt>=6000;
        evidence.dwellSeconds=Math.floor((now-(reading?visit.pageEnteredAt:Math.max(visit.stageReadingUntil,stall?lastProgressAt:lastMicroActivityAt)))/1000);
        evidence.slideDwellTriggered=reading && evidence.dwellSeconds>=evidence.minimumDwellSeconds && now-lastSlideActivityAt>=6000;
        evidence.unproductiveStageDwell=stall;
        if (evidence.slideDwellTriggered || stall) {
          const source=reading?visit.anchor:visit.progress;
          evidence.naturalBoundary=true;
          evidence.boundaryEventType=reading?'slide_reading_pause':'unproductive_stage_dwell';
          evidence.boundaryToken=source.row.id+':'+evidence.boundaryEventType;
          if(reading)evidence.slidePage=visit.page;
          families.add('time');families.add('task');
          for (const entry of new Set([source,visit.micro])) refs.push({id:entry.row.id,sourceType:'interaction',eventType:entry.type,capturedAt:entry.row.created_at});
        } else if (reading) evidence.naturalBoundary=false;
      }
    }
    if (signal.boundaryRecheck === true) {
      const boundaryAfterCandidate = pendingQuiet.valid
        && boundaryState.entry
        && evidence.naturalBoundary
        && boundaryState.entry.at >= pendingQuiet.candidateAt;
      evidence.naturalBoundary = Boolean(boundaryAfterCandidate);
      evidence.boundaryEventType = boundaryAfterCandidate ? boundaryState.entry.type : "";
      if (boundaryAfterCandidate) {
        // Retain the original waiting episode, but rebuild need from current
        // results/process. Historical errors must never be copied back as current.
        families.add("time");
        if (evidence.confirmedGapCount > 0) families.add("result");
        if (evidence.sceneAttemptFailures > 0 || coursewareParameterCommits >= 3) families.add("process");
        evidence.dwellSeconds = Math.max(
          0,
          Number(pendingQuiet.evidence.dwellSeconds || 0)
        );
        refs.push({
          id: boundaryState.entry.row.id,
          sourceType: "interaction",
          eventType: boundaryState.entry.type,
          capturedAt: boundaryState.entry.row.created_at
        });
      }
    } else if (
      evidence.dwellSeconds >= evidence.minimumDwellSeconds
    ) {
      families.add("time");
      if (evidence.confirmedGapCount > 0) families.add("result");
      if (evidence.sceneAttemptFailures > 0 || coursewareParameterCommits >= 3) {
        families.add("process");
      }
      if (latestEvent) {
        refs.push({
          id: latestEvent.row.id,
          sourceType: "interaction",
          eventType: latestEvent.type,
          capturedAt: latestEvent.row.created_at
        });
      }
    }
    struggleRows.filter(row => ["parameter_commit", "courseware_challenge_result",
      "courseware_formative_check_submitted"].includes(proactiveEventType(row)))
      .slice(0, 20).forEach(row => refs.push({ id: row.id, sourceType: "interaction",
        eventType: proactiveEventType(row), capturedAt: row.created_at }));
  }

  evidence.signalKind=signal.kind;
  evidence.stageProgressionUnlocked=supportCycles.cycleGate(supportCycles.current(userId,pointId,evidenceGeneration),evidence,signal.kind)==='stage_progression_unlocked';
  evidence.errorFocus=opportunityRules.turnFocus(signal.kind,evidence);
  evidence.distinctFailures=evidence.classroomOpportunity?.distinctFailures ?? evidence.assistedTaskFailures ?? 0;

  // The agent's own decision to change the KIND of activity, not a rung on the
  // scaffold ladder. The route is the only place that knows which activity types a
  // knowledge point offers, so the candidate set and the target are computed here
  // and handed to the policy, which then decides whether acting is justified.
  if (signal.kind === "representation_switch") {
    // 「换一种方式看」的前提是**先试过支架**。
    //
    // 设计文档与客户端注释都写明这条：换表征是给"反复调参/失败之后支架也没解决"
    // 用的，它不是一个先手手段。早先这里无条件 `families.add("history")`，等于把
    // 这条前提删掉了——`representation_switch` 的 requiredEvidenceFamilies 就是
    // ["history","process"]，history 白送，门槛形同虚设。
    //
    // 后果实测得到：换表征能在每个知识点**抢先**占掉唯一的一次干预机会（客户端冷却
    // 10 分钟 > 单个知识点约 5 分钟），L1–L5 支架阶梯永远进不去，干跑人均 6 个决策点
    // 全是换表征，主因子（主动水平）退化成一个水平。
    //
    // "试过支架"用生命周期里真实留下的痕迹判断：答过支架后检查（attemptCount），
    // 或积累过摩擦/成功证据（frictionEvidenceCount / successEvidenceCount）。
    const supportAlreadyTried = Number(lifecycleState.attemptCount || 0) > 0
      || Number(lifecycleState.frictionEvidenceCount || 0) > 0
      || Number(lifecycleState.successEvidenceCount || 0) > 0;
    if (supportAlreadyTried) families.add("history");
    evidence.parameterCommitCount = coursewareParameterCommits;
    evidence.sceneAttemptCount = coursewareAttemptCount;
    evidence.sceneAttemptFailures = coursewareAttemptFailures;
    if (coursewareAttemptFailures > 0 || coursewareParameterCommits >= 3
      || Number(evidence.confirmedGapCount || 0) > 0) {
      families.add("process");
    }
    const point = learningRoute.chapters
      .find((entry) => entry.id === proactiveStudyConfig.chapterId)
      ?.modules.flatMap((module) => module.knowledgePoints || [])
      .find((entry) => entry.id === (resolved.unit.knowledgePointId || resolved.unit.id));
    if (point) {
      // Which activity types has this learner already opened for this knowledge
      // point? Read from the interaction events the platform already records, plus
      // the scene they are in right now.
      const history = [];
      for (const row of rows) {
        const data = row.payload?.data || row.payload || {};
        const sceneType = data.sceneType || data.scene_type || data.selectedSceneType;
        if (sceneType) history.push({ knowledgePointId: point.id, sceneType });
      }
      const currentSceneType = resolved.scene?.type || "";
      if (currentSceneType && currentSceneType !== "knowledge") {
        history.push({ knowledgePointId: point.id, sceneType: currentSceneType });
      }
      const choice = representationChoice.chooseRepresentation({
        knowledgePoint: point,
        experiencedTypes: representationChoice.experiencedTypesFor({
          history, knowledgePointId: point.id
        }),
        masteryLevel: null,
        reviewMode: false
      });
      if (choice) evidence.representationChoice = choice;
    }
  }

  if (signal.kind === "repeated_parameter") {
    const requestedParameter = boundedLearningText(signal.parameter, 120);
    const commits = rows
      .map((row) => ({
        row,
        at: proactiveEventAt(row),
        type: proactiveEventType(row),
        parameter: proactiveParameter(row)
      }))
      .filter((entry) => (
        entry.type === "parameter_commit"
        && require("./lib/courseware-semantics").parameterRelevant(resolved.unit.knowledgePointId||resolved.unit.id,entry.parameter)
        && entry.at > 0
        && entry.at <= now
        && now - entry.at <= 45_000
        && (!requestedParameter || entry.parameter === requestedParameter)
      ))
      .sort((left, right) => left.at - right.at);
    evidence.parameterCommitCount = commits.length;
    if (commits.length >= 3) {
      families.add("process");
      families.add("task");
      const firstAt = commits[0].at;
      evidence.taskProgressSinceFirstCommit = rows.filter((row) => {
        const at = proactiveEventAt(row);
        return at >= firstAt && at <= now && [
          "courseware_interaction_complete",
          "courseware_observable_evidence_captured",
          "courseware_challenge_result"
        ].includes(proactiveEventType(row));
      }).length;
      commits.slice(-5).forEach((entry) => refs.push({
        id: entry.row.id,
        sourceType: "interaction",
        eventType: entry.type,
        capturedAt: entry.row.created_at
      }));
    }
  }
  if (signal.kind === "independent_attempt_outcome") {
    const responseSubmittedAt = Date.parse(
      lifecycleState.responseSubmittedAt || ""
    );
    const attempt = rows
      .map((row) => ({
        row,
        at: proactiveEventAt(row),
        type: proactiveEventType(row),
        success: proactiveIndependentAttemptResult(row)
      }))
      .filter((entry) => (
        [
          "courseware_challenge_result",
          "courseware_formative_check_submitted"
        ].includes(entry.type)
        && entry.at > 0
        && entry.at <= now
        && now - entry.at <= 2 * 60 * 1000
        && (
          !Number.isFinite(responseSubmittedAt)
          || entry.at >= responseSubmittedAt
        )
        && typeof entry.success === "boolean"
      ))
      .sort((left, right) => right.at - left.at)[0] || null;
    if (attempt) {
      const adapter = proactivePolicy.adapterForChapter(resolved.unit.chapterId || proactiveStudyConfig.chapterId);
      const matching = adapter?.coursewareVerificationMatch?.({
        knowledgePointId: resolved.unit.knowledgePointId || resolved.unit.id,
        supportLevel: lifecycleState.supportLevel || policyState.current_level,
        data: attempt.row.payload?.data || {}
      }) || { eligible: false, reasonCode: "courseware_matching_unavailable" };
      evidence.coursewareVerificationMatch = {
        ...matching,
        eventId: attempt.row.id,
        challengeId: boundedLearningText(attempt.row.payload?.data?.challenge_id, 180)
      };
      refs.push({
        id: attempt.row.id,
        sourceType: "interaction",
        eventType: attempt.type,
        capturedAt: attempt.row.created_at
      });
      if (!matching.eligible) {
        evidence.families = Array.from(families);
        return evidence;
      }
      evidence.independentAttemptVerified = true;
      evidence.independentAttemptSuccess = attempt.success;
      evidence.confirmedCorrect = attempt.success ? 1 : 0;
      evidence.confirmedIncorrect = attempt.success ? 0 : 1;
      evidence.questionCount = 1;
      evidence.verificationSource = "courseware_semantic_event";
      evidence.verificationCheckId = `courseware-event:${attempt.row.id}`;
      evidence.verificationEvidenceScope = matching.evidenceScope;
      evidence.verificationSubSkill = matching.subSkill;
      evidence.verificationMatchingVersion = matching.matchingVersion;
      evidence.verificationMatchReason = matching.reasonCode;
      evidence.verificationEventType = attempt.type;
      evidence.verificationStage = proactivePolicy.lifecycle
        .verificationStageForSupportLevel(
          lifecycleState.supportLevel || policyState.current_level
        ) || "after_l1";
      families.add("task");
      if (lifecycleState.phase === "awaiting_independent_attempt") {
        families.add("history");
      }
    }
  }
  evidence.families = Array.from(families);
  // 证据强度：由底层证据量统一推导，而不是在 10 处 `families.add` 旁边各写一遍。
  //
  // 强度的意义在于让"有一点点过程证据"和"大量过程证据"可区分。门槛按强度判之后，
  // 原来那个 `singleConfirmedResult` 特例（一个错题绕过所有族要求）就不需要了。
  const clamp01 = (value) => Math.max(0, Math.min(1, Number(value) || 0));
  evidence.familyStrength = {
    // 90 秒起算满强度——与前端 dwell 门槛一致
    time: evidence.dwellSeconds ? clamp01(Number(evidence.dwellSeconds) / (evidence.minimumDwellSeconds * 2)) : 0,
    // 3 次参数提交或 1 次判定失败即达满强度
    process: Math.max(
      families.has('process')&&evidence.classroomOpportunity?.verified===true?0.8:0,
      clamp01(Number(evidence.parameterCommitCount || 0) / 3),
      clamp01(Number(evidence.sceneAttemptFailures || 0))
    ),
    // 有进展反而说明任务族证据弱——它记录的是"任务边界"这件事本身
    task: families.has("task") ? 0.8 : 0,
    // 已确认的错误/缺口是最强的证据
    result: clamp01(
      Number(evidence.confirmedIncorrect || 0) > 0
      || Number(evidence.confirmedGapCount || 0) > 0 ? 1 : 0
    ),
    // 生命周期历史：有一次记录就算存在，多次更强
    history: families.has("history") ? clamp01(0.6 + Number(evidence.attemptCount || 0) * 0.2) : 0,
    preference: families.has("preference") ? 0.8 : 0
  };
  // 课程语义：该知识点**常见的混淆**（来自课件语义合同），不是"诊断出这个学生错了"。
  // 这两者必须分清——混淆会在策略里被当成已知事实，从而把"选哪个场景"退化成查表。
  evidence.topicMisconception = boundedLearningText(resolved.unit.misconception, 240);
  if (signal.kind === "quiet_dwell" && signal.boundaryRecheck === true) {
    evidence.boundaryRecheckAudit = proactiveEvidenceAudit.boundaryAudit({
      pending: pendingQuiet, evidence, now,
      authoritativeResults:[commonTarget?.current,commonTarget?.outcome].filter(Boolean).map(p=>({...p,capturedAt:p.at,knowledgePointId:resolved.unit.knowledgePointId||resolved.unit.id,evidenceScope:"sub_skill"})),
      knowledgePointId: resolved.unit.knowledgePointId || resolved.unit.id,
      unitId: resolved.unit.id,
      observedProgressCount: rows.filter(row => {
        const at = proactiveEventAt(row);
        return pendingQuiet.valid && at > pendingQuiet.candidateAt && at <= now
          && ["courseware_interaction_complete", "courseware_observable_evidence_captured",
            "courseware_challenge_result"].includes(proactiveEventType(row));
      }).length
      // Only the server-graded, sub-skill-matched common task can establish
      // recovery. Mere courseware clicks and successful games remain unknown.
    });
  }
  evidence.behaviorFeatures = extractBehaviorFeatures(rows, {now});
  return evidence;
}

function mergeProactiveEvidence(rebuilt = {}, trusted = null) {
  if (!trusted || typeof trusted !== "object" || Array.isArray(trusted)) {
    return rebuilt;
  }
  const families = Array.from(new Set([
    ...(Array.isArray(rebuilt.families) ? rebuilt.families : []),
    ...(Array.isArray(trusted.families) ? trusted.families : [])
  ]));
  // 强度表必须跟着 families 一起合并。
  //
  // `proactiveEvidenceForRequest` 是按"重建出来的证据"算强度的，它不知道调用方额外
  // 塞进来的可信证据（学生自己点了"换一种帮助"就是最典型的一种）。只并族名不并强度，
  // 合并进来的族强度会留在 0，于是按强度判定的门槛照样拦——而且拦得毫无声息。
  // 实测踩过：history/preference 都是 0，学生主动请求换表征永远得到 stay_silent。
  const rebuiltStrength = rebuilt.familyStrength && typeof rebuilt.familyStrength === "object"
    ? rebuilt.familyStrength
    : {};
  const trustedStrength = trusted.familyStrength && typeof trusted.familyStrength === "object"
    ? trusted.familyStrength
    : {};
  const familyStrength = { ...rebuiltStrength };
  for (const family of families) {
    const candidates = [rebuiltStrength[family], trustedStrength[family]]
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value));
    familyStrength[family] = candidates.length ? Math.max(...candidates) : 0.5;
  }
  return {
    ...rebuilt,
    ...trusted,
    families,
    familyStrength,
    evidenceRefs: [
      ...(Array.isArray(rebuilt.evidenceRefs) ? rebuilt.evidenceRefs : []),
      ...(Array.isArray(trusted.evidenceRefs) ? trusted.evidenceRefs : [])
    ]
  };
}

function proactiveSilentAssistantDecision(policyDecision = {}) {
  const reason = policyDecision.reasonCodes?.[0] || "policy_stay_silent";
  const messages = {
    protected_assessment_stage: "当前是独立测量阶段，知点保持安静。",
    experiment_assignment_pending: "完成章前测后，知点才会启用本章实验政策。",
    participant_not_enrolled: "当前未加入本章主动学习研究，知点不会展示实验性主动提示。",
    participant_withdrawn: "你已退出本章研究，知点不会再展示实验性主动提示。",
    participation_config_required: "本章研究参与配置尚未冻结，主动政策保持关闭。",
    policy_mode_off: "当前主动政策已关闭。",
    intervention_budget_exhausted: "知点今天已减少主动打扰。",
    selective_concept_space_reserved:'这次概念判断先留给你再试一次。',
    slide_dwell_reading_pause:'在同一页讲义停了一会儿，可以一起梳理。',
    unproductive_stage_dwell:'在同一步试了一会儿，可以一起看看从哪儿下手。',
    verified_slide_dwell:'翻页和滚动停下来后，知点发来讲义帮助邀请。',
    stage_progression_unlocked:'进入了新一步，可以按这一步的情况提醒。',
    declined_stage_waiting_for_attempt:'你选择了先自己试，知点会等下一次作答。',
    policy_cooldown_active: "正在遵守学生的冷却与降频选择。",
    open_intervention_exists: "当前已有一条建议等待处理，知点暂不重复打扰。",
    quiet_dwell_waiting_for_boundary: "知点先记录这处停留，等你完成当前一步后再判断是否需要介入。",
    quiet_dwell_boundary_not_verified: "还没有出现合适的任务边界，知点继续保持安静。",
    quiet_dwell_pending_absent: "这次边界没有对应的待评估停留证据，知点保持安静。"
  };
  return {
    action: "stay_silent",
    intervene: false,
    eyebrow: "",
    title: "",
    body: "",
    actionLabel: "",
    draftQuestion: "",
    assistantPrompt: "",
    replyOptions: [],
    interactionMode: "none",
    contextMode: "unit",
    contextSummary: "",
    why: messages[reason] || "当前证据不足或不适合打断，知点保持安静。",
    confidence: Math.max(0, 1 - Number(policyDecision.uncertaintyScore ?? 1))
  };
}

function publicProactivePolicyState(row = {}, options = {}) {
  const pendingQuiet = proactivePendingQuietCandidate(row);
  const studentPreference = proactiveStudentPreferences.has(
    String(options.studentPreference || row.student_preference || "")
  )
    ? String(options.studentPreference || row.student_preference)
    : "standard";
  const lifecycleState = proactivePolicy.lifecycle.normalize(
    parseStoredJson(row.lifecycle_json || "{}", {})
  );
  const scopePreference = ["standard", "off"].includes(
    String(row.scope_preference || "")
  )
    ? String(row.scope_preference)
    : "standard";
  const adapter = verificationAdapter(proactiveStudyConfig.chapterId,row.user_id);
  const checkLevel = row.current_level || lifecycleState.supportLevel;
  // 一道题只要已经发给学生，就必须**把同一道题还给他**——中途换题会让学生答的题和
  // 判分的题不是同一道（判分是按 checkId 查题库的，换了题就等于判了另一道题）。
  const scopeKeyForCheck = row.scope_key || "";
  const issuedCheckId = lifecycleState.activeVerificationCheckId || "";
  const pendingCheck = hasPendingProactiveCheck(row);
  const contextActive = pendingCheck || lifecycleState.phase === "accepted_pending_response";
  // Read-only projections replay a bound item; new items are chosen only by start.
  const legacyCheckId = `${scopeKeyForCheck}-probe-${String(checkLevel).toLowerCase()}-v1`;
  let verificationCheck = pendingCheck
    ? adapter?.publicVerificationCheck?.(scopeKeyForCheck, checkLevel, issuedCheckId || legacyCheckId)
      || (!issuedCheckId ? adapter?.publicVerificationCheck?.(scopeKeyForCheck,checkLevel) : null)
    : null;
  const boundOrder=lifecycleState.activeVerificationOptionOrder;
  if(verificationCheck?.options?.length&&boundOrder?.length===verificationCheck.options.length&&new Set(boundOrder).size===boundOrder.length){
    const options=boundOrder.map(value=>verificationCheck.options.find(option=>option.value===value));
    if(options.every(Boolean))verificationCheck={...verificationCheck,options,presentedOptionOrder:boundOrder};
  }
  if(verificationCheck&&!verificationCheck.presentedOptionOrder){
    verificationCheck=optionOrder.project(row.user_id ? threeArmStudy.get(row.user_id) : null,verificationCheck);
  }
  const decision = contextActive && row.user_id
    ? db.getProactiveDecisionForUser(row.user_id,lifecycleState.activeDecisionId) : null;
  const intervention = decision ? db.getProactiveIntervention(lifecycleState.activeInterventionId) : null;
  const presentation = intervention && intervention.user_id===row.user_id
    ? parseStoredJson(intervention.presentation||"{}",{}) : {};
  const checkContext = contextActive ? {
    unitId:decision?.unit_id || scopeKeyForCheck, sceneType:decision?.scene_type || "slide",
    questionId:presentation.questionId || presentation.questionContext?.questionId || ""
  } : null;
  return {
    scopeKey: row.scope_key || "",
    dismissStreak: Number(row.dismiss_streak || 0),
    cooldownUntil: row.cooldown_until || "",
    currentLevel: row.current_level || "L0",
    fadeLevel: Number(row.fade_level || 0),
    studentPreference,
    scopePreference,
    lastReasonCode: row.last_reason_code || "",
    pendingCandidateKind: pendingQuiet.kind,
    pendingCandidateAt: pendingQuiet.candidateAtIso,
    pendingCandidateExpiresAt: pendingQuiet.expiresAtIso,
    pendingBoundaryEvaluation: pendingQuiet.valid,
    lifecycle: {
      phase: lifecycleState.phase,
      ...(contextActive?{activeDecisionId:lifecycleState.activeDecisionId,activeInterventionId:lifecycleState.activeInterventionId}:{}),
      activeAction: lifecycleState.activeAction,
      supportLevel: lifecycleState.supportLevel,
      reasonCode: lifecycleState.reasonCode,
      acceptedAt: lifecycleState.acceptedAt,
      responseSubmittedAt: lifecycleState.responseSubmittedAt,
      lastOutcome: lifecycleState.lastOutcome,
      lastOutcomeAt: lifecycleState.lastOutcomeAt,
      lastTimedResponse:lifecycleState.lastTimedResponse,
      lastVerificationCheckId: lifecycleState.lastVerificationCheckId,
      activeVerificationCheckId: verificationCheck?.id || lifecycleState.activeVerificationCheckId,
      attemptCount: lifecycleState.attemptCount,
      successEvidenceCount: lifecycleState.successEvidenceCount,
      frictionEvidenceCount: lifecycleState.frictionEvidenceCount
    },
    verificationCheck, checkContext,
    updatedAt: row.updated_at || ""
  };
}

function proactivePolicyStateRecord(existing = {}, {
  userId,
  scopeKey,
  updatedAt,
  lastReasonCode = existing.last_reason_code || "",
  pendingCandidateKind = existing.pending_candidate_kind || "",
  pendingCandidateAt = existing.pending_candidate_at || "",
  pendingCandidateExpiresAt = existing.pending_candidate_expires_at || "",
  pendingEvidence = parseStoredJson(existing.pending_evidence_json || "{}", {}),
  currentLevel = existing.current_level || "L0",
  fadeLevel = Number(existing.fade_level || 0),
  studentPreference = existing.student_preference || "standard",
  scopePreference = existing.scope_preference || "standard",
  cooldownUntil = existing.cooldown_until || "",
  lifecycle = parseStoredJson(existing.lifecycle_json || "{}", {})
} = {}) {
  return {
    user_id: userId,
    experiment_id: proactiveStudyConfig.experimentId,
    scope_key: scopeKey,
    dismiss_streak: Number(existing.dismiss_streak || 0),
    cooldown_until: cooldownUntil,
    current_level: currentLevel,
    fade_level: fadeLevel,
    student_preference: proactiveStudentPreferences.has(String(studentPreference))
      ? String(studentPreference)
      : "standard",
    scope_preference: ["standard", "off"].includes(String(scopePreference))
      ? String(scopePreference)
      : "standard",
    last_reason_code: lastReasonCode,
    pending_candidate_kind: pendingCandidateKind,
    pending_candidate_at: pendingCandidateAt,
    pending_candidate_expires_at: pendingCandidateExpiresAt,
    pending_evidence: pendingEvidence,
    lifecycle,
    updated_at: updatedAt
  };
}

function proactivePolicyStateSnapshot(row = {}) {
  const lifecycleState = proactivePolicy.lifecycle.normalize(
    parseStoredJson(row.lifecycle_json || "{}", {})
  );
  return {
    scopeKey: row.scope_key || "",
    dismissStreak: Number(row.dismiss_streak || 0),
    cooldownUntil: row.cooldown_until || "",
    currentLevel: row.current_level || "L0",
    fadeLevel: Number(row.fade_level || 0),
    studentPreference: proactiveStudentPreferences.has(
      String(row.student_preference || "")
    )
      ? String(row.student_preference)
      : "standard",
    scopePreference: ["standard", "off"].includes(
      String(row.scope_preference || "")
    )
      ? String(row.scope_preference)
      : "standard",
    pendingCandidateKind: row.pending_candidate_kind || "",
    pendingCandidateAt: row.pending_candidate_at || "",
    pendingCandidateExpiresAt: row.pending_candidate_expires_at || "",
    lifecycle: lifecycleState
  };
}

function learningMemoryFor(userId, chapterId) {
  const chapter=learningRoute.chapters.find(item=>item.id===chapterId);
  const generation=db.currentLearningGeneration(userId);
  const history=learnerMemory.buildLearnerMemory({userId,chapterId,generation,
    points:(chapter?.modules||[]).flatMap(module=>module.knowledgePoints||[]),rows:db.getQuizResultsByUser(userId,500),index:assessmentIndex});
  const scopes=new Set(history.points.map(point=>point.id));
  history.verifiedSupportChecks=agentRuntime.state(userId,generation).memory.filter(row=>scopes.has(row.scope))
    .map(row=>({sourceId:row.source_id,scope:row.scope,at:row.created_at,outcome:row.payload.outcome,
      historyIsMasteryEvidence:false}));
  return history;
}

function finishSupersededQuizOffer(userId, unit, answeredAt) {
  const offer = db.getOpenProactiveInterventionForScope(userId, proactiveStudyConfig.experimentId,
    unit.knowledgePointId || unit.id, answeredAt);
  if (offer?.unit_id !== unit.id) return;
  const decision = db.getProactiveDecisionForUser(userId,offer.decision_id);
  if (!['formative_outcome','quiz_review'].includes(decision?.candidate_kind)
    || Number(decision.learning_generation) !== db.currentLearningGeneration(userId)
    || parseStoredJson(offer.presentation || '{}',{}).followupConfirmationRequired) return;
  // The learner started the discussion independently. Preserve any real exposure receipt.
  db.resolveProactiveIntervention({
    userId,decisionId:decision.id,resolution:'resolved',resolvedAt:answeredAt,
    latencyMs:Date.parse(answeredAt)-Date.parse(offer.created_at),
    followupOutcome:{...parseStoredJson(offer.followup_outcome_json || '{}',{}),outcome:'learner_started_quiz_review'}
  });
}

function recoverDirectOffer(userId,currentUnit) {
  if(!currentUnit){
    const raw=db.getLearningSnapshotState(userId,nowIso()).snapshot?.data;
    const snapshot=typeof raw==='string'?parseStoredJson(raw,{}):raw||{};
    currentUnit=assistantIndexForUser(userId).units.get(snapshot.currentUnitId);
  }
  const unit=currentUnit,unitId=unit?.id;
  if(!unit||unit.chapterId!==proactiveStudyConfig.chapterId||supportCycles.protects(userId,db.currentLearningGeneration(userId)))return [];
  if(unit.type==='quiz'&&(unit.phase!=='formative'||!learningAssistant.quizReviewReady(unit,db.getQuizResultsByUserUnit(userId,unitId))))return [];
  const scopeKey=unit.knowledgePointId||unitId;
  const intervention=db.getOpenProactiveInterventionForScope(userId,proactiveStudyConfig.experimentId,scopeKey,nowIso());
  if(!intervention)return [];
  const decision=db.getProactiveDecisionForUser(userId,intervention.decision_id);
  if(!decision||decision.unit_id!==unitId||!proactiveDecisionInteractionAccess(userId,decision).ok)return [];
  const revision=parseStoredJson(decision.evidence_snapshot_json||'{}',{}).engineeringControl?.revision||0;
  const current=researchControlStore.read(userId);
  const presentation=parseStoredJson(intervention.presentation||'{}',{});
  if(revision!==(current?.revision||0)||current?.profile?.proactivity==='reactive'&&!presentation.coreStallAssist)return [];
  if (decision.scene_type === 'slide' && lectureSupport.lecturePage(scopeKey, 1)
    && (!presentation.lecturePage || presentation.lecturePage !== currentLecturePage(userId, scopeKey))) return [];
  if(!presentation.intervene)return [];
  const outcome=parseStoredJson(intervention.followup_outcome_json||'{}',{});
  return [{...presentation,id:'recovered:'+decision.id,decisionId:decision.id,interventionId:intervention.id,
    kind:decision.candidate_kind,unitId:decision.unit_id,sceneType:decision.scene_type||'slide',createdAt:decision.created_at,
    expiresAt:decision.expires_at,serverIssued:true,activityState:outcome.activityState||null,toolActions:outcome.toolActions||[]}];
}

function proactiveStudyState(userId, chapterId, unitId = "") {
  const managed = chapterId === proactiveStudyConfig.chapterId;
  const participation = managed
    ? proactiveParticipationForUser(userId)
    : null;
  const pretest = managed ? proactivePretestStratum(userId) : null;
  const assignment = managed ? proactiveAssignmentForUser(userId) : null;
  const runtime = managed ? proactiveExperimentRuntime() : null;
  const generation = db.currentLearningGeneration(userId);
  const activeOutcomeSession = managed
    ? activeProactiveOutcomeSession(userId)
    : null;
  const protectedMeasurement=Boolean(activeOutcomeSession||regulationTransfer.protects(userId));
  const currentUnit=unitId?assistantIndexForUser(userId).units.get(unitId):null;
  const studentPreference = managed
    ? proactiveGlobalPreference(userId)
    : "standard";
  return {
    managed,
    ...proactivePolicy.publicConfig(proactiveStudyConfig),
    participation: publicProactiveParticipation(participation),
    assignmentPending: Boolean(
      managed
      && participation?.status === "enrolled"
      && !assignment
    ),
    assignment: publicProactiveAssignment(assignment),
    runtime: runtime ? publicProactiveRuntime(runtime) : null,
    studentPreference,
    globalPreferenceControlEnabled: proactiveGlobalPreferenceControlEnabled,
    researchControls: protectedMeasurement?null:researchControlStore.describe(userId),
    supportCycles: protectedMeasurement ? [] : publicSupportCycles(userId,generation),
    deferredReviews: managed && !protectedMeasurement ? publicDeferredReviews(userId, generation) : [],
    directOffers: managed&&!protectedMeasurement&&!mainLearningStudy.manages(userId)&&!studyWorkbench.protects(userId)
      &&(!unitId||currentUnit)?recoverDirectOffer(userId,currentUnit):[],
    agentRuntime: protectedMeasurement || mainLearningStudy.manages(userId) ? null : agentRuntime.state(userId, db.currentLearningGeneration(userId)),
    pretest: researchFeedback.publicPretest(pretest),
    outcomeSession: publicProactiveOutcomeSession(activeOutcomeSession),
    agentAssistanceBlocked: protectedMeasurement,
    learningMemory: protectedMeasurement ? null : learningMemoryFor(userId, chapterId),
    candidateCollectionEnabled: Boolean(
      managed
      && proactiveStudyConfig.mode !== "off"
      && runtime?.status !== "paused"
      && !protectedMeasurement
      && participation?.status === "enrolled"
    ),
    policyStates: assignment
      ? db.listProactivePolicyStates(userId, proactiveStudyConfig.experimentId)
          .filter((row) => row.scope_key !== proactiveGlobalScopeKey)
          .map((row) => publicProactivePolicyState(row, {
            studentPreference: proactiveStudentPreference(
              userId,
              row.scope_key
            )
          }))
      : []
  };
}

function coursewareSemanticEventType(type = "", payload = {}) {
  if (String(type || "") !== "interaction") return "";
  const eventType = boundedLearningText(
    payload?.eventType || payload?.data?.eventType,
    120
  ).toLowerCase();
  return eventType.startsWith("courseware_") ? eventType : "";
}

function serverBoundLearningEvent(userId, type = "", payload = {}, createdAt = nowIso(), capturedGeneration, run) {
  const sourcePayload = payload && typeof payload === "object" && !Array.isArray(payload)
    ? payload
    : {};
  const eventType = coursewareSemanticEventType(type, sourcePayload);
  const exposureEvent = type === "interaction" && [
    "proactive_surface_visible", "knowledge_proactive_suggestion_interacted"
  ].includes(String(sourcePayload.eventType || sourcePayload.data?.eventType || ""));
  const currentGeneration = db.currentLearningGeneration(userId, createdAt);
  const learningGeneration = Number.isInteger(capturedGeneration) && capturedGeneration > 0
    && capturedGeneration <= currentGeneration ? capturedGeneration : currentGeneration;
  if (!eventType && !exposureEvent) {
    return { payload: sourcePayload, learningGeneration };
  }
  const assignment = db.getExperimentAssignment(
    userId,
    proactiveStudyConfig.experimentId
  );
  const research = sourcePayload.research
    && typeof sourcePayload.research === "object"
    && !Array.isArray(sourcePayload.research)
    ? sourcePayload.research
    : {};
  // Keep the raw event for analysis without crediting work done behind a closed gate.
  const beforeCalibration = eventType && firstLessonBlocks(run, sourcePayload.unitId);
  return {
    learningGeneration,
    payload: {
      ...sourcePayload,
      research: {
        ...research,
        ...(beforeCalibration ? {beforeFirstLessonCalibration: true} : {}),
        experimentId: proactiveStudyConfig.experimentId,
        condition: assignment?.condition || "unassigned",
        cohort: assignment?.cohort || proactiveStudyConfig.cohort || "",
        assignmentVersion: assignment?.assignment_version
          || proactiveStudyConfig.assignmentVersion
          || "",
        learningGeneration,
        protocolFingerprint: proactiveProtocolFingerprint,
        // Bind only newly ingested measurement events. INSERT OR IGNORE keeps
        // previously stored receipts intact on replay; historical rows are not
        // backfilled with today's protocol or generation. These fields attest
        // to the authenticated ingestion context, not client visibility truth.
        ...(exposureEvent ? {
          measurementContextSource: "authenticated_server_ingest",
          measurementContextBoundAt: nowIso()
        } : {})
      }
    }
  };
}

function proactiveDecisionRecord({
  decisionId,
  userId,
  assignment,
  policyDecision,
  evidence,
  budget,
  policyStateBefore,
  policyStateAfter
}) {
  return {
    id: decisionId,
    user_id: userId,
    experiment_id: proactiveStudyConfig.experimentId,
    condition: policyDecision.condition || assignment?.condition || "unassigned",
    cohort: assignment?.cohort || proactiveStudyConfig.cohort || "",
    stratum: assignment?.stratum || "unassigned",
    assignment_version: assignment?.assignment_version
      || proactiveStudyConfig.assignmentVersion
      || "",
    learning_generation: db.currentLearningGeneration(
      userId,
      policyDecision.createdAt
    ),
    policy_mode: proactiveStudyConfig.mode,
    chapter_id: policyDecision.chapterId,
    unit_id: policyDecision.unitId,
    scope_key: policyDecision.scopeKey || policyDecision.unitId,
    scene_type: policyDecision.sceneType,
    candidate_kind: policyDecision.candidateKind,
    policy_version: proactiveStudyConfig.policyVersion,
    contract_version: proactiveStudyConfig.contractVersion,
    adapter_version: proactiveStudyConfig.adapterVersion,
    decision: policyDecision.decision,
    delivery_decision: policyDecision.deliveryDecision,
    action: policyDecision.action,
    support_level: policyDecision.supportLevel,
    help_need_score: policyDecision.helpNeedScore,
    interruptibility_score: policyDecision.interruptibilityScore,
    uncertainty_score: policyDecision.uncertaintyScore,
    reason_codes: policyDecision.reasonCodes,
    evidence_refs: evidence.evidenceRefs || [],
    evidence_snapshot: {
      ...evidence,
      evidenceRefs: undefined,
      policyStateBefore,
      policyStateAfter,
      lifecycleOutcome: policyDecision.lifecycleOutcome || "",
      stateTransition: policyDecision.stateTransition || null,
      policyAdjustments: policyDecision.policyAdjustments || {},
      learnerOptions: policyDecision.learnerOptions || {}
    },
    budget_snapshot: budget,
    created_at: policyDecision.createdAt,
    expires_at: policyDecision.expiresAt
  };
}

function proactivePolicyStateAfterResolution({
  existing = {},
  decision = {},
  interventionId = "",
  resolution,
  resolvedAt,
  latencyMs = 0
}) {
  const {streak:nextStreak,cooldownMs}=require('./lib/proactive-policy/intervention-resolution').responseTiming(
    resolution,existing.dismiss_streak,researchControlStore.read(decision.user_id)?.profile.cooldownSeconds||600);
  const resolvedMs=Date.parse(resolvedAt);
  const previousCooldown=Date.parse(existing.cooldown_until || '')||0;
  const cooldownUntil=cooldownMs ? new Date(resolvedMs+cooldownMs).toISOString()
    : existing.cooldown_until || "";
  const preservePause=resolution==='ignored'&&previousCooldown>resolvedMs
    &&/^(dismissed|snoozed):/.test(existing.last_reason_code||'');
  const lifecycleState = proactivePolicy.lifecycle.afterResolution({
    lifecycle: parseStoredJson(existing.lifecycle_json || "{}", {}),
    decision,
    interventionId,
    resolution,
    resolvedAt
  });
  if(cooldownMs){
    const evidence=parseStoredJson(decision.evidence_snapshot_json||'{}',{});
    lifecycleState.lastTimedResponse={streak:nextStreak,decisionId:decision.id,interventionId,supportFollowups:evidence.supportFollowups,resolution,at:resolvedAt,until:cooldownUntil,stageId:evidence.stageId||evidence.classroomOpportunity?.stageId||'',sceneType:decision.scene_type||''};
  }
  return {
    user_id: decision.user_id,
    experiment_id: decision.experiment_id,
    scope_key: decision.scope_key || decision.unit_id,
    dismiss_streak: nextStreak,
    cooldown_until: cooldownUntil,
    current_level: resolution === "accepted"
      ? decision.support_level || "L0"
      : existing.current_level || "L0",
    fade_level: Math.max(0, Number(existing.fade_level || 0)),
    student_preference: existing.student_preference || "standard",
    scope_preference: existing.scope_preference || "standard",
    last_reason_code: preservePause?existing.last_reason_code:`${resolution}:${Math.max(0, Math.trunc(Number(latencyMs || 0)))}`,
    pending_candidate_kind: existing.pending_candidate_kind || "",
    pending_candidate_at: existing.pending_candidate_at || "",
    pending_candidate_expires_at: existing.pending_candidate_expires_at || "",
    pending_evidence: parseStoredJson(existing.pending_evidence_json || "{}", {}),
    lifecycle: lifecycleState,
    updated_at: resolvedAt
  };
}

function publicAssistantConversation(row = {}) {
  return {
    id: row.id || "",
    threadKey: row.thread_key || "",
    chapterId: row.chapter_id || "",
    unitId: row.unit_id || "",
    knowledgePointId: row.knowledge_point_id || "",
    title: String(row.title || "新对话"),
    archivedAt: row.archived_at || "",
    messageCount: Number(row.message_count || 0),
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || row.created_at || ""
  };
}

function buildAssistantConversation(userId, resolved, timestamp, title = "新对话") {
  return {
    id: crypto.randomUUID(),
    user_id: userId,
    thread_key: resolved.threadKey,
    chapter_id: resolved.unit.chapterId,
    unit_id: resolved.unit.id,
    knowledge_point_id: resolved.unit.knowledgePointId || "",
    title: String(title || "新对话").replace(/\s+/g, " ").trim().slice(0, 42) || "新对话",
    created_at: timestamp,
    updated_at: timestamp
  };
}

function assistantConversationForRequest(userId, resolved, conversationId = "", timestamp = nowIso()) {
  const requestedId = String(conversationId || "").trim();
  if (requestedId) {
    const existing = db.getLearningAssistantConversation(userId, requestedId);
    if (!existing || existing.thread_key !== resolved.threadKey) {
      const error = new Error("当前对话不存在，或不属于这个学习位置。");
      error.code = "assistant_conversation_not_found";
      error.status = 404;
      throw error;
    }
    return {
      conversation: publicAssistantConversation(existing),
      record: existing,
      createConversation: false
    };
  }
  const record = buildAssistantConversation(userId, resolved, timestamp);
  return {
    conversation: publicAssistantConversation({ ...record, message_count: 0 }),
    record,
    createConversation: true
  };
}

function parseAssistantContextJson(value = "") {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value || "{}") : value;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function parseStoredJson(value, fallback) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return parsed === undefined || parsed === null ? fallback : parsed;
  } catch {
    return fallback;
  }
}

function publicAssistantMessage(row = {}) {
  const storedContext = parseAssistantContextJson(row.context_json || row.context);
  const {
    assistantGuidance,
    assistantIntent,
    proactivePrompt,
    proactivePromptVisible,
    ...contextRef
  } = storedContext;
  if(contextRef.modelAudit)contextRef.modelAudit=learnerModelAudit(contextRef.modelAudit);
  return {
    id: row.id || "",
    role: row.role === "assistant" ? "assistant" : "user",
    content: String(row.content || ""),
    contextRef,
    guidance: assistantGuidance || null,
    assistantIntent: assistantIntent || "",
    proactivePrompt: row.role === "user" ? boundedLearningText(proactivePrompt, 500, true) : "",
    proactivePromptVisible: proactivePromptVisible !== false,
    provider: row.provider || "",
    quizSubmitted: Number(row.quiz_submitted || 0) === 1,
    createdAt: row.created_at || ""
  };
}

function boundedLearningText(value = "", limit = 1200, multiline = false) {
  const source = String(value ?? "").replace(/\u0000/g, "");
  return (multiline ? source.replace(/\r\n?/g, "\n") : source.replace(/\s+/g, " "))
    .trim()
    .slice(0, limit);
}

function pruneAssistantInterventions(now = Date.now()) {
  for (const [id, record] of assistantInterventionRegistry) {
    if (Number(record?.expiresAt || 0) <= now) assistantInterventionRegistry.delete(id);
  }
  while (assistantInterventionRegistry.size > assistantInterventionRegistryLimit) {
    const oldest = assistantInterventionRegistry.keys().next().value;
    if (!oldest) break;
    assistantInterventionRegistry.delete(oldest);
  }
}

function issueAssistantIntervention(
  userId,
  resolved,
  decision = {},
  now = Date.now(),
  options = {}
) {
  const assistantPrompt = boundedLearningText(decision.assistantPrompt, 500, true);
  if (!assistantPrompt || decision.interactionMode !== "student_reply") return "";
  pruneAssistantInterventions(now);
  const id = boundedLearningText(options.id, 180) || crypto.randomUUID();
  assistantInterventionRegistry.set(id, {
    id,
    decisionId: boundedLearningText(options.decisionId, 180),
    userId,
    unitId: resolved.unit.id,
    threadKey: resolved.threadKey,
    action: boundedLearningText(decision.action, 40),
    supportFollowups:decision.supportFollowups,errorFocus:decision.errorFocus,
    assistantPrompt,
    reviewIndex: Math.max(0, Math.trunc(Number(decision.reviewIndex || 0))),
    reviewTotal: Math.max(0, Math.trunc(Number(decision.reviewTotal || 0))),
    questionId: boundedLearningText(decision.questionId, 180),
    promptVisible: decision.promptVisible !== false,
    sourceMessageId: boundedLearningText(decision.sourceMessageId, 180),
    reviewAction: ["continue", "next"].includes(String(decision.reviewAction || ""))
      ? String(decision.reviewAction)
      : "",
    createdAt: now,
    expiresAt: now + assistantInterventionTtlMs
  });
  return id;
}

function getAssistantIntervention(
  userId,
  unitId,
  interventionId = "",
  { consume = false, now = Date.now() } = {}
) {
  const id = boundedLearningText(interventionId, 180);
  if (!id) return null;
  pruneAssistantInterventions(now);
  const record = assistantInterventionRegistry.get(id);
  if (
    !record
    || record.userId !== userId
    || (record.unitId !== unitId
      && !(record.decisionId && record.unitId === `${unitId}-formative`))
    || record.expiresAt <= now
  ) return null;
  if (consume) assistantInterventionRegistry.delete(id);
  return record;
}

function proactiveDecisionInteractionAccess(userId, decision = {}, now = Date.now()) {
  if (
    !decision?.id
    || decision.user_id !== userId
    || decision.experiment_id !== proactiveStudyConfig.experimentId
    || decision.chapter_id !== proactiveStudyConfig.chapterId
    || decision.delivery_decision !== "intervene"
    || Number(decision.learning_generation || 1)
      !== db.currentLearningGeneration(userId)
    || proactiveStudyConfig.mode !== "active"
  ) {
    return { ok: false, reason: "inactive", scopeKey: "" };
  }
  const expiresAt = Date.parse(decision.expires_at || "");
  const existingOffer = db.getProactiveInterventionForDecision(userId, decision.id);
  // Once a learner has seen an invitation, waiting is not a refusal. Context
  // changes, configuration changes and explicit choices still close the offer.
  const visiblePendingOffer = existingOffer?.status === 'shown';
  if (!visiblePendingOffer && Number.isFinite(expiresAt) && expiresAt <= now) {
    return {
      ok: false,
      reason: "expired",
      scopeKey: decision.scope_key || decision.unit_id
    };
  }
  const runtime = proactiveExperimentRuntime();
  if (runtime?.status === "paused") {
    return {
      ok: false,
      reason: "paused",
      scopeKey: decision.scope_key || decision.unit_id
    };
  }
  const participation = db.getProactiveParticipation(
    userId,
    decision.experiment_id
  );
  const scopeKey = decision.scope_key || decision.unit_id;
  if (
    participation?.status !== "enrolled"
    || !scopeKey
    || proactiveStudentPreference(userId, scopeKey) === "off"
    || Boolean(activeProactiveOutcomeSession(userId))
  ) {
    return { ok: false, reason: "inactive", scopeKey };
  }
  return { ok: true, reason: "", scopeKey };
}

function policyAssistantInterventionAccess(userId, unitId, record = {}) {
  if (!record.decisionId) return { ok: true, code: "", terminal: false };
  const decision = db.getProactiveDecisionForUser(userId, record.decisionId);
  const intervention = db.getProactiveIntervention(record.id);
  const returningToKnowledge = Boolean(decision && decision.scope_key === unitId
    && decision.unit_id === `${unitId}-formative`);
  if (
    !decision
    || !intervention
    || intervention.user_id !== userId
    || intervention.decision_id !== decision.id
    || decision.experiment_id !== proactiveStudyConfig.experimentId
    || (decision.unit_id !== unitId && !returningToKnowledge)
    || decision.delivery_decision !== "intervene"
    || decision.action !== record.action
    || Number(decision.learning_generation || 1)
      !== db.currentLearningGeneration(userId)
  ) {
    return {
      ok: false,
      code: "assistant_intervention_expired",
      terminal: true
    };
  }
  if (intervention.status !== "accepted") {
    const pendingAcceptance = ["offered", "shown"].includes(intervention.status);
    return {
      ok: false,
      code: pendingAcceptance
        ? "assistant_intervention_not_accepted"
        : "assistant_intervention_expired",
      terminal: !pendingAcceptance
    };
  }
  const runtime = proactiveExperimentRuntime();
  if (runtime?.status === "paused") {
    return {
      ok: false,
      code: "assistant_intervention_paused",
      terminal: false
    };
  }
  const participation = db.getProactiveParticipation(
    userId,
    decision.experiment_id
  );
  const scopeKey = decision.scope_key || decision.unit_id;
  if (decision.scene_type === 'slide' && lectureSupport.lecturePage(scopeKey, 1)) {
    const page = parseStoredJson(intervention.presentation || '{}', {}).lecturePage;
    if (!page || page !== currentLecturePage(userId, scopeKey)) {
      return { ok: false, code: 'assistant_intervention_expired', terminal: true };
    }
  }
  if (
    participation?.status !== "enrolled"
    || proactiveStudentPreference(userId, scopeKey) === "off"
  ) {
    return {
      ok: false,
      code: "assistant_intervention_expired",
      terminal: true
    };
  }
  if (proactivePolicy.lifecycle.isLifecycleAction(decision.action)) {
    const policyState = db.getProactivePolicyState(
      userId,
      decision.experiment_id,
      scopeKey
    ) || {};
    const lifecycleState = proactivePolicy.lifecycle.normalize(
      parseStoredJson(policyState.lifecycle_json || "{}", {})
    );
    if (
      lifecycleState.phase !== "accepted_pending_response"
      || lifecycleState.activeDecisionId !== decision.id
      || lifecycleState.activeInterventionId !== record.id
    ) {
      return {
        ok: false,
        code: "assistant_intervention_expired",
        terminal: true
      };
    }
  }
  return { ok: true, code: "", terminal: false };
}

function restoreAcceptedSupportPrompt(userId, resolved, sceneType) {
  const scopeKey=resolved.unit.knowledgePointId||resolved.unit.id;
  const row=db.getProactivePolicyState(userId,proactiveStudyConfig.experimentId,scopeKey);
  const life=parseStoredJson(row?.lifecycle_json||"{}",{});
  if(life.phase!=="accepted_pending_response" || activeProactiveOutcomeSession(userId))return null;
  const intervention=db.getProactiveIntervention(life.activeInterventionId);
  const decision=db.getProactiveDecisionForUser(userId,life.activeDecisionId);
  if(!intervention || !decision || decision.adapter_version!==proactiveStudyConfig.adapterVersion)return null;
  if(decision.unit_id!==resolved.unit.id || (decision.scene_type||'slide')!==(sceneType||'slide'))return null;
  const presentation=parseStoredJson(intervention.presentation||"{}",{});
  if(!presentation.assistantPrompt || presentation.interactionMode!=="student_reply")return null;
  if (sceneType === 'slide' && lectureSupport.lecturePage(scopeKey, 1)
    && (!presentation.lecturePage || presentation.lecturePage !== currentLecturePage(userId, scopeKey))) return null;
  const record={id:intervention.id,decisionId:decision.id,action:decision.action};
  if(!policyAssistantInterventionAccess(userId,resolved.unit.id,record).ok)return null;
  const interventionId=issueAssistantIntervention(userId,resolved,presentation,Date.now(),{id:intervention.id,decisionId:decision.id});
  return {id:decision.id,interventionId,content:presentation.assistantPrompt,action:decision.action,unitId:resolved.unit.id,scopeKey,sceneType,
    lecturePage:presentation.lecturePage,
    questionId:presentation.questionId||'',questionContext:presentation.questionContext||null,
    supportFollowups:presentation.supportFollowups,errorFocus:presentation.errorFocus,replyOptions:presentation.replyOptions||[],restored:true,acceptedAt:life.acceptedAt||null};
}

function normalizeAssistantQuizReviewProgress(progress = {}) {
  const source = progress && typeof progress === "object" && !Array.isArray(progress)
    ? progress
    : {};
  const status = [
    "awaiting_choice",
    "awaiting_reply",
    "answered",
    "stopped",
    "completed"
  ].includes(String(source.status || ""))
    ? String(source.status)
    : "";
  const reviewTotal = Math.max(0, Math.min(30, Math.trunc(Number(source.reviewTotal || 0))));
  const reviewIndex = Math.max(
    0,
    Math.min(Math.max(0, reviewTotal - 1), Math.trunc(Number(source.reviewIndex || 0)))
  );
  const targetReviewIndex = Math.max(
    0,
    Math.min(Math.max(0, reviewTotal - 1), Math.trunc(Number(source.targetReviewIndex ?? reviewIndex)))
  );
  return {
    status,
    done: status === "completed" || source.done === true,
    reviewIndex,
    reviewTotal,
    questionId: boundedLearningText(source.questionId, 180),
    action: ["continue", "next"].includes(String(source.action || "")) ? String(source.action) : "",
    targetReviewIndex,
    targetQuestionId: boundedLearningText(source.targetQuestionId, 180),
    completionMessage: boundedLearningText(source.completionMessage, 220, true)
  };
}

function assistantQuizReviewProgress(row = {}) {
  const storedContext = parseAssistantContextJson(row.context_json || row.context);
  return normalizeAssistantQuizReviewProgress(
    storedContext?.assistantGuidance?.quizReviewProgress
  );
}

function updateAssistantQuizReviewProgress(row = {}, progress = {}) {
  if (!row?.user_id || !row?.id) return null;
  const storedContext = parseAssistantContextJson(row.context_json || row.context);
  const assistantGuidance = storedContext.assistantGuidance
    && typeof storedContext.assistantGuidance === "object"
    && !Array.isArray(storedContext.assistantGuidance)
    ? storedContext.assistantGuidance
    : {};
  return db.updateLearningAssistantMessageContext(row.user_id, row.id, {
    ...storedContext,
    assistantGuidance: {
      ...assistantGuidance,
      quizReviewProgress: normalizeAssistantQuizReviewProgress(progress)
    }
  });
}

function quizReviewIndexFromProgress(resolved, progress = {}, { target = false } = {}) {
  const incorrectItems = Array.isArray(resolved?.quizAttempt?.incorrectItems)
    ? resolved.quizAttempt.incorrectItems
    : [];
  if (!incorrectItems.length) return -1;
  const questionId = boundedLearningText(
    target ? progress.targetQuestionId : progress.questionId,
    180
  );
  if (questionId) {
    const matchedIndex = incorrectItems.findIndex((item) => item.questionId === questionId);
    if (matchedIndex >= 0) return matchedIndex;
  }
  const numericIndex = Math.trunc(Number(
    target ? progress.targetReviewIndex : progress.reviewIndex
  ));
  return numericIndex >= 0 && numericIndex < incorrectItems.length ? numericIndex : -1;
}

function quizReviewDecisionForIndex(resolved, reviewIndex) {
  const continuation = learningAssistant.quizReviewContinuation({
    resolved,
    completedIndex: Math.trunc(Number(reviewIndex || 0)) - 1
  });
  return continuation.done ? null : continuation.decision;
}

function publicQuizReviewPrompt({
  resolved,
  sceneType = "",
  decision,
  interventionId,
  sourceMessageId = "",
  reviewAction = "",
  visible = true
} = {}) {
  if (!decision?.assistantPrompt || !interventionId) return null;
  return {
    id: `quiz-review-${interventionId}`,
    content: decision.assistantPrompt,
    action: decision.action,
    unitId: resolved.unit.id,
    sceneType: boundedLearningText(sceneType, 80),
    interventionId,
    sourceMessageId: boundedLearningText(sourceMessageId, 180),
    reviewAction: ["continue", "next"].includes(reviewAction) ? reviewAction : "",
    visible: visible !== false,
    contextSummary: decision.contextSummary || "",
    questionId: decision.questionId || "",
    questionContext: learningAssistant.quizQuestionContext(resolved,decision.questionId),
    replyOptions: decision.replyOptions || []
  };
}

function assistantRecentConversation(userId, resolved, limit = 4) {
  const latest = db.listLearningAssistantConversations(userId, resolved.threadKey, 1)[0];
  if (!latest) return [];
  return db.getLearningAssistantMessages(
    userId,
    resolved.threadKey,
    Math.max(1, Math.min(Number(limit || 4), 8)),
    latest.id
  ).map((row) => ({
    role: row.role,
    content: row.content
  }));
}

function attachAssistantQuizAttempt(resolved, quizResults = []) {
  if (!resolved?.isQuiz) return null;
  resolved.quizAttempt = learningAssistant.buildQuizAttemptSummary({
    resolved,
    results: quizResults
  });
  return resolved.quizAttempt;
}

function assistantQuizReviewReady(user, unitId, results) {
  return learningAssistant.quizReviewReady(assistantIndexForUser(user).units.get(unitId), results);
}

function sendAssistantSignalMismatch(res, message) {
  sendJson(res, 400, {
    ok: false,
    code: "assistant_intervention_signal_mismatch",
    message
  });
}

function assistantMinimumDwellSeconds(resolved, sceneType = "", {cautious=true,shortened=false} = {}) {
  const normalizedSceneType = boundedLearningText(
    sceneType || resolved?.scene?.type || resolved?.contextRef?.sceneType,
    80
  );
  const readingScene = resolved?.unit?.type === "slide" || normalizedSceneType === "slide"
    || resolved?.unit?.type==='knowledge'&&!normalizedSceneType;
  const timing=require("./app/shared/proactive-timing").thresholds({minimumEvidenceFamilies:cautious?2:1});
  return (readingScene ? shortened?timing.backtrackDwellThresholdMs:timing.readingDwellThresholdMs : timing.dwellThresholdMs)/1000;
}

/**
 * 校验主动信号：这个学生、在这个位置，是不是**真的**发生了这件事？
 *
 * 客户端送来的 `signal` 是**声明**，不是事实。管理式（实验章节）路径虽然会用服务端
 * 自己的证据重新判一遍，伪造的信号造不出干预；但如果不显式拒绝，它就只是"碰巧静默"，
 * 于是安全断言从"明确拒绝"退化成"碰巧没事"，回归了也测不出来。所以两条路径共用这一份
 * 校验——只有一份实现，就不会漂移。
 *
 * @returns {{ok: true, signal: object} | {ok: false, status: number, code: string, message: string}}
 */
function verifyAssistantProactiveSignal({ resolved, signal = {}, quizAttempt = null, sceneType = "", evidence = null }) {
  const kind = String(signal.kind || "");
  if (kind === "quiz_review") {
    if (!resolved.isQuiz || !quizAttempt || quizAttempt.incorrect <= 0) {
      return {
        ok: false,
        status: 400,
        code: "assistant_intervention_signal_mismatch",
        message: "当前没有已确认的错题可供主动复盘。"
      };
    }
    if (quizAttempt.pendingReview > 0) {
      return {
        ok: false,
        status: 400,
        code: "assistant_intervention_signal_mismatch",
        message: "简答题仍在批改，完成后再开始完整错题复盘。"
      };
    }
    return {
      ok: true,
      // 数字一律用服务端算出来的，不采信客户端报的 incorrect。
      signal: {
        ...signal,
        incorrect: quizAttempt.incorrect,
        pendingReview: quizAttempt.pendingReview,
        questionCount: quizAttempt.total,
        reviewIndex: 0
      }
    };
  }
  if (kind === "formative_outcome") {
    if (
      !resolved.isQuiz
      || resolved.unit.phase !== "formative"
      || !resolved.unit.knowledgePointId
      || !quizAttempt
      || quizAttempt.pendingReview > 0
    ) {
      return {
        ok: false,
        status: 400,
        code: "assistant_intervention_signal_mismatch",
        message: "当前没有可用于主动策略的完整形成性结果。"
      };
    }
    if (quizAttempt.incorrect <= 0) {
      // 没有确认的错误不是"伪造"，是"没什么可复盘的"，所以走 200 静默而不是 400。
      return { ok: true, silentReason: "confirmed_error_absent", signal };
    }
    return {
      ok: true,
      signal: {
        ...signal,
        kind: "quiz_review",
        incorrect: quizAttempt.incorrect,
        correct: quizAttempt.correct,
        pendingReview: quizAttempt.pendingReview,
        questionCount: quizAttempt.total,
        reviewIndex: 0
      }
    };
  }
  if (kind === "repeated_parameter") {
    if (
      resolved.isQuiz
      || !resolved.scene
      || (
        resolved.contextRef.kind !== "interaction"
        && resolved.contextRef.scope !== "interactive"
      )
      || !boundedLearningText(signal.parameter, 120)
      || signal.newValue === undefined
      || signal.newValue === null
      || boundedLearningText(signal.newValue, 80) === ""
    ) {
      return {
        ok: false,
        status: 400,
        code: "assistant_intervention_signal_mismatch",
        message: "当前学习位置没有可信的连续调参证据。"
      };
    }
    return { ok: true, signal };
  }
  if (kind === "quiet_dwell") {
    if(signal.boundaryRecheck===true){
      if(!resolved.isQuiz&&evidence&&evidence.pendingCandidateValid!==true)return {ok:true,signal};
      if(!resolved.isQuiz&&evidence?.pendingCandidateValid===true&&evidence.pendingMinimumDwellSeconds>0){
        // Missing or obsolete boundaries are recorded by the policy as silent.
        // At a real boundary the stored episode, not the client's zero-valued
        // retry marker, establishes the duration.
        if(!evidence.naturalBoundary||evidence.dwellSeconds>=evidence.pendingMinimumDwellSeconds)return {ok:true,signal};
      }
      return {ok:false,status:400,code:'assistant_intervention_signal_mismatch',message:'当前没有可重新判断的停留记录。'};
    }
    if (
      resolved.isQuiz
      || Number(signal.dwellSeconds || 0) < (evidence?.minimumDwellSeconds||assistantMinimumDwellSeconds(resolved, sceneType))
    ) {
      return {
        ok: false,
        status: 400,
        code: "assistant_intervention_signal_mismatch",
        message: "当前学习状态不足以判断为有效停留。"
      };
    }
    return { ok: true, signal };
  }
  return { ok: true, signal };
}

function learningNoteError(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function sanitizeLearningNoteInput(userId, input = {}, noteIdOverride = "") {
  const noteId = boundedLearningText(noteIdOverride || input.id, 180);
  if (!/^[A-Za-z0-9:_-]{1,180}$/.test(noteId)) {
    throw learningNoteError("learning_note_id_invalid", "笔记标识无效。");
  }
  const unitId = boundedLearningText(input.unitId || input.contextRef?.unitId, 180);
  const unit = assistantContextIndex.units.get(unitId);
  if (!unit) throw learningNoteError("learning_note_unit_invalid", "这条笔记对应的学习位置不存在。");
  const sanitizedContext = learningAssistant.sanitizeClientContext(input.contextRef);
  const locatorSource = input.locator && typeof input.locator === "object" ? input.locator : {};
  const createdAt = Number.isFinite(Date.parse(input.createdAt || ""))
    ? new Date(input.createdAt).toISOString()
    : nowIso();
  const updatedAt = Number.isFinite(Date.parse(input.updatedAt || ""))
    ? new Date(input.updatedAt).toISOString()
    : nowIso();
  return {
    id: noteId,
    user_id: userId,
    thread_key: unit.knowledgePointId ? `knowledge:${unit.knowledgePointId}` : `unit:${unit.id}`,
    chapter_id: unit.chapterId || "",
    unit_id: unit.id,
    excerpt: boundedLearningText(input.excerpt || sanitizedContext.excerpt, 900, true),
    note: boundedLearningText(input.note, 1200, true),
    color: ["amber", "mint", "blue", "pink"].includes(input.color) ? input.color : "amber",
    context: {
      ...sanitizedContext,
      chapterId: unit.chapterId || "",
      unitId: unit.id,
      unitLabel: unit.unitLabel || "",
      knowledgePointId: unit.knowledgePointId || "",
      knowledgePointLabel: unit.knowledgePointLabel || "",
      resourceFingerprint: boundedLearningText(input.contextRef?.resourceFingerprint, 120)
    },
    locator: {
      source: locatorSource.source === "iframe" ? "iframe" : "document",
      semanticId: boundedLearningText(locatorSource.semanticId, 180),
      exact: boundedLearningText(locatorSource.exact, 900, true),
      prefix: boundedLearningText(locatorSource.prefix, 80, true),
      suffix: boundedLearningText(locatorSource.suffix, 80, true),
      startOffset: Number.isInteger(locatorSource.startOffset) && locatorSource.startOffset >= 0
        ? locatorSource.startOffset
        : -1,
      endOffset: Number.isInteger(locatorSource.endOffset) && locatorSource.endOffset >= 0
        ? locatorSource.endOffset
        : -1
    },
    created_at: createdAt,
    updated_at: updatedAt
  };
}

function publicLearningNote(row = {}) {
  return {
    id: row.client_id || row.id || "",
    ownerKey: row.user_id || "",
    threadKey: row.thread_key || "",
    chapterId: row.chapter_id || "",
    unitId: row.unit_id || "",
    excerpt: row.excerpt || "",
    note: row.note || "",
    color: row.color || "amber",
    contextRef: parseAssistantContextJson(row.context_json),
    locator: parseAssistantContextJson(row.locator_json),
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || row.created_at || ""
  };
}

function writeNdjson(res, payload) {
  if (!res.writableEnded && !res.destroyed) {
    res.write(`${JSON.stringify(payload)}\n`);
  }
}

// Cancelling a help round also releases an in-flight model slot, even if the
// browser keeps its HTTP connection open to receive the close acknowledgement.
const activeSupportModelRequests=new Map();
const activeAssistantModelRequests=new Map();
const classroomTasks=require('./lib/proactive-policy/classroom-opportunities');
const stageGuidance=require('./lib/courseware/interactive-stage-guidance');
function assistantInteractiveStage(user,resolved,question='',enrichment=false){
  if(resolved.isQuiz)return null;
  const scope=resolved.unit.knowledgePointId||resolved.unit.id;
  const native=require('./app/shared/core-learning-task').originalScenes[scope];
  if(!native)return null;
  const raw=db.getLearningSnapshotState(user,nowIso()).snapshot?.data;
  const snapshot=typeof raw==='string'?parseStoredJson(raw,{}):raw;
  let scene=resolved.scene?.type;
  if(!scene){
    // A task question can also be sent from the lecture or a restored chat.
    if(resolved.contextRef?.sceneType==='slide'&&!/关卡|刚才.{0,6}(?:互动|练习|构造|提交|做错)|填(?:什么|多少|几)|选哪/.test(question))return null;
    const current=snapshot?.currentUnitId===scope&&snapshot.learningSurface==='interactive'&&snapshotHelpScene(snapshot);
    scene=current&&current!=='slide'?current:native.sceneType;
  }
  if(!scene)return null;
  const extension=enrichment||/延伸挑战|拓展任务/.test(question)||snapshot?.currentUnitId===scope&&scene===native.sceneType
    &&snapshot.analytics?.interactionEvidence?.[scope]?.advancedChallenge?.open===true;
  const events=db.coreLearningTaskSubmissionRows(user,scope,{includePractice:true});
  const required=classroomTasks.interactiveTaskState(scope,scene,events);
  const stage=extension&&!required?.isUnfinishedInteractiveTask?classroomTasks.interactiveTaskState(scope,scene,events,{extension:true}):required;
  if(!resolved.scene&&stage)stage.displayScene='slide';
  return stage;
}
function abortAssistantRequestsForWithdrawal(user){
  const reason=Object.assign(new Error('Study participation ended'),{code:'MODEL_CANCELLED',name:'AbortError'});
  for(const controller of activeAssistantModelRequests.get(user)||[])controller.abort(reason);
  for(const entry of activeSupportModelRequests.values())if(entry.user===user)entry.controller.abort(reason);
}

async function generateAssistantTurn({
  resolved,
  question,
  history,
  quizSubmitted,
  assistantIntent = "",
  proactivePrompt = "",
  learningMemory = null,
  supportContext = null,
  signal,
  onQueue
}) {
  const prompt = learningAssistant.buildAssistantPrompt({
    resolved,
    question,
    history,
    quizSubmitted,
    assistantIntent,
    proactivePrompt,
    learningMemory,
    supportContext
  });
  const {protectedReply,firstReviewCue,firstReadingCue}=prompt.responseGuard;
  const fallbackReply=()=>protectedReply||firstReviewCue||firstReadingCue||learningAssistant.mockAssistantAnswer({
    resolved,question,quizSubmitted,assistantIntent,proactivePrompt,history,supportContext,
    completedCheckFocus:Boolean(prompt.contextAudit.activeCheckId)
  });
  const clarification = !prompt.responseGuard.independentCheckInProgress&&learningAssistant.unresolvedVisualReferenceReply({ resolved, question });
  if(prompt.guidance.focusQuestionId)resolved={...resolved,contextRef:{...resolved.contextRef,questionId:prompt.guidance.focusQuestionId}};
  if(prompt.acknowledgementReply)return {provider:'conversation-control',text:prompt.acknowledgementReply,policy:prompt.policy,guidance:{...prompt.guidance,showUnderstandingCheck:false,actions:[]},fallback:false};
  if (clarification) {
    return {
      provider: "grounding-guard",
      text: clarification,
      policy: prompt.policy,
      guidance: { ...prompt.guidance, showUnderstandingCheck: false, actions: [] },
      fallback: false
    };
  }
  const providerInfo = assistantProviderInfo();
  if (!providerInfo.live) {
    return {
      provider: providerInfo.id==='mock'?'mock':'fallback',
      modelAudit:{contextAudit:prompt.contextAudit,promptVersion:assistantPrompt.version,failureCode:llm.runtimeInfo().configErrorCode||'MODEL_PROVIDER_NOT_LIVE'},
      text: fallbackReply(),
      policy: prompt.policy,
      guidance: prompt.guidance,
      fallback: true
    };
  }

  const generationStarted = Date.now();
  try {
    const result = await llm.completeChat({
      system: prompt.system,
      user: prompt.user,
      maxTokens: 700,
      temperature: 0.2,
      model: String(
        process.env.LEARNING_ASSISTANT_MODEL
        || process.env.OPENAI_COMPATIBLE_MODEL
        || ""
      ).trim() || undefined,
      signal, onQueue, timeoutMs:45000,totalTimeoutMs:55000,retryTransientHttp:true,requireModelIdentity:true
    });
    const quizSafeText = learningAssistant.enforceQuizSafety(result.text, {
      isQuiz: resolved.isQuiz,
      quizSubmitted,
      resolved
    });
    const originalText=learningAssistant.enforceInteractiveStageSafety(quizSafeText,prompt.responseGuard);
    const authoredMath=learningAssistant.authoredScaffolds(resolved);
    const pointCheck=require('./lib/assistant-math-check-r18'),pointFacts=!resolved.isQuiz?pointCheck.questionFacts(question):null;
    const pointValidation=pointCheck.validateReply(pointFacts,originalText);
    const authoredValidation=authoredMath.validateReply(prompt.guidance.focusQuestionId,originalText);
    const scopeValidation=resolved.isQuiz&&quizSubmitted&&!supportContext?.lastCompletedCheck?pointCheck.validateQuestionScope(originalText):{valid:true,issues:[]};
    const arithmeticValidation=pointCheck.validateArithmetic(originalText);
    const stepValidation=authoredMath.validateGuidedStep(prompt.responseGuard?.guidedStep,originalText);
    const readingCueIssue=prompt.responseGuard.firstReadingCue && authoredMath.readingCueRevealsTarget?.(originalText)
      ? 'first_table_hint_supplies_target' : '';
    const tableQuestion=!resolved.isQuiz&&resolved.unit.id==='GH-02-K01'&&resolved.contextRef?.sceneType==='slide'
      &&/这张表|这张数表|当前讲解|本页|这一页/.test(question)&&!pointFacts;
    const wrongTable=tableQuestion&&/(?:x\s*(?:\\to|→|=|趋近|靠近)\s*2|输入.{0,6}(?:趋近|靠近|接近)[二2])/.test(originalText);
    const pageIssue = wrongTable||resolved.visibleLecture && supportGoals.pageContentMismatch(originalText, resolved.unit.id, resolved.visibleLecture.page);
    const focus=resolved.quizAttempt?.incorrectItems?.find(item=>item.questionId===prompt.guidance.focusQuestionId);
    const reviewDump=prompt.responseGuard.guideFirstReview&&(/(?:正确|标准)(?:答案|选项)|(?:应(?:该)?选|选择|选|填)\s*(?:[A-H]项?|\d+号?选项)|完整解析/.test(originalText)
      ||[focus?.correctAnswer,focus?.analysis].some(value=>typeof value==='string'&&value.trim() &&
        (originalText.trim()===value.trim()||value.trim().length>=10&&originalText.includes(value.trim()))));
    const issues=[...(protectedReply&&quizSafeText!==originalText?['unfinished_task_response_replaced']:[]),...(reviewDump?['first_review_supplies_solution']:[]),...(readingCueIssue?[readingCueIssue]:[]),...(pageIssue?['lecture_page_formula_mismatch']:[]),...authoredValidation.issues,...pointValidation.issues,...scopeValidation.issues,...arithmeticValidation.issues,...stepValidation.issues];
    const validation={version:'course-response-stage-v1',valid:!issues.length,issues};
    const lectureCorrection = wrongTable?{message:'先看输入 x。表里左边的输入从小于 1 的一侧靠近 1，右边的输入从大于 1 的一侧靠近 1。再看输出 f(x)，两边都越来越接近 2。'}:pageIssue&&supportGoals.readingSupport(resolved.unit.id,resolved.visibleLecture.page,'L3');
    const text=validation.valid?originalText:protectedReply||firstReviewCue||firstReadingCue||lectureCorrection?.message||prompt.responseGuard?.guidedStep?.correction||(pointFacts?pointCheck.explanation(pointFacts):(prompt.contextAudit.activeCheckId&&supportContext?.lastCompletedCheck?.explanation)||authoredMath.correctionForQuestion(prompt.guidance.focusQuestionId,validation.issues)||authoredMath.forQuestion(prompt.guidance.focusQuestionId,supportContext?.scaffoldLevel||'L3')?.text||'先把这一小步的算式写出来，我们核对各个数值，再继续。');
    const example=validation.valid&&!prompt.responseGuard.independentCheckInProgress&&!prompt.contextAudit.activeCheckId&&(!resolved.isQuiz||quizSubmitted)
      &&stageGuidance.requestedExampleLead(resolved.interactiveStage||{scope:resolved.unit.knowledgePointId||resolved.unit.id},
        question,text,history,resolved.isQuiz?authoredMath.forQuestion(prompt.guidance.focusQuestionId,'L5')?.text:'');
    return {
      provider: validation.valid?(result.provider || providerInfo.id):'course-math-guard',
      modelAudit: { ...result.modelInfo,
        promptVersion:assistantPrompt.version,
        ...(example?{exampleSource:'courseware'}:{}),
        contextAudit:prompt.contextAudit,
        responseValidation:validation,...(!validation.valid?{replacedModelText:String(result.text||'').slice(0,10000)}:{}),
        promptHash: crypto.createHash("sha256").update(prompt.system + "\n" + prompt.user).digest("hex"),
        latencyMs: Date.now() - generationStarted, maxTokens: 700 },
      text: example?example+'\n\n'+text:text||fallbackReply(),
      policy: prompt.policy,
      guidance: prompt.guidance,
      fallback: !text || !validation.valid
    };
  } catch (error) {
    if(!signal?.aborted)console.warn("Learning assistant provider fallback:",error.code||error.name,error.status||error.httpStatus||'',error.transport?.networkFailureCode||'');
    return {
      provider: "fallback",
      modelAudit:{requestedModel:process.env.LEARNING_ASSISTANT_MODEL||llm.runtimeInfo().model,
        contextAudit:prompt.contextAudit,
        promptVersion:assistantPrompt.version,
        failureCode:error.code||error.name,httpStatus:error.status||error.httpStatus||null,causeCode:error.causeCode||null,retryAfterMs:error.retryAfterMs||null,reportedModel:error.reportedModel||null,transport:error.transport||null,...error.modelTiming,
        promptHash:crypto.createHash('sha256').update(prompt.system+'\n'+prompt.user).digest('hex'),latencyMs:Date.now()-generationStarted},
      text: fallbackReply(),
      policy: prompt.policy,
      guidance: prompt.guidance,
      fallback: true
    };
  }
}

async function generateInterventionDecision({ resolved, signal, history = [] }) {
  const providerInfo = assistantProviderInfo();
  const fallback = () => learningAssistant.deterministicInterventionDecision({ resolved, signal });
  if (!providerInfo.live) {
    return { provider: providerInfo.id, decision: fallback(), fallback: false };
  }
  const prompt = learningAssistant.buildInterventionPrompt({ resolved, signal, history });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const result = await llm.completeChat({
      system: prompt.system,
      user: prompt.user,
      jsonHint: true,
      maxTokens: 340,
      model: String(
        process.env.LEARNING_ASSISTANT_MODEL
        || process.env.OPENAI_COMPATIBLE_MODEL
        || ""
      ).trim() || undefined,
      signal: controller.signal
    });
    return {
      provider: result.provider || providerInfo.id,
      decision: learningAssistant.parseInterventionDecision(result.text, { resolved, signal }),
      fallback: false
    };
  } catch (error) {
    console.warn("Learning assistant intervention fallback:", error.message);
    return { provider: "fallback", decision: fallback(), fallback: true };
  } finally {
    clearTimeout(timeout);
  }
}

async function handleManagedProactiveIntervention({
  res,
  auth,
  resolved,
  signal,
  quizAttempt,
  sceneType,
  trustedEvidence = null,
  responseExtras = {}
}) {
  const now = new Date();
  const participation = proactiveParticipationForUser(auth.participant.id);
  const assignment = proactiveAssignmentForUser(auth.participant.id);
  const policyScopeKey = boundedLearningText(
    resolved.unit.knowledgePointId || resolved.unit.id,
    180
  );
  const studentPreference = proactiveStudentPreference(
    auth.participant.id,
    policyScopeKey
  );
  // Navigation is settled by the versioned learning snapshot. A delayed candidate
  // for the previous unit must not close help in the current lesson.
  let policyState = assignment
    ? db.getProactivePolicyState(
        auth.participant.id,
        proactiveStudyConfig.experimentId,
        policyScopeKey
      ) || {}
    : {};
  policyState = {
    ...policyState,
    student_preference: studentPreference
  };
  const policyStateBefore = proactivePolicyStateSnapshot(policyState);
  const generation=db.currentLearningGeneration(auth.participant.id);
  const researchRun=threeArmStudy.get(auth.participant.id);
  let evidence = mergeProactiveEvidence(
    proactiveEvidenceForRequest({
      userId: auth.participant.id,
      resolved,
      signal,
      quizAttempt,
      policyState,
      now: now.getTime()
    }),
    trustedEvidence
  );
  let interventionBudget = proactiveInterventionBudgetInfo(auth.participant.id, now);
  const experimentRuntime = proactiveExperimentRuntime();
  const policyRuntime = {
    ...experimentRuntime,
    participationStatus: participation?.status || "not_enrolled"
  };

  // ---- 既有分配台账与规则策略 -------------------------------------------
  // 条件按**参与者内置换区块**分配，所以序号必须跨知识点连续编号。
  const decisionSequence = db.proactiveDecisionCountForUser(
    auth.participant.id,
    proactiveStudyConfig.experimentId
  ) + 1;
  // 保留旧协议的分配字段供历史导出兼容。当前决策来源统一为规则，
  // 不再把 adaptive 标签解释为模型调用。triggerTimingAssigned 仅是分配记录：
  // 本系统没有实施对应随机延迟，不能把它作为已执行的时机操纵。
  const decisionCondition = proactivity.assignDecisionCondition({
    participantId: auth.participant.id,
    decisionSequence,
    salt: proactiveStudyConfig.assignmentSalt || proactiveStudyConfig.experimentId
  });
  // 随机化的单位是**知识点**，不是决策点。干跑实测显示一个知识点通常只有 1–2 次
  // 干预机会（10 分钟冷却 > 每个知识点约 5 分钟的学习时间），决策点层面每格只有
  // 30–90 个观测，撑不起 2×2。
  const chapterPoints = learningRoute.chapters
    .find((entry) => entry.id === proactiveStudyConfig.chapterId)
    ?.modules.flatMap((module) => module.knowledgePoints || []) || [];
  const policyScopePointId = resolved.unit.knowledgePointId || resolved.unit.id;
  const knowledgePointIndex = Math.max(0, chapterPoints.findIndex(
    (entry) => entry.id === policyScopePointId
  ));
  const knowledgePointAssignment = proactivity.assignKnowledgePointCondition({
    participantId: auth.participant.id,
    knowledgePointIndex,
    knowledgePointCount: Math.max(2, chapterPoints.length),
    salt: proactiveStudyConfig.assignmentSalt || proactiveStudyConfig.experimentId
  });
  // Unsubmitted assessments are protected before any assistance decision.
  const assessmentProtected = proactivePolicy._internals.protectedAssessmentStage({
    isQuiz: resolved.isQuiz,
    phase: resolved.unit.phase || "",
    quizSubmitted: resolved.quizSubmitted
  });

  // Deterministic policy scores remain explicitly uncalibrated.
  evidence.decisionSource = "rule";
  const engineeringControl = researchControlStore.read(auth.participant.id);
  const configuredProfile={...researchControls.defaults,...researchControls.effectiveProfile(engineeringControl?.profile)};
  const agentProfile=require('./lib/proactive-policy/classroom-opportunity-rules').turnProfile(configuredProfile,evidence.errorFocus,evidence.distinctFailures);
  evidence.supportFollowups=agentProfile.supportFollowups;
  evidence.followupPolicy=agentProfile.followupPolicy;
  if (engineeringControl) evidence.engineeringControl = engineeringControl;
  evidence.firstLessonCalibratedAt=researchRun?.firstLessonCalibratedAt||null;
  const ordinaryLearning=!researchRun&&learnerEnrollment(auth.participant.id)?.status!=='active'
    &&proactiveStudyConfig.participationMode==='implicit-pilot'&&engineeringControl?.kind!=='preparation_required';
  const protectiveRecovery=Boolean(evidence.coreRecovery&&ordinaryLearning
    &&configuredProfile.proactivity==='reactive'&&studentPreference==='standard');
  const effectivePolicy=protectiveRecovery
    ?researchControls.effectiveConfig(proactiveStudyConfig,{...engineeringControl,profile:{...configuredProfile,proactivity:'fixed',authorityLevel:'A2',supportInquiryEnabled:false}})
    :researchControls.effectiveConfig(proactiveStudyConfig,engineeringControl);

  let evaluationTime = now.getTime();
  if (signal.kind === "quiet_dwell" && signal.boundaryRecheck === true) {
    // An async planner may have taken time while the learner kept working.
    // Refresh deterministic need and boundary facts immediately before policy.
    evaluationTime = Date.now();
    const priorPlannerEvidence = evidence;
    evidence = {
      ...priorPlannerEvidence,
      ...mergeProactiveEvidence(proactiveEvidenceForRequest({
        userId: auth.participant.id, resolved, signal, quizAttempt, policyState,
        now: evaluationTime
      }), trustedEvidence)
    };
  }
  let policyDecision = proactivePolicy.evaluate({
    config: effectivePolicy,
    assignment,
    context: {
      chapterId: resolved.unit.chapterId,
      unitId: resolved.unit.id,
      knowledgePointId: resolved.unit.knowledgePointId || "",
      policyScopeKey,
      unitType:resolved.unit.type,sceneType,
      isQuiz: resolved.isQuiz,
      quizSubmitted: resolved.quizSubmitted,
      phase: resolved.unit.phase || "",
      proactivityPolicy: engineeringControl && ["fixed","adaptive"].includes(engineeringControl.profile.proactivity)
        ? engineeringControl.profile.proactivity : proactivity.proactivityPolicyForCondition(knowledgePointAssignment.condition),
      proactivityCondition: knowledgePointAssignment.condition,
      proactivityAssignmentDigest: knowledgePointAssignment.assignmentDigest,
      knowledgePointIndex
    },
    signal,
    evidence,
    policyState,
    budget: interventionBudget,
    runtime: policyRuntime,
    now: evaluationTime
  });
  // Recording a submitted item is independent of whether another hint may be
  // delivered (for example after the learner disables proactive help).
  if(responseExtras.checkResult && !policyDecision.stateTransition) {
    const life=proactivePolicy.lifecycle.normalize(parseStoredJson(policyState.lifecycle_json||"{}",{}));
    policyDecision={...policyDecision,followupOutcome:{outcome:responseExtras.checkResult.status,checkId:responseExtras.checkResult.checkId},
      stateTransition:{currentLevel:policyState.current_level,lifecycle:{...life,phase:"closed",
        activeVerificationCheckId:"",lastVerificationCheckId:responseExtras.checkResult.checkId,
        lastOutcome:responseExtras.checkResult.status,attemptCount:life.attemptCount+1}}};
  }
  const waitingForBoundary = policyDecision.reasonCodes.includes(
    "quiet_dwell_waiting_for_boundary"
  );
  // 信号校验放在 `evaluate` 之后，是因为受保护测量阶段必须由策略层来回答：
  // 它会落一条 `protected_assessment_stage` 的决策记录，管理端统计
  // （protected_blocks）和事后分析都靠它。如果在路由层先返回 400，
  // "考试期间不打扰"就会被误报成"你的信号发错了"，而且决策记录直接消失。
  //
  // `student_requested_alternative` 不需要校验：它的可信来源是服务端刚核验过的
  // sourceDecisionId，不是客户端声明的"我当时在调参"。
  if (!assessmentProtected && signal.kind !== "student_requested_alternative") {
    const signalCheck = verifyAssistantProactiveSignal({
      resolved,
      signal,
      quizAttempt,
      sceneType,
      evidence
    });
    if (!signalCheck.ok) {
      sendJson(res, signalCheck.status, {
        ok: false,
        code: signalCheck.code,
        message: signalCheck.message
      });
      return;
    }
  }
  const decisionId = crypto.randomUUID();
  if(supportCycles.blocksAutomatic(auth.participant.id,policyScopeKey,generation,{evidence,profile:agentProfile})) {
    policyDecision={...policyDecision,displayAllowed:false,deliveryDecision:"stay_silent",
      reasonCodes:[...policyDecision.reasonCodes,"confirmed_support_cycle_active"]};
    evidence.confirmedSupportCycleId=supportCycles.current(auth.participant.id,policyScopeKey,generation).id;
  }
  agentRuntime.cancelStale(auth.participant.id, generation);
  const delayed = agentRuntime.delayed(auth.participant.id, policyScopeKey, generation);
  if(delayed&&policyDecision.displayAllowed&&evidence.coreRecovery){
    agentRuntime.settle(delayed.id,auth.participant.id,'cancelled','persistent_core_stage_failure');
  }else if (delayed) {
    const samePolicy = delayed.payload.controlRevision === (engineeringControl?.revision || 0)
      && delayed.payload.protocolFingerprint === proactiveProtocolFingerprint;
    // A fresh server decision is required on every attempted delivery, including
    // after a restart or a return from another device.
    if (!samePolicy || !policyDecision.displayAllowed) {
      agentRuntime.settle(delayed.id,auth.participant.id,"cancelled",samePolicy?"fresh_policy_suppressed":"policy_changed");
      evidence.delayedTask={id:delayed.id,status:"cancelled",recheckedAt:now.toISOString()};
    } else if (delayed.status==="ready") {
      evidence.delayedTask={id:delayed.id,status:"ready",recheckedAt:now.toISOString(),initialDecisionId:delayed.payload.decisionId};
    } else {
      policyDecision={...policyDecision,displayAllowed:false,deliveryDecision:"stay_silent",
        reasonCodes:[...policyDecision.reasonCodes,"durable_delay_pending"]};
      evidence.delayedTask={id:delayed.id,status:"queued",dueAt:delayed.due_at};
    }
  } else if (policyDecision.displayAllowed && !policyDecision.stateTransition
      && agentProfile.timingMode==="delayed" && signal.kind!=="student_requested_alternative" && !evidence.coreRecovery) {
    const job=agentRuntime.schedule({user:auth.participant.id,scope:policyScopeKey,generation,kind:"delayed_hint",
      dueMs:agentProfile.delaySeconds*1000,ttlMs:agentProfile.ttlSeconds*1000,
      payload:{decisionId,controlRevision:engineeringControl?.revision || 0,protocolFingerprint:proactiveProtocolFingerprint,
        signalKind:signal.kind,signal:{kind:signal.kind,parameter:signal.parameter || "",dwellSeconds:signal.dwellSeconds || 0},
        unitId:resolved.unit.id,sceneType,initialEvidence:policyDecision.evidencePackage}});
    policyDecision={...policyDecision,displayAllowed:false,deliveryDecision:"stay_silent",
      reasonCodes:[...policyDecision.reasonCodes,"durable_delay_pending"]};
    evidence.delayedTask={id:job.id,status:job.status,dueAt:job.due_at};
  }
  evidence.evidencePackage=policyDecision.evidencePackage;
  evidence.timingContract=policyDecision.timing;
  evidence.interventionPurpose=policyDecision.interventionPurpose||null;
  evidence.supportHistory=agentRuntime.state(auth.participant.id,generation).memory
    .filter(row=>row.scope===policyScopeKey).slice(0,10)
    .map(row=>({sourceId:row.source_id,at:row.created_at,outcome:row.payload.outcome,masteryClaim:false}));
  const consumedPendingBoundary = signal.kind === "quiet_dwell"
    && signal.boundaryRecheck === true
    && evidence.pendingCandidateValid
    && evidence.naturalBoundary;
  const stalePendingBoundary = signal.kind === "quiet_dwell"
    && signal.boundaryRecheck === true
    && !evidence.pendingCandidateValid
    && policyState.pending_candidate_kind === "quiet_dwell";
  if (waitingForBoundary && !evidence.pendingCandidateValid) {
    policyState = db.upsertProactivePolicyState(proactivePolicyStateRecord(
      policyState,
      {
        userId: auth.participant.id,
        scopeKey: policyScopeKey,
        updatedAt: policyDecision.createdAt,
        lastReasonCode: "quiet_dwell_waiting_for_boundary",
        pendingCandidateKind: "quiet_dwell",
        pendingCandidateAt: policyDecision.createdAt,
        pendingCandidateExpiresAt: policyDecision.expiresAt,
        pendingEvidence: {
          candidateDecisionId: decisionId,
          context:{unitId:resolved.unit.id,scopeKey:policyScopeKey,generation,profileRevision:engineeringControl?.revision||0,protocolFingerprint:proactiveProtocolFingerprint},
          minimumDwellSeconds:evidence.minimumDwellSeconds,
          recoveryTarget: evidence.recoveryTarget || null,
          families: evidence.families.filter(family => ["time", "result", "process"].includes(family)),
          dwellSeconds: evidence.dwellSeconds,
          confirmedGapCount: evidence.confirmedGapCount,
          sceneAttemptCount: evidence.sceneAttemptCount || 0,
          sceneAttemptFailures: evidence.sceneAttemptFailures || 0,
          parameterCommitCount: evidence.parameterCommitCount || 0,
          evidenceRefs: evidence.evidenceRefs,
          capturedAt: policyDecision.createdAt,
          initialEvidenceSnapshot: proactiveEvidenceAudit.snapshot(evidence, {
            at: policyDecision.createdAt,
            knowledgePointId: resolved.unit.knowledgePointId || resolved.unit.id,
            unitId: resolved.unit.id
          })
        }
      }
    ));
  } else if (consumedPendingBoundary || stalePendingBoundary) {
    policyState = db.upsertProactivePolicyState(proactivePolicyStateRecord(
      policyState,
      {
        userId: auth.participant.id,
        scopeKey: policyScopeKey,
        updatedAt: policyDecision.createdAt,
        lastReasonCode: consumedPendingBoundary
          ? "quiet_dwell_boundary_consumed"
          : "quiet_dwell_pending_expired",
        pendingCandidateKind: "",
        pendingCandidateAt: "",
        pendingCandidateExpiresAt: "",
        pendingEvidence: {}
      }
    ));
  }

  if (policyDecision.displayAllowed) {
    db.expireProactiveInterventions({
      at: now.toISOString(),
      userId: auth.participant.id,
      experimentId: proactiveStudyConfig.experimentId,
      scopeKey: policyScopeKey
    });
    const openIntervention = db.getOpenProactiveInterventionForScope(
      auth.participant.id,
      proactiveStudyConfig.experimentId,
      policyScopeKey,
      now.toISOString()
    );
    if (openIntervention) {
      evidence.openInterventionId = openIntervention.id;
      policyDecision = {
        ...policyDecision,
        deliveryDecision: "stay_silent",
        displayAllowed: false,
        reasonCodes: Array.from(new Set([
          ...(policyDecision.reasonCodes || []),
          "open_intervention_exists"
        ]))
      };
    }
    if(policyDecision.displayAllowed&&evidence.coreRecovery?.waited
      && require('./lib/proactive-policy/intervention-resolution').issuedForPoint(db.getDbSync(),{
        userId:auth.participant.id,scope:policyScopeKey,generation,experimentId:proactiveStudyConfig.experimentId
      }).some(row=>{
        const prior=parseStoredJson(row.evidence_snapshot_json,{}).coreRecovery;
        return prior?.waited&&prior.attemptId===evidence.coreRecovery.attemptId&&prior.stageId===evidence.coreRecovery.stageId;
      })){
      policyDecision={...policyDecision,displayAllowed:false,deliveryDecision:'stay_silent',
        reasonCodes:[...policyDecision.reasonCodes,'core_recovery_already_offered']};
    }
  }

  let renderedDecision = proactiveSilentAssistantDecision(policyDecision);
  if (policyDecision.displayAllowed) {
    const adapter = proactivePolicy.adapterForChapter(resolved.unit.chapterId);
    const representationUnit = assistantContextIndex.units.get(policyScopeKey);
    const availableSceneTypes = representationUnit?.scenes instanceof Map
      ? Array.from(representationUnit.scenes.keys())
      : [];
    const candidate = adapter?.renderAction?.(policyDecision.action, {
      knowledgePointId: resolved.unit.knowledgePointId || "",
      unitId: resolved.unit.id,
      unitLabel: resolved.unit.unitLabel,
      targetUnitId: policyScopeKey,
      currentSceneType: sceneType,
      availableSceneTypes,
      signal,
      evidence,
      supportLevel: policyDecision.supportLevel,
      quizAttempt
    }) || learningAssistant.deterministicInterventionDecision({
      resolved,
      signal
    });
    if (
      candidate.intervene
      && candidate.action === policyDecision.action
    ) {
      renderedDecision = {
        ...candidate,
        supportLevel: policyDecision.supportLevel,
        learnerOptions: {
          canSnooze: policyDecision.learnerOptions?.canSnooze === true,
          canMuteScope: policyDecision.learnerOptions?.canMuteScope === true,
          canRequestAlternative: policyDecision.learnerOptions
            ?.canRequestAlternative === true
        },
        targetUnitId: candidate.targetUnitId
          || (candidate.action === "switch_representation"
            ? policyScopeKey
            : "")
      };
    } else {
      policyDecision = {
        ...policyDecision,
        deliveryDecision: "stay_silent",
        displayAllowed: false,
        reasonCodes: Array.from(new Set([
          ...(policyDecision.reasonCodes || []),
          "renderer_action_mismatch"
        ]))
      };
      renderedDecision = proactiveSilentAssistantDecision(policyDecision);
    }
  }

  if(pilotStudy.enrolled(auth.participant.id,generation)&&policyDecision.displayAllowed&&renderedDecision.intervene&&!resolved.isQuiz) {
    const source=pilotStudy.observe(auth.participant.id,generation,{source:"candidate",scope:policyScopeKey,
      blockers:pilotProtection(auth.participant.id,generation)?["independent_assessment"]:[],runtime:pilotRuntime(auth.participant.id),
      evidence,decision:{id:decisionId,...policyDecision},teacherFacts:pilotFacts(auth.participant.id,policyScopeKey,resolved.unit.id,generation)});
    if(source?.status==="pending") {
      policyDecision={...policyDecision,displayAllowed:false,deliveryDecision:"stay_silent",reasonCodes:[...policyDecision.reasonCodes,"pilot_measurement_before_support"]};
      renderedDecision=proactiveSilentAssistantDecision(policyDecision);
    }
  }
  if(pilotStudy.activeProbe(auth.participant.id,generation)) {
    policyDecision={...policyDecision,displayAllowed:false,deliveryDecision:"stay_silent",reasonCodes:[...policyDecision.reasonCodes,"pilot_probe_pending"]};
    renderedDecision=proactiveSilentAssistantDecision(policyDecision);
  }
  // Budget, invitation, dispatch, decision and event must succeed together.
  // Only register an in-memory reply target after SQLite confirms the commit.
  const reply = await db.commitLearningWrite(auth.participant.id, () => {
    if (policyDecision.displayAllowed) {
      interventionBudget = consumeAssistantInterventionBudget(auth.participant.id, now);
      if (!interventionBudget.ok) {
        policyDecision = {
          ...policyDecision,
          deliveryDecision: "stay_silent",
          displayAllowed: false,
          reasonCodes: Array.from(new Set([
            ...(policyDecision.reasonCodes || []),
            "intervention_budget_exhausted"
          ]))
        };
        renderedDecision = proactiveSilentAssistantDecision(policyDecision);
      }
    }

    const optionalOpportunity=['exploration_reflection','mastery_enrichment'].includes(signal.kind);
    let needInquiry=null;
    if(policyDecision.displayAllowed && renderedDecision.intervene && !policyDecision.stateTransition
        && !resolved.isQuiz && signal.kind!=="student_requested_alternative"
        && researchControlStore.canUseSupport(auth.participant.id)) {
      const recentCheck=agentRuntime.state(auth.participant.id,generation).memory.find(r=>r.scope===policyScopeKey);
      const latestAnswerAt=Math.max(0,...(evidence.evidenceRefs||[]).filter(r=>["quiz_result","common_independent_probe"].includes(r.sourceType)||r.serverRechecked===true).map(r=>Date.parse(r.capturedAt)||0));
      const inquiryContext={...evidence,independentAttemptSuccess:evidence.independentAttemptSuccess===true||Boolean(recentCheck?.payload.outcome.success===true&&Date.parse(recentCheck.created_at)>latestAnswerAt)};
      if (agentProfile.supportInquiryEnabled === true) {
        needInquiry=supportCycles.invite(auth.participant.id,policyScopeKey,generation,{
          sceneType:sceneType||resolved.sceneType||'slide',evidence:inquiryContext,signal,decisionId,profile:agentProfile,profileRevision:engineeringControl?.revision||0});
        if(needInquiry){
          if(needInquiry.inquiry?.basis==='verified_slide_dwell')policyDecision={...policyDecision,reasonCodes:[...policyDecision.reasonCodes,'verified_slide_dwell']};
          evidence.needInquiry={id:needInquiry.id,stage:"awaiting_student_confirmation",cue:needInquiry.inquiry};
          policyDecision={...policyDecision,displayAllowed:false,deliveryDecision:"stay_silent",
            reasonCodes:[...policyDecision.reasonCodes,"need_confirmation_offered"]};
          renderedDecision=proactiveSilentAssistantDecision(policyDecision);
        } else {
          // A pending/declined/cooling inquiry must never fall through to an
          // unsolicited legacy knowledge hint when the learner chose ask first.
          policyDecision={...policyDecision,displayAllowed:false,deliveryDecision:"stay_silent",
            reasonCodes:[...policyDecision.reasonCodes,"need_confirmation_unavailable"]};
          renderedDecision=proactiveSilentAssistantDecision(policyDecision);
        }
      }
    }
    if(evidence.delayedTask?.status==="ready") {
      const delivered=Boolean(needInquiry)||(policyDecision.displayAllowed && renderedDecision.intervene);
      evidence.delayedTask.status=delivered?"delivered":"cancelled";
    }
    if(policyDecision.displayAllowed && renderedDecision.intervene) {
      const adapter=verificationAdapter(resolved.unit.chapterId,auth.participant.id);
      const sceneGuide=!resolved.isQuiz&&!optionalOpportunity&&policyDecision.action!=='switch_representation'&&require('./lib/courseware/scene-support-guidance')(policyScopeKey,sceneType);
      const observedOpportunity=evidence.classroomOpportunity;
      const liveStage=!resolved.isQuiz&&signal.kind!=='mastery_enrichment'&&policyDecision.action!=='switch_representation'
        &&assistantInteractiveStage(auth.participant.id,resolved);
      const stage=liveStage&&observedOpportunity?.latestCorrect===false&&observedOpportunity.stageId===liveStage.stageId
        ?stageGuidance.fromOpportunity(policyScopeKey,sceneType,observedOpportunity):liveStage;
      const move=stage?.isUnfinishedInteractiveTask&&stageGuidance.guidance(stage,{level:policyDecision.supportLevel});
      const readingPage=!resolved.isQuiz&&sceneType==='slide'&&currentLecturePage(auth.participant.id,policyScopeKey,generation);
      const reading=readingPage&&supportGoals.readingSupport(policyScopeKey,readingPage,policyDecision.supportLevel);
      const challenge=signal.kind==='mastery_enrichment'&&require('./app/shared/core-advanced-challenge').tasks[policyScopeKey];
      if(challenge){
        renderedDecision={...renderedDecision,title:'延伸挑战 · 选做',body:challenge.invitation,invitation:challenge.invitation,
          assistantPrompt:challenge.invitation,replyOptions:[],contentVersion:require('./app/shared/core-advanced-challenge').version};
      }else if(reading){
        const text=reading.message+' '+reading.nextStep;
        renderedDecision={...renderedDecision,title:'一起看看这页讲义',body:text,assistantPrompt:text,lecturePage:readingPage,
          contentVersion:lectureSupport.version,replyOptions:[],invitation:'要一起看一下这页的图或文字吗？'};
      }else if(move){
        const text=stageGuidance.text(move);
        renderedDecision={...renderedDecision,body:text,assistantPrompt:text,invitation:stage.invitation,replyOptions:[],contentVersion:stageGuidance.version};
      }else if(sceneGuide&&policyDecision.supportLevel!=='L5'){
        const text=policyDecision.supportLevel==='L3'?sceneGuide.steps.join(' '):sceneGuide.focus;
        renderedDecision={...renderedDecision,body:text,assistantPrompt:text,contentVersion:'scene-support-guidance-r30'};
      }
      if(resolved.isQuiz&&resolved.quizSubmitted){
        const questionContext=learningAssistant.quizQuestionContext(resolved,renderedDecision.questionId);
        const scaffold=learningAssistant.authoredScaffolds(resolved).forQuestion(questionContext?.questionId,policyDecision.supportLevel);
        if(scaffold){
          renderedDecision={...renderedDecision,body:scaffold.text,assistantPrompt:scaffold.text,
            questionContext,questionId:questionContext.questionId,contentVersion:scaffold.version};
          if(!renderedDecision.replyOptions?.length&&agentProfile.supportFollowups>0)
            renderedDecision.replyOptions=['题目里哪个条件最重要？','我该怎样核对刚才的判断？'];
        }
      }
      if(renderedDecision.action!=='switch_representation'&&!String(renderedDecision.assistantPrompt||'').trim()){
        renderedDecision.assistantPrompt=renderedDecision.body?.trim()||renderedDecision.title?.trim()||'一起看看这一步。哪个条件让你拿不准？';
      }
      const check=adapter?.nextVerificationCheck?.(policyScopeKey,policyDecision.supportLevel,
        parseStoredJson(policyState.lifecycle_json||"{}",{}).lastVerificationCheckId,supportCycles.issuedChecks(auth.participant.id,policyScopeKey,db.currentLearningGeneration(auth.participant.id)),renderedDecision.questionId||'',{stageId:stage?.stageId});
      if(check) {
        const functions={L1:"self_explanation",L2:"concept_hint",L3:"subgoal_prompt",L4:"next_step_scaffold",L5:"worked_example_step"};
        const contract=new proactivePolicy.SupportAction({depth:policyDecision.supportLevel,
          functionType:functions[policyDecision.supportLevel],targetKp:policyScopeKey,
          contentText:renderedDecision.body || renderedDecision.title,
          remainingStudentTask:"学生自行解释判断，再独立完成检查；不自动填写或提交答案。",
          followupCheckId:check.id,contentVersion:renderedDecision.contentVersion || adapter.version || "template-v1"});
        evidence.supportContract={...contract.toJSON(),answerLeakAudit:"teacher_review_pending",checkBinding:"planned_not_yet_issued"};
      }
      const followupConfirmationRequired=signal.kind==='independent_attempt_outcome'
        &&policyDecision.lifecycleOutcome==='continued_friction';
      const authorityLevel=protectiveRecovery?'A2':followupConfirmationRequired?'A1':agentProfile.authorityLevel;
      const receipt=authorityLevel==="A4"
        ? agentRuntime.openHint(auth.participant.id,policyScopeKey,decisionId) : null;
      if(resolved.isQuiz){
        renderedDecision.questionContext=learningAssistant.quizQuestionContext(resolved,renderedDecision.questionId);
        if(renderedDecision.questionContext)renderedDecision.questionId=renderedDecision.questionContext.questionId;
      }
      const attemptEvidence=evidence.classroomOpportunity||evidence.practiceOpportunity;
      if(!resolved.isQuiz&&signal.kind==='task_difficulty'&&attemptEvidence?.latestAt&&['slip','concept'].includes(evidence.errorFocus)){
        renderedDecision.predictionSignal={signalFamily:evidence.errorFocus,at:attemptEvidence.latestAt};
      }else if(evidence.slideDwellTriggered||evidence.unproductiveStageDwell){
        const signalFamily=evidence.slideDwellTriggered?(evidence.slideBacktrackFromFailure?'slideBacktrackFromFailure':'slide_dwell'):'unproductive_stage_dwell';
        renderedDecision.predictionSignal={signalFamily,at:now.getTime()};
      }
      Object.assign(renderedDecision,{kind:signal.kind,errorFocus:evidence.errorFocus,stageId:stage?.stageId||evidence.stageId,distinctFailures:evidence.distinctFailures,
        supportFollowups:agentProfile.supportFollowups,followupPolicy:agentProfile.followupPolicy});
      if(agentProfile.supportFollowups===0||agentProfile.followupPolicy==='on_request')renderedDecision.replyOptions=[];
      renderedDecision.presentationFormat=agentProfile.presentationFormat;
      renderedDecision.followupConfirmationRequired=followupConfirmationRequired;
      renderedDecision.authority={level:authorityLevel,autoExpanded:Boolean(receipt),
        receiptId:receipt?.id||"",permissionId:receipt?.permission_id||"",reversibleAction:"expand_hint_only"};
      evidence.authority=renderedDecision.authority;
      if(protectiveRecovery)renderedDecision.coreStallAssist=true;
      if(!resolved.isQuiz&&policyDecision.action!=='switch_representation') {
        renderedDecision.activity=move||reading?null:require('./lib/support-activity').create({scope:policyScopeKey,sceneType,plan:{primaryGoal:'cognitive',knowledgeScaffoldLevel:policyDecision.supportLevel}});
        renderedDecision.assistanceActions=!challenge&&!protectiveRecovery&&['A2','A3','A4'].includes(authorityLevel)?require('./lib/agent-assistance-actions').list(policyScopeKey,renderedDecision.stageId):[];
        renderedDecision.toolActions=[];
      }
      renderedDecision.supportSpec=require('./lib/support-spec').create({id:decisionId,run:threeArmStudy.get(auth.participant.id),scope:policyScopeKey,sceneType,
        profileRevision:engineeringControl?.revision,profile:agentProfile,content:renderedDecision,supportLevel:policyDecision.supportLevel,
        expiresAt:policyDecision.expiresAt,source:'template',contentVersion:renderedDecision.contentVersion || adapter?.version});
      evidence.supportSpec=renderedDecision.supportSpec;
    }

    if (
      policyDecision.stateTransition
      && proactivePolicy.lifecycle.isLifecycleAction(policyDecision.action)
      && !policyDecision.displayAllowed
    ) {
      const deliveryReason = [
        "intervention_budget_exhausted",
        "open_intervention_exists",
        "renderer_action_mismatch",
        "shadow_mode_suppressed",
        "control_condition_suppressed",
        "experiment_arm_display_suppressed",
        "arm_support_ceiling",
        "arm_representation_switch_disabled"
      ].find((code) => policyDecision.reasonCodes.includes(code))
        || "delivery_suppressed";
      const closedTransition = proactivePolicy.lifecycle.closeUndeliveredAction({
        transition: policyDecision.stateTransition,
        deliveryReason
      });
      policyDecision = {
        ...policyDecision,
        lifecycleOutcome: "support_escalation_not_delivered",
        stateTransition: closedTransition,
        followupOutcome: closedTransition.followupOutcome,
        reasonCodes: Array.from(new Set([
          ...(policyDecision.reasonCodes || []),
          "support_escalation_not_delivered"
        ]))
      };
    }

    const priorLifecycle = proactivePolicy.lifecycle.normalize(
      parseStoredJson(policyState.lifecycle_json || "{}", {})
    );
    if (policyDecision.followupOutcome && priorLifecycle.activeInterventionId) {
      db.updateProactiveInterventionFollowup({
        userId: auth.participant.id,
        interventionId: priorLifecycle.activeInterventionId,
        followupOutcome: {
          independentAttempt: {
            ...policyDecision.followupOutcome,
            unitId: resolved.unit.id,
            recordedAt: policyDecision.createdAt
          }
        },
        updatedAt: policyDecision.createdAt
      });
    }
    if (policyDecision.followupOutcome && (evidence.independentAttemptVerified===true || evidence.independentAttemptDeclined===true)
        && evidence.verificationCheckId) {
      agentRuntime.remember({user:auth.participant.id,scope:policyScopeKey,generation,
        sourceId:`${generation}:${priorLifecycle.activeInterventionId}:${evidence.verificationCheckId}`,
        outcome:{...policyDecision.followupOutcome,...responseExtras.checkResult,checkId:evidence.verificationCheckId,
          success:evidence.independentAttemptDeclined===true?null:evidence.independentAttemptSuccess===true},reviewHours:agentProfile.reviewAfterHours});
    }
    if (policyDecision.stateTransition) {
      const transition = policyDecision.stateTransition;
      let cooldownUntil=Number(transition.cooldownMs)>0?new Date(Date.parse(policyDecision.createdAt)+transition.cooldownMs).toISOString():policyState.cooldown_until||'';
      const nextLifecycle={...transition.lifecycle,lastOutcomeAt:policyDecision.createdAt};
      if(engineeringControl && (responseExtras.checkResult || evidence.independentAttemptVerified) && ['exited','closed','maximum_support_reached'].includes(nextLifecycle.phase)){
        const timing=require('./lib/proactive-policy/intervention-resolution').responseTiming('independent_check_finished',0,agentProfile.cooldownSeconds);
        cooldownUntil=new Date(Date.parse(policyDecision.createdAt)+timing.cooldownMs).toISOString();
        nextLifecycle.lastTimedResponse={resolution:'independent_check_finished',at:policyDecision.createdAt,until:cooldownUntil,
          stageId:priorLifecycle.lastTimedResponse?.stageId||evidence.stageId,sceneType};
      }
      policyState = db.upsertProactivePolicyState(proactivePolicyStateRecord(
        policyState,
        {
          userId: auth.participant.id,
          scopeKey: policyScopeKey,
          updatedAt: policyDecision.createdAt,
          lastReasonCode: policyDecision.lifecycleOutcome
            || "lifecycle_state_updated",
          currentLevel: transition.currentLevel || policyState.current_level || "L0",
          fadeLevel: Number(
            transition.fadeLevel ?? policyState.fade_level ?? 0
          ),
          cooldownUntil,lifecycle:nextLifecycle
        }
      ));
    }
    const policyStateAfter = proactivePolicyStateSnapshot(policyState);

    // Keep experimental conditions with the evidence used by the analysis export.
    evidence.proactivityCondition = knowledgePointAssignment.condition;
    evidence.proactivityPolicy = proactivity.proactivityPolicyForCondition(
      knowledgePointAssignment.condition
    );
    evidence.proactivityLevel = policyDecision.proactivityLevel;
    evidence.proactivityAssignmentDigest = knowledgePointAssignment.assignmentDigest;
    evidence.knowledgePointIndex = knowledgePointIndex;
    evidence.decisionSequence = decisionSequence;
    // 分配到的时机格 —— 只作协变量/依从性分析用。这一维没有被真正实施（见上文注释），
    // 所以字段名带 Assigned 后缀，避免后来的人把它误读成"学生实际经受的时机操纵"。
    evidence.triggerTimingAssigned = decisionCondition.triggerTiming;

    // Persist after annotating: the analysis export must receive the same source,
    // condition and two-snapshot audit that the live projection receives.
    const decisionRecord = proactiveDecisionRecord({
      decisionId, userId: auth.participant.id, assignment, policyDecision, evidence,
      budget: interventionBudget, policyStateBefore, policyStateAfter
    });

    const interventionId = policyDecision.displayAllowed && renderedDecision.intervene ? crypto.randomUUID() : "";
    const intervention = interventionId ? {
      id: interventionId,
      decision_id: decisionId,
      user_id: auth.participant.id,
      status: "offered",
      presentation: renderedDecision,
      created_at: policyDecision.createdAt,
      updated_at: policyDecision.createdAt
    } : null;
    const decisionEvent = {
      id: `${decisionId}:event`,
      user_id: auth.participant.id,
      learning_generation: decisionRecord.learning_generation,
      type: "interaction",
      payload: {
        schemaVersion: 1,
        eventType: policyDecision.decision === "intervene"
          ? "proactive_decision_intervene"
          : "proactive_decision_silent",
        source: "proactive_policy",
        chapterId: resolved.unit.chapterId,
        unitId: resolved.unit.id,
        sceneType,
        research: {
          experimentId: proactiveStudyConfig.experimentId,
          condition: policyDecision.condition || "unassigned",
          cohort: assignment?.cohort || proactiveStudyConfig.cohort || "",
          ...(researchRun ? {runId:researchRun.id,kind:researchRun.mode,protocolFingerprint:researchRun.protocolFingerprint} : {})
        },
        data: {
          decisionId,
          interventionId,
          policyMode: proactiveStudyConfig.mode,
          policyVersion: proactiveStudyConfig.policyVersion,
          contractVersion: proactiveStudyConfig.contractVersion,
          adapterVersion: proactiveStudyConfig.adapterVersion,
          candidateKind: signal.kind,
          interventionPurpose:policyDecision.interventionPurpose||null,
          policyDecision: policyDecision.decision,
          deliveryDecision: policyDecision.deliveryDecision,
          action: policyDecision.action,
          supportLevel: policyDecision.supportLevel,
          reasonCodes: policyDecision.reasonCodes
        },
        timing: {
          clientAt: policyDecision.createdAt,
          durationMs: 0
        }
      },
      created_at: policyDecision.createdAt
    };
    db.insertProactiveDecision(decisionRecord);
    if (intervention) db.insertProactiveIntervention(intervention);
    db.insertEvent(decisionEvent);
    if(delayed?.status==="ready" && evidence.delayedTask?.id===delayed.id) {
      agentRuntime.settle(delayed.id,auth.participant.id,interventionId||needInquiry?"delivered":"cancelled",
        needInquiry?"need_confirmation_offered":interventionId?"fresh_policy_approved":"delivery_guard");
    }

    return {
      ok: true,
      provider: "deterministic-policy",
      fallback: false,
      ...responseExtras,
      decisionId,
      interventionId,
      decision: renderedDecision,
      study: {
        ...proactivePolicy.publicConfig(proactiveStudyConfig),
        participation: publicProactiveParticipation(participation),
        assignment: publicProactiveAssignment(assignment),
        assignmentPending: participation?.status === "enrolled" && !assignment,
        runtime: publicProactiveRuntime(experimentRuntime),
        studentPreference,
        deliveryDecision: policyDecision.deliveryDecision,
        supportCycles: publicSupportCycles(auth.participant.id,generation),
        ...(evidence.openInterventionId?{directOffers:recoverDirectOffer(auth.participant.id,resolved.unit)}:{}),
        observation: require("./lib/proactive-policy/design-space").observation({
          decision: policyDecision, evidence, signal, scopeKey: policyScopeKey, decisionId
        }),
        policyState: publicProactivePolicyState(policyState, {
          studentPreference
        }),
        pendingBoundaryEvaluation: proactivePendingQuietCandidate(
          policyState,
          now.getTime()
        ).valid
      },
      interventionBudget,
      quota: assistantQuotaInfo(auth.participant.id)
    };
  });
  if (reply.interventionId) {
    issueAssistantIntervention(auth.participant.id, resolved, reply.decision, now.getTime(),
      { id: reply.interventionId, decisionId });
  }
  sendJson(res, 200, reply);
}

async function handleApi(req, res, url, {teamResume=false}={}) {
  try {
  if (!checkRateLimit(req, url.pathname)) {
    const retryAfterSeconds = req.rateLimitRetryAfterSeconds;
    res.setHeader('Retry-After', String(retryAfterSeconds));
    sendJson(res, 429, { ok: false, message: "请求过于频繁，请稍后再试。", retryAfterSeconds });
    return;
  }
  if(['/api/learning/support-cycle','/api/learning/assistant','/api/learning/proactive/outcomes','/api/learning/notes','/api/learning/agent-runtime','/api/learning/learner-preferences'].some(prefix=>url.pathname===prefix||url.pathname.startsWith(prefix+'/'))){
    const auth=authenticate(req);
    if(auth&&regulationTransfer.protects(auth.participant.id)){sendJson(res,409,{ok:false,code:'regulation_transfer_protected',message:'调节任务期间暂停原学习帮助与回顾，请使用任务内的规定材料。'});return;}
  }

    if(/^\/api\/learning\/(assistant|support-cycle|agent-runtime|proactive)\b/.test(url.pathname)&&url.pathname!=='/api/learning/proactive/participation'){
      const owner=authenticate(req);if(owner&&threeArmStudy.protects(owner.participant.id)){sendJson(res,409,{ok:false,code:'configuration_judgment_protected',message:'配置判断任务正在独立作答，完成后恢复学习帮助。'});return;}
    }
    if (await researchSitesHttp.handle(req, res, url)) return;
    // ---- Auth ----
    if (req.method === "POST" && url.pathname === "/api/monitoring/errors") {
      const body = await readJsonBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body)
        || Buffer.byteLength(JSON.stringify(body)) > 4096) {
        sendJson(res, 400, { ok: false });
        return;
      }
      errorMonitoring.capture(body, "browser");
      sendJson(res, 202, { ok: true });
      return;
    }
    if (url.pathname === "/api/admin/monitoring" && ["GET", "POST"].includes(req.method)) {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      if (req.method === "POST") {
        const eventId = errorMonitoring.capture({ code: "monitor_test", file: "server.js" });
        const flushed = await errorMonitoring.flush();
        sendJson(res, 200, { ok: true, eventId, flushed,
          message: "测试事件已处理；Sentry接收情况请按事件编号到项目中核对。", data: errorMonitoring.status() });
      } else sendJson(res, 200, { ok: true, data: errorMonitoring.status() });
      return;
    }
    if(req.method==='POST'&&url.pathname===teamInvitations.bridgePath){
      if(!teamInvitations.bridgeAuthorized(req)){sendJson(res,403,{ok:false});return;}
      try {sendJson(res,200,{ok:true,data:teamInvitations.issueBatch(threeArmStudy,db,await readJsonBody(req),basePath)});}
      catch(e){sendJson(res,e.status||500,{ok:false,message:e.message,...(e.data!==undefined?{data:e.data}:{})});}
      return;
    }
    if(req.method==='POST'&&url.pathname==='/api/team-test/start'){
      if(teamTest.channel!=='sequence'||!canUseTestChannel(req)){sendJson(res,404,{ok:false});return;}
      let arm = url.searchParams.get('arm');
      if (arm === null) {
        try {
          const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
          const body = type === 'application/x-www-form-urlencoded'
            ? await readRequestBody(req, raw => Object.fromEntries(new URLSearchParams(raw)))
            : await readJsonBody(req);
          arm = body?.arm;
        } catch {
          sendJson(res,400,{ok:false,message:'请选择有效的测试分组。'});return;
        }
      }
      if (arm === null || arm === undefined || arm === '') arm = 'random';
      if (!['random','A','B','C'].includes(arm)) {
        sendJson(res,400,{ok:false,message:'请选择随机分组或 A、B、C 中的一组。'});return;
      }
      const invite=threeArmStudy.issueTeamParticipantInvite({sessionId:'团队内测',arm});
      const token=db.createRegistrationLink(invite.code,Date.now()+registrationLinkPolicy.ttlMs);
      res.writeHead(303,{Location:basePath+'/?study=assigned&registration='+encodeURIComponent(token),'Cache-Control':'no-store','Referrer-Policy':'strict-origin'});
      res.end();return;
    }
    if (req.method === "GET" && url.pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        time: nowIso(),
        appVersion: researchConfig.appVersion,
        basePath,
        sixDimensionDemo: researchControlStore.enabled && process.env.RESEARCH_CONTROLS_DEMO === "true"
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/research/config") {
      const selected=mathIndexesForUser(authenticate(req)?.participant.id);
      const courseVersion = String(selected.route?.versionId || "").slice(0, 120);
      sendJson(res, 200, {
        ok: true,
        data: { ...researchConfig, courseVersion, courseAssessmentFingerprint:selected.fingerprint }
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/auth/status") {
      const localBypass = isLoopbackAdminRequest(req);
      const openAccess = false;
      sendJson(res, 200, {
        ok: true,
        data: {
          authenticated: checkAdmin(req),
          localBypass,
          openAccess,
          authMode: 'protected',
          passwordSalt: process.env.ADMIN_PASSWORD_SALT || undefined,
          tokenRequired: !localBypass
        }
      });
      return;
    }

    if (await systemAnnouncementApi.handle({
      req,
      res,
      url,
      db,
      authenticate,
      checkAdmin,
      readJsonBody,
      sendJson
    })) return;

    if (req.method === "GET" && learningRouteApiPaths.has(url.pathname)) {
      if (!publicLearningRouteJson) {
        sendJson(res, 404, { ok: false, message: "未找到多场景自适应学习路线。" });
        return;
      }
      sendPublicLearningRoute(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === flowTestRouteApiPath) {
      if (!checkAdmin(req)) {
        sendJson(res, 403, { ok: false, message: "需要管理员密码。" });
        return;
      }
      if (!flowTestRouteJson) {
        sendJson(res, 404, { ok: false, message: "未找到课件检视路线。" });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      send(res, 200, flowTestRouteJson, "application/json; charset=utf-8");
      return;
    }

    if (["/api/course/flow-test-materials", "/api/teacher-review", "/api/teacher-review/signature"].includes(url.pathname)
      && !canReviewMaterials(req)) {
      sendJson(res, 403, {ok:false, message:"请输入教师审阅口令。"}); return;
    }
    if (url.pathname === '/api/course/flow-test-materials' && req.method === 'GET') {
      const catalog=require('./lib/flow-test-materials').build({route:learningRoute,protocol:threeArmStudy.protocol()});
      sendJson(res,200,{ok:true,data:catalog});return;
    }
    if (url.pathname === '/api/teacher-review' && ['GET','POST'].includes(req.method)) {
      try {
        const catalog=require('./lib/flow-test-materials').build({route:learningRoute,protocol:threeArmStudy.protocol()});
        const store=require('./lib/teacher-collaboration').createStore({db});
        const data=req.method==='GET'?store.state(catalog):store.mutate(catalog,await readJsonBody(req));
        sendJson(res,200,{ok:true,data});
      } catch(error){sendJson(res,error.status||500,{ok:false,message:error.message});}
      return;
    }
    if(url.pathname === '/api/teacher-review/signature' && req.method==='GET'){
      try {const saved=require('./lib/teacher-collaboration').createStore({db}).signature(url.searchParams.get('id'));sendJson(res,200,{ok:true,data:saved});}
      catch(error){sendJson(res,error.status||500,{ok:false,message:error.message});}return;
    }

    if (req.method === "GET" && url.pathname === "/api/course/openmaic-audio-map") {
      const resourceRoot = String(url.searchParams.get("root") || "").replace(/^resources[\\/]/, "").replace(/\\/g, "/");
      if (!/^open-maic\/[^/]+$/.test(resourceRoot)) {
        sendJson(res, 400, { ok: false, message: "资源路径不正确。" });
        return;
      }
      const indexPath = path.join(root, "resources", resourceRoot, "index.json");
      const manifestPath = fs.existsSync(indexPath) ? indexPath : path.join(root, "resources", resourceRoot, "manifest.json");
      const resolved = path.resolve(manifestPath);
      const openMaicRoot = path.resolve(root, "resources", "open-maic");
      if (!resolved.startsWith(openMaicRoot + path.sep) || !fs.existsSync(resolved)) {
        sendJson(res, 404, { ok: false, message: "未找到音频映射。" });
        return;
      }
      const manifest = JSON.parse(fs.readFileSync(resolved, "utf8"));
      const scenes = (manifest.scenes || []).filter(scene => scene.type !== "quiz").map((scene) => ({
        order: scene.order,
        title: scene.title || "",
        actions: require("./lib/course-playback").publicActions(scene.actions)
      })).filter((scene) => scene.actions.length);
      sendJson(res, 200, { ok: true, resourceRoot, scenes });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/admin/registration-invites") {
      if (!checkAdmin(req)) { sendJson(res, 403, {ok:false, message:"需要管理员身份。"}); return; }
      const {count} = await readJsonBody(req);
      if (!Number.isInteger(count) || count < 1 || count > 100) {
        sendJson(res, 400, {ok:false, message:"每批可发放 1–100 个邀请码。"}); return;
      }
      const expiresMs = Date.now() + 24 * 3600000;
      const codes = db.createRegistrationInvites(count, expiresMs);
      db.saveNow();
      sendJson(res, 200, {ok:true, data:{codes, expiresAt:new Date(expiresMs).toISOString()}}); return;
    }

    if (req.method === "POST" && url.pathname === "/api/admin/participant-password") {
      if (!checkAdmin(req)) { sendJson(res, 403, {ok:false, message:"需要管理员身份。"}); return; }
      const {participantId} = await readJsonBody(req);
      const user = typeof participantId === "string" && db.getUser(participantId);
      if (!user || user.id.startsWith("study_") || user.id.startsWith("reviewer-local-")) {
        sendJson(res, 404, {ok:false, message:"找不到该学习账号，请核对原账号 ID。"}); return;
      }
      const password = crypto.randomBytes(18).toString("base64url");
      const ts = nowIso();
      db.authTransaction(() => {
        db.updateUserProfile(user.id, {passwordHash:hashPassword(password), passwordUpdatedAt:ts});
        db.revokeOtherSessions(user.id, "", ts);
        db.clearAuthFailure(authBucket("login",user.id));
        db.clearAuthFailure(authBucket("change",user.id));
        db.insertEvent({id:crypto.randomUUID(), user_id:user.id, type:"admin_password_reset", payload:{}, created_at:ts});
      });
      db.saveNow();
      sendJson(res, 200, {ok:true, data:{password}}); return;
    }

    if (req.method === "POST" && url.pathname === "/api/auth/register") {
      const body = await readJsonBody(req);
      const registrationToken = String(body.registrationToken || "").trim();
      const linkedRegistration = registrationToken && registrationLinksEnabled ? db.getRegistrationLink(registrationToken) : null;
      if (registrationToken && !linkedRegistration) {
        sendJson(res, 403, {ok:false, field:"registrationToken", message:"注册链接无效、已使用或已过期。"}); return;
      }
      const experimentRegistration = req.headers['x-study-arm'] === 'assigned' || Boolean(linkedRegistration);
      const inputNickname = cleanNickname(body.nickname);
      const linkedCode = linkedRegistration ? String(linkedRegistration.cqCode).toUpperCase() : "";
      const cqCode = linkedCode || (experimentRegistration ? String(body.cqCode || inputNickname).trim().toUpperCase() : "");
      const nickname = experimentRegistration ? (linkedRegistration ? inputNickname : "") : inputNickname;
      const email = cleanEmail(body.email);
      const code = String(body.inviteCode || "").trim().toLowerCase();
      const needsInvite = !linkedRegistration && (experimentRegistration || !isLocalDevelopmentRequest(req) || Boolean(code));
      if (needsInvite && !db.validRegistrationInvite(code)) {
        sendJson(res, 403, {ok:false, field:"inviteCode", message:"请向实验员领取有效的一次性注册邀请码。"}); return;
      }
      const password = body.password;
      if (experimentRegistration && !/^CQ-[0-9A-F]{20}$/.test(cqCode)) {
        sendJson(res, 400, {ok:false, field:'cqCode', message:'请输入主试发放的完整 CQ 编号。'}); return;
      }
      if (!experimentRegistration && !nickname && !email) {
        sendJson(res, 400, { ok: false, message: "请至少填写昵称或邮箱。", field: "identity" });
        return;
      }
      if (!isValidNickname(nickname)) {
        sendJson(res, 400, { ok: false, message: "昵称需要 2-24 个字符。", field: "nickname" });
        return;
      }
      if (email && !isValidEmail(email)) {
        sendJson(res, 400, { ok: false, message: "邮箱格式不正确。", field: "email" });
        return;
      }
      if (!isUsablePassword(password, nickname, email, 12) || (cqCode && !isUsablePassword(password, cqCode, "", 12))) {
        sendJson(res, 400, { ok: false, message: passwordGuidance, field: "password" });
        return;
      }
      const timestamp = nowIso();
      const nicknameNorm = normalizeIdentity(nickname);
      const emailNorm = normalizeEmail(email);
      const conflict = profileConflict(nicknameNorm, emailNorm);
      if (conflict) { sendJson(res, 409, {ok:false, ...conflict}); return; }
      const participantId = "participant-" + crypto.randomUUID();
      let token;
      try {
        db.authTransaction(() => {
          if (linkedRegistration) {
            const consumedCode=db.consumeRegistrationLink(registrationToken);
            if (consumedCode !== linkedCode) throw Object.assign(new Error("注册链接无效、已使用或已过期。"),{status:403});
          } else if (needsInvite) db.consumeRegistrationInvite(code);
          db.upsertUser(participantId, nickname, timestamp, timestamp, {
            nicknameNorm, email, emailNorm, passwordHash:hashPassword(password), passwordUpdatedAt:timestamp
          });
          if (experimentRegistration) threeArmStudy.claimRegistrationCode(participantId, cqCode);
          token = issueSession(participantId, timestamp);
          db.insertEvent({id:crypto.randomUUID(), user_id:participantId, type:"register",
            payload:{nickname, hasEmail:Boolean(email)}, created_at:timestamp});
        });
      } catch (error) {
        if (sendIdentityConstraintError(res, error)) return;
        throw error;
      }
      const user = db.getUser(participantId);
      db.saveNow();
      sendJson(res, 200, { ok: true, participant: publicParticipantForRequest(req,user), token });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      const body = await readJsonBody(req);
      const identifier = cleanLoginIdentifier(body.identifier || body.nickname || body.email);
      const password = String(body.password || "");
      if (!identifier || !password) {
        sendJson(res, 400, { ok: false, message: teamResume?"请填写 CQ 编号和密码。":"请填写昵称或邮箱，并输入密码。", field: !identifier ? "identifier" : "password" });
        return;
      }
      const timestamp = nowIso();
      const cqLogin = /^CQ-[0-9A-F]{20}$/i.test(identifier);
      const assignedEntry = teamResume || req.headers['x-study-arm'] === 'assigned';
      const ownerId = cqLogin ? threeArmStudy.ownerForRegistrationCode(identifier) : "";
      const user = assignedEntry ? (ownerId ? db.getUser(ownerId) : null) : findUserByIdentifier(identifier);
      const bucket = authBucket("login", user?.id || normalizeIdentity(identifier));
      if (authThrottled(res, bucket)) return;
      const verified = password.length <= 144 && verifyPassword(password, user?.password_hash || dummyPasswordHash);
      if (!verified || !user?.password_hash) {
        db.recordAuthFailure(bucket, Date.now(), authAttemptWindowMs);
        sendJson(res, 401, {ok:false, code:"invalid_credentials", message:"账号或密码不正确。如需恢复原账号，请联系实验员。"});
        return;
      }
      if (!isUsablePassword(password, user.nickname, user.email)) {
        db.recordAuthFailure(bucket, Date.now(), authAttemptWindowMs);
        sendJson(res, 403, {ok:false, message:"原密码安全性不足，请联系实验员核验身份并恢复原账号。"}); return;
      }
      db.clearAuthFailure(bucket);
      db.upsertUser(user.id, user.nickname || "", user.created_at || timestamp, timestamp, {
        nickname: user.nickname || "",
        nicknameNorm: user.nickname_norm || normalizeIdentity(user.nickname || ""),
        email: user.email || "",
        emailNorm: user.email_norm || normalizeEmail(user.email || ""),
        passwordHash: user.password_hash || "",
        passwordUpdatedAt: user.password_updated_at || "",
        profileUpdatedAt: user.profile_updated_at || ""
      });
      const token = issueSession(user.id, timestamp);
      db.insertEvent({
        id: crypto.randomUUID(),
        user_id: user.id,
        type: "login",
        payload: { via: ownerId ? "cq_code" : isValidEmail(normalizeEmail(identifier)) ? "email" : "nickname" },
        created_at: timestamp
      });
      const updated = db.getUser(user.id);
      if(teamResume){
        teamInvitations.learnerCookie(res);
        sendJson(res, 200, {ok:true,token});
      }else sendJson(res, 200, { ok: true, participant: publicParticipantForRequest(req,updated), token });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/auth/profile") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const nickname = cleanNickname(body.nickname);
      const email = cleanEmail(body.email);
      const currentNickname = auth.participant.nickname || "";
      const currentEmail = auth.participant.email || "";
      const noChange = nickname === currentNickname && email === currentEmail;
      if (noChange) {
        sendJson(res, 200, { ok: true, participant: publicParticipantForRequest(req,db.getUser(auth.participant.id)) });
        return;
      }
      if (auth.participant.profile_updated_at) {
        sendJson(res, 403, {
          ok: false,
          field: "profile",
          message: "账号信息只能修改一次，已不能再次修改。"
        });
        return;
      }
      if (!nickname && !email) {
        sendJson(res, 400, { ok: false, message: "昵称和邮箱至少保留一个。", field: "identity" });
        return;
      }
      if (!isValidNickname(nickname)) {
        sendJson(res, 400, { ok: false, message: "昵称需要 2-24 个字符。", field: "nickname" });
        return;
      }
      if (email && !isValidEmail(email)) {
        sendJson(res, 400, { ok: false, message: "邮箱格式不正确。", field: "email" });
        return;
      }
      const nicknameNorm = normalizeIdentity(nickname);
      const emailNorm = normalizeEmail(email);
      const conflict = profileConflict(nicknameNorm, emailNorm, auth.participant.id);
      if (conflict) {
        sendJson(res, 409, { ok: false, message: conflict.message, field: conflict.field });
        return;
      }
      const timestamp = nowIso();
      let updated = null;
      try {
        updated = db.updateUserProfile(auth.participant.id, {
          nickname,
          nicknameNorm,
          email,
          emailNorm,
          profileUpdatedAt: timestamp,
          lastSeenAt: timestamp
        });
      } catch (error) {
        if (sendIdentityConstraintError(res, error)) return;
        throw error;
      }
      if (!updated) {
        sendJson(res, 404, { ok: false, message: "账号不存在，请重新登录。" });
        return;
      }
      db.insertEvent({
        id: crypto.randomUUID(),
        user_id: auth.participant.id,
        type: "profile_update",
        payload: { hasNickname: Boolean(nickname), hasEmail: Boolean(email) },
        created_at: timestamp
      });
      sendJson(res, 200, { ok: true, participant: publicParticipantForRequest(req,updated) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/auth/password") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const attemptKey = authBucket("change", auth.participant.id);
      if (authThrottled(res, attemptKey)) return;
      const currentPassword = String(body.currentPassword || ""), newPassword = String(body.newPassword || "");
      if (!verifyPassword(currentPassword, auth.participant.password_hash)) {
        db.recordAuthFailure(attemptKey, Date.now(), authAttemptWindowMs);
        sendJson(res, 400, { ok: false, message: "当前密码不正确。" }); return;
      }
      if (!isUsablePassword(newPassword, auth.participant.nickname, auth.participant.email) || newPassword === currentPassword) {
        sendJson(res, 400, { ok: false, message: "新密码必须与原密码不同。" + passwordGuidance }); return;
      }
      const timestamp = nowIso();
      db.authTransaction(() => {
        db.updateUserProfile(auth.participant.id, { passwordHash: hashPassword(newPassword), passwordUpdatedAt: timestamp });
        db.revokeOtherSessions(auth.participant.id, auth.token, timestamp);
        db.insertEvent({ id: crypto.randomUUID(), user_id: auth.participant.id, type: "password_changed", payload: {}, created_at: timestamp });
        db.clearAuthFailure(attemptKey);
      });
      db.saveNow();
      sendJson(res, 200, { ok: true, message: "密码已更新，其他登录会话已退出。账号和学习记录保持不变。" }); return;
    }

    if (req.method === "POST" && url.pathname === "/api/auth/logout") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (auth) db.revokeSession(auth.token, nowIso());
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/auth/me") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      sendJson(res, 200, { ok: true, participant: publicParticipantForRequest(req,auth.participant) });
      return;
    }

    // ---- Learning Feedback ----
    if (req.method === "POST" && url.pathname === "/api/learning/feedback") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) {
        sendJson(res, 401, { ok: false, message: "请先登录。" });
        return;
      }
      const normalized = feedback.normalizeFeedbackInput(body);
      if (!normalized.ok) {
        sendJson(res, 400, normalized);
        return;
      }
      const validatedTarget = feedback.validateCoursewareFeedbackTarget(
        normalized.value,
        coursewareFeedbackTargetLookup
      );
      if (!validatedTarget.ok) {
        sendJson(res, 400, validatedTarget);
        return;
      }
      const feedbackValue = validatedTarget.value;
      const feedbackId = crypto.randomUUID();
      const timestamp = nowIso();
      db.insertFeedback({
        id: feedbackId,
        user_id: auth.participant.id,
        ...feedbackValue,
        created_at: timestamp
      });
      db.insertEvent({
        id: crypto.randomUUID(),
        user_id: auth.participant.id,
        type: "feedback_submit",
        payload: {
          feedbackId,
          feedbackType: feedbackValue.feedback_type,
          targetScope: feedbackValue.target_scope,
          contentLength: feedbackValue.content.length
        },
        created_at: timestamp
      });
      sendJson(res, 200, { ok: true, feedbackId, createdAt: timestamp });
      return;
    }

    // ---- Learning Events ----
    if (req.method === "POST" && url.pathname === "/api/learning/event") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const eventId = crypto.randomUUID();
      const timestamp = nowIso();
      const eventType = String(body.type || "event").slice(0, 80);
      const boundEvent = serverBoundLearningEvent(
        auth.participant.id,
        eventType,
        body.payload,
        timestamp,
        undefined,
        auth.study
      );

      const event = {
        id: eventId,
        user_id: auth.participant.id,
        type: eventType,
        payload: boundEvent.payload,
        learning_generation: boundEvent.learningGeneration,
        created_at: timestamp
      };
      const lectureVisit = proactiveEventType({payload:boundEvent.payload}) === 'slide_page_view' && body.payload?.unitId;
      const saved = db.saveLearningEvents([event], {immediate:Boolean(lectureVisit)});
      if (lectureVisit) {
        refreshLectureHelp(auth.participant.id, body.payload.unitId, boundEvent.learningGeneration);
      }
      await saved;
      refreshTaskHelp(auth.participant.id,[event]);

      sendJson(res, 200, { ok: true, eventId });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/learning/events") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const events = Array.isArray(body.events) ? body.events : [];
      if (events.length > 100) {
        sendJson(res, 413, { ok: false, code: "learning_event_batch_too_large", message: "每批最多接收 100 条学习事件。" });
        return;
      }
      const eventIds = [];
      const lectureVisits = new Set();
      const receivedAt = new Date();
      let previousEventTime = 0;

      const pendingEvents = events.map((item) => {
        const eventId = clientEventId(auth.participant.id, item);
        const requestedEventTime = trustedClientEventTime(item, receivedAt);
        const eventTime = Math.max(requestedEventTime, previousEventTime + 1);
        previousEventTime = eventTime;
        const eventType = String(item.type || "event").slice(0, 80);
        const createdAt = beijingIso(new Date(eventTime));
        const boundEvent = serverBoundLearningEvent(
          auth.participant.id,
          eventType,
          item.payload,
          createdAt,
          item.learningGeneration,
          auth.study
        );
        eventIds.push(eventId);
        if (proactiveEventType({payload:boundEvent.payload}) === 'slide_page_view' && item.payload?.unitId
          && boundEvent.learningGeneration === db.currentLearningGeneration(auth.participant.id)) lectureVisits.add(item.payload.unitId);
        return {
          id: eventId,
          user_id: auth.participant.id,
          type: eventType,
          payload: boundEvent.payload,
          learning_generation: boundEvent.learningGeneration,
          created_at: createdAt
        };
      });
      const saved = pendingEvents.length
        ? db.saveLearningEvents(pendingEvents, {immediate:lectureVisits.size > 0})
        : null;
      if (lectureVisits.size) {
        const generation = db.currentLearningGeneration(auth.participant.id);
        for (const scope of lectureVisits) refreshLectureHelp(auth.participant.id, scope, generation);
      }
      await saved;
      refreshTaskHelp(auth.participant.id,pendingEvents);

      sendJson(res, 200, { ok: true, eventIds });
      return;
    }

    // ---- Learning Snapshot ----
    if (req.method === "GET" && url.pathname === "/api/learning/snapshot") {
      const auth = authenticate(req);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const state = db.getLearningSnapshotState(auth.participant.id, nowIso());
      const snap = state.snapshot;
      if (!snap) {
        sendJson(res, 200, {
          ok: true,
          snapshot: null,
          generation: state.generation,
          revision: state.revision
        });
        return;
      }
      let data = {};
      try { data = JSON.parse(snap.data); } catch { /* use empty */ }
      data = restoreStudyPosition(auth.study, db.normalizeLearningSnapshot(data));
      sendJson(res, 200, {
        ok: true,
        snapshot: {
          ...data,
          clientCapturedAt: data.capturedAt || "",
          capturedAt: snap.created_at
        },
        generation: state.generation,
        revision: state.revision
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/learning/snapshot") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const version = snapshotVersion(body);
      if (!version.validGeneration || !version.validBaseRevision) {
        const state = db.getLearningSnapshotState(auth.participant.id, nowIso());
        sendJson(res, 409, {
          ok: false,
          code: "snapshot_version_required",
          message: "当前页面版本过旧，请刷新页面后继续学习。",
          generation: state.generation,
          revision: state.revision
        });
        return;
      }
      const timestamp = nowIso();
      const snapshotData = body.snapshot || {};
      if (rejectPendingFirstLesson(res, auth.study, snapshotData.currentUnitId)) return;
      const snapshotId = crypto.randomUUID();

      const result = db.saveLearningSnapshot({
        id: snapshotId,
        user_id: auth.participant.id,
        reason: String(body.reason || "manual").slice(0, 80),
        data: snapshotData,
        generation: version.generation,
        baseRevision: version.baseRevision,
        created_at: timestamp
      });
      if (!result.ok) {
        sendSnapshotConflict(res, result);
        return;
      }

      db.upsertUser(auth.participant.id, auth.participant.nickname, auth.participant.created_at, timestamp);
      if(snapshotData.currentUnitId){
        const current=snapshotData.currentUnitId,review=snapshotData.returnToQuiz;
        const retainedQuizId=review?.targetUnitId===current&&review.unitId===`${current}-formative`?review.unitId:'';
        leaveHelpContext(auth.participant.id,version.generation,current,snapshotHelpScene(snapshotData),retainedQuizId);
      }
      let quizReconciliationResult = {
        inserted: 0,
        updated: 0,
        skipped: 0,
        total: 0,
        candidates: 0
      };
      try {
        quizReconciliationResult = reconcileSnapshotQuizResultsForUser(
          auth.participant.id,
          result.data,
          result.generation,
          timestamp
        );
        if (quizReconciliationResult.inserted || quizReconciliationResult.updated) db.saveNow();
      } catch (error) {
        // A snapshot must remain saveable even if a legacy row cannot be
        // reconciled; the next snapshot or startup scan can retry it.
        console.warn("Quiz result reconciliation skipped:", error.message);
      }
      sendJson(res, 200, {
        ok: true,
        snapshotId,
        generation: result.generation,
        revision: result.revision,
        quizReconciliation: quizReconciliationResult
      });
      return;
    }

    if(req.method==="POST"&&url.pathname==="/api/learning/reset"){const auth=authenticate(req);sendJson(res,auth?403:401,{ok:false,code:"student_reset_disabled",message:auth?"学习记录会持续保存，学生端不提供重置。":"请先登录。"});return;}
    if (req.method === "POST" && url.pathname === "/api/admin/learning/reset") {
      const maintenanceAllowed=isSameOriginAdminRequest(req) && Boolean(getAdminToken() && req.headers['x-admin-token']===getAdminToken());
      if(!maintenanceAllowed){sendJson(res,403,{ok:false,message:"仅管理员可维护学习记录"});return;}
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      if(learnerEnrollment(auth.participant.id)?.status==='active'){sendJson(res,409,{ok:false,message:'预试进行中不能重置学习轮次。请先结束或退出本轮预试。'});return;}
      const version = snapshotVersion(body);
      if (!version.validGeneration || !version.validBaseRevision) {
        const state = db.getLearningSnapshotState(auth.participant.id, nowIso());
        sendJson(res, 409, {
          ok: false,
          code: "snapshot_version_required",
          message: "当前页面版本过旧，请刷新页面后再重置学习记录。",
          generation: state.generation,
          revision: state.revision
        });
        return;
      }
      const timestamp = nowIso();
      const snapshotData = body.snapshot || {};
      const snapshotId = crypto.randomUUID();

      const result = db.resetLearningSnapshot({
        id: snapshotId,
        user_id: auth.participant.id,
        data: snapshotData,
        generation: version.generation,
        baseRevision: version.baseRevision,
        created_at: timestamp
      });
      if (!result.ok) {
        sendSnapshotConflict(res, result);
        return;
      }
      db.upsertUser(auth.participant.id, auth.participant.nickname, auth.participant.created_at, timestamp);
      let quizReconciliationResult = {
        inserted: 0,
        updated: 0,
        skipped: 0,
        total: 0,
        candidates: 0
      };
      try {
        quizReconciliationResult = reconcileSnapshotQuizResultsForUser(
          auth.participant.id,
          snapshotData,
          result.generation,
          timestamp
        );
        if (quizReconciliationResult.inserted || quizReconciliationResult.updated) db.saveNow();
      } catch (error) {
        console.warn("Learning reset quiz reconciliation skipped:", error.message);
      }

      const withdrawnOutcomeSessions = db
        .withdrawActiveProactiveOutcomeSessionsForUser({
          userId: auth.participant.id,
          experimentId: proactiveStudyConfig.experimentId,
          reason: "learning_reset",
          endedAt: timestamp
        });
      withdrawnOutcomeSessions.forEach((session) => {
        const started = Date.parse(session.started_at || "");
        const ended = Date.parse(session.ended_at || timestamp);
        db.insertEvent({
          id: `${session.id}:withdrawn`,
          user_id: auth.participant.id,
          type: "interaction",
          payload: {
            schemaVersion: 1,
            eventType: "proactive_outcome_withdrawn",
            source: "proactive_outcome_measurement",
            chapterId: session.chapter_id,
            unitId: `${session.chapter_id}-${session.stage}`,
            sceneType: "",
            research: {
              experimentId: session.experiment_id,
              condition: session.condition,
              cohort: session.cohort || proactiveStudyConfig.cohort || ""
            },
            data: {
              sessionId: session.id,
              stageId: session.stage,
              withdrawalReason: "learning_reset",
              instrumentVersion: session.instrument_version,
              learningGeneration: Number(session.learning_generation || 1),
              nextLearningGeneration: result.generation,
              agentAssistanceAllowed: false
            },
            timing: {
              clientAt: session.ended_at || timestamp,
              durationMs: Number.isFinite(started) && Number.isFinite(ended)
                ? Math.max(0, Math.trunc(ended - started))
                : 0
            }
          },
          created_at: session.ended_at || timestamp
        });
      });
      const proactiveReset = {
        closedInterventions: db.closeOpenProactiveInterventionsForUser({
          userId: auth.participant.id,
          experimentId: proactiveStudyConfig.experimentId,
          resolution: "learning_reset",
          resolvedAt: timestamp,
          followupOutcome: {
            outcome: "learning_generation_reset",
            generation: result.generation
          }
        }),
        clearedPolicyStates: db.clearProactivePolicyStatesForUser({
          userId: auth.participant.id,
          experimentId: proactiveStudyConfig.experimentId,
          preserveScopeKey: proactiveGlobalScopeKey
        }),
        withdrawnOutcomeSessions: withdrawnOutcomeSessions.length
      };
      if (
        proactiveReset.closedInterventions
        || proactiveReset.clearedPolicyStates
        || proactiveReset.withdrawnOutcomeSessions
      ) {
        db.insertEvent({
          id: crypto.randomUUID(),
          user_id: auth.participant.id,
          type: "interaction",
          payload: {
            schemaVersion: 1,
            eventType: "proactive_policy_lifecycle_reset",
            source: "proactive_policy",
            chapterId: proactiveStudyConfig.chapterId,
            unitId: "",
            sceneType: "",
            research: {
              experimentId: proactiveStudyConfig.experimentId
            },
            data: {
              generation: result.generation,
              ...proactiveReset
            },
            timing: {
              clientAt: timestamp,
              durationMs: 0
            }
          },
          created_at: timestamp
        });
        db.saveNow();
      }

      sendJson(res, 200, {
        ok: true,
        snapshotId,
        cleared: true,
        generation: result.generation,
        revision: result.revision,
        quizReconciliation: quizReconciliationResult,
        proactiveReset
      });
      return;
    }

    // ---- 知点：上下文学习侧栏 ----
    if (req.method === "GET" && url.pathname === "/api/learning/assistant/status") {
      const auth = authenticate(req);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      sendJson(res, 200, {
        ok: true,
        provider: assistantProviderInfo(),
        courseVersion: assistantContextIndex.routeVersion || "",
        conversationTurnLimit: assistantConversationTurnLimit,
        quota: assistantQuotaInfo(auth.participant.id)
      });
      return;
    }

    if (
      ["GET", "POST"].includes(req.method)
      && url.pathname === "/api/learning/assistant/conversations"
    ) {
      const body = req.method === "POST" ? await readJsonBody(req) : {};
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const unitId = String(
        req.method === "GET" ? url.searchParams.get("unitId") || "" : body.unitId || ""
      ).trim();
      const chapterId = String(
        req.method === "GET" ? url.searchParams.get("chapterId") || "" : body.chapterId || ""
      ).trim();
      const sceneType = String(
        req.method === "GET" ? url.searchParams.get("sceneType") || "" : body.sceneType || ""
      ).trim();
      const quizSubmitted = Boolean(unitId && assistantQuizReviewReady(auth.participant.id,unitId,
        db.getQuizResultsByUserUnit(auth.participant.id,unitId)));
      let resolved;
      try {
        resolved = learningAssistant.resolveAssistantContext({
          index: assistantIndexForUser(auth.participant.id),
          chapterId,
          unitId,
          sceneType,
          contextRef: {
            kind: "unit",
            scope: unitId.endsWith("-pre") || unitId.endsWith("-formative") || unitId.endsWith("-post")
              ? "quiz"
              : "lesson"
          },
          quizSubmitted
        });
      } catch (error) {
        sendJson(res, error.status || 400, {
          ok: false,
          code: error.code || "assistant_context_error",
          message: error.message
        });
        return;
      }
      if (resolved.isQuiz && !quizSubmitted) {
        sendAssistantQuizLocked(res, auth.participant.id);
        return;
      }
      if (req.method === "POST") {
        sendJson(res, 200, {
          ok: true,
          threadKey: resolved.threadKey,
          draft: true,
          conversation: null,
          quota: assistantQuotaInfo(auth.participant.id)
        });
        return;
      }
      const conversations = db.listLearningAssistantConversations(
        auth.participant.id,
        resolved.threadKey,
        80,
        {
          query: url.searchParams.get("q") || "",
          archived: url.searchParams.get("archived") === "1"
        }
      ).map(publicAssistantConversation);
      sendJson(res, 200, {
        ok: true,
        threadKey: resolved.threadKey,
        provider: assistantProviderInfo(),
        quota: assistantQuotaInfo(auth.participant.id),
        conversations
      });
      return;
    }

    if (url.pathname.startsWith("/api/learning/common-tasks")) {
      const body=req.method==="POST"?await readJsonBody(req):{};
      const auth=authenticate(req,body);
      if(!auth){sendJson(res,401,{ok:false,message:"请先登录。"});return;}
      res.setHeader("Cache-Control","no-store");
      try{
        if(learnerEnrollment(auth.participant.id)?.status==='active'||threeArmStudy.get(auth.participant.id)){
          if(req.method==='GET')sendJson(res,200,{ok:true,data:{...mainLearningStudy.state(auth.participant.id),session:null,disabledForPilot:true}});
          else sendJson(res,409,{ok:false,code:'pilot_condition_isolation',message:'本轮预试使用常规课程和练习；请完成或退出预试后再进入其他验证流程。'});
          return;
        }
        let data;
        if(req.method==="GET" && url.pathname==="/api/learning/common-tasks")data=mainLearningStudy.state(auth.participant.id);
        else if(req.method==="POST" && url.pathname==="/api/learning/common-tasks/start"){
          if(activeProactiveOutcomeSession(auth.participant.id))throw Object.assign(new Error("请先结束当前独立测量。"),{status:409});
          const pretest=proactivePretestStratum(auth.participant.id);
          if(mainLearningStudy.requiresPretest && !mainLearningStudy.state(auth.participant.id).session && !pretest.ready)
            throw Object.assign(new Error("请先完成知识前测，再开始本次研究。"),{status:409,code:"study_pretest_required"});
          data=mainLearningStudy.start(auth.participant.id,{acknowledged:body.acknowledged,consentVersion:body.consentVersion,knowledgePointId:body.knowledgePointId,stratum:pretest.stratum||"unstratified"});
        }else if(req.method==="POST" && url.pathname==="/api/learning/common-tasks/action")data=mainLearningStudy.act(auth.participant.id,body);
        else if(req.method==="POST" && url.pathname==="/api/learning/common-tasks/process")data=mainLearningStudy.recordProcess(auth.participant.id,body);
        else {sendJson(res,404,{ok:false,message:"学习任务接口不存在。"});return;}
        sendJson(res,200,{ok:true,data});
      }catch(error){if(!error.status)throw error;sendJson(res,error.status,{ok:false,code:error.code,message:error.message});}
      return;
    }
    if (url.pathname.startsWith("/api/learning/study-workbench")) {
      if (!studyWorkbench.enabled) { sendJson(res, 404, { ok: false, message: "研究流程预演尚未开启。" }); return; }
      const body = req.method === "POST" ? await readJsonBody(req) : {};
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      if(learnerEnrollment(auth.participant.id)?.status==='active'||threeArmStudy.get(auth.participant.id)){sendJson(res,409,{ok:false,code:'pilot_condition_isolation',message:'本实验入口使用统一课程流程。其他研究演示请从普通入口查看。'});return;}
      res.setHeader("Cache-Control", "no-store");
      try {
        let data;
        if (req.method === "GET" && url.pathname === "/api/learning/study-workbench") data = studyWorkbench.state(auth.participant.id);
        else if (req.method === "POST" && url.pathname === "/api/learning/study-workbench/start") data = studyWorkbench.start(auth.participant.id, {
          acknowledged: body.acknowledged,
          stratum: proactivePretestStratum(auth.participant.id).stratum || "engineering_unstratified"
        });
        else if (req.method === "POST" && url.pathname === "/api/learning/study-workbench/action") data = studyWorkbench.act(auth.participant.id, body);
        else { sendJson(res, 404, { ok: false, message: "研究接口不存在。" }); return; }
        sendJson(res, 200, { ok: true, data });
      } catch (error) {
        if (!error.status) throw error;
        sendJson(res, error.status, { ok: false, code: error.code, message: error.message });
      }
      return;
    }

    if(url.pathname.startsWith('/api/admin/study-data/')){
      require('./lib/study-data-http').serve(req,res,url,{db,checkAdmin,sendJson,channel:teamTest.channel});
      return;
    }
    if(url.pathname.startsWith('/api/three-arm-rater/')){
      res.setHeader('Cache-Control','no-store');
      if(!isSameOriginAdminRequest(req)){sendJson(res,403,{ok:false,message:'评分请求来源无效。'});return;}
      try{
        const token=bearerToken(req);let data;
        if(req.method==='GET'&&url.pathname==='/api/three-arm-rater/queue')data=threeArmRaters.queue(token);
        else if(req.method==='GET'&&url.pathname==='/api/three-arm-rater/packet')data=threeArmRaters.packet(token,url.searchParams.get('case'));
        else if(req.method==='POST'&&url.pathname==='/api/three-arm-rater/submit')data=threeArmRaters.submit(token,await readJsonBody(req));
        else {sendJson(res,404,{ok:false,message:'评分接口不存在。'});return;}
        sendJson(res,200,{ok:true,data});
      }catch(error){if(!error.status)throw error;sendJson(res,error.status,{ok:false,message:error.message});}return;
    }
    if(url.pathname.startsWith('/api/admin/three-arm')){
      if(!checkAdmin(req)){sendJson(res,403,{ok:false,message:'需要管理员身份'});return;}
      res.setHeader('Cache-Control','no-store');
      try{let data;
        if(req.method==='POST'&&url.pathname==='/api/admin/three-arm/team-invitation'){
          const input=await readJsonBody(req);
          if(teamTest.channel==='jump')throw Object.assign(new Error('请从团队顺序测试或学校管理员页面发链接。'),{status:400});
          data=teamTest.channel==='sequence'
            ?teamInvitations.issueBatch(threeArmStudy,db,input,basePath)
            :await teamInvitations.issueFromSchoolBatch(input);
        }
        else if(req.method==='POST'&&url.pathname==='/api/admin/three-arm/wjx-code')data=threeArmStudy.issueConsentCode(await readJsonBody(req));
        else if(req.method==='POST'&&url.pathname==='/api/admin/three-arm/registration-link'&&registrationLinksEnabled){
          const consent=threeArmStudy.issueConsentCode(await readJsonBody(req));
          if(consent.claimed)throw Object.assign(new Error('该 CQ 编号已绑定账号，不能再次生成注册链接。'),{status:409});
          const expiresMs=Date.now()+registrationLinkPolicy.ttlMs;
          const token=db.createRegistrationLink(consent.code,expiresMs);
          data={...consent,expiresAt:new Date(expiresMs).toISOString(),registrationUrl:`${basePath}/?study=assigned&registration=${encodeURIComponent(token)}`};
        }
        else if(req.method==='GET'&&url.pathname==='/api/admin/three-arm/consents')data=threeArmStudy.consentRecords();
        else if(req.method==='GET'&&url.pathname==='/api/admin/three-arm/raters')data=threeArmRaters.list();
        else if(req.method==='POST'&&url.pathname==='/api/admin/three-arm/raters')data=threeArmRaters.issue(await readJsonBody(req));
        else if(req.method==='POST'&&url.pathname==='/api/admin/three-arm/raters/revoke'){const input=await readJsonBody(req);data=threeArmRaters.revoke(input.id);}
        else if(req.method==='GET'&&url.pathname.endsWith('/catalog'))data=require('./lib/admin-study-catalog').build(db.getDbSync(),threeArmStudy.protocol(),Boolean(teamTest.channel));
        else if(req.method==='GET'&&url.pathname.endsWith('/regulation-export')){
          const raw=regulationTransfer.exportRecords();
          const mode=url.searchParams.get('mode')||'',fingerprint=url.searchParams.get('fingerprint')||'';
          const purpose=url.searchParams.get('purpose')==='adjudicate'?'adjudicate':'blind',rater=url.searchParams.get('rater')||'';
          const cohorts=require('./lib/study-cohorts');
          const allowedRuns=new Map(threeArmStudy.exportData().runs.filter(r=>r.status!=='withdrawn'&&(!mode||cohorts.matchesSource(r,mode,Boolean(teamTest.channel)))&&(!fingerprint||r.protocolFingerprint===fingerprint)).map(r=>[r.id,r]));
          const filteredSessions=raw.sessions.filter(s=>allowedRuns.has(s.runId));
          const filteredRatings=raw.ratings.filter(r=>allowedRuns.has(r.runId));
          const filteredFinals=raw.finalScores.filter(f=>allowedRuns.has(f.runId));
          const counts=new Map();
          for(const item of filteredRatings){if(!counts.has(item.runId))counts.set(item.runId,new Set());counts.get(item.runId).add(item.rater);}
          data={
            ...raw,
            sessions:filteredSessions.map(s=>({...s,raterCount:(counts.get(s.runId)||new Set()).size})),
            ratings:purpose==='adjudicate'?filteredRatings:(rater?filteredRatings.filter(r=>r.rater===rater):[]),
            finalScores:purpose==='adjudicate'?filteredFinals:filteredFinals.map(f=>({runId:f.runId,status:f.status,behaviorScore:f.behaviorScore,behaviorMaxScore:f.behaviorMaxScore,scenarioScore:f.scenarioScore,scenarioMaxScore:f.scenarioMaxScore}))
          };
        }
        else if(req.method==='GET'&&url.pathname.endsWith('/data-summary')){const bundle=threeArmStudy.exportData();data={...require('./lib/admin-study-catalog').build(db.getDbSync(),bundle.protocol,bundle.dataUse==='team_test'),manifest:bundle.manifest};}
        else if(req.method==='GET'&&url.pathname.endsWith('/data-table')){
          const mode=url.searchParams.get('mode'),fingerprint=url.searchParams.get('fingerprint'),table=url.searchParams.get('table');
          if(!['formal','preview','human_pilot'].includes(mode)||!fingerprint)throw Object.assign(new Error('请选择正式或体验记录以及协议版本'),{status:400});
          const bundle=threeArmStudy.exportData();
          if(!bundle.protocols.some(p=>p.fingerprint===fingerprint)||!Object.hasOwn(bundle.tables,table))throw Object.assign(new Error('找不到所选协议或数据表'),{status:404});
          const ids=new Set(bundle.runs.filter(r=>r.status!=='withdrawn'&&require('./lib/study-cohorts').matchesSource(r,mode,bundle.dataUse==='team_test')&&r.protocolFingerprint===fingerprint).map(r=>r.id));data=bundle.tables[table].filter(r=>ids.has(r.user_id));
        }
        else if(req.method==='GET'&&url.pathname.endsWith('/export')){
          const modeFilter=url.searchParams.get('mode')||'';
          const cohortFilter=url.searchParams.get('cohort')||'';
          const fpFilter=url.searchParams.get('fingerprint')||'';
          const rawBundle=threeArmStudy.exportData();
          const teamDb=rawBundle.dataUse==='team_test';
          const {targetDataUse}=require('./lib/three-arm-rater-access').resolveScopeFilters({mode:modeFilter,cohort:cohortFilter,teamDatabase:teamDb});
          const regRecords=regulationTransfer.exportRecords();
          const mathRecs=studyMathRatings.exportRecords();
          const scenarioRecs=studyScenarioRatings.exportRecords();
          const analysisVersions=require('./lib/analysis-code-version').current(root);
          const provenance=threeArmRaters.exportProvenance({mode:modeFilter,cohort:cohortFilter,protocolFingerprint:fpFilter});
          if(!targetDataUse&&!fpFilter){
            data={...rawBundle,regulationTransfer:regRecords,mathRatings:mathRecs,scenarioRatings:scenarioRecs,raterProvenance:provenance,analysisVersions};
          }else{
            const cohortMod=require('./lib/study-cohorts');
            const filteredRuns=rawBundle.runs.filter((r)=>
              (!targetDataUse||cohortMod.forRun(r,teamDb)===targetDataUse)
              &&(!modeFilter||cohortMod.matchesSource(r,modeFilter,teamDb))
              &&(!fpFilter||r.protocolFingerprint===fpFilter)
            );
            const runIds=new Set(filteredRuns.map((r)=>r.id));
            const filteredTables=Object.fromEntries(Object.entries(rawBundle.tables||{}).map(([name,rows])=>[name,(rows||[]).filter((row)=>!row.user_id||runIds.has(row.user_id))]));
            const filteredRecords=(rawBundle.records||[]).filter((r)=>runIds.has(r.run_id));
            const filteredWithdrawn=(rawBundle.withdrawnCounts||[]).filter((row)=>
              (!targetDataUse||row.dataUse===targetDataUse)
              &&(!modeFilter||(modeFilter==='preview'?row.dataUse==='team_test':(row.mode==='formal'&&row.dataUse===modeFilter)))
              &&(!fpFilter||row.protocolFingerprint===fpFilter)
            );
            const scopedBundle={
              ...rawBundle,
              protocols:fpFilter?(rawBundle.protocols||[]).filter((p)=>p.fingerprint===fpFilter):rawBundle.protocols,
              runs:filteredRuns,
              records:filteredRecords,
              tables:filteredTables,
              withdrawnCounts:filteredWithdrawn,
              phaseHelpSummaries:(rawBundle.phaseHelpSummaries||[]).filter((s)=>runIds.has(s.runId)),
              processMetrics:(rawBundle.processMetrics||[]).filter((s)=>runIds.has(s.runId))
            };
            data={
              ...scopedBundle,
              manifest:require('./lib/three-arm-data-summary').build(scopedBundle,nowIso()),
              regulationTransfer:{
                ...regRecords,
                sessions:(regRecords.sessions||[]).filter((s)=>runIds.has(s.runId)),
                ratings:(regRecords.ratings||[]).filter((r)=>runIds.has(r.runId)),
                finalScores:(regRecords.finalScores||[]).filter((f)=>runIds.has(f.runId))
              },
              mathRatings:{
                ratings:(mathRecs.ratings||[]).filter((r)=>runIds.has(r.runId)),
                finalScores:(mathRecs.finalScores||[]).filter((f)=>runIds.has(f.runId))
              },
              scenarioRatings:{
                ratings:(scenarioRecs.ratings||[]).filter((r)=>runIds.has(r.runId)),
                finalScores:(scenarioRecs.finalScores||[]).filter((f)=>runIds.has(f.runId))
              },
              raterProvenance:provenance,
              analysisVersions
            };
          }
        }
        else if(req.method==='GET'&&url.pathname.endsWith('/analysis'))data=require('./lib/three-arm-analysis').build({...threeArmStudy.exportData(),regulationTransfer:regulationTransfer.exportRecords(),mathRatings:studyMathRatings.exportRecords(),scenarioRatings:studyScenarioRatings.exportRecords()},{mode:url.searchParams.get('mode')||'formal',protocolFingerprint:url.searchParams.get('fingerprint')||undefined});
        else if(req.method==='GET'&&url.pathname.endsWith('/scenario-rating'))data=studyScenarioRatings.packet(url.searchParams.get('runId'),url.searchParams.get('itemId'),{purpose:url.searchParams.get('purpose')==='adjudicate'?'adjudicate':'blind',rater:url.searchParams.get('rater')||''});
        else if(req.method==='POST'&&url.pathname.endsWith('/scenario-rating'))data=studyScenarioRatings.rate(await readJsonBody(req));
        else if(req.method==='POST'&&url.pathname.endsWith('/scenario-finalize'))data=studyScenarioRatings.finalize(await readJsonBody(req));
        else if(req.method==='GET'&&url.pathname.endsWith('/math-rating'))data=studyMathRatings.packet(url.searchParams.get('runId'),url.searchParams.get('recordId'),{purpose:url.searchParams.get('purpose')==='adjudicate'?'adjudicate':'blind',rater:url.searchParams.get('rater')||''});
        else if(req.method==='POST'&&url.pathname.endsWith('/math-rating')){const input=await readJsonBody(req);threeArmRaters.assertAdminRating(input,'math');data=studyMathRatings.rate(input);}
        else if(req.method==='POST'&&url.pathname.endsWith('/math-finalize')){const input=await readJsonBody(req);threeArmRaters.assertAdminFinalize(input,'math');data=studyMathRatings.finalize(input);}
        else if(req.method==='GET'&&url.pathname.endsWith('/regulation-rating'))data=regulationTransfer.ratingPacket(url.searchParams.get('runId'));
        else if(req.method==='POST'&&url.pathname.endsWith('/regulation-rating')){const input=await readJsonBody(req);threeArmRaters.assertAdminRating(input,'regulation');data=regulationTransfer.rate(input.runId,input);}
        else if(req.method==='POST'&&url.pathname.endsWith('/regulation-finalize')){const input=await readJsonBody(req);threeArmRaters.assertAdminFinalize(input,'regulation');data=regulationTransfer.finalize(input.runId,input);}
        else if(req.method==='GET'&&url.pathname.endsWith('/replay'))data=threeArmStudy.replay({mode:url.searchParams.get('mode')||'formal',fingerprint:url.searchParams.get('fingerprint')||undefined});
        else if(req.method==='GET'&&url.pathname.endsWith('/timeline'))data=require('./lib/study-interaction-timeline').build(threeArmStudy.exportData(),{mode:url.searchParams.get('mode')||'formal',protocolFingerprint:url.searchParams.get('fingerprint'),runId:url.searchParams.get('runId')||undefined});
        else if(req.method==='GET'&&url.pathname.endsWith('/rating'))data=threeArmStudy.ratingCases({mode:url.searchParams.get('mode')||undefined,fingerprint:url.searchParams.get('fingerprint')||undefined,purpose:url.searchParams.get('purpose')==='adjudicate'?'adjudicate':'blind',rater:url.searchParams.get('rater')||''});
        else if(req.method==='POST'&&url.pathname.endsWith('/rating'))data=threeArmStudy.rateJudgment(await readJsonBody(req));
        else if(req.method==='POST'&&url.pathname.endsWith('/baseline'))data=threeArmStudy.approveBaseline(await readJsonBody(req));
        else if(req.method==='POST'&&url.pathname.endsWith('/observation')){
          const input=await readJsonBody(req),run=threeArmStudy.get(input.runId);
          if(!run||!['technical','procedure','interruption','withdrawal'].includes(input.category)||!String(input.operator||'').trim()||!String(input.note||'').trim()||!/^[-\w]{8,80}$/.test(input.requestId||''))throw Object.assign(new Error('请选择学习轮次、记录类型并填写主试编号与事实说明'),{status:400});
          const previous=threeArmStudy.readRecord(run.id,'staff_observation',input.requestId);
          if(previous&&(previous.category!==input.category||previous.operator!==String(input.operator).trim().slice(0,100)||previous.note!==String(input.note).trim().slice(0,2000)))throw Object.assign(new Error('该记录已保存且内容不同，请刷新后核对，勿覆盖原记录'),{status:409});
          data=threeArmStudy.record(run.id,'staff_observation',input.requestId,{category:input.category,operator:String(input.operator).trim().slice(0,100),note:String(input.note).trim().slice(0,2000),reportedAt:String(input.reportedAt||'').slice(0,40)});
        }
        else if(req.method==='GET')data={protocol:threeArmStudy.protocol(),registrationLinksEnabled};
        else throw Object.assign(new Error('接口不存在'),{status:404});
        sendJson(res,200,{ok:true,data});
      }catch(e){sendJson(res,e.status||400,{ok:false,message:e.message,...(e.data!==undefined?{data:e.data}:{})});}return;
    }
    if(url.pathname==='/api/rehearsal/start'&&req.method==='POST'){
      if(!canUseTestChannel(req)||!rehearsal.local(req)){sendJson(res,404,{ok:false});return;}
      const input=await readJsonBody(req),arm=['A','B','C'].includes(input.arm)?input.arm:'B';
      const round=/^[a-f0-9-]{36}$/.test(input.round||'')?input.round:crypto.randomUUID();
      const id='reviewer-local-'+arm+'-'+round,at=nowIso();
      if(!db.getUser(id))db.upsertUser(id,'教师体验 '+arm,at,at,{nicknameNorm:id,email:'',emailNorm:'',passwordHash:''});
      const account=db.getUser(id),token=issueSession(id,at);let run=threeArmStudy.resolve(account,arm);
      if(run.protocolFingerprint!==threeArmStudy.protocol().fingerprint)run=threeArmStudy.startCurrentPreview(account,run.id);
      sendJson(res,200,{ok:true,token,participant:{...safePublicParticipant(account),participantId:run.id,study:studyRunWithRegulation(run)}});return;
    }
    if(url.pathname.startsWith('/api/study/')){
      res.setHeader('Cache-Control','no-store');
      try{
        const auth=authenticate(req);if(!auth){sendJson(res,401,{ok:false,message:'请先登录'});return;}
        const user=auth.participant.id,run=threeArmStudy.get(user);
        if(run?.status==='withdrawn'){
          if(req.method==='GET'&&url.pathname==='/api/study/state'){
            sendJson(res,200,{ok:true,data:{run:{...threeArmStudy.publicRun(run),regulationActive:false},withdrawn:true,
              preparation:{stage:'withdrawn'},orientation:null,posttestComplete:false,probe:null,judgment:null,regulation:null,
              finalFeedback:{available:false,reason:'你已退出本次研究，当前学习轮次已结束。'}}});return;
          }
          sendJson(res,409,{ok:false,code:'study_withdrawn',message:'你已退出本次研究，当前学习轮次已结束。'});return;
        }
        const generation=db.currentLearningGeneration(user);
        const body=req.method==='POST'?await readJsonBody(req):{};
        if(url.pathname==='/api/study/enrollment-document'&&req.method==='GET'){
          sendJson(res,200,{ok:true,data:{...threeArmStudy.consentStatus(null),registrationReady:Boolean(threeArmStudy.registrationCodeForOwner(user))}});return;
        }
        if(url.pathname==='/api/study/enroll'&&req.method==='POST'){
          sendJson(res,200,{ok:true,data:threeArmStudy.publicRun(threeArmStudy.enroll(auth.account,body))});return;
        }
        if(!run){sendJson(res,404,{ok:false,message:'请从本次实验入口进入'});return;}
        if(url.pathname==='/api/study/consent'){
          const data=req.method==='POST'?{receipt:threeArmStudy.signConsent(user,auth.account,body),run:threeArmStudy.publicRun(threeArmStudy.get(user))}:threeArmStudy.consentStatus(user);
          sendJson(res,200,{ok:true,data});return;
        }
        if(url.pathname==='/api/study/preview/new'&&req.method==='POST'){
          if(body.previousRunId!==user)throw Object.assign(new Error('当前体验轮次已变化，请重新打开'),{status:409});
          sendJson(res,200,{ok:true,data:{run:threeArmStudy.publicRun(threeArmStudy.startCurrentPreview(auth.account,user))}});return;
        }
        if(url.pathname==='/api/study/rehearse'&&req.method==='POST'){
          if(!canUseTestChannel(req)||!rehearsal.local(req)||!rehearsal.is(run))throw Object.assign(new Error('只在本地审核环境开放'),{status:403});
          cancelLearnerSupport(user,generation);
          if(body.destination==='regulation')regulationTransfer.resumeRehearsal(user);else if(regulationTransfer.protects(user))regulationTransfer.endRehearsal(user);
          const active=activeProactiveOutcomeSession(user);if(active)db.expireProactiveOutcomeSession({userId:user,sessionId:active.id,reason:'review_navigation',endedAt:nowIso()});
          sendJson(res,200,{ok:true,data:threeArmStudy.rehearse(user,body.destination)});return;
        }
        recordFirstSessionLimit(user);
        if(url.pathname==='/api/study/regulation'){
          if(req.method==='POST'&&body.action==='start'&&!regulationTransfer.protects(user)){
            if(pilotProtection(user,generation))throw Object.assign(new Error('请先完成当前独立测量'),{status:409});
            cancelLearnerSupport(user,generation);
          }
          sendJson(res,200,{ok:true,data:req.method==='POST'?regulationTransfer.action(user,body):regulationTransfer.state(user)});return;
        }
        if(req.method==='POST'&&url.pathname!=='/api/study/judgment')assertFirstSessionOpen(user);
        const cycles=publicSupportCycles(user,generation,{deliver:false});
        if(url.pathname==='/api/study/state'&&req.method==='GET'){
          const feedback=studyFinalFeedback(user);
          sendJson(res,200,{ok:true,data:{run:studyRunWithRegulation(run),preparation:ordinaryPreparation(user),orientation:threeArmStudy.orientation(user),posttestComplete:proactiveAssessmentCompletion(user,'post').ready,probe:threeArmStudy.probe(user,cycles),judgment:run.regulationVersion?null:threeArmStudy.judgmentState(user),regulation:run.regulationVersion?regulationTransfer.state(user):null,finalFeedback:{available:feedback.available,reason:feedback.available?'独立任务已结束，可以查看教学反馈。':feedback.reason}}});return;
        }
        if(url.pathname==='/api/study/final-feedback'&&req.method==='GET'){
          const feedback=studyFinalFeedback(user);
          sendJson(res,feedback.available?200:409,{ok:feedback.available,...(feedback.available?{data:feedback}:{code:'study_feedback_locked',message:feedback.reason})});return;
        }
        if(req.method==='POST'&&(url.pathname==='/api/study/orientation'||url.pathname==='/api/study/action'&&body.action==='orientation')){
          if(!['orientation','configuration','ready'].includes(ordinaryPreparation(user).stage))throw Object.assign(new Error('请先完成基线问卷和数学前测'),{status:409});
          const orientation=threeArmStudy.completeOrientation(user,body);
          sendJson(res,200,{ok:true,data:{run:threeArmStudy.publicRun(threeArmStudy.get(user)),orientation,preparation:ordinaryPreparation(user)}});return;
        }
        if(url.pathname==='/api/study/calibrate'&&req.method==='POST'){
          if(!['keep','no_exposure'].includes(body.action))throw Object.assign(new Error('请选择保留当前设置。'),{status:400});
          const snapshot=configurationSnapshot(user,run);
          sendJson(res,200,{ok:true,data:threeArmStudy.calibrate(user,body.action,snapshot,pilotProtection(user,generation))});return;
        }
        if(url.pathname==='/api/study/configuration-time'&&req.method==='POST'){
          if(!['open','pause'].includes(body.action))throw Object.assign(new Error('配置计时操作无效'),{status:400});
          if(body.action==='open'&&!rehearsal.is(run)&&ordinaryPreparation(user).stage!=='configuration'&&!threeArmStudy.editWindow(run,configurationSnapshot(user,run),pilotProtection(user,generation)).allowed)throw Object.assign(new Error('当前不是配置环节'),{status:409});
          const timing=threeArmStudy.configurationTime(user,body);
          sendJson(res,200,{ok:true,data:{run:threeArmStudy.publicRun(threeArmStudy.get(user)),timing,preparation:ordinaryPreparation(user)}});return;
        }
        if(url.pathname==='/api/study/confirm-defaults'&&req.method==='POST'){
          if(run.arm!=='A'||(!rehearsal.is(run)&&ordinaryPreparation(user).stage!=='configuration'))throw Object.assign(new Error('请先完成前测，再确认本组默认设置'),{status:409});
          sendJson(res,200,{ok:true,data:threeArmStudy.publicRun(threeArmStudy.confirm(user))});return;
        }
        if(url.pathname==='/api/study/survey'){
          const stage=String(body.stage||url.searchParams.get('stage')||'');
          if(stage==='followup'&&!rehearsal.is(run)&&!['submitted','expired'].includes(regulationTransfer.completionStatus(user)))throw Object.assign(new Error('请先完成随访中的调节任务'),{status:409});
          if(req.method==='POST'&&stage==='final'&&!rehearsal.is(run)&&!proactiveAssessmentCompletion(user,'post').ready)throw Object.assign(new Error('请先完成后测'),{status:409});
          const data=req.method==='POST'?threeArmStudy.submitSurvey(user,stage,body):{run:threeArmStudy.publicRun(threeArmStudy.get(user)),items:threeArmStudy.surveyItems(user,stage),saved:threeArmStudy.readRecord(user,'survey',stage)};
          sendJson(res,200,{ok:true,data});return;
        }
        if(url.pathname==='/api/study/judgment'){
          if(run.regulationVersion)throw Object.assign(new Error('本轮使用新情境调节任务，请从后续任务进入。'),{status:409});
          if(req.method==='POST'&&body.action==='start'){if(pilotProtection(user,generation))throw Object.assign(new Error('请先完成当前独立测量'),{status:409});cancelLearnerSupport(user,generation);}
          sendJson(res,200,{ok:true,data:req.method==='POST'?threeArmStudy.judgment(user,body):threeArmStudy.judgmentState(user)});return;
        }
        if(url.pathname==='/api/study/phase-clock'&&req.method==='POST'){
          if(rejectPendingFirstLesson(res,run,body.unitId))return;
          sendJson(res,200,{ok:true,data:pilotProtection(user,generation)?null:threeArmStudy.phaseClock(user,body.unitId)});return;
        }
        if(pilotProtection(user,generation)){
          const pendingCheck=supportCycles.protects(user,generation)
            ||db.listProactivePolicyStates(user,proactiveStudyConfig.experimentId).some(hasPendingProactiveCheck);
          throw Object.assign(new Error(pendingCheck?'请先完成当前独立检查。':'请先完成当前独立测量。'),
            {status:409,code:pendingCheck?'study_independent_check_pending':'study_measurement_active'});
        }
        if(url.pathname==='/api/study/previous'&&req.method==='GET'){
          const previous=run.previousRunId?threeArmStudy.get(run.previousRunId):null;
          if(!previous||previous.ownerId!==auth.account.id)throw Object.assign(new Error('没有可查看的上一轮记录'),{status:404});
          sendJson(res,200,{ok:true,data:{run:threeArmStudy.publicRun(previous),readOnly:true,results:db.getQuizResultsByUser(previous.id).map(assessmentReceipt)}});return;
        }
        if(url.pathname==='/api/study/followup-focus'&&req.method==='POST'){
          const phase=String(body.phase||''),event=String(body.event||''),eventId=String(body.eventId||'');
          if(!optionOrder.enabled(run)||!['retention','transfer','regulation','followup'].includes(phase)
            || !['visible','hidden','blur','focus'].includes(event)||!/^[-a-f0-9]{36}$/i.test(eventId))
            throw Object.assign(new Error('随访记录格式有误。'),{status:400});
          const outcome=proactiveOutcomeState(user,proactiveStudyConfig.chapterId);
          if(!rehearsal.is(run)&&(!outcome.retentionWindow?.unlockAt||Date.now()<Date.parse(outcome.retentionWindow.unlockAt)))
            throw Object.assign(new Error('随访尚未开放。'),{status:409});
          threeArmStudy.record(user,'followup_focus',eventId,{phase,event});
          sendJson(res,200,{ok:true});return;
        }
        if(url.pathname==='/api/study/phase-effort'&&req.method==='POST'){
          sendJson(res,200,{ok:true,data:threeArmStudy.phaseEffort(user,body)});return;
        }
        if(url.pathname==='/api/study/review'&&req.method==='GET'){
          if(optionOrder.enabled(run)&&!rehearsal.is(run)&&!threeArmStudy.readRecord(user,'phase_effort','S1'))throw Object.assign(new Error('请先完成第一阶段的心理努力评分。'),{status:409,code:'study_phase_effort_required'});
          const results=db.getQuizResultsByUser(user),submitted=studyStages.order.filter(id=>studyStages.completed({points:[id]},results)).map(id=>id+'-formative');
          if(proactiveAssessmentCompletion(user,'pre').ready)submitted.push('V14-C1-pre');
          if(proactiveAssessmentCompletion(user,'post').ready)submitted.push('V14-C1-post');
          const current=parseStoredJson(db.getLearningSnapshotState(user,nowIso()).snapshot?.data||'{}',{}).currentUnitId||'';
          const window=studyStages.reviewWindow(run,submitted,current);
          if(!window.allowed&&!rehearsal.is(run))throw Object.assign(new Error(window.message),{status:409});
          sendJson(res,200,{ok:true,data:threeArmStudy.review(user,cycles)});return;
        }
        if(url.pathname==='/api/study/review'&&req.method==='POST'){
          if(body.stage==='final'&&!rehearsal.is(run)&&!proactiveAssessmentCompletion(user,'post').ready)throw Object.assign(new Error('请先完成后测，再回顾两阶段学习'),{status:409});
          sendJson(res,200,{ok:true,data:threeArmStudy.completeReview(user,body,cycles)});return;
        }
        if(url.pathname==='/api/study/review-pulse'&&req.method==='POST'){
          sendJson(res,200,{ok:true,data:threeArmStudy.reviewPulse(user,body)});return;
        }
        if(url.pathname==='/api/study/probe'&&req.method==='POST'){
          sendJson(res,200,{ok:true,data:threeArmStudy.answerProbe(user,body,cycles)});return;
        }
        if(url.pathname==='/api/study/probe-claim'&&req.method==='POST'){
          sendJson(res,200,{ok:true,data:threeArmStudy.claimProbe(user,body,cycles)});return;
        }
        sendJson(res,404,{ok:false,message:'实验接口不存在'});
      }catch(e){sendJson(res,e.status||400,{ok:false,message:e.message,...(e.code?{code:e.code}:{}),...(e.itemFeedback?{itemFeedback:e.itemFeedback}:{})});}return;
    }
    if(url.pathname==='/api/learning/entry'&&req.method==='POST'){
      const auth=authenticate(req);if(!auth){sendJson(res,401,{ok:false,message:'请先登录'});return;}
      const input=await readJsonBody(req);if(input.mode!=='ordinary'){sendJson(res,400,{ok:false,message:'请选择普通学习，或通过加入码阅读说明后参加演练'});return;}
      learnerPreferences.enterOrdinary(auth.participant.id);sendJson(res,200,{ok:true});return;
    }
    if(url.pathname==='/api/learning/core-formative-choice'&&req.method==='POST'){
      const auth=authenticate(req);
      if(!auth){sendJson(res,401,{ok:false,message:'请先登录。'});return;}
      const user=auth.participant.id;
      if(rejectAgentAssistanceDuringOutcome(res,user))return;
      const input=await readJsonBody(req);
      const unitId=boundedLearningText(input?.unitId,40),action=input?.action??'eligibility';
      if(rejectPendingFirstLesson(res,auth.study,unitId))return;
      const core=require('./app/shared/core-learning-task');
      if(!Object.hasOwn(core.definitions,unitId)||!['eligibility','skip'].includes(action)){
        sendJson(res,400,{ok:false,message:'请选择本章的有效学习步骤。'});return;
      }
      const formativeUnitId=unitId+'-formative';
      const pretest=proactiveStudyConfig.chapterId==='V14-C1'?proactivePretestStratum(user):null;
      const ordinary=!threeArmStudy.get(user)&&learnerEnrollment(user)?.status!=='active';
      const summary=ordinary&&pretest?.ready&&pretest.accuracy>=5/6
        ?core.summarizeOriginal(unitId,db.coreLearningTaskSubmissionRows(user,unitId)):null;
      const eligible=core.firstPassMastery(summary)&&db.getQuizResultsByUserUnit(user,formativeUnitId).length===0;
      if(action==='eligibility'){sendJson(res,200,{ok:true,eligible});return;}
      if(!eligible){sendJson(res,409,{ok:false,message:'请完成本节检测，再继续下一节。'});return;}
      const generation=db.currentLearningGeneration(user),at=nowIso();
      const receipt={id:`core-formative-skip:${user}:${generation}:${unitId}`,generation,unitId,formativeUnitId,at};
      db.insertEvent({id:receipt.id,user_id:user,type:'interaction',learning_generation:generation,created_at:at,
        payload:{schemaVersion:1,eventType:'core_formative_skipped',source:'learning_route_server',chapterId:'V14-C1',unitId,
          data:{formativeUnitId,criterion:'pre_objective_5_of_6_and_core_first_pass',requiredStages:summary.requiredStages}}});
      db.saveNow();
      sendJson(res,200,{ok:true,receipt});return;
    }
    if(url.pathname==='/api/learning/learner-preferences'&&['GET','POST'].includes(req.method)){
      const auth=authenticate(req);if(!auth){sendJson(res,401,{ok:false,message:'请先登录'});return;}
      res.setHeader('Cache-Control','no-store');const user=auth.participant.id,generation=db.currentLearningGeneration(user),e=learnerEnrollment(user);
      try{
        const input=req.method==='POST'?await readJsonBody(req):null;
        const run=threeArmStudy.get(user);
        const snapshot=configurationSnapshot(user,run);
        const window=threeArmStudy.editWindow(run,snapshot,pilotProtection(user,generation))||require('./lib/learner-journey').editWindow(e,snapshot,db.getQuizResultsByUser(user));
        const preparation=ordinaryPreparation(user);
        const enabled=researchControlStore.canUseSupport(user)&&(!preparation.required||!['entry','baseline','pretest','orientation'].includes(preparation.stage))&&(!e||(e.status==='active'&&e.generation===generation&&e.arm==='configurable'&&['configuration','ready'].includes(e.stage)))&&window.allowed;
        if(req.method==='POST'){
          assertFirstSessionOpen(user);
          if(!enabled)throw Object.assign(new Error(preparation.stage==='pretest'?'请先完成知识前测，再设置学习方式。':window.message||'当前预试条件不能修改学习偏好'),{status:403});
          if(pilotProtection(user,generation))throw Object.assign(new Error('请先结束独立测量或当前帮助，再修改偏好'),{status:409});
          const record=learnerPreferences.save(user,{...input,studentChoice:true,generation,experimental:Boolean(run)||e?.arm==='configurable',configurationWindow:window});
          if(window.kind==='rehearsal_configuration')threeArmStudy.configurationTime(user,{action:'complete'});
          else if(run)threeArmStudy.confirm(user,window,snapshot);
          pilotStudy.configure(user,generation,record);cancelLearnerSupport(user,generation);
          pilotStudy.recordConfiguration(user,generation,pilotRuntime(user),'学生通过学习偏好页面保存六维选择与理由');
        }
        const currentWindow=run?threeArmStudy.editWindow(threeArmStudy.get(user),snapshot,pilotProtection(user,generation)):window;
        sendJson(res,200,{ok:true,data:{enabled:enabled&&currentWindow.allowed,generation,study:threeArmStudy.publicRun(threeArmStudy.get(user)),posttestComplete:proactiveAssessmentCompletion(user,'post').ready,preparation:ordinaryPreparation(user),configurationWindow:currentWindow,record:learnerPreferences.read(user),pilot:pilotStudy.state(user,generation),contractVersion:require('./app/shared/learner-preferences').version}});
      }catch(error){sendJson(res,error.status||400,{ok:false,message:error.message});}return;
    }
    if(url.pathname.startsWith("/api/learning/pilot")) {
      const auth=authenticate(req);if(!auth){sendJson(res,401,{ok:false,message:"请先登录。"});return;}
      res.setHeader("Cache-Control","no-store");
      const user=auth.participant.id,generation=db.currentLearningGeneration(user);
      try {
        const input=req.method==="POST"?await readJsonBody(req):{};let data;
        if(req.method==="GET"&&url.pathname==="/api/learning/pilot")data=pilotStudy.state(user,generation);
        else if(req.method==="POST"&&url.pathname==="/api/learning/pilot/preview"){const v=pilotStudy.preview(input.joinCode);data={...v,admission:v.studyType===learnerDesign?pilotAdmission(user,v):null};}
        else if(req.method==="POST"&&url.pathname==="/api/learning/pilot/start"){
          if(threeArmStudy.get(user))throw Object.assign(new Error('本入口已使用三组实验流程，无需再加入旧预试'),{status:409});
          const v=pilotStudy.preview(input.joinCode);
          if(v.studyType===learnerDesign&&!pilotStudy.enrolled(user,generation)){
            const ongoing=s=>s&&!['complete','withdrawn','between_units'].includes(s.stage);
            if(ongoing(mainLearningStudy.state(user).session)||ongoing(studyWorkbench.state?.(user)?.session)||researchSitesHttp.store.protects(user)||activeProactiveOutcomeSession(user))throw Object.assign(new Error('请先完成或退出正在进行的独立测量或其他研究流程，再加入本轮预试。'),{status:409});
          }
          if(v.studyType===learnerDesign&&(!researchControlStore.enabled||proactiveStudyConfig.mode!=='active'||!proactiveStudyConfig.displayArms.length))throw Object.assign(new Error('当前服务器未启用六维学习支持，请联系研究负责人'),{status:409});
          const prior=v.studyType===learnerDesign&&!pilotStudy.enrolled(user,generation)?pilotAdmission(user,v):{kind:'fresh'};
          if(prior.kind==='new_round_required')throw Object.assign(new Error('已有学习记录不能直接纳入这个正式预试，请联系研究人员确认参与安排。原账号、作答和进度不会清除。'),{status:409});
          if((prior.kind==='reuse_pretest'||prior.kind==='resume_rehearsal')&&input.reusePretest!==true)throw Object.assign(new Error('请确认是否将刚完成的前测纳入本次预试。'),{status:409});
          data=pilotStudy.start(user,generation,input,pilotRuntime(user));if(prior.kind==='reuse_pretest')data=pilotStudy.attachPretest(user,generation,prior);if(prior.kind==='resume_rehearsal')data=pilotStudy.attachRehearsal(user,generation,prior,learnerPreferences.read(user));cancelLearnerSupport(user,generation);
        }
        else if(req.method==="POST"&&url.pathname==="/api/learning/pilot/action"){
          if(input.action==='finish'&&learnerEnrollment(user)?.status==='active'&&!proactiveAssessmentCompletion(user,'post').ready)throw Object.assign(new Error('请先完成本章后测，再提交结束问卷。需要提前离开时，可选择退出预试。'),{status:409});
          data=pilotStudy.action(user,generation,input);
          if(['withdraw','finish','baseline'].includes(input.action)&&data.enrollment?.studyDesign===learnerDesign)cancelLearnerSupport(user,generation);
        }
        else if(req.method==="POST"&&url.pathname==="/api/learning/pilot/opportunity") {
          if(pilotStudy.enrolled(user,generation)) {
            const scope=boundedLearningText(input.scope,100),unitId=boundedLearningText(input.unitId,100),blockers=[];
            const resolved=learningAssistant.resolveAssistantContext({index:assistantIndexForUser(auth.participant.id),chapterId:proactiveStudyConfig.chapterId,
              unitId,sceneType:boundedLearningText(input.sceneType,80),contextRef:{kind:"lesson",scope:"lesson"},quizSubmitted:false});
            if(resolved.isQuiz||scope!==(resolved.unit.knowledgePointId||resolved.unit.id)||!supportGoals.CURRICULUM[scope])blockers.push("outside_learning_task");
            if(pilotProtection(user,generation))blockers.push("independent_assessment");
            if(input.foreground!==true||input.active!==true)blockers.push("not_foreground_learning");
            if(input.interactionBusy!==false)blockers.push("interaction_busy");
            if(proactiveStudentPreference(user,scope)==="off")blockers.push("student_disabled");
            const cycle=supportCycles.current(user,scope,generation);
            if(cycle&&["awaiting_confirmation","queued","offered","engaged","awaiting_check","postponed"].includes(cycle.status))blockers.push("support_in_progress");
            const open=db.getDbSync().prepare("SELECT id FROM proactive_interventions WHERE user_id=? AND status IN ('offered','accepted') LIMIT 1");
            try{open.bind([user]);if(open.step())blockers.push("support_in_progress");}finally{open.free();}
            const pending=pilotStudy.activeProbe(user,generation);
            if(pending&&(pending.scope!==scope||blockers.some(b=>["independent_assessment","outside_learning_task","not_foreground_learning"].includes(b))))
              pilotStudy.action(user,generation,{action:"context_changed"});
            const stmt=db.getDbSync().prepare("SELECT * FROM proactive_decisions WHERE user_id=? AND learning_generation=? AND scope_key=? ORDER BY rowid DESC LIMIT 1");
            let decision=null;try{stmt.bind([user,generation,scope]);if(stmt.step())decision=stmt.getAsObject();}finally{stmt.free();}
            pilotStudy.observe(user,generation,{source:"window",scope,blockers,runtime:pilotRuntime(user),
              evidence:{recentDecisionId:decision?.id||null,decisionAgeMs:decision?Date.now()-Date.parse(decision.created_at):null,
                currentPolicyNotRecomputed:true,clientState:{foreground:input.foreground===true,interactionBusy:input.interactionBusy!==false}},
              decision:decision?{id:decision.id,at:decision.created_at,helpNeed:decision.help_need_score,interruptibility:decision.interruptibility_score,
                reasons:parseStoredJson(decision.reason_codes_json,[]),historicalNotCurrent:true}:null,
              teacherFacts:pilotFacts(user,scope,unitId,generation),priorSupport:(()=>{const seen=supportCycles.state(user,generation).find(c=>c.exposure?.at||c.inquiry?.exposure?.at);return seen?{id:seen.id,status:seen.status,at:seen.exposure?.at||seen.inquiry?.exposure?.at,scope:seen.scope,sceneType:seen.sceneType,kind:seen.exposure?'帮助内容':'帮助询问'}:null;})()});
          }
          data=pilotStudy.state(user,generation);
        }else {sendJson(res,404,{ok:false,message:"预试接口不存在"});return;}
        sendJson(res,200,{ok:true,data});
      }catch(error){sendJson(res,error.status||400,{ok:false,message:error.message});}return;
    }
    if(url.pathname.startsWith("/api/admin/pilot")||url.pathname.startsWith("/api/pilot-rater")) {
      res.setHeader("Cache-Control","no-store");
      const administrative=url.pathname.startsWith("/api/admin/");
      if(administrative&&!checkAdmin(req)){sendJson(res,403,{ok:false,message:"需要管理员密码。"});return;}
      try {
        const input=req.method==="POST"?await readJsonBody(req):{};let data;
        if(req.method==="GET"&&url.pathname==="/api/admin/pilot")data={versions:pilotStudy.versions()};
        else if(req.method==="POST"&&url.pathname==="/api/admin/pilot/version")data=pilotStudy.createVersion(input);
        else if(req.method==="POST"&&url.pathname==="/api/admin/pilot/rater")data=pilotStudy.createRater(input.project,input.name,input.role);
        else if(req.method==="GET"&&url.pathname==="/api/admin/pilot/export")data=pilotStudy.exportData(url.searchParams.get("project"));
        else if(req.method==='GET'&&url.pathname==='/api/admin/pilot/roster')data=pilotReplay.roster(url.searchParams.get('project'));
        else if(req.method==='GET'&&url.pathname==='/api/admin/pilot/replay')data=pilotReplay.exportProject(url.searchParams.get('project'),url.searchParams.get('participant')||'');
        else if(req.method==="GET"&&url.pathname==="/api/pilot-rater/cases")data=pilotStudy.cases(bearerToken(req));
        else if(req.method==="POST"&&url.pathname==="/api/pilot-rater/annotation")data=pilotStudy.annotate(bearerToken(req),input);
        else {sendJson(res,404,{ok:false,message:"预试管理接口不存在"});return;}
        sendJson(res,200,{ok:true,data});
      }catch(error){sendJson(res,error.status||400,{ok:false,message:error.message});}return;
    }
    if (["GET","POST"].includes(req.method) && url.pathname === "/api/learning/support-cycle") {
      const auth=authenticate(req);
      if(!auth){sendJson(res,401,{ok:false,message:"请先登录。"});return;}
      const user=auth.participant.id,generation=db.currentLearningGeneration(user);
      if(!researchControlStore.canUseSupport(user)){sendJson(res,403,{ok:false,message:"当前协议未开放多目标支持；正式研究需另行冻结条件。"});return;}
      if(req.method==="GET"){
        const protectedMeasure=activeProactiveOutcomeSession(user)||mainLearningStudy.manages(user)||studyWorkbench.protects(user);
        sendJson(res,200,{ok:true,data:{cycles:protectedMeasure?[]:publicSupportCycles(user,generation),goals:supportGoals.GOALS,strategies:supportGoals.STRATEGIES,needs:supportGoals.NEEDS}});return;
      }
      const body=await readJsonBody(req),scope=boundedLearningText(body.scope,180),unitId=boundedLearningText(body.unitId,180);
      if(rejectUnpreparedLearner(res,user))return;
      try {
        if(pilotStudy.activeProbe(user,generation)&&(["report","advance"].includes(body.action)||(body.action==='feedback'&&body.requestMore===true)))throw Object.assign(new Error("请先回答或跳过这次预试记录，再继续请求帮助。"),{status:409});
        const resolved=learningAssistant.resolveAssistantContext({index:assistantIndexForUser(auth.participant.id),chapterId:proactiveStudyConfig.chapterId,
          unitId,sceneType:boundedLearningText(body.sceneType,80),contextRef:{kind:"lesson",scope:"lesson"},quizSubmitted:false});
        if(resolved.isQuiz || (resolved.unit.knowledgePointId||resolved.unit.id)!==scope || !supportGoals.CURRICULUM[scope])throw Object.assign(new Error("请在对应知识点的学习任务中使用帮助"),{status:409});
        if(!proactiveAssignmentForUser(user))throw Object.assign(new Error("请先完成本章前测"),{status:409});
        const protectedNow=()=>Boolean(activeProactiveOutcomeSession(user) || mainLearningStudy.manages(user) || studyWorkbench.protects(user)
          || db.listProactivePolicyStates(user,proactiveStudyConfig.experimentId).some(hasPendingProactiveCheck));
        const finishingCheck=["submit_check","skip_check"].includes(body.action);
        if(protectedNow() && (!finishingCheck || activeProactiveOutcomeSession(user) || mainLearningStudy.manages(user) || studyWorkbench.protects(user)))throw Object.assign(new Error("独立测量期间暂停学习帮助"),{status:409});
        if(body.action==='tool'&&(supportCycles.protects(user,generation)||regulationTransfer.protects(user)))throw Object.assign(new Error('独立测量期间暂停学习辅助操作'),{status:409});
        const record=researchControlStore.read(user),profile={...researchControls.defaults,...record?.profile},revision=record?.revision||0;
        const adapter=verificationAdapter(proactiveStudyConfig.chapterId,user);
        let cycle;
        if(body.action==="report") {
          if(learnerEnrollment(user)?.experiencePolicy && !body.inquiryId)throw Object.assign(new Error('请在知点当前的询问中选择你需要的帮助。'),{status:409});
          if(supportCycles.protects(user,generation))throw Object.assign(new Error("请先完成独立检查，或结束本轮帮助"),{status:409});
          const stageId=body.sceneType!=='slide'&&assistantInteractiveStage(user,resolved)?.stageId;
          cycle=supportCycles.report(user,scope,generation,{...body,stageId,sceneType:body.sceneType||'slide'},profile,revision);
          db.closeOpenProactiveInterventionsForUser({userId:user,experimentId:proactiveStudyConfig.experimentId,
            resolution:"ignored",resolvedAt:nowIso(),followupOutcome:{outcome:"student_confirmed_different_support"}});
        } else if(body.action!=="advance") {
          const owned=supportCycles.current(user,scope,generation);
          // A manual report can be cancelled while its new cycle is still being generated.
          if(body.action==='close'&&!body.id&&owned?.requestId&&owned.requestId===body.requestId)body.id=owned.id;
          if(!owned || owned.id!==body.id)throw Object.assign(new Error("帮助记录与当前知识点不匹配"),{status:409});
          if(body.action==='tool'&&owned.profileRevision!==revision)throw Object.assign(new Error('设置已变化，请先打开当前学习帮助。'),{status:409});
          if(body.action==="start_check" && supportCycles.protects(user,generation))throw Object.assign(new Error("请先完成已有的独立检查"),{status:409});
          if(body.action==='postpone')body.snoozeStageId=proactiveEvidenceForRequest({userId:user,resolved,
            signal:{kind:'quiet_dwell'},sceneType:body.sceneType,policyState:{},now:Date.now()}).stageId;
          cycle=supportCycles.act(user,body.id,generation,body,{adapter});
          if(cycle.checkResult && finishingCheck)agentRuntime.remember({user,scope,generation,sourceId:`support-cycle:${cycle.id}:${cycle.checkResult.checkId}`,
            outcome:{...cycle.checkResult,success:cycle.checkResult.correct},reviewHours:profile.reviewAfterHours});
        }
        const requestedFollowup=body.action==='feedback'&&cycle?.status==='queued'&&Boolean(cycle.followupRequestedAt);
        const supportModelKey=JSON.stringify([user,scope,generation]);
        if(body.action==='close'){
          const active=activeSupportModelRequests.get(supportModelKey);
          if(active&&active.cycleId===cycle?.id)active.controller.abort(Object.assign(new Error('Help round closed'),{code:'MODEL_CANCELLED',name:'AbortError'}));
        }
        if(["report","advance"].includes(body.action)||requestedFollowup) {
          const pendingInquiry=supportCycles.current(user,scope,generation);
          const explicitRequest=body.action==='report'||Boolean(pendingInquiry?.followupRequestedAt);
          if(body.action==="advance"&&pendingInquiry?.status==="awaiting_confirmation"){
            const basis=pendingInquiry.inquiry.basis;
            const fresh=proactiveEvidenceForRequest({userId:user,resolved,signal:{kind:['repeated_task_failures','core_task_error','verified_practice_error'].includes(basis)?"task_difficulty":"quiet_dwell"},policyState:{},now:Date.now()});
            const disabled=proactiveStudentPreference(user,scope)==="off"||!require('./lib/support-cycle').inquiryAllowed(profile,pendingInquiry.inquiry)
              ||proactiveStudyConfig.mode!=="active"||proactiveExperimentRuntime()?.status==="paused";
            const latestCheck=agentRuntime.state(user,generation).memory.find(r=>r.scope===scope);
            const optional=['reflection_opportunity','enrichment_opportunity'].includes(pendingInquiry.inquiry.purpose);
            const task=fresh.classroomOpportunity;
            const nativeV2=require('./lib/proactive-policy/classroom-opportunity-rules').isNativeV2(task);
            const stageRecovered=nativeV2
              ? task.latestCorrect===true&&task.stageId===pendingInquiry.inquiry.stage?.stageId&&task.latestAt>Date.parse(pendingInquiry.createdAt)
              : task?.correct===true;
            const resolvedGap=!optional&&(fresh.commonProbe?.correct===true||Boolean(latestCheck?.payload.outcome.success===true&&Date.parse(latestCheck.created_at)>Date.parse(pendingInquiry.createdAt))||(basis==="unresolved_recorded_answer"&&Number(fresh.confirmedGapCount||0)===0)||(basis==="repeated_task_failures"&&Number(fresh.assistedTaskFailures||0)<2)||(basis==='core_task_error'&&stageRecovered));
            if(disabled||resolvedGap||revision!==pendingInquiry.profileRevision)supportCycles.retractInquiry(user,scope,generation,
              disabled?"student_or_protocol_disabled":revision!==pendingInquiry.profileRevision?"configuration_changed":
                basis==='core_task_error'&&stageRecovered?'core_step_completed':'evidence_resolved');
          }
          const budget=checkAssistantRateLimit(user);
          if(!budget.ok)throw Object.assign(new Error("请求较频繁，请稍后再试"),{status:429});
          let automaticBudgetReserved=false;
          const modelController=new AbortController();
          const cancelModel=()=>{if(!res.writableEnded)modelController.abort(Object.assign(new Error('Learner request disconnected'),{code:'MODEL_CANCELLED',name:'AbortError'}));};
          res.once('close',cancelModel);if(res.destroyed)cancelModel();
          try{cycle=await supportCycles.advance(user,scope,generation,{
            guard:()=>{
              const fresh=supportCycles.current(user,scope,generation), explicit=explicitRequest;
              const lecturePage=resolved.contextRef.sceneType==='slide'?currentLecturePage(user,scope,generation):undefined;
              // A student-confirmed request already supplies the explicit boundary.
              // Only automatic delivery needs to rebuild the courseware evidence.
              const evidence=explicit&&fresh?.status!=='postponed'?null:proactiveEvidenceForRequest({userId:user,resolved,signal:{kind:"quiet_dwell"},sceneType:body.sceneType,policyState:{},now:Date.now()});
              return {protected:protectedNow() || supportCycles.protects(user,generation),
                stageId:evidence?.stageId,
                lecturePage,
                contextKey:(()=>{const raw=db.getLearningSnapshotState(user,nowIso()).snapshot?.data;const s=typeof raw==='string'?parseStoredJson(raw,{}):raw||{};return JSON.stringify([s.currentUnitId||scope,lecturePage]);})(),
                boundaryToken:explicit ? `explicit:${fresh?.id}` : evidence.boundaryToken,
                profileRevision:researchControlStore.read(user)?.revision||0,
                disabled:db.currentLearningGeneration(user)!==generation || proactiveStudyConfig.mode!=="active" || proactiveExperimentRuntime()?.status==="paused"
                  || (!explicit && (proactiveStudentPreference(user,scope)==="off" || profile.proactivity==="reactive"))
                  || proactiveParticipationForUser(user,{createImplicit:false})?.status==="withdrawn",
                occupied:!explicit && !fresh?.pendingContent && !automaticBudgetReserved && proactiveInterventionBudgetInfo(user).remaining<=0,boundary:explicit || evidence.naturalBoundary===true || Boolean(fresh?.need.source==="student_confirmed" && body.boundary===true && body.action==="report")};
            },
            memory:agentRuntime.state(user,generation).memory.filter(r=>r.scope===scope).slice(0,3).map(r=>({sourceId:r.source_id,outcome:r.payload.outcome,at:r.created_at})),
            generate:async input=>{
              if(modelController.signal.aborted)throw modelController.signal.reason;
              const at=new Date(), live=assistantProviderInfo().live;
              if(!explicitRequest && !consumeAssistantInterventionBudget(user,at).ok)throw Object.assign(new Error("今日主动建议预算已用完，可以主动选择当前需要"),{status:429});
              automaticBudgetReserved=!explicitRequest;
              const authored=supportGoals.authoredExtensionSupport(input);
              if(authored)return authored;
              // Re-evaluate the current stage on confirmation, including a
              // manual request that had no prior invitation or observation.
              const sourceScene=input.sceneType;
              input.sceneType=resolved.contextRef.sceneType||sourceScene;
              input.interactiveStage=input.sceneType==='slide'?null:assistantInteractiveStage(user,resolved,input.previous?.feedback?.note||input.need?.note);
              const sourceStage=input.exploration?.stage?.stageId||input.exploration?.observed?.stageId;
              if(input.sceneType!==sourceScene||sourceStage&&input.interactiveStage?.stageId&&input.interactiveStage.stageId!==sourceStage){
                input.exploration=null;
              }
              const reading=supportGoals.authoredReadingSupport(input);
              if(reading)return supportGoals.lectureSupportResponse(reading);
              if(cycle?.id){
                input.recentConversation=db.getLearningAssistantMessages(user,resolved.threadKey,assistantHistoryMessageLimit)
                  .filter(row=>parseAssistantContextJson(row.context_json).supportCycleId===cycle.id)
                  .map(({role,content})=>({role,content}));
              }
              const reserved=assistantRequestConsumesQuota();
              if(reserved && !consumeAssistantQuota(user,at).ok)throw Object.assign(new Error("今日模型调用额度已用完，请稍后再试"),{status:429});
              let content;
              activeSupportModelRequests.set(supportModelKey,{user,cycleId:supportCycles.current(user,scope,generation)?.id,controller:modelController});
              try{content=await supportGoals.generateSupport(input,{complete:llm.completeChat,live,model:process.env.LEARNING_ASSISTANT_MODEL,signal:modelController.signal,configErrorCode:llm.runtimeInfo().configErrorCode});return content;}
              finally{if(activeSupportModelRequests.get(supportModelKey)?.controller===modelController)activeSupportModelRequests.delete(supportModelKey);if(reserved&&(!content||content.audit.fallback))releaseAssistantQuota(user,at);}
            }
          });}finally{res.removeListener('close',cancelModel);}
        }
        const cycles=publicSupportCycles(user,generation);
        db.saveNow();sendJson(res,200,{ok:true,data:{cycle:cycles.find(c=>c.id===cycle?.id)||null,cycles,
          ...(body.action==='postpone'&&cycle?.closeReason==='inquiry_postponed'?{deferredReviews:publicDeferredReviews(user,generation)}:{})}});
      }catch(error){if(!res.destroyed&&!res.writableEnded)sendJson(res,error.status||400,{ok:false,code:error.code||undefined,message:error.message});}return;
    }

    if (["GET","POST"].includes(req.method) && url.pathname === "/api/learning/agent-runtime") {
      const auth=authenticate(req);
      if(!auth){sendJson(res,401,{ok:false,message:"请先登录。"});return;}
      if(activeProactiveOutcomeSession(auth.participant.id) || mainLearningStudy.manages(auth.participant.id) || studyWorkbench.protects(auth.participant.id)){
        sendJson(res,409,{ok:false,message:"独立任务进行中，请先完成当前任务。"});return;
      }
      if(req.method==="POST"){
        if(proactiveStudyConfig.participationMode==="explicit-consent"){
          sendJson(res,403,{ok:false,message:"正式研究协议不允许临时更改授权与复习安排。"});return;
        }
        const body=await readJsonBody(req), user=auth.participant.id;
        try{
          if(body.action==="grant"){
            if(learnerEnrollment(user)?.status==='active')throw Object.assign(new Error('本轮预试通过学习偏好设置控制权限，不另行开启跨时段授权。'),{status:403});
            const scope=String(body.scope||"");
            if(!proactivePolicy.adapterForChapter(proactiveStudyConfig.chapterId)?.knowledgePoint(scope))throw new Error("知识点无效");
            if(body.confirmed!==true)throw new Error("需要学生明确授权");
            agentRuntime.grant(user,scope,body.capability,body.hours??24);
          }else if(body.action==="revoke")agentRuntime.revoke(user,String(body.id||""));
          else if(body.action==="undo")agentRuntime.undo(user,String(body.id||""));
          else if(body.action==="dismiss")agentRuntime.settle(String(body.id||""),user,"cancelled","student_dismissed");
          else throw new Error("操作无效");
        }catch(error){sendJson(res,error.status||400,{ok:false,message:error.message});return;}
      }
      sendJson(res,200,{ok:true,data:agentRuntime.state(auth.participant.id,db.currentLearningGeneration(auth.participant.id))});return;
    }

    if (["GET","POST"].includes(req.method) && url.pathname === "/api/learning/research-controls") {
      const auth=authenticate(req);
      if(!auth){sendJson(res,401,{ok:false,message:"请先登录。"});return;}
      if(req.method==="GET"){
        sendJson(res,200,{ok:true,data:{...researchControlStore.describe(auth.participant.id),
          assignment:publicProactiveAssignment(proactiveAssignmentForUser(auth.participant.id)),arms:[...proactiveStudyConfig.experimentArms]}});return;
      }
      if(learnerEnrollment(auth.participant.id)||threeArmStudy.get(auth.participant.id)){sendJson(res,403,{ok:false,message:'研究期间请通过学习偏好页面修改，不能覆盖组别和保护参数。'});return;}
      if(!researchControlStore.canEdit(auth.participant.id)){sendJson(res,403,{ok:false,message:"当前账号的实验条件只读，网址参数不能解锁。"});return;}
      const body=await readJsonBody(req);
      const inRound=db.listProactivePolicyStates(auth.participant.id,proactiveStudyConfig.experimentId)
        .some(s=>["accepted_pending_response","awaiting_independent_attempt"].includes(parseStoredJson(s.lifecycle_json||"{}",{}).phase));
      if(inRound||activeProactiveOutcomeSession(auth.participant.id)||supportCycles.protects(auth.participant.id,db.currentLearningGeneration(auth.participant.id))){
        sendJson(res,409,{ok:false,message:"请先结束当前帮助或独立测量，再修改策略。"});return;
      }
      try {
        const data=researchControlStore.save(auth.participant.id,body.profile,body.expectedRevision);
        pilotStudy.recordConfiguration(auth.participant.id,db.currentLearningGeneration(auth.participant.id),pilotRuntime(auth.participant.id),body.changeReason);
        supportCycles.cancelForConfiguration(auth.participant.id,db.currentLearningGeneration(auth.participant.id));
        db.closeOpenProactiveInterventionsForUser({userId:auth.participant.id,experimentId:proactiveStudyConfig.experimentId,
          resolution:"configuration_changed",resolvedAt:nowIso(),followupOutcome:{outcome:"configuration_changed"}});
        const pending=agentRuntime.state(auth.participant.id,db.currentLearningGeneration(auth.participant.id)).tasks;
        for(const task of pending.filter(t=>t.kind==="delayed_hint"&&["queued","ready"].includes(t.status)))
          agentRuntime.settle(task.id,auth.participant.id,"cancelled","configuration_changed");
        db.saveNow();sendJson(res,200,{ok:true,data});
      }
      catch(error){sendJson(res,error.status||400,{ok:false,message:error.message});}return;
    }

    if (req.method === "GET" && url.pathname === "/api/learning/proactive/state") {
      const auth = authenticate(req);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const chapterId = boundedLearningText(
        url.searchParams.get("chapterId") || proactiveStudyConfig.chapterId,
        120
      );
      sendJson(res, 200, {
        ok: true,
        data: proactiveStudyState(auth.participant.id, chapterId, boundedLearningText(url.searchParams.get("unitId"),180))
      });
      return;
    }

    if (
      req.method === "POST"
      && url.pathname === "/api/learning/proactive/participation"
    ) {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) {
        sendJson(res, 401, { ok: false, message: "请先登录。" });
        return;
      }
      const chapterId = boundedLearningText(
        body.chapterId || proactiveStudyConfig.chapterId,
        120
      );
      if (chapterId !== proactiveStudyConfig.chapterId) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_participation_chapter_invalid",
          message: "当前章节不属于这项主动学习研究。"
        });
        return;
      }
      const action = boundedLearningText(body.action, 40).toLowerCase();
      const recordedAt = nowIso();
      if(action!=='withdraw'&&threeArmStudy.protects(auth.participant.id)){
        sendJson(res,409,{ok:false,code:'configuration_judgment_protected',message:'配置判断任务期间暂停其他研究操作。'});return;
      }
      if (action === "enroll") {
        const existing = proactiveParticipationForUser(
          auth.participant.id,
          { createImplicit: false }
        );
        if (existing?.status === "withdrawn") {
          sendJson(res, 409, {
            ok: false,
            code: "proactive_participation_withdrawn_terminal",
            message: "本实验中的退出记录不可撤销；你仍可继续正常学习。"
          });
          return;
        }
        if (
          proactiveStudyConfig.participationMode === "explicit-consent"
          && !proactiveStudyConfig.participationReady
        ) {
          sendJson(res, 503, {
            ok: false,
            code: "proactive_participation_config_incomplete",
            message: "研究说明与同意版本尚未配置完成，暂时不能加入。"
          });
          return;
        }
        if (
          proactiveStudyConfig.participationMode === "explicit-consent"
          && (
            body.confirmed !== true
            || boundedLearningText(body.consentVersion, 120)
              !== proactiveStudyConfig.consentVersion
          )
        ) {
          sendJson(res, 409, {
            ok: false,
            code: "proactive_consent_confirmation_required",
            message: "请先阅读当前版本的研究说明，并明确确认参加。"
          });
          return;
        }
        const enrollment = db.enrollProactiveParticipation({
          user_id: auth.participant.id,
          experiment_id: proactiveStudyConfig.experimentId,
          enrollment_basis: proactiveStudyConfig.participationMode,
          consent_version: proactiveStudyConfig.consentVersion,
          consented_at: recordedAt,
          updated_by: "student",
          created_at: recordedAt,
          updated_at: recordedAt
        });
        if (!enrollment.ok) {
          sendJson(res, 409, {
            ok: false,
            code: "proactive_participation_withdrawn_terminal",
            message: "本实验中的退出记录不可撤销；你仍可继续正常学习。"
          });
          return;
        }
        if (!enrollment.idempotent) {
          db.insertEvent({
            id: crypto.randomUUID(),
            user_id: auth.participant.id,
            type: "interaction",
            payload: {
              schemaVersion: 1,
              eventType: "proactive_participation_enrolled",
              source: "proactive_participation",
              chapterId,
              unitId: "",
              sceneType: "",
              research: {
                experimentId: proactiveStudyConfig.experimentId,
                cohort: proactiveStudyConfig.cohort
              },
              data: {
                enrollmentBasis: enrollment.participation.enrollment_basis,
                consentVersion: enrollment.participation.consent_version
              },
              timing: {
                clientAt: recordedAt,
                durationMs: 0
              }
            },
            created_at: recordedAt
          });
        }
        db.saveNow();
        sendJson(res, 200, {
          ok: true,
          idempotent: enrollment.idempotent,
          data: proactiveStudyState(auth.participant.id, chapterId)
        });
        return;
      }
      if (action === "withdraw") {
        const withdrawalReasons = new Set([
          "student_withdrawal",
          "burden",
          "privacy_concern",
          "other"
        ]);
        const requestedReason = boundedLearningText(
          body.reason || "student_withdrawal",
          80
        );
        const withdrawalReason = withdrawalReasons.has(requestedReason)
          ? requestedReason
          : "student_withdrawal";
        // Only the explicitly selected, authenticated study run is ended.
        // Ordinary-course withdrawal must not accidentally end another run
        // owned by the same account.
        const withdrawnStudyRun=auth.study?threeArmStudy.withdraw(auth.study.id,{at:recordedAt,reason:withdrawalReason}):null;
        const withdrawal = db.withdrawProactiveParticipation({
          user_id: auth.participant.id,
          experiment_id: proactiveStudyConfig.experimentId,
          enrollment_basis: proactiveStudyConfig.participationMode,
          consent_version: proactiveStudyConfig.consentVersion,
          withdrawn_at: recordedAt,
          withdrawal_reason: withdrawalReason,
          updated_by: "student",
          created_at: recordedAt,
          updated_at: recordedAt
        });
        if (withdrawnStudyRun) {
          regulationTransfer.withdraw(withdrawnStudyRun.id, recordedAt);
        }
        const closure = withdrawal.idempotent&&!withdrawnStudyRun
          ? {
              closedInterventions: 0,
              closedLifecycleEpisodes: 0,
              withdrawnOutcomeSessions: []
            }
          : closeProactiveSupportForStudyWithdrawal(
              auth.participant.id,
              withdrawnStudyRun?.withdrawnAt||recordedAt
            );
        if (!withdrawal.idempotent) {
          db.insertEvent({
            id: crypto.randomUUID(),
            user_id: auth.participant.id,
            type: "interaction",
            payload: {
              schemaVersion: 1,
              eventType: "proactive_participation_withdrawn",
              source: "proactive_participation",
              chapterId,
              unitId: "",
              sceneType: "",
              research: {
                experimentId: proactiveStudyConfig.experimentId,
                cohort: proactiveStudyConfig.cohort
              },
              data: {
                withdrawalReason,
                closedInterventions: closure.closedInterventions,
                closedLifecycleEpisodes: closure.closedLifecycleEpisodes,
                withdrawnOutcomeSessions: closure.withdrawnOutcomeSessions.length,
                assignmentRetainedForItt: Boolean(
                  db.getExperimentAssignment(
                    auth.participant.id,
                    proactiveStudyConfig.experimentId
                  )
                )
              },
              timing: {
                clientAt: recordedAt,
                durationMs: 0
              }
            },
            created_at: recordedAt
          });
        }
        db.saveNow();
        sendJson(res, 200, {
          ok: true,
          idempotent: withdrawal.idempotent,
          closure: {
            closedInterventions: closure.closedInterventions,
            closedLifecycleEpisodes: closure.closedLifecycleEpisodes,
            withdrawnOutcomeSessions: closure.withdrawnOutcomeSessions.length
          },
          data: proactiveStudyState(auth.participant.id, chapterId)
        });
        return;
      }
      sendJson(res, 400, {
        ok: false,
        code: "proactive_participation_action_invalid",
        message: "研究参与操作无效。"
      });
      return;
    }

    if (
      req.method === "GET"
      && url.pathname === "/api/learning/proactive/outcomes"
    ) {
      const auth = authenticate(req);
      if (!auth) {
        sendJson(res, 401, { ok: false, message: "请先登录。" });
        return;
      }
      const chapterId = boundedLearningText(
        url.searchParams.get("chapterId") || proactiveStudyConfig.chapterId,
        120
      );
      sendJson(res, 200, {
        ok: true,
        data: proactiveOutcomeState(auth.participant.id, chapterId)
      });
      return;
    }

    if (
      req.method === "POST"
      && url.pathname === "/api/learning/proactive/outcomes/start"
    ) {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) {
        sendJson(res, 401, { ok: false, message: "请先登录。" });
        return;
      }
      const chapterId = boundedLearningText(
        body.chapterId || proactiveStudyConfig.chapterId,
        120
      );
      const stageId = boundedLearningText(body.stageId, 80);
      const stateBefore = proactiveOutcomeState(
        auth.participant.id,
        chapterId
      );
      const stage = stateBefore.stages.find((entry) => entry.id === stageId);
      if (!stateBefore.managed || !stage) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_outcome_stage_invalid",
          message: "当前测量阶段不存在。"
        });
        return;
      }
      if (stateBefore.activeSession) {
        if (stateBefore.activeSession.stageId === stageId) {
          sendJson(res, 200, {
            ok: true,
            idempotent: true,
            sessionId: stateBefore.activeSession.id,
            startedAt: stateBefore.activeSession.startedAt,
            data: stateBefore
          });
          return;
        }
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_session_active",
          message: "请先完成或退出当前正在进行的独立测量。",
          session: stateBefore.activeSession
        });
        return;
      }
      if (stage.status === "submitted") {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_already_submitted",
          message: "本阶段已经提交，不能重复作答。"
        });
        return;
      }
      if (stage.status === "withdrawn") {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_already_withdrawn",
          message: "本阶段已经退出，失访状态已被记录。"
        });
        return;
      }
      if (stage.status !== "available") {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_stage_locked",
          message: stage.reason || "本阶段尚未开放。",
          unlockAt: stage.unlockAt || ""
        });
        return;
      }
      const assignment = proactiveAssignmentForUser(auth.participant.id);
      if (!assignment) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_assignment_pending",
          message: "本章实验分组尚未完成。"
        });
        return;
      }
      const startedAt = nowIso();
      const sessionId = crypto.randomUUID();
      const startResult = db.startProactiveOutcomeSession({
        id: sessionId,
        user_id: auth.participant.id,
        experiment_id: proactiveStudyConfig.experimentId,
        condition: assignment.condition,
        cohort: assignment.cohort || proactiveStudyConfig.cohort || "",
        chapter_id: chapterId,
        stage: stageId,
        instrument_version: stage.instrumentVersion,
        protocol_fingerprint: proactiveProtocolFingerprint,
        learning_generation: db.currentLearningGeneration(
          auth.participant.id,
          startedAt
        ),
        started_at: startedAt
      });
      if (!startResult.ok) {
        sendJson(res, 409, {
          ok: false,
          code: startResult.reason === "another_session_active"
            ? "proactive_outcome_session_active"
            : "proactive_outcome_session_conflict",
          message: startResult.reason === "another_session_active"
            ? "请先完成或退出当前正在进行的独立测量。"
            : "本阶段已经存在测量记录，不能重新开始。",
          session: publicProactiveOutcomeSession(startResult.session)
        });
        return;
      }
      const closed = startResult.idempotent
        ? { closedInterventions: 0, closedLifecycleEpisodes: 0 }
        : closeProactiveSupportForOutcomeSession(
            auth.participant.id,
            startResult.session.started_at
          );
      if (!startResult.idempotent) {
        db.insertEvent({
          id: `${startResult.session.id}:started`,
          user_id: auth.participant.id,
          type: "interaction",
          payload: {
            schemaVersion: 1,
            eventType: "proactive_outcome_started",
            source: "proactive_outcome_measurement",
            chapterId,
            unitId: `${chapterId}-${stageId}`,
            sceneType: "",
            research: {
              experimentId: proactiveStudyConfig.experimentId,
              condition: assignment.condition,
              cohort: assignment.cohort || proactiveStudyConfig.cohort || ""
            },
            data: {
              sessionId: startResult.session.id,
              stageId,
              instrumentVersion: stage.instrumentVersion,
              protocolFingerprint: proactiveProtocolFingerprint,
              learningGeneration: Number(
                startResult.session.learning_generation || 1
              ),
              agentAssistanceAllowed: false,
              closedInterventions: closed.closedInterventions,
              closedLifecycleEpisodes: closed.closedLifecycleEpisodes
            },
            timing: {
              clientAt: startResult.session.started_at,
              durationMs: 0
            }
          },
          created_at: startResult.session.started_at
        });
      }
      db.saveNow();
      const stateAfter = proactiveOutcomeState(
        auth.participant.id,
        chapterId
      );
      sendJson(res, 200, {
        ok: true,
        idempotent: startResult.idempotent,
        sessionId: startResult.session.id,
        startedAt: startResult.session.started_at,
        data: stateAfter
      });
      return;
    }

    if (
      req.method === "POST"
      && url.pathname === "/api/learning/proactive/outcomes/draft"
    ) {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) {
        sendJson(res, 401, { ok: false, message: "请先登录。" });
        return;
      }
      const chapterId = boundedLearningText(
        body.chapterId || proactiveStudyConfig.chapterId,
        120
      );
      const stageId = boundedLearningText(body.stageId, 80);
      const sessionId = boundedLearningText(body.sessionId, 180);
      const session = sessionId
        ? db.getProactiveOutcomeSessionById(
            auth.participant.id,
            sessionId
          )
        : null;
      if (
        !session
        || session.experiment_id !== proactiveStudyConfig.experimentId
        || session.chapter_id !== chapterId
        || session.stage !== stageId
      ) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_session_required",
          message: "当前没有可保存的独立测量会话。"
        });
        return;
      }
      const instrument = outcomeRegistry.forVersion(session.instrument_version || "");
      if (!instrument) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_version_unavailable",
          message: "原测量题库版本暂不可用，已有草稿不会被替换。"
        });
        return;
      }
      const validIds = new Set(instrument.publicStage(stageId)?.items.map((item) => item.id));
      const unknownItems = Object.keys(body.responses || {}).some((id) => !validIds.has(id));
      const responses = unknownItems ? null : instrument.sanitizeResponses(
        stageId,
        body.responses
      );
      if (!responses) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_outcome_draft_invalid",
          message: "本阶段作答草稿包含无效选项。"
        });
        return;
      }
      const updatedAt = nowIso();
      const draft = db.updateProactiveOutcomeSessionDraft({
        userId: auth.participant.id,
        sessionId,
        responses,
        updatedAt
      });
      if (!draft.ok) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_session_not_active",
          message: "当前测量会话已经结束，不能再保存草稿。"
        });
        return;
      }
      db.saveNow();
      sendJson(res, 200, {
        ok: true,
        sessionId,
        stageId,
        updatedAt,
        answered: Object.keys(responses).length,
        data: proactiveOutcomeState(auth.participant.id, chapterId)
      });
      return;
    }

    if (
      req.method === "POST"
      && url.pathname === "/api/learning/proactive/outcomes/withdraw"
    ) {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) {
        sendJson(res, 401, { ok: false, message: "请先登录。" });
        return;
      }
      const chapterId = boundedLearningText(
        body.chapterId || proactiveStudyConfig.chapterId,
        120
      );
      const sessionId = boundedLearningText(body.sessionId, 180);
      const requestedReason = boundedLearningText(body.reason, 80);
      const withdrawalReason = [
        "student_exit",
        "learning_reset",
        "consent_withdrawal",
        "technical_exit"
      ].includes(requestedReason)
        ? requestedReason
        : "student_exit";
      const session = sessionId
        ? db.getProactiveOutcomeSessionById(
            auth.participant.id,
            sessionId
          )
        : null;
      if (
        !session
        || session.experiment_id !== proactiveStudyConfig.experimentId
        || session.chapter_id !== chapterId
      ) {
        sendJson(res, 404, {
          ok: false,
          code: "proactive_outcome_session_not_found",
          message: "当前测量会话不存在。"
        });
        return;
      }
      const endedAt = nowIso();
      const withdrawal = db.withdrawProactiveOutcomeSession({
        userId: auth.participant.id,
        sessionId,
        reason: withdrawalReason,
        endedAt
      });
      if (!withdrawal.ok) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_session_not_active",
          message: "当前测量会话已经结束，不能再次退出。"
        });
        return;
      }
      if (!withdrawal.idempotent) {
        const started = Date.parse(withdrawal.session.started_at || "");
        const ended = Date.parse(withdrawal.session.ended_at || endedAt);
        const durationMs = Number.isFinite(started) && Number.isFinite(ended)
          ? Math.max(0, Math.trunc(ended - started))
          : 0;
        db.insertEvent({
          id: `${sessionId}:withdrawn`,
          user_id: auth.participant.id,
          type: "interaction",
          payload: {
            schemaVersion: 1,
            eventType: "proactive_outcome_withdrawn",
            source: "proactive_outcome_measurement",
            chapterId,
            unitId: `${chapterId}-${session.stage}`,
            sceneType: "",
            research: {
              experimentId: proactiveStudyConfig.experimentId,
              condition: session.condition,
              cohort: session.cohort || proactiveStudyConfig.cohort || ""
            },
            data: {
              sessionId,
              stageId: session.stage,
              withdrawalReason,
              instrumentVersion: session.instrument_version,
              learningGeneration: Number(session.learning_generation || 1),
              agentAssistanceAllowed: false
            },
            timing: {
              clientAt: withdrawal.session.ended_at || endedAt,
              durationMs
            }
          },
          created_at: withdrawal.session.ended_at || endedAt
        });
      }
      db.saveNow();
      sendJson(res, 200, {
        ok: true,
        idempotent: withdrawal.idempotent,
        sessionId,
        endedAt: withdrawal.session.ended_at || endedAt,
        withdrawalReason,
        data: proactiveOutcomeState(auth.participant.id, chapterId)
      });
      return;
    }

    if (
      req.method === "POST"
      && [
        "/api/learning/proactive/outcomes/pause",
        "/api/learning/proactive/outcomes/resume"
      ].includes(url.pathname)
    ) {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) {
        sendJson(res, 401, { ok: false, message: "请先登录。" });
        return;
      }
      const chapterId = boundedLearningText(
        body.chapterId || proactiveStudyConfig.chapterId,
        120
      );
      const sessionId = boundedLearningText(body.sessionId, 180);
      const session = sessionId
        ? db.getProactiveOutcomeSessionById(auth.participant.id, sessionId)
        : null;
      if (
        !session
        || session.experiment_id !== proactiveStudyConfig.experimentId
        || session.chapter_id !== chapterId
      ) {
        sendJson(res, 404, {
          ok: false,
          code: "proactive_outcome_session_not_found",
          message: "当前测量会话不存在。"
        });
        return;
      }
      const action = url.pathname.endsWith("/pause") ? "paused" : "resumed";
      const recordedAt = nowIso();
      const result = action === "paused"
        ? db.pauseProactiveOutcomeSession({
            userId: auth.participant.id,
            sessionId,
            pausedAt: recordedAt
          })
        : db.resumeProactiveOutcomeSession({
            userId: auth.participant.id,
            sessionId,
            resumedAt: recordedAt
          });
      if (!result.ok) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_session_not_active",
          message: "当前测量会话已经结束，不能更新暂离状态。"
        });
        return;
      }
      if (!result.idempotent) {
        const assignment = proactiveAssignmentForUser(auth.participant.id);
        db.insertEvent({
          id: `${sessionId}:${action}:${result.session.pause_count || 0}`,
          user_id: auth.participant.id,
          type: "interaction",
          payload: {
            schemaVersion: 1,
            eventType: `proactive_outcome_${action}`,
            source: "proactive_outcome_measurement",
            chapterId,
            unitId: `${chapterId}-${session.stage}`,
            sceneType: "",
            research: {
              experimentId: proactiveStudyConfig.experimentId,
              condition: session.condition,
              cohort: session.cohort || proactiveStudyConfig.cohort || "",
              assignmentVersion: assignment?.assignment_version || "",
              protocolFingerprint: session.protocol_fingerprint || proactiveProtocolFingerprint
            },
            data: {
              sessionId,
              stageId: session.stage,
              pauseCount: Number(result.session.pause_count || 0),
              pausedDurationMs: Number(result.session.paused_duration_ms || 0),
              resumedPauseMs: Number(result.resumedPauseMs || 0),
              learningGeneration: Number(session.learning_generation || 1)
            },
            timing: { clientAt: recordedAt, durationMs: 0 }
          },
          created_at: recordedAt
        });
      }
      db.saveNow();
      sendJson(res, 200, {
        ok: true,
        idempotent: result.idempotent,
        action,
        sessionId,
        recordedAt,
        data: proactiveOutcomeState(auth.participant.id, chapterId)
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/learning/proactive/outcomes/skip") {
      const body = await readJsonBody(req);
      if (!authenticate(req, body)) { sendJson(res, 401, { ok:false, message:"请先登录。" }); return; }
      sendJson(res, 409, { ok:false, code:"permanent_skip_disabled", message:"后续测量不再提供永久跳过。请保存并暂时离开，之后继续。" });
      return;
    }
    if (
      req.method === "POST"
      && url.pathname === "/api/learning/proactive/outcomes/submit"
    ) {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) {
        sendJson(res, 401, { ok: false, message: "请先登录。" });
        return;
      }
      const chapterId = boundedLearningText(
        body.chapterId || proactiveStudyConfig.chapterId,
        120
      );
      const stageId = boundedLearningText(body.stageId, 80);
      const sessionId = boundedLearningText(body.sessionId, 180);
      const session = sessionId
        ? db.getProactiveOutcomeSessionById(
            auth.participant.id,
            sessionId
          )
        : null;
      if (
        !session
        || session.experiment_id !== proactiveStudyConfig.experimentId
        || session.chapter_id !== chapterId
        || session.stage !== stageId
      ) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_session_required",
          message: "请先开始本阶段独立测量，再提交答案。"
        });
        return;
      }
      if (session.status === "submitted") {
        const attempt = db.getProactiveOutcomeAttempt(
          auth.participant.id,
          proactiveStudyConfig.experimentId,
          stageId
        );
        if (!attempt) {
          sendJson(res, 409, {
            ok: false,
            code: "proactive_outcome_session_inconsistent",
            message: "测量记录状态不一致，请联系研究管理员。"
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          idempotent: true,
          attemptId: attempt.id,
          sessionId,
          stageId,
          startedAt: attempt.started_at || session.started_at || "",
          submittedAt: attempt.submitted_at || session.ended_at || "",
          durationMs: Number(attempt.duration_ms || 0),
          feedbackPolicy: "acknowledgement_only",
          data: proactiveOutcomeState(auth.participant.id, chapterId)
        });
        return;
      }
      if (session.status !== "active") {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_session_not_active",
          message: "当前测量会话已经结束，不能提交答案。"
        });
        return;
      }
      const stateBefore = proactiveOutcomeState(
        auth.participant.id,
        chapterId
      );
      const stage = stateBefore.stages.find((entry) => entry.id === stageId);
      if (!stateBefore.managed || !stage) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_outcome_stage_invalid",
          message: "当前测量阶段不存在。"
        });
        return;
      }
      if (stage.status !== "active") {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_session_not_active",
          message: stage.reason || "本阶段测量会话已经结束。",
          unlockAt: stage.unlockAt || ""
        });
        return;
      }
      const instrument = outcomeRegistry.forVersion(session.instrument_version || "");
      if (!instrument) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_version_unavailable",
          message: "原测量题库版本暂不可用，本次作答未被重新判分。"
        });
        return;
      }
      const validIds = new Set(instrument.publicStage(stageId)?.items.map((item) => item.id));
      const unknownItems = Object.keys(body.responses || {}).some((id) => !validIds.has(id));
      const grade = unknownItems ? null : instrument.grade(stageId, body.responses);
      if (!grade) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_outcome_responses_incomplete",
          message: "请完成本阶段全部题目后再提交。"
        });
        return;
      }
      const assignment = proactiveAssignmentForUser(auth.participant.id);
      if (!assignment) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_assignment_pending",
          message: "本章实验分组尚未完成。"
        });
        return;
      }
      const submittedAt = nowIso();
      const startedAtValue = Date.parse(session.started_at || "");
      const submittedAtValue = Date.parse(submittedAt);
      const elapsedMs = Number.isFinite(startedAtValue)
        && Number.isFinite(submittedAtValue)
        ? Math.max(0, Math.trunc(submittedAtValue - startedAtValue))
        : 0;
      const currentPauseStartedAt = Date.parse(session.paused_at || "");
      const currentPauseMs = Number.isFinite(currentPauseStartedAt)
        && Number.isFinite(submittedAtValue)
        ? Math.max(0, Math.trunc(submittedAtValue - currentPauseStartedAt))
        : 0;
      const durationMs = Math.max(
        0,
        elapsedMs
          - Number(session.paused_duration_ms || 0)
          - currentPauseMs
      );
      const attemptId = crypto.randomUUID();
      const completion = db.submitProactiveOutcomeSession({
        userId: auth.participant.id,
        sessionId,
        submittedAt,
        attempt: {
          id: attemptId,
          user_id: auth.participant.id,
          experiment_id: proactiveStudyConfig.experimentId,
          condition: assignment.condition,
          cohort: assignment.cohort || proactiveStudyConfig.cohort || "",
          chapter_id: chapterId,
          stage: stageId,
          instrument_version: instrument.version,
          responses: Object.fromEntries(
            grade.results.map((result) => [result.itemId, result.response])
          ),
          item_results: grade.results.map(result => {
            const item = instrument.publicStage(stageId).items.find(item=>item.id===result.itemId);
            const order = optionOrder.project(auth.study, item)?.presentedOptionOrder;
            return order ? {...result,presentedOptionOrder:order} : result;
          }),
          score: grade.score,
          max_score: grade.maxScore,
          accuracy: grade.accuracy,
          duration_ms: durationMs,
          learning_generation: Number(session.learning_generation || 1),
          started_at: session.started_at,
          submitted_at: submittedAt
        }
      });
      if (!completion.ok) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_outcome_session_conflict",
          message: "测量会话状态已经变化，本次答案未被重复写入。"
        });
        return;
      }
      db.insertEvent({
        id: `${sessionId}:submitted`,
        user_id: auth.participant.id,
        type: "interaction",
        payload: {
          schemaVersion: 1,
          eventType: "proactive_outcome_submitted",
          source: "proactive_outcome_measurement",
          chapterId,
          unitId: `${chapterId}-${stageId}`,
          sceneType: "",
          research: {
            experimentId: proactiveStudyConfig.experimentId,
            condition: assignment.condition,
            cohort: assignment.cohort || proactiveStudyConfig.cohort || ""
          },
          data: {
            sessionId,
            attemptId,
            stageId,
            instrumentVersion: instrument.version,
            protocolFingerprint: session.protocol_fingerprint || "",
            learningGeneration: Number(session.learning_generation || 1),
            itemCount: grade.maxScore,
            score: grade.score,
            maxScore: grade.maxScore,
            accuracy: grade.accuracy,
            agentAssistanceAllowed: false
          },
          timing: {
            clientAt: submittedAt,
            durationMs
          }
        },
        created_at: submittedAt
      });
      db.saveNow();
      sendJson(res, 200, {
        ok: true,
        idempotent: false,
        attemptId,
        sessionId,
        stageId,
        startedAt: session.started_at,
        submittedAt,
        durationMs,
        feedbackPolicy: "acknowledgement_only",
        data: proactiveOutcomeState(auth.participant.id, chapterId)
      });
      return;
    }

    if (
      req.method === "POST"
      && url.pathname === "/api/learning/proactive/preference"
    ) {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) {
        sendJson(res, 401, { ok: false, message: "请先登录。" });
        return;
      }
      if (!proactiveGlobalPreferenceControlEnabled) {
        sendJson(res, 403, {
          ok: false,
          code: "proactive_global_preference_locked",
          message: "本次实验的主动提示方案由服务端固定分配，学生不能自行切换。"
        });
        return;
      }
      const chapterId = boundedLearningText(
        body.chapterId || proactiveStudyConfig.chapterId,
        120
      );
      if (chapterId !== proactiveStudyConfig.chapterId) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_preference_scope_invalid",
          message: "当前章节不支持主动提示设置。"
        });
        return;
      }
      const preference = boundedLearningText(body.preference, 20);
      if (!proactiveStudentPreferences.has(preference)) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_preference_invalid",
          message: "主动提示设置无效。"
        });
        return;
      }

      const changedAt = nowIso();
      const previousPreference = proactiveGlobalPreference(auth.participant.id);
      const existingGlobalState = db.getProactivePolicyState(
        auth.participant.id,
        proactiveStudyConfig.experimentId,
        proactiveGlobalScopeKey
      ) || {};
      db.upsertProactivePolicyState(proactivePolicyStateRecord(
        existingGlobalState,
        {
          userId: auth.participant.id,
          scopeKey: proactiveGlobalScopeKey,
          updatedAt: changedAt,
          lastReasonCode: `student_preference_${preference}`,
          studentPreference: preference
        }
      ));

      let closedInterventions = 0;
      let closedLifecycleEpisodes = 0;
      if (preference === "off") {
        closedInterventions = db.closeOpenProactiveInterventionsForUser({
          userId: auth.participant.id,
          experimentId: proactiveStudyConfig.experimentId,
          resolution: "preference_off",
          resolvedAt: changedAt,
          followupOutcome: {
            outcome: "student_preference_off",
            previousPreference,
            preference
          }
        });
      }
      db.listProactivePolicyStates(
        auth.participant.id,
        proactiveStudyConfig.experimentId
      )
        .filter((row) => row.scope_key !== proactiveGlobalScopeKey)
        .forEach((row) => {
          const lifecycleState = proactivePolicy.lifecycle.normalize(
            parseStoredJson(row.lifecycle_json || "{}", {})
          );
          const lifecycleActive = [
            "accepted_pending_response",
            "awaiting_independent_attempt"
          ].includes(lifecycleState.phase);
          if (preference === "off" && lifecycleActive) {
            closedLifecycleEpisodes += 1;
          }
          db.upsertProactivePolicyState(proactivePolicyStateRecord(row, {
            userId: auth.participant.id,
            scopeKey: row.scope_key,
            updatedAt: changedAt,
            lastReasonCode: `student_preference_${preference}`,
            currentLevel: preference === "off" && lifecycleActive
              ? "L0"
              : row.current_level || "L0",
            studentPreference: row.student_preference || "standard",
            pendingCandidateKind: preference === "off"
              ? ""
              : row.pending_candidate_kind || "",
            pendingCandidateAt: preference === "off"
              ? ""
              : row.pending_candidate_at || "",
            pendingCandidateExpiresAt: preference === "off"
              ? ""
              : row.pending_candidate_expires_at || "",
            pendingEvidence: preference === "off"
              ? {}
              : parseStoredJson(row.pending_evidence_json || "{}", {}),
            lifecycle: preference === "off" && lifecycleActive
              ? {
                  ...lifecycleState,
                  phase: "declined",
                  supportLevel: "L0",
                  activeAction: "",
                  activeDecisionId: "",
                  activeInterventionId: "",
                  reasonCode: "student_preference_off",
                  lastOutcome: "student_preference_off",
                  lastOutcomeAt: changedAt
                }
              : lifecycleState
          }));
        });

      db.insertEvent({
        id: crypto.randomUUID(),
        user_id: auth.participant.id,
        type: "interaction",
        payload: {
          schemaVersion: 1,
          eventType: "proactive_student_preference_changed",
          source: "proactive_policy",
          chapterId,
          unitId: "",
          sceneType: "",
          research: {
            experimentId: proactiveStudyConfig.experimentId
          },
          data: {
            previousPreference,
            preference,
            closedInterventions,
            closedLifecycleEpisodes
          },
          timing: {
            clientAt: changedAt,
            durationMs: 0
          }
        },
        created_at: changedAt
      });
      db.saveNow();
      sendJson(res, 200, {
        ok: true,
        data: proactiveStudyState(auth.participant.id, chapterId),
        previousPreference,
        studentPreference: preference,
        closedInterventions,
        closedLifecycleEpisodes
      });
      return;
    }

    if (
      req.method === "POST"
      && url.pathname === "/api/learning/proactive/scope-preference"
    ) {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) {
        sendJson(res, 401, { ok: false, message: "请先登录。" });
        return;
      }
      const chapterId = boundedLearningText(
        body.chapterId || proactiveStudyConfig.chapterId,
        120
      );
      const scopeKey = boundedLearningText(body.scopeKey, 180);
      const preference = boundedLearningText(body.preference, 20);
      const adapter = proactivePolicy.adapterForChapter(chapterId);
      if (
        chapterId !== proactiveStudyConfig.chapterId
        || !scopeKey
        || !adapter?.knowledgePoint?.(scopeKey)
      ) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_scope_preference_scope_invalid",
          message: "当前知识点不支持单独设置主动提醒。"
        });
        return;
      }
      if (!["standard", "off"].includes(preference)) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_scope_preference_invalid",
          message: "知识点提醒设置无效。"
        });
        return;
      }

      const changedAt = nowIso();
      const existing = db.getProactivePolicyState(
        auth.participant.id,
        proactiveStudyConfig.experimentId,
        scopeKey
      ) || {};
      const previousPreference = proactiveScopePreference(
        auth.participant.id,
        scopeKey
      );
      const lifecycleState = proactivePolicy.lifecycle.normalize(
        parseStoredJson(existing.lifecycle_json || "{}", {})
      );
      const lifecycleActive = [
        "accepted_pending_response",
        "awaiting_independent_attempt"
      ].includes(lifecycleState.phase);
      const closedInterventions = preference === "off"
        ? db.closeOpenProactiveInterventionsForUser({
            userId: auth.participant.id,
            experimentId: proactiveStudyConfig.experimentId,
            scopeKey,
            resolution: "scope_muted",
            resolvedAt: changedAt,
            followupOutcome: {
              outcome: "scope_preference_off",
              scopeKey,
              previousPreference,
              preference
            }
          })
        : 0;
      db.upsertProactivePolicyState(proactivePolicyStateRecord(existing, {
        userId: auth.participant.id,
        scopeKey,
        updatedAt: changedAt,
        lastReasonCode: `scope_preference_${preference}`,
        currentLevel: preference === "off" && lifecycleActive
          ? "L0"
          : existing.current_level || "L0",
        scopePreference: preference,
        pendingCandidateKind: preference === "off"
          ? ""
          : existing.pending_candidate_kind || "",
        pendingCandidateAt: preference === "off"
          ? ""
          : existing.pending_candidate_at || "",
        pendingCandidateExpiresAt: preference === "off"
          ? ""
          : existing.pending_candidate_expires_at || "",
        pendingEvidence: preference === "off"
          ? {}
          : parseStoredJson(existing.pending_evidence_json || "{}", {}),
        lifecycle: preference === "off" && lifecycleActive
          ? {
              ...lifecycleState,
              phase: "declined",
              supportLevel: "L0",
              activeAction: "",
              activeDecisionId: "",
              activeInterventionId: "",
              reasonCode: "scope_preference_off",
              lastOutcome: "scope_preference_off",
              lastOutcomeAt: changedAt
            }
          : lifecycleState
      }));
      if (preference === "off") {
        const user = auth.participant.id;
        supportCycles.retractInquiry(user, scopeKey, db.currentLearningGeneration(user), "student_or_protocol_disabled");
      }
      db.insertEvent({
        id: crypto.randomUUID(),
        user_id: auth.participant.id,
        type: "interaction",
        payload: {
          schemaVersion: 1,
          eventType: "proactive_scope_preference_changed",
          source: "proactive_policy",
          chapterId,
          unitId: scopeKey,
          sceneType: "",
          research: {
            experimentId: proactiveStudyConfig.experimentId
          },
          data: {
            scopeKey,
            previousPreference,
            preference,
            closedInterventions,
            closedLifecycleEpisode: preference === "off" && lifecycleActive
          },
          timing: {
            clientAt: changedAt,
            durationMs: 0
          }
        },
        created_at: changedAt
      });
      db.saveNow();
      sendJson(res, 200, {
        ok: true,
        data: proactiveStudyState(auth.participant.id, chapterId),
        scopeKey,
        previousPreference,
        scopePreference: preference,
        closedInterventions,
        closedLifecycleEpisode: preference === "off" && lifecycleActive
      });
      return;
    }

    const activityMatch=url.pathname.match(/^\/api\/learning\/proactive\/([^/]+)\/activity$/);
    if(req.method==='POST'&&activityMatch){
      const body=await readJsonBody(req),auth=authenticate(req,body);
      if(!auth){sendJson(res,401,{ok:false,message:'请先登录。'});return;}
      const user=auth.participant.id,generation=db.currentLearningGeneration(user);
      if(rejectUnpreparedLearner(res,user)||rejectAgentAssistanceDuringOutcome(res,user))return;
      const decisionId=boundedLearningText(decodeURIComponent(activityMatch[1]),180),decision=db.getProactiveDecisionForUser(user,decisionId);
      if(!decision){sendJson(res,404,{ok:false,message:'这条帮助不存在或不属于当前账号。'});return;}
      const access=proactiveDecisionInteractionAccess(user,decision),intervention=db.getProactiveInterventionForDecision(user,decisionId),record=researchControlStore.read(user);
      const revision=parseStoredJson(decision.evidence_snapshot_json||'{}',{}).engineeringControl?.revision||0;
      const scope=decision.scope_key||decision.unit_id;
      const lifecycle=parseStoredJson(db.getProactivePolicyState(user,proactiveStudyConfig.experimentId,scope)?.lifecycle_json||'{}',{});
      const presentation=parseStoredJson(intervention?.presentation||'{}',{});
      const authority=record?.profile?.authorityLevel;
      const requiresAcceptance=authority==='A1'||presentation.authority?.level==='A1'||presentation.followupConfirmationRequired===true;
      const accepted=intervention?.status==='accepted';
      const activeAcceptance=accepted&&lifecycle.phase==='accepted_pending_response'&&lifecycle.activeDecisionId===decisionId;
      const activityAllowed=accepted?activeAcceptance:!requiresAcceptance&&['offered','shown'].includes(intervention?.status);
      const snapshotRaw=db.getLearningSnapshotState(user,nowIso()).snapshot?.data;
      const snapshot=typeof snapshotRaw==='string'?parseStoredJson(snapshotRaw,{}):snapshotRaw||{};
      const scene=snapshotHelpScene(snapshot);
      const protectedCheck=supportCycles.protects(user,generation)||db.listProactivePolicyStates(user,proactiveStudyConfig.experimentId).some(hasPendingProactiveCheck);
      if(!access.ok||protectedCheck||!activityAllowed||decision.action==='switch_representation'||revision!==(record?.revision||0)||record?.profile?.proactivity==='reactive'||!['A1','A2','A3','A4'].includes(authority)||body.unitId!==decision.unit_id||body.chapterId!==decision.chapter_id||body.sceneType!==decision.scene_type||snapshot.currentUnitId!==body.unitId||scene!==body.sceneType){
        sendJson(res,409,{ok:false,message:'学习位置、帮助权限或本轮状态已变化，请回到当前任务。'});return;
      }
      if(body.action==='tool'){
        if(body.unitId!==scope){sendJson(res,409,{ok:false,message:'请在知识点课件中使用辅助演示。'});return;}
        try{
          if(!presentation.assistanceActions?.some(tool=>tool.id===body.toolId))throw new Error('当前提示没有提出该操作');
          const previous=parseStoredJson(intervention.followup_outcome_json||'{}',{}).toolActions||[];
          const result=require('./lib/support-cycle').applyAssistanceTool(scope,previous,body,{round:1,at:nowIso(),stageId:presentation.stageId});
          if(result.changed){
            db.updateProactiveInterventionFollowup({userId:user,interventionId:intervention.id,followupOutcome:{toolActions:result.actions},updatedAt:nowIso()});
            db.insertEvent({id:crypto.randomUUID(),user_id:user,type:'interaction',payload:{schemaVersion:1,eventType:`proactive_support_tool_${result.receipt.status}`,source:'support_activity_server',chapterId:decision.chapter_id,unitId:decision.unit_id,sceneType:decision.scene_type,data:{decisionId,receipt:result.receipt}},created_at:nowIso()});
            await db.flush();
          }
          sendJson(res,200,{ok:true,data:{toolActions:result.actions}});
        }catch(error){sendJson(res,400,{ok:false,message:error.message});}
        return;
      }
      const activity=presentation.activity;
      const prior=parseStoredJson(intervention.followup_outcome_json||'{}',{}).activityState||db.recentInteractionEventsForUnit(user,body.unitId,800).find(r=>Number(r.learning_generation||1)===generation&&r.payload?.eventType==='proactive_support_activity_interaction'&&r.payload?.data?.decisionId===decisionId)?.payload?.data?.activityState;
      let applied;try{applied=require('./lib/support-activity').apply(activity,prior,body);}catch(error){sendJson(res,400,{ok:false,message:error.message});return;}
      if(activity.kind==='range'&&applied.state.delta!==null)applied.state.feedback=require('./lib/support-activity').rangeFeedback(applied.state.delta,activity);
      if(applied.changed){
        db.updateProactiveInterventionFollowup({userId:user,interventionId:intervention.id,followupOutcome:{activityState:applied.state},updatedAt:nowIso()});
        db.insertEvent({id:crypto.randomUUID(),user_id:user,type:'interaction',payload:{schemaVersion:1,eventType:'proactive_support_activity_interaction',source:'support_activity_server',chapterId:decision.chapter_id,unitId:decision.unit_id,sceneType:decision.scene_type,data:{decisionId,activityId:activity.id,operation:body.operation,activityState:applied.state,evidenceScope:applied.evidenceScope,independent:false}},created_at:nowIso()});
        await db.flush();
      }
      sendJson(res,200,{ok:true,data:{activityState:applied.state}});return;
    }
    if (req.method === "POST" && url.pathname === "/api/learning/proactive/deferred-reviews/complete") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok:false, message:"请先登录。" }); return; }
      const user = auth.participant.id;
      if (rejectAgentAssistanceDuringOutcome(res, user)) return;
      const generation = db.currentLearningGeneration(user);
      const id = boundedLearningText(body.id,180);
      let completed = false;
      if (body.source === "support_cycle") {
        completed = supportCycles.completeDeferredReview(user, generation, id);
      } else if (body.source === "offer") {
        const decision = db.getProactiveDecisionForUser(user, id);
        const row = decision?.experiment_id === proactiveStudyConfig.experimentId && decision.learning_generation === generation
          ? db.getProactiveInterventionForDecision(user, id) : null;
        if (row?.resolution === "snoozed") {
          const outcome = parseStoredJson(row.followup_outcome_json || "{}", {});
          if (!outcome.deferredReviewCompletedAt) {
            const at = nowIso();
            db.updateProactiveInterventionFollowup({userId:user,interventionId:row.id,updatedAt:at,followupOutcome:{deferredReviewCompletedAt:at}});
          }
          completed = true;
        }
      }
      if (!completed) { sendJson(res,404,{ok:false,message:"这条待复盘记录已失效。"}); return; }
      db.saveNow();
      sendJson(res,200,{ok:true,data:{deferredReviews:publicDeferredReviews(user,generation)}});
      return;
    }
    const proactiveResolutionMatch = url.pathname.match(
      /^\/api\/learning\/proactive\/([^/]+)\/resolution$/
    );
    if (req.method === "POST" && proactiveResolutionMatch) {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const decisionId = boundedLearningText(
        decodeURIComponent(proactiveResolutionMatch[1]),
        180
      );
      const decision = db.getProactiveDecisionForUser(auth.participant.id, decisionId);
      if (!decision) {
        sendJson(res, 404, {
          ok: false,
          code: "proactive_decision_not_found",
          message: "这条主动建议不存在，或不属于当前学生。"
        });
        return;
      }
      if(researchControlStore.enabled && (parseStoredJson(decision.evidence_snapshot_json||"{}",{}).engineeringControl?.revision||0)
        !== (researchControlStore.read(auth.participant.id)?.revision||0)){
        sendJson(res,409,{ok:false,code:"engineering_profile_changed",message:"六维设置已更新，这条旧建议已失效。"});return;
      }
      // 学生的理由说明（可选）。它是 Hint Justification Rate 的唯一原料——防 gaming
      // 的关键：只统计"接受且说明了理由"的提示。有界截断，避免变成自由文本垃圾场。
      const justification = boundedLearningText(body.justification, 600);
      // 客户端是否真的把"说理由"这一步摆到过学生面前。
      // 计量口径必须靠它：换表征（switch_representation）这类接受不需要理由，
      // 若把它们也算进分母，Hint Justification Rate 会被无故压低。
      const justificationRequested = body.justificationRequested !== false;
      const resolutionAliases = {
        shown: "shown",
        accept: "accepted",
        accepted: "accepted",
        dismiss: "dismissed",
        dismissed: "dismissed",
        ignore: "ignored",
        ignored: "ignored",
        later: "snoozed",
        snooze: "snoozed",
        snoozed: "snoozed",
        cue_closed: "cue_closed",
        alternative_requested: "alternative_requested"
      };
      let resolution = resolutionAliases[String(body.resolution || "").trim()] || "";
      if (!resolution) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_resolution_invalid",
          message: "主动建议状态无效。"
        });
        return;
      }
      const resolvedAt = nowIso();
      const issuedIntervention=db.getProactiveInterventionForDecision(auth.participant.id,decisionId);
      const generation=db.currentLearningGeneration(auth.participant.id);
      if (["dismissed","snoozed","cue_closed"].includes(resolution) && issuedIntervention?.resolution === resolution
        && decision.experiment_id === proactiveStudyConfig.experimentId && decision.learning_generation === generation) {
        sendJson(res,200,{ok:true,data:{decisionId,resolution,idempotent:true,
          ...(resolution==='snoozed'?{deferredReviews:publicDeferredReviews(auth.participant.id,generation)}:{})}});
        return;
      }
      const access = proactiveDecisionInteractionAccess(
        auth.participant.id,
        decision,
        Date.now()
      );
      if (!access.ok && access.reason === "expired") {
        db.resolveProactiveIntervention({
          userId: auth.participant.id,
          decisionId,
          resolution: "expired",
          resolvedAt,
          latencyMs: Math.max(0, Date.now() - Date.parse(decision.created_at || resolvedAt))
        });
        db.saveNow();
        sendJson(res, 410, {
          ok: false,
          code: "proactive_decision_expired",
          message: "这条主动建议已过期。"
        });
        return;
      }
      if (!access.ok) {
        const paused = access.reason === "paused";
        sendJson(res, paused ? 409 : 410, {
          ok: false,
          code: paused
            ? "proactive_decision_paused"
            : "proactive_decision_inactive",
          message: paused
            ? "主动实验已暂停，这条建议暂不能继续执行。"
            : "这条主动建议已不属于当前有效学习回合。"
        });
        return;
      }
      const latencyMs = Math.max(
        0,
        Date.now() - Date.parse(decision.created_at || resolvedAt)
      );
      const exposure = resolution === "shown"
        ? proactiveEvidenceAudit.exposureReceipt(body) : { ok: true, value: null };
      if (!exposure.ok) {
        sendJson(res, 400, { ok: false, code: "proactive_exposure_metadata_invalid",
          message: "展示记录的测量信息无效。" });
        return;
      }
      const directCue=require('./lib/proactive-policy/intervention-resolution').isDirectCue(
        parseStoredJson(issuedIntervention?.presentation || '{}',{}));
      if(resolution==='cue_closed'&&!directCue){
        sendJson(res,400,{ok:false,code:'proactive_resolution_invalid',message:'只有直接显示的提示可以收起。'});
        return;
      }
      // Older clients used the rejection action for closing an already-visible
      // direct cue. Interpret it using the authoritative issued presentation.
      if(resolution==='dismissed'&&directCue)resolution='cue_closed';
      const priorFollowup = parseStoredJson(issuedIntervention?.followup_outcome_json || "{}", {});
      const result = db.resolveProactiveIntervention({
        userId: auth.participant.id,
        decisionId,
        resolution,
        resolvedAt,
        latencyMs,
        // 理由同时写进 followup_outcome_json。
        //
        // 为什么不能只留在事件载荷里：三层因变量的过程层（Hint Justification Rate）
        // 需要跟着**决策行**一起被导出。分析包导出的是 proactive_decisions 表，
        // 而事件是另一张表；只写事件的话，导出的分析包算不出这个指标，
        // 分析脚本就得再去拼事件流——那正是"数据一收不可补救"的那类坑。
        followupOutcome: {
          ...priorFollowup,
          ...(justification || justificationRequested ? {
              studentJustification: justification,
              justificationRequested
            } : {})
        }
      });
      if (!result.ok) {
        const notFound = result.reason === "not_found";
        const shownRequired = result.reason === "shown_required";
        sendJson(res, notFound ? 404 : 409, {
          ok: false,
          code: notFound
            ? "proactive_intervention_not_found"
            : shownRequired
              ? "proactive_resolution_shown_required"
              : "proactive_resolution_replayed",
          message: notFound
            ? "这条主动建议没有可更新的展示记录。"
            : shownRequired
              ? "只有确认展示过的主动建议才能被接受或关闭。"
              : "这条主动建议已经处理，不能重复改变状态。"
        });
        return;
      }
      if (resolution === "shown" && !result.idempotent) {
        db.updateProactiveInterventionFollowup({
          userId: auth.participant.id, interventionId: result.intervention.id,
          followupOutcome: { shownExposure: exposure.value }, updatedAt: resolvedAt
        });
      }
      const studentPreference = proactiveStudentPreference(
        auth.participant.id,
        decision.scope_key || decision.unit_id
      );
      let policyState = db.getProactivePolicyState(
        auth.participant.id,
        decision.experiment_id,
        decision.scope_key || decision.unit_id
      ) || {};
      policyState = {
        ...policyState,
        student_preference: studentPreference
      };
      if (resolution !== "shown") {
        policyState = db.upsertProactivePolicyState(
          proactivePolicyStateAfterResolution({
            existing: policyState,
            decision,
            interventionId: result.intervention?.id || "",
            resolution,
            resolvedAt,
            latencyMs
          })
        );
      }
      // A replay must not replace the original measurement with a later receipt.
      if (!result.idempotent) db.insertEvent({
        id: `${decisionId}:${resolution}`,
        user_id: auth.participant.id,
        type: "interaction",
        payload: {
          schemaVersion: 1,
          eventType: `proactive_offer_${resolution}`,
          source: "proactive_policy",
          chapterId: decision.chapter_id,
          unitId: decision.unit_id,
          sceneType: decision.scene_type,
          research: {
            experimentId: decision.experiment_id,
            condition: decision.condition
          },
          data: {
            decisionId,
            interventionId: result.intervention?.id || "",
            action: decision.action,
            supportLevel: decision.support_level,
            resolution,
            latencyMs,
            ...(resolution === "shown" ? exposure.value : {}),
            // 学生的理由说明（可选，接受时才有）。Hint Justification Rate 的唯一原料：
            // 只统计"接受且说明了理由"的提示，否则一路点接受就能刷过检查题。
            // 放在事件载荷里而不是新加列——不动表结构。
            justification,
            // 分母修正项：只有 justificationRequested 为真的接受才进 Hint
            // Justification Rate 的分母（详见 lib/research/process-metrics.js）。
            justificationRequested
          },
          timing: {
            clientAt: resolvedAt,
            durationMs: latencyMs
          }
        },
        created_at: resolvedAt
      });
      db.saveNow();
      sendJson(res, 200, {
        ok: true,
        data: {
          decisionId,
          resolution,
          idempotent: Boolean(result.idempotent),
          ...(resolution==='snoozed'?{deferredReviews:publicDeferredReviews(auth.participant.id,generation)}:{}),
          policyState: publicProactivePolicyState(policyState, {
            studentPreference
          })
        }
      });
      return;
    }

    if (
      req.method === "POST"
      && url.pathname === "/api/learning/proactive/check"
    ) {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) {
        sendJson(res, 401, { ok: false, message: "请先登录。" });
        return;
      }
      if (rejectAgentAssistanceDuringOutcome(res, auth.participant.id,{completingCheck:body.action!=="start",checkRoute:true})) {
        return;
      }
      const unitId = boundedLearningText(body.unitId, 180);
      const chapterId = boundedLearningText(
        body.chapterId || proactiveStudyConfig.chapterId,
        180
      );
      const sceneType = boundedLearningText(body.sceneType, 80);
      const scopeKey = boundedLearningText(body.scopeKey, 180);
      if (
        chapterId !== proactiveStudyConfig.chapterId
        || !scopeKey
        || !unitId
      ) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_verification_scope_invalid",
          message: "当前学习位置没有可提交的主动验证题。"
        });
        return;
      }
      const assignment = proactiveAssignmentForUser(auth.participant.id);
      if (!assignment) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_assignment_pending",
          message: "完成章前测后才能提交本章主动验证题。"
        });
        return;
      }
      const submissionKey=`${auth.participant.id}:${db.currentLearningGeneration(auth.participant.id)}:${boundedLearningText(body.checkId,180)}`;
      if(body.action!=='start' && proactiveCheckSubmissions.has(submissionKey))await proactiveCheckSubmissions.get(submissionKey);
      const policyState = db.getProactivePolicyState(
        auth.participant.id,
        proactiveStudyConfig.experimentId,
        scopeKey
      );
      if(body.action==='finish_discussion'){
        const user=auth.participant.id,decision=db.getProactiveDecisionForUser(user,boundedLearningText(body.decisionId,180));
        const life=proactivePolicy.lifecycle.normalize(parseStoredJson(policyState?.lifecycle_json||'{}',{}));
        if(!decision||decision.unit_id!==unitId||decision.chapter_id!==chapterId||(decision.scope_key||unitId)!==scopeKey
          ||(decision.scene_type||'slide')!==(sceneType||'slide')||decision.experiment_id!==proactiveStudyConfig.experimentId
          ||Number(decision.learning_generation||1)!==db.currentLearningGeneration(user)){
          sendJson(res,409,{ok:false,message:'这轮帮助已变化，请回到当前题目。'});return;
        }
        const intervention=db.getProactiveInterventionForDecision(user,decision.id);
        if(!parseStoredJson(intervention?.followup_outcome_json||'{}',{}).discussionEndedAt){
          if(life.phase!=='accepted_pending_response'||life.activeDecisionId!==decision.id||intervention?.status!=='accepted'){
            sendJson(res,409,{ok:false,message:'这条帮助当前无法结束，请先查看当前任务。'});return;
          }
          const at=nowIso();
          db.updateProactiveInterventionFollowup({userId:user,interventionId:intervention.id,followupOutcome:{discussionEndedAt:at},updatedAt:at});
          db.upsertProactivePolicyState(proactivePolicyStateRecord(policyState,{userId:user,scopeKey,updatedAt:at,
            lifecycle:{...life,phase:'idle',activeDecisionId:'',activeInterventionId:'',activeAction:'',reasonCode:'learner_ended_discussion'}}));
          db.saveNow();
        }
        sendJson(res,200,{ok:true,data:{policyState:publicProactivePolicyState(db.getProactivePolicyState(user,proactiveStudyConfig.experimentId,scopeKey))}});return;
      }
      if(body.action==='start'){
        const existing=db.listProactivePolicyStates(auth.participant.id,proactiveStudyConfig.experimentId).find(hasPendingProactiveCheck);
        if(existing){
          const saved=publicProactivePolicyState(existing);
          if(existing.scope_key===scopeKey && saved.checkContext?.unitId===unitId && saved.checkContext?.sceneType===(sceneType||'slide')){sendJson(res,200,{ok:true});return;}
          sendJson(res,409,{ok:false,code:'independent_check_in_progress',message:'请先完成独立检查，或结束本轮帮助。',checkContext:saved.checkContext});return;
        }
        const life=proactivePolicy.lifecycle.normalize(parseStoredJson(policyState?.lifecycle_json||'{}',{}));
        const decision=db.getProactiveDecisionForUser(auth.participant.id,life.activeDecisionId);
        const intervention=db.getProactiveIntervention(life.activeInterventionId);
        if(!policyState||life.phase!=='accepted_pending_response'||intervention?.status!=='accepted'||!decision
          ||decision.unit_id!==unitId||(decision.scene_type||'slide')!==(sceneType||'slide')
          ||decision.chapter_id!==chapterId||(decision.scope_key||decision.unit_id)!==scopeKey){
          sendJson(res,409,{ok:false,code:'proactive_check_not_ready',message:'这条帮助已经结束，请返回当前学习内容。'});return;
        }
        const at=nowIso(),next=proactivePolicy.lifecycle.afterStudentResponse({lifecycle:life,interventionId:life.activeInterventionId,respondedAt:at});
        const presentation=parseStoredJson(intervention.presentation||'{}',{});
        const checkAdapter=verificationAdapter(chapterId,auth.participant.id);
        const seen=supportCycles.issuedChecks(auth.participant.id,scopeKey,db.currentLearningGeneration(auth.participant.id));
        const check=presentVerificationCheck(auth.participant.id,checkAdapter?.nextVerificationCheck?.(scopeKey,next.supportLevel,life.lastVerificationCheckId,seen,presentation.questionId||presentation.questionContext?.questionId||'',{stageId:presentation.stageId}),scopeKey,seen.length,checkAdapter);
        if(!check){sendJson(res,409,{ok:false,message:'当前没有可用的独立检查。'});return;}
        next.activeVerificationCheckId=check.id;
        next.issuedVerificationCheckIds=[...(life.issuedVerificationCheckIds||[]),check.id];
        next.activeVerificationOptionOrder=check.presentedOptionOrder;
        db.upsertProactivePolicyState(proactivePolicyStateRecord(policyState,{userId:auth.participant.id,scopeKey,updatedAt:at,lastReasonCode:'student_requested_check',lifecycle:next}));
        db.insertEvent({id:crypto.randomUUID(),user_id:auth.participant.id,type:'interaction',payload:{eventType:'proactive_independent_check_requested',unitId,scopeKey,interventionId:life.activeInterventionId,checkId:check.id,selection:check.selection},created_at:at});
        db.saveNow();
        sendJson(res,200,{ok:true});return;
      }
      const completed=agentRuntime.state(auth.participant.id,db.currentLearningGeneration(auth.participant.id)).memory
        .find(row=>row.scope===scopeKey && row.payload.outcome.checkId===body.checkId && row.payload.outcome.unitId===unitId && row.payload.outcome.status);
      if(completed){sendJson(res,200,{ok:true,replayed:true,checkResult:completed.payload.outcome,study:proactiveStudyState(auth.participant.id,chapterId)});return;}
      const publicState = publicProactivePolicyState(policyState || {});
      const expectedCheck = publicState.verificationCheck;
      if (!policyState || !expectedCheck) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_verification_not_expected",
          message: "这道独立检查已经处理，或当前还没到检查阶段。"
        });
        return;
      }
      if (expectedCheck.id !== boundedLearningText(body.checkId, 180)) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_verification_stale",
          message: "这道独立检查已经更新，请刷新后再作答。"
        });
        return;
      }

      const quizResults = db.getQuizResultsByUserUnit(
        auth.participant.id,
        unitId
      );
      let resolved;
      try {
        resolved = learningAssistant.resolveAssistantContext({
          index: assistantIndexForUser(auth.participant.id),
          chapterId,
          unitId,
          sceneType,
          contextRef: body.contextRef || {
            kind: "proactive_verification",
            scope: "lesson"
          },
          quizSubmitted: assistantQuizReviewReady(auth.participant.id,unitId,quizResults)
        });
      } catch (error) {
        sendJson(res, error.status || 400, {
          ok: false,
          code: error.code || "assistant_context_error",
          message: error.message
        });
        return;
      }
      const resolvedScopeKey = boundedLearningText(
        resolved.unit.knowledgePointId || resolved.unit.id,
        180
      );
      if (
        resolved.unit.chapterId !== proactiveStudyConfig.chapterId
        || resolvedScopeKey !== scopeKey
      ) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_verification_context_mismatch",
          message: "验证题与当前知识点不一致，未记录本次作答。"
        });
        return;
      }

      const adapter = verificationAdapter(proactiveStudyConfig.chapterId,auth.participant.id);
      const declined = String(body.resolution || "") === "declined";
      const grade = declined
        ? null
        : adapter?.gradeVerificationCheck?.({
            knowledgePointId: scopeKey,
            supportLevel: publicState.currentLevel,
            checkId: expectedCheck.id,
            response: boundedLearningText(body.response, 80)
          });
      if (!declined && !grade) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_verification_response_invalid",
          message: "请选择一个选项后再提交。"
        });
        return;
      }

      const submittedAt = nowIso();
      const attemptId = crypto.randomUUID();
      const checkLifecycle = proactivePolicy.lifecycle.normalize(
        parseStoredJson(policyState.lifecycle_json || "{}", {})
      );
      const verificationResult = {
        attemptId,
        at: submittedAt, unitId, sceneType:sceneType||'slide', questionId:publicState.checkContext?.questionId||'',
        prompt:expectedCheck.prompt,presentedOptionOrder:expectedCheck.presentedOptionOrder,response:grade?.response??null,responseLabel:grade?.responseLabel||'',
        correctLabel:grade?.correctLabel||'',explanation:grade?.explanation||'',
        checkId: expectedCheck.id,
        stage: expectedCheck.stage,
        supportLevel: expectedCheck.supportLevel,
        source: "policy_owned_probe",
        instrumentVersion: expectedCheck.instrumentVersion,
        evidenceScope: expectedCheck.evidenceScope,
        subSkill: expectedCheck.subSkill,
        status: declined
          ? "declined"
          : grade.correct ? "correct" : "incorrect",
        correct: declined ? null : grade.correct
      };
      const evidence = {
        families: declined ? ["history"] : ["task", "history"],
        evidenceRefs: [{
          id: attemptId,
          sourceType: "policy_owned_probe",
          eventType: declined
            ? "proactive_verification_declined"
            : "proactive_verification_submitted",
          capturedAt: submittedAt
        }],
        independentAttemptDeclined: declined,
        independentAttemptVerified: !declined,
        independentAttemptSuccess: declined ? false : grade.correct,
        confirmedIncorrect: declined || grade.correct ? 0 : 1,
        confirmedCorrect: !declined && grade.correct ? 1 : 0,
        questionCount: declined ? 0 : 1,
        verificationCheckId: expectedCheck.id,
        verificationStage: expectedCheck.stage,
        verificationSource: "policy_owned_probe",
        verificationInstrumentVersion: expectedCheck.instrumentVersion,
        verificationEvidenceScope: expectedCheck.evidenceScope,
        verificationSubSkill: expectedCheck.subSkill,
        verificationResponse: declined ? "" : grade.response
      };
      db.insertEvent({
        id: attemptId,
        user_id: auth.participant.id,
        type: "interaction",
        payload: {
          schemaVersion: 1,
          eventType: declined
            ? "proactive_verification_declined"
            : "proactive_verification_submitted",
          source: "proactive_policy",
          chapterId,
          unitId: resolved.unit.id,
          sceneType,
          research: {
            experimentId: proactiveStudyConfig.experimentId,
            condition: assignment.condition
          },
          data: {
            checkId: expectedCheck.id,
            instrumentVersion: expectedCheck.instrumentVersion,
            evidenceScope: expectedCheck.evidenceScope,
            subSkill: expectedCheck.subSkill,
            interventionId: checkLifecycle.activeInterventionId,
            decisionId: checkLifecycle.activeDecisionId,
            itemSnapshot: {
              prompt: expectedCheck.prompt,
              options: expectedCheck.options
            },
            stage: expectedCheck.stage,
            supportLevel: expectedCheck.supportLevel,
            response: declined ? "" : grade.response,
            isCorrect: declined ? null : grade.correct
          },
          timing: {
            clientAt: submittedAt,
            durationMs: Math.max(
              0,
              Math.min(
                60 * 60 * 1000,
                Math.trunc(Number(body.durationMs || 0))
              )
            )
          }
        },
        created_at: submittedAt
      });
      let finishSubmission;
      proactiveCheckSubmissions.set(submissionKey,new Promise(resolve=>{finishSubmission=resolve;}));
      try { await handleManagedProactiveIntervention({
        res,
        auth,
        resolved,
        signal: {
          kind: "independent_attempt_outcome",
          sourceEventType: "policy_owned_probe",
          attemptId
        },
        quizAttempt: attachAssistantQuizAttempt(resolved, quizResults),
        sceneType,
        trustedEvidence: evidence,
        responseExtras: {
          checkResult: verificationResult
        }
      }); } finally { proactiveCheckSubmissions.delete(submissionKey);finishSubmission(); }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/learning/assistant/intervention") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      if (rejectAgentAssistanceDuringOutcome(res, auth.participant.id,{checkRoute:body.signal?.kind==='independent_attempt_outcome'})) return;
      const unitId = boundedLearningText(body.unitId, 180);
      const chapterId = boundedLearningText(body.chapterId, 180);
      const sceneType = boundedLearningText(body.sceneType, 80);
      const signal = body.signal && typeof body.signal === "object" && !Array.isArray(body.signal)
        ? body.signal
        : {};
      if (![
        "task_difficulty",
        "exploration_reflection",
        "mastery_enrichment",
        "repeated_parameter",
        "representation_switch",
        "quiz_review",
        "quiet_dwell",
        "formative_outcome",
        "independent_attempt_outcome",
        "student_requested_alternative"
      ].includes(String(signal.kind || ""))) {
        sendJson(res, 400, {
          ok: false,
          code: "assistant_intervention_signal_invalid",
          message: "这次学习信号不足以进行判断。"
        });
        return;
      }
      const quizResults = unitId
        ? db.getQuizResultsByUserUnit(auth.participant.id, unitId)
        : [];
      const quizSubmitted = assistantQuizReviewReady(auth.participant.id,unitId,quizResults);
      let resolved;
      try {
        resolved = learningAssistant.resolveAssistantContext({
          index: assistantIndexForUser(auth.participant.id),
          chapterId,
          unitId,
          sceneType,
          contextRef: body.contextRef || {
            kind: signal.kind === "repeated_parameter" ? "interaction" : "unit",
            scope: ["quiz_review", "formative_outcome"].includes(signal.kind)
              ? "quiz"
              : "lesson"
          },
          quizSubmitted
        });
      } catch (error) {
        sendJson(res, error.status || 400, {
          ok: false,
          code: error.code || "assistant_context_error",
          message: error.message
        });
        return;
      }
      const quizAttempt = attachAssistantQuizAttempt(resolved, quizResults);
      if (resolved.unit.chapterId === proactiveStudyConfig.chapterId) {
        let trustedEvidence = null;
        if (signal.kind === "student_requested_alternative") {
          const sourceDecisionId = boundedLearningText(
            signal.sourceDecisionId,
            180
          );
          const sourceDecision = sourceDecisionId
            ? db.getProactiveDecisionForUser(
                auth.participant.id,
                sourceDecisionId
              )
            : null;
          if (!sourceDecision) {
            sendJson(res, 404, {
              ok: false,
              code: "proactive_alternative_source_not_found",
              message: "原主动建议不存在，或不属于当前学生。"
            });
            return;
          }
          const resolvedScopeKey = boundedLearningText(
            resolved.unit.knowledgePointId || resolved.unit.id,
            180
          );
          const sourceScopeKey = boundedLearningText(
            sourceDecision.scope_key || sourceDecision.unit_id,
            180
          );
          if (
            sourceDecision.chapter_id !== proactiveStudyConfig.chapterId
            || sourceScopeKey !== resolvedScopeKey
            || sourceDecision.delivery_decision !== "intervene"
            || sourceDecision.action === "switch_representation"
          ) {
            sendJson(res, 409, {
              ok: false,
              code: "proactive_alternative_source_mismatch",
              message: "原建议与当前知识点不一致，不能据此切换帮助。"
            });
            return;
          }
          const sourceAccess = proactiveDecisionInteractionAccess(
            auth.participant.id,
            sourceDecision,
            Date.now()
          );
          if (!sourceAccess.ok) {
            const paused = sourceAccess.reason === "paused";
            const expired = sourceAccess.reason === "expired";
            sendJson(res, paused ? 409 : 410, {
              ok: false,
              code: paused
                ? "proactive_alternative_source_paused"
                : expired
                  ? "proactive_alternative_source_expired"
                  : "proactive_alternative_source_inactive",
              message: paused
                ? "主动实验已暂停，暂不能由这条建议切换帮助。"
                : expired
                  ? "原主动建议已过期，不能再由它切换帮助。"
                  : "原主动建议已不属于当前有效学习回合。"
            });
            return;
          }
          const sourceIntervention = db.getProactiveInterventionForDecision(
            auth.participant.id,
            sourceDecisionId
          );
          if (!sourceIntervention || sourceIntervention.status !== "shown") {
            sendJson(res, 409, {
              ok: false,
              code: "proactive_alternative_source_not_shown",
              message: "只有已经展示的主动建议才能换一种帮助。"
            });
            return;
          }
          const requestedAt = nowIso();
          const sourceResolution = db.resolveProactiveIntervention({
            userId: auth.participant.id,
            decisionId: sourceDecisionId,
            resolution: "alternative_requested",
            resolvedAt: requestedAt,
            latencyMs: Math.max(
              0,
              Date.now() - Date.parse(
                sourceDecision.created_at || requestedAt
              )
            ),
            followupOutcome: {
              outcome: "student_requested_alternative",
              sourceDecisionId,
              requestedAt
            }
          });
          if (!sourceResolution.ok) {
            sendJson(res, 409, {
              ok: false,
              code: "proactive_alternative_source_replayed",
              message: "原建议已经处理，不能重复换帮助。"
            });
            return;
          }
          const effectivePreference = proactiveStudentPreference(
            auth.participant.id,
            sourceScopeKey
          );
          const sourceState = db.getProactivePolicyState(
            auth.participant.id,
            sourceDecision.experiment_id,
            sourceScopeKey
          ) || {};
          db.upsertProactivePolicyState(
            proactivePolicyStateAfterResolution({
              existing: {
                ...sourceState,
                student_preference: effectivePreference
              },
              decision: sourceDecision,
              interventionId: sourceIntervention.id || "",
              resolution: "alternative_requested",
              resolvedAt: requestedAt,
              latencyMs: Math.max(
                0,
                Date.now() - Date.parse(
                  sourceDecision.created_at || requestedAt
                )
              )
            })
          );
          db.insertEvent({
            id: `${sourceDecisionId}:alternative_requested`,
            user_id: auth.participant.id,
            type: "interaction",
            payload: {
              schemaVersion: 1,
              eventType: "proactive_alternative_requested",
              source: "proactive_policy",
              chapterId: sourceDecision.chapter_id,
              unitId: sourceDecision.unit_id,
              sceneType,
              research: {
                experimentId: sourceDecision.experiment_id,
                condition: sourceDecision.condition
              },
              data: {
                sourceDecisionId,
                sourceInterventionId: sourceIntervention.id || "",
                sourceAction: sourceDecision.action,
                sourceSupportLevel: sourceDecision.support_level
              },
              timing: {
                clientAt: requestedAt,
                durationMs: Math.max(
                  0,
                  Date.now() - Date.parse(
                    sourceDecision.created_at || requestedAt
                  )
                )
              }
            },
            created_at: requestedAt
          });
          trustedEvidence = {
            families: ["history", "preference"],
            // 学生刚刚在界面上明确点了"换一种帮助"——这不是推测出来的证据，是确定事件。
            // 直接给满强度，避免它被别的证据强弱拖累。
            familyStrength: { history: 1, preference: 1 },
            sourceDecisionId,
            evidenceRefs: [{
              id: sourceDecisionId,
              sourceType: "proactive_decision",
              eventType: "proactive_alternative_requested",
              capturedAt: requestedAt
            }]
          };
          db.saveNow();
        }
        // 信号校验与"受保护测量阶段"的判定都在 handleManagedProactiveIntervention
        // 内部、`evaluate` 之后完成（理由见那里的注释），这里不做拦截。
        await handleManagedProactiveIntervention({
          res,
          auth,
          resolved,
          signal,
          quizAttempt,
          sceneType,
          trustedEvidence
        });
        return;
      }
      if (resolved.isQuiz && !quizSubmitted) {
        sendAssistantQuizLocked(res, auth.participant.id);
        return;
      }
      // 信号校验只有一份实现：管理式路径和传统路径都必须先过这一关，
      // 否则"伪造 quiz_review / 无效调参"在实验章节里只是静默静默掉，
      // 而不是被明确拒绝（详见 verifyAssistantProactiveSignal 的注释）。
      const signalCheck = verifyAssistantProactiveSignal({
        resolved,
        signal,
        quizAttempt,
        sceneType
      });
      if (!signalCheck.ok) {
        sendJson(res, signalCheck.status, {
          ok: false,
          code: signalCheck.code,
          message: signalCheck.message
        });
        return;
      }
      if (signalCheck.silentReason === "confirmed_error_absent") {
        sendJson(res, 200, {
          ok: true,
          provider: "deterministic-policy",
          fallback: false,
          decision: proactiveSilentAssistantDecision({
            reasonCodes: ["confirmed_error_absent"],
            uncertaintyScore: 0.05
          }),
          interventionId: "",
          interventionBudget: proactiveInterventionBudgetInfo(
            auth.participant.id,
            new Date()
          ),
          quota: assistantQuotaInfo(auth.participant.id)
        });
        return;
      }
      const verifiedSignal = signalCheck.signal;
      const interventionBudget = consumeAssistantInterventionBudget(auth.participant.id, new Date());
      if (!interventionBudget.ok) {
        sendJson(res, 429, {
          ok: false,
          code: "assistant_intervention_budget_exhausted",
          message: "知点今天已经减少主动打扰，仍可由你主动提问。",
          interventionBudget,
          quota: assistantQuotaInfo(auth.participant.id)
        });
        return;
      }
      const history = assistantRecentConversation(auth.participant.id, resolved, 4);
      const generated = await generateInterventionDecision({
        resolved,
        signal: verifiedSignal,
        history
      });
      const interventionId = issueAssistantIntervention(
        auth.participant.id,
        resolved,
        generated.decision
      );
      sendJson(res, 200, {
        ok: true,
        provider: generated.provider,
        fallback: generated.fallback,
        decision: generated.decision,
        interventionId,
        interventionBudget,
        quota: assistantQuotaInfo(auth.participant.id)
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/learning/notes") {
      const auth = authenticate(req);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const unitId = boundedLearningText(url.searchParams.get("unitId") || "", 180);
      if (unitId && !assistantContextIndex.units.has(unitId)) {
        sendJson(res, 400, { ok: false, code: "learning_note_unit_invalid", message: "学习位置不存在。" });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        notes: db.listLearningNotes(auth.participant.id, unitId, 500).map(publicLearningNote)
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/learning/notes/sync") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const incoming = Array.isArray(body.notes) ? body.notes.slice(0, 500) : [];
      try {
        const records = incoming.map((note) => sanitizeLearningNoteInput(auth.participant.id, note));
        const deletedIds = (Array.isArray(body.deletedIds) ? body.deletedIds : [])
          .slice(0, 500)
          .map((noteId) => boundedLearningText(noteId, 180))
          .filter((noteId) => /^[A-Za-z0-9:_-]{1,180}$/.test(noteId));
        db.syncLearningNotes(auth.participant.id, records, deletedIds);
        const unitId = boundedLearningText(body.unitId || "", 180);
        sendJson(res, 200, {
          ok: true,
          notes: db.listLearningNotes(auth.participant.id, unitId, 500).map(publicLearningNote)
        });
      } catch (error) {
        sendJson(res, error.status || 400, {
          ok: false,
          code: error.code || "learning_note_sync_failed",
          message: error.message || "笔记同步失败。"
        });
      }
      return;
    }

    const learningNoteMatch = url.pathname.match(/^\/api\/learning\/notes\/([^/]+)$/);
    if (learningNoteMatch && ["PUT", "DELETE"].includes(req.method)) {
      const body = req.method === "PUT" ? await readJsonBody(req) : {};
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const noteId = decodeURIComponent(learningNoteMatch[1]);
      if (req.method === "DELETE") {
        const deleted = db.deleteLearningNote(auth.participant.id, noteId);
        if (!deleted) {
          sendJson(res, 404, { ok: false, code: "learning_note_not_found", message: "这条笔记不存在或已删除。" });
          return;
        }
        sendJson(res, 200, { ok: true, deleted: true, noteId });
        return;
      }
      try {
        const record = sanitizeLearningNoteInput(auth.participant.id, body, noteId);
        const saved = db.upsertLearningNote(record);
        sendJson(res, 200, { ok: true, note: publicLearningNote(saved) });
      } catch (error) {
        sendJson(res, error.status || 400, {
          ok: false,
          code: error.code || "learning_note_save_failed",
          message: error.message || "笔记保存失败。"
        });
      }
      return;
    }

    const assistantConversationMatch = url.pathname.match(
      /^\/api\/learning\/assistant\/conversations\/([^/]+)$/
    );
    if (assistantConversationMatch && ["PATCH", "DELETE"].includes(req.method)) {
      const body = req.method === "PATCH" ? await readJsonBody(req) : {};
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const conversationId = decodeURIComponent(assistantConversationMatch[1]);
      const existing = db.getLearningAssistantConversation(auth.participant.id, conversationId);
      if (!existing) {
        sendJson(res, 404, {
          ok: false,
          code: "assistant_conversation_not_found",
          message: "这段对话不存在或已被删除。"
        });
        return;
      }
      if (req.method === "DELETE") {
        db.deleteLearningAssistantConversation(auth.participant.id, conversationId);
        sendJson(res, 200, { ok: true, deleted: true, conversationId });
        return;
      }

      const action = String(body.action || "").trim();
      const updatedAt = nowIso();
      let updated = null;
      if (action === "rename") {
        const title = String(body.title || "").replace(/\s+/g, " ").trim().slice(0, 80);
        if (!title) {
          sendJson(res, 400, {
            ok: false,
            code: "assistant_conversation_title_required",
            message: "请输入对话名称。"
          });
          return;
        }
        updated = db.renameLearningAssistantConversation(
          auth.participant.id,
          conversationId,
          title,
          updatedAt
        );
      } else if (["archive", "restore"].includes(action)) {
        updated = db.setLearningAssistantConversationArchived(
          auth.participant.id,
          conversationId,
          action === "archive" ? updatedAt : "",
          updatedAt
        );
      } else {
        sendJson(res, 400, {
          ok: false,
          code: "assistant_conversation_action_invalid",
          message: "无法识别这项会话操作。"
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        conversation: publicAssistantConversation(updated)
      });
      return;
    }

    if (
      req.method === "POST"
      && url.pathname === "/api/learning/assistant/quiz-review/action"
    ) {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const action = String(body.action || "").trim();
      if (!["continue", "next", "stop"].includes(action)) {
        sendJson(res, 400, {
          ok: false,
          code: "assistant_quiz_review_action_invalid",
          message: "无法识别这项错题复盘操作。"
        });
        return;
      }
      const conversationId = boundedLearningText(body.conversationId, 180);
      const assistantMessageId = boundedLearningText(body.assistantMessageId, 180);
      const unitId = boundedLearningText(body.unitId, 180);
      const chapterId = boundedLearningText(body.chapterId, 180);
      const sceneType = boundedLearningText(body.sceneType, 80);
      const conversation = db.getLearningAssistantConversation(
        auth.participant.id,
        conversationId
      );
      const sourceMessage = db.getLearningAssistantMessage(
        auth.participant.id,
        assistantMessageId
      );
      if (
        !conversation
        || !sourceMessage
        || sourceMessage.role !== "assistant"
        || sourceMessage.conversation_id !== conversation.id
        || sourceMessage.unit_id !== unitId
      ) {
        sendJson(res, 404, {
          ok: false,
          code: "assistant_quiz_review_state_not_found",
          message: "这段错题复盘已不在当前对话中，请重新开始。"
        });
        return;
      }
      const latestMessage = db.getLearningAssistantMessages(
        auth.participant.id,
        conversation.thread_key,
        1,
        conversation.id
      )[0];
      if (!latestMessage || latestMessage.id !== sourceMessage.id) {
        sendJson(res, 409, {
          ok: false,
          code: "assistant_quiz_review_state_stale",
          message: "这不是当前对话最新的复盘步骤，请从最新回答继续。"
        });
        return;
      }
      const quizResults = db.getQuizResultsByUserUnit(auth.participant.id, unitId);
      const quizSubmitted = assistantQuizReviewReady(auth.participant.id,unitId,quizResults);
      let resolved;
      try {
        resolved = learningAssistant.resolveAssistantContext({
          index: assistantIndexForUser(auth.participant.id),
          chapterId,
          unitId,
          sceneType,
          contextRef: { kind: "unit", scope: "quiz" },
          quizSubmitted
        });
      } catch (error) {
        sendJson(res, error.status || 400, {
          ok: false,
          code: error.code || "assistant_context_error",
          message: error.message
        });
        return;
      }
      if (!resolved.isQuiz || !quizSubmitted) {
        sendAssistantQuizLocked(res, auth.participant.id);
        return;
      }
      const quizAttempt = attachAssistantQuizAttempt(resolved, quizResults);
      const progress = assistantQuizReviewProgress(sourceMessage);
      if (
        !quizAttempt
        || quizAttempt.pendingReview > 0
        || quizAttempt.incorrect <= 0
        || !["awaiting_choice", "awaiting_reply"].includes(progress.status)
      ) {
        sendJson(res, 409, {
          ok: false,
          code: "assistant_quiz_review_state_unavailable",
          message: "当前没有可继续的错题复盘步骤，请重新开始复盘。"
        });
        return;
      }
      if (action === "stop") {
        const stopped = {
          ...progress,
          status: "stopped",
          done: false,
          action: "",
          completionMessage: "已结束本轮错题复盘。"
        };
        updateAssistantQuizReviewProgress(sourceMessage, stopped);
        sendJson(res, 200, {
          ok: true,
          done: false,
          progress: normalizeAssistantQuizReviewProgress(stopped)
        });
        return;
      }
      if (progress.status !== "awaiting_choice") {
        sendJson(res, 409, {
          ok: false,
          code: "assistant_quiz_review_reply_pending",
          message: "上一步复盘问题正在等待你的回答。"
        });
        return;
      }
      const currentIndex = quizReviewIndexFromProgress(resolved, progress);
      if (currentIndex < 0) {
        sendJson(res, 409, {
          ok: false,
          code: "assistant_quiz_review_attempt_changed",
          message: "测验结果已经更新，请重新开始本轮复盘。"
        });
        return;
      }
      const targetReviewIndex = action === "continue" ? currentIndex : currentIndex + 1;
      if (targetReviewIndex >= quizAttempt.incorrectItems.length) {
        const completionMessage = `本轮 ${quizAttempt.incorrectItems.length} 道错题已复盘完成。`;
        const completed = {
          ...progress,
          status: "completed",
          done: true,
          action: "",
          completionMessage
        };
        updateAssistantQuizReviewProgress(sourceMessage, completed);
        sendJson(res, 200, {
          ok: true,
          done: true,
          progress: normalizeAssistantQuizReviewProgress(completed),
          completionMessage
        });
        return;
      }
      const decision = quizReviewDecisionForIndex(resolved, targetReviewIndex);
      if (!decision || decision.action !== "review_mistake") {
        sendJson(res, 409, {
          ok: false,
          code: "assistant_quiz_review_target_unavailable",
          message: "下一步错题复盘暂时不可用，请稍后再试。"
        });
        return;
      }
      const visible = action === "next";
      const pendingProgress = {
        ...progress,
        status: "awaiting_reply",
        done: false,
        action,
        targetReviewIndex,
        targetQuestionId: decision.questionId || ""
      };
      updateAssistantQuizReviewProgress(sourceMessage, pendingProgress);
      const interventionId = issueAssistantIntervention(
        auth.participant.id,
        resolved,
        {
          ...decision,
          promptVisible: visible,
          sourceMessageId: sourceMessage.id,
          reviewAction: action
        }
      );
      sendJson(res, 200, {
        ok: true,
        done: false,
        progress: normalizeAssistantQuizReviewProgress(pendingProgress),
        prompt: publicQuizReviewPrompt({
          resolved,
          sceneType,
          decision,
          interventionId,
          sourceMessageId: sourceMessage.id,
          reviewAction: action,
          visible
        })
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/learning/assistant/history") {
      const auth = authenticate(req);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const unitId = String(url.searchParams.get("unitId") || "").trim();
      const chapterId = String(url.searchParams.get("chapterId") || "").trim();
      const sceneType = String(url.searchParams.get("sceneType") || "").trim();
      const conversationId = String(url.searchParams.get("conversationId") || "").trim();
      const quizResults = unitId
        ? db.getQuizResultsByUserUnit(auth.participant.id, unitId)
        : [];
      const quizSubmitted = assistantQuizReviewReady(auth.participant.id,unitId,quizResults);
      let resolved;
      try {
        resolved = learningAssistant.resolveAssistantContext({
          index: assistantIndexForUser(auth.participant.id),
          chapterId,
          unitId,
          sceneType,
          contextRef: {
            kind: "unit",
            scope: unitId.endsWith("-pre") || unitId.endsWith("-formative") || unitId.endsWith("-post")
              ? "quiz"
              : "lesson"
          },
          quizSubmitted
        });
      } catch (error) {
        sendJson(res, error.status || 400, {
          ok: false,
          code: error.code || "assistant_context_error",
          message: error.message
        });
        return;
      }
      if (resolved.isQuiz && !quizSubmitted) {
        sendAssistantQuizLocked(res, auth.participant.id);
        return;
      }
      if (resolved.isQuiz) attachAssistantQuizAttempt(resolved, quizResults);
      let conversation = null;
      if (conversationId) {
        const found = db.getLearningAssistantConversation(auth.participant.id, conversationId);
        if (!found || found.thread_key !== resolved.threadKey) {
          sendJson(res, 404, {
            ok: false,
            code: "assistant_conversation_not_found",
            message: "这段历史对话不存在，或不属于当前学习位置。"
          });
          return;
        }
        conversation = publicAssistantConversation(found);
      } else {
        const latest = db.listLearningAssistantConversations(
          auth.participant.id,
          resolved.threadKey,
          1
        )[0];
        conversation = latest ? publicAssistantConversation(latest) : null;
      }
      const messages = conversation
        ? db.getLearningAssistantMessages(
            auth.participant.id,
            resolved.threadKey,
            assistantHistoryMessageLimit,
            conversation.id
          ).filter((row) => quizSubmitted || Number(row.quiz_submitted || 0) !== 1)
        : [];
      let pendingQuizReviewPrompt = null;
      const latestAssistantMessage = [...messages].reverse().find((row) => row.role === "assistant");
      if (resolved.isQuiz && latestAssistantMessage) {
        const progress = assistantQuizReviewProgress(latestAssistantMessage);
        if (progress.status === "awaiting_reply") {
          const targetReviewIndex = quizReviewIndexFromProgress(
            resolved,
            progress,
            { target: true }
          );
          const decision = targetReviewIndex >= 0
            ? quizReviewDecisionForIndex(resolved, targetReviewIndex)
            : null;
          if (
            decision?.action === "review_mistake"
            && (!progress.targetQuestionId || decision.questionId === progress.targetQuestionId)
          ) {
            const visible = progress.action === "next";
            const interventionId = issueAssistantIntervention(
              auth.participant.id,
              resolved,
              {
                ...decision,
                promptVisible: visible,
                sourceMessageId: latestAssistantMessage.id,
                reviewAction: progress.action
              }
            );
            pendingQuizReviewPrompt = publicQuizReviewPrompt({
              resolved,
              sceneType,
              decision,
              interventionId,
              sourceMessageId: latestAssistantMessage.id,
              reviewAction: progress.action,
              visible
            });
          }
        }
      }
      sendJson(res, 200, {
        ok: true,
        threadKey: resolved.threadKey,
        conversation,
        conversationTurnLimit: assistantConversationTurnLimit,
        conversationTurns: Math.floor(Number(conversation?.messageCount || 0) / 2),
        contextRef: resolved.contextRef,
        quizSubmitted,
        provider: assistantProviderInfo(),
        quota: assistantQuotaInfo(auth.participant.id),
        pendingQuizReviewPrompt,
        pendingSupportPrompt: restoreAcceptedSupportPrompt(auth.participant.id,resolved,sceneType),
        messages: messages.map(publicAssistantMessage)
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/learning/assistant/ask") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      if(pilotStudy.activeProbe(auth.participant.id,db.currentLearningGeneration(auth.participant.id))) {
        sendJson(res,409,{ok:false,message:"请先回答或跳过当前预试记录，再请求帮助。"});return;
      }
      if (rejectAgentAssistanceDuringOutcome(res, auth.participant.id)) return;
      const question = String(body.question || "").replace(/\u0000/g, "").trim().slice(0, 1200);
      const assistantIntent = ["self_check", "rephrase", "practice"].includes(String(body.assistantIntent || "").trim())
        ? String(body.assistantIntent).trim()
        : "";
      const proactiveInterventionId = boundedLearningText(body.proactiveInterventionId, 180);
      const requestedSupportCycleId = boundedLearningText(body.supportCycleId,180);
      const inputOrigin=['manual_submit','action_button','suggested_draft','programmatic'].includes(body.inputOrigin)?body.inputOrigin:'unrecorded';
      const inputActionLabel=boundedLearningText(body.inputActionLabel,120);
      const unitId = String(body.unitId || "").trim();
      const chapterId = String(body.chapterId || "").trim();
      const sceneType = String(body.sceneType || "").trim();
      if (!question || !unitId) {
        sendJson(res, 400, { ok: false, message: "请输入问题，并保持当前学习单元有效。" });
        return;
      }
      const quizResults = db.getQuizResultsByUserUnit(auth.participant.id, unitId);
      const quizSubmitted = assistantQuizReviewReady(auth.participant.id,unitId,quizResults);
      let resolved;
      try {
        resolved = learningAssistant.resolveAssistantContext({
          index: assistantIndexForUser(auth.participant.id),
          chapterId,
          unitId,
          sceneType,
          contextRef: body.contextRef,
          quizSubmitted
        });
      } catch (error) {
        sendJson(res, error.status || 400, {
          ok: false,
          code: error.code || "assistant_context_error",
          message: error.message
        });
        return;
      }
      if (resolved.isQuiz && !quizSubmitted) {
        sendAssistantQuizLocked(res, auth.participant.id);
        return;
      }
      if(resolved.isQuiz&&['pre','post'].includes(resolved.unit.phase)&&resolved.unit.quizQuestions.some(q=>/^fl-r\d+-/.test(q.id))){sendJson(res,409,{ok:false,code:'research_test_feedback_withheld',message:'本次研究测验的题目暂不讲解，请回到课程内容学习。研究规定的测量结束后再统一反馈。'});return;}
      // Only a complete, server-recorded pretest opens discussion before setup.
      const completedPretest = resolved.isQuiz && resolved.unit.phase === "pre"
        && resolved.unit.quizQuestions.length > 0
        && resolved.unit.quizQuestions.every(q => quizResults.some(r => r.question_id === q.id));
      if(rejectUnpreparedLearner(res,auth.participant.id,completedPretest
        ? {phase:"pre",chapterId:resolved.unit.chapterId,unitId:resolved.unit.id,existingPretestGrade:true}
        : null,{manualConceptAfterPretest:!resolved.isQuiz&&resolved.unit.chapterId===proactiveStudyConfig.chapterId
          &&!resolved.contextRef?.questionId&&resolved.contextRef?.scope!=='quiz'
          &&Boolean(proactivePolicy.adapterForChapter(resolved.unit.chapterId)?.knowledgePoint(resolved.unit.knowledgePointId||resolved.unit.id))}))return;
      attachAssistantQuizAttempt(resolved, quizResults);
      if (!resolved.isQuiz && resolved.contextRef.sceneType === 'slide' && lectureSupport.lecturePage(unitId, 1)) {
        resolved.visibleLecture = lectureSupport.lecturePage(unitId, currentLecturePage(auth.participant.id, unitId));
      }
      let associatedSupportCycle=null;
      if(requestedSupportCycleId){
        const user=auth.participant.id,generation=db.currentLearningGeneration(user);
        const scope=resolved.unit.knowledgePointId||resolved.unit.id;
        const cycle=supportCycles.current(user,scope,generation),run=threeArmStudy.get(user);
        const snapshotRaw=db.getLearningSnapshotState(user,nowIso()).snapshot?.data;
        const snapshot=typeof snapshotRaw==='string'?parseStoredJson(snapshotRaw,{}):snapshotRaw||{};
        const confirmed=cycle?.confirmedAt || cycle?.initiation==='student_confirmed_need'&&cycle.need?.source==='student_confirmed';
        const sameRun=run?cycle?.supportSpec?.runId===run.id:!cycle?.supportSpec?.runId;
        const correctLecture=cycle?.sceneType!=='slide'||!lectureSupport.lecturePage(scope,1)
          ||(cycle.lecturePage??cycle.content?.lecturePage)===resolved.visibleLecture?.page&&Boolean(resolved.visibleLecture);
        const valid=!proactiveInterventionId&&!resolved.isQuiz&&resolved.unit.type==='knowledge'&&scope===unitId
          &&snapshot.currentUnitId===unitId&&cycle?.id===requestedSupportCycleId&&cycle.scope===scope
          &&cycle.generation===generation&&cycle.experimentId===proactiveStudyConfig.experimentId&&sameRun
          &&correctLecture&&cycle.profileRevision===(researchControlStore.read(user)?.revision||0)
          &&['offered','engaged'].includes(cycle.status)&&confirmed&&Boolean(cycle.content)&&Number.isInteger(cycle.rounds)&&cycle.rounds>0;
        if(!valid){sendJson(res,409,{ok:false,code:'assistant_support_cycle_mismatch',message:'当前帮助已变化，请在这轮帮助中重新发送回复。'});return;}
        associatedSupportCycle=cycle;
        resolved.contextRef={...resolved.contextRef,supportCycleId:cycle.id,supportRound:cycle.rounds,supportScope:scope,errorFocus:cycle.errorFocus,supportFollowups:cycle.profile.supportFollowups};
      }
      let proactiveIntervention = proactiveInterventionId
        ? getAssistantIntervention(auth.participant.id, unitId, proactiveInterventionId)
        : null;
      if (proactiveInterventionId && !proactiveIntervention) {
        const restored = restoreAcceptedSupportPrompt(auth.participant.id, resolved, sceneType);
        if (restored?.interventionId === proactiveInterventionId)
          proactiveIntervention = getAssistantIntervention(auth.participant.id, unitId, proactiveInterventionId);
      }
      if(proactiveIntervention)resolved.contextRef={...resolved.contextRef,supportFollowups:proactiveIntervention.supportFollowups,errorFocus:proactiveIntervention.errorFocus};
      const independentCheckState = db.getProactivePolicyState(
        auth.participant.id, proactiveStudyConfig.experimentId, resolved.unit.knowledgePointId || resolved.unit.id
      );
      if (hasPendingProactiveCheck(independentCheckState)) {
        sendJson(res, 409, { ok: false, code: "independent_check_in_progress", message: "完成独立检查或结束本轮帮助后，可以继续提问。" });
        return;
      }
      if (proactiveInterventionId && !proactiveIntervention) {
        sendJson(res, 409, {
          ok: false,
          code: "assistant_intervention_expired",
          message: "这次复盘提示已失效，请重新开始复盘。",
          quota: assistantQuotaInfo(auth.participant.id)
        });
        return;
      }
      if(proactiveIntervention){
        const issued=db.getProactiveIntervention(proactiveIntervention.id);
        const presentation=parseStoredJson(issued?.presentation||'{}',{});
        if(issued&&['offered','shown'].includes(issued.status)&&presentation.authority?.level==='A2'){
          const acceptedAt=nowIso();
          if(issued.status==='offered')db.resolveProactiveIntervention({userId:auth.participant.id,decisionId:issued.decision_id,resolution:'shown',resolvedAt:acceptedAt,latencyMs:0});
          db.resolveProactiveIntervention({userId:auth.participant.id,decisionId:issued.decision_id,resolution:'accepted',resolvedAt:acceptedAt,latencyMs:0});
          const decision=db.getProactiveDecisionForUser(auth.participant.id,issued.decision_id);
          const state=db.getProactivePolicyState(auth.participant.id,issued.experiment_id,decision?.scope_key||issued.unit_id);
          if(decision)db.upsertProactivePolicyState(proactivePolicyStateAfterResolution({existing:state||{},decision,interventionId:issued.id,resolution:'accepted',resolvedAt:acceptedAt}));
        }
      }
      const policyInterventionAccess = proactiveIntervention
        ? policyAssistantInterventionAccess(
            auth.participant.id,
            unitId,
            proactiveIntervention
          )
        : { ok: true, code: "", terminal: false };
      if (!policyInterventionAccess.ok) {
        if (policyInterventionAccess.terminal) {
          getAssistantIntervention(
            auth.participant.id,
            unitId,
            proactiveInterventionId,
            { consume: true }
          );
        }
        const paused = policyInterventionAccess.code === "assistant_intervention_paused";
        const notAccepted = policyInterventionAccess.code
          === "assistant_intervention_not_accepted";
        sendJson(res, 409, {
          ok: false,
          code: policyInterventionAccess.code,
          message: paused
            ? "主动实验已暂停，这次帮助暂不继续；你仍可移除提示后主动提问。"
            : notAccepted
              ? "请先明确接受这次主动建议，再提交对应回复。"
              : "这次主动帮助已结束，请按你的想法重新提问。",
          quota: assistantQuotaInfo(auth.participant.id)
        });
        return;
      }
      let proactiveReviewSourceMessage = null;
      const selectedTextRequest=resolved.contextRef&&resolved.contextRef.kind!=='unit'&&Boolean(resolved.contextRef.excerpt?.trim()||resolved.contextRef.latex||resolved.contextRef.semanticId);
      if(learnerEnrollment(auth.participant.id)?.experiencePolicy && !resolved.isQuiz && !proactiveIntervention && !selectedTextRequest){
        const scope=resolved.unit.knowledgePointId||resolved.unit.id;
        const cycle=supportCycles.current(auth.participant.id,scope,db.currentLearningGeneration(auth.participant.id));
        if(!cycle?.confirmedAt || !cycle.content){sendJson(res,409,{ok:false,code:'awaiting_agent_support',message:'本次演练由知点先提供帮助；确认需要后，可以在这里继续讨论。'});return;}
      }
      const proactivePrompt = proactiveIntervention?.assistantPrompt || "";
      if (proactiveIntervention?.action === "review_mistake") {
        resolved.quizReviewIndex = Math.max(
          0,
          Math.trunc(Number(proactiveIntervention.reviewIndex || 0))
        );
      }
      const rate = checkAssistantRateLimit(auth.participant.id);
      if (!rate.ok) {
        sendJson(res, 429, {
          ok: false,
          code: "assistant_rate_limited",
          message: "提问有点密集，先观察一下课件，稍后再继续。",
          retryAfterSeconds: rate.retryAfterSeconds
        });
        return;
      }

      const requestedAt = new Date();
      const providerInfo = assistantProviderInfo();
      let quota = assistantQuotaInfo(auth.participant.id, requestedAt);
      let quotaReserved = false;
      let conversationState;
      try {
        conversationState = assistantConversationForRequest(
          auth.participant.id,
          resolved,
          body.conversationId,
          requestedAt.toISOString()
        );
      } catch (error) {
        sendJson(res, error.status || 400, {
          ok: false,
          code: error.code || "assistant_conversation_error",
          message: error.message,
          quota
        });
        return;
      }
      const { conversation } = conversationState;
      if (proactiveIntervention?.sourceMessageId) {
        const sourceMessage = db.getLearningAssistantMessage(
          auth.participant.id,
          proactiveIntervention.sourceMessageId
        );
        const sourceProgress = assistantQuizReviewProgress(sourceMessage);
        const targetReviewIndex = quizReviewIndexFromProgress(
          resolved,
          sourceProgress,
          { target: true }
        );
        if (
          !sourceMessage
          || sourceMessage.role !== "assistant"
          || sourceMessage.conversation_id !== conversation.id
          || sourceMessage.unit_id !== unitId
          || sourceProgress.status !== "awaiting_reply"
          || targetReviewIndex !== proactiveIntervention.reviewIndex
          || (
            proactiveIntervention.questionId
            && sourceProgress.targetQuestionId
            && proactiveIntervention.questionId !== sourceProgress.targetQuestionId
          )
        ) {
          sendJson(res, 409, {
            ok: false,
            code: "assistant_intervention_expired",
            message: "这次复盘步骤已被更新，请从最新回答继续。",
            quota
          });
          return;
        }
        proactiveReviewSourceMessage = sourceMessage;
      }
      const conversationTurns = Math.floor(Number(conversation.messageCount || 0) / 2);
      if (conversationTurns >= assistantConversationTurnLimit) {
        sendJson(res, 409, {
          ok: false,
          code: "assistant_conversation_turn_limit",
          message: `这段对话已达到 ${assistantConversationTurnLimit} 轮，请新建对话继续。`,
          conversationTurnLimit: assistantConversationTurnLimit,
          conversationTurns,
          quota
        });
        return;
      }
      if (assistantRequestConsumesQuota(providerInfo)) {
        quota = consumeAssistantQuota(auth.participant.id, requestedAt);
        if (!quota.ok) {
          sendJson(res, 429, {
            ok: false,
            code: "assistant_daily_quota_exhausted",
            message: "今天的知点额度已用完，明天可以继续提问。",
            quota
          });
          return;
        }
        quotaReserved = true;
      }
      const historyRows = conversationState.createConversation
        ? []
        : db.getLearningAssistantMessages(
            auth.participant.id,
            resolved.threadKey,
            assistantHistoryMessageLimit,
            conversation.id
          ).filter((row) => (quizSubmitted || Number(row.quiz_submitted || 0) !== 1)
            && (!associatedSupportCycle||parseAssistantContextJson(row.context_json).supportCycleId===associatedSupportCycle.id));
      const history = historyRows.map((row) => ({
        role: row.role,
        content: row.content,
        questionId:parseAssistantContextJson(row.context_json).questionId||'',
        discussionTarget:parseAssistantContextJson(row.context_json).modelAudit?.contextAudit?.discussionTarget||'',
        activeCheckId:parseAssistantContextJson(row.context_json).modelAudit?.contextAudit?.activeCheckId||''
      }));
      const askedAt = requestedAt.toISOString();
      const userMessageId = crypto.randomUUID();
      if(associatedSupportCycle?.status==='offered'){
        associatedSupportCycle=supportCycles.act(auth.participant.id,associatedSupportCycle.id,associatedSupportCycle.generation,
          {action:'accept',source:'in_task_reply'},{adapter:verificationAdapter(resolved.unit.chapterId,auth.participant.id)});
      }

      if (proactiveIntervention) {
        getAssistantIntervention(
          auth.participant.id,
          unitId,
          proactiveInterventionId,
          { consume: true }
        );
      }
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Accel-Buffering": "no"
      });
      res.flushHeaders?.();
      writeNdjson(res, {
        type: "meta",
        threadKey: resolved.threadKey,
        conversationId: conversation.id,
        conversationTurnLimit: assistantConversationTurnLimit,
        conversationTurns: conversationTurns + 1,
        userMessageId,
        contextRef: resolved.contextRef,
        quizSubmitted,
        provider: providerInfo,
        quota
      });
      const requestController=new AbortController();
      const requestUser=auth.participant.id;
      if(!activeAssistantModelRequests.has(requestUser))activeAssistantModelRequests.set(requestUser,new Set());
      const activeRequests=activeAssistantModelRequests.get(requestUser);activeRequests.add(requestController);
      const requestStarted=Date.now();let executionStarted=null;
      const requestEvidence=(status,extra={})=>db.insertEvent({id:crypto.randomUUID(),user_id:auth.participant.id,type:'interaction',created_at:nowIso(),payload:{eventType:status==='started'?'assistant_request_started':'assistant_request_finished',source:'assistant_server',chapterId,unitId,sceneType,data:{requestId:userMessageId,conversationId:conversation.id,questionId:resolved.contextRef?.questionId||'',inputOrigin,inputActionLabel,status,
        ...(associatedSupportCycle?{supportCycleId:associatedSupportCycle.id,supportRound:associatedSupportCycle.rounds,supportScope:associatedSupportCycle.scope}:{}),...extra}}});
      requestEvidence('started');
      const cancelRequest=()=>{if(!res.writableEnded)requestController.abort(Object.assign(new Error('Learner request disconnected'),{code:'MODEL_CANCELLED',name:'AbortError'}));};
      res.once('close',cancelRequest);
      if(res.destroyed)cancelRequest();
      // Periodic NDJSON frames keep an idle response visible to the proxy;
      // the client ignores heartbeat frames and continues reading the turn.
      const heartbeat=setInterval(()=>writeNdjson(res,{type:'heartbeat'}),10000);
      let generated,generationError;
      resolved.interactiveStage=assistantInteractiveStage(auth.participant.id,resolved,question,associatedSupportCycle?.need?.need==='enrichment');
      if(resolved.interactiveStage)resolved.contextRef.stageId=resolved.interactiveStage.stageId;
      try{generated = await generateAssistantTurn({
        signal:requestController.signal,
        onQueue:({position})=>{if(!position)executionStarted??=Date.now();writeNdjson(res,{type:'status',phase:position?'queued':'generating',position,message:position?`知点正在依次回答，你在等待队列中排第 ${position} 位。可以停止等待，继续学习。`:'知点正在组织这一步的解释…'});},
        resolved,
        question,
        history,
        quizSubmitted,
        assistantIntent,
        proactivePrompt,
        learningMemory: learningMemoryFor(auth.participant.id,chapterId),
        supportContext: (()=>{
          const profile=researchControlStore.read(auth.participant.id)?.profile||{},scope=resolved.unit.knowledgePointId||resolved.unit.id;
          const activeCycle=associatedSupportCycle;
          const life=parseStoredJson(independentCheckState?.lifecycle_json||'{}',{});
          const acceptedDecision=life.activeDecisionId&&db.getProactiveDecisionForUser(auth.participant.id,life.activeDecisionId);
          const acceptedHere=life.phase==='accepted_pending_response'&&acceptedDecision?.unit_id===resolved.unit.id&&(acceptedDecision.scene_type||'slide')===(sceneType||'slide');
          const focusQuestionId=resolved.contextRef?.questionId||'';
          const recentCheck=activeCycle?null:agentRuntime.state(auth.participant.id,db.currentLearningGeneration(auth.participant.id)).memory
            .filter(row=>row.scope===scope&&row.payload?.outcome?.unitId===resolved.unit.id&&(!focusQuestionId||row.payload.outcome.questionId===focusQuestionId))
            .sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))[0]?.payload?.outcome;
          return {phase:activeCycle?.status||(acceptedHere?life.phase:'free_question'),
            ...(activeCycle?{supportCycleId:activeCycle.id,supportRound:activeCycle.rounds,helpOriginScene:activeCycle.sceneType,
              previousSupport:{message:boundedLearningText(activeCycle.content?.message,1600,true),nextStep:boundedLearningText(activeCycle.content?.nextStep,500,true)}}:{}),
            lastCompletedCheck:recentCheck?{checkId:recentCheck.checkId,sourceQuestionId:recentCheck.questionId,prompt:recentCheck.prompt,response:recentCheck.responseLabel,correctAnswer:recentCheck.correctLabel,explanation:recentCheck.explanation,status:recentCheck.status}:null,
            scaffoldLevel:activeCycle?.plan?.knowledgeScaffoldLevel||(acceptedHere?life.supportLevel:null)||profile.initialSupportLevel||null,
            preferences:{initialLevel:profile.initialSupportLevel||null,maximumLevel:profile.maxSupportLevel||null,dose:profile.supportDose||null,format:profile.presentationFormat||null,supportFollowups:profile.supportFollowups},
            confirmedNeed:activeCycle?{need:activeCycle.need?.need,note:activeCycle.need?.note||''}:null,
            availableActions:['return_to_courseware','continue_conversation']};
        })()
      });}catch(error){generationError=error;}finally{clearInterval(heartbeat);res.removeListener('close',cancelRequest);activeRequests.delete(requestController);if(!activeRequests.size)activeAssistantModelRequests.delete(requestUser);}
      const withdrawn=threeArmStudy.get(requestUser)?.status==='withdrawn';
      const checkStarted=supportCycles.protects(requestUser,db.currentLearningGeneration(requestUser))
        ||db.listProactivePolicyStates(requestUser,proactiveStudyConfig.experimentId).some(hasPendingProactiveCheck);
      if(requestController.signal.aborted||res.destroyed||withdrawn||checkStarted){
        requestEvidence('cancelled',{queueMs:(executionStarted||Date.now())-requestStarted,executionMs:executionStarted?Date.now()-executionStarted:0,totalMs:Date.now()-requestStarted});
        if(quotaReserved)releaseAssistantQuota(auth.participant.id,requestedAt);await db.flush();
        if(!res.destroyed&&!res.writableEnded){
          if(withdrawn)writeNdjson(res,{type:'error',code:'study_withdrawn',message:'本轮学习已结束。'});
          else if(checkStarted)writeNdjson(res,{type:'error',code:'independent_check_in_progress',message:'请先完成当前的独立检查。'});
          res.end();
        }return;
      }
      if(generationError||!generated){
        requestEvidence('failed',{failureCode:generationError?.code||generationError?.name||'ASSISTANT_GENERATION_FAILED',totalMs:Date.now()-requestStarted});
        if(quotaReserved)releaseAssistantQuota(requestUser,requestedAt);await db.flush();
        writeNdjson(res,{type:'error',code:'assistant_generation_failed',message:'这次回答未完成，问题已保留，可以重新发送。'});if(!res.destroyed&&!res.writableEnded)res.end();return;
      }
      requestEvidence(generated.fallback?'fallback':'completed',{responseProvider:generated.provider||'',identityMatch:generated.modelAudit?.identityMatch||'',responseValidationValid:generated.modelAudit?.responseValidation?.valid??null,queueMs:generated.modelAudit?.queueMs??null,executionMs:generated.modelAudit?.executionMs??null,totalMs:Date.now()-requestStarted,requestedModel:generated.modelAudit?.requestedModel||'',reportedModel:generated.modelAudit?.reportedModel||'',failureCode:generated.modelAudit?.failureCode||'',httpStatus:generated.modelAudit?.httpStatus??null,networkFailureCode:generated.modelAudit?.transport?.networkFailureCode||'',connectionRetryCode:generated.modelAudit?.transport?.connectionRetryCode||'',attempts:generated.modelAudit?.transport?.attempts??null});
      const countedMock = generated.provider === 'mock' && process.env.LEARNING_ASSISTANT_COUNT_MOCK_USAGE === 'true';
      if ((generated.fallback && !countedMock || ['grounding-guard','conversation-control'].includes(generated.provider)) && quotaReserved) {
        quota = releaseAssistantQuota(auth.participant.id, requestedAt);
        quotaReserved = false;
      }
      const focusedQuestion=resolved.isQuiz&&quizSubmitted&&resolved.unit.quizQuestions?.find(q=>q.id===generated.guidance?.focusQuestionId);
      if(focusedQuestion)resolved.contextRef={...resolved.contextRef,kind:'quiz',scope:'quiz',questionId:focusedQuestion.id};
      const answer = learningAssistant.enforceQuizSafety(generated.text, {
        isQuiz: resolved.isQuiz,
        quizSubmitted,
        resolved
      });
      const assistantMessageId = crypto.randomUUID();
      const answeredAt = nowIso();
      let quizReviewFollowUp = null;
      if (proactiveIntervention?.action === "review_mistake") {
        const incorrectItems = Array.isArray(resolved?.quizAttempt?.incorrectItems)
          ? resolved.quizAttempt.incorrectItems
          : [];
        const matchedIndex = proactiveIntervention.questionId
          ? incorrectItems.findIndex((item) => item.questionId === proactiveIntervention.questionId)
          : -1;
        const reviewIndex = matchedIndex >= 0
          ? matchedIndex
          : Math.max(
              0,
              Math.min(
                Math.max(0, incorrectItems.length - 1),
                Math.trunc(Number(proactiveIntervention.reviewIndex || 0))
              )
            );
        quizReviewFollowUp = {
          status: "awaiting_choice",
          done: false,
          reviewIndex,
          reviewTotal: incorrectItems.length,
          questionId: incorrectItems[reviewIndex]?.questionId || proactiveIntervention.questionId || "",
          completionMessage: "",
          actions: ["continue", "next", "stop"],
          sourceMessageId: assistantMessageId
        };
      }
      const assistantGuidance = quizReviewFollowUp
        ? {
            ...generated.guidance,
            quizReviewProgress: normalizeAssistantQuizReviewProgress(quizReviewFollowUp)
          }
        : generated.guidance;
      const messageBase = {
        user_id: auth.participant.id,
        thread_key: resolved.threadKey,
        conversation_id: conversation.id,
        chapter_id: resolved.unit.chapterId,
        unit_id: resolved.unit.id,
        knowledge_point_id: resolved.unit.knowledgePointId || "",
        context: {
          ...resolved.contextRef,
          requestId:userMessageId,
          proactiveInterventionId: proactiveIntervention?.id || proactiveInterventionId || '',
          inputOrigin,inputActionLabel,
          assistantGuidance,
          assistantIntent,
          proactivePrompt,
          proactivePromptVisible: proactiveIntervention?.promptVisible !== false
        },
        quiz_submitted: quizSubmitted
      };
      db.saveLearningAssistantTurn({
        conversation: conversationState.record,
        createConversation: conversationState.createConversation,
        userMessage: {
          ...messageBase,
          id: userMessageId,
          role: "user",
          content: question,
          provider: "",
          created_at: askedAt
        },
        assistantMessage: {
          ...messageBase,
          context: { ...messageBase.context, modelAudit: generated.modelAudit || null,
            fallback: generated.fallback === true },
          id: assistantMessageId,
          role: "assistant",
          content: answer,
          provider: generated.provider,
          created_at: answeredAt
        },
        title: conversation.messageCount === 0 ? question : "",
        updatedAt: answeredAt
      });
      if (!proactiveInterventionId && quizSubmitted && resolved.unit.phase === 'formative') {
        finishSupersededQuizOffer(auth.participant.id,resolved.unit,answeredAt);
      }
      if (
        proactiveIntervention
        && proactivePolicy.lifecycle.isLifecycleAction(
          proactiveIntervention.action
        )
      ) {
        const storedIntervention = db.getProactiveIntervention(
          proactiveInterventionId
        );
        const lifecycleDecision = proactiveIntervention.decisionId
          ? db.getProactiveDecisionForUser(
              auth.participant.id,
              proactiveIntervention.decisionId
            )
          : null;
        if (
          storedIntervention?.status === "accepted"
          && lifecycleDecision
        ) {
          const scopeKey = lifecycleDecision.scope_key
            || resolved.unit.knowledgePointId
            || lifecycleDecision.unit_id;
          const existingPolicyState = db.getProactivePolicyState(
            auth.participant.id,
            lifecycleDecision.experiment_id,
            scopeKey
          ) || {};
          const previousLifecycle = proactivePolicy.lifecycle.normalize(parseStoredJson(
              existingPolicyState.lifecycle_json || "{}",
              {}
            ));
          if (previousLifecycle.phase === "accepted_pending_response") {
            db.updateProactiveInterventionFollowup({
              userId: auth.participant.id,
              interventionId: proactiveInterventionId,
              followupOutcome: {
                studentResponse: {
                  submitted: true,
                  submittedAt: answeredAt,
                  responseLength: question.length,
                  assistantMessageId,
                  provider: generated.provider
                }
              },
              updatedAt: answeredAt
            });
            db.insertEvent({
              id: `${proactiveInterventionId}:student-response:${assistantMessageId}`,
              user_id: auth.participant.id,
              type: "interaction",
              payload: {
                schemaVersion: 1,
                eventType: "proactive_student_response_submitted",
                source: "proactive_policy",
                chapterId: lifecycleDecision.chapter_id,
                unitId: lifecycleDecision.unit_id,
                research: {
                  experimentId: lifecycleDecision.experiment_id,
                  condition: lifecycleDecision.condition
                },
                data: {
                  decisionId: lifecycleDecision.id,
                  interventionId: proactiveInterventionId,
                  action: lifecycleDecision.action,
                  supportLevel: lifecycleDecision.support_level,
                  responseLength: question.length
                },
                timing: {
                  clientAt: answeredAt,
                  durationMs: 0
                }
              },
              created_at: answeredAt
            });
            db.saveNow();
          }
        }
      }
      if (proactiveReviewSourceMessage) {
        const sourceProgress = assistantQuizReviewProgress(proactiveReviewSourceMessage);
        updateAssistantQuizReviewProgress(proactiveReviewSourceMessage, {
          ...sourceProgress,
          status: "answered",
          done: false,
          action: ""
        });
      }

      for (const delta of learningAssistant.responseChunks(answer)) {
        writeNdjson(res, { type: "delta", delta });
      }
      writeNdjson(res, {
        type: "done",
        message: {
          id: assistantMessageId,
          role: "assistant",
          content: answer,
          contextRef: {...resolved.contextRef,inputOrigin,inputActionLabel,requestId:userMessageId,proactiveInterventionId:proactiveIntervention?.id||proactiveInterventionId||''},
          guidance: assistantGuidance,
          assistantIntent,
          proactivePrompt: "",
          provider: generated.provider,
          quizSubmitted,
          modelAudit: learnerModelAudit(generated.modelAudit) || null,
          createdAt: answeredAt
        },
        policy: generated.policy,
        guidance: assistantGuidance,
        quizReviewFollowUp,
        fallback: generated.fallback,
        conversation: {
          ...conversation,
          title: conversation.messageCount === 0 ? question.slice(0, 42) : conversation.title,
          messageCount: conversation.messageCount + 2,
          turnCount: conversationTurns + 1,
          updatedAt: answeredAt
        },
        quota
      });
      res.end();
      return;
    }

    // ---- Learning Quiz Results (server-scored authoritative source) ----
    if (req.method === "POST" && url.pathname === "/api/learning/quiz/submit") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      if(rejectUnpreparedLearner(res,auth.participant.id,body))return;
      const unitId = String(body.unitId || "").trim();
      const chapterId = String(body.chapterId || "").trim();
      const phase = String(body.phase || "").trim();
      const studyRun=threeArmStudy.get(auth.participant.id);
      if (studyRun && !rehearsal.is(studyRun)) {
        const protocol = studyRun.runtimeManifest?.learningRoutePolicy;
        const currentRoute = ['common-core-tasks-r41','common-original-scenes-r43','common-original-scenes-r44'].includes(protocol);
        const point = unitId.replace(/-formative$/, '');
        const pointIndex = studyStages.order.indexOf(point);
        const results = db.getQuizResultsByUser(auth.participant.id);
        if (rejectPendingFirstLesson(res, studyRun, unitId, results)) return;
        const quizCount = mathInstruments.formativeCount(mathVersionFor(auth.participant.id));
        if (phase === 'post' || (currentRoute && phase === 'formative' && pointIndex >= 0)) {
          const earlier = phase === 'post' ? studyStages.order : studyStages.order.slice(0, pointIndex);
          const firstMissing = earlier.findIndex(id => !studyStages.completed({ points: [id] }, results, quizCount));
          if (firstMissing >= 0) {
            sendJson(res,409,{ok:false,code:'study_sequence_required',message:`请先提交第 ${firstMissing + 1} 课的本节检测，再继续学习。`});return;
          }
        }
        if(phase!=='pre'&&studyRun.pendingConfiguration){sendJson(res,409,{ok:false,code:'study_configuration_required',message:'请先保存本次回顾后的帮助设置，再继续独立检测。'});return;}
        if(studyStages.reviews.some(s=>studyStages.crosses(s,unitId)&&!(studyRun.reviewedStages||[]).includes(s.id))){sendJson(res,409,{ok:false,code:'study_review_required',message:'请先完成上一段学习回顾，再继续下一段。'});return;}
        if(optionOrder.enabled(studyRun)&&phase==='post'&&!threeArmStudy.readRecord(auth.participant.id,'phase_effort','S2')){
          sendJson(res,409,{ok:false,code:'study_phase_effort_required',message:'请先填写第二阶段的学习感受，再提交后测。'});return;
        }
        if(currentRoute&&phase==='formative'){
          const core=require('./app/shared/core-learning-task');
          const events=db.coreLearningTaskSubmissionRows(auth.participant.id,point);
          const original=core.summarizeOriginal(point,events);
          const passed=original?original.completed:events.some(event=>core.verifyAttempt(point,event.data)?.correct===true);
          if(core.definitions[point]&&!passed){
            sendJson(res,409,{ok:false,code:'core_learning_task_required',message:'请先完成本节课件中的核心互动，再提交本节检测。'});return;
          }
        }
        if (!currentRoute && phase==='formative' && studyStages.followsTableCore(unitId)) {
          const core=studyStages.tableCoreQuestion(mathInstruments.formative(3,mathVersionFor(auth.participant.id)));
          if (core && !results.some(row=>row.unit_id===studyStages.tableCheckUnit&&row.question_id===core.id)) {
            sendJson(res,409,{ok:false,code:'study_table_core_required',message:'请先提交第 4 课的本节检测，再继续学习。'});return;
          }
        }
      }
      const answers = Array.isArray(body.answers) ? body.answers.slice(0, 50) : [];
      if (!unitId || !chapterId || !phase || !answers.length) {
        sendJson(res, 400, { ok: false, message: "测验提交信息不完整。" });
        return;
      }
      const assignedIndex = chapterId === "V14-C1" ? mathIndexesForUser(auth.participant.id).assessmentIndex : assessmentIndex;
      let expectedEntries = courseAssessment.assessmentEntriesForUnit(assignedIndex, {
        chapterId,
        unitId,
        phase
      });
      expectedEntries=expectedEntries.filter(entry=>assignedAssessmentEntry(entry,auth.participant.id));
      if(chapterId==='V14-C1'&&['pre','post'].includes(phase)){
        const order=studyRun?.assessmentOrder||'XY',form=order[phase==='pre'?0:1];
        expectedEntries=expectedEntries.filter(e=>!/^fl-r\d+-/.test(e.question.id)||e.question.form===form);
      }
      if (expectedEntries.some((entry) => entry.assessmentStatus === "archived")) {
        sendJson(res, 409, {
          ok: false,
          code: "quiz_archived",
          message: "这份旧版模块测验已归档，不再接收作答。请返回当前章节测验；历史记录仍保留。"
        });
        return;
      }
      const existingResults = db.getQuizResultsByUserUnit(auth.participant.id, unitId);
      const coreEntry = expectedEntries.find((entry) => entry.question?.adaptiveRole === "core");
      const diagnosticEntry = expectedEntries.find((entry) => entry.question?.adaptiveRole === "diagnostic");
      const adaptiveFormative = phase === "formative" && Boolean(coreEntry && diagnosticEntry);
      if (adaptiveFormative) {
        const coreResult = existingResults.find((row) => row.question_id === coreEntry.question.id);
        const diagnosticResult = existingResults.find((row) => row.question_id === diagnosticEntry.question.id);
        if (!coreResult) {
          expectedEntries = [coreEntry];
        } else if (Number(coreResult.is_correct) === 0 && !diagnosticResult) {
          expectedEntries = [diagnosticEntry];
        } else {
          sendJson(res, 409, { ok: false, code: "quiz_already_submitted", message: "这份知识点检测已经完成，不能重复覆盖成绩。" });
          return;
        }
      }
      const submittedQuestionIds = new Set(
        answers.map((answer) => String(answer?.questionId || "").trim()).filter(Boolean)
      );
      if (
        !expectedEntries.length
        || submittedQuestionIds.size !== answers.length
        || submittedQuestionIds.size !== expectedEntries.length
        || expectedEntries.some((entry) => !submittedQuestionIds.has(entry.question.id))
      ) {
        const legacyIds = new Set(expectedEntries.map((entry) => entry.question.legacyQuestionId).filter(Boolean));
        const staleVersion = answers.some((answer) => legacyIds.has(String(answer?.questionId || "")));
        sendJson(res, staleVersion ? 409 : 400, {
          ok: false,
          code: staleVersion ? "quiz_version_changed" : "quiz_question_set_mismatch",
          message: staleVersion
            ? "这份测验的题目版本已更新，请刷新页面后重新核对；已保存的成绩不会被覆盖。"
            : "提交题目与当前测验不完整或不匹配。"
        });
        return;
      }
      if (!adaptiveFormative && existingResults.length) {
        sendJson(res, 409, { ok: false, code: "quiz_already_submitted", message: "这份测验已经提交，不能重复覆盖成绩。" });
        return;
      }

      const seen = new Set();
      const timestamp = nowIso();
      const learningGeneration = db.currentLearningGeneration(auth.participant.id, timestamp);
      const prepared = [];
      for (const submitted of answers) {
        const questionId = String(submitted?.questionId || "").trim();
        if (!questionId || seen.has(questionId)) {
          sendJson(res, 400, { ok: false, message: "测验题目无效或重复。" });
          return;
        }
        seen.add(questionId);
        const entry = courseAssessment.assessmentEntry(assignedIndex, {
          questionId,
          chapterId,
          unitId,
          phase
        });
        if (!entry) {
          sendJson(res, 400, { ok: false, message: "测验题目与当前章节不匹配。" });
          return;
        }
        const question = entry.question;
        let response = submitted.response;
        if (question.type === "multiple") {
          response = Array.isArray(response)
            ? Array.from(new Set(response.map((value) => String(value).trim()).filter(Boolean))).slice(0, 30)
            : [];
        } else {
          response = String(response ?? "").trim().slice(0, 12000);
        }
        if (question.type === "multiple" ? !response.length : !response) {
          sendJson(res, 400, { ok: false, message: "请完成全部题目后再提交。" });
          return;
        }

        const maxScore = Math.max(0, Number(question.points || 0));
        const unknown = response === "__unknown__" || (Array.isArray(response) && response.includes("__unknown__"));
        if (unknown && Array.isArray(response) && response.length !== 1) {
          sendJson(res, 400, { ok: false, message: "“我不会”不能与其他选项同时选择。" });
          return;
        }
        const unanswered=question.allowBlankOnSubmit===true&&response==="__unanswered__";
        if (!unanswered && !unknown && response!=="__skip__" && question.type !== "short_answer"
          && (Array.isArray(response) ? response : [response]).some(value => !(question.options || []).some(option => option.value === value))) {
          sendJson(res, 400, { ok: false, message: "选择了无效选项。" });
          return;
        }
        const skipped=response==='__skip__';
        const scored = skipped ? {isCorrect:null,score:null,maxScore,status:'skipped'} : (unknown||unanswered)
          ? { isCorrect: false, score: 0, maxScore, status: "incorrect" }
          : question.type === "short_answer"
          ? { isCorrect: null, score: 0, maxScore, status: "pending_review" }
          : courseAssessment.scoreObjectiveQuestion(question, response);
        prepared.push({
          id: `${auth.participant.id}-g${learningGeneration}-${unitId}-${question.id}`,
          unitId,
          chapterId,
          questionId: question.id,
          instrumentVersion: question.instrumentVersion || "",
          questionType: question.type,
          points: maxScore,
          phase,
          timestamp,
          response,
          ...scored,
          ...courseAssessment.publicReviewFields(question),
          entry
        });
      }

      db.transaction(() => prepared.forEach((result) => {
        db.insertQuizResult({
          id: result.id,
          user_id: auth.participant.id,
          chapter_id: result.chapterId,
          chapter_label: result.entry.chapterLabel || "",
          unit_id: result.unitId,
          unit_label: result.entry.unitLabel || "",
          question_id: result.questionId,
          question_type: result.questionType,
          phase: result.phase,
          points: result.points,
          response: result.response,
          is_correct: result.isCorrect === true ? 1 : result.isCorrect === false ? 0 : -1,
          status: result.status,
          score: result.score,
          max_score: result.maxScore,
          learning_generation: learningGeneration,
          created_at: result.timestamp,
          research_context: {
            schemaVersion: 1,
            experimentId: result.chapterId === proactiveStudyConfig.chapterId
              ? proactiveStudyConfig.experimentId : "",
            protocolFingerprint: result.chapterId === proactiveStudyConfig.chapterId
              ? proactiveProtocolFingerprint : "",
            instrumentVersion: result.instrumentVersion,
            assessmentOrder: studyRun?.assessmentOrder || "XY",
            form: result.entry.question.form || null,
            presentedOptionOrder: optionOrder.enabled(studyRun) && result.questionType !== 'short_answer'
              ? [...optionOrder.orderedOptions(studyRun,result.questionId,result.entry.question.options)
                  .filter(option=>!['__unknown__','__skip__'].includes(option.value)).map(option=>option.value),'__unknown__']
              : undefined,
            responseKind: result.response === "__skip__" ? "skipped" : result.response === "__unknown__" ? "dont_know" : "answer",
            scoringPolicy: result.questionType === "short_answer" ? "blind_teacher_rubric_required" : "server_objective",
            questionDigest: crypto.createHash("sha256")
              .update(JSON.stringify(result.entry.question)).digest("hex"),
            capturedAt: result.timestamp
          }
        });
      }));
      if(phase==='formative'&&studyRun)threeArmStudy.phaseCompleted(auth.participant.id,unitId);
      if(phase==='pre'&&chapterId===proactiveStudyConfig.chapterId){
        threeArmStudy.assignAfterPretest(auth.participant.id,prepared.filter(result=>result.questionType!=='short_answer'&&result.isCorrect===true).length);
        pilotStudy.recordPretest(auth.participant.id,learningGeneration,prepared.map(result=>result.id));
      }
      db.saveNow();

      sendJson(res, 200, {
        ok: true,
        requiresDiagnostic: Boolean(
          adaptiveFormative
          && expectedEntries.length === 1
          && expectedEntries[0] === coreEntry
          && prepared[0]?.isCorrect === false
        ),
        results: prepared.map(({ entry, ...result }) => assessmentReceipt(result))
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/learning/quiz-results") {
      const auth = authenticate(req);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      const unitId = String(url.searchParams.get("unitId") || "").trim();
      const savedResults = unitId ? db.getQuizResultsByUserUnit(auth.participant.id, unitId) : db.getQuizResultsByUser(auth.participant.id, 500);
      const results = savedResults.map((row) => {
        const entry = courseAssessment.assessmentEntry(assessmentIndex, row);
        const archived = !entry && row.chapter_id === "V14-C1" && ["pre", "post"].includes(row.phase)
          ? require("./lib/assessments/functions-limits-r1").questions(row.phase)
            .find(question => question.id === row.question_id) : null;
        const question = entry?.question || archived;
        return assessmentReceipt(question ? { ...row, ...courseAssessment.publicReviewFields(question) } : row);
      });
      sendJson(res, 200, { ok: true, data: results });
      return;
    }

    // ---- Admin: Export raw data (backward compat) ----
    if (req.method === "GET" && url.pathname === "/api/admin/export") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const d = db.getDbSync();
      const users = [];
      const us = d.prepare("SELECT * FROM users");
      while (us.step()) users.push(us.getAsObject());
      us.free();

      const participants = {};
      for (const u of users) {
        const snap = db.getLatestSnapshot(u.id);
        participants[u.id] = {
          participantId: u.id, loginMode: u.password_hash ? "password" : "nickname", nickname: u.nickname || "", email: u.email || "", displayName: publicDisplayName(u),
          createdAt: u.created_at, updatedAt: u.last_seen_at, lastSeenAt: u.last_seen_at,
          stats: snap ? summaryFromData(snap.data) : {}
        };
      }
      const qrs = [];
      const qs = d.prepare("SELECT * FROM quiz_results");
      while (qs.step()) qrs.push(qs.getAsObject());
      qs.free();
      sendJson(res, 200, { ok: true, data: { version: 2, participants, quizResults: qrs } });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/admin/research/selected-participants") {
      if (!checkAdmin(req)) {
        sendJson(res, 403, { ok: false, message: "需要管理员密码。" });
        return;
      }
      const body = await readJsonBody(req);
      try {
        const { buildSelectedParticipantPackage } = require("./lib/selected-participant-export");
        const data = buildSelectedParticipantPackage(db.getDbSync(), body?.userIds);
        res.setHeader("Cache-Control", "no-store");
        sendJson(res, 200, { ok: true, data });
      } catch (error) {
        if (![400, 413].includes(error.status)) throw error;
        sendJson(res, error.status, { ok: false, message: error.message });
      }
      return;
    }

    if(req.method==="GET" && url.pathname==="/api/admin/research/common-tasks"){
      if(!checkAdmin(req)){sendJson(res,403,{ok:false,message:"需要管理员密码。"});return;}
      res.setHeader("Cache-Control","no-store");
      sendJson(res,200,{ok:true,data:mainLearningStudy.exportData(),specification:mainLearningStudy.specification()});return;
    }
    if (req.method === "GET" && url.pathname === "/api/admin/research/study-workbench") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      if (!studyWorkbench.enabled) { sendJson(res, 404, { ok: false, message: "研究流程预演尚未开启。" }); return; }
      res.setHeader("Cache-Control", "no-store");
      sendJson(res, 200, { ok: true, data: studyWorkbench.exportData() });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/research/analysis-package") {
      if (!checkAdmin(req)) {
        sendJson(res, 403, { ok: false, message: "需要管理员密码。" });
        return;
      }
      const experimentId = boundedLearningText(
        url.searchParams.get("experimentId") || proactiveStudyConfig.experimentId, 120
      );
      const protocol = proactiveProtocolPayload(experimentId);
      if (!protocol) {
        sendJson(res, 404, { ok: false, message: "未找到该实验的冻结协议，不能借用当前协议导出。" });
        return;
      }
      try {
        const source = db.researchAnalysisSource({ experimentId, chapterId: protocol.chapterId });
        sendJson(res, 200, { ok: true, data: researchAnalysis.buildPackage({
          source, protocol, assessmentIndex, generatedAt: nowIso()
        }) });
      } catch (error) {
        if (error.code !== "ANALYSIS_EXPORT_TOO_LARGE") throw error;
        sendJson(res, 413, { ok: false, message: "数据超过单次分析包上限，未导出截断数据；请使用离线数据库导出。" });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/admin/shutdown") {
      if (!checkAdmin(req)) {
        sendJson(res, 403, { ok: false, message: "需要管理员密码。" });
        return;
      }
      sendJson(res, 202, { ok: true, message: "服务正在保存数据库并安全停止。" });
      setTimeout(() => shutdown("ADMIN_SHUTDOWN"), 50);
      return;
    }

    if (
      req.method === "GET"
      && url.pathname === "/api/admin/research/proactive-decisions"
    ) {
      if (!checkAdmin(req)) {
        sendJson(res, 403, { ok: false, message: "需要管理员密码。" });
        return;
      }
      const experimentId = boundedLearningText(
        url.searchParams.get("experimentId") || proactiveStudyConfig.experimentId,
        120
      );
      const expiredInterventions = db.expireProactiveInterventions({
        at: nowIso(),
        experimentId
      });
      if (expiredInterventions > 0) db.saveNow();
      const page = db.proactiveDecisionRows({
        experimentId,
        chapterId: getDateRange(url).chapterId,
        userId: boundedLearningText(url.searchParams.get("userId"), 180),
        condition: boundedLearningText(url.searchParams.get("condition"), 40),
        decision: boundedLearningText(url.searchParams.get("decision"), 40),
        limit: Math.max(1, Math.min(Number(url.searchParams.get("limit") || 500), 1000)),
        offset: Math.max(0, Number(url.searchParams.get("offset") || 0))
      });
      const rows = page.rows.map((row) => ({
        ...row,
        reason_codes: parseStoredJson(row.reason_codes_json || "[]", []),
        evidence_refs: parseStoredJson(row.evidence_refs_json || "[]", []),
        evidence_snapshot: parseStoredJson(row.evidence_snapshot_json || "{}", {}),
        budget_snapshot: parseStoredJson(row.budget_snapshot_json || "{}", {}),
        presentation: parseStoredJson(row.presentation || "{}", {}),
        followup_outcome: parseStoredJson(row.followup_outcome_json || "{}", {}),
        current_lifecycle: parseStoredJson(row.current_lifecycle_json || "{}", {})
      }));
      const outcomePage = db.proactiveOutcomeRows({
        experimentId,
        userId: boundedLearningText(url.searchParams.get("userId"), 180),
        condition: boundedLearningText(url.searchParams.get("condition"), 40),
        stage: boundedLearningText(url.searchParams.get("stage"), 80),
        limit: Math.max(1, Math.min(Number(url.searchParams.get("limit") || 500), 1000)),
        offset: Math.max(0, Number(url.searchParams.get("offset") || 0))
      });
      const outcomeRows = outcomePage.rows.map((row) => ({
        ...row,
        responses: parseStoredJson(row.response_json || "{}", {}),
        item_results: parseStoredJson(row.item_results_json || "[]", [])
      }));
      const outcomeSessionPage = db.proactiveOutcomeSessionRows({
        experimentId,
        userId: boundedLearningText(url.searchParams.get("userId"), 180),
        condition: boundedLearningText(url.searchParams.get("condition"), 40),
        stage: boundedLearningText(url.searchParams.get("stage"), 80),
        status: boundedLearningText(
          url.searchParams.get("outcomeSessionStatus"),
          40
        ),
        limit: Math.max(1, Math.min(Number(url.searchParams.get("limit") || 500), 1000)),
        offset: Math.max(0, Number(url.searchParams.get("offset") || 0))
      });
      const protocol = proactiveProtocolPayload(experimentId);
      const storedPolicy = protocol?.definition?.policy || {};
      const policy = experimentId === proactiveStudyConfig.experimentId
        ? proactivePolicy.adminConfig(proactiveStudyConfig)
        : storedPolicy;
      const runtime = experimentId === proactiveStudyConfig.experimentId
        ? proactiveExperimentRuntime()
        : db.getProactiveExperimentRuntime(experimentId);
      const chapterId = protocol?.chapterId || proactiveStudyConfig.chapterId;
      const retentionDelayHours = Number(
        protocol?.definition?.retentionDelayHours
        ?? (experimentId === proactiveStudyConfig.experimentId
          ? proactiveRetentionDelayHours
          : 0)
      );
      const recordedRetentionCloseHours = protocol?.definition?.retentionCloseHours;
      const retentionCloseHours = recordedRetentionCloseHours === null ? null : Number(
        recordedRetentionCloseHours ?? (experimentId === proactiveStudyConfig.experimentId
          ? proactiveRetentionCloseHours
          : retentionDelayHours)
      );
      const retentionReminderHours = Array.isArray(
        protocol?.definition?.retentionReminderHours
      )
        ? protocol.definition.retentionReminderHours
        : experimentId === proactiveStudyConfig.experimentId
          ? proactiveRetentionReminderHours
          : [];
      const assignmentRoster = db.proactiveAssignmentRoster({
        experimentId,
        condition: boundedLearningText(url.searchParams.get("condition"), 40),
        limit: Math.max(1, Math.min(Number(url.searchParams.get("limit") || 500), 1000)),
        offset: Math.max(0, Number(url.searchParams.get("offset") || 0))
      });
      const experimentAnalysis = db.proactiveExperimentAnalysis({
        outcomeInstrumentVersion: protocol?.definition?.outcomeInstrumentVersion
          || proactiveOutcomes.version,
        experimentId,
        chapterId,
        assessmentQuestionCounts: {
          pre: chapterId === proactiveStudyConfig.chapterId
            ? proactiveAssessmentQuestionCount("pre")
            : 0,
          formative: chapterId === proactiveStudyConfig.chapterId
            ? proactiveAssessmentQuestionCount("formative")
            : 0,
          post: chapterId === proactiveStudyConfig.chapterId
            ? proactiveAssessmentQuestionCount("post")
            : 0
        },
        retentionDelayHours,
        retentionCloseHours,
        retentionReminderHours,
        now: nowIso()
      });
      sendJson(res, 200, {
        ok: true,
        data: {
          ...page,
          rows,
          assignments: db.proactiveAssignmentSummary(experimentId),
          assignmentRoster,
          participation: db.proactiveParticipationSummary(experimentId),
          summary: {
            ...db.proactiveDecisionSummary(experimentId),
            autonomy: db.proactiveAutonomySummary(experimentId)
          },
          policy,
          protocol,
          runtime: runtime ? adminProactiveRuntime(runtime) : null,
          runtimeEvents: db.listProactiveExperimentRuntimeEvents(experimentId),
          integrity: proactiveIntegrityReport(experimentId),
          participantFlow: db.proactiveParticipantFlow({
            experimentId,
            chapterId,
            posttestQuestionCount: chapterId === proactiveStudyConfig.chapterId
              ? proactiveAssessmentQuestionCount("post")
              : 0
          }),
          participantAnalysis: experimentAnalysis.participants,
          coursewareChallenges: experimentAnalysis.challenges,
          analysisSummary: experimentAnalysis.summary,
          dataQuality: experimentAnalysis.quality,
          outcomes: {
            ...outcomePage,
            rows: outcomeRows,
            summary: db.proactiveOutcomeSummary(experimentId),
            sessions: outcomeSessionPage.rows,
            sessionTotal: outcomeSessionPage.total,
            sessionLimit: outcomeSessionPage.limit,
            sessionOffset: outcomeSessionPage.offset,
            sessionSummary: db.proactiveOutcomeSessionSummary(experimentId),
            instrumentVersion: protocol?.definition?.outcomeInstrumentVersion
              || (experimentId === proactiveStudyConfig.experimentId
                ? proactiveOutcomes.version
                : ""),
            retentionDelayHours,
            retentionCloseHours,
            retentionReminderHours
          }
        }
      });
      return;
    }

    if (
      req.method === "POST"
      && url.pathname === "/api/admin/research/proactive-runtime"
    ) {
      if (!checkAdmin(req)) {
        sendJson(res, 403, { ok: false, message: "需要管理员密码。" });
        return;
      }
      const body = await readJsonBody(req);
      const experimentId = boundedLearningText(
        body.experimentId || proactiveStudyConfig.experimentId,
        120
      );
      if (experimentId !== proactiveStudyConfig.experimentId) {
        sendJson(res, 409, {
          ok: false,
          code: "proactive_runtime_historical_experiment",
          message: "只能控制当前服务正在运行的主动实验。"
        });
        return;
      }
      const status = boundedLearningText(body.status, 20).toLowerCase();
      if (!["active", "paused"].includes(status)) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_runtime_status_invalid",
          message: "运行状态只能设为 active 或 paused。"
        });
        return;
      }
      const reason = boundedLearningText(body.reason, 500, true);
      if (status === "paused" && !reason) {
        sendJson(res, 400, {
          ok: false,
          code: "proactive_pause_reason_required",
          message: "暂停实验时必须记录原因。"
        });
        return;
      }
      const updatedBy = boundedLearningText(body.updatedBy || "admin", 120);
      const updatedAt = nowIso();
      const runtime = db.setProactiveExperimentRuntime({
        experimentId,
        status,
        reason,
        updatedBy,
        updatedAt
      });
      const closedInterventions = status === "paused"
        ? db.closeOpenProactiveInterventionsForExperiment({
            experimentId,
            resolvedAt: updatedAt,
            followupOutcome: {
              outcome: "experiment_paused",
              reason,
              updatedBy,
              recordedAt: updatedAt
            }
          })
        : 0;
      db.saveNow();
      sendJson(res, 200, {
        ok: true,
        data: {
          experimentId,
          protocolFingerprint: proactiveProtocolFingerprint,
          runtime: adminProactiveRuntime(runtime),
          closedInterventions,
          runtimeEvents: db.listProactiveExperimentRuntimeEvents(experimentId)
        }
      });
      return;
    }

    // ---- Admin Stats APIs ----
    if (req.method === "GET" && url.pathname === "/api/admin/stats/overview") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      sendJson(res, 200, { ok: true, data: db.statsOverview(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/feedback") {
      if (!checkAdmin(req)) {
        sendJson(res, 403, { ok: false, message: "需要管理员密码。" });
        return;
      }
      const dates = getDateRange(url);
      sendJson(res, 200, {
        ok: true,
        data: db.feedbackDashboard({
          ...dates,
          feedbackType: url.searchParams.get("type") || "",
          targetScope: url.searchParams.get("scope") || "",
          query: url.searchParams.get("q") || "",
          limit: Math.max(1, Math.min(Number(url.searchParams.get("limit") || 1000), 1000)),
          offset: Math.max(0, Number(url.searchParams.get("offset") || 0))
        })
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/chapter-accuracy") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      sendJson(res, 200, { ok: true, data: db.chapterAccuracy(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/question-errors") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      sendJson(res, 200, { ok: true, data: db.questionErrors(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/user-progress") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      sendJson(res, 200, { ok: true, data: db.userProgress(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/daily-activity") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      sendJson(res, 200, { ok: true, data: db.dailyActivity(30, dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/phase-comparison") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      sendJson(res, 200, { ok: true, data: db.phaseComparison(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/user-detail") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const userId = url.searchParams.get("userId") || "";
      if (!userId) { sendJson(res, 400, { ok: false, message: "userId required." }); return; }
      const dates = getDateRange(url);
      const detail = db.userDetail(userId, dates);
      if (!detail) { sendJson(res, 404, { ok: false, message: "User not found." }); return; }
      sendJson(res, 200, { ok: true, data: detail });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/users") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      sendJson(res, 200, { ok: true, data: db.listUsers(getDateRange(url)) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/question-type-accuracy") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      sendJson(res, 200, { ok: true, data: db.questionTypeAccuracy(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/score-distribution") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      sendJson(res, 200, { ok: true, data: db.scoreDistribution(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/hourly-activity") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      sendJson(res, 200, { ok: true, data: db.hourlyActivity(30, dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/short-answer-responses") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      dates.limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") || 500), 1000));
      dates.offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
      sendJson(res, 200, { ok: true, data: db.shortAnswerResponses(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/grading/regrade-candidates") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") || 20), 100));
      const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
      const candidates = db.shortAnswerRegradeCandidates({ limit, offset });
      sendJson(res, 200, {
        ok: true,
        data: {
          ...candidates,
          runtime: gradingRuntimeInfo()
        }
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/grading/regrade-audits") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      sendJson(res, 200, {
        ok: true,
        data: db.gradingRegradeAudits({
          batchId: url.searchParams.get("batchId") || "",
          limit: Math.max(1, Math.min(Number(url.searchParams.get("limit") || 100), 1000))
        })
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/admin/grading/regrade") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const body = await readJsonBody(req);
      if (body.confirm !== "REVIEW_AND_REGRADING") {
        sendJson(res, 400, {
          ok: false,
          code: "grading_regrade_confirmation_required",
          message: "请先预览候选，并显式确认本次重新评分。"
        });
        return;
      }
      const requestedIds = Array.from(new Set(
        (Array.isArray(body.ids) ? body.ids : [])
          .map((id) => String(id || "").trim())
          .filter(Boolean)
      ));
      const batchSize = Math.max(1, Math.min(Number(body.limit || 5), 5));
      if (!requestedIds.length || requestedIds.length > batchSize) {
        sendJson(res, 400, {
          ok: false,
          code: "grading_regrade_batch_invalid",
          message: `每批必须选择 1 到 ${batchSize} 条具体记录。`
        });
        return;
      }
      const busyIds = requestedIds.filter((id) => gradingRegradeInFlightIds.has(id));
      if (busyIds.length) {
        sendJson(res, 409, {
          ok: false,
          code: "grading_regrade_in_progress",
          message: "选中的记录正在另一批重评中，请等待当前评分完成后刷新候选。",
          ids: busyIds
        });
        return;
      }
      const runtime = gradingRuntimeInfo();
      if (!runtime.liveConfigured || !["openai-compatible", "innospark", "openai"].includes(runtime.provider)) {
        sendJson(res, 503, {
          ok: false,
          code: "grading_provider_not_configured",
          message: "服务器尚未配置真实评分模型，已停止重评，原评分未改变。",
          runtime
        });
        return;
      }
      requestedIds.forEach((id) => gradingRegradeInFlightIds.add(id));
      try {
        const batch = await gradingRegrade.runRegradeBatch({
          db,
          courseAssessment,
          assessmentIndex,
          gradeOnly: (questions) => orchestrator.gradeOnly(questions),
          requestedIds,
          runtime,
          nowIso,
          randomUUID: () => crypto.randomUUID()
        });
        db.saveNow();
        sendJson(res, 200, {
          ok: true,
          data: batch
        });
      } finally {
        requestedIds.forEach((id) => gradingRegradeInFlightIds.delete(id));
      }
      return;
    }
    
    // ---- Admin: Interactions tracking ----
    if (req.method === "GET" && url.pathname === "/api/admin/stats/interactions") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") || 100), 1000));
      const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
      const userId = url.searchParams.get("userId") || "";
      const detailMode = url.searchParams.get("detail") === "all" ? "all" : "meaningful";
      const data = db.getEventsByType("interaction", {
        limit,
        offset,
        userId,
        detailMode,
        dates
      });
      sendJson(res, 200, { ok: true, data });
      return;
    }

    // ---- Learning KG plan + agentic narration ----
    if (req.method === "GET" && url.pathname === "/api/learning/kg") {
      sendJson(res, 200, { ok: true, kg: kg.getKg() });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/learning/grade") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      if(rejectUnpreparedLearner(res,auth.participant.id,body.unitId===proactiveStudyConfig.chapterId+'-pre'?{unitId:body.unitId,chapterId:proactiveStudyConfig.chapterId,phase:'pre',existingPretestGrade:true}:body))return;
      const requestedUnitId = String(body.unitId || "").trim();
      const fallbackToZero = body.fallbackToZero === true;
      const requestedIds = new Set(
        (Array.isArray(body.questions) ? body.questions : [])
          .map((question) => String(question?.questionId || "").trim())
          .filter(Boolean)
      );
      const storedRows = db.getQuizResultsByUser(auth.participant.id, 500);
      const latest = new Map();
      storedRows.forEach((row) => {
        const key = `${row.unit_id || ""}:${row.question_id || ""}`;
        if (
          !latest.has(key)
          && (!requestedUnitId || row.unit_id === requestedUnitId)
          && (!requestedIds.size || requestedIds.has(row.question_id))
        ) {
          latest.set(key, row);
        }
      });
      const questions = courseAssessment.authoritativeGradingQuestions(
        assessmentIndex,
        Array.from(latest.values())
      ).slice(0, 50);
      if (!requestedIds.size || !questions.length) {
        sendJson(res, 400, {
          ok: false,
          code: "grading_target_not_found",
          message: "没有找到可重新批改的简答题。"
        });
        return;
      }
      if (fallbackToZero) {
        const fallbackQuestions = questions.filter((question) => {
          const row = latest.get(`${question.unitId || ""}:${question.questionId || ""}`) || {};
          return row.status === "pending_review" || row.is_correct === -1;
        });
        if (!requestedIds.size || !fallbackQuestions.length) {
          sendJson(res, 400, { ok: false, message: "没有可处理的简答题。" });
          return;
        }
        const results = fallbackQuestions.map((question) => {
          const feedback = "你选择继续学习。这题暂时无法评分，已保留作答供后续复核；缺失的评分不会按零分计入成绩或学习建议。";
          return {
            questionId: question.questionId,
            unitId: question.unitId,
            chapterId: question.chapterId,
            score: null,
            isCorrect: null,
            status: "grading_unavailable",
            confidence: 0,
            errorType: "manual_fallback",
            weakConcepts: [],
            feedback,
            reasoning: "学生选择在评分尚未完成时继续学习。",
            needsReview: true,
            provider: "manual-fallback"
          };
        });
        persistGradingResults(auth.participant, results);
        sendJson(res, 200, { ok: true, results, provider: "manual-fallback" });
        return;
      }
      try {
        const results = await orchestrator.gradeOnly(questions);
        persistGradingResults(auth.participant, results);
        sendJson(res, 200, { ok: true, results });
      } catch (err) {
        sendJson(res, 500, { ok: false, message: err.message });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/learning/kg/plan") {
      const body = await readJsonBody(req);
      const auth = authenticate(req, body);
      if (!auth) { sendJson(res, 401, { ok: false, message: "请先登录。" }); return; }
      if (rejectAgentAssistanceDuringOutcome(res, auth.participant.id)) return;
      const chapterId = String(body.chapterId || "").trim();
      const currentUnitId = String(body.currentUnitId || "").trim();
      if (!chapterId) { sendJson(res, 400, { ok: false, message: "chapterId required." }); return; }
      const sourceResults = researchFeedback.learningRows(db.getQuizResultsByUser(auth.participant.id, 500));
      const filtered = sourceResults.filter((row) => {
        const unitId = row.unit_id || row.unitId || "";
        const cid = row.chapter_id || row.chapterId || unitId.split("-scene-")[0];
        return cid === chapterId;
      });
      try {
        // Fetch recent interaction events from DB (client queue is flushed and cleared)
        const recentEvents = db.interactionRows({ userId: auth.participant.id }, 200)
          .map(row => { try { return typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload; } catch { return {}; } })
          .slice(-80);
        const result = await orchestrator.orchestrate({
          chapterId, currentUnitId, quizResults: filtered,
          quizQuestions: courseAssessment.authoritativeGradingQuestions(
            assessmentIndex,
            filtered,
            { retryableOnly: true }
          ),
          interactionEvidence: body.interactionEvidence && typeof body.interactionEvidence === "object" ? body.interactionEvidence : null,
          interactionEvents: recentEvents,
          completedUnitIds: Array.isArray(body.completedUnitIds) ? body.completedUnitIds.slice(0, 500) : [],
          studentName: auth.participant.nickname || "同学"
        });
        persistGradingResults(auth.participant, result.gradingResults);
        const decisionId = crypto.randomUUID();
        const decisionCreatedAt = nowIso();
        db.insertAgentDecision({
          id: decisionId, user_id: auth.participant.id, agent_type: "orchestrator",
          decision_type: "plan", input_summary: { chapterId, currentUnitId },
          output_summary: { action: coach.recommendedAction(result.plan), qa: result.qa, planner: result.planner, interactionEvidence: result.interactionEvidence },
          confidence: result.assessment?.confidenceLevel || 0, llm_provider: result.provider,
          latency_ms: result.latencyMs || 0, created_at: decisionCreatedAt
        });
        db.insertInteractionEvidenceBatch(auth.participant.id, decisionId, chapterId, result.interactionEvidence, decisionCreatedAt);
        sendJson(res, 200, { ok: true, decisionId, decisionCreatedAt, plan: result.plan, narration: result.narration, provider: result.provider, gradingResults: result.gradingResults, assessment: result.assessment, analytics: result.analytics, planner: result.planner, interactionEvidence: result.interactionEvidence });
      } catch (err) {
        const summary = kg.summariseQuizResults(filtered);
        const planResult = coach.plan({ chapterId, currentUnitId, quizSummary: summary });
        let narration = "", provider = "fallback";
        try { const out = await coach.explain(planResult, { studentName: auth.participant.nickname || "同学" }); narration = out.narration; provider = out.provider; } catch { narration = "（知点暂时离线，下面是基于规则的建议。）"; }
        const fallbackEvidence = body.interactionEvidence && typeof body.interactionEvidence === "object" ? body.interactionEvidence : null;
        let decisionId = "";
        let decisionCreatedAt = "";
        if (fallbackEvidence) {
          decisionId = crypto.randomUUID();
          decisionCreatedAt = nowIso();
          db.insertAgentDecision({
            id: decisionId, user_id: auth.participant.id, agent_type: "orchestrator",
            decision_type: "plan_fallback", input_summary: { chapterId, currentUnitId },
            output_summary: { action: coach.recommendedAction(planResult), error: err.message, interactionEvidence: fallbackEvidence },
            confidence: 0, llm_provider: provider, latency_ms: 0, created_at: decisionCreatedAt
          });
          db.insertInteractionEvidenceBatch(auth.participant.id, decisionId, chapterId, fallbackEvidence, decisionCreatedAt);
        }
        sendJson(res, 200, { ok: true, decisionId, decisionCreatedAt, plan: planResult, narration, provider });
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/interaction-dashboard") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      dates.userId = url.searchParams.get("userId") || "";
      sendJson(res, 200, { ok: true, data: db.interactionDashboard(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/agentic-decision-trace") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      dates.userId = url.searchParams.get("userId") || "";
      dates.limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") || 500), 1000));
      dates.offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
      sendJson(res, 200, { ok: true, data: db.agenticDecisionTrace(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/interaction-evidence-snapshots") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      dates.userId = url.searchParams.get("userId") || "";
      sendJson(res, 200, { ok: true, data: db.interactionEvidenceSnapshots(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/interaction-summary") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      dates.userId = url.searchParams.get("userId") || "";
      sendJson(res, 200, { ok: true, data: db.interactionSummary(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/unit-engagement") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      dates.userId = url.searchParams.get("userId") || "";
      sendJson(res, 200, { ok: true, data: db.unitEngagement(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/skip-repeat") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      dates.userId = url.searchParams.get("userId") || "";
      sendJson(res, 200, { ok: true, data: db.skipRepeatStats(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/parameter-changes") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      dates.userId = url.searchParams.get("userId") || "";
      sendJson(res, 200, { ok: true, data: db.parameterChangeStats(dates) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/admin/stats/path-analysis") {
      if (!checkAdmin(req)) { sendJson(res, 403, { ok: false, message: "需要管理员密码。" }); return; }
      const dates = getDateRange(url);
      dates.userId = url.searchParams.get("userId") || "";
      sendJson(res, 200, { ok: true, data: db.pathAnalysis(dates) });
      return;
    }

    sendJson(res, 404, { ok: false, message: "接口不存在。" });
  } catch (error) {
    const explicitStatus = Number(error.status || 0);
    const status = explicitStatus >= 400 && explicitStatus <= 599 ? explicitStatus
      : error.message === "Request body is too large" ? 413
        : error.message === "Invalid JSON body" ? 400
          : 500;
    if (status >= 500) {
      errorMonitoring.captureException(error);
      console.error("API error:", error);
    }
    const message = status === 500 ? "服务器内部错误。"
      : error.message === "Request body is too large" ? "请求内容过大。"
        : error.message === "Invalid JSON body" ? "请求格式不正确。"
          : error.message;
    sendJson(res, status, {
      ok: false,
      ...(error.code ? { code: error.code } : {}),
      message
    });
  }
}

// 网关复用空闲连接两分钟；后端提前关闭会使思考后的提交偶发 502。
const batchedAdmissionPaths = new Set([
  '/api/auth/register', '/api/auth/login', '/api/study/state',
  '/api/study/confirm-defaults', '/api/study/calibrate', '/api/study/survey', '/api/study/action', '/api/study/orientation', '/api/study/configuration-time',
  '/api/learning/learner-preferences', '/api/learning/quiz/submit',
  '/api/learning/snapshot', '/api/learning/events', '/api/learning/assistant/intervention'
]);
const server = http.createServer({ keepAliveTimeout: 130000 }, (req, res) => {
  // Security headers (defense-in-depth)
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");

  // Strip sub-path prefix when behind reverse proxy at e.g. /calculus_quest/
  let rawUrl = req.url || "/";
  const hasBasePath = basePath && (
    rawUrl === basePath
    || rawUrl.startsWith(basePath + "/")
    || rawUrl.startsWith(basePath + "?")
  );
  if (hasBasePath) {
    const rest = rawUrl.slice(basePath.length);
    // 不带尾斜杠访问 BASE_PATH 时补斜杠重定向，否则页面里的相对路径资源会丢失前缀
    if (rest === "" || rest.startsWith("?")) {
      res.writeHead(301, { Location: basePath + "/" + rest });
      res.end();
      return;
    }
    rawUrl = rest || "/";
  }
  const url = new URL(rawUrl, `http://${req.headers.host || "localhost"}`);
  if (teamInvitations.join(req,res,url.pathname,{db,send,readJsonBody})) return;
  const teamResume=teamInvitations.resumeLogin(req,url.pathname);
  const internalIssue=url.pathname===teamInvitations.bridgePath&&teamInvitations.bridgeAuthorized(req);
  if (!internalIssue && !teamResume && teamTest.access.guard(req,res,url.pathname,send,teamInvitations.learnerRequest)) return;
  if(teamResume)url.pathname='/api/auth/login';
  if (teamTest.access.origin && teamTest.channel==='sequence' && url.pathname===teamTest.access.root+'/'){
    send(res,200,teamTest.page(basePath),'text/html; charset=utf-8');return;
  }
  res.once("finish", () => {
    if (res.statusCode >= 500 && !url.pathname.includes("/monitoring")) {
      errorMonitoring.capture({ code: "api_5xx", route: url.pathname, status: res.statusCode });
    }
  });

  if (url.pathname.startsWith("/api/")) {
    const handle = () => handleApi(req, res, url,{teamResume});
    const response = batchedAdmissionPaths.has(url.pathname) ? db.deferResponseSaves(handle) : db.withRequestReads(handle);
    response.catch((error) => {
      errorMonitoring.captureException(error);
      console.error("Unhandled API failure:", error);
      if (!res.headersSent) {
        try {
          sendJson(res, 500, { ok: false, message: "服务器内部错误。" });
          return;
        } catch {}
      }
      try { res.destroy(); } catch {}
    });
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, "Method not allowed", "text/plain; charset=utf-8", { Allow: "GET, HEAD" });
    return;
  }

  if(url.pathname==='/team-test'||url.pathname==='/team-test/'){
    if(teamTest.channel!=='sequence'||!canUseTestChannel(req)){send(res,404,'Not found');return;}
    send(res,200,teamTest.page(basePath),'text/html; charset=utf-8',{'Cache-Control':'no-store','Referrer-Policy':'strict-origin'});return;
  }
  if (url.pathname === publicLearningRouteStaticPath) {
    if (!publicLearningRouteJson) {
      send(res, 404, "Not found");
      return;
    }
    sendPublicLearningRoute(req, res);
    return;
  }

  if (url.pathname === "/studies" || url.pathname === "/studies/") {
    res.writeHead(302, { Location: `${basePath}/studies/index/` }); res.end(); return;
  }
  if (url.pathname === '/admin/' || url.pathname === '/flow-test/') {
    res.writeHead(302, { Location: basePath + url.pathname.slice(0, -1) + url.search }); res.end(); return;
  }
  const reviewDocuments = new Set(['experiment-review.html', 'materials-review.html', 'experiment-review.docx', 'materials-review.pdf', 'analysis-template.R', 'manifest.json', 'experiment-task-audit.html', 'website-task-audit.html', 'measurement-review-r27.docx', 'materials-review.docx','training.docx','decisions.docx']);
  if (url.pathname.startsWith('/teacher-review/')) {
    if (url.pathname === '/teacher-review/materials-review' || url.pathname === '/teacher-review/materials-review.html') {
      res.writeHead(302, { Location: basePath + '/flow-test' });
      res.end();
      return;
    }
    if (!canReviewMaterials(req)) { send(res, 403, '完整教师材料包含答案，需要管理员身份；请从课件审阅目录打开。'); return; }
    const name = url.pathname.slice('/teacher-review/'.length);
    if (!reviewDocuments.has(name)) { send(res, 404, 'Not found'); return; }
    if(name.endsWith('.html')||['materials-review.pdf','manifest.json','analysis-template.R'].includes(name)){res.writeHead(302,{Location:basePath+'/flow-test'});res.end();return;}
    const file = path.join(root,'research','teacher-review-current',name==='training.docx'?'主试培训与现场操作手册.docx':name==='decisions.docx'?'请教师确认的七件事.docx':'实验流程与题目问卷审阅册.docx');
    if (!fs.existsSync(file)) { send(res, 404, '教师审阅材料尚未生成。'); return; }
    res.setHeader('Cache-Control', 'no-store');
    const content = fs.readFileSync(file);
    if (name.endsWith('.html')) {
      send(res, 200, content.toString('utf8').replace(/(["'])\/resources\//g, '$1' + basePath + '/resources/'), 'text/html; charset=utf-8');
    } else send(res, 200, content, name.endsWith('.json') ? 'application/json; charset=utf-8' : name.endsWith('.pdf') ? 'application/pdf' : name.endsWith('.R') ? 'text/plain; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    return;
  }
  const filePath = safeStaticPath(url.pathname);
  if (!filePath) {
    send(res, 403, "禁止访问");
    return;
  }
  if (isBlockedStaticResource(filePath)) {
    send(res, 410, "Full manifests are disabled. Use the lightweight index.json files.");
    return;
  }

  fs.stat(filePath, (statError, stat) => {
    if (statError || !stat.isFile()) {
      send(res, 404, "Not found");
      return;
    }

    const type = types[path.extname(filePath).toLowerCase()] || "application/octet-stream";
    if (["assets/learning-runtime.js", "assets/learning-runtime.css", "assets/openmaic-classroom/renderer.js", "assets/openmaic-classroom/highlighter.js"]
      .includes(path.relative(root, filePath).replaceAll(path.sep, "/"))
      || coursewareModules.files.has(path.relative(root, filePath).replaceAll(path.sep, "/"))) {
      if (acceptsGzip(req)) {
        try {
          const compressedPath = `${filePath}.gz`;
          const compressedStat = fs.statSync(compressedPath);
          if (compressedStat.isFile() && compressedStat.mtimeMs >= stat.mtimeMs) {
            streamStaticFile(req, res, compressedPath, type, url, compressedStat, {
              ...staticHeaders(filePath, url),
              "Content-Encoding": "gzip", Vary: "Accept-Encoding",
              "Cache-Control": cacheControlFor(filePath, url)
            });
            return;
          }
        } catch {}
      }
    }
    const bridgeCourseware = isCoursewareHtml(filePath);
    const bundledIndex = learningRuntimeHtml && filePath === path.join(root, "index.html");
    if (!bridgeCourseware && !bundledIndex && (type.startsWith("audio/") || stat.size > maxBufferedStaticBytes || req.method === "HEAD")) {
      streamStaticFile(req, res, filePath, type, url, stat);
      return;
    }

    fs.readFile(filePath, (error, data) => {
      if (error) {
        send(res, 404, "Not found");
        return;
      }

      let responseData = bridgeCourseware ? injectCoursewareBridge(data, filePath)
        : filePath === path.join(root, "index.html") && learningRuntimeHtml ? learningRuntimeHtml : data;
      if(filePath===path.join(root,'index.html')&&rehearsal.local(req)&&(canUseTestChannel(req)||isLocalTeamPortalNavigation(req)))responseData=Buffer.from(String(responseData).replace('<head>',"<head><script>window.LOCAL_REVIEW=true;var reviewArm=new URLSearchParams(location.search).get('study');if(!['A','B','C'].includes(reviewArm))location.replace('?study=B');var reviewRoundKey='teacher-rehearsal-round:'+reviewArm;window.LOCAL_REVIEW_ROUND=sessionStorage.getItem(reviewRoundKey)||crypto.randomUUID();sessionStorage.setItem(reviewRoundKey,window.LOCAL_REVIEW_ROUND);</script>"));
      if(teamTest.channel&&[path.join(root,'index.html'),path.join(root,'flow-test.html')].includes(filePath)){
        responseData=Buffer.from(String(responseData).replace('<head>', '<head><script>window.CQ_TEAM_CHANNEL='+JSON.stringify(teamTest.channel)+';window.CQ_TEAM_BASE='+JSON.stringify(basePath)+'</script><script src="'+basePath+'/app/shared/team-storage.js"></script>'));
      }
      if(teamTest.channel&&filePath===path.join(root,'index.html')){
        const link=teamTest.portal(basePath);
        if(teamTest.channel==='sequence'){
          responseData=Buffer.from(String(responseData).replace('<span id="auth-menu-identity">','<span data-team-login-code hidden></span><span id="auth-menu-identity">'));
        }else if(!teamInvitations.learnerRequest(req,url.pathname)){
          responseData=Buffer.from(String(responseData).replace(/<body\b[^>]*>/i, match=>match+'<aside class="team-test-notice"><a href="'+link+'">返回内测入口</a></aside>'));
        }
      }
      if (req.method === "HEAD") {
        res.writeHead(200, {
          "Content-Type": type,
          ...staticHeaders(filePath, url, {
            "Content-Length": String(responseData.length)
          })
        });
        res.end();
        return;
      }

      if (shouldCompress(req, type, responseData.length)) {
        const cacheKey = gzipCacheKey(filePath, responseData);
        const cached = gzipCache.get(cacheKey);
        if (cached) {
          send(res, 200, cached, type, staticHeaders(filePath, url, {
            "Content-Encoding": "gzip",
            Vary: "Accept-Encoding"
          }));
          return;
        }
        zlib.gzip(responseData, (gzipError, compressed) => {
          if (gzipError) {
            send(res, 200, responseData, type, staticHeaders(filePath, url));
            return;
          }
          rememberGzip(cacheKey, compressed);
          send(res, 200, compressed, type, staticHeaders(filePath, url, {
            "Content-Encoding": "gzip",
            Vary: "Accept-Encoding"
          }));
        });
        return;
      }
      send(res, 200, responseData, type, staticHeaders(filePath, url));
    });
  });
});

function shutdown(signal) {
  console.log(`${signal} received. Saving database before shutdown...`);
  systemAnnouncementApi.closeStreams();
  try {
    db.flushPendingEvidence();
    db.saveNow();
  } catch (error) {
    console.error("Final database save failed:", error.message);
  }
  server.close(() => {
    db.releaseWriteLock();
    process.exit(0);
  });
  setTimeout(() => {
    db.releaseWriteLock();
    process.exit(0);
  }, 3000).unref();
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

let emergencyExitStarted = false;

function emergencyExit(kind, error) {
  if (emergencyExitStarted) return;
  emergencyExitStarted = true;
  errorMonitoring.captureException(error, kind === "Unhandled rejection" ? "server_rejection" : "server_exception");
  console.error(`${kind}:`, error);
  try {
    db.saveNow();
  } catch (saveError) {
    console.error("Emergency database save failed:", saveError.message);
  }
  try { db.releaseWriteLock(); } catch {}
  errorMonitoring.flush().finally(() => process.exit(1));
}

process.on("uncaughtException", (error) => emergencyExit("Uncaught exception", error));
process.on("unhandledRejection", (reason) => emergencyExit("Unhandled rejection", reason));

// Initialize database on startup, then start server
try {
  db.acquireWriteLock();
} catch (error) {
  console.error("Database writer lock failed:", error.message);
  process.exit(1);
}

db.getDb().then(() => {
 console.log("Database initialized.");
  agentRuntime.tick();
  const agentPreparationTimer=setInterval(()=>{try{agentRuntime.tick();}catch(error){console.error("Agent preparation failed:",error.message);}},5000);
  agentPreparationTimer.unref();
  systemAnnouncementApi.ensureSchema(db.getDbSync());
  freezeProactiveProtocol();
  db.initializeAccountSecurity(nowIso());
  db.saveNow();
  // Migration: fix existing is_correct bug where pending short answers (-1) were stored as 1
 try {
    const fixedCount = db.normalizeLegacyPendingShortAnswerFlags();
    if (fixedCount > 0) {
     db.saveNow();
      console.log(`Data migration: fixed ${fixedCount} short answer is_correct values.`);
   }
  } catch (e) {
   console.warn("Migration skipped:", e.message);
  }
  try {
    const restoredCount = db.normalizeReviewedShortAnswerFlags();
    if (restoredCount > 0) {
      db.saveNow();
      console.log(`Data migration: restored ${restoredCount} reviewed short answer flags.`);
    }
  } catch (e) {
    console.warn("Reviewed short answer flag migration skipped:", e.message);
  }
  try {
    const recoveredCount = db.normalizeFailedPendingQuizReviews();
    if (recoveredCount > 0) {
      db.saveNow();
      console.log(`Data migration: recovered ${recoveredCount} failed short answer reviews.`);
    }
  } catch (e) {
    console.warn("Failed short answer recovery migration skipped:", e.message);
  }
  try {
    const reconciled = reconcileStoredSnapshotQuizResults();
    if (reconciled.inserted || reconciled.updated) db.saveNow();
    if (reconciled.inserted || reconciled.updated || reconciled.snapshots) {
      console.log(
        `Data reconciliation: checked ${reconciled.snapshots}/${reconciled.users} snapshots, `
        + `inserted ${reconciled.inserted} quiz results, updated ${reconciled.updated}.`
      );
    }
  } catch (e) {
    console.warn("Stored snapshot quiz reconciliation skipped:", e.message);
  }
 server.listen(port, host, () => {
    console.log(`Calculus Quest running at http://${host}:${port}/`);
    console.log(`Admin dashboard: http://${host}:${port}/admin.html`);
  });
}).catch((err) => {
  db.releaseWriteLock();
  console.error("Failed to initialize database:", err);
  process.exit(1);
});
