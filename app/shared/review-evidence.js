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
  const response={accepted:'我选择接受。',declined:'我选择先自己试。',postponed:'我先加入了待复盘。',paused:'我关闭了本知识点的主动提醒。',disabled:'我关闭了主动提醒。',pending:'这次邀请还在等待我的选择。',no_response:'我没有回应这次邀请。'};
  if(['agent_ask','agent_quiz_review'].includes(round.initiator))steps.push(response[round.response]||'');
  if(round.helpSeenAt)steps.push('随后展开了讲解'+(round.depth?'（'+({L1:'理清思路',L2:'一个线索',L3:'几个小步骤',L4:'带着做下一步',L5:'一个局部例子'}[round.depth]||'帮助内容')+'）':'')+'。');
  else steps.push('这次没有展开讲解。');
  if(round.followups)steps.push('接着又交流了'+round.followups+'次。');
  const check={correct:'后来我独立完成了一道检查，答对了。',incorrect:'后来我独立完成了一道检查，还需要巩固。',skipped:'后来我选择暂不做独立检查。',none:'这次没有接着做独立检查。'};
  const timeline=[];
  const invitation=['agent_ask','agent_quiz_review'].includes(round.initiator);
  timeline.push({title:round.initiator==='learner'?'我主动提问':round.initiator==='agent_cue'?'知点直接提示':'知点先询问',
    text:round.initiator==='learner'?'从当前任务发起讨论':round.initiator==='agent_cue'?(round.helpSeenAt?'提示已显示':'提示已准备'):(round.seen?'邀请出现在学习页':'邀请还未显示'),at:round.at});
  if(invitation||['paused','disabled'].includes(round.response))timeline.push({title:'我的选择',text:{accepted:'接受这次帮助',declined:'先自己尝试',postponed:'加入待复盘',paused:'关闭本知识点的主动提醒',disabled:'关闭主动提醒',pending:'还未选择',no_response:'未回应这次邀请'}[round.response]||'未记录回应'});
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
 function causalStory(round, data, { pointName, dimensions, firstAttempts=[] }){
  const config=configurationAt(round,data.configurationHistory||[]);
  const preference=id=>{
   const value=config?.answers?.[id]?.value;
   const option=dimensions.find(d=>d.id===id)?.options.find(o=>o[0]===value);
   return value==='ask'?'先询问':option?.[1];
  };
  const settings=ids=>ids.map(preference).filter(Boolean).join(' + ');
  const before=Date.parse(round.at);
  const core=round.coreActivity||(data.phases||[]).flatMap(phase=>phase.coreResults||[])
   .filter(record=>record.point===round.scope&&Date.parse(record.at)<=before)
   .sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0];
  const activity=round.errorFocus==='dwell'&&round.sceneType==='slide'?'你在同一页讲义上停留了一段时间':
   round.source==='formative'?'你提交了知识点检测':core?.completed?'你完成了核心互动':
   core&&(core.attempted===true||typeof core.correct==='boolean')?'你在核心互动里提交了一次答案':
   core?'你在核心互动中做了一次观察或比较':({slide:'你在阅读讲义',simulation:'你在动手实验',game:'你在尝试挑战',mindMap:'你在查看关系图',visualization3d:'你在探索空间视角'}[round.sceneType]||'你在进行这节课的学习');
  const signal=({slip:'细节核对线索',concept:'概念核对线索',dwell:'停留线索',review:'检测核对线索',enrichment:'进阶尝试线索'})[round.errorFocus];
  const start=`在「${pointName}」练习中，${activity}${round.initiator==='learner'?'，随后主动向知点提问':signal?'，随后知点识别到'+signal:''}。`;
  const opening=settings(round.initiator==='learner'?['D4']:['D1','D2','D4','D5']);
  const timing=['完成当前小步后','在一次任务操作结束后','提交本次检测后','完成课件操作后','完成任务后','完成一次任务尝试后'].includes(round.trigger?.timing)?round.trigger.timing:'';
  const trigger=round.initiator==='learner'?'这一轮由你发起':round.initiator==='agent_cue'?(round.helpSeenAt?'知点直接显示了提示':'知点准备了一条提示'):
   round.seen?'知点先发来邀请':'知点发起了一次邀请';
  const response=({accepted:'你接受了帮助',declined:'你选择先回题自己试',postponed:'你先加入了待复盘',paused:'你暂停了本知识点的提醒',disabled:'你关闭了主动提醒'})[round.response];
  const accepted=round.initiator==='learner'?null:response;
  const depth={L1:'理清思路',L2:'关键线索',L3:'小步骤引导',L4:'下一小步',L5:'直观例子'}[round.depth];
  const followups=Number.isSafeInteger(round.followups)&&round.followups>0?`又追问了 ${round.followups} 次`:null;
  const support=settings(['D3','D6']);
  const opened=round.helpSeenAt?[support?`讲解按「${support}」安排`:'你看了这次讲解',depth?`看过「${depth}」`:null]:[];
  const middle=[opening?`${round.initiator==='learner'?'当时启用':'按当时的'}「${opening}」`:null,timing+trigger,accepted,...opened,followups].filter(Boolean).join('，')+'。';
  const later=nextFormative(round,data,firstAttempts);
  const outcome={correct:'随后你独立答对了检查小题',incorrect:'随后你做了独立检查，结果仍待核对',skipped:'随后你选择暂缓独立检查'}[round.check]||
   (later?.correct===true?'随后你答对了这节课的一道新检测题':later?.correct===false?'随后的一道新检测题仍需核对':'这次帮助之后暂无独立作答记录');
  return [start,middle,data.finalReview?`${outcome}。`:`${outcome}。接下来的三节课，你想保留还是调整这种帮助方式？`];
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
 return {rounds,summary,isReviewable,configurationAt,episode,nextFormative,causalStory,pointResults};
});
