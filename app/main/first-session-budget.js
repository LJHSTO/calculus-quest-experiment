(function (global) {
  'use strict';
  let budget = null, runId = null, formal = false, receivedAt = 0, reminder = null, notice = null;
  const warned = new Set(), reminded = new Set();
  const elapsedNow = () => {
    if (!budget) return 0;
    const since=Math.max(0,(performance.now()-receivedAt)/1000);
    const elapsed = budget.elapsedSeconds + (budget.completed ? 0 : Math.floor(Math.max(0,since-(budget.pausedForConfiguration?budget.configurationPauseRemainingSeconds||0:0))));
    return budget.enforce ? Math.min(budget.maximumSeconds, elapsed) : elapsed;
  };
  const closed = () => Boolean(budget?.enforce && !budget.completed && elapsedNow() >= budget.maximumSeconds);
  const reminderKey = () => `cq:first-session-reserve:${runId}`;
  function dismissed() {
    try { return reminded.has(runId) || localStorage.getItem(reminderKey()) === 'dismissed'; }
    catch { return reminded.has(runId); }
  }
  function quietLearningView() {
    if (document.hidden || document.querySelector('dialog[open], [data-independent-check=true]')) return false;
    if (global.KnowledgeAssistant?.pendingIndependentCheck?.() || global.OperationGuide?.active) return false;
    const unit = typeof getUnit === 'function' ? getUnit() : null;
    return typeof currentView !== 'undefined' && currentView === 'learn' && unit?.type === 'knowledge';
  }
  function explain(expired = false) {
    notice?.remove(); notice = document.createElement('dialog'); notice.className = 'first-session-budget-dialog';
    const title = document.createElement('h2'); title.textContent = expired ? '本次学习时间已到' : '本次学习的时间安排';
    const description = document.createElement('p');
    const timing=budget?.excludesConfiguration?'查看和选择设置会单独计时。':'这段时间包括签到和设置。';
    description.textContent = expired
      ? '今天的学习时间到了。你的作答和草稿都已保留。请在后续任务中查看随访的开放时间。'
      : `今天的学习约 90 分钟。${timing}请为最后的小测、回顾和问卷留出约 20 分钟。需要帮助可以找现场研究人员。随访约 30 分钟。`;
    const close = document.createElement('button'); close.type = 'button'; close.textContent = expired ? '知道了，查看已保存内容' : '继续当前学习'; close.onclick = () => notice.close();
    notice.append(title, description, close); document.body.append(notice); notice.showModal();
  }
  function paint() {
    if (!budget) return;
    if (closed() && !warned.has(runId)) { warned.add(runId); global.dispatchEvent(new CustomEvent('cq:first-session-closed', { detail: { runId } })); explain(true); }
    const shouldRemind=formal&&!budget.completed&&!closed()&&elapsedNow()>=budget.posttestReserveFromSeconds&&!dismissed()
      && !(typeof state!=='undefined'&&state.submittedQuizzes?.includes('V14-C1-post'));
    if (!shouldRemind || !quietLearningView()) { reminder?.remove(); reminder = null; return; }
    if (reminder) return;
    reminder = document.createElement('section');reminder.className = 'first-session-budget-reminder';
    const text = document.createElement('p');text.setAttribute('role','status');text.textContent = '请为后测、回顾和问卷预留约 20 分钟。需要协助时，请联系现场工作人员。';
    const dismiss = document.createElement('button');dismiss.type = 'button';dismiss.textContent = '知道了';dismiss.onclick = () => {
      reminded.add(runId);
      try { localStorage.setItem(reminderKey(),'dismissed'); } catch {}
      reminder?.remove(); reminder = null;
    };
    reminder.append(text,dismiss);document.body.append(reminder);
  }
  function update(run) {
    const inFollowup=run?.regulationActive||['retention','transfer','regulation','followup','answers'].includes(run?.rehearsalDestination);
    if (runId !== run?.id||inFollowup) { notice?.close(); notice?.remove(); notice = null; reminder?.remove(); reminder = null; }
    runId = run?.id || null; formal = run?.mode === 'formal';
    budget = inFollowup?null:run?.firstSessionClock || null; receivedAt = performance.now(); paint();
  }
  global.FirstSessionBudget = Object.freeze({ update, get closed() { return closed(); } });
  global.addEventListener('cq:proactive-state', event => { if (!event.detail?.signedIn) update(null); else paint(); });
  global.addEventListener('cq:lesson-rendered',paint);
  setInterval(paint, 1000);
})(window);
