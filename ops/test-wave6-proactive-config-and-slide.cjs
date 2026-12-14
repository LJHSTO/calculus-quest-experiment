'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {randomUUID} = require('node:crypto');
const preferences = require('../app/shared/learner-preferences');
const coachApi = require('../app/main/proactive-learning');
const rules = require('../lib/proactive-policy/classroom-opportunity-rules');
const {responseTiming,responseGate} = require('../lib/proactive-policy/intervention-resolution');
const controls = require('../lib/research-controls');
const policy = require('../lib/proactive-policy');
const point = 'GH-01-K01', chapter = 'V14-C1';

function answers(d1='standard', d6='followup', d5='ask', d2='boundary') {
  const values={D1:d1,D6:d6,D5:d5,D2:d2};
  return Object.fromEntries(preferences.dimensions.map(d=>[d.id,{value:values[d.id]||d.default,reason:'try',note:''}]));
}
function checkPolicy() {
  const config=policy.configFromEnv({PROACTIVE_POLICY_MODE:'active',PROACTIVE_ASSIGNMENT_SALT:'wave-six',PROACTIVE_EXPERIMENT_CHAPTER_ID:chapter});
  for(const d1 of ['standard','selective','cautious'])for(const d6 of ['stop','adaptive','followup']) {
    const profile=preferences.profile(answers(d1,d6),controls.defaults);
    for(const focus of ['slip','concept'])for(const failures of [1,2])for(const gap of [0,1]) {
      const opportunity={verified:true,originalVersion:'openmaic-core-v2',verifiedAttempt:true,latestCorrect:false,
        stageId:focus==='concept'?'reason:0':'outputs:0',conceptualError:focus==='concept',distinctFailures:failures,
        observed:focus==='slip'?{needsRecheck:['乙的代入计算']}:{}};
      const result=policy.evaluate({config:controls.effectiveConfig(config,{profile}),assignment:{condition:'treatment'},
        context:{chapterId:chapter,unitId:point,sceneType:'game'},signal:{kind:'task_difficulty'},budget:{remaining:5},
        evidence:{families:['process','task'],naturalBoundary:true,classroomOpportunity:opportunity,confirmedGapCount:gap}});
      const expected=failures>=2 || d1==='standard' || (d1==='cautious' && gap>0);
      assert.equal(result.displayAllowed,expected,[d1,d6,focus,failures,gap,result.reasonCodes].join('/'));
      assert.equal(result.errorFocus,focus);
      assert.equal(result.supportFollowups,Number(d6!=='stop'));
      if(!expected && d1==='selective')assert(result.reasonCodes.includes('selective_retry_space_reserved'));
    }
    for(const kind of ['quiet_dwell','formative_outcome']){
      const focus=rules.turnFocus(kind,{});assert.equal(rules.turnProfile(profile,focus).supportFollowups,d6==='stop'?0:1);
    }
  }
  for(const stageId of ['class:2','repair_decision','point_change'])assert.equal(rules.errorFocus({stageId}),'concept');
  assert.throws(()=>controls.validate({followupPolicy:'unknown'}));assert.throws(()=>controls.validate({interventionFocus:'unknown'}));
}
function checkTrackers() {
  for(const d1 of ['standard','selective','cautious']) {
    const profile=preferences.profile(answers(d1),controls.defaults),slow=d1==='cautious';
    const coach=coachApi.createProactiveCoach();coach.setProfile(profile);
    const send=(eventType,at,sceneType,data={})=>coach.consume({unitId:point,eventType,unitType:'knowledge',sceneType,data},at);
    const reading=slow?120000:75000;
    send('unit_enter',0,'slide');send('interactive_scroll',reading-5000,'slide');
    assert.equal(coach.tick(reading),null);assert.equal(coach.tick(reading+1000).dwellSeconds,(reading+1000)/1000);
    coach.resolve('not-shown',reading+1000);send('knowledge_scene_select',200000,'game');
    const stall=slow?150000:90000;
    for(let t=200000+10000;t<=200000+stall;t+=10000)send(t%20000?'interactive_input':'ui_wheel',t,'game');
    assert.equal(coach.getCurrentUnit().lastProgressAt,200000);assert.equal(coach.tick(200000+stall+7999),null);
    const active=coach.tick(200000+stall+8000);assert.equal(active.unproductiveStageDwell,true);assert.equal(active.dwellSeconds,(stall+8000)/1000);
    coach.resolve('accept',400000);assert.equal(coach.getPreference().cooldownUntil,430000);
    send('courseware_interaction_complete',400001,'game',{stageId:'next'});assert.equal(coach.getPreference().cooldownUntil,0);
    coach.setProfile({...profile,cooldownSeconds:180});send('knowledge_scene_select',500000,'slide');
    for(const [i,page] of [2,1,2].entries())send('slide_page_view',500000+(i+1)*1000,'slide',{page});
    const fast=slow?75000:45000;assert.equal(coach.tick(503000+fast-1),null);assert(coach.tick(503000+fast).slideDwellTriggered);
    coach.resolve('cue_closed',600000);assert.equal(coach.getPreference().cooldownUntil,720000);
  }
}
function checkCooldown() {
  const at=Date.parse('2026-12-03T12:00:00Z');
  const evidence={stageId:'a',sceneType:'game',lastStageFailureAt:0};
  for(const [d2,accepted,decline,repeated] of [['boundary',30,90,180],['quiet',120,180,300]]){
    for(const resolution of ['accepted','cue_closed','student_closed','independent_check_finished','dismissed','declined','snoozed','postponed']){
      const deferred=['snoozed','postponed'].includes(resolution),refused=['dismissed','declined'].includes(resolution);
      const seconds=deferred?180:refused?decline:accepted;
      assert.equal(responseTiming(resolution,0,d2).cooldownMs,seconds*1000);
      const prior={...evidence,resolution,at:new Date(at).toISOString(),until:new Date(at+seconds*1000).toISOString()};
      assert.equal(responseGate(prior,evidence,'task_difficulty',at+seconds*1000-1),'policy_cooldown_active');
      assert.equal(responseGate(prior,evidence,'task_difficulty',at+seconds*1000),'');
      assert.equal(responseGate(prior,{...evidence,stageId:'b',lastStageFailureAt:at+1},'task_difficulty',at+2),'stage_progression_unlocked');
      if(refused){
        assert.equal(responseTiming(resolution,1,d2).cooldownMs,repeated*1000);
        assert.equal(responseGate(prior,evidence,'quiet_dwell',at+301000),'declined_stage_waiting_for_attempt');
        assert.equal(responseGate(prior,{...evidence,lastStageFailureAt:at+300001},'quiet_dwell',at+301000),'');
      }else assert.equal(responseGate(prior,{...evidence,freshFormativeSubmission:true},'formative_outcome',at+2),deferred?'policy_cooldown_active':'stage_progression_unlocked');
      if(deferred)assert.equal(responseGate(prior,{...evidence,sceneType:'slide'},'quiet_dwell',at+2),'policy_cooldown_active');
    }
  }
}

async function checkStudy() {
  const SQL=await require('sql.js')(),database=new SQL.Database(),results=new Map();
  let clock=Date.now();
  database.run('CREATE TABLE events(id TEXT,user_id TEXT,type TEXT,payload TEXT,created_at TEXT,learning_generation INTEGER)');
  const db={getDbSync:()=>database,saveNow(){},upsertUser(){},currentLearningGeneration:()=>1,getQuizResultsByUser:id=>results.get(id)||[]};
  const prefs=require('../lib/learner-preferences').createStore({db});
  const store=require('../lib/three-arm-study').createStore({db,preferences:prefs,clock:()=>clock});
  const stages=require('../app/shared/study-stages');
  try {
    for(const arm of ['A','B','C']) {
      const run=store.resolve({id:'owner-'+arm},arm),id=run.id,rows=[];results.set(id,rows);
      const choices=Object.fromEntries(store.protocol().instruments.onboardingChecks.map(q=>[q.id,q.correctValue]));
      store.completeOrientation(id,{answers:{...choices,baseline_rule_boundary:2}});store.confirm(id);
      const window=()=>store.editWindow(store.get(id),{});
      assert.equal(window().allowed,false);
      assert.throws(()=>store.calibrate(id,'keep',{}),e=>e.status===403);
      for(const [index,scope] of stages.order.entries()) {
        clock+=1000;
        for(const n of [1,2])rows.push({id:scope+'-'+n,unit_id:scope+'-formative',question_id:`fl-r13-formative-${scope}-${n}`,phase:'formative',is_correct:n%2,created_at:new Date(clock).toISOString()});
        if(index===0 && arm!=='A') {
          assert.equal(window().kind,'first_lesson_calibration');assert.equal(window().allowed,true);
          assert.equal(store.editWindow(store.get(id),{currentUnitId:'GH-01-K02-formative'}).allowed,false);
          assert.equal(store.editWindow(store.get(id),{},true).allowed,false);
          if(arm==='B'){
            const w=window();prefs.save(id,{answers:answers('selective','adaptive'),expectedRevision:prefs.read(id).revision,configurationWindow:w});store.confirm(id,w,{});
            assert.equal(store.readRecord(id,'first_lesson_calibration').action,'change');assert(store.get(id).firstLessonCalibratedAt);
          }
        }
        if(index===1)assert.equal(window().allowed,false,'skipping the card closes it at lesson two');
      }
      store.record(id,'review','S1',{decision:'keep'});
      // The saved marker normally accompanies the midpoint receipt in completeReview.
      database.run("UPDATE three_arm_runs SET document=? WHERE id=?",[JSON.stringify({...store.get(id),reviewedStages:['S1']}),id]);
      rows.push({phase:'post',unit_id:'V14-C1-post',created_at:new Date(clock).toISOString()});
      const cycles=[stages.order[0],stages.order[5]].map((scope,i)=>({scope,id:id+i,status:'closed',generation:1,errorFocus:i?'concept':'slip',
        createdAt:new Date(clock-500+i).toISOString(),profileRevision:prefs.read(id).revision,initiation:'agent_initiated_confirmation',sceneType:'game',
        profile:{supportFollowups:i},inquiry:{text:'SYNTHETIC_PRIVATE_MATH',exposure:{at:new Date(clock).toISOString()}},rounds:0}));
      const review=store.review(id,cycles);
      assert(review.finalReview);assert.equal(review.results.length,12);
      if(arm==='B'){
        assert.deepEqual(review.phases.map(p=>p.id),['S1','S2']);assert.deepEqual(review.phases.map(p=>p.rounds[0].errorFocus),['slip','concept']);
        assert(!JSON.stringify(review.phases).includes('SYNTHETIC_PRIVATE_MATH'));assert(review.configurationTrajectory.some(c=>c.windowKind==='first_lesson_calibration'));
      }else {assert.equal(review.phases,undefined);assert.deepEqual(review.basicPhases.map(p=>p.proactiveShown),[1,1]);}
      // Advance through the actual review heartbeat and then submit the decision.
      const sessionId='test-wave6-visible-session';store.reviewPulse(id,{stage:'final',sessionId,visible:true});
      for(let seconds=0;seconds<review.reviewWindow.minimumSeconds+5;seconds+=4){clock+=4000;store.reviewPulse(id,{stage:'final',sessionId,visible:true});}
      assert.equal(review.reflection.decisionRequired,false);
      if(arm!=='A')assert.deepEqual(review.configurationTrajectory.map(c=>c.windowKind),['initial_configuration','first_lesson_calibration','stage_review_configuration']);
      if(arm==='C')assert.equal(review.configurationHistory,undefined);
      const response={stage:'final',focusAnchor:'mostly_independent'};
      assert.throws(()=>store.completeReview(id,{...response,decision:'change'},cycles),e=>e.status===400);
      store.completeReview(id,response,cycles);
      assert.equal(window().allowed,false);assert(!store.get(id).pendingConfiguration);
      assert.equal(store.readRecord(id,'final_review','final').decisionStatus,'not_applicable');
    }
    const packet=store.exportData();
    assert(packet.runs.some(r=>r.firstLessonCalibratedAt));
    assert(!packet.tables.learner_preference_history.map(r=>JSON.parse(r.document)).some(r=>r.configurationWindow?.kind==='final_review_configuration'));
    assert.equal(require('../lib/assessments/regulation-transfer-r37').normalizeSubmission('pause_case',{configPlan:{D1:'selective',D6:'adaptive'}}).configPlan.D1,'selective');
  } finally {database.close();}
}

async function checkPanels(base) {
  process.env.ZHIDI_LOCAL_URL=base;
  const {learner,coreIntervention,stopCase}=require('./test-intervention-panel-replies.cjs');
  const browser=await require('playwright-core').chromium.launch({channel:'chrome'});
  try {
    for(const authority of ['ask','cue'])await stopCase(browser,authority,'stop');
    const page=await learner(browser,'inline','ask',point,'adaptive');
    const host=await coreIntervention(page,'ask','inline',['7']);
    await host.getByRole('button',{name:'请知点点拨一下',exact:true}).click();
    await host.getByRole('button',{name:'还没懂',exact:true}).waitFor();
    assert.equal(await host.getByRole('button',{name:'看同类例子',exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle.errorFocus),'concept');
    await page.close();
    // Keep the first lecture open and let the production timer, analytics flush,
    // server verifier and inline renderer deliver the offer without a quiz or click.
    const reading=await learner(browser,'inline','ask',point,'adaptive');
    const observed=[];reading.on('response',async r=>{if(r.url().endsWith('/assistant/intervention')){
      const data=await r.json().catch(()=>({}));observed.push([r.status(),data.study?.observation?.d2?.reasons||data.code]);}});
    await reading.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().sceneType==='slide');
    await reading.locator('.support-inquiry:visible').waitFor({timeout:160000}).catch(error=>{throw Error(error.message+' '+JSON.stringify(observed));});
    assert.equal(await reading.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle.inquiry.basis),'verified_slide_dwell');
    const panel=reading.locator('.support-inquiry:visible');await panel.getByRole('button',{name:'请知点点拨一下',exact:true}).click();
    await reading.getByRole('button',{name:'还没懂',exact:true}).filter({visible:true}).first().waitFor();
    await reading.close();
    const admin=await browser.newPage();await admin.goto(base+'admin.html');
    await admin.evaluate(()=>{
      const host=document.createElement('main');host.id='wave6-record';document.body.append(host);
      StudyRunDetail.render(host,{member:{arm:'B'},run:{arm:'B'},tables:{
        learner_preference_history:[{document:JSON.stringify({at:new Date().toISOString(),configurationWindow:{kind:'final_review_configuration'},answers:{D1:{value:'selective'},D6:{value:'adaptive'}}})}],
        three_arm_records:[{kind:'first_lesson_calibration',slot:'once',document:JSON.stringify({action:'keep',at:new Date().toISOString()})}],
        regulation_transfer_sessions:[{document:JSON.stringify({responses:{pause_case:{configPlan:{D1:'selective',D6:'adaptive'},verification:null}}})}]
      }},{});
    });
    const record=admin.locator('#wave6-record');
    for(const label of ['学习时间线','延迟调节任务作答','配置、回顾及其他实验记录']){
      const section=record.locator('summary').filter({hasText:label}).first();if(await section.count())await section.click();
    }
    const text=await record.innerText();assert.match(text,/先留一次自查/);assert.match(text,/需要时再问/);assert.match(text,/首课微调/);assert.match(text,/未作答/);assert.doesNotMatch(text,/\b(?:null|undefined|NaN)\b/);
  } finally {await browser.close();}
}
async function checkHttp() {
  const root=path.resolve(__dirname,'..');
  const probe=net.createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const dir=fs.mkdtempSync(path.join(root,'data/rehearsal/temp-wave6-'));
  const server=spawn(process.execPath,['server.js',String(port)],{cwd:root,stdio:'ignore',env:{...process.env,HOST:'127.0.0.1',BASE_PATH:'',NODE_ENV:'development',LOCAL_REVIEW_MODE:'true',TEAM_TEST_CHANNEL:'',TEAM_TEST_PUBLIC_ORIGIN:'',DB_PATH:path.join(dir,'synthetic.db'),ADMIN_TOKEN:randomUUID(),MAIN_LEARNING_PROTOCOL_FILE:'',LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',GRADING_LLM_PROVIDER:'mock',COACH_NARRATION_LLM_ENABLED:'false',PROACTIVE_POLICY_MODE:'active',PROACTIVE_EXPERIMENT_ID:'wave6-test',PROACTIVE_EXPERIMENT_CHAPTER_ID:chapter,PROACTIVE_PARTICIPATION_MODE:'implicit-pilot',PROACTIVE_ASSIGNMENT_SALT:'wave6-test',PROACTIVE_EXPERIMENT_ARMS:'treatment_full',PROACTIVE_DISPLAY_ARMS:'treatment_full',PROACTIVE_ADAPTER_VERSION:'functions-limits-adapter-r37',RESEARCH_CONTROLS_ENABLED:'true',RESEARCH_CONTROLS_DEMO:'true',RATE_LIMIT_MAX:'10000'}});
  const base=`http://127.0.0.1:${port}/api/`;
  async function api(token,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{'X-Study-Arm':'B','Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});const value=await r.json();assert.equal(r.status,200,route+' '+(value.message||''));return value;}
  async function student(d1,d5){const {token}=await api('', 'rehearsal/start',{arm:'B',round:randomUUID()});const p=(await api(token,'learning/learner-preferences')).data;await api(token,'learning/learner-preferences',{answers:answers(d1,'adaptive',d5),priorities:['try_default'],expectedRevision:p.record.revision});await api(token,'learning/proactive/state?chapterId='+chapter);return token;}
  async function candidate(d1,d5,scene,events,seconds,stall=false){const token=await student(d1,d5),now=Date.now();
    await api(token,'learning/events',{events:events.map(([age,eventType,sceneType,data={}])=>({type:'interaction',payload:{eventType,unitId:point,chapterId:chapter,sceneType,data,timing:{clientAt:new Date(now-age).toISOString()}}}))});
    return api(token,'learning/assistant/intervention',{chapterId:chapter,unitId:point,sceneType:scene,signal:{kind:'quiet_dwell',dwellSeconds:seconds,unproductiveStageDwell:stall}});
  }
  try {
    for(let i=0;i<150;i++){if(await fetch(base+'health').then(r=>r.ok).catch(()=>false))break;assert.equal(server.exitCode,null);await new Promise(r=>setTimeout(r,100));}
    for(const d1 of ['standard','selective','cautious']){
      const slow=d1==='cautious',seconds=slow?120:75,short=slow?75:45;
      const shown=r=>r.study.supportCycles.find(c=>c.status==='awaiting_confirmation');
      const slide=()=>[[seconds*1000,'unit_enter','slide']];
      const reading=await candidate(d1,'ask','slide',slide(),seconds);
      assert(reading.study.observation.d2.reasons.includes('slide_dwell_reading_pause'));assert.equal(shown(reading).inquiry.basis,'verified_slide_dwell');assert.equal(shown(reading).profile.supportFollowups,1);
      const early=await candidate(d1,'ask','slide',[[seconds*1000-1500,'unit_enter','slide']],seconds);assert(!shown(early));
      const scrolling=await candidate(d1,'ask','slide',[...slide(),[2000,'interactive_scroll','slide']],seconds);assert(!shown(scrolling));
      const wrong={core_scene_version:'openmaic-core-v2',resource_id:point+':game',knowledge_point_id:point,scene_type:'game',independent:false,attempt_id:randomUUID(),evidence_scope:'openmaic_game_attempt',feedback_version:'openmaic-games-20261102-v1',parameters:{task:'outputs',round:0,values:[2,5,6]}};
      const back=[[short*1000+10000,'unit_enter','game'],[short*1000+5000,'courseware_challenge_result','game',wrong],[short*1000,'classroom_surface_enter','slide',{sceneType:'slide'}]];
      const returned=await candidate(d1,'cue','slide',back,short);assert.equal(returned.decision.intervene,true);assert.equal(returned.decision.errorFocus,'dwell');assert.equal(returned.decision.supportFollowups,1);
      const flips=[[short*1000+4000,'unit_enter','slide'],...[2,1,2].map((page,i)=>[short*1000+(2-i)*1000,'slide_page_view','slide',{page}])];
      assert.equal(shown(await candidate(d1,'ask','slide',flips,short)).inquiry.observed.slidePage,2);
      const wait=slow?165:105,editing=[[wait*1000+10000,'unit_enter','game'],[wait*1000+8000,'interactive_change','game'],
        [wait*1000+6000,'interactive_change','game'],[35000,'interactive_scroll','game'],[10000,'interactive_input','game']];
      const stalled=await candidate(d1,'ask','game',editing,wait,true),stallCycle=shown(stalled);
      assert.ok(stallCycle,`unproductive-stage candidate missing: ${JSON.stringify({d1,decision:stalled.decision,observation:stalled.study.observation,cycles:stalled.study.supportCycles})}`);
      assert.equal(stallCycle.inquiry.basis,'unproductive_stage_dwell');
      assert(!shown(await candidate(d1,'ask','game',[...editing,[1500,'interactive_input','game']],wait,true)));
    }
    const token=await student('selective','cue');
    const locked=(await api(token,'learning/learner-preferences')).data;assert.equal(locked.enabled,false);
    const rejected=await fetch(base+'learning/learner-preferences',{method:'POST',headers:{Authorization:'Bearer '+token,'X-Study-Arm':'B','Content-Type':'application/json'},body:JSON.stringify({answers:locked.record.answers,expectedRevision:locked.record.revision})});assert.equal(rejected.status,403);
    const record=async (task,values)=>api(token,'learning/event',{type:'interaction',payload:{unitId:point,chapterId:chapter,sceneType:'game',eventType:'courseware_challenge_result',data:{core_scene_version:'openmaic-core-v2',resource_id:point+':game',knowledge_point_id:point,scene_type:'game',independent:false,attempt_id:randomUUID(),evidence_scope:'openmaic_game_attempt',feedback_version:'openmaic-games-20261102-v1',parameters:{task,round:0,values}}}});
    const decision=()=>api(token,'learning/assistant/intervention',{unitId:point,chapterId:chapter,sceneType:'game',signal:{kind:'task_difficulty'}});
    await record('outputs',[2,5,6]);assert((await decision()).study.observation.d2.reasons.includes('selective_retry_space_reserved'));
    await record('outputs',[2,5,8]);const slip=await decision();assert.equal(slip.decision.errorFocus,'slip');assert.equal(slip.decision.supportFollowups,1);
    await api(token,`learning/proactive/${slip.decisionId}/resolution`,{resolution:'shown',exposureSource:'explicit_interaction',qualifiedVisible:false,fraction:0,visibleDurationMs:0,minimumFraction:0,minimumDurationMs:0});
    await api(token,`learning/proactive/${slip.decisionId}/resolution`,{resolution:'cue_closed'});
    await record('outputs',[2,5,7]);await record('reason',[1]);
    assert((await decision()).study.observation.d2.reasons.includes('selective_retry_space_reserved'));
    await record('reason',[2]);const concept=await decision();assert.equal(concept.decision.errorFocus,'concept');assert.equal(concept.decision.supportFollowups,1);assert(concept.study.observation.d2.reasons.includes('stage_progression_unlocked'));
    const reflectionToken=await student('standard','ask'),task=require('../app/shared/core-learning-task'),t=task.definitions[point];
    const comparison=t.groups.map(group=>{const option=t.conditions.find(o=>o.group===group);return {condition:option.id,values:option.values};});
    await api(reflectionToken,'learning/events',{events:[{type:'interaction',payload:{eventType:'courseware_exploration_observed',unitId:point,sceneType:'core',chapterId:chapter,timing:{clientAt:new Date(Date.now()-49000).toISOString()},data:{task_version:task.version,evidence_scope:'core_comparison_v1',task_id:t.id,attempt_id:'positive-comparison',parameters:{prediction:t.predictions.find(p=>p.id!==t.predictionForCorrect && p.id!=='uncertain').id,comparison}}}}]});
    const positive=await api(reflectionToken,'learning/assistant/intervention',{unitId:point,chapterId:chapter,sceneType:'core',signal:{kind:'exploration_reflection'}});
    assert(positive.study.supportCycles.some(c=>c.inquiry?.purpose==='reflection_opportunity'),'a 49-second-old completed comparison is still eligible');
    await checkPanels(`http://127.0.0.1:${port}/`);
  } finally {if(server.exitCode===null){const stopped=once(server,'exit');server.kill();await stopped;}fs.rmSync(dir,{recursive:true,force:true});}
}
(async()=>{checkPolicy();checkTrackers();checkCooldown();await checkStudy();await checkHttp();console.log('PASS Wave 6 preference policy, client clocks, response windows, two-stage reviews, exports and verified HTTP offers');})().catch(error=>{console.error(error);process.exitCode=1;});
