// DOM references, storage, API helpers, and course loading.
const els = {
  metricChapters: document.querySelector("#metric-chapters"),
  metricScenes: document.querySelector("#metric-scenes"),
  metricGlm: document.querySelector("#metric-glm"),
  metricHtml: document.querySelector("#metric-html"),
  metricAudio: document.querySelector("#metric-audio"),
  chapterList: document.querySelector("#chapter-list"),
  lessonList: document.querySelector("#lesson-list"),
  chapterTitle: document.querySelector("#chapter-title"),
  lessonType: document.querySelector("#lesson-type"),
  lessonTitle: document.querySelector("#lesson-title"),
  lessonSummary: document.querySelector("#lesson-summary"),
  lessonPlayer: document.querySelector("#lesson-player"),
  completeLesson: document.querySelector("#complete-lesson"),
  fullscreenPlayer: document.querySelector("#fullscreen-player"),
  authGate: document.querySelector("#auth-gate"),
  loginForm: document.querySelector("#login-form"),
  loginTitle: document.querySelector("#login-title"),
  loginCopy: document.querySelector("#login-copy"),
  loginIdentifier: document.querySelector("#login-identifier"),
  nickname: document.querySelector("#nickname"),
  email: document.querySelector("#email"),
  loginPassword: document.querySelector("#login-password"),
  registerInvite: document.querySelector("#register-invite"),
  registerPassword: document.querySelector("#register-password"),
  registerPasswordConfirm: document.querySelector("#register-password-confirm"),
  loginSubmit: document.querySelector("#login-submit"),
  loginFeedback: document.querySelector("#login-feedback"),
  authStatus: document.querySelector("#auth-status"),
  authSubtitle: document.querySelector("#auth-subtitle"),
  authAction: document.querySelector("#auth-action"),
  userMenu: document.querySelector("#user-menu"),
  authMenuToggle: document.querySelector("#auth-menu-toggle"),
  authMenuPanel: document.querySelector("#auth-menu-panel"),
  authAvatar: document.querySelector("#auth-avatar"),
  authAvatarLarge: document.querySelector("#auth-avatar-large"),
  authMenuName: document.querySelector("#auth-menu-name"),
  authMenuIdentity: document.querySelector("#auth-menu-identity"),
  authLogout: document.querySelector("#auth-logout"),
  profileForm: document.querySelector("#profile-form"),
  profileNickname: document.querySelector("#profile-nickname"),
  profileEmail: document.querySelector("#profile-email"),
  profileEditNote: document.querySelector("#profile-edit-note"),
  profileSave: document.querySelector("#profile-save"),
  profileFeedback: document.querySelector("#profile-feedback"),
  agentBoard: document.querySelector("#agent-board"),
  agenticCoachPanel: document.querySelector("#agentic-coach-panel"),
  resourceGrid: document.querySelector("#resource-grid"),
  libraryCount: document.querySelector("#library-count"),
  completedCount: document.querySelector("#completed-count"),
  progressQuizCount: document.querySelector("#progress-quiz-count"),
  progressActivityCount: document.querySelector("#progress-activity-count"),
  chapterProgress: document.querySelector("#chapter-progress"),
  quizDashboard: document.querySelector("#quiz-dashboard"),
  activityLog: document.querySelector("#activity-log"),
  reflectionNote: document.querySelector("#reflection-note"),
  evaluationBoard: document.querySelector("#evaluation-board"),
  evaluationMetrics: document.querySelector("#evaluation-metrics"),
  evaluationRuns: document.querySelector("#evaluation-runs")
};

let lastRenderedProfileParticipantId = "";
let learningSnapshotGeneration = 0;
let learningSnapshotRevision = 0;
let learningSnapshotReady = false;
let learningSurfaceRestore = null;
let learningSnapshotSyncPaused = false;
let learningSnapshotSyncChain = Promise.resolve();
let learningSnapshotRetryTimer = null;
let learningSnapshotRetryAttempt = 0;
let learningSnapshotSyncError = "";
let authTransitionInProgress = false;
// Bumped on every logout. In-flight async work captures it and refuses to write
// state once it no longer matches.
let logoutGeneration = 0;
const learningEventRequests = new Set();
const learningEventMaxDeliveryAttempts = 3;
const learningEventRetryDelayMs = 750;

function storageKeyFor(participantId) {
  return participantId ? `${STORAGE_KEY}:${participantId}` : STORAGE_KEY;
}

function learningDefaults() {
  return {
    completed: [],
    quizResults: [],
    quizDrafts: {},
    quizDraftRecovery: {},
    learningConflicts: [],
    quizAttempts: {},
    submittedQuizzes: [],
    selectedKnowledgeScenes: {},
    pendingKnowledgeTransition: null,
    knowledgeTransitionChoices: {},
    returnToQuiz: null,
    narrationCollapsed: false,
    logs: [],
    note: "",
    analytics: {
      visitedUnits: {},
      path: [],
      repeats: {},
      skips: []
    },
    currentChapterId: chapters[0]?.id || "V14-C1",
    currentUnitId: "",
    currentView: "home",
    lastLearningContext: null
  ,
    agenticPath: null
  };
}

function learningQuizUnitId(record = {}) {
  return String(record?.unitId || record?.unit_id || "").trim();
}

function learningQuizQuestionRole(record = {}) {
  const explicitRole = String(record?.adaptiveRole || record?.adaptive_role || "").trim().toLowerCase();
  if (explicitRole === "core" || explicitRole === "diagnostic") return explicitRole;
  const questionId = String(record?.questionId || record?.question_id || "").trim();
  if (questionId.endsWith("-check-q1")) return "core";
  if (questionId.endsWith("-check-q2")) return "diagnostic";
  return "";
}

function learningQuizResultIsCorrect(record = {}) {
  return record?.isCorrect === true
    || record?.is_correct === true
    || Number(record?.isCorrect) === 1
    || Number(record?.is_correct) === 1
    || String(record?.status || "").trim().toLowerCase() === "correct";
}

function learningQuizRecordTimestamp(record = {}) {
  const result = record?.result && typeof record.result === "object" ? record.result : record;
  return Date.parse(
    result?.timestamp
      || result?.createdAt
      || result?.created_at
      || result?.submittedAt
      || record?.timestamp
      || record?.createdAt
      || record?.created_at
      || ""
  ) || 0;
}

function learningQuizAttemptHasSubmissionMarker(attempt = {}) {
  if (!attempt || typeof attempt !== "object" || Array.isArray(attempt)) return false;
  const status = String(attempt.status || "").trim().toLowerCase();
  return attempt.submitted === true
    || attempt.completed === true
    || status === "submitted"
    || status === "completed"
    || Boolean(attempt.submittedAt || attempt.completedAt);
}

function learningFormativeAttemptComplete(unitId = "", learningState = state) {
  if (!unitId) return false;
  const quizResults = Array.isArray(learningState?.quizResults)
    ? learningState.quizResults.filter((record) => learningQuizUnitId(record) === unitId)
    : [];
  const attempt = learningState?.quizAttempts?.[unitId];
  const attemptRecords = Array.isArray(attempt?.records) ? attempt.records : [];
  const records = [...quizResults, ...attemptRecords];
  const latestByRole = new Map();
  records.forEach((record, index) => {
    const role = learningQuizQuestionRole(record);
    if (!role) return;
    const current = latestByRole.get(role);
    if (!current) {
      latestByRole.set(role, { record, index });
      return;
    }
    const currentAt = learningQuizRecordTimestamp(current.record);
    const candidateAt = learningQuizRecordTimestamp(record);
    if (candidateAt > currentAt || (candidateAt === currentAt && index < current.index)) {
      latestByRole.set(role, { record, index });
    }
  });

  if (latestByRole.has("diagnostic")) return true;
  if (learningQuizResultIsCorrect(latestByRole.get("core")?.record)) return true;

  // Preserve legacy formative markers whose old question IDs did not carry
  // the paired core/diagnostic naming. A recognized adaptive attempt must
  // still remain incomplete until its diagnostic follow-up is submitted.
  const hasRecognizedAdaptiveRecord = latestByRole.size > 0;
  if (hasRecognizedAdaptiveRecord) return false;
  const explicitlySubmitted = Array.isArray(learningState?.submittedQuizzes)
    && learningState.submittedQuizzes.includes(unitId);
  return Boolean(explicitlySubmitted || records.length || learningQuizAttemptHasSubmissionMarker(attempt));
}

function learningSubmittedQuizIds(learningState = state) {
  const quizResults = Array.isArray(learningState?.quizResults)
    ? learningState.quizResults
    : [];
  const quizAttempts = learningState?.quizAttempts
    && typeof learningState.quizAttempts === "object"
    && !Array.isArray(learningState.quizAttempts)
    ? learningState.quizAttempts
    : {};
  const candidates = [...new Set([
    ...(Array.isArray(learningState?.submittedQuizzes) ? learningState.submittedQuizzes : []),
    ...quizResults.map(learningQuizUnitId),
    ...Object.keys(quizAttempts)
  ].filter(Boolean))];
  return candidates.filter((unitId) => {
    if (!unitId.endsWith("-formative")) return true;
    return learningFormativeAttemptComplete(unitId, learningState);
  });
}

function normalizeLearningStateCompatibility(learningState) {
  if (!learningState || typeof learningState !== "object") return learningState;
  learningState.quizResults = Array.isArray(learningState.quizResults)
    ? learningState.quizResults
    : [];
  learningState.quizAttempts = learningState.quizAttempts
    && typeof learningState.quizAttempts === "object"
    && !Array.isArray(learningState.quizAttempts)
    ? learningState.quizAttempts
    : {};
  learningState.knowledgeTransitionChoices = learningState.knowledgeTransitionChoices
    && typeof learningState.knowledgeTransitionChoices === "object"
    && !Array.isArray(learningState.knowledgeTransitionChoices)
    ? learningState.knowledgeTransitionChoices
    : {};
  if (
    learningState.pendingKnowledgeTransition !== null
    && (!learningState.pendingKnowledgeTransition
      || typeof learningState.pendingKnowledgeTransition !== "object"
      || Array.isArray(learningState.pendingKnowledgeTransition))
  ) {
    learningState.pendingKnowledgeTransition = null;
  }
  learningState.submittedQuizzes = learningSubmittedQuizIds(learningState);
  const submitted = new Set(learningState.submittedQuizzes);
  learningState.completed = (Array.isArray(learningState.completed) ? learningState.completed : [])
    .filter((unitId) => !String(unitId).endsWith("-formative") || submitted.has(unitId));
  return learningState;
}

function loadState() {
  const fallback = { ...learningDefaults(), participant: null, authToken: "" };
  try {
    const lastPid = localStorage.getItem(LAST_PARTICIPANT_KEY);
    const key = lastPid ? storageKeyFor(lastPid) : STORAGE_KEY;
    const raw = localStorage.getItem(key);
    const saved = raw ? JSON.parse(raw) : {};
    const sessionToken = sessionStorage.getItem(AUTH_TOKEN_KEY) || "";
    const legacyToken = saved.authToken || localStorage.getItem(AUTH_TOKEN_KEY) || "";
    if (Object.prototype.hasOwnProperty.call(saved, "authToken")) {
      delete saved.authToken;
      localStorage.setItem(key, JSON.stringify(saved));
    }
    localStorage.removeItem(AUTH_TOKEN_KEY);
    if (!sessionToken && legacyToken) sessionStorage.setItem(AUTH_TOKEN_KEY, legacyToken);
    return normalizeLearningStateCompatibility({
      ...fallback,
      ...saved,
      // Audit accounts are resolved before any authenticated background work.
      // A cached token can belong to another group or an earlier frozen round.
      authToken: window.LOCAL_REVIEW ? "" : sessionToken || legacyToken
    });
  } catch {
    return fallback;
  }
}

state = loadState();
currentView = validViews.has(state.currentView) ? state.currentView : "home";
currentChapterId = state.currentChapterId || chapters[0].id;
currentUnitId = state.currentUnitId || "";

const LEARNING_POSITION_KEY = "calculus-learning-position-v1";

function rememberLearningPosition() {
  if (!learningSnapshotReady) return;
  const run = state.participant?.study;
  const unit = currentView === "learn" ? getUnit(currentUnitId) : null;
  try {
    if (run?.status === "active" && run.id === state.participant.participantId
        && learningSnapshotGeneration && coreLearningTaskEnabled(unit)) {
      sessionStorage.setItem(LEARNING_POSITION_KEY, JSON.stringify({
        runId: run.id, chapterId: unit.chapterId, unitId: unit.id,
        generation: learningSnapshotGeneration, revision: learningSnapshotRevision
      }));
    } else {
      sessionStorage.removeItem(LEARNING_POSITION_KEY);
    }
  } catch {}
}

function learningPositionForReload() {
  if (performance.getEntriesByType("navigation")[0]?.type !== "reload") return null;
  try { return JSON.parse(sessionStorage.getItem(LEARNING_POSITION_KEY) || "null"); }
  catch { return null; }
}

async function restoreLearningPosition(position) {
  const run = state.participant?.study;
  if (!position || !learningSnapshotReady || run?.status !== "active"
      || run.id !== position.runId || run.id !== state.participant.participantId
      || position.generation !== learningSnapshotGeneration || position.revision !== learningSnapshotRevision
      || currentView !== "learn" || position.chapterId !== currentChapterId || position.unitId === currentUnitId) return;
  const unit = getUnit(position.unitId);
  if (unit?.chapterId !== position.chapterId || !coreLearningTaskEnabled(unit)) return;
  const session = learningSession();
  const previousUnitId = currentUnitId;
  if (!window.LOCAL_REVIEW) {
    if (!learningSessionIsCurrent(session) || currentUnitId !== previousUnitId || currentView !== "learn"
        || position.generation !== learningSnapshotGeneration || position.revision !== learningSnapshotRevision
        || window.ThreeArmStudyUI?.run?.id !== run.id || window.LearnerSetup.preparation?.stage !== "ready"
        || !window.LearnerSetup.allowsUnit(unit, { silent: true }) || window.FirstSessionBudget?.closed) return;
  }
  if (window.TaskSupport?.canLeaveUnit(unit.id) === false
      || !agenticGuardNavigation(unit.id, { allowPrevious: true, silent: true })) return;
  clearLearningNavigationNotice();
  currentUnitId = unit.id;
}

function persistStateLocally() {
  state.currentChapterId = currentChapterId;
  state.currentUnitId = currentUnitId;
  state.currentView = currentView;
  const key = state.participant?.participantId
    ? storageKeyFor(state.participant.participantId)
    : STORAGE_KEY;
  const persisted = { ...state };
  delete persisted.authToken;
  localStorage.setItem(key, JSON.stringify(persisted));
  rememberLearningPosition();
}

function saveState() {
  persistStateLocally();
  queueLearningSnapshot("state_change");
}

const COURSEWARE_RESOURCE_VERSION = "functions-limits-exploration-r8-20261106";

function appRelativeUrl(path = "") {
  const value = String(path || "");
  if (/^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith("//")) return value;
  return new URL(value.replace(/^\/+/, ""), document.baseURI).toString();
}

function resourceUrl(path) {
  const encoded = encodeURI(path);
  if (!/^resources\/open-maic\/.*\.(?:html|htm)(?:[?#]|$)/i.test(path)) return encoded;
  return `${encoded}${encoded.includes("?") ? "&" : "?"}v=${COURSEWARE_RESOURCE_VERSION}`;
}

async function fetchJson(path, errorMessage) {
  const response = await fetch(appRelativeUrl(resourceUrl(path)));
  if (!response.ok) throw new Error(errorMessage || `${path} 加载失败`);
  return response.json();
}

function isMultiSceneLearningRoute() {
  return COURSE_MODE === "multi-scene-adaptive";
}

function routeInteractionTypes() {
  const types = multiSceneLearningRoute?.interactionTypes || MULTI_SCENE_INTERACTION_TYPES;
  const defaults = new Map(MULTI_SCENE_INTERACTION_TYPES.map((item) => [item.id, item]));
  return types.map((item) => ({
    ...item,
    id: item.id === "diagram" ? "mindMap" : item.id,
    label: item.title || (item.id === "diagram" ? "关系图" : item.label),
    widgetType: item.widgetType || item.id,
    icon: defaults.get(item.id === "diagram" ? "mindMap" : item.id)?.icon || item.icon || item.label || item.id
  }));
}

function routeUnitIds() {
  return curriculum.flatMap((chapter) => chapter.units || []).map((unit) => unit.id);
}

function multiSceneRouteModuleChapters(route = multiSceneLearningRoute) {
  if (route?.displayMode === "chapters" || route?.groupModulesAsChapters === false) return [];
  const moduleChapters = [];
  (route?.chapters || []).forEach((parentChapter, parentIndex) => {
    (parentChapter.modules || []).forEach((module, moduleIndex) => {
      moduleChapters.push({
        id: module.id,
        title: module.title,
        summary: module.coreQuestion || module.coreIntuition || parentChapter.summary || "",
        parentChapterId: parentChapter.id || `V14-C${parentIndex + 1}`,
        parentChapterLabel: parentChapter.title || `第 ${parentIndex + 1} 章`,
        parentChapterSummary: parentChapter.summary || "",
        parentChapterOrder: parentChapter.order || parentIndex + 1,
        moduleOrder: module.order || moduleIndex + 1,
        moduleIds: [module.id],
        modules: [module],
        order: moduleChapters.length + 1
      });
    });
  });
  return moduleChapters;
}

function normalizeOpenMaicChapter(routeChapter = {}, index = 0) {
  return {
    id: routeChapter.id || `V14-C${index + 1}`,
    label: routeChapter.title || `第 ${index + 1} 章`,
    summary: routeChapter.summary || "",
    extension: Boolean(routeChapter.extension || routeChapter.track === "extension"),
    track: routeChapter.track || (routeChapter.extension ? "extension" : "main"),
    badge: routeChapter.badge || (routeChapter.extension ? "扩展" : ""),
    recommendedAfter: routeChapter.recommendedAfter || "",
    routeChapterId: routeChapter.parentChapterId || routeChapter.id || "",
    parentChapterId: routeChapter.parentChapterId || "",
    parentChapterLabel: routeChapter.parentChapterLabel || "",
    parentChapterSummary: routeChapter.parentChapterSummary || "",
    parentChapterOrder: routeChapter.parentChapterOrder || 0,
    moduleOrder: routeChapter.moduleOrder || index + 1,
    isModuleChapter: Boolean(routeChapter.parentChapterId),
    moduleIds: routeChapter.moduleIds || [],
    order: routeChapter.order || index + 1
  };
}

function applyMultiSceneLearningRoute(route) {
  if (!route?.chapters?.length) return;
  const moduleChapters = multiSceneRouteModuleChapters(route);
  const displayChapters = moduleChapters.length ? moduleChapters : route.chapters;
  chapters.splice(0, chapters.length, ...displayChapters.map(normalizeOpenMaicChapter));
  Object.keys(chapterGuides).forEach((key) => delete chapterGuides[key]);
  displayChapters.forEach((chapter, index) => {
    const modules = chapter.modules || [];
    const knowledgeCount = modules.reduce((sum, module) => sum + (module.knowledgePoints || []).length, 0);
    const moduleNames = modules.map((module) => module.title).filter(Boolean);
    const focusNames = modules.flatMap((module) => module.knowledgePoints || []).map((kp) => kp.name).filter(Boolean);
    chapter.summary = compactChapterGoal(chapter, modules);
    chapterGuides[chapter.id] = {
      bridge: chapter.parentChapterId ? `${chapter.parentChapterId} · ${chapter.parentChapterLabel}` : (chapter.moduleIds || modules.map((module) => module.id)).join(" / "),
      goal: chapter.summary,
      difficulty: chapter.extension ? `扩展 · ${knowledgeCount} 个知识点` : `${knowledgeCount} 个知识点`,
      pace: chapter.extension ? `推荐在 ${chapter.recommendedAfter || "主线后"} 学习` : moduleNames.length > 1 ? `${moduleNames.length} 个模块` : "核心路径",
      checkpoint: focusNames.length ? focusNames.slice(0, 4).join(" / ") : "讲解页 + 自选互动场景"
    };
  });
  const totals = route.totals || {};
  courseIndex = {
    chapters: displayChapters.map((chapter) => ({
      id: chapter.id,
      label: chapter.title,
      extension: Boolean(chapter.extension),
      track: chapter.track || (chapter.extension ? "extension" : "main"),
      badge: chapter.badge || "",
      recommendedAfter: chapter.recommendedAfter || "",
      parentChapterId: chapter.parentChapterId || "",
      parentChapterLabel: chapter.parentChapterLabel || "",
      modules: (chapter.modules || []).length,
      scenes: (chapter.modules || []).reduce((sum, module) => sum + multiSceneRouteModuleUnits(module).length, 0)
    })),
    totals: {
      chapters: displayChapters.length,
      modules: totals.modules || route.chapters.flatMap((chapter) => chapter.modules || []).length,
      knowledgePoints: totals.knowledgePoints || route.chapters.flatMap((chapter) => chapter.modules || []).flatMap((module) => module.knowledgePoints || []).length,
      interactionChoices: totals.interactionChoices || 0,
      audio: 0
    }
  };
}

async function loadMultiSceneLearningRoute() {
  if (multiSceneLearningRoute) return multiSceneLearningRoute;
  const token = state.authToken, participantId = state.participant?.participantId;
  const current = () => token === state.authToken && participantId === state.participant?.participantId;
  const controller=new AbortController();
  const deadline=setTimeout(()=>controller.abort(),15000);
  const fetchRoute=(authToken)=>fetch(appRelativeUrl('api/course/multi-scene-learning-route'),{
    headers:authToken?{Authorization:'Bearer '+authToken}:{},signal:controller.signal
  });
  try {
    let response=await fetchRoute(token);
    if (!current()) throw new Error('登录账号已变化，请重新打开学习页面。');
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      if (!current()) throw new Error('登录账号已变化，请重新打开学习页面。');
      if (response.status === 409 && ((error.code === 'study_enrollment_required' && window.StudyEntry?.arm === 'assigned') ||
          (error.code === 'study_withdrawn' && state.participant?.study?.status === 'withdrawn'))) {
        // Onboarding or an ended research run only needs the public route.
        response = await fetchRoute('');
      } else throw Object.assign(new Error(error.message || '多场景学习路线加载失败'), { status: response.status, code: error.code });
    }
    if (!response.ok) throw new Error('多场景学习路线加载失败');
    const route = await response.json();
    if (!current()) throw new Error('登录账号已变化，请重新打开学习页面。');
    if(!route?.chapters?.length)throw new Error('课程内容暂不可用，请重试。');
    multiSceneLearningRoute=route;
    applyMultiSceneLearningRoute(multiSceneLearningRoute);
    return multiSceneLearningRoute;
  } catch(error) {
    if(controller.signal.aborted)throw Object.assign(new Error('课程资源加载超时，请检查网络后重试。'),{code:'course_load_timeout'});
    throw error;
  } finally {
    clearTimeout(deadline);
  }
}

function beijingNow() {
  const d = new Date();
  return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, -1) + "+08:00";
}

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function displayOptionLabel(option = {}) {
  const label = String(option.label ?? option.text ?? "").trim();
  const value = String(option.value ?? "").trim();
  if (!label || !value) return label;
  const escapedValue = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return label.replace(new RegExp(`^\\s*${escapedValue}\\s*[.．、:：)）-]\\s*`, "i"), "").trim() || label;
}

function compactLearningCopy(value = "", fallback = "", maxLength = 42) {
  const text = String(value || fallback || "")
    .replace(/<[^>]*>/g, "")
    .replace(/[；;。]+/g, "。")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  const first = text.split(/[。！？!?]/).find(Boolean) || text;
  return first.length <= maxLength ? first : `${first.slice(0, maxLength - 1)}…`;
}

function compactKnowledgeGoal(knowledgePoint = {}, module = {}) {
  const raw = knowledgePoint.goal || knowledgePoint.learningObjective || module.coreQuestion || "";
  const name = String(knowledgePoint.name || "").trim();
  let cleaned = String(raw)
    .replace(/^能(?:够)?/, "")
    .replace(/^解释/, "理解")
    .replace(/「([^」]+)」的核心含义/, "$1")
    .replace(/“([^”]+)”的核心含义/, "$1")
    .replace(/并用交互证据说明自己的判断。?$/, "并能举例判断。")
    .replace(/自己的判断/g, "判断")
    .replace(/核心含义/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (name && (!cleaned || cleaned === name || cleaned === `理解${name}`)) cleaned = `理解${name}，并能举例判断。`;
  const fallback = name ? `理解${name}，并能举例判断。` : "理解核心概念，并能举例判断。";
  const summary = compactLearningCopy(cleaned, fallback, 26);
  return summary.endsWith("。") ? summary : `${summary}。`;
}

function compactChapterGoal(chapter = {}, modules = []) {
  const names = modules.flatMap((module) => module.knowledgePoints || []).map((kp) => kp.name).filter(Boolean);
  const source = chapter.summary || modules.map((module) => module.coreQuestion || module.coreIntuition || module.title).filter(Boolean).join("，");
  const fallback = names.length ? `围绕${names.slice(0, 3).join("、")}建立直觉` : "建立本章核心直觉";
  const summary = compactLearningCopy(source, fallback, 38);
  return summary.endsWith("。") ? summary : `${summary}。`;
}

function chapterDisplayCopy(chapter = {}) {
  const copy = typeof CHAPTER_DISPLAY_COPY !== "undefined" ? CHAPTER_DISPLAY_COPY[chapter.id] : null;
  return {
    label: copy?.label || String(chapter.label || "").replace(/^扩展：/, "") || "学习章节",
    summary: copy?.summary || compactLearningCopy(chapter.summary || "", "核心知识点", 28),
    focus: copy?.focus || ""
  };
}

function chapterTrackLabel(chapter = {}) {
  if (chapter.extension || chapter.track === "extension") return "扩展";
  const mainChapters = (typeof curriculum !== "undefined" ? curriculum : chapters)
    .filter((item) => !(item.extension || item.track === "extension"));
  const index = mainChapters.findIndex((item) => item.id === chapter.id);
  return index >= 0 && index < 3 ? "基础" : "进阶";
}

function renderInlineMath(text) {
  if (!text || typeof text !== "string") return escapeHtml(String(text || ""));
  if (typeof katex === "undefined") return escapeHtml(text);
  const parts = [];
  let last = 0;
  const re = /\$([^$]+)\$/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(escapeHtml(text.slice(last, m.index)));
    try {
      parts.push(katex.renderToString(m[1], { throwOnError: false, displayMode: false, trust: false, maxExpand: 1000 }));
    } catch {
      parts.push(escapeHtml(m[0]));
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(escapeHtml(text.slice(last)));
  return parts.join("");
}

function renderQuestionMath(text) {
  if (typeof QuestionMath === "undefined") return renderInlineMath(text);
  return QuestionMath.renderToString(
    String(text ?? ""),
    typeof katex === "undefined" ? null : katex
  );
}

function setQuestionMathContent(element, text) {
  if (!element) return element;
  if (typeof QuestionMath === "undefined") {
    element.innerHTML = renderInlineMath(String(text ?? ""));
    return element;
  }
  return QuestionMath.renderInto(
    element,
    String(text ?? ""),
    typeof katex === "undefined" ? null : katex
  );
}

function quizLatestResultsByQuestion(records = []) {
  const latest = {};
  const metadata = {};
  (records || []).forEach((entry, index) => {
    const questionId = entry?.questionId || entry?.question?.id;
    if (!questionId) return;
    const current = metadata[questionId];
    const currentAt = current ? learningQuizRecordTimestamp(current.entry) : 0;
    const candidateAt = learningQuizRecordTimestamp(entry);
    if (current && !(candidateAt > currentAt || (candidateAt === currentAt && index < current.index))) return;
    metadata[questionId] = { entry, index };
    latest[questionId] = entry?.result ? { ...entry.result, questionId } : entry;
  });
  return latest;
}

function quizNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function quizFormatScore(value) {
  const n = quizNumber(value, 0);
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "");
}

function quizMaxScoreFor(question = {}, result = {}) {
  return quizNumber(result.maxScore ?? result.max_score ?? question.points ?? result.points, 0);
}

function quizScoreFromAiScore(score, maxScore = 0) {
  if (score === undefined || score === null || score === "") return null;
  const max = quizNumber(maxScore, 0);
  const raw = quizNumber(score, 0);
  if (!max) return Math.max(0, raw);
  return Math.round(Math.max(0, Math.min(max, raw)) * 10) / 10;
}

function quizScoreFromPercent(percent, maxScore = 0) {
  if (percent === undefined || percent === null || percent === "") return null;
  const pct = Math.max(0, Math.min(100, quizNumber(percent, 0)));
  const max = quizNumber(maxScore, 0);
  return Math.round((pct / 100) * max * 10) / 10;
}

function quizAiReviewFailed(result = {}) {
  return typeof QuizReviewState !== "undefined" && QuizReviewState.aiReviewFailed(result);
}

function quizReviewIsPending(result = {}) {
  if (typeof QuizReviewState !== "undefined") return QuizReviewState.isPending(result);
  return result.status === "pending_review" || result.isCorrect === null;
}

function quizHasScoredEvidence(result = {}) {
  if (typeof QuizReviewState !== "undefined" && typeof QuizReviewState.hasScoredEvidence === "function") {
    return QuizReviewState.hasScoredEvidence(result);
  }
  return !quizReviewIsPending(result) && !quizAiReviewFailed(result);
}

function normalizeFailedQuizReviews() {
  if (typeof QuizReviewState === "undefined") return 0;
  let changed = 0;
  const normalizeRecords = (records = []) => records.map((result) => {
      const normalized = QuizReviewState.normalizeFailed(result);
      if (normalized !== result) changed += 1;
      return normalized;
    });
  state.quizResults = normalizeRecords(state.quizResults || []);
  Object.values(state.quizAttempts || {}).forEach((attempt) => {
    if (Array.isArray(attempt?.records)) attempt.records = normalizeRecords(attempt.records);
  });
  return changed;
}

function quizEarnedScore(result = {}, question = {}) {
  const max = quizMaxScoreFor(question, result);
  if (!max) return 0;
  if (quizAiReviewFailed(result)) return null;
  if (result.aiScore !== undefined && result.aiScore !== null) return quizScoreFromAiScore(result.aiScore, max);
  if (quizReviewIsPending(result)) return null;
  if (result.score !== undefined && result.score !== null) return Math.max(0, Math.min(max, quizNumber(result.score, 0)));
  if (result.isCorrect === true) return max;
  if (result.isCorrect === false) return 0;
  return null;
}

function quizQuestionScoreLabel(question = {}, result = null) {
  const max = quizMaxScoreFor(question, result || {});
  if (!max) return "";
  if (!result) return `\u672c\u9898 ${quizFormatScore(max)} \u5206`;
  if (quizAiReviewFailed(result)) return `本题评分暂不可用（未计分；满分 ${quizFormatScore(max)} 分）`;
  const earned = quizEarnedScore(result, question);
  if (earned === null) return `\u672c\u9898\u5f97\u5206\uff1a\u590d\u6838\u4e2d / ${quizFormatScore(max)} \u5206`;
  return `\u672c\u9898\u5f97\u5206\uff1a${quizFormatScore(earned)} / ${quizFormatScore(max)} \u5206`;
}

function summarizeQuizAttempt(records = [], questions = []) {
  const latest = quizLatestResultsByQuestion(records);
  const results = Object.values(latest);
  const questionById = new Map((questions || []).map((question) => [question.id, question]));
  const objective = results.filter((result) => (
    ["single", "multiple", "true_false", "judgment", "choice"].includes(questionById.get(result.questionId || result.question_id)?.type || result.questionType || result.question_type)
    && (result?.isCorrect === true || result?.isCorrect === false)
    && quizHasScoredEvidence(result)
  ));
  const pendingReview = results.filter((result) => quizReviewIsPending(result)).length;
  const reviewUnavailable = results.filter((result) => quizAiReviewFailed(result)).length;
  const totalPossible = (questions || []).reduce((sum, question) => sum + quizMaxScoreFor(question, {}), 0) || results.reduce((sum, result) => sum + quizMaxScoreFor({}, result), 0);
  let earnedScore = 0;
  let scoredPossible = 0;
  let scoredQuestions = 0;
  results.forEach((result) => {
    const question = questionById.get(result.questionId || result.question_id) || {};
    if (!quizHasScoredEvidence(result)) return;
    const earned = quizEarnedScore(result, question);
    if (earned === null) return;
    earnedScore += earned;
    scoredPossible += quizMaxScoreFor(question, result);
    scoredQuestions += 1;
  });
  const totalQuestions = questions.length || results.length;
  return {
    totalQuestions,
    objectiveTotal: objective.length,
    correctObjective: objective.filter((result) => result.isCorrect === true).length,
    pendingReview,
    reviewUnavailable,
    scoredQuestions,
    earnedScore: Math.round(earnedScore * 10) / 10,
    scoredPossible: Math.round(scoredPossible * 10) / 10,
    totalPossible,
    scoreReady: Boolean(totalPossible)
      && scoredQuestions >= totalQuestions
      && pendingReview === 0
      && reviewUnavailable === 0
  };
}

function quizOutcomeHtml(summary) {
  const parts = [];
  if (summary.totalPossible > 0) {
    const scoreText = summary.scoreReady
      ? `\u603b\u5206 <strong>${quizFormatScore(summary.earnedScore)}</strong> / ${quizFormatScore(summary.totalPossible)} \u5206`
      : summary.scoredQuestions > 0
        ? `\u5df2\u5224\u5206 <strong>${quizFormatScore(summary.earnedScore)}</strong> / ${quizFormatScore(summary.scoredPossible)} \u5206`
        : "\u672c\u6b21\u8bc4\u5206\u5f85\u590d\u6838";
    parts.push(scoreText);
  }
  if (summary.objectiveTotal > 0) {
    const objectiveLabel = "客观题";
    parts.push(`${summary.objectiveTotal} \u9053${objectiveLabel}\u4e2d\u7b54\u5bf9\u4e86 <strong>${summary.correctObjective}</strong> \u9053`);
  }
  if (summary.pendingReview > 0) {
    parts.push(`${summary.pendingReview} \u9053\u7b80\u7b54\u9898\u7b49\u5f85\u590d\u6838`);
  }
  if (summary.reviewUnavailable > 0) {
    parts.push(`${summary.reviewUnavailable} \u9053\u7b80\u7b54\u9898\u6682\u672a\u8fd4\u56de\u8bc4\u5206\uff0c\u5df2\u4fdd\u7559\u5f85\u590d\u6838`);
  }
  if (!parts.length) {
    parts.push(`${summary.totalQuestions} \u9053\u9898\u5df2\u63d0\u4ea4`);
  }
  return parts.join("\uff1b");
}
// Render $...$ math inside text that may already contain HTML tags
function renderMathInHtml(html) {
  if (!html || typeof html !== "string") return escapeHtml(String(html || ""));
  const sanitized = CourseContentSecurity.sanitizeRichHtml(html);
  if (typeof katex === "undefined") return sanitized;
  return sanitized.replace(/\$([^$]+)\$/g, (_, math) => {
    try {
      return katex.renderToString(math, { throwOnError: false, displayMode: false, trust: false, maxExpand: 1000 });
    } catch {
      return escapeHtml("$" + math + "$");
    }
  });
}

function isSignedIn() {
  return Boolean(state.participant?.participantId && state.authToken);
}

function participantDisplayName(participant = state.participant) {
  return participant?.cqCode || participant?.nickname || participant?.email || participant?.displayName || "未命名用户";
}

function participantSubtitle(participant = state.participant) {
  if (!participant) return "学习者";
  if (participant.cqCode) return "实验参与编号";
  if (participant.nickname && participant.email) return participant.email;
  if (participant.nickname) return "未填写邮箱";
  if (participant.email) return "未填写昵称";
  return "待补充账号信息";
}

function avatarLetter(name = "") {
  const text = String(name || "U").trim();
  return (Array.from(text)[0] || "U").toUpperCase();
}

function setUserMenuOpen(open) {
  if (!els.userMenu || !els.authMenuToggle || !els.authMenuPanel) return;
  els.authMenuToggle.setAttribute("aria-expanded", open ? "true" : "false");
  els.authMenuPanel.hidden = !open;
}

function setAuthGateVisible(visible) {
  const gate=els.authGate;if(!gate)return;
  const wasOpen=gate.open;
  if(visible){
    gate.hidden=false;
    if(!gate.open)gate.showModal();
  }else{
    if(gate.open)gate.close();
    gate.hidden=true;
  }
  document.body.classList.toggle('auth-gate-open',visible);
  if(wasOpen!==visible)window.dispatchEvent(new CustomEvent('cq:authentication-changed',{detail:{visible}}));
  if(!visible&&wasOpen)requestAnimationFrame(()=>{
    const heading=document.querySelector('.view.active h1, .view.active h2');
    if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
  });
}

function renderAuth() {
  if (!els.authGate) return;
  const signedIn = isSignedIn();
  const participantId = signedIn ? state.participant.participantId : "";
  const participantChanged = participantId !== lastRenderedProfileParticipantId;
  lastRenderedProfileParticipantId = participantId;
  setAuthGateVisible(!signedIn);
  if (els.authAction) els.authAction.hidden = signedIn;
  if (els.userMenu) els.userMenu.hidden = !signedIn;
  const displayName = signedIn ? participantDisplayName() : "未登录";
  const testAccount = document.querySelector('[data-team-login-code]');
  if (testAccount) {
    const code = signedIn ? state.participant.cqCode || state.participant.nickname || '' : '';
    testAccount.hidden = !code;
    testAccount.textContent = code ? '登录编号 ' + code : '';
  }
  const subtitle = signedIn ? participantSubtitle() : "学习者";
  if (els.authStatus) els.authStatus.textContent = displayName;
  if (els.authStatus) els.authStatus.title = displayName;
  if (els.authSubtitle) {
    els.authSubtitle.textContent = subtitle;
    els.authSubtitle.title = subtitle;
  }
  if (els.authMenuName) els.authMenuName.textContent = displayName;
  if (els.authMenuIdentity) {
    const missing = signedIn && !state.participant.cqCode && (!state.participant?.nickname || !state.participant?.email);
    const identityText = missing
      ? "补充昵称或邮箱，之后都能作为登录入口。"
      : subtitle;
    els.authMenuIdentity.textContent = identityText;
    els.authMenuIdentity.title = identityText;
  }
  const letter = avatarLetter(displayName);
  if (els.authAvatar) els.authAvatar.textContent = letter;
  if (els.authAvatarLarge) els.authAvatarLarge.textContent = letter;
  if (els.profileNickname) els.profileNickname.value = signedIn ? state.participant.nickname || "" : "";
  if (els.profileEmail) els.profileEmail.value = signedIn ? state.participant.email || "" : "";
  if (els.profileForm) els.profileForm.hidden = Boolean(state.participant?.cqCode);
  const canEditProfile = signedIn && state.participant?.canEditProfile !== false && !state.participant?.profileUpdatedAt;
  [els.profileNickname, els.profileEmail].forEach((input) => {
    if (!input) return;
    input.disabled = !canEditProfile;
    if (!signedIn || participantChanged) input.removeAttribute("aria-invalid");
  });
  if (els.profileSave) {
    els.profileSave.disabled = !canEditProfile;
    els.profileSave.textContent = canEditProfile ? "保存账号信息" : "账号信息已锁定";
  }
  if (els.profileEditNote) {
    els.profileEditNote.textContent = canEditProfile
      ? "账号信息只能修改一次，保存后将锁定。"
      : "账号信息已锁定，不能再次修改。";
    els.profileEditNote.dataset.tone = canEditProfile ? "warning" : "locked";
  }
  if ((!signedIn || participantChanged) && els.profileFeedback) {
    els.profileFeedback.textContent = "";
    els.profileFeedback.dataset.tone = "muted";
  }
  if (els.authAction) {
    els.authAction.textContent = "登录";
    els.authAction.setAttribute("aria-label", "打开账号登录");
  }
  if (!signedIn) setUserMenuOpen(false);
}

function showLogin(message = "") {
  if (!els.authGate) return;
  setAuthGateVisible(true);
  if (els.loginFeedback) els.loginFeedback.textContent = message;
  els.loginIdentifier?.focus();
}

async function apiRequest(path, body = {}, options = {}) {
  const requestToken = typeof body?.token === "string" && body.token
    ? body.token
    : state.authToken;
  const timeoutMs = Math.max(0, Number(options.timeoutMs || 0));
  const controller = timeoutMs ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetch(appRelativeUrl(path), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...options.headers,
        ...(requestToken ? { Authorization: `Bearer ${requestToken}` } : {})
      },
      body: JSON.stringify(body),
      signal: controller?.signal
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.ok === false) {
      const error = new Error(payload.message || "请求失败，请稍后再试。");
      error.status = response.status;
      error.field = payload.field || "";
      error.code = payload.code || "";
      error.retryAfterSeconds = payload.retryAfterSeconds || 0;
      throw error;
    }
    return payload;
  } catch (error) {
    if (controller?.signal.aborted) {
      const timeoutError = new Error("请求超时，请检查网络后重试。");
      timeoutError.status = 408;
      timeoutError.code = "request_timeout";
      throw timeoutError;
    }
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function learningSurfaceRestoreFor(unitId) {
  const saved = learningSurfaceRestore;
  if (!saved) return null;
  const runId = window.ThreeArmStudyUI?.run?.id;
  if (!learningSessionIsCurrent(saved.session) || saved.generation !== learningSnapshotGeneration
    || saved.unitId !== currentUnitId
    || (window.StudyEntry && (state.participant?.study?.id !== saved.session.participantId
      || (runId && runId !== saved.session.participantId)))) {
    learningSurfaceRestore = null;
    return null;
  }
  return saved.unitId === unitId ? saved : null;
}

// This local cursor remembers presentation choices and genuinely displayed
// lecture pages for the authenticated lesson, never answers or task completion.
function learningUiCursorContext(unitId = currentUnitId) {
  const unit=getUnit(unitId),run=window.ThreeArmStudyUI?.run;
  if(!isSignedIn()||!learningSnapshotReady||!learningSnapshotGeneration||unitId!==currentUnitId
    ||unit?.type!=='knowledge'||window.OperationGuide?.active||window.FirstSessionBudget?.closed
    ||window.ThreeArmStudyUI?.judgmentActive||window.KnowledgeAssistant?.pendingIndependentCheck?.())return null;
  const support=window.KnowledgeAssistant?.designSpaceSnapshot?.();
  // The cursor is presentation state for an authenticated lesson. An active
  // invitation or dialogue must not erase the learner's chosen scene or page.
  if(support?.locked||support?.check||support?.supportCycle?.status==='awaiting_check')return null;
  if(window.StudyEntry&&!run?.id)return null;
  const owner=String(state.participant?.participantId||''),runId=run?.id||'ordinary';
  return {unit,owner,runId,generation:learningSnapshotGeneration,key:`learning-ui-cursor-v1:${owner}:${runId}:${learningSnapshotGeneration}:${unitId}`};
}

function readLearningUiCursor(unitId = currentUnitId) {
  const context=learningUiCursorContext(unitId);if(!context)return null;
  try{
    const cursor=JSON.parse(localStorage.getItem(context.key)||'null');
    if(cursor?.version!==1||cursor.owner!==context.owner||cursor.runId!==context.runId
      ||cursor.generation!==context.generation||cursor.unitId!==unitId)return null;
    const result={};
    const saved=learningSurfaceRestoreFor(unitId);
    const currentCursor=!saved||Number(cursor.revision||0)>=learningSnapshotRevision;
    if(currentCursor&&['slide','interactive'].includes(cursor.surface))result.surface=cursor.surface;
    const allowedScene=knowledgeInteractionTypes(context.unit).some(type=>type.id===cursor.sceneType)
      &&(!coreLearningTaskEnabled(context.unit)||cursor.sceneType==='core'||window.CoreLearningActivity?.alternateAllowed(context.unit,cursor.sceneType));
    if(currentCursor&&allowedScene)result.sceneType=cursor.sceneType;
    const lecture=context.unit.scene?.content?.knowledgePoint?.slide;
    const lectureVersion=lecture?.lectureVersion||'lecture';
    if(cursor.lecturePagesSeen?.version===lectureVersion&&Array.isArray(cursor.lecturePagesSeen.pages)){
      const pages=[...new Set(cursor.lecturePagesSeen.pages.filter(page=>Number.isInteger(page)&&page>0&&page<=(lecture?.pages?.length||0)))];
      if(pages.length)result.lecturePagesSeen={version:lectureVersion,pages};
    }
    if(Number.isInteger(cursor.lecturePage)&&cursor.lecturePage>=0&&cursor.lecturePage<100
      &&typeof cursor.pageId==='string'&&typeof cursor.lectureVersion==='string'){
      result.lecturePage=cursor.lecturePage;result.pageId=cursor.pageId;result.lectureVersion=cursor.lectureVersion;
    }
    return result;
  }catch{return null;}
}

function rememberLearningUiCursor(value = {}) {
  const context=learningUiCursorContext();if(!context)return false;
  const previous=readLearningUiCursor()||{},cursor={...previous};
  if(['slide','interactive'].includes(value.surface))cursor.surface=value.surface;
  if(knowledgeInteractionTypes(context.unit).some(type=>type.id===value.sceneType))cursor.sceneType=value.sceneType;
  const lecture=context.unit.scene?.content?.knowledgePoint?.slide;
  const lectureVersion=lecture?.lectureVersion||'lecture';
  if(value.lecturePagesSeen?.version===lectureVersion&&Array.isArray(value.lecturePagesSeen.pages)){
    const pages=[...new Set([...(cursor.lecturePagesSeen?.pages||[]),...value.lecturePagesSeen.pages]
      .filter(page=>Number.isInteger(page)&&page>0&&page<=(lecture?.pages?.length||0)))];
    if(pages.length)cursor.lecturePagesSeen={version:lectureVersion,pages};
  }
  if(Number.isInteger(value.lecturePage)&&value.lecturePage>=0&&value.lecturePage<100
    &&typeof value.pageId==='string'&&typeof value.lectureVersion==='string'){
    cursor.lecturePage=value.lecturePage;cursor.pageId=value.pageId.slice(0,180);cursor.lectureVersion=value.lectureVersion.slice(0,180);
  }
  try{localStorage.setItem(context.key,JSON.stringify({version:1,owner:context.owner,runId:context.runId,
    generation:context.generation,unitId:currentUnitId,...cursor,revision:learningSnapshotRevision,updatedAt:new Date().toISOString()}));return true;}catch{return false;}
}

function learningSnapshot() {
  const restoredSurface = typeof learningSurfaceRestoreFor === 'function' ? learningSurfaceRestoreFor(currentUnitId) : null;
  return {
    courseAssessmentFingerprint: String(
      typeof multiSceneLearningRoute !== "undefined"
        ? multiSceneLearningRoute?.courseAssessmentFingerprint || ""
        : ""
    ).trim(),
    participant: state.participant,
    completed: state.completed || [],
    quizResults: state.quizResults || [],
    quizDrafts: { ...(state.quizDrafts || {}) },
    quizAttempts: state.quizAttempts || {},
    submittedQuizzes: state.submittedQuizzes || [],
    selectedKnowledgeScenes: state.selectedKnowledgeScenes || {},
    learningSurface: restoredSurface?.surface || (typeof document==='undefined'?'':document.querySelector('.core-learning-workspace')?.dataset.classroomSurface || ''),
    pendingKnowledgeTransition: state.pendingKnowledgeTransition || null,
    knowledgeTransitionChoices: state.knowledgeTransitionChoices || {},
    returnToQuiz: state.returnToQuiz || null,
    narrationCollapsed: Boolean(state.narrationCollapsed),
    logs: state.logs || [],
    note: state.note || "",
    analytics: state.analytics || {},
    currentChapterId,
    currentUnitId,
    currentView,
    lastLearningContext: state.lastLearningContext || null,
    agenticPath: state.agenticPath || null,
    capturedAt: beijingNow()
  };
}

function snapshotContentJson(snapshot) {
  const stable = { ...(snapshot || {}) };
  delete stable.capturedAt;
  delete stable.clientCapturedAt;
  return JSON.stringify(stable);
}

function setLearningSnapshotVersion(payload = {}) {
  const generation = Number(payload.generation);
  const revision = Number(payload.revision);
  if (Number.isInteger(generation) && generation > 0) learningSnapshotGeneration = generation;
  if (Number.isInteger(revision) && revision >= 0) learningSnapshotRevision = revision;
}

function mergeClientRecords(existing = [], incoming = [], keyFor) {
  const records = new Map();
  [...existing, ...incoming].forEach((record, index) => {
    if (!record || typeof record !== "object") return;
    records.set(keyFor(record) || `record-${index}`, record);
  });
  return Array.from(records.values());
}

function quizResultFromServer(row = {}) {
  let response = row.response || "";
  if (typeof response === "string" && response.startsWith("[")) {
    try { response = JSON.parse(response); } catch {}
  }
  return {
    id: row.id,
    unitId: row.unit_id,
    questionId: row.question_id,
    chapterId: row.chapter_id,
    chapterLabel: row.chapter_label,
    unitLabel: row.unit_label,
    questionType: row.question_type,
    points: row.points,
    phase: row.phase,
    timestamp: row.created_at,
    response,
    isCorrect: row.is_correct === 1 ? true : row.is_correct === 0 ? false : null,
    status: row.status,
    score: row.score,
    maxScore: row.max_score,
    aiScore: row.ai_score,
    aiConfidence: row.ai_confidence,
    aiFeedback: row.ai_feedback || "",
    aiErrorType: row.ai_error_type || "",
    answer: row.answer,
    analysis: row.analysis || "",
    commentPrompt: row.commentPrompt || "",
    estimateLabel: null
  };
}

function applyServerLearningSnapshot(serverSnapshot, options = {}) {
  const replace = options.replace === true;
  const identity = {
    participant: state.participant,
    authToken: state.authToken
  };
  const incoming = serverSnapshot && typeof serverSnapshot === "object" ? serverSnapshot : null;

  if (replace) {
    clearPreviewKnowledgeSceneSelections();
    Object.assign(state, learningDefaults(), incoming || {}, identity);
    normalizeLearningStateCompatibility(state);
    currentChapterId = state.currentChapterId || chapters[0]?.id || "V14-C1";
    currentUnitId = state.currentUnitId || "";
    currentView = validViews.has(state.currentView) ? state.currentView : "home";
    return;
  }
  if (!incoming) return;

  state.completed = [...new Set([...(state.completed || []), ...(incoming.completed || [])])];
  state.submittedQuizzes = [...new Set([
    ...(state.submittedQuizzes || []),
    ...(incoming.submittedQuizzes || [])
  ])];
  state.quizResults = mergeClientRecords(
    state.quizResults || [],
    incoming.quizResults || [],
    (item) => item.id || [item.unitId, item.questionId, item.timestamp].filter(Boolean).join("|")
  );
  state.logs = [...new Set([...(state.logs || []), ...(incoming.logs || [])])].slice(0, 100);
  state.quizAttempts = { ...(incoming.quizAttempts || {}), ...(state.quizAttempts || {}) };
  state.quizDrafts = { ...(incoming.quizDrafts || {}), ...(state.quizDrafts || {}) };
  if (Object.prototype.hasOwnProperty.call(incoming, "selectedKnowledgeScenes")) {
    state.selectedKnowledgeScenes = { ...(incoming.selectedKnowledgeScenes || {}) };
  }
  if (Object.prototype.hasOwnProperty.call(incoming, "knowledgeTransitionChoices")) {
    const localChoices = state.knowledgeTransitionChoices || {};
    const serverChoices = incoming.knowledgeTransitionChoices || {};
    state.knowledgeTransitionChoices = { ...serverChoices, ...localChoices };
    Object.keys(serverChoices).forEach((knowledgeUnitId) => {
      const local = localChoices[knowledgeUnitId];
      const remote = serverChoices[knowledgeUnitId];
      if (!local || !remote) return;
      const localAt = Date.parse(local.chosenAt || local.createdAt || "") || 0;
      const remoteAt = Date.parse(remote.chosenAt || remote.createdAt || "") || 0;
      if (remoteAt >= localAt) state.knowledgeTransitionChoices[knowledgeUnitId] = remote;
    });
  }
  if (Object.prototype.hasOwnProperty.call(incoming, "pendingKnowledgeTransition")) {
    const remotePending = incoming.pendingKnowledgeTransition;
    const localPending = state.pendingKnowledgeTransition;
    const localAt = Date.parse(localPending?.createdAt || "") || 0;
    const remoteAt = Date.parse(remotePending?.createdAt || incoming.capturedAt || "") || 0;
    const shouldApply = remotePending
      ? (!localPending || remoteAt >= localAt)
      : (!localPending || !incoming.capturedAt || remoteAt >= localAt);
    if (shouldApply) {
      state.pendingKnowledgeTransition = remotePending || null;
    }
  }
  if (!state.note && incoming.note) state.note = incoming.note;
  if (!state.agenticPath && incoming.agenticPath) state.agenticPath = incoming.agenticPath;
  if (!state.lastLearningContext && incoming.lastLearningContext) {
    state.lastLearningContext = incoming.lastLearningContext;
  }
  normalizeLearningStateCompatibility(state);
}

function learningSession() {
  return { token: state.authToken, participantId: state.participant?.participantId || state.participant?.id, generation: logoutGeneration };
}

function learningSessionIsCurrent(session) {
  const current = learningSession();
  return isSignedIn() && session.token === current.token
    && session.participantId === current.participantId && session.generation === current.generation;
}

async function fetchAuthoritativeQuizResults(unitId = "") {
  const session = learningSession();
  const response = await fetch("api/learning/quiz-results" + (unitId ? `?unitId=${encodeURIComponent(unitId)}` : ""), {
    headers: { Authorization: `Bearer ${session.token}` },
    signal: AbortSignal.timeout(15000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!learningSessionIsCurrent(session)) return null;
  if (!response.ok || !payload.ok || !Array.isArray(payload.data)) throw new Error("暂时无法读取已保存的成绩，请重试。");
  return payload.data.map(quizResultFromServer);
}

async function loadAuthoritativeQuizResults(options = {}) {
  const results = await fetchAuthoritativeQuizResults();
  if (!results) return;
  const authoritativeStudy = Boolean(window.StudyEntry && !window.LOCAL_REVIEW && state.participant?.study?.id);
  if (options.replace && (results.length || authoritativeStudy)) {
    state.quizResults = results;
  } else if (!options.replace) {
    state.quizResults = mergeClientRecords(
      state.quizResults || [],
      results,
      (item) => item.id || [item.unitId, item.questionId, item.timestamp].filter(Boolean).join("|")
    );
  }
  if (results.length) {
    state.submittedQuizzes = [...new Set([
      ...(state.submittedQuizzes || []),
      ...results.map((item) => item.unitId).filter(Boolean)
    ])];
  }
  normalizeLearningStateCompatibility(state);
  if (authoritativeStudy && window.StudyStages) {
    const studyUnits = new Set(['V14-C1-pre', 'V14-C1-post', ...window.StudyStages.order.map(id => id + '-formative')]);
    const savedUnits = new Set(results.map(row => row.unitId));
    state.submittedQuizzes = state.submittedQuizzes.filter(id => !studyUnits.has(id) || savedUnits.has(id));
    state.completed = state.completed.filter(id => !studyUnits.has(id) || savedUnits.has(id));
    // The server accepts a formative after the core task. Its saved submission
    // also recovers lesson completion if an older snapshot missed that update.
    const savedFormative = window.StudyStages.order.filter(id =>
      state.submittedQuizzes.includes(id + '-formative'));
    state.completed = [...new Set([...state.completed, ...savedFormative])];
  }
}

async function hydrateLearningState(options = {}) {
  if (!isSignedIn()) return false;
  const session = learningSession();
  learningSurfaceRestore = null;
  const conflicts = state.learningConflicts || [];
  learningSnapshotReady = false;
  // A bare fetch here had no timeout, so a hung snapshot request could leave the
  // logout button disabled forever (only a reload recovered). Bound it.
  const timeoutSignal = typeof AbortSignal?.timeout === "function"
    ? AbortSignal.timeout(15000)
    : undefined;
  const response = await fetch("api/learning/snapshot", {
    headers: { Authorization: `Bearer ${state.authToken}` },
    ...(timeoutSignal ? { signal: timeoutSignal } : {})
  });
  // The participant may have logged out while this was in flight; reviving their
  // learning state afterwards is exactly the "old callback resurrects the old
  // session" failure.
  if (!learningSessionIsCurrent(session)) return false;
  const payload = await response.json().catch(() => ({}));
  if (!learningSessionIsCurrent(session)) return false;
  if (!response.ok || payload.ok === false) {
    if (response.status === 409 && payload.code === 'study_withdrawn' && state.participant?.study?.status === 'withdrawn') {
      // The account is authenticated; only its selected research run ended.
      // Do not restore or save study progress under the ordinary account.
      learningSnapshotReady = false;
      learningSnapshotGeneration = 0;
      learningSnapshotRevision = 0;
      window.ThreeArmStudyUI?.setRun(state.participant.study);
      return false;
    }
    if (response.status === 409 && payload.code === 'study_enrollment_required' && window.StudyEntry?.arm === 'assigned') {
      // Authentication succeeded; this account has no study run until explicit consent.
      applyServerLearningSnapshot(null, { replace: true });
      learningSnapshotGeneration = 0;
      learningSnapshotRevision = 0;
      persistStateLocally();
      return false;
    }
    const error = new Error(payload.message || "学习记录恢复失败，请重新登录。");
    error.status = response.status;
    error.code = payload.code || "";
    throw error;
  }

  const recovery = options.replace === true ? {} : { ...(state.quizDraftRecovery || {}) };
  setLearningSnapshotVersion(payload);
  const replaceWithServer = options.replace === true || Boolean(payload.snapshot);
  applyServerLearningSnapshot(payload.snapshot, { ...options, replace: replaceWithServer });
  state.learningConflicts = conflicts;
  await loadAuthoritativeQuizResults({ ...options, replace: replaceWithServer }).catch(() => {});
  if (!learningSessionIsCurrent(session)) return false;
  state.quizDraftRecovery = {};
  for (const [key, draft] of Object.entries(recovery)) {
    // Only recover unsynced drafts from this server generation and revision.
    if (draft.generation !== learningSnapshotGeneration || draft.revision !== learningSnapshotRevision
      || state.submittedQuizzes?.includes(draft.unitId)
      || (state.quizResults || []).some(row => row.unitId === draft.unitId && row.questionId === draft.questionId)) continue;
    const fingerprint = payload.snapshot?.courseAssessmentFingerprint || "";
    if (fingerprint && draft.courseAssessmentFingerprint && fingerprint !== draft.courseAssessmentFingerprint) continue;
    state.quizDrafts[key] = draft.value;
    state.quizDraftRecovery[key] = draft;
  }
  normalizeFailedQuizReviews();
  const savedSurface = payload.snapshot;
  if (savedSurface?.currentUnitId && ['slide', 'interactive'].includes(savedSurface.learningSurface)) {
    // Only the authenticated server snapshot may restore a surface, never stale local UI fields.
    learningSurfaceRestore = { session, generation: learningSnapshotGeneration,
      unitId: savedSurface.currentUnitId, surface: savedSurface.learningSurface,
      sceneType: savedSurface.selectedKnowledgeScenes?.[savedSurface.currentUnitId] || '' };
  }
  learningSnapshotReady = true;
  persistStateLocally();
  lastSnapshotJson = snapshotContentJson(learningSnapshot());
  return true;
}

function queueLearningSnapshot(reason = "state_change") {
  if (!isSignedIn() || !learningSnapshotReady || learningSnapshotSyncPaused) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncLearningSnapshot(reason);
  }, 900);
}

async function performLearningSnapshotSync(reason = "manual") {
  if (!isSignedIn() || !learningSnapshotReady || learningSnapshotSyncPaused) return false;
  const session = learningSession();
  const snapshot = learningSnapshot();
  const snapshotJson = snapshotContentJson(snapshot);
  if (reason === "state_change" && snapshotJson === lastSnapshotJson) return true;
  try {
    const payload = await apiRequest("/api/learning/snapshot", {
      token: state.authToken,
      generation: learningSnapshotGeneration,
      baseRevision: learningSnapshotRevision,
      reason,
      snapshot
    }, { timeoutMs: 15000 });
    if (!learningSessionIsCurrent(session)) return false;
    setLearningSnapshotVersion(payload);
    for (const [key, draft] of Object.entries(state.quizDraftRecovery || {})) {
      if (JSON.stringify(snapshot.quizDrafts[key]) === JSON.stringify(draft.value)) {
        delete state.quizDraftRecovery[key];
      } else {
        draft.generation = learningSnapshotGeneration;
        draft.revision = learningSnapshotRevision;
      }
    }
    persistStateLocally();
    lastSnapshotJson = snapshotJson;
    clearLearningSnapshotRetry();
    learningSnapshotRetryAttempt = 0;
    learningSnapshotSyncError = "";
    renderLearningSyncStatus();
    return true;
  } catch (error) {
    if (!learningSessionIsCurrent(session)) return false;
    if (error.code === 'study_first_lesson_calibration_required') {
      await window.LearnerSetup?.refreshPreparation().catch(() => {});
      if (!learningSessionIsCurrent(session)) return false;
      if (firstLessonCalibrationBlocks(currentUnitId)) {
        renderAll();
        if (currentView === 'learn') focusFirstLessonCalibration();
      }
      return false;
    }
    if (
      error.code === "snapshot_generation_conflict"
      || error.code === "snapshot_revision_conflict"
    ) {
      clearLearningSnapshotRetry();
      preserveLearningConflict(error.code);
      try {
        await hydrateLearningState({ replace: true });
        if (!learningSessionIsCurrent(session)) return false;
        learningSnapshotSyncError = "另一页面或学习重置更新了记录。本页未同步内容已保留，请核对后继续。";
      } catch {
        if (!learningSessionIsCurrent(session)) return;
        learningSnapshotSyncError = "未同步内容已保留，暂时无法读取最新记录，请重试。";
      }
    } else {
      learningSnapshotSyncError = "部分学习记录尚未同步，内容已保存在本机。";
      if (learningSnapshotSyncErrorIsRetryable(error)) scheduleLearningSnapshotRetry();
    }
    renderLearningSyncStatus();
    console.warn("Learning snapshot sync failed:", error.message);
    return false;
  }
}

function learningSnapshotSyncErrorIsRetryable(error = {}) {
  const status = Number(error.status || 0);
  return !status
    || status === 408
    || status === 425
    || status === 429
    || status >= 500;
}

function clearLearningSnapshotRetry() {
  clearTimeout(learningSnapshotRetryTimer);
  learningSnapshotRetryTimer = null;
}

function scheduleLearningSnapshotRetry() {
  if (learningSnapshotRetryTimer || learningSnapshotRetryAttempt >= 5) return;
  const token = state.authToken;
  const delay = Math.min(300000, 30000 * 2 ** learningSnapshotRetryAttempt++);
  learningSnapshotRetryTimer = setTimeout(() => {
    learningSnapshotRetryTimer = null;
    if (
      token
      && token === state.authToken
      && isSignedIn()
      && learningSnapshotReady
      && !learningSnapshotSyncPaused
    ) {
      syncLearningSnapshot("retry_after_failure");
    }
  }, delay);
}

function preserveLearningConflict(reason) {
  const content = { reason, generation: learningSnapshotGeneration, revision: learningSnapshotRevision,
    courseAssessmentFingerprint: learningSnapshot().courseAssessmentFingerprint,
    quizDrafts: { ...(state.quizDrafts || {}) }, note: state.note || "" };
  state.learningConflicts = state.learningConflicts || [];
  if (JSON.stringify(state.learningConflicts.at(-1)?.content) !== JSON.stringify(content)) {
    state.learningConflicts.push({ at: new Date().toISOString(), content });
  }
  persistStateLocally();
}

function renderLearningSyncStatus() {
  if (typeof document === "undefined") return;
  let panel = document.querySelector("#learning-sync-status");
  if (!isSignedIn() || (!learningSnapshotSyncError && !state.learningConflicts?.length)) { panel?.remove(); return; }
  if (!panel) {
    const host = document.querySelector("#learn-view .player-top");
    if (!host) return;
    panel = document.createElement("details"); panel.id = "learning-sync-status"; host.after(panel);
  }
  panel.replaceChildren();
  const summary = document.createElement("summary");
  summary.textContent = state.learningConflicts?.length ? "有未同步内容，点击查看本机保留副本" : learningSnapshotSyncError;
  panel.append(summary);
  const message = document.createElement("p"); message.textContent = learningSnapshotSyncError || "这些副本只保存在本机，不会自动覆盖服务器记录。"; panel.append(message);
  for (const entry of state.learningConflicts || []) {
    const text = document.createElement("textarea"); text.readOnly = true; text.rows = 5;
    text.setAttribute("aria-label", "未同步的答案与笔记副本");
    text.value = `${entry.at}\n笔记：${entry.content.note}\n作答：${JSON.stringify(entry.content.quizDrafts, null, 2)}`;
    panel.append(text);
  }
  const retry = document.createElement("button"); retry.type = "button"; retry.textContent = "重新同步";
  retry.onclick = async () => {
    retry.disabled = true; learningSnapshotRetryAttempt = 0;
    try {
      if (!learningSnapshotReady) await hydrateLearningState({ replace: true });
      await syncLearningSnapshot("manual_retry");
    } catch { learningSnapshotSyncError = "暂时无法同步，请稍后再试。本机副本仍保留。"; }
    finally { retry.disabled = false; renderLearningSyncStatus(); }
  };
  panel.append(retry);
}

function resumePendingLearningSync() {
  if (!isSignedIn() || !learningSnapshotSyncError || learningSnapshotSyncPaused) return;
  learningSnapshotRetryAttempt = 0;
  clearLearningSnapshotRetry();
  if (learningSnapshotReady) syncLearningSnapshot("connection_restored");
}

function syncLearningSnapshot(reason = "manual") {
  learningSnapshotSyncChain = learningSnapshotSyncChain
    .catch(() => {})
    .then(() => performLearningSnapshotSync(reason));
  return learningSnapshotSyncChain;
}

async function pauseLearningSnapshotSync() {
  clearLearningSnapshotRetry();
  clearTimeout(syncTimer);
  await learningSnapshotSyncChain.catch(() => {});
  if (isSignedIn() && learningSnapshotReady && !learningSnapshotSyncPaused) {
    await performLearningSnapshotSync("before_pause");
  }
  learningSnapshotSyncPaused = true;
  clearLearningSnapshotRetry();
}

function resumeLearningSnapshotSync() {
  learningSnapshotSyncPaused = false;
}

function learningEventClientId() {
  if (globalThis.crypto?.randomUUID) return `learning-${globalThis.crypto.randomUUID()}`;
  return `learning-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function learningEventDeliveryRetryable(error = {}) {
  const status = Number(error.status || 0);
  return !status || status === 408 || status === 425 || status === 429 || status >= 500;
}

async function deliverLearningEvent(item, token, headers) {
  let lastError = null;
  for (let attempt = 0; attempt < learningEventMaxDeliveryAttempts; attempt += 1) {
    try {
      const receipt = await apiRequest("/api/learning/events", {
        token,
        events: [item]
      }, { timeoutMs: 10000, headers });
      if (receipt?.ok !== true || receipt.eventIds?.length !== 1) throw new Error("Incomplete learning event receipt");
      return receipt;
    } catch (error) {
      lastError = error;
      if (
        !learningEventDeliveryRetryable(error)
        || attempt + 1 >= learningEventMaxDeliveryAttempts
      ) break;
      const retryAfterMs = Math.max(0, Number(error.retryAfterSeconds || 0) * 1000);
      const delayMs = Math.max(learningEventRetryDelayMs * (attempt + 1), retryAfterMs)
        + Math.round(Math.random() * 250);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError || new Error("学习事件同步失败。");
}

async function trackLearningEvent(type, payload = {}, syncSnapshot = true) {
  if (!isSignedIn() || authTransitionInProgress) return;
  const token = state.authToken;
  const clientAt = new Date().toISOString();
  const eventPayload = payload && typeof payload === "object" && !Array.isArray(payload)
    ? {
        ...payload,
        timing: {
          ...(payload.timing || {}),
          clientAt: payload.timing?.clientAt || clientAt
        }
      }
    : { value: payload, timing: { clientAt } };
  if(window.OperationGuide?.context)eventPayload.operationGuide=window.OperationGuide.context;
  const item = {
    eventId: learningEventClientId(),
    type,
    learningGeneration: analyticsCurrentGeneration(),
    payload: eventPayload
  };
  eventPayload.eventId = item.eventId;
  const entry = { ...analyticsDeliveryScope(), token, type, learningGeneration: item.learningGeneration, event: eventPayload };
  const group = { ...entry, entries: [entry] };
  analyticsStorePending(entry);
  const deliveryId = ++analyticsDeliverySequence;
  analyticsInFlightGroups.set(deliveryId, group);
  const request = deliverLearningEvent(item, token, analyticsDeliveryHeaders(group))
    .then(receipt => analyticsAcknowledge(group, receipt));
  learningEventRequests.add(request);
  if (syncSnapshot && state.authToken === token && !authTransitionInProgress) {
    queueLearningSnapshot(type);
  }
  try {
    await request;
  } catch (error) {
    console.warn("Learning event sync failed:", error.message);
  } finally {
    analyticsInFlightGroups.delete(deliveryId);
    learningEventRequests.delete(request);
  }
}

async function waitForLearningEventSync(maxWaitMs = 20000) {
  const deadline = Date.now() + Math.max(1000, Number(maxWaitMs || 0));
  while (learningEventRequests.size && Date.now() < deadline) {
    const remaining = deadline - Date.now();
    await Promise.race([
      Promise.allSettled(Array.from(learningEventRequests)),
      new Promise((resolve) => setTimeout(resolve, Math.min(500, Math.max(0, remaining))))
    ]);
  }
  return learningEventRequests.size === 0;
}

async function loginParticipant(credentials = {}) {
  await pauseLearningSnapshotSync();
  persistStateLocally();

  try {
    const mode = credentials.mode === "register" ? "register" : "login";
    const payload = await apiRequest(
      mode === "register" ? "/api/auth/register" : "/api/auth/login",
      mode === "register"
        ? {
            inviteCode: credentials.inviteCode || "",
            cqCode: credentials.cqCode || "",
            nickname: credentials.nickname || "",
            email: credentials.email || "",
            registrationToken: credentials.registrationToken || "",
            password: credentials.password || ""
          }
        : {
            identifier: credentials.identifier || "",
            password: credentials.password || ""
          }
    );
    const lastPid = localStorage.getItem(LAST_PARTICIPANT_KEY);
    const newPid = payload.participant.participantId;
    const isSameUser = lastPid === newPid;
    let hasSavedState = isSameUser;

    if (!isSameUser) {
      clearPreviewKnowledgeSceneSelections();
      const oldGeneric = localStorage.getItem(STORAGE_KEY);
      if (oldGeneric && !localStorage.getItem(storageKeyFor(newPid))) {
        localStorage.setItem(storageKeyFor(newPid), oldGeneric);
        localStorage.removeItem(STORAGE_KEY);
      }

      const saved = localStorage.getItem(storageKeyFor(newPid));
      hasSavedState = Boolean(saved);
      if (saved) {
        const restored = JSON.parse(saved);
        delete restored.authToken;
        Object.assign(state, learningDefaults(), restored);
      } else {
        Object.assign(state, learningDefaults());
      }
      normalizeLearningStateCompatibility(state);
      currentChapterId = state.currentChapterId || chapters[0]?.id || "V14-C1";
      currentUnitId = state.currentUnitId || "";
      switchView("home");
    }

    state.participant = payload.participant;
    state.authToken = payload.token;
    multiSceneLearningRoute=null;courseIndex=null;
    await loadMultiSceneLearningRoute();buildCurriculum();
    sessionStorage.setItem(AUTH_TOKEN_KEY, payload.token);
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.setItem(LAST_PARTICIPANT_KEY, newPid);
    learningSnapshotGeneration = 0;
    learningSnapshotRevision = 0;
    await hydrateLearningState({ replace: !isSameUser && !hasSavedState });
    if (state.participant?.study?.status !== 'withdrawn' && typeof agenticRecoverInterruptedGrading === "function") {
      await agenticRecoverInterruptedGrading();
    }

    persistStateLocally();
    renderAll();
    setupInteractionTracking();
    resumeLearningSnapshotSync();
    await syncLearningSnapshot("login");
  } catch (error) {
    resumeLearningSnapshotSync();
    throw error;
  }
}

async function updateParticipantProfile(profile = {}) {
  if (!isSignedIn()) throw new Error("请先登录。");
  const payload = await apiRequest("/api/auth/profile", {
    token: state.authToken,
    nickname: profile.nickname || "",
    email: profile.email || ""
  });
  state.participant = payload.participant;
  saveState();
  renderAuth();
  addLog("更新了账号信息。");
  return payload.participant;
}

async function logoutParticipant() {
  if (authTransitionInProgress) return;
  authTransitionInProgress = true;
  const generation = ++logoutGeneration;
  clearLearningSnapshotRetry();
  learningSnapshotRetryAttempt = 0;
  learningSnapshotSyncError = "";
  clearTimeout(syncTimer);
  if (typeof analyticsEndParticipantSession === "function") {
    analyticsEndParticipantSession("logout");
  }

  // Everything the learner can see happens synchronously, first. The old order
  // awaited up to 80s of telemetry (20s analytics + 20s events + 15s + 15s
  // snapshot + 10s logout) before touching the UI, so a click looked like it did
  // nothing and the second click was swallowed by the disabled guard.
  const token = state.authToken;
  persistStateLocally();
  stopNarrationQueue();
  state.participant = null;
  learningSurfaceRestore = null;
  learningSnapshotGeneration = 0;
  learningSnapshotRevision = 0;
  learningSnapshotReady = false;
  onlinePeriodStart = null;
  clearPreviewKnowledgeSceneSelections();
  Object.assign(state, learningDefaults(), { participant: null });
  if (typeof submitInProgress !== "undefined") submitInProgress = null;
  renderLearningSyncStatus();
  currentChapterId = chapters[0]?.id || "V14-C1";
  currentUnitId = "";
  switchView("home");
  renderAuth();
  if (typeof setAuthMode === 'function') setAuthMode('login');
  showLogin();
  // state.authToken is deliberately left in place until the telemetry below
  // settles: the final snapshot is authenticated with it. The UI no longer shows
  // the participant, and the token is removed in the finally block.

  const pending = [];
  if (typeof analyticsFlushUntilSettled === "function") {
    pending.push(analyticsFlushUntilSettled(1500));
  } else if (typeof analyticsFlush === "function") {
    pending.push(analyticsFlush());
  }
  if (typeof waitForLearningEventSync === "function") {
    pending.push(waitForLearningEventSync(1500));
  }
  if (typeof syncLearningSnapshot === "function") {
    pending.push(Promise.resolve(syncLearningSnapshot("logout")).catch(() => {}));
  }
  try {
    await Promise.allSettled(pending);
    if (typeof pauseLearningSnapshotSync === "function") {
      await pauseLearningSnapshotSync().catch(() => {});
    }
    if (token) {
      await apiRequest("/api/auth/logout", { token }, { timeoutMs: 5000 }).catch(() => {});
    }
  } finally {
    if (generation === logoutGeneration) {
      state.authToken = "";
      sessionStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(LAST_PARTICIPANT_KEY);
      if (typeof resumeLearningSnapshotSync === "function") resumeLearningSnapshotSync();
      authTransitionInProgress = false;
    }
  }
}

function quizDraftKey(unitId, questionId) {
  return `${unitId}:${questionId}`;
}

function readQuizDraft(unitId, questionId, fallback = "") {
  const value = state.quizDrafts?.[quizDraftKey(unitId, questionId)];
  return value === undefined ? fallback : value;
}

function rememberQuizDraft(unitId, questionId, value) {
  state.quizDrafts = state.quizDrafts || {};
  state.quizDrafts[quizDraftKey(unitId, questionId)] = value;
  state.quizDraftRecovery = state.quizDraftRecovery || {};
  state.quizDraftRecovery[quizDraftKey(unitId, questionId)] = {
    unitId, questionId, value,
    courseAssessmentFingerprint: learningSnapshot().courseAssessmentFingerprint,
    generation: learningSnapshotGeneration, revision: learningSnapshotRevision
  };
  saveState();
}

function quizRecordsForUnit(unitId) {
  const history = (state.quizResults || []).filter((row) => row.unitId === unitId);
  const persisted = state.quizAttempts?.[unitId]?.records || [];
  return [...history, ...persisted];
}

function rememberQuizAttempt(unit, records = []) {
  if (!unit?.id) return;
  state.quizAttempts = state.quizAttempts || {};
  state.quizAttempts[unit.id] = {
    unitId: unit.id,
    chapterId: unit.chapterId,
    unitLabel: unit.label,
    phase: unit.assessmentPhase || "",
    adaptiveFormative: Boolean(unit.adaptiveFormative),
    submittedAt: beijingNow(),
    records
  };
}

function quizResponseHasValue(question = {}, value) {
  if (question.type === "multiple") return Array.isArray(value) && value.length > 0;
  return value !== undefined && value !== null && String(value).trim() !== "";
}

function restoredQuizResultFromDraft(unit, question, index = 0) {
  const fallback = question.type === "multiple" ? [] : "";
  const draft = readQuizDraft(unit.id, question.id, fallback);
  if (!quizResponseHasValue(question, draft)) return null;

  if (question.type === "short_answer") {
    return {
      mode: "short_answer",
      response: String(draft),
      isCorrect: null,
      status: "pending_review",
      score: null,
      maxScore: question.points || 0,
      restoredFromDraft: true,
      questionId: question.id,
      questionIndex: index
    };
  }

  const selected = question.type === "multiple" ? [...draft] : [draft];
  const answer = [...(question.answer || [])].sort();
  const isCorrect = JSON.stringify([...selected].sort()) === JSON.stringify(answer);
  return {
    mode: question.type,
    response: question.type === "multiple" ? selected : selected[0],
    isCorrect,
    status: isCorrect ? "correct" : "incorrect",
    score: isCorrect ? question.points || 0 : 0,
    maxScore: question.points || 0,
    restoredFromDraft: true,
    questionId: question.id,
    questionIndex: index
  };
}

async function loadChapterManifest(chapterId) {
  if (isMultiSceneLearningRoute()) {
    await loadMultiSceneLearningRoute();
    return null;
  }
  if (manifests.has(chapterId)) return manifests.get(chapterId);
  if (manifestPromises.has(chapterId)) return manifestPromises.get(chapterId);

  const chapter = chapters.find((item) => item.id === chapterId) || chapters[0];
  const promise = (async () => {
    try {
      const manifest = await fetchJson(`resources/open-maic/${chapter.id}/index.json`, `${chapter.label} index 加载失败`);
      manifests.set(chapter.id, manifest);
      buildCurriculum();
      return manifest;
    } catch (error) {
      console.warn(`${chapter.label} lightweight index unavailable`, error);
      throw new Error(`${chapter.label} 轻量索引加载失败，请检查 resources/open-maic/${chapter.id}/index.json 是否已部署。`);
    } finally {
      manifestPromises.delete(chapter.id);
    }
  })();
  manifestPromises.set(chapter.id, promise);
  return promise;
}

async function ensureChapterLoaded(chapterId, options = {}) {
  const alreadyLoaded=isMultiSceneLearningRoute()?Boolean(multiSceneLearningRoute):manifests.has(chapterId);
  if (!alreadyLoaded && options.showLoading !== false) {
    const chapter = chapters.find((item) => item.id === chapterId) || chapters[0];
    renderLoadingStatus(chapter.label);
  }
  if (isMultiSceneLearningRoute()) {
    await loadMultiSceneLearningRoute();
    buildCurriculum();
    return;
  }
  await loadChapterManifest(chapterId);
  buildCurriculum();
}

async function loadCourseIndex() {
  if (courseIndex) return courseIndex;
  if (isMultiSceneLearningRoute()) {
    await loadMultiSceneLearningRoute();
    return courseIndex;
  }
  try {
    courseIndex = await fetchJson(COURSE_INDEX_PATH, "course-index 加载失败");
  } catch (error) {
    console.warn("Course index unavailable; metrics will use loaded chapters only.", error);
    courseIndex = { chapters: [], totals: null };
  }
  return courseIndex;
}

function chapterStats(chapterId) {
  return courseIndex?.chapters?.find((chapter) => chapter.id === chapterId) || null;
}

function totalMainUnitCount() {
  if (isMultiSceneLearningRoute()) return allUnits().length || courseIndex?.totals?.knowledgePoints || 0;
  const chapterCount = courseIndex?.chapters?.length || curriculum.length || chapters.length;
  const coreCount = AGENTIC_CORE_SCENE_ORDERS.length;
  return chapterCount && coreCount ? chapterCount * coreCount : allUnits().length || 0;
}

function unitCountsTowardProgress(unit) {
  return Boolean(unit) && (
    state.completed.includes(unit.id) ||
    (typeof agenticIsSkipped === "function" && agenticIsSkipped(unit.id))
  );
}

function isMainUnitId(id = "") {
  if (isMultiSceneLearningRoute()) return Boolean(findMainUnit(id));
  return chapters.some((chapter) => id.startsWith(`${chapter.id}-scene-`));
}

function scheduleChapterPrefetch() {
  if (isMultiSceneLearningRoute()) return;
  if (prefetchStarted) return;
  prefetchStarted = true;
  const queue = chapters.map((chapter) => chapter.id).filter((id) => !manifests.has(id));
  const loadNext = () => {
    const chapterId = queue.shift();
    if (!chapterId) return;
    loadChapterManifest(chapterId)
      .then(() => {
        buildCurriculum();
        renderMetrics();
        renderChapters();
        renderLessons();
        if (currentView === "library") renderLibrary();
        if (currentView === "progress") renderProgress();
      })
      .catch((error) => console.warn("Chapter prefetch failed:", chapterId, error))
      .finally(() => window.setTimeout(loadNext, 80));
  };
  window.setTimeout(loadNext, 120);
}

function preloadChapterResources(chapterId) {
  // Large interactive lessons and audio are loaded only when the learner opens them.
}

function renderLoadingStatus(chapterLabel = "课程") {
  if (!els.lessonPlayer) return;
  els.lessonPlayer.innerHTML = `
    <div class="empty-state loading-state" role="status" aria-live="polite">
      <h2>正在加载课程资源</h2>
      <p>正在读取「${escapeHtml(chapterLabel)}」的课程内容、互动实验和测验数据。</p>
      <progress aria-label="资源加载中" style="width:100%"></progress>
      <small>互动实验和音频会在打开时按需读取。</small>
    </div>
  `;
}

function buildCurriculum() {
  if (isMultiSceneLearningRoute()) {
    curriculum = buildMultiSceneLearningCurriculum();
  } else {
    curriculum = chapters.map(buildChapter);
  }

  const currentChapter = getChapter();
  if (currentChapter?.units?.length && (!currentUnitId || !findMainUnit(currentUnitId))) {
    currentUnitId = currentChapter.units[0].id;
  }
}

function buildMultiSceneLearningCurriculum() {
  const moduleChapters = multiSceneRouteModuleChapters(multiSceneLearningRoute);
  const routeChapters = moduleChapters.length ? moduleChapters : (multiSceneLearningRoute?.chapters || []);
  if (!routeChapters.length) {
    return chapters.map((chapter) => ({ ...chapter, units: [], allUnits: [], loaded: false }));
  }
  return routeChapters.map((routeChapter, chapterIndex) => buildMultiSceneLearningChapter(routeChapter, chapterIndex));
}

function openMaicQuestionKnowledgePointIds(question = {}) {
  const explicit = question.knowledgePointIds || question.knowledge_point_ids || question.coachHint?.knowledgePointIds || [];
  return Array.isArray(explicit) ? explicit.filter(Boolean) : [];
}

function openMaicQuestionSource(question = {}) {
  return QuizQuestionOrder.questionSource(question);
}

function openMaicShouldHideQuestion(question = {}, phase = "") {
  return QuizQuestionOrder.shouldHideQuestion(question, phase);
}

function openMaicQuestionDifficultyRank(question = {}) {
  return QuizQuestionOrder.difficultyRank(question);
}

function openMaicSortedQuestions(questions = [], phase = "") {
  return QuizQuestionOrder.orderQuestions(questions, phase);
}

function openMaicQuizFlowForPhase(flow = {}, phase = "") {
  const questions = openMaicSortedQuestions(flow.questions || [], phase);
  return {
    ...flow,
    questions,
    originalQuestionCount: (flow.questions || []).length,
    filteredQuestionCount: questions.length
  };
}

function openMaicReviewHasCourseware(routeChapter = {}) {
  const review = routeChapter.flow?.review || {};
  return Boolean(
    review.canvas ||
    review.slides?.length ||
    review.sections?.length ||
    review.cards?.length ||
    review.items?.length ||
    review.htmlPath ||
    review.resourceCandidates?.length ||
    review.courseware ||
    review.content
  );
}

function openMaicFormativeMidpointIndex(routeChapter = {}, allKnowledgePoints = []) {
  if (!allKnowledgePoints.length) return 0;
  const fallback = Math.max(1, Math.ceil(allKnowledgePoints.length / 2));
  const modules = routeChapter.modules || [];
  const moduleBoundaries = [];
  let seen = 0;
  modules.forEach((module) => {
    seen += (module.knowledgePoints || []).length;
    if (seen > 0 && seen < allKnowledgePoints.length) moduleBoundaries.push(seen);
  });
  if (!moduleBoundaries.length) return fallback;
  return moduleBoundaries.reduce((best, next) => {
    const bestDistance = Math.abs(best - fallback);
    const nextDistance = Math.abs(next - fallback);
    return nextDistance < bestDistance ? next : best;
  }, moduleBoundaries[0]);
}

function openMaicFormativeQuizFlow(routeChapter = {}, allKnowledgePoints = [], formativeIndex = 0) {
  const flow = routeChapter.flow?.formativeQuiz || {};
  const splitIndex = Math.max(0, Math.min(formativeIndex, allKnowledgePoints.length));
  const learnedIds = new Set(allKnowledgePoints.slice(0, splitIndex).map((entry) => entry.knowledgePoint?.id).filter(Boolean));
  const bridgeIds = new Set(allKnowledgePoints.slice(splitIndex).map((entry) => entry.knowledgePoint?.id).filter(Boolean));
  const questions = openMaicSortedQuestions(flow.questions || [], "formative");
  const reviewQuestions = questions.filter((question) => openMaicQuestionKnowledgePointIds(question).some((id) => learnedIds.has(id)));
  const bridgeQuestions = questions.filter((question) => openMaicQuestionKnowledgePointIds(question).some((id) => bridgeIds.has(id)));
  return {
    ...flow,
    title: "本节检测：回顾已学，预告后学",
    questions,
    midCourse: true,
    coveredKnowledgePointIds: [...learnedIds],
    bridgeKnowledgePointIds: [...bridgeIds],
    reviewQuestionCount: reviewQuestions.length,
    bridgeQuestionCount: bridgeQuestions.length,
    originalQuestionCount: (flow.questions || []).length,
    filteredQuestionCount: questions.length
  };
}

function multiSceneRouteModuleUnits(module = {}) {
  const knowledgeCount = (module.knowledgePoints || []).length;
  return new Array(knowledgeCount + 4).fill(null);
}

function buildMultiSceneLearningChapter(routeChapter, chapterIndex = 0) {
  const chapter = normalizeOpenMaicChapter(routeChapter, chapterIndex);
  const units = [];
  let sceneOrder = 1;
  const modules = routeChapter.modules || [];
  const allKnowledgePoints = modules.flatMap((module, moduleIndex) => (module.knowledgePoints || []).map((knowledgePoint, kpIndex) => ({ module, moduleIndex, knowledgePoint, kpIndex })));
  units.push(createOpenMaicQuizUnit(chapter, routeChapter, "pre", sceneOrder++, -1));
  allKnowledgePoints.forEach((entry, index) => {
    units.push(createOpenMaicKnowledgeUnit(chapter, entry.module, entry.knowledgePoint, entry.kpIndex, sceneOrder++, entry.moduleIndex));
    // Keep the authoritative diagnostic reachable. The learner may skip it at
    // the knowledge transition; an ungraded surface widget cannot replace it.
    units.push(createOpenMaicKnowledgeCheckUnit(chapter, entry.module, entry.knowledgePoint, sceneOrder++, entry.moduleIndex));
  });
  if (openMaicReviewHasCourseware(routeChapter)) units.push(createOpenMaicReviewUnit(chapter, routeChapter, sceneOrder++, -1));
  units.push(createOpenMaicQuizUnit(chapter, routeChapter, "post", sceneOrder++, -1));

  return {
    ...chapter,
    routeChapter,
    modules: routeChapter.modules || [],
    manifest: null,
    units,
    allUnits: units,
    loaded: true
  };
}

function createOpenMaicKnowledgeCheckUnit(chapter, module, knowledgePoint, sceneOrder, moduleIndex) {
  const rawFlow = knowledgePoint.formativeQuiz || {};
  const flow = openMaicQuizFlowForPhase(rawFlow, "formative");
  return {
    id: `${knowledgePoint.id}-formative`,
    kind: "quiz",
    chapterId: chapter.id,
    moduleId: module.id,
    moduleTitle: module.title,
    moduleOrder: moduleIndex + 1,
    sceneOrder,
    flowKind: "core",
    flowLabel: knowledgePoint.id,
    label: `检测：${knowledgePoint.name}`,
    summary: `用本节检测检查对「${knowledgePoint.name}」的理解`,
    type: "quiz",
    assessmentPhase: "formative",
    adaptiveFormative: rawFlow.adaptive === true,
    knowledgePointId: knowledgePoint.id,
    placeholderQuiz: !(flow.questions || []).length,
    conceptClusterId: knowledgePoint.id,
    conceptClusterLabel: knowledgePoint.name,
    conceptClusterFocus: knowledgePoint.goal || "",
    representation: "assessment",
    scenarioType: "check",
    difficultyBand: flow.difficulty || "medium",
    scene: {
      type: "quiz",
      title: readableRouteText(flow.title, `知识点检测：${knowledgePoint.name}`),
      order: sceneOrder,
      content: {
        questions: flow.questions || [],
        quizConfig: flow,
        knowledgePoint,
        adaptiveFormative: rawFlow.adaptive === true
      },
      actions: []
    }
  };
}

function createOpenMaicQuizUnit(chapter, module, phase, sceneOrder, moduleIndex, flowOverride = null) {
  const rawFlow = flowOverride || module.flow?.[phase === "pre" ? "preQuiz" : phase === "post" ? "postQuiz" : "formativeQuiz"] || {};
  const flow = openMaicQuizFlowForPhase(rawFlow, phase);
  const label = phaseText(phase);
  const readableTitle = readableRouteText(flow.title, `${module.id} ${label}`);
  const stepLabel = multiSceneQuizStepLabel(phase);
  return {
    id: `${module.id}-${phase}`,
    kind: "quiz",
    chapterId: chapter.id,
    moduleId: module.id,
    moduleTitle: module.title,
    moduleOrder: moduleIndex + 1,
    sceneOrder,
    flowKind: "core",
    flowLabel: module.id,
    label: stepLabel,
    summary: `${module.title} · ${readableTitle}`,
    type: "quiz",
    assessmentPhase: phase,
    placeholderQuiz: !(flow.questions || []).length,
    conceptClusterId: module.id,
    conceptClusterLabel: module.title,
    conceptClusterFocus: module.coreQuestion || "",
    representation: "assessment",
    scenarioType: phase === "pre" ? "diagnose" : phase === "post" ? "transfer" : "check",
    difficultyBand: flow.difficulty || "medium",
    scene: {
      type: "quiz",
      title: readableTitle,
      order: sceneOrder,
      content: {
        questions: flow.questions || [],
        quizConfig: flow,
        placeholder: true
      },
      actions: []
    }
  };
}

function multiSceneQuizStepLabel(phase = "") {
  return {
    pre: "知识前测",
    formative: "本节检测",
    post: "结业后测"
  }[phase] || phaseText(phase) || "测验";
}

function readableRouteText(value = "", fallback = "") {
  const text = String(value || "").trim();
  if (!text || /\?{2,}/.test(text)) return fallback;
  return text.replace(/证据(?:链)?回看/g, "学习要点回顾");
}

function createOpenMaicKnowledgeUnit(chapter, module, knowledgePoint, kpIndex, sceneOrder, moduleIndex) {
  const candidates = normalizeResourceCandidates(knowledgePoint.resourceCandidates || []);
  const rawFlow = knowledgePoint.formativeQuiz || {};
  const formativeQuestions = Array.isArray(rawFlow.questions) ? rawFlow.questions : [];
  return {
    id: knowledgePoint.id,
    kind: "knowledge",
    chapterId: chapter.id,
    moduleId: module.id,
    moduleTitle: module.title,
    moduleOrder: moduleIndex + 1,
    knowledgeIndex: kpIndex + 1,
    sceneOrder,
    flowKind: "core",
    flowLabel: module.id,
    label: knowledgePoint.name,
    summary: compactKnowledgeGoal(knowledgePoint, module),
    type: "knowledge",
    assessmentPhase: "",
    conceptClusterId: knowledgePoint.id,
    conceptClusterLabel: knowledgePoint.name,
    conceptClusterFocus: knowledgePoint.goal || module.coreQuestion || "",
    representation: "mixed",
    scenarioType: "student_choice",
    difficultyBand: "core",
    resourceCandidates: candidates,
    formativeQuiz: rawFlow,
    inSituProbes: formativeQuestions,
    scene: {
      type: "knowledge",
      title: knowledgePoint.name,
      order: sceneOrder,
      content: {
        chapter,
        module,
        knowledgePoint: {
          ...knowledgePoint,
          resourceCandidates: candidates,
          formativeQuiz: rawFlow,
          inSituProbes: formativeQuestions
        },
        interactionTypes: routeInteractionTypes()
      },
      actions: []
    }
  };
}

function createOpenMaicReviewUnit(chapter, module, sceneOrder, moduleIndex) {
  return {
    id: `${module.id}-review`,
    kind: "review",
    chapterId: chapter.id,
    moduleId: module.id,
    moduleTitle: module.title,
    moduleOrder: moduleIndex + 1,
    sceneOrder,
    flowKind: "core",
    flowLabel: module.id,
    label: "学习要点回顾",
    summary: `${module.title} · 学习要点回顾`,
    type: "slide",
    assessmentPhase: "",
    conceptClusterId: module.id,
    conceptClusterLabel: module.title,
    conceptClusterFocus: module.coreQuestion || "",
    representation: "verbal",
    scenarioType: "review",
    difficultyBand: "core",
    scene: {
      type: "slide",
      title: readableRouteText(module.flow?.review?.title, "全课整理：学习要点回顾"),
      order: sceneOrder,
      content: {
        routeReview: true,
        module
      },
      actions: []
    }
  };
}

function normalizeResourceCandidates(candidates = []) {
  return [...candidates]
    .filter((candidate) => candidate?.root && candidate?.file)
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
}

function knowledgeInteractionTypes(unit) {
  const types=unit?.scene?.content?.interactionTypes || routeInteractionTypes();
  return coreLearningTaskEnabled(unit)
    ? [{id:'core',title:'核心互动',label:'核心互动',widgetType:'core'},...types.filter(t=>t.id!=='core'&&t.id!==window.CoreLearningTask.originalScenes?.[unit.id]?.sceneType)]
    : types;
}

function coreLearningTaskEnabled(unit) {
  if(unit?.type!=='knowledge'||!window.CoreLearningTask?.definitions[unit.id])return false;
  if(window.StudyEntry)return true;
  if(!isSignedIn()||window.LearnerSetup?.enrollment?.status==='active')return false;
  const prior=state.analytics?.interactionEvidence?.[unit.id];
  return !(state.completed||[]).includes(unit.id)||Boolean(prior?.coreOriginal?.events?.length||prior?.coreTask?.complete);
}

function knowledgeResourceCandidate(unit, typeId = "") {
  if(typeId==='core'&&coreLearningTaskEnabled(unit)){
    const definition=window.CoreLearningTask.definitions[unit.id];
    const native=window.CoreLearningTask.originalScenes?.[unit.id];
    if(native&&!window.CoreLearningActivity?.usingLegacy?.(unit)){
      const original=knowledgeResourceCandidate(unit,native.sceneType);
      if(original)return {...original,type:'core',widgetType:'core',nativeSceneType:native.sceneType,coreSceneVersion:window.CoreLearningActivity?.originalSceneVersion?.(unit)||window.CoreLearningTask.originalVersion,
        title:native.title,description:native.instruction};
    }
    return {type:'core',widgetType:'core',root:'core-learning',file:definition.id,title:definition.title,
      description:definition.premise,teachingContext:{task:definition.experiment,objective:definition.topic,fact:definition.feedback}};
  }
  const candidates = unit?.resourceCandidates || unit?.scene?.content?.knowledgePoint?.resourceCandidates || [];
  if (!typeId) return candidates[0] || null;
  const type = knowledgeInteractionTypes(unit).find((item) => item.id === typeId) || {};
  const aliases = new Set([typeId, type.widgetType, type.id]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase()));
  if (aliases.has("mindmap")) aliases.add("diagram");
  if (aliases.has("diagram")) aliases.add("mindmap");
  if (aliases.has("3d")) aliases.add("visualization3d");
  if (aliases.has("visualization3d")) aliases.add("3d");
  return candidates.find((candidate) => {
    const candidateType = String(candidate?.type || "").toLowerCase();
    const widgetType = String(candidate?.widgetType || "").toLowerCase();
    return aliases.has(candidateType) || aliases.has(widgetType);
  }) || null;
}

// The saved route remains "core"; the actual OpenMAIC widget determines
// assistance context and semantic evidence.
function effectiveKnowledgeSceneType(unit,typeId=selectedKnowledgeSceneType(unit)){
  return typeId==='core'?(knowledgeResourceCandidate(unit,typeId)?.nativeSceneType||'core'):typeId;
}

function knowledgeSceneRecommendation(unit) {
  if (!unit || unit.type !== "knowledge" || typeof SceneRecommender === "undefined") {
    return { ranked: [], recommended: null };
  }
  const content = unit.scene?.content || {};
  const knowledgePoint = content.knowledgePoint || {};
  const module = content.module || {};
  const evidence = state.analytics?.interactionEvidence?.[unit.id] || {};
  const masteryLevel = typeof agenticKnowledgeMasteryForUnit === "function"
    ? agenticKnowledgeMasteryForUnit(unit.id)
    : null;
  const reviewMode = typeof agenticKnowledgeReviewMode === "function"
    ? agenticKnowledgeReviewMode(unit.id)
    : false;
  return SceneRecommender.rank({
    knowledgePoint: {
      id: unit.id,
      name: knowledgePoint.name || unit.label,
      goal: knowledgePoint.goal || unit.conceptClusterFocus || "",
      misconception: knowledgePoint.misconception || "",
      coreQuestion: module.coreQuestion || "",
      moduleTitle: module.title || unit.moduleTitle || ""
    },
    candidates: unit.resourceCandidates || knowledgePoint.resourceCandidates || [],
    masteryLevel,
    experiencedTypes: evidence.experiencedSceneTypes || [],
    reviewMode
  });
}

function knowledgeSceneDisplayLabel(typeOrId = "") {
  const type = typeof typeOrId === "object"
    ? typeOrId
    : { id: String(typeOrId || "") };
  const id = type.id === "diagram" ? "mindMap" : type.id;
  return {
    core: "核心互动",
    simulation: "动手调一调",
    game: "找错并改正",
    mindMap: "知识怎么连",
    visualization3d: "换个角度看"
  }[id] || type.title || type.label || id || "互动场景";
}

function selectedKnowledgeSceneType(unit) {
  if (!unit?.id) return "";
  state.selectedKnowledgeScenes = state.selectedKnowledgeScenes || {};
  previewKnowledgeScenes = previewKnowledgeScenes || {};
  const types = knowledgeInteractionTypes(unit);
  const canPersist = typeof agenticUnitCompletionAllowed !== "function"
    || agenticUnitCompletionAllowed(unit.id);
  if (typeof KnowledgeSceneSelection !== "undefined") {
    const selected=KnowledgeSceneSelection.selectedTypeForAccess(
      unit.id,
      state.selectedKnowledgeScenes,
      previewKnowledgeScenes,
      types,
      canPersist
    );
    if(coreLearningTaskEnabled(unit)&&selected&&selected!=='core'&&!window.CoreLearningActivity?.alternateAllowed(unit,selected))return 'core';
    return selected || (coreLearningTaskEnabled(unit)?'core':'');
  }
  const validIds = new Set(types.map((type) => type.id));
  const selections = canPersist ? state.selectedKnowledgeScenes : previewKnowledgeScenes;
  const existing = selections[unit.id];
  if(coreLearningTaskEnabled(unit)&&existing&&existing!=='core'&&!window.CoreLearningActivity?.alternateAllowed(unit,existing))return 'core';
  return existing && validIds.has(existing) ? existing : coreLearningTaskEnabled(unit)?'core':'';
}

function clearPreviewKnowledgeSceneSelections(unitId = "") {
  previewKnowledgeScenes = previewKnowledgeScenes || {};
  if (unitId) {
    delete previewKnowledgeScenes[unitId];
    return;
  }
  previewKnowledgeScenes = {};
}

function clearKnowledgeSceneSelectionForUnit(unitId = "") {
  if (!unitId) return;
  state.selectedKnowledgeScenes = state.selectedKnowledgeScenes || {};
  delete state.selectedKnowledgeScenes[unitId];
  clearPreviewKnowledgeSceneSelections(unitId);
}

function setKnowledgeSceneType(unitId, typeId) {
  const unit = getUnit(unitId);
  if (!unit || unit.type !== "knowledge") return false;
  if(coreLearningTaskEnabled(unit)&&typeId===window.CoreLearningTask.originalScenes?.[unit.id]?.sceneType&&!window.CoreLearningActivity?.usingLegacy?.(unit))typeId='core';
  if(currentUnitId===unitId&&selectedKnowledgeSceneType(unit)!==typeId&&window.TaskSupport?.canSwitchScene(effectiveKnowledgeSceneType(unit,typeId))===false)return false;
  if(coreLearningTaskEnabled(unit)&&typeId!=='core'&&!window.CoreLearningActivity?.alternateAllowed(unit,typeId))return false;
  const types = knowledgeInteractionTypes(unit);
  state.selectedKnowledgeScenes = state.selectedKnowledgeScenes || {};
  previewKnowledgeScenes = previewKnowledgeScenes || {};
  const canPersist = typeof agenticUnitCompletionAllowed !== "function"
    || agenticUnitCompletionAllowed(unit.id);
  const result = typeof KnowledgeSceneSelection !== "undefined"
    ? KnowledgeSceneSelection.recordSelectionForAccess(
        unit.id,
        state.selectedKnowledgeScenes,
        previewKnowledgeScenes,
        typeId,
        types,
        canPersist
      )
    : (() => {
        const target = canPersist ? state.selectedKnowledgeScenes : previewKnowledgeScenes;
        const valid = types.some((type) => type.id === typeId);
        if (!valid || target[unit.id] === typeId) return { changed: false, persisted: canPersist };
        target[unit.id] = typeId;
        if (canPersist) delete previewKnowledgeScenes[unit.id];
        else delete state.selectedKnowledgeScenes[unit.id];
        return { changed: true, persisted: canPersist };
      })();
  if (!result.changed) return false;

  if (currentUnitId === unit.id && typeof analyticsLeaveUnit === "function") {
    analyticsLeaveUnit("switch_knowledge_scene");
  }
  if (result.persisted) saveState();
  const selected = types.find((type) => type.id === typeId);
  const candidate = knowledgeResourceCandidate(unit, typeId);
  if (currentUnitId === unit.id && typeof analyticsResumeUnitTimer === "function") {
    analyticsResumeUnitTimer(unit);
  }
  trackLearningEvent("select_knowledge_scene", {
    unitId: unit.id,
    chapterId: unit.chapterId,
    moduleId: unit.moduleId,
    knowledgePoint: unit.label,
    sceneType: typeId,
    sceneLabel: knowledgeSceneDisplayLabel(selected || typeId),
    resourceTitle: candidate?.title || "",
    hasResource: Boolean(candidate),
    previewOnly: !result.persisted
  }, result.persisted);
  analyticsTrack("knowledge_scene_select", {
    data: {
      unitId: unit.id,
      chapterId: unit.chapterId,
      moduleId: unit.moduleId,
      knowledgePoint: unit.label,
      sceneType: typeId,
      sceneLabel: knowledgeSceneDisplayLabel(selected || typeId),
      resourceTitle: candidate?.title || "",
      hasResource: Boolean(candidate),
      previewOnly: !result.persisted
    }
  });
  return true;
}

function buildChapter(chapter) {
    const manifest = manifests.get(chapter.id);
  if (!manifest) {
    return {
      ...chapter,
      manifest: null,
      units: [],
      allUnits: [],
      loaded: false
    };
  }

    const quizTotal = manifest.scenes.filter((scene) => scene.type === "quiz").length;
    let quizIndex = 0;
    const scenes = manifest.scenes.map((scene, index) => {
      const assessmentPhase = scene.type === "quiz" ? assessmentPhaseFor(quizIndex++, quizTotal) : "";
      const sceneOrder = scene.order || index + 1;
      const metadata = typeof inferredSceneMetadata === "function" ? inferredSceneMetadata(chapter.id, scene, sceneOrder, assessmentPhase) : {};
      Object.assign(scene, metadata);
      const isCorePath = AGENTIC_CORE_SCENE_ORDERS.includes(sceneOrder);
      return {
        id: `${chapter.id}-scene-${sceneOrder}`,
        kind: "scene",
        chapterId: chapter.id,
        scene,
        sceneOrder,
        flowKind: isCorePath ? "core" : "adaptive",
        flowLabel: isCorePath ? "核心路径" : (AGENTIC_ADAPTIVE_SCENE_LABELS[sceneOrder] || "新加课件"),
        label: summarizeScene(scene, index, assessmentPhase),
        summary: describeScene(scene),
        type: scene.type,
        assessmentPhase,
        conceptClusterId: metadata.conceptClusterId || "",
        conceptClusterLabel: metadata.conceptClusterLabel || "",
        conceptClusterFocus: metadata.conceptClusterFocus || "",
        representation: metadata.representation || "",
        scenarioType: metadata.scenarioType || "",
        difficultyBand: metadata.difficultyBand || ""
      };
    });
    const coreUnits = scenes.filter((unit) => unit.flowKind === "core");
    const orderedScenes = orderMainScenes(coreUnits);

    return {
      ...chapter,
      manifest,
      units: coreUnits,
      allUnits: orderedScenes,
      loaded: true
    };
}

function orderMainScenes(scenes) {
  const pre = scenes.filter((unit) => unit.assessmentPhase === "pre");
  const rest = scenes.filter((unit) => unit.assessmentPhase !== "pre");
  return [...pre, ...rest];
}

function assessmentPhaseFor(index, total) {
  if (index === 0) return "pre";
  if (index === total - 1) return "post";
  return "formative";
}

function phaseText(phase) {
  return {
    pre: "前测",
    formative: "本节检测",
    post: "后测"
  }[phase] || "";
}

function phaseGoal(phase) {
  return {
    pre: "先了解你已有的认识。请独立作答，不确定可以选“我不会”。",
    formative: "请独立完成这组题；提交后可以查看解析、和知点讨论。",
    post: "回顾本章所学，请独立作答，不确定可以选“我不会”。"
  }[phase] || "";
}

function summarizeScene(scene, index, assessmentPhase = "") {
  if (scene.type === "quiz") {
    return phaseText(assessmentPhase) || (index === 0 ? "前测" : "阶段测");
  }

  if (scene.type === "slide") {
    if (/地图|路线/.test(scene.title)) return "概念地图";
    if (/公式|桥/.test(scene.title)) return "公式桥";
    if (/复盘|兜底|检查/.test(scene.title)) return "复盘页";
    return "讲解页";
  }

  return `实验：${compactTitle(scene.title)}`;
}

function compactTitle(title) {
  return title
    .replace(/^.*?：/, "")
    .replace(/实验|挑战|游戏|探针|同步器|生成器|分类器|播放器|仪表盘|可视化|大作战|大比拼|闯关|扫描仪/g, "")
    .replace(/^\d+_/, "")
    .replace(/\.html$/, "")
    .slice(0, 12);
}

function describeScene(scene) {
  if (scene.type === "quiz") return "站内整页答题，提交后记录学习证据。";
  if (scene.type === "slide") return "概念讲解，配合教师旁白。";
  return "站内互动实验。";
}

function learningClusterForUnit(unit) {
  if (!unit) return null;
  if (unit.conceptClusterId) {
    const chapter = getChapter(unit.chapterId);
    return learningClustersForChapter(chapter).find((cluster) => cluster.id === unit.conceptClusterId) || {
      id: unit.conceptClusterId,
      label: unit.conceptClusterLabel || "学习小节",
      focus: unit.conceptClusterFocus || "同一知识点的多场景学习。",
      orders: [unit.sceneOrder],
      chapterId: unit.chapterId
    };
  }
  const template = (typeof learningClusterTemplatesForChapter === "function" ? learningClusterTemplatesForChapter(unit.chapterId) : [])
    .find((cluster) => cluster.orders.includes(unit.sceneOrder));
  if (!template) return null;
  return { ...template, chapterId: unit.chapterId };
}

function learningClustersForChapter(chapter) {
  const units = typeof agenticDisplayUnitsForChapter === "function"
    ? agenticDisplayUnitsForChapter(chapter)
    : (chapter?.allUnits || chapter?.units || []);
  const metadataGroups = new Map();
  (units || []).forEach((unit) => {
    if (!unit.conceptClusterId) return;
    const item = metadataGroups.get(unit.conceptClusterId) || {
      id: unit.conceptClusterId,
      label: unit.conceptClusterLabel || "学习小节",
      focus: unit.conceptClusterFocus || "同一知识点的多场景学习。",
      chapterId: chapter?.id || unit.chapterId || "",
      orders: [],
      units: [],
      completed: 0,
      active: false,
      source: "metadata"
    };
    item.orders.push(unit.sceneOrder);
    item.units.push(unit);
    if (unitCountsTowardProgress(unit)) item.completed += 1;
    if (unit.id === currentUnitId) item.active = true;
    metadataGroups.set(unit.conceptClusterId, item);
  });
  if (metadataGroups.size) {
    return Array.from(metadataGroups.values())
      .map((cluster) => ({ ...cluster, orders: Array.from(new Set(cluster.orders)).sort((a, b) => a - b), units: cluster.units.sort((a, b) => a.sceneOrder - b.sceneOrder) }))
      .sort((a, b) => (a.orders[0] || 0) - (b.orders[0] || 0));
  }
  const byOrder = new Map((units || []).map((unit) => [unit.sceneOrder, unit]));
  return (typeof learningClusterTemplatesForChapter === "function" ? learningClusterTemplatesForChapter(chapter?.id) : [])
    .map((template) => {
      const clusterUnits = template.orders.map((order) => byOrder.get(order)).filter(Boolean);
      const completed = clusterUnits.filter((unit) => unitCountsTowardProgress(unit)).length;
      const active = clusterUnits.some((unit) => unit.id === currentUnitId);
      return { ...template, chapterId: chapter?.id || "", units: clusterUnits, completed, active };
    })
    .filter((cluster) => cluster.units.length);
}

function learningSceneRole(unit) {
  if (!unit) return "学习模块";
  if (unit.type === "quiz") return phaseText(unit.assessmentPhase) || "测验";
  if (unit.flowKind === "adaptive") return unit.flowLabel || "自适应学习";
  if (unit.type === "interactive") return "互动实验";
  if (unit.type === "slide") return "概念讲解";
  if (unit.type === "knowledge") return "讲解页 + 自选互动";
  return "学习模块";
}

function siblingLearningScenes(unit) {
  const cluster = learningClusterForUnit(unit);
  if (!cluster) return [];
  const chapter = getChapter(unit.chapterId);
  const all = chapter?.allUnits || chapter?.units || [];
  return all.filter((candidate) => cluster.orders.includes(candidate.sceneOrder));
}
function getChapter(id = currentChapterId) {
  return curriculum.find((chapter) => chapter.id === id) || curriculum[0] || chapters[0];
}

function findMainUnit(id) {
  for (const chapter of curriculum) {
    const unit = (chapter.allUnits || chapter.units || []).find((item) => item.id === id);
    if (unit) return unit;
  }
  return null;
}

function getUnit(id = currentUnitId) {
  const explicitLookup = arguments.length > 0;
  const mainUnit = findMainUnit(id);
  if (mainUnit) return mainUnit;
  if (explicitLookup) return null;
  return getChapter()?.units?.[0] || null;
}
