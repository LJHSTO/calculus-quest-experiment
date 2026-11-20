'use strict';

const instrument = structuredClone(require('./three-arm-measures-r35'));
instrument.version = 'three-arm-measures-functions-r36';

const item = id => instrument.surveys.find(question => question.id === id);
Object.assign(item('agent_fit_continuation'), {
  text: '上一次看完提示后还想再看一步时，知点继续给了我需要的帮助。',
  notApplicableLabel: '今天没有遇到看完提示后还想再看一步的情况',
  purpose: '记录还需要帮助时，学生是否获得合适的后续帮助。'
});

for (const [id, text, purpose] of [
  ['followup_math_help', '做保持与近迁移测验时，你用过哪些额外帮助？', '记录独立数学测验中的外援。'],
  ['followup_regulation_help', '做两道调节任务和配置情境时，你还用了哪些帮助？请只选任务页面以外的帮助。', '记录调节任务中来自页面以外的帮助。']
]) {
  const question = item(id);
  question.text = text;
  question.options = question.options.slice(0, 8).concat('没有使用额外帮助');
  question.exclusiveOptions = [9];
  question.purpose = purpose;
}

module.exports = instrument;
