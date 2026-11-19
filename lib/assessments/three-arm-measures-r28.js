'use strict';
const instrument=structuredClone(require('./three-arm-measures-r26'));
instrument.version='three-arm-measures-functions-r28-20261117';
instrument.status='teacher_review_and_pilot';
instrument.origin='参照教师提供的预实验问卷、BPNSFS情境化原则与三组研究问题整理。';
const removed=new Set(['baseline_interest','baseline_value','pa_preference','pa_interrupt_concern','pa_control_desire','pa_verify_habit','hs_monitor_trait','pa_ideal','interest','value','agent_rationale','helpseek_judgment','agent_verify','agent_trust','agent_overreliance','outside_practice']);
instrument.surveys=instrument.surveys.filter(q=>!removed.has(q.id));
const texts={
  autonomy1:'刚才学习时，我觉得自己能够自主决定怎样学习。',
  autonomy7:'我在这次学习中作出的决定符合自己的意愿。',
  autonomy13:'我在这次学习中作出的选择能够体现自己的想法。',
  autonomy19:'刚才学习时，我在做自己感兴趣的事情。',
  competence5:'我相信自己能够做好这次学习中的任务。',
  competence11:'我觉得自己有能力应对刚才的学习任务。',
  competence17:'我觉得自己能够达成这次学习的目标。',
  competence23:'即使任务比较困难，我也觉得自己能够完成。',
  configuration_understood:'我理解当前六项设置会怎样影响知点的帮助。',
  configuration_alignment:'今天知点的实际表现符合我对当前设置的理解。',
  configuration_burden:'今天选择和调整知点的设置让我感到费力。',
  agent_control:'今天学习时，我能决定是否接受知点的帮助，以及何时结束帮助。',
  disruption:'今天学习时，知点主动出现的信息打断了我的思路。',
  usability:'今天学习时，我能顺利找到并使用需要的功能。'
};
const efficacy={
 rule:'不使用AI帮助，我有把握按给定的计算规则比较两个输入的输出，并说明理由。',
 nearby:'不使用AI帮助，我有把握区分“某一时刻的读数”和“接近该时刻时读数的变化趋势”。',
 evidence:'不使用AI帮助，我有把握判断现有的几个观测值能否支持一条关于整段变化的结论。'
};
for(const q of instrument.surveys){
  if(texts[q.id])q.text=texts[q.id];
  if(/^(baseline_)?efficacy_/.test(q.id)){
    q.text=efficacy[q.id.replace(/^(baseline_)?efficacy_/,'')];q.scale='1 完全没有把握；2 把握较小；3 有一些把握；4 把握较大；5 很有把握';
    q.responseLabels=['完全没有把握','把握较小','有一些把握','把握较大','很有把握'];
    q.instructions='请按你现在独立完成这类任务的信心作答。';
  }
  if(/^(autonomy|competence)/.test(q.id)){
    q.section='回想刚才的学习';q.instructions='请只回想刚才这次学习。';
    q.source='BPNSFS自主与能力需要满足各4项，参照教师提供的学习情境表述进行适配';
    q.status='情境适配，需认知访谈与预试检查';
  }
  if(['configuration_understood','configuration_alignment'].includes(q.id)){
    q.group='A B C';q.appliesTo=['A','B','C'];q.section='知点与帮助';q.measurementRole='exploratory_agent_understanding';
    q.purpose=q.id==='configuration_understood'?'自陈设置理解程度':'实际行为与预期的一致感';
  }
  if(q.id==='configuration_alignment'){q.allowNotApplicable=true;q.notApplicableLabel='今天的经历不足以判断';}
  if(q.id==='agent_control'){q.allowNotApplicable=true;q.notApplicableLabel='今天没有遇到需要接受或结束帮助的情况';}
  if(q.id==='demo_gender')q.options=['女','男','其他','不愿说明'];
  if(q.id==='demo_grade')q.options=['大一','大二','大三','大四及以上'];
  if(q.id==='topic_experience')q.text='在大学课程或其他学习中，你此前接触过极限、连续等微积分内容吗？';
}
const add=(id,text,time,extra={})=>({id,text,time,stageLabel:time,group:'A B C',appliesTo:['A','B','C'],researchUse:'formal_and_preview',source:'研究团队自编',status:'待教师审阅与认知访谈',...extra});
instrument.reviewExperience=[
 add('review_understanding','这次回顾帮助我看清了刚才的学习情况。','中段回顾和最终回顾各一次',{scale:'1 完全不符合；2 比较不符合；3 一般；4 比较符合；5 完全符合',purpose:'回顾可理解性，按回顾时点分别报告'}),
 add('review_next','这次回顾帮助我想清楚接下来怎样学习。','中段回顾和最终回顾各一次',{scale:'1 完全不符合；2 比较不符合；3 一般；4 比较符合；5 完全符合',purpose:'回顾对后续决定的主观帮助，按时点分别报告'})
];
instrument.surveys.push(
 add('followup_practice','从上次学习结束到今天测验开始前，你是否另外学习或练习过相关数学内容？','三天后主要测验完成后',{type:'choice',options:['没有','有','记不清'],section:'这三天的学习',purpose:'随访额外学习描述'}),
 add('followup_resources','你主要通过什么方式复习或学习？（选填）','三天后主要测验完成后',{type:'text',optional:true,showIf:{id:'followup_practice',value:2},section:'这三天的学习',placeholder:'例如个人笔记、教材、其他AI或请教他人。',purpose:'补充额外学习资源'}),
 add('followup_duration','这些额外学习累计大约用了多久？','三天后主要测验完成后',{type:'choice',showIf:{id:'followup_practice',value:2},options:['不到10分钟','10至不足30分钟','30至不足60分钟','60分钟及以上','记不清'],section:'这三天的学习',purpose:'额外学习时长分档'}),
 add('followup_math_help','今天做保持测验和近迁移测验时，你是否使用了题目以外的帮助？','三天后主要测验完成后',{type:'choice',options:['没有使用','使用了笔记、教材、搜索、AI、他人或计算工具等帮助','不愿说明'],section:'今天的作答情况',purpose:'独立数学测验的实施情况'}),
 add('followup_help_detail','使用了什么帮助？在哪一部分使用？（选填）','三天后主要测验完成后',{type:'text',optional:true,showIf:{id:'followup_math_help',value:2},section:'今天的作答情况',purpose:'补充帮助来源与环节'}),
 add('followup_interruption','今天是否有技术问题、疲劳或环境打扰影响你完成任务？','三天后主要测验完成后',{type:'choice',options:['没有','有，但仍能正常完成','有，而且影响了作答或提交'],section:'今天的作答情况',purpose:'技术与环境异常描述'}),
 add('followup_comment','还有哪个操作、题目或帮助方式需要改进？（选填）','三天后主要测验完成后',{type:'text',optional:true,section:'最后补充',purpose:'产品与实施质量的开放反馈'})
);
instrument.commonFeatureIntroduction=[
 {id:'D1',label:'什么时候考虑帮忙',meaning:'看到一条明确的困难线索就考虑帮助，或等多种线索相互印证。',example:'例如刚提交的答案不对；单纯阅读久一点不会触发帮助。'},
 {id:'D2',label:'什么时候来提醒',meaning:'等你做完当前这一步再提醒，也可以让两次提醒隔得更久。',example:'输入答案或拖动滑块时，知点会等待。'},
 {id:'D3',label:'先怎样讲',meaning:'先给一个线索、分成几个小步骤，或先看相关例子。',example:'三种方式都围绕你当前遇到的问题。'},
 {id:'D4',label:'在哪里显示',meaning:'把帮助放在当前任务旁，或放在知点侧栏。',example:'可以一边看题，一边看帮助。'},
 {id:'D5',label:'先问你还是直接显示',meaning:'先邀请你选择是否查看，或直接显示知识提示。',example:'每次帮助都可以拒绝或结束。'},
 {id:'D6',label:'这一轮要不要补充',meaning:'本轮到这里结束，或在你仍有困难并主动要求时再补充一次。',example:'以后有新问题，仍可随时打开知点主动提问。'}
];
instrument.configurationCases=[];instrument.pilotOnlySurveys=[];instrument.teacherOnlyUnderstanding=[];
instrument.scoringNotes.primary='72小时两道行为调节任务总分0–12，B−C为主要比较；两道配置情境单独计0–12。';
instrument.scoringNotes.agentItems='自主需要满足与能力需要满足各4题均分，分别报告；任务信心3题前后同措辞，设置理解、实际符合预期、接受与结束控制感逐项报告。';
instrument.scoringNotes.cases='当前使用两道行为任务与两道配置情境；当天无开放配置情境训练。';
instrument.changeLog=['前问卷10项：背景与AI经验7项、任务信心3项。','后问卷A19项、B/C20项，三项信心与前问卷完全同措辞；删去重复泛化自评。','回顾体验每次2项；延迟随访3项共同必答，有额外学习时增加1项时长题，另有3项选填补充。'];
module.exports=instrument;
