'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../app/main/core.js'),'utf8');
const load=source.slice(source.indexOf('function loadState()'),source.indexOf('\nstate = loadState();'));
const storage=entries=>{const data=new Map(entries);return{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};};
function loadCached(local){
 const ctx=vm.createContext({window:{LOCAL_REVIEW:local},learningDefaults:()=>({completed:[]}),LAST_PARTICIPANT_KEY:'last',STORAGE_KEY:'state',AUTH_TOKEN_KEY:'auth',storageKeyFor:p=>'state:'+p,normalizeLearningStateCompatibility:s=>s,
  localStorage:storage([['last','old-B'],['state:old-B',JSON.stringify({participant:{participantId:'old-B'},note:'保留的审核笔记'})]]),sessionStorage:storage([['auth','other-group-token']])});
 return vm.runInContext(load+'\nloadState()',ctx);
}
assert.equal(loadCached(false).authToken,'other-group-token','ordinary sign-in restoration remains unchanged');
assert.equal(loadCached(true).authToken,'','audit startup cannot issue requests with another group’s cached token');
assert.equal(loadCached(true).note,'保留的审核笔记','do not erase saved audit work');
(async()=>{
 const events=[],state=loadCached(true),ctx={state,AUTH_TOKEN_KEY:'audit-B-round',LAST_PARTICIPANT_KEY:'last-B',sessionStorage:storage([]),localStorage:storage([]),fetch:async()=>({ok:true,json:async()=>({token:'new-B-token',participant:{participantId:'new-B-run',study:{id:'new-B-run',arm:'B'}}})})};
 ctx.window={LOCAL_REVIEW:true,LOCAL_REVIEW_ROUND:'new-round',StudyEntry:{arm:'B'},addEventListener(){},ThreeArmStudyUI:{setRun(run){assert.equal(state.authToken,'','bind the new round before authenticated requests can start');events.push(run.id);}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../app/main/rehearsal.js'),'utf8'),ctx);
 await ctx.window.Rehearsal.enter();
 assert.deepEqual(events,['new-B-run']);assert.equal(state.authToken,'new-B-token');assert.equal(state.participant,null,'normal startup must restore learning state under the newly resolved identity');
 assert.equal(ctx.sessionStorage.getItem('audit-B-round'),'new-B-token');
 const data=fs.readFileSync(require.resolve('../app/main/data.js'),'utf8').split('\n').find(l=>l.startsWith('const AUTH_TOKEN_KEY'));
 const keys=['A','B','C'].map(arm=>vm.runInNewContext(data+'\nAUTH_TOKEN_KEY',{window:{LOCAL_REVIEW:true,StudyEntry:{arm},LOCAL_REVIEW_ROUND:'round-1'}}));
 assert.equal(new Set(keys).size,3);
 assert.notEqual(keys[1],vm.runInNewContext(data+'\nAUTH_TOKEN_KEY',{window:{LOCAL_REVIEW:true,StudyEntry:{arm:'B'},LOCAL_REVIEW_ROUND:'round-2'}}));
 console.log('PASS: audit identity resolves before authentication; groups and rounds use separate tokens; existing notes and ordinary login restoration retained.');
})().catch(e=>{console.error(e);process.exitCode=1;});
