'use strict';
const assert=require('node:assert/strict');

async function main(){
  const SQL=await require('sql.js')(),database=new SQL.Database();
  let time=Date.parse('2026-11-26T01:00:00Z'),revision=0;
  const quiz=[];
  database.run('CREATE TABLE events(id TEXT PRIMARY KEY,user_id TEXT,type TEXT,payload TEXT,created_at TEXT,learning_generation INTEGER NOT NULL)');
  const db={getDbSync:()=>database,saveNow(){},upsertUser(){},currentLearningGeneration:()=>1,
    getQuizResultsByUser:id=>quiz.filter(r=>r.user_id===id),
    insertEvent:e=>database.run('INSERT INTO events VALUES(?,?,?,?,?,?)',[e.id,e.user_id,e.type,JSON.stringify(e.payload),e.created_at,e.learning_generation??1])};
  const preferences=require('../lib/learner-preferences').createStore({db});
  const study=require('../lib/three-arm-study').createStore({db,preferences,clock:()=>time,runtimeManifest:()=>({fixture:revision})});
  const stage=require('../app/shared/study-stages').reviews[0];
  const draft={answers:{point:stage.points[0],moment:'截止前的合成回顾',response:'self',later:'no_attempt'},decision:'keep',reason:'合成保持理由'};
  const pulse=(run,visible,form=draft,sessionId='synthetic-review-session')=>study.reviewPulse(run.id,{stage:'S1',sessionId,visible,draft:form});
  const advance=seconds=>{time+=seconds*1000;};
  function addStageResults(run){
    for(const point of stage.points)for(let i=1;i<=2;i++)quiz.push({id:run.id+point+i,user_id:run.id,unit_id:point+'-formative',question_id:'fl-r13-formative-'+point+'-'+i,phase:'formative',is_correct:1,created_at:new Date(time).toISOString()});
  }
  function fixture(name,oldPolicy){
    revision++;
    const run=study.resolve({id:'synthetic-'+name},'B');
    if(oldPolicy){
      // Synthetic historical snapshot only. The real protocol remains untouched.
      const protocol=JSON.parse(database.exec("SELECT document FROM three_arm_protocols WHERE id='"+run.studyId+"'")[0].values[0][0]);
      protocol.reviewTimingPolicy=oldPolicy;
      delete protocol.reviewResponsePolicy;
      if(oldPolicy==='structured-review-visible-r45')protocol.reviewMaximumSeconds=180;
      database.run('UPDATE three_arm_protocols SET document=? WHERE id=?',[JSON.stringify(protocol),run.studyId]);
    }
    addStageResults(run);
    return run;
  }
  for(const policy of ['structured-review-r37','structured-review-r38']){
    const run=fixture(policy,policy),opened=study.review(run.id,[]);
    assert.equal(opened.reviewWindow.timingPolicy,policy);
    assert.equal(opened.reviewWindow.remainingSeconds,120);
    advance(119);
    assert.equal(study.review(run.id,[]).reviewWindow.remainingSeconds,1);
    pulse(run,false);
    advance(1);
    const ready=study.review(run.id,[]).reviewWindow;
    assert.equal(ready.remainingSeconds,0,'historical minimum remains wall-clock time');
    assert.equal(ready.visibleSeconds,undefined,'no fabricated visible-time metric for old protocol');
    study.completeReview(run.id,{stage:'S1',...draft},[]);
    const saved=study.readRecord(run.id,'review','S1');
    assert.equal(saved.reviewVersion,policy);
    assert.equal(saved.minimumVisibleMet,undefined);
  }
  const modern=fixture('visible','structured-review-visible-r45');
  assert.equal(study.review(modern.id,[]).reviewWindow.timingPolicy,'structured-review-visible-r45');
  pulse(modern,true);advance(4);assert.equal(pulse(modern,true).visibleSeconds,4);
  advance(1);assert.equal(pulse(modern,false).visibleSeconds,5);
  advance(120);
  assert.equal(study.review(modern.id,[]).reviewWindow.remainingSeconds,115);
  advance(50);pulse(modern,true);advance(4);assert.equal(pulse(modern,true).visibleSeconds,9);
  advance(4);const cutoff=pulse(modern,true);
  assert.equal(cutoff.secondsUntilCutoff,0);assert.equal(cutoff.visibleSeconds,10,'only one second before the wall deadline is credited');
  const late={answers:{...draft.answers,moment:'不得写入的截止后改答'},decision:'change'};
  advance(4);assert.equal(pulse(modern,true,late).visibleSeconds,10);
  assert.equal(study.review(modern.id,[]).reviewDraft.answers.moment,draft.answers.moment);
  study.completeReview(modern.id,{stage:'S1',...late},[]);
  const saved=study.readRecord(modern.id,'review','S1');
  assert.equal(saved.answers.moment,draft.answers.moment);assert.equal(saved.decision,'keep');
  assert(saved.cutoffBeforeMinimumVisible);assert.equal(saved.visibleSeconds,10);
  assert.equal(saved.elapsedSeconds,180);

  const card=fixture('card','card-review-visible-r46');
  const cardWindow=study.review(card.id,[]).reviewWindow;
  assert.equal(cardWindow.minimumSeconds,45);assert.equal(cardWindow.maximumSeconds,300);
  pulse(card,true,{answers:{},decision:'keep'});
  advance(5);assert.equal(pulse(card,false,{answers:{},decision:'keep'}).visibleSeconds,5);
  advance(20);assert.equal(pulse(card,false,{answers:{},decision:'keep'}).visibleSeconds,5,'hidden card reading earns no credit');
  pulse(card,true,{answers:{},decision:'keep'});
  for(let i=0;i<8;i++){advance(5);pulse(card,true,{answers:{},decision:'keep'});}
  assert.equal(study.review(card.id,[]).reviewWindow.remainingSeconds,0);
  assert.throws(()=>study.completeReview(card.id,{stage:'S1',decision:'bypass'},[]),/请选择/);
  study.completeReview(card.id,{stage:'S1',decision:'keep'},[]);
  const cardSaved=study.readRecord(card.id,'review','S1');
  assert.deepEqual(cardSaved.answers,{point:null,moment:null,response:null,later:null});
  assert.equal(cardSaved.answersComplete,true);assert.equal(cardSaved.minimumVisibleMet,true);
  assert.equal(cardSaved.cutoffBeforeMinimumVisible,false);assert.equal(cardSaved.helpRoundsAvailable,0);

  const current=fixture('explicit-card');
  assert.equal(study.review(current.id,[]).reflection.responseRequired,true);
  pulse(current,true,{focusAnchor:'mostly_independent'});
  advance(301);
  pulse(current,false,{focusAnchor:'mostly_independent'});
  const lateCard={stage:'S1',focusAnchor:'mostly_independent',decision:'keep',reason:'我想再试几次。'};
  assert.throws(()=>study.completeReview(current.id,{...lateCard,reason:''},[]),/理由/);
  study.completeReview(current.id,lateCard,[]);
  const receipt=study.readRecord(current.id,'review','S1');
  assert.equal(receipt.reason,lateCard.reason);
  assert.equal(receipt.minimumVisibleMet,false);
  assert.equal(receipt.complete,false);
  assert.equal(study.readRecord(current.id,'review_attention','S1').cutoffDraft.reason,'');

  // A skipped check or a demonstration does not interrupt consecutive
  // requests for more help. Actual learner attempts do, including archived
  // verification event names and native courseware evidence.
  const activity=fixture('help-attempt-evidence');
  let seq=0;
  const event=(type,data,unitId='GH-02-K02')=>{
    advance(1);
    db.insertEvent({id:'synthetic-event-'+(++seq),user_id:activity.id,type:'interaction',created_at:new Date(time).toISOString(),
      payload:{eventType:type,unitId,source:'courseware_semantic',data}});
  };
  const more=()=>event('support_cycle_feedback',{cycleId:'synthetic-cycle',feedback:{requestMore:true}});
  more();
  event('support_cycle_check_result',{result:{status:'skipped',correct:null,response:null}});
  event('courseware_challenge_result',{is_correct:true,attempt_id:'played-example',source:'authored_playback',counts_as_student_evidence:false});
  more();
  event('proactive_verification_submitted',{isCorrect:true,response:'A'});more();
  event('proactive_verification_completed',{isCorrect:false,response:'B'});more();
  event('support_cycle_check_result',{result:{status:'incorrect',correct:false,response:'A'}});more();
  event('courseware_challenge_result',{is_correct:false,attempt_id:'student-attempt',source:'student'});more();
  event('courseware_challenge_result',{is_correct:true,attempt_id:'agent-demo',source:'agent_demo'});more();
  event('courseware_attempt_submitted',{is_correct:true,attempt_id:'unverified-attempt'},'GH-02-K01');more();
  event('courseware_attempt_submitted',{
    core_scene_version:'openmaic-core-v2',resource_id:'GH-02-K01:simulation',knowledge_point_id:'GH-02-K01',
    scene_type:'simulation',independent:false,attempt_id:'verified-table-attempt',evidence_scope:'table_prediction_practice',
    parameters:{task_id:'predict-limit',stage:'after_table_observations',func_index:0,final_estimate:4,check_part:'trend',
      observations:[{x:1.5,fx:3.5},{x:1.75,fx:3.75},{x:2.5,fx:4.5},{x:2.25,fx:4.25}]}
  },'GH-02-K01');more();
  const attempts=study.exportData().phaseHelpSummaries.find(row=>row.runId===activity.id);
  assert.equal(attempts.repeatedRequestsWithoutAttempt,3);

  // Historical stored resolution values distinguish refusal, postponement and
  // turning proactive reminders off. Only qualified visible invitations count.
  database.run('CREATE TABLE proactive_decisions(id TEXT,user_id TEXT,learning_generation INTEGER,unit_id TEXT,scope_key TEXT,scene_type TEXT,action TEXT,candidate_kind TEXT,support_level TEXT,evidence_snapshot_json TEXT)');
  database.run('CREATE TABLE proactive_interventions(id TEXT,decision_id TEXT,user_id TEXT,status TEXT,shown_at TEXT,resolved_at TEXT,resolution TEXT,followup_outcome_json TEXT,presentation TEXT,created_at TEXT)');
  const muted=fixture('muted-review');
  for(const [n,resolution] of ['dismissed','scope_muted','preference_off','snoozed','scope_muted'].entries()){
    const id='synthetic-offer-'+n,createdAt=new Date(time).toISOString();
    database.run('INSERT INTO proactive_decisions VALUES(?,?,?,?,?,?,?,?,?,?)',[id,muted.id,1,stage.points[0]+'-formative',stage.points[0],'quiz','review_mistake','mistake','L2','{}']);
    database.run('INSERT INTO proactive_interventions VALUES(?,?,?,?,?,?,?,?,?,?)',['i-'+id,id,muted.id,'resolved',createdAt,createdAt,resolution,'{}','{}',createdAt]);
    if(n<4)db.insertEvent({id:'visible-'+id,user_id:muted.id,type:'interaction',created_at:createdAt,payload:{eventType:'proactive_surface_visible',unitId:stage.points[0],data:{decisionId:id,exposureKind:'offer',qualifiedVisible:true}}});
    advance(1);
  }
  const mutedData=study.review(muted.id,[]);
  const reviewEvidence=require('../app/shared/review-evidence');
  const reviewRounds=reviewEvidence.rounds(mutedData);
  assert.deepEqual(reviewRounds.map(r=>r.response),['declined','paused','disabled','postponed','paused']);
  assert.equal(reviewEvidence.summary(mutedData).declined,1);
  assert.equal(reviewEvidence.summary(mutedData).muted,2);
  assert.equal(reviewEvidence.summary(mutedData).visibleInvitations,4);
  assert.equal(reviewEvidence.isReviewable(reviewRounds[4]),false);
  assert.match(reviewEvidence.episode(reviewRounds[1],[]).steps.join(''),/关闭了本知识点/);

  revision++;
  study.approveBaseline({reviewer:'synthetic',confirmed:true});
  const code=study.issueConsentCode({receiptRef:'synthetic-withdrawal',version:'synthetic-consent',sessionId:'synthetic-session',dataUse:'human_pilot',verified:true}).code;
  const owner={id:'synthetic-withdraw-owner'};
  const withdrawn=study.assignAfterPretest(study.enroll(owner,{code}).id,2);
  const marker='synthetic-private-withdrawn-answer';
  study.record(withdrawn.id,'survey','baseline',{answers:{marker}});
  const math=require('../lib/study-math-rating').createStore({db,study});
  const scenario=require('../lib/study-scenario-rating').createStore({db,study});
  math.exportRecords();scenario.exportRecords();
  const rating={runId:withdrawn.id,marker};
  database.run('INSERT INTO three_arm_math_ratings VALUES(?,?,?)',['synthetic-item','r1',JSON.stringify(rating)]);
  database.run('INSERT INTO three_arm_scenario_ratings VALUES(?,?,?,?)',[withdrawn.id,'synthetic-item','r1',JSON.stringify(rating)]);
  assert.equal(math.exportRecords().ratings.length,1);
  assert.equal(scenario.exportRecords().ratings.length,1);
  const ended=study.withdraw(withdrawn.id,{reason:'student_withdrawal'});
  assert.equal(ended.status,'withdrawn');
  assert.equal(ended.dataDisposition,'retention_pending');
  assert.equal(study.withdraw(withdrawn.id).withdrawnAt,ended.withdrawnAt);
  assert.throws(()=>study.record(withdrawn.id,'survey','final',{value:'blocked'}),{code:'study_withdrawn'});
  assert.throws(()=>study.enroll(owner,{code}),{code:'study_withdrawn'});
  assert.equal(study.readRecord(withdrawn.id,'survey','baseline').answers.marker,marker,'audit retained in the original store');
  assert.equal(study.readRecord(withdrawn.id,'withdrawal','once').dataDisposition,'retention_pending');
  const bundle=study.exportData(),json=JSON.stringify(bundle);
  assert(!json.includes(withdrawn.id)&&!json.includes(marker),'raw research export must not leak excluded participant data');
  assert.equal(bundle.withdrawnCounts.reduce((n,row)=>n+row.count,0),1);
  assert.equal(math.exportRecords().ratings.length,0);
  assert.equal(scenario.exportRecords().ratings.length,0);
  assert(bundle.runs.some(r=>r.id===modern.id));
  console.log('PASS historical review wall timing, new visible cutoff/draft freeze, actual learner attempts, atomic withdrawal audit and research export exclusion');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
