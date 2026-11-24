'use strict';

const instrument = structuredClone(require('./three-arm-measures-r38'));
instrument.version = 'three-arm-measures-functions-r39';

const expectations = [
  ['trigger', '什么情况会让它来帮忙？', ['我做错或反复尝试时', '我停留了一段时间时', '我主动求助时']],
  ['timing', '它会在什么时候开口？', ['发现问题就开口', '等我完成手头这一步', '等我自己打开帮助']],
  ['content', '第一条帮助里通常会有什么？', ['一个让我继续想的线索', '一个类似的例子', '分步的做法']],
  ['placement', '提示通常会出现在哪里？', ['当前任务旁边', '单独的对话区']],
  ['initiative', '它打算提供帮助时，你会先看到什么？', ['询问我要不要看', '直接显示一条提示']],
  ['continuation', '看完第一条提示后，接下来会怎样？', ['由我决定要不要继续', '它会接着讲', '这一轮就结束了']]
];
const index = instrument.surveys.findIndex(q => q.id === 'pa_prior_expectation');
const previous = instrument.surveys[index];
instrument.surveys.splice(index, 1, ...expectations.map(([dimension, text, options], position) => ({
  ...previous, id: 'pa_expect_' + dimension, text, options: [...options, '还没有明确预期'],
  section: '第一次用会主动帮忙的 AI 学习工具，你预计它会怎样？',
  construct: '主动帮助的先前预期', dimension: 'D' + (position + 1),
  purpose: '描述功能介绍前的预期，按维度报告选项分布。'
})));
const check = instrument.onboardingChecks.find(q => q.id === 'operation_signal');
Object.assign(check, {
  id: 'operation_check', text: '看完提示，你想试试自己能不能独立做一道新题。接下来选什么？',
  options: [{value:'ask_again',label:'继续追问刚才的提示'}, {value:'independent',label:'进入独立检查，自己作答'}, {value:'close',label:'结束这轮帮助，返回课件'}],
  correctValue: 'independent', explanation: '进入独立检查后，知点会收起讲解，让你先作答。', purpose: 'operation_understanding'
});
module.exports = instrument;
