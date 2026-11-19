'use strict';
const instrument = structuredClone(require('./three-arm-measures-r31'));
instrument.version = 'three-arm-measures-functions-r32-20261117';
const question = id => instrument.surveys.find(q => q.id === id);
const agreement = question('autonomy1').responseLabels;
Object.assign(question('topic_experience'), {text:'参加这次学习前，你学过微积分吗？'});
Object.assign(question('pa_experience'), {
  text:'以前使用学习工具时，你遇到过自己还没提问、工具就先来提供帮助的情况吗？',
  options:['没遇到过','遇到过一两次','有时遇到','经常遇到','记不清']
});
const expectation = {
  ...question('pa_experience'), id:'pa_prior_expectation', construct:'主动帮助的先前预期',
  text:'第一次打开一个学习工具，还没看它的使用说明。你原本会猜它什么时候来帮你？',
  options:['等我开口才会来','有时会先来问我','会直接显示一段帮助','我没有明确预期'],
  purpose:'描述介绍前对帮助发起方式的预期；逐项报告选项分布，无标准答案。'
};
instrument.surveys.splice(instrument.surveys.indexOf(question('pa_experience'))+1,0,expectation);
const tasks = {
  rule:'给我一条新的计算规则，我有把握独立算出题目所问的结果。',
  nearby:'给我一张没见过的图，我有把握独立说明图中一段线是怎样变化的。',
  evidence:'读到别人根据一组数据作出的判断，我有把握独立说明我是否同意，以及理由。'
};
for(const [key,text] of Object.entries(tasks)){
  for(const prefix of ['baseline_efficacy_','efficacy_'])question(prefix+key).text=text;
}
Object.assign(question('disruption'), {
  text:'今天学习时，知点主动出现的邀请或提示打断了我的思路。',
  notApplicableLabel:'今天没有遇到主动邀请或提示'
});
Object.assign(question('review_next'), {
  text:'看完第一阶段的回顾，我更清楚下一阶段打算怎样学习。', responseLabels:agreement,
  purpose:'当天结束时回想中段回顾对下一阶段学习安排的帮助，三组共同的探索性单项。'
});
Object.assign(question('agent_control'), {
  text:'今天使用知点时，是否继续接受帮助由我决定。', responseLabels:agreement
});
instrument.onboardingChecks.push(
  {id:'operation_signal',text:'小林停在一页上读题。单凭这个停顿，知点能知道什么？',
   options:[{value:'mastered',label:'小林已经会做了'},{value:'stuck',label:'小林一定遇到了困难'},{value:'paused',label:'这段时间页面没有新的操作'}],
   correctValue:'paused',explanation:'停顿是可以记录的操作线索。学生可以在读题，也可能有疑问。',purpose:'mechanism_understanding',scoredAsOutcome:false},
  {id:'operation_ask',text:'知点设为“在题目旁、先问我”。邀请出现在题目旁时，怎样展开讲解？',
   options:[{value:'accept',label:'我选择接受这次帮助'},{value:'placed',label:'题目旁出现邀请就自动展开'},{value:'submit',label:'我提交下一道题后才展开'}],
   correctValue:'accept',explanation:'“在题目旁”决定邀请出现的位置；“先问我”让你决定是否展开。',purpose:'mechanism_understanding',scoredAsOutcome:false}
);
instrument.changeLog[0]='学习前7项：3项经历、1项先前预期、3项配对任务信心。共同指引中的两项基本操作和两项机制理解单独记录。';
instrument.scoringNotes.agentUnderstanding='先前经验、预期按选项描述；共同介绍后保存四项首次作答、最终作答及尝试次数；末尾核对配置权限与回顾形式。三种时点分别报告。';
module.exports = instrument;
