(function () {
  'use strict';
  const stageNames = {baseline:'学习前问卷',final:'当天体验问卷',followup:'随访问卷',pre:'前测',post:'后测',formative:'形成测',retention:'保持测',transfer:'近迁移'};
  const quizStates = {pending_review:'待评分',grading_unavailable:'待人工复核',correct:'答对',incorrect:'答错',partial:'部分得分'};
  const optionNames = {__unknown__:'我不会',__skip__:'暂不作答'};
  const cycleEnd = {evidence_resolved:'系统根据后续作答撤回邀请',student_declined:'学生选择先自己试',
    inquiry_postponed:'学生选择稍后再看',student_closed:'学生结束本轮帮助',student_stop:'学生选择停止帮助',
    independent_check_finished:'独立检查已结束',scene_changed:'学习情境已切换',configuration_changed:'帮助设置已更改',
    student_or_protocol_disabled:'已停用这项帮助',student_revised_need:'学生更新了求助需求',study_withdrawn:'参与者退出研究'};
  function el(tag, value) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    return node;
  }
  function parse(value) {
    if (value && typeof value === 'object') return value;
    try { return JSON.parse(value) || {}; } catch { return {}; }
  }
  function time(value) {
    const date = new Date(value);
    return value && Number.isFinite(date.valueOf()) ? date.toLocaleString('zh-CN', {hour12:false}) : '—';
  }
  function section(host, title, headers, rows, empty) {
    const group = el('details');
    group.append(el('summary',title+'（'+rows.length+'）'));
    host.append(group);
    if (!rows.length) { group.append(el('p', empty)); return; }
    // Mount rows as the reviewer opens a section; long event histories stay browsable.
    group.addEventListener('toggle', function mount() {
      if (!group.open) return;
      group.removeEventListener('toggle',mount);
      const wrap = el('div'), table = el('table'), head = el('thead'), labels = el('tr'), body = el('tbody');
      wrap.className = 'table-wrap';
      for (const label of headers) {const th=el('th',label);th.scope='col';labels.append(th);}
      head.append(labels); table.append(head, body); wrap.append(table); group.append(wrap);
      const more=el('button','再显示 30 条');more.type='button';more.className='btn btn-outline btn-sm';
      group.append(more);
      let offset=0;
      function page() {
        for (const values of rows.slice(offset,offset+30)) {
          const tr=el('tr');
          for (const value of values) tr.append(el('td',value ?? '—'));
          body.append(tr);
        }
        offset+=30;
        more.hidden=offset>=rows.length;
      }
      more.onclick=page;page();
    });
  }
  function surveyResponse(item,v) {
    if (v==null) return '本题无作答记录';
    if (Array.isArray(v)) return v.map(x=>surveyResponse(item,x)).join('、');
    if (v==='unknown') return item?.notApplicableValue==='unknown' ? (item.notApplicableLabel||'无法判断') : '无法判断';
    if (v==='na') return item?.notApplicableLabel || '不适用';
    if (Number.isInteger(v)) {
      const label=(item?.options || item?.responseLabels || [])[v-1];
      if (label) return typeof label==='object' ? label.label : label;
      return String(v);
    }
    return String(v);
  }
  function mathItems(math) {
    const all=[...Object.values(math?.forms||{}).flat(),...(math?.delayed?.retention||[]),...(math?.delayed?.transfer||[]),
      ...(math?.formative||[]).flatMap(unit=>unit.items||[])];
    return new Map(all.map(q=>[q.id,q]));
  }
  function quizResponse(q,row) {
    const value=row.response;
    if (value==null || value==='') return '空白';
    if (q?.type==='short' || !q?.options?.length) return optionNames[value]||value;
    return q.options.find(option=>String(option.value)===String(value))?.label||optionNames[value]||value;
  }
  const lessons = [
    ['GH-01-K01','输入与函数规则'],['GH-01-K02','坐标与图像'],['GH-01-K03','变化方向与反例'],
    ['GH-02-K01','附近趋势与点值'],['GH-02-K02','左右极限'],['GH-02-K03','连续']
  ];
  const supportPurpose = {difficulty_support:'困难支持',reflection_opportunity:'探索反思',enrichment_opportunity:'挑战拓展'};
  const candidatePurpose = {task_difficulty:'任务困难',exploration_reflection:'探索反思',mastery_enrichment:'挑战拓展',formative_outcome:'形成测结果',quiet_dwell:'停留与当前学习线索',repeated_parameter:'重复操作',quiz_review:'错题讨论'};
  const courseAction = {'calculate-example':'示例计算','show-comparison':'对照演示'};
  const coreEvents = {courseware_prediction_made:'提交预测',courseware_observable_evidence_captured:'记录比较证据',courseware_exploration_observed:'完成观察比较',courseware_attempt_submitted:'提交互动观测与判断',courseware_challenge_result:'提交任务核验',courseware_scene_completed:'完成核心互动场景',core_extension_submitted:'提交选做挑战',core_lecture_acceleration:'选择快速挑战'};
  const tableNames = {
    quiz_results:'数学作答',events:'页面与学习事件',snapshots:'学习进度快照',learning_notes:'学习笔记',
    learning_assistant_messages:'知点对话内容',learning_assistant_conversations:'对话会话',learner_preferences:'当前帮助设置',
    learner_preference_history:'设置修改历史',learner_support_cycles:'求助与支架轮次',learner_support_rounds:'每轮支架的内容与回应',
    interaction_evidence_snapshots:'交互证据快照',experiment_assignments:'分组记录',proactive_participation:'主动帮助参与信息',
    proactive_decisions:'介入与静默判断',proactive_interventions:'发出帮助与回应',proactive_policy_state:'帮助策略状态',
    proactive_outcome_sessions:'后续任务轮次',proactive_outcome_attempts:'后续任务作答',learning_state_versions:'学习记录代次',
    learning_assistant_daily_usage:'模型调用量',feedback:'参与者反馈',agent_decisions:'助手决策',grading_regrade_audits:'重新评分历史',
    learner_entry:'学习入口记录',agent_tasks:'助手任务',agent_permissions:'助手权限',agent_memory:'助手记忆',agent_action_receipts:'助手操作回执',
    study_workbench_sessions:'工作区会话',study_workbench_events:'工作区事件',study_workbench_process:'工作区进程',
    system_announcement_reads:'公告阅读',three_arm_records:'三组实验过程与作答',regulation_transfer_sessions:'调节任务作答与操作',
    regulation_transfer_ratings:'调节任务独立评分',regulation_transfer_final_scores:'调节任务终评分',
    three_arm_scenario_ratings:'配置情境独立评分',three_arm_scenario_final_scores:'配置情境终评分',
    three_arm_math_ratings:'数学简答独立评分',three_arm_math_final_scores:'数学简答终评分',
    pilot_events:'历史预试事件',pilot_opportunities:'历史预试介入机会',pilot_answers:'历史预试作答',pilot_annotations:'历史预试标注'
  };
  const fields = {id:'记录编号',user_id:'轮次用户编号',run_id:'实验轮次',created_at:'记录时间',updated_at:'更新时间',
    unit_id:'知识点或测验',chapter_id:'章节编号',scope:'知识点',role:'发言方',content:'内容',message:'信息',document:'记录内容',
    payload:'事件内容',payload_json:'过程记录',data:'数据',type:'类型',status:'状态',kind:'类别',slot:'环节',answers:'逐题回答',
    response:'回答',responses:'作答与理由',stage:'阶段',phase:'环节',eventType:'事件名称',score:'得分',rater:'评分人',
    session:'场次',arm:'组别',participant:'参与编号',source:'来源',cohort:'人员类别',createdAt:'创建时间',at:'时间'};
  const sharedTables=new Set(['study_workbench_protocols','proactive_protocol_snapshots','proactive_experiment_runtime','proactive_experiment_runtime_events']);
  const recordKinds={phase_opened:'打开学习阶段',phase_completed:'完成学习阶段',phase_effort:'阶段心理努力',point_opened:'进入知识点',
    final_review:'提交最终回顾',review:'提交中段回顾',review_opened:'打开中段回顾',final_review_opened:'打开最终回顾',
    configuration_judgment:'配置情境判断',function_orientation:'操作核对',experience_probe:'帮助体验',review_attention:'回顾填写进度',withdrawal:'退出研究'};
  function disclosure(title,fill) {
    const group=el('details');group.append(el('summary',title));
    group.addEventListener('toggle',function mount(){
      if(!group.open)return;group.removeEventListener('toggle',mount);fill(group);
    });
    return group;
  }
  function paged(host,values,draw) {
    const items=el('div'),more=el('button','再显示 20 项');more.className='btn btn-outline btn-sm';more.type='button';
    host.append(items,more);let count=0;
    function page(){for(const value of values.slice(count,count+20))items.append(draw(value));count+=20;more.hidden=count>=values.length;}
    more.onclick=page;page();
  }
  function valueView(label,value) {
    if(typeof value==='string' && /^[{[]/.test(value)){
      try{value=JSON.parse(value);}catch{/* Keep recorded free text verbatim. */}
    }
    if(value!==null && typeof value==='object'){
      const entries=Object.entries(value);
      return disclosure(label+'（'+entries.length+' 项）',body=>paged(body,entries,([k,v])=>valueView(Array.isArray(value)?'第 '+(Number(k)+1)+' 项':fields[k]||k,v)));
    }
    const line=el('div');line.className='record-field';
    line.append(el('b',label),el('span',value===null?'未记录':value===''?'空白':String(value)));return line;
  }
  function fullRecord(host,packet) {
    const button=disclosure('全部个人记录 · 分表查看',body=>{
      const categories=[['登记与归类',[packet.member]],['本轮设置与进度',packet.run?[packet.run]:[]],
        ['历史预试登记',packet.enrollment?[packet.enrollment]:[]],['同意核验回执',packet.consent||[]],
        ...Object.entries(packet.tables||{}).filter(([k])=>!sharedTables.has(k)).map(([k,v])=>[tableNames[k]||k,v])];
      for(const [title,data] of categories){
        if(!data.length)continue;
        body.append(disclosure(title+'（'+data.length+' 条）',part=>paged(part,data.map((v,i)=>[v,i]),([v,i])=>{
          const stamp=v.created_at||v.at||v.updated_at;
          return disclosure('记录 '+(i+1)+(stamp?' · '+time(stamp):''),line=>{
            for(const [k,val] of Object.entries(v))line.append(valueView(fields[k]||k,val));
          });
        })));
      }
      const empty=Object.entries(packet.tables||{}).filter(([k,v])=>!sharedTables.has(k)&&!v.length).map(([k])=>tableNames[k]||k);
      if(empty.length)body.append(el('p','本轮暂无记录：'+empty.join('、')));
      if(packet.unavailableTables?.length)body.append(el('p','本库未提供：'+packet.unavailableTables.map(k=>tableNames[k]||k).join('、')));
    });
    button.className='record-tree';host.append(button);
  }
  function visibilityLabel(evidence) {
    if(evidence?.status==='exact')return evidence.count+' 次';
    if(evidence?.status==='at_least')return '至少 '+evidence.count+' 次';
    return '无法核对';
  }
  function modelRequests(events,tables,generation=null) {
    const delivery=window.ModelDeliveryMetrics,receipts=new Map(),seen=new Set(),requests=[];
    const inGeneration=value=>generation==null||(value??1)===generation;
    for(const row of tables.learning_assistant_messages||[]){
      const context=parse(row.context_json||row.context);
      if(row.role==='assistant'&&inGeneration(row.learning_generation)&&context.requestId)receipts.set(context.requestId,{provider:row.provider,modelAudit:context.modelAudit});
    }
    for(const {row,payload:p} of events){
      if(p.eventType!=='assistant_request_finished'||!inGeneration(row.learning_generation))continue;
      const data=p.data||{},key=data.requestId?'dialogue:'+data.requestId:null;
      if(key&&seen.has(key))continue;if(key)seen.add(key);
      requests.push({...data,deliveryKind:delivery?.classify(data,receipts.get(data.requestId))||'unknown',generation:row.learning_generation??null,at:row.created_at,unit:p.unitId,kind:'对话'});
    }
    for(const row of tables.learner_support_rounds||[]){
      const d=parse(row.document),a=d.content?.audit;if(!a||!inGeneration(d.generation))continue;
      const key=d.id?'round:'+d.id:row.id?'round:'+row.id:null;if(key&&seen.has(key))continue;if(key)seen.add(key);
      const data=delivery?.fromSupportAudit(a)||{status:a.fallback?'fallback':'completed',reportedModel:a.model?.reportedModel||'',totalMs:a.latencyMs};
      requests.push({...data,deliveryKind:delivery?.classify(data)||'unknown',generation:d.generation??null,at:d.offeredAt,unit:d.scope,kind:'结构化帮助'});
    }
    return requests.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  }
  function overview(host,packet,records,events,interventions) {
    const t=packet.tables||{},answers=t.quiz_results||[];
    const course=packet.courseEvidence;
    const metric=el('div');metric.className='run-summary-grid';
    const surveyCount=records.filter(r=>r.kind==='survey').length;
    const requests=modelRequests(events,t,course?.generation);
    const counts=Object.fromEntries((window.ModelDeliveryMetrics?.fields||[]).map(key=>[key,requests.filter(r=>r.deliveryKind===key).length]));
    for(const [label,value] of [['已交实验问卷',t.three_arm_records?surveyCount+' 份':'无法核对'],
      ['数学作答记录',t.quiz_results?answers.length+' 条':'无法核对'],
      ['本轮六节课可见帮助',visibilityLabel(course?.visibility)],
      ['知点对话消息',t.learning_assistant_messages?t.learning_assistant_messages.length+' 条':'无法核对'],
      ['真实模型回复',requests.length?(counts.liveCompleted??0)+' / '+requests.length:'尚无记录'],
      ['课程校验 / 备用提示',requests.length?(counts.courseGuard??0)+' / '+(counts.fallback??0)+' 次':'尚无记录']]){
      const tile=el('div');tile.append(el('span',label),el('strong',value));metric.append(tile);
    }
    host.append(metric);
    const byPoint=new Map(lessons.map(([key])=>[key,{attempts:new Set(),coreAttempts:new Set(),coreCorrect:null,originalEvents:[],extensions:[],evidence:course?.lessons[key]}]));
    const point=id=>byPoint.get(String(id||'').replace(/-formative$/,''));
    for(const r of answers){
      const node=point(r.unit_id),generation=r.learning_generation??1;
      if(node&&generation===course?.generation&&r.phase==='formative'&&r.question_id)node.attempts.add(r.question_id);
    }
    const coreContract=window.CoreLearningTask;
    for(const {row,payload} of events){
      const d=payload.data||{},pointId=String(payload.unitId||d.unitId||d.pointId||d.knowledge_point_id||'').replace(/-formative$/,''),node=point(pointId);
      if(!node||(row.learning_generation??1)!==course?.generation)continue;
      if(payload.eventType==='courseware_challenge_result'&&d.evidence_scope==='core_task_v1'&&d.attempt_id){node.coreAttempts.add(d.attempt_id);node.coreCorrect=d.is_correct;}
      if(coreContract?.verifyOriginalEvent?.(pointId,d,payload.eventType)){
        node.originalEvents.push({eventType:payload.eventType,data:d,at:row.created_at});
      }else if(['openmaic-core-v2','openmaic-core-v1'].includes(d.core_scene_version)&&['courseware_attempt_submitted','courseware_challenge_result','courseware_scene_completed'].includes(payload.eventType)&&d.attempt_id){
        node.coreAttempts.add(d.attempt_id);node.coreCorrect=typeof d.is_correct==='boolean'?d.is_correct:node.coreCorrect;
      }
      if(payload.eventType==='core_extension_submitted')node.extensions.push(d);
      if(payload.eventType==='core_lecture_acceleration')node.accelerated=true;
    }
    host.append(el('h3','六节课的学习记录'));
    const grid=el('ol');grid.className='run-lessons';
    for(const [id,title] of lessons){
      const l=point(id),item=el('li');
      const seenIds=new Set();
      const uniqueOriginal=l.originalEvents.filter(e=>{const k=String(e.data?.attempt_id||e.data?.event_id||'');if(!k||seenIds.has(k))return false;seenIds.add(k);return true;});
      const originalSummary=uniqueOriginal.length?coreContract?.summarizeOriginal?.(id,uniqueOriginal):null;
      const started=Boolean(l.evidence||l.attempts.size||l.coreAttempts.size||originalSummary||l.extensions.length||l.accelerated);
      if(started)item.className='lesson-started';
      const label=started?'有学习记录':'暂无学习记录';
      item.append(el('strong',title),el('small',label));
      if(l.attempts.size)item.append(el('span','形成测已答 '+l.attempts.size+' 题'));
      if(originalSummary?.requiredCount){
        item.append(el('span',`核心互动 ${originalSummary.stageCount}/${originalSummary.requiredCount} 项`+(originalSummary.completed?(originalSummary.correct===true?' · 已核对正确':' · 已完成'):' · 进行中')));
      }else if(l.coreAttempts.size){
        item.append(el('span','核心互动核验 '+l.coreAttempts.size+' 次'+(l.coreCorrect===true?' · 最后一次正确':l.coreCorrect===false?' · 最后一次需巩固':'')));
      }
      if(l.extensions.length){
        const linkedCount=l.extensions.filter(e=>e.origin_context?.cycleId||e.origin_context?.decisionId||e.origin_context?.interventionId).length;
        item.append(el('span',`选做延伸挑战 ${l.extensions.length} 次`+(linkedCount?`（关联知点 ${linkedCount} 次）`:'')));
      }
      if(l.accelerated)item.append(el('mark','快速挑战'));
      if(l.evidence)item.append(el('mark','帮助可见 '+visibilityLabel(l.evidence)));
      grid.append(item);
    }
    host.append(grid);
    const timeline=[];
    function log(at,title,description){if(at)timeline.push([at,title,description??'']);}
    log(packet.member.createdAt,'建立本轮学习记录',packet.member.stage);
    log(packet.run?.configuredAt,'确认帮助设置',packet.member.arm);
    for(const r of records){const d=parse(r.document);if(r.kind==='survey')log(d.at,stageNames[r.slot]||r.slot,'提交问卷');
      else if(recordKinds[r.kind])log(d.at,recordKinds[r.kind],r.slot==='once'?'':r.slot);}
    const phases=new Map();
    for(const r of answers){if(!r.created_at)continue;const key=r.unit_id+'|'+r.created_at;
      if(!phases.has(key))phases.set(key,{r,count:0});phases.get(key).count++;}
    for(const {r,count} of phases.values())log(r.created_at,(stageNames[r.phase]||r.phase||'测验')+'提交',count+' 条作答');
    for(const r of interventions.values()){
      log(r.created_at,'知点发出帮助',parse(r.presentation).title);
      if(r.resolution)log(r.resolved_at,'学生回应',proactiveResolutionLabels[r.resolution]||r.resolution);
    }
    for(const {payload,row} of events)if(payload.eventType==='proactive_surface_visible'&&[true,1].includes(payload.data?.qualifiedVisible))
      log(row.created_at,'帮助达到可见标准',payload.data.exposureKind==='offer'?'邀请':'提示正文');
    for(const {payload,row} of events){
      const reason=payload.data?.reason;
      if(payload.eventType==='support_cycle_inquiry_retracted')log(row.created_at,'系统撤回邀请',cycleEnd[reason]||reason);
      if(payload.eventType==='support_cycle_inquiry_exposed')log(row.created_at,'求助邀请达到可见标准',payload.unitId);
    }
    timeline.sort((a,b)=>Date.parse(a[0])-Date.parse(b[0]));
    section(host,'学习时间线 · 含历次学习记录',['时间','事件','内容'],timeline.map(([at,title,msg])=>[time(at),title,msg]),'尚无带时间的过程记录。');
  }
  function render(host,packet,protocol) {
    const t=packet.tables||{}, records=t.three_arm_records||[];
    const summary=el('div');host.append(summary);
    const surveys=[];
    const frozen=protocol?.protocol?.instruments;
    for (const record of records.filter(r=>r.kind==='survey')) {
      const doc=parse(record.document);
      const items=doc.items || (doc.instrumentVersion===frozen?.version ? frozen?.surveys : []) || [];
      const lookup=new Map(items.map(q=>[q.id,q]));
      for (const [id,value] of Object.entries(doc.answers||{})) {
        const q=lookup.get(id);
        surveys.push([stageNames[record.slot]||record.slot,q?.text||id,surveyResponse(q,value),time(doc.at)]);
      }
    }
    section(host,'已交问卷 · 逐题作答',['环节','题目','所选答案','提交时间'],surveys,'这轮尚无已提交的三组实验问卷记录。');
    const math=mathItems(protocol?.math);
    const grades=new Map((t.three_arm_math_final_scores||[]).map(r=>[r.record_id,parse(r.document)]));
    const quiz=(t.quiz_results||[]).map(row=>{
      const id=row.question_id||'';
      const q=math.get(id)||math.get(id.replace(/-(pre|post)-([XY]-)/,'-$2'));
      const grade=grades.get(row.id);
      const result=grade?.score!=null?'终评 '+grade.score+' 分':quizStates[row.status]||row.status||'已提交';
      return [time(row.created_at),stageNames[row.phase]||row.phase,q?.question||q?.prompt||id,quizResponse(q,row),result];
    });
    section(host,'数学测验 · 逐题作答',['时间','环节','题目','学生作答','判分状态'],quiz,'这轮尚无已保存的数学作答。');

    const events=(t.events||[]).map(r=>({row:r,payload:parse(r.payload)}));
    const intervention=new Map((t.proactive_interventions||[]).map(r=>[r.decision_id,r]));
    const visible=new Map(), delivery=new Map();
    const cycles=(t.learner_support_cycles||[]).map(r=>({row:r,cycle:parse(r.payload_json)}));
    for(const {row,cycle} of cycles){
      const q=cycle.inquiry;
      if(cycle.initiation!=='agent_initiated_confirmation'||!q)continue;
      const key=q.decisionId||'cycle:'+row.id;
      delivery.set(key,'offer');if(q.exposure?.at)visible.set(key,new Set(['邀请可见']));
    }
    for(const r of t.proactive_decisions||[]){
      const offered=intervention.get(r.id);
      if(!offered||r.candidate_kind==='student_requested_alternative'||delivery.has(r.id))continue;
      const authority=parse(offered.presentation).authority?.level;
      if(r.action==='review_mistake'||authority==='A1')delivery.set(r.id,'offer');
      else if(['A2','A3','A4','A5'].includes(authority))delivery.set(r.id,'support_content');
    }
    for(const {payload} of events){
      const d=payload.data;
      if(payload.eventType!=='proactive_surface_visible'||![true,1].includes(d?.qualifiedVisible)||!d.decisionId)continue;
      const kind=delivery.get(d.decisionId);
      if(!kind||kind!==d.exposureKind)continue;
      if(!visible.has(d.decisionId))visible.set(d.decisionId,new Set());
      visible.get(d.decisionId).add(kind==='offer'?'邀请可见':'直接提示可见');
    }
    overview(summary,packet,records,events,intervention);
    const decisions=(t.proactive_decisions||[]).map(r=>{
      const offer=intervention.get(r.id),surface=parse(offer?.presentation), receipt=visible.get(r.id);
      return [time(r.created_at),r.scope_key||r.unit_id,candidatePurpose[r.candidate_kind]||r.candidate_kind,
        proactiveActionLabels[r.action]||r.action,proactiveDeliveryLabel(r.delivery_decision),
        receipt?[...receipt].join('、'):'无可见回执',
        proactiveResolutionLabels[offer?.resolution]||offer?.resolution||'—',surface.body||surface.title||proactiveReasonText(parse(r.reason_codes_json))];
    });
    section(host,'知点介入与静默决策',['时间','知识点','主动机会','动作','系统决定','实际可见','学生回应','提示或依据'],decisions,'这轮尚无保存的系统介入决策。');
    const initiation={agent_initiated_confirmation:'知点先询问',student_confirmed_need:'学生先申请'};
    const cycleRows=cycles.map(({row,cycle})=>[time(row.created_at),row.scope,initiation[cycle.initiation]||cycle.initiation,supportPurpose[cycle.inquiry?.purpose]||'帮助',
      cycle.inquiry?.text||'—',cycle.inquiry?.exposure?.at?time(cycle.inquiry.exposure.at):'无邀请可见回执',
      cycle.inquiry?.response||'—',cycleEnd[cycle.closeReason]||cycle.closeReason||'—']);
    section(host,'求助与支架轮次',['开始时间','知识点','发起方式','支持目的','触发依据','邀请可见时间','已保存的回应','本轮结束原因'],cycleRows,'这轮尚无求助或支架轮次记录。');
    const coreRows=events.filter(({payload:p})=>{
      const d=p.data||{};
      return coreEvents[p.eventType]&&(
        ['openmaic-core-v2','openmaic-core-v1'].includes(d.core_scene_version)||
        d.task_version==='core-learning-task-v1'||
        ['core_extension_submitted','core_lecture_acceleration'].includes(p.eventType)
      );
    }).map(({row,payload:p})=>{
      const d=p.data||{};
      const pointId=String(p.unitId||d.unitId||d.pointId||d.knowledge_point_id||'').replace(/-formative$/,'');
      const origin=d.origin_context?`（来源：${d.origin_context.purpose||'direct'} · revision ${d.origin_context.profileRevision??'—'}）`:'';
      const detailText=d.extension_choice?String(d.extension_choice)+origin:d.parameters?JSON.stringify(d.parameters):d.core_scene_version||'';
      return [time(row.created_at),pointId,coreEvents[p.eventType]+(d.core_scene_version?` (${d.core_scene_version})`:''),d.is_correct===true?'正确':d.is_correct===false?'需要核对':'已记录',detailText];
    });
    section(host,'核心互动记录',['时间','知识点','操作','结果','任务证据'],coreRows,'尚无核心互动记录。');
    const toolRows=events.filter(({payload:p})=>/^(support_cycle|proactive_support)_tool_(authorized|declined|undone)$/.test(p.eventType)||['support_alternate_opened','support_enrichment_opened'].includes(p.eventType)).map(({row,payload:p})=>{
      const d=p.data||{},receipt=d.receipt||d;const action=/tool_(authorized|declined|undone)$/.exec(p.eventType)?.[1];return [time(row.created_at),p.unitId||d.scope,courseAction[receipt.toolId]||d.sceneType||(p.eventType==='support_enrichment_opened'?'选做挑战':'辅助操作'),({authorized:'学生授权',declined:'学生放弃',undone:'学生撤销'})[action]||({support_alternate_opened:'打开另一种课件',support_enrichment_opened:'打开挑战任务'})[p.eventType],receipt.round??'—'];
    });
    section(host,'辅助行为授权记录',['时间','知识点','操作','学生决定','帮助轮次'],toolRows,'尚无授权行为。');
    const requests=modelRequests(events,t,packet.courseEvidence?.generation).map(d=>[time(d.at),d.unit,d.kind,window.ModelDeliveryMetrics?.labels[d.deliveryKind]||'来源无法核对',d.reportedModel||'—',d.totalMs!=null?(d.totalMs/1000).toFixed(1)+' 秒':'—',d.attempts??'—',d.networkFailureCode||d.connectionRetryCode||d.failureCode||'—']);
    section(host,'本轮知点回复与连接诊断',['时间','知识点','类型','实际回复来源','实际型号','总耗时','发起次数','网络或错误记录'],requests,'这轮尚无可核对的回复记录。');
    const chats=(t.learning_assistant_messages||[]).map(r=>[time(r.created_at),r.unit_id,{user:'学生',assistant:'知点'}[r.role]||r.role,r.content||r.message]);
    section(host,'与知点的对话',['时间','知识点','发言人','内容'],chats,'这轮尚无对话记录。');
    const taskRows=[];
    for(const r of t.regulation_transfer_sessions||[]){
      const session=parse(r.document);
      for(const [task,answers] of Object.entries(session.responses||{})){
        for(const [field,answer] of Object.entries(answers||{})){
          const title={initialAnswer:'原题判断',initialReason:'原题依据',helpChoice:'求助决定',decisionReason:'决定依据',actionChoice:'实际行动',checkAnswer:'新题检查',checkReason:'检查依据',updateReason:'更新理由'}[field]||field;
          taskRows.push([task,title,typeof answer==='object'?JSON.stringify(answer):String(answer)]);
        }
      }
    }
    if(taskRows.length)section(host,'延迟调节任务作答',['任务','作答阶段','已保存的选择与文字'],taskRows,'');
    const others=records.filter(r=>!['survey','allocation','replay_private_seed'].includes(r.kind)).map(r=>{const d=parse(r.document);return [time(d.at),recordKinds[r.kind]||r.kind,r.slot,d.reason||d.note||d.choice||d.status||'已保存'];});
    if(others.length)section(host,'配置、回顾及其他实验记录',['时间','记录类型','环节','状态或说明'],others,'');
    if (packet.member.type==='pilot') {
      const answers=(t.pilot_answers||[]).map(a=>[a.opportunity_id,JSON.stringify(a,null,2)]);
      section(host,'历史预试作答',['机会编号','当时保存的内容'],answers,'这轮尚无历史预试作答记录。');
    }
    fullRecord(host,packet);
  }
  window.StudyRunDetail={render};
})();
