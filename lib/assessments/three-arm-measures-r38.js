'use strict';

const instrument = structuredClone(require('./three-arm-measures-r37'));
instrument.version = 'three-arm-measures-functions-r38';
const continuation = instrument.surveys.find(item => item.id === 'agent_fit_continuation');
Object.assign(continuation, {
  text: '上一次看完知点的提示后，接下来的安排合我的需要。',
  notApplicableLabel: '今天没有完整经历过一轮知点的帮助',
  purpose: '学生结合独立尝试或再看一步的经历，评价这一轮帮助的收尾安排。'
});
const review = instrument.surveys.find(item => item.id === 'mc_linked_review');
review.options[0] = '页面把我的设置、知点的帮助和后续作答连在一起';
review.options.push('页面显示这段学习没有可回顾的帮助记录');
instrument.manipulationCheckKeys.mc_linked_review.emptyReviewValue = 4;
module.exports = instrument;
