'use strict';

function forRun(run, teamSource = false) {
  if (teamSource || run.mode === 'preview' || run.dataUse === 'team_test') return 'team_test';
  if (run.dataUse === 'human_pilot') return 'human_pilot';
  if (run.mode === 'formal' && (!run.dataUse || run.dataUse === 'formal')) return 'formal';
  return null;
}

module.exports = { forRun };
