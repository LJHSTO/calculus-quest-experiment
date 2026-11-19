'use strict';
const prior=require('./functions-limits-r14');
const version='functions-limits-readable-r28-20261117';
function forms(form='X'){
  const p=prior.variants[form];
  return prior.forms(form).map((old,i)=>{
    const q=structuredClone(old);q.id=q.id.replace('fl-r14-','fl-r28-');q.pairId=q.pairId.replace('FLR14','FLR28');q.instrumentVersion=version;
    if(i===7){
      q.rubric[2].criterion=`给出输入与1的距离小于${Number((p.e/2).toFixed(8))}或更小的有效范围；日常语言、区间或不等式均可，须明确不包含使输出误差达到上限的端点。`;
      q.rubric[3].criterion='说明输入偏差放大2倍成为输出偏差，所以所给范围内的每个输入都符合要求；接受等价日常语言，不要求特定符号。';
    }
    if(i===8){
      q.question='图中给出了输入1附近两段完整规则及单独的实心点。当输入从左、右两侧越来越靠近1时，输出分别趋近哪个数？两侧是否有共同的趋近目标（也叫双侧有限极限）？';
      q.options=q.options.map(o=>({...o,label:o.label.replace('双侧有限极限存在','两侧有共同的趋近目标').replace('双侧极限不存在','两侧没有共同的趋近目标')}));
    }
    if(i===10)q.options=q.options.map(o=>({...o,label:o.label.includes('求导数')?`该点不连续，因为输入${p.a}时的输出恰好等于0`:o.label}));
    q.readabilityRevision={version,kind:'equivalent_plain_language_and_rubric',learnerValidation:'pending_cognitive_interviews'};return q;
  });
}
function questions(phase,form){if(!['pre','post','retention'].includes(phase))throw Error('无效测量阶段');return forms(form||({pre:'X',post:'Y',retention:'Z'}[phase])).map(q=>({...q,id:q.id.replace('fl-r28-','fl-r28-'+phase+'-')}));}
function publicForm(phase,form){const selected=form||({pre:'X',post:'Y',retention:'Z'}[phase]);return {...prior.publicForm(phase,selected),instrumentVersion:version,items:questions(phase,selected).map(({answer,analysis,rubric,referenceAnswer,commentPrompt,hasAnswer,...q})=>q)};}
module.exports={...prior,version,forms,questions,publicForm};
