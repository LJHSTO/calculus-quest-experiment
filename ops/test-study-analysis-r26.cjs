'use strict';
const assert = require('node:assert/strict');
const current = require('../lib/assessments/three-arm-measures-r54');
const revised = require('../lib/assessments/three-arm-measures-registry').current();
const regulation = require('../lib/assessments/regulation-transfer-r36');
const legacy = require('../lib/assessments/three-arm-design-v1');
const { build } = require('../lib/three-arm-analysis');
const { sourcePacket } = require('../lib/study-scenario-rating');
(async () => {
  const protocol = { id:'new', fingerprint:'new', measuresVersion:current.version, instruments:current, primaryOutcome:'behavior_12' };
  const old = { id:'old', fingerprint:'old', measuresVersion:legacy.version, instruments:legacy, primaryOutcome:'behavior_12' };
  const runs = [['A','A'],['B','B'],['C','C'],['bad-version','C'],['zero','C']].map(([id,arm]) => ({ id,arm,mode:'formal',protocolFingerprint:'new' }));
  const oldRun = { id:'historical',arm:'B',mode:'formal',protocolFingerprint:'old' };
  const answers = { A:[2,2],B:[1,3],C:[2,null],'bad-version':[2,2],zero:[0,2] };
  const records = runs.map(run => ({ run_id:run.id,kind:'survey',slot:'final',document:{ instrumentVersion:run.id==='bad-version'?'wrong':current.version,answers:{ mc_configuration_permission:answers[run.id][0],mc_linked_review:answers[run.id][1] } } }));
  const oldSurvey = { instrumentVersion:legacy.version,answers:{scenario_timing:'历史回答：按具体证据检查这个决定。',scenario_initiative:''} };
  records.push({run_id:oldRun.id,kind:'survey',slot:'final',document:oldSurvey});
  const packet=sourcePacket(oldRun,old,oldSurvey,'scenario_timing');
  const bundle={protocol,protocols:[old,protocol],runs:[...runs,oldRun,{id:'preview',arm:'A',mode:'preview',protocolFingerprint:'new'}],records,tables:{},scenarioRatings:{finalScores:[{...packet,status:'human_frozen',score:5}]}};
  const report=build(bundle);
  assert.equal(report.participants.length,5);
  for(const row of report.participants){assert.equal(row.sameDayTimingScore,null);assert.equal(row.sameDayTimingState,'structurally_not_applicable');assert.equal(row.sameDayInitiativeState,'structurally_not_applicable');}
  assert(!report.displayMetrics.includes('sameDayTimingScore'));
  assert(report.groups.every(g=>!Object.hasOwn(g.metrics,'sameDayTimingScore')),'not collected is not a missing-score metric');
  assert.equal(report.manipulationRows.length,10);
  assert.equal(report.manipulationRows.find(r=>r.runId==='B'&&r.itemId==='mc_linked_review').state,'no_recall');
  assert.equal(report.manipulationRows.find(r=>r.runId==='C'&&r.itemId==='mc_linked_review').state,'missing');
  assert.equal(report.manipulationRows.find(r=>r.runId==='zero'&&r.itemId==='mc_configuration_permission').state,'invalid_response');
  assert.equal(report.manipulationRows.find(r=>r.runId==='bad-version'&&r.itemId==='mc_configuration_permission').state,'source_unverified');
  assert.equal(report.manipulationRows.find(r=>r.runId==='C'&&r.itemId==='mc_configuration_permission').state,'not_matched');
  assert.equal(report.surveyRows.find(r=>r.runId==='zero'&&r.itemId==='mc_configuration_permission').response,0,'preserve original code even if invalid');
  for(const check of report.manipulationChecks)for(const group of check.byArm)assert.equal(Object.values(group.counts).reduce((a,b)=>a+b,0),group.assignedN);
  assert(report.participants.every(r=>r.postScore===null&&r.behaviorScore===null),'recognition choices do not create learning scores');
  const history=build(bundle,{protocolFingerprint:'old'});
  assert.equal(history.participants[0].sameDayTimingScore,5);assert.equal(history.participants[0].sameDayTimingState,'human_frozen');
  assert(history.displayMetrics.includes('sameDayTimingScore'));assert.equal(history.manipulationRows.length,0);
  const scaleIds=['autonomy1','autonomy7','autonomy13','autonomy19','competence5','competence11','competence17','competence23','efficacy_rule','efficacy_nearby','efficacy_evidence'];
  const baselineIds=['baseline_efficacy_rule','baseline_efficacy_nearby','baseline_efficacy_evidence'];
  const checkedBundle=JSON.parse(JSON.stringify(bundle));
  for(const run of [...runs,oldRun]){
    const version=run.protocolFingerprint==='old'?legacy.version:current.version;
    const record=checkedBundle.records.find(r=>r.run_id===run.id&&r.slot==='final');
    Object.assign(record.document.answers,Object.fromEntries(scaleIds.map(id=>[id,4])),{unknown_deleted_item:2});
    checkedBundle.records.push({run_id:run.id,kind:'survey',slot:'baseline',document:{instrumentVersion:run.id==='bad-version'?'wrong':version,answers:Object.fromEntries(baselineIds.map(id=>[id,4]))}});
  }
  const updated=structuredClone(checkedBundle);
  updated.protocol=updated.protocols[1]={...protocol,measuresVersion:revised.version,instruments:revised};
  for(const run of runs){
    for(const record of updated.records.filter(r=>r.run_id===run.id)){
      record.document.instrumentVersion=revised.version;
      if(record.slot==='final')Object.assign(record.document.answers,{
        post_rule_boundary:run.arm==='A'?1:4,agent_control:run.arm==='B'?'unknown':'na',
        autonomy19:2,competence23:2,ai_hint:4,ai_graph:3,ai_verify:2
      });
    }
    updated.records.push({run_id:run.id,kind:'function_orientation',slot:'once',document:{
      ruleResponse:{instrumentVersion:revised.version,answers:{baseline_rule_boundary:run.arm==='B'?2:4}}
    }});
  }
  const latest=build(updated);
  const item=(runId,code)=>latest.surveyRows.find(r=>r.runId===runId&&r.itemCode===code);
  assert.equal(item('A','B18').ruleScore,0);
  assert.equal(item('A','B18').uncertain,true);
  assert.equal(item('B','B18').ruleScore,1);
  assert.equal(item('A','P15').ruleScore,1);
  assert.equal(item('B','P15').uncertain,true);
  assert.equal(item('A','P20').responseState,'not_applicable');
  assert.equal(item('B','P20').responseState,'unable_to_judge');
  assert.equal(item('A','P24').responseState,'structurally_not_applicable');
  assert.equal(latest.participants[0].autonomy,3);
  assert.equal(latest.participants[0].competence,3);
  assert.equal(latest.participants[0].finalAiEfficacy,3);
  const checked=build(checkedBundle),invalid=checked.participants.find(r=>r.runId==='bad-version');
  const activeRatings=structuredClone(checkedBundle);
  for(const run of activeRatings.runs.filter(r=>r.protocolFingerprint==='new')){
    run.regulationVersion=regulation.version;run.delayedVersion='functions-limits-delayed-r34-20261119';
  }
  for(const [id,value] of [['A',4],['B','na'],['C',2],['bad-version',5],['zero',0]]){
    activeRatings.records.find(r=>r.run_id===id&&r.slot==='final').document.answers.agent_fit_trigger=value;
  }
  activeRatings.regulationTransfer={
    instruments:[{instrumentVersion:regulation.version,ratingCards:regulation.ratingCards()}],
    ratings:[{runId:'A',rater:'test',instrumentVersion:regulation.version,ratings:{sensor:[0,1,null]}}]
  };
  const dimensions=build(activeRatings);assert.equal(dimensions.dimensionExperiences.length,6);
  assert.deepEqual(dimensions.ratings.map(row=>[row.criterionId,row.score]),[
    ['evidence_based_decision',0],['action',1],['update',null]
  ]);
  const d1=dimensions.dimensionExperiences.find(x=>x.dimension==='D1').byArm;
  assert.equal(d1.find(g=>g.arm==='A').rating4,1);assert.equal(d1.find(g=>g.arm==='B').noExperience,1);assert.equal(d1.find(g=>g.arm==='B').ratedN,0);
  assert.equal(d1.find(g=>g.arm==='C').rating2,1);assert.equal(d1.find(g=>g.arm==='C').needsReview,2);
  for(const row of dimensions.participants)assert.deepEqual([row.scenarioMaxScore,row.retentionMaxScore,row.transferMaxScore],[6,6,3]);
  assert.equal(build(activeRatings,{protocolFingerprint:'old'}).dimensionExperiences.length,0);
  for(const name of ['autonomy','competence','baselineEfficacy','finalEfficacy'])assert.equal(invalid[name],null,'wrong source version must never produce a scale mean');
  assert.equal(checked.participants.find(r=>r.runId==='A').autonomy,4);
  assert.equal(build(checkedBundle,{protocolFingerprint:'old'}).participants[0].autonomy,4,'matching frozen historical source remains scoreable');
  assert.equal(checked.surveyRows.find(r=>r.runId==='bad-version'&&r.itemId==='autonomy1').response,4);
  assert.equal(checked.surveyRows.find(r=>r.runId==='bad-version'&&r.itemId==='autonomy1').responseState,'source_unverified');
  assert.equal(checked.surveyRows.find(r=>r.runId==='A'&&r.itemId==='unknown_deleted_item').responseState,'source_unverified');
  const absentQuestion=JSON.parse(JSON.stringify(checkedBundle));delete absentQuestion.protocols[1].instruments.surveys.find(q=>q.id==='autonomy1').text;
  assert.equal(build(absentQuestion).participants.find(r=>r.runId==='A').autonomy,null,'missing frozen question text is not scoreable');
  const timed=JSON.parse(JSON.stringify(bundle));timed.protocols[1].configurationTimingPolicy='exclude_configuration_ui_v1';
  const now='2026-11-16T12:00:00.000Z';
  timed.runs[0].configurationTiming={creditedMs:12000,active:null,episodes:[{status:'completed',wallElapsedMs:20000},{status:'paused',wallElapsedMs:5000},{status:'completed',wallElapsedMs:15000}]};
  timed.runs[1].configurationTiming={creditedMs:5000,episodes:[],active:{lastAt:'2026-11-16T11:59:55.000Z'}};
  timed.runs[2].configurationTiming={creditedMs:15000,episodes:[],active:{lastAt:'2026-11-16T11:59:40.000Z'}};
  timed.runs[3].configurationTiming={creditedMs:4000,episodes:[{status:'paused',wallElapsedMs:6000}],active:null};
  const timeReport=build(timed,{generatedAt:now}),byId=id=>timeReport.participants.find(r=>r.runId===id);
  assert.equal(byId('A').configurationObservedSeconds,12,'fixed A configuration gets its actual observed time');assert.equal(byId('A').configurationWallSeconds,35);assert.equal(byId('A').configurationTimingState,'completed');
  assert.equal(byId('B').configurationTimingState,'active');assert.equal(byId('C').configurationTimingState,'interrupted');assert.equal(byId('bad-version').configurationTimingState,'paused');
  assert.equal(byId('zero').configurationTimingState,'not_started');assert.equal(byId('zero').configurationObservedSeconds,null);assert.equal(byId('B').configurationWallSeconds,null);
  assert.equal(build(timed,{protocolFingerprint:'old'}).participants[0].configurationTimingState,'legacy_not_available');
  const SQL=await require('sql.js')(),database=new SQL.Database();
  database.run('CREATE TABLE three_arm_protocols(id TEXT,document TEXT);CREATE TABLE three_arm_runs(id TEXT,mode TEXT,arm TEXT,study_id TEXT,document TEXT);CREATE TABLE three_arm_records(run_id TEXT,kind TEXT,slot TEXT,document TEXT)');
  for(const p of [protocol,old])database.run('INSERT INTO three_arm_protocols VALUES(?,?)',[p.id,JSON.stringify(p)]);
  for(const run of [...runs,oldRun])database.run('INSERT INTO three_arm_runs VALUES(?,?,?,?,?)',[run.id,run.mode,run.arm,run.protocolFingerprint,JSON.stringify(run)]);
  for(const r of records)database.run('INSERT INTO three_arm_records VALUES(?,?,?,?)',[r.run_id,r.kind,r.slot,JSON.stringify(r.document)]);
  const catalog=require('../lib/admin-study-catalog').build(database,protocol);
  assert.deepEqual(catalog.scenarioResponses.map(r=>r.runId),['historical','historical']);
  assert.deepEqual(catalog.scenarioResponses.map(r=>r.itemId),['scenario_timing','scenario_initiative']);
  console.log('r26分析通过：情境按设计不适用≠缺失，历史原题终评分保留，操控识别原答/不记得/未答/异常分开且不计学习分，目录仅索引历史实际题。');
})().catch(error=>{console.error(error);process.exitCode=1;});
