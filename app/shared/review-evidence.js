(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ReviewEvidence=api;})(typeof window==='undefined'?this:window,function(){
 'use strict';
 function rounds(data){return [...new Map((data.phases||[]).flatMap(p=>p.rounds||[]).map(r=>[r.id,r])).values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));}
 function isReviewable(round){
  return round.initiator==='learner'||Boolean(round.seen||round.helpSeenAt||round.dialogue?.length||round.checkAt
    ||(['accepted','declined','postponed','acknowledged'].includes(round.response)&&round.responseAt));
 }
 function summary(data){const all=rounds(data),invites=all.filter(r=>r.seen&&['agent_ask','agent_quiz_review'].includes(r.initiator));return {visibleInvitations:invites.length,accepted:invites.filter(r=>r.response==='accepted').length,declined:invites.filter(r=>r.response==='declined').length,postponed:invites.filter(r=>r.response==='postponed').length,muted:invites.filter(r=>['paused','disabled'].includes(r.response)).length,contentShown:all.filter(r=>r.helpSeenAt).length,followups:all.reduce((n,r)=>n+(Number(r.followups)||0),0),checks:all.filter(r=>['correct','incorrect'].includes(r.check)).length,correctChecks:all.filter(r=>r.check==='correct').length};}
 function configurationAt(round,history){if(round.profileRevision!=null)return history.find(c=>String(c.revision)===String(round.profileRevision))||null;const at=Date.parse(round.at);if(!Number.isFinite(at))return null;return [...history].filter(c=>Date.parse(c.at)<=at).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0]||null;}
 function episode(round,history){const config=configurationAt(round,history),steps=[];
  if(round.initiator==='learner')steps.push('我主动向知点提问。');
  else if(round.initiator==='agent_cue')steps.push(round.helpSeenAt?'知点直接显示了提示。':'知点准备了提示。');
  else steps.push(round.seen?'知点发来邀请，我在学习页看到了它。':'知点准备了一次帮助邀请。');
  const response={accepted:'我选择接受。',declined:'我选择先不需要。',postponed:'我选择稍后再看。',paused:'我关闭了本知识点的主动提醒。',disabled:'我关闭了主动提醒。',pending:'这次邀请还在等待我的选择。',no_response:'我没有回应这次邀请。'};
  if(['agent_ask','agent_quiz_review'].includes(round.initiator))steps.push(response[round.response]||'');
  if(round.helpSeenAt)steps.push('随后展开了讲解'+(round.depth?'（'+({L1:'理清思路',L2:'一个线索',L3:'几个小步骤',L4:'带着做下一步',L5:'一个局部例子'}[round.depth]||'帮助内容')+'）':'')+'。');
  else steps.push('这次没有展开讲解。');
  if(round.followups)steps.push('接着又交流了'+round.followups+'次。');
  const check={correct:'后来我独立完成了一道检查，答对了。',incorrect:'后来我独立完成了一道检查，还需要巩固。',skipped:'后来我选择暂不做独立检查。',none:'这次没有接着做独立检查。'};
  const timeline=[];
  const invitation=['agent_ask','agent_quiz_review'].includes(round.initiator);
  timeline.push({title:round.initiator==='learner'?'我主动提问':round.initiator==='agent_cue'?'知点直接提示':'知点先询问',
    text:round.initiator==='learner'?'从当前任务发起讨论':round.initiator==='agent_cue'?(round.helpSeenAt?'提示已显示':'提示已准备'):(round.seen?'邀请出现在学习页':'邀请还未显示'),at:round.at});
  if(invitation||['paused','disabled'].includes(round.response))timeline.push({title:'我的选择',text:{accepted:'接受这次帮助',declined:'先自己尝试',postponed:'暂时收起，稍后再说',paused:'关闭本知识点的主动提醒',disabled:'关闭主动提醒',pending:'还未选择',no_response:'未回应这次邀请'}[round.response]||'未记录回应'});
  if(round.helpSeenAt)timeline.push({title:'打开讲解',text:({L1:'理清思路',L2:'看一个线索',L3:'看几个小步骤',L4:'做下一小步',L5:'对照一个局部例子'}[round.depth]||'阅读本轮帮助')+(round.followups?' · 继续交流 '+round.followups+' 次':''),at:round.helpSeenAt});
  else if(round.response==='accepted')timeline.push({title:'讲解',text:'已接受，还未展开正文'});
  timeline.push({title:'之后的独立检查',text:{correct:'答对了',incorrect:'这次没答对',skipped:'选择暂不检查',none:'没有接着做检查'}[round.check]||'没有接着做检查',tone:round.check==='correct'?'success':round.check==='incorrect'?'retry':'neutral',at:round.checkAt});
  return {id:round.id,configuration:config,steps:steps.filter(Boolean),timeline,ending:check[round.check]||check.none,factIds:{help:round.id,configuration:config?.revision??null,check:round.check&&round.check!=='none'?round.id:null}};
 }
 // Associate only a later first attempt at this point, before its next help episode.
 function nextFormative(round, data, firstAttempts){
  const times=[round.at,round.responseAt,round.helpSeenAt,round.checkAt,...(round.dialogue||[]).map(m=>m.at),...(round.actions||[]).map(a=>a.at)].map(Date.parse).filter(Number.isFinite);
  const after = Math.max(...times);
  if(!Number.isFinite(after))return null;
  const others = rounds(data).filter(r=>r.scope===round.scope && r.id!==round.id);
  if(others.some(r=>r.at===round.at))return null;
  const next = others.find(r=>Date.parse(r.at)>Date.parse(round.at));
  const until = next ? Date.parse(next.at) : Infinity;
  return [...firstAttempts].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).find(r=>r && r.unitId===round.scope+'-formative'
    && Date.parse(r.at)>after && Date.parse(r.at)<until) || null;
 }
 function pointResults(data,pointIds,questionsByPoint={}){
  const all=rounds(data);
  return pointIds.map(id=>{
   const raw=(data.results||[]).filter(r=>r.unitId===id+'-formative').sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
   const earliest = new Map();
   for (const row of raw) if (!earliest.has(row.questionId)) earliest.set(row.questionId, row);
   const ids = questionsByPoint[id] || [];
   const slots = ids.map(questionId => earliest.get(questionId) || null);
   const first = ids.length ? slots.filter(Boolean) : [...earliest.values()];

   const checks=all.filter(r=>r.scope===id&&['correct','incorrect'].includes(r.check));
   return {id,first,slots,answered:first.length,correct:first.filter(r=>r.correct===true).length,checks:checks.length,correctChecks:checks.filter(r=>r.check==='correct').length};
  });
 }
 return {rounds,summary,isReviewable,configurationAt,episode,nextFormative,pointResults};
});
