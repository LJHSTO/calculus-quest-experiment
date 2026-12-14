(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LearnerPreferences = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';
  const version = 'learner-preferences-20261213-v16';
  const adjustmentWindows = '你可以在第 1 课结束时调整设置，第 3 课后的中段回顾还有一次调整机会。';
  const fixedTitle = '知点会怎样帮你学习？';
  const fixedBody = '这次学习会使用下面的设置。收到提醒时，你可以接受帮助、稍后再看，或继续自己试。';
  const priorities = [
    ['less_interrupt','我想先把当前这一步想完，少被打断'],
    ['timely_rescue','我希望卡住时能尽快得到帮助'],
    ['independent_space','我希望看完提示后能独立解出下一题'],
    ['side_by_side','我想一边看讲解，一边核对自己的作答'],
    ['try_default','我还不确定，想先试一课再判断'],
    ['other','用自己的话说明']
  ];
  function validatePriorities(values, note, {draft=false}={}) {
    if(!Array.isArray(values)||values.length<1||values.length>2||new Set(values).size!==values.length||values.some(value=>!priorities.some(([id])=>id===value)))throw new Error('请选择一到两项目标');
    if(!draft&&values.includes('other')&&(!note?.trim()||note.length>500))throw new Error('请用自己的话写下目标，最多 500 字');
    return [...values];
  }
  const dimensions = [
    {id:'D1',title:'遇到困难时，你希望知点什么时候提醒你？',short:'提醒条件',options:[
      ['standard','较早提醒','发现你可能卡住时，知点会早点提醒。'],
      ['selective','先留一次自查','先让你自己检查一下，仍有困难时再提醒。'],
      ['cautious','多条线索后提醒','知点会多看一会儿，结合你的操作和作答再决定要不要提醒。']],default:'standard'},
    {id:'D2',title:'上次帮助结束后，你希望隔多久再收到提醒？',short:'提醒间隔',options:[
      ['boundary','较短等待','如果又遇到困难，知点可以早点再提醒你。'],
      ['quiet','较长等待','知点会多等一会儿，留时间让你用刚学的方法试一试。']],default:'boundary'},
    {id:'D3',title:'你希望知点先怎么帮你？',short:'讲解方式',options:[
      ['hint','给一条关键线索','知点指出从哪里入手，接下来由你自己想。'],
      ['guided','拆成小步骤引导','知点把难点拆开，带你一步步想、一步步检查。'],
      ['example','看一个局部例子','知点用另一个例子讲清这一步，你再回到原题试试。']],default:'hint'},
    {id:'D4',title:'你想在哪里看知点的讲解？',short:'显示位置',options:[
      ['inline','课件或题目旁','讲解就放在旁边，方便你边看边对照。'],['compact','旁边显示简短提示','点开简短提示，在课件或题目旁阅读完整帮助。'],
      ['sidebar','右侧知点栏','在右侧对话里看讲解，方便翻看和追问。'],['sidebar_compact','右侧显示简短提示','点开简短提示，在右侧知点栏阅读完整帮助。']],default:'inline'},
    {id:'D5',title:'知点提醒你时，要先问你吗？',short:'提醒方式',options:[
      ['ask','先问我要不要帮助','你可以先自己试，也可以接受提醒，打开讲解。'],
      ['cue','直接展示所选讲解','知点直接按你选的方式讲解，你可以随时收起。'],
      ['request','由我主动打开知点','需要帮助时你来提问，知点会等你开口。']],default:'ask'},
    {id:'D6',title:'看完讲解后，你想怎么继续？',short:'继续帮助',options:[
      ['stop','先自己试','直接回到题目。还想问时，可以自己输入问题。'],
      ['adaptive','需要时再问','如果还没懂，可以点一下，请知点接着讲。'],
      ['followup','选择下一步','你可以看步骤、听例子或做小题。选项随题目变化。']],default:'followup'}
  ];
  const reasons = [['reviewed_choice','已核对选择'],['fit','适合我平时的学习方式'],['independence','想保留自己思考的空间'],['support','希望卡住时更容易得到支持'],['focus','希望减少打断或操作负担'],['try','不确定，先试用这个选择'],['default','先使用默认设置'],['other','其他原因'],['decline','暂不说明理由']];
  const dimensionReasons={
    D1:[['evidence','希望知点根据可靠的学习记录判断'],['missed_help','担心困难没有被及时发现'],['false_alarm','不希望知点误判我需要帮助']],
    D2:[['finish_step','想先完成眼前这一步'],['less_interrupt','希望集中学习，少被打断'],['timely','希望困难出现后不用等太久']],
    D3:[['think_first','想保留自己推理的过程'],['small_steps','希望把困难拆成几个小步骤'],['example_first','看到具体例子更容易理解']],
    D4:[['near_task','希望不用离开当前题目或课件'],['less_space','希望提示少占屏幕空间'],['separate_chat','希望把帮助和课件分开放']],
    D5:[['confirm_first','想先决定是否需要这次帮助'],['direct_cue','希望直接看到所选的知识提示，少点一次'],['predictable','希望清楚知道知点下一步会做什么']],
    D6:[['try_after','看过提示后想先独立尝试'],['continue_help','担心一次提示仍然不够'],['control_end','希望由我决定这次帮助何时结束']]
  };
  // Retain legacy values for reading historical records; new choices use two locations.
  const optionsFor=(id,experimental=false)=>dimensions.find(d=>d.id===id).options.filter(o=>!(experimental&&id==='D5'&&o[0]==='request')&&!(id==='D4'&&o[0].includes('compact')));
  // Goals concern the dimension, not a preferred setting. Keep all historic
  // reason codes readable, without changing the meaning of earlier responses.
  const currentReasons={
    D1:[['evidence_quality','我希望知点多看看我的尝试再判断'],['noticed_difficulty','我担心自己一直用错方法'],['mistaken_need','我有时只是想得久，想先自己检查']],
    D2:[['thinking_rhythm','我需要时间试试刚才的提示'],['wait_for_help','再遇到困难时，我想早点得到帮助'],['timing_fit','我希望提醒跟得上我的做题节奏']],
    D3:[['connect_knowledge','我更容易从熟悉的例子看懂新做法'],['find_reason','我想找出自己从哪一步开始出错'],['explain_alone','我只想知道从哪里入手，后面自己推算']],
    D4:[['compare_material','我想对照着题目看讲解'],['visual_attention','我希望看完讲解能马上找到刚才读到的地方'],['continue_dialogue','我想在同一个地方翻看对话和追问']],
    D5:[['choose_help','我想自己决定要不要看这次讲解'],['effort_to_open','我想少点一下，直接看讲解'],['expected_behavior','我希望每次提醒都按熟悉的方式出现']],
    D6:[['sufficient_help','我担心听一遍还没懂，想接着问'],['practice_chance','我想趁思路还清楚，马上自己做一遍'],['end_control','我想根据自己卡住的地方决定下一步']]
  };
  function reasonComplete(answer,dimension){
    if(!answer||!answer.reason||['decline','reviewed_choice'].includes(answer.reason))return false;
    if(answer.reason==='default')return answer.value===dimension.default;
    return answer.reason!=='other'||Boolean(answer.note?.trim());
  }
  const allReasonsFor=id=>[...(currentReasons[id]||[]),...(dimensionReasons[id]||[]),...reasons];
  const reasonLabel=(id,value)=>allReasonsFor(id).find(r=>r[0]===value)?.[1]||'';
  const reasonsFor=(id,savedReason='')=>{
    const choices=[...(currentReasons[id]||[]),...reasons.filter(r=>r[0]==='try'),['other','用自己的话说']];
    const saved=allReasonsFor(id).find(r=>r[0]===savedReason);
    if(saved&&!choices.some(r=>r[0]===savedReason))choices.push(saved);
    return choices;
  };
  const previewFor=(id,value)=>dimensions.find(d=>d.id===id)?.options.find(o=>o[0]===value)?.[2]||'';
  const configurationPolicy={version:'context-edits-r65',studyWindows:['initial_configuration','first_lesson_calibration','stage_review_configuration'],editing:'before_learning_or_after_submitted_formative',rehearsalEditing:'knowledge_units_with_assessment_and_support_protection',experimentalD5:['ask','cue'],defaultRationale:'默认会在小步骤后先询问你，在任务旁给出线索；仍有困难时可以再请知点帮一次。',defaultProvenance:'literature_grounded_conservative_mixed_initiative_baseline',defaultReferences:{ask:'Horvitz (1999), Principles of Mixed-Initiative User Interfaces, doi:10.1145/302979.303030',boundary:'Iqbal & Bailey (2008), Effects of Intelligent Notification Management on Users and Their Tasks, doi:10.1145/1357054.1357070',hint:'VanLehn (2011), doi:10.1080/00461520.2011.611369; Koedinger & Aleven (2007), doi:10.1007/s10648-007-9049-0',inline:'Moreno & Mayer (1999), doi:10.1037/0022-0663.91.2.358',followup:'Wood, Bruner & Ross (1976), doi:10.1111/j.1469-7610.1976.tb00381.x'}};
  const defaults = () => Object.fromEntries(dimensions.map(d=>[d.id,{value:d.default,reason:'',note:''}]));
  function validate(input,context={}) {
    if(!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(k=>!dimensions.some(d=>d.id===k))) throw new Error('请完成六项学习偏好');
    return Object.fromEntries(dimensions.map(d=>{
      const a=input[d.id];
      if(context.experimental&&d.id==='D5'&&a?.value==='request')throw new Error('请选择先询问或直接显示提示');
      if(!a || !d.options.some(o=>o[0]===a.value) || !allReasonsFor(d.id).some(r=>r[0]===a.reason))throw new Error('请选择'+d.short+'及选择理由');
      if(context.studentChoice&&!reasonComplete(a,d))throw new Error('请说明选择「'+d.short+'」的理由');
      if(typeof a.note!=='string'||a.note.length>500)throw new Error('补充说明请控制在500字内');
      if(a.reason==='other'&&!a.note.trim())throw new Error('选择其他原因时，请补充说明');
      return [d.id,{value:a.value,reason:a.reason,note:a.note.trim()}];
    }));
  }
  function profile(answers,base) {
    const a=validate(answers),p={...base,proactivity:'adaptive',supportGoal:'auto',supportStrategy:'auto',timingMode:'adaptive',ttlSeconds:900,cooldownSeconds:600,representationSwitch:false,reviewAfterHours:24};
    Object.assign(p, {
      standard:{helpNeed:.70,minimumEvidenceFamilies:1,interventionFocus:'balanced'},
      selective:{helpNeed:.72,minimumEvidenceFamilies:1,interventionFocus:'retry_first'},
      cautious:{helpNeed:.80,minimumEvidenceFamilies:2,interventionFocus:'cautious_all'}
    }[a.D1.value]);
    p.boundaryOnly=true;p.cooldownSeconds=a.D2.value==='quiet'?180:60;p.interruptibility=.75;p.uncertainty=.3;
    Object.assign(p,({hint:{initialSupportLevel:'L2',maxSupportLevel:'L3',supportDose:'brief'},guided:{initialSupportLevel:'L3',maxSupportLevel:'L5',supportDose:'guided'},example:{initialSupportLevel:'L5',maxSupportLevel:'L5',supportDose:'guided'}})[a.D3.value]);
    const display=displayParts(a.D4.value);p.placement=display.placement;p.presentationFormat=display.format;
    p.authorityLevel=a.D5.value==='cue'?'A2':'A1';p.supportInquiryEnabled=a.D5.value==='ask';if(a.D5.value==='request')p.proactivity='reactive';
    p.followupPolicy=({stop:'none',adaptive:'on_request',followup:'always'})[a.D6.value];
    p.supportFollowups=p.maxEscalations=p.followupPolicy==='none'?0:1;
    return p;
  }
  const surveys={
    baseline:[['efficacy','不借助知点，我有把握理解并完成本次函数与极限任务。'],['interest','我对学习本次内容感兴趣。'],['value','我觉得本次学习内容值得投入时间。']],
    final:[['agency','本次学习中，我能按自己的目标决定学习和求助方式。'],['efficacy','不借助知点，我有把握完成同类函数与极限任务。'],['interest','本次学习内容让我感兴趣。'],['value','我觉得本次学习内容有用。'],['workload','本次学习让我感到费力。'],['disruption','学习过程中出现的信息打断了我的思路。'],['usability','我能顺利找到并使用需要的功能。']],
    configuration:[['understood','我理解这些设置会怎样影响知点。'],['burden','选择和调整设置让我感到负担。'],['alignment','知点的实际行为符合我对设置的理解。']]
  };
  // Preserve complete satisfaction subscales, not a new total "agency" score.
  // Chinese source: BPNSFS manual (2022), pp.29–30; task-specific instructions
  // are an adaptation and require cognitive interviews in this pilot.
  const needsItems=[
    ['autonomy1','对于我所做的事情，我有可以自己去自由选择的感觉'],
    ['competence5','我有信心自己能把事情做好'],
    ['autonomy7','我感觉我的决定反映了我真正想要的'],
    ['competence11','我觉得自己做事能力挺强的'],
    ['autonomy13','我感觉我所做的选择表达了我真实的自己'],
    ['competence17','我觉得我有能力去达成自己的目标'],
    ['autonomy19','我感觉我一直在做自己真正感兴趣的事情'],
    ['competence23','我感到我能成功完成有难度的任务']
  ];
  const taskConfidence=[['efficacy_rule','不借助知点，我有把握根据给定规则比较输出并说明理由。'],['efficacy_nearby','不借助知点，我有把握区分一个点的取值和它附近的变化。'],['efficacy_evidence','不借助知点，我有把握判断一条函数结论是否被现有证据支持。']];
  surveys.baseline=[...taskConfidence,['interest','我对继续了解函数与极限感兴趣。'],['value','我觉得理解函数与极限值得投入时间。']];
  surveys.final=[...needsItems,...taskConfidence,...surveys.baseline.filter(([k])=>['interest','value'].includes(k)),['workload','完成这次学习任务需要我投入多少脑力？'],['disruption','知点主动出现的信息打断了我的思路。'],['usability','我能顺利找到并使用需要的学习功能。']];
  const instrument={version:'pilot-questionnaire-functions-r10-20261106',source:'https://selfdeterminationtheory.org/wp-content/uploads/2022/08/BPNSFS_Complete_2022.pdf',sourcePages:'29–30',status:'Chinese_source_task_instruction_adaptation_not_revalidated',instructions:'请只回想刚才这一次学习，包括讲解、交互和应用例子，判断下面的描述有多符合你的实际感受。有关知点的问题按你实际遇到的帮助作答，不需要猜测。1＝完全不符合，5＝完全符合；请完成每一道必答题。',groups:{autonomySatisfaction:['autonomy1','autonomy7','autonomy13','autonomy19'],competenceSatisfaction:['competence5','competence11','competence17','competence23']},interpretation:'自主需求满足不等于完整 agency；能力需求满足不等于任务自我效能。兴趣与价值单项分别描述体验，不等于内在动机总量表或学习成绩；其他单项及设置问卷为自编预试条目。'};
  function scoreSurvey(input,groups=instrument.groups){
    return Object.fromEntries(Object.entries(groups).map(([key,ids])=>{
      const valid=ids.filter(id=>Number.isInteger(input?.[id])&&input[id]>=1&&input[id]<=5);
      const mean=valid.length===ids.length?ids.reduce((sum,id)=>sum+input[id],0)/ids.length:null;
      return [key,{mean,answered:valid.length,total:ids.length,
        missingRule:ids.length===2?'both_required_no_imputation':'all_four_required_no_imputation'}];
    }));
  }
  function displayParts(value){return {placement:value.startsWith('sidebar')?'sidebar':'inline',format:value.includes('compact')?'disclosure':'plain'};}
  function displayValue(placement,format){return placement==='sidebar'?(format==='disclosure'?'sidebar_compact':'sidebar'):(format==='disclosure'?'compact':'inline');}
  function reminderPreview(value,answers) {
    const methods=dimensions.find(d=>d.id==='D3');
    const method=methods.options.find(o=>o[0]===(answers?.D3?.value||methods.default));
    if(!method||value==='request')return previewFor('D5',value);
    return value==='ask'?`你同意后，再看「${method[1]}」的讲解。`:`直接打开「${method[1]}」的讲解，随时可以收起。`;
  }
  function behaviorSummary(answers) {
    return dimensions.map(d=>{
      const value=answers?.[d.id]?.value||d.default;
      return [d.id,d.id==='D5'?reminderPreview(value,answers):previewFor(d.id,value)];
    });
  }
  const onboardingSandbox=[
      ['回应提醒','你可以现在接受，也可以先自己试。','知点：你已经比较了一组输出。要一起核对下一步吗？'],
      ['决定要不要演示','看看知点的建议，决定是否授权演示，再回到题目。','知点：换一个输入，用同一个值分别代入两条规则，再比较输出。'],
      ['回题验证','试一道小题，看看自己能不能用上刚才的思路。','开始独立检验后，知点暂停讲解。']
    ];
  const windowLabels={rehearsal_configuration:'体验设置',common_baseline:'共同默认设置',initial_configuration:'开局设置',first_lesson_calibration:'首课微调',stage_review_configuration:'中段调整',final_review_configuration:'终局设定'};
  const focusLabels={slip:'计算或读图细节',concept:'概念推理',dwell:'阅读或操作停顿',review:'检测回顾',enrichment:'拓展与反思'};
  const reasonLabels={selective_retry_space_reserved:'先留一次自查机会',selective_concept_space_reserved:'概念题先留一次尝试机会',slide_dwell_reading_pause:'在同一页讲义停留较久',unproductive_stage_dwell:'反复操作后仍停在同一步',verified_slide_dwell:'讲义停顿已核实',stage_progression_unlocked:'新一步已有新的学习线索',declined_stage_waiting_for_attempt:'学生选择先试，等下一次作答'};
  function planLabels(plan, choices=dimensions) {
    return Object.entries(plan||{}).map(([id,value])=>{const d=choices.find(d=>d.id===id);return [d?.short||d?.label||id,d?.options.find(o=>o[0]===value)?.[1]||'未记录'];});
  }
  return {version,adjustmentWindows,fixedTitle,fixedBody,priorities,validatePriorities,reasonComplete,onboardingSandbox,windowLabels,focusLabels,reasonLabels,planLabels,dimensions,reasons,defaults,validate,profile,surveys,instrument,scoreSurvey,optionsFor,reasonsFor,reasonLabel,previewFor,reminderPreview,behaviorSummary,configurationPolicy,displayParts,displayValue};
});
