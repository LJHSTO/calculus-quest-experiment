'use strict';
// Native OpenMAIC scene layout checks: the real iframe remains the task and
// data source. Test only the isolated local review channel.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require('playwright-core');
const base=process.env.ZHIDI_LOCAL_URL||'http://127.0.0.1:8787/calculus_quest/';
assert.match(base,/^http:\/\/(localhost|127\.0\.0\.1):\d+\//);
const root=path.resolve(__dirname,'..'),out=fs.mkdtempSync(path.join(os.tmpdir(),'cq-core-layout-'));
async function sourceBundle(page){
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const files=[...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m=>m[1].split('?')[0]).filter(file=>file!=='app/main/error-monitoring.js');
  await page.route('**/assets/learning-runtime.js*',route=>route.fulfill({contentType:'text/javascript',body:files.map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n;\n')}));
  const styles=[...html.matchAll(/<link rel="stylesheet" href="([^"]+)" \/>/g)].map(m=>m[1].split('?')[0]);
  const css=await require('esbuild').build({absWorkingDir:root,stdin:{contents:styles.map(file=>`@import "./${file}";`).join('\n'),loader:'css',resolveDir:root},bundle:true,write:false,outfile:path.join(root,'assets/learning-runtime.css'),plugins:[{name:'local-media',setup(build){build.onResolve({filter:/.*/},args=>{if(args.kind!=='url-token'||/^(data:|https?:|#)/.test(args.path))return;const asset=path.resolve(args.resolveDir,args.path.split(/[?#]/)[0]);return {path:'../'+path.relative(root,asset).replaceAll(path.sep,'/')+args.path.slice(args.path.split(/[?#]/)[0].length),external:true};});}}]});
  await page.route('**/assets/learning-runtime.css*',route=>route.fulfill({contentType:'text/css',body:css.outputFiles[0].text}));
}
async function main(){
  const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
  page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));
  if(process.env.CORE_TEST_SOURCE==='true')await sourceBundle(page);
  const frameLocator=page.locator('[data-original-core-task]:visible iframe[data-core-scene=true]');
  async function enter(point){
    await page.goto(base+'?study=B');await page.getByLabel('体验环节').selectOption(point);await page.getByRole('button',{name:'进入环节',exact:true}).click();
    await page.waitForFunction(id=>getUnit()?.id===id,point);
    const next=page.locator('[data-learning-primary-action]:visible');
    for(let count=0;count<5;count++){
      await page.waitForFunction(()=>['lecture_next','enter_interaction','attempt_interaction','complete'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
      const action=await page.evaluate(()=>LearningWorkspace.knowledgePrimaryAction().kind);
      if(action==='lecture_next'){await next.click();continue;}
      if(action==='enter_interaction')await next.click();break;
    }
    await frameLocator.waitFor();await page.waitForFunction(()=>document.querySelector('[data-original-core-status]')?.dataset.originalCoreUnit===getUnit().id);
    assert.equal(await page.locator('.original-core-caption,.multi-scene-scene-panel .core-reviewer-scenes').count(),0);
    assert.equal(await page.locator('#rehearsal-toolbar select.core-reviewer-scenes').count(),1);
    assert.equal(await page.locator('#learning-action-dock [data-original-core-status]').count(),1);
    assert.equal(await page.locator('.workspace-canvas-toolbar:visible').count(),0,'empty canvas toolbar has no row');
    return (await frameLocator.elementHandle()).contentFrame();
  }
  async function geometry(label){
    await page.waitForTimeout(180);
    const view=await page.evaluate(()=>{
      const r=node=>{const b=node.getBoundingClientRect();return {x:b.left,y:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height};};
      const host=document.querySelector('[data-original-core-task]'),stage=host.querySelector('[data-knowledge-scene-stage]'),frame=stage.querySelector('iframe'),pane=host.closest('.multi-scene-scene-panel');
      const status=document.querySelector('[data-original-core-status]'),footer=document.querySelector('#learning-action-dock');
      return {size:[innerWidth,innerHeight],host:r(host),stage:r(stage),frame:r(frame),pane:r(pane),footer:r(footer),status:r(status),scrollHeight:host.scrollHeight,clientHeight:host.clientHeight,help:host.classList.contains('has-inline-help')};
    });
    assert(view.stage.width>Math.min(250,view.size[0]-20)&&view.frame.width===view.stage.width,JSON.stringify(view));
    assert(view.frame.x>=-2&&view.frame.right<=view.size[0]+2,'native iframe fits width');
    if(view.size[0]>1180){
      assert(Math.abs(view.stage.height-view.host.height)<3,'iframe takes the actual available height: '+JSON.stringify(view));
      assert(view.host.bottom<=view.footer.y+2,'course and footer do not overlap');
      if(!view.help)assert(view.scrollHeight<=view.clientHeight+2,'no extra scroll area for plain native task');
      assert(view.status.y>=view.footer.y-1&&view.status.bottom<=view.footer.bottom+1,'status belongs beside CTA');
    }
    await page.screenshot({path:path.join(out,label+'.png')});console.log(label,view.frame,view.host);
    return view;
  }
  try{
    const first=await enter('GH-01-K01');
    for(const [width,height] of [[1440,900],[1920,1080],[390,850]]){
      await page.setViewportSize({width,height});await geometry('game-'+width);
    }
    await page.setViewportSize({width:1440,height:900});await frameLocator.scrollIntoViewIfNeeded();
    await first.waitForFunction(()=>Boolean(window.OpenMaicLearningEvidence));
    const start=first.getByRole('button',{name:'开始挑战',exact:true});if(await start.isVisible())await start.click();
    const option=first.locator('#input-grid button').filter({hasText:/^2$/});await option.click();
    await first.locator('#out-a').fill('5');await first.locator('#out-b').fill('5');
    await first.locator('button[onclick="submitComparison()"]').click();
    await page.waitForFunction(()=>/0\s*\/\s*4.*重试/.test(document.querySelector('[data-original-core-status]')?.textContent||''));
    assert.equal(await page.evaluate(()=>CoreLearningActivity.isComplete(getUnit())),false,'one answer is not enough to complete the revised task');
    await first.locator('#out-b').fill('7');
    await first.locator('button[onclick="submitComparison()"]').click();
    await first.getByRole('button',{name:'同一个新输入得到不同输出，所以两条规则不同。',exact:true}).click();
    const proceed=first.locator('.r7-continue:visible');if(await proceed.count())await proceed.click();
    await first.locator('#input-grid button').filter({hasText:/^0$/}).click();
    await first.locator('#out-a').fill('-1');await first.locator('#out-b').fill('1');
    await first.locator('button[onclick="submitComparison()"]').click();
    await first.getByRole('button',{name:'2(x − 1)(x − 2)',exact:true}).click();
    await page.waitForFunction(()=>CoreLearningActivity.isComplete(getUnit()));
    await page.waitForFunction(()=>document.querySelector('[data-original-core-status]')?.dataset.done==='true');
    const invitation=page.locator('.support-inquiry:visible');
    try{await invitation.waitFor({timeout:8000});}catch{}
    if(process.env.CORE_TEST_REQUIRE_HELP==='true')assert(await invitation.isVisible(),'a completed native task should expose its real proactive support opportunity');
    if(await invitation.isVisible()){
      const before=await geometry('game-help-mounted');
      await page.evaluate(()=>{window.__layoutOriginalFrame=document.querySelector('[data-original-core-task] iframe[data-core-scene=true]');});
      await page.evaluate(()=>TaskSupport.locate());await page.waitForTimeout(250);
      assert.equal(await frameLocator.count(),1,'help does not remount the native task');
      assert.equal((await geometry('game-help-located')).stage.height,before.stage.height,'locating help does not shrink the frame');
      await invitation.locator('footer button').first().click();
      await page.waitForFunction(()=>['offered','engaged'].includes(KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status),null,{timeout:60000});
      await page.getByRole('button',{name:'← 回到课件继续练',exact:true}).click();
      assert(await page.evaluate(()=>document.querySelector('[data-original-core-task] iframe[data-core-scene=true]')===window.__layoutOriginalFrame),'return must focus the same native frame');
      await page.evaluate(()=>TaskSupport.locate());
      await page.getByRole('button',{name:'结束本轮帮助',exact:true}).click();
      await page.waitForFunction(()=>!SupportCycleUI.active(KnowledgeAssistant.designSpaceSnapshot().supportCycle));
    }
    await enter('GH-02-K01');
    for(const [width,height] of [[1440,900],[1920,1080],[390,850]]){await page.setViewportSize({width,height});await geometry('simulation-'+width);}
    assert.deepEqual(errors,[]);console.log('PASS native scene viewport/status and no redundant header; screenshots:',out);
  }catch(error){await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});console.error('QA evidence:',out);throw error;}
  finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
