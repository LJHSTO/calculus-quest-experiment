'use strict';

const figures = require('./assessment-figures-r37');
const supports = [[1,5],[2,3],[2,4],[3,3],[5,2],[1,9],[2,7],[4,4]];
const targeted = [[1,7],[2,6],[3,4],[5,3]];

function readTable(input, factor, pointValue) {
  const inputs = [input - 0.1, input - 0.01, input + 0.01, input + 0.1];
  const display = n => Number(n.toFixed(2)).toString();
  const rows = [
    ['输入', ...inputs.map(display)],
    ['输出', ...inputs.map(n => display(n * factor))]
  ];
  if (pointValue !== null) {
    rows[0].splice(3, 0, String(input));
    rows[1].splice(3, 0, String(pointValue));
  }
  return rows;
}

function definitions() {
  return [
    ['formative07', 1, 4, null],
    ...supports.map(([a,k],i) => ['support-'+(25+i), a, k, i%2 ? a===1 ? 2 : 1 : null]),
    ...targeted.map(([a,k],i) => ['targeted-'+(25+i), a, k, null])
  ];
}

function installTables() {
  for (const [id,input,factor,pointValue] of definitions()) {
    figures.registerTable(id, readTable(input, factor, pointValue));
  }
}

function revise(id, original) {
  const definition = definitions().find(([name]) => name === id);
  if (!definition) return original;
  const [,input,factor,pointValue] = definition;
  const trend = input * factor;
  const inputLabel = `输入 ${input}`;
  const table = readTable(input, factor, pointValue);
  const unobserved = `${inputLabel} 处没有定义，所以附近说不出趋近值`;
  const followsInput = `附近的输出看起来接近 ${input}，因为输入在靠近 ${input}`;
  let prompt, labels;
  if (id === 'formative07') {
    prompt = '输入 1 处程序没有定义。从两侧靠近 1 时记录如下。这些记录支持哪种说法？';
    labels = ['附近的输出看起来接近 4', unobserved, followsInput, '只看左侧两项就能确定两侧的趋近值'];
  } else if (id.startsWith('targeted')) {
    prompt = `程序在${inputLabel}处没有定义。根据表中两侧的记录，输出看起来接近多少？`;
    labels = [`附近的输出看起来接近 ${trend}`, unobserved, followsInput];
  } else {
    const point = pointValue === null ? `输入 ${input} 处没有定义` : `f(${input})=${pointValue}`;
    prompt = `x≠${input} 时按 ${factor}x 计算，${point}。根据表中记录，从两侧靠近 ${input} 时，输出看起来接近多少？`;
    const singleSide = table[1][2];
    labels = [String(trend), String(input), pointValue === null ? unobserved : String(pointValue),
      `接近 ${singleSide}，只看左侧最靠近 ${input} 的一项`];
  }
  return {
    ...original, prompt, question: prompt, table, figure: figures.publicFigure(id),
    subSkill: 'nearby_pattern_from_table',
    options: [...labels.map((label,index) => ({ value: String(index), label })), { value:'__unknown__',label:'我不会' }],
    answer: Array.isArray(original.answer) ? ['0'] : '0',
    analysis: `把输入从两侧依次移近 ${input}，输出都向 ${trend} 靠近。${pointValue===null?'表里的附近记录和这一点是否有定义是两个问题。':`恰好输入 ${input} 时，点值是 ${pointValue}。`}`
  };
}

installTables();
module.exports = { revise };
