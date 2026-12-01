'use strict';

const instrument = structuredClone(require('./three-arm-measures-r42'));
instrument.version = 'three-arm-measures-functions-r43-20261129';

const helpEntry = instrument.onboardingChecks.find(item => item.id === 'operation_help_entry');
Object.assign(helpEntry, {
  text: '如果我还没有主动点击“知点”，学习过程中可能发生什么？',
  options: [
    { value: 'proactive_trigger', label: '知点可能根据学习线索和设置主动提醒；我也能主动打开，并决定是否接受或结束帮助' },
    { value: 'manual_only', label: '只有我点击“知点”后，它才会开始帮助' },
    { value: 'automatic_solution', label: '只要我停留一会儿，它就会自动给出完整解法并替我作答' }
  ],
  correctValue: 'proactive_trigger',
  explanation: '知点会结合学习线索和当前设置，判断是否主动提供知识提示或帮助邀请；这不等于自动替你作答。你也可以主动打开知点提问，并决定是否接受、继续或结束帮助。',
  purpose: 'operation_and_proactive_understanding'
});

instrument.onboardingChecks = instrument.onboardingChecks.filter(item => item.id !== 'operation_ask');

module.exports = instrument;
