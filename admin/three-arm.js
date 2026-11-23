(function(){
  'use strict';
  const host=document.getElementById('study-admin-content'),status=document.getElementById('study-admin-status');let token='';
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  function button(text,fn){const b=el('button',text);b.type='button';b.onclick=async()=>{b.disabled=true;status.textContent='正在读取，请稍候…';try{await fn();if(status.textContent==='正在读取，请稍候…')status.textContent='';}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};return b;}
  async function request(path='',body){const r=await fetch('api/admin/three-arm'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const p=await r.json();if(!r.ok)throw new Error(p.message||'读取失败');return p.data;}
  function download(name,data){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'})),a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  function csv(name,rows){if(!rows.length){status.textContent='没有符合条件的记录。';return;}const keys=[...new Set(rows.flatMap(r=>Object.keys(r)))],text=[keys,...rows.map(r=>keys.map(k=>typeof r[k]==='object'&&r[k]!==null?JSON.stringify(r[k]):r[k]))].map(r=>r.map(AdminCsv.csvCell).join(',')).join('\r\n'),url=URL.createObjectURL(new Blob(['\uFEFF'+text],{type:'text/csv;charset=utf-8'})),a=el('a');a.href=url;a.download=name+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  async function load(){const {protocol:p,registrationLinksEnabled=true}=await request();host.replaceChildren();document.getElementById('study-admin-login').hidden=true;
    const section=el('section');section.append(el('h2','三组共同默认配置'),el('p','A固定；B 可配置并查看系统串联的学习记录；A 和 C 按共同指引自行回顾。B、C修改规则相同。体验与正式记录分别保存。'));
    const list=el('ul');for(const [id,description]of LearnerPreferences.behaviorSummary(p.answers))list.append(el('li',id+'：'+description));section.append(list,el('p',p.teacherReview.status==='approved'?`已由 ${p.teacherReview.reviewer} 于 ${new Date(p.teacherReview.at).toLocaleString('zh-CN')} 确认。`:'尚未完成教师确认。三个体验入口可使用，正式随机分组入口等待确认。'));
    if(p.consentDocument){const details=el('details');details.append(el('summary','问卷星签署与网站核验'));for(const [title,text] of p.consentDocument.sections)details.append(el('h3',title),el('p',text));details.append(el('p','签署原件保存在问卷星。网站分别保存核验回执与学习记录。'));section.append(details);}
    if(p.teacherReview.status!=='approved'){
      const name=el('input');name.placeholder='审阅教师或负责人姓名';name.setAttribute('aria-label','配置审阅人');const note=el('textarea');note.placeholder='确认依据或说明';note.setAttribute('aria-label','配置审阅说明');const label=el('label'),check=el('input');check.type='checkbox';label.append(check,document.createTextNode('我已实际审阅以上六项共同默认配置，确认适合本次教学任务'));section.append(name,note,label,button('记录教师确认并开放正式入口',async()=>{await request('/baseline',{reviewer:name.value,note:note.value,confirmed:check.checked});await load();}));
    }
    const links=el('p');for(const [arm,text]of [['A','A组体验'],['B','B组体验'],['C','C组体验'],['assigned','正式统一入口']]){const a=el('a',text);a.href='./?study='+arm;a.target='_blank';a.style.marginRight='16px';links.append(a);}section.append(links);host.append(section);
    const wjx=el('section'),ref=el('input'),version=el('input'),session=el('input'),verified=el('input'),check=el('label'),out=el('output'),link=el('textarea');
    link.readOnly=true;link.rows=3;link.setAttribute('aria-label','一次性注册链接');link.placeholder='生成后复制这条链接发给一名被试';
    wjx.append(el('h2','问卷星入组核验'),el('p',registrationLinksEnabled?'核对签署记录后生成个人一次性注册链接。':'核对签署记录后领取 CQ 编号，与一次性注册邀请码一并交给参与者。'));
    const cohort=el('select'),cohortLabel=el('label','登记用途');cohort.append(new Option('请选择用途',''),new Option('预实验','human_pilot'),new Option('正式实验','formal'));cohort.required=true;cohortLabel.append(cohort);wjx.append(cohortLabel);
    for(const [name,input] of [['问卷星答卷流水号',ref],['签署的同意书版本',version],['首日场次编号',session]]){const label=el('label',name);label.append(input);wjx.append(label);}
    for(const field of [ref,version,session,cohort])field.addEventListener('input',()=>{verified.checked=false;out.textContent='';});
    verified.type='checkbox';check.append(verified,document.createTextNode('我已核对该参与者满足入组条件，并已签署完整的知情同意书。'));
    if(!registrationLinksEnabled){
      wjx.append(check,button('取得 CQ 编号',async()=>{out.textContent='';const result=await request('/wjx-code',{receiptRef:ref.value,version:version.value,sessionId:session.value,dataUse:cohort.value,verified:verified.checked});out.textContent=result.code+(result.claimed?'（已绑定）':'（待使用）');}),out);
    }else wjx.append(check,button('生成一次性注册链接',async()=>{out.textContent='';link.value='';const result=await request('/registration-link',{receiptRef:ref.value,version:version.value,sessionId:session.value,dataUse:cohort.value,verified:verified.checked});out.textContent=result.code+' · 有效至 '+new Date(result.expiresAt).toLocaleString('zh-CN');link.value=new URL(result.registrationUrl,location.href).href;}),button('复制链接',async()=>{if(!link.value)throw Error('请先生成注册链接。');try{await navigator.clipboard.writeText(link.value);}catch{link.focus();link.select();if(!document.execCommand('copy'))throw Error('请选中链接后复制。');}status.textContent='注册链接已复制。';}),out,link);host.append(wjx);
    const materials=el('a','审阅全部实验材料');materials.href='flow-test#materials';host.append(materials);
    host.append(button('导出本站三组全库（含预实验）',async()=>download('三组实验记录-'+new Date().toISOString().slice(0,10)+'.json',await request('/export'))),button('导出实名同意记录（单独保管）',async()=>download('实名同意记录-'+new Date().toISOString().slice(0,10)+'.json',await request('/consents'))),button('数据核查与逐表导出',dataTools),button('研究指标与缺失分析',analysis),button('学生交互证据回放',interactionTimeline),button('查看介入与静默回放',replay),button('数学简答盲评与终评分',mathRating),button('当天情境题盲评与终评分',scenarioRating),button('打开匿名调节迁移评分',regulationRating),button('复核并冻结调节终评分',finalizeRatings),button('打开匿名配置判断评分',rating),button('退出管理',()=>{token='';host.replaceChildren();document.getElementById('study-admin-login').hidden=false;}));
  }
  async function analysis(){
    host.replaceChildren(el('p','正在读取所需目录…'),button('返回管理',load));
    const exported=await request('/catalog');host.replaceChildren(el('h2','研究指标与缺失分析'),button('返回管理',load));
    const mode=el('select'),version=el('select'),content=el('section');mode.setAttribute('aria-label','分析数据来源');mode.append(new Option('正式记录','formal'),new Option('体验记录','preview'));version.setAttribute('aria-label','分析协议版本');for(const p of exported.protocols)version.append(new Option(p.id+(p.fingerprint===exported.protocol.fingerprint?'（当前）':''),p.fingerprint));version.value=exported.protocol.fingerprint;
    const labels={behaviorScore:'行为调节（0–12）',scenarioScore:'配置情境判断',sameDayTimingScore:'当天时机情境（0–6）',sameDayInitiativeScore:'当天支持方式情境（0–6）',preScore:'前测已冻结总分',postScore:'后测已冻结总分',preObjectiveScore:'前测客观部分',postObjectiveScore:'后测客观部分',retentionScore:'保持总分',transferScore:'近迁移总分',autonomy:'自主需要满足（1–5）',competence:'能力需要满足（1–5）',baselineEfficacy:'学习前任务自我效能（1–5）',finalEfficacy:'学习后任务自我效能（1–5）',configurationObservedSeconds:'配置观察用时（秒；心跳估计）',configurationWallSeconds:'已完成配置段墙钟用时（秒；含空闲）'};
    let revision=0;async function refresh(){const current=++revision;content.replaceChildren(el('p','正在读取…'));const data=await request('/analysis?mode='+mode.value+'&fingerprint='+encodeURIComponent(version.value));if(current!==revision)return;content.replaceChildren();
      const primary=data.primaryOutcome==='behavior_12'?'首要指标：三天后行为调节0–12分；主要比较：B组与C组。':'所选历史协议的首要指标请核对原方案。';content.append(el('p',`当前筛选：${data.counts.assigned} 位分配参与者；${data.counts.finalScores} 份调节终评分已冻结。${primary}`));for(const note of data.notes)content.append(el('p',note));
      content.append(button('下载完整分析包 JSON',()=>download('三组分析包-'+data.mode+'.json',data)),button('下载参与者分析表 CSV',()=>csv('三组参与者分析-'+data.mode,data.participants)),button('下载问卷逐项长表 CSV',()=>csv('三组问卷长表-'+data.mode,data.surveyRows)),button('下载六维设置选择 CSV',()=>csv('六维设置选择-'+data.mode,data.configurationRows||[])),button('下载两次回顾体验 CSV',()=>csv('回顾体验-'+data.mode,data.reviewExperienceRows||[])),button('下载调节独立评分长表 CSV',()=>csv('三组调节独立评分-'+data.mode,data.ratings)),button('下载数学独立评分长表 CSV',()=>csv('三组数学独立评分-'+data.mode,data.mathRatingRows)),button('下载当天情境独立评分长表 CSV',()=>csv('当天情境独立评分-'+data.mode,data.scenarioRatingRows)),button('下载字段与分析计划',()=>download('三组字段与分析计划.json',{dictionary:data.dictionary,analysisPlan:data.analysisPlan})));
      const table=el('table'),head=el('thead'),tr=el('tr');for(const name of ['指标','组别','已分配人数','有效分数人数','缺失人数','按设计不适用','平均数','标准差'])tr.append(el('th',name));head.append(tr);table.append(head);const body=el('tbody');
      for(const key of (data.displayMetrics||Object.keys(labels)))for(const group of data.groups){const label=labels[key]||key,metric=group.metrics[key],row=el('tr');for(const cell of [label,group.arm,group.assignedN,metric.n,metric.missing,metric.notApplicable||0,metric.mean===null?'—':metric.mean.toFixed(2),metric.sd===null?'—':metric.sd.toFixed(2)])row.append(el('td',String(cell)));body.append(row);}table.append(body);content.append(table);
      if(data.manipulationChecks?.length){
        content.append(el('h3','操控识别：单独计数'),el('p','这些题只核对参与者是否识别分配条件。匹配、不匹配、不记得和未答分别保留，不计入学习分，也不用于剔除参与者或重分组。'),button('下载操控识别逐项原答 CSV',()=>csv('操控识别原答-'+data.mode,data.manipulationRows)));
        const checks=el('table'),head=el('thead'),titles=el('tr');for(const title of ['题目','组别','人数','匹配','不匹配','不记得','未答','需核对','按设计不适用'])titles.append(el('th',title));head.append(titles);checks.append(head);const body=el('tbody');
        for(const check of data.manipulationChecks)for(const group of check.byArm){const row=el('tr'),c=group.counts;for(const value of [check.question,group.arm,group.assignedN,c.matched,c.not_matched,c.no_recall,c.missing,c.source_unverified+c.invalid_response,c.structurally_not_applicable])row.append(el('td',String(value)));body.append(row);}checks.append(body);content.append(checks);
      }
      if(data.dimensionExperiences?.length){
        const rows=data.dimensionExperiences.flatMap(item=>item.byArm.map(group=>({dimension:item.dimension,itemId:item.itemId,question:item.question,...group})));
        content.append(el('h3','六维主动帮助的实际体验'),el('p','按每项设置和实验组分别查看有效评分分布。没有经历相应帮助的人单列，不计入五级评分。'),button('下载六维体验分布 CSV',()=>csv('六维帮助体验-'+data.mode,rows)));
        const table=el('table'),head=el('thead'),header=el('tr');
        for(const title of ['设置与体验题','组别','分配人数','有效人数','1','2','3','4','5','无相应经历','未答','需核对','设计不适用'])header.append(el('th',title));
        head.append(header);table.append(head);const tbody=el('tbody');
        for(const item of rows){const row=el('tr');for(const value of [item.dimension+' · '+item.question,item.arm,item.assignedN,item.ratedN,item.rating1,item.rating2,item.rating3,item.rating4,item.rating5,item.noExperience,item.missing,item.needsReview,item.notApplicableByDesign])row.append(el('td',String(value)));tbody.append(row);}table.append(tbody);content.append(table);
      }
      const plan=el('details');plan.append(el('summary','计划比较、统计方法与解释边界'),el('pre',JSON.stringify(data.analysisPlan,null,2)));content.append(plan);
      const flags=el('details');flags.append(el('summary','逐参与者核查提示'));for(const row of data.participants)flags.append(el('p',`${row.runId.slice(-8)} · ${row.arm}组 · ${row.ratingStatus} · ${row.qualityFlags||'摘要未发现缺项；仍须人工核查'}`));content.append(flags);
    }
    const update=()=>refresh().catch(e=>{status.textContent=e.message;});mode.onchange=version.onchange=update;host.append(mode,version,content);await refresh();
  }
  async function mathRating(){
    host.replaceChildren(el('p','正在读取所需目录…'),button('返回管理',load));
    const exported=await request('/catalog');host.replaceChildren(el('h2','数学简答盲评与终评分'),el('p','逐条核对学生原回答和四项量规。独立盲评不显示组别、模型分数或其他评分人的分数；每条至少两份独立评分后，由负责人复核冻结。未作答保留缺失。'),button('返回管理',load));
    const mode=el('select'),version=el('select'),workflow=el('select'),identity=el('input'),selector=el('select'),content=el('section');
    mode.setAttribute('aria-label','数学评分数据来源');mode.append(new Option('正式记录','formal'),new Option('预实验记录','human_pilot'),new Option('体验记录','preview'));version.setAttribute('aria-label','数学评分协议');for(const p of exported.protocols)version.append(new Option(p.id,p.fingerprint));version.value=exported.protocol.fingerprint;
    workflow.setAttribute('aria-label','数学评分工作');workflow.append(new Option('独立盲评','rate'),new Option('负责人复核与冻结','finalize'));identity.placeholder='评分人 / 复核人编号';identity.setAttribute('aria-label','数学评分人员编号');selector.setAttribute('aria-label','选择匿名数学作答');
    function reset(){const ids=new Set(exported.runs.filter(r=>(mode.value==='preview'?r.mode==='preview':(r.dataUse||r.mode)===mode.value)&&r.protocolFingerprint===version.value).map(r=>r.id));selector.replaceChildren(new Option('请选择匿名作答',''));for(const row of exported.mathResponses.filter(r=>ids.has(r.user_id)&&r.question_type==='short_answer'&&['pre','post'].includes(r.phase)))selector.append(new Option('作答 '+String(row.id).slice(-12),JSON.stringify([row.user_id,row.id])));content.replaceChildren();}
    mode.onchange=version.onchange=reset;workflow.onchange=()=>content.replaceChildren();reset();
    host.append(mode,version,workflow,identity,selector,button('打开这条作答',async()=>{
      if(!selector.value)throw Error('请选择作答');const [runId,recordId]=JSON.parse(selector.value),packet=await request('/math-rating?runId='+encodeURIComponent(runId)+'&recordId='+encodeURIComponent(recordId));content.replaceChildren(el('h3','匿名作答 '+packet.blindId),el('p',packet.question.question),el('p','学生回答：'+(packet.response||'未作答')),el('p','参考解释：'+packet.question.referenceAnswer));
      if(workflow.value==='finalize'){const details=el('details');details.append(el('summary','查看独立评分与依据'),el('pre',JSON.stringify(packet.ratings,null,2)));content.append(details);}
      if(packet.final){content.append(el('p',`本条终评分已冻结：${packet.final.score??'缺失'} / ${packet.final.maxScore}。`));return;}
      const scores=packet.question.rubric.map(()=>null);for(const [i,item]of packet.question.rubric.entries()){const label=el('label',item.criterion),select=el('select');select.setAttribute('aria-label','评分点 '+(i+1));select.append(new Option('缺失',''));for(let n=0;n<=item.points;n++)select.append(new Option(String(n),String(n)));select.onchange=()=>scores[i]=select.value===''?null:Number(select.value);label.append(select);content.append(label);}
      const note=el('textarea'),confirmed=el('input'),label=el('label');note.placeholder='对应学生原文的给分依据；复核时说明分歧处理';note.setAttribute('aria-label','数学评分依据');confirmed.type='checkbox';label.append(confirmed,document.createTextNode('已核对学生原回答、评分量规与两份独立评分'));content.append(note);if(workflow.value==='finalize')content.append(label);
      content.append(button(workflow.value==='finalize'?'冻结本条终评分':'保存本条独立盲评',async()=>{const action=workflow.value,record=await request(action==='finalize'?'/math-finalize':'/math-rating',{runId,recordId,responseFingerprint:packet.responseFingerprint,scores,note:note.value,...(action==='finalize'?{reviewer:identity.value.trim(),confirmed:confirmed.checked}:{rater:identity.value.trim()})});status.textContent=`已保存：${record.score??'缺失'} / ${record.maxScore}。`;content.replaceChildren(el('p','本条已保存。请选择下一条作答。'));}));
    }),content);
  }
  async function scenarioRating(){
    host.replaceChildren(el('p','正在读取所需目录…'),button('返回管理',load));
    const exported=await request('/catalog');host.replaceChildren(el('h2','当天情境题盲评与终评分'),el('p','此入口只列出冻结协议曾实际收集当天情境题的历史问卷。r26正式和普通体验均不收集这两题，预试材料也不代入这里。历史两题分别为0–6分，不与三天后情境判断合并。保持设置和调整设置都可得分，关键是理解、证据和检验计划。独立盲评不显示组别、模型分数或其他评分人的分数；每条至少两份独立评分后，由负责人复核冻结。未作答保留缺失。'),button('返回管理',load));
    const mode=el('select'),version=el('select'),workflow=el('select'),identity=el('input'),selector=el('select'),content=el('section');
    mode.setAttribute('aria-label','情境评分数据来源');mode.append(new Option('正式记录','formal'),new Option('预实验记录','human_pilot'),new Option('体验记录','preview'));version.setAttribute('aria-label','情境评分协议');for(const p of exported.protocols)version.append(new Option(p.id,p.fingerprint));version.value=exported.protocol.fingerprint;
    workflow.setAttribute('aria-label','情境评分工作');workflow.append(new Option('独立盲评','rate'),new Option('负责人复核与冻结','finalize'));identity.placeholder='评分人 / 复核人编号';identity.setAttribute('aria-label','情境评分人员编号');selector.setAttribute('aria-label','选择匿名情境作答');
    function reset(){const ids=new Set(exported.runs.filter(r=>(mode.value==='preview'?r.mode==='preview':(r.dataUse||r.mode)===mode.value)&&r.protocolFingerprint===version.value).map(r=>r.id));selector.replaceChildren(new Option('请选择匿名作答',''));for(const row of (exported.scenarioResponses||[]).filter(r=>ids.has(r.runId)))selector.append(new Option('作答 '+String(row.runId).slice(-12)+' · '+(row.itemId==='scenario_timing'?'介入时机':'支持方式'),JSON.stringify([row.runId,row.itemId])));content.replaceChildren(el('p',selector.options.length===1?'所选协议没有可评分的当天情境题。r26按设计不收集；历史记录请选择对应版本。':'请选择匿名作答，打开后可核对该轮冻结的原题与原回答。'));}
    mode.onchange=version.onchange=reset;workflow.onchange=()=>content.replaceChildren();reset();
    host.append(mode,version,workflow,identity,selector,button('打开这条作答',async()=>{
      if(!selector.value)throw Error('请选择作答');const [runId,itemId]=JSON.parse(selector.value),packet=await request('/scenario-rating?runId='+encodeURIComponent(runId)+'&itemId='+encodeURIComponent(itemId));content.replaceChildren(el('h3','匿名作答 '+packet.blindId),el('p',packet.question.text),el('p','学生回答：'+(packet.response||'未作答')),el('p','参考解释：'+packet.question.scoringGuide));
      if(workflow.value==='finalize'){const details=el('details');details.append(el('summary','查看独立评分与依据'),el('pre',JSON.stringify(packet.ratings,null,2)));content.append(details);}
      if(packet.final){content.append(el('p',`本条终评分已冻结：${packet.final.score??'缺失'} / ${packet.final.maxScore}。`));return;}
      const scores=packet.rubric.map(()=>null);for(const [i,item]of packet.rubric.entries()){const label=el('label',item[0]+'：'+item[1]),select=el('select');select.setAttribute('aria-label','评分点 '+(i+1));select.append(new Option('缺失',''));for(let n=0;n<=2;n++)select.append(new Option(String(n),String(n)));select.onchange=()=>scores[i]=select.value===''?null:Number(select.value);label.append(select);content.append(label);}
      const note=el('textarea'),confirmed=el('input'),label=el('label');note.placeholder='对应学生原文的给分依据；复核时说明分歧处理';note.setAttribute('aria-label','情境评分依据');confirmed.type='checkbox';label.append(confirmed,document.createTextNode('已核对学生原回答、评分量规与两份独立评分'));content.append(note);if(workflow.value==='finalize')content.append(label);
      content.append(button(workflow.value==='finalize'?'冻结本条终评分':'保存本条独立盲评',async()=>{const action=workflow.value,record=await request(action==='finalize'?'/scenario-finalize':'/scenario-rating',{runId,itemId,responseFingerprint:packet.responseFingerprint,scores,note:note.value,...(action==='finalize'?{reviewer:identity.value.trim(),confirmed:confirmed.checked}:{rater:identity.value.trim()})});status.textContent=`已保存：${record.score??'缺失'} / ${record.maxScore}。`;content.replaceChildren(el('p','本条已保存。请选择下一条作答。'));}));
    }),content);
  }
  async function dataTools(){
    host.replaceChildren(el('p','正在读取所需目录…'),button('返回管理',load));
    const bundle=await request('/data-summary'),manifest=bundle.manifest;host.replaceChildren(el('h2','数据核查与逐表导出'),button('返回管理',load));
    for(const note of manifest.notes)host.append(el('p',note));
    host.append(el('p',`共 ${bundle.runs.length} 个学习轮次；本次导出时间 ${new Date(manifest.exportedAt).toLocaleString('zh-CN')}。`));
    const mode=el('select');mode.setAttribute('aria-label','导出数据来源');mode.append(new Option('正式记录','formal'),new Option('预实验记录','human_pilot'),new Option('体验记录','preview'));
    const version=el('select');version.setAttribute('aria-label','导出协议版本');for(const p of bundle.protocols)version.append(new Option(p.id+(p.fingerprint===bundle.protocol.fingerprint?'（当前）':''),p.fingerprint));version.value=bundle.protocol.fingerprint;
    const rows=()=>manifest.summaries.filter(r=>(mode.value==='preview'?r.mode==='preview':(r.dataUse||r.mode)===mode.value)&&r.protocolFingerprint===version.value),ids=()=>new Set(rows().map(r=>r.runId));
    const table=el('select');table.setAttribute('aria-label','导出记录表');for(const [name,count]of Object.entries(manifest.rowCounts))table.append(new Option(`${name} · 全部 ${count} 条`,name));
    host.append(mode,version,button('下载轮次核查摘要 CSV',()=>csv('三组轮次核查-'+mode.value,rows())),button('下载摘要字段说明',()=>download('三组摘要字段说明.json',manifest.dictionary)),table,button('下载所选原始表 CSV',async()=>csv('三组原始记录-'+table.value+'-'+mode.value,await request('/data-table?mode='+mode.value+'&fingerprint='+encodeURIComponent(version.value)+'&table='+encodeURIComponent(table.value)))));
    const quality=el('section');function refresh(){quality.replaceChildren(el('h3','当前筛选的完整性提示'));for(const r of rows())quality.append(el('p',`${r.runId.slice(-8)} · ${r.arm}组 · 前测 ${r.preItems} / 形成测 ${r.formativeItems} / 后测 ${r.postItems} 题 · ${r.qualityFlags||'摘要未发现缺项；仍需检查原始记录'}。`));if(!rows().length)quality.append(el('p','当前版本暂无此类记录。'));}mode.onchange=version.onchange=refresh;refresh();host.append(quality);
    const section=el('section');section.append(el('h3','记录主试协助与程序偏差'),el('p','只写事实和处理情况，不填写姓名、联系方式或无关隐私。此记录不修改学生答案；退出意愿须由负责人按同意书另行处理。'));
    const run=el('select');run.setAttribute('aria-label','协助对应学习轮次');run.append(new Option('请选择学习轮次',''));for(const r of bundle.runs)run.append(new Option(`${r.id.slice(-8)} · ${r.dataUse==='human_pilot'?'预实验':r.dataUse==='team_test'||r.mode==='preview'?'内测':'正式'} · ${r.arm}组`,r.id));
    const category=el('select');category.setAttribute('aria-label','主试记录类型');for(const [key,label]of [['technical','技术协助'],['procedure','程序偏差'],['interruption','外界中断'],['withdrawal','退出意愿']])category.append(new Option(label,key));
    const operator=el('input');operator.placeholder='主试编号';operator.setAttribute('aria-label','主试编号');const note=el('textarea');note.placeholder='发生时间、持续多久、事实与处理；不要抄录学生的解题内容';note.setAttribute('aria-label','主试事实记录');note.maxLength=2000;let requestId=crypto.randomUUID();
    section.append(run,category,operator,note,button('保存主试记录',async()=>{await request('/observation',{runId:run.value,category:category.value,operator:operator.value,note:note.value,requestId,reportedAt:new Date().toISOString()});note.value='';requestId=crypto.randomUUID();status.textContent='主试记录已保存，并纳入完整研究记录导出。';}));host.append(section);
  }
  async function interactionTimeline(){
    host.replaceChildren(el('p','正在读取所需目录…'),button('返回管理',load));
    const exported=await request('/catalog');host.replaceChildren(el('h2','学生交互证据回放'),button('返回管理',load));
    host.append(el('p','按学生轮次查看实际操作、完整对话、等待与取消、独立检验和退出。这里是事件记录，不是屏幕录像；分析介入决策时请使用单独的“介入与静默回放”，避免把事后结果带入决策输入。'));
    const mode=el('select'),version=el('select'),run=el('select'),category=el('select'),search=el('input'),list=el('section'),controls=el('div');
    mode.setAttribute('aria-label','交互回放数据来源');mode.append(new Option('正式记录','formal'),new Option('体验记录','preview'));
    version.setAttribute('aria-label','交互回放协议版本');for(const p of exported.protocols)version.append(new Option(p.id,p.fingerprint));version.value=exported.protocol.fingerprint;
    run.setAttribute('aria-label','交互回放学习轮次');category.setAttribute('aria-label','交互回放类别');search.type='search';search.placeholder='搜索题号、操作或对话内容';search.setAttribute('aria-label','搜索交互回放');
    let data=null,pageIndex=0,readRevision=0;
    function invalidate(){readRevision++;data=null;list.replaceChildren();controls.replaceChildren();}
    function selectRuns(){run.replaceChildren(new Option('全部符合条件的轮次',''));for(const r of exported.runs.filter(r=>(mode.value==='preview'?r.mode==='preview':(r.dataUse||r.mode)===mode.value)&&r.protocolFingerprint===version.value))run.append(new Option(`${r.id.slice(-8)} · ${r.arm}组`,r.id));invalidate();}
    run.onchange=invalidate;
    mode.onchange=version.onchange=selectRuns;selectRuns();
    function draw(){
      if(!data)return;const needle=search.value.trim().toLowerCase(),rows=data.timeline.filter(r=>(!category.value||r.category===category.value)&&(!needle||JSON.stringify(r).toLowerCase().includes(needle)));pageIndex=Math.min(pageIndex,Math.max(0,Math.ceil(rows.length/50)-1));
      list.replaceChildren(el('p',`${data.summaries.length} 个轮次；匹配 ${rows.length} 条，显示 ${rows.length?pageIndex*50+1:0}–${Math.min(rows.length,(pageIndex+1)*50)} 条。完整导出不受分页限制。`));
      const labels={user:'学生提问',assistant:'知点回复',assistant_request_started:'开始等待回复',assistant_request_finished:'回复结束',knowledge_request_cancelled:'学生停止等待',knowledge_discussion_closed:'结束本次讨论',proactive_verification_submitted:'提交独立检验',proactive_verification_declined:'暂不检查',run_started:'开始本轮学习'};
      for(const r of rows.slice(pageIndex*50,(pageIndex+1)*50)){
        const card=el('details');card.append(el('summary',`${r.at?new Date(r.at).toLocaleString('zh-CN'):'时间未记录'} · ${r.runId.slice(-8)} · ${r.category} · ${labels[r.type]||r.type} · ${r.unitId}${r.questionId?' / '+r.questionId:''}`));
        if(r.detail.text)card.append(el('pre',r.detail.text));
        if(r.type==='user'){const origins={manual_submit:'输入框手动提交',action_button:'点击按钮后由系统代发',suggested_draft:'未修改的建议草稿',programmatic:'程序发起',unrecorded:'来源未记录'};card.append(el('p','提问来源：'+(origins[r.inputOrigin]||origins.unrecorded)+(r.inputActionLabel?' · '+r.inputActionLabel:'')));}
        if(r.detail.itemSnapshot?.prompt)card.append(el('p','检查题：'+r.detail.itemSnapshot.prompt));
        if(r.detail.response!==undefined)card.append(el('p','学生作答：'+(typeof r.detail.response==='object'?JSON.stringify(r.detail.response):r.detail.response)));
        if(typeof r.detail.isCorrect==='boolean')card.append(el('p',r.detail.isCorrect?'本次检查答对':'本次检查答错'));
        if(r.type==='proactive_verification_declined')card.append(el('p','学生选择暂不检查；不计为答错。'));
        const raw=el('details');raw.append(el('summary','查看字段与原始来源'),el('p',`${r.sourceTable} / ${r.sourceId}`),el('pre',JSON.stringify(r.detail,null,2)));card.append(raw);list.append(card);
      }
      const previous=button('上一页',()=>{pageIndex--;draw();}),next=button('下一页',()=>{pageIndex++;draw();});previous.disabled=pageIndex===0;next.disabled=(pageIndex+1)*50>=rows.length;list.append(previous,next);
    }
    category.onchange=search.oninput=()=>{pageIndex=0;draw();};
    host.append(mode,version,run,button('读取学生交互',async()=>{
      const revision=++readRevision;
      const received=await request('/timeline?mode='+mode.value+'&fingerprint='+encodeURIComponent(version.value)+(run.value?'&runId='+encodeURIComponent(run.value):''));
      if(revision!==readRevision||!list.isConnected)return;
      data=received;pageIndex=0;
      category.replaceChildren(new Option('全部类别',''));for(const value of new Set(data.timeline.map(r=>r.category)))category.append(new Option(value,value));
      controls.replaceChildren();for(const note of data.notes)controls.append(el('p',note));
      controls.append(el('p',`数据核查：${data.issues.length} 条缺少可排序的服务端时间；${data.summaries.reduce((n,r)=>n+r.missingModelAudit,0)} 条回答缺少模型标识（旧数据可能未记录）。`));
      controls.append(button('下载完整交互记录 JSON',()=>download('学生交互回放.json',data)),button('下载事件长表 CSV',()=>csv('学生事件长表',data.timeline)),button('下载模型调用 CSV',()=>csv('模型调用与等待',data.modelCalls)),button('下载作答与独立检验 CSV',()=>csv('作答与独立检验',data.checks)),button('下载轮次摘要 CSV',()=>csv('交互轮次摘要',data.summaries)),button('下载字段说明',()=>download('交互回放字段说明.json',data.dictionaries)));
      draw();
    }),category,search,controls,list);
  }
  async function replay(){
    host.replaceChildren(el('p','正在读取所需目录…'),button('返回管理',load));
    const exported=await request('/catalog');host.replaceChildren(el('h2','介入与静默回放'));host.append(button('返回管理',load));
    const mode=el('select');mode.setAttribute('aria-label','回放数据来源');mode.append(new Option('正式参与记录','formal'),new Option('体验记录','preview'));
    const protocol=el('select');protocol.setAttribute('aria-label','回放协议版本');
    for(const p of (exported.protocols||[]).filter(p=>p.fingerprint))protocol.append(new Option(p.id+(p.id===exported.protocol.id?'（当前）':''),p.fingerprint));protocol.value=exported.protocol.fingerprint;
    const list=el('section');host.append(mode,protocol,button('读取所选版本',async()=>{
      const bundle=await request('/replay?mode='+mode.value+'&fingerprint='+encodeURIComponent(protocol.value));list.replaceChildren(el('p',`${bundle.participantCount} 位参与者，${bundle.caseCount} 个决策时刻；${bundle.excluded.length} 条因时间或配置记录不足未进入回放。`));
      list.append(button('下载回放与人工标注文件',()=>download('三组决策回放-'+mode.value+'.json',bundle)));
      const names={silent:'保持安静',present:'提供帮助',cancel:'取消',defer:'等待'};
      for(const item of bundle.cases.slice(-100)){const d=el('details');d.append(el('summary',`${new Date(item.input.cutoff).toLocaleString('zh-CN')} · ${item.input.knowledgePointId} · ${names[item.observedPolicy.action]}`),el('p','系统记录的原因：'+item.observedPolicy.reasonCodes.join('、')),el('p',`当时配置第 ${item.input.configuration.revision} 版；${item.input.history.length} 条此前操作记录。`),el('pre',JSON.stringify({当时依据:item.input.currentEvidence,当时配置:item.input.configuration.values},null,2)));list.append(d);}
    }),list);
  }
  async function regulationRating(){
    host.replaceChildren(el('p','正在读取所需目录…'),button('返回管理',load));
    const bundle=await request('/regulation-export');host.replaceChildren(el('h2','调节迁移盲法评分'),el('p','按匿名作答编号评分。每题有三个评分点，各 0–2 分。作答或日志不足时选“未能评分”。数学作答另计。'),button('返回管理',load));
    const rater=el('input');rater.placeholder='评分人编号';rater.setAttribute('aria-label','评分人编号');host.append(rater);
    for(const session of bundle.sessions.filter(s=>['submitted','expired'].includes(s.status))){
      const article=el('article');article.append(el('h3','匿名作答 '+session.runId.slice(-8)),el('p',`${session.status==='submitted'?'已提交':'时间到'} · ${session.instrumentVersion}`));const scores={};
      for(const card of (bundle.instruments?.find(i=>i.instrumentVersion===session.instrumentVersion)?.ratingCards||bundle.ratingCards)){const response=session.responses[card.id]||{},fieldset=el('fieldset'),answer=card.kind==='behavior'?'初次选项：'+(response.initialAnswer||'未填写')+'；初次依据：'+(response.initialReason||'未填写')+'；帮助选择：'+(response.helpChoice||'未填写')+'；下一步行动：'+(response.actionChoice||'未填写')+'；独立检查选项：'+(response.checkAnswer||'未填写')+'；后续决定：'+(response.reflectionDecision||'未填写')+'；理由：'+(response.reflectionReason||'未填写'):'学生选择：'+(response.choice||'未填写')+'；理由：'+(response.reason||'未填写')+'；核验计划：'+(response.verification||'未填写');fieldset.append(el('legend',card.title),el('p',answer),el('p','评分参考：'+card.guide));scores[card.id]=[null,null,null];
        if(card.observations){
          const optionText=(options,value)=>options?.find(option=>option.value===value)?.label||'未记录';
          const inspected=(response.inspections||[]).map(key=>card.observations[key]).filter(Boolean);
          const supportSaved=session.events?.some(event=>event.taskId===card.id&&event.type==='support_action_saved');
          fieldset.append(el('p','选择的证据　'+optionText(card.taskSnapshot.evidence,response.initialReason)),
            el('p','核对记录　'+(inspected.join(' ')||(supportSaved?'直接继续':'未记录'))),
            el('p','新增记录　'+card.updateSnapshot.newEvidence),
            el('p','实际决定　'+optionText(card.updateSnapshot.decisions,response.reflectionDecision)),
            el('p','学生的理由　'+(response.reflectionReason||'未填写')));
        }
        if(card.scoringProcedure)fieldset.append(el('p',card.scoringProcedure));
        if(card.missingPolicy)fieldset.append(el('p',card.missingPolicy));
        const material=el('details');material.append(el('summary','查看本任务材料与评分例子'));
        for(const snapshot of [card.taskSnapshot,card.checkSnapshot].filter(Boolean)){const q=snapshot.question||snapshot;material.append(el('h4',snapshot===card.checkSnapshot?'新题检查':'任务材料'),el('p',snapshot.context||''),el('p',q.prompt||''));if(q.figure?.src&&/^assets\/assessment\//.test(q.figure.src)){const img=el('img');img.src=q.figure.src;img.alt=q.figure.alt;img.style.maxWidth='100%';material.append(img);}if(q.table)material.append(el('pre',q.table.map(row=>row.join(' | ')).join('\n')));if(q.options)material.append(el('p',q.options.map(o=>o.value+' '+o.label).join('；')));}
        for(const a of card.scoringAnchors||[])material.append(el('p',a.case+'：'+a.example+'。'+a.rule));fieldset.append(material);
        for(const [index,criterion] of card.criteria.entries()){const automatic=session.automaticEvidence?.[card.id];if(automatic&&index<2){fieldset.append(el('p',criterion.label+' · 系统计分 '+(automatic.scores[index]??'缺失')));continue;}const label=el('label',criterion.label+'：'+criterion.levels.join(' / ')),select=el('select');select.setAttribute('aria-label',card.title+'：'+criterion.label);select.append(new Option('未能评分',''));for(const value of [0,1,2])select.append(new Option(String(value),String(value)));select.onchange=()=>scores[card.id][index]=select.value===''?null:Number(select.value);label.append(select);fieldset.append(label);}
        if(card.kind==='behavior'){
          fieldset.append(el('p','行动前的决定依据：'+(response.decisionReason||'未填写')),el('p','自己核对后的选项：'+(response.selfCheckAnswer||'未填写')),el('p','自己核对后的依据：'+(response.selfCheckReason||'未填写')),el('p','初次把握：'+(response.confidence||'未填写')),el('p','行动说明：'+(response.actionNote||'未填写')),el('p','独立检查的理由：'+(response.checkReason||'未填写')));
          const evidence=el('details');evidence.append(el('summary','查看本题的操作与材料可见记录'),el('pre',JSON.stringify({events:(session.events||[]).filter(e=>e.taskId===card.id),receipts:(session.receipts||[]).filter(e=>e.taskId===card.id)},null,2)));fieldset.append(evidence);
        }
        if(card.kind==='scenario')fieldset.append(el('p','具体设置安排：'+JSON.stringify(response.configPlan||{})));
        if(response.skipped)fieldset.append(el('p','本题明确暂不作答：请保留缺失，不记0分。'));
        article.append(fieldset);
      }
      const math=Object.values(session.math?.items||{});if(math.length)article.append(el('p','独立数学作答（单独报告）：'+math.map(x=>`${x.questionId} ${x.responseKind==='answer'?(x.correct?'答对':'答错'):'未评分'}`).join('；')));
      article.append(button('保存这份盲法评分',async()=>{if(!rater.value.trim())throw new Error('请填写评分人编号');const saved=await request('/regulation-rating',{runId:session.runId,rater:rater.value.trim(),scores});status.textContent=`评分已保存：行为调节 ${saved.behaviorScore===null?'尚有缺失':saved.behaviorScore+'/'+saved.behaviorMaxScore}；情境判断 ${saved.scenarioScore===null?'尚有缺失':saved.scenarioScore+'/'+saved.scenarioMaxScore}。原始盲评分保留，终评分需另行复核冻结。`;}));host.append(article);
    }
    if(!bundle.sessions.some(s=>['submitted','expired'].includes(s.status)))host.append(el('p','暂无已完成的调节迁移作答。'));
  }
  async function finalizeRatings(){
    host.replaceChildren(el('p','正在读取所需目录…'),button('返回管理',load));
    const bundle=await request('/regulation-export');host.replaceChildren(el('h2','复核并冻结调节终评分'),el('p','先保存两位评分人的独立盲评，再核对证据并逐项确定终评分。缺失保留空白。冻结后保留原评分和复核依据，不能直接覆盖。'),button('返回管理',load));
    for(const session of bundle.sessions.filter(s=>['submitted','expired'].includes(s.status))){
      const article=el('article'),ratings=bundle.ratings.filter(r=>r.runId===session.runId),final=(bundle.finalScores||[]).find(r=>r.runId===session.runId);article.append(el('h3','匿名作答 '+session.runId.slice(-8)),el('p',`已有 ${ratings.length} 份独立评分${final?'；终评分已冻结':''}。`));
      if(final){article.append(el('p',`行为调节：${final.behaviorScore??'缺失'}/${final.behaviorMaxScore}；情境判断：${final.scenarioScore??'缺失'}/${final.scenarioMaxScore}；复核人：${final.reviewer}`));host.append(article);continue;}
      const evidence=el('details');evidence.append(el('summary','对照原始回答、操作证据与独立盲评'),el('pre',JSON.stringify({responses:session.responses,events:session.events,receipts:session.receipts,ratings},null,2)));article.append(evidence);
      if(ratings.length<2){article.append(el('p','等待第二位评分人完成独立盲评。'));host.append(article);continue;}
      const scores={};for(const card of (bundle.instruments?.find(i=>i.instrumentVersion===session.instrumentVersion)?.ratingCards||bundle.ratingCards)){const field=el('fieldset');field.append(el('legend',card.title));scores[card.id]=[null,null,null];for(const [i,criterion]of card.criteria.entries()){const automatic=session.automaticEvidence?.[card.id];if(automatic&&i<2){field.append(el('p',criterion.label+' · 系统计分 '+(automatic.scores[i]??'缺失')));continue;}const label=el('label',criterion.label+'：'+criterion.levels.join(' / ')),select=el('select');select.append(new Option('缺失',''));for(const n of [0,1,2])select.append(new Option(String(n),String(n)));select.setAttribute('aria-label',card.title+'终评分：'+criterion.label);select.onchange=()=>scores[card.id][i]=select.value===''?null:Number(select.value);label.append(select);field.append(label);}article.append(field);}
      const reviewer=el('input'),note=el('textarea'),check=el('input'),label=el('label');reviewer.placeholder='复核人编号（字母、数字或下划线）';reviewer.setAttribute('aria-label','终评分复核人编号');note.placeholder='记录分歧处理、缺失依据和裁决理由';note.setAttribute('aria-label','终评分复核依据');check.type='checkbox';label.append(check,document.createTextNode('已核对原始证据和两份独立盲评，确认本次终评分'));
      article.append(reviewer,note,label,button('冻结这份终评分',async()=>{await request('/regulation-finalize',{runId:session.runId,reviewer:reviewer.value.trim(),note:note.value,scores,confirmed:check.checked});await finalizeRatings();status.textContent='终评分已冻结，原始盲评分仍保留。';}));host.append(article);
    }
  }
  async function rating(){const data=await request('/rating');host.replaceChildren(el('h2','配置判断人工评分'),el('p','评分页不显示分组和姓名。每题按三个评分点各给0–2分，六题满分36分。每位评分人独立保存一份；未评分不算0分。'));
    host.append(button('返回管理',load));const rater=el('input');rater.placeholder='你的评分人编号';rater.setAttribute('aria-label','评分人编号');host.append(rater);
    const rubric=el('pre',JSON.stringify(data.instrument.configurationRubric,null,2));host.append(rubric);
    for(const a of data.attempts){const card=el('article');card.append(el('h3','作答编号 '+a.runId.slice(-8)),el('p',`已有 ${a.ratings.length} 份评分。`));const scores={};
      for(const q of data.instrument.configurationCases){const field=el('fieldset');field.append(el('legend',q.focus),el('p',q.prompt),el('p','评分参考：'+q.guide),el('p','学生回答：'+(a.answers[q.id]||'')));scores[q.id]=[null,null,null];
        for(const [index,title]of data.instrument.configurationRubric.map(r=>r[0]).entries()){const label=el('label',title),s=el('select');s.append(new Option('请选择',''));for(const n of [0,1,2])s.append(new Option(String(n),String(n)));s.onchange=()=>scores[q.id][index]=s.value===''?null:Number(s.value);label.append(s);field.append(label);}card.append(field);
      }
      card.append(button('保存本份独立评分',async()=>{const saved=await request('/rating',{runId:a.runId,rater:rater.value,scores});status.textContent=`评分已保存：${saved.total}/36。`; }));host.append(card);
    }if(!data.attempts.length)host.append(el('p','暂时没有提交的配置判断。'));
  }
  document.getElementById('study-admin-enter').onclick=async()=>{const field=document.getElementById('study-admin-token');try{token=await window.adminLoginCredential(field.value.trim());field.value='';await load();}catch(e){status.textContent=e.message;}};
  (async()=>{try{const response=await fetch('api/admin/auth/status'),payload=await response.json();if(payload.data?.localBypass||payload.data?.openAccess){await load();status.textContent='实验管理已打开，无需密码。';}else{const saved=sessionStorage.getItem('cq_admin_token');if(saved){token=saved;await load();}}}catch(e){status.textContent='暂时无法读取管理状态：'+e.message;}})();
})();
