(function(global){
  'use strict';
  const VERSION='workspace-tour-v12',PREVIOUS_VERSIONS=['workspace-tour-v11','workspace-tour-v10','workspace-tour-v9','workspace-tour-v8'],FIRST='GH-01-K01',seen=new Set();
  const el=(tag,text,className)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;};
  const identity=()=>{const s=global.KnowledgeAssistant?.designSpaceSnapshot?.();return s?.signedIn?s.ownerKey+':'+s.generation:'';};
  const read=key=>{try{return [VERSION,...PREVIOUS_VERSIONS].some(version=>localStorage.getItem(version+':'+key)==='done');}catch{return false;}};
  const mark=key=>{seen.add(key);try{localStorage.setItem(VERSION+':'+key,'done');}catch{}};
  const preparing=()=>['orientation','configuration'].includes(global.LearnerSetup?.preparation?.stage)||global.LearnerSetup?.enrollment?.stage==='configuration';
  let panel=null,finish=null,owner='',step=0,requiredTour=false,orientation=null,answers={},saving=false,opening=null,openingRequired=false,progressKey='',previousFocus=null,sandboxStage=0;
  const baseSteps=[
    ['learn','怎么和知点一起学？','你可以点知点头像主动提问。讲解和互动中，知点也会按设置，在合适的时机主动出现。'],
    ['sandbox','试一次知点的帮助','先决定要不要帮助，再把讲解用回自己的题。']
  ];
  let steps=baseSteps;
  function currentProgressKey(){
    const run=global.ThreeArmStudyUI?.run?.id||global.LearnerSetup?.enrollment?.id||'ordinary';
    return VERSION+':progress:'+identity()+':'+run+':'+(requiredTour?'required':'optional');
  }
  function readProgress(key){
    try{
      for(const version of [VERSION,...PREVIOUS_VERSIONS]){
        const saved=JSON.parse(localStorage.getItem(key.replace(VERSION,version))||'null');
        if(saved?.version===1&&Number.isInteger(saved.step)&&saved.step>=0&&saved.step<steps.length)return saved;
      }
      if(!requiredTour)return null;
      const run=global.ThreeArmStudyUI?.run?.id||global.LearnerSetup?.enrollment?.id||'ordinary';
      const prefix=PREVIOUS_VERSIONS.at(-1)+':progress:'+identity()+':'+run+':';
      for(let i=0;i<localStorage.length;i++){
        const legacyKey=localStorage.key(i);if(!legacyKey?.startsWith(prefix))continue;
        const prior=JSON.parse(localStorage.getItem(legacyKey)||'null');if(!Number.isInteger(prior?.step))continue;
        const priorStep=legacyKey.slice(prefix.length).split('-')[prior.step];
        const mapped=['assistant','notes','help'].includes(priorStep)?1:['settings','confirm'].includes(priorStep)?2:0;
        return {version:1,step:mapped,answers:{}};
      }
    }catch{}
    return null;
  }
  function saveProgress(){
    if(!panel?.isConnected||owner!==identity()||progressKey!==currentProgressKey())return;
    try{localStorage.setItem(progressKey,JSON.stringify({version:1,step,answers,sandboxStage,updatedAt:new Date().toISOString()}));}catch{}
  }
  function log(action,data={}){if(typeof trackLearningEvent==='function')Promise.resolve(trackLearningEvent('operation_guide_'+action,{guideVersion:VERSION,...data},false)).catch(()=>{});}
  function canPreview(unit){return unit?.id===FIRST&&preparing()&&owner===identity()&&Boolean(panel?.isConnected||seen.has(owner)||read(owner));}
  function close(completed=false){
    if(!panel)return;
    const same=owner===identity(),wasRequired=requiredTour;
    if(completed&&same){if(wasRequired)mark(owner);try{localStorage.removeItem(progressKey);}catch{}}else saveProgress();
    if(same)log(completed?'completed':'paused',{step:steps[step][0]});
    panel.close();panel.remove();panel=null;
    document.body.classList.remove('operation-guide-active');
    if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});
    previousFocus=null;
    if(typeof renderBottomNextButton==='function')renderBottomNextButton();
    const resolve=finish;finish=null;resolve?.(completed&&same);
  }
  function button(text,click,className=''){const b=el('button',text,className);b.type='button';b.addEventListener('click',click);return b;}
  function learnDemo(){
    const demo=el('section',undefined,'guide-zhidi-sandbox');demo.dataset.guideDemo='';
    const reply=el('div');reply.hidden=true;reply.setAttribute('role','status');
    const ask=button('打开知点，看看怎么提问',()=>{reply.hidden=false;ask.setAttribute('aria-expanded','true');},'guide-zhidi-demo-button');
    ask.setAttribute('aria-expanded','false');
    const avatar=global.KnowledgeAssistant?.createCompanionAvatar?.();if(avatar)ask.prepend(avatar);
    reply.append(el('p','我：我代入了 2，但还不确定两条规则怎样比较。能先帮我核对这一步吗？'),
      el('p','知点：用同一个输入，分别算两条规则的输出。你刚才算出了哪两个数？'));
    demo.append(ask,reply,el('p','每节先看讲解，再做核心互动和本节检测。笔记可随手记，想回看的内容可加入复盘。延伸挑战可以跳过，检测提交前独立作答。','guide-tip'));
    return demo;
  }
  const operationValues={
    operation_help_entry:['proactive_trigger','open_zhidian'],operation_end_help:['end_current_help'],
    operation_check:['independent'],operation_authorize:['decline_action'],
    operation_signal:['paused'],operation_ask:['accept']
  };
  function sandbox({items=[],ruleItem,ruleAnswer,stage=0,onStage=()=>{},onComplete=()=>{}}={}){
    const card=el('section',undefined,'task-support-panel guide-zhidi-sandbox');card.dataset.guideDemo='';
    const steps=global.LearnerPreferences.onboardingSandbox;
    const mapped=()=>Object.fromEntries(items.flatMap(q=>{
      const value=operationValues[q.id]?.find(value=>q.options.some(option=>option.value===value));
      return value?[[q.id,value]]:[];
    }));
    let declined=false;
    function draw(moveFocus=false){
      card.replaceChildren();card.dataset.sandboxStage=String(stage);
      if(stage===3){
        const passed=el('p','练习完成。学习时可以提问、回应提醒，再回原题验证。','guide-sandbox-passed');
        passed.setAttribute('role','status');card.append(passed);
        if(!ruleItem){onComplete(mapped());return;}
        const field=el('fieldset',undefined,'guide-rule-question');
        field.dataset.studyQuestion=ruleItem.id;
        field.append(el('legend',ruleItem.text));
        ruleItem.options.forEach((option,index)=>{
          const label=el('label'),input=el('input');
          input.type='radio';input.name='guide-'+ruleItem.id;input.value=String(index+1);
          input.checked=ruleAnswer===index+1;
          input.onchange=()=>onComplete({...mapped(),[ruleItem.id]:index+1});
          label.append(input,el('span',option));field.append(label);
          if(input.checked)onComplete({...mapped(),[ruleItem.id]:ruleAnswer});
        });
        card.append(field);
        return;
      }
      const [title,instruction,clue]=steps[stage];
      const heading=el('h3',`微演练 ${stage+1} / 3（${title}）`);heading.tabIndex=-1;
      const identityLine=el('div',undefined,'guide-zhidi-mark zhidi-panel-header');
      const avatar=global.KnowledgeAssistant?.createCompanionAvatar?.();if(avatar)identityLine.append(avatar);
      identityLine.append(el('strong','知点'));
      const actions=el('div',undefined,'guide-paired-actions');
      const status=el('p',undefined,'guide-help-description');status.setAttribute('role','status');
      const advance=()=>{stage++;onStage(stage);draw(true);};
      if(stage===0)actions.append(button('请知点点拨一下',advance,'support-primary-action'),button('我先自己试',()=>{
        status.textContent='知点已收起这次邀请。需要时，你仍可以打开知点继续。';
        actions.replaceChildren(button('现在打开帮助',advance,'support-primary-action'));
        actions.firstChild.focus();
      }));
      if(stage===1){
        const author=el('p','要授权知点用另一组数据演示吗？');
        const back=button('← 回到题目自己试',()=>{if(declined)advance();else status.textContent='先决定要不要让知点演示，再回到题目。';});
        const allow=button('允许演示',()=>{declined=true;status.textContent='例如，输入 1 时两条规则都输出 2。可以换一个输入再比较。';deny.disabled=allow.disabled=true;back.focus();});
        const deny=button('先不演示，我自己算',()=>{declined=true;author.textContent='本次演示已暂缓。';deny.disabled=allow.disabled=true;back.focus();},'support-primary-action');
        actions.append(author,allow,deny,back);
      }
      if(stage===2)actions.append(button('用一道题独立检验',()=>{
        status.textContent='规则甲和乙在输入 1 时输出一样。要继续比较两条规则，你会怎么做？';
        actions.replaceChildren(
          button('换一个相同的输入分别计算',advance,'support-primary-action'),
          button('只把甲的输入改掉',()=>{status.textContent='用同一个输入，才能比较两条规则在该处的输出。';}));
        actions.firstChild.focus();
      },'support-primary-action'));
      card.append(heading,el('p',instruction),identityLine,el('p',clue,'guide-help-copy'),actions,status);
      if(moveFocus)heading.focus({preventScroll:true});
    }
    draw();return card;
  }
  function refreshReady(){
    if(!panel)return;
    const handsOn=steps[step][0]==='sandbox';
    panel.querySelector('[data-guide-count]').textContent=handsOn?'已完成 '+sandboxStage+' / 3 步':'';
    const waitingForRule=requiredTour&&orientation?.ruleItem&&!answers[orientation.ruleItem.id];
    panel.querySelector('[data-guide-next]').disabled=saving||(handsOn&&(sandboxStage<3||waitingForRule));
    panel.querySelector('[data-guide-pause]').disabled=saving;
    panel.querySelector('[data-guide-back]').disabled=saving||step===0;
  }
  function draw(){
    if(!panel)return;
    const [key,title,copy]=steps[step];panel.dataset.step=key;
    panel.querySelector('[data-guide-title]').textContent=title;
    panel.querySelector('[data-guide-copy]').textContent=copy;
    panel.querySelector('[data-guide-progress]').textContent='操作指引 '+(step+1)+' / '+steps.length;
    panel.querySelector('[data-guide-feedback]').textContent='';
    panel.querySelector('[data-guide-back]').disabled=step===0;
    panel.querySelector('[data-guide-next]').textContent=step<steps.length-1?'下一步':requiredTour?'继续设置':'完成指引';
    const slot=panel.querySelector('[data-guide-content]');slot.replaceChildren();
    if(key==='learn')slot.append(learnDemo());
    if(key==='sandbox')slot.append(sandbox({items:orientation?.items,stage:sandboxStage,
      ruleItem:requiredTour?orientation?.ruleItem:null,ruleAnswer:answers[orientation?.ruleItem?.id],
      onStage:value=>{sandboxStage=value;saveProgress();refreshReady();},
      onComplete:values=>{answers=values;saveProgress();refreshReady();}}));
    if(step===steps.length-1&&requiredTour&&!orientation?.ruleItem)slot.append(el('p',global.ThreeArmStudyUI?.run?.arm==='A'?global.LearnerPreferences.fixedTitle:'接下来可以选择六项帮助设置，也可以保留默认值。','guide-tip'));
    refreshReady();saveProgress();
    panel.querySelector('[data-guide-body]').scrollTop=0;panel.querySelector('[data-guide-title]').focus({preventScroll:true});
    log('step_viewed',{step:key});
  }
  async function show({required=false,previewStudyTour=false}={}){
    owner=identity();if(!owner)return false;
    orientation=null;answers={};
    if((required||previewStudyTour)&&global.ThreeArmStudyUI?.run){
      const data=await global.ThreeArmStudyUI.request('state');orientation=data.orientation;
      if(required&&orientation?.status==='complete'){mark(owner);return true;}
    }else if(required&&(seen.has(owner)||read(owner)))return true;
    if(owner!==identity())return false;
    const state=global.KnowledgeAssistant?.designSpaceSnapshot?.();
    if((state?.locked&&!preparing()&&!global.LOCAL_REVIEW)||state?.check||(!preparing()&&global.LearnerSetup?.preparation?.required&&global.LearnerSetup.preparation.stage!=='ready'))return false;
    requiredTour=required;
    progressKey=currentProgressKey();const saved=readProgress(progressKey);step=Math.min(saved?.step||0,steps.length-1);
    sandboxStage=Number.isInteger(saved?.sandboxStage)&&saved.sandboxStage>=0&&saved.sandboxStage<=3?saved.sandboxStage:0;
    if(orientation?.ruleItem&&sandboxStage===3&&saved?.answers)answers=saved.answers;
    previousFocus=document.activeElement;
    panel=el('dialog');panel.id='workspace-operation-tour';panel.className='operation-guide-overlay compact-operation-guide';panel.setAttribute('aria-labelledby','operation-guide-title');
    panel.innerHTML='<div data-guide-card><header><strong data-guide-progress></strong><button type="button" data-guide-pause></button></header><div data-guide-body><h2 id="operation-guide-title" data-guide-title tabindex="-1"></h2><p data-guide-copy></p><div data-guide-content></div><p data-guide-feedback role="status"></p></div><footer><button type="button" data-guide-back>上一步</button><span data-guide-count aria-live="polite"></span><button type="button" data-guide-next>下一步</button></footer></div>';
    (document.fullscreenElement||document.body).append(panel);
    panel.addEventListener('cancel',event=>{event.preventDefault();if(!requiredTour)close(false);});
    panel.querySelector('[data-guide-next]').onclick=async()=>{
      if(saving||steps[step][0]==='sandbox'&&sandboxStage<3)return;
      if(step<steps.length-1){step++;draw();return;}
      const current=panel;
      if(requiredTour&&orientation?.items?.length){
        if(orientation.ruleItem&&!answers[orientation.ruleItem.id])return;
        if(orientation.items.some(q=>!q.options.some(o=>o.value===answers[q.id])))return;
        const status=panel.querySelector('[data-guide-feedback]');saving=true;refreshReady();
        try{
          const saved=await global.ThreeArmStudyUI.request('orientation',{answers});
          if(current!==panel||owner!==identity())return;
          global.ThreeArmStudyUI.setRun(saved.run);
        }catch(error){status.textContent=error.itemFeedback?.filter(q=>!q.correct).map(q=>q.explanation).join(' ')||error.message||'稍后再试。';status.scrollIntoView({block:'nearest'});return;}
        finally{saving=false;refreshReady();}
      }
      close(true);
    };
    panel.querySelector('[data-guide-back]').onclick=()=>{if(!saving&&step){step--;draw();}};
    const pause=panel.querySelector('[data-guide-pause]');pause.textContent=requiredTour?'保存并退出学习':'关闭';pause.onclick=()=>{const required=requiredTour;if(saving)return;close(false);if(required&&typeof switchView==='function')switchView('home');};
    document.body.classList.add('operation-guide-active');panel.showModal();global.Rehearsal?.trackStage(panel,'guide');draw();
    log('started',{required,unitId:typeof currentUnitId==='string'?currentUnitId:''});
    return new Promise(resolve=>finish=resolve);
  }
  function open(options={}){
    if(opening)return options.required&&!openingRequired?Promise.resolve(false):opening;
    openingRequired=Boolean(options.required);
    opening=show(options).finally(()=>{opening=null;openingRequired=false;});
    return opening;
  }
  function sceneGuide(){document.querySelectorAll('.scene-tour-highlight').forEach(n=>n.classList.remove('scene-tour-highlight'));document.querySelectorAll('.scene-tour-tip').forEach(n=>n.remove());}
  global.addEventListener('cq:proactive-state',()=>{if(panel&&owner!==identity())close(false);});
  global.addEventListener('cq:lesson-rendered',sceneGuide);
  global.addEventListener('pagehide',saveProgress);
  global.addEventListener('cq:view-changed',()=>{if(panel)close(false);});
  global.OperationGuide=Object.freeze({open,sandbox,sceneGuide,canPreview,get active(){return Boolean(panel?.isConnected);},get context(){return panel?{version:VERSION,step:steps[step][0]}:null;}});
})(window);
