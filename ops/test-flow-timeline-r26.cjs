'use strict';
const assert = require('node:assert/strict');
const registry = require('../lib/assessments/functions-limits-registry');
const measures = require('../lib/assessments/three-arm-measures-registry').current();
const stages = require('../app/shared/study-stages');
const catalogue = require('../lib/flow-test-materials').build({ route: registry.routeFor(require('../data/multi-scene-learning-route.json')), protocol: { fingerprint: 'synthetic-timeline' } });
const sections = Object.fromEntries(catalogue.sections.map(s => [s.id, s]));
assert.deepEqual(catalogue.timeline.map(s => s.id), ['prepare','stage1','midpoint','stage2','close','delayed']);
assert.deepEqual(catalogue.timeline.find(s => s.id === 'stage1').pointIds, stages.stages[0].points);
assert.deepEqual(catalogue.timeline.find(s => s.id === 'stage2').pointIds, stages.stages[1].points);
const prepare = ['registration-survey','baseline-survey','form-x','form-y','common-introduction','onboarding-sandbox','onboarding-checks','orientation-survey'];
assert.deepEqual(catalogue.timeline[0].sections, prepare);
assert.deepEqual(catalogue.sections.slice(0,prepare.length).map(s => s.id), prepare);
for (const id of ['stage1','stage2']) {
  const pointIds = catalogue.timeline.find(s => s.id === id).pointIds;
  assert.equal(sections.formative.items.filter(q => pointIds.includes(q.knowledgePointId)).length, 6);
}
for (const q of measures.surveys) {
  const matches = catalogue.sections.filter(s => s.researchUse === 'current').flatMap(s => s.items).filter(item => item.id === q.id);
  assert.equal(matches.length, 1, q.id + ' must have one canonical material entry');
  assert.equal(matches[0].reviewPurpose, q.purpose || q.construct);
  assert.equal(matches[0].reviewTime, q.stageLabel || q.time);
  assert.equal(matches[0].reviewGroup, q.appliesTo.join(' '));
}
for (const arm of ['A','B','C']) assert.equal(catalogue.counts.finalSurveyByArm[arm], measures.surveys.filter(q => q.time === '即时后测后' && q.appliesTo.includes(arm)).length);
assert.deepEqual((sections['pilot-survey']?.items || []).map(q => q.id), measures.pilotOnlySurveys.map(q => q.id));
assert.equal(sections['common-introduction'].items.length, measures.commonFeatureIntroduction.length);
assert.equal(sections['onboarding-checks'].items.length, measures.onboardingChecks.length);
for (const stage of catalogue.timeline.filter(s => s.id !== 'pilot')) {
  for (const id of stage.sections) assert.equal(sections[id].researchUse, 'current');
  assert(!stage.sections.includes('pilot-survey'));
}
assert(!sections['final-survey'].items.some(q => q.id.startsWith('scenario_')));
assert(sections['final-survey'].items.some(q => q.id === 'mc_configuration_permission'));
assert.equal(catalogue.counts.currentMathItems, 37);
assert.equal(catalogue.counts.supportCheckItems, 172);
console.log(JSON.stringify({ passed: true, phases: catalogue.timeline.length, formalSurveyDefinitions: measures.surveys.length, finalByArm: catalogue.counts.finalSurveyByArm, pilotOnly: (sections['pilot-survey']?.items || []).length, noDuplicateSurveyDefinitions: true }));
