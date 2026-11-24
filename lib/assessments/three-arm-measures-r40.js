'use strict';

const instrument = structuredClone(require('./three-arm-measures-r39'));
instrument.version = 'three-arm-measures-functions-r40';

const previous = new Map(instrument.surveys.filter(q => q.time === '前测前').map(q => [q.id, q]));
const numbered = (id, code) => ({ ...previous.get(id), code });
const independent = ['rule', 'nearby', 'evidence'].map((task, index) =>
  numbered('baseline_efficacy_' + task, 'B0' + (index + 4)));

const assisted = [
  ['B07', 'baseline_ai_hint', '利用提示', '做数学题卡住时，如果 AI 只给我一点线索，我有把握根据这条线索自己试着做下一步。'],
  ['B08', 'baseline_ai_graph', '读图', '如果 AI 提醒我关注坐标图中的某个位置，我有把握回到图上找到提示所指的信息。'],
  ['B09', 'baseline_ai_verify', '核对建议', '如果不确定 AI 对数学题的解释是否正确，我有把握用题目里的图像或数据核对它的解释。'],
];

const trust = [
  ['B10', 'prior_trust_correctness', '提示可靠性', '我相信主动式 AI 学习助手提供的数学提示通常是正确的。'],
  ['B11', 'prior_trust_detection', '判断可靠性', '我相信主动式 AI 学习助手能比较可靠地判断我什么时候确实需要帮助。'],
  ['B12', 'prior_trust_goal', '帮助目标', '我相信主动式 AI 学习助手会以帮助我理解题目为目标，而不是只让我更快得到答案。'],
];

const expectations = [
  ['B13', 'trigger', '你在一道题上停留了较久，也提交过答案。你预期助手最可能依据什么来判断你是否需要帮助？',
    ['主要看停留时间', '主要看作答结果', '结合停留时间和作答结果', '没有明确预期']],
  ['B03', 'timing', '你刚提交了一次错误答案，正在检查自己的解法，还没向 AI 求助。你预期助手最可能什么时候出现？',
    ['刚答错就出现', '等我自己检查一会儿再出现', '先不出现，等我主动求助', '没有明确预期']],
  ['B14', 'content', '如果你卡在一道题的某一步，助手给出第一条提示，你预期它会讲到什么程度？',
    ['给一点线索，让我自己想', '告诉我下一步怎么做', '给出完整解法', '没有明确预期']],
  ['B15', 'placement', '你正在电脑上做题，没有打开聊天窗口。你预期助手主动给出的提示最可能显示在哪里？',
    ['题目旁边', '页面侧栏或聊天区', '页面中央的弹窗', '没有明确预期']],
  ['B16', 'initiative', '你没向助手求助，但它判断你可能需要帮助。你预期它会怎样让你知道有帮助可用？',
    ['先问我要不要看，等我同意才显示提示', '直接显示提示，由我决定看不看', '只显示一个可点击的帮助入口，不主动展开提示', '没有明确预期']],
  ['B17', 'continuation', '你刚看完助手给的一条提示，还没试着继续做题。你预期接下来最可能发生什么？',
    ['助手接着给下一条提示', '助手先让我回到题目自己试，想继续可以再求助', '助手先问我要不要下一条提示，再根据我的选择继续或结束', '没有明确预期']],
];

const baseline = [
  { ...numbered('ai_experience', 'B01'), section: '使用 AI 学习的经历' },
  { ...numbered('pa_experience', 'B02'), section: '使用 AI 学习的经历', showIf: { id: 'ai_experience', values: [2, 3, 4, 5] } },
  ...independent,
  ...assisted.map(([code, id, purpose, text]) => ({
    ...independent[0], code, id, text, construct: 'AI 辅助数学学习自我效能', purpose,
    section: '借助 AI 提示解决数学任务', instructions: '请选择你完成每项任务的把握程度。',
    measurementRole: 'ai_assisted_task_efficacy', status: '根据任务特定自我效能原则拟题'
  })),
  ...trust.map(([code, id, purpose, text]) => ({
    ...independent[0], code, id, text, construct: '对主动式 AI 助手的预期信任', purpose,
    scale: '五级同意程度', responseLabels: ['非常不同意', '比较不同意', '既不同意也不反对', '比较同意', '非常同意'],
    allowNotApplicable: true, notApplicableLabel: '无法判断', notApplicableValue: 'unknown', section: '你对主动式 AI 学习助手的预期',
    instructions: '请选择认同程度，尚未形成判断时可选“无法判断”。', measurementRole: 'prior_ai_trust',
    status: '依据自动化信任框架拟题', source: 'Lee 与 See（2004），自动化信任与适当依赖',
    sourceUrl: 'https://doi.org/10.1518/hfes.46.1.50_30392'
  })),
  ...expectations.map(([code, dimension, text, options]) => ({
    ...previous.get('pa_expect_' + dimension), code, id: 'pa_scenario_' + dimension, text, options,
    section: '在这些情境里，你预计助手会怎样做？'
  }))
];

instrument.surveys = [...baseline, ...instrument.surveys.filter(q => q.time !== '前测前')];
module.exports = instrument;
