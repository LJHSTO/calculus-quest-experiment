'use strict';

const previous = require('./three-arm-measures-r33');
const instrument = structuredClone(previous);
instrument.version = 'three-arm-measures-functions-r34';
instrument.surveys = instrument.surveys.filter(q => q.id !== 'topic_experience');
const find = id => instrument.surveys.find(q => q.id === id);
const experience = [
  ['ai_experience','过去 30 天里，有多少天你用 AI 帮自己学习？',['0 天','1–3 天','4–11 天','12–21 天','22–30 天']],
  ['pa_experience','你还没开口提问，学习工具就先来帮你，这种事你遇到过吗？比如做错后，它先问你要不要看提示。',['没遇到过','遇到过一两次','有时遇到','经常遇到','记不清']],
  ['pa_prior_expectation','第一次用一款学习工具，还没看说明时，你原本预期它会怎么帮你？',['等我开口','发现我可能卡住时先问我','直接显示帮助','没有明确预期']]
];
for (const [id,text,options] of experience) Object.assign(find(id),{text,options});
const confidence = {
  rule:'给我两条新的输入输出规则，我有把握独立判断它们是否描述同一个函数。',
  nearby:'给我一张新的函数图，我有把握独立读出指定位置附近的变化趋势。',
  evidence:'有人用几条观测记录推断整段都在上升，我有把握独立判断这些记录够不够。'
};
for (const [skill,text] of Object.entries(confidence)) {
  find('baseline_efficacy_'+skill).text = text;
  find('efficacy_'+skill).text = text;
}
const wording = {
  competence5:'刚才学习时，我觉得自己能做好这些任务。',
  competence11:'我觉得自己有能力应对刚才的学习任务。',
  competence17:'回想刚才的学习，我觉得自己能达成这次学习的目标。',
  competence23:'刚才遇到较难的任务时，我也觉得自己有能力完成。',
  workload:'完成今天的学习任务时，我在思考上花了很大力气。',
  review_next:'回想今天的学习，我清楚下次遇到类似任务时想怎样使用知点，包括什么时候自己做。',
  configuration_burden:'今天决定怎样设置知点，让我感到费力。'
};
for(const [id,text] of Object.entries(wording))find(id).text=text;
for(const id of ['configuration_understood','configuration_alignment'])Object.assign(find(id),{group:'A B C',appliesTo:['A','B','C']});
const help=find('followup_math_help');
help.text='今天做数学保持与近迁移时，你用过哪些额外帮助？';
help.options=['笔记或截图','课件或解析','教材','搜索','其他 AI','他人','计算工具','其他','没有','不愿回答'];
const extra={...structuredClone(help),id:'followup_regulation_help',text:'今天做求助调节任务和配置情境时，你用过哪些额外帮助？任务里提供的线索不用选。'};
instrument.surveys.splice(instrument.surveys.indexOf(help)+1,0,extra);
module.exports=instrument;
