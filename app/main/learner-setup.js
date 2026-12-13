(function(global){
  'use strict';
  const C=global.LearnerPreferences;
  let dialog=null,pilot=null,record=null,answers=C.defaults(),step=0,busy=false,started=0,owner='',message='',mode='preferences',enabled=false,lastFocus=null,initialAnswersJson='';
  const drafts={};
  let configurationWindow=null,selectionSource='reviewed_choices',lastStep='',priorities=[],priorityNote='';
  let preparation=null,refreshing=null,routing=false,currentGeneration=null,posttestComplete=false;
  let continuing=null;
  const hasSavedPreferences=()=>Boolean(record&&record.configurationWindow?.kind!=='common_baseline'
    &&(configurationWindow?.kind!=='initial_configuration'||preparation?.rehearsal===true)
    &&(record.generation==null||record.generation===currentGeneration));
  let study=null;
  let orientation=null,orientationAnswers={};
  let configurationClock=null,configurationTimeQueue=Promise.resolve();
  let preferenceDraftKey='';
  const draftPrefix='learner-preference-draft-v1:';
  function currentDraftKey(){
    const participant=state.participant?.participantId;
    if(!participant||!state.authToken)return '';
    return draftPrefix+participant+':'+(study?.id||pilot?.enrollment?.id||'ordinary')+':'+currentGeneration+':'+(record?.revision||0)+':'+(configurationWindow?.kind||'preferences');
  }
  function savePreferenceDraft(){
    if(mode!=='preferences'||!dialog?.open||!enabled||!preferenceDraftKey||preferenceDraftKey!==currentDraftKey())return;
    try{localStorage.setItem(preferenceDraftKey,JSON.stringify({version:1,step,answers,priorities,priorityNote,selectionSource,elapsedMs:Math.max(0,Date.now()-started),updatedAt:new Date().toISOString()}));}catch{}
  }
  function restorePreferenceDraft(){
    preferenceDraftKey=currentDraftKey();if(!preferenceDraftKey)return;
    try{
      const saved=JSON.parse(localStorage.getItem(preferenceDraftKey)||'null');
      if(saved?.version!==1||!Number.isInteger(saved.step)||saved.step<0||saved.step>6)return;
      const restored=structuredClone(answers);
      for(const d of C.dimensions){
        const value=saved.answers?.[d.id];
        if(!value||!d.options.some(option=>option[0]===value.value)||experimental()&&d.id==='D5'&&value.value==='request'||typeof value.reason!=='string'||typeof value.note!=='string')return;
        if(value.reason&&!C.reasonsFor(d.id,value.reason).some(reason=>reason[0]===value.reason))return;
        restored[d.id]={value:value.value,reason:value.reason,note:value.note.slice(0,500)};
      }
      priorityNote=String(saved.priorityNote||'').slice(0,500);
      if(saved.priorities?.length)priorities=C.validatePriorities(saved.priorities,priorityNote,{draft:true});
      answers=restored;step=saved.step;selectionSource=saved.selectionSource==='defaults_button'?'defaults_button':'reviewed_choices';
      started=Date.now()-Math.min(86400000,Math.max(0,Number(saved.elapsedMs)||0));
    }catch{}
  }
  function applyData(d){study=d.study||null;posttestComplete=d.posttestComplete===true;currentGeneration=d.generation;record=d.record;enabled=d.enabled;pilot=d.pilot;configurationWindow=d.configurationWindow;preparation=d.preparation;global.ThreeArmStudyUI?.setRun(study);}
  async function refreshPreparation(){if(refreshing)return refreshing;const token=state.authToken;if(!token||global.ThreeArmStudyUI?.judgmentActive)return;refreshing=request().then(d=>{if(token===state.authToken){applyData(d);renderGuide();if(typeof renderBottomNextButton==='function')renderBottomNextButton();}return d;}).finally(()=>refreshing=null);return refreshing;}
  const ordinaryRequired=unit=>preparation?.required&&unit?.chapterId===preparation.chapterId;
  function afterPretest(unit){return unit?.assessmentPhase==='pre'&&(ordinaryRequired(unit)||(pilot?.enrollment?.studyDesign==='learner-configurable-20-v1'&&pilot.enrollment.status==='active'));}
  function afterPosttest(unit){return unit?.assessmentPhase==='post'&&(Boolean(study)||pilot?.enrollment?.studyDesign==='learner-configurable-20-v1'&&['active','finished'].includes(pilot.enrollment.status));}
  const posttestActionLabel=()=>study?.finalSurveyAt?'查看后续任务':pilot?.enrollment?.status==='finished'?'本轮已完成 · 查看记录':study&&!study.finalReviewAt?'下一步：回顾两阶段学习':'下一步：填写学习体验问卷';
  async function continueAfterPosttest(){await refreshPreparation();if(study){await global.ThreeArmStudyUI.openSurvey('final');return;}if(pilot?.enrollment)await openPilot(pilot);}
  const isReady=()=>pilot?.enrollment?.status==='active'?pilot.enrollment.stage==='ready':preparation?.stage==='ready';
  const pretestActionLabel=()=>continuing?'正在进入课程…':isReady()?'继续学习':pilot?.enrollment?.stage==='baseline'?'下一步：学习前问卷':'开始学习';
  const pretestStatusLabel=()=>pilot?.enrollment?.arm==='control'?'学习准备已完成':'学习方式已设置';
  async function resumePreparation(){if(routing)return;routing=true;try{await refreshPreparation();if(pilot?.enrollment?.status==='active'){await openPilot(pilot);return;}if(preparation?.required&&preparation.stage!=='ready'){if(preparation.stage==='entry'){await global.PilotStudyUI.open();}else if(preparation.stage==='pretest'){await goPretest();}else await open();}}catch(e){message=e.message;mode='entry-error';show();}finally{routing=false;}}
  function allowsUnit(unit,{silent=false}={}){
    if(global.LOCAL_REVIEW)return true;
    if(!global.StudyEntry&&global.ThreeArmStudyUI?.allowsUnit(unit,{silent})===false)return false;
    if(global.OperationGuide?.canPreview(unit)){if(!silent&&!global.OperationGuide.active&&!dialog?.open)resumePreparation();return true;}
    const resultPage=unit.assessmentPhase==='pre'&&pilot?.enrollment?.stage==='configuration';
    const allowed=!['entry','baseline'].includes(preparation?.stage)&&(!isPreparing(pilot?.enrollment)||resultPage)&&(pilot?.enrollment?.stage!=='pretest'||unit.id==='V14-C1-pre')&&!(ordinaryRequired(unit)&&preparation.stage!=='ready'&&unit.id!==preparation.chapterId+'-pre');
    if(!allowed&&!silent)resumePreparation();return allowed;
  }
  function logJourney(type,data={}){if(typeof trackLearningEvent==='function')trackLearningEvent(type,{...data,preferenceContract:C.version},false).catch(()=>{});}
  const experimental=()=>Boolean(study)||pilot?.enrollment?.arm==='configurable'&&pilot.enrollment.status==='active';
  const surveyContract=()=>pilot?.version?.configurationContract||C;
  const isPreparing=e=>e?.studyDesign==='learner-configurable-20-v1'&&e.status==='active'&&!['ready','pretest'].includes(e.stage);
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  function button(text,fn,primary=false){const b=el('button',text);b.type='button';b.className=primary?'learner-primary':'learner-secondary';b.onclick=async()=>{if(busy)return;message='';b.disabled=true;try{await fn();}catch(e){message=e.message;draw();}finally{b.disabled=false;}};return b;}
  async function request(body){const token=state.authToken;if(!token)throw new Error('请先登录');const r=await fetch('api/learning/learner-preferences',{method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const p=await r.json();if(token!==state.authToken)throw new Error('登录账号已变化，请重新打开');if(!r.ok||!p.ok)throw new Error(p.message||'暂未保存，请重试');return p.data;}
  function setPilot(p){pilot=p;if(p.enrollment)preparation=null;global.dispatchEvent(new CustomEvent('cq:pilot-enrollment',{detail:p}));
    renderGuide();
    // Preparing is resumed by explicit journey buttons; result pages never auto-close.
  }
  const hasUnsavedPreferenceEdits=()=>mode==='preferences'&&initialAnswersJson!==JSON.stringify([answers,priorities,priorityNote]);
  function handleCancel(event){
    event.preventDefault();
    const required=study&&!preparation?.rehearsal&&(!study.configuredAt||study.pendingConfiguration);
    if(required&&['fixed','preferences'].includes(mode))return;
    if(hasUnsavedPreferenceEdits()&&!window.confirm('当前有未保存的设置修改，确定要先关闭设置窗口吗？'))return;
    leave();
  }
  async function show(){if(!dialog){dialog=el('dialog');dialog.id='learner-setup';dialog.setAttribute('aria-labelledby','learner-setup-title');dialog.addEventListener('cancel',handleCancel);dialog.addEventListener('close',()=>{if(!dialog.open&&configurationClock?.shown)stopConfigurationTiming();});}
    const host=document.fullscreenElement||document.body;if(dialog.parentElement!==host)host.append(dialog);
    lastFocus=document.activeElement;draw();if(!dialog.open)dialog.showModal();global.Rehearsal?.trackStage(dialog,'settings');if(configurationClock&&['fixed','preferences'].includes(mode))configurationClock.shown=true;dialog.querySelector('h2')?.focus();}
  function leave(){savePreferenceDraft();dialog.close();if((preparation?.required&&preparation.stage!=='ready'||pilot?.enrollment?.status==='active'&&pilot.enrollment.stage!=='ready')&&typeof switchView==='function')switchView('home');lastFocus?.focus?.();}
  async function open(isCurrent=()=>true){message='';
    // Persist the unit currently on screen before asking the server for its edit
    // window; the previous quiz snapshot must not lock a newly opened lesson.
    if(typeof syncLearningSnapshot==='function'&&typeof currentView==='string'&&currentView==='learn')await syncLearningSnapshot('preferences_opened');
    if(!isCurrent())return;const d=await request();if(!isCurrent())return;applyData(d);
    if(preparation?.required&&preparation.stage==='entry'){await global.PilotStudyUI.open();return;}
    if(study&&preparation?.stage==='baseline'){dialog?.close();await global.ThreeArmStudyUI.openSurvey('baseline');return;}
    if(study&&preparation?.stage==='orientation'){
      dialog?.close();
      if(!await global.OperationGuide.open({required:true})||!isCurrent())return;
      const refreshed=await request();if(!isCurrent())return;applyData(refreshed);
      if(preparation?.stage==='orientation')return;
    }
    if(!global.LOCAL_REVIEW&&(preparation?.stage==='configuration'||pilot?.enrollment?.stage==='configuration')){
      dialog?.close();const toured=await global.OperationGuide?.open({required:true});if(!toured||!isCurrent())return;
    }
    if(study?.arm==='A'&&(global.LOCAL_REVIEW||preparation?.stage==='configuration')){
      mode='fixed';if(!isCurrent())return;show();await startConfigurationTiming(isCurrent);return;
    }
    if(preparation?.required&&preparation.stage==='pretest'){mode='pretest';show();return;}
    if(pilot?.enrollment?.studyDesign==='learner-configurable-20-v1'&&pilot.enrollment.status==='active'&&pilot.enrollment.stage==='baseline'){openPilot(pilot);return;}
    mode='preferences';answers=hasSavedPreferences()?structuredClone(record.answers):C.defaults();if(experimental()&&answers.D5.value==='request'){answers.D5={value:'ask',reason:'',note:''};}step=0;priorities=[...(record?.priorities||[])];priorityNote=record?.priorityNote||'';selectionSource='reviewed_choices';lastStep='';started=Date.now();restorePreferenceDraft();initialAnswersJson=JSON.stringify([answers,priorities,priorityNote]);if(!isCurrent())return;show();if(enabled)await startConfigurationTiming(isCurrent);}
  async function openPilot(p,isCurrent=()=>true){if(!isCurrent())return;pilot=p;message='';const e=p.enrollment;
    if(e.stage==='baseline'){mode='baseline';show();return;}
    if(e.stage==='configuration'){await open(isCurrent);return;}
    if(e.stage==='pretest'){mode='pretest';show();return;}
    const next=await request();if(!isCurrent())return;applyData(next);mode='study';show();}
  async function goPretest(){
    const token=state.authToken;
    dialog?.close();await ensureChapterLoaded('V14-C1');
    if(token!==state.authToken)return;
    switchView('learn');
    if(!selectUnit('V14-C1-pre'))throw new Error('暂未打开知识前测，请重试。');
    renderGuide();
  }
  async function continueAfterPretest(){
    if(continuing)return continuing;
    const origin={token:state.authToken,unit:currentUnitId,view:currentView,generation:currentGeneration};
    const isCurrent=()=>origin.token===state.authToken&&(origin.unit===currentUnitId||origin.unit==='V14-C1-pre'&&currentUnitId==='GH-01-K01')&&origin.view===currentView&&(origin.generation===null||origin.generation===currentGeneration);
    let status=document.getElementById('pretest-continue-status');
    if(!status){status=el('p');status.id='pretest-continue-status';status.setAttribute('role','status');document.querySelector('#lesson-player')?.prepend(status);}
    status.textContent='正在准备下一步，请稍候…';
    const buttons=[...document.querySelectorAll('[data-quiz-path-action="pilot-next"]')];
    for(const b of buttons){b.disabled=true;b.setAttribute('aria-busy','true');}
    logJourney('pilot_pretest_continue');
    continuing=(async()=>{try{
      await global.PilotStudyUI?.reload?.();if(!isCurrent())return;
      await refreshPreparation();if(!isCurrent())return;
      if(isReady())await beginLearning(isCurrent);
      else if(pilot?.enrollment?.studyDesign==='learner-configurable-20-v1'&&pilot.enrollment.status==='active')await openPilot(pilot,isCurrent);
      else await open(isCurrent);
      if(status.isConnected)status.textContent='';
    }catch(e){if(isCurrent()){status.textContent=`下一步暂未打开：${e.message||'请求失败'}。请再次点击下一步重试。`;status.setAttribute('role','alert');}}
    finally{continuing=null;for(const b of buttons){b.disabled=false;b.removeAttribute('aria-busy');}if(typeof renderBottomNextButton==='function')renderBottomNextButton();}})();
    return continuing;
  }
  async function startAfterPretest(unit) {
    const session=learningSession();
    await refreshPreparation();
    if(learningSessionIsCurrent(session) && currentUnitId===unit.id && afterPretest(unit) && !isReady()){
      await continueAfterPretest();
    }
  }
  async function beginLearning(isCurrent=()=>true){if(!isCurrent())return;dialog?.close();switchView('learn');await ensureChapterLoaded('V14-C1',{showLoading:false});if(!isCurrent())return;
    const preparedPath=typeof ensureAgenticPath==='function'?ensureAgenticPath():null;
    if(isReady()&&preparedPath?.pendingPlan?.unitId==='V14-C1-pre'){
      preparedPath.pendingPlan=null;preparedPath.pendingAt='';saveState();
    }
    if(isReady()&&currentUnitId==='GH-01-K01')agenticUnlockUnit('GH-01-K01','pilot_ready');
    if(typeof currentUnitId==='string'&&currentUnitId==='V14-C1-pre'){
      const path=typeof ensureAgenticPath==='function'?ensureAgenticPath():null;
      if(path?.pendingPlan?.phase==='pre_knowledge_selection'){
        if(pilot?.enrollment?.status==='active'||preparation?.required){const action=path.pendingPlan.actions.find(a=>a.type==='select_knowledge');for(const c of action?.knowledgeChoices||[])c.checked=true;await agenticApplyDecision('select_knowledge');await syncLearningSnapshot('pilot_learning_started');return;}
        global.LearningWorkspace?.showCoach();return;}
      if(typeof agenticOpenUnit==='function'){const chapter=getChapter('V14-C1'),target=chapter?.units?.find(u=>u.id!=='V14-C1-pre'&&!['retention','transfer'].includes(u.assessmentPhase)&&!(state.completed||[]).includes(u.id));if(target){agenticUnlockUnit(target.id,'pilot_ready');await agenticOpenUnit(target.id,{source:'pilot_ready'});}}
    }await syncLearningSnapshot('pilot_learning_started');renderGuide();}
  function syncEntrances(){const unit=typeof getUnit==='function'&&typeof currentUnitId==='string'?getUnit(currentUnitId):null;
    const pre=unit?.assessmentPhase==='pre',joined=Boolean(pilot?.enrollment||study||global.StudyEntry);
    for(const selector of ['#pilot-entry-button','#home-pilot-entry']){const node=document.querySelector(selector);if(node)node.hidden=selector==='#home-pilot-entry'&&global.StudyEntry?false:joined||(pre&&selector==='#pilot-entry-button');}
    for(const selector of ['#learner-preferences-button','.proactive-hud-toggle-btn']){const node=document.querySelector(selector);if(node)node.hidden=Boolean(study||global.StudyEntry)||pre;}
    const accountPrefs=document.getElementById('account-learning-preferences');
    accountPrefs.hidden=!state.authToken;
    const prefs=document.getElementById('learner-preferences-button');if(prefs){prefs.textContent=hasSavedPreferences()?'学习偏好 · 已设置':'学习偏好';prefs.dataset.configured=String(hasSavedPreferences());}
    const status=document.getElementById('account-pilot-status');if(status){status.hidden=!joined;status.textContent=study?'问卷与后续任务':pilot?.version?.useMode==='internal_rehearsal'?'本次演练与问卷':'本次预试与问卷';if(study)status.onclick=()=>{if(typeof setUserMenuOpen==='function')setUserMenuOpen(false);global.ThreeArmStudyUI.openTasks();};}
  }
  function renderGuide(){
    syncEntrances();
    let guide=document.getElementById('pilot-learning-guide');const host=document.querySelector('.player-top');if(!host)return;
    if(!guide){guide=el('section');guide.id='pilot-learning-guide';guide.className='pilot-learning-guide';guide.setAttribute('aria-label','本次学习步骤');host.after(guide);}
    const e=pilot?.enrollment,unit=typeof getUnit==='function'?getUnit():null;
    // The lesson already has a path, current title and one next-step action.
    // Keep the journey overview out of every courseware and assessment surface.
    guide.hidden=Boolean(unit)||((!e||e.studyDesign!=='learner-configurable-20-v1')&&!preparation?.required);
    if(guide.hidden){guide.replaceChildren();return;}
    if(preparation?.required){guide.replaceChildren();const done=(state.submittedQuizzes||[]).includes(preparation.chapterId+'-pre');const current=preparation.stage==='ready'?2:done?1:0;
      const steps=el('ol');steps.className='pilot-progress-steps';['知识前测','认识与准备知点','开始学习'].forEach((text,i)=>{const li=el('li',text);li.dataset.state=i<current?'done':i===current?'current':'pending';if(i===current)li.setAttribute('aria-current','step');steps.append(li);});guide.append(steps);
      const row=el('div');row.className='pilot-guide-next';row.append(el('span',current===0?'独立完成前测，提交后进入知点操作练习。':current===1?'前测已完成。接下来练习如何和知点合作。':'知点会根据学习过程判断是否需要询问；你也可以主动提问。'));
      if(current===1)row.append(button('开始学习',continueAfterPretest,true));guide.append(row);return;
    }
    guide.replaceChildren();const post=(state.submittedQuizzes||[]).includes('V14-C1-post');
    const preResult=typeof currentUnitId==='string'&&currentUnitId==='V14-C1-pre'&&(state.submittedQuizzes||[]).includes(currentUnitId);
    const current=e.status!=='active'?5:e.stage==='baseline'?0:e.stage==='pretest'?1:e.stage==='configuration'||preResult?2:post?4:3;
    const labels=['学习前问卷','知识前测','学习方式准备','六个知识点与后测','学习体验问卷','本轮完成'];
    const steps=el('ol');steps.className='pilot-progress-steps';labels.forEach((name,i)=>{const item=el('li',name);item.dataset.state=i<current?'done':i===current?'current':'pending';if(i===current)item.setAttribute('aria-current','step');steps.append(item);});guide.append(steps);
    const row=el('div');row.className='pilot-guide-next';row.append(el('span',current===1?'先独立完成前测。遇到还没学过的内容，可以选择“我不会”。':current===3?'先看讲解，再做互动。提交本节检测后进入下一课。':current===4?'后测已完成，接下来填写本次学习体验。':current===5?'本轮记录已保存。延迟任务请按研究人员安排返回。':'按顺序准备，每一步都会保存。'));
    if(current!==3&&current!==5)row.append(button(current===1?'进入知识前测':'继续当前步骤',()=>current===1?goPretest():openPilot(pilot),true));
    if(current===3&&e.arm==='configurable'&&typeof currentUnitId==='string'&&currentUnitId.endsWith('-formative')&&(state.submittedQuizzes||[]).includes(currentUnitId))row.append(button('调整下一节的帮助方式',async()=>{await syncLearningSnapshot('configuration_boundary');await open();}));
    guide.append(row);
  }
  function radioGroup(parent,name,choices,value,onChange){const f=el('fieldset');f.className='learner-options';f.dataset.group=name;f.setAttribute('aria-label',name==='D4-placement'?'显示位置':name==='D4-format'?'帮助正文':C.dimensions.find(d=>d.id===name)?.title||name);for(const [v,title,detail] of choices){const label=el('label'),i=el('input');i.type='radio';i.name=name;i.value=v;i.checked=value===v;i.onchange=()=>{onChange(v);for(const row of f.children)row.classList.toggle('selected',row.contains(i));};label.className=i.checked?'selected':'';const text=el('span');text.append(el('strong',title));if(detail)text.append(el('small',detail));label.append(i,text);f.append(label);}parent.append(f);return f;}
  function firstMissingReason(){
    return C.dimensions.findIndex(d=>!C.reasonComplete(answers[d.id],d));
  }
  function syncPreferenceStep(){
    const next=dialog.querySelector('[data-preference-next]');
    if(next)next.disabled=step<6?!C.reasonComplete(answers[C.dimensions[step].id],C.dimensions[step])
      :firstMissingReason()>=0||!priorities.length||priorities.includes('other')&&!priorityNote.trim();
    C.dimensions.forEach((d,index)=>{
      const tab=dialog.querySelectorAll('.learner-steps button')[index];
      if(tab)tab.dataset.complete=String(C.reasonComplete(answers[d.id],d));
    });
    savePreferenceDraft();
  }
  function drawPreferenceReason(parent,dimension,answer){
    const section=el('div');section.className='learner-preference-reason';
    const label=el('label','为什么这样选？请选一个最接近的理由');
    const select=el('select');select.name='preference-reason';select.required=true;
    const choices=C.reasonsFor(dimension.id,answer.reason).filter(([id])=>!['reviewed_choice','decline'].includes(id));
    for(const [value,text] of [['','请选择理由'],...choices]){
      const option=el('option',text);option.value=value;select.append(option);
    }
    select.value=choices.some(([id])=>id===answer.reason)?answer.reason:'';
    const textLabel=el('label','用自己的话说说为什么这样选');
    const note=el('textarea');note.name='preference-note';note.maxLength=500;note.rows=2;note.value=answer.note;
    textLabel.hidden=answer.reason!=='other';note.required=!textLabel.hidden;
    select.onchange=()=>{
      answer.reason=select.value;textLabel.hidden=answer.reason!=='other';note.required=!textLabel.hidden;
      answer.note=note.required?note.value:'';
      if(note.required)note.focus();
      syncPreferenceStep();
    };
    note.oninput=()=>{answer.note=note.value;syncPreferenceStep();};
    label.append(select);textLabel.append(note);section.append(label,textLabel);parent.append(section);
  }
  function survey(parent,kind){const data=drafts[kind]||{};drafts[kind]=data;const p=el('p',kind==='final'&&surveyContract().instrument?surveyContract().instrument.instructions:'1＝完全不同意，5＝完全同意；也可以选择不愿回答。');parent.append(p);
    for(const [key,title] of surveyContract().surveys[kind]){const f=el('fieldset');f.className='learner-survey-row';f.append(el('legend',title));radioGroup(f,kind+'-'+key,[...Array.from({length:5},(_,n)=>[String(n+1),String(n+1)]),['skip','不愿回答']],data[key]===null?'skip':String(data[key]||''),v=>data[key]=v==='skip'?null:Number(v));parent.append(f);}return data;}
  function validSurvey(kind){return surveyContract().surveys[kind].every(([k])=>Object.hasOwn(drafts[kind]||{},k));}
  function header(title,kicker,closeLabel='稍后继续'){const h=el('header');h.className='learner-setup-header';const t=el('div');if(kicker)t.append(el('span',kicker));const titleNode=el('h2',title);titleNode.id='learner-setup-title';titleNode.tabIndex=-1;t.append(titleNode);h.append(t,button(closeLabel,mode==='saved-settings'?()=>dialog.close():leave));dialog.append(h);}
  function pulseConfiguration(action,clock=configurationClock){
    if(!clock||clock.token!==state.authToken||action==='open'&&clock.saving)return Promise.resolve();
    clock.pending=true;
    const job=configurationTimeQueue.catch(()=>{}).then(async()=>{
      if(clock.token!==state.authToken)return;
      const data=await global.ThreeArmStudyUI.request('configuration-time',{action,sessionId:clock.sessionId},{attempts:1});
      if(clock.token===state.authToken&&study?.id===clock.runId&&data.run&&(action!=='open'||configurationClock===clock)){study=data.run;global.ThreeArmStudyUI.setRun(study);}
    }).finally(()=>{clock.pending=false;});configurationTimeQueue=job;return job;
  }
  async function startConfigurationTiming(isCurrent=()=>true){
    if(!['exclude_configuration_ui_v1','include_configuration_with_separate_component_log_r31'].includes(study?.configurationTimingPolicy)||!dialog?.open||!['fixed','preferences'].includes(mode)||!isCurrent())return;
    if(configurationClock)stopConfigurationTiming();
    const clock={sessionId:crypto.randomUUID(),token:state.authToken,runId:study.id,timer:null,pending:false,shown:true,saving:false};configurationClock=clock;
    if(!document.hidden)await pulseConfiguration('open',clock);
    if(configurationClock!==clock||clock.token!==state.authToken)return;
    if(!isCurrent()||!dialog?.open){stopConfigurationTiming();return;}
    clock.timer=setInterval(()=>{if(dialog?.open&&!document.hidden&&!clock.pending&&!clock.saving)pulseConfiguration('open',clock).catch(()=>{});},5000);
  }
  function stopConfigurationTiming(completed=false){
    const clock=configurationClock;if(!clock)return;configurationClock=null;clearInterval(clock.timer);
    if(!completed)pulseConfiguration('pause',clock).catch(()=>{});
  }
  async function saveConfiguration(save){
    const clock=configurationClock,token=state.authToken;if(clock)clock.saving=true;
    const job=configurationTimeQueue.catch(()=>{}).then(async()=>{
      if(token!==state.authToken||clock&&configurationClock!==clock)throw new Error('设置页已变化，请重新打开后确认。');
      const result=await save();stopConfigurationTiming(true);return result;
    });configurationTimeQueue=job;
    try{return await job;}finally{if(configurationClock===clock&&clock)clock.saving=false;}
  }
  document.addEventListener('visibilitychange',()=>{if(configurationClock?.shown&&dialog?.open)pulseConfiguration(document.hidden?'pause':'open').catch(()=>{});});
  global.addEventListener('pagehide',()=>{
    const clock=configurationClock;if(!clock||clock.token!==state.authToken)return;clearInterval(clock.timer);
    fetch('api/study/configuration-time',{method:'POST',headers:{Authorization:`Bearer ${clock.token}`,'Content-Type':'application/json'},body:JSON.stringify({action:'pause',sessionId:clock.sessionId}),keepalive:true}).catch(()=>{});
  });
  function settingsOverview(parent,values){
    const list=el('div');list.className='learner-settings-overview';
    const behavior=C.behaviorSummary(values);
    for(const d of C.dimensions){const row=el('section');row.dataset.dimension=d.id;row.append(el('h3',d.short),el('strong',d.options.find(o=>o[0]===values?.[d.id]?.value)?.[1]||'未记录'),el('p',behavior.find(([id])=>id===d.id)?.[1]||''));list.append(row);}parent.append(list);
  }
  function drawOrientation(){
    header('知点操作练习','学习准备');
    const body=el('div');body.className='learner-setup-body';
    const next=button('继续设置',async()=>{
      const data=await global.ThreeArmStudyUI.request('orientation',{answers:orientationAnswers});
      global.ThreeArmStudyUI.setRun(data.run);await open();
    },true);
    next.disabled=!Object.keys(orientationAnswers).length;
    body.append(global.OperationGuide.sandbox({items:orientation?.items,ruleItem:orientation?.ruleItem,ruleAnswer:orientationAnswers[orientation?.ruleItem?.id],onComplete:values=>{orientationAnswers=values;next.disabled=false;}}));
    dialog.append(body,next);
  }
  function draw(){if(!dialog)return;dialog.dataset.mode=mode;dialog.replaceChildren();
    if(mode==='orientation'){drawOrientation();
    }else if(mode==='saved-settings'){
      header('知点的帮助设置','','返回学习');
      const body=el('div');body.className='learner-setup-body';
      if(message)body.append(el('p',message));
      else if(record||study?.arm==='A')settingsOverview(body,record?.answers||C.defaults());
      else body.append(el('p','完成前测和学习准备后，可以在这里查看本次设置。'));
      dialog.append(body);
      if(enabled&&hasSavedPreferences())dialog.append(button('调整设置',()=>open()));
    }else if(mode==='fixed'){
      header(C.fixedTitle,'学习准备');const body=el('div');body.className='learner-setup-body';
      body.append(el('p',C.fixedBody));
      settingsOverview(body,record?.answers||C.defaults());body.append(el('p','需要帮助时仍可主动提问；每次帮助仍可拒绝或结束。'));dialog.append(body);
      const footer=el('footer');footer.className='learner-setup-footer';footer.append(button('我已了解，开始学习',async()=>{await saveConfiguration(()=>global.ThreeArmStudyUI.request('confirm-defaults',{}));await refreshPreparation();await KnowledgeAssistant.reloadLearnerPolicy();await beginLearning();},true));dialog.append(footer);
    }else if(mode==='entry-error'){header('暂时无法读取学习步骤','学习准备');dialog.append(el('p','请检查网络后重试，已保存的作答不会丢失。'),button('重试',resumePreparation,true));
    }else if(mode==='baseline'){
      header('学习前，先了解一下你','学习预试 · 开始前');const body=el('div');body.className='learner-setup-body';body.append(el('p','没有正确或错误的答案。接下来先完成知识前测，再准备本次学习方式。'));survey(body,'baseline');dialog.append(body);
      dialog.append(button('保存并继续',async()=>{if(!validSurvey('baseline'))throw new Error('请逐项作答或选择不愿回答');const p=await KnowledgeAssistant.pilotRequest('/action',{action:'baseline',survey:drafts.baseline});pilot=p;await global.PilotStudyUI?.reload?.();await KnowledgeAssistant.reloadLearnerPolicy();if(p.enrollment.stage==='pretest')await goPretest();else await openPilot(p);},true));
    }else if(mode==='pretest'){
      header('先完成知识前测','学习准备');dialog.append(el('p','请独立作答，不会的题可以选择“我不会”。提交后进入知点操作练习。'),button('进入知识前测',goPretest,true));
    }else if(mode==='study'){
      const e=pilot.enrollment;header(e.status==='active'?(posttestComplete?'最后一步：填写学习体验':'本次学习已准备好'):'本次预试记录','学习预试');const body=el('div');body.className='learner-setup-body';
      body.append(el('p',`参与编号 ${e.participantCode}`),el('p',e.arm==='control'?'本次学习中，知点不会主动出现。课件、练习和知点提问入口照常使用。':'你的六项学习偏好已保存。知点会按设置判断是否提供帮助，你可以拒绝或暂停。'));
      if(e.status==='active'){
        if(!posttestComplete){body.append(button('开始学习',beginLearning,true));
        if(e.arm==='configurable')body.append(button('查看或修改学习偏好',open));}
        if(posttestComplete){
        const details=el('details');details.open=true;details.append(el('summary','填写本次学习体验'));survey(details,'final');if(e.arm==='configurable'){details.append(el('h3','关于学习偏好设置'));survey(details,'configuration');}
        const note=el('textarea');note.rows=3;note.maxLength=1200;note.setAttribute('aria-label','本次学习建议');note.placeholder='哪次帮助或设置最让你意外？还有什么需要改进？（选填）';details.append(note);
        details.append(button('保存问卷并结束本轮预试',async()=>{if(!validSurvey('final')||(e.arm==='configurable'&&!validSurvey('configuration')))throw new Error('请逐项作答或选择不愿回答');pilot=await KnowledgeAssistant.pilotRequest('/action',{action:'finish',survey:drafts.final,configuration:drafts.configuration,note:note.value});await global.PilotStudyUI?.reload?.();await KnowledgeAssistant.reloadLearnerPolicy();draw();},true));body.append(details);
        }else body.append(el('p','完成本章后测后，这里会开放学习体验问卷。现在可以继续学习。'));
        body.append(el('p','可以关闭页面，之后从保存的位置继续。'));
      }else {body.append(el('p',e.status==='withdrawn'?'你已退出；研究回放默认不再导出你的记录。数据处理请求由研究负责人按同意书处理。':'问卷已经保存，谢谢参与。'));if(e.status==='finished'&&e.followupEndsAt)body.append(el('p','如果已安排后续任务，请在后测满 72 小时后打开“学习 → 本章路径 → 后续学习任务”。'+global.FollowupWindow.describe({researchEndsAt:e.followupEndsAt})));body.append(button('返回平台',leave));}dialog.append(body);
    }else{
      header(study?.arm==='A'?C.fixedTitle:enabled?'让帮助适合你的学习方式':'知点的帮助设置',study?.arm==='A'?'学习准备':study?C.adjustmentWindows:hasSavedPreferences()?'学习偏好 · 已设置':experimental()?'学习偏好 · 检测后可调整':'学习偏好');
      if(!enabled){const body=el('div');body.className='learner-setup-body';body.append(el('p',study?.arm==='A'?C.fixedBody:pilot?.enrollment?.arm==='control'?'本次学习由你主动提问，知点不会主动出现。':configurationWindow?.message||'这里可以查看已保存的帮助设置。'));if(record)settingsOverview(body,record.answers);dialog.append(body);
        dialog.append(button('返回学习',()=>dialog.close()));return;}
      const nav=el('nav');nav.setAttribute('aria-label','六项学习偏好');nav.className='learner-steps';C.dimensions.forEach((d,i)=>{const b=button(d.short,()=>{step=i;draw();});b.setAttribute('aria-current',step===i?'step':'false');if(answers[d.id].reason)b.dataset.complete='true';nav.append(b);});dialog.append(nav);
      const body=el('div');body.className='learner-setup-body';
      if(step<6){
        const d=C.dimensions[step],a=answers[d.id];
        if(lastStep!==d.id){lastStep=d.id;logJourney('configuration_step_viewed',{dimension:d.id,elapsedMs:Date.now()-started});}
        body.append(el('h3',d.title));
        const options=C.optionsFor(d.id,experimental()).map(option=>d.id==='D5'&&option[0]==='cue'
          ? [option[0],option[1],`直接展示「${C.dimensions[2].options.find(o=>o[0]===answers.D3.value)[1]}」。`] : option);
        radioGroup(body,d.id,options,a.value,v=>{
          logJourney('configuration_choice_changed',{dimension:d.id,from:a.value,to:v});
          a.value=v;a.reason='';a.note='';
          body.querySelector('.learner-preference-reason')?.remove();
          drawPreferenceReason(body,d,a);syncPreferenceStep();
        });
        drawPreferenceReason(body,d,a);
      }else{
        body.append(el('h3','核对设置，再选 1 至 2 项学习目标'));
        const effects=Object.fromEntries(C.behaviorSummary(answers));
        for(const d of C.dimensions){
          const row=el('div');row.className='learner-review-row';const a=answers[d.id];row.dataset.dimension=d.id;
          row.append(el('strong',d.short),el('span',d.options.find(o=>o[0]===a.value)?.[1]),button('修改'+d.short,()=>{step=C.dimensions.indexOf(d);draw();}));
          const effect=el('p',effects[d.id]);effect.className='learner-review-effect';row.append(effect);
          if(a.reason!=='default'){
            const reason=el('small',C.reasonComplete(a,d)?a.note||C.reasonLabel(d.id,a.reason):'请补充选择理由');
            reason.className='learner-review-reason';row.append(reason);
          }
          body.append(row);
        }
        const group=el('fieldset');group.className='learner-priorities';
        group.append(el('legend','这套设置最想帮你做到什么？请选择 1 至 2 项'));
        for(const [id,label] of C.priorities){
          const chip=el('label'),input=el('input');input.type='checkbox';input.value=id;input.checked=priorities.includes(id);
          input.onchange=()=>{
            priorities=input.checked?[...priorities,id]:priorities.filter(value=>value!==id);
            for(const item of group.querySelectorAll('input'))item.disabled=priorities.length===2&&!item.checked;
            targetLabel.hidden=!priorities.includes('other');
            if(!targetLabel.hidden&&id==='other')targetNote.focus();
            syncPreferenceStep();
          };
          input.disabled=priorities.length===2&&!input.checked;
          chip.append(input,el('span',label));group.append(chip);
        }
        const targetLabel=el('label','我希望这套设置能帮我……');
        targetLabel.className='learner-priority-note';targetLabel.hidden=!priorities.includes('other');
        const targetNote=el('textarea');targetNote.name='priority-note';targetNote.rows=2;targetNote.maxLength=500;targetNote.value=priorityNote;
        targetNote.oninput=()=>{priorityNote=targetNote.value;syncPreferenceStep();};
        targetLabel.append(targetNote);body.append(group,targetLabel);
      }
      dialog.append(body);const footer=el('footer');footer.className='learner-setup-footer';
      if(step===6){const limits=el('p','输入、拖动和独立测验时，知点会保持安静。');limits.className='learner-review-limits';body.append(limits);}
      if(step<6)footer.append(button('先使用全部默认设置',()=>{logJourney('configuration_defaults_chosen');answers=C.defaults();for(const a of Object.values(answers))a.reason='default';selectionSource='defaults_button';priorities=[];priorityNote='';step=6;draw();}));
      if(step>0)footer.append(button('上一步',()=>{step--;draw();}));
      const saveButton=button(step<5?'下一项':step===5?'核对选择':study?.pendingConfiguration?.stage==='final'?'保存并进入问卷':hasSavedPreferences()?'保存修改并返回学习':'保存并开始学习',async()=>{
        if(step<6){
          if(!C.reasonComplete(answers[C.dimensions[step].id],C.dimensions[step]))return;
          step++;
          if(step===6&&firstMissingReason()>=0){step=firstMissingReason();message='还有一项需要说明选择理由。';}
          draw();return;
        }
        C.validatePriorities(priorities,priorityNote);C.validate(answers,{experimental:experimental(),studentChoice:true});
        busy=true;try{const reviewStage=study?.pendingConfiguration?.stage,calibrating=configurationWindow?.kind==='first_lesson_calibration';const savedKey=preferenceDraftKey;const result=await saveConfiguration(()=>request({answers,priorities,priorityNote:priorities.includes('other')?priorityNote:'',expectedRevision:record?.revision||0,elapsedMs:Date.now()-started,selectionSource}));try{localStorage.removeItem(savedKey);}catch{}preferenceDraftKey='';applyData(result);dialog.close();await global.PilotStudyUI?.reload?.();await KnowledgeAssistant.reloadLearnerPolicy();KnowledgeAssistant.refreshSupportSurface();if(calibrating && currentUnitId==='GH-01-K01-formative')selectUnit('GH-01-K02');
        else if(!reviewStage)await beginLearning();
        await global.ThreeArmStudyUI?.resumeAfterConfiguration(reviewStage);}finally{busy=false;}},true);
      saveButton.dataset.preferenceNext='';footer.append(saveButton);dialog.append(footer);syncPreferenceStep();
    }
    if(mode==='study'&&['active','finished'].includes(pilot?.enrollment?.status)){
      const handling=el('details');handling.append(el('summary','联系研究人员处理参与或数据问题'),el('p','如需正式退出研究或处理已提交数据，请说明请求。'));
      const text=el('textarea');text.rows=2;text.maxLength=500;text.setAttribute('aria-label','数据处理请求');handling.append(text,button('提交处理请求',async()=>{await KnowledgeAssistant.pilotRequest('/action',{action:'data_request',dataRequest:text.value});message='请求已记录，等待研究人员处理。已有学习记录未被自动排除。';draw();}));dialog.append(handling);
    }
    const status=el('p',message);status.className='learner-error';status.setAttribute('role','alert');dialog.append(status);
    savePreferenceDraft();dialog.scrollTop=0;if(message)status.scrollIntoView({block:'nearest'});
  }
  global.LearnerSetup={refreshPreparation,open,openPilot,setPilot,renderGuide,startAfterPretest,continueAfterPretest,continueAfterPosttest,allowsUnit,afterPretest,afterPosttest,pretestActionLabel,posttestActionLabel,pretestStatusLabel,resumePreparation,get preparation(){return preparation;},get enrollment(){return pilot?.enrollment;}};
  global.addEventListener('pagehide',savePreferenceDraft);
  global.addEventListener('cq:lesson-rendered',()=>{syncEntrances();renderGuide();});
  document.getElementById('account-learning-preferences').addEventListener('click',async()=>{
    if(typeof setUserMenuOpen==='function')setUserMenuOpen(false);
    const token=state.authToken;
    message='';
    try{const data=await request();if(token!==state.authToken)return;applyData(data);}
    catch(error){if(token!==state.authToken)return;message=error.message;}
    mode='saved-settings';show();
  });
  document.getElementById('learner-preferences-button')?.addEventListener('click',()=>open().catch(e=>{message=e.message;enabled=false;mode='preferences';show();}));
  global.addEventListener('cq:proactive-state',event=>{const s=event.detail;const key=s.signedIn?s.ownerKey+':'+s.generation:'';if(key!==owner){owner=key;record=null;pilot=null;preparation=null;dialog?.close();for(const k of Object.keys(drafts))delete drafts[k];if(key)refreshPreparation().then(()=>{if(typeof currentView==='string'&&currentView==='learn')allowsUnit(getUnit()||{});}).catch(()=>{});}
    renderGuide();
  });
})(window);
