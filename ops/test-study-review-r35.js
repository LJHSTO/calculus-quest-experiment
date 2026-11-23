'use strict';
const assert=require('node:assert/strict');
const measures=require('../lib/assessments/three-arm-measures-registry');
const review=require('../app/shared/review-evidence');
const catalog=require('../lib/experiment-overview');
const math=require('../lib/assessments/functions-limits-registry');
const original=math.forVersion('functions-limits-blueprint-r34-20261119');
assert.equal(original.forms('X')[4].options.find(option=>option.value==='D').label,'两侧都趋近 4');
for(const phase of ['pre','post']){
  const item=math.forVersion().publicForm(phase,'X').items[4];
  assert.match(item.options.find(option=>option.value==='D').label,/平均值 4/);
  assert(!Object.hasOwn(item,'answer'));
}
assert.deepEqual(math.forVersion().forms('X')[4].answer,['C']);
assert.equal(math.delayedVersion(math.version),math.delayedVersion(original.version));
const regulation=require('../lib/assessments/regulation-transfer-r36');
const archivedRegulation=require('../lib/assessments/regulation-transfer-r34');
assert.deepEqual(archivedRegulation.publicTask('rule_evidence').question.options.map(o=>o.label),['能','不能','不确定']);
assert.deepEqual(regulation.publicTask('rule_evidence').question.options.map(o=>o.label),['只有甲有可能','甲和乙都有可能','只有乙有可能']);
assert(regulation.gradeMath('rule_evidence','initial','B').correct);
assert.equal(regulation.publicInstrument().allowTaskSkip,false);
for(const card of regulation.ratingCards().filter(q=>q.kind==='behavior')){
  assert.equal(card.scoringAnchors.length,9);
  for(const point of card.criteria){
    const examples=card.scoringAnchors.filter(a=>a.criterionId===point.id);
    assert.deepEqual(examples.map(a=>a.score),[0,1,2]);
    assert(examples.every(a=>a.example.length>10&&a.rule.length>5));
  }
}
const all=measures.current().surveys;
const older=measures.forVersion('three-arm-measures-functions-r35').surveys;
const survey=(list,id)=>list.find(q=>q.id===id);
assert.match(survey(older,'agent_fit_continuation').text,/结束这轮/);
assert.match(survey(measures.forVersion('three-arm-measures-functions-r36').surveys,'agent_fit_continuation').text,/还想再看一步时/);
const continuation=survey(all,'agent_fit_continuation');
assert.match(continuation.purpose,/独立尝试或再看一步/);
assert.match(continuation.notApplicableLabel,/没有完整经历/);
for(const id of ['followup_math_help','followup_regulation_help']){
  assert.equal(survey(older,id).options[9],'不愿回答');
  assert.equal(survey(all,id).options.length,9);
  assert.equal(survey(all,id).options[8],'没有使用额外帮助');
  assert.deepEqual(survey(all,id).exclusiveOptions,[9]);
}
for(const arm of ['A','B','C']){
  const items=all.filter(q=>q.group.split(' ').includes(arm));
  assert.equal(items.filter(q=>q.time==='前测前').length,6);
  assert.equal(items.filter(q=>q.time==='即时后测后').length,arm==='A'?26:27);
  const fit=items.filter(q=>q.measurementRole==='exploratory_dimension_experience');
  assert.deepEqual(fit.map(q=>q.dimension),['D1','D2','D3','D4','D5','D6']);
  assert(fit.every(q=>q.allowNotApplicable&&q.notApplicableLabel));
}
for(const id of ['rule','nearby','evidence']){
  const pre=all.find(q=>q.id==='baseline_efficacy_'+id),post=all.find(q=>q.id==='efficacy_'+id);
  assert.equal(pre.text,post.text);assert.deepEqual(pre.responseLabels,post.responseLabels);
}
assert(all.every(q=>!q.source?.includes('教师提供')&&!q.source?.includes('飞书')));
assert(all.filter(q=>q.source?.includes('BPNSFS')).length===8);
assert(catalog.questionnaireMap[0][1].includes('6项'));
assert(measures.forVersion('three-arm-measures-functions-r34').surveys.some(q=>q.id==='configuration_alignment'));
const start='2026-11-19T09:00:00Z',end='2026-11-19T09:08:00Z';
const common={id:'round',scope:'GH-01-K01',at:start,initiator:'agent_ask',seen:false,response:'no_response'};
assert(!review.isReviewable({...common,responseAt:end}),'internal expiration is not a student-observed invitation');
assert(review.isReviewable({...common,response:'accepted',responseAt:end}),'explicit interaction counts as an experience');
const used={...common,response:'accepted',seen:true,helpSeenAt:'2026-11-19T09:02:00Z',dialogue:[{at:'2026-11-19T09:04:00Z'}]};
const row=(id,at)=>({questionId:id,unitId:'GH-01-K01-formative',at});
const before=row('before','2026-11-19T09:03:00Z'),after=row('after','2026-11-19T09:05:00Z');
assert.equal(review.nextFormative(used,{phases:[{rounds:[used]}]},[before,after]),after);
assert.equal(review.nextFormative(used,{phases:[{rounds:[used,{...common,id:'next',at:'2026-11-19T09:04:30Z'}]}]},[after]),null);
assert.equal(review.configurationAt({...used,profileRevision:13},[{revision:12,at:start}]),null);
console.log('通过：问卷时点与适用组、六维体验、前后信心配对、真实帮助可见性、后续作答关联及历史版本。');
