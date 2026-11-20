(function(global){
  'use strict';
  let model=null,dialog=null,body=null,status=null,clockNode=null,ownerToken='',ownerKey='',draft={},saveTimer=0,timer=0,observer=null,visibleTimer=0,queue=Promise.resolve(),pending=null,busy=false,offset=0,epoch=0;
  const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x;};
  const token=()=>typeof state!=='undefined'?state.authToken:'';
  const id=()=>crypto.randomUUID();
  const context=()=>ownerToken&&ownerToken===token()&&model?{runId:model.runId,status:model.status}:null;
  function notify(){const current=context();global.dispatchEvent(new CustomEvent('cq:regulation-state',{detail:{runId:current?.runId||null,status:current?.status||null,opened:Boolean(current&&dialog?.open)}}));}
  function close(){clearTimeout(saveTimer);clearInterval(timer);clearTimeout(visibleTimer);observer?.disconnect();dialog?.close();notify();global.KnowledgeAssistant?.refreshSupportSurface?.();}
  function reset(){epoch++;close();model=null;draft={};pending=null;ownerToken='';queue=Promise.resolve();notify();}
  async function request(payload){
    const expectedToken=ownerToken,expectedEpoch=epoch;
    if(!expectedToken||token()!==expectedToken)throw new Error('账号已变化，请重新打开任务。');
    const headers={Authorization:'Bearer '+expectedToken,'Content-Type':'application/json'};if(global.StudyEntry?.arm)headers['X-Study-Arm']=global.StudyEntry.arm;
    let error;for(let attempt=0;attempt<2;attempt++){
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
      try{const r=await fetch('api/study/regulation',{method:payload?'POST':'GET',headers,signal:controller.signal,...(payload?{body:JSON.stringify(payload)}:{})});const data=await r.json();if(token()!==expectedToken||ownerToken!==expectedToken||epoch!==expectedEpoch)throw new Error('账号或任务已变化，请重新打开。');if(!r.ok||data.ok!==true)throw Object.assign(new Error(data.message||'保存未成功，请重试。'),{status:r.status});return data.data;}
      catch(e){error=e;if(e.status&&![408,429,502,503,504].includes(e.status))throw e;if(token()!==expectedToken||epoch!==expectedEpoch)throw e;}
      finally{clearTimeout(timeout);}
    }throw Object.assign(new Error('连接暂时中断，填写内容仍留在当前页面。请重试保存。'),{cause:error});
  }
  function accept(value){if(value.runId!==model?.runId&&model)throw new Error('学习轮次已变化，请重新打开。');model=value;offset=Date.parse(value.serverNow)-Date.now();const run=global.ThreeArmStudyUI?.run;if(ownerToken===token()&&run?.id===value.runId)global.ThreeArmStudyUI?.setRun?.({...run,regulationActive:value.status==='active'});notify();global.KnowledgeAssistant?.refreshSupportSurface?.();return value;}
  function post(action,answers,extra={}){
    const operation=async()=>{
      if(pending){const same=pending.action===action&&JSON.stringify(pending.answers||{})===JSON.stringify(answers||{})&&(!extra.receiptId||pending.receiptId===extra.receiptId);const replay=accept(await request(pending));pending=null;if(same)return replay;}
      const payload={action,runId:model.runId,revision:model.revision||0,requestId:id(),taskId:model.taskId??null,phase:model.phase,...(answers?{answers}:{}),...extra};
      // Only unacknowledged requests are replayed; reuse exactly the same body and key.
      pending=payload;try{const result=await request(payload);pending=null;return accept(result);}catch(e){if(e.status&&e.status<500&&e.status!==429)pending=null;throw e;}
    };
    queue=queue.catch(()=>{}).then(operation);return queue;
  }
  async function perform(fn){if(busy)return;busy=true;dialog?.setAttribute('aria-busy','true');try{await fn();}catch(e){if(status)status.textContent=e.message;}finally{busy=false;dialog?.removeAttribute('aria-busy');}}
  function button(text,fn,kind=''){const b=el('button',text,kind);b.type='button';b.onclick=()=>perform(fn);return b;}
  function fields(){if(!model?.taskId)return {};const keys=model.task?.kind==='scenario'?['choice','reason','verification','configPlan']:{attempt:['initialAnswer','initialReason','confidence'],support:['helpChoice','actionChoice','decisionReason','actionNote','selfCheckAnswer','selfCheckReason'],check:['checkAnswer','checkReason'],reflect:['reflectionDecision','reflectionReason']}[model.phase]||[];return Object.fromEntries(keys.filter(k=>Object.hasOwn(draft,k)).map(k=>[k,draft[k]]));}
  async function persist(){clearTimeout(saveTimer);if(model?.status==='active'&&model.taskId){status.textContent='正在保存…';await post('draft',fields());status.textContent='草稿已保存';}}
  function changed(key,value){draft[key]=value;clearTimeout(saveTimer);status.textContent='尚有内容待保存';saveTimer=setTimeout(()=>{persist().catch(e=>{if(status)status.textContent=e.message;});},1200);}
  function choices(parent,label,key,options){const f=el('fieldset'),legend=el('legend',label);f.append(legend);for(const o of options){const row=el('label',undefined,'reg-choice'),input=el('input');input.type='radio';input.name='reg-'+key;input.value=o.value;input.checked=draft[key]===o.value;input.onchange=()=>changed(key,o.value);row.append(input,el('span',o.label));f.append(row);}parent.append(f);}
  function textarea(parent,label,key,placeholder){const l=el('label',undefined,'reg-text-label');l.append(el('span',label));const input=el('textarea');input.rows=2;input.maxLength=600;input.value=draft[key]||'';input.placeholder=placeholder||'一句话即可；暂时说不清也可以如实写下。';input.oninput=()=>changed(key,input.value);l.append(input);parent.append(l);}
  function figure(parent,q){if(!q?.figure)return;const f=q.figure;if(!/^assets\/assessment\/functions-limits-(?:r11\/[a-z0-9-]+\.svg|r34\/sensor\.png)$/.test(f.src))return;const wrap=el('figure',undefined,'reg-figure'),img=el('img');img.src=f.src;img.alt=f.alt;img.width=f.width;img.height=f.height;const fallback=el('p',f.alt,'reg-figure-fallback');fallback.hidden=true;img.onerror=()=>{img.hidden=true;fallback.hidden=false;};wrap.append(img,fallback,el('figcaption',f.caption));parent.append(wrap);}
  function math(parent,q,key){if(q.table){const table=el('table');table.className='reg-evidence-table';q.table.forEach((row,i)=>{const tr=el('tr');row.forEach(cell=>tr.append(el(i?'td':'th',cell)));table.append(tr);});parent.append(table);}const section=el('section',undefined,'reg-question');section.append(el('h3',q.prompt));figure(section,q);choices(section,'请选择你的回答',key,q.options.filter(o=>o.value!=='__skip__'));const skip=el('button','这道数学题暂不作答','reg-text-button');skip.type='button';skip.onclick=()=>{changed(key,'__skip__');for(const radio of section.querySelectorAll('input'))radio.checked=false;skip.textContent='已选择：这道数学题暂不作答';};if(draft[key]==='__skip__')skip.textContent='已选择：这道数学题暂不作答';if(!model.instrument?.compactEvidence)section.append(skip);parent.append(section);}
  function previous(parent,q,key){const details=el('details',undefined,'reg-previous');details.open=true;details.append(el('summary','查看刚才的题目和自己的回答'),el('p',q.prompt));figure(details,q);if(q.table){const table=el('table',undefined,'reg-evidence-table');q.table.forEach((row,i)=>{const tr=el('tr');row.forEach(v=>tr.append(el(i?'td':'th',v)));table.append(tr);});details.append(table);}details.append(el('p','你的选择：'+(q.options.find(o=>o.value===draft[key])?.label||'尚未作答')));parent.append(details);}
  function visibility(target){clearTimeout(visibleTimer);observer?.disconnect();const receipt=model.receipt;if(!receipt||receipt.visible)return;const captured={run:model.runId,task:model.taskId,phase:model.phase,id:receipt.id};let inView=false;
    const arm=()=>{clearTimeout(visibleTimer);if(!inView||document.hidden)return;visibleTimer=setTimeout(async()=>{if(document.hidden||!dialog?.open||model?.runId!==captured.run||model.taskId!==captured.task||model.phase!==captured.phase)return;try{await post('visible',null,{receiptId:captured.id});}catch(e){if(status&&e.status!==409)status.textContent='可见状态暂未记录；你的作答仍可继续保存。';}},1200);};
    observer=new IntersectionObserver(entries=>{inView=entries.some(e=>e.intersectionRatio>=0.5);arm();},{threshold:[0,.5,1]});observer.observe(target);dialog._visibility=arm;
  }
  function updateClock(){if(!clockNode||!model?.deadlineAt)return;const n=Math.max(0,Math.ceil((Date.parse(model.deadlineAt)-(Date.now()+offset))/1000));clockNode.textContent=`剩余 ${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`;if(n<=0&&model.status==='active'){clearInterval(timer);request().then(accept).then(render).catch(e=>status.textContent=e.message);}}
  function render(){
    clearTimeout(saveTimer);clearTimeout(visibleTimer);observer?.disconnect();clearInterval(timer);draft={...(model.draft||{})};
    if(!dialog){dialog=el('dialog');dialog.id='regulation-transfer-dialog';dialog.className='reg-transfer-window';document.body.append(dialog);dialog.oncancel=e=>{e.preventDefault();perform(async()=>{await persist();close();});};}
    const head=el('header',undefined,'reg-header'),title=el('div');title.append(el('p','新情境任务','reg-eyebrow'),el('h2',model.task?.title||'在新任务中作出决定'));clockNode=el('span',undefined,'reg-clock');head.append(title,clockNode);body=el('main',undefined,'reg-body');status=el('p','', 'reg-status');status.setAttribute('role','status');const footer=el('footer',undefined,'reg-footer');dialog.replaceChildren(head,body,status,footer);
    if(model.status==='available'){body.append(el('p',model.instrument?.timingPolicy==='advisory_no_forced_cutoff'?'两道实际任务各约6分钟，随后一道配置情境约3分钟。先阅读说明，再开始。':'这一部分含两道新题和两个配置情境。先阅读操作说明，再进入任务。'),el('p',model.instrument?.timingPolicy==='advisory_no_forced_cutoff'?'按自己的情况作决定。需要更多时间或遇到技术问题时请告知主试；作答会持续保存。':'进入第一个任务后开始计时，已有作答会保存。')); footer.append(button('阅读任务说明',async()=>{await post('start');render();},'reg-primary'),button('稍后开始',close));}
    else if(model.status==='locked'||model.status==='legacy'){body.append(el('p',model.reason));footer.append(button('返回',close));}
    else if(model.status!=='active'){
      body.append(el('h3',model.status==='expired'?'本次时间已到':'已完成'),el('p',model.message));
      if(model.followupSurvey){body.append(el('p','接下来填写简短的随访问卷。'),button('填写随访问卷',async()=>{close();await global.ThreeArmStudyUI.openSurvey('followup');},'reg-primary'));}
      if(model.followup){
        const section=el('section',undefined,'reg-followup');section.append(el('h3','最后一项回访（选填）'),el('p',model.followup.prompt));
        if(model.followup.submittedAt)section.append(el('p',model.followup.response||'已选择不填写。'));
        else{
          const label=el('label','额外学习情况'),input=el('textarea');input.rows=3;input.maxLength=1000;input.placeholder='没有可写“没有”；有的话，写大约多久、用了什么资源。';input.setAttribute('aria-label','额外学习情况');
          const key='calculus-regulation-followup:'+model.runId;try{input.value=localStorage.getItem(key)||'';}catch{}
          input.oninput=()=>{try{localStorage.setItem(key,input.value);}catch{}};label.append(input);section.append(label);
          const save=async text=>{await post('outside_practice',{outsidePractice:text});try{localStorage.removeItem(key);}catch{}render();};
          section.append(button('保存回访',()=>save(input.value),'reg-primary'),button('不填写，继续',()=>save(''),'reg-text-button'));
        }
        body.append(section);
      }
      footer.append(button('返回后续任务',async()=>{close();await global.ThreeArmStudyUI?.openTasks?.();},'reg-primary'));
    }
    else{
      const taskCount=model.instrument.order?.length||4,scenarioCount=model.instrument.order?.filter(t=>t.kind==='scenario').length||2;
      if(model.phase==='orientation'){body.append(el('p',model.instrument.introduction));const list=el('ol');['先试一道新题，说明自己的依据。','根据需要自己核对或使用线索。','收起线索，完成一道新题的小检查。','根据新例决定是否继续或调整帮助。'].forEach(t=>list.append(el('li',t)));body.append(list,el('p',`之后还有${scenarioCount}个简短配置情境。回答不必写长篇文字。`));footer.append(button('我了解了，进入第一个任务',async()=>{await post('begin');render();},'reg-primary'));}
      else if(model.phase==='summary'){body.append(el('h3',`${taskCount}个任务的记录已保存`),el('p','点击完成结束本次任务。'));footer.append(button('完成本次任务',async()=>{await post('finish');render();},'reg-primary'));}
      else{
        const t=model.task;body.append(el('p',`任务 ${model.taskIndex+1} / ${taskCount}`,'reg-progress'),el('p',t.context));
        if(t.kind==='scenario'){
          body.append(el('h3',t.prompt));
          const separate=model.instrument.separateDecisionAndAction;
          let planControls=[];
          if(separate){choices(body,'你的安排','choice',t.options);body.lastElementChild.addEventListener('change',()=>{
            const editing=draft.choice==='change';
            for(const select of planControls){select.hidden=!editing;if(!editing)select.value='';}
            if(!editing)changed('configPlan',{});
          });}
          if(t.dimensions){const settings=el('div',undefined,'reg-settings-grid');
            body.append(el('p','下面是他当前的六项设置。可选一至两项讨论；也可以保持，或先了解更多情况。'));
            for(const d of t.dimensions){const box=el('label',undefined,'reg-setting');box.append(el('strong',d.label));const current=d.options.find(o=>o[0]===t.currentSettings[d.id]);box.append(el('small','当前：'+(current?.[1]||'')));const select=el('select');select.setAttribute('aria-label',d.label);const empty=el('option','本次不调整这一项');empty.value='';select.append(empty);if(separate){planControls.push(select);select.hidden=draft.choice!=='change';}
            for(const o of d.options){if(separate&&o[0]===t.currentSettings[d.id])continue;const option=el('option',o[1]);option.value=o[0];select.append(option);}select.value=draft.configPlan?.[d.id]||'';select.onchange=()=>{const plan={...draft.configPlan};if(select.value)plan[d.id]=select.value;else delete plan[d.id];if(Object.keys(plan).length>2){select.value='';status.textContent='请最多选择两项最相关的设置。';return;}changed('configPlan',plan);};box.append(select);settings.append(box);}body.append(settings);}
          if(!separate)choices(body,'你的安排','choice',t.options);textarea(body,'哪些具体情况支持你的安排？','reason','可以写短语：看到了什么；为什么这样安排。');textarea(body,'下一次观察什么？出现什么情况时重新考虑？','verification','先了解更多时，请写要查看什么，以及不同结果会怎样影响你的决定。');}

        else if(model.instrument.compactEvidence){
          const observe=async key=>{clearTimeout(saveTimer);await post('inspect',{inspection:key});render();};
          if(model.phase==='attempt'){
            math(body,t.question,'initialAnswer');choices(body,t.evidencePrompt||(t.id==='sensor'?'你主要看了哪里？':'你最想核对哪一行？'),'initialReason',t.evidence);
          }else if(model.phase==='support'){
            previous(body,t.reviewQuestion,'initialAnswer');body.append(el('h3',t.invitation));
            const controls=el('section',undefined,'reg-help');
            if(t.id==='sensor'){
              const label=el('label',t.actions.find(x=>x.value==='inspect')?.label||'把读数线移向 5 的左侧或右侧'),slider=el('input');slider.type='range';slider.min='-1';slider.max='1';slider.step='1';slider.value='0';
              slider.onchange=()=>{if(Number(slider.value))perform(()=>observe(Number(slider.value)<0?'left':'right'));};label.append(slider);controls.append(label);
            }else {
              for(const [key,text] of [['three','实测编号 3'],['four','实测编号 4']])controls.append(button(t.actions.find(x=>x.value===key)?.label||text,()=>observe(key),'reg-secondary'));
            }
            controls.append(button(t.actions.find(x=>x.value==='hint').label,()=>observe('hint'),'reg-secondary'));
            for(const observation of model.observations||[])controls.append(el('p',observation,'reg-hint'));
            body.append(controls);if(model.observations?.length)requestAnimationFrame(()=>visibility(controls.lastElementChild));
          }else if(model.phase==='check'){
            body.append(el('p',t.notice,'reg-notice'));math(body,t.question,'checkAnswer');
          }else if(model.phase==='reflect'){
            body.append(el('p',t.checkFeedback.label,'reg-notice'),el('h3',t.newEvidence));
            if(!model.updateResult){
              for(const o of t.decisions)body.append(button(o.label,async()=>{await post('update',{reflectionDecision:o.value});render();},'reg-secondary'));
            }else{
              body.append(el('p',model.updateResult,'reg-hint'));textarea(body,t.responsePrompt||'刚才哪条信息让你这样处理？','reflectionReason','一句话即可。');
            }
          }
        }
        else if(model.phase==='attempt'){math(body,t.question,'initialAnswer');textarea(body,'你这样判断的依据','initialReason');choices(body,'现在的把握','confidence',t.confidenceOptions);}
        else if(model.phase==='support'&&!/^regulation-transfer-r(?:28|29|31|32)-/.test(model.instrument.version)){
          previous(body,t.reviewQuestion,'initialAnswer');choices(body,'准备怎样做','helpChoice',t.choices);if(t.help)body.append(el('p',t.help.text,'reg-hint'));if((t.help?.level||0)<2)body.append(button('查看线索',async()=>{await post('help',fields());render();}));choices(body,'下一步行动','actionChoice',t.actions);textarea(body,'说明你的行动','actionNote');
        }else if(model.phase==='support'){
          previous(body,t.reviewQuestion,'initialAnswer');
          const card=el('section',undefined,'reg-help');
          if(model.instrument.separateDecisionAndAction && model.decisionCommitted && !model.executedAction){
            const plan = {hint:'看一条线索',continue:'自己核对',decline:'这次不需要'};
            card.append(el('p','刚才的打算：'+plan[draft.helpChoice]),el('p',draft.decisionReason),el('h3','现在想怎么做？'));
            textarea(card,'如果想换做法，可以在这里写下原因（选填）','actionNote');
            for(const [actionChoice,label] of [['self_check','打开原题，自己核对'],['more_help','打开一条线索'],['finish_help','结束帮助']]){
              card.append(button(label,async()=>{clearTimeout(saveTimer);await post('execute',{...fields(),actionChoice});render();},'reg-secondary'));
            }
          }else if(!model.executedAction){
            choices(card,'现在你准备怎样做？','helpChoice',t.choices);
            textarea(card,'你为什么这样决定？','decisionReason','结合刚才的尝试，写一句话即可。');
            card.append(button(model.instrument.separateDecisionAndAction?'保存我的打算':'按这个选择开始',async()=>{clearTimeout(saveTimer);await post(model.instrument.separateDecisionAndAction?'commit_decision':'execute',fields());render();},'reg-primary'));
          }else{
            card.append(el('p','本次操作：'+({hint:'使用线索',continue:'自己核对',decline:'这次不需要帮助'}[model.executedAction])),el('p',draft.decisionReason||''));
            if(model.executedAction==='continue'){
              card.append(el('h3','再核对一次原题'));math(card,t.reviewQuestion,'selfCheckAnswer');textarea(card,'核对后，你保留还是改变原判断？依据是什么？','selfCheckReason');
            }else if(model.executedAction==='hint'){
              if(t.help)card.append(el('p',t.help.text,'reg-hint'));
              if((t.help?.level||0)<2)card.append(button('再展开一步',async()=>{clearTimeout(saveTimer);await post('help',fields());render();},'reg-secondary'));
              if(model.instrument.timingPolicy!=='advisory_no_forced_cutoff')textarea(card,'看过线索后，你准备怎样处理原来的问题？','actionNote');
            }else{card.append(el('p','已收起帮助。'));if(model.instrument.timingPolicy!=='advisory_no_forced_cutoff')textarea(card,'你准备怎样独立处理原来的问题？','actionNote');}
          }
          body.append(card);requestAnimationFrame(()=>visibility(t.help?card.querySelector('.reg-hint'):card));
        }else if(model.phase==='check'){body.append(el('p',t.notice,'reg-notice'));math(body,t.question,'checkAnswer');textarea(body,'这道新题的判断依据','checkReason');}
        else if(model.phase==='reflect'){if(t.checkFeedback)body.append(el('p',t.checkFeedback.label,'reg-notice'));previous(body,t.reviewQuestion,'checkAnswer');body.append(el('h3',t.prompt));choices(body,'接下来怎样处理帮助','reflectionDecision',t.decisions);textarea(body,'新题里哪一点已想清楚，或还不确定？这怎样影响下一步？','reflectionReason','写出题目中的具体条件即可，也可以结合刚才的把握；短语或数式都可以。');}
        if((!model.instrument.compactEvidence||model.phase!=='reflect'||model.updateResult)&&(model.phase!=='support'||model.executedAction||!/^regulation-transfer-r(?:28|29|31|32)-/.test(model.instrument.version)))footer.append(button(model.phase==='reflect'||t.kind==='scenario'?'保存，进入下一任务':model.phase==='support'?(model.instrument.compactEvidence?'继续做一道新题':'收起当前材料，进入新题检查'):'保存，继续下一步',async()=>{clearTimeout(saveTimer);await post('next',fields());render();},'reg-primary'));
        if(model.instrument.allowTaskSkip!==false)footer.append(button('本任务暂不作答',async()=>{clearTimeout(saveTimer);await persist();await post('skip');render();},'reg-text-button'));
      }
      footer.append(button('保存并关闭',async()=>{await persist();close();}));body.append(el('p',model.phase==='orientation'?'按页面顺序完成即可。':'需要处理技术问题时请联系主试；关闭后仍可从后续任务回来。','reg-footnote'));updateClock();timer=setInterval(updateClock,1000);
    }
    footer.append(button('重新读取已保存记录',async()=>{await queue.catch(()=>{});pending=null;accept(await request());render();},'reg-text-button'));
    const host=document.fullscreenElement||document.body;if(dialog.parentElement!==host)host.append(dialog);if(!dialog.open)dialog.showModal();body.scrollTop=0;body.querySelector('h3')?.setAttribute('tabindex','-1');notify();
  }
  async function open(){epoch++;ownerToken=token();ownerKey=global.ThreeArmStudyUI?.run?.id||'';model=null;pending=null;queue=Promise.resolve();accept(await request());render();}
  global.RegulationTransferUI=Object.freeze({open,close,reset,get context(){return context();},get active(){return Boolean(context()&&model.status==='active'&&(!model.deadlineAt||Date.parse(model.deadlineAt)>Date.now()+offset));},get opened(){return Boolean(context()&&dialog?.open);}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(visibleTimer);else dialog?._visibility?.();});
  global.addEventListener('cq:proactive-state',()=>{if(ownerToken&&token()!==ownerToken)reset();const current=global.ThreeArmStudyUI?.run?.id;if(ownerKey&&current&&ownerKey!==current)reset();});
})(window);
