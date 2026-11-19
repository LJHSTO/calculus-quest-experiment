'use strict';
const probes=require('./functions-limits-probes-r13');
const targeted=require('./functions-limits-targeted-checks-r16');
const {ids,revised}=require('./functions-limits-r34');

const common=ids.flatMap((knowledgePointId,i)=>Array.from({length:8},(_,j)=>{
  const q=probes.raw(i,j);
  return revised('support-checks',8*i+j+1,{...q,id:q.id+'-support',knowledgePointId});
}));
const specific=Object.values(targeted.pools).flat().map((q,i)=>revised('targeted-checks',i+1,q));
const byId=new Map([...common,...specific].map(q=>[q.id,q]));
function presentation(check){
  const updated=byId.get(check?.id);
  if(!updated)return check;
  return {...check,prompt:updated.prompt,figure:updated.figure,options:check.options.map(o=>{
    const choice=updated.options.find(x=>x.value===o.value);
    return choice?{...o,label:choice.label}:o;
  })};
}
module.exports={common,specific,presentation};
