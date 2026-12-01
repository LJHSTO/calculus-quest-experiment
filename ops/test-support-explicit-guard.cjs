'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Exercise the actual guard passed to the support-cycle store without
// booting a server, touching a live database, or calling a real model.
const source = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
const start = source.indexOf('guard:()=>{\n              const fresh=supportCycles.current(user,scope,generation), explicit=explicitRequest;');
const end = source.indexOf(',\n            memory:', start);
assert(start >= 0 && end > start, 'Support guard not found');
const expression = `({${source.slice(start, end)}}).guard`;

function fixture(explicitRequest) {
  let scans = 0;
  const flags = {
    snapshot: 'point', revision: 3, generation: 1, protected: false,
    checkActive: false, mode: 'active', runtime: 'running',
    participation: 'enrolled', studentPreference: 'on', remaining: 1,
    boundary: false, token: 'boundary-1'
  };
  const context = vm.createContext({
    user: 'synthetic', scope: 'point', generation: 1, resolved: {},
    body: { sceneType: 'slide', action: 'advance' }, explicitRequest,
    profile: { proactivity: 'proactive' }, automaticBudgetReserved: false,
    supportCycles: { current: () => ({ id: 'cycle-1', need: { source: 'student_confirmed' } }), protects: () => flags.checkActive },
    protectedNow: () => flags.protected,
    proactiveEvidenceForRequest: () => { scans++; return { boundaryToken: flags.token, naturalBoundary: flags.boundary }; },
    db: { getLearningSnapshotState: () => ({ snapshot: { data: JSON.stringify({ currentUnitId: flags.snapshot }) } }), currentLearningGeneration: () => flags.generation },
    researchControlStore: { read: () => ({ revision: flags.revision }) },
    proactiveStudyConfig: { get mode() { return flags.mode; } },
    proactiveExperimentRuntime: () => ({ status: flags.runtime }),
    proactiveStudentPreference: () => flags.studentPreference,
    proactiveParticipationForUser: () => ({ status: flags.participation }),
    proactiveInterventionBudgetInfo: () => ({ remaining: flags.remaining }),
    nowIso: () => '2026-11-28T12:00:00.000Z', parseStoredJson: JSON.parse
  });
  const guard = vm.runInContext(expression, context);
  return { guard, flags, scans: () => scans };
}

const explicit = fixture(true);
const first = explicit.guard();
assert.equal(first.boundaryToken, 'explicit:cycle-1');
assert.equal(first.boundary, true);
assert.equal(first.contextKey, 'point');
assert.equal(first.profileRevision, 3);
// The guard still sees the latest independent-task, context and protocol
// state after generation; it simply does not compute unused lesson evidence.
Object.assign(explicit.flags, { snapshot: 'next-point', revision: 4, checkActive: true, participation: 'withdrawn' });
const next = explicit.guard();
assert.equal(next.contextKey, 'next-point');
assert.equal(next.profileRevision, 4);
assert.equal(next.protected, true);
assert.equal(next.disabled, true);
assert.equal(explicit.scans(), 0);

const automatic = fixture(false);
assert.equal(automatic.guard().boundary, false);
assert.equal(automatic.scans(), 1);
Object.assign(automatic.flags, { boundary: true, token: 'boundary-2', remaining: 0, studentPreference: 'off' });
const updated = automatic.guard();
assert.equal(updated.boundary, true);
assert.equal(updated.boundaryToken, 'boundary-2');
assert.equal(updated.occupied, true);
assert.equal(updated.disabled, true);
assert.equal(automatic.scans(), 2, 'Automatic intervention must reevaluate current evidence before and after generation');
console.log('PASS explicit support avoids unused evidence scans; automatic boundaries and current context guards remain intact');
