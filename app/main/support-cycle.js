(function (global) {
  "use strict";
  const goalNames = { cognitive:"弄清概念和步骤",metacognitive:"检查理解、安排下一步",motivational:"找到继续学习的理由",emotional:"缓一缓再继续",behavioral:"安排学习、选择资料" };
  const strategyNames = {concept_hint:"给一个线索",counterexample:"看一个不符合条件的例子",self_check:"核对自己的理解",plan_monitor:"定一个小目标并检查进展",value_connection:"联系你在意的用途",progress_feedback:"回看已经完成的小进步",cost_reduction:"先做更小的一步",acknowledge_reframe:"一起看看这次困难",calm_choice:"选择继续或休息",study_plan:"安排接下来几分钟",resource_navigation:"找到合适的课件或提问入口"};
  const needs = {concept:"概念或步骤没弄懂",monitoring:"不知道自己是否理解",clarify_concept:"想解释其中一个概念",reflection:"想整理刚才的探索发现",enrichment:"想试试更深入的挑战",value:"不清楚学这个有什么用",confidence:"担心自己学不会",cost:"现在觉得投入太多",frustration:"有些挫败或紧张",planning:"不知道接下来怎么安排",uncertain:"暂时说不清",none:"暂时不需要帮助"};
  const statuses = {queued:"等待合适时机",offered:"已提供支持",engaged:"由你继续尝试",awaiting_check:"独立检查中",postponed:"已暂缓提醒",closed:"本轮已结束",expired:"需要已过期，请重新确认"};
  let owner="", snapshot=null, busy=false, error="", lastPoll=0, exposureMonitor=null, manualScope="", recoveryReviewTimer=0;
  let requestSequence=0, pendingAction="", pendingNote="", pendingReportId="";
  const drafts=new Map(), sentExposure=new Set(), opened=new Map(), presentedInquiries=new Set(),presentedCues=new Set();
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  statuses.awaiting_confirmation="知点在等你选择";
  let pointerBusy=false;
  const interactionBusy=()=>pointerBusy||global.TaskSupport?.interactionBusy||Boolean(document.activeElement?.matches('textarea,input:not([type=button]):not([type=checkbox]):not([type=range]),[contenteditable=true]'));
  const deferInquiry=c=>Boolean(c?.status==='awaiting_confirmation'&&!presentedInquiries.has(c.id)&&interactionBusy());
  const active=c=>c&&["awaiting_confirmation","queued","offered","engaged","awaiting_check","postponed"].includes(c.status);
  function canOpenManual(next){
    return Boolean(next?.signedIn&&next.active&&next.unitType==='knowledge'&&next.researchControls?.enabled
      &&(next.taskReady!==false||next.surfaceReady)&&!next.locked&&!next.check&&!active(next.supportCycle)
      &&!next.offer&&!next.prompt&&!global.StudyEntry&&!global.LearnerSetup?.enrollment?.experiencePolicy);
  }
  const draftStorageKey=()=>`calculus-support-drafts-r12:${encodeURIComponent(owner)}`;
  function persistDrafts(){try{if(owner)localStorage.setItem(draftStorageKey(),JSON.stringify([...drafts].slice(-60)));}catch{}}
  function draft(key){if(!drafts.has(key))drafts.set(key,{need:"",note:"",ratings:{},result:"",perceivedGoal:null,requestMore:false});return drafts.get(key);}
  function sync(next){
    const identity=next.ownerKey?`${next.ownerKey}:${next.learningGeneration??next.generation}:${next.runId||''}`:'';
    if(identity!==owner){owner=identity;requestSequence++;drafts.clear();sentExposure.clear();opened.clear();presentedInquiries.clear();presentedCues.clear();busy=false;pendingAction="";error="";lastPoll=0;exposureMonitor?.clear({forget:true});
      try{const saved=JSON.parse(localStorage.getItem(draftStorageKey())||'[]');if(Array.isArray(saved))for(const [key,value] of saved.slice(-60))if(typeof key==='string'&&key.startsWith(owner+':')&&value&&typeof value==='object')drafts.set(key,value);}catch{}
    }
    const cycleReplaced=Boolean(snapshot?.supportCycle?.id&&next.supportCycle?.id&&snapshot.supportCycle.id!==next.supportCycle.id&&active(snapshot.supportCycle));
    if(snapshot&&(snapshot.scopeKey!==next.scopeKey||snapshot.unitId!==next.unitId||snapshot.sceneType!==next.sceneType||snapshot.stageId!==next.stageId||snapshot.lecturePage!==next.lecturePage||cycleReplaced)){
      // A late reply belongs to the old surface. Do not keep the new one in
      // its disabled/loading state or show the old action's error there.
      requestSequence++;busy=false;pendingAction="";error="";
    }
    if(next.supportCycle?.checkResult){drafts.delete(`${owner}:${next.supportCycle.id}:check:${next.supportCycle.checkResult.checkId}`);persistDrafts();}
    if(snapshot?.scopeKey!==next.scopeKey||snapshot?.ownerKey!==next.ownerKey||snapshot?.stageId!==next.stageId||next.locked||next.check)manualScope="";
    snapshot=next;
  }
  async function request(command){
    // A generation request can be cancelled, but a second close or a stale
    // control from the previous round must not race the current operation.
    if(command.id&&snapshot?.supportCycle?.id!==command.id)return false;
    if(busy&&!(command.action==='close'&&['report','advance','followup'].includes(pendingAction)))return false;
    if(snapshot?.busy&&command.action!=='close')return false;
    const reportKey=`${owner}:${snapshot?.scopeKey}:${snapshot?.stageId||snapshot?.lecturePage||snapshot?.sceneType}:report-request`;
    if(command.action==='report'&&!command.requestId){
      const pending=draft(reportKey),signature=JSON.stringify([command.need,command.note||'',command.ratings||{}]);
      if(pending.signature!==signature||!pending.requestId){pending.signature=signature;pending.requestId=crypto.randomUUID();persistDrafts();}
      command={...command,requestId:command.inquiryId||pending.requestId};
    }
    const sequence=++requestSequence;
    const selectedChoice=command.action==='activity'?command.itemId:command.action==='tool'?document.activeElement?.dataset.supportChoice:null;
    const restoreSelectionScroll=selectedChoice?global.TaskSupport?.captureScroll(document.activeElement):null;
    const selectionContext=selectedChoice?`${snapshot?.scopeKey}:${snapshot?.sceneType}`:null;
    busy=true;pendingAction=command.action==='feedback'&&command.requestMore?'followup':command.action;
    pendingNote=command.note||'';pendingReportId=command.action==='report'?command.requestId:'';error="";global.KnowledgeAssistant.refreshSupportSurface();
    const startOwner=owner;
    const startScope=snapshot?.scopeKey,startScene=snapshot?.sceneType;
    const current=()=>startOwner===owner&&startScope===snapshot?.scopeKey&&startScene===snapshot?.sceneType&&sequence===requestSequence;
    try {const result=await global.KnowledgeAssistant.supportCycleRequest(command);if(result?.stale)return false;if(current()){
      if(command.action==='report'){manualScope='';drafts.delete(`${owner}:${snapshot.scopeKey}:need`);drafts.delete(reportKey);}
      if(command.action==='feedback')drafts.delete(`${owner}:${command.id}:feedback`);
      if(['submit_check','skip_check'].includes(command.action))drafts.delete(`${owner}:${command.id}:check:${command.checkId}`);
      persistDrafts();if(command.action==='close'){manualScope='';global.TaskSupport?.leaveConversation();global.KnowledgeAssistant.finishTaskDiscussion();}
    }return current();}
    catch(e){if(current())error=e.message;return false;}
    finally{if(current()){busy=false;pendingAction="";pendingNote="";pendingReportId="";global.KnowledgeAssistant.refreshSupportSurface();
      if(selectedChoice&&selectionContext===`${snapshot?.scopeKey}:${snapshot?.sceneType}`)requestAnimationFrame(()=>{
        const selected=document.querySelector(`[data-support-cycle-id="${CSS.escape(command.id)}"] [data-support-choice="${CSS.escape(selectedChoice)}"]`);
        selected?.focus({preventScroll:true});restoreSelectionScroll?.();
        const detail=selected?.closest('.support-activity')?.querySelector('.support-activity-detail:not([hidden])');
        if(detail)requestAnimationFrame(()=>global.TaskSupport?.revealInPanel?.(detail));
      });
    }}
  }
  function button(label,fn){const b=el("button",label);b.type="button";b.disabled=busy||Boolean(snapshot?.busy);b.onclick=fn;return b;}
  // Records when the learner opens the agent's reasoning and for how long it
  // stays open. Re-renders replace the element without counting a new view.
  const reasoningViews=new Map();
  function logReasoning(type,data){if(typeof trackLearningEvent==='function')trackLearningEvent(type,data,false).catch(()=>{});}
  function closeReasoning(key,endedBy){
    const v=reasoningViews.get(key);if(!v)return;reasoningViews.delete(key);
    const now=Date.now(),hidden=v.hiddenMs+(v.hiddenAt?now-v.hiddenAt:0);
    logReasoning('proactive_reasoning_closed',{...v.context,openMs:now-v.openedAt,visibleOpenMs:Math.max(0,now-v.openedAt-hidden),endedBy});
  }
  document.addEventListener('visibilitychange',()=>{const now=Date.now();for(const v of reasoningViews.values()){if(document.hidden)v.hiddenAt=now;else if(v.hiddenAt){v.hiddenMs+=now-v.hiddenAt;v.hiddenAt=0;}}});
  global.addEventListener('pagehide',()=>{for(const key of [...reasoningViews.keys()])closeReasoning(key,'page_hidden');});
  setInterval(()=>{if(!reasoningViews.size)return;const open=new Set([...document.querySelectorAll('details.support-reasoning[open]')].map(n=>n.dataset.reasoningKey));for(const key of [...reasoningViews.keys()])if(!open.has(key))closeReasoning(key,'panel_closed');},2000);
  function reasoningDetails({key,summary='知点为什么现在出现？',lines,context}){
    const box=el('details');box.className='support-reasoning';box.dataset.reasoningKey=key;box.dataset.supportReasoning=context.surface;
    box.append(el('summary',summary));const list=el('ul');for(const line of lines.filter(Boolean))list.append(el('li',line));box.append(list);
    if(reasoningViews.has(key))box.open=true;
    box.addEventListener('toggle',()=>{
      if(box.open&&!reasoningViews.has(key)){reasoningViews.set(key,{openedAt:Date.now(),hiddenMs:0,hiddenAt:0,context});logReasoning('proactive_reasoning_opened',context);}
      else if(!box.open&&box.isConnected)closeReasoning(key,'learner_closed');
    });
    return box;
  }
  function cycleReasoning(next,c,surface){
    const inquiry=c.inquiry,agent=c.initiation==='agent_initiated_confirmation';
    const evidence=agent&&inquiry?.sources?.length?`参考了这一步的 ${inquiry.sources.length} 条学习记录。`:c.need?.need?`依据：你选择了“${needs[c.need.need]||c.need.need}”。`:null;
    const lines=[evidence,agent&&inquiry?.boundary?'这条提醒出现在你提交或切换任务之后。':null];
    if(surface!=='support_inquiry'){
      if(c.plan)lines.push(`这次帮助：${goalNames[c.plan.primaryGoal]||'学习支持'}${strategyNames[c.plan.strategy]?'，采用“'+strategyNames[c.plan.strategy]+'”':''}。`);
      lines.push(c.content?.audit?.fallback?'课程提示':'');
    }
    return reasoningDetails({key:`${owner}:${c.id}:${surface}`,summary:surface==='support_inquiry'?'知点为什么现在出现？':'这次帮助是怎样决定的？',lines,
      context:{surface,cycleId:c.id,round:c.rounds||0,scope:next.scopeKey,sceneType:next.sceneType||'',basis:inquiry?.basis||null,initiation:c.initiation||null}});
  }
  function choices(container, options, selected, choose) {
    for(const [value,label] of (Array.isArray(options)?options:Object.entries(options))){
      const b=button(label,()=>{choose(value);persistDrafts();for(const n of container.querySelectorAll("button"))n.setAttribute("aria-pressed",String(n===b));});
      b.setAttribute("aria-pressed",String(selected===value));container.append(b);
    }
  }
  function checkin(next,open=false,inquiryId=null){
    const d=draft(`${owner}:${next.scopeKey}:need`),details=el("details");details.open=open;
    details.className="support-need-entry";details.append(el("summary","这一步需要什么帮助？"));
    const form=el("form"),list=el("div"),field=el('input');list.className='support-primary-needs';
    field.type='text';field.maxLength=600;field.value=d.note||'';field.placeholder='也可以写下自己的问题';field.setAttribute('aria-label','我的问题（选填）');
    field.oninput=()=>{d.note=field.value;persistDrafts();};
    const report=(need,label)=>request({action:'report',confirmed:true,need,note:(field.value.trim()||label).slice(0,600),...(inquiryId?{inquiryId}:{})});
    for(const [need,label] of [['concept','这道题怎么入手'],['clarify_concept','帮我拆成小步骤'],['concept','看个简单例子对照'],['frustration','觉得有点难，缓一下']]){
      list.append(button(label,()=>report(need,label)));
    }
    const other=el('details'),secondary=el('div');secondary.className='support-secondary-needs';other.append(el('summary','其他学习需要'),secondary);
    for(const [need,label] of [['monitoring','检查我是否理解'],['value','这和生活有什么关系'],['confidence','一起看看我已经会的部分'],['planning','帮我安排下一步']]){
      secondary.append(button(label,()=>report(need,label)));
    }
    const submit=el('button','发送问题');submit.type='submit';submit.disabled=busy;
    form.onsubmit=event=>{event.preventDefault();if(field.value.trim())report('concept','');else field.focus();};
    const custom=el('div');custom.className='support-custom-question-row';custom.append(field,submit);
    form.append(list,custom);
    if(!inquiryId)form.append(other);
    details.append(form);return details;
  }
  const normalizedInstruction=text=>String(text||'').normalize('NFKC').replace(/^[1-9][.、]\s+/,'').replace(/[\s，。！？；、：,.;?!:"“”]/g,'');
  function staticActivity(c,a){
    // L1 asks for the learner's reasoning, L2 supplies a concept cue, and L4
    // gives one key next step. The main support text already carries these;
    // adding the same generic procedure again would silently increase D3.
    if(a.level&&a.level!=='L3')return null;
    const known=[c.content.message,c.content.nextStep].map(normalizedInstruction).join('');
    const seen=new Set(),lines=[];
    for(const item of (a.items||[]).slice(0,2)){
      const text=String(item.body||item.label||'').trim(),normalized=normalizedInstruction(text);
      if(!normalized||known.includes(normalized)||seen.has(normalized))continue;
      seen.add(normalized);lines.push(text);
    }
    if(!lines.length)return null;
    const box=el('section');box.className='support-activity';box.dataset.supportActivity='steps';box.dataset.presentation='read_only';box.setAttribute('aria-label','操作步骤');
    const list=el(lines.length===1?'ul':'ol');for(const line of lines)list.append(el('li',line));box.append(list);
    return box;
  }
  function activity(c,onCommand,{hideHeading=false}={}){
    const a=c.content.activity;if(!a||!["support-activity-stage-v2","support-activity-r10-v1","support-activity-r30-scene-v1"].includes(a.version))return null;
    if(a.level==='L2'&&a.id?.includes(':cognitive:'))return null;
    if(a.version!=='support-activity-stage-v2'&&a.scope==='GH-02-K01'&&a.kind!=='range'){
      return staticActivity(c,{...a,items:[{body:'从两侧各找一条较近的记录，读对应的输出。'},{body:'再单独查输入正好取在目标点的一行。'}]});
    }
    if(a.presentation==='read_only'&&!(a.level==='L5'&&a.scope==='GH-01-K02')||a.kind==='steps'&&a.level!=='L5')return staticActivity(c,a);
    const state=c.activityState?.activityId===a.id?c.activityState:{viewed:[],checked:[],selected:null,delta:null,skipped:false};
    const range=a.kind==='range',newRange=range&&a.version==='support-activity-stage-v2';
    const title=range?'从两侧靠近，看看读数':a.title;
    const box=el('section');box.className='support-activity';box.dataset.supportActivity=a.kind;box.setAttribute('aria-label',title);
    if(!hideHeading)box.append(el('h5',title));
    if(a.intro)box.append(el('p',range&&!newRange?'用 g(x)=3x+1 试一试。改变两个输入离 2 的距离，观察左右读数怎样变化。':a.intro));
    const send=command=>onCommand?onCommand({activityId:a.id,...command}):request({action:'activity',id:c.id,round:c.rounds,activityId:a.id,...command});
    if(range){
      const label=el('label','两侧取样离中间点的距离'),slider=el('input'),read=el('output');slider.type='range';slider.min=a.range.min;slider.max=a.range.max;slider.step=a.range.step;slider.value=state.delta??a.range.initial;slider.setAttribute('aria-label','取样距离');
      slider.disabled=busy||Boolean(snapshot?.busy);
      const show=()=>{const d=Number(slider.value),middle=newRange?18:7,change=d*(newRange?1:3);
        read.textContent=`左侧输出 ${(middle-change).toFixed(2)}，右侧输出 ${(middle+change).toFixed(2)}。${newRange?'点上的读数为 12。':''}`;};
      slider.oninput=show;slider.onchange=()=>send({operation:'range',value:Number(slider.value)});label.append(slider,read);box.append(label);show();
      if(state.feedback){const p=el('p',newRange?state.feedback:'距离缩小时，两侧的输出各在向哪个数靠近？');p.setAttribute('role','status');box.append(p);}
    }else{
      const controls=el('div');controls.className='support-activity-options';
      const detail=el('div');detail.className='support-activity-detail';detail.setAttribute('role','status');
      function select(item){
        detail.hidden=!item;
        if(item)detail.replaceChildren(el('strong',item.label),el('p',item.body));
        for(const b of controls.children)b.classList.toggle('is-current',b.dataset.supportChoice===item?.id);
      }
      for(const item of a.items){
        const selected=a.kind==='checklist'?(state.checked||[]).includes(item.id):state.selected===item.id;
        const b=button(item.label,()=>{select(item);return send({operation:a.kind==='checklist'?'toggle':'select',itemId:item.id});});
        b.dataset.supportChoice=item.id;b.setAttribute('aria-pressed',String(selected));controls.append(b);
      }
      select(a.items.find(item=>item.id===state.selected));box.append(controls,detail);
      if(a.kind==='checklist'&&state.checked?.length)box.append(el('p',`你已检查 ${state.checked.length} 项，可以回到题目继续尝试。`));
    }
    // The activity is optional. Leaving it untouched or closing its disclosure
    // is enough; no extra button or artificial activity event is necessary.
    return box;
  }
  function assistanceActions(next,c,onCommand){
    if(!c.assistanceActions?.length || !['offered','engaged'].includes(c.status))return null;
    const section=el('section');section.className='support-assistance-actions';
    section.setAttribute('aria-label','让知点帮你演示或计算');
    for(const tool of c.assistanceActions){
      const receipt=(c.toolActions||[]).filter(item=>item.round===c.rounds&&item.toolId===tool.id).at(-1);
      const details=el('details');details.className='support-assistance-tool';
      const disclosureKey=`${owner}:${next.scopeKey}:${c.id}:${c.rounds}:tool:${tool.id}`;
      details.open=opened.get(disclosureKey)===true;
      details.addEventListener('toggle',()=>{if(details.isConnected)opened.set(disclosureKey,details.open);});
      details.append(el('summary',tool.label));
      details.append(el('p',tool.preview));
      const status=el('p');status.className='task-response-status';status.setAttribute('role','status');
      const send=async operation=>{
        const command={action:'tool',id:c.id,round:c.rounds,toolId:tool.id,operation};
        if(!onCommand)return request(command);
        const controls=[...details.querySelectorAll('button')];controls.forEach(b=>b.disabled=true);
        try{await onCommand(command);}catch(error){status.textContent=error.message||'这一步没有完成，请重试。';}finally{controls.forEach(b=>b.disabled=false);}
      };
      if(receipt?.status==='authorized'&&receipt.result){
        const result=el('section');result.className='support-assistance-result';result.setAttribute('aria-label',receipt.result.title);
        result.append(el('strong',receipt.result.title),el('p',receipt.result.summary));
        if(receipt.result.steps?.length){const steps=el('ol');for(const step of receipt.result.steps)steps.append(el('li',step));result.append(steps);}
        if(receipt.result.table){
          const wrap=el('div');wrap.className='support-assistance-table-wrap';const table=el('table');
          const thead=el('thead'),head=el('tr');for(const column of receipt.result.table.columns){const cell=el('th',column);cell.scope='col';head.append(cell);}thead.append(head);table.append(thead);
          const tbody=el('tbody');for(const row of receipt.result.table.rows){const tr=el('tr');for(const value of row)tr.append(el('td',value));tbody.append(tr);}table.append(tbody);wrap.append(table);result.append(wrap);
        }
        result.append(button('收起本次演示结果',()=>send('undo')));
        details.append(result);
        details.open=true;
      }else{
        const controls=el('div');controls.className='support-assistance-permission';
        const authorize=button('允许这一次',()=>send('authorize'));
        const decline=button('我先自己试',()=>send('decline'));
        controls.append(authorize,decline);details.append(controls);
        if(receipt?.status==='declined')details.append(el('small','已选择自己尝试。需要时可以再允许。'));
        if(receipt?.status==='undone')details.append(el('small','结果已收起，可以重新演示。'));
      }
      details.append(status);
      section.append(details);
    }
    return section;
  }
  const alternateActivity={
    'GH-01-K01':{type:'mindMap',text:'连线构造一个输入输出关系'},
    'GH-01-K02':{type:'game',text:'审核坐标记录，找出需要修正的点'},
    'GH-01-K03':{type:'simulation',text:'拖动参数，比较图像的变化方向'},
    'GH-02-K01':{type:'mindMap',text:'用关系图整理趋近和点值的区别'},
    'GH-02-K02':{type:'visualization3d',text:'从俯视和侧视比较左右趋近的高度'},
    'GH-02-K03':{type:'simulation',text:'修改函数点值，尝试修复连续性'}
  };
  function alternative(next,c){
    const spec=alternateActivity[next.scopeKey];
    if(!spec || !global.LearningWorkspace?.openAlternate)return null;
    const section=el('section');section.className='support-assistance-alternate';
    const original=global.CoreLearningTask?.originalScenes?.[next.scopeKey]?.sceneType;
    if(next.sceneType===spec.type||next.sceneType&&!['core','slide',original].includes(next.sceneType))return null;
    if(c.sceneType!=='slide'){
      section.append(button('体验另一种课件：'+spec.text,()=>{
        if(!global.LearningWorkspace.openAlternate(spec.type))return;
        logReasoning('support_alternate_opened',{scope:next.scopeKey,cycleId:c.id,round:c.rounds,sceneType:spec.type});
      }));
    }
    return section;
  }
  async function openChallenge(next,c){
    if(c.status==='offered'&&!await request({action:'accept',id:c.id}))return;
    if(snapshot?.scopeKey!==next.scopeKey||snapshot?.ownerKey!==next.ownerKey||snapshot?.runId!==next.runId)return;
    const origin={origin:'support_cycle',cycleId:c.id,round:c.rounds,initiation:c.initiation,purpose:c.inquiry?.purpose||'enrichment_opportunity',profileRevision:c.profileRevision??next.researchControls?.revision??null,decisionId:c.inquiry?.decisionId||''};
    if(!await request({action:'close',id:c.id})||snapshot?.scopeKey!==next.scopeKey||snapshot?.ownerKey!==next.ownerKey)return;
    if(global.LearningWorkspace?.openCoreExtension(origin))logReasoning('support_enrichment_opened',{scope:next.scopeKey,cycleId:c.id,round:c.rounds,originContext:origin});
    else global.LearningWorkspace?.announceSupportAction('挑战还没打开，请从本节的「延伸挑战」再试一次。');
  }
  function content(next,c){
    const section=el("section");section.className="support-goal-message";section.dataset.supportCycleId=c.id;
    const question=c.rounds>1?(c.roundQuestion||c.feedback?.note):c.need?.note;
    if(question){const asked=el('p',question);asked.className='task-student-message';section.append(asked);}
    const enrichment=c.need?.need?c.need.need==='enrichment':c.inquiry?.purpose==='enrichment_opportunity';
    const reflection=c.need?.need?c.need.need==='reflection':c.inquiry?.purpose==='reflection_opportunity';
    const header=el("header");header.className='support-message-heading';header.append(el("strong",enrichment?'试试这个新挑战':reflection?'整理刚才的发现':c.rounds>1?'接着看这一步':'先弄清眼前这一步'));section.append(header);
    if(c.content.audit?.fallback&&!enrichment){const badge=el('small','课程提示');badge.className='zhidi-fallback-badge';header.append(badge);}
    const cognitive=['cognitive','metacognitive'].includes(c.plan?.primaryGoal||'cognitive');
    const body=el("div");body.dataset.supportBody=c.id;body.setAttribute('role','note');
    const challengeCue=enrichment&&global.CoreAdvancedChallengeContent?.tasks[next.scopeKey]?.invitation;
    body.append(el("p",challengeCue||c.content.message));
    if(!enrichment)global.KnowledgeAssistant?.appendExampleDiagram?.(body,c.content.message,c.stageId||next.stageId);
    const hasDistinctNext=!challengeCue&&Boolean(normalizedInstruction(c.content.nextStep)&&!normalizedInstruction(c.content.message).includes(normalizedInstruction(c.content.nextStep)));
    const nextAction=el('p',c.content.nextStep);nextAction.className='support-concrete-next-step';if(hasDistinctNext)body.append(nextAction);
    const interactive=enrichment?null:activity(c,null,{hideHeading:true});let extra=null;
    if(interactive?.dataset.presentation==='read_only')extra=interactive;
    else if(interactive){extra=el('details');const reading=draft(`${owner}:${c.id}:${c.rounds}:extra`);extra.open=reading.open===true;extra.append(el('summary',c.content.activity.title),interactive);extra.ontoggle=()=>{reading.open=extra.open;};}
    if(extra)body.append(extra);
    // This content exists only after the learner has confirmed a need. A1 has
    // already been satisfied; D4 alone controls whether this body is folded.
    if(next.view.format==="disclosure") {const details=el("details");details.append(el("summary",c.status==="engaged"?"再看这条帮助":"查看这条帮助"),body);section.append(details);}
    else if(next.view.format==="steps") {const parts=(challengeCue||c.content.message).split(/(?<=[。！？])\s*/).filter(Boolean),reading=draft(`${owner}:${c.id}:${c.rounds}:reading`);let index=Math.min(reading.index||0,Math.max(0,parts.length-1));const p=el("p",parts.slice(0,index+1).join("")||challengeCue||c.content.message);p.dataset.supportBody=c.id;const more=button("继续阅读",()=>{index++;reading.index=index;persistDrafts();p.textContent=parts.slice(0,index+1).join("");if(index>=parts.length-1){more.hidden=true;reveal();}});const reveal=()=>{if(hasDistinctNext)more.after(nextAction);if(extra)(nextAction.parentElement===section?nextAction:more).after(extra);};section.append(p,more);if(index>=parts.length-1){more.hidden=true;reveal();}}
    else{if(next.view.format==="bubble")body.setAttribute("role","note");section.append(body);}
    const assistance=enrichment?null:assistanceActions(next,c),alternate=cognitive&&!enrichment?alternative(next,c):null;
    const actions=el('div');actions.className='support-message-actions';
    if(enrichment&&global.LearningWorkspace?.openCoreExtension){
      const challenge=button('试试延伸挑战',()=>openChallenge(next,c));challenge.className='support-primary-action';actions.append(challenge);
      actions.append(button('暂不挑战',()=>request({action:'close',id:c.id})));
    }
    if(cognitive&&!enrichment){const check=button('用一道题独立检验',()=>request({action:'start_check',id:c.id}));check.dataset.taskCheckAction='';actions.append(check);}
    section.append(actions);
    if(enrichment)return section;
    if(assistance||alternate){
      const options=el('details');options.className='support-optional-tools';
      const optionsKey=`${owner}:${c.id}:${c.rounds}:optional-tools`;
      options.open=opened.get(optionsKey)===true;
      options.addEventListener('toggle',()=>{if(options.isConnected)opened.set(optionsKey,options.open);});
      options.append(el('summary','更多学习辅助'));
      if(assistance)options.append(assistance);
      if(alternate)options.append(alternate);
      section.append(options);
    }
    section.append(cycleReasoning(next,c,'support_content'));
    if(c.earlierTurns?.length){
      const earlier=el('details');earlier.className='support-earlier-rounds';earlier.append(el('summary',`查看前 ${c.earlierTurns.length} 轮对话`));
      for(const turn of c.earlierTurns){
        if(turn.question){const asked=el('p',turn.question);asked.className='task-student-message';earlier.append(asked);}
        earlier.append(el('p',turn.message));
        if(turn.nextStep&&!turn.message.includes(turn.nextStep))earlier.append(el('p',turn.nextStep));
      }
      section.prepend(earlier);
    }
    return section;
  }
  const counterexamples = {
    'GH-01-K01': {
      prompt: '两台机器分别按 x+12 和 2x 运算。输入 12 时都输出 24。改用 13，两台机器还会输出同一个数吗？',
      options: ['还相同', '不同'], answer: 1,
      confirmation: '13+12 得 25，2×13 得 26。一次不同的输出就能区分这两条规则。'
    },
    'GH-01-K02': {
      prompt: '换一张图。x = 7 处，折线在高度 24 留了空心圈，高度 16 画了实心点。哪个数记作 f(7)？',
      options: ['24', '16'], answer: 1,
      confirmation: 'f(7) = 16。实心点记录输入恰好为 7 时取到的值。'
    },
    'GH-01-K03': {
      prompt: '一辆车从左到右，海拔从 −23 米变到 −17 米。它正在上坡还是下坡？',
      options: ['上坡', '下坡'], answer: 0,
      confirmation: '−17 比 −23 高。两点都在零线下，从左往右走仍然是上坡。'
    },
    'GH-02-K01': {
      prompt: '一张新表里，左侧读数 8.9、8.99，右侧读数 9.1、9.01。正中间写着 25。附近的读数靠近哪个数？',
      options: ['9', '25'], answer: 0,
      confirmation: '两侧都靠近 9。25 是正中间那一行的点值。'
    },
    'GH-02-K02': {
      prompt: '一段轨道的左侧靠近 16 米，右侧靠近 22 米。把中央的点移到 19 米，两侧会靠近同一个高度吗？',
      options: ['会', '两侧仍不同'], answer: 1,
      confirmation: '左侧仍靠近 16，右侧仍靠近 22。单独移动一点，两条轨道的走向保持原样。'
    },
    'GH-02-K03': {
      prompt: '两段新轨道都靠近 31 米，正中间是一个空点。只补这一个点，能把轨道接起来吗？',
      options: ['能', '需要同时改两侧'], answer: 0,
      confirmation: '在 31 米补上实点，左侧、右侧和点上的值就会对齐。'
    }
  };
  const coordinateSlipProbe = {
    prompt: '按 y = x² + 2 计算。横坐标是 −7 时，点的高度是多少？',
    options: ['51', '−47'], answer: 0,
    confirmation: '把 −7 整体放进括号，(−7)² + 2 = 51。'
  };
  const stageProbes={
    'height:0':{prompt:'横坐标为 3，先按 2x + 1 算，再按 x² + 2 算。哪个顺序正确？',options:['7、11','11、7'],answer:0,confirmation:'第一条规则算得 2 × 3 + 1 = 7，第二条算得 3 × 3 + 2 = 11。'},
    'height:1':coordinateSlipProbe,
    'reason:1':{prompt:'给原规则加上 (x − 6)(x − 7)，输入 6 时输出改变吗？',options:['改变','保持原样'],answer:1,confirmation:'第一个因子为零，新增的一项等于零。'},
    'construction:1':{prompt:'从左到右，线段的高度从 8 变到 3。这段线往哪里走？',options:['上升','下降'],answer:1,confirmation:'右端比左端低 5 格，两个点都在横轴上方。'},
    'class:same':{prompt:'左边越来越接近 7，右边也越来越接近 7。即使中间的值是 9，双侧极限是多少？',options:['7','9'],answer:0,confirmation:'两侧共同靠近 7。中间的 9 是点值。'},
    'class:unbounded':{prompt:'距离每减半一次，两侧读数都翻倍，从 8、16、32 一直增长。它们有共同的有限极限吗？',options:['有','没有'],answer:1,confirmation:'两边读数相等，但不断增大，没有上限。'},
    repair_decision:{prompt:'左边趋近 6，右边趋近 8。只补一个点，能让图像连续吗？',options:['能','不能'],answer:1,confirmation:'一个点不能同时在两个高度上。'}
  };
  function counterexampleProbe(next, c, latest, body) {
    const unit=typeof getUnit==='function'?getUnit():null;
    const result=global.CoreLearningActivity?.originalResult?.(unit);
    const probe=stageProbes[next.stageId]||counterexamples[next.scopeKey];
    if (!probe || !c.content || latest?.streaming || result?.completed && result.correct || typeof state!=='undefined' && state.completed?.includes(next.unitId)) return null;
    const key=`${owner}:${c.id}:${c.rounds}:counterexample`;
    const record=draft(key);
    const context={unitId:next.unitId,sceneType:next.sceneType,stageId:next.stageId,cycleId:c.id,round:c.rounds,errorFocus:c.errorFocus,kind:'counterexample_probe'};
    const card=el('section');card.className='zhidi-counterexample';card.dataset.counterexampleProbe='';
    card.hidden=!record.open;card.append(el('strong','换一组数试一试'),el('p',probe.prompt));
    const options=el('div');options.className='zhidi-probe-options';
    const feedback=el('p');feedback.setAttribute('role','status');feedback.className='zhidi-probe-feedback';
    function showResult(){
      for(const [index,option] of [...options.children].entries()){
        option.setAttribute('aria-pressed',String(index===record.answer));option.disabled=true;
      }
      feedback.textContent=(record.answer===probe.answer?'答对了。':'再对照一次。')+probe.confirmation;
    }
    for(const [index,label] of probe.options.entries())options.append(button(label,()=>{
      if(record.answer!==undefined)return;
      record.answer=index;persistDrafts();showResult();
      logReasoning('counterexample_probe_completed',{...context,index,correct:index===probe.answer});
    }));
    card.append(options,feedback);if(record.answer!==undefined)showResult();
    const anchor=body.querySelector('.task-conversation-scroll,.support-goal-message:not(.support-inquiry)');
    if(anchor)anchor.after(card);else body.append(card);
    const chip=button('用新例子自检',()=>{
      record.open=!record.open;card.hidden=!record.open;chip.setAttribute('aria-expanded',String(record.open));persistDrafts();
      if(record.open){
        if(!record.triggered){record.triggered=true;persistDrafts();logReasoning('counterexample_probe_triggered',context);}
        global.TaskSupport?.revealInPanel(card);
      }
    });
    chip.className='zhidi-counterexample-chip';chip.setAttribute('aria-expanded',String(Boolean(record.open)));
    return chip;
  }
  function cycleFooter(next, c, latest, body, footer) {
    const followups=c.rounds<=Number(c.profile?.supportFollowups||0)
      &&['cognitive','metacognitive'].includes(c.plan?.primaryGoal||'cognitive')&&c.need?.need!=='enrichment';
    const chips=el('div');chips.className='zhidi-footer-chips';
    if(followups){
      const continued = ['followup', c.profile?.followupPolicy==='on_request' ? '还没懂' : '再拆细一点',
        '请把刚才的提示拆成更小的步骤，告诉我先核对什么。'];
      const example = ['example', '看同类例子', '请举一个同类例子，说明这一步该怎样判断。'];
      for(const [choice,label,note] of c.profile?.followupPolicy==='on_request' ? [continued] : [continued,example]){
        const chip=button(label,()=>request({action:'feedback',id:c.id,result:'not_helped',requestMore:true,note}));chip.dataset.supportChoice=choice;chips.append(chip);
      }
    }else if(c.profile?.followupPolicy==='always'){
      const predicted=global.KnowledgeAssistant.createPredictedQuestions(next,{compact:true});
      if(predicted)chips.append(predicted);
    }
    if(c.profile?.followupPolicy==='always'){const probe=counterexampleProbe(next,c,latest,body);if(probe)chips.append(probe);}
    if(chips.childElementCount)footer.prepend(chips);
    const actions=el('div');actions.className='zhidi-footer-actions';
    const back=button('← 回到课件继续练',async()=>{
      if(c.status==='offered'&&!await request({action:'accept',id:c.id}))return;
      global.TaskSupport?.returnToTask();
    });
    const close=button('结束本轮帮助',()=>request({action:'close',id:c.id}));
    close.className='support-quiet-action';if(!busy)close.disabled=false;
    actions.append(back,close);footer.append(actions);
    if(next.scopeKey==='GH-02-K02'&&c.sceneType==='simulation'){
      const distance=button('打开靠近距离',async()=>{
        if(c.status==='offered'&&!await request({action:'accept',id:c.id}))return;
        global.TaskSupport?.returnToTask({target:'side-distance',stageId:c.inquiry?.stage?.stageId||c.stageId});
      });
      chips.append(distance);
      if(!chips.parentElement)footer.prepend(chips);
    }
  }
  function render(next){
    sync(next);const root=el("section");root.className="support-cycle";
    if(!next.researchControls?.enabled||next.unitType!=="knowledge"||next.locked||next.check||next.taskReady===false&&!next.surfaceReady)return root;
    const c=next.supportCycle;
    if(c?.status==="awaiting_confirmation"){
      if(deferInquiry(c))return root;
      presentedInquiries.add(c.id);
      const card=el("section");card.className="support-goal-message support-inquiry";
      const reflection=c.inquiry.purpose==='reflection_opportunity'||c.inquiry.basis==='exploration_comparison';
      const enrichment=c.inquiry.purpose==='enrichment_opportunity'||c.inquiry.basis==='mastery_enrichment';
      const body=el("div");body.dataset.supportBody=c.id;
      const focuses={'GH-01-K01':'输入与输出的对应关系','GH-01-K02':'横坐标和纵坐标的位置','GH-01-K03':'从左到右的上升、下降方向','GH-02-K01':'输入靠近时输出的趋势','GH-02-K02':'左边和右边分别趋向哪里','GH-02-K03':'函数值与极限是否相等'};
      const focus=focuses[next.scopeKey]||'这一步的解法';
      const collision=c.inquiry.basis==='core_task_error'&&global.CoreLearningTask?.perspectiveCollision(next.scopeKey,c.errorFocus,{...c.inquiry.observed,stageId:c.inquiry.stage?.stageId||c.inquiry.observed?.stageId});
      body.append(el('p',c.inquiry.recovery&&c.inquiry.text||collision||c.inquiry.text||(enrichment?`想用${focus}再试一道题吗？`:reflection?`想一起整理刚才的比较，看看${focus}吗？`:c.inquiry.basis==='repeated_task_failures'?`刚才连续两次尝试还没成功。我可以带你检查${focus}。`:`前面的检测里还有需要巩固的地方。我可以带你看懂${focus}。`)));
      const actions=el('footer'),start=button(enrichment?'想挑战一下':reflection?'请知点带我整理':'请知点点拨一下',async()=>{
        const delivered=await request({action:'report',confirmed:true,need:enrichment?'enrichment':reflection?'reflection':'concept',inquiryId:c.id});
        const current=global.KnowledgeAssistant.designSpaceSnapshot().supportCycle;
        if(enrichment&&delivered&&current?.id===c.id&&['offered','engaged'].includes(current.status))await openChallenge(next,current);
      });
      actions.setAttribute('role','group');actions.setAttribute('aria-label','回应知点邀请');
      start.className='support-primary-action';
      actions.append(start,button('我先自己试',()=>request({action:'decline',id:c.id})),button('加入待复盘',()=>request({action:'postpone',id:c.id})));
      const more=cycleReasoning(next,c,'support_inquiry');
      more.querySelector('summary').textContent='为什么现在提醒？ · 换个问题问';
      more.classList.add('support-invitation-disclosure');
      const opening=global.KnowledgeAssistant.createPredictedQuestions(next,{ fallback: true });
      const choices=checkin(next,false,c.id).querySelector('form');
      more.append(opening,choices);
      card.append(body,actions,more);root.append(card);
    }else if(c?.status==="awaiting_check"){
      root.dataset.independentCheck='true';
      root.append(el("p","请独立完成下面这道小题。"),el("p",c.check.prompt));
      if(c.check.figure&&typeof renderAssessmentFigure==='function'){const figure=el('div');figure.innerHTML=renderAssessmentFigure(c.check.figure);if(figure.childNodes.length)root.append(figure);}
      const d=draft(`${owner}:${c.id}:check:${c.check.id}`),list=el("div");list.className='knowledge-proactive-verification-options';
      choices(list,c.check.options.map(o=>[o.value,o.label]),d.response,v=>d.response=v);
      const actions=el('footer');actions.className='support-check-actions';
      const submit=button("提交独立检查",()=>{if(!d.response){error='请先选择一个回答。';global.KnowledgeAssistant.refreshSupportSurface();return;}request({action:"submit_check",id:c.id,checkId:c.check.id,response:d.response});});
      submit.className='support-primary-action';actions.append(submit,button("结束本轮帮助",()=>request({action:"skip_check",id:c.id,checkId:c.check.id})));root.append(list,actions);
    } else {
      if(c?.content&&["offered","engaged"].includes(c.status))root.append(content(next,c));
      else if(c&&["queued","postponed"].includes(c.status)){
        const reason = c.lastGate === "waiting_for_boundary" ? "完成手上的操作后，知点会接着讲。" : c.lastGate === "waiting_for_due_time" ? "稍后继续这次讲解。" : "知点正在准备这一步的讲解…";
        const seconds=Math.max(0,Math.ceil((Date.parse(c.dueAt||'')-Date.now())/1000));
        root.append(el('strong',c.rounds?'已安排补充帮助':'正在准备帮助'),el('p',seconds>0?`按照你的提醒间隔，约 ${seconds} 秒后，在你完成当前操作时继续。`:reason));
        root.append(button('结束本轮帮助',()=>request({action:'close',id:c.id})));

      }else if(c?.checkResult){ /* Saved results are rendered by the shared feedback/history view. */ }
      else if(c?.status === "expired") root.append(el("p",c.lastGate === "context_changed" ? "学习位置已变化，这次未交付的帮助已取消。需要时可在当前任务重新求助。" : "这次帮助未在有效时限内交付，或设置已变化；没有记为已收到。需要时可重新选择帮助。"));
      else if(c?.closeReason==="need_unresolved")root.append(el("p","暂时不确定也没关系。可以补充一句你卡住的地方，或先继续探索。"));
      if(manualScope===next.scopeKey)root.append(checkin(next,true),button('收起求助入口',()=>{manualScope="";global.KnowledgeAssistant.refreshSupportSurface();}));
    }
    const generating=busy&&['report','advance','followup'].includes(pendingAction);
    const status=el("p",busy?(generating?"知点正在根据你刚才的选择准备讲解…":pendingAction==='close'?"正在结束本轮帮助…":"正在保存…"):error);status.setAttribute("role","status");if(!busy&&!error)status.hidden=true;
    if(generating){
      const waiting=el('section');waiting.className='support-turn-pending';
      if(pendingNote){const asked=el('p',pendingNote);asked.className='task-student-message';waiting.append(asked);}
      waiting.append(status);
      const binding=pendingAction==='report'&&pendingReportId&&c?.status!=='awaiting_confirmation'?{requestId:pendingReportId}:{id:c?.id};
      if(binding.id||binding.requestId){const cancel=button('取消讲解，继续学习',()=>request({action:'close',...binding}));cancel.disabled=false;waiting.append(cancel);}
      root.replaceChildren(waiting);
    }else{
      root.prepend(status);
    }
    for(const details of root.querySelectorAll('details')){
      const key=`${owner}:${next.scopeKey}:${c?.id||'need'}:${details.querySelector('summary')?.textContent}`;
      if(opened.has(key))details.open=opened.get(key);
      details.querySelector(':scope > summary')?.addEventListener('click',()=>opened.set(key,!details.open));
      details.addEventListener('toggle',()=>{if(details.isConnected)opened.set(key,details.open);});
    }
    return root;
  }
  function expose(c,receipt={visibleDurationMs:1000,fraction:.5}){
    const key=c&&`${c.id}:${c.rounds}`;
    const inquiry=c?.status==="awaiting_confirmation";
    if(!c || (inquiry?c.inquiry?.exposure:c.exposure) || sentExposure.has(key)||busy||!snapshot?.active||snapshot.locked)return;
    sentExposure.add(key);
    global.KnowledgeAssistant.supportCycleRequest({action:inquiry?"inquiry_exposed":"exposed",id:c.id,round:c.rounds,visibleMs:Math.floor(receipt.visibleDurationMs),visibleFraction:Math.min(1,receipt.fraction)}).catch(()=>{sentExposure.delete(key);exposureMonitor?.forget(key);});
  }
  function observe(){
    if(!exposureMonitor)exposureMonitor=global.ProactiveExposure?.createMonitor({onQualified:receipt=>{const c=snapshot?.supportCycle;if(c&&receipt.key===`${c.id}:${c.rounds}`)expose(c,receipt);}});
    if(!exposureMonitor)return;
    const stop=()=>exposureMonitor.clear();
    const c=snapshot?.supportCycle,inquiry=c?.status==="awaiting_confirmation";if(!c||(!inquiry&&!c.content)||(inquiry?c.inquiry.exposure:c.exposure)||!['awaiting_confirmation','offered','engaged'].includes(c.status)||document.hidden){stop();return;}
    const n=[...document.querySelectorAll('[data-support-body]')].find(n=>n.dataset.supportBody===c.id&&!n.closest("details:not([open])")&&n.getClientRects().length);
    if(!n){stop();return;}
    exposureMonitor.watch(n,{key:`${c.id}:${c.rounds}`,valid:()=>!busy&&snapshot?.active&&!snapshot.locked&&!snapshot.check&&snapshot.supportCycle?.id===c.id&&snapshot.supportCycle.rounds===c.rounds&&!n.closest('details:not([open])')});
  }
  global.SupportCycleUI=Object.freeze({render,sync,active,deferInquiry,cycleFooter,goalNames,strategyNames,needs,statuses,expose,reasoningDetails,
    confirmQuestion:(cycle,question)=>request({action:'report',confirmed:true,need:'concept',note:question,inquiryId:cycle.id}),
    deferCue:offer=>offer?.serverIssued&&!presentedCues.has(offer.decisionId)&&interactionBusy(),
    markCuePresented:offer=>{if(offer?.serverIssued)presentedCues.add(offer.decisionId);},
    startCheck:c=>request({action:'start_check',id:c.id}),
    resolveBeforeQuiz(id){
      const c=snapshot?.supportCycle;
      if(!id||c?.id!==id||snapshot.unitType!=='knowledge')return false;
      if(c.status==='awaiting_confirmation')return request({action:'decline',id});
      if(c.inquiry?.purpose!=='enrichment_opportunity'||!['offered','engaged'].includes(c.status))return false;
      return request({action:'close',id});
    },
    renderAssistance:(next,c,send)=>assistanceActions(next,c,send),
    openActionHelp(next){if(!snapshot||next.scopeKey!==snapshot.scopeKey||next.ownerKey!==snapshot.ownerKey||snapshot.locked||snapshot.check||active(snapshot.supportCycle))return false;return request({action:'report',confirmed:true,need:'reflection',note:'我想请求一次计算或演示辅助。'});},
    renderActivity:(descriptor,state,send,context={})=>activity({content:{message:context.message,nextStep:context.nextStep,activity:descriptor},activityState:state},send),
    manualOpen:next=>manualScope===next.scopeKey,
    canOpenManual,
    openManual(){if(!canOpenManual(snapshot))return;manualScope=snapshot.scopeKey;global.KnowledgeAssistant.refreshSupportSurface();global.TaskSupport?.locate?.();},
    get busy(){return busy;},get interactionBusy(){return interactionBusy();}});
  document.addEventListener('pointerdown',()=>{pointerBusy=true;},true);
  const releaseInteraction=()=>{pointerBusy=false;if(snapshot?.active)setTimeout(()=>global.KnowledgeAssistant.refreshSupportSurface(),0);};
  document.addEventListener('pointerup',releaseInteraction,true);document.addEventListener('pointercancel',releaseInteraction,true);
  global.addEventListener('message',e=>{if(e.data?.type!=='cq:interaction-busy')return;const frame=[...document.querySelectorAll('iframe[data-courseware-frame]')].find(f=>f.contentWindow===e.source&&f.getClientRects().length);if(!frame)return;if(e.data.busy===true)pointerBusy=true;else releaseInteraction();});
  global.addEventListener('blur',releaseInteraction);
  global.addEventListener('cq:lesson-rendered',releaseInteraction);
  document.addEventListener('focusout',()=>{if(snapshot?.active)setTimeout(()=>global.KnowledgeAssistant.refreshSupportSurface(),0);},true);
  global.addEventListener("cq:proactive-state",e=>{sync(e.detail);requestAnimationFrame(observe);});
  global.addEventListener('cq:learning-signal',event=>{
    const payload=event.detail?.event,c=snapshot?.supportCycle;
    if(c?.status!=='awaiting_confirmation'||c.inquiry?.basis!=='core_task_error'||snapshot.unitId!==payload?.unitId)return;
    const result=global.CoreLearningTask?.verifyOriginalEvent(payload.unitId,payload.data,payload.eventType)
      ||global.CoreLearningTask?.verifyAttempt(payload.unitId,payload.data);
    const stageId=result?.completionStage||'core:verify';
    if(!result?.correct||stageId!==(c.inquiry.stage?.stageId||c.stageId))return;
    clearTimeout(recoveryReviewTimer);
    recoveryReviewTimer=setTimeout(async()=>{
      if(typeof analyticsFlushUntilSettled==='function')await analyticsFlushUntilSettled(12000);
      if(snapshot?.supportCycle?.id===c.id&&snapshot.supportCycle.status==='awaiting_confirmation'
        &&snapshot.sceneType===c.sceneType&&!interactionBusy())await request({action:'advance'});
    },100);
  });
  global.addEventListener("scroll",observe,true);global.addEventListener("resize",observe);document.addEventListener("visibilitychange",observe);
  document.addEventListener("toggle",observe,true);
  setInterval(()=>{
    const s=snapshot,c=s?.supportCycle;
    if(busy||interactionBusy()||!s?.active||!s.signedIn||s.locked||s.check||document.hidden||Date.now()-lastPoll<10000||!c||!["awaiting_confirmation","queued","postponed"].includes(c.status))return;
    lastPoll=Date.now();request({action:"advance"});
  },5000);
})(window);
