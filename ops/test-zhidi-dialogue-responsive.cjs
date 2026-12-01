'use strict';
// Run against the isolated local review service only. Exercises the actual
// manual dialogue, viewport transitions, draft restoration and one model reply.
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require('playwright-core');
const base=process.env.ZHIDI_LOCAL_URL||'http://127.0.0.1:8787/calculus_quest/';
assert.match(base,/^http:\/\/(localhost|127\.0\.0\.1):\d+\//);
const root=path.resolve(__dirname,'..'),out=fs.mkdtempSync(path.join(os.tmpdir(),'cq-dialogue-responsive-'));
async function main(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(25000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  if(process.env.ZHIDI_TEST_SOURCE==='true'){
    const html=fs.readFileSync(path.join(root,'index.html'),'utf8'),files=[...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m=>m[1].split('?')[0]).filter(file=>file!=='app/main/error-monitoring.js');
    const bundle=files.map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n;\n');
    await page.route('**/assets/learning-runtime.js*',route=>route.fulfill({contentType:'text/javascript',body:bundle}));
    const styles=[...html.matchAll(/<link rel="stylesheet" href="([^"]+)" \/>/g)].map(m=>m[1].split('?')[0]);
    const css=await require('esbuild').build({absWorkingDir:root,stdin:{contents:styles.map(file=>`@import "./${file}";`).join('\n'),loader:'css',resolveDir:root},bundle:true,write:false,outfile:path.join(root,'assets/learning-runtime.css'),plugins:[{name:'local-css-media',setup(build){build.onResolve({filter:/.*/},args=>{if(args.kind!=='url-token'||/^(data:|https?:|#)/.test(args.path))return;const asset=path.resolve(args.resolveDir,args.path.split(/[?#]/)[0]);return {path:'../'+path.relative(root,asset).replaceAll(path.sep,'/')+args.path.slice(args.path.split(/[?#]/)[0].length),external:true};});}}]});
    await page.route('**/assets/learning-runtime.css*',route=>route.fulfill({contentType:'text/css',body:css.outputFiles[0].text}));
  }
  const panel=page.locator('.workspace-chat-pane .knowledge-assistant-panel:visible'),input=page.locator('[data-knowledge-input]'),quick=page.locator('[data-knowledge-quick] button');
  async function geometry(label){
    await panel.waitFor();await page.waitForTimeout(100);
    const dimensions=await panel.evaluate(n=>{
      const rect=e=>{const r=e.getBoundingClientRect();return {x:r.left,y:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
      const scroll=n.querySelector('[data-knowledge-scroll]'),composer=n.querySelector('[data-knowledge-form]'),send=n.querySelector('[data-knowledge-send]');
      const hitRect=send.getBoundingClientRect(),hit=document.elementFromPoint(hitRect.left+hitRect.width/2,hitRect.top+hitRect.height/2);
      return {viewport:[innerWidth,innerHeight],panel:rect(n),composer:rect(composer),send:rect(send),scroll:rect(scroll),scrollWidth:scroll.scrollWidth,clientWidth:scroll.clientWidth,
        suggestions:[...n.querySelectorAll('[data-knowledge-quick] button')].filter(e=>e.getClientRects().length).map(e=>({rect:rect(e),width:e.clientWidth,scrollWidth:e.scrollWidth})),sendReachable:hit===send||send.contains(hit)};
    });
    assert(dimensions.panel.x>=-1&&dimensions.panel.right<=dimensions.viewport[0]+1,JSON.stringify(dimensions));
    assert(dimensions.composer.bottom<=dimensions.viewport[1]+2&&dimensions.send.bottom<=dimensions.viewport[1]+2,'composer must fit without page scrolling: '+JSON.stringify(dimensions));
    assert(dimensions.sendReachable,'send control must be reachable: '+JSON.stringify(dimensions));
    assert(dimensions.scrollWidth<=dimensions.clientWidth+2,'dialogue scroll must not overflow horizontally');
    for(const q of dimensions.suggestions){assert(q.rect.x>=dimensions.scroll.x-1&&q.rect.right<=dimensions.scroll.right+1&&q.scrollWidth<=q.width+1,'suggestion must be fully readable: '+JSON.stringify(q));}
    await page.screenshot({path:path.join(out,label+'.png')});console.log(label,dimensions.panel,dimensions.composer);
  }
  try{
    await page.goto(base+'?study=B');
    await page.getByLabel('体验环节').selectOption('GH-01-K01');await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(()=>getUnit()?.id==='GH-01-K01'&&KnowledgeAssistant.designSpaceSnapshot().signedIn);
    await page.evaluate(()=>KnowledgeAssistant.open({focus:false}));
    await panel.waitFor();await page.waitForFunction(()=>!document.querySelector('[data-knowledge-input]').disabled);
    assert.equal(await quick.count(),3);
    await geometry('desktop-1440');
    await page.setViewportSize({width:1200,height:740});await geometry('desktop-1200');
    await page.setViewportSize({width:390,height:780});
    await page.waitForFunction(()=>document.querySelector('.core-learning-workspace').dataset.workspacePane==='assistant');
    await geometry('mobile-390');
    await page.setViewportSize({width:320,height:640});await geometry('mobile-320');
    const suggestion=await quick.first().innerText();await quick.first().click();assert.equal(await input.inputValue(),suggestion);
    // Quoting a lesson from the compact dialogue must reveal the actual course,
    // not leave the learner selecting invisible elements on the assistant pane.
    await page.locator('[data-knowledge-pick]').click();
    await page.waitForFunction(()=>document.querySelector('.core-learning-workspace').dataset.workspacePane==='course');
    await page.locator('[data-knowledge-cancel-pick]:visible').click();
    await page.evaluate(()=>KnowledgeAssistant.open({focus:false}));await panel.waitFor();assert.equal(await input.inputValue(),suggestion);
    await page.setViewportSize({width:390,height:780});
    await input.fill('两条计算规则怎样判断是不是同一个函数？');
    await page.locator('[data-knowledge-send]').click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().taskMessages.some(m=>m.role==='assistant'&&!m.streaming&&!m.error&&m.content),null,{timeout:60000});
    const response=await page.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().taskMessages.filter(m=>m.role==='assistant'&&!m.streaming&&!m.error).at(-1));
    console.log('model response',response.provider,response.fallback?'fallback':'live-or-mock');
    await geometry('mobile-answer');
    await page.setViewportSize({width:1440,height:900});await geometry('desktop-answer');
    assert.deepEqual(errors,[]);
    console.log('PASS responsive native dialogue; screenshots:',out);
  }catch(error){await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});console.log('QA evidence:',out);throw error;}
  finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
