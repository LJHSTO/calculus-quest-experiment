'use strict';

const core = require('../app/shared/core-learning-task');
const stages = require('../app/shared/study-stages');
const preferences = require('../app/shared/learner-preferences');
const { surveyEvidence, surveyScales } = require('./three-arm-analysis');
const { scoreObjectiveQuestion } = require('./course-assessment');
const regulation65 = require('./assessments/regulation-transfer-r65');
const regulation55 = require('./assessments/regulation-transfer-r55');
const crypto = require('node:crypto');

const lessons = new Set(stages.order);
const scenes = new Set(['game','simulation','mindMap','visualization3d','interactive','animation','slide','video','3d']);
const interactions = new Set(['interactive_click','interactive_change','interactive_drag_end','interactive_submit','lecture_reasoning_step',
  'parameter_commit','courseware_interaction_change','courseware_prediction_made','courseware_representation_switched',
  'courseware_attempt_submitted','courseware_challenge_result','courseware_observable_evidence_captured','courseware_hint_used','courseware_reset_used']);
const validRating = v => Number.isInteger(v) && v >= 1 && v <= 5;
const emptyPair = () => ({n:0, before:0, after:0, up:0, same:0, down:0});
function addPair(pair, before, after) {
  if (!Number.isFinite(before) || !Number.isFinite(after)) return;
  pair.n++;
  pair.before += before;
  pair.after += after;
  pair[after > before ? 'up' : after < before ? 'down' : 'same']++;
}
function emptyLesson(id) {
  return {id, visited:0, attempts:0, starters:0, completed:0, assessedSteps:0, firstWrong:0, retried:0,
    recovered:0, observations:0, checks:0, correct:0, decisions:0, silent:0, offered:0, visible:0, engaged:0};
}
function createGroup(source, run, arm, protocol) {
  return {
    source, arm, fingerprint:run.protocolFingerprint || null, runtime:run.teamRuntimeFingerprint || run.previewRuntimeFingerprint || null,
    measures:run.teamSurveyInstrumentVersion || protocol?.measuresVersion || null, math:run.assessmentVersion || null,
    delayed:run.delayedVersion || null, regulation:run.regulationVersion || null, n:0, configured:0,
    logs:{observed:0, events:0, clicks:0, changes:0, blocked:0, rejected:0, hints:0, issues:0},
    lessons:stages.order.map(emptyLesson), scenes:{}, signals:{}, surveys:{}, surveyCompleted:{}, pairs:{}, scales:{},
    items:{}, outcomes:{}, mathPairs:{}, effort:emptyPair(), decisions:{}, plans:{},
    settings:preferences.dimensions.map(d=>({id:d.id,label:d.short,initial:{},last:{},n:0,changed:0,edited:0,reasonNotes:0}))
  };
}
function activity() {
  return {events:0, clicks:0, changes:0, blocked:0, rejected:0, hints:0, issues:0,
    points:new Set(), original:new Map(), seen:new Set(), scenes:new Map()};
}
function observeEvent(log, p) {
  const d=p.data||{}, type=p.eventType;
  if (!type || p.source==='authored_playback' || d.counts_as_student_evidence===false || d.source==='authored_playback') return;
  if (p.research?.beforeFirstLessonCalibration) { log.blocked++; return; }
  log.events++;
  if (['ui_click','click','interactive_click'].includes(type)) log.clicks++;
  if (['ui_change','interactive_change','parameter_commit','interactive_drag_end'].includes(type)) log.changes++;
  if (['client_error','navigation_failed','navigation_failure','runtime_error','courseware_error','lecture_fallback'].includes(type)) log.issues++;
  const point=String(p.unitId||d.unitId||d.knowledge_point_id||'').replace(/-formative$/,'');
  if (!lessons.has(point)) return;
  if (['unit_enter','repeat_unit_enter','slide_page_view','knowledge_scene_select','courseware_stage_enter'].includes(type)||interactions.has(type)) log.points.add(point);
  if (type==='courseware_hint_used') log.hints++;
  if (d.core_scene_version && ['courseware_challenge_result','courseware_observable_evidence_captured','courseware_attempt_submitted'].includes(type)) {
    const verified=core.verifyOriginalEvent(point,d,type);
    if (!verified) {log.rejected++;return;}
    const key=JSON.stringify([point,type,verified.attemptId]);
    if (log.seen.has(key)) return;
    log.seen.add(key);
    if (!log.original.has(point)) log.original.set(point,[]);
    log.original.get(point).push({eventType:type,data:d});
  }
  const kind=type==='slide_page_view'?'slide':d.scene_type || d.sceneType || p.sceneType;
  if (!scenes.has(kind) || !(interactions.has(type) || ['slide_page_view','courseware_page_loaded','courseware_scene_visible','knowledge_scene_select'].includes(type))) return;
  const key=point+'/'+kind;
  if (!log.scenes.has(key)) log.scenes.set(key,{point,kind,actions:0,submissions:0,hints:0,reads:0,reveals:0});
  const scene=log.scenes.get(key);
  if (interactions.has(type)) scene.actions++;
  if (type==='courseware_hint_used') scene.hints++;
  if (type==='lecture_reasoning_step') scene.reveals++;
  if (['courseware_challenge_result','courseware_attempt_submitted'].includes(type)) scene.submissions++;
  if (['courseware_observable_evidence_captured','slide_page_view'].includes(type)) scene.reads++;
}
function addActivity(group, log, entries) {
  if (log.events) group.logs.observed++;
  for (const key of Object.keys(group.logs)) if (key!=='observed') group.logs[key]+=log[key];
  for (const [key,s] of log.scenes) {
    const row=group.scenes[key] ||= {id:s.point,kind:s.kind,n:0,actions:0,submissions:0,hints:0,reads:0,reveals:0};
    row.n++;
    for (const key of ['actions','submissions','hints','reads','reveals']) row[key]+=s[key];
  }
  for (const lesson of group.lessons) {
    if (log.points.has(lesson.id)) lesson.visited++;
    for (const entry of entries.filter(e=>e.point===lesson.id)) {
      lesson.offered++;
      if (entry.visible) lesson.visible++;
      if (entry.accepted || entry.followedUp) lesson.engaged++;
    }
    const history=log.original.get(lesson.id);
    if (!history) continue;
    const summary=core.summarizeOriginal(lesson.id,history);
    if (summary?.sceneVersion!==core.originalVersion) continue;
    lesson.starters++;
    if (summary.completed) lesson.completed++;
    const firstError=new Set(),attempted=new Set(),retried=new Set(),recovered=new Set();
    for (const {admitted,value} of summary.records) {
      if (value.kind==='observation') {lesson.observations++;continue;}
      if (!admitted) {group.logs.rejected++;continue;}
      lesson.attempts++;
      const step=value.completionStage;
      if (firstError.has(step)) {
        retried.add(step);
        if (value.correct) recovered.add(step);
      } else if (!attempted.has(step) && !value.correct) firstError.add(step);
      attempted.add(step);
    }
    lesson.assessedSteps+=attempted.size;
    lesson.firstWrong+=firstError.size;
    lesson.retried+=retried.size;
    lesson.recovered+=recovered.size;
  }
}
function addDecision(group, point, signal, action) {
  if (!lessons.has(point) || signal==='student_requested_alternative') return;
  const lesson=group.lessons.find(l=>l.id===point);
  const key=/^[a-z_]{1,60}$/.test(signal)?signal:'other';
  const signalRow=group.signals[key] ||= {total:0,silent:0};
  signalRow.total++;lesson.decisions++;
  if (action==='stay_silent') {signalRow.silent++;lesson.silent++;}
}
function addSurveys(group, run, protocol, records) {
  if (!protocol || protocol.fingerprint!==run.protocolFingerprint) return;
  const {answers,instrument,items}=surveyEvidence(run,protocol,records);
  if (!instrument) return;
  const questions=new Map(instrument.surveys.map(q=>[q.id,q]));
  const stages=new Map();
  for (const item of items) {
    const q=questions.get(item.itemId);
    if (!q || !item.itemCode || !/^[BPF]\d{2}[①②]?$/.test(item.itemCode)) continue;
    const code=item.itemCode;
    const row=group.surveys[code] ||= {code,stage:item.stage,title:q.construct,type:q.type,
      options:q.options||q.responseLabels||[],counts:[],valid:0,missing:0,na:0,unknown:0,excluded:0,invalid:0,correct:0,unsure:0};
    if (item.responseState==='structurally_not_applicable') {row.excluded++;continue;}
    if (!stages.has(item.stage)) stages.set(item.stage,true);
    const value=item.response;
    const choices=q.type==='multi_choice'?value:[value];
    const validChoices=Array.isArray(choices)&&choices.length>0&&choices.length<=(q.maxSelect??row.options.length)
      &&new Set(choices).size===choices.length&&choices.every(v=>Number.isInteger(v)&&v>=1&&v<=row.options.length)
      &&(choices.length===1||!choices.some(v=>q.exclusiveOptions?.includes(v)));
    if (item.responseState==='not_applicable') row.na++;
    else if (item.responseState==='unable_to_judge') row.unknown++;
    else if (item.responseState==='missing') {row.missing++;if(!q.optional)stages.set(item.stage,false);}
    else if (item.responseState!=='answered'||item.expectedInstrumentVersion!==instrument.version||
      (row.options.length&&!validChoices)) {
      row.invalid++;stages.set(item.stage,false);
    } else {
      row.valid++;
      if (row.options.length) for(const option of choices)row.counts[option-1]=(row.counts[option-1]||0)+1;
      if (item.ruleScore===1) row.correct++;
      if (item.uncertain) row.unsure++;
    }
  }
  for (const [key,complete] of stages) {
    const row=group.surveyCompleted[key] ||= {n:0,complete:0};
    row.n++;if (complete) row.complete++;
  }
  const mixed=run.dataUse==='team_test'&&!run.teamSurveyInstrumentVersion&&run.teamBaselineInstrumentVersion&&run.teamBaselineInstrumentVersion!==instrument.version;
  for (const [name,ids] of Object.entries(surveyScales(instrument))) {
    if (!ids?.length || (mixed&&name.startsWith('baseline'))) continue;
    const values=ids.map(id=>answers[id]);
    if (!values.every(validRating)) continue;
    const row=group.scales[name] ||= {n:0,total:0};
    row.total+=values.reduce((a,b)=>a+b,0)/values.length;row.n++;
  }
  if (mixed) return;
  for (const before of questions.values()) {
    if (!before.code?.startsWith('B')||!before.pairedCode||before.type!=='rating') continue;
    const after=instrument.surveys.find(q=>q.code===before.pairedCode);
    if (!after||before.text!==after.text||before.scale!==after.scale||JSON.stringify(before.responseLabels)!==JSON.stringify(after.responseLabels))continue;
    const a=answers[before.id],b=answers[after.id];
    const pair=group.pairs[before.code] ||= {...emptyPair(),afterCode:after.code};
    if (validRating(a)&&validRating(b)) addPair(pair,a,b);
  }
}
function addQuestion(group, phase, form, q, row, score, index) {
  const key=phase+'/'+form+'/'+q.id;
  const item=group.items[key] ||= {phase,form,number:index+1,title:q.question||q.prompt||q.id,id:q.id,n:0,received:0,unknown:0,unverified:0,scored:0,full:0,points:0,max:q.points};
  item.n++;
  if (!row) return;
  item.received++;
  if (['__unknown__','"__unknown__"','["__unknown__"]'].includes(row.response))item.unknown++;
  if (!Number.isFinite(score)||score<0||score>q.points) {item.unverified++;return;}
  item.points+=score;item.scored++;
  if (score===q.points) item.full++;
  if (phase==='formative') {
    const lesson=group.lessons.find(l=>l.id===form);
    lesson.checks++;
    if (score===q.points) lesson.correct++;
  }
}
function formativeScore(q, row) {
  if (!row || row.response==null || row.response===''||q.type==='short_answer') return null;
  let context;
  try { context=JSON.parse(row.research_context_json); } catch {return null;}
  if (context?.instrumentVersion!==q.instrumentVersion||context.questionDigest!==crypto.createHash('sha256').update(JSON.stringify(q)).digest('hex'))return null;
  const score=scoreObjectiveQuestion(q,row.response);
  if (row.score==null||score.score!==Number(row.score)||score.maxScore!==Number(row.max_score)||Number(score.isCorrect)!==Number(row.is_correct))return null;
  return score.score;
}
function addOutcomes(group, member, run, records, session) {
  for (const [phase,score] of Object.entries(member.scores)) {
    if (!score)continue;
    const row=group.outcomes[phase] ||= {n:0,total:0,max:score.max};
    row.n++;row.total+=score.value;
  }
  const {pre,post}=member.scores;
  if (pre&&post&&pre.max===post.max&&['XY','YX'].includes(run.assessmentOrder)) {
    const pair=group.mathPairs[run.assessmentOrder] ||= emptyPair();
    addPair(pair,pre.value,post.value);
  }
  const effort=slot=>records.find(r=>r.kind==='phase_effort'&&r.slot===slot)?.document?.value;
  addPair(group.effort,effort('S1'),effort('S2'));
  for (const r of records) {
    if (!['first_lesson_calibration','review','final_review'].includes(r.kind))continue;
    const d=r.document,choice=d.action||d.decision;
    if(d.decisionStatus==='not_applicable'&&!choice)continue;
    const row=group.decisions[r.kind] ||= {keep:0,change:0,no_exposure:0,other:0};
    row[['keep','change','no_exposure'].includes(choice)?choice:'other']++;
  }
  const regulation=[regulation65,regulation55].find(instrument=>instrument.version===session?.version);
  if (regulation&&run.regulationVersion===session.version) {
    const evidence=regulation.automaticEvidence({events:JSON.parse(session.events||'[]'),responses:{}});
    for (const [task,record] of Object.entries(evidence.behavior)) {
      const row=group.plans[task] ||= {as_planned:0,subset:0,expanded:0,replaced:0,skipped:0,pending:0,judged:0,correct:0};
      row[record.planExecution?.relation||'pending']++;
      if (record.inspectionJudgment) {row.judged++;if(record.inspectionJudgment.correct)row.correct++;}
    }
  }
}
function addSettings(group, history) {
  const revisions=history.filter(r=>r.configurationWindow?.kind!=='common_baseline'||group.arm==='A').sort((a,b)=>a.revision-b.revision);
  for (const [i,d] of preferences.dimensions.entries()) {
    const row=group.settings[i], option=value=>d.options.find(o=>o[0]===value)?.[1];
    const answers=revisions.map(r=>r.answers?.[d.id]);
    const first=option(answers[0]?.value),last=option(answers.at(-1)?.value);
    if (!first||!last)continue;
    row.initial[first]=(row.initial[first]||0)+1;row.last[last]=(row.last[last]||0)+1;
    row.n++;if (first!==last)row.changed++;
    if (answers.some(a=>a?.value!==answers[0].value))row.edited++;
    if (answers.some(a=>String(a?.note||'').trim()))row.reasonNotes++;
  }
}
module.exports={createGroup,activity,observeEvent,addActivity,addDecision,addSurveys,addQuestion,formativeScore,addOutcomes,addSettings};
