'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createProtocolSourceDigest } = require('./protocol-source-digest');

// Shared across server.js and ops/start-team-test.js so protocol fingerprints
// and team-test build tags stay aligned on the exact student runtime surface.
const PROTOCOL_ENV_KEYS = Object.freeze([
  'PROACTIVE_EXPERIMENT_CHAPTER_ID',
  'PROACTIVE_POLICY_MODE',
  'PROACTIVE_POLICY_VERSION',
  'PROACTIVE_CONTRACT_VERSION',
  'PROACTIVE_ASSIGNMENT_STRATEGY',
  'PROACTIVE_ASSIGNMENT_VERSION',
  'PROACTIVE_ASSIGNMENT_SALT',
  'PROACTIVE_PARTICIPATION_MODE',
  'PROACTIVE_CONSENT_VERSION',
  'PROACTIVE_CONSENT_NOTICE_URL',
  'PROACTIVE_EXPERIMENT_COHORT',
  'PROACTIVE_EXPERIMENT_ARMS',
  'PROACTIVE_DISPLAY_ARMS',
  'PROACTIVE_ARM_PROFILES_JSON',
  'PROACTIVE_PUBLIC_CHAPTER_ONLY',
  'PROACTIVE_ADAPTER_VERSION',
  'PROACTIVE_OUTCOME_INSTRUMENT_VERSION',
  'PROACTIVE_DECISION_TTL_MS',
  'PROACTIVE_RETENTION_DELAY_HOURS',
  'PROACTIVE_RETENTION_CLOSE_HOURS',
  'PROACTIVE_RETENTION_REMINDER_HOURS',
  'PROACTIVE_GLOBAL_PREFERENCE_CONTROL',
  'PROACTIVE_HELP_NEED_THRESHOLD',
  'PROACTIVE_INTERRUPTIBILITY_THRESHOLD',
  'PROACTIVE_UNCERTAINTY_THRESHOLD',
  'RESEARCH_CONTROLS_ENABLED',
  'RESEARCH_CONTROLS_DEMO',
  'MAIN_LEARNING_PROTOCOL_FILE',
  'LLM_PROVIDER',
  'OPENAI_COMPATIBLE_MODEL',
  'OPENAI_MODEL',
  'INNOSPARK_MODEL',
  'OPENAI_COMPATIBLE_WIRE_API',
  'OPENAI_WIRE_API',
  'OPENAI_COMPATIBLE_BASE_URL',
  'INNOSPARK_BASE_URL',
  'OPENAI_BASE_URL',
  'OPENAI_COMPATIBLE_ENABLE_THINKING',
  'OPENAI_COMPATIBLE_REASONING_EFFORT',
  'LEARNING_ASSISTANT_MODEL',
  'LEARNING_ASSISTANT_DAILY_QUOTA',
  'ASSESSMENT_MODEL',
  'ASSESSMENT_LLM_ENABLED',
  'COACH_NARRATION_MODEL',
  'COACH_NARRATION_LLM_ENABLED',
  'GRADING_LLM_PROVIDER',
  'GRADING_MODEL',
  'GRADING_WIRE_API',
  'GRADING_BASE_URL',
  'GRADING_CONFIG_FILE',
  'GRADING_ENABLE_THINKING',
  'GRADING_CONCURRENCY',
  'GRADING_TIMEOUT_MS',
  'LLM_MAX_CONCURRENT',
  'LLM_MAX_PENDING',
  'LLM_QUEUE_TIMEOUT_MS'
]);

const PROTOCOL_ENV_SECRET_PRESENCE_KEYS = Object.freeze([
  'OPENAI_COMPATIBLE_API_KEY',
  'OPENAI_API_KEY',
  'INNOSPARK_API_KEY',
  'GRADING_API_KEY'
]);

// Student-facing protocol, intervention, courseware, and assessment sources.
// Post-hoc analysis, scoring, and blind-rater admin code live separately in
// lib/analysis-code-version.js and must NOT alter student protocol hashes.
const PROACTIVE_SOURCE_SPECS = Object.freeze([
  ['protocolDependencies', 'lib/protocol-dependencies.js'],
  ['protocolSourceDigestHelper', 'lib/protocol-source-digest.js'],
  ['researchControls', 'lib/research-controls.js'],
  ['supportGoals', 'lib/support-goals.js'],
  ['lectureSupport', 'lib/courseware/lecture-support.js'],
  ['sceneSupportGuidance', 'lib/courseware/scene-support-guidance.js'],
  ['nativeTaskObservation','resources/open-maic/主动探索证据/native-task-observation.js'],
  ['interactiveResponseCheck', 'lib/courseware/interactive-response-check.js'],
  ['interactiveStageGuidance', 'lib/courseware/interactive-stage-guidance.js'],
  ['supportCycle', 'lib/support-cycle.js'],
  ['policyKernel', 'lib/proactive-policy/index.js'],
  ['evidenceAudit', 'lib/proactive-policy/evidence-audit.js'],
  ['naturalBoundary', 'lib/support-boundary.js'],
  ['classroomOpportunities', 'lib/proactive-policy/classroom-opportunities.js'],
  ['proactiveTiming','app/shared/proactive-timing.js'],
  ['seededOptionOrder','app/shared/seeded-option-order.js'],
  ['coursewareOptionOrder','app/shared/courseware-option-order.js'],
  ['dwellEvidence','lib/proactive-policy/dwell-evidence.js'],
  ['coursewareMicroActivity','app/main/courseware-micro-activity.js'],
  ['classroomOpportunityRules', 'lib/proactive-policy/classroom-opportunity-rules.js'],
  ['coreLearningTask', 'app/shared/core-learning-task.js'],
  ['classroomAssistantActions', 'lib/agent-assistance-actions.js'],
  ['interventionResolution', 'lib/proactive-policy/intervention-resolution.js'],
  ['formativeScaffoldsR37', 'lib/courseware/quiz-scaffolds-r37.js'],
  ['functionsLimitsAdapterR37', 'lib/proactive-policy/adapters/functions-limits-r37.js'],
  ['functionsLimitsAdapterR50', 'lib/proactive-policy/adapters/functions-limits-r50.js'],
  ['functionsLimitsAdapterR52', 'lib/proactive-policy/adapters/functions-limits-r52.js'],
  ['functionsLimitsChecksR52', 'lib/assessments/functions-limits-checks-r52.js'],
  ['stagePractice', 'lib/assessments/functions-limits-stage-checks.js'],
  ['stageExamples', 'app/shared/stage-examples.js'],
  ['classroomNarration', 'app/shared/classroom-narration.js', 'lib/courseware/classroom-audio.js'],
  ['functionsLimitsMathR52', 'lib/assessments/functions-limits-r52.js'],
  ['functionsLimitsDelayedR52', 'lib/assessments/functions-limits-delayed-r52.js'],
  ['functionsLimitsDelayedR65', 'lib/assessments/functions-limits-delayed-r65.js'],
  ['regulationTransferR53', 'lib/assessments/regulation-transfer-r53.js'],
  ['regulationTransferR54', 'lib/assessments/regulation-transfer-r54.js'],
  ['regulationTransferR55', 'lib/assessments/regulation-transfer-r55.js'],
  ['regulationTransferR65', 'lib/assessments/regulation-transfer-r65.js'],
  ['regulationTransferR52', 'lib/assessments/regulation-transfer-r52.js'],
  ['coreAdvancedChallengeShared', 'app/shared/core-advanced-challenge.js'],
  ['practiceGraphs', 'app/shared/practice-graphs.js'],
  ['coreAdvancedChallengeClient', 'app/main/core-advanced-challenge.js'],
  ['coreLearningActivityClient', 'app/main/core-learning-activity.js'],
  ['learningWorkspaceClient', 'app/main/learning-workspace.js'],
  ['learningWorkspaceStyle', 'app/main/learning-workspace.css'],
  ['supportCycleClient', 'app/main/support-cycle.js'],
  ['threeArmMeasuresR41', 'lib/assessments/three-arm-measures-r41.js'],
  ['threeArmMeasuresR42', 'lib/assessments/three-arm-measures-r42.js'],
  ['threeArmMeasuresR43', 'lib/assessments/three-arm-measures-r43.js'],
  ['threeArmMeasuresR44', 'lib/assessments/three-arm-measures-r44.js'],
  ['proactiveCandidateClient', 'app/main/proactive-learning.js'],
  ['evidenceServer', 'server.js'],
  ['regulationTransferSession', 'lib/regulation-transfer-session.js'],
  ['firstSessionBudget', 'lib/first-session-budget.js'],
  ['quizSnapshotReconciliation', 'lib/quiz-reconciliation.js'],
  ['courseAssessmentScoring', 'lib/course-assessment.js'],
  ['quizQuestionOrder', 'lib/quiz-question-order.js'],
  ['databaseLifecycle', 'db.js'],
  ['proSupplementIntegrity', 'lib/courseware/pro-supplement-integrity-r11.js'],
  ['exposureMeasurement', 'app/main/proactive-exposure.js'],
  ['lifecycle', 'lib/proactive-policy/lifecycle.js'],
  ['representationChoice', 'lib/proactive-policy/representation-choice.js'],
  ['checkBank', 'lib/proactive-policy/adapters/functions-limits-check-bank.js'],
  ['proactivity', 'lib/proactive-policy/proactivity.js'],
  ['adapter', 'lib/proactive-policy/adapters/v14-c3.js'],
  ['verificationBank', 'lib/proactive-policy/adapters/v14-c3-verification-v3.js'],
  ['verificationBankV2', 'lib/proactive-policy/adapters/v14-c3-verification-v2.js'],
  ['outcomeInstrument', 'lib/proactive-outcomes/v14-c3.js'],
  ['outcomeArchiveV2', 'lib/proactive-outcomes/archive/v14-c3-v2.js'],
  ['outcomeArchiveV3', 'lib/proactive-outcomes/archive/v14-c3-v3.js'],
  ['outcomeFigureGenerator', 'ops/build-outcome-figures-r3.js'],
  ['studentRenderer', 'app/main/knowledge-assistant.js'],
  ['threeArmStudy', 'lib/three-arm-study.js'],
  [
    'threeArmMeasures',
    'lib/assessments/functions-limits-r32.js',
    'lib/assessments/three-arm-measures-r32.js',
    'lib/assessments/three-arm-measures-r33.js',
    'lib/assessments/regulation-transfer-r32.js',
    'lib/assessments/three-arm-measures-r31.js',
    'lib/assessments/regulation-transfer-r31.js',
    'lib/assessments/regulation-transfer-r31-content.json',
    'lib/assessments/three-arm-measures-r29.js',
    'lib/assessments/regulation-transfer-r29.js',
    'lib/assessments/regulation-transfer-r29-content.json',
    'lib/assessments/three-arm-measures-r26.js',
    'lib/assessments/three-arm-measures-r28.js',
    'lib/assessments/regulation-transfer-r28.js',
    'lib/assessments/regulation-transfer-r28-content.json'
  ],
  ['threeArmMeasuresRegistry', 'lib/assessments/three-arm-measures-registry.js'],
  ['threeArmMeasuresR40', 'lib/assessments/three-arm-measures-r40.js'],
  ['threeArmStudentFlow', 'app/main/three-arm-study.js'],
  ['supportSurface', 'app/main/proactive-surface.js'],
  ['supportSurfaceStyle', 'app/main/proactive-hud.css'],
  ['courseStructure', 'app/main/core.js'],
  ['coursewareBridge', 'app/main/courseware-bridge.js'],
  ['coursewareContext', 'app/main/courseware-context.js'],
  ['coursewareEvidenceClient', 'app/main/courseware-learning-evidence.js'],
  ['spaceSceneStatus', 'app/main/courseware-space-status.js'],
  ['conceptExploration', 'resources/open-maic/主动探索证据/exploration-model.js'],
  ['conceptExplorationUI', 'resources/open-maic/主动探索证据/exploration-runtime.js'],
  ['freeExploration', 'resources/open-maic/主动探索证据/free-exploration.js'],
  ['freeExplorationUI', 'resources/open-maic/主动探索证据/free-exploration-runtime.js'],
  ['coursewareInlineSupport', 'app/main/courseware-inline-support.js'],
  ['coursewareTaskSupport', 'app/main/courseware-task-support.js'],
  ['taskSupport', 'app/main/task-support.js'],
  ['learnerMemory', 'lib/learner-memory.js'],
  ['researchFeedback', 'lib/research-feedback.js'],
  ['agentRuntime', 'lib/proactive-agent-runtime.js'],
  ['behaviorFeatures', 'lib/proactive-policy/behavior-features.js'],
  ['designSpaceProjection', 'lib/proactive-policy/design-space.js'],
  ['studentSignalClient', 'app/main/proactive-learning.js'],
  ['reactiveAssistant', 'lib/learning-assistant.js'],
  ['assistantPrompt', 'lib/assistant-prompt-r17.js'],
  ['assistantMathCheck', 'lib/assistant-math-check-r18.js'],
  ['conversationContext', 'lib/conversation-context.js'],
  ['pathCoach', 'lib/agentic-coach.js'],
  ['gradingAgent', 'lib/agents/grading.js'],
  ['assessmentAgent', 'lib/agents/assessment.js'],
  ['assessmentFeedback', 'lib/assessments/v14-c3-feedback-r1.js'],
  ['supportActivity', 'lib/support-activity.js'],
  ['functionsLimitsAssessment', 'lib/assessments/functions-limits-r10.js'],
  ['functionsLimitsAssessmentR11', 'lib/assessments/functions-limits-r11.js'],
  ['functionsLimitsAssessmentRegistry', 'lib/assessments/functions-limits-registry.js'],
  ['functionsLimitsDelayedR11', 'lib/assessments/functions-limits-delayed-r11.js'],
  ['functionsLimitsR12', 'lib/assessments/functions-limits-r12.js'],
  ['functionsLimitsDelayedR12', 'lib/assessments/functions-limits-delayed-r12.js'],
  ['functionsLimitsProbesR12', 'lib/assessments/functions-limits-probes-r12.js'],
  ['functionsLimitsR13', 'lib/assessments/functions-limits-r13.js'],
  ['functionsLimitsProbesR13', 'lib/assessments/functions-limits-probes-r13.js'],
  ['functionsLimitsFiguresR13', 'lib/assessments/assessment-figures-r13.js'],
  ['functionsLimitsOutcomesR11', 'lib/proactive-outcomes/functions-limits-r11.js'],
  ['functionsLimitsOutcomesR12', 'lib/proactive-outcomes/functions-limits-r12.js'],
  ['functionsLimitsAdapterR12', 'lib/proactive-policy/adapters/functions-limits-r12.js'],
  ['functionsLimitsAdapterR13', 'lib/proactive-policy/adapters/functions-limits-r13.js'],
  ['functionsLimitsAdapterR16', 'lib/proactive-policy/adapters/functions-limits-r16.js'],
  ['functionsLimitsTargetedChecksR16', 'lib/assessments/functions-limits-targeted-checks-r16.js'],
  ['functionsLimitsFiguresR11', 'lib/assessments/assessment-figures-r11.js'],
  ['functionsLimitsAdapterR11', 'lib/proactive-policy/adapters/functions-limits-r11.js'],
  ['functionsLimitsProbesR6', 'lib/assessments/functions-limits-probes-r10.js'],
  ['functionsLimitsDelayedR6', 'lib/assessments/functions-limits-delayed-r10.js'],
  ['functionsLimitsMathR6', 'lib/courseware/functions-limits-r10/native-model.js'],
  ['functionsLimitsEvidenceR6', 'lib/courseware/functions-limits-r10/native-runtime.js'],
  ['functionsLimitsSupportsR6', 'lib/courseware/functions-limits-r10/supports.js'],
  ['functionsLimitsAssessmentArchive', 'lib/assessments/functions-limits-r1.js'],
  ['functionsLimitsAdapter', 'lib/proactive-policy/adapters/functions-limits-r10.js'],
  ['functionsLimitsAdapterArchive', 'lib/proactive-policy/adapters/functions-limits.js'],
  ['functionsLimitsOutcomes', 'lib/proactive-outcomes/functions-limits-r10.js'],
  ['functionsLimitsTransfer', 'lib/assessments/functions-limits-transfer-r4.js'],
  ['functionsLimitsFormative', 'lib/assessments/functions-limits-formative-review.js'],
  ['functionsLimitsCheckVariants', 'lib/proactive-policy/adapters/functions-limits-check-bank.js'],
  ['functionsLimitsRetention', 'lib/assessments/functions-limits-retention-r3.js'],
  ['functionsLimitsRetentionArchive', 'lib/assessments/functions-limits-retention-r2.js'],
  ['textbookReadings', 'app/main/textbook-reading.js'],
  ['functionsLimitsTasks', 'data/functions-limits-courseware-contracts.json'],
  ['modelTransport', 'lib/llm.js'],
  ['modelScheduler', 'lib/model-scheduler.js'],
  ['modelOutageProtection', 'lib/model-circuit-breaker.js'],
  ['databaseReads', 'db.js'],
  ['formativeScaffoldsR16', 'lib/courseware/quiz-scaffolds-r16.js']
]);

const THREE_ARM_MANIFEST_STATIC_FILES = Object.freeze([
  'lib/protocol-dependencies.js',
  'lib/protocol-source-digest.js',
  'lib/assessments/regulation-transfer-r34.js',
  'assets/assessment/functions-limits-r34/sensor.png',
  'lib/proactive-policy/adapters/functions-limits-r34.js',
  'lib/assessments/functions-limits-checks-r34.js',
  'lib/proactive-outcomes/functions-limits-r34.js',
  'lib/proactive-outcomes/compact-outcome-adapter.js',
  'lib/assessments/functions-limits-delayed-r34.js',
  'lib/assessments/functions-limits-r34.js',
  'lib/assessments/functions-limits-r34-edits.json',
  'lib/assessments/assessment-figures-r34.json',
  'lib/assessments/three-arm-measures-r34.js',
  'lib/proactive-outcomes/functions-limits-r31.js',
  'lib/assessments/functions-limits-r31.js',
  'lib/assessments/functions-limits-delayed-r31.js',
  'lib/assessments/functions-limits-r32.js',
  'lib/assessments/three-arm-measures-r32.js',
  'lib/assessments/three-arm-measures-r33.js',
  'lib/assessments/regulation-transfer-r32.js',
  'lib/assessments/three-arm-measures-r31.js',
  'lib/assessments/regulation-transfer-r31.js',
  'lib/assessments/regulation-transfer-r31-content.json',
  'app/shared/review-evidence.js',
  'lib/assessments/functions-limits-r29.js',
  'lib/assessments/functions-limits-delayed-r29.js',
  'lib/proactive-outcomes/functions-limits-r29.js',
  'lib/assessments/three-arm-measures-r29.js',
  'lib/assessments/regulation-transfer-r29.js',
  'lib/assessments/regulation-transfer-r29-content.json',
  'data/multi-scene-learning-route.json',
  'assets/learning-runtime.json',
  'assets/learning-runtime.js',
  'assets/learning-runtime.css',
  'app/shared/study-stages.js',
  'app/shared/learner-preferences.js',
  'lib/learner-preferences.js',
  'lib/three-arm-study.js',
  'lib/study-consent.js',
  'lib/assessments/functions-limits-r14.js',
  'lib/assessments/functions-limits-r28.js',
  'lib/assessments/functions-limits-delayed-r28.js',
  'lib/proactive-outcomes/functions-limits-r28.js',
  'lib/assessments/three-arm-design-v1.js',
  'lib/assessments/three-arm-measures-registry.js',
  'lib/assessments/three-arm-measures-r26.js',
  'lib/assessments/three-arm-measures-r28.js',
  'lib/assessments/regulation-transfer-r28.js',
  'lib/assessments/regulation-transfer-r28-content.json',
  'lib/first-session-budget.js',
  'lib/support-history.js',
  'lib/support-spec.js',
  'lib/assessments/functions-limits-registry.js',
  'lib/assessments/functions-limits-r11.js',
  'lib/assessments/functions-limits-delayed-r11.js',
  'lib/assessments/functions-limits-r12.js',
  'lib/assessments/functions-limits-delayed-r12.js',
  'lib/assessments/functions-limits-probes-r12.js',
  'lib/assessments/functions-limits-r13.js',
  'lib/assessments/functions-limits-probes-r13.js',
  'lib/assessments/assessment-figures-r13.js',
  'lib/proactive-outcomes/functions-limits-r12.js',
  'lib/proactive-policy/adapters/functions-limits-r12.js',
  'lib/proactive-policy/adapters/functions-limits-r13.js',
  'lib/assessments/regulation-transfer-r11.js',
  'lib/assessments/three-arm-measures-r39.js',
  'lib/assessments/three-arm-measures-r40.js',
  'lib/assessments/three-arm-measures-r41.js',
  'lib/assessments/three-arm-measures-r42.js',
  'lib/assessments/three-arm-measures-r43.js',
  'lib/assessments/three-arm-measures-r44.js',
  'lib/assessments/three-arm-measures-r38.js',
  'lib/assessments/three-arm-measures-r37.js',
  'lib/courseware/quiz-scaffolds-r37.js',
  'lib/proactive-policy/adapters/functions-limits-r37.js',
  'lib/assessments/functions-limits-checks-r37.js',
  'lib/assessments/functions-limits-reading-r37.js',
  'lib/assessment-option-order.js',
  'lib/assessments/functions-limits-r37.js',
  'lib/assessments/functions-limits-r52.js',
  'lib/assessments/assessment-figures-r37.js',
  'lib/assessments/regulation-transfer-r37.js',
  'lib/assessments/regulation-transfer-r38.js',
  'lib/assessments/regulation-transfer-r48.js',
  'lib/assessments/regulation-transfer-r49.js',
  'lib/assessments/regulation-transfer-r50.js',
  'lib/assessments/regulation-transfer-r51.js',
  'lib/assessments/regulation-transfer-r52.js',
  'lib/assessments/regulation-transfer-r53.js',
  'lib/assessments/regulation-transfer-r54.js',
  'lib/assessments/regulation-transfer-r55.js',
  'lib/assessments/regulation-transfer-r65.js',
  'lib/assessments/functions-limits-delayed-r50.js',
  'lib/assessments/functions-limits-delayed-r52.js',
  'lib/assessments/functions-limits-delayed-r65.js',
  'lib/proactive-outcomes/functions-limits-r50.js',
  'lib/proactive-outcomes/functions-limits-r52.js',
  'lib/proactive-outcomes/functions-limits-r65.js',
  'lib/assessments/three-arm-measures-r50.js',
  'lib/assessments/three-arm-measures-r51.js',
  'lib/assessments/three-arm-measures-r54.js',
  'lib/assessments/three-arm-measures-r55.js',
  'lib/assessments/functions-limits-checks-r50.js',
  'lib/assessments/functions-limits-checks-r52.js',
  'lib/assessments/functions-limits-stage-checks.js',
  'app/shared/stage-examples.js',
  'lib/proactive-policy/adapters/functions-limits-r50.js',
  'lib/proactive-policy/adapters/functions-limits-r52.js',
  'lib/assessments/functions-limits-r35.js',
  'lib/assessments/three-arm-measures-r35.js',
  'lib/assessments/three-arm-measures-r36.js',
  'lib/assessments/regulation-transfer-r36.js',
  'app/shared/core-learning-task.js',
  'app/shared/core-advanced-challenge.js',
  'app/shared/practice-graphs.js',
  'app/main/core-learning-activity.js',
  'app/main/core-learning-activity.css',
  'app/main/core-advanced-challenge.js',
  'app/main/agentic-path.js',
  'app/main/three-arm-study.js',
  'lib/proactive-policy/intervention-resolution.js',
  'lib/proactive-policy/lifecycle.js',
  'app/main/learning-workspace.js',
  'app/main/learning-workspace.css',
  'app/main/support-cycle.js'
]);

function parseEnvFile(root = process.cwd()) {
  const out = {};
  const envPath = path.join(path.resolve(root), '.env');
  if (!fs.existsSync(envPath)) return out;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    const first = val.charCodeAt(0);
    const last = val.charCodeAt(val.length - 1);
    if (val.length >= 2 && first === last && (first === 34 || first === 39)) val = val.slice(1, -1);
    if (key) out[key] = val;
  }
  return out;
}

function loadEnvIntoProcess(root = process.cwd()) {
  try {
    const parsed = parseEnvFile(root);
    for (const [key, val] of Object.entries(parsed)) {
      if (process.env[key] === undefined) process.env[key] = val;
    }
  } catch (error) {
    console.warn('.env load skipped:', error.message);
  }
}

function buildProactiveSourceDigests(protocolSourceDigest) {
  return Object.fromEntries(
    PROACTIVE_SOURCE_SPECS.map(([key, ...paths]) => [key, protocolSourceDigest(...paths)])
  );
}

function collectThreeArmManifestFiles(root, { route, mathFigurePaths = [], proSupplementAssets = null } = {}) {
  const resolvedRoot = path.resolve(root);
  const parsedRoute = route || JSON.parse(
    fs.readFileSync(path.join(resolvedRoot, 'data/multi-scene-learning-route.json'), 'utf8')
  );
  const content = (parsedRoute.chapters.find((c) => c.id === 'V14-C1')?.modules || [])
    .flatMap((m) => m.knowledgePoints || [])
    .flatMap((p) => p.resourceCandidates || [])
    .map((r) => (r.root && r.file ? `resources/${r.root}/${r.file}` : r.path || r.src))
    .filter(Boolean);
  const audio = require('./courseware/classroom-audio').catalog(resolvedRoot, parsedRoute);
  const files = [
    ...THREE_ARM_MANIFEST_STATIC_FILES,
    'app/shared/classroom-narration.js',
    'lib/courseware/classroom-audio.js',
    ...audio.files,
    ...mathFigurePaths,
    ...content,
    ...(proSupplementAssets ? [proSupplementAssets.manifestPath, ...Object.keys(proSupplementAssets.files || {})] : [])
  ];
  return [...new Set(files)];
}

function computeTeamTestBuildDigest(root = process.cwd(), env = process.env) {
  const resolvedRoot = path.resolve(root);
  const routeFile = 'data/multi-scene-learning-route.json';
  const route = JSON.parse(fs.readFileSync(path.join(resolvedRoot, routeFile), 'utf8'));
  const chapter = route.chapters.find((c) => c.id === 'V14-C1');
  const slideHtmlFiles = (chapter?.modules || []).flatMap((m) =>
    (m.knowledgePoints || []).flatMap((p) => (p.slide?.pages || []).map((page) => page.authoredHtml).filter(Boolean))
  );
  const mathInstruments = require('./assessments/functions-limits-registry');
  const proSupplementAssets = require('./courseware/pro-supplement-integrity-r11').verify(resolvedRoot);
  const proactiveFiles = PROACTIVE_SOURCE_SPECS.flatMap(([, ...paths]) => paths);
  const manifestFiles = collectThreeArmManifestFiles(resolvedRoot, {
    route,
    mathFigurePaths: mathInstruments.figurePaths,
    proSupplementAssets
  });
  const allFiles = [...new Set([
    ...proactiveFiles,
    ...manifestFiles,
    routeFile,
    ...slideHtmlFiles
  ])].sort();

  const digestFn = createProtocolSourceDigest(resolvedRoot);
  const hash = crypto.createHash('sha256');
  for (const relPath of allFiles) {
    hash.update(JSON.stringify([relPath, digestFn(relPath)]));
  }
  for (const key of PROTOCOL_ENV_KEYS) {
    hash.update(JSON.stringify([key, env[key] ?? '']));
  }
  for (const key of PROTOCOL_ENV_SECRET_PRESENCE_KEYS) {
    hash.update(JSON.stringify(['secret_present:' + key, Boolean(String(env[key] || '').trim())]));
  }
  const proactivePolicy = require('./proactive-policy');
  const {
    mode: _runtimeMode,
    experimentId: _runtimeExperimentId,
    assignmentReady: _assignmentReady,
    activationReady: _activationReady,
    ...frozenPolicy
  } = proactivePolicy.adminConfig(proactivePolicy.configFromEnv(env));
  hash.update(JSON.stringify(['resolvedPolicy', frozenPolicy]));
  return hash.digest('hex');
}

module.exports = {
  PROTOCOL_ENV_KEYS,
  PROACTIVE_SOURCE_SPECS,
  THREE_ARM_MANIFEST_STATIC_FILES,
  parseEnvFile,
  loadEnvIntoProcess,
  buildProactiveSourceDigests,
  collectThreeArmManifestFiles,
  computeTeamTestBuildDigest
};
