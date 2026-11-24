(function (global) {
  "use strict";
  let snapshot, owner = "", frame = null, channel = "", source = null, key = "", panel = null;
  let controls = new Map(), visibility = null, exposureTimer = null, exposed = new Set(), unavailable = false, revision = 0, serializedKey = "", replyContext = "";
  const drafts = new Map(), settledQuestions = new Map();
  const draftStorageKey=()=>`calculus-task-drafts-r12:${encodeURIComponent(owner)}`;
  function persistDrafts(){try{if(owner)localStorage.setItem(draftStorageKey(),JSON.stringify({drafts:[...drafts].slice(-60),replyContext,selectedQuestion,settledQuestions:[...settledQuestions]}));}catch{}}
  let selectedQuestion = "";
  const disclosureState=new Map();
  function disclosure(id, label, className, initiallyOpen=false){
    const details=el('details',null,className);
    details.open=initiallyOpen||disclosureState.get(id)===true;
    details.append(el('summary',label));
    details.addEventListener('toggle',()=>{if(details.isConnected)disclosureState.set(id,details.open);});
    return details;
  }
  const contextKey=next=>`${next.unitId}:${next.sceneType||'slide'}`;
  const hasConversation=next=>replyContext===contextKey(next);
  const hasUnfinishedDiscussion=next=>replyContext!==`closed:${contextKey(next)}`&&(hasConversation(next)||Boolean(next.prompt)||Boolean(next.check));
  const controlIds = new WeakMap();let nextControlId=0;
  let lastQuizSupport="";
  let workspaceHost=null, focusHelp=false, workspaceHelpKey="";
  const miniObserver=new ResizeObserver(()=>fitMini());
  function fitMini(){if(!workspaceHost?.isConnected)return;const stage=workspaceHost.querySelector('[data-knowledge-scene-stage],[data-resource-fullscreen-target]');if(!stage)return;const scale=Math.min(1,stage.clientWidth/1280);const value=String(scale);if(workspaceHost.style.getPropertyValue('--course-mini-scale')!==value)workspaceHost.style.setProperty('--course-mini-scale',value);}
  global.addEventListener('resize',()=>requestAnimationFrame(fitMini));
  const el = (tag, text, cls) => {const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
  const replyBody=text=>{const n=el('div',null,'assistant-content');if(global.AssistantContent)global.AssistantContent.renderInto(n,text);else n.textContent=text;return n;};
  function message(type, extra={}){frame?.contentWindow?.postMessage({type,channel,...extra},"*");}
  let frameBusy=false,locateRequested=false,frameMounted=false;
  function clear(){message("cq:task-clear");frameBusy=false;locateRequested=false;frameMounted=false;frame=null;channel="";source=null;key="";visibility=null;controls.clear();clearTimeout(exposureTimer);exposureTimer=null;panel?.remove();panel=null;unavailable=false;miniObserver.disconnect();workspaceHost?.querySelectorAll('iframe[inert]').forEach(n=>n.inert=false);workspaceHost?.querySelector('.course-mini-restore')?.remove();workspaceHost?.classList.remove('task-support-workspace','support-focus-help');workspaceHost=null;workspaceHelpKey="";}
  function setFocusHelp(value){
    focusHelp=value;workspaceHost?.classList.toggle('support-focus-help',value);
    const stage=workspaceHost?.querySelector('[data-knowledge-scene-stage],[data-resource-fullscreen-target]');
    if(!stage)return;
    stage.querySelectorAll('iframe').forEach(n=>n.inert=value);
    let restore=stage.querySelector('.course-mini-restore');
    if(!restore){restore=el('button','放大课件','course-mini-restore');restore.type='button';restore.title='返回课件，继续刚才的操作';restore.onclick=()=>setFocusHelp(false);stage.append(restore);}
    restore.hidden=!value;
    const toggle=panel?.querySelector('[data-support-focus-toggle]');if(toggle){toggle.textContent=value?'放大课件':'课件小窗';toggle.setAttribute('aria-pressed',String(value));}
    requestAnimationFrame(fitMini);global.dispatchEvent(new Event('resize'));
  }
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
    const form=el("form",null,"task-response-form"), label=el("label",prompt), input=el("textarea");
    input.rows=2;input.maxLength=2000;input.placeholder=responding?'写下你的回答，或说说哪一步还不清楚。':'写下你想问的问题。';input.value=drafts.get(draftKey)||"";input.setAttribute("aria-label",prompt);
    input.dataset.taskDraftKey=draftKey;
    input.addEventListener("input",()=>{drafts.set(draftKey,input.value);persistDrafts();});label.append(input);
    const submit=el("button","发送我的想法"), status=el("p",null,"task-response-status");submit.type="submit";submit.disabled=snapshot.busy;
    status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    if(snapshot.busy)status.textContent=snapshot.responseStatus||'知点正在回应…';
    else if(snapshot.taskError)status.textContent=/network|failed to fetch|load failed|网络/i.test(snapshot.taskError)?'消息还没发出去。重新连接后，可以发送刚才写的内容。':snapshot.taskError+' 草稿已保留。';
    form.append(label);
    const checkQuestionId=snapshot.policyState?.checkContext?.questionId||snapshot.prompt?.questionId||snapshot.offer?.questionId||'';
    // The latest reply already offers the same independent check; one entry is enough.
    const checkOffered=Boolean(parent.querySelector('[data-task-check-action]'));
    if(!checkOffered&&snapshot.policyState?.lifecycle?.phase==='accepted_pending_response'&&!global.SupportCycleUI?.active(snapshot.supportCycle)&&(snapshot.unitType!=='quiz'||checkQuestionId===(questionId||selectedQuestion||snapshot.replyQuestionId||snapshot.prompt?.questionId||snapshot.offer?.questionId))){
      const check=el('button','用一题检查');check.type='button';check.className='task-check-action';check.disabled=snapshot.busy;
      check.onclick=async()=>{check.disabled=true;try{await global.KnowledgeAssistant.startTaskCheck();}catch(error){status.textContent=error.message;check.disabled=false;}};form.append(check);
    }
    form.append(submit,status);form.addEventListener("submit",async event=>{
      event.preventDefault();if(snapshot.busy||submit.disabled)return;if(!input.value.trim()){status.textContent='请先写下你的想法。';input.focus();return;}const submittedText=input.value;drafts.set(draftKey,submittedText);submit.disabled=true;status.textContent='知点正在回应…';
      const submittedContext=contextKey(snapshot);
      replyContext=submittedContext;persistDrafts();
      const ok=await global.KnowledgeAssistant.askInTask(input.value,questionId||selectedQuestion||(snapshot.unitType==='quiz'?snapshot.replyQuestionId:''),{inputOrigin:'manual_submit'});
      submit.disabled=false;
      if(ok){
        if(contextKey(snapshot)===submittedContext)selectedQuestion=global.KnowledgeAssistant.designSpaceSnapshot().replyQuestionId||selectedQuestion;
        if(drafts.get(draftKey)===submittedText){drafts.delete(draftKey);persistDrafts();if(input.value===submittedText)input.value="";
          for(const field of document.querySelectorAll('textarea[data-task-draft-key]'))if(field.dataset.taskDraftKey===draftKey && field.value===submittedText)field.value="";
        }status.textContent="";
      }else{status.textContent="暂未发送成功，你的草稿仍保留。";}deliver();global.KnowledgeAssistant.refreshSupportSurface();
    });
    if(snapshot.responsePending){const cancel=el('button','停止等待，继续学习');cancel.type='button';cancel.onclick=()=>global.KnowledgeAssistant.cancelResponse();form.append(cancel);}
    return form;
  }
  function appendConversation(parent,next){
    if(next.locked||next.check||['awaiting_confirmation','queued','postponed','awaiting_check'].includes(next.supportCycle?.status))return;
    const context=`${next.unitId}:${next.sceneType||'slide'}`;
    if(replyContext===`closed:${context}`)return;
    if(!next.prompt&&replyContext!==context&&!['offered','engaged'].includes(next.supportCycle?.status)&&!global.SupportCycleUI?.manualOpen(next))return;
    // The existing server-backed conversation is shared by both teacher surfaces and survives refresh.
    const turns=[];
    for(const item of next.taskMessages||[]){
      if(item.role==='user')turns.push({question:item.content,questionId:item.contextRef?.questionId,pending:next.busy});
      else if(item.role==='assistant'&&turns.length){const turn=turns.at(-1);turn.message=item;turn.reply=item.error?'暂未发送成功，请重试。':item.content;turn.pending=item.streaming;}
    }
    const questionId=next.unitType==='quiz'?(selectedQuestion||next.replyQuestionId||next.prompt?.questionId||''):'';
    const currentTurns=questionId?turns.filter(t=>(t.message?.contextRef?.questionId||t.message?.guidance?.focusQuestionId||t.questionId)===questionId):turns;
    if(questionId&&!parent.querySelector('.support-question-context')){const context=global.KnowledgeAssistant.createQuestionContext(questionId);if(context)parent.prepend(context);}
    const history=el('div',null,'task-conversation-scroll');
    const historyDetails=[];
    const latest=currentTurns.at(-1);
    const older=currentTurns.slice(0,-1);
    function renderTurn(turn,isLatest){
      const response=el('div',null,'task-conversation-reply');
      const student=el('p',turn.question,'task-student-message');
      if(isLatest && turn.reply){
        response.dataset.latestReply='';
        const answer=global.KnowledgeAssistant.createTaskMessage?.(turn.message,{actionable:true,latestReply:true})||replyBody(turn.reply);
        answer.setAttribute('role', 'note');
        response.append(answer);
        const original=disclosure(context+':'+(questionId||'')+':asked:'+turn.message.id,'查看我上一条消息','task-turn-question');
        original.append(student);historyDetails.push(original);
      }else{
        response.append(student);
        if(turn.reply)response.append(global.KnowledgeAssistant.createTaskMessage?.(turn.message,{actionable:false})||replyBody(turn.reply));
        else if(turn.pending)response.append(el('p',turn.message?.streamingStatus||'知点正在回应…','task-response-status'));
      }
      return response;
    }
    if(latest)history.append(renderTurn(latest,true));
    if(older.length){const previous=disclosure(context+':'+questionId+':history','查看之前的 '+older.length+' 轮对话','task-earlier-turns');
      for(const turn of older)previous.append(renderTurn(turn,false));
      historyDetails.push(previous);
    }
    parent.classList.add('has-task-conversation');
    if(latest)parent.prepend(history);else parent.append(history);
    const currentActions=history.querySelector('.task-conversation-reply[data-latest-reply] .task-message-actions');
    if(currentActions)history.after(currentActions);
    const prompt=next.prompt?.visible!==false&&parent.querySelector('.knowledge-proactive-question');
    const anchor=prompt|| (latest?history:parent.querySelector('.support-goal-message:not(.support-inquiry)'));
    const form=draftForm(parent,`${next.scopeKey}:${next.sceneType||'slide'}:conversation:${questionId}`,questionId,Boolean(anchor||next.prompt));
    if(anchor)anchor.after(form);else parent.append(form);
    form.after(...historyDetails);
    const reviewActions=next.unitType==='quiz'&&next.quizSubmitted?appendReviewNavigation(parent,next):null;
    if(!next.prompt&&next.unitType==='quiz'&&next.quizResourceUnitId){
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
    const draftKey=`${next.scopeKey}:${next.sceneType||'slide'}:conversation:${questionId||''}`;
    const selector=`textarea[data-task-draft-key="${CSS.escape(draftKey)}"]`;
    const field=source?.querySelector(selector)||document.querySelector(selector);
    return {field,text:field?.value??drafts.get(draftKey)??''};
  }
  function explainUnsentDraft(draft){
    if(!draft.text.trim())return false;
    const status=draft.field?.closest('form')?.querySelector('.task-response-status');
    if(status)status.textContent='这里还有未发送的内容。可以先发送或清空；选择“结束本次讨论”也会保留草稿。';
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
    const stop=el('button','结束本次讨论');stop.type='button';stop.onclick=()=>{global.KnowledgeAssistant.cancelResponse('discussion_closed');global.KnowledgeAssistant.trackStudentAction?.('knowledge_discussion_closed',{questionId:currentId||''});replyContext=`closed:${contextKey(next)}`;key='';revision++;persistDrafts();global.KnowledgeAssistant.finishTaskDiscussion();global.KnowledgeAssistant.refreshSupportSurface();document.querySelector(`.question-card[data-question="${CSS.escape(currentId||'')}"]`)?.scrollIntoView({block:'start',behavior:'instant'});};actions.append(stop);box.append(actions);parent.append(box);
    return actions;
  }
  function leaveConversation(){replyContext='';persistDrafts();}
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
  function showPanel(){
    if(!source)return;
    const questionId=snapshot.check?snapshot.policyState?.checkContext?.questionId:
      selectedQuestion||snapshot.prompt?.questionId||snapshot.offer?.questionId||snapshot.feedback?.questionId||snapshot.replyQuestionId;
    const cards=snapshot.unitType==='quiz'?[...document.querySelectorAll('.question-card[data-question]')]:[];
    const questionCard=questionId?cards.find(n=>n.dataset.question===questionId):null;
    const pane=snapshot.unitType==="quiz" ? questionCard||document.querySelector('[data-quiz-support-host]') : document.querySelector('.multi-scene-scene-panel:not([hidden])')||document.querySelector('.multi-scene-slide-panel:not([hidden])');
    if(!pane)return;
    const host=pane.querySelector('.multi-scene-selected-resource.has-resource')||pane;
    if(workspaceHost!==host){workspaceHost?.classList.remove('task-support-workspace','support-focus-help');miniObserver.disconnect();workspaceHost=host;const stage=host.querySelector('[data-knowledge-scene-stage],[data-resource-fullscreen-target]');if(stage)miniObserver.observe(stage);}
    if(!panel?.isConnected){panel=el("section",null,"task-support-panel");panel.setAttribute("aria-label",snapshot.check?"独立检查作答":"工作区中的知点帮助");host.append(panel);}
    if(panel.parentElement!==host)host.append(panel);
    if(source.parentElement!==panel){
      const bar=el('header',null,'task-support-heading');bar.append(el('strong',snapshot.check?'独立检查':snapshot.unitType==='quiz'&&!questionCard?'知点 · 本次检测的整体帮助':'知点'));
      if(snapshot.unitType==='quiz'&&questionCard&&!snapshot.check){const target=el('button','查看第 '+(cards.indexOf(questionCard)+1)+' 题');target.type='button';target.onclick=()=>questionCard.scrollIntoView({block:'start',behavior:'instant'});bar.append(target);}
      if(snapshot.unitType==='knowledge'&&!snapshot.check){
        const toggle=el('button',focusHelp?'放大课件':'课件小窗');toggle.type='button';toggle.dataset.supportFocusToggle='';toggle.title='在完整课件和缩放小窗之间切换';
        toggle.setAttribute('aria-pressed',String(focusHelp));toggle.onclick=()=>setFocusHelp(!focusHelp);bar.append(toggle);
      }
      panel.replaceChildren(bar,source);
    }panel.hidden=false;
    host.classList.toggle('task-support-workspace',snapshot.unitType==='knowledge'&&!snapshot.check);
    host.classList.toggle('support-focus-help',snapshot.unitType==='knowledge'&&!snapshot.check&&focusHelp);
    requestAnimationFrame(fitMini);
    if(snapshot.offer)global.KnowledgeAssistant.observeSupportOffer(source.querySelector('.knowledge-proactive-inline-offer'),snapshot.offer);
  }
  function captureScroll(root){
    const positions=[];
    for(let node=root?.parentElement;node;node=node.parentElement)if(node.scrollHeight>node.clientHeight||node.scrollTop)positions.push([node,node.scrollTop,node.scrollLeft]);
    return ()=>{for(const [node,top,left]of positions)if(node.isConnected){node.scrollTop=top;node.scrollLeft=left;}};
  }
  function sync(next){
    next={...next,check:next.check||(next.supportCycle?.status==="awaiting_check"?{id:next.supportCycle.check.id}:null)};
    const nextOwner=next.ownerKey?`${next.ownerKey}:${next.learningGeneration??next.generation??0}:${next.runId||''}`:'';
    const ownerChanged=nextOwner!==owner;
    const sameTask=!ownerChanged&&snapshot?.unitId===next.unitId&&snapshot?.sceneType===next.sceneType;
    if(ownerChanged){clear();disclosureState.clear();owner=nextOwner;drafts.clear();settledQuestions.clear();exposed.clear();replyContext="";selectedQuestion='';
      try{const saved=JSON.parse(localStorage.getItem(draftStorageKey())||'{}'),entries=Array.isArray(saved)?saved:saved.drafts;if(Array.isArray(entries))for(const [key,value] of entries.slice(-60))if(typeof key==='string'&&typeof value==='string')drafts.set(key,value.slice(0,2000));if(Array.isArray(saved.settledQuestions))for(const [id,value] of saved.settledQuestions)if(typeof id==='string'&&typeof value==='string')settledQuestions.set(id,value);if(typeof saved.replyContext==='string')replyContext=saved.replyContext;if(replyContext===contextKey(next)&&typeof saved.selectedQuestion==='string')selectedQuestion=saved.selectedQuestion;}catch{}
    }
    if(!ownerChanged&&snapshot&&snapshot.unitId!==next.unitId)selectedQuestion='';
    snapshot=next;
    if(next.unitType==="quiz")quizReview(next);
    const handles=next.signedIn&&next.active&&next.taskReady!==false&&(next.unitType==="knowledge"||(next.unitType==="quiz"&&next.quizSubmitted&&Boolean(next.offer||next.prompt||next.check||next.feedback||next.muted||hasConversation(next)||replyContext===contextKey(next))))&&!next.locked&&next.view.placement==="inline"&&next.view.modality==="tip";
    if(!handles){clear();lastQuizSupport="";return false;}
    const hasHelp=next.offer||next.prompt||next.returnScene||next.check||next.feedback||next.muted||global.SupportCycleUI?.active(next.supportCycle)||global.SupportCycleUI?.manualOpen(next)||hasConversation(next);
    if(next.unitType==='knowledge'&&!hasHelp){clear();return true;}
    let locateQuiz=false;
    if(next.unitType==='quiz'){
      const helpKey=`${next.unitId}:${next.offer?.decisionId||next.check?.id||''}`;
      if((helpKey!==lastQuizSupport||!panel?.isConnected) && (next.offer||next.check||next.prompt?.restored&&next.taskMessages?.some(m=>m.role==='user'))){lastQuizSupport=helpKey;locateQuiz=true;global.LearningWorkspace?.showTask?.();}
    }
    // Keep the actual courseware iframe in place. Moving or cloning it reloads
    // games and loses in-progress interactions. CSS supplies the small window.
    const helpKey=next.supportCycle?.id||next.offer?.id||next.prompt?.id||next.scopeKey;
    if(helpKey!==workspaceHelpKey){workspaceHelpKey=helpKey;focusHelp=false;}
    const nextFrame=null;
    const nextKey=JSON.stringify([owner,next.scopeKey,next.sceneType,next.view,next.offer,next.prompt,next.returnScene,next.check,next.checkSelection,next.feedback,next.checkHistory,next.muted,next.busy,next.reply,next.taskMessages,next.taskError,next.supportCycle,next.policyState?.lifecycle,next.supportBusy,next.pilotRevision,global.SupportCycleUI?.deferInquiry(next.supportCycle),global.SupportCycleUI?.manualOpen(next)]);
    if(nextFrame!==frame){message("cq:task-clear");frameBusy=false;locateRequested=false;frameMounted=false;frame=nextFrame;channel=crypto.randomUUID();key="";unavailable=false;visibility=null;clearTimeout(exposureTimer);exposureTimer=null;}
    let restoreScroll=null;
    if(nextKey!==key){
      restoreScroll=sameTask?captureScroll(source):null;
      const previousHistory=source?.querySelector('.task-conversation-scroll');
      const historyTop=previousHistory?.scrollTop||0,replyId=`${next.reply?.id||''}:${next.busy?'streaming':'complete'}`,newReply=previousHistory?.dataset.replyId!==replyId;
      const focused=source?.contains(document.activeElement)?document.activeElement:null;
      const supportChoice=focused?.dataset.supportChoice;
      const selection=focused?.dataset.taskDraftKey?{key:focused.dataset.taskDraftKey,start:focused.selectionStart,end:focused.selectionEnd}:null;
      clearTimeout(exposureTimer);exposureTimer=null;
      key=nextKey;source=el("div",null,"task-support-content");source.append(global.KnowledgeAssistant.createSupportContent());
      if(next.check){message("cq:task-clear");source.prepend(el("p","独立检查中，提示和对话帮助已暂停。","task-assessment-note"));}
      else {
        appendConversation(source,next);
      }
      const history=source.querySelector('.task-conversation-scroll');if(history){history.dataset.replyId=replyId;requestAnimationFrame(()=>{if(history.isConnected){history.scrollTop=newReply?0:historyTop;/* Keep page scroll stable; update only the conversation scroll. */}});}
      if(selection)requestAnimationFrame(()=>{const field=[...source.querySelectorAll('[data-task-draft-key]')].find(n=>n.dataset.taskDraftKey===selection.key);if(field?.isConnected){field.focus({preventScroll:true});field.setSelectionRange(selection.start,selection.end);}});
      if(supportChoice)requestAnimationFrame(()=>source?.querySelector(`[data-support-choice="${CSS.escape(supportChoice)}"]`)?.focus({preventScroll:true}));
    }
    if(frame&&!next.check&&!unavailable){
      if(!frameMounted)showPanel();
      deliver();
    }else showPanel();
    if(restoreScroll)requestAnimationFrame(restoreScroll);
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
      else {if(snapshot?.offer?.id!==s.offer.id)return;exposed.add(id);global.KnowledgeAssistant.confirmTaskExposure(s.offer);}},1000);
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
        if(target.type==="submit"&&target.closest("form"))target.closest("form").dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));else target.click();
      }else if(m.kind==="submit"&&target.tagName==="FORM")target.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));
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
    if(frame?.isConnected&&!unavailable){locateRequested=!frameMounted;frame.scrollIntoView({block:'nearest'});message('cq:task-locate');return true;}
    if(panel?.isConnected){panel.tabIndex=-1;panel.scrollIntoView({block:'start',behavior:'instant'});panel.focus({preventScroll:true});return true;}
    const surface=document.querySelector('.learning-support-surface:not([hidden])');
    if(surface){surface.tabIndex=-1;surface.scrollIntoView({block:'nearest',behavior:'instant'});surface.focus({preventScroll:true});return true;}
    return false;
  }
  function returnToTask(){
    if(workspaceHost?.isConnected)setFocusHelp(false);
    if(frame?.isConnected&&!unavailable){frame.scrollIntoView({block:'nearest'});message('cq:task-return');return;}
    const pane=panel?.parentElement||document.querySelector('.multi-scene-scene-panel:not([hidden]),.multi-scene-slide-panel:not([hidden])');
    const task=pane?.querySelector('[data-knowledge-scene-stage],[data-resource-fullscreen-target]');
    if(task){global.KnowledgeAssistant.close?.();task.scrollIntoView({block:'nearest'});}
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
  function canLeaveUnit(target){if(!snapshot||snapshot.unitId===target||snapshot.unitType!=='quiz'||!hasUnfinishedDiscussion(snapshot))return true;const current=selectedQuestion||snapshot.replyQuestionId||snapshot.prompt?.questionId;if(!current||questionSettled(snapshot,current))return true;locate();return false;}
  global.TaskSupport=Object.freeze({canLeaveUnit,sync,clear,locate,returnToTask,visibleProbeId,appendConversation,hasConversation,canSwitchQuestion,captureScroll,
    openConversation(questionId=''){if(!snapshot||snapshot.locked||snapshot.check||!canSwitchQuestion(questionId))return false;selectedQuestion=questionId;replyContext=contextKey(snapshot);persistDrafts();key='';revision++;global.KnowledgeAssistant.refreshSupportSurface();return true;},
    leaveConversation,get selectedQuestion(){return selectedQuestion;},get conversationRevision(){return revision+(snapshot?.taskMessages?.length||0);},get interactionBusy(){return Boolean(frame?.isConnected&&frameBusy);}});
})(window);
