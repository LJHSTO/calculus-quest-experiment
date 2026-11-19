(function(global){
  'use strict';
  let dialog=null,resolve=null,step=0,orientation=null,answers={},required=false,demo='invitation';
  const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
  const button=(text,fn)=>{const n=el('button',text);n.type='button';n.onclick=fn;return n;};
  function close(done=false){dialog?.close();const finish=resolve;resolve=null;finish?.(done);}
  function positionGuide(){
    if(!dialog?.open)return;
    const selectors=step===0?['#lesson-rail-toggle','button[data-workspace-pane="path"]']:step===1?['#workspace-tools-toggle','button[data-workspace-pane="assistant"]']:[];
    const target=selectors.map(s=>document.querySelector(s)).find(n=>n&&n.checkVisibility()&&n.getBoundingClientRect().height>0);
    const frame=dialog.querySelector('.guide-target-frame');
    const rect=target?.getBoundingClientRect();
    const active=Boolean(rect&&rect.bottom>0&&rect.top<innerHeight&&rect.left<innerWidth&&rect.right>0);
    dialog.classList.toggle('guide-on-page',active);
    if(!active){frame.hidden=true;return;}
    frame.hidden=false;
    Object.assign(frame.style,{left:Math.max(2,rect.left-4)+'px',top:Math.max(2,rect.top-4)+'px',width:rect.width+8+'px',height:rect.height+8+'px'});
    const width=Math.min(innerWidth-24,480);
    const top=rect.bottom<innerHeight*.55?Math.max(12,rect.bottom+14):12;
    Object.assign(dialog.style,{'--guide-left':Math.max(12,Math.min(innerWidth-width-12,rect.left))+'px','--guide-top':top+'px','--guide-max-height':Math.max(130,(rect.bottom<innerHeight*.55?innerHeight-top:rect.top)-18)+'px'});
  }
  function draw(){
    dialog.replaceChildren();const header=el('header');header.append(el('span',`操作指引 ${step+1} / 4`),button('稍后继续',()=>close(false)));dialog.append(header);
    const body=el('div',undefined,'guide-simple-body'),status=el('p',undefined,'guide-simple-status');status.setAttribute('role','status');
    const titles=['先学习，再做检测','怎样请求和结束帮助','六项设置决定帮助怎样出现','试试你会怎样操作'];body.append(el('h2',titles[step]));
    if(step===0){body.append(el('p','左侧是学习路径。每节先看讲解，再选一种互动探索；完成尝试后，点击页面底部的下一步。'));
      const row=el('ol',undefined,'guide-simple-route');['看讲解：播放、暂停、下一页','做互动：按页内目标拖动或选择','做检测：选择或填写后提交'].forEach(t=>row.append(el('li',t)));body.append(row,el('p','前测、后测和三天后的数学测验独立完成。需要返回课程时，点击左侧对应知识点。'));
    }else if(step===1){body.append(el('p','点击学习页右上角的“知点”可以主动提问。收到邀请时，你可以接受，也可以继续自己学习。'));
      const box=el('section',undefined,'guide-simple-demo');box.append(el('strong','按钮练习'));
      if(demo==='invitation'){box.append(el('p','知点：需要一起看这一步吗？'),button('接受帮助',()=>{demo='help';draw();}),button('先自己试',()=>{demo='declined';draw();}));}
      else if(demo==='help'){box.append(el('p','先读提示，再选择下一步。想自己操作就回课件；想检验理解就做一道新小题。'),button('回课件试一试',()=>{demo='try';draw();}),button('做一道独立检查',()=>{demo='check';draw();}),button('结束这轮帮助',()=>{demo='ended';draw();}));}
      else if(demo==='try'){box.append(el('p','回到刚才的课件，继续拖动、选择或作答。需要继续讨论时，再点“知点”。'),button('再打开知点',()=>{demo='help';draw();}));}
      else if(demo==='check'){box.append(el('p','独立检查会暂时收起帮助。选好答案后提交，再看检查结果；也可以选择暂不检查。'),button('返回帮助演示',()=>{demo='help';draw();}));}
      else box.append(el('p',demo==='ended'?'帮助已结束，你可以回到课件。':'邀请已收起，你可以继续学习。'),button('再试一次',()=>{demo='invitation';draw();}));body.append(box);
    }else if(step===2){body.append(el('p','六项设置分别控制下面这些行为。每项的选项都会在设置页用例子说明。'));
      const grid=el('div',undefined,'guide-simple-grid');for(const d of orientation.introduction){const card=el('article');card.append(el('h3',d.label),el('p',d.meaning));grid.append(card);}body.append(grid);
      body.append(el('p',global.ThreeArmStudyUI?.run?.arm==='A'?'本组查看并使用统一设置；每次帮助仍由你决定是否接受或结束。':'本组从统一设置开始，你可以保持，也可以在设置环节调整。'));
    }else{body.append(el('p','按刚才的指引，选出每种情况下会发生什么。'));
      for(const q of orientation.items){const field=el('fieldset');field.append(el('legend',q.prompt||q.text));for(const o of q.options){const label=el('label'),input=el('input');input.type='radio';input.name='guide-'+q.id;input.checked=answers[q.id]===o.value;input.onchange=()=>answers[q.id]=o.value;label.append(input,el('span',o.label));field.append(label);}body.append(field);}}
    const footer=el('footer');if(step)footer.append(button('上一步',()=>{step--;draw();}));
    footer.append(button(step<3?'下一步':'确认操作，继续',async()=>{if(step<3){step++;draw();return;}try{if(orientation.items.some(q=>!q.options.some(o=>o.value===answers[q.id])))throw new Error('请完成上面的操作确认。');const data=await global.ThreeArmStudyUI.request('orientation',{answers});global.ThreeArmStudyUI.setRun(data.run);close(true);}catch(e){status.textContent=e.itemFeedback?.filter(x=>!x.correct).map(x=>x.explanation).join(' ')||e.message;}}));
    const frame=el('span',undefined,'guide-target-frame');frame.hidden=true;frame.setAttribute('aria-hidden','true');
    dialog.append(body,status,footer,frame);body.scrollTop=0;positionGuide();
  }
  async function open(options={}){
    required=Boolean(options.required);const data=await global.ThreeArmStudyUI.request('state');orientation=data.orientation;
    if(!orientation?.items?.length)return true;
    if(required&&orientation.status==='complete')return true;
    step=0;answers={};demo='invitation';if(!dialog){dialog=el('dialog',undefined,'guide-simple');dialog.id='workspace-operation-tour';dialog.oncancel=()=>close(false);document.body.append(dialog);global.addEventListener('resize',positionGuide);global.addEventListener('scroll',positionGuide,true);}draw();if(!dialog.open)dialog.showModal();positionGuide();return new Promise(r=>resolve=r);
  }
  global.OperationGuide=Object.freeze({open,sceneGuide(){},canPreview(){return false;},get active(){return Boolean(dialog?.open);},get context(){return dialog?.open?{step}:null;}});
})(window);
