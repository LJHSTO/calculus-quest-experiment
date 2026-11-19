'use strict';
const assert=require('node:assert/strict'),review=require('../app/shared/review-evidence');
const history=[{revision:1,at:'2026-11-17T08:00:00Z',answers:{}},{revision:2,at:'2026-11-17T10:00:00Z',answers:{}}];
const base={id:'round',at:'2026-11-17T09:00:00Z',initiator:'agent_ask',seen:true,response:'accepted',depth:'L2',followups:0,check:'none'};
const accepted=review.episode(base,history);
assert.equal(accepted.configuration.revision,1);
assert.equal(accepted.timeline.find(s=>s.title==='讲解').text,'已接受，还未展开正文');
assert.equal(accepted.timeline.some(s=>s.title==='打开讲解'),false);
for(const response of ['declined','postponed','pending','no_response']){
 const episode=review.episode({...base,response},history);
 assert.equal(episode.timeline.some(s=>['讲解','打开讲解'].includes(s.title)),false,'unaccepted invitation never fabricates help');
 assert.equal(episode.timeline.at(-1).tone,'neutral');
}
for(const initiator of ['learner','agent_cue']){
 const episode=review.episode({...base,initiator,helpSeenAt:base.at,check:'incorrect',followups:1},history);
 assert.equal(episode.timeline.some(s=>s.title==='我的选择'),false,'direct and manual help do not invent an invitation acceptance');
 assert.match(episode.timeline.find(s=>s.title==='打开讲解').text,/继续交流 1 次/);
 assert.equal(episode.timeline.at(-1).tone,'retry');
}
assert.equal(review.episode({...base,profileRevision:9},history).configuration,null,'never substitute a different configuration for a missing explicit binding');
assert.equal(review.episode({...base,check:'skipped'},history).timeline.at(-1).text,'选择暂不检查');
assert.equal(review.episode({...base,helpSeenAt:base.at,check:'correct'},history).timeline.at(-1).tone,'success');
console.log('PASS: review timelines preserve actual choices, configuration binding, missing exposure and separate independent-check outcomes.');
