'use strict';

// A small deterministic harness for the browser request handler. It exercises
// recovery against the real history-response contract without a model or DB.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../app/main/knowledge-assistant.js'),'utf8');
function section(start,end){
  const a=source.indexOf(`  ${start}`),b=source.indexOf(`  ${end}`,a+start.length);
  assert.ok(a>=0&&b>a);
  return source.slice(a,b);
}
const helpers=section('function resetUncommittedConversation(', 'function refreshAssistantProviderForMessage(')+
  section('function assistantRequestMessage(', 'function parseStreamLine(')+
  section('async function recoverSubmittedTurn(', 'async function submitQuestion(');

function harness(payload,{fail=false,savedDraft='question',cancelDuringHistory=false,changeOwner=false}={}){
  const request=new AbortController();
  const currentUser={id:'local-user-test',role:'user',content:'Same question'};
  const currentAnswer={id:'local-assistant-test',role:'assistant',content:'partial...',streaming:true,requestedUserMessageId:'turn-2',requestConversationId:'conv-1'};
  const prior={id:'answer-1',role:'assistant',content:'Existing answer'};
  const tracked=[];const state={authToken:'owner-1'};
  const scope=vm.createContext({AbortController,setTimeout,clearTimeout,URLSearchParams,
    state,activeRequest:request,activeConversationId:'conv-1',messages:[prior,currentUser,currentAnswer],conversations:[],provider:{id:'openai',live:true},
    navigator:{onLine:true},QUIZ_LOCKED_MESSAGE:'locked',CONVERSATION_TURN_LIMIT:10,
    currentQuizSubmitted:false,pendingProactivePrompt:null,assistantParams:()=>new URLSearchParams({unitId:'unit-1'}),
    fetch:async(_url,options)=>{
      assert.equal(options.headers.Authorization,'Bearer owner-1');
      if(fail)throw new Error('INTERNAL_ENDPOINT_DETAILS');
      if(cancelDuringHistory)request.abort();
      if(changeOwner)state.authToken='different-owner';
      return {ok:true,json:async()=>payload};
    },
    applyQuota:q=>tracked.push(q),refreshAssistantProviderForMessage:m=>tracked.push(m.provider),renderConversations:()=>{},
    usableProactivePrompt:p=>p?.id==='prompt-2',savedDraft});
  vm.runInContext(helpers,scope);
  return {scope,request,currentUser,currentAnswer,prior,tracked};
}
const firstPair=[{id:'turn-1',role:'user',content:'Same question'},
  {id:'answer-1',role:'assistant',content:'Existing answer',contextRef:{requestId:'turn-1'}}];
const savedPair=[{id:'turn-2',role:'user',content:'Same question'},
  {id:'answer-2',role:'assistant',content:'Complete reply',provider:'openai',contextRef:{requestId:'turn-2'}}];
const base={ok:true,conversation:{id:'conv-1'},quizSubmitted:true,quota:{remaining:8},messages:[...firstPair,...savedPair]};

(async()=>{
  const good=harness({...base,pendingQuizReviewPrompt:{id:'prompt-2'}});
  assert.equal(await good.scope.recoverSubmittedTurn({},good.request,'owner-1',good.currentUser,good.currentAnswer),true);
  assert.equal(good.currentUser.id,'turn-2');
  assert.equal(good.currentAnswer.id,'answer-2');
  assert.equal(good.currentAnswer.content,'Complete reply');
  assert.equal(good.currentAnswer.streaming,false);
  assert.equal(good.scope.messages[0],good.prior);
  assert.equal(good.scope.pendingProactivePrompt.id,'prompt-2');
  assert.equal(good.request.completedTurn,true);
  good.request.pendingConversationId='conv-1';good.request.previousConversationId='';
  good.scope.resetUncommittedConversation(good.request);
  assert.equal(good.scope.activeConversationId,'conv-1','a recovered committed turn must retain the conversation');
  for(const [payload,options] of [
    [{...base,messages:firstPair},{}],
    [{...base,messages:[...firstPair,savedPair[0],{...savedPair[1],contextRef:{requestId:'turn-other'}}]},{}],
    [{...base,conversation:{id:'other-conversation'}},{}],
    [base,{fail:true}],[base,{cancelDuringHistory:true}],[base,{changeOwner:true}]
  ]){
    const h=harness(payload,options);
    assert.equal(await h.scope.recoverSubmittedTurn({},h.request,'owner-1',h.currentUser,h.currentAnswer),false);
    assert.equal(h.currentUser.id,'local-user-test');
    assert.equal(h.currentAnswer.content,'partial...');
    assert.equal(h.scope.messages[0],h.prior);
    assert.equal(h.scope.savedDraft,'question');
  }
  const cancelled=harness(base);cancelled.request.pendingConversationId='conv-1';cancelled.request.previousConversationId='';
  cancelled.scope.resetUncommittedConversation(cancelled.request);
  assert.equal(cancelled.scope.activeConversationId,'','a failed first turn must retry without an unsaved conversation ID');
  cancelled.scope.activeConversationId='conv-1';cancelled.request.previousConversationId='conv-1';
  cancelled.scope.resetUncommittedConversation(cancelled.request);
  assert.equal(cancelled.scope.activeConversationId,'conv-1','a failed later turn retains the persisted conversation');
  const fallback=harness({...base,messages:[...firstPair,savedPair[0],{...savedPair[1],provider:'fallback',contextRef:{requestId:'turn-2',fallback:true}}]});
  assert.equal(await fallback.scope.recoverSubmittedTurn({},fallback.request,'owner-1',fallback.currentUser,fallback.currentAnswer),true);
  assert.equal(fallback.currentAnswer.fallback,true);
  assert.equal(fallback.currentAnswer.provider,'fallback');
  assert.doesNotMatch(good.scope.assistantRequestMessage(new Error('INTERNAL_ENDPOINT_DETAILS')), /INTERNAL|Error/);
  assert.match(good.scope.assistantRequestMessage({status:401}),/重新登录/);
  assert.match(good.scope.assistantRequestMessage({code:'assistant_daily_quota_exhausted'}),/额度已用完/);
  assert.match(good.scope.assistantRequestMessage({code:'independent_check_in_progress'}),/独立检查/);
  console.log('Assistant turn recovery: exact identity, earlier identical question, failed history, cancellation, owner switch, fallback label and student-safe errors passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
