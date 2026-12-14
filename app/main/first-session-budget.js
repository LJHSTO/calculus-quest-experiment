(function (global) {
  'use strict';
  let budget = null, runId = null, receivedAt = 0, notice = null;
  const warned = new Set();
  const elapsedNow = () => {
    if (!budget) return 0;
    const since=Math.max(0,(performance.now()-receivedAt)/1000);
    const elapsed = budget.elapsedSeconds + (budget.completed ? 0 : Math.floor(Math.max(0,since-(budget.pausedForConfiguration?budget.configurationPauseRemainingSeconds||0:0))));
    return budget.enforce ? Math.min(budget.maximumSeconds, elapsed) : elapsed;
  };
  const closed = () => Boolean(budget?.enforce && !budget.completed && elapsedNow() >= budget.maximumSeconds);
  function paint() {
    if (!closed() || warned.has(runId)) return;
    warned.add(runId);
    global.dispatchEvent(new CustomEvent('cq:first-session-closed', { detail: { runId } }));
    notice?.remove(); notice = document.createElement('dialog'); notice.className = 'first-session-budget-dialog';
    const title = document.createElement('h2'); title.textContent = '本次学习时间已到';
    const description = document.createElement('p');
    description.textContent = '今天的学习时间到了。你的作答和草稿都已保留。请在后续任务中查看随访的开放时间。';
    const close = document.createElement('button'); close.type = 'button'; close.textContent = '知道了，查看已保存内容'; close.onclick = () => notice.close();
    notice.append(title, description, close); document.body.append(notice); notice.showModal();
  }
  function update(run) {
    const inFollowup=run?.regulationActive||['retention','transfer','regulation','followup','answers'].includes(run?.rehearsalDestination);
    if (runId !== run?.id||inFollowup) { notice?.close(); notice?.remove(); notice = null; }
    runId = run?.id || null;
    budget = inFollowup?null:run?.firstSessionClock || null; receivedAt = performance.now(); paint();
  }
  global.FirstSessionBudget = Object.freeze({ update, get closed() { return closed(); } });
  global.addEventListener('cq:proactive-state', event => { if (!event.detail?.signedIn) update(null); else paint(); });
  global.addEventListener('cq:lesson-rendered',paint);
  setInterval(paint, 1000);
})(window);
