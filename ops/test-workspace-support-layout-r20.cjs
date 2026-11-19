'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..'),out=path.join(root,'tmp/workspace-support-layout-r20');
async function main(){
  fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1920,height:1000}}),errors=[],records=[];
  page.on('pageerror',error=>errors.push(error.message));
  try{
    await page.route('http://workspace-fixture.test/**',route=>route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta charset="utf-8"><body></body></html>'}));
    await page.goto('http://workspace-fixture.test/');
    const styles=[...fs.readFileSync(path.join(root,'index.html'),'utf8').matchAll(/<link\s+rel="stylesheet"\s+href="([^"?]+)(?:\?[^\"]*)?"/g)].map(match=>match[1]);
    for(const css of styles)await page.addStyleTag({path:path.join(root,css)});
    await page.evaluate(()=>{
      document.body.innerHTML='<header class="app-header">学习区布局验收</header><section id="learn-view" class="view active"><div class="core-learning-workspace tools-collapsed lesson-collapsed" data-workspace-pane="course" data-classroom-surface="interactive"><main class="player"><header class="player-top"><h1>输入、输出和函数规则</h1></header><div id="lesson-player"><div class="multi-scene-knowledge-resource"><div class="resource-body"><div class="multi-scene-knowledge-player"><div class="workspace-canvas-toolbar"></div><div class="multi-scene-scene-panel"><div class="multi-scene-selected-resource has-resource"><div class="multi-scene-courseware-stage" data-knowledge-scene-stage><iframe class="embed-frame" title="布局验证课件" srcdoc="<style>body{background:#eef4ff;color:#253957;font:20px sans-serif}</style><p>课件保持在这里，帮助在旁边。</p>"></iframe></div></div></div></div></div></div></div><footer class="classroom-footer"><button id="workspace-support-notice">知点准备了一步提示，点击查看</button><div class="classroom-controlbar">学习进度</div></footer></main></div></section>';
      window.SupportCycleUI={active:()=>true,deferInquiry:()=>false,manualOpen:()=>false};
      window.KnowledgeAssistant={createSupportContent(){
        const content=document.createElement('section');content.className='support-cycle';
        content.innerHTML='<h4>先看懂这一点</h4><p class="support-message-body">先把输入代入规则，再看算出的输出。同一个输入只能得到一个输出。</p><h4>现在只做这一步</h4><section class="support-activity"><p>固定规则，选一个输入来核对。</p><button type="button" aria-pressed="false">输入是 2</button><button type="button" aria-pressed="false">输入是 3</button></section>';
        content.querySelectorAll('button').forEach(button=>button.onclick=()=>button.setAttribute('aria-pressed',button.getAttribute('aria-pressed')!=='true'));
        return content;
      },createTaskMessage(message){const article=document.createElement('article');article.className='knowledge-message assistant';article.innerHTML='<div>知点</div><div class="assistant-content"><p>'+message.content+'</p></div>';return article;},observeSupportOffer(){},trackSupportSurface(){},refreshSupportSurface(){TaskSupport.sync(taskSnapshot);}};
      window.taskSnapshot={ownerKey:'layout-fixture',learningGeneration:1,runId:'one',scopeKey:'GH-01-K01',unitId:'GH-01-K01',sceneType:'simulation',unitType:'knowledge',signedIn:true,active:true,locked:false,taskReady:true,view:{placement:'inline',modality:'tip'},supportCycle:{id:'one',status:'engaged'},taskMessages:[{id:'user',role:'user',content:'请说得更具体。'},{id:'answer',role:'assistant',content:'例如规则是乘以2：输入2，输出4。现在你可以代入3，检查结果。'.repeat(12)}]};
    });
    await page.addScriptTag({path:path.join(root,'app/main/task-support.js')});
    await page.evaluate(()=>TaskSupport.sync(taskSnapshot));
    for(const size of [{width:1920,height:1000},{width:1366,height:768}]){
      await page.setViewportSize(size);await page.waitForTimeout(120);
      const before=await page.evaluate(()=>{const rect=n=>{const r=n.getBoundingClientRect();return {top:r.top,bottom:r.bottom,width:r.width,height:r.height};};return {course:rect(document.querySelector('[data-knowledge-scene-stage]')),panel:rect(document.querySelector('.task-support-panel')),footer:rect(document.querySelector('.classroom-footer')),button:rect(document.querySelector('.support-activity button')),font:getComputedStyle(document.querySelector('.support-message-body')).fontSize,noticeFont:getComputedStyle(document.querySelector('#workspace-support-notice')).fontSize,overflow:getComputedStyle(document.querySelector('.task-support-panel')).overflowY};});
      assert(before.course.height>300 && before.course.width>400,JSON.stringify(before));
      assert(Math.abs(before.course.top-before.panel.top)<2,'课件和帮助顶部对齐');
      assert(before.course.bottom<=before.footer.top+1 && before.panel.bottom<=before.footer.top+1,'完整工作区不能落入底栏');
      assert.equal(before.overflow,'auto');assert(parseFloat(before.font)>=16);assert(parseFloat(before.noticeFont)>=16);
      await page.locator('.support-activity button').first().click();
      const after=await page.locator('.support-activity button').first().boundingBox();
      assert(Math.abs(after.y-before.button.top)<1 && Math.abs(after.height-before.button.height)<1,'选择帮助选项不能改变位置或高度');
      await page.locator('.task-response-form textarea').scrollIntoViewIfNeeded();
      const courseAfter=await page.locator('[data-knowledge-scene-stage]').boundingBox();
      assert(Math.abs(courseAfter.y-before.course.top)<1,'滚动长帮助不能把课件向上顶走');
      await page.locator('.task-support-panel').evaluate(node=>node.scrollTop=0);
      records.push({size,...before});await page.screenshot({path:path.join(out,`workspace-${size.width}.png`)});
    }
    assert.deepEqual(errors,[]);console.log('通过：桌面双区域对齐、长帮助独立滚动、提示字号、选项无位移。');
  }finally{fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({records,errors},null,2));await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
