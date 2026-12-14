(function(global){
  "use strict";
  if(!global.StudyEntry)return;
  let run=null,dialog=null,snapshot=null,lastOwner='',loading=false,lastPoll=0,judgmentActive=false,pendingUnit=null;
  const surveyDrafts={},seenReviews=new Set();
  function draftKey(slot){return `study-form-draft-v2:${run?.id||snapshot?.ownerKey||''}:${run?.instrumentVersion||''}:${slot}`;}
  function formDraft(slot,initial={}){
    const key=draftKey(slot);if(surveyDrafts[key])return surveyDrafts[key];
    let value={...initial};try{const saved=JSON.parse(localStorage.getItem(key)||'null');if(saved&&typeof saved==='object'&&!Array.isArray(saved))value={...value,...saved};}catch{}
    surveyDrafts[key]=new Proxy(value,{set(target,name,v){target[name]=v;try{localStorage.setItem(key,JSON.stringify(target));}catch{}return true;}});
    return surveyDrafts[key];
  }
  function clearDraft(slot){const key=draftKey(slot);delete surveyDrafts[key];try{localStorage.removeItem(key);}catch{}}
  const attempted=new Set();
  let probePanel=null;
  const labels={A:'固定配置',B:'自主配置与关联反馈',C:'自主配置'};
  const sceneNames={core:'核心互动',simulation:'动手实验',game:'误解挑战',mindMap:'关系图',visualization3d:'空间视角',slide:'讲解页',quiz:'检测结果页',unknown:'未记录场景'};
  const reviewPurpose={difficulty_support:'困难支持',reflection_opportunity:'探索反思',enrichment_opportunity:'挑战拓展'};
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  function reviewVerdict(correct, fallback, tag='span'){
    const label=el(tag,correct?'✓ 回答正确':fallback);
    if(correct)label.className='answer-verdict-correct';
    return label;
  }
  function button(text,fn){const b=el('button',text);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){let p=dialog?.querySelector('[role=status]');if(!p){p=el('p');p.setAttribute('role','status');dialog?.append(p);}if(p)p.textContent=e.message;}finally{b.disabled=false;}};return b;}
  async function request(path,body,options={}){
    const token=state.authToken,payload=body?JSON.stringify(body):null;
    // These writes are keyed records on the server. Repeating an identical
    // save after a lost response cannot add a second survey or review.
    const retrySafe=!body||['survey','review','enroll','consent','calibrate'].includes(path)||(path==='judgment'&&body.action==='draft'&&Boolean(body.requestId));
    const attempts=options.attempts||3;
    for(let attempt=0;attempt<attempts;attempt++){
      if(token!==state.authToken)throw new Error('账号已变化，请重新打开');
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
      try{
        const r=await fetch('api/study/'+path,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(body?{body:payload}:{}),signal:options.signal?AbortSignal.any([controller.signal,options.signal]):controller.signal});
        const raw=await r.text();let p;try{p=JSON.parse(raw);}catch{throw Object.assign(new Error('连接暂时中断，页面中的填写内容仍保留。请重试。'),{status:r.status,retryable:true});}
        if(token!==state.authToken)throw new Error('账号已变化，请重新打开');
        if(!r.ok||p?.ok!==true)throw Object.assign(new Error(p?.message||'请求未完成，请重试。'),{status:r.status,code:p?.code,itemFeedback:p?.itemFeedback||p?.data?.itemFeedback,retryable:[408,429,502,503,504].includes(r.status)});
        return p.data;
      }catch(error){
        if(options.signal?.aborted)throw error;
        if(token!==state.authToken)throw new Error('账号已变化，请重新打开');
        const transient=error.retryable||['TypeError','AbortError'].includes(error.name);
        if(!transient)throw error;
        if(!retrySafe||attempt===attempts-1)throw Object.assign(new Error('连接暂时中断，页面中的填写内容仍保留。请重试。'),{status:error.status||0});
      }finally{clearTimeout(timeout);}
      await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));
    }
  }
  let reviewMonitor=null;
  function stopReviewExposure(){reviewMonitor?.dispose();reviewMonitor=null;}
  function modal(title){dialog?.reviewCleanup?.();dialog?.onclose?.();global.KnowledgeAssistant?.close?.();stopReviewExposure();dismissDetail();global.dispatchEvent(new CustomEvent('cq:knowledge-assistant-visibility',{detail:{open:false}}));document.querySelectorAll('.task-response-status').forEach(n=>n.textContent='');if(!dialog){dialog=el('dialog');dialog.id='three-arm-dialog';document.body.append(dialog);}dialog.oncancel=null;dialog.onclose=null;dialog.classList.remove('study-review-dialog','study-survey-dialog');delete dialog.dataset.consentForm;delete dialog.dataset.withdrawnRun;dialog.replaceChildren(el('h2',title));dialog.setAttribute('aria-label',title);return dialog;}
  async function show(){const host=document.fullscreenElement||document.body;if(dialog.parentElement!==host)host.append(dialog);if(!dialog.open)dialog.showModal();dialog.scrollTop=0;}
  function showWithdrawal(){
    if(!run||run.status!=='withdrawn')return false;
    if(dialog?.open&&dialog.dataset.withdrawnRun===run.id)return true;
    // Replace, rather than repurpose, the old dialog; any previous review
    // timer sees its dialog close and cannot submit after withdrawal.
    dialog?.close();dialog?.remove();dialog=null;
    probePanel?.remove();probePanel=null;pendingUnit=null;
    const d=modal('本轮研究已结束');d.dataset.withdrawnRun=run.id;
    d.oncancel=event=>event.preventDefault();
    d.append(el('p','你已退出本次研究，学习任务、问卷和随访均已结束。退出后的研究数据处理请与主试确认。'));
    if(global.LOCAL_REVIEW){
      d.append(el('p','当前为分组内测入口。'),button('返回团队内测入口',()=>{const u=new URL(location.href);u.pathname=u.pathname.replace(/\/team-test\/jump\/?$/,'/team-test/');u.search='';u.hash='';if(!u.pathname.includes('/team-test/'))u.pathname=u.pathname.replace(/\/?$/,'/team-test');location.assign(u.href);}));
    }else{
      d.append(el('p','你仍可用当前账号进入普通学习。普通学习进度单独保存。'),button('返回普通学习',()=>{const u=new URL(location.href);u.searchParams.delete('study');u.searchParams.delete('registration');u.hash='';location.assign(u.href);}));
    }
    show().catch(()=>{});
    return true;
  }
  function syncReview(){const b=document.getElementById('three-arm-review');if(!b)return;if(run?.status==='withdrawn'){b.disabled=true;b.title='本轮研究已结束';return;}const w=global.StudyStages.reviewWindow(run,state.submittedQuizzes,typeof currentUnitId==='string'?currentUnitId:''),checking=global.KnowledgeAssistant?.pendingIndependentCheck?.();b.disabled=!w.allowed&&!checking;b.title=checking?'当前有一道独立检查，点击回到这道题。':w.message;}
  function setRun(value){
    if(run?.status==='withdrawn'&&value?.id===run.id&&value.status!=='withdrawn')return;
    // An earlier poll can finish after the decision was saved.
    if(run?.firstLessonCalibratedAt && value?.id===run.id && !value.firstLessonCalibratedAt){
      value={...value,firstLessonCalibratedAt:run.firstLessonCalibratedAt,firstLessonCalibrationRequired:false};
    }
    run=value;
    if(value && state.participant?.participantId===value.id){
      state.participant.study={...state.participant.study,...value};
      const check=global.StudyStages.firstLessonCheck;
      if(currentUnitId===check && state.submittedQuizzes?.includes(check)){
        const feedback=document.getElementById('feedback-'+check);
        if(feedback && Boolean(feedback.querySelector('.first-lesson-calibration'))!==firstLessonCalibrationRequired()){
          feedback.innerHTML=renderQuizPathNavigation(getUnit(check));
          renderLessons();
          renderBottomNextButton();
        }
      }
    }
    if(value?.status==='withdrawn'&&state.participant?.participantId===value.id){
      if(typeof learningSnapshotReady!=='undefined')learningSnapshotReady=false;
      if(typeof clearLearningSnapshotRetry==='function')clearLearningSnapshotRetry();
      if(typeof syncTimer!=='undefined')clearTimeout(syncTimer);
    }
    global.dispatchEvent(new CustomEvent('cq:three-arm-state',{detail:{runId:value?.id||'',rehearsalDestination:value?.rehearsalDestination}}));global.FirstSessionBudget?.update(value?.status==='withdrawn'?null:value);
    judgmentActive=Boolean(value?.activeJudgment);document.getElementById('three-arm-entry-label')?.remove();syncReview();if(value?.status==='withdrawn')showWithdrawal();
  }
  function install(){
    const host=document.querySelector('.player-top .player-actions'),account=document.getElementById('account-pilot-status');if(!host||!account||document.getElementById('three-arm-review'))return;
    const review=button('学习回顾',()=>{if(typeof setUserMenuOpen==='function')setUserMenuOpen(false);return openReview();});review.id='three-arm-review';review.className='user-menu-item';account.before(review);setRun(run);
  }
  function rehearsalReviewExample(data){
    const sample=structuredClone(data),start=Date.now()-1800000;
    const at=minutes=>new Date(start+minutes*60000).toISOString();
    const configuration={revision:1,at:at(0),answers:Object.fromEntries(global.LearnerPreferences.dimensions.map(d=>[d.id,{value:d.default}]))};
    sample.configurationHistory=[configuration];sample.results=[];sample.example=true;
    delete sample.configurationTrajectory;
    if(sample.reviewFactsPolicy==='unlinked-basic-facts'){
      const points=sample.pendingStage?.points||['GH-01-K01','GH-01-K02','GH-01-K03'];
      sample.results=points.flatMap(id=>[true,false].map((correct,j)=>({unitId:id+'-formative',questionId:getUnit(id+'-formative')?.scene?.content?.questions?.[j]?.id,correct,at:at(3+j)})));
      sample.ordinary={answered:sample.results.length,scored:sample.results.length,correct:points.length};
      if(!sample.basicSettings?.length)sample.basicSettings=global.LearnerPreferences.dimensions.map(d=>({id:d.id,short:d.short,valueLabel:d.options.find(o=>o[0]===d.default)?.[1]}));
      sample.basicHelpCounts={proactiveShown:2,helpViewed:1,learnerAsked:1,checksCompleted:1};sample.phases=undefined;sample.configurationHistory=undefined;return sample;
    }
    sample.phases=(sample.phases||[]).map((p,index)=>{
      if(index&&!sample.finalReview)return {...p,started:false,configuration:null,rounds:[],experiences:[],results:[],decision:null};
      const point=p.points[0],offset=index*12;
      const rounds=[{id:'example-'+index+'-1',at:at(offset+2),scope:point,sceneType:'game',source:'courseware',initiator:'agent_ask',seen:true,offerSeenAt:at(offset+2),responseAt:at(offset+2.5),response:'accepted',helpSeenAt:at(offset+3),triggerText:'刚才的任务尝试中，有两次结果未达到任务要求。',helpExcerpt:index?'先沿着左右两侧的线段靠近这个位置，再看看实心点落在哪里。':'先选一个旧记录之外的输入，把它分别代入两条规则，再比较得到的输出。',depth:'L2',followups:0,check:'correct',checkAt:at(offset+5)},
        {id:'example-'+index+'-2',at:at(offset+7),scope:p.points[1]||point,sceneType:'interactive',source:'courseware',initiator:'agent_ask',seen:true,offerSeenAt:at(offset+7),responseAt:at(offset+7.5),response:'declined',helpSeenAt:null,followups:0,check:'none'}];
      rounds[0].dialogue=[
        {role:'user',at:at(offset+3.4),text:index?'到这里时的值，要看实心点吗？':'两条规则之前算出的结果一样，我还能怎样比较？'},
        {role:'assistant',at:at(offset+3.5),text:index?'对。先找实心点的高度，再沿两侧线段看看附近的输出往哪里靠近。':'试一个之前没有测过的输入。比较两条规则在这个输入下算出的结果。'}
      ];
      rounds[0].trigger={signal:rounds[0].triggerText,timing:'完成练习中的一个小任务后'};
      rounds[0].helpContents=[{at:rounds[0].helpSeenAt,text:rounds[0].helpExcerpt,qualification:'visible'}];
      rounds[0].invitation='要一起看这一步吗？';
      rounds[0].actions=[{at:at(offset+4),label:'我打开一道新题，试着自己做'}];
      rounds[1].trigger={signal:'本知识点的作答记录还有待核对的地方。',timing:'提交检测后'};
      rounds[1].invitation='想看一下这道题的提示吗？';
      const results=p.points.flatMap((id,i)=>[true,i!==1].map((correct,j)=>({id:`example-result-${index}-${i}-${j}`,unitId:id+'-formative',questionId:(typeof getUnit==='function'&&getUnit(id+'-formative')?.scene?.content?.questions?.[j]?.id)||`example-${i}-${j}`,correct,at:at(offset+6+i*2)})));
      sample.results.push(...results);return {...p,started:true,configuration,rounds,results,decision:'keep'};
    });
    sample.ordinary={answered:sample.results.length,scored:sample.results.length,correct:sample.results.filter(r=>r.correct).length};return sample;
  }
  async function openReview(options={}){
    if(showWithdrawal())return;
    if(global.KnowledgeAssistant?.pendingIndependentCheck?.()){
      dialog?.close();
      await global.KnowledgeAssistant.resumeIndependentCheck();
      return;
    }
    const window=global.StudyStages.reviewWindow(run,state.submittedQuizzes,typeof currentUnitId==='string'?currentUnitId:'');
    if(!window.allowed&&!global.LOCAL_REVIEW){syncReview();const d=modal('继续完成本阶段');d.append(el('p',window.message),button('返回学习',()=>d.close()));await show();return;}
    const controller=new AbortController();
    const loading=modal('学习回顾'),status=el('p','正在读取本阶段的学习记录…');status.setAttribute('role','status');
    loading.append(status,button('返回学习',()=>loading.close()));loading.onclose=()=>{if(!loading.open)controller.abort();};await show();
    let data;
    try{data=await request('review',null,{attempts:1,signal:controller.signal});}
    catch(error){
      if(controller.signal.aborted)return;
      if(error.code==='study_independent_check_pending'){loading.close();await restoreStudyCheck();return;}
      if(error.code==='study_phase_effort_required'){
        loading.onclose=null;loading.close();
        try{await openPhaseEffort('S1',()=>openReview(options));}
        catch(e){if(e.code!=='study_independent_check_pending')throw e;await restoreStudyCheck();}
        return;
      }
      status.textContent=error.message;
      loading.append(button('重新加载',async()=>{await global.KnowledgeAssistant.reloadLearnerPolicy();return openReview(options);}));
      return;
    }
    if(controller.signal.aborted||!loading.open)return;
    setRun(data.run);if(showWithdrawal())return;if(global.LOCAL_REVIEW&&options.example)data=rehearsalReviewExample(data);const d=modal('学习回顾');
    d.classList.add('study-review-dialog');
    global.Rehearsal?.trackStage(d,data.finalReview?'review-final':'review-mid');
    let countdown=null,stopReviewTiming=()=>{};const stopCountdown=()=>{clearInterval(countdown);countdown=null;stopReviewTiming();};
    const heading=el('header');heading.className='study-review-heading';heading.append(d.querySelector('h2'),button('返回学习',()=>d.close()));d.append(heading);
    const linkedExperience=run.linkedFeedback&&data.reviewFactsPolicy==='linked-help-experience';
    const unlinkedBasic=data.reviewFactsPolicy==='unlinked-basic-facts'||(!run.linkedFeedback&&Array.isArray(data.basicSettings));
    const personalReview=linkedExperience||data.reviewFactsPolicy==='timeline-self-review';
    if(global.LOCAL_REVIEW&&(!personalReview||run.linkedFeedback)){const preview=el('aside');preview.className='study-review-reading';preview.append(el('p',options.example?(unlinkedBasic?'示例记录 · 看看三类基础记录。':'示例经历 · 看看一轮帮助的完整经过。'):(unlinkedBasic?'正在查看本阶段的基础记录，也可以查看示例记录。':'正在查看本轮体验记录，也可以预览一段示例经历。')),button(options.example?'返回本轮实际记录':'查看示例回顾',()=>openReview({example:!options.example})));d.append(preview);}
    const selfReview=personalReview&&!run.linkedFeedback;
    if(data.configurationTrajectory?.some(item=>item.values||['missing','unsaved'].includes(item.action)))d.append(settingComparison(data.configurationTrajectory));
    if(selfReview){
      d.querySelector('h2').textContent='自己回顾一下';
      if(!data.reflection)d.append(el('p',data.pendingStage?'花一点时间想想刚学的三个知识点。哪一步做得顺？哪一步还想再试？':'回想今天学过的内容。哪一步现在可以自己完成？哪一步还想再练？'));
    }else{
    if(data.pendingStage)d.append(el('p',`回顾“${data.pendingStage.title}”这段学习经历，再想想接下来怎样学。`));
    const summary=el('section');summary.className='study-review-summary';
    summary.append(el('h3','每个知识点的答题情况'));
    const pointIds=[...new Set([...(data.finalReview?global.StudyStages.order:[]),...(data.phases||[]).flatMap(p=>p.points||[]),...(data.results||[]).map(r=>(r.unitId||'').replace(/-formative$/,''))].filter(Boolean))];
    const questionsByPoint = Object.fromEntries(pointIds.map(id => {
      const unit = typeof getUnit === 'function' ? getUnit(id + '-formative') : null;
      return [id, (unit?.scene?.content?.questions || []).map(q => q.id)];
    }));
    const pointRows=global.ReviewEvidence.pointResults(data,pointIds,questionsByPoint);
    const total=pointRows.reduce((s,p)=>s+p.answered,0),correct=pointRows.reduce((s,p)=>s+p.correct,0);
    const availableQuestions=pointRows.reduce((n,p)=>n+(p.slots.length||2),0);
    summary.append(el('p',availableQuestions
      ? `已答 ${total} / ${availableQuestions} 题，答对 ${correct} 题。`
      : '这段学习还没有知识点检测记录。提交过的题目和首次作答会显示在这里。'));
    const table=el('table');table.className='study-point-results';
    const coreResults=(data.phases||[]).flatMap(p=>p.coreResults||[]);
    const head=el('thead'),hr=el('tr');for(const title of ['知识点',...(coreResults.length?['核心互动']:[]),'本节检测的首次作答','帮助后独立检查'])hr.append(el('th',title));head.append(hr);table.append(head);
    const body=el('tbody');
    for(const p of pointRows){const row=el('tr');row.dataset.knowledgePoint=p.id;const unit=typeof getUnit==='function'?getUnit(p.id):null;row.append(el('th',unit?.label||p.id));
      if(coreResults.length){const core=coreResults.filter(r=>r.point===p.id);const cell=el('td');
        if(core.length){const first=core[0],last=core.at(-1),mark=reviewVerdict(last.correct===true,last.correct===false?'需核对':last.completed===false?'探索中':'已完成');
          mark.prepend(last.requiredCount?`${last.stageCount}/${last.requiredCount} 项 · `:core.length+' 次 · ');cell.append(mark);
          if(!linkedExperience){const details=last.activity?[last.activity,...(first.details||[]),...(last!==first?(last.details||[]):[])]:[`首次预测：${first.prediction}`,`比较了 ${first.comparisonCount} 个条件`,`核验：${first.verification}`,core.length>1?'最近核验：'+last.verification:''];
          reviewDetail(mark,(unit?.label||p.id)+' · 核心互动',details.filter(Boolean));}
        }else cell.textContent='尚未记录';row.append(cell);}
      const cells=el('td'),marks=el('span');marks.className='study-result-marks';
      const slots=p.slots.length?p.slots:[null,null];
      for(let i=0;i<slots.length;i++){
        const record=slots[i],mark=reviewVerdict(record?.correct===true,!record?'未答':record.correct===false?'答错':'待评分');
        mark.prepend((i+1)+' ');mark.classList.add('study-result-mark');
        mark.dataset.result=record?.correct===true?'correct':record?.correct===false?'incorrect':'pending';
        if(record&&personalReview&&!linkedExperience)reviewDetail(mark,(unit?.label||p.id)+' · 第 '+(i+1)+' 题',attemptDetails(p.id,record,i));
        marks.append(mark);
      }
      cells.append(marks);row.append(cells,el('td',p.checks?`${p.correctChecks} / ${p.checks} 题答对`:'尚未检查'));body.append(row);
    }table.append(body);if(availableQuestions)summary.append(table);if(!linkedExperience&&!unlinkedBasic)d.append(summary);
    const matchedFacts=data.reviewFactsPolicy==='matched-facts-r26';
    if(matchedFacts){
      const views=el('div');views.className='study-review-views';
      const records=reviewFacts(data);records.dataset.reviewView='records';
      if(run.linkedFeedback){
        const connections=linkedReview(data,pointRows);connections.dataset.reviewView='connections';
        const tabs=el('div');tabs.className='study-review-view-switch';tabs.setAttribute('role','group');tabs.setAttribute('aria-label','查看学习记录的方式');
        const choose=value=>{connections.hidden=value!=='connections';records.hidden=value!=='records';for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.reviewView===value));};
        for(const [id,label]of [['connections','按学习经历关联查看'],['records','查看原始记录']]){const b=button(label,()=>choose(id));b.dataset.reviewView=id;tabs.append(b);}
        views.append(tabs,connections,records);choose('connections');
      }else views.append(records);
      d.append(views,commonReviewSummary(data));
    }else if(linkedExperience)d.append(helpExperienceReview(data,pointRows,summary));
    else if(data.reviewFactsPolicy==='unlinked-basic-facts'||(!run.linkedFeedback&&data.basicSettings))d.append(unlinkedBasicReview(data,pointRows));
    else if(data.reviewFactsPolicy==='timeline-self-review')d.append(studyTimeline(data,pointRows));
    else if(data.linked)d.append(linkedReview(data));
    }
    if(data.example){const end=el('footer');end.className='study-review-actions';end.append(button('结束示例，返回本轮回顾',()=>openReview()));d.append(end);return show();}
    const experienceSlot='review-experience:'+(data.pendingStage?.id||'final'),experience=formDraft(experienceSlot,{});if(data.reviewExperience?.length){const area=el('section');area.className='study-review-experience';area.append(el('h3','这次回顾的体验'),el('p','1 完全不符合 · 5 完全符合'));for(const q of data.reviewExperience)rating(area,q.id,q.text,experience,q.responseLabels||null,q.allowNotApplicable?q.notApplicableLabel:null);d.append(area);}
    const actions=el('footer');actions.className='study-review-actions';
    if(data.reflection&&data.reviewWindow){
      if(data.pendingStage)seenReviews.add(run.id+data.pendingStage.id);
      if(data.reviewWindow?.timingPolicy==='card-review-visible-r46') cardReview(d,actions,data,stopCountdown,fn=>{countdown=fn;});
      else structuredReview(d,actions,data,stopCountdown,fn=>{countdown=fn;});
    }else if(data.pendingStage){
      seenReviews.add(run.id+data.pendingStage.id);
      const draftSlot='review:'+data.pendingStage.id,answers=formDraft(draftSlot,{stage:data.pendingStage.id});
      if(run.editable){
        const field=el('fieldset');field.className='study-review-decision';field.append(el('legend','接下来的帮助方式'));
        if(linkedExperience)field.append(el('p','回想自己的学习：哪种帮助方式让你更容易继续？下次想保持哪些设置，或在哪些地方试试不同的选择？'));
        for(const [value,title]of [['keep','先保持当前设置'],['change','调整设置再学习']]){const label=el('label'),input=el('input');input.type='radio';input.name='review-decision';input.value=value;input.checked=answers.decision===value;input.onchange=()=>answers.decision=value;label.append(input,document.createTextNode(title));field.append(label);}d.append(field);
        const reasonLabel=el('label','有什么想保留或调整的？（选填）'),reason=el('textarea');reason.rows=2;reason.maxLength=1000;reason.value=answers.reason||'';reason.placeholder='可以写下刚才一次具体的使用经历。';reason.setAttribute('aria-label','保持或修改配置的依据');reason.oninput=()=>answers.reason=reason.value;reasonLabel.append(reason);d.append(reasonLabel);
      }
      const save=button('保存回顾并继续',async()=>{
        if(run.editable&&!answers.decision)throw new Error('请选择保持或调整');
        setRun(await request('review',{...answers,experience}));clearDraft(draftSlot);clearDraft(experienceSlot);stopCountdown();dialog.close();if(answers.decision==='change')await global.LearnerSetup.open();else if(pendingUnit){const target=pendingUnit;pendingUnit=null;selectUnit(target);}});
      const timer=el('p');timer.className='study-review-timer';timer.setAttribute('aria-live','polite');
      let remaining=data.reviewWindow?.remainingSeconds||0,receivedAt=Date.now(),timingQueue=Promise.resolve();
      const minimumSeconds=data.reviewWindow?.minimumSeconds??0,sessionId=crypto.randomUUID(),timingOwner=state.authToken;
      const tick=()=>{const left=remaining?Math.max(1,remaining-(document.hidden?0:Math.floor((Date.now()-receivedAt)/1000))):0;save.disabled=remaining>0;timer.textContent=left>0?`请先查看本阶段回顾（累计阅读至少 ${minimumSeconds} 秒，还需 ${Math.floor(left/60)}:${String(left%60).padStart(2,'0')}）。关闭回顾或切到后台时暂停。`:'已完成回顾阅读，可以保存并继续。';};
      const pulse=visible=>{timingQueue=timingQueue.then(async()=>{if(timingOwner!==state.authToken)return;try{const w=await request('review-pulse',{stage:data.pendingStage.id,sessionId,visible},{attempts:1});remaining=w.remainingSeconds;receivedAt=Date.now();tick();}catch(e){if(d.open)timer.textContent='计时尚未同步，请保持网络连接；填写内容会保留。';}});return timingQueue;};
      const visibility=()=>{receivedAt=Date.now();pulse(!document.hidden&&d.open);};
      document.addEventListener('visibilitychange',visibility);
      let beats=0;tick();countdown=setInterval(()=>{if(!d.open){stopCountdown();return;}tick();if(++beats%5===0&&!document.hidden)pulse(true);},1000);
      stopReviewTiming=()=>{document.removeEventListener('visibilitychange',visibility);pulse(false);stopReviewTiming=()=>{};};
      queueMicrotask(()=>pulse(!document.hidden&&d.open));
      actions.append(timer,save);
    }else if(data.finalReview&&(!run.finalSurveyAt||global.LOCAL_REVIEW)){
      actions.append(button('已回顾，进入学习体验问卷',async()=>{
        setRun(await request('review',{stage:'final',experience}));clearDraft(experienceSlot);d.close();await openSurvey('final');
      }));
    }else{
      actions.append(button(run.finalSurveyAt?'返回后续任务':'继续学习',()=>run.finalSurveyAt?openTasks():dialog.close()));
      if(run.editable&&!data.finalReview)actions.append(button('查看帮助设置',()=>{dialog.close();global.LearnerSetup.open();}));
    }d.append(actions);d.onclose=stopCountdown;show();
    if(!data.example&&typeof trackLearningEvent==='function')trackLearningEvent('study_review_opened',{studyId:run.studyId,runId:run.id,arm:run.arm,linkedFeedback:run.linkedFeedback,configurationRevisions:data.linked?.map(r=>r.revision)||[],reviewOpenedAt:data.reviewWindow?.openedAt||null,helpRounds:(data.phases||[]).reduce((n,p)=>n+(p.rounds?.length||0),0)},false).catch(()=>{});
  }
  function structuredReview(d, actions, data, stop, setTimer){
    const {stage,points,questions}=data.reflection,final=stage==='final';
    const serverDraft=data.reviewDraft&&typeof data.reviewDraft==='object'?data.reviewDraft:{};
    const slot='review:'+stage;
    const form=formDraft(slot,{stage,answers:{...(serverDraft.answers&&typeof serverDraft.answers==='object'?serverDraft.answers:{})},...(serverDraft.decision?{decision:serverDraft.decision}:{}),...(serverDraft.reason?{reason:serverDraft.reason}:{})});
    if(!form.answers||typeof form.answers!=='object')form.answers={};
    for(const [k,v] of Object.entries(serverDraft.answers||{})){if(!form.answers[k]&&v)form.answers[k]=v;}
    if(!form.decision&&serverDraft.decision)form.decision=serverDraft.decision;
    if(!form.reason&&serverDraft.reason)form.reason=serverDraft.reason;
    const answers=form.answers;
    let draftSyncTimer=null;
    const draftPayload=()=>({answers:{point:answers.point||'',moment:answers.moment||'',response:answers.response||'',later:answers.later||''},decision:form.decision||null,reason:form.reason||''});
    const scheduleDraftSync=()=>{clearTimeout(draftSyncTimer);draftSyncTimer=setTimeout(()=>pulse(!document.hidden&&d.open),1000);};
    const area=el('section');
    area.className='study-structured-review';
    area.append(el('h3','回想一次学习经历'));
    const moment=el('fieldset');
    moment.append(el('legend','1. 你在哪一步卡住或拿不准？如果做得很顺，就选一次最顺的经历。'));
    const pointLabel=el('label','知识点 '),point=el('select');
    const empty=el('option','请选择');empty.value='';point.append(empty);
    for(const id of points){const o=el('option',getUnit(id)?.label||id);o.value=id;point.append(o);}
    point.value=answers.point||'';point.onchange=()=>{answers.point=point.value;form.answers={...answers};scheduleDraftSync();tick();};pointLabel.append(point);moment.append(pointLabel);
    const noteLabel=el('label','写一句话说说当时在做什么'),note=el('textarea');
    note.maxLength=500;note.rows=2;note.value=answers.moment||'';note.oninput=()=>{answers.moment=note.value;form.answers={...answers};scheduleDraftSync();tick();};
    noteLabel.append(note);moment.append(noteLabel);area.append(moment);
    function radios(label,key,options,target){
      const field=el('fieldset');field.append(el('legend',label));
      for(const [id,text] of options){
        const row=el('label'),input=el('input');input.type='radio';input.name='review-'+key;input.value=id;input.checked=target[key]===id;
        input.onchange=()=>{target[key]=id;if(target===answers)form.answers={...answers};scheduleDraftSync();tick();};row.append(input,document.createTextNode(text));field.append(row);
      }
      area.append(field);
    }
    radios('2. 当时你是怎么处理的？','response',questions.response,answers);
    radios('3. 之后你在同类题上自己做对了吗？','later',questions.later,answers);
    if(data.reflection.decisionRequired??run.editable){
      radios('接下来准备怎样使用帮助？','decision',[['keep','先保持当前设置'],['change','调整设置']],form);
      const reasonLabel=el('label','有什么想保留或调整的？（选填）'),reason=el('textarea');
      reason.maxLength=1000;reason.rows=2;reason.value=form.reason||'';reason.oninput=()=>{form.reason=reason.value;scheduleDraftSync();};reasonLabel.append(reason);area.append(reasonLabel);
    }
    d.append(area);
    const timer=el('p');timer.className='study-review-timer';
    const nextStep=el('p');nextStep.className='study-review-next-step';
    const allowChange=data.reflection.decisionRequired??run.editable;
    nextStep.textContent=final?'这次回顾结束后，填写当天的学习体验问卷。':
      allowChange?'选择“调整设置”会打开知点的六项设置。保持原设置或到时还没选，就按现有设置进入下一阶段。':
      '回顾结束后，按当前设置进入下一阶段。';
    area.append(nextStep);
    const clock=data.reviewWindow,sessionId=crypto.randomUUID(),timingOwner=state.authToken;
    const visibleTiming=clock.timingPolicy==='structured-review-visible-r45';
    let remaining=clock.remainingSeconds??0,cutoffLeft=clock.secondsUntilCutoff??180;
    let visibleSyncAt=performance.now(),cutoffSyncAt=performance.now(),timingQueue=Promise.resolve();
    let saving=false,finished=false,retryAfter=0,beats=0;
    const pulse=visible=>{
      if(finished)return timingQueue;
      timingQueue=timingQueue.then(async()=>{
        if(timingOwner!==state.authToken||finished)return;
        try{
          const w=await request('review-pulse',{stage,sessionId,visible,draft:draftPayload()},{attempts:1});
          remaining=w.remainingSeconds??remaining;
          if(Number.isFinite(w.secondsUntilCutoff))cutoffLeft=w.secondsUntilCutoff;
          visibleSyncAt=performance.now();cutoffSyncAt=performance.now();
          tick();
        }catch{}
      });
      return timingQueue;
    };
    const visibility=()=>{visibleSyncAt=performance.now();pulse(!document.hidden&&d.open);tick();};
    document.addEventListener('visibilitychange',visibility);
    const disposeTiming=()=>{
      clearTimeout(draftSyncTimer);
      document.removeEventListener('visibilitychange',visibility);
      if(!finished)pulse(false);
    };
    async function submit(){
      if(saving||finished)return;
      saving=true;save.disabled=true;
      try{
        await pulse(false);
        setRun(await request('review',form));finished=true;clearDraft(slot);disposeTiming();stop();d.close();
        if(run.pendingConfiguration){
          pendingUnit=pendingUnit||data.pendingStage?.next||null;
          await global.LearnerSetup.open();
        }
        else if(final)await openSurvey('final');
        else{
          const target=pendingUnit||data.pendingStage?.next;
          pendingUnit=null;
          if(target)selectUnit(target);
        }
      }finally{saving=false;}
    }
    const save=el('button',final?'保存回顾并继续':'保存回顾，继续学习');save.type='button';
    const status=el('p');status.setAttribute('role','status');
    const attempt=()=>submit().catch(error=>{status.textContent=error.message;retryAfter=performance.now()+5000;save.disabled=false;});
    save.onclick=attempt;
    function tick(){
      const visElapsed=visibleTiming&&document.hidden?0:Math.floor((performance.now()-visibleSyncAt)/1000);
      const wallElapsed=Math.floor((performance.now()-cutoffSyncAt)/1000);
      const left=Math.max(0,cutoffLeft-wallElapsed);
      const minimum=Math.max(0,remaining-visElapsed);
      const ready=Boolean(answers.point&&answers.moment?.trim()&&answers.response&&answers.later&&(!(data.reflection.decisionRequired??run.editable)||form.decision));
      const label=final?'保存并填写体验问卷':form.decision==='change'&&allowChange?'保存并调整设置':'保存并继续学习';
      if(save.textContent!==label)save.textContent=label;
      timer.textContent=left===0?'回顾时间已到，正在保存已填写的内容。':
        `距自动保存 ${Math.floor(left/60)}:${String(left%60).padStart(2,'0')}${minimum?(visibleTiming&&document.hidden?' · 切到后台时最短阅读暂停':' · '+minimum+' 秒后可以提交'):''}`;
      save.disabled=saving||finished||(left>0&&(!ready||minimum>0));
      if(left===0&&d.open&&performance.now()>=retryAfter)attempt();
    }
    queueMicrotask(()=>pulse(!document.hidden&&d.open));
    tick();setTimer(setInterval(()=>{if(!d.open){disposeTiming();stop();return;}tick();if(++beats%16===0&&!document.hidden)pulse(true);},250));
    actions.prepend(timer,status,save);
  }
  function cardReview(d,actions,data,stop,setTimer){
    const {stage,responseRequired}=data.reflection,slot='card-review:'+stage;
    const form=formDraft(slot,{decision:data.reviewDraft?.decision||null,reason:data.reviewDraft?.reason||'',focusAnchor:data.reviewDraft?.focusAnchor||null});
    const area=el('section');area.className='study-card-review';const editable=Boolean(data.reflection.decisionRequired);
    if(!editable){form.decision=null;form.reason='';}
    area.append(el('h3',stage==='final'&&editable?'回想这六节课，下次学习时你想怎样用知点？':data.pendingStage?'准备进入下一阶段':'回想这六节课'));
    const focusGroup=el('section');focusGroup.className='study-card-review-group';
    const focus=el('div');focus.className='study-focus-anchors';focus.setAttribute('role','radiogroup');
    const focusHeading=el('h4','哪句话最像你刚才的经历？');
    focusHeading.id='study-focus-anchor-heading';focus.setAttribute('aria-labelledby',focusHeading.id);
    focus.setAttribute('aria-required','true');
    focusGroup.append(focusHeading,focus);
    const focusOptions=[
      ['matched_well','知点提醒得正好，看完讲解我就能自己接着做'],
      ['too_early_or_crowded','我还在想，提醒就出现了，或是提醒挡住了课件'],
      ['too_late_or_shallow','我等了很久才得到帮助，或看完提示还是不懂'],
      ['mostly_independent','我大多自己完成，很少用到知点']
    ];
    const syncFocus=()=>{for(const chip of focus.querySelectorAll('[role=radio]')){
      const selected=chip.dataset.value===form.focusAnchor;
      chip.classList.toggle('is-selected',selected);chip.setAttribute('aria-checked',String(selected));
    }};
    for(const [value,label] of focusOptions){
      const chip=button(label,()=>{form.focusAnchor=value;syncFocus();tick();pulse();});
      chip.dataset.value=value;chip.setAttribute('role','radio');focus.append(chip);
    }
    syncFocus();area.append(focusGroup);
    if(editable){
      if(!responseRequired&&stage==='final'&&!form.decision)form.decision='keep';
      const decisionGroup=el('section');decisionGroup.className='study-card-review-group';
      const decisionHeading=el('h4',stage==='final'?'下次学习，你想怎么设置知点？':'接下来三节课，你想怎么设置知点？');
      decisionHeading.id='study-decision-heading';
      const cards=el('div');cards.className='study-decision-cards';cards.setAttribute('role','radiogroup');cards.setAttribute('aria-labelledby',decisionHeading.id);
      cards.setAttribute('aria-required','true');
      const reasons=el('div');reasons.className='study-review-reasons';
      const tags=el('div');tags.className='study-quick-tags';
      const note=el('input');note.type='text';note.maxLength=1000;note.value=form.reason||'';
      note.placeholder='也可以用自己的话写一句';note.required=Boolean(responseRequired);
      const label=el('label',responseRequired?'为什么这样选？点一个理由，或自己写一句。':'可以补充这次选择的理由。');
      note.id='study-decision-reason';label.htmlFor=note.id;
      const syncReason=()=>{
        for(const chip of tags.children){
          const selected=chip.textContent===form.reason;
          chip.classList.toggle('is-active',selected);chip.setAttribute('aria-pressed',String(selected));
        }
      };
      function drawReasons(){
        reasons.hidden=!form.decision;
        tags.replaceChildren();
        const choices=form.decision==='keep'
          ?['提醒出现的时间适合我','看完讲解我能自己接着做','现在的位置方便我对照课件','我用得少，还想多试几次']
          :['我想先自己多试一步','卡住时我想更早得到提醒','我想换一种讲解方式','我想换个位置看提示','我想换一种方式决定是否继续求助'];
        for(const text of choices)tags.append(button(text,()=>{
          note.value=form.reason===text?'':text;form.reason=note.value;syncReason();tick();pulse();
        }));
        syncReason();
      }
      note.oninput=()=>{form.reason=note.value;syncReason();tick();};
      note.onchange=()=>pulse();
      reasons.append(label,tags,note);drawReasons();
      const syncDecision=()=>{
        for(const card of cards.children){
          const selected=card.dataset.value===form.decision;
          card.classList.toggle('is-selected',selected);card.setAttribute('aria-checked',String(selected));
        }
      };
      for(const [value,text] of [['keep','保留当前设置'],['change','调整设置']]){
        const card=button(text,()=>{
          if(form.decision===value)return;
          form.decision=value;form.reason='';note.value='';
          syncDecision();drawReasons();tick();pulse();
        });
        card.dataset.value=value;card.setAttribute('role','radio');cards.append(card);
      }
      syncDecision();decisionGroup.append(decisionHeading,cards,reasons);area.append(decisionGroup);
    }
    d.append(area);const timer=el('p');timer.className='study-review-timer';timer.setAttribute('role','status');
    const sessionId=crypto.randomUUID();let remaining=data.reviewWindow.remainingSeconds||0,last=Date.now(),disposed=false,beats=0,timingQueue=Promise.resolve();
    let confirmedReady=remaining===0||data.reviewWindow.secondsUntilCutoff===0,saving=false;
    function missingAnswer(){
      if(!form.focusAnchor)return '请先点选一条最贴近这段学习经历的描述。';
      if(editable&&!form.decision)return '请选择保留或调整设置。';
      if(editable&&responseRequired&&!form.reason.trim())return '请选择一个理由，或用自己的话说明。';
      return '';
    }
    const save=button(data.pendingStage?'确认并继续下一阶段':'完成回顾并进入问卷',async()=>{
      if(missingAnswer()){tick();return;}
      if(saving||!confirmedReady)return;
      saving=true;save.disabled=true;
      try{await timingQueue;setRun(await request('review',{stage,focusAnchor:form.focusAnchor,...(editable&&{decision:form.decision,reason:form.reason})}));clearDraft(slot);dispose(false);stop();d.close();
        if(run.pendingConfiguration||(data.pendingStage&&form.decision==='change')){pendingUnit=pendingUnit||data.pendingStage?.next||null;await global.LearnerSetup.open();}
        else if(data.finalReview||stage==='final')await openSurvey('final');
        else {const target=pendingUnit||data.pendingStage?.next;pendingUnit=null;if(target&&typeof selectUnit==='function')selectUnit(target);}
      }catch(error){saving=false;save.disabled=!confirmedReady;timer.textContent=error.message;}
    });
    const tick=()=>{
      const now=Date.now();
      if(!document.hidden&&d.open)remaining=Math.max(0,remaining-(now-last)/1000);
      last=now;
      const message=missingAnswer();
      timer.textContent=confirmedReady?message||'已完成回顾，可以提交。'
        :remaining>0?`请继续阅读，还需 ${Math.ceil(remaining)} 秒。`:'正在确认阅读时间…';
      save.disabled=saving||!confirmedReady||Boolean(message);
    };
    const pulse=(visible=!document.hidden&&d.open)=>{
      if(disposed||saving)return timingQueue;
      const draft={answers:{},focusAnchor:form.focusAnchor,...(editable&&{decision:form.decision,reason:form.reason})};
      timingQueue=timingQueue.then(async()=>{
        try{const w=await request('review-pulse',{stage,sessionId,visible,draft});if(!disposed){remaining=w.remainingSeconds;confirmedReady=remaining===0||w.secondsUntilCutoff===0;last=Date.now();tick();}}
        catch(error){if(!disposed)timer.textContent=error.message;}
      });return timingQueue;
    };
    const visibility=()=>{last=Date.now();pulse();};
    const dispose=(recordExit=true)=>{if(disposed)return;if(recordExit)pulse(false);disposed=true;document.removeEventListener('visibilitychange',visibility);d.removeEventListener('close',dispose);d.reviewCleanup=null;};
    document.addEventListener('visibilitychange',visibility);d.reviewCleanup=()=>{dispose();stop();};d.addEventListener('close',dispose,{once:true});
    actions.prepend(timer,save);tick();queueMicrotask(pulse);setTimer(setInterval(()=>{if(!d.open){dispose();stop();return;}tick();if(++beats%5===0)pulse();},1000));
  }
  function resultRow(label,rows,afterHelp=new Set()){
    const row=el('div');row.className='study-result-row';row.append(el('span',label));
    const marks=el('span');marks.className='study-result-marks';
    for(const r of rows){const m=el('span',r.correct===true?'✓':r.correct===false?'✗':'…');m.className='study-result-mark';m.dataset.result=r.correct===true?'correct':r.correct===false?'incorrect':'pending';m.title=(r.correct===true?'答对':r.correct===false?'答错':'待评分')+(afterHelp.has(r.id)?'（在帮助之后完成）':'');if(afterHelp.has(r.id))m.dataset.afterHelp='';marks.append(m);}
    const judged=rows.filter(r=>r.correct!==null);row.append(marks,el('small',rows.length?`${judged.filter(r=>r.correct).length} / ${judged.length}`:'尚未检测'));return row;
  }
  function reviewTime(value){if(!value)return '时间未记录';const at=new Date(value);return Number.isFinite(at.getTime())?at.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'时间未记录';}
  function reviewFacts(data){
    const root=el('section');root.className='study-review-facts';root.dataset.reviewFacts='matched';
    root.append(el('h3','可查看的学习记录'));
    const configurations=data.configurationHistory||[...new Map((data.phases||[]).filter(p=>p.configuration).map(p=>[p.configuration.revision,p.configuration])).values()];
    const rounds=[...new Map((data.phases||[]).flatMap(p=>p.rounds||[]).map(r=>[r.id,r])).values()];
    const section=(title,count)=>{const detail=el('details');detail.open=true;detail.className='study-fact-section';detail.append(el('summary',`${title}（${count} 条）`));root.append(detail);return detail;};
    const settings=section('帮助设置记录',configurations.length);
    if(!configurations.length)settings.append(el('p','尚无设置记录。'));
    for(const [index,c]of configurations.entries()){
      const item=el('article');item.dataset.factKind='configuration';item.dataset.factId=String(c.revision??index);item.append(el('h4',`设置记录 ${index+1}`),el('p',reviewTime(c.at)));
      const list=el('dl');list.className='study-fact-settings';
      for(const d of global.LearnerPreferences.dimensions){const answer=c.answers?.[d.id];list.append(el('dt',d.short),el('dd',d.options.find(o=>o[0]===answer?.value)?.[1]||'未记录'));}item.append(list);settings.append(item);
    }
    const help=section('帮助使用记录',rounds.length);
    if(!rounds.length)help.append(el('p','尚无帮助记录。'));
    for(const [index,r]of rounds.entries()){
      const item=el('article');item.dataset.factKind='help';item.dataset.factId=r.id;
      item.append(el('h4',`帮助记录 ${index+1}`),el('p',`${reviewTime(r.at)} · ${typeof getUnit==='function'?getUnit(r.scope)?.label||'本知识点':'本知识点'} · ${sceneNames[r.sceneType]||'学习中'}`));
      const facts=[roundText.initiator[r.initiator]||'帮助',...(r.triggerText?[r.triggerText]:[]),...(['agent_ask','agent_quiz_review'].includes(r.initiator)?[r.seen?'邀请已显示':'邀请尚未显示',roundText.response[r.response]||'未记录回应']:[]),r.helpSeenAt?`展开了讲解：${reviewTime(r.helpSeenAt)}`:'未展开讲解'];
      if(r.depth&&r.helpSeenAt)facts.push('讲解方式：'+(roundText.depth[r.depth]||r.depth));
      facts.push(`继续交流 ${Number(r.followups)||0} 次`);const list=el('ul');for(const text of facts)list.append(el('li',text));item.append(list);if(r.helpSeenAt&&r.helpExcerpt){const quote=el('blockquote',r.helpExcerpt);quote.className='study-help-excerpt';item.append(el('strong','当时显示的提示（节选）'),quote);}help.append(item);
    }
    const checks=rounds.filter(r=>r.check&&r.check!=='none'),checkList=section('独立检查记录',checks.length);
    if(!checks.length)checkList.append(el('p','尚无已完成或明确跳过的独立检查记录。'));
    for(const [index,r]of checks.entries()){
      const item=el('article');item.dataset.factKind='check';item.dataset.factId=r.id;
      const status={correct:'答对',incorrect:'答错，可以继续巩固',skipped:'已选择暂不检查，不记为答错'}[r.check]||'未记录结果';
      const check=el('p',(typeof getUnit==='function'?getUnit(r.scope)?.label||'本知识点':'本知识点')+' · ');
      check.append(reviewVerdict(r.check==='correct',status));
      if(r.scoringCorrection)check.append('（已按图中坐标重新核对）');
      item.append(el('h4',`独立检查记录 ${index+1}`),check,el('p',reviewTime(r.checkAt)));checkList.append(item);
    }
    const assessments=section('知识点检测作答记录',(data.results||[]).length),questionNumbers=new Map();
    if(!data.results?.length)assessments.append(el('p','尚无知识点检测作答记录。'));
    for(const r of data.results||[]){
      const number=(questionNumbers.get(r.unitId)||0)+1;questionNumbers.set(r.unitId,number);
      const item=el('article');item.dataset.factKind='assessment';item.dataset.factId=r.id;
      const unit=typeof getUnit==='function'?getUnit(r.unitId):null,label=unit?.label||'知识点检测';
      const questionIndex=(unit?.quizQuestions||unit?.scene?.content?.questions||unit?.questions||[]).findIndex(q=>q.id===r.questionId);
      item.append(el('h4',`${label} · ${questionIndex>=0?'第 '+(questionIndex+1)+' 题':'作答记录 '+number}`),el('p',reviewTime(r.at)),reviewVerdict(r.correct===true,r.correct===false?'答错，可以继续巩固':'等待评分','p'));assessments.append(item);
    }
    return root;
  }
  const roundText={
    initiator:{agent_ask:'知点先询问',agent_cue:'知点直接提示',agent_quiz_review:'知点邀请看错题',learner:'我自己提问'},
    response:{accepted:'我接受',declined:'我拒绝',postponed:'我选择稍后',paused:'关闭本知识点提醒',disabled:'关闭主动提醒',no_response:'没有回应',pending:'还在等待回应'},
    depth:{L1:'理清思路',L2:'一个线索',L3:'几个小步骤',L4:'带着做下一步',L5:'一个局部例子'},
    check:{correct:'随后独立检查：答对',incorrect:'随后独立检查：答错，可以继续巩固',skipped:'你选择了暂不检查；不记为答错',none:'这次没有做独立检查'}
  };
  function roundNarrative(rounds){
    if(!rounds.length)return '这一段还没有知点的帮助记录。';
    const count=f=>rounds.filter(f).length,agent=count(r=>r.initiator!=='learner'),mine=rounds.length-agent;
    const parts=[['accepted','接受了'],['declined','拒绝了'],['postponed','选择稍后'],['paused','关闭本知识点提醒'],['disabled','关闭主动提醒'],['no_response','没有回应']].map(([k,t])=>[t,count(r=>['agent_ask','agent_quiz_review'].includes(r.initiator)&&r.response===k)]).filter(([,n])=>n).map(([t,n])=>`${t} ${n} 轮`);
    const checks=rounds.filter(r=>['correct','incorrect'].includes(r.check)),ok=checks.filter(r=>r.check==='correct').length;
    return `这一段你一共遇到 ${rounds.length} 轮帮助（知点发起 ${agent} 轮${mine?`、你自己提问 ${mine} 轮`:''}），${parts.join('、')}。${checks.length?`帮助后做了 ${checks.length} 次独立检查，答对 ${ok} 次。`:'帮助后还没有做过独立检查。'}`;
  }
  function roundTimeline(rounds){
    const root=el('section');root.className='study-round-explorer';
    const rail=el('div');rail.className='study-round-rail';rail.setAttribute('role','group');rail.setAttribute('aria-label','选择一轮帮助查看过程');
    const detail=el('div');detail.className='study-round-detail';detail.setAttribute('aria-live','polite');
    const choose=index=>{
      for(const [i,b] of [...rail.children].entries())b.setAttribute('aria-pressed',String(i===index));
      const r=rounds[index],unit=typeof getUnit==='function'?getUnit(r.scope):null;
      detail.replaceChildren(el('strong',`第 ${index+1} 轮 · ${unit?.label||'本知识点'} · ${r.source==='formative'?'检测后':sceneNames[r.sceneType]||'学习中'}`));
      const flow=el('ol');flow.className='study-round-flow';
      const items=[roundText.initiator[r.initiator]||'帮助'];
      if(['agent_ask','agent_quiz_review'].includes(r.initiator)){
        items.push(r.seen?'邀请出现在学习页面':'这条邀请尚未显示');
        items.push(roundText.response[r.response]||'未回应');
      }
      items.push(r.helpSeenAt?'提示展开了讲解':r.response==='accepted'?'你已接受，但讲解还未展开':'未展开讲解');
      if(r.depth&&r.helpSeenAt)items[items.length-1]+=' · '+(roundText.depth[r.depth]||'');
      if(r.followups)items.push(`继续交流 ${r.followups} 次`);
      items.push(roundText.check[r.check]||roundText.check.none);
      for(const text of items)flow.append(el('li',text));detail.append(flow);
    };
    rounds.forEach((r,i)=>{const b=button(String(i+1),()=>choose(i));b.dataset.response=r.response;b.dataset.check=r.check;b.setAttribute('aria-label',`查看第 ${i+1} 轮帮助`);rail.append(b);});
    root.append(el('p','点击编号，按顺序看看这一轮发生了什么'),rail,detail);choose(Math.max(0,rounds.findIndex(r=>['agent_ask','agent_quiz_review','agent_cue'].includes(r.initiator))));return root;
  }
  function commonReviewSummary(data){
    const values=global.ReviewEvidence.summary(data),root=el('details');root.className='study-review-overview';root.setAttribute('aria-label','本阶段相同的帮助汇总');
    root.append(el('summary',`本阶段汇总 · ${values.visibleInvitations} 次邀请 · ${values.checks} 次独立检查`));
    const grid=el('div');grid.className='study-common-counts';root.append(grid);
    const labels={visibleInvitations:'看到邀请',accepted:'接受邀请',declined:'拒绝邀请',postponed:'选择稍后',muted:'关闭主动提醒',contentShown:'展开讲解',followups:'继续交流',checks:'完成独立检查',correctChecks:'检查答对'};
    for(const [key,title]of Object.entries(labels)){const card=el('div');card.dataset.summaryFact=key;card.append(el('strong',String(values[key])),el('span',title));grid.append(card);}return root;
  }
  function episodeSettings(configuration, title){
    const section=el('section');section.className='study-episode-settings';section.append(el('h5',title));
    if(!configuration){section.append(el('p','这次没有保存设置记录。'));return section;}
    const list=el('dl');list.className='study-episode-setting-grid';
    for(const dim of global.LearnerPreferences.dimensions){
      const value=configuration.answers?.[dim.id]?.value;
      const item=el('div');item.append(el('dt',dim.short),el('dd',dim.options.find(o=>o[0]===value)?.[1]||'未记录'));list.append(item);
    }
    section.append(list);return section;
  }
  // One inspector per open review. Hover, focus and touch expose the same record.
  let detailOwner=null,detailBox=null,detailDelay;
  function dismissDetail(){
    clearTimeout(detailDelay);
    detailOwner?.removeAttribute('aria-describedby');
    detailOwner?.closest('.study-vertical-timeline')?.querySelectorAll('.same-help-round').forEach(n=>n.classList.remove('same-help-round'));
    detailBox?.remove();detailBox=null;detailOwner=null;
  }
  function positionDetail(){
    const box=detailBox;
    if(!box?.isConnected||!detailOwner?.isConnected)return;
      const anchor=detailOwner.getBoundingClientRect(),rect=box.getBoundingClientRect();
      box.style.left=Math.max(8,Math.min(anchor.left,innerWidth-rect.width-8))+'px';
      box.style.top=Math.max(8,Math.min(innerHeight-rect.height-8,anchor.bottom+rect.height+10<innerHeight?anchor.bottom+6:anchor.top-rect.height-6))+'px';
  }
  function reviewDetail(target,title,lines,roundId){
    const content=lines.filter(Boolean);if(!content.length)return;
    target.setAttribute('tabindex','0');target.setAttribute('aria-label',title+(target.dataset.result?'，'+target.textContent:'')+'，查看详情');
    target.classList.add('review-detail-target');
    const show=()=>{
      clearTimeout(detailDelay);
      if(detailOwner===target)return;
      dismissDetail();detailOwner=target;
      const box=el('aside');detailBox=box;box.id='study-review-detail';box.setAttribute('role','tooltip');
      box.append(el('strong',title),...content.map(line=>el('p',line)));
      if(target.dataset.result==='correct')box.lastElementChild.classList.add('answer-verdict-correct');
      dialog.append(box);target.setAttribute('aria-describedby',box.id);
      if(roundId)for(const row of target.closest('ol')?.children||[])row.classList.toggle('same-help-round',row.dataset.round===roundId);
      positionDetail();
      box.onpointerenter=()=>clearTimeout(detailDelay);box.onpointerleave=()=>dismissDetail();
    };
    target.addEventListener('pointerenter',e=>{if(e.pointerType!=='touch')show();});
    target.addEventListener('pointerleave',()=>{detailDelay=setTimeout(()=>{if(detailOwner===target)dismissDetail();},220);});
    target.addEventListener('focus',show);
    target.addEventListener('blur',()=>{if(detailOwner===target)dismissDetail();});
    target.addEventListener('click',show);
    target.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();show();}});
  }
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&detailBox?.isConnected){e.preventDefault();e.stopImmediatePropagation();dismissDetail();}},true);
  document.addEventListener('pointerdown',e=>{if(detailBox&&!detailOwner?.contains(e.target)&&!detailBox.contains(e.target))dismissDetail();},true);
  document.addEventListener('scroll',e=>{if(detailBox&&!detailBox.contains(e.target))positionDetail();},true);
  global.addEventListener('resize',dismissDetail);
  function attemptDetails(point,record,index){
    const quiz=typeof getUnit==='function'&&getUnit(point+'-formative');
    const q=quiz?.scene?.content?.questions?.find(q=>q.id===record.questionId);
    const response=record.response??state.quizResults?.find(r=>r.id===record.id&&r.questionId===record.questionId)?.response;
    const answer=Array.isArray(response)?response:[response];
    const formatted=answer.filter(v=>v!==undefined&&v!==null&&v!=='').map(v=>{
      const value=String(v),option=q?.options?.find(item=>String(item.value)===value);
      if(!option)return q?optionText(q,value):value;
      const position=record.presentedOptionOrder?.indexOf(value)??-1;
      const label=displayOptionLabel(option);
      return position>=0?String.fromCharCode(65+position)+'. '+label:label;
    }).join('、');
    return [q?displayQuestionText(q):'这道题的题干未随记录保存。',
      formatted?'你的回答：'+formatted:'这条记录只保存了作答结果。',
      '第 '+(index+1)+' 题 · '+reviewTime(record.at)+' · '+(record.correct===true?'首次作答 ✓ 回答正确':record.correct===false?'首次答错':'等待评分')];
  }
  function configurationList(configuration){
    const list=el('dl');list.className='study-config-list';
    for(const dim of global.LearnerPreferences.dimensions){
      const selected=dim.options.find(option=>option[0]===configuration.answers?.[dim.id]?.value);
      const value=el('dd',selected?.[1]||'未记录');
      if(selected)reviewDetail(value,dim.short,[global.LearnerPreferences.previewFor(dim.id,selected[0])]);
      list.append(el('dt',dim.short),value);
    }
    return list;
  }
  function reviewDialogue(messages){
    const list=el('ol');list.className='review-chat';list.setAttribute('aria-label','这一轮的对话');
    for(const message of messages){
      const line=el('li');line.dataset.speaker=message.role;
      const speaker=message.role==='assistant'?(message.kind?'知点 · 提示':'知点'):message.action?'我 · 操作':'我';
      const meta=el('div');meta.className='review-chat-meta';meta.append(el('span',speaker));
      if(message.at){const stamp=el('time',reviewTime(message.at));stamp.dateTime=message.at;meta.append(stamp);}
      const body=el('div');body.className='review-chat-body';
      if(message.role==='assistant'&&global.AssistantContent)global.AssistantContent.renderInto(body,message.text);
      else body.append(el('p',message.text));
      line.append(meta,body);list.append(line);
    }
    return list;
  }
  const {windowLabels:calibrationLabels,focusLabels}=global.LearnerPreferences;
  function settingComparison(trajectory){
    const panel=el('section');panel.className='study-setting-changes';
    panel.append(el('h3','我的知点设置变化'));
    const titles={initial_configuration:'开始学习时',first_lesson_calibration:'第 1 课后',stage_review_configuration:'中段回顾后'};
    const dims=global.LearnerPreferences.dimensions;
    const label=(dim,value)=>dim.options.find(([id])=>id===value)?.[1]||'未记录';
    const columns=el('div');columns.className='study-setting-moments';
    let previous=null;
    for(const entry of trajectory){
      const moment=el('article');moment.dataset.window=entry.windowKind;
      moment.append(el('h4',titles[entry.windowKind]));
      if(!entry.values){
        const status={keep:'保留当时的六项设置',no_exposure:'还没体验到提醒，先保留设置',unsaved:'选择了调整，未找到保存记录',missing:'没有这次设置记录'};
        moment.append(el('p',status[entry.action]||'没有这次设置记录'));
        if(!['keep','no_exposure'].includes(entry.action))previous=null;
      }else{
        const changed=dims.filter(dim=>entry.values[dim.id]!==previous?.[dim.id]);
        if(previous)moment.append(el('p',changed.length?`调整了 ${changed.length} 项`:'重新保存，六项选择相同'));
        const list=el('dl');
        for(const dim of previous?changed:dims){
          const value=el('dd');
          if(previous)value.append(el('span',label(dim,previous[dim.id])+' → '));
          value.append(el('strong',label(dim,entry.values[dim.id])));
          list.append(el('dt',dim.short),value);
        }
        if(list.childElementCount)moment.append(list);
        previous=entry.values;
      }
      columns.append(moment);
    }
    panel.append(columns);return panel;
  }
  function helpExperienceReview(data,pointRows,summary){
    const section=el('section');
    section.dataset.linkedFeedback='experience';
    section.className='help-experience-review';
    const history=data.configurationHistory||[];
    const rounds=global.ReviewEvidence.rounds(data).filter(global.ReviewEvidence.isReviewable);
    const pointName=r=>(typeof getUnit==='function'&&getUnit(r.scope)?.label)||global.CoreLearningTask?.definitions?.[r.scope]?.topic||'本节课';
    const correct=pointRows.reduce((n,p)=>n+p.correct,0),total=pointRows.reduce((n,p)=>n+p.first.filter(r=>typeof r.correct==='boolean').length,0);
    const proactiveCount=rounds.filter(r=>r.initiator!=='learner').length,checksPassed=rounds.filter(r=>r.check==='correct').length;
    const answers=history.at(-1)?.answers||{},value=id=>answers[id]?.value;
    const declines=rounds.filter(r=>['declined','postponed'].includes(r.response)).length;
    let insight='回想最近一次提醒，你当时想继续自己试，还是想听知点再讲一步？';
    if(total>0&&correct<total&&value('D1')==='cautious'&&proactiveCount<=1)insight='回想检测里遇到的卡点。下次碰到类似困难时，你希望更早收到提醒，还是继续留时间自己核对？';
    else if(declines>=2&&(value('D2')==='boundary'||value('D5')==='cue'))insight='你有几次选择先自己试。下次可以把提醒间隔设长些，或让知点先询问再展开帮助。';
    else if(value('D3')==='hint'&&rounds.some(r=>r.response==='accepted')&&(correct<total||rounds.some(r=>r.check==='incorrect')))insight='看过关键线索后还可以继续练习。下次可试试“小步骤引导”或“看一个局部例子”。';
    const reminder=global.LearnerPreferences.previewFor('D1',value('D1'));
    const followup=global.LearnerPreferences.previewFor('D6',value('D6'));
    insight=[insight,reminder,followup].filter(Boolean).join(' ');
    const selectiveRounds=rounds.filter(r=>r.initiator!=='learner' && global.ReviewEvidence.configurationAt(r,history)?.answers?.D1?.value==='selective');
    const seenFocus=['slip','concept','dwell'].map(focus=>[focus,selectiveRounds.filter(r=>r.errorFocus===focus).length]).filter(([,n])=>n);
    if(seenFocus.length)insight+=' 选用这个提醒节奏时，你遇到过'+seenFocus.map(([focus,n])=>`${n} 次${focusLabels[focus]}提醒`).join('、')+'。';
    const hero=el('section');hero.className='study-review-hero';hero.append(el('h3',data.finalReview?'六节课的学习与帮助':'前三节课的学习与帮助'));
    const stats=el('div');stats.className='study-review-stat-row';
    for(const text of [total?`检测答对 ${correct} / ${total} 题`:'还没有检测成绩',`知点主动提醒 ${proactiveCount} 次`,`独立检查答对 ${checksPassed} 次`])stats.append(el('span',text));
    hero.append(stats);
    if(!data.finalReview){
      const advice=el('div');advice.className='study-review-insight';advice.append(el('h4','回想一次提醒'),el('p',insight));hero.append(advice);
    }
    section.append(hero);
    if(!rounds.length){
      const quiet=el('section');quiet.className='study-review-zero-state';quiet.append(el('h4','这段学习还没有帮助记录'),el('p','你可以在上面的表格里回看每节课的作答。'));
      if(history.length&&!data.configurationTrajectory?.some(c=>c.values))quiet.append(configurationList(history.at(-1)));
      section.append(summary,quiet);return section;
    }
    section.append(el('h3','每次帮助的完整经过'));
    const layout=el('div');layout.className='help-experience-layout';
    const sidebar=el('aside');sidebar.className='help-experience-sidebar';summary.classList.add('help-experience-results');
    sidebar.append(summary,el('h4','每次帮助'));
    const nav=el('nav');nav.className='help-experience-list';nav.setAttribute('aria-label','选择一次帮助经历');
    const pane=el('article');pane.className='help-experience-detail';pane.setAttribute('tabindex','-1');
    if(!data.example&&global.ProactiveExposure&&typeof trackLearningEvent==='function'){
      reviewMonitor=global.ProactiveExposure.createMonitor({onQualified:receipt=>{
        trackLearningEvent('study_review_episode_viewed',receipt,false).catch(()=>{});
      }});
      dialog.addEventListener('close',stopReviewExposure,{once:true});
    }
    const select=(round,index,selectedByUser=false)=>{
      dismissDetail();reviewMonitor?.clear();
      for(const item of nav.children)item.setAttribute('aria-pressed',String(item.dataset.round===round.id));
      for(const row of summary.querySelectorAll('[data-knowledge-point]'))row.classList.toggle('is-related',row.dataset.knowledgePoint===round.scope);
      const config=global.ReviewEvidence.configurationAt(round,history);
      const point=pointRows.find(p=>p.id===round.scope);
      const title=el('header');title.className='help-experience-title';
      const name=el('h4',pointName(round));
      title.append(el('span','第 '+(index+1)+' 次互动 · '+reviewTime(round.at)),name,el('p',round.initiator==='learner'?'我主动发起的讨论':[reviewPurpose[round.purpose]||'知点主动帮助',sceneNames[round.sceneType]||'学习活动'].join(' · ')));
      pane.replaceChildren(title);
      const storyEnabled=run.arm==='B'&&run.linkedFeedback&&data.causalStoryCards;
      if(storyEnabled){
        const story=el('section');story.className='study-causal-story-card';
        story.append(el('h5','回看这次帮助'));
        const sentences=global.ReviewEvidence.causalStory(round,data,{pointName:pointName(round),dimensions:global.LearnerPreferences.dimensions,firstAttempts:point?.first});
        for(const sentence of sentences)story.append(el('p',sentence));
        pane.prepend(story);
      }
      const journey=el('ol');journey.className='help-experience-journey study-episode-flow';
      const addStep=(number,title,at)=>{
        const step=el('li');step.dataset.round=round.id;step.className='study-episode-step';
        const marker=el('span',String(number));marker.className='help-journey-number';marker.setAttribute('aria-hidden','true');
        const heading=el('div');heading.className='help-journey-heading';heading.append(el('h5',title));
        if(at){const time=el('time',reviewTime(at));time.dateTime=at;heading.append(time);}
        step.append(marker,heading);journey.append(step);return step;
      };
      const configurationTags=(ids)=>{
        const row=el('div');row.className='help-setting-tags';
        for(const id of ids){
          const dim=global.LearnerPreferences.dimensions.find(d=>d.id===id);
          const value=config?.answers?.[id]?.value,option=dim?.options.find(o=>o[0]===value);
          if(!dim||!option)continue;
          const tag=el('button');tag.type='button';tag.className='help-setting-tag';
          tag.append(el('span',dim.short),el('strong',option[1]));
          reviewDetail(tag,dim.short,[option[1],global.LearnerPreferences.previewFor(id,value)]);
          row.append(tag);
        }
        return row;
      };
      const start=addStep(1,'当时遇到了什么',round.at);
      start.append(el('p',round.initiator==='learner'?'我主动提出了问题。':(focusLabels[round.errorFocus]||sceneNames[round.sceneType]||'学习活动')));
      const intervention=addStep(2,'知点怎样出现',round.offerSeenAt||round.at);
      if(round.initiator!=='learner'){
        intervention.append(configurationTags(['D1','D2']));
        if(round.trigger?.timing)intervention.append(el('p',round.trigger.timing+'，知点根据这次学习记录提供帮助。'));
        intervention.append(configurationTags(['D4','D5']));
        const appearance=round.initiator==='agent_cue'?'知点直接显示知识提示':'知点先询问要不要帮助';
        intervention.append(el('p',appearance));
      }else intervention.append(el('p','这一轮从我的提问开始。'));
      const exchange=addStep(3,'我的回应与提示',round.responseAt||round.helpSeenAt);
      exchange.append(configurationTags(['D3','D6']));
      const response={accepted:'我接受了帮助',acknowledged:'我结束了本轮帮助',declined:'我选择先自己试',postponed:'我先加入了待复盘',pending:'我还没有选择',paused:'我暂停了这个知识点的提醒',disabled:'我关闭了主动提醒'}[round.response];
      if(response)exchange.append(el('p',response+'。'));
      if(round.helpSeenAt)exchange.append(el('p','我看过这一轮的讲解。'));
      if(round.supportFollowups===0 && round.errorFocus==='slip' && config?.answers?.D6?.value==='adaptive')exchange.append(el('p','这次是细节核对。知点讲到这里，我可以回到课件试一试。'));
      else if(round.supportFollowups===1)exchange.append(el('p','看完提示后，我可以再拆一步或看个例子。'));
      for(const action of round.actions||[])if(action.label)exchange.append(el('p',action.label));
      if(round.followups)exchange.append(el('p',`我又追问了 ${round.followups} 次。`));
      const result=addStep(4,'后来的独立作答',round.checkAt);
      const verdict=el('div');verdict.className='help-journey-verdict';verdict.dataset.result=round.check||'none';
      const labels={correct:'独立检查答对了',incorrect:'独立检查还没有答对',skipped:'这次选择暂不检查',none:'这次没有独立检查记录'};
      verdict.append(reviewVerdict(round.check==='correct',labels[round.check]||labels.none,'strong'));
      if(round.scoringCorrection)verdict.append('（已按图中坐标重新核对）');
      result.append(verdict);
      const later=global.ReviewEvidence.nextFormative(round,data,point?.first||[]);
      if(later)result.append(el('p','随后提交的知识点检测 · '+(later.correct===true?'答对':later.correct===false?'答错':'待评分')));
      const takeaway=el('p','接下来的三节课，你想保留还是调整这种帮助方式？');takeaway.className='study-episode-takeaway';pane.append(journey);if(!storyEnabled&&!data.finalReview)pane.append(takeaway);
      if(config){
        const saved=el('details');saved.className='help-saved-config';saved.append(el('summary',(calibrationLabels[config.windowKind]||'当时的设置')+' · 查看六项设置 · '+reviewTime(config.at)),configurationList(config));pane.append(saved);
      }else pane.append(el('p','这轮帮助未找到对应的设置记录。'));
      reviewMonitor?.watch(exchange.querySelector('.review-chat-body')||exchange.querySelector('p')||exchange,{
        key:round.id,valid:()=>dialog.open&&section.isConnected,
        metadata:{episodeId:round.id,reviewStage:data.pendingStage?.id||'final',openedBy:selectedByUser?'selection':'initial'}
      });
      if(selectedByUser&&!data.example&&typeof trackLearningEvent==='function')trackLearningEvent('study_review_episode_selected',{runId:run?.id,episodeId:round.id,configurationRevision:config?.revision??null,reviewStage:data.pendingStage?.id||'final'},false).catch(()=>{});
    };
    for(const [i,round] of rounds.entries()){
      const card=el('button');card.type='button';card.dataset.round=round.id;
      const status=round.initiator==='learner'?'主动提问':{declined:'拒绝帮助',postponed:'加入待复盘',accepted:'接受帮助',paused:'关闭本知识点提醒',disabled:'关闭主动提醒'}[round.response]||(round.initiator==='agent_cue'?'直接提示':round.response==='pending'?'等待回应':'没有回应');
      const hint=round.check==='correct'?'独立检查答对':round.check==='incorrect'?'独立检查答错':round.check==='skipped'?'暂不检查':'';
      card.append(el('span',(i+1)+' · '+reviewTime(round.at)),el('strong',pointName(round)),el('small',[(round.initiator==='learner'?'主动提问':reviewPurpose[round.purpose]),focusLabels[round.errorFocus],status,hint].filter(Boolean).join(' · ')));
      card.onclick=()=>select(round,i,true);nav.append(card);
    }
    sidebar.append(nav);layout.append(sidebar,pane);section.append(layout);
    const first=rounds.findIndex(r=>r.initiator!=='learner');
    const index=first===-1?0:first;select(rounds[index],index);
    return section;
  }
  function unlinkedBasicReview(data,pointRows){
    const wrap=el('section');wrap.className='study-unlinked-grid';
    const quiz=el('article');quiz.append(el('h3','每节课的小测'),el('p',`答对 ${data.ordinary?.correct||0} / ${data.ordinary?.scored||0} 题`));
    for(const row of pointRows)quiz.append(resultRow((typeof getUnit==='function'&&getUnit(row.id)?.label)||row.id,row.first||row.slots||[]));
    const counts=el('article');counts.append(el('h3','使用知点的次数'));for(const [k,label] of [['proactiveShown','知点主动提醒次数'],['helpViewed','实际查看帮助次数'],['learnerAsked','主动提问次数'],['checksCompleted','完成巩固检查次数']])counts.append(el('p',`${label}：${data.basicHelpCounts?.[k]||0}`));
    if(data.finalReview)for(const phase of data.basicPhases||[])counts.append(el('small',`${phase.id==='S1'?'前':'后'}三课共看到 ${phase.proactiveShown} 次主动提醒。 `));
    const settings=el('article');settings.append(el('h3','当前使用的六项设置'));const list=el('div');list.className='study-setting-pills';for(const item of data.basicSettings||[])list.append(el('span',`${item.short}：${item.valueLabel}`));settings.append(list);wrap.append(quiz,counts);
    if(!data.configurationTrajectory?.some(c=>c.values))wrap.append(settings);
    return wrap;
  }
  function studyTimeline(data,pointRows){
    const section=el('section');section.dataset.linkedFeedback='timeline';
    section.append(el('h3','我的学习时间轴'),el('p','从上往下读。指向时间可看操作详情，同一轮帮助会一起亮起。手机点按，键盘用 Tab 查看。'));
    const events=[],history=data.configurationHistory||[];
    const add=(at,actor,title,detail,extra,details=[],roundId='')=>{if(Number.isFinite(Date.parse(at)))events.push({at,actor,title,detail,extra,details,roundId});};
    history.forEach(c=>add(c.at,c.windowKind==='common_baseline'?'系统':'我',calibrationLabels[c.windowKind]||'保存六项帮助设置','',()=>configurationList(c)));
    const rounds=global.ReviewEvidence.rounds(data).filter(global.ReviewEvidence.isReviewable);
    rounds.forEach((r,i)=>{
      const point=(typeof getUnit==='function'&&getUnit(r.scope)?.label)||'当前知识点';
      const prefix=point+' · 第 '+(i+1)+' 轮';
      const config=global.ReviewEvidence.configurationAt(r,history);
      const badge=config?'当时使用 '+reviewTime(config.at)+' 保存的设置。':'';
      const notes=[sceneNames[r.sceneType]?'所在页面：'+sceneNames[r.sceneType]:'',badge];
      const event=(at,actor,action,description,extra=[])=>add(at,actor,prefix+' · '+action,description,null,[...extra,...notes],r.id);
      if(r.initiator==='learner')event(r.at,'我','主动提问','', ['这轮讨论由你发起。']);
      else if(r.seen)event(r.offerSeenAt||r.at,'知点','发出邀请',r.triggerText||'',[
        '这次邀请出现在你的学习页上。',!r.responseAt&&roundText.response[r.response]]);
      if(r.initiator!=='learner'&&r.responseAt&&['accepted','declined','postponed','paused','disabled'].includes(r.response))event(r.responseAt,'我',roundText.response[r.response],'',[{accepted:'打开了这轮帮助。',declined:'收起邀请，继续自己做。',postponed:'已加入「路径」里的待复盘清单。',paused:'本知识点的主动提醒已关闭。',disabled:'主动提醒已关闭。'}[r.response]]);
      if(r.helpSeenAt)event(r.helpSeenAt,'知点','显示提示',r.helpExcerpt||'',[roundText.depth[r.depth]]);
      if(r.dialogue?.length)add(r.dialogue[0].at,'对话',prefix+' · 我和知点的对话','',()=>reviewDialogue(r.dialogue),notes,r.id);
      if(r.checkAt&&r.check!=='none')event(r.checkAt,'我',roundText.check[r.check],'',['这里记录使用帮助后独立完成的小题。']);
    });
    for(const p of pointRows)p.slots.forEach((r,index)=>{if(r)add(r.at,'我',((typeof getUnit==='function'&&getUnit(p.id)?.label)||p.id)+' · 提交第 '+(index+1)+' 道检测',r.correct===true?'首次作答答对':r.correct===false?'首次作答答错':'等待评分',null,attemptDetails(p.id,r,index));});
    const rail=el('ol');rail.className='study-vertical-timeline';
    for(const event of events.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))){
      const item=el('li');item.dataset.actor=event.actor;const stamp=el('time',reviewTime(event.at));stamp.dateTime=event.at;item.dataset.round=event.roundId;
      const started=Date.parse(events[0].at),mins=Math.floor((Date.parse(event.at)-started)/60000);
      reviewDetail(stamp,event.title,[event.actor+' · '+reviewTime(event.at)+' · 距本段首条记录 '+mins+' 分钟',event.detail,...event.details],event.roundId);

      item.append(stamp,el('b',event.actor),el('strong',event.title));if(event.detail)item.append(el('p',event.detail));if(event.extra)item.append(event.extra());rail.append(item);
    }
    if(rail.children.length)section.append(rail);else section.append(el('p','完成学习后，这里会按时间列出你的设置、帮助和检测记录。'));
    return section;
  }
  function linkedReview(data,pointRows=[]){
    const root=el('section');root.dataset.linkedFeedback='';root.className='study-linked-review';
    root.append(el('h3','把这次帮助连起来看'));
    const rounds=global.ReviewEvidence.rounds(data),history=data.configurationHistory||[];
    if(!rounds.length){
      root.append(el('p','这段学习还没有帮助记录。上表保留了你在各知识点的作答。'));
      const latest=[...history].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0];
      if(latest)root.append(episodeSettings(latest,'最近一次保存的设置'));
      return root;
    }
    const rail=el('div');rail.className='study-episode-rail';rail.setAttribute('role','group');rail.setAttribute('aria-label','选择一段学习经历');
    const detail=el('article');detail.className='study-episode-detail';detail.setAttribute('aria-live','polite');
    const choose=(i,userInitiated=false)=>{

      const r=rounds[i],episode=global.ReviewEvidence.episode(r,history),unit=typeof getUnit==='function'?getUnit(r.scope):null;
      const heading=el('header');heading.className='study-episode-heading';heading.append(el('h4',unit?.label||'本知识点'),el('span',reviewTime(r.at)+' · '+(sceneNames[r.sceneType]||'学习中')));detail.replaceChildren(heading);
      const settings=episodeSettings(episode.configuration,'当时启用的六项设置');
      const story=el('section');story.className='study-episode-story';
      if(r.triggerText){
        const trigger=el('div');trigger.className='study-episode-trigger';
        const rule=global.LearnerPreferences.dimensions.find(dim=>dim.id==='D1');
        const label=rule?.options.find(option=>option[0]===episode.configuration?.answers?.D1?.value)?.[1];
        if(label){const setting=el('div');setting.append(el('strong','当时的提醒条件'),el('p',label));trigger.append(setting);}
        const observation=el('div');observation.append(el('strong','这次记录到的线索'),el('p',r.triggerText));trigger.append(observation);story.append(trigger);
      }
      story.append(el('h5','接下来发生了什么'));
      const sequence=el('ol');sequence.className='study-episode-sequence';
      for(const [index,event]of episode.timeline.entries()){const item=el('li');item.dataset.tone=event.tone||'neutral';const number=el('span',String(index+1));number.className='study-episode-number';number.setAttribute('aria-hidden','true');const content=el('div');content.append(el('strong',event.title),el('p',event.text));item.append(number,content);sequence.append(item);}
      story.append(sequence);
      const point=pointRows.find(p=>p.id===r.scope);
      const later=global.ReviewEvidence.nextFormative(r,data,point?.first.slice().sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))||[]);
      if(later){
        const n=point.slots.indexOf(later)+1;
        const outcome=el('div');outcome.className='study-episode-outcome';
        outcome.append(el('strong','随后完成的知识点检测'),el('span',`${n?'第 '+n+' 题 · ':''}首次作答${later.correct===true?'答对':later.correct===false?'答错':'待评分'}`));story.append(outcome);
      }
      if(r.helpSeenAt&&r.helpExcerpt){const quote=el('blockquote',r.helpExcerpt);quote.className='study-help-excerpt';story.append(el('p','当时显示的提示（节选）'),quote);}detail.append(story,settings);
      if(userInitiated&&!data.example&&typeof trackLearningEvent==='function')trackLearningEvent('study_review_episode_selected',{runId:run?.id,episodeId:r.id,configurationRevision:episode.configuration?.revision||null,reviewStage:data.pendingStage?.id||'final'},false).catch(()=>{});
    };
    if(rounds.length>1){const label=el('label','查看另一段经历（选看）'),select=el('select');select.setAttribute('aria-label','选择一段帮助经历');rounds.forEach((r,i)=>{const unit=typeof getUnit==='function'?getUnit(r.scope):null;const option=el('option',`第 ${i+1} 次 · ${unit?.label||'帮助'} · ${roundText.response[r.response]||'主动帮助'}`);option.value=String(i);select.append(option);});select.onchange=()=>choose(Number(select.value),true);label.append(select);rail.append(label);}root.append(detail);if(rail.childElementCount)root.append(rail);choose(0);
    return root;
  }
  function surveyChoiceText(title){const text=el('span',title);text.className='study-choice-text';if(String(title).length<=9)text.classList.add('study-choice-short');return text;}
  function multiChoice(parent,q,answers){
    const field=el('fieldset');field.dataset.studyQuestion=q.id;field.append(el('legend',q.text));const row=el('div');row.className='study-rating study-multiple';
    const exclusive=q.exclusiveOptions||[],max=q.maxSelect??q.options.length;
    const selected=()=>Array.isArray(answers[q.id])?answers[q.id]:[];
    const sync=()=>{
      const values=selected(),used=values.filter(value=>!exclusive.includes(value)).length;
      for(const input of row.querySelectorAll('input')){
        const value=Number(input.value);
        input.checked=values.includes(value);
        input.disabled=!input.checked&&!exclusive.includes(value)&&used>=max;
      }
    };
    q.options.forEach((title,i)=>{
      const value=i+1,label=el('label'),input=el('input');
      input.type='checkbox';input.name='study-'+q.id;input.value=String(value);
      input.onchange=()=>{
        answers[q.id]=!input.checked?selected().filter(v=>v!==value)
          :exclusive.includes(value)?[value]:[...selected().filter(v=>!exclusive.includes(v)),value].slice(0,max);
        sync();
      };
      label.append(input,surveyChoiceText(title));row.append(label);
    });
    sync();
    field.append(row);parent.append(field);
    if(q.exclusiveOptions?.length)field.append(el('p','“'+q.exclusiveOptions.map(value=>q.options[value-1]).join('”“')+'”各自单独选择。'));
  }

  function rating(parent,id,title,answers,choices=null,notApplicable=null,notApplicableValue='na',unableToJudge=null){
    const field=el('fieldset');field.dataset.studyQuestion=id;field.append(el('legend',title));
    const row=el('div');row.className='study-rating';
    function option(text,value){
      const label=el('label'),input=el('input');
      input.type='radio';input.required=true;input.name='study-'+id;input.value=String(value);
      input.checked=answers[id]===value;
      input.onchange=()=>answers[id]=value;
      label.append(input,surveyChoiceText(text));row.append(label);
    }
    (choices||['1','2','3','4','5']).forEach((text,index)=>option(text,index+1));
    if(notApplicable)option(notApplicable,notApplicableValue);
    if(unableToJudge)option(unableToJudge,'unknown');
    field.append(row);parent.append(field);
    return field;
  }
  function textQuestion(parent,q,answers){
    const field=el('fieldset');field.dataset.studyQuestion=q.id;field.className='study-text-question';
    const scenarioTitle={scenario_timing:'情境一：什么时候出现帮助',scenario_initiative:'情境二：看过例子以后'}[q.id];
    if(scenarioTitle){
      field.classList.add('study-scenario-question');field.append(el('legend',scenarioTitle));
      const marker=q.id==='scenario_timing'?'下一阶段你建议':'你建议',split=q.text.indexOf(marker);
      const story=el('div');story.className='study-scenario-story';
      const evidence=split>=0?q.text.slice(0,split):q.text;
      // Preserve the instrument wording; only separate the observed events.
      for(const sentence of evidence.match(/[^。；]+[。；]?/g)||[])story.append(el('p',sentence));
      field.append(story);if(split>=0)field.append(el('p',q.text.slice(split)));
    }else field.append(el('legend',q.text));
    const input=el('textarea');input.rows=q.optional?2:4;input.maxLength=1500;input.setAttribute('aria-label',q.text);input.placeholder=q.placeholder||(q.optional?'可不填':'写下你的建议和理由');
    if(typeof answers[q.id]==='string')input.value=answers[q.id];
    field.append(input);
    input.required=!q.optional;
    input.oninput=()=>{answers[q.id]=input.value;};
    parent.append(field);
  }
  async function openSurvey(stage){
    if(showWithdrawal())return;
    const data=await request('survey?stage='+stage);
    // Bind the draft to the response's owner/version even when the background
    // study-state request has not finished immediately after login or reload.
    if(data.run)setRun(data.run);
    if(stage==='baseline'&&run&&!run.consentReceiptHash&&!global.LOCAL_REVIEW){await openEnrollment();return;}
    if(data.saved&&!global.LOCAL_REVIEW){if(stage==='baseline')await global.LearnerSetup.resumePreparation();else await openTasks();return;}
    if(stage==='final'&&run.pendingConfiguration?.stage==='final'){dialog?.close();await global.LearnerSetup.open();return;}
    if(stage==='final'&&!run.finalReviewAt&&!global.LOCAL_REVIEW){await openReview();return;}
    const answers=formDraft('survey:'+stage,data.saved?.answers||{});
    const consent=stage==='baseline'?await request('consent'):null;
    const d=modal(stage==='baseline'?'学习前问卷':stage==='followup'?'随访问卷':'当天结束 · 学习体验');
    d.dataset.surveyStage=stage;
    d.classList.add('study-survey-dialog');
    global.Rehearsal?.trackStage(d,stage);
    if(consent?.receipt){const signed=el('details');signed.append(el('summary',consent.receipt.signatureMethod==='synthetic_team_receipt'?'查看参与确认':'知情同意（已签署，可查看或保存副本）'));renderConsent(signed,consent.receipt.document,consent.receipt);d.append(signed);}
    if(stage==='baseline'&&run?.previousRunId)d.append(el('p','这是新开始的一轮学习。此前的答题、笔记与设置仍保留在上一轮记录中。'));
    const baselineIntro=data.items.some(q=>q.code==='B07')
      ?'请按现在的经验和想法填写。先回想过去 30 天使用 AI 的情况，再回答独立做题、借助 AI 学习时的把握，以及你对主动帮助的预期。'
      :'请回想使用 AI 的经历，填写你对帮助的预期，以及独立完成数学任务的把握。';
    d.append(el('p',stage==='baseline'?baselineIntro:stage==='followup'?'请回想从上次学习结束到今天测验前的额外学习，以及今天完成任务的情况。':'请回想今天这次学习，按每题的选项填写。'));
    const companionNote=el('p','注：问卷中提到的“主动式 AI 学习助手”即你在本次学习中使用的“知点”。');
    companionNote.className='study-survey-note';
    d.append(companionNote);
    d.append(el('p','请完成必答题；标注选填的内容可留空。填写会自动保存在当前浏览器，稍后可继续。'));
    let section=null;
    for(const q of data.items){
      if(q.section&&q.section!==section){
        section=q.section;
        d.append(el('h3',stage==='followup'&&section==='这三天的学习'?'两次到访之间的学习':section));
        if(q.type==='text'&&!q.optional)d.append(el('p','没有标准答案，写出你的建议和理由即可，两三句话就够。'));
      }
      if(q.type==='text'){textQuestion(d,q,answers);continue;}
      if(q.type==='multi_choice'){multiChoice(d,q,answers);continue;}
      const choices=q.type==='choice'?q.options:q.responseLabels||null;
      if(!q.unableToJudgeLabel&&q.notApplicableValue!=='unknown'&&answers[q.id]==='unknown')delete answers[q.id];
      const field=rating(d,q.id,q.text+(choices?'':'（'+q.scale+'）'),answers,choices,q.allowNotApplicable?q.notApplicableLabel:null,q.notApplicableValue,q.unableToJudgeLabel);
      if(q.type!=='choice'&&(choices?.length??5)===5)field.classList.add('study-five-point');
    }
    const syncConditions=()=>{
      for(const q of data.items.filter(q=>q.showIf)){
        const field=d.querySelector('[data-study-question="'+q.id+'"]');
        if(!field)continue;
        const choice=answers[q.showIf.id];
        field.hidden=!(q.showIf.values||[q.showIf.value]).includes(choice);
        if(stage==='baseline'&&field.hidden&&choice!==undefined&&answers[q.id]!==undefined){
          answers[q.id]=undefined;
          field.querySelectorAll('input').forEach(input=>{input.checked=false;});
        }
      }
    };
    d.addEventListener('change',syncConditions);syncConditions();
    d.append(button('保存并继续',async()=>{await request('survey',{stage,answers,instrumentVersion:(stage==='baseline'&&run.teamBaselineInstrumentVersion)||run.instrumentVersion});clearDraft('survey:'+stage);dialog.close();if(stage==='baseline')await global.LearnerSetup.resumePreparation();else await openTasks();}),button('稍后继续',()=>{dialog.close();if(stage==='baseline'&&typeof switchView==='function')switchView('home');}));show();
  }
  async function openTasks(){
    if(showWithdrawal())return;
    if(global.StudyEntry.arm==='assigned'&&!run){
      try{setRun((await request('state')).run);}
      catch(error){if(error.code!=='study_enrollment_required')throw error;await openEnrollment();return;}
    }
    const data=await request('state');setRun(data.run);if(showWithdrawal())return;const d=modal('问卷与后续任务');
    if(run.previousRunId)d.append(button('查看上一轮记录',async()=>{
      const previous=await request('previous'),view=modal('上一轮体验记录');
      view.append(el('p',`本页只读。上一轮共保存 ${previous.results.length} 道题的作答；原笔记和配置仍保存在该轮次中。`));
      for(const phase of ['pre','formative','post']){const rows=previous.results.filter(r=>r.phase===phase);if(rows.length)view.append(el('p',`${{pre:'前测',formative:'知识点检测',post:'后测'}[phase]}：已保存 ${rows.length} 题。`));}
      view.append(button('返回本轮任务',openTasks));await show();
    }));
    if(run.consentReceiptHash)d.append(button('查看参与确认',()=>openEnrollment()));
    const firstSessionDone=run.finalSurveyAt||run.firstSessionClock?.expired;
    if(data.preparation.stage!=='ready'&&!firstSessionDone){
      d.append(el('p','先填学习前问卷并独立完成前测，再熟悉知点的用法，开始学第一节。'),
        button('继续准备',async()=>{dialog.close();await global.LearnerSetup.resumePreparation();}));
    }else if(!firstSessionDone&&data.posttestComplete){
      d.append(button(run.finalReviewAt?'填写学习体验问卷':'先回顾两阶段，再填写问卷',()=>run.finalReviewAt?openSurvey('final'):openReview()));
    }else if(!firstSessionDone){
      d.append(el('p','完成六节课和数学后测后，请回到这里填写学习体验问卷。'));
    }
    const j=data.regulation||data.judgment;
    if(firstSessionDone||global.LOCAL_REVIEW){
      const panel=el('section');panel.className='study-followup';
      d.querySelector('h2').after(panel);
      const remaining=Date.parse(j.unlockAt)-(Date.parse(j.serverNow)||Date.now());
      const waiting=!global.LOCAL_REVIEW&&(!Number.isFinite(remaining)||remaining>0);
      const finished=['submitted','expired','review_closed'].includes(j.status);
      if(run.followupSurveyAt){
        panel.append(el('h3','后续任务已完成'),el('p','随访问卷已保存，感谢你的参与。'));
        if(data.finalFeedback?.available)panel.append(button('查看独立测量反馈',openFinalFeedback));
        else if(data.finalFeedback?.reason)panel.append(el('p',data.finalFeedback.reason));
      }else if(finished){
        panel.append(el('h3','还剩最后一份问卷'),el('p',j.status==='expired'?'调节任务时间已到，已完成的部分已保存。':'调节任务已保存。'),
          button('填写随访问卷',()=>openSurvey('followup')));
      }else if(waiting){
        const oneDay=data.posttestComplete&&j.delayHours===24;
        panel.dataset.state='waiting';
        panel.append(el('h3',oneDay?'今天的任务已完成，请在一天后回来':'今天的任务已完成，请按时回来'));
        if(Number.isFinite(remaining)){
          const time=el('time');time.dateTime=j.unlockAt;
          const opening=new Date(Math.ceil(Date.parse(j.unlockAt)/1000)*1000);
          time.textContent=opening.toLocaleString('zh-CN',{month:'long',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})+' 开放（本地时间）';
          panel.append(time);
        }
        const login=run.mode==='formal'?'用原 CQ 编号登录':'回到本次学习账号';
        panel.append(el('p',(oneDay?'数学后测提交满 24 小时后，':'开放后，')+login+'，从头像菜单进入「问卷与后续任务」。'),
          el('p','先完成延迟检测和数学应用题，再做调节任务，最后填写随访问卷。'),button('刷新开放状态',openTasks));
        if(remaining>0&&remaining<2147483647){
          const refresh=setTimeout(()=>{
            if(d.open&&panel.isConnected)openTasks().catch(()=>panel.append(el('p','请点击刷新开放状态。')));
          },remaining+100);
          d.onclose=()=>clearTimeout(refresh);
        }
      }else{
        panel.append(el('h3','后续任务已开放'));
        if(j.status==='locked'||global.LOCAL_REVIEW){
          const stage=j.nextOutcome?.id||'retention';
          const label=stage==='transfer'?'近迁移应用题':'延迟概念检测';
          panel.append(el('p','依次完成延迟概念检测、近迁移应用题、调节任务和随访问卷。'),
            button((j.nextOutcome?.status==='active'?'继续':'进入')+label,async()=>{dialog.close();await global.KnowledgeAssistant.openOutcomeStage(stage);}));
        }
        if(['available','active'].includes(j.status)){
          panel.append(button((j.status==='active'?'继续':'开始')+(data.regulation?'调节任务':'学习帮助情境'),async()=>{dialog.close();await openJudgment();}));
        }
      }
    }
    if(data.posttestComplete&&run.finalReviewAt)d.append(button(run.linkedFeedback?'比较两阶段的配置与学习经历':'回顾两阶段学习结果',openReview));
    if(run.mode==='preview'){
      const restart=async()=>{
          const previous=run.id,confirm=modal('重新开始一次学习');confirm.append(el('p','确认后将从学习前问卷和独立前测重新开始。本轮的答题、笔记和设置会保留，可在后续任务中查看上一轮记录。'),
            button('确认从头开始',async()=>{await request('preview/new',{previousRunId:previous});location.reload();}),button('返回本轮任务',openTasks));await show();
        };
      if(run.previewProtocolUpdateAvailable){const update=el('aside');update.className='study-preview-update';update.append(el('p','本轮保留旧版题目与记录；审阅新版请开始新一轮体验。'),button('开始新一轮体验（保留本轮记录）',restart));d.append(update);}
      else{const optional=el('details');optional.append(el('summary','需要重新开始时'),el('p','可从头开始另一轮学习。本轮记录会保留；继续当前任务无需重新开始。'),button('重新开始一次学习（当前记录保留）',restart));d.append(optional);}
    }
    d.append(button('返回学习',()=>dialog.close()));show();
  }
  async function openFinalFeedback(){
    if(showWithdrawal())return;
    const feedback=await request('final-feedback'),d=modal('独立测量教学反馈');
    d.append(el('p','以下内容对应本轮保存的作答。未作答题目不会显示答案。'));
    for(const phase of feedback.phases){
      d.append(el('h3',phase.label));
      const unavailable=phase.items.flatMap((item,index)=>item.submitted?[]:[index+1]);
      if(unavailable.length)d.append(el('p',`未保存作答：第 ${unavailable.join('、')} 题。`));
      for(const [index,item] of phase.items.entries()){
        if(item.submitted){
          const section=el('section');section.append(el('h4',`第 ${index+1} 题 · ${item.prompt}`));
          if(item.correct===true)section.append(reviewVerdict(true));
          if(item.figure&&typeof renderAssessmentFigure==='function'){const figure=el('div');figure.innerHTML=renderAssessmentFigure(item.figure);section.append(figure);}
          section.append(el('p','你的作答：'+(item.response||'未作答')),el('p','参考答案：'+(item.correctAnswer||'等待人工评分')));
          if(item.explanation)section.append(el('p','解析：'+item.explanation));
          d.append(section);
        }
      }
    }
    for(const stage of feedback.delayed){
      d.append(el('h3',stage.label));
      for(const item of stage.review?.items||[]){
        const section=el('section');section.append(el('h4',item.prompt),el('p','你的作答：'+item.responseLabel));
        if(stage.review.answersReleased){
          if(item.isCorrect===true)section.append(reviewVerdict(true));
          section.append(el('p','参考答案：'+(item.correctOptionLabel||'未提供')));
          if(item.explanation)section.append(el('p',item.explanation));
        }
        if(item.figure&&typeof renderAssessmentFigure==='function'){const figure=el('div');figure.innerHTML=renderAssessmentFigure(item.figure);section.append(figure);}
        d.append(section);
      }
    }
    d.append(button('返回后续任务',openTasks));await show();
  }
  async function openJudgment(){
    if(showWithdrawal())return;
    if(run?.regulationVersion){attempted.add('judgment');dialog?.close();return global.RegulationTransferUI.open();}
    let task=await request('judgment');if(task.status==='available')task=await request('judgment',{action:'start'});if(task.status!=='active')throw new Error(task.status==='submitted'?'配置判断已经提交':task.reason);
    attempted.add('judgment');judgmentActive=true;global.KnowledgeAssistant.refreshSupportSurface();const d=modal('学习帮助情境：怎样选择帮助');
    d.append(el('p','请独立回答下列情境。没有要求你一定多用或少用AI：请说明保持还是调整、依据是什么、之后观察什么。不会可写“暂时无法判断”。草稿会自动保存，离开后可继续。'));
    const answers={...task.draft};let timer=0,saving=Promise.resolve(),closed=false,pendingWrite=null;
    const status=el('p');status.setAttribute('role','status');
    function persist(){saving=saving.catch(()=>{}).then(async()=>{
      status.textContent='正在保存草稿…';
      // Reuse an unacknowledged write before sending later edits with a new revision.
      if(pendingWrite){task=await request('judgment',pendingWrite);pendingWrite=null;}
      pendingWrite={action:'draft',answers:{...answers},outsidePractice:extra.value,revision:task.revision,requestId:crypto.randomUUID()};
      task=await request('judgment',pendingWrite);pendingWrite=null;status.textContent='草稿已保存';
    });return saving;}
    for(const q of task.items){const field=el('fieldset');field.append(el('legend',q.focus),el('p',q.prompt));const input=el('textarea');input.rows=4;input.maxLength=3000;input.dataset.judgment=q.id;input.setAttribute('aria-label',q.focus);input.value=answers[q.id]||'';input.oninput=()=>{answers[q.id]=input.value;clearTimeout(timer);timer=setTimeout(()=>{if(!closed)persist().catch(e=>status.textContent=e.message);},700);};field.append(input);d.append(field);}
    const extra=el('textarea');extra.rows=2;extra.maxLength=1000;extra.setAttribute('aria-label','课外练习情况');extra.placeholder='从上次学习到现在，是否另外练习过？大约多久、用了什么资源？没有可写“没有”。';extra.value=task.outsidePractice||'';extra.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{if(!closed)persist().catch(e=>status.textContent=e.message);},700);};d.append(el('p','最后补充一下三天内的额外学习情况（可不填）：'),extra,status);
    const leave=async()=>{clearTimeout(timer);await persist();closed=true;dialog.close();};
    d.append(button('保存草稿，稍后继续',leave),button('提交情境回答',async()=>{clearTimeout(timer);await persist();const result=await request('judgment',{action:'submit',answers,revision:task.revision,outsidePractice:extra.value});judgmentActive=result.status==='active';closed=true;dialog.close();global.KnowledgeAssistant.refreshSupportSurface();await openTasks();}));
    d.oncancel=e=>{e.preventDefault();leave().catch(err=>status.textContent=err.message);};show();
  }
  function renderConsent(parent,doc,receipt){
    if(receipt?.signatureMethod==='verified_wjx'){parent.append(el('p','已在问卷星完成签署。主试核验时间：'+new Date(receipt.verifiedAt).toLocaleString('zh-CN')+'。'),el('p','同意书版本：'+doc.version));return;}
    if(receipt?.signatureMethod==='synthetic_team_receipt'){parent.append(el('p','已确认进入本次学习。'));return;}
    if(receipt?.signatureMethod==='rehearsal_only'){parent.append(el('p','当前为审核体验。'));return;}
    for(const [heading,text] of doc.sections){const section=el('section');section.append(el('h3',heading),el('p',text));parent.append(section);}
    parent.append(el('small','同意书版本：'+doc.version));
    if(receipt){
      parent.append(el('p','参与者姓名：'+receipt.participantName),el('p','电子签名：'+receipt.signature),el('p','签署时间：'+new Date(receipt.signedAt).toLocaleString('zh-CN')));
      parent.append(button('保存签署副本',()=>{const text=[doc.title,...doc.sections.flat(),`姓名：${receipt.participantName}`,`电子签名：${receipt.signature}`,`签署时间：${receipt.signedAt}`,`同意书版本：${doc.version}`,`记录校验：${receipt.receiptHash}`].join('\n\n');const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'})),a=el('a');a.href=url;a.download='知情同意签署副本.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}));
    }
  }
  async function openEnrollment(){
    const existing=Boolean(run),data=await request(existing?'consent':'enrollment-document'),receipt=data.receipt,doc=receipt?.document||data.document;
    const d=modal(receipt?'已签署的知情同意书':'参与确认与学习前问卷');d.dataset.consentForm='';
    if(receipt){renderConsent(d,doc,receipt);d.append(button('返回',()=>d.close()));await show();return;}
    const preview=run?.mode==='preview',linkedRegistration=!preview&&Boolean(data.registrationReady),form=el('form'),label=el('label','主试发放的 CQ 编号'),code=el('input');
    d.querySelector('h2').textContent=window.CQ_TEAM_CHANNEL==='sequence'?'学习前问卷':preview?'体验学习前问卷':linkedRegistration?'参与确认与学习前问卷':'凭 CQ 编号进入实验';
    d.append(el('p',window.CQ_TEAM_CHANNEL==='sequence'?'请按平时的方式学习。遇到困难时，可以问知点，也可以先自己试。':preview?'使用体验账号熟悉这段流程。':linkedRegistration?'报名编号已在注册时核验。请完成参与确认和学习前问卷。':'已在问卷星签署并收到编号的同学，请输入主试发给你的编号。'));
    if(linkedRegistration && window.CQ_TEAM_CHANNEL==='sequence' && state.participant?.nickname){
      d.append(el('p','你的登录编号是 '+state.participant.nickname+'。保存这个编号，下次可以用它和刚设置的密码继续。'));
    }
    if(!preview&&!linkedRegistration){code.name='cqCode';code.autocomplete='off';code.maxLength=32;code.required=true;label.append(code);form.append(label);}
    const enter=button(preview?'进入体验':linkedRegistration?'确认并继续':'核对编号并继续',async()=>{
      if(!form.reportValidity())return;
      const result=await request(preview?'consent':'enroll',preview?{preview:true}:linkedRegistration?{}:{code:code.value.trim()});
      setRun(preview?result.run:result);
      if(!existing){
        multiSceneLearningRoute=null;courseIndex=null;
        await loadMultiSceneLearningRoute();buildCurriculum();
        await hydrateLearningState({replace:true});renderAll();
      }
      await openSurvey('baseline');
    });
    form.className='study-consent-signature';form.append(enter);form.onsubmit=e=>{e.preventDefault();if(!enter.disabled)enter.click();};d.append(form,button('暂不参加',()=>{d.close();if(typeof switchView==='function')switchView('home');}));await show();
  }
  function probeIcon(){
    const ns='http://www.w3.org/2000/svg',icon=document.createElementNS(ns,'svg');
    icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');icon.classList.add('study-experience-icon');
    for(const [tag,attrs]of [['path',{d:'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.6c-.5.4-1.3.1-1.3-.6V16A2.5 2.5 0 0 1 4 13.5z',fill:'currentColor'}],['path',{d:'M12 6.3l1.1 2.3 2.5.3-1.9 1.7.5 2.5L12 11.9l-2.2 1.2.5-2.5-1.9-1.7 2.5-.3z',fill:'#fff'}]]){const n=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))n.setAttribute(k,v);icon.append(n);}
    return icon;
  }
  async function showProbe(p){
    const identity=snapshot.ownerKey;
    const claim=await request('probe-claim',{id:p.id});if(!claim.claimed)return;
    if(snapshot.ownerKey!==identity)return;
    probePanel?.remove();const d=el('section'),draftSlot='probe:'+p.id,answers=formDraft(draftSlot,{id:p.id,usefulness:null,timing:null,disruption:null,note:''});
    probePanel=d;d.id='study-experience-prompt';d.setAttribute('aria-label','帮助体验反馈');
    const status=el('p');status.setAttribute('role','status');
    const action=(text,fn)=>{const b=el('button',text);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};return b;};
    const close=async skipped=>{await request('probe',{...answers,skipped});clearDraft(draftSlot);d.remove();if(probePanel===d)probePanel=null;};
    const invitation=el('div'),form=el('form');invitation.className='study-experience-invitation';form.hidden=true;
    invitation.append(probeIcon(),el('strong','刚才的帮助合适吗？'));
    invitation.append(action('反馈一下',()=>{invitation.hidden=true;form.hidden=false;d.dataset.expanded='true';form.querySelector('button')?.focus();}),action('暂不反馈',()=>close(true)));
    const heading=el('header'),title=el('div');title.className='study-experience-title';title.append(probeIcon(),el('strong','刚才的帮助体验'));heading.append(title,action('关闭',()=>close(true)));form.append(heading);
    form.append(el('p',`${new Date(p.at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})} · ${sceneNames[p.sceneType]||'当前知识点'}中的${p.kind}`));
    for(const [key,title,ends]of [['usefulness','这次询问或帮助对你有用吗？','1 完全没用—5 很有用'],['timing','它出现的时机合适吗？','1 很不合适—5 很合适'],['disruption','它打断了你的学习吗？','1 完全没有—5 非常明显']]){
      const field=el('fieldset');field.append(el('legend',title),el('small',ends));const row=el('div');row.className='study-rating';
      for(const value of [1,2,3,4,5]){const b=action(String(value),()=>{answers[key]=value;for(const x of row.children)x.setAttribute('aria-pressed',String(x===b));});b.setAttribute('aria-pressed',String(answers[key]===value));b.setAttribute('aria-label',`${title} ${value}`);row.append(b);}field.append(row);form.append(field);
    }
    const note=el('textarea');note.rows=2;note.maxLength=600;note.value=answers.note||'';note.placeholder='想补充的经历（选填）';note.setAttribute('aria-label','补充帮助经历');note.oninput=()=>answers.note=note.value;form.append(note,action('保存反馈',()=>close(false)));
    form.onsubmit=e=>e.preventDefault();d.append(invitation,form,status);document.querySelector('.classroom-footer').prepend(d);
  }
  async function tick(){
    if(!snapshot?.signedIn||!state.authToken||loading||Date.now()-lastPoll<5000||document.hidden)return;
    loading=true;lastPoll=Date.now();const identity=snapshot.ownerKey;
    try{const data=await request('state');if(snapshot.ownerKey!==identity)return;setRun(data.run);install();if(data.run?.status==='withdrawn')return;
      if(snapshot.active&&!dialog?.open&&!document.querySelector('dialog[open]')&&(data.judgment?.status==='active'||data.regulation?.status==='active')&&!attempted.has('judgment')){await openJudgment();return;}
      if(data.probe&&snapshot.active&&!snapshot.locked&&!snapshot.check&&!snapshot.offer&&!snapshot.prompt&&!global.TaskSupport?.hasConversation(snapshot)&&!global.SupportCycleUI?.active(snapshot.supportCycle)&&!global.SupportCycleUI?.interactionBusy&&!dialog?.open&&!document.querySelector('dialog[open]')&&!attempted.has(data.probe.id)){
        attempted.add(data.probe.id);await showProbe(data.probe);
      }
    }catch(e){if(e.code==='study_enrollment_required'&&global.StudyEntry.arm==='assigned'&&!run&&!dialog?.open&&!attempted.has('enroll')){attempted.add('enroll');openEnrollment();}}finally{loading=false;}
  }
  function recordFollowupFocus(phase,event){
    if(!r37()||!state.authToken||run?.status==='withdrawn')return;
    fetch('api/study/followup-focus',{method:'POST',keepalive:true,
      headers:{Authorization:`Bearer ${state.authToken}`,'Content-Type':'application/json'},
      body:JSON.stringify({phase,event,eventId:crypto.randomUUID()})}).catch(()=>{});
  }
  const followupFocus=event=>{
    const regulation=global.RegulationTransferUI?.active;
    const survey=dialog?.open&&dialog.classList.contains('study-survey-dialog')&&dialog.dataset.surveyStage==='followup';
    if(regulation||survey)recordFollowupFocus(regulation?'regulation':'followup',event);
  };
  global.addEventListener('blur',()=>followupFocus('blur'));
  global.addEventListener('focus',()=>followupFocus('focus'));
  document.addEventListener('visibilitychange',()=>followupFocus(document.hidden?'hidden':'visible'));
  const r37=()=>Boolean(run?.structuredStageGate||['learner-design-feedback-functions-r37','learner-design-feedback-functions-r38'].includes(run?.studyVersion));
  async function updatePhaseClock(unitId){
    if(!r37()||!run?.id||global.KnowledgeAssistant?.pendingIndependentCheck?.())return;
    if(!global.StudyStages?.stages.some(stage=>stage.points.includes(unitId)))return;
    // The server records phase and lesson entry for the study timeline.
    await request('phase-clock',{unitId},{attempts:1}).catch(()=>null);
  }
  async function openPhaseEffort(stage,next){
    const {item,receipt}=await request('phase-effort',{stage});
    if(receipt){effortDone.add(run.id+':'+stage);await next();return;}
    const d=modal('这一阶段的学习感受'),answers={};
    rating(d,item.id,item.text,answers,item.options);
    const status=el('p');status.setAttribute('role','status');d.append(status);
    d.append(button('保存并继续',async()=>{
      if(!answers[item.id])throw new Error('请选择 1 到 9 中的一项。');
      try{await request('phase-effort',{stage,value:answers[item.id]});}
      catch(error){if(error.code!=='study_independent_check_pending')throw error;d.close();await restoreStudyCheck();return;}
      effortDone.add(run.id+':'+stage);d.close();await next();
    }));
    await show();
  }
  const effortDone=new Set();
  let effortRequest=null;
  async function restoreStudyCheck(){
    await global.KnowledgeAssistant.reloadLearnerPolicy();
    await global.KnowledgeAssistant.resumeIndependentCheck();
  }
  function gateEffort(stage,target){
    const key=run.id+':'+stage;
    if(run.phaseEffortStages?.includes(stage)||effortDone.has(key))return true;
    if(!snapshot?.loaded||global.KnowledgeAssistant?.pendingIndependentCheck?.()||effortRequest||dialog?.open)return false;
    effortRequest=openPhaseEffort(stage,async()=>{
      if(stage==='S1'&&!run.reviewedStages?.includes('S1')){
        pendingUnit=target;await openReview();
      }else selectUnit(target);
    }).catch(async error=>{
      if(error.code==='study_independent_check_pending'){await restoreStudyCheck();return;}
      const d=modal('继续本阶段');
      d.append(el('p',error.message),button('返回',()=>d.close()));show();
    }).finally(()=>{effortRequest=null;});
    return false;
  }
  function completedStudyCheck(pointId) {
    const id = pointId + '-formative';
    return state.submittedQuizzes?.includes(id) || (typeof agenticIsSkipped === 'function' && agenticIsSkipped(id));
  }
  function pendingStageLabel(unit){
    if(global.LOCAL_REVIEW||!run||unit?.assessmentPhase!=='formative')return '';
    const stage=global.StudyStages.stages.find(item=>item.points.at(-1)+'-formative'===unit.id);
    if(!stage||!stage.points.every(completedStudyCheck))return '';
    if(r37()&&!run.phaseEffortStages?.includes(stage.id)&&!effortDone.has(run.id+':'+stage.id))return '填写本阶段学习感受';
    if(run.pendingConfiguration?.stage===stage.id)return '完成帮助设置';
    if(stage.review&&!run.reviewedStages?.includes(stage.id))return '进入阶段回顾';
    return '';
  }
  function allowsUnit(unit, { silent = false, stage: stageId } = {}) {
    if (global.LOCAL_REVIEW) return true;
    if (run?.status === 'withdrawn') {
      if (!silent) showWithdrawal();
      return false;
    }
    if (!run || !unit?.id) return true;
    const check = global.KnowledgeAssistant?.pendingIndependentCheck?.();
    if (check) return unit.id === check.unitId;
    const stages = global.StudyStages;
    for (const stage of stages.stages) {
      if ((stageId && stage.id !== stageId) || !stages.crosses(stage, unit.id)) continue;
      if (!stage.points.every(completedStudyCheck)) return false;
      if (r37() && !run.phaseEffortStages?.includes(stage.id) && !effortDone.has(run.id + ':' + stage.id)) {
        if (!silent) gateEffort(stage.id, unit.id);
        return false;
      }
      if (run.pendingConfiguration?.stage === stage.id) {
        if (!silent) {
          pendingUnit = unit.id;
          global.LearnerSetup.open();
        }
        return false;
      }
      if (stage.review && !run.reviewedStages?.includes(stage.id)) {
        if (!silent) {
          pendingUnit = unit.id;
          if (!dialog?.open) openReview().catch(() => {});
        }
        return false;
      }
    }
    return true;
  }
  async function resumeAfterConfiguration(stage){
    if(!run||run.pendingConfiguration)return;
    if(run.finalReviewAt&&!run.finalSurveyAt){await openSurvey('final');return;}
    const target=pendingUnit||global.StudyStages.reviews.find(r=>r.id===stage)?.next;
    pendingUnit=null;
    if(target)selectUnit(target);
  }
  global.ThreeArmStudyUI=Object.freeze({openFinalFeedback,setRun,openReview,openSurvey,openTasks,openJudgment,openPhaseEffort,updatePhaseClock,recordFollowupFocus,allowsUnit,pendingStageLabel,resumeAfterConfiguration,request,get run(){return run;},get judgmentActive(){return judgmentActive||Boolean(global.RegulationTransferUI?.active||run?.regulationActive);}});
  global.addEventListener('cq:proactive-state',e=>{snapshot=e.detail;if(probePanel)probePanel.hidden=!snapshot.active||snapshot.locked||Boolean(snapshot.check||snapshot.offer||snapshot.prompt||global.TaskSupport?.hasConversation(snapshot)||global.SupportCycleUI?.active(snapshot.supportCycle));if(snapshot.ownerKey!==lastOwner){const changed=Boolean(lastOwner);lastOwner=snapshot.ownerKey;if(changed){dialog?.close();probePanel?.remove();probePanel=null;attempted.clear();seenReviews.clear();for(const k of Object.keys(surveyDrafts))delete surveyDrafts[k];run=null;global.FirstSessionBudget?.update(null);judgmentActive=false;pendingUnit=null;}}install();if(state.participant?.study?.status==='withdrawn'&&state.participant.participantId===state.participant.study.id){if(run?.status!=='withdrawn'||run.id!==state.participant.study.id)setRun(state.participant.study);else showWithdrawal();return;}syncReview();tick();});
  setInterval(tick,5000);
})(window);
