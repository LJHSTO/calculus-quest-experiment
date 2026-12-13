(function (root) {
  'use strict';
  const content=root.CoreAdvancedChallengeContent;
  const el=(tag,text,className)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(className)n.className=className;return n;};
  const svg=(tag,attrs)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [key,val] of Object.entries(attrs))n.setAttribute(key,val);return n;};
  function keyFor(unit){
    const run=root.ThreeArmStudyUI?.run?.id||state.participant?.study?.id||'';
    return ['cq-original-extension',content.version,state.participant?.participantId||'',run,typeof learningSnapshotGeneration==='number'?learningSnapshotGeneration:0,unit.id].join(':');
  }
  function draftFor(unit,create=false){
    const key=keyFor(unit),bucket=analyticsEvidenceBucket(unit.id,{chapterId:unit.chapterId,unitType:unit.type,moduleRole:'knowledge_point'});
    const saved=bucket.advancedChallenge?.key===key?bucket.advancedChallenge:null;
    let local=null;try{local=JSON.parse(localStorage.getItem(key)||'null');}catch{}
    const valid=v=>v?.key===key&&v.version===content.version&&v.answer&&Array.isArray(v.attempts);
    const existing=valid(local)&&(!valid(saved)||local.updatedAt>saved.updatedAt)?local:valid(saved)?saved:null;
    const draft=existing||(create?{key,version:content.version,answer:{...(content.tasks[unit.id].initial||{})},open:false,attempts:[]}:null);
    if(!draft)return null;
    bucket.advancedChallenge=draft;
    return draft;
  }
  function persist(unit,draft){
    if(draft.key!==keyFor(unit))return;
    draft.updatedAt=Date.now();
    try{localStorage.setItem(draft.key,JSON.stringify(draft));}catch{}
    if(typeof saveState==='function')saveState();
  }
  function trackChallenge(unit,draft,action,data={},eventId){
    analyticsTrack('core_extension_'+action,{unitId:unit.id,eventId,data:{
      scope:unit.id,extension_version:content.version,measured_outcome:false,source:'optional_extension',
      ...(draft.challengeMode?{challengeMode:draft.challengeMode}:{}),
      ...(draft.originContext?{origin_context:draft.originContext}:{}),...data
    }});
  }
  function drawGraph(host,task,answer){
    if(!task.graph)return;
    const value=(id,fallback=0)=>Number.isFinite(Number(answer[id]))&&answer[id]!==''?Math.max(-8,Math.min(8,Number(answer[id]))):fallback;
    const chart=svg('svg',{viewBox:'0 0 380 184',role:'img','aria-label':task.graph==='route'?'当前折线路线':'改变右侧与点值后的图像'});
    const x=i=>24+i*110,y=task.graph==='repair'?v=>119-v*7:v=>90-v*9;
    const line=(x1,y1,x2,y2,stroke,width=1,dash='')=>chart.append(svg('line',{x1,y1,x2,y2,stroke,'stroke-width':width,'stroke-dasharray':dash}));
    for(let v=-8;v<=(task.graph==='repair'?14:8);v+=2)line(17,y(v),362,y(v),'#e3e7ef');
    line(18,y(0),362,y(0),'#708096',1.5);
    if(task.graph==='route'){
      const points=[value('y0'),value('y1'),value('y2'),value('y3')];
      chart.append(svg('polyline',{points:points.map((v,i)=>`${x(i)},${y(v)}`).join(' '),fill:'none',stroke:'#6552c7','stroke-width':3}));
      points.forEach((v,i)=>chart.append(svg('circle',{cx:x(i),cy:y(v),r:5,fill:'#6552c7'})));
    }else{
      const left=3,right=5+value('offset'),point=value('point',1),at=190;
      const py=v=>y(v);
      line(30,py(left-2),at,py(left),'#3278b0',3);
      line(at,py(right),350,py(right+2),'#188b7e',3);
      for(const [v,color] of [[left,'#3278b0'],[right,'#188b7e']])chart.append(svg('circle',{cx:at,cy:py(v),r:6,fill:'white',stroke:color,'stroke-width':2}));
      chart.append(svg('circle',{cx:at,cy:py(point),r:5,fill:'#6552c7'}));
    }
    host.replaceChildren(chart);
  }
  function mount(unit,focus=false){
    const task=content.tasks[unit?.id];if(!task)return false;
    const host=document.querySelector('[data-original-core-task="'+CSS.escape(unit.id)+'"]');
    if(!host||host.closest('[hidden]')||root.OperationGuide?.active)return false;
    const draft=draftFor(unit);
    if(!draft?.open)return false;
    let existing=host.querySelector('[data-core-advanced-challenge]');
    const mastery=draft.challengeMode==='mastery_no_hint';
    if(existing&&existing.dataset.challengeMode!==String(draft.challengeMode||'')){existing.remove();existing=null;}
    host.classList.add('has-advanced-challenge');host.classList.toggle('has-mastery-challenge',mastery);
    if(existing){if(focus){host.classList.remove('advanced-show-original');existing.dispatchEvent(new Event('cq:challenge-shown'));host.scrollTop=0;existing.focus({preventScroll:true});}return true;}
    const section=el('section',null,'core-advanced-challenge');section.dataset.coreAdvancedChallenge=unit.id;section.tabIndex=-1;
    section.dataset.challengeMode=draft.challengeMode||'';section.setAttribute('aria-label','延伸挑战');
    const title=el('header');title.append(el('h3',task.title));
    const actions=el('div',null,'core-advanced-actions');
    const original=el('button','查看核心互动','core-advanced-original');original.type='button';original.setAttribute('aria-expanded','false');
    const syncOriginal=()=>{const show=host.classList.contains('advanced-show-original');original.textContent=show?'收起核心互动':'查看核心互动';original.setAttribute('aria-expanded',String(show));};
    original.onclick=()=>{const shown=host.classList.toggle('advanced-show-original');syncOriginal();root.LessonPlayback?.stop();root.LearningWorkspace?.syncPlayback?.();trackChallenge(unit,draft,'core_reference_changed',{shown});};
    section.addEventListener('cq:challenge-shown',syncOriginal);
    const close=el('button','收起挑战','core-advanced-close');close.type='button';close.onclick=()=>{draft.open=false;persist(unit,draft);section.remove();host.classList.remove('has-advanced-challenge','advanced-show-original','has-mastery-challenge');trackChallenge(unit,draft,'closed');root.LearningWorkspace?.syncPlayback?.();root.KnowledgeAssistant?.refreshSupportSurface?.();};actions.append(original,close);title.append(actions);
    section.append(title);
    section.append(el('p',task.prompt));
    if(task.table){const table=el('table');task.table.forEach((row,i)=>{const tr=el('tr');row.forEach(value=>tr.append(el(i?'td':'th',value)));table.append(tr);});section.append(table);}
    const graph=el('div',null,'core-advanced-graph');if(task.graph){drawGraph(graph,task,draft.answer);section.append(graph);}
    const form=el('form',null,'core-advanced-fields');
    for(const field of task.fields){
      const label=el('label',field.label);let input;
      if(field.type==='choice'){
        input=el('select');const placeholder=el('option','请选择');placeholder.value='';input.append(placeholder);
        const options=root.SeededOptionOrder.shuffle(field.options,[state.participant?.participantId,root.ThreeArmStudyUI?.run?.id||state.participant?.study?.id,unit.id,field.id],o=>o[0]);
        for(const [value,text] of options){const option=el('option',text);option.value=value;input.append(option);}
      }else{input=el('input');input.type='number';input.min=String(field.min);input.max=String(field.max);input.step='any';input.inputMode='decimal';}
      input.name=field.id;input.required=true;input.value=String(draft.answer[field.id]??'');
      input.addEventListener('input',()=>{draft.answer[field.id]=input.value;drawGraph(graph,task,draft.answer);persist(unit,draft);});
      label.append(input);form.append(label);
    }
    const result=el('p',null,'core-advanced-result');result.setAttribute('role','status');
    const last=draft.attempts.at(-1);
    function showResult(attempt){
      const explanation=attempt.correct?task.feedback:mastery?'逐项对照题目条件，检查你的构造。':task.retry?.(attempt.answer)||task.hints.L2;
      const next=attempt.correct?'可以收起挑战，继续本节学习。':'修改后，点「核验我的挑战」再试。';
      result.textContent=[attempt.correct?'挑战完成。':'这次结果还需调整。',explanation,next].join(' ');
      result.dataset.correct=String(attempt.correct);
    }
    if(last&&task.fields.every(field=>String(last.answer[field.id])===String(draft.answer[field.id])))showResult(last);
    form.addEventListener('input',()=>{result.textContent='';delete result.dataset.correct;});
    const submit=el('button','核验我的挑战','core-advanced-submit');submit.type='submit';
    form.append(submit,result);
    form.onsubmit=event=>{
      event.preventDefault();if(unit.id!==currentUnitId||!form.reportValidity())return;
      const verified=content.grade(unit.id,draft.answer);if(!verified)return;
      const signature=JSON.stringify(verified.answer);
      if(draft.attempts.at(-1)?.signature!==signature){
        const attempt={attemptId:root.crypto.randomUUID(),at:new Date().toISOString(),signature,...verified};
        draft.attempts.push(attempt);draft.attempts=draft.attempts.slice(-20);persist(unit,draft);
        trackChallenge(unit,draft,'submitted',{attempt_id:attempt.attemptId,response:verified.answer,is_correct:verified.correct},'original-extension:'+attempt.attemptId);
      }else{
        trackChallenge(unit,draft,'rechecked',{attempt_id:draft.attempts.at(-1).attemptId});
      }
      showResult(verified);
    };
    section.append(form);
    const help=host.querySelector('.task-support-panel');if(help)host.insertBefore(section,help);else host.append(section);
    if(focus){host.scrollTop=0;section.scrollIntoView({block:'nearest',behavior:'instant'});section.focus({preventScroll:true});}
    return true;
  }
  function open(unit, origin = null){
    if(!content.tasks[unit?.id]||unit.id!==currentUnitId)return false;
    const draft=draftFor(unit,true),resumed=draft.attempts.length>0;
    draft.open=true;if(origin&&typeof origin==='object')draft.originContext=origin;persist(unit,draft);
    const mounted=mount(unit,true);
    if(mounted)trackChallenge(unit,draft,'opened',{resumed});
    if(mounted){
      root.LessonPlayback?.stop();
      root.LearningWorkspace?.syncPlayback?.();
      root.KnowledgeAssistant?.refreshSupportSurface?.();
    }
    return mounted;
  }
  function unlock(unit){
    if(!content.tasks[unit?.id]||unit.id!==currentUnitId)return false;
    const draft=draftFor(unit,true);
    if(draft.challengeMode==='mastery_no_hint')return true;
    draft.challengeMode='mastery_no_hint';persist(unit,draft);
    analyticsTrack('dynamic_challenge_unlocked',{unitId:unit.id,eventId:'dynamic-challenge:'+draft.key,
      data:{challengeMode:draft.challengeMode,reason:'two_consecutive_independent_correct'}});
    return true;
  }
  root.addEventListener('cq:lesson-rendered',()=>{const unit=typeof getUnit==='function'?getUnit():null;if(content.tasks[unit?.id])mount(unit);});
  root.addEventListener('cq:classroom-surface-change',()=>{const unit=typeof getUnit==='function'?getUnit():null;if(content.tasks[unit?.id])mount(unit);});
  root.CoreAdvancedChallenge=Object.freeze({open,unlock});
})(window);
