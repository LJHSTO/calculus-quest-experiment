'use strict';
// Explicit local, synthetic account. No participant data or secrets in output.
const assert=require('node:assert/strict'),{chromium}=require('playwright-core');
assert(process.argv.includes('--live'),'Live model call requires --live');
const base=process.env.ZHIDI_LOCAL_URL||'http://127.0.0.1:8787/calculus_quest/';
assert.match(base,/^http:\/\/(localhost|127\.0\.0\.1):\d+\//);
async function main(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(60000);
    await page.goto(base+'?study=B');
    await page.getByLabel('体验环节').selectOption('GH-01-K01');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return getUnit()?.id==='GH-01-K01'&&s.signedIn&&s.active&&s.loaded&&s.taskReady!==false&&!s.busy;});
    await page.locator('#zhidi-floating-companion:visible').click();
    await page.locator('#knowledge-question-input:visible').waitFor();
    const ask=async question=>{
      const started=Date.now();
      const previous=await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().taskMessages.filter(m=>m.role==='assistant').at(-1)?.id||'');
      await page.locator('#knowledge-question-input:visible').fill(question);
      await page.locator('[data-knowledge-send]:visible').click();
      await page.waitForFunction(id=>{const s=KnowledgeAssistant.designSpaceSnapshot();const reply=s.taskMessages.filter(m=>m.role==='assistant').at(-1);return reply&&reply.id!==id&&!reply.streaming;},previous,{timeout:60000});
      const result=await page.evaluate(async()=>{
        const s=KnowledgeAssistant.designSpaceSnapshot(),reply=s.taskMessages.filter(m=>m.role==='assistant').at(-1);
        const url='api/learning/assistant/history?'+new URLSearchParams({unitId:s.unitId,chapterId:s.chapterId,sceneType:s.sceneType||'slide'});
        const res=await fetch(url,{headers:{Authorization:`Bearer ${state.authToken}`}});const data=await res.json();
        const saved=(data.messages||[]).find(m=>m.id===reply?.id);return {reply,saved,status:res.status};
      });
      const {reply,saved}=result,audit=saved?.contextRef?.modelAudit;
      assert.equal(result.status,200);assert.ok(saved,'The stream must end with a persisted answer');
      console.log(JSON.stringify({ms:Date.now()-started,provider:reply.provider,fallback:reply.fallback,requested:audit?.requestedModel,reported:audit?.reportedModel,identity:audit?.identityMatch,code:audit?.failureCode,transport:audit?.transport}));
      assert.equal(reply.fallback,false,'The actual model turn must not fall back');assert.equal(audit?.requestedModel,'gpt-6-luna');assert.match(audit?.reportedModel||'',/^gpt-6-luna(?:-\d{4}-\d{2}-\d{2})?$/);
      assert.ok(reply.content.length>10);
      return reply.content;
    };
    const first=await ask('函数里为什么两个不同的输入可以得到相同的输出？请给我一个简短的例子。');
    const second=await ask('如果同一个输入有两个不同的输出，会发生什么？请从函数规则的条件解释。');
    assert.notEqual(first,second);console.log('PASS two actual model turns through the browser and learning server');
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error.message||error);process.exitCode=1;});
