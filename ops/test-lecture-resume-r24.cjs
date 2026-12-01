'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const core = fs.readFileSync(path.join(root, 'app/main/core.js'), 'utf8');
const workspace = fs.readFileSync(path.join(root, 'app/main/learning-workspace.js'), 'utf8');
const cursor = core.slice(core.indexOf('function learningUiCursorContext('), core.indexOf('function learningSnapshot()'));
const readiness = workspace.slice(workspace.indexOf('  function lectureReadiness('), workspace.indexOf('\n  function ', workspace.indexOf('  function lectureReadiness(') + 1));
assert(cursor && readiness);
const storage = new Map();
const slide = { lectureVersion: 'lecture-r24', pages: [{ id: 'one' }, { id: 'two' }] };
const unit = { id: 'lesson', type: 'knowledge', scene: { content: { knowledgePoint: { slide } } } };
const host = { dataset: { openmaicPage: '1', openmaicState: 'loading' }, getClientRects: () => [{}] };
const fixture = {
  state: { participant: { participantId: 'learner' }, analytics: {}, completed: [] },
  currentUnitId: 'lesson', learningSnapshotReady: true, learningSnapshotGeneration: 1,
  learningSnapshotRevision: 0, learningSurfaceRestoreFor: () => null, coreLearningTaskEnabled: () => false,
  StudyEntry: {}, ThreeArmStudyUI: { run: { id: 'run' } }, OperationGuide: { active: false },
  KnowledgeAssistant: { designSpaceSnapshot: () => ({ loaded: true }) },
  getUnit: () => unit, isSignedIn: () => true, knowledgeInteractionTypes: () => [{ id: 'mindMap' }],
  canvasMode: 'slide', $: () => host, saveState() {},
  localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) }
};
fixture.window = fixture; fixture.global = fixture;
vm.createContext(fixture); vm.runInContext(cursor + readiness, fixture);
assert.equal(fixture.lectureReadiness().ready, false, '新学员不能跳过讲解页');
host.dataset.openmaicState = 'ready';
assert.equal(fixture.lectureReadiness().ready, false, '只看第1页不能进入互动');
host.dataset.openmaicPage = '2';
assert.equal(fixture.lectureReadiness().ready, true);
assert.equal(fixture.readLearningUiCursor().lecturePagesSeen.pages.join(','), '1,2');
fixture.rememberLearningUiCursor({ surface: 'interactive', sceneType: 'mindMap' });

// Simulate reloading before the server received the second-page observation.
fixture.state.analytics.interactionEvidence.lesson.lecturePagesSeen.pages = [1];
host.dataset.openmaicPage = '1'; host.dataset.openmaicState = 'loading'; fixture.canvasMode = 'interactive';
assert.equal(fixture.lectureReadiness().ready, true, '同一身份与课程版本的已看页支持快速刷新恢复');
assert.equal(fixture.readLearningUiCursor().surface, 'interactive');
assert.deepEqual(fixture.state.completed, [], '呈现恢复不生成课程完成证据');

slide.lectureVersion = 'lecture-r25';
assert.equal(fixture.lectureReadiness().ready, false, '改版讲解仍须阅读新内容');
slide.lectureVersion = 'lecture-r24'; fixture.learningSnapshotGeneration = 2;
assert.equal(fixture.lectureReadiness().ready, false, '重新开始实验不得沿用旧代际记录');
fixture.learningSnapshotGeneration = 1; fixture.state.participant.participantId = 'other';
fixture.state.analytics = {};
assert.equal(fixture.lectureReadiness().ready, false, '另一账号不得沿用已看页');
fixture.state.participant.participantId = 'learner'; fixture.ThreeArmStudyUI.run.id = 'other-run';
assert.equal(fixture.lectureReadiness().ready, false, '另一实验不得沿用已看页');
fixture.ThreeArmStudyUI.run.id = 'run';
const key = fixture.learningUiCursorContext().key, stored = JSON.parse(storage.get(key));
stored.lecturePagesSeen.pages = [0, 3, -1, 1.5, '2']; storage.set(key, JSON.stringify(stored));
assert.equal(fixture.lectureReadiness().ready, false, '无效页码不能满足阅读门槛');
console.log('r24讲解恢复回归通过：快速刷新保留已显示页，新学员/改版/换账号/实验/代际仍执行阅读门槛。');
