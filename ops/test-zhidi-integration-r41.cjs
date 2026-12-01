"use strict";

const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {chromium}=require("playwright-core");
const contract=require("../app/shared/core-learning-task");

async function main(){
  const browser=await chromium.launch({channel:"chrome",headless:true});
  const base=process.env.ZHIDI_LOCAL_URL||"http://127.0.0.1:8787/calculus_quest/";
  assert.match(base,/^http:\/\/(127\.0\.0\.1|localhost):\d+\//,"Use the isolated local review service");
  const output=process.env.ZHIDI_QA_OUTPUT;
  const point="GH-01-K01",task=contract.definitions[point];
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  if(process.env.ZHIDI_TEST_SOURCE==='true'){
    const source=fs.readFileSync('index.html','utf8');
    const files=[...source.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m=>m[1].split('?')[0]).filter(file=>file!=='app/main/error-monitoring.js');
    const bundle=files.map(file=>fs.readFileSync(file,'utf8')).join('\n;\n');
    await page.route('**/assets/learning-runtime.js*',route=>route.fulfill({contentType:'text/javascript',body:bundle}));
  }
  const errors=[];page.on("pageerror",error=>errors.push(error.message));
  page.setDefaultTimeout(20000);
  try{
    await page.goto(base+"?study=B");
    if(process.env.ZHIDI_TEST_SOURCE==='true')await page.addStyleTag({path:'app/main/knowledge-assistant.css'});
    await page.getByLabel("体验环节").selectOption(point);
    await page.getByRole("button",{name:"进入环节",exact:true}).click();
    await page.waitForFunction(id=>getUnit()?.id===id,point);
    const next=page.locator("#learning-action-dock [data-learning-primary-action]:visible");
    const pet=page.locator("#zhidi-floating-companion:visible");
    await pet.locator(".zhidi-pet-avatar").waitFor();
    await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    for(let i=0;i<5&&(await next.innerText())==="继续本节讲解";i++){
      await next.click();
      await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
    }
    assert.equal(await next.innerText(),"开始核心互动");
    await next.click();
    const activity=page.locator("[data-core-learning-task]:visible");
    await activity.locator(".core-task-section").nth(0).locator('[data-choice="uncertain"]').click();
    for(const group of task.groups){
      await activity.locator('[data-core-condition="'+task.conditions.find(c=>c.group===group).id+'"]').click();
      await page.waitForTimeout(500);
    }
    let invitation=page.locator(".support-inquiry:visible").first();
    if(!await invitation.isVisible()){
      await activity.locator(".core-task-section").nth(2).locator('[data-choice="'+task.correct+'"]').click();
      await activity.locator("[data-core-submit]").click();
    }
    await invitation.waitFor({timeout:30000});
    const id=await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.id);
    assert(id);
    await pet.click();
    await invitation.waitFor();
    await page.mouse.move(400,260,{steps:6});await page.mouse.wheel(0,120);
    await page.waitForTimeout(1200);
    assert(await invitation.isVisible());
    assert(await pet.isVisible());
    assert(await pet.evaluate(n=>{const r=n.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return n===hit||n.contains(hit);}));
    assert.equal(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.id),id);
    await page.evaluate(()=>KnowledgeAssistant.open());
    assert.equal(await page.locator("#knowledge-assistant-root.is-open").count(),0,"Embedded help owns the dialogue");
    if(output){fs.mkdirSync(output,{recursive:true});await page.screenshot({path:path.join(output,"zhidi-invitation.png")});}
    await page.setViewportSize({width:390,height:850});
    await pet.waitFor();
    await page.waitForTimeout(200);
    assert(await pet.evaluate(n=>{const r=n.getBoundingClientRect(),shell=document.querySelector('.core-learning-workspace').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&shell.width>=document.documentElement.clientWidth-2;}),"Mobile companion stays in view without reserving a gutter");
    assert(await pet.evaluate(n=>{const r=n.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return n===hit||n.contains(hit);}));
    if(output)await page.screenshot({path:path.join(output,"zhidi-mobile.png")});
    await page.setViewportSize({width:1440,height:900});
    await pet.click();
    await invitation.waitFor();
    await invitation.locator('footer button').first().click();
    await page.locator(".support-assistance-actions:visible").waitFor({timeout:50000});
    const supportAudit=await page.evaluate(()=>{
      const c=KnowledgeAssistant.designSpaceSnapshot().supportCycle,audit=c.content?.audit||{};
      return {provider:audit.provider,fallback:audit.fallback,requested:audit.model?.requestedModel,reported:audit.model?.reportedModel,reason:audit.error||audit.reason||audit.failureCode,excerpt:c.content?.message?.slice(0,90)};
    });
    console.log('MODEL_SUPPORT',JSON.stringify(supportAudit));
    const tool=page.locator(".support-assistance-tool:visible").filter({hasText:"帮我计算一个例子"}).first();
    assert.equal(await tool.locator(".support-assistance-result").count(),0);
    await tool.locator("summary").click();
    const authorized=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/learning/support-cycle')&&r.request().postDataJSON().operation==='authorize');
    await tool.getByRole("button",{name:"允许这一次",exact:true}).click();
    assert((await authorized).ok());
    await tool.locator(".support-assistance-result table").waitFor();
    assert.deepEqual(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle.toolActions.map(r=>r.status)),["authorized"]);
    await tool.locator(".support-assistance-result table").scrollIntoViewIfNeeded();
    if(output)await page.screenshot({path:path.join(output,"zhidi-authorized-example.png")});
    await tool.getByRole("button",{name:"收起本次演示结果"}).click();
    await tool.locator(".support-assistance-result").waitFor({state:"hidden"});
    assert.equal(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle.toolActions[0].status),"undone");
    const alternative=page.getByRole("button",{name:"试试另一种课件",exact:true});
    if(await alternative.isVisible()){
      await alternative.click();
      await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().sceneType==='game');
      assert.equal(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.id),id);
      await page.getByRole("button",{name:"回到原来的核心任务",exact:true}).click();
      await activity.waitFor();
      assert.equal(await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.id),id);
    }
    const reply=page.getByRole('textbox',{name:'回复知点',exact:true});
    await reply.fill('如果两条规则在两个已观察的输入输出相同，怎样再检查一次？');
    await page.getByRole('button',{name:'发送我的想法',exact:true}).click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().taskMessages.some(m=>m.role==='assistant'&&!m.streaming&&!m.error&&m.content),null,{timeout:60000});
    const modelReply=await page.evaluate(()=>{
      const message=KnowledgeAssistant.designSpaceSnapshot().taskMessages.filter(m=>m.role==='assistant'&&!m.streaming&&!m.error).at(-1);
      return {provider:message.provider,fallback:message.fallback,excerpt:message.content?.slice(0,90),supportCycleId:message.contextRef?.supportCycleId};
    });
    assert.equal(modelReply.supportCycleId,id,'The reply must stay linked to the accepted support round');
    console.log('MODEL_REPLY',JSON.stringify(modelReply));
    await page.getByRole("button",{name:"结束这轮帮助",exact:true}).click();
    await page.waitForFunction(()=>!SupportCycleUI.active(KnowledgeAssistant.designSpaceSnapshot().supportCycle));
    const runBefore=await page.evaluate(()=>ThreeArmStudyUI.run?.id);
    await page.getByLabel('体验环节').selectOption('review-mid');
    await page.getByRole('button',{name:'进入环节',exact:true}).click();
    const review=page.locator('dialog.study-review-dialog:visible');
    await review.waitFor();
    assert.equal(await page.evaluate(()=>ThreeArmStudyUI.run?.id),runBefore,'Review should retain original synthetic run');
    const reviewText=await review.textContent();
    assert.match(reviewText,/核心互动/);
    assert.match(reviewText,/我授权知点 · 查看示例计算/);
    assert.match(reviewText,/我撤销了 · 查看示例计算/);
    assert.match(reviewText,/如果两条规则在两个已观察的输入输出相同/);
    assert(reviewText.includes(modelReply.excerpt),'The same-round model reply must be in the B review');
    assert(!reviewText.includes('主动提问 · 主动提问'),'A same-round reply must not be counted as a separate episode');
    if(output){
      await page.screenshot({path:path.join(output,'zhidi-review.png')});
      const authorization=review.getByText('我授权知点 · 查看示例计算',{exact:true}).first();
      await authorization.scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(output,'zhidi-review-actions.png')});
    }
    assert.deepEqual(errors,[]);
    console.log("PASS local integrated pet, embedded locator, persistent invitation, same-scope assistance authorization/undo, alternate and closure");
  }finally{await browser.close();}
}

main().catch(error=>{console.error(error);process.exitCode=1;});
