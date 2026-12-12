'use strict';
const {withSource,rows}=require('./study-data-reader');
const stages=require('../app/shared/study-stages');
const scopes=new Set(stages.order);
const pointOf=value=>String(value||'').replace(/-formative$/,'');
const error=(message,status)=>Object.assign(new Error(message),{status});
const pageSize=25;

function frequencies({sources,code='',session='',page=0}) {
  const source=sources.find(s=>s.team&&s.id==='sequence');
  if(!source)throw error('顺序内测库尚未连接。',503);
  if(typeof code!=='string'||typeof session!=='string'||code.length>64||session.length>48
    ||!Number.isSafeInteger(page)||page<0||page>10000)throw error('请检查编号、场次或页码。',400);
  return withSource(source,(db,tables)=>{
    db.run('BEGIN');
    try{return readPage(db,tables,code.trim(),session.trim(),page);}
    finally{db.run('ROLLBACK');}
  });
}

function schemaLookup(db,tables) {
  const shapes=new Map();
  return function has(table,...columns) {
    if(!tables.has(table))return false;
    if(!shapes.has(table))shapes.set(table,new Set(rows(db,'PRAGMA table_info('+table+')').map(r=>r.name)));
    return columns.every(col=>shapes.get(table).has(col));
  };
}

function readPage(db,tables,code,session,page) {
  const has=schemaLookup(db,tables);
  if(!has('three_arm_wjx_codes','code','owner_id','session_id','data_use','verified_at')
      ||!has('three_arm_runs','id','owner_id','mode','arm','document'))throw error('这个内测库缺少按 CQ 编号核对的登记信息。',503);
  const gen=has('learning_state_versions','user_id','generation');
  const members=rows(db,`SELECT c.code,c.session_id AS session,c.owner_id AS owner,r.id AS runId,r.arm,
      ${has('three_arm_wjx_codes','team_invitation_arm')?'c.team_invitation_arm':'NULL'} AS invitedArm,
      json_extract(r.document,'$.runtimeManifest.exposureSchema') AS exposureSchema,
      json_extract(r.document,'$.configuredAt') AS configured,json_extract(r.document,'$.status') AS status,
      ${generationExpression(gen)} AS generation
    FROM three_arm_wjx_codes c LEFT JOIN three_arm_runs r ON r.owner_id=c.owner_id AND r.mode='formal'
    ${gen?'LEFT JOIN learning_state_versions g ON g.user_id=r.id':''}
    WHERE c.data_use='team_test' AND (?='' OR c.code=? COLLATE NOCASE) AND (?='' OR c.session_id=?)
    ORDER BY c.verified_at DESC,c.code,r.rowid DESC LIMIT ? OFFSET ?`,[code,code,session,session,pageSize+1,page*pageSize]);
  const hasMore=members.length>pageSize;
  return {at:new Date().toISOString(),page,pageSize,hasMore,participants:summarizeMembers(db,has,members.slice(0,pageSize))};
}

// The regular application creates a learner's first generation lazily.
function generationExpression(hasRegistry) {
  return hasRegistry?'CASE WHEN g.user_id IS NULL THEN 1 ELSE g.generation END':'NULL';
}

function readRuns(db,has,source,ids) {
  const canGen=has('learning_state_versions','user_id','generation');
  const hasInvite=source.id==='sequence'&&source.team&&has('three_arm_wjx_codes','owner_id','data_use','team_invitation_arm');
  const runs=rows(db,`SELECT r.id AS runId,r.owner_id AS owner,r.arm,r.document,
    ${hasInvite?'c.team_invitation_arm':'NULL'} AS invitedArm,${generationExpression(canGen)} AS generation
    FROM three_arm_runs r ${hasInvite?"LEFT JOIN three_arm_wjx_codes c ON r.mode='formal' AND c.owner_id=r.owner_id AND c.data_use='team_test'":''}
    ${canGen?'LEFT JOIN learning_state_versions g ON g.user_id=r.id':''} WHERE r.id IN (${ids.map(()=>'?').join(',')})`,ids);
  return runs.map(row=>{
    const doc=JSON.parse(row.document);
    return {...row,doc,status:doc.status,configured:doc.configuredAt,exposureSchema:doc.runtimeManifest?.exposureSchema};
  });
}

function visibilityEvidence(count=0, complete=false) {
  if(complete)return {status:'exact',count,seen:count>0};
  if(count>0)return {status:'at_least',count,seen:true};
  return {status:'unknown',count:null,seen:null};
}

function summarizeVisibility(members) {
  const summary={observed:0,seenStudents:null,visibleTotal:null,exact:0,partial:0,unknown:0,zero:0};
  for(const member of members){
    if(member.type==='registration')continue;
    const evidence=member.visibility;
    if(!evidence || evidence.seen===null){summary.unknown++;continue;}
    if(evidence.status==='exact')summary.exact++;
    else summary.partial++;
    summary.observed++;
    summary.seenStudents=(summary.seenStudents??0)+Number(evidence.seen);
    summary.visibleTotal=(summary.visibleTotal??0)+evidence.count;
    if(!evidence.seen)summary.zero++;
  }
  return summary;
}

function summarizeMembers(db,has,visible) {
  const samples=new Map();
  for(const m of visible)if(m.runId&&m.status!=='withdrawn'&&Number.isInteger(m.generation)){
    samples.set(m.runId,{m,offered:new Set(),invites:new Set(),direct:new Set(),visiblePoints:new Map(),self:new Set(),selfCycles:new Set(),lessons:new Set(),decisions:new Map(),unknownDelivery:false,unknownOrigin:false});
  }
  const ids=[...samples.keys()],marks=ids.map(()=>'?').join(',');
  const cycleOk=has('learner_support_cycles','user_id','id','generation','scope','payload_json');
  const decisionOk=has('proactive_decisions','id','user_id','scope_key','learning_generation','action','candidate_kind')
     &&has('proactive_interventions','user_id','decision_id','presentation');
  const eventOk=has('events','user_id','learning_generation','payload');
  const chatOk=has('learning_assistant_messages','id','user_id','learning_generation','unit_id','role','context_json','conversation_id','created_at');
  function each(list,read) {
    for(const v of list){
      const sample=samples.get(v.user_id);
      if(!sample||sample.m.generation!==v.generation||!scopes.has(pointOf(v.unit)))continue;
      sample.lessons.add(pointOf(v.unit));read(sample,v);
    }
  }
  if(ids.length&&cycleOk)each(rows(db,`SELECT user_id,id,generation,scope AS unit,
     json_extract(payload_json,'$.initiation') AS origin,json_extract(payload_json,'$.inquiry.decisionId') AS decisionId,
     json_extract(payload_json,'$.inquiry.exposure.at') AS seen
    FROM learner_support_cycles WHERE user_id IN (${marks})`,ids),(s,r)=>{
    if(r.origin==='agent_initiated_confirmation'){
      const key=r.decisionId||'cycle:'+r.id;s.offered.add(key);
      if(r.seen){s.invites.add(key);s.visiblePoints.set(key,pointOf(r.unit));}
      if(r.decisionId)s.decisions.set(r.decisionId,'invite');
    }else if(r.origin==='student_confirmed_need')s.selfCycles.add(r.id);
  });
  if(ids.length&&decisionOk)each(rows(db,`SELECT d.user_id,d.id,d.learning_generation AS generation,d.scope_key AS unit,d.action,d.candidate_kind,
    json_extract(i.presentation,'$.authority.level') AS authority FROM proactive_decisions d
    JOIN proactive_interventions i ON i.decision_id=d.id AND i.user_id=d.user_id WHERE d.user_id IN (${marks})`,ids),(s,r)=>{
    if(r.candidate_kind==='student_requested_alternative'){s.decisions.set(r.id,'requested');return;}
    s.offered.add(r.id);
    if(s.decisions.has(r.id))return;
    if(r.action==='review_mistake'||r.authority==='A1')s.decisions.set(r.id,'invite');
    else if(['A2','A3','A4','A5'].includes(r.authority))s.decisions.set(r.id,'direct');
    else s.unknownDelivery=true;
  });
  if(ids.length&&eventOk)each(rows(db,`SELECT user_id,learning_generation AS generation,json_extract(payload,'$.eventType') AS type,
    COALESCE(NULLIF(json_extract(payload,'$.data.scopeKey'),''),NULLIF(json_extract(payload,'$.unitId'),''),json_extract(payload,'$.data.unitId')) AS unit,
    json_extract(payload,'$.data.exposureKind') AS kind,json_extract(payload,'$.data.decisionId') AS decisionId,
    json_extract(payload,'$.data.qualifiedVisible') AS qualified FROM events WHERE user_id IN (${marks})
    AND COALESCE(json_extract(payload,'$.research.beforeFirstLessonCalibration'),0)=0
    AND json_extract(payload,'$.eventType') IN ('unit_enter','repeat_unit_enter','scene_entered','proactive_surface_visible')`,ids),(s,r)=>{
    if(r.type!=='proactive_surface_visible'||r.qualified!==1||!r.decisionId)return;
    const type=s.decisions.get(r.decisionId);
    if(type==='invite'&&r.kind==='offer'){s.invites.add(r.decisionId);s.visiblePoints.set(r.decisionId,pointOf(r.unit));}
    if(type==='direct'&&r.kind==='support_content'){s.direct.add(r.decisionId);s.visiblePoints.set(r.decisionId,pointOf(r.unit));}
    if(!type)s.unknownDelivery=true;
  });
  // Count the first learner turn for each conversation, unit and question. A
  // reply to an intervention and later turns on that same question stay together.
  if(ids.length&&chatOk){
    const encountered=new Map();
    each(rows(db,`SELECT user_id,id,learning_generation AS generation,unit_id AS unit,conversation_id,
      json_extract(context_json,'$.questionId') AS question,json_extract(context_json,'$.inputOrigin') AS origin,
      json_extract(context_json,'$.proactiveInterventionId') AS intervention,json_extract(context_json,'$.supportCycleId') AS supportCycle,json_extract(context_json,'$.proactivePrompt') AS hasPrompt
      FROM learning_assistant_messages WHERE role='user' AND user_id IN (${marks}) ORDER BY created_at,rowid`,ids),(s,r)=>{
      if(!encountered.has(r.user_id))encountered.set(r.user_id,new Set());
      const seen=encountered.get(r.user_id),key=JSON.stringify([r.conversation_id||r.id,r.unit,r.question||'']);
      if(seen.has(key))return;seen.add(key);
      if(r.intervention||r.supportCycle||r.hasPrompt||r.origin==='programmatic')return;
      if(['manual_submit','action_button','suggested_draft'].includes(r.origin))s.self.add(key);
      else s.unknownOrigin=true;
    });
  }
  return visible.map(m=>{
    const s=samples.get(m.runId);
    const result={code:m.code,session:m.session,arm:m.arm==='pending'?m.invitedArm||'':m.arm||m.invitedArm||'',stage:!m.owner?'未注册':!m.runId?'已注册，未进入':m.status==='withdrawn'?'已退出':!m.configured?'已进入，尚未开始课内学习':'已配置',counts:null,visibility:visibilityEvidence()};
    if(!s){if(m.configured&&m.status!=='withdrawn')result.stage='已配置，缺少轮次记录';return result;}
    if(!m.configured&&!s.lessons.size)return result;
    // Direct invitations originate in the release with qualified visibility
    // instrumentation. Earlier snapshots can supply positive evidence only.
    const known=Boolean(m.configured)&&(Boolean(m.invitedArm)||m.exposureSchema==='qualified-offer-and-direct-v1');
    const count=(set,available)=>set.size>0||known&&available&&s.lessons.size>0?set.size:null;
    const compatible=cycleOk&&decisionOk&&eventOk;
    if(s.lessons.size===0&&compatible&&chatOk){result.stage='已配置，尚无课内记录';return result;}
    result.stage=s.lessons.size?'已有课内记录':'课内日志缺失';
    const complete=known&&compatible&&!s.unknownDelivery;
    result.visibility=visibilityEvidence(s.visiblePoints.size,complete&&s.lessons.size>0);
    const byPoint={};
    for(const id of s.lessons)byPoint[id]=0;
    for(const id of s.visiblePoints.values())byPoint[id]++;
    result.lessonVisibility=Object.fromEntries(Object.entries(byPoint).map(([id,n])=>[id,visibilityEvidence(n,complete)]));
    result.counts={lessonCount:s.lessons.size||null,opportunities:count(s.offered,cycleOk&&decisionOk),visibleInvites:count(s.invites,compatible&&!s.unknownDelivery),
      directHints:count(s.direct,compatible&&!s.unknownDelivery),ownChats:count(s.self,chatOk&&!s.unknownOrigin),ownNeeds:count(s.selfCycles,cycleOk)};
    return result;
  });
}
module.exports={frequencies,schemaLookup,summarizeMembers,readRuns,visibilityEvidence,summarizeVisibility};
