'use strict';
const cohorts=require('./study-cohorts');
const {researchEligible}=require('./study-data-eligibility');
const crypto = require('node:crypto');
const registry = require('./assessments/functions-limits-registry');
const measureRegistry = require('./assessments/three-arm-measures-registry');
const courseAssessment = require('./course-assessment');
const { scoreState } = require('./research-analysis-export');
const { responseFingerprint } = require('./study-math-rating');
const { sourcePacket: scenarioPacket, itemIds: scenarioIds } = require('./study-scenario-rating');
const regulationR52 = require('./assessments/regulation-transfer-r52');
const regulationR53 = require('./assessments/regulation-transfer-r53');
const regulationR54 = require('./assessments/regulation-transfer-r54');
const regulationR65 = require('./assessments/regulation-transfer-r65');
const regulationR55 = require('./assessments/regulation-transfer-r55');
const regulationR51 = require('./assessments/regulation-transfer-r51');
const regulationR50 = require('./assessments/regulation-transfer-r50');
const regulationR49 = require('./assessments/regulation-transfer-r49');
const regulationR48 = require('./assessments/regulation-transfer-r48');
const regulationR38 = require('./assessments/regulation-transfer-r38');
const outcomes = require('./proactive-outcomes/functions-limits-r65');
const { studyProcessMetrics } = require('./research/process-metrics');
const { configurationLeaseMs } = require('./first-session-budget');
const parse = value => { try { return typeof value === 'string' ? JSON.parse(value) : value || {}; } catch { return {}; } };
const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
function describe(values, total) {
  const valid = values.filter(v => v !== null && Number.isFinite(v)), average = mean(valid);
  return { n: valid.length, missing: total - valid.length, mean: average,
    sd: valid.length > 1 ? Math.sqrt(valid.reduce((sum, x) => sum + (x - average) ** 2, 0) / (valid.length - 1)) : null,
    min: valid.length ? Math.min(...valid) : null, max: valid.length ? Math.max(...valid) : null };
}
const historicalScales = {
  autonomy: ['autonomy1', 'autonomy7', 'autonomy13', 'autonomy19'],
  competence: ['competence5', 'competence11', 'competence17', 'competence23'],
  baselineEfficacy: ['baseline_efficacy_rule', 'baseline_efficacy_nearby', 'baseline_efficacy_evidence'],
  finalEfficacy: ['efficacy_rule', 'efficacy_nearby', 'efficacy_evidence']
};
function surveyScales(instrument) {
  if (!instrument?.surveyGroups) return historicalScales;
  return {
    ...historicalScales,
    autonomy: instrument.surveyGroups.autonomySatisfaction,
    competence: instrument.surveyGroups.competenceSatisfaction,
    baselineAiEfficacy: ['baseline_ai_hint', 'baseline_ai_graph', 'baseline_ai_verify'],
    finalAiEfficacy: ['ai_hint', 'ai_graph', 'ai_verify'],
    baselineSrl: ['baseline_srl_locate', 'baseline_srl_monitor', 'baseline_srl_adjust'],
    finalSrl: ['srl_locate', 'srl_monitor', 'srl_adjust'],
    baselineTrust: ['prior_trust_correctness', 'prior_trust_detection', 'prior_trust_goal'],
    finalTrust: ['post_trust_correctness', 'post_trust_detection', 'post_trust_goal'],
    baselineInterest: ['baseline_interest_curiosity', 'baseline_interest_explore'],
    finalInterest: ['interest_curiosity', 'interest_explore']
  };
}
const dictionary = {
  runId: '实验轮次编号；原始学习表的user_id；一行一位分配参与者',
  mode: '流程类型，formal 为登记流程，preview 为体验流程', dataUse: '登记用途，human_pilot 预实验、formal 正式实验、team_test 内测', arm: '保持分配组别A/B/C，不按曝光或使用情况重分组',
  protocolFingerprint: '按冻结协议筛选；不同协议不自动合并', assessmentVersion: '轮次绑定数学测量版本',
  assessmentOrder: 'XY或YX卷序；正式模型应按预设方案考虑卷序',
  behaviorScore: '0–12行为调节；仅负责人冻结的人类评分，否则null',
  scenarioScore: '随访配置情境的人工冻结分，按绑定量规计分。r38、r48–r55、r65 各有两题，每题 0–6 分。',
  scenarioAutoScore: 'r38、r48–r55、r65 的两个配置情境各评证据识别、配置方案和独立核验，每项 0–2 分，合计 0–12 分。',
  scenarioAutoBreakdown: '按情境保存证据、方案、核验三个客观评分点。',
  regulationInspectionSequences: 'r65 首条记录、初判与证据匹配、第二条记录、是否改判和终判。仅查一条时改判记 null。',
  regulationInspectionPlans: 'r55、r65 核查计划和按打开顺序记录的操作。relation 记录照计划 as_planned、少查 subset、加查 expanded、换查 replaced、明确跳过 skipped。未提交时操作和比较结果为 null。交换次序视为照计划。',
  regulationInspectionJudgments: 'r55、r65 按实际打开的记录判定学生即时结论是否有依据。未打开或未提交时为 null。分开报告，行为调节分仍为 0–12 分。',
  proactiveCtr: '已显示或有明确回应的主动邀请中，接受的比例。按错误线索分组，并报告接受、拒绝和邀请次数。',
  predictedQuestionCtr: '建议问题点击次数除以显示次数，按展示标识和选项去重，并按线索类别分组。',
  counterexampleProbeRate: '有触发记录的反例自验中，已提交作答的比例。按帮助周期和轮次去重。',
  helpResolutionTimeMs: '接受时间优先，随后取同一知识点首次经核实的正确互动提交或本轮通过的独立检查。无通过记录的轮次只计入机会数。',
  postCalibrationGainScore: '每个配置决策前后相邻配置区间的首次形成测与独立检查准确率差，以及主动邀请拒绝率差。任一侧分母为零时差值缺失。',
  bArmTrajectory: 'B组六维配置快照与保持决定，按时间排序。',
  sameDayTimingScore: '当天介入时机情境题0–6；仅匹配原答/题面/版本指纹的人工冻结分；不合并延迟情境分',
  sameDayInitiativeScore: '当天支持方式情境题0–6；与时机题分别报告；不是延迟情境的前测或增益基线',
  sameDayTimingState: 'structurally_not_applicable=冻结协议按设计不收集；其余source_missing_or_unverified/missing_response/pending_human_rating/human_frozen_missing/human_frozen；各题独立核查',
  sameDayInitiativeState: '同当天时机题状态；未答和未评分不记0',
  preScoreState: '正式前测终评分完整性；与候选模型评分状态分别导出', postScoreState: '正式后测终评分完整性',
  preCandidateScoreState: '候选前测评分状态；不代替正式终评分状态', postCandidateScoreState: '候选后测评分状态',
  regulationStatus: 'not_started/active/submitted/expired', ratingStatus: 'missing/pending_blind_rating/pending_second_rating/pending_adjudication/human_frozen',
  criterionId: '本轮量规的评分点标识，用它和任务编号对照各评分人记录',
  score: '评分点的独立评分（0、1或2）；证据缺失时为null',
  raterCount: '已保存的独立盲评分人数', preObjectiveScore: '当前注册题答案复核后的前测客观部分原分；不是前测总分',
  postObjectiveScore: '当前注册题答案复核后的后测客观部分原分；不是首要结果',
  preCandidateTotal: '含模型评分的候选前测总分；不可直接用于正式推断', postCandidateTotal: '含模型评分的候选后测总分；不可直接用于正式推断',
  preScore: '绑定试卷前测总分（当前0–10）；客观题已复核且简答具有人类冻结评分才计算', postScore: '绑定试卷后测总分（当前0–10）；客观题已复核且简答具有人类冻结评分才计算',
  retentionScore: '完整且版本匹配的保持测得分；未返回/跳过/不完整留null', transferScore: '完整且版本匹配的近迁移得分；未返回/跳过/不完整留null',
  autonomy: '按绑定版本合成自主需要满足均值，r55 使用 P16、P17 两题的完整有效作答', competence: '按绑定版本合成能力需要满足均值，r55 使用 P18、P19 两题的完整有效作答',
  baselineEfficacy: '3项学习前任务自我效能均值，探索性；不替代行为调节基线', finalEfficacy: '3项学习后任务自我效能均值，探索性',
  outsidePractice: '随访主要任务完成后的额外学习自陈；空白仍为缺失', qualityFlags: '核查提示；不自动删除参与者',
  outsidePracticeStatus: 'answered已答/declined明确不填/missing未答，不能把未答解释为没有额外练习', outsidePracticeAt: '额外学习回访保存时间',
  qualifiedHelpBodies: '合格正文可见记录的不同帮助标识数；不等于阅读或理解', eventCount: '持久化学习事件数量；不作为被试数', assistantMessages: '助手消息条数；不等于模型调用次数',
  responseState: 'answered/missing/not_applicable/unable_to_judge/structurally_not_applicable/source_unverified；来源版本不符或冻结题面缺失时保留原答但不计分量表；na与空白不记0或中点',
  configurationObservedSeconds: '持久化configurationTiming.creditedMs/1000；含已观察到的各配置段，5秒心跳/15秒租期估计，非精确专注时长；无计时记录为null，A组也记录',
  configurationTimingState: 'completed/paused/interrupted/active/not_started/legacy_not_available；active超15秒租期按interrupted展示，不修改原始记录',
  configurationWallSeconds: '仅status=completed配置段wallElapsedMs之和/1000；含空闲，非专注时长；无完整段为null，独立于prefs.elapsedMs',
  manipulationState: 'matched匹配分配条件/not_matched不匹配/no_recall明确不记得/missing未答/source_unverified版本待核对/invalid_response超出选项/structurally_not_applicable按设计不收集；不计学习分、不用于排除或重分组',
  mc_configuration_permission: '配置权限识别原始选项编号；依据冻结题面解释，不能当连续得分',
  mc_linked_review: '关联回顾呈现识别原始选项编号；依据冻结题面解释，不能当连续得分'
};

function mathSummary(bundle, run, phase, onItem, assignedQuestions) {
  const bank = registry.forVersion(run.assessmentVersion), form = (run.assessmentOrder || 'XY')[phase === 'pre' ? 0 : 1];
  if (!bank) return { objective: null, total: null, finalTotal: null, state: 'instrument_unavailable', finalScoreState: 'instrument_unavailable', candidateScoreState: 'instrument_unavailable' };
  const questions = assignedQuestions || bank.questions(phase, form), raw = (bundle.tables.quiz_results || []).filter(q => q.user_id === run.id && q.phase === phase);
  const map = new Map(); let duplicate = false;
  for (const row of raw) { if (map.has(row.question_id)) duplicate = true; map.set(row.question_id, row); }
  const score = (q, humanOnly = false) => {
    const row = map.get(q.id); if (!row) return null;
    const response = parse(row.response);
    if (row.response === null || row.response === undefined || row.response === '' || ['__skip__', 'skip'].includes(row.response)
      || Array.isArray(response) && response.some(value => ['__skip__', 'skip'].includes(value))) return null;
    const context = parse(row.research_context_json);
    if (context.instrumentVersion !== q.instrumentVersion || context.questionDigest !== crypto.createHash('sha256').update(JSON.stringify(q)).digest('hex')) return null;
    if (humanOnly && q.type === 'short_answer' && row.response !== '__unknown__') {
      const final = (bundle.mathRatings?.finalScores || []).find(r => r.recordId === row.id && r.status === 'human_frozen' && r.responseFingerprint === responseFingerprint(row));
      return final?.score ?? null;
    }
    const state = scoreState(row);
    if (!['objective_scored', 'dont_know_scored', 'model_scored_unfrozen'].includes(state)) return null;
    if (q.type !== 'short_answer') {
      const result = courseAssessment.scoreObjectiveQuestion(q, row.response);
      if (result.score !== finite(row.score) || result.maxScore !== finite(row.max_score) || Number(result.isCorrect) !== Number(row.is_correct)) return null;
    }
    return finite(row.score);
  };
  const objective = questions.filter(q => q.type !== 'short_answer').map(q => score(q)), all = questions.map(q => score(q)), final = questions.map(q => score(q, true));
  if (onItem) questions.forEach((q, i) => onItem(q, map.get(q.id), duplicate ? null : final[i], i));
  const complete = list => !duplicate && list.length && list.every(v => v !== null) ? list.reduce((a, b) => a + b, 0) : null;
  const finalScoreState = duplicate ? 'duplicate_records_review_required' : !raw.length ? 'not_started' : complete(final) === null ? 'missing_or_unverified' : 'human_final_complete';
  const candidateScoreState = duplicate ? 'duplicate_records_review_required' : !raw.length ? 'not_started' : complete(all) === null ? 'missing_or_unverified' : 'candidate_includes_unfrozen_short_answers';
  return { objective: complete(objective), total: complete(all), finalTotal: complete(final), state: finalScoreState, finalScoreState, candidateScoreState };
}
function outcomeScore(bundle, run, stage) {
  const rows = (bundle.tables.proactive_outcome_attempts || []).filter(r => r.user_id === run.id && r.stage === stage);
  if (rows.length !== 1) return null;
  const r = rows[0];
  return r.instrument_version === run.delayedVersion && Number(r.score_complete) === 1 ? finite(r.score) : null;
}
function configurationSummary(run, protocol, generatedAt) {
  const timing = run.configurationTiming, supported = ['exclude_configuration_ui_v1','include_configuration_with_separate_component_log_r31'].includes(protocol.configurationTimingPolicy);
  const episodes = Array.isArray(timing?.episodes) ? timing.episodes : [], completed = episodes.filter(e => e.status === 'completed');
  const activeRecent = timing?.active && Number.isFinite(Date.parse(timing.active.lastAt)) && Date.parse(generatedAt) - Date.parse(timing.active.lastAt) <= configurationLeaseMs;
  const last = episodes.at(-1), state = !supported ? 'legacy_not_available' : timing?.active ? activeRecent ? 'active' : 'interrupted' : last ? ['completed','paused','interrupted'].includes(last.status) ? last.status : 'interrupted' : 'not_started';
  const wall = completed.map(e => finite(e.wallElapsedMs));
  return { configurationObservedSeconds: supported && finite(timing?.creditedMs) !== null && timing.creditedMs >= 0 ? Number(timing.creditedMs) / 1000 : null,
    configurationTimingState: state, configurationWallSeconds: supported && wall.length && wall.every(v => v !== null && v >= 0) ? wall.reduce((a,b) => a+b,0) / 1000 : null };
}
function configurationRowsFor(bundle,run,protocol){
 const dimensions=['D1','D2','D3','D4','D5','D6'],history=(bundle.tables?.learner_preference_history||[]).filter(r=>r.user_id===run.id).map(r=>parse(r.document)).sort((a,b)=>a.revision-b.revision);
 return history.map((record,i)=>{const values=Object.fromEntries(dimensions.map(id=>[id,record.answers?.[id]?.value??null])),prior=history[i-1];return {runId:run.id,arm:run.arm,revision:record.revision,at:record.at,window:record.configurationWindow?.kind||null,selectionSource:record.selectionSource||null,priorities:record.priorities||null,priorityNote:record.priorityNote||null,...values,divergenceFromDefault:dimensions.every(id=>values[id]!==null&&protocol.answers?.[id]?.value!=null)?dimensions.filter(id=>values[id]!==protocol.answers[id].value).length:null,changedFromPrevious:prior&&dimensions.every(id=>values[id]!==null&&prior.answers?.[id]?.value!=null)?dimensions.filter(id=>values[id]!==prior.answers[id].value).length:null,reasons:Object.fromEntries(dimensions.map(id=>[id,{reason:record.answers?.[id]?.reason||null,note:record.answers?.[id]?.note||null}]))};});
}
const applies = (question, arm) => Boolean(question && (question.appliesTo || String(question.group || '').split(' ')).includes(arm));
function surveyEvidence(run, protocol, records) {
  const answers = {}, surveyRows = [];
  const edition = run.dataUse === 'team_test' && run.teamSurveyInstrumentVersion;
  const instrument = edition ? measureRegistry.forVersion(edition) : protocol.instruments;
  const stages = { baseline: '前测前', orientation: '操作指引后', final: '即时后测后', followup: '三天后主要测验完成后' };
  for (const [stage, time] of Object.entries(stages)) {
    const record = stage === 'orientation'
      ? records.find(r => r.kind === 'function_orientation')?.document?.ruleResponse
      : records.find(r => r.kind === 'survey' && r.slot === stage)?.document;
    const override = !edition && stage === 'baseline' && run.dataUse === 'team_test' && run.teamBaselineInstrumentVersion;
    const expectedInstrumentVersion = override || edition || protocol.measuresVersion;
    const bank = override ? measureRegistry.forVersion(override) : instrument;
    const questions = (bank?.surveys || []).filter(q => q.time === time);
    for (const q of questions) {
      const applicable = applies(q, run.arm), value = record?.answers?.[q.id];
      const verified = record?.instrumentVersion === expectedInstrumentVersion && typeof q.text === 'string' && Boolean(q.text.trim());
      const responseState = q.showIf&&!(q.showIf.values||[q.showIf.value]).includes(record?.answers?.[q.showIf.id])&&verified ? 'structurally_not_applicable' : !applicable ? 'structurally_not_applicable' : record && !verified ? 'source_unverified' : value === 'unknown' && (q.notApplicableValue === value || q.unableToJudgeLabel) ? 'unable_to_judge' : value === 'na' ? 'not_applicable' : value === null || value === undefined || value === '' ? 'missing' : 'answered';
      if (responseState === 'answered') answers[q.id] = value;
      const key = bank.ruleKeys?.[q.code];
      const rule = {};
      if (key) {
        const valid = responseState === 'answered' && Number.isInteger(value) && value >= 1 && value <= 4;
        rule.ruleScore = valid ? Number(value === key) : null;
        rule.uncertain = valid ? value === 4 : null;
      }
      surveyRows.push({ ...rule, ...(q.pairedCode ? { pairedCode:q.pairedCode } : {}), runId: run.id, arm: run.arm, stage, itemId: q.id, itemCode: q.code || null, construct: q.construct, response: value ?? null, responseState, instrumentVersion: record?.instrumentVersion ?? null, expectedInstrumentVersion });
    }
    for (const [itemId, value] of Object.entries(record?.answers || {})) if (!questions.some(q => q.id === itemId)) surveyRows.push({ runId: run.id, arm: run.arm, stage, itemId, construct: null, response: value ?? null, responseState: 'source_unverified', instrumentVersion: record?.instrumentVersion ?? null, expectedInstrumentVersion });
  }
  return {edition, instrument, answers, items:surveyRows};
}
function build(bundle, { mode = 'formal', protocolFingerprint = bundle.protocol.fingerprint, generatedAt = new Date().toISOString() } = {}) {
  if (!['formal', 'human_pilot', 'preview'].includes(mode)) throw Object.assign(new Error('请选择正式、预实验或内测记录'), { status: 400 });
  const protocol = (bundle.protocols || [bundle.protocol]).find(p => p.fingerprint === protocolFingerprint);
  if (!protocol) throw Object.assign(new Error('找不到该冻结协议'), { status: 404 });
  const matchedRuns = bundle.runs.filter(r => cohorts.matchesSource(r, mode, bundle.dataUse === 'team_test') && r.protocolFingerprint === protocolFingerprint && ['A','B','C'].includes(r.arm)), transfer = bundle.regulationTransfer || {};
  const runs = matchedRuns.filter(researchEligible);
  const withdrawnCount = Array.isArray(bundle.withdrawnCounts)
    ?bundle.withdrawnCounts.filter(row=>cohorts.matchesSource(row,mode,bundle.dataUse==='team_test')&&row.protocolFingerprint===protocolFingerprint&&['A','B','C'].includes(row.arm)).reduce((sum,row)=>sum+(Number.isInteger(row.count)?row.count:0),0)
    :matchedRuns.length-runs.length;
  const regulationCards = new Map((transfer.instruments || []).map(({ instrumentVersion, ratingCards }) => [instrumentVersion, ratingCards]));
  if (transfer.instrumentVersion && transfer.ratingCards && !regulationCards.has(transfer.instrumentVersion)) {
    regulationCards.set(transfer.instrumentVersion, transfer.ratingCards);
  }
  const currentProtocol=Boolean(protocol.structuredStageGate || (protocol.reviewTimingPolicy && protocol.reviewTimingPolicy !== 'visible-heartbeat-v1') || ['learner-design-feedback-functions-r37','learner-design-feedback-functions-r38'].includes(protocol.version));
  const configurationRows=runs.flatMap(run=>configurationRowsFor(bundle,run,protocol));
  const regulationByVersion = new Map([regulationR65, regulationR55, regulationR54, regulationR53, regulationR52, regulationR51, regulationR50, regulationR49, regulationR48, regulationR38].map(instrument => [instrument.version, instrument]));
  const hasStructuredScenarios = regulationByVersion.has(protocol.regulationVersion);
  const processByRun=new Map((bundle.processMetrics||[]).map(row=>[row.runId,row]));
  const surveyItems = protocol.instruments?.surveys || [], surveyRows = [], reviewExperienceRows = [], reviewDecisionRows = [], ratings = [], manipulationRows = [];
  const scenarioMetrics = scenarioIds.map((itemId,index) => ({ itemId, key: index === 0 ? 'sameDayTiming' : 'sameDayInitiative' }));
  const scales = surveyScales(protocol.instruments);
  const manipulationItems = surveyItems.filter(q => q.measurementRole === 'manipulation_check');
  const participants = runs.map(run => {
    const records = bundle.records.filter(r => r.run_id === run.id), session = (transfer.sessions || []).find(r => r.runId === run.id && (!r.instrumentVersion || r.instrumentVersion === run.regulationVersion));
    const regulationInstrument = regulationByVersion.get(run.regulationVersion);
    const delayed = run.delayedVersion ? outcomes.forVersion(run.delayedVersion) : null;
    const structuredScenarios = Boolean(regulationInstrument);
    const automatic = structuredScenarios && session ? (session.automaticEvidence || regulationInstrument.automaticEvidence(session)) : null;
    const configurations=configurationRows.filter(entry=>entry.runId===run.id);
    const {runId: processRunId, ...processMetrics}=processByRun.get(run.id)||studyProcessMetrics(bundle,run,configurations);
    const retained=processMetrics.postCalibrationGainScore.filter(entry=>entry.action==='keep').map(({at,window,action})=>({at,window,action}));
    const bArmTrajectory=run.arm==='B'?[...configurations.map(entry=>({...entry,action:'save'})),...retained].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)):[];
    const rawRatings = (transfer.ratings || []).filter(r => r.runId === run.id);
    const final = (transfer.finalScores || []).find(r => r.runId === run.id && r.instrumentVersion === run.regulationVersion && r.status === 'human_frozen');
    const scenarioCards = regulationCards.get(run.regulationVersion)?.filter(card => card.kind === 'scenario');
    const scenarioMaxScore = scenarioCards?.length
      ? scenarioCards.reduce((sum, card) => sum + card.maxScore, 0)
      : run.regulationVersion ? (/-r(?:31|32|34|36|37)-/.test(run.regulationVersion) ? 6 : 12) : null;
    for (const r of rawRatings) {
      const cards = regulationCards.get(r.instrumentVersion);
      for (const [taskId, values] of Object.entries(r.ratings || {})) {
        const criteria = cards?.find(card => card.id === taskId)?.criteria;
        for (const [criterionIndex, value] of values.entries()) ratings.push({
          runId: run.id, arm: run.arm, rater: r.rater, taskId, criterionIndex,
          criterionId: criteria?.[criterionIndex]?.id ?? null, score: value, instrumentVersion: r.instrumentVersion
        });
      }
    }
    const calibration=records.find(r=>r.kind==='first_lesson_calibration')?.document;
    if(calibration)reviewDecisionRows.push({runId:run.id,arm:run.arm,stage:'first_lesson_calibration',kind:'first_lesson_calibration',at:calibration.at,decision:calibration.action,revision:calibration.revision});
    for(const rec of records.filter(r=>['review','final_review'].includes(r.kind))){
      const d=rec.document||{};
      reviewDecisionRows.push({
        runId:run.id,arm:run.arm,stage:rec.slot,kind:rec.kind,at:d.at||null,
        decision:d.decision??null,decisionStatus:d.decisionStatus??(d.decision??null),
        ...(d.focusAnchor&&{focusAnchor:d.focusAnchor}),
        reason:d.reason??null,visibleSeconds:d.visibleSeconds??null,
        minimumVisibleMet:d.minimumVisibleMet??null,elapsedSeconds:d.elapsedSeconds??null,
        cutoff:Boolean(d.cutoff),cutoffBeforeMinimumVisible:Boolean(d.cutoffBeforeMinimumVisible),
        point:d.answers?.point??null,moment:d.answers?.moment??null,
        responseChoice:d.answers?.response??null,laterChoice:d.answers?.later??null
      });
      for(const q of protocol.instruments?.reviewExperience||[])reviewExperienceRows.push({runId:run.id,arm:run.arm,stage:rec.slot,itemId:q.id,response:d.experience?.[q.id]??null,at:d.at||null});
    }
    const {edition, instrument, answers, items} = surveyEvidence(run, protocol, records);
    surveyRows.push(...items);
    const pre = mathSummary(bundle, run, 'pre'), post = mathSummary(bundle, run, 'post');
    const sameDay = {};
    for (const { itemId, key } of scenarioMetrics) {
      if (!applies(surveyItems.find(q => q.id === itemId), run.arm)) {
        sameDay[key + 'Score'] = null; sameDay[key + 'State'] = 'structurally_not_applicable'; continue;
      }
      const survey = records.find(r => r.kind === 'survey' && r.slot === 'final')?.document;
      let source = null; try { source = scenarioPacket(run, protocol, survey, itemId); } catch { /* Missing or mismatched source is not a score. */ }
      const frozen = source && (bundle.scenarioRatings?.finalScores || []).find(r => r.runId === run.id && r.itemId === itemId && r.status === 'human_frozen' && r.responseFingerprint === source.responseFingerprint && r.questionDigest === source.questionDigest);
      sameDay[key + 'Score'] = frozen?.score ?? null;
      sameDay[key + 'State'] = !source ? 'source_missing_or_unverified' : !String(source.response || '').trim() ? 'missing_response' : frozen ? frozen.score === null ? 'human_frozen_missing' : 'human_frozen' : 'pending_human_rating';
    }
    const finalSurvey = records.find(r => r.kind === 'survey' && r.slot === 'final')?.document, manipulationValues = {};
    for (const question of (instrument?.surveys || []).filter(q => q.measurementRole === 'manipulation_check')) {
      const key = instrument.manipulationCheckKeys?.[question.id] || {}, value = finalSurvey?.answers?.[question.id] ?? null;
      let expected = key.expectedByArm?.[run.arm] ?? null;
      let choices = [expected];
      if(run.arm==='B' && key.emptyReviewValue){
        const receipts=records.filter(r=>['review','final_review'].includes(r.kind)&&Number.isInteger(r.document?.helpRoundsAvailable));
        choices=[...new Set(receipts.map(r=>r.document.helpRoundsAvailable===0?key.emptyReviewValue:expected))];
        expected=choices.length===1?choices[0]:null;
      }
      const state = !applies(question, run.arm) ? 'structurally_not_applicable'
        : value === null || value === '' ? 'missing'
        : finalSurvey?.instrumentVersion !== (edition || protocol.measuresVersion) ? 'source_unverified'
        : !Number.isInteger(value) || value < 1 || value > question.options.length ? 'invalid_response'
        : value === key.noRecallValue ? 'no_recall' : !choices.some(Number.isInteger) ? 'source_unverified'
        : choices.includes(value) ? 'matched' : 'not_matched';
      manipulationValues[question.id] = value; manipulationValues[question.id + '_state'] = state;
      manipulationRows.push({ runId: run.id, arm: run.arm, itemId: question.id, response: value,
        responseLabel: Number.isInteger(value) ? question.options[value - 1] ?? null : null,
        expectedValue: expected, expectedValues:choices, expectedLabel: question.options[expected - 1] ?? null, state,
        instrumentVersion: finalSurvey?.instrumentVersion ?? null, protocolFingerprint: run.protocolFingerprint });
    }
    const process = bundle.manifest?.summaries?.find(r => r.runId === run.id);
    const recordFor=(kind,slot)=>records.find(record=>record.kind===kind&&record.slot===slot)?.document;
    const elapsed=(start,end)=>start?.at&&end?.at?Math.max(0,(Date.parse(end.at)-Date.parse(start.at))/1000):null;
    const followupStarts=(bundle.tables.proactive_outcome_sessions||[]).filter(item=>item.user_id===run.id&&item.stage==='retention');
    const lastPost=(bundle.tables.quiz_results||[]).filter(item=>item.user_id===run.id&&item.phase==='post').map(item=>item.created_at).sort().at(-1);
    const firstFollowup=followupStarts.map(item=>item.started_at).sort()[0];
    const interval=firstFollowup&&lastPost?(Date.parse(firstFollowup)-Date.parse(lastPost))/3600000:null;
    const newMeasures=currentProtocol?{
      sessionId:run.sessionId||null,pretestStratum:run.pretestStratum||null,
      phase1Seconds:elapsed(recordFor('phase_opened','S1'),recordFor('phase_completed','S1')),
      phase2Seconds:elapsed(recordFor('phase_opened','S2'),recordFor('phase_completed','S2')),
      phase1Effort:recordFor('phase_effort','S1')?.value??null,
      phase2Effort:recordFor('phase_effort','S2')?.value??null,
      followupIntervalHours:interval,
      followupInWindow:interval===null?null:interval>=60&&interval<=84,
      followupHideCount:records.filter(record=>record.kind==='followup_focus'&&record.document.event==='hidden').length,
      followupBlurCount:records.filter(record=>record.kind==='followup_focus'&&record.document.event==='blur').length,
      peerDiscussion:answers.followup_peer_discussion??null,
      reviewMidSeconds:recordFor('review','S1')?.elapsedSeconds??null,
      reviewFinalSeconds:recordFor('final_review','final')?.elapsedSeconds??null,
      secondPhaseHelp:(bundle.phaseHelpSummaries||[]).find(item=>item.runId===run.id)||null
    }:{};
    const midReview=recordFor('review','S1'),finalReview=recordFor('final_review','final');
    const row = { ...newMeasures, runId: run.id, mode: run.mode, dataUse: cohorts.forRun(run, bundle.dataUse === 'team_test'), arm: run.arm, protocolFingerprint: run.protocolFingerprint,
      firstLessonCalibratedAt:run.firstLessonCalibratedAt??null,firstLessonDecision:calibration?.action??null,reviewMidDecision: midReview?.decision ?? null, reviewMidReason: midReview?.reason ?? null, reviewMidVisibleSeconds: midReview?.visibleSeconds ?? null,
      reviewFinalDecision: finalReview?.decision ?? null, reviewFinalReason: finalReview?.reason ?? null, reviewFinalVisibleSeconds: finalReview?.visibleSeconds ?? null,
      assessmentVersion: run.assessmentVersion, assessmentOrder: run.assessmentOrder, regulationVersion: run.regulationVersion, ...configurationSummary(run, protocol, generatedAt),
      behaviorScore: final?.behaviorScore ?? null, scenarioScore: final?.scenarioScore ?? null,
      ...(structuredScenarios&&{scenarioAutoScore:automatic?.scenarioAutoScore??null,scenarioAutoBreakdown:automatic?.scenarioBreakdown||{}}),
      ...([regulationR65, regulationR55].includes(regulationInstrument) && {
        ...(regulationInstrument === regulationR65 && { regulationInspectionSequences: Object.fromEntries(
          Object.entries(automatic?.behavior || {}).map(([id, e]) => [id, e.inspectionSequence])) }),
        regulationInspectionPlans: Object.fromEntries(Object.entries(automatic?.behavior || {}).map(([id, e]) => [id, e.planExecution])),
        regulationInspectionJudgments: Object.fromEntries(Object.entries(automatic?.behavior || {}).map(([id, e]) => [id, e.inspectionJudgment]))
      }),
      ...processMetrics,bArmTrajectory,...sameDay, ...manipulationValues,
      regulationStatus: session?.status || 'not_started', raterCount: new Set(rawRatings.map(r => r.rater)).size,
      ratingStatus: final ? 'human_frozen' : !session ? 'missing' : rawRatings.length >= 2 ? 'pending_adjudication' : rawRatings.length === 1 ? 'pending_second_rating' : 'pending_blind_rating',
      preObjectiveScore: pre.objective, postObjectiveScore: post.objective, preCandidateTotal: pre.total, postCandidateTotal: post.total,
      preScore: pre.finalTotal, postScore: post.finalTotal, mathMaxScore:registry.forVersion(run.assessmentVersion)?.forms('X').reduce((n,q)=>n+q.points,0)??null, scenarioMaxScore,
      retentionMaxScore:delayed?.publicStage('retention')?.items?.length??null,transferMaxScore:delayed?.publicStage('transfer')?.items?.length??null,
      preScoreState: pre.finalScoreState, postScoreState: post.finalScoreState, preCandidateScoreState: pre.candidateScoreState, postCandidateScoreState: post.candidateScoreState,
      retentionScore: outcomeScore(bundle, run, 'retention'), transferScore: outcomeScore(bundle, run, 'transfer'),
      outsidePractice: answers.followup_practice ?? session?.outsidePractice ?? records.find(r => r.kind === 'configuration_judgment')?.document?.outsidePractice ?? null,
      outsidePracticeStatus: answers.followup_practice !== undefined ? 'answered' : session?.outsidePracticeStatus || 'missing',
      outsidePracticeAt: records.find(r=>r.kind==='survey'&&r.slot==='followup')?.document?.at || session?.outsidePracticeAt || null,
      qualifiedHelpBodies: process?.qualifiedHelpBodies ?? null, eventCount: process?.eventCount ?? null,
      assistantMessages: process?.assistantMessages ?? null, configured: Boolean(run.configuredAt), reviewCompleted: process?.reviewCompleted ?? null };
    for (const [name, ids] of Object.entries(surveyScales(instrument))) row[name] = ids.every(id => typeof answers[id] === 'number' && answers[id] >= 1 && answers[id] <= 5) ? mean(ids.map(id => answers[id])) : null;
    // Only pair answers when both frozen prompts and anchors match.
    for(const id of ['efficacy_rule','efficacy_nearby','efficacy_evidence']){
      const before=surveyItems.find(q=>q.id==='baseline_'+id),after=surveyItems.find(q=>q.id===id);
      if(!before||!after)continue;
      const comparable=before.text===after.text && before.scale===after.scale
        && JSON.stringify(before.responseLabels||[])===JSON.stringify(after.responseLabels||[]);
      const score=v=>Number.isInteger(v)&&v>=1&&v<=5?v:null;
      const pre=score(answers[before.id]),post=score(answers[after.id]);
      row[before.id]=pre;row[after.id]=post;
      row[id+'_change']=comparable&&pre!==null&&post!==null?post-pre:null;
    }
    row.qualityFlags = [!session ? '尚无调节任务记录' : '', !final ? '调节评分尚未冻结' : '', pre.finalScoreState !== 'human_final_complete' ? '前测缺失或需核对' : '', post.finalScoreState !== 'human_final_complete' ? '后测缺失或需核对' : '',
      !records.some(r => r.kind === 'survey' && r.slot === 'final') ? '结束问卷未保存' : '', row.retentionScore === null ? '保持测缺失或不完整' : '', row.transferScore === null ? '近迁移缺失或不完整' : ''].filter(Boolean).join('；');
    return row;
  });
  const metrics = ['behaviorScore', 'scenarioScore', ...(hasStructuredScenarios||participants.some(row=>Object.hasOwn(row,'scenarioAutoScore'))?['scenarioAutoScore']:[]), ...scenarioMetrics.filter(m => surveyItems.some(q => q.id === m.itemId)).map(m => m.key + 'Score'), 'preScore', 'postScore', 'preObjectiveScore', 'postObjectiveScore', 'retentionScore', 'transferScore', ...Object.keys(scales), ...(['exclude_configuration_ui_v1','include_configuration_with_separate_component_log_r31'].includes(protocol.configurationTimingPolicy) ? ['configurationObservedSeconds','configurationWallSeconds'] : [])];
  const groups = ['A', 'B', 'C'].map(arm => { const rows = participants.filter(r => r.arm === arm); return { arm, assignedN: rows.length,
    metrics: Object.fromEntries(metrics.map(key => { const applicableRows = rows.filter(r => r[key.replace(/Score$/, 'State')] !== 'structurally_not_applicable'); return [key, { ...describe(applicableRows.map(r => r[key]), applicableRows.length), notApplicable: rows.length - applicableRows.length }]; })),
    ratingStates: Object.fromEntries([...new Set(rows.map(r => r.ratingStatus))].map(status => [status, rows.filter(r => r.ratingStatus === status).length])) }; });
  const selectedIds = new Set(runs.map(r => r.id));
  const mathRatingRows = (bundle.mathRatings?.ratings || []).filter(r => selectedIds.has(r.runId)).flatMap(r => r.scores.map((score, criterionIndex) => ({ runId: r.runId, recordId: r.recordId, questionId: r.questionId, rater: r.rater, criterionIndex, score, instrumentVersion: r.instrumentVersion, responseFingerprint: r.responseFingerprint })));
  const scenarioRatingRows = (bundle.scenarioRatings?.ratings || []).filter(r => selectedIds.has(r.runId)).flatMap(r => r.scores.map((score, criterionIndex) => ({ runId: r.runId, itemId: r.itemId, rater: r.rater, criterionIndex, score, instrumentVersion: r.instrumentVersion, protocolFingerprint: r.protocolFingerprint, questionDigest: r.questionDigest, responseFingerprint: r.responseFingerprint })));
  const manipulationChecks = manipulationItems.map(question => ({ itemId: question.id, question: question.text,
    byArm: ['A','B','C'].map(arm => { const rows = manipulationRows.filter(r => r.itemId === question.id && r.arm === arm); return { arm, assignedN: rows.length,
      counts: Object.fromEntries(['matched','not_matched','no_recall','missing','source_unverified','invalid_response','structurally_not_applicable'].map(state => [state, rows.filter(r => r.state === state).length])) }; }) }));
  // Not experiencing a particular kind of proactive help is neither a missing
  // rating nor disagreement. Keep the item-level distribution (ordinal) and
  // its actual denominator separate from the other five dimensions.
  const dimensionExperiences=surveyItems.filter(q=>q.measurementRole==='exploratory_dimension_experience').map(question=>({
    dimension:question.dimension,itemId:question.id,question:question.text,
    byArm:['A','B','C'].map(arm=>{
      const rows=surveyRows.filter(r=>r.stage==='final'&&r.itemId===question.id&&r.arm===arm);
      const rated=rows.filter(r=>r.responseState==='answered'&&Number.isInteger(r.response)&&r.response>=1&&r.response<=5);
      const counts=Object.fromEntries([1,2,3,4,5].map(value=>['rating'+value,rated.filter(r=>r.response===value).length]));
      return {arm,assignedN:rows.length,ratedN:rated.length,...counts,noExperience:rows.filter(r=>r.responseState==='not_applicable').length,
        missing:rows.filter(r=>r.responseState==='missing').length,notApplicableByDesign:rows.filter(r=>r.responseState==='structurally_not_applicable').length,
        needsReview:rows.filter(r=>r.responseState==='source_unverified'||(r.responseState==='answered'&&!rated.includes(r))).length};
    })
  }));
  return { schemaVersion: 'three-arm-analysis-r26', analysisVersions: require('./analysis-code-version').current(), generatedAt, mode, protocolFingerprint, primaryOutcome: protocol.primaryOutcome, displayMetrics: metrics,
    counts: { assigned: runs.length, withdrawn: withdrawnCount, finalScores: participants.filter(r => r.ratingStatus === 'human_frozen').length, surveyRows: surveyRows.length },
    analysisPlan: { primary: protocol.primaryOutcome || null, primaryContrast: 'B - C', secondaryContrasts: ['C - A', 'B - A'], unit: 'randomized_participant',
      primaryMethod: currentProtocol?'B−C 为唯一主要检验。分析调整数学前测、卷序与场次，报告调整差、95%区间及双侧 p 值。':'拟采用参与者层面组别＋数学前测＋卷序线性模型与HC3稳健标准误，B−C双侧α=0.05，报告均值差、95%置信区间、Hedges g；预试后于正式收数前冻结。',
      sameDayScenarioMethod: scenarioMetrics.some(m => surveyItems.some(q => q.id === m.itemId)) ? '本历史协议收集的当天情境题分别为0–6分；双人盲评后冻结；不并入延迟情境分，也不作为其前测或增益基线。' : '本协议的正式和普通体验流程不收集当天情境题；标记按设计不适用，不作为缺失。预试材料不代入正式数据。',
      manipulationChecks: '操控识别按冻结题面与分组预期分别计数；明确不记得与未答分开。不合入学习分，不作为剔除、重分组或结局替代。',
      mathMethod: '数学后测使用绑定试卷分值（当前0–10；历史0–32）；在人工评分完成后，以前测为协变量并按预设方案考虑卷序。客观部分仅单列描述。',
      multiplicity: currentProtocol?'C−A、B−A报告效应量和置信区间。近迁移、配置情境、信心与回顾体验分别描述。':'历史方案：次要行为2项、后测与保持6项、自主与能力6项分别组成Holm校正族。近迁移、单配置情境与信心等为探索性。',
      missing: '保留所有分配参与者与缺失原因；主分析与失访敏感性方案须在正式分析前确定。null不填0或中点。',
      exposure: '合格曝光是分组后的过程变量；全分配组比较为主，不以“看过帮助”筛选替代随机分组分析。',
      repeatedEvents: '事件嵌套于参与者；需要事件级模型时处理参与者聚类，不把事件数当样本量。',
      automaticInference: false, status: 'descriptive_export_pending_teacher_approved_analysis_plan' },
    notes: ['此页面提供可复核数据、缺失统计与描述结果；没有自动把尚未审核的模型变成论文结论。',
      '两份盲评分与负责人冻结终评分分别保留。正式分析分仅使用冻结值；原始评分长表可供ICC或一致性分析。',
      '自主满足与能力满足分开，单项分别报告；完整量表均值不代表改写量表效度已确立。',
      '数学绑定试卷总分仅使用已复核客观题与人工冻结简答；未冻结的模型候选分另列，不进入正式分数。'],
    dictionary:{...dictionary,...(protocol.instruments?.surveyGroups ? {
      autonomy:'P16、P17 完整均分', competence:'P18、P19 完整均分',
      ruleScore:'B18 选 B、P15 选 A 记 1，其他有效作答记 0。uncertain 单列 D。',
      pairedCode:'前后测对照题号。信任、兴趣和规则理解按各自情境解释。',
      agent_control:'P20 的 na 表示没有遇到主动帮助，unknown 表示遇到过但无法判断。'
    } : {}),efficacy_item_change:'三项任务信心分别计算同一参与者的后减前。需题干、量尺匹配及两次有效作答，缺一为null；变化只作探索性描述。',mathMaxScore:'绑定前后卷满分；当前10，历史32',scenarioMaxScore:'绑定配置情境满分，按版本为6或12',retentionMaxScore:'绑定保持测满分',transferMaxScore:'绑定近迁移满分',divergenceFromDefault:'相对该轮冻结默认配置不同的维度数0至6；不等于调节质量',changedFromPrevious:'与前一次保存不同的维度数0至6；第一条无前值记null',reviewMidDecision:'中段回顾的选择（keep保持 / change调整 / fixed固定组 / null未选）',reviewMidReason:'中段回顾填写的保持或调整理由；即使B/C组选择keep也导出',reviewDecisionRows:'回顾体验、决定、理由及可见阅读秒数。新轮次末次回顾的决定与理由记 null，decisionStatus 为 not_applicable，历史决定按原记录导出',dimensionExperiences:'逐维、逐组的实际五级评分分布；ratedN为经历该帮助并给出有效评分的人数。未经历、未答、设计不适用及异常记录单列，不计算六维合计分。'}, groups, participants, configurationRows, surveyRows, reviewExperienceRows, reviewDecisionRows, ratings, mathRatingRows, scenarioRatingRows, manipulationRows, manipulationChecks, dimensionExperiences,
    dataFingerprint: crypto.createHash('sha256').update(JSON.stringify({ participants, configurationRows, surveyRows, reviewExperienceRows, reviewDecisionRows, ratings, mathRatingRows, scenarioRatingRows, manipulationRows })).digest('hex') };
}
function processExports(bundle) {
  const protocols = new Map(bundle.protocols.map(protocol => [protocol.fingerprint, protocol]));
  return bundle.runs.filter(run => run.arm !== 'pending').map(run => ({
    runId: run.id,
    ...studyProcessMetrics(bundle, run, configurationRowsFor(bundle, run, protocols.get(run.protocolFingerprint)||bundle.protocol))
  }));
}
module.exports = { build, describe, surveyEvidence, surveyScales, mathSummary, configurationRowsFor, processExports };
