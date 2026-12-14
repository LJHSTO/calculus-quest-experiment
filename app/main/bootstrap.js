// Bottom navigation, auth wiring, interaction tracking, and app startup.
let learningActionDockFrame = 0;

function syncLearningActionDockPosition() {
  const wrapper = document.querySelector("#learning-action-dock");
  const player = document.querySelector("#learn-view .player");
  const learnView = document.querySelector("#learn-view");
  if (!wrapper || !player) return false;
  const active = learnView?.classList.contains("active")
    && wrapper.childElementCount > 0;
  wrapper.hidden = !active;
  if (!active) return false;
  const rect = player.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const edge = window.innerWidth <= 760 ? 10 : 12;
  const left = Math.max(edge, Math.round(rect.left + edge));
  const right = Math.max(edge, Math.round(viewportWidth - rect.right + edge));
  wrapper.style.setProperty("--learning-dock-left", `${left}px`);
  wrapper.style.setProperty("--learning-dock-right", `${right}px`);
  return true;
}

function scheduleLearningActionDockPosition() {
  if (learningActionDockFrame) window.cancelAnimationFrame(learningActionDockFrame);
  learningActionDockFrame = window.requestAnimationFrame(() => {
    learningActionDockFrame = 0;
    syncLearningActionDockPosition();
  });
}

function renderBottomNextButton() {
  const unit = getUnit();
  if (learningNavigationNoticeUnit && learningNavigationNoticeUnit !== unit?.id) clearLearningNavigationNotice();
  const wrapper = document.querySelector("#learning-action-dock");
  if (!wrapper) return;
  wrapper.replaceChildren();
  if (!unit) {
    wrapper.hidden = true;
    return;
  }
  if((state.submittedQuizzes||[]).includes(unit.id)&&window.LearnerSetup?.afterPretest(unit)){
    const next=document.createElement('button');next.type='button';next.className='button primary bottom-nav-btn guided-next';next.dataset.quizPathAction='pilot-next';next.textContent=window.LearnerSetup.pretestActionLabel();if(next.textContent==='继续学习'){const status=document.createElement('span');status.className='learner-configured-status';status.textContent=window.LearnerSetup.pretestStatusLabel();wrapper.append(status);}wrapper.append(next);wrapper.hidden=false;scheduleLearningActionDockPosition();return;
  }
  if((state.submittedQuizzes||[]).includes(unit.id)&&window.LearnerSetup?.afterPosttest(unit)){
    const next=document.createElement('button');next.type='button';next.className='button primary bottom-nav-btn guided-next';next.textContent=window.LearnerSetup.posttestActionLabel();next.onclick=()=>window.LearnerSetup.continueAfterPosttest();wrapper.append(next);wrapper.hidden=false;scheduleLearningActionDockPosition();return;
  }
  if (document.querySelector(".core-learning-workspace.is-coach-surface")) {
    wrapper.hidden = true;
    return;
  }

  const formativeGate=typeof requiredFormativeAfter==="function"&&requiredFormativeAfter(unit.id);
  const knowledgeTransition = !formativeGate&&typeof agenticPendingKnowledgeTransitionFor === "function"
    ? agenticPendingKnowledgeTransitionFor(unit.id)
    : null;
  const outcomeAction = window.KnowledgeAssistant?.outcomeNavigationAction?.(unit) || null;

  const previous = typeof agenticPreviousUnlockedUnitBefore === "function"
    ? agenticPreviousUnlockedUnitBefore(unit.id)
    : null;
  if (previous && !knowledgeTransition) {
    const prevBtn = document.createElement("button");
    prevBtn.className = "button soft bottom-nav-btn bottom-nav-prev";
    prevBtn.type = "button";
    prevBtn.textContent = "上一节";
    prevBtn.addEventListener("click", goToPrevUnit);
    wrapper.appendChild(prevBtn);
  }
  if(unit.id===window.StudyStages?.firstLessonCheck&&firstLessonCalibrationRequired()){
    const review=document.createElement('button');
    review.type='button';review.className='button primary bottom-nav-btn';
    review.textContent='填写第 1 课反馈';review.onclick=focusFirstLessonCalibration;
    wrapper.append(review);wrapper.hidden=false;scheduleLearningActionDockPosition();return;
  }

  const nextBtn = document.createElement("button");
  nextBtn.className = "button primary bottom-nav-btn";
  nextBtn.type = "button";
  nextBtn.dataset.learningPrimaryAction = "true";
  const needsQuizSubmit = unit.type === "quiz" && !unit.placeholderQuiz && !(state.submittedQuizzes || []).includes(unit.id);
  const knowledgeAction = window.LearningWorkspace?.knowledgePrimaryAction?.(unit);
  const quizReviewBlock = unit.type==='quiz' ? window.TaskSupport?.quizReviewBlock?.() : '';
  const needsSceneChoice = !knowledgeAction && unit.type === "knowledge" && !selectedKnowledgeSceneType(unit);
  const pending = typeof agenticIsCurrentPending === "function" && agenticIsCurrentPending(unit.id);
  const returningToQuiz = typeof quizResourceReviewContext === "function"
    && Boolean(quizResourceReviewContext(unit.id));
  // The form owns submission and points out any missing answers.
  if (globalThis.StudyEntry && needsQuizSubmit && !outcomeAction && !returningToQuiz) {
    wrapper.hidden = !wrapper.childElementCount;
    scheduleLearningActionDockPosition();
    return;
  }
  const cta = typeof agenticCompletionCta === "function"
    ? agenticCompletionCta(unit)
    : { label: state.completed.includes(unit.id) ? "复习并跳到下一节" : "完成本节并跳到下一节", disabled: false };
  const completionAllowed = typeof agenticUnitCompletionAllowed !== "function"
    || agenticUnitCompletionAllowed(unit.id);
  nextBtn.disabled = outcomeAction
    ? Boolean(outcomeAction.disabled)
    : !returningToQuiz && (!completionAllowed || (!needsSceneChoice && !needsQuizSubmit && !pending && Boolean(cta.disabled)));
  nextBtn.textContent = outcomeAction?.label || (returningToQuiz
    ? "返回测验"
    : knowledgeTransition
      ? "请选择下一步"
    : !completionAllowed
    ? "未解锁：先接受学习建议"
    : needsSceneChoice
    ? "先选择一个互动场景"
    : needsQuizSubmit
      ? "先提交测验"
    : pending && !formativeGate
        ? "先选择下一步"
        : cta.label);
  if (outcomeAction) {
    nextBtn.dataset.outcomeStage = outcomeAction.stageId || "";
    nextBtn.setAttribute("aria-controls", "knowledge-outcomes-dialog");
  } else if (knowledgeTransition) {
    nextBtn.textContent = "请选择下一步";
    nextBtn.setAttribute("aria-controls", "agentic-coach-panel");
    nextBtn.dataset.focusKnowledgeTransition = "true";
  }
  if (needsSceneChoice) {
    nextBtn.dataset.scrollKnowledgeScene = "true";
    nextBtn.setAttribute("aria-controls", "knowledge-scene-panel");
  }
  const stageLabel=window.ThreeArmStudyUI?.pendingStageLabel?.(unit);
  if(stageLabel&&!outcomeAction&&!needsQuizSubmit){
    nextBtn.textContent=stageLabel;
    nextBtn.disabled=false;
  }
  if (quizReviewBlock && !outcomeAction && !needsQuizSubmit) {
    nextBtn.textContent = quizReviewBlock;
    nextBtn.disabled = false;
  }
  nextBtn.addEventListener("click",async()=>{
    if(outcomeAction)return window.KnowledgeAssistant?.openOutcomeStage?.(outcomeAction.stageId || "");
    if(knowledgeAction?.offerId){
      nextBtn.disabled=true;
      const session=learningSession();
      try{
        const id=knowledgeAction.offerId;
        const saved=await (knowledgeAction.directOffer
          ?window.KnowledgeAssistant.closeLessonOffer(id):window.SupportCycleUI.resolveBeforeQuiz(id));
        if(!learningSessionIsCurrent(session)||getUnit()?.id!==unit.id)return;
        if(!saved){window.TaskSupport?.locate?.();return;}
      }finally{
        if(nextBtn.isConnected)nextBtn.disabled=false;
      }
    }
    return completeAndAdvanceCurrentUnit();
  });
  const originalCore=unit.type==='knowledge'&&document.querySelector(`.core-learning-workspace[data-classroom-surface="interactive"] .multi-scene-scene-panel:not([hidden]) [data-original-core-task="${CSS.escape(unit.id)}"]`);
  const originalScene=window.CoreLearningTask?.originalScenes?.[unit.id];
  if(originalCore&&originalScene&&knowledgeAction&&!['independent_check','lecture_next','enter_interaction','loading','review_formative'].includes(knowledgeAction.kind)){
    const status=document.createElement('span');status.className='original-core-status';status.dataset.originalCoreStatus='';status.dataset.originalCoreUnit=unit.id;status.setAttribute('role','status');status.textContent=originalScene.completion;
    wrapper.append(status);
    if(knowledgeAction.kind==='complete'&&!knowledgeAction.offerId&&!originalCore.querySelector('[data-core-advanced-challenge]')&&window.CoreLearningActivity?.result(unit)?.correct
      &&window.CoreAdvancedChallengeContent?.tasks[unit.id]){
      const extension=document.createElement('button');
      extension.type='button';extension.className='button soft bottom-nav-btn';extension.textContent='选做延伸挑战';
      extension.addEventListener('click',()=>{
        if(window.KnowledgeAssistant?.pendingIndependentCheck?.())return;
        window.CoreLearningActivity.openExtension(unit);
      });
      wrapper.append(extension);
    }
  }
  wrapper.appendChild(nextBtn);
  if(originalCore)window.CoreLearningActivity?.updateOriginalStatus?.(unit);
  wrapper.hidden = false;
  scheduleLearningActionDockPosition();
}

let quizReviewNavigationKey = '';
window.addEventListener('cq:proactive-state', event => {
  const next = event.detail;
  const block = window.TaskSupport?.quizReviewBlock?.(next) || '';
  const key = block ? `${next.unitId}:${block}` : '';
  if (key !== quizReviewNavigationKey) {
    quizReviewNavigationKey = key;
    renderBottomNextButton();
  }
  document.querySelectorAll('[data-quiz-review-next]').forEach(button => {
    const label = block || button.dataset.quizReviewNext;
    if (button.textContent !== label) button.textContent = label;
  });
});

let authMode = "login";

function setProfileFeedback(message = "", tone = "muted") {
  if (!els.profileFeedback) return;
  els.profileFeedback.textContent = message;
  els.profileFeedback.dataset.tone = tone;
}

function clearProfileInvalidState() {
  [els.profileNickname, els.profileEmail].forEach((input) => {
    if (!input) return;
    input.removeAttribute("aria-invalid");
  });
}

function markProfileField(field = "") {
  const input = field === "nickname" ? els.profileNickname
    : field === "email" ? els.profileEmail
      : null;
  if (!input) return;
  input.setAttribute("aria-invalid", "true");
  input.focus();
  input.select?.();
}

function profileFieldFromError(error) {
  if (error?.field === "nickname" || error?.field === "email") return error.field;
  const message = error?.message || "";
  if (message.includes("昵称")) return "nickname";
  if (message.includes("邮箱")) return "email";
  return "";
}

function setAuthMode(mode) {
  const previousAuthMode = authMode;
  authMode = mode === "register" ? "register" : "login";
  const modeChanged = previousAuthMode !== authMode;
  if (els.loginForm) {
    els.loginForm.dataset.authFormMode = authMode;
    els.loginForm.classList.toggle("is-register", authMode === "register");
    els.loginForm.classList.toggle("is-login", authMode === "login");
  }
  document.querySelectorAll("[data-auth-mode]").forEach((button) => {
    button.classList.toggle("active", button.dataset.authMode === authMode);
    button.setAttribute("aria-pressed", button.dataset.authMode === authMode ? "true" : "false");
  });
  document.querySelectorAll("[data-register-fields]").forEach((node) => {
    node.hidden = authMode !== "register";
  });
  document.querySelectorAll("[data-login-field]").forEach((node) => {
    node.hidden = authMode !== "login";
  });
  document.querySelectorAll("[data-login-note]").forEach((node) => {
    node.hidden = authMode !== "login";
  });
  document.querySelectorAll("[data-register-note]").forEach((node) => {
    node.hidden = authMode !== "register";
  });
  if (els.loginTitle) els.loginTitle.textContent = authMode === "register" ? "注册账号" : "登录账号";
  const studyRegistration = window.StudyEntry?.arm === 'assigned';
  const registrationLink = studyRegistration && Boolean(window.StudyEntry?.registrationToken);
  if (els.loginCopy) {
    els.loginCopy.textContent = authMode === "register"
      ? registrationLink
        ? "链接已绑定你的 CQ 编号。设置密码即可注册。"
        : studyRegistration ? "请准备主试发放的 CQ 编号和一次性邀请码。" : "创建学习账号后，可随时回来继续学习。"
      : studyRegistration ? "使用主试发放的 CQ 编号登录，随访时使用同一个编号。" : "输入注册时使用的昵称或邮箱。";
  }
  if (els.loginSubmit) els.loginSubmit.textContent = authMode === "register" ? "注册并进入学习" : "登录";
  for (const note of document.querySelectorAll('[data-login-note],[data-register-note]')) note.hidden = true;
  if (els.loginIdentifier) {
    els.loginIdentifier.required = authMode === "login";
    els.loginIdentifier.previousElementSibling.textContent = studyRegistration ? 'CQ 编号' : '昵称或邮箱';
    els.loginIdentifier.placeholder = studyRegistration ? '输入 CQ 编号' : '输入昵称或邮箱';
    if (authMode === "register") els.loginIdentifier.value = "";
  }
  if (els.loginPassword) {
    els.loginPassword.required = authMode === "login";
    if (authMode === "register") els.loginPassword.value = "";
  }
  if (els.registerPassword) {
    els.registerPassword.minLength = 12;
    els.registerPassword.placeholder = "12–72 个字符，可用长短语";
  }
  if (els.registerPasswordConfirm) els.registerPasswordConfirm.minLength = 12;
  const inviteLabel = els.registerInvite?.closest('label');
  if (inviteLabel) inviteLabel.hidden = registrationLink;
  const cqField = document.getElementById('registration-cq-code');
  cqField.closest('label').hidden = !studyRegistration || registrationLink;
  cqField.required = authMode === 'register' && studyRegistration && !registrationLink;
  for (const input of [els.nickname, els.email]) {
    input.closest('label').hidden = studyRegistration;
    input.disabled = studyRegistration;
  }
  if (els.registerPassword) {
    els.registerPassword.required = authMode === "register";
    if (modeChanged && authMode !== "register") els.registerPassword.value = "";
  }
  if (els.registerPasswordConfirm) {
    els.registerPasswordConfirm.required = authMode === "register";
    if (modeChanged && authMode !== "register") els.registerPasswordConfirm.value = "";
  }
  if (els.loginFeedback) els.loginFeedback.textContent = "";
  if (modeChanged) {
    (authMode === "register"
      ? registrationLink ? els.registerPassword : studyRegistration ? cqField : els.nickname
      : els.loginIdentifier)?.focus();
  }
}

document.querySelectorAll("[data-auth-mode]").forEach((button) => {
  button.addEventListener("click", () => setAuthMode(button.dataset.authMode));
});
setAuthMode(window.StudyEntry?.registrationToken ? 'register' : 'login');
els.authGate?.addEventListener('cancel',event=>event.preventDefault());
els.authGate?.addEventListener('keydown',event=>{
  if(event.key!=='Tab'||event.altKey||event.ctrlKey||event.metaKey)return;
  const items=[...els.authGate.querySelectorAll('button,input,select,textarea,a[href],[tabindex]')]
    .filter(node=>!node.disabled&&node.tabIndex>=0&&node.getClientRects().length>0);
  if(!items.length)return;
  const first=items[0],last=items.at(-1);
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
});

els.authAction?.addEventListener("click", () => {
  setAuthMode(window.StudyEntry?.arm === 'assigned' && window.StudyEntry?.registrationToken ? "register" : "login");
  showLogin();
});

window.addEventListener("online", resumePendingLearningSync);
document.addEventListener("visibilitychange", () => { if (!document.hidden) resumePendingLearningSync(); });

els.authMenuToggle?.addEventListener("click", (event) => {
  event.stopPropagation();
  setUserMenuOpen(els.authMenuPanel?.hidden ?? true);
});

els.authLogout?.addEventListener("click", async () => {
  if (els.authLogout.disabled) return;
  // The menu used to be hidden before the button was disabled, so the disabled
  // state was never visible and a second click was silently swallowed. Show the
  // work instead of hiding it.
  const label = els.authLogout.textContent;
  els.authLogout.disabled = true;
  els.authLogout.textContent = "正在退出…";
  try {
    await logoutParticipant();
    document.querySelector("#password-change-form")?.reset();
    const passwordFeedback = document.querySelector("[data-password-feedback]");
    if (passwordFeedback) passwordFeedback.textContent = "";
    window.dispatchEvent(new CustomEvent("cq:participant-change", {
      detail: { participantId: "" }
    }));
  } catch (error) {
    console.warn("Logout failed:", error.message);
    alert(error.message || "退出失败，请稍后再试。");
  } finally {
    els.authLogout.textContent = label;
    els.authLogout.disabled = false;
    setUserMenuOpen(false);
  }
});

els.authMenuPanel?.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", () => setUserMenuOpen(false));
});

document.addEventListener("click", (event) => {
  if (!els.userMenu || els.userMenu.hidden) return;
  if (!els.userMenu.contains(event.target)) setUserMenuOpen(false);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") setUserMenuOpen(false);
});

els.loginForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const currentMode = els.loginForm?.dataset.authFormMode === "register" ? "register" : "login";
  authMode = currentMode;
  const password = currentMode === "register"
    ? els.registerPassword?.value || ""
    : els.loginPassword?.value || "";
  const credentials = currentMode === "register"
    ? {
        mode: "register",
        inviteCode: els.registerInvite?.value.trim() || "",
        cqCode: document.getElementById('registration-cq-code').value.trim(),
        nickname: els.nickname.disabled ? "" : els.nickname.value.trim(),
        email: els.email.disabled ? "" : els.email.value.trim(),
        registrationToken: window.StudyEntry?.registrationToken || "",
        password
      }
    : {
        mode: "login",
        identifier: els.loginIdentifier?.value.trim() || "",
        password
      };
  if (currentMode === "register") {
    const registrationLink = Boolean(credentials.registrationToken);
    const confirmPassword = els.registerPasswordConfirm?.value || "";
    if (window.StudyEntry?.arm === 'assigned' && !registrationLink && !/^CQ-[0-9A-F]{20}$/i.test(credentials.cqCode)) {
      els.loginFeedback.textContent = "请输入主试发放的完整 CQ 编号。";
      return;
    }
    if (window.StudyEntry?.arm !== 'assigned' && !credentials.nickname && !credentials.email) {
      els.loginFeedback.textContent = "注册时请至少填写昵称或邮箱其中一项。";
      return;
    }
    if (credentials.nickname && credentials.nickname.length < 2) {
      els.loginFeedback.textContent = "昵称需要 2-24 个字符。";
      return;
    }
    if (password !== confirmPassword) {
      els.loginFeedback.textContent = "两次输入的密码不一致。";
      return;
    }
  } else if (window.StudyEntry?.arm === 'assigned' && !/^CQ-[0-9A-F]{20}$/i.test(credentials.identifier)) {
    els.loginFeedback.textContent = "登录时请输入主试发放的完整 CQ 编号。";
    return;
  } else if (!credentials.identifier) {
    els.loginFeedback.textContent = "登录时请填写昵称或邮箱。";
    return;
  }
  if (currentMode === "register" && Array.from(password).length < 12) {
    els.loginFeedback.textContent = "密码需要至少 12 个字符。";
    return;
  }

  els.loginFeedback.textContent = currentMode === "register" ? "正在创建账号..." : "正在进入学习...";
  els.loginForm.querySelector("button[type='submit']").disabled = true;
  try {
    await loginParticipant(credentials);
    window.dispatchEvent(new CustomEvent("cq:participant-change", {
      detail: { participantId: state.participant?.participantId || "" }
    }));
    analyticsTrack(currentMode === "register" ? "register_success" : "login_success", { source: "auth" });
    setupInteractionTracking();
    if (currentUnitId) analyticsEnterUnit(getUnit(currentUnitId), "login");
    if (currentMode === "register") {
      if (els.registerInvite) els.registerInvite.value = "";
      if (els.registerPassword) els.registerPassword.value = "";
      if (els.registerPasswordConfirm) els.registerPasswordConfirm.value = "";
    } else if (els.loginPassword) {
      els.loginPassword.value = "";
    }
    els.loginFeedback.textContent = "";
  } catch (error) {
    els.loginFeedback.textContent = error.message || "登录失败，请稍后再试。";
  } finally {
    els.loginForm.querySelector("button[type='submit']").disabled = false;
  }
});

els.profileForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearProfileInvalidState();
  const nickname = els.profileNickname?.value.trim() || "";
  const email = els.profileEmail?.value.trim() || "";
  if (!nickname && !email) {
    setProfileFeedback("昵称和邮箱至少保留一个。", "error");
    markProfileField("nickname");
    return;
  }
  if (nickname && Array.from(nickname).length < 2) {
    setProfileFeedback("昵称需要 2-24 个字符。", "error");
    markProfileField("nickname");
    return;
  }
  if (nickname === (state.participant?.nickname || "") && email === (state.participant?.email || "")) {
    setProfileFeedback("账号信息没有变化。", "muted");
    return;
  }
  if (els.profileSave) els.profileSave.disabled = true;
  setProfileFeedback("正在保存...", "muted");
  try {
    await updateParticipantProfile({ nickname, email });
    clearProfileInvalidState();
    setProfileFeedback("已保存。", "ok");
    renderAll();
  } catch (error) {
    const field = profileFieldFromError(error);
    markProfileField(field);
    const suffix = error.status === 409 ? "本次修改没有保存，请换一个后再试。" : "";
    setProfileFeedback(`${error.message || "保存失败，请稍后再试。"}${suffix}`, "error");
  } finally {
    if (els.profileSave) els.profileSave.disabled = false;
  }
});

document.querySelector("#password-change-form")?.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget, feedback = form.querySelector("[data-password-feedback]"), button = form.querySelector("button");
  const currentPassword = form.elements.currentPassword.value, newPassword = form.elements.newPassword.value;
  if (newPassword !== form.elements.confirmPassword.value) { feedback.textContent = "两次新密码不一致。"; return; }
  button.disabled = true; feedback.textContent = "正在更新密码…";
  try {
    const result = await apiRequest("/api/auth/password", { currentPassword, newPassword });
    form.reset(); feedback.textContent = result.message;
  } catch (error) { feedback.textContent = error.message || "密码未更新，请稍后重试。"; }
  finally { button.disabled = false; }
});

[els.profileNickname, els.profileEmail].forEach((input) => {
  input?.addEventListener("input", () => {
    input.removeAttribute("aria-invalid");
    if (els.profileFeedback?.dataset.tone === "error") setProfileFeedback("");
  });
});

const CHAPTER_HOVER_OPEN_DELAY_MS = 120;
const CHAPTER_HOVER_CLOSE_DELAY_MS = 240;

function updateLearningRailToggle(toggle, { expanded, label }) {
  if (!toggle) return;
  const labelNode = toggle.querySelector("[data-learning-toggle-label]");
  if (labelNode && label) labelNode.textContent = label;
  toggle.classList.toggle("is-expanded", Boolean(expanded));
  toggle.dataset.state = expanded ? "expanded" : "collapsed";
}

function announceLearningLayoutChange(reason = "rail-change") {
  const shell = document.querySelector(".learning-shell");
  window.dispatchEvent(new CustomEvent("cq:learning-layout-change", {
    detail: {
      reason,
      lessonCollapsed: Boolean(shell?.classList.contains("lesson-collapsed")),
      chapterCollapsed: Boolean(shell?.classList.contains("chapter-collapsed"))
    }
  }));
}

function setChapterRailCollapsed(collapsed, options = {}) {
  const rail = document.getElementById("chapter-rail");
  const toggle = document.getElementById("chapter-rail-toggle");
  const shell = rail?.closest(".learning-shell");
  if (!rail || !toggle) return false;
  const shouldPersist = options.persist !== false;
  rail.classList.toggle("collapsed", collapsed);
  rail.setAttribute("aria-hidden", collapsed ? "true" : "false");
  shell?.classList.toggle("chapter-collapsed", collapsed);
  updateLearningRailToggle(toggle, { expanded: !collapsed, label: "章节" });
  toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
  toggle.setAttribute("aria-label", collapsed ? "展开章节列表" : "关闭章节列表");
  toggle.setAttribute(
    "title",
    collapsed ? "悬浮查看章节，点击可保持展开" : "点击收起章节列表"
  );
  announceLearningLayoutChange(collapsed ? "chapter-rail-collapsed" : "chapter-rail-expanded");
  if (shouldPersist) localStorage.setItem("chapterRailCollapsed", collapsed ? "1" : "0");
  if (!collapsed && options.focusCurrent !== false) {
    window.requestAnimationFrame(() => {
      rail.querySelector("[data-chapter].active")?.focus();
    });
  }
  return true;
}

function setupChapterRailToggle() {
  const rail = document.getElementById("chapter-rail");
  const toggle = document.getElementById("chapter-rail-toggle");
  if (!rail || !toggle) return;

  let hoverOpenTimer = null;
  let hoverCloseTimer = null;
  let pinnedOpen = false;
  const supportsHover = () => (
    window.matchMedia?.("(hover: hover) and (pointer: fine)")?.matches
    && window.innerWidth > 1180
  );
  const clearHoverTimers = () => {
    clearTimeout(hoverOpenTimer);
    clearTimeout(hoverCloseTimer);
    hoverOpenTimer = null;
    hoverCloseTimer = null;
  };
  const scheduleHoverOpen = (event) => {
    if (!supportsHover() || event?.pointerType === "touch") return;
    clearTimeout(hoverCloseTimer);
    clearTimeout(hoverOpenTimer);
    hoverOpenTimer = window.setTimeout(() => {
      if (document.querySelector("#knowledge-assistant-root.is-open")) return;
      setChapterRailCollapsed(false, { persist: false, focusCurrent: false });
    }, CHAPTER_HOVER_OPEN_DELAY_MS);
  };
  const scheduleHoverClose = (event) => {
    if (!supportsHover() || event?.pointerType === "touch" || pinnedOpen) return;
    clearTimeout(hoverOpenTimer);
    clearTimeout(hoverCloseTimer);
    hoverCloseTimer = window.setTimeout(() => {
      setChapterRailCollapsed(true, { persist: false, focusCurrent: false });
    }, CHAPTER_HOVER_CLOSE_DELAY_MS);
  };

  setChapterRailCollapsed(true, { persist: false, focusCurrent: false });
  toggle.addEventListener("pointerenter", scheduleHoverOpen);
  rail.addEventListener("pointerenter", scheduleHoverOpen);
  toggle.addEventListener("pointerleave", scheduleHoverClose);
  rail.addEventListener("pointerleave", scheduleHoverClose);
  toggle.addEventListener("click", () => {
    clearHoverTimers();
    const expanded = !rail.classList.contains("collapsed");
    if (expanded && !pinnedOpen) {
      pinnedOpen = true;
      setChapterRailCollapsed(false);
      return;
    }
    pinnedOpen = !expanded;
    setChapterRailCollapsed(expanded);
  });
  document.addEventListener("click", (event) => {
    if (rail.classList.contains("collapsed")) return;
    if (rail.contains(event.target) || toggle.contains(event.target)) return;
    pinnedOpen = false;
    clearHoverTimers();
    setChapterRailCollapsed(true, { persist: false, focusCurrent: false });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || rail.classList.contains("collapsed")) return;
    pinnedOpen = false;
    clearHoverTimers();
    setChapterRailCollapsed(true, { persist: false, focusCurrent: false });
    toggle.focus();
  });
  window.addEventListener("cq:knowledge-assistant-visibility", (event) => {
    if (!event.detail?.open) return;
    pinnedOpen = false;
    clearHoverTimers();
    setChapterRailCollapsed(true, { persist: false, focusCurrent: false });
  });
}

function setLessonRailCollapsed(collapsed, options = {}) {
  const rail = document.getElementById("lesson-rail");
  const toggle = document.getElementById("lesson-rail-toggle");
  const shell = rail?.closest(".learning-shell");
  if (!rail || !toggle) return false;
  const shouldPersist = options.persist !== false;
  rail.classList.toggle("collapsed", collapsed);
  rail.setAttribute("aria-hidden", collapsed ? "true" : "false");
  shell?.classList.toggle("lesson-collapsed", collapsed);
  updateLearningRailToggle(toggle, { expanded: !collapsed, label: "路径" });
  toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
  toggle.setAttribute("aria-label", collapsed ? "展开本章路径" : "收起本章路径");
  toggle.setAttribute("title", collapsed ? "展开本章路径" : "收起本章路径");
  announceLearningLayoutChange(collapsed ? "lesson-rail-collapsed" : "lesson-rail-expanded");
  if (shouldPersist) {
    try {
      localStorage.setItem("lessonRailCollapsed", collapsed ? "1" : "0");
    } catch {}
  }
  if (!collapsed && options.focusCurrent) {
    window.requestAnimationFrame(() => {
      rail.querySelector("[data-unit].active, .lesson-card.active, .lesson-cluster-card.active")?.focus?.();
    });
  }
  return true;
}

function setupLessonRailToggle() {
  const rail = document.getElementById("lesson-rail");
  const toggle = document.getElementById("lesson-rail-toggle");
  if (!rail || !toggle) return;

  let collapsed = false;
  try {
    collapsed = localStorage.getItem("lessonRailCollapsed") === "1";
  } catch {}
  if (document.querySelector("#knowledge-assistant-root.is-open") && window.innerWidth <= 1180) collapsed = true;
  setLessonRailCollapsed(collapsed, { persist: false, focusCurrent: false });

  toggle.addEventListener("click", () => {
    setLessonRailCollapsed(!rail.classList.contains("collapsed"));
  });
  window.addEventListener("cq:knowledge-assistant-visibility", (event) => {
    if (!event.detail?.open) return;
    if (document.querySelector(".core-learning-workspace") && window.innerWidth > 1180) return;
    setLessonRailCollapsed(true, { persist: false, focusCurrent: false });
    setChapterRailCollapsed(true, { persist: false, focusCurrent: false });
  });
}

window.addEventListener("resize", scheduleLearningActionDockPosition);
window.addEventListener("scroll", scheduleLearningActionDockPosition, { passive: true });
window.addEventListener("cq:learning-layout-change", scheduleLearningActionDockPosition);
window.addEventListener("cq:lesson-rendered", scheduleLearningActionDockPosition);
window.addEventListener("cq:proactive-outcomes-change", () => {
  renderBottomNextButton();
});
document.addEventListener("fullscreenchange", scheduleLearningActionDockPosition);

async function init() {
  const reloadPosition = learningPositionForReload();
  const safetyTimer = setTimeout(() => {
    document.getElementById("app-loader")?.classList.add("hidden");
  }, 8000);

  try {
    if(window.Rehearsal)await window.Rehearsal.enter();
    renderAuth();
    if (state.authToken) {
      const restoringToken = state.authToken, restoringGeneration = logoutGeneration;
      const restoreIsCurrent = () => state.authToken === restoringToken && logoutGeneration === restoringGeneration;
      try {
        // A login from another entry can have a valid token without this page's
        // cached participant, or can belong to a different cached participant.
        const identity = await apiRequest("/api/auth/me", {});
        if (restoreIsCurrent()) {
          const participant = identity.participant;
          const changedParticipant = state.participant?.participantId !== participant.participantId;
          let hasSavedState = !changedParticipant;
          if (changedParticipant) {
            const authToken = state.authToken;
            const saved = localStorage.getItem(storageKeyFor(participant.participantId));
            let restored = {};
            try { restored = saved ? JSON.parse(saved) : {}; } catch {}
            if (!restored || typeof restored !== "object" || Array.isArray(restored)) restored = {};
            hasSavedState = Boolean(saved && Object.keys(restored).length);
            delete restored.authToken;
            delete restored.participant;
            Object.assign(state, learningDefaults(), restored, { authToken, participant });
            normalizeLearningStateCompatibility(state);
            clearPreviewKnowledgeSceneSelections();
            currentChapterId = state.currentChapterId || chapters[0]?.id || "V14-C1";
            currentUnitId = state.currentUnitId || "";
            currentView = validViews.has(state.currentView) ? state.currentView : "home";
          } else state.participant = participant;
          localStorage.setItem(LAST_PARTICIPANT_KEY, participant.participantId);
          await hydrateLearningState({ replace: changedParticipant && !hasSavedState });
        }
      } catch (error) {
        if (!restoreIsCurrent()) {
          // A later logout or login owns the current state.
        } else if (error.status === 401) {
          state.authToken = "";
          state.participant = null;
          learningSnapshotReady = false;
          sessionStorage.removeItem(AUTH_TOKEN_KEY);
          localStorage.removeItem(AUTH_TOKEN_KEY);
          renderAuth();
          window.dispatchEvent(new CustomEvent("cq:participant-change", {
            detail: { participantId: "" }
          }));
          showLogin("登录状态已过期，请重新登录后继续学习。");
        } else {
          state.participant = null;
          renderAuth();
          showLogin(error.status === 409 && error.code === 'study_runtime_mismatch'
            ? error.message : "暂时无法核验登录，请检查网络后刷新；无需重新注册。");
          console.warn("Learning snapshot restore failed:", error.message);
        }
      }
    }

    await loadCourseIndex();
    buildCurriculum();
    if (window.StudyEntry && !window.LOCAL_REVIEW && learningSnapshotReady) {
      await window.LearnerSetup?.refreshPreparation().catch(() => {});
    }
    if (reloadPosition) await restoreLearningPosition(reloadPosition);
    // Restore the saved lesson before the teacher can choose a new destination.
    window.Rehearsal?.install();
    renderAll();
    if (typeof setupLearningCanvasLayoutSync === "function") {
      setupLearningCanvasLayoutSync();
    }
    setupChapterRailToggle();
    setupLessonRailToggle();
    clearTimeout(safetyTimer);
    document.getElementById("app-loader")?.classList.add("hidden");

    await ensureChapterLoaded(currentChapterId);
    if (!currentUnitId) currentUnitId = getChapter().units[0]?.id || "";
    if (typeof ensureAgenticPath === "function") {
      ensureAgenticPath();
      if (typeof agenticGuardNavigation === "function" && currentUnitId && !agenticGuardNavigation(currentUnitId, { allowPrevious: true, silent: true })) {
        currentChapterId = chapters[0]?.id || "";
        const fallback = window.StudyEntry && window.StudyStages
          ? ['V14-C1-post', ...window.StudyStages.order.slice().reverse().flatMap(id => [id + '-formative', id]), 'V14-C1-pre']
            .find(id => agenticGuardNavigation(id, { allowPrevious: true, silent: true }))
          : '';
        currentUnitId = fallback || getChapter(currentChapterId)?.units?.[0]?.id || "";
      }
      if (typeof agenticRecoverInterruptedGrading === "function") {
        await agenticRecoverInterruptedGrading();
      }
    }

    setupInteractionTracking();
    if (isSignedIn()) analyticsEnterUnit(getUnit(currentUnitId), "initial_load");
    preloadChapterResources(currentChapterId);
    renderAll();
    scheduleChapterPrefetch();
  } catch (error) {
    clearTimeout(safetyTimer);
    document.getElementById("app-loader")?.classList.add("hidden");
    els.lessonPlayer.innerHTML = `
      <div class="empty-state course-load-error" role="alert">
        <h2>暂未加载课程资源</h2>
        <p>${escapeHtml(error.message || '请检查网络连接后重试。')} 已保存的进度不会丢失。</p>
        <button type="button" class="button primary" data-retry-course-load>重新加载</button>
      </div>
    `;
    els.lessonPlayer.querySelector('[data-retry-course-load]')?.addEventListener('click',()=>window.location.reload());
  }
}

init();
