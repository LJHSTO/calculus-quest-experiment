'use strict';

const OPTIONAL_CANDIDATES = new Set(['exploration_reflection', 'mastery_enrichment']);
const SNOOZE_MS = 15 * 60 * 1000;

function isDirectCue(presentation = {}) {
  return presentation.authority?.level === 'A2'
    && presentation.followupConfirmationRequired !== true
    && presentation.action !== 'switch_representation';
}

function responseTiming(resolution, existingStreak, cooldownSeconds) {
  const priorStreak = Math.max(0, Number(existingStreak) || 0);
  const baseMs = Math.max(0, Number(cooldownSeconds) || 0) * 1000;
  const streak = resolution === 'dismissed' ? Math.min(3, priorStreak + 1)
    : resolution === 'accepted' ? 0 : priorStreak;
  const cooldownMs = resolution === 'snoozed' ? SNOOZE_MS
    : resolution === 'dismissed' ? Math.max(120000, baseMs)
    : ['accepted', 'cue_closed'].includes(resolution) ? baseMs : 0;
  return { streak, cooldownMs };
}

// An issued intervention is a dispatch record, not a visibility receipt.
// The decision/intervention pair exists even if its UI never met the research
// exposure threshold.  Count that dispatch for the per-point optional budget,
// but never manufacture a shown or learner-response event from this ledger.
function issuedForPoint(database, {userId, scope, generation, experimentId}) {
  const stmt = database.prepare(`SELECT pd.id AS decision_id, pd.candidate_kind,
      pd.evidence_snapshot_json, pd.expires_at, pi.status, pi.resolution,
      pi.created_at, pi.updated_at, pi.resolved_at
    FROM proactive_decisions pd JOIN proactive_interventions pi ON pi.decision_id=pd.id
    WHERE pd.user_id=? AND pi.user_id=? AND pd.experiment_id=? AND pd.learning_generation=?
      AND COALESCE(NULLIF(pd.scope_key,''),pd.unit_id)=?
      AND pd.delivery_decision='intervene'
    ORDER BY pi.created_at DESC, pi.id DESC`);
  const rows = [];
  try {
    stmt.bind([userId,userId,experimentId,generation,scope]);
    while (stmt.step()) rows.push(stmt.getAsObject());
  } finally {
    stmt.free();
  }
  return rows;
}

function directOpportunityBlock(rows = [], opportunity = {}, lifecycle = {}, now, cooldownSeconds) {
  if (['accepted_pending_response','awaiting_independent_attempt'].includes(lifecycle.phase)) return 'point_help_active';
  if (!rows.length) return '';
  const at = value => Date.parse(value || '') || 0;
  if (rows.some(row => !row.resolved_at && (row.status === 'shown'
    || (row.status === 'offered' && at(row.expires_at) > now)))) return 'point_help_active';
  if (rows.some(row => OPTIONAL_CANDIDATES.has(row.candidate_kind))) return 'point_optional_opportunity_already_offered';
  const cooldownMs = Math.max(0, Number(cooldownSeconds) || 0) * 1000;
  const endedAt = Math.max(at(lifecycle.lastOutcomeAt),...rows.map(row =>
    at(row.resolved_at) || (row.status === 'offered' ? at(row.expires_at) : 0) || at(row.updated_at) || at(row.created_at)));
  if (now < endedAt + cooldownMs) return 'point_help_cooling_down';
  if (Number(opportunity.latestAt) <= endedAt) return 'classroom_opportunity_new_stage_absent';
  const repeated = rows.some(row => {
    let previous;
    try { previous = JSON.parse(row.evidence_snapshot_json || '{}').classroomOpportunity; } catch { return false; }
    return previous?.taskId === opportunity.taskId && previous.stageId === opportunity.stageId
      && previous.attemptId === opportunity.attemptId;
  });
  return repeated ? 'classroom_opportunity_attempt_already_offered' : '';
}

module.exports = {isDirectCue, responseTiming, issuedForPoint, directOpportunityBlock, SNOOZE_MS};
