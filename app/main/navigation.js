// View, chapter, unit, completion, and activity-log navigation.
let completionNavigationInFlight = "";
let navigationRevision = 0;
let suspendedLearningViewport = null;
const learningViewportSelectors=['#lesson-player','.core-learning-activity','.multi-scene-slide-panel','.multi-scene-scene-panel','.player'];
function captureLearningViewport(){
  const owner=state.participant?.participantId||'';
  suspendedLearningViewport={owner,unitId:currentUnitId,windowY:window.scrollY,
    offsets:learningViewportSelectors.map(selector=>[selector,document.querySelector(selector)?.scrollTop||0])};
}
function restoreLearningViewport(){
  const saved=suspendedLearningViewport;
  if(!saved||saved.owner!==(state.participant?.participantId||'')||saved.unitId!==currentUnitId)return false;
  requestAnimationFrame(()=>{
    if(currentView!=='learn'||currentUnitId!==saved.unitId||saved.owner!==(state.participant?.participantId||''))return;
    window.scrollTo({top:saved.windowY,behavior:'instant'});
    for(const [selector,top] of saved.offsets){const node=document.querySelector(selector);if(node)node.scrollTop=top;}
  });
  return true;
}
function scrollLearningStart() {
  const targetUnit=currentUnitId;
  requestAnimationFrame(()=>{
    if(currentView!=="learn"||currentUnitId!==targetUnit)return;
    const top=document.querySelector(".player-top"),player=document.querySelector("#lesson-player");
    for(let node=player;node&&node!==document.body;node=node.parentElement){if(node.scrollHeight>node.clientHeight&&/auto|scroll/.test(getComputedStyle(node).overflowY))node.scrollTop=0;}
    if(top){const header=document.querySelector(".app-header")?.getBoundingClientRect().height||0;window.scrollTo({top:Math.max(0,top.getBoundingClientRect().top+window.scrollY-header-8),behavior:"instant"});}
  });
}
function renderAll() {
  // A restored tab can carry a later cursor without a saved first-lesson decision.
  if (globalThis.firstLessonCalibrationBlocks?.(currentUnitId)) {
    currentChapterId = 'V14-C1';
    currentUnitId = window.StudyStages.firstLessonCheck;
    state.returnToQuiz = null;
  }
  applyView(currentView);
  renderAuth();
  renderMetrics();
  renderChapters();
  renderLessons();
  renderPlayer();
  renderLibrary();
  renderProgress();
  if (typeof renderLearningSyncStatus === "function") renderLearningSyncStatus();
  if (typeof renderFeedbackPage === "function") renderFeedbackPage();
  window.dispatchEvent(new CustomEvent("cq:lesson-rendered", {
    detail: {
      view: currentView,
      chapterId: currentChapterId,
      unitId: currentUnitId
    }
  }));
}

function applyView(view) {
  const nextView = validViews.has(view) ? view : "home";
  currentView = nextView;
  document.querySelectorAll(".view").forEach((node) => node.classList.toggle("active", node.id === `${nextView}-view`));
  document.querySelectorAll("[data-view]").forEach((node) => {
    if (node.classList.contains("nav-button")) node.classList.toggle("active", node.dataset.view === nextView);
  });
  window.dispatchEvent(new CustomEvent('cq:view-changed',{detail:{view:nextView}}));
  if (typeof scheduleLearningActionDockPosition === "function") {
    scheduleLearningActionDockPosition();
  }
}

function captureLastLearningContext() {
  if (currentView !== "learn" || !currentUnitId || typeof ReturnContext === "undefined") return;
  state.lastLearningContext = ReturnContext.captureLearningContext({
    chapterId: currentChapterId,
    unitId: currentUnitId,
    sceneType: state.selectedKnowledgeScenes?.[currentUnitId] || ""
  });
}

function switchView(view, { unitChecked = false } = {}) {
  const nextView = validViews.has(view) ? view : "home";
  if(nextView===currentView&&nextView==='learn')return;
  const leavingLearning=currentView==='learn'&&nextView!=='learn';
  const returningLearning=currentView!=='learn'&&nextView==='learn';
  if (leavingLearning) {
    captureLastLearningContext();
    captureLearningViewport();
  }
  analyticsTrack("switch_view", { data: { from: currentView, to: nextView } });
  currentView = nextView;
  applyView(currentView);
  if (currentView === "feedback" && typeof renderFeedbackPage === "function") renderFeedbackPage();
  saveState();
  if(leavingLearning&&typeof syncLearningSnapshot==='function')syncLearningSnapshot('leave_learning_view').catch(()=>{});
  if (!(returningLearning && restoreLearningViewport())) {
    // The course iframe can receive input as soon as the learning view opens.
    // Finish the viewport reset before a learner presses one of its controls.
    window.scrollTo({ top: 0, behavior: returningLearning ? "instant" : "smooth" });
  }
  trackLearningEvent("switch_view", { view: currentView });
  if(currentView==='learn'&&!unitChecked&&window.LearnerSetup)window.LearnerSetup.allowsUnit(getUnit()||{});
  if(currentView==='learn'&&getUnit()?.assessmentPhase==='pre'&&!returningLearning)scrollLearningStart();
}

async function returnToLearningCourseware() {
  const fallback = typeof ReturnContext === "undefined"
    ? { chapterId: currentChapterId, unitId: currentUnitId, sceneType: "" }
    : ReturnContext.captureLearningContext({
        chapterId: currentChapterId,
        unitId: currentUnitId,
        sceneType: state.selectedKnowledgeScenes?.[currentUnitId] || ""
      });
  const context = typeof ReturnContext === "undefined"
    ? fallback
    : ReturnContext.resolveLearningContext(state.lastLearningContext, fallback);

  if (globalThis.firstLessonCalibrationBlocks?.(context.unitId)) {
    switchView('learn');
    focusFirstLessonCalibration();
    return false;
  }
  const sameLesson=context.unitId===currentUnitId&&context.chapterId===currentChapterId;
  if(!sameLesson&&context.unitId&&window.TaskSupport&&!window.TaskSupport.canLeaveUnit(context.unitId))return false;
  currentChapterId = context.chapterId || currentChapterId;
  currentUnitId = context.unitId || currentUnitId;
  const changedScene=context.sceneType&&currentUnitId&&typeof setKnowledgeSceneType==='function'
    ?setKnowledgeSceneType(currentUnitId,context.sceneType):false;
  switchView("learn");
  const player=document.querySelector('#lesson-player');
  if(!sameLesson||changedScene||!player?.childElementCount||player.querySelector('.loading-state,.course-load-error'))renderAll();

  if (currentChapterId && (!currentUnitId || !getUnit(currentUnitId)) && typeof ensureChapterLoaded === "function") {
    try {
      await ensureChapterLoaded(currentChapterId);
    } catch {
      // Keep the current course context even if the chapter reload fails.
    }
    renderAll();
  }

  const playerTop = document.querySelector(".player-top");
  if (playerTop&&!restoreLearningViewport()) {
    scrollLearningStart();
  }
}

function returnToQuizFromCourseware(unitId = currentUnitId) {
  const context = typeof quizResourceReviewContext === "function"
    ? quizResourceReviewContext(unitId)
    : null;
  if (!context?.quizUnit) return false;
  if(window.TaskSupport&&!window.TaskSupport.canLeaveUnit(context.quizUnit.id))return false;
  const questionId = context.questionId || "";
  state.returnToQuiz = null;
  if (typeof analyticsTrack === "function") {
    analyticsTrack("quiz_resource_review_returned", {
      source: "quiz",
      data: {
        fromUnitId: unitId,
        targetUnitId: context.quizUnit.id,
        questionId
      }
    });
  }
  currentChapterId = context.quizUnit.chapterId;
  currentUnitId = context.quizUnit.id;
  switchView("learn");
  renderAll();
  window.KnowledgeAssistant?.sync?.();
  const restoredHelp = window.TaskSupport?.restoreQuizReturn(context.quizUnit.id, questionId);
  saveState();
  window.setTimeout(() => {
    if (!questionId || restoredHelp && window.KnowledgeAssistant?.designSpaceSnapshot().view.placement === 'sidebar') return;
    const safeQuestionId = typeof CSS !== "undefined" && CSS.escape
      ? CSS.escape(questionId)
      : String(questionId).replace(/"/g, '\\"');
    const card = document.querySelector(`[data-question="${safeQuestionId}"]`);
    if (card) card.scrollIntoView({ behavior: "instant", block: "center" });
  }, 80);
  return true;
}

function retireQuizReturnContext(nextUnitId = "") {
  const context = state.returnToQuiz;
  if (!context?.targetUnitId || !nextUnitId || nextUnitId === context.targetUnitId) return false;
  state.returnToQuiz = null;
  if (typeof saveState === "function") saveState();
  if (typeof trackLearningEvent === "function") {
    trackLearningEvent("quiz_resource_review_abandoned", {
      fromQuizUnitId: context.unitId || "",
      reviewedUnitId: context.targetUnitId,
      nextUnitId,
      questionId: context.questionId || ""
    }, false);
  }
  if (typeof analyticsTrack === "function") {
    analyticsTrack("quiz_resource_review_abandoned", {
      source: "quiz",
      data: {
        fromQuizUnitId: context.unitId || "",
        reviewedUnitId: context.targetUnitId,
        nextUnitId,
        questionId: context.questionId || ""
      }
    });
  }
  return true;
}

async function selectChapter(chapterId) {
  const targetChapter = getChapter(chapterId);
  if (!targetChapter) return false;
  if(chapterId===currentChapterId&&currentUnitId&&targetChapter.loaded)return true;
  if(!window.LOCAL_REVIEW&&window.TaskSupport&&!window.TaskSupport.canLeaveUnit(`chapter:${chapterId}`))return false;
  if (
    !window.LOCAL_REVIEW
    && chapterId !== currentChapterId
    && typeof agenticPendingKnowledgeTransitionFor === "function"
    && agenticPendingKnowledgeTransitionFor(currentUnitId)
  ) {
    addLog("请先在顶部学习建议中选择下一步，再切换章节。");
    if (typeof focusKnowledgeTransitionChoice === "function") focusKnowledgeTransitionChoice();
    else if (typeof focusAgenticCoachPanel === "function") focusAgenticCoachPanel();
    return false;
  }
  const previousChapterId = currentChapterId;
  const requestRevision = ++navigationRevision;
  const requestToken = state.authToken;
  const previousUnitId = currentUnitId;
  const previousReturnToQuiz = state.returnToQuiz;
  analyticsTrack("chapter_select", {
    data: {
      fromChapterId: previousChapterId,
      toChapterId: chapterId
    }
  });
  currentChapterId = chapterId;
  const chapter = getChapter(chapterId);
  const chapterPathUnits = typeof agenticDisplayUnitsForChapter === "function"
    ? agenticDisplayUnitsForChapter(chapter)
    : chapter.units;
  const firstVisible = chapterPathUnits[0] || chapter.units?.[0] || null;
  retireQuizReturnContext(firstVisible?.id || "");
  currentUnitId = firstVisible?.id || "";
  trackLearningEvent("select_chapter", { chapterId, chapterLabel: chapter.label });
  if (!chapter.loaded) {
    renderAll();
    try {
      const loaded = await ensureChapterLoaded(chapterId);
      if (requestRevision !== navigationRevision || requestToken !== state.authToken || currentChapterId !== chapterId) return false;
      if (loaded === false) throw new Error("chapter_load_rejected");
      const loadedChapter = getChapter(chapterId);
      const loadedPathUnits = typeof agenticDisplayUnitsForChapter === "function"
        ? agenticDisplayUnitsForChapter(loadedChapter)
        : loadedChapter.units;
      const loadedFirst = loadedPathUnits[0] || loadedChapter.units?.[0] || null;
      retireQuizReturnContext(loadedFirst?.id || "");
      currentUnitId = loadedFirst?.id || "";
      preloadChapterResources(chapterId);
    } catch {
      if (requestRevision !== navigationRevision || requestToken !== state.authToken || currentChapterId !== chapterId) return false;
      // Chapter load failed; stay on current chapter view
      currentChapterId = previousChapterId;
      currentUnitId = previousUnitId;
      state.returnToQuiz = previousReturnToQuiz;
      renderAll();
      return false;
    }
  }
  if (typeof agenticConsumeCompletedExtensionResume === "function") {
    agenticConsumeCompletedExtensionResume(currentUnitId);
  }
  renderAll();
  const playerTop = document.querySelector(".player-top");
  if (playerTop) {
      scrollLearningStart();
  }
  return true;
}

function selectUnit(unitId) {
  const player=document.querySelector('#lesson-player');
  if(unitId===currentUnitId&&currentView==='learn'&&player?.childElementCount&&
      !player.querySelector('.loading-state,.course-load-error'))return true;
  if(!window.LOCAL_REVIEW&&window.TaskSupport&&!window.TaskSupport.canLeaveUnit(unitId))return false;
  const unit = getUnit(unitId);
  if (!unit) return false;
  const guard = () => typeof agenticGuardNavigation !== "function" || agenticGuardNavigation(unitId, { allowPrevious: true });
  if (window.StudyEntry && !guard()) return false;
  if (window.LearnerSetup && !window.LearnerSetup.allowsUnit(unit)) { window.LearnerSetup.renderGuide(); return false; }
  if (!window.StudyEntry && !guard()) return false;
  if (unit.id !== currentUnitId && typeof clearLearningNavigationNotice === "function") clearLearningNavigationNotice();
  const previousUnit = getUnit(currentUnitId);
  navigationRevision++;
  retireQuizReturnContext(unit.id);
  currentChapterId = unit.chapterId;
  currentUnitId = unit.id;
  if (typeof agenticConsumeCompletedExtensionResume === "function") {
    agenticConsumeCompletedExtensionResume(unit.id);
  }
  if (previousUnit?.id !== unit.id) analyticsEnterUnit(unit, "select_unit");
  trackLearningEvent("open_unit", {
    unitId: unit.id,
    chapterId: unit.chapterId,
    kind: unit.kind,
    type: unit.type,
    label: unit.label
  });
  renderAll();
  const playerTop = document.querySelector(".player-top");
  if (playerTop) {
    scrollLearningStart();
  }
  return true;
}

function completeCurrentUnit({ render = true } = {}) {
  const unit = getUnit();
  if (!unit) return false;
  if(typeof coreLearningTaskEnabled==='function'&&coreLearningTaskEnabled(unit)
    &&!(state.completed||[]).includes(unit.id)&&!window.CoreLearningActivity?.isComplete(unit)) {
    window.LearningWorkspace?.openCore?.();
    addLog('完成本节互动任务后，再进入检测。');
    return false;
  }
  if(typeof coreLearningTaskEnabled==='function'&&coreLearningTaskEnabled(unit)&&window.CoreLearningActivity?.canContinue(unit)===false)return false;
  if (typeof quizResourceReviewContext === "function" && quizResourceReviewContext(unit.id)) {
    return false;
  }
  if (
    typeof agenticUnitCompletionAllowed === "function"
    && !agenticUnitCompletionAllowed(unit.id)
  ) {
    addLog(`「${unit.label}」当前仅供预览；接受学习建议后才能完成本节。`);
    return false;
  }
  if (typeof agenticGuardNavigation === "function" && !agenticGuardNavigation(unit.id, { allowPrevious: true, silent: true })) return false;
  if (!state.completed.includes(unit.id)) {
    state.completed.push(unit.id);
    addLog(`完成「${getChapter(unit.chapterId).label}」中的「${unit.label}」。`);
    trackLearningEvent("complete_unit", {
      unitId: unit.id,
      chapterId: unit.chapterId,
      kind: unit.kind,
      type: unit.type,
      label: unit.label
    });
    analyticsTrack("unit_complete", {
      data: {
        unitId: unit.id,
        chapterId: unit.chapterId,
        kind: unit.kind,
        type: unit.type,
        moduleRole: moduleRoleForUnit(unit),
        label: unit.label
      }
    });
  } else {
    addLog(`复习「${unit.label}」。`);
    trackLearningEvent("review_unit", {
      unitId: unit.id,
      chapterId: unit.chapterId,
      kind: unit.kind,
      type: unit.type,
      label: unit.label
    });
    analyticsTrack("unit_review_complete", {
      data: {
        unitId: unit.id,
        chapterId: unit.chapterId,
        kind: unit.kind,
        type: unit.type,
        moduleRole: moduleRoleForUnit(unit),
        label: unit.label
      }
    });
  }
  saveState();
  if (render) renderAll();
  return true;
}

function focusQuizSubmitPanel(unit) {
  const submitButton = document.querySelector(`[data-submit-quiz="${unit?.id || ""}"]`);
  const target = submitButton?.closest(".quiz-submit-panel") || submitButton;
  if (!target) return false;
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  window.setTimeout(() => submitButton?.focus({ preventScroll: true }), 320);
  return true;
}

async function completeAndAdvanceCurrentUnit(event) {
  event?.preventDefault?.();
  const unit = getUnit();
  if (!unit) return false;
  if (window.LearningWorkspace?.regulationCourseProtected?.()) {
    await window.LearningWorkspace.resumeRegulationTask?.();
    return false;
  }
  if (window.KnowledgeAssistant?.pendingIndependentCheck?.()) {
    await window.KnowledgeAssistant.resumeIndependentCheck?.();
    return false;
  }
  if(unit.type==='quiz'&&window.TaskSupport?.canLeaveUnit('next-learning-unit')===false)return false;
  if (unit.id === window.StudyStages?.firstLessonCheck && firstLessonCalibrationRequired()) {
    focusFirstLessonCalibration();
    return false;
  }
  if (window.ThreeArmStudyUI?.pendingStageLabel?.(unit)) {
    const stage=window.StudyStages.stages.find(s=>s.points.at(-1)+'-formative'===unit.id);
    window.ThreeArmStudyUI.allowsUnit(getUnit(stage.next),{stage:stage.id});
    return false;
  }
  if((globalThis.StudyEntry&&(unit.type==='knowledge'||unit.assessmentPhase==='formative'))||typeof requiredFormativeAfter==='function'&&requiredFormativeAfter(unit.id)){
    const path=ensureAgenticPath();path.pendingPlan=null;path.pendingAt='';state.pendingKnowledgeTransition=null;
  }

  if (
    unit.type === "knowledge"
    && typeof agenticPendingKnowledgeTransitionFor === "function"
    && agenticPendingKnowledgeTransitionFor(unit.id)
  ) {
    addLog("请先在顶部学习建议中选择下一步，再离开当前知识点。");
    if (typeof focusKnowledgeTransitionChoice === "function") focusKnowledgeTransitionChoice();
    else if (typeof focusAgenticCoachPanel === "function") focusAgenticCoachPanel();
    return false;
  }

  if (
    typeof quizResourceReviewContext === "function"
    && quizResourceReviewContext(unit.id)
    && typeof returnToQuizFromCourseware === "function"
  ) {
    return returnToQuizFromCourseware(unit.id);
  }

  if (unit.type === 'knowledge' && window.LearningWorkspace?.advanceKnowledge?.(unit)) return true;

  // A blocked transition must not first mark the task complete or unlock the
  // next assessment. Let the help surface display the exact available choice.
  if(unit.type!=='quiz'&&window.TaskSupport?.canLeaveUnit('next-learning-unit')===false)return false;

  if (unit.type === "knowledge" && !selectedKnowledgeSceneType(unit)) {
    addLog("请先选择一个互动场景，再完成本节。");
    if (typeof focusKnowledgeSceneChoicePanel === "function") focusKnowledgeSceneChoicePanel();
    return false;
  }

  if (unit.type === "quiz" && !unit.placeholderQuiz && !(state.submittedQuizzes || []).includes(unit.id)) {
    addLog("请先提交测验，再继续学习。");
    focusQuizSubmitPanel(unit);
    return false;
  }

  if (typeof agenticIsCurrentPending === "function" && agenticIsCurrentPending(unit.id)) {
    addLog("学习建议已给出下一步，请先确认路径。");
    if (typeof focusAgenticCoachPanel === "function") focusAgenticCoachPanel();
    else if (typeof renderAgenticCoachPanel === "function") renderAgenticCoachPanel();
    return false;
  }

  if (
    unit.type === "quiz"
    && typeof agenticQuizPathReady === "function"
    && !agenticQuizPathReady(unit)
  ) {
    addLog("学习建议正在生成，请稍候片刻。");
    if (typeof focusAgenticCoachPanel === "function") focusAgenticCoachPanel();
    return false;
  }

  if (completionNavigationInFlight) {
    if (typeof analyticsTrack === "function") {
      analyticsTrack("navigation_duplicate_blocked", {
        source: "completion",
        data: { unitId: unit.id, inFlightUnitId: completionNavigationInFlight }
      });
    }
    return false;
  }

  completionNavigationInFlight = unit.id;
  try {
    const completionCta = typeof agenticCompletionCta === "function"
      ? agenticCompletionCta(unit)
      : null;
    if (completionCta?.disabled) return false;

    const formative = typeof requiredFormativeAfter === 'function' ? requiredFormativeAfter(unit.id) : null;
    if (formative) {
      if(window.CoreLearningActivity?.requiresPracticeReview(unit)){
        if(!await window.CoreLearningActivity.confirmPracticeReview(unit) || getUnit()?.id!==unit.id)return false;
      }
      const selection=await window.CoreLearningActivity?.chooseNext(unit);
      if(getUnit()?.id!==unit.id)return false;
      if(selection?.choice==='cancel')return true;
      if(selection?.choice==='challenge')return window.CoreLearningActivity.openExtension(unit);
      if ((!window.StudyEntry || !state.completed.includes(unit.id)) && completeCurrentUnit() === false) return false;
      if(selection?.choice==='continue'){
        const target=agenticNextMainUnitAfter(formative.id);
        const path=ensureAgenticPath();
        state.knowledgeTransitionChoices[unit.id]={choice:'continue',knowledgeUnitId:unit.id,formativeUnitId:formative.id,
          targetUnitId:target?.id||'',chosenAt:selection.receipt.at,source:'verified_core_mastery',receipt:selection.receipt};
        path.skipped[formative.id]=true;
        if(target)agenticUnlockUnit(target.id,'verified_core_mastery');
        saveState();
        const opened=target?await agenticOpenUnit(target.id,{source:'verified_core_mastery'}):false;
        await syncLearningSnapshot('verified_core_mastery');
        return opened;
      }
      agenticUnlockUnit(formative.id, 'study_linear_progress');
      return await agenticOpenUnit(formative.id, {source:'completion'}) === true;
    }

    const wasCompleted = state.completed.includes(unit.id);
    let nextFromCompletion = null;
    if (unit.type === "knowledge" && !wasCompleted) {
      // Record completion before creating the explicit next-step prompt so a
      // refresh cannot lose either side of the transition.
      knowledgeCompletionInFlight = unit.id;
      try {
        if (completeCurrentUnit() === false) return false;
        nextFromCompletion = typeof agenticOnUnitCompleted === "function"
          ? agenticOnUnitCompleted(unit)
          : null;
        if (
          typeof agenticPendingKnowledgeTransitionFor === "function"
          && agenticPendingKnowledgeTransitionFor(unit.id)
        ) {
          renderAll();
          if (typeof focusKnowledgeTransitionChoice === "function") focusKnowledgeTransitionChoice();
          if (typeof syncLearningSnapshot === "function") {
            await syncLearningSnapshot("knowledge_transition_prompt");
          }
          return true;
        }
      } finally {
        knowledgeCompletionInFlight = "";
      }
    } else {
      nextFromCompletion = typeof agenticOnUnitCompleted === "function"
        ? agenticOnUnitCompleted(unit)
        : null;
      if (completeCurrentUnit() === false) return false;
    }

    if (typeof agenticIsCurrentPending === "function" && agenticIsCurrentPending(unit.id)) {
      if (typeof focusAgenticCoachPanel === "function") focusAgenticCoachPanel();
      else if (typeof renderAgenticCoachPanel === "function") renderAgenticCoachPanel();
      return true;
    }

    const next = nextFromCompletion?.id
      ? nextFromCompletion
      : typeof agenticNextUnlockedUnitAfter === "function"
        ? agenticNextUnlockedUnitAfter(unit.id)
        : null;
    if (next?.id && typeof agenticOpenUnit === "function") {
      const opened = await agenticOpenUnit(next.id, { source: "completion" });
      return opened === true;
    }

    const chapter = getChapter(unit.chapterId);
    const isExtension = typeof agenticIsExtensionChapter === "function" && agenticIsExtensionChapter(chapter);
    addLog(isExtension
      ? "当前扩展学习已完成，可从章节栏返回主线。"
      : "你已到达当前课程路线的最后一步。");
    renderAll();
    return true;
  } finally {
    completionNavigationInFlight = "";
  }
}

function addLog(text) {
  const time = new Date().toLocaleString("zh-CN", { hour12: false });
  state.logs.unshift(`${time} · ${text}`);
  state.logs = state.logs.slice(0, 18);
  saveState();
}
