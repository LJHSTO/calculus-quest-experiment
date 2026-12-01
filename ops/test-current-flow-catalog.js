'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const route=require('../data/multi-scene-learning-route.json');
const bank=require('../lib/assessments/functions-limits-registry');
const instrument=require('../lib/assessments/three-arm-measures-registry').current();
const catalog=require('../lib/flow-test-materials').build({route,protocol:{fingerprint:'test-current-catalog',arms:['A','B','C'],primaryOutcome:'behavior_12'}});
const section=id=>catalog.sections.find(s=>s.id===id).items;
assert.equal(catalog.measuresVersion,instrument.version);
assert.equal(catalog.counts.currentStudyKnowledgePoints,6);
assert.equal(catalog.counts.currentMathItems,37);
assert.equal(catalog.counts.supportCheckItems,96);
assert.deepEqual(catalog.counts.finalSurveyByArm,{A:26,B:27,C:27});
assert.equal(section('core-activities').length,6);
assert.equal(section('onboarding-checks').length,5);
assert.deepEqual(instrument.surveys,require('../lib/assessments/three-arm-measures-r40').surveys,'操作介绍更新与实验问卷保持独立');
for(const q of section('core-activities'))assert(q.reviewKnowledge&&q.reviewChapter&&q.question.includes('选做挑战'),q.id);
for(const [id,count] of [['form-x',8],['form-y',8],['formative',12],['retention',6],['transfer',3],['baseline-survey',17],['final-survey',27],['midpoint-survey',1],['followup-survey',9],['regulation',3]])assert.equal(section(id).length,count,id);
assert.equal(section('form-x').reduce((n,q)=>n+q.points,0),10);
for(const q of [...section('form-x'),...section('form-y'),...section('formative'),...section('retention'),...section('transfer'),...section('support-checks'),...section('targeted-checks')]){
  assert(q.reviewKnowledge&&q.reviewChapter,`题目需要章节和知识点：${q.id}`);
  if(q.figure?.src)assert(fs.existsSync(path.join(root,q.figure.src)),q.figure.src);
}
for(const id of ['baseline-survey','final-survey','followup-survey','midpoint-survey'])for(const q of section(id)){
  assert.equal(q.text,instrument.surveys.find(x=>x.id===q.id).text);
  assert(!/教师提供|飞书|自编/.test(q.source||''));
}
assert(section('final-survey').filter(q=>/^agent_fit_/.test(q.id)).every(q=>q.allowNotApplicable&&q.reviewGroup==='A B C'));
assert.equal(catalog.timeline[0].id,'prepare');assert.match(catalog.timeline[0].when,/注册\/登录/);
assert.match(catalog.timeline.find(s=>s.id==='midpoint').procedures.join(' '),/A、C组按指引自行回想/);
const html=fs.readFileSync(path.join(root,'flow-test.html'),'utf8');
for(const id of ['review-access','review-nav','content','sign-form','sign-status','review-history','refresh-history','signature-list'])assert(html.includes(`id="${id}"`),id);
for(const p of catalog.courseware)for(const c of p.resources)assert(fs.existsSync(path.join(root,'resources',c.root,c.file)),c.file);
assert.equal(bank.forVersion().ids.length,6);
console.log('当前教师材料：完整数学题、问卷、96道检查、章节和知识点；所有课件资源存在；新审阅界面及历史建议入口。');
