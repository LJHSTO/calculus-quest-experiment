'use strict';

const instrument = structuredClone(require('./three-arm-measures-r36'));
instrument.version = 'three-arm-measures-functions-r37';

for (const item of instrument.surveys.filter(item=>['review_next','review_connections'].includes(item.id))) {
  item.measurementRole = 'review_process';
  item.purpose = item.id==='review_next' ? '记录学生能否从回顾中形成下一次的求助安排。' : '记录学生能否举例说明设置与具体帮助的对应。';
}

const effort = {
  type:'choice',text:'刚才这一阶段的学习，你在思考上花了多大力气？',
  options:['1 · 极少','2','3','4','5 · 中等','6','7','8','9 · 极多'],
  group:'A B C',measurementRole:'phase_mental_effort',
  source:'Paas (1992), Mental effort rating，9 级单项量表。',
  sourceUrl:'https://doi.org/10.1037/0022-0663.84.4.429',
  purpose:'分别记录两个学习阶段的主观思考投入。'
};
instrument.phaseEffort=['S1','S2'].map((stage,i)=>({...effort,id:'phase_effort_'+(i+1),stage,time:`第 ${i+1} 阶段结束后`}));

const followup = {time:'三天后主要测验完成后',group:'A B C',purpose:'记录参与者之间的交流，辅助解释组别信息的交叉接触。',measurementRole:'followup_context'};
instrument.surveys.push(
  {...followup,id:'followup_peer_discussion',type:'choice',text:'从上次学习到今天，你是否和其他参加本研究的同学讨论过学习内容、题目，或各自看到的页面？',options:['没有','有','不确定']},
  {...followup,id:'followup_peer_discussion_detail',type:'text',optional:true,text:'讨论了哪些内容？（选填）',showIf:{id:'followup_peer_discussion',value:2}}
);

module.exports = instrument;
