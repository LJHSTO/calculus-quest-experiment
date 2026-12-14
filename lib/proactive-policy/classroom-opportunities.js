"use strict";

const core = require('../../app/shared/core-learning-task');
const nativeObservation = require('../../resources/open-maic/主动探索证据/native-task-observation');
function observedOriginal(point,p,version){
  const details=originalDetails(point,p,version);
  const canonical=point==='GH-01-K01'&&p.task==='reason'?{...p,values:[core.reasonIndex(p.round,p.values[0])]}:p;
  const observation=version===core.originalVersion && nativeObservation.describe(point,canonical);
  return observation?{...details,...observation}:details;
}
function originalDetails(point,p,version){
  const v2=version===core.originalVersion;
  switch(point){
    case 'GH-01-K01': {
      const second=p.round===1;
      if(p.task==='reason'){
        const labels=second?['2(x − 1)(x − 2)','(x − 1)(x − 2)','(x − 2)(x + 1)']
          :['同一个新输入得到不同输出，所以两条规则不同。','两个已知输入的输出都相同，所以两条规则相同。','新输入的输出不同，说明其中一条规则算错了。'];
        return {round:p.round+1,task:second?'构造第三条规则':'解释反例的依据',studentReason:labels[core.reasonIndex(p.round,p.values[0])]};
      }
      const [x,a,b]=p.values;
      const ruleA=second?'3x−1':'2x+1',ruleB=second?'x²+1':'x²+x+1';
      const ruleALabel=second?'丙':'甲',ruleBLabel=second?'丁':'乙';
      const check=[];
      if(a!==(second?3*x-1:2*x+1))check.push(ruleALabel+'的代入计算');
      if(b!==(second?x*x+1:x*x+x+1))check.push(ruleBLabel+'的代入计算');
      return {round:p.round+1,task:'选择新输入并计算输出',chosenNewInput:x,ruleA,ruleB,ruleALabel,ruleBLabel,studentOutputA:a,studentOutputB:b,needsRecheck:check};
    }
    case 'GH-01-K02': return {ruleKind:p.rule||'linear',rule:p.rule==='holeAssigned'||p.case_index===2?'空心圈和实心点':p.rule==='quadratic'?'y=x²':p.rule_outputs?'y=2x+1 和 y=x²+2':'y=2x+1',
      targetX:p.x,studentHeight:p.height,operation:p.method==='drag'?'拖动':'填写纵坐标',
      ...(p.rule_outputs?{studentRuleOutputs:p.rule_outputs}:{}),
      ...(Number.isFinite(p.nearby_height)?{studentHoleHeight:p.nearby_height,studentSolidHeight:p.height}:{})};
    case 'GH-01-K03': {
      if(p.task==='reason')return {round:p.round+1,task:'解释横轴位置与变化方向的关系',studentReason:{
        A:'只要两端都在横轴下方，这一段就会上升',
        B:'比较两端的纵坐标，右端更高就是上升，右端更低就是下降',
        C:'只要两端的横坐标都是正数，这一段就会上升'
      }[p.values[0]]};
      return {round:p.round+1,studentEndpointHeights:p.values.slice(0,p.round===3?4:3),goal:p.round===0?'低于横轴，第一段上升':p.round===1?'高于横轴，第一段下降':'高于横轴，中段水平，末段下降'};
    }
    case 'GH-02-K01': {
      const base={functionIndex:p.func_index,rule:['(x²−4)/(x−2)','sin(x)/x','(√x−2)/(x−4)'][p.func_index],target:[2,0,4][p.func_index],studentEstimate:p.final_estimate};
      if(Number.isFinite(p.initial_estimate))base.studentInitialEstimate=p.initial_estimate;
      return v2?{...base,leftFar:p.observations[0],leftNear:p.observations[1],rightFar:p.observations[2],rightNear:p.observations[3],
        recheckTrend:p.check_part!=='point_change'&&Math.abs(p.final_estimate-[4,1,.25][p.func_index])>=1e-6,
        recheckPoint:p.check_part!=='trend'&&p.point_change!=='unchanged',
        studentPointChangeJudgment:{unchanged:'趋近值保持不变',new_point:'趋近值也变成 −1',uncertain:'根据现有观察无法判断'}[p.point_change]}
        :{...base,leftObservation:p.observations[0],rightObservation:p.observations[1]};
    }
    case 'GH-02-K02': return {mode:['可去间断','跳跃间断','无界趋势','连续函数'][p.mode],target:p.a,distance:p.epsilon,left:{x:p.left_x,y:p.left_y},right:{x:p.right_x,y:p.right_y},
      ...(p.judgment?{studentClassification:{same:'两侧趋向同一个有限数',different:'两侧趋向不同的有限数',unbounded:'两侧都在增大，没有有限趋近值'}[p.judgment]}:{})};
    case 'GH-02-K03': return {round:p.round,studentLeftLimit:p.values[0],studentRightLimit:p.values[1],
      recheckSide:p.values[0] !== (p.round===0?-1:5)?'左':p.values[1] !== (p.round===0?4:5)?'右':'',
      ...(p.task==='repair_decision'?{studentRepairDecision:p.values[2]==='can'?'可以只改点值':'只改点值不能修复'}:{studentRepairValue:p.values[2]})};
    default: return p;
  }
}
function collectOriginal(rows,point,now){
  const records=rows.map(row=>({row,at:Date.parse(row.created_at||''),value:core.verifyOriginalEvent(point,row.payload?.data,row.payload?.eventType)}))
    .filter(r=>r.value&&Number.isFinite(r.at)&&r.at<=now).sort((a,b)=>a.at-b.at);
  const latest=records.at(-1);
  if(!latest||now-latest.at>300000)return null;
  const version=latest.value.sceneVersion,nativeV2=version===core.originalVersion;
  // Earlier required stages remain evidence of this core task even when a
  // beginner takes more than five minutes. The triggering event must be fresh.
  const scoped=records.filter(r=>r.value.sceneVersion===version&&(nativeV2||now-r.at<=300000));
  const payloads=scoped.map(r=>r.row.payload);
  const summary=core.summarizeOriginal(point,payloads);
  if(!summary)return null;
  const scene=core.originalScenes[point],failures=new Set(),admitted=[];
  for(const [i,entry] of scoped.entries()){
    if(nativeV2&&entry.value.kind==='attempt'&&!summary.records[i].admitted)continue;
    admitted.push(entry);
    if(now-entry.at>300000)continue;
    if(entry.value.correct===true)failures.clear();
    else if(entry.value.correct===false&&entry.value.completionStage===summary.completionStage){
      // The enriched reason is graded, so distinct traps supply distinct evidence.
      const {basis,...submitted}=entry.value.observed;
      failures.add(JSON.stringify([entry.value.completionStage,submitted,entry.value.misconceptionCode||null]));
    }
  }
  const stageRecords=new Map();
  for(const entry of admitted)stageRecords.set(entry.value.completionStage,entry);
  const sources=[...new Set([...stageRecords.values(),...admitted.slice(-16)])].sort((a,b)=>a.at-b.at);
  const labelEntry=entry=>({stageId:entry.value.completionStage,...observedOriginal(point,entry.value.observed,version)});
  const observed={...observedOriginal(point,summary.observed,version),stageId:summary.completionStage,misconceptionCode:summary.misconceptionCode};
  if(nativeV2)observed.completedStages=summary.completedStages;
  if(point==='GH-02-K02')observed.comparisons=(nativeV2?[...stageRecords.values()]:admitted.slice(-6)).map(labelEntry);
  else if(nativeV2)observed.priorStageObservations=[...stageRecords.values()].filter(r=>r.value.completionStage!==summary.completionStage).map(labelEntry);
  const errorFocus=summary.latestCorrect===false?core.originalErrorFocus(point,summary.completionStage,summary.observed):'';
  const conceptualError=errorFocus==='concept';
  return {verified:true,originalScene:true,originalVersion:version,taskId:summary.taskId,stageId:summary.completionStage,attemptId:summary.attemptId,topic:summary.topic,
    latestAt:latest.at,latestType:latest.row.payload.eventType,
    sources:sources.map(({row,value})=>({id:row.id,sourceType:'interaction',eventType:row.payload.eventType,capturedAt:row.created_at,
      taskId:value.taskId,stageId:value.completionStage,attemptId:value.attemptId,serverRechecked:true})),
    comparisonCount:summary.comparisonCount,comparisonVerified:Boolean(summary.comparisonVerified),predictionMismatch:Boolean(summary.predictionMismatch),
    reflectionEligible:Boolean(summary.reflectionEligible&&(!nativeV2||summary.kind==='observation')),
    correct:summary.correct,completed:summary.completed,latestCorrect:summary.latestCorrect,verifiedAttempt:summary.verifiedAttempt,
    stageCount:summary.stageCount,requiredCount:summary.requiredCount,distinctFailures:failures.size,conceptualError,
    ...(errorFocus?{errorFocus,invitation:core.perspectiveCollision(point,errorFocus,observed)}:{}),
    curiosity:scene.curiosity,reflectionPrompt:point==='GH-02-K02'?(nativeV2?'对照刚才各情形的左右读数，它们分别支持怎样的有限趋近或无界趋势？':'两种情形中，左右读数为什么一个共同趋近，另一个不同？'):scene.instruction,
    observed};
}

// A comparison is a learning opportunity, and its conclusion can be checked
// against the shared task contract. The student's mouse movements alone cannot
// establish a misunderstanding or justify a challenge.
function collect(rows, point, now = Date.now(),sceneType) {
  const task = core.definitions[point];
  if (!task) return null;
  const original=!sceneType||sceneType===core.originalScenes[point]?.sceneType?collectOriginal(rows,point,now):null;
  if(sceneType&&sceneType!=='core')return original;
  const entries = [];
  for (const row of rows) {
    const payload = row.payload || {};
    const data = payload.data || {};
    if (data.counts_as_student_evidence === false || data.emission_source === 'authored_playback'
      || data.source === 'authored_playback') continue;
    const at = Date.parse(row.created_at || '');
    if (!Number.isFinite(at) || at > now || now - at > 5 * 60 * 1000) continue;
    const type = payload.eventType;
    const value = type === 'courseware_exploration_observed' ? core.verifyObservation(point, data)
      : type === 'courseware_challenge_result' ? core.verifyAttempt(point, data) : null;
    if (!value || !value.completed || !value.observation) continue;
    entries.push({row,at,type,value});
  }
  entries.sort((a,b)=>a.at-b.at || Number(a.type==='courseware_challenge_result')-Number(b.type==='courseware_challenge_result'));
  const latest = entries.at(-1);
  if (!latest||original&&original.latestAt>=latest.at) return original;
  const related = entries.filter(e=>e.value.attemptId===latest.value.attemptId);
  const comparison = related.find(e=>e.type==='courseware_exploration_observed');
  const result = latest.type==='courseware_challenge_result'?latest:null;
  // A revised answer is new evidence. An identical replay of the same answer
  // and state does not create another failure or opportunity.
  const failures = new Map();
  for (const item of entries.filter(e=>e.type==='courseware_challenge_result')) {
    if (item.value.correct) failures.clear();
    else failures.set(`${item.value.attemptId}:${item.value.verification}`, item);
  }
  const sources = [...new Set([comparison,latest,...failures.values()].filter(Boolean))].map(e=>({
    id:e.row.id, sourceType:'interaction', eventType:e.type, capturedAt:e.row.created_at,
    taskId:e.value.taskId,attemptId:e.value.attemptId,serverRechecked:true
  }));
  const parameters=latest.row.payload.data.parameters;
  const observed={prediction:task.predictions.find(p=>p.id===parameters.prediction)?.label,
    comparison:parameters.comparison.map(entry=>({condition:task.conditions.find(c=>c.id===entry.condition)?.label,values:entry.values})),
    ...(result?{conclusion:task.answers.find(a=>a.id===parameters.verification)?.label,correct:result.value.correct}:{})};
  return {verified:true,taskId:task.id,attemptId:latest.value.attemptId,topic:task.topic,
    latestAt:latest.at,latestType:latest.type,sources,comparisonCount:latest.value.comparisonCount,
    comparisonVerified:Boolean(comparison),predictionMismatch:latest.value.predictionMismatch,
    correct:result?.value.correct??null, completed:Boolean(result),
    stageId:'core:verify',distinctFailures:failures.size,...(result?.value.correct===false?{conceptualError:true,errorFocus:'concept',invitation:core.perspectiveCollision(point,'concept',{...observed,stageId:'core:verify'})}:{}),curiosity:task.curiosity,
    reflectionPrompt:task.verification,observed};
}

// Dialogue can resume after the five-minute opportunity window. Its stage
// follows the durable submissions in this learning generation, independently
// of whether the policy may initiate another intervention.
function interactiveTaskState(scope, sceneType, events = [],{extension=false}={}) {
  const task=core.definitions[scope],native=core.originalScenes[scope];
  if(!task||!native||!sceneType||sceneType==='slide')return null;
  const base={scope,sceneType,isUnfinishedInteractiveTask:true,completedStages:[],observed:{}};
  if(extension){
    const advanced=require('../../app/shared/core-advanced-challenge');
    const last=events.filter(e=>e.eventType==='core_extension_submitted'&&e.data?.extension_version===advanced.version
      &&e.data.scope===scope&&e.data.source==='optional_extension'&&e.data.counts_as_student_evidence!==false&&e.data.emission_source!=='authored_playback')
      .map(e=>advanced.grade(scope,e.data.response)).filter(Boolean).at(-1);
    const checks=last?advanced.checks(scope,last.answer):[];
    const failed=checks.filter(check=>!check.passed);
    const observed={task:advanced.tasks[scope].prompt,latestCorrect:last?.correct??null};
    if(last){
      observed.studentAnswer=last.answer;
      observed.needsRecheck=failed.map(check=>check.label);
      if(failed.length){
        observed.nextCue=failed[0].cue;
        observed.feedback=`上次核验时，「${failed[0].label}」还需调整。`;
        if(failed[0].calculation)observed.feedback=`上次提交的终点减起点是 ${failed[0].calculation}，题目要求净升高 5。`;
      }
    }
    return {...base,stageId:'extension',isUnfinishedInteractiveTask:last?.correct!==true,observed};
  }
  if(sceneType==='core'){
    let attempt,observation;
    for(const {eventType,data} of events){
      if(!data||data.counts_as_student_evidence===false||[data.source,data.emission_source].includes('authored_playback'))continue;
      if(eventType==='courseware_exploration_observed'&&core.verifyObservation(scope,data))observation=data;
      if(eventType==='courseware_challenge_result'&&core.verifyAttempt(scope,data))attempt=data;
    }
    const verified=attempt&&core.verifyAttempt(scope,attempt);
    const sameAttempt=!observation||observation.attempt_id===attempt?.attempt_id;
    const passed=verified?.correct===true&&sameAttempt;
    return {...base,isUnfinishedInteractiveTask:!passed,stageId:observation||attempt?'core:verify':'core:compare',
      completedStages:passed?['comparison','verification']:observation||attempt?['comparison']:[],
      observed:{conclusion:sameAttempt&&task.answers.find(a=>a.id===verified?.verification)?.label||'',latestCorrect:sameAttempt?verified?.correct:null}};
  }
  if(sceneType!==native.sceneType){
    const grade=require('../assisted-game-evidence').grade;
    const attempt=events.filter(e=>e.eventType==='courseware_challenge_result'&&e.data?.scene_type===sceneType)
      .map(e=>grade(e.data,scope)).filter(value=>typeof value==='boolean').at(-1);
    const required=interactiveTaskState(scope,native.sceneType,events);
    return {...base,stageId:'scene:'+sceneType,completedStages:required.completedStages,
      isUnfinishedInteractiveTask:attempt!==true&&required.isUnfinishedInteractiveTask||attempt===false};
  }
  const nativeV2=events.filter(event=>event.data?.core_scene_version===core.originalVersion);
  const summary=core.summarizeOriginal(scope,nativeV2)||core.summarizeOriginal(scope,events);
  const visit=events.findLast(event=>event.eventType==='courseware_stage_enter'&&core.validStage(scope,event.data?.stageId));
  const entered=visit?.data.stageId;
  const retrying=visit?.data.reset===true&&!events.slice(events.lastIndexOf(visit)+1).some(event=>{
    const attempt=core.verifyOriginalEvent(scope,event.data,event.eventType);
    return attempt?.completionStage===entered&&attempt.correct===true;
  });
  const required=scope==='GH-02-K01'&&['trend','point_change'].includes(entered)?['trend','point_change']:summary?.requiredStages||core.requiredOriginalStages[scope];
  if(summary?.sceneVersion===core.legacyOriginalVersion){
    const done=summary.completed&&(summary.correct===true||summary.kind==='observation');
    return {...base,stageId:summary.completionStage,completedStages:done?[summary.completionStage]:[],isUnfinishedInteractiveTask:!done,
      observed:observedOriginal(scope,summary.observed,summary.sceneVersion)};
  }
  const attempts=summary?.stageAttempts||[],passed=attempts.filter(a=>a.correct).map(a=>a.completionStage);
  if(passed.length===required.length&&summary?.completionStage==='construction:3'&&(!entered||entered==='construction:3')){
    const record=summary.records.at(-1).value;
    return {...base,stageId:record.completionStage,completedStages:passed,isUnfinishedInteractiveTask:record.correct!==true,
      observed:observedOriginal(scope,record.observed,record.sceneVersion)};
  }
  const observedMode=summary?.kind==='observation'?'class:'+summary.comparisonGroup:'';
  const current=entered||(summary?.verifiedAttempt&&summary.latestCorrect===false?summary.completionStage:
    observedMode||required.find(id=>!attempts.some(a=>a.completionStage===id))||required.find(id=>!passed.includes(id))||required.at(-1));
  const record=observedMode===current?summary:attempts.find(a=>a.completionStage===current);
  const observed=record?observedOriginal(scope,record.observed,record.sceneVersion):{};
  return {...base,stageId:current,stageNumber:required.indexOf(current)+1,requiredCount:required.length,
    completedStages:passed,submittedStages:summary?.completedStages||[],isUnfinishedInteractiveTask:passed.length<required.length||current==='construction:3'||retrying,
    observed:{...observed,stageId:current,latestCorrect:record?.correct??null}};
}

module.exports = {collect,interactiveTaskState,observedOriginal};
