'use strict';

const {kinds, inspect, rows, withSource} = require('./study-data-reader');
const {schemaLookup, summarizeMembers, readRuns, visibilityEvidence, summarizeVisibility} = require('./team-invite-frequency');
const assessments = require('./assessments/functions-limits-registry');
const {mathSummary} = require('./three-arm-analysis');
const evidence = require('./study-evidence');
const delivery=require('../app/shared/model-delivery-metrics');
const stages = require('../app/shared/study-stages');
const lessonOrder = stages.order || ['GH-01-K01','GH-01-K02','GH-01-K03','GH-02-K01','GH-02-K02','GH-02-K03'];
const lessonSet = new Set(lessonOrder);
const pointOf = value => String(value||'').replace(/-formative$/,'');
const safeJson = value => {try{return typeof value==='string'?JSON.parse(value||'{}'):value||{};}catch{return {};}};
const delayed = new Map(['r10','r11','r12','r28','r29','r31','r34','r50','r52'].map(release => {
  const bank = require('./assessments/functions-limits-delayed-' + release);
  return [bank.version, bank];
}));
const regulation = new Map(['r11','r28','r29','r31','r32','r34','r36','r37','r38','r48','r49','r50','r51','r52','r53','r54','r55'].map(release => {
  const bank = require('./assessments/regulation-transfer-' + release);
  return [bank.version, bank];
}));
const phases = ['pre','post','formative','retention','transfer','regulation'];
const maxSelection = 150;
const error = (message,status) => Object.assign(new Error(message),{status});
const unknownActivity = () => ({lessonCount:null,opportunities:null,visibleInvites:null,directHints:null,ownChats:null,ownNeeds:null});
const progress = (answered=null,total=null) => ({answered,total,complete:answered===null||total===null?null:answered===total});
const emptyStratum=()=>({runs:0,observed:0,seenStudents:0,offered:0,visible:0,baselineRecorded:0,lowTaskEfficacy:0,
  byLesson:lessonOrder.map(id=>({id,observed:0,seenStudents:0,offered:0,visible:0}))});

function emptyDashboard(){
  return {
    evidence:[],
    interventions:{
      eligibleRuns:0,
      invite:{offered:0,visible:0,accepted:0,declined:0,postponed:0,muted:0,retracted:0,unknownRuns:0},
      directCue:{offered:0,visible:0,cueClosed:0,followedUp:0,toolAuthorized:0,enrichmentOpened:0,unknownRuns:0}
    },
    sources:{
      byPurpose:{
        difficulty_support:{offered:0,visible:0},
        reflection_opportunity:{offered:0,visible:0},
        enrichment_opportunity:{offered:0,visible:0}
      },
      byLesson:lessonOrder.map(id=>({id,offered:0,visible:0,difficulty_support:0,reflection_opportunity:0,enrichment_opportunity:0})),
      byPretestStratum:{
        low0to3:emptyStratum(),
        high4to6:emptyStratum(),
        unscored:{runs:0}
      }
    },
    followups:{
      checks:{total:0,submitted:0,correct:0,incorrect:0,skipped:0},
      challenges:{opened:0,submitted:0,correct:0,incorrect:0,linkedToSupport:0}
    },
    modelQuality:{totalRequests:0,...Object.fromEntries(delivery.fields.map(key=>[key,0])),meanQueueMs:null,medianQueueMs:null,meanTotalMs:null,medianTotalMs:null,queueSamples:[],totalSamples:[]}
  };
}

function summarizeNumbers(values){
  const nums=values.filter(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0).sort((a,b)=>a-b);
  if(!nums.length)return {mean:null,median:null};
  const mean=Math.round(nums.reduce((a,b)=>a+b,0)/nums.length);
  const mid=Math.floor(nums.length/2);
  const median=nums.length%2?Math.round(nums[mid]):Math.round((nums[mid-1]+nums[mid])/2);
  return {mean,median,p95:Math.round(nums[Math.ceil(nums.length*.95)-1])};
}

function finalizeDashboard(dash){
  const qStats=summarizeNumbers(dash.modelQuality.queueSamples);
  const tStats=summarizeNumbers(dash.modelQuality.totalSamples);
  return {
    evidence:dash.evidence,
    interventions:dash.interventions,
    sources:dash.sources,
    followups:dash.followups,
    modelQuality:{
      totalRequests:dash.modelQuality.totalRequests,
      ...Object.fromEntries(delivery.fields.map(key=>[key,dash.modelQuality[key]])),
      queueTimingN:dash.modelQuality.queueSamples.length,totalTimingN:dash.modelQuality.totalSamples.length,
      meanQueueMs:qStats.mean,
      medianQueueMs:qStats.median,
      p95QueueMs:qStats.p95??null,
      p95TotalMs:tStats.p95??null,
      meanTotalMs:tStats.mean,
      medianTotalMs:tStats.median
    }
  };
}

function mergeDashboard(target,part){
  if(!part)return;
  target.evidence.push(...part.evidence);
  target.interventions.eligibleRuns+=part.interventions.eligibleRuns;
  for(const k of ['offered','visible','accepted','declined','postponed','muted','retracted','unknownRuns']){
    target.interventions.invite[k]+=part.interventions.invite[k];
  }
  for(const k of ['offered','visible','cueClosed','followedUp','toolAuthorized','enrichmentOpened','unknownRuns']){
    target.interventions.directCue[k]+=part.interventions.directCue[k];
  }
  for(const p of ['difficulty_support','reflection_opportunity','enrichment_opportunity']){
    target.sources.byPurpose[p].offered+=part.sources.byPurpose[p].offered;
    target.sources.byPurpose[p].visible+=part.sources.byPurpose[p].visible;
  }
  part.sources.byLesson.forEach((item,idx)=>{
    const dst=target.sources.byLesson[idx];
    dst.offered+=item.offered;dst.visible+=item.visible;
    dst.difficulty_support+=item.difficulty_support;
    dst.reflection_opportunity+=item.reflection_opportunity;
    dst.enrichment_opportunity+=item.enrichment_opportunity;
  });
  for(const stratum of ['low0to3','high4to6']){
    const to=target.sources.byPretestStratum[stratum],from=part.sources.byPretestStratum[stratum];
    for(const k of ['runs','observed','seenStudents','offered','visible','baselineRecorded','lowTaskEfficacy'])to[k]+=from[k];
    from.byLesson.forEach((point,index)=>{for(const k of ['observed','seenStudents','offered','visible'])to.byLesson[index][k]+=point[k];});
  }
  target.sources.byPretestStratum.unscored.runs+=part.sources.byPretestStratum.unscored.runs;
  for(const k of ['total','submitted','correct','incorrect','skipped'])target.followups.checks[k]+=part.followups.checks[k];
  for(const k of ['opened','submitted','correct','incorrect','linkedToSupport'])target.followups.challenges[k]+=part.followups.challenges[k];
  for(const k of ['totalRequests',...delivery.fields])target.modelQuality[k]+=part.modelQuality[k];
  target.modelQuality.queueSamples.push(...part.modelQuality.queueSamples);
  target.modelQuality.totalSamples.push(...part.modelQuality.totalSamples);
}

function recordModelOutcome(dash,record,attached){
  const kind=delivery.classify(record,attached),quality=dash.modelQuality;
  quality.totalRequests++;quality[kind]++;
  // Local guards and mock responses are not provider latency samples.
  const measured=['liveCompleted','courseGuard'].includes(kind)||['fallback','failed','cancelled'].includes(kind)
    &&(Number(record.attempts)>0||Number(record.executionMs)>0||Number(record.queueMs)>0);
  if(!measured)return;
  if(typeof record.queueMs==='number'&&Number.isFinite(record.queueMs)&&record.queueMs>=0)quality.queueSamples.push(record.queueMs);
  if(typeof record.totalMs==='number'&&Number.isFinite(record.totalMs)&&record.totalMs>=0)quality.totalSamples.push(record.totalMs);
}

function validate({cohort, keys}={}) {
  if(!kinds.includes(cohort)||!Array.isArray(keys)||!keys.length||keys.length>maxSelection
    || keys.some(k=>typeof k!=='string'||k.length>230||!/^[-\w]+\/(study|pilot|registration)\/[^/\s\x00-\x1f]+$/u.test(k))){
    throw error('请选择同一人员类别的 1–150 条有效记录。',400);
  }
  return [...new Set(keys)];
}

function answersPresent(value) {
  if(value===null||value===undefined)return false;
  return !['','""','null','[]','__skip__','skip','"__skip__"'].includes(String(value).trim());
}
function groupBy(list,key) {
  const result=new Map();
  for(const row of list){const id=key(row);if(!result.has(id))result.set(id,[]);result.get(id).push(row);}
  return result;
}
function byId(list,key){return groupBy(list,r=>r[key]);}

function readStudy(db, names, source, members) {
  if(!members.length)return;
  const has=schemaLookup(db,names);
  const ids=members.map(m=>m.id), marks=ids.map(()=>'?').join(',');
  const runs=readRuns(db,has,source,ids);
  const runMap=new Map(runs.map(r=>[r.runId,r]));
  const exposure=summarizeMembers(db,has,runs);
  const exposures=new Map(runs.map((r,i)=>[r.runId,exposure[i]]));
  const hasQuiz=has('quiz_results','id','user_id','phase','question_id','response','unit_id');
  const quiz=hasQuiz?byId(rows(db,`SELECT * FROM quiz_results WHERE user_id IN (${marks}) AND phase IN ('pre','post','formative')`,ids),'user_id'):null;
  const mathFinal=hasQuiz&&has('three_arm_math_final_scores','record_id','document')?
    rows(db,`SELECT f.document FROM three_arm_math_final_scores f JOIN quiz_results q ON q.id=f.record_id WHERE q.user_id IN (${marks})`,ids).map(r=>JSON.parse(r.document)):[];
  const hasOutcomes=has('proactive_outcome_attempts','user_id','stage','instrument_version','response_json','submitted_at');
  const outcome=hasOutcomes?byId(rows(db,`SELECT user_id,stage,instrument_version,response_json,submitted_at,
    ${has('proactive_outcome_attempts','score','score_complete','max_score')?'score,score_complete,max_score':'NULL AS score,NULL AS score_complete,NULL AS max_score'},
    ${has('proactive_outcome_attempts','learning_generation')?'learning_generation':'NULL'} AS learning_generation
    FROM proactive_outcome_attempts WHERE user_id IN (${marks}) AND stage IN ('retention','transfer')`,ids),'user_id'):null;
  const hasSessions=has('regulation_transfer_sessions','run_id','document');
  // Only completion events and the frozen result are needed here. No open response or chat text leaves the worker.
  const sessions=hasSessions?new Map(rows(db,`SELECT run_id, json_extract(document,'$.instrumentVersion') AS version,
      json_extract(document,'$.events') AS events FROM regulation_transfer_sessions WHERE run_id IN (${marks})`,ids).map(r=>[r.run_id,r])):null;
  const finals=has('regulation_transfer_final_scores','run_id','document')?new Map(rows(db,`SELECT run_id,
    json_extract(document,'$.instrumentVersion') AS version,json_extract(document,'$.status') AS status,
    json_extract(document,'$.behaviorScore') AS value FROM regulation_transfer_final_scores WHERE run_id IN (${marks})`,ids).map(r=>[r.run_id,r])):new Map();

  const dash=emptyDashboard();
  const protocols=new Map();
  if(has('three_arm_protocols','id','document')&&has('three_arm_runs','study_id')){
    for(const r of rows(db,`SELECT id,document FROM three_arm_protocols WHERE id IN
      (SELECT study_id FROM three_arm_runs WHERE id IN (${marks}))`,ids))protocols.set(r.id,safeJson(r.document));
  }
  const groups=new Map(),evidenceByRun=new Map(),activityByRun=new Map();
  for(const {runId,doc,arm} of runs){
    const protocol=protocols.get(doc.studyId);
    const key=JSON.stringify([doc.protocolFingerprint||runId,doc.teamRuntimeFingerprint||doc.previewRuntimeFingerprint,
      doc.teamSurveyInstrumentVersion,doc.teamBaselineInstrumentVersion,doc.assessmentVersion,doc.delayedVersion,doc.regulationVersion,arm]);
    if(!groups.has(key))groups.set(key,evidence.createGroup(source.id,doc,arm,protocol));
    const group=groups.get(key);
    group.n++;
    if(doc.configuredAt)group.configured++;
    evidenceByRun.set(runId,group);
    activityByRun.set(runId,evidence.activity());
  }
  dash.evidence=[...groups.values()];
  const settings=has('learner_preference_history','user_id','document')
    ?byId(rows(db,`SELECT user_id,document FROM learner_preference_history WHERE user_id IN (${marks})`,ids),'user_id'):new Map();
  const dialogueReceipts=new Map(),seenRequests=new Set(),seenRounds=new Set();
  if(has('learning_assistant_messages','user_id','learning_generation','role','context_json','provider')){
    for(const row of rows(db,`SELECT user_id,learning_generation AS generation,provider,context_json FROM learning_assistant_messages WHERE role='assistant' AND user_id IN (${marks})`,ids)){
      const run=runMap.get(row.user_id),context=safeJson(row.context_json);
      if(run&&Number.isInteger(run.generation)&&run.generation===row.generation&&context.requestId){
        dialogueReceipts.set(JSON.stringify([row.user_id,row.generation,context.requestId]),{provider:row.provider,modelAudit:context.modelAudit});
      }
    }
  }
  const byRunInterventions=new Map(ids.map(id=>[id,new Map()])),cyclesByRun=new Map(ids.map(id=>[id,new Map()]));
  const linkedEntry=(user,context={})=>{
    const entries=byRunInterventions.get(user);
    if(context.decisionId&&entries.has(context.decisionId))return entries.get(context.decisionId);
    return [...entries.values()].find(item=>context.interventionId&&item.interventionId===context.interventionId||context.cycleId&&item.cycleId===context.cycleId)||null;
  };
  const recordsByRun=new Map();
  if(has('three_arm_records','run_id','kind','slot','document')){
    for(const r of rows(db,`SELECT run_id,kind,slot,document FROM three_arm_records WHERE run_id IN (${marks})
      AND kind IN ('survey','function_orientation','first_lesson_calibration','review','final_review','phase_effort')`,ids)){
      if(!recordsByRun.has(r.run_id))recordsByRun.set(r.run_id,[]);
      recordsByRun.get(r.run_id).push({...r,document:safeJson(r.document)});
    }
  }
  const checkIds=new Set(), openChallengeIds=new Set(), submitChallengeIds=new Set();
  if(has('learner_support_cycles','user_id','id','generation','scope','payload_json')){
    for(const r of rows(db,`SELECT user_id,id,generation,scope,payload_json FROM learner_support_cycles WHERE user_id IN (${marks})`,ids)){
      const run=runMap.get(r.user_id),pt=pointOf(r.scope);
      if(!run||!Number.isInteger(run.generation)||run.generation!==r.generation||!lessonSet.has(pt))continue;
      const c=safeJson(r.payload_json);
      cyclesByRun.get(r.user_id).set(r.id,pt);
      if(c.checkResult){
        const cid=r.user_id+':cyc:'+(c.checkResult.checkId||r.id);
        if(!checkIds.has(cid)){
          checkIds.add(cid);dash.followups.checks.total++;
          const st=['skipped','declined','cancelled'].includes(c.checkResult.status)?'skipped':c.checkResult.correct===true?'correct':c.checkResult.correct===false?'incorrect':'skipped';
          if(st==='skipped')dash.followups.checks.skipped++;
          else{dash.followups.checks.submitted++;dash.followups.checks[st]++;}
        }
      }
      if(c.initiation!=='agent_initiated_confirmation')continue;
      const k=c.inquiry?.decisionId||'cycle:'+r.id;
      const purpose=['difficulty_support','reflection_opportunity','enrichment_opportunity'].includes(c.inquiry?.purpose)?c.inquiry.purpose:'difficulty_support';
      const accepted=Boolean(c.confirmedAt||(c.inquiry?.response&&c.inquiry.response!=='none'));
      const declined=!accepted&&(c.inquiry?.response==='none'||c.closeReason==='student_declined');
      const postponed=!accepted&&!declined&&(c.closeReason==='inquiry_postponed'||c.status==='postponed');
      const retracted=c.closeReason==='evidence_resolved';
      byRunInterventions.get(r.user_id).set(k,{branch:'invite',point:pt,purpose,cycleId:r.id,visible:Boolean(c.inquiry?.exposure?.at),accepted,declined,postponed,retracted,muted:c.closeReason==='student_or_protocol_disabled',cueClosed:false,followedUp:accepted,toolAuthorized:false,enrichmentOpened:false});
    }
  }
  const decisionsAvailable=has('proactive_decisions','id','user_id','scope_key','learning_generation','action','candidate_kind');
  if(decisionsAvailable){
    for(const row of rows(db,`SELECT user_id,learning_generation,scope_key,candidate_kind,action
      FROM proactive_decisions WHERE user_id IN (${marks})`,ids)){
      const run=runMap.get(row.user_id);
      if(!Number.isInteger(run?.generation)||run.generation!==row.learning_generation)continue;
      evidence.addDecision(evidenceByRun.get(row.user_id),pointOf(row.scope_key),row.candidate_kind,row.action);
    }
  }
  if(decisionsAvailable&&has('proactive_interventions','user_id','decision_id','presentation')){
    const hasRes=has('proactive_interventions','resolution','status');
    const hasIntId=has('proactive_interventions','id');
    for(const r of rows(db,`SELECT d.user_id,d.id,d.learning_generation AS generation,d.scope_key AS unit,d.action,d.candidate_kind,i.presentation${hasIntId?',i.id AS intervention_id':''}${hasRes?',i.resolution,i.status AS i_status':''} FROM proactive_decisions d JOIN proactive_interventions i ON i.decision_id=d.id AND i.user_id=d.user_id WHERE d.user_id IN (${marks})`,ids)){
      const run=runMap.get(r.user_id),pt=pointOf(r.unit);
      if(!run||!Number.isInteger(run.generation)||run.generation!==r.generation||!lessonSet.has(pt)||r.candidate_kind==='student_requested_alternative')continue;
      const auth=safeJson(r.presentation).authority?.level;
      const branch=(r.action==='review_mistake'||auth==='A1')?'invite':['A2','A3','A4','A5'].includes(auth)?'directCue':null;
      if(!branch)continue;
      const purpose=r.candidate_kind==='exploration_reflection'?'reflection_opportunity':r.candidate_kind==='mastery_enrichment'?'enrichment_opportunity':'difficulty_support';
      const m=byRunInterventions.get(r.user_id);
      const entry=m.get(r.id)||{branch,point:pt,purpose,interventionId:r.intervention_id||null,visible:false,accepted:false,declined:false,postponed:false,retracted:false,cueClosed:false,followedUp:false,toolAuthorized:false,enrichmentOpened:false};
      if(!m.has(r.id))m.set(r.id,entry);
      else if(r.intervention_id&&!entry.interventionId)entry.interventionId=r.intervention_id;
      if(hasRes){
        if(entry.branch==='invite'){
          if(r.resolution==='accepted')entry.accepted=true;
          else if(r.resolution==='dismissed')entry.declined=true;
          else if(['scope_muted','preference_off'].includes(r.resolution))entry.muted=true;
          else if(r.resolution==='snoozed')entry.postponed=true;
        }else{
          if(r.resolution==='cue_closed')entry.cueClosed=true;
          else if(r.resolution==='accepted')entry.followedUp=true;
        }
      }
    }
  }
  if(has('learning_assistant_messages','id','user_id','learning_generation','unit_id','role','context_json')){
    for(const r of rows(db,`SELECT user_id,learning_generation AS generation,context_json FROM learning_assistant_messages WHERE role='user' AND user_id IN (${marks})`,ids)){
      const run=runMap.get(r.user_id);if(!run||!Number.isInteger(run.generation)||run.generation!==r.generation)continue;
      const ctx=safeJson(r.context_json);
      const entry=linkedEntry(r.user_id,{decisionId:ctx.decisionId,interventionId:ctx.proactiveInterventionId,cycleId:ctx.supportCycleId});
      if(entry?.branch==='directCue')entry.followedUp=true;
    }
  }
  if(has('events','user_id','learning_generation','payload')){
    let idx=0;
    const ordered=has('events','created_at')?'user_id,created_at,rowid':'user_id,rowid';
    const eventRows=db.prepare(`SELECT user_id,learning_generation AS generation,payload FROM events WHERE user_id IN (${marks}) ORDER BY ${ordered}`);
    try{
    eventRows.bind(ids);
    while(eventRows.step()){
      const r=eventRows.getAsObject();
      idx++;
      const run=runMap.get(r.user_id);if(!run||!Number.isInteger(run.generation)||run.generation!==r.generation)continue;
      const p=safeJson(r.payload),d=p.data||{},type=p.eventType||'';
      evidence.observeEvent(activityByRun.get(r.user_id),p);
      if(p.research?.beforeFirstLessonCalibration)continue;
      const entry=linkedEntry(r.user_id,d);
      if(type==='proactive_surface_visible'&&[true,1].includes(d.qualifiedVisible)&&entry){
        if((entry.branch==='invite'&&d.exposureKind==='offer')||(entry.branch==='directCue'&&d.exposureKind==='support_content')){
          entry.visible=true;
        }
      }else if(['proactive_support_tool_authorized','support_cycle_tool_authorized'].includes(type)&&entry){
        entry.toolAuthorized=true;entry.followedUp=true;
      }else if(type==='support_enrichment_opened'||type==='core_extension_opened'){
        const context=d.origin_context||d.originContext||d;
        const linked=entry||linkedEntry(r.user_id,context);
        if(linked)linked.enrichmentOpened=true;
        const oid=r.user_id+':open:'+(context.decisionId||context.cycleId||p.unitId||idx);
        if(!openChallengeIds.has(oid)){openChallengeIds.add(oid);dash.followups.challenges.opened++;}
      }else if(type==='core_extension_submitted'){
        const sid=r.user_id+':ext:'+(d.attempt_id||d.event_id||p.unitId||idx);
        if(!submitChallengeIds.has(sid)){
          submitChallengeIds.add(sid);dash.followups.challenges.submitted++;
          if(d.is_correct===true)dash.followups.challenges.correct++;
          else if(d.is_correct===false)dash.followups.challenges.incorrect++;
          const ctx=d.origin_context||d.originContext;
          const linked=ctx&&linkedEntry(r.user_id,ctx),extensionPoint=pointOf(p.unitId||d.scope||d.unitId);
          if(linked?.point===extensionPoint||ctx?.cycleId&&cyclesByRun.get(r.user_id).get(ctx.cycleId)===extensionPoint)dash.followups.challenges.linkedToSupport++;
          if(linked?.point===extensionPoint&&linked.branch==='directCue'){linked.enrichmentOpened=true;linked.followedUp=true;}
        }
      }else if(type==='proactive_verification_submitted'){
        const cid=r.user_id+':pv:'+(d.checkId||d.interventionId||idx);
        if(!checkIds.has(cid)){
          checkIds.add(cid);dash.followups.checks.total++;dash.followups.checks.submitted++;
          if(d.isCorrect===true)dash.followups.checks.correct++;
          else if(d.isCorrect===false)dash.followups.checks.incorrect++;
        }
      }else if(type==='proactive_verification_declined'){
        const cid=r.user_id+':pv:'+(d.checkId||d.interventionId||idx);
        if(!checkIds.has(cid)){checkIds.add(cid);dash.followups.checks.total++;dash.followups.checks.skipped++;}
      }else if(type==='support_cycle_check_result'){
        const cid=r.user_id+':cyc:'+(d.checkId||d.cycleId||idx);
        if(!checkIds.has(cid)){
          checkIds.add(cid);dash.followups.checks.total++;
          const result=d.result||d,status=result.status||d.status;
          const st=['skipped','declined','cancelled'].includes(status)?'skipped':result.correct===true||result.isCorrect===true||status==='correct'?'correct':(result.correct===false||result.isCorrect===false||status==='incorrect'?'incorrect':'skipped');
          if(st==='skipped')dash.followups.checks.skipped++;
          else{dash.followups.checks.submitted++;dash.followups.checks[st]++;}
        }
      }else if(type==='assistant_request_finished'){
        const key=d.requestId?JSON.stringify([r.user_id,r.generation,d.requestId]):null;
        if(key&&seenRequests.has(key))continue;
        if(key)seenRequests.add(key);
        recordModelOutcome(dash,d,dialogueReceipts.get(key));
      }
    }}finally{eventRows.free();}
  }
  if(has('learner_support_rounds','user_id','document')){
    for(const r of rows(db,`SELECT user_id,document FROM learner_support_rounds WHERE user_id IN (${marks})`,ids)){
      const run=runMap.get(r.user_id),doc=safeJson(r.document),audit=doc.content?.audit;
      if(!run||!Number.isInteger(run.generation)||(doc.generation??1)!==run.generation||!audit)continue;
      const key=doc.id?JSON.stringify([r.user_id,doc.id]):doc.cycleId&&doc.round?JSON.stringify([r.user_id,doc.cycleId,doc.round]):null;
      if(key&&seenRounds.has(key))continue;
      if(key)seenRounds.add(key);
      recordModelOutcome(dash,delivery.fromSupportAudit(audit));
    }
  }

  const formItems=new Map();
  function questionsFor(bank,phase,form){
    if(!bank||!['X','Y'].includes(form))return [];
    const key=[bank.version,phase,form].join('/');
    if(!formItems.has(key))formItems.set(key,bank.questions(phase,form));
    return formItems.get(key);
  }
  for(const m of members) {
    const run=runMap.get(m.id), p=m.progress, doc=run.doc;
    const group=evidenceByRun.get(m.id),records=recordsByRun.get(m.id)||[];
    evidence.addSurveys(group,{...doc,arm:run.arm},protocols.get(doc.studyId),records);
    evidence.addSettings(group,(settings.get(m.id)||[]).map(row=>safeJson(row.document)));
    const current=exposures.get(m.id);
    m.activity=current.counts||unknownActivity();
    m.visibility=current.visibility;
    const bank=assessments.forVersion(doc.assessmentVersion);
    const isCurrent=r=>run.generation===null||r.learning_generation===run.generation||r.learning_generation==null&&run.generation===1;
    const rowsHere=quiz?(quiz.get(m.id)||[]).filter(isCurrent):[];
    const preForm=doc.assessmentOrder?.[0],preItems=questionsFor(bank,'pre',preForm);
    const objectiveMax=preItems.filter(q=>q.type!=='short_answer').reduce((sum,q)=>sum+(Number(q.points)||0),0),comparableObjective=objectiveMax===6;
    let preObjective=comparableObjective&&Number.isInteger(doc.allocatedObjectiveScore)&&doc.allocatedObjectiveScore>=0&&doc.allocatedObjectiveScore<=6?doc.allocatedObjectiveScore:null;
    if(bank&&quiz) {
      for(const phase of ['pre','post']) {
        const form=doc.assessmentOrder?.[phase==='pre'?0:1];
        if(!['X','Y'].includes(form))continue;
        const items=questionsFor(bank,phase,form), qids=new Set(items.map(q=>q.id));
        const responses=rowsHere.filter(r=>r.phase===phase),answered=new Set(responses.filter(r=>qids.has(r.question_id)&&answersPresent(r.response)).map(r=>r.question_id));
        p[phase]=progress(answered.size,items.length);
        const final=mathSummary({tables:{quiz_results:responses},mathRatings:{finalScores:mathFinal}}, {...doc,id:m.id},phase,
          (q,row,score,index)=>evidence.addQuestion(group,phase,form,q,row,score,index),items);
        if(phase==='pre'&&comparableObjective&&preObjective===null&&p[phase].complete&&
          Number.isInteger(final.objective)&&final.objective>=0&&final.objective<=6)preObjective=final.objective;
        if(!p[phase].complete||responses.length!==items.length)continue;
        const max=items.reduce((sum,q)=>sum+q.points,0);
        if(final.finalScoreState==='human_final_complete'&&Number.isFinite(final.finalTotal)&&final.finalTotal>=0&&final.finalTotal<=max)
          m.scores[phase]={value:final.finalTotal,max,scale:bank.version+'/'+form};
      }
      // For historical banks without registered formative item identities, leave coverage unknown.
      if(doc.assessmentVersion!==assessments.legacyVersion){
        const items=bank.ids.flatMap((id,i)=>assessments.formative(i,doc.assessmentVersion).map((q,index)=>{
          const matches=rowsHere.filter(r=>r.phase==='formative'&&r.unit_id===id+'-formative'&&r.question_id===q.id);
          const score=matches.length===1?evidence.formativeScore(q,matches[0]):null;
          evidence.addQuestion(group,'formative',id,q,matches[0],score,index);
          return id+'-formative/'+q.id;
        }));
        const valid=new Set(items), answered=new Set(rowsHere.filter(q=>q.phase==='formative'&&answersPresent(q.response)).map(q=>q.unit_id+'/'+q.question_id).filter(id=>valid.has(id)));
        p.formative=progress(answered.size,valid.size);
      }
    }
    const entries=[...byRunInterventions.get(m.id).values()];
    evidence.addActivity(group,activityByRun.get(m.id),entries);
    const hasActivity=Boolean(current.visibility.status!=='unknown'||entries.length);
    if(doc.configuredAt||(current.counts?.lessonCount||0)>0)dash.interventions.eligibleRuns++;
    if(current.visibility.status==='unknown'){
      dash.interventions.invite.unknownRuns++;
      dash.interventions.directCue.unknownRuns++;
    }
    let memberOffered=0,memberVisible=0;
    for(const item of entries){
      memberOffered++;if(item.visible)memberVisible++;
      if(item.branch==='invite'){
        dash.interventions.invite.offered++;
        if(item.visible)dash.interventions.invite.visible++;
        if(item.accepted)dash.interventions.invite.accepted++;
        if(item.declined)dash.interventions.invite.declined++;
        if(item.postponed)dash.interventions.invite.postponed++;
        if(item.muted)dash.interventions.invite.muted++;
        if(item.retracted)dash.interventions.invite.retracted++;
      }else{
        dash.interventions.directCue.offered++;
        if(item.visible)dash.interventions.directCue.visible++;
        if(item.cueClosed)dash.interventions.directCue.cueClosed++;
        if(item.followedUp)dash.interventions.directCue.followedUp++;
        if(item.toolAuthorized)dash.interventions.directCue.toolAuthorized++;
        if(item.enrichmentOpened)dash.interventions.directCue.enrichmentOpened++;
      }
      dash.sources.byPurpose[item.purpose].offered++;
      if(item.visible)dash.sources.byPurpose[item.purpose].visible++;
      const lRow=dash.sources.byLesson.find(x=>x.id===item.point);
      if(lRow){lRow.offered++;if(item.visible)lRow.visible++;lRow[item.purpose]++;}
    }
    if(Number.isInteger(preObjective)){
      const sKey=preObjective<=3?'low0to3':'high4to6';
      const st=dash.sources.byPretestStratum[sKey];
      st.runs++;st.offered+=memberOffered;st.visible+=memberVisible;
      if(typeof current.visibility.seen==='boolean'){st.observed++;if(current.visibility.seen)st.seenStudents++;}
      for(const point of st.byLesson){
        const seen=current.lessonVisibility?.[point.id]?.seen;
        if(typeof seen==='boolean'){point.observed++;if(seen)point.seenStudents++;}
        for(const e of entries)if(e.point===point.id){point.offered++;if(e.visible)point.visible++;}
      }
      const base=records.find(r=>r.kind==='survey'&&r.slot==='baseline')?.document.answers||{};
      const eff=[base.baseline_efficacy_rule,base.baseline_efficacy_nearby,base.baseline_efficacy_evidence].filter(v=>Number.isInteger(v)&&v>=1&&v<=5);
      if(eff.length===3){st.baselineRecorded++;if(eff.reduce((a,b)=>a+b,0)/3<=2)st.lowTaskEfficacy++;}
    }else if(hasActivity){
      dash.sources.byPretestStratum.unscored.runs++;
    }
    const later=delayed.get(doc.delayedVersion);
    if(later&&outcome)for(const phase of ['retention','transfer']){
      const attempts=(outcome.get(m.id)||[]).filter(r=>r.stage===phase&&isCurrent(r));
      const items=later[phase];
      if(!attempts.length)p[phase]=progress(0,items.length);
      else if(attempts.length===1&&attempts[0].instrument_version===later.version&&attempts[0].submitted_at){
        const answers=JSON.parse(attempts[0].response_json||'{}');
        p[phase]=progress(items.filter(q=>answersPresent(answers[q.id])).length,items.length);
        const result=attempts[0];
        if(p[phase].complete&&result.score_complete===1&&Number.isFinite(result.score)&&result.score>=0&&
          result.max_score===items.length&&result.score<=result.max_score){
          m.scores[phase]={value:result.score,max:result.max_score,scale:later.version+'/'+phase};
        }
      }
    }
    const instrument=regulation.get(doc.regulationVersion),session=sessions?.get(m.id);
    if(instrument&&sessions&&(!session||session.version===instrument.version)){
      const expected=instrument.taskOrder.filter(id=>instrument.publicTask(id).kind==='behavior');
      const events=session?JSON.parse(session.events||'[]'):[];
      const completed=new Set(events.filter(e=>e.type==='reflection_saved'&&expected.includes(e.taskId)).map(e=>e.taskId));
      p.regulation=progress(completed.size,expected.length);
      const frozen=finals.get(m.id);
      if(p.regulation.complete&&expected.length===2&&frozen?.version===instrument.version&&frozen.status==='human_frozen'&&Number.isFinite(frozen.value)&&frozen.value>=0&&frozen.value<=12)
        m.scores.regulation={value:frozen.value,max:12,scale:instrument.version+'/behavior_12'};
    }
    evidence.addOutcomes(group,m,doc,records,session);
  }
  return dash;
}
function selection({sources,cohort,keys:requested}) {
  const keys=validate({cohort,keys:requested});
  const selected=new Map(), found=new Map(), dash=emptyDashboard();
  for(const key of keys){const id=key.split('/')[0];if(!selected.has(id))selected.set(id,new Set());selected.get(id).add(key);}
  for(const [id,wanted] of selected){
    const source=sources.find(s=>s.id===id);
    if(!source||source.team&&cohort!=='team_test')throw error('当前类别下找不到所选记录。',404);
    withSource(source,(db,names)=>{
      db.run('BEGIN');
      try{
        const members=inspect(source,db,names,wanted).filter(m=>wanted.has(m.key)&&m.cohort===cohort);
        if(members.length!==wanted.size)throw error('有记录不属于当前人员类别，或已变更。请刷新后重新选择。',404);
        if(members.some(m=>m.status==='withdrawn'))throw error('所选记录包含已退出的参与者。请取消选择后重试。',409);
        const summaries=members.map(({key,id,participant,source,type,arm,session,stage,status})=>({
          key,id,participant,source,type,arm,session,stage,status,activity:unknownActivity(),visibility:visibilityEvidence(),
          progress:Object.fromEntries(phases.map(phase=>[phase,progress()])),scores:{pre:null,post:null,regulation:null}
        }));
        mergeDashboard(dash,readStudy(db,names,source,summaries.filter(m=>m.type==='study')));
        for(const m of summaries)found.set(m.key,m);
      }finally{db.run('ROLLBACK');}
    });
  }
  const participants=keys.map(k=>found.get(k)),groups=[];
  for(const [arm,group] of groupBy(participants,m=>m.arm||'pending')){
    groups.push({arm,selected:group.length,study:group.filter(m=>m.type==='study').length,
      registration:group.filter(m=>m.type==='registration').length,pilot:group.filter(m=>m.type==='pilot').length,
      ...summarizeVisibility(group)});
  }
  const counts={selected:participants.length,...Object.fromEntries(['study','registration','pilot'].map(t=>[t,participants.filter(m=>m.type===t).length]))};
  return {at:new Date().toISOString(),analysisVersions:require('./analysis-code-version').current(),cohort,participants,groups,counts,visibility:summarizeVisibility(participants),dashboard:finalizeDashboard(dash)};
}
module.exports={selection,validate};
