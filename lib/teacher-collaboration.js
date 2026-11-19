'use strict';
const crypto=require('node:crypto');
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
function createStore({db}){
  function rows(query,args=[]){const d=db.getDbSync();d.run('CREATE TABLE IF NOT EXISTS teacher_review_edits(item_key TEXT PRIMARY KEY, document TEXT NOT NULL); CREATE TABLE IF NOT EXISTS teacher_review_history(id TEXT PRIMARY KEY,document TEXT NOT NULL); CREATE TABLE IF NOT EXISTS teacher_review_signatures(id TEXT PRIMARY KEY,document TEXT NOT NULL);');const s=d.prepare(query);try{s.bind(args);const out=[];while(s.step())out.push(s.getAsObject());return out;}finally{s.free();}}
  const edits=()=>Object.fromEntries(rows('SELECT item_key,document FROM teacher_review_edits ORDER BY item_key').map(r=>[r.item_key,JSON.parse(r.document)]));
  function historyPage(before) {
    if (before !== undefined && (!Number.isSafeInteger(before) || before <= 0)) fail('无法读取这页历史，请重新打开历史记录。');
    const query = 'SELECT rowid AS position,id,document FROM teacher_review_history';
    const page = rows(query + (before === undefined ? '' : ' WHERE rowid < ?') + ' ORDER BY rowid DESC LIMIT 101', before === undefined ? [] : [before]);
    const history = page.slice(0,100).map(row=>({...JSON.parse(row.document),id:row.id}));
    return {history,historyCursor:page.length>100?page[99].position:null};
  }
  function state(catalog){const all=edits(),keys=new Set(['overview',...catalog.sections.flatMap(s=>s.items.map(q=>s.id+':'+q.id))]),current=Object.fromEntries(Object.entries(all).filter(([key,v])=>keys.has(key)&&v.catalogDigest===catalog.sourceDigest));const digest=hash({source:catalog.sourceDigest,edits:current});return {digest,edits:current,signatures:rows("SELECT json_remove(document,'$.snapshot') AS document FROM teacher_review_signatures ORDER BY rowid DESC").map(r=>{const x=JSON.parse(r.document);return {...x,current:x.digest===digest};}),...historyPage()};}
  function mutate(catalog,input){
    if(input.action==='read_history')return historyPage(input.before);
    const current=state(catalog);
    const signing=input.action==='sign',signatureName=String(input.signature||'').trim();
    const editor=String(input.editor||'').trim() || (signing?signatureName:'');
    if(!editor||editor.length>80)fail('请填写审阅姓名（最多80个字）');
    if(input.action==='sign'){
      if(input.confirmed!==true||signatureName!==editor)fail('请核对签名处的姓名，并勾选本人确认');
      const requestId=input.requestId;
      if(requestId!==undefined && (typeof requestId!=='string'||!/^[0-9a-f-]{36}$/i.test(requestId)))fail('提交编号无效，请刷新后再试');
      const decision=input.decision==='approved'?'approved':'changes_requested',note=String(input.note||'').trim();
      if(note.length>2000)fail('总体意见最多可填写2000个字');
      if(requestId){
        const prior=current.signatures.find(s=>s.id===requestId);
        if(prior){
          if(prior.digest!==input.digest||prior.editor!==editor||prior.note!==note||prior.decision!==decision)fail('提交编号已被使用，请重新核对意见。',409);
          return current;
        }
      }
      if(input.digest!==current.digest)fail('内容刚有更新，请重新查看后签名。',409);
      const result={id:requestId||crypto.randomUUID(),editor,signature:editor,digest:current.digest,at:new Date().toISOString(),decision,note,snapshot:{overview:catalog.overview,sections:catalog.sections,edits:current.edits}};
      db.getDbSync().run('INSERT INTO teacher_review_signatures VALUES(?,?)',[result.id,JSON.stringify(result)]);db.saveNow();return state(catalog);
    }
    const key=String(input.key||''),valid=key==='overview'||catalog.sections.some(s=>s.items.some(q=>s.id+':'+q.id===key));if(!valid)fail('审阅条目不存在',404);
    const previous=current.edits[key]||null;
    if((input.revision||0)!==(previous?.revision||0))fail('另一位教师已经修改了这一条。你的文字仍保留，请查看新内容后合并。',409);
    if(input.catalogDigest!==catalog.sourceDigest)fail('材料已更新，请刷新并核对后继续。',409);
    if(typeof input.text!=='string'||input.text.length>30000||!input.text.trim())fail('请填写修订内容');
    if(!['pending','approved','needs_changes'].includes(input.status))fail('请选择审阅结论');
    const result={key,text:input.text.trim(),note:String(input.note||'').trim().slice(0,3000),status:input.status,revision:(previous?.revision||0)+1,editor,at:new Date().toISOString(),catalogDigest:catalog.sourceDigest};
    const d=db.getDbSync();d.run('BEGIN');try{d.run('INSERT INTO teacher_review_edits VALUES(?,?) ON CONFLICT(item_key) DO UPDATE SET document=excluded.document',[key,JSON.stringify(result)]);d.run('INSERT INTO teacher_review_history VALUES(?,?)',[crypto.randomUUID(),JSON.stringify({key,editor,at:result.at,before:previous,after:result})]);d.run('COMMIT');}catch(e){d.run('ROLLBACK');throw e;}db.saveNow();return state(catalog);
  }
  function signature(id){const row=rows('SELECT document FROM teacher_review_signatures WHERE id=?',[id])[0];if(!row)fail('签名记录不存在',404);return JSON.parse(row.document);}
  return {state,mutate,signature};
}
module.exports={createStore};
