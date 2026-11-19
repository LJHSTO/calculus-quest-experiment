'use strict';
const instrument = structuredClone(require('./three-arm-measures-r32'));
instrument.version = 'three-arm-measures-functions-r33';
const question = id => instrument.surveys.find(q => q.id === id);
Object.assign(question('review_next'), {
  text: '回想第一阶段的学习后，我知道接下来想怎样学。'
});
Object.assign(question('review_connections'), {
  text: '回想今天的学习，我能说出一项设置和一次实际帮助是怎样对应的。',
  allowNotApplicable: true, notApplicableLabel: '没有遇到可以回想的帮助'
});
Object.assign(question('mc_linked_review'), {
  text: '到了回顾环节，页面给你看了什么？',
  options: ['按时间连在一起的设置、帮助和作答记录', '一段指引，请我自己回想刚才的学习', '没有看到或记不清']
});
module.exports = instrument;
