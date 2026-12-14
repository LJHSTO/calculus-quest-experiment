'use strict';

const prior = require('./functions-limits-checks-r50');
const figures = require('./assessment-figures-r37');
const version = 'functions-limits-checks-r52-20261213';
const positionLabels = ['P、Q 都在图上', '只有 P 在图上', '只有 Q 在图上', 'P、Q 都不在图上'];
const limitLabels = (left, right) => [
  `不能，左右仍分别趋近 ${left} 和 ${right}`,
  `能，把点值设为左侧趋近的 ${left}`,
  `能，把点值设为 ${left} 和 ${right} 的平均值`,
  '能，给分界点任意一个有限值'
];
const revisions = {
  common: {
    8: ['不能，两式在 x = 2 的值一直不同', '能，取 b = 2 让两式的输出相等', '能，取 b = 0 让两式的输出相等', '能，右式含 x − 2，任取 b 都可以'],
    9: positionLabels,
    10: positionLabels,
    11: positionLabels,
    15: [positionLabels[3], ...positionLabels.slice(0, 3)],
    16: positionLabels,
    33: limitLabels(6, 7),
    34: limitLabels(7, 8),
    35: limitLabels(8, 9),
    37: ['不能，两侧的趋近值不同', '能，把点值设为左侧趋近的 1', '能，把点值设为右侧趋近的 2', '能，把点值设为两侧的平均值 1.5'],
    40: limitLabels(13, 14),
    45: ['只改点值无法让两侧相接', '改为 0，使点值接上左侧', '改为 1，取两侧的平均值', '保持为 2，使点值接上右侧'],
    48: ['可以，改为两侧的趋近值 13', '已经连续，保持现有点值', '不能，两侧靠近的高度不同', '可以，把函数值改为 0']
  },
  specific: {
    9: ['两式在非零输入处相同，只有 g 在零处有值', '约分后得到同样的式子，所以定义域相同', '原分子在零处为零，因此两式都排除零'],
    11: ['从 −1 开始，取所有实数但去掉 2', '从 −1 开始，取右侧的全部实数', '除 2 以外，取数轴上的全部实数'],
    19: ['连结 (0, 0)、(0.5, 2)、(1, 1)、(2, 4)', '在 [0, 2] 上统一按 f(x) = x² 计算', '连结 (0, 0)、(1, 1)、(2, 4) 三点'],
    33: ['改点值无效，两侧仍趋近不同的值', '设为 2，让两侧靠到中间值', '设为 3，与右侧的输出趋势相同'],
    38: ['两侧都无界减小，双侧有限极限不存在', '由于点值为 0，双侧极限等于 0', '分母是平方，所以两侧输出都无界增大'],
    45: ['只填一个点值无法让两侧接上', '填 −1，让点值与左侧趋近值相等', '填 1/2，让点值取两侧趋近值的平均']
  }
};

function revise(item, index, patches) {
  const labels = patches[index + 1];
  const wrong = labels?.slice(1);
  const options = item.options.map(option => {
    if (option.value === '__unknown__') return { ...option };
    if (labels) return { ...option, label: option.value === item.answer ? labels[0] : wrong.shift() };
    if (item.knowledgePointId === 'GH-01-K01' && /^−?\d+(\/\d+)?$/.test(option.label) && /\bb\b/.test(item.prompt)) {
      return { ...option, label: `b = ${option.label}` };
    }
    return { ...option };
  });
  const updated = { ...structuredClone(item), id: `${item.previousId}-r52`, previousId: item.id, instrumentVersion: version, options };
  // Keep the option values already issued to learners. The figure fixes the
  // coordinates, so changing the label on an existing value would invert it.
  if (labels === positionLabels) {
    const [p, q] = figures.candidateMarkers(item.figure.id);
    const height = x => 2 * x + 1;
    if (p.label !== 'P' || q.label !== 'Q' || height(p.x) !== p.y || height(q.x) === q.y) throw new Error(`Unexpected coordinates for ${item.id}`);
    updated.answer = options.find(option => option.label === '只有 P 在图上').value;
    updated.analysis = `P 的横坐标是 ${p.x}，代入得 ${p.y}。Q 的横坐标是 ${q.x}，代入应得 ${height(q.x)}，图中标的是 ${q.y}。只有 P 在图上。`;
  }
  if (patches === revisions.common && index + 1 === 37) {
    updated.prompt = 'x < 1 时 f(x) = 2 − x，x > 1 时 f(x) = x² + 1。只改 f(1)，能让 x 趋近 1 时的双侧有限极限存在吗？';
  }
  return updated;
}

const common = prior.common.map((item, i) => revise(item, i, revisions.common));
const membershipChecks = new Map(common.filter(item => item.figure?.representation === 'complete_rule_with_candidate_markers')
  .map(item => [item.id, item]));

// Read-time correction for the four old P/Q keys. Keep the actual receipt,
// including its displayed order, version and recorded decision, intact.
function reviewGrade(record) {
  const item = membershipChecks.get(record?.checkId);
  if (!item || record.scoringCorrection || record.instrumentVersion === version ||
      ['skipped', 'declined', 'cancelled'].includes(record.status)) return record;
  const originalCorrect = record.correct ?? record.isCorrect;
  if (typeof originalCorrect !== 'boolean' || record.response == null) return record;
  const response = item.options.find(option => option.value === String(record.response));
  const key = item.options.find(option => option.value === item.answer);
  if (!response) return record;
  const savedLabel = record.responseLabel || record.itemSnapshot?.options?.find(option => option.value === response.value)?.label;
  if (savedLabel && savedLabel !== response.label) return record;
  const correct = response.value === item.answer;
  return { ...record, correct, isCorrect:correct, success:correct, status:correct ? 'correct' : 'incorrect',
    responseLabel:response.label, correctLabel:key.label, explanation:item.analysis,
    scoringCorrection:{version, originalCorrect, source:item.figure.id} };
}
module.exports = { version, common, reviewGrade,
  specific: prior.specific.map((item, i) => revise(item, i, revisions.specific)) };
