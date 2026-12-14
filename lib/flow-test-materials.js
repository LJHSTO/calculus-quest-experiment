'use strict';

const crypto = require('node:crypto');
const registry = require('./assessments/functions-limits-registry');
const measureRegistry = require('./assessments/three-arm-measures-registry');
const checks = require('./assessments/functions-limits-checks-r52');
const regulation = require('./assessments/regulation-transfer-r65');
const delayed = require('./assessments/functions-limits-delayed-r65');
const preferences = require('../app/shared/learner-preferences');
const studyStages = require('../app/shared/study-stages');
const coreTasks = require('../app/shared/core-learning-task');
const advancedTasks = require('../app/shared/core-advanced-challenge');
const regulationCards = new Map(regulation.ratingCards().map(card => [card.id, card]));

// Shared teacher catalogue of the current materials, separate from learner attempts.
function build({ route, protocol, generatedAt = new Date().toISOString() }) {
  const current = registry.exportInstruments()[registry.version];
  const measures = measureRegistry.current();
  const section = (id, title, time, items, note = '') => ({ id, title, time, note, items });
  const sections = [
    section('common-introduction', '三组共同功能介绍', '数学前测后，学习前', (measures.commonFeatureIntroduction || []).map(q => ({ ...q, title: q.label, text:q.meaning, example:preferences.previewFor(q.id,preferences.dimensions.find(d=>d.id===q.id)?.default)||q.example, preferenceOptions:preferences.optionsFor(q.id,true).map(([,label,detail])=>({label,detail})) })), '三组看相同的功能示例。A 组确认固定设置，B/C 组选择自己的设置。'),
    section('onboarding-checks', '求助、结束与主动提醒的理解核对', '共同功能介绍后', (measures.onboardingChecks || []).map(q => ({ ...q, answer: q.correctValue, analysis: q.explanation })), '核对学生如何请求、查看和结束帮助，记录首次选择与重试。'),
    section('onboarding-sandbox', '知点三步操作微演练', '功能介绍后，开始学习前', preferences.onboardingSandbox.map(([title,instruction,example],index)=>({id:'sandbox-'+(index+1),title,text:instruction,example}))),
    section('core-activities','六节课的互动课件与拓展','每节课讲解后、形成测前',Object.entries(coreTasks.definitions).map(([point,task])=>{
      const scene=coreTasks.originalScenes?.[point];
      const extension=advancedTasks.tasks[point];
      const lesson=(route.chapters||[]).flatMap(chapter=>chapter.modules||[]).flatMap(module=>module.knowledgePoints||[]).find(item=>item.id===point);
      const resource=lesson?.resourceCandidates?.find(item=>item.type===scene?.sceneType);
      if(!scene)return {id:task.id,title:task.title,knowledgePointIds:[point],question:task.premise+'\n'+task.experiment+'\n选做挑战：'+task.curiosity};
      return {id:point+'-'+coreTasks.originalVersion,title:scene.title,knowledgePointIds:[point],sceneType:scene.sceneType,
        question:[scene.instruction,'完成条件：'+scene.completion,'选做挑战：'+advancedTasks.tasks[point]?.prompt].filter(Boolean).join('\n'),
        analysis:extension?.answer,extensionVersion:advancedTasks.version,
        ...(extension?.table&&{table:extension.table}),
        ...(extension?.figure&&{figure:extension.figure}),
        ...(extension?.original&&{figure:{practice:'coordinates',...extension.original}}),
        source:'OpenMAIC 互动课件',sourceUrl:resource?`resources/${resource.root}/${resource.file}`:undefined};
    }),'每节课完成具有不同条件的实际任务尝试后进入共同检测。知点根据尝试、对照观察和完成情况提供困难支持、反思或选做挑战。'),
    section('form-x', '数学测量 X 卷', '前测 / 后测，按 XY 或 YX 顺序分配', current.forms.X),
    section('form-y', '数学测量 Y 卷', '前测 / 后测，按 XY 或 YX 顺序分配', current.forms.Y),
    section('formative', '六个知识点的共同形成性检测', '每个知识点学习后', current.formative.flatMap(p => p.items.map(q => ({ ...q, knowledgePointId: p.knowledgePointId })))),
    section('retention', '延迟概念检测', '后测提交满 24 小时开放，建议第 60–84 小时参加', delayed.retention),
    section('transfer', '数学近迁移测量', '延迟概念检测后', delayed.transfer),
    section('support-checks', '帮助后独立检查：共同题池', '学习中按需出现', checks.common,
      '每个知识点有 8 道可用的检查题。'),
    section('stage-checks','核心互动后的同类练习','核心互动求助后',require('./assessments/functions-limits-stage-checks').items,
      '按本次学习的步骤和上次检查结果选题。答错后先练同一步，答对后换一组条件。每一步有四道题，包含旧课件的合并步骤。'),
    section('targeted-checks', '帮助后独立检查：对应错题的题池', '形成性检测帮助后', checks.specific,
      '每道形成性题有 4 道对应的检查题，用来核对刚得到的帮助。'),
    section('phase-effort-survey','阶段心理努力','两阶段各自在最后一道检测后',(measures.phaseEffort||[])),
    section('registration-survey', '报名问卷（问卷星）', '报名前筛查及知情同意', measures.registration, '在问卷星填写，平台按发放的 CQ 编号核验。'),
    section('orientation-survey', '知点规则理解', '操作指引后、查看组别配置前', measures.surveys.filter(q => q.time === '操作指引后'), '独立作答一次，选择任何选项均可继续。'),
    section('baseline-survey', '学习前问卷', '当日，前测前', measures.surveys.filter(q => q.time === '前测前')),
    section('final-survey', '学习结束问卷', '当日，后测与最终回顾后', measures.surveys.filter(q => q.time === '即时后测后'),
      '按适用组别呈现；根据刚刚完成的学习经历作答。'),
    section('midpoint-survey', '中段回顾后的配置决定', '完成阶段一后', measures.surveys.filter(q => q.time === '中段回顾后的决定')),
    section('followup-survey', '随访问卷', '延迟概念检测、近迁移和调节任务全部完成后', measures.surveys
      .filter(q => q.time === '三天后主要测验完成后')
      .map(q => ({ ...q, stageLabel: '随访任务完成后', section: q.section === '这三天的学习' ? '两次到访之间的学习' : q.section }))),
    section('review-experience', '回顾体验', '中段回顾后与最终回顾后，各填写一次', measures.reviewExperience || []),
    section('experience-probe', '一次帮助的体验反馈', '首次符合条件的帮助或询问结束后', measures.surveys.filter(q => ['usefulness', 'timing', 'event_disruption'].includes(q.id)).map(q=>({...q,source:'研究团队自编的单项体验反馈',optional:true,scale:({usefulness:'1 完全没用；5 很有用',timing:'1 很不合适；5 很合适',event_disruption:'1 完全没有；5 非常明显'})[q.id]})), '只在触发时填写一次；不是每个阶段都填。区分邀请与正文，不将邀请评分解释为帮助内容效果。'),
    section('regulation', '知点提示核验、六维设置与量规', '完成延迟概念检测与近迁移后。两道行为任务各约 6 分钟，两个配置情境各约 3 分钟。', regulation.taskOrder.map(id => {
      const task = regulation.publicTask(id);
      return { ...task, text: task.context, phases: task.kind === 'behavior'
        ? ['attempt', 'support', 'check', 'reflect'].map(phase => {
            const facts = phase === 'support' ? regulation.facts(id) : {};
            const snapshot = regulation.publicTask(id, phase, { inspections: Object.keys(facts) });
            return { ...snapshot, phase, ...(phase === 'support' && { observations: snapshot.actions.map(({ value, label }) => ({ label, text: facts[value] })) }) };
          })
        : [], rubric: regulationCards.get(id), instrumentVersion: regulation.version };
    }), '两道行为任务各 6 分，核查计划、实际查看和策略更新各占 2 分。首条记录从计划中选择，作出初判后可增查或改查第二项。初判、终判与证据是否相符单独导出。两个配置情境各 6 分，分别报告客观总分与人工量规总分。数学作答单独计分。')
  ].filter(s => s.items.length);
  const order=['registration-survey','baseline-survey','form-x','form-y','common-introduction','onboarding-sandbox','onboarding-checks','orientation-survey','core-activities','formative','support-checks','stage-checks','targeted-checks','phase-effort-survey','experience-probe','review-experience','midpoint-survey','final-survey','retention','transfer','regulation','followup-survey'];
  sections.sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id));
  for (const t of sections.find(s=>s.id==='regulation').items) {
    for (const p of t.phases || []) if (['attempt','check'].includes(p.phase)) {
      p.answer=p.question.options.find(o=>regulation.gradeMath(t.id,p.phase==='attempt'?'initial':'check',o.value).correct)?.value;
    }
  }
  const purposes = {
    'common-introduction':'让三组接触相同的功能事实，并理解本组设置权限。', 'onboarding-checks':'观察能否请求与结束帮助、识别邀请展开条件和决定辅助行为授权。',
    'core-activities':'记录实际拖动、构造、观察和任务提交，识别困难支持、反思与挑战机会。',
    'legacy-understanding':'存档旧功能题，供教师核对版本变化。',
    'form-x':'核对独立数学理解；X/Y卷按每位参与者的卷序用于前测和后测。', 'form-y':'核对独立数学理解；两套卷的使用顺序在组内平衡。',
    formative:'检验当前知识点；形成性反馈用于后续学习。', retention:'测量随访时对已学内容的保持。', transfer:'测量在变化情境中使用已学知识的表现。',
    'support-checks':'观察学生看过帮助后能否独立完成一道检查题。', 'stage-checks':'核对本次互动中需要练习的步骤。','targeted-checks':'核对学生能否自己完成刚才出错的那一步。',
    'baseline-survey':'记录学习前背景、经验和任务感受。', 'final-survey':'记录本次学习后的需要满足、任务感受及助手体验；不同构念分别解释。',
    'midpoint-survey':'记录根据阶段学习证据作出的保持或调整决定。', 'followup-survey':'了解两次到访之间的额外练习，帮助解释随访结果。',
    'review-experience':'了解回顾是否清楚，以及是否帮助形成下一步学习安排。',
    'experience-probe':'记录这一次帮助经历的有用性、时机与打断感。', regulation:'测量新情境中的行为调节与情境判断，分别评分。',
    'legacy-judgment':'用于理解和复核旧版本记录，不纳入当前主流程。', 'pilot-survey':'仅用于预试和材料质量审核，不进入本轮正式问卷。'
  };
  for (const s of sections) {
    s.researchUse = s.id.startsWith('candidate-') ? 'candidate' : s.id.startsWith('legacy-') ? 'historical' : s.id.startsWith('pilot-') ? 'pilot_only' : 'current';
    s.purpose = purposes[s.id] || s.note;
    s.items = s.items.map(q => ({ ...q, ...(['mc_configuration_permission','mc_linked_review'].includes(q.id) ? { source: '研究团队自编的流程识别题' } : {}), ...(typeof q.rubric === 'string' && measures[q.rubric] ? { rubric: measures[q.rubric] } : {}), reviewGroup: q.appliesTo?.join(' ') || q.group || 'A B C', reviewTime: q.stageLabel || q.time || s.time, reviewPurpose: q.purpose && !['operation_understanding','mechanism_understanding'].includes(q.purpose) ? q.purpose : q.construct || s.purpose }));
  }
  for (const section of sections) for (const item of section.items) {
    if (!item.source) continue;
    if (/飞书|自编|^本方案/.test(item.source)) {delete item.source;delete item.sourceUrl;}
  }
  const courseware = (route.chapters || []).flatMap(chapter => (chapter.modules || []).flatMap(module =>
    (module.knowledgePoints || []).map(point => ({ chapterId: chapter.id, chapter: chapter.title, id: point.id, title: point.name,
      studyMaterial: chapter.id === 'V14-C1', slide: Boolean(point.slide?.canvas), resources: point.resourceCandidates || [] }))));
  const pointIndex=new Map(courseware.map(p=>[p.id,p]));
  const taskTopics={sensor:['GH-02-K01','GH-02-K02','GH-01-K02'],rule_evidence:['GH-01-K01','GH-01-K03'],pause_case:['GH-01-K02'],impasse_case:['GH-02-K02','GH-02-K03']};
  const purposesByItem={
    autonomy1:'能否自己决定怎样学。',autonomy7:'所作的决定是否出于本意。',autonomy13:'学习方式能否体现个人想法。',autonomy19:'学习中是否在做自己真正感兴趣的事情。',
    competence5:'对本次任务的胜任感。',competence11:'应对学习要求时的能力感。',competence17:'达成自己学习目标的能力感。',competence23:'面对较难任务时的能力感。',
    topic_experience:'记录入组时的数学基础，供描述样本和检查组间分布。',ai_experience:'描述日常使用学习类AI的频率。',pa_experience:'区分第一次遇到主动帮助与已有相似使用经验。',
    followup_practice:'识别两次到访之间是否另行练习。',followup_duration:'估计额外练习时长。',followup_resources:'描述额外学习来源。',
    followup_math_help:'记录独立测验期间使用过的外部帮助。',followup_interruption:'标记影响随访作答的情况。',followup_issue_detail:'补记影响了哪个环节，供核对缺失或异常。'
  };
  for(const s of sections)for(const q of s.items){
    let ids=taskTopics[q.id]||q.knowledgePointIds||(q.knowledgePointId?[q.knowledgePointId]:[]);
    if(['form-x','form-y'].includes(s.id)&&s.items.indexOf(q)===6)ids=['GH-01-K01','GH-01-K02'];
    const points=ids.map(id=>pointIndex.get(id)).filter(Boolean);
    if(points.length){q.reviewChapter=[...new Set(points.map(p=>p.chapter))].join('、');q.reviewKnowledge=points.map(p=>p.title).join('、');}
    if(!q.code&&purposesByItem[q.id])q.reviewPurpose=purposesByItem[q.id];
    if(['retention','transfer'].includes(s.id)){
      q.options=q.options.filter(o=>!['skip','__skip__'].includes(o.value));
    }
  }
  const timeline = [
    {id:'prepare',title:'当天准备',when:'问卷星 → 注册/登录 → CQ编号核对 → 学习前问卷 → 数学前测 → 三步操作指引与设置',purpose:'确认参与安排，了解起点，让三组知道共同功能。',sections:['registration-survey','baseline-survey','form-x','form-y','common-introduction','onboarding-sandbox','onboarding-checks','orientation-survey'],procedures:[require('./study-consent').compensation,'在问卷星完成同意后，主试核验并发一次性注册邀请码与CQ编号。学员以自己的账号登录、核对编号，完成前问卷。','前测独立作答。随后了解知点、完成操作演练，独立回答 B18 后再查看设置。A组确认统一设置，B/C组可保留或选择设置。X/Y两套卷按轮次分配，此时只做其中一套。']},
    {id:'stage1',title:'阶段一',when:'前三个知识点',purpose:'学习函数规则、坐标与变化，逐点完成共同检测。',pointIds:studyStages.stages[0].points,sections:['formative','phase-effort-survey','support-checks','stage-checks','targeted-checks'],procedures:['每个知识点先学习，再独立完成对应检测。帮助后的检查单独保存。第 1 课检测后，B、C 组须选择保留、调整或还没体验到提醒并保留。保存后进入第 2 课。A 组使用固定设置。']},
    {id:'midpoint',title:'中段回顾',when:'阶段一完成后',purpose:'根据实际经历回顾，并记录下一阶段的配置决定。',sections:['midpoint-survey'],procedures:['A、C 组分别查看小测记录、帮助使用次数和设置。B、C 组均可对照第 1 课前后的选择。B 组逐轮对照当时的设置、知点的帮助、自己的回应及独立检查结果。','三组各选一条符合实际经历的描述。B、C 组选择保留或调整设置，并点选一个理由或自己写一句。']},
    {id:'stage2',title:'阶段二',when:'后三个知识点',purpose:'学习趋近、左右极限与连续，完成对应检测。',pointIds:studyStages.stages[1].points,sections:['formative','phase-effort-survey','support-checks','stage-checks','targeted-checks'],procedures:['继续使用本组当前设置，逐节完成学习和检测。']},
    {id:'close',title:'当天收尾',when:'数学后测 → 最终回顾 → 结束问卷',purpose:'取得独立学习结果，再收集当次体验。',sections:['form-x','form-y','final-survey'],procedures:['独立完成与前测互补的试卷。之后 B 组查看两阶段的关联经历，A、C 组查看分开的三类基础记录。三组各选一条符合实际经历的描述。B、C 组可对照学习开始、第 1 课后和中段回顾后的设置。选好体验后直接进入结束问卷。']},
    {id:'delayed',title:'延迟随访',when:'保持 → 近迁移 → 调节任务 → 随访问卷 → 答案解析',purpose:'测量保持、数学迁移和新情境中的调节表现。',sections:['retention','transfer','regulation','followup-survey'],procedures:['后测提交满 24 小时开放，建议在第 60–84 小时参加。先完成延迟概念检测与近迁移，再完成两道行为任务和两个配置情境。','随访问卷记录额外学习、外援和中断。提交后统一开放答案与解析。']},
  ];
  return { version: 'teacher-review-current', generatedAt, assessmentVersion: registry.version,
    measuresVersion: measures.version, regulationVersion: regulation.version, protocolFingerprint: protocol.fingerprint,
    protocol: { primaryOutcome: protocol.primaryOutcome, arms: protocol.arms, teacherReview: protocol.teacherReview,
      reviewMinimumSeconds: protocol.reviewMinimumSeconds, firstSessionPlan: protocol.firstSessionPlan },
    sourceDigest: crypto.createHash('sha256').update(JSON.stringify({ overview:require('./experiment-overview'),sections,courseware })).digest('hex'),
    counts: { sections: sections.length, reviewItems: sections.reduce((n, s) => n + s.items.length, 0),
      knowledgePoints: courseware.length, interactiveResources: courseware.reduce((n, p) => n + p.resources.length, 0),
      supportCheckItems: ['support-checks','stage-checks','targeted-checks'].reduce((n,id)=>n+(sections.find(s=>s.id===id)?.items.length||0),0),
      currentStudyKnowledgePoints: courseware.filter(p=>p.studyMaterial).length,
      finalSurveyByArm: Object.fromEntries(['A','B','C'].map(arm=>[arm,(sections.find(s=>s.id==='final-survey')?.items||[]).filter(q=>q.reviewGroup.split(' ').includes(arm)).length])),
      currentMathItems: ['form-x', 'form-y', 'formative', 'retention', 'transfer'].reduce((n, id) => n + sections.find(s => s.id === id).items.length, 0) },
    overview: require('./experiment-overview'),
    timeline, sections, courseware };
}

module.exports = { build };
