'use strict';
const assert = require('node:assert/strict');
const originalFetch = global.fetch;
const llm = require('../lib/llm');

const request = {
  provider: 'openai-compatible', baseUrl: 'https://model.example.test/v1',
  apiKey: 'connection-test-fixture', model: 'retry-fixture', wireApi: 'responses',
  system: 'Explain a mathematical comparison.', user: 'Compare two numbers.',
  timeoutMs: 4000
};
function failedConnection(code) {
  return new TypeError('fetch failed', {cause: Object.assign(new Error('fixture'), {code})});
}
const success = () => ({ok:true, json:async()=>({model:'retry-fixture',output_text:'3 is greater than 2.'})});

async function main() {
  let attempts=0;
  global.fetch=async()=>{
    if(++attempts===1)throw failedConnection('UND_ERR_CONNECT_TIMEOUT');
    return success();
  };
  const recovered=await llm.completeChat(request);
  assert.equal(attempts,2);
  assert.equal(recovered.modelInfo.transport.attempts,2);
  assert.equal(recovered.modelInfo.transport.connectionRetryCode,'UND_ERR_CONNECT_TIMEOUT');

  attempts=0;
  global.fetch=async()=>{attempts++;throw failedConnection('UND_ERR_SOCKET');};
  await assert.rejects(llm.completeChat({...request,model:'socket-fixture'}),error=>
    error.transport.attempts===1&&error.transport.networkFailureCode==='UND_ERR_SOCKET');
  assert.equal(attempts,1,'ambiguous disconnect must not duplicate the request');

  attempts=0;
  global.fetch=async()=>{attempts++;return {ok:false,status:429,text:async()=>''};};
  await assert.rejects(llm.completeChat({...request,model:'rate-fixture'}),{status:429});
  assert.equal(attempts,1,'provider response is handled by the existing breaker');

  attempts=0;
  const controller=new AbortController();
  global.fetch=async()=>{attempts++;setTimeout(()=>controller.abort(),20);throw failedConnection('ECONNREFUSED');};
  await assert.rejects(llm.completeChat({...request,model:'cancel-fixture',signal:controller.signal}));
  assert.equal(attempts,1,'cancellation interrupts retry wait');
  console.log('PASS one pre-connection retry, audit, ambiguous disconnect, rate limit and cancellation');
}

main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{global.fetch=originalFetch;});
