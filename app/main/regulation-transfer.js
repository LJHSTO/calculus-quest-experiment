(function(global){
  'use strict';
  let model=null,dialog=null,body=null,status=null,clockNode=null,ownerToken='',ownerKey='',draft={},saveTimer=0,timer=0,queue=Promise.resolve(),pending=null,busy=false,offset=0,epoch=0;
  const visibilityChecks = new Set();
  const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x;};
  const token=()=>typeof state!=='undefined'?state.authToken:'';
  const id=()=>crypto.randomUUID();
  const context=()=>ownerToken&&ownerToken===token()&&model?{runId:model.runId,status:model.status,deadlineAt:model.deadlineAt}:null;
  function notify(){const current=context();global.dispatchEvent(new CustomEvent('cq:regulation-state',{detail:{runId:current?.runId||null,status:current?.status||null,opened:Boolean(current&&dialog?.open)}}));}
  function close(){clearTimeout(saveTimer);clearInterval(timer);stopVisibility();dialog?.close();notify();global.KnowledgeAssistant?.refreshSupportSurface?.();}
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
    const target={taskId:model.taskId??null,phase:model.phase};
    const expectedEpoch=epoch;
    const operation=async()=>{
      if(expectedEpoch!==epoch)throw new Error('任务已变化，请重新打开。');
      if(pending){
        const previous=pending;
        const same=previous.action===action&&previous.taskId===target.taskId&&previous.phase===target.phase&&JSON.stringify(previous.answers||{})===JSON.stringify(answers||{})&&(!extra.receiptId||previous.receiptId===extra.receiptId);
        const replay=await send(previous);
        if(same)return replay;
      }
      if(action==='visible'&&(!dialog?.open||!awaitingVisibility(extra.receiptId)))return model;
      if((model.taskId??null)!==target.taskId||model.phase!==target.phase){
        render();
        return model;
      }
      const payload={action,runId:model.runId,revision:model.revision||0,requestId:id(),taskId:model.taskId??null,phase:model.phase,...(answers?{answers}:{}),...extra};
      // Only unacknowledged requests are replayed; reuse exactly the same body and key.
      return send(payload);
    };
    queue=queue.catch(()=>{}).then(operation);return queue;
  }
  async function send(payload){
    pending=payload;
    try{const result=await request(payload);if(pending===payload)pending=null;return accept(result);}
    catch(error){if(pending===payload&&error.status&&error.status<500&&![408,429].includes(error.status))pending=null;throw error;}
  }
  function showError(error) {
    if (!status) return;
    status.textContent = error.message;
    if (error.status === 409 || !error.status || error.status >= 500 || [408, 429].includes(error.status)) {
      status.append(button('重新同步已保存记录', async () => {
        clearTimeout(saveTimer);
        await queue.catch(() => {});
        if(pending){
          try{await send(pending);}catch(error){if(error.status!==409)throw error;}
        }
        accept(await request());
        render();
      }, 'reg-text-button'));
    }
  }
  async function perform(fn){if(busy)return;busy=true;dialog?.setAttribute('aria-busy','true');try{await fn();}catch(e){showError(e);}finally{busy=false;dialog?.removeAttribute('aria-busy');}}
  function button(text,fn,kind=''){const b=el('button',text,kind);b.type='button';b.onclick=()=>perform(fn);return b;}
  function fields(){
    if(!model?.taskId)return {};
    const rationale=key=>model.instrument.separateRationale?[key+'Choice',key+'Custom',key+'Note']:[key,key+'Choice'];
    const keys=model.task?.kind==='scenario'?['choice','verification','configPlan','evidenceChoice','verificationChoice',...rationale('reason')]
      :{attempt:['initialAnswer','initialReason','confidence'],support:['helpChoice','actionChoice','decisionReason','actionNote','selfCheckAnswer','selfCheckReason','inspectionConclusion'],check:['checkAnswer','checkReason'],reflect:['reflectionDecision',...(model.instrument.separateReflectionConclusion?['reflectionConclusion']:[]),...rationale('reflectionReason')]}[model.phase]||[];
    return Object.fromEntries(keys.filter(k=>Object.hasOwn(draft,k)).map(k=>[k,draft[k]]));
  }
  async function persist(){clearTimeout(saveTimer);if(model?.status==='active'&&model.taskId){status.textContent='正在保存…';await post('draft',fields());status.textContent='草稿已保存';}}
  function changed(key,value){draft[key]=value;clearTimeout(saveTimer);status.textContent='尚有内容待保存';saveTimer=setTimeout(()=>{persist().catch(showError);},1200);}
  function choices(parent,label,key,options,name='reg-'+key,selection){
    const field=el('fieldset'),legend=el('legend',label);
    const multiple=selection?.type==='multiple';
    const selected=new Set(multiple&&Array.isArray(draft[key])?draft[key]:[]);
    field.append(legend);
    const count=el('p',undefined,'reg-selection-count');
    const inputs=[];
    function sync(){
      count.textContent=`已选 ${selected.size} / ${selection.maxSelect} 项`;
      for(const input of inputs){
        input.checked=selected.has(input.value);
        input.disabled=!input.checked&&selected.size>=selection.maxSelect;
      }
    }
    for(const option of options){
      const row=el('label',undefined,'reg-choice'),input=el('input');
      input.type=multiple?'checkbox':'radio';
      input.name=name;
      input.value=option.value;
      input.checked=multiple?selected.has(option.value):draft[key]===option.value;
      input.onchange=()=>{
        if(!multiple){changed(key,option.value);return;}
        if(!input.checked)selected.delete(option.value);
        else if(selected.size<selection.maxSelect)selected.add(option.value);
        changed(key, options.map(item=>item.value).filter(value=>selected.has(value)));
        sync();
      };
      row.append(input,el('span',option.label));
      field.append(row);
      inputs.push(input);
    }
    if(multiple){
      count.setAttribute('role','status');
      legend.after(count);
      sync();
    }
    parent.append(field);
    return field;
  }
  function rationaleField(parent, task, key) {
    const choiceKey = `${key}Choice`;
    const field = choices(parent, task.reasonPrompt, choiceKey, task.reasonOptions);
    field.classList.add('reg-rationale');
    const input = el('input', undefined, 'reg-rationale-input');
    input.type = 'text';
    input.maxLength = 600;
    const separate = model.instrument.separateRationale;
    const keys = { custom: `${key}Custom`, note: `${key}Note` };
    const original = task.reasonOptions.find(option => option.value === draft[choiceKey]);
    input.value = original?.value !== 'custom' && draft[key] === original?.label ? '' : draft[key] || '';
    const entries = separate
      ? { custom: draft[keys.custom] || '', note: draft[keys.note] || '' }
      : { custom: original?.value === 'custom' ? input.value : '', note: original?.value === 'custom' ? '' : input.value };
    const inputKind = () => draft[choiceKey] === 'custom' ? 'custom' : 'note';
    const sync = () => {
      const custom = inputKind() === 'custom';
      input.hidden = !draft[choiceKey];
      input.required = custom;
      input.setCustomValidity('');
      input.placeholder = custom ? '用一句话写下你的依据' : '补充说明（选填）';
      input.setAttribute('aria-label', input.placeholder);
      input.value = entries[inputKind()];
      if (custom) field.querySelector('.reg-choice:has([value="custom"])').after(input);
      else field.append(input);
    };
    field.addEventListener('change', event => {
      if (event.target.type !== 'radio') return;
      if (!separate) changed(key, entries[inputKind()]);
      sync();
    });
    input.oninput = () => {
      input.setCustomValidity('');
      entries[inputKind()] = input.value;
      changed(separate ? keys[inputKind()] : key, input.value);
    };
    sync();
  }
  function textarea(parent,label,key,placeholder){const l=el('label',undefined,'reg-text-label');l.append(el('span',label));const input=el('textarea');input.rows=2;input.maxLength=600;input.value=draft[key]||'';input.placeholder=placeholder||'一句话即可；暂时说不清也可以如实写下。';input.oninput=()=>changed(key,input.value);l.append(input);parent.append(l);}
  function figure(parent,q){if(!q?.figure)return;const f=q.figure;if(!/^assets\/assessment\/functions-limits-(?:r11\/[a-z0-9-]+\.svg|r34\/sensor\.png|r37\/sensor\.svg)$/.test(f.src))return;const wrap=el('figure',undefined,'reg-figure'),img=el('img');img.src=typeof assessmentFigureUrl==='function'?assessmentFigureUrl(f):f.src;img.alt=f.alt;img.width=f.width;img.height=f.height;wrap.append(img,el('figcaption',f.caption));parent.append(wrap);}
  function math(parent,q,key){if(q.table){const table=el('table');table.className='reg-evidence-table';q.table.forEach((row,i)=>{const tr=el('tr');row.forEach(cell=>tr.append(el(i?'td':'th',cell)));table.append(tr);});parent.append(table);}const section=el('section',undefined,'reg-question');section.append(el('h3',q.prompt));figure(section,q);choices(section,'请选择你的回答',key,q.options.filter(o=>o.value!=='__skip__'));const skip=el('button','这道数学题暂不作答','reg-text-button');skip.type='button';skip.onclick=()=>{changed(key,'__skip__');for(const radio of section.querySelectorAll('input'))radio.checked=false;skip.textContent='已选择：这道数学题暂不作答';};if(draft[key]==='__skip__')skip.textContent='已选择：这道数学题暂不作答';if(!model.instrument?.compactEvidence)section.append(skip);parent.append(section);}
  function previous(parent,q,key){const details=el('details',undefined,'reg-previous');details.open=true;details.append(el('summary','查看刚才的题目和自己的回答'),el('p',q.prompt));figure(details,q);if(q.table){const table=el('table',undefined,'reg-evidence-table');q.table.forEach((row,i)=>{const tr=el('tr');row.forEach(v=>tr.append(el(i?'td':'th',v)));table.append(tr);});details.append(table);}details.append(el('p','你的选择：'+(q.options.find(o=>o.value===draft[key])?.label||'尚未作答')));parent.append(details);}
  function awaitingVisibility(id) {
    const record = model?.receipt?.id === id ? model.receipt : model?.observationReceipts?.find(entry => entry.id === id);
    return record && !record.visible;
  }
  function stopVisibility() {
    for (const check of visibilityChecks) check.stop();
    visibilityChecks.clear();
  }
  function scheduleVisibility(target, receipt = model?.receipt){
    if(!target||!receipt||receipt.visible)return;
    const opening=epoch;
    let inView=false, visibleTimer;
    const current=()=>epoch===opening&&target.isConnected&&dialog?.open&&awaitingVisibility(receipt.id);
    const arm=()=>{
      clearTimeout(visibleTimer);
      if(!inView||document.hidden||!current())return;
      visibleTimer=setTimeout(async()=>{
        if(!current()||document.hidden)return;
        try{await post('visible',null,{receiptId:receipt.id});}
        catch(error){if(current()&&error.status!==409)status.textContent='可见状态暂未记录；你的作答仍可继续保存。';}
      },1200);
    };
    requestAnimationFrame(()=>{
      if(!current())return;
      const observer=new IntersectionObserver(entries=>{
        inView=entries.at(-1).intersectionRatio>=0.5;
        arm();
      },{threshold:[0,.5,1]});
      observer.observe(target);
      visibilityChecks.add({arm,stop(){clearTimeout(visibleTimer);observer.disconnect();}});
    });
  }
  function updateClock(){if(!clockNode||!model?.deadlineAt)return;const n=Math.max(0,Math.ceil((Date.parse(model.deadlineAt)-(Date.now()+offset))/1000));clockNode.textContent=`剩余 ${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`;if(n<=0&&model.status==='active'){clearInterval(timer);request().then(accept).then(render).catch(showError);}}
  const steps = [
    ['attempt', '初步判断与依据'], ['support', '自主核对信息'],
    ['check', '同类新题独立检验'], ['reflect', '根据补充记录决策']
  ];
  const workbenchStepLabels = ['判断 AI 草稿', '点开数据核查', '判断新题', '选最终结论'];
  const sandboxStepLabels = ['回应知点', '动手核验', '独立检验', '更新结论'];
  const inspectionStepLabels = ['计划核查', '查看记录', '独立判断', '更新结论'];
  const taskTitles = {
    sensor: '看图判断仪表读数的趋势', rule_evidence: '读表判断哪种程序可能在运行',
    pause_case: '调整帮助设置 · 给小林留出读图空间', impasse_case: '调整帮助设置 · 帮小周理解左右极限'
  };
  const sensorContext = '仪表盘有两栏：“第 7 分钟这一刻的读数”和“靠近第 7 分钟时的趋势值”。交接便签上只写了：“第 7 分钟读数是 9。”现在要填的是“趋势值”这一栏。';
  const usesSeventhMinute = () => /^regulation-transfer-r(?:37|38)-/.test(model.instrument?.version);

  function renderOrientation(taskCount, scenarioCount) {
    if (!model.instrument.compactEvidence) {
      body.append(el('p', model.instrument.introduction));
      return;
    }
    const card = el('section', undefined, 'reg-orientation');
    card.append(el('h3', `共 ${taskCount} 个短任务`));
    const list = el('ul');
    list.append(el('li', '任务 1–2：看图、读表，分别完成四步判断。'), el('li',
      scenarioCount === 2 ? '任务 3–4：根据两位同学的学习情况，为他们选择合适的帮助设置。' : '任务 3：根据同学的学习情况，为他选择合适的帮助设置。'));
    card.append(list, el('p', '请选择页面上的选项，需要说明时写一句话即可。'));
    body.append(card);
  }

  function renderStepper() {
    const stepper = el('ol', undefined, 'reg-stepper');
    stepper.setAttribute('aria-label', '当前任务的四个步骤');
    steps.forEach(([phase, label], index) => {
      const caption = model.instrument.inspectionPlanHandoff ? inspectionStepLabels[index]
        : model.instrument.coRegulationSandbox ? sandboxStepLabels[index] : model.instrument.directScenarioGrid ? workbenchStepLabels[index] : label;
      const step = el('li', `${index + 1}. ${caption}`);
      if (model.phase === phase) step.setAttribute('aria-current', 'step');
      stepper.append(step);
    });
    return stepper;
  }

  function scenarioSection(number, heading) {
    const section = el('section', undefined, 'reg-scenario-step');
    section.append(el('h3', `第 ${number} 步 · ${heading}`));
    body.append(section);
    return section;
  }

  function renderScenario(task) {
    const structured = Boolean(task.evidenceOptions && task.verificationOptions);
    if (structured) choices(scenarioSection(1, '找出关键线索'), task.evidencePrompt, 'evidenceChoice', task.evidenceOptions);

    const planSection = structured ? scenarioSection(2, '选择调整方案') : body;
    const separate = model.instrument.separateDecisionAndAction;
    planSection.append(el(structured ? 'p' : 'h3', task.prompt));
    if (separate) choices(planSection, '你的安排', 'choice', task.options);
    const choiceField = separate ? planSection.lastElementChild : null;
    if (task.dimensions) {
      const caption = el('p', undefined, 'reg-setting-caption');
      caption.setAttribute('aria-live', 'polite');
      const settings = el('div', undefined, 'reg-settings-grid');
      const syncSettings = () => {
        const editable = !separate || draft.choice === 'change';
        settings.classList.toggle('is-editable', editable);
        caption.textContent = editable ? `已调整 ${Object.keys(draft.configPlan || {}).length} / 2 项`
          : '（在上方选择「调整一至两项」后，即可在下方下拉修改最多 2 项设置）';
        for (const select of settings.querySelectorAll('select')) {
          select.hidden = !editable;
          select.disabled = !editable;
        }
      };
      for (const dimension of task.dimensions) {
        const box = el('label', undefined, 'reg-setting');
        const current = task.currentSettings[dimension.id];
        box.append(el('strong', dimension.label), el('small', '当前：' + (dimension.options.find(([value]) => value === current)?.[1] || '')));
        const select = el('select');
        select.setAttribute('aria-label', dimension.label);
        select.dataset.dimension = dimension.id;
        const empty = el('option', '本次不调整这一项');
        empty.value = '';
        select.append(empty);
        for (const [value, label] of dimension.options) {
          if (separate && value === current) continue;
          const option = el('option', label);
          option.value = value;
          select.append(option);
        }
        select.value = draft.configPlan?.[dimension.id] || '';
        select.onchange = () => {
          const plan = { ...draft.configPlan };
          if (select.value) plan[dimension.id] = select.value;
          else delete plan[dimension.id];
          if (Object.keys(plan).length > 2) {
            select.value = draft.configPlan?.[dimension.id] || '';
            status.textContent = '最多调整两项设置。请先取消一项，再选择其他设置。';
            return;
          }
          changed('configPlan', plan);
          syncSettings();
        };
        box.append(select);
        settings.append(box);
      }
      choiceField?.addEventListener('change', () => {
        if (draft.choice !== 'change') {
          for (const select of settings.querySelectorAll('select')) select.value = '';
          changed('configPlan', {});
        }
        syncSettings();
      });
      planSection.append(caption, settings);
      syncSettings();
    }
    if (!separate) choices(planSection, '你的安排', 'choice', task.options);

    const reason = structured ? scenarioSection(3, '一句话说明理由') : body;
    textarea(reason, '情境里哪些具体情况支持你的安排？', 'reason', '引用一条记录，说明它为什么支持你的选择。');
    if (structured) choices(scenarioSection(4, '选择下一题的检验方式'), task.verificationPrompt, 'verificationChoice', task.verificationOptions);
    const verification = structured ? scenarioSection(5, '写下判断调整是否奏效的标准') : body;
    textarea(verification, '看到什么现象说明调整奏效？出现什么情况时，你会重新调整？', 'verification', '写一句话，说明你会根据下一题的哪些表现作判断。');
  }

  function renderCompactTask(task) {
    if (model.phase === 'attempt') {
      math(body, task.question, 'initialAnswer');
      choices(body, task.evidencePrompt || '你主要依据哪条记录？', 'initialReason', task.evidence);
    } else if (model.phase === 'support') {
      previous(body, task.reviewQuestion, 'initialAnswer');
      body.append(el('h3', task.invitation));
      const controls = el('section', undefined, 'reg-help');
      const buttons = el('div', undefined, 'reg-inspection-buttons');
      const inspected = draft.inspections || [];
      const minute = usesSeventhMinute() ? 7 : 5;
      const actions = task.id === 'sensor'
        ? [['left', `查看第 ${minute} 分钟左侧附近的读数`], ['right', `查看第 ${minute} 分钟右侧附近的读数`]]
        : [['three', '查看编号 3 的实测结果'], ['four', '查看编号 4 的实测结果']];
      for (const [key, label] of [...actions, ['hint', task.actions.find(action => action.value === 'hint').label]]) {
        const control = button(label, async () => {
          const scroll = body.scrollTop;
          await post('inspect', { inspection: key });
          render();
          body.scrollTop = scroll;
          body.querySelector(`[data-inspection="${key}"]`)?.focus({ preventScroll: true });
        }, 'reg-secondary');
        control.dataset.inspection = key;
        if (inspected.includes(key)) control.append(el('span', '✓ 已查看', 'reg-inspected'));
        buttons.append(control);
      }
      controls.append(buttons);
      for (const [index, observation] of (model.observations || []).entries()) {
        const text = task.id === 'sensor' && usesSeventhMinute() && inspected[index] === 'hint'
          ? '便签上记的 9，只是第 7 分钟那一刻的单点读数。' : observation;
        controls.append(el('p', text, 'reg-hint'));
      }
      body.append(controls, el('p', '你可以按需要点击上方按钮查看一项或多项核对记录，也可以直接跳过核对；准备好后点击下方「继续做一道新题」。'));
      const latest = controls.querySelector('.reg-hint:last-child');
      scheduleVisibility(latest);
    } else if (model.phase === 'check') {
      const transition = task.id === 'sensor' ? '下面换一台新仪表（观察第 3 分钟）' : '下面换一批新数据';
      body.append(el('p', `核对结束 · ${transition}，请独立完成判断。`, 'reg-notice'));
      math(body, task.question, 'checkAnswer');
    } else if (model.phase === 'reflect') {
      body.append(el('p', '系统刚载入了一条补充记录，请先点选下一步做法，再用一句话说明依据。', 'reg-notice'),
        el('p', task.checkFeedback.label), el('h3', task.newEvidence));
      if (!model.updateResult) {
        const actions = el('div', undefined, 'reg-inspection-buttons');
        for (const option of task.decisions) actions.append(button(option.label, async () => {
          await post('update', { reflectionDecision: option.value });
          render();
          body.querySelector('textarea')?.focus();
        }, 'reg-secondary'));
        body.append(actions);
      } else {
        const selected = task.decisions.find(option => option.value === draft.reflectionDecision);
        body.append(el('p', `已选做法 · ${selected?.label || draft.reflectionDecision}`, 'reg-selected-action'), el('p', model.updateResult, 'reg-hint'));
        textarea(body, task.responsePrompt || '刚才哪条信息让你这样处理？', 'reflectionReason', '一句话即可。');
      }
    }
  }

  function missionBar() {
    const bar = el('ol', undefined, 'reg-mission-bar');
    bar.setAttribute('aria-label', '四项任务进度');
    const completed = model.phase === 'summary' || model.status === 'submitted';
    for (const [index, task] of model.instrument.order.entries()) {
      const current = model.taskId === task.id && !completed;
      const done = completed || (model.taskId && index < model.taskIndex);
      const item = el('li', undefined, done ? 'is-done' : current ? 'is-current' : 'is-pending');
      if (model.instrument.coRegulationSandbox) item.dataset.kind = task.kind;
      if (current) item.setAttribute('aria-current', 'step');
      const marker = el('span', done ? '✓' : `${index + 1}.`, 'reg-mission-number');
      if (done) marker.setAttribute('aria-label', '已完成');
      item.append(marker, el('span', task.title));
      bar.append(item);
    }
    return bar;
  }

  function renderWorkbenchOrientation() {
    const cards = el('div', undefined, 'reg-preview-grid');
    if (model.instrument.coRegulationSandbox) {
      for (const paragraph of model.instrument.introduction.split('\n\n')) {
        const [title, instruction] = paragraph.split('\n');
        const card = el('section', undefined, 'reg-preview-card');
        card.append(el('h3', title), el('p', instruction));
        cards.append(card);
      }
      if (model.instrument.separateRationale) body.append(el('p', '这四项任务看你怎样核对知点的建议，以及怎样根据学习记录调整帮助。'));
      body.append(cards, el('p', '共 4 项，预计 18 分钟。可以保存进度，稍后继续。', 'reg-orientation-meta'));
      return;
    }
    const previews = [
      ['任务 1–2', '核查 AI 草稿并点开数据验证', '判断草稿 → 点开数据 → 用新数据作结论'],
      ['任务 3–4', '直接在卡片上帮同学调好“知点”设置', '找出困扰 → 调整设置 → 选个办法检验']
    ];
    for (const [range, title, instruction] of previews) {
      const card = el('section', undefined, 'reg-preview-card');
      card.append(el('p', range, 'reg-stage-label'), el('h3', title), el('p', instruction));
      cards.append(card);
    }
    body.append(cards, el('p', '共 4 项，预计 18 分钟。可以保存进度，稍后继续。', 'reg-orientation-meta'));
  }

  function svgNode(tag, attributes = {}, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function sensorChart(visual, data = {}) {
    const first = visual.kind === 'sensor_t7';
    const minutes = first ? [5, 6, 7, 8, 9] : [1, 2, 3, 4, 5];
    const values = model.instrument.coRegulationSandbox
      ? (first ? [0, 2, 4, 6, 8, 10] : [10, 12, 14, 16])
      : (first ? [0, 5, 9, 10] : [10, 12, 15, 16]);
    const target = minutes[2];
    const x = minute => 64 + 132 * (minute - minutes[0]);
    const y = value => 194 - 150 * (value - values[0]) / (values.at(-1) - values[0]);
    const middle = x(target);
    const svg = svgNode('svg', { role: 'img', viewBox: '0 0 640 240', class: 'reg-svg-chart', 'data-visual': visual.kind });
    const labels = [];
    function line(x1, y1, x2, y2, className) {
      svg.append(svgNode('line', { x1, y1, x2, y2, class: className }));
    }
    function text(atX, atY, label, className = 'reg-chart-tick', anchor = 'middle') {
      svg.append(svgNode('text', { x: atX, y: atY, class: className, 'text-anchor': anchor }, label));
    }
    for (const value of values) {
      line(64, y(value), 592, y(value), 'reg-chart-gridline');
      text(50, y(value) + 5, value, 'reg-chart-tick', 'end');
    }
    line(64, 44, 64, 194, 'reg-chart-axis');
    line(64, 194, 592, 194, 'reg-chart-axis');
    line(middle, 34, middle, 198, 'reg-chart-reference');
    for (const minute of minutes) text(x(minute), 215, minute);
    text(64, 26, '读数', 'reg-chart-tick', 'start');
    text(592, 233, '时间 t（分钟）', 'reg-chart-tick', 'end');

    function masked(side, title, subtitle) {
      const start = side === 'left' ? 76 : middle + 14;
      svg.append(svgNode('rect', { x: start, y: 70, width: 236, height: 109, rx: 10, class: 'reg-chart-mask', 'data-mask': side }));
      text(start + 118, subtitle ? 120 : 132, title, 'reg-chart-mask-title');
      if (subtitle) text(start + 118, 148, subtitle, 'reg-chart-tick');
      labels.push([title, subtitle].filter(Boolean).join(''));
    }
    function curve(side, points, label, labelY, warm = false) {
      const coordinates = points.map(([time, value]) => [x(time), y(value)]);
      const [start, a, b, end] = coordinates;
      const path = `M ${start.join(' ')} C ${a.join(' ')}, ${b.join(' ')}, ${end.join(' ')}`;
      const color = warm ? 'is-warm' : 'is-cool';
      svg.append(svgNode('path', { d: path, class: 'reg-chart-curve ' + color, 'data-curve': side }));
      const [, value] = side === 'left' ? points.at(-1) : points[0];
      if (first || side === 'right') svg.append(svgNode('circle', { cx: middle, cy: y(value), r: 5, class: 'reg-chart-open ' + color }));
      text(side === 'left' ? 82 : middle + 20, labelY, label, `reg-chart-annotation ${color}`, 'start');
      labels.push(label);
    }
    const inspected = draft.inspections || [];
    if (first) {
      if (inspected.includes('left') && data.left) curve('left', data.left, `左侧趋近 ${data.left.at(-1)[1].toFixed(1)}`, 103);
      else masked('left', '? 左侧靠近 7 分钟', '（待点开核查）');
      if (inspected.includes('right') && data.right) curve('right', data.right, `右侧趋近 ${data.right[0][1].toFixed(1)}`, 153);
      else masked('right', '? 右侧靠近 7 分钟', '（待点开核查）');
    } else {
      curve('left', [[1, 10.6], [1.6, 10.8], [2.4, 11.6], [3, 12]], '左侧趋近 12.0 · 整点 12.0', 124);
      if (visual.rightLoaded && data.right) curve('right', data.right, `刚传回：右侧趋近 ${data.right[0][1].toFixed(1)}`, 103, true);
      else masked('right', '⏳ 右侧数据尚未传回');
    }
    const reading = first ? 9 : 12;
    svg.append(svgNode('circle', { cx: middle, cy: y(reading), r: 6, class: 'reg-chart-point' }));
    if (first) {
      svg.append(svgNode('rect', { x: middle + 13, y: 40, width: 158, height: 27, rx: 6, class: 'reg-chart-point-badge' }));
      text(middle + 23, 59, 't=7 整点读数 9.0', 'reg-chart-annotation is-point', 'start');
      labels.unshift('t=7 整点读数 9.0');
    }
    svg.setAttribute('aria-label', labels.join('；'));
    const wrap = el('figure', undefined, 'reg-live-chart');
    wrap.append(svg, el('figcaption', labels.join(' · '), 'reg-chart-caption'));
    return wrap;
  }

  function experimentTable(visual, rows, measured = {}) {
    const first = visual.kind === 'table_ab';
    const formulas = first ? ['甲', '乙'] : ['丙', '丁'];
    const table = el('table', undefined, 'reg-evidence-table reg-live-table');
    table.dataset.visual = visual.kind;
    const head = el('thead'), headers = el('tr');
    for (const label of ['输入 x', '实测输出', ...formulas.map(name => `${name}预测`)]) {
      const cell = el('th', label);
      cell.scope = 'col';
      headers.append(cell);
    }
    head.append(headers);
    const content = el('tbody');
    const inspections = draft.inspections || [];
    for (const [input, a, b, known] of rows) {
      const row = el('tr');
      row.dataset.input = input;
      const label = el('th', `x = ${input}`);
      label.scope = 'row';
      const actual = el('td');
      actual.dataset.measurement = '';
      const revealed = first ? inspections.includes(input === 3 ? 'three' : 'four') : visual.sixLoaded;
      const result = known ?? (revealed ? measured[input] : undefined);
      if (result !== undefined) {
        if (known === undefined) row.classList.add('is-new');
        actual.append(el('span', known === undefined ? '【新测出】' : '已测', 'reg-data-badge'), el('strong', result));
      } else actual.append(el('span', first ? '待补测' : '⏳ 测量中…', 'reg-data-badge is-waiting'));
      row.append(label, actual, el('td', a), el('td', b));
      content.append(row);
    }
    table.append(head, content);
    return table;
  }

  function compositeChart(visual) {
    const first = visual.kind === 'composite_t2';
    const revealed = {
      left: first ? visual.revealLeft : true,
      right: first ? visual.revealRight : visual.rightLoaded
    };
    const figure = el('figure', undefined, 'reg-composite-chart');
    figure.dataset.visual = visual.kind;
    const innerTitle = first ? '内层 F(t) = 4 − |t − 2|' : '内层 F₂(t)';
    const grid = el('div', undefined, 'reg-composite-panels');
    const makePanel = (title, xlabel, ylabel, yTicks, domain) => {
      const svg = svgNode('svg', { role: 'img', viewBox: '0 0 320 224', class: 'reg-svg-chart', 'aria-label': title });
      const x = value => 45 + (value - domain[0]) * (237 / (domain[2] - domain[0]));
      const y = value => 181 - (value - yTicks[0]) * (130 / (yTicks.at(-1) - yTicks[0]));
      const line = (x1, y1, x2, y2, cls) => svg.append(svgNode('line', { x1, y1, x2, y2, class: cls }));
      const text = (atX, atY, label, anchor = 'middle') => svg.append(svgNode('text', {
        x: atX, y: atY, 'text-anchor': anchor, class: 'reg-chart-tick'
      }, label));
      text(16, 22, title, 'start');
      text(282, 22, ylabel, 'end');
      for (const value of yTicks) {
        line(45, y(value), 282, y(value), 'reg-chart-gridline');
        text(35, y(value) + 5, value, 'end');
      }
      line(45, 43, 45, 181, 'reg-chart-axis');
      line(45, 181, 282, 181, 'reg-chart-axis');
      line(x(domain[1]), 43, x(domain[1]), 181, 'reg-chart-reference');
      for (const value of domain) text(x(value), 205, value);
      text(308, 205, xlabel);
      const segment = (points, className, data = {}) => svg.append(svgNode('polyline', {
        points: points.map(([a, b]) => `${x(a)},${y(b)}`).join(' '), class: className, ...data
      }));
      const point = (a, b, cls) => svg.append(svgNode('circle', { cx: x(a), cy: y(b), r: 5, class: cls }));
      grid.append(svg);
      return { segment, point };
    };
    const inner = makePanel(innerTitle, 't', 'u', [3, 4, 5], [1, 2, 3]);
    const outer = makePanel('外层 G(u)', 'u', 'P', [7, 9, 14, 17], [3, 4, 5]);
    const left = [[1, 3], [2, 4]];
    const right = [[3, first ? 3 : 5], [2, 4]];
    inner.segment(left, 'reg-composite-rule');
    if (first || revealed.right) inner.segment(right, 'reg-composite-rule');
    outer.segment([[3, 7], [4, 9]], 'reg-composite-rule');
    outer.segment([[4, 14], [5, 17]], 'reg-composite-rule');
    outer.point(4, 14, 'reg-chart-open is-warm');

    const caption = el('figcaption', undefined, 'reg-composite-paths');
    for (const [side, name, points] of [['left', 't → 2⁻', left], ['right', 't → 2⁺', right]]) {
      const entry = el('span', undefined, 'reg-composite-path');
      const warm = side === 'right';
      const cls = warm ? 'is-warm' : 'is-cool';
      if (revealed[side]) {
        const high = warm && !first;
        inner.segment(points, `reg-chart-curve ${cls}`, { 'data-curve': side });
        const offset = first && warm ? 0.55 : 0.9;
        outer.segment(high ? [[4 + offset, 14 + 3 * offset], [4.03, 14.09]] : [[4 - offset, 9 - 2 * offset], [3.97, 8.94]],
          `reg-chart-curve ${cls}`);
        entry.textContent = `${name}：${high ? 'u > 4，P → 14' : 'u < 4，P → 9'}`;
        entry.classList.add(cls);
      } else {
        entry.dataset.mask = side;
        entry.textContent = `${name}：${first ? '待核查复合路径' : '右侧规则尚未载入'}`;
      }
      caption.append(entry);
    }
    inner.point(2, 4, 'reg-chart-point');
    outer.point(4, 9, 'reg-chart-point');
    figure.append(grid, caption);
    return figure;
  }

  function modelTable(task) {
    const first = task.visual.kind === 'table_models_abc';
    const panel = el('section', undefined, 'reg-model-workbench');
    const formulas = el('dl', undefined, 'reg-model-formulas');
    for (const [name, formula] of task.formulas) {
      const row = el('div');
      row.append(el('dt', name), el('dd', formula));
      formulas.append(row);
    }
    const table = el('table', undefined, 'reg-evidence-table reg-live-table');
    table.dataset.visual = task.visual.kind;
    const head = el('thead'), headers = el('tr');
    for (const label of ['输入 x', '实测输出']) {
      const cell = el('th', label);
      cell.scope = 'col';
      headers.append(cell);
    }
    head.append(headers);
    const content = el('tbody');
    for (const [input, measured] of task.tableRows) {
      const row = el('tr');
      row.dataset.input = input;
      const label = el('th', `x = ${input.toFixed(1)}`);
      label.scope = 'row';
      const output = el('td');
      output.dataset.measurement = '';
      const newlyMeasured = measured !== null && (first ? ![1, 2].includes(input) : input === 2.1);
      if (measured !== null) output.append(el('strong', measured));
      else output.append(el('span', first ? '待选测' : '测量中…', 'reg-data-badge is-waiting'));
      if (newlyMeasured) row.classList.add('is-new');
      row.append(label, output);
      content.append(row);
    }
    table.append(head, content);
    panel.append(formulas, table);
    return panel;
  }

  function coordinateChart(kind, width, height, xTicks, yTicks, top, xlabelY, description) {
    const svg = svgNode('svg', { role: 'img', viewBox: `0 0 ${width} ${height}`, class: 'reg-svg-chart',
      'data-visual': kind, 'aria-label': description });
    const left = 65, right = 495, bottom = height - 48;
    const x = value => left + (right - left) * (value - xTicks[0]) / (xTicks.at(-1) - xTicks[0]);
    const y = value => bottom - (bottom - top) * (value - yTicks[0]) / (yTicks.at(-1) - yTicks[0]);
    const draw = (tag, attrs, label) => svg.appendChild(svgNode(tag, attrs, label));
    const line = (x1, y1, x2, y2, cls) => draw('line', { x1, y1, x2, y2, class: cls });
    const text = (atX, atY, label, cls = 'reg-chart-tick', anchor = 'middle') =>
      draw('text', { x: atX, y: atY, class: cls, 'text-anchor': anchor }, label);
    const circle = (a, b, r, cls, attrs = {}) => draw('circle', { cx: x(a), cy: y(b), r, class: cls, ...attrs });
    const polyline = (points, cls, attrs = {}) => draw('polyline', {
      points: points.map(([a, b]) => `${x(a)},${y(b)}`).join(' '), class: cls, ...attrs
    });
    for (const value of yTicks) {
      line(left, y(value), right, y(value), 'reg-chart-gridline');
      text(48, y(value) + 5, value, 'reg-chart-tick', 'end');
    }
    for (const value of xTicks) {
      line(x(value), top, x(value), bottom, 'reg-chart-gridline');
      text(x(value), bottom + 20, value);
    }
    line(left, top - 10, left, bottom, 'reg-chart-axis');
    line(left, bottom, right + 12, bottom, 'reg-chart-axis');
    text(47, top - 40, 'y', 'reg-chart-tick');
    text(540, xlabelY, 'x', 'reg-chart-tick');
    return { svg, x, y, draw, line, text, circle, polyline, top, bottom };
  }

  function zoomTrackChart(visual) {
    const first = visual.kind === 'zoom_track_1';
    const target = first ? 4 : 3;
    const height = first ? 6 : 5;
    const leftLoaded = !first || visual.revealLeft;
    const rightLoaded = first ? visual.revealRight : visual.rightLoaded;
    const description = [`${first ? 1 : 2} 号图，实心点 (${target}, ${height})`,
      leftLoaded ? `左侧趋近 ${height}` : '左侧近处待放大',
      rightLoaded ? `右侧趋近 ${height + 2}，空心圈` : '右侧近处待放大'].join('，');
    const { svg, x, y, draw, text, line, circle, polyline, top, bottom } = coordinateChart(
      visual.kind, 560, 280, [1, 2, 3, 4, 5, 6, 7], [3, 4, 5, 6, 7, 8, 9], 64, 252, description);
    line(x(target), top - 8, x(target), bottom, 'reg-chart-reference');
    polyline([[1, 3], [target - .6, height - .6]], 'reg-zoom-outer');
    polyline([[target + .6, height + .6], [7, 9]], 'reg-zoom-outer');
    function mask(side, from, to) {
      const left = side === 'left';
      draw('rect', { x: x(from), y: top, width: x(to) - x(from), height: bottom - top, rx: 4,
        class: 'reg-chart-mask', 'data-mask': side });
      const middle = x((from + to) / 2);
      line(middle, 50, middle, top, 'reg-chart-reference');
      text(middle + (left ? -8 : 8), 40, '待放大', 'reg-chart-mask-title', left ? 'end' : 'start');
    }
    if (leftLoaded) {
      draw('path', { d: `M ${x(target - .6)} ${y(height - .6)} C ${x(target - .44)} ${y(height - .44)}, ${x(target - .22)} ${y(height - .06)}, ${x(target)} ${y(height)}`,
        class: 'reg-chart-curve', 'data-curve': 'left' });
      text(x(target - .68), y(height) - 10, `左侧趋近 ${height}`, 'reg-chart-annotation', 'end');
    } else mask('left', target - .6, target);
    if (rightLoaded) {
      draw('path', { d: `M ${x(target)} ${y(height + 2)} C ${x(target + .24)} ${y(height + .98)}, ${x(target + .47)} ${y(height + .47)}, ${x(target + .6)} ${y(height + .6)}`,
        class: 'reg-chart-curve is-warm', 'data-curve': 'right' });
      circle(target, height + 2, 6, 'reg-chart-open is-warm');
      text(x(target + .24), y(height + 2) + 4, `右侧趋近 ${height + 2}`, 'reg-chart-annotation is-warm', 'start');
    } else mask('right', target, target + .6);
    circle(target, height, 6.5, 'reg-chart-point');
    text(x(target + .8), y(height) + 20, `f(${target}) = ${height}`, 'reg-chart-annotation is-point', 'start');
    return svg;
  }

  function curvesIntersectionChart(visual) {
    const first = visual.kind === 'curves_abc';
    const [crossX, crossY] = first ? [3, 7] : [6, 10];
    const description = `${first ? '甲、乙、丙三条候选模型' : '丙、丁两套方案'}，重合点 (${crossX}, ${crossY})`;
    const { svg, x, y, draw, line, text, circle, polyline } = coordinateChart(
      visual.kind, 560, 290, first ? [1, 2, 3, 4, 5] : [6, 7, 8],
      first ? [2, 4, 6, 8, 10, 12, 14] : [8, 10, 12, 14, 16], 85, 262, description);
    const styles = { solid: '实线', dashed: '虚线', dotted: '点划线' };
    for (const [index, { label, style, points }] of visual.models.entries()) {
      const start = 65 + index * 158, cls = `reg-candidate-line is-${style}`;
      line(start, 23, start + 32, 23, cls);
      text(start + 40, 28, `${label} ${styles[style]}`, 'reg-curve-legend', 'start');
      polyline(points, cls, { 'data-model': label });
    }
    circle(crossX, crossY, 6, 'reg-chart-crossing');
    text(x(crossX) + (first ? -12 : 15), y(crossY) - 17, first ? '三线交点 (3, 7)' : '重合点 (6, 10)',
      'reg-curve-legend', first ? 'end' : 'start');
    const strip = el('div', undefined, 'reg-measurements');
    strip.setAttribute('aria-label', '实测记录');
    for (const [a, b, retested] of visual.measurements) {
      const newlyMeasured = b !== null && (first ? a > 2 || retested : a === 8);
      if (newlyMeasured) {
        const points = Array.from({ length: 10 }, (_, index) => {
          const angle = index * Math.PI / 5 - Math.PI / 2, radius = index % 2 ? 4 : 10;
          return `${x(a) + radius * Math.cos(angle)},${y(b) + radius * Math.sin(angle)}`;
        });
        draw('polygon', { points: points.join(' '), class: 'reg-chart-star', 'data-measured': a });
      } else if (b !== null) circle(a, b, 5, 'reg-chart-measured', { 'data-measured': a });
      if (!first && b === null) text(x(8), 68, '测量中', 'reg-curve-legend');
      const waiting = first ? '待测' : '测量中';
      const label = b === null ? `${a} · ${waiting}` : `(${a}, ${b})`;
      const pill = el('span', label, newlyMeasured ? 'is-new' : b === null ? 'is-waiting' : '');
      pill.dataset.input = a;
      if (!visual.candidateInputs || b !== null) strip.append(pill);
    }
    const figure = el('figure', undefined, 'reg-curve-chart');
    if (visual.candidateInputs) strip.prepend(el('strong', '已测点'));
    figure.append(svg, strip);
    if (visual.candidateInputs) {
      const candidates = el('div', undefined, 'reg-measurements reg-candidate-inputs');
      candidates.append(el('strong', '可测候选点'));
      for (const value of visual.candidateInputs) candidates.append(el('span', `x = ${value}`));
      figure.append(candidates);
    }
    return figure;
  }

  function companionCard({ speaker, modeBadge, settingPills, text }, className) {
    const card = el('aside', undefined, className);
    const icon = el('span', settingPills ? '知' : 'AI', 'reg-companion-icon');
    icon.setAttribute('aria-hidden', 'true');
    const heading = el('div', undefined, 'reg-companion-heading');
    heading.append(icon, el('strong', speaker));
    if (!settingPills && modeBadge) heading.append(el('span', modeBadge, 'reg-ai-mode'));
    card.append(heading);
    if (settingPills) {
      const pills = el('div', undefined, 'reg-setting-pills');
      for (const label of settingPills) pills.append(el('span', label));
      card.append(pills);
    }
    card.append(el('p', text, 'reg-companion-message'));
    return card;
  }

  function renderWorkbenchBehavior(task) {
    const { visual } = task;
    const split = model.instrument.structuredRationale;
    const visualPane = split ? el('div', undefined, 'reg-visual-pane') : body;
    const actionPane = split ? el('div', undefined, 'reg-action-pane') : body;
    if (split) {
      const workbench = el('div', undefined, 'reg-workbench-split');
      workbench.append(visualPane, actionPane);
      body.append(workbench);
    }
    visualPane.append(el('p', task.stageLabel, 'reg-stage-label'));
    let intervention;
    if (model.phase === 'attempt') {
      visualPane.append(el('p', task.context));
      if (task.aiIntervention) intervention = companionCard(task.aiIntervention, 'reg-ai-intervention');
      else if (task.aiDraft) {
        const callout = el('aside', undefined, 'reg-ai-draft');
        callout.append(el('strong', task.aiDraft.speaker), el('p', task.aiDraft.text));
        visualPane.append(callout);
      }
    } else if (model.phase === 'support') visualPane.append(el('p', task.invitation));
    else if (model.phase === 'check') {
      if (task.independentBanner) visualPane.append(el('p', task.independentBanner, 'reg-independent-banner'));
      visualPane.append(el('p', task.notice, 'reg-notice'));
    } else visualPane.append(el('p', task.newEvidence, 'reg-notice'));
    if (intervention && !split) visualPane.append(intervention);
    if (visual.kind.startsWith('zoom_track')) visualPane.append(zoomTrackChart(visual));
    else if (visual.kind.startsWith('curves_')) visualPane.append(curvesIntersectionChart(visual));
    else if (['composite_t2', 'composite_v2'].includes(visual.kind)) visualPane.append(compositeChart(visual));
    else if (['table_models_abc', 'table_models_cd'].includes(visual.kind)) visualPane.append(modelTable(task));
    else if (visual.kind.startsWith('sensor')) visualPane.append(sensorChart(visual, task.chartData));
    else visualPane.append(experimentTable(visual, task.tableRows, task.measured));
    if (split && intervention) visualPane.append(intervention);
    if (split && task.aiFollowup) visualPane.append(companionCard(task.aiFollowup, 'reg-ai-followup'));

    if (model.phase === 'attempt') {
      choices(actionPane, task.question.prompt, 'initialAnswer', task.question.options);
      choices(actionPane, task.evidencePrompt, 'initialReason', task.evidence, 'reg-initialReason', task.evidenceSelection);
    } else if (model.phase === 'support') {
      const controls = el('section', undefined, 'reg-inspection-buttons');
      const inspected = draft.inspections || [];
      const planned = Array.isArray(draft.initialReason) ? draft.initialReason : [];
      const limited = Number.isInteger(task.maxInspections);
      const handoff = model.instrument.inspectionPlanHandoff;
      const staged = model.instrument.stagedInspection;
      if (handoff) {
        actionPane.parentElement.classList.add('reg-inspection-layout');
        const recap = el('section', undefined, 'reg-plan-recap');
        const planLabels = task.actions.filter(option => planned.includes(option.value)).map(option => option.label);
        recap.append(el('h3', '你的核查计划'), el('p', planLabels.join('、')));
        if (staged && !inspected.length) recap.append(el('p', '先打开计划中的一项。作出初步判断后，可以按新发现改查另一项。'));
        else if (staged && inspected.length === 1) recap.append(el('p', '先在下方作初步判断。证据够了就继续做新题，想再核对就多查一项。'));
        else if (!inspected.length) recap.append(el('p', '点下面的按钮打开记录。可以照计划查，也可以换。每打开一项用一次机会。'));
        else if (inspected.length < task.maxInspections) recap.append(el('p', '还可打开一项。也可以根据已有记录直接判断。'));
        else recap.append(el('p', '点「已打开」可以回看对应记录。'));
        actionPane.append(recap);
      }
      if (limited) {
        const quotaText = handoff
          ? `已打开 ${inspected.length} / ${task.maxInspections} 项${inspected.length === task.maxInspections ? ' · 两次机会已用完' : ''}`
          : `核验配额：已用 ${inspected.length} / ${task.maxInspections} 项`;
        const quota = el('p', quotaText, 'reg-quota-pill');
        quota.setAttribute('role', 'status');
        actionPane.append(quota);
      }
      const focusResult = (value) => {
        const result = body.querySelector(`[data-inspection-result="${value}"]`);
        result?.focus();
      };
      for (const { value, label } of task.actions) {
        const control = button(label, async () => {
          if (handoff && inspected.includes(value)) {
            focusResult(value);
            return;
          }
          const scroll = body.scrollTop;
          const hadJudgment = draft.inspectionConclusion;
          clearTimeout(saveTimer);
          if (hadJudgment && hadJudgment !== model.draft.inspectionConclusion) await post('draft', fields());
          await post('inspect', { inspection: value });
          render();
          body.scrollTop = scroll;
          if (hadJudgment) status.textContent = '记录已更新，请根据两条记录重新判断。';
          if (handoff) focusResult(value);
          else body.querySelector(`[data-inspection="${value}"]`)?.focus({ preventScroll: true });
        }, 'reg-secondary');
        control.dataset.inspection = value;
        const opened = inspected.includes(value);
        if (planned.includes(value) && (!handoff || !opened)) {
          const planLabel = inspected.length >= task.maxInspections ? '原计划 · 未打开' : '原计划';
          control.append(el('span', handoff ? planLabel : '已预选', 'reg-planned'));
        }
        if (staged && !inspected.length && !planned.includes(value)) control.disabled = true;
        if (staged && inspected.length === 1 && !opened) control.dataset.secondInspection = '';
        if (opened) control.append(el('span', handoff ? '✓ 已打开' : '✓ 已查看', 'reg-inspected'));
        else if (limited && inspected.length >= task.maxInspections) control.disabled = true;
        controls.append(control);
      }
      actionPane.append(controls);
      if (model.instrument.explicitInspectionSkip && !inspected.length) {
        actionPane.append(button(handoff ? '不打开记录，去做新题' : '不核查，直接进入下一题', async () => {
          clearTimeout(saveTimer);
          await post('skip_inspections');
          render();
        }, 'reg-text-button reg-inspection-skip'));
      }
      const observations = el('div', undefined, 'reg-observations');
      (model.observations || []).forEach((observation, index) => {
        const result = el('p', observation, 'reg-hint');
        if (handoff) {
          const key = inspected[index];
          result.dataset.inspectionResult = key;
          result.tabIndex = -1;
          result.prepend(el('strong', task.actions.find(action => action.value === key)?.label));
        }
        observations.append(result);
      });
      const resultsPane = handoff ? actionPane.parentElement : actionPane;
      if (inspected.length || !handoff) resultsPane.append(observations);
      if (task.inspectionConclusions && inspected.length) {
        choices(resultsPane, task.inspectionPrompt, 'inspectionConclusion', task.inspectionConclusions)
          .classList.add('reg-inspection-conclusion');
      }
      if (task.closureBanner) {
        const closure = el('p', task.closureBanner, 'reg-closure');
        closure.setAttribute('role', 'status');
        actionPane.append(closure);
      }
      if (model.observationReceipts?.length) {
        for (const receipt of model.observationReceipts) {
          scheduleVisibility(observations.querySelector(`[data-inspection-result="${receipt.key}"]`), receipt);
        }
      } else scheduleVisibility(observations.lastElementChild || controls);
    } else if (model.phase === 'check') {
      choices(actionPane, task.question.prompt, 'checkAnswer', task.question.options);
    } else {
      if (task.previousCheck) {
        const recap = el('p', undefined, 'reg-previous-check');
        recap.append(el('strong', '你在第 3 步独立检验的判断：'), el('span', task.previousCheck.label));
        actionPane.append(recap);
      }
      if (task.conclusions) {
        choices(actionPane, task.conclusionPrompt, 'reflectionConclusion', task.conclusions);
        choices(actionPane, '下次遇到类似题，你会怎样用知点？', 'reflectionDecision', task.decisions, 'reg-reflect-decision');
      } else if (task.aiFollowup) {
        if (!split) actionPane.append(companionCard(task.aiFollowup, 'reg-ai-followup'));
        choices(actionPane, split ? '选择结论和下次回应知点的做法' : '选择结论和下次接受 AI 建议的条件', 'reflectionDecision', task.decisions, 'reg-reflect-decision');
      } else choices(actionPane, '选出最终结论', 'reflectionDecision', task.decisions);
      if (task.reasonOptions) rationaleField(actionPane, task, 'reflectionReason');
      else textarea(actionPane, task.responsePrompt, 'reflectionReason', '一句话即可。');
    }
  }

  function renderCaseEpisode(task) {
    if (task.causalEpisode?.length) {
      const strip = el('ol', undefined, 'reg-causal-strip');
      strip.setAttribute('aria-label', `${task.caseCard.student}的学习记录`);
      for (const { step, badge, text, pills, timeline, metrics, quote } of task.causalEpisode) {
        const card = el('li', undefined, 'reg-causal-card');
        card.append(el('h3', `${step}. ${badge}`));
        if (pills) {
          const settings = el('ul', undefined, 'reg-episode-settings');
          for (const { label, value, highlight } of pills) {
            const pill = el('li', undefined, highlight ? 'is-highlighted' : '');
            pill.append(el('span', label), el('strong', value));
            settings.append(pill);
          }
          card.append(settings);
        } else if (timeline) {
          const record = el('ol', undefined, 'reg-episode-timeline');
          for (const { icon, tone, label, detail } of timeline) {
            const entry = el('li');
            const mark = el('span', icon, `reg-episode-icon is-${tone}`);
            mark.setAttribute('aria-hidden', 'true');
            const summary = el('div');
            summary.append(el('strong', label), el('p', detail));
            entry.append(mark, summary);
            record.append(entry);
          }
          card.append(record);
        } else if (metrics) {
          const stats = el('dl', undefined, 'reg-episode-metrics');
          for (const { label, value, tone } of metrics) {
            const metric = el('div', undefined, `is-${tone}`);
            metric.append(el('dt', label), el('dd', value));
            stats.append(metric);
          }
          card.append(stats, el('blockquote', `“${quote}”`));
        } else card.append(el('p', text));
        strip.append(card);
      }
      body.append(strip);
      return;
    }
    const card = el('section', undefined, 'reg-case-card');
    const details = el('dl');
    for (const [label, value] of [['学习表现', task.caseCard.goodAt], ['刚遇到的困扰', task.caseCard.trouble], ['同学原话', `“${task.caseCard.quote}”`]]) {
      const row = el('div');
      row.append(el('dt', label), el('dd', value));
      details.append(row);
    }
    card.append(el('h3', `${task.caseCard.student} · 同学求助卡`), details);
    body.append(card);
  }

  function scenarioPreview(task) {
    const concise = model.instrument.conciseSettingPreview;
    const section = el('section', undefined, 'reg-behavior-preview');
    const counter = el('p', undefined, 'reg-behavior-counter');
    counter.setAttribute('role', 'status');
    const list = el('ul', undefined, 'reg-behavior-list');
    section.append(el('h4', concise ? '新设置会怎样运作' : '设置如何改变知点的行为'), counter, list);

    function describe(settings) {
      const wrapped = Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, { value }]));
      const summary = global.LearnerPreferences?.behaviorSummary?.(wrapped);
      if(summary)return Object.fromEntries(summary);
      const descriptions=Object.fromEntries(Object.entries(settings).map(([key,value])=>[key,task.behaviorByOption?.[key]?.[value]]));
      descriptions.D5=task.reminderPreview?.[settings.D3]?.[settings.D5]??descriptions.D5;
      return descriptions;
    }

    const original = describe(task.currentSettings);
    function sync(effectiveSettings) {
      const behavior = describe(effectiveSettings);
      const rows = [];
      let changedCount = 0;
      for (const { id, label, options } of task.dimensions) {
        const value = effectiveSettings[id];
        const current = task.currentSettings[id];
        const changed = value !== current;
        const linkedChange = concise && !changed && behavior[id] !== original[id];
        if (concise && !changed && !linkedChange) continue;
        const row = el('li', undefined, changed ? 'reg-behavior-row is-changed' : 'reg-behavior-row');
        row.dataset.dimension = id;
        const heading = el('div', undefined, 'reg-behavior-label');
        heading.append(el('strong', label));
        if (changed) {
          changedCount++;
          heading.append(el('span', '本次调整', 'reg-behavior-tag'));
          const name = setting => options.find(([optionValue]) => optionValue === setting)?.[1] || '';
          row.append(heading, el('p', `原：${name(current)} · ${original[id]}`, 'reg-behavior-before'),
            el('p', `→ ${name(value)} · ${behavior[id]}`, 'reg-behavior-after'));
        } else {
          if (linkedChange) heading.append(el('span', '随讲解方式更新', 'reg-behavior-tag'));
          row.append(heading, el('p', behavior[id]));
        }
        rows.push(row);
      }
      list.replaceChildren(...rows);
      counter.textContent = concise
        ? (changedCount ? `已改 ${changedCount} 项。下方按平台规则预览。` : '选一项新设置，就能在这里看它会怎样运作。')
        : (changedCount ? `当前预览：已模拟 ${changedCount} 项调整后的知点行为` : '当前预览：与原设置一致');
    }
    return { section, sync };
  }

  function renderWorkbenchScenario(task) {
    renderCaseEpisode(task);
    const concise = model.instrument.conciseSettingPreview;
    choices(scenarioSection(1, concise ? '找出关键记录' : '找准问题原因'), task.evidencePrompt, 'evidenceChoice', task.evidenceOptions);
    const plan = scenarioSection(2, concise ? '决定怎样设置知点' : '直接帮他调整“知点”设置');
    if(task.settingsHint)plan.append(el('p', task.settingsHint, 'reg-setting-caption'));
    const count = el('p', undefined, 'reg-setting-caption');
    count.setAttribute('aria-live', 'polite');
    const direct = model.instrument.separateRationale;
    const meter = el('div', undefined, direct ? 'reg-setting-meter' : '');
    const limitMessage = el('p', '', 'reg-setting-limit');
    limitMessage.setAttribute('role', 'alert');
    meter.append(count, limitMessage);
    const grid = el('div', undefined, 'reg-settings-grid reg-direct-settings');
    const simulation = model.instrument.liveBehaviorPreview ? scenarioPreview(task) : null;
    if (simulation) grid.classList.add('reg-scenario-grid');
    const alternatives = el('div', undefined, 'reg-plan-alternatives');
    const cards = [];
    function sync() {
      const changes = draft.choice === 'change' ? draft.configPlan : {};
      count.textContent = `已修改 ${Object.keys(changes || {}).length} / 2 项`;
      for (const { dimension, current, box, select, picker, pills, badge, preview, reset } of cards) {
        const value = changes?.[dimension.id] || '';
        const option = dimension.options.find(([optionValue]) => optionValue === (value || current));
        if (select) select.value = value;
        if (picker) {
          picker.dataset.value = value;
          picker.querySelector('summary').textContent = value ? option[1] : '保持原设置';
          for (const control of picker.querySelectorAll('button')) control.setAttribute('aria-pressed', String(control.dataset.value === value));
        }
        if (pills) for (const control of pills.querySelectorAll('input')) control.checked = control.value === value;
        box.classList.toggle('is-changed', Boolean(value));
        if (badge) {
          badge.textContent = value ? `已改 → ${option[1]}` : '';
          badge.hidden = !value;
        }
        if (preview) preview.textContent = option?.[2]?.split('。')[0] || '';
        if (reset) reset.hidden = !value;
      }
      for (const option of alternatives.children) option.setAttribute('aria-pressed', String(draft.choice === option.dataset.choice));
      simulation?.sync({ ...task.currentSettings, ...changes });
      if (concise) {
        const editing = !draft.choice || draft.choice === 'change';
        grid.hidden = !editing;
        meter.hidden = !editing;
        simulation.section.hidden = !Object.keys(changes || {}).length;
      }
    }
    function edit(dimension, value) {
      const changes = { ...(draft.choice === 'change' ? draft.configPlan : {}) };
      if (value) changes[dimension] = value;
      else delete changes[dimension];
      if (Object.keys(changes).length > 2) {
        sync();
        const message = '最多修改两项设置。请先恢复一项。';
        if (direct) limitMessage.textContent = message;
        else status.textContent = message;
        return;
      }
      limitMessage.textContent = '';
      draft.choice = 'change';
      changed('configPlan', changes);
      sync();
    }
    for (const dimension of task.dimensions) {
      const current = task.currentSettings[dimension.id];
      const box = el(simulation ? 'div' : 'label', undefined, 'reg-setting');
      const currentLabel = dimension.options.find(([value]) => value === current)?.[1];
      box.append(el('strong', dimension.label), el('small', `${simulation ? '原设置' : '当前'}：${currentLabel}`));
      let select, picker, pills;
      const available = [['', '原设置'], ...dimension.options.filter(([value]) => value !== current)];
      if (direct) {
        pills = el('div', undefined, 'reg-setting-pills-control');
        pills.dataset.dimension = dimension.id;
        pills.setAttribute('role', 'radiogroup');
        pills.setAttribute('aria-label', dimension.label);
        for (const [value, label] of available) {
          const pill = el('label', undefined, 'reg-setting-pill');
          const input = el('input');
          input.type = 'radio';
          input.name = `reg-setting-${dimension.id}`;
          input.value = value;
          input.onchange = () => edit(dimension.id, value);
          pill.append(input, el('span', label));
          pills.append(pill);
        }
        box.append(pills);
      } else if (task.reasonOptions) {
        picker = el('details', undefined, 'reg-setting-picker');
        picker.dataset.dimension = dimension.id;
        const trigger = el('summary');
        const optionList = el('div', undefined, 'reg-setting-options');
        for (const [value, label] of [['', '保持原设置'], ...available.slice(1)]) {
          const option = button(label, () => {
            edit(dimension.id, value);
            picker.open = false;
            trigger.focus();
          });
          option.dataset.value = value;
          optionList.append(option);
        }
        picker.append(trigger, optionList);
        box.append(picker);
      } else {
        select = el('select');
        select.dataset.dimension = dimension.id;
        select.setAttribute('aria-label', dimension.label);
        for (const [value, label] of [['', '保持原设置'], ...dimension.options.filter(([value]) => value !== current)]) {
          const option = el('option', label);
          option.value = value;
          select.append(option);
        }
        select.onchange = () => edit(dimension.id, select.value);
        box.append(select);
      }
      let reset, preview, badge;
      if (simulation && !direct) {
        reset = button('恢复原设置', () => { edit(dimension.id, ''); (select || picker.querySelector('summary')).focus(); }, 'reg-setting-reset');
        reset.setAttribute('aria-label', `恢复${dimension.label}的原设置`);
        box.append(reset);
      } else if (!simulation) {
        badge = el('small', undefined, 'reg-setting-badge');
        preview = el('small', undefined, 'reg-setting-preview');
        preview.id = `reg-setting-effect-${dimension.id}`;
        select.setAttribute('aria-describedby', preview.id);
        box.append(badge, preview);
      }
      grid.append(box);
      cards.push({ dimension, current, box, select, picker, pills, badge, preview, reset });
    }
    const plans = task.planChoices || [
      { value: 'keep', label: '不修改，保持他当前的全部设置' }, { value: 'observe', label: '暂不修改，先了解更多情况' }
    ];
    for (const { value, label } of plans) {
      const option = button(label, () => {
        limitMessage.textContent = '';
        const changes = value === 'change' && draft.choice === 'change' ? draft.configPlan : {};
        draft.choice = value;
        changed('configPlan', changes || {});
        sync();
      }, 'reg-secondary');
      option.dataset.choice = value;
      alternatives.append(option);
    }
    if (simulation) plan.append(alternatives, direct ? meter : count, grid, simulation.section);
    else plan.append(count, grid, alternatives);
    sync();
    if (concise) rationaleField(plan, task, 'reason');
    const verify = scenarioSection(3, concise ? '选择检验方式' : task.reasonOptions ? '选择检验方式与理由' : '选好检验方式，并写一句话理由');
    choices(verify, task.verificationPrompt, 'verificationChoice', task.verificationOptions);
    if (concise) return;
    if (task.reasonOptions) rationaleField(verify, task, 'reason');
    else textarea(verify, '用一句话说明你的安排怎样回应同学的困扰。', 'reason', '结合上面的一条具体记录。');
  }

  function missingSelection(task) {
    if (task.kind === 'scenario') {
      if (!draft.evidenceChoice) return '请选择一条关键记录';
      if (!draft.choice || (draft.choice === 'change' && !Object.keys(draft.configPlan || {}).length)) return '请选择设置方案';
      if (!draft.reasonChoice) return '请选择设置理由';
      if (draft.reasonChoice === 'custom' && !draft.reasonCustom?.trim()) return '请写下设置理由';
      if (!draft.verificationChoice) return '请选择检验方式';
    } else if (model.phase === 'attempt') {
      if (!draft.initialAnswer) return '请先判断知点的建议';
      if (!draft.initialReason?.length) return '请选出打算核查的项目';
    } else if (model.phase === 'support') {
      if (!draft.inspections?.length) return model.instrument.stagedInspection ? '请先打开计划中的一项' : '请打开记录，或选择不查';
      if (!draft.inspectionConclusion) return '请根据记录作出判断';
    } else if (model.phase === 'check') {
      if (!draft.checkAnswer) return '请选择你对新题的判断';
    } else if (model.phase === 'reflect') {
      if (!draft.reflectionConclusion) return '请选择新题的结论';
      if (!draft.reflectionDecision) return '请选择下次的做法';
      if (!draft.reflectionReasonChoice) return '请选择依据';
      if (draft.reflectionReasonChoice === 'custom' && !draft.reflectionReasonCustom?.trim()) return '请写下你的依据';
    }
    return '';
  }

  function render(){
    clearTimeout(saveTimer);stopVisibility();clearInterval(timer);draft={...(model.draft||{})};
    if(!dialog){dialog=el('dialog');dialog.id='regulation-transfer-dialog';dialog.className='reg-transfer-window';document.body.append(dialog);dialog.oncancel=e=>{e.preventDefault();perform(async()=>{await persist();close();});};}
    const workbench = Boolean(model.instrument?.directScenarioGrid);
    dialog.classList.toggle('reg-workbench', workbench);
    dialog.classList.toggle('reg-visual-workbench', Boolean(model.instrument?.structuredRationale));
    dialog.classList.toggle('reg-sandbox', Boolean(model.instrument?.coRegulationSandbox));
    dialog.classList.toggle('reg-plan-workbench', Boolean(model.instrument?.inspectionPlanHandoff));
    const head=el('header',undefined,'reg-header'),title=el('div');
    const heading = el('h2', (workbench ? (model.task?.title || model.instrument.title) : null) || (model.task && (model.instrument.compactEvidence ? taskTitles[model.task.id] : model.task.title)) || '新情境中的判断与帮助设置');
    heading.id = 'regulation-transfer-title';
    dialog.setAttribute('aria-labelledby', heading.id);
    if (!workbench) title.append(el('p','学以致用 · 情境决策任务','reg-eyebrow'));
    title.append(heading);
    if (model.task && !workbench) title.append(el('p', `任务 ${model.taskIndex + 1} / ${model.instrument.order.length}`, 'reg-progress'));
    clockNode=el('span',undefined,'reg-clock');head.append(title,clockNode);body=el('main',undefined,'reg-body');status=el('p','', 'reg-status');status.setAttribute('role','status');const footer=el('footer',undefined,'reg-footer');dialog.replaceChildren(head, ...(workbench ? [missionBar()] : []), body,status,footer);
    if(model.configurationReview?.length){body.append(el('h3','我在情境里选的设置'));for(const [name,label] of model.configurationReview)body.append(el('p',name+' · '+label));}
    for (const review of model.configurationReviews || []) {
      if (!review.settings.length) continue;
      const taskId = model.instrument.order.find(task => task.title === review.title)?.id;
      body.append(el('h3', (!workbench && taskTitles[taskId]) || review.title));
      for (const [name, label] of review.settings) body.append(el('p', name + ' · ' + label));
    }
    if (model.status === 'available' && workbench) {
      renderWorkbenchOrientation();
      footer.append(button('开始任务 1 →', async () => {
        await post('start');
        render();
        await post('begin');
        render();
      }, 'reg-primary'), button('稍后开始', close));
    }
    else if(model.status==='available'){body.append(el('p',model.instrument?.timingPolicy==='advisory_no_forced_cutoff'?`两道实际任务各约6分钟，随后${model.instrument.structuredScenarios?'两道配置情境，各约3分钟':'一道配置情境约3分钟'}。先阅读说明，再开始。`:'这一部分含两道新题和两个配置情境。先阅读操作说明，再进入任务。'),el('p',model.instrument?.timingPolicy==='advisory_no_forced_cutoff'?'按自己的情况作决定。需要更多时间或遇到技术问题时请告知主试；作答会持续保存。':'进入第一个任务后开始计时，已有作答会保存。')); footer.append(button('阅读任务说明',async()=>{await post('start');render();},'reg-primary'),button('稍后开始',close));}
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
      if(model.phase==='orientation'){
        if (workbench) renderWorkbenchOrientation();
        else renderOrientation(taskCount, scenarioCount);
        footer.append(button(workbench ? '开始任务 1 →' : '我了解了，进入第一个任务',async()=>{await post('begin');render();},'reg-primary'));
      }
      else if(model.phase==='summary'){body.append(el('h3',`${taskCount} 个任务的作答已保存`));footer.append(button('提交本次任务',async()=>{await post('finish');render();},'reg-primary'));}
      else{
        const t=model.task;
        if (t.kind === 'behavior' && model.instrument.compactEvidence) body.append(renderStepper());
        const context = t.id === 'sensor' && model.phase === 'attempt' && usesSeventhMinute() ? sensorContext : t.context;
        if (context && !workbench) body.append(el('p', context));
        if (workbench && t.kind === 'scenario') renderWorkbenchScenario(t);
        else if (workbench) renderWorkbenchBehavior(t);
        else if (t.kind === 'scenario') renderScenario(t);
        else if (model.instrument.compactEvidence) renderCompactTask(t);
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
          body.append(card);scheduleVisibility(t.help?card.querySelector('.reg-hint'):card);
        }else if(model.phase==='check'){body.append(el('p',t.notice,'reg-notice'));math(body,t.question,'checkAnswer');textarea(body,'这道新题的判断依据','checkReason');}
        else if(model.phase==='reflect'){if(t.checkFeedback)body.append(el('p',t.checkFeedback.label,'reg-notice'));previous(body,t.reviewQuestion,'checkAnswer');body.append(el('h3',t.prompt));choices(body,'接下来怎样处理帮助','reflectionDecision',t.decisions);textarea(body,'新题里哪一点已想清楚，或还不确定？这怎样影响下一步？','reflectionReason','写出题目中的具体条件即可，也可以结合刚才的把握；短语或数式都可以。');}
        if((!model.instrument.compactEvidence||model.phase!=='reflect'||model.instrument.editableReflectDecision||model.updateResult)&&(model.phase!=='support'||model.executedAction||!/^regulation-transfer-r(?:28|29|31|32)-/.test(model.instrument.version))){
          const nextLabel = model.phase==='reflect'||t.kind==='scenario'?'保存，进入下一任务'
            : model.phase==='support'?(model.instrument.compactEvidence?'继续做一道新题':'收起当前材料，进入新题检查')
            : model.instrument.inspectionPlanHandoff && model.phase==='attempt' ? '保存计划，开始核查' : '保存，继续下一步';
          const next=button(nextLabel,async()=>{
            const required = model.instrument.separateRationale && body.querySelector('.reg-rationale-input[required]');
            if(required && !required.value.trim()){
              required.setCustomValidity('请写一句依据，或点选一项已有依据。');
              required.focus();
              required.reportValidity();
              return;
            }
            clearTimeout(saveTimer);
            await post('next',fields());
            render();
          },'reg-primary');
          if (model.instrument.inspectionPlanHandoff) {
            const hint = el('span', undefined, 'reg-required-hint');
            hint.id = 'reg-required-hint';
            hint.setAttribute('role', 'status');
            next.setAttribute('aria-describedby', hint.id);
            const sync = () => {
              for (const control of body.querySelectorAll('[data-second-inspection]')) {
                control.disabled = !draft.inspectionConclusion;
              }
              const missing = missingSelection(t);
              if (hint.textContent !== missing) hint.textContent = missing;
              next.disabled = Boolean(missing);
            };
            body.addEventListener('change', sync);
            body.addEventListener('input', sync);
            body.addEventListener('click', sync);
            footer.append(hint);
            sync();
          } else if(t.evidenceSelection){
            const sync=()=>{next.disabled=!draft.initialAnswer||!(draft.initialReason?.length>=t.evidenceSelection.minSelect);};
            body.addEventListener('change',sync);
            sync();
          }else if(model.instrument.explicitInspectionSkip&&model.phase==='support')next.disabled=!draft.inspections?.length;
          footer.append(next);
        }
        if(model.instrument.allowTaskSkip!==false)footer.append(button('本任务暂不作答',async()=>{clearTimeout(saveTimer);await persist();await post('skip');render();},'reg-text-button'));
      }
      footer.append(button('保存并关闭',async()=>{await persist();close();}));body.append(el('p','关闭后，可从「后续任务」继续。','reg-footnote'));updateClock();timer=setInterval(updateClock,1000);
    }
    const host=document.fullscreenElement||document.body;if(dialog.parentElement!==host)host.append(dialog);if(!dialog.open)dialog.showModal();body.scrollTop=0;body.querySelector('h3')?.setAttribute('tabindex','-1');notify();
  }
  async function open(){epoch++;ownerToken=token();ownerKey=global.ThreeArmStudyUI?.run?.id||'';model=null;pending=null;queue=Promise.resolve();accept(await request());render();}
  global.RegulationTransferUI=Object.freeze({open,close,reset,get context(){return context();},get active(){return Boolean(context()&&model.status==='active'&&(!model.deadlineAt||Date.parse(model.deadlineAt)>Date.now()+offset));},get opened(){return Boolean(context()&&dialog?.open);}});
  document.addEventListener('visibilitychange',()=>{for (const check of visibilityChecks) check.arm();});
  global.addEventListener('cq:proactive-state',()=>{if(ownerToken&&token()!==ownerToken)reset();const current=global.ThreeArmStudyUI?.run?.id;if(ownerKey&&current&&ownerKey!==current)reset();});
})(window);
