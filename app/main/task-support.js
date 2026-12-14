(function (global) {
  "use strict";
  let snapshot, boundSnapshot=null, owner = "", frame = null, channel = "", source = null, key = "", panel = null;
  let controls = new Map(), visibility = null, exposureTimer = null, exposed = new Set(), unavailable = false, revision = 0, serializedKey = "", replyContext = "";
  const drafts = new Map(), settledQuestions = new Map();
  const draftStorageKey=()=>`calculus-task-drafts-r12:${encodeURIComponent(owner)}`;
  function persistDrafts(){try{if(owner)localStorage.setItem(draftStorageKey(),JSON.stringify({drafts:[...drafts].slice(-60),replyContext,selectedQuestion,settledQuestions:[...settledQuestions]}));}catch{}}
  let selectedQuestion = "";
  let explicitLeaveTarget = "";
  const disclosureState=new Map();
  const activeViewPrefix = 'ActiveSupportViewSnapshot:';
  let restoreView = null;
  function viewStorageKey(next) {
    if (!next?.ownerKey || !next.scopeKey) return '';
    const run = next.runId || `${next.ownerKey}:${next.learningGeneration ?? next.generation}`;
    const scope = next.unitType === 'quiz' ? next.unitId : next.scopeKey;
    return activeViewPrefix + encodeURIComponent(JSON.stringify([run, scope]));
  }
  function readSupportView(next) {
    const storageKey = viewStorageKey(next);
    try { return storageKey ? JSON.parse(sessionStorage.getItem(storageKey)) : null; }
    catch { return null; }
  }
  const activeViewId = next => (global.SupportCycleUI?.active(next?.supportCycle) ? next.supportCycle.id : '') || next?.offer?.id || next?.prompt?.interventionId || '';
  function folded(next) {
    if (!next?.active || next.locked || next.check) return false;
    const saved = readSupportView(next);
    if(saved?.stageId&&saved.stageId!==next.stageId)return false;
    const id = activeViewId(next);
    return Boolean(saved?.foldedToCapsule && (id && saved.activeCycleId === id || !id && (hasConversation(next) || global.SupportCycleUI?.manualOpen(next))));
  }
  function scrollBody() {
    return [...document.querySelectorAll('.zhidi-panel-body')].find(node => node.getClientRects().length);
  }
  function saveSupportView(next = snapshot, changes = {}) {
    const storageKey = viewStorageKey(next);
    if (!storageKey || !next.active || next.locked) return null;
    const id = activeViewId(next), previous = readSupportView(next), body = scrollBody();
    const sameView = previous?.activeCycleId === id;
    const saved = {
      panelOpen: Boolean(body), foldedToCapsule: folded(next), activeCycleId: id,stageId:next.stageId||'',
      selectedQuestionId: next.unitType === 'quiz' ? selectedQuestion || next.offer?.questionId || next.prompt?.questionId || next.replyQuestionId || '' : '',
      scrollTop: body?.scrollTop ?? (sameView ? previous.scrollTop : 0),
      originSceneType: next.supportCycle?.sceneType || next.offer?.sceneType || (sameView ? previous.originSceneType : '') || next.sceneType,
      conversationId: next.conversationId || (sameView ? previous.conversationId : '') || '',
      ...changes
    };
    // Remember scroll intent while the history request and the first panel render settle.
    if (restoreView?.key === storageKey && !changes.foldedToCapsule && changes.scrollTop === undefined) saved.scrollTop = restoreView.view.scrollTop;
    try { sessionStorage.setItem(storageKey, JSON.stringify(saved)); } catch {}
    return saved;
  }
  function clearSupportView(next = snapshot) {
    const storageKey = viewStorageKey(next);
    if (restoreView?.key === storageKey) restoreView = null;
    try { if (storageKey) sessionStorage.removeItem(storageKey); } catch {}
  }
  function foldPanel(next = snapshot) {
    if (!next?.active || next.check) return false;
    saveSupportView(next, { panelOpen: false, foldedToCapsule: true });
    global.LearningWorkspace?.showTask?.({ hideAssistant: true });
    global.KnowledgeAssistant.refreshSupportSurface();
    return true;
  }
  function reopen(next = snapshot) {
    if (!folded(next)) return false;
    const view = readSupportView(next);
    restoreView = { key: viewStorageKey(next), view };
    saveSupportView(next, { panelOpen: true, foldedToCapsule: false, scrollTop: view.scrollTop });
    if (next.view.placement === 'sidebar') global.LearningWorkspace?.showHelp?.();
    else global.LearningWorkspace?.showTask?.();
    global.KnowledgeAssistant.refreshSupportSurface();
    requestAnimationFrame(locate);
    return true;
  }
  function captureQuizReturn(questionId = '',explicit=false) {
    if (snapshot?.unitType !== 'quiz' || !snapshot.quizSubmitted || snapshot.check) return questionId;
    const body = scrollBody();
    const activeQuestion = selectedQuestion || snapshot.offer?.questionId || snapshot.prompt?.questionId || snapshot.replyQuestionId;
    const targetQuestion = !explicit&&activeQuestion && (body || folded(snapshot)) ? activeQuestion : questionId;
    saveSupportView(snapshot, { selectedQuestionId: targetQuestion || '', panelOpen: Boolean(body) });
    return targetQuestion || '';
  }
  function restoreQuizReturn(unitId, questionId) {
    const current = global.KnowledgeAssistant.designSpaceSnapshot();
    if (current.unitId !== unitId || !current.signedIn || current.locked || !current.quizSubmitted) return false;
    const view = readSupportView(current);
    if (!view?.panelOpen && !view?.foldedToCapsule) return false;
    restoreView = { key: viewStorageKey(current), view: { ...view, selectedQuestionId: view.selectedQuestionId || questionId }, quizReturn: true };
    global.KnowledgeAssistant.refreshSupportSurface();
    return Boolean(view.panelOpen);
  }
  function restorePanelScroll(body, next) {
    if (!body || restoreView?.key !== viewStorageKey(next)) return false;
    const pending = restoreView;
    requestAnimationFrame(() => {
      if (!body.isConnected || !body.getClientRects().length || restoreView !== pending) return;
      body.scrollTop = pending.view.scrollTop;
      if (pending.quizReturn && next.loadingTaskHistory) return;
      restoreView = null;
    });
    return true;
  }
  document.addEventListener('scroll', event => {
    if (event.target?.matches?.('.zhidi-panel-body') && !restoreView && snapshot?.active && !folded(snapshot)) saveSupportView();
  }, { capture: true, passive: true });
  function disclosure(id, label, className, initiallyOpen=false){
    const details=el('details',null,className);
    details.open=initiallyOpen||disclosureState.get(id)===true;
    details.append(el('summary',label));
    details.addEventListener('toggle',()=>{if(details.isConnected)disclosureState.set(id,details.open);});
    return details;
  }
  const contextKey=next=>`${next.unitId}:${next.unitType==='knowledge'&&global.SupportCycleUI?.active(next.supportCycle)?'cycle:'+next.supportCycle.id:(next.sceneType||'slide')}${next.stageId?'@'+next.stageId:''}`;
  const conversationDraftKey=(next,questionId='')=>`${contextKey(next)}:conversation:${questionId}`;
  const hasConversation=next=>replyContext===contextKey(next);
  const directCue=next=>next.offer?.authority?.level==='A2'&&!next.offer.followupConfirmationRequired&&next.offer.action!=='switch_representation';
  const hasUnfinishedDiscussion=next=>replyContext!==`closed:${contextKey(next)}`&&(hasConversation(next)||Boolean(next.prompt)||Boolean(next.check));
  const controlIds = new WeakMap();let nextControlId=0;
  let lastQuizSupport="";
  let workspaceHost=null;
  let quizSizeFrame=0;
  function fitQuizPanel(){
    quizSizeFrame=0;
    if(!panel?.isConnected||snapshot?.unitType!=='quiz'||innerWidth<=1180)return;
    const reader=panel.closest('#lesson-player'),bounds=reader?.getBoundingClientRect(),top=panel.getBoundingClientRect().top;
    if(!bounds||top<0||top>=bounds.bottom)return;
    const height=Math.max(160,Math.floor(Math.min(innerHeight,bounds.bottom)-Math.max(top,bounds.top)-8));
    panel.style.setProperty('--quiz-help-height',height+'px');
  }
  function scheduleQuizSize(){
    if(!quizSizeFrame&&panel&&snapshot?.unitType==='quiz')quizSizeFrame=requestAnimationFrame(fitQuizPanel);
  }
  global.addEventListener('scroll',scheduleQuizSize,{passive:true,capture:true});
  global.addEventListener('resize',scheduleQuizSize);
  const el = (tag, text, cls) => {const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
  const replyBody=text=>{const n=el('div',null,'assistant-content');if(global.AssistantContent)global.AssistantContent.renderInto(n,text);else n.textContent=text;return n;};
  function message(type, extra={}){frame?.contentWindow?.postMessage({type,channel,...extra},"*");}
  let frameBusy=false,locateRequested=false,frameMounted=false;
  const layoutPointers=new Set(),layoutFrames=new Set();
  let panelClickGraceUntil=0,panelDeferredSync=null,panelReleaseTimer=0,scrollIntent=0;
  function frameGestureHeld(){for(const candidate of layoutFrames)if(!candidate.isConnected||!candidate.getClientRects().length)layoutFrames.delete(candidate);return layoutFrames.size>0;}
  const deferringPanelRender=()=>layoutPointers.size>0||frameGestureHeld()||performance.now()<panelClickGraceUntil;
  function flushPanelSync(){if(deferringPanelRender()||!panelDeferredSync)return;const queued=panelDeferredSync;panelDeferredSync=null;sync(queued);}
  function settleLayoutGesture(delay=120){
    if(layoutPointers.size||frameGestureHeld())return;
    panelClickGraceUntil=performance.now()+delay;clearTimeout(panelReleaseTimer);
    panelReleaseTimer=setTimeout(()=>{
      panelClickGraceUntil=0;flushPanelSync();global.dispatchEvent(new CustomEvent('cq:support-layout-settled'));
    },delay);
  }
  // A first help insertion (not only re-rendering an existing panel) can move
  // the course controls under a student's finger. Hold layout for the current
  // actual gesture anywhere in the learner workspace, including native frames.
  global.addEventListener('pointerdown',e=>{layoutPointers.add(e.pointerId);scrollIntent++;clearTimeout(panelReleaseTimer);},true);
  for(const ev of ['pointerup','pointercancel'])global.addEventListener(ev,e=>{if(layoutPointers.delete(e.pointerId))settleLayoutGesture();},true);
  document.addEventListener('click',event=>{
    if(layoutPointers.size||frameGestureHeld()||panelClickGraceUntil<=performance.now())return;
    // The click has reached its intended help control. Its handler can now
    // show the result or switch question without waiting behind a layout timer.
    const helpAction=event.target.closest?.('.task-support-panel button,.learning-support-surface button,.question-task-review button');
    settleLayoutGesture(helpAction?0:20);
  },true);
  global.addEventListener('message',e=>{
    if(e.data?.type!=='cq:interaction-busy')return;
    const candidate=[...document.querySelectorAll('iframe[data-courseware-frame]')].find(n=>n.contentWindow===e.source&&n.isConnected&&n.getClientRects().length);
    if(!candidate)return;
    if(e.data.busy===true){layoutFrames.add(candidate);scrollIntent++;clearTimeout(panelReleaseTimer);}
    else if(layoutFrames.delete(candidate))settleLayoutGesture();
  });
  global.addEventListener('blur',()=>{if(layoutPointers.size){layoutPointers.clear();settleLayoutGesture();}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){layoutPointers.clear();layoutFrames.clear();settleLayoutGesture();}});
  for(const event of ['cq:lesson-rendered','cq:classroom-surface-change'])global.addEventListener(event,()=>{
    const hadFrame=layoutFrames.size>0;
    if(hadFrame&&!frameGestureHeld())settleLayoutGesture();
  });
  document.addEventListener('wheel',()=>scrollIntent++,{capture:true,passive:true});
  document.addEventListener('touchmove',()=>scrollIntent++,{capture:true,passive:true});
  document.addEventListener('keydown',e=>{if(['PageDown','PageUp','Home','End','ArrowUp','ArrowDown',' '].includes(e.key))scrollIntent++;},true);
  function clear(){panelDeferredSync=null;explicitLeaveTarget='';message("cq:task-clear");frameBusy=false;locateRequested=false;frameMounted=false;frame=null;channel="";source=null;key="";visibility=null;controls.clear();clearTimeout(exposureTimer);exposureTimer=null;panel?.remove();panel=null;unavailable=false;workspaceHost?.classList.remove('has-inline-help');workspaceHost=null;}
  function serialize(root){
    controls=new Map();
    function tree(n){
      if(n.nodeType===3)return{text:n.textContent};
      if(n.nodeType!==1)return{text:""};
      if(n.classList.contains("katex")){const math=n.querySelector('math');return math?tree(math):{text:n.querySelector(".katex-html")?.textContent||n.textContent};}
      if(n.tagName.toLowerCase()==='annotation')return{text:''};
      const tag=n.tagName.toLowerCase(), item={tag,supportBody:n.dataset.supportBody||null,pilotProbe:n.dataset.pilotProbe||null,hidden:n.hidden,open:n.open===true,disabled:n.disabled===true,attrs:{},children:[]};
      if(["button","input","textarea","select","form","details"].includes(tag)){if(!controlIds.has(n))controlIds.set(n,`c${++nextControlId}`);item.id=controlIds.get(n);controls.set(item.id,n);}
      for(const a of ["type","placeholder","aria-label","aria-pressed","role","aria-checked","min","max","step","rows","maxLength","display","mathvariant","stretchy","fence","separator","scriptlevel","columnalign"])if(n.hasAttribute(a))item.attrs[a]=n.getAttribute(a);
      if(["textarea","input","select","option"].includes(tag))item.value=n.value;
      item.children=[...n.childNodes].map(tree);return item;
    }
    return tree(root);
  }
  function deliver(){if(!frame?.isConnected||!source||snapshot?.locked||snapshot?.check)return;const tree=serialize(source),signature=JSON.stringify(tree);if(signature!==serializedKey){serializedKey=signature;revision++;}message("cq:task-show",{scope:snapshot.scopeKey,sceneType:snapshot.sceneType,revision,tree});}
  function draftForm(parent, draftKey, questionId, responding){
    const prompt=responding?'回复知点':'向知点提问';
    const form=el('form',null,'task-response-form'), composer=el('div',null,'zhidi-task-composer'), input=el('textarea');
    input.rows=1;input.maxLength=2000;input.placeholder=responding?'写下想法或疑问':'想问知点什么？';input.value=drafts.get(draftKey)||"";input.setAttribute("aria-label",prompt);
    input.dataset.taskDraftKey=draftKey;
    function resizeInput(){input.style.height='auto';input.style.height=Math.min(92,input.scrollHeight)+'px';}
    input.addEventListener('input',()=>{drafts.set(draftKey,input.value);persistDrafts();resizeInput();});
    if(input.value)requestAnimationFrame(resizeInput);
    const submit=el('button','发送'), status=el("p",null,"task-response-status");submit.type="submit";submit.disabled=snapshot.busy||Boolean(global.SupportCycleUI?.busy);
    status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    if(snapshot.busy)status.textContent=snapshot.responseStatus||'知点正在回应…';
    else if(snapshot.taskError)status.textContent=/network|failed to fetch|load failed|网络/i.test(snapshot.taskError)?'消息还没发出去。重新连接后，可以发送刚才写的内容。':snapshot.taskError+' 草稿已保留。';
    composer.append(input,submit);form.prepend(composer);
    const checkQuestionId=snapshot.policyState?.checkContext?.questionId||snapshot.prompt?.questionId||snapshot.offer?.questionId||'';
    // The latest reply already offers the same independent check; one entry is enough.
    const checkOffered=Boolean(parent.querySelector('[data-task-check-action]'));
    if(!checkOffered&&snapshot.policyState?.lifecycle?.phase==='accepted_pending_response'&&!global.SupportCycleUI?.active(snapshot.supportCycle)&&(snapshot.unitType!=='quiz'||checkQuestionId===(questionId||selectedQuestion||snapshot.replyQuestionId||snapshot.prompt?.questionId||snapshot.offer?.questionId))){
      const check=el('button','用一题检查');check.type='button';check.className='task-check-action';check.disabled=snapshot.busy;
      check.onclick=async()=>{check.disabled=true;try{await global.KnowledgeAssistant.startTaskCheck();}catch(error){status.textContent=error.message;check.disabled=false;}};form.append(check);
    }
    form.append(status);form.addEventListener("submit",async event=>{
      event.preventDefault();if(snapshot.busy||global.SupportCycleUI?.busy||submit.disabled)return;if(!input.value.trim()){status.textContent='请先写下你的想法。';input.focus();return;}const submittedText=input.value;drafts.set(draftKey,submittedText);submit.disabled=true;status.textContent='知点正在回应…';
      const submittedContext=contextKey(snapshot);
      replyContext=submittedContext;persistDrafts();
      const ok=await global.KnowledgeAssistant.askInTask(input.value,questionId||selectedQuestion||(snapshot.unitType==='quiz'?snapshot.replyQuestionId:''),{inputOrigin:'manual_submit'});
      submit.disabled=false;
      if(ok){
        if(contextKey(snapshot)===submittedContext)selectedQuestion=global.KnowledgeAssistant.designSpaceSnapshot().replyQuestionId||selectedQuestion;
        if(drafts.get(draftKey)===submittedText){drafts.delete(draftKey);persistDrafts();if(input.value===submittedText){input.value="";resizeInput();}
          for(const field of document.querySelectorAll('textarea[data-task-draft-key]'))if(field.dataset.taskDraftKey===draftKey && field.value===submittedText)field.value="";
        }status.textContent="";
      }else{status.textContent="暂未发送成功，你的草稿仍保留。";}deliver();global.KnowledgeAssistant.refreshSupportSurface();
    });
    if(snapshot.responsePending){const cancel=el('button','停止等待，继续学习');cancel.type='button';cancel.onclick=()=>global.KnowledgeAssistant.cancelResponse();form.append(cancel);}
    return form;
  }
  function appendConversation(parent,next,footer){
    if(next.offer?.kind==='mastery_enrichment'||next.supportCycle?.inquiry?.purpose==='enrichment_opportunity')return;
    if(next.locked||next.check||next.preparingQuestion||parent.querySelector('.support-turn-pending')||['awaiting_confirmation','queued','postponed','awaiting_check'].includes(next.supportCycle?.status))return;
    const context=contextKey(next);
    if(replyContext===`closed:${context}`&&!next.prompt&&!directCue(next)&&!['offered','engaged'].includes(next.supportCycle?.status))return;
    if(next.offer&&!directCue(next))return;
    if(!next.prompt&&!directCue(next)&&replyContext!==context&&!['offered','engaged'].includes(next.supportCycle?.status)&&!global.SupportCycleUI?.manualOpen(next))return;
    // The existing server-backed conversation is shared by both teacher surfaces and survives refresh.
    const turns=[];
    const cycleId=next.unitType==='knowledge'&&global.SupportCycleUI?.active(next.supportCycle)?next.supportCycle.id:'';
    const taskMessages=(next.taskMessages||[]).filter(item=>!cycleId||item.contextRef?.supportCycleId===cycleId);
    for(const item of taskMessages){
      if(item.role==='user')turns.push({question:item.content,questionId:item.contextRef?.questionId,pending:next.busy});
      else if(item.role==='assistant'&&turns.length){const turn=turns.at(-1);turn.message=item;turn.reply=item.error?'暂未发送成功，请重试。':item.content;turn.pending=item.streaming;}
    }
    const questionId=next.unitType==='quiz'?(next.offer?.questionId||next.prompt?.questionId||selectedQuestion||next.replyQuestionId||''):'';
    const currentTurns=questionId?turns.filter(t=>(t.message?.contextRef?.questionId||t.message?.guidance?.focusQuestionId||t.questionId)===questionId):turns;
    if(questionId&&!parent.querySelector('.support-question-context')){const context=global.KnowledgeAssistant.createQuestionContext(questionId);if(context)parent.prepend(context);}
    const history=el('div',null,'task-conversation-scroll');
    const last=currentTurns.at(-1);
    const otherStage=next.stageId&&last?.message?.contextRef?.stageId!==next.stageId;
    const latest=otherStage||cycleId&&last?.message?.contextRef?.supportRound<next.supportCycle.rounds?null:last;
    const older=latest?currentTurns.slice(0,-1):currentTurns;
    function renderTurn(turn,isLatest){
      const response=el('div',null,'task-conversation-reply');
      const student=el('p',turn.question,'task-student-message');
      response.append(student);
      if(isLatest){
        response.dataset.latestReply='';
      }
      if(turn.reply){
        const answer=global.KnowledgeAssistant.createTaskMessage?.(turn.message,{latestReply:isLatest})||replyBody(turn.reply);
        answer.setAttribute('role','note');response.append(answer);
      }else if(turn.pending){const progress=el('p',turn.message?.streamingStatus||'知点正在回应…','task-response-status');progress.setAttribute('role','status');response.append(progress);}
      return response;
    }
    if(latest)history.append(renderTurn(latest,true));
    parent.classList.add('has-task-conversation');
    const activeCycle=['offered','engaged'].includes(next.supportCycle?.status);
    const cycleMessage=parent.querySelector('.support-goal-message:not(.support-inquiry)');
    const earlierCycles=cycleMessage?.querySelector('.support-earlier-rounds');
    const extras=cycleMessage?[...cycleMessage.querySelectorAll(':scope > .support-optional-tools,:scope > .support-reasoning')]:[];
    const turnCount=older.length+(latest&&cycleMessage ? 1+(next.supportCycle.earlierTurns?.length||0) : 0);
    const previous=turnCount?(!latest&&earlierCycles||disclosure(context+':'+questionId+':history',`查看前 ${turnCount} 轮对话`,'task-earlier-turns')):null;
    if(latest && cycleMessage){
      const check=cycleMessage.querySelector('[data-task-check-action]');
      cycleMessage.before(history);
      if(earlierCycles){previous.append(...[...earlierCycles.children].slice(1));earlierCycles.remove();}
      previous.append(cycleMessage);
      if(check)history.after(check);
    }else if(currentTurns.length)parent.append(history);
    if(previous){
      if(previous===earlierCycles)previous.querySelector('summary').textContent=`查看前 ${turnCount+(next.supportCycle.earlierTurns?.length||0)} 轮对话`;
      for(const turn of older)previous.append(renderTurn(turn,false));
      if(previous!==earlierCycles)history.prepend(previous);
    }
    const actions=!activeCycle&&global.KnowledgeAssistant.createTaskActions?.(latest?.message||{contextRef:{questionId}},{sticky:Boolean(footer)});
    const followups=actions?[...actions.querySelectorAll('[data-zhidi-followup]')]:[];
    if(actions)parent.append(actions);
    const prompt=next.prompt?.visible!==false&&parent.querySelector('.knowledge-proactive-question');
    const formKey=conversationDraftKey(next,questionId),form=draftForm(parent,formKey,questionId,Boolean(prompt||latest||activeCycle||directCue(next)));
    (footer||parent).append(form);
    if(activeCycle&&footer)global.SupportCycleUI.cycleFooter(next,next.supportCycle,latest?.message,parent,footer);
    else if(footer){
      if(followups.length){const chips=el('div',null,'zhidi-footer-chips');chips.append(...followups);footer.prepend(chips);}
      const cueActions=parent.querySelector('[data-zhidi-cue-actions]');
      if(cueActions)footer.append(cueActions);
      else if(!next.offer){
        const row=el('div',null,'zhidi-footer-actions');
        const back=el('button',next.unitType==='quiz'?'回课件练习':'← 回到题目自己试'),close=el('button','结束本轮帮助','support-quiet-action');
        back.type=close.type='button';back.disabled=next.busy;
        back.onclick=()=>returnToTask({questionId});close.onclick=()=>global.KnowledgeAssistant.finishTaskDiscussion();
        row.append(back,close);footer.append(row);
      }
    }
    if(latest&&activeCycle)parent.append(...extras);
    if(!latest&&!activeCycle&&!next.prompt?.replyOptions?.length&&!next.offer?.replyOptions?.length&&(next.offer?.supportFollowups??next.prompt?.supportFollowups??next.supportCycle?.profile?.supportFollowups??next.researchControls?.profile?.supportFollowups??1)>0){
      const starters=global.KnowledgeAssistant.createOpeningQuestions?.();if(starters)parent.append(starters);
    }
    const reviewActions=next.unitType==='quiz'&&next.quizSubmitted?appendReviewNavigation(parent,next):null;
    if(next.unitType==='quiz'&&next.quizResourceUnitId&&!parent.querySelector('[data-quiz-resource-link]')){
      const back=el('button','回到本知识点课件','task-course-return');back.type='button';back.dataset.quizResourceLink=next.quizResourceUnitId;back.dataset.quizResourceScene='simulation';(reviewActions||parent).append(back);
    }
  }
  function lastQuestionMessage(next,questionId){return (next.taskMessages||[]).filter(m=>m.role==='assistant'&&!m.error&&!m.streaming&&(m.contextRef?.questionId||m.guidance?.focusQuestionId)===questionId).at(-1);}
  function lastQuestionReply(next,questionId){return lastQuestionMessage(next,questionId)?.id||'';}
  function currentQuestionCheck(next,questionId){
    const reply=lastQuestionMessage(next,questionId),replyAt=Date.parse(reply?.createdAt||'');
    // An old check cannot close a later follow-up. Missing legacy timestamps
    // require an explicit close rather than silently treating it as completed.
    return (next.checkHistory||[]).filter(r=>r.questionId===questionId&&['correct','incorrect'].includes(r.status)
      && (!reply||(Number.isFinite(replyAt)&&Date.parse(r.at||'')>=replyAt)))
      .sort((a,b)=>String(b.at||'').localeCompare(String(a.at||'')))[0];
  }
  function currentDraft(next,questionId){
    const draftKey=conversationDraftKey(next,questionId||'');
    const selector=`textarea[data-task-draft-key="${CSS.escape(draftKey)}"]`;
    const field=source?.querySelector(selector)||document.querySelector(selector);
    return {field,text:field?.value??drafts.get(draftKey)??''};
  }
  function explainUnsentDraft(draft){
    if(!draft.text.trim())return false;
    const status=draft.field?.closest('form')?.querySelector('.task-response-status');
    if(status)status.textContent='这里还有未发送的内容。可以先发送或清空；选择“结束本轮帮助”也会保留草稿。';
    draft.field?.focus({preventScroll:true});return true;
  }
  function questionSettled(next,questionId){
    if(!questionId)return true;
    if(currentQuestionCheck(next,questionId))return true;
    const marker=settledQuestions.get(`${next.unitId}:${questionId}`);
    return Boolean(marker&&marker===(lastQuestionReply(next,questionId)||'explicit_close'));
  }
  function canSwitchQuestion(questionId){
    if(!snapshot||snapshot.unitType!=='quiz'||!hasUnfinishedDiscussion(snapshot))return true;
    const current=selectedQuestion||snapshot.replyQuestionId||snapshot.prompt?.questionId||snapshot.offer?.questionId;
    if(!current||current===questionId)return true;
    return !snapshot.busy&&!snapshot.check&&!currentDraft(snapshot,current).text.trim()&&questionSettled(snapshot,current);
  }
  function settleQuestion(next,questionId){
    settledQuestions.set(`${next.unitId}:${questionId}`,lastQuestionReply(next,questionId)||'explicit_close');
    global.KnowledgeAssistant.trackStudentAction?.('knowledge_question_discussion_settled',{questionId,reason:'learner_closed_current_question',masteryClaim:false});
    persistDrafts();key='';revision++;global.KnowledgeAssistant.refreshSupportSurface();
  }
  function reviewState(next,questionId){
    const check=currentQuestionCheck(next,questionId);
    if(check)return check.status==='correct'?'检查题已答对':'检查题还没答对';
    if(questionSettled(next,questionId))return '本题讨论已收尾';
    if((next.taskMessages||[]).some(m=>m.role==='assistant'&&!m.error&&(m.contextRef?.questionId||m.guidance?.focusQuestionId)===questionId))return '已有讲解';
    return '待回看';
  }
  function appendReviewNavigation(parent,next){
    const records=typeof quizRecordsForUnit==='function'?quizRecordsForUnit(next.unitId):[];
    const wrong=[...document.querySelectorAll('.question-card[data-question]')].filter(card=>records.filter(r=>r.questionId===card.dataset.question).at(-1)?.isCorrect===false);
    const currentId=selectedQuestion||next.replyQuestionId||next.prompt?.questionId||next.offer?.questionId;
    const current=wrong.findIndex(card=>card.dataset.question===currentId),all=[...document.querySelectorAll('.question-card[data-question]')];
    const questionNumber=all.findIndex(card=>card.dataset.question===currentId)+1;
    const labelText=current>=0?`正在讨论第 ${questionNumber} 题 · ${current+1}/${wrong.length} 道错题`:questionNumber?`正在讨论第 ${questionNumber} 题`:'本次检测的讨论';
    const box=el('section',null,'task-review-navigation'),label=el('strong',labelText);
    box.append(label);
    if(wrong.length>1){
      const progress=disclosure(contextKey(next)+':progress','查看各题讨论进度','task-review-progress');
      for(const card of wrong)progress.append(el('p',`第 ${all.indexOf(card)+1} 题 · ${reviewState(next,card.dataset.question)}`));
      box.append(progress);
    }
    const actions=el('div',null,'task-review-actions');
    const settled=questionSettled(next,currentId);
    if(currentId&&!settled){
      const finish=el('button','这题先告一段落');finish.type='button';finish.disabled=next.busy||Boolean(next.check);
      finish.onclick=()=>{if(explainUnsentDraft(currentDraft(next,currentId)))return;settleQuestion(next,currentId);};actions.append(finish);
    }
    const nextCard=wrong.slice(current+1).find(card=>reviewState(next,card.dataset.question)==='待回看')||wrong.find(card=>card.dataset.question!==currentId&&reviewState(next,card.dataset.question)==='待回看');
    if(nextCard){const position=[...document.querySelectorAll('.question-card[data-question]')].indexOf(nextCard)+1;const nextButton=el('button',`下一题：讲解第 ${position} 题`);nextButton.className='task-review-next';nextButton.type='button';nextButton.disabled=next.busy||!settled;nextButton.onclick=()=>{if(explainUnsentDraft(currentDraft(next,currentId)))return;global.KnowledgeAssistant.askInTask('请接着带我看这道题，复用我的原始作答，先给一个关键线索，不要让我重新填写原题。',nextCard.dataset.question);};actions.append(nextButton);}
    box.append(actions);parent.append(box);
    return actions;
  }
  function leaveConversation(){replyContext='';clearSupportView();persistDrafts();}
  function markDiscussionClosed(){
    if(!snapshot)return;
    if(snapshot.unitType==='quiz'&&selectedQuestion)settleQuestion(snapshot,selectedQuestion);
    clearSupportView();replyContext=`closed:${contextKey(snapshot)}`;key='';revision++;persistDrafts();
  }
  function quizReview(next){
    for(const card of document.querySelectorAll(".question-card[data-question]")){
      const existing=card.querySelector(".question-task-review");
      if(next.locked || next.check || !next.quizSubmitted || /^fl-r\d+-(pre|post)-/.test(card.dataset.question)){existing?.remove();card.querySelector('.task-assessment-note')?.remove();continue;}
      card.querySelector(".task-assessment-note")?.remove();if(existing){const status=existing.querySelector('[data-question-review-state]');if(status)status.textContent=reviewState(next,card.dataset.question);continue;}
      const questionId=card.dataset.question, details=el("div",null,"question-task-review");
      const records=typeof quizRecordsForUnit==='function'?quizRecordsForUnit(next.unitId):[];
      const incorrect=records.filter(r=>r.questionId===questionId).at(-1)?.isCorrect===false;
      const button=el('button',incorrect?'请知点讲这道题':'和知点讨论这道题');button.type='button';
      button.onclick=async()=>{if(!canSwitchQuestion(questionId)){locate();return;}selectedQuestion=questionId;replyContext=contextKey(next);persistDrafts();key='';revision++;global.KnowledgeAssistant.refreshSupportSurface();if(next.view.placement==='sidebar')global.dispatchEvent(new CustomEvent('cq:knowledge-assistant-visibility',{detail:{open:true}}));requestAnimationFrame(()=>{if(!locate())document.querySelector('.learning-support-surface')?.scrollIntoView({block:'nearest',behavior:'instant'});document.querySelector('.task-response-form textarea,.support-chat-form textarea')?.focus({preventScroll:true});});
        if(incorrect){button.disabled=true;try{await global.KnowledgeAssistant.askInTask('请带我检查这道题的关键关系，先给一个简短线索。',questionId);}finally{button.disabled=false;}}
      };
      const status=el('span',reviewState(next,questionId),'question-review-state');status.dataset.questionReviewState=questionId;details.append(status,button);card.append(details);
    }
  }
  function createPanelHeader(next, className) {
    const bar = el('header', null, className + ' zhidi-panel-header');
    const title = el('strong', next.check ? '独立检查' : '知点');
    if (!next.check) {
      const avatar=el('button',null,'zhidi-panel-avatar');
      avatar.type='button';
      avatar.title='定位到知点的输入框或当前选择';
      avatar.setAttribute('aria-label',avatar.title);
      avatar.append(global.KnowledgeAssistant.createCompanionAvatar());
      avatar.onclick=()=>{
        const panel=bar.parentElement;
        const target=panel.querySelector('.task-response-form textarea:enabled')
          ||panel.querySelector('.zhidi-panel-body button:enabled:not([hidden])');
        if(target){target.scrollIntoView({block:'nearest'});target.focus({preventScroll:true});}
      };
      title.prepend(avatar);
    }
    bar.append(title);
    if (next.check) return bar;
    const cycle = next.supportCycle;
    const origin = cycle?.sceneType || next.offer?.sceneType || readSupportView(next)?.originSceneType;
    const context = origin && origin !== next.sceneType && next.unitType === 'knowledge'
      ? (origin === 'slide' ? '来自刚才的讲解页' : '来自刚才的互动关')
      : next.unitType === 'quiz' ? '测验回看' : next.stageId==='extension'?'延伸挑战':cycle?.rounds > 1 ? `第 ${cycle.rounds} 轮` : next.learningSurface === 'slide' ? '讲解' : next.stageId?'核心互动':'补充课件';
    bar.append(el('small', context, 'zhidi-panel-context'));
    const fold = el('button', '先收起 ▾');
    fold.type = 'button'; fold.dataset.taskSupportFold = ''; fold.setAttribute('aria-expanded','true');
    fold.title = '仅折叠面板，保留当前点拨';
    fold.onclick = () => foldPanel(next);
    bar.append(fold);
    return bar;
  }
  function showPanel(){
    if(!source)return;
    if(typeof getUnit==='function'&&getUnit()?.id!==snapshot.unitId)return;
    const questionId=snapshot.check?snapshot.policyState?.checkContext?.questionId:
      selectedQuestion||snapshot.prompt?.questionId||snapshot.offer?.questionId||snapshot.feedback?.questionId||snapshot.replyQuestionId;
    const cards=snapshot.unitType==='quiz'?[...document.querySelectorAll('.question-card[data-question]')]:[];
    const questionCard=questionId?cards.find(n=>n.dataset.question===questionId):null;
    const pane=snapshot.unitType==="quiz" ? snapshot.check
      ?document.querySelector('[data-quiz-check-host]')
      :questionCard||document.querySelector('[data-quiz-support-host]') : snapshot.learningSurface==='slide'
      ?document.querySelector('.multi-scene-slide-panel:not([hidden])')
      :document.querySelector('.multi-scene-scene-panel:not([hidden])')||document.querySelector('.multi-scene-slide-panel:not([hidden])');
    if(!pane)return;
    const core=snapshot.unitType==='knowledge'&&!snapshot.check?pane.querySelector('[data-core-learning-task]'):null;
    const resource=pane.querySelector('.multi-scene-selected-resource.has-resource');
    const host=core?.matches('[data-original-core-task]')?core:resource||core||pane;
    if(workspaceHost!==host){workspaceHost?.classList.remove('has-inline-help');workspaceHost=host;}
    host.classList.add('has-inline-help');
    if(!panel){panel=el("section",null,"task-support-panel");panel.tabIndex=-1;}
    panel.setAttribute("aria-label",snapshot.check?"独立检查作答":"任务中的知点帮助");
    panel.toggleAttribute('data-independent-check-panel',Boolean(snapshot.check));
    panel.dataset.placement='inline';
    // Anchor help to the current step in DOM activities. Original iframe
    // activities keep the same panel beside the live frame on wide screens.
    if(core&&host===core&&!core.matches('[data-original-core-task]')){
      const stages=[...core.querySelectorAll(':scope > .core-task-section')];
      const desired=typeof getUnit==='function'?global.CoreLearningActivity?.currentStep?.(getUnit()):'';
      const step=stages.find(n=>n.dataset.coreStep===desired)||stages.find(n=>n.querySelector('button:not(:disabled),input:not(:disabled)'))||stages.at(-1);
      const following=step?.nextElementSibling;
      if(!step){if(panel.parentElement!==host)host.append(panel);}
      else if(following!==panel){const focused=panel.contains(document.activeElement)?document.activeElement:null;step.after(panel);focused?.focus({preventScroll:true});}
    }else if(panel.parentElement!==host)host.append(panel);
    if(source.parentElement!==panel){
      const bar=createPanelHeader(snapshot,'task-support-heading');
      if(snapshot.unitType==='quiz'&&questionCard&&!snapshot.check){const target=el('button','查看第 '+(cards.indexOf(questionCard)+1)+' 题');target.type='button';target.onclick=()=>questionCard.scrollIntoView({block:'start',behavior:'instant'});bar.append(target);}
      panel.replaceChildren(bar,source,source.supportFooter);
    }
    panel.hidden=false;
    global.KnowledgeAssistant.hideCompanionForPanel?.(panel);
    scheduleQuizSize();
    if(snapshot.offer)global.KnowledgeAssistant.observeSupportOffer(source.querySelector('.knowledge-proactive-inline-offer'),snapshot.offer);
  }
  function captureScroll(root){
    const intent=scrollIntent;
    const positions=[];
    for(let node=root?.parentElement;node;node=node.parentElement)if(node.scrollHeight>node.clientHeight||node.scrollTop)positions.push([node,node.scrollTop,node.scrollLeft]);
    return ()=>{if(intent!==scrollIntent)return;for(const [node,top,left]of positions)if(node.isConnected){node.scrollTop=top;node.scrollLeft=left;}};
  }
  function keepUnsentQuestion(next,question,questionId=''){
    const key=conversationDraftKey(next,questionId);
    if(!drafts.get(key)?.trim()){drafts.set(key,question);persistDrafts();}
  }
  function replyPosition(root){
    const turn=root?.querySelector('.support-turn-pending')||root?.querySelector('.task-conversation-reply[data-latest-reply]')||root?.querySelector('.support-goal-message:not(.support-inquiry)');
    if(!turn||turn.closest('details:not([open])'))return null;
    const cycle=snapshot?.supportCycle;
    const key=turn.matches('.support-turn-pending')?'waiting:'+turn.textContent:
      turn.hasAttribute('data-latest-reply')?'chat:'+(snapshot?.reply?.id||'')+':'+Boolean(snapshot?.reply?.streaming):
      'cycle:'+cycle?.id+':'+cycle?.rounds;
    return {turn,key};
  }
  function revealInPanel(node){
    const host=node?.closest('.zhidi-panel-body');
    if(!host?.isConnected)return;
    const rect=host.getBoundingClientRect(),top=Math.max(rect.top,0);
    const start=node.getBoundingClientRect().top-top;
    if(start<0||start>Math.min(host.clientHeight*.35,96))host.scrollTop+=start-8;
  }
  function revealReply(root,previous){
    const current=replyPosition(root);
    if(!current||current.key===previous?.key)return;
    requestAnimationFrame(()=>{
      // Move only the help panel. The course, including the native iframe, keeps its position.
      revealInPanel(current.turn);
    });
  }
  function sync(next){
    next={...next,check:next.check||(next.supportCycle?.status==="awaiting_check"?{id:next.supportCycle.check.id}:null)};
    const nextOwner=next.ownerKey?`${next.ownerKey}:${next.learningGeneration??next.generation??0}:${next.runId||''}`:'';
    const ownerChanged=nextOwner!==owner;
    const previous = snapshot;
    const sameTask=!ownerChanged&&snapshot?.unitId===next.unitId&&snapshot?.sceneType===next.sceneType&&snapshot?.learningSurface===next.learningSurface;
    if(ownerChanged||!next.signedIn||!next.active||next.locked||next.check||snapshot&&snapshot.unitId!==next.unitId){
      panelDeferredSync=null;
    }
    if(ownerChanged){clear();boundSnapshot=null;disclosureState.clear();owner=nextOwner;drafts.clear();settledQuestions.clear();exposed.clear();replyContext="";selectedQuestion='';
      try{const saved=JSON.parse(localStorage.getItem(draftStorageKey())||'{}'),entries=Array.isArray(saved)?saved:saved.drafts;if(Array.isArray(entries))for(const [key,value] of entries.slice(-60))if(typeof key==='string'&&typeof value==='string')drafts.set(key,value.slice(0,2000));if(Array.isArray(saved.settledQuestions))for(const [id,value] of saved.settledQuestions)if(typeof id==='string'&&typeof value==='string')settledQuestions.set(id,value);if(typeof saved.replyContext==='string')replyContext=saved.replyContext;if(replyContext===contextKey(next)&&typeof saved.selectedQuestion==='string')selectedQuestion=saved.selectedQuestion;}catch{}
    }
    if(!ownerChanged&&previous&&previous.unitId!==next.unitId){
      if(previous.unitType==='knowledge')clearSupportView(previous);
      selectedQuestion='';boundSnapshot=null;
    }
    if(restoreView?.key!==viewStorageKey(next))restoreView=null;
    const changedView=previous?.sceneType!==next.sceneType||activeViewId(previous)!==activeViewId(next);
    if(changedView&&activeViewId(next)&&!folded(next)&&!restoreView){
      const view=readSupportView(next);
      if(view?.panelOpen&&view.activeCycleId===activeViewId(next))restoreView={key:viewStorageKey(next),view};
    }
    snapshot=next;
    if(restoreView?.quizReturn && restoreView.key===viewStorageKey(next)){
      selectedQuestion=restoreView.view.selectedQuestionId;
      replyContext=contextKey(next);
      if(restoreView.view.panelOpen && next.view.placement==='sidebar')queueMicrotask(()=>{
        if(snapshot.unitId===next.unitId && restoreView?.key===viewStorageKey(next))global.LearningWorkspace?.showHelp?.();
      });
    }
    if(next.active||next.locked||!next.signedIn)boundSnapshot=next;
    if(next.unitType==="quiz")quizReview(next);
    const handles=next.signedIn&&next.active&&(next.taskReady!==false||next.surfaceReady)&&(next.unitType==="knowledge"||(next.unitType==="quiz"&&next.quizSubmitted&&Boolean(next.offer||next.prompt||next.check||next.feedback||next.muted||hasConversation(next)||replyContext===contextKey(next))))&&!next.locked&&next.view.placement==="inline";
    // Ending/declining the active help is also a layout mutation. Deferring
    // only panel creation/repaint still permits clear() to move a native
    // Continue button under a pointer pressed immediately after declining.
    if(handles&&sameTask&&!next.check&&deferringPanelRender()){panelDeferredSync=next;return true;}
    if(!handles){clear();lastQuizSupport="";return false;}
    const hasHelp=next.offer||next.prompt||next.returnScene||next.check||next.feedback||next.muted||global.SupportCycleUI?.active(next.supportCycle)||global.SupportCycleUI?.manualOpen(next)||hasConversation(next);
    if(next.unitType==='knowledge'&&!hasHelp){clear();return true;}
    if(folded(next)){clear();return true;}
    if(next.supportCycle?.status==='awaiting_confirmation'&&global.SupportCycleUI?.deferInquiry(next.supportCycle)&&!next.offer&&!next.prompt){clear();return true;}
    let locateQuiz=false;
    if(next.unitType==='quiz'){
      const helpKey=`${next.unitId}:${next.offer?.decisionId||next.check?.id||''}`;
      if((helpKey!==lastQuizSupport||!panel?.isConnected) && (next.offer||next.check||next.prompt?.restored&&next.taskMessages?.some(m=>m.role==='user'))){lastQuizSupport=helpKey;locateQuiz=true;global.LearningWorkspace?.showTask?.();}
    }
    // Never move or clone an actual courseware iframe to display help.
    const nextFrame=null;
    const nextKey=JSON.stringify([owner,next.scopeKey,next.sceneType,next.view,selectedQuestion,next.loadingTaskHistory,next.prediction,next.offer,next.prompt,next.returnScene,next.check,next.checkSelection,next.feedback,next.checkHistory,next.muted,next.busy,next.preparingQuestion,next.reply,next.taskMessages,next.taskError,next.supportCycle,next.policyState?.lifecycle,next.supportBusy,next.pilotRevision,global.SupportCycleUI?.deferInquiry(next.supportCycle),global.SupportCycleUI?.manualOpen(next)]);
    panelDeferredSync=null;
    if(nextFrame!==frame){message("cq:task-clear");frameBusy=false;locateRequested=false;frameMounted=false;frame=nextFrame;channel=crypto.randomUUID();key="";unavailable=false;visibility=null;clearTimeout(exposureTimer);exposureTimer=null;}
    let restoreScroll=null,previousReply=null,updated=false;
    if(nextKey!==key){
      updated=true;previousReply=source?.dataset.replyPosition;
      restoreScroll=sameTask?captureScroll(source):null;
      const bodyTop=sameTask?source?.scrollTop||0:0;
      const previousHistory=source?.querySelector('.task-conversation-scroll');
      const historyTop=previousHistory?.scrollTop||0,replyId=`${next.reply?.id||''}:${next.busy?'streaming':'complete'}`,newReply=previousHistory?.dataset.replyId!==replyId;
      const focused=source?.contains(document.activeElement)?document.activeElement:null;
      const supportChoice=focused?.dataset.supportChoice;
      const selection=focused?.dataset.taskDraftKey?{key:focused.dataset.taskDraftKey,start:focused.selectionStart,end:focused.selectionEnd}:null;
      clearTimeout(exposureTimer);exposureTimer=null;
      key=nextKey;source=el("div",null,"task-support-content zhidi-panel-body");source.append(global.KnowledgeAssistant.createSupportContent());
      source.supportFooter=el('footer',null,'zhidi-panel-footer');
      if(next.check){message("cq:task-clear");}
      else {
        appendConversation(source,next,source.supportFooter);
      }
      source.dataset.replyPosition=replyPosition(source)?.key||'';
      source.savedBodyTop=bodyTop;
      const history=source.querySelector('.task-conversation-scroll');if(history){history.dataset.replyId=replyId;requestAnimationFrame(()=>{if(history.isConnected){history.scrollTop=newReply?0:historyTop;/* Keep page scroll stable; update only the conversation scroll. */}});}
      if(selection){const rendered=source;requestAnimationFrame(()=>{if(source!==rendered||!rendered.isConnected)return;const field=[...rendered.querySelectorAll('[data-task-draft-key]')].find(n=>n.dataset.taskDraftKey===selection.key);if(field?.isConnected){field.focus({preventScroll:true});field.setSelectionRange(selection.start,selection.end);}});}
      if(supportChoice)requestAnimationFrame(()=>source?.querySelector(`[data-support-choice="${CSS.escape(supportChoice)}"]`)?.focus({preventScroll:true}));
    }
    if(frame&&!next.check&&!unavailable){
      if(!frameMounted)showPanel();
      deliver();
    }else showPanel();
    if(restoreScroll)requestAnimationFrame(restoreScroll);
    const restored=restorePanelScroll(source,next);
    if(updated&&!restored)source.scrollTop=source.savedBodyTop;
    if(updated&&!restored)revealReply(source,{key:previousReply});
    if(!restored&&panel?.isConnected&&activeViewId(next)&&!folded(next))saveSupportView(next);
    if(locateQuiz)requestAnimationFrame(()=>{if(snapshot.unitId===next.unitId)locate();});
    return true;
  }
  function checkExposure(){
    const stop=()=>{clearTimeout(exposureTimer);exposureTimer=null;};
    const s=snapshot,v=visibility,cycle=s?.supportCycle,cycleOffer=cycle&&["awaiting_confirmation","offered","engaged"].includes(cycle.status);
    const prompt=!cycleOffer&&s?.prompt?.interventionId&&v?.supportBodyId===s.prompt.interventionId?s.prompt:null;
    if((!s?.offer&&!cycleOffer&&!prompt)||s.locked||s.check||!frame?.isConnected||document.hidden||document.querySelector('dialog:modal')||!v||v.fraction<.5||((cycleOffer||prompt)&&v.supportBodyVisible!==true)){stop();return;}
    const f=frame.getBoundingClientRect(),r=v.rect,x=f.left+r.x,y=f.top+r.y;
    const area=Math.max(0,Math.min(x+r.width,f.right,innerWidth)-Math.max(x,f.left,0))*Math.max(0,Math.min(y+r.height,f.bottom,innerHeight)-Math.max(y,f.top,0));
    const id=`${owner}:${cycleOffer?cycle.id+':'+cycle.rounds:prompt?prompt.interventionId+':content':s.offer.decisionId||s.offer.id}`;
    const fraction=Math.min(v.fraction,area/(r.width*r.height));
    if(r.width<=0||r.height<=0||fraction<.5||exposed.has(id)){stop();return;}
    if(exposureTimer)return;
    const activeChannel=channel,started=performance.now();exposureTimer=setTimeout(()=>{exposureTimer=null;if(channel!==activeChannel||document.hidden||document.querySelector('dialog:modal')||snapshot?.check)return;
      if(cycleOffer){if(snapshot.supportCycle?.id!==cycle.id)return;exposed.add(id);global.SupportCycleUI.expose(cycle);}
      else if(prompt){if(snapshot.prompt?.id!==prompt.id||visibility?.supportBodyId!==prompt.interventionId)return;exposed.add(id);global.KnowledgeAssistant.confirmTaskPromptExposure(prompt,{fraction,visibleDurationMs:Math.max(1000,performance.now()-started)});}
      else {if(snapshot?.offer?.id!==s.offer.id)return;exposed.add(id);if(directCue(s))global.CoreLearningActivity?.markStageHelp(getUnit());global.KnowledgeAssistant.confirmTaskExposure(s.offer);}},1000);
  }
  window.addEventListener("message",event=>{
    if(!frame||event.source!==frame.contentWindow)return;const m=event.data;
    if(m?.type==="cq:task-ready"){deliver();return;}
    if(!m||m.channel!==channel||snapshot.locked||snapshot.check)return;
    if(m.type==="cq:task-busy"){
      const wasBusy=frameBusy;frameBusy=m.busy===true;
      if(wasBusy&&!frameBusy&&snapshot.supportCycle?.status==="awaiting_confirmation")setTimeout(()=>global.KnowledgeAssistant.refreshSupportSurface(),0);
    }else if(m.type==="cq:task-control"){
      // IDs belong to original DOM controls and are never reused. A stale
      // offer cannot invoke a new offer, while typing does not invalidate clicks.
      const target=controls.get(m.id);if(!target||target.disabled)return;
      if(m.kind==="toggle"&&target.tagName==="DETAILS"){target.open=m.open===true;return;}
      if(m.kind==="input"&&["INPUT","TEXTAREA"].includes(target.tagName)){target.value=String(m.value||"").slice(0,target.maxLength>0?target.maxLength:2000);target.dispatchEvent(new Event("input",{bubbles:true}));return;}
      if(m.kind==='change'&&target.tagName==='SELECT'&&[...target.options].some(o=>o.value===m.value)){target.value=m.value;target.dispatchEvent(new Event('change',{bubbles:true}));deliver();return;}
      if(m.kind==="click"&&target.tagName==="BUTTON"){
        const form=target.type==="submit"&&target.closest("form");
        if(form){if(typeof form.requestSubmit==="function")form.requestSubmit(target);else form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));}
        else target.click();
      }else if(m.kind==="submit"&&target.tagName==="FORM"){
        const submitter=m.submitterId?controls.get(m.submitterId):null;
        if(typeof target.requestSubmit==="function"){
          if(submitter&&!submitter.disabled&&target.contains(submitter))target.requestSubmit(submitter);
          else target.requestSubmit();
        }else target.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));
      }
      queueMicrotask(deliver);
    }else if(m.type==="cq:task-mounted"){
      frameMounted=true;
      unavailable=false;panel?.remove();panel=null;global.KnowledgeAssistant.trackSupportSurface("rendered",{location:"inside_courseware",anchor:String(m.anchor||"").slice(0,100)});
      if(locateRequested){locateRequested=false;message('cq:task-locate');}
    }else if(m.type==="cq:task-unavailable"){
      frameMounted=false;
      if(!unavailable){unavailable=true;showPanel();if(locateRequested){locateRequested=false;locate();}global.KnowledgeAssistant.trackSupportSurface("rendered",{location:"task_area",reason:"no_visible_reviewed_anchor"});}
    }else if(m.type==="cq:task-visibility"){
      const r=m.rect,v=m.viewport;if(r&&v&&[r.x,r.y,r.width,r.height,v.width,v.height,m.fraction].every(Number.isFinite)){visibility=m;checkExposure();}
    }
  });
  document.addEventListener("visibilitychange",checkExposure);window.addEventListener("scroll",checkExposure,true);window.addEventListener("resize",checkExposure);
  function locate(){
    if(reopen(snapshot))return true;
    if(frame?.isConnected&&!unavailable){locateRequested=!frameMounted;frame.scrollIntoView({block:'nearest'});message('cq:task-locate');return true;}
    if(snapshot?.view?.placement==='inline'&&source){global.LearningWorkspace?.showTask?.();showPanel();}
    if(panel?.isConnected&&panel.getClientRects().length){panel.tabIndex=-1;if(!panel.closest('.has-advanced-challenge')||innerWidth>1180)panel.scrollIntoView({block:'nearest',behavior:'instant'});else panel.closest('.has-advanced-challenge').querySelector('.core-advanced-challenge')?.scrollIntoView({block:'start',behavior:'instant'});panel.focus({preventScroll:true});return true;}
    if(snapshot?.view?.placement==='sidebar')global.LearningWorkspace?.showHelp?.();
    const surface=document.querySelector('.learning-support-surface:not([hidden])')||document.querySelector('.knowledge-assistant-root.is-open .knowledge-assistant-panel');
    if(surface){surface.tabIndex=-1;surface.scrollIntoView({block:'nearest',behavior:'instant'});surface.focus({preventScroll:true});return true;}
    return false;
  }
  function quizResourceTarget(current){
    if(!current||current.unitType!=='quiz')return '';
    const currentUnit=typeof getUnit==='function'?getUnit():null;
    const candidates=[
      current.quizResourceUnitId,
      current.knowledgePointId,
      currentUnit?.scene?.content?.knowledgePoint?.id,
      currentUnit?.knowledgePointId,
      currentUnit?.assessedKnowledgePointIds?.[0],
      current.scopeKey,
      String(current.unitId||'').replace(/-(?:pre|post|formative|retention|transfer)$/,'')
    ];
    for(const candidate of candidates){
      const id=String(candidate||'').trim();
      if(!id||id===current.unitId)continue;
      const unit=typeof getUnit==='function'?getUnit(id):null;
      if(unit&&unit.type!=='quiz')return id;
    }
    return '';
  }
  function quizResourceScene(current,targetUnit){
    const requested=current?.offer?.sceneType||current?.prompt?.sceneType||current?.supportCycle?.sceneType||'';
    const interactive=typeof coreLearningTaskEnabled==='function'&&coreLearningTaskEnabled(targetUnit);
    if(!interactive)return 'slide';
    // A quiz review's `sceneType` is often the assessment surface (`quiz` or
    // `slide`), not the lesson scene the learner should resume. Prefer a saved
    // interactive choice, then the core task.
    if(current?.unitId?.endsWith('-formative')&&interactive)return 'core';
    if(typeof state!=='undefined'){
      const saved=state?.selectedKnowledgeScenes?.[targetUnit?.id];
      if(saved&&saved!=='slide'&&!['quiz','assessment','lesson'].includes(saved))return saved;
    }
    if(requested&&!['quiz','assessment','lesson','formative','pre','post','retention','transfer','slide'].includes(requested))return requested;
    return 'core';
  }
  function quizPracticeStage(unit,questionId){
    const question=(unit?.scene?.content?.questions||unit?.quizQuestions||unit?.questions)?.find(item=>item.id===questionId);
    if(!question)return '';
    const prompt=String(question.question||question.prompt||question.text||'');
    const point=unit.knowledgePointId||unit.scene?.content?.knowledgePoint?.id;
    if(point==='GH-01-K01')return 'outputs:0';
    if(point==='GH-01-K02')return 'height:2';
    if(point==='GH-01-K03')return /下降|u<v/.test(prompt)?'construction:1':'construction:0';
    if(point==='GH-02-K01')return /点值|另设/.test(prompt)?'point_change':'trend';
    if(point==='GH-02-K02'){
      if(/无界|不断增大|正无穷|1\s*\/\s*x/.test(prompt)||questionId==='fl-r13-formative-GH-02-K02-2')return 'class:unbounded';
      if(/只改|不同|平均|跳跃/.test(prompt))return 'class:different';
      return 'class:same';
    }
    if(point==='GH-02-K03')return /只改|跳跃|修复/.test(prompt)||questionId==='fl-r13-formative-GH-02-K03-2'?'repair_decision':'repair_value';
    return '';
  }
  function focusCourseTask(unitId,{stageId='',target='',questionId=''}={}){
    const focusMounted=(attempt=0)=>{
      const unit=typeof getUnit==='function'?getUnit():null;
      if(!unit||unit.id!==unitId)return;
      const pane=document.querySelector('.multi-scene-scene-panel:not([hidden]),.multi-scene-slide-panel:not([hidden])');
      const native=pane?.querySelector('[data-original-core-task] iframe[data-courseware-frame]');
      if(native&&(native.dataset.cqContextBridge!=='ready'||native.hasAttribute('data-native-progress-restoring'))&&attempt<100){
        setTimeout(()=>focusMounted(attempt+1),50);return;
      }
      if(native||pane?.querySelector('[data-core-learning-task]')){
        pane.querySelector('.core-advanced-close')?.click();
        if(global.CoreLearningActivity?.focusCurrentStep?.(unit,{stageId,target,reset:!target}))return;
      }
      const supplement=pane?.querySelector('iframe[data-courseware-frame]:not([data-core-scene])');
      if(supplement&&unit.type==='knowledge'&&!target&&supplement.getClientRects().length){
        supplement.dataset.restartPractice='true';
        delete supplement.dataset.cqContextBridge;
        delete supplement.dataset.interactionReady;
        supplement.addEventListener('load',()=>supplement.focus({preventScroll:true}),{once:true});
        supplement.src=supplement.src;
        supplement.scrollIntoView({block:'nearest'});
        return;
      }
      const task=pane?.querySelector('[data-core-advanced-challenge],[data-original-core-task],[data-knowledge-scene-stage],[data-resource-fullscreen-target]')
        ||(questionId&&document.querySelector('.question-card[data-question="'+CSS.escape(questionId)+'"]'))
        ||(unit.type==='quiz'&&document.querySelector('.question-card:not([hidden])'));
      if(task){task.tabIndex=-1;task.scrollIntoView({block:'start',behavior:'instant'});task.focus({preventScroll:true});return;}
      if(attempt<100){setTimeout(()=>focusMounted(attempt+1),50);return;}
      showNavigationWarning(questionId?'已回到测验。可以从题目列表打开原题。':'课件还在加载，请稍后再试一次定位。');
    };
    requestAnimationFrame(()=>focusMounted(0));
  }
  function returnToTask({target='',stageId='',questionId:requestedQuestionId=''}={}){
    const current=global.KnowledgeAssistant?.designSpaceSnapshot?.()||snapshot;
    // Quiz review cards can be rendered before selectedQuestion is set. Keep
    // the question reference carried by the offer/prompt so the return
    // action always has a concrete target.
    const targetQuestionId=requestedQuestionId||current?.offer?.questionId
      ||current?.prompt?.questionId
      ||current?.replyQuestionId
      ||current?.check?.questionId
      ||current?.offer?.questionContext?.questionId
      ||current?.prompt?.questionContext?.questionId
      ||selectedQuestion
      ||'';
    if(!current?.active){
      const located=locate();
      if(!located)showNavigationWarning('当前学习页面已切换。请先回到学习页，再定位这条帮助。');
      return located;
    }
    if(current.locked||current.check){
      const located=locate();
      if(!located)showNavigationWarning(current.check?'请先完成独立检查，再回到课件。':'当前处于独立作答阶段，课件暂时不可切换。');
      return false;
    }
    const workspace=global.LearningWorkspace;
    if(current.stageId==='extension'&&current.unitType==='knowledge'&&!target&&(!stageId||stageId==='extension')){
      const challenge=document.querySelector(`[data-core-advanced-challenge="${CSS.escape(current.unitId)}"]`);
      if(challenge){
        foldPanel(current);
        workspace?.showTask?.({hideAssistant:true});
        requestAnimationFrame(()=>{
          if(!challenge.isConnected)return;
          const field=challenge.querySelector('input:enabled,select:enabled')||challenge;
          field.scrollIntoView({block:'center',behavior:'instant'});
          field.focus({preventScroll:true});
        });
        return true;
      }
    }
    // A review action from a submitted quiz means "return to the lesson
    // behind this question", not "scroll to the same quiz card". Reuse the
    // persisted quiz-resource target so the student's answer remains intact.
    const quizTargetId=quizResourceTarget(current);
    if(current.unitType==='quiz'&&quizTargetId&&typeof selectUnit==='function'){
      const targetUnitId=quizTargetId,targetUnit=typeof getUnit==='function'?getUnit(targetUnitId):null;
      if(!targetUnit){showNavigationWarning('对应知识点课件暂时不可用，请先从学习路径打开该知识点。');return false;}
      if(typeof quizResourceTargetAccessible==='function'&&!quizResourceTargetAccessible(targetUnitId,typeof getUnit==='function'?getUnit():null)){
        showNavigationWarning('对应知识点课件尚未解锁，请先按顺序完成前面的课程。');return false;
      }
      const questionId=captureQuizReturn(targetQuestionId,Boolean(requestedQuestionId));
      const practiceStage=quizPracticeStage(typeof getUnit==='function'?getUnit():null,questionId);
      const previousReview=typeof state==='object'&&state?.returnToQuiz;
      if(typeof state==='object'&&state){state.returnToQuiz={unitId:current.unitId,questionId,targetUnitId,createdAt:new Date().toISOString()};}
      if(typeof saveState==='function')saveState();
      explicitLeaveTarget=targetUnitId;
      if(!selectUnit(targetUnitId)){
        explicitLeaveTarget='';
        if(typeof state==='object'&&state)state.returnToQuiz=previousReview;
        if(typeof saveState==='function')saveState();
        showNavigationWarning('暂时无法打开对应知识点课件。请结束本轮帮助后再试。');
        return false;
      }
      const targetIsInteractive=typeof coreLearningTaskEnabled==='function'
        ?coreLearningTaskEnabled(targetUnit)
        :Boolean(global.CoreLearningTask?.definitions?.[targetUnitId]);
      const targetScene=quizResourceScene(current,targetUnit);
      if(targetScene&&typeof setKnowledgeSceneType==='function')setKnowledgeSceneType(targetUnitId,targetScene);
      if(targetIsInteractive){
        let opened=false;
        if(targetScene==='core')opened=typeof workspace?.openCore==='function'&&workspace.openCore()!==false;
        else opened=typeof workspace?.openAlternate==='function'&&workspace.openAlternate(targetScene)!==false;
        if(!opened)workspace?.showInteractive?.();
      }else workspace?.showLecture?.();
      workspace?.showTask?.({hideAssistant:true});
      focusCourseTask(targetUnitId,{stageId:practiceStage});
      return true;
    }
    const targetScene=current.supportCycle?.sceneType||current.offer?.sceneType||current.prompt?.sceneType||current.returnScene||current.sceneType;
    const original=global.CoreLearningTask?.originalScenes?.[current.scopeKey]?.sceneType;
    const targetIsCore=targetScene==='core'||(original&&targetScene===original);
    const currentIsCore=current.sceneType==='core'||(original&&current.sceneType===original);
    const needsSwitch=current.unitType==='knowledge'&&Boolean(targetScene)&&(targetIsCore?!currentIsCore||current.learningSurface!=='interactive':targetScene==='slide'?current.learningSurface!=='slide':targetScene!==current.sceneType||current.learningSurface!=='interactive');
    if(activeViewId(current)||hasConversation(current))foldPanel(current);
    if(!needsSwitch&&targetScene==='slide'&&frame?.isConnected&&!unavailable){workspace?.showTask?.({hideAssistant:true});frame.scrollIntoView({block:'nearest'});message('cq:task-return');return true;}
    if(needsSwitch){
      let switched=false;
      if(targetIsCore)switched=typeof workspace?.openCore==='function'&&workspace.openCore()!==false;
      else if(targetScene==='slide')switched=typeof workspace?.showLecture==='function'&&workspace.showLecture()!==false;
      else switched=typeof workspace?.openAlternate==='function'&&workspace.openAlternate(targetScene)!==false;
      if(!switched){
        showNavigationWarning('暂时无法切回这一步课件。请先结束当前帮助，再从本知识点重新打开课件。');
        return false;
      }
    }
    workspace?.showTask?.({hideAssistant:true});
    // The course may be remounted on a scene switch. Resolve its actual current
    // unfinished step after the new layout, without touching its attempt data.
    focusCourseTask(current.unitId,{stageId,target,questionId:targetQuestionId});
    return true;
  }
  function visibleProbeId(){
    if(document.hidden||!frame?.isConnected||!visibility?.pilotProbe||visibility.fraction<.5)return null;
    const f=frame.getBoundingClientRect(),r=visibility.rect;
    const x=f.left+r.x,y=f.top+r.y;
    const area=Math.max(0,Math.min(x+r.width,f.right,innerWidth)-Math.max(x,f.left,0))*Math.max(0,Math.min(y+r.height,f.bottom,innerHeight)-Math.max(y,f.top,0));
    // A child frame cannot determine whether its parent pane is hidden or covered.
    const cx=Math.max(f.left,Math.min(f.right-1,x+r.width/2)),cy=Math.max(f.top,Math.min(f.bottom-1,y+r.height/2));
    return r.width*r.height>0&&area/(r.width*r.height)>=.5&&document.elementFromPoint(cx,cy)===frame?visibility.pilotProbe:null;
  }
  function showNavigationWarning(text){
    if(typeof currentView==='string'&&currentView!=='learn'&&typeof switchView==='function'){
      switchView('learn');global.KnowledgeAssistant?.refreshSupportSurface?.();
      if(currentView==='learn')requestAnimationFrame(()=>showNavigationWarning(text));return true;
    }
    if(!locate()){
      global.LearningWorkspace?.announceSupportAction(text);
      return false;
    }
    const host=panel?.isConnected?panel:document.querySelector('.learning-support-surface:not([hidden]),.knowledge-assistant-root.is-open .knowledge-assistant-panel');
    if(!host){
      global.LearningWorkspace?.announceSupportAction(text);
      return false;
    }
    let note=host.querySelector('.task-navigation-warning');
    if(!note){note=el('p',null,'task-navigation-warning');note.setAttribute('role','alert');host.prepend(note);}
    note.textContent=text;note.scrollIntoView({block:'nearest'});return true;
  }
  function canSwitchScene(target){
    const next=global.KnowledgeAssistant?.designSpaceSnapshot?.()||snapshot;
    if(!next||!next.active||next.locked||next.sceneType===target||(typeof getUnit==='function'&&getUnit()?.id!==next.unitId))return true;
    const checking=next.check||next.supportCycle?.status==='awaiting_check';
    if(checking||next.responsePending||next.supportBusy&&global.SupportCycleUI?.active(next.supportCycle)){
      showNavigationWarning(checking?'完成独立检查后，可以切换课件。':'知点正在处理这一步。等回复后再切换，或者结束本轮帮助。');return false;
    }
    if (activeViewId(next) && !folded(next)) saveSupportView(next);
    return true;
  }
  function quizReviewBlock(next=global.KnowledgeAssistant?.designSpaceSnapshot?.()||snapshot){
    if(!next?.active||next.locked||next.unitType!=='quiz'||!next.quizSubmitted||next.check)return '';
    if(next.offer)return '先选择怎样回顾这道题';
    const questionId=selectedQuestion||next.replyQuestionId||next.prompt?.questionId;
    const accepted=next.policyState?.lifecycle?.phase==='accepted_pending_response'
      && next.policyState.checkContext?.unitId===next.unitId;
    if(accepted||next.prompt||hasUnfinishedDiscussion(next)&&questionId&&!questionSettled(next,questionId))return '先结束这道题的回顾';
    return '';
  }
  function canLeaveUnit(target){
    if(explicitLeaveTarget&&String(target||'')===explicitLeaveTarget){explicitLeaveTarget='';return true;}
    let next=global.KnowledgeAssistant?.designSpaceSnapshot?.()||snapshot;
    if(next&&!next.active&&boundSnapshot?.active&&next.unitId===boundSnapshot.unitId&&next.ownerKey===boundSnapshot.ownerKey&&next.runId===boundSnapshot.runId&&(next.learningGeneration??next.generation)===(boundSnapshot.learningGeneration??boundSnapshot.generation))next=boundSnapshot;
    if(!next||next.unitId===(target?.id||target)||!next.active||next.locked)return true;
    const cycle=next.supportCycle,checking=Boolean(next.check||cycle?.status==='awaiting_check');
    const visible=(selector)=>[...document.querySelectorAll(selector)].some(n=>{
      if(n.closest('[hidden],[inert],details:not([open])')||!n.getClientRects().length)return false;
      const r=n.getBoundingClientRect();if(!r.width||!r.height)return false;
      let top=Math.max(r.top,0),bottom=Math.min(r.bottom,innerHeight),left=Math.max(r.left,0),right=Math.min(r.right,innerWidth);
      for(let p=n.parentElement;p&&p!==document.body;p=p.parentElement){const style=getComputedStyle(p),clip=p.getBoundingClientRect();if(/auto|scroll|clip|hidden/.test(style.overflowY)){top=Math.max(top,clip.top);bottom=Math.min(bottom,clip.bottom);}if(/auto|scroll|clip|hidden/.test(style.overflowX)){left=Math.max(left,clip.left);right=Math.min(right,clip.right);}}
      return Math.max(0,right-left)*Math.max(0,bottom-top)/(r.width*r.height)>=.5;
    });
    const inquiry=cycle?.status==='awaiting_confirmation'&&(cycle.inquiry?.exposure||visible('.support-inquiry [data-support-body]'));
    const accepted=['offered','engaged'].includes(cycle?.status);
    const quizReview=quizReviewBlock(next);
    const directOffer=Boolean(next.offer)&&(visible('.knowledge-proactive-inline-offer')||next.policyState?.lifecycle?.phase==='accepted_pending_response');
    const requested=next.responsePending||global.SupportCycleUI?.busy&&Boolean(cycle)&&cycle.status!=='queued';
    if(!checking&&!inquiry&&!accepted&&!quizReview&&!directOffer&&!requested&&!next.prompt)return true;
    showNavigationWarning(checking?'请先提交或结束独立检查，再继续下一个学习内容。'
      :requested?'正在处理这轮帮助。你可以等它完成，或结束这轮后继续。'
      :quizReview&&next.offer?'选一种回顾方式，再继续学习。'
      :quizReview?'结束这道题的回顾后，即可进入下一节。'
      :inquiry?'先回应知点的邀请，再继续下一个学习内容。'
      :'请先结束本轮帮助，再进入下一个学习内容。');return false;
  }
  global.TaskSupport=Object.freeze({readSupportView,saveSupportView,folded,foldPanel,reopen,captureQuizReturn,restoreQuizReturn,restorePanelScroll,createPanelHeader,canLeaveUnit,canSwitchScene,quizReviewBlock,sync,clear,locate,returnToTask,visibleProbeId,appendConversation,hasConversation,canSwitchQuestion,keepUnsentQuestion,captureScroll,replyPosition,revealReply,revealInPanel,reattach(){if(source&&snapshot?.active&&snapshot.view.placement==='inline'){if(!snapshot.check&&deferringPanelRender()){panelDeferredSync=snapshot;return;}showPanel();}},get layoutInteractionHeld(){return deferringPanelRender();},
    openConversation(questionId=''){if(!snapshot||snapshot.locked||snapshot.check||!canSwitchQuestion(questionId))return false;selectedQuestion=questionId;replyContext=contextKey(snapshot);persistDrafts();key='';revision++;global.KnowledgeAssistant.refreshSupportSurface();return true;},
    leaveConversation,markDiscussionClosed,get selectedQuestion(){return selectedQuestion;},get conversationRevision(){return revision+(snapshot?.taskMessages?.length||0);},get interactionBusy(){return Boolean(frame?.isConnected&&frameBusy);}});
})(window);
