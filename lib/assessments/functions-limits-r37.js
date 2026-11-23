'use strict';

const previous = require('./functions-limits-r35');
const r34 = require('./functions-limits-r34');
const figures = require('./assessment-figures-r37');
const reading = require('./functions-limits-reading-r37');
const version = 'functions-limits-blueprint-r37-20261119';
const formativeVersion = 'functions-limits-formative-r37-20261119';

function single(question, labels, key, analysis, figureId) {
  return {
    question,
    options: labels.map((label, i) => ({ value: 'ABCD'[i], label })),
    answer: [key],
    analysis,
    figure: figures.publicFigure(figureId)
  };
}

function tableItem(id, input, trend) {
  return {
    ...single(
      `只看表里的观测值。从输入 ${input} 的两侧靠近它时，这些记录支持哪种描述？`,
      ['附近的输出看起来接近 1', `附近的输出看起来接近 ${trend}`,
        `附近的输出看起来接近 ${input}，因为输入在靠近 ${input}`,
        `表中没有哪个输出恰好等于 ${trend}，所以说不出趋近哪个数`],
      'B', `沿着表中两侧的记录往 ${input} 靠近，输出都越来越接近 ${trend}。恰好取 ${input} 时，输出是 1。`,
      id
    ),
    table: figures.tables[id]
  };
}

const domainAnswer = '两个函数不同。输入 1 时，f 没有定义，而 g(1)=7。删去 g 的输入 1，或补定义 f(1)=7，都能使两个函数相同。';
const patches = {
  X: {
    2: single('看紫线。乙的横坐标保持 3，纵坐标应改为多少才能落在紫线上？',
      ['3', '6', '7', '9'], 'C', '在横坐标 3 处找到紫线，再向左读到纵坐标 7。乙现在的纵坐标是 6。', 'x02'),
    4: tableItem('x04', 3, 5),
    5: { figure: figures.publicFigure('x05') },
    6: single('图中折线给出了函数在 x=2 附近的完整规则。下面哪个判断正确？',
      ['该点不连续，因为图像在这里有尖角，不光滑',
        '该点连续，因为从左右靠近 2 时输出都接近 4，而且这一点的值也是 4',
        '该点连续，因为只要某点有定义，函数在该点就连续',
        '该点不连续，因为左右两段一段上升、一段下降'],
      'B', '两侧输出都接近 4，函数在 x=2 时也取 4，三个条件都满足。', 'x06'),
    7: {
      question: '函数 f 允许除 1 以外的所有实数作为输入，按 f(x)=x+6 计算。函数 g 允许所有实数，按 g(x)=x+6 计算。\n①它们是同一个函数吗？用一个具体输入说明依据。\n②提出一种修改，使两个函数相同。',
      referenceAnswer: domainAnswer,
      analysis: domainAnswer,
      rubric: [
        { criterion: '判断不同，并指出输入 1 时 f 无定义而 g 有值。', points: 1 },
        { criterion: '删去 g 的输入 1 或补定义 f(1)=7。接受等价处理。', points: 1 }
      ]
    }
  },
  Y: {
    2: single('紫线表示函数的完整图像。乙的横坐标保持 4 不变，要把乙移到函数图像上，应把它的纵坐标改成多少？',
      ['4', '6', '8', '9'], 'D', '在横坐标 4 处，紫线的纵坐标是 9。', 'y02'),
    4: tableItem('y04', 6, 8),
    5: { figure: figures.publicFigure('y05') },
    6: single('有人说：“这幅图在 x=3 处有尖角，所以一定不连续。”哪项证据足以判断这句话不成立？',
      ['图上 x=3 处画的是实心点', '左右两段一段上升、一段下降',
        '从左右靠近 3 时输出都接近 4，而且这一点的值就是 4', '左右两段的倾斜程度相同'],
      'C', '在 x=3 处，两侧的趋近值与点值都是 4，所以连续。', 'y06')
  }
};

function reviseForm(form, item, index) {
  const patch = patches[form]?.[index + 1];
  const revised = {
    ...item, ...structuredClone(patch),
    id: item.id.replace('fl-r35-', 'fl-r37-'),
    pairId: item.pairId.replace('FLR35-', 'FLR37-'),
    instrumentVersion: version
  };
  if (patch?.options) {
    revised.options.push(...item.options.filter(option => option.value === '__unknown__'));
  }
  return revised;
}

const forms = (form = 'X') => previous.forms(form).map((item, index) => reviseForm(form, item, index));

function questions(phase, form) {
  const selected = form || { pre: 'X', post: 'Y', retention: 'Z' }[phase];
  return previous.questions(phase, selected).map((item, index) => reviseForm(selected, item, index));
}

function publicForm(phase, form) {
  return {
    ...previous.publicForm(phase, form), instrumentVersion: version,
    items: questions(phase, form).map(({ answer, analysis, rubric, referenceAnswer, commentPrompt, hasAnswer, ...item }) => item)
  };
}

function reviseFormative(number, original) {
  const item = { ...r34.revised('formative', number, original), instrumentVersion: formativeVersion };
  if (number === 7) return reading.revise('formative07',item);
  if ([5, 11].includes(number)) item.figure = figures.publicFigure('formative' + String(number).padStart(2, '0'));
  if (number === 12) {
    const prompt = '某内点左极限是 1、右极限是 7。若只允许修改点值，哪项正确？';
    const labels = ['改为 7 就连续', '改为 4 就连续', '改为 1 就连续', '没有一个点值能同时匹配两侧，只改点值不能修复'];
    Object.assign(item, {
      prompt, question: prompt,
      options: item.options.map(option => ({ ...option, label: labels[Number(option.value)] ?? option.label })),
      analysis: '左右趋近的值分别为 1 和 7。修改单独一个点的值，无法让两侧接向同一个数。'
    });
  }
  return item;
}

module.exports = { ...previous, version, formativeVersion, forms, questions, publicForm, reviseFormative };
