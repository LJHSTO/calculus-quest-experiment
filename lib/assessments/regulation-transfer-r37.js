'use strict';

const prior = require('./regulation-transfer-r36');
const figures = require('./assessment-figures-r37');
const version = 'regulation-transfer-r37-20261119';
const sensorGuide = '第 7 分钟的点值是 9，附近两侧都接向 5。另一台仪表右段载入后，两侧分别接向 12、15。';
const sensorFacts = {
  left: '从左边靠近 7，读数接近 5。',
  right: '从右边靠近 7，读数接近 5。',
  hint: '这张便签回答的是第 7 分钟当时的读数。'
};

function publicTask(id, phase = 'attempt') {
  const task = { ...prior.publicTask(id, phase), instrumentVersion: version };
  if (id !== 'sensor') return task;
  if (phase === 'attempt') {
    return {
      ...task,
      context: '仪表有两栏：“这一刻的读数”和“靠近这一刻时的趋势”。知点留下旧便签：“读数是 9。”今天要填的是趋势栏。',
      question: {
        ...task.question,
        prompt: '根据第 7 分钟附近的完整曲线，可以直接把 9 填进趋势栏吗？',
        figure: figures.publicFigure('sensor')
      },
      evidence: task.evidence.map(option => ({ ...option, label: option.label.replace('第 5 分钟', '第 7 分钟') }))
    };
  }
  if (phase === 'support') task.actions = task.actions.map(action =>
    action.value === 'inspect' ? { ...action, label: '把读数线移向 7 的左侧或右侧' } : action);
  return task;
}

function publicInstrument() {
  const description = prior.publicInstrument();
  return {
    ...description, version,
    introduction: '接下来做两道新任务，再做一道帮助设置情境。先根据已有记录作判断，再决定要查什么。做完一道新题后，你会看到补充记录。请选择下一步的做法，并用一句话说明依据。'
  };
}

function ratingCards() {
  return prior.ratingCards().map(card => {
    if (card.kind !== 'behavior') return card;
    const procedure = '选择证据和实际核对由系统按记录评分。评分者对照更新操作与一句话理由，给更新维度评分。';
    const rules = card.id === 'sensor' ? [
      '选择证据：左右两段 2 分；只看左段 1 分；实心点 0 分。',
      '行动：核对两侧，或首答“需要改”、选了两段且直接继续，得 2 分。只查一侧或只打开便签得 1 分。其余直接继续得 0 分。',
      '更新：标记没有共同趋势并用 12、15 说明，得 2 分。标记正确但理由笼统，或重开曲线且指出新右段，得 1 分。填 12，或理由与新记录无关，得 0 分。'
    ] : [
      '选择证据：编号 4 得 2 分，编号 3 得 1 分，编号 1 或 2 得 0 分。',
      '行动：实测编号 4 得 2 分。只测编号 3、只看线索或先保留两种可能再直接继续得 1 分。排除一种程序且直接继续得 0 分。',
      '更新：移出丙并以实测 13 对照丙预测的 11 和丁预测的 13，得 2 分。移出丙但理由笼统，或保留两者/查看线索且理由指向新记录，得 1 分。移出丁，或理由与新记录无关，得 0 分。'
    ];
    if (card.id !== 'sensor') return { ...card, scoringProcedure:procedure, scoringRules:rules };
    const first = publicTask('sensor');
    return {
      ...card,
      guide: sensorGuide,
      scoringProcedure: procedure,
      scoringRules: rules,
      scoringAnchors: card.scoringAnchors.map(anchor => ({
        ...anchor,
        example: anchor.example.replace('第 5 分钟', '第 7 分钟').replace('可以”填 8', '可以”填 9'),
        rule: anchor.rule.replace('左侧接近 6', '左侧接近 5')
      })),
      dimensionEvidence: {
        ...card.dimensionEvidence,
        initialReason: first.evidence.map(option => option.value + ' = ' + option.label).join(' / '),
        inspections: Object.entries(sensorFacts).map(([key, fact]) => key + ' = ' + fact).join('；')
      },
      mathKeys: Object.fromEntries(Object.entries(card.mathKeys).map(([key, value]) =>
        [key, { ...value, analysis: sensorGuide }]))
    };
  });
}

function automaticEvidence(session) {
  const result = {};
  for (const id of ['sensor','rule_evidence']) {
    const response = session.responses?.[id] || {};
    const events = session.events?.filter(event => event.taskId === id) || [];
    const submitted = events.some(event => event.type === 'initial_attempt_saved');
    const action = events.find(event => event.type === 'support_action_saved');
    const inspections = action?.inspections || [];
    const left = inspections.includes('left');
    const right = inspections.includes('right');
    const hint = inspections.includes('hint');
    const both = left && right;
    const evidence = id==='sensor'?{ A:2,B:1,C:0 }:{ A:0,B:0,C:1,D:2 };
    let actionScore = null;
    if (action) {
      if (id === 'sensor') {
        const justifiedContinue = !inspections.length && response.initialAnswer==='B' && response.initialReason==='A';
        actionScore = both || justifiedContinue ? 2 : left || right || hint ? 1 : 0;
      } else {
        actionScore = inspections.includes('four') ? 2 :
          inspections.includes('three') || hint || response.initialAnswer==='B' ? 1 : 0;
      }
    }
    result[id] = {
      scores: [submitted ? evidence[response.initialReason] ?? null : null, actionScore],
      initialAnswer: response.initialAnswer ?? null,
      selectedEvidence: response.initialReason ?? null,
      actionAt: action?.at ?? null,
      inspections,
      ...(id==='sensor' ? { inspectedLeft:left, inspectedRight:right } : {}),
      directContinue: Boolean(action && !inspections.length)
    };
  }
  return result;
}

const gradeMath = (...args) => ({ ...prior.gradeMath(...args), instrumentVersion: version });

function mathSummary(responses) {
  const summary = prior.mathSummary(responses);
  return {
    ...summary, instrumentVersion: version,
    items: summary.items.map(item => item.instrumentVersion ? { ...item, instrumentVersion: version } : item)
  };
}

module.exports = {
  ...prior, version, publicTask, publicInstrument, ratingCards, gradeMath, mathSummary, automaticEvidence,
  facts: id => id === 'sensor' ? sensorFacts : prior.facts(id),
  summarizeRatings: input => ({ ...prior.summarizeRatings(input), instrumentVersion: version,
    scoringPolicy:'logged_evidence_and_action_human_update_r37' })
};
