'use strict';
const instrument=structuredClone(require('./three-arm-measures-r28'));
instrument.version='three-arm-measures-functions-r29-20261117';
instrument.origin='依据飞书预实验体验问卷逐项保留核心内容；研究新增项按用途独立记录。';
const feishu='https://ocn26rp328ze.feishu.cn/wiki/OYoEwcx4QiXDZzkrV7ycAxxdnHf';
const bpnsfs='https://selfdeterminationtheory.org/wp-content/uploads/2022/08/BPNSFS_Complete_2022.pdf';
const scale='1 完全不符合；2 比较不符合；3 一般；4 比较符合；5 完全符合';
const labels=['完全不符合','比较不符合','一般','比较符合','完全符合'];
const add=(id,text,time,extra={})=>{
 const item={id,text,time,stageLabel:time,group:'A B C',appliesTo:['A','B','C'],researchUse:'formal_and_preview',type:'rating',scale,responseLabels:labels,source:'教师提供的飞书预实验问卷',sourceUrl:feishu,status:'自编单项，待认知访谈；逐项报告',...extra};
 if(item.type!=='rating'){delete item.scale;delete item.responseLabels;}
 return item;
};
const q=id=>instrument.surveys.find(x=>x.id===id);
q('autonomy7').text='我在学习中作出的决定符合自己的意愿。';
q('autonomy13').text='我选择的学习方式能够体现自己的想法。';
q('autonomy19').text='在这次学习中，我觉得自己的行动出于自愿。';
q('autonomy19').adaptationNote='飞书Q4按自主意愿改写，与Q9的内容兴趣分开；保留自主满足四题结构，需认知访谈确认题意。';
for(const x of instrument.surveys){
 if(/^(autonomy|competence)/.test(x.id)){x.sourceUrl=bpnsfs;x.source='BPNSFS中文版题意的学习情境适配，参照飞书Q1至Q8；仅取两个正向满足分量表';x.scoringBasis='自主1、7、13、19；能力5、11、17、23，分别均分；不是完整中文版的总分。';x.responseLabels=labels;x.scale=scale;}
 if(/^(baseline_)?efficacy_/.test(x.id)){x.source='参照Bandura任务特定自我效能测量原则自编；5级信心题，不是原版量表';x.sourceUrl='https://bpb-us-e1.wpmucdn.com/websites.uta.edu/dist/1/4994/files/2021/07/Guide-for-Constructing-Self-Efficacy-Scales-Bandura2006.pdf';x.status='探索性任务信心；需检查前后参照标准变化';x.section='如果现在独立完成这些任务';}
 if(x.id.startsWith('configuration_')){x.group='B C';x.appliesTo=['B','C'];x.section='选择设置的体验';x.source='教师提供的飞书Q14至Q16';x.sourceUrl=feishu;x.scale=scale;x.responseLabels=labels;}
}
Object.assign(q('workload'),{text:'本次学习让我感到费力。',scale,responseLabels:labels,source:'教师提供的飞书Q11，自编单项',sourceUrl:feishu,construct:'主观费力',purpose:'实施负担，单项描述；不称为NASA-TLX或完整认知负荷量表'});
Object.assign(q('disruption'),{text:'学习过程中出现的信息打断了我的思路。',scale,responseLabels:labels,source:'教师提供的飞书Q12，自编单项',sourceUrl:feishu});
Object.assign(q('usability'),{text:'我能顺利找到并使用需要的功能。',scale,responseLabels:labels,source:'教师提供的飞书Q13，自编单项',sourceUrl:feishu,purpose:'功能可用性单项；不称为SUS总分'});
Object.assign(q('agent_control'),{text:'今天学习时，我能按自己的意愿继续或停止当前这轮帮助。',section:'对帮助过程的控制',source:'研究团队自编，围绕主动帮助的可撤回控制',purpose:'RQ2过程控制感，逐项报告，不合成自主性总分'});
instrument.surveys=instrument.surveys.filter(x=>x.time!=='三天后主要测验完成后');
instrument.surveys.push(add('interest','本次学习内容让我感兴趣。','即时后测后',{section:'学习内容与使用体验',purpose:'飞书Q9，内容兴趣单项，与自主需要满足分别报告'}),add('value','我觉得本次学习内容有用。','即时后测后',{section:'学习内容与使用体验',purpose:'飞书Q10，内容价值单项'}));
const postOrder=['autonomy1','autonomy7','autonomy13','autonomy19','competence5','competence11','competence17','competence23','interest','value','workload','disruption','usability','configuration_understood','configuration_burden','configuration_alignment','efficacy_rule','efficacy_nearby','efficacy_evidence','agent_control','mc_configuration_permission','mc_linked_review'];
for(const id of ['workload','disruption','usability'])q(id).section='学习内容与使用体验';
const nonpost=instrument.surveys.filter(x=>x.time!=='即时后测后'),post=postOrder.map(q);instrument.surveys=[...nonpost,...post];
instrument.reviewExperience[0].text='这次回顾帮助我看清了自己的学习情况。';
instrument.reviewExperience[1].text='这次回顾帮助我决定接下来怎样学习。';
for(const x of instrument.reviewExperience){x.source='教师提供的飞书R1、R2';x.sourceUrl=feishu;}
instrument.reviewExperience.push(add('review_connections','我能看清当时的设置与实际出现的帮助是怎样对应的。','中段回顾和最终回顾各一次',{source:'研究团队自编，参照学习分析反馈的可解释性研究',sourceUrl:'https://onlinelibrary.wiley.com/doi/10.1111/jcal.70073',allowNotApplicable:true,notApplicableLabel:'这次没有足够的帮助经历可判断',purpose:'RQ1关联可理解性自陈，单项过程指标；与R1总体理解和R2后续安排分别报告'}));
const later='三天后主要测验完成后';
instrument.surveys.push(
 add('followup_practice','从上次学习结束到今天测验开始前，你是否复习或再次学习过相关数学内容？',later,{type:'choice',options:['没有','有','记不清'],section:'这三天的学习',purpose:'飞书D2，额外学习暴露'}),
 add('followup_resources','你通过哪些方式复习或学习？（可多选）',later,{type:'multi_choice',options:['重新使用本平台','个人笔记或截图','其他教材或课程','搜索','其他AI工具','请教他人','其他'],showIf:{id:'followup_practice',value:2},section:'这三天的学习',purpose:'飞书D2a，额外学习来源'}),
 add('followup_duration','这些额外学习累计大约用了多久？',later,{type:'choice',options:['不到10分钟','10至不足30分钟','30至不足60分钟','60分钟及以上','记不清'],showIf:{id:'followup_practice',value:2},section:'这三天的学习',purpose:'飞书D2b，额外学习时长'}),
 add('followup_math_help','今天做数学保持题和近迁移题时，你使用过哪些帮助？（可多选）',later,{type:'multi_choice',options:['平台课件、提示或解析','个人笔记或截图','其他教材','搜索','其他AI','他人帮助','计算器或计算软件','其他','没有使用','不愿回答'],exclusiveOptions:[9,10],section:'今天的作答情况',purpose:'飞书D3，独立数学测量实施核对；没有使用和不愿回答各与其他项互斥'}),
 add('followup_interruption','今天是否有技术问题、疲劳或环境打扰影响你完成任务？',later,{type:'choice',options:['没有','有，但仍能正常完成','有，而且影响了作答或提交'],section:'今天的作答情况',purpose:'飞书D4，异常记录'}),
 add('followup_issue_detail','如有影响，可补充原因和发生环节。（选填）',later,{type:'text',optional:true,section:'今天的作答情况',purpose:'飞书D4可选补充'}),
 ...[['memory','现在，我仍记得上次学习中一些知识点的含义。','自陈记忆'],['confidence','遇到与上次练习相似的题目时，我有信心独立尝试。','尝试信心'],['useful','现在回看，上次的平台学习对我有帮助。','回溯有用性'],['reuse','如果以后学习类似内容，我愿意继续使用这个平台。','继续使用意愿']].map(([id,text,purpose],i)=>add('followup_'+id,text,later,{section:'现在的学习感受',responseLabels:['非常不同意','比较不同意','一般','比较同意','非常同意'],scale:'1 非常不同意；2 比较不同意；3 一般；4 比较同意；5 非常同意',allowNotApplicable:true,notApplicableLabel:'无法判断',purpose:`飞书D${i+5}，${purpose}单项；不当作保持成绩，不与即时不同题干计算变化`})),
 add('followup_review_use','回想上次的两次学习回顾，你记得有哪一点在后面的学习中用到了吗？',later,{type:'choice',options:['记得并用到过','记得但没用到','不记得具体内容'],section:'回顾与设置',purpose:'飞书D9，回顾应用自陈'}),
 add('followup_setting_plan','如果继续使用这个平台，你会怎样处理自己最后保存的助手设置？',later,{type:'choice',group:'B C',appliesTo:['B','C'],options:['倾向保留','倾向修改','想继续体验后再决定','记不清最后的设置'],section:'回顾与设置',purpose:'飞书D10，配置意向；不当作实际调整行为'}),
 add('followup_comment','可以举一个后来用到回顾内容的例子，或写下最深的印象、最希望改进的地方。（选填）',later,{type:'text',optional:true,section:'最后补充',purpose:'合并飞书D9、D10可选理由与D11、D12开放反馈，减少重复书写'})
);
instrument.scoringNotes.agentItems='自主与能力满足各4项分别均分；任务信心3项只作探索性配对。飞书Q9至Q16、过程控制和回顾关联理解均为单项，不拼成自主性或六维配置能力总分。';
instrument.scoringNotes.missing='未答为缺失；不适用或无法判断保留na；A的配置3项和未经历的跳题为按设计不适用，不填0分。多选保存选项数组，互斥选项不能混选。';
instrument.changeLog=['保留飞书当天13项核心题，B/C增加3项配置题；共同补充3项前后同措辞信心、1项过程控制、2项事实识别：A19项，B/C22项。','每次回顾保留飞书R1、R2，并加入1项关联可理解性，允许经历不足。','延迟保留飞书D2至D10核心内容；编号自动关联，开放补充合并；无新增能力总量表。'];
q('agent_control').source='研究自编单项；交互设计依据：Amershi等的人机交互指南，便捷拒绝与全局控制。非已验证量表。';
q('agent_control').sourceUrl='https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/';
module.exports=instrument;
