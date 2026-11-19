'use strict';

const instrument = structuredClone(require('./three-arm-measures-r34'));
instrument.version = 'three-arm-measures-functions-r35';

// Keep stable answer keys within a frozen protocol. This version carries
// the revised wording and new items; prior instruments remain registered.
const item = id => instrument.surveys.find(q => q.id === id);
item('ai_experience').scale='单选';
Object.assign(item('pa_experience'),{
  text:'过去 30 天使用 AI 学习时，在你还没主动提问之前，AI 主动给你提示或建议过多少次？',
  options:['0 次','1–2 次','3–5 次','6 次及以上','记不清']
});
item('pa_prior_expectation').text='想象第一次使用一款学习工具。当你还没开口求助，它发现你可能卡住时，你预期它会怎么做？';
Object.assign(item('decision_reason'),{text:'有什么想保留或调整的？（选填）',placeholder:'可以写下刚才一次具体的使用经历。'});
const confidence={
  rule:'不用 AI 帮忙，我有把握比较两套计算规则，判断它们是否描述了完全相同的输入和输出关系。',
  nearby:'不用 AI 帮忙，我有把握从一张新的坐标图读出靠近某个位置时的数值变化。',
  evidence:'不用 AI 帮忙，有人根据几个观测值说整段都在上升，我有把握判断这些记录够不够。'
};
for(const [skill,text] of Object.entries(confidence)){
  item('baseline_efficacy_'+skill).text=text;
  item('efficacy_'+skill).text=text;
}
Object.assign(item('review_connections'),{
  text:'回想今天的学习，我能举出一项设置，说明它与某次知点帮助的关系。',
  notApplicableLabel:'今天没有可回想的帮助经历'
});
item('configuration_understood').text='我清楚今天使用的六项设置会怎样影响知点的帮助。';
item('configuration_understood').section='了解和安排帮助';
item('configuration_burden').section='了解和安排帮助';

// Replace the single global fit rating with six concrete judgments. All
// groups experience these dimensions, whether the configurations are fixed
// or self-selected. Lack of the relevant experience is recorded separately.
const dimensions=[
  ['D1','trigger','知点主动出现时，我当时确实有需要帮助的地方。','今天没有遇到知点主动出现','对困难判断与实际需要的匹配感'],
  ['D2','timing','知点主动出现的时机，适合我当时的学习进度。','今天没有遇到知点主动出现','对介入时机的感受'],
  ['D3','support','知点讲解的详细程度符合我当时的需要。','今天没有看过知点的讲解','对支架详细程度的感受'],
  ['D4','placement','我能一边查看知点的帮助，一边对照正在做的任务。','今天没有看过知点的帮助','帮助与学习任务同时查看的便利程度'],
  ['D5','appearance','知点先询问我或直接显示提示的方式，符合我当时的需要。','今天没有遇到知点主动出现','对实际出现方式的匹配感'],
  ['D6','continuation','知点结束这轮帮助的时机，适合我接着自己做题。','今天没有经历一轮帮助的结束','对本轮帮助结束与独立尝试衔接的感受']
];
const alignment=item('configuration_alignment');
const position=instrument.surveys.indexOf(alignment);
instrument.surveys.splice(position,1,...dimensions.map(([dimension,id,text,notApplicableLabel,purpose])=>({
  ...structuredClone(alignment),id:'agent_fit_'+id,text,dimension,
  construct:'主动帮助体验 · '+dimension,section:'知点的帮助方式',
  allowNotApplicable:true,notApplicableLabel,purpose,measurementRole:'exploratory_dimension_experience'
})));
Object.assign(item('mc_linked_review'),{
  text:'到了回顾环节，你看到的是怎样的页面？',
  options:['页面把我每轮帮助经历中的设置、知点回应和作答结果连在一起','页面请我自己回想刚才的学习经历','没有看到或记不清']
});
const followupPurposes={
  followup_practice:'记录两次到访之间的额外学习',
  followup_duration:'额外学习的累计时长',
  followup_resources:'额外学习来源',
  followup_math_help:'独立数学测量中的外部帮助；没有使用和不愿回答各与其他项互斥',
  followup_regulation_help:'调节任务中的外部帮助；没有使用和不愿回答各与其他项互斥',
  followup_interruption:'记录影响任务完成的异常情况',
  followup_issue_detail:'补充异常发生的环节和原因'
};
for(const [id,purpose] of Object.entries(followupPurposes)) item(id).purpose=purpose;
// The original project questionnaires are part of our design. Cite only
// independent instruments or methodological references in the current packet.
const bpnsfs='https://selfdeterminationtheory.org/wp-content/uploads/2022/08/BPNSFS_Complete_2022.pdf';
const bandura='https://bpb-us-e1.wpmucdn.com/websites.uta.edu/dist/1/4994/files/2021/07/Guide-for-Constructing-Self-Efficacy-Scales-Bandura2006.pdf';
for(const q of instrument.surveys){
  if(/^(autonomy|competence)\d+$/.test(q.id)){
    q.source='BPNSFS 中文版第 '+q.id.match(/\d+$/)[0]+' 题（学习情境改写）';
    q.sourceUrl=bpnsfs;
  }else if(/efficacy_(rule|nearby|evidence)$/.test(q.id)){
    q.source='Bandura（2006）任务特定自我效能题的编写原则';
    q.sourceUrl=bandura;
  }else{
    delete q.source;delete q.sourceUrl;
  }
}
module.exports=instrument;
