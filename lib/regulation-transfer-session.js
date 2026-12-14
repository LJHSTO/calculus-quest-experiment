'use strict';
const {researchEligible}=require('./study-data-eligibility');
const crypto=require('node:crypto');
const r28=require('./assessments/regulation-transfer-r28');
const r29=require('./assessments/regulation-transfer-r29');
const r31=require('./assessments/regulation-transfer-r31');
const latest=require('./assessments/regulation-transfer-r32');
const compact=require('./assessments/regulation-transfer-r34');
const optionOrder=require('./assessment-option-order');
const r36=require('./assessments/regulation-transfer-r36');
const r37=require('./assessments/regulation-transfer-r37');
const r38=require('./assessments/regulation-transfer-r38');
const r48=require('./assessments/regulation-transfer-r48');
const r49=require('./assessments/regulation-transfer-r49');
const r50=require('./assessments/regulation-transfer-r50');
const r51=require('./assessments/regulation-transfer-r51');
const r52=require('./assessments/regulation-transfer-r52');
const r53=require('./assessments/regulation-transfer-r53');
const r54=require('./assessments/regulation-transfer-r54');
const r55=require('./assessments/regulation-transfer-r55');
const currentInstrument=require('./assessments/regulation-transfer-r65');
const legacy=require('./assessments/regulation-transfer-r11');
const outsidePracticeItem=require('./assessments/three-arm-design-v1').surveys.find(item=>item.id==='outside_practice');
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status,code:'regulation_transfer_session'});};
const clone=x=>JSON.parse(JSON.stringify(x));
const digest=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const ALL_INSTRUMENTS=[currentInstrument,r55,r54,r53,r52,r51,r50,r49,r48,r38,r37,r36,compact,latest,r31,r29,r28,legacy];
const modern=instrument=>instrument!==legacy;
function ratingCardsFor(instrument){
  const compactEvidence=Boolean(instrument.publicInstrument().compactEvidence);
  return instrument.ratingCards().map(card=>({...card,taskSnapshot:instrument.publicTask(card.id),
    ...(card.kind==='behavior'?{checkSnapshot:instrument.publicTask(card.id,'check')}:{}),
    ...(compactEvidence&&card.kind==='behavior'?{observations:instrument.facts(card.id),updateSnapshot:instrument.publicTask(card.id,'reflect')}:{})
  }));
}
const automaticFor=(instrument,session)=>session.automaticEvidence||instrument.automaticEvidence(session);
function ratingPacketForRecord(runId,s){
  if(!s||!['submitted','expired'].includes(s.status))return null;
  const instrument=ALL_INSTRUMENTS.find(item=>item.version===s.instrumentVersion)||null;
  if(!instrument)return null;
  return {blindId:digest({id:runId}).slice(0,20),instrumentVersion:s.instrumentVersion,status:s.status,responses:clone(s.responses),events:clone(s.events),receipts:clone(s.receipts),presentedOptionOrder:clone(s.presentedOptionOrder||{}),...(instrument.automaticEvidence&&{automaticEvidence:automaticFor(instrument,s)}),rubric:ratingCardsFor(instrument)};
}
function createInstrumentStore({db,study,instrument,eligibility=()=>({eligible:false,reason:'请先完成延迟保持与迁移。'}),clock=Date.now}){
  let initialized=false;
  const publicInstrument=instrument.publicInstrument();
  const compactEvidence=Boolean(publicInstrument.compactEvidence);
  const allowTaskSkip=publicInstrument.allowTaskSkip!==false;
  const structuredScenarios=Boolean(publicInstrument.structuredScenarios);
  const editableReflectDecision=Boolean(publicInstrument.editableReflectDecision);
  const singleScenarioRationale=Boolean(publicInstrument.singleScenarioRationale);
  const structuredRationale=Boolean(publicInstrument.structuredRationale);
  const separateRationale=Boolean(publicInstrument.separateRationale);
  const explicitInspectionSkip=Boolean(publicInstrument.explicitInspectionSkip);
  const inspectionPlanHandoff=Boolean(publicInstrument.inspectionPlanHandoff);
  const stagedInspection=Boolean(publicInstrument.stagedInspection);
  const optionKeys=['evidence','decisions','conclusions','inspectionConclusions',...(structuredScenarios?['options','evidenceOptions','verificationOptions']:[]),...(structuredRationale?['reasonOptions']:[])];
  const randomized=r=>structuredScenarios||optionOrder.enabled(r);
  const kindOf=id=>publicInstrument.order.find(task=>task.id===id)?.kind;
  function sql(){const d=db.getDbSync();if(!initialized){d.run('CREATE TABLE IF NOT EXISTS regulation_transfer_sessions(run_id TEXT PRIMARY KEY,document TEXT NOT NULL); CREATE TABLE IF NOT EXISTS regulation_transfer_ratings(run_id TEXT NOT NULL,rater TEXT NOT NULL,document TEXT NOT NULL,PRIMARY KEY(run_id,rater));');initialized=true;}return d;}
  function rows(query,params=[]){const s=sql().prepare(query);try{s.bind(params);const result=[];while(s.step())result.push(s.getAsObject());return result;}finally{s.free();}}
  const now=()=>new Date(clock()).toISOString();
  const read=id=>{const r=rows('SELECT document FROM regulation_transfer_sessions WHERE run_id=?',[id])[0];return r?JSON.parse(r.document):null;};
  function save(s){sql().run('INSERT INTO regulation_transfer_sessions(run_id,document) VALUES(?,?) ON CONFLICT(run_id) DO UPDATE SET document=excluded.document',[s.runId,JSON.stringify(s)]);db.saveNow();return s;}
  function run(id){const r=study.get(id);if(!r)fail('学习轮次不存在',404);return r;}
  const supported=r=>r.regulationVersion===instrument.version;
  function event(s,type,data={}){s.events.push({sequence:s.events.length+1,at:now(),taskId:s.taskId,phase:s.phase,type,...data});}
  function expire(s){if(s?.status==='active'&&s.deadlineAt&&clock()>=Date.parse(s.deadlineAt)){s.status='expired';s.completedAt=now();s.revision++;event(s,'time_limit_reached',{missingReason:'time_limit'});save(s);}return s;}
  function current(id){run(id);return expire(read(id));}
  function receipt(s,kind,content,key){
    const record={id:crypto.randomUUID(),kind,taskId:s.taskId,phase:s.phase,level:s.helpLevel||0,
      issuedAt:now(),contentVersion:instrument.version,contentHash:digest(content),visibleAt:null,...(key&&{key})};
    s.receipts.push(record);
    s.currentReceiptId=record.id;
    event(s,'material_dispatched',{receiptId:record.id,kind,level:record.level,contentHash:record.contentHash,...(key&&{key})});
  }
  function activeObservation(s,record){
    return inspectionPlanHandoff && s.phase==='support' && record.taskId===s.taskId &&
      record.kind==='observation' && s.responses[s.taskId]?.inspections?.includes(record.key);
  }
  function issue(s){if(s.phase==='support'){const p=instrument.publicTask(s.taskId,'support',{level:s.helpLevel});receipt(s,s.helpLevel?'help':'invitation',s.helpLevel?p.help:p.invitation);}else s.currentReceiptId=null;}
  function taskView(run, taskId, phase, level, inspections){
    const task=instrument.publicTask(taskId,phase,{level,inspections});
    if(!randomized(run))return task;
    const orderRun=structuredScenarios?{...run,optionOrderRandomized:true}:run;
    const item=optionOrder.project(orderRun,task.question);
    const options=Object.fromEntries(optionKeys.filter(key=>task[key]).map(key=>{
      const ordered=key==='evidence'&&task.evidenceSelection?.order==='natural' ? task[key]
        : (key==='options'&&task.planChoices)||optionOrder.orderedOptions(orderRun,taskId+'-'+phase+'-'+key,task[key]);
      return [key,key==='reasonOptions'?[...ordered.filter(o=>o.value!=='custom'),...ordered.filter(o=>o.value==='custom')]:ordered];
    }));
    return {...task,...options,...(item?{question:item}:{})};
  }
  function project(r,s){
    const gate=eligibility(r.id),base={runId:r.id,instrumentVersion:instrument.version,supported:supported(r),serverNow:now(),unlockAt:gate.unlockAt||null,reason:gate.reason||'请先完成延迟保持和近迁移。'};
    if(gate.delayHours)Object.assign(base,{delayHours:gate.delayHours,nextOutcome:gate.nextOutcome});
    if(!supported(r))return {...base,status:'legacy',reason:'本轮使用原版本的配置判断任务。'};
    if(!s)return {...base,status:gate.eligible?'available':'locked',instrument:instrument.publicInstrument()};
    const safe={...base,status:s.status,revision:s.revision,startedAt:s.startedAt,deadlineAt:s.deadlineAt,remainingSeconds:s.deadlineAt?Math.max(0,Math.ceil((Date.parse(s.deadlineAt)-clock())/1000)):instrument.publicInstrument().designBudgetSeconds,completedAt:s.completedAt||null,phase:s.phase,taskId:s.taskId,taskIndex:Math.max(0,instrument.taskOrder.indexOf(s.taskId)),instrument:instrument.publicInstrument()};
    if (s.phase==='summary'||s.status!=='active') {
      const {planLabels}=require('../app/shared/learner-preferences');
      if(structuredScenarios)safe.configurationReviews=publicInstrument.order.filter(task=>task.kind==='scenario'&&s.responses[task.id]?.configPlan).map(({id,title})=>({title,settings:planLabels(s.responses[id].configPlan,instrument.publicTask(id).dimensions)}));
      else if(s.responses.pause_case?.configPlan)safe.configurationReview=planLabels(s.responses.pause_case.configPlan,instrument.publicTask('pause_case').dimensions);
    }
    if(s.status!=='active'&&modern(instrument))return {...safe,message:s.status==='expired'?'本次时间已到，已保存完成的部分。':instrument.publicInstrument().completionMessage,followupSurvey:true};
    if(s.status!=='active')return {...safe,followup:{itemId:'outside_practice',prompt:outsidePracticeItem.text,optional:true,response:s.outsidePractice??null,submittedAt:s.outsidePracticeAt||null},message:s.status==='expired'?'14分钟已到，已有作答已保存；未完成部分会如实保留。':instrument.publicInstrument().completionMessage};
    safe.draft=clone(s.responses[s.taskId]||{});safe.executedAction=s.executedAction||null;safe.decisionCommitted=Boolean(s.decisionCommitted);
    if(s.phase!=='orientation'&&s.phase!=='summary')safe.task=taskView(r,s.taskId,s.phase,s.helpLevel,safe.draft.inspections);
    if(['support','reflect'].includes(s.phase))safe.task.reviewQuestion=taskView(r,s.taskId,s.phase==='support'?'attempt':'check').question;
    if(modern(instrument)&&s.phase==='reflect'){
      const answer=safe.draft.checkAnswer;
      if(publicInstrument.coRegulationSandbox){
        const label=safe.task.reviewQuestion.options.find(option=>option.value===answer)?.label;
        if(label)safe.task.previousCheck={answer,label};
      }else{
        const g=instrument.gradeMath(s.taskId,'check',answer);
        safe.task.checkFeedback={correct:g.correct,label:g.correct===true?'刚才的新题答对了':g.correct===false?'刚才的新题还需要核对':'刚才的新题未完成'};
      }
    }
    if(compactEvidence&&kindOf(s.taskId)==='behavior'){
      if(s.phase==='support')safe.observations=(safe.draft.inspections||[]).map(key=>instrument.facts(s.taskId)[key]).filter(Boolean);
      if(s.phase==='reflect'&&safe.draft.reflectionDecision)safe.updateResult=instrument.outcome(s.taskId,safe.draft.reflectionDecision);
    }
    if(s.currentReceiptId){const r=s.receipts.find(x=>x.id===s.currentReceiptId);safe.receipt={id:r.id,kind:r.kind,level:r.level,visible:Boolean(r.visibleAt)};}
    if(inspectionPlanHandoff&&s.phase==='support'){
      safe.observationReceipts=s.receipts.filter(record=>activeObservation(s,record))
        .map(({id,key,visibleAt})=>({id,key,visible:Boolean(visibleAt)}));
    }
    return safe;
  }
  function state(id){const r=run(id);return project(r,expire(read(id)));}
  function validateInput(input){if(!input||typeof input!=='object'||Array.isArray(input))fail('请求格式无效');const allowed=['action','runId','requestId','revision','taskId','phase','answers','receiptId'];if(Object.keys(input).some(k=>!allowed.includes(k)))fail('请求包含未知字段');if(typeof input.requestId!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/.test(input.requestId))fail('保存请求编号无效');if(!Number.isSafeInteger(input.revision)||input.revision<0)fail('保存版本无效');}
  const rationaleFields=key=>separateRationale?[key+'Choice',key+'Custom',key+'Note']:[key,...(structuredRationale?[key+'Choice']:[])];
  const phaseFields={attempt:['initialAnswer','initialReason','confidence'],support:['helpChoice','actionChoice','decisionReason','actionNote','selfCheckAnswer','selfCheckReason'],check:['checkAnswer','checkReason'],reflect:['reflectionDecision',...(publicInstrument.separateReflectionConclusion?['reflectionConclusion']:[]),...rationaleFields('reflectionReason')],scenario:['choice','configPlan',...rationaleFields('reason'),...(!separateRationale?['verification']:[]),...(structuredScenarios?['evidenceChoice','verificationChoice']:[])]};
  if(inspectionPlanHandoff)phaseFields.support=['inspectionConclusion'];
  function answers(s,input){const kind=kindOf(s.taskId),fields=kind==='scenario'?phaseFields.scenario:phaseFields[s.phase];if(!fields)fail('当前阶段不能填写答案',409);const clean=instrument.normalizeSubmission(s.taskId,input.answers||{},{partial:true});if(Object.keys(clean).some(k=>!fields.includes(k)))fail('不能修改其他阶段的回答',409);return clean;}
  function requireFields(value,fields){if(fields.some(k=>!value[k]||(Array.isArray(value[k])&&!value[k].length)))fail(allowTaskSkip?'请完成当前选择，或明确选择暂不作答。':'请完成这一步的选择和填写。');}
  function advanceTask(s){const index=instrument.taskOrder.indexOf(s.taskId);s.taskId=instrument.taskOrder[index+1]||null;s.phase=s.taskId?'attempt':'summary';s.helpLevel=0;s.currentReceiptId=null;event(s,'phase_entered');}
  function action(id,input){
    const r=run(id);validateInput(input);if(input.runId!==id)fail('账号或学习轮次已变化，请重新打开任务。',409);if(!supported(r))fail('本轮使用原版本任务',409);
    let s=expire(read(id)),signature=digest(input),prior=s?.requests.find(x=>x.id===input.requestId);
    if(prior){if(prior.signature!==signature)fail('相同保存编号不能提交不同内容',409);return project(r,s);}
    if(input.action==='start'){
      if(s) return project(r,s);
      if(input.revision!==0)fail('记录已更新，请重新读取后继续。',409);
      const gate=eligibility(id);
      if(!gate.eligible)fail(gate.reason||'请先完成延迟保持和近迁移。',409);
      s={runId:id,instrumentVersion:instrument.version,primaryOutcome:instrument.primaryOutcome,status:'active',startedAt:now(),deadlineAt:modern(instrument)?null:new Date(clock()+instrument.publicInstrument().designBudgetSeconds*1000).toISOString(),revision:0,phase:'orientation',taskId:null,helpLevel:0,responses:{},events:[],receipts:[],requests:[]};event(s,'started');
    }else if(input.action==='outside_practice'){
      if(!s||!['submitted','expired'].includes(s.status))fail('请先结束调节任务，再填写回访。',409);
      if(input.revision!==s.revision)fail('记录已更新，请重新读取后继续。',409);
      const answer=input.answers?.outsidePractice;
      if(Object.keys(input.answers||{}).some(k=>k!=='outsidePractice')||typeof answer!=='string'||answer.length>1000)fail('额外学习说明需在1000字以内。');
      if(s.outsidePracticeAt)fail('回访已保存，不覆盖原始回答。',409);
      s.outsidePractice=answer.trim();s.outsidePracticeAt=now();
      s.outsidePracticeStatus=s.outsidePractice?'answered':'declined';
      event(s,'outside_practice_saved',{responseStatus:s.outsidePracticeStatus,itemId:'outside_practice'});
    }else{
      if(!s||s.status!=='active')fail(s?.status==='expired'?'任务时间已到，已有记录已保存。':'任务尚未开始或已经结束。',409);
      if(input.revision!==s.revision)fail('另一页面已更新作答，请重新读取后继续。',409);
      if(input.taskId!==s.taskId||input.phase!==s.phase)fail('任务阶段已变化，请重新读取。',409);
      if(s.requests.length>=2048)fail('保存次数已超过本任务上限，请联系研究人员。',429);
      if(input.action==='visible'){
        const x=s.receipts.find(t=>t.id===input.receiptId);
        if(!x||(x.id!==s.currentReceiptId&&!activeObservation(s,x))||clock()-Date.parse(x.issuedAt)<1000)fail('该内容尚未获得有效可见记录',409);
        if(!x.visibleAt){x.visibleAt=now();event(s,'client_visibility_reported',{receiptId:x.id,kind:x.kind,level:x.level,criterion:'client_reports_half_visible_1000ms_server_elapsed_checked_not_proof_of_reading'});}
      }else if(input.action==='begin'){
        if(s.phase!=='orientation')fail('任务已开始',409);if(!s.deadlineAt&&instrument.publicInstrument().timingPolicy!=='advisory_no_forced_cutoff')s.deadlineAt=new Date(clock()+instrument.publicInstrument().designBudgetSeconds*1000).toISOString();s.taskStartedAt=now();s.taskId=instrument.taskOrder[0];s.phase='attempt';event(s,'phase_entered');
      }else if(input.action==='finish'){
        if(s.phase!=='summary')fail('请先完成各个任务',409);s.status='submitted';s.completedAt=now();event(s,'submitted');
        if(structuredScenarios)s.automaticEvidence=instrument.automaticEvidence(s);
      }else if(input.action==='skip'){
        if(!allowTaskSkip)fail('请完成这道任务。可保存进度，稍后继续。',409);
        if(!s.taskId)fail('当前阶段不能跳过',409);s.responses[s.taskId]={...s.responses[s.taskId],skipped:true,missingReason:'explicit_skip'};event(s,'task_skipped');advanceTask(s);
      }else if(compactEvidence&&kindOf(s.taskId)==='behavior'){
        const a=s.responses[s.taskId]||={};
        if(input.action==='inspect'){
          if(s.phase!=='support'||Object.keys(input.answers||{}).length!==1)fail('请在核对环节选择一项操作。');
          const key=input.answers.inspection,facts=instrument.facts(s.taskId);
          if(typeof key!=='string'||!Object.hasOwn(facts,key))fail('核对选项无效。');
          if((explicitInspectionSkip||stagedInspection)&&a.inspections?.includes(key)){
            s.requests.push({id:input.requestId,signature});
            save(s);
            return project(r,s);
          }
          if(stagedInspection&&!a.inspections?.length&&!a.initialReason?.includes(key))fail('第一次请打开计划中的一项。');
          if(stagedInspection&&a.inspections?.length===1&&!a.inspectionConclusion)fail('请先根据第一条记录作出初步判断。');
          const limit=instrument.publicTask(s.taskId,'support')?.maxInspections;
          if(Number.isInteger(limit)&&!(a.inspections||[]).includes(key)&&(a.inspections||[]).length>=limit)fail(`本步最多只能调取 ${limit} 项核验记录。`);
          if(inspectionPlanHandoff&&a.inspectionConclusion){
            event(s,'inspection_judgment_before_open',{choice:a.inspectionConclusion,inspections:[...a.inspections]});
            delete a.inspectionConclusion;
          }
          if(!(a.inspections||=[]).includes(key))a.inspections.push(key);
          receipt(s,'observation',facts[key],inspectionPlanHandoff?key:undefined);
          event(s,'observation_opened',{key,...(inspectionPlanHandoff&&{receiptId:s.currentReceiptId})});
        }else if(input.action==='skip_inspections'){
          if(!explicitInspectionSkip||s.phase!=='support'||a.inspections?.length||Object.keys(input.answers||{}).length)fail('当前阶段不能跳过核查。');
          event(s,'support_action_saved',{inspections:[],independent:true});
          s.phase='check';s.currentReceiptId=null;
        }else if(input.action==='update'){
          if(s.phase!=='reflect'||(!editableReflectDecision&&a.reflectionDecision))fail('请先完成独立核对。');
          const v=answers(s,input);requireFields(v,['reflectionDecision']);
          if(editableReflectDecision)Object.assign(a,v);
          else a.reflectionDecision=v.reflectionDecision;
          event(s,'update_executed',{choice:a.reflectionDecision});
        }else if(input.action==='draft'||input.action==='next'){
          const v=answers(s,input);
          if(v.inspectionConclusion&&!a.inspections?.length)fail('请先打开一条记录。');
          if(!editableReflectDecision&&Object.hasOwn(v,'reflectionDecision')&&v.reflectionDecision!==a.reflectionDecision)fail('请点击要执行的操作。');
          Object.assign(a,v);
          if(input.action==='next'){
            if(s.phase==='attempt'){
              requireFields(a,['initialAnswer','initialReason']);
              s.phase='support';
              event(s,'initial_attempt_saved',publicInstrument.inspectionPlanHandoff?{plannedInspections:[...a.initialReason]}:{});
              issue(s);
            }else if(s.phase==='support'){
              if(stagedInspection&&!a.inspections?.length)fail('请先打开计划中的一条记录。');
              if(explicitInspectionSkip&&!a.inspections?.length)fail('请打开一项核查记录，或选择不核查、直接继续。');
              if(inspectionPlanHandoff)requireFields(a,['inspectionConclusion']);
              event(s,'support_action_saved',{inspections:a.inspections||[],independent:!a.inspections?.length,
                ...(inspectionPlanHandoff&&{inspectionConclusion:a.inspectionConclusion})});
              s.phase='check';s.currentReceiptId=null;
            }else if(s.phase==='check'){
              requireFields(a,['checkAnswer']);s.phase='reflect';event(s,'independent_check_saved');
            }else if(s.phase==='reflect'){
              if(structuredRationale){
                const submission=Object.fromEntries([...phaseFields.attempt,...phaseFields.check,...phaseFields.reflect]
                  .filter(key=>Object.hasOwn(a,key)).map(key=>[key,a[key]]));
                const completed=instrument.normalizeSubmission(s.taskId,submission,{complete:true});
                if(separateRationale)for(const key of phaseFields.reflect)delete a[key];
                Object.assign(a,completed);
              }else requireFields(a,['reflectionDecision','reflectionReason']);
              if(editableReflectDecision){
                const previous=s.events.findLast(e=>e.taskId===s.taskId&&e.type==='update_executed');
                if(previous?.choice!==a.reflectionDecision)event(s,'update_executed',{choice:a.reflectionDecision});
              }
              event(s,'reflection_saved');advanceTask(s);
            }else fail('当前阶段不能提交。');
          }
        }else fail('这一步无法执行该操作。');
      }else if(['draft','next','help','execute','commit_decision'].includes(input.action)){
        const value=answers(s,input);
        if(instrument===latest && s.phase==='support'){
          const saved=s.responses[s.taskId]||{};
          if(s.executedAction!=='continue' && ['selfCheckAnswer','selfCheckReason'].some(k=>Object.hasOwn(value,k)))fail('请先打开原题核对，再填写核对记录。',409);
          if(!s.decisionCommitted && Object.hasOwn(value,'actionNote'))fail('请先保存原先的打算。',409);
          if(s.decisionCommitted && ['helpChoice','decisionReason'].some(k=>Object.hasOwn(value,k)&&value[k]!==saved[k]))fail('原先的打算已保存，可以选择接下来实际要做的事。',409);
          if(input.action!=='execute' && Object.hasOwn(value,'actionChoice') && value.actionChoice!==saved.actionChoice)fail('请用操作按钮选择要打开的材料。',409);
          if(s.executedAction && Object.hasOwn(value,'actionNote') && value.actionNote!==saved.actionNote)fail('操作时填写的理由已保存。',409);
        }
        if(modern(instrument)&&s.phase==='support'&&s.executedAction){const old=s.responses[s.taskId]||{};for(const key of ['helpChoice','decisionReason','actionChoice'])if(Object.hasOwn(value,key)&&value[key]!==old[key])fail('开始操作后，刚才的决定已保存。请在后续说明中记录新的想法。',409);}
        s.responses[s.taskId]={...s.responses[s.taskId],...value};const a=s.responses[s.taskId];
        if(input.action==='commit_decision'){
          if(instrument!==latest||s.phase!=='support'||s.decisionCommitted)fail('当前不能保存这项决定',409);
          requireFields(a,['helpChoice','decisionReason']);
          s.decisionCommitted=true;
          event(s,'decision_committed',{choice:a.helpChoice,reason:a.decisionReason});
        }else if(input.action==='execute'){
          if(!modern(instrument)||s.phase!=='support')fail('当前不能执行这项操作',409);
          requireFields(a,['helpChoice','decisionReason']);
          if(s.executedAction)fail('已执行选择，请完成当前核对或继续',409);
          if(instrument===latest){
            if(!s.decisionCommitted)fail('请先保存你的打算',409);
            const actions={more_help:'hint',self_check:'continue',finish_help:'decline'};
            if(!Object.hasOwn(actions,value.actionChoice))fail('请选择接下来实际要做的事');
            s.executedAction=actions[value.actionChoice];
            event(s,'action_selected',{planned:a.helpChoice,actual:s.executedAction,reason:a.actionNote||null});
          }else{
            s.executedAction=a.helpChoice;
            event(s,'decision_committed',{choice:a.helpChoice,reason:a.decisionReason});
          }
          if(s.executedAction==='hint'){s.helpLevel=1;a.actionChoice='more_help';issue(s);event(s,'help_requested',{level:1});}
          else if(s.executedAction==='continue'){a.actionChoice='self_check';event(s,'self_check_opened');}
          else{a.actionChoice='finish_help';event(s,'help_declined');}
        }else if(input.action==='help'){
          if(modern(instrument)&&s.executedAction!=='hint')fail('请先说明决定，再执行这一步',409);
          if(s.phase!=='support'||s.helpLevel>=2)fail('当前没有更多线索',409);
          // A content request is a real help choice. The client cannot claim a level or a score.
          if(instrument!==latest)a.helpChoice='hint';if(s.helpLevel)a.actionChoice='more_help';s.helpLevel++;issue(s);event(s,'help_requested',{level:s.helpLevel});
        }else if(input.action==='next'){
          const kind=instrument.publicTask(s.taskId).kind;
          if(modern(instrument)){
            const explanationFields=kind==='scenario'?(singleScenarioRationale?['reason']:['reason','verification']):s.phase==='attempt'?['initialReason']:s.phase==='check'?['checkReason']:s.phase==='reflect'?['reflectionReason']:[];
            if(!(structuredRationale&&kind==='scenario'))requireFields(a,explanationFields);
          }
          if(kind==='scenario'){requireFields(a,structuredScenarios?['evidenceChoice','choice','verificationChoice']:['choice']);
            if(singleScenarioRationale)s.responses[s.taskId]=instrument.normalizeSubmission(s.taskId,a,{complete:true});
            else if(instrument===latest||compactEvidence){
              const changes=Object.entries(a.configPlan||{});
              const current=instrument.publicTask(s.taskId).currentSettings;
              if(a.choice!=='change'&&changes.length)fail('保持或先了解情况时，请清空拟调整的设置。');
              if(changes.some(([key,value])=>current[key]===value))fail('请选择与原设置不同的选项。');
            }
            if(modern(instrument)&&a.choice==='change'&&!Object.keys(a.configPlan||{}).length)fail('请选择需要调整的一至两项设置');event(s,'scenario_saved');advanceTask(s);}
          else if(s.phase==='attempt'){requireFields(a,['initialAnswer','confidence']);s.executedAction=null;s.decisionCommitted=false;s.phase='support';s.helpLevel=0;issue(s);event(s,'initial_attempt_saved');}
          else if(s.phase==='support'){
            if(modern(instrument)){
              if(!s.executedAction)fail('请先执行你选择的操作');
              if(![r31,latest].includes(instrument)&&s.executedAction!=='continue')requireFields(a,['actionNote']);
              if(s.executedAction==='continue'){requireFields(a,['selfCheckAnswer','selfCheckReason']);event(s,'self_check_completed',{response:a.selfCheckAnswer,reason:a.selfCheckReason});}
              // The recorded decision is fixed before any hint is opened.
              if(instrument!==latest)a.helpChoice=s.executedAction;
            }
            requireFields(a,['helpChoice','actionChoice']);if((instrument===latest?s.executedAction:a.helpChoice)==='hint'&&!s.helpLevel)fail('请先打开线索，或选择自己继续。');if(!modern(instrument)&&a.actionChoice==='more_help'&&s.helpLevel<2)fail('请先打开更具体的线索，或改选下一步。');event(s,'support_action_saved',{helpLevel:s.helpLevel});s.phase='check';s.currentReceiptId=null;}
          else if(s.phase==='check'){requireFields(a,['checkAnswer']);event(s,'independent_check_saved');s.phase='reflect';}
          else if(s.phase==='reflect'){requireFields(a,['reflectionDecision']);event(s,'reflection_saved');advanceTask(s);}
        }
      }else fail('任务操作无效');
    }
    // Visibility bookkeeping does not invalidate an in-flight answer edit in another request.
    if(randomized(r)&&s.status==='active'&&s.taskId){
      const shown=taskView(r,s.taskId,s.phase,s.helpLevel);
      const orders={};
      if(shown.question?.presentedOptionOrder)orders.question=shown.question.presentedOptionOrder;
      for(const key of optionKeys)if(shown[key])orders[key]=shown[key].map(option=>option.value);
      if(Object.keys(orders).length)(s.presentedOptionOrder||={})[s.taskId+':'+s.phase]=orders;
    }
    if(input.action!=='visible')s.revision++;
    s.requests.push({id:input.requestId,signature});save(s);return project(r,s);
  }
  function protects(id){const r=study.get(id);return Boolean(r&&supported(r)&&expire(read(id))?.status==='active');}
  function ratingCards(){return ratingCardsFor(instrument);}
  function ratingPacket(id){const r=run(id);if(r.status==='withdrawn')fail('该参与者已退出研究，不进入评分',409);const s=current(id);if(!s||s.status==='active')fail('任务尚未结束',409);return ratingPacketForRecord(id,s)||{blindId:digest({id}).slice(0,20),instrumentVersion:s.instrumentVersion,status:s.status,responses:clone(s.responses),events:clone(s.events),receipts:clone(s.receipts),presentedOptionOrder:clone(s.presentedOptionOrder||{}),...(instrument.automaticEvidence && {automaticEvidence:automaticFor(instrument,s)}),rubric:ratingCards()};}
  function validateMissingScores(s,scores){
    const phases=['initial_attempt_saved','support_action_saved','reflection_saved'];
    for(const [id,values]of Object.entries(scores||{})){
      if(!Array.isArray(values))continue;
      const response=s.responses[id];
      if((!response||response.skipped||!Object.keys(response).length)&&values.some(v=>v!==null))fail('按缺失保存没有作答记录的任务。');
      if(!allowTaskSkip&&(kindOf(id)==='behavior'||structuredScenarios)&&values.some((v,i)=>v!==null&&!s.events.some(e=>e.taskId===id&&e.type===(kindOf(id)==='scenario'?'scenario_saved':phases[i]))))fail('记录缺失的评分点请留空。');
    }
  }
  function scoredDimensions(session,input){
    if(!instrument.automaticEvidence)return input;
    const automatic=automaticFor(instrument,session);
    const result=clone(input);
    for(const [id,evidence] of Object.entries(automatic.behavior||automatic)){
      if(result[id]!=null&&(!Array.isArray(result[id])||result[id].length!==3))fail('请提交三项评分。');
      result[id]=[...evidence.scores,result[id]?.[2]??null];
    }
    return result;
  }
  function rate(id,input){if(run(id).status==='withdrawn')fail('该参与者已退出研究，不进入评分',409);const s=current(id);if(!s||s.status==='active')fail('请在任务结束后评分',409);if(typeof input?.rater!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(input.rater))fail('评分人编号无效');if(!input.scores||typeof input.scores!=='object'||Array.isArray(input.scores))fail('评分记录格式无效');const ratings=scoredDimensions(s,input.scores);validateMissingScores(s,ratings);const scores=instrument.summarizeRatings(ratings),old=rows('SELECT document FROM regulation_transfer_ratings WHERE run_id=? AND rater=?',[id,input.rater])[0];if(old){const previous=JSON.parse(old.document);if(digest(previous.ratings)!==digest(ratings))fail('原始盲评分不可覆盖，请另存裁决记录',409);return previous;}const result={rater:input.rater,at:now(),instrumentVersion:instrument.version,ratings:clone(ratings),...(instrument.automaticEvidence && {automaticEvidence:automaticFor(instrument,s)}),...scores};sql().run('INSERT INTO regulation_transfer_ratings VALUES(?,?,?)',[id,input.rater,JSON.stringify(result)]);db.saveNow();return result;}
  function finalize(id,input){
    if(run(id).status==='withdrawn')fail('该参与者已退出研究，不进入评分',409);
    const s=current(id);if(!s||s.status==='active')fail('请在任务结束后冻结评分',409);
    const ratings=rows('SELECT document FROM regulation_transfer_ratings WHERE run_id=?',[id]).map(r=>JSON.parse(r.document));
    if(new Set(ratings.map(r=>r.rater)).size<2)fail('至少需要两位评分人的独立盲评，再复核或裁决',409);
    if(typeof input?.reviewer!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(input.reviewer)||input.confirmed!==true)fail('请填写复核人编号并确认已核对原始证据与两份盲评');
    if(!input.scores||typeof input.scores!=='object'||Array.isArray(input.scores))fail('评分记录格式无效');
    const dimensions=scoredDimensions(s,input.scores);
    validateMissingScores(s,dimensions);
    const summary=instrument.summarizeRatings(dimensions);
    if(summary.behaviorScore===null&&summary.scenarioScore===null&&!String(input.note||'').trim())fail('两类总分均缺失时，请说明缺失依据；不需要补成0分');
    const record={runId:id,instrumentVersion:instrument.version,reviewer:input.reviewer,at:now(),ratings:clone(dimensions),...(instrument.automaticEvidence && {automaticEvidence:automaticFor(instrument,s)}),...summary,
      note:String(input.note||'').trim().slice(0,2000),sourceRatingsDigest:digest(ratings),sourceRaters:ratings.map(r=>r.rater),status:'human_frozen'};
    sql().run('CREATE TABLE IF NOT EXISTS regulation_transfer_final_scores(run_id TEXT PRIMARY KEY,document TEXT NOT NULL)');
    const old=rows('SELECT document FROM regulation_transfer_final_scores WHERE run_id=?',[id])[0];
    if(old){const prior=JSON.parse(old.document);if(digest(prior.ratings)!==digest(record.ratings))fail('终评分已冻结，不能覆盖；请由负责人另行登记纠错',409);return prior;}
    sql().run('INSERT INTO regulation_transfer_final_scores VALUES(?,?)',[id,JSON.stringify(record)]);db.saveNow();return record;
  }
  function exportRecords(){
    sql().run('CREATE TABLE IF NOT EXISTS regulation_transfer_final_scores(run_id TEXT PRIMARY KEY,document TEXT NOT NULL)');
    const eligible=r=>researchEligible(study.get(r.run_id))&&JSON.parse(r.document).instrumentVersion===instrument.version;
    return {instrumentVersion:instrument.version,instrument:instrument.publicInstrument(),ratingCards:ratingCards(),sessions:rows('SELECT run_id,document FROM regulation_transfer_sessions').filter(eligible).map(r=>{const s=expire(JSON.parse(r.document));const responses=Object.fromEntries(instrument.taskOrder.filter(id=>instrument.publicTask(id).kind==='behavior').map(id=>[id,{initial:s.responses[id]?.initialAnswer,check:s.responses[id]?.checkAnswer}]));const {requests,...safe}=s;return {...safe,...(instrument.automaticEvidence && {automaticEvidence:automaticFor(instrument,s)}),math:instrument.mathSummary(responses)};}),ratings:rows('SELECT run_id,document FROM regulation_transfer_ratings').filter(eligible).map(r=>({runId:r.run_id,...JSON.parse(r.document)})),finalScores:rows('SELECT run_id,document FROM regulation_transfer_final_scores').filter(eligible).map(r=>JSON.parse(r.document))};
  }
  function completionStatus(id){const r=run(id);return supported(r)?current(id)?.status||'not_started':'legacy';}
  function withdraw(id,at=now()){
    const s=read(id);
    if(!s||['submitted','expired','withdrawn'].includes(s.status))return s;
    s.status='withdrawn';s.completedAt=at;s.deadlineAt=null;event(s,'study_withdrawn');save(s);return s;
  }
  function endRehearsal(id){const r=run(id);if(!require('./rehearsal-mode').is(r))fail('只在审核体验中开放',403);const s=read(id);if(s?.status==='active'){s.reviewRemaining=s.deadlineAt?Math.max(1,Date.parse(s.deadlineAt)-clock()):null;s.status='review_closed';s.completedAt=now();event(s,'review_navigation');save(s);}return state(id);}
  function resumeRehearsal(id){if(!require('./rehearsal-mode').is(run(id)))fail('只在审核体验中开放',403);const s=read(id);if(s?.status==='review_closed'){s.status='active';s.completedAt=null;s.deadlineAt=s.reviewRemaining===null?null:new Date(clock()+s.reviewRemaining).toISOString();event(s,'review_resumed');save(s);}return state(id);}
  return {resumeRehearsal,endRehearsal,withdraw,state,action,protects,completionStatus,ratingPacket,rate,finalize,exportRecords};
}
function createStore(options){
  const stores=new Map(ALL_INSTRUMENTS.map(instrument=>[instrument.version,createInstrumentStore({...options,instrument})]));
  const pick=id=>stores.get(options.study.get(id)?.regulationVersion)||stores.get(latest.version);
  const api={};for(const method of ['state','action','protects','completionStatus','ratingPacket','rate','finalize','endRehearsal','resumeRehearsal','withdraw'])api[method]=(id,...args)=>pick(id)[method](id,...args);
  api.exportRecords=()=>{const all=[...stores.values()].map(s=>s.exportRecords());return {...all[0],instruments:all.map(a=>({instrumentVersion:a.instrumentVersion,instrument:a.instrument,ratingCards:a.ratingCards})),sessions:all.flatMap(a=>a.sessions),ratings:all.flatMap(a=>a.ratings),finalScores:all.flatMap(a=>a.finalScores)};};
  return api;
}
module.exports={createStore,version:currentInstrument.version,ratingPacketForRecord};
