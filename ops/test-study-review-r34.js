'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const math=require('../lib/assessments/functions-limits-registry');
const instrument=require('../lib/assessments/three-arm-measures-registry');
const outcome=require('../lib/proactive-outcomes/functions-limits-r34');
const regulation=require('../lib/assessments/regulation-transfer-r34');
const checks=require('../lib/assessments/functions-limits-checks-r34');

const historic=math.forVersion(require('../lib/assessments/functions-limits-r34').version);
math.verifyFigureAssets(path.join(__dirname,'..'));
for(const form of ['X','Y']){
  const bank=historic.forms(form);
  assert.equal(bank.length,8);
  assert.equal(bank.reduce((n,q)=>n+q.points,0),10);
  for(const item of bank.filter(q=>q.type==='single')){
    assert.equal(item.answer.length,1);
    assert(item.options.some(o=>o.value===item.answer[0]));
  }
  for(const phase of ['pre','post']){
    const items=historic.publicForm(phase,form).items;
    assert(items.every(q=>q.allowBlankOnSubmit&&!Object.hasOwn(q,'answer')&&!Object.hasOwn(q,'rubric')));
    assert(items[3].figure.src.endsWith('04.svg'));
    assert(items[4].figure.src.endsWith('05.png'));
  }
}
const oldMath=require('../lib/assessments/functions-limits-r32');
assert.deepEqual(math.forVersion(oldMath.version).forms('Y'),oldMath.forms('Y'));
for(const stage of ['retention','transfer']){
  const rows=outcome.publicStage(stage).items;
  assert(rows.every(q=>q.allowBlankOnSubmit&&!q.options.some(o=>o.value==='skip')));
  const blanks=Object.fromEntries(rows.map(q=>[q.id,'__unanswered__']));
  assert.equal(outcome.grade(stage,blanks).score,0);
  assert(outcome.grade(stage,blanks).results.every(r=>r.responseKind==='submitted_blank'));
  assert.equal(outcome.grade(stage,{}),null);
  assert(outcome.forVersion('functions-limits-delayed-r31-20261117').publicStage(stage).items[0].options.some(o=>o.value==='skip'));
}
assert.equal(checks.common.length,48);assert.equal(checks.specific.length,48);
const surveys=instrument.forVersion('three-arm-measures-functions-r34').surveys;
const confidence=id=>surveys.find(q=>q.id===id).text;
for(const key of ['rule','nearby','evidence'])assert.equal(confidence('baseline_efficacy_'+key),confidence('efficacy_'+key));
for(const arm of ['A','B','C'])assert.equal(surveys.filter(q=>q.time==='即时后测后'&&q.group.split(' ').includes(arm)).length,arm==='A'?21:22);
for(const id of ['sensor','rule_evidence']){
  assert(!regulation.publicTask(id,'attempt').newEvidence);
  assert(!regulation.publicTask(id,'check').newEvidence);
  assert(regulation.publicTask(id,'reflect').newEvidence);
  const q=regulation.publicTask(id,'check').question;
  assert.equal(q.options.filter(o=>regulation.gradeMath(id,'check',o.value).correct).length,1);
  assert.throws(()=>regulation.normalizeSubmission(id,{reflectionDecision:'invalid'}));
}
assert.equal(regulation.summarizeRatings({sensor:[2,2,2],rule_evidence:[2,2,2]}).behaviorScore,12);
console.log('通过：两套卷、历史版本、图表、空题交卷、96 道检查、三组问卷、两道调节任务及独立评分。');
