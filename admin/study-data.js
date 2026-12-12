(function(){
  'use strict';
  const host=document.getElementById('study-data-center');
  if(!host)return;
  const el=(tag,txt)=>{const n=document.createElement(tag);if(txt!==undefined)n.textContent=txt;return n;};
  const get=s=>host.querySelector(s),tabs=[...host.querySelectorAll('[data-cohort]')];
  const names={team_test:'内部测试',human_pilot:'预实验',formal:'正式实验'};
  const notes={team_test:'包括按顺序测试、分组跳转、历史体验与团队演练。',human_pilot:'包括以预实验用途登记的三组流程，以及历史真人预试项目。',formal:'正式登记的三组实验。前测完成后显示分组。'};
  const src={sequence:'内测 · 完整流程',jump:'内测 · 分组跳转',school:'学生站'};
  const arms={pending:'待分组',control:'固定配置',configurable:'自主配置'};
  const {allocationLabel,participantGroupLabel}=window.StudySelection;
  let selected='team_test',catalog=null,loading=false,downloading=false,generation=0;
  const members=()=> (catalog?.participants||[]).filter(r=>r.cohort===selected);
  const incomplete=()=> (catalog?.sources||[]).some(s=>!s.ok&&(selected==='team_test'||s.id==='school'));
  const status=get('[data-cohort-result]'), search=get('[data-cohort-search]');
  const detail=document.getElementById('study-run-detail');
  const summary=get('#study-selection-summary'),armFilter=get('[data-arm-filter]'),all=get('[data-cohort-all]');
  const chosen=new Set();
  let matched=[],summaryRequest=null,selectionTimer=null;
  let activeRequest=null, downloadRequest=null;
  function clearDetail(){
    activeRequest?.abort();activeRequest=null;
    detail.hidden=true;detail.replaceChildren();
  }
  function placeRoster(tab){
    const slot=document.getElementById(tab==='users'?'users-study-roster':'overview-study-roster');
    if(host.parentElement!==slot)slot.append(host);
  }
  function clearSelection(){
    clearTimeout(selectionTimer);
    summaryRequest?.abort();summaryRequest=null;
    chosen.clear();clearDetail();summary.hidden=true;summary.replaceChildren();
  }
  function clearSession(){
    ++generation;catalog=null;loading=false;selected='team_test';search.value='';
    clearSelection();armFilter.value='';downloadRequest?.abort();downloadRequest=null;downloading=false;status.textContent='';render();
  }
  function matchesArm(row,value){
    if(!value)return true;
    if(!row.arm||row.arm==='pending')return value==='pending'||(row.allowedArms?.length===1&&row.allowedArms[0]===value);
    return row.arm===value;
  }
  async function fetchArchive(cohort,row,signal){
    const params=new URLSearchParams({cohort});if(row)params.set('participant',row.key);
    const r=await fetch(API_BASE+'/api/admin/study-data/export?'+params,{headers:adminRequestHeaders(),cache:'no-store',signal});
    if(!r.ok)throw Error((await r.json().catch(()=>({}))).message||'读取失败，请重试。');
    return r;
  }
  async function openDetail(row,focus=true){
    const cohort=row.cohort;
    clearDetail();
    if(focus)document.querySelector('.tab[data-tab="users"]').click();
    document.getElementById('legacy-student-data').open=false;
    const title=el('h2','本轮详情 · '+row.participant);
    const meta=el('p',[names[cohort],src[row.source],row.session,participantGroupLabel(row),row.stage].filter(Boolean).join(' · '));
    const action=el('button','下载本轮 JSON');action.type='button';action.className='btn btn-sm btn-outline';
    const close=el('button','收起详情');close.type='button';close.className='btn btn-sm btn-outline';close.onclick=()=>{clearDetail();search.focus();};
    const controls=el('div');controls.className='cohort-actions';controls.append(action,close);
    const notice=el('p');notice.setAttribute('role','status');
    const content=el('div');
    detail.append(title,meta,controls,notice,content);detail.hidden=false;
    if(focus){detail.focus({preventScroll:true});detail.scrollIntoView({block:'start'});}
    action.onclick=()=>download(row);
    if(row.type==='registration'){
      notice.textContent='登记时间：'+(row.createdAt||'—')+'。这位测试者还没有进入学习轮次，目前只有发号或注册记录。';return;
    }
    const request=new AbortController();activeRequest=request;notice.textContent='正在读取本轮作答与知点记录…';
    action.disabled=true;
    try{
      const response=await fetchArchive(cohort,row,request.signal);
      const archive=await response.json();
      if(request.signal.aborted)return;
      const packet=archive.participants?.find(p=>p.member.key===row.key&&p.member.cohort===cohort);
      if(!packet||archive.cohort!==cohort)throw Error('本轮记录与所选人员类别不一致，请刷新名单。');
      const version=archive.protocols?.find(p=>p.source===row.source&&p.type===row.type&&p.id===row.protocol);
      window.StudyRunDetail.render(content,packet,version);
      notice.textContent='';action.disabled=false;
    }catch(e){if(!request.signal.aborted){notice.textContent=e.message||'读取失败，请重试。';const retry=el('button','重新读取');retry.type='button';retry.className='btn btn-sm btn-outline';retry.onclick=()=>openDetail(row,false);notice.append(' ',retry);}}
    finally{if(request===activeRequest)activeRequest=null;}
  }
  function save(blob,name){
    const a=el('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function selectionControls(){
    const eligible=matched.filter(r=>r.status!=='withdrawn');
    const n=eligible.filter(r=>chosen.has(r.key)).length;
    all.checked=n>0&&n===eligible.length;
    all.indeterminate=n>0&&n<eligible.length;
    all.disabled=!eligible.length;
    get('[data-selection-count]').textContent='已选 '+chosen.size+' 条'+(chosen.size>n?'（当前筛选外 '+(chosen.size-n)+' 条）':'');
    get('[data-selection-locate]').disabled=!chosen.size;
    get('[data-selection-clear]').disabled=!chosen.size;
    for(const box of host.querySelectorAll('input[data-run-key]')){
      box.checked=chosen.has(box.dataset.runKey);
      box.closest('tr').classList.toggle('study-picked',box.checked);
    }
  }
  function updateSelection(){
    clearTimeout(selectionTimer);summaryRequest?.abort();summaryRequest=null;
    clearDetail();summary.replaceChildren();summary.hidden=!chosen.size;
    selectionControls();
    if(!chosen.size)return;
    const picked=members().filter(r=>chosen.has(r.key));
    if(picked.length===1&&picked[0].type!=='study'){
      summary.hidden=true;
      selectionTimer=setTimeout(()=>openDetail(picked[0],false),130);return;
    }
    const prompt=el('p','正在汇总 '+picked.length+' 条记录…');prompt.setAttribute('role','status');summary.append(prompt);
    const request=new AbortController();summaryRequest=request;
    selectionTimer=setTimeout(async()=>{
      try{
        const data=await adminApi('/api/admin/study-data/selection',{method:'POST',body:JSON.stringify({cohort:selected,keys:picked.map(r=>r.key)}),signal:request.signal,cache:'no-store'});
        if(request.signal.aborted)return;
        if(data.cohort!==selected||data.participants.length!==chosen.size||!data.participants.every(r=>chosen.has(r.key)))throw Error('所选名单已变化，请刷新后重选。');
        window.StudySelection.render(summary,data,row=>openDetail(picked.find(r=>r.key===row.key)));
      }catch(e){if(!request.signal.aborted){prompt.textContent=e.message||'读取失败';const retry=el('button','重新汇总');retry.type='button';retry.onclick=updateSelection;summary.append(retry);}}
    },160);
  }
  function chooseRow(row){
    if(chosen.size<=1){
      clearSelection();chosen.add(row.key);selectionControls();
    }
    openDetail(row);
  }
  function render(){
    const items=members();
    for(const tab of tabs){
      const id=tab.dataset.cohort;tab.setAttribute('aria-pressed',String(id===selected));
      tab.querySelector('strong').textContent=catalog?String(catalog.participants.filter(r=>r.cohort===id&&r.type!=='registration').length):'…';
    }
    const registrations=items.filter(r=>r.type==='registration').length;
    get('[data-cohort-note]').textContent=notes[selected]+(catalog?' 学习轮次 '+(items.length-registrations)+' 次，仅发号或注册 '+registrations+' 条。':'');
    const failed=(catalog?.sources||[]).filter(s=>!s.ok&&(selected==='team_test'||s.id==='school'));
    get('[data-cohort-health]').textContent=failed.length?failed.map(s=>src[s.id]+'：'+s.message).join('　'):'';
    const table=get('tbody');table.replaceChildren();
    const query=search.value.trim().toLowerCase();
    matched=items.filter(r=>matchesArm(r,armFilter.value)&&[r.participant,r.id,r.session].some(v=>String(v||'').toLowerCase().includes(query)));
    for(const row of [...matched].sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''))){
      const tr=el('tr');
      const pick=el('input');pick.type='checkbox';pick.dataset.runKey=row.key;pick.setAttribute('aria-label','选择 '+row.participant);pick.disabled=row.status==='withdrawn';
      pick.onchange=()=>{if(pick.checked){if(chosen.size>=150){pick.checked=false;status.textContent='一次最多汇总 150 条记录。';return;}chosen.add(row.key);}else chosen.delete(row.key);updateSelection();};
      tr.append(el('td'));tr.lastChild.append(pick);
      const name=el('button',row.participant);name.type='button';name.className='study-person-link';name.disabled=row.status==='withdrawn';name.onclick=()=>chooseRow(row);
      tr.append(el('td'));tr.lastChild.append(name);
      for(const value of [src[row.source]+(row.type==='pilot'?' · 历史预试':''),row.session||'—',participantGroupLabel(row),row.stage])tr.append(el('td',value));
      const cell=el('td'),button=el('button','下载');button.type='button';button.className='btn btn-sm btn-outline';button.disabled=downloading||row.status==='withdrawn';button.addEventListener('click',()=>download(row));const view=el('button','查看详情');view.type='button';view.className='btn btn-sm btn-outline';view.disabled=row.status==='withdrawn'||downloading;
      view.onclick=()=>chooseRow(row);cell.className='cohort-row-actions';cell.append(view,button);tr.append(cell);table.append(tr);
    }
    if(!matched.length){const tr=el('tr'),cell=el('td',items.length?'没有匹配的记录。':loading?'正在读取记录…':!catalog||failed.length?'等待读取完整记录。':'这类参与者还没有学习记录。');cell.colSpan=7;tr.append(cell);table.append(tr);}
    get('[data-cohort-download]').disabled=loading||downloading||!catalog||incomplete();
    get('[data-cohort-csv]').disabled=loading||!catalog||incomplete();
    get('[data-cohort-refresh]').disabled=loading;
    selectionControls();
  }
  async function refresh(){
    clearSelection();const epoch=++generation;loading=true;status.textContent='';render();
    try{
      const result=await adminApi('/api/admin/study-data/roster',{cache:'no-store'});
      if(epoch===generation)catalog=result;
    }catch(e){if(epoch===generation){catalog=null;status.textContent=e.message;}}
    finally{if(epoch===generation){loading=false;render();}}
  }
  async function download(row){
    if(downloading)return;
    const cohort=row?.cohort||selected;const request=new AbortController();downloadRequest=request;downloading=true;status.textContent='正在汇集已保存的问卷、作答、知点交互和评分…';render();
    try{
      const r=await fetchArchive(cohort,row,request.signal);
      const blob=await r.blob();if(request.signal.aborted)return;save(blob,names[cohort]+'-'+(row?row.id:'全体')+'-'+new Date().toISOString().slice(0,10)+'.json');
      status.textContent=names[cohort]+'研究数据已生成，请查看浏览器下载。';
    }catch(e){if(!request.signal.aborted)status.textContent=e.message||'下载中断，请重试。';}
    finally{if(downloadRequest===request){downloadRequest=null;downloading=false;render();}}
  }
  search.oninput=render;armFilter.onchange=render;
  all.onchange=()=>{
    const eligible=matched.filter(r=>r.status!=='withdrawn');
    if(all.checked&&new Set([...chosen,...eligible.map(r=>r.key)]).size>150){status.textContent='请按场次或组别筛到 150 条以内再全选。';selectionControls();return;}
    for(const r of eligible){if(all.checked)chosen.add(r.key);else chosen.delete(r.key);}updateSelection();
  };
  get('[data-selection-clear]').onclick=()=>{clearSelection();selectionControls();};
  get('[data-selection-locate]').onclick=()=>{const panel=summary.hidden?detail:summary;if(panel.hidden&&chosen.size===1){clearTimeout(selectionTimer);openDetail(members().find(r=>chosen.has(r.key)));return;}panel.focus({preventScroll:true});panel.scrollIntoView({block:'start'});};
  for(const t of tabs)t.onclick=()=>{clearSelection();search.value='';armFilter.value='';selected=t.dataset.cohort;status.textContent='';render();};
  get('[data-cohort-download]').onclick=()=>download();
  get('[data-cohort-refresh]').onclick=refresh;
  get('[data-cohort-csv]').onclick=()=>{
    const header=['参与编号','来源','场次','组别','进度','开始时间','学习轮次','用途','发码分组方式'];
    const data=members().map(r=>[r.participant,src[r.source],r.session,arms[r.arm]||r.arm,r.stage,r.createdAt,r.id,names[selected],allocationLabel(r.allowedArms)]);
    const escape=v=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
    save(new Blob(['\ufeff',[header,...data].map(row=>row.map(escape).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),names[selected]+'-进度表.csv');
  };
  window.StudyDataCenter={refresh,placeRoster,reset:clearSession};
})();
