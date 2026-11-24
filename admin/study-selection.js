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
  const countKnown = (n) => Number.isFinite(n) && n >= 0;
  const groupLabel = (arm) => ({A:'A 组',B:'B 组',C:'C 组',pending:'待分组',control:'固定配置',configurable:'自主配置'}[arm] || arm || '待分组');
  const receiptCount = (count, partial) => countKnown(count) ? (partial?'至少 ':'')+count+' 次' : '—';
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
    card(metrics,'实际出现过知点',coverage.observed?coverage.seenStudents+' / '+coverage.observed:'—',
      coverage.observed?'能判断是否出现的轮次中占 '+proportion(coverage.seenStudents,coverage.observed):'尚无可判断的轮次',true);
    card(metrics,'可见帮助次数',receiptCount(coverage.visibleTotal,coverage.partial>0),
      '已核对 '+coverage.observed+' 轮，其中 '+coverage.partial+' 轮仅能确认部分次数');
    card(metrics,'有记录且零次',coverage.observed?coverage.zero+' 轮':'—','另有 '+coverage.unknown+' 轮尚不能判断是否出现');
    host.append(metrics);
    const grid=element('div',undefined,'study-plots');host.append(grid);
    const progress=panel(grid,'任务完成情况');
    for(const [key,label] of phases){
      const records=enrolled.filter(r=>typeof r.progress?.[key]?.complete==='boolean');
      const complete=records.filter(r=>r.progress[key].complete).length;
      bar(progress,label,complete,records.length,records.length?complete+' / '+records.length+' 轮':'无可核对记录');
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
    counts.forEach((c,i)=>bar(exposure,c.label,c.sum,ceiling,c.n?receiptCount(c.sum,c.partial)+' · '+c.n+' 轮有记录':'无可核对记录',i>=3));
    exposure.append(element('small','各行分别统计。接受邀请后展开正文沿用同一次帮助。'));
    const byArm=panel(grid,'各组遇到主动帮助的情况');
    for(const g of data.groups.filter(g=>g.study+g.pilot>0).sort((a,b)=>a.arm.localeCompare(b.arm))){
      const detail=g.observed?g.seenStudents+' / '+g.observed+' 轮遇到':'无可核对记录';
      bar(byArm,groupLabel(g.arm)+' · '+(g.study+g.pilot)+' 轮',g.seenStudents,g.observed,detail+(g.unknown?' · '+g.unknown+' 轮待核对':''));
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
      for(const v of [groupLabel(r.arm),r.stage,countKnown(r.activity?.lessonCount)?r.activity.lessonCount+' / 6':'—',receiptCount(r.visibility.count,r.visibility.status==='at_least'),
          scoreLabel(r.scores?.pre),scoreLabel(r.scores?.post),scoreLabel(r.scores?.regulation)]) tr.append(element('td',v));
      tbody.append(tr);
    }
    host.append(element('small','点击编号展开该轮全部记录。表中“—”表示尚无可报告的数据。'));
  }
  window.StudySelection={render};
})();
