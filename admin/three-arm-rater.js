(function(){
  'use strict';
  const login=document.getElementById('rater-login'),root=document.getElementById('rater-workspace'),status=document.getElementById('rater-status');
  const credential=document.getElementById('rater-token');let token='',queue=null,select=null,content=null;
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);return n;};
  const titles={math:'数学简答',regulation:'延迟调节'},states={pending:'待评分',saved:'已提交',closed:'评分已结束'};
  function button(text,fn){const b=el('button',text);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(error){status.textContent=error.message;}finally{b.disabled=false;}};return b;}
  function logout(message='已退出评分工作台。'){token='';queue=null;root.replaceChildren();root.hidden=true;login.hidden=false;credential.value='';status.textContent=message;}
  async function api(path,body){
    const r=await fetch('api/three-arm-rater/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',...(body?{body:JSON.stringify(body)}:{})});
    const p=await r.json().catch(()=>({}));if(!r.ok){if(r.status===403)logout(p.message||'评分凭证无效。');throw Error(p.message||'未能读取评分材料。');}return p.data;
  }
  function options(parent,items){if(Array.isArray(items)&&items.length){const list=el('ul');for(const o of items)list.append(el('li',`${/^[A-E]$/.test(o.value)?o.value+'　':''}${o.label??''}`));parent.append(list);}}
  function renderQuestion(parent,q){if(!q)return;for(const k of ['context','question','prompt','text','evidencePrompt'])if(typeof q[k]==='string'&&q[k])parent.append(el('p',q[k]));
    if(q.figure?.src&&/^assets\/assessment\/[A-Za-z0-9_./-]+$/.test(q.figure.src)){const fig=el('figure'),img=el('img');img.src=q.figure.src;img.alt=q.figure.alt||'题图';fig.append(img);parent.append(fig);}
    if(Array.isArray(q.table)){const table=el('table');q.table.forEach((row,i)=>{const tr=el('tr');for(const value of row)tr.append(el(i?'td':'th',value));table.append(tr);});parent.append(table);}
    options(parent,q.options);
  }
  function renderSnapshot(parent,s,label){
    if(!s)return;
    parent.append(el('h4',label));
    const {companion,causalEpisode}=s;
    if(causalEpisode){
      for(const {step,badge,text} of causalEpisode){
        const card=el('section');card.className='rater-material';
        card.append(el('strong',`${step}. ${badge}`),el('p',text));parent.append(card);
      }
    }
    if(companion){
      const card=el('aside');card.className='rater-material';
      card.append(el('strong',companion.speaker||'知点'));
      const settings=companion.settingPills?.join(' · ')||companion.modeBadge;
      if(settings)card.append(el('p',settings));
      card.append(el('p',companion.text));parent.append(card);
    }
    renderQuestion(parent,{...s,context:causalEpisode?null:s.context,options:s.planChoices?null:s.options,evidencePrompt:null});
    if(s.notice)parent.append(el('p',s.notice));
    if(s.question)renderQuestion(parent,s.question);
    if(s.evidencePrompt)parent.append(el('p',s.evidencePrompt));
    if(s.evidenceSelection)parent.append(el('p',`可选 ${s.evidenceSelection.minSelect}–${s.evidenceSelection.maxSelect} 项`));
    options(parent,s.evidence);
    if(s.inspectionPrompt)parent.append(el('p',s.inspectionPrompt));
    options(parent,s.inspectionConclusions);
    options(parent,s.evidenceOptions);
    options(parent,s.planChoices);
    if(s.verificationOptions){
      parent.append(el('p',s.verificationPrompt));
      options(parent,s.verificationOptions);
    }
    if(s.newEvidence)parent.append(el('p',s.newEvidence));
    if(s.conclusionPrompt)parent.append(el('p',s.conclusionPrompt));
    options(parent,s.conclusions);
    options(parent,s.decisions);
    if(s.reasonPrompt)parent.append(el('p',s.reasonPrompt));
    options(parent,s.reasonOptions);
    if(s.currentSettings&&!causalEpisode)field(parent,'题目中的当前设置',settingsText(s,s.currentSettings));
  }
  function display(value){if(value===null||value===undefined||value==='')return '未记录';if(Array.isArray(value))return value.map(display).join('、');if(typeof value==='object')return Object.entries(value).map(([k,v])=>`${k}：${display(v)}`).join('；');return String(value);}
  function field(parent,label,value){const dl=el('dl');dl.append(el('dt',label),el('dd',display(value)));parent.append(dl);}
  function settingsText(snapshot,settings){
    return Object.entries(settings).map(([key,value])=>{
      const dimension=snapshot?.dimensions?.find(item=>item.id===key);
      return `${dimension?.label||key}：${dimension?.options?.find(option=>option[0]===value)?.[1]||value}`;
    }).join('\n');
  }
  function reasonText(task,key){
    const response=task.response;
    const chosen=response[key+'Choice'];
    if(chosen==='custom')return response[key+'Custom']||response[key];
    const snapshot=key==='reason'?task.task:task.update;
    const preset=response[key+'Preset']||snapshot?.reasonOptions?.find(option=>option.value===chosen)?.label;
    const text=response[key];
    if(response[key+'Note']!==undefined)return [preset,response[key+'Note']].filter(Boolean).join('\n');
    return preset&&text&&!text.startsWith(preset)?[preset,text].join('、'):text||preset;
  }
  function scoreSelect(parent,label,max,value,disabled){
    const wrapper=el('div');wrapper.className='rater-criterion';const l=el('label',label),s=el('select');s.setAttribute('aria-label',label);s.append(new Option('请选择评分',''),new Option('未能评分（缺失）','null'));
    for(let i=0;i<=max;i++)s.append(new Option(`${i} 分`,String(i)));s.disabled=disabled;if(value!==undefined)s.value=value===null?'null':String(value);l.append(s);wrapper.append(l);parent.append(wrapper);return s;
  }
  function selection(s){if(!s.value)throw Error('请完成每个需人工判断的评分点；材料不足时可选择缺失。');return s.value==='null'?null:Number(s.value);}
  function displayPacket(packet){
    content.replaceChildren();const panel=el('article');panel.className='rater-case';panel.append(el('h2',`${titles[packet.scope]} · ${packet.blindId.slice(0,12)}`),el('p',states[packet.status]));
    const readonly=packet.status!=='pending';const inputs=[];let note=null,readScores;
    if(packet.scope==='math'){
      renderQuestion(panel,packet.question);const answer=el('div',packet.response||'未作答');answer.className='rater-answer';panel.append(el('h3','学生作答'),answer,el('h3','参考解释'),el('p',packet.question.referenceAnswer||'—'),el('h3','逐项评分'));
      for(const [i,c] of packet.question.rubric.entries())inputs.push(scoreSelect(panel,c.criterion,Number(c.points),packet.myRating?.scores?.[i],readonly));
      const label=el('label','给分依据（可选）');note=el('textarea');note.maxLength=2000;note.value=packet.myRating?.note||'';note.disabled=readonly;label.append(note);panel.append(label);readScores=()=>inputs.map(selection);
    }else{
      const mapped={initialAnswer:'初次回答',initialReason:'初次判断依据',helpChoice:'求助选择',actionChoice:'采取的行动',
        inspections:'实际打开的记录',inspectionConclusion:'核查后的判断',checkAnswer:'检查题作答',reflectionConclusion:'新题的最终结论',
        reflectionDecision:'获得新证据后的决定',reflectionReason:'更新理由',decisionReason:'决定依据',selfCheckAnswer:'自己核对的回答',selfCheckReason:'自己核对的依据',confidence:'初次把握',actionNote:'行动说明',checkReason:'检查题依据',choice:'情境判断',reason:'判断理由',evidenceChoice:'关键证据',verificationChoice:'核验标准',verification:'核验计划',configPlan:'配置安排'};
      const scoreControls={};
      for(const task of packet.tasks){
        const fieldset=el('fieldset');fieldset.append(el('legend',task.title));const material=el('details');material.open=true;material.append(el('summary','题目、支架和新增证据'));
        renderSnapshot(material,task.task,'原任务');
        renderSnapshot(material,task.support,'查看记录');
        renderSnapshot(material,task.check,'检查题');
        renderSnapshot(material,task.update,'新增证据与决定');
        fieldset.append(material,el('h3','学生操作与回答'));
        const optionLabel=(value,arr)=>arr?.find(o=>o.value===value)?.label||display(value);
        const inspectionLabel=key=>optionLabel(key,task.task?.evidence);
        for(const [key,label] of Object.entries(mapped)){
          if(key==='reason'||key==='reflectionReason'){
            const text=reasonText(task,key);
            if(text)field(fieldset,label,text);
            continue;
          }
          if(!Object.hasOwn(task.response,key)){
            if(key==='inspections'&&task.support&&task.events.some(event=>event.type==='support_action_saved'&&!event.inspections?.length)){
              field(fieldset,label,'选择不打开记录，直接进入新题');
            }
            continue;
          }
          let value=task.response[key];
          const optionsFor={
            evidenceChoice:task.task?.evidenceOptions,verificationChoice:task.task?.verificationOptions,
            choice:task.task?.planChoices||task.task?.options,initialReason:task.task?.evidence,
            inspectionConclusion:task.support?.inspectionConclusions,reflectionConclusion:task.update?.conclusions,
            initialAnswer:task.task?.question?.options,checkAnswer:task.check?.question?.options,reflectionDecision:task.update?.decisions
          }[key];
          if(key==='inspections'&&Array.isArray(value))value=value.map(k=>task.observations?.[k]||inspectionLabel(k));
          else if(key==='configPlan')value=settingsText(task.task,value);
          else if(optionsFor)value=Array.isArray(value)?value.map(k=>optionLabel(k,optionsFor)):optionLabel(value,optionsFor);
          field(fieldset,key==='initialReason'&&Array.isArray(task.response[key])?'核查计划':label,value);
        }
        if(!Object.keys(task.response).length||task.response.skipped)fieldset.append(el('p','该任务缺少作答记录，相关评分点保留缺失。'));
        const logs=el('details');logs.append(el('summary','操作记录与材料可见情况'));
        for(const event of task.events||[]){
          const {sequence,phase,type,key,inspections,plannedInspections,...details}=event;
          const trail=key?[inspectionLabel(key),task.observations?.[key]].filter(Boolean).join(' · ')
            : plannedInspections?plannedInspections.map(inspectionLabel).join('、')
            : Array.isArray(inspections)?inspections.map(inspectionLabel).join('、')||'直接进入独立检查':display(details);
          logs.append(el('p',`${sequence||''} · ${phase||''} · ${type||''} ${trail}`));
        }
        for(const receipt of task.receipts||[])logs.append(el('p',`${receipt.phase||''} · ${receipt.key?inspectionLabel(receipt.key):receipt.kind||''} · ${receipt.visible?'有可见记录':'无可见记录'}`));
        fieldset.append(logs);
        fieldset.append(el('h3','评分量规'),el('p',task.guide||''));if(task.scoringProcedure)fieldset.append(el('p',task.scoringProcedure));if(task.missingPolicy)fieldset.append(el('p',task.missingPolicy));
        if(task.scoringAnchors?.length){const anchors=el('details');anchors.append(el('summary','具体评分例子'));for(const a of task.scoringAnchors)anchors.append(el('p',`${a.case||''}：${a.example||''}。${a.rule||''}`));fieldset.append(anchors);}
        scoreControls[task.id]=[];
        for(const [i,c] of task.criteria.entries()){
          if(task.automaticPoints&&i<2){const p=el('p',`${c.label} · 系统计分：${task.automaticPoints[i]??'缺失'}`);p.className='rater-automatic';fieldset.append(p);scoreControls[task.id].push(null);continue;}
          const criteria=el('ol');criteria.start=0;for(const text of c.levels||[])criteria.append(el('li',text));fieldset.append(el('strong',c.label),criteria);
          scoreControls[task.id].push(scoreSelect(fieldset,`${task.title}：${c.label}`,2,packet.myRating?.ratings?.[task.id]?.[i],readonly));
        }
        panel.append(fieldset);
      }
      readScores=()=>Object.fromEntries(Object.entries(scoreControls).map(([id,controls])=>[id,controls.map(c=>c?selection(c):null)]));
    }
    if(!readonly)panel.append(button('保存这份独立评分',async()=>{const result=await api('submit',{blindId:packet.blindId,responseFingerprint:packet.responseFingerprint,scores:readScores(),...(note?{note:note.value}:{})});await load(packet.blindId);status.textContent='评分已提交，原始独立记录已保存。';}));
    content.append(panel);
  }
  async function load(keep=''){
    queue=await api('queue');login.hidden=true;root.hidden=false;root.replaceChildren(el('h2',queue.rater+' · 评分任务'));
    const counts=Object.fromEntries(Object.keys(states).map(key=>[key,queue.items.filter(i=>i.status===key).length]));root.append(el('p',`待评分 ${counts.pending} · 已提交 ${counts.saved} · 已结束 ${counts.closed}`));
    const bar=el('div');bar.className='rater-toolbar';select=el('select');select.setAttribute('aria-label','选择匿名评分任务');select.append(new Option('请选择任务',''));
    for(const item of queue.items)select.append(new Option(`${titles[item.scope]} · ${item.blindId.slice(0,12)} · ${states[item.status]}`,item.blindId));
    content=el('div');content.id='rater-case-content';const open=async()=>{if(!select.value){content.replaceChildren();return;}displayPacket(await api('packet?case='+encodeURIComponent(select.value)));};
    bar.append(select,button('打开任务',open),button('刷新任务',()=>load(select.value)),button('退出',()=>logout()));root.append(bar,content);
    if(keep&&queue.items.some(i=>i.blindId===keep)){select.value=keep;await open();}else if(!queue.items.length)content.append(el('p','目前没有符合凭证范围的评分任务。'));
  }
  document.getElementById('rater-login-form').onsubmit=async event=>{event.preventDefault();token=credential.value.trim();credential.value='';status.textContent='正在读取评分任务…';try{await load();status.textContent='评分工作台已打开。';}catch(error){logout(error.message);}};
})();
