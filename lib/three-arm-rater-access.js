'use strict';

// Restricted, protocol-bound human scoring.  Existing study stores remain
// authoritative for rubric validation, immutability and final score records.
const crypto=require('node:crypto');
const cohorts=require('./study-cohorts');
const { researchEligible }=require('./study-data-eligibility');
const hash=value=>crypto.createHash('sha256').update(String(value)).digest('hex');
const digest=value=>hash(JSON.stringify(value));
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const SCOPES=new Set(['math','regulation']);
const SOURCES=new Set(['preview','human_pilot','formal']);
const select=(value,keys)=>Object.fromEntries(keys.filter(key=>Object.hasOwn(value||{},key)).map(key=>[key,value[key]]));
const keyName=name=>String(name||'').normalize('NFKC').trim().toLowerCase();
const FIGURE=/^assets\/assessment\/[A-Za-z0-9_./-]+$/;

function questionView(q={}){
  return {...select(q,['question','prompt','text','referenceAnswer','points','maxScore','table']),
    ...(q.figure&&FIGURE.test(q.figure.src||'')?{figure:select(q.figure,['src','alt'])}:{}),
    ...(Array.isArray(q.options)?{options:q.options.map(o=>select(o,['value','label']))}:{}),
    ...(Array.isArray(q.rubric)?{rubric:q.rubric.map(r=>select(r,['criterion','points']))}:{})};
}
function snapshotView(s){
  if(!s)return null;
  const message=s.aiIntervention||s.aiDraft||s.aiFollowup;
  return {...select(s,['context','prompt','notice','evidencePrompt','inspectionPrompt','conclusionPrompt','verificationPrompt','reasonPrompt','newEvidence','currentSettings','dimensions']),
    ...(s.question?{question:typeof s.question==='string'?{prompt:s.question}:questionView(s.question)}:{}),
    ...(message?{companion:select(message,['speaker','modeBadge','settingPills','text'])}:{}),
    ...(Array.isArray(s.causalEpisode)?{causalEpisode:s.causalEpisode.map(card=>select(card,['step','badge','text']))}:{}),
    ...(s.evidenceSelection?{evidenceSelection:select(s.evidenceSelection,['type','minSelect','maxSelect'])}:{}),
    ...Object.fromEntries(['options','planChoices','evidence','inspectionConclusions','conclusions','decisions','evidenceOptions','verificationOptions','reasonOptions'].filter(k=>Array.isArray(s[k])).map(k=>[k,s[k].map(o=>select(o,['value','label']))]))};
}
const RESPONSE_FIELDS=['initialAnswer','initialReason','helpChoice','actionChoice','inspectionConclusion','checkAnswer','reflectionConclusion','reflectionDecision','reflectionReason','reflectionReasonChoice',
  'reflectionReasonPreset','reflectionReasonNote','reflectionReasonCustom','decisionReason','selfCheckAnswer','selfCheckReason','confidence',
  'actionNote','checkReason','inspections','choice','reason','reasonChoice','reasonPreset','reasonNote','reasonCustom','verification','configPlan','evidenceChoice','verificationChoice','skipped'];
const EVENT_FIELDS=['sequence','type','phase','key','choice','action','actionChoice','helpChoice','initialReason','plannedInspections','inspections','response','answer','reason','decision','reflectionDecision','level','kind','missingReason'];
function regulationView(packet){
  return packet.rubric.map(card=>{
    const automatic=(packet.automaticEvidence?.behavior||packet.automaticEvidence)?.[card.id];
    return {...select(card,['id','title','kind','guide','scoringProcedure','missingPolicy','scoringAnchors','observations']),
      criteria:card.criteria.map(c=>select(c,['id','label','levels'])),
      task:snapshotView(card.taskSnapshot),check:snapshotView(card.checkSnapshot),update:snapshotView(card.updateSnapshot),
      ...(card.supportSnapshot && {support:snapshotView(card.supportSnapshot)}),
      response:select(packet.responses?.[card.id],RESPONSE_FIELDS),
      events:(packet.events||[]).filter(e=>e.taskId===card.id).map(e=>select(e,EVENT_FIELDS)),
      receipts:(packet.receipts||[]).filter(r=>r.taskId===card.id).map(r=>({...select(r,['kind','phase','level','key']),visible:Boolean(r.visibleAt)})),
      ...(automatic?{automaticPoints:automatic.scores.slice(0,2)}:{})};
  });
}
function ratingView(value,kind){
  return value?select(value,kind==='math'?['scores','note']:['ratings']):null;
}
function safeParseJson(text){
  if(typeof text!=='string')return text&&typeof text==='object'?text:null;
  try{return JSON.parse(text);}catch{return null;}
}
function normalizePolicyCohort(value){
  const text=String(value||'').trim();
  if(!text)return '';
  return text==='team_test'?'preview':text;
}
function normalizeDataCohort(value){
  const text=String(value||'').trim();
  if(!text)return '';
  return text==='preview'?'team_test':text;
}
function safeScopesList(row){
  try{return JSON.parse(row?.scopes_json||'[]');}catch{return [];}
}
function receiptWithinCredentialWindow(cred,atIso){
  const atMs=Date.parse(atIso||'');
  if(!Number.isFinite(atMs))return false;
  if(cred.created_at){
    const createdMs=Date.parse(cred.created_at);
    if(Number.isFinite(createdMs)&&atMs<createdMs)return false;
  }
  if(cred.expires_at){
    const expiresMs=Date.parse(cred.expires_at);
    if(Number.isFinite(expiresMs)&&atMs>expiresMs)return false;
  }
  if(cred.revoked_at){
    const revokedMs=Date.parse(cred.revoked_at);
    if(Number.isFinite(revokedMs)&&atMs>revokedMs)return false;
  }
  return true;
}
function anonymizedCredential(row,clock=Date.now,grantsForRater=[]){
  const scopes=safeScopesList(row);
  const grantedScopes=[...new Set([...scopes,...grantsForRater.flatMap(safeScopesList)])];
  return {
    raterId:row.id,
    cohort:row.cohort,
    dataUse:normalizeDataCohort(row.cohort),
    fingerprint:row.fingerprint,
    scopes,
    grantedScopes,
    createdAt:row.created_at,
    expiresAt:row.expires_at,
    revokedAt:row.revoked_at||null,
    active:!row.revoked_at&&Date.parse(row.expires_at)>clock()
  };
}
function receiptAuthorizedByGrants(cred,grantsForRater=[],{policyCohort,fingerprint,scope,at}={}){
  const effectiveGrants=grantsForRater.length
    ?grantsForRater
    :[{
        cohort:cred.cohort,
        fingerprint:cred.fingerprint,
        scopes_json:cred.scopes_json,
        issued_at:cred.created_at,
        expires_at:cred.expires_at,
        revoked_at:cred.revoked_at
      }];
  return effectiveGrants.some((grant)=>{
    if(!grant||grant.cohort!==policyCohort||grant.fingerprint!==fingerprint)return false;
    if(!safeScopesList(grant).includes(scope))return false;
    return receiptWithinCredentialWindow({
      created_at:grant.issued_at||grant.created_at,
      expires_at:grant.expires_at,
      revoked_at:grant.revoked_at
    },at);
  });
}

function resolveScopeFilters({mode='',cohort='',teamDatabase=false}={}){
  const rawMode=String(mode||'').trim();
  const rawCohort=String(cohort||'').trim();
  if(rawMode&&!SOURCES.has(rawMode))fail('无效的流程类型筛选条件。',400);
  if(rawCohort&&!new Set(['formal','human_pilot','team_test','preview']).has(rawCohort))fail('无效的数据用途筛选条件。',400);
  const modeDataUse=rawMode?normalizeDataCohort(rawMode):'';
  const cohortDataUse=rawCohort?normalizeDataCohort(rawCohort):'';
  if(modeDataUse&&cohortDataUse&&modeDataUse!==cohortDataUse){
    fail('筛选条件中的流程类型与数据用途冲突。',400);
  }
  const targetDataUse=cohortDataUse||modeDataUse||'';
  return {
    targetDataUse,
    targetPolicyCohort:targetDataUse?normalizePolicyCohort(targetDataUse):''
  };
}
function safeScopesList(row){
  try{return JSON.parse(row?.scopes_json||'[]');}catch{return [];}
}
function verifyFinalRecordSource({item,finalRecord,independentRaterIds,persistedList,credMetaById}){
  if(!finalRecord||finalRecord.status!=='human_frozen')return false;
  if(item.scope==='math'){
    if(!item.responseDigest||finalRecord.responseFingerprint!==item.responseDigest)return false;
  }else if(item.instrumentVersion&&finalRecord.instrumentVersion!==item.instrumentVersion){
    return false;
  }
  const reviewer=String(finalRecord.reviewer||'').trim();
  if(!reviewer)return false;
  const reviewerKey=keyName(reviewer);
  for(const raterId of independentRaterIds){
    if(reviewer===raterId)return false;
    const cred=credMetaById.get(raterId);
    if(cred?.name_key&&reviewerKey===cred.name_key)return false;
  }
  if(!Array.isArray(finalRecord.sourceRaters))return false;
  const independentSet=new Set(independentRaterIds);
  const validSourceRaters=[...new Set(finalRecord.sourceRaters.filter((id)=>independentSet.has(id)))];
  if(validSourceRaters.length<2)return false;
  const currentPersisted=item.scope==='math'
    ?persistedList.filter((r)=>r.responseFingerprint===item.responseDigest)
    :persistedList;
  const persistedByRater=new Map(currentPersisted.map((r)=>[r.rater,r.rawDoc]));
  if(new Set(finalRecord.sourceRaters).size!==finalRecord.sourceRaters.length)return false;
  if(finalRecord.sourceRaters.length<currentPersisted.length)return false;
  if(finalRecord.sourceRaters.some((id)=>!persistedByRater.has(id)))return false;
  const sourceDocs=finalRecord.sourceRaters.map((id)=>persistedByRater.get(id)).filter(Boolean);
  if(sourceDocs.length<2||sourceDocs.length!==finalRecord.sourceRaters.length)return false;
  if(!finalRecord.sourceRatingsDigest||finalRecord.sourceRatingsDigest!==digest(sourceDocs))return false;
  return true;
}

/**
 * Builds anonymized, scope-filtered independent blind-rating provenance and
 * per-scope policy audit statuses across eligible (non-withdrawn) runs.
 */
function buildRaterProvenance({
  runs=[],
  protocols=[],
  credentials=[],
  grants=[],
  policies=[],
  receipts=[],
  mathItems=[],
  regulationItems=[],
  mathRatings=[],
  regulationRatings=[],
  teamDatabase=false,
  mode='',
  cohort='',
  protocolFingerprint='',
  runIds=null,
  clock=Date.now
}={}){
  const allowedRunIds=runIds?new Set(runIds):null;
  const {targetDataUse,targetPolicyCohort}=resolveScopeFilters({mode,cohort,teamDatabase});
  const filteredRuns=runs.filter((run)=>{
    if(!run||!researchEligible(run))return false;
    if(allowedRunIds&&!allowedRunIds.has(run.id))return false;
    const dataCohort=cohorts.forRun(run,teamDatabase);
    if(targetDataUse&&dataCohort!==targetDataUse)return false;
    if(mode&&!cohorts.matchesSource(run,mode,teamDatabase))return false;
    if(protocolFingerprint&&run.protocolFingerprint!==protocolFingerprint)return false;
    return true;
  });
  const eligibleRunIds=new Set(filteredRuns.map((run)=>run.id));
  const runById=new Map(filteredRuns.map((run)=>[run.id,run]));
  const targetPairs=new Map();
  const addPair=(policyCohort,fp)=>{
    if(!policyCohort||!fp)return;
    targetPairs.set(JSON.stringify([policyCohort,fp]),{policyCohort,fingerprint:fp});
  };
  for(const run of filteredRuns){
    addPair(normalizePolicyCohort(cohorts.forRun(run,teamDatabase)),run.protocolFingerprint);
  }
  const hasExplicitFilter=Boolean(mode||cohort||protocolFingerprint);
  if(!allowedRunIds){
    for(const row of [...policies,...credentials]){
      if(teamDatabase&&row.cohort!=='preview')continue;
      if(targetPolicyCohort&&row.cohort!==targetPolicyCohort)continue;
      if(protocolFingerprint&&row.fingerprint!==protocolFingerprint)continue;
      addPair(row.cohort,row.fingerprint);
    }
    if(hasExplicitFilter&&targetPolicyCohort&&protocolFingerprint&&(!teamDatabase||targetPolicyCohort==='preview')&&protocols.some((p)=>p&&p.fingerprint===protocolFingerprint)){
      addPair(targetPolicyCohort,protocolFingerprint);
    }
  }
  const matchesTargetPair=(policyCohort,fp)=>targetPairs.has(JSON.stringify([policyCohort,fp]));
  const scopedPolicies=policies
    .filter((row)=>matchesTargetPair(row.cohort,row.fingerprint))
    .map((row)=>({
      fingerprint:row.fingerprint,
      cohort:row.cohort,
      dataUse:normalizeDataCohort(row.cohort),
      scope:row.scope,
      activatedAt:row.activated_at
    }));
  const policyActivationMap=new Map(
    scopedPolicies.map((row)=>[JSON.stringify([row.fingerprint,row.cohort,row.scope]),row.activatedAt])
  );
  const scopedReceipts=receipts
    .filter((row)=>eligibleRunIds.has(row.run_id))
    .filter((row)=>{
      const run=runById.get(row.run_id);
      if(!run)return false;
      const runPolicyCohort=normalizePolicyCohort(cohorts.forRun(run,teamDatabase));
      return matchesTargetPair(runPolicyCohort,run.protocolFingerprint);
    })
    .map((row)=>({
      raterId:row.rater_id,
      scope:row.scope,
      runId:row.run_id,
      recordId:row.record_id||'',
      responseDigest:row.response_digest,
      at:row.at
    }));
  const scopedCredentials=credentials.filter(
    (row)=>matchesTargetPair(row.cohort,row.fingerprint)
  );
  const credMetaById=new Map(scopedCredentials.map((row)=>[row.id,row]));
  const grantsByRaterId=new Map();
  for(const grant of grants){
    if(!grant||!grant.rater_id)continue;
    if(!grantsByRaterId.has(grant.rater_id))grantsByRaterId.set(grant.rater_id,[]);
    grantsByRaterId.get(grant.rater_id).push(grant);
  }
  const persistedMathByRecord=new Map();
  for(const row of mathRatings){
    if(!row||!row.recordId||!row.rater)continue;
    if(!persistedMathByRecord.has(row.recordId))persistedMathByRecord.set(row.recordId,[]);
    persistedMathByRecord.get(row.recordId).push(row);
  }
  const persistedRegByRun=new Map();
  for(const row of regulationRatings){
    if(!row||!row.runId||!row.rater)continue;
    if(!persistedRegByRun.has(row.runId))persistedRegByRun.set(row.runId,[]);
    persistedRegByRun.get(row.runId).push(row);
  }
  const receiptsByItemKey=new Map();
  for(const r of scopedReceipts){
    const k=JSON.stringify([r.scope,r.runId,r.recordId]);
    if(!receiptsByItemKey.has(k))receiptsByItemKey.set(k,[]);
    receiptsByItemKey.get(k).push(r);
  }
  const itemAudits=[];
  const allItems=[
    ...mathItems.map((item)=>({
      scope:'math',runId:item.runId,recordId:item.recordId||'',
      responseDigest:item.responseDigest||'',instrumentVersion:item.instrumentVersion||'',
      finalized:Boolean(item.finalized||item.finalRecord),finalRecord:item.finalRecord||null
    })),
    ...regulationItems.map((item)=>({
      scope:'regulation',runId:item.runId,recordId:'',
      responseDigest:item.responseDigest||'',instrumentVersion:item.instrumentVersion||'',
      finalized:Boolean(item.finalized||item.finalRecord),finalRecord:item.finalRecord||null
    }))
  ];
  for(const item of allItems){
    const run=runById.get(item.runId);
    if(!run)continue;
    const dataCohort=cohorts.forRun(run,teamDatabase);
    const policyCohort=normalizePolicyCohort(dataCohort);
    const fp=run.protocolFingerprint||'';
    const activated=policyActivationMap.has(JSON.stringify([fp,policyCohort,item.scope]));
    const persistedList=item.scope==='math'
      ?(persistedMathByRecord.get(item.recordId)||[])
      :(persistedRegByRun.get(item.runId)||[]);
    const persistedByRater=new Map(persistedList.map((r)=>[r.rater,r]));
    const matchedReceipts=(receiptsByItemKey.get(JSON.stringify([item.scope,item.runId,item.recordId]))||[])
      .filter((r)=>{
        const cred=credMetaById.get(r.raterId);
        if(!cred)return false;
        const raterGrants=grantsByRaterId.get(r.raterId)||[];
        if(!receiptAuthorizedByGrants(cred,raterGrants,{policyCohort,fingerprint:fp,scope:item.scope,at:r.at}))return false;
        if(!item.responseDigest||r.responseDigest!==item.responseDigest)return false;
        const persisted=persistedByRater.get(r.raterId);
        if(!persisted)return false;
        if(item.scope==='math'&&persisted.responseFingerprint!==item.responseDigest)return false;
        if(item.scope==='regulation'&&item.instrumentVersion&&persisted.instrumentVersion&&persisted.instrumentVersion!==item.instrumentVersion)return false;
        return true;
      });
    const independentRaterIds=[...new Set(matchedReceipts.map((r)=>r.raterId))].sort();
    const finalizedVerified=activated
      ?verifyFinalRecordSource({item,finalRecord:item.finalRecord,independentRaterIds,persistedList,credMetaById})
      :Boolean(item.finalized);
    const policyStatus=!activated
      ?'legacy_unmanaged'
      :(independentRaterIds.length>=2&&finalizedVerified
        ?'credential_policy_completed'
        :'credential_policy_active_incomplete');
    itemAudits.push({
      runId:item.runId,
      cohort:dataCohort,
      raterCohort:policyCohort,
      protocolFingerprint:fp,
      scope:item.scope,
      recordId:item.recordId,
      policyActivated:activated,
      policyStatus,
      independentRaterIds,
      independentRaterCount:independentRaterIds.length,
      dualRated:independentRaterIds.length>=2,
      finalized:item.finalized,
      finalizedVerified
    });
  }
  const anonymizedRaters=scopedCredentials.map((row)=>anonymizedCredential(row,clock,grantsByRaterId.get(row.id)||[]));
  const scopeSummaries=[];
  for(const {policyCohort,fingerprint} of targetPairs.values()){
    for(const scope of SCOPES){
      const activatedAt=policyActivationMap.get(JSON.stringify([fingerprint,policyCohort,scope]))||null;
      const policyActivated=Boolean(activatedAt);
      const items=itemAudits.filter(
        (x)=>x.raterCohort===policyCohort&&x.protocolFingerprint===fingerprint&&x.scope===scope
      );
      const receiptsForScope=scopedReceipts.filter((r)=>{
        const run=runById.get(r.runId);
        return r.scope===scope&&run&&normalizePolicyCohort(cohorts.forRun(run,teamDatabase))===policyCohort
          &&(run.protocolFingerprint||'')===fingerprint;
      });
      const authorizedRaterCount=anonymizedRaters.filter(
        (r)=>r.cohort===policyCohort&&r.fingerprint===fingerprint&&r.grantedScopes.includes(scope)
      ).length;
      const requiredItems=items.length;
      const dualRatedItems=items.filter((x)=>x.dualRated).length;
      const finalizedItems=items.filter((x)=>(x.policyActivated?x.finalizedVerified:x.finalized)).length;
      const policyStatus=!policyActivated
        ?'legacy_unmanaged'
        :(requiredItems>0&&dualRatedItems===requiredItems&&finalizedItems===requiredItems
          ?'credential_policy_completed'
          :'credential_policy_active_incomplete');
      scopeSummaries.push({
        protocolFingerprint:fingerprint,
        cohort:normalizeDataCohort(policyCohort),
        raterCohort:policyCohort,
        scope,
        policyActivated,
        activatedAt,
        policyStatus,
        authorizedRaterCount,
        requiredItems,
        dualRatedItems,
        finalizedItems,
        authenticatedReceiptCount:receiptsForScope.length,
        distinctRatedRaters:new Set(receiptsForScope.map((r)=>r.raterId)).size
      });
    }
  }
  return {
    schemaVersion:1,
    anonymized:true,
    raters:anonymizedRaters,
    policies:scopedPolicies,
    authenticatedRatings:scopedReceipts,
    scopeSummaries,
    itemAudits
  };
}

function readSqliteRaterProvenance(queryRows,tableNames,{
  runs=[],
  protocols=[],
  teamDatabase=false,
  mode='',
  cohort='',
  protocolFingerprint='',
  runIds=null,
  clock=Date.now
}={}){
  const {responseFingerprint}=require('./study-math-rating');
  const {ratingPacketForRecord}=require('./regulation-transfer-session');
  const optional=(name,query,params=[])=>tableNames.has(name)?queryRows(query,params):[];
  const credentials=optional('three_arm_rater_access','SELECT * FROM three_arm_rater_access ORDER BY created_at DESC');
  const grants=optional('three_arm_rater_grants','SELECT * FROM three_arm_rater_grants ORDER BY issued_at ASC');
  const policies=optional('three_arm_rater_policy','SELECT * FROM three_arm_rater_policy ORDER BY activated_at DESC');
  const receipts=optional('three_arm_authenticated_ratings','SELECT rater_id,scope,run_id,record_id,response_digest,at FROM three_arm_authenticated_ratings ORDER BY at,rater_id,scope,run_id,record_id');
  const mathFinalByRecord=new Map();
  for(const row of optional('three_arm_math_final_scores','SELECT record_id,document FROM three_arm_math_final_scores')){
    const doc=safeParseJson(row.document);
    mathFinalByRecord.set(doc?.recordId||row.record_id,doc||{recordId:row.record_id,status:'human_frozen'});
  }
  const mathRatings=optional('three_arm_math_ratings','SELECT record_id,rater,document FROM three_arm_math_ratings ORDER BY rowid')
    .map((row)=>{
      const rawDoc=safeParseJson(row.document);
      return {
        recordId:rawDoc?.recordId||row.record_id,
        rater:rawDoc?.rater||row.rater,
        responseFingerprint:rawDoc?.responseFingerprint||'',
        rawDoc
      };
    })
    .filter((row)=>row.recordId&&row.rater);
  const regFinalByRun=new Map();
  for(const row of optional('regulation_transfer_final_scores','SELECT run_id,document FROM regulation_transfer_final_scores')){
    const doc=safeParseJson(row.document);
    regFinalByRun.set(doc?.runId||row.run_id,doc||{runId:row.run_id,status:'human_frozen'});
  }
  const regulationRatings=optional('regulation_transfer_ratings','SELECT run_id,rater,document FROM regulation_transfer_ratings ORDER BY rowid')
    .map((row)=>{
      const rawDoc=safeParseJson(row.document);
      return {
        runId:row.run_id,
        rater:rawDoc?.rater||row.rater,
        instrumentVersion:rawDoc?.instrumentVersion||'',
        rawDoc
      };
    })
    .filter((row)=>row.runId&&row.rater);
  const mathItems=[];
  if(tableNames.has('quiz_results')){
    const cols=new Set(queryRows('PRAGMA table_info(quiz_results)').map((c)=>c.name));
    if(cols.has('id')&&cols.has('user_id')&&cols.has('question_type')&&cols.has('phase')){
      const canDigest=cols.has('question_id')&&cols.has('learning_generation');
      for(const q of queryRows("SELECT * FROM quiz_results WHERE question_type='short_answer' AND phase IN ('pre','post')")){
        const finalRecord=mathFinalByRecord.get(q.id)||null;
        mathItems.push({
          runId:q.user_id,
          recordId:q.id,
          responseDigest:canDigest?responseFingerprint(q):'',
          finalized:Boolean(finalRecord),
          finalRecord
        });
      }
    }
  }
  const regulationItems=[];
  for(const row of optional('regulation_transfer_sessions','SELECT run_id,document FROM regulation_transfer_sessions')){
    const doc=safeParseJson(row.document);
    if(doc&&['submitted','expired'].includes(doc.status)){
      const packet=ratingPacketForRecord(row.run_id,doc);
      const finalRecord=regFinalByRun.get(row.run_id)||null;
      regulationItems.push({
        runId:row.run_id,
        recordId:'',
        responseDigest:packet?digest(packet):'',
        instrumentVersion:doc.instrumentVersion||'',
        finalized:Boolean(finalRecord),
        finalRecord
      });
    }
  }
  return buildRaterProvenance({
    runs,protocols,credentials,grants,policies,receipts,mathItems,regulationItems,mathRatings,regulationRatings,
    teamDatabase,mode,cohort,protocolFingerprint,runIds,clock
  });
}

function createStore({db,study,mathRatings,regulation,teamDatabase=false,clock=Date.now}){
  let initialized=false;
  function sql(){const d=db.getDbSync();if(!initialized){d.run(`
    CREATE TABLE IF NOT EXISTS three_arm_rater_access(
      id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL, fingerprint TEXT NOT NULL, cohort TEXT NOT NULL,
      scopes_json TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, blind_seed TEXT NOT NULL,
      created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT NOT NULL DEFAULT '',
      UNIQUE(fingerprint,cohort,name_key));
    CREATE TABLE IF NOT EXISTS three_arm_rater_grants(
      grant_id TEXT PRIMARY KEY, rater_id TEXT NOT NULL, fingerprint TEXT NOT NULL, cohort TEXT NOT NULL,
      scopes_json TEXT NOT NULL, issued_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS three_arm_rater_policy(
      fingerprint TEXT NOT NULL,cohort TEXT NOT NULL,scope TEXT NOT NULL,activated_at TEXT NOT NULL,
      PRIMARY KEY(fingerprint,cohort,scope));
    CREATE TABLE IF NOT EXISTS three_arm_authenticated_ratings(
      rater_id TEXT NOT NULL,scope TEXT NOT NULL,run_id TEXT NOT NULL,record_id TEXT NOT NULL,
      response_digest TEXT NOT NULL,at TEXT NOT NULL,
      PRIMARY KEY(rater_id,scope,run_id,record_id));
    INSERT OR IGNORE INTO three_arm_rater_grants
      SELECT 'legacy_'||id, id, fingerprint, cohort, scopes_json, created_at, expires_at, revoked_at
      FROM three_arm_rater_access
      WHERE id NOT IN (SELECT DISTINCT rater_id FROM three_arm_rater_grants);`);initialized=true;}return d;}
  function rows(query,params=[]){const s=sql().prepare(query);try{s.bind(params);const result=[];while(s.step())result.push(s.getAsObject());return result;}finally{s.free();}}
  const now=()=>new Date(clock()).toISOString();
  const hasTable=name=>Boolean(rows("SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name=?",[name]).length);
  const optionalRows=(name,query,params=[])=>hasTable(name)?rows(query,params):[];
  const scopeList=row=>JSON.parse(row.scopes_json);
  function protocolExists(fingerprint){study.protocol();return /^[a-f0-9]{64}$/.test(fingerprint)&&rows('SELECT document FROM three_arm_protocols').some(r=>JSON.parse(r.document).fingerprint===fingerprint);}
  function eligibleRuns(fingerprint,cohort,includeWithdrawn=false){
    return rows('SELECT document FROM three_arm_runs').map(r=>JSON.parse(r.document)).filter(run=>(includeWithdrawn||researchEligible(run))
      &&run.protocolFingerprint===fingerprint&&cohorts.matchesSource(run,cohort,teamDatabase));
  }
  function activePolicy(fingerprint,cohort,scope){return Boolean(rows('SELECT 1 AS present FROM three_arm_rater_policy WHERE fingerprint=? AND cohort=? AND scope=?',[fingerprint,cohort,scope]).length);}
  function hasLegacyRatings(fingerprint,cohort,scope){
    const ids=new Set(eligibleRuns(fingerprint,cohort,true).map(r=>r.id));
    if(scope==='math')return ['three_arm_math_ratings','three_arm_math_final_scores'].some(table=>optionalRows(table,`SELECT document FROM ${table}`).some(r=>ids.has(JSON.parse(r.document).runId)));
    return ['regulation_transfer_ratings','regulation_transfer_final_scores'].some(table=>optionalRows(table,`SELECT run_id FROM ${table}`).some(r=>ids.has(r.run_id)));
  }
  const publicCredential=row=>({id:row.id,name:row.name,cohort:row.cohort,fingerprint:row.fingerprint,scopes:scopeList(row),createdAt:row.created_at,expiresAt:row.expires_at,revokedAt:row.revoked_at,
    active:!row.revoked_at&&Date.parse(row.expires_at)>clock()});
  function list(){return {credentials:rows('SELECT * FROM three_arm_rater_access ORDER BY created_at DESC').map(publicCredential),policies:rows('SELECT * FROM three_arm_rater_policy ORDER BY activated_at DESC')};}
  function issue(input={}){
    const name=String(input.name||'').trim(),nameKey=keyName(name),fingerprint=String(input.fingerprint||''),cohort=String(input.cohort||'');
    const scopes=Array.isArray(input.scopes)?[...new Set(input.scopes)]:[];
    if(!nameKey||name.length>80||!SOURCES.has(cohort)||!scopes.length||scopes.some(s=>!SCOPES.has(s))||!protocolExists(fingerprint)
      ||(teamDatabase&&cohort!=='preview'))fail('请选择数据来源、冻结协议、评分范围并填写教师编号。');
    const old=rows('SELECT * FROM three_arm_rater_access WHERE fingerprint=? AND cohort=? AND name_key=?',[fingerprint,cohort,nameKey])[0];
    if(old&&!old.revoked_at&&Date.parse(old.expires_at)>clock())fail('该教师已有有效凭证；需要重新发放时，请先撤销。',409);
    for(const scope of scopes)if(!activePolicy(fingerprint,cohort,scope)&&hasLegacyRatings(fingerprint,cohort,scope))
      fail('这个协议、来源及评分类型已开始原有评分流程，请继续原流程，不切换评分规则。',409);
    const issuedAt=now();
    const token=crypto.randomBytes(32).toString('base64url'),id=old?.id||`rater_${crypto.randomUUID().replaceAll('-','')}`;
    const grantId=`grant_${crypto.randomUUID().replaceAll('-','')}`;
    const expiresAt=new Date(clock()+30*24*3600000).toISOString();
    const d=sql();d.run('BEGIN IMMEDIATE');try{
      for(const scope of scopes)d.run('INSERT OR IGNORE INTO three_arm_rater_policy VALUES(?,?,?,?)',[fingerprint,cohort,scope,issuedAt]);
      if(old)d.run("UPDATE three_arm_rater_access SET name=?,scopes_json=?,token_hash=?,expires_at=?,revoked_at='' WHERE id=?",[name,JSON.stringify(scopes),hash(token),expiresAt,id]);
      else d.run('INSERT INTO three_arm_rater_access VALUES(?,?,?,?,?,?,?,?,?,?,?)',[id,name,nameKey,fingerprint,cohort,JSON.stringify(scopes),hash(token),crypto.randomBytes(32).toString('hex'),issuedAt,expiresAt,'']);
      d.run('INSERT INTO three_arm_rater_grants VALUES(?,?,?,?,?,?,?,?)',[grantId,id,fingerprint,cohort,JSON.stringify(scopes),issuedAt,expiresAt,'']);
      d.run('COMMIT');db.saveNow();
    }catch(error){try{d.run('ROLLBACK');}catch{}throw error;}
    return {credential:publicCredential(rows('SELECT * FROM three_arm_rater_access WHERE id=?',[id])[0]),token};
  }
  function revoke(id){
    const row=rows('SELECT * FROM three_arm_rater_access WHERE id=?',[String(id||'')])[0];if(!row)fail('评分凭证不存在',404);
    const revokedAt=now();
    if(!row.revoked_at){
      const d=sql();d.run('BEGIN IMMEDIATE');try{
        d.run('UPDATE three_arm_rater_access SET revoked_at=? WHERE id=?',[revokedAt,row.id]);
        d.run("UPDATE three_arm_rater_grants SET revoked_at=? WHERE rater_id=? AND revoked_at=''",[revokedAt,row.id]);
        d.run('COMMIT');db.saveNow();
      }catch(error){try{d.run('ROLLBACK');}catch{}throw error;}
    }
    return publicCredential(rows('SELECT * FROM three_arm_rater_access WHERE id=?',[row.id])[0]);
  }
  function authenticate(token){
    const row=/^[A-Za-z0-9_-]{43}$/.test(String(token||''))?rows('SELECT * FROM three_arm_rater_access WHERE token_hash=?',[hash(token)])[0]:null;
    if(!row||row.revoked_at||Date.parse(row.expires_at)<=clock())fail('评分凭证无效或已撤销、过期。',403);
    return row;
  }
  function blindId(row,scope,runId,recordId){return crypto.createHmac('sha256',row.blind_seed).update(JSON.stringify([scope,runId,recordId])).digest('hex').slice(0,32);}
  function candidates(row){
    const runs=eligibleRuns(row.fingerprint,row.cohort),scopes=new Set(scopeList(row)),list=[];
    if(scopes.has('math'))for(const run of runs)for(const q of db.getQuizResultsByUser(run.id,500)){
      if(q.question_type==='short_answer'&&['pre','post'].includes(q.phase))list.push({scope:'math',runId:run.id,recordId:q.id});
    }
    if(scopes.has('regulation')){
      const eligible=new Set(runs.map(r=>r.id));
      for(const row of optionalRows('regulation_transfer_sessions','SELECT run_id,document FROM regulation_transfer_sessions')){
        if(eligible.has(row.run_id)&&['submitted','expired'].includes(JSON.parse(row.document).status))list.push({scope:'regulation',runId:row.run_id,recordId:''});
      }
    }
    return list.map(c=>({...c,blindId:blindId(row,c.scope,c.runId,c.recordId)}));
  }
  function privatePacket(row,c){
    if(c.scope==='math'){
      const p=mathRatings.packet(c.runId,c.recordId,{purpose:'blind',rater:row.id});
      return {packet:p,responseDigest:p.responseFingerprint,own:p.myRating,finalized:Boolean(p.final)};
    }
    const p=regulation.ratingPacket(c.runId);
    if(!['submitted','expired'].includes(p.status))fail('任务尚未完成',409);
    const own=optionalRows('regulation_transfer_ratings','SELECT document FROM regulation_transfer_ratings WHERE run_id=? AND rater=?',[c.runId,row.id])[0];
    const final=optionalRows('regulation_transfer_final_scores','SELECT run_id FROM regulation_transfer_final_scores WHERE run_id=?',[c.runId])[0];
    return {packet:p,responseDigest:digest(p),own:own?JSON.parse(own.document):null,finalized:Boolean(final)};
  }
  function queue(token){
    const row=authenticate(token),items=[];
    for(const c of candidates(row)){
      try{const p=privatePacket(row,c);items.push({blindId:c.blindId,scope:c.scope,status:p.own?'saved':p.finalized?'closed':'pending'});}catch(error){if(![404,409].includes(error.status))throw error;}
    }
    return {rater:row.name,items:items.sort((a,b)=>a.blindId.localeCompare(b.blindId))};
  }
  function resolve(row,id){const c=candidates(row).find(c=>c.blindId===id);if(!c)fail('没有找到该评分任务。',404);return c;}
  function packet(token,id){
    const row=authenticate(token),c=resolve(row,id),p=privatePacket(row,c),base={blindId:c.blindId,scope:c.scope,responseFingerprint:p.responseDigest,status:p.own?'saved':p.finalized?'closed':'pending',myRating:ratingView(p.own,c.scope)};
    if(c.scope==='math')return {...base,question:questionView(p.packet.question),response:p.packet.response};
    return {...base,tasks:regulationView(p.packet)};
  }
  function submit(token,input={}){
    const row=authenticate(token),c=resolve(row,String(input.blindId||'')),p=privatePacket(row,c);
    if(p.finalized&&!p.own)fail('此任务已经结束评分。',409);
    if(input.responseFingerprint!==p.responseDigest)fail('材料已更新，请刷新后重新核对。',409);
    if(Object.hasOwn(input,'rater')||Object.hasOwn(input,'runId')||Object.hasOwn(input,'purpose')||Object.hasOwn(input,'recordId'))fail('评分身份由凭证确定。');
    const record=c.scope==='math'?mathRatings.rate({runId:c.runId,recordId:c.recordId,rater:row.id,responseFingerprint:p.responseDigest,scores:input.scores,note:input.note||''}):regulation.rate(c.runId,{rater:row.id,scores:input.scores});
    // Store-side validation and immutability run first. Replaying an identical
    // authenticated submission safely repairs a receipt after an interrupted save.
    sql().run('INSERT OR IGNORE INTO three_arm_authenticated_ratings VALUES(?,?,?,?,?,?)',[row.id,c.scope,c.runId,c.recordId,p.responseDigest,now()]);db.saveNow();
    return {blindId:c.blindId,scope:c.scope,status:'saved',myRating:ratingView(record,c.scope)};
  }
  function runPolicy(runId,scope){const run=study.get(runId);if(!run)return null;const cohort=cohorts.forRun(run,teamDatabase),source=cohort==='team_test'?'preview':cohort;
    return source&&activePolicy(run.protocolFingerprint,source,scope)?{fingerprint:run.protocolFingerprint,cohort:source}:null;}
  function assertAdminRating(input,scope){
    if(String(input.rater||'').startsWith('rater_')||runPolicy(input.runId,scope))fail('此范围采用独立教师评分凭证，请从教师评分入口提交。',403);
  }
  function assertAdminFinalize(input,scope){
    const policy=runPolicy(input.runId,scope);if(!policy)return;
    const recordId=scope==='math'?input.recordId:'';
    const current=scope==='math'?mathRatings.packet(input.runId,recordId):regulation.ratingPacket(input.runId);
    const responseDigest=scope==='math'?current.responseFingerprint:digest(current);
    const raters=rows(`SELECT a.rater_id,a.at,c.* FROM three_arm_authenticated_ratings a
      JOIN three_arm_rater_access c ON c.id=a.rater_id
      WHERE a.scope=? AND a.run_id=? AND a.record_id=? AND a.response_digest=? AND c.fingerprint=? AND c.cohort=?`,[scope,input.runId,recordId,responseDigest,policy.fingerprint,policy.cohort]);
    const grants=optionalRows('three_arm_rater_grants','SELECT * FROM three_arm_rater_grants ORDER BY issued_at ASC');
    const grantsByRater=new Map();
    for(const g of grants){if(!grantsByRater.has(g.rater_id))grantsByRater.set(g.rater_id,[]);grantsByRater.get(g.rater_id).push(g);}
    const persisted=scope==='math'?new Set(current.ratings.map(r=>r.rater)):new Set(optionalRows('regulation_transfer_ratings','SELECT rater FROM regulation_transfer_ratings WHERE run_id=?',[input.runId]).map(r=>r.rater));
    const seen=new Map();
    for(const r of raters){
      if(!persisted.has(r.rater_id))continue;
      if(!receiptAuthorizedByGrants(r,grantsByRater.get(r.rater_id)||[],{policyCohort:policy.cohort,fingerprint:policy.fingerprint,scope,at:r.at}))continue;
      if(!seen.has(r.rater_id))seen.set(r.rater_id,r);
    }
    const valid=[...seen.values()];
    if(valid.length<2)fail('请等待两位独立教师针对当前材料完成凭证评分。',409);
    if(valid.some(r=>r.rater_id===input.reviewer||r.name_key===keyName(input.reviewer)))fail('请由未参与这两份独立评分的负责人复核。',409);
  }
  function exportProvenance({mode='',cohort='',protocolFingerprint='',runIds=null}={}){
    sql();
    const tableNames=new Set(rows("SELECT name FROM sqlite_master WHERE type='table'").map((r)=>r.name));
    const runs=optionalRows('three_arm_runs','SELECT document FROM three_arm_runs')
      .map((r)=>safeParseJson(r.document))
      .filter(Boolean);
    const protocols=optionalRows('three_arm_protocols','SELECT document FROM three_arm_protocols')
      .map((r)=>safeParseJson(r.document))
      .filter(Boolean);
    return readSqliteRaterProvenance(rows,tableNames,{
      runs,protocols,teamDatabase,mode,cohort,protocolFingerprint,runIds,clock
    });
  }
  return {issue,list,revoke,queue,packet,submit,assertAdminRating,assertAdminFinalize,exportProvenance};
}
module.exports={createStore,buildRaterProvenance,readSqliteRaterProvenance,resolveScopeFilters};
