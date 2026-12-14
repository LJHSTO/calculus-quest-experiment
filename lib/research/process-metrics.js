'use strict';
const rate=(n,d)=>d?n/d:null;
function computeProcessMetrics(rows=[],nested=false){
 const offered=rows.filter(r=>r.offered!==false),accepted=offered.filter(r=>r.resolution==='accepted').length,declined=offered.filter(r=>['declined','dismissed','postponed','paused','disabled'].includes(r.resolution)).length,ignored=offered.length-accepted-declined;
 const times=offered.filter(r=>Number.isFinite(r.offeredAt)&&Number.isFinite(r.nextActionAt)&&r.nextActionAt>=r.offeredAt).map(r=>r.nextActionAt-r.offeredAt).sort((a,b)=>a-b);
 const result={offered:offered.length,accepted,declined,ignored,acceptRate:rate(accepted,offered.length),declineRate:rate(declined,offered.length),ignoreRate:rate(ignored,offered.length),helpAppropriateness:rate(accepted,offered.length),interruptionCostMs:{samples:times.length,meanMs:times.length?times.reduce((a,b)=>a+b,0)/times.length:null,medianMs:times.length?times[Math.floor(times.length/2)]:null},unavailable:{hintJustificationScoring:'理由正确性需要依据量规判分'}};
 if(!nested)for(const [key,field] of [['byProactivityLevel','proactivityLevel'],['byCondition','condition']])result[key]=Object.fromEntries([...new Set(offered.map(r=>r[field]||'unknown'))].map(value=>[value,computeProcessMetrics(offered.filter(r=>(r[field]||'unknown')===value),true)]));return result;
}
function computeHintJustification(rows=[]){const accepted=rows.filter(r=>r.resolution==='accepted'),prompted=accepted.filter(r=>r.justificationRequested!==false),provided=prompted.filter(r=>typeof r.justification==='string'&&r.justification.trim()),substantive=provided.filter(r=>r.justification.trim().length>=8);return {accepted:accepted.length,prompted:prompted.length,provided:provided.length,substantive:substantive.length,providedRate:rate(provided.length,prompted.length),substantiveRate:rate(substantive.length,prompted.length),needsRubricScoring:substantive.length};}
module.exports={computeProcessMetrics,computeHintJustification};

const core = require('../../app/shared/core-learning-task');
const {reviewGrade} = require('../assessments/functions-limits-checks-r52');
const exploration = require('../../resources/open-maic/主动探索证据/exploration-model');
const stages = require('../../app/shared/study-stages');
const errorFoci = ['slip', 'concept', 'dwell', 'review', 'enrichment', 'unknown'];
const calibrationWindows = {
  first_lesson_calibration: ['first_lesson_calibration', 'once'],
  stage_review_configuration: ['review', 'S1'],
  final_review_configuration: ['final_review', 'final']
};
const declineReasons = new Set(['declined', 'dismissed', 'postponed', 'paused', 'disabled', 'snoozed', 'scope_muted', 'preference_off']);
const json = value => {
  try { return (typeof value === 'string' ? JSON.parse(value) : value) || {}; } catch { return {}; }
};
const at = value => typeof value === 'number' ? value : Date.parse(value || '');
const earliest = (...values) => Math.min(...values.map(at).filter(Number.isFinite));
const preferred = (time, fallback) => Number.isFinite(time) ? time : fallback;
const scopeOf = unit => String(unit || '').replace(/-formative$/, '');
const isLesson = scope => stages.order.includes(scope);
const focusOf = (focus, candidate) => errorFoci.includes(focus) ? focus :
  ['quiz_review', 'formative_outcome', 'review_mistake'].includes(candidate) ? 'review' : candidate === 'mastery_enrichment' ? 'enrichment' : 'unknown';

function share(rows) {
  const accepted = rows.filter(row => row.resolution === 'accepted').length;
  const declined = rows.filter(row => declineReasons.has(row.resolution)).length;
  return { shown: rows.length, accepted, declined, rate: rate(accepted, rows.length), declineRate: rate(declined, rows.length) };
}

function resolutionTimes(episodes, submissions) {
  const starts = episodes.filter(row => Number.isFinite(row.startAt)).sort((a, b) => a.startAt - b.startAt);
  const times = starts.flatMap((row, index) => {
    const next = starts.slice(index + 1).find(candidate => candidate.scope === row.scope);
    const cutoff = next ? Math.min(next.offeredAt, next.startAt) : Infinity;
    const endAt = Math.min(row.check?.correct === true && row.check.at >= row.startAt ? row.check.at : Infinity,
      submissions.find(submission => submission.scope === row.scope && submission.at > row.startAt && submission.at < cutoff)?.at ?? Infinity);
    return Number.isFinite(endAt) ? [endAt - row.startAt] : [];
  }).sort((a, b) => a - b);
  const n = times.length, middle = Math.floor(n / 2);
  return { opportunities: starts.length, samples: n, meanMs: n ? times.reduce((sum, time) => sum + time, 0) / n : null,
    medianMs: n ? (times[middle] + times[Math.floor((n - 1) / 2)]) / 2 : null };
}

function calibrationGain(configurations, records, scored, invitations) {
  const anchors = configurations.map(entry => ({ ...entry, action: 'change' }));
  for (const [window, [kind, slot]] of Object.entries(calibrationWindows)) {
    const receipt = records.find(record => record.kind === kind && record.slot === slot)?.document;
    if ((receipt?.action || receipt?.decision) === 'keep') anchors.push({ window, action: 'keep', at: receipt.at });
  }
  const ordered = anchors.filter(row => Number.isFinite(at(row.at))).sort((a, b) => at(a.at) - at(b.at));
  const delta = (pre, post) => pre === null || post === null ? null : post - pre;
  return ordered.flatMap((anchor, i) => {
    if (!Object.hasOwn(calibrationWindows, anchor.window)) return [];
    const boundary = at(anchor.at), start = i ? at(ordered[i - 1].at) : -Infinity, end = i + 1 < ordered.length ? at(ordered[i + 1].at) : Infinity;
    const summarize = (from, to) => {
      const results = scored.filter(row => row.at >= from && row.at < to);
      const correct = results.filter(row => row.correct).length;
      const offers = share(invitations.filter(row => row.offeredAt >= from && row.offeredAt < to));
      return { attempts: results.length, correct, accuracy: rate(correct, results.length), invitations: offers.shown, declines: offers.declined, declineRate: offers.declineRate };
    };
    const pre = summarize(start, boundary), post = summarize(boundary, end);
    return [{ window: anchor.window, at: anchor.at, action: anchor.action, revision: anchor.revision ?? null, pre, post,
      gainScore: delta(pre.accuracy, post.accuracy), interruptionDeclineRateDelta: delta(pre.declineRate, post.declineRate) }];
  });
}

function verification(raw, time) {
  const result=reviewGrade(raw);
  const correct = result?.correct ?? result?.isCorrect ?? (['correct','incorrect'].includes(result?.status) ? result.status === 'correct' : null);
  return typeof correct === 'boolean' && Number.isFinite(time) ? { correct, at: time } : null;
}

function verifiedSubmissions(events) {
  const seen = new Set(), originalByPoint = new Map(), correct = [];
  for (const event of events) {
    const { scope, type, data } = event;
    const verified = core.verifyOriginalEvent(scope, data, type);
    if (verified) {
      const key = `${scope}:${verified.attemptId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const history = originalByPoint.get(scope) || [];
      history.push({ eventType: type, data, at: event.at });
      originalByPoint.set(scope, history);
      if (verified.correct === true && core.summarizeOriginal(scope, history)?.latestCorrect === true) correct.push(event);
    } else if (type === 'courseware_challenge_result' && data.counts_as_student_evidence !== false && data.source !== 'authored_playback' && data.emission_source !== 'authored_playback') {
      if (core.verifyAttempt(scope, data)?.correct === true || exploration.grade(data, scope) === true) correct.push(event);
    }
  }
  return correct;
}

function deriveStudyProcessMetrics({ events: eventRows = [], cycles: cycleRows = [], decisions = [], interventions = [], quizResults = [], configurations = [], records = [] } = {}) {
  const events = eventRows.map(row => {
    const event = json(row.payload), data = event.data || event;
    return { type: event.eventType || row.type, source: event.source, data, scope: scopeOf(data.unitId || event.unitId || data.scopeKey), at: at(row.created_at) };
  }).filter(event => isLesson(event.scope) && Number.isFinite(event.at)).sort((a, b) => a.at - b.at);
  const directLogs = new Map(), cycleLogs = new Map();
  for (const event of events) {
    const key = event.data.decisionId || event.data.suggestionId;
    if (key && /^(?:proactive_surface_visible|proactive_verification_submitted|knowledge_proactive_suggestion_(?:shown|accepted|dismissed|snoozed))$/.test(event.type)) {
      if (!directLogs.has(key)) directLogs.set(key, []);
      directLogs.get(key).push(event);
    }
    if (event.data.cycleId && event.type.startsWith('support_cycle_') && event.source === 'support_cycle_server') {
      if (!cycleLogs.has(event.data.cycleId)) cycleLogs.set(event.data.cycleId, []);
      cycleLogs.get(event.data.cycleId).push(event);
    }
  }
  const normalizedCycles = cycleRows.map(row => ({ ...json(row.payload_json), id: row.id, scope: row.scope }));
  const linked = new Set(normalizedCycles.map(cycle => cycle.inquiry?.decisionId).filter(Boolean));
  const episodes = normalizedCycles.filter(cycle => isLesson(cycle.scope)).map(cycle => {
    const inquiry = cycle.inquiry;
    const logs = cycleLogs.get(cycle.id) || [], first = type => logs.find(event => event.type === `support_cycle_${type}`)?.at;
    const resolution = inquiry?.response === 'none' ? 'declined' : inquiry?.response || cycle.confirmedAt ? 'accepted' :
      first('inquiry_postponed') || cycle.closeReason === 'inquiry_postponed' ? 'postponed' :
      cycle.closeReason === 'student_declined' || cycle.closeReason === 'student_closed' || logs.some(event => event.type === 'support_cycle_closed' && ['close','decline'].includes(event.data.reason)) ? 'declined' : null;
    const explicitResponse = resolution ? earliest(inquiry?.responseAt, first('inquiry_postponed'), first('closed'), cycle.updatedAt) : Infinity;
    const offeredAt = earliest(inquiry?.exposure?.at, first('inquiry_exposed'), explicitResponse);
    const acceptedAt = inquiry ? earliest(inquiry.responseAt, cycle.confirmedAt) : earliest(first('accepted'), cycle.acceptedAt);
    const startAt = inquiry ? (resolution === 'accepted' ? preferred(acceptedAt, offeredAt) : offeredAt) :
      preferred(acceptedAt, earliest(first('offered'), cycle.offeredAt, cycle.exposure?.at));
    return { id: cycle.id, scope: cycle.scope, invitation: Boolean(inquiry), errorFocus: focusOf(cycle.errorFocus, inquiry?.purpose), resolution,
      offeredAt, startAt, check: verification(cycle.checkResult, at(cycle.checkResult?.at)) };
  });
  const decisionsById = new Map(decisions.map(decision => [decision.id, decision]));
  const seenDirect = new Set();
  for (const row of interventions) {
    const decision = decisionsById.get(row.decision_id);
    if (!decision || !isLesson(decision.scope_key) || linked.has(row.decision_id)) continue;
    const logs = directLogs.get(row.decision_id) || [];
    seenDirect.add(row.decision_id);
    const presentation = json(row.presentation), evidence = json(decision.evidence_snapshot_json);
    const invite = ['A1', 'A4'].includes(presentation.authority?.level) || decision.action === 'review_mistake' || presentation.followupConfirmationRequired === true;
    const response = ['accepted','declined','dismissed','postponed','snoozed'].includes(row.resolution) ? row.resolved_at : null;
    const shown = logs.find(event => event.type === 'proactive_surface_visible' && event.data.qualifiedVisible === true && event.data.exposureKind === 'offer');
    const interaction = logs.find(event => /^knowledge_proactive_suggestion_(?:shown|accepted|dismissed|snoozed)$/.test(event.type));
    const offeredAt = earliest(row.shown_at, shown?.at, interaction?.at, response);
    const checkEvent = logs.find(event => event.type === 'proactive_verification_submitted' && event.data.interventionId === row.id && event.source === 'proactive_policy');
    const followup = json(row.followup_outcome_json);
    const independent = followup.independentAttempt;
    const storedCorrect = ['correct','incorrect'].includes(followup.outcome) ? followup.outcome === 'correct' :
      ['independent_attempt_success','continued_friction'].includes(independent?.outcome) ? independent.outcome === 'independent_attempt_success' : null;
    const check = verification(checkEvent?.data, checkEvent?.at) || verification({ correct: storedCorrect }, at(independent?.recordedAt || followup.recordedAt));
    episodes.push({ id: row.id, scope: decision.scope_key, invitation: invite, errorFocus: focusOf(evidence.errorFocus, decision.candidate_kind || decision.action),
      resolution: row.resolution, offeredAt, startAt: row.resolution === 'accepted' && Number.isFinite(at(response)) ? at(response) : offeredAt, check });
  }
  for (const [id, logs] of directLogs) {
    if (seenDirect.has(id) || linked.has(id)) continue;
    const shown = logs.find(event => event.type === 'knowledge_proactive_suggestion_shown');
    if (!shown) continue;
    const response = logs.find(event => /^knowledge_proactive_suggestion_(?:accepted|dismissed|snoozed)$/.test(event.type));
    const resolution = response?.type.split('_').at(-1);
    episodes.push({ id, scope: shown.scope, invitation: shown.data.invitation ?? shown.data.action !== 'direct_cue', errorFocus: focusOf(shown.data.errorFocus, shown.data.suggestionKind),
      offeredAt: shown.at, resolution, startAt: resolution === 'accepted' ? response.at : shown.at });
  }
  const invitations = episodes.filter(row => row.invitation && Number.isFinite(row.offeredAt));
  const scored = episodes.map(row => row.check).filter(Boolean);
  const quizItems = new Set();
  for (const row of [...quizResults].sort((a, b) => at(a.created_at) - at(b.created_at))) {
    const key = JSON.stringify([row.unit_id, row.question_id]), time = at(row.created_at);
    if (row.phase !== 'formative' || !isLesson(scopeOf(row.unit_id)) || !Number.isFinite(time) || quizItems.has(key)) continue;
    quizItems.add(key);
    if (row.is_correct !== null && row.is_correct !== undefined && [0, 1].includes(Number(row.is_correct))) scored.push({ at: time, correct: Number(row.is_correct) === 1 });
  }
  return {
    proactiveCtr: { ...share(invitations), byErrorFocus: Object.fromEntries(errorFoci.map(focus => [focus, share(invitations.filter(row => row.errorFocus === focus))])) },
    ...exploration.reasoningMetrics(events),
    helpResolutionTimeMs: resolutionTimes(episodes, verifiedSubmissions(events)),
    postCalibrationGainScore: calibrationGain(configurations, records, scored, invitations)
  };
}

function studyProcessMetrics(bundle, run, configurations) {
  const tables = bundle.tables || {};
  const generation = (tables.learning_state_versions || []).find(row => row.user_id === run.id)?.generation ?? 1;
  const rows = (table, key = 'learning_generation') => (tables[table] || []).filter(row => row.user_id === run.id && Number(row[key] ?? generation) === Number(generation));
  return deriveStudyProcessMetrics({
    events: rows('events'), cycles: rows('learner_support_cycles', 'generation'), decisions: rows('proactive_decisions'),
    interventions: rows('proactive_interventions'), quizResults: rows('quiz_results'), configurations,
    records: (bundle.records || []).filter(row => row.run_id === run.id)
  });
}

module.exports.deriveStudyProcessMetrics = deriveStudyProcessMetrics;
module.exports.studyProcessMetrics = studyProcessMetrics;
