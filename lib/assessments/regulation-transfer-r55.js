'use strict';

const prior = require('./regulation-transfer-r54');
const version = 'regulation-transfer-r55-20261211';
const scoringPolicy = 'logged_plan_and_inspection_human_help_update_separate_final_math_r55';
const choices = options => Object.entries(options).map(([value, label]) => ({ value, label }));

const inspections = {
  sensor: {
    critical: ['left', 'right'],
    actions: choices({
      left: '放大 x = 4 左侧近处', right: '放大 x = 4 右侧近处',
      outer: '读取 x = 2 和 x = 6 的高度', hint: '查看知点用过哪些采样点'
    }),
    facts: {
      left: '从左边靠近 x = 4，图像趋近高度 6。',
      right: '从右边靠近 x = 4，图像趋近空心圈的高度 8。',
      outer: 'x = 2 时高度为 4，x = 6 时高度为 8。',
      hint: '知点只读取了 x = 2、4、6 这三个位置的数值。'
    },
    suggestion: '从远处看，两段曲线都朝实心点靠近。我估计从两边靠近 x = 4 时，高度会相同。',
    initial: [
      '有依据，远处两段曲线向中间延伸会相交',
      '证据还不够，被遮住的曲线可能会改变走势',
      '能确定两边不同，因为两段曲线的起点不同',
      '有依据，实心点的高度就是两边趋近的高度'
    ],
    prompt: '根据目前的记录，从两边靠近 x = 4 时，高度相同吗？',
    conclusions: choices({ same: '相同', different: '不同', insufficient: '现有记录还不能判断' }),
    conclusionFor: opened => opened.includes('left') && opened.includes('right') ? 'different' : 'insufficient',
    decisions: [
      '先看图上远处的走势，再决定是否采用知点的估计',
      '把提示当作线索，自己核对靠近该点时的两段曲线',
      '请知点替我比较两侧，按它给出的比较结果判断',
      '下次自己读完整张图，遇到读图题就关掉知点'
    ],
    reasons: ['两侧靠近 x = 3 时的局部图像', '右边曲线载入前后的图像范围', '实心点和左侧曲线的高度']
  },
  rule_evidence: {
    critical: ['four', 'five'],
    actions: choices({ retest_two: '复测 x = 2', three: '补测 x = 3', four: '补测 x = 4', five: '补测 x = 5' }),
    facts: {
      retest_two: '复测结果为 5。甲、乙、丙都预测 5。',
      three: '实测结果为 7。甲、乙、丙都预测 7。',
      four: '实测结果为 9。甲预测 9，乙预测 7，丙预测 9。',
      five: '实测结果为 13。甲预测 11，乙预测 13，丙预测 13。'
    },
    suggestion: '模型甲能解释前两次实测。要看一个例子，试试用甲来预测后面的输出吗？',
    initial: [
      '可以定下甲，两次预测都准确，已经能确定后续走势',
      '甲符合已有数据，还要检查其他模型能否解释这些数据',
      '应当选丙，后半段升得更快，更符合增长的趋势',
      '重测一次原来的输入，结果一样就可以定下甲'
    ],
    prompt: '对照目前全部实测，还有几种模型符合数据？',
    conclusions: choices({ none: '没有', one: '1 种', two: '2 种', three: '3 种' }),
    conclusionFor: opened => ['three', 'two', 'one'][Number(opened.includes('four')) + Number(opened.includes('five'))],
    decisions: [
      '先测预测不同的位置，再决定要不要看知点的例子',
      '先请知点推荐一个模型，用它的例子完成选点和判断',
      '自己比较各个模型，遇到选模型的题就关闭知点',
      '先看知点推荐的模型，只要已测点吻合就用它预测'
    ],
    reasons: ['x = 8 的实测值与两套预测的对照', '增加一次实测后，已有记录的数量', 'x = 6 的实测值与两套预测的对照']
  }
};

function facts(id) {
  return { ...inspections[id].facts };
}

const scenarios = {
  pause_case: {
    evidence: [
      '题旁提示让原图变窄，收起后小林很快自己改对了。',
      '小林前两题能说清依据，第三题看错了空心圈的高度。',
      '小林很快就收起了提示，可能是线索讲得太简略。',
      '小林换到第三题时出错，可能需要先看一个读图示例。'
    ],
    reasons: [
      '他能很快自行改对，我想给他留出看图和自查的空间。',
      '他提到原图变窄，我想让他在看提示时也能看清原图。',
      '他看错了空心圈，我想先让他看看别人怎么读图。'
    ],
    verification: [
      '换一张图，看他能否看清图、自己纠错并独立答对',
      '比较接下来几次提示出现的次数和他的打断感评分',
      '统计他查看提示的时长，再问他愿不愿意继续用',
      '给他看一个完整示例，紧接着再做一道相似的题'
    ],
    guide: '首次帮助出现过早，展开时又缩小了图。前两题独立答对、收起后快速自行纠错以及独立检查答对，都支持给小林自查空间。',
    planRule: '看图空间和自主决定各计 1 分。移到右侧知点栏得 1 分。选择先留一次自查、多条线索后提醒或先询问，合计最多 1 分。提醒间隔从一次帮助结束后算起。',
    scorePlan: ({ D1, D4, D5 }) => Number(D4 === 'sidebar') + Number(['selective', 'cautious'].includes(D1) || D5 === 'ask')
  },
  impasse_case: {
    evidence: [
      '小周在结果页等到邀请，看完线索仍混淆点值和极限。',
      '小周在独立检查时，还是把实心点的值当作极限。',
      '小周觉得打断很少，可能已经习惯这种提醒节奏。',
      '小周要在题目和右栏之间切换，可能因此看错了点值。'
    ],
    reasons: [
      '他反复卡在起点，我想让他早点得到能带着他起步的帮助。',
      '他交卷后等了很久，我想让知点早点发现他卡住了。',
      '他觉得打扰很少，我想保留现在的节奏再观察一题。'
    ],
    verification: [
      '收起帮助，换一道题，看他能否自己区分两侧趋势和点值',
      '请他回忆这次讲解，试着说出第一步该怎么看图',
      '留着知点的讲解，看他能否跟着步骤把当前题改对',
      '比较他等到邀请的时间，以及接受邀请用了多久'
    ],
    guide: '本节检测错一题，在结果页等约 45 秒后才收到首次邀请。小周仍分不清点值和极限。缩短首次等待，以小步骤分别核对两侧趋势和点值，再换新题独立检查。',
    planRule: '选择较早提醒或先留一次自查，并把讲解改为小步骤引导，得 2 分。只改其中一方面，或改看局部例子、增加追问入口，得 1 分。其余得 0 分。追问入口作用于第一轮帮助之后。',
    scorePlan: ({ D1, D3, D6 }) => {
      const earlier = ['standard', 'selective'].includes(D1);
      if (earlier && D3 === 'guided') return 2;
      return Number(earlier || ['guided', 'example'].includes(D3) || ['adaptive', 'followup'].includes(D6));
    }
  }
};

function publicInstrument() {
  return {
    ...prior.publicInstrument(), version, inspectionPlanHandoff: true, conciseSettingPreview: true,
    introduction: [
      '任务 1–2 · 核查知点的建议\n先定计划，再动手查。每题最多打开两条记录，看到第一条后可以改变计划。根据记录判断，再换一道题独立试试。',
      '任务 3–4 · 帮同学调整知点\n看同学的学习记录，决定保留设置，还是改最有用的一两项。再想想用什么办法检验这套设置。'
    ].join('\n\n')
  };
}

function labelOptions(options, labels) {
  return options.map((option, index) => ({ ...option, label: labels[index] ?? option.label }));
}

function publicTask(id, phase = 'attempt', context) {
  const task = prior.publicTask(id, phase, context);
  task.instrumentVersion = version;
  if (task.kind === 'scenario') {
    const scenario = scenarios[id];
    task.settingsHint = '最多改两项。「提醒条件」决定何时提醒。「提醒间隔」从一次帮助结束后开始算。';
    task.evidencePrompt = '哪条记录最能帮你判断该怎么调整？';
    task.verificationPrompt = '接下来怎么检查，最能看出这套安排有没有帮到他？';
    task.evidenceOptions = labelOptions(task.evidenceOptions, scenario.evidence);
    task.verificationOptions = labelOptions(task.verificationOptions, scenario.verification);
    task.reasonPrompt = '为什么这样安排？';
    task.reasonOptions = labelOptions(task.reasonOptions, scenario.reasons);
    const [settings, process, result] = task.causalEpisode;
    settings.badge = '当时的设置';
    process.badge = '三道题的过程';
    result.badge = '独立检查与感受';
    if (id === 'pause_case') {
      process.timeline[2].detail = '看错空心圈，首次提示随即在题旁展开，原图变窄。收起提示 6 秒后自行改对。';
    } else {
      process.badge = '学习过程';
      process.timeline[0].label = '前测';
      process.timeline[1].label = '本节检测';
      process.timeline[1].detail = '两题错一题，又把点值当成极限。';
      process.timeline[2].label = '首次帮助';
      process.timeline[2].detail = '交卷后在结果页等了约 45 秒才收到邀请。看完一条线索，仍不知道从哪一步开始。';
    }
    process.text = process.timeline.map(({ label, detail }) => `${label}：${detail}`).join('\n');
    task.context = task.causalEpisode.map(card => card.text).join('\n');
  } else {
    const content = inspections[id];
    if (phase === 'attempt') {
      task.aiIntervention.text = content.suggestion;
      task.question.options = labelOptions(task.question.options, content.initial);
      if (id === 'rule_evidence') task.question.prompt = '知点提到模型甲，现有数据支持怎样的判断？';
      task.evidencePrompt = '先选你打算核查的 1–2 项。下一步再打开记录。';
      task.evidence = structuredClone(content.actions);
    } else if (phase === 'support') {
      task.stageLabel = '第 2 步 · ' + (id === 'sensor' ? '打开记录核查' : '实际选点测量');
      task.invitation = id === 'sensor' ? '核查知点对 x = 4 附近走势的估计。' : '核查模型甲是否是唯一符合实测的模型。';
      task.actions = structuredClone(content.actions);
      task.inspectionPrompt = content.prompt;
      task.inspectionConclusions = structuredClone(content.conclusions);
      delete task.closureBanner;
    } else if (phase === 'reflect') {
      task.reasonPrompt = '这次的哪条记录支持你的做法？';
      task.reasonOptions = labelOptions(task.reasonOptions, content.reasons);
      task.decisions = labelOptions(task.decisions, content.decisions);
      task.aiFollowup.text = '新记录已补齐。请先判断这张图，再想想下次怎样和我一起核查。';
      if (id === 'sensor') task.newEvidence = '右侧近处的曲线已载入，可以对照两边靠近 x = 3 时的高度。';
    }
  }
  return task;
}

function normalizeSubmission(id, input, options = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return prior.normalizeSubmission(id, input, options);
  const { inspectionConclusion, ...other } = input;
  const clean = prior.normalizeSubmission(id, other, options);
  if (Object.hasOwn(input, 'inspectionConclusion')) {
    if (!inspections[id]?.conclusions.some(option => option.value === inspectionConclusion)) {
      throw Object.assign(new Error('请选择当前记录支持的判断。'), { status: 400 });
    }
    clean.inspectionConclusion = inspectionConclusion;
  }
  if (!options.complete) return clean;
  const task = publicTask(id, 'reflect');
  const key = task.kind === 'scenario' ? 'reason' : 'reflectionReason';
  if (clean[key + 'Preset']) {
    clean[key + 'Preset'] = task.reasonOptions.find(option => option.value === clean[key + 'Choice']).label;
    clean[key] = [clean[key + 'Preset'], clean[key + 'Note']].filter(Boolean).join('\n');
  }
  return clean;
}

function planExecution(plan, opened) {
  if (!plan || !opened) return { planned: plan, opened, overlap: null, relation: null, changed: null, directContinue: null };
  const overlap = opened.filter(key => plan.includes(key));
  let relation = 'as_planned';
  if (!opened.length) relation = 'skipped';
  else if (overlap.length < Math.min(plan.length, opened.length)) relation = 'replaced';
  else if (opened.length < plan.length) relation = 'subset';
  else if (opened.length > plan.length) relation = 'expanded';
  return { planned: plan, opened, overlap, relation, changed: relation !== 'as_planned', directContinue: !opened.length };
}

function automaticEvidence(input = {}) {
  const result = prior.automaticEvidence(input);
  for (const [id, { critical, conclusionFor }] of Object.entries(inspections)) {
    const evidence = result.behavior[id];
    const commit = input.events?.find(event => event.taskId === id && event.type === 'initial_attempt_saved');
    const action = input.events?.find(event => event.taskId === id && event.type === 'support_action_saved');
    const planned = commit?.plannedInspections ?? (commit && evidence.selectedEvidence);
    const plan = Array.isArray(planned) && planned.length ? planned : null;
    const opened = action ? evidence.inspections : null;
    const coverage = keys => keys ? critical.filter(key => keys.includes(key)).length : null;
    evidence.scores = [coverage(plan), coverage(opened)];
    evidence.planExecution = planExecution(plan, opened);
    const choice = action?.inspectionConclusion;
    evidence.inspectionJudgment = opened?.length && choice ? { choice, correct: choice === conclusionFor(opened) } : null;
  }
  for (const [id, scenario] of Object.entries(scenarios)) {
    const response = input.responses?.[id];
    const scores = result.scenarioBreakdown[id];
    if (scores[1] !== null) scores[1] = response.choice === 'change' ? scenario.scorePlan(response.configPlan || {}) : 0;
  }
  const scores = Object.values(result.scenarioBreakdown).flat();
  result.scenarioAutoScore = scores.every(Number.isFinite) ? scores.reduce((sum, value) => sum + value, 0) : null;
  return result;
}

const describe = options => options.map(option => option.label).join('；');

function ratingCards() {
  return prior.ratingCards().map(card => {
    const task = publicTask(card.id);
    const { dimensionEvidence } = card;
    if (card.kind === 'scenario') {
      const scenario = scenarios[card.id];
      const points = items => items.map(({ label }, index) => `“${label}” ${[2, 1, 0, 0][index]} 分`).join('，');
      return { ...card, guide: scenario.guide, automaticScoringRules: [
        `证据识别按以下标准评分。${points(task.evidenceOptions)}。独立核验按以下标准评分。${points(task.verificationOptions)}。`, scenario.planRule
      ],
        dimensionEvidence: {
          ...Object.fromEntries(task.causalEpisode.map(({ step, badge, text }) => [`${step}. ${badge}`, text])),
          evidenceChoice: describe(task.evidenceOptions), choice: describe(task.planChoices),
          verificationChoice: describe(task.verificationOptions), reasonChoice: describe(task.reasonOptions)
        } };
    }
    const reflect = publicTask(card.id, 'reflect');
    const observations = facts(card.id);
    const support = publicTask(card.id, 'support');
    const scoringRules = [...card.scoringRules];
    if (card.id === 'sensor') scoringRules[1] = '实际打开左右近处得 2 分，打开其中一侧得 1 分。只打开外侧、采样记录或直接继续得 0 分。';
    return { ...card, scoringRules, supportSnapshot: support,
      scoringProcedure: '计划和实际核查分别按关键记录覆盖数计分。改变计划本身不加减分。依据学生下次怎样使用知点及其理由评价策略更新。核查后的判断与最终数学结论单独分析。',
      scoringAnchors: card.scoringAnchors.map((anchor, index) => ({
      ...anchor, rule: scoringRules[Math.floor(index / 3)]
    })), dimensionEvidence: {
      ...dimensionEvidence, aiIntervention: task.aiIntervention.text, initialReason: describe(task.evidence),
      inspections: task.evidence.map(({ value, label }) => `${label}：${observations[value]}`).join('；'),
      inspectionConclusion: describe(support.inspectionConclusions),
      reflectionDecision: describe(reflect.decisions),
      reflectionReasonChoice: describe(reflect.reasonOptions)
    } };
  });
}

function mathSummary(responses) {
  const summary = prior.mathSummary(responses);
  return { ...summary, instrumentVersion: version, items: summary.items.map(item =>
    item.instrumentVersion ? { ...item, instrumentVersion: version } : item) };
}

module.exports = {
  ...prior, version, publicInstrument, publicTask, normalizeSubmission, automaticEvidence, ratingCards, mathSummary, facts,
  outcome: (id, choice) => publicTask(id, 'reflect').decisions?.find(option => option.value === choice)?.label ?? prior.outcome(id, choice),
  gradeMath: (...args) => ({ ...prior.gradeMath(...args), instrumentVersion: version }),
  summarizeRatings: input => ({ ...prior.summarizeRatings(input), instrumentVersion: version, scoringPolicy })
};
