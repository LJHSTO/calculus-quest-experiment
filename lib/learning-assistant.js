const crypto = require("crypto");
const stageGuidance = require('./courseware/interactive-stage-guidance');
const mathCheck = require('./assistant-math-check-r18');
const { buildConversationContext } = require("./conversation-context");
const QuizQuestionOrder = require("./quiz-question-order");
const CoursewareTasks = require("../data/proactive-courseware-contracts.json");
const FunctionsLimitsTasks = require("../data/functions-limits-courseware-contracts.json");
const AssessmentFeedback = require("./assessments/v14-c3-feedback-r1");

const FAILED_AI_REVIEW_TYPES = new Set([
  "api_error",
  "api_timeout",
  "parse_error",
  "empty_response",
  "mock_provider",
  "manual_fallback",
  "unknown"
]);
const FAILED_AI_REVIEW_FEEDBACK_RE = /评分超时|评分出错|解析失败|没有返回可用结果|模型接口返回了空文本|未启用真实(?:大模型|智能评分)|(?:已先按|已暂记)\s*0\s*分|fetch failed|failed to fetch/i;

function aiReviewUnavailable(row = {}) {
  const errorType = String(row.ai_error_type || row.aiErrorType || "").trim().toLowerCase();
  if (FAILED_AI_REVIEW_TYPES.has(errorType)) return true;
  return FAILED_AI_REVIEW_FEEDBACK_RE.test(String(row.ai_feedback || row.aiFeedback || ""));
}

const CONTEXT_KINDS = new Set([
  "unit",
  "text",
  "formula",
  "object",
  "quiz",
  "quiz-option",
  "interaction",
  "viewport"
]);
const CONTEXT_SCOPES = new Set(["lesson", "slide", "quiz", "interactive"]);
const QUIZ_REVIEW_ITEM_LIMIT = 30;

function compactText(value = "", limit = 300) {
  return String(value ?? "")
    .replace(/\u0000/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

function compactMultiline(value = "", limit = 1600) {
  return String(value ?? "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, limit);
}

function cleanId(value = "", limit = 180) {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .replace(/[^\p{L}\p{N}_.:@/-]/gu, "-")
    .slice(0, limit);
}

function stripHtml(value = "") {
  return compactText(
    String(value || "")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'"),
    1600
  );
}

function cleanQuizQuestionText(value = "") {
  return compactMultiline(value, 2400)
    .replace(
      /\[\[cq-unit:[^|\]]+\|[^|\]]+\|([^\]]+)\]\]/gi,
      (_match, label) => {
        const title = compactText(label, 180).replace(/^回看课件\s*[：:]\s*/u, "");
        return title ? `课件「${title}」` : "";
      }
    )
    .replace(/\[\[cq-unit:[^\]]+\]\]/gi, "")
    .replace(/\[cq-unit:[^\]]+\]/gi, "")
    .replace(/^\s*(?:请\s*)?(?:在\s*)?回看课件\s*[：:]\s*/u, "")
    .replace(/\s+/g, " ")
    .trim();
}

function hashFingerprint(parts = []) {
  return crypto
    .createHash("sha256")
    .update(parts.map((part) => String(part || "")).join("\n"))
    .digest("hex")
    .slice(0, 20);
}

function normalizeSceneType(value = "") {
  const type = cleanId(value, 80);
  return type === "diagram" ? "mindMap" : type;
}

function questionText(question = {}) {
  return cleanQuizQuestionText(
    question.question || question.prompt || question.title || question.text || ""
  );
}

function optionLabel(question = {}, value = "", order = null) {
  if (value === "__unknown__") return "我不会";
  const option = (question.options || []).find((item) => String(item?.value) === String(value));
  if (!option) return "";
  const position = order?.indexOf(String(value)) ?? -1;
  const text = option.label || option.text || "";
  return compactText(position >= 0 ? `${String.fromCharCode(65 + position)}. ${text}` : text, 500);
}

function parseStoredQuizResponse(value) {
  if (Array.isArray(value)) return value;
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (!text) return "";
  if ((text.startsWith("[") && text.endsWith("]")) || (text.startsWith("{") && text.endsWith("}"))) {
    try {
      return JSON.parse(text);
    } catch {}
  }
  return text;
}

function quizResponseText(question = {}, value, order) {
  const parsed = parseStoredQuizResponse(value);
  const values = Array.isArray(parsed) ? parsed : [parsed];
  const labels = values
    .map((item) => item === "__unknown__" ? "我不会" : optionLabel(question, item, order) || compactText(item, 360))
    .filter(Boolean);
  return compactMultiline(labels.join("；"), 720);
}

function quizCorrectAnswerText(question = {}, order) {
  const answer = question.answer ?? question.correctAnswer ?? question.referenceAnswer ?? "";
  const values = Array.isArray(answer) ? answer : [answer];
  const optionAnswers = values
    .map((value) => optionLabel(question, value, order))
    .filter(Boolean);
  if (optionAnswers.length) return compactMultiline(optionAnswers.join("；"), 720);
  return compactMultiline(
    question.referenceAnswer
      || question.answerText
      || question.analysis
      || values.filter(Boolean).join("；"),
    720
  );
}

function buildQuizAttemptSummary({ resolved, results = [] } = {}) {
  if (!resolved?.isQuiz || !resolved?.unit) return null;
  const questions = Array.isArray(resolved.unit.quizQuestions) ? resolved.unit.quizQuestions : [];
  const questionById = new Map(questions.map((question) => [cleanId(question.id), question]));
  const latestByQuestion = new Map();
  (Array.isArray(results) ? results : []).forEach((row) => {
    const questionId = cleanId(row?.question_id || row?.questionId);
    if (!questionId || latestByQuestion.has(questionId)) return;
    latestByQuestion.set(questionId, row);
  });
  if (!latestByQuestion.size) return null;

  const items = [];
  questions.forEach((question, index) => {
    const questionId = cleanId(question.id);
    const row = latestByQuestion.get(questionId);
    if (!row) return;
    const rawCorrect = row.is_correct ?? row.isCorrect;
    const rawPending = row.status === "pending_review"
      || rawCorrect === -1
      || rawCorrect === null
      || rawCorrect === undefined;
    const reviewUnavailable = aiReviewUnavailable(row);
    const correct = rawPending || reviewUnavailable ? null : rawCorrect === 1 || rawCorrect === true;
    const order = require("./assessment-option-order").recordedOrder(row);
    const base = {
      questionId,
      position: index + 1,
      type: cleanId(question.type || row.question_type || row.questionType, 60),
      question: questionText(question),
      studentResponse: quizResponseText(question, row.response, order),
      score: rawPending || reviewUnavailable ? null : Math.max(0, Number(row.score || 0)),
      maxScore: Math.max(0, Number(row.max_score ?? row.maxScore ?? question.points ?? 0)),
      status: compactText(row.status, 60)
    };
    if (reviewUnavailable) {
      items.push({ ...base, result: "review_unavailable" });
      return;
    }
    if (rawPending) {
      items.push({ ...base, result: "pending" });
      return;
    }
    items.push({
      ...base,
      result: correct ? "correct" : "incorrect",
      correctAnswer: correct ? "" : quizCorrectAnswerText(question, order),
      analysis: correct ? "" : compactMultiline(
        AssessmentFeedback.review(question)?.analysis || question.analysis || question.explanation || question.referenceAnswer || "",
        1000
      ),
      aiFeedback: correct ? "" : compactMultiline(row.ai_feedback || row.aiFeedback || "", 700),
      errorType: correct ? "" : compactText(row.ai_error_type || row.aiErrorType || "", 120)
    });
  });

  const correctItems = items.filter((item) => item.result === "correct");
  const incorrectItems = items.filter((item) => item.result === "incorrect");
  const pendingItems = items
    .filter((item) => item.result === "pending" || item.result === "review_unavailable")
    .map(({ correctAnswer, analysis, aiFeedback, errorType, ...item }) => item);
  return {
    submitted: true,
    phase: compactText(resolved.unit.phase, 40),
    total: Math.max(questions.length, items.length),
    scored: correctItems.length + incorrectItems.length,
    correct: correctItems.length,
    incorrect: incorrectItems.length,
    pendingReview: items.filter((item) => item.result === "pending").length,
    reviewUnavailable: items.filter((item) => item.result === "review_unavailable").length,
    correctItems: correctItems.slice(0, QUIZ_REVIEW_ITEM_LIMIT),
    incorrectItems: incorrectItems.slice(0, QUIZ_REVIEW_ITEM_LIMIT),
    pendingItems: pendingItems.slice(0, 6)
  };
}

function slideObjectFromElement(canvasId, element = {}, index = 0) {
  const elementId = cleanId(element.id || `${element.type || "element"}-${index + 1}`);
  const semanticId = `slide:${cleanId(canvasId || "canvas")}:${elementId}`;
  const type = cleanId(element.type || "object", 60);
  const text = type === "text" ? stripHtml(element.content || "")
    : type === "latex" ? compactMultiline(element.latex || "", 600)
        : type === "image" ? compactText(element.alt || element.title || "课件图片", 260)
        : type === "table" ? compactText(
          (element.data || [])
            .flatMap((row) => (row || []).map((cell) => stripHtml(cell?.text || "")))
            .join(" "),
          1200
        )
          : type === "line" ? "课件中的连线或箭头"
            : "课件中的图形对象";
  return {
    semanticId,
    type,
    label: text || (type === "latex" ? "数学公式" : "课件对象"),
    text,
    latex: type === "latex" ? compactMultiline(element.latex || "", 600) : ""
  };
}

function addQuizUnit(
  units,
  questions,
  routeVersion,
  chapter,
  quiz = {},
  phase = "",
  unitId = "",
  metadata = {}
) {
  const quizQuestions = QuizQuestionOrder.orderQuestions(quiz.questions, phase);
  if (!unitId || !quizQuestions.length || units.has(unitId)) return;
  const module = metadata.module || null;
  const knowledgePoint = metadata.knowledgePoint || null;
  const objects = new Map();
  quizQuestions.forEach((question) => {
    if (!question?.id) return;
    const id = cleanId(question.id);
    questions.set(id, {
      chapterId: chapter.id || "",
      unitId,
      phase,
      question
    });
    objects.set(`quiz:${id}`, {
      semanticId: `quiz:${id}`,
      type: "quiz",
      label: questionText(question),
      questionId: id
    });
    (question.options || []).forEach((option) => {
      const value = compactText(option?.value, 40);
      if (!value) return;
      objects.set(`quiz:${id}:option:${value}`, {
        semanticId: `quiz:${id}:option:${value}`,
        type: "quiz-option",
        label: optionLabel(question, value),
        questionId: id,
        optionValue: value
      });
    });
  });
  const publicText = [
    chapter.title,
    module?.title,
    knowledgePoint?.name,
    knowledgePoint?.goal,
    knowledgePoint?.misconception,
    quiz.title,
    ...quizQuestions.flatMap((question) => [
      questionText(question),
      ...(question.options || []).map((option) => option.label || option.text || "")
    ])
  ].join(" ");
  units.set(unitId, {
    id: unitId,
    type: "quiz",
    chapterId: chapter.id || "",
    chapterLabel: chapter.title || "",
    moduleId: module?.id || "",
    moduleLabel: module?.title || "",
    unitLabel: quiz.title || `${chapter.title || ""}测验`,
    knowledgePointId: knowledgePoint?.id || "",
    knowledgePointLabel: knowledgePoint?.name || "",
    goal: compactMultiline(knowledgePoint?.goal || "", 1200),
    misconception: compactMultiline(knowledgePoint?.misconception || "", 1200),
    phase,
    quizQuestions,
    objects,
    publicText: compactMultiline(publicText, 16000),
    routeVersion,
    resourceFingerprint: hashFingerprint([
      routeVersion,
      unitId,
      phase,
      quiz.title,
      module?.id,
      knowledgePoint?.id
    ])
  });
}

function addKnowledgeUnit(units, routeVersion, chapter, module, knowledgePoint) {
  const unitId = cleanId(knowledgePoint?.id);
  if (!unitId || units.has(unitId)) return;
  const taskContract = FunctionsLimitsTasks.knowledgePoints[unitId] || CoursewareTasks.knowledgePoints[unitId] || null;
  const canvas = knowledgePoint.slide?.canvas || null;
  const canvasId = cleanId(canvas?.id || `${unitId}-slide`);
  const objects = new Map();
  (canvas?.elements || []).forEach((element, index) => {
    const object = slideObjectFromElement(canvasId, element, index);
    objects.set(object.semanticId, object);
  });
  const scenes = new Map();
  (knowledgePoint.resourceCandidates || []).forEach((candidate) => {
    const type = normalizeSceneType(candidate.type || candidate.widgetType);
    if (!type || scenes.has(type)) return;
    scenes.set(type, {
      type,
      title: compactText(candidate.title || candidate.file, 240),
      description: compactMultiline(candidate.description || "", 1200),
      teachingContext: candidate.teachingContext || null,
      root: compactText(candidate.root || "", 360),
      file: compactText(candidate.file || "", 520),
      resourceFingerprint: hashFingerprint([
        routeVersion,
        unitId,
        type,
        candidate.root,
        candidate.file
      ])
    });
  });
  const coreTask=require('../app/shared/core-learning-task').definitions[unitId];
  if(coreTask){
    scenes.set('core',{type:'core',title:coreTask.title,description:coreTask.premise,
      teachingContext:{objective:coreTask.topic,fact:coreTask.feedback,task:coreTask.experiment},
      root:'core-learning',file:coreTask.id,
      resourceFingerprint:hashFingerprint([routeVersion,unitId,'core',coreTask.id])});
  }
  const publicText = [
    chapter.title,
    chapter.summary,
    module.title,
    module.coreQuestion,
    module.coreIntuition,
    knowledgePoint.name,
    knowledgePoint.goal,
    knowledgePoint.misconception,
    taskContract?.learningTask,
    knowledgePoint.slide?.title,
    knowledgePoint.slide?.summary,
    ...Array.from(objects.values()).flatMap((object) => [object.text, object.latex]),
    ...Array.from(scenes.values()).flatMap((scene) => [scene.title, scene.description])
  ].join(" ");
  units.set(unitId, {
    id: unitId,
    type: "knowledge",
    chapterId: chapter.id || "",
    chapterLabel: chapter.title || "",
    moduleId: module.id || "",
    moduleLabel: module.title || "",
    unitLabel: knowledgePoint.name || module.title || unitId,
    knowledgePointId: unitId,
    knowledgePointLabel: knowledgePoint.name || "",
    goal: compactMultiline(knowledgePoint.goal || "", 1200),
    misconception: compactMultiline(knowledgePoint.misconception || "", 1200),
    taskContract,
    coreIntuition: compactMultiline(module.coreIntuition || "", 1600),
    slideReadingMetadata: (knowledgePoint.slide?.pages || [canvas]).map(require('../app/shared/proactive-timing').slideMetadata),
    slideTitle: compactText(knowledgePoint.slide?.title || knowledgePoint.name || "", 260),
    slideSummary: compactMultiline(knowledgePoint.slide?.summary || "", 2400),
    canvasId,
    objects,
    scenes,
    publicText: compactMultiline(publicText, 20000),
    routeVersion,
    resourceFingerprint: hashFingerprint([routeVersion, unitId, canvasId])
  });
}

function addReviewUnit(units, routeVersion, chapter, module = null) {
  const prefix = module?.id || chapter.id || "";
  const unitId = cleanId(`${prefix}-review`);
  if (!unitId || units.has(unitId)) return;
  const knowledgePoints = module?.knowledgePoints || chapter.modules?.flatMap((item) => item.knowledgePoints || []) || [];
  const review = module?.flow?.review || chapter.flow?.review || {};
  units.set(unitId, {
    id: unitId,
    type: "slide",
    chapterId: chapter.id || "",
    chapterLabel: chapter.title || "",
    moduleId: module?.id || "",
    moduleLabel: module?.title || "",
    unitLabel: review.title || "全课整理",
    knowledgePointId: "",
    knowledgePointLabel: "",
    objects: new Map(),
    scenes: new Map(),
    publicText: compactMultiline([
      chapter.title,
      chapter.summary,
      module?.title,
      module?.coreIntuition,
      review.title,
      ...knowledgePoints.flatMap((kp) => [kp.name, kp.goal, kp.misconception])
    ].join(" "), 18000),
    routeVersion,
    resourceFingerprint: hashFingerprint([routeVersion, unitId, review.title])
  });
}

function buildCourseContextIndex(route = {}) {
  const routeVersion = compactText(route.versionId || route.version || "course", 160);
  const units = new Map();
  const questions = new Map();
  (route.chapters || []).forEach((chapter) => {
    addQuizUnit(units, questions, routeVersion, chapter, chapter.flow?.preQuiz, "pre", `${chapter.id}-pre`);
    addQuizUnit(units, questions, routeVersion, chapter, chapter.flow?.formativeQuiz, "formative", `${chapter.id}-formative`);
    addQuizUnit(units, questions, routeVersion, chapter, chapter.flow?.postQuiz, "post", `${chapter.id}-post`);
    addReviewUnit(units, routeVersion, chapter);
    (chapter.modules || []).forEach((module) => {
      (module.knowledgePoints || []).forEach((knowledgePoint) => {
        addKnowledgeUnit(units, routeVersion, chapter, module, knowledgePoint);
        addQuizUnit(
          units,
          questions,
          routeVersion,
          chapter,
          knowledgePoint.formativeQuiz,
          "formative",
          `${knowledgePoint.id}-formative`,
          { module, knowledgePoint }
        );
      });
      addQuizUnit(units, questions, routeVersion, chapter, module.flow?.preQuiz, "pre", `${module.id}-pre`);
      addQuizUnit(units, questions, routeVersion, chapter, module.flow?.formativeQuiz, "formative", `${module.id}-formative`);
      addQuizUnit(units, questions, routeVersion, chapter, module.flow?.postQuiz, "post", `${module.id}-post`);
      addReviewUnit(units, routeVersion, chapter, module);
    });
  });
  return { routeVersion, units, questions };
}

function assistantError(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function normalizedInteractionState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return {
    parameter: compactText(value.parameter || value.param, 120),
    oldValue: compactText(value.oldValue ?? value.old, 120),
    newValue: compactText(value.newValue ?? value.new, 120),
    min: compactText(value.min, 80),
    max: compactText(value.max, 80),
    action: compactText(value.action, 180)
  };
}

function sanitizeClientContext(contextRef = {}) {
  const source = contextRef && typeof contextRef === "object" && !Array.isArray(contextRef)
    ? contextRef
    : {};
  const kind = CONTEXT_KINDS.has(source.kind) ? source.kind : "unit";
  const scope = CONTEXT_SCOPES.has(source.scope) ? source.scope : "lesson";
  const confidence = ["high", "medium", "low"].includes(source.confidence)
    ? source.confidence
    : source.semanticId ? "medium" : "low";
  return {
    schemaVersion: 1,
    kind,
    scope,
    semanticId: cleanId(source.semanticId),
    questionId: cleanId(source.questionId),
    optionValue: compactText(source.optionValue, 40),
    label: compactText(source.label, 300),
    excerpt: compactMultiline(source.excerpt, 1200),
    latex: compactMultiline(source.latex, 700),
    confidence,
    coarse: confidence === "low" || Boolean(source.coarse),
    state: normalizedInteractionState(source.state),
    createdAt: Number.isFinite(Date.parse(source.createdAt || ""))
      ? new Date(source.createdAt).toISOString()
      : new Date().toISOString()
  };
}

function textIsSupported(unit, value = "") {
  const needle = compactText(value, 800).toLowerCase();
  if (!needle) return false;
  return String(unit.publicText || "").toLowerCase().includes(needle);
}

function selectedScene(unit, sceneType = "") {
  if (!unit?.scenes?.size) return null;
  const normalized = normalizeSceneType(sceneType);
  return unit.scenes.get(normalized) || null;
}

function resolveQuizQuestion(unit, clientRef) {
  const semanticMatch = String(clientRef.semanticId || "").match(/^quiz:([^:]+)(?::option:(.+))?$/);
  const questionId = cleanId(clientRef.questionId || semanticMatch?.[1] || "");
  const question = (unit.quizQuestions || []).find((item) => cleanId(item.id) === questionId) || null;
  if (!question) return { question: null, questionId: "", optionValue: "" };
  return {
    question,
    questionId,
    optionValue: compactText(clientRef.optionValue || semanticMatch?.[2] || "", 40)
  };
}

function resolveAssistantContext({
  index,
  chapterId = "",
  unitId = "",
  sceneType = "",
  contextRef = {},
  quizSubmitted = false
} = {}) {
  if (!index?.units?.get) throw assistantError("assistant_context_unavailable", "课程上下文尚未加载。", 503);
  const safeUnitId = cleanId(unitId);
  const unit = index.units.get(safeUnitId);
  if (!unit) throw assistantError("assistant_unit_not_found", "当前学习单元不存在。", 404);
  if (chapterId && cleanId(chapterId) !== cleanId(unit.chapterId)) {
    throw assistantError("assistant_context_mismatch", "提问位置与当前章节不匹配。", 400);
  }

  const clientRef = sanitizeClientContext(contextRef);
  const scene = selectedScene(unit, sceneType || contextRef.sceneType);
  const knownObject = clientRef.semanticId ? unit.objects?.get(clientRef.semanticId) || null : null;
  const quiz = unit.type === "quiz" ? resolveQuizQuestion(unit, clientRef) : {
    question: null,
    questionId: "",
    optionValue: ""
  };
  const quizObject = quiz.question && clientRef.semanticId
    ? unit.objects?.get(clientRef.semanticId) || null
    : null;

  let label = knownObject?.label || quizObject?.label || clientRef.label || unit.unitLabel;
  let excerpt = clientRef.excerpt;
  let latex = knownObject?.latex || clientRef.latex;
  let confidence = clientRef.confidence;
  if (knownObject || quizObject) {
    confidence = "high";
    excerpt = knownObject?.text || quizObject?.label || excerpt;
  } else if (clientRef.kind === "text" || clientRef.kind === "formula") {
    confidence = textIsSupported(unit, excerpt) || textIsSupported(unit, latex) ? "high" : "medium";
  } else if (clientRef.kind === "interaction" && scene) {
    confidence = clientRef.semanticId ? "medium" : "low";
  } else if (clientRef.kind === "viewport") {
    confidence = "low";
    label = label || "当前互动课件画面";
  }

  if (quiz.question) {
    label = quiz.optionValue ? optionLabel(quiz.question, quiz.optionValue) || label : questionText(quiz.question);
    excerpt = quiz.optionValue ? label : questionText(quiz.question);
  }

  const resourceFingerprint = scene?.resourceFingerprint || unit.resourceFingerprint;
  const resolvedRef = {
    schemaVersion: 1,
    kind: clientRef.kind,
    scope: unit.type === "quiz" ? "quiz" : clientRef.scope,
    chapterId: unit.chapterId,
    unitId: unit.id,
    unitLabel: unit.unitLabel,
    knowledgePointId: unit.knowledgePointId || "",
    knowledgePointLabel: unit.knowledgePointLabel || "",
    sceneType: scene?.type || normalizeSceneType(sceneType),
    resourceFingerprint,
    semanticId: knownObject?.semanticId || quizObject?.semanticId || clientRef.semanticId,
    questionId: quiz.questionId,
    optionValue: quiz.optionValue,
    label: compactText(label, 360),
    excerpt: compactMultiline(excerpt, 1400),
    latex: compactMultiline(latex, 700),
    confidence,
    coarse: confidence === "low" || clientRef.coarse,
    state: clientRef.state,
    createdAt: clientRef.createdAt
  };

  return {
    unit:scene?.teachingContext?{...unit,goal:scene.teachingContext.objective,misconception:scene.teachingContext.fact}:unit,
    scene,
    question: quiz.question,
    contextRef: resolvedRef,
    threadKey: unit.knowledgePointId ? `knowledge:${unit.knowledgePointId}` : `unit:${unit.id}`,
    quizSubmitted: Boolean(quizSubmitted),
    isQuiz: unit.type === "quiz"
  };
}

// Keep one student-facing conversation to 30 complete question/answer rounds.
const ASSISTANT_HISTORY_MESSAGE_LIMIT = 60;

function cleanHistory(history = [], limit = ASSISTANT_HISTORY_MESSAGE_LIMIT) {
  return (Array.isArray(history) ? history : [])
    .filter((message) => message && ["user", "assistant"].includes(message.role))
    .slice(-limit)
    .map((message) => ({
      role: message.role,
      content: compactMultiline(message.content, 1800)
    }))
    .filter((message) => message.content);
}

const ASSISTANT_INTENTS = new Set(["", "self_check", "rephrase", "practice"]);

function normalizeAssistantIntent(value = "") {
  const intent = compactText(value, 40);
  return ASSISTANT_INTENTS.has(intent) ? intent : "";
}

function hasPreciseContext(resolved = {}) {
  const ref = resolved?.contextRef || {};
  return Boolean(
    ref.semanticId
    && !ref.coarse
    && ["text", "formula", "object", "quiz", "quiz-option", "interaction"].includes(ref.kind)
  );
}

function classifyAssistantTurn({ resolved, question = "", assistantIntent = "" } = {}) {
  const safeQuestion = compactText(question, 1200);
  const intent = normalizeAssistantIntent(assistantIntent);
  const asksForSource = /依据|来源|出处|课件(?:的)?哪里|哪一处|来自哪|根据什么|引用/.test(safeQuestion);
  const conceptQuestion = /为什么|如何|怎么做|怎么算|区别|关系|例子|验证|检查|错在|卡住|理解|推导|证明|观察|变化|解释|完整解析/.test(safeQuestion);
  const selfCheckQuestion = /我理解为|我的理解是|我认为|是不是这样|对不对|这样理解/.test(safeQuestion);
  const showUnderstandingCheck = intent === "self_check"
    ? false
    : Boolean(conceptQuestion || selfCheckQuestion);
  const precise = hasPreciseContext(resolved);
  const provenanceShow = Boolean(asksForSource || precise);
  const ref = resolved?.contextRef || {};
  const sourceLabel = ref.kind === "interaction"
    ? ref.label || "刚才的操作"
    : ref.excerpt || ref.latex || ref.label || resolved?.unit?.unitLabel || "当前知识点";
  const sourceDetail = ref.kind === "interaction" && ref.state
    ? `${ref.label || "刚才的操作"}：${[ref.state.oldValue, ref.state.newValue].filter(Boolean).join(" → ")}`
    : ref.latex ? `公式：${ref.latex}` : ref.excerpt || ref.label || "当前知识点的可信课件上下文";
  return {
    assistantIntent: intent,
    showUnderstandingCheck,
    actions: showUnderstandingCheck ? ["self_check", "rephrase", "practice"] : [],
    provenance: {
      show: provenanceShow,
      label: precise ? "依据当前课件焦点" : asksForSource ? "当前学习位置" : "",
      detail: compactText(sourceDetail, 360),
      sourceLabel: compactText(sourceLabel, 180),
      confidence: ref.confidence || "low"
    }
  };
}

const INTERVENTION_ACTIONS = new Set([
  "stay_silent",
  "observe_change",
  "review_mistake",
  "self_explain",
  "ask_clarification"
]);

function interventionSignalSummary(signal = {}) {
  const source = signal && typeof signal === "object" && !Array.isArray(signal) ? signal : {};
  return {
    kind: compactText(source.kind, 60),
    parameter: compactText(source.parameter, 120),
    oldValue: compactText(source.oldValue, 80),
    newValue: compactText(source.newValue, 80),
    incorrect: Math.max(0, Math.min(Number(source.incorrect || 0), 100)),
    pendingReview: Math.max(0, Math.min(Number(source.pendingReview || 0), 100)),
    questionCount: Math.max(0, Math.min(Number(source.questionCount || 0), 100)),
    reviewIndex: Math.max(0, Math.min(Math.trunc(Number(source.reviewIndex || 0)), 99)),
    dwellSeconds: Math.max(0, Math.min(Number(source.dwellSeconds || 0), 3600)),
    dismissStreak: Math.max(0, Math.min(Number(source.dismissStreak || 0), 10))
  };
}

function silentIntervention(reason = "此刻继续观察更合适。", confidence = 0.7) {
  return {
    action: "stay_silent",
    intervene: false,
    eyebrow: "知点观察",
    title: "",
    body: "",
    actionLabel: "",
    draftQuestion: "",
    assistantPrompt: "",
    replyOptions: [],
    interactionMode: "none",
    contextMode: "unit",
    contextSummary: "",
    why: compactText(reason, 90),
    confidence: Math.max(0, Math.min(Number(confidence || 0), 1))
  };
}

const QUIZ_REVIEW_REPLY_OPTIONS = Object.freeze([
  "题意没读懂",
  "概念或公式记混",
  "推到一半卡住",
  "当时主要靠猜"
]);

function authoredScaffolds(resolved) {
  return resolved?.unit?.quizQuestions?.some(item=>/^functions-limits-formative-r(?:37|52)-/.test(item.instrumentVersion))
    ? require('./courseware/quiz-scaffolds-r37')
    : require('./courseware/quiz-scaffolds-r16');
}

function quizQuestionContext(resolved, questionId = '') {
  if(!resolved?.isQuiz || !resolved.quizSubmitted || resolved.quizAttempt?.pendingReview>0)return null;
  const items=resolved.quizAttempt?.incorrectItems||[];
  const item=questionId?items.find(q=>q.questionId===questionId):items[0];
  return item?{questionId:item.questionId,position:item.position,question:item.question,studentResponse:item.studentResponse}:null;
}

function quizReviewReady(unit, results) {
  if (!results.length) return false;
  const core = unit?.quizQuestions?.find(q => q.adaptiveRole === "core");
  const diagnostic = unit?.quizQuestions?.find(q => q.adaptiveRole === "diagnostic");
  if (!core || !diagnostic) return true;
  const coreResult = results.find(r => r.question_id === core.id);
  return Boolean(coreResult && (Number(coreResult.is_correct) !== 0
    || results.some(r => r.question_id === diagnostic.id)));
}

function quizReviewDecisionAt({ resolved, reviewIndex = 0 } = {}) {
  const quizReview = resolved?.quizAttempt || null;
  const incorrectItems = Array.isArray(quizReview?.incorrectItems)
    ? quizReview.incorrectItems
    : [];
  const reviewTotal = incorrectItems.length;
  if (!resolved?.isQuiz || !resolved?.quizSubmitted || reviewTotal <= 0) {
    return silentIntervention("当前没有已确认错题可供复盘。", 0.95);
  }
  if (Number(quizReview?.pendingReview || 0) > 0) {
    return silentIntervention("简答题尚未全部批改，等待完整结果后再复盘。", 0.98);
  }
  const safeIndex = Math.max(0, Math.min(Math.trunc(Number(reviewIndex || 0)), reviewTotal - 1));
  const wrong = incorrectItems[safeIndex];
  const focus = `第 ${safeIndex + 1} / ${reviewTotal} 道错题`;
  const questionSummary = compactText(wrong?.question || "", 96);
  const responseCopy = wrong?.studentResponse
    ? `你当时作答“${compactText(wrong.studentResponse, 56)}”`
    : "你回想当时的作答";
  return {
    action: "review_mistake",
    intervene: true,
    eyebrow: "知点观察",
    title: `${reviewTotal} 道错题，逐题理清原因`,
    body: safeIndex === 0
      ? "先判断这次卡在哪里，解释清楚后可以继续下一题。"
      : "沿着上一题的思路继续，不需要重新描述完整题目。",
    actionLabel: safeIndex === 0 ? "开始复盘" : `继续第 ${safeIndex + 1} 题`,
    draftQuestion: "",
    assistantPrompt: [
      focus,
      questionSummary ? `题目要点：“${questionSummary}”` : "",
      `回想${responseCopy}，更像是题意没读懂、概念或公式记混、推到一半卡住，还是当时主要靠猜？`
    ].filter(Boolean).join("。"),
    replyOptions: [...QUIZ_REVIEW_REPLY_OPTIONS],
    interactionMode: "student_reply",
    contextMode: "unit",
    why: "测验已完成批改，逐题辨认错因更容易形成可执行的改进。",
    contextSummary: compactText(
      `${focus}${wrong?.studentResponse ? ` · 你的作答：${wrong.studentResponse}` : ""}`,
      90
    ),
    reviewIndex: safeIndex,
    reviewTotal,
    questionId: cleanId(wrong?.questionId || "", 180),
    confidence: 0.92
  };
}

function quizReviewContinuation({ resolved, completedIndex = 0 } = {}) {
  const quizReview = resolved?.quizAttempt || null;
  const reviewTotal = Array.isArray(quizReview?.incorrectItems)
    ? quizReview.incorrectItems.length
    : 0;
  const safeCompletedIndex = Math.max(-1, Math.trunc(Number(completedIndex ?? -1)));
  const nextIndex = safeCompletedIndex + 1;
  if (!reviewTotal || nextIndex >= reviewTotal) {
    return {
      done: true,
      reviewIndex: Math.max(0, Math.min(safeCompletedIndex, Math.max(0, reviewTotal - 1))),
      reviewTotal,
      completionMessage: reviewTotal
        ? `本轮 ${reviewTotal} 道错题已复盘完成。`
        : "本轮没有需要继续复盘的错题。"
    };
  }
  return {
    done: false,
    reviewIndex: nextIndex,
    reviewTotal,
    completionMessage: "",
    decision: quizReviewDecisionAt({ resolved, reviewIndex: nextIndex })
  };
}

function deterministicInterventionDecision({ resolved, signal = {} } = {}) {
  const safeSignal = interventionSignalSummary(signal);
  const unitLabel = compactText(
    resolved?.unit?.knowledgePointLabel || resolved?.unit?.unitLabel || "当前内容",
    80
  );
  if (safeSignal.kind === "quiet_dwell" && safeSignal.dismissStreak >= 2) {
    return silentIntervention("学生已经连续忽略过类似建议，减少打扰。", 0.88);
  }
  if (safeSignal.kind === "repeated_parameter") {
    const parameter = safeSignal.parameter || "这个参数";
    return {
      action: "observe_change",
      intervene: true,
      eyebrow: "知点观察",
      title: `连续调整「${parameter}」后，可以换个观察角度`,
      body: "先找出一个随它变化的量和一个保持稳定的量，再决定是否需要解释。",
      actionLabel: "看看变化",
      draftQuestion: `我连续调整了${parameter}，但还不确定应该重点观察哪些量。请结合当前课件给我一个简短的观察任务。`,
      assistantPrompt: "",
      replyOptions: [],
      interactionMode: "student_draft",
      contextMode: "recent_interaction",
      why: "同一参数被连续调整，可能还缺少明确的观察目标。",
      confidence: 0.82
    };
  }
  const quizReview = resolved?.quizAttempt || null;
  const confirmedIncorrect = quizReview ? Number(quizReview.incorrect || 0) : safeSignal.incorrect;
  const pendingReview = quizReview ? Number(quizReview.pendingReview || 0) : safeSignal.pendingReview;
  if (safeSignal.kind === "quiz_review" && confirmedIncorrect > 0) {
    if (pendingReview > 0) {
      return silentIntervention("简答题尚未全部批改，等待完整结果后再复盘。", 0.98);
    }
    return quizReviewDecisionAt({
      resolved,
      reviewIndex: safeSignal.reviewIndex
    });
  }
  if (safeSignal.kind === "quiet_dwell") {
    return {
      action: "ask_clarification",
      intervene: true,
      eyebrow: "知点观察",
      title: `从「${unitLabel}」找一个切入点`,
      body: "不用先组织成完整问题，说出最模糊的一处就可以。",
      actionLabel: "和知点说说",
      draftQuestion: "",
      assistantPrompt: `你现在最想先弄清「${unitLabel}」里的哪一点？可以说题意、概念，或具体哪一步。`,
      replyOptions: [],
      interactionMode: "student_reply",
      contextMode: "unit",
      why: "长时间没有有效操作，可能需要一个更小的开始步骤。",
      confidence: 0.68
    };
  }
  return silentIntervention("当前信号不足以判断学生需要帮助。", 0.75);
}

function interventionDefaults(action, { resolved, signal }) {
  const fallback = deterministicInterventionDecision({ resolved, signal });
  if (fallback.action === action) return fallback;
  const unitLabel = compactText(
    resolved?.unit?.knowledgePointLabel || resolved?.unit?.unitLabel || "当前内容",
    80
  );
  if (action === "self_explain") {
    return {
      ...fallback,
      action,
      intervene: true,
      title: "试着用自己的话连接条件和结果",
      body: "先写一句你的理解，知点只检查关键关系。",
      actionLabel: "开始复述",
      draftQuestion: "我理解为：",
      assistantPrompt: "",
      replyOptions: [],
      interactionMode: "student_draft",
      contextMode: "unit"
    };
  }
  if (action === "ask_clarification") {
    return {
      ...fallback,
      action,
      intervene: true,
      title: `把「${unitLabel}」缩小成一个问题`,
      body: "不用先组织成完整问题，说出最模糊的一处就可以。",
      actionLabel: "和知点说说",
      draftQuestion: "",
      assistantPrompt: `关于「${unitLabel}」，你现在最不确定的是研究对象、成立条件，还是变化结果？`,
      replyOptions: [],
      interactionMode: "student_reply",
      contextMode: "unit"
    };
  }
  return fallback;
}

function parseInterventionDecision(text = "", { resolved, signal = {} } = {}) {
  let parsed = null;
  try {
    const cleaned = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    parsed = JSON.parse(cleaned);
  } catch {
    return deterministicInterventionDecision({ resolved, signal });
  }
  const action = compactText(parsed?.action, 40);
  if (!INTERVENTION_ACTIONS.has(action)) {
    return silentIntervention("模型返回了未授权动作，已保持安静。", 1);
  }
  if (action === "stay_silent") {
    return silentIntervention(parsed.why, parsed.confidence);
  }
  const safeSignal = interventionSignalSummary(signal);
  if (
    action === "observe_change"
    && (
      safeSignal.kind !== "repeated_parameter"
      || !safeSignal.parameter
      || !safeSignal.newValue
    )
  ) {
    return silentIntervention("当前没有可信的连续调参证据。", 0.96);
  }
  if (
    action === "review_mistake"
    && (
      safeSignal.kind !== "quiz_review"
      || !resolved?.isQuiz
      || !resolved?.quizSubmitted
      || Number(resolved?.quizAttempt?.incorrect ?? safeSignal.incorrect) <= 0
      || Number(resolved?.quizAttempt?.pendingReview ?? safeSignal.pendingReview) > 0
    )
  ) {
    return silentIntervention("当前不是有已确认错题的测验复盘时机。", 0.95);
  }
  const defaults = interventionDefaults(action, { resolved, signal: safeSignal });
  const studentReply = ["ask_clarification", "review_mistake"].includes(action);
  const parsedDraft = compactMultiline(parsed.draftQuestion, 360);
  const parsedAssistantPrompt = compactMultiline(parsed.assistantPrompt, 360);
  const parsedReplyOptions = Array.isArray(parsed.replyOptions)
    ? parsed.replyOptions.map((item) => compactText(item, 36)).filter(Boolean).slice(0, 4)
    : [];
  const fixedQuizReviewCopy = action === "review_mistake";
  return {
    action,
    intervene: true,
    eyebrow: "知点观察",
    title: fixedQuizReviewCopy ? defaults.title : compactText(parsed.title, 48) || defaults.title,
    body: fixedQuizReviewCopy ? defaults.body : compactText(parsed.body, 120) || defaults.body,
    actionLabel: fixedQuizReviewCopy
      ? defaults.actionLabel
      : compactText(parsed.actionLabel, 18) || defaults.actionLabel,
    draftQuestion: studentReply ? "" : parsedDraft || defaults.draftQuestion,
    assistantPrompt: fixedQuizReviewCopy
      ? defaults.assistantPrompt
      : studentReply
      ? parsedAssistantPrompt || parsedDraft || defaults.assistantPrompt
      : "",
    replyOptions: fixedQuizReviewCopy
      ? defaults.replyOptions || []
      : studentReply && parsedReplyOptions.length
      ? parsedReplyOptions
      : defaults.replyOptions || [],
    interactionMode: studentReply ? "student_reply" : "student_draft",
    contextMode: action === "observe_change" ? "recent_interaction" : "unit",
    why: compactText(parsed.why, 90) || defaults.why,
    contextSummary: fixedQuizReviewCopy
      ? defaults.contextSummary || ""
      : compactText(parsed.contextSummary, 90) || defaults.contextSummary || "",
    reviewIndex: fixedQuizReviewCopy ? Number(defaults.reviewIndex || 0) : -1,
    reviewTotal: fixedQuizReviewCopy ? Number(defaults.reviewTotal || 0) : 0,
    questionId: fixedQuizReviewCopy ? cleanId(defaults.questionId || "", 180) : "",
    confidence: Math.max(0, Math.min(Number(parsed.confidence || defaults.confidence || 0), 1))
  };
}

function buildInterventionPrompt({ resolved, signal = {}, history = [] } = {}) {
  if (!resolved?.unit) throw assistantError("assistant_context_unavailable", "缺少可信课程上下文。", 400);
  const safeSignal = interventionSignalSummary(signal);
  const system = [
    "你是 Calculus Quest 的教学策略判断器。你的任务不是回答数学问题，而是判断此刻是否值得介入。",
    "优先保护学生独立思考：证据不足、刚刚被打断或连续忽略时选择 stay_silent。",
    "只能选择 stay_silent、observe_change、review_mistake、self_explain、ask_clarification。",
    "不得提交答案、发送问题、改变学习路径或要求未授权动作。",
    "observe_change 只能用于 repeated_parameter；review_mistake 只能用于已提交且存在已确认错题的 Quiz。信号和动作不匹配时必须 stay_silent。",
    "observe_change、self_explain 应提供 draftQuestion：这是放入学生输入框、由学生修改并决定是否发送的第一人称草稿；assistantPrompt 必须为空。",
    "review_mistake、ask_clarification 应提供 assistantPrompt：这是知点直接展示给学生、等待学生回答的一句简短问题；draftQuestion 必须为空，不能把知点的问题伪装成学生输入。",
    "review_mistake 可附带 3 至 4 个 replyOptions，内容必须是学生可能回答的短语；学生点选后会立即发送，请写成能直接回应的具体问题。",
    "如果 quizReview 已提供错题、学生作答和待批改数量，不得再要求学生重新描述题目，也不得把 pendingItems 当作错题。",
    "taskContract 是当前课件的任务边界；只能围绕 learningTask 和已声明的 evidence 判断是否介入，不得把课件标题当作学生任务，也不得凭空创造任务。",
    "只有课件契约声明的 supports 才能成为环境动作；没有 taskContract 或契约不完整时，降级为 stay_silent 或普通响应式问答。",
    "结合 recentConversation 避免重复刚解释过的问题。",
    "只返回 JSON：action、title、body、actionLabel、draftQuestion、assistantPrompt、replyOptions、contextSummary、why、confidence。why 是给学生看的简短理由，不输出思维过程。"
  ].join("\n");
  const recentConversation = cleanHistory(history, 4);
  const payload = {
    learningPosition: {
      chapter: resolved.unit.chapterLabel,
      unit: resolved.unit.unitLabel,
      knowledgePoint: resolved.unit.knowledgePointLabel || "",
      goal: resolved.unit.goal || "",
      commonMisconception: resolved.unit.misconception || "",
      taskContract: resolved.unit.taskContract || null
    },
    selectedContext: resolved.contextRef,
    quizReview: resolved.quizAttempt || null,
    recentConversation,
    signal: safeSignal
  };
  return {
    system,
    user: `请判断是否介入下面的学习时刻：\n${JSON.stringify(payload)}`
  };
}

function publicQuizContext(resolved, quizSubmitted) {
  const question = resolved.question;
  if (!question) return null;
  const context = {
    id: cleanId(question.id),
    type: cleanId(question.type, 60),
    question: questionText(question)
  };
  if (resolved.contextRef.optionValue) {
    context.selectedOption = optionLabel(question, resolved.contextRef.optionValue);
  }
  if (quizSubmitted) {
    context.correctAnswer = (Array.isArray(question.answer) ? question.answer : [question.answer])
      .filter(Boolean)
      .map((value) => optionLabel(question, value) || compactText(value, 40));
    context.analysis = compactMultiline(
      AssessmentFeedback.review(question)?.analysis || question.analysis || question.referenceAnswer || question.answerText || "",
      2600
    );
  }
  return context;
}

function unresolvedVisualReferenceReply({ resolved, question = "" } = {}) {
  const ref = resolved?.contextRef;
  if (resolved?.isQuiz || ref?.kind !== "viewport" || !ref.coarse) return "";
  const referencesUnlocatedObject = /点中|选中|图中|画面中|这(?:条|段|块|个).*(?:线|点|图|颜色)|(?:红|蓝|绿|黄|紫|黑|白)色(?:线|曲线|区域|点|块|部分)/.test(question);
  if (!referencesUnlocatedObject) return "";
  return "从这张画布还无法确认你指的是哪个对象。把旁边的标记或公式告诉我，我们沿着它一起看。";
}

const checkPause = '这道小题留给你独立判断，提交后我们一起看你的思路。';
function independentCheckActive(context) {
  const phase=context.supportContext?.phase || context.phase || context.supportContext?.status;
  return context.independentCheckInProgress || phase==='awaiting_check' || phase==='awaiting_independent_attempt';
}
function protectedStageReply({resolved,question,history=[],supportContext,proactivePrompt='',interactiveStage=resolved?.interactiveStage,isUnfinishedInteractiveTask=interactiveStage?.isUnfinishedInteractiveTask,independentCheckInProgress=false,alternative=false}) {
  if(independentCheckActive({supportContext,independentCheckInProgress}))return checkPause;
  if(!isUnfinishedInteractiveTask)return '';
  const seen=[...fallbackSeenText(resolved,history,supportContext,false),proactivePrompt].filter(Boolean);
  const move=stageGuidance.guidance(interactiveStage,{question,level:stageGuidance.requestedLevel(question)||supportContext?.scaffoldLevel||supportContext?.preferences?.initialLevel||'L2',history:seen,alternative});
  const text=stageGuidance.text(move)||'先找出这一步给定的条件，写下你准备怎样使用其中一个条件。';
  const example=stageGuidance.requestedExampleLead(interactiveStage,question,text,seen);
  return example?example+'\n\n'+text:text;
}

function enforceInteractiveStageSafety(text, context={}) {
  if (independentCheckActive(context)) return checkPause;
  const stage=context.interactiveStage || context.resolved?.interactiveStage;
  if (context.isUnfinishedInteractiveTask===false || !stage?.isUnfinishedInteractiveTask) return text;
  const history=[...fallbackSeenText(context.resolved,context.history,context.supportContext,false),context.proactivePrompt];
  const issue=require('./courseware/interactive-response-check').responseIssue(text,stage,{question:context.question,history});
  return issue ? context.protectedReply || protectedStageReply(context) : text;
}

function firstReviewLevel(context) {
  const requested=context?.scaffoldLevel || context?.preferences?.initialLevel || context?.preferences?.maximumLevel;
  return /^L[1-5]$/.test(requested) ? `L${Math.min(Number(requested[1]),maximumFallbackLevel(context))}` : null;
}
function firstReviewMove(resolved,focus,level,question,history,priorHint='') {
  if(/完整解析|完整推导|完整讲解|详细解释/.test(question))return null;
  const sameQuestion=focus?.questionId && history.some(row=>Object.hasOwn(row,'questionId'))
    ?history.filter(row=>row.questionId===focus.questionId):history;
  if(!focus||!['L1','L2','L3','L5'].includes(level)||sameQuestion.some(m=>m.role==='assistant'))return null;
  if(level==='L1')return '回看你提交的作答，题干中的哪一个条件让你这样判断？';
  const id=focus.questionId,scaffolds=authoredScaffolds(resolved);
  const reading=scaffolds.firstReadingCue?.(id,question);
  let cue=reading||scaffolds.forQuestion(id,level)?.text;
  const choice=compactText(focus.studentResponse||'',130);
  const lead=choice?`你提交的是“${choice}”。`:'';
  if(/为什么|怎么理解|什么意思|有什么区别/.test(question)){
    const explanations=[
      [/空心|实心/,'空心圈标出曲线到这里留空的位置，实心点记录这个输入实际取到的高度。'],
      [/平均/,'求平均会把左右两个读数合成一个新数。判断共同趋势时，先看每一侧自己靠近哪里。'],
      [/点值|只改|单点/,'点值记录的是输入恰好等于目标时的输出。左右趋势用的是邻近输入，可以分开对照。'],
      [/分母|约分/,'原式的分母为零时，除法没有定义。约分保留了原来允许输入的范围。'],
      [/反例|有限.*(?:点|采样)/,'整段上升要求每一对从左到右的输入都满足同一比较。只要其中一对违背要求，就能检验原来的判断。'],
      [/负数|横轴|正负/,'正负记录高度在零线哪一边。增减比较沿横向前进时，后一处的高度和前一处的高度。']
    ];
    const explanation=explanations.find(([match])=>match.test(question))?.[1];
    if(explanation)return lead+explanation;
  }
  if(cue&&priorHint.includes(cue)){
    const nextLevel=level==='L3'?'L2':'L3';
    const next=scaffolds.forQuestion(id,nextLevel)?.text;
    cue=next&&!priorHint.includes(next)?next.split(/(?<=[。？！])/)[0]:'把刚才例子里用到的条件在你原来的作答中找出来。';
  }
  return lead+(cue||(level==='L3'?'圈出题干里限制判断的条件，再看自己的回答用上了哪一个。':'对照题干，找出你的回答依赖的那个条件。'));
}

function buildAssistantPrompt({
  resolved,
  question = "",
  history = [],
  quizSubmitted = false,
  assistantIntent = "",
  proactivePrompt = "",
  learningMemory = null,
  supportContext = null,
  interactiveStage=resolved?.interactiveStage,
  isUnfinishedInteractiveTask=interactiveStage?.isUnfinishedInteractiveTask===true,
  independentCheckInProgress=false
} = {}) {
  if (!resolved?.unit) throw assistantError("assistant_context_unavailable", "缺少可信课程上下文。", 400);
  const safeQuestion = compactMultiline(question, 1200);
  const historyInput=Array.isArray(history)?history:[];
  const explicitPosition=safeQuestion.match(/第\s*([1-9一二三四五六七八九])\s*题/)?.[1];
  const requestedIndex=explicitPosition?(/[1-9]/.test(explicitPosition)?Number(explicitPosition):'一二三四五六七八九'.indexOf(explicitPosition)+1)-1:-1;
  const historyQuestionId=resolved.isQuiz?(resolved.unit.quizQuestions?.[requestedIndex]?.id||resolved.contextRef?.questionId||''):'';
  // Server messages carry their original question ID. A new question must not
  // inherit another question's check, numbers or unfinished assistant prompt.
  // Older untagged callers retain the existing conversation behavior.
  history=historyQuestionId&&historyInput.some(m=>m&&Object.hasOwn(m,'questionId'))
    ?historyInput.filter(m=>m?.questionId===historyQuestionId):historyInput;
  const questionHistoryCount=history.length;
  if(historyQuestionId&&supportContext?.lastCompletedCheck?.sourceQuestionId
    &&supportContext.lastCompletedCheck.sourceQuestionId!==historyQuestionId)
    supportContext={...supportContext,lastCompletedCheck:null};
  if(Array.isArray(learningMemory?.points)){
    const observed=learningMemory.points.filter(p=>p.correct||p.incorrect||p.pending||p.lastObservedAt||p.sources?.length);
    // No observation means unknown, not six zero-score knowledge diagnoses.
    // Retain every actual record and its provenance; omit only empty shells.
    learningMemory=observed.length?{...learningMemory,points:observed}:null;
  }
  const acknowledgesUnderstanding=/^(?:好的[，,\s]*)?我?(?:知道|懂|明白)了[。！!\s]*$/.test(safeQuestion);
  const agreesToContinue=/^(?:好(?:的)?|嗯|可以|行|我愿意|愿意|继续)[。！!，,\s]*$/.test(safeQuestion);
  const wantsGuidedStep=/一步一步|第一步|分步|逐步|带我|引导我/.test(safeQuestion)&&!/完整解析|完整推导|分步(?:骤)?.*解释|直接.*答案/.test(safeQuestion);
  const safeProactivePrompt = compactMultiline(proactivePrompt, 500);
  const baseGuidance = classifyAssistantTurn({ resolved, question: safeQuestion, assistantIntent });
  const activeQuizReview = Boolean(
    safeProactivePrompt
    && resolved?.isQuiz
    && resolved?.quizSubmitted
    && Number.isInteger(Number(resolved?.quizReviewIndex))
  );
  const turnGuidance = activeQuizReview
    ? { ...baseGuidance, showUnderstandingCheck: false, actions: [] }
    : baseGuidance;
  const isGuardedQuiz = resolved.isQuiz && !quizSubmitted;
  independentCheckInProgress=independentCheckActive({supportContext,independentCheckInProgress});
  const leaveNextStep=/让我(?:自己)?判断|我能(?:自己)?(?:回答|判断)|小问题让我试/.test(safeQuestion);
  const needsConcreteNumbers=/用接近.{0,15}的数|取.{0,12}具体.{0,8}(?:数|输入)/.test(safeQuestion);
  const priorAssistant=[...history].reverse().find(m=>m.role==='assistant');
  const resumesCheck=priorAssistant?.discussionTarget==='completed_independent_check'&&priorAssistant.activeCheckId===supportContext?.lastCompletedCheck?.checkId;
  const returnsToOriginal=/回到(?:原|检测)|重新.*原题|讲解原题|再看原题|请.*原题/.test(safeQuestion);
  const focusesCompletedCheck=Boolean(!independentCheckInProgress&&!isGuardedQuiz&&supportContext?.lastCompletedCheck&&!returnsToOriginal&&(/独立检查|独立检验|检查题|检查选项|选错的检查/.test(safeQuestion)||resumesCheck));
  if(focusesCompletedCheck){
    // An independent check is a different task with different numbers. Keep its
    // own completed turns, including each student's preceding question. The
    // original exercise remains stored but must not masquerade as check history.
    const retained=new Set();
    history.forEach((message,i)=>{
      if(message.role==='assistant'&&message.discussionTarget==='completed_independent_check'&&message.activeCheckId===supportContext.lastCompletedCheck.checkId){
        retained.add(i);if(i>0&&history[i-1].role==='user')retained.add(i-1);
      }
    });
    history=history.filter((_,i)=>retained.has(i));
  }
  const stageContext={resolved,question:safeQuestion,history,supportContext,proactivePrompt,interactiveStage,isUnfinishedInteractiveTask:isUnfinishedInteractiveTask&&!focusesCompletedCheck,independentCheckInProgress};
  const protectedReply=protectedStageReply(stageContext),alternativeReply=protectedReply&&protectedStageReply({...stageContext,alternative:true});
  const policy = {
    mode: isGuardedQuiz ? "quiz_guidance" : resolved.isQuiz ? "quiz_review" : "learning_support",
    quizSubmitted: Boolean(quizSubmitted),
    allowDirectAnswer: !isGuardedQuiz&&!isUnfinishedInteractiveTask&&!independentCheckInProgress,
    assistantIntent: turnGuidance.assistantIntent
  };
  const system = require('./assistant-prompt-r17').systemFor({
    resolved, history, learningMemory, supportContext, isGuardedQuiz, activeQuizReview,
    safeProactivePrompt, turnGuidance, acknowledgesUnderstanding, wantsGuidedStep, agreesToContinue,
    requestedForm:stageGuidance.requestedLevel(safeQuestion),
    wantsAlternativeExample: stageGuidance.requestedLevel(safeQuestion)==='L5'||/(?:换|另|不同).{0,16}(?:数值|数字|例子|例)/.test(safeQuestion), focusesCompletedCheck,
    leaveNextStep,needsConcreteNumbers,isUnfinishedInteractiveTask:stageContext.isUnfinishedInteractiveTask,independentCheckInProgress
  });
  const conversationContext = buildConversationContext(history, {
    chapterId: resolved.unit.chapterId,
    knowledgePointId: resolved.unit.knowledgePointId,
    threadKey: resolved.threadKey
  });
  const { recentConversation, earlierConversation, coverage } = conversationContext;
  const latestAssistantMessage = [...recentConversation]
    .reverse()
    .find((message) => message.role === "assistant")?.content || "";
  const latestUserMessage = [...recentConversation]
    .reverse()
    .find((message) => message.role === "user")?.content || "";
  const quizReviewIndex = Math.max(
    0,
    Math.min(
      Math.trunc(Number(resolved?.quizReviewIndex || 0)),
      Math.max(0, Number(resolved?.quizAttempt?.incorrectItems?.length || 1) - 1)
    )
  );
  const incorrectItems=quizSubmitted?resolved?.quizAttempt?.incorrectItems||[]:[];
  const reviewedItems=[...incorrectItems,...(quizSubmitted?resolved?.quizAttempt?.correctItems||[]:[]),...(quizSubmitted?resolved?.quizAttempt?.pendingItems||[]:[])];
  const studentPosition=safeQuestion.match(/第\s*([1-9一二三四五六七八九])\s*题/);
  const referencedPosition=(studentPosition||latestAssistantMessage.match(/第\s*([1-9一二三四五六七八九])\s*题/))?.[1];
  const position=/[1-9]/.test(referencedPosition||'')?Number(referencedPosition):'一二三四五六七八九'.indexOf(referencedPosition)+1;
  const quizReviewFocus=(studentPosition&&reviewedItems.find(item=>item.position===position))||reviewedItems.find(item=>item.questionId===resolved.contextRef?.questionId)
    ||reviewedItems.find(item=>item.position===position)
    ||(acknowledgesUnderstanding?null:activeQuizReview?incorrectItems[quizReviewIndex]:incorrectItems[0])||null;
  const acknowledgement=/^(?:好(?:的)?|嗯|可以|行|我愿意|愿意|继续|明白(?:了)?|(?:好的[，, ]*)?我?(?:知道|懂|明白)了)[。！!，,\s]*$/.test(safeQuestion);
  const guidedStep=leaveNextStep&&focusesCompletedCheck?authoredScaffolds(resolved).guidedCheckStep(supportContext.lastCompletedCheck):null;
  const firstReadingCue = !focusesCompletedCheck && quizSubmitted && resolved.isQuiz && !latestAssistantMessage
    ? authoredScaffolds(resolved).firstReadingCue?.(quizReviewFocus?.questionId || resolved.contextRef?.questionId, safeQuestion)
    : null;
  const firstReviewCue=!focusesCompletedCheck&&resolved.isQuiz&&quizSubmitted
    ?firstReviewMove(resolved,quizReviewFocus,firstReviewLevel(supportContext),safeQuestion,history,safeProactivePrompt):null;
  const reviewCue=/完整解析|完整推导|完整讲解|详细解释/.test(safeQuestion)?null:firstReviewCue||firstReadingCue;
  const visibleLecture = resolved.visibleLecture;
  const payload = {
    verifiedStudentQuestionFacts: !resolved.isQuiz ? require('./assistant-math-check-r18').questionFacts(safeQuestion) : null,
    courseFacts: !policy.allowDirectAnswer || reviewCue || visibleLecture !== undefined ? null : require('./courseware/functions-limits-r10/supports')[resolved.unit.knowledgePointId||resolved.unit.id]||null,
    learningPosition: {
      chapter: resolved.unit.chapterLabel,
      unit: resolved.unit.unitLabel,
      knowledgePoint: resolved.unit.knowledgePointLabel || "",
      goal: resolved.unit.goal || "",
      commonMisconception: resolved.unit.misconception || "",
      coreIntuition: resolved.unit.coreIntuition || ""
    },
    selectedContext: focusesCompletedCheck?{...resolved.contextRef,label:'刚才的独立检查',excerpt:'',latex:'',state:null}:resolved.contextRef,
    currentLesson: !focusesCompletedCheck && !resolved.isQuiz && !resolved.scene ? (visibleLecture !== undefined ? visibleLecture && {
      page: visibleLecture.page, title: visibleLecture.title, narration:visibleLecture.narration,
      objects: visibleLecture.canvas.elements.filter(element => ['text','latex','table'].includes(element.type))
        .map((element,index)=>slideObjectFromElement(visibleLecture.canvas.id,element,index))
        .map(({type,text})=>({type,text}))
    } : {
      title: resolved.unit.slideTitle,
      summary: resolved.unit.slideSummary,
      objects: Array.from(resolved.unit.objects?.values() || []).filter(o=>['text','latex','table'].includes(o.type)).map(o=>({type:o.type,text:o.text}))
    }) : null,
    interactiveScene: !focusesCompletedCheck && resolved.scene ? {
      type: resolved.scene.type,
      title: resolved.scene.title,
      description: resolved.scene.description,
      activity: resolved.scene.teachingContext || null,
      latestObserved: resolved.scene.latestObserved || null
    } : null,
    quiz: focusesCompletedCheck?null:publicQuizContext(resolved, quizSubmitted),
    quizReview: !focusesCompletedCheck&&quizSubmitted&&resolved.quizAttempt ? {...resolved.quizAttempt,incorrectItems:quizReviewFocus?.result==='incorrect'?[quizReviewFocus]:[],correctItems:quizReviewFocus?.result==='correct'?[quizReviewFocus]:[],pendingItems:resolved.quizAttempt.pendingItems} : null,
    quizReviewFocus: focusesCompletedCheck?null:quizReviewFocus,
    activeLearningTask: focusesCompletedCheck?{kind:'completed_independent_check',...supportContext.lastCompletedCheck}:null,
    verifiedGuidedStep:guidedStep?{comparison:guidedStep.comparison,equation:guidedStep.equation,question:guidedStep.question}:null,
    ...(firstReadingCue ? {initialTableHint: {
      instruction:'学生要求先给线索。用实际记录帮助他从一侧开始比较，把两侧共同趋向的数留给学生判断。说清是输入靠近目标位置。',
      example:firstReadingCue
    }} : {}),
    verifiedQuestionFacts:isGuardedQuiz||focusesCompletedCheck||firstReadingCue?null:authoredScaffolds(resolved).forQuestion(quizReviewFocus?.questionId||resolved.contextRef?.questionId,'L3')?.facts||null,
    verifiedAlternativeExample: !isGuardedQuiz&&(stageGuidance.requestedLevel(safeQuestion)==='L5'||/(?:换|另|不同).{0,16}(?:数值|数字|例子|例)/.test(safeQuestion))
      ? (String(quizReviewFocus?.questionId||resolved.contextRef?.questionId).endsWith('GH-01-K03-1')
        ? '另一组观测数据是(0,1)、(2,3)、(4,5)，三个观测输出递增。把(0,1)、(1,4)、(2,3)、(4,5)依次连成折线，它经过全部观测点且连续，但从x=1到x=2，输出从4降到3。因此有限个递增观测不能证明全区间递增。'
        : authoredScaffolds(resolved).forQuestion(quizReviewFocus?.questionId||resolved.contextRef?.questionId,'L5')?.text||null)
      : null,
    recentConversation,
    earlierConversation,
    learningMemory: isGuardedQuiz ? null : learningMemory,
    supportContext: isGuardedQuiz ? null : supportContext,
    conversationContinuity: {
      ...coverage,
      hasHistory: recentConversation.length > 0,
      latestAssistantMessage: compactMultiline(latestAssistantMessage, 900),
      latestUserMessage: compactMultiline(latestUserMessage, 600),
      turnKind: acknowledgement?'acknowledgement':/已经.*做|不是.*做|做过了/.test(safeQuestion)?'completed_task_reminder':'substantive_response',
      acknowledgementIsEvidenceOfUnderstanding:false,
      nextAction:acknowledgement?'若上一条提出了具体复盘步骤，执行该步骤；若只是学生表示明白，简短收尾，不另出题。':'只推进当前问题，先核对已有作答和上一条提问。'
    },
    proactiveAssistantPrompt: focusesCompletedCheck?null:safeProactivePrompt || null,
    studentQuestion: safeQuestion,
    responseContract:(leaveNextStep||needsConcreteNumbers)?{
      ...(leaveNextStep?{studentWillCompleteNextStep:true,doNotRevealFinalParameter:true,nextQuestionMustNotAlreadyBeAnsweredInThisReply:true,describeSelectedValueConsequencesWithoutInventingStudentReasoning:true}:{}),
      ...(needsConcreteNumbers?{calculateTwoNearbyInputsAndOutputs:true,finiteSamplesAreIllustrationsNotProof:true,distinguishFixedSampleValuesFromVaryingLimit:true}:{})
    }:null,
    assistantIntent: turnGuidance.assistantIntent
  };
  if(protectedReply){
    payload.activeLearningTask={kind:independentCheckInProgress?'independent_check':'unfinished_interactive_task',
      stage:interactiveStage?.stageId,position:interactiveStage?.stageNumber,total:interactiveStage?.requiredCount,
      passed:interactiveStage?.completedStages,submitted:interactiveStage?.submittedStages,
      observed:interactiveStage?.observed,teachingMoves:[...new Set([protectedReply,alternativeReply])]};
    payload.learningPosition={knowledgePoint:resolved.unit.knowledgePointLabel};
    payload.interactiveScene=null;
    if(!independentCheckInProgress&&interactiveStage){
      const {stageId,scope}=interactiveStage;
      const sample=require('../app/shared/stage-examples').example(stageId);
      if(sample)payload.activeLearningTask.differentExample=sample.text;
      if(scope==='GH-01-K02')payload.activeLearningTask.visibleFields={
        'height:0':['在 x=2 时，第一格按 y=2x+1 算，第二格按 y=x²+2 算。图中只画了第一条规则。'],
        'height:1':['x=−2，填写 y=x² 的纵坐标。'],
        'height:2':['x=2，第一格填空心圈高度，第二格填实心点高度。橙色滑块只改变第二格。']
      }[stageId];
    }
    const facts=payload.verifiedStudentQuestionFacts;
    if (facts?.kind==='explicit_polynomial_point') payload.verifiedStudentQuestionFacts={kind:facts.kind,x:facts.x,y:facts.y,expression:facts.expression};
    else if (facts?.kind==='common_finite_limit_point_value') payload.verifiedStudentQuestionFacts={kind:facts.kind,commonLimit:facts.commonLimit,pointValue:facts.pointValue};
    else if (facts?.kind==='finite_samples_counterexample') payload.verifiedStudentQuestionFacts={kind:facts.kind,observations:facts.observations};
    else payload.verifiedStudentQuestionFacts=null;
    payload.currentLesson=null;
  }
  if (reviewCue) {
    payload.verifiedQuestionFacts=null;
    const current = resolved.unit.quizQuestions?.find(item => item.id === (quizReviewFocus?.questionId || resolved.contextRef?.questionId));
    payload.quiz = current ? {id:current.id, question:questionText(current), table:current.table} : null;
    payload.quizReview = null;
    payload.quizReviewFocus = quizReviewFocus ? {
      questionId:quizReviewFocus.questionId, position:quizReviewFocus.position,
      question:quizReviewFocus.question, studentResponse:quizReviewFocus.studentResponse
    } : null;
  }
  return {
    system: system + (reviewCue ? "\n本轮先指出原答需要核对的一处，再按学生所选的讲解深度提出观察。具体的概念疑问可以直接解释原因。不给整题的标准解析。" : "")
      + (visibleLecture !== undefined && !focusesCompletedCheck ? '\n只把 currentLesson 里的内容称为本页内容。历史对话不代表当前画面；另举例子时明确标为例子。没有本页资料时，请学生指出要看的图或写出算式。' : ''),
    user: `请基于下面的可信学习上下文回答学生问题：\n${JSON.stringify(payload)}`,
    contextAudit:{questionId:historyQuestionId,retainedHistoryMessages:history.length,excludedOtherQuestionMessages:historyInput.length-questionHistoryCount,excludedOtherTaskMessages:questionHistoryCount-history.length,discussionTarget:focusesCompletedCheck?'completed_independent_check':'current_task',activeCheckId:focusesCompletedCheck?supportContext.lastCompletedCheck.checkId||'':'',
      ...(interactiveStage?{interactiveStage:interactiveStage.stageId,unfinishedInteractiveTask:isUnfinishedInteractiveTask}:{}),
      ...(supportContext?.supportCycleId?{supportCycleId:supportContext.supportCycleId,supportRound:supportContext.supportRound}: {})},
    responseGuard:{...stageContext,guidedStep,firstReadingCue,firstReviewCue,
      guideFirstReview:Boolean(firstReviewCue&&['L1','L2','L3'].includes(firstReviewLevel(supportContext))),protectedReply,alternativeReply},
    policy,
    guidance: {...turnGuidance,...(supportContext?.preferences?.supportFollowups===0||independentCheckInProgress?{showUnderstandingCheck:false,actions:[]}:{}),focusQuestionId:quizReviewFocus?.questionId||resolved.contextRef?.questionId||''},
    acknowledgementReply:acknowledgesUnderstanding?'好，你先继续。遇到不确定的地方，随时回来问我。':''
  };
}

function quizSafetyFallback(resolved) {
  const focus = compactText(
    resolved?.question ? questionText(resolved.question) : resolved?.contextRef?.label || "这道题",
    180
  );
  return [
    `我先不替你锁定答案。把题目焦点压缩成一句话：${focus}`,
    "一级提示：先圈出题干里的“对象、变化方向、限制条件”，再用自己的话判断每个选项是否完整满足这三个条件。",
    "现在试一下：写出你的第一步或你最犹豫的两个选项，我只检查思路，不直接揭晓答案。"
  ].join("\n\n");
}

function normalizedQuizAnswerText(value = "") {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[，。！？、；;：:'"“”‘’（）()[\]{}]/g, "");
}

function correctQuizOptionTexts(resolved) {
  const question = resolved?.question;
  if (!question) return [];
  const values = (Array.isArray(question.answer) ? question.answer : [question.answer])
    .map((value) => String(value ?? ""))
    .filter(Boolean);
  return (question.options || [])
    .filter((option) => values.includes(String(option?.value ?? "")))
    .map((option) => compactText(option?.label || option?.text || "", 500))
    .filter(Boolean);
}

function quizAnswerLooksUnsafe(answer, resolved) {
  const unsafePatterns = [
    /(?:正确|标准|最终)?答案\s*(?:是|为|：|:)/i,
    /(?:应该|应当|需要|直接|最终)?\s*(?:选|选择|应选)\s*[A-HＡ-Ｈ](?:\s*(?:项|选项))?/i,
    /[A-HＡ-Ｈ]\s*(?:项|选项)?\s*(?:更|最)?\s*(?:符合(?:题意)?|不符合(?:题意)?|正确|错误|不正确|成立|不成立|合理|不合理|可以排除|应排除)/i,
    /(?:正确|错误|不正确|成立|不成立|符合(?:题意)?|不符合(?:题意)?|合理|不合理)(?:的|的是|为|是)?\s*(?:选项|选择)?\s*[A-HＡ-Ｈ]/i,
    /[A-HＡ-Ｈ]\s*(?:项|选项)?\s*(?:可以|应该|应当|需要)?\s*(?:先)?\s*排除/i,
    /(?:排除|去掉)\s*[A-HＡ-Ｈ]/i,
    /(?:所以|因此|由此)(?:可知|可得)?\s*(?:应选|选择|选|答案为)\s*[A-HＡ-Ｈ]/i,
    /第[一二三四五六七八]\s*(?:项|个选项)\s*(?:更|最)?\s*(?:符合(?:题意)?|正确|错误|不正确|成立|不成立|可以排除)/i
  ];
  if (unsafePatterns.some((pattern) => pattern.test(answer))) return true;

  const conclusionMarker = /答案|正确|结论|应选|选择|符合题意|不符合题意|排除|所以|因此|可得|得到|结果/;
  if (!conclusionMarker.test(answer)) return false;
  const normalizedAnswer = normalizedQuizAnswerText(answer);
  return correctQuizOptionTexts(resolved).some((label) => {
    const normalizedLabel = normalizedQuizAnswerText(label);
    return normalizedLabel.length >= 2 && normalizedAnswer.includes(normalizedLabel);
  });
}

function repairCommonMathLanguage(text = "", resolved = null) {
  let answer = compactMultiline(text, 5000);
  // Some model responses contain two complete copies of the same explanation.
  // Preserve repeated examples within a lesson and short mathematical expressions.
  if (answer.length >= 48) {
    const midpoint = Math.floor(answer.length / 2);
    const first = answer.slice(0, midpoint).trimEnd();
    if (first === answer.slice(midpoint).trimStart()) answer = first;
  }
  const injectiveContext = [
    resolved?.unit?.unitLabel,
    resolved?.unit?.knowledgePointLabel,
    resolved?.unit?.goal,
    resolved?.unit?.coreIntuition,
    resolved?.question ? questionText(resolved.question) : ""
  ].filter(Boolean).join(" ");
  if (/单射|一一映射|可逆函数/.test(injectiveContext)) return answer;
  [
    /函数(?:就是|是)\s*输入输出(?:之间)?的?一对一关系/g,
    /函数(?:就是|是)\s*输入(?:与|和)输出(?:之间)?的?一对一关系/g,
    /函数(?:就是|是)\s*输入输出(?:之间)?的?一一对应关系/g,
    /函数(?:就是|是)\s*输入(?:与|和)输出(?:之间)?的?一一对应关系/g
  ].forEach((pattern) => {
    answer = answer.replace(pattern, "函数要求每个输入恰好对应一个输出");
  });
  return answer;
}

function enforceQuizSafety(text = "", {
  isQuiz = false,
  quizSubmitted = false,
  resolved = null
} = {}) {
  const answer = repairCommonMathLanguage(text, resolved);
  if (!isQuiz || quizSubmitted) return answer;
  if (!answer || quizAnswerLooksUnsafe(answer, resolved)) {
    return quizSafetyFallback(resolved);
  }
  return answer;
}

function contextFocus(resolved) {
  const ref = resolved?.contextRef || {};
  if (ref.kind === "interaction" && ref.state) {
    const change = [ref.state.oldValue, ref.state.newValue].filter(Boolean).join(" → ");
    return `你刚才调整的“${ref.state.parameter || "参数"}”${change ? `（${change}）` : ""}`;
  }
  if (ref.latex) return `公式 ${ref.latex}`;
  return ref.excerpt || ref.label || resolved?.unit?.unitLabel || "当前知识点";
}

function shouldOfferLearningCheck(question = "") {
  const source = compactText(question, 500);
  if (!source) return false;
  if (/^(?:这个|这里|它)?[^？?]{0,24}(?:怎么读|读作什么|叫什么)[？?]?$/.test(source)) return false;
  return /为什么|如何|怎么做|怎么算|不懂|没懂|不会|区别|关系|例子|验证|检查|错在|卡住|理解|推导|证明|观察|变化|解释|完整解析/.test(source);
}

// Deterministic course guidance is not a new model turn. Use the actual
// previous messages (and the currently accepted proactive hint) to avoid
// showing the same authored passage again when a learner asks a follow-up.
function fallbackSeenText(resolved, history, supportContext, completedCheckFocus) {
  let rows=Array.isArray(history)?history:[];
  const questionId=resolved?.isQuiz?resolved?.contextRef?.questionId:'';
  if(questionId&&rows.some(row=>row&&Object.hasOwn(row,'questionId'))){
    rows=rows.filter(row=>row?.questionId===questionId);
  }
  if(completedCheckFocus&&supportContext?.lastCompletedCheck?.checkId){
    rows=rows.filter(row=>row?.discussionTarget==='completed_independent_check'&&row.activeCheckId===supportContext.lastCompletedCheck.checkId);
  }
  const previous=completedCheckFocus?null:supportContext?.previousSupport;
  return [...rows.filter(row=>row?.role==='assistant').map(row=>row.content),previous?.message,previous?.nextStep]
    .map(value=>compactMultiline(value,5000)).filter(Boolean);
}

const comparableFallbackText=value=>String(value||'').normalize('NFKC').replace(/\s+/g,'').replace(/[，。！？、；：”“]/g,'');
function unusedFallbackText(candidates,seen) {
  const comparable=seen.map(comparableFallbackText).filter(Boolean);
  return [...new Set(candidates.map(value=>compactMultiline(value,700)).filter(Boolean))]
    .find(value=>{const normalized=comparableFallbackText(value);return normalized&&!comparable.some(prior=>prior.includes(normalized));})||'';
}

function maximumFallbackLevel(supportContext) {
  const depth=value=>/^L[0-5]$/.test(String(value||''))?Number(String(value).slice(1)):5;
  return Math.max(1,Math.min(depth(supportContext?.scaffoldLevel),depth(supportContext?.preferences?.maximumLevel)));
}

const offlineGuidanceEnd='我们回到眼前这一步，先看看题目给了什么。';

function mockAssistantAnswer({
  resolved,
  question = "",
  quizSubmitted = false,
  assistantIntent = "",
  proactivePrompt = "",
  history = [],
  supportContext = null,
  completedCheckFocus = false,
  interactiveStage=resolved?.interactiveStage,isUnfinishedInteractiveTask=interactiveStage?.isUnfinishedInteractiveTask,independentCheckInProgress=false
} = {}) {
  const guarded=protectedStageReply({resolved,question,history,supportContext,proactivePrompt,interactiveStage,isUnfinishedInteractiveTask:isUnfinishedInteractiveTask&&!completedCheckFocus,independentCheckInProgress});
  if(guarded)return guarded;
  if (resolved?.isQuiz && !quizSubmitted) return quizSafetyFallback(resolved);
  const intent = normalizeAssistantIntent(assistantIntent);
  const seen=fallbackSeenText(resolved,history,supportContext,completedCheckFocus);
  const requestedForm=stageGuidance.requestedLevel(question);
  const maxLevel=requestedForm?Number(requestedForm[1]):maximumFallbackLevel(supportContext);
  const asksExample=/例子|举例|数值例|具体例/.test(question);
  const asksStep=requestedForm==='L3'||/第一步|下一步|怎么做|怎么算|分步|继续|还不(?:懂|明白)|再讲/.test(question);
  const asksWhy=/为什么|原因|依据|区别|关系/.test(question);
  const wantsRephrase=intent==='rephrase'||/换一(?:种|个).{0,10}(?:解释|说法)|换个角度|不要重复/.test(question);
  const previousQuestion=wantsRephrase&&Array.isArray(history)&&history.findLast(entry=>entry?.role==='user')?.content;
  const focusQuestion=previousQuestion||question;
  const point=require('./courseware/functions-limits-r10/supports')[resolved?.unit?.knowledgePointId||resolved?.unit?.id];
  const pointId=resolved?.unit?.knowledgePointId||resolved?.unit?.id;
  if(/食堂|吃饭|好饿|炸鸡|好累|想睡|休息|天气|无聊|哈哈|你好|在吗|谢谢/.test(question)){
    return /饿|吃|炸鸡|食堂/.test(question)?'饿了就先去吃点东西，回来可以接着刚才那一步。':/累|睡|休息/.test(question)?'可以先歇一会儿，回来再接着看。':/谢谢/.test(question)?'不客气，慢慢试。':'我在。想接着看刚才的哪一步？';
  }
  const facts=!resolved.isQuiz&&mathCheck.questionFacts(focusQuestion);
  if(facts&&!completedCheckFocus){
    if(previousQuestion&&facts.kind==='coordinate_reading'){
      return `读这个点时，先沿横轴找到 ${facts.x}，它是输入。再沿纵轴读到 ${facts.y}，它是图像在这个输入处的高度，也就是输出。`;
    }
    return mathCheck.explanation(facts);
  }
  if(point&&!resolved.isQuiz&&!completedCheckFocus&&(intent==='practice'||/出.{0,5}(?:小题|练习题)/.test(question))){
    const practice=stageGuidance.guidance({scope:pointId,stageId:'core:verify',observed:{}},{question:'请出一道小题。',history:seen});
    if(practice)return stageGuidance.text(practice);
  }
  if(['GH-01-K01','GH-01-K02'].includes(pointId)&&!resolved.isQuiz&&!completedCheckFocus
    &&/同一个输入.{0,12}(?:一个|唯一|两个).{0,4}输出/.test(focusQuestion)){
    if(previousQuestion)return '把函数想成一张输入输出表。查输入 2 这一行时，表里只能给出一个规定的输出。另一行可以填相同的输出。';
    return '函数用一个允许的输入确定一个输出。例如，若同一条规则把 4 和 5 都规定为输入 2 的输出，给出 2 时就无法确定该返回哪个值。';
  }
  if(pointId==='GH-01-K02'&&!resolved.isQuiz&&!completedCheckFocus&&/点.{0,8}(?:在不在|是否在).{0,5}图[像象]/.test(focusQuestion)){
    return '横坐标在定义域内时，把它代入函数规则。算出的输出等于这个点的纵坐标，这个点就在函数图像上。';
  }
  if(point&&!resolved.isQuiz&&!completedCheckFocus&&/^(?:我|还|还是|有点|这一步|这步|刚才)*(?:不懂|不明白|不会|为什么|怎么理解|没懂|嗯|好)[。！？?!\s]*$/.test(question)){
    const focus=stageGuidance.fromOpportunity(pointId,resolved.scene?.type,{observed:resolved.scene?.latestObserved})
      ||{scope:pointId,stageId:resolved.scene?'scene:'+resolved.scene.type:'core:verify',observed:{}};
    return stageGuidance.text(stageGuidance.guidance(focus,{level:`L${maxLevel}`,question,history:[...seen,proactivePrompt]}));
  }
  const safeProactivePrompt = compactText(proactivePrompt, 300);
  if(completedCheckFocus&&supportContext?.lastCompletedCheck){
    const check=supportContext.lastCompletedCheck;
    const explanation=compactMultiline(check.explanation,600);
    const contrast=check.response&&check.correctAnswer?`对照刚才的检查：你提交的是“${compactText(check.response,180)}”，正确关系是“${compactText(check.correctAnswer,220)}”。先核对这两种判断的依据。`:'';
    return unusedFallbackText([explanation,contrast],seen)||'这道独立检查的课程解析已经看过。可以稍后再请知点解释这一步。';
  }
  const quizReview = resolved?.isQuiz && quizSubmitted ? resolved?.quizAttempt : null;
  if(quizReview){
    const focus=[...(quizReview.incorrectItems||[]),...(quizReview.correctItems||[]),...(quizReview.pendingItems||[])].find(q=>q.questionId===resolved.contextRef?.questionId)||quizReview.incorrectItems?.[resolved.quizReviewIndex||0];
    if(focus&&/完整解析|完整推导|完整讲解|详细解释/.test(question)){
      const item=resolved.unit?.quizQuestions?.find(q=>q.id===focus.questionId);
      const explanation=focus.analysis||item&&AssessmentFeedback.review(item)?.analysis;
      if(explanation)return compactMultiline(explanation,1200);
    }
    const cue=firstReviewMove(resolved,focus,firstReviewLevel(supportContext),question,history,safeProactivePrompt);
    if(cue)return cue;
    if(asksWhy&&focus?.analysis)return unusedFallbackText([focus.analysis],seen)||authoredScaffolds(resolved).forQuestion(focus.questionId,'L3')?.text||offlineGuidanceEnd;
  }
  if (resolved?.isQuiz && quizSubmitted && resolved?.contextRef?.questionId
      && !(quizReview?.incorrect>0&&safeProactivePrompt)) {
    const item = (resolved.unit?.quizQuestions || []).find(q => q.id === resolved.contextRef.questionId);
    if(!item)return '这道题的课程提示暂未读取成功。请回到本题后重试。';
    const reference = item && compactMultiline(AssessmentFeedback.review(item)?.analysis || item.analysis || item.explanation || item.referenceAnswer || "", 1000);
    const scaffold=level=>authoredScaffolds(resolved).forQuestion(item.id,level)?.text;
    const levelHint=maxLevel>=2?scaffold('L2'):'',guided=maxLevel>=3?scaffold('L3'):'',example=maxLevel>=5?scaffold('L5'):'';
    const point=require('./courseware/functions-limits-r10/supports')[resolved?.unit?.knowledgePointId];
    if(maxLevel===1)return unusedFallbackText(['说说你刚才选择这一项的依据。','你最不确定的是题目里的哪一条条件？'],seen)||offlineGuidanceEnd;
    const requested=[...(asksExample?[example]:[]),...(asksStep?[levelHint]:[]),...(wantsRephrase?[guided,point?.conceptHint]:[])];
    const candidate=unusedFallbackText([...requested,levelHint,guided,example,maxLevel>=4?point?.nextStepPrompt:point?.conceptHint,
      ...(maxLevel>=3&&(/完整解析|完整答案|直接解释/.test(question)||(!guided&&!levelHint&&!example))?[reference]:[])],seen);
    return candidate?`第 ${(resolved.unit?.quizQuestions || []).indexOf(item)+1} 题的课程提示：\n\n${candidate}`:offlineGuidanceEnd;
  }
  if (quizReview?.incorrect > 0 && (safeProactivePrompt || /错题|复盘|错因|为什么错|哪里错/.test(question))) {
    const reviewIndex = Math.max(
      0,
      Math.min(
        Math.trunc(Number(resolved?.quizReviewIndex || 0)),
        Math.max(0, Number(quizReview.incorrectItems?.length || 1) - 1)
      )
    );
    const focusedWrong = quizReview.incorrectItems?.[reviewIndex] || {};
    if(maxLevel===1)return unusedFallbackText(['说说你当时为什么这样作答。','你最不确定的是哪一个条件？'],seen)||offlineGuidanceEnd;
    if(maxLevel<=3 && !history.some(row=>row.role==='assistant')) {
      return firstReviewMove(resolved,focusedWrong,`L${maxLevel}`,question,[],safeProactivePrompt);
    }
    const lines = [
      `现在复盘第 ${focusedWrong.position || reviewIndex + 1} 题（本轮第 ${reviewIndex + 1} / ${quizReview.incorrect} 道错题）。`,
      focusedWrong.studentResponse
        ? `你当时的作答是“${compactText(focusedWrong.studentResponse, 180)}”。${focusedWrong.correctAnswer ? `正确关系是“${compactText(focusedWrong.correctAnswer, 220)}”。` : ""}`
        : "",
      focusedWrong.aiFeedback
        ? `批改反馈指出：${compactText(focusedWrong.aiFeedback, 240)}`
        : focusedWrong.analysis
        ? `这题的关键是：${compactText(focusedWrong.analysis, 260)}`
        : "先把题目中的对象、条件和要求的结果分开，再检查使用的公式是否对应。",
      safeProactivePrompt
        ? '顺着你刚才的想法，找找题干里哪一个条件能帮你核对这一步。'
        : "如果你愿意，可以先说这是题意没读懂、概念记混，还是第一步不会。"
    ].filter(Boolean);
    const first=lines.join("\n\n");
    if(!seen.length)return first;
    const followup=unusedFallbackText([focusedWrong.analysis,focusedWrong.aiFeedback],seen);
    return followup?`再核对第 ${focusedWrong.position || reviewIndex + 1} 题的关键关系：\n\n${followup}`:offlineGuidanceEnd;
  }
  if(point){
    const scene=resolved?.scene?.teachingContext;
    // These are reviewed examples and steps from the course, not generated
    // explanations of the learner's unseen reasoning.
    const concept=maxLevel>=2?point.conceptHint:'',fact=maxLevel>=2?(scene?.fact||point.fact):'';
    const guided=maxLevel>=3?point.subgoalPrompt:'',nextStep=maxLevel>=4?point.nextStepPrompt:'';
    const example=maxLevel>=5?point.partialExamplePrompt:'',task=maxLevel>=4?(scene?.task||point.task):'';
    if(intent==='practice'){
      const prompt=unusedFallbackText([point.selfExplanationPrompt,nextStep,task],seen);
      return prompt?`练习：${prompt}`:offlineGuidanceEnd;
    }
    const requested=intent==='self_check'?[concept,point.selfExplanationPrompt]:
      asksExample?[example,nextStep]:wantsRephrase?[example,concept,guided]:
      asksStep?[nextStep,guided]:asksWhy?[concept,fact]:[];
    const firstReading=!seen.length&&!safeProactivePrompt&&!intent&&!asksExample&&!requestedForm&&maxLevel>=2;
    if(firstReading){
      return [compactMultiline(fact,700),compactMultiline(task,500)].filter(Boolean).join('\n\n');
    }
    const candidate=unusedFallbackText([...requested,concept,fact,guided,nextStep,point.selfExplanationPrompt,
      example,task,maxLevel>=2?point.fact:''],seen);
    if(!candidate)return offlineGuidanceEnd;
    return intent==='self_check'?`可以用这一条关系核对你的理解：\n\n${candidate}`:
      wantsRephrase?`换个角度：\n\n${candidate}`:candidate;
  }
  if (safeProactivePrompt) {
    const goal = compactText(
      resolved?.unit?.goal || resolved?.unit?.coreIntuition || contextFocus(resolved),
      260
    );
    const next=unusedFallbackText([resolved?.scene?.teachingContext?.task,resolved?.scene?.teachingContext?.fact,goal,resolved?.unit?.misconception],seen);
    return next||offlineGuidanceEnd;
  }
  if(seen.length){
    const candidate=unusedFallbackText([resolved?.scene?.teachingContext?.task,resolved?.scene?.teachingContext?.fact,
      resolved?.unit?.goal,resolved?.unit?.coreIntuition,resolved?.unit?.misconception,
      '回顾你刚才的操作，指出你最不确定的一个判断。'],seen);
    return candidate||offlineGuidanceEnd;
  }
  if (intent === "self_check") {
    const goal = compactText(
      resolved?.unit?.goal
        || resolved?.unit?.coreIntuition
        || contextFocus(resolved),
      260
    );
    const misconception = compactText(resolved?.unit?.misconception || "", 220);
    const lines = [
      `检查这句复述时，关键要看是否表达清楚：${goal || "当前知识点中的核心关系"}`
    ];
    if (misconception) lines.push(`还要避开这个容易混淆的地方：${misconception}`);
    lines.push("可以再对照上面两点，把主语、变化条件和结果各说清楚一次。");
    return lines.join("\n\n");
  }
  if (intent === "rephrase") {
    const focus = compactText(contextFocus(resolved), 220);
    const goal = compactText(resolved?.unit?.goal || resolved?.unit?.coreIntuition || "", 260);
    return [
      `换个角度看「${focus}」：先不背结论，把它拆成“研究对象、成立条件、得到的结果”三部分。`,
      goal ? `再用这条主线把三部分连起来：${goal}` : "先说清楚什么在变化、什么保持不变，再判断结果朝哪个方向发展。"
    ].join("\n\n");
  }
  if (intent === "practice") {
    const focus = compactText(contextFocus(resolved), 180);
    const goal = compactText(resolved?.unit?.goal || resolved?.unit?.coreIntuition || "", 220);
    return [
      `练习题：请围绕「${focus}」${goal ? `，用自己的话说明“${goal}”中的关键条件` : "，写出研究对象、条件和结果"}。`,
      "先写出你的判断和第一步理由。我暂不提供答案，等你作答后再帮你检查。"
    ].join("\n\n");
  }
  const focus = compactText(contextFocus(resolved), 220);
  const goal = compactText(resolved?.unit?.goal || resolved?.unit?.coreIntuition || "", 260);
  const misconception = compactText(resolved?.unit?.misconception || "", 220);
  const asksImage = /图|观察|哪里/.test(question);
  const lines = [
    `你问的是「${focus}」。`
  ];
  if (resolved?.contextRef?.coarse) {
    lines.push("下面先回顾当前知识点。你也可以选中具体文字，或描述图中哪个位置让你困惑，再继续提问。");
  }
  if (goal) lines.push(`抓住主线：${goal}`);
  if(resolved.scene?.teachingContext){lines.push(resolved.scene.teachingContext.fact,resolved.scene.teachingContext.task);return lines.join('\n\n');}
  if (asksExample) {
    lines.push("可以先取两个容易比较的数值，让变化量缩小到原来的一半，再比较图像或比值是否朝同一个方向稳定。");
  } else if (asksImage) {
    lines.push("观察时不要只盯着一个点，同时看“横向间隔、纵向变化、斜率或输出”三者是否同步变化。");
  } else {
    lines.push("这里的关键不是背结论，而是区分“正在趋近的过程”和“已经取到某个值”这两件事。");
  }
  if (misconception) lines.push(`容易踩的坑是：${misconception}`);
  if (shouldOfferLearningCheck(question)) {
    if (resolved?.scene) {
      lines.push(`现在试一下：回到「${resolved.scene.title}」，把同一参数先调大、再调小，分别说出你看到的一个不变量和一个变化量。`);
    } else {
      lines.push("现在试一下：用一句“当……变小时，……会……”描述当前课件，再把你不确定的那一段发给我。");
    }
  }
  return lines.join("\n\n");
}

function responseChunks(text = "", size = 28) {
  const source = String(text || "");
  const chunks = [];
  let current = "";
  for (const char of source) {
    current += char;
    if (current.length >= size || char === "\n") {
      chunks.push(current);
      current = "";
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

module.exports = {
  buildAssistantPrompt,
  buildInterventionPrompt,
  buildQuizAttemptSummary,
  quizQuestionContext,
  classifyAssistantTurn,
  buildCourseContextIndex,
  enforceQuizSafety,enforceInteractiveStageSafety,
  mockAssistantAnswer, authoredScaffolds,
  deterministicInterventionDecision,
  parseInterventionDecision,
  quizReviewContinuation,
  quizReviewReady,
  resolveAssistantContext,
  unresolvedVisualReferenceReply,
  responseChunks,
  sanitizeClientContext
};
