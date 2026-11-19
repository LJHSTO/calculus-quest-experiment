(()=>{'use strict';
let catalog,shared;const drafts=new Map(),$=s=>document.querySelector(s),base=location.pathname.replace(/\/flow-test(?:\.html)?\/?$/,'');
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
let reviewCredential=sessionStorage.getItem("cq_admin_token") || "";
async function api(path,input){
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),20000);
  try{
    const r=await fetch(base+'/api/'+path,{signal:controller.signal,cache:'no-store',headers:{...(input?{'Content-Type':'application/json'}:{}),...(reviewCredential?{Authorization:'Bearer '+reviewCredential}:{})},...(input?{method:'POST',body:JSON.stringify(input)}:{})});
    const result=await r.json();
    if(!r.ok)throw Object.assign(new Error(result.message||'读取失败，请重试。'),{status:r.status});
    return result.data;
  }catch(error){
    if(error.status)throw error;
    throw new Error('连接中断，暂时未取得服务器回执。请刷新历史记录核对后重试。');
  }finally{clearTimeout(timeout);}
}
const strings=v=>typeof v==='string'?v:typeof v==='number'?String(v):Array.isArray(v)?v.map(strings).join('；'):v?Object.entries(v).filter(([k])=>!['id','version','source'].includes(k)).map(([k,x])=>strings(x)).join('；'):'';
const optionLabel=(o,i)=>typeof o==='string'?o:(/^[A-E]$/.test(String(o.value??''))?String(o.value)+' ':'')+(o.label||o.text||strings(o));
const answerLabel=q=>{if(q.referenceAnswer)return q.referenceAnswer;const choices=q.question?.options||q.options||[],a=q.answer;const matched=choices.find(o=>typeof o==='object'&&String(o.value)===String(a));return matched?(/^[A-E]$/.test(String(a))?String(a)+' · ':'')+matched.label:strings(a);};
function math(root){if(!window.katex)return;const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),nodes=[];while(walker.nextNode()){const n=walker.currentNode;if(!n.parentElement.closest('textarea,input,script,.katex')&&/\$[^$]+\$/.test(n.textContent))nodes.push(n);}for(const n of nodes){const parts=n.textContent.split(/(\$[^$]+\$)/g),f=document.createDocumentFragment();for(const part of parts){if(part.startsWith('$')&&part.endsWith('$')){const span=el('span');katex.render(part.slice(1,-1),span,{throwOnError:false});f.append(span);}else f.append(document.createTextNode(part));}n.replaceWith(f);}}
function table(parent,headers,rows){const t=el('table',undefined,'overview-table'),head=el('tr');headers.forEach(h=>head.append(el('th',h)));t.append(head);rows.forEach(row=>{const tr=el('tr');row.forEach(v=>tr.append(el('td',strings(v))));t.append(tr);});parent.append(t);}
function figure(parent,q){const f=q.figure;if(f?.src){const img=el('img');img.src=base+'/'+f.src;img.alt=f.alt||'题目图示';img.loading='lazy';parent.append(img);}if(q.table)table(parent,q.table[0],q.table.slice(1));}
function rubric(parent,r){if(!r)return;const box=el('section',undefined,'rubric');box.append(el('strong','教师评分依据'));if(r.criteria)for(const c of r.criteria){box.append(el('p',c.label));const list=el('ol');list.start=0;c.levels.forEach(v=>list.append(el('li',v)));box.append(list);}else box.append(el('p',strings(r)));if(r.guide)box.append(el('p',r.guide));if(r.mathKeys)for(const [key,v]of Object.entries(r.mathKeys))box.append(el('p',(key==='initial'?'初次尝试':'新题检查')+'：'+v.answer+'。'+v.analysis));if(r.missingPolicy)box.append(el('p',r.missingPolicy));parent.append(box);}
function question(parent,q){if(q.context)parent.append(el('p',q.context,'question-text'));const text=q.phases?.length?null:(q.question?.prompt||q.question||q.prompt||q.text||(!q.phase&&q.title));if(typeof text==='string'&&text!==q.context)parent.append(el('p',text,'question-text'));if(!q.phases?.length)figure(parent,q.question&&typeof q.question==='object'?q.question:q);const options=q.phases?.length?null:(q.question?.options||q.options);if(options){const list=el('ol',undefined,'item-options');options.forEach((o,i)=>list.append(el('li',optionLabel(o,i))));parent.append(list);}if(q.scale&&!options)parent.append(el('p',q.scale,'small'));if(q.responseLabels)parent.append(el('p',q.responseLabels.join(' · '),'small'));if(q.allowNotApplicable)parent.append(el('p','可选：'+q.notApplicableLabel,'small'));if(q.notApplicable)parent.append(el('p','可选：'+(typeof q.notApplicable==='string'?q.notApplicable:q.notApplicable.label),'small'));if(q.type==='multi_choice')parent.append(el('p','可多选'+(q.exclusiveOptions?.length?'；没有使用与不愿回答均须单独选择。':'。'),'small'));if(q.source){const source=el('p','依据：'+q.source,'small');if(q.sourceUrl){const a=el('a','查看资料');a.href=q.sourceUrl;a.target='_blank';a.rel='noopener';source.append(document.createTextNode(' '),a);}parent.append(source);}if(q.showIf)parent.append(el('p','仅在相关经历适用时出现。','small'));if(q.answer!==undefined||q.analysis)parent.append(el('div','参考答案　'+answerLabel(q)+(q.analysis&&q.analysis!==q.referenceAnswer?'\n解析　'+q.analysis:''),'answer-box'));if(q.meaning&&q.meaning!==q.text)parent.append(el('p',q.meaning));if(q.example)parent.append(el('p',q.example));if(q.help)parent.append(el('div',q.help.text,'answer-box'));if(q.phases?.length)for(const phase of q.phases){const sub=el('section');sub.append(el('h4',({attempt:'第一步 · 初次尝试',support:'第二步 · 决定并实际操作',check:'第三步 · 新题独立检查',reflect:'第四步 · 根据新结果再决定'}[phase.phase]||'任务步骤')+(phase.level?' · 线索 '+phase.level:'')));question(sub,{...phase,context:phase.context===q.context?'':phase.context,phases:null});if(phase.invitation)sub.append(el('p',phase.invitation));if(phase.evidence)sub.append(el('p','可标出的证据：'+phase.evidence.map(x=>x.label).join(' / ')));if(phase.observations)sub.append(el('p',phase.observations.join('　')));if(phase.newEvidence)sub.append(el('p',phase.newEvidence));if(phase.actions)sub.append(el('p',phase.actions.map(x=>x.label).join(' / ')));if(phase.choices)sub.append(el('p',phase.choices.map(x=>x.label).join(' / ')));if(phase.decisions)sub.append(el('p',phase.decisions.map(x=>x.label).join(' / ')));if(phase.phase==='attempt')sub.append(el('p','填写判断依据；选择现在的把握：有把握、不太确定或不知道。'));if(phase.phase==='support'&&phase.level===1)sub.append(el('p','先保存决定及理由，再实际查看线索、自己核对或结束帮助。自己核对需提交原题答案与依据；其他分支不重复填写原题处理说明。'));if(phase.phase==='check')sub.append(el('p','填写新题的判断依据。提交后收到共同的对错回执，再进入后续决定。'));if(phase.phase==='reflect')sub.append(el('p','说明新题里哪一点已想清楚，或还不确定，以及这怎样影响下一步。'));parent.append(sub);}if(q.dimensions){table(parent,['设置','当前情况','可讨论的选项'],q.dimensions.map(d=>[d.label,d.options.find(o=>o[0]===q.currentSettings[d.id])?.[1],d.options.map(o=>o[1]).join(' / ')]));parent.append(el('p','若选择调整，具体选择一至两项设置；也可以有依据地保持或先了解更多情况。'));}rubric(parent,q.rubric);if(q.rubric?.scoringProcedure)parent.append(el('p',q.rubric.scoringProcedure));if(q.rubric?.scoringAnchors)table(parent,['评分例子','观察到的记录','怎样评分'],q.rubric.scoringAnchors.map(a=>[a.case,a.example,a.rule]));if(q.rubric?.dimensionEvidence)table(parent,['维度','情境中的证据'],Object.entries(q.rubric.dimensionEvidence).map(([id,value])=>[q.dimensions?.find(d=>d.id===id)?.label||id,value]));}
function editableText(q){let s=q.context?q.context+'\n\n':'';s+=q.phases?.length?'':strings(q.question?.prompt||q.question||q.prompt||q.text||(!q.phase&&q.title));const options=q.phases?.length?null:(q.question?.options||q.options);if(options)s+='\n'+options.map((o,i)=>`${i+1}. ${optionLabel(o,i)}`).join('\n');const figureData=q.question&&typeof q.question==='object'?q.question:q;if(!q.phases?.length&&figureData.table)s+='\n表格：\n'+figureData.table.map(row=>row.join(' | ')).join('\n');if(!q.phases?.length&&figureData.figure)s+='\n图形说明：'+figureData.figure.alt;if(q.scale)s+='\n量表：'+q.scale;if(q.source)s+='\n依据：'+q.source;if(q.type==='multi_choice')s+='\n可多选'+(q.exclusiveOptions?.length?'；没有使用与不愿回答须单独选择。':'。');if(q.answer!==undefined)s+='\n参考答案：'+answerLabel(q);if(q.analysis)s+='\n解析：'+q.analysis;if(q.phases)for(const p of q.phases)s+='\n\n'+({attempt:'初次尝试',support:'帮助线索',check:'新题检查',reflect:'更新决定'}[p.phase])+'\n'+editableText({...p,context:p.context===q.context?'':p.context,phases:null});if(q.help)s+='\n'+q.help.text;if(q.rubric)s+='\n评分说明：'+strings(q.rubric);if(q.dimensions)s+='\n当前设置：'+q.dimensions.map(d=>d.label+'：'+d.options.find(o=>o[0]===q.currentSettings[d.id])?.[1]).join('；');return s;}
function badge(key){const status=shared.edits[key]?.status||'pending';return el('span',({pending:'待确认',approved:'已确认',needs_changes:'需修改'})[status],'badge '+status);}
function editor(parent,key,original){const saved=shared.edits[key];const sharedView=el('div');parent.append(sharedView);const showSaved=s=>{sharedView.replaceChildren();if(s){sharedView.append(el('h4','共同修订稿'),el('div',s.text,'shared-copy'),el('p',s.editor+' · '+new Date(s.at).toLocaleString('zh-CN'),'small'));if(s.note)sharedView.append(el('p','审阅意见：'+s.note));}};showSaved(saved);const details=el('details');details.append(el('summary','修改内容或填写审阅意见'));const form=el('form',undefined,'edit-form'),text=el('textarea'),note=el('textarea'),select=el('select');form.dataset.editKey=key;
const who=el('input'),nameLabel=el('label','本条审阅人姓名');who.dataset.reviewer='';who.maxLength=80;who.required=true;who.autocomplete='name';who.value=$('#reviewer').value;who.placeholder='填写一次，全页通用';nameLabel.className='review-name';nameLabel.append(who);form.append(nameLabel);
text.rows=9;text.value=drafts.get(key)?.text??saved?.text??original;note.rows=2;note.maxLength=3000;note.value=drafts.get(key)?.note??saved?.note??'';[['pending','继续讨论'],['approved','本条确认可用'],['needs_changes','本条需要修改']].forEach(([v,t])=>{const o=el('option',t);o.value=v;select.append(o);});select.value=drafts.get(key)?.status??saved?.status??'pending';for(const [label,node]of [['修订内容',text],['审阅意见',note],['本条结论',select]]){const l=el('label',label);l.append(node);form.append(l);}const row=el('div',undefined,'save-row'),save=el('button','保存到共享审阅','primary'),message=el('span',undefined,'save-state');message.setAttribute('role','status');row.append(save,message);form.append(row);let revision=saved?.revision||0;let baseline=saved;const cache=()=>{if(text.value===(baseline?.text??original)&&note.value===(baseline?.note??'')&&select.value===(baseline?.status??'pending'))drafts.delete(key);else drafts.set(key,{text:text.value,note:note.value,status:select.value});};text.oninput=note.oninput=cache;select.onchange=cache;form.onsubmit=async event=>{event.preventDefault();if(save.disabled)return;cache();for(const field of [save,text,note,select,who])field.disabled=true;save.textContent='正在保存…';announce(message,'正在提交本条修订…','pending');try{shared=await api('teacher-review',{key,text:text.value,note:note.value,status:select.value,editor:who.value.trim(),catalogDigest:catalog.sourceDigest,revision});epoch++;baseline=shared.edits[key];revision=baseline.revision;drafts.delete(key);showSaved(shared.edits[key]);receipt(message,'本条修订已保存 · '+baseline.editor+' · '+savedTime(baseline.at));parent.closest('.review-item')?.querySelector('.badge')?.replaceWith(badge(key));renderSignatures();}catch(e){announce(message,e.message,'error');if(e.status===409){let fresh;try{fresh=await api('teacher-review');}catch(failure){announce(message,failure.message,'error');return;}const latest=fresh.edits[key];if(latest){let conflict=form.querySelector('.shared-conflict');if(!conflict){conflict=el('div',undefined,'shared-conflict');form.prepend(conflict);}conflict.replaceChildren(el('strong','另一位教师的最新内容'),el('div',latest.text,'shared-copy'),el('p',latest.editor+' · '+(latest.note||'未附意见')));const merge=el('button','我已核对，将当前编辑作为合并结果');merge.type='button';merge.onclick=()=>{shared=fresh;baseline=latest;revision=latest.revision;conflict.remove();message.textContent='请合并后再次点击保存。';};conflict.append(merge);}}}finally{for(const field of [save,text,note,select,who])field.disabled=false;save.textContent='保存到共享审阅';}};details.append(form);parent.append(details);}
function overview(){const o=catalog.overview,s=el('section',undefined,'review-section');s.id='overview';s.append(el('h2','实验流程概览'),el('p',o.introduction));const grid=el('div',undefined,'review-grid');o.arms.forEach(a=>{const x=el('article');x.append(el('h3',a[0]),el('p',a[1]));grid.append(x);});s.append(grid);if(o.contributions){s.append(el('h3','要检验的设计贡献'));o.contributions.forEach(x=>s.append(el('p',x)));}if(o.reviewDesign){s.append(el('h3','关联回顾怎样呈现'));table(s,['环节','设计'],o.reviewDesign);}table(s,['研究问题','核心问题','比较','关注结果'],o.questions);const flow=el('ol',undefined,'flowline');o.schedule.forEach(x=>{const li=el('li');li.append(el('strong',x[0]),el('p',x[1]));if(x[2])li.append(el('p','时间预算：'+x[2]));flow.append(li);});s.append(el('h3','参与者依次经历什么'),flow);table(s,['测量内容','时间','计分与方法','用途'],o.outcomes);s.append(el('h3','六项主动帮助设计'));const dims=el('ul');o.dimensions.forEach(x=>dims.append(el('li',x)));s.append(dims,el('h3','研究与分析安排'));const list=el('ul');o.methods.forEach(t=>list.append(el('li',t)));s.append(list);if(o.questionnaireMap){s.append(el('h3','问卷与研究用途'));table(s,['时间','内容','用途'],o.questionnaireMap);}if(o.measurementSeparation){s.append(el('h3','每类测量各自回答什么'));table(s,['测量','时间与数量','测什么','如何解释'],o.measurementSeparation);}if(o.itemBlueprint){const blueprint=el('details');blueprint.append(el('summary','前后测逐题对应与预试重点'));table(blueprint,['题位','目标','X卷任务','Y卷任务','核对重点'],o.itemBlueprint);s.append(blueprint);}if(o.teacherDecisions){s.append(el('h3','请教师确认的七件事'));table(s,['决定','需要确定的内容'],o.teacherDecisions);}if(o.timingNote)s.append(el('p',o.timingNote));if(o.sources){const source=el('details');source.append(el('summary','研究与测量依据'));o.sources.forEach(x=>{const p=el('p'),a=el('a',x.title);a.href=x.url;a.target='_blank';a.rel='noopener';p.append(a);source.append(p);});s.append(source);}editor(s,'overview',[o.introduction,...(o.contributions||[]),...(o.reviewDesign||[]).map(strings),...(o.questionnaireMap||[]).map(strings),...(o.measurementSeparation||[]).map(strings),...(o.itemBlueprint||[]).map(strings),...(o.teacherDecisions||[]).map(strings),...o.arms.map(strings),...o.questions.map(strings),...o.schedule.map(strings),...o.outcomes.map(strings),...o.methods].join('\n\n'));return s;}
function reviewNumber(section,index){
  const prefix={'form-x':'X','form-y':'Y',formative:'形成 ',retention:'保持 ',transfer:'迁移 ','support-checks':'支架 ','targeted-checks':'错题检查 ',regulation:'调节 ','baseline-survey':'B','final-survey':'P','followup-survey':'F'}[section];
  if(section==='followup-survey'&&index>=3)return ['F04①','F04②','F05','F06'][index-3];
  return prefix===undefined?String(index+1):prefix+String(index+1).padStart(2,'0');
}
function render(){const content=$('#content'),nav=$('#review-nav');content.replaceChildren();nav.replaceChildren();const add=(id,title)=>{const a=el('a',title);a.href='#'+id;nav.append(a);};add('signatures','提交总体意见');add('review-history','历史建议与修订');add('overview','实验流程与研究指标');content.append(overview());for(const section of catalog.sections){const s=el('section',undefined,'review-section');s.id='section-'+section.id;s.dataset.section=section.id;s.append(el('h2',section.title),el('p',section.time+' · '+section.items.length+' 条','section-meta'));if(section.note)s.append(el('p',section.note,'small'));section.items.forEach((q,i)=>{const key=section.id+':'+q.id,d=el('details',undefined,'review-item');d.dataset.key=key;d.dataset.group=q.reviewGroup||'A B C';d.dataset.search=[q.text,q.question,q.prompt,q.title,q.analysis,q.reviewChapter,q.reviewKnowledge].map(strings).join(' ');const summary=el('summary');summary.append(el('span',reviewNumber(section.id,i),'item-number'),el('span',strings(q.title||q.text||q.question?.prompt||q.question||q.prompt||'审核条目'),'item-summary'),badge(key));if(q.reviewChapter)summary.append(el('small',q.reviewChapter+' · '+q.reviewKnowledge,'item-coverage'));d.append(summary);d.addEventListener('toggle',()=>{if(!d.open||d.dataset.loaded)return;d.dataset.loaded='1';const body=el('div',undefined,'item-body');body.append(el('p','适用：'+d.dataset.group+' 组 · '+(q.reviewTime||section.time),'small'));if(section.id.endsWith('survey'))body.append(el('p','这一题了解什么：'+q.reviewPurpose,'small'));question(body,q);editor(body,key,editableText(q));d.append(body);math(body);});s.append(d);});content.append(s);add(s.id,section.title);}renderSignatures();filter();math(content);}
function filter(){const term=$('#search').value.trim(),arm=$('#arm').value;for(const d of document.querySelectorAll('.review-item'))d.hidden=Boolean((arm&&!d.dataset.group.split(' ').includes(arm))||(term&&!d.dataset.search.includes(term)));for(const s of document.querySelectorAll('[data-section]'))s.hidden=![...s.querySelectorAll('.review-item')].some(d=>!d.hidden);}
async function downloadSignature(s){const data=await api('teacher-review/signature?id='+encodeURIComponent(s.id));const paper=el('main');paper.append(el('h1','教师签名与审阅内容'),el('p','教师：'+data.editor+' · '+new Date(data.at).toLocaleString('zh-CN')),el('p',data.decision==='approved'?'确认可用于预试':'提出修改建议'));if(data.note)paper.append(el('p',data.note));const snap=data.snapshot;paper.append(el('h2','实验流程概览'),el('p',snap.edits.overview?.text||[snap.overview.introduction,...snap.overview.questions.map(strings),...snap.overview.schedule.map(strings),...snap.overview.outcomes.map(strings),...snap.overview.methods].join('\n\n')));for(const sec of snap.sections){paper.append(el('h2',sec.title),el('p',sec.time));for(const [i,q]of sec.items.entries()){const item=el('section');item.append(el('h3','第 '+(i+1)+' 条'));question(item,q);const edit=snap.edits[sec.id+':'+q.id];if(edit)item.append(el('h4','共同修订稿'),el('p',edit.text),el('p','审阅意见：'+edit.note));paper.append(item);}}math(paper);for(const img of paper.querySelectorAll('img'))img.src=new URL(img.getAttribute('src'),location.href).href;const html='<!doctype html><html lang=zh-CN><meta charset=utf-8><title>教师签名与审阅内容</title><link rel=stylesheet href='+new URL(base+'/lib/katex.min.css',location.href).href+'><style>body{max-width:900px;margin:40px auto;font:17px/1.7 sans-serif;padding:20px;color:#182433}p{white-space:pre-wrap}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:8px}img{max-width:100%}h2{border-top:1px solid #ddd;padding-top:24px}section{break-inside:avoid}</style>'+paper.outerHTML+'</html>';const blob=new Blob([html],{type:'text/html;charset=utf-8'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='教师审阅签名与内容.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
const signForm=$('#sign-form');
const signDraftKey='teacher-review-sign-draft:'+base;
const dateFormatter=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
const savedTime=at=>dateFormatter.format(new Date(at));
const editStatus={pending:'继续讨论',approved:'本条确认可用',needs_changes:'本条需要修改'};
let lastHistoryMark=null,olderRecords=[],olderCursor=null,historyGeneration=0,previousHead,signPending=false;
let submission=null,epoch=0,loadingOlder=false,lastReadHistory;

function setName(value){
  for(const node of document.querySelectorAll('[data-reviewer]'))if(node.value!==value)node.value=value;
  try{localStorage.setItem('teacher-reviewer-name',value);}catch{}
}
function announce(node,text,tone){node.dataset.tone=tone;node.replaceChildren(document.createTextNode(text));}
function receipt(node,text){
  announce(node,text,'success');
  const link=el('a','查看历史记录');link.href='#review-history';node.append(link);
}
function refreshSubmitLabel(){
  signForm.querySelector('[type=submit]').textContent=signPending?'正在提交…':signForm.elements.decision.value==='approved'?'签名并确认材料':'签名并提交建议';
}
function storeDraft(){
  const f=signForm.elements;
  try{sessionStorage.setItem(signDraftKey,JSON.stringify({note:f.note.value,decision:f.decision.value,signature:f.signature.value,confirmed:f.confirmed.checked,submission}));}catch{}
}
function restoreForm(){
  let draft={},name='';
  try{draft=JSON.parse(sessionStorage.getItem(signDraftKey)||'{}')||{};name=localStorage.getItem('teacher-reviewer-name')||'';}catch{}
  setName(draft.signature??name);
  signForm.elements.note.value=draft.note||'';
  signForm.elements.decision.value=draft.decision==='approved'?'approved':'changes_requested';
  signForm.elements.confirmed.checked=draft.confirmed===true;
  submission=draft.submission||null;
  refreshSubmitLabel();
}
function newRequestId(){
  if(window.crypto.randomUUID)return window.crypto.randomUUID();
  const bytes=window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=[...bytes].map(v=>v.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
const historyKey=r=>r.id||r.key+':'+r.at+':'+r.after?.revision;
function reviewItemName(entry){
  if(entry.key==='overview')return '实验流程概览';
  for(const section of catalog.sections){
    const index=section.items.findIndex(q=>section.id+':'+q.id===entry.key);
    if(index>=0)return section.title+' · 第 '+(index+1)+' 条';
  }
  return entry.after?.text?.split('\n')[0]?.slice(0,70)||'以往材料条目';
}
function historyCard(record,opened){
  const s=record.value,signed=record.signed,card=el('article',undefined,'history-record');
  card.dataset.record=record.id;
  const title=signed?(s.decision==='approved'?'确认材料可用于预试':'总体修改建议'):reviewItemName(s);
  card.append(el('h3',title));
  const meta=el('p');meta.append(el('strong',s.editor+' · '));
  const time=el('time',savedTime(s.at));time.dateTime=s.at;meta.append(time);card.append(meta);
  const note=signed?s.note:s.after.note;
  if(note)card.append(el('p',note,'history-note'));
  if(signed){
    card.append(el('p',s.current?'签名对应当前材料':'签名后材料已更新','small'));
    const download=el('button','下载本次签名与审阅内容');download.type='button';
    download.onclick=async()=>{download.disabled=true;try{await downloadSignature(s);}catch(e){announce($('#history-status'),e.message,'error');}finally{download.disabled=false;}};
    card.append(download);
  }else{
    card.append(el('p',editStatus[s.after.status]||'已修订','small'));
    const detail=el('details');detail.open=opened.has(record.id);
    detail.append(el('summary','查看本次保存的修订稿'),el('div',s.after.text,'shared-copy'));
    card.append(detail);
  }
  return card;
}
function renderSignatures(source=shared){
  lastReadHistory=source;
  const head=source.history[0];
  const headKey=head?historyKey(head):'';
  if(previousHead!==headKey){olderRecords=[];olderCursor=source.historyCursor??null;previousHead=headKey;historyGeneration++;}
  const entries=new Map();
  for(const s of source.signatures)entries.set('s:'+s.id,{value:s,id:'s:'+s.id,signed:true});
  for(const h of [...source.history,...olderRecords]){
    const id='e:'+historyKey(h);entries.set(id,{value:h,id,signed:false});
  }
  const list=[...entries.values()].sort((a,b)=>b.value.at.localeCompare(a.value.at));
  const mark=JSON.stringify(list.map(r=>[r.id,r.value.current]));
  const root=$('#signature-list');$('#older-history').hidden=!olderCursor;
  if(mark===lastHistoryMark)return;
  lastHistoryMark=mark;
  const opened=new Set([...root.querySelectorAll('details[open]')].map(d=>d.closest('article').dataset.record));
  root.replaceChildren(...list.map(r=>historyCard(r,opened)));
  if(!list.length)root.append(el('p','还没有已保存的审阅记录。提交后，这里会显示姓名、时间和意见。','history-empty'));
}
function applyRead(next){
  renderSignatures(next);
  if(next.digest===shared.digest){shared=next;$('#sync-status').textContent='共享审阅已连接';return;}
  const banner=$('#sync-status');banner.replaceChildren(el('span','共同修订稿已更新 '));
  const read=el('button','读取最新内容');read.type='button';
  read.onclick=async()=>{
    if(drafts.size){announce(banner,'请先保存正在编辑的条目。若有冲突，可在条目内合并。','pending');return;}
    try{shared=await api('teacher-review');epoch++;render();banner.textContent='已读取最新内容';}catch(e){announce(banner,e.message,'error');}
  };
  banner.append(read);
}
async function readHistory(manual){
  const started=epoch;
  try{
    const next=await api('teacher-review');if(started!==epoch)return;
    applyRead(next);
    if(manual)announce($('#history-status'),'已读取服务器上的最新记录。','success');
  }catch(e){
    if(manual)announce($('#history-status'),'读取失败，可再次刷新。'+e.message,'error');
    else $('#sync-status').textContent='连接暂时中断，当前编辑仍保留。';
  }
}
$('#refresh-history').onclick=()=>readHistory(true);
$('#older-history').onclick=async()=>{
  if(!olderCursor||loadingOlder)return;
  const generation=historyGeneration,b=$('#older-history');loadingOlder=true;b.disabled=true;
  try{
    const page=await api('teacher-review',{action:'read_history',before:olderCursor});
    if(generation===historyGeneration){olderRecords.push(...page.history);olderCursor=page.historyCursor;renderSignatures(lastReadHistory);}
  }catch(e){announce($('#history-status'),e.message,'error');}finally{b.disabled=false;loadingOlder=false;}
};
restoreForm();
document.addEventListener('input',e=>{if(e.target.matches('[data-reviewer]')){setName(e.target.value);storeDraft();}});
signForm.oninput=()=>{storeDraft();refreshSubmitLabel();};
$('#arm').onchange=$('#search').oninput=filter;
signForm.onsubmit=async e=>{
  e.preventDefault();if(signPending||!shared)return;
  const f=signForm.elements,status=$('#sign-status'),button=signForm.querySelector('[type=submit]');
  if(drafts.size){
    announce(status,'还有逐条修订尚未保存，请先核对。','error');
    const firstKey=drafts.keys().next().value,target=[...document.querySelectorAll('form[data-edit-key]')].find(node=>node.dataset.editKey===firstKey);
    if(target){const go=el('button','返回待保存的条目');go.type='button';go.onclick=()=>{for(let n=target;n;n=n.parentElement)if(n.tagName==='DETAILS')n.open=true;target.scrollIntoView({block:'center'});};status.append(go);}
    return;
  }
  const name=f.signature.value.trim();
  if(!name){announce(status,'请在上方签名框填写姓名。','error');f.signature.focus();return;}
  setName(name);
  const input={action:'sign',editor:name,signature:name,confirmed:f.confirmed.checked,decision:f.decision.value,note:f.note.value.trim(),digest:shared.digest};
  const contentKey=JSON.stringify(input);
  if(submission?.contentKey!==contentKey)submission={contentKey,id:newRequestId()};
  input.requestId=submission.id;storeDraft();
  signPending=true;button.disabled=true;refreshSubmitLabel();
  for(const field of [f.signature,f.confirmed,f.decision,f.note])field.disabled=true;
  announce(status,'正在保存到共享审阅…','pending');
  try{
    const next=await api('teacher-review',input),saved=next.signatures.find(s=>s.id===input.requestId);
    if(!saved)throw new Error('未取得提交回执，请刷新历史记录核对。');
    shared=next;epoch++;renderSignatures();
    receipt(status,'已收到'+(saved.decision==='approved'?'签名确认':'修改建议')+' · '+saved.editor+' · '+savedTime(saved.at)+'（北京时间）');
    f.note.value='';f.confirmed.checked=false;submission=null;
    try{sessionStorage.removeItem(signDraftKey);}catch{}
  }catch(error){
    announce(status,error.message+' 本页保留了你填写的内容。','error');
    if(error.status===409){f.confirmed.checked=false;storeDraft();await readHistory(false);}
  }finally{
    for(const field of [f.signature,f.confirmed,f.decision,f.note])field.disabled=false;
    signPending=false;button.disabled=false;refreshSubmitLabel();
  }
};
function loadReview(){return Promise.all([api('course/flow-test-materials'),api('teacher-review')]).then(([c,s])=>{
  $('#review-access').hidden=true;catalog=c;shared=s;render();
  const prior=submission&&s.signatures.find(r=>r.id===submission.id);
  if(prior){
    const fields=signForm.elements,unchanged=fields.note.value.trim()===prior.note&&fields.signature.value.trim()===prior.editor&&fields.decision.value===prior.decision;
    if(unchanged){fields.note.value='';fields.confirmed.checked=false;}
    submission=null;storeDraft();
    receipt($('#sign-status'),'已收到上次提交 · '+prior.editor+' · '+savedTime(prior.at)+'（北京时间）');
  }
  signForm.querySelector('[type=submit]').disabled=false;
  $('#sync-status').textContent='共享审阅已连接';setInterval(()=>readHistory(false),15000);
}).catch(e=>{if(e.status===403)$('#review-access').hidden=false;announce($('#sync-status'),e.message,'error');announce($('#sign-status'),'未连接到共享审阅。','error');});}
$('#review-access').onsubmit=async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button');
  if(button.disabled)return;
  button.disabled=true;
  reviewCredential=form.elements.credential.value;
  form.reset();
  try{await loadReview();}finally{button.disabled=false;}
};
loadReview();
})();
