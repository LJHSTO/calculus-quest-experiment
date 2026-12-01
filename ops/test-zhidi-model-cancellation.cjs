'use strict';
// Actual local browser/server and a deliberately stalled synthetic provider.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {spawn}=require('node:child_process'),{chromium}=require('playwright-core');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const listen=server=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve(server.address().port));});
async function eventually(check,ms=10000){const until=Date.now()+ms;while(Date.now()<until){if(check())return;await wait(50);}throw new Error('Expected event was not observed before deadline');}
async function main(){
  const calls=[];let child,browser;
  const stub=http.createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;let request;try{request=JSON.parse(body);}catch{res.writeHead(400);res.end();return;}const entry={closed:false,structured:Boolean(request.text?.format)};calls.push(entry);res.on('close',()=>{entry.closed=true;});/* deliberately never respond */});
  const modelPort=await listen(stub),probe=http.createServer(),port=await listen(probe);await new Promise(r=>probe.close(r));
  const folder=fs.mkdtempSync(path.join(process.cwd(),'data/rehearsal/model-cancel.'));
  try{
    child=spawn(process.execPath,['server.js',String(port)],{cwd:process.cwd(),stdio:['ignore','ignore','ignore'],env:{...process.env,HOST:'127.0.0.1',NODE_ENV:'development',LOCAL_REVIEW_MODE:'true',TEAM_TEST_CHANNEL:'',DB_PATH:path.join(folder,'test.db'),BASE_PATH:'',APP_VERSION:'model-cancel-qa',PROACTIVE_EXPERIMENT_ID:'model-cancel-qa',NODE_USE_ENV_PROXY:'0',HTTP_PROXY:'',HTTPS_PROXY:'',http_proxy:'',https_proxy:'',LLM_PROVIDER:'openai-compatible',OPENAI_COMPATIBLE_BASE_URL:`http://127.0.0.1:${modelPort}/v1`,OPENAI_COMPATIBLE_API_KEY:'synthetic-cancel-fixture',OPENAI_COMPATIBLE_MODEL:'fixture-model',OPENAI_COMPATIBLE_WIRE_API:'responses',LEARNING_ASSISTANT_MODEL:'fixture-model'}});
    const base=`http://127.0.0.1:${port}/`;let ready=false;
    for(let i=0;i<100;i++){try{ready=(await fetch(base+'api/health')).ok;}catch{}if(ready)break;if(child.exitCode!==null)throw Error('Fixture server exited');await wait(100);}assert(ready);
    browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(30000);
    await page.goto(base+'?study=B');await page.getByLabel('体验环节').selectOption('GH-01-K01');await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return s.signedIn&&s.active&&s.loaded&&s.unitId==='GH-01-K01';});
    await page.locator('#zhidi-floating-companion:visible').click();await page.locator('#knowledge-question-input:visible').fill('同一个输入为什么不能有两个输出？');await page.locator('[data-knowledge-send]:visible').click();
    await eventually(()=>calls.length===1);await page.getByRole('button',{name:'停止等待，继续学习'}).click();await eventually(()=>calls[0].closed);console.log('PASS manual question cancellation releases upstream request');
    await page.locator('#zhidi-floating-companion:visible').click().catch(()=>{});
    const next=page.locator('[data-learning-primary-action]:visible');await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));if(await next.innerText()==='继续本节讲解')await next.click();await next.click();
    const iframe=page.locator('[data-original-core-task] iframe[data-core-scene]:visible');await iframe.waitFor();const frame=await(await iframe.elementHandle()).contentFrame();await frame.waitForFunction(()=>Boolean(window.OpenMaicLearningEvidence));
    const start=frame.getByRole('button',{name:'开始挑战',exact:true});if(await start.isVisible())await start.click();
    async function solve(x,a,b){await frame.locator('#input-grid button').filter({hasText:new RegExp('^'+x+'$')}).click();await frame.locator('#out-a').fill(String(a));await frame.locator('#out-b').fill(String(b));await frame.locator('button[onclick="submitComparison()"]').click();await frame.locator('#options-container button').first().click();}
    await solve(2,5,7);const advance=frame.locator('.r7-continue:visible');if(await advance.count())await advance.click();await solve(0,-1,1);
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.inquiry?.purpose==='enrichment_opportunity',null,{timeout:25000});
    const invite=page.locator('.support-inquiry:visible');await invite.waitFor();await page.locator('#zhidi-floating-companion:visible').click();await invite.getByRole('button',{name:'想挑战一下',exact:true}).click();
    await eventually(()=>calls.length===2);const cancel=page.getByRole('button',{name:'取消讲解，继续学习',exact:true});await cancel.click();await eventually(()=>calls[1].closed);
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status==='closed'||!KnowledgeAssistant.designSpaceSnapshot().supportCycle);
    assert.equal(await page.evaluate(()=>CoreLearningActivity.originalResult(getUnit()).stageCount),4);console.log('PASS proactive help cancellation releases upstream request and preserves core progress');
  }finally{if(browser)await browser.close();if(child&&child.exitCode===null){child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),wait(4000)]);}stub.closeAllConnections();await new Promise(r=>stub.close(r));}
}
main().catch(error=>{console.error(error.message||error);process.exitCode=1;});
