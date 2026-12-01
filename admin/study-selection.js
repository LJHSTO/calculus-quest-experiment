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
      p4.append(element('p',`模型排队：均值 ${msText(mq.meanQueueMs)} / 中位数 ${msText(mq.medianQueueMs)}（${mq.queueTimingN??0} 条） · 请求耗时：均值 ${msText(mq.meanTotalMs)} / 中位数 ${msText(mq.medianTotalMs)}（${mq.totalTimingN??0} 条）`,'study-stat-note'));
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
    const scores=panel(grid,'已定分的学习结果');
    let scales=0;
    for (const [key,label] of [['pre','数学前测'],['post','数学后测'],['regulation','行为调节']]){
      const groups=new Map();
      for(const r of enrolled){
        const score=r.scores?.[key];
        if(!countKnown(score?.value)||!score.scale||!(score.max>0)) continue;
        const id=JSON.stringify([score.scale,score.max]);
        if(!groups.has(id))groups.set(id,[]);
        groups.get(id).push(score);
      }
      let index=0;
      for(const values of groups.values()){
        const first=values[0], mean=values.reduce((n,x)=>n+x.value,0)/values.length;
        const item=element('div');item.title=first.scale;
        const form=String(first.scale).split('/').pop();
        const humanLabel=['X','Y'].includes(form)?form+' 卷':'两道行为任务';
        const readable=groups.size>1?humanLabel+' · 量尺 '+(++index):humanLabel;
        bar(item,label+' · '+readable,mean,first.max,'均值 '+Number(mean.toFixed(2))+' / '+first.max+' · '+values.length+' 轮');
        scores.append(item);scales++;
      }
    }
    scores.append(element(scales?'small':'p',scales?'同卷同量尺分别计算；待评轮次单列在个人记录中。':'所选记录暂无可汇总的完整终评分。'));
    const peopleTitle=element('h4','逐轮对照');host.append(peopleTitle);
    const tbody=gridTable(host,['编号','组别','当前进度','有记录的知识点','可见帮助','前测','后测','调节']);
    for(const r of people){
      const tr=element('tr'),who=element('th');who.scope='row';
      const open=element('button',r.participant,'study-person-link');open.type='button';open.onclick=()=>onInspect(r);who.append(open);tr.append(who);
      for(const v of [groupLabel(r.arm),r.stage,countKnown(r.activity?.lessonCount)?r.activity.lessonCount+' / 6':'无法核对',visibilityText(r.visibility),
          scoreLabel(r.scores?.pre),scoreLabel(r.scores?.post),scoreLabel(r.scores?.regulation)]) tr.append(element('td',v));
      tbody.append(tr);
    }
    host.append(element('small','点击编号展开该轮全部记录。旧日志缺失记为“无法核对”，完整日志下未出现记为“0 次”。'));
  }
  window.StudySelection={render};
})();
