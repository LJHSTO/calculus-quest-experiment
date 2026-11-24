'use strict';

const {kinds, inspect, rows, withSource} = require('./study-data-reader');
const {schemaLookup, summarizeMembers} = require('./team-invite-frequency');
const assessments = require('./assessments/functions-limits-registry');
const {mathSummary} = require('./three-arm-analysis');
const delayed = new Map(['r10','r11','r12','r28','r29','r31','r34'].map(release => {
  const bank = require('./assessments/functions-limits-delayed-' + release);
  return [bank.version, bank];
}));
const regulation = new Map(['r11','r28','r29','r31','r32','r34','r36','r37'].map(release => {
  const bank = require('./assessments/regulation-transfer-' + release);
  return [bank.version, bank];
}));
const phases = ['pre','post','formative','retention','transfer','regulation'];
const maxSelection = 150;
const error = (message,status) => Object.assign(new Error(message),{status});
const unknownActivity = () => ({lessonCount:null,opportunities:null,visibleInvites:null,directHints:null,ownChats:null,ownNeeds:null});
const progress = (answered=null,total=null) => ({answered,total,complete:answered===null||total===null?null:answered===total});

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
  const canGen=has('learning_state_versions','user_id','generation');
  const hasInvite=source.id==='sequence'&&source.team&&has('three_arm_wjx_codes','owner_id','data_use','team_invitation_arm');
  const runs=rows(db,`SELECT r.id AS runId,r.owner_id AS owner,r.arm,r.document,
    ${hasInvite?'c.team_invitation_arm':'NULL'} AS invitedArm,${canGen?'g.generation':'NULL'} AS generation
    FROM three_arm_runs r ${hasInvite?"LEFT JOIN three_arm_wjx_codes c ON r.mode='formal' AND c.owner_id=r.owner_id AND c.data_use='team_test'":''}
    ${canGen?'LEFT JOIN learning_state_versions g ON g.user_id=r.id':''} WHERE r.id IN (${marks})`,ids)
    .map(row=>{const doc=JSON.parse(row.document);return {...row,doc,status:doc.status,configured:doc.configuredAt,exposureSchema:doc.runtimeManifest?.exposureSchema};});
  const runMap=new Map(runs.map(r=>[r.runId,r]));
  const exposure=summarizeMembers(db,has,runs);
  const counts=new Map(runs.map((r,i)=>[r.runId,exposure[i].counts]));
  const hasQuiz=has('quiz_results','id','user_id','phase','question_id','response','unit_id');
  const quiz=hasQuiz?byId(rows(db,`SELECT * FROM quiz_results WHERE user_id IN (${marks}) AND phase IN ('pre','post','formative')`,ids),'user_id'):null;
  const mathFinal=hasQuiz&&has('three_arm_math_final_scores','record_id','document')?
    rows(db,`SELECT f.document FROM three_arm_math_final_scores f JOIN quiz_results q ON q.id=f.record_id WHERE q.user_id IN (${marks})`,ids).map(r=>JSON.parse(r.document)):[];
  const hasOutcomes=has('proactive_outcome_attempts','user_id','stage','instrument_version','response_json','submitted_at');
  const outcome=hasOutcomes?byId(rows(db,`SELECT user_id,stage,instrument_version,response_json,submitted_at,
    ${has('proactive_outcome_attempts','learning_generation')?'learning_generation':'NULL'} AS learning_generation
    FROM proactive_outcome_attempts WHERE user_id IN (${marks}) AND stage IN ('retention','transfer')`,ids),'user_id'):null;
  const hasSessions=has('regulation_transfer_sessions','run_id','document');
  // Only completion events and the frozen result are needed here. No open response or chat text leaves the worker.
  const sessions=hasSessions?new Map(rows(db,`SELECT run_id, json_extract(document,'$.instrumentVersion') AS version,
      json_extract(document,'$.events') AS events FROM regulation_transfer_sessions WHERE run_id IN (${marks})`,ids).map(r=>[r.run_id,r])):null;
  const finals=has('regulation_transfer_final_scores','run_id','document')?new Map(rows(db,`SELECT run_id,
    json_extract(document,'$.instrumentVersion') AS version,json_extract(document,'$.status') AS status,
    json_extract(document,'$.behaviorScore') AS value FROM regulation_transfer_final_scores WHERE run_id IN (${marks})`,ids).map(r=>[r.run_id,r])):new Map();

  for(const m of members) {
    const run=runMap.get(m.id), p=m.progress, doc=run.doc;
    m.activity=counts.get(m.id)||unknownActivity();
    const bank=assessments.forVersion(doc.assessmentVersion);
    const isCurrent=r=>run.generation===null||r.learning_generation===run.generation||r.learning_generation==null&&run.generation===1;
    const rowsHere=quiz?(quiz.get(m.id)||[]).filter(isCurrent):[];
    if(bank&&quiz) {
      for(const phase of ['pre','post']) {
        const form=doc.assessmentOrder?.[phase==='pre'?0:1];
        if(!['X','Y'].includes(form))continue;
        const items=bank.questions(phase,form), qids=new Set(items.map(q=>q.id));
        const responses=rowsHere.filter(r=>r.phase===phase),answered=new Set(responses.filter(r=>qids.has(r.question_id)&&answersPresent(r.response)).map(r=>r.question_id));
        p[phase]=progress(answered.size,items.length);
        if(!p[phase].complete||responses.length!==items.length)continue;
        const final=mathSummary({tables:{quiz_results:responses},mathRatings:{finalScores:mathFinal}}, {...doc,id:m.id},phase);
        const max=items.reduce((sum,q)=>sum+q.points,0);
        if(final.finalScoreState==='human_final_complete'&&Number.isFinite(final.finalTotal)&&final.finalTotal>=0&&final.finalTotal<=max)
          m.scores[phase]={value:final.finalTotal,max,scale:bank.version+'/'+form};
      }
      // For historical banks without registered formative item identities, leave coverage unknown.
      if(doc.assessmentVersion!==assessments.legacyVersion){
        const items=bank.ids.flatMap((id,i)=>assessments.formative(i,doc.assessmentVersion).map(q=>id+'-formative/'+q.id));
        const valid=new Set(items), answered=new Set(rowsHere.filter(q=>q.phase==='formative'&&answersPresent(q.response)).map(q=>q.unit_id+'/'+q.question_id).filter(id=>valid.has(id)));
        p.formative=progress(answered.size,valid.size);
      }
    }
    const later=delayed.get(doc.delayedVersion);
    if(later&&outcome)for(const phase of ['retention','transfer']){
      const attempts=(outcome.get(m.id)||[]).filter(r=>r.stage===phase&&isCurrent(r));
      const items=later[phase];
      if(!attempts.length)p[phase]=progress(0,items.length);
      else if(attempts.length===1&&attempts[0].instrument_version===later.version&&attempts[0].submitted_at){
        const answers=JSON.parse(attempts[0].response_json||'{}');
        p[phase]=progress(items.filter(q=>answersPresent(answers[q.id])).length,items.length);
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
  }
}
function selection({sources,cohort,keys:requested}) {
  const keys=validate({cohort,keys:requested});
  const selected=new Map(), found=new Map();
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
          key,id,participant,source,type,arm,session,stage,status,activity:unknownActivity(),
          progress:Object.fromEntries(phases.map(phase=>[phase,progress()])),scores:{pre:null,post:null,regulation:null}
        }));
        readStudy(db,names,source,summaries.filter(m=>m.type==='study'));
        for(const m of summaries)found.set(m.key,m);
      }finally{db.run('ROLLBACK');}
    });
  }
  const participants=keys.map(k=>found.get(k)),groups=[];
  for(const [arm,group] of groupBy(participants,m=>m.arm||'pending')){
    const observed=group.filter(m=>Number.isInteger(m.activity.visibleInvites)&&Number.isInteger(m.activity.directHints));
    const visible=observed.map(m=>m.activity.visibleInvites+m.activity.directHints);
    groups.push({arm,selected:group.length,study:group.filter(m=>m.type==='study').length,
      registration:group.filter(m=>m.type==='registration').length,pilot:group.filter(m=>m.type==='pilot').length,
      observed:observed.length,visibleTotal:visible.length?visible.reduce((a,b)=>a+b,0):null,seenStudents:visible.length?visible.filter(n=>n>0).length:null});
  }
  const counts={selected:participants.length,...Object.fromEntries(['study','registration','pilot'].map(t=>[t,participants.filter(m=>m.type===t).length]))};
  return {at:new Date().toISOString(),cohort,participants,groups,counts};
}
module.exports={selection,validate};
