'use strict';

const prior = require('./regulation-transfer-r53');
const {behaviorSummary} = require('../../app/shared/learner-preferences');
const version = 'regulation-transfer-r54-20261210';
const options = entries => entries.map(([value,label]) => ({value,label}));
const tasks = {
  sensor: {
    conclusionPrompt: '两侧图像都已载入。函数在 x = 3 处连续吗？',
    conclusions: options([['continuous','连续'],['discontinuous','不连续'],['unsure','我还不确定']]),
    correct: 'discontinuous',
    decisions: options([
      ['A','看到知点的简短结论后，直接采用'],
      ['B','先用提示找要核对的地方，再看两侧靠近该点时的高度'],
      ['C','请知点给出完整解法，由它比较两侧'],
      ['D','遇到这种读图题时，关闭知点的帮助']
    ]),
    evidenceExample: '2 号图左边靠近 5，右边靠近 7。下次先用提示定位，再核对两边的高度。'
  },
  rule_evidence: {
    conclusionPrompt: '两次实测都已返回。哪套方案还符合实测？',
    conclusions: options([['model_c','只有丙'],['model_d','只有丁'],['both','两套都符合'],['unsure','我还不确定']]),
    correct: 'model_d',
    decisions: options([
      ['A','先测两条曲线预测不同的位置，再决定是否看知点的示例'],
      ['B','请知点直接选模型，省去自己选点和比较'],
      ['C','遇到这种选模型的题时，关闭知点的帮助'],
      ['D','前两次测量符合知点推荐的模型时，就选这个模型']
    ]),
    evidenceExample: '两套方案在 x = 6 都预测 10，到 x = 8 才分开。下次先测预测不同的位置，再决定是否看示例。'
  }
};

function publicInstrument(){
  const instrument = prior.publicInstrument();
  return {...instrument,version,separateReflectionConclusion:true,introduction:[
    '任务 1–2 · 看图检查知点的建议\n先判断知点的建议，再选要看的记录。换一张图自己判断。拿到新记录后，分别回答图上能得出什么结论、下次遇到这类题怎么用知点。',
    '任务 3–4 · 帮同学设置知点\n看两位同学遇到了什么，再决定保留设置或调整一两项。选一种办法，检查新设置有没有帮助。'
  ].join('\n\n')};
}

function publicTask(id,phase='attempt',context){
  const task = prior.publicTask(id,phase,context);
  task.instrumentVersion = version;
  if(task.kind==='scenario'){
    task.settingsHint = '「提醒条件」决定什么情况会触发帮助。「提醒间隔」是一次帮助结束后，隔多久才可能再提醒。';
    const teaching = task.dimensions.find(dimension=>dimension.id==='D3').options;
    const delivery = task.dimensions.find(dimension=>dimension.id==='D5').options;
    task.reminderPreview = Object.fromEntries(teaching.map(([style])=>[style,
      Object.fromEntries(delivery.map(([mode])=>[mode,
        Object.fromEntries(behaviorSummary({D3:{value:style},D5:{value:mode}})).D5]))]));
  }else if(phase==='reflect'){
    const content = tasks[id];
    task.conclusionPrompt = content.conclusionPrompt;
    task.conclusions = content.conclusions;
    task.decisions = content.decisions;
    task.reasonPrompt = '哪条记录支持你下次这样用知点？';
  }
  return structuredClone(task);
}

function normalizeSubmission(id,input,options={}){
  if(!input||typeof input!=='object'||Array.isArray(input))return prior.normalizeSubmission(id,input,options);
  const {reflectionConclusion,...rest} = input;
  const clean = prior.normalizeSubmission(id,rest,options);
  const task = Object.hasOwn(tasks,id)?tasks[id]:null;
  if(Object.hasOwn(input,'reflectionConclusion')||(options.complete&&task)){
    if(!task?.conclusions.some(option=>option.value===reflectionConclusion)){
      throw Object.assign(new Error('请选择看完新记录后的结论。'),{status:400});
    }
    clean.reflectionConclusion = reflectionConclusion;
  }
  return clean;
}

function automaticEvidence(input={}){
  const result = prior.automaticEvidence(input);
  for(const [id,task] of Object.entries(tasks)){
    const choice = input.responses?.[id]?.reflectionConclusion;
    const saved = input.events?.some(event=>event.taskId===id&&event.type==='reflection_saved');
    result.behavior[id].finalMath = saved&&choice?{choice,correct:choice===task.correct}:null;
  }
  return result;
}

const updateRule = '根据新记录选择有条件地使用知点，并指出一条能支持该策略的具体证据，得 2 分。策略合适但依据笼统，或发现证据缺口但仍让知点包办或关掉帮助，得 1 分。策略与依据均未体现核查，得 0 分。最终数学结论另计。';
function ratingCards(){
  return prior.ratingCards().map(card=>{
    if(card.kind!=='behavior')return card;
    const task = publicTask(card.id,'reflect');
    const scoringRules = [...card.scoringRules.slice(0,2),updateRule];
    return {...card,scoringRules,
      scoringAnchors:card.scoringAnchors.map((anchor,index)=>index<6?anchor:{...anchor,rule:updateRule,
        example:['直接采用知点的结论，理由是它回答得快。','选了先核查，理由只写需要确认。',tasks[card.id].evidenceExample][anchor.score]}),
      dimensionEvidence:{...card.dimensionEvidence,
        reflectionDecision:task.decisions.map(option=>option.label).join('；'),
        reflectionConclusion:task.conclusions.map(option=>option.label).join('；')}
    };
  });
}

function mathSummary(responses){
  const result = prior.mathSummary(responses);
  return {...result,instrumentVersion:version,items:result.items.map(item=>item.instrumentVersion?{...item,instrumentVersion:version}:item)};
}

module.exports = {...prior,version,publicInstrument,publicTask,normalizeSubmission,automaticEvidence,ratingCards,mathSummary,
  gradeMath:(...args)=>({...prior.gradeMath(...args),instrumentVersion:version}),
  summarizeRatings:input=>({...prior.summarizeRatings(input),instrumentVersion:version,
    scoringPolicy:'logged_plan_and_inspection_human_help_update_separate_final_math_r54'}),
  outcome:(id,choice)=>tasks[id]?.decisions.find(option=>option.value===choice)?.label??prior.outcome(id,choice)};
