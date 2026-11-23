'use strict';
const assert = require('node:assert/strict');
Object.assign(process.env, {
  LLM_PROVIDER:'openai-compatible', GRADING_LLM_PROVIDER:'openai-compatible',
  OPENAI_COMPATIBLE_BASE_URL:'https://model.example.invalid/v1', GRADING_BASE_URL:'https://model.example.invalid/v1',
  OPENAI_COMPATIBLE_API_KEY:'fixture', GRADING_API_KEY:'fixture', GRADING_MODEL:'class-test',
  OPENAI_COMPATIBLE_MODEL:'class-test', GRADING_WIRE_API:'chat-completions', OPENAI_COMPATIBLE_WIRE_API:'chat-completions',
  LLM_MAX_CONCURRENT:'48', GRADING_CONCURRENCY:'12', LLM_MAX_PENDING:'128'
});
const grading = require('../lib/agents/grading');
const originalFetch = global.fetch;
let active = 0, peak = 0;
global.fetch = async () => {
  active++;
  peak = Math.max(peak,active);
  await new Promise(resolve=>setTimeout(resolve,4));
  active--;
  const answer = {score:1,isCorrect:true,confidence:1,feedback:'正确',errorType:'none'};
  return {ok:true,json:async()=>({model:'class-test',choices:[{message:{content:JSON.stringify(answer)}}]})};
};
const makeQuestion = id=>({questionId:id,questionType:'short_answer',questionText:'一加一等于多少？',response:'二',referenceAnswer:'二',points:1});
(async()=>{
  const students = Array.from({length:48},(_,student)=>[makeQuestion(student+'a'),makeQuestion(student+'b')]);
  const results = await Promise.all(students.map(pair=>grading.gradeShortAnswers(pair)));
  assert.equal(peak,12);
  assert.equal(results.flat().length,96);
  assert(results.flat().every(result=>result.score===1 && result.gradingAudit.reportedModel==='class-test'));
  assert(results.flat().some(result=>result.gradingAudit.gradingQueueMs>0));
  const capacity = grading.queueLimits.concurrency + grading.queueLimits.maxPending;
  const batch = await Promise.all(Array.from({length:capacity+1},(_,i)=>grading.gradeOne(makeQuestion(i))));
  assert(batch.slice(0,-1).every(result=>result.score===1));
  const overflow = batch.at(-1);
  assert.equal(overflow.score,null);
  assert.equal(overflow.needsReview,true);
  assert.equal(overflow.gradingAudit.queueStatus,'MODEL_QUEUE_FULL');
  console.log('通过：48 人同时提交 96 道简答，评分按 12 路排队，满队列保留待复核状态。');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{global.fetch=originalFetch;});
