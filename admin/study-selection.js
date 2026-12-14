(function () {
  'use strict';

  function element(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }

  const phases = [
    ['pre','数学前测'], ['formative','形成测'], ['post','数学后测'],
    ['retention','延迟保持'], ['transfer','近迁移'], ['regulation','行为调节']
  ];
  const lessonNames={'GH-01-K01':'1. 函数规则','GH-01-K02':'2. 坐标与图像','GH-01-K03':'3. 变化方向','GH-02-K01':'4. 趋近','GH-02-K02':'5. 左右极限','GH-02-K03':'6. 连续性'};
  const countKnown = (n) => Number.isFinite(n) && n >= 0;
  const groupLabel = (arm) => ({A:'A 组',B:'B 组',C:'C 组',pending:'待分组',control:'固定配置',configurable:'自主配置'}[arm] || arm || '待分组');
  function allocationLabel(arms){
    if(!arms?.length)return '';
    if(arms.length===1)return '指定 '+groupLabel(arms[0]);
    return arms.length===3?'A/B/C 随机':arms.join('/')+' 随机';
  }
  function participantGroupLabel(row){
    if(row.arm&&row.arm!=='pending')return groupLabel(row.arm);
    return allocationLabel(row.allowedArms)||groupLabel(row.arm);
  }
  const visibilityText = (ev) => {
    if (!ev || ev.status === 'unknown' || !countKnown(ev.count)) return '无法核对';
    return (ev.status === 'at_least' ? '至少 ' : '') + ev.count + ' 次';
  };
  const receiptCount = (count, partial, unknownText='无法核对') => countKnown(count) ? (partial?'至少 ':'')+count+' 次' : unknownText;
  const msText = (ms) => countKnown(ms) ? (ms >= 1000 ? (ms/1000).toFixed(2)+' 秒' : ms+' ms') : '—';
  function proportion(n, d) { return d ? Math.round(n * 100 / d) + '%' : '—'; }
  function card(grid, label, value, note, accent) {
    const node = element('div', undefined, 'study-metric' + (accent ? ' featured' : ''));
    node.append(element('span', label), element('strong', value), element('small', note));
    grid.append(node);
  }
  function panel(grid, title) {
    const node = element('section', undefined, 'study-plot');
    node.append(element('h4', title)); grid.append(node);
    return node;
  }
  function bar(parent, title, value, max, label, secondary) {
    const row = element('div', undefined, 'study-bar-row');
    const head = element('div', undefined, 'study-bar-label');
    head.append(element('span', title), element('strong', label));
    const track = element('div', undefined, 'study-bar-track'), fill = element('span');
    track.setAttribute('aria-hidden','true');
    if (secondary) fill.className = 'secondary';
    fill.style.width = (countKnown(value) && max > 0 ? Math.min(100, 100 * value / max) : 0) + '%';
    track.append(fill);row.append(head,track);parent.append(row);
  }
  function gridTable(parent, titles) {
    const wrap = element('div', undefined, 'table-wrap'), table = element('table'), header = element('thead'), tr = element('tr');
    for (const title of titles) {const th=element('th',title);th.scope='col';tr.append(th);}
    header.append(tr);const body=element('tbody');table.append(header,body);wrap.append(table);parent.append(wrap);return body;
  }
  const scoreLabel = s => countKnown(s?.value) && s.max > 0 ? s.value + ' / ' + s.max : '—';

  const number = value => Number.isFinite(value) ? String(Number(value.toFixed(2))) : '—';
  const ratio = (n,d) => d ? `${n}/${d} · ${proportion(n,d)}` : '—';
  const sourceLabel = {school:'学校站',sequence:'顺序内测',jump:'跳转体验'};
  const stageTitle = {baseline:'学习前',orientation:'指引后',final:'即时后测后',followup:'随访'};
  function tableRow(body, cells) {
    const tr=element('tr');
    cells.forEach((value,i)=>{
      const cell=element(i?'td':'th');
      if(!i)cell.scope='row';
      if(value instanceof Node)cell.append(value);else cell.textContent=String(value??'—');
      tr.append(cell);
    });
    body.append(tr);
  }
  function fractionBar(value,total,label=ratio(value,total)) {
    const box=element('span',undefined,'study-rate');
    const fill=element('i');
    fill.style.width=(total?Math.min(100,100*value/total):0)+'%';
    box.append(fill,element('span',label));
    return box;
  }
  function pairRow(body,label,pair) {
    const change=pair.n?(pair.after-pair.before)/pair.n:null;
    const delta=change>0?'+'+number(change):number(change);
    const split=element('div',undefined,'study-split');
    for(const [key,name] of [['up','升'],['same','平'],['down','降']]){
      const span=element('span');span.className=key;span.style.width=(pair.n?100*pair[key]/pair.n:0)+'%';
      span.title=name+' '+pair[key];split.append(span);
    }
    const details=element('div',pair.n?`${pair.up} / ${pair.same} / ${pair.down}`:'—');
    details.append(split);
    tableRow(body,[label,pair.n,number(pair.before/pair.n),number(pair.after/pair.n),delta,details]);
  }
  function plotPairs(host,title,rows) {
    const node=panel(host,title);
    const body=gridTable(node,['指标','配对数','前','后','平均变化','升 / 平 / 降']);
    for(const [label,pair] of rows)pairRow(body,label,pair);
    if(!rows.length)node.append(element('p','暂无可配对的记录。','study-stat-note'));
    return node;
  }
  function outcomePlots(host,g) {
    const grid=element('div',undefined,'study-plots');host.append(grid);
    const scores=panel(grid,'同组、同协议的有效成绩');
    for(const [key,label] of phases.filter(([key])=>key!=='formative')){
      const s=g.outcomes[key],mean=s?.n?s.total/s.n:null;
      bar(scores,label,mean,s?.max,s?`${number(mean)} / ${s.max} · ${s.n}/${g.n} 轮有效`:`待完成或待核定 · 0/${g.n}`,key==='regulation');
    }
    scores.append(element('small','数学总分取已核定的整卷，行为调节取人工冻结分。保持和迁移要求整份作答及计分完整。'));
    const survey=panel(grid,'问卷完成与数据覆盖');
    for(const [stage,label] of Object.entries(stageTitle)){
      const row=g.surveyCompleted[stage];
      bar(survey,label,row?.complete,row?.n,row?ratio(row.complete,row.n):'无法核对');
    }
    bar(survey,'完成帮助设置',g.configured,g.n,ratio(g.configured,g.n),true);
    bar(survey,'有交互事件',g.logs.observed,g.n,ratio(g.logs.observed,g.n),true);
    survey.append(element('small','问卷按适用题目核对。明确选了不适用或无法判断也算作答。'));
    const pairs=Object.entries(g.mathPairs).map(([order,p])=>[order.split('').join(' → ')+' 卷',p]);
    const paired=plotPairs(host,'同一轮次的变化',[...pairs,['前后两阶段心理努力',g.effort]]);
    paired.append(element('small','各卷序分别配对。心理努力按第一、第二阶段比较，分数上升表示投入的心理努力增加。'));
    const logs=g.logs;
    host.append(element('p',`交互事件 ${logs.events} 条，点击 ${logs.clicks} 次，控件修改或拖动结束 ${logs.changes} 次。首课反馈前越级 ${logs.blocked} 条，核心步骤证据待核对 ${logs.rejected} 条，异常事件 ${logs.issues} 条。`,'study-stat-note'));
  }
  function surveyPlots(host,g) {
    const pairs=Object.entries(g.pairs).map(([k,p])=>[k+' → '+p.afterCode,p]);
    const card=plotPairs(host,'同题、同量尺的配对变化',pairs);
    card.append(element('small','只纳入同一轮次两次都有效的回答。题面或情境有变化时，分开查看各次分布。'));
    const labelMap={baselineEfficacy:'独立数学信心 · 前',finalEfficacy:'独立数学信心 · 后',baselineAiEfficacy:'与 AI 协作信心 · 前',finalAiEfficacy:'与 AI 协作信心 · 后',baselineSrl:'自我调节信心 · 前',finalSrl:'自我调节信心 · 后',baselineTrust:'先前信任',finalTrust:'使用后信任',baselineInterest:'学习前兴趣',finalInterest:'学习后兴趣',autonomy:'自主需要满足',competence:'能力需要满足'};
    const scales=panel(host,'量表均值 · 各时点完整作答');
    for(const [k,label] of Object.entries(labelMap)){
      const s=g.scales[k];if(!s)continue;
      bar(scales,label,s.total/s.n,5,`${number(s.total/s.n)} / 5 · ${s.n} 轮`,k.startsWith('final'));
    }
    if(!Object.keys(g.scales).length)scales.append(element('p','暂无完整量表。'));
    const survey=panel(host,'逐题分布');
    survey.append(element('small','点击题号查看各选项。有效回答、未答、未遇到、无法判断、按设计跳过和来源待核对分别统计。'));
    for(const [stage,label] of Object.entries(stageTitle)){
      const rows=Object.values(g.surveys).filter(r=>r.stage===stage);
      if(!rows.length)continue;
      const section=element('details');section.open=stage==='final';
      section.append(element('summary',`${label} · ${rows.length} 题`));survey.append(section);
      const table=gridTable(section,['题号与内容','有效','选项分布','未答','未遇到','无法判断','跳过','待核对']);
      for(const row of rows){
        const details=element('details');
        details.append(element('summary',row.code+' '+row.title));
        const split=element('div',undefined,'study-split distribution');
        for(const [i,opt] of row.options.entries()){
          const n=row.counts[i]||0,title=typeof opt==='string'?opt:opt.label;
          bar(details,title,n,row.valid,ratio(n,row.valid));
          const part=element('span');part.style.width=(row.valid?n/row.valid*100:0)+'%';part.title=title+' · '+n;split.append(part);
        }
        if(['B18','P15'].includes(row.code))details.append(element('p',`规则理解正确 ${row.correct} · 不确定 ${row.unsure}`));
        if(!row.options.length)details.append(element('p','文字回答可在个人记录中查看。'));
        split.setAttribute('aria-label',row.options.map((_,i)=>`选项 ${i+1} 有 ${row.counts[i]||0} 次`).join('，'));
        const distribution=row.type==='multi_choice'?'多选 · 展开查看':row.options.length?split:'文字';
        tableRow(table,[details,row.valid,distribution,row.missing,row.na,row.unknown,row.excluded,row.invalid]);
      }
    }
    if(!Object.keys(g.surveys).length)survey.append(element('p','该轮次缺少可核对的问卷版本或题号。'));
  }
  function itemPlots(host,g) {
    for(const [phase,label] of phases.slice(0,3)){
      const items=Object.values(g.items).filter(q=>q.phase===phase).sort((a,b)=>a.form.localeCompare(b.form)||a.number-b.number);
      const card=panel(host,label);
      if(!items.length){card.append(element('small','暂无可核对的试卷。'));continue;}
      const table=gridTable(card,['卷别与题号','交卷','我不会','满分 / 已核定','平均得分','待核对或待评分']);
      for(const q of items){
        const info=element('details');info.append(element('summary',`${lessonNames[q.form]||q.form+' 卷'} · 第 ${q.number} 题`),element('p',q.title));
        tableRow(table,[info,`${q.received}/${q.n}`,q.unknown,fractionBar(q.full,q.scored),q.scored?`${number(q.points/q.scored)} / ${q.max}`:'—',q.unverified]);
      }
    }
    host.append(element('small','展开题号可查看题干。按原题和版本复核，简答题等待终评。未交卷的轮次单列在交卷分母中。'));
  }
  function lessonPlots(host,g) {
    const plot=panel(host,'核心互动 · 从首次错误到纠正');
    const table=gridTable(plot,['课次','有活动','通过 / 开始','提交次数','首次错误 / 作答步骤','有重试','纠正 / 首错','形成测答对']);
    for(const l of g.lessons)tableRow(table,[lessonNames[l.id],l.visited,fractionBar(l.completed,l.starters),l.attempts,
      fractionBar(l.firstWrong,l.assessedSteps),l.retried,fractionBar(l.recovered,l.firstWrong),fractionBar(l.correct,l.checks)]);
    plot.append(element('small','每轮每个必做步骤只统计一次首答。同一步首次答错、后来答对才计入纠正。核心进度按当前分步课件复核。'));
    const offers=panel(host,'知点判断、出现与回应');
    const perLesson=gridTable(offers,['课次','判断','保持安静','发出','可见 / 发出','接受或继续行动']);
    for(const l of g.lessons)tableRow(perLesson,[lessonNames[l.id],l.decisions,l.silent,l.offered,fractionBar(l.visible,l.offered),l.engaged]);
    const signals={task_difficulty:'任务困难',exploration_reflection:'探索反思',mastery_enrichment:'掌握拓展',repeated_parameter:'重复调参',representation_switch:'切换表征',quiz_review:'错题回顾',quiet_dwell:'停留',formative_outcome:'形成测结果',independent_attempt_outcome:'独立检验结果'};
    for(const [key,row] of Object.entries(g.signals))bar(offers,signals[key]||key,row.silent,row.total,`静默 ${row.silent} / 判断 ${row.total}`,true);
    offers.append(element('small','同一机会可能有多次判断。发出按帮助标识去重，可见需有曝光回执。回应含接受邀请或对直接提示继续行动。'));
    const scenes=panel(host,'课件使用 · 核心与补充资源');
    const names={game:'游戏',simulation:'仿真',mindMap:'思维导图',visualization3d:'三维可视化',interactive:'互动',animation:'动画',slide:'讲解',video:'视频','3d':'三维'};
    const sceneRows=gridTable(scenes,['课次','类型','有记录的轮次','操作','提交','提示','观察或翻页','展开推理']);
    for(const key of Object.keys(g.scenes).sort()){
      const s=g.scenes[key];tableRow(sceneRows,[lessonNames[s.id],names[s.kind]||s.kind,fractionBar(s.n,g.n),s.actions,s.submissions,s.hints,s.reads,s.kind==='slide'?s.reveals:'—']);
    }
    if(!Object.keys(g.scenes).length)scenes.append(element('small','尚无可归属课件类型的记录。'));
  }
  function settingPlots(host,g) {
    const config=panel(host,'六项设置 · 从初始到最近一次保存');
    const records=gridTable(config,['维度','初始分布','最近分布','期间改过','最终不同','自填理由']);
    function options(values,n){
      const box=element('div',undefined,'study-options');
      for(const [name,value] of Object.entries(values))bar(box,name,value,n,String(value));
      return box.childElementCount?box:'—';
    }
    for(const s of g.settings)tableRow(records,[s.id+' '+s.label,options(s.initial,s.n),options(s.last,s.n),fractionBar(s.edited,s.n),ratio(s.changed,s.n),s.reasonNotes]);
    config.append(element('small',g.arm==='A'?'A 组按共同设置查看。':'从学生第一次保存起计算。改过再改回计入期间改过。自填理由统计填写过该维度文字的轮次。'));
    const reviews=panel(host,'反馈与回顾决定');
    const labels={first_lesson_calibration:'首课反馈',review:'中段回顾',final_review:'最终回顾'};
    const decisions=gridTable(reviews,['节点','保留','调整','没有遇到','其他或未要求决定']);
    for(const [key,label] of Object.entries(labels)){
      const row=g.decisions[key];if(row)tableRow(decisions,[label,row.keep,row.change,row.no_exposure,row.other]);
    }
    if(!Object.keys(g.decisions).length)reviews.append(element('p','暂无反馈或回顾回执。'));
    const inspection=panel(host,'延迟调节任务 · 计划和实际核查');
    const plans=gridTable(inspection,['任务','按计划','少查','加查','换查','明确跳过','未形成比较','即时判断正确']);
    for(const [key,row] of Object.entries(g.plans))tableRow(plans,[key==='sensor'?'传感器':'规则核查',row.as_planned,row.subset,row.expanded,row.replaced,row.skipped,row.pending,fractionBar(row.correct,row.judged)]);
    inspection.append(element('small',Object.keys(g.plans).length?'只比较已保存的计划和实际打开的证据。即时判断按有依据可判的作答统计，行为总分另取人工冻结结果。':'尚无 r55 核查记录。'));
  }
  function renderEvidence(host,groups) {
    if(!groups?.length)return;
    const block=element('section',undefined,'study-evidence');host.append(block);
    const head=element('div',undefined,'study-evidence-head');
    head.append(element('h4','分组学习证据'));
    const select=element('select');select.setAttribute('aria-label','选择来源、协议与组别');
    const sorted=[...groups].sort((a,b)=>String(a.fingerprint).localeCompare(String(b.fingerprint))||a.arm.localeCompare(b.arm));
    for(const [i,g] of sorted.entries()){
      const version=g.fingerprint?.slice(0,8)||'版本待核对';
      const title=[sourceLabel[g.source]||g.source,version,g.runtime&&g.runtime!==g.fingerprint?'运行版 '+g.runtime.slice(0,8):'',groupLabel(g.arm),g.n+' 轮'].filter(Boolean).join(' · ');
      const option=element('option',title);option.value=String(i);select.append(option);
    }
    head.append(select);block.append(head);
    const navigation=element('div',undefined,'study-evidence-nav');navigation.setAttribute('role','group');navigation.setAttribute('aria-label','证据类别');
    const output=element('div',undefined,'study-evidence-body');
    const views=[['学习变化',outcomePlots],['问卷分布',surveyPlots],['逐题作答',itemPlots],['课件与知点',lessonPlots],['设置与调节',settingPlots]];
    let current=0;
    function draw(){
      const g=sorted[Number(select.value)];
      [...navigation.children].forEach((button,i)=>button.setAttribute('aria-pressed',String(current===i)));
      output.replaceChildren();views[current][1](output,g);
      const versions=[g.measures,g.math,g.delayed,g.regulation].filter(Boolean);
      const meta=element('details',undefined,'study-evidence-versions');
      meta.append(element('summary','核对数据版本'),element('p',[g.fingerprint,...versions].filter(Boolean).join(' · ')||'来源版本待核对'));
      output.append(meta);
    }
    for(const [i,[title]] of views.entries()){
      const button=element('button',title);button.type='button';button.onclick=()=>{current=i;draw();};navigation.append(button);
    }
    block.append(navigation,output);select.onchange=draw;draw();
  }

  function render(host, data, onInspect) {
    host.replaceChildren();
    const people = data.participants, enrolled = people.filter(r=>r.type!=='registration');
    const coverage=data.visibility;
    const names = {team_test:'内部测试',human_pilot:'预实验',formal:'正式实验'};
    host.append(element('h3','所选记录汇总'),element('p',names[data.cohort]+' · 按学习轮次统计','study-scope'));
    const metrics=element('div',undefined,'study-metrics');
    card(metrics,'已入组',enrolled.length+' 轮','另有 '+(people.length-enrolled.length)+' 条待入组记录');
    card(metrics,'实际出现过知点',coverage.observed?coverage.seenStudents+' / '+coverage.observed:'无法核对',
      coverage.observed?'可核对轮次中占 '+proportion(coverage.seenStudents,coverage.observed):'尚无可核对的轮次',true);
    card(metrics,'可见帮助次数',coverage.observed?receiptCount(coverage.visibleTotal,coverage.partial>0):'无法核对',
      '已核对 '+coverage.observed+' 轮，其中 '+coverage.partial+' 轮仅能确认部分次数');
    card(metrics,'零次 vs 无法核对',coverage.observed?coverage.zero+' 轮零次':'无法核对','另有 '+coverage.unknown+' 轮日志不完整，记为无法核对');
    host.append(metrics);

    const dash=data.dashboard;
    if(dash){
      renderEvidence(host,dash.evidence);
      const coreGrid=element('div',undefined,'study-plots study-core-dashboard');
      host.append(coreGrid);

      const p1=panel(coreGrid,'1. 主动介入（邀请与直接提示分支）');
      const inv=dash.interventions.invite, cue=dash.interventions.directCue;
      const maxBranch=Math.max(1,inv.offered,cue.offered);
      const branchA=element('div',undefined,'study-branch-block');
      branchA.append(element('h5','先询问邀请分支（A1）'));
      bar(branchA,'发出邀请机会',inv.offered,maxBranch,inv.offered+' 次');
      bar(branchA,'邀请实际可见',inv.visible,Math.max(1,inv.offered),inv.visible+' 次（'+proportion(inv.visible,inv.offered)+'）');
      branchA.append(element('p',`接受 ${inv.accepted} · 拒绝 ${inv.declined} · 稍后提醒 ${inv.postponed} · 暂停/禁用 ${inv.muted??0} · 自动撤回 ${inv.retracted}`+(inv.unknownRuns?` · ${inv.unknownRuns} 轮日志无法核对`:''),'study-stat-note'));
      const branchB=element('div',undefined,'study-branch-block');
      branchB.append(element('h5','直接提示分支（A2–A5）'));
      bar(branchB,'发出直接提示',cue.offered,maxBranch,cue.offered+' 次',true);
      bar(branchB,'直接提示实际可见',cue.visible,Math.max(1,cue.offered),cue.visible+' 次（'+proportion(cue.visible,cue.offered)+'）',true);
      branchB.append(element('p',`继续追问/行动 ${cue.followedUp} · 收起提示 ${cue.cueClosed} · 授权计算/演示 ${cue.toolAuthorized} · 打开选做挑战 ${cue.enrichmentOpened}`+(cue.unknownRuns?` · ${cue.unknownRuns} 轮日志无法核对`:''),'study-stat-note'));
      p1.append(branchA,branchB);

      const p2=panel(coreGrid,'2. 介入来源、知识点与前测分层');
      const bp=dash.sources.byPurpose;
      const maxP=Math.max(1,bp.difficulty_support.offered,bp.reflection_opportunity.offered,bp.enrichment_opportunity.offered);
      for(const [k,label,sec] of [['difficulty_support','困难支持',false],['reflection_opportunity','探索反思',true],['enrichment_opportunity','掌握拓展',true]]){
        bar(p2,label,bp[k].offered,maxP,`发出 ${bp[k].offered} · 可见 ${bp[k].visible}`,sec);
      }
      const st=dash.sources.byPretestStratum;
      const exposureRate=(data)=>data?.observed?`${data.seenStudents}/${data.observed}（${proportion(data.seenStudents,data.observed)}）`:'—';
      const lessonBody=gridTable(p2,['知识点','发出/可见','困难/反思/拓展','低分组可见','高分组可见']);
      for(const row of dash.sources.byLesson){
        const tr=element('tr');
        const low=st.low0to3.byLesson?.find(p=>p.id===row.id),high=st.high4to6.byLesson?.find(p=>p.id===row.id);
        tr.append(element('th',lessonNames[row.id]||row.id),element('td',`${row.offered} / ${row.visible}`),element('td',`${row.difficulty_support} / ${row.reflection_opportunity} / ${row.enrichment_opportunity}`),element('td',exposureRate(low)),element('td',exposureRate(high)));
        lessonBody.append(tr);
      }
      p2.append(element('p',`低分组 0–3 分：${st.low0to3.runs} 轮 · 遇到知点 ${exposureRate(st.low0to3)}；高分组 4–6 分：${st.high4to6.runs} 轮 · 遇到知点 ${exposureRate(st.high4to6)}`+(st.unscored.runs?` · 其他量尺或未定分 ${st.unscored.runs} 轮`:''),'study-stat-note'));
      p2.append(element('small','可见率＝实际遇到知点的轮次 / 能核对曝光的轮次。前测分层用于比较学习行为，数学经历另见基线问卷。'));

      const p3=panel(coreGrid,'3. 后续学习行为（独立检查 / 延伸挑战分支）');
      const chk=dash.followups.checks, chg=dash.followups.challenges;
      const maxF=Math.max(1,chk.total,chg.opened,chg.submitted);
      const fChecks=element('div',undefined,'study-branch-block');
      fChecks.append(element('h5','帮助后独立检查（独立事件分支）'));
      bar(fChecks,'提交检查',chk.submitted,maxF,`${chk.submitted} 次（答对 ${chk.correct} / 答错 ${chk.incorrect}）`);
      fChecks.append(element('p',`明确暂不检查 ${chk.skipped} 次 · 总记录 ${chk.total} 次`,'study-stat-note'));
      if(chk.corrected)fChecks.append(element('p',`其中 ${chk.corrected} 次读图题已按 P、Q 的坐标更正判分。`,'study-stat-note'));
      const fChallenges=element('div',undefined,'study-branch-block');
      fChallenges.append(element('h5','延伸挑战（自主拓展分支，非连续漏斗）'));
      bar(fChallenges,'打开 / 提交挑战',chg.submitted,maxF,`打开 ${chg.opened} · 提交 ${chg.submitted} · 正确 ${chg.correct}`,true);
      fChallenges.append(element('p',`其中关联知点介入上下文提交 ${chg.linkedToSupport} 次 · 需核对 ${chg.incorrect} 次`,'study-stat-note'));
      p3.append(fChecks,fChallenges);

      const p4=panel(coreGrid,'4. 知点回复来源与模型质量');
      const mq=dash.modelQuality,total=mq.totalRequests||0,labels=window.ModelDeliveryMetrics?.labels||{};
      if(!total)p4.append(element('p','所选轮次暂无可核对的回复记录。','study-stat-note'));
      else{
        for(const key of ['liveCompleted','courseGuard','ruleOnly','mock','fallback','failed','cancelled','unknown']){
          const n=mq[key];if(!Number.isFinite(n))continue;
          if(!n&&key!=='liveCompleted'&&key!=='fallback')continue;
          bar(p4,labels[key]||key,n,total,`${n} / ${total} · ${proportion(n,total)}`,key!=='liveCompleted');
        }
        p4.append(element('p',`共 ${total} 条处理记录，分母包含真实模型、规则、备用提示和取消等结果。`,'study-stat-note'));
      }
      p4.append(element('p',`模型排队：均值 ${msText(mq.meanQueueMs)} / 中位数 ${msText(mq.medianQueueMs)} / P95 ${msText(mq.p95QueueMs)}（${mq.queueTimingN??0} 条） · 请求耗时：均值 ${msText(mq.meanTotalMs)} / 中位数 ${msText(mq.medianTotalMs)} / P95 ${msText(mq.p95TotalMs)}（${mq.totalTimingN??0} 条）`,'study-stat-note'));
    }

    const grid=element('div',undefined,'study-plots');host.append(grid);
    const progress=panel(grid,'任务完成情况');
    for(const [key,label] of phases){
      const records=enrolled.filter(r=>typeof r.progress?.[key]?.complete==='boolean');
      const complete=records.filter(r=>r.progress[key].complete).length;
      bar(progress,label,complete,records.length,records.length?complete+' / '+records.length+' 轮':'无法核对');
    }
    progress.append(element('small','每项的分母为能判断完成状态的所选轮次。'));
    const exposure=panel(grid,'知点出现与学生求助');
    const metricsBySource=[['opportunities','系统发出帮助机会'],['visibleInvites','邀请实际可见'],['directHints','直接提示实际可见'],['ownChats','学生先发起对话'],['ownNeeds','学生先申请支架']];
    const counts=metricsBySource.map(([key,label])=>{
      const known=enrolled.filter(r=>countKnown(r.activity?.[key]));
      const partial=['visibleInvites','directHints'].includes(key)&&known.some(r=>r.visibility.status==='at_least');
      return {label,n:known.length,partial,sum:known.reduce((v,r)=>v+r.activity[key],0)};
    });
    const ceiling=Math.max(1,...counts.map(c=>c.sum));
    counts.forEach((c,i)=>bar(exposure,c.label,c.sum,ceiling,c.n?receiptCount(c.sum,c.partial)+' · '+c.n+' 轮有记录':'无法核对',i>=3));
    exposure.append(element('small','各行分别统计。接受邀请后展开正文沿用同一次帮助。'));
    const byArm=panel(grid,'各组遇到主动帮助的情况');
    for(const g of data.groups.filter(g=>g.study+g.pilot>0).sort((a,b)=>a.arm.localeCompare(b.arm))){
      const detail=g.observed?g.seenStudents+' / '+g.observed+' 轮遇到':'无法核对';
      bar(byArm,groupLabel(g.arm)+' · '+(g.study+g.pilot)+' 轮',g.seenStudents,g.observed,detail+(g.unknown?' · '+g.unknown+' 轮无法核对':''));
    }
    if (!enrolled.length) byArm.append(element('p','所选记录尚未入组。'));
    const scores=panel(grid,'各协议及组别的行为调节结果');
    for(const g of dash?.evidence||[]){
      const s=g.outcomes.regulation;
      const label=[sourceLabel[g.source]||g.source,g.fingerprint?.slice(0,8),groupLabel(g.arm)].filter(Boolean).join(' · ');
      bar(scores,label,s?.n?s.total/s.n:null,s?.max,s?.n?`${number(s.total/s.n)} / ${s.max} · ${s.n}/${g.n} 轮`:'等待冻结评分');
    }
    scores.append(element('small','每根柱表示同一来源、协议和组别内的冻结分均值。分组学习证据中可切换查看试卷和问卷。'));
    const peopleTitle=element('h4','逐轮对照');host.append(peopleTitle);
    const tbody=gridTable(host,['编号','组别','当前进度','有记录的知识点','可见帮助','前测','后测','保持','迁移','调节']);
    for(const r of people){
      const tr=element('tr'),who=element('th');who.scope='row';
      const open=element('button',r.participant,'study-person-link');open.type='button';open.onclick=()=>onInspect(r);who.append(open);tr.append(who);
      for(const v of [participantGroupLabel(r),r.stage,countKnown(r.activity?.lessonCount)?r.activity.lessonCount+' / 6':'无法核对',visibilityText(r.visibility),
          scoreLabel(r.scores?.pre),scoreLabel(r.scores?.post),scoreLabel(r.scores?.retention),scoreLabel(r.scores?.transfer),scoreLabel(r.scores?.regulation)]) tr.append(element('td',v));
      tbody.append(tr);
    }
    host.append(element('small','点击编号展开该轮全部记录。旧日志缺失记为“无法核对”，完整日志下未出现记为“0 次”。'));
  }
  window.StudySelection={render,allocationLabel,participantGroupLabel};
})();
