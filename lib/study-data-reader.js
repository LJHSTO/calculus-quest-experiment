'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const { openDatabase } = require('./native-sqlite');
const cohorts = require('./study-cohorts');
const {researchEligible}=require('./study-data-eligibility');
const learningTables = require('./study-data-tables');
const { includesRecord } = require('./pilot-replay');

const kinds = ['team_test','human_pilot','formal'];
const runTables = ['three_arm_records','regulation_transfer_sessions','regulation_transfer_ratings',
  'regulation_transfer_final_scores','three_arm_scenario_ratings','three_arm_scenario_final_scores'];
const mathTables = ['three_arm_math_ratings','three_arm_math_final_scores'];
const extraLearning = ['study_workbench_sessions','study_workbench_events','study_workbench_process','system_announcement_reads'];
const fault = (message,status=400) => Object.assign(new Error(message),{status});
const registrationId = ref => crypto.createHash('sha256').update(ref).digest('hex').slice(0,24);
function rows(db,query,params=[]) {
  const stmt=db.prepare(query);
  try { stmt.bind(params); const all=[]; while(stmt.step()) all.push(stmt.getAsObject()); return all; }
  finally { stmt.free(); }
}
function object(text) { return typeof text==='string' ? JSON.parse(text) : text; }
function recordedArms(value) {
  if(value==='random')return ['A','B','C'];
  const arms=Array.isArray(value)?value:typeof value==='string'?value.split(','):[];
  if(!arms.length||arms.some(arm=>!['A','B','C'].includes(arm)))return null;
  return ['A','B','C'].filter(arm=>arms.includes(arm));
}
function registrationArms(row) {
  return recordedArms(row?.allowed_arms||row?.team_invitation_arm);
}
function withSource(source,fn) {
  if (!source.file || !fs.existsSync(source.file)) throw fault('此数据源尚未连接。',503);
  const db=openDatabase(source.file,{readOnly:true,snapshot:source.snapshot===true});
  try {
    const names=new Set(rows(db,"SELECT name FROM sqlite_master WHERE type='table'").map(r=>r.name));
    return fn(db,names);
  } finally { db.close(); }
}
function inspect(source,db,names,wanted=null) {
  const members=[];
  const ids=type=>wanted?[...wanted].filter(key=>key.startsWith(source.id+'/'+type+'/')).map(key=>key.split('/')[2]):[];
  const studyIds=ids('study'),registrationIds=ids('registration'),pilotIds=ids('pilot');
  const clause=(column,list)=>wanted?' AND '+column+' IN ('+list.map(()=>'?').join(',')+')':'';
  const registrations=names.has('three_arm_wjx_codes')&&(!wanted||studyIds.length||registrationIds.length)
    ?rows(db,'SELECT * FROM three_arm_wjx_codes'):[];

  if (names.has('three_arm_runs')&&(!wanted||studyIds.length)) {
    const receipts=new Map(registrations.filter(row=>row.owner_id!=null).map(row=>[row.owner_id,row]));
    const phases=new Map();
    if(names.has('quiz_results')) for(const row of rows(db,'SELECT q.user_id,q.phase,COUNT(*) AS n FROM quiz_results q JOIN three_arm_runs r ON r.id=q.user_id WHERE 1=1'+clause('q.user_id',studyIds)+' GROUP BY q.user_id,q.phase',studyIds)) {
      if(!phases.has(row.user_id))phases.set(row.user_id,{});
      phases.get(row.user_id)[row.phase]=row.n;
    }
    const followups=names.has('three_arm_records')?new Set(rows(db,"SELECT run_id FROM three_arm_records WHERE kind='survey' AND slot='followup'"+clause('run_id',studyIds),studyIds).map(r=>r.run_id)):new Set();
    for(const r of rows(db,'SELECT id,owner_id,mode,arm,study_id,document FROM three_arm_runs WHERE 1=1'+clause('id',studyIds)+' ORDER BY rowid DESC',studyIds)) {
      const run=object(r.document), phase=phases.get(r.id)||{}, finished=followups.has(r.id);
      const cohort=cohorts.forRun({...run,mode:r.mode},source.team);
      if(!cohort)throw fault('有学习记录的用途需要核对。',409);
      let stage='已进入学习';
      if(run.status==='withdrawn')stage='已退出';
      else if(finished)stage='已完成随访';
      else if(run.finalSurveyAt)stage='等待随访';
      else if(phase.post)stage='已交后测';
      else if(run.configuredAt)stage='分组学习中';
      else if(phase.pre)stage='已交前测';
      else if(run.baselineAt)stage='已交学习前问卷';
      else stage='学习前问卷';
      const receipt=receipts.get(r.owner_id);
      const allowedArms=r.mode==='formal'?(recordedArms(run.allowedArms)||registrationArms(receipt)):null;
      members.push({id:r.id,key:source.id+'/study/'+r.id,source:source.id,protocol:r.study_id,cohort,
        participant:receipt?.code||r.id,arm:r.arm,allowedArms,session:run.sessionId||'',createdAt:run.createdAt,stage,
        status:run.status,pre:phase.pre||0,post:phase.post||0,type:'study'});
    }
  }
  if(names.has('three_arm_wjx_codes')&&(!wanted||registrationIds.length)) {
    const existing=names.has('three_arm_runs')?new Set(rows(db,"SELECT owner_id FROM three_arm_runs WHERE mode='formal'").map(r=>r.owner_id)):new Set();
    for(const r of registrations){
      if(existing.has(r.owner_id))continue;
      const id=registrationId(r.receipt_ref),cohort=source.team?'team_test':r.data_use||'formal';
      if(!kinds.includes(cohort))throw fault('报名记录的用途需要核对。',409);
      if(wanted&&!wanted.has(source.id+'/registration/'+id))continue;
      members.push({id,key:source.id+'/registration/'+id,source:source.id,cohort,participant:r.code,
        session:r.session_id||'',arm:'',allowedArms:registrationArms(r),createdAt:r.verified_at,stage:r.owner_id?'已注册待进入':'已发编号待注册',
        status:'registration',type:'registration',pre:null,post:null,consentVersion:r.consent_version});
    }
  }
  if(names.has('pilot_enrollments')&&names.has('pilot_versions')&&(!wanted||pilotIds.length)) {
    const versions=new Map(rows(db,"SELECT id,json_extract(document,'$.useMode') AS useMode,json_extract(document,'$.project') AS project FROM pilot_versions").map(r=>[r.id,r]));
    for(const r of rows(db,'SELECT id,version_id,document,status FROM pilot_enrollments WHERE 1=1'+clause('id',pilotIds)+' ORDER BY rowid DESC',pilotIds)) {
      const e=object(r.document),version=versions.get(r.version_id);
      if(!version)throw fault('一条预试登记缺少对应的方案。',409);
      members.push({id:r.id,key:source.id+'/pilot/'+r.id,type:'pilot',source:source.id,protocol:r.version_id,
        cohort:source.team||e.useMode==='internal_rehearsal'||version.useMode==='internal_rehearsal'?'team_test':'human_pilot',
        participant:e.participantCode||r.id,session:e.project||version.project,arm:e.arm||'',createdAt:e.consentAt||e.createdAt||'',
        stage:r.status==='withdrawn'||e.status==='withdrawn'?'已退出':r.status==='finished'?'已完成预试':e.stage||'预试进行中',status:e.status==='withdrawn'?'withdrawn':r.status,pre:null,post:null});
    }
  }
  return members;
}
function catalogue(sources) {
  const participants=[],status=[];
  for(const source of sources) {
    try { const result=withSource(source,(db,t)=>inspect(source,db,t));participants.push(...result);status.push({id:source.id,ok:true}); }
    catch(e){status.push({id:source.id,ok:false,message:e.status===409?e.message:'数据源未连接，暂不能读取。'});}
  }
  return {at:new Date().toISOString(),participants,sources:status};
}
function researchRows(db,names,id,missing) {
  const tables={};
  for(const name of [...learningTables,...extraLearning]) {
    if(!names.has(name)){missing.push(name);continue;}
    tables[name]=rows(db,'SELECT * FROM '+name+' WHERE user_id=?',[id]);
  }
  return tables;
}
function protocolSnapshots(db,names,tables) {
  const unique=(values)=>[...new Set(values.filter(Boolean))];
  const ids=unique(Object.values(tables).flatMap(table=>table.map(row=>row.experiment_id)));
  const workbenchIds=unique((tables.study_workbench_sessions||[]).map(row=>row.protocol_id));
  for(const [table,column,values] of [
    ['study_workbench_protocols','protocol_id',workbenchIds],
    ['proactive_protocol_snapshots','experiment_id',ids],
    ['proactive_experiment_runtime','experiment_id',ids],
    ['proactive_experiment_runtime_events','experiment_id',ids]
  ]) {
    if(names.has(table))tables[table]=values.flatMap(id=>rows(db,'SELECT * FROM '+table+' WHERE '+column+'=?',[id]));
  }
}
function threeArmPacket(db,names,member,teamDatabase=false) {
  const id=member.id,missing=[],tables=researchRows(db,names,id,missing);
  for(const name of runTables){
    if(!names.has(name)){missing.push(name);continue;}
    tables[name]=rows(db,'SELECT * FROM '+name+' WHERE run_id=?',[id]);
  }
  for(const name of mathTables) {
    if(!names.has(name)||!names.has('quiz_results')){missing.push(name);continue;}
    tables[name]=rows(db,'SELECT rating.* FROM '+name+' rating JOIN quiz_results q ON q.id=rating.record_id WHERE q.user_id=?',[id]);
  }
  if(names.has('three_arm_authenticated_ratings')){
    tables.three_arm_authenticated_ratings=rows(db,'SELECT rater_id,scope,run_id,record_id,response_digest,at FROM three_arm_authenticated_ratings WHERE run_id=?',[id]);
  }else{
    missing.push('three_arm_authenticated_ratings');
  }
  const run=object(rows(db,'SELECT document FROM three_arm_runs WHERE id=?',[id])[0].document);
  const consent=names.has('three_arm_consents')?rows(db,'SELECT document FROM three_arm_consents WHERE run_id=?',[id]).map(r=>{
    const c=object(r.document);return {version:c.document?.version||c.version,verifiedAt:c.verifiedAt,signedAt:c.signedAt,method:c.signatureMethod,receiptHash:c.receiptHash};
  }):[];
  protocolSnapshots(db,names,tables);
  const protocols=names.has('three_arm_protocols')?rows(db,'SELECT document FROM three_arm_protocols').map(r=>object(r.document)):[];
  const raterProvenance=require('./three-arm-rater-access').readSqliteRaterProvenance(
    (query,params=[])=>rows(db,query,params),
    names,
    {runs:[run],protocols,teamDatabase,cohort:member.cohort,protocolFingerprint:run.protocolFingerprint||'',runIds:new Set([id])}
  );
  return {run,consent,tables,unavailableTables:missing,raterProvenance};
}
function legacyPacket(db,names,member) {
  const row=rows(db,'SELECT user_id,generation,document FROM pilot_enrollments WHERE id=?',[member.id])[0],e=object(row.document);
  const enrollment={...e,generation:row.generation},missing=[],tables=researchRows(db,names,row.user_id,missing);
  for(const [name,data] of Object.entries(tables))tables[name]=data.filter(r=>includesRecord(enrollment,name,r));
  const lookup={pilot_events:'SELECT * FROM pilot_events WHERE enrollment_id=?',pilot_opportunities:'SELECT * FROM pilot_opportunities WHERE enrollment_id=?',
    pilot_answers:'SELECT a.* FROM pilot_answers a JOIN pilot_opportunities o ON o.id=a.opportunity_id WHERE o.enrollment_id=?',
    pilot_annotations:'SELECT a.* FROM pilot_annotations a JOIN pilot_opportunities o ON o.id=a.opportunity_id WHERE o.enrollment_id=?'};
  for(const [name,sql] of Object.entries(lookup)) {
    if(names.has(name))tables[name]=rows(db,sql,[member.id]);else missing.push(name);
  }
  protocolSnapshots(db,names,tables);
  return {enrollment,tables,unavailableTables:missing};
}
function protocolFor(db,kind,id) {
  const table=kind==='study'?'three_arm_protocols':'pilot_versions';
  const row=rows(db,'SELECT document FROM '+table+' WHERE id=?',[id])[0];
  if(!row)throw fault('记录缺少绑定的实验版本。',409);
  return object(row.document);
}
// Each participant is read in a short SQLite snapshot. Downloading a file never holds a lock on a live writer.
function* archive(sources,cohort,key='') {
  if(!kinds.includes(cohort))throw fault('请选择一种数据用途。');
  const needed=sources.filter(s=>(cohort==='team_test'||!s.team)&&(!key||key.split('/')[0]===s.id));
  if(!needed.length)throw fault('当前站点未连接这类数据。',503);
  const registry=needed.map(source=>({source,members:withSource(source,(d,t)=>inspect(source,d,t)).filter(r=>r.cohort===cohort&&(!key||r.key===key))}));
  if(key&&!registry.some(group=>group.members.length))throw fault('当前用途下找不到这条记录。',404);
  if(key&&registry.some(g=>g.members.some(r=>!researchEligible(r))))throw fault('这位参与者已退出，研究数据不进入导出。',409);
  const structure={format:'calculus-study-research-v1',cohort,exportedAt:new Date().toISOString(),
    includedSources:needed.map(s=>s.id),excludedWithdrawn:registry.flatMap(g=>g.members.filter(m=>!researchEligible(m)).map(()=>({source:g.source.id,cohort}))),
    analysisVersions:require('./analysis-code-version').current()};
  yield JSON.stringify(structure).slice(0,-1)+',"protocols":[';
  let prefix='';
  for(const {source,members} of registry){
    const seen=new Set();
    for(const m of members.filter(r=>researchEligible(r)&&r.type!=='registration')) {
      const k=m.type+'/'+m.protocol;if(seen.has(k))continue;seen.add(k);
      const protocol=withSource(source,d=>protocolFor(d,m.type,m.protocol));
      const math=m.type==='study'?require('./assessments/functions-limits-registry').exportInstruments()[protocol.assessmentVersion]:undefined;
      yield prefix+JSON.stringify({source:source.id,type:m.type,id:m.protocol,protocol,math});prefix=',';
    }
  }
  yield '],"participants":[';prefix='';
  for(const {source,members} of registry)for(const m of members) {
    if(!researchEligible(m))continue;
    if(m.type==='registration'){yield prefix+JSON.stringify({member:{...m,participant:m.id},registrationOnly:true});prefix=',';continue;}
    const packet=withSource(source,(db,names)=>{
      db.run('BEGIN');
      try{
        const latest=rows(db,m.type==='study'?'SELECT document FROM three_arm_runs WHERE id=?':'SELECT document FROM pilot_enrollments WHERE id=?',[m.id])[0];
        if(!latest||!researchEligible(object(latest.document)))throw fault('参与状态刚刚变化，请重新导出。',409);
        const result=m.type==='study'?threeArmPacket(db,names,m,Boolean(source.team)):legacyPacket(db,names,m);
        if(key&&m.type==='study'){
          const {schemaLookup,readRuns,summarizeMembers}=require('./team-invite-frequency');
          const has=schemaLookup(db,names),runs=readRuns(db,has,source,[m.id]);
          const evidence=summarizeMembers(db,has,runs)[0];
          result.courseEvidence={visibility:evidence.visibility,lessons:evidence.lessonVisibility||{},generation:runs[0].generation};
        }
        return result;
      }finally{db.run('ROLLBACK');}
    });
    yield prefix+JSON.stringify({member:m,readAt:new Date().toISOString(),...packet});prefix=',';
  }
  const raterProvenance={};
  for(const {source,members} of registry){
    const eligibleStudyIds=new Set(members.filter(r=>researchEligible(r)&&r.type==='study').map(r=>r.id));
    raterProvenance[source.id]=withSource(source,(db,names)=>{
      db.run('BEGIN');
      try{
        const allRuns=names.has('three_arm_runs')?rows(db,'SELECT document FROM three_arm_runs').map(r=>object(r.document)):[];
        const protocols=names.has('three_arm_protocols')?rows(db,'SELECT document FROM three_arm_protocols').map(r=>object(r.document)):[];
        return require('./three-arm-rater-access').readSqliteRaterProvenance(
          (query,params=[])=>rows(db,query,params),
          names,
          {runs:allRuns,protocols,teamDatabase:Boolean(source.team),cohort,runIds:(key||eligibleStudyIds.size>0)?eligibleStudyIds:null}
        );
      }finally{db.run('ROLLBACK');}
    });
  }
  yield '],"raterProvenance":'+JSON.stringify(raterProvenance)+'}';
}
module.exports={catalogue,archive,kinds,withSource,rows,inspect};
