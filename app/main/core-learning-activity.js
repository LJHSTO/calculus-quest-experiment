(function(root){
  'use strict';
  const contract=root.CoreLearningTask;
  const element=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
  const svgNode=(tag,attrs,text)=>{const node=document.createElementNS('http://www.w3.org/2000/svg',tag);Object.entries(attrs).forEach(([k,v])=>node.setAttribute(k,v));if(text!==undefined)node.textContent=text;return node;};
  const freshAttemptId=()=>root.crypto?.randomUUID?.()||('core-'+Date.now()+'-'+Math.random().toString(36).slice(2,10));
  const storageId=unit=>{
    const participantId=state.participant?.participantId||'';
    // On a fresh-device login, participantId is already the run ID. The
    // separate study request hydrates a little later than the saved lesson.
    const runId=root.ThreeArmStudyUI?.run?.id||state.participant?.study?.id||participantId;
    return ['cq-core-task-v1',participantId,runId,
      typeof learningSnapshotGeneration==='number'?learningSnapshotGeneration:0,unit.id].join(':');
  };
  const empty=()=>({version:contract.version,attemptId:freshAttemptId(),prediction:'',comparison:[],verification:'',attempts:[],observed:false,extensionOpen:false});
  const pendingAdvance=new Map();
  const receiptRequests=new Map();
  const readLocalOriginal=key=>{try{return JSON.parse(localStorage.getItem(key)||'null');}catch{return null;}};
  function originalSceneVersion(unit){
    if(!contract.originalScenes?.[unit?.id])return '';
    const bucket=state.analytics?.interactionEvidence?.[unit.id],base=storageId(unit)+':';
    const prior=bucket?.coreOriginal;
    if([contract.originalVersion,contract.legacyOriginalVersion].includes(prior?.version)&&prior.owner===base+prior.version
      &&(prior.version===contract.originalVersion||prior.events?.length))return prior.version;
    for(const version of [contract.originalVersion,contract.legacyOriginalVersion]){
      const local=readLocalOriginal(base+version);
      if(local?.owner===base+version&&local.version===version&&(version===contract.originalVersion||local.events?.length))return version;
    }
    const participant=state.participant?.participantId||'',runId=root.ThreeArmStudyUI?.run?.id||state.participant?.study?.id||participant;
    const generation=typeof learningSnapshotGeneration==='number'?learningSnapshotGeneration:0;
    const native=(unit.resourceCandidates||unit.scene?.content?.knowledgePoint?.resourceCandidates||[]).find(candidate=>candidate.type===contract.originalScenes[unit.id].sceneType);
    const matchesDraftKey=key=>{
      try{const parts=JSON.parse(key.slice('cq-courseware-progress-r12:'.length));return key.startsWith('cq-courseware-progress-r12:')&&parts[0]===participant&&parts[1]===generation&&parts[2]===runId&&parts[3]===unit.id
        &&(!native||decodeURIComponent(parts[4]).endsWith('/resources/'+native.root+'/'+native.file));}catch{return false;}
    };
    const drafts=Object.entries(bucket?.nativeCoursewareDrafts||{}).filter(([key])=>matchesDraftKey(key)).map(([,saved])=>saved);
    if(!drafts.length)try{for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(matchesDraftKey(key)){const saved=readLocalOriginal(key);if(saved?.version===1)drafts.push(saved);}}}catch{}
    if(drafts.length){const latest=drafts.sort((a,b)=>(Number(b?._savedAt)||0)-(Number(a?._savedAt)||0))[0];
      return latest?._coreSceneVersion===contract.originalVersion?contract.originalVersion:contract.legacyOriginalVersion;}
    return contract.originalVersion;
  }
  function originalProgress(unit){
    if(!contract.originalScenes?.[unit?.id])return null;
    const version=originalSceneVersion(unit),key=storageId(unit)+':'+version;
    const bucket=analyticsEvidenceBucket(unit.id,{chapterId:unit.chapterId,unitType:unit.type,moduleRole:'knowledge_point'});
    const clean=p=>p?.owner===key&&p.version===version&&Array.isArray(p.events)
      ?p.events.filter(e=>e.data?.core_scene_version===version&&contract.verifyOriginalEvent(unit.id,e.data,e.eventType)&&typeof e.eventId==='string'):null;
    const existing=bucket.coreOriginal,local=readLocalOriginal(key);
    const events=new Map();
    for(const entry of [...(clean(existing)||[]),...(clean(local)||[])])events.set(entry.eventId,entry);
    const result={owner:key,version,events:contract.boundedOriginalDraft(unit.id,[...events.values()].sort((a,b)=>String(a.at).localeCompare(String(b.at))))};
    bucket.coreOriginal=result;
    return result;
  }
  function masteryState(unit){
    const bucket=analyticsEvidenceBucket(unit.id,{chapterId:unit.chapterId,unitType:unit.type,moduleRole:'knowledge_point'});
    const key=storageId(unit)+':mastery';
    if(bucket.coreStageMastery?.key===key)return bucket.coreStageMastery;
    const saved=readLocalOriginal(key);
    return bucket.coreStageMastery=saved?.key===key?saved:{key,stageId:'',assisted:{}};
  }
  function persistMastery(mastery){try{localStorage.setItem(mastery.key,JSON.stringify(mastery));}catch{}}
  function enterStage(unit,stageId,reset=false){
    if(!contract.validStage(unit?.id,stageId)||root.OperationGuide?.active)return false;
    const mastery=masteryState(unit);
    if(mastery.stageId===stageId&&!reset)return false;
    mastery.passed=false;
    mastery.stageId=stageId;persistMastery(mastery);return true;
  }
  function currentStage(unit){
    if(!contract.originalScenes[unit?.id])return {};
    const {stageId,passed}=masteryState(unit);
    return {stageId,passed};
  }
  function markStageHelp(unit){
    if(!contract.originalScenes?.[unit?.id]||unit.id!==currentUnitId||root.OperationGuide?.active)return;
    const mastery=masteryState(unit);
    if(mastery.stageId&&!mastery.assisted[mastery.stageId]){
      mastery.assisted[mastery.stageId]=true;persistMastery(mastery);
      if(typeof saveState==='function')saveState();
    }
  }
  function observeSupport(event){
    const unit=typeof getUnit==='function'?getUnit():null,snapshot=event.detail;
    if(snapshot?.unitId!==unit?.id||snapshot.sceneType==='slide'||!snapshot.signedIn)return;
    const cycle=snapshot.supportCycle;
    const evidence=snapshot.prompt?.interventionId||snapshot.reply?.id||(['offered','engaged'].includes(cycle?.status)&&cycle.content?cycle.id+':'+cycle.rounds:'');
    if(!evidence||!contract.originalScenes?.[unit?.id])return;
    const mastery=masteryState(unit);
    if(mastery.lastHelp===evidence)return;
    mastery.lastHelp=evidence;
    markStageHelp(unit);persistMastery(mastery);
  }
  root.addEventListener('cq:proactive-state',observeSupport);
  function originalResult(unit){const o=originalProgress(unit);return o&&contract.summarizeOriginal(unit.id,o.events);}
  // Older scenes could advance after an incorrect submission. Restore the
  // earliest unfinished group without manufacturing a submission on reload.
  function resumeOriginalDraft(saved){
    const unit=getUnit();
    if(!unit||saved?._coreSceneVersion!==contract.originalVersion||
      state.submittedQuizzes?.includes(unit.id+'-formative'))return saved;
    const summary=originalResult(unit);
    if(summary?.completed)return saved;
    const passed=summary?.completedStages||[];
    const game=saved.custom,simulation=saved.simulation;
    if(unit.id==='GH-01-K01'&&game?.scope===unit.id&&game.state){
      const s=game.state;
      const position=2*s.currentLevelIdx+Number(!game.pending&&s.conclusion);
      if(position<=passed.length&&game.screen!=='result-screen')return saved;
      const level=Math.floor(passed.length/2);
      const output=summary?.records.find(r=>r.admitted&&r.value.correct&&r.value.completionStage==='outputs:'+level);
      const [selectedInput,a,b]=output?.value.observed.values||[null,'',''];
      return {...saved,stageId:(output?'reason:':'outputs:')+level,fields:[],custom:{...game,screen:'game-screen',pending:false,
        feedback:[{id:'feedback',text:'请从这一步继续核对。已经通过的步骤已保留。',visible:true}],
        state:{...s,currentLevelIdx:level,selectedInput,gameActive:true,conclusion:Boolean(output),
          outA:String(a),outB:String(b),excluded:[],outputErrors:0}}};
    }
    if(simulation?.scope!==unit.id||!simulation.state)return saved;
    const s=simulation.state;
    if(unit.id==='GH-01-K02'&&s.coordinateCase+Number(s.heightAttempted)>passed.length){
      const sameCase=s.coordinateCase===passed.length;
      const state={...s,coordinateCase:passed.length,coordinateCore:true,functionType:['linear','quadratic','holeAssigned'][passed.length],
        heightAttempted:false,heightDraft:sameCase?s.heightDraft:'',ruleDraft:sameCase?s.ruleDraft:'',holeDraft:sameCase?s.holeDraft:'',started:true,ended:false,dots:[],heightFeedback:'请核对这组的读数，再提交定位。'};
      return {...saved,stageId:'height:'+passed.length,fields:sameCase?saved.fields:[],simulation:{...simulation,state}};
    }
    if(unit.id==='GH-02-K02'){
      const groups=['class:same','class:different','class:unbounded','class:same'];
      const accepted=passed.includes(groups[s.functionType]);
      const state={...s,sideSubmitted:groups.slice(0,3).flatMap((stage,i)=>passed.includes(stage)?[i]:[])};
      if(s.sideVerdict===true&&!accepted){
        state.sideVerdict=null;
        state.sideResult='请重新运行观察，再提交判断。';
        state.sideObserved=false;
      }
      return {...saved,simulation:{...simulation,state}};
    }
    return saved;
  }
  function usingLegacy(unit){
    const prior=progress(unit);
    // Preserve an already-started old task on its historical sequence.
    return Boolean(!root.LOCAL_REVIEW&&prior?.prediction&&!originalResult(unit)
      &&(!prior.complete||root.StudyEntry&&result(unit)?.correct===false));
  }
  function updateOriginalStatus(unit){
    const host=document.querySelector('[data-original-core-task]');
    const label=document.querySelector('[data-original-core-status][data-original-core-unit="'+CSS.escape(unit.id)+'"]')||host?.querySelector('[data-original-core-status]');
    if(host?.dataset.originalCoreTask!==unit.id||!label)return;
    const summary=originalResult(unit),scene=contract.originalScenes[unit.id];
    if(summary?.completed||isComplete(unit)){
      label.textContent=summary?.correct===false?'已完成全部必做尝试，有结果需要核对。':'本节互动已完成。';
      label.dataset.done='true';
    }
    else if(originalSceneVersion(unit)===contract.originalVersion){
      const total=summary?.requiredCount||(unit.id==='GH-02-K01'?2:contract.requiredOriginalStages[unit.id]?.length||1);
      label.textContent='已通过 '+(summary?.stageCount||0)+' / '+total+' 项'+(summary?.latestCorrect===false?' · 请核对后重试':'');
      delete label.dataset.done;
    }else if(unit.id==='GH-02-K02'&&summary){
      const group=summary.records.some(r=>r.value.comparisonGroup==='same');
      const different=summary.records.some(r=>r.value.comparisonGroup==='different');
      label.textContent=group&&!different?'已观察共同趋近；接下来运行跳跃间断。':different&&!group?'已观察跳跃间断；接下来运行可去间断或连续函数。':scene.completion;
    }else label.textContent=scene.completion;
  }
  function acceptOriginalEvent(unit,eventType,data,eventId){
    const attempt=contract.verifyOriginalEvent(unit?.id,data,eventType);
    if(root.OperationGuide?.active||unit?.id!==currentUnitId||!attempt)return false;
    const before=originalResult(unit),o=originalProgress(unit);
    if(!o||o.version!==data.core_scene_version||o.events.some(e=>e.eventId===eventId))return false;
    const mastery=masteryState(unit),stage=attempt.completionStage;
    const enteredBeforeAttempt=mastery.stageId===stage;
    if(!mastery.stageId&&contract.validStage(unit.id,stage))mastery.stageId=stage;
    if(stage===mastery.stageId&&attempt.kind==='attempt'){
      mastery.passed=attempt.correct===true;
      persistMastery(mastery);
    }
    const independent=attempt.kind==='attempt'&&enteredBeforeAttempt&&!mastery.assisted[stage];
    o.events.push({eventId,eventType,data,independent,at:new Date().toISOString()});
    o.events=contract.boundedOriginalDraft(unit.id,o.events);
    try{localStorage.setItem(o.owner,JSON.stringify(o));}catch{}
    const next=contract.summarizeOriginal(unit.id,o.events);
    if(next?.independentMastery)root.CoreAdvancedChallenge?.unlock(unit);
    if(next?.completed&&!before?.completed)holdForDecision(unit,{attemptId:next.attemptId});
    if(typeof saveState==='function')saveState();
    updateOriginalStatus(unit);
    root.LearningWorkspace?.refreshCoreTaskGate?.();
    return true;
  }
  function premisePayload(task,p,evidenceScope){
    return {evidence_scope:evidenceScope,task_version:contract.version,task_id:task.id,attempt_id:p.attemptId,
      independent:false,emission_source:'student',parameters:{
        prediction:p.prediction,comparison:p.comparison.map(r=>({condition:r.condition,values:[...r.values]})),
        ...(p.verification?{verification:p.verification}:{})
      }};
  }
  function validDraft(task,p,point){
    if(!p||p.version!==contract.version||typeof p.attemptId!=='string'||!Array.isArray(p.comparison)||!Array.isArray(p.attempts))return false;
    if(p.prediction&&!task.predictions.some(c=>c.id===p.prediction))return false;
    if(p.verification&&!task.answers.some(c=>c.id===p.verification))return false;
    const ids=new Set();
    if(!p.comparison.every(r=>{const c=task.conditions.find(x=>x.id===r?.condition);if(!c||ids.has(r.condition)||!Array.isArray(r.values)||c.values.length!==r.values.length||!c.values.every((v,i)=>v===r.values[i]))return false;ids.add(r.condition);return true;}))return false;
    if(p.complete&&!contract.verifyAttempt(point,premisePayload(task,p,contract.attemptScope)))return false;
    return true;
  }
  function progress(unit){
    const task=contract.definitions[unit?.id];if(!task)return null;
    const key=storageId(unit);
    state.analytics ||= {};state.analytics.interactionEvidence ||= {};
    const bucket=analyticsEvidenceBucket(unit.id,{chapterId:unit.chapterId,unitType:unit.type,moduleRole:'knowledge_point'});
    const current=bucket.coreTask?.owner===key&&validDraft(task,bucket.coreTask,unit.id)?bucket.coreTask:null;
    let saved;
    try{saved=JSON.parse(localStorage.getItem(key)||'null');}catch{}
    const local=saved?.owner===key&&validDraft(task,saved,unit.id)?saved:null;
    const newer=local&&(!current||Boolean(local.complete)>Boolean(current.complete)
      ||Boolean(local.complete)===Boolean(current.complete)&&(Date.parse(local.updatedAt||'')||0)>(Date.parse(current.updatedAt||'')||0));
    const p=newer?local:current||{...empty(),owner:key};
    bucket.coreTask=p;
    return p;
  }
  function persist(unit,p){
    if(root.OperationGuide?.active)return;
    if(p.owner!==storageId(unit))return;
    p.updatedAt=new Date().toISOString();
    try{localStorage.setItem(p.owner,JSON.stringify(p));}catch{}
    if(typeof saveState==='function')saveState();
    root.LearningWorkspace?.refreshCoreTaskGate?.();
  }
  function emit(unit,task,p,eventType,scope,detail={}){
    if(root.OperationGuide?.active||unit.id!==currentUnitId)return;
    analyticsTrack(eventType,{unitId:unit.id,source:'courseware_semantic',
      ...(eventType==='courseware_challenge_result'?{eventId:'core-task:'+p.attemptId}:{}),data:{
      ...premisePayload(task,p,scope),unitId:unit.id,sceneType:'core',resource_id:task.id,
      knowledge_point_id:unit.id,counts_as_student_evidence:true,...detail
    }});
  }
  // If a browser closed during the telemetry upload, replay the same event IDs
  // before the formative quiz. The server stores these IDs idempotently.
  async function replayCoreEvents(events,session){
    for(let start=0;start<events.length;start+=50){
      if(session&&!learningSessionIsCurrent(session))return;
      const batch=events.slice(start,start+50);
      const receipt=await apiRequest('/api/learning/events',{events:batch},{timeoutMs:12000});
      if(receipt.eventIds?.length!==batch.length)throw new Error('互动记录尚未同步完整，请重试提交。');
    }
  }
  async function ensureReceipt(unit,live=false){
    const original=originalProgress(unit);
    if(original&&contract.summarizeOriginal(unit.id,original.events)?.completed){
      const events=original.events.map(entry=>({type:'interaction',eventId:entry.eventId,payload:{
        schemaVersion:1,eventId:entry.eventId,eventType:entry.eventType,source:'courseware_semantic',unitId:unit.id,unitType:unit.type,
        chapterId:unit.chapterId,sceneType:entry.data.scene_type,timing:{clientAt:entry.at},data:entry.data
      }}));
      const key=original.owner+':'+events.map(e=>e.eventId).join(',');
      if(receiptRequests.has(key))return receiptRequests.get(key);
      const session=typeof learningSession==='function'?learningSession():null;
      const request=(async()=>{
        const flushed=live&&typeof analyticsFlushUntilSettled==='function'&&await analyticsFlushUntilSettled(12000);
        if(!flushed)await replayCoreEvents(events,session);
        if(session&&!learningSessionIsCurrent(session))return false;
        if(typeof syncLearningSnapshot==='function')await syncLearningSnapshot('original_core_task_verified');
        return true;
      })().catch(error=>{receiptRequests.delete(key);throw error;});
      receiptRequests.set(key,request);return request;
    }
    const task=contract.definitions[unit?.id],p=task&&progress(unit);
    if(!p?.complete)return false;
    const events=p.attempts.map(attempt=>{
      const record={...p,attemptId:attempt.attemptId,verification:attempt.verification||p.verification};
      const data=premisePayload(task,record,contract.attemptScope);
      const verified=contract.verifyAttempt(unit.id,data);
      if(!verified)return null;
      const eventId='core-task:'+record.attemptId;
      return {type:'interaction',eventId,payload:{
        schemaVersion:1,eventId,eventType:'courseware_challenge_result',source:'courseware_semantic',unitId:unit.id,unitType:unit.type,
        chapterId:unit.chapterId,sceneType:'core',timing:{clientAt:attempt.at},data:{...data,
          unitId:unit.id,sceneType:'core',resource_id:task.id,knowledge_point_id:unit.id,
          counts_as_student_evidence:true,is_correct:verified.correct,stage:'verification'}
      }};
    }).filter(Boolean);
    if(!events.length)return false;
    const key=storageId(unit)+':'+events.map(event=>event.eventId).join(',');
    if(receiptRequests.has(key))return receiptRequests.get(key);
    const session=typeof learningSession==='function'?learningSession():null;
    const request=(async()=>{
      const flushed=live&&typeof analyticsFlushUntilSettled==='function'&&await analyticsFlushUntilSettled(12000);
      if(!flushed)await replayCoreEvents(events,session);
      if(session&&!learningSessionIsCurrent(session))return false;
      if(typeof syncLearningSnapshot==='function')await syncLearningSnapshot('core_task_verified');
      return true;
    })().catch(error=>{receiptRequests.delete(key);throw error;});
    receiptRequests.set(key,request);
    return request;
  }
  function comparisonComplete(task,p){
    return task.groups.every(group=>p.comparison.some(row=>task.conditions.find(c=>c.id===row.condition)?.group===group));
  }
  function canContinue(unit){
    const hold=pendingAdvance.get(storageId(unit));
    return !hold||hold.until<=Date.now();
  }
  function holdForDecision(unit,p){
    const snapshot=root.KnowledgeAssistant?.designSpaceSnapshot?.();
    if(!snapshot?.loaded||!snapshot.active||snapshot.scopeKey!==unit.id||!snapshot.collectionEnabled||snapshot.muted
      ||snapshot.researchControls?.profile?.proactivity==='reactive'||snapshot.offer||snapshot.prompt
      ||root.SupportCycleUI?.active(snapshot.supportCycle))return;
    const key=storageId(unit),hold={attemptId:p.attemptId,until:Date.now()+4500};
    pendingAdvance.set(key,hold);
    setTimeout(()=>{if(pendingAdvance.get(key)===hold){pendingAdvance.delete(key);root.LearningWorkspace?.refreshCoreTaskGate?.();}},4500);
  }
  root.addEventListener('cq:core-decision-settled',event=>{
    const unit=typeof getUnit==='function'?getUnit(event.detail?.point):null;
    if(!unit)return;
    const key=storageId(unit),hold=pendingAdvance.get(key);
    if(hold?.attemptId===event.detail.attemptId){pendingAdvance.delete(key);root.LearningWorkspace?.refreshCoreTaskGate?.();}
  });
  function isComplete(unit){
    if(originalResult(unit)?.completed)return true;
    const task=contract.definitions[unit?.id],p=task&&progress(unit);
    if(!p?.complete||p.retrying)return false;
    const verified=result(unit);
    return Boolean(verified&&(!root.StudyEntry||verified.correct));
  }
  function result(unit){
    const original=originalResult(unit);if(original?.completed)return original;
    const task=contract.definitions[unit?.id],p=task&&progress(unit);
    const last=p?.attempts.at(-1);
    return p?.complete?contract.verifyAttempt(unit.id,premisePayload(task,{...p,verification:last?.verification||p.verification,attemptId:last?.attemptId||p.attemptId},contract.attemptScope)):null;
  }
  function requiresPracticeReview(unit){
    return !(state.completed||[]).includes(unit.id) && result(unit)?.correct===false;
  }
  function confirmPracticeReview(unit){
    if(!requiresPracticeReview(unit))return Promise.resolve(true);
    const dialog=element('dialog',undefined,'core-next-choice');
    const heading=element('h2','核对本节练习');
    heading.id='core-practice-review-title';dialog.setAttribute('aria-labelledby',heading.id);
    const actions=element('div',undefined,'core-next-actions');
    const retry=element('button','返回练习核对','button primary');
    const proceed=element('button','我已核对，保留作答并进入检测','button soft');
    actions.append(retry,proceed);
    dialog.append(heading,element('p','本节有作答需要调整。你可以回去重试。已核对过程中哪里出错或仍不确定时，可以带着本次记录进入本节检测。'),actions);
    (document.fullscreenElement||document.body).append(dialog);
    return new Promise(resolve=>{
      let confirmed=false;
      proceed.onclick=()=>{
        confirmed=true;
        analyticsTrack('core_practice_review_acknowledged',{unitId:unit.id,source:'classroom',data:{practiceCorrect:false}});
        dialog.close();
      };
      retry.onclick=()=>dialog.close();
      dialog.addEventListener('close',()=>{dialog.remove();resolve(confirmed);},{once:true});
      dialog.showModal();
    });
  }
  function authorizeAlternate(unit,type){
    const p=progress(unit);if(!p||!['simulation','game','mindMap','visualization3d'].includes(type))return false;
    p.alternate=type;persist(unit,p);return true;
  }
  function alternateAllowed(unit,type){return root.LOCAL_REVIEW===true||progress(unit)?.alternate===type;}
  function wasAccelerated(unit){return Boolean(progress(unit)?.lectureAccelerationAt);}
  function accelerate(unit){
    if(!root.StudyAcceleration?.eligible(unit))return false;
    const p=progress(unit);if(!p.lectureAccelerationAt){p.lectureAccelerationAt=new Date().toISOString();persist(unit,p);
      analyticsTrack('core_lecture_acceleration',{unitId:unit.id,data:{pointId:unit.id,courseVersion:contract.version,explicit:true}});}
    return true;
  }
  function openExtension(unit, origin = null){
    if(result(unit)?.correct!==true)return false;
    const original=document.querySelector('[data-original-core-task] iframe[data-courseware-frame]');
    if(original)return Boolean(root.CoreAdvancedChallenge?.open?.(unit,origin));
    const p=progress(unit);p.extensionOpen=true;if(origin&&typeof origin==='object')p.extensionOrigin=origin;persist(unit,p);
    const details=document.querySelector('[data-core-learning-task] .core-task-extension');
    if(!details)return false;
    details.open=true;details.scrollIntoView({block:'nearest',behavior:'smooth'});
    return true;
  }
  function hasFormativeSkip(unitId){
    const choice=state.knowledgeTransitionChoices?.[unitId],receipt=choice?.receipt;
    return Boolean(!root.StudyEntry&&choice?.source==='verified_core_mastery'
      &&receipt?.unitId===unitId&&receipt.generation===learningSnapshotGeneration);
  }
  function mayChooseNext(unit){
    return Boolean(!root.StudyEntry&&isSignedIn()&&!hasFormativeSkip(unit.id)
      &&(state.submittedQuizzes||[]).includes('V14-C1-pre')&&contract.firstPassMastery(originalResult(unit)));
  }
  async function chooseNext(unit){
    if(!mayChooseNext(unit))return {choice:'formative'};
    const session=learningSession();
    const current=()=>unit.id===currentUnitId&&learningSessionIsCurrent(session);
    const send=action=>apiRequest('/api/learning/core-formative-choice',{unitId:unit.id,action},{timeoutMs:12000});
    const dialog=element('dialog',undefined,'core-next-choice');
    dialog.setAttribute('aria-label','选择下一步');
    const status=element('p','正在核对前测和本节互动记录…');
    status.setAttribute('role','status');
    const actions=element('div',undefined,'core-next-actions');
    const action=(label,primary=false)=>{
      const button=element('button',label,primary?'button primary':'button soft');
      button.type='button';actions.append(button);return button;
    };
    const formative=action('完成本节检测');
    const challenge=action('选做延伸挑战');
    const skip=action('跳过检测，进入下一节',true);
    const dismiss=action('返回课件');
    challenge.hidden=skip.hidden=true;
    dialog.append(element('h2','选择下一步'),status,actions);
    (document.fullscreenElement||document.body).append(dialog);
    let selection={choice:'cancel'};
    const done=new Promise(resolve=>{
      dialog.addEventListener('close',()=>{dialog.remove();resolve(selection);},{once:true});
    });
    const finish=choice=>{selection=choice;dialog.close();};
    formative.onclick=()=>finish({choice:'formative'});
    challenge.onclick=()=>finish({choice:'challenge'});
    dismiss.onclick=()=>finish({choice:'cancel'});
    skip.onclick=async()=>{
      for(const button of actions.children)button.disabled=true;
      status.textContent='正在保存学习路径…';
      try{
        const {receipt}=await send('skip');
        if(!receipt?.id)throw new Error('未收到路径保存回执，请重试。');
        finish(current()?{choice:'continue',receipt}:{choice:'cancel'});
      }catch(error){
        status.textContent=error.message;
        for(const button of actions.children)button.disabled=false;
      }
    };
    dialog.showModal();
    ensureReceipt(unit,true).then(()=>dialog.open&&current()?send('eligibility'):null).then(data=>{
      if(!dialog.open||!current())return;
      if(!data?.eligible){finish({choice:'formative'});return;}
      status.textContent='前测客观题得分达到 83⅓%，本节必做步骤均首次答对。可以选做拓展或直接去下一节。';
      challenge.hidden=skip.hidden=false;
    }).catch(()=>{if(dialog.open)status.textContent='暂时无法核对记录。可以返回课件重试，或进入本节检测。';});
    return done;
  }
  // The unified workbench ports the original OpenMAIC sliders, graph markers,
  // and construction challenges into the existing, verified core-task contract.
  // The scene's original lecture/game/simulation remain available separately
  // through the courseware route; only the workbench emits core evidence.
  function chart(xRange,yRange,xTicks,yTicks,description){
    const W=480,H=250,L=42,R=18,T=14,B=35;
    const svg=svgNode('svg',{viewBox:`0 0 ${W} ${H}`,role:'group','aria-label':description,class:'core-task-chart'});
    const x=v=>L+(v-xRange[0])/(xRange[1]-xRange[0])*(W-L-R);
    const y=v=>H-B-(v-yRange[0])/(yRange[1]-yRange[0])*(H-T-B);
    const label=(px,py,value,attrs={})=>svg.appendChild(svgNode('text',{x:px,y:py,fill:'#536784','font-size':11,...attrs},String(value)));
    const line=(a,b,attrs={},target=svg)=>target.appendChild(svgNode('line',{x1:x(a[0]),y1:y(a[1]),x2:x(b[0]),y2:y(b[1]),stroke:'#426bad','stroke-width':2,...attrs}));
    const curve=(points,color,width=2.6,target=svg,attrs={})=>target.appendChild(svgNode('polyline',{points:points.map(([a,b])=>x(a)+','+y(b)).join(' '),fill:'none',stroke:color,'stroke-width':width,'stroke-linecap':'round','stroke-linejoin':'round',...attrs}));
    for(const tick of xTicks){line([tick,yRange[0]],[tick,yRange[1]],{stroke:'#e1e8ef','stroke-width':1});label(x(tick),H-17,tick,{'text-anchor':'middle'});}
    for(const tick of yTicks){line([xRange[0],tick],[xRange[1],tick],{stroke:'#e1e8ef','stroke-width':1});label(L-8,y(tick)+4,tick,{'text-anchor':'end'});}
    if(xRange[0]<=0&&xRange[1]>=0)line([0,yRange[0]],[0,yRange[1]],{stroke:'#91a0b4','stroke-width':1.2});
    if(yRange[0]<=0&&yRange[1]>=0)line([xRange[0],0],[xRange[1],0],{stroke:'#91a0b4','stroke-width':1.2});
    label(W-10,H-6,'x',{'text-anchor':'end','font-weight':700});label(8,T+2,'y',{'font-weight':700});
    function dot(a,b,color,{hollow=false,r=5,caption='',dy=-10,dx=0,target=svg}={}){
      if(caption)target.append(svgNode('text',{x:x(a)+dx,y:y(b)+dy,fill:color,'font-size':12,'font-weight':600,'text-anchor':'middle','paint-order':'stroke','stroke':'#fff','stroke-width':3.5},caption));
      return target.appendChild(svgNode('circle',{cx:x(a),cy:y(b),r,fill:hollow?'#fff':color,stroke:color,'stroke-width':2.3}));
    }
    return {svg,x,y,line,curve,dot,label};
  }
  const shades=Object.freeze({blue:'#245eb0',teal:'#087970',purple:'#7654b6',amber:'#b45b13',muted:'#95a3b6'});
  function bindGraphTarget(target,condition,enabled,p,record){
    if(!enabled)return;
    target.dataset.coreVisualCondition=condition.id;target.dataset.coreFocus='visual-'+condition.id;target.setAttribute('tabindex','0');target.setAttribute('role','button');
    target.setAttribute('aria-label',condition.label);target.setAttribute('aria-pressed',String(p.activeCondition===condition.id));
    target.classList.add('core-chart-target');target.addEventListener('click',()=>record(condition.id));
    target.addEventListener('keydown',event=>{if(!['Enter',' '].includes(event.key))return;event.preventDefault();record(condition.id);});
  }
  function plot(task,row,p,record){
    const box=element('figure',undefined,'core-task-visual');
    const enabled=Boolean(p.prediction)&&!root.OperationGuide?.active;
    if(!enabled){box.append(element('p','先完成预测，再动手观察。','core-task-placeholder'));return box;}
    const vals=row?.values||[];
    const readouts=()=>{const cards=element('div',undefined,'core-task-readouts');
      task.headers.forEach((header,i)=>{const card=element('div');card.append(element('small',header),element('strong',String(vals[i]??'—')));cards.append(card);});return cards;};
    function legend(items){const list=element('div',undefined,'core-chart-legend');for(const [name,color] of items){const key=element('span');const swatch=element('i');swatch.style.backgroundColor=color;key.append(swatch,document.createTextNode(name));list.append(key);}return list;}
    // Sample positions are explicit, with a tap/keyboard equivalent to the
    // original slider (and retain the original evidence condition IDs).
    function slider(conditions,label,preview){
      const order=conditions.slice().sort((a,b)=>a.values[0]-b.values[0]),wrap=element('label',undefined,'core-chart-slider');
      const current=order.findIndex(c=>c.id===row?.id);
      const input=element('input');input.type='range';input.min='0';input.max=String(order.length-1);input.step='1';
      input.value=String(current<0?0:current);input.dataset.coreFocus='chart-range';input.setAttribute('aria-label',label);
      const text=element('span',current<0?label:label+' · '+order[current].label);
      const update=()=>{const item=order[Number(input.value)];text.textContent='松开记录 · '+item.label;input.setAttribute('aria-valuetext',item.label);preview?.(item);};
      input.setAttribute('aria-valuetext',current<0?'选择一组条件':order[current].label);
      input.addEventListener('input',update);input.addEventListener('change',()=>record(order[Number(input.value)].id));
      wrap.append(text,input);return wrap;
    }
    if(task.focus==='rules'){
      // Original rule-comparison game + mapping simulation's draggable input.
      const c=chart([-1.5,4.5],[-2,21],[-1,0,1,2,3,4],[0,4,8,12,16,20],'两个规则的曲线；选择横坐标核对输出');
      const samples=Array.from({length:121},(_,i)=>-1.5+i*.05);
      c.curve(samples.map(x=>[x,x*x]),shades.blue);c.curve([[-1.5,-.5],[4.5,17.5]],shades.teal);
      for(const condition of task.conditions){
        const [x]=condition.values,target=svgNode('g',{});c.svg.append(target);
        c.dot(x,0,row?.id===condition.id?shades.purple:shades.muted,{target,r:6});
        target.append(svgNode('circle',{cx:c.x(x),cy:c.y(0),r:17,fill:'transparent'}));
        bindGraphTarget(target,condition,enabled,p,record);
      }
      if(row){
        const [x,a,b]=vals;c.line([x,0],[x,Math.max(a,b)],{stroke:shades.purple,'stroke-dasharray':'4 4','stroke-width':1.5});
        c.dot(x,a,shades.blue,{r:6,caption:'甲 '+a,dx:a===b?-25:-23,dy:-9});
        c.dot(x,b,shades.teal,{r:5,hollow:a===b,caption:'乙 '+b,dx:23,dy:a===b?13:-9});
      }
      const cursor=svgNode('g',{'aria-hidden':'true',opacity:'.72','pointer-events':'none'});c.svg.append(cursor);
      const outputs=readouts();
      const preview=condition=>{cursor.replaceChildren();const [x,a,b]=condition.values;c.line([x,0],[x,Math.max(a,b)],{stroke:shades.purple,'stroke-dasharray':'4 4','stroke-width':1.4},cursor);c.dot(x,a,shades.blue,{target:cursor,r:6});c.dot(x,b,shades.teal,{target:cursor,r:6,hollow:a===b});[...outputs.querySelectorAll('strong')].forEach((node,i)=>node.textContent=String(condition.values[i]));};
      box.append(legend([['甲：x²',shades.blue],['乙：3x+4',shades.teal]]),c.svg,slider(task.conditions,'拖动选择输入 x',preview),outputs);
    }else if(task.focus==='coordinate'){
      // Original point-placement simulation: choose a candidate on the plot
      // and compare its vertical coordinate with the rule at the same x.
      const c=chart([-2,4],[-5,7],[-2,-1,0,1,2,3,4],[-4,-2,0,2,4,6],'机器人路线与可点击的四个候选点');
      c.line([-2,-5],[4,7],{stroke:shades.blue,'stroke-width':3});
      for(const condition of task.conditions){
        const [x,y]=condition.values,target=svgNode('g',{});c.svg.append(target);
        c.dot(x,y,row?.id===condition.id?shades.purple:shades.amber,{target,r:row?.id===condition.id?8:6,hollow:true,caption:condition.label.slice(-1),dx:x>0?14:-14,dy:-6});
        target.append(svgNode('circle',{cx:c.x(x),cy:c.y(y),r:17,fill:'transparent'}));bindGraphTarget(target,condition,enabled,p,record);
      }
      if(row){const [x,y,expected]=vals;
        c.line([x,0],[x,expected],{stroke:shades.purple,'stroke-dasharray':'5 4','stroke-width':1.6});
        if(y!==expected)c.line([x,y],[x,expected],{stroke:shades.amber,'stroke-dasharray':'3 4','stroke-width':2});
        c.dot(x,expected,shades.blue,{caption:'路线 '+expected,dx:x>0?-30:30,dy:16,r:4,hollow:y===expected});
      }
      box.append(legend([['规则 y=2x−1',shades.blue],['候选点',shades.amber]]),c.svg,readouts());
    }else if(task.focus==='segments'){
      // Original construction challenge and movement comparison: the
      // horizontal zero line stays fixed while selected segment is traced.
      const c=chart([-.5,5.5],[-6,6],[0,1,2,3,4,5],[-5,-2,0,2,5],'零线两侧的四段小车路线，点击任意一段进行观察');
      c.line([-.5,0],[5.5,0],{stroke:'#586a80','stroke-width':2});
      for(const condition of task.conditions){
        const [a,b,start,end]=condition.values,color=row?.id===condition.id?shades.blue:shades.muted,target=svgNode('g',{});c.svg.append(target);
        c.line([a,start],[b,end],{stroke:color,'stroke-width':row?.id===condition.id?4.5:3},target);
        c.dot(a,start,color,{target,r:4});c.dot(b,end,color,{target,r:4});
        target.append(svgNode('line',{x1:c.x(a),y1:c.y(start),x2:c.x(b),y2:c.y(end),stroke:'transparent','stroke-width':25}));
        bindGraphTarget(target,condition,enabled,p,record);
      }
      if(row){
        c.dot(vals[0],vals[2],shades.blue,{caption:'起点 '+vals[2],dx:-14,dy:-12});c.dot(vals[1],vals[3],shades.purple,{caption:'终点 '+vals[3],dx:14,dy:-12});
        c.line([vals[0],vals[2]],[vals[1],vals[2]],{stroke:shades.purple,'stroke-width':1.5,'stroke-dasharray':'4 4'});
      }
      box.append(legend([['当前路段',shades.blue],['其他路段',shades.muted]]),c.svg,readouts());
    }else if(task.focus==='limit'){
      // Use the actual approach-simulation's near/far sampling mechanism.
      // Draw only observed values, so the student has to obtain both sides.
      const c=chart([1.4,2.6],[-2,7],[1.5,1.9,2,2.1,2.5],[-1,0,2,4,5,6],'从左或右取值靠近 x=2，图上保留已观测的点');
      c.line([2,-2],[2,7],{stroke:shades.purple,'stroke-dasharray':'5 4','stroke-width':1.6});
      c.dot(2,-1,shades.amber,{caption:'点值 −1',dx:38,dy:-9});
      for(const condition of task.conditions){
        const [x,y]=condition.values,observed=p.comparison.some(r=>r.condition===condition.id)||row?.id===condition.id,color=x<2?shades.blue:shades.teal,target=svgNode('g',{});c.svg.append(target);
        if(observed){c.line([x,0],[x,y],{stroke:color,'stroke-dasharray':'4 4','stroke-width':1.3},target);c.dot(x,y,color,{target,r:row?.id===condition.id?7:4,caption:String(y),dy:-12});}
        c.dot(x,0,color,{target,r:6,hollow:!observed});target.append(svgNode('circle',{cx:c.x(x),cy:c.y(0),r:15,fill:'transparent'}));
        bindGraphTarget(target,condition,enabled,p,record);
      }
      const cursor=svgNode('g',{'aria-hidden':'true','pointer-events':'none'});c.svg.append(cursor);
      const outputs=readouts();
      const preview=condition=>{cursor.replaceChildren();const [x]=condition.values;c.line([x,-2],[x,7],{stroke:shades.purple,'stroke-width':1.5,'stroke-dasharray':'3 5',opacity:'.65'},cursor);c.dot(x,0,shades.purple,{target:cursor,r:7});[...outputs.querySelectorAll('strong')].forEach((node,i)=>node.textContent=i?'—':String(x));};
      box.append(legend([['左侧取样',shades.blue],['右侧取样',shades.teal],['实际点值',shades.amber]]),c.svg,slider(task.conditions,'拖近 x=2 取样',preview),outputs);
    }else if(task.focus==='paired'){
      // Original left/right approach and jump simulation: two simultaneous
      // traces under the same mode, with the fixed point marked separately.
      const c=chart([-.65,.65],[0,5.4],[-.5,-.1,0,.1,.5],[1,2,3,4,5],'选择模式比较左右靠近零的轨迹');
      c.line([0,0],[0,5.4],{stroke:shades.purple,'stroke-dasharray':'5 4','stroke-width':1.5});
      c.dot(0,2,shades.amber,{caption:'点值 2',dx:0,dy:18});
      if(row){
        c.curve([[-.5,vals[0]],[-.1,vals[1]]],shades.blue,3.2);c.curve([[.5,vals[2]],[.1,vals[3]]],shades.teal,3.2);
        c.dot(-.5,vals[0],shades.blue,{caption:String(vals[0])});c.dot(-.1,vals[1],shades.blue,{caption:String(vals[1])});
        c.dot(.5,vals[2],shades.teal,{caption:String(vals[2])});c.dot(.1,vals[3],shades.teal,{caption:String(vals[3])});
      }
      box.append(legend([['左侧：远 → 近',shades.blue],['右侧：远 → 近',shades.teal]]),c.svg,readouts());
    }else{
      // Original continuity point-repair simulation: access the point value
      // by dragging the solid point on the fixed vertical axis.
      const c=chart([-2,2],[0,7],[-2,-1,0,1,2],[1,2,3,4,5,6,7],'更改目标点的高度，观察两侧曲线和实际点');
      if(row){
        const [left,right,value]=vals;
        c.curve([[-2,left-1.2],[-1,left-.6],[0,left]],shades.blue,3);
        c.curve([[0,right],[1,right+.6],[2,right+1.2]],shades.teal,3);
        c.dot(0,left,shades.blue,{hollow:true,r:7,caption:'左 '+left,dx:-45,dy:-11});
        if(right!==left)c.dot(0,right,shades.teal,{hollow:true,r:7,caption:'右 '+right,dx:42,dy:-11});
        const alternatives=task.conditions.filter(item=>row.id.startsWith('jump')===item.id.startsWith('jump'));
        const target=svgNode('g',{});c.svg.append(target);
        const solid=c.dot(0,value,shades.purple,{target,caption:'点值 '+value,dx:39,dy:15,r:5});
        const pointLabel=target.querySelector('text');
        const other=alternatives.find(a=>a.id!==row.id);
        if(other){c.dot(0,other.values[2],shades.muted,{r:4,hollow:true});}
        // Pointer events move only the solid point, then snap to the nearest
        // admissible repair value. A choice button remains the keyboard path.
        const hit=svgNode('circle',{cx:c.x(0),cy:c.y(value),r:20,fill:'transparent',class:'core-draggable-point'});
        target.append(hit);hit.addEventListener('pointerdown',event=>{
          if(event.button!==0)return;event.preventDefault();hit.setPointerCapture(event.pointerId);
          function move(e){
            const bounds=c.svg.getBoundingClientRect();const viewY=(e.clientY-bounds.top)*250/bounds.height;
            solid.setAttribute('cy',String(Math.max(c.y(7),Math.min(c.y(0),viewY))));hit.setAttribute('cy',solid.getAttribute('cy'));
            pointLabel.setAttribute('y',String(Math.max(22,Math.min(232,Number(solid.getAttribute('cy'))+15))));pointLabel.textContent='拖动点值';
          }
          function cleanup(){hit.removeEventListener('pointermove',move);hit.removeEventListener('pointerup',end);hit.removeEventListener('pointercancel',cancel);}
          function end(e){cleanup();const bounds=c.svg.getBoundingClientRect(),viewY=(e.clientY-bounds.top)*250/bounds.height;
            const choice=alternatives.slice().sort((a,b)=>Math.abs(c.y(a.values[2])-viewY)-Math.abs(c.y(b.values[2])-viewY))[0];record(choice.id);}
          function cancel(){cleanup();solid.setAttribute('cy',c.y(value));hit.setAttribute('cy',c.y(value));pointLabel.setAttribute('y',String(c.y(value)+15));pointLabel.textContent='点值 '+value;}
          hit.addEventListener('pointermove',move);hit.addEventListener('pointerup',end);hit.addEventListener('pointercancel',cancel);
        });
      }
      box.append(legend([['左侧曲线',shades.blue],['右侧曲线',shades.teal],['可拖动的点值',shades.purple]]),c.svg,readouts());
    }
    if(row)box.append(element('figcaption',task.focus==='continuity'?'上下拖动紫点，试试本故障的另一种点值。':'当前：'+row.label));
    else box.append(element('figcaption',['paired','continuity'].includes(task.focus)?'选择左侧操作，显示图形和读数。':'点击图形或左侧操作，查看实际读数。'));
    return box;
  }
  function radioGroup(options,current,onChange,disabled,question){
    const wrap=element('div',undefined,'core-task-choices');
    const run=root.ThreeArmStudyUI?.run?.id||state.participant?.study?.id||'';
    const ordered=root.SeededOptionOrder.shuffle(options,[state.participant?.participantId,run,question]);
    for(const option of ordered){
      const b=element('button',option.label,'core-task-choice');
      b.type='button';b.dataset.choice=option.id;b.disabled=disabled;b.setAttribute('aria-pressed',String(current===option.id));
      b.addEventListener('click',()=>onChange(option.id));wrap.append(b);
    }
    return wrap;
  }
  function mount(host,unit){
    const task=contract.definitions[unit?.id];if(!host||!task||host.dataset.mounted==='true')return;
    host.dataset.mounted='true';
    host.dataset.openmaicSource=task.openmaicSources.join(' ');
    function draw(){
      const p=progress(unit);
      const focus=document.activeElement?.dataset?.coreFocus;
      const scroll=host.scrollTop;
      const haveCompare=comparisonComplete(task,p),verified=result(unit);
      const completed=p.complete===true&&Boolean(verified)&&!p.retrying;
      // Keep the single in-place help surface alive during core redraws.
      for(const child of [...host.children])if(!child.classList.contains('task-support-panel'))child.remove();
      const header=element('header',undefined,'core-task-heading');
      const title=element('div');title.append(element('span',task.topic,'core-task-topic'),element('h3',task.title),element('p',task.premise));header.append(title);
      const steps=element('ol',undefined,'core-task-steps');
      for(const [label,done] of [['预测',Boolean(p.prediction)],['探索比较',haveCompare],['核验结论',completed]]){const li=element('li',label);li.classList.toggle('is-done',done);steps.append(li);}
      header.append(steps);host.append(header);

      const first=element('section',undefined,'core-task-section');
      first.dataset.coreStep='prediction';first.tabIndex=-1;
      first.append(element('h4','1. 先说说你的预测'),element('p',task.prediction));
      const predict=radioGroup(task.predictions,p.prediction,id=>{
        const current=progress(unit);if(current.prediction||root.OperationGuide?.active)return;
        current.prediction=id;persist(unit,current);emit(unit,task,current,'courseware_prediction_made',contract.observationScope);draw();
        focusCurrentStep(unit,{step:'exploration',animate:false});
        host.querySelector('[data-core-condition]')?.focus({preventScroll:true});
      },Boolean(p.prediction),task.id+':prediction');
      first.append(predict);host.append(first);

      const second=element('section',undefined,'core-task-section');
      second.dataset.coreStep='exploration';second.tabIndex=-1;
      second.append(element('h4','2. 动手观察'),element('p',task.experiment));
      const controls=element('div',undefined,'core-task-controls');
      function record(id){
        if(!host.isConnected||unit.id!==currentUnitId||root.OperationGuide?.active)return;
        const current=progress(unit),c=task.conditions.find(condition=>condition.id===id);
        if(!current.prediction||!c)return;
        const existing=current.comparison.find(r=>r.condition===c.id);
        current.activeCondition=c.id;
        // After submitting, learners can revisit the visual model without
        // rewriting evidence used in the original attempt.
        if(!current.complete&&!existing){
          current.comparison.push({condition:c.id,values:[...c.values]});
          emit(unit,task,current,'courseware_observable_evidence_captured',contract.observationScope,{condition:c.id});
          if(!current.observed&&comparisonComplete(task,current)){
            current.observed=true;emit(unit,task,current,'courseware_exploration_observed',contract.observationScope);
          }
        }
        persist(unit,current);draw();
      }
      for(const c of task.conditions){
        const captured=p.comparison.some(r=>r.condition===c.id);
        const b=element('button',c.label+(captured?'　✓':''),'core-task-condition');
        b.type='button';b.dataset.coreCondition=c.id;b.dataset.coreFocus='condition-'+c.id;
        b.disabled=!p.prediction;b.setAttribute('aria-pressed',String(c.id===p.activeCondition));
        b.addEventListener('click',()=>record(c.id));
        controls.append(b);
      }
      const active=task.conditions.find(c=>c.id===p.activeCondition)||task.conditions.find(c=>c.id===p.comparison.at(-1)?.condition);
      const activity=element('div',undefined,'core-task-workbench');activity.append(controls,plot(task,active,p,record));second.append(activity);
      const data=element('table',undefined,'core-task-records');
      const top=element('thead'),headers=element('tr');headers.append(element('th','操作'));task.headers.forEach(h=>headers.append(element('th',h)));top.append(headers);data.append(top);
      const body=element('tbody');for(const evidence of p.comparison){const row=element('tr');row.append(element('th',task.conditions.find(c=>c.id===evidence.condition).label));evidence.values.forEach(value=>row.append(element('td',String(value))));body.append(row);}
      data.append(body);const tableWrap=element('div',undefined,'core-task-table-scroll');tableWrap.append(data);second.append(tableWrap);
      const count=element('p',p.complete?'本轮判断已经提交，可以继续查看图形。':haveCompare?'比较完成，可以作出判断。':`已完成 ${new Set(p.comparison.map(r=>task.conditions.find(c=>c.id===r.condition)?.group)).size}/${task.groups.length} 组必要对照。`,'core-task-progress');count.setAttribute('role','status');second.append(count);host.append(second);

      const third=element('section',undefined,'core-task-section');
      third.dataset.coreStep='verification';third.tabIndex=-1;
      third.append(element('h4','3. 根据观察作判断'));
      if(haveCompare){
        third.append(element('p',task.verification));
        third.append(radioGroup(task.answers,p.verification,id=>{const current=progress(unit);if(!comparisonComplete(task,current)||(current.complete&&!current.retrying))return;current.verification=id;persist(unit,current);draw();host.querySelector('[data-core-submit]')?.focus({preventScroll:true});},completed,task.id+':verification:'+p.attempts.length));
      }else{
        third.append(element('p','完成上面的取证后，再根据实际观察作出判断。','core-task-placeholder'));
      }
      if(!completed){
        const submit=element('button','提交我的判断','core-task-submit');submit.type='button';submit.dataset.coreSubmit='true';submit.disabled=!haveCompare||!p.verification;
        submit.addEventListener('click',()=>{
          const current=progress(unit);if(current.complete&&!current.retrying)return;
          const verified=contract.verifyAttempt(unit.id,premisePayload(task,current,contract.attemptScope));if(!verified)return;
          current.complete=true;current.retrying=false;current.completedAt=new Date().toISOString();
          current.attempts.push({attemptId:current.attemptId,verification:current.verification,correct:verified.correct,at:current.completedAt});
          holdForDecision(unit,current);
          persist(unit,current);
          emit(unit,task,current,'courseware_challenge_result',contract.attemptScope,{is_correct:verified.correct,stage:'verification'});
          if(!root.OperationGuide?.active)ensureReceipt(unit,true).catch(()=>{});
          draw();
          host.querySelector('[data-core-result]')?.focus({preventScroll:true});
        });
        third.append(submit);
      }else{
        const card=element('div',undefined,'core-task-result '+(verified.correct?'is-correct':'is-revise'));
        card.dataset.coreResult='true';card.tabIndex=-1;card.setAttribute('role','status');
        card.append(element('strong',verified.correct?'你的判断与观察相符':'再核对一下你观察到的数据'),
          element('p',verified.correct?'你已使用实际观察完成了本次判断。':'这次判断和记录里的证据还不一致。先对照上面的记录，找出需要调整的地方。'));
        if(!verified.correct){
          const retry=element('button','再判断一次','core-task-retry');
          retry.type='button';retry.onclick=()=>{
            const current=progress(unit);current.retrying=true;current.attemptId=freshAttemptId();persist(unit,current);draw();
          };
          card.append(retry);
        }else if(task.extension){
          const extension=task.extension,harder=element('details',undefined,'core-task-extension');
          harder.open=Boolean(p.extensionOpen);
          harder.append(element('summary','再挑战一步（选做）'),element('p',extension.prompt));
          const locked=Boolean(p.extensionResult);
          harder.append(radioGroup(extension.choices,p.extensionChoice,id=>{
            const current=progress(unit);if(current.extensionResult)return;
            current.extensionChoice=id;current.extensionOpen=true;persist(unit,current);draw();
          },locked,task.id+':extension'));
          if(locked){
            const resultCard=element('p',(p.extensionResult.correct?'挑战完成。':'尝试完成。')+extension.feedback,'core-extension-feedback');
            resultCard.setAttribute('role','status');harder.append(resultCard);
          }else{
            const check=element('button','提交挑战','core-task-submit');check.type='button';check.disabled=!p.extensionChoice;
            check.onclick=()=>{
              const current=progress(unit);
              if(current.extensionResult||!extension.choices.some(choice=>choice.id===current.extensionChoice))return;
              const correct=current.extensionChoice===extension.correct;
              current.extensionOpen=true;current.extensionResult={choice:current.extensionChoice,correct,at:new Date().toISOString()};
              persist(unit,current);
              emit(unit,task,current,'core_extension_submitted','core_extension_v1',{extension_id:task.id+'-extension',extension_choice:current.extensionChoice,is_correct:correct,measured_outcome:false,...(current.extensionOrigin?{origin_context:current.extensionOrigin}:{})});
              draw();
            };
            harder.append(check);
          }
          harder.addEventListener('toggle',()=>{const current=progress(unit);if(current.extensionOpen!==harder.open){current.extensionOpen=harder.open;persist(unit,current);}});
          card.append(harder);
        }
        third.append(card);
      }
      host.append(third);
      root.TaskSupport?.reattach?.();
      host.scrollTop=scroll;
      if(focus)host.querySelector('[data-core-focus="'+CSS.escape(focus)+'"]')?.focus({preventScroll:true});
    }
    draw();
  }
  function currentStep(unit){
    const task=contract.definitions[unit?.id],p=task&&progress(unit);if(!p)return '';
    if(!p.prediction)return 'prediction';
    if(!comparisonComplete(task,p))return 'exploration';
    return 'verification';
  }
  function focusCurrentStep(unit,{step='',stageId='',target:destination='',animate=true,reset=false}={}){
    if(!unit||unit.id!==currentUnitId)return false;
    const original=document.querySelector('[data-original-core-task] iframe[data-courseware-frame]');
    if(original?.getClientRects().length){
      original.scrollIntoView({block:'nearest',behavior:'auto'});original.focus({preventScroll:true});
      original.contentWindow?.postMessage({type:'cq:focus-core-task',stageId:stageId||currentStage(unit).stageId,target:destination,reset},'*');
      return true;
    }
    const host=document.querySelector('[data-core-learning-task]');
    const appropriate=step||(isComplete(unit)?'exploration':currentStep(unit));
    const target=host?.querySelector('[data-core-step="'+CSS.escape(appropriate)+'"]');
    if(!target?.getClientRects().length)return false;
    target.focus({preventScroll:true});
    const behavior=!animate||root.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'auto':'smooth';
    if(host.scrollHeight>host.clientHeight+2){
      host.scrollTo({top:Math.max(0,host.scrollTop+target.getBoundingClientRect().top-host.getBoundingClientRect().top-14),behavior});
    }else target.scrollIntoView({block:'start',behavior});
    if(animate){
      target.classList.remove('core-task-return-highlight');void target.offsetWidth;target.classList.add('core-task-return-highlight');
      setTimeout(()=>target.classList.remove('core-task-return-highlight'),1800);
    }
    return true;
  }
  root.CoreLearningActivity=Object.freeze({mount,enterStage,currentStage,markStageHelp,progress,isComplete,result,requiresPracticeReview,confirmPracticeReview,canContinue,ensureReceipt,authorizeAlternate,alternateAllowed,wasAccelerated,accelerate,openExtension,currentStep,focusCurrentStep,usingLegacy,acceptOriginalEvent,originalResult,originalSceneVersion,resumeOriginalDraft,updateOriginalStatus,mayChooseNext,chooseNext,hasFormativeSkip});
})(window);
