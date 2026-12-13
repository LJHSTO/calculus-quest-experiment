'use strict';

const prior = require('./functions-limits-r50');
const bank = require('../../assessments/functions-limits-checks-r52');

const practice = require('../../assessments/functions-limits-stage-checks');
const base = prior.withBank({...bank,local:practice.items}, prior, 'r52');

function nextVerificationCheck(scope,level,last='',seen=[],questionId='',context={}){
  // A review always checks the skill measured by the selected quiz question.
  const stagePool=practice.items.filter(item=>item.knowledgePointId===scope&&item.taskStage===context.stageId);
  if(questionId||!stagePool.length)return base.nextVerificationCheck(scope,level,last,seen,questionId);
  const excluded=new Set([...seen,last]);
  const remaining=stagePool.filter(item=>!excluded.has(item.id));
  const previous=context.results?.find(result=>stagePool.some(item=>item.id===result.checkId));
  const transfer=previous?previous.correct===true:context.correct===true;
  const difficulty=transfer?'transfer':'practice';
  const item=remaining.find(candidate=>candidate.difficulty===difficulty)||remaining[0];
  if(!item)return null;
  const check=base.publicVerificationCheck(scope,level,item.id);
  if(!check)return null;
  return {...check,selection:{stageId:context.stageId,difficulty:item.difficulty,
    basis:previous?'previous_stage_check':typeof context.correct==='boolean'?'verified_stage_attempt':'first_stage_practice',
    priorCheckId:previous?.checkId||null,priorCorrect:previous?previous.correct:context.correct??null,
    error:context.misconception||null,alreadyIssued:stagePool.length-remaining.length}};
}
module.exports=Object.freeze({...base,nextVerificationCheck});
