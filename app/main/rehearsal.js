(function(global){
  'use strict';
  if(!global.LOCAL_REVIEW)return;
  const labels={A:'A · 固定配置',B:'B · 自主配置＋关联回顾',C:'C · 自主配置＋自行回顾'};
  const destinations=[
    ['baseline','学习前问卷'],['V14-C1-pre','数学前测'],['guide','操作指引'],['settings','帮助设置'],
    ['GH-01-K01','第一课 · 函数规则'],['GH-01-K02','第二课 · 坐标与图像'],['GH-01-K03','第三课 · 变化方向'],
    ['review-mid','中段回顾'],
    ['GH-02-K01','第四课 · 从数表观察趋近'],['GH-02-K02','第五课 · 左右极限'],['GH-02-K03','第六课 · 连续'],
    ['V14-C1-post','后测'],['review-final','最终回顾'],['final','当天体验问卷'],
    ['retention','随访 · 保持测验'],['transfer','随访 · 近迁移测验'],['regulation','随访 · 调节任务'],
    ['followup','随访 · 问卷'],['answers','统一答案反馈']
  ];
  const lessonIds=new Set(destinations.filter(([id])=>id.startsWith('GH-')).map(([id])=>id));
  const stages=new Map(destinations.flatMap(([id,label])=>lessonIds.has(id)
    ? [[id,label],[id+'-formative',id+' · 检测']] : [[id,label]]));
  let setStage=()=>{};
  const stageDialogs=new WeakSet();
  function trackStage(dialog,id){
    setStage(id);
    if(stageDialogs.has(dialog))return;
    stageDialogs.add(dialog);
    dialog.addEventListener('close',()=>{if(!dialog.open)setStage(currentView==='learn'?currentUnitId:'');});
  }
  const element=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
  async function enter(){
    const arm=global.StudyEntry?.arm||'B';
    const response=await fetch('api/rehearsal/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({arm,round:global.LOCAL_REVIEW_ROUND})});
    const payload=await response.json();if(!response.ok)throw new Error('审核体验暂未启动，请刷新。');
    // Let normal startup restore the learning state for the resolved account.
    // Bind the new round before publishing its token to background requests.
    state.participant=null;
    global.ThreeArmStudyUI.setRun(payload.participant.study);
    state.authToken=payload.token;
    sessionStorage.setItem(AUTH_TOKEN_KEY,payload.token);
    localStorage.setItem(LAST_PARTICIPANT_KEY,payload.participant.participantId);
  }
  async function go(destination){
    if(typeof currentView!=='undefined'&&currentView==='learn'&&typeof currentUnitId!=='undefined'&&currentUnitId===destination){
      const player=document.querySelector('#lesson-player');
      if(player?.childElementCount&&!player.querySelector('.loading-state,.course-load-error'))return;
      await ensureChapterLoaded(currentChapterId,{showLoading:false});
      if(!selectUnit(destination))throw new Error('暂未打开本节内容，请重试。');
      return;
    }
    for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
    const run=await global.ThreeArmStudyUI.request('rehearse',{destination});global.ThreeArmStudyUI.setRun(run);
    global.RegulationTransferUI?.reset();global.TaskSupport?.leaveConversation();
    if(typeof switchView==='function')switchView('learn');
    if(destination!=='regulation'){
      await global.LearnerSetup?.refreshPreparation();
      await global.KnowledgeAssistant?.reloadLearnerPolicy();
    }
    if(destination==='answers')return global.ThreeArmStudyUI.openFinalFeedback();
    if(destination==='guide')return global.OperationGuide.open({previewStudyTour:true});
    if(destination==='settings')return global.LearnerSetup.open();
    if(['baseline','final','followup'].includes(destination))return global.ThreeArmStudyUI.openSurvey(destination);
    if(destination.startsWith('review-'))return global.ThreeArmStudyUI.openReview();
    if(['retention','transfer'].includes(destination))return global.KnowledgeAssistant.openOutcomeStage(destination);
    if(destination==='regulation')return global.ThreeArmStudyUI.openJudgment();
    await ensureChapterLoaded('V14-C1',{showLoading:false});
    if(!selectUnit(destination))throw new Error('暂未打开本节内容，请重试。');
  }
  function install(){
    if(document.getElementById('rehearsal-toolbar'))return;
    const bar=element('section');bar.id='rehearsal-toolbar';bar.setAttribute('aria-label','教师全流程体验');
    const controls=element('div');controls.id='rehearsal-controls';
    controls.append(element('strong','教师体验'));
    const group=element('select');group.setAttribute('aria-label','体验组别');
    for(const [value,label]of Object.entries(labels)){const o=element('option',label);o.value=value;group.append(o);}group.value=global.StudyEntry.arm;
    group.onchange=()=>location.assign('?study='+group.value);
    const stage=element('select');stage.setAttribute('aria-label','体验环节');
    for(const [value,label]of stages){const o=element('option',label);o.value=value;stage.append(o);}
    const current=element('span');current.id='rehearsal-current-stage';current.setAttribute('aria-live','polite');
    const button=element('button','进入环节');button.id='rehearsal-enter';button.type='button';
    const status=element('span');status.setAttribute('role','status');
    let activeStage,statusTimer,pendingSelection=false;
    stage.addEventListener('change',()=>{pendingSelection=stage.value!==activeStage;});
    setStage=(id)=>{
      if(id===activeStage)return;
      clearTimeout(statusTimer);
      activeStage=id;
      if(!pendingSelection&&stages.has(id))stage.value=id;
      current.textContent='当前 · '+(stages.get(id)||'首页');
      status.textContent='';
    };
    setStage(currentView==='learn'?currentUnitId:'');
    global.addEventListener('cq:lesson-rendered',({detail})=>{
      if(detail.view==='learn'&&!document.querySelector('dialog[open]'))setStage(detail.unitId);
    });
    global.addEventListener('cq:view-changed',({detail})=>{
      if(!document.querySelector('dialog[open]'))setStage(detail.view==='learn'?currentUnitId:'');
    });
    button.onclick=async()=>{
      const destination=stage.value;
      pendingSelection=false;
      const from=activeStage||'';
      const lesson=from.replace(/-formative$/,'');
      const quiz=lesson+'-formative';
      const skip=lessonIds.has(lesson)&&destination!==from&&destination!==quiz&&destination!==lesson
        &&!state.submittedQuizzes?.includes(quiz);
      clearTimeout(statusTimer);
      button.disabled=true;status.textContent='';
      try{
        await go(destination);
        setStage(destination);
        if(skip){
          status.textContent='预演跳关：已略过上一节小测（正式实验需提交后解锁下一节）';
          statusTimer=setTimeout(()=>{status.textContent='';},8000);
        }
      }catch(e){status.textContent=e.message;}
      finally{button.disabled=false;}
    };
    const review=element('a','教师协作审阅');review.href='flow-test';review.target='_blank';
    const fresh=element('button','重新体验本组');fresh.type='button';fresh.onclick=()=>{sessionStorage.setItem('teacher-rehearsal-round:'+global.StudyEntry.arm,crypto.randomUUID());location.reload();};
    controls.append(group,stage,button,fresh,review);
    if(location.port==='8765'&&['127.0.0.1','localhost'].includes(location.hostname)){const entry=element('a','统一内测入口');entry.href='http://127.0.0.1:8786/calculus_quest/team-test/';controls.append(entry);}
    const toggle=element('button','收起预演栏');toggle.type='button';
    toggle.setAttribute('aria-controls',controls.id);toggle.setAttribute('aria-expanded','true');
    toggle.onclick=()=>{
      controls.hidden=!controls.hidden;
      bar.classList.toggle('is-collapsed',controls.hidden);
      toggle.textContent=controls.hidden?'展开预演栏':'收起预演栏';
      toggle.setAttribute('aria-expanded',String(!controls.hidden));
      global.dispatchEvent(new Event('resize'));
    };
    bar.append(controls,current,toggle,status);
    document.body.prepend(bar);document.body.classList.add('local-rehearsal');global.dispatchEvent(new Event('resize'));
  }
  global.Rehearsal=Object.freeze({enter,install,go,trackStage});
})(window);
