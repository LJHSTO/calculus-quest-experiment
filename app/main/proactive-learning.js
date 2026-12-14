(function initProactiveLearningCore(root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('../shared/proactive-timing') : root.ProactiveTiming,
    typeof module === 'object' && module.exports ? require('../shared/core-learning-task') : root.CoreLearningTask);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.ProactiveLearningCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createProactiveLearningCore(timing, coreTasks) {
  "use strict";

  function practiceAnswerKey(data) {
    const p = data.parameters || {};
    const ordered = obj => Object.entries(obj || {}).sort(([a], [b]) => a.localeCompare(b));
    switch (data.evidence_scope) {
      case "coordinate_height_practice":
        return JSON.stringify([data.challenge_id,p.method,p.height]);
      case "continuity_point_practice":
        return JSON.stringify([data.challenge_id,p.point_value]);
      case "openmaic_game_attempt":
        return JSON.stringify([data.knowledge_point_id, p.task, p.round, p.step, p.values]);
      case "guided_courseware_r7":
        return JSON.stringify([p.task_id, ordered(p.context), ordered(p.answers)]);
      case "native_construction_r9":
      case "native_construction_r10":
        return JSON.stringify([p.task_id, ordered(p.state)]);
      case "concept_exploration_attempt":
        return JSON.stringify([data.task_version, data.challenge_id, data.response]);
      default:
        return data.attempt_id || JSON.stringify([data.challenge_id, data.attempt_number]);
    }
  }

  const DEFAULTS = Object.freeze({
    repeatCount: 3,
    repeatWindowMs: 45 * 1000,
    ...timing.thresholds(),
    duplicateCommitMs: 800
  });

  const MEANINGFUL_EVENTS = new Set([
    "answer_select",
    "interactive_change",
    "interactive_click",
    "interactive_drag_end",
    "interactive_input",
    "interactive_scroll",
    "interactive_wheel",
    "ui_wheel",
    "parameter_change",
    "parameter_commit",
    "slide_page_view",
    "courseware_exploration_observed",
    "courseware_observable_evidence_captured",
    "courseware_attempt_submitted",
    "courseware_challenge_result",
    "resource_fullscreen",
    "short_answer_input",
    "knowledge_context_selected",
    "knowledge_question_asked",
    "knowledge_answer_received",
    "assistant_open",
    "assistant_close"
  ]);
  const REPEATED_PARAMETER_CONTINUATION_EVENTS = new Set([
    "interactive_change",
    "interactive_drag_end",
    "interactive_input",
    "parameter_change",
    "parameter_commit"
  ]);
  // Moments where the learner has just finished something and can act on a
  // suggestion. Kept in step with PROACTIVE_NATURAL_BOUNDARY_EVENTS in
  // knowledge-assistant.js, which gates the quiet_dwell deferral the same way.
  const NATURAL_BOUNDARY_EVENTS = new Set([
    "parameter_commit",
    "interactive_submit",
    "courseware_interaction_complete",
    "courseware_formative_check_submitted",
    "courseware_challenge_result",
    "courseware_exploration_observed",
    "courseware_attempt_submitted",
    "courseware_observable_evidence_captured",
    "slide_page_view"
  ]);

  function compactText(value = "", limit = 160) {
    return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
  }

  function timestamp(value, fallback = Date.now()) {
    if (Number.isFinite(value)) return Number(value);
    const parsed = Date.parse(String(value || ""));
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function unitFromEvent(event = {}) {
    const data = event.data || {};
    return {
      unitId: compactText(event.unitId || data.unitId, 160),
      unitLabel: compactText(event.unitLabel || data.unitLabel || "当前学习内容", 160),
      unitType: compactText(event.unitType || data.unitType, 80),
      sceneType: compactText(data.sceneType || event.sceneType, 80),
      supported: ["knowledge", "quiz", "slide", "interactive"].includes(
        compactText(event.unitType || data.unitType, 80)
      )
    };
  }

  function parameterChange(event = {}) {
    const data = event.data || {};
    const state = event.value || data.state || data.contextRef?.state || {};
    const parameter = compactText(
      state.parameter || state.param || data.parameter || data.label || "当前参数",
      120
    );
    const oldValue = state.oldValue ?? state.old ?? data.oldValue ?? "";
    const newValue = state.newValue ?? state.new ?? data.newValue ?? data.currentValue ?? "";
    const hasNewValue = newValue !== "" && newValue !== null && newValue !== undefined;
    const hasOldValue = oldValue !== "" && oldValue !== null && oldValue !== undefined;
    if (!parameter || !hasNewValue) return null;
    if (hasOldValue && String(oldValue) === String(newValue)) return null;
    return {
      parameter,
      oldValue: compactText(oldValue, 80),
      newValue: compactText(newValue, 80)
    };
  }

  function independentAttemptResult(event = {}) {
    const data = event.data || {};
    if ((event.eventType === "courseware_challenge_result" && data.independent !== true)
      || data.independent === false
      || Number(data.hint_count ?? data.hintCount) > 0
      || Number(data.reset_count ?? data.resetCount) > 0
      || data.error_type === "missed_expression"
      || data.selected_zone === "missed") return null;
    const raw = data.is_correct
      ?? data.isCorrect
      ?? data.correct
      ?? data.success
      ?? data.passed
      ?? data.completed
      ?? data.result;
    if (typeof raw === "boolean") return raw;
    if (typeof raw === "number") return raw > 0;
    const normalized = compactText(raw, 40).toLowerCase();
    if (["correct", "success", "passed", "pass", "completed", "true"].includes(normalized)) {
      return true;
    }
    if (["incorrect", "failed", "fail", "wrong", "false"].includes(normalized)) {
      return false;
    }
    const score = Number(data.score);
    const maxScore = Number(data.max_score ?? data.maxScore);
    if (Number.isFinite(score) && Number.isFinite(maxScore) && maxScore > 0) {
      return score >= maxScore * 0.6;
    }
    return null;
  }

  function createProactiveCoach(options = {}) {
    const config = { ...DEFAULTS, ...options };
    const cooldowns = new Map();
    const dismissStreaks = new Map();
    const commits = new Map();
    // Struggle observed while the learner is inside one activity type, per unit.
    // The switch is proposed at the NEXT natural boundary rather than the moment
    // the struggle is seen: a learner mid-drag should not be interrupted, and the
    // boundary is what makes "stop and look at it differently" a reasonable ask.
    const struggle = new Map();
    const practiceFailures = new Map();
    // Which activity types a knowledge point offers. Injected because the coach
    // only sees events, and the route is the only place that knows the candidate
    // set. Which types the learner has already opened is tracked here instead:
    // the coach receives every `knowledge_scene_select`, so it does not need to
    // depend on where the UI happens to keep its selection state.
    const sceneTypesFor = typeof options.sceneTypesFor === "function"
      ? options.sceneTypesFor
      : () => [];
    const visitedTypes = new Map();
    let currentUnit = null;
    let enteredAt = 0;
    let activity = timing.start(0), lastFailureAt = null, nextDwellAt = 0;
    let coreFailure = null, nextCoreRecoveryAt = 0;
    let formativeReview = null;
    let snoozedUnit = '';
    function unlockStage(previousStage) {
      if (!activity.stageId || activity.stageId === previousStage) return;
      coreFailure=null;nextCoreRecoveryAt=0;
      cooldowns.delete(currentUnit.unitId);
      if (snoozedUnit === currentUnit.unitId) snoozedUnit = '';
    }
    function advanceStage(stageId, at) {
      const previousStage = activity.stageId;
      timing.activity(activity, '', at, {stageId,progress:true});
      unlockStage(previousStage);
      nextDwellAt=0;
    }
    let activeSuggestion = null;
    let recentQuestionSignals = [];
    function recordQuestionSignal(signalFamily, at) {
      recentQuestionSignals = recentQuestionSignals.filter(entry => at - entry.at <= 120000).slice(-39);
      recentQuestionSignals.push({ signalFamily, at, unitId: currentUnit.unitId, sceneType: currentUnit.sceneType });
    }
    function noteAttempt(correct, errorFocus, at) {
      recordQuestionSignal(correct ? 'recovered' : errorFocus, at);
    }
    let presentedId = "";
    let lastResolution = null;
    let suggestionSequence = 0;
    const onSuppressed=typeof options.onSuppressed==='function'?options.onSuppressed:()=>{};
    const suppressionTimes=new Map();

    function enterUnit(event, at) {
      const next = unitFromEvent(event);
      if (currentUnit?.unitId === next.unitId) return enterScene(event, at);
      practiceFailures.clear();
      recentQuestionSignals = [];
      if (currentUnit?.unitId !== next.unitId) {
        cooldowns.delete(snoozedUnit); snoozedUnit=''; lastFailureAt=null;
      }
      currentUnit = next;
      formativeReview = null;
      coreFailure=null;nextCoreRecoveryAt=0;
      enteredAt = at;
      activity = timing.start(at, currentUnit?.sceneType === 'slide' ? 'slide:'+(event.data?.page||1) : '', event.data||{}); nextDwellAt=0;
      activeSuggestion = null;
      commits.clear();
      struggle.clear();
      // Opening a knowledge point already counts as experiencing its default scene.
      if (currentUnit.unitId && currentUnit.sceneType) {
        const visited = visitedTypes.get(currentUnit.unitId) || new Set();
        visited.add(currentUnit.sceneType);
        visitedTypes.set(currentUnit.unitId, visited);
      }
      return null;
    }

    function enterScene(event, at) {
      const sceneType = compactText(event.data?.sceneType || event.sceneType, 80);
      if (currentUnit.sceneType === sceneType) return null;
      practiceFailures.clear();
      if (snoozedUnit !== currentUnit.unitId) cooldowns.delete(currentUnit.unitId);
      currentUnit = { ...currentUnit, sceneType };
      coreFailure=null;nextCoreRecoveryAt=0;
      enteredAt = at;
      activity = timing.start(at, currentUnit?.sceneType === 'slide' ? 'slide:'+(event.data?.page||1) : '', event.data||{}); nextDwellAt=0;
      activity.slideBacktrackFromFailure = sceneType === 'slide' && lastFailureAt !== null && at-lastFailureAt<=300000;
      if (activity.slideBacktrackFromFailure && at-lastFailureAt<=120000) recordQuestionSignal('slideBacktrackFromFailure', at);
      commits.clear();
      // The struggle belonged to the previous activity type; it does not carry over.
      struggle.clear();
      if (currentUnit.unitId && sceneType) {
        const visited = visitedTypes.get(currentUnit.unitId) || new Set();
        visited.add(sceneType);
        visitedTypes.set(currentUnit.unitId, visited);
      }
      return null;
    }

    function resetActivityBoundary(at) {
      enteredAt = at;
      if(formativeReview)formativeReview.due=at+config.formativeReviewWaitMs;
      coreFailure=null;nextCoreRecoveryAt=0;
      activity = timing.start(at, activity.stageId, {page:activity.page}); nextDwellAt=0;
      activeSuggestion = null;
      commits.clear();
      return null;
    }

    function canSuggest(kind, at, options = {}) {
      if (!currentUnit?.unitId || !currentUnit.supported || activeSuggestion) return false;
      return options.verifiedCoreFailure === true
        || (options.bypassCooldown === true && ['independent_attempt_outcome','formative_outcome','quiz_review'].includes(kind) && snoozedUnit !== currentUnit.unitId)
        || at >= Number(cooldowns.get(currentUnit.unitId) || 0);
    }

    function createSuggestion(kind, at, content = {}, options = {}) {
      if (!canSuggest(kind, at, options)) {
        const reason=!currentUnit?.supported?'unsupported_unit':activeSuggestion?'active_candidate_exists':'client_cooldown';
        const key=`${currentUnit?.unitId}:${kind}:${reason}`;
        if(at-(suppressionTimes.get(key)||0)>=30000){suppressionTimes.set(key,at);onSuppressed({kind,reason,unitId:currentUnit?.unitId,sceneType:currentUnit?.sceneType,at:new Date(at).toISOString(),source:'client_candidate_filter'});}
        return null;
      }
      activeSuggestion = Object.freeze({
        id: `${currentUnit.unitId}:${kind}:${++suggestionSequence}`,
        kind,
        stageId:activity.stageId,
        unitId: currentUnit.unitId,
        dismissStreak: Number(dismissStreaks.get(currentUnit.unitId) || 0),
        createdAt: new Date(at).toISOString(),
        ...content
      });
      return activeSuggestion;
    }

    function repeatedParameterSuggestion(change, at) {
      return createSuggestion("repeated_parameter", at, {
        parameter: change.parameter,
        oldValue: change.oldValue,
        newValue: change.newValue,
        eyebrow: "知点留意到",
        title: `你连续调整了「${change.parameter}」`,
        body: "先别急着继续拖动，找出一个随它改变的量，会更容易看清这段课件的关系。",
        actionLabel: "带我观察",
        question: `我连续调整了${change.parameter}，但还不确定该重点观察哪些量。请结合当前课件告诉我应该先看哪里。`,
        contextMode: "recent_interaction"
      });
    }

    function independentAttemptSuggestion(event, at) {
      const success = independentAttemptResult(event);
      if (success === null || currentUnit?.unitType === "quiz") return null;
      const data = event.data || {};
      return createSuggestion("independent_attempt_outcome", at, {
        success,
        sourceEventType: compactText(event.eventType, 80),
        attemptId: compactText(
          data.attempt_id || data.attemptId || data.challenge_id || data.challengeId,
          120
        ),
        eyebrow: "知点正在核对",
        title: "独立尝试结果已记录",
        body: "知点会结合刚才的帮助和这次回答，判断是否需要再解释一步。你也可以先自己继续。",
        actionLabel: "继续",
        question: "",
        contextMode: "unit"
      }, { bypassCooldown: true });
    }

    function quizSuggestion(event, at, recheck = false) {
      const incorrect = Math.max(0, Number(event.data?.incorrect || 0));
      const correct = Math.max(0, Number(event.data?.correct || 0));
      const pendingReview = Math.max(0, Number(event.data?.pendingReview || 0));
      if (pendingReview > 0) return null;
      const phase = compactText(event.data?.phase, 40).toLowerCase();
      if (phase === "formative") {
        return createSuggestion("formative_outcome", at, {
          incorrect,
          correct,
          pendingReview,
          phase,
          formativeReviewRecheck: recheck,
          questionCount: Math.max(0, Number(event.data?.questionCount || 0)),
          eyebrow: "知点正在核对",
          title: "形成性结果已记录",
          body: "知点会在发现学习线索时给你一条温和提醒。",
          actionLabel: "继续",
          question: "",
          contextMode: "unit"
        }, { bypassCooldown: true });
      }
      if (!incorrect) return null;
      return createSuggestion("quiz_review", at, {
        incorrect,
        correct,
        pendingReview,
        questionCount: Math.max(0, Number(event.data?.questionCount || 0)),
        eyebrow: "适合现在复盘",
        title: `${incorrect} 道错题可以逐题复盘`,
        body: "从第一道错题开始判断卡点，解释后可以继续下一题。",
        actionLabel: "开始复盘",
        question: "",
        contextMode: "unit"
      });
    }

    function quietDwellSuggestion(at, dwell) {
      const label = currentUnit?.unitLabel || "这一处";
      const family = dwell.slideBacktrackFromFailure ? 'slideBacktrackFromFailure'
        : dwell.slideDwellTriggered ? 'slide_dwell' : dwell.unproductiveStageDwell ? 'unproductive_stage_dwell' : '';
      if (family) recordQuestionSignal(family, at);
      return createSuggestion("quiet_dwell", at, {
        ...dwell,
        eyebrow: "需要一个切入点吗",
        title: `从「${label}」找一个观察点`,
        body: dwell.slideDwellTriggered
          ? '这一页的信息量不小。要不要用一个简单的数字例子，把这页的核心关系顺一遍？'
          : '刚才你试了几次操作。选一个量盯着看，再动一次，会看到什么变化？',
        actionLabel: "给我一个切入点",
        question: `我在「${label}」停了一会儿，应该先观察哪里？请给我一个简短的观察任务，不要直接替我下结论。`,
        contextMode: "unit"
      });
    }

    function recordParameterCommit(event, at) {
      const change = parameterChange(event);
      if (!change) return null;
      if(typeof window!=="undefined" && window.CoursewareSemantics?.parameterRelevant(currentUnit?.unitId,change.parameter)===false)return null;
      const key = `${currentUnit?.sceneType || event.sceneType || "scene"}:${change.parameter}`;
      const fingerprint = `${change.oldValue}\n${change.newValue}`;
      const recent = (commits.get(key) || [])
        .filter((item) => at - item.at <= config.repeatWindowMs);
      const duplicate = recent.some((item) => (
        item.fingerprint === fingerprint && at - item.at <= config.duplicateCommitMs
      ));
      if (duplicate) {
        commits.set(key, recent);
        return null;
      }
      recent.push({ at, fingerprint });
      commits.set(key, recent);
      if (recent.length < config.repeatCount) return null;
      return repeatedParameterSuggestion(change, at);
    }

    function continuesActiveSuggestion(eventType) {
      return activeSuggestion?.kind === "repeated_parameter"
        && REPEATED_PARAMETER_CONTINUATION_EVENTS.has(eventType);
    }

    // --- representation switch -------------------------------------------------
    // Trigger design: struggle first, boundary second.
    //
    // Need. The learner has to have actually tried and not got there: repeated
    // parameter commits in this scene without progress, or a judged attempt that
    // came back wrong. Time spent alone is not enough — sitting and thinking is not
    // struggling.
    //
    // Timing. The proposal waits for a natural boundary, the same set of events
    // that already gates `quiet_dwell`. Interrupting mid-drag would be worse than
    // saying nothing, and "look at this a different way" only makes sense at a
    // moment where the learner can act on it.
    //
    // Availability. Switching is pointless if every activity type has been opened,
    // so the proposal is dropped when there is nothing unseen to offer.
    //
    // How much struggle is enough. A single failed attempt is NOT enough: one
    // mistake is what the scaffold ladder is for, and it escalates one level. A
    // representation switch is a bigger claim — "this whole way of looking at it
    // is not working" — so it needs more evidence than that. Failures weigh double
    // because they are judged outcomes rather than mere activity, which makes the
    // bar reachable by two failures, by one failure plus one more commit, or by
    // three commits with no progress.
    const STRUGGLE_THRESHOLD = 3;
    const FAILURE_WEIGHT = 2;
    const STRUGGLE_WINDOW_MS = 5 * 60 * 1000;

    function noteStruggle(unitId, kind, at) {
      const entry = struggle.get(unitId) || { parameterCommits: 0, failedAttempts: 0, lastAt: at };
      if (at - entry.lastAt > STRUGGLE_WINDOW_MS) {
        entry.parameterCommits = 0;
        entry.failedAttempts = 0;
      }
      if (kind === "parameter") entry.parameterCommits += 1;
      if (kind === "failure") entry.failedAttempts += 1;
      entry.lastAt = at;
      struggle.set(unitId, entry);
      return entry;
    }

    function struggleLevel(unitId) {
      const entry = struggle.get(unitId);
      if (!entry) return 0;
      return entry.parameterCommits + entry.failedAttempts * FAILURE_WEIGHT;
    }

    function representationSwitchSuggestion(at) {
      const unitId = currentUnit?.unitId || "";
      const offered = sceneTypesFor(unitId) || [];
      const available = (Array.isArray(offered) ? offered : []).map((type) => ({
        typeId: compactText(type?.typeId || type?.id || type, 40),
        title: compactText(type?.title || type?.label || type?.typeId || type, 120)
      })).filter((type) => type.typeId);
      if (!available.length) return null;
      const experienced = new Set(visitedTypes.get(unitId) || []);
      const current = compactText(currentUnit?.sceneType, 80);
      if (current) experienced.add(current);
      const unseen = available.filter((type) => !experienced.has(type.typeId));
      if (!unseen.length) return null;
      const target = unseen[0];
      return createSuggestion("representation_switch", at, {
        targetTypeId: target.typeId,
        targetTitle: target.title,
        availableTypes: available.map((type) => type.typeId),
        experiencedTypes: [...experienced],
        eyebrow: "知点有个建议",
        title: "换一种方式看同一件事",
        body: `你在当前课件里已经试了几次。同一个知识点还有「${target.title}」这种看法，`
          + "换过去也许更容易看清。要试试吗？",
        actionLabel: "换个方式看看",
        question: "",
        contextMode: "unit"
      });
    }

    function consume(event = {}, atValue) {
      const at = timestamp(atValue, timestamp(event.timing?.clientAt));
      const eventType = compactText(event.eventType, 80);
      if (["unit_enter", "repeat_unit_enter"].includes(eventType)) {
        return enterUnit(event, at);
      }
      if (!currentUnit?.unitId || compactText(event.unitId, 160) !== currentUnit.unitId) return null;
      if (eventType === 'knowledge_answer_received') formativeReview = null;
      if (['knowledge_scene_select','classroom_surface_enter'].includes(eventType)) return enterScene(event, at);
      if (["visibility", "view_change", "switch_view"].includes(eventType)) {
        return resetActivityBoundary(at);
      }

      const priorStage = activity.stageId;
      timing.activity(activity,eventType,at,{page:event.data?.page,slide:event.data?.readingMetadata,stageId:event.data?.stageId});
      unlockStage(priorStage);
      if (['interactive_submit','courseware_interaction_complete','support_cycle_closed','support_cycle_check_result'].includes(eventType)) advanceStage(event.data?.stageId,at);
      if (MEANINGFUL_EVENTS.has(eventType)) {
        if (
          activeSuggestion
          && activeSuggestion.id !== presentedId
          && !["quiz_review", "formative_outcome"].includes(activeSuggestion.kind)
          && !continuesActiveSuggestion(eventType)
        ) {
          resolve("ignore", at);
        }
      }
      if (["quiz_submit_success", "quiz_review_ready"].includes(eventType)) {
        cooldowns.delete(snoozedUnit); snoozedUnit=''; advanceStage(currentUnit.unitId,at);
        if(config.formativeReviewWaitMs && event.data?.phase==='formative'
          && Number(event.data?.incorrect)===1 && !Number(event.data?.pendingReview)){
          formativeReview ??= {event,due:at+config.formativeReviewWaitMs};
        }
        return quizSuggestion(event, at);
      }
      const original=globalThis.CoreLearningTask?.verifyOriginalEvent?.(currentUnit.unitId,event.data,eventType);
      if(original){
        const errorFocus=coreTasks.originalErrorFocus(currentUnit.unitId,original.completionStage,original.observed);
        const collision=()=>coreTasks.perspectiveCollision(currentUnit.unitId,errorFocus,{...original.observed,misconceptionCode:original.misconceptionCode,stageId:original.completionStage});
        if(original.kind==='attempt'){advanceStage(original.completionStage,at);lastFailureAt=original.correct===false?at:null;noteAttempt(original.correct,errorFocus,at);}
        const unit=typeof getUnit==='function'?getUnit(currentUnit.unitId):null;
        const summary=globalThis.CoreLearningActivity?.originalResult?.(unit);
        if(original.sceneVersion===globalThis.CoreLearningTask?.originalVersion){
          const content={sourceEventType:eventType,attemptId:original.attemptId,stageId:original.completionStage,
            originalVersion:original.sceneVersion,contextMode:'unit'};
          if(original.kind==='observation'){
            if(summary?.reflectionEligible)return createSuggestion('exploration_reflection',at,{...content,
              title:'一起看看不同的观察？',body:'刚才的两侧趋势有哪些区别？'},{bypassCooldown:true});
            return null;
          }
          if(summary?.verifiedAttempt&&summary.attemptId===original.attemptId){
            if(summary.latestCorrect===false){
              coreFailure={...content,title:'要一起检查这一步吗？',body:collision(),errorFocus,failedAt:at};
              nextCoreRecoveryAt=at+timing.coreRecoveryWaitMs;
              return createSuggestion('task_difficulty',at,coreFailure,{verifiedCoreFailure:true});
            }
            coreFailure=null;nextCoreRecoveryAt=0;
            // Independently successful learners can also receive an optional
            // challenge. The server applies the same opportunity budget and
            // prior-help checks before offering it.
            if(summary.completed&&summary.correct===true)return createSuggestion('mastery_enrichment',at,{...content,
              title:'想试试一个新情形吗？',body:'把刚才的经验用到新的问题。'},{bypassCooldown:true});
          }
          return null;
        }
        if(original.kind==='observation'){
          const comparison=summary;
          if(comparison?.reflectionEligible)return createSuggestion('exploration_reflection',at,{
            sourceEventType:eventType,attemptId:original.attemptId,contextMode:'unit',
            title:'一起看看两种观察？',body:'刚才的左右读数有什么不同？'
          },{bypassCooldown:true});
          return null;
        }
        if(original.completed&&typeof original.correct==='boolean')return createSuggestion(original.correct?'mastery_enrichment':'task_difficulty',at,{
          sourceEventType:eventType,attemptId:original.attemptId,contextMode:'unit',
          title:original.correct?'想试试另一个情形吗？':'要一起检查这一步吗？',
          body:original.correct?'把刚才的操作用到一个新情形。':collision(),errorFocus
        },{bypassCooldown:true});
      }
      if(eventType==='courseware_exploration_observed'){
        const data = event.data || {};
        if(data.evidence_scope === 'core_comparison_v1' && data.counts_as_student_evidence !== false
          && data.emission_source !== 'authored_playback') {
          const observation = globalThis.CoreLearningTask?.verifyObservation?.(currentUnit.unitId, data);
          if (observation?.predictionMismatch === true) return createSuggestion('exploration_reflection', at, {
            sourceEventType:eventType, attemptId:data.attempt_id, contextMode:'unit',
            title:'刚才的比较发现了什么？',body:'根据观察核对最初的判断。'
          },{bypassCooldown:true});
        }
        return null;
      }
      if ([
        "courseware_challenge_result",
        "courseware_formative_check_submitted"
      ].includes(eventType)) {
        const data=event.data||{};
        if (data.counts_as_student_evidence === false || data.source === "authored_playback" || data.emission_source === "authored_playback") return null;
        if(data.evidence_scope === 'core_task_v1' && eventType === 'courseware_challenge_result') {
          const attempt = globalThis.CoreLearningTask?.verifyAttempt?.(currentUnit.unitId,data);
          if(!attempt?.completed || typeof attempt.correct!=='boolean')return null;
          advanceStage('core:verify',at);lastFailureAt=attempt.correct?null:at;noteAttempt(attempt.correct,'concept',at);
          const content={
            sourceEventType:eventType,attemptId:data.attempt_id,contextMode:'unit',
            stageId:'core:verify',
            title:attempt.correct?'想挑战一个新情境吗？':'要一起核对刚才的发现吗？',
            body:attempt.correct?'试着把这里的发现用到另一种情况。':coreTasks.perspectiveCollision(currentUnit.unitId,'concept',{stageId:'core:verify'})
          };
          coreFailure=attempt.correct?null:{...content,failedAt:at};
          nextCoreRecoveryAt=at+timing.coreRecoveryWaitMs;
          return createSuggestion(attempt.correct?'mastery_enrichment':'task_difficulty',at,content,{verifiedCoreFailure:!attempt.correct});
        }
        if(eventType==='courseware_challenge_result' && data.independent===false
          && ['coordinate_height_practice','continuity_point_practice','assisted_game_attempt','concept_exploration_attempt','openmaic_game_attempt','guided_courseware_r7','native_construction_r9','native_construction_r10'].includes(data.evidence_scope) && typeof data.is_correct==='boolean') {
          advanceStage(data.stageId||data.stage_id||data.challenge_id,at);lastFailureAt=data.is_correct?null:at;
          const key=currentUnit.unitId;
          const errorFocus=['coordinate_height_practice','continuity_point_practice'].includes(data.evidence_scope)?'slip':'concept';
          noteAttempt(data.is_correct,errorFocus,at);
          const recent=(practiceFailures.get(key)||[]).filter(x=>at-x.at<=300000);
          if(data.is_correct)practiceFailures.set(key,[]);
          else {
            const id=practiceAnswerKey(data);
            if (recent.some(x=>x.id===id)) return null;
            recent.push({id,at});
            practiceFailures.set(key,recent);
            return createSuggestion('task_difficulty',at,{
              attemptId:id,sourceEventType:eventType,contextMode:'unit',
              title:'知点可以陪你核对这一步',body:coreTasks.perspectiveCollision(key,errorFocus),errorFocus
            },{bypassCooldown:true});
          }
          return null;
        }
        const attempt = independentAttemptResult(event);
        if(typeof attempt==='boolean'){advanceStage(data.stageId||data.stage_id,at);lastFailureAt=attempt?null:at;}
        if (attempt === false && currentUnit.unitType !== "quiz") {
          noteStruggle(currentUnit.unitId, "failure", at);
        }
        return independentAttemptSuggestion(event, at);
      }
      if (eventType === "parameter_commit" && currentUnit.unitType !== "quiz") {
        const suggestion = recordParameterCommit(event, at);
        // A repeated-parameter suggestion already covers "you keep fiddling"; the
        // switch is for the case where that has not resolved anything, so the
        // struggle is counted either way and the switch is offered at a boundary.
        if (!suggestion) noteStruggle(currentUnit.unitId, "parameter", at);
        if (suggestion) return suggestion;
      }
      // Boundary: offer a different activity type if the current one is not working.
      if (
        NATURAL_BOUNDARY_EVENTS.has(eventType)
        && currentUnit.unitType !== "quiz"
        && struggleLevel(currentUnit.unitId) >= STRUGGLE_THRESHOLD
      ) {
        const switchSuggestion = representationSwitchSuggestion(at);
        if (switchSuggestion) {
          // The struggle has been acted on; do not raise the same proposal again
          // until new evidence accumulates.
          struggle.delete(currentUnit.unitId);
          return switchSuggestion;
        }
      }
      return null;
    }

    function tick(atValue = Date.now()) {
      const at = timestamp(atValue);
      if (activeSuggestion) return activeSuggestion;
      if(formativeReview && at>=formativeReview.due){
        const {event}=formativeReview;
        formativeReview=null;
        return quizSuggestion(event,at,true);
      }
      if (!currentUnit?.supported || currentUnit.unitType === "quiz") return null;
      if(coreFailure && coreFailure.stageId===activity.stageId && at>=nextCoreRecoveryAt
        && at-coreFailure.failedAt<timing.coreFailureWindowMs
        && at-activity.lastMicroActivityAt>=timing.coreRecoveryQuietMs){
        nextCoreRecoveryAt=at+30000;
        return createSuggestion('task_difficulty',at,{...coreFailure,stageRecovery:true},{verifiedCoreFailure:true});
      }
      const readingScene = currentUnit.unitType === "slide" || currentUnit.sceneType === "slide";
      if (at < nextDwellAt) return null;
      if (activity.slideBacktrackFromFailure && at-lastFailureAt>300000) activity.slideBacktrackFromFailure=false;
      if(readingScene&&!activity.slideMetadata&&typeof getUnit==='function'){
        const slide=getUnit(currentUnit.unitId)?.scene?.content?.knowledgePoint?.slide;
        activity.slideMetadata=timing.slideMetadata(slide?.pages?.[activity.page-1]||(activity.page===1?slide?.canvas:null));
      }
      const dwell = timing.dwell(activity,at,readingScene,config);
      return dwell ? quietDwellSuggestion(at,dwell) : null;
    }

    function resolve(reason = "dismiss", atValue = Date.now()) {
      if (!activeSuggestion) return null;
      const resolved = activeSuggestion;
      const at = timestamp(atValue);
      const previousStreak = Number(dismissStreaks.get(resolved.unitId) || 0);
      const negativeResolution = reason === "dismiss";
      const nextStreak = negativeResolution
        ? Math.min(previousStreak + 1, 3)
        : reason === "accept" ? 0 : previousStreak;
      dismissStreaks.set(resolved.unitId, nextStreak);
      const noClientCooldown = ["outcome-recorded", "not-shown", "ignore", "agent-silent"].includes(reason);
      const cooldownUntil = noClientCooldown
        ? 0
        : at + (reason === "snooze" ? timing.snoozeMs : config.cooldownMs);
      if (reason === 'snooze') snoozedUnit=resolved.unitId;
      else if (snoozedUnit === resolved.unitId) snoozedUnit='';
      if (cooldownUntil) cooldowns.set(resolved.unitId, cooldownUntil);

      activeSuggestion = null;
      commits.clear();
      if (!noClientCooldown) {advanceStage(activity.stageId,at);activity.pageEnteredAt=at;}
      if(resolved.kind==='quiet_dwell') {
        nextDwellAt=at+config.dwellThresholdMs;
        const stallDue=Math.max(activity.lastProgressAt,activity.stageReadingUntil)+config.unproductiveThresholdMs;
        if(noClientCooldown && !resolved.slideDwellTriggered && !resolved.unproductiveStageDwell && stallDue>at)
          nextDwellAt=Math.min(nextDwellAt,stallDue);
      }
      lastResolution = {
        ...resolved,
        resolution: compactText(reason, 40) || "dismiss",
        dismissStreak: nextStreak,
        cooldownUntil,
        resolvedAt: new Date(at).toISOString(),
        latencyMs: Math.max(0, at - timestamp(resolved.createdAt, at))
      };
      return lastResolution;
    }

    function reset(options = {}) {
      currentUnit = null;
      formativeReview = null;
      recentQuestionSignals = [];
      enteredAt = 0;
      activity=timing.start(0);lastFailureAt=null;nextDwellAt=0;
      coreFailure=null;nextCoreRecoveryAt=0;
      activeSuggestion = null;
      lastResolution = null;
      commits.clear();
      if (options.clearCooldowns === true) {
        snoozedUnit='';practiceFailures.clear();
        cooldowns.clear();
        dismissStreaks.clear();
      }
      return true;
    }
    function setDwellThreshold(value){const n=Number(value);if(Number.isFinite(n)&&n>=0)config.dwellThresholdMs=n;return config.dwellThresholdMs;}

    return Object.freeze({
      consume,
      tick,
      resolve,
      reset,
      setDwellThreshold,
      supportResolved(reason,at=Date.now()) {
        if(!currentUnit)return;
        advanceStage(activity.stageId,at); activity.pageEnteredAt=at;
        if(coreFailure)nextCoreRecoveryAt=Math.max(nextCoreRecoveryAt,at+timing.coreRecoveryWaitMs);
        const snoozed=reason==='inquiry_postponed'||reason==='postponed';
        if(!snoozed&&snoozedUnit===currentUnit.unitId&&at<cooldowns.get(currentUnit.unitId))return;
        snoozedUnit=snoozed?currentUnit.unitId:'';
        cooldowns.set(currentUnit.unitId,at+(snoozed?timing.snoozeMs:config.cooldownMs));
      },
      setProfile(profile){Object.assign(config,timing.thresholds(profile));},
      markPresented(id) {
        if (activeSuggestion?.id === id) presentedId = id;
      },
      recentQuestionSignals() { return recentQuestionSignals.slice(); },
      getSuggestion() {
        return activeSuggestion;
      },
      takeResolution() {
        const resolution = lastResolution;
        lastResolution = null;
        return resolution;
      },
      getCurrentUnit() {
        return currentUnit ? { ...currentUnit, enteredAt, ...activity, lastMeaningfulAt:activity.lastMicroActivityAt } : null;
      },
      getPreference() {
        return {
          dismissStreak: currentUnit?.unitId
            ? Number(dismissStreaks.get(currentUnit.unitId) || 0)
            : 0,
          cooldownUntil: currentUnit?.unitId
            ? Number(cooldowns.get(currentUnit.unitId) || 0)
            : 0
        };
      }
    });
  }

  // A navigation reminder, not a difficulty score or an agent intervention.
  function createHelpEntryObserver() {
    let key='',lastTick=0,elapsed=0,moves=[],lastMove=0;
    const shown = new Set();
    function resetActivity(at){elapsed=0;moves=[];lastMove=0;lastTick=at;}
    return {
      activity(kind,at=Date.now()) {
        if(kind==='pointer'){
          if(at-lastMove>=10000){moves.push(at);lastMove=at;}
          moves=moves.filter(t=>at-t<=60000);
        }else resetActivity(at);
      },
      tick(context={},at=Date.now()) {
        if(key!==context.key){key=context.key||'';resetActivity(at);}
        if(!key||!context.eligible){resetActivity(at);return null;}
        const delta=at-lastTick;lastTick=at;
        if(delta<0||delta>15000){resetActivity(at);return null;}
        elapsed+=delta;
        const lesson = context.lesson || key;
        if(shown.has(lesson))return null;
        const pointer=!context.reading&&elapsed>=60000&&at-lastMove<=15000&&moves.filter(t=>at-t<=60000).length>=3;
        if(!pointer&&elapsed<(context.reading?90000:180000))return null;
        shown.add(lesson);
        return {kind:pointer?'pointer_without_action':'quiet_pause',visibleSeconds:Math.round(elapsed/1000),calibrated:false};
      }
    };
  }

  return Object.freeze({ createProactiveCoach, createHelpEntryObserver, practiceAnswerKey });
});
