'use strict';
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {createStore} = require('../lib/teacher-collaboration');

async function main(){
  const SQL=await require('sql.js')(),database=new SQL.Database();
  const db={getDbSync:()=>database,saveNow(){}};
  const store=createStore({db});
  const catalog={sourceDigest:'sample',overview:{title:'演练材料'},sections:[{id:'math',items:[{id:'1',text:'示例题'}]}]};
  const digest=store.state(catalog).digest;
  const sign={action:'sign',digest,editor:'',signature:'测试教师',confirmed:true,decision:'changes_requested',note:'请标注对应知识点',requestId:randomUUID()};
  assert.equal(store.mutate(catalog,sign).signatures.length,1);
  assert.equal(store.mutate(catalog,sign).signatures.length,1);
  assert.throws(()=>store.mutate(catalog,{...sign,note:'不同意见'}),e=>e.status===409);
  assert.throws(()=>store.mutate(catalog,{...sign,confirmed:false}),/勾选/);
  assert.throws(()=>store.mutate(catalog,{...sign,editor:'另一位'}),/核对/);
  assert.equal(store.signature(sign.requestId).snapshot.sections[0].id,'math');
  const edit={key:'math:1',catalogDigest:'sample',editor:'测试教师',status:'needs_changes',text:'修订题文'};
  for(let i=0;i<104;i++)store.mutate(catalog,{...edit,revision:i,note:'第'+(i+1)+'次建议'});
  const state=store.state(catalog);
  assert.equal(state.history.length,100);
  assert(!state.signatures[0].current);assert(!state.signatures[0].snapshot);
  assert.equal(state.history[0].after.note,'第104次建议');
  const older=store.mutate(catalog,{action:'read_history',before:state.historyCursor});
  assert.equal(older.history.length,4);assert.equal(older.historyCursor,null);
  assert.equal(older.history.at(-1).after.note,'第1次建议');
  assert.equal(new Set([...state.history,...older.history].map(h=>h.id)).size,104);
  assert.equal(store.mutate(catalog,sign).signatures.length,1,'retry already saved signature after another teacher edits');
  assert.throws(()=>store.mutate(catalog,{action:'read_history',before:-1}));
  const restarted=createStore({db:{getDbSync:()=>reopened,saveNow(){}}}),reopened=new SQL.Database(database.export());
  assert.equal(restarted.state(catalog).history[0].after.note,'第104次建议');
  console.log('PASS: single signature field, legacy clients, retry without duplicate, scholarly sign-off snapshot, chronological history including older pages, and persisted revisions.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
