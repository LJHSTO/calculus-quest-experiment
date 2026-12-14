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
  function drawTransformation(host,task,answer){
    const [x,hole,point]=task.fields.slice(0,3).map(field=>content.numericValue(field,answer[field.id]));
    const draft={x,hole,point,rule:Object.hasOwn(task.rules,answer.rule)?task.rules[answer.rule]:null};
    const step=[1,2,5,10,20].find(value=>Math.abs(x)<=7*value&&Math.max(Math.abs(hole),Math.abs(point))<=5*value);
    function pane(title,coordinates,caption){
      const panel=el('figure');
      panel.append(el('strong',title),root.PracticeGraphs.coordinates(coordinates,step),el('figcaption',caption));
      return panel;
    }
    const original=pane('原图',task.original,'空心圈表示挖去的点，实心点表示实际取值。');
    let caption='填入横坐标和高度后，标记会出现在这里。';
    if(x!==null&&(point!==null||hole!==null)){
      caption=draft.rule?'图中显示你填写的标记和所选直线。':'选好规则后，这里也会画出对应的直线。';
    }
    const preview=pane('你的草图',draft,caption);
    host.replaceChildren(original,preview);
  }
  function drawGraph(host,task,answer){
    if(!task.graph)return;
    if(task.graph==='transform')return drawTransformation(host,task,answer);
    if(task.graph==='sides'){
      host.replaceChildren(el('strong','甲的左右趋势示意图'),root.PracticeGraphs.practice(task.figure));
      return;
    }
    const values=task.fields.map(field=>content.numericValue(field,answer[field.id]));
    const text=value=>value===null?'待填写':String(value).replace('-','−');
    const route=task.graph==='route';
    const chart=svg('svg',{viewBox:'0 0 400 196',role:'img'});
    const x=i=>55+i*104,y=route?v=>98-v*9:v=>124-v*7;
    const line=(x1,y1,x2,y2,stroke,width=1,dash='')=>chart.append(svg('line',{x1,y1,x2,y2,stroke,'stroke-width':width,'stroke-dasharray':dash}));
    function label(px,py,value,color,anchor='middle'){
      const node=svg('text',{x:px,y:py,'text-anchor':anchor,fill:color,'font-size':12});
      node.textContent=value;
      chart.append(node);
    }
    for(let v=-8;v<=(route?8:14);v+=2){
      line(30,y(v),386,y(v),v===0?'#65778e':'#e0e6ef',v===0?1.5:1);
      label(24,y(v)+4,text(v),'#52657d','end');
    }
    if(route){
      chart.setAttribute('aria-label','从起点到终点的高度依次为 '+values.map(text).join('、'));
      values.forEach((value,i)=>{
        if(value!==null&&i>0&&values[i-1]!==null)line(x(i-1),y(values[i-1]),x(i),y(value),'#6552c7',3);
      });
      values.forEach((value,i)=>{
        if(value===null)return;
        chart.append(svg('circle',{cx:x(i),cy:y(value),r:5,fill:'#6552c7',stroke:'white','stroke-width':1.5}));
        if(text(value).length<=8)label(x(i),y(value)+(value<0?17:-10),text(value),'#42328f');
      });
    }else{
      const [offset,input]=values,at=208;
      const left=offset===null?null:1+offset;
      const right=offset===null?null:7-2*offset;
      const point=offset===null||input===null?null:input-offset;
      chart.setAttribute('aria-label',`左侧趋近 ${text(left)}，右侧趋近 ${text(right)}，点值 ${text(point)}`);
      if(left!==null)line(40,y(left-2),at,y(left),'#3278b0',3);
      if(right!==null)line(at,y(right),376,y(right+2),'#188b7e',3);
      for(const [v,color] of [[left,'#3278b0'],[right,'#188b7e']]){
        if(v!==null)chart.append(svg('circle',{cx:at,cy:y(v),r:5,fill:'white',stroke:color,'stroke-width':2}));
      }
      label(78,15,'左侧','#3278b0');
      label(325,15,'右侧','#188b7e');
      label(at,193,'目标点显示值 p − t','#6552c7');
      if(point!==null)chart.append(svg('circle',{cx:at,cy:y(point),r:5,fill:'#6552c7'}));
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
    const close=el('button','收起挑战','core-advanced-close');
    close.type='button';
    close.onclick=()=>{
      draft.open=false;
      persist(unit,draft);
      section.remove();
      host.classList.remove('has-advanced-challenge','advanced-show-original','has-mastery-challenge');
      trackChallenge(unit,draft,'closed');
      root.LearningWorkspace?.syncPlayback?.();
      root.KnowledgeAssistant?.refreshSupportSurface?.();
      root.renderBottomNextButton?.();
    };
    actions.append(original,close);title.append(actions);
    section.append(title);
    section.append(el('p',task.instruction||task.prompt));
    if(task.table){const table=el('table');task.table.forEach((row,i)=>{const tr=el('tr');row.forEach(value=>tr.append(el(i?'td':'th',value)));table.append(tr);});section.append(table);}
    const graph=el('div',null,'core-advanced-graph');
    const requirements=el('ul',null,'core-advanced-conditions');
    requirements.setAttribute('aria-label','挑战条件');
    function showConditions(checks){
      requirements.hidden=!checks&&task.graph!=='route';
      requirements.replaceChildren();
      for(const check of checks||task.conditions){
        const row=el('li');
        row.dataset.condition=check.id;
        if(checks)row.dataset.passed=String(check.passed);
        const mark=el('span',checks?(check.passed?'✓ 已满足':'需调整'):'', 'core-advanced-mark');
        row.append(mark,el('span',check.label));
        requirements.append(row);
      }
    }
    showConditions();
    if(task.graph){
      drawGraph(graph,task,draft.answer);
      const preview=el('div',null,'core-advanced-preview');
      preview.dataset.graph=task.graph;
      preview.append(graph,requirements);
      section.append(preview);
    }
    const form=el('form',null,'core-advanced-fields');
    for(const field of task.fields){
      const label=el('label',field.label);let input;
      if(field.type==='choice'){
        input=el('select');const placeholder=el('option','请选择');placeholder.value='';input.append(placeholder);
        const options=root.SeededOptionOrder.shuffle(field.options,[state.participant?.participantId,root.ThreeArmStudyUI?.run?.id||state.participant?.study?.id,unit.id,field.id],o=>o[0]);
        for(const [value,text] of options){const option=el('option',text);option.value=value;input.append(option);}
      }else{input=el('input');input.type='number';input.min=String(field.min);input.max=String(field.max);input.step='any';input.inputMode='decimal';}
      input.name=field.id;input.required=true;input.value=String(draft.answer[field.id]??'');
      label.append(input);form.append(label);
    }
    const result=el('p',null,'core-advanced-result');result.setAttribute('role','status');
    const last=draft.attempts.at(-1);
    function showResult(attempt,checks){
      showConditions(checks);
      const failed=checks.filter(check=>!check.passed);
      const calculation=checks.find(check=>check.calculation)?.calculation;
      const messages=[];
      if(attempt.correct)messages.push('挑战完成。',task.feedback);
      else{
        messages.push(`已满足 ${checks.length-failed.length} / ${checks.length} 项。`, `请核对${failed.map(check=>`「${check.label}」`).join('、')}。`);
        if(calculation)messages.push(`本次净升高为 ${calculation}。`);
        if(!mastery&&!failed[0].calculation)messages.push(failed[0].cue);
        messages.push('修改后再核验。');
      }
      result.textContent=messages.join(' ');
      result.dataset.correct=String(attempt.correct);
    }
    const restored=last&&content.grade(unit.id,draft.answer);
    if(restored&&JSON.stringify(restored.answer)===last.signature)showResult(restored,content.checks(unit.id,restored.answer));
    form.addEventListener('input',event=>{
      draft.answer[event.target.name]=event.target.value;
      drawGraph(graph,task,draft.answer);
      result.textContent='';delete result.dataset.correct;
      showConditions();
      persist(unit,draft);
    });
    const submit=el('button','核验我的挑战','core-advanced-submit');submit.type='submit';
    if(!task.graph)form.append(requirements);
    form.append(submit,result);
    form.onsubmit=event=>{
      event.preventDefault();if(unit.id!==currentUnitId||!form.reportValidity())return;
      draft.answer=Object.fromEntries(new FormData(form));
      const verified=content.grade(unit.id,draft.answer);
      if(!verified){result.textContent='请逐项填写有效的数字或选择选项。';return;}
      const checks=content.checks(unit.id,verified.answer);
      const signature=JSON.stringify(verified.answer);
      if(draft.attempts.at(-1)?.signature!==signature){
        const attempt={attemptId:root.crypto.randomUUID(),at:new Date().toISOString(),signature,...verified};
        draft.attempts.push(attempt);draft.attempts=draft.attempts.slice(-20);persist(unit,draft);
        const conditions=Object.fromEntries(checks.map(check=>[check.id,check.passed]));
        trackChallenge(unit,draft,'submitted',{attempt_id:attempt.attemptId,response:verified.answer,is_correct:verified.correct,conditions},'original-extension:'+attempt.attemptId);
      }else{
        trackChallenge(unit,draft,'rechecked',{attempt_id:draft.attempts.at(-1).attemptId});
      }
      showResult(verified,checks);
      result.scrollIntoView({block:'nearest',behavior:'instant'});
    };
    section.append(form);
    const help=host.querySelector('.task-support-panel');if(help)host.insertBefore(section,help);else host.append(section);
    root.renderBottomNextButton?.();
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
