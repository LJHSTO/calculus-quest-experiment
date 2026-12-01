(function(global){
  'use strict';
  const VERSION='workspace-tour-v10',PREVIOUS_VERSIONS=['workspace-tour-v9','workspace-tour-v8'],FIRST='GH-01-K01',seen=new Set();
  const el=(tag,text,className)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;};
  const identity=()=>{const s=global.KnowledgeAssistant?.designSpaceSnapshot?.();return s?.signedIn?s.ownerKey+':'+s.generation:'';};
  const read=key=>{try{return [VERSION,...PREVIOUS_VERSIONS].some(version=>localStorage.getItem(version+':'+key)==='done');}catch{return false;}};
  const mark=key=>{seen.add(key);try{localStorage.setItem(VERSION+':'+key,'done');}catch{}};
  const preparing=()=>['orientation','configuration'].includes(global.LearnerSetup?.preparation?.stage)||global.LearnerSetup?.enrollment?.stage==='configuration';
  let panel=null,finish=null,owner='',step=0,requiredTour=false,orientation=null,answers={},saving=false,opening=null,openingRequired=false,progressKey='',previousFocus=null;
  const baseSteps=[
    ['learn','每节课怎么学？','依次完成下面三个环节，页面底部会告诉你下一步。'],
    ['help','学习中的知点','点击知点提问，或打开它的主动建议。拖动机器人，松手后它会停在你选的位置；将知点拖到屏幕边缘可以收起，点击即可使用。']
  ];
  let steps=baseSteps;
  function currentProgressKey(){
    const run=global.ThreeArmStudyUI?.run?.id||global.LearnerSetup?.enrollment?.id||'ordinary';
    return VERSION+':progress:'+identity()+':'+run+':'+(requiredTour?'required':'optional');
  }
  function readProgress(key){
    try{
      for(const version of [VERSION,PREVIOUS_VERSIONS[0]]){
        const saved=JSON.parse(localStorage.getItem(key.replace(VERSION,version))||'null');
        if(saved?.version===1&&Number.isInteger(saved.step)&&saved.step>=0&&saved.step<steps.length)return saved;
      }
      if(!requiredTour)return null;
      const run=global.ThreeArmStudyUI?.run?.id||global.LearnerSetup?.enrollment?.id||'ordinary';
      const prefix=PREVIOUS_VERSIONS[1]+':progress:'+identity()+':'+run+':';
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
    try{localStorage.setItem(progressKey,JSON.stringify({version:1,step,answers,updatedAt:new Date().toISOString()}));}catch{}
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
    const demo=el('section',undefined,'guide-learning-sequence');demo.dataset.guideDemo='';
    for(const [i,title,description] of [[1,'讲解','阅读或收听本节课程。'],[2,'互动课件','按本节目标完成操作，例如拖动、构造、诊断或挑战。'],[3,'检测','独立答题，遇到不会的题选“我不会”。']]){
      const item=el('div',undefined,'guide-learning-tile');item.append(el('span',String(i),'guide-learning-number'),el('strong',title),el('p',description));demo.append(item);
    }
    const hint=el('p','前测、后测和三天后的测验需要独立完成。','guide-tip');demo.append(hint);
    return demo;
  }
  function helpDemo(){
    const demo=el('section',undefined,'guide-help-preview');demo.dataset.guideDemo='';
    const identityLine=el('div',undefined,'guide-zhidi-mark');
    const mascot=button('',()=>render(demo.dataset.phase==='collapsed'?resumePhase:'collapsed'),'guide-zhidi-demo-button');
    const avatar=global.KnowledgeAssistant?.createCompanionAvatar?.();
    if(avatar)mascot.append(avatar);else mascot.append(el('span','知','guide-zhidi-demo-fallback'));
    const badge=el('span','新建议','guide-zhidi-demo-label');mascot.append(badge);
    const identityText=el('div',undefined,'guide-zhidi-identity');identityText.append(el('strong','知点'),el('small','点击机器人展开或收起这条建议。'));
    identityLine.append(mascot,identityText);
    const copy=el('p','','guide-help-copy');
    const actions=el('div',undefined,'guide-paired-actions');
    const below=el('p','','guide-help-description');
    let resumePhase='invite';
    function render(phase){
      if(phase==='collapsed')resumePhase=demo.dataset.phase||'invite';
      demo.dataset.phase=phase;actions.replaceChildren();
      const offered=phase==='invite'||phase==='collapsed'&&resumePhase==='invite';
      mascot.dataset.companionState=offered?'offer':phase==='check'?'paused':'active';
      badge.textContent=offered?'新建议':'知点';
      mascot.disabled=phase==='check';mascot.setAttribute('aria-label',phase==='check'?'独立检验中':phase==='collapsed'?'展开知点建议':'收起知点建议');mascot.setAttribute('aria-expanded',String(phase!=='collapsed'&&phase!=='check'));
      if(phase==='collapsed'){copy.textContent='建议已收起。';below.textContent='再次点知点，就能回到刚才的建议。';return;}
      if(phase==='invite'){copy.textContent='刚才的两次结果不一样，要一起核对吗？';actions.append(button('请知点讲一下',()=>render('help')),button('我先自己试',()=>render('declined')));below.textContent='你可以接受，也可以先自己尝试。';}
      if(phase==='help'){copy.textContent='把刚才两次操作的结果放在一起比较，找出发生变化的地方。';actions.append(button('回到当前任务',()=>render('try')),button('结束这轮帮助',()=>render('declined')));below.textContent='看完提示，回课件做一做。';}
      if(phase==='try'){copy.textContent='操作完了？可以试一道新的小题，检查自己是否弄懂。';actions.append(button('独立检验',()=>render('check')),button('结束这轮帮助',()=>render('declined')));below.textContent='仍有问题时，可以回来继续和知点讨论。';}
      if(phase==='check'){copy.textContent='请自己作答。';actions.append(button('返回演示',()=>render('invite')));below.textContent='独立检验时知点暂时收起，提交后可以继续学习。';}
      if(phase==='declined'){copy.textContent='你可以继续学习。';actions.append(button('重新看看演示',()=>render('invite')));below.textContent='下次需要帮助时，随时点击知点。';}
    }
    demo.append(identityLine,copy,actions,below);render('invite');
    const notes=el('ul',undefined,'guide-help-points');
    for(const message of ['知点可在任务旁或侧栏显示。根据设置，也可以直接给一条提示。','演示、计算或额外挑战由你选择是否开始。','需要换到下一题或下一节时，先结束当前帮助。'])notes.append(el('li',message));
    demo.append(notes);
    return demo;
  }
  function checksDemo(){
    const checks=el('section',undefined,'guide-understanding-checks');checks.dataset.guideDemo='';
    for(const q of orientation.items){
      const field=el('fieldset');field.append(el('legend',q.prompt||q.text));
      for(const option of q.options){
        const line=el('label'),input=el('input');input.type='radio';input.name='guide-'+q.id;input.value=option.value;
        input.checked=answers[q.id]===option.value;
        input.onchange=()=>{answers[q.id]=option.value;saveProgress();refreshReady();};
        line.append(input,el('span',option.label));field.append(line);
      }
      checks.append(field);
    }
    return checks;
  }
  function refreshReady(){
    if(!panel)return;
    const isConfirm=steps[step][0]==='confirm';
    const count=isConfirm?orientation.items.filter(q=>q.options.some(o=>o.value===answers[q.id])).length:0;
    panel.querySelector('[data-guide-count]').textContent=isConfirm?'已完成 '+count+' / '+orientation.items.length+' 项':'';
    panel.querySelector('[data-guide-next]').disabled=saving||(isConfirm&&count<orientation.items.length);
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
    if(key==='help')slot.append(helpDemo());
    if(key==='confirm')slot.append(checksDemo());
    if(key==='settings'){
      const list=el('ol',undefined,'guide-settings-list');
      for(const d of global.LearnerPreferences?.dimensions||[])list.append(el('li',d.short));
      slot.append(list);
    }
    if(step===steps.length-1&&requiredTour){
      const arm=global.ThreeArmStudyUI?.run?.arm;
      slot.append(el('p',arm==='A'?'接下来确认统一的六项帮助设置。':'接下来可以选择六项帮助设置，也可以保留默认值。','guide-tip'));
    }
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
    steps=orientation?.items?.length?[...baseSteps,['confirm','练习一下操作方法','选出每种情况下可以采取的操作。这是功能练习，不计入学习成绩。核对完所有情境后继续。']]:[...baseSteps,['settings','了解知点的帮助设置','六项设置决定知点何时出现、怎样提供帮助、以及在哪里显示。']];
    requiredTour=required;
    progressKey=currentProgressKey();const saved=readProgress(progressKey);step=saved?.step||0;
    answers=Object.fromEntries((orientation?.items||[]).filter(q=>q.options.some(o=>o.value===saved?.answers?.[q.id])).map(q=>[q.id,saved.answers[q.id]]));
    previousFocus=document.activeElement;
    panel=el('dialog');panel.id='workspace-operation-tour';panel.className='operation-guide-overlay compact-operation-guide';panel.setAttribute('aria-labelledby','operation-guide-title');
    panel.innerHTML='<div data-guide-card><header><strong data-guide-progress></strong><button type="button" data-guide-pause></button></header><div data-guide-body><h2 id="operation-guide-title" data-guide-title tabindex="-1"></h2><p data-guide-copy></p><div data-guide-content></div><p data-guide-feedback role="status"></p></div><footer><button type="button" data-guide-back>上一步</button><span data-guide-count aria-live="polite"></span><button type="button" data-guide-next>下一步</button></footer></div>';
    (document.fullscreenElement||document.body).append(panel);
    panel.addEventListener('cancel',event=>{event.preventDefault();if(!requiredTour)close(false);});
    panel.querySelector('[data-guide-next]').onclick=async()=>{
      if(saving)return;
      if(step<steps.length-1){step++;draw();return;}
      const current=panel;
      if(requiredTour&&orientation?.items?.length){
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
    document.body.classList.add('operation-guide-active');panel.showModal();draw();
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
  global.OperationGuide=Object.freeze({open,sceneGuide,canPreview,get active(){return Boolean(panel?.isConnected);},get context(){return panel?{version:VERSION,step:steps[step][0]}:null;}});
})(window);
