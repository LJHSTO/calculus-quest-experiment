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
assert.equal(catalog.counts.supportCheckItems,172);
assert.deepEqual(catalog.counts.finalSurveyByArm,{A:25,B:26,C:26});
assert.equal(section('core-activities').length,6);
assert.equal(section('onboarding-checks').length,4);
for(const [baselineCode,postCode] of [['B12','P10'],['B13','P11'],['B14','P12']]){
  const baseline=section('baseline-survey').find(q=>q.code===baselineCode);
  const post=section('final-survey').find(q=>q.code===postCode);
  assert.equal(post.reviewGroup,'A B C');
  assert.deepEqual(baseline.responseLabels,post.responseLabels);
  for(const item of [baseline,post]){
    assert.equal(item.responseLabels.length,5);
    assert.equal(item.allowNotApplicable,undefined);
    assert.equal(item.responseLabels[1],'不同意');
  }
}
for(const q of section('core-activities'))assert(q.reviewKnowledge&&q.reviewChapter&&q.question.includes('选做挑战'),q.id);
for(const [id,count] of [['form-x',8],['form-y',8],['formative',12],['retention',6],['transfer',3],['baseline-survey',17],['orientation-survey',1],['registration-survey',13],['final-survey',26],['midpoint-survey',1],['followup-survey',9],['regulation',4],['onboarding-sandbox',3]])assert.equal(section(id).length,count,id);
assert.equal(section('form-x').reduce((n,q)=>n+q.points,0),10);
for(const q of [...section('form-x'),...section('form-y'),...section('formative'),...section('retention'),...section('transfer'),...section('support-checks'),...section('stage-checks'),...section('targeted-checks')]){
  assert(q.reviewKnowledge&&q.reviewChapter,`题目需要章节和知识点：${q.id}`);
  if(q.figure?.src)assert(fs.existsSync(path.join(root,q.figure.src)),q.figure.src);
}
for(const id of ['baseline-survey','final-survey','followup-survey','midpoint-survey'])for(const q of section(id)){
  assert.equal(q.text,instrument.surveys.find(x=>x.id===q.id).text);
  assert(!/教师提供|飞书|自编/.test(q.source||''));
}
assert(section('final-survey').filter(q=>/^agent_fit_/.test(q.id)).every(q=>q.allowNotApplicable&&q.reviewGroup==='A B C'));
assert.equal(catalog.timeline[0].id,'prepare');assert.match(catalog.timeline[0].when,/注册\/登录/);
assert.match(catalog.timeline.find(s=>s.id==='midpoint').procedures.join(' '),/A、C 组分别查看小测记录、帮助使用次数和设置。B、C 组均可对照第 1 课前后/);
const html=fs.readFileSync(path.join(root,'flow-test.html'),'utf8');
for(const id of ['review-access','review-nav','content','sign-form','sign-status','review-history','refresh-history','signature-list'])assert(html.includes(`id="${id}"`),id);
for(const p of catalog.courseware)for(const c of p.resources)assert(fs.existsSync(path.join(root,'resources',c.root,c.file)),c.file);
assert.equal(bank.forVersion().ids.length,6);
console.log('当前教师材料：完整数学题、问卷、172道检查、章节和知识点；所有课件资源存在；新审阅界面及历史建议入口。');
