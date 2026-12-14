"use strict";
const crypto=require("node:crypto");
const cohorts=require('./study-cohorts');
const {researchEligible,withdrawalDisposition}=require('./study-data-eligibility');
const contract=require("../app/shared/learner-preferences");
const measureRegistry=require('./assessments/three-arm-measures-registry');
const measures=measureRegistry.current();
const scenarioBaselineVersion=measureRegistry.version;
const mathInstruments=require('./assessments/functions-limits-registry');
const {reviewGrade}=require('./assessments/functions-limits-checks-r52');
const firstSession=require('./first-session-budget');
const researchFeedback=require('./research-feedback');
const stages=require('../app/shared/study-stages');
const followupSchedule=Object.freeze({unlockAfterHours:24,targetHours:72,windowStartHours:60,windowEndHours:84});
const enrollmentNotice={version:'wjx-verification-20261211',title:'问卷星知情同意核验',sections:[
  ['报名与签署',`参与者在问卷星阅读研究说明并签署知情同意书。参与者年满18周岁。首日线下活动约90分钟。后测提交满 ${followupSchedule.unlockAfterHours} 小时开放随访，建议预约在第 60–84 小时通过腾讯会议同步完成，约30分钟。`],
  ['学习与帮助','研究包含六个微积分知识点、独立前后测、学习体验问卷和随访时的延迟、迁移与调节任务。学习过程中可主动提问、拒绝帮助、结束帮助或退出。'],
  ['AI与数据','生成知点回复所用的模型服务商与处理地点在确认后补入。当前题目、作答、提问和相关对话用于生成回复，不包含姓名和联系方式。研究数据保存3年，姓名、联系方式和签署记录在报酬发放完成1年后删除。'],
  ['退出与报酬',require('./study-consent').compensation+' 参加者可随时退出。'],
  ['主试核验与发码','主试核对签署记录和入组资格，登记答卷流水号与签署的同意书版本，再发放个人 CQ 编号。']
]};
const delayedInstrument=require('./assessments/functions-limits-delayed-r65');
const regulationInstrument=require('./assessments/regulation-transfer-r65');
const regulationR54=require('./assessments/regulation-transfer-r54');
const regulationR52=require('./assessments/regulation-transfer-r52');
const regulationR51=require('./assessments/regulation-transfer-r51');
const regulationR50=require('./assessments/regulation-transfer-r50');
const regulationR49=require('./assessments/regulation-transfer-r49');
const regulationR48=require('./assessments/regulation-transfer-r48');
const regulationR38=require('./assessments/regulation-transfer-r38');
const VERSION="learner-design-feedback-functions-r38";
const reviewEvidence=require("../app/shared/review-evidence");
const reviewTimingR37='structured-review-r37';
const reviewTimingR38='structured-review-r38';
const currentReviewTiming='structured-review-visible-r45';
const cardReviewTiming='card-review-visible-r46';
const explicitReview='experience-with-midpoint-decision-r65';
const priorExplicitReview='experience-and-decision-r63';
const reviewQuestions={
  response:[['self','自己继续想'],['accepted','接受了知点的邀请'],['asked','主动问知点'],['direct_cue','看了知点直接给的提示，再自己试'],['stopped','拒绝或结束了帮助'],['forgot','不记得']],
  later:[['correct','做对了'],['incorrect','没做对'],['no_attempt','没有再做同类题'],['forgot','不记得']]
};
const linkedExperiencePolicy="linked-help-experience";
const rehearsal=require("./rehearsal-mode");
const teamTest=require("./team-test");
const ARMS={A:{label:"固定配置",editable:false,linkedFeedback:false},B:{label:"自主配置与关联反馈",editable:true,linkedFeedback:true},C:{label:"自主配置",editable:true,linkedFeedback:false}};
const ARM_ORDER=['A','B','C'];
function normalizeAllowedArms(input,dataUse='formal'){
  if(input===undefined||input===null||input===''||input==='random'){
    return [...ARM_ORDER];
  }
  const rawList=Array.isArray(input)?input:String(input).split(/[\s,+/|、]+/);
  const unique=[...new Set(rawList.map(v=>String(v||'').trim().toUpperCase()).filter(Boolean))];
  const sorted=ARM_ORDER.filter(a=>unique.includes(a));
  if(!sorted.length||sorted.length!==unique.length||unique.some(a=>!Object.hasOwn(ARMS,a))){
    fail('请选择全三组随机、双组子集随机（A/B、A/C、B/C）或指定单组（A、B、C）。');
  }
  if(dataUse==='formal'&&sorted.join(',')!=='A,B,C'){
    fail('正式实验必须使用全三组随机分配（A、B、C）。',400);
  }
  return sorted;
}
function allocationModeFor(arms){
  return arms.length===1?'directed':arms.length===2?'subset_random':'random';
}
const reviewFocusAnchors=new Set(['matched_well','too_early_or_crowded','too_late_or_shallow','mostly_independent']);
function sanitizeReviewDraft(draft){
  if(!draft||typeof draft!=='object'||Array.isArray(draft))return null;
  const raw=draft.answers&&typeof draft.answers==='object'?draft.answers:{};
  const answers={
    point:typeof raw.point==='string'?raw.point.trim().slice(0,40)||'':'',
    moment:typeof raw.moment==='string'?raw.moment.slice(0,500):'',
    response:typeof raw.response==='string'?raw.response.trim().slice(0,40)||'':'',
    later:typeof raw.later==='string'?raw.later.trim().slice(0,40)||'':''
  };
  const decision=['keep','change'].includes(draft.decision)?draft.decision:null;
  const reason=typeof draft.reason==='string'?draft.reason.slice(0,1000):'';
  const focusAnchor=reviewFocusAnchors.has(draft.focusAnchor)?draft.focusAnchor:null;
  if(!answers.point&&!answers.moment&&!answers.response&&!answers.later&&!decision&&!reason&&!focusAnchor)return null;
  return {answers,decision,reason,...(focusAnchor&&{focusAnchor})};
}
// The same minimum applies to every arm and is included in the protocol fingerprint.
const REVIEW_MIN_SECONDS=(()=>{const v=Number(process.env.THREE_ARM_REVIEW_MIN_SECONDS);return process.env.THREE_ARM_REVIEW_MIN_SECONDS!==undefined&&Number.isFinite(v)&&v>=0?v:45;})();
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
function checkNewEnrollmentOpen(){
  if(!teamTest.channel && process.env.STUDY_NEW_ENROLLMENTS_PAUSED==='true'){
    fail('新的预实验和正式实验入组暂缓开放，请等候主试通知。',503);
  }
}
const correctValue=r=>r.is_correct===null||r.is_correct===undefined||![0,1].includes(Number(r.is_correct))?null:Number(r.is_correct)===1;
function createStore({db,preferences,clock=Date.now,runtimeManifest=()=>({version:'isolated-test-runtime-v1'})}){
  const supportRounds=require('./support-history').createStore({db});
  let initialized=false;
  function sql(){const d=db.getDbSync();if(!initialized){d.run(`
    CREATE TABLE IF NOT EXISTS three_arm_runs(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,study_id TEXT NOT NULL,mode TEXT NOT NULL,arm TEXT NOT NULL,document TEXT NOT NULL,UNIQUE(owner_id,study_id,mode,arm));
    CREATE UNIQUE INDEX IF NOT EXISTS three_arm_formal_owner ON three_arm_runs(owner_id,study_id) WHERE mode='formal';
    CREATE TABLE IF NOT EXISTS three_arm_records(id TEXT PRIMARY KEY,run_id TEXT NOT NULL,kind TEXT NOT NULL,slot TEXT NOT NULL,document TEXT NOT NULL,UNIQUE(run_id,kind,slot));
    CREATE TABLE IF NOT EXISTS three_arm_protocols(id TEXT PRIMARY KEY,document TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS three_arm_wjx_codes(receipt_ref TEXT PRIMARY KEY, consent_version TEXT NOT NULL, code TEXT NOT NULL UNIQUE, verified_at TEXT NOT NULL, owner_id TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS three_arm_consents(run_id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,document TEXT NOT NULL);
  `);
    const columns=new Set(), info=d.prepare("PRAGMA table_info(three_arm_wjx_codes)");
    try{while(info.step())columns.add(info.getAsObject().name);}finally{info.free();}
    if(!columns.has('session_id'))d.run("ALTER TABLE three_arm_wjx_codes ADD COLUMN session_id TEXT NOT NULL DEFAULT ''");
    if(!columns.has('data_use'))d.run("ALTER TABLE three_arm_wjx_codes ADD COLUMN data_use TEXT NOT NULL DEFAULT 'formal'");
    if(teamTest.channel==='sequence'&&!columns.has('team_invitation_arm'))d.run("ALTER TABLE three_arm_wjx_codes ADD COLUMN team_invitation_arm TEXT");
    if(!columns.has('allowed_arms'))d.run("ALTER TABLE three_arm_wjx_codes ADD COLUMN allowed_arms TEXT");
    initialized=true;}return d;}
  function rows(q,p=[]){const s=sql().prepare(q);try{s.bind(p);const out=[];while(s.step())out.push(s.getAsObject());return out;}finally{s.free();}}
  const now=()=>new Date(clock()).toISOString();
  const parse=r=>r?JSON.parse(r.document):null;
  // A running server reuses one release manifest. Only its immutable identity
  // is cached here. Enrollment and teacher approval still read the live row.
  let activeManifest, activeFingerprint;
  function runtimeFingerprint(){
    const manifest=runtimeManifest();
    if(manifest!==activeManifest||!activeFingerprint)protocol(manifest);
    return activeFingerprint;
  }
  function protocol(manifest=runtimeManifest()){
    const answers=contract.defaults();for(const a of Object.values(answers))a.reason='default';
    const definition={version:VERSION,arms:ARMS,answers,baselineVersion:'common-six-dimensions-v1',configurationContract:contract.version,
      assessmentVersion:mathInstruments.version,delayedVersion:delayedInstrument.version,formativeCount:2,
      regulationVersion:regulationInstrument.version,primaryOutcome:'behavior_12',reviewResponsePolicy:explicitReview,
      firstSessionPlan:firstSession.plan,followupSchedule,consentDocument:enrollmentNotice,
      assessmentAllocation:'session-paired-XY-YX-before-pretest',armAllocation:'after-pretest-session-by-objective-score-0-3-or-4-6',measuresVersion:measures.version,instruments:measures,editPolicy:stages.version,stages:stages.stages,feedbackPolicy:linkedExperiencePolicy,orientationPolicy:'common-functions-operations-r26',configurationTimingPolicy:'include_configuration_with_separate_component_log_r31',reviewMinimumSeconds:REVIEW_MIN_SECONDS,reviewTimingPolicy:cardReviewTiming,reviewMaximumSeconds:300,optionOrderRandomized:true,structuredStageGate:true,runtime:manifest};
    const fingerprint=crypto.createHash('sha256').update(JSON.stringify(definition)).digest('hex'),id=VERSION+':'+fingerprint.slice(0,16);
    let p=parse(rows('SELECT document FROM three_arm_protocols WHERE id=?',[id])[0]);
    if(!p){p={...definition,id,fingerprint,createdAt:now(),teacherReview:{status:'pending',reviewer:null,at:null}};sql().run('INSERT INTO three_arm_protocols VALUES(?,?)',[id,JSON.stringify(p)]);db.saveNow();}
    activeManifest=manifest;
    activeFingerprint=fingerprint;
    return p;
  }
  function assertRuntime(run){
    if(run?.mode!=='formal')return run;
    if(run.status==='withdrawn')return run;
    const current=runtimeFingerprint();
    if(teamTest.channel==='sequence'&&run.dataUse==='team_test'&&run.studyVersion===VERSION){
      const previous=run.teamRuntimeFingerprint||run.protocolFingerprint;
      // Bind all linked questionnaires together before the first team-test response.
      if(run.teamBaselineInstrumentVersion!==scenarioBaselineVersion&&!run.baselineAt&&!run.configuredAt&&run.status==='active'
          &&!readRecord(run.id,'survey','baseline')){
        run={...run,teamBaselineInstrumentVersion:scenarioBaselineVersion,teamSurveyInstrumentVersion:scenarioBaselineVersion};
        if(previous===current)return save(run);
      }
      if(previous===current)return run;
      record(run.id,'team_runtime_update',current,{previousFingerprint:previous,currentFingerprint:current});
      return save(updateTestRun({...run,teamRuntimeFingerprint:current}));
    }
    if(run.protocolFingerprint!==current)throw Object.assign(new Error('本次学习已绑定实验版本，请联系主试恢复本场次。'),{status:409,code:'study_runtime_mismatch'});
    return run;
  }
  const requestRead = db.memoizeRequestRead || ((_key, read) => read());
  // A run includes the release manifest. Parse it once per synchronous pass
  // through the study gates, then reload on a write or after yielding.
  function get(user) {
    return requestRead(`study-run:${user}`, () =>
      parse(rows('SELECT document FROM three_arm_runs WHERE id=?', [user])[0]),
    { synchronous: true });
  }
  function assertWritableRun(run){
    if(run?.status==='withdrawn')throw Object.assign(new Error('你已退出本次研究，当前学习轮次已结束。'),{status:409,code:'study_withdrawn'});
    return run;
  }
  const boundDefinitions=new Map();
  function boundProtocol(run){
    if(!run)return null;
    const id=run.studyId;
    if(!boundDefinitions.has(id)){
      const row=parse(rows('SELECT document FROM three_arm_protocols WHERE id=?',[id])[0]);
      if(!row)return null;
      // Only the frozen study definition is used for in-session gates.
      const {teacherReview,runtime,...definition}=row;
      boundDefinitions.set(id,definition);
    }
    return boundDefinitions.get(id);
  }
  function instruments(run) {
    return requestRead(`study-instruments:${run?.studyId}`, () => {
      const value = measureRegistry.forProtocol(boundProtocol(run));
      if (!value) fail('本轮问卷版本无法核验，请联系研究负责人；不会替换成新版题目。',409);
      return value;
    });
  }
  function save(run){assertWritableRun(get(run.id));sql().run('UPDATE three_arm_runs SET document=? WHERE id=?',[JSON.stringify(run),run.id]);db.saveNow();return run;}
  function updateTestRun(run){
    if(run.status!=='active'||boundProtocol(run)?.reviewResponsePolicy!==priorExplicitReview)return run;
    const updated={...run,reviewResponsePolicy:explicitReview};
    if(run.pendingConfiguration?.stage==='final')updated.pendingConfiguration=null;
    // A test participant who has already seen a follow-up item finishes that version.
    const tables=rows("SELECT name FROM sqlite_master WHERE type='table'").map(row=>row.name);
    const started=(table,column)=>tables.includes(table)&&rows(`SELECT 1 FROM ${table} WHERE ${column}=? LIMIT 1`,[run.id]).length>0;
    if(!run.followupSurveyAt&&!started('proactive_outcome_sessions','user_id')&&
      !started('proactive_outcome_attempts','user_id')&&!started('regulation_transfer_sessions','run_id')){
      updated.delayedVersion=delayedInstrument.version;
      updated.regulationVersion=regulationInstrument.version;
    }
    record(run.id,'test_run_material_update',explicitReview,{
      priorDelayedVersion:run.delayedVersion,delayedVersion:updated.delayedVersion,
      priorRegulationVersion:run.regulationVersion,regulationVersion:updated.regulationVersion,
      reviewResponsePolicy:explicitReview,closedFinalConfiguration:run.pendingConfiguration?.stage==='final'
    });
    return updated;
  }
  function reviewPolicy(run){return run.reviewResponsePolicy||boundProtocol(run)?.reviewResponsePolicy;}
  function resolve(owner,choice){
    if(!choice)return null;
    if(!Object.hasOwn(ARMS,choice)&&choice!=='assigned')fail('实验入口不存在',404);
    if(rehearsal.enabled&&choice==='assigned')fail('本机为审核体验环境，请选择A、B或C组。',403);
    const mode=choice==='assigned'?'formal':'preview';
    const existing=parse(mode==='formal'?rows("SELECT document FROM three_arm_runs WHERE owner_id=? AND mode='formal' ORDER BY rowid DESC",[owner.id])[0]:rows("SELECT document FROM three_arm_runs WHERE owner_id=? AND mode='preview' AND arm=? ORDER BY rowid DESC",[owner.id,choice])[0]);
    if(existing){
      if(mode==='preview'&&boundProtocol(existing)?.feedbackPolicy!==linkedExperiencePolicy){
        return create(owner,choice,'preview');
      }
      if(mode==='preview'){
        const current=runtimeFingerprint(),previous=existing.previewRuntimeFingerprint||existing.protocolFingerprint;
        if(previous!==current){record(existing.id,'preview_runtime_update',current,{previousFingerprint:previous,currentFingerprint:current,reason:'体验更新，保留原学习进度；不作为固定版本正式实验'});return save(updateTestRun({...existing,previewRuntimeFingerprint:current}));}
      }
      return assertRuntime(existing);
    }
    if(mode==='formal')throw Object.assign(new Error('请先阅读说明并确认参加本次研究'),{status:409,code:'study_enrollment_required'});
    const created=create(owner,choice,'preview');return existing?save({...created,previousPreviewVersion:existing.studyVersion}):created;
  }
  function create(owner,arm,mode,sessionId='',receiptUse='formal',teamAllocationMode=null,allowedArms=null){
    const dataUse=teamTest.channel?'team_test':mode==='preview'?'preview':receiptUse;
    const p=protocol(),id='study_'+crypto.randomUUID();
    const canonicalAllowed=mode==='formal'?normalizeAllowedArms(allowedArms??(teamAllocationMode==='directed'&&Object.hasOwn(ARMS,arm)?[arm]:['A','B','C']),dataUse):null;
    const allocMode=mode==='formal'?allocationModeFor(canonicalAllowed):null;
    const peerKey=run=>Array.isArray(run.allowedArms)&&run.allowedArms.length?(run.allowedArms.length===1?'directed:'+run.allowedArms[0]:run.allowedArms.join(',')):(run.teamAllocationMode==='directed'?'directed':'A,B,C');
    const targetPeerKey=canonicalAllowed?(canonicalAllowed.length===1?'directed:'+canonicalAllowed[0]:canonicalAllowed.join(',')):'A,B,C';
    const peers=mode==='formal'
      ? rows("SELECT document FROM three_arm_runs WHERE study_id=? AND mode='formal' ORDER BY rowid",[p.id]).map(parse).filter(run=>run.sessionId===sessionId&&cohorts.forRun(run)===dataUse&&peerKey(run)===targetPeerKey)
      : rows('SELECT document FROM three_arm_runs WHERE study_id=? AND mode=? AND arm=? ORDER BY rowid',[p.id,mode,arm]).map(parse);
    const assessmentOrder=peers.length%2?(peers.at(-1).assessmentOrder==='XY'?'YX':'XY'):(crypto.randomInt(2)?'XY':'YX');
    const run={assessmentOrder,assessmentVersion:p.assessmentVersion,delayedVersion:p.delayedVersion,formativeCount:p.formativeCount,regulationVersion:p.regulationVersion,primaryOutcome:p.primaryOutcome,
      dataUse,testChannel:teamTest.channel||null,...(teamAllocationMode&&{teamAllocationMode}),...(canonicalAllowed&&{allowedArms:canonicalAllowed,allocationMode:allocMode}),
      optionOrderRandomized:Boolean(p.optionOrderRandomized),structuredStageGate:Boolean(p.structuredStageGate),
      rehearsal:rehearsal.enabled&&mode==='preview',id,ownerId:owner.id,studyId:p.id,studyVersion:VERSION,protocolFingerprint:p.fingerprint,runtimeManifest:p.runtime,mode,arm,sessionId:sessionId||null,createdAt:now(),configuredAt:null,firstLessonCalibratedAt:null,baselineAt:null,finalSurveyAt:null,reviewedStages:[],consentedAt:null,baselineVersion:p.baselineVersion,teacherReview:p.teacherReview,status:'active'};
    run.firstSessionBudget=firstSession.start(run.createdAt,p.firstSessionPlan.version);
    // Each run owns a distinct user foreign key throughout the existing data
    // model. It is not an authentication account and cannot be logged into.
    db.upsertUser(id,`实验记录·${mode==='preview'?'体验':'正式'}·${arm}·${id}`,run.createdAt,run.createdAt,{nicknameNorm:'internal:'+id,email:'',emailNorm:'',passwordHash:''});
    sql().run('INSERT INTO three_arm_runs VALUES(?,?,?,?,?,?)',[id,owner.id,p.id,mode,arm,JSON.stringify(run)]);
    preferences.enterOrdinary(id);
    preferences.save(id,{answers:p.answers,expectedRevision:0,generation:db.currentLearningGeneration(id),experimental:true,selectionSource:'defaults_button',configurationWindow:{kind:'common_baseline',baselineVersion:p.baselineVersion}});
    db.saveNow();return run;
  }
  function resolveBound(owner,id,choice){
    const run=get(id);
    if(!run||run.ownerId!==owner.id||(choice==='assigned'?run.mode!=='formal':run.mode!=='preview'||run.arm!==choice))fail('请求不属于当前账号的学习轮次',403);
    return assertRuntime(run);
  }
  function startCurrentPreview(owner,previousId){
    const previous=get(previousId);
    if(!previous||previous.mode!=='preview'||previous.ownerId!==owner.id)fail('正式研究不能切换版本',403);
    const p=protocol();
    const existing=parse(rows("SELECT document FROM three_arm_runs WHERE owner_id=? AND study_id=? AND mode='preview' AND arm=?",[owner.id,p.id,previous.arm])[0]);
    if(existing)return existing;
    return save({...create(owner,previous.arm,'preview'),previousRunId:previous.id});
  }
  function sessionLabel(value){
    const sessionId=String(value||'').trim();
    if(sessionId.length>48||!/^[\p{L}\p{N}_ -]*$/u.test(sessionId))fail('请填写简短的首日场次编号。');
    return sessionId;
  }
  function insertRegistration(ref,version,sessionId,dataUse,teamInvitationArm=null,allowedArms='A,B,C'){
    const code='CQ-'+crypto.randomBytes(10).toString('hex').toUpperCase();
    const cols=['receipt_ref','consent_version','code','verified_at','session_id','data_use','allowed_arms'];
    const values=[ref,version,code,now(),sessionId,dataUse,allowedArms||'A,B,C'];
    if(teamInvitationArm!==null&&teamTest.channel==='sequence'){cols.push('team_invitation_arm');values.push(teamInvitationArm);}
    sql().run(`INSERT INTO three_arm_wjx_codes(${cols.join(',')}) VALUES(${cols.map(()=>'?').join(',')})`,values);
    db.saveNow();return code;
  }
  function issueTeamParticipantInvite({sessionId='',arm='random',allowedArms}={}){
    if(teamTest.channel!=='sequence'||rehearsal.enabled)fail('请从团队内测顺序入口发放体验链接。',403);
    const arms=normalizeAllowedArms(allowedArms??arm,'team_test');
    const legacyArm=arms.length===1?arms[0]:arms.length===3?'random':arms.join(',');
    const code=insertRegistration('team-'+crypto.randomUUID(),'team-test-synthetic',sessionLabel(sessionId)||'团队内测','team_test',legacyArm,arms.join(','));
    return {code,arm:legacyArm,allowedArms:arms,allocationMode:allocationModeFor(arms)};
  }
  function issueConsentCode(input){
    checkNewEnrollmentOpen();
    if(input.dataUse!==undefined&&!['formal','human_pilot'].includes(input.dataUse))fail('请选择预实验或正式实验。');
    const dataUse=teamTest.channel?'team_test':input.dataUse||'formal';
    const ref=String(input.receiptRef||'').trim(),version=String(input.version||'').trim();
    const sessionId=sessionLabel(input.sessionId);
    if(input.verified!==true||!ref||!version||ref.length>100||version.length>100)fail('请核对问卷星签署记录，并填写答卷流水号和同意书版本。');
    const explicitArms=input.allowedArms!==undefined?input.allowedArms:input.arm;
    const arms=normalizeAllowedArms(explicitArms,dataUse),allowedKey=arms.join(',');
    const previous=rows('SELECT * FROM three_arm_wjx_codes WHERE receipt_ref=?',[ref])[0];
    if(previous){
      if(previous.data_use!==dataUse&&!(teamTest.channel&&previous.data_use==='formal'))fail('这条报名流水号已经登记在另一类实验中。',409);
      if(previous.consent_version!==version)fail('这条流水号已绑定另一份同意书，请核对。',409);
      const frozen=previous.allowed_arms||(previous.team_invitation_arm&&previous.team_invitation_arm!=='random'?previous.team_invitation_arm:'A,B,C');
      if(explicitArms!==undefined&&frozen!==allowedKey)fail('这条报名流水号已冻结候选组别，不能更改。',409);
      if(sessionId&&sessionId!==previous.session_id){
        if(previous.owner_id)fail('该编号已绑定账号，场次已保存。',409);
        sql().run('UPDATE three_arm_wjx_codes SET session_id=? WHERE receipt_ref=?',[sessionId,ref]);
        db.saveNow();
      }
      return {code:previous.code,claimed:Boolean(previous.owner_id),allowedArms:normalizeAllowedArms(frozen,dataUse)};
    }
    return {code:insertRegistration(ref,version,sessionId,dataUse,null,allowedKey),claimed:false,allowedArms:arms};
  }
  function claimRegistrationCode(ownerId, code){
    checkNewEnrollmentOpen();
    const receipt=rows('SELECT owner_id FROM three_arm_wjx_codes WHERE code=?',[code])[0];
    if(!receipt||receipt.owner_id)fail('请核对主试发放的 CQ 编号。',403);
    sql().run('UPDATE three_arm_wjx_codes SET owner_id=? WHERE code=?',[ownerId,code]);
  }
  function registrationCodeForOwner(ownerId){
    return rows('SELECT code FROM three_arm_wjx_codes WHERE owner_id=?',[ownerId])[0]?.code||'';
  }
  function ownerForRegistrationCode(code){
    const normalized=String(code||'').trim().toUpperCase();
    if(!/^CQ-[0-9A-F]{20}$/.test(normalized))return '';
    return rows('SELECT owner_id FROM three_arm_wjx_codes WHERE code=? AND owner_id IS NOT NULL',[normalized])[0]?.owner_id||'';
  }
  const hasVerifiedRegistration=ownerId=>Boolean(rows('SELECT receipt_ref FROM three_arm_wjx_codes WHERE owner_id=?',[ownerId])[0]);
  function wjxReceipt(owner,input){
    const code=String(input.code||registrationCodeForOwner(owner.id)).trim().toUpperCase();
    const row=rows('SELECT * FROM three_arm_wjx_codes WHERE code=?',[code])[0];
    if(!row||row.owner_id&&row.owner_id!==owner.id)fail('请核对主试发放的 CQ 编号，并使用参加实验的账号。',403);
    return {dataUse:teamTest.channel?'team_test':row.data_use,document:{version:row.consent_version,title:teamTest.channel==='sequence'?'团队内部体验登记':'问卷星知情同意核验',sections:[]},
      signatureMethod:teamTest.channel==='sequence'?'synthetic_team_receipt':'verified_wjx',externalReference:row.receipt_ref,sessionId:row.session_id||null,verifiedAt:row.verified_at,adult:true,consent:true};
  }
  function enroll(owner,input){
    if(rehearsal.enabled)fail("审核环境不接受正式入组",403);
    const old=assertRuntime(parse(rows("SELECT document FROM three_arm_runs WHERE owner_id=? AND mode='formal' ORDER BY rowid DESC",[owner.id])[0]));
    if(old?.status==='withdrawn')throw Object.assign(new Error('你已退出本次研究，不能重新进入已结束的学习轮次。'),{status:409,code:'study_withdrawn'});
    if(old&&readConsent(old.id))return old;
    checkNewEnrollmentOpen();
    const signed=wjxReceipt(owner,input);
    const p=protocol();if(p.teacherReview.status!=='approved'&&teamTest.channel!=='sequence')fail('研究负责人尚未确认共同默认配置；三个体验入口已开放',409);
    const claimed=rows('SELECT receipt_ref FROM three_arm_wjx_codes WHERE owner_id=?',[owner.id])[0];
    if(claimed&&claimed.receipt_ref!==signed.externalReference)fail('该账号已绑定另一个报名编号。',409);
    sql().run('UPDATE three_arm_wjx_codes SET owner_id=? WHERE receipt_ref=?',[owner.id,signed.externalReference]);
    if(old){saveConsent(old,owner,signed);return assertRuntime(get(old.id));}
    const codeRow=rows('SELECT * FROM three_arm_wjx_codes WHERE receipt_ref=?',[signed.externalReference])[0]||{};
    const rawAllowed=codeRow.allowed_arms||(teamTest.channel==='sequence'?codeRow.team_invitation_arm:null)||'A,B,C';
    const allowedArms=normalizeAllowedArms(rawAllowed,signed.dataUse);
    const legacyMode=teamTest.channel==='sequence'&&(codeRow.team_invitation_arm||codeRow.allowed_arms)?(allowedArms.length===1?'directed':'random'):null;
    const run=create(owner,'pending','formal',signed.sessionId||'unrecorded',signed.dataUse,legacyMode,allowedArms);
    saveConsent(run,owner,signed);return get(run.id);
  }
  function assignAfterPretest(user,objectiveScore){
    const run=assertWritableRun(get(user));
    if(!run||!(run.structuredStageGate||run.studyVersion===VERSION)||run.mode!=='formal'||run.arm!=='pending')return run;
    if(!Number.isInteger(objectiveScore)||objectiveScore<0||objectiveScore>6)fail('前测客观题成绩未齐。',409);
    const stratum=objectiveScore<=3?'0–3':'4–6';
    const cohort=cohorts.forRun(run);
    let allowed=Array.isArray(run.allowedArms)&&run.allowedArms.length?normalizeAllowedArms(run.allowedArms,cohort==='formal'?'formal':cohort):null;
    if(!allowed&&teamTest.channel==='sequence'&&cohort==='team_test'&&run.teamAllocationMode==='directed'){
      const direct=rows("SELECT team_invitation_arm FROM three_arm_wjx_codes WHERE owner_id=? AND data_use='team_test'",[run.ownerId])[0]?.team_invitation_arm;
      if(!Object.hasOwn(ARMS,direct))fail('这个内部体验编号的指定组别缺失，请联系主试。',409);
      allowed=[direct];
    }
    if(!allowed)allowed=[...ARM_ORDER];
    const arm=allowed.length===1?allowed[0]:randomArm(run,cohort,stratum,allowed);
    const assigned={...run,arm,allowedArms:allowed,allocationMode:allocationModeFor(allowed),assignedAt:now(),pretestStratum:stratum,allocatedObjectiveScore:objectiveScore};
    sql().run('UPDATE three_arm_runs SET arm=?,document=? WHERE id=?',[assigned.arm,JSON.stringify(assigned),user]);
    db.saveNow();
    return assigned;
  }
  function randomArm(run,cohort,stratum,allowed=ARM_ORDER){
    const subset=normalizeAllowedArms(allowed,cohort==='formal'?'formal':cohort);
    const subsetKey=subset.join(',');
    const peerKey=row=>{
      if(Array.isArray(row.allowedArms)&&row.allowedArms.length){
        return row.allowedArms.length===1?'directed':row.allowedArms.join(',');
      }
      return row.teamAllocationMode==='directed'?'directed':'A,B,C';
    };
    const peers=rows("SELECT document FROM three_arm_runs WHERE study_id=? AND mode='formal' AND arm<>'pending'",[run.studyId]).map(parse);
    const n=peers.filter(row=>peerKey(row)===subsetKey&&cohorts.forRun(row)===cohort&&row.sessionId===run.sessionId&&row.pretestStratum===stratum).length;
    const blockSize=subset.length*2;
    const slot=subsetKey==='A,B,C'
      ? JSON.stringify([...(cohort==='formal'?[]:[cohort]),run.sessionId,stratum,Math.floor(n/blockSize)])
      : JSON.stringify([cohort,'subset:'+subsetKey,run.sessionId,stratum,Math.floor(n/blockSize)]);
    let plan=readRecord(run.studyId,'allocation',slot);
    if(!plan){
      const arms=subset.flatMap(a=>[a,a]);
      for(let i=arms.length-1;i>0;i--){
        const j=crypto.randomInt(i+1);
        [arms[i],arms[j]]=[arms[j],arms[i]];
      }
      plan=record(run.studyId,'allocation',slot,{arms});
    }
    return plan.arms[n%blockSize];
  }
  function saveConsent(run,owner,signed){
    if(run.ownerId!==owner.id)fail('无法访问其他参与者的同意记录',403);
    const existing=readConsent(run.id);if(existing)return existing;
    const receipt={...signed,runId:run.id,mode:run.mode,signedAt:signed.signatureMethod==='verified_wjx'?null:now(),recordedAt:now(),protocolFingerprint:run.protocolFingerprint};
    receipt.receiptHash=crypto.createHash('sha256').update(JSON.stringify(receipt)).digest('hex');
    sql().run('INSERT INTO three_arm_consents VALUES(?,?,?)',[run.id,owner.id,JSON.stringify(receipt)]);
    save({...run,consentedAt:receipt.verifiedAt||receipt.signedAt,consentVersion:signed.document.version,consentReceiptHash:receipt.receiptHash});
    return receipt;
  }
  function readConsent(user){return parse(rows('SELECT document FROM three_arm_consents WHERE run_id=?',[user])[0]);}
  function signConsent(user,owner,input){
    const run=get(user);if(!run)fail('学习轮次不存在',404);
    if(run.ownerId!==owner.id)fail('账号不一致',403);
    const prior=readConsent(user);if(prior)return prior;
    if(run.mode!=='preview')fail('正式入组请使用主试核验后提供的 CQ 编号。',403);
    if(input.preview!==true)fail('请确认进入体验流程。');
    return saveConsent(run,owner,{signatureMethod:'rehearsal_only',document:{version:'rehearsal',title:'体验确认',sections:[]},consent:false});
  }
  function consentStatus(user){return {source:'wjx',document:enrollmentNotice,receipt:user?readConsent(user):null};}
  function consentRecords(){return rows('SELECT run_id,document FROM three_arm_consents ORDER BY rowid').map(r=>({runId:r.run_id,...parse(r)}));}
  function orientation(user){
    const run=get(user);if(!run)fail('实验轮次不存在',404);
    const p=boundProtocol(run),required=p?.orientationPolicy==='common-functions-operations-r26',instrument=required?instruments(run):null;
    const ruleItem=required ? surveyInstrument(run,'orientation').surveys.find(q=>q.time==='操作指引后') : null;
    return {required,ruleItem,status:!required?'not_applicable':run.functionOrientationAt?'complete':'pending',version:instrument?.version||null,completedAt:run.functionOrientationAt||null,
      introduction:instrument?.commonFeatureIntroduction||[],items:(instrument?.onboardingChecks||[]).map(({id,text,options})=>({id,prompt:text,options:require('./assessment-option-order').shuffle(options,[run.id,id,'orientation'])}))};
  }
  function completeOrientation(user,input){
    const run=get(user),state=orientation(user);if(!state.required||state.status==='complete')return state;
    const instrument=instruments(run),items=instrument.onboardingChecks,answers={};
    for(const q of items){const value=input.answers?.[q.id];if(!q.options.some(o=>o.value===value))fail('请完成操作理解题');answers[q.id]=value;}
    const previous=readRecord(user,'function_orientation'),itemFeedback=items.map(q=>({id:q.id,correct:answers[q.id]===q.correctValue,explanation:q.explanation}));
    const count=(previous?.attemptCount||0)+1,value={version:instrument.version,firstResponses:previous?.firstResponses||answers,lastResponses:answers,attemptCount:count,at:now(),completedAt:itemFeedback.every(q=>q.correct)?now():null,scoredAsOutcome:false};
    if(value.completedAt && state.ruleItem){
      const q=state.ruleItem;
      value.ruleResponse={instrumentVersion:surveyInstrument(run,'orientation').version,
        answers:{[q.id]:surveyAnswer(q,input.answers?.[q.id])}};
    }
    if(previous)sql().run("UPDATE three_arm_records SET document=? WHERE run_id=? AND kind='function_orientation' AND slot='once'",[JSON.stringify(value),user]);else record(user,'function_orientation','once',value);
    db.saveNow();
    if(!value.completedAt)throw Object.assign(new Error('请看操作说明，再试一次。'),{status:400,code:'orientation_retry',itemFeedback});
    save({...run,functionOrientationAt:value.completedAt});return orientation(user);
  }
  function configurationTime(user,input={}){
    let run=get(user);if(!run)fail('实验轮次不存在',404);
    if(!['exclude_configuration_ui_v1','include_configuration_with_separate_component_log_r31'].includes(boundProtocol(run)?.configurationTimingPolicy))return null;
    if(!['open','pause','complete'].includes(input.action))fail('配置计时操作无效');
    const active=run.configurationTiming?.active;
    if(input.action!=='complete'&&(typeof input.sessionId!=='string'||input.sessionId.length<8||input.sessionId.length>100))fail('配置计时会话无效');
    const at=clock(),timing=JSON.parse(JSON.stringify(run.configurationTiming||{creditedMs:0,episodes:[],active:null}));
    if(active&&input.action==='pause'&&active.sessionId!==input.sessionId)return timing;
    if(active){const credit=Math.max(0,Math.min(firstSession.configurationLeaseMs,at-Date.parse(active.lastAt)));timing.creditedMs+=credit;timing.active.creditedMs+=credit;}
    const leaseValid=active&&at-Date.parse(active.lastAt)>=0&&at-Date.parse(active.lastAt)<=firstSession.configurationLeaseMs;
    const same=leaseValid&&active.sessionId===input.sessionId;
    if(active&&(!same||input.action!=='open')){
      timing.episodes.push({...timing.active,endedAt:now(),status:input.action==='complete'&&leaseValid?'completed':same?'paused':'interrupted',wallElapsedMs:Math.max(0,at-Date.parse(active.startedAt))});timing.active=null;
    }
    if(input.action==='open'){
      if(!rehearsal.is(run)&&(!run.functionOrientationAt||run.finalSurveyAt||(!run.pendingConfiguration&&run.configuredAt&&!firstLessonWindow(run))))fail('当前不是配置环节',409);
      timing.active=timing.active?{...timing.active,lastAt:now()}:{sessionId:input.sessionId,startedAt:now(),lastAt:now(),creditedMs:0,kind:run.pendingConfiguration?.windowKind || (firstLessonWindow(run)?'first_lesson_calibration':run.configuredAt?'midpoint_configuration':run.arm==='A'?'fixed_configuration_review':'initial_configuration')};
    }
    if(input.action==='complete')timing.configurationSubmittedAt=now();
    save({...run,configurationTiming:timing});return timing;
  }
  function firstLessonWindow(run, results) {
    if(!ARMS[run.arm]?.editable || (!run.configuredAt && !(rehearsal.is(run)&&run.rehearsalDestination)) || run.firstLessonCalibratedAt || run.finalReviewAt || run.finalSurveyAt)return false;
    results ??= db.getQuizResultsByUser(run.id);
    const count=mathInstruments.formativeCount(mathInstruments.versionForRun(run));
    const submitted=point=>stages.completed({points:[point]},results,count);
    // Preserve the original decision window for runs that already finished lesson two.
    return submitted(stages.order[0]) && !submitted(stages.order[1]);
  }
  function firstLessonCalibrationRequired(run, results) {
    return run?.status === 'active' && !rehearsal.is(run) && firstLessonWindow(run, results);
  }
  function calibrate(user,action,snapshot,blocked=false,revision=preferences.read(user)?.revision) {
    const run=assertWritableRun(get(user));
    if(!['keep','change','no_exposure'].includes(action))fail('请选择保留、微调或还没体验到提醒。');
    if(run.firstLessonCalibratedAt && readRecord(user,'first_lesson_calibration')?.action===action)return publicRun(run);
    const window=editWindow(run,snapshot,blocked);
    if(!window.allowed || window.kind!=='first_lesson_calibration')fail('首课设置已收好，可以继续学习。',403);
    const receipt=record(user,'first_lesson_calibration','once',{action,revision});
    return publicRun(save({...run,firstLessonCalibratedAt:receipt.at}));
  }
  function confirm(user,window,snapshot){
    let run=get(user);if(!run)fail('实验轮次不存在',404);
    if(!rehearsal.is(run)&&orientation(user).status==='pending')fail('请先完成共同功能介绍',409);
    if(window?.kind==='first_lesson_calibration')calibrate(user,'change',snapshot);
    configurationTime(user,{action:'complete'});run=get(user);
    return save({...run,configuredAt:run.configuredAt||now(),pendingConfiguration:null});
  }
  function editWindow(run,snapshot,blocked=false){
    if(!run)return null;
    if(!ARMS[run.arm]?.editable)return {allowed:false,kind:'fixed_configuration',message:contract.fixedBody};
    const preview=rehearsal.is(run);
    const previewSettings=preview&&run.rehearsalDestination==='settings';
    // A jump opens the settings dialog over the previous unit, often a blank pretest.
    const unit=previewSettings||preview&&run.pendingConfiguration?'':snapshot?.currentUnitId||'';
    const inQuiz=/-formative$/.test(unit)?!stages.completed({points:[unit.replace(/-formative$/,'')]},db.getQuizResultsByUser(run.id),run.formativeCount)
      :/-(pre|post|retention|transfer)$/.test(unit) && !db.getQuizResultsByUser(run.id).some(r=>r.unit_id===unit);
    const calibration=firstLessonWindow(run);
    const jump=previewSettings||preview&&run.rehearsalDestination&&!run.configuredAt&&!run.functionOrientationAt;
    const pending=run.pendingConfiguration;
    const kind=pending?.windowKind || (pending?'stage_review_configuration':calibration?'first_lesson_calibration':jump?'rehearsal_configuration':!run.configuredAt?'initial_configuration':'outside_configuration_window');
    const allowed=kind!=='outside_configuration_window' && (preview||orientation(run.id).status!=='pending') && !blocked && !inQuiz && !run.activeJudgment;
    return {allowed,kind,stage:pending?.stage||null,message:blocked||inQuiz?'完成当前独立作答后，再返回设置。':allowed?'保存后，知点会按这些设置帮助你。':contract.adjustmentWindows};
  }
  function publicRun(run){if(!run)return null;const {ownerId,runtimeManifest,...p}=run,assessmentVersion=mathInstruments.versionForRun(run),bound=boundProtocol(run);return {...p,...ARMS[run.arm],
    firstLessonCalibrationRequired:firstLessonCalibrationRequired(run),
    phaseEffortStages:stages.stages.filter(stage=>readRecord(run.id,'phase_effort',stage.id)).map(stage=>stage.id),assessmentVersion,delayedVersion:run.delayedVersion||mathInstruments.delayedVersion(assessmentVersion),formativeCount:mathInstruments.formativeCount(assessmentVersion),firstSessionClock:firstSession.project(run,clock()),instrumentVersion:run.teamSurveyInstrumentVersion||bound?.measuresVersion||null,configurationTimingPolicy:bound?.configurationTimingPolicy||null,optionOrderRandomized:Boolean(run.optionOrderRandomized??(bound?.optionOrderRandomized||['learner-design-feedback-functions-r37','learner-design-feedback-functions-r38'].includes(run.studyVersion))),structuredStageGate:Boolean(run.structuredStageGate??(bound?.structuredStageGate||(bound?.reviewTimingPolicy&&bound.reviewTimingPolicy!=='visible-heartbeat-v1')||['learner-design-feedback-functions-r37','learner-design-feedback-functions-r38'].includes(run.studyVersion))),previewProtocolUpdateAvailable:run.mode==='preview'&&(run.studyVersion!==VERSION||Boolean(run.previewRuntimeFingerprint&&run.previewRuntimeFingerprint!==run.protocolFingerprint))};}
  function withdraw(userOrOwnerId,{at=now(),reason='student_withdrawal'}={}){
    let run=get(userOrOwnerId)||parse(rows("SELECT document FROM three_arm_runs WHERE owner_id=? AND mode='formal' ORDER BY rowid DESC",[userOrOwnerId])[0]);
    if(!run)return null;
    if(run.status==='withdrawn')return run;
    const consentReceipt=readConsent(run.id);
    const dataDisposition=withdrawalDisposition(run,consentReceipt);
    let configurationTiming=run.configurationTiming;
    if(configurationTiming?.active){
      const next=JSON.parse(JSON.stringify(configurationTiming));
      const active=next.active,wallElapsedMs=Math.max(0,Date.parse(at)-Date.parse(active.startedAt));
      next.episodes=[...(next.episodes||[]),{...active,endedAt:at,status:'interrupted',wallElapsedMs:Number.isFinite(wallElapsedMs)?wallElapsedMs:0}];
      next.active=null;configurationTiming=next;
    }
    const updated={...run,status:'withdrawn',withdrawnAt:at,withdrawalReason:String(reason||'student_withdrawal').slice(0,80),dataDisposition,configurationTiming,pendingConfiguration:null,activeJudgment:null};
    const d=sql();
    d.run('BEGIN IMMEDIATE');
    try{
      d.run('UPDATE three_arm_runs SET document=? WHERE id=?',[JSON.stringify(updated),updated.id]);
      d.run('INSERT OR IGNORE INTO three_arm_records VALUES(?,?,?,?,?)',[crypto.randomUUID(),updated.id,'withdrawal','once',JSON.stringify({at,reason:updated.withdrawalReason,dataDisposition})]);
      for(const row of rows("SELECT slot,document FROM three_arm_records WHERE run_id=? AND kind='review_attention'",[updated.id])){
        const attention=parse(row);
        if(attention?.active)d.run("UPDATE three_arm_records SET document=? WHERE run_id=? AND kind='review_attention' AND slot=?",[JSON.stringify({...attention,active:false,endedAt:at}),updated.id,row.slot]);
      }
      d.run('COMMIT');
    }catch(error){try{d.run('ROLLBACK');}catch{}throw error;}
    db.saveNow();
    return updated;
  }
  function readRecord(user,kind,slot='once'){return parse(rows('SELECT document FROM three_arm_records WHERE run_id=? AND kind=? AND slot=?',[user,kind,slot])[0]);}
  function record(user,kind,slot,data){assertWritableRun(get(user));const old=parse(rows('SELECT document FROM three_arm_records WHERE run_id=? AND kind=? AND slot=?',[user,kind,slot])[0]);if(old)return old;const document={at:now(),...data};sql().run('INSERT INTO three_arm_records VALUES(?,?,?,?,?)',[crypto.randomUUID(),user,kind,slot,JSON.stringify(document)]);db.saveNow();return document;}
  function supportHistory(user,cycles){
    cycles=supportRounds.hydrate(user,cycles);
    const safeJson=x=>{try{return JSON.parse(x||'{}');}catch{return {};}};
    if(!rows("SELECT name FROM sqlite_master WHERE type='table' AND name='proactive_interventions'").length)return cycles;
    const linked=new Set(cycles.map(c=>c.inquiry?.decisionId).filter(Boolean));
    // Reopening a card must not move its first qualified exposure past a result.
    const exposures=rows('SELECT payload,created_at FROM events WHERE user_id=? ORDER BY created_at DESC',[user]).map(r=>({p:safeJson(r.payload),at:r.created_at})).filter(({p})=>p.eventType==='proactive_surface_visible'&&p.data?.qualifiedVisible===true);
    const receipts=new Map(exposures.filter(({p})=>p.data.exposureKind==='support_content').map(({p,at})=>[p.data.decisionId,at]));
    const offers=new Map(exposures.filter(({p})=>p.data.exposureKind==='offer').map(({p,at})=>[p.data.decisionId,at]));
    const direct=rows('SELECT i.*,d.scope_key,d.unit_id,d.scene_type,d.action,d.evidence_snapshot_json FROM proactive_interventions i JOIN proactive_decisions d ON d.id=i.decision_id WHERE i.user_id=? ORDER BY i.created_at DESC',[user]).filter(r=>!linked.has(r.decision_id));
    return [...cycles,...direct.map(r=>{const seen=receipts.get(r.decision_id),invitation=r.action==='review_mistake',asked=invitation||safeJson(r.presentation).authority?.level==='A1',offerAt=offers.get(r.decision_id);return {id:r.id,scope:r.scope_key,sceneType:/-(pre|post|formative|retention|transfer)$/.test(r.unit_id)?'quiz':r.scene_type||'unknown',profileRevision:safeJson(r.evidence_snapshot_json).engineeringControl?.revision||0,errorFocus:safeJson(r.evidence_snapshot_json).errorFocus,supportFollowups:safeJson(r.evidence_snapshot_json).supportFollowups,createdAt:r.created_at,status:['offered','shown'].includes(r.status)?'offered':'closed',content:invitation?null:{},inquiry:asked?{exposure:offerAt?{at:offerAt}:null}:null,exposure:!invitation&&seen?{at:seen}:null,confirmedAt:r.resolution==='accepted'?r.resolved_at:null,source:'direct_policy_support'};})].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
  }
  // One entry per help episode, in the order the learner met it. Only observed
  // facts are reported; a missing record stays "none", never a zero score.
  const hasCol=(t,c)=>rows(`PRAGMA table_info(${t})`).some(r=>r.name===c);
  function helpRounds(user,cycles,includeDialogue){
    const safe=x=>{try{return JSON.parse(x||'{}');}catch{return {};}};
    const table=name=>rows("SELECT name FROM sqlite_master WHERE type='table' AND name=?",[name]).length>0;
    const iso=v=>{const t=typeof v==='number'?v:Date.parse(v||'');return Number.isFinite(t)?new Date(t).toISOString():null;};
    const checkOf=r=>!r?'none':r.correct===true||r.status==='correct'?'correct':r.correct===false||r.status==='incorrect'?'incorrect':'skipped';
    const out=[];
    const excerpt=text=>{const s=String(text||'').replace(/\s+/g,' ').trim();return s.slice(0,180)+(s.length>180?'…':'');};
    const generation=db.currentLearningGeneration(user);
    const events=table('events')?(hasCol('events','learning_generation')
      ? rows('SELECT payload,created_at FROM events WHERE user_id=? AND learning_generation=?',[user,generation])
      : rows('SELECT payload,created_at FROM events WHERE user_id=?',[user]))
      .map(e=>({payload:safe(e.payload),at:iso(e.created_at)})).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)):[];
    const reviewCheck=(raw,at)=>{
      const result=reviewGrade(raw);
      if(!result)return null;
      const item=result.itemSnapshot||{};
      const responseLabel=result.responseLabel||item.options?.find(option=>String(option.value)===String(result.response))?.label;
      return {at:iso(result.at)||at,prompt:result.prompt||item.prompt||'',response:responseLabel||'',
        ...(result.scoringCorrection&&{scoringCorrection:result.scoringCorrection}),
        result:result.correct===true||result.isCorrect===true?'correct':result.correct===false||result.isCorrect===false?'incorrect':'skipped'};
    };
    // Describe the recorded cue and the task boundary separately. Waiting or
    // repeated exploration alone cannot establish that a student is stuck.
    const triggerFor=(kind,e,question)=>{
      let signal='',timing='';
      if(question?.questionId&&(kind==='formative_outcome'||kind==='quiz_review')){
        signal='提交检测后，这道题的首次作答还有需要核对的地方。';
        timing='提交本次检测后';
      }else if(kind==='independent_attempt_outcome'){
        signal='独立检查后出现了仍需核对的地方。';timing='提交独立检查后';
      }else if(kind==='exploration_reflection'){
        signal='完成一次课件观察或比较后，知点邀请核验刚才的发现。';timing='完成课件操作后';
      }else if(kind==='mastery_enrichment'){
        signal='已完成本节互动任务，知点邀请尝试更有挑战的情境。';timing='完成任务后';
      }else if(kind==='task_difficulty'||Number(e.assistedTaskFailures)>=2){
        signal='课件里连续的任务尝试未达到要求。';timing='完成一次任务尝试后';
      }else if(Number(e.confirmedGapCount)>0||Number(e.confirmedIncorrect)>0){
        signal='已有作答记录中，这个知识点还有待核对的地方。';
      }else if(kind==='repeated_parameter'&&Number(e.parameterCommitCount)>0){
        signal='刚才多次改变了同一参数，任务还没有继续推进。';timing='完成参数操作后';
      }else if(Number(e.sceneAttemptFailures)>0){
        signal='最近的任务尝试有未达到要求的记录。';
      }
      if(!timing&&e.timingContract?.reason==='natural_task_boundary_reached')timing='完成当前小步后';
      if(!timing&&e.naturalBoundary===true)timing='在一次任务操作结束后';
      return {signal,timing};
    };
    const hydrated=supportRounds.hydrate(user,cycles).filter(c=>c.generation==null||Number(c.generation)===Number(generation));
    for(const c of hydrated){
      const agent=c.initiation==='agent_initiated_confirmation',records=c.roundRecords||[];
      if(!agent&&!records.length)continue;
      const explicitDecline = c.inquiry?.response === 'none';
      const accepted = !explicitDecline && Boolean(c.inquiry?.response || c.confirmedAt || records.some(r=>r.responses?.some(x=>x.action==='accepted')));
      const response=accepted?'accepted':(explicitDecline||c.closeReason==='student_declined')?'declined':c.closeReason==='inquiry_postponed'||c.status==='postponed'?'postponed':['awaiting_confirmation','queued'].includes(c.status)?'pending':'no_response';
      const round={id:'cycle:'+c.id,cycleId:c.id,source:'interaction',scope:c.scope,unitId:c.scope,sceneType:c.sceneType||'slide',at:iso(c.createdAt||c.inquiry?.proposedAt),
        initiator:agent?'agent_ask':'learner',response,depth:c.plan?.knowledgeScaffoldLevel||null,followups:Math.max(0,(c.rounds||records.length||0)-1),
        purpose:c.inquiry?.purpose||'difficulty_support',errorFocus:c.errorFocus||null,supportFollowups:c.profile?.supportFollowups??null,distinctFailures:c.distinctFailures??null,
        triggerText:agent?excerpt(c.inquiry?.text):'',seen:Boolean(c.inquiry?.exposure?.at),offerSeenAt:iso(c.inquiry?.exposure?.at),responseAt:iso(c.inquiry?.responseAt||c.confirmedAt||(response==='declined'||response==='postponed'?c.updatedAt:null)),helpSeenAt:[...records.map(r=>iso(r.exposure?.at)),iso(c.exposure?.at)].filter(Boolean).sort()[0]||null,helpExcerpt:excerpt(records.find(r=>r.exposure?.at&&r.content?.message)?.content.message||(c.exposure?.at?c.content?.message:'')),check:checkOf(c.checkResult),checkAt:iso(c.checkResult?.at),profileRevision:c.profileRevision||null};
      const checked=reviewGrade(c.checkResult);
      if(checked?.scoringCorrection){round.check=checkOf(checked);round.scoringCorrection=checked.scoringCorrection;}
      if(includeDialogue){
        round.trigger={signal:agent?c.inquiry?.text||'':'',timing:agent&&c.inquiry?.boundary?'完成当前小步后':''};
        const openedRounds=new Set((c.toolActions||[]).filter(a=>['authorized','declined','undone'].includes(a.status)).map(a=>a.round));
        round.helpContents=records.filter(r=>r.content?.message&&(r.exposure?.at||r.openedAt||openedRounds.has(r.round)||r.responses?.some(a=>['accepted','feedback','check_result'].includes(a.action)))).map(r=>({at:iso(r.exposure?.at||r.openedAt||r.offeredAt),text:r.content.message,qualification:r.exposure?.at?'visible':'opened'}));
        if(!round.helpContents.length&&c.content?.message&&(c.exposure?.at||openedRounds.has(c.rounds)))round.helpContents.push({at:iso(c.exposure?.at||c.offeredAt),text:c.content.message,qualification:c.exposure?.at?'visible':'opened'});
        round.checkDetails=reviewCheck(c.checkResult,round.checkAt);
        round.actions=records.flatMap(r=>(r.responses||[]).flatMap(a=>{
          if(a.action==='feedback'&&a.feedback?.result){
            const label={helped:'这条提示对我有帮助',not_helped:'我还是有困难',mismatch:'这条帮助不太适合我',prefer_stop:'我想先自己尝试'}[a.feedback.result];
            return label?[{at:iso(a.at),label:a.followupQueued?label+'，再看一步':label}]:[];
          }
          if(a.action==='closed'&&['close','decline'].includes(a.reason))return [{at:iso(a.at),label:'我结束了本轮帮助'}];
          return [];
        }));
        const tools={'calculate-example':'查看示例计算','show-comparison':'查看对照演示'};
        const permissionLabels={support_cycle_tool_authorized:'我授权知点',support_cycle_tool_declined:'我选择暂时不',support_cycle_tool_undone:'我撤销了'};
        for(const {payload:p,at} of events){
          const d=p.data||{};
          if(d.cycleId!==c.id)continue;
          const tool=d.receipt?.toolId||d.toolId;
          if(permissionLabels[p.eventType]&&tools[tool])round.actions.push({at,label:permissionLabels[p.eventType]+' · '+tools[tool]});
          if(p.eventType==='support_alternate_opened')round.actions.push({at,label:'我打开了另一种课件视角'});
          if(p.eventType==='support_enrichment_opened')round.actions.push({at,label:'我打开了选做挑战'});
        }
      }
      out.push(round);
    }
    if(table('proactive_interventions')){
      const linked=new Set(hydrated.map(c=>c.inquiry?.decisionId).filter(Boolean));
      const contentExposure=new Map(),offerExposure=new Map(),verification=new Map();
      for(const {payload:p,at} of events){
        const data=p.data||{};
        if(p.eventType==='proactive_surface_visible'&&data.qualifiedVisible===true){
          const target=data.exposureKind==='support_content'?contentExposure:data.exposureKind==='offer'?offerExposure:null;
          if(target&&!target.has(data.decisionId))target.set(data.decisionId,at);
        }else if(['proactive_verification_submitted','proactive_verification_declined'].includes(p.eventType)&&data.interventionId&&!verification.has(data.interventionId)){
          verification.set(data.interventionId,reviewCheck(data,at));
        }
      }
      for(const r of rows('SELECT i.id,i.decision_id,i.status,i.shown_at,i.resolved_at,i.resolution,i.followup_outcome_json,i.presentation,i.created_at,d.unit_id,d.scope_key,d.scene_type,d.action,d.candidate_kind,d.support_level,d.evidence_snapshot_json FROM proactive_interventions i JOIN proactive_decisions d ON d.id=i.decision_id WHERE i.user_id=? AND d.learning_generation=? ORDER BY i.created_at',[user,generation])){
        if(linked.has(r.decision_id))continue;
        const formative=/-formative$/.test(r.unit_id),presentation=safe(r.presentation),follow=safe(r.followup_outcome_json);
        const evidence=safe(r.evidence_snapshot_json),question=presentation.questionContext,asks=presentation.authority?.level==='A1'||r.action==='review_mistake';
        const response=r.resolution==='accepted'?'accepted':r.resolution==='dismissed'?'declined':r.resolution==='scope_muted'?'paused':r.resolution==='preference_off'?'disabled':r.resolution==='snoozed'?'postponed':r.resolution==='cue_closed'?'acknowledged':!r.resolution&&['offered','shown'].includes(r.status)?'pending':'no_response';
        const round={id:'offer:'+r.decision_id,source:formative?'formative':'interaction',scope:r.scope_key,unitId:r.unit_id,sceneType:formative?'quiz':r.scene_type||'unknown',at:iso(r.created_at),
          errorFocus:evidence.errorFocus||null,supportFollowups:evidence.supportFollowups??null,distinctFailures:evidence.distinctFailures??null,initiator:asks?(formative?'agent_quiz_review':'agent_ask'):'agent_cue',response,depth:r.support_level||null,followups:0,
          purpose:r.candidate_kind==='exploration_reflection'?'reflection_opportunity':r.candidate_kind==='mastery_enrichment'?'enrichment_opportunity':'difficulty_support',
          interventionId:r.id,responseAt:iso(r.resolved_at),offerSeenAt:offerExposure.get(r.decision_id)||null,seen:offerExposure.has(r.decision_id),helpSeenAt:contentExposure.get(r.decision_id)||null,
          helpExcerpt:contentExposure.has(r.decision_id)?excerpt(presentation.body):'',profileRevision:evidence.engineeringControl?.revision||null,
          check:follow.independentAttempt?.outcome==='independent_attempt_success'?'correct':follow.independentAttempt?.outcome==='continued_friction'?'incorrect':follow.independentAttempt?.outcome==='verification_declined'?'skipped':['correct','incorrect','skipped'].includes(follow.outcome)?follow.outcome:'none',checkAt:iso(follow.independentAttempt?.recordedAt),questionId:question?.questionId||presentation.questionId||null};
        const checked=verification.get(r.id);
        if(checked?.scoringCorrection){round.check=checked.result;round.checkAt=checked.at;round.scoringCorrection=checked.scoringCorrection;}
        if(includeDialogue){
          round.trigger=triggerFor(r.candidate_kind,evidence,question);
          if(question?.questionId)round.triggerQuestion={id:question.questionId,text:question.question||'',response:question.studentResponse||''};
          round.invitation=asks?presentation.title||'':'';
          const helpText=([presentation.assistantPrompt,presentation.body].find(value=>typeof value==='string'&&value.trim())||'');
          // The accepted prompt is available to the student even when there
          // is no qualified content receipt, e.g. a very quick direct reply.
          round.helpContents=helpText&&(round.helpSeenAt||response==='accepted')?[{at:round.helpSeenAt||round.responseAt,text:helpText,qualification:round.helpSeenAt?'visible':'opened'}]:[];
          const toolNames={'calculate-example':'示例计算','show-comparison':'对照演示'},toolLabels={authorized:'我授权知点',declined:'我选择暂时不',undone:'我撤销了'};
          round.actions=events.flatMap(({payload:p,at})=>{
            const d=p.data||{},kind=/^proactive_support_tool_(authorized|declined|undone)$/.exec(p.eventType)?.[1];
            const name=toolNames[d.receipt?.toolId];
            return d.decisionId===r.decision_id&&kind&&name?[{at,label:toolLabels[kind]+' · '+name}]:[];
          });
          round.checkDetails=checked||null;
          if(round.checkDetails){round.check=round.checkDetails.result;round.checkAt=round.checkDetails.at;}
        }
        out.push(round);
      }
    }
    out.sort((a,b)=>Date.parse(a.at||0)-Date.parse(b.at||0));
    if(table('learning_assistant_messages')){
      const conversations=new Map(),messageRounds=new Map(),visibleAnswers=new Map();
      for(const {payload:p,at} of events)if(p.eventType==='knowledge_answer_visible'&&p.data?.qualifiedVisible===true&&!visibleAnswers.has(p.data.messageId))visibleAnswers.set(p.data.messageId,at);
      const capture=(round,message,context)=>{
        if(!includeDialogue||!round)return;
        const action=message.role==='user'&&context.inputOrigin==='action_button';
        const text=String(action?context.inputActionLabel||'查看帮助':message.content||'').trim();
        if(text)(round.dialogue||=[]).push({role:message.role,action,text,at:iso(message.created_at)});
      };
      const content=includeDialogue?',content':'';
      for(const m of rows(`SELECT id,role,context_json,conversation_id,unit_id,knowledge_point_id,created_at${content} FROM learning_assistant_messages WHERE user_id=? AND learning_generation=? ORDER BY created_at,rowid`,[user,db.currentLearningGeneration(user)])){
        const scope=m.knowledge_point_id||String(m.unit_id).replace(/-formative$/,'');
        const context=safe(m.context_json),key=[m.conversation_id||m.id,m.unit_id,context.questionId||''].join(':');
        if(!stages.stages.some(stage=>stage.points.includes(scope))||![scope,scope+'-formative'].includes(m.unit_id))continue;
        const linkedCycle=context.supportCycleId?out.find(r=>r.cycleId===context.supportCycleId&&r.scope===scope&&r.unitId===m.unit_id):null;
        if(m.role==='assistant'){
          const own=linkedCycle||messageRounds.get(context.requestId)||conversations.get(key),visible=visibleAnswers.get(m.id);
          if(own&&own.scope===scope&&own.unitId===m.unit_id){
            if(visible&&!own.helpSeenAt)own.helpSeenAt=visible;
            capture(own,m,context);
          }
          continue;
        }
        if(m.role!=='user')continue;
        // Associate only explicit intervention provenance or the same question
        // in the same conversation. A later question is not a follow-up by time alone.
        let host=linkedCycle||(context.proactiveInterventionId?out.find(r=>r.interventionId===context.proactiveInterventionId&&r.scope===scope&&r.unitId===m.unit_id):null);
        host ||= conversations.get(key);
        if(host){capture(host,m,context);if(host.chatStarted||linkedCycle)host.followups++;host.chatStarted=true;conversations.set(key,host);messageRounds.set(context.requestId||m.id,host);continue;}
        host={id:'question:'+m.id,source:/-formative$/.test(m.unit_id)?'formative':'interaction',scope,unitId:m.unit_id,sceneType:/-formative$/.test(m.unit_id)?'quiz':'chat',at:iso(m.created_at),initiator:'learner',response:'accepted',depth:null,followups:0,seen:true,helpSeenAt:null,check:'none',questionId:context.questionId||null};
        capture(host,m,context);host.chatStarted=true;out.push(host);conversations.set(key,host);messageRounds.set(context.requestId||m.id,host);
        out.sort((a,b)=>Date.parse(a.at||0)-Date.parse(b.at||0));
      }
    }
    return out.map(({conversation,chatStarted,...r},i)=>({...r,order:i+1}));
  }
  function structuredReview(run){return [reviewTimingR37,reviewTimingR38,currentReviewTiming,cardReviewTiming].includes(boundProtocol(run)?.reviewTimingPolicy);}
  function reviewWindow(user,stage,allowOpen=true){
    const run=get(user);
    if(structuredReview(run)){
      const policy=boundProtocol(run);
      const opened=readRecord(user,'review_opened',stage)||(allowOpen?record(user,'review_opened',stage,{minimumSeconds:policy.reviewMinimumSeconds,maximumSeconds:policy.reviewMaximumSeconds}):null);
      if(!opened)return null;
      const visibleTiming=[currentReviewTiming,cardReviewTiming].includes(policy.reviewTimingPolicy);
      const attention=readRecord(user,'review_attention',stage);
      const historicalMinimum=[reviewTimingR37,reviewTimingR38,currentReviewTiming].includes(policy.reviewTimingPolicy)?120:(visibleTiming&&rehearsal.is(run)?0:(policy.reviewMinimumSeconds??REVIEW_MIN_SECONDS));
      const min=historicalMinimum;
      const max=policy.reviewMaximumSeconds||180;
      const wallElapsed=Math.max(0,Math.floor((clock()-Date.parse(opened.at))/1000));
      const visibleMs=visibleTiming&&attention?.timingPolicy===policy.reviewTimingPolicy?Math.min(max*1000,attention.elapsedMs||0):0;
      // r37/r38 measured wall time. Reopening a historical result must not
      // reinterpret its minimum reading time as a new visible-time measure.
      return {openedAt:opened.at,minimumSeconds:min,maximumSeconds:max,
        ...(visibleTiming?{visibleSeconds:Math.floor(visibleMs/1000)}:{}),
        remainingSeconds:visibleTiming?Math.max(0,Math.ceil(min-visibleMs/1000)):Math.max(0,min-wallElapsed),
        secondsUntilCutoff:Math.max(0,max-wallElapsed),timingPolicy:policy.reviewTimingPolicy};
    }
    const opened=record(user,'review_opened',stage,{minimumSeconds:REVIEW_MIN_SECONDS});
    const minimum=rehearsal.is(get(user))?0:opened.minimumSeconds??REVIEW_MIN_SECONDS,elapsed=readRecord(user,'review_attention',stage)?.elapsedMs||0;
    return {openedAt:opened.at,minimumSeconds:minimum,visibleSeconds:Math.floor(elapsed/1000),remainingSeconds:Math.max(0,Math.ceil(minimum-elapsed/1000)),timingPolicy:'visible-heartbeat-v1'};
  }
  function reviewPulse(user,input){
    const run=assertWritableRun(get(user));
    if(structuredReview(run)){
      const isFinal=input.stage==='final';
      const stage=isFinal?null:stages.reviews.find(s=>s.id===input.stage);
      if(!run||(!isFinal&&!stage))fail('回顾阶段不可计时',409);
      const results=db.getQuizResultsByUser(user);
      const allowed=rehearsal.is(run)||(isFinal?!run.finalReviewAt&&results.some(r=>r.phase==='post'):!(run.reviewedStages||[]).includes(stage.id)&&stages.completed(stage,results));
      if(!allowed)fail('回顾阶段不可计时',409);
      if(typeof input.sessionId!=='string'||input.sessionId.length<8||input.sessionId.length>100||typeof input.visible!=='boolean')fail('回顾计时格式无效');
      const window=reviewWindow(user,input.stage,false);
      if(!window)fail('请先打开回顾',409);
      const old=readRecord(user,'review_attention',input.stage),at=now(),nowMs=Date.parse(at),oldAt=Date.parse(old?.at),delta=nowMs-oldAt;
      const deadline=Date.parse(window.openedAt)+window.maximumSeconds*1000,ended=nowMs>=deadline;
      const visibleTiming=[currentReviewTiming,cardReviewTiming].includes(window.timingPolicy);
      const previousMs=old?.timingPolicy===window.timingPolicy?old.elapsedMs||0:0;
      const credit=visibleTiming&&old?.active&&old.timingPolicy===window.timingPolicy&&old.sessionId===input.sessionId&&delta>=0&&delta<=8000
        ?Math.max(0,Math.min(delta,deadline-oldAt)):0;
      const draft=input.draft!==undefined?sanitizeReviewDraft(input.draft):(old?.draft||null);
      if(draft&&isFinal&&reviewPolicy(run)===explicitReview){draft.decision=null;draft.reason='';}
      const capMs=(window.maximumSeconds||180)*1000;
      // Freeze the actual saved draft on the first receipt at/after cutoff.
      // Later heartbeats cannot accrue time or replace the cutoff answers.
      const cutoffDraft=visibleTiming&&(old?.cutoffDraft||(ended?draft:null));
      const value={at,elapsedMs:Math.min(capMs,previousMs+credit),sessionId:input.sessionId,active:!ended&&input.visible,timingPolicy:window.timingPolicy,
        ...(draft?{draft:cutoffDraft||draft}:{}),...(cutoffDraft?{cutoffDraft}:{})};
      if(old)sql().run('UPDATE three_arm_records SET document=? WHERE run_id=? AND kind=\'review_attention\' AND slot=?',[JSON.stringify(value),user,input.stage]);else record(user,'review_attention',input.stage,value);
      db.saveNow();return reviewWindow(user,input.stage,false);
    }
    const stage=stages.reviews.find(s=>s.id===input.stage);
    if(!run||!stage||(!rehearsal.is(run)&&((run.reviewedStages||[]).includes(stage.id)||!stages.completed(stage,db.getQuizResultsByUser(user)))))fail('回顾阶段不可计时',409);
    if(typeof input.sessionId!=='string'||input.sessionId.length<8||input.sessionId.length>100||typeof input.visible!=='boolean')fail('回顾计时格式无效');
    const window=reviewWindow(user,stage.id),old=readRecord(user,'review_attention',stage.id),at=now(),delta=old?clock()-Date.parse(old.at):0;
    // Only contiguous visible heartbeats count. A missing tab, stale request,
    // refresh or second tab cannot accumulate time while nobody is reviewing.
    const credit=old?.active&&old.sessionId===input.sessionId&&delta>=0&&delta<=8000?delta:0;
    const value={at,elapsedMs:Math.min(window.minimumSeconds*1000,(old?.elapsedMs||0)+credit),sessionId:input.sessionId,active:input.visible,timingPolicy:'visible-heartbeat-v1'};
    if(old)sql().run('UPDATE three_arm_records SET document=? WHERE run_id=? AND kind=\'review_attention\' AND slot=?',[JSON.stringify(value),user,stage.id]);else record(user,'review_attention',stage.id,value);
    db.saveNow();return reviewWindow(user,stage.id);
  }
  function configurationTrajectory(user,includeMidpoint) {
    const saved=rows('SELECT document FROM learner_preference_history WHERE user_id=? ORDER BY rowid',[user]).map(parse);
    const windows=[
      ['initial_configuration',null],
      ['first_lesson_calibration',readRecord(user,'first_lesson_calibration')]
    ];
    if(includeMidpoint)windows.push(['stage_review_configuration',readRecord(user,'review','S1')]);
    // Both editable groups can compare choices. Only the linked review receives episode data.
    return windows.map(([windowKind,receipt])=>{
      const entry=saved.findLast(item=>item.configurationWindow?.kind===windowKind);
      const action=receipt?.action||receipt?.decision;
      if(!entry)return {windowKind,at:receipt?.at||null,action:action==='change'?'unsaved':action||'missing'};
      const values=Object.fromEntries(contract.dimensions.map(({id})=>[id,entry.answers?.[id]?.value??null]));
      return {windowKind,at:entry.at,revision:entry.revision,values,action:action||'saved'};
    });
  }
  function review(user,cycles=[],{markOpened=true}={}){
    const rawCycles=cycles;
    cycles=supportHistory(user,cycles);
    const run=get(user);if(!run)fail('实验轮次不存在',404);
    // 前后测按研究安排反馈，学习回顾仅使用知识点检测。
    const results=researchFeedback.learningRows(db.getQuizResultsByUser(user)).filter(r=>r.phase==='formative');
    const scored=results.filter(r=>correctValue(r)!==null);
    const pendingStage=rehearsal.is(run)?(run.rehearsalDestination==='review-final'?null:stages.reviews[0]):stages.reviews.find(s=>!(run.reviewedStages||[]).includes(s.id)&&stages.completed(s,results))||null;
    const base={reviewExperience:instruments(run).reviewExperience||[],run:publicRun(run),pendingStage,results:results.map(r=>({id:r.id,unitId:r.unit_id,questionId:r.question_id,phase:r.phase,correct:correctValue(r),at:r.created_at})),ordinary:{answered:results.length,scored:scored.length,correct:scored.filter(r=>correctValue(r)).length},linked:null,
      reviewWindow:pendingStage&&!structuredReview(run)?reviewWindow(user,pendingStage.id,markOpened):null,
      finalReview:!pendingStage&&(rehearsal.is(run)||db.getQuizResultsByUser(user).some(r=>r.phase==='post'))};
    const policy=boundProtocol(run)?.feedbackPolicy;
    if(structuredReview(run)){
      const slot=pendingStage?.id||(base.finalReview&&!run.finalReviewAt?'final':null);
      if(slot){
        base.reviewWindow=reviewWindow(user,slot,markOpened);
        const savedDraft=readRecord(user,'review_attention',slot);
        base.reviewDraft=savedDraft?.cutoffDraft||savedDraft?.draft||null;
        const revised=[reviewTimingR38,currentReviewTiming,cardReviewTiming].includes(boundProtocol(run)?.reviewTimingPolicy);
        const questions=revised?reviewQuestions:{...reviewQuestions,response:reviewQuestions.response.filter(([id])=>id!=='direct_cue')};
        const protocol=boundProtocol(run);
        const responseRequired=[explicitReview,priorExplicitReview].includes(reviewPolicy(run));
        const legacyFinalDecision=reviewPolicy(run)!==explicitReview && (protocol?.reviewTimingPolicy===cardReviewTiming||!revised);
        const decisionRequired=Boolean(ARMS[run.arm]?.editable && (slot!=='final'||legacyFinalDecision));
        base.reflection={questions,responseRequired,decisionRequired,points:(pendingStage?.points||stages.order),stage:slot};
      }
    }
    if(base.finalReview&&markOpened)record(user,'final_review_opened','final',{reviewVersion:policy||'visual-journey-r19',arm:run.arm});
    const matched=policy==='matched-facts-r26', timeline=policy==='timeline-self-review'||policy===linkedExperiencePolicy;
    if(timeline){
      base.reviewFactsPolicy=policy;
      if(ARMS[run.arm]?.editable&&reviewPolicy(run)===explicitReview){
        base.configurationTrajectory=configurationTrajectory(user,!pendingStage&&(base.finalReview||run.reviewedStages?.includes('S1')));
      }
      if(run.arm!=='B'){
        const visibleStages=stages.stages.filter((stage,index)=>base.finalReview || (pendingStage?index<=stages.stages.findIndex(s=>s.id===pendingStage.id):index===0||stage.points.some(id=>base.results.some(r=>r.unitId===id+'-formative'))));
        const visibleScopes=new Set(visibleStages.flatMap(p=>p.points||[]));
        const pref=preferences?.read?.(user);
        const settings=contract.dimensions.map(d=>({id:d.id,short:d.short,valueLabel:d.options.find(o=>o[0]===(pref?.answers?.[d.id]?.value||d.default))?.[1]||''}));
        const rounds=helpRounds(user,rawCycles,false).filter(r=>visibleScopes.has(r.scope));
        return {...base,reviewFactsPolicy:boundProtocol(run)?.reviewTimingPolicy===cardReviewTiming?'unlinked-basic-facts':policy,results:base.results.filter(r=>visibleScopes.has(r.unitId.replace(/-formative$/,''))),ordinary:base.ordinary,basicSettings:settings,basicPhases:visibleStages.map(stage=>({id:stage.id,points:stage.points,proactiveShown:rounds.filter(r=>stage.points.includes(r.scope)&&r.initiator!=='learner'&&r.seen).length})),basicHelpCounts:{proactiveShown:rounds.filter(r=>r.initiator!=='learner'&&r.seen).length,helpViewed:rounds.filter(r=>r.helpSeenAt).length,learnerAsked:rounds.filter(r=>r.initiator==='learner').length,checksCompleted:rounds.filter(r=>['correct','incorrect'].includes(r.check)).length},phases:undefined,linked:null};
      }
      const byId=new Map(results.map(row=>[row.id,row]));
      for(const row of base.results){
        const stored=byId.get(row.id);
        row.response=stored.response??null;
        row.presentedOptionOrder=require('./assessment-option-order').recordedOrder(stored);
      }
    }
    if(run.arm!=='B'&&!matched)return base;
    const allRounds=helpRounds(user,rawCycles,timeline&&run.arm==='B');
    const verifiedCore=[];
    const causalStoryCards=run.arm==='B'&&[regulationInstrument,regulationR54,regulationR52,regulationR51,regulationR50,regulationR49,regulationR48,regulationR38].some(item=>item.version===run.regulationVersion);
    const coreActivity=[];
    if(run.arm==='B'){
      const core=require('../app/shared/core-learning-task');
      const originalEvents=new Map();
      const originalEventRows=hasCol('events','learning_generation')
        ? rows('SELECT payload,created_at FROM events WHERE user_id=? AND learning_generation=? ORDER BY created_at,rowid',[user,db.currentLearningGeneration(user)])
        : rows('SELECT payload,created_at FROM events WHERE user_id=? ORDER BY created_at,rowid',[user]);
      for(const row of originalEventRows){
        let e;try{e=JSON.parse(row.payload||'{}');}catch{continue;}
        const d=e.data||{},point=e.unitId||d.unitId;
        const verified=core.verifyOriginalEvent?.(point,d,e.eventType);
        if(verified){
          if(causalStoryCards)coreActivity.push({point,at:row.created_at,attempted:verified.kind==='attempt'});
          if(!originalEvents.has(point))originalEvents.set(point,[]);
          originalEvents.get(point).push({eventType:e.eventType,data:d,at:row.created_at});
          continue;
        }
        if(e.eventType!=='courseware_challenge_result'||d.evidence_scope!==core.attemptScope||!core.definitions[point])continue;
        const result=core.verifyAttempt(point,d);
        if(!result||verifiedCore.some(r=>r.attemptId===result.attemptId&&r.point===point))continue;
        const task=core.definitions[point];
        if(causalStoryCards)coreActivity.push({point,at:row.created_at,attempted:true});
        verifiedCore.push({point,at:row.created_at,attemptId:result.attemptId,correct:result.correct,comparisonCount:result.comparisonCount,
          prediction:task.predictions.find(choice=>choice.id===d.parameters.prediction)?.label||'',
          verification:task.answers.find(choice=>choice.id===result.verification)?.label||''});
      }
      for(const [point,events] of originalEvents){
        const seen=new Set();
        const unique=events.filter(entry=>{const id=String(entry.data.attempt_id||entry.data.event_id);if(seen.has(id))return false;seen.add(id);return true;});
        const summary=core.summarizeOriginal(point,unique);
        if(!summary)continue;
        const activity=core.originalScenes[point].title;
        const describe=p=>{
          if(p.task==='reason'&&['GH-01-K01','GH-01-K03'].includes(point)){
            const {studentReason}=require('./proactive-policy/classroom-opportunities').observedOriginal(point,p,summary.sceneVersion);
            return `第 ${p.round+1} 组，我选了「${studentReason}」`;
          }
          if(point==='GH-01-K01')return `第 ${p.round+1} 组，输入 ${p.values[0]}，我的两个输出为 ${p.values[1]}、${p.values[2]}`;
          if(point==='GH-01-K02'){
            if(p.rule_outputs)return `横坐标 ${p.x}，两条规则的输出依次为 ${p.rule_outputs.join('、')}`;
            if(Number.isFinite(p.nearby_height))return `横坐标 ${p.x}，空心圈高度 ${p.nearby_height}，实心点高度 ${p.height}`;
            return `${p.case_index===2||p.rule==='holeAssigned'?'空心点与实心点（x≠2 时 y=x+2，另设 f(2)=1）':p.case_index===1?'抛物线':'直线'}，横坐标 ${p.x}，我${p.method==='drag'?'拖动到':'填写了'}纵坐标 ${p.height}`;
          }
          if(point==='GH-01-K03')return `第 ${p.round+1} 组折线端点高度为 ${p.values.slice(0,p.round===3?4:3).join('、')}`;
          if(point==='GH-02-K01')return `${p.observations.map((r,i)=>`${p.observations.length===4?['左远','左近','右远','右近'][i]:['左','右'][i]} x=${r.x}，读数 ${r.fx}`).join('；')}；趋近值判断：${p.final_estimate}${p.point_change?'；改变点值后：'+({unchanged:'趋势不变',new_point:'趋势改变',uncertain:'尚不确定'}[p.point_change]||p.point_change):''}`;
          if(point==='GH-02-K02')return `${['可去间断','跳跃间断','无界趋势','连续函数'][p.mode]}，左侧读数 ${p.left_y.toFixed(3)}，右侧读数 ${p.right_y.toFixed(3)}${p.judgment?'；判断：'+({same:'共同有限极限',different:'两侧趋向不同',unbounded:'无界趋势'}[p.judgment]||p.judgment):''}`;
          if(point==='GH-02-K03')return `左侧 ${p.values[0]}，右侧 ${p.values[1]}；${p.task==='repair_decision'?'我的判断：'+(p.values[2]==='can'?'可以只改点值':'只改点值不够'):'我填写的修复点值：'+p.values[2]}`;
          return '';
        };
        if(summary.sceneVersion===core.originalVersion&&summary.requiredCount){
          const byStage=new Map();
          for(const record of summary.records){const value=record.value;if(value.kind==='attempt'&&summary.completedStages.includes(value.completionStage))byStage.set(value.completionStage,record);}
          const completed=summary.requiredStages.filter(stage=>byStage.has(stage)).map(stage=>byStage.get(stage));
          verifiedCore.push({point,activity,at:unique.at(-1).at,attemptId:summary.attemptId,correct:summary.correct,completed:summary.completed,stageCount:summary.stageCount,requiredCount:summary.requiredCount,
            attemptCount:summary.records.filter(r=>r.value.kind==='attempt').length,
            details:completed.map(record=>`${describe(record.value.observed)} · ${record.value.correct?'核对正确':'仍需核对'}`)});
        }else if(point==='GH-02-K02'){
          const comparisons=new Map(summary.records.map(record=>[record.value.comparisonGroup,record]));
          verifiedCore.push({point,activity,at:unique.at(-1).at,attemptId:summary.attemptId,correct:null,completed:summary.completed,details:[...comparisons.values()].map(record=>describe(record.value.observed))});
        }else for(const record of summary.records){
          verifiedCore.push({point,activity,at:record.entry.at,attemptId:record.value.attemptId,correct:record.value.correct,completed:record.value.completed,details:[describe(record.value.observed)].filter(Boolean)});
        }
      }
      verifiedCore.sort((a,b)=>String(a.at).localeCompare(String(b.at)));
    }
    const history=rows('SELECT document FROM learner_preference_history WHERE user_id=? ORDER BY rowid',[user]).map(parse).filter(c=>matched||timeline||c.configurationWindow?.kind!=='common_baseline');
    if(causalStoryCards)base.causalStoryCards=true;
    if(matched||timeline){base.reviewFactsPolicy=policy;base.configurationHistory=history.map(c=>({revision:c.revision,at:c.at,windowKind:c.configurationWindow?.kind,answers:c.answers,priorities:c.priorities,priorityNote:c.priorityNote,behavior:contract.behaviorSummary(c.answers)}));}
    base.linked=history.map((config,i)=>{
      const end=history[i+1]?.at||now();
      const relevant=cycles.filter(c=>c.profileRevision===config.revision);
      const rounds=relevant.flatMap(c=>c.roundRecords?.length?c.roundRecords:(c.source==='direct_policy_support'&&c.content?[{id:c.id+':1',cycleId:c.id,round:1,scope:c.scope,sceneType:c.sceneType,errorFocus:c.errorFocus,supportFollowups:c.supportFollowups,offeredAt:c.createdAt,exposure:c.exposure}]:[]));
      const visible=rounds.filter(c=>c.exposure?.at);
      const during=results.filter(r=>Date.parse(r.created_at)>=Date.parse(config.at)&&Date.parse(r.created_at)<Date.parse(end));
      const after=results.filter(r=>visible.some(c=>r.unit_id===c.scope+'-formative'&&Date.parse(r.created_at)>=Date.parse(c.exposure.at))&&Date.parse(r.created_at)<Date.parse(end));
      return {revision:config.revision,windowKind:config.configurationWindow?.kind,displayVersion:i+1,at:config.at,until:history[i+1]?.at||null,answers:config.answers,behavior:contract.behaviorSummary(config.answers),offered:relevant.filter(c=>c.inquiry||c.content).length,visible:visible.length,accepted:relevant.filter(c=>c.confirmedAt||c.status==='engaged').length,
        supportCycles:relevant.length,helpRounds:rounds.length,visibleCycles:new Set(visible.map(r=>r.cycleId)).size,
        invitations:relevant.filter(c=>c.inquiry).length,visibleInvitations:relevant.filter(c=>c.inquiry?.exposure?.at).length,
        configurationResults:during.map(r=>({id:r.id,unitId:r.unit_id,questionId:r.question_id,correct:correctValue(r),at:r.created_at})),
        cycleIds:relevant.map(c=>c.id),experiences:rounds.map(c=>({id:c.id,cycleId:c.cycleId,round:c.round,scope:c.scope,sceneType:c.sceneType,errorFocus:c.errorFocus||null,supportFollowups:c.supportFollowups??null,at:c.exposure?.at||c.offeredAt,seen:Boolean(c.exposure?.at),status:c.exposure?'visible':'offered'})),independentResults:after.map(r=>({id:r.id,unitId:r.unit_id,questionId:r.question_id,correct:correctValue(r),at:r.created_at})),interpretation:visible.length?'可结合这段经历判断是否保留设置，下一次独立检测再看看变化。':'尚没有实际看到帮助后的独立作答，先保留为未观察到。'};
    });
    base.phases=stages.stages.map((stage,i)=>{
      const checkpoint=i?readRecord(user,'review',stages.stages[i-1].id):null;
      const boundary=i?checkpoint?.at:run.configuredAt;
      const selected=base.linked.findLast(c=>Date.parse(c.at)<=Date.parse(boundary||''))||base.linked[0];
      const revised=i&&checkpoint?.decision==='change'?base.linked.find(c=>Date.parse(c.at)>=Date.parse(boundary)):null;
      const config=revised||selected;
      const phaseResults=base.results.filter(r=>stage.points.some(id=>r.unitId===id+'-formative'));
      const experiences=base.linked.flatMap(c=>c.experiences).filter(e=>stage.points.includes(e.scope));
      const rounds=allRounds.filter(r=>stage.points.includes(r.scope));
      return {id:stage.id,title:stage.title,points:stage.points,started:Boolean(i?checkpoint:run.configuredAt),configuration:config||null,decision:checkpoint?.decision||null,results:phaseResults,experiences,rounds,coreResults:verifiedCore.filter(r=>stage.points.includes(r.point))};
    });
    if(timeline){
      const visible=base.phases.filter((phase,index)=>pendingStage?index<=stages.stages.findIndex(s=>s.id===pendingStage.id):base.finalReview||phase.started||phase.results.length||phase.rounds.length);
      const pointIds=new Set(visible.flatMap(p=>p.points));
      base.phases=visible;
      base.results=base.results.filter(r=>pointIds.has(r.unitId.replace(/-formative$/,'')));
      base.ordinary={answered:base.results.length,scored:base.results.filter(r=>r.correct!==null).length,correct:base.results.filter(r=>r.correct===true).length};
      if(pendingStage){
        const cutoff=readRecord(user,'review',pendingStage.id)?.at;
        base.configurationHistory=base.configurationHistory.filter(c=>c.windowKind!=='stage_review_configuration'&&(!cutoff||Date.parse(c.at)<=Date.parse(cutoff)));
      }
      if(policy===linkedExperiencePolicy){
        const decisions=[['first_lesson_calibration',readRecord(user,'first_lesson_calibration')],
          ['stage_review_configuration',readRecord(user,'review','S1')],['final_review_configuration',readRecord(user,'final_review','final')]];
        const retained=decisions.filter(([kind,d])=>['keep','no_exposure'].includes(d?.action||d?.decision) && (!pendingStage||kind==='first_lesson_calibration'))
          .map(([windowKind,d])=>({windowKind,action:d.action||d.decision,at:d.at}));
        base.configurationTrajectory??=[...base.configurationHistory.map(({revision,at,windowKind})=>({revision,at,windowKind})),
          ...retained].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
        for(const phase of base.phases){
          phase.results=phase.results.map(({response,presentedOptionOrder,...fact})=>fact);
          phase.rounds=phase.rounds.map(({triggerText,helpExcerpt,helpContents,dialogue,checkDetails,triggerQuestion,invitation,trigger,actions,...facts})=>({...facts,
            ...(causalStoryCards&&{coreActivity:coreActivity.findLast(entry=>entry.point===facts.scope&&Date.parse(entry.at)<=Date.parse(facts.at))||null}),
            trigger:{timing:trigger?.timing||''},actions:(actions||[]).map(({at,label})=>({at,label})),dialogue:(dialogue||[]).map(({at})=>({at}))}));
          phase.coreResults=phase.coreResults.map(({point,at,correct,completed,stageCount,requiredCount})=>({point,at,correct,completed,stageCount,requiredCount}));
        }
        base.results=base.results.map(({response,presentedOptionOrder,...fact})=>fact);
      }
      base.linked=null;
    }
    if(matched&&run.arm!=='B'){
      // Raw facts are identical; only B receives the system-organized links.
      base.linked=null;
      base.phases=base.phases.map(({configuration,experiences,...phase})=>({...phase,configuration:null,experiences:[]}));
    }
    return base;
  }
  function probe(user,cycles=[]){
    if(instruments(get(user)).experienceProbeEnabled===false)return null;
    if(!get(user))return null;
    const prior=parse(rows("SELECT document FROM three_arm_records WHERE run_id=? AND kind='experience_probe' AND slot='once'",[user])[0]);
    if(prior)return null;
    const displayed=readRecord(user,'probe_display');if(displayed?.event)return displayed.event;
    cycles=supportHistory(user,cycles);
    const c=[...cycles].reverse().find(c=>(c.exposure?.at||c.roundRecords?.some(r=>r.exposure?.at)||c.inquiry?.exposure?.at)&&['closed','expired'].includes(c.status));
    const seen=c?.roundRecords?.find(r=>r.exposure?.at)?.exposure||c?.exposure;
    return c?{id:c.id,at:seen?.at||c.inquiry.exposure.at,scope:c.scope,sceneType:c.sceneType,kind:seen?'帮助内容':'帮助询问'}:null;
  }
  function answerProbe(user,input,cycles){const p=probe(user,cycles);if(!p||p.id!==input.id)fail('这次体验反馈已结束',409);for(const k of ['usefulness','timing','disruption'])if(input.skipped!==true&&(!Number.isInteger(input[k])||input[k]<1||input[k]>5))fail('请完成三项评分后保存；也可关闭本次反馈');return record(user,'experience_probe','once',{event:p,skipped:input.skipped===true,usefulness:input.usefulness??null,timing:input.timing??null,disruption:input.disruption??null,note:String(input.note||'').slice(0,600),instrumentStatus:'study_specific_pilot_items'});}
  function claimProbe(user,input,cycles){const p=probe(user,cycles);if(!p||p.id!==input.id)return {claimed:false};const resumed=Boolean(readRecord(user,'probe_display'));record(user,'probe_display','once',{event:p,receipt:'server_claim_before_display_not_exposure'});return {claimed:true,resumed,probe:p};}
  function phaseEffort(user,input={}){
    const run=get(user),stage=stages.stages.find(stage=>stage.id===input.stage);
    const item=instruments(run).phaseEffort?.find(item=>item.stage===stage?.id);
    if(!item)fail('这一阶段没有心理努力评分。',404);
    if(!rehearsal.is(run)&&!stages.completed(stage,db.getQuizResultsByUser(user)))fail('请先完成本阶段的检测。',409);
    if(input.value===undefined)return {item,receipt:readRecord(user,'phase_effort',stage.id)};
    const value=surveyAnswer(item,input.value);
    const old=readRecord(user,'phase_effort',stage.id);
    if(old)return {item,receipt:old};
    const receipt=record(user,'phase_effort',stage.id,{value,itemId:item.id,instrumentVersion:instruments(run).version});
    return {item,receipt};
  }
  function phaseClock(user,unitId){
    const run=get(user);
    if(!run||!(run.structuredStageGate||['learner-design-feedback-functions-r37','learner-design-feedback-functions-r38',VERSION].includes(run.studyVersion)))return null;
    const scope=String(unitId||'').replace(/-formative$/,'');
    const stage=stages.stages.find(stage=>stage.points.includes(scope));
    if(!stage||(!run.configuredAt&&!rehearsal.is(run)))return null;
    const opened=record(user,'phase_opened',stage.id,{unitId:scope});
    record(user,'point_opened',scope,{stage:stage.id});
    const ended=readRecord(user,'phase_completed',stage.id);
    const end=ended?Date.parse(ended.at):clock();
    return {stage:stage.id,elapsedSeconds:Math.max(0,Math.floor((end-Date.parse(opened.at))/1000)),ended:Boolean(ended)};
  }
  function phaseCompleted(user,unitId){
    const stage=stages.stages.find(stage=>stage.points.includes(String(unitId||'').replace(/-formative$/,'')));
    const run=get(user);
    if(!stage||!run||!(run.structuredStageGate||['learner-design-feedback-functions-r37','learner-design-feedback-functions-r38',VERSION].includes(run.studyVersion)))return;
    const results=db.getQuizResultsByUser(user);
    if(stages.completed(stage,results))record(user,'phase_completed',stage.id,{});
  }
  function surveyInstrument(run,stage){
    const override=run.teamSurveyInstrumentVersion||(stage==='baseline'&&run.teamBaselineInstrumentVersion);
    if(run.dataUse==='team_test'&&override){
      const version=requestRead(`team-survey:${override}`,()=>measureRegistry.forVersion(override));
      if(!version)fail('找不到这次内测的问卷版本。',409);
      return version;
    }
    return instruments(run);
  }
  function surveyItems(user,stage){
    const run=get(user);
    if(!run)fail('实验轮次不存在',404);
    const time={baseline:'前测前',final:'即时后测后',followup:'三天后主要测验完成后'}[stage];
    if(!time)fail('问卷阶段不存在');
    return surveyInstrument(run,stage).surveys.filter(q=>q.time===time&&
      (run.arm==='pending'?q.group==='A B C':q.group.split(' ').includes(run.arm))).map(({scoringGuide,...q})=>q);
  }
  // Historical nulls remain readable. New required answers cannot be skipped;
  // 'na' remains a distinct, substantive response where the item permits it.
  function surveyAnswer(q,v){
    if(q.unableToJudgeLabel&&v==='unknown')return v;
    if(q.allowNotApplicable&&v===(q.notApplicableValue||'na'))return v;
    if(q.type==='multi_choice'){
      if(!Array.isArray(v)||!v.length||v.length>(q.maxSelect??q.options.length)||new Set(v).size!==v.length||v.some(x=>!Number.isInteger(x)||x<1||x>q.options.length))fail('请为这道多选题选择答案。');
      const exclusive=v.find(x=>(q.exclusiveOptions||[]).includes(x));
      if(v.length>1&&exclusive)fail('请单独选择“'+q.options[exclusive-1]+'”。');
      return [...v].sort((a,b)=>a-b);
    }
    if(q.type==='text'){const text=typeof v==='string'?v.trim():'';if(text)return text.slice(0,1500);if(q.optional&&(v===undefined||v===''||v===null))return null;fail('请写下你的想法');}
    const max=q.type==='choice'?q.options.length:5;
    if(!Number.isInteger(v)||v<1||v>max)fail('请完成每一道必答题');
    return v;
  }
  function submitSurvey(user,stage,input){
    const run=get(user),items=surveyItems(user,stage),old=readRecord(user,'survey',stage);
    if(old)return old;
    const instrument=surveyInstrument(run,stage),instrumentVersion=instrument.version;
    if(input.instrumentVersion&&input.instrumentVersion!==instrumentVersion)fail('这份问卷已更新，请重新打开后继续填写。',409);
    if(stage==='final'&&!rehearsal.is(run)&&!db.getQuizResultsByUser(user).some(r=>r.phase==='post'))fail('请先完成后测',409);
    const answers={};
    for(const q of items){
      const skipped=q.showIf&&!(q.showIf.values||[q.showIf.value]).includes(input.answers?.[q.showIf.id]);
      answers[q.id]=skipped?null:surveyAnswer(q,input.answers?.[q.id]);
    }
    if(stage==='final'&&run.pendingConfiguration?.stage==='final')fail('请先保存学习回顾后的设置。',409);
    if(stage==='final'&&!rehearsal.is(run)&&!run.finalReviewAt)fail('请先回顾两阶段学习，再填写结束问卷',409);
    const result=record(user,'survey',stage,{instrumentVersion,...(stage==='baseline'&&instrumentVersion===scenarioBaselineVersion?{items}:{}),answers,subscales:stage==='final'?contract.scoreSurvey(answers,instrument.surveyGroups):null,sourceStatus:items.map(q=>({id:q.id,status:q.status,source:q.source})),note:String(input.note||'').slice(0,1000)});save({...run,[stage==='baseline'?'baselineAt':stage==='final'?'finalSurveyAt':'followupSurveyAt']:result.at});return result;
  }
  function structuredAnswers(data,input){
    const window=data.reviewWindow;
    if(!window)fail('请先打开这一轮回顾',409);
    const cutoff=window.secondsUntilCutoff===0;
    if(window.remainingSeconds>0&&!cutoff){
      const kind=window.timingPolicy===currentReviewTiming?'可见阅读':'阅读';
      throw Object.assign(new Error(`请先查看本阶段回顾（至少${kind} ${window.minimumSeconds} 秒，还需 ${window.remainingSeconds} 秒）。`),{status:409,code:'review_minimum_time'});
    }
    const raw=input.answers||{};
    const isCardReview=window?.timingPolicy===cardReviewTiming;
    const allowed=(key,value)=>data.reflection.questions[key].some(([id])=>id===value);
    const answers={
      point:data.reflection.points.includes(raw.point)?raw.point:null,
      moment:typeof raw.moment==='string'?raw.moment.trim().slice(0,500)||null:null,
      response:allowed('response',raw.response)?raw.response:null,
      later:allowed('later',raw.later)?raw.later:null
    };
    if(isCardReview){
      const focusAnchor=reviewFocusAnchors.has(input.focusAnchor)?input.focusAnchor:null;
      const {responseRequired,decisionRequired}=data.reflection;
      if(!decisionRequired&&responseRequired&&(input.decision||input.reason?.trim?.()))fail('本次回顾只需选择实际学习体验。');
      const choice=input.decision ?? (!responseRequired&&data.reflection.stage==='final'?'keep':null);
      if(choice && !['keep','change'].includes(choice))fail('请选择保留或调整设置。');
      const decision=decisionRequired?choice:null;
      const decisionMissing=decisionRequired&&!decision;
      const reason=decisionRequired&&typeof input.reason==='string'?input.reason.trim().slice(0,1000)||null:null;
      const visibleTiming=[currentReviewTiming,cardReviewTiming].includes(window.timingPolicy);
      const visibleSeconds=window.visibleSeconds??0;
      const minimumVisibleSeconds=window.minimumSeconds??0;
      const minimumVisibleMet=visibleSeconds>=minimumVisibleSeconds;
      if(responseRequired&&!focusAnchor)fail('请选择一条最贴近这段学习经历的描述。');
      if((responseRequired||!cutoff)&&decisionMissing)fail('请选择保持或调整设置。');
      if(responseRequired&&decisionRequired&&!reason)fail('请选择一个理由，或用自己的话说明。');
      const complete=minimumVisibleMet&&!decisionMissing;
      return {answers,...(focusAnchor&&{focusAnchor}),answersComplete:true,complete,decision,cutoff,cutoffBeforeMinimumVisible:visibleTiming&&cutoff&&!minimumVisibleMet,helpRoundsAvailable:data.run.linkedFeedback?reviewEvidence.rounds(data).filter(reviewEvidence.isReviewable).length:null,visibleSeconds,minimumVisibleSeconds,minimumVisibleMet,decisionStatus:decisionRequired?(decision||'missing_at_cutoff'):'not_applicable',missingReason:complete?null:'review_minimum_or_decision_required',reason,openedAt:window.openedAt,elapsedSeconds:window.maximumSeconds-window.secondsUntilCutoff,reviewVersion:window.timingPolicy};
    }
    const complete=Object.values(answers).every(Boolean);
    const requiresDecision=data.reflection.decisionRequired;
    const decision=requiresDecision?(['keep','change'].includes(input.decision)?input.decision:null):data.run.editable?null:'fixed';
    if(!cutoff&&!complete)fail('请完成三项回顾问题。');
    if(!cutoff&&requiresDecision&&!decision)fail('请选择保持或调整设置。');
    const decisionMissing=requiresDecision&&!decision;
    const visibleTiming=[currentReviewTiming,cardReviewTiming].includes(window.timingPolicy);
    const visibleSeconds=window.visibleSeconds??0;
    const minimumVisibleSeconds=window.minimumSeconds??0;
    const minimumVisibleMet=visibleSeconds>=minimumVisibleSeconds;
    const cutoffBeforeMinimumVisible=visibleTiming&&cutoff&&!minimumVisibleMet;
    return {answers,answersComplete:complete,complete:complete&&!decisionMissing,decision,cutoff,
      ...(visibleTiming?{visibleSeconds,minimumVisibleSeconds,minimumVisibleMet,cutoffBeforeMinimumVisible}:{}),
      decisionStatus:requiresDecision?(decision||'missing_at_cutoff'):'not_applicable',
      missingReason:!complete||decisionMissing?(cutoffBeforeMinimumVisible?'review_cutoff_before_minimum_visible':'review_time_limit'):null,
      reason:typeof input.reason==='string'?input.reason.trim().slice(0,1000)||null:null,
      openedAt:window.openedAt,elapsedSeconds:window.maximumSeconds-window.secondsUntilCutoff,
      helpRoundsAvailable:data.run.linkedFeedback?reviewEvidence.rounds(data).filter(reviewEvidence.isReviewable).length:null,
      reviewVersion:window.timingPolicy};
  }
  function completeReview(user,input,cycles){
    const existing=assertWritableRun(get(user));
    if(structuredReview(existing)){
      const final=input.stage==='final',kind=final?'final_review':'review';
      if(readRecord(user,kind,input.stage))return publicRun(existing);
      const data=review(user,cycles,{markOpened:false});
      if(input.stage!==data.reflection?.stage)fail('回顾阶段已更新，请重新打开。',409);
      const attention=readRecord(user,'review_attention',input.stage);
      const cutoff=[currentReviewTiming,cardReviewTiming].includes(data.reviewWindow?.timingPolicy)&&data.reviewWindow.secondsUntilCutoff===0;
      // Keep the timed draft for analysis. New rounds also require the student's
      // explicit submission, even if they came back after the reading window.
      const saved=cutoff&&!data.reflection.responseRequired?(attention?.cutoffDraft||null):null;
      const response=saved?{stage:input.stage,...saved,focusAnchor:saved.focusAnchor??input.focusAnchor}:input;
      const answer=structuredAnswers(data,response);
      const receipt=record(user,kind,input.stage,{snapshot:data,...answer});
      const pendingConfiguration=answer.decision==='change'?{windowKind:final?'final_review_configuration':'stage_review_configuration',stage:input.stage,openedAt:receipt.at}:null;
      const next=final?{finalReviewAt:receipt.at}:{reviewedStages:[...new Set([...(existing.reviewedStages||[]),input.stage])]};
      return publicRun(save({...existing,...next,pendingConfiguration}));
    }
    if(input.stage==='final'&&existing.finalReviewAt)return publicRun(existing);
    const opened=readRecord(user,'final_review_opened','final');
    const data=review(user,cycles,{markOpened:false});
    const experience={};for(const q of instruments(get(user)).reviewExperience||[])experience[q.id]=surveyAnswer(q,input.experience?.[q.id]);
    if(input.stage==='final'){
      if(!data.finalReview||!opened||data.pendingStage)fail('请先完成后测并打开两阶段回顾',409);
      const decision=data.run.editable?(input.decision??'keep'):'fixed';
      if(data.run.editable&&!['keep','change'].includes(decision))fail('请选择保留或调整设置。');
      const receipt=record(user,'final_review','final',{snapshot:data,decision,experience,reviewVersion:data.reviewFactsPolicy||'evidence-episodes-r29',openedAt:opened.at,acknowledged:true});
      return publicRun(save({...get(user),finalReviewAt:receipt.at,pendingConfiguration:receipt.decision==='change'?{windowKind:'final_review_configuration',stage:'final',openedAt:receipt.at}:null}));
    }
    if(!data.pendingStage)return publicRun(get(user));
    if(input.stage!==data.pendingStage.id)fail('回顾阶段已更新，请重新读取',409);
    if(data.run.editable&&!['keep','change'].includes(input.decision))fail('请选择保持或调整设置');
    if(data.reviewWindow?.remainingSeconds>0)throw Object.assign(new Error(`请先查看本阶段回顾（至少阅读 ${data.reviewWindow.minimumSeconds} 秒，还需 ${data.reviewWindow.remainingSeconds} 秒）。`),{status:409,code:'review_minimum_time'});
    const answers={};
    record(user,'review',input.stage,{snapshot:data,answers,experience,reviewVersion:data.reviewFactsPolicy||'evidence-episodes-r29',decision:data.run.editable?input.decision:'fixed',reason:data.run.editable?String(input.reason||'').slice(0,1000):null,instrumentStatus:'behavior_review_optional_comment'});
    const run=get(user);return publicRun(save({...run,reviewedStages:[...new Set([...(run.reviewedStages||[]),input.stage])],pendingConfiguration:data.run.editable&&input.decision==='change'?{stage:input.stage,openedAt:now()}:null}));
  }
  function judgmentState(user){const run=get(user),measures=run?instruments(run):null;if(!run)fail('实验轮次不存在',404);const attempt=readRecord(user,'configuration_judgment');const post=db.getQuizResultsByUser(user).filter(r=>r.phase==='post').map(r=>r.created_at).sort().at(-1);const unlockAt=post?new Date(Date.parse(post)+72*3600000).toISOString():null;const stages=rows("SELECT stage FROM proactive_outcome_attempts WHERE user_id=?",[user]).map(r=>r.stage);const eligible=Boolean(post&&clock()>=Date.parse(unlockAt)&&stages.includes('retention')&&stages.includes('transfer'));return {status:attempt?'submitted':run.activeJudgment?'active':eligible?'available':'locked',unlockAt,reason:'后测满72小时，并完成独立保持与迁移测量后开放。',draft:run.activeJudgment?.draft||{},outsidePractice:run.activeJudgment?.outsidePractice||'',revision:run.activeJudgment?.revision||0,items:eligible||run.activeJudgment?measures.configurationCases.map(({guide,...item})=>item):[],submittedAt:attempt?.at||null};}
  function judgment(user,input){const run=get(user),measures=instruments(run),state=judgmentState(user);if(input.action==='start'){if(state.status==='active')return state;if(state.status!=='available')fail(state.reason,409);save({...run,activeJudgment:{startedAt:now(),draft:{},revision:0}});return judgmentState(user);}if(state.status!=='active')fail('请先开始配置判断任务',409);const requestId=typeof input.requestId==='string'?input.requestId.slice(0,120):'';
    const requestSignature=JSON.stringify({revision:input.revision,answers:input.answers||{},outsidePractice:input.outsidePractice??null});
    if(input.action==='draft'&&requestId&&run.activeJudgment.lastRequest?.id===requestId){if(run.activeJudgment.lastRequest.signature!==requestSignature)fail('同一保存请求的内容不能改变',409);return state;}
    if(input.revision!==state.revision)fail('作答已在另一页面更新，请重新读取',409);
    const answers={};for(const q of measures.configurationCases){const value=input.answers?.[q.id];if(value!==undefined&&typeof value!=='string')fail('回答格式无效');answers[q.id]=String(value??run.activeJudgment.draft[q.id]??'').slice(0,3000);}
    if(input.action==='draft'){save({...run,activeJudgment:{...run.activeJudgment,draft:answers,outsidePractice:String(input.outsidePractice??run.activeJudgment.outsidePractice??'').slice(0,1000),revision:state.revision+1,lastRequest:requestId?{id:requestId,signature:requestSignature}:null}});return judgmentState(user);}
    if(input.action==='submit'){if(Object.values(answers).some(v=>!v.trim()))fail('请逐题回答，或填写“暂时无法判断”');record(user,'configuration_judgment','once',{instrumentVersion:measures.version,startedAt:run.activeJudgment.startedAt,answers,status:'pending_manual_rating',maxScore:36,score:null,outsidePractice:String(input.outsidePractice||'').slice(0,1000)});save({...run,activeJudgment:null});return judgmentState(user);}fail('任务操作无效');
  }
  function rateJudgment(input){
    const run=get(input.runId);if(!run)fail('学习轮次不存在',404);
    if(run.status==='withdrawn')fail('该参与者已退出研究，不进入评分',409);
    const measures=instruments(run),attempt=readRecord(input.runId,'configuration_judgment');if(!attempt)fail('作答记录不存在',404);if(!String(input.rater||'').trim())fail('请填写评分人编号');const scores={};for(const q of measures.configurationCases){const s=input.scores?.[q.id];if(!Array.isArray(s)||s.length!==3||s.some(n=>!Number.isInteger(n)||n<0||n>2))fail('每题三个评分点均须为0、1或2');scores[q.id]=s;}const rater=String(input.rater).slice(0,100);return record(input.runId,'judgment_rating',rater,{scores,total:Object.values(scores).flat().reduce((a,b)=>a+b,0),maxScore:36,rater,comment:String(input.comment||'').slice(0,2000),rubricVersion:measures.version});
  }
  function ratingCases({mode,fingerprint,purpose='adjudicate',rater=''}={}){
    const runs=new Map(rows('SELECT id,document FROM three_arm_runs').map(r=>[r.id,parse(r)]));
    const attempts=rows("SELECT run_id,document FROM three_arm_records WHERE kind='configuration_judgment'").filter(r=>{
      const run=runs.get(r.run_id);
      if(!run||run.status==='withdrawn')return false;
      if(mode&&!cohorts.matchesSource(run,mode,Boolean(teamTest.channel)))return false;
      if(fingerprint&&run.protocolFingerprint!==fingerprint)return false;
      return true;
    }).map(r=>{
      const allRatings=rows("SELECT document FROM three_arm_records WHERE run_id=? AND kind='judgment_rating'",[r.run_id]).map(parse);
      const raterCount=new Set(allRatings.map(x=>x.rater)).size;
      const ratings=purpose==='blind'?(rater?allRatings.filter(x=>x.rater===rater):[]):allRatings;
      const myRating=rater?allRatings.find(x=>x.rater===rater)||null:null;
      return {runId:r.run_id,...parse(r),raterCount,myRating,ratings};
    });
    return {instrument:measures,attempts};
  }
  function approveBaseline(input){const p=protocol();if(!String(input.reviewer||'').trim()||input.confirmed!==true)fail('请填写配置审阅人并确认');if(rows("SELECT id FROM three_arm_runs WHERE mode='formal' AND study_id=?",[p.id]).length)fail('已有正式参与者，不能修改本轮默认配置',409);const next={...p,teacherReview:{status:'approved',reviewer:String(input.reviewer).slice(0,100),at:now(),note:String(input.note||'').slice(0,600)}};sql().run('UPDATE three_arm_protocols SET document=? WHERE id=?',[JSON.stringify(next),p.id]);db.saveNow();return next;}
  function phaseHelpSummary(user){
    const second=stages.stages[1];
    const inStage=scope=>second.points.includes(scope);
    const rounds=helpRounds(user,supportHistory(user,[]),true).filter(round=>inStage(round.scope));
    const rowsByTime=db.getQuizResultsByUser(user).filter(row=>row.phase==='formative'&&inStage(row.unit_id.replace(/-formative$/,'')))
      .sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
    function nextAnswer(unit,after){
      return rowsByTime.find(row=>row.unit_id===unit&&Date.parse(row.created_at)>Date.parse(after||''));
    }
    function qualifiesHelp(unit,start,end){
      return rounds.some(round=>round.scope+'-formative'===unit&&[round.helpSeenAt,round.response==='accepted'?round.responseAt:null,round.initiator==='learner'?round.at:null]
        .some(at=>Date.parse(at)>Date.parse(start)&&Date.parse(at)<Date.parse(end)));
    }
    const wrongOpportunities=rowsByTime.filter(row=>correctValue(row)===false&&nextAnswer(row.unit_id,row.created_at));
    const declined=rounds.filter(round=>round.response==='declined'&&round.offerSeenAt&&nextAnswer(round.scope+'-formative',round.responseAt));
    const checks=rounds.filter(round=>round.response==='accepted'&&['correct','incorrect'].includes(round.check));
    const currentGen=db.currentLearningGeneration(user);
    const generationRows=hasCol('events','learning_generation')
      ? rows('SELECT type,payload,created_at,learning_generation FROM events WHERE user_id=? ORDER BY created_at',[user])
          .filter(row=>Number(row.learning_generation||1)===currentGen)
      : rows('SELECT type,payload,created_at FROM events WHERE user_id=? ORDER BY created_at',[user]);
    const reviewViews=generationRows.map(row=>{
      try{return {type:row.type,...JSON.parse(row.payload)};}catch{return {};}
    }).filter(event=>['study_review_episode_viewed','study_review_episode_selected'].includes(event.eventType||event.type));
    const logs=generationRows.map(row=>{
      try{return {at:Date.parse(row.created_at),...JSON.parse(row.payload)};}catch{return {};}
    });
    const requests=logs.filter(event=>event.eventType==='support_cycle_feedback'&&event.data?.feedback?.requestMore===true&&inStage(event.unitId));
    function learnerAttempt(event){
      if(!inStage(String(event.unitId||'').replace(/-formative$/,''))||!Number.isFinite(event.at))return false;
      const d=event.data||{},result=d.result||d;
      if(d.counts_as_student_evidence===false||result.counts_as_student_evidence===false
        ||['skipped','declined','cancelled'].includes(result.status))return false;
      const coursewareAttempt=['courseware_challenge_result','courseware_attempt_submitted'].includes(event.eventType);
      const provenance=[d.source,d.emission_source,d.actor,...(coursewareAttempt?[event.source]:[])].filter(Boolean).map(String);
      if(provenance.some(source=>/^(?:authored|agent|assistant|system|model|teacher|example|demonstration|playback)(?:[_ -]|$)/i.test(source)))return false;
      if(['proactive_verification_submitted','proactive_verification_completed'].includes(event.eventType)){
        return typeof result.isCorrect==='boolean'||typeof result.correct==='boolean'||['correct','incorrect'].includes(result.status);
      }
      if(event.eventType==='support_cycle_check_result'){
        return ['correct','incorrect'].includes(result.status)||typeof result.correct==='boolean';
      }
      if(event.eventType==='courseware_attempt_submitted'){
        const core=require('../app/shared/core-learning-task');
        return typeof core.verifyOriginalEvent(event.unitId,d,event.eventType)?.correct==='boolean';
      }
      if(event.eventType!=='courseware_challenge_result')return false;
      const submitted=Boolean(d.attempt_id||d.attemptId||d.event_id||d.eventId||Object.hasOwn(d,'response'));
      return submitted&&(typeof d.is_correct==='boolean'||typeof d.correct==='boolean'||typeof d.isCorrect==='boolean');
    }
    const attempts=[...rowsByTime.map(row=>Date.parse(row.created_at)),...logs.filter(event=>
      learnerAttempt(event)).map(event=>event.at)];
    const uninterrupted=requests.filter((request,i)=>i>0&&requests[i-1].data.cycleId===request.data.cycleId
      &&!attempts.some(at=>requests[i-1].at<at&&at<request.at)).length;
    const countEpisodes=type=>Object.fromEntries(['S1','final'].map(stage=>[stage,new Set(reviewViews
      .filter(event=>(event.eventType||event.type)===type).map(event=>event.data||event)
      .filter(value=>value.reviewStage===stage&&(type!=='study_review_episode_viewed'||value.exposureSource==='qualified_visible'))
      .map(value=>value.episodeId).filter(Boolean)).size]));
    return {
      laterIndependentOpportunity:wrongOpportunities.length,
      wrongWithoutHelpThenWrong:wrongOpportunities.filter(row=>{
        const next=nextAnswer(row.unit_id,row.created_at);
        return correctValue(next)===false&&!qualifiesHelp(row.unit_id,row.created_at,next.created_at);
      }).length,
      declinedWithLaterIndependentAnswer:declined.length,
      declinedThenCorrect:declined.filter(round=>correctValue(nextAnswer(round.scope+'-formative',round.responseAt))===true).length,
      checksAfterAccepted:checks.length,
      correctChecksAfterAccepted:checks.filter(round=>round.check==='correct').length,
      continuationRequests:requests.length,
      repeatedRequestsWithoutAttempt:uninterrupted,
      viewedByStage:countEpisodes('study_review_episode_viewed'),
      selectedByStage:countEpisodes('study_review_episode_selected')
    };
  }
  function exportData(){
    // A new release may not have a saved protocol yet. Create it before taking
    // the archive snapshot so the first export can resolve its current version.
    const currentProtocol=protocol();
    const allRuns=rows('SELECT document FROM three_arm_runs ORDER BY rowid').map(parse);
    const runs=allRuns.filter(researchEligible),ids=runs.map(r=>r.id),tables={};
    // Report attrition without returning the excluded participant's run ID,
    // answers, conversations or other learning records.
    const excluded=new Map();
    for(const run of allRuns.filter(r=>!researchEligible(r))){
      const key=JSON.stringify([run.mode,cohorts.forRun(run,Boolean(teamTest.channel)),run.protocolFingerprint,run.arm]);
      const summary=excluded.get(key)||{mode:run.mode,dataUse:cohorts.forRun(run,Boolean(teamTest.channel)),protocolFingerprint:run.protocolFingerprint,arm:run.arm,count:0};
      summary.count++;excluded.set(key,summary);
    }
    const withdrawnCounts=[...excluded.values()];
    for(const id of ids)supportRounds.hydrate(id);
    const existing=new Set(rows("SELECT name FROM sqlite_master WHERE type='table'").map(r=>r.name));
    for(const name of require('./study-data-tables')){
      if(existing.has(name))tables[name]=ids.length?rows(`SELECT * FROM ${name} WHERE user_id IN (${ids.map(()=>'?').join(',')})`,ids):[];
      if(name==='proactive_outcome_attempts'&&tables[name])tables[name]=tables[name].map(db.normalizeProactiveOutcomeAttempt);
    }
    const protocols=rows('SELECT document FROM three_arm_protocols ORDER BY rowid').map(parse),records=ids.length?rows(`SELECT run_id,kind,slot,document FROM three_arm_records WHERE run_id IN (${ids.map(()=>'?').join(',')}) AND kind NOT IN ('allocation','replay_private_seed')`,ids).map(r=>({...r,document:parse(r)})):[];
    const instrumentHistory=[...require('./assessments/three-arm-instrument-history.json'),...protocols.filter(p=>p.instruments).map(p=>({version:p.measuresVersion,protocolFingerprint:p.fingerprint,instrument:p.instruments}))];
    const instrumentsByVersion=Object.fromEntries([...new Set(instrumentHistory.map(x=>x.version))].map(version=>[version,instrumentHistory.filter(x=>x.version===version)]));
    const unavailableInstrumentVersions=[...new Set(records.map(r=>r.document?.instrumentVersion).filter(v=>v&&!instrumentsByVersion[v]))];
    const phaseHelpSummaries=runs.filter(run=>(run.structuredStageGate||run.studyVersion===VERSION)&&run.arm!=='pending').map(run=>({runId:run.id,...phaseHelpSummary(run.id)}));
    const mathInstrumentsByVersion=mathInstruments.exportInstruments();
    const bundle={version:VERSION,dataUse:teamTest.channel?'team_test':'study',phaseHelpSummaries,protocol:currentProtocol,protocols,instruments:measures,mathInstrumentsByVersion,delayedInstrumentsByVersion:mathInstruments.exportDelayed(mathInstrumentsByVersion),instrumentsByVersion,unavailableInstrumentVersions,runs,records,tables,withdrawnCounts,joinKey:'run.id = all learning tables user_id; filter formal mode and identical protocolFingerprint before analysis',instrumentJoin:'Use the frozen protocol instrument; for historical versions select the source hash matching run.runtimeManifest.files. Multiple historical definitions under one version remain distinct; never substitute current wording.'};
    return {...bundle,processMetrics:require('./three-arm-analysis').processExports(bundle),manifest:require('./three-arm-data-summary').build(bundle,now())};
  }
  function replay({mode='formal',fingerprint=protocol().fingerprint}={}){const seed=readRecord(VERSION,'replay_private_seed')||record(VERSION,'replay_private_seed','once',{value:crypto.randomBytes(32).toString('hex')});return require('./three-arm-replay').buildReplay(exportData(),{mode,protocolFingerprint:fingerprint,splitSalt:seed.value});}
  function rehearse(user,destination){const run=get(user);if(!rehearsal.is(run))fail('只在本地审核环境开放',403);return publicRun(save({...run,rehearsalDestination:String(destination).slice(0,80)}));}
  return {issueTeamParticipantInvite,issueConsentCode,claimRegistrationCode,registrationCodeForOwner,ownerForRegistrationCode,hasVerifiedRegistration,assignAfterPretest,rehearse,withdraw,get,resolve,resolveBound,startCurrentPreview,enroll,consentStatus,signConsent,consentRecords,orientation,completeOrientation,configurationTime,confirm,calibrate,firstLessonCalibrationRequired,editWindow,publicRun,record,readRecord,phaseEffort,phaseClock,phaseCompleted,review,reviewPulse,completeReview,probe,answerProbe,claimProbe,surveyItems,submitSurvey,judgmentState,judgment,rateJudgment,ratingCases,protects:user=>Boolean(get(user)?.activeJudgment),protocol,approveBaseline,exportData,replay};
}
module.exports={createStore,VERSION,ARMS,followupSchedule};
