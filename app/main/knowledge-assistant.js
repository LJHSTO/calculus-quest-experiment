(function initKnowledgeAssistant(global) {
  const Core = global.CoursewareContextCore;
  const Notes = global.LearningNotesCore;
  const Proactive = global.ProactiveLearningCore;
  const root = document.querySelector("#knowledge-assistant-root");
  if (!Core || !Notes || !root) return;
  const fullscreenHomeParent = root.parentNode;
  const fullscreenHomeNextSibling = root.nextSibling;

  const OPEN_STORAGE_KEY = "calculus-quest-knowledge-assistant-open-v1";
  const LAUNCHER_STORAGE_KEY = "calculus-quest-knowledge-launcher-v1";
  const PANEL_STORAGE_KEY = "calculus-quest-knowledge-panel-position-v1";
  const NOTE_MIGRATION_STORAGE_PREFIX = "calculus-quest-learning-notes-synced-v2:";
  const NOTE_PENDING_STORAGE_PREFIX = "calculus-quest-learning-notes-pending-v2:";
  const QUIZ_LOCKED_MESSAGE = "提交本次测验后即可使用知点复盘。";
  const CONVERSATION_TURN_LIMIT = 30;
  const PROACTIVE_STUDY_CHAPTER_ID = "V14-C1";
  const PROACTIVE_NATURAL_BOUNDARY_EVENTS = new Set([
    "parameter_commit",
    "interactive_submit",
    "courseware_attempt_submitted",
    "courseware_interaction_complete",
    "courseware_formative_check_submitted",
    "courseware_challenge_result",
    "courseware_independent_check_completed",
    "courseware_exploration_observed",
    "courseware_observable_evidence_captured",
    "slide_page_view"
  ]);
  let isOpen = false;
  let isAsking = false;
  let preparingTaskQuestion = null;
  let taskRequestError = null;
  let loadingHistory = false;
  let activeContext = null;
  let recentInteraction = null;
  let pendingSelection = null;
  let noteEditorSelection = null;
  let noteEditorOwner = '';
  let noteTextDrag = null;
  let currentUnitKey = "";
  let currentSceneType = "";
  let currentQuizSubmitted = false;
  let proactiveOutcomesRefreshOwner = "";
  let currentParticipantId = "";
  let currentSupported = false;
  let historyRequestId = 0;
  let activeRequest = null;
  let syncTimer = null;
  let messages = [];
  let conversations = [];
  let activeConversationId = "";
  let activeWorkspace = "chat";
  let loadingConversations = false;
  let historySearch = "";
  let historyFilter = "current";
  let historySearchTimer = null;
  let openConversationMenuId = "";
  let renamingConversationId = "";
  let deletingConversationId = "";
  let pendingAssistantIntent = "";
  let pendingProactivePrompt = null;
  let pendingGeneratedDraft = "";
  let openMessageSourceId = "";
  let editingNoteId = "";
  let selectedNoteColor = "amber";
  let noteSyncState = "local";
  let noteSyncRequestId = 0;
  let provider = {
    id: "mock",
    live: false,
    verification: "local",
    label: "本地引导"
  };
  let quota = { limit: 30, used: 0, remaining: 30, usageDate: "" };
  let launcherPlacement = Core.normalizeLauncherPlacement();
  let panelPosition = null;
  let suppressLauncherClickUntil = 0;
  // The coach decides when to offer a different activity type, but only the route
  // knows which types a knowledge point offers, so it is handed a resolver. Which
  // types the learner has already opened is tracked inside the coach.
  const proactiveCoach = Proactive?.createProactiveCoach?.({
    onSuppressed(data){if(typeof trackLearningEvent==='function')trackLearningEvent('proactive_candidate_suppressed',data,false).catch(()=>{});},
    sceneTypesFor: (unitId) => {
      const unit = typeof getUnit === "function" ? getUnit() : null;
      if (!unit || unit.id !== unitId) return [];
      const types = typeof knowledgeInteractionTypes === "function"
        ? knowledgeInteractionTypes(unit)
        : [];
      return (Array.isArray(types) ? types : [])
        .map((type) => ({ typeId: type?.id || type?.widgetType, title: type?.label || type?.id }))
        .filter((type) => type.typeId);
    }
  }) || null;
  const presentedSuggestionIds = new Set();
  const recordedPromptExposures = new Set();
  let exposureOwnerKey = "";
  let exposureGeneration = 0;
  const proactiveExposureMonitor = global.ProactiveExposure?.createMonitor({
    onQualified(receipt) {
      markProactiveSuggestionShown(receipt.suggestion, receipt);
    }
  });
  const answerExposureMonitor = global.ProactiveExposure?.createMonitor({
    onQualified(receipt) {
      track('knowledge_answer_visible', {messageId:receipt.messageId,questionId:receipt.questionId,
        requestId:receipt.requestId,proactiveInterventionId:receipt.proactiveInterventionId,
        qualifiedVisible:true,exposureKind:'answer_beginning',fraction:receipt.fraction,
        visibleDurationMs:receipt.visibleDurationMs,minimumFraction:receipt.minimumFraction,
        minimumDurationMs:receipt.minimumDurationMs});
    }
  });
  const promptExposureMonitor = global.ProactiveExposure?.createMonitor({
    onQualified(receipt){recordPromptExposure(receipt.prompt,receipt);}
  });
  let proactiveTickTimer = null;
  let proactiveDecision = null;
  let proactiveReading = { key:"", shown:1, expanded:null };
  let proactiveDecisionRequest = null;
  let proactiveCandidateId = "";
  let proactiveStudyRequestId = 0;
  let proactiveStudyKey = "";
  let deferredReviewRevision = 0;
  let proactiveStudyInFlight = null;
  let proactiveStudyRetry = null;
  let proactiveStudyRetryTimer = null;
  let proactiveResolutionChain = Promise.resolve();
  let proactiveCheckKey = "";
  let proactiveCheckSelection = "";
  let proactiveCheckStartedAt = 0;
  let proactiveCheckSubmitting = false;
  let proactiveCheckFeedback = null;
  let proactiveChoiceSaving = false;
  let composerDraftKey = "";
  let supportView = { placement: "inline", modality: "tip", format:"plain" };
  let agentRefreshAt=0, agentRefreshBusy=false;
  let designSpaceSyncPending = false;

  function learnerDraftKey(kind, id, meta=courseMeta()) {
    if(!isSignedInNow()||!meta.unitId)return '';
    const generation=typeof learningSnapshotGeneration==='number'?learningSnapshotGeneration:exposureGeneration;
    const participantId=state.participant.participantId,runKey=`calculus-assistant-run-r12:${JSON.stringify([participantId,generation])}`;
    let runId=global.ThreeArmStudyUI?.run?.id||'';
    try{if(runId)localStorage.setItem(runKey,runId);else runId=localStorage.getItem(runKey)||'';}catch{}
    return 'calculus-assistant-draft-r12:'+JSON.stringify([participantId,generation,runId,meta.chapterId,meta.unitId,kind==='composer'?'unit':meta.sceneType||'slide',kind,id||'']);
  }
  function saveComposerDraft() {
    if(!composerDraftKey)return;
    try{if(els.input.value)localStorage.setItem(composerDraftKey,JSON.stringify({text:els.input.value.slice(0,2000),context:activeContext}));else localStorage.removeItem(composerDraftKey);}catch{}
  }
  function restoreComposerDraft(meta=courseMeta()) {
    const key=learnerDraftKey('composer','',meta);if(key===composerDraftKey)return;
    saveComposerDraft();composerDraftKey=key;els.input.value='';
    try{const saved=JSON.parse(localStorage.getItem(key)||'null');if(saved&&typeof saved.text==='string'){
      els.input.value=saved.text.slice(0,2000);
      if(saved.context?.unitId===meta.unitId&&(saved.context.scope!=='interactive'||saved.context.sceneType===meta.sceneType))activeContext=Core.normalizeContextRef(saved.context,meta);
    }}catch{}
    resizeComposer();
  }

  function supportSurfaceOwnsContent() {
    return Boolean(global.ProactiveSurface && (courseMeta().unitType === "knowledge"||courseMeta().isQuiz&&courseMeta().quizSubmitted));
  }

  function feedbackStorageKey(id) {
    return `calculus-check-read:${state?.participant?.participantId||''}:${id}`;
  }
  function feedbackAcknowledged(id) {
    try{return Boolean(id && localStorage.getItem(feedbackStorageKey(id)));}catch{return false;}
  }
  function feedbackFromResult(result,scopeKey) {
    const quizReview=Boolean(result.unitId?.endsWith('-formative'));
    return {...result,id:`${result.checkId}:${result.at||''}`,scopeKey,unitId:result.unitId||scopeKey,
      tone:result.status==='correct'?'success':result.status==='incorrect'?'warning':'neutral',
      title:result.status==='correct'?'本轮检查通过':result.status==='incorrect'?'这道题还需要巩固':'已结束本轮检查',
      text:result.status==='correct'?quizReview?'核对答对的理由，再继续学习。':'回到课件，用同样的思路核对当前关卡。'
        :result.status==='incorrect'?quizReview?'对照理由，点「回课件练习」重试相关操作。':'对照理由，点「回当前关卡再试」练一次。'
        :'本轮检查已跳过。可以回到原题或继续学习。'};
  }
  function checkFeedbackHistory(meta=courseMeta()) {
    const records=(proactiveStudy.agentRuntime?.memory||[]).map(row=>({...row.payload?.outcome,scopeKey:row.scope,at:row.payload?.outcome?.at||row.created_at}));
    for(const c of proactiveStudy.supportCycles||[])if(c.checkResult)records.push({...c.checkResult,scopeKey:c.scope});
    if(proactiveCheckFeedback)records.push(proactiveCheckFeedback);
    const unique=new Map();
    for(const r of records){
      if(r.scopeKey!==proactiveScopeKey(meta)||(r.unitId&&r.unitId!==meta.unitId)||!r.checkId)continue;
      unique.set(r.checkId,{...feedbackFromResult(r,r.scopeKey),...(r.text?{text:r.text,title:r.title,tone:r.tone}:{})});
    }
    return [...unique.values()].sort((a,b)=>String(b.at||'').localeCompare(String(a.at||'')));
  }
  function currentCheckFeedback(meta = courseMeta()) {
    if(proactiveCheckFeedback?.tone==='error' && proactiveCheckFeedback.unitId===meta.unitId)return proactiveCheckFeedback;
    return checkFeedbackHistory(meta).find(f=>!feedbackAcknowledged(f.id)) || null;
  }
  function acknowledgeCheckFeedback(id) {
    try{localStorage.setItem(feedbackStorageKey(id),'1');}catch{}
    if(proactiveCheckFeedback && `${proactiveCheckFeedback.checkId}:${proactiveCheckFeedback.at||''}`===id)proactiveCheckFeedback=null;
    global.TaskSupport?.leaveConversation();pendingProactivePrompt=null;setOpen(false,{focus:false});render();
  }
  function pendingIndependentCheck() {
    if(!isSignedInNow()||global.FirstSessionBudget?.closed)return null;
    const c=(proactiveStudy.supportCycles||[]).find(c=>c.status==='awaiting_check');
    if(c)return {source:'cycle',scopeKey:c.scope,unitId:c.scope,sceneType:c.sceneType||'slide',checkId:c.check.id,id:c.id};
    const row=proactiveStudy.policyStates.find(r=>r.lifecycle?.phase==='awaiting_independent_attempt'
      && r.verificationCheck?.id && r.lifecycle.activeVerificationCheckId===r.verificationCheck.id
      && r.lifecycle.lastVerificationCheckId!==r.verificationCheck.id);
    return row?{source:'policy',scopeKey:row.scopeKey,checkId:row.verificationCheck.id,...row.checkContext,unitId:row.checkContext?.unitId||row.scopeKey}:null;
  }

  function activeTaskHelp(snapshot) {
    return Boolean(snapshot.signedIn&&snapshot.active&&!snapshot.locked&&
      (snapshot.offer || snapshot.prompt || snapshot.returnScene || snapshot.check ||
       global.SupportCycleUI?.active(snapshot.supportCycle) || global.SupportCycleUI?.manualOpen?.(snapshot) || global.TaskSupport?.hasConversation(snapshot)));
  }

  function embeddedHelpActive(snapshot=designSpaceSnapshot()) {
    return snapshot.view.placement==='inline'&&activeTaskHelp(snapshot);
  }

  function locateCurrentHelp() {
    if(global.TaskSupport?.locate?.())return true;
    const notice=document.querySelector('#workspace-support-notice');
    if(notice?.textContent&&!notice.hidden&&notice.getClientRects().length){notice.click();return true;}
    const surface=[...document.querySelectorAll('.learning-support-surface')].find(n=>n.getClientRects().length);
    if(surface){surface.tabIndex=-1;surface.scrollIntoView({block:'nearest',behavior:'instant'});surface.focus({preventScroll:true});return true;}
    return false;
  }

  function designSpaceSnapshot() {
    const meta = courseMeta();
    syncProactiveCheckState(meta);
    const locked = quizAssistantLocked(meta, false)
      || Boolean(proactiveStudy.agentAssistanceBlocked || activeProactiveOutcomeSession() || global.ThreeArmStudyUI?.judgmentActive);
    const quizParticipationOnly = Boolean(meta.isQuiz && !meta.quizSubmitted && quizParticipationAccessAllowed(meta)
      && !proactiveStudy.agentAssistanceBlocked && !activeProactiveOutcomeSession() && !global.ThreeArmStudyUI?.judgmentActive);
    const scope=proactiveScopeKey(meta);
    const cycleMatchesPage = cycle => {
      if(!matchesActiveTask(cycle,meta))return false;
      const page = cycle.lecturePage ?? cycle.content?.lecturePage ?? cycle.inquiry?.observed?.slidePage;
      if (cycle.status === 'awaiting_check' || meta.chapterId !== 'V14-C1' || cycle.sceneType !== 'slide') return true;
      return page ? page === meta.lecturePage : !meta.lecturePage || cycle.status === 'queued';
    };
    const savedCycle=meta.unitType==='knowledge'?(proactiveStudy.supportCycles||[]).find(c=>c.scope===scope&&cycleMatchesPage(c)):null;
    // A scene can be momentarily unready when a slide/interactive surface
    // remounts. A saved help round still belongs to the same knowledge point.
    const boundHelp=Boolean(global.SupportCycleUI?.active(savedCycle) ||
      proactiveDecision?.unitId===meta.unitId || pendingProactivePrompt?.unitId===meta.unitId ||
      proactiveVerificationCheck(meta));
    const surfaceReady=meta.taskReady!==false||boundHelp;
    const eligible = isSignedInNow() && meta.supported && surfaceReady && !locked && learningViewActive();
    const check = eligible && !global.FirstSessionBudget?.closed ? proactiveVerificationCheck(meta) : null;
    const offer = eligible && !global.FirstSessionBudget?.closed && proactiveDecision?.unitId === meta.unitId
      && (meta.unitType==='knowledge' || !proactiveDecision.sceneType || proactiveDecision.sceneType === (meta.sceneType||'slide'))
      && offerMatchesLecturePage(proactiveDecision,meta)
      && !global.SupportCycleUI?.deferCue?.(proactiveDecision)
      && (!proactiveStudyManaged(meta) || proactiveDecision.serverIssued === true)
      ? proactiveDecision : null;
    const observation = proactiveStudy.observation?.scopeKey === proactiveScopeKey(meta)
      ? proactiveStudy.observation : null;
    const sceneBound=proactiveDecision?.serverIssued?proactiveDecision:pendingProactivePrompt;
    const returnScene=eligible&&meta.unitType==='knowledge'&&!global.FirstSessionBudget?.closed
      &&sceneBound?.unitId===meta.unitId&&sceneBound.sceneType&&sceneBound.sceneType!==(meta.sceneType||'slide')
      ?sceneBound.sceneType:'';
    return {
      scopeKey: proactiveScopeKey(meta), unitId: meta.unitId, unitLabel: meta.unitLabel,
      unitType: meta.unitType, chapterId: meta.chapterId, sceneType: meta.sceneType, learningSurface: meta.learningSurface, lecturePage:meta.lecturePage,stageId:meta.stageId,
      taskReady: meta.taskReady, surfaceReady,
      quizSubmitted: meta.quizSubmitted,
      quizResourceUnitId: meta.quizResourceUnitId,
      generation: exposureGeneration,
      learningGeneration: typeof learningSnapshotGeneration==='number'?learningSnapshotGeneration:exposureGeneration,
      runId: global.ThreeArmStudyUI?.run?.id || "",
      taskMessages: messages.map(({id,role,content,error,streaming,streamingStatus,contextRef,guidance,quizReviewFollowUp,assistantIntent,createdAt,provider,fallback})=>({id,role,content,createdAt,provider,fallback:Boolean(fallback),streamingStatus,error:Boolean(error),streaming:Boolean(streaming),contextRef,guidance,quizReviewFollowUp,assistantIntent})),
      checkHistory: eligible ? checkFeedbackHistory(meta) : [],
      taskError: taskRequestError?.unitId===meta.unitId&&taskRequestError.sceneType===(meta.sceneType||'slide')?taskRequestError.message:'',
      reply: messages.filter(message=>message.role==="assistant"&&!message.error&&(!meta.stageId||message.contextRef?.stageId===meta.stageId)).slice(-1).map(message=>({id:message.id,text:message.content||"",streaming:message.streaming===true}))[0]||null,
      replyQuestionId: messages.filter(message=>message.role==="assistant"&&!message.error).at(-1)?.contextRef?.questionId || activeContext?.questionId || "",
      signedIn: isSignedInNow(), active: learningViewActive(), locked, quizParticipationOnly,
      ownerKey: isSignedInNow() ? String(state?.participant?.participantId || "") : "",
      managed: proactiveStudyManaged(meta), loaded: proactiveStudy.loaded,
      collectionEnabled: proactiveCollectionEnabled(meta),
      muted: proactiveScopeMuted(meta), preference: proactiveStudy.studentPreference,
      mode: proactiveStudy.mode, view: check&&meta.unitType==='quiz' ? { ...supportView, placement:'inline' } : { ...supportView },
      assignment: proactiveStudy.assignment || null,
      researchControls: proactiveStudy.researchControls || null,
      agentRuntime: eligible ? proactiveStudy.agentRuntime || null : null,
      supportCycle: eligible && !global.FirstSessionBudget?.closed ? savedCycle : null,
      supportBusy: Boolean(global.SupportCycleUI?.busy),
      pilotRevision: global.PilotStudyUI?.revision || 0,
      policyState: proactiveScopeState(meta), observation,
      offer: offer ? { ...offer } : null,
      returnScene:offer?'':returnScene,
      conversationId:activeConversationId, loadingTaskHistory:loadingConversations||loadingHistory,
      prediction:eligible?learnerQuestionPrediction(meta,savedCycle,offer):null,
      check,
      checkSelection: eligible ? proactiveCheckSelection : "",
      prompt: eligible && usableProactivePrompt(pendingProactivePrompt, meta)
        ? { ...pendingProactivePrompt } : null,
      feedback: eligible ? currentCheckFeedback(meta) : null,
      deferredReviews: isSignedInNow() && meta.supported && !locked && learningViewActive()
        && (meta.unitType==='knowledge'||meta.quizResourceUnitId) && !proactiveVerificationCheck(meta)
        && savedCycle?.status!=='awaiting_check' && !global.FirstSessionBudget?.closed
        && proactiveStudyKey===`${state?.participant?.participantId||''}|${meta.chapterId}`
        ? proactiveStudy.deferredReviews || [] : [],
      preparingQuestion: preparingTaskQuestion?.unitId===meta.unitId && preparingTaskQuestion?.sceneType===meta.sceneType ? preparingTaskQuestion.question : '',
      busy: Boolean(global.FirstSessionBudget?.closed) || proactiveChoiceSaving || proactiveCheckSubmitting || isAsking || Boolean(preparingTaskQuestion),
      responsePending: Boolean(activeRequest),
      responseStatus: activeRequest ? messages.filter(message=>message.role==='assistant'&&message.streaming).at(-1)?.streamingStatus || '' : '',
      providerLabel: provider.live ? "知点" : "课程提示",
      assistantOpen: isOpen
    };
  }

  function scheduleDesignSpaceSync() {
    if (designSpaceSyncPending) return;
    designSpaceSyncPending = true;
    queueMicrotask(() => {
      designSpaceSyncPending = false;
      const snapshot = designSpaceSnapshot();
      if(embeddedHelpActive(snapshot)&&isOpen)setOpen(false,{focus:false,preserveSupport:true});
      global.ProactiveSurface?.sync(snapshot);
      global.dispatchEvent(new CustomEvent("cq:proactive-state", { detail: snapshot }));
      syncLearningCompanion(snapshot);
    });
  }
// Hint Justification：需要理由的提示在真正执行前先展开「先说你的理由」输入。
// 学生可以一键跳过——跳过也是数据（it counts in the denominator），
// 所以绝不把它做成必填，否则 providedRate 会因为"不想写字的人干脆不接受"而虚高。
let proactiveJustificationOpen = false;
let proactiveJustifyBuiltFor = "";
const proactiveJustificationDrafts = new Map();
  let proactiveParticipationSaving = false;
  let proactiveWithdrawalConfirming = false;
  let proactiveOutcomesOpen = false;
  let proactiveOutcomesLoading = false;
  let proactiveOutcomesSubmitting = false;
  let proactiveOutcomeDraftSaving = false;
  let proactiveOutcomeDraftPending = 0;
  let proactiveOutcomeDraftChain = Promise.resolve();
  let proactiveOutcomeDraftGeneration = 0;
  let proactiveOutcomeWithdrawing = false;
  let proactiveOutcomeSkipConfirming = false;
  let proactiveOutcomes = null;
  let proactiveOutcomeStageId = "";
  let proactiveOutcomeReviewStageId = "";
  let proactiveOutcomeResponses = {};
  let proactiveOutcomeStatus = "";
  let proactiveOutcomeOwnerKey = "";
  let proactiveStudy = {
    loaded: false,
    managed: false,
    mode: "off",
    chapterId: PROACTIVE_STUDY_CHAPTER_ID,
    candidateCollectionEnabled: false,
    assignment: null,
    participation: {
      mode: "implicit-pilot",
      status: "not_enrolled",
      enrolled: false,
      withdrawn: false
    },
    studentPreference: "standard",
    policyStates: []
  };

  try {
    isOpen = localStorage.getItem(OPEN_STORAGE_KEY) === "1";
    launcherPlacement = Core.normalizeLauncherPlacement(
      JSON.parse(localStorage.getItem(LAUNCHER_STORAGE_KEY) || "{}")
    );
    const storedPanelPosition = JSON.parse(localStorage.getItem(PANEL_STORAGE_KEY) || "null");
    panelPosition = storedPanelPosition && typeof storedPanelPosition === "object"
      ? storedPanelPosition
      : null;
  } catch {}

  root.innerHTML = `
    <div class="knowledge-launcher-shell" data-knowledge-launcher-shell>
      <aside class="knowledge-proactive-nudge" data-knowledge-proactive hidden role="status" aria-live="polite">
        <span class="knowledge-proactive-mark" aria-hidden="true"><i></i></span>
        <div class="knowledge-proactive-copy">
          <small data-knowledge-proactive-eyebrow>知点留意到</small>
          <strong data-knowledge-proactive-title></strong>
          <p data-knowledge-proactive-body></p>
          <div class="knowledge-proactive-actions" role="group" aria-label="回应知点邀请" data-knowledge-proactive-actions>
            <button type="button" data-knowledge-proactive-accept>带我看看</button>
            <button type="button" data-knowledge-proactive-snooze>加入待复盘</button>
            <button type="button" data-knowledge-proactive-decline hidden>我先自己试</button>
          </div>
          <div class="knowledge-proactive-justify-slot" data-knowledge-proactive-justify-slot hidden></div>
          <div class="knowledge-proactive-secondary-actions">
            <button type="button" data-knowledge-proactive-alternative>换一种帮助</button>
            <button type="button" data-knowledge-proactive-mute>本节免打扰</button>
          </div>
        </div>
      </aside>
      <button class="knowledge-assistant-launcher" type="button" data-knowledge-open aria-controls="knowledge-assistant-panel" aria-expanded="false" aria-label="打开知点" title="打开知点：围绕当前课件提问">
        <span class="knowledge-launcher-grip" aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="knowledge-pin" aria-hidden="true"><i></i></span>
        <span class="knowledge-launcher-copy"><strong>知点</strong><small data-knowledge-launcher-subtitle>陪你理清眼前这一处</small></span>
      </button>
    </div>

    <section class="knowledge-assistant-panel" id="knowledge-assistant-panel" aria-label="知点上下文学习侧栏" aria-hidden="true" tabindex="-1">
      <button class="knowledge-panel-dragbar" type="button" data-knowledge-panel-dragbar aria-label="拖动知点窗口" title="拖动调整窗口位置；双击恢复默认位置">
        <span aria-hidden="true"></span>
        <small>拖动窗口</small>
      </button>

      <header class="knowledge-assistant-header">
        <div class="knowledge-assistant-brand">
          <span class="knowledge-pin large" aria-hidden="true"><i></i></span>
          <div>
            <strong>知点</strong>
          </div>
        </div>
        <div class="knowledge-assistant-header-actions">
          <span class="knowledge-provider-badge review-only" data-knowledge-provider>课程提示</span>
          <button type="button" class="knowledge-icon-button knowledge-dock-toggle" data-knowledge-dock-toggle aria-label="将知点收起到最右边" title="将知点收起到最右边" aria-pressed="false">⇥</button>
          <button type="button" class="knowledge-icon-button knowledge-new-chat" data-knowledge-new-conversation aria-label="创建新对话" title="创建新对话">＋</button>
          <button type="button" class="knowledge-icon-button knowledge-history-toggle" data-knowledge-history-toggle aria-label="查看历史对话" title="查看历史对话" aria-pressed="false">↶</button>
          <button type="button" class="knowledge-panel-fold" data-knowledge-close aria-label="先收起 ▾">先收起 ▾</button>
        </div>
      </header>

      <div class="knowledge-assistant-workspace">
      <div class="knowledge-assistant-scroll" data-knowledge-scroll data-knowledge-chat-view>
        <div class="knowledge-assistant-unit">
          <span>本节</span>
          <strong data-knowledge-unit>等待课件加载</strong>
          <small data-knowledge-unit-detail></small>
        </div>

        <section class="knowledge-study-participation" data-knowledge-study-participation hidden>
          <div>
            <strong data-knowledge-study-participation-title>本章主动伴学研究</strong>
            <small data-knowledge-study-participation-status></small>
          </div>
          <a data-knowledge-study-consent-link hidden target="_blank" rel="noopener noreferrer">查看研究说明</a>
          <label data-knowledge-study-consent-confirm hidden>
            <input type="checkbox" data-knowledge-study-consent-checkbox>
            <span>我已阅读当前版本的研究说明，并自愿参加。</span>
          </label>
          <div class="knowledge-study-participation-actions">
            <button type="button" data-knowledge-study-enroll hidden>同意参加</button>
            <button type="button" data-knowledge-study-withdraw hidden>退出研究</button>
          </div>
          <div class="knowledge-study-withdraw-confirm" data-knowledge-study-withdraw-confirm hidden role="group" aria-label="确认退出研究">
            <p>退出后将停止新的实验性主动提示和研究测量；课程、普通知点提问和已有学习记录不受影响。本实验中的退出记录不可撤销。</p>
            <div>
              <button type="button" data-knowledge-study-withdraw-cancel>保留参加</button>
              <button type="button" data-knowledge-study-withdraw-submit>确认退出</button>
            </div>
          </div>
        </section>

        <section class="knowledge-proactive-preference" data-knowledge-proactive-preference hidden>
          <div>
            <strong data-knowledge-proactive-preference-title>主动提醒</strong>
            <small data-knowledge-proactive-preference-status>恢复后，知点会按当前学习设置提供提醒。</small>
          </div>
          <button type="button" class="knowledge-proactive-scope-restore" data-knowledge-scope-mute>本节免打扰</button>
          <button type="button" class="knowledge-proactive-scope-restore" data-knowledge-proactive-scope-restore>恢复当前知识点提醒</button>
        </section>

        <div class="knowledge-quiz-policy" data-knowledge-quiz-policy hidden>
          <span aria-hidden="true">!</span>
          <p><strong>提交后开启知点</strong>先独立完成本次测验；提交后可以复盘题目、分析错因并继续追问。</p>
        </div>

        <section class="knowledge-context-card" data-knowledge-context hidden>
          <div class="knowledge-context-heading">
            <span><i class="knowledge-pin mini" aria-hidden="true"></i> 学习焦点</span>
            <div>
              <button type="button" data-knowledge-restore>回到原处</button>
              <button type="button" data-knowledge-clear-context aria-label="清除当前选区">×</button>
            </div>
          </div>
          <div class="knowledge-context-summary">
            <strong data-knowledge-context-title></strong>
            <small data-knowledge-context-confidence></small>
          </div>
          <blockquote data-knowledge-context-copy></blockquote>
        </section>

        <section class="knowledge-operation-echo" data-knowledge-echo hidden>
          <div>
            <span>刚才在这里</span>
            <strong data-knowledge-echo-title></strong>
            <small data-knowledge-echo-copy></small>
          </div>
          <button type="button" data-knowledge-use-echo>带上这个变化</button>
        </section>

        <div class="knowledge-assistant-tools">
          <button type="button" class="knowledge-pick-button" data-knowledge-pick>
            <span class="knowledge-crosshair" aria-hidden="true"></span>
            <span data-knowledge-pick-label>引用课件</span>
          </button>
          <p>文字和公式可直接划选；图形、选项或互动控件可先设为焦点，再继续提问。</p>
        </div>

        <div class="knowledge-message-list" data-knowledge-messages role="log" aria-live="polite" aria-relevant="additions text">
          <div class="knowledge-empty-state" data-knowledge-empty>
            <strong>从一个问题开始</strong>
            <div class="knowledge-quick-questions" data-knowledge-quick aria-label="建议问题"></div>
          </div>
        </div>
      </div>
      <section class="knowledge-history-view" data-knowledge-history-view hidden aria-label="历史对话">
        <div class="knowledge-history-heading">
          <div>
            <span>本学习位置</span>
            <strong>历史对话</strong>
          </div>
          <button type="button" data-knowledge-history-new>新建</button>
        </div>
        <label class="knowledge-history-search">
          <span aria-hidden="true"></span>
          <input type="search" data-knowledge-history-search maxlength="120" autocomplete="off" placeholder="搜索这处的对话" aria-label="搜索历史对话">
        </label>
        <div class="knowledge-history-filters" role="group" aria-label="对话范围">
          <button type="button" data-knowledge-history-filter="current" aria-pressed="true">当前</button>
          <button type="button" data-knowledge-history-filter="archived" aria-pressed="false">已归档</button>
        </div>
        <div class="knowledge-conversation-list" data-knowledge-conversation-list></div>
      </section>
      </div>

      <form class="knowledge-composer" data-knowledge-form>
        <label for="knowledge-question-input">输入你的问题</label>
        <div>
          <textarea id="knowledge-question-input" data-knowledge-input rows="1" maxlength="1200" placeholder="例如：这一步为什么要这样做？"></textarea>
          <button type="submit" data-knowledge-send aria-label="发送问题">↑</button>
        </div>
        <div class="knowledge-composer-meta">
          <small data-knowledge-status role="status" aria-live="polite"></small>
          <span data-knowledge-quota>正在读取今日可提问次数</span>
        </div>
      </form>
    </section>

    <section class="knowledge-outcomes-layer" data-knowledge-outcomes hidden role="dialog" aria-modal="true" aria-labelledby="knowledge-outcomes-title">
      <div class="knowledge-outcomes-dialog" id="knowledge-outcomes-dialog" tabindex="-1">
        <header>
          <div>
            <small>本章后续任务</small>
            <strong id="knowledge-outcomes-title">保持测量</strong>
          </div>
          <button type="button" data-knowledge-outcomes-close aria-label="关闭学习结果记录">×</button>
        </header>
        <div class="knowledge-outcomes-intro">
          <strong>请独立完成</strong>
          <p data-outcome-policy>作答期间暂停知点和路径建议。提交后可以回看作答和结果。</p>
        </div>
        <div class="knowledge-outcomes-content" data-knowledge-outcomes-content></div>
        <p class="knowledge-outcomes-status" data-knowledge-outcomes-status role="status"></p>
      </div>
    </section>

    <div class="knowledge-pick-notice" data-knowledge-pick-notice hidden role="status">
      <span class="knowledge-crosshair" aria-hidden="true"></span>
      <p><strong>选择一处作为学习焦点</strong><small data-knowledge-pick-instructions>移动鼠标可预览可选范围；本次点击只作标记，不会触发课件操作。按 Esc 退出。</small></p>
      <button type="button" data-knowledge-cancel-pick>取消</button>
    </div>

    <div class="knowledge-selection-toolbar" data-knowledge-selection-toolbar hidden role="toolbar" aria-label="选中文字后的学习操作">
      <button type="button" data-knowledge-selection-ask>
        <span class="knowledge-selection-icon ask" aria-hidden="true"></span>
        问知点
      </button>
      <span class="knowledge-selection-divider" aria-hidden="true"></span>
      <button type="button" data-knowledge-selection-note>
        <span class="knowledge-selection-icon note" aria-hidden="true"></span>
        记一笔
      </button>
    </div>

    <form class="knowledge-note-editor" data-knowledge-note-editor hidden>
      <header>
        <div>
          <span class="knowledge-note-mark" aria-hidden="true"></span>
          <strong>划线笔记</strong>
        </div>
        <button type="button" data-knowledge-note-cancel aria-label="取消记录笔记">×</button>
      </header>
      <blockquote data-knowledge-note-excerpt></blockquote>
      <label class="knowledge-note-input-label" for="knowledge-note-input">写下你的理解、疑问或提醒</label>
      <textarea id="knowledge-note-input" data-knowledge-note-input rows="5" maxlength="1200" placeholder="写下你的笔记……"></textarea>
      <fieldset class="knowledge-note-colors" data-knowledge-note-colors>
        <legend>笔记主题与划线颜色</legend>
        <button type="button" data-note-color="amber" aria-label="琥珀色划线" aria-pressed="true"></button>
        <button type="button" data-note-color="mint" aria-label="淡紫色划线" aria-pressed="false"></button>
        <button type="button" data-note-color="blue" aria-label="天空蓝划线" aria-pressed="false"></button>
        <button type="button" data-note-color="pink" aria-label="樱粉色划线" aria-pressed="false"></button>
      </fieldset>
      <footer>
        <small class="knowledge-note-sync-status" data-knowledge-note-sync-status>登录后可跨设备保存</small>
        <div>
          <button type="button" class="knowledge-note-delete" data-knowledge-note-delete hidden>删除</button>
          <button type="button" class="knowledge-note-secondary" data-knowledge-note-cancel-footer>取消</button>
          <button type="submit" data-knowledge-note-save>保存</button>
        </div>
      </footer>
    </form>
  `;

  const els = {
    launcherShell: root.querySelector("[data-knowledge-launcher-shell]"),
    launcher: root.querySelector("[data-knowledge-open]"),
    launcherSubtitle: root.querySelector("[data-knowledge-launcher-subtitle]"),
    proactive: root.querySelector("[data-knowledge-proactive]"),
    proactiveEyebrow: root.querySelector("[data-knowledge-proactive-eyebrow]"),
    proactiveTitle: root.querySelector("[data-knowledge-proactive-title]"),
    proactiveBody: root.querySelector("[data-knowledge-proactive-body]"),
    proactiveAccept: root.querySelector("[data-knowledge-proactive-accept]"),
    proactiveActions: root.querySelector("[data-knowledge-proactive-actions]"),
    proactiveJustifySlot: root.querySelector("[data-knowledge-proactive-justify-slot]"),
    proactiveSnooze: root.querySelector("[data-knowledge-proactive-snooze]"),
    proactiveDecline: root.querySelector("[data-knowledge-proactive-decline]"),
    proactiveAlternative: root.querySelector("[data-knowledge-proactive-alternative]"),
    proactiveMute: root.querySelector("[data-knowledge-proactive-mute]"),
    panel: root.querySelector("[data-knowledge-assistant-panel], #knowledge-assistant-panel"),
    panelDragbar: root.querySelector("[data-knowledge-panel-dragbar]"),
    scroll: root.querySelector("[data-knowledge-scroll]"),
    dockToggle: root.querySelector("[data-knowledge-dock-toggle]"),
    close: root.querySelector("[data-knowledge-close]"),
    newConversation: root.querySelector("[data-knowledge-new-conversation]"),
    historyToggle: root.querySelector("[data-knowledge-history-toggle]"),
    provider: root.querySelector("[data-knowledge-provider]"),
    unit: root.querySelector("[data-knowledge-unit]"),
    unitDetail: root.querySelector("[data-knowledge-unit-detail]"),
    proactivePreference: root.querySelector("[data-knowledge-proactive-preference]"),
    proactivePreferenceStatus: root.querySelector("[data-knowledge-proactive-preference-status]"),
    proactivePreferenceTitle: root.querySelector("[data-knowledge-proactive-preference-title]"),
    scopeMute: root.querySelector("[data-knowledge-scope-mute]"),
    proactiveScopeRestore: root.querySelector("[data-knowledge-proactive-scope-restore]"),
    proactiveParticipation: root.querySelector("[data-knowledge-study-participation]"),
    proactiveParticipationTitle: root.querySelector("[data-knowledge-study-participation-title]"),
    proactiveParticipationStatus: root.querySelector("[data-knowledge-study-participation-status]"),
    proactiveConsentLink: root.querySelector("[data-knowledge-study-consent-link]"),
    proactiveConsentConfirm: root.querySelector("[data-knowledge-study-consent-confirm]"),
    proactiveConsentCheckbox: root.querySelector("[data-knowledge-study-consent-checkbox]"),
    proactiveEnroll: root.querySelector("[data-knowledge-study-enroll]"),
    proactiveWithdraw: root.querySelector("[data-knowledge-study-withdraw]"),
    proactiveWithdrawConfirmPanel: root.querySelector("[data-knowledge-study-withdraw-confirm]"),
    proactiveWithdrawCancel: root.querySelector("[data-knowledge-study-withdraw-cancel]"),
    proactiveWithdrawConfirm: root.querySelector("[data-knowledge-study-withdraw-submit]"),
    proactiveOutcomesOpen: document.querySelector("[data-proactive-outcomes-open]"),
    proactiveOutcomesPanel: document.querySelector("#chapter-outcome-panel"),
    proactiveOutcomesSummary: document.querySelector("[data-proactive-outcomes-summary]"),
    proactiveOutcomePathStages: document.querySelector("[data-proactive-outcomes-path-stages]"),
    quizPolicy: root.querySelector("[data-knowledge-quiz-policy]"),
    context: root.querySelector("[data-knowledge-context]"),
    contextTitle: root.querySelector("[data-knowledge-context-title]"),
    contextCopy: root.querySelector("[data-knowledge-context-copy]"),
    contextConfidence: root.querySelector("[data-knowledge-context-confidence]"),
    restore: root.querySelector("[data-knowledge-restore]"),
    clearContext: root.querySelector("[data-knowledge-clear-context]"),
    echo: root.querySelector("[data-knowledge-echo]"),
    echoTitle: root.querySelector("[data-knowledge-echo-title]"),
    echoCopy: root.querySelector("[data-knowledge-echo-copy]"),
    useEcho: root.querySelector("[data-knowledge-use-echo]"),
    pick: root.querySelector("[data-knowledge-pick]"),
    pickLabel: root.querySelector("[data-knowledge-pick-label]"),
    quick: root.querySelector("[data-knowledge-quick]"),
    messages: root.querySelector("[data-knowledge-messages]"),
    empty: root.querySelector("[data-knowledge-empty]"),
    chatView: root.querySelector("[data-knowledge-chat-view]"),
    historyView: root.querySelector("[data-knowledge-history-view]"),
    historyNew: root.querySelector("[data-knowledge-history-new]"),
    historySearch: root.querySelector("[data-knowledge-history-search]"),
    historyFilters: Array.from(root.querySelectorAll("[data-knowledge-history-filter]")),
    conversationList: root.querySelector("[data-knowledge-conversation-list]"),
    form: root.querySelector("[data-knowledge-form]"),
    input: root.querySelector("[data-knowledge-input]"),
    send: root.querySelector("[data-knowledge-send]"),
    status: root.querySelector("[data-knowledge-status]"),
    quota: root.querySelector("[data-knowledge-quota]"),
    pickNotice: root.querySelector("[data-knowledge-pick-notice]"),
    pickInstructions: root.querySelector("[data-knowledge-pick-instructions]"),
    cancelPick: root.querySelector("[data-knowledge-cancel-pick]"),
    selectionToolbar: root.querySelector("[data-knowledge-selection-toolbar]"),
    selectionAsk: root.querySelector("[data-knowledge-selection-ask]"),
    selectionNote: root.querySelector("[data-knowledge-selection-note]"),
    noteEditor: root.querySelector("[data-knowledge-note-editor]"),
    noteExcerpt: root.querySelector("[data-knowledge-note-excerpt]"),
    noteInput: root.querySelector("[data-knowledge-note-input]"),
    noteColors: root.querySelector("[data-knowledge-note-colors]"),
    noteCancel: root.querySelector("[data-knowledge-note-cancel]"),
    noteCancelFooter: root.querySelector("[data-knowledge-note-cancel-footer]"),
    noteDelete: root.querySelector("[data-knowledge-note-delete]"),
    noteSave: root.querySelector("[data-knowledge-note-save]"),
    noteSyncStatus: root.querySelector("[data-knowledge-note-sync-status]"),
    outcomes: root.querySelector("[data-knowledge-outcomes]"),
    outcomesDialog: root.querySelector(".knowledge-outcomes-dialog"),
    outcomesClose: root.querySelector("[data-knowledge-outcomes-close]"),
    outcomesContent: root.querySelector("[data-knowledge-outcomes-content]"),
    outcomesStatus: root.querySelector("[data-knowledge-outcomes-status]")
  };

  function isSignedInNow() {
    return typeof isSignedIn === "function" && isSignedIn();
  }

  function noteOwnerKey() {
    return String(
      state?.participant?.participantId
      || state?.participant?.id
      || currentParticipantId
      || "local"
    );
  }

  function noteThreadKey(ref = null, meta = courseMeta()) {
    return Core.contextThreadKey(ref || {}, meta);
  }

  function selectedSceneMeta(unit) {
    if (!unit || unit.type !== "knowledge") return { sceneType: "", candidate: null };
    if (document.querySelector(".core-learning-workspace")?.dataset.classroomSurface === "slide") {
      return { sceneType: "", candidate: null };
    }
    const sceneType = typeof selectedKnowledgeSceneType === "function"
      ? selectedKnowledgeSceneType(unit)
      : state?.selectedKnowledgeScenes?.[unit.id] || "";
    const candidate = sceneType && typeof knowledgeResourceCandidate === "function"
      ? knowledgeResourceCandidate(unit, sceneType)
      : null;
    return { sceneType: candidate?.nativeSceneType || sceneType, candidate };
  }

  function courseMeta() {
    const unit = typeof getUnit === "function" ? getUnit() : null;
    const chapter = unit && typeof getChapter === "function" ? getChapter(unit.chapterId) : null;
    const knowledgePoint = unit?.scene?.content?.knowledgePoint || null;
    const scene = selectedSceneMeta(unit);
    const learningSurface=unit?.type==='knowledge'
      ?(document.querySelector('.core-learning-workspace')?.dataset.classroomSurface==='interactive'?'interactive':'slide')
      :'lesson';
    const lecturePage = learningSurface === 'slide'
      ? Number(document.querySelector('.multi-scene-slide-panel [data-openmaic-page]')?.dataset.openmaicPage) || null
      : null;
    const nativeTask=learningSurface==='interactive'&&document.querySelector('.multi-scene-scene-panel:not([hidden]) [data-original-core-task]');
    const challengeOpen=Boolean(nativeTask?.classList?.contains('has-advanced-challenge'));
    const task=nativeTask&&global.CoreLearningActivity?.currentStage?.(unit);
    const quizSubmitted = Boolean(
      unit?.type === "quiz"
      && (state?.submittedQuizzes || []).includes(unit.id)
    );
    const supported = Boolean(
      unit
      && ["knowledge", "quiz", "slide", "interactive"].includes(unit.type || unit.scene?.type)
    );
    return {
      chapterId: unit?.chapterId || currentChapterId || "",
      chapterLabel: chapter?.label || chapter?.title || "",
      unitId: unit?.id || currentUnitId || "",
      unitLabel: unit?.label || "",
      unitType: unit?.type || unit?.scene?.type || "",
      knowledgePointId: knowledgePoint?.id || (unit?.type === "knowledge" ? unit.id : ""),
      knowledgePointLabel: knowledgePoint?.name || (unit?.type === "knowledge" ? unit.label : ""),
      sceneType: learningSurface==='slide'?'slide':scene.sceneType||'',
      resourceTitle: learningSurface==='slide'?(knowledgePoint?.slide?.title||unit?.label||''):scene.candidate?.title||'',
      // A scene picker is navigation, not an active mathematical task. Keep
      // assistance on real slides/tasks; do not carry it into an empty picker.
      taskReady: unit?.type !== "knowledge"
        || document.querySelector(".core-learning-workspace")?.dataset.classroomSurface !== "interactive"
        || Boolean(scene.candidate && document.querySelector('.multi-scene-scene-panel:not([hidden]) iframe[data-courseware-frame],.multi-scene-scene-panel:not([hidden]) .core-learning-activity[data-core-learning-task]')),
      learningSurface,
      stageId:challengeOpen?'extension':task?.stageId||'',
      stagePassed:task?.passed===true,
      lecturePage,
      quizSubmitted,
      isQuiz: unit?.type === "quiz",
      quizResourceUnitId: unit?.type === "quiz" && unit.assessmentPhase === "formative"
        ? unit.scene?.content?.knowledgePoint?.id || unit.knowledgePointId || unit.id.replace(/-formative$/, "") : "",
      supported
    };
  }

  function coursewareProgressScope() {
    const owner=String(state.participant?.participantId||''),run=global.ThreeArmStudyUI?.run;
    const generation=typeof learningSnapshotGeneration==='number'?learningSnapshotGeneration:0;
    if(!owner||!isSignedInNow()||typeof learningSnapshotReady==='undefined'||!learningSnapshotReady
      ||!Number.isInteger(generation)||generation<1||!proactiveStudy.loaded
      ||proactiveStudyKey!==`${owner}|${courseMeta().chapterId}`||proactiveStudy.agentAssistanceBlocked
      ||activeProactiveOutcomeSession()||global.StudyEntry&&(!run?.id||run.id!==owner))return null;
    return {owner,generation,runId:run?.id||'ordinary'};
  }
  function readNativeProgress(key) {
    const unit=typeof getUnit==='function'?getUnit():null;
    return unit&&state.analytics?.interactionEvidence?.[unit.id]?.nativeCoursewareDrafts?.[key]||null;
  }
  function storeNativeProgress(key,saved) {
    const unit=typeof getUnit==='function'?getUnit():null;
    if(!unit||!coursewareProgressScope()||typeof key!=='string'||!saved||saved.version!==1)return;
    const bucket=analyticsEvidenceBucket(unit.id,{chapterId:unit.chapterId,unitType:unit.type,moduleRole:'knowledge_point'});
    const drafts={...(bucket.nativeCoursewareDrafts||{}),[key]:saved};
    bucket.nativeCoursewareDrafts=Object.fromEntries(Object.entries(drafts).sort((a,b)=>(Number(b[1]?._savedAt)||0)-(Number(a[1]?._savedAt)||0)).slice(0,2));
    if(typeof queueLearningSnapshot==='function')queueLearningSnapshot('courseware_draft');
  }

  function quizAssistantLocked(meta = courseMeta(), includeSupportCheck = true) {
    return Boolean(meta?.isQuiz && !meta.quizSubmitted || global.CommonLearning?.protects()
      || includeSupportCheck && Boolean(pendingIndependentCheck()));
  }
  function conceptDiscussionMeta(meta=courseMeta()) {
    if(!meta.isQuiz||!meta.quizSubmitted||meta.unitId!==`${meta.chapterId}-pre`)return meta;
    const chapter=typeof getChapter==='function'?getChapter(meta.chapterId):null;
    const unit=chapter?.units?.find(item=>item.type==='knowledge');
    if(!unit)return meta;
    return {...meta,conceptDiscussion:true,unitId:unit.id,unitLabel:unit.label||'课程概念',unitType:'knowledge',
      knowledgePointId:unit.id,knowledgePointLabel:unit.label||'课程概念',sceneType:'slide',learningSurface:'slide',isQuiz:false,quizSubmitted:false};
  }

  function quizParticipationAccessAllowed(meta = courseMeta()) {
    const participation = proactiveStudy.participation || {};
    return Boolean(
      quizAssistantLocked(meta)
      && proactiveStudyManaged(meta)
      && proactiveStudy.loaded
      && isSignedInNow()
      && participation.mode === "explicit-consent"
      && (
        participation.canEnroll === true
        || participation.canWithdraw === true
      )
    );
  }

  function companionAvatar() {
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute('viewBox','0 0 80 94');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('focusable','false');
    svg.classList.add('zhidi-pet-avatar');
    svg.innerHTML='<ellipse class="pet-shadow" cx="40" cy="86" rx="25" ry="4"/><g class="pet-character">'+
      '<path class="pet-antenna" d="M40 17v-7"/><circle class="pet-light" cx="40" cy="8" r="4.7"/>'+
      '<path class="pet-boot" d="M27 71h12v8q0 4-5 4H25q-4 0-3-4Z"/><path class="pet-boot" d="M41 71h12l5 8q1 4-3 4H46q-5 0-5-4Z"/>'+
      '<g class="pet-arm pet-arm-left"><path d="M22 53q-9 0-10 10l2 7q2 4 7 1l5-11Z"/></g>'+
      '<g class="pet-arm pet-arm-right"><path d="M58 53q9 0 10 10l-2 7q-2 4-7 1l-5-11Z"/></g>'+
      '<path class="pet-body" d="M23 51h34v15q0 13-17 13T23 66Z"/>'+
      '<rect class="pet-chest" x="32" y="57" width="16" height="16" rx="6"/>'+
      '<path class="pet-integral" d="M43 60q-4-2-5 4l-2 5q-1 3-3 1" />'+
      '<rect class="pet-head" x="8" y="17" width="64" height="43" rx="18"/>'+
      '<path class="pet-head-shine" d="M17 32q2-9 15-10"/><path class="pet-ear" d="M7 34v10M73 34v10"/>'+
      '<rect class="pet-visor" x="15" y="25" width="50" height="28" rx="12"/>'+
      '<g class="pet-eyes"><rect class="pet-eye" x="25" y="32" width="7" height="11" rx="3.5"/><rect class="pet-eye" x="48" y="32" width="7" height="11" rx="3.5"/></g>'+
      '<path class="pet-mouth" d="M36 45q4 3 8 0"/><circle class="pet-cheek" cx="22" cy="45" r="1.6"/><circle class="pet-cheek" cx="58" cy="45" r="1.6"/>'+
      '</g><g class="pet-thinking"><circle cx="30" cy="10" r="2"/><circle cx="40" cy="4.5" r="2"/><circle cx="50" cy="10" r="2"/></g>';
    return svg;
  }

  let floatingCompanion=null, floatingDrag=null;
  let suppressFloatingClickUntil=0;
  const FLOAT_STORAGE_KEY='calculus-quest-zhidi-pet-v2';
  const FLOAT_OWNER_KEY='calculus-quest-zhidi-pet-v2-owner';
  const FLOAT_OWNER_PREFIX='calculus-quest-zhidi-pet-v2:owner:';
  let freeCompanionPlacement=null, activeFloatOwner='', floatingPlacementFrame=0;
  function normalizeFloatPlacement(saved) {
    if(!saved||!Number.isFinite(saved.x)||!Number.isFinite(saved.y))return null;
    return { x:Math.max(0,Math.min(1,saved.x)), y:Math.max(0,Math.min(1,saved.y)), ...(['left','right'].includes(saved.dock)?{dock:'right'}:{}) };
  }
  function persistFloatingPlacement(value) {
    try{
      if(value){
        const raw=JSON.stringify(value);
        localStorage.setItem(FLOAT_STORAGE_KEY,raw);
        if(activeFloatOwner){
          localStorage.setItem(FLOAT_OWNER_KEY,activeFloatOwner);
          localStorage.setItem(FLOAT_OWNER_PREFIX+activeFloatOwner,raw);
        }
      }else{
        localStorage.removeItem(FLOAT_STORAGE_KEY);
        if(activeFloatOwner){
          localStorage.setItem(FLOAT_OWNER_KEY,activeFloatOwner);
          localStorage.removeItem(FLOAT_OWNER_PREFIX+activeFloatOwner);
        }
      }
    }catch{}
  }
  function syncFloatingPlacementOwner(ownerKey) {
    const next=String(ownerKey||'');
    if(!next){
      if(activeFloatOwner){
        activeFloatOwner='';freeCompanionPlacement=null;
      }
      return;
    }
    if(next===activeFloatOwner)return;
    activeFloatOwner=next;
    try{
      let loaded=normalizeFloatPlacement(JSON.parse(localStorage.getItem(FLOAT_OWNER_PREFIX+next)||'null'));
      if(!loaded){
        const recordedOwner=localStorage.getItem(FLOAT_OWNER_KEY)||'';
        if(recordedOwner===next){
          loaded=normalizeFloatPlacement(JSON.parse(localStorage.getItem(FLOAT_STORAGE_KEY)||'null'));
        }
      }
      freeCompanionPlacement=loaded;
      localStorage.setItem(FLOAT_OWNER_KEY,next);
      if(loaded){
        const raw=JSON.stringify(loaded);
        localStorage.setItem(FLOAT_STORAGE_KEY,raw);
        localStorage.setItem(FLOAT_OWNER_PREFIX+next,raw);
      }else{
        localStorage.removeItem(FLOAT_STORAGE_KEY);
      }
    }catch{freeCompanionPlacement=null;}
  }
  try {
    if(!localStorage.getItem(FLOAT_OWNER_KEY)){
      freeCompanionPlacement=normalizeFloatPlacement(JSON.parse(localStorage.getItem(FLOAT_STORAGE_KEY)||'null'));
    }
  } catch {}
  function floatingCompanionLimits() {
    const viewport=global.visualViewport;
    const width=viewport?.width||global.innerWidth, height=viewport?.height||global.innerHeight;
    const x=viewport?.offsetLeft||0, y=viewport?.offsetTop||0;
    const visibleBounds=selector=>{
      const node=document.querySelector(selector);
      return node?.getClientRects().length&&(!node.checkVisibility||node.checkVisibility({visibilityProperty:true}))
        ? node.getBoundingClientRect() : null;
    };
    const fullscreen=document.fullscreenElement||document.querySelector('#learn-view .is-local-fullscreen-target');
    const canvas=visibleBounds('#learn-view .player');
    const rail=visibleBounds('#learn-view .lesson-rail');
    const nav=visibleBounds('#learn-view .workspace-mobile-nav');
    const header=fullscreen?null:visibleBounds('.app-header');
    const dock=visibleBounds('#learning-action-dock');
    const style=getComputedStyle(floatingCompanion);
    const buttonWidth=parseFloat(style.getPropertyValue('--zhidi-pet-width'))||82;
    const buttonHeight=parseFloat(style.getPropertyValue('--zhidi-pet-height'))||98;
    const viewportRight=x+width;
    const right=Math.floor(Math.min(viewportRight,canvas?.right??viewportRight)-12-buttonWidth);
    const left=Math.ceil(Math.max(x,canvas?.left??x,rail?.right??x)+12);
    const top=Math.ceil(Math.max(y,header?.bottom??y,nav?.bottom??y)+12);
    const bottom=Math.floor(Math.min(y+height,dock?.top>y?dock.top:y+height)-12-buttonHeight);
    return { right,left,top,bottom,viewportRight,height,y,buttonWidth,buttonHeight, fits:right>=left&&bottom>=top };
  }
  function placeFloatingCompanion() {
    if(!floatingCompanion||floatingCompanion.hidden||floatingDrag)return;
    const controls = document.querySelector('#learn-view .core-alternate-controls');
    const bar = controls?.getClientRects().length ? controls.getBoundingClientRect() : null;
    // Use the spare end of the return bar instead of covering iframe controls.
    const besideReturn = !freeCompanionPlacement && bar && bar.top >= 0 && bar.bottom <= innerHeight;
    const activity=document.querySelector('#learn-view [data-original-core-task]');
    const tabs=activity?.getClientRects().length&&!freeCompanionPlacement
      ? document.querySelector('#learn-view .player-top .workspace-header-controls')?.getBoundingClientRect() : null;
    const besideTabs=tabs?.width>0&&tabs.top>=0&&tabs.bottom<=innerHeight&&tabs.left-activity.getBoundingClientRect().left>420;
    floatingCompanion.classList.toggle('is-beside-return',Boolean(besideReturn||besideTabs));
    const limits=floatingCompanionLimits();
    floatingCompanion.classList.toggle('is-viewport-constrained',!limits.fits);
    if(!limits.fits)return;
    const dock=freeCompanionPlacement?.dock;
    const left=besideTabs?tabs.left-limits.buttonWidth-12:dock==='right'?limits.viewportRight-limits.buttonWidth
      :Math.round(limits.left+(freeCompanionPlacement?.x??1)*(limits.right-limits.left));
    const anchor=besideTabs?tabs:besideReturn?bar:null;
    const top=anchor ? anchor.top+(anchor.height-limits.buttonHeight)/2
      : limits.top+(freeCompanionPlacement?.y??1)*(limits.bottom-limits.top);
    if(dock)floatingCompanion.dataset.dockedEdge=dock;
    else delete floatingCompanion.dataset.dockedEdge;
    floatingCompanion.style.right='auto';
    floatingCompanion.style.left=left+'px';
    floatingCompanion.style.top=Math.round(top)+'px';
  }
  function applyFloatingCompanionPlacement() {
    if(!floatingPlacementFrame)floatingPlacementFrame=requestAnimationFrame(()=>{
      floatingPlacementFrame=0;
      placeFloatingCompanion();
    });
  }
  function cancelFloatingDrag() {
    const drag=floatingDrag;
    if(!drag)return;
    floatingDrag=null;
    suppressFloatingClickUntil=performance.now()+380;
    if(floatingCompanion){
      floatingCompanion.classList.remove('is-dragging','is-pressing');
      delete floatingCompanion.dataset.dockPreview;
      try{if(floatingCompanion.hasPointerCapture(drag.id))floatingCompanion.releasePointerCapture(drag.id);}catch{}
    }
    document.body.classList.remove('zhidi-drag-in-progress');
    applyFloatingCompanionPlacement();
  }
  function updateFloatingPlacement(left, top, limits, trigger, dock) {
    if(!limits.fits)return;
    const x=Math.max(limits.left,Math.min(limits.right,left));
    const y=Math.max(limits.top,Math.min(limits.bottom,top));
    freeCompanionPlacement={x:(x-limits.left)/Math.max(1,limits.right-limits.left),y:(y-limits.top)/Math.max(1,limits.bottom-limits.top),...(dock?{dock:'right'}:{})};
    persistFloatingPlacement(freeCompanionPlacement);
    const side=(dock||freeCompanionPlacement.x>=.5)?'right':'left';
    launcherPlacement=Core.normalizeLauncherPlacement({side,topRatio:(y+limits.buttonHeight/2-limits.y)/limits.height});
    persistLauncherPlacement();
    track('knowledge_launcher_moved',{side,topRatio:launcherPlacement.topRatio,xRatio:freeCompanionPlacement.x,yRatio:freeCompanionPlacement.y,dockedEdge:dock||null,trigger});
    placeFloatingCompanion();
  }
  function toggleEdgeDock() {
    const limits=floatingCompanionLimits();
    const dock=freeCompanionPlacement?.dock?null:'right';
    const left=limits.left+(freeCompanionPlacement?.x??1)*(limits.right-limits.left);
    const top=limits.top+(freeCompanionPlacement?.y??1)*(limits.bottom-limits.top);
    updateFloatingPlacement(left,top,limits,'button',dock);
    return Boolean(dock&&limits.fits);
  }
  function sidebarPanelVisible() {
    const shell = document.querySelector('#learn-view .core-learning-workspace');
    if (!shell || document.querySelector('.workspace-chat-pane.is-tool-inactive')) return false;
    return global.innerWidth <= 1180
      ? shell.dataset.workspacePane === 'assistant'
      : !shell.classList.contains('tools-collapsed');
  }
  function companionChatVisible() {
    const shell=document.querySelector('#learn-view .core-learning-workspace');
    return isOpen&&els.panel.getClientRects().length>0&&!shell?.classList.contains('tools-collapsed')
      &&(global.innerWidth>1180||shell?.dataset.workspacePane==='assistant');
  }
  function installFloatingCompanion() {
    const button=document.createElement('button');
    button.type='button';button.id='zhidi-floating-companion';button.className='zhidi-floating-companion';
    button.hidden=true;button.setAttribute('aria-controls','workspace-tools-body');
    button.append(companionAvatar());
    const label=document.createElement('span');label.className='zhidi-floating-label';label.textContent='知点';button.append(label);
    document.body.append(button);
    button.addEventListener('click',event=>{
      if(event.detail!==0&&performance.now()<suppressFloatingClickUntil){event.preventDefault();return;}
      const current=designSpaceSnapshot();
      if(!current.signedIn||!current.active||current.locked||global.OperationGuide?.active)return;
      if(activeTaskHelp(current)){
        if(current.view.placement==='sidebar'&&sidebarPanelVisible()){
          setOpen(false,{focus:true,collapseTools:true});
          return;
        }
        if(current.view.placement==='sidebar'){
          global.dispatchEvent(new CustomEvent('cq:knowledge-assistant-visibility',{detail:{open:false,preserveSupport:true,expandTools:true}}));
          locateCurrentHelp();
          return;
        }
        if(locateCurrentHelp())return;
      }
      setOpen(!companionChatVisible(),{focus:true});
    });
    button.addEventListener('pointerdown',event=>{
      if(floatingDrag||!event.isPrimary||event.button!==0)return;
      const rect=button.getBoundingClientRect();
      const snapshot=designSpaceSnapshot();
      floatingDrag={id:event.pointerId,x:event.clientX,y:event.clientY,dx:event.clientX-rect.left,dy:event.clientY-rect.top,unitId:snapshot.unitId,sceneType:snapshot.sceneType,
        ownerKey:snapshot.ownerKey,runId:snapshot.runId,learningGeneration:snapshot.learningGeneration,host:button.parentNode,
        moved:false};
    });
    function dragPosition(event,drag,limits) {
      const left=Math.round(Math.max(limits.left,Math.min(limits.right,event.clientX-drag.dx)));
      const top=Math.round(Math.max(limits.top,Math.min(limits.bottom,event.clientY-drag.dy)));
      const dock=limits.viewportRight-(left+limits.buttonWidth)<=20||event.clientX>=limits.viewportRight-32?'right':null;
      return {left,top,dock};
    }
    document.addEventListener('pointermove',event=>{
      const drag=floatingDrag;
      if(!drag||drag.id!==event.pointerId)return;
      if(!drag.moved&&Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<7)return;
      const limits=floatingCompanionLimits();
      if(!limits.fits)return;
      if(!drag.moved){
        drag.moved=true;button.classList.add('is-dragging','is-pressing');
        document.body.classList.add('zhidi-drag-in-progress');
        try{button.setPointerCapture(event.pointerId);}catch{}
      }
      event.preventDefault();
      const {left,top,dock}=dragPosition(event,drag,limits);
      button.style.left=left+'px';
      button.style.top=top+'px';
      if(dock)button.dataset.dockPreview=dock;
      else delete button.dataset.dockPreview;
    });
    const endDrag=(event,cancelled=false)=>{
      const drag=floatingDrag;
      if(!drag||drag.id!==event.pointerId)return;
      const limits=floatingCompanionLimits();
      floatingDrag=null;button.classList.remove('is-dragging','is-pressing');
      delete button.dataset.dockPreview;
      document.body.classList.remove('zhidi-drag-in-progress');
      try{if(button.hasPointerCapture(event.pointerId))button.releasePointerCapture(event.pointerId);}catch{}
      if(drag.moved||cancelled)suppressFloatingClickUntil=performance.now()+380;
      if(drag.moved&&!cancelled&&!button.hidden&&limits.fits){
        const {left,top,dock}=dragPosition(event,drag,limits);
        updateFloatingPlacement(left,top,limits,'drag',dock);
      }else if(drag.moved)placeFloatingCompanion();
    };
    document.addEventListener('pointerup',endDrag);
    document.addEventListener('pointercancel',event=>endDrag(event,true));
    button.addEventListener('lostpointercapture',event=>endDrag(event,true));
    global.addEventListener('blur',()=>cancelFloatingDrag());
    button.addEventListener('focus',applyFloatingCompanionPlacement);
    button.addEventListener('blur',applyFloatingCompanionPlacement);
    button.addEventListener('keydown',event=>{
      if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      event.preventDefault();event.stopPropagation();
      const limits=floatingCompanionLimits(), {top}=button.getBoundingClientRect(), step=event.shiftKey?64:28;
      let dock=freeCompanionPlacement?.dock;
      let left=limits.left+(freeCompanionPlacement?.x??1)*(limits.right-limits.left);
      let y=top;
      if(event.key==='Home')y=limits.top;
      if(event.key==='End')y=limits.bottom;
      if(event.key==='ArrowUp')y-=step;
      if(event.key==='ArrowDown')y+=step;
      if(event.key==='ArrowLeft'){left=(dock?limits.right:left)-step;dock=null;}
      if(event.key==='ArrowRight')left+=step;
      updateFloatingPlacement(left,y,limits,'keyboard',dock);
    });
    return button;
  }
  function syncLearningCompanion(snapshot) {
    syncFloatingPlacementOwner(snapshot.signedIn?(snapshot.ownerKey||snapshot.runId||''):'');
    const cycle=snapshot.supportCycle;
    const locked=snapshot.locked||!snapshot.signedIn;
    const offering=!locked&&Boolean(snapshot.offer||cycle?.status==='awaiting_confirmation');
    const continuing=!locked&&activeTaskHelp(snapshot);
    const status=locked?'paused':snapshot.responsePending||snapshot.supportBusy?'thinking':offering?'offer':continuing?'active':'idle';
    const sidebarOpen=sidebarPanelVisible();
    const wording={
      paused:'知点已暂停',
      thinking:'知点 · 正在回应',
      offer:snapshot.view.placement==='sidebar'&&sidebarOpen?'先收起 ▾':'知点 · 有新建议',
      active:snapshot.view.placement==='sidebar'&&sidebarOpen?'先收起 ▾':'查看知点的帮助',
      idle:companionChatVisible()?'先收起 ▾':'向知点提问'
    }[status];
    root.dataset.companionState=status;
    for(const host of [els.launcher, root.querySelector('.knowledge-assistant-brand')]){
      if(host&&!host.querySelector('.zhidi-pet-avatar')){
        const pin=host.querySelector('.knowledge-pin');
        if(pin)pin.replaceWith(companionAvatar());
      }
    }
    const control=document.querySelector('#workspace-tools-toggle');
    if(control){
      if(!control.dataset.companionBound){
        control.dataset.companionBound='true';
        // Capture before the generic tool toggle. A live round has one help
        // surface even when the learner explicitly opens its locator.
        control.addEventListener('click',event=>{
          const current=designSpaceSnapshot();
          if(!activeTaskHelp(current))return;
          event.preventDefault();event.stopImmediatePropagation();
          if(global.TaskSupport?.reopen?.(current))return;
          if(current.view.placement==='sidebar'){
            if(sidebarPanelVisible())setOpen(false,{focus:true,collapseTools:true});
            else{
              global.dispatchEvent(new CustomEvent('cq:knowledge-assistant-visibility',{detail:{open:false,preserveSupport:true,expandTools:true}}));
              locateCurrentHelp();
            }
            return;
          }
          locateCurrentHelp();
        },true);
      }
      control.dataset.companionState=status;
      control.disabled=locked&&!snapshot.quizParticipationOnly;
      const label=control.querySelector('span');
      const controlWording=snapshot.quizParticipationOnly?'研究参与'
        :!locked&&control.getAttribute('aria-expanded')==='true'&&sidebarOpen?'收起侧栏':wording;
      if(label&&label.textContent!==controlWording)label.textContent=controlWording;
      control.removeAttribute('title');
      if(control.getAttribute('aria-label')!==controlWording)control.setAttribute('aria-label',controlWording);
    }
    if(!floatingCompanion?.isConnected)floatingCompanion=installFloatingCompanion();
    const shell=document.querySelector('#learn-view .core-learning-workspace');
    const fullscreen=document.fullscreenElement;
    // When just a slide/iframe is fullscreen, retain the existing fullscreen
    // locator; a fixed button outside the fullscreen top layer is unreachable.
    const host=fullscreen&&(fullscreen===shell||fullscreen.contains(shell))?fullscreen
      :!fullscreen&&shell?.classList.contains('is-local-fullscreen-target')?shell:document.body;
    if(floatingCompanion.parentNode!==host)host.append(floatingCompanion);
    const floatingMode=Boolean(snapshot.active&&snapshot.signedIn&&(!fullscreen||host===fullscreen)&&!quizParticipationAccessAllowed());
    // The compact assistant pane already contains its own avatar, dialogue
    // and close/back controls. A floating duplicate would cover the response.
    const mobileNavigation=global.innerWidth<=760&&shell?.querySelector('.workspace-mobile-nav')?.getClientRects().length;
    const supportVisible=[...document.querySelectorAll('.task-support-panel,.learning-support-surface')]
      .some(panel=>!panel.hidden&&!panel.classList.contains('is-collapsed')&&panel.getClientRects().length
        &&(!panel.checkVisibility||panel.checkVisibility({visibilityProperty:true})));
    const panelOpen=supportVisible||companionChatVisible()||isOpen&&els.panel.getClientRects().length>0;
    const visible=Boolean(floatingMode&&!locked&&!mobileNavigation&&!panelOpen&&(snapshot.unitType==='knowledge'||snapshot.quizSubmitted||snapshot.unitType==='interactive'||snapshot.unitType==='slide'));
    if(floatingDrag&&(!visible||floatingDrag.unitId!==snapshot.unitId||floatingDrag.sceneType!==snapshot.sceneType
      ||floatingDrag.ownerKey!==snapshot.ownerKey||floatingDrag.runId!==snapshot.runId||floatingDrag.learningGeneration!==snapshot.learningGeneration
      ||floatingDrag.host!==host||document.querySelector('dialog[open]')||global.OperationGuide?.active))cancelFloatingDrag();
    floatingCompanion.hidden=!visible;
    floatingCompanion.dataset.companionState=status;
    const isDocked=Boolean(freeCompanionPlacement?.dock);
    const floatingLabel=floatingCompanion.querySelector('.zhidi-floating-label');
    const floatingWording=status==='offer'?'新建议':status==='thinking'?'回复中':'知点';
    const dragWording=wording+'（可自由拖动，拖到最右侧可贴边收起）';
    if(floatingLabel.textContent!==floatingWording)floatingLabel.textContent=floatingWording;
    if(floatingCompanion.title!==dragWording)floatingCompanion.title=dragWording;
    if(floatingCompanion.getAttribute('aria-label')!==dragWording)floatingCompanion.setAttribute('aria-label',dragWording);
    if((continuing||offering)&&snapshot.view.placement!=='sidebar'){
      // The task-side launcher locates a live card rather than opening the
      // sidebar. Docking itself is not a disclosure state.
      floatingCompanion.removeAttribute('aria-controls');
      floatingCompanion.removeAttribute('aria-expanded');
    }else{
      floatingCompanion.setAttribute('aria-controls','workspace-tools-body');
      floatingCompanion.setAttribute('aria-expanded',String(companionChatVisible()||((continuing||offering)&&sidebarOpen)));
    }
    if(els.dockToggle){
      els.dockToggle.setAttribute('aria-pressed',String(isDocked));
      els.dockToggle.textContent=isDocked?'⇤':'⇥';
      const toggleLabel=isDocked?'恢复知点浮动位置':'将知点收起到最右边';
      if(els.dockToggle.getAttribute('aria-label')!==toggleLabel)els.dockToggle.setAttribute('aria-label',toggleLabel);
      if(els.dockToggle.title!==toggleLabel)els.dockToggle.title=toggleLabel;
    }
    document.body.dataset.zhidiMode=floatingMode?'floating':'legacy';
    document.body.dataset.zhidiLocked=String(locked);
    if(document.body.dataset.zhidiVisible!==String(visible)){
      document.body.dataset.zhidiVisible=String(visible);
      if(typeof scheduleLearningActionDockPosition==='function')scheduleLearningActionDockPosition();
    }
    applyFloatingCompanionPlacement();
    for(const title of document.querySelectorAll('.task-support-heading>strong,.support-surface-header>strong')){
      title.dataset.companionState=status;
      if(!title.querySelector('.zhidi-pet-avatar'))title.prepend(companionAvatar());
    }
    if(fullscreenHomeParent?.classList.contains('workspace-chat-pane')){
      fullscreenHomeParent.dataset.embeddedHelp=String(embeddedHelpActive(snapshot)&&!global.TaskSupport?.folded(snapshot));
    }
  }

  function renderLauncherAvailability(meta = courseMeta()) {
    const quizLocked = quizAssistantLocked(meta);
    const participationOnly = quizParticipationAccessAllowed(meta);
    const measurementBlocked = Boolean(
      proactiveStudy.agentAssistanceBlocked
      || activeProactiveOutcomeSession()
    );
    root.classList.toggle("is-quiz-locked", quizLocked);
    root.classList.toggle("is-quiz-participation-only", participationOnly);
    root.classList.toggle("is-measurement-blocked", measurementBlocked);
    els.launcher.setAttribute(
      "aria-disabled",
      (quizLocked && !participationOnly) || measurementBlocked
        ? "true"
        : "false"
    );
    els.launcher.setAttribute(
      "aria-label",
      measurementBlocked
        ? "独立测量期间知点暂时关闭"
        : participationOnly
          ? "打开研究参与设置；测验问答仍保持关闭"
          : quizLocked
          ? "知点将在提交测验后解锁"
          : "打开知点"
    );
    els.launcher.setAttribute(
      "title",
      measurementBlocked
        ? "完成或退出独立测量后恢复知点"
        : participationOnly
          ? "管理本章研究参与；提交测验前不能提问或查看学习提示"
          : quizLocked
          ? QUIZ_LOCKED_MESSAGE
          : "打开知点：围绕当前课件提问"
    );
    els.launcherSubtitle.textContent = measurementBlocked
      ? "独立测量期间暂停"
      : participationOnly
        ? "研究参与设置"
        : quizLocked
        ? "提交测验后解锁"
        : "陪你理清眼前这一处";
  }

  global.addEventListener('blur',()=>recordFollowupFocus('blur'));
  global.addEventListener('focus',()=>recordFollowupFocus('focus'));
  document.addEventListener('visibilitychange',()=>recordFollowupFocus(document.hidden?'hidden':'visible'));
  function recordFollowupFocus(event){
    const session=activeProactiveOutcomeSession();
    if(session?.status!=='active'||!['retention','transfer'].includes(session.stageId))return;
    global.ThreeArmStudyUI?.recordFollowupFocus(session.stageId,event);
  }

  function track(eventType, data = {}) {
    if (typeof analyticsTrack === "function") {
      analyticsTrack(eventType, {
        source: "knowledge_assistant",
        data: {
          ...data,
          unitId: courseMeta().unitId
        }
      });
    }
  }

  function proactiveStudyManaged(meta = courseMeta()) {
    return meta.chapterId === (proactiveStudy.chapterId || PROACTIVE_STUDY_CHAPTER_ID);
  }

  function proactiveScopeKey(meta = courseMeta()) {
    return String(meta.knowledgePointId || meta.unitId || "");
  }

  function proactiveScopeState(meta = courseMeta()) {
    const scopeKey = proactiveScopeKey(meta);
    return proactiveStudy.policyStates.find(
      (item) => item.scopeKey === scopeKey
    ) || null;
  }

  function proactiveScopeMuted(meta = courseMeta()) {
    const row = proactiveScopeState(meta);
    return row?.scopePreference === "off"
      || row?.studentPreference === "off";
  }

  function proactiveVerificationCheck(meta = courseMeta()) {
    const scopeKey = proactiveScopeKey(meta);
    if (!scopeKey) return null;
    const row = proactiveStudy.policyStates.find(
      (item) => item.scopeKey === scopeKey
    );
    const check = row?.verificationCheck;
    // A completed check can remain in the server's audit state while the next
    // offer awaits consent. Only the currently active independent attempt is
    // actionable; replaying an earlier check would mix support cycles.
    return row?.lifecycle?.phase === "awaiting_independent_attempt"
      && check?.id && row.lifecycle.activeVerificationCheckId === check.id ? check : null;
  }

  function syncProactiveCheckState(meta = courseMeta()) {
    const check = proactiveVerificationCheck(meta);
    const current=courseMeta();
    if(meta.unitId!==current.unitId||meta.sceneType!==current.sceneType)return check;
    const nextKey = check?.id
      ? learnerDraftKey('check',check.id,meta)
      : "";
    if (nextKey === proactiveCheckKey) return check;
    proactiveCheckKey = nextKey;
    try{const saved=localStorage.getItem(nextKey);proactiveCheckSelection=check?.options.some(o=>o.value===saved)?saved:'';}catch{proactiveCheckSelection='';}
    proactiveCheckStartedAt = nextKey ? Date.now() : 0;
    proactiveCheckSubmitting = false;
    if (nextKey) proactiveCheckFeedback = null;
    return check;
  }

  function proactivePendingQuietState(meta = courseMeta()) {
    const row = proactiveStudy.policyStates.find((item) => item.scopeKey === meta.unitId);
    if (
      row?.pendingCandidateKind !== "quiet_dwell"
      || row.pendingBoundaryEvaluation !== true
    ) return null;
    const expiresAt = Date.parse(row.pendingCandidateExpiresAt || "");
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
    return row;
  }

  function proactiveBoundaryCandidate(signal = {}, meta = courseMeta()) {
    const pending = proactivePendingQuietState(meta);
    const eventType = String(signal.eventType || "");
    if (!pending || !PROACTIVE_NATURAL_BOUNDARY_EVENTS.has(eventType)) return null;
    const eventKey = String(
      signal.eventId
      || signal.timing?.clientAt
      || `${eventType}:${Date.now()}`
    ).replace(/[^A-Za-z0-9:._-]/g, "").slice(0, 120);
    return {
      id: `${meta.unitId}:quiet_dwell_boundary:${eventKey}`,
      kind: "quiet_dwell",
      unitId: meta.unitId,
      createdAt: pending.pendingCandidateAt || new Date().toISOString(),
      boundaryRecheck: true,
      boundaryEventType: eventType,
      dwellSeconds: 0,
      dismissStreak: 0
    };
  }

  function proactiveCollectionEnabled(meta = courseMeta()) {
    if (
      global.FirstSessionBudget?.closed || global.RegulationTransferUI?.active || proactiveOutcomesOpen
      || global.OperationGuide?.active
      || proactiveStudy.agentAssistanceBlocked
      || activeProactiveOutcomeSession()
    ) return false;
    if (!proactiveStudyManaged(meta)) return true;
    return Boolean(
      proactiveStudy.loaded
      && proactiveStudy.managed
      && proactiveStudy.candidateCollectionEnabled
      && proactiveStudy.studentPreference !== "off"
      && !proactiveScopeMuted(meta)
    );
  }

  function mergeSupportCycles(incoming,known=proactiveStudy.supportCycles||[]) {
    if(!Array.isArray(incoming))return known;
    const byId=new Map(known.map(c=>[c.id,c]));
    const merged=incoming.map(c=>{
      const previous=byId.get(c.id);
      byId.delete(c.id);
      return previous?.revision>c.revision?previous:c;
    });
    merged.push(...byId.values());
    merged.sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
    const protectedCheck=merged.some(c=>c.status==='awaiting_check');
    return merged.slice(0,60).map(c=>protectedCheck&&c.content?{...c,content:null}:c);
  }

  function supportResponseStillCurrent(start,current,responseCycleId='') {
    if(!current?.active||!current.signedIn||current.locked)return false;
    for(const field of ['ownerKey','generation','learningGeneration','runId','scopeKey','unitId','sceneType','lecturePage','stageId']){
      if(start[field]!==current[field])return false;
    }
    const before=start.supportCycle?.id||'',now=current.supportCycle?.id||'';
    // A report may create a new cycle, and a background status refresh may
    // already have installed that exact result. A different cycle is newer.
    return now===before||Boolean(responseCycleId&&now===responseCycleId);
  }

  function matchesActiveTask(help,meta) {
    if(help?.status==='awaiting_check')return true;
    if(meta.stageId==='extension')return help?.stageId==='extension'&&help.kind!=='mastery_enrichment';
    if(help?.stageId==='extension')return false;
    if(meta.unitType==='knowledge'&&help?.sceneType&&help.sceneType!==meta.sceneType&&meta.taskReady)return false;
    return global.CoreLearningTask?.helpMatchesStage?.(meta.unitId,help,meta.stageId,meta.stagePassed)!==false;
  }

  function offerMatchesLecturePage(offer, meta) {
    if(!matchesActiveTask(offer,meta))return false;
    if (offer?.lecturePage) return offer.lecturePage === meta.lecturePage;
    return !(meta.lecturePage && meta.chapterId === 'V14-C1' && offer?.sceneType === 'slide');
  }

  function quizDiscussionStarted(meta, offer) {
    if (!meta.isQuiz || !meta.quizSubmitted || offer?.followupConfirmationRequired
      || !['formative_outcome','quiz_review'].includes(offer?.kind)) return false;
    const policy = proactiveScopeState(meta);
    if (policy?.checkContext?.unitId === meta.unitId &&
      ['accepted_pending_response','awaiting_independent_attempt'].includes(policy.lifecycle?.phase)) return true;
    if (preparingTaskQuestion?.unitId === meta.unitId) return true;
    const submittedAt = Date.parse(state.quizAttempts?.[meta.unitId]?.submittedAt || '');
    return messages.some(message => message.role === 'user' && !message.error
      && message.contextRef?.unitId === meta.unitId
      && (isAsking || !Number.isFinite(submittedAt) || Date.parse(message.createdAt) >= submittedAt));
  }

  function applyProactiveStudy(data = {}, meta = courseMeta()) {
    const {directOffers,...studyState}=data;
    // A slow status refresh must not roll back a newer check or acceptance.
    const latestState = incoming => {
      const current = proactiveStudy.policyStates.find(row => row.scopeKey === incoming.scopeKey);
      return current && Date.parse(current.updatedAt) > Date.parse(incoming.updatedAt)
        ? current : incoming;
    };
    let policyStates = Array.isArray(data.policyStates)
      ? data.policyStates.map(latestState)
      : proactiveStudy.policyStates;
    if (data.policyState?.scopeKey) {
      policyStates = [
        latestState(data.policyState),
        ...policyStates.filter((item) => item.scopeKey !== data.policyState.scopeKey)
      ];
    }
    proactiveStudy = {
      ...proactiveStudy,
      ...studyState,
      unavailable: null,
      supportCycles:data.agentAssistanceBlocked?[]:mergeSupportCycles(data.supportCycles),
      loaded: true,
      managed: data.managed !== false && meta.chapterId === String(
        data.chapterId || proactiveStudy.chapterId || PROACTIVE_STUDY_CHAPTER_ID
      ),
      chapterId: String(
        data.chapterId || proactiveStudy.chapterId || PROACTIVE_STUDY_CHAPTER_ID
      ),
      candidateCollectionEnabled: Boolean(data.candidateCollectionEnabled),
      assignment: data.assignment || null,
      participation: data.participation
        && typeof data.participation === "object"
        ? { ...data.participation }
        : proactiveStudy.participation,
      studentPreference: ["standard", "reduced", "off"].includes(
        String(data.studentPreference || "")
      )
        ? String(data.studentPreference)
        : proactiveStudy.studentPreference || "standard",
      policyStates
    };
    proactiveCoach?.setProfile?.(proactiveStudy.researchControls?.profile || {});
    if(proactiveStudy.researchControls?.enabled && proactiveStudy.researchControls.profile){
      supportView={placement:proactiveStudy.researchControls.profile.placement,modality:"tip",
        format:proactiveStudy.researchControls.profile.presentationFormat || "plain"};
    }
    if(Array.isArray(directOffers)&&!data.agentAssistanceBlocked&&!quizAssistantLocked(meta,false)){
      const active=proactiveScopeState(meta)?.lifecycle;
      const recovered=directOffers.find(offer=>offer.unitId===meta.unitId&&offerMatchesLecturePage(offer,meta)
        &&offer.serverIssued&&offer.decisionId&&offer.decisionId!==active?.activeDecisionId
        &&!quizDiscussionStarted(meta,offer));
      const cycle=(proactiveStudy.supportCycles||[]).find(c=>c.scope===proactiveScopeKey(meta));
      if(recovered&&!global.SupportCycleUI?.active(cycle)){
        if(!proactiveDecision?.serverIssued||proactiveDecision.unitId!==meta.unitId){
          proactiveDecision=recovered;proactiveCandidateId=recovered.id;
        }else if(proactiveDecision.decisionId===recovered.decisionId){
          const receipts=new Map((recovered.toolActions||[]).map(item=>[item.toolId,item]));
          for(const item of proactiveDecision.toolActions||[]){
            if(!receipts.has(item.toolId)||String(item.at||'')>String(receipts.get(item.toolId).at||''))receipts.set(item.toolId,item);
          }
          proactiveDecision={...recovered,...proactiveDecision,toolActions:[...receipts.values()]};
        }
      }
    }
    syncProactiveCheckState(meta);
    scheduleDesignSpaceSync();
  }

  async function updateProactiveParticipation(action) {
    const meta = courseMeta();
    const participation = proactiveStudy.participation || {};
    const hadAssignment = Boolean(proactiveStudy.assignment);
    const requestOwner=state.authToken,studyRunId=global.ThreeArmStudyUI?.run?.id||'';
    if (
      proactiveParticipationSaving
      || !["enroll", "withdraw"].includes(action)
      || !proactiveStudyManaged(meta)
      || !isSignedInNow()
    ) return false;
    if (action === "enroll" && !els.proactiveConsentCheckbox.checked) {
      setStatus("请先阅读并确认当前版本的研究说明。", "warning");
      els.proactiveConsentCheckbox.focus();
      return false;
    }
    proactiveParticipationSaving = true;
    renderUnit();
    try {
      const response = await fetch("api/learning/proactive/participation", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${requestOwner}`
        },
        body: JSON.stringify({
          chapterId: meta.chapterId,
          action,
          confirmed: action === "enroll",
          consentVersion: participation.consentVersion || "",
          reason: action === "withdraw" ? "student_withdrawal" : ""
        })
      });
      const payload = await response.json().catch(() => ({}));
      if(requestOwner!==state.authToken||studyRunId!==(global.ThreeArmStudyUI?.run?.id||''))return false;
      if (!response.ok || payload.ok === false) {
        const error = new Error(
          payload.message || "研究参与状态暂时无法保存。"
        );
        error.code = payload.code || "";
        throw error;
      }
      applyProactiveStudy(payload.data || {}, meta);
      els.proactiveConsentCheckbox.checked = false;
      if (action === "withdraw") {
        cancelResponse('study_withdrawn');
        proactiveWithdrawalConfirming = false;
        proactiveCoach?.reset?.();
        proactiveDecisionRequest?.abort();
        proactiveDecisionRequest = null;
        proactiveDecision = null;
        proactiveCandidateId = "";
        pendingProactivePrompt = null;
        pendingGeneratedDraft = "";
        resetProactiveOutcomes({ close: true, clearData: true });
        setStatus(
          studyRunId?"本轮研究学习已结束，可以返回普通学习入口。":"已退出本章研究，可以继续普通学习。",
          ""
        );
        if(studyRunId){
          try{const latest=await global.ThreeArmStudyUI.request('state');if(requestOwner===state.authToken&&latest?.run?.id===studyRunId)global.ThreeArmStudyUI.setRun(latest.run);}
          catch{if(requestOwner===state.authToken)global.ThreeArmStudyUI.setRun({...global.ThreeArmStudyUI.run,status:'withdrawn'});}
        }
        if (quizAssistantLocked(meta)) {
          setOpen(false, { focus: false });
        }
      } else {
        setStatus("已记录参加意愿；完成章前测后固定实验分组。", "");
        await loadProactiveStudy(meta, { force: true });
      }
      if(!(action==='withdraw'&&studyRunId))track(
        action === "withdraw"
          ? "knowledge_proactive_participation_withdrawn"
          : "knowledge_proactive_participation_enrolled",
        {
          chapterId: meta.chapterId,
          consentVersion: participation.consentVersion || "",
          assignmentRetained: action === "withdraw"
            ? hadAssignment
            : undefined
        }
      );
      render();
      return true;
    } catch (error) {
      setStatus(
        error.message || "研究参与状态暂时无法保存。",
        "error"
      );
      return false;
    } finally {
      proactiveParticipationSaving = false;
      renderUnit();
    }
  }

  function canToggleProactiveScope(meta) {
    return proactiveStudyManaged(meta) && proactiveStudy.loaded && proactiveStudy.assignment
      && proactiveStudy.participation?.status === 'enrolled' && isSignedInNow()
      && proactiveStudy.studentPreference !== 'off' && meta.unitType === 'knowledge';
  }

  async function updateProactiveScopePreference(
    preference,
    meta = courseMeta()
  ) {
    const scopeKey = proactiveScopeKey(meta);
    const nextPreference = String(preference || "");
    if (
      proactiveChoiceSaving
      || !["standard", "off"].includes(nextPreference)
      || !scopeKey
      || !proactiveStudyManaged(meta)
      || !isSignedInNow()
    ) return false;

    proactiveChoiceSaving = true;
    render();
    try {
      const response = await fetch("api/learning/proactive/scope-preference", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.authToken}`
        },
        body: JSON.stringify({
          chapterId: meta.chapterId,
          scopeKey,
          preference: nextPreference
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        throw new Error(payload.message || "当前知识点提醒设置暂时无法保存。");
      }
      applyProactiveStudy(payload.data || {}, meta);
      if (nextPreference === "off") {
        proactiveCoach?.resolve?.("scope-muted", Date.now());
        proactiveDecisionRequest?.abort();
        proactiveDecisionRequest = null;
        proactiveDecision = null;
        proactiveCandidateId = "";
        resetProactiveJustification();
        if (
          pendingProactivePrompt?.unitId === meta.unitId
          || pendingProactivePrompt?.scopeKey === scopeKey
        ) {
          pendingProactivePrompt = null;
          pendingGeneratedDraft = "";
        }
      } else {
        syncProactiveUnit(meta, { force: true });
      }
      setStatus(
        nextPreference === "off"
          ? "本节免打扰已开启，你仍可向知点提问。"
          : "当前知识点的主动提醒已恢复。",
        ""
      );
      track("knowledge_proactive_scope_preference_changed", {
        chapterId: meta.chapterId,
        scopeKey,
        previousPreference: payload.previousPreference || "",
        preference: nextPreference,
        closedInterventions: Number(payload.closedInterventions || 0)
      });
      render();
      return true;
    } catch (error) {
      setStatus(error.message || "当前知识点提醒设置暂时无法保存。", "error");
      return false;
    } finally {
      proactiveChoiceSaving = false;
      render();
    }
  }

  function outcomeUnlockLabel(value = "") {
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) return "";
    return new Intl.DateTimeFormat("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(timestamp));
  }

  function proactiveOutcomesOwner(meta = courseMeta()) {
    return `${String(state?.participant?.participantId || "")}|${meta.chapterId}`;
  }

  function resetProactiveOutcomes({
    close = true,
    clearData = false
  } = {}) {
    if (close) proactiveOutcomesOpen = false;
    proactiveOutcomesLoading = false;
    proactiveOutcomesRefreshOwner = "";
    proactiveOutcomesSubmitting = false;
    proactiveOutcomeDraftSaving = false;
    proactiveOutcomeDraftPending = 0;
    proactiveOutcomeDraftChain = Promise.resolve();
    proactiveOutcomeDraftGeneration += 1;
    proactiveOutcomeWithdrawing = false;
    proactiveOutcomeSkipConfirming = false;
    proactiveOutcomeStageId = "";
    proactiveOutcomeReviewStageId = "";
    proactiveOutcomeResponses = {};
    proactiveOutcomeStatus = "";
    if (clearData) {
      proactiveOutcomes = null;
      proactiveOutcomeOwnerKey = "";
    }
  }

  function activeProactiveOutcomeSession() {
    const session = proactiveOutcomes?.activeSession;
    return session?.status === "active" ? session : null;
  }

  function notifyProactiveOutcomesChanged() {
    global.dispatchEvent(new CustomEvent("cq:proactive-outcomes-change", {
      detail: {
        chapterId: courseMeta().chapterId,
        answerReviewReleased: proactiveOutcomes?.answerReviewReleased === true
      }
    }));
  }

  function applyActiveProactiveOutcomeSession({ open = true } = {}) {
    const session = activeProactiveOutcomeSession();
    if (!session) return false;
    proactiveOutcomeStageId = session.stageId || "";
    proactiveOutcomeResponses = session.responses
      && typeof session.responses === "object"
      && !Array.isArray(session.responses)
      ? { ...session.responses }
      : {};
    proactiveOutcomesOpen = open;
    if (proactiveDecision) {
      ignoreProactiveSuggestion("measurement-active");
    }
    proactiveDecisionRequest?.abort();
    proactiveDecisionRequest = null;
    proactiveDecision = null;
    proactiveCandidateId = "";
    proactiveCoach?.resolve?.("measurement-active", Date.now());
    if (isOpen) setOpen(false, { focus: false });
    return true;
  }

  async function loadProactiveOutcomes(options = {}) {
    if (global.ThreeArmStudyUI?.judgmentActive) return proactiveOutcomes;
    const meta = courseMeta();
    const ownerKey = proactiveOutcomesOwner(meta);
    if (proactiveOutcomesLoading && options.force === true) {
      // A submission can finish while an older request is still in flight.
      // Refresh after it settles instead of losing the newer server state.
      proactiveOutcomesRefreshOwner = ownerKey;
    }
    if (
      proactiveOutcomesLoading
      || !proactiveStudyManaged(meta)
      || !isSignedInNow()
    ) return proactiveOutcomes;
    if (
      proactiveOutcomes
      && proactiveOutcomeOwnerKey === ownerKey
      && options.force !== true
    ) return proactiveOutcomes;
    proactiveOutcomesLoading = true;
    proactiveOutcomeOwnerKey = ownerKey;
    proactiveOutcomeStatus = "";
    renderProactiveOutcomes();
    try {
      const response = await fetch(
        `api/learning/proactive/outcomes?chapterId=${encodeURIComponent(meta.chapterId)}`,
        {
          headers: { Authorization: `Bearer ${state.authToken}` }
        }
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        throw new Error(payload.message || "学习结果测量暂时无法读取。");
      }
      if (ownerKey !== proactiveOutcomesOwner()) return null;
      proactiveOutcomes = payload.data || null;
      const activeSession = activeProactiveOutcomeSession();
      if (activeSession) {
        proactiveOutcomeResponses = activeSession.responses
          && typeof activeSession.responses === "object"
          && !Array.isArray(activeSession.responses)
          ? { ...activeSession.responses }
          : {};
        if (activeSession.pausedAt) {
          proactiveOutcomeStageId = "";
        } else {
          applyActiveProactiveOutcomeSession({
            open: options.restoreActive !== false
          });
        }
      }
      notifyProactiveOutcomesChanged();
      return proactiveOutcomes;
    } catch (error) {
      if (ownerKey !== proactiveOutcomesOwner()) return null;
      proactiveOutcomes = null;
      proactiveOutcomeStatus = error.message || "学习结果测量暂时无法读取。";
      return null;
    } finally {
      if (ownerKey === proactiveOutcomesOwner()) {
        proactiveOutcomesLoading = false;
        renderProactiveOutcomes();
        if (proactiveOutcomesRefreshOwner === ownerKey) {
          proactiveOutcomesRefreshOwner = "";
          await loadProactiveOutcomes({ force: true, restoreActive: true });
        }
      }
    }
  }

  async function openProactiveOutcomes(options = {}) {
    const meta = courseMeta();
    if (
      !proactiveStudyManaged(meta)
      || !proactiveStudy.assignment
      || !isSignedInNow()
    ) return false;
    proactiveOutcomesOpen = true;
    proactiveOutcomeReviewStageId = String(options.reviewStageId || "");
    proactiveOutcomeOwnerKey = proactiveOutcomesOwner(meta);
    proactiveOutcomeStatus = "";
    if (proactiveDecision) {
      ignoreProactiveSuggestion("measurement-open");
    }
    proactiveDecisionRequest?.abort();
    proactiveDecisionRequest = null;
    proactiveDecision = null;
    proactiveCandidateId = "";
    proactiveCoach?.resolve?.("measurement-open", Date.now());
    setOpen(false, { focus: false });
    render();
    await loadProactiveOutcomes({ force: true, restoreActive: true });
    if (
      activeProactiveOutcomeSession()?.pausedAt
      && !proactiveOutcomeReviewStageId
      && options.resumePaused !== false
    ) {
      await resumeProactiveOutcomeStage();
    }
    if (
      proactiveOutcomeReviewStageId
      && !proactiveOutcomes?.stages?.some((stage) => (
        stage.id === proactiveOutcomeReviewStageId
        && stage.status === "submitted"
        && stage.review
      ))
    ) {
      proactiveOutcomeReviewStageId = "";
    }
    track("knowledge_proactive_outcomes_opened", {
      chapterId: meta.chapterId,
      activeSession: Boolean(activeProactiveOutcomeSession())
    });
    window.requestAnimationFrame(() => {
      els.outcomesDialog?.focus({ preventScroll: true });
    });
    return true;
  }

  async function closeProactiveOutcomes() {
    if (
      proactiveOutcomesSubmitting
      || proactiveOutcomeDraftSaving
      || proactiveOutcomeWithdrawing
    ) return false;
    if (activeProactiveOutcomeSession()) {
      return pauseProactiveOutcomeStage();
    }
    resetProactiveOutcomes({ close: true, clearData: false });
    render();
    els.proactiveOutcomesOpen?.focus({ preventScroll: true });
    return true;
  }

  async function updateProactiveOutcomePauseState(action = "pause") {
    const meta = courseMeta();
    const session = activeProactiveOutcomeSession();
    const nextAction = action === "resume" ? "resume" : "pause";
    if (
      !session
      || proactiveOutcomesSubmitting
      || proactiveOutcomeDraftSaving
      || proactiveOutcomeWithdrawing
    ) return false;
    if (nextAction === "pause" && session.pausedAt) {
      proactiveOutcomesOpen = false;
      proactiveOutcomeStageId = "";
      render();
      return true;
    }
    if (nextAction === "resume" && !session.pausedAt) {
      applyActiveProactiveOutcomeSession({ open: true });
      render();
      return true;
    }

    proactiveOutcomeWithdrawing = true;
    proactiveOutcomeSkipConfirming = false;
    proactiveOutcomeStatus = nextAction === "pause"
      ? "正在保存草稿并暂时离开。"
      : "正在恢复本阶段作答。";
    renderProactiveOutcomes();
    try {
      const response = await fetch(`api/learning/proactive/outcomes/${nextAction}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.authToken}`
        },
        body: JSON.stringify({
          chapterId: meta.chapterId,
          sessionId: session.id
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        const error = new Error(payload.message || "暂离状态暂时无法保存。");
        error.code = payload.code || "";
        throw error;
      }
      proactiveOutcomes = payload.data || proactiveOutcomes;
      if (nextAction === "pause") {
        proactiveOutcomeStageId = "";
        proactiveOutcomesOpen = false;
        proactiveOutcomeStatus = "";
      } else {
        applyActiveProactiveOutcomeSession({ open: true });
      }
      track(`knowledge_proactive_outcome_${nextAction}d`, {
        stageId: session.stageId,
        sessionId: session.id,
        pauseCount: Number(payload.data?.activeSession?.pauseCount || session.pauseCount || 0)
      });
      await loadProactiveStudy(meta, { force: true });
      if (nextAction === "resume") {
        proactiveOutcomeStatus = "已恢复同一测量会话；暂停期间不计入作答时长。";
      }
      render();
      if (nextAction === "pause") {
        els.proactiveOutcomesOpen?.focus({ preventScroll: true });
      } else {
        window.requestAnimationFrame(() => {
          els.outcomesContent
            ?.querySelector(".knowledge-outcome-active input:not(:disabled)")
            ?.focus({ preventScroll: true });
        });
      }
      return true;
    } catch (error) {
      proactiveOutcomeStatus = error.message || "暂离状态暂时无法保存。";
      track("knowledge_proactive_outcome_failed", {
        stageId: session.stageId,
        sessionId: session.id,
        reason: error.code || error.message || `${nextAction}_failed`
      });
      return false;
    } finally {
      proactiveOutcomeWithdrawing = false;
      render();
    }
  }

  function pauseProactiveOutcomeStage() {
    return updateProactiveOutcomePauseState("pause");
  }

  function resumeProactiveOutcomeStage() {
    return updateProactiveOutcomePauseState("resume");
  }

  async function beginProactiveOutcomeStage(stageId = "") {
    const stage = proactiveOutcomes?.stages?.find(
      (entry) => entry.id === stageId
    );
    if (
      proactiveOutcomesSubmitting
      || stage?.status !== "available"
      || !Array.isArray(stage.items)
    ) return false;
    proactiveOutcomesSubmitting = true;
    proactiveOutcomeStatus = "正在创建独立测量会话。";
    renderProactiveOutcomes();
    try {
      const response = await fetch("api/learning/proactive/outcomes/start", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.authToken}`
        },
        body: JSON.stringify({
          chapterId: courseMeta().chapterId,
          stageId: stage.id
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        const error = new Error(payload.message || "本阶段暂时无法开始。");
        error.code = payload.code || "";
        throw error;
      }
      proactiveOutcomes = payload.data || proactiveOutcomes;
      proactiveOutcomeReviewStageId = "";
      applyActiveProactiveOutcomeSession({ open: true });
      proactiveOutcomeStatus = payload.idempotent
        ? "已恢复此前开始的独立测量。"
        : "独立测量已开始；作答草稿会保存到服务端。";
      track("knowledge_proactive_outcome_started", {
        stageId: stage.id,
        sessionId: payload.sessionId || "",
        itemCount: stage.items.length,
        idempotent: payload.idempotent === true
      });
      return true;
    } catch (error) {
      proactiveOutcomeStatus = error.message || "本阶段暂时无法开始。";
      track("knowledge_proactive_outcome_failed", {
        stageId: stage.id,
        reason: error.code || error.message || "start_failed"
      });
      return false;
    } finally {
      proactiveOutcomesSubmitting = false;
      render();
      if (activeProactiveOutcomeSession()) {
        window.requestAnimationFrame(() => {
          els.outcomesContent
            ?.querySelector(".knowledge-outcome-active input:not(:disabled)")
            ?.focus({ preventScroll: true });
        });
      }
    }
  }

  async function saveProactiveOutcomeDraft() {
    const meta = courseMeta();
    const session = activeProactiveOutcomeSession();
    if (!session) return false;
    const draftOwnerKey = proactiveOutcomesOwner(meta);
    const draftGeneration = proactiveOutcomeDraftGeneration;
    const draftAuthToken = state.authToken;
    const responses = { ...proactiveOutcomeResponses };
    const ownsCurrentDraftQueue = () => (
      draftGeneration === proactiveOutcomeDraftGeneration
      && draftOwnerKey === proactiveOutcomesOwner()
    );
    proactiveOutcomeDraftPending += 1;
    proactiveOutcomeDraftSaving = true;
    renderProactiveOutcomes();
    const operation = proactiveOutcomeDraftChain.then(async () => {
      const response = await fetch("api/learning/proactive/outcomes/draft", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${draftAuthToken}`
        },
        body: JSON.stringify({
          chapterId: meta.chapterId,
          stageId: session.stageId,
          sessionId: session.id,
          responses
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        const error = new Error(payload.message || "作答草稿暂时无法保存。");
        error.code = payload.code || "";
        throw error;
      }
      return payload;
    });
    proactiveOutcomeDraftChain = operation.catch(() => null);
    try {
      await operation;
      if (ownsCurrentDraftQueue()) {
        proactiveOutcomeStatus = proactiveOutcomeDraftPending <= 1
          ? "作答草稿已保存。"
          : "正在保存后续作答。";
      }
      return true;
    } catch (error) {
      if (ownsCurrentDraftQueue()) {
        proactiveOutcomeStatus = error.message || "作答草稿暂时无法保存。";
        track("knowledge_proactive_outcome_failed", {
          stageId: session.stageId,
          sessionId: session.id,
          reason: error.code || error.message || "draft_failed"
        });
      }
      return false;
    } finally {
      if (ownsCurrentDraftQueue()) {
        proactiveOutcomeDraftPending = Math.max(
          0,
          proactiveOutcomeDraftPending - 1
        );
        proactiveOutcomeDraftSaving = proactiveOutcomeDraftPending > 0;
        renderProactiveOutcomes();
      }
    }
  }

  async function submitProactiveOutcomeStage() {
    const meta = courseMeta();
    const session = activeProactiveOutcomeSession();
    const stage = proactiveOutcomes?.stages?.find(
      (entry) => entry.id === proactiveOutcomeStageId
    );
    if (
      proactiveOutcomesSubmitting
      || !session
      || session.stageId !== stage?.id
      || stage?.status !== "active"
      || !Array.isArray(stage.items)
      || stage.items.some((item) => !item.allowBlankOnSubmit && !proactiveOutcomeResponses[item.id])
    ) return false;
    const submittedResponses = {...proactiveOutcomeResponses};
    const blanks = stage.items.filter(item=>item.allowBlankOnSubmit&&!submittedResponses[item.id]);
    if(blanks.length&&!window.confirm('还有 '+blanks.length+' 题留空。确定提交本阶段吗？'))return false;
    for(const item of blanks)submittedResponses[item.id]='__unanswered__';
    proactiveOutcomesSubmitting = true;
    proactiveOutcomeStatus = "正在提交本阶段记录。";
    renderProactiveOutcomes();
    try {
      const response = await fetch("api/learning/proactive/outcomes/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.authToken}`
        },
        body: JSON.stringify({
          chapterId: meta.chapterId,
          stageId: stage.id,
          sessionId: session.id,
          responses: submittedResponses
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        const error = new Error(payload.message || "本阶段暂时无法提交。");
        error.code = payload.code || "";
        throw error;
      }
      proactiveOutcomes = payload.data || proactiveOutcomes;
      proactiveOutcomeStageId = "";
      proactiveOutcomeResponses = {};
      proactiveOutcomeReviewStageId = stage.id;
      proactiveOutcomeStatus = proactiveOutcomes?.answerReviewReleased
        ? "全部独立测量已完成，现在可以回看对错、正确答案和总分。"
        : "本阶段已记录。你可以回看自己的作答；全部测量完成后统一开放对错和答案。";
      track("knowledge_proactive_outcome_submitted", {
        stageId: payload.stageId || stage.id,
        sessionId: payload.sessionId || session.id,
        attemptId: payload.attemptId || "",
        feedbackPolicy: payload.feedbackPolicy || ""
      });
      await loadProactiveStudy(meta, { force: true });
      notifyProactiveOutcomesChanged();
      renderProactiveOutcomes();
      return true;
    } catch (error) {
      proactiveOutcomeStatus = error.message || "本阶段暂时无法提交。";
      track("knowledge_proactive_outcome_failed", {
        stageId: stage.id,
        reason: error.code || error.message || "request_failed"
      });
      return false;
    } finally {
      proactiveOutcomesSubmitting = false;
      renderProactiveOutcomes();
    }
  }

  function proactiveOutcomeStageStatusLabel(stage = {}) {
    if (stage.status === "active") return "进行中";
    if (stage.status === "available") return "可开始";
    if (stage.status === "submitted") {
      return stage.review?.answersReleased ? "可看结果" : "可回看";
    }
    if (stage.status === "skipped") return "已跳过";
    if (stage.status === "expired") return "已超窗";
    if (stage.status === "withdrawn") return "已退出";
    return stage.unlockAt ? "等待开放" : "未开放";
  }

  async function openProactiveOutcomeStage(stageId = "") {
    if(global.LOCAL_REVIEW)await loadProactiveStudy(courseMeta(),{force:true});
    const requestedStageId = String(stageId || "");
    const existing = proactiveOutcomes?.stages?.find(
      (stage) => stage.id === requestedStageId
    );
    await openProactiveOutcomes({
      reviewStageId: existing?.status === "submitted" ? requestedStageId : ""
    });
    const stage = proactiveOutcomes?.stages?.find(
      (entry) => entry.id === requestedStageId
    );
    if (stage?.status === "submitted" && stage.review) {
      proactiveOutcomeReviewStageId = stage.id;
      renderProactiveOutcomes();
    } else if (stage?.status === "active" && activeProactiveOutcomeSession()?.pausedAt) {
      await resumeProactiveOutcomeStage();
    } else if (global.LOCAL_REVIEW && stage?.status === 'available') {
      await beginProactiveOutcomeStage(stage.id);
    }
    return Boolean(stage || proactiveOutcomesOpen);
  }

  function proactiveOutcomeNavigationAction(unit = null) {
    const current = unit || (typeof getUnit === "function" ? getUnit() : null);
    if (
      !current
      || !proactiveOutcomes?.managed
      || !proactiveStudy.assignment
    ) return null;
    const stages = Array.isArray(proactiveOutcomes.stages)
      ? proactiveOutcomes.stages
      : [];
    const submittedQuizIds = Array.isArray(state.submittedQuizzes)
      ? state.submittedQuizzes
      : [];
    const currentIsSubmittedPost = current.assessmentPhase === "post"
      && submittedQuizIds.includes(current.id);
    // Research tasks have their own path entry; never hijack a reviewed lesson's CTA.
    if (!currentIsSubmittedPost) return null;
    const path = state.agenticPath || {};
    if (path.pendingPlan || path.reviewQueue || path.reviewResume
      || path.activeDetour || path.oneStepExtension
      || path.deferredReviewPlan || path.deferredExtensionPlan) return null;
    const active = stages.find((stage) => stage.status === "active");
    if (active) {
      return {
        label: `继续「${active.label}」`,
        stageId: active.id,
        disabled: false
      };
    }
    const available = stages.find((stage) => stage.status === "available");
    if (available) {
      return {
        label: `开始「${available.label}」`,
        stageId: available.id,
        disabled: false
      };
    }
    if (proactiveOutcomes.answerReviewReleased === true) {
      return {
        label: "回看独立测量结果",
        stageId: stages[0]?.id || "",
        disabled: false
      };
    }
    if (stages.some((stage) => stage.status === "submitted")) {
      const nextStage = stages.find((stage) => stage.status === "locked") || null;
      return {
        label: nextStage?.label
          ? `查看「${nextStage.label}」开放时间`
          : "查看独立测量进度",
        stageId: nextStage?.id || "",
        disabled: false
      };
    }
    return null;
  }

  function renderProactiveOutcomePathStages(stages = []) {
    if (!els.proactiveOutcomePathStages) return;
    els.proactiveOutcomePathStages.replaceChildren();
    stages.forEach((stage, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `lesson-card lesson-step-card outcome-path-step is-${stage.status || "locked"}${stage.status === "active" ? " active" : ""}`;
      button.disabled = !["available", "active", "submitted"].includes(stage.status)
        || (stage.status === "submitted" && !stage.review);
      const step = document.createElement("span");
      step.className = "lesson-step-index";
      const chapter = typeof getChapter === "function" ? getChapter() : null;
      step.textContent = String((chapter?.units?.length || 0) + index + 1);
      const copy = document.createElement("span");
      copy.className = "lesson-card-body";
      const title = document.createElement("strong");
      title.textContent = stage.label || stage.id;
      const purpose = document.createElement("small");
      purpose.textContent = stage.purpose || "独立完成本阶段任务";
      copy.append(title, purpose);
      const status = document.createElement("em");
      status.className = "outcome-path-step-status";
      status.textContent = proactiveOutcomeStageStatusLabel(stage);
      button.append(step, copy, status);
      button.addEventListener("click", () => {
        openProactiveOutcomeStage(stage.id);
      });
      els.proactiveOutcomePathStages.appendChild(button);
    });
  }

  function proactiveOutcomeStageNode(stage) {
    const section = document.createElement("section");
    section.className = `knowledge-outcome-stage is-${stage.status || "locked"}`;
    const copy = document.createElement("div");
    const heading = document.createElement("strong");
    heading.textContent = stage.label || stage.id;
    const purpose = document.createElement("p");
    purpose.textContent = stage.purpose || "";
    const stateLabel = document.createElement("small");
    stateLabel.textContent = stage.status === "submitted"
      ? "已提交"
      : stage.status === "skipped"
        ? "已永久跳过"
      : stage.status === "expired"
        ? "已超过作答窗口"
      : stage.status === "withdrawn"
        ? "已退出研究"
      : stage.status === "active"
        ? `${stage.itemCount || 0} 题，进行中`
      : stage.status === "available"
        ? `${stage.itemCount || 0} 题，可开始`
        : stage.unlockAt
          ? `${outcomeUnlockLabel(stage.unlockAt)} 后开放`
          : "尚未开放";
    copy.append(heading, purpose, stateLabel);
    if(stage.id==='retention'&&global.FollowupWindow){const timing=document.createElement('p');timing.className='knowledge-outcome-window';timing.textContent=global.FollowupWindow.describe({unlockAt:stage.unlockAt,closeAt:stage.closeAt,researchEndsAt:global.LearnerSetup?.enrollment?.followupEndsAt,platformKnown:true});copy.append(timing);}
    const action = document.createElement("button");
    action.type = "button";
    action.textContent = ({
      available: "开始",
      active: "继续作答",
      submitted: "回看作答",
      skipped: "已跳过",
      expired: "已超窗",
      withdrawn: "已退出"
    })[stage.status] || "未开放";
    action.disabled = !["available", "active", "submitted"].includes(stage.status)
      || (stage.status === "submitted" && !stage.review)
      || proactiveOutcomesSubmitting
      || proactiveOutcomeWithdrawing;
    if (stage.status === "available") {
      action.addEventListener("click", () => {
        beginProactiveOutcomeStage(stage.id);
      });
    } else if (stage.status === "active") {
      action.addEventListener("click", () => {
        if (activeProactiveOutcomeSession()?.pausedAt) {
          resumeProactiveOutcomeStage();
        } else {
          applyActiveProactiveOutcomeSession({ open: true });
          renderProactiveOutcomes();
        }
      });
    } else if (stage.status === "submitted") {
      action.addEventListener("click", () => {
        proactiveOutcomeReviewStageId = stage.id;
        renderProactiveOutcomes();
        track("knowledge_proactive_outcome_reviewed", {
          stageId: stage.id,
          answersReleased: stage.review?.answersReleased === true
        });
      });
    }
    section.append(copy, action);
    if (stage.reason) {
      const reason = document.createElement("p");
      reason.className = "knowledge-outcome-stage-reason";
      reason.textContent = stage.reason;
      section.appendChild(reason);
    }
    return section;
  }

  function proactiveOutcomeFigureNode(figure) {
    if((figure?.practice||/^assets\/assessment\/functions-limits-r(?:11|13|34|37)\//.test(figure?.src||'')) && typeof renderAssessmentFigure==='function'){
      const host=document.createElement('div');host.innerHTML=renderAssessmentFigure(figure);return host.firstElementChild;
    }
    if (!figure || !/^resources\/assessment\/v14-c3-r3\/[^/\\]+-r3\.svg$/u.test(figure.src || "")) {
      return null;
    }
    const node = document.createElement("figure");
    node.className = "knowledge-outcome-figure";
    const image = document.createElement("img");
    image.src = typeof assessmentFigureUrl === 'function' ? assessmentFigureUrl(figure) : figure.src;
    image.alt = String(figure.alt || "");
    image.width = 640;
    image.height = 300;
    image.loading = "lazy";
    node.appendChild(image);
    return node;
  }

  function proactiveOutcomeReviewNode(stage) {
    const review = stage?.review;
    const section = document.createElement("section");
    section.className = "knowledge-outcome-review";
    const heading = document.createElement("header");
    const copy = document.createElement("div");
    const label = document.createElement("strong");
    label.textContent = `${stage?.label || "独立测量"}作答回看`;
    const policy = document.createElement("small");
    const scoreComplete = review?.complete !== false && review?.complete !== 0
      && review?.score_complete !== false && review?.score_complete !== 0
      && review?.score != null && review.score !== "" && Number.isFinite(Number(review.score));
    policy.textContent = review?.unavailable
      ? review.reason
      : review?.answersReleased
      ? scoreComplete
        ? `已统一开放结果：${Number(review.score)}/${Number(review.maxScore || 0)} 题正确。`
        : "已统一开放逐题结果；本次未完整计分，请结合每题记录回看。"
      : "当前只显示你的作答；完成全部独立测量后统一开放对错和正确答案。";
    copy.append(label, policy);
    const back = document.createElement("button");
    back.type = "button";
    back.textContent = "返回任务列表";
    back.addEventListener("click", () => {
      proactiveOutcomeReviewStageId = "";
      renderProactiveOutcomes();
    });
    heading.append(copy, back);
    section.appendChild(heading);

    (review?.items || []).forEach((item, index) => {
      const article = document.createElement("article");
      article.className = "knowledge-outcome-review-item";
      const itemScored = typeof item.isCorrect === "boolean";
      if (review.answersReleased && itemScored) {
        article.classList.add(item.isCorrect ? "is-correct" : "is-incorrect");
      }
      const itemHeading = document.createElement("div");
      const number = document.createElement("span");
      number.textContent = `第 ${index + 1} 题`;
      const result = document.createElement("strong");
      result.textContent = review.answersReleased
        ? itemScored ? item.isCorrect ? "✓ 回答正确" : "需要复盘"
          : item.responseKind === "skipped" || item.response === "skip" ? "已跳过，未计分" : "暂未计分"
        : "作答已记录";
      if (review.answersReleased && item.isCorrect === true) result.className = 'answer-verdict-correct';
      itemHeading.append(number, result);
      const prompt = document.createElement("p");
      setQuestionMathContent(prompt, item.prompt || "");
      const options = document.createElement("div");
      options.className = "knowledge-outcome-review-options";
      (item.options || []).forEach((option) => {
        const row = document.createElement("div");
        row.className = "knowledge-outcome-review-option";
        const selected = option.value === item.response;
        const correct = review.answersReleased
          && option.value === item.correctOption;
        row.classList.toggle("is-selected", selected);
        row.classList.toggle("is-correct", correct);
        row.classList.toggle("is-wrong", selected && review.answersReleased && itemScored && !correct);
        const marker = document.createElement("span");
        marker.textContent = option.value === "__unknown__" ? "?" : option.value === '__skip__' ? '—' : String(option.value || "").toUpperCase();
        const text = document.createElement("span");
        setQuestionMathContent(text, option.label || "");
        const note = document.createElement("small");
        note.textContent = correct
          ? selected ? "你的选择 · 正确答案" : "正确答案"
          : selected ? "你的选择" : "";
        row.append(marker, text, note);
        options.appendChild(row);
      });
      article.append(itemHeading, prompt);
      const figure = proactiveOutcomeFigureNode(item.figure);
      if (figure) article.appendChild(figure);
      article.appendChild(options);
      section.appendChild(article);
    });
    return section;
  }

  function activeProactiveOutcomeNode(stage) {
    const section = document.createElement("section");
    section.className = "knowledge-outcome-active";
    const heading = document.createElement("header");
    const copy = document.createElement("div");
    const label = document.createElement("strong");
    label.textContent = stage.label || "独立测量";
    const purpose = document.createElement("small");
    purpose.textContent = stage.purpose || "";
    copy.append(label, purpose);
    const actions = document.createElement("div");
    actions.className = "knowledge-outcome-active-actions";
    const pause = document.createElement("button");
    pause.type = "button";
    pause.textContent = proactiveOutcomeWithdrawing
      ? "正在保存"
      : "暂时离开";
    pause.disabled = proactiveOutcomesSubmitting
      || proactiveOutcomeDraftSaving
      || proactiveOutcomeWithdrawing;
    pause.addEventListener("click", pauseProactiveOutcomeStage);
    actions.append(pause);
    heading.append(copy, actions);
    section.appendChild(heading);

    stage.items.forEach((item, index) => {
      const fieldset = document.createElement("fieldset");
      const legend = document.createElement("legend");
      setQuestionMathContent(legend, `${index + 1}. ${item.prompt || ""}`);
      fieldset.appendChild(legend);
      const figure = proactiveOutcomeFigureNode(item.figure);
      if (figure) fieldset.appendChild(figure);
      const explicitSkip=item.options.some(option=>option.value==='skip');
      item.options.filter(option=>option.value!=='__skip__').forEach((option,index) => {
        const labelNode = document.createElement("label");
        labelNode.classList.toggle("unknown-choice-option", option.value === "__unknown__");
        const input = document.createElement("input");
        input.type = "radio";
        input.name = `outcome-${stage.id}-${item.id}`;
        input.value = option.value;
        input.checked = proactiveOutcomeResponses[item.id] === option.value
          || (proactiveOutcomeResponses[item.id] === '__skip__' && option.value === 'skip');
        input.disabled = proactiveOutcomesSubmitting
          || proactiveOutcomeWithdrawing
          || proactiveOutcomeSkipConfirming;
        input.addEventListener("change", () => {
          proactiveOutcomeResponses = {
            ...proactiveOutcomeResponses,
            [item.id]: option.value
          };
          proactiveOutcomeStatus = "正在保存作答草稿。";
          renderProactiveOutcomes();
          saveProactiveOutcomeDraft();
        });
        const text = document.createElement("span");
        setQuestionMathContent(text, option.value === "__unknown__" ? "我不会" : option.value === 'skip' ? option.label : `${String.fromCharCode(65+index)}. ${option.label || ""}`);
        labelNode.append(input, text);
        fieldset.appendChild(labelNode);
      });
      const skip=document.createElement('button'),skipped=['skip','__skip__'].includes(proactiveOutcomeResponses[item.id]);
      skip.type='button';skip.className='quiz-omission-toggle';skip.textContent=skipped?'已暂不作答 · 返回作答':'暂不作答';
      skip.disabled=proactiveOutcomesSubmitting||proactiveOutcomeWithdrawing||proactiveOutcomeSkipConfirming;
      skip.onclick=()=>{proactiveOutcomeResponses={...proactiveOutcomeResponses};if(skipped)delete proactiveOutcomeResponses[item.id];else proactiveOutcomeResponses[item.id]='skip';proactiveOutcomeStatus='正在保存作答草稿。';renderProactiveOutcomes();saveProactiveOutcomeDraft();};
      if(!explicitSkip&&!item.allowBlankOnSubmit)fieldset.append(skip);
      section.appendChild(fieldset);
    });

    const submit = document.createElement("button");
    submit.type = "button";
    submit.className = "knowledge-outcome-submit";
    submit.textContent = proactiveOutcomesSubmitting
      ? "正在提交"
      : proactiveOutcomeDraftSaving
        ? "正在保存"
        : "提交本阶段";
    submit.disabled = proactiveOutcomesSubmitting
      || proactiveOutcomeDraftSaving
      || proactiveOutcomeWithdrawing
      || proactiveOutcomeSkipConfirming
      || stage.items.some((item) => !item.allowBlankOnSubmit && !proactiveOutcomeResponses[item.id]);
    submit.addEventListener("click", submitProactiveOutcomeStage);
    section.appendChild(submit);
    return section;
  }

  function renderProactiveOutcomes() {
    if (!els.outcomes) return;
    const outcomeHost=document.fullscreenElement||document.body;
    if(proactiveOutcomesOpen&&els.outcomes.parentElement!==outcomeHost)outcomeHost.append(els.outcomes);
    root.classList.toggle("has-outcomes-layer", proactiveOutcomesOpen);
    document.body?.classList.toggle(
      "knowledge-outcomes-open",
      proactiveOutcomesOpen
    );
    els.outcomes.hidden = !proactiveOutcomesOpen;
    if (!proactiveOutcomesOpen) return;
    const focused = els.outcomes.contains(document.activeElement) ? document.activeElement : null;
    const focusedName = focused?.getAttribute('name');
    const focusedValue = focused?.value;
    // Polling/draft updates replace the form. Restore its focus instead of
    // dropping keyboard users onto the dimmed lesson behind the measurement.
    window.requestAnimationFrame(() => {
      if (!proactiveOutcomesOpen || els.outcomes.hidden || els.outcomes.contains(document.activeElement)) return;
      const replacement = focusedName && [...els.outcomes.querySelectorAll('[name]')]
        .find(node => node.getAttribute('name') === focusedName && node.value === focusedValue && !node.disabled);
      (replacement || els.outcomesDialog)?.focus({ preventScroll: true });
    });
    const retentionOnly = Array.isArray(proactiveOutcomes?.stages)
      && proactiveOutcomes.stages.length === 1 && proactiveOutcomes.stages[0].id === "retention";
    els.outcomes.querySelector("#knowledge-outcomes-title").textContent = retentionOnly
      ? "保持测量" : "迁移与保持任务";
    els.outcomes.querySelector("[data-outcome-policy]").textContent = retentionOnly
      ? "作答期间暂停知点和路径建议。提交后可以回看作答和结果。"
      : "开始后会暂停知点和路径建议。提交后可回看自己的作答；全部阶段完成后统一显示对错、答案和总分。";
    els.outcomesClose.disabled = proactiveOutcomesSubmitting
      || proactiveOutcomeDraftSaving
      || proactiveOutcomeWithdrawing;
    els.outcomesClose.title = activeProactiveOutcomeSession()
      ? "保存草稿并暂时离开"
      : "关闭学习结果记录";
    els.outcomesStatus.textContent = proactiveOutcomeStatus;
    els.outcomesContent.replaceChildren();
    if (proactiveOutcomesLoading) {
      const loading = document.createElement("p");
      loading.className = "knowledge-outcomes-loading";
      loading.textContent = "正在读取测量阶段。";
      els.outcomesContent.appendChild(loading);
      return;
    }
    if (!proactiveOutcomes?.managed) {
      const unavailable = document.createElement("p");
      unavailable.className = "knowledge-outcomes-loading";
      unavailable.textContent = proactiveOutcomeStatus || "当前章节没有学习结果测量。";
      els.outcomesContent.appendChild(unavailable);
      return;
    }
    const activeStage = proactiveOutcomes.stages?.find(
      (stage) => (
        stage.id === proactiveOutcomeStageId
        && stage.status === "active"
        && Array.isArray(stage.items)
      )
    );
    if (activeStage) {
      els.outcomesContent.appendChild(
        activeProactiveOutcomeNode(activeStage)
      );
      return;
    }
    const reviewStage = proactiveOutcomes.stages?.find(
      (stage) => (
        stage.id === proactiveOutcomeReviewStageId
        && stage.status === "submitted"
        && stage.review
      )
    );
    if (reviewStage) {
      els.outcomesContent.appendChild(proactiveOutcomeReviewNode(reviewStage));
      return;
    }
    proactiveOutcomeReviewStageId = "";
    (proactiveOutcomes.stages || []).forEach((stage) => {
      els.outcomesContent.appendChild(proactiveOutcomeStageNode(stage));
    });
    if (!els.outcomesContent.childElementCount) {
      const unavailable = document.createElement("p");
      unavailable.className = "knowledge-outcomes-loading";
      unavailable.textContent = "当前没有可显示的测量阶段。";
      els.outcomesContent.appendChild(unavailable);
    }
  }

  function clearProactivePresentation() {
    proactiveDecisionRequest?.abort();
    proactiveDecisionRequest = null;
    proactiveDecision = null;
    proactiveCandidateId = "";
    resetProactiveJustification();
    render();
  }

  function retainInterruptedPresentation(meta=courseMeta()) {
    const current=Boolean(proactiveDecision?.serverIssued&&proactiveDecision.unitId===meta.unitId&&
      isSignedInNow()&&learningViewActive()&&!quizAssistantLocked(meta,false)&&!proactiveStudy.agentAssistanceBlocked);
    proactiveDecisionRequest?.abort();proactiveDecisionRequest=null;
    if(!current)return clearProactivePresentation();
    render();
  }

  /**
   * 哪些提示要问理由？
   *
   * 只认动作名，不依赖服务端字段是否传到客户端：
   *   - 9 个"给内容"的动作（澄清 / 线索 / 拆子目标 / 下一步 / 半成品 / 自解释…）
   *     都会把解释递到学生手上，正好是"为什么这一步是对的"该问的时候。
   *   - `switch_representation` 是纯换视角导航，问理由文不对题，明确排除；
   *     换表征的动机另有 representation-choice 探针在采。
   */
  const PROACTIVE_JUSTIFICATION_ACTIONS = new Set([
    "observe_change",
    "review_mistake",
    "self_explain",
    "ask_clarification",
    "elicit_self_explanation",
    "concept_hint",
    "decompose_subgoal",
    "next_step_hint",
    "partial_worked_example"
  ]);

  function proactiveJustificationRequired(suggestion) {
    if (!suggestion) return false;
    if(global.StudyEntry)return false;
    return PROACTIVE_JUSTIFICATION_ACTIONS.has(String(suggestion.action || ""));
  }

  function proactiveJustificationState(suggestion) {
    const candidateId = String(suggestion?.decisionId || suggestion?.id || "");
    if (!candidateId) return null;
    const key = `${noteOwnerKey()}|${exposureGeneration}|${suggestion.unitId || ""}|${candidateId}`;
    if (!proactiveJustificationDrafts.has(key)) {
      proactiveJustificationDrafts.set(key, { open: false, text: "" });
    }
    return proactiveJustificationDrafts.get(key);
  }

  /**
   * 理由输入控件的唯一实现。两个挂载点共用：
   *   1. 悬浮提示卡（els.proactiveJustifySlot）
   *   2. 对话流里的内联建议卡（proactiveInlineOfferNode）
   * 两处必须共用，否则两条路径的采集口径会不一致。
   */
  function proactiveJustificationForm(suggestion) {
    const form = document.createElement("form");
    form.className = "knowledge-proactive-justify";
    form.dataset.proactiveJustify = "";
    const label = document.createElement("label");
    label.textContent = "先说说你的想法：你觉得这一步为什么是对的？";
    const input = document.createElement("textarea");
    input.rows = 2;
    input.maxLength = 600;
    input.placeholder = "一句话就行；不想写也可以直接看提示。";
    input.dataset.proactiveJustifyInput = "";
    const justificationOwnerKey = syncProactiveExposureOwner();
    const justificationState = proactiveJustificationState(suggestion);
    input.value = justificationState?.text || "";
    input.addEventListener("input", () => {
      // Never copy a draft from a removed form into a different owner/candidate.
      if (currentProactiveExposure(suggestion, justificationOwnerKey) && justificationState) {
        justificationState.text = input.value.slice(0, 600);
      }
    });
    const footer = document.createElement("div");
    footer.className = "knowledge-proactive-justify-actions";
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "is-primary";
    submit.textContent = "看提示";
    const skip = document.createElement("button");
    skip.type = "button";
    skip.textContent = "跳过，直接看提示";
    skip.addEventListener("click", () => {
      submitProactiveJustification(suggestion, form, { skipped: true });
    });
    footer.append(submit, skip);
    const note = document.createElement("small");
    note.textContent = "理由只用来判断这份提示是否真的帮到你，不计成绩。";
    form.append(label, input, footer, note);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submitProactiveJustification(suggestion, form, { skipped: false });
    });
    return form;
  }

  function revealProactiveJustification(suggestion, form, actions) {
    const justificationState = proactiveJustificationState(suggestion);
    const firstPrompt = !justificationState?.open;
    if (justificationState) justificationState.open = true;
    proactiveJustificationOpen = true;
    if (actions) actions.hidden = true;
    form.hidden = false;
    const input = form.querySelector("[data-proactive-justify-input]");
    try {
      input?.focus({ preventScroll: true });
    } catch {
      input?.focus?.();
    }
    if (firstPrompt) track("knowledge_proactive_justification_prompted", {
      suggestionId: suggestion?.id,
      decisionId: suggestion?.decisionId || "",
      interventionId: suggestion?.interventionId || "",
      suggestionKind: suggestion?.kind || "",
      action: suggestion?.action || "",
      supportLevel: suggestion?.supportLevel || ""
    });
  }

  function submitProactiveJustification(suggestion, form, options = {}) {
    const input = form?.querySelector?.("[data-proactive-justify-input]");
    const text = String(input?.value || "").trim().slice(0, 600);
    if (form) form.hidden = true;
    track("knowledge_proactive_justification_submitted", {
      suggestionId: suggestion?.id,
      decisionId: suggestion?.decisionId || "",
      action: suggestion?.action || "",
      skipped: options.skipped === true,
      provided: text.length > 0,
      length: text.length
    });
    // justificationRequested 明确为 true：这一次确实问过理由，
    // 所以无论学生写没写，都该进 Hint Justification Rate 的分母。
    return acceptProactiveSuggestion({ justification: text, justificationRequested: true });
  }

  function openProactiveJustification(suggestion) {
    // 卡片在当前界面状态下展示不出来时返回 false，交给调用方降级执行，
    // 绝不让"问理由"变成卡住学生的死路。
    if (!proactiveSuggestionVisible(suggestion)) return false;
    proactiveJustificationOpen = true;
    renderProactiveSuggestion();
    return true;
  }

  function resetProactiveJustification() {
    proactiveJustificationOpen = false;
    proactiveJustifyBuiltFor = "";
    proactiveJustificationDrafts.clear();
    if (els.proactiveJustifySlot) {
      els.proactiveJustifySlot.replaceChildren();
      els.proactiveJustifySlot.hidden = true;
    }
    if (els.proactiveActions) els.proactiveActions.hidden = false;
  }

  async function loadProactiveStudy(meta = courseMeta(), options = {}) {
    const participantId = isSignedInNow()
      ? String(state?.participant?.participantId || "")
      : "";
    const key = `${participantId}|${meta.chapterId}`;
    const token = state?.authToken || '', generation = exposureGeneration;
    if (!participantId || !meta.chapterId) {
      clearTimeout(proactiveStudyRetryTimer); proactiveStudyRetryTimer=null;
      proactiveStudyRetry=null; proactiveStudyInFlight=null;
      proactiveStudyRequestId += 1;
      proactiveStudyKey = "";
      proactiveStudy = {
        ...proactiveStudy,
        loaded: false,
        managed: false,
        candidateCollectionEnabled: false,
        assignment: null,
        participation: {
          mode: "implicit-pilot",
          status: "not_enrolled",
          enrolled: false,
          withdrawn: false
        },
        studentPreference: "standard",
        deferredReviews: [],
        policyStates: []
      };
      clearProactivePresentation();
      return proactiveStudy;
    }
    if (options.force !== true && proactiveStudyKey === key && proactiveStudy.loaded) {
      return proactiveStudy;
    }

    if(proactiveStudyInFlight?.key===key&&proactiveStudyInFlight.token===token&&proactiveStudyInFlight.generation===generation){
      const pending=proactiveStudyInFlight;
      if(options.force!==true)return pending.promise;
      // A write may have completed while this earlier read was in flight. A
      // forced refresh must read again after it, otherwise starting a check can
      // succeed on the server but leave the learner looking at the old actions.
      pending.refreshPromise ||= pending.promise.then(()=>{
        if(token!==state.authToken||generation!==exposureGeneration)return proactiveStudy;
        return loadProactiveStudy(courseMeta(),{...options,force:true});
      });
      return pending.refreshPromise;
    }
    if(proactiveStudyRetry?.key===key&&proactiveStudyRetry.token===token&&proactiveStudyRetry.generation===generation&&Date.now()<proactiveStudyRetry.until)return proactiveStudy;
    const flight={key,token,generation,promise:null};proactiveStudyInFlight=flight;
    flight.promise=(async()=>{

    const requestId = ++proactiveStudyRequestId;
    const reviewRevision = deferredReviewRevision;
    const unitContext = meta.unitId && (meta.quizSubmitted || meta.unitType === 'knowledge')
      ? `&unitId=${encodeURIComponent(meta.unitId)}` : '';
    try {
      const response = await fetch(
        `api/learning/proactive/state?chapterId=${encodeURIComponent(meta.chapterId)}${unitContext}`,
        {
          headers: { Authorization: `Bearer ${state.authToken}` }
        }
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        const error=new Error(payload.message || "主动学习状态暂时不可用。");
        const retry=response.headers?.get?.('Retry-After');
        const seconds=Number(retry), delay=retry!==null&&Number.isFinite(seconds)?seconds*1000:Date.parse(retry)-Date.now();
        error.retryMs=response.status===429?Math.min(2147483647,Math.max(1000,Number.isFinite(delay)?delay:30000)):0;
        throw error;
      }
      if (requestId !== proactiveStudyRequestId || token!==state.authToken || generation!==exposureGeneration || key !== `${String(
        state?.participant?.participantId || ""
      )}|${courseMeta().chapterId}`) {
        return proactiveStudy;
      }
      proactiveStudyKey = key;
      clearTimeout(proactiveStudyRetryTimer);proactiveStudyRetryTimer=null;proactiveStudyRetry=null;
      const data = payload.data || {};
      if(reviewRevision!==deferredReviewRevision)delete data.deferredReviews;
      applyProactiveStudy(data, courseMeta());
      if (proactiveStudy.assignment && proactiveStudyManaged(meta)) {
        await loadProactiveOutcomes({
          force: options.force === true,
          restoreActive: true
        });
      } else {
        resetProactiveOutcomes({ close: true, clearData: true });
      }
      renderUnit();
      if (!proactiveCollectionEnabled(meta)) {
        proactiveCoach?.reset?.();
        clearProactivePresentation();
      } else {
        // A status refresh after submission must not erase its pending outcome.
        syncProactiveUnit(courseMeta());
        considerProactiveSuggestion();
      }
      return proactiveStudy;
    } catch (error) {
      if (requestId !== proactiveStudyRequestId || token!==state.authToken || generation!==exposureGeneration) return proactiveStudy;
      const attempts=proactiveStudyRetry?.key===key?proactiveStudyRetry.attempts+1:1;
      const wait=error.retryMs||Math.min(30000,1000*2**Math.min(5,attempts-1));
      proactiveStudyRetry={key,token,generation,attempts,until:Date.now()+wait};
      clearTimeout(proactiveStudyRetryTimer);
      proactiveStudyRetryTimer=setTimeout(()=>{
        if(participantId===state?.participant?.participantId&&token===state.authToken&&generation===exposureGeneration)loadProactiveStudy(courseMeta()).catch(()=>{});
      },wait);
      proactiveStudyKey = key;
      proactiveStudy = {
        ...proactiveStudy,
        loaded: false,
        managed: meta.chapterId === PROACTIVE_STUDY_CHAPTER_ID,
        candidateCollectionEnabled: false,
        // 失败只暂停新的主动授权，已保存的反馈与进度仍保留。
        unavailable: error.message
      };
      retainInterruptedPresentation();
      track("knowledge_proactive_state_unavailable", {
        chapterId: meta.chapterId,
        reason: error.message || "request_failed"
      });
      return proactiveStudy;
    }
    finally {if(proactiveStudyInFlight===flight)proactiveStudyInFlight=null;}
    })();return flight.promise;
  }

  function serverAuthorizedProactiveDecision(payload = {}, meta = courseMeta()) {
    const study = payload.study || {};
    return Boolean(
      proactiveStudyManaged(meta)
      && payload.decisionId
      && payload.interventionId
      && study.mode === "active"
      && study.deliveryDecision === "intervene"
    );
  }

  function queueProactiveResolution(suggestion, resolution, options = {}) {
    const decisionId = String(suggestion?.decisionId || "");
    if (
      !decisionId
      || !["shown", "accepted", "dismissed", "ignored", "snoozed", "cue_closed"].includes(resolution)
    ) {
      return Promise.resolve(null);
    }
    const participantId = String(state?.participant?.participantId || "");
    const token = String(state?.authToken || "");
    const requestGeneration = exposureGeneration;
    proactiveResolutionChain = proactiveResolutionChain
      .then(async () => {
        if (
          !token
          || participantId !== String(state?.participant?.participantId || "")
          || token !== String(state?.authToken || "")
          || requestGeneration !== exposureGeneration
        ) return null;
        const response = await fetch(
          `api/learning/proactive/${encodeURIComponent(decisionId)}/resolution`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
              resolution,
              // 学生的理由说明（可选）。用于 Hint Justification Rate —— 防 gaming 的
              // 关键指标：只统计"接受且说明了理由"的提示，否则一路点接受就能刷过检查题。
              justification: String(options.justification || "").slice(0, 600),
              // 这一次到底有没有把"说理由"摆到学生面前。分母靠它才准。
              justificationRequested: options.justificationRequested === true,
              ...(resolution === "shown" ? {
                exposureSource: options.exposureSource || "",
                qualifiedVisible: options.qualifiedVisible === true,
                fraction: Number(options.fraction) || 0,
                visibleDurationMs: Number(options.visibleDurationMs) || 0,
                minimumFraction: Number(options.minimumFraction) || 0,
                minimumDurationMs: Number(options.minimumDurationMs) || 0
              } : {})
            }),
            keepalive: resolution === "ignored"
          }
        );
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload.ok === false) {
          const error = new Error(payload.message || "主动建议状态同步失败。");
          error.code = payload.code || "";
          throw error;
        }
        if (participantId !== String(state?.participant?.participantId || "")
          || token !== String(state?.authToken || "")
          || requestGeneration !== exposureGeneration) return null;
        if (payload.data?.policyState
          && payload.data.policyState.scopeKey === proactiveScopeKey(courseMeta())) {
          const next = payload.data.policyState;
          applyProactiveStudy({ ...proactiveStudy, policyState: next });
          renderMessages();
        }
        return payload.data || null;
      })
      .catch((error) => {
        if (participantId !== String(state?.participant?.participantId || "")
          || token !== String(state?.authToken || "")
          || requestGeneration !== exposureGeneration) return null;
        track("knowledge_proactive_resolution_failed", {
          decisionId,
          interventionId: suggestion?.interventionId || "",
          resolution,
          reason: error.code || error.message || "request_failed"
        });
        return options.requireReceipt ? {errorCode:error.code||"",message:error.message} : null;
      });
    return proactiveResolutionChain;
  }

  function receiveDeferredReviews(items, reviewId) {
    if(!Array.isArray(items))return;
    const updated=items.find(item=>item.id===reviewId);
    deferredReviewRevision++;
    proactiveStudy.deferredReviews=[
      ...(updated?[updated]:[]),
      ...(proactiveStudy.deferredReviews||[]).filter(item=>item.id!==reviewId)
    ].sort((a,b)=>String(b.savedAt).localeCompare(String(a.savedAt)));
    scheduleDesignSpaceSync();
  }

  function persistLauncherPlacement() {
    try {
      localStorage.setItem(LAUNCHER_STORAGE_KEY, JSON.stringify(launcherPlacement));
    } catch {}
  }

  function persistPanelPosition() {
    try {
      if (panelPosition) {
        localStorage.setItem(PANEL_STORAGE_KEY, JSON.stringify(panelPosition));
      } else {
        localStorage.removeItem(PANEL_STORAGE_KEY);
      }
    } catch {}
  }

  function applyLauncherPlacement() {
    launcherPlacement = Core.normalizeLauncherPlacement(launcherPlacement);
    const viewportHeight = Math.max(window.innerHeight || 0, 320);
    const minTop = 70;
    const maxTop = Math.max(minTop, viewportHeight - 70);
    const top = Math.min(maxTop, Math.max(minTop, launcherPlacement.topRatio * viewportHeight));
    root.style.setProperty("--knowledge-launcher-top", `${Math.round(top)}px`);
    root.classList.toggle("is-launcher-left", launcherPlacement.side === "left");
    renderLauncherAvailability();
    applyFloatingCompanionPlacement();
  }

  function panelIsDesktop() {
    return global.innerWidth > 760;
  }

  function defaultPanelPosition() {
    const width = els.panel.offsetWidth || 408;
    return {
      left: Math.max(12, (global.innerWidth || width + 24) - width - 14),
      top: 76
    };
  }

  function clampPanelPosition(value = {}) {
    const fallback = defaultPanelPosition();
    const width = els.panel.offsetWidth || 408;
    const height = els.panel.offsetHeight || Math.min(720, Math.max(480, global.innerHeight - 104));
    const margin = 12;
    const minTop = 70;
    const maxLeft = Math.max(margin, global.innerWidth - width - margin);
    const maxTop = Math.max(minTop, global.innerHeight - height - margin);
    const left = Number(value.left);
    const top = Number(value.top);
    return {
      left: Math.round(Math.min(maxLeft, Math.max(margin, Number.isFinite(left) ? left : fallback.left))),
      top: Math.round(Math.min(maxTop, Math.max(minTop, Number.isFinite(top) ? top : fallback.top)))
    };
  }

  function applyPanelPosition() {
    if (!panelIsDesktop() || root.closest(".workspace-chat-pane")) {
      els.panel.style.removeProperty("left");
      els.panel.style.removeProperty("top");
      els.panel.style.removeProperty("right");
      els.panel.style.removeProperty("bottom");
      return;
    }
    const appliedPosition = clampPanelPosition(panelPosition || defaultPanelPosition());
    if (panelPosition) panelPosition = appliedPosition;
    els.panel.style.left = `${appliedPosition.left}px`;
    els.panel.style.top = `${appliedPosition.top}px`;
    els.panel.style.right = "auto";
    els.panel.style.bottom = "auto";
  }

  function setupPanelDrag() {
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let originLeft = 0;
    let originTop = 0;
    let moved = false;

    els.panelDragbar.addEventListener("pointerdown", (event) => {
      if (!panelIsDesktop() || (event.pointerType === "mouse" && event.button !== 0)) return;
      const rect = els.panel.getBoundingClientRect();
      pointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      originLeft = rect.left;
      originTop = rect.top;
      moved = false;
      root.classList.add("is-panel-dragging");
      els.panelDragbar.setPointerCapture?.(pointerId);
      event.preventDefault();
    });
    els.panelDragbar.addEventListener("pointermove", (event) => {
      if (pointerId !== event.pointerId) return;
      const deltaX = event.clientX - startX;
      const deltaY = event.clientY - startY;
      if (!moved && Math.hypot(deltaX, deltaY) < 3) return;
      moved = true;
      panelPosition = clampPanelPosition({
        left: originLeft + deltaX,
        top: originTop + deltaY
      });
      applyPanelPosition();
      event.preventDefault();
    });
    const finish = (event) => {
      if (pointerId !== event.pointerId) return;
      if (moved) {
        persistPanelPosition();
        track("knowledge_panel_moved", panelPosition || {});
      }
      root.classList.remove("is-panel-dragging");
      try {
        els.panelDragbar.releasePointerCapture?.(pointerId);
      } catch {}
      pointerId = null;
      moved = false;
    };
    els.panelDragbar.addEventListener("pointerup", finish);
    els.panelDragbar.addEventListener("pointercancel", finish);
    els.panelDragbar.addEventListener("dblclick", () => {
      panelPosition = null;
      applyPanelPosition();
      persistPanelPosition();
      track("knowledge_panel_position_reset");
    });
    els.panelDragbar.addEventListener("keydown", (event) => {
      if (!panelIsDesktop() || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      const step = event.shiftKey ? 64 : 24;
      const delta = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step]
      }[event.key];
      const origin = panelPosition || defaultPanelPosition();
      panelPosition = clampPanelPosition({
        left: origin.left + delta[0],
        top: origin.top + delta[1]
      });
      applyPanelPosition();
      persistPanelPosition();
      event.preventDefault();
    });
  }

  function setupLauncherDrag() {
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let dragged = false;

    els.launcher.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      dragged = false;
      els.launcher.setPointerCapture?.(pointerId);
    });
    els.launcher.addEventListener("pointermove", (event) => {
      if (pointerId !== event.pointerId) return;
      const distance = Math.hypot(event.clientX - startX, event.clientY - startY);
      if (!dragged && distance < 6) return;
      dragged = true;
      event.preventDefault();
      root.classList.add("is-launcher-dragging");
      launcherPlacement = Core.normalizeLauncherPlacement({
        ...launcherPlacement,
        side: event.clientX < window.innerWidth / 2 ? "left" : "right",
        topRatio: event.clientY / Math.max(window.innerHeight, 1)
      });
      applyLauncherPlacement();
    });
    const finish = (event) => {
      if (pointerId !== event.pointerId) return;
      if (dragged) {
        suppressLauncherClickUntil = performance.now() + 360;
        persistLauncherPlacement();
        track("knowledge_launcher_moved", {
          side: launcherPlacement.side,
          topRatio: launcherPlacement.topRatio
        });
      }
      root.classList.remove("is-launcher-dragging");
      try {
        els.launcher.releasePointerCapture?.(pointerId);
      } catch {}
      pointerId = null;
      dragged = false;
    };
    els.launcher.addEventListener("pointerup", finish);
    els.launcher.addEventListener("pointercancel", finish);
  }

  function currentSceneLabel(meta = courseMeta()) {
    return Core.friendlySceneLabel({
      resourceTitle: meta.resourceTitle,
      unitLabel: meta.unitLabel,
      sceneType: meta.sceneType
    });
  }

  function interactionSceneCopy(meta = courseMeta()) {
    const unit = meta.knowledgePointLabel || meta.unitLabel || "当前知识点";
    const scene = currentSceneLabel(meta);
    if (!scene || scene === "当前课件" || scene === unit) return `在「${unit}」中`;
    return `在「${unit}」的${scene}场景中`;
  }

  function setStatus(message = "", tone = "") {
    els.status.textContent = message || "";
    els.status.dataset.tone = tone;
  }

  function composerFocusTarget() {
    const hasPrecisePointer = global.innerWidth > 760
      && global.matchMedia?.("(hover: hover) and (pointer: fine)")?.matches;
    return hasPrecisePointer ? els.input : els.panel;
  }

  function notePendingOperations(ownerKey = noteOwnerKey()) {
    try {
      const parsed = JSON.parse(localStorage.getItem(`${NOTE_PENDING_STORAGE_PREFIX}${ownerKey}`) || "{}");
      return {
        upsertIds: Array.from(new Set(Array.isArray(parsed.upsertIds) ? parsed.upsertIds : []))
          .map((id) => String(id || "").slice(0, 180))
          .filter(Boolean),
        deletedIds: Array.from(new Set(Array.isArray(parsed.deletedIds) ? parsed.deletedIds : []))
          .map((id) => String(id || "").slice(0, 180))
          .filter(Boolean)
      };
    } catch {
      return { upsertIds: [], deletedIds: [] };
    }
  }

  function saveNotePendingOperations(operations, ownerKey = noteOwnerKey()) {
    const key = `${NOTE_PENDING_STORAGE_PREFIX}${ownerKey}`;
    if (!operations.upsertIds.length && !operations.deletedIds.length) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(key, JSON.stringify(operations));
  }

  function markNotePending(noteId, action, ownerKey = noteOwnerKey()) {
    const operations = notePendingOperations(ownerKey);
    const id = String(noteId || "");
    operations.upsertIds = operations.upsertIds.filter((item) => item !== id);
    operations.deletedIds = operations.deletedIds.filter((item) => item !== id);
    if (action === "delete") operations.deletedIds.push(id);
    else operations.upsertIds.push(id);
    saveNotePendingOperations(operations, ownerKey);
  }

  function clearNotePending(noteId, ownerKey = noteOwnerKey()) {
    const operations = notePendingOperations(ownerKey);
    operations.upsertIds = operations.upsertIds.filter((item) => item !== noteId);
    operations.deletedIds = operations.deletedIds.filter((item) => item !== noteId);
    saveNotePendingOperations(operations, ownerKey);
  }

  function syncProactiveUnit(meta = courseMeta(), options = {}) {
    if (!proactiveCoach || !meta.unitId || !proactiveCollectionEnabled(meta)) return;
    const current = proactiveCoach.getCurrentUnit();
    const sceneType = meta.learningSurface === 'slide' ? 'slide' : meta.sceneType;
    if (current?.unitId === meta.unitId && options.force !== true) {
      if (current.sceneType !== sceneType) proactiveCoach.consume({eventType:'knowledge_scene_select',unitId:meta.unitId,sceneType,data:{}},Date.now());
      return;
    }
    proactiveCoach.consume({
      eventType: "unit_enter",
      unitId: meta.unitId,
      unitLabel: meta.knowledgePointLabel || meta.unitLabel,
      unitType: meta.unitType,
      sceneType,
      data: {}
    }, Date.now());
  }

  function learningViewActive() {
    const activeView = document.querySelector(".view.active");
    return !activeView || activeView.id === "learn-view";
  }

  function syncFullscreenHost() {
    const fullscreenHost = document.fullscreenElement;
    if (fullscreenHost) {
      if (!fullscreenHost.contains(root) && !root.contains(fullscreenHost)) {
        fullscreenHost.appendChild(root);
      }
      root.classList.add("is-fullscreen-hosted");
      applyPanelPosition();
      return;
    }

    root.classList.remove("is-fullscreen-hosted");
    if (!fullscreenHomeParent?.isConnected) return;
    const restoreBefore = fullscreenHomeNextSibling?.parentNode === fullscreenHomeParent
      ? fullscreenHomeNextSibling
      : null;
    if (root.parentNode !== fullscreenHomeParent) {
      fullscreenHomeParent.insertBefore(root, restoreBefore);
    }
    applyPanelPosition();
  }

  function proactiveSuggestionVisible(suggestion, meta = courseMeta()) {
    return Boolean(
      suggestion
      && suggestion.unitId === meta.unitId
      && (!suggestion.sceneType||suggestion.sceneType===(meta.sceneType||'slide'))
      && meta.supported
      && meta.taskReady !== false
      && isSignedInNow()
      && !quizAssistantLocked(meta)
      && !isOpen
      && !global.OperationGuide?.active
      && !root.closest("[hidden]")
      && !root.closest(".workspace-chat-pane.is-tool-inactive")
      && !root.closest(".core-learning-workspace.tools-collapsed")
      && (!root.closest(".core-learning-workspace") || global.innerWidth > 900
        || root.closest(".core-learning-workspace").dataset.workspacePane === "assistant")
      && !document.hidden
      && learningViewActive()
      && (
        !proactiveStudyManaged(meta)
        || suggestion.serverIssued === true
      )
    );
  }

  function syncProactiveExposureOwner() {
    const nextOwnerKey = isSignedInNow()
      ? `${String(state?.participant?.participantId || "")}|${exposureGeneration}` : "";
    if (nextOwnerKey !== exposureOwnerKey) {
      exposureOwnerKey = nextOwnerKey;
      presentedSuggestionIds.clear();
      recordedPromptExposures.clear();
      proactiveJustificationDrafts.clear();
      proactiveJustificationOpen = false;
      proactiveExposureMonitor?.clear({ forget: true });
      answerExposureMonitor?.clear({ forget: true });
      promptExposureMonitor?.clear({ forget: true });
    }
    return nextOwnerKey;
  }

  function currentProactiveExposure(suggestion, ownerKey) {
    const snapshot = designSpaceSnapshot();
    const candidateId = suggestion?.decisionId || suggestion?.id;
    return Boolean(candidateId && ownerKey && ownerKey === syncProactiveExposureOwner()
      && snapshot.signedIn && snapshot.active && !snapshot.locked
      && snapshot.offer && (snapshot.offer.decisionId || snapshot.offer.id) === candidateId
      && suggestion.unitId === snapshot.unitId);
  }

  function observeProactiveOffer(element, suggestion, presentation = {}) {
    const ownerKey = syncProactiveExposureOwner();
    const candidateId = suggestion?.decisionId || suggestion?.id;
    if (!ownerKey || !candidateId || !element) return;
    proactiveExposureMonitor?.watch(element, {
      key: `${ownerKey}|${suggestion.unitId}|${candidateId}|offer`,
      valid: () => currentProactiveExposure(suggestion, ownerKey),
      metadata: { suggestion, ownerKey, ...supportView, ...presentation, exposureKind: "offer" }
    });
    const body=element.querySelector('.knowledge-proactive-inline-offer-detail') || (element===els.proactive?els.proactiveBody:null);
    if(body&&suggestion.action!=='review_mistake')proactiveExposureMonitor?.watch(body,{
      key:`${ownerKey}|${suggestion.unitId}|${candidateId}|content`,
      valid:()=>currentProactiveExposure(suggestion,ownerKey),
      metadata:{suggestion,ownerKey,...supportView,...presentation,exposureKind:"support_content"}
    });
  }

  function activePromptDecision(prompt){
    if(!prompt?.interventionId)return '';
    if(prompt.decisionId)return prompt.decisionId;
    const life=proactiveScopeState()?.lifecycle;
    return life?.activeInterventionId===prompt.interventionId?life.activeDecisionId||'':'';
  }
  function recordPromptExposure(prompt,receipt={}){
    const current=designSpaceSnapshot(),decisionId=activePromptDecision(prompt);
    if(!decisionId||current.locked||!current.active||current.check||current.prompt?.id!==prompt.id||document.hidden)return;
    if(!(receipt.fraction>=.5&&receipt.fraction<=1&&receipt.visibleDurationMs>=1000))return;
    const key=syncProactiveExposureOwner()+'|'+decisionId;
    if(recordedPromptExposures.has(key))return;
    recordedPromptExposures.add(key);
    track('proactive_surface_visible',{decisionId,scopeKey:current.scopeKey,placement:receipt.placement||supportView.placement,
      modality:supportView.modality,qualifiedVisible:true,exposureKind:'support_content',exposureSource:'qualified_visible',
      fraction:receipt.fraction,visibleDurationMs:receipt.visibleDurationMs,minimumFraction:.5,minimumDurationMs:1000});
  }

  function markProactiveSuggestionShown(suggestion, receipt = {}) {
    const ownerKey = receipt.ownerKey || syncProactiveExposureOwner();
    if (!currentProactiveExposure(suggestion, ownerKey)) return false;
    const presentationId = suggestion.decisionId || suggestion.id;
    const qualifiedVisible = receipt.exposureSource === "qualified_visible";
    const exposureSource = qualifiedVisible ? "qualified_visible" : "explicit_interaction";
    if (qualifiedVisible) {
      track("proactive_surface_visible", {
        placement: receipt.placement || supportView.placement,
        modality: receipt.modality || supportView.modality,
        decisionId: suggestion.decisionId || "", scopeKey: proactiveScopeKey(),
        fraction: receipt.fraction, visibleDurationMs: receipt.visibleDurationMs,
        minimumFraction: receipt.minimumFraction, minimumDurationMs: receipt.minimumDurationMs,
        exposureSource, qualifiedVisible: true, exposureKind:receipt.exposureKind||"offer"
      });
    } else {
      track("knowledge_proactive_suggestion_interacted", {
        decisionId: suggestion.decisionId || "", suggestionId: suggestion.id,
        interaction: receipt.interaction || "offer_control", exposureSource, qualifiedVisible: false
      });
    }
    if (presentedSuggestionIds.has(presentationId)) return true;
    presentedSuggestionIds.add(presentationId);
    if (suggestion.serverIssued) {
      queueProactiveResolution(suggestion, "shown", { exposureSource, qualifiedVisible,
        fraction: receipt.fraction, visibleDurationMs: receipt.visibleDurationMs, minimumFraction: receipt.minimumFraction,
        minimumDurationMs: receipt.minimumDurationMs });
    }
    track("knowledge_proactive_suggestion_shown", {
      suggestionId: suggestion.id,
      decisionId: suggestion.decisionId || "",
      interventionId: suggestion.interventionId || "",
      suggestionKind: suggestion.kind,
      action: suggestion.action || "",
      errorFocus: suggestion.errorFocus || "",
      invitation: proactiveOfferNeedsConfirmation(suggestion),
      why: suggestion.why || "",
      confidence: suggestion.confidence,
      unitId: suggestion.unitId,
      createdAt: suggestion.createdAt || "",
      shownAt: new Date().toISOString(),
      exposureSource, qualifiedVisible
    });
    return true;
  }

  function proactiveOfferNeedsConfirmation(suggestion) {
    return suggestion.followupConfirmationRequired
      || suggestion.authority?.level === 'A1'
      || suggestion.authority?.level === 'A4';
  }

  function renderProactiveSuggestion() {
    if (proactiveDecision) proactiveCoach?.markPresented?.(proactiveDecision.id);
    scheduleDesignSpaceSync();
    const suggestion = proactiveDecision;
    const visible = !supportSurfaceOwnsContent() && proactiveSuggestionVisible(suggestion);
    els.proactive.hidden = !visible;
    root.classList.toggle("has-proactive-nudge", visible);
    global.dispatchEvent(new CustomEvent("cq:workspace-support-change"));
    syncProactiveExposureOwner();
    if (!visible) {
      proactiveExposureMonitor?.unwatch(els.proactive);
      return;
    }
    els.proactiveEyebrow.textContent = suggestion.eyebrow || "知点留意到";
    const confirmFirst = proactiveOfferNeedsConfirmation(suggestion);
    els.proactiveTitle.textContent = confirmFirst ? '需要知点帮你看一下吗？' : suggestion.title || "这里可能值得停一下";
    els.proactiveBody.textContent = suggestion.followupConfirmationRequired
      ? '这次检查结果已保存。是否继续一次补充帮助，由你选择。'
      : confirmFirst ? '' : suggestion.body || "先找一个观察点，再决定是否展开解释。";
    els.proactiveBody.hidden = !els.proactiveBody.textContent;
    els.proactiveAccept.textContent = suggestion.followupConfirmationRequired?'我还需要，再帮一次':confirmFirst?'看看知点的提示':suggestion.actionLabel || "带我看看";
    const directCue=suggestion.authority?.level==='A2'&&!suggestion.followupConfirmationRequired&&suggestion.action!=='switch_representation';
    els.proactiveSnooze.textContent = suggestion.followupConfirmationRequired||!suggestion.serverIssued?'我先自己试':directCue?'结束本轮帮助':'加入待复盘';
    els.proactiveDecline.hidden = !confirmFirst || suggestion.followupConfirmationRequired || directCue || !suggestion.serverIssued;
    const options = suggestion.learnerOptions || {};
    els.proactiveAlternative.hidden = options.canRequestAlternative !== true;
    els.proactiveMute.hidden = options.canMuteScope !== true;
    [
      els.proactiveAccept,
      els.proactiveSnooze,
      els.proactiveDecline,
      els.proactiveAlternative,
      els.proactiveMute
    ].forEach((button) => {
      button.disabled = proactiveChoiceSaving;
    });
    // 理由输入：需要理由的提示被展开时，主操作行让位给输入框；
    // 次级操作行（换一种帮助 / 本节免打扰）始终保留，学生任何时候都有退路。
    const justifyOpen = proactiveJustificationOpen && proactiveJustificationRequired(suggestion);
    const justifyKey = String(suggestion.decisionId || suggestion.id || "");
    if (els.proactiveJustifySlot) {
      if (!justifyOpen) {
        if (proactiveJustifyBuiltFor) {
          els.proactiveJustifySlot.replaceChildren();
          proactiveJustifyBuiltFor = "";
        }
        els.proactiveJustifySlot.hidden = true;
      } else if (proactiveJustifyBuiltFor !== justifyKey) {
        // 同一个提示只建一次，避免重渲染清掉学生已经打进去的字。
        proactiveJustifyBuiltFor = justifyKey;
        els.proactiveJustifySlot.replaceChildren(proactiveJustificationForm(suggestion));
        els.proactiveJustifySlot.hidden = false;
        revealProactiveJustification(
          suggestion,
          els.proactiveJustifySlot.firstElementChild,
          els.proactiveActions
        );
      }
    }
    observeProactiveOffer(els.proactive, suggestion, { placement: "sidebar", modality: "tip" });
  }

  function proactiveSceneForScope(scopeKey = "", fallback = "") {
    const unit = typeof getUnit === "function" ? getUnit(scopeKey) : null;
    if (!unit || unit.type !== "knowledge") return String(fallback || "");
    return typeof selectedKnowledgeSceneType === "function"
      ? (typeof effectiveKnowledgeSceneType==='function'?effectiveKnowledgeSceneType(unit):selectedKnowledgeSceneType(unit)) || String(fallback || "")
      : state?.selectedKnowledgeScenes?.[scopeKey] || String(fallback || "");
  }

  async function requestProactiveAlternative() {
    const source = proactiveDecision;
    const meta = courseMeta();
    const targetUnitId = proactiveScopeKey(meta);
    if (
      proactiveChoiceSaving
      || !source?.serverIssued
      || !source.decisionId
      || source.learnerOptions?.canRequestAlternative !== true
      || !targetUnitId
    ) return false;

    proactiveChoiceSaving = true;
    render();
    try {
      markProactiveSuggestionShown(source, { interaction: "request_alternative" });
      await proactiveResolutionChain;
      const currentSceneType = proactiveSceneForScope(
        targetUnitId,
        meta.sceneType
      );
      const response = await fetch("api/learning/assistant/intervention", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.authToken}`
        },
        body: JSON.stringify({
          chapterId: meta.chapterId,
          unitId: targetUnitId,
          sceneType: currentSceneType,
          signal: {
            kind: "student_requested_alternative",
            sourceDecisionId: source.decisionId
          },
          contextRef: {
            kind: "unit",
            scope: "lesson",
            chapterId: meta.chapterId,
            unitId: targetUnitId,
            knowledgePointId: targetUnitId
          }
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        const error = new Error(payload.message || "暂时没有可用的替代帮助。");
        error.code = payload.code || "";
        throw error;
      }
      if (payload.study) {
        applyProactiveStudy({
          ...payload.study,
          managed: true,
          candidateCollectionEnabled: payload.study.mode !== "off"
        }, meta);
      }
      const decision = payload.decision || {};
      proactiveCoach?.resolve?.("alternative-requested", Date.now());
      resetProactiveJustification();
      if (
        !decision.intervene
        || decision.action !== "switch_representation"
        || !serverAuthorizedProactiveDecision(payload, meta)
      ) {
        proactiveDecision = null;
        proactiveCandidateId = "";
        setStatus("这次没有可用的替代表征，你仍可继续当前学习或主动提问。", "");
        render();
        return true;
      }
      proactiveDecision = {
        ...decision,
        id: `alternative:${payload.decisionId}`,
        decisionId: payload.decisionId || "",
        kind: "student_requested_alternative",
        unitId: meta.unitId,
        targetUnitId: decision.targetUnitId || targetUnitId,
        createdAt: new Date().toISOString(),
        interventionId: payload.interventionId || "",
        serverIssued: true
      };
      proactiveCandidateId = proactiveDecision.id;
      track("knowledge_proactive_alternative_offered", {
        sourceDecisionId: source.decisionId,
        decisionId: payload.decisionId || "",
        interventionId: payload.interventionId || "",
        targetUnitId: proactiveDecision.targetUnitId,
        targetSceneType: proactiveDecision.targetSceneType || ""
      });
      render();
      return true;
    } catch (error) {
      proactiveDecision = null;
      proactiveCandidateId = "";
      await loadProactiveStudy(meta, { force: true });
      setStatus(error.message || "暂时没有可用的替代帮助。", "warning");
      track("knowledge_proactive_alternative_failed", {
        sourceDecisionId: source.decisionId,
        reason: error.code || error.message || "request_failed"
      });
      render();
      return false;
    } finally {
      proactiveChoiceSaving = false;
      render();
    }
  }

  function announceProactiveSnooze(items, reviewId) {
    if (!items?.some(item => item.id === reviewId)) return;
    const message = '已存入待复盘，稍后可回到原处。';
    setStatus(message);
    global.LearningWorkspace?.announceSupportAction(message, { deferredReview: true });
  }

  function snoozeProactiveSuggestion() {
    return resolveHelpChoice('snooze', 'snoozed');
  }

  function executeProactiveAction(suggestion) {
    const meta = courseMeta();
    const allowedActions = [
      "observe_change",
      "review_mistake",
      "self_explain",
      "ask_clarification",
      "elicit_self_explanation",
      "concept_hint",
      "decompose_subgoal",
      "next_step_hint",
      "partial_worked_example",
      "switch_representation"
    ];
    const studentReplyActions = new Set([
      "ask_clarification",
      "review_mistake",
      "elicit_self_explanation",
      "concept_hint",
      "decompose_subgoal",
      "next_step_hint",
      "partial_worked_example"
    ]);
    if (suggestion?.action === "switch_representation") {
      if (!meta.supported || quizAssistantLocked(meta)) return false;
      const targetUnitId = String(suggestion.targetUnitId || proactiveScopeKey(meta));
      const targetSceneType = String(suggestion.targetSceneType || "");
      const targetUnit = typeof getUnit === "function"
        ? getUnit(targetUnitId)
        : null;
      const legalScene = targetUnit?.type === "knowledge"
        && targetUnit.chapterId === meta.chapterId
        && typeof knowledgeInteractionTypes === "function"
        && knowledgeInteractionTypes(targetUnit).some(
          (type) => type.id === targetSceneType
        );
      if (!legalScene || typeof setKnowledgeSceneType !== "function") return false;
      if (typeof agenticUnitCompletionAllowed === "function"
        && !agenticUnitCompletionAllowed(targetUnitId)) return false;
      if (typeof agenticGuardNavigation === "function"
        && !agenticGuardNavigation(targetUnitId, { allowPrevious: true, silent: true })) return false;
      if (targetUnitId !== currentUnitId
        && (typeof selectUnit !== "function" || !selectUnit(targetUnitId))) return false;
      const changed = setKnowledgeSceneType(targetUnitId, targetSceneType);
      if (!changed && typeof selectedKnowledgeSceneType === "function"
        && selectedKnowledgeSceneType(targetUnit) !== targetSceneType) return false;
      if (typeof renderAll === "function") renderAll();
      global.LearningWorkspace?.showInteractive?.();
      setStatus(
        `已切换到${suggestion.targetSceneLabel || "另一种表征"}；路径仍由你决定。`,
        ""
      );
      return true;
    }
    const expectsStudentReply = studentReplyActions.has(suggestion?.action);
    const preparedCopy = [expectsStudentReply?suggestion?.assistantPrompt:suggestion?.draftQuestion,suggestion?.body,suggestion?.title]
      .find(value=>typeof value==='string'&&value.trim())?.trim();
    if (
      !preparedCopy
      || !allowedActions.includes(suggestion.action)
      || !meta.supported
      || meta.taskReady === false
      || quizAssistantLocked(meta)
    ) return false;
    if (suggestion.action === "observe_change" && suggestion.contextMode === "recent_interaction") {
      const ref = CoursewareContext.captureRecentInteraction?.();
      if (ref?.unitId === meta.unitId) {
        activeContext = Core.normalizeContextRef(ref, meta);
        CoursewareContext.restoreContext(activeContext);
      }
    }
    activeWorkspace = "chat";
    if (expectsStudentReply) {
      // An earlier automatic history read must not erase newly accepted help.
      historyRequestId++;conversationListRequestId++;
      loadingHistory=false;loadingConversations=false;
      if(meta.isQuiz && suggestion.questionId){
        activeContext=Core.normalizeContextRef({kind:'quiz',scope:'quiz',chapterId:meta.chapterId,unitId:meta.unitId,questionId:suggestion.questionId},meta);
        if(!conversations.some(c=>c.id===activeConversationId&&c.unitId===meta.unitId))activeConversationId='';
      }
      pendingAssistantIntent = "";
      pendingGeneratedDraft = "";
      pendingProactivePrompt = {
        id: suggestion.id || `proactive-${Date.now()}`,
        content: preparedCopy,
        action: suggestion.action,
        supportLevel: suggestion.supportLevel,
        stageId:suggestion.stageId||meta.stageId,
        unitId: meta.unitId,
        sceneType: meta.sceneType,
        scopeKey: proactiveScopeKey(meta),
        interventionId: suggestion.interventionId || "",
        decisionId: suggestion.decisionId || "",
        contextSummary: suggestion.contextSummary || "",
        questionId: suggestion.questionId || "",
        questionContext: suggestion.questionContext || null,
        supportFollowups:suggestion.supportFollowups,errorFocus:suggestion.errorFocus,
        replyOptions: Array.isArray(suggestion.replyOptions)
          ? suggestion.replyOptions.slice(0, 4)
          : []
      };
      els.input.value = "";
      setStatus(
        suggestion.action === "review_mistake"
          ? "你可以选择一条回应，也可以写下你的想法。"
          : "写下你的回答，或指出想先弄清的地方。",
        ""
      );
    } else {
      pendingProactivePrompt = null;
      pendingAssistantIntent = suggestion.action === "self_explain" ? "self_check" : "";
      els.input.value = preparedCopy;
      pendingGeneratedDraft = els.input.value;
      setStatus(`${suggestion.why || "知点根据刚才的学习状态准备了一个起点"} 草稿可以修改，是否发送由你决定。`, "");
    }
    resizeComposer();
    if (supportView.placement === "sidebar") global.LearningWorkspace?.showHelp();
    render();
    if(expectsStudentReply)global.TaskSupport?.openConversation?.(suggestion.questionId||'');
    return true;
  }

  async function acceptProactiveSuggestion(options = {}) {
    const suggestion = proactiveDecision;
    if (!suggestion || proactiveChoiceSaving) return false;
    markProactiveSuggestionShown(suggestion, { interaction: "accept" });
    // 需要理由的提示：先把「你觉得这一步为什么是对的」摆出来，学生提交或一
    // 键跳过后才真正执行。理由在**看到提示之前**写才算自我解释；先给答案再问
    // 就只是复述，防不了 gaming。
    if (
      proactiveJustificationRequired(suggestion)
      && !options.studentQuestion && options.justificationRequested !== true
      && openProactiveJustification(suggestion)
    ) {
      return true;
    }
    const sceneSwitch = suggestion.action === "switch_representation";
    const quizReceipt = suggestion.serverIssued && courseMeta().isQuiz && !sceneSwitch;
    const receiptOptions = {justification:options.justification||"",justificationRequested:options.justificationRequested===true};
    if(quizReceipt&&!await saveProactiveChoice(suggestion,'accepted',receiptOptions))return false;
    if (sceneSwitch) {
      proactiveDecision = null;
      proactiveCandidateId = "";
    }
    if (!executeProactiveAction(suggestion)) {
      if (sceneSwitch) {
        proactiveDecision = suggestion;
        proactiveCandidateId = suggestion.id || "";
      }
      return false;
    }
    const resolution = proactiveCoach.resolve("accept", Date.now()) || {};
    if (suggestion.serverIssued && !quizReceipt) {
      queueProactiveResolution(suggestion, "accepted", receiptOptions);
    }
    proactiveDecision = null;
    proactiveCandidateId = "";
    resetProactiveJustification();
    render();
    if(suggestion.followupConfirmationRequired&&!options.studentQuestion){
      const owner=state.authToken,unitId=courseMeta().unitId;
      proactiveResolutionChain.then(()=>{
        if(owner!==state.authToken||unitId!==courseMeta().unitId||isAsking)return;
        return global.KnowledgeAssistant.askInTask('刚才的独立检查我还没有弄懂。请根据我选错的地方，用一个具体的小步骤解释为什么，并留下一个我能回答的小问题，不要重复刚才的提示。',suggestion.questionId||suggestion.questionContext?.questionId||'',{inputOrigin:'action_button',inputActionLabel:'还没弄懂，继续讲解'});
      });
    }
    track("knowledge_proactive_suggestion_accepted", {
      suggestionId: suggestion.id,
      decisionId: suggestion.decisionId || "",
      interventionId: suggestion.interventionId || "",
      suggestionKind: suggestion.kind,
      action: suggestion.action,
      why: suggestion.why || "",
      confidence: suggestion.confidence,
      unitId: suggestion.unitId,
      resolution: resolution.resolution || "accept",
      dismissStreak: resolution.dismissStreak || 0,
      cooldownUntil: resolution.cooldownUntil || 0,
      createdAt: resolution.createdAt || suggestion.createdAt || "",
      resolvedAt: resolution.resolvedAt || new Date().toISOString(),
      latencyMs: resolution.latencyMs || 0
    });
    return true;
  }

  async function saveProactiveChoice(presented, resolution, options={}) {
    const owner=state.authToken,generation=exposureGeneration;
    const current=()=>owner===state.authToken&&generation===exposureGeneration&&presented.unitId===courseMeta().unitId;
    proactiveChoiceSaving=true;
    taskRequestError=null;
    render();
    let receipt=await queueProactiveResolution(presented,resolution,{...options,requireReceipt:true});
    if(current()&&receipt?.errorCode==='proactive_resolution_shown_required'){
      await queueProactiveResolution(presented,'shown',{exposureSource:'explicit_interaction'});
      if(current())receipt=await queueProactiveResolution(presented,resolution,{...options,requireReceipt:true});
    }
    proactiveChoiceSaving=false;
    if(!current()){render();return null;}
    if(receipt?.decisionId)return receipt;
    const terminal=['proactive_decision_expired','proactive_decision_inactive','proactive_decision_paused','engineering_profile_changed','proactive_resolution_replayed'].includes(receipt?.errorCode);
    if(terminal&&proactiveDecision?.decisionId===presented.decisionId){
      proactiveDecision=null;
      proactiveCandidateId='';
      resetProactiveJustification();
      await loadProactiveStudy(courseMeta(),{force:true});
      if(!current())return null;
      const lifecycle=proactiveScopeState()?.lifecycle;
      if(resolution==='accepted'&&lifecycle?.phase==='accepted_pending_response'&&lifecycle.activeDecisionId===presented.decisionId)
        return {decisionId:presented.decisionId};
    }
    const message=receipt?.message||'选择还没保存，请重试。';
    taskRequestError={unitId:presented.unitId,sceneType:courseMeta().sceneType||'slide',message};
    global.LearningWorkspace?.announceSupportAction(message);
    render();
    return null;
  }

  async function resolveHelpChoice(interaction, savedResolution) {
    if(proactiveChoiceSaving)return false;
    const presented = proactiveDecision;
    if(!presented)return false;
    markProactiveSuggestionShown(presented, {interaction});
    const receipt=presented.serverIssued?await saveProactiveChoice(presented,savedResolution):null;
    if(presented.serverIssued&&!receipt)return false;
    receiveDeferredReviews(receipt?.deferredReviews,presented.decisionId);
    const resolution = proactiveCoach?.resolve?.(interaction, Date.now()) || {};
    proactiveDecisionRequest?.abort();
    proactiveDecisionRequest = null;
    if(proactiveDecision?.id===presented.id||presented.decisionId&&proactiveDecision?.decisionId===presented.decisionId){
      proactiveDecision=null;
      proactiveCandidateId='';
      resetProactiveJustification();
    }
    render();
    if(savedResolution==='snoozed')announceProactiveSnooze(receipt?.deferredReviews,presented.decisionId);
    const event = interaction==='snooze' ? 'knowledge_proactive_suggestion_snoozed'
      : interaction==='cue_closed' ? 'knowledge_proactive_cue_closed' : 'knowledge_proactive_suggestion_dismissed';
    track(event, {
      suggestionId: presented.id,
      decisionId: presented.decisionId || "",
      interventionId: presented.interventionId || "",
      suggestionKind: presented.kind || resolution.kind || "",
      unitId: presented.unitId || resolution.unitId || "",
      reason: interaction,
      resolution: resolution.resolution || interaction,
      dismissStreak: resolution.dismissStreak || 0,
      cooldownUntil: resolution.cooldownUntil || 0,
      createdAt: resolution.createdAt || presented.createdAt || "",
      resolvedAt: resolution.resolvedAt || new Date().toISOString(),
      latencyMs: resolution.latencyMs || 0
    });
    return true;
  }

  function dismissProactiveSuggestion(reason = "dismiss") {
    return resolveHelpChoice(reason, reason==='cue_closed'?'cue_closed':'dismissed');
  }

  function ignoreProactiveSuggestion(reason = "context-change") {
    const presented = proactiveDecision;
    const resolution = proactiveCoach?.resolve?.("ignore", Date.now()) || {};
    if (!presented && !resolution.id) return false;
    if (presented?.serverIssued) {
      queueProactiveResolution(presented, "ignored");
    }
    clearProactivePresentation();
    if(proactiveStudyManaged(courseMeta())&&!presented?.decisionId)return false;
    track("knowledge_proactive_suggestion_ignored", {
      suggestionId: presented?.id || resolution.id || "",
      decisionId: presented?.decisionId || "",
      interventionId: presented?.interventionId || "",
      suggestionKind: presented?.kind || resolution.kind || "",
      unitId: presented?.unitId || resolution.unitId || "",
      resolution: "ignore",
      dismissStreak: resolution.dismissStreak || 0,
      cooldownUntil: resolution.cooldownUntil || 0,
      createdAt: presented?.createdAt || resolution.createdAt || "",
      resolvedAt: resolution.resolvedAt || new Date().toISOString(),
      latencyMs: resolution.latencyMs || 0,
      ignoredByEventType: reason
    });
    return true;
  }

  function proactiveContextRef(candidate, meta) {
    if (candidate?.kind === "repeated_parameter") {
      const recent = CoursewareContext.captureRecentInteraction?.();
      if (recent?.unitId === meta.unitId) return recent;
    }
    return {
      kind: meta.isQuiz ? "quiz" : "unit",
      scope: meta.isQuiz ? "quiz" : "lesson",
      chapterId: meta.chapterId,
      unitId: meta.unitId,
      unitLabel: meta.unitLabel,
      knowledgePointId: meta.knowledgePointId,
      knowledgePointLabel: meta.knowledgePointLabel,
      confidence: "high"
    };
  }

  function proactiveCandidateStillCurrent(candidate, meta, options = {}) {
    const current = courseMeta();
    if (current.taskReady === false || current.unitId !== meta.unitId || current.lecturePage !== meta.lecturePage
      || current.learningSurface !== meta.learningSurface || current.sceneType !== meta.sceneType) return false;
    if (options.persistedBoundary === true) {
      return proactiveCandidateId === candidate.id
        && current.unitId === candidate.unitId
        && current.chapterId === meta.chapterId;
    }
    return proactiveCoach.getSuggestion()?.id === candidate.id;
  }

  async function requestProactiveDecision(candidate, options = {}) {
    const meta = courseMeta();
    const awaitingFollowup = candidate?.kind === "independent_attempt_outcome"
      && proactiveScopeState(meta)?.lifecycle?.phase === "awaiting_independent_attempt";
    if (candidate?.kind === "independent_attempt_outcome" && !awaitingFollowup) {
      proactiveCoach.resolve("not-shown", Date.now());
      proactiveCandidateId = "";
      renderProactiveSuggestion();
      return false;
    }
    if (
      !candidate
      || !proactiveCollectionEnabled(meta)
      || candidate.unitId !== meta.unitId
      || !meta.supported
      || meta.taskReady === false
      || !isSignedInNow()
      || quizAssistantLocked(meta)
      || isAsking
      || document.hidden
      || !learningViewActive()
      || global.SupportCycleUI?.interactionBusy
    ) return false;
    if(candidate.stageRecovery && global.SupportCycleUI?.active(designSpaceSnapshot().supportCycle)){
      proactiveCoach.resolve('not-shown',Date.now());
      return false;
    }
    if (proactiveCandidateId === candidate.id && (proactiveDecision || proactiveDecisionRequest)) return true;
    if (proactiveDecision?.serverIssued && proactiveDecision.unitId===meta.unitId) return true;
    if (quizDiscussionStarted(meta,candidate)) {
      proactiveCoach.resolve('not-shown',Date.now());
      return false;
    }
    if(proactiveDecisionRequest?.dispatched){
      // The server may already have issued an offer for the preceding submission.
      // Let its receipt arrive before evaluating the next signal from the same scene.
      const owner=state.authToken,generation=exposureGeneration;
      await proactiveDecisionRequest.settled;
      if(owner!==state.authToken||generation!==exposureGeneration||courseMeta().unitId!==meta.unitId||courseMeta().sceneType!==meta.sceneType)return false;
      if(proactiveDecision?.serverIssued||global.SupportCycleUI?.active(designSpaceSnapshot().supportCycle))return true;
      return requestProactiveDecision(candidate,options);
    }
    proactiveDecisionRequest?.abort();
    const controller = new AbortController();
    controller.boundaryCandidate=options.persistedBoundary===true;
    let settle;
    controller.settled=new Promise(resolve=>{settle=resolve;});
    const requestOwner = state.authToken;
    const requestGeneration = exposureGeneration;
    proactiveDecisionRequest = controller;
    proactiveCandidateId = candidate.id;
    proactiveDecision = null;
    renderProactiveSuggestion();
    try {
      if (proactiveStudyManaged(meta)) {
        await Promise.resolve();
        if (typeof analyticsFlushUntilSettled === "function") {
          await analyticsFlushUntilSettled(20000);
        } else if (typeof analyticsFlush === "function") {
          await analyticsFlush();
        }
        // A restored direct cue is bound to the saved learning location. Finish any
        // pending move into this lesson before the server issues an offer for it.
        if (!controller.signal.aborted && proactiveStudy.researchControls?.profile?.authorityLevel === 'A2'
          && typeof syncLearningSnapshot === 'function') await syncLearningSnapshot('state_change');
        if (
          controller.signal.aborted
          || !proactiveCandidateStillCurrent(candidate, meta, options)
        ) return false;
      }
      controller.dispatched=true;
      const response = await fetch("api/learning/assistant/intervention", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.authToken}`
        },
        body: JSON.stringify({
          chapterId: meta.chapterId,
          unitId: meta.unitId,
          sceneType: meta.learningSurface === 'slide' ? 'slide' : meta.sceneType,
          signal: {
            kind: candidate.kind,
            parameter: candidate.parameter,
            oldValue: candidate.oldValue,
            newValue: candidate.newValue,
            incorrect: candidate.incorrect,
            correct: candidate.correct,
            pendingReview: candidate.pendingReview,
            questionCount: candidate.questionCount,
            phase: candidate.phase,
            success: candidate.success,
            sourceEventType: candidate.sourceEventType,
            attemptId: candidate.attemptId,
            stageId: candidate.stageId,
            originalVersion: candidate.originalVersion,
            stageRecovery: candidate.stageRecovery === true,
            formativeReviewRecheck: candidate.formativeReviewRecheck === true,
            dwellSeconds: candidate.dwellSeconds,
            unproductiveStageDwell: candidate.unproductiveStageDwell === true,
            dismissStreak: candidate.dismissStreak,
            boundaryRecheck: candidate.boundaryRecheck === true,
            boundaryEventType: candidate.boundaryEventType || ""
          },
          contextRef: proactiveContextRef(candidate, meta)
        }),
        signal: controller.signal
      });
      const payload = await response.json().catch(() => ({}));
      if (
        controller.signal.aborted
        || proactiveDecisionRequest !== controller
        || requestOwner !== state.authToken
        || requestGeneration !== exposureGeneration
      ) return false;
      if (!response.ok || payload.ok === false) {
        if (payload.code === "assistant_intervention_budget_exhausted") {
          const resolution = proactiveCoach.resolve("agent-silent", Date.now()) || {};
          proactiveCandidateId = "";
          track("knowledge_proactive_budget_exhausted", {
            suggestionId: candidate.id,
            suggestionKind: candidate.kind,
            unitId: candidate.unitId,
            resolution: resolution.resolution || "agent-silent",
            cooldownUntil: resolution.cooldownUntil || 0
          });
          return false;
        }
        throw new Error(payload.message || "主动判断暂时不可用。");
      }
      if (payload.study && proactiveStudyManaged(meta)) {
        applyProactiveStudy({
          ...payload.study,
          managed: true,
          candidateCollectionEnabled: payload.study.mode !== "off"
        }, meta);
      }
      if (!proactiveCandidateStillCurrent(candidate, meta, options)) return false;
      const decision = payload.decision || {};
      // A manual question may have been sent while the initial invitation was in flight.
      if (decision.intervene && !decision.followupConfirmationRequired && quizDiscussionStarted(meta,candidate)) {
        proactiveCoach.resolve('not-shown',Date.now());
        proactiveCandidateId = '';
        return false;
      }
      if (!decision.intervene || decision.action === "stay_silent") {
        // Another submission can reach the server while the first offer is in flight.
        // Keep its existing receipt and panel when the newer decision is silent.
        if(payload.study?.directOffers?.some(offer=>offer.decisionId===proactiveDecision?.decisionId)){
          renderProactiveSuggestion();return true;
        }
        const resolution = proactiveCoach.resolve("not-shown", Date.now()) || {};
        proactiveCandidateId = "";
        proactiveDecision = null;
        renderProactiveSuggestion();
        track("knowledge_proactive_agent_silent", {
          suggestionId: candidate.id,
          suggestionKind: candidate.kind,
          unitId: candidate.unitId,
          resolution: resolution.resolution || "agent-silent",
          cooldownUntil: resolution.cooldownUntil || 0
        });
        return true;
      }
      if (
        proactiveStudyManaged(meta)
        && !serverAuthorizedProactiveDecision(payload, meta)
      ) {
        const resolution = proactiveCoach.resolve("agent-silent", Date.now()) || {};
        proactiveCandidateId = "";
        proactiveDecision = null;
        renderProactiveSuggestion();
        track("knowledge_proactive_unsigned_decision_rejected", {
          suggestionId: candidate.id,
          decisionId: payload.decisionId || "",
          interventionId: payload.interventionId || "",
          suggestionKind: candidate.kind,
          unitId: candidate.unitId,
          resolution: resolution.resolution || "agent-silent"
        });
        return false;
      }
      proactiveDecision = {
        ...decision,
        id: candidate.id,
        decisionId: payload.decisionId || "",
        kind: candidate.kind,
        unitId: candidate.unitId,
        sceneType: meta.sceneType||'slide',
        createdAt: candidate.createdAt || "",
        dismissStreak: candidate.dismissStreak || 0,
        interventionId: payload.interventionId || "",
        serverIssued: proactiveStudyManaged(meta)
      };
      renderProactiveSuggestion();
      track("knowledge_proactive_agent_decided", {
        suggestionId: candidate.id,
        decisionId: payload.decisionId || "",
        interventionId: payload.interventionId || "",
        suggestionKind: candidate.kind,
        action: decision.action,
        why: decision.why || "",
        confidence: decision.confidence,
        fallback: Boolean(payload.fallback),
        createdAt: candidate.createdAt || ""
      });
      return true;
    } catch (error) {
      if (
        error.name === "AbortError"
        || proactiveDecisionRequest !== controller
        || requestOwner !== state.authToken
        || requestGeneration !== exposureGeneration
        || !proactiveCandidateStillCurrent(candidate, meta, options)
      ) return false;
      if (proactiveStudyManaged(meta) || candidate.kind !== "repeated_parameter") {
        const resolution = proactiveCoach.resolve("agent-silent", Date.now()) || {};
        proactiveCandidateId = "";
        proactiveDecision = null;
        renderProactiveSuggestion();
        track("knowledge_proactive_fallback_silent", {
          suggestionId: candidate.id,
          suggestionKind: candidate.kind,
          unitId: candidate.unitId,
          reason: proactiveStudyManaged(meta)
            ? "managed_policy_unavailable"
            : "server_context_unavailable",
          resolution: resolution.resolution || "agent-silent",
          cooldownUntil: resolution.cooldownUntil || 0
        });
        return false;
      }
      proactiveDecision = {
        ...candidate,
        action: "observe_change",
        intervene: true,
        draftQuestion: candidate.question,
        assistantPrompt: "",
        replyOptions: [],
        contextSummary: "",
        interactionMode: "student_draft",
        why: "网络暂时不可用，已采用本地学习策略。",
        confidence: 0.5
      };
      renderProactiveSuggestion();
      return false;
    } finally {
      if (proactiveDecisionRequest === controller) proactiveDecisionRequest = null;
      settle();
    }
  }

  function considerProactiveSuggestion() {
    const meta = courseMeta();
    if (!proactiveCollectionEnabled(meta)) {
      if(proactiveStudy.unavailable)retainInterruptedPresentation(meta);
      else clearProactivePresentation();
      return;
    }
    const candidate = proactiveCoach?.getSuggestion?.() || null;
    if (!candidate) {
      if(proactiveDecisionRequest?.boundaryCandidate||proactiveDecisionRequest?.dispatched)return;
      if (proactiveDecision?.serverIssued) {
        renderProactiveSuggestion();
        return;
      }
      proactiveDecisionRequest?.abort();
      proactiveDecisionRequest = null;
      proactiveDecision = null;
      proactiveCandidateId = "";
      renderProactiveSuggestion();
      return;
    }
    return requestProactiveDecision(candidate);
  }

  let lastCanvasScroll=0,canvasScrollTimer;
  function recordCanvasScroll(event){
    if(!event.isTrusted || !event.target?.closest?.('.multi-scene-slide-panel,.multi-scene-scene-panel,.workspace-canvas-pane'))return;
    const meta=courseMeta(),owner=state.authToken;
    const send=()=>{if(owner===state.authToken && meta.unitId===courseMeta().unitId && meta.sceneType===courseMeta().sceneType && learningViewActive()){
      lastCanvasScroll=Date.now();analyticsTrack('interactive_scroll',{unitId:meta.unitId,data:{sceneType:meta.sceneType}});
    }};
    clearTimeout(canvasScrollTimer);
    const remaining=750-(Date.now()-lastCanvasScroll);
    if(remaining<=0)send();else canvasScrollTimer=setTimeout(send,remaining);
  }
  for(const type of ['wheel','scroll'])document.addEventListener(type,recordCanvasScroll,{capture:true,passive:true});
  global.addEventListener('message',event=>{
    if(event.data?.type!=='cq:courseware-activity'||!['interactive_input','interactive_click','interactive_scroll'].includes(event.data.kind))return;
    const frame=[...document.querySelectorAll('.player iframe')].find(f=>f.contentWindow===event.source && f.getClientRects().length);
    if(!frame||!learningViewActive()||document.hidden)return;
    const meta=courseMeta();
    if(meta.unitType==='knowledge')analyticsTrack(event.data.kind,{unitId:meta.unitId,data:{sceneType:meta.sceneType}});
  });
  async function consumeProactiveSignal(event) {
    const signal = event?.detail?.event;
    const coreFinal=signal?.eventType==='courseware_challenge_result'&&signal?.data?.evidence_scope==='core_task_v1'
      ||Boolean(global.CoreLearningTask?.verifyOriginalEvent?.(signal?.unitId||signal?.data?.unitId,signal?.data,signal?.eventType));
    try{
    if (!proactiveCoach || !signal) return;
    const meta = courseMeta();
    if (signal.eventType === "quiz_submit_success") {
      // The quiz API has committed the answers. Refresh measurement eligibility
      // independently of conversation history and intervention availability.
      await loadProactiveStudy(meta, { force: true });
      scheduleSync();
    }
    if (
      proactiveStudyManaged(meta)
      && (!proactiveStudy.loaded || proactiveStudyKey !== `${String(
        state?.participant?.participantId || ""
      )}|${meta.chapterId}`)
    ) {
      await loadProactiveStudy(meta);
    }
    if (!proactiveCollectionEnabled(meta)) return;
    syncProactiveUnit(meta);
    const presented = proactiveDecision;
    const pendingBoundaryCandidate = proactiveBoundaryCandidate(signal, meta);
    proactiveCoach.consume(signal);
    const resolution = proactiveCoach.takeResolution?.();
    if (resolution?.resolution === "ignore" && (!proactiveStudyManaged(meta)||presented?.decisionId)) {
      // Continuing a courseware operation is not declining an on-screen offer.
      // Context changes and explicit dismissals still end it through their own paths.
      if(presented?.serverIssued && presented.unitId===meta.unitId){
        renderProactiveSuggestion();return;
      }
      if (presented?.serverIssued) {
        queueProactiveResolution(presented, "ignored");
      }
      proactiveDecisionRequest?.abort();
      proactiveDecisionRequest = null;
      proactiveDecision = null;
      proactiveCandidateId = "";
      renderProactiveSuggestion();
      track("knowledge_proactive_suggestion_ignored", {
        suggestionId: resolution.id,
        decisionId: presented?.decisionId || "",
        interventionId: presented?.interventionId || "",
        suggestionKind: resolution.kind,
        unitId: resolution.unitId,
        resolution: resolution.resolution,
        dismissStreak: resolution.dismissStreak || 0,
        cooldownUntil: resolution.cooldownUntil || 0,
        createdAt: resolution.createdAt || "",
        resolvedAt: resolution.resolvedAt || "",
        latencyMs: resolution.latencyMs || 0,
        ignoredByEventType: signal.eventType || ""
      });
    }
    const directCandidate = proactiveCoach.getSuggestion?.() || null;
    if (
      pendingBoundaryCandidate
      && (!directCandidate || directCandidate.kind === "quiet_dwell")
    ) {
      await requestProactiveDecision(
        pendingBoundaryCandidate,
        { persistedBoundary: true }
      );
      return;
    }
    if (signal.eventType === "quiz_submit_success") {
      window.setTimeout(() => {
        scheduleSync();
        considerProactiveSuggestion();
      }, 0);
      return;
    }
    await considerProactiveSuggestion();
    }finally{
      if(coreFinal)global.dispatchEvent(new CustomEvent('cq:core-decision-settled',{detail:{point:signal.unitId||signal.data.unitId,attemptId:signal.data.attempt_id||signal.data.event_id}}));
    }
  }

  function runProactiveTick() {
    const meta = courseMeta();
    if(isSignedInNow() && learningViewActive() && !document.hidden && !quizAssistantLocked(meta)
      && !proactiveStudy.agentAssistanceBlocked && Date.now()-agentRefreshAt>30000 && !agentRefreshBusy) {
      agentRefreshAt=Date.now();agentRefreshBusy=true;
      global.KnowledgeAssistant?.agentRuntimeRequest().catch(()=>{}).finally(()=>{agentRefreshBusy=false;});
    }
    if (
      !proactiveCoach
      || !proactiveCollectionEnabled(meta)
      || isOpen
      || document.hidden
      || !learningViewActive()
      || !isSignedInNow()
      || !meta.supported
      || meta.taskReady === false
      || quizAssistantLocked(meta)
    ) return;
    const delayed=proactiveStudy.agentRuntime?.tasks?.find(task=>task.kind==="delayed_hint" && task.status==="ready"
      && task.payload.unitId===meta.unitId && task.payload.sceneType===meta.sceneType);
    if(delayed && !proactiveDecision && !proactiveDecisionRequest && !proactiveVerificationCheck(meta)) {
      requestProactiveDecision({...delayed.payload.signal,id:`task:${delayed.id}`,unitId:meta.unitId,
        createdAt:delayed.created_at},{persistedBoundary:true}).finally(()=>{
          global.KnowledgeAssistant.agentRuntimeRequest().catch(()=>{});
        });
      return;
    }
    syncProactiveUnit(meta);
    proactiveCoach.tick(Date.now());
    considerProactiveSuggestion();
  }

  function setOpen(next, options = {}) {
    const nextOpen = Boolean(next);
    const wasOpen = isOpen;
    if(nextOpen&&global.TaskSupport?.reopen?.())return false;
    if(nextOpen&&activeTaskHelp(designSpaceSnapshot())&&locateCurrentHelp())return false;
    if (
      nextOpen
      && (
        proactiveStudy.agentAssistanceBlocked
        || activeProactiveOutcomeSession()
      )
    ) {
      proactiveOutcomesOpen = true;
      proactiveOutcomeStatus = "独立测量进行中，知点与路径建议暂时关闭。";
      render();
      window.requestAnimationFrame(() => {
        els.outcomesDialog?.focus({ preventScroll: true });
      });
      return false;
    }
    if (
      nextOpen
      && quizAssistantLocked()
      && !quizParticipationAccessAllowed()
    ) {
      setStatus(QUIZ_LOCKED_MESSAGE, "warning");
      renderLauncherAvailability();
      return false;
    }
    // Opening the conversation is navigation, not a refusal of the current
    // help. Keep the task-side offer and its exposure/response history intact.
    if (nextOpen && !wasOpen) {
      if (!proactiveDecision) {
        const meta = courseMeta();
        proactiveCoach?.consume?.({
          eventType: "assistant_open",
          unitId: meta.unitId,
          unitType: meta.unitType,
          sceneType: meta.sceneType
        }, Date.now());
      }
    }
    if (!nextOpen && wasOpen && !proactiveDecision) {
      const meta = courseMeta();
      proactiveCoach?.consume?.({
        eventType: "assistant_close",
        unitId: meta.unitId,
        unitType: meta.unitType,
        sceneType: meta.sceneType
      }, Date.now());
    }
    isOpen = nextOpen;
    root.classList.toggle("is-open", isOpen);
    els.panel.setAttribute("aria-hidden", isOpen ? "false" : "true");
    els.launcher.setAttribute("aria-expanded", isOpen ? "true" : "false");
    if (!isOpen && CoursewareContext.getPickState().phase === "picking") {
      CoursewareContext.cancelObjectPick("sidebar-close");
    }
    if (!isOpen) hideSelectionAction();
    try {
      localStorage.setItem(OPEN_STORAGE_KEY, isOpen ? "1" : "0");
    } catch {}
    global.dispatchEvent(new CustomEvent("cq:knowledge-assistant-visibility", {
      detail: {
        open: isOpen,
        preserveSupport: options.preserveSupport === true,
        collapseTools: options.collapseTools === true
      }
    }));
    if (isOpen) {
      global.KnowledgeAssistant?.hideCompanionForPanel(els.panel);
      window.requestAnimationFrame(applyPanelPosition);
    }
    if (
      isOpen
      && proactiveStudyManaged()
      && (!proactiveStudy.loaded || !proactiveStudy.assignment)
    ) {
      loadProactiveStudy(courseMeta(), { force: true }).catch(() => {});
    }
    if (isOpen && options.focus !== false) {
      window.setTimeout(() => {
        const participation = proactiveStudy.participation || {};
        const focusTarget = quizParticipationAccessAllowed()
          ? participation.canEnroll === true
            ? els.proactiveConsentCheckbox
            : els.proactiveWithdraw
          : composerFocusTarget();
        focusTarget?.focus({ preventScroll: true });
      }, 180);
    }
    track(isOpen ? "knowledge_assistant_open" : "knowledge_assistant_close");
    return true;
  }

  function contextCopy(ref) {
    if (!ref) return "";
    if (ref.kind === "interaction" && ref.state) {
      return `${Core.friendlyInteractionLabel(ref.state.parameter || ref.label)}：${Core.formatInteractionChange(ref.state)}`;
    }
    if (ref.latex) return ref.latex;
    const copy = ref.excerpt || ref.label || "";
    return (ref.confidence === "low" || ref.coarse) && copy.length > 320
      ? `${copy.slice(0, 320).trim()}…`
      : copy;
  }

  function contextTitle(ref) {
    return ref?.knowledgePointLabel || ref?.unitLabel || courseMeta().unitLabel || "当前课件";
  }

  function confidenceLabel(ref) {
    if (!ref) return "";
    if (ref.confidence === "low" || ref.coarse) return "已关联当前课件画面与操作。";
    if (ref.kind === "formula") return "已保留原始 LaTeX 公式上下文";
    return "知点针已定位到这个课件位置";
  }

  function renderContext() {
    const ref = activeContext;
    els.context.hidden = !ref;
    if (!ref) return;
    els.contextTitle.textContent = contextTitle(ref);
    els.contextCopy.textContent = contextCopy(ref);
    els.contextConfidence.textContent = confidenceLabel(ref);
    els.context.classList.toggle("is-coarse", ref.confidence === "low" || ref.coarse);
  }

  function echoSummary(ref) {
    return Core.formatInteractionChange(ref?.state || {});
  }

  function renderEcho() {
    const meta = courseMeta();
    const captured = typeof CoursewareContext?.captureRecentInteraction === "function"
      ? CoursewareContext.captureRecentInteraction()
      : recentInteraction;
    const ref = captured && captured.unitId === meta.unitId ? captured : null;
    if (!ref && recentInteraction) recentInteraction = null;
    els.echo.hidden = !ref || activeContext?.createdAt === ref.createdAt;
    if (!ref) return;
    const component = Core.friendlyInteractionLabel(ref.state?.parameter || ref.label);
    els.echoTitle.textContent = interactionSceneCopy(meta);
    els.echoCopy.textContent = `${component}：${echoSummary(ref)}`;
  }

  function syncNoteHighlights() {
    const meta = courseMeta();
    const notes = meta.unitId
      ? Notes.notesFor(localStorage, {
          ownerKey: noteOwnerKey(),
          unitId: meta.unitId
        })
      : [];
    CoursewareContext?.renderNotes?.(notes);
    global.dispatchEvent(new CustomEvent("cq:workspace-data-change"));
    return notes;
  }

  function renderNoteSyncStatus() {
    const isUnsavedDraft = !els.noteEditor.hidden && !editingNoteId;
    const copy = isUnsavedDraft
      ? isSignedInNow() ? "保存后同步到账号" : "保存后保存在本机"
      : {
          local: isSignedInNow() ? "已保存在本机" : "登录后可跨设备保存",
          syncing: "正在同步…",
          synced: "已同步到账号",
          pending: "已保存在本机，等待重试"
        }[noteSyncState] || "已保存在本机";
    els.noteSyncStatus.textContent = copy;
    els.noteSyncStatus.dataset.state = isUnsavedDraft ? "draft" : noteSyncState;
  }

  function setNoteSyncState(next) {
    noteSyncState = next;
    renderNoteSyncStatus();
  }

  async function syncLearningNotes(meta = courseMeta()) {
    if (global.ThreeArmStudyUI?.judgmentActive) return false;
    const ownerKey = noteOwnerKey();
    const requestId = ++noteSyncRequestId;
    if (!isSignedInNow() || !meta.unitId || !meta.supported) {
      setNoteSyncState("local");
      syncNoteHighlights();
      return false;
    }
    setNoteSyncState("syncing");
    const migrationKey = `${NOTE_MIGRATION_STORAGE_PREFIX}${ownerKey}`;
    const needsMigration = localStorage.getItem(migrationKey) !== "1";
    const pendingOperations = notePendingOperations(ownerKey);
    const needsPush = needsMigration
      || pendingOperations.upsertIds.length > 0
      || pendingOperations.deletedIds.length > 0;
    try {
      const response = await fetch(needsPush
        ? "api/learning/notes/sync"
        : `api/learning/notes?unitId=${encodeURIComponent(meta.unitId)}`, {
        method: needsPush ? "POST" : "GET",
        headers: {
          ...(needsPush ? { "Content-Type": "application/json" } : {}),
          Authorization: `Bearer ${state.authToken}`
        },
        ...(needsPush ? {
          body: JSON.stringify({
            unitId: meta.unitId,
            notes: Notes.notesFor(localStorage, { ownerKey }),
            deletedIds: pendingOperations.deletedIds
          })
        } : {})
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) throw new Error(payload.message || "笔记同步失败。");
      if (requestId !== noteSyncRequestId) return false;
      Notes.replaceOwnerUnitNotes(localStorage, ownerKey, meta.unitId, payload.notes || []);
      if (needsPush) {
        localStorage.setItem(migrationKey, "1");
        saveNotePendingOperations({ upsertIds: [], deletedIds: [] }, ownerKey);
      }
      setNoteSyncState("synced");
      syncNoteHighlights();
      return true;
    } catch (error) {
      if (requestId !== noteSyncRequestId) return false;
      setNoteSyncState("pending");
      console.warn("Learning note sync deferred:", error.message);
      syncNoteHighlights();
      return false;
    }
  }

  async function persistLearningNote(note) {
    if (!note || !isSignedInNow()) {
      setNoteSyncState("local");
      return false;
    }
    const requestId = ++noteSyncRequestId;
    markNotePending(note.id, "upsert");
    setNoteSyncState("syncing");
    try {
      const response = await fetch(`api/learning/notes/${encodeURIComponent(note.id)}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.authToken}`
        },
        body: JSON.stringify(note)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) throw new Error(payload.message || "笔记同步失败。");
      if (requestId !== noteSyncRequestId) return false;
      Notes.upsertNote(localStorage, { ...payload.note, ownerKey: noteOwnerKey() });
      clearNotePending(note.id);
      setNoteSyncState("synced");
      syncNoteHighlights();
      return true;
    } catch (error) {
      if (requestId !== noteSyncRequestId) return false;
      setNoteSyncState("pending");
      console.warn("Learning note save deferred:", error.message);
      return false;
    }
  }

  async function deleteLearningNote(note) {
    if (!note || !isSignedInNow()) {
      setNoteSyncState("local");
      return false;
    }
    const requestId = ++noteSyncRequestId;
    markNotePending(note.id, "delete");
    setNoteSyncState("syncing");
    try {
      const response = await fetch(`api/learning/notes/${encodeURIComponent(note.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${state.authToken}` }
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) throw new Error(payload.message || "笔记删除失败。");
      if (requestId !== noteSyncRequestId) return false;
      clearNotePending(note.id);
      setNoteSyncState("synced");
      return true;
    } catch (error) {
      if (requestId !== noteSyncRequestId) return false;
      setNoteSyncState("pending");
      syncNoteHighlights();
      console.warn("Learning note deletion deferred:", error.message);
      return false;
    }
  }

  function renderProvider() {
    const verification = provider.verification
      || (provider.live ? "pending" : "local");
    els.provider.textContent = provider.label
      || (verification === "verified"
        ? "知点"
        : provider.live
          ? "知点"
          : "本地引导");
    els.provider.dataset.live = provider.live ? "true" : "false";
    els.provider.dataset.verification = verification;
    els.provider.title = verification === "verified"
      ? "本次回答已由真实模型服务生成"
      : provider.live
        ? "在线知点 · 连接状态以实际提问结果为准"
        : "当前提供课程预设提示";
  }

  function applyQuota(nextQuota) {
    if (!nextQuota || typeof nextQuota !== "object") return;
    quota = {
      limit: Math.max(0, Number(nextQuota.limit ?? quota.limit) || 0),
      used: Math.max(0, Number(nextQuota.used ?? quota.used) || 0),
      remaining: Math.max(0, Number(nextQuota.remaining ?? quota.remaining) || 0),
      usageDate: String(nextQuota.usageDate || quota.usageDate || "")
    };
  }

  function renderQuota() {
    if (els.input.disabled) {
      els.quota.textContent = "当前提问暂停";
      els.quota.title = els.input.placeholder;
      els.quota.dataset.exhausted = "false";
      return;
    }
    els.quota.textContent = `今日还可提问 ${quota.remaining} 次`;
    els.quota.title = `每日额度 ${quota.limit} 次，已使用 ${quota.used} 次`;
    els.quota.dataset.exhausted = quota.remaining <= 0 ? "true" : "false";
  }

  function formatConversationTime(value = "") {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "刚刚";
    const today = new Date();
    const sameDay = date.getFullYear() === today.getFullYear()
      && date.getMonth() === today.getMonth()
      && date.getDate() === today.getDate();
    return new Intl.DateTimeFormat("zh-CN", sameDay
      ? { hour: "2-digit", minute: "2-digit", hour12: false }
      : { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }
    ).format(date);
  }

  function conversationNode(conversation) {
    const card = document.createElement("article");
    card.className = "knowledge-conversation-card";
    card.dataset.conversationId = conversation.id;
    card.classList.toggle("is-active", conversation.id === activeConversationId);
    card.classList.toggle("has-open-menu", openConversationMenuId === conversation.id);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "knowledge-conversation-open";
    const title = document.createElement("strong");
    title.textContent = conversation.title || "新对话";
    const meta = document.createElement("span");
    meta.textContent = `${formatConversationTime(conversation.updatedAt)} · ${conversation.messageCount || 0} 条消息`;
    const arrow = document.createElement("i");
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "›";
    button.append(title, meta, arrow);
    button.addEventListener("click", () => {
      activeConversationId = conversation.id;
      activeWorkspace = "chat";
      loadHistory(courseMeta(), conversation.id);
    });

    const menuShell = document.createElement("div");
    menuShell.className = "knowledge-conversation-menu-shell";
    menuShell.setAttribute("data-conversation-menu-shell", "true");
    const menuToggle = document.createElement("button");
    menuToggle.type = "button";
    menuToggle.className = "knowledge-conversation-menu-toggle";
    menuToggle.setAttribute("aria-label", `管理对话：${conversation.title || "新对话"}`);
    menuToggle.setAttribute("aria-expanded", openConversationMenuId === conversation.id ? "true" : "false");
    menuToggle.textContent = "⋯";
    menuToggle.addEventListener("click", () => {
      openConversationMenuId = openConversationMenuId === conversation.id ? "" : conversation.id;
      deletingConversationId = "";
      renderConversations();
    });
    menuShell.appendChild(menuToggle);
    if (openConversationMenuId === conversation.id) {
      const menu = document.createElement("div");
      menu.className = "knowledge-conversation-menu";
      menu.setAttribute("role", "menu");
      const archiveAction = historyFilter === "archived"
        ? '<button type="button" role="menuitem" data-conversation-action="restore">恢复</button>'
        : '<button type="button" role="menuitem" data-conversation-action="archive">归档</button>';
      menu.innerHTML = `
        <button type="button" role="menuitem" data-conversation-action="rename">重命名</button>
        ${archiveAction}
        <button type="button" role="menuitem" data-conversation-action="delete">删除</button>
      `;
      menu.addEventListener("click", (event) => {
        const action = event.target.closest?.("[data-conversation-action]")?.dataset.conversationAction;
        if (!action) return;
        if (action === "rename") {
          renamingConversationId = conversation.id;
          openConversationMenuId = "";
          renderConversations();
          window.setTimeout(() => {
            els.conversationList.querySelector("[data-conversation-rename-input]")?.focus();
          }, 0);
          return;
        }
        if (action === "delete") {
          deletingConversationId = conversation.id;
          openConversationMenuId = "";
          renderConversations();
          return;
        }
        updateConversation(conversation.id, { action });
      });
      menuShell.appendChild(menu);
    }
    card.append(button, menuShell);

    if (renamingConversationId === conversation.id) {
      const form = document.createElement("form");
      form.className = "knowledge-conversation-rename";
      form.innerHTML = `
        <label>对话名称<input data-conversation-rename-input maxlength="80"></label>
        <button type="button" data-conversation-rename-cancel>取消</button>
        <button type="submit">保存</button>
      `;
      form.querySelector("input").value = conversation.title || "新对话";
      form.querySelector("[data-conversation-rename-cancel]").addEventListener("click", () => {
        renamingConversationId = "";
        renderConversations();
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const nextTitle = form.querySelector("input").value.trim();
        if (nextTitle) updateConversation(conversation.id, { action: "rename", title: nextTitle });
      });
      card.appendChild(form);
    }

    if (deletingConversationId === conversation.id) {
      const confirmation = document.createElement("div");
      confirmation.className = "knowledge-conversation-confirm";
      confirmation.innerHTML = `
        <p><strong>删除这段对话？</strong><span>删除后无法恢复。</span></p>
        <button type="button" data-conversation-delete-cancel>保留</button>
        <button type="button" data-conversation-delete-confirm>删除</button>
      `;
      confirmation.querySelector("[data-conversation-delete-cancel]").addEventListener("click", () => {
        deletingConversationId = "";
        renderConversations();
      });
      confirmation.querySelector("[data-conversation-delete-confirm]").addEventListener("click", () => {
        deleteConversation(conversation.id);
      });
      card.appendChild(confirmation);
    }
    return card;
  }

  function renderConversations() {
    els.conversationList.replaceChildren();
    if (loadingConversations) {
      const loading = document.createElement("p");
      loading.className = "knowledge-conversation-empty";
      loading.textContent = "正在整理历史对话…";
      els.conversationList.appendChild(loading);
      return;
    }
    if (!conversations.length) {
      const empty = document.createElement("div");
      empty.className = "knowledge-conversation-empty";
      const emptyTitle = historySearch
        ? "没有找到相关对话"
        : historyFilter === "archived" ? "还没有归档对话" : "这里还没有历史对话";
      const emptyCopy = historySearch
        ? "换一个关键词，或清空搜索后再看。"
        : historyFilter === "archived" ? "暂时不用的对话可以从“当前”中归档到这里。" : "提出第一个问题后，会按对话整理在这里。";
      empty.innerHTML = `<strong>${emptyTitle}</strong><span>${emptyCopy}</span>`;
      els.conversationList.appendChild(empty);
      return;
    }
    conversations.forEach((conversation) => {
      els.conversationList.appendChild(conversationNode(conversation));
    });
  }

  function renderWorkspace() {
    const historyActive = activeWorkspace === "history";
    els.chatView.hidden = historyActive;
    els.historyView.hidden = !historyActive;
    els.form.hidden = historyActive||embeddedHelpActive();
    els.historyToggle.setAttribute("aria-pressed", historyActive ? "true" : "false");
    els.historyToggle.setAttribute("aria-label", historyActive ? "返回当前对话" : "查看历史对话");
    els.historyToggle.title = historyActive ? "返回当前对话" : "查看历史对话";
    els.historyFilters.forEach((button) => {
      button.setAttribute("aria-pressed", button.dataset.knowledgeHistoryFilter === historyFilter ? "true" : "false");
    });
    renderConversations();
  }

  function assistantIntentCopy(intent) {
    return {
      rephrase: "请换一种方式解释刚才这部分，尽量更直观一些。",
      practice: "请围绕刚才的内容出一道小题，先不要给答案。"
    }[intent] || "";
  }

  function questionMatchesAssistantIntent(intent, question = "") {
    const source = String(question || "").trim();
    if (!source) return false;
    if (intent === "self_check") return /我理解|我的理解|我认为|是不是|对不对|这样理解/.test(source);
    if (intent === "rephrase") return /换|另一种|解释|讲|例子|类比|直观|角度/.test(source);
    if (intent === "practice") return /题|练习|考考|测试|作答/.test(source);
    return false;
  }

  function usableProactivePrompt(prompt, meta = courseMeta()) {
    return Boolean(
      prompt
      && String(prompt.content || "").trim()
      && String(prompt.interventionId || "").trim()
      && (!prompt.unitId || prompt.unitId === meta.unitId)
      && matchesActiveTask(prompt,meta)
      && (meta.unitType==='knowledge' || (prompt.sceneType || 'slide') === (meta.sceneType || 'slide'))
    );
  }

  async function beginAssistantIntent(intent,button) {
    const copy = intent === "self_check" ? "我理解为：" : assistantIntentCopy(intent);
    if (!copy) return;
    if(intent!=='self_check')return sendPreset(button,copy,{assistantIntent:intent});
    pendingAssistantIntent = intent;
    const field=activeTaskHelp(designSpaceSnapshot())&&document.querySelector(':is(.task-support-panel,.learning-support-surface:not([hidden])) .task-response-form textarea')||els.input;
    if(!field.value.trim())field.value=copy;
    field.dispatchEvent(new Event('input',{bubbles:true}));
    pendingGeneratedDraft = copy;
    resizeComposer();
    setStatus("用一句话写出你的理解，知点会帮你检查关键关系。", "");
    field.focus({ preventScroll: true });
    track("knowledge_followup_draft_selected", { assistantIntent: intent });
  }

  function conversationTurnCount() {
    return messages.reduce((count, message) => count + (message.role === "user" ? 1 : 0), 0);
  }

  function conversationAtLimit() {
    return conversationTurnCount() >= CONVERSATION_TURN_LIMIT;
  }

  async function sendPreset(button,question,options={}) {
    if(button.disabled)return false;
    button.disabled=true;
    try {
      return await submitQuestion({question,inputOrigin:'action_button',inputActionLabel:button.textContent.trim(),...options});
    } finally {button.disabled=false;}
  }
  function learnerQuestionPrediction(meta, cycle, offer) {
    const slide=getUnit()?.scene?.content?.knowledgePoint?.slide;
    const slidePage=Number(document.querySelector('.multi-scene-slide-panel [data-openmaic-page]')?.dataset.openmaicPage||1);
    const slideTopic=slidePage>1?slide?.lecturePages?.[slidePage-2]?.title:slide?.title;
    const signals=proactiveCoach?.recentQuestionSignals()||[];
    const inquiry=cycle?.inquiry, family=inquiry?.signalFamily||{verified_slide_dwell:'slide_dwell',unproductive_stage_dwell:'unproductive_stage_dwell'}[inquiry?.basis];
    const attemptAt=inquiry?.sources?.at(-1)?.capturedAt;
    const sourceFamily=family||(['slip','concept'].includes(cycle?.errorFocus)&&inquiry?.basis==='core_task_error'?cycle.errorFocus:'');
    const sourceAt=family?cycle.createdAt:attemptAt;
    if(sourceFamily&&sourceAt)signals.push({unitId:meta.unitId,sceneType:cycle.sceneType,signalFamily:sourceFamily,at:Date.parse(sourceAt)});
    if(offer?.predictionSignal)signals.push({unitId:meta.unitId,sceneType:offer.sceneType,...offer.predictionSignal});
    return Core.predictLearnerQuestions({...activeContext,unitId:meta.unitId,unitLabel:meta.unitLabel,
      knowledgePointId:meta.knowledgePointId,sceneType:meta.sceneType,stageId:meta.stageId,slidePage,
      scope:meta.isQuiz?'quiz':activeContext?.scope,quizSubmitted:meta.quizSubmitted,slideTopic:slideTopic||meta.resourceTitle||meta.unitLabel},signals);
  }
  function openingQuestions(meta=courseMeta()) {
    return learnerQuestionPrediction(meta).questions.slice(0,3);
  }
  const shownPredictions = new Map();
  const pendingPredictions = new Map();
  const predictionExposure = new IntersectionObserver(entries => {
    for(const entry of entries){
      if(!entry.target.isConnected || entry.isIntersecting){
        const report=pendingPredictions.get(entry.target);
        if(entry.isIntersecting&&entry.target.isConnected)report?.();
        predictionExposure.unobserve(entry.target);pendingPredictions.delete(entry.target);
      }
    }
  });
  function createPredictedQuestions(next, { compact=false, fallback=false, manual=false }={}) {
    const prediction=next.prediction;
    if(!prediction?.questions?.length||!prediction.signalFamily&&!fallback)return null;
    const {signalFamily}=prediction, questions=prediction.questions.slice(0,2);
    const group=document.createElement('div');
    group.className=compact?'zhidi-predicted-questions':'task-opening-questions zhidi-predicted-questions';
    if(signalFamily){const label=document.createElement('small');label.textContent='猜你想问';group.append(label);}
    const scope={unitId:next.unitId,sceneType:next.sceneType,signalFamily};
    const impression=JSON.stringify([next.ownerKey,next.runId,next.learningGeneration,scope,next.supportCycle?.id||next.offer?.id,questions]);
    const log=(eventType,extra)=>trackLearningEvent(eventType,{...scope,...extra},false);
    const report=()=>{
      if(!signalFamily||shownPredictions.has(impression))return;
      if(shownPredictions.size>=250)shownPredictions.delete(shownPredictions.keys().next().value);
      const impressionId=crypto.randomUUID();
      shownPredictions.set(impression,impressionId);
      questions.forEach((questionText,index)=>log('predicted_question_shown',{impressionId,questionText,index}));
    };
    for(const [index,questionText] of questions.entries()){
      const chip=document.createElement('button');chip.type='button';chip.textContent=questionText;
      if(signalFamily)chip.dataset.predictedQuestion=String(index);
      chip.disabled=next.busy||next.supportBusy;
      chip.onclick=async()=>{
        if(chip.disabled)return;
        chip.disabled=true;
        if(signalFamily){report();log('predicted_question_clicked',{impressionId:shownPredictions.get(impression),questionText,index});}
        try{
          if(manual)await submitQuestion({question:questionText,inputOrigin:'action_button',inputActionLabel:questionText});
          else await global.KnowledgeAssistant.askInTask(questionText,global.TaskSupport?.selectedQuestion||next.replyQuestionId,{inputOrigin:'action_button',inputActionLabel:questionText});
        } finally{chip.disabled=false;}
      };
      group.append(chip);
    }
    for(const target of pendingPredictions.keys())if(!target.isConnected){predictionExposure.unobserve(target);pendingPredictions.delete(target);}
    if(signalFamily&&!shownPredictions.has(impression)){
      pendingPredictions.set(group,report);predictionExposure.observe(group);
    }
    return group;
  }
  function openingQuestionButton(question) {
    const button=document.createElement('button');
    button.type='button';button.textContent=question;
    button.onclick=()=>sendPreset(button,question);
    return button;
  }
  let quickQuestionsRenderKey = "";
  function renderQuickQuestions() {
    const meta = courseMeta();
    const hidden = Boolean(
      quizAssistantLocked(meta)
      || els.input.disabled
      || conversationAtLimit()
      || messages.length > 0
      || pendingProactivePrompt
      || loadingHistory
    );
    const prediction=hidden?null:learnerQuestionPrediction(meta);
    const suggestions=prediction?.questions.slice(0,3)||[];
    const renderKey = JSON.stringify([hidden, meta.unitId, meta.sceneType, prediction?.signalFamily, suggestions]);
    if (renderKey === quickQuestionsRenderKey) return;
    quickQuestionsRenderKey = renderKey;
    els.quick.replaceChildren();
    if (hidden) {
      els.quick.hidden = true;
      return;
    }
    els.quick.hidden = false;
    const guessed=prediction?.signalFamily&&createPredictedQuestions({...designSpaceSnapshot(),prediction},{manual:true});
    if(guessed)els.quick.append(guessed);else els.quick.append(...suggestions.map(openingQuestionButton));
  }

  function quizQuestionContextNode(context) {
    if(!context?.questionId||!courseMeta().quizSubmitted)return null;
    const section=document.createElement('details');section.className='support-question-context';
    const title=document.createElement('summary');title.textContent=`查看第 ${context.position} 题和我的作答`;
    const question=document.createElement('p');setQuestionMathContent(question,context.question||'');
    const response=document.createElement('p');setQuestionMathContent(response,'你提交的回答：'+(context.studentResponse||'未作答'));
    const locate=document.createElement('button');locate.type='button';locate.className='support-question-locate';locate.textContent='定位到这道题';
    locate.onclick=()=>{const card=[...document.querySelectorAll('.question-card[data-question]')].find(n=>n.dataset.question===context.questionId);if(card){card.tabIndex=-1;card.scrollIntoView({block:'start'});card.focus({preventScroll:true});}};
    section.append(title,question,response,locate);return section;
  }

  function turnFollowups(turn) {
    const bound=turn?.interventionId || turn?.contextRef?.proactiveInterventionId;
    const recent=proactiveScopeState(courseMeta())?.lifecycle?.lastTimedResponse;
    const saved=bound && recent?.interventionId===bound ? recent.supportFollowups : undefined;
    return turn?.supportFollowups ?? turn?.contextRef?.supportFollowups ?? saved ?? pendingProactivePrompt?.supportFollowups ?? proactiveDecision?.supportFollowups ?? proactiveStudy.researchControls?.profile?.supportFollowups ?? 1;
  }
  function promptReplyOptions(prompt) {
    const after=prompt.sourceMessageId?messages.findIndex(m=>m.id===prompt.sourceMessageId)+1:0;
    const answered=prompt.interventionId&&messages.slice(after).some(m=>m.role==='assistant'&&!m.error&&!m.streaming&&m.contextRef?.proactiveInterventionId===prompt.interventionId);
    if(answered||!prompt.replyOptions?.length||turnFollowups(prompt)===0)return null;
    const replyOptions = document.createElement("div");
    replyOptions.className = "knowledge-proactive-reply-options";
    replyOptions.setAttribute("aria-label", "选择一个回答起点");
    const optionsHint = document.createElement("span");
    optionsHint.textContent = "选择一个想讨论的问题";
    replyOptions.appendChild(optionsHint);
    prompt.replyOptions.slice(0, 4).forEach((item) => {
      const option = String(item || "").trim();
      if (!option) return;
      const button = document.createElement("button");
      button.type = "button";
      setQuestionMathContent(button, option);
      button.disabled=isAsking;
      button.addEventListener("click", async () => {
        if(await sendPreset(button,option,{questionId:prompt.questionId||'',inputActionLabel:option}))
          track("knowledge_proactive_reply_option_selected",{action:prompt.action||'',option});
      });
      replyOptions.appendChild(button);
    });
    return replyOptions;
  }

  function proactivePromptNode(prompt, options = {}) {
    const article = document.createElement("article");
    article.className = "knowledge-message assistant knowledge-proactive-question";
    article.dataset.proactivePromptId = prompt?.id || "";
    const heading = document.createElement("div");
    const label = document.createElement("strong");
    label.textContent = {L2:'关键线索',L3:'分步引导',L5:'局部例子'}[prompt?.supportLevel] || '知点的讲解';
    heading.append(label);
    const body = document.createElement("p");
    body.className = "study-agent-prompt-body";
    setQuestionMathContent(body, prompt?.content || "");
    if(activePromptDecision(prompt)){
      body.dataset.supportBody=prompt.interventionId;
      const ownerKey=syncProactiveExposureOwner();
      promptExposureMonitor?.watch(body,{key:`${ownerKey}|${prompt.interventionId}|accepted-content`,metadata:{prompt},
        valid:()=>syncProactiveExposureOwner()===ownerKey&&designSpaceSnapshot().prompt?.id===prompt.id});
    }
    article.append(heading, body);
    const questionContext=quizQuestionContextNode(prompt?.questionContext);if(questionContext)article.append(questionContext);
    if (prompt?.contextSummary && !global.StudyEntry) {
      const evidence = document.createElement("div");
      evidence.className = "knowledge-proactive-evidence";
      evidence.setAttribute("aria-label", "本次复盘依据");
      setQuestionMathContent(evidence, prompt.contextSummary);
      article.appendChild(evidence);
    }
    const optionsNode=promptReplyOptions(prompt);if(optionsNode)article.append(optionsNode);
    if (options.dismissible&&!options.task) {
      const footer = document.createElement("footer");
      const meta=courseMeta();
      const returnButton=document.createElement('button');returnButton.type='button';returnButton.textContent='回课件试一试';
      returnButton.addEventListener('click',()=>global.TaskSupport?.returnToTask());
      const dismiss = document.createElement("button");
      dismiss.type = "button";
      dismiss.textContent = "结束本轮帮助";
      dismiss.addEventListener("click", async () => {
        if (prompt?.sourceMessageId) {
          const sourceMessage = messages.find((message) => message.id === prompt.sourceMessageId);
          if (sourceMessage) {
            dismiss.disabled=true;
            if(!await requestQuizReviewAction(sourceMessage, "stop")){dismiss.disabled=false;return;}
          }
        }
        if (pendingGeneratedDraft && els.input.value === pendingGeneratedDraft) {
          els.input.value = "";
          resizeComposer();
        }
        global.TaskSupport?.leaveConversation();
        global.KnowledgeAssistant.finishTaskDiscussion();
        track("knowledge_proactive_reply_skipped", {
          action: prompt?.action || "ask_clarification",
          unitId: prompt?.unitId || courseMeta().unitId
        });
      });
      // A quiz review has its own independent result and navigation. Don't
      // send the student into a lecture halfway through that help round.
      if (!meta.isQuiz) footer.append(returnButton);
      footer.append(dismiss);
      article.appendChild(footer);
    }
    return article;
  }

  function proactiveCheckFeedbackNode(feedback, { history=false }={}) {
    const article = document.createElement("article");
    article.className = `knowledge-message assistant knowledge-proactive-check-feedback is-${feedback.tone || "neutral"}`;
    const heading = document.createElement("div");
    const label = document.createElement("strong");
    const resultStatus=feedback.status || (feedback.tone==='success'?'correct':feedback.tone==='warning'?'incorrect':'');
    const notSubmitted=['skipped','declined'].includes(resultStatus);
    label.textContent = ({correct:'✓ 回答正确',incorrect:'这道检查题还需要再看看',skipped:'本轮帮助已结束',declined:'本轮帮助已结束'})[resultStatus] || feedback.title || "本次帮助";
    if (resultStatus === 'correct') label.className = 'answer-verdict-correct';
    heading.className='support-check-verdict';
    article.dataset.checkResult=resultStatus;
    heading.appendChild(label);
    const body = document.createElement("p");
    setQuestionMathContent(body, feedback.text||'');
    article.append(heading, body);
    if(feedback.scoringCorrection)article.append(document.createTextNode('已按图中 P、Q 的坐标重新核对这次作答。'));
    article.setAttribute('role','status');
    const details=document.createElement('dl');details.className='support-check-details';
    for(const [label,value] of [['题目',feedback.prompt],['你的选择',feedback.responseLabel],['正确答案',feedback.correctLabel],['理由',feedback.explanation]]) {
      if(!value||notSubmitted)continue;
      const term=document.createElement('dt'),description=document.createElement('dd');term.textContent=label;setQuestionMathContent(description,value);details.append(term,description);
    }
    if(details.childNodes.length)article.append(details);
    if(!history && feedback.tone!=='error'){
      if(!notSubmitted){
        const saved=document.createElement('p');saved.textContent='本次回答已保存。';article.append(saved);
      }
      if(feedback.questionId){const cards=[...document.querySelectorAll('.question-card[data-question]')],index=cards.findIndex(c=>c.dataset.question===feedback.questionId);if(index>=0){const context=document.createElement('p');context.textContent=`这是针对本次检测第 ${index+1} 题提供帮助后的独立练习，不改变原题的提交结果。`;article.append(context);}}
      const review=otherFormativeReviewNode(feedback.questionId);if(review)article.append(review);
      const quizReview=courseMeta().isQuiz;
      if(resultStatus==='incorrect'||resultStatus==='correct'&&!quizReview){
        const practice=document.createElement('button');
        practice.type='button';
        practice.textContent=quizReview?'回课件练习':resultStatus==='correct'?'回课件继续':'回当前关卡再试';
        practice.onclick=()=>global.TaskSupport?.returnToTask({questionId:feedback.questionId||''});
        article.append(practice);
      }
    }
    if(!history && feedback.id){
      const done=document.createElement('button');done.type='button';done.textContent=notSubmitted?'继续学习':'收起结果，继续学习';
      done.onclick=()=>acknowledgeCheckFeedback(feedback.id);article.append(done);
    }
    if(!history&&feedback.questionId&&global.TaskSupport?.selectedQuestion&&global.TaskSupport.selectedQuestion!==feedback.questionId){
      const saved=document.createElement('details'),label=document.createElement('summary');
      const index=[...document.querySelectorAll('.question-card[data-question]')].findIndex(n=>n.dataset.question===feedback.questionId);
      label.textContent=index>=0?`第 ${index+1} 题的检查结果（已保存）`:'上一题的检查结果（已保存）';saved.className='support-saved-check';saved.append(label,article);return saved;
    }
    return article;
  }

  function otherFormativeReviewNode(excludeId) {
    const meta=courseMeta(),unit=typeof getUnit==='function'?getUnit():null;
    if(!meta.isQuiz||!meta.quizSubmitted||unit?.assessmentPhase!=='formative'||typeof quizRecordsForUnit!=='function')return null;
    const records=new Map(quizRecordsForUnit(meta.unitId).map(r=>[r.questionId,r]));
    const questions=(unit.quizQuestions||unit.scene?.content?.questions||unit.questions||[]).filter(q=>q.id!==excludeId&&records.get(q.id)?.isCorrect===false);
    if(!questions.length)return null;
    const section=document.createElement('section');section.className='support-other-questions';
    const title=document.createElement('h4');title.textContent='接下来，看看其他错题';section.append(title);
    const hint=document.createElement('p');hint.textContent='点击题号，查看那道题的原题、你的回答和知点的讲解。';section.append(hint);
    for(const q of questions){const button=document.createElement('button');button.type='button';button.textContent=`请知点讲第 ${(unit.quizQuestions||unit.scene?.content?.questions||unit.questions).findIndex(item=>item.id===q.id)+1} 题`;
      button.disabled=proactiveCheckSubmitting||isAsking;button.onclick=()=>global.KnowledgeAssistant.askInTask('请带我检查这道题的关键关系，先给一个简短线索。',q.id);section.append(button);}
    return section;
  }

  function proactiveOfferReasoning(suggestion) {
    if(!global.SupportCycleUI?.reasoningDetails||!suggestion?.decisionId)return null;
    const depth={L1:'先帮你理清思路',L2:'先给一个线索',L3:'分成几个小步骤',L4:'带你做下一步',L5:'先看一个局部例子'}[suggestion.supportLevel];
    // `why` is written for researchers (adapter rationale); learners see the
    // observable trigger instead, and the raw text is kept in the view log.
    const position=suggestion.questionContext?.position;
    const lines=[
      position?`依据：本次检测第 ${position} 题已批改，你的回答与参考答案不一致。`:suggestion.kind==='mastery_enrichment'?'依据：你完成了本节核心互动，可以用刚掌握的关系试一道新任务。':suggestion.kind==='exploration_reflection'?'依据：你刚比较了两种情况，可以回看它们有什么不同。':'依据：你刚才的操作或作答里有一处可能需要再看看。',
      position?'时机：在你提交检测之后出现，没有打断作答。':'时机：在你完成当前这一步之后出现。',
      depth?`帮助程度：${depth}，来自当前的帮助设置。`:null,
      suggestion.followupConfirmationRequired?'接下来：如果还没弄懂，可以请知点再讲一步。':'你可以随时看看提示，或先自己试一试。'
    ];
    return global.SupportCycleUI.reasoningDetails({key:`${state.participant?.participantId||''}:${suggestion.decisionId}:task_offer`,lines,
      context:{surface:'task_offer',decisionId:suggestion.decisionId,unitId:suggestion.unitId||'',questionId:suggestion.questionContext?.questionId||suggestion.questionId||null,supportLevel:suggestion.supportLevel||null,kind:suggestion.kind||null,agentWhy:String(suggestion.why||'').slice(0,200)}});
  }

  function appendExampleDiagram(container,text,stageId){
    if(!stageId||!text||!global.StageExamples)return;
    for(let index=0;index<12;index++){
      const example=global.StageExamples.example(stageId,index);
      if(!example)return;
      if(!text.includes(example.text))continue;
      const figure=document.createElement('div');
      figure.className='zhidi-example-diagram';
      figure.dataset.exampleKind=example.kind;
      figure.setAttribute('role','group');
      figure.setAttribute('aria-label','例子中的数据对照');
      for(const [name,value] of example.rows){
        const row=document.createElement('div');
        const label=document.createElement('span'),result=document.createElement('strong');
        label.textContent=name;
        result.textContent=String(value);
        row.append(label,result);
        figure.append(row);
      }
      container.append(figure);
      return;
    }
  }

  function proactiveInlineOfferNode(suggestion, { recordShown = true } = {}) {
    const meta=courseMeta();
    global.SupportCycleUI?.markCuePresented?.(suggestion);
    const article = document.createElement("article");
    article.className = "knowledge-message assistant knowledge-proactive-inline-offer";
    article.dataset.proactiveDecisionId = suggestion.decisionId || "";
    const heading = document.createElement("div");
    const label = document.createElement("strong");
    const confirmFirst = proactiveOfferNeedsConfirmation(suggestion);
    const enrichmentCue=suggestion.kind==='mastery_enrichment'&&Boolean(global.LearningWorkspace?.openCoreExtension);
    label.textContent = enrichmentCue?'延伸挑战 · 选做':confirmFirst ? '要不要一起看看这一步？' : {
      L1: "说说你的思路", L2: "关键线索", L3: "分步引导", L4: "下一步怎么做", L5: "看个例子"
    }[suggestion.supportLevel] || "试试这一步";
    heading.append(label);
    const title = document.createElement("p");
    if (!confirmFirst) setQuestionMathContent(title, suggestion.title || "这里可能需要一个更小的切入点");
    const detail = document.createElement("div");
    detail.className = "knowledge-proactive-inline-offer-detail";
    if (!confirmFirst) setQuestionMathContent(detail, suggestion.body || "");
    const format=suggestion.presentationFormat || supportView.format || "plain";
    article.dataset.presentationFormat=format;
    const readingKey=`${state.participant?.participantId || ''}:${exposureGeneration}:${suggestion.decisionId || ''}`;
    if(proactiveReading.key!==readingKey)proactiveReading={key:readingKey,shown:1,expanded:null};
    const activityHost=document.createElement('div');activityHost.className='proactive-support-activity';
    function drawActivity(){
      activityHost.replaceChildren();
      const widget=global.SupportCycleUI?.renderActivity?.(suggestion.activity,suggestion.activityState,async command=>{
        let status=activityHost.querySelector(':scope > p[role="status"]');
        if(!status){status=document.createElement('p');status.setAttribute('role','status');activityHost.append(status);}
        status.textContent='正在保存操作…';
        activityHost.querySelectorAll('button,input').forEach(n=>n.disabled=true);
        try{
          const result=await global.KnowledgeAssistant.proactiveActivityRequest({decisionId:suggestion.decisionId,...command});
          suggestion.activityState=result.activityState;drawActivity();
          if(command.itemId)requestAnimationFrame(()=>{
            const current=document.querySelector(`[data-proactive-decision-id="${CSS.escape(suggestion.decisionId)}"] .proactive-support-activity`);
            current?.querySelector(`[data-support-choice="${CSS.escape(command.itemId)}"]`)?.focus({preventScroll:true});
            global.TaskSupport?.revealInPanel?.(current?.querySelector('.support-activity-detail'));
          });
        }
        catch(error){status.textContent=error.message||'操作未保存，请重试。';activityHost.querySelectorAll('button,input').forEach(n=>n.disabled=false);}
      },{message:suggestion.body,nextStep:suggestion.nextStep});if(widget)activityHost.append(widget);
    }
    if(!confirmFirst&&!enrichmentCue&&suggestion.activity&&suggestion.serverIssued)drawActivity();
    let content=detail;
    if(!confirmFirst&&format==="steps") {
      detail.replaceChildren();
      const parts=String(suggestion.body||"").match(/[^。！？\n]+[。！？]?|\n/g)||[String(suggestion.body||"")];
      let shown=Math.min(parts.length,proactiveReading.shown);
      const lines=parts.map((text,i)=>{const p=document.createElement("p");setQuestionMathContent(p,text);p.hidden=i>=shown;detail.append(p);return p;});
      const more=document.createElement("button");more.type="button";more.textContent="继续显示线索";more.hidden=shown>=lines.length;
      more.addEventListener("click",()=>{if(lines[shown])lines[shown++].hidden=false;proactiveReading.shown=shown;more.hidden=shown>=lines.length;
        activityHost.hidden=shown<lines.length;
        track("proactive_content_step",{decisionId:suggestion.decisionId,shown,total:lines.length});});
      activityHost.hidden=shown<lines.length;
      detail.append(more);
    }else if(format==="bubble") {
      detail.setAttribute("role","note");detail.setAttribute("aria-label","知点的学习线索");
    }
    if(!confirmFirst&&!enrichmentCue&&format!=='steps')appendExampleDiagram(detail,suggestion.body,suggestion.stageId);
    if(activityHost.childNodes.length){
      const steps=document.createElement('details'),summary=document.createElement('summary'),reading=proactiveReading;
      steps.className='support-activity-details';steps.open=Boolean(reading.activityOpen);
      summary.textContent=suggestion.supportLevel==='L5'?'查看例子中的可选操作':'查看辅助步骤';
      summary.onclick=()=>{reading.activityOpen=!steps.open;};
      steps.ontoggle=()=>{if(steps.isConnected)reading.activityOpen=steps.open;};
      steps.append(summary,activityHost);detail.append(steps);
    }
    if(confirmFirst) {
      detail.textContent=suggestion.invitation||(suggestion.questionContext?.position
        ?`要和知点一起核对第 ${suggestion.questionContext.position} 题的作答吗？`
        :'要和知点一起核对这一步吗？');
    }
    else if(format==="disclosure") {
      const wrapper=document.createElement("div"), toggle=document.createElement("button");
      toggle.type="button";
      if(proactiveReading.expanded===null)proactiveReading.expanded=Boolean(suggestion.authority?.autoExpanded && suggestion.authority?.receiptId);
      detail.hidden=!proactiveReading.expanded;
      const update=()=>{toggle.textContent=detail.hidden?"查看简短提示":"收起简短提示";toggle.setAttribute("aria-expanded",String(!detail.hidden));};
      toggle.addEventListener("click",()=>{detail.hidden=!detail.hidden;proactiveReading.expanded=!detail.hidden;update();
        track("proactive_content_toggled",{decisionId:suggestion.decisionId,expanded:!detail.hidden,format});});
      update();wrapper.append(toggle,detail);content=wrapper;
    }
    const actions = document.createElement("footer");
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", "回应知点邀请");
    const accept = document.createElement("button");
    accept.type = "button";
    accept.className="support-primary-action";
    accept.textContent = suggestion.followupConfirmationRequired?'还没弄懂，继续讲解':suggestion.action==='switch_representation'?(suggestion.actionLabel||'打开推荐课件'):suggestion.authority?.level==='A2'?'我想继续提问':'请知点点拨一下';
    // 内联卡也要走同一套「先说理由」流程：如果走对话流的学生不必说理由，
    // 两条路径的 Hint Justification Rate 就不可比，等于给自己开了个后门。
    const justify = proactiveJustificationForm(suggestion);
    const justificationAlreadyOpen = proactiveJustificationState(suggestion)?.open === true;
    justify.hidden = !justificationAlreadyOpen;
    actions.hidden = justificationAlreadyOpen;
    accept.addEventListener("click", () => {
      // A click is an explicit interaction receipt. It does not satisfy the
      // separate 50%-for-1-second visibility measurement.
      if (!markProactiveSuggestionShown(suggestion, { interaction: "accept" })) return;
      if (proactiveJustificationRequired(suggestion)) {
        revealProactiveJustification(suggestion, justify, actions);
        return;
      }
      acceptProactiveSuggestion({ justificationRequested: false });
    });
    const isCue = suggestion.authority?.level === 'A2'
      && !suggestion.followupConfirmationRequired
      && suggestion.action !== 'switch_representation';
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.textContent = enrichmentCue?'暂不挑战':isCue ? '结束本轮帮助' : meta.isQuiz ? '我自己看解析' : '我先自己试';
    dismiss.addEventListener("click", () => {
      dismissProactiveSuggestion(isCue ? "cue_closed" : "dismiss");
    });
    actions.append(accept, dismiss);
    if(isCue){
      const back=document.createElement('button');back.type='button';back.className='is-primary';
      back.textContent=enrichmentCue?'试试延伸挑战':meta.isQuiz||recordShown?'回课件练习':'← 回到题目自己试';
      accept.classList.remove('is-primary');
      back.addEventListener('click',async()=>{
        const currentSnapshot=designSpaceSnapshot();
        if(enrichmentCue){
          const origin={origin:'proactive_decision',decisionId:suggestion.decisionId,interventionId:suggestion.interventionId||'',purpose:'enrichment_opportunity',initiation:'agent_cue',profileRevision:currentSnapshot.researchControls?.revision??null};
          if(proactiveDecision?.decisionId!==suggestion.decisionId||!await dismissProactiveSuggestion('cue_closed'))return;
          if(global.LearningWorkspace.openCoreExtension(origin)){
            track('proactive_extension_opened',{decisionId:suggestion.decisionId,scopeKey:proactiveScopeKey(courseMeta()),originContext:origin});
          }else global.LearningWorkspace.announceSupportAction('挑战还没打开，请从本节的「延伸挑战」再试一次。');
          return;
        }
        track('proactive_return_to_task',{decisionId:suggestion.decisionId,scopeKey:proactiveScopeKey(courseMeta())});
        global.TaskSupport?.returnToTask({questionId:suggestion.questionId||''});
      });
      actions.removeAttribute('aria-label');actions.prepend(back);
      if(enrichmentCue||!recordShown)accept.remove();
      if(!recordShown&&!enrichmentCue){actions.dataset.zhidiCueActions='';actions.className='zhidi-footer-actions';dismiss.classList.add('support-quiet-action');}
    }else if(!suggestion.followupConfirmationRequired&&suggestion.serverIssued){
      const later=document.createElement('button');later.type='button';later.textContent='加入待复盘';later.onclick=snoozeProactiveSuggestion;actions.append(later);
    }
    if(proactiveChoiceSaving)for(const button of actions.querySelectorAll('button'))button.disabled=true;
    if(!confirmFirst)article.append(heading);
    const challenge=enrichmentCue&&global.CoreAdvancedChallengeContent?.tasks[suggestion.unitId||proactiveScopeKey(courseMeta())];
    if(challenge&&!confirmFirst){
      const premise=document.createElement('p');
      premise.className='proactive-challenge-premise';
      premise.textContent=challenge.invitation;
      article.append(premise);
    }
    if(!enrichmentCue||confirmFirst)article.append(content,justify);
    article.append(actions);
    const choiceStatus=designSpaceSnapshot().taskError;
    if(choiceStatus && !article.querySelector('.task-response-status')){
      const status=document.createElement('p');status.className='task-response-status';status.setAttribute('role','status');
      status.textContent=choiceStatus;article.append(status);
    }
    const starters=isCue&&!enrichmentCue&&promptReplyOptions(suggestion);if(starters)article.append(starters);
    const reasoning=!enrichmentCue&&proactiveOfferReasoning(suggestion);
    if(reasoning){
      if(confirmFirst){
        reasoning.classList.add('support-invitation-disclosure');
        reasoning.querySelector('summary').textContent='为什么现在提醒？ · 换个问题问';
        const starters=createPredictedQuestions(designSpaceSnapshot(),{fallback:true});
        if(starters)reasoning.append(starters);
      }
      article.append(reasoning);
    }
    if(!enrichmentCue&&suggestion.authority?.level==='A2'&&suggestion.assistanceActions?.length){
      const tools=global.SupportCycleUI?.renderAssistance(designSpaceSnapshot(),{
        id:suggestion.decisionId,rounds:1,status:'offered',assistanceActions:suggestion.assistanceActions,toolActions:suggestion.toolActions||[]
      },command=>global.KnowledgeAssistant.proactiveActivityRequest({decisionId:suggestion.decisionId,action:'tool',toolId:command.toolId,operation:command.operation}));
      if(tools)article.append(tools);
    }
    const questionContext=quizQuestionContextNode(suggestion.questionContext);if(questionContext)article.append(questionContext);
    if(suggestion.authority?.autoExpanded && suggestion.authority.receiptId) {
      const undo=document.createElement("button");undo.type="button";undo.textContent="撤销自动展开";
      undo.addEventListener("click",async()=>{
        undo.disabled=true;
        try{
          await global.KnowledgeAssistant.agentRuntimeRequest({action:"undo",id:suggestion.authority.receiptId});
          if(proactiveDecision?.decisionId===suggestion.decisionId)proactiveDecision.authority={...suggestion.authority,autoExpanded:false};
          render();
        }catch(error){undo.disabled=false;undo.textContent=error.message;}
      });article.append(undo);
    }
    const learnerOptions = suggestion.learnerOptions || {};
    if (
      learnerOptions.canRequestAlternative === true
      || learnerOptions.canMuteScope === true
    ) {
      const secondary = document.createElement("div");
      secondary.className = "knowledge-proactive-inline-options";
      if (learnerOptions.canRequestAlternative === true && turnFollowups(suggestion)>0) {
        const alternative = document.createElement("button");
        alternative.type = "button";
        alternative.textContent = "换一种帮助";
        alternative.disabled = proactiveChoiceSaving;
        alternative.addEventListener("click", requestProactiveAlternative);
        secondary.appendChild(alternative);
      }
      if (learnerOptions.canMuteScope === true) {
        const mute = document.createElement("button");
        mute.type = "button";
        mute.textContent = "本节免打扰";
        mute.title = "仍可主动提问，也可在右侧知点栏恢复主动提醒。";
        mute.disabled = proactiveChoiceSaving;
        mute.addEventListener("click", () => {
          if (!markProactiveSuggestionShown(suggestion, { interaction: "mute_scope" })) return;
          updateProactiveScopePreference("off");
        });
        secondary.appendChild(mute);
      }
      (confirmFirst&&reasoning||article).appendChild(secondary);
    }
    if (recordShown) observeProactiveOffer(article, suggestion, { placement: "sidebar", modality: "tip" });
    return article;
  }

  async function submitProactiveVerification(check, options = {}) {
    const meta = courseMeta();
    const owner=state.authToken,generation=exposureGeneration;
    const scopeKey = proactiveScopeKey(meta);
    const declined = options.declined === true;
    const binding=options.binding;
    if(binding&&(binding.token!==state.authToken||binding.key!==learnerDraftKey('check',check?.id,meta)||binding.unitId!==meta.unitId||binding.scopeKey!==scopeKey)){
      setStatus('学习位置或账号已变化，请返回原来的独立检查；已选回答仍保留。','warning');render();return false;
    }
    const selected=binding?binding.selection:proactiveCheckSelection;
    if (
      proactiveCheckSubmitting
      || !check?.id
      || !scopeKey
      || (!declined && (!selected || binding&&!check.options.some(o=>o.value===selected)))
    ) return false;
    proactiveCheckSubmitting = true;
    renderMessages();
    try {
      const response = await fetch("api/learning/proactive/check", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.authToken}`
        },
        body: JSON.stringify({
          chapterId: meta.chapterId,
          unitId: meta.unitId,
          scopeKey,
          sceneType: meta.sceneType,
          checkId: check.id,
          response: declined ? "" : selected,
          resolution: declined ? "declined" : "",
          durationMs: proactiveCheckStartedAt
            ? Math.max(0, Date.now() - proactiveCheckStartedAt)
            : 0,
          contextRef: {
            kind: "proactive_verification",
            scope: meta.isQuiz ? "quiz" : "lesson",
            chapterId: meta.chapterId,
            unitId: meta.unitId,
            knowledgePointId: meta.knowledgePointId
          }
        })
      });
      const payload = await response.json().catch(() => ({}));
      if(owner!==state.authToken||generation!==exposureGeneration||binding&&binding.key!==learnerDraftKey('check',check.id,meta))return false;
      if (!response.ok || payload.ok === false) {
        const error = new Error(payload.message || "这道检查题暂时无法提交。");
        error.code = payload.code || "";
        throw error;
      }
      if (payload.study) {
        applyProactiveStudy({
          ...payload.study,
          managed: true,
          candidateCollectionEnabled: payload.study.mode !== "off"
        }, meta);
      }
      const result = payload.checkResult || {};
      try{localStorage.removeItem(learnerDraftKey('check',check.id,meta));}catch{}
      const decision = payload.decision || {};
      const nextSupportAuthorized = decision.intervene
        && decision.action !== "stay_silent"
        && serverAuthorizedProactiveDecision(payload, meta);
      proactiveCheckFeedback = feedbackFromResult({
        ...result,checkId:result.checkId||check.id,at:result.at||new Date().toISOString(),
        unitId:meta.unitId,sceneType:meta.sceneType||'slide'
      },scopeKey);
      if(result.status==='incorrect'&&nextSupportAuthorized){
        proactiveCheckFeedback.text='对照理由，再回课件练一次，或点「还没弄懂，继续讲解」。';
      }
      global.TaskSupport?.leaveConversation();
      if (nextSupportAuthorized) {
        proactiveDecision = {
          ...decision,
          id: `verification:${result.attemptId || check.id}`,
          decisionId: payload.decisionId || "",
          kind: "independent_attempt_outcome",
          unitId: meta.unitId,
          sceneType: meta.sceneType || 'slide',
          createdAt: new Date().toISOString(),
          interventionId: payload.interventionId || "",
          serverIssued: true
        };
        proactiveCandidateId = proactiveDecision.id;
      } else {
        proactiveDecision = null;
        proactiveCandidateId = "";
      }
      track("knowledge_proactive_verification_resolved", {
        checkId: check.id,
        supportLevel: check.supportLevel || "",
        result: result.status || "",
        decisionId: payload.decisionId || "",
        interventionId: payload.interventionId || "",
        deliveryDecision: payload.study?.deliveryDecision || "stay_silent",
        unitId: meta.unitId
      });
      render();
      return true;
    } catch (error) {
      if(owner!==state.authToken||generation!==exposureGeneration||binding&&binding.key!==learnerDraftKey('check',check.id,meta))return false;
      proactiveCheckFeedback = {
        scopeKey,
        unitId: meta.unitId, sceneType: meta.sceneType || 'slide',
        tone: "error",
        title: "独立检查未提交",
        text: error.message || "请稍后再试。"
      };
      track("knowledge_proactive_verification_failed", {
        checkId: check.id,
        unitId: meta.unitId,
        reason: error.code || error.message || "request_failed"
      });
      render();
      return false;
    } finally {
      if(owner===state.authToken&&generation===exposureGeneration&&(!binding||binding.key===learnerDraftKey('check',check.id,meta))){proactiveCheckSubmitting = false;renderMessages();}
    }
  }

  function proactiveVerificationNode(check) {
    const meta=courseMeta(),binding={token:state.authToken,key:learnerDraftKey('check',check.id,meta),unitId:meta.unitId,scopeKey:proactiveScopeKey(meta),selection:proactiveCheckSelection};
    const article = document.createElement("article");
    article.className = "knowledge-message assistant knowledge-proactive-verification";
    article.dataset.independentCheck = 'true';
    article.dataset.proactiveCheckId = check.id || "";
    article.setAttribute('aria-label','独立检查');
    if(meta.unitType!=='quiz'){
      const heading=document.createElement('strong');
      heading.textContent='独立检查';
      article.append(heading);
    }
    const prompt = document.createElement("p");
    setQuestionMathContent(prompt, check.prompt || "");
    const options = document.createElement("div");
    options.className = "knowledge-proactive-verification-options";
    options.setAttribute("role", "radiogroup");
    (Array.isArray(check.options) ? check.options : []).forEach((item, optionIndex) => {
      const button = document.createElement("button");
      button.classList.toggle("unknown-choice-option", item.value === "__unknown__");
      button.type = "button";
      button.setAttribute("role", "radio");
      button.setAttribute(
        "aria-checked",
        proactiveCheckSelection === item.value ? "true" : "false"
      );
      button.classList.toggle(
        "is-selected",
        proactiveCheckSelection === item.value
      );
      button.disabled = proactiveCheckSubmitting;
      setQuestionMathContent(button, item.value === "__unknown__" ? "我不会" : `${String.fromCharCode(65+optionIndex)}. ${item.label || ""}`);
      button.addEventListener("click", () => {
        if(binding.token!==state.authToken||binding.key!==learnerDraftKey('check',check.id))return;
        binding.selection=item.value;
        proactiveCheckSelection = item.value;
        try{localStorage.setItem(learnerDraftKey('check',check.id),item.value);}catch{}
        proactiveCheckFeedback = null;
        // Keep the selected control in place: rebuilding the whole support
        // surface here moved focus and scrolled the workspace on every choice.
        for (const option of options.querySelectorAll('[role="radio"]')) {
          const selected = option === button;
          option.setAttribute('aria-checked', String(selected));
          option.classList.toggle('is-selected', selected);
        }
        submit.disabled = proactiveCheckSubmitting || !proactiveCheckSelection;
      });
      options.appendChild(button);
    });
    const actions = document.createElement("footer");
    const submit = document.createElement("button");
    submit.type = "button";
    submit.className = "is-primary";
    submit.disabled = proactiveCheckSubmitting || !proactiveCheckSelection;
    submit.textContent = proactiveCheckSubmitting ? "正在提交" : "提交检查";
    submit.addEventListener("click", () => {
      submitProactiveVerification(check,{binding});
    });
    const decline = document.createElement("button");
    decline.type = "button";
    decline.disabled = proactiveCheckSubmitting;
    decline.textContent = "跳过检查，结束帮助";
    decline.addEventListener("click", () => {
      submitProactiveVerification(check, { declined: true,binding });
    });
    actions.append(submit, decline);
    const help=document.createElement('p');help.textContent='选一个答案，再提交查看反馈。';
    article.append(help, prompt, options, actions);
    if(check.figure&&typeof renderAssessmentFigure==='function'){const figure=document.createElement('div');figure.innerHTML=renderAssessmentFigure(check.figure);if(figure.childNodes.length)article.insertBefore(figure,options);}
    return article;
  }

  function setMessageQuizReviewProgress(message, progress) {
    if (!message || !progress) return;
    message.guidance = {
      ...(message.guidance || {}),
      quizReviewProgress: { ...progress }
    };
    message.quizReviewFollowUp = { ...progress };
  }

  async function requestQuizReviewAction(message, action, panel = null) {
    const meta = courseMeta();
    if (!activeConversationId || !message?.id || !meta.unitId) {
      setStatus("这段复盘状态暂时不可用，请重新打开当前对话。", "warning");
      return false;
    }
    if (action === "next") {
      if(supportSurfaceOwnsContent()&&global.TaskSupport?.canSwitchQuestion&&!global.TaskSupport.canSwitchQuestion('')){
        setStatus("请先把当前题的帮助告一段落，再看下一题。", "warning");
        global.TaskSupport.locate();return false;
      }
      const input=supportSurfaceOwnsContent()?document.querySelector('.task-response-form textarea')||els.input:els.input;
      const existingDraft = input.value.trim();
      if (existingDraft && existingDraft !== pendingGeneratedDraft) {
        setStatus("输入框里还有未发送的内容；先发送或清空后再进入下一题。", "warning");
        input.focus({ preventScroll: true });
        return false;
      }
    }
    panel?.classList.add("is-loading");
    panel?.querySelectorAll("button").forEach((button) => {
      button.disabled = true;
    });
    try {
      const response = await fetch("api/learning/assistant/quiz-review/action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.authToken}`
        },
        body: JSON.stringify({
          chapterId: meta.chapterId,
          unitId: meta.unitId,
          sceneType: meta.sceneType,
          conversationId: activeConversationId,
          assistantMessageId: message.id,
          action
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        throw new Error(payload.message || "这一步复盘暂时无法继续。");
      }
      if (payload.progress) setMessageQuizReviewProgress(message, payload.progress);
      if (action === "stop") {
        if (pendingProactivePrompt?.sourceMessageId === message.id) {
          pendingProactivePrompt = null;
        }
        setStatus("本轮复盘已结束；你仍可围绕当前测验自由提问。", "");
        render();
        els.input.focus({ preventScroll: true });
        track("knowledge_quiz_review_stopped", {
          reviewIndex: payload.progress?.reviewIndex,
          reviewTotal: payload.progress?.reviewTotal
        });
        return true;
      }
      if (payload.done) {
        pendingProactivePrompt = null;
        setStatus(payload.completionMessage || "本轮错题已复盘完成。", "");
        render();
        els.input.focus({ preventScroll: true });
        track("knowledge_quiz_review_completed", {
          reviewTotal: payload.progress?.reviewTotal
        });
        return true;
      }
      if (!payload.prompt?.interventionId) {
        throw new Error("复盘上下文没有完整恢复，请稍后再试。");
      }
      pendingAssistantIntent = "";
      pendingGeneratedDraft = "";
      pendingProactivePrompt = {
        ...payload.prompt,
        visible: payload.prompt.visible !== false
      };
      if (action === "next") {
        els.input.value = "";
        resizeComposer();
        // The legacy button explicitly ends this question before advancing.
        if(!supportSurfaceOwnsContent())global.TaskSupport?.leaveConversation();
        global.TaskSupport?.openConversation(payload.prompt.questionId || "");
        setStatus("下一道错题已就位。先回答上面的诊断问题，再决定是否发送。", "");
      } else {
        setStatus("可以继续追问这一题；写好后由你决定是否发送。", "");
      }
      render();
      window.setTimeout(() => {
        const input=supportSurfaceOwnsContent()?document.querySelector('.task-response-form textarea'):els.input;
        input?.focus({ preventScroll: true });
      }, 0);
      track(`knowledge_quiz_review_${action}`, {
        reviewIndex: payload.progress?.targetReviewIndex,
        reviewTotal: payload.progress?.reviewTotal
      });
      return true;
    } catch (error) {
      setStatus(error.message || "这一步复盘暂时无法继续。", "error");
      return false;
    } finally {
      panel?.classList.remove("is-loading");
      panel?.querySelectorAll("button").forEach((button) => {
        button.disabled = false;
      });
    }
  }

  function quizReviewFollowUpNode(message, { actionable = true } = {}) {
    const followUp = message?.quizReviewFollowUp;
    const progress = followUp || message?.guidance?.quizReviewProgress || null;
    if (!progress || !actionable) return null;
    const panel = document.createElement("div");
    panel.className = "knowledge-quiz-review-follow-up";
    if (progress.done || progress.status === "completed") {
      panel.classList.add("is-complete");
      const complete = document.createElement("strong");
      complete.textContent = progress.completionMessage
        || `本轮 ${progress.reviewTotal || 0} 道错题已复盘完成。`;
      panel.appendChild(complete);
      return panel;
    }
    if ((progress.status || "awaiting_choice") !== "awaiting_choice") return null;
    if (turnFollowups(message)===0) {
      const choices=taskMessageActions(message);
      if(choices)return choices;
      const finish=document.createElement('button');
      finish.type='button';finish.textContent='结束本轮帮助';
      finish.onclick=()=>requestQuizReviewAction(message,'stop',panel);
      panel.append(finish);
      return panel;
    }
    const reviewIndex = Math.max(0, Number(progress.reviewIndex || 0));
    const reviewTotal = Math.max(1, Number(progress.reviewTotal || 1));
    const copy = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = `正在复盘第 ${reviewIndex + 1} / ${reviewTotal} 道错题`;
    const hint = document.createElement("small");
    hint.textContent = "可以继续追问，也可以先回课件自己试试。";
    copy.append(label, hint);
    const actions = document.createElement("div");

    const continueButton = document.createElement("button");
    continueButton.type = "button";
    continueButton.className = "continue";
    continueButton.textContent = "继续问";
    continueButton.addEventListener("click", () => {
      requestQuizReviewAction(message, "continue", panel);
    });

    const nextButton = document.createElement("button");
    nextButton.type = "button";
    nextButton.className = "primary";
    nextButton.textContent = "这题先告一段落，再看下一题";
    nextButton.addEventListener("click", () => {
      requestQuizReviewAction(message, "next", panel);
    });

    const stopButton = document.createElement("button");
    stopButton.type = "button";
    stopButton.className = "quiet";
    stopButton.textContent = "就到这";
    stopButton.addEventListener("click", () => {
      requestQuizReviewAction(message, "stop", panel);
    });

    actions.append(continueButton, nextButton, stopButton);
    panel.append(copy, actions);
    return panel;
  }

  async function acceptDirectCueForAction(studentQuestion=false){
    const s=designSpaceSnapshot(),offer=s.offer;
    if(!offer)return true;
    if(offer.action==='switch_representation'||(!studentQuestion&&(offer.authority?.level!=='A2'||proactiveOfferNeedsConfirmation(offer))))return false;
    if(!await acceptProactiveSuggestion({studentQuestion:studentQuestion||offer.authority?.level==='A2'}))return false;
    await proactiveResolutionChain;
    const now=designSpaceSnapshot();
    if(now.ownerKey!==s.ownerKey||now.generation!==s.generation||now.unitId!==s.unitId||now.sceneType!==s.sceneType)return false;
    if(!offer.serverIssued||now.policyState?.lifecycle?.activeDecisionId===offer.decisionId&&now.policyState.lifecycle.phase==='accepted_pending_response')return true;
    await loadProactiveStudy(courseMeta(),{force:true});
    const refreshed=designSpaceSnapshot();
    return refreshed.ownerKey===s.ownerKey&&refreshed.generation===s.generation&&refreshed.unitId===s.unitId&&refreshed.sceneType===s.sceneType&&refreshed.policyState?.lifecycle?.activeDecisionId===offer.decisionId&&refreshed.policyState.lifecycle.phase==='accepted_pending_response';
  }
  function taskMessageActions(message, { sticky=false }={}) {
    const s=designSpaceSnapshot(),meta=courseMeta();
    if(s.locked||s.check||s.busy||!s.active)return null;
    // A support cycle owns one set of next actions, shared by both placements.
    if(['offered','engaged'].includes(s.supportCycle?.status))return null;
    if(s.offer&&(proactiveOfferNeedsConfirmation(s.offer)||s.offer.action==='switch_representation'||s.offer.kind==='mastery_enrichment'))return null;
    const panel=document.createElement('section');panel.className='task-message-actions';panel.setAttribute('aria-label','选择下一步帮助');
    const questionId=message.contextRef?.questionId||message.guidance?.focusQuestionId||s.replyQuestionId;
    const life=s.policyState?.lifecycle||{};
    if(!sticky){const label=document.createElement('p');label.className='task-message-actions-label';label.textContent='接下来想怎么做？';panel.append(label);}
    const actions=document.createElement('div');actions.className='task-help-choices';
    const actionStatus=document.createElement('p');actionStatus.className='task-response-status';actionStatus.setAttribute('role','status');
    const add=(text,fn,disabled=false)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.disabled=disabled;b.onclick=async()=>{b.disabled=true;try{await fn();}catch(error){actionStatus.textContent=error.message||'暂未完成，请重试。';}finally{b.disabled=disabled;}};actions.append(b);return b;};
    const onRequest=s.researchControls?.profile?.followupPolicy==='on_request';
    const further=onRequest?'还没懂':'再拆细一点',example='看同类例子';
    const bound=s.offer?.interventionId||s.prompt?.interventionId||life.activeInterventionId;
    const used=s.taskMessages.filter(m=>m.role==='assistant'&&(!bound||m.contextRef?.proactiveInterventionId===bound)
      &&(!questionId||m.contextRef?.questionId===questionId)&&[further,example].includes(m.contextRef?.inputActionLabel)).length;
    if(used<turnFollowups(s.offer||s.prompt||message)){
      for(const label of onRequest?[further]:[further,example]){
        const question=label===example?'请举一个同类例子，说明这一步该怎样判断。':'请把刚才的提示拆成更小的步骤，告诉我先核对什么。';
        const chip=add(label,()=>global.KnowledgeAssistant.askInTask(question,questionId,{inputOrigin:'action_button',inputActionLabel:label}));chip.dataset.zhidiFollowup='';
      }
    }else if(!sticky&&!s.offer){
      add('回到题目自己试',()=>global.TaskSupport?.returnToTask());
    }
    const checkQuestionId=s.policyState?.checkContext?.questionId||s.prompt?.questionId||s.offer?.questionId||'';
    const policyCheck=(life.phase==='accepted_pending_response'||s.offer?.authority?.level==='A2'&&s.offer.serverIssued)&&(!meta.isQuiz||checkQuestionId===questionId);
    if(policyCheck){const check=add('用一道题独立检验',()=>global.KnowledgeAssistant.startTaskCheck());check.className='task-check-action';check.dataset.taskCheckAction='';}
    if(!sticky&&!s.offer)add('结束本轮帮助',()=>global.KnowledgeAssistant.finishTaskDiscussion());
    panel.append(actions,actionStatus);
    return panel;
  }

  function messageNode(message, options = {}) {
    const article = document.createElement("article");
    article.className = `knowledge-message ${message.role === "user" ? "user" : "assistant"}`;
    if (message.error) article.classList.add("error");
    article.dataset.messageId = message.id || "";
    const heading = document.createElement("div");
    const label = document.createElement("strong");
    label.textContent = message.role === "user" ? "你" : "知点";
    if (options.latestReply) {
      label.textContent = "最新回复";
      article.dataset.latestReply = "";
    }
    heading.appendChild(label);
    if (message.role === "assistant" && message.provider) {
      const badge = document.createElement("small");
      badge.textContent = ["mock","fallback","course-math-guard","grounding-guard","conversation-control"].includes(message.provider) ? "课程提示" : "AI 学习伙伴";
      heading.appendChild(badge);
    }
    const body = document.createElement(message.role === "assistant" ? "div" : "p");
    const messageText = message.content || (message.streaming ? message.streamingStatus||"正在组织解释…" : "");
    if (message.role === "assistant" && global.AssistantContent) {
      body.className = "assistant-content";
      global.AssistantContent.renderInto(body, messageText, { streaming: message.streaming === true });
    } else setQuestionMathContent(body, messageText);
    article.append(heading, body);
    if (message.role === "assistant" && !message.streaming && !message.error) {
      appendExampleDiagram(body,messageText,message.contextRef?.stageId);
      const guidance = message.guidance || {};
      const provenance = guidance.provenance || {};
      if (provenance.show && message.contextRef) {
        const source = document.createElement("div");
        source.className = "knowledge-message-source";
        source.setAttribute("data-knowledge-message-source", "true");
        source.classList.toggle("is-open", openMessageSourceId === message.id);
        const sourceButton = document.createElement("button");
        sourceButton.type = "button";
        sourceButton.textContent = provenance.label || "依据当前课件";
        sourceButton.title = "查看回答依据，并回到对应课件位置";
        sourceButton.setAttribute("aria-expanded", openMessageSourceId === message.id ? "true" : "false");
        sourceButton.addEventListener("click", () => {
          const nextOpen = openMessageSourceId !== message.id;
          openMessageSourceId = nextOpen ? message.id : "";
          if (nextOpen) useContext(message.contextRef, "message-source");
          else renderMessages();
        });
        const sourceDetail = document.createElement("span");
        sourceDetail.textContent = provenance.detail || provenance.sourceLabel || "当前学习位置";
        source.append(sourceButton, sourceDetail);
        article.appendChild(source);
      }
      if (!options.task && options.latestReply && turnFollowups(message)>0 && guidance.showUnderstandingCheck && Array.isArray(guidance.actions) && guidance.actions.length) {
        const actions = document.createElement("div");
        actions.className = "knowledge-message-actions";
        actions.setAttribute("data-knowledge-message-actions", "true");
        actions.setAttribute('aria-label','继续巩固');
        guidance.actions.forEach((intent) => {
          const button = document.createElement("button");
          button.type = "button";
          button.setAttribute("data-knowledge-self-check", intent === "self_check" ? "true" : "false");
          button.setAttribute("data-assistant-intent", intent);
          button.textContent = {
            self_check: "核对我的理解",
            rephrase: "换一种解释",
            practice: "出一道小题"
          }[intent] || intent;
          button.addEventListener("click", () => beginAssistantIntent(intent,button));
          actions.appendChild(button);
        });
        article.appendChild(actions);
      }
      const quizReviewFollowUp = options.task ? null : quizReviewFollowUpNode(message, {
        actionable: options.quizReviewActionable !== false
      });
      if (quizReviewFollowUp) article.appendChild(quizReviewFollowUp);
      if(options.task && options.actionable){const actions=taskMessageActions(message);if(actions)article.append(actions);}
      const latest=messages.filter(m=>m.role==='assistant').at(-1)?.id===message.id;
      if(!options.task&&(options.latestReply||latest)&&message.provider==='fallback'&&turnFollowups(message)>0){
        const notice=document.createElement('div');notice.className='zhidi-fallback-notice';
        const explanation=document.createElement('p');explanation.textContent='刚才连接不畅，先为你保留了课程提示。';
        const retry=document.createElement('button');retry.type='button';retry.textContent='让知点重新解释这一处';
        retry.disabled=isAsking;
        retry.onclick=()=>{
          if(isAsking)return;
          track('knowledge_fallback_followup',{responseId:message.id,questionId:message.contextRef?.questionId||'',scopeKey:proactiveScopeKey()});
          global.KnowledgeAssistant.askInTask('请重新解释刚才课程提示涉及的这一处，承接我原来的作答和当前内容，给出一个具体的新思路。',message.contextRef?.questionId||'',{inputOrigin:'action_button',inputActionLabel:'重新解释课程提示'});
        };
        notice.append(explanation,retry);article.append(notice);
      }
      const owner=syncProactiveExposureOwner(),unitId=courseMeta().unitId;
      // Measure the visible beginning, not whether the whole answer was read.
      queueMicrotask(()=>{if(!article.isConnected)return;answerExposureMonitor?.watch(body.firstElementChild||body,{
        key:`${owner}|${message.id}|answer_beginning`,
        valid:()=>owner===syncProactiveExposureOwner()&&courseMeta().unitId===unitId&&learningViewActive(),
        metadata:{messageId:message.id,questionId:message.contextRef?.questionId||'',requestId:message.contextRef?.requestId||'',
          proactiveInterventionId:message.contextRef?.proactiveInterventionId||''}
      });});
    }
    return article;
  }

  let messagesRenderKey = "", lastMessagesUnitId = "";
  let messagesPointerHeld = false, messagesClickGraceUntil = 0, messagesDeferredRender = false, messagesReleaseTimer = 0;
  const deferringMessagesRender = () => messagesPointerHeld || performance.now() < messagesClickGraceUntil;
  function flushMessagesRender() {
    if (deferringMessagesRender() || !messagesDeferredRender) return;
    messagesDeferredRender = false;
    renderMessages();
  }
  document.addEventListener("pointerdown", e => {
    if (els.messages?.isConnected && els.messages.contains(e.target)) {
      messagesPointerHeld = true;
      clearTimeout(messagesReleaseTimer);
    }
  }, true);
  for (const ev of ["pointerup", "pointercancel"]) {
    document.addEventListener(ev, () => {
      if (!messagesPointerHeld) return;
      messagesPointerHeld = false;
      messagesClickGraceUntil = performance.now() + 120;
      clearTimeout(messagesReleaseTimer);
      messagesReleaseTimer = setTimeout(() => { messagesClickGraceUntil = 0; flushMessagesRender(); }, 120);
    }, true);
  }
  document.addEventListener("click", () => {
    if (!messagesDeferredRender) return;
    clearTimeout(messagesReleaseTimer);
    messagesReleaseTimer = setTimeout(() => { messagesClickGraceUntil = 0; flushMessagesRender(); }, 20);
  }, true);
  function renderMessages() {
    scheduleDesignSpaceSync();
    const scrollViewport = els.scroll || els.messages;
    const previousScrollTop = scrollViewport.scrollTop;
    const latestReply=messages.filter(m=>m.role==="assistant").at(-1);
    const replyId=`${latestReply?.id||''}:${latestReply?.streaming?'streaming':'complete'}`;
    const newReply=els.messages.dataset.replyId!==replyId;
    const meta = courseMeta();
    const verificationCheck = syncProactiveCheckState(meta);
    const scopedFeedback = currentCheckFeedback(meta);
    const inlineOffer = isOpen
      && proactiveDecision?.serverIssued
      && proactiveDecision.unitId === meta.unitId
      && (proactiveDecision.sceneType || 'slide') === (meta.sceneType || 'slide')
      ? proactiveDecision
      : null;
    const hasProactiveContent = Boolean(
      verificationCheck
      || scopedFeedback
      || inlineOffer
    );
    const pending=pendingIndependentCheck(),history=checkFeedbackHistory(meta);
    const locatedSupport=supportSurfaceOwnsContent() && (hasProactiveContent || pending || global.SupportCycleUI?.active(designSpaceSnapshot().supportCycle));
    // Preserve focused/pressed controls when a context refresh has no visible changes.
    const renderKey = JSON.stringify([
      meta.unitId, messages, pendingProactivePrompt, loadingHistory,
      verificationCheck, scopedFeedback, inlineOffer, proactiveCheckSelection,
      proactiveCheckSubmitting, openMessageSourceId, supportView,pending,history,locatedSupport
    ]);
    if (renderKey === messagesRenderKey) return;
    const immediateReset = Boolean(verificationCheck || pending || meta.unitId !== lastMessagesUnitId || !isSignedInNow() || quizAssistantLocked(meta));
    if (immediateReset) {
      messagesPointerHeld = false;
      messagesClickGraceUntil = 0;
      messagesDeferredRender = false;
      clearTimeout(messagesReleaseTimer);
    } else if (!latestReply?.streaming && els.messages.isConnected && deferringMessagesRender()) {
      messagesDeferredRender = true;
      return;
    }
    messagesDeferredRender = false;
    lastMessagesUnitId = meta.unitId;
    messagesRenderKey = renderKey;
    els.messages.replaceChildren();
    if (verificationCheck || pending) {
      if (verificationCheck && !supportSurfaceOwnsContent()) els.messages.appendChild(proactiveVerificationNode(verificationCheck));
      else {
        const p=document.createElement('p');p.textContent='你可以完成这道独立检查，或结束本轮帮助后继续提问。';
        const b=document.createElement('button');b.type='button';b.textContent='返回独立检查';b.onclick=()=>global.KnowledgeAssistant.resumeIndependentCheck();
        els.messages.append(p,b);
      }
      if(scopedFeedback?.tone==='error')els.messages.append(proactiveCheckFeedbackNode(scopedFeedback));
      return;
    }
    if(locatedSupport){
      const p=document.createElement('p');p.textContent='这一步的知点帮助在学习内容旁。';
      const b=document.createElement('button');b.type='button';b.textContent='查看当前帮助与反馈';
      b.onclick=()=>{global.LearningWorkspace?.showTask?.();global.TaskSupport?.locate?.();};els.messages.append(p,b);
    }
    if (
      !messages.length
      && !pendingProactivePrompt
      && !loadingHistory
      && !hasProactiveContent && !locatedSupport
    ) {
      els.messages.appendChild(els.empty);
      els.empty.hidden = false;
    } else if (loadingHistory && !messages.length) {
      const loading = document.createElement("div");
      loading.className = "knowledge-history-loading";
      loading.innerHTML = "<span></span><span></span><span></span><p>正在恢复这个知识点的提问记录</p>";
      els.messages.appendChild(loading);
    } else {
      const latestAssistantMessage = [...messages].reverse().find((message) => (
        message.role === "assistant" && !message.streaming && !message.error
      ));
      messages.forEach((message) => {
        if (
          message.role === "user"
          && message.proactivePrompt
          && message.proactivePromptVisible !== false
        ) {
          els.messages.appendChild(proactivePromptNode({
            id: `history-${message.id || ""}`,
            content: message.proactivePrompt
          }));
        }
        els.messages.appendChild(messageNode(message, {
          latestReply: message === latestAssistantMessage,
          quizReviewActionable: message.id === latestAssistantMessage?.id
        }));
      });
      if (
        !supportSurfaceOwnsContent() && usableProactivePrompt(pendingProactivePrompt)
        && pendingProactivePrompt.visible !== false
      ) {
        els.messages.appendChild(proactivePromptNode(pendingProactivePrompt, { dismissible: true }));
      }
    }
    if (verificationCheck && !supportSurfaceOwnsContent()) {
      els.messages.appendChild(proactiveVerificationNode(verificationCheck));
    }
    if (scopedFeedback && !supportSurfaceOwnsContent()) {
      els.messages.appendChild(proactiveCheckFeedbackNode(scopedFeedback));
    }
    if (inlineOffer && !supportSurfaceOwnsContent()) {
      els.messages.appendChild(proactiveInlineOfferNode(inlineOffer));
    }
    if(history.length){
      const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='回看独立检查结果';details.append(summary);
      for(const feedback of history.slice(0,8))details.append(proactiveCheckFeedbackNode(feedback,{history:true}));
      els.messages.append(details);
    }
    // Replacing the message DOM can clamp scrollTop; never override a learner reading above.
    const answer=[...els.messages.querySelectorAll(".knowledge-message.assistant")].find(n=>n.dataset.messageId===latestReply?.id);
    const turnStart=answer?.previousElementSibling?.matches('.knowledge-message.user')?answer.previousElementSibling:answer;
    scrollViewport.scrollTop=newReply&&turnStart?turnStart.getBoundingClientRect().top-scrollViewport.getBoundingClientRect().top+scrollViewport.scrollTop-8:previousScrollTop;
    els.messages.dataset.replyId=replyId;
  }

  function renderProactiveOutcomeEntry() {
    const panel = els.proactiveOutcomesPanel;
    const button = els.proactiveOutcomesOpen;
    if (!panel || !button) return;
    const visible = Boolean(
      proactiveStudyManaged()
      && proactiveStudy.loaded
      && proactiveStudy.assignment
      && proactiveStudy.participation?.status === "enrolled"
      && proactiveOutcomes?.managed
      && isSignedInNow()
    );
    panel.hidden = !visible;
    if (!visible) {
      els.proactiveOutcomePathStages?.replaceChildren();
      return;
    }

    const stages = Array.isArray(proactiveOutcomes.stages)
      ? proactiveOutcomes.stages
      : [];
    renderProactiveOutcomePathStages(stages);
    const active = activeProactiveOutcomeSession();
    const available = stages.filter((stage) => stage.status === "available");
    const submitted = stages.filter((stage) => stage.status === "submitted");
    const withdrawn = stages.filter((stage) => stage.status === "withdrawn");
    const skipped = stages.filter((stage) => stage.status === "skipped");
    const expired = stages.filter((stage) => stage.status === "expired");
    const terminalCount = submitted.length + withdrawn.length + skipped.length + expired.length;
    panel.classList.toggle("is-active", Boolean(active));
    if (active) {
      const stage = stages.find((entry) => entry.id === active.stageId);
      const answered = Object.keys(active.responses || {}).length;
      els.proactiveOutcomesSummary.textContent = active.pausedAt
        ? `${stage?.label || "独立测量"}已暂时离开，草稿保留 ${answered}/${stage?.itemCount || 0} 题；继续时恢复同一会话。`
        : `${stage?.label || "独立测量"}进行中，已作答 ${answered}/${stage?.itemCount || 0} 题；知点暂时关闭。`;
      button.textContent = "继续作答";
      button.disabled = proactiveOutcomesLoading
        || proactiveOutcomesSubmitting
        || proactiveOutcomeWithdrawing;
      return;
    }
    if (available.length) {
      els.proactiveOutcomesSummary.textContent = `${available[0].label}已开放；每次只完成路径中的当前任务。`;
      button.textContent = "查看独立任务";
      button.disabled = proactiveOutcomesLoading
        || proactiveOutcomesSubmitting;
      return;
    }
    if (terminalCount === stages.length && stages.length) {
      els.proactiveOutcomesSummary.textContent = proactiveOutcomes.answerReviewReleased
        ? skipped.length || expired.length || withdrawn.length
          ? `独立测量路径已结束：提交 ${submitted.length} 项、跳过 ${skipped.length} 项、超窗 ${expired.length} 项；可回看已提交结果。`
          : "独立测量已全部完成，现在可以回看对错、答案和总分。"
        : "独立测量路径已结束，可以回看已提交阶段的作答。";
      button.textContent = "查看测量记录";
      button.disabled = false;
      return;
    }
    if (withdrawn.length) {
      els.proactiveOutcomesSummary.textContent = "本章存在已退出的测量阶段；失访状态已记录。";
      button.textContent = "查看任务状态";
      button.disabled = false;
      return;
    }
    const nextStage = stages.find((stage) => stage.unlockAt)
      || stages.find((stage) => stage.status === "locked");
    els.proactiveOutcomesSummary.textContent = nextStage?.reason
      || "完成章后测后开放；作答期间知点暂时关闭。";
    button.textContent = "尚未开放";
    button.disabled = true;
  }

  function renderProactiveParticipation() {
    const section = els.proactiveParticipation;
    if (!section) return;
    const visible = Boolean(
      proactiveStudyManaged()
      && proactiveStudy.loaded
      && isSignedInNow()
      && proactiveStudy.participation?.mode === "explicit-consent"
    );
    section.hidden = !visible;
    if (!visible) return;
    const participation = proactiveStudy.participation || {};
    const status = participation.status || "not_enrolled";
    if (status !== "enrolled") proactiveWithdrawalConfirming = false;
    els.proactiveParticipationTitle.textContent = "本章主动伴学研究";
    els.proactiveParticipationStatus.textContent = status === "withdrawn"
      ? global.ThreeArmStudyUI?.run?.status==='withdrawn'?"本轮研究学习已结束。":"已退出本章研究，可以继续普通学习。"
      : status === "enrolled"
        ? participation.mode === "explicit-consent"
          ? "已按当前研究说明记录自愿参加；可随时退出。"
          : "当前为工程试点记录；可随时退出，不影响正常学习。"
        : participation.ready === false
          ? "研究说明与同意版本尚未配置完成，当前不会分组或展示实验性主动提示。"
          : "尚未参加；不参加不会影响课程和普通知点提问。";

    const hasNotice = Boolean(participation.consentNoticeUrl);
    els.proactiveConsentLink.hidden = !hasNotice;
    if (hasNotice) {
      els.proactiveConsentLink.href = participation.consentNoticeUrl;
      els.proactiveConsentLink.textContent = `查看研究说明${
        participation.consentVersion
          ? `（${participation.consentVersion}）`
          : ""
      }`;
    } else {
      els.proactiveConsentLink.removeAttribute("href");
    }
    const canEnroll = participation.canEnroll === true;
    els.proactiveConsentConfirm.hidden = !canEnroll;
    els.proactiveConsentCheckbox.disabled = proactiveParticipationSaving;
    els.proactiveEnroll.hidden = !canEnroll;
    els.proactiveEnroll.disabled = proactiveParticipationSaving
      || !els.proactiveConsentCheckbox.checked;
    els.proactiveWithdraw.hidden = participation.canWithdraw !== true
      || proactiveWithdrawalConfirming;
    els.proactiveWithdraw.disabled = proactiveParticipationSaving;
    els.proactiveEnroll.textContent = proactiveParticipationSaving
      ? "正在记录"
      : "同意参加";
    els.proactiveWithdraw.textContent = proactiveParticipationSaving
      ? "正在保存"
      : "退出研究";
    els.proactiveWithdrawConfirmPanel.hidden = !(
      participation.canWithdraw === true
      && proactiveWithdrawalConfirming
    );
    els.proactiveWithdrawCancel.disabled = proactiveParticipationSaving;
    els.proactiveWithdrawConfirm.disabled = proactiveParticipationSaving;
    els.proactiveWithdrawConfirm.textContent = proactiveParticipationSaving
      ? "正在保存"
      : "确认退出";
  }

  function rehearsalConversationPending(meta = courseMeta()) {
    if(!global.LearnerSetup?.enrollment?.experiencePolicy || meta.isQuiz)return false;
    if(activeContext&&activeContext.kind!=='unit'&&activeContext.unitId===meta.unitId&&(activeContext.excerpt?.trim()||activeContext.latex||activeContext.semanticId))return false;
    const scope=meta.knowledgePointId||meta.unitId;
    const cycle=(proactiveStudy.supportCycles||[]).find(c=>c.scope===scope&&c.confirmedAt&&c.content);
    return !cycle && !usableProactivePrompt(pendingProactivePrompt,meta);
  }

  function renderUnit() {
    const meta = courseMeta();
    restoreComposerDraft(meta);
    const discussion=conceptDiscussionMeta(meta);
    const awaitingAgent=rehearsalConversationPending(meta);
    const quizLocked = quizAssistantLocked(meta);
    const measurementBlocked = Boolean(
      proactiveStudy.agentAssistanceBlocked
      || activeProactiveOutcomeSession()
      || proactiveVerificationCheck(meta)
    );
    const conversationLimited = conversationAtLimit();
    renderLauncherAvailability(meta);
    els.unit.textContent = discussion.knowledgePointLabel || discussion.unitLabel || "等待课件加载";
    els.unitDetail.textContent = discussion.conceptDiscussion?'前测已提交，可以讨论课程概念。':conversationLimited
      ? `这段对话已完成 ${CONVERSATION_TURN_LIMIT} 轮，请新建对话继续。`
      : meta.sceneType
      ? `${currentSceneLabel(meta)}`
      : meta.isQuiz
        ? meta.quizSubmitted
          ? "检测已提交，可以讨论作答。"
          : QUIZ_LOCKED_MESSAGE
        : awaitingAgent?"知点会在合适的时候邀请你讨论。":"";
    els.quizPolicy.hidden = !quizLocked;
    root.classList.toggle("is-unavailable", !meta.supported || !isSignedInNow());
    els.input.disabled = !meta.supported
      || !isSignedInNow()
      || quizLocked
      || measurementBlocked
      || awaitingAgent
      || conversationLimited;
    els.input.placeholder = !isSignedInNow() ? "登录后可以提问" : !meta.supported ? "当前页面暂不支持提问" : awaitingAgent
      ? "知点主动提供帮助后可继续讨论"
      : measurementBlocked
      ? "独立测量期间暂停知点"
      : quizLocked
      ? "提交测验后可继续提问"
      : conversationLimited
        ? "本段对话已满，请新建对话"
        : pendingProactivePrompt?.reviewAction === "continue"
          ? "继续问这一题……"
          : pendingProactivePrompt || messages.at(-1)?.role === "assistant"
            ? "继续追问…"
            : "输入你的问题…";
    els.send.disabled = els.input.disabled || isAsking || (provider.live && quota.remaining <= 0);
    let cancel = els.form.querySelector('[data-cancel-response]');
    if(!cancel){cancel=document.createElement('button');cancel.type='button';cancel.dataset.cancelResponse='';cancel.textContent='停止等待';cancel.setAttribute('aria-label','停止等待，继续学习');cancel.onclick=()=>cancelResponse();els.form.append(cancel);}
    cancel.hidden=!activeRequest;
    if (els.input.disabled) els.unitDetail.textContent = els.input.placeholder;
    els.unitDetail.hidden=!els.unitDetail.textContent.trim()||els.unitDetail.textContent==='当前课件'||els.unitDetail.textContent===els.unit.textContent;
    els.empty.querySelector('strong').textContent=els.input.disabled?(awaitingAgent?'继续当前任务吧，知点会在合适时机出现。':'先继续当前学习'):'从一个问题开始';
    els.pick.disabled = discussion.conceptDiscussion || !meta.supported
      || !isSignedInNow()
      || quizLocked
      || measurementBlocked;
    els.selectionAsk.disabled = discussion.conceptDiscussion || quizLocked
      || measurementBlocked
      || conversationLimited;
    els.selectionAsk.title = measurementBlocked
      ? "独立测量期间暂停知点"
      : quizLocked
      ? QUIZ_LOCKED_MESSAGE
      : conversationLimited
        ? "本段对话已满，请新建对话继续"
        : "围绕选中内容询问知点";
    const scopeMuted = proactiveScopeMuted(meta);
    const scopeToggleAvailable = canToggleProactiveScope(meta) && !measurementBlocked;
    els.proactivePreference.hidden = !scopeToggleAvailable;
    els.proactivePreferenceTitle.textContent = scopeMuted ? '本节免打扰已开启' : '主动提醒';
    els.proactivePreferenceStatus.textContent = scopeMuted
      ? '你仍可向知点提问。' : '免打扰只在本节生效，你仍可向知点提问。';
    els.scopeMute.hidden = scopeMuted;
    els.scopeMute.disabled = proactiveChoiceSaving;
    els.proactiveScopeRestore.hidden = !scopeMuted;
    els.proactiveScopeRestore.disabled = proactiveChoiceSaving;
    renderProactiveParticipation();
    renderProactiveOutcomeEntry();
  }

  function render() {
    root.classList.toggle("is-open", isOpen);
    els.panel.setAttribute("aria-hidden", isOpen ? "false" : "true");
    els.launcher.setAttribute("aria-expanded", isOpen ? "true" : "false");
    renderProvider();
    renderUnit();
    renderContext();
    renderEcho();
    renderQuickQuestions();
    renderMessages();
    renderWorkspace();
    renderQuota();
    renderProactiveSuggestion();
    renderNoteSyncStatus();
    renderProactiveOutcomes();
    global.dispatchEvent(new CustomEvent("cq:workspace-data-change"));
  }

  function hideNoteEditor(options = {}) {
    cancelNoteTextDrag();
    CoursewareContext.setNoteDropEnabled(false);
    noteEditorOwner = '';
    noteEditorSelection = null;
    editingNoteId = "";
    selectedNoteColor = "amber";
    els.noteEditor.hidden = true;
    els.noteInput.value = "";
    els.noteDelete.hidden = true;
    if (options.keepPending !== true) pendingSelection = null;
  }

  function hideSelectionAction(options = {}) {
    els.selectionToolbar.hidden = true;
    if (options.keepEditor !== true) hideNoteEditor({ keepPending: options.keepPending });
    if (options.keepPending !== true) pendingSelection = null;
  }

  function floatingPosition(rect, width, height, gap = 10) {
    const viewportWidth = Math.max(global.innerWidth || 0, width + 16);
    const viewportHeight = Math.max(global.innerHeight || 0, height + 16);
    const center = Number(rect.left || 0) + Number(rect.width || 0) / 2;
    const left = Math.max(8, Math.min(viewportWidth - width - 8, center - width / 2));
    const topEdge = Number(rect.top || 0);
    const bottomEdge = Number(rect.bottom || rect.top || 0);
    const desiredTop = topEdge >= height + gap + 8
      ? topEdge - height - gap
      : bottomEdge + gap;
    const top = Math.max(8, Math.min(viewportHeight - height - 8, desiredTop));
    return { left: Math.round(left), top: Math.round(top) };
  }

  function placeFloatingElement(element, rect, width, estimatedHeight, gap = 10) {
    const apply = (height) => {
      const position = floatingPosition(rect, element.offsetWidth || width, height, gap);
      element.style.left = `${position.left}px`;
      element.style.top = `${position.top}px`;
    };
    apply(estimatedHeight);
    window.requestAnimationFrame(() => {
      if (element.hidden) return;
      apply(element.offsetHeight || estimatedHeight);
    });
  }

  function showSelectionAction(payload) {
    if (!payload?.contextRef || !payload.rect) return;
    pendingSelection = payload;
    // Selecting more source text must not discard the open note or its anchor.
    if (els.noteEditor.hidden) noteEditorSelection = null;
    els.selectionToolbar.hidden = false;
    placeFloatingElement(els.selectionToolbar, payload.rect, 214, 44, 9);
  }

  function renderNoteColorChoice() {
    els.noteColors.querySelectorAll("[data-note-color]").forEach((button) => {
      button.setAttribute(
        "aria-pressed",
        button.dataset.noteColor === selectedNoteColor ? "true" : "false"
      );
    });
    els.noteEditor.dataset.noteColor = selectedNoteColor;
  }

  function matchingNoteForSelection(selection) {
    if (!selection?.locator) return null;
    return Notes.findMatchingNote(localStorage, {
      ownerKey: noteOwnerKey(),
      unitId: courseMeta().unitId
    }, selection.locator);
  }

  function showNoteEditor(selection = pendingSelection, existingNote = null) {
    if (!selection?.contextRef || !selection.rect) return;
    if (!els.noteEditor.hidden && noteEditorSelection && !existingNote) {
      els.selectionToolbar.hidden = true;
      els.noteInput.focus({ preventScroll: true });
      return;
    }
    const note = existingNote || matchingNoteForSelection(selection);
    noteEditorSelection = selection;
    noteEditorOwner = noteDropOwner();
    editingNoteId = note?.id || "";
    selectedNoteColor = note?.color || "amber";
    els.selectionToolbar.hidden = true;
    els.noteExcerpt.textContent = note?.excerpt
      || selection.contextRef.excerpt
      || selection.contextRef.latex
      || selection.contextRef.label
      || "当前选中的课件内容";
    els.noteInput.value = note?.note || "";
    els.noteInput.placeholder = '写下你的笔记，或把课件文字拖到这里…';
    els.noteDelete.hidden = !editingNoteId;
    renderNoteColorChoice();
    els.noteEditor.hidden = false;
    CoursewareContext.setNoteDropEnabled(noteDropAllowed());
    els.noteEditor.dataset.workspace = selection.workspace ? "true" : "false";
    renderNoteSyncStatus();
    placeFloatingElement(els.noteEditor, selection.rect, 420, 390, 11);
    window.setTimeout(() => els.noteInput.focus({ preventScroll: true }), 0);
  }

  function noteDropOwner() {
    const meta = courseMeta();
    return [noteOwnerKey(), meta.chapterId, meta.unitId, meta.sceneType, global.ThreeArmStudyUI?.run?.id || ''].join('|');
  }

  function noteDropAllowed() {
    return !document.hidden && !els.noteEditor.hidden && els.noteInput.checkVisibility()
      && noteEditorOwner === noteDropOwner() && isSignedInNow()
      && (!noteEditorSelection?.frame || noteEditorSelection.frame.isConnected)
      && !quizAssistantLocked() && !pendingIndependentCheck()
      && !activeProactiveOutcomeSession() && !global.ThreeArmStudyUI?.judgmentActive;
  }

  function appendNoteText(value) {
    if (!noteDropAllowed()) return false;
    const text = String(value || '').replace(/\u0000/g, '').trim();
    const existing = els.noteInput.value;
    const separator = existing && !existing.endsWith('\n') ? '\n' : '';
    const available = Math.max(0, els.noteInput.maxLength - existing.length - separator.length);
    const appended = text.slice(0, available).replace(/[\uD800-\uDBFF]$/, '');
    if (!appended) return false;
    els.noteInput.value = existing + separator + appended;
    els.noteInput.dispatchEvent(new Event('input', { bubbles: true }));
    els.noteInput.focus({ preventScroll: true });
    els.noteInput.setSelectionRange(els.noteInput.value.length, els.noteInput.value.length);
    track('knowledge_note_text_dropped', { characters: appended.length, truncated: appended.length < text.length });
    return true;
  }

  function cancelNoteTextDrag() {
    if (!noteTextDrag) return;
    clearTimeout(noteTextDrag.timeout);
    noteTextDrag.layer.remove();
    noteTextDrag = null;
    els.noteEditor.classList.remove('is-drop-target');
  }

  function beginNoteTextDrag(payload) {
    if (!noteDropAllowed() || !payload.valid?.()) return;
    cancelNoteTextDrag();
    els.selectionToolbar.hidden = true;
    const layer = document.createElement('div');
    layer.className = 'knowledge-note-drag-layer';
    layer.tabIndex = -1;
    layer.setAttribute('aria-label', '拖动选中文字；松开到笔记输入框，按 Esc 取消');
    const drag = { layer, payload, owner: noteEditorOwner, moved: false, timeout: setTimeout(cancelNoteTextDrag, 15000) };
    noteTextDrag = drag;
    const inside = event => {
      const rect = els.noteInput.getBoundingClientRect();
      return event.clientX >= rect.left && event.clientX <= rect.right
        && event.clientY >= rect.top && event.clientY <= rect.bottom;
    };
    layer.addEventListener('pointermove', event => {
      if (!event.isTrusted || !(event.buttons & 1) || !payload.valid() || !noteDropAllowed()) {
        cancelNoteTextDrag(); return;
      }
      drag.moved = true;
      els.noteEditor.classList.toggle('is-drop-target', inside(event));
    });
    layer.addEventListener('pointerup', event => {
      const accept = event.isTrusted && event.button === 0 && drag.moved && inside(event)
        && noteTextDrag === drag && payload.valid() && noteDropAllowed() && drag.owner === noteEditorOwner;
      event.preventDefault(); event.stopPropagation();
      cancelNoteTextDrag();
      if (accept) appendNoteText(payload.text);
    });
    layer.addEventListener('pointercancel', cancelNoteTextDrag);
    layer.addEventListener('pointerleave', event => { if (!event.relatedTarget) cancelNoteTextDrag(); });
    document.body.append(layer);
    layer.focus({ preventScroll: true });
  }

  function saveSelectionNote() {
    const selection = noteEditorSelection || pendingSelection;
    if (!selection?.contextRef) return null;
    const meta = courseMeta();
    const contextRef = Core.normalizeContextRef(selection.contextRef, meta);
    const note = Notes.upsertNote(localStorage, Notes.createNote({
      id: editingNoteId,
      ownerKey: noteOwnerKey(),
      threadKey: noteThreadKey(contextRef, meta),
      chapterId: meta.chapterId,
      unitId: meta.unitId,
      excerpt: contextRef.excerpt || contextRef.latex || contextRef.label,
      note: els.noteInput.value,
      color: selectedNoteColor,
      contextRef,
      locator: selection.locator || {
        source: selection.source === "iframe" ? "iframe" : "document",
        semanticId: contextRef.semanticId,
        exact: contextRef.excerpt || "",
        startOffset: -1,
        endOffset: -1
      }
    }));
    hideSelectionAction();
    window.getSelection?.()?.removeAllRanges?.();
    syncNoteHighlights();
    persistLearningNote(note);
    track("knowledge_note_saved", {
      noteId: note.id,
      hasComment: Boolean(note.note),
      contextKind: contextRef.kind,
      contextScope: contextRef.scope
    });
    return note;
  }

  function removeEditingNote() {
    if (!editingNoteId) return;
    const removedId = editingNoteId;
    const removedNote = Notes.notesFor(localStorage, {
      ownerKey: noteOwnerKey(),
      unitId: courseMeta().unitId
    }).find((note) => note.id === removedId);
    if (!Notes.removeNote(localStorage, removedId, noteOwnerKey())) return;
    hideSelectionAction();
    syncNoteHighlights();
    track("knowledge_note_removed", { noteId: removedId });
    deleteLearningNote(removedNote);
  }

  function useContext(ref, source = "selection") {
    if (quizAssistantLocked() || proactiveStudy.agentAssistanceBlocked || activeProactiveOutcomeSession()) return false;
    activeContext = Core.normalizeContextRef(ref, courseMeta());
    CoursewareContext.restoreContext(activeContext);
    hideSelectionAction();
    setOpen(true);
    render();
    track("knowledge_context_selected", {
      contextKind: activeContext.kind,
      contextScope: activeContext.scope,
      contextConfidence: activeContext.confidence,
      source
    });
    return true;
  }

  function handlePickingChange(payload) {
    const active = Boolean(payload?.active);
    root.classList.toggle("is-picking", active);
    els.pickNotice.hidden = !active;
    els.pick.classList.toggle("active", active);
    els.pickLabel.textContent = active ? "取消引用" : "引用课件";
    if (active && els.pickInstructions) {
      const hasPrecisePointer = global.innerWidth > 760
        && global.matchMedia?.("(hover: hover) and (pointer: fine)")?.matches;
      els.pickInstructions.textContent = hasPrecisePointer
        ? "移动鼠标可预览可选范围；本次点击只作标记，不会触发课件操作。按 Esc 退出。"
        : "轻点已标示的内容完成选择；本次点击只作标记，不会触发课件操作。";
    }
    track(active ? "knowledge_object_pick_begin" : "knowledge_object_pick_end", {
      reason: payload?.state?.reason || ""
    });
  }

  const CoursewareContext = Core.createBrowserController({
    root: () => document.querySelector("#lesson-player"),
    sidebarRoot: root,
    getCourseMeta: courseMeta,
    getProgressScope: coursewareProgressScope,
    readNativeProgress,
    storeNativeProgress,
    onContext: (ref) => useContext(ref, "object-pick"),
    onRecentInteraction: (ref) => {
      recentInteraction = ref;
      renderEcho();
    },
    onPickingChange: handlePickingChange,
    onTextSelection: showSelectionAction,
    onNoteTextDrag: beginNoteTextDrag,
    onTextSelectionCleared: ({ source }) => {
      // Editing a note deliberately keeps its captured excerpt after selection
      // disappears. A background document must not clear another frame's selection.
      if (!els.noteEditor.hidden) return;
      if (source === "navigation" || source === pendingSelection?.source) hideSelectionAction();
    },
    onNoteSelect: ({ note, rect, source }) => {
      if (!note || !rect) return;
      pendingSelection = {
        contextRef: Core.normalizeContextRef(note.contextRef || {}, courseMeta()),
        locator: note.locator,
        rect,
        source: source || note.locator?.source || "document"
      };
      showNoteEditor(pendingSelection, note);
    }
  });

  global.CoursewareContext = CoursewareContext;

  function assistantParams(meta = courseMeta()) {
    meta=conceptDiscussionMeta(meta);
    return new URLSearchParams({
      chapterId: meta.chapterId,
      unitId: meta.unitId,
      sceneType: meta.sceneType || ""
    });
  }

  function historyParams(meta = courseMeta()) {
    const params = assistantParams(meta);
    if (historySearch) params.set("q", historySearch);
    if (historyFilter === "archived") params.set("archived", "1");
    return params;
  }

  let conversationListRequestId = 0;
  async function loadConversations(meta = courseMeta(), options = {}) {
    const requestId = ++conversationListRequestId;
    const requestToken = state.authToken;
    const requestGeneration = exposureGeneration;
    if (!meta.unitId || !meta.supported || !isSignedInNow() || quizAssistantLocked(meta)) {
      conversations = [];
      activeConversationId = "";
      messages = [];
      render();
      return;
    }
    loadingConversations = true;
    renderConversations();
    try {
      const response = await fetch(`api/learning/assistant/conversations?${historyParams(meta)}`, {
        headers: { Authorization: `Bearer ${requestToken}` }
      });
      const payload = await response.json().catch(() => ({}));
      if (requestId !== conversationListRequestId || requestToken !== state.authToken || requestGeneration !== exposureGeneration) return;
      if (!response.ok || payload.ok === false) throw new Error(payload.message || "历史对话加载失败。");
      provider = payload.provider || provider;
      applyQuota(payload.quota);
      conversations = Array.isArray(payload.conversations) ? payload.conversations : [];
      if (options.loadActive !== false) {
        if (!conversations.some((item) => item.id === activeConversationId && item.unitId === meta.unitId)) {
          const restored=meta.isQuiz&&global.TaskSupport?.readSupportView({ ...meta, ...designSpaceSnapshot() })?.conversationId;
          activeConversationId = (restored&&conversations.find(item=>item.unitId===meta.unitId&&item.id===restored)
            ||conversations.find(item=>item.unitId===meta.unitId))?.id || "";
        }
        await loadHistory(meta, activeConversationId);
      }
    } catch (error) {
      if (requestId !== conversationListRequestId || requestToken !== state.authToken || requestGeneration !== exposureGeneration) return;
      conversations = [];
      if (options.loadActive !== false) {
        activeConversationId = "";
        messages = [];
      }
      setStatus(error.message || "历史对话暂时不可用。", "error");
    } finally {
      if (requestId === conversationListRequestId && requestToken === state.authToken && requestGeneration === exposureGeneration) { loadingConversations = false; render(); }
    }
  }

  async function updateConversation(conversationId, change) {
    try {
      const response = await fetch(`api/learning/assistant/conversations/${encodeURIComponent(conversationId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.authToken}`
        },
        body: JSON.stringify(change)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) throw new Error(payload.message || "对话操作失败。");
      renamingConversationId = "";
      deletingConversationId = "";
      openConversationMenuId = "";
      await loadConversations(courseMeta(), { loadActive: false });
      setStatus(change.action === "rename" ? "对话名称已更新。" : change.action === "archive" ? "对话已归档。" : "对话已恢复。", "");
    } catch (error) {
      setStatus(error.message || "对话操作失败。", "error");
    }
  }

  async function deleteConversation(conversationId) {
    try {
      const response = await fetch(`api/learning/assistant/conversations/${encodeURIComponent(conversationId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${state.authToken}` }
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) throw new Error(payload.message || "对话删除失败。");
      deletingConversationId = "";
      openConversationMenuId = "";
      if (activeConversationId === conversationId) {
        activeConversationId = "";
        messages = [];
      }
      await loadConversations(courseMeta(), { loadActive: false });
      setStatus("对话已删除。", "");
    } catch (error) {
      setStatus(error.message || "对话删除失败。", "error");
    }
  }

  function cancelResponse(reason = 'student_cancelled') {
    if (!activeRequest) return false;
    const cancelled=activeRequest;
    activeRequest.abort();activeRequest = null;isAsking = false;
    resetUncommittedConversation(cancelled);
    const index = messages.findIndex(m => m.streaming);
    if (index >= 0) {
      const user = messages[index-1];
      if (reason === 'student_cancelled' && user?.role === 'user' && !els.input.value.trim()) {
        els.input.value = user.content;saveComposerDraft();resizeComposer();
      }
      messages.splice(user?.id?.startsWith('local-user-') ? index-1 : index, user?.id?.startsWith('local-user-') ? 2 : 1);
    }
    track('knowledge_request_cancelled',{reason,conversationId:activeConversationId,questionId:activeContext?.questionId||''});
    if(reason==='student_cancelled'){setStatus('已停止这次回答。可以修改问题再发送，或继续学习。');render();}
    return true;
  }

  function createNewConversation(options = {}) {
    if(embeddedHelpActive()){locateCurrentHelp();return;}
    const meta = courseMeta();
    if (!meta.unitId || !meta.supported || !isSignedInNow() || quizAssistantLocked(meta)) return false;
    cancelResponse('new_conversation');
    historyRequestId += 1;
    conversationListRequestId += 1;
    loadingHistory=false;loadingConversations=false;
    activeConversationId = "";
    activeWorkspace = "chat";
    messages = [];
    pendingAssistantIntent = "";
    pendingProactivePrompt = null;
    openMessageSourceId = "";
    els.input.value = "";
    saveComposerDraft();
    resizeComposer();
    setStatus("新对话已准备好，收到知点回复后会保存。", "");
    render();
    if (options.focus !== false) {
      window.setTimeout(() => els.input.focus({ preventScroll: true }), 0);
    }
    track("knowledge_conversation_draft_started");
    return true;
  }

  async function loadHistory(meta = courseMeta(), conversationId = activeConversationId) {
    const requestId = ++historyRequestId;
    const requestToken = state.authToken;
    const requestGeneration = exposureGeneration;
    pendingAssistantIntent = "";
    pendingProactivePrompt = null;
    openMessageSourceId = "";
    if (!meta.unitId || !meta.supported || !isSignedInNow() || quizAssistantLocked(meta)) {
      messages = [];
      loadingHistory = false;
      render();
      return;
    }
    loadingHistory = true;
    messages = [];
    renderMessages();
    const params = assistantParams(meta);
    if (conversationId) params.set("conversationId", conversationId);
    try {
      const response = await fetch(`api/learning/assistant/history?${params}`, {
        headers: { Authorization: `Bearer ${requestToken}` }
      });
      const payload = await response.json().catch(() => ({}));
      if (requestId !== historyRequestId || requestToken !== state.authToken || requestGeneration !== exposureGeneration) return;
      if (!response.ok || payload.ok === false) throw new Error(payload.message || "提问记录加载失败。");
      provider = payload.provider || provider;
      applyQuota(payload.quota);
      activeConversationId = payload.conversation?.id || conversationId || "";
      currentQuizSubmitted = Boolean(payload.quizSubmitted);
      pendingProactivePrompt = usableProactivePrompt(payload.pendingQuizReviewPrompt, meta)
        ? payload.pendingQuizReviewPrompt
        : usableProactivePrompt(payload.pendingSupportPrompt,meta) ? payload.pendingSupportPrompt : null;
      messages = (payload.messages || []).map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        contextRef: message.contextRef || null,
        guidance: message.guidance || null,
        assistantIntent: message.assistantIntent || "",
        proactivePrompt: message.proactivePrompt || "",
        proactivePromptVisible: message.proactivePromptVisible !== false,
        provider: message.provider || "",
        createdAt: message.createdAt || ""
      }));
      activeWorkspace = "chat";
      setStatus(
        pendingProactivePrompt
          ? pendingProactivePrompt.visible === false
            ? "已恢复本题的继续追问状态。"
            : "已恢复尚未回答的错题复盘问题。"
          : messages.length
            ? "已打开这段对话，可以继续追问。"
            : ""
      );
    } catch (error) {
      if (requestId !== historyRequestId || requestToken !== state.authToken || requestGeneration !== exposureGeneration) return;
      messages = [];
      setStatus(error.message || "提问记录暂时不可用。", "error");
    } finally {
      if (requestId === historyRequestId && requestToken === state.authToken && requestGeneration === exposureGeneration) {
        loadingHistory = false;
        render();
      }
    }
  }

  function showAssistantTurnStatus(message) {
    if (message.provider === 'course-math-guard') {
      setStatus('这里采用了经核对的课程说明。','');
    } else if (message.provider === 'mock') {
      setStatus('知点正在使用课程提示。','');
    } else if (message.fallback || message.provider === 'fallback') {
      setStatus('在线回复暂未完成，已显示课程提示。可以继续学习或稍后重试。','warning');
    } else setStatus('','');
  }

  function resetUncommittedConversation(request) {
    if(!request?.completedTurn&&request?.pendingConversationId
      &&activeConversationId===request.pendingConversationId
      &&request.pendingConversationId!==request.previousConversationId){
      activeConversationId=request.previousConversationId||'';
    }
  }

  function refreshAssistantProviderForMessage(message) {
    // Keep configured provider/quota information separate from the source of
    // an individual reply: a course guard is not a network failure.
    if (message.provider === 'mock') {
      provider = {...provider,id:'mock',live:false,verification:'local',label:'课程提示'};
    } else if (message.provider === 'fallback' || (message.fallback && message.provider !== 'course-math-guard')) {
      provider = {...provider,verification:'failed',label:'课程提示'};
    } else if (message.provider && !['course-math-guard','grounding-guard','conversation-control'].includes(message.provider)) {
      provider = {...provider,id:message.provider,live:true,verification:'verified',label:'AI 学习伙伴'};
    }
    renderProvider();
  }

  function assistantRequestMessage(error) {
    const known = {
      assistant_intervention_expired:'这次帮助已结束。可以回到本题重新提问。',
      assistant_intervention_paused:'当前主动帮助已暂停。可以继续学习。',
      assistant_intervention_not_accepted:'请先接受这次主动建议，再发送回复。',
      assistant_support_cycle_mismatch:'当前帮助已变化，请在新的帮助中重新发送。',
      awaiting_agent_support:'本次练习由知点先提供帮助。接受后就可以继续讨论。',
      independent_check_in_progress:'请先完成当前独立检查，再继续使用知点。',
      support_cycle_check_protected:'请先完成当前独立检查，再继续使用知点。',
      common_probe_protected:'当前为独立作答，请完成后再继续学习。',
      regulation_transfer_protected:'调节任务中可以使用这道任务提供的线索。',
      proactive_outcome_session_active:'当前为独立作答，请完成后再使用知点。',
      research_test_feedback_withheld:'测验结束后将统一提供解析。',
      assistant_quiz_locked_until_submit:QUIZ_LOCKED_MESSAGE,
      learner_preparation_required:'请先按引导完成学习准备，再使用知点。',
      assistant_conversation_turn_limit:`这段对话已达到 ${CONVERSATION_TURN_LIMIT} 轮，请新建对话继续。`,
      assistant_daily_quota_exhausted:'今天的知点额度已用完，明天可以继续提问。',
      assistant_rate_limited:'刚才提问比较密集，请稍等一会儿再发送。',
      assistant_context_error:'当前学习内容暂未读取成功。回到本题后再试。',
      assistant_conversation_error:'对话暂时无法打开。可以重新进入本题后再试。',
      assistant_conversation_not_found:'这段对话已结束，可以新建对话继续。',
      assistant_stream_incomplete:'回复传输中断。问题已保留，可以重新发送。',
      assistant_generation_failed:'这次回答未完成，问题已保留，可以重新发送。',
      study_withdrawn:'本轮研究学习已结束。'
    };
    if (known[error?.code]) return known[error.code];
    if (navigator.onLine === false) return '网络未连接。恢复连接后再发送。';
    if (error?.status === 401) return '登录状态已过期，请重新登录后继续。';
    if (error?.status === 429) return '知点目前比较忙，请稍后再发送。';
    if (error?.status === 403 || error?.status === 409) return '当前环节暂不能使用知点，请按页面指引继续。';
    return '知点暂未收到完整回复。稍后可以重新发送。';
  }

  function parseStreamLine(line, assistantMessage) {
    if (!line.trim()) return "";
    const event = JSON.parse(line);
    if(event.type==='error')throw Object.assign(new Error('知点未完成本次回答。'),{code:event.code||'assistant_generation_failed'});
    if (event.type === "meta") {
      provider = event.provider || provider;
      activeConversationId = event.conversationId || activeConversationId;
      assistantMessage.requestConversationId = event.conversationId || '';
      assistantMessage.requestedUserMessageId = event.userMessageId || '';
      if(activeRequest)activeRequest.pendingConversationId=assistantMessage.requestConversationId;
      applyQuota(event.quota);
      currentQuizSubmitted = Boolean(event.quizSubmitted);
      const supportCycleId=assistantMessage.contextRef?.supportCycleId;
      assistantMessage.contextRef = event.contextRef || assistantMessage.contextRef || null;
      if(supportCycleId)assistantMessage.contextRef={...assistantMessage.contextRef,supportCycleId};
      renderProvider();
      renderQuota();
      return "meta";
    }
    if(event.type==="status"){const status=event.message||"知点正在回应…";if(assistantMessage.streamingStatus!==status){assistantMessage.streamingStatus=status;renderMessages();}return "status";}
    if (event.type === "delta") {
      assistantMessage.content += event.delta || "";
      renderMessages();
      return "delta";
    }
    if (event.type === "done") {
      assistantMessage.id = event.message?.id || assistantMessage.id;
      assistantMessage.createdAt = event.message?.createdAt || assistantMessage.createdAt || new Date().toISOString();
      assistantMessage.provider = event.message?.provider || "";
      assistantMessage.contextRef = event.message?.contextRef || assistantMessage.contextRef || null;
      assistantMessage.guidance = event.guidance || event.message?.guidance || null;
      assistantMessage.quizReviewFollowUp = event.quizReviewFollowUp || null;
      assistantMessage.assistantIntent = event.message?.assistantIntent || "";
      assistantMessage.fallback = event.fallback === true;
      assistantMessage.streaming = false;
      if (typeof event.message?.content === "string") assistantMessage.content = event.message.content;
      if(activeRequest&&event.message?.id&&assistantMessage.content.trim())activeRequest.completedTurn=true;
      refreshAssistantProviderForMessage(assistantMessage);
      showAssistantTurnStatus(assistantMessage);
      applyQuota(event.quota);
      if (event.conversation?.id) {
        conversations = [
          event.conversation,
          ...conversations.filter((item) => item.id !== event.conversation.id)
        ];
      }
      renderMessages();
      renderConversations();
      renderQuota();
      return "done";
    }
    return "";
  }

  async function readNdjson(response, assistantMessage, request) {
    const state = { sawDone: false, sawDelta: false };
    const consumeLine = (line) => {
      if (request && (request.signal.aborted || activeRequest !== request || (request.generation != null && request.generation !== exposureGeneration))) return;
      const type = parseStreamLine(line, assistantMessage);
      if (type === "done") state.sawDone = true;
      if (type === "delta") state.sawDelta = true;
    };
    if (!response.body?.getReader) {
      const text = await response.text();
      text.split(/\r?\n/).forEach(consumeLine);
      return state;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      lines.forEach(consumeLine);
      if (done) break;
    }
    if (buffer.trim()) consumeLine(buffer);
    return state;
  }

  async function recoverSubmittedTurn(meta, request, owner, userMessage, assistantMessage) {
    const conversationId=assistantMessage.requestConversationId;
    const requestedUserId=assistantMessage.requestedUserMessageId;
    if (!conversationId || !requestedUserId || !owner) return false;
    const abort = new AbortController();
    const cancel=()=>abort.abort();
    request.signal.addEventListener('abort',cancel,{once:true});
    if(request.signal.aborted)cancel();
    const timer=setTimeout(cancel,3500);
    try {
      const params=assistantParams(meta);
      params.set('conversationId',conversationId);
      const result=await fetch(`api/learning/assistant/history?${params}`,{
        headers:{Authorization:`Bearer ${owner}`},signal:abort.signal
      });
      const payload=await result.json().catch(()=>({}));
      if(!result.ok||payload.ok===false||payload.conversation?.id!==conversationId
        ||request.signal.aborted||activeRequest!==request||state.authToken!==owner)return false;
      const stored=Array.isArray(payload.messages)?payload.messages:[];
      request.recoveredPrompt=usableProactivePrompt(payload.pendingQuizReviewPrompt,meta)?payload.pendingQuizReviewPrompt:
        usableProactivePrompt(payload.pendingSupportPrompt,meta)?payload.pendingSupportPrompt:null;
      const index=stored.findIndex(row=>row.id===requestedUserId&&row.role==='user');
      const answer=stored[index+1];
      // Only recover this exact turn, never the last answer of an earlier or
      // identical-looking question. A failed lookup leaves the draft intact.
      if(index<0||!answer?.id||answer.role!=='assistant'||!answer.content?.trim()
        ||answer.contextRef?.requestId!==requestedUserId
        ||!messages.includes(userMessage)||!messages.includes(assistantMessage))return false;
      Object.assign(userMessage,stored[index]);
      Object.assign(assistantMessage,answer,{streaming:false,error:false,
        fallback:answer.contextRef?.fallback===true||['fallback','course-math-guard'].includes(answer.provider)});
      request.completedTurn=true;
      if(payload.conversation?.id)conversations=[payload.conversation,...conversations.filter(item=>item.id!==conversationId)];
      provider=payload.provider||provider;
      applyQuota(payload.quota);
      currentQuizSubmitted=Boolean(payload.quizSubmitted);
      pendingProactivePrompt=request.recoveredPrompt;
      refreshAssistantProviderForMessage(assistantMessage);
      renderConversations();
      return true;
    } catch {return false;}
    finally {clearTimeout(timer);request.signal.removeEventListener('abort',cancel);}
  }

  async function submitQuestion(options = {}) {
    if(global.FirstSessionBudget?.closed){setStatus('本次现场学习已结束，可以查看已保存的记录。','');return;}
    const meta = courseMeta();
    const discussion=conceptDiscussionMeta(meta);
    const question = String(options.question??els.input.value).trim();
    if(!options.inTask&&activeTaskHelp(designSpaceSnapshot())){
      return global.KnowledgeAssistant.askInTask(question,options.questionId||'',{inputOrigin:'manual_submit',...options});
    }
    saveComposerDraft();const submittedDraftKey=composerDraftKey;
    const assistantIntent = options.assistantIntent??(options.inputOrigin==='action_button'?'':pendingAssistantIntent);
    const inputOrigin=options.inputOrigin||(pendingGeneratedDraft&&question===pendingGeneratedDraft?'suggested_draft':'manual_submit');
    const inputActionLabel=String(options.inputActionLabel||'').slice(0,120);
    const proactivePrompt = usableProactivePrompt(pendingProactivePrompt, meta)
      ? pendingProactivePrompt
      : null;
    const supportCycleId=options.inTask&&options.supportCycleId||'';
    if(supportCycleId&&designSpaceSnapshot().supportCycle?.id!==supportCycleId)return;
    const acceptedState=designSpaceSnapshot().policyState;
    const boundIntervention=options.inTask&&acceptedState?.lifecycle?.phase==='accepted_pending_response'
      &&acceptedState.checkContext?.unitId===meta.unitId&&acceptedState.checkContext.sceneType===(meta.sceneType||'slide')
      &&(!meta.isQuiz||!acceptedState.checkContext.questionId||acceptedState.checkContext.questionId===activeContext?.questionId)
      ?acceptedState.lifecycle.activeInterventionId:'';
    if (!question || isAsking) return;
    if (!isSignedInNow()) {
      setStatus("请先登录后使用知点。", "error");
      return;
    }
    if (!meta.supported) {
      setStatus("当前单元暂不支持上下文提问。", "error");
      return;
    }
    if (quizAssistantLocked(meta)) {
      setStatus(QUIZ_LOCKED_MESSAGE, "warning");
      return;
    }
    if (conversationAtLimit()) {
      setStatus(`这段对话已完成 ${CONVERSATION_TURN_LIMIT} 轮，请新建对话继续。`, "warning");
      renderUnit();
      return;
    }
    if (provider.live && quota.remaining <= 0) {
      setStatus("今天的知点额度已用完，明天可以继续提问。", "warning");
      return;
    }
    activeRequest?.abort();
    pendingAssistantIntent = "";
    pendingGeneratedDraft = "";
    const request = new AbortController();
    const requestOwner = state.authToken;
    const requestGeneration = exposureGeneration;
    request.generation = requestGeneration;
    activeRequest = request;
    isAsking = true;
    taskRequestError = null;
    // A delayed history refresh must not erase a new in-task response.
    conversationListRequestId += 1;
    historyRequestId += 1;
    loadingHistory = false;
    loadingConversations = false;
    const requestPayload = {
      chapterId: discussion.chapterId,
      unitId: discussion.unitId,
      sceneType: discussion.sceneType,
      conversationId: discussion.conceptDiscussion&&!conversations.some(c=>c.id===activeConversationId&&c.unitId===discussion.unitId)?'':activeConversationId,
      question,
      assistantIntent,
      inputOrigin,
      inputActionLabel,
      proactiveInterventionId: (supportCycleId||discussion.conceptDiscussion)?'':(proactivePrompt?.interventionId||boundIntervention||((proactiveDecision?.authority?.level==='A2')?proactiveDecision.interventionId:'')),
      ...(supportCycleId?{supportCycleId}:{}),
      contextRef: discussion.conceptDiscussion?{kind:'unit',scope:'lesson',chapterId:discussion.chapterId,unitId:discussion.unitId,unitLabel:discussion.unitLabel,knowledgePointId:discussion.knowledgePointId,knowledgePointLabel:discussion.knowledgePointLabel}:activeContext || {
        kind: "unit",
        scope: meta.isQuiz ? "quiz" : meta.learningSurface || "lesson",
        chapterId: meta.chapterId,
        unitId: meta.unitId,
        unitLabel: meta.unitLabel,
        knowledgePointId: meta.knowledgePointId,
        knowledgePointLabel: meta.knowledgePointLabel
      }
    };
    request.previousConversationId=requestPayload.conversationId||'';
    pendingProactivePrompt = null;
    const localContext={...requestPayload.contextRef,...(supportCycleId?{supportCycleId}:{}),...(meta.stageId?{stageId:meta.stageId}:{})};
    const userMessage = {
      id: `local-user-${Date.now()}`,
      createdAt: new Date().toISOString(),
      role: "user",
      content: question,
      inputOrigin,
      inputActionLabel,
      contextRef: localContext,
      proactivePrompt: proactivePrompt?.content || "",
      proactivePromptVisible: proactivePrompt?.visible !== false,
      provider: ""
    };
    const assistantMessage = {
      id: `local-assistant-${Date.now()}`,
      createdAt: new Date().toISOString(),
      role: "assistant",
      content: "",
      contextRef: localContext,
      provider: "",
      streaming: true
    };
    assistantMessage.contextRef = localContext;
    messages.push(userMessage, assistantMessage);
    const submittedComposer=els.input.value.trim()===question;
    if(submittedComposer)els.input.value="";
    resizeComposer();
    setStatus("知点正在结合当前课件组织解释…");
    render();
    track("knowledge_question_asked", {
      contextKind: activeContext?.kind || "unit",
      contextScope: activeContext?.scope || (meta.isQuiz ? "quiz" : "lesson"),
      questionLength: question.length,
      inputOrigin,inputActionLabel
    });

    const requestIsCurrent=()=>!request.signal.aborted&&activeRequest===request&&state.authToken===requestOwner&&requestGeneration===exposureGeneration;
    const completeReply=()=>{
      if(!requestIsCurrent())return;
      assistantMessage.streaming=false;
      if(assistantMessage.requestedUserMessageId)userMessage.id=assistantMessage.requestedUserMessageId;
      try{if(composerDraftKey===submittedDraftKey&&els.input.value)saveComposerDraft();else if(submittedDraftKey)localStorage.removeItem(submittedDraftKey);}catch{}
      renderMessages();
      showAssistantTurnStatus(assistantMessage);
      track('knowledge_answer_received',{provider:assistantMessage.provider||provider.id,answerLength:assistantMessage.content.length});
    };

    try {
      if (meta.stageId === 'extension') {
        // The server derives the open challenge from the snapshot and grades
        // the latest submitted values from the event stream.
        const [recorded, synced] = await Promise.all([analyticsFlushUntilSettled(6000), syncLearningSnapshot('extension_question')]);
        if (!requestIsCurrent()) return;
        if (!recorded || synced === false) throw new Error('挑战记录还在同步，请稍后重新发送问题。');
      }
      const response = await fetch("api/learning/assistant/ask", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.authToken}`
        },
        body: JSON.stringify(requestPayload),
        signal: request.signal
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        applyQuota(payload.quota);
        const requestError = new Error(payload.message || "知点暂时没有接通，请稍后再试。");
        requestError.code = payload.code || "";
        requestError.status = response.status;
        throw requestError;
      }
      const streamState = await readNdjson(response, assistantMessage, request);
      if (!requestIsCurrent()) return;
      if (!streamState.sawDone || !assistantMessage.content.trim()) {
        const error = new Error("回答传输没有完整结束，正在恢复这段对话。");
        error.code = "assistant_stream_incomplete";
        throw error;
      }
      completeReply();
    } catch (error) {
      if (!requestIsCurrent() || error.name === "AbortError") return;
      if(!assistantMessage.streaming&&assistantMessage.content.trim()&&!assistantMessage.id.startsWith('local-assistant-')){
        completeReply();return true;
      }
      if(assistantMessage.requestedUserMessageId){
        assistantMessage.streamingStatus='正在恢复本次回复…';
        setStatus('回复传输中断，正在查看已保存的回答。','warning');
        renderMessages();
        if(await recoverSubmittedTurn(meta,request,requestOwner,userMessage,assistantMessage)){completeReply();return true;}
        if(!requestIsCurrent())return;
      }
      resetUncommittedConversation(request);
      if(error.code==='assistant_conversation_not_found'&&activeConversationId===requestPayload.conversationId)activeConversationId='';
      const localUserIndex = messages.indexOf(userMessage);
      if (localUserIndex >= 0) {
        messages.splice(localUserIndex, messages[localUserIndex + 1] === assistantMessage ? 2 : 1);
      } else {
        const localAssistantIndex = messages.indexOf(assistantMessage);
        if (localAssistantIndex >= 0) messages.splice(localAssistantIndex, 1);
      }
      const promptStillValid = proactivePrompt
        && error.code !== "assistant_intervention_expired"
        && courseMeta().unitId === meta.unitId;
      pendingProactivePrompt = request.recoveredPrompt || (promptStillValid ? proactivePrompt : null);
      if (!els.input.value.trim() && courseMeta().unitId === meta.unitId) {
        els.input.value = question;
        pendingGeneratedDraft = question;
        resizeComposer();
        saveComposerDraft();
      }
      const message=assistantRequestMessage(error);
      if(options.inTask)global.TaskSupport?.keepUnsentQuestion?.(designSpaceSnapshot(),question,requestPayload.contextRef?.questionId);
      setStatus(message,"error");
      taskRequestError = {unitId:meta.unitId,sceneType:meta.sceneType||'slide',message};
      render();
    } finally {
      // A cancelled request may settle after the student has already asked
      // another question. It must not clear the newer request or its busy state.
      if (activeRequest !== request || requestGeneration !== exposureGeneration || state.authToken !== requestOwner) return;
      isAsking = false;
      activeRequest = null;
      if (
        proactivePrompt
        && courseMeta().chapterId === meta.chapterId
        && proactiveScopeKey(courseMeta()) === proactiveScopeKey(meta)
      ) {
        await loadProactiveStudy(courseMeta(), { force: true });
      }
      if(activeRequest||state.authToken!==requestOwner||requestGeneration!==exposureGeneration)return;
      renderUnit();
      renderMessages();
      if(!global.TaskSupport?.hasConversation(designSpaceSnapshot()))els.input.focus({ preventScroll: true });
    }
    return request.completedTurn===true;
  }

  function resizeComposer() {
    els.input.style.height = "auto";
    els.input.style.height = `${Math.min(132, Math.max(42, els.input.scrollHeight))}px`;
  }

  function sync() {
    clearTimeout(syncTimer);
    syncTimer = null;
    const meta = courseMeta();
    saveComposerDraft();
    if (!els.noteEditor.hidden && !noteDropAllowed()) hideSelectionAction();
    const nextParticipantId = isSignedInNow()
      ? String(state?.participant?.participantId || "")
      : "";
    const nextUnitKey = `${meta.chapterId}|${meta.unitId}`;
    const unitChanged = nextUnitKey !== currentUnitKey;
    const participantChanged = nextParticipantId !== currentParticipantId;
    const sceneChanged = meta.sceneType !== currentSceneType;
    if(unitChanged||participantChanged||sceneChanged)taskRequestError=null;
    const quizStateChanged = meta.quizSubmitted !== currentQuizSubmitted;
    const supportChanged = meta.supported !== currentSupported;
    const outcomeOwnerChanged = proactiveOutcomeOwnerKey
      && proactiveOutcomeOwnerKey !== proactiveOutcomesOwner(meta);
    const activeOutcome = activeProactiveOutcomeSession();
    if (
      proactiveOutcomesOpen
      && (
        participantChanged
        || outcomeOwnerChanged
        || (!activeOutcome && (unitChanged || supportChanged))
      )
    ) {
      resetProactiveOutcomes({
        close: true,
        clearData: participantChanged || outcomeOwnerChanged
      });
      renderProactiveOutcomes();
    } else if (participantChanged || outcomeOwnerChanged) {
      resetProactiveOutcomes({
        close: true,
        clearData: true
      });
    }
    if ((unitChanged || participantChanged || supportChanged) && proactiveDecision) {
      const review=state.returnToQuiz;
      if(!participantChanged&&review?.unitId===proactiveDecision.unitId&&review?.targetUnitId===meta.unitId
        &&review.unitId===`${meta.unitId}-formative`)clearProactivePresentation();
      else ignoreProactiveSuggestion(participantChanged ? "participant-change" : "unit-change");
    }
    if (participantChanged) proactiveCoach?.reset?.({ clearCooldowns: true });
    if (participantChanged) {
      supportView = { placement: "inline", modality: "tip", format:"plain" };
      proactiveCheckFeedback=null;proactiveCheckSubmitting=false;
      proactiveStudy.supportCycles=[];proactiveStudy.deferredReviews=[];proactiveStudy.agentRuntime=null;proactiveStudy.policyStates=[];
      proactiveStudy.learningMemory = null;
      syncProactiveExposureOwner();
    }
    loadProactiveStudy(meta, {
      force: participantChanged
        || quizStateChanged
        || (unitChanged && (!proactiveStudy.assignment || meta.quizSubmitted || meta.unitType==='knowledge'))
        || (sceneChanged && meta.learningSurface==='interactive' && meta.taskReady)
        || proactiveStudyKey !== `${nextParticipantId}|${meta.chapterId}`
    }).catch(() => {});
    syncProactiveUnit(meta, { force: unitChanged || participantChanged || supportChanged });

    if (
      quizAssistantLocked(meta)
      && !quizParticipationAccessAllowed(meta)
    ) {
      if (isOpen) setOpen(false, { focus: false, preserveSupport: Boolean(pendingIndependentCheck()) });
      if (CoursewareContext.getPickState().phase === "picking") {
        CoursewareContext.cancelObjectPick("quiz-lock");
      }
    }

    if (unitChanged || participantChanged || supportChanged) {
      cancelResponse('context_changed');
      proactiveDecisionRequest?.abort();
      proactiveDecisionRequest = null;
      proactiveDecision = null;
      proactiveCandidateId = "";
      currentParticipantId = nextParticipantId;
      currentUnitKey = nextUnitKey;
      currentSceneType = meta.sceneType;
      currentQuizSubmitted = meta.quizSubmitted;
      currentSupported = meta.supported;
      activeConversationId = "";
      conversations = [];
      activeWorkspace = "chat";
      activeContext = null;
      recentInteraction = null;
      pendingAssistantIntent = "";
      pendingProactivePrompt = null;
      pendingGeneratedDraft = "";
      openMessageSourceId = "";
      els.input.value = "";
      composerDraftKey='';
      resizeComposer();
      hideSelectionAction();
      if (participantChanged) {
        CoursewareContext.clearContext();
        CoursewareContext.cancelObjectPick("participant-change");
      } else {
        CoursewareContext.syncUnit();
      }
      window.requestAnimationFrame(() => syncLearningNotes(meta));
      loadConversations(meta);
      return;
    }

    if (sceneChanged) {
      cancelResponse('scene_changed');
      proactiveDecisionRequest?.abort();
      proactiveDecisionRequest = null;
      if(meta.unitType!=='knowledge'){
        if(proactiveDecision)ignoreProactiveSuggestion('scene-change');
        proactiveDecision=null;proactiveCandidateId='';
      }
      if(meta.unitType!=='knowledge'||!pendingProactivePrompt?.interventionId)pendingProactivePrompt = null;
      if (pendingGeneratedDraft && els.input.value === pendingGeneratedDraft) {
        els.input.value = "";
        pendingAssistantIntent = "";
        pendingGeneratedDraft = "";
        resizeComposer();
      }
      currentSceneType = meta.sceneType;
      if (activeContext?.scope === "interactive") {
        activeContext = null;
        CoursewareContext.clearContext();
      }
      recentInteraction = null;
      CoursewareContext.syncUnit();
      window.requestAnimationFrame(syncNoteHighlights);
    }

    if (quizStateChanged) {
      currentQuizSubmitted = meta.quizSubmitted;
      loadConversations(meta);
      return;
    }
    render();
    syncNoteHighlights();
  }

  function scheduleSync() {
    clearTimeout(syncTimer);
    syncTimer = window.setTimeout(sync, 80);
  }

  els.launcher.addEventListener("click", (event) => {
    if (performance.now() < suppressLauncherClickUntil) {
      event.preventDefault();
      return;
    }
    setOpen(true);
  });
  els.dockToggle?.addEventListener("click", (event) => {
    const docked = toggleEdgeDock("button");
    if (docked) {
      setOpen(false, { focus: false, collapseTools: true });
      if (event.detail === 0 && floatingCompanion && !floatingCompanion.hidden) {
        requestAnimationFrame(() => floatingCompanion.focus({ preventScroll: true }));
      }
    } else {
      syncLearningCompanion(designSpaceSnapshot());
    }
  });
  els.close.addEventListener("click", () => {
    setOpen(false, { focus: false, collapseTools: true });
    requestAnimationFrame(()=>(floatingCompanion&&!floatingCompanion.hidden?floatingCompanion:els.launcher).focus({ preventScroll: true }));
  });
  els.newConversation.addEventListener("click", () => createNewConversation());
  els.historyNew.addEventListener("click", () => createNewConversation());
  els.historyToggle.addEventListener("click", () => {
    activeWorkspace = activeWorkspace === "history" ? "chat" : "history";
    renderWorkspace();
    if (activeWorkspace === "chat") {
      window.setTimeout(() => els.input.focus({ preventScroll: true }), 0);
    }
  });
  els.pick.addEventListener("click", () => {
    if (quizAssistantLocked()) return;
    if (CoursewareContext.getPickState().phase === "picking") {
      CoursewareContext.cancelObjectPick("button");
    } else {
      hideSelectionAction();
      // On compact layouts the lesson and the chat are separate panes. Show
      // the lesson without ending the conversation before choosing an object.
      if(global.innerWidth<=1180)global.LearningWorkspace?.showTask?.();
      CoursewareContext.beginObjectPick({ singleShot: true });
    }
  });
  els.cancelPick.addEventListener("click", () => CoursewareContext.cancelObjectPick("notice"));
  els.clearContext.addEventListener("click", () => {
    activeContext = null;
    CoursewareContext.clearContext();
    render();
  });
  els.restore.addEventListener("click", () => {
    if (!activeContext) return;
    if(global.innerWidth<=1180)global.LearningWorkspace?.showTask?.();
    CoursewareContext.restoreContext(activeContext);
    requestAnimationFrame(()=>document.querySelector("#lesson-player .cq-context-selected")?.scrollIntoView?.({ behavior: "smooth", block: "center" }));
  });
  els.useEcho.addEventListener("click", () => {
    if (recentInteraction) useContext(recentInteraction, "operation-echo");
  });
  els.historySearch.addEventListener("input", () => {
    clearTimeout(historySearchTimer);
    historySearchTimer = window.setTimeout(() => {
      historySearch = els.historySearch.value.replace(/\s+/g, " ").trim();
      loadConversations(courseMeta(), { loadActive: false });
    }, 250);
  });
  els.historyFilters.forEach((button) => {
    button.addEventListener("click", () => {
      const nextFilter = button.dataset.knowledgeHistoryFilter;
      if (!['current', 'archived'].includes(nextFilter) || nextFilter === historyFilter) return;
      historyFilter = nextFilter;
      openConversationMenuId = "";
      renamingConversationId = "";
      deletingConversationId = "";
      renderWorkspace();
      loadConversations(courseMeta(), { loadActive: false });
    });
  });
  document.addEventListener("pointerdown", (event) => {
    if (!openConversationMenuId || event.target.closest?.("[data-conversation-menu-shell]")) return;
    openConversationMenuId = "";
    renderConversations();
  });
  els.proactiveAccept.addEventListener("click", () => {
    acceptProactiveSuggestion();
  });
  els.proactiveSnooze.addEventListener("click", () => {
    const suggestion=proactiveDecision;
    if(suggestion?.followupConfirmationRequired||!suggestion?.serverIssued)return dismissProactiveSuggestion();
    if(suggestion?.authority?.level==='A2'&&suggestion.action!=='switch_representation')return dismissProactiveSuggestion('cue_closed');
    return snoozeProactiveSuggestion();
  });
  els.proactiveDecline.addEventListener("click", () => dismissProactiveSuggestion());
  els.proactiveAlternative.addEventListener("click", requestProactiveAlternative);
  els.proactiveMute.addEventListener("click", () => {
    if (proactiveDecision) markProactiveSuggestionShown(proactiveDecision, { interaction: "mute_scope" });
    updateProactiveScopePreference("off");
  });
  els.scopeMute.addEventListener("click", () => updateProactiveScopePreference("off"));
  els.proactiveScopeRestore.addEventListener("click", () => {
    updateProactiveScopePreference("standard");
  });
  els.proactiveConsentCheckbox.addEventListener("change", renderUnit);
  els.proactiveConsentLink.addEventListener("click", () => {
    const participation = proactiveStudy.participation || {};
    track("knowledge_proactive_consent_notice_opened", {
      chapterId: courseMeta().chapterId,
      consentVersion: participation.consentVersion || ""
    });
  });
  els.proactiveEnroll.addEventListener("click", () => {
    updateProactiveParticipation("enroll");
  });
  els.proactiveWithdraw.addEventListener("click", () => {
    proactiveWithdrawalConfirming = true;
    track("knowledge_proactive_withdrawal_confirm_opened", {
      chapterId: courseMeta().chapterId
    });
    renderUnit();
    window.setTimeout(() => {
      els.proactiveWithdrawConfirm?.focus({ preventScroll: true });
    }, 0);
  });
  els.proactiveWithdrawCancel.addEventListener("click", () => {
    if (proactiveParticipationSaving) return;
    proactiveWithdrawalConfirming = false;
    track("knowledge_proactive_withdrawal_confirm_cancelled", {
      chapterId: courseMeta().chapterId
    });
    renderUnit();
    els.proactiveWithdraw?.focus({ preventScroll: true });
  });
  els.proactiveWithdrawConfirm.addEventListener("click", () => {
    updateProactiveParticipation("withdraw");
  });
  els.proactiveOutcomesOpen.addEventListener("click", openProactiveOutcomes);
  els.outcomesClose.addEventListener("click", closeProactiveOutcomes);
  els.selectionToolbar.addEventListener("pointerdown", (event) => event.preventDefault());
  els.selectionAsk.addEventListener("click", () => {
    if (pendingSelection?.contextRef && useContext(pendingSelection.contextRef, "text-selection")) {
      els.input.value='请解释我选中的这段内容，并说明它与当前知识点的关系。';
      submitQuestion({inputOrigin:'action_button',inputActionLabel:'解释选中内容'});
    }
    window.getSelection?.()?.removeAllRanges?.();
  });
  els.selectionNote.addEventListener("click", () => showNoteEditor());
  els.noteCancel.addEventListener("click", () => hideSelectionAction());
  els.noteCancelFooter.addEventListener("click", () => hideSelectionAction());
  els.noteDelete.addEventListener("click", removeEditingNote);
  els.noteColors.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-note-color]");
    if (!button) return;
    selectedNoteColor = button.dataset.noteColor || "amber";
    renderNoteColorChoice();
  });
  els.noteEditor.addEventListener("submit", (event) => {
    event.preventDefault();
    saveSelectionNote();
  });
  els.noteInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !event.ctrlKey || event.isComposing) return;
    event.preventDefault();
    saveSelectionNote();
  });
  const plainNoteDrop = transfer => transfer && !transfer.files?.length
    && !Array.from(transfer.types || []).includes('Files')
    && Array.from(transfer.types || []).includes('text/plain');
  els.noteInput.addEventListener('dragover', event => {
    event.preventDefault();
    const allowed = !els.noteEditor.hidden && plainNoteDrop(event.dataTransfer);
    if (event.dataTransfer) event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
    els.noteEditor.classList.toggle('is-drop-target', allowed);
  });
  els.noteInput.addEventListener('dragleave', () => els.noteEditor.classList.remove('is-drop-target'));
  els.noteInput.addEventListener('drop', event => {
    event.preventDefault(); event.stopPropagation();
    els.noteEditor.classList.remove('is-drop-target');
    if (els.noteEditor.hidden || !plainNoteDrop(event.dataTransfer)) return;
    // Assign only plain textarea text; never insert the accompanying text/html.
    appendNoteText(event.dataTransfer.getData('text/plain'));
  });
  els.form.addEventListener("submit", (event) => {
    event.preventDefault();
    submitQuestion();
  });
  els.input.addEventListener("input", () => {
    saveComposerDraft();
    if (pendingGeneratedDraft && els.input.value !== pendingGeneratedDraft) {
      pendingGeneratedDraft = "";
    }
    if (pendingAssistantIntent && !questionMatchesAssistantIntent(pendingAssistantIntent, els.input.value)) {
      pendingAssistantIntent = "";
    }
    resizeComposer();
  });
  global.addEventListener('pagehide',saveComposerDraft);
  els.input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    submitQuestion();
  });

  document.addEventListener("pointerdown", (event) => {
    const selectionUiOpen = !els.selectionToolbar.hidden || !els.noteEditor.hidden;
    if (
      selectionUiOpen
      && !els.selectionToolbar.contains(event.target)
      && !els.noteEditor.contains(event.target)
    ) {
      hideSelectionAction({ keepEditor: !els.noteEditor.hidden, keepPending: !els.noteEditor.hidden });
    }
  }, true);
  window.addEventListener("scroll", (event) => {
    if (els.noteEditor.contains(event.target) || els.selectionToolbar.contains(event.target)) return;
    if (!els.noteEditor.hidden && noteEditorSelection?.workspace) return;
    hideSelectionAction();
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === 'Escape' && noteTextDrag) {
      event.preventDefault(); cancelNoteTextDrag();
      els.noteInput.focus({ preventScroll: true });
      return;
    }
    if (proactiveOutcomesOpen) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeProactiveOutcomes();
        return;
      }
      if (event.key === "Tab") {
        const focusable = Array.from(
          els.outcomes.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((node) => !node.hidden && node.getClientRects().length);
        if (!focusable.length) {
          event.preventDefault();
          els.outcomesDialog?.focus({ preventScroll: true });
          return;
        }
        const first = focusable[0];
        const last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus({ preventScroll: true });
        }
      }
      return;
    }
    if (
      event.key === "Escape"
      && (!els.selectionToolbar.hidden || !els.noteEditor.hidden)
    ) {
      hideSelectionAction();
    }
  });
  window.addEventListener("resize", () => {
    hideSelectionAction();
    applyLauncherPlacement();
    applyPanelPosition();
  });
  window.visualViewport?.addEventListener('resize',applyFloatingCompanionPlacement);
  window.visualViewport?.addEventListener('scroll',applyFloatingCompanionPlacement);
  window.addEventListener('scroll',applyFloatingCompanionPlacement,{passive:true,capture:true});
  window.addEventListener('cq:learning-layout-change',applyFloatingCompanionPlacement);
  window.addEventListener('cq:learning-layout-change',scheduleDesignSpaceSync);
  window.addEventListener('cq:support-layout-settled',scheduleDesignSpaceSync);
  window.addEventListener('cq:learning-canvas-layout',()=>{
    const localFull=document.querySelector('#learn-view .core-learning-workspace.is-local-fullscreen-target');
    if(!document.fullscreenElement&&floatingCompanion?.parentNode!==(localFull||document.body))scheduleDesignSpaceSync();
    else applyFloatingCompanionPlacement();
  });
  // Navigation can change the sticky header height without resizing the
  // viewport (for example when the internal-test banner wraps on a phone).
  if(typeof ResizeObserver!=='undefined'){
    const header=document.querySelector('.app-header');
    if(header)new ResizeObserver(applyFloatingCompanionPlacement).observe(header);
  }
  document.addEventListener("fullscreenchange", syncFullscreenHost);
  document.addEventListener("fullscreenchange", scheduleDesignSpaceSync);
  window.addEventListener('blur', cancelNoteTextDrag);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelNoteTextDrag(); });
  window.addEventListener('cq:authentication-changed', () => hideSelectionAction());
  for (const type of ['cq:regulation-state', 'cq:proactive-state', 'cq:lesson-rendered']) {
    window.addEventListener(type, () => {
      if (!els.noteEditor.hidden && !noteDropAllowed()) hideSelectionAction();
    });
  }
  window.addEventListener("cq:lesson-rendered", scheduleSync);
  window.addEventListener("cq:view-changed",scheduleDesignSpaceSync);
  window.addEventListener("cq:authentication-changed",scheduleDesignSpaceSync);
  window.addEventListener("cq:common-learning-change", scheduleSync);
  window.addEventListener("cq:classroom-surface-change", sync);
  window.addEventListener("cq:learning-signal", consumeProactiveSignal);
  window.addEventListener('cq:learning-signal', event => {
    const recorded = event.detail?.event;
    if(recorded?.eventType==='courseware_stage_enter'||global.CoreLearningTask?.verifyOriginalEvent?.(recorded?.unitId,recorded?.data,recorded?.eventType)?.correct){
      const meta=courseMeta();
      if(meta.unitId!==recorded.unitId||!meta.stageId)return;
      if(proactiveDecision&&!matchesActiveTask(proactiveDecision,meta))clearProactivePresentation();
      if(pendingProactivePrompt&&!matchesActiveTask(pendingProactivePrompt,meta))pendingProactivePrompt=null;
      if(recorded.eventType==='courseware_stage_enter'&&!recorded.data?.reset){
        cancelResponse('context_changed');
        activeContext=null;
        CoursewareContext.clearContext();
      }
      scheduleDesignSpaceSync();
      return;
    }
    if (recorded?.eventType !== 'slide_page_view') return;
    const meta = courseMeta();
    if (meta.sceneType !== 'slide' || meta.unitId !== recorded.unitId) return;
    if (proactiveDecision && !offerMatchesLecturePage(proactiveDecision,meta)) clearProactivePresentation();
    if (pendingProactivePrompt?.lecturePage && pendingProactivePrompt.lecturePage !== meta.lecturePage) pendingProactivePrompt = null;
    if (activeContext?.scope === 'slide') {
      activeContext = null;
      CoursewareContext.clearContext();
    }
    cancelResponse('context_changed');
    scheduleDesignSpaceSync();
    // The event dispatcher enqueues the page receipt immediately after this callback.
    queueMicrotask(async () => {
      if (!isSignedInNow() || !meta.lecturePage || meta.chapterId !== 'V14-C1') return;
      try {
        await analyticsFlushUntilSettled(6000);
        if (courseMeta().unitId === meta.unitId && courseMeta().lecturePage === meta.lecturePage) {
          await loadProactiveStudy(meta,{force:true});
        }
      } catch { /* The next status refresh can reconcile the saved page. */ }
    });
  });
  proactiveTickTimer = window.setInterval(runProactiveTick, 10 * 1000);
  global.addEventListener('cq:first-session-closed',()=>{proactiveDecision=null;pendingProactivePrompt=null;proactiveCheckSubmitting=false;render();});
  window.addEventListener("beforeunload", () => window.clearInterval(proactiveTickTimer), { once: true });

  const lessonPlayer = document.querySelector("#lesson-player");
  const observer = lessonPlayer && typeof MutationObserver !== "undefined"
    ? new MutationObserver(scheduleSync)
    : null;
  observer?.observe(lessonPlayer, { childList: true, subtree: true });

  global.KnowledgeAssistant = Object.freeze({
    createCompanionAvatar: companionAvatar,
    hideCompanionForPanel(panel) {
      if(panel?.getClientRects().length&&floatingCompanion){
        floatingCompanion.hidden=true;
        if(floatingDrag)cancelFloatingDrag();
      }
    },
    sync,
    cancelResponse,
    trackStudentAction: track,
    designSpaceSnapshot,appendExampleDiagram,
    closeLessonOffer(decisionId) {
      if(!decisionId||proactiveDecision?.decisionId!==decisionId||courseMeta().isQuiz)return false;
      return dismissProactiveSuggestion(proactiveOfferNeedsConfirmation(proactiveDecision)?'dismiss':'cue_closed');
    },
    get companionDocked(){return Boolean(freeCompanionPlacement?.dock);},
    toggleCompanionDock(){const docked=toggleEdgeDock();syncLearningCompanion(designSpaceSnapshot());scheduleDesignSpaceSync();return docked;},
    pendingIndependentCheck,
    async resumeIndependentCheck() {
      const pending=pendingIndependentCheck();if(!pending)return false;
      if(typeof selectUnit==='function')selectUnit(pending.unitId);
      if(pending.sceneType && !['quiz','slide'].includes(pending.sceneType)){
        if(typeof setKnowledgeSceneType==='function')setKnowledgeSceneType(pending.unitId,pending.sceneType);
        global.LearningWorkspace?.showInteractive?.();
      }else if(pending.sceneType==='slide')global.LearningWorkspace?.showLecture?.();
      if(typeof syncLearningSnapshot==='function')await syncLearningSnapshot('resume_independent_check');
      await loadProactiveStudy(courseMeta(),{force:true});render();
      global.LearningWorkspace?.showTask?.();requestAnimationFrame(()=>global.TaskSupport?.locate?.());return true;
    },
    async skipPendingIndependentCheck() {
      const pending=pendingIndependentCheck();if(!pending)return false;
      const owner=state.authToken,generation=exposureGeneration,path=pending.source==='cycle'?'api/learning/support-cycle':'api/learning/proactive/check';
      const body=pending.source==='cycle'?{action:'skip_check',id:pending.id,scope:pending.scopeKey,unitId:pending.unitId,sceneType:pending.sceneType,checkId:pending.checkId}
        :{chapterId:proactiveStudy.chapterId,scopeKey:pending.scopeKey,unitId:pending.unitId,sceneType:pending.sceneType,checkId:pending.checkId,resolution:'declined'};
      const r=await fetch(path,{method:'POST',headers:{Authorization:`Bearer ${owner}`,'Content-Type':'application/json'},body:JSON.stringify(body)}),payload=await r.json();
      if(owner!==state.authToken||generation!==exposureGeneration)throw new Error('学习轮次或账号已变化。');
      if(!r.ok)throw new Error(payload.message||'暂未结束检查，请重试。');
      await loadProactiveStudy(courseMeta(),{force:true});if(owner!==state.authToken||generation!==exposureGeneration)return false;render();return true;
    },
    refreshSupportSurface() { scheduleDesignSpaceSync(); },
    createTaskMessage(message,{actionable=false,latestReply=false}={}) {
      return messageNode(messages.find(item=>item.id===message.id)||message,{task:true,actionable,latestReply,quizReviewActionable:actionable});
    },
    createTaskActions:taskMessageActions,
    createPredictedQuestions,
    createOpeningQuestions(){
      const group=document.createElement('details');group.className='task-opening-questions';
      const title=document.createElement('summary');title.textContent='从一个问题开始';
      const choices=document.createElement('div');choices.className='task-help-choices';
      choices.append(...openingQuestions().map(openingQuestionButton));group.append(title,choices);return group;
    },
    createQuestionContext(questionId) {
      if(!questionId||!courseMeta().quizSubmitted)return null;
      const unit=typeof getUnit==='function'?getUnit():null,questions=unit?.quizQuestions||unit?.scene?.content?.questions||unit?.questions||[];
      const index=questions.findIndex(q=>q.id===questionId),q=questions[index];if(!q)return null;
      const record=typeof quizRecordsForUnit==='function'?quizRecordsForUnit(unit.id).filter(r=>r.questionId===questionId).at(-1):null;
      let response=record?.response??record?.answer??record?.selectedOption??'';
      if(typeof response==='string'&&response.startsWith('[')){try{response=JSON.parse(response);}catch{}}
      const labels=(Array.isArray(response)?response:[response]).map(value=>{const option=(q.options||[]).find(o=>String(o.value??o.id)===String(value));return value==='__unknown__'?'我不会':option?.text||option?.label||String(value||'未作答');});
      return quizQuestionContextNode({questionId,position:index+1,question:q.question||q.prompt||q.text||'',studentResponse:record?.responseLabel||record?.answerText||labels.join('；')});
    },
    async reloadLearnerPolicy() {
      proactiveDecision=null;pendingProactivePrompt=null;
      await loadProactiveStudy(courseMeta(),{force:true});render();scheduleDesignSpaceSync();
    },
    async pilotRequest(path="",body) {
      const token=state.authToken;if(!isSignedInNow())throw new Error("请先登录。");
      const response=await fetch("api/learning/pilot"+path,{method:body?"POST":"GET",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
      const result=await response.json();if(token!==state.authToken)throw new Error("登录账号已变化。");
      if(!response.ok||!result.ok)throw new Error(result.message||"预试记录暂未保存");return result.data;
    },
    async supportCycleRequest(action) {
      const s=designSpaceSnapshot(),owner=state.authToken;
      if(!s.signedIn||!s.active||s.locked||s.check||s.unitType!=="knowledge")throw new Error("请在知识点学习时使用，独立测验期间关闭帮助。");
      if(s.lecturePage&&action.action==='report'){
        await analyticsFlushUntilSettled(6000);
        if(owner!==state.authToken||courseMeta().lecturePage!==s.lecturePage||courseMeta().unitId!==s.unitId)return {stale:true};
      }
      const decisionAtStart=proactiveDecision?.decisionId||'',promptAtStart=pendingProactivePrompt?.interventionId||'';
      const response=await fetch("api/learning/support-cycle",{method:"POST",headers:{Authorization:`Bearer ${owner}`,"Content-Type":"application/json"},
        body:JSON.stringify({...action,...(action.action==="report"?{requestId:action.requestId||crypto.randomUUID()}:{}) ,scope:s.scopeKey,unitId:s.unitId,sceneType:s.sceneType})});
      const result=await response.json();
      const currentAfter=designSpaceSnapshot();
      if(owner!==state.authToken||!supportResponseStillCurrent(s,currentAfter,result.data?.cycle?.id)){
        // The server may have saved the old action, but it must never repaint
        // another lesson/scene or clear a later invitation. Re-read that view
        // through the usual context-bound status path.
        if(owner===state.authToken&&currentAfter.active&&currentAfter.signedIn&&!currentAfter.locked)loadProactiveStudy(courseMeta(),{force:true}).catch(()=>{});
        return {stale:true};
      }
      if(!response.ok||!result.ok)throw new Error(result.message||"本次操作未保存，请重试。");
      proactiveStudy.supportCycles=mergeSupportCycles(result.data.cycles);
      const cycle=result.data.cycle;
      if((cycle?.status==='closed'||cycle?.status==='postponed') && cycle.revision!==s.supportCycle?.revision)
        proactiveCoach?.supportResolved?.(cycle.closeReason||cycle.status);
      if (Array.isArray(result.data.deferredReviews)) {
        receiveDeferredReviews(result.data.deferredReviews,cycle.id);
        announceProactiveSnooze(result.data.deferredReviews,cycle.id);
      }
      if(["report","start_check"].includes(action.action)){
        if((proactiveDecision?.decisionId||'')===decisionAtStart)proactiveDecision=null;
        if((pendingProactivePrompt?.interventionId||'')===promptAtStart)pendingProactivePrompt=null;
      }
      render();scheduleDesignSpaceSync();return result.data;
    },
    async completeDeferredReview(item) {
      const initial=designSpaceSnapshot(),token=state.authToken;
      if(!initial.deferredReviews.some(review=>review.id===item.id&&review.source===item.source))return false;
      const response=await fetch("api/learning/proactive/deferred-reviews/complete",{
        method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},
        body:JSON.stringify({id:item.id,source:item.source})
      });
      const payload=await response.json();
      if(token!==state.authToken||initial.generation!==exposureGeneration)return false;
      if(!response.ok||!payload.ok)throw new Error(payload.message||"复盘记录还没保存，请重试。");
      receiveDeferredReviews(payload.data.deferredReviews,item.id);
      return true;
    },
    async proactiveActivityRequest(command) {
      const s=designSpaceSnapshot(),owner=state.authToken,decision=proactiveDecision;
      if(!s.signedIn||!s.active||s.locked||s.check||s.unitType!=="knowledge"||!decision?.serverIssued||decision.decisionId!==command.decisionId)throw new Error('当前提示已经结束或学习位置改变。');
      // The server checks the saved scene; finish its pending sync before an immediate activity click.
      if(typeof syncLearningSnapshot==='function'&&await syncLearningSnapshot('proactive_support_activity')===false)throw new Error('学习位置还没同步，请再点一次。');
      const ready=designSpaceSnapshot();
      if(owner!==state.authToken||s.generation!==ready.generation||s.scopeKey!==ready.scopeKey||s.sceneType!==ready.sceneType||!ready.active||ready.locked||ready.check||proactiveDecision?.decisionId!==command.decisionId)throw new Error('学习位置已改变，旧提示不会继续显示。');
      const response=await fetch(`api/learning/proactive/${encodeURIComponent(command.decisionId)}/activity`,{method:'POST',headers:{Authorization:`Bearer ${owner}`,'Content-Type':'application/json'},body:JSON.stringify({...command,chapterId:courseMeta().chapterId,unitId:s.unitId,sceneType:s.sceneType||'slide'})});
      const result=await response.json();
      const current=designSpaceSnapshot();
      if(owner!==state.authToken||s.generation!==current.generation||s.scopeKey!==current.scopeKey||s.sceneType!==current.sceneType||!current.active||current.locked||current.check||proactiveDecision?.decisionId!==command.decisionId)throw new Error('学习位置已改变，旧提示不会继续显示。');
      if(!response.ok||!result.ok)throw new Error(result.message||'操作未保存，请重试。');
      if(command.action==='tool')proactiveDecision.toolActions=result.data.toolActions;
      else proactiveDecision.activityState=result.data.activityState;
      scheduleDesignSpaceSync();return result.data;
    },
    async agentRuntimeRequest(action) {
      if(!isSignedInNow())throw new Error("请先登录。");
      const owner=state.authToken;
      const response=await fetch("api/learning/agent-runtime",{method:action?"POST":"GET",
        headers:{Authorization:`Bearer ${owner}`,"Content-Type":"application/json"},
        ...(action?{body:JSON.stringify(action)}:{})});
      const result=await response.json();
      if(owner!==state.authToken)throw new Error("登录账号已变化。");
      if(!response.ok||!result.ok)throw new Error(result.message||"读取学习记录失败。");
      proactiveStudy.agentRuntime=result.data;
      if(proactiveDecision?.authority?.receiptId) {
        const receipt=result.data.actions.find(r=>r.id===proactiveDecision.authority.receiptId);
        const grant=result.data.permissions.some(r=>r.id===proactiveDecision.authority.permissionId);
        if(receipt?.status==="undone" || !grant)proactiveDecision.authority={...proactiveDecision.authority,autoExpanded:false};
      }
      scheduleDesignSpaceSync();return result.data;
    },
    async researchControlRequest(profile,expectedRevision) {
      if(!isSignedInNow())throw new Error("请先登录测试账号。");
      const owner=state.authToken;
      const response=await fetch("api/learning/research-controls",{method:profile?"POST":"GET",
        headers:{Authorization:`Bearer ${owner}`,"Content-Type":"application/json"},
        ...(profile?{body:JSON.stringify({profile,expectedRevision})}:{})});
      const result=await response.json();
      if(owner!==state.authToken)throw new Error("登录账号已变化，请重新读取。");
      if(!response.ok||!result.ok)throw new Error(result.message||"读取设置失败。");
      if(profile){proactiveDecision=null;pendingProactivePrompt=null;await loadProactiveStudy(courseMeta(),{force:true});render();}
      return result.data;
    },
    setSupportView(view = {}) {
      if(proactiveStudy.researchControls?.enabled && proactiveStudy.researchControls.profile
        && (view.placement!==proactiveStudy.researchControls.profile.placement || view.modality!=="tip"))return false;
      if (!["inline", "sidebar"].includes(view.placement)
        || !["tip", "example", "interactive", "chat"].includes(view.modality)) return false;
      supportView = { placement: view.placement, modality: view.modality,format:supportView.format || "plain" };
      track("proactive_surface_selected", { ...supportView, decisionId: proactiveDecision?.decisionId || "",
        supportLevel: proactiveDecision?.supportLevel || proactiveScopeState()?.currentLevel || "L0",
        selectionSource: "learner" });
      render();
      return true;
    },
    createSupportContent() {
      const snapshot = designSpaceSnapshot();
      const fragment = document.createDocumentFragment();
      if (!snapshot.signedIn || snapshot.locked || !snapshot.active) return fragment;
      if (snapshot.check) {fragment.appendChild(proactiveVerificationNode(snapshot.check));if(snapshot.feedback?.tone==='error')fragment.appendChild(proactiveCheckFeedbackNode(snapshot.feedback));return fragment;}
      if(snapshot.preparingQuestion&&snapshot.supportCycle?.status!=='awaiting_check'){
        const waiting=document.createElement('section');waiting.className='support-turn-pending';
        const question=document.createElement('p');question.className='task-student-message';question.textContent=snapshot.preparingQuestion;
        const status=document.createElement('p');status.setAttribute('role','status');status.textContent='知点正在准备回复…';
        waiting.append(question,status);fragment.append(waiting);return fragment;
      }
      if(snapshot.returnScene&&!global.SupportCycleUI?.active(snapshot.supportCycle)){
        const scene=snapshot.returnScene;
        const back=document.createElement('button');back.type='button';
        back.textContent=`回到${scene==='slide'?'讲解':'「'+knowledgeSceneDisplayLabel(scene)+'」'}继续这轮帮助`;
        back.onclick=()=>{
          const current=designSpaceSnapshot();
          if(current.unitId!==snapshot.unitId||current.ownerKey!==snapshot.ownerKey||current.returnScene!==scene)return;
          if(scene==='slide')global.LearningWorkspace?.showLecture();
          else{setKnowledgeSceneType(snapshot.unitId,scene);global.LearningWorkspace?.showInteractive();}
        };
        fragment.append(back);
      }
      if(snapshot.muted){
        const notice=document.createElement('div');notice.className='support-quiet-state';notice.append('本知识点的主动提醒已关闭，仍可自己提问。');
        const restore=document.createElement('button');restore.type='button';restore.textContent='恢复本知识点提醒';restore.disabled=snapshot.busy;restore.onclick=()=>updateProactiveScopePreference('standard');notice.append(restore);fragment.append(notice);
      }
      if(snapshot.unitType==="knowledge" && snapshot.researchControls?.enabled) {
        const content=global.SupportCycleUI?.render(snapshot);if(content)fragment.append(content);
        if(global.SupportCycleUI?.active(snapshot.supportCycle)){
          if(snapshot.supportCycle.status==='awaiting_confirmation' && !snapshot.muted && canToggleProactiveScope(courseMeta())){
            const mute=document.createElement('button');
            mute.type='button';mute.className='support-quiet-action';mute.textContent='本节免打扰';
            mute.disabled=snapshot.busy||snapshot.supportBusy;
            mute.onclick=()=>updateProactiveScopePreference('off');
            (content?.querySelector('.support-invitation-disclosure')||fragment).append(mute);
          }
          return fragment;
        }
      }
      if (snapshot.offer) fragment.appendChild(proactiveInlineOfferNode(snapshot.offer, { recordShown: false }));
      if (snapshot.prompt) fragment.appendChild(proactivePromptNode(snapshot.prompt, { dismissible: true,task:true }));
      if(snapshot.unitType==='knowledge'&&snapshot.offer?.authority?.level==='A2'&&!snapshot.offer.assistanceActions?.length&&snapshot.researchControls?.enabled){
        const entry=document.createElement('button');entry.type='button';entry.className='support-action-help-entry';entry.textContent='请求一次计算或演示';
        entry.onclick=()=>global.SupportCycleUI?.openActionHelp(snapshot);fragment.append(entry);
      }
      if (snapshot.check) fragment.appendChild(proactiveVerificationNode(snapshot.check));
      if (snapshot.feedback && (!snapshot.feedback.questionId||!global.TaskSupport?.selectedQuestion||snapshot.feedback.questionId===global.TaskSupport.selectedQuestion)) fragment.appendChild(proactiveCheckFeedbackNode(snapshot.feedback));
      if (supportView.modality === "chat" && !global.TaskSupport?.hasConversation(snapshot) && !snapshot.prompt) {
        messages.slice(-4).forEach(message => fragment.appendChild(messageNode(message, { quizReviewActionable: false })));
      }
      return fragment;
    },
    observeSupportOffer(element, offer) {
      observeProactiveOffer(element, offer);
    },
    unobserveSupportOffer(element) {
      proactiveExposureMonitor?.unwatch(element?.querySelector('.knowledge-proactive-inline-offer-detail'));
      proactiveExposureMonitor?.unwatch(element);
    },
    confirmTaskExposure(offer) {
      return markProactiveSuggestionShown(offer,{exposureSource:"qualified_visible",placement:"inside_courseware",modality:"tip",fraction:.5,visibleDurationMs:1000,minimumFraction:.5,minimumDurationMs:1000});
    },
    confirmTaskPromptExposure(prompt,receipt){
      recordPromptExposure(prompt,{...receipt,placement:'inside_courseware'});
    },
    async startTaskCheck(){
      if(!await acceptDirectCueForAction())return false;
      const meta=courseMeta(),s=designSpaceSnapshot(),owner=state.authToken,generation=exposureGeneration;
      if(s.busy)throw new Error('知点还在回应，请等回复完成后再试。');
      if(!s.signedIn||s.locked||s.policyState?.lifecycle?.phase!=='accepted_pending_response')throw new Error('当前帮助状态已变化，请回到本题后重试。');
      const response=await fetch('api/learning/proactive/check',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${owner}`},body:JSON.stringify({action:'start',chapterId:meta.chapterId,unitId:meta.unitId,scopeKey:proactiveScopeKey(meta),sceneType:meta.sceneType||'slide'})});
      const payload=await response.json();
      if(owner!==state.authToken||generation!==exposureGeneration)return false;
      if(!response.ok)throw new Error(payload.message||'检查暂未打开，请重试。');
      pendingProactivePrompt=null;await loadProactiveStudy(meta,{force:true});if(owner!==state.authToken||generation!==exposureGeneration)return false;render();return true;
    },
    async askInTask(question, questionId="", options={inputOrigin:'action_button'}) {
      const s=designSpaceSnapshot(),meta=courseMeta();
      question=String(question||'').trim().slice(0,2000);
      if(!question||s.busy||s.supportBusy)return false;
      const warn=text=>{setStatus(text,'warning');taskRequestError={unitId:meta.unitId,sceneType:meta.sceneType||'slide',message:text};scheduleDesignSpaceSync();return false;};
      if(!s.signedIn||!s.active||s.locked||s.check||s.supportCycle?.status==='awaiting_check')return warn('请完成当前独立作答，再和知点讨论。');
      if(s.supportCycle?.status==='awaiting_confirmation'){
        const answered=await global.SupportCycleUI.confirmQuestion(s.supportCycle,question.length>600?'我想讨论刚才写下的问题。':question);
        if(answered&&question.length>600){
          const current=designSpaceSnapshot();
          if(current.ownerKey===s.ownerKey&&current.unitId===s.unitId&&current.supportCycle?.id===s.supportCycle.id&&['offered','engaged'].includes(current.supportCycle.status))
            return this.askInTask(question,questionId,options);
        }
        if(answered&&els.input.value.trim()===question){els.input.value='';resizeComposer();saveComposerDraft();}
        return answered;
      }
      if(['queued','postponed'].includes(s.supportCycle?.status))return warn('这轮帮助正在等待。你可以继续等，或取消后重新提问。');
      const cycleId=meta.unitType==='knowledge'&&['offered','engaged'].includes(s.supportCycle?.status)?s.supportCycle.id:'';
      questionId=questionId||s.prompt?.questionId||s.offer?.questionId||(meta.isQuiz?global.TaskSupport?.selectedQuestion:'')||'';
      if(questionId&&global.TaskSupport?.canSwitchQuestion&&!global.TaskSupport.canSwitchQuestion(questionId)){
        setStatus('请先把当前题的帮助告一段落，再看另一题；也可以明确结束本轮帮助。','warning');
        global.TaskSupport.locate();return false;
      }
      if(questionId){
        const card=[...document.querySelectorAll(".question-card[data-question]")].find(node=>node.dataset.question===questionId);
        if(!meta.isQuiz||!meta.quizSubmitted||!card)return false;
        activeContext=Core.normalizeContextRef({kind:"quiz",scope:"quiz",chapterId:meta.chapterId,unitId:meta.unitId,questionId,label:card.querySelector("h3")?.textContent||"题目复盘",confidence:"high"},meta);
        if(pendingProactivePrompt?.questionId&&pendingProactivePrompt.questionId!==questionId)pendingProactivePrompt=null;
      }
      const preparation={unitId:s.unitId,sceneType:s.sceneType,question};
      preparingTaskQuestion=preparation;taskRequestError=null;scheduleDesignSpaceSync();
      try {
        if(s.offer&&!await acceptDirectCueForAction(true))return warn('这条建议已经更新，请查看当前帮助后再发送。');
        if(cycleId&&typeof syncLearningSnapshot==='function'&&await syncLearningSnapshot('support_cycle_reply')===false)return warn('学习位置还没同步，请再发送一次。');
        const current=designSpaceSnapshot();
        if(preparingTaskQuestion!==preparation||s.ownerKey!==current.ownerKey||s.generation!==current.generation||s.unitId!==current.unitId||s.sceneType!==current.sceneType||current.locked||current.check||!current.active)return false;
        if(cycleId&&(current.supportCycle?.id!==cycleId||!['offered','engaged'].includes(current.supportCycle.status)))return warn('这轮帮助已结束，可以在当前题目重新提问。');
      } catch(error) {return warn(error.message||'问题还没发出去，请重试。');}
      finally{if(preparingTaskQuestion===preparation)preparingTaskQuestion=null;scheduleDesignSpaceSync();}
      global.TaskSupport?.openConversation?.(questionId);
      return Boolean(await submitQuestion({...options,question,inTask:true,supportCycleId:cycleId}));
    },
    async supportAction(action, value) {
      const snapshot = designSpaceSnapshot();
      if (!snapshot.signedIn || snapshot.locked || snapshot.check || !snapshot.active) return false;
      if (action === "mute") return updateProactiveScopePreference("off");
      if (action === "restore") return updateProactiveScopePreference("standard");
      if (action === "ask") {
        els.input.value = String(value || "").slice(0, 2000);
        return submitQuestion({inputOrigin:'action_button'});
      }
      // A render notification cannot establish exposure. Only the shared
      // visibility monitor or a learner action can issue the business receipt.
      return false;
    },
    trackSupportSurface(eventType, data = {}) {
      if (!["rendered", "visible", "opened", "interacted", "dismissed"].includes(eventType)) return;
      const snapshot = designSpaceSnapshot();
      if (!snapshot.signedIn || snapshot.locked) return;
      track(`proactive_surface_${eventType}`, { ...supportView, ...data,
        decisionId: snapshot.offer?.decisionId || "", scopeKey: snapshot.scopeKey });
    },
    workspaceSnapshot() {
      const meta = courseMeta();
      const locked = quizAssistantLocked(meta) || Boolean(proactiveVerificationCheck(meta))
        || Boolean(proactiveStudy.agentAssistanceBlocked || activeProactiveOutcomeSession());
      return {
        unitId: meta.unitId,
        unitLabel: meta.unitLabel,
        chapterLabel: meta.chapterLabel,
        nickname: state?.participant?.nickname || "",
        signedIn: isSignedInNow(),
        locked,
        pendingSupport: !locked && isSignedInNow() && Boolean(designSpaceSnapshot().offer
          || currentCheckFeedback(meta) || global.SupportCycleUI?.active(designSpaceSnapshot().supportCycle)),
        noteSyncLabel: noteSyncState === "synced" ? "已同步" : noteSyncState === "syncing"
          ? "同步中" : ["error", "pending"].includes(noteSyncState) ? "同步未完成，本机保留" : "本机记录",
        learningMemory: locked || !isSignedInNow() || !proactiveStudy.loaded
          || proactiveStudyKey!==`${String(state?.participant?.participantId||'')}|${meta.chapterId}` ? null : proactiveStudy.learningMemory,
        notes: locked || !isSignedInNow() ? [] : Notes.notesFor(localStorage, {
          ownerKey: noteOwnerKey(), unitId: meta.unitId
        })
      };
    },
    editWorkspaceNote(noteId = "") {
      const meta = courseMeta();
      if (!isSignedInNow() || !meta.unitId || quizAssistantLocked(meta)
        || proactiveStudy.agentAssistanceBlocked || activeProactiveOutcomeSession()) return false;
      const note = noteId ? Notes.notesFor(localStorage, {
        ownerKey: noteOwnerKey(), unitId: meta.unitId
      }).find((entry) => entry.id === noteId) : null;
      if (noteId && !note) return false;
      const anchor = document.querySelector("#workspace-note-new") || els.launcher;
      const contextRef = Core.normalizeContextRef(note?.contextRef || {
        kind: "text",
        scope: "slide",
        label: meta.unitLabel,
        excerpt: meta.unitLabel,
        confidence: "low",
        coarse: true
      }, meta);
      showNoteEditor({
        contextRef,
        workspace: true,
        locator: note?.locator,
        rect: anchor.getBoundingClientRect(),
        source: note?.locator?.source || "document"
      }, note);
      return true;
    },
    resetLearningGeneration() {
      exposureGeneration += 1;
      preparingTaskQuestion=null;
      activeRequest?.abort();
      activeRequest = null;
      isAsking = false;
      proactiveDecisionRequest?.abort();
      proactiveDecisionRequest = null;
      proactiveDecision = null;
      pendingProactivePrompt = null;
      proactiveCandidateId = "";
      historyRequestId += 1;
      conversationListRequestId += 1;
      proactiveStudyRequestId += 1;
      proactiveStudyInFlight = null;
      proactiveStudyRetry = null;
      clearTimeout(proactiveStudyRetryTimer);
      proactiveStudyRetryTimer = null;
      proactiveStudyKey = "";
      loadingHistory = false;
      loadingConversations = false;
      resetProactiveJustification();
      proactiveCheckFeedback=null;proactiveCheckSubmitting=false;
      proactiveStudy.supportCycles=[];proactiveStudy.deferredReviews=[];proactiveStudy.agentRuntime=null;proactiveStudy.policyStates=[];
      proactiveStudy.learningMemory = null;
      syncProactiveExposureOwner();
      const ownerKey = noteOwnerKey();
      Notes.clearOwnerNotes?.(localStorage, ownerKey);
      localStorage.removeItem(`${NOTE_MIGRATION_STORAGE_PREFIX}${ownerKey}`);
      localStorage.removeItem(`${NOTE_PENDING_STORAGE_PREFIX}${ownerKey}`);
      noteSyncRequestId += 1;
      activeConversationId = "";
      conversations = [];
      messages = [];
      noteSyncState = "local";
      syncNoteHighlights();
      render();
    },
    open(options = {}) {
      setOpen(true, options);
    },
    close() {
      setOpen(false);
    },
    async finishTaskDiscussion() {
      cancelResponse('discussion_closed');
      const s=designSpaceSnapshot(),life=s.policyState?.lifecycle;
      if(life?.phase==='accepted_pending_response'&&life.activeDecisionId&&s.policyState.checkContext?.unitId===s.unitId&&!global.SupportCycleUI?.active(s.supportCycle)){
        const owner=state.authToken,generation=exposureGeneration;
        try{
          const r=await fetch('api/learning/proactive/check',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${owner}`},
            body:JSON.stringify({action:'finish_discussion',decisionId:life.activeDecisionId,unitId:s.unitId,scopeKey:s.scopeKey,chapterId:s.chapterId,sceneType:s.sceneType||'slide'})});
          const payload=await r.json();
          if(owner!==state.authToken||generation!==exposureGeneration||courseMeta().unitId!==s.unitId)return false;
          if(!r.ok)throw new Error(payload.message||'这轮帮助暂未结束，请重试。');
          if(payload.data?.policyState)applyProactiveStudy({...proactiveStudy,policyState:payload.data.policyState});
        }catch(error){
          taskRequestError={unitId:s.unitId,sceneType:s.sceneType||'slide',message:error.message};
          setStatus(error.message,'warning');render();return false;
        }
      }
      global.TaskSupport?.markDiscussionClosed?.();
      pendingProactivePrompt=null;pendingGeneratedDraft='';
      for(const result of checkFeedbackHistory())try{localStorage.setItem(feedbackStorageKey(result.id),'1');}catch{}
      proactiveCheckFeedback=null;
      setOpen(false,{focus:false});render();scheduleDesignSpaceSync();
    },
    ask(question = "") {
      if(activeTaskHelp(designSpaceSnapshot()))return global.KnowledgeAssistant.askInTask(question);
      els.input.value = String(question || "");
      resizeComposer();
      setOpen(true);
      return submitQuestion({inputOrigin:'programmatic'});
    },
    outcomeNavigationAction: proactiveOutcomeNavigationAction,
    openOutcomeStage: openProactiveOutcomeStage,
    useContext,
    saveSelectionNote,
    syncFullscreenHost
  });

  syncFullscreenHost();
  applyLauncherPlacement();
  setupLauncherDrag();
  setupPanelDrag();
  applyPanelPosition();
  render();
  scheduleSync();
  global.dispatchEvent(new CustomEvent("cq:knowledge-assistant-ready"));
})(window);
