(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LearnerPreferences = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';
  const version = 'learner-preferences-20261213-v16';
  const adjustmentWindows = '先选一套帮助方式。学完第 1 课和之后回顾时还可以调整。';
  const fixedTitle = '了解本次学习的知点帮助方式';
  const fixedBody = '本次学习将按下面这套帮助方式运行。请先读一遍。学习时，你可以接受知点的提醒，也可以稍后再看或结束帮助。';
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
    {id:'D1',title:'知点在什么情况下提醒你？',short:'提醒条件',options:[
      ['standard','较早提醒','答错一次，或在同一页停留较久，知点就可能在你停下操作时提醒你。'],
      ['selective','先留一次自查','核心互动答错后，先自己再试一次。本节检测只错一题时，留约 20 秒自查。两题都错时，提交后就可能收到提醒。'],
      ['cautious','多条线索后提醒','同一步反复出错，或出错后停住时，知点再判断是否提醒。本节检测两题都错，或只错一题且在结果页停留约 45 秒，也可能收到提醒。']],default:'standard'},
    {id:'D2',title:'每次提醒后，知点要安静多久？',short:'提醒间隔',options:[
      ['boundary','较短等待','帮助结束后通常约 30 秒可再次主动提醒；拒绝或暂缓后会等得更久。'],
      ['quiet','较长等待','帮助结束后通常约 2 分钟可再次主动提醒；拒绝或暂缓后会等得更久。']],default:'boundary'},
    {id:'D3',title:'你希望知点先怎么帮你？',short:'讲解方式',options:[
      ['hint','给一条关键线索','知点指出先看哪个条件，后面的计算和判断由你完成。'],
      ['guided','拆成小步骤引导','知点把当前难点拆成几步，告诉你先看什么、再怎么核对。'],
      ['example','看一个局部例子','知点换一组数演示当前这一步，再由你完成原题。']],default:'hint'},
    {id:'D4',title:'你希望帮助显示在哪里？',short:'显示位置',options:[
      ['inline','课件或题目旁','讲解贴着当前课件或题目显示，方便你对照着看。'],['compact','旁边显示简短提示','点开简短提示，在课件或题目旁阅读完整帮助。'],
      ['sidebar','右侧知点栏','讲解集中显示在右侧知点栏，你可以在栏内继续提问。'],['sidebar_compact','右侧显示简短提示','点开简短提示，在右侧知点栏阅读完整帮助。']],default:'inline'},
    {id:'D5',title:'知点出现时，你希望先看到什么？',short:'提醒方式',options:[
      ['ask','先问我要不要帮助','知点先问你是否需要帮助，等你同意后再展开讲解。'],
      ['cue','直接展示所选讲解','按你选的讲解方式，在选定位置直接展示帮助。你可以收起或继续提问。'],
      ['request','由我主动打开知点','你打开知点并提出问题；知点不会主动提醒。']],default:'ask'},
    {id:'D6',title:'看完第一轮讲解，希望有哪些快捷操作？',short:'继续帮助',options:[
      ['stop','先自己试','讲解后先回到题目。需要进一步帮助时，可以自己输入问题。'],
      ['adaptive','需要时再问','保留一个“还没懂”按钮，点一次请知点补讲一步。'],
      ['followup','选择下一步','看完提示，你可以请知点把步骤再拆细一点、举个同类例子，或自己做一道小题。可选操作会随题目变化。']],default:'followup'}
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
    D1:[['evidence_quality','我希望知点结合几次尝试再提醒'],['noticed_difficulty','我怕自己一直按错误的方法做下去'],['mistaken_need','我有时想得久，想先自己检查一次']],
    D2:[['thinking_rhythm','我需要时间把上次的提示用到题里'],['wait_for_help','如果又遇到困难，我想尽快再得到提示'],['timing_fit','我想按自己做完一步的速度安排提醒']],
    D3:[['connect_knowledge','我更容易从熟悉的例子看懂新做法'],['find_reason','我想找出自己从哪一步开始出错'],['explain_alone','我只想知道从哪里入手，后面自己推算']],
    D4:[['compare_material','我想同时看到题目和知点的讲解'],['visual_attention','我想让题目留在原处，少来回找位置'],['continue_dialogue','我想在固定的地方翻看对话和追问']],
    D5:[['choose_help','我想每次先判断需不需要帮助'],['effort_to_open','我想少点一次，马上看到讲解'],['expected_behavior','我想提前知道提醒会怎样出现，好安排自己的思路']],
    D6:[['sufficient_help','我担心只听一遍还不懂，想接着问'],['practice_chance','我想看完就回题目，试试自己能否做出来'],['end_control','我想按当时的困难决定追问、看例子还是做小题']]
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
  const configurationPolicy={version:'context-edits-20261203-v3',studyWindows:['initial_configuration','first_lesson_calibration','stage_review_configuration','final_review_configuration'],editing:'before_learning_or_after_submitted_formative',rehearsalEditing:'knowledge_units_with_assessment_and_support_protection',experimentalD5:['ask','cue'],defaultRationale:'默认会在小步骤后先询问你，在任务旁给出线索；仍有困难时可以再请知点帮一次。',defaultProvenance:'literature_grounded_conservative_mixed_initiative_baseline',defaultReferences:{ask:'Horvitz (1999), Principles of Mixed-Initiative User Interfaces, doi:10.1145/302979.303030',boundary:'Iqbal & Bailey (2008), Effects of Intelligent Notification Management on Users and Their Tasks, doi:10.1145/1357054.1357070',hint:'VanLehn (2011), doi:10.1080/00461520.2011.611369; Koedinger & Aleven (2007), doi:10.1007/s10648-007-9049-0',inline:'Moreno & Mayer (1999), doi:10.1037/0022-0663.91.2.358',followup:'Wood, Bruner & Ross (1976), doi:10.1111/j.1469-7610.1976.tb00381.x'}};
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
  function behaviorSummary(answers) {
    // A preview uses the same mapping as the saved policy, without requiring a rationale yet.
    const draft=Object.fromEntries(dimensions.map(d=>[d.id,{value:answers?.[d.id]?.value||d.default,reason:'default',note:''}]));
    const p=profile(draft,{});
    return [
      ['D1',previewFor('D1',draft.D1.value)],
      ['D2',draft.D2.value==='quiet'?'帮助结束后通常约 2 分钟可再次主动提醒':'帮助结束后通常约 30 秒可再次主动提醒'],
      ['D3',({L2:'给一条关键线索',L3:'用小问题拆开当前难点',L5:'用不同情境的例子演示关键一步，并留一步让你判断'})[p.initialSupportLevel]],
      ['D4',`${p.placement==='inline'?'帮助在课件或题目旁显示':'帮助在右侧知点栏显示'}${p.presentationFormat==='disclosure'?'；完整内容收起后可点开':''}`],
      ['D5',p.proactivity==='reactive'?'由你打开知点并提出问题；知点不会主动提醒':`${p.supportInquiryEnabled?'同意后显示':'直接显示'}「${dimensions[2].options.find(o=>o[0]===draft.D3.value)[1]}」`],
      ['D6',previewFor('D6',draft.D6.value)]
    ];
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
  return {version,adjustmentWindows,fixedTitle,fixedBody,priorities,validatePriorities,reasonComplete,onboardingSandbox,windowLabels,focusLabels,reasonLabels,planLabels,dimensions,reasons,defaults,validate,profile,surveys,instrument,scoreSurvey,optionsFor,reasonsFor,reasonLabel,previewFor,behaviorSummary,configurationPolicy,displayParts,displayValue};
});
