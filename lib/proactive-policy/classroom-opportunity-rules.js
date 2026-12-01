'use strict';

const optionalPurposes = new Set(['reflection_opportunity', 'enrichment_opportunity']);

function isNativeV2(opportunity) {
  return opportunity?.originalVersion === 'openmaic-core-v2';
}

function verifiedTaskError(opportunity) {
  if (!opportunity?.verified) return false;
  return isNativeV2(opportunity)
    ? opportunity.verifiedAttempt === true && opportunity.latestCorrect === false
      && (opportunity.conceptualError === true || opportunity.distinctFailures >= 2)
    : opportunity.completed && opportunity.correct === false;
}

function stageRef(opportunity) {
  if (!isNativeV2(opportunity)) return null;
  const { originalVersion, taskId, stageId, attemptId } = opportunity;
  if (![taskId, stageId, attemptId].every(value => typeof value === 'string' && value)) return null;
  return { originalVersion, taskId, stageId, attemptId };
}

function optionalOpportunityRef(opportunity) {
  const stage = stageRef(opportunity);
  if (!stage || !opportunity.verified || !opportunity.comparisonVerified) return null;
  if (!(opportunity.sources || []).some(source => source.serverRechecked === true
    && typeof source.id === 'string' && source.id
    && source.stageId === stage.stageId && source.attemptId === stage.attemptId
    && Number.isFinite(Date.parse(source.capturedAt)))) return null;
  return stage;
}

function optionalOpportunityBlock(opportunity, previous, now) {
  const stage = optionalOpportunityRef(opportunity);
  if (!stage) return 'classroom_opportunity_stage_unverified';
  if (previous.some(cycle => optionalPurposes.has(cycle.inquiry?.purpose))) {
    return 'point_optional_opportunity_already_offered';
  }
  if (!previous.length) return '';
  if (previous.some(cycle => Date.parse(cycle.blockedUntil) > now)) return 'point_help_cooling_down';
  if (previous.some(cycle => !['closed', 'expired'].includes(cycle.status))) return 'point_help_active';
  const endedAt = Math.max(...previous.map(cycle => Date.parse(cycle.updatedAt || cycle.createdAt) || 0));
  const earlierSources = new Set(previous.flatMap(cycle => cycle.inquiry?.sourceIds || []));
  if (previous.some(cycle => {
    const prior = cycle.inquiry?.stage;
    return prior && prior.taskId === stage.taskId && prior.stageId === stage.stageId && prior.attemptId === stage.attemptId;
  })) return 'classroom_opportunity_attempt_already_offered';
  const newSource = (opportunity.sources || []).some(source => source.serverRechecked === true
    && source.attemptId === stage.attemptId && source.stageId === stage.stageId
    && Date.parse(source.capturedAt) > endedAt && !earlierSources.has(source.id));
  return newSource ? '' : 'classroom_opportunity_new_stage_absent';
}

module.exports = { optionalPurposes, isNativeV2, verifiedTaskError, stageRef,
  optionalOpportunityRef, optionalOpportunityBlock };
