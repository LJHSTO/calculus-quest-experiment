'use strict';

function forRun(run, teamSource = false) {
  if (teamSource || run.mode === 'preview' || run.dataUse === 'team_test') return 'team_test';
  if (run.dataUse === 'human_pilot') return 'human_pilot';
  if (run.mode === 'formal' && (!run.dataUse || run.dataUse === 'formal')) return 'formal';
  return null;
}

// Keep the existing preview query parameter for the internal-testing cohort.
function matchesSource(run, source, teamDatabase = false) {
  const cohort = forRun(run, teamDatabase);
  if (source === 'preview') return cohort === 'team_test';
  return run.mode === 'formal' && (source === 'formal' || source === 'human_pilot') && cohort === source;
}

module.exports = { forRun, matchesSource };
