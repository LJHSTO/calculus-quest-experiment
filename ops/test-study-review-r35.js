'use strict';
const assert=require('node:assert/strict');
const measures=require('../lib/assessments/three-arm-measures-registry');
const review=require('../app/shared/review-evidence');
const catalog=require('../lib/experiment-overview');
const all=measures.current().surveys;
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
