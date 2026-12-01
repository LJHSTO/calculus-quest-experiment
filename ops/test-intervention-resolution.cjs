'use strict';
const assert=require('node:assert/strict');
const {isDirectCue,responseTiming,issuedForPoint,directOpportunityBlock,SNOOZE_MS}=require('../lib/proactive-policy/intervention-resolution');
const lifecycle=require('../lib/proactive-policy/lifecycle');

async function main(){
  const at=Date.parse('2026-11-25T12:00:00Z'),iso=t=>new Date(t).toISOString();
  // Declining is per point: neither repeated choices nor a cue being closed
  // can extend the configured minimum as a multiplicative punishment.
  assert.deepEqual(responseTiming('dismissed',0,60),{streak:1,cooldownMs:120000});
  assert.deepEqual(responseTiming('dismissed',1,60),{streak:2,cooldownMs:120000});
  assert.deepEqual(responseTiming('dismissed',2,180),{streak:3,cooldownMs:180000});
  assert.deepEqual(responseTiming('cue_closed',2,60),{streak:2,cooldownMs:60000});
  assert.deepEqual(responseTiming('ignored',2,60),{streak:2,cooldownMs:0});
  assert.deepEqual(responseTiming('snoozed',2,60),{streak:2,cooldownMs:SNOOZE_MS});
  assert.deepEqual(responseTiming('accepted',2,60),{streak:0,cooldownMs:60000});
  assert.ok(isDirectCue({authority:{level:'A2'},action:'concept_hint'}));
  for(const p of [{authority:{level:'A1'}},{authority:{level:'A2'},action:'switch_representation'},
    {authority:{level:'A2'},followupConfirmationRequired:true},{}])assert.equal(isDirectCue(p),false);
  for(const resolution of ['ignored','cue_closed'])assert.equal(lifecycle.afterResolution({lifecycle:{phase:'offered'},
    decision:{action:'concept_hint',support_level:'L2'},interventionId:'i',resolution,resolvedAt:iso(at)}).phase,'idle');

  const SQL=await require('sql.js')(),db=new SQL.Database();
  db.run(`CREATE TABLE proactive_decisions(id TEXT,user_id TEXT,scope_key TEXT,unit_id TEXT,experiment_id TEXT,
    learning_generation INTEGER,delivery_decision TEXT,candidate_kind TEXT,evidence_snapshot_json TEXT,expires_at TEXT);
    CREATE TABLE proactive_interventions(id TEXT,decision_id TEXT,user_id TEXT,status TEXT,resolution TEXT,
    created_at TEXT,updated_at TEXT,resolved_at TEXT);`);
  const base={userId:'learner',scope:'P1',generation:2,experimentId:'study'};
  const opp={taskId:'native',stageId:'second',attemptId:'b',latestAt:at-1000};
  function insert(id,{scope='P1',user='learner',generation=2,experiment='study',candidate='task_difficulty',
    delivery='intervene',issued=true,status='cue_closed',createdAt=at-240000,resolvedAt=at-180000,
    expiresAt=at-120000,evidence={taskId:'native',stageId:'first',attemptId:'a'}}={}){
    db.run('INSERT INTO proactive_decisions VALUES(?,?,?,?,?,?,?,?,?,?)',[id,user,scope,scope,experiment,generation,delivery,candidate,
      JSON.stringify({classroomOpportunity:evidence}),iso(expiresAt)]);
    if(issued)db.run('INSERT INTO proactive_interventions VALUES(?,?,?,?,?,?,?,?)',[`${id}-i`,id,user,status,status,
      iso(createdAt),iso(resolvedAt||createdAt),resolvedAt?iso(resolvedAt):'']);
  }
  insert('other-user',{user:'another'});insert('previous-round',{generation:1});
  insert('other-point',{scope:'P2'});insert('other-study',{experiment:'else'});
  insert('never-issued',{candidate:'mastery_enrichment',issued:false});
  insert('silent',{delivery:'stay_silent',candidate:'mastery_enrichment'});
  assert.deepEqual(issuedForPoint(db,base),[],'scope/user/generation/experiment and actually delivered required');
  insert('earlier-help');
  let rows=issuedForPoint(db,base);
  assert.equal(rows.length,1);
  assert.equal(directOpportunityBlock(rows,opp,{},at,60),'','new evidence after old support is eligible');
  assert.equal(directOpportunityBlock(rows,{...opp,stageId:'first',attemptId:'a'}, {},at,60),'classroom_opportunity_attempt_already_offered');
  assert.equal(directOpportunityBlock(rows,opp,{},at-150000,60),'point_help_cooling_down');
  assert.equal(directOpportunityBlock(rows,opp,{phase:'awaiting_independent_attempt'},at,60),'point_help_active');
  // Direct opportunity dispatched but never qualified-visible: it still counts
  // against the one-off budget; no exposure or accepted row is fabricated.
  insert('unseen-enrichment',{candidate:'mastery_enrichment',status:'offered',resolvedAt:null,expiresAt:at+60000});
  rows=issuedForPoint(db,base);
  assert.equal(directOpportunityBlock(rows,opp,{},at,60),'point_help_active');
  assert.equal(directOpportunityBlock(rows,{...opp,latestAt:at+180000},{},at+180001,60),'point_optional_opportunity_already_offered');
  db.close();
  console.log('PASS: distinct refusal / direct cue close / navigation / explicit snooze, fixed per-point cooldown, generation-scoped issued ledger and one optional opportunity even before qualified exposure');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
