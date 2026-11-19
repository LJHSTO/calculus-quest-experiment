'use strict';
const prior = require('./functions-limits-r31');
const version = 'functions-limits-blueprint-r32-20261117';
function forms(form = 'X') {
  const items = prior.forms(form).map((item, i) => ({
    ...item, id: `fl-r32-${form}-${i + 1}`, pairId: `FLR32-P${i + 1}`, instrumentVersion: version
  }));
  if (form === 'Y') {
    const referenceAnswer = '修改乙可行。输入4两侧的输出都趋近6，而删去点值会使函数在4处没有定义。须保留输入4并规定其输出为6。';
    Object.assign(items[7], {
      question: '一张分段计算表写着：输入小于4时输出x+2，大于4时输出2x−2，恰好为4时输出9。甲想删掉输入4这一行。乙想保留这一行，只改它的输出。\n①比较从两侧靠近4时的输出，说明甲的做法能否让函数在4处连续。②若采用乙的做法，这一行应填什么？',
      referenceAnswer, analysis: referenceAnswer,
      rubric: [{criterion:'指出两侧均趋近6，删行会使函数在4处无定义，不能在此连续。',points:1},{criterion:'保留输入4并把该行输出改为6。接受等价数式或短句。',points:1}]
    });
  }
  return items;
}
function questions(phase, form) {
  const chosen = form || {pre:'X',post:'Y',retention:'Z'}[phase];
  if (!['pre','post','retention'].includes(phase)) throw Error('无效测量阶段');
  return forms(chosen).map(item => ({...item,id:item.id.replace('fl-r32-',`fl-r32-${phase}-`)}));
}
function publicForm(phase,form) {
  return {...prior.publicForm(phase,form),instrumentVersion:version,
    items:questions(phase,form).map(({answer,analysis,rubric,referenceAnswer,commentPrompt,hasAnswer,...q})=>q)};
}
module.exports = {...prior,version,forms,questions,publicForm};
