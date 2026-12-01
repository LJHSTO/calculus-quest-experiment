'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..'),out=process.env.SUPPORT_R13_OUTPUT;
assert(out,'请通过 SUPPORT_R13_OUTPUT 指定私有证据目录');fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:1100,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 try{
  await page.route('http://support-fixture.test/**',r=>r.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta charset="utf-8"><body><main class="multi-scene-scene-panel"><div data-knowledge-scene-stage>原课件</div></main></body></html>'}));
  await page.goto('http://support-fixture.test/');
  await page.addStyleTag({path:path.join(root,'app/main/learning-workspace.css')});
  await page.evaluate(()=>{
   window.SupportCycleUI={active:c=>c?.status==='engaged',deferInquiry:()=>false,manualOpen:()=>false};
   window.KnowledgeAssistant={
    createSupportContent(){return document.createDocumentFragment();},
    createQuestionContext(id){const n=document.createElement('p');n.className='support-question-context';n.textContent='当前题：'+id;return n;},
    createTaskMessage(message,{actionable}={}){window.receivedMessage=message;const n=document.createElement('article');n.className='assistant-content';n.textContent=message.content;if(actionable){const b=document.createElement('button');b.textContent='下一道待回看';b.onclick=()=>window.nextClicked=true;n.append(b);}return n;},
    designSpaceSnapshot:()=>taskSnapshot,
    askInTask(text,questionId,options){
      window.sends.push({text,questionId,origin:options.inputOrigin});
      return new Promise(resolve=>{window.finishSend=resolve;});
    },
    refreshSupportSurface(){TaskSupport.sync(taskSnapshot);},observeSupportOffer(){},trackSupportSurface(){},
   };
   window.sends=[];
   window.taskSnapshot={ownerKey:'synthetic-r13',generation:0,learningGeneration:1,runId:'run-one',scopeKey:'GH-01-K01',unitId:'GH-01-K01',sceneType:'slide',unitType:'knowledge',signedIn:true,active:true,locked:false,taskReady:true,view:{placement:'inline',modality:'tip'},supportCycle:{id:'cycle',status:'engaged'},taskMessages:[{id:'old',role:'assistant',content:'旧会话中的内容'},{id:'user',role:'user',content:'请解释这题',contextRef:{supportCycleId:'cycle'}},{id:'answer',role:'assistant',content:'先比较输入和输出。',contextRef:{questionId:'q1',supportCycleId:'cycle'},guidance:{focusQuestionId:'q1',quizReviewProgress:{reviewIndex:0,reviewTotal:2}}}]};
  });
  await page.addScriptTag({path:path.join(root,'app/main/task-support.js')});await page.evaluate(()=>TaskSupport.sync(taskSnapshot));
  assert.equal(await page.getByRole('button',{name:'下一道待回看',exact:true}).count(),1,'任务旁必须保留消息操作，不能只呈现正文');
  assert.equal(await page.getByText('旧会话中的内容',{exact:true}).count(),0,'帮助内只展示本次帮助对应的对话');
  assert.equal(await page.evaluate(()=>receivedMessage.guidance.quizReviewProgress.reviewTotal),2,'不能丢失服务器复盘状态');
  await page.getByRole('button',{name:'下一道待回看',exact:true}).click();assert.equal(await page.evaluate(()=>nextClicked),true);
  await page.addStyleTag({path:path.join(root,'app/main/knowledge-assistant.css')});
  await page.addStyleTag({content:'.fixture-scroll{position:fixed;inset:60px 0 54px;overflow:auto}.classroom-footer{position:fixed;bottom:0;left:0;right:0;height:54px;background:#fff;border-top:1px solid #ccc}.task-support-panel{padding:12px}.question-card{margin:0 12px}'});
  await page.evaluate(()=>{
    TaskSupport.clear();document.body.innerHTML='<div id="learn-view"><main class="fixture-scroll"><article class="question-card" data-question="q1"><h3>第1题</h3></article><article class="question-card" data-question="q2"><h3>第2题</h3></article></main><footer class="classroom-footer">课程底栏</footer></div>';
    window.quizRecordsForUnit=()=>[{questionId:'q1',isCorrect:false},{questionId:'q2',isCorrect:false}];
    KnowledgeAssistant.createTaskMessage=message=>{const article=document.createElement('article');article.className='knowledge-message assistant';const body=document.createElement('div');body.className='assistant-content';body.textContent=message.content.repeat(15);article.append(body);return article;};
    taskSnapshot={...taskSnapshot,unitType:'quiz',quizSubmitted:true,supportCycle:null,replyQuestionId:'q1',quizResourceUnitId:'GH-01-K01',taskMessages:Array.from({length:6},(_,i)=>[{id:'u'+i,role:'user',content:'我想继续核对输入输出。'},{id:'a'+i,role:'assistant',content:'先看同一个输入是否只有一个输出。',contextRef:{questionId:'q1'}}]).flat()};TaskSupport.sync(taskSnapshot);TaskSupport.openConversation('q1');
  });
  assert.equal(await page.locator('.support-question-context').innerText(),'当前题：q1','任务面板保留当前题锚点');
  // Long, readable help may need normal page scrolling on a small screen.
  // Verify the actual send control remains reachable above the fixed footer.
  assert.equal(await page.locator('.task-earlier-turns').evaluate(n=>n.open),false);
  assert.equal(await page.locator('.task-conversation-scroll > :first-child').getAttribute('data-latest-reply'),'');
  const reply=page.getByRole('textbox',{name:'回复知点',exact:true});
  assert(await reply.isVisible(),'提交检测后，可直接回复当前题的知点提问');
  assert(await reply.evaluate(n=>!n.closest('details')&&n.closest('form').previousElementSibling.matches('.task-conversation-scroll')));
  assert.equal(await page.evaluate(()=>TaskSupport.canSwitchQuestion('q2')),false,'当前题的帮助尚未结束，保留在当前题');
  await reply.fill('不能，还需要看两个输入之间的变化。');
  await page.evaluate(()=>TaskSupport.sync(taskSnapshot={...taskSnapshot,pilotRevision:1}));
  assert.equal(await reply.inputValue(),'不能，还需要看两个输入之间的变化。','重绘保留同题的回复草稿');
  await reply.evaluate(n=>{n.form.requestSubmit();n.form.requestSubmit();});
  assert.deepEqual(await page.evaluate(()=>sends),[{text:'不能，还需要看两个输入之间的变化。',questionId:'q1',origin:'manual_submit'}]);
  await page.evaluate(()=>window.finishSend(false));
  assert.equal(await reply.inputValue(),'不能，还需要看两个输入之间的变化。','发送失败后可重试原稿');
  await reply.locator('xpath=ancestor::form').locator('button[type=submit]').click();
  await page.evaluate(()=>window.finishSend(true));
  await page.waitForFunction(()=>document.querySelector('.task-response-form textarea').value==='');
  const layouts=[];
  for(const width of [1440,1024,390]){await page.setViewportSize({width,height:900});await page.evaluate(()=>TaskSupport.locate());await page.waitForTimeout(100);await page.locator('.task-response-form button[type=submit]').scrollIntoViewIfNeeded();const layout=await page.evaluate(()=>{const send=document.querySelector('.task-response-form button[type=submit]').getBoundingClientRect(),footer=document.querySelector('.classroom-footer').getBoundingClientRect(),input=document.querySelector('.task-response-form textarea').getBoundingClientRect();const button=document.querySelector('.task-response-form button[type=submit]'),hit=document.elementFromPoint(send.left+send.width/2,send.top+send.height/2);return{sendBottom:send.bottom,sendTop:send.top,footerTop:footer.top,inputBottom:input.bottom,sendReachable:button===hit||button.contains(hit)};});layouts.push({width,...layout});assert(layout.sendBottom<=layout.footerTop+1,'发送按钮不能落入固定课程底栏：'+JSON.stringify({width,...layout}));assert(layout.sendTop>=0);assert(layout.sendReachable,'正常滚动后发送按钮应可点击，不能被底栏或其他浮层遮挡');await page.screenshot({path:path.join(out,'局部布局-'+width+'.png')});}
  fs.writeFileSync(path.join(out,'输入发送局部几何.json'),JSON.stringify({passed:true,fixture:true,layouts},null,2));
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'消息操作回归.json'),JSON.stringify({passed:true,checks:['任务旁复用完整消息渲染','服务器复盘状态保留','下一题操作可点击'],errors},null,2));
  console.log('r13 消息操作回归通过');
 }catch(error){await page.screenshot({path:path.join(out,'消息操作失败.png')});fs.writeFileSync(path.join(out,'消息操作失败.json'),JSON.stringify({passed:false,message:error.message,errors},null,2));throw error;}
 finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
