'use strict';
const prior=require('./regulation-transfer-r32');
const version='regulation-transfer-r34-20261119';
const options=labels=>labels.map((label,i)=>({value:'ABCD'[i],label}));
const tasks={
  sensor:{
    title:'要不要采信这条自动提示？',context:'仪表有两栏：“这一刻的读数”和“靠近这一刻时的趋势”。知点留下旧便签：“读数是 8。”今天要填的是趋势栏。',
    initial:'根据第 5 分钟附近的完整曲线，可以直接把 8 填进趋势栏吗？',initialOptions:['可以','需要改','现有信息不够'],initialKey:'B',
    evidence:['两边的曲线','第 5 分钟的实心点','旧便签'],actions:{inspect:'拖动读数线',hint:'打开便签的上下文',continue:'保留判断，直接核对下一台仪表'},
    facts:{left:'从左边靠近 5，读数接近 6。',right:'从右边靠近 5，读数接近 6。',hint:'这张便签回答的是第 5 分钟当时的读数。'},
    check:'另一台仪表第 3 分钟实测为 12。从左边靠近 3 时曲线接向 12，右边的数据还没载入。此时趋势栏能填什么？',checkOptions:['确定是 12','确定不是 12','等待右边的记录'],checkKey:'C',
    newEvidence:'右段数据已载入。从右边靠近 3 时，曲线接向 15。',update:['填共同趋势为 12','标记两侧没有共同趋势','重新打开左右曲线核对'],
    outcomes:['记录单已填入 12。','记录单已标记两侧没有共同趋势。','已重新展开两侧记录：左侧接向 12，右侧接向 15。'],
    guide:'初次应区分点值 8 与两侧趋势 6。右段未载入时证据不足；载入后左右分别接向 12、15。'
  },
  rule_evidence:{
    title:'应当查哪一条记录？',context:'分发机换了程序。编号 1、2 已实测，表里也列出了甲、乙两种程序对编号 3、4 的预测。',
    table:[['编号','机器实测','甲预测','乙预测'],['1','2','2','2'],['2','4','4','4'],['3','尚未测','6','6'],['4','尚未测','8','10']],
    initial:'现有记录能认定机器一定用甲吗？',initialOptions:['能','不能','不确定'],initialKey:'B',evidence:['编号 1','编号 2','编号 3','编号 4'],
    actions:{inspect:'实测一个编号',hint:'先看一条线索',continue:'按已有信息继续'},facts:{three:'实测编号 3，机器发出 6。',four:'实测编号 4，机器发出 10。',hint:'先看两种预测在哪一行分开。'},
    check:'另一台机器上，丙、丁都预测编号 5 发出 9。对编号 6，丙预测 11，丁预测 13。如果实测编号 5 得 9，可以排除谁？',checkOptions:['丙','丁','两者都排除','谁也排除不了'],checkKey:'D',
    newEvidence:'新记录已揭开：实测编号 6，机器发出 13。',update:['把丙移出候选表','把丁移出候选表','保留两者并查看编号 6 的对照','打开固定线索'],
    outcomes:['候选表中剩下丁。','候选表中剩下丙。','已展开编号 6 的对照：实测 13，丙预测 11，丁预测 13。','已打开线索：逐个比较实测值和候选程序的预测。'],
    guide:'编号 1、2 不能识别甲；编号 4 可区分两种预测。新机器的编号 5 不能排除任何一方，编号 6 的实测与丙不合。'
  }
};
const invalid=()=>{throw Object.assign(new Error('请核对当前任务的选项。'),{status:400});};
function question(id,phase){
  const t=tasks[id],check=phase==='check',q={id:id+'-'+phase,type:'single',prompt:t[phase],options:options(t[phase+'Options']),maxScore:1};
  if(!check&&t.table)q.table=t.table;
  if(!check&&id==='sensor')q.figure={src:'assets/assessment/functions-limits-r34/sensor.png',width:880,height:310,alt:'横轴为时间。第 5 分钟，左右线段接到高度 6 的空圈，实心点高度为 8。',caption:'空心圈表示线段靠近的位置，实心点表示当时的读数。'};
  return q;
}
function publicTask(id,phase='attempt'){
  if(id==='pause_case')return {...prior.publicTask(id,phase),instrumentVersion:version,context:'小林独立读对了两张图。新图里有多个空心点，他把一个空心点读成了实际值。他说：“我想先看清这个点。旁边的提示一打开，图就变小了。刚才看的例子我跟得上，换一张却又拿不准。”'};
  const t=tasks[id];if(!t)invalid();
  const base={id,kind:'behavior',title:t.title,instrumentVersion:version,context:phase==='attempt'?t.context:''};
  if(phase==='attempt')return {...base,question:question(id,'initial'),evidence:options(t.evidence)};
  if(phase==='support')return {...base,actions:Object.entries(t.actions).map(([value,label])=>({value,label})),invitation:'现在想怎样核对？'};
  if(phase==='check')return {...base,question:question(id,'check'),notice:'先独立核对这台新设备。'};
  return {...base,newEvidence:t.newEvidence,decisions:options(t.update)};
}
function gradeMath(id,phase,response){
  const t=tasks[id];if(!t||!['initial','check'].includes(phase))invalid();
  const skip=['__skip__','__unknown__'].includes(response);
  if(!skip&&!options(t[phase+'Options']).some(o=>o.value===response))invalid();
  const correct=response==='__skip__'?null:response===t[phase+'Key'];
  return {instrumentVersion:version,questionId:id+'-'+phase,response,responseKind:response==='__skip__'?'skipped':response==='__unknown__'?'dont_know':'answer',correct,score:correct===null?null:Number(correct),maxScore:1,complete:correct!==null};
}
function normalizeSubmission(id,input){
  if(id==='pause_case')return prior.normalizeSubmission(id,input);
  const t=tasks[id];if(!t||!input||Array.isArray(input))invalid();
  const enums={initialAnswer:options(t.initialOptions),initialReason:options(t.evidence),checkAnswer:options(t.checkOptions),reflectionDecision:options(t.update)};
  for(const [key,v] of Object.entries(input)){
    if(key==='reflectionReason'){if(typeof v!=='string'||v.length>600)invalid();}
    else if(!enums[key]?.some(o=>o.value===v))invalid();
  }
  return Object.fromEntries(Object.entries(input).map(([k,v])=>[k,v.trim()]));
}
function ratingCards(){return prior.ratingCards().map(c=>{
  if(!tasks[c.id])return c;
  const t=tasks[c.id];return {...c,title:t.title,guide:t.guide,scoringProcedure:'独立评三个维度，各 0–2 分。看首次标出的证据、实际所查材料或独立继续的决定，以及读到统一新记录后的操作与短句。',criteria:[
    {id:'evidence_based_decision',label:'选择证据',levels:['与判断无关','有关系但不能区分解释','选中了区分解释的证据']},
    {id:'action',label:'决定与行动',levels:['与证据冲突且未核对','采取有关操作，但不足以核验','核对能解决困难，或证据充足后独立继续']},
    {id:'update',label:'据新证据更新',levels:['忽略新记录','提及新记录，未联系行动','操作和说明都与新记录对应']}
  ],scoringAnchors:[{case:'短句和操作一起判读',example:t.guide,rule:'先按证据是否能区分解释记分，再评实际操作与新记录后的处理。'}],
    dimensionEvidence:{initialReason:options(t.evidence).map(o=>o.value+' = '+o.label).join('；'),inspections:Object.entries(t.facts).map(([k,v])=>k+' = '+v).join('；'),reflectionDecision:options(t.update).map(o=>o.value+' = '+o.label).join('；')},mathKeys:{initial:{answer:t.initialKey,analysis:t.guide},check:{answer:t.checkKey,analysis:t.guide}}};
});}
function mathSummary(responses={}){
  const items=Object.keys(tasks).flatMap(id=>['initial','check'].map(phase=>{const v=responses[id]?.[phase]??responses[id]?.[phase+'Answer'];return v?gradeMath(id,phase,v):{questionId:id+'-'+phase,complete:false,score:null};}));
  return {instrumentVersion:version,items,maxScore:4,score:items.every(q=>q.complete)?items.reduce((n,q)=>n+q.score,0):null,separateFromRegulationScore:true};
}
function publicInstrument(){const p=prior.publicInstrument();return {...p,version,compactEvidence:true,order:p.order.map(x=>({...x,title:tasks[x.id]?.title||x.title}))};}
module.exports={...prior,version,publicInstrument,publicTask,gradeMath,normalizeSubmission,mathSummary,ratingCards,
  facts:id=>tasks[id].facts,outcome:(id,choice)=>tasks[id].outcomes['ABCD'.indexOf(choice)],
  summarizeRatings:input=>({...prior.summarizeRatings(input),instrumentVersion:version})};
