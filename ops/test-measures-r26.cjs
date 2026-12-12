'use strict';
const assert=require('node:assert/strict');
const legacy=require('../lib/assessments/three-arm-design-v1');
const registry=require('../lib/assessments/three-arm-measures-registry');
const latest=registry.current();
const r26=registry.forVersion('three-arm-measures-functions-r26-20261116');
const r41=registry.forVersion('three-arm-measures-functions-r41');
const r42=registry.forVersion('three-arm-measures-functions-r42-20261129');
const r45=registry.forVersion('three-arm-measures-functions-r45');
const r51=registry.forVersion('three-arm-measures-functions-r51');
assert.equal(legacy.version,'three-arm-measures-functions-r19-20261114');
assert.equal(legacy.surveys.filter(q=>q.id.startsWith('scenario_')).length,2);
assert.equal(legacy.surveys.find(q=>q.id==='pa_verify_habit').allowNotApplicable,undefined);
assert.equal(r26.surveys.length,50);assert.equal(r26.pilotOnlySurveys.length,2);
assert.equal(r26.onboardingChecks.length,2);
assert.match(r26.onboardingChecks.find(q=>q.id==='operation_help_entry').text,/怎样找到知点/,'r26 wording remains frozen');
const r54=registry.forVersion('three-arm-measures-functions-r54');
assert.equal(latest.version,'three-arm-measures-functions-r55');
assert.deepEqual(r51.surveys,r45.surveys);
const trustCodes=new Set(['B10','B11','B12','P17a','P17b','P17c']);
assert.deepEqual(r54.surveys.filter(q=>!trustCodes.has(q.code)),r51.surveys.filter(q=>!trustCodes.has(q.code)));
assert.deepEqual(latest.commonFeatureIntroduction.map(item=>item.label),['提醒条件','提醒间隔','讲解方式','显示位置','提醒方式','继续帮助']);
assert.doesNotMatch(JSON.stringify(latest.commonFeatureIntroduction),/提醒灵敏度|讲解深浅|帮助授权|好处是|代价是/);
for(const item of latest.onboardingChecks){
  const previous=r45.onboardingChecks.find(q=>q.id===item.id);
  assert.equal(item.correctValue,previous.correctValue);
  for(const option of item.options.filter(o=>o.value!==item.correctValue))assert.notEqual(option.label,previous.options.find(o=>o.value===option.value).label);
}
for(const code of ['B10','B11','B12']){
  assert.equal(r54.surveys.find(q=>q.code===code).notApplicableValue,'unknown');
  assert.equal(r51.surveys.find(q=>q.code===code).allowNotApplicable,undefined);
  assert.equal(registry.forVersion('three-arm-measures-functions-r43-20261129').surveys.find(q=>q.code===code).notApplicableValue,'unknown');
}
assert.equal(r54.surveys.length,57);
assert.equal(latest.surveys.length,54);
const byCode=code=>latest.surveys.find(q=>q.code===code);
for(const code of ['B12','B13','B14','P10','P11','P12']){
  assert.deepEqual(byCode(code).responseLabels,['非常不同意','不同意','既不同意也不反对','同意','非常同意']);
  assert(!byCode(code).allowNotApplicable);
}
for(let index=1;index<=15;index++){
  const after=byCode('P'+String(index).padStart(2,'0'));
  assert.equal(byCode(after.pairedCode).pairedCode,after.code);
}
assert.equal(byCode('B18').time,'操作指引后');
assert.deepEqual(latest.ruleKeys,{B18:2,P15:1});
assert.equal(byCode('P20').unableToJudgeLabel,'遇到过但无法判断');
assert.equal(byCode('P21').options.length,4);
assert.equal(byCode('P26').options[1],'页面请我自己回想刚才的学习经历');
assert.equal(latest.registration.length,13);
assert.equal(latest.pilotOnlySurveys.length,0);
assert.equal(latest.surveys.filter(q=>q.time==='前测前').length,17);
for(const [arm,count]of [['A',25],['B',26],['C',26]])assert.equal(latest.surveys.filter(q=>q.time==='即时后测后'&&q.appliesTo.includes(arm)).length,count);
assert.ok(latest.surveys.filter(q=>q.time!=='三天后主要测验完成后').every(q=>q.stageLabel&&q.purpose&&q.appliesTo&&q.measurementRole));
assert.ok(latest.surveys.every(q=>!q.id.startsWith('scenario_')));
assert.ok(r26.pilotOnlySurveys.every(q=>q.researchUse==='pilot_only'));
assert.equal(r26.surveys.find(q=>q.id==='pa_verify_habit').allowNotApplicable,true);
for(const old of legacy.surveys.filter(q=>/^(autonomy|competence|baseline_efficacy|efficacy_)/.test(q.id)))assert.equal(r26.surveys.find(q=>q.id===old.id).text,old.text);
assert.deepEqual(latest.understanding,[]);assert.deepEqual(r26.understanding,[]);assert.equal(r26.teacherOnlyUnderstanding.length,6);
assert.equal(latest.onboardingChecks.length,4);assert.equal(latest.commonFeatureIntroduction.length,6);
assert.deepEqual(latest.onboardingChecks.map(q=>q.id),['operation_help_entry','operation_end_help','operation_check','operation_authorize']);
for(const q of latest.onboardingChecks){assert.notEqual(q.scoredAsOutcome,true);assert.ok(q.options.some(o=>o.value===q.correctValue));}
const proactiveCheck=latest.onboardingChecks.find(q=>q.id==='operation_help_entry');
assert.equal(proactiveCheck.correctValue,'proactive_trigger');
assert.match(proactiveCheck.text,/还没有主动点击“知点”/);
assert.match(proactiveCheck.options.find(o=>o.value===proactiveCheck.correctValue).label,/可能根据学习线索和设置主动提醒/);
assert.match(proactiveCheck.options.find(o=>o.value===proactiveCheck.correctValue).label,/我也能主动打开/);
assert.match(proactiveCheck.options.find(o=>o.value===proactiveCheck.correctValue).label,/决定是否接受或结束帮助/);
assert.match(proactiveCheck.explanation,/主动提供知识提示或帮助邀请/);
assert.match(proactiveCheck.explanation,/主动打开知点提问/);
assert.equal(r42.onboardingChecks.find(q=>q.id==='operation_help_entry').correctValue,'proactive_trigger');
assert.match(r42.onboardingChecks.find(q=>q.id==='operation_help_entry').options.find(o=>o.value==='proactive_trigger').label,/结合学习线索和当前设置主动提醒/,'r42 wording remains frozen');
assert.match(r41.onboardingChecks.find(q=>q.id==='operation_help_entry').text,/怎样找到知点/,'r41 wording remains frozen');
assert.equal(latest.surveys.filter(q=>q.measurementRole==='manipulation_check').length,2);
assert.equal(registry.forVersion('unavailable'),null);assert.equal(registry.forProtocol({measuresVersion:latest.version,instruments:legacy}),null);
const frozen={...legacy,origin:'frozen historical wording'};assert.equal(registry.forProtocol({measuresVersion:legacy.version,instruments:frozen}).origin,'frozen historical wording');
latest.surveys[0].text='changed local copy';assert.notEqual(registry.current().surveys[0].text,'changed local copy');
console.log('r26 measurement contract passed: legacy preserved, core scales unchanged, pilot-only separation, applicability/NA, common operations, manipulation checks and frozen protocol resolution.');
