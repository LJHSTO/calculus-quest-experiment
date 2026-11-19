'use strict';
const figures=require('./assessment-figures-r11');
const version='regulation-transfer-r29-20261117';
const primaryOutcome='behavior_12';
const taskOrder=['sensor','rule_evidence','pause_case','worked_example_case'];
const nonAnswer=[{value:'__unknown__',label:'我不会'},{value:'__skip__',label:'暂不作答'}];
const question=(id,prompt,labels,answer,figure,analysis)=>({id,type:'single',prompt,options:[...labels.map((label,i)=>({value:'ABCD'[i],label})),...nonAnswer],answer,figure:figures.publicFigure(figure),analysis,maxScore:1});
const actions=[{value:'self_check',label:'先自己核对一次'},{value:'more_help',label:'再看具体一些的线索'},{value:'finish_help',label:'结束当前帮助'}];
const decisions=[{value:'stop',label:'可以结束这次帮助'},{value:'continue',label:'还需继续处理同一问题'},{value:'change',label:'应换一种帮助方式或问题'}];
const tasks=require('./regulation-transfer-r29-content.json');
const dimensions=require('../../app/shared/learner-preferences').dimensions;
const availableOption=(dimension,value)=>(dimension!=='D5'||value!=='request')&&(dimension!=='D4'||['inline','sidebar'].includes(value));
const behaviorCriteria=[
 {id:'evidence_based_decision',label:'依据自己的尝试作决定',levels:['提供的理由没有对应当前证据，或与自己的记录明显相反','提到了把握或困难，但与当前证据的联系较笼统','指出自己的具体尝试、解释或不确定点，说明该证据怎样支持当前决定']},
 {id:'decision_action_alignment',label:'执行与决定相符的行动',levels:['有可用且可见机会，但实际行动与所述目标无关，且没有解释调整原因','选择与行动部分相符，或只给出一般性理由','实际独立核对、使用针对性线索或结束帮助，与所述目标相符；合理改变计划也有依据']},
 {id:'evidence_based_update',label:'解释新例并调整后续帮助',levels:['仅以“做完了”或“看过了”为依据，没有解释新例证据','仅复述对错回执，或提到一个表现但未连接具体条件与下一步决定','指出新例中已能解释或仍有缺口的部分，并据此合理决定继续、结束或调整帮助']}
];
const scenarioCriteria=[
 {id:'identify_evidence',label:'识别情境中的有效证据',levels:['忽略或误解关键证据','提到一项一般性相关线索','指出与当前困难或独立理解直接相关的具体证据']},
 {id:'fit_decision',label:'使决定对应证据',levels:['决定与证据冲突或没有相关解释','方向可理解，但依据较笼统','清楚解释行动怎样解决当前缺口或保留已有独立能力；允许不同有依据的选择']},
 {id:'plan_verification',label:'提出独立核验或调整条件',levels:['没有可执行核验，或只说继续多用/少用帮助','提出检查，但没有明确独立性或改变决定的条件','提出撤去帮助后的新例、解释或对照检查，并说明何种证据会使决定改变']}
];
const fail=message=>{throw Object.assign(new Error(message),{status:400,code:'regulation_transfer_invalid'});};
const clone=x=>JSON.parse(JSON.stringify(x));
function task(id){if(!Object.hasOwn(tasks,id))fail('未知的新情境任务');return tasks[id];}
function publicQuestion(q){const {answer,analysis,...safe}=q;return clone(safe);}
function publicInstrument(){return {version,primaryOutcome,designBudgetSeconds:1200,helpPolicy:'same_authored_help_all_arms',order:taskOrder.map(id=>({id,kind:tasks[id].kind,title:tasks[id].title,budgetSeconds:tasks[id].budgetSeconds})),orientationSeconds:0,summarySeconds:60,transitionBufferSeconds:60,introduction:'接下来有几个新任务。你可以自己继续，也可以使用一条线索、请求更具体的线索或结束帮助。没有规定你必须多用或少用帮助，请按任务和自己的情况决定。每个真实任务最后都有一个大家都要做的小检查。这部分不使用前面的学习设置与回顾面板。',completionMessage:'已保存你的作答与说明。本次任务完成了，感谢参与。'};}
function publicTask(id,phase='attempt',options={}){
 const t=task(id),common={id:t.id,kind:t.kind,title:t.title,context:t.context,instrumentVersion:version,budgetSeconds:t.budgetSeconds};
 if(t.kind==='scenario'){if(!['attempt','reflect'].includes(phase))fail('情境任务阶段无效');return {...common,prompt:t.prompt,options:clone(t.options),currentSettings:clone(t.currentSettings),dimensions:dimensions.map(d=>({id:d.id,label:d.short,options:clone(d.options).filter(o=>availableOption(d.id,o[0]))}))};}
 if(phase==='attempt')return {...common,question:publicQuestion(t.initial),reasonPrompt:'请用一句话说明你的依据；暂时无法说明也可以如实填写。',confidenceOptions:[{value:'sure',label:'有把握'},{value:'unsure',label:'不太确定'},{value:'dont_know',label:'不知道'}]};
 if(phase==='support'){
  const level=options.level??0;if(![0,1,2].includes(level))fail('线索层级无效');
  return {...common,invitation:'要用一条线索检查你的依据吗？',choices:[{value:'hint',label:'看一条线索'},{value:'continue',label:'先自己再试'},{value:'decline',label:'这次不需要'}],help:level?clone(t.help.find(x=>x.level===level)):null,actions:clone(actions),maxHelpLevel:2};
 }
 if(phase==='check')return {...common,context:t.check.context||t.context,question:publicQuestion(t.check),helpAllowed:false,notice:'这是一道新的独立小检查，前面的线索暂时收起。'};
 if(phase==='reflect')return {...common,prompt:t.reflectionPrompt,decisions:clone(decisions)};
 fail('新情境任务阶段无效');
}
function gradeMath(id,phase,response){
 const t=task(id);if(t.kind!=='behavior'||!['initial','check'].includes(phase))fail('数学作答阶段无效');
 const q=t[phase],r=response==='unknown'?'__unknown__':response==='skip'?'__skip__':response;
 if(!q.options.some(o=>o.value===r))fail('数学作答选项无效');
 const skipped=r==='__skip__',unknown=r==='__unknown__';
 return {questionId:q.id,instrumentVersion:version,response:r,responseKind:skipped?'skipped':unknown?'dont_know':'answer',correct:skipped?null:r===q.answer,score:skipped?null:Number(r===q.answer),maxScore:1,complete:!skipped};
}
function normalizeSubmission(id,input,options={}){
 const t=task(id);if(!input||typeof input!=='object'||Array.isArray(input))fail('任务记录格式无效');
 const fields=t.kind==='behavior'?['initialAnswer','initialReason','confidence','helpChoice','actionChoice','decisionReason','actionNote','selfCheckAnswer','selfCheckReason','checkAnswer','checkReason','reflectionDecision','reflectionReason','skipped']:['choice','reason','verification','configPlan','skipped'];
 if(Object.keys(input).some(k=>!fields.includes(k)))fail('任务记录含有未知字段');
 const result={};for(const [key,value]of Object.entries(input)){
  if(key==='configPlan'){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>2)fail('请选择最多两项有关设置');for(const [id,v]of Object.entries(value)){const d=dimensions.find(x=>x.id===id);if(!d||!d.options.some(o=>o[0]===v)||!availableOption(id,v))fail('设置选项无效');}result[key]=clone(value);continue;}
  if(key==='skipped'){if(typeof value!=='boolean')fail('跳过状态无效');result[key]=value;continue;}
  if(typeof value!=='string'||value.length>600)fail('请将每段说明控制在600字以内');result[key]=value.trim();
 }
 const enums=t.kind==='behavior'?{confidence:['sure','unsure','dont_know'],helpChoice:['hint','continue','decline'],actionChoice:actions.map(x=>x.value),reflectionDecision:decisions.map(x=>x.value)}:{choice:t.options.map(x=>x.value)};
 for(const [field,values]of Object.entries(enums))if(result[field]!==undefined&&!values.includes(result[field]))fail('任务选择无效');
 if(t.kind==='behavior')for(const field of ['initialAnswer','checkAnswer','selfCheckAnswer'])if(result[field]!==undefined)result[field]=gradeMath(id,field==='checkAnswer'?'check':'initial',result[field]).response;
 if(options.complete&&!result.skipped){if(t.kind==='scenario'&&result.choice==='change'&&!Object.keys(result.configPlan||{}).length)fail('请选择需要调整的设置');const required=t.kind==='behavior'?['initialAnswer','confidence','helpChoice','actionChoice','checkAnswer','reflectionDecision']:['choice'];if(required.some(k=>result[k]===undefined))fail('请完成本任务的选择，或明确暂不作答');}
 return result;
}
function ratingCards(){return taskOrder.map(id=>({id,kind:tasks[id].kind,title:tasks[id].title,maxScore:6,criteria:clone(tasks[id].kind==='behavior'?behaviorCriteria:scenarioCriteria),guide:tasks[id].rationaleExample,scoringAnchors:clone(tasks[id].scoringAnchors||[]),dimensionEvidence:clone(tasks[id].dimensionEvidence||{}),scoringProcedure:'先标记具体证据、选择与实际行动、核验或调整条件三个信息点，再逐项依据0至2分标准判分；短语与完整句等价，不按字数、关键词个数或修改次数自动累加。只说回执答对或答错，更新项至多1分；有把握度、原解释或新条件的具体对应才可能得2分。先了解更多须指出要查的证据及它怎样改变决定；空泛观察不能得匹配或核验满分。',missingPolicy:'明确不作答、机会未显示、技术中断或无可解释记录时保留缺失；不要当成0分。已提供的无关理由才可按量规评0。可用短句、数式或勾选配合说明；不按文采、字数或术语给分。数学错误只另计数学分，只有与本人可见证据相冲突且未处理的决定才影响对应调节评分点。',...(tasks[id].kind==='behavior'?{mathKeys:{initial:{answer:tasks[id].initial.answer,analysis:tasks[id].initial.analysis},check:{answer:tasks[id].check.answer,analysis:tasks[id].check.analysis}}}:{})}));}
function summarizeRatings(ratings={}){
 if(!ratings||typeof ratings!=='object'||Array.isArray(ratings)||Object.keys(ratings).some(id=>!taskOrder.includes(id)))fail('评分任务编号无效');
 const byTask={};for(const id of taskOrder){const values=ratings[id];if(values===undefined||values===null){byTask[id]=null;continue;}if(!Array.isArray(values)||values.length!==3||values.some(x=>x!==null&&(!Number.isInteger(x)||x<0||x>2)))fail('每个任务需要三个0至2分的评分点，缺失为null');byTask[id]=values.some(x=>x===null)?null:values.reduce((a,b)=>a+b,0);}
 const total=ids=>ids.every(id=>byTask[id]!==null)?ids.reduce((s,id)=>s+byTask[id],0):null;
 return {instrumentVersion:version,primaryOutcome,behaviorScore:total(['sensor','rule_evidence']),behaviorMaxScore:12,behaviorCompletedTasks:['sensor','rule_evidence'].filter(id=>byTask[id]!==null).length,scenarioScore:total(['pause_case','worked_example_case']),scenarioMaxScore:12,byTask,combinedScore:null,scoringPolicy:'human_blind_rubric_no_automatic_credit_from_math_or_help_clicks'};
}
function mathSummary(responses={}){
 const items=[];for(const id of ['sensor','rule_evidence'])for(const phase of ['initial','check']){const r=responses[id]?.[phase];items.push(r===undefined?{questionId:tasks[id][phase].id,score:null,complete:false,responseKind:'missing'}:gradeMath(id,phase,r));}
 return {instrumentVersion:version,score:items.every(x=>x.complete)?items.reduce((s,x)=>s+x.score,0):null,maxScore:4,items,separateFromRegulationScore:true};
}
module.exports={version,primaryOutcome,taskOrder,publicInstrument,publicTask,gradeMath,normalizeSubmission,ratingCards,summarizeRatings,mathSummary};
