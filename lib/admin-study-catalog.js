'use strict';
// Navigation metadata only: never read event/message bodies or answer payloads.
const protocolSummary = p => ({ id: p.id, fingerprint: p.fingerprint });
const cohorts=require('./study-cohorts');
function build(database, currentProtocol, teamDatabase=false) {
  function rows(query) { const statement = database.prepare(query); try { const values = []; while (statement.step()) values.push(statement.getAsObject()); return values; } finally { statement.free(); } }
  const existing = new Set(rows("SELECT name FROM sqlite_master WHERE type='table'").map(r => r.name));
  const protocols = rows("SELECT id,json_extract(document,'$.fingerprint') AS fingerprint FROM three_arm_protocols ORDER BY rowid");
  const runs = rows("SELECT id,mode,arm,coalesce(json_extract(document,'$.dataUse'),mode) AS dataUse,json_extract(document,'$.protocolFingerprint') AS protocolFingerprint,json_extract(document,'$.status') AS status,json_extract(document,'$.createdAt') AS createdAt FROM three_arm_runs ORDER BY rowid");
  const mathResponses = existing.has('quiz_results') ? rows("SELECT q.id,q.user_id,q.question_id,q.phase,q.question_type FROM quiz_results q JOIN three_arm_runs r ON r.id=q.user_id WHERE q.question_type='short_answer' AND q.phase IN ('pre','post') AND coalesce(json_extract(r.document,'$.status'),'active')<>'withdrawn' ORDER BY q.rowid") : [];
  const finalSurveys = rows("SELECT run_id FROM three_arm_records WHERE kind='survey' AND slot='final' ORDER BY rowid");
  // Only frozen protocols that actually administered these items enter grading.
  // r26 pilotOnlySurveys are deliberately not a source for ordinary study runs.
  const scenarioResponses = rows("SELECT s.run_id AS runId,json_extract(q.value,'$.id') AS itemId FROM three_arm_records s JOIN three_arm_runs r ON r.id=s.run_id JOIN three_arm_protocols p ON p.id=r.study_id JOIN json_each(p.document,'$.instruments.surveys') q WHERE s.kind='survey' AND s.slot='final' AND coalesce(json_extract(r.document,'$.status'),'active')<>'withdrawn' AND json_extract(s.document,'$.instrumentVersion')=json_extract(p.document,'$.measuresVersion') AND json_extract(q.value,'$.id') IN ('scenario_timing','scenario_initiative') ORDER BY s.rowid");
  return { schemaVersion: 'admin-study-catalog-r26', protocol: protocolSummary(currentProtocol), protocols, runs:runs.map(run=>({...run,dataUse:cohorts.forRun(run,teamDatabase)})), mathResponses, finalSurveys, scenarioResponses };
}
module.exports = { build };
