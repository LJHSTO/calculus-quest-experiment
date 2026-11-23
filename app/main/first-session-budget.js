(function (global) {
  'use strict';
  let budget = null, runId = null, receivedAt = 0, reminder = null, notice = null;
  const warned = new Set(), reminded = new Set();
  const elapsedNow = () => {
    if (!budget) return 0;
    const since=Math.max(0,(performance.now()-receivedAt)/1000);
    const elapsed = budget.elapsedSeconds + (budget.completed ? 0 : Math.floor(Math.max(0,since-(budget.pausedForConfiguration?budget.configurationPauseRemainingSeconds||0:0))));
    return budget.enforce ? Math.min(budget.maximumSeconds, elapsed) : elapsed;
  };
  const closed = () => Boolean(budget?.enforce && !budget.completed && elapsedNow() >= budget.maximumSeconds);
  function explain(expired = false) {
    notice?.remove(); notice = document.createElement('dialog'); notice.className = 'first-session-budget-dialog';
    const title = document.createElement('h2'); title.textContent = expired ? '本次学习时间已到' : '本次学习的时间安排';
    const description = document.createElement('p'); description.textContent = expired
      ? '90分钟已结束。已保存的作答和草稿会保留；未完成的环节会如实记录，不会记成已掌握。请按研究负责人的安排结束本次现场学习，延迟随访另计。'
      : '当天总预算90分钟，已包含签到、同意和配置。每个知识点完成一种核心互动和两题检测。请为独立后测、最终回顾和问卷保留约20分钟；需要更多时间时请联系主试。三天后约30分钟。';
    if(budget?.excludesConfiguration)description.textContent=expired?'共同学习活动的90分钟预算已结束，配置界面的可见用时另计。已保存的作答和草稿会保留；未完成部分如实记录。请按主试安排结束本次学习，三天后的随访另计。':'三组共同活动使用相同的90分钟预算；查看或选择配置时单独计时，不占用这部分预算。请为独立后测、回顾和问卷留出时间。总现场时长由主试安排，三天后的随访另计。';
    const close = document.createElement('button'); close.type = 'button'; close.textContent = expired ? '知道了，查看已保存内容' : '继续当前学习'; close.onclick = () => notice.close();
    notice.append(title, description, close); document.body.append(notice); notice.showModal();
  }
  function paint() {
    if (!budget) return;
    if (budget.completed || closed()) { reminder?.remove(); reminder = null; }
    if (closed() && !warned.has(runId)) { warned.add(runId); global.dispatchEvent(new CustomEvent('cq:first-session-closed', { detail: { runId } })); explain(true); }
    if (!budget.completed && !closed() && elapsedNow() >= budget.posttestReserveFromSeconds && !reminded.has(runId)) {
      reminded.add(runId);reminder = document.createElement('section');reminder.className = 'first-session-budget-reminder';
      const text = document.createElement('p');text.setAttribute('role','status');text.textContent = '请留出约20分钟完成独立后测、最终回顾与问卷。若当前任务尚未完成，请告知主试。';
      const dismiss = document.createElement('button');dismiss.type = 'button';dismiss.textContent = '知道了';dismiss.onclick = () => { reminder?.remove(); reminder = null; };
      reminder.append(text,dismiss);document.body.append(reminder);
    }
  }
  function update(run) {
    const inFollowup=run?.regulationActive||['retention','transfer','regulation','followup','answers'].includes(run?.rehearsalDestination);
    if (runId !== run?.id||inFollowup) { notice?.close(); notice?.remove(); notice = null; reminder?.remove(); reminder = null; }
    runId = run?.id || null; budget = inFollowup?null:run?.firstSessionClock || null; receivedAt = performance.now(); paint();
  }
  global.FirstSessionBudget = Object.freeze({ update, get closed() { return closed(); } });
  global.addEventListener('cq:proactive-state', event => { if (!event.detail?.signedIn) update(null); });
  setInterval(paint, 1000);
})(window);
