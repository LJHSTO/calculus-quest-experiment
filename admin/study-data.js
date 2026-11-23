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
  let selected='team_test',catalog=null,loading=false,downloading=false,generation=0;
  const members=()=> (catalog?.participants||[]).filter(r=>r.cohort===selected);
  const incomplete=()=> (catalog?.sources||[]).some(s=>!s.ok&&(selected==='team_test'||s.id==='school'));
  const status=get('[data-cohort-result]');
  function save(blob,name){
    const a=el('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function render(){
    const items=members();
    for(const tab of tabs){
      const id=tab.dataset.cohort;tab.setAttribute('aria-pressed',String(id===selected));
      tab.querySelector('strong').textContent=catalog?String(catalog.participants.filter(r=>r.cohort===id&&r.type!=='registration').length):'…';
    }
    const registrations=items.filter(r=>r.type==='registration').length;
    get('[data-cohort-note]').textContent=notes[selected]+(catalog?' 已入组 '+(items.length-registrations)+' 次，已发编号待入组 '+registrations+' 条。':'');
    const failed=(catalog?.sources||[]).filter(s=>!s.ok&&(selected==='team_test'||s.id==='school'));
    get('[data-cohort-health]').textContent=failed.length?failed.map(s=>src[s.id]+'：'+s.message).join('　'):'';
    const table=get('tbody');table.replaceChildren();
    for(const row of [...items].sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''))){
      const tr=el('tr');
      for(const value of [row.participant,src[row.source]+(row.type==='pilot'?' · 历史预试':''),row.session||'—',arms[row.arm]||row.arm||'—',row.stage])tr.append(el('td',value));
      const cell=el('td'),button=el('button','下载');button.type='button';button.className='btn btn-sm btn-outline';button.disabled=downloading||row.status==='withdrawn';button.addEventListener('click',()=>download(row));cell.append(button);tr.append(cell);table.append(tr);
    }
    if(!items.length){const tr=el('tr'),cell=el('td',loading?'正在读取记录…':!catalog||failed.length?'等待读取完整记录。':'这类参与者还没有学习记录。');cell.colSpan=6;tr.append(cell);table.append(tr);}
    get('[data-cohort-download]').disabled=loading||downloading||!catalog||incomplete();
    get('[data-cohort-csv]').disabled=loading||!catalog||incomplete();
    get('[data-cohort-refresh]').disabled=loading;
  }
  async function refresh(){
    const epoch=++generation;loading=true;status.textContent='';render();
    try{
      const result=await adminApi('/api/admin/study-data/roster',{cache:'no-store'});
      if(epoch===generation)catalog=result;
    }catch(e){if(epoch===generation){catalog=null;status.textContent=e.message;}}
    finally{if(epoch===generation){loading=false;render();}}
  }
  async function download(row){
    if(downloading)return;
    const cohort=selected;downloading=true;status.textContent='正在汇集已保存的问卷、作答、知点交互和评分…';render();
    try{
      const params=new URLSearchParams({cohort});if(row)params.set('participant',row.key);
      const r=await fetch(API_BASE+'/api/admin/study-data/export?'+params,{headers:adminRequestHeaders(),cache:'no-store'});
      if(!r.ok)throw Error((await r.json()).message||'下载失败，请重试。');
      const blob=await r.blob();save(blob,names[cohort]+'-'+(row?row.id:'全体')+'-'+new Date().toISOString().slice(0,10)+'.json');
      status.textContent=names[cohort]+'研究数据已生成，请查看浏览器下载。';
    }catch(e){status.textContent=e.message||'下载中断，请重试。';}
    finally{downloading=false;render();}
  }
  for(const t of tabs)t.onclick=()=>{selected=t.dataset.cohort;status.textContent='';render();};
  get('[data-cohort-download]').onclick=()=>download();
  get('[data-cohort-refresh]').onclick=refresh;
  get('[data-cohort-csv]').onclick=()=>{
    const header=['参与编号','来源','场次','组别','进度','开始时间','学习轮次','用途'];
    const data=members().map(r=>[r.participant,src[r.source],r.session,arms[r.arm]||r.arm,r.stage,r.createdAt,r.id,names[selected]]);
    const escape=v=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
    save(new Blob(['\ufeff',[header,...data].map(row=>row.map(escape).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),names[selected]+'-进度表.csv');
  };
  window.StudyDataCenter={refresh};
})();
