'use strict';

// Withdrawal ends research participation. Retention instructions are kept as
// an audit record; an unverified instruction never authorizes research use.
function researchEligible(run) {
  return Boolean(run && run.status !== 'withdrawn');
}

function withdrawalDisposition(run, consent) {
  if (run?.mode === 'preview' || run?.dataUse === 'team_test') return 'internal_test_excluded';
  const policy=consent?.withdrawalDataPolicy||consent?.document?.withdrawalDataPolicy;
  return consent?.consent===true&&['retain_prior','delete_requested','excluded_from_research_export_audit_retained'].includes(policy)
    ?policy:'retention_pending';
}

module.exports={researchEligible,withdrawalDisposition};
