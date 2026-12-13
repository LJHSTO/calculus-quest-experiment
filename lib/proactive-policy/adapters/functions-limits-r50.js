'use strict';

const prior = require('./functions-limits-r37');
const bank = require('../../assessments/functions-limits-checks-r50');
const levels = new Set(['L0','L1','L2','L3','L4','L5']);

function valid(item, scope, level) {
  return item?.knowledgePointId===scope && levels.has(level);
}

function withBank(bank, prior, release) {
 const byId = new Map([...bank.common,...bank.specific,...(bank.local||[])].map(check=>[check.id,check]));
 function publicVerificationCheck(scope, level, id) {
  if(!id)id=bank.common.find(item=>item.knowledgePointId===scope)?.id;
  if(!byId.has(id))return prior.publicVerificationCheck(scope,level,id);
  const item=byId.get(id);
  if(!valid(item,scope,level))return null;
  const {prompt,options,figure,stage,subSkill}=item;
  return {id,prompt,options,figure,stage,subSkill,supportLevel:level,instrumentVersion:item.taskStage?item.instrumentVersion:bank.version,
    evidenceScope:'post_support_local_check',sourceQuestionId:item.sourceQuestionId};
 }

 const adapter = {
  ...prior, version:`functions-limits-adapter-${release}`, verificationVersion:bank.version, publicVerificationCheck,
  nextVerificationCheck(scope, level, last='', seen=[], questionId=''){
    const available=bank.specific.filter(item=>item.sourceQuestionId===questionId&&valid(item,scope,level));
    const pool=available.length?available:bank.common.filter(item=>valid(item,scope,level));
    const excluded=new Set([...seen,last]);
    const check=pool.find(item=>!excluded.has(item.id)&&!excluded.has(item.previousId));
    return check?publicVerificationCheck(scope,level,check.id):null;
  },
  gradeVerificationCheck(input){
    const item=byId.get(input.checkId);
    if(!item)return prior.gradeVerificationCheck(input);
    if(!valid(item,input.knowledgePointId,input.supportLevel))return null;
    const option=item.options.find(option=>option.value===input.response);
    if(!option)return null;
    return {checkId:item.id,stage:item.stage,supportLevel:input.supportLevel,response:option.value,
      correct:option.value===item.answer,responseLabel:option.label,correctResponse:item.answer,
      correctLabel:item.options.find(option=>option.value===item.answer).label,explanation:item.analysis};
  }
 };
 Object.defineProperty(adapter, 'withBank', { value: withBank });
 return Object.freeze(adapter);
}

module.exports = withBank(bank, prior, 'r50');
