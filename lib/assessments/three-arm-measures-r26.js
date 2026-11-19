'use strict';
// New protocol only. The r19 instrument and existing protocol snapshots are unchanged.
const previous = require('./three-arm-design-v1');
const clone = value => JSON.parse(JSON.stringify(value));
const instrument = clone(previous);
instrument.version = 'three-arm-measures-functions-r26-20261116';
instrument.origin = 'r26：六维主动式助手设计空间外化为学生配置；三组共同功能介绍与操作检查；当天开放配置情境仅预试；正式结束问卷新增两项操控识别。保留r19题面与冻结协议供历史分析。';
instrument.status = 'draft_for_teacher_review_and_pilot';
instrument.changeLog = [
  '保留自主满足4题、能力满足4题与前后相同的3题任务自我效能；分别分析，不新增总自主性量表。',
  '当天两道开放配置情境移至pilotOnlySurveys，不进入正式或普通体验流程，避免共同策略练习污染延迟任务。',
  '两项共同操控识别置于当天结束问卷末尾，只描述权限与回顾呈现，不计学习分、不按作答排除参与者。',
  '三组共同操作检查只核对如何求助与结束帮助；原U1至U6保留教师/预试审阅，不作为正式入门训练。',
  '学习前核对习惯允许此前未使用AI学习者选择不适用；中段保持或调整的补充说明可选，优先于旧材料的强制文字要求。'
];
const pilotIds = new Set(['scenario_timing', 'scenario_initiative']);
instrument.pilotOnlySurveys = instrument.surveys.filter(q => pilotIds.has(q.id)).map(q => ({ ...q,
  researchUse: 'pilot_only', appliesTo: ['A', 'B', 'C'],
  stageLabel: '独立预试或教师审阅；不进入正式及普通体验流程',
  purpose: '预试配置情境的可理解性与评分可执行性', measurementRole: 'pilot_only_scenario',
  status: '仅预试；不是r26正式结局或延迟任务基线'
}));
instrument.surveys = instrument.surveys.filter(q => !pilotIds.has(q.id));
const phaseLabel = {
  '前测前': '当天：共同功能介绍与数学前测之前',
  '即时后测后': '当天：数学后测及最终回顾完成后',
  '中段回顾后的决定': '当天：中段回顾之后，继续课程之前',
  '三天后主要测验完成后': '72小时随访：保持、近迁移及调节任务结束之后',
  '一次合格可见的帮助或询问结束后': '当天：一次已达到可见标准的帮助或询问结束后'
};
function role(q) {
  if (q.time === '前测前') return /^baseline_efficacy/.test(q.id) ? ['探索性任务自我效能基线', 'baseline_task_efficacy'] : ['背景、基线倾向或兴趣描述', 'baseline_descriptor'];
  if (/^autonomy/.test(q.id)) return ['自主需要满足：4题完整均分', 'secondary_autonomy_satisfaction'];
  if (/^competence/.test(q.id)) return ['能力需要满足：4题完整均分', 'secondary_competence_satisfaction'];
  if (/^efficacy/.test(q.id)) return ['探索性任务自我效能：与学习前同措辞', 'exploratory_task_efficacy'];
  if (q.id.startsWith('configuration_')) return ['自主配置流程体验，B/C单独报告', 'configuration_experience'];
  if (q.id === 'decision_reason') return ['保持或调整的过程理由；补充说明可选', 'optional_process_reason'];
  if (q.id === 'outside_practice') return ['随访额外学习描述，不作分组前协变量', 'followup_exposure'];
  if (['usefulness', 'timing', 'event_disruption'].includes(q.id)) return ['事件体验描述，询问与帮助正文分开', 'event_experience'];
  return ['单项体验或自陈倾向，分别报告', 'exploratory_single_item'];
}
instrument.surveys = instrument.surveys.map(q => {
  const [purpose, measurementRole] = role(q);
  return { ...q, researchUse: 'formal_and_preview', appliesTo: q.group.split(' '), stageLabel: phaseLabel[q.time] || q.time, purpose, measurementRole };
});
Object.assign(instrument.surveys.find(q => q.id === 'pa_verify_habit'), {
  allowNotApplicable: true, notApplicableLabel: '不适用：此前没有使用过AI帮助学习',
  status: 'r26增加未使用AI者的不适用选项；自编单项，待认知访谈与预试'
});
Object.assign(instrument.surveys.find(q => q.id === 'agent_overreliance'), {
  construct: '自陈依赖倾向',
  purpose: '自陈倾向，不据单项推断实际过度依赖或校准准确率'
});
instrument.surveys.push(
  { id: 'mc_configuration_permission',
    text: '这次学习中，我能否自行选择或调整知点的帮助设置？',
    options: ['可以，在系统提供的设置步骤中自行选择或调整', '不可以，只能查看统一设置', '不记得或不确定'],
    construct: '操控识别：配置权限', type: 'choice', group: 'A B C', appliesTo: ['A', 'B', 'C'],
    time: '即时后测后', stageLabel: '当天结束问卷最后；两阶段回顾均完成后',
    scale: '单选；不计学习成绩，不提供正误反馈', researchUse: 'formal_and_preview',
    purpose: '核对参与者是否识别分配条件；不作学习成绩或排除标准', measurementRole: 'manipulation_check',
    source: '本方案r26自编事实识别题', status: '待认知访谈；非成熟心理量表', section: '确认刚才的使用流程' },
  { id: 'mc_linked_review',
    text: '阶段回顾怎样呈现设置、实际帮助和独立检查记录？',
    options: ['系统把有关记录整理成对应关系，一起呈现', '各类记录分开展示，没有由系统整理成对应关系', '没有看到或不记得'],
    construct: '操控识别：关联回顾呈现', type: 'choice', group: 'A B C', appliesTo: ['A', 'B', 'C'],
    time: '即时后测后', stageLabel: '当天结束问卷最后；两阶段回顾均完成后',
    scale: '单选；不计学习成绩，不提供正误反馈', researchUse: 'formal_and_preview',
    purpose: '核对是否识别系统组织的关联；不以自陈代替实际界面和曝光日志', measurementRole: 'manipulation_check',
    source: '本方案r26自编事实识别题', status: '待认知访谈；非成熟心理量表', section: '确认刚才的使用流程' }
);
// Research-only keys; do not include them in participant survey payloads.
instrument.manipulationCheckKeys = {
  mc_configuration_permission: { expectedByArm: { A: 2, B: 1, C: 1 }, noRecallValue: 3 },
  mc_linked_review: { expectedByArm: { A: 2, B: 1, C: 2 }, noRecallValue: 3 }
};
instrument.onboardingChecks = [
  { id: 'operation_help_entry', text: '学习过程中需要帮助时，你可以怎样找到知点？',
    options: [{ value: 'open_zhidian', label: '点击“知点”，提出问题或选择当前需要的帮助' }, { value: 'wait_only', label: '只能等待知点主动出现' }, { value: 'uncertain', label: '不确定' }],
    correctValue: 'open_zhidian', explanation: '需要帮助时可以主动打开“知点”，不必等它先出现。', purpose: 'operation_understanding', scoredAsOutcome: false },
  { id: 'operation_end_help', text: '想先自己尝试、结束当前这轮帮助时，应该怎么做？',
    options: [{ value: 'end_current_help', label: '点击“结束这轮帮助”，再回到课件尝试' }, { value: 'skip_question', label: '直接跳到下一题，当前帮助会自动完成' }, { value: 'uncertain', label: '不确定' }],
    correctValue: 'end_current_help', explanation: '先结束这轮帮助，再回到课件尝试；进入下一题不是结束帮助的替代操作。', purpose: 'operation_understanding', scoredAsOutcome: false }
];
instrument.onboardingPolicy = { sameContentAcrossArms: true, immediateOperationalFeedback: true, retriesAllowed: true, scoredAsOutcome: false,
  excludeForError: false, instructionBoundary: '只教入口和操作，不教如何根据记录选择最佳配置。',
  recordFields: ['firstResponses', 'lastResponses', 'attemptCount', 'completedAt'] };
instrument.teacherOnlyUnderstanding = instrument.understanding.map(row => [...row]);
instrument.understanding = [];
instrument.commonFeatureIntroduction = [
  { id: 'D1', label: '判断依据', meaning: '决定考虑主动帮助时，需要哪些困难线索。', example: '有的设置在出现一条明确线索后考虑帮助，有的等待多个线索一致。' },
  { id: 'D2', label: '介入时机', meaning: '决定在合适的任务边界怎样等待。', example: '两种设置都避开正在输入或拖动的时刻；少打扰还设置提醒间隔。' },
  { id: 'D3', label: '讲解方式', meaning: '决定第一次帮助先给线索、步骤还是相关例子。', example: '同一个帮助入口可以先呈现一句线索，也可以先呈现分步说明。' },
  { id: 'D4', label: '显示位置', meaning: '决定帮助放在当前任务旁，还是放在侧栏。', example: '显示位置改变，不会同时替你更改是否先询问。' },
  { id: 'D5', label: '出现方式', meaning: '决定知识帮助先询问，还是可直接出现。', example: '知识提示可以按设置直接显示；是否接受和何时结束仍由你决定。' },
  { id: 'D6', label: '继续帮助', meaning: '决定本轮帮助后的补充方式。', example: '结束当前帮助，或按本轮规则在仍有困难时再补充；它不是三天后的提醒设置。' }
];
instrument.scoringNotes.scenarios = 'r26当天两道开放配置情境仅用于独立预试或历史评分，不在正式/普通体验流程采集；保留原三项0–2量规，每题0–6分别报告，不合并延迟情境分。';
instrument.scoringNotes.manipulationChecks = '两项操控识别单独报告匹配/不匹配/不记得及实际曝光，答案不计学习成绩，不反馈正误，不依此剔除参与者或重分组。';
instrument.scoringNotes.configuration = 'B/C配置负担等仅在适用组分析；A为结构性不适用。配置选择耗时单独记录；C−A估计整体自主配置流程而非纯粹选择权。';
instrument.scoringNotes.missing = '未答保留缺失；允许项目中的na为明确不适用；A未显示的B/C配置项为结构性不适用。均不记0或中点。';
instrument.scoringNotes.agentItems = '控制感、理解、求助判断、核对、信任、自陈依赖倾向为单项分别报告；不合成总分，不将自陈依赖称为客观校准准确率。';
instrument.scoringNotes.primary = '72小时behavior_12为唯一主结局，B−C为唯一主比较；主指标为待教师与预试审阅的候选操作化，不声称已验证一般调节能力。';
module.exports = instrument;
