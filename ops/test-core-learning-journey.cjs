'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path'),os=require('node:os'),net=require('node:net'),{spawn}=require('node:child_process'),crypto=require('node:crypto');
const {chromium}=require('playwright-core');
const contract=require('../app/shared/core-learning-task');

async function main(){
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'cq-core-visual-'));
  const port=Number(process.env.CORE_TEST_PORT)||await new Promise(resolve=>{const socket=net.createServer();socket.listen(0,'127.0.0.1',()=>{const p=socket.address().port;socket.close(()=>resolve(p));});});
  const base='http://127.0.0.1:'+port+'/calculus_quest/';
  let browser,server,log;
  if(!process.env.CORE_TEST_PORT){
    log=fs.openSync(path.join(output,'server.log'),'w');
    const rehearsalRoot=path.resolve(__dirname,'../data/rehearsal');
    const isolated=fs.mkdtempSync(path.join(rehearsalRoot,'visual-'));
    server=spawn(process.execPath,['server.js',String(port)],{cwd:path.resolve(__dirname,'..'),env:{
      ...process.env,NODE_ENV:'development',HOST:'127.0.0.1',BASE_PATH:'/calculus_quest',LOCAL_REVIEW_MODE:'true',
      TEAM_TEST_CHANNEL:'',TEAM_TEST_PUBLIC_ORIGIN:'',DB_PATH:path.join(isolated,'visual-rehearsal.db'),ADMIN_TOKEN:crypto.randomBytes(32).toString('hex'),
      LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',COACH_NARRATION_LLM_ENABLED:'false',
      MAIN_LEARNING_PROTOCOL_FILE:'',PROACTIVE_EXPERIMENT_ID:path.basename(output),APP_VERSION:'isolated-core-visual-r42',
      RATE_LIMIT_MAX:'5000',SENTRY_DSN:'',BROWSER_SENTRY_DSN:'',SERVER_SENTRY_DSN:''
    },stdio:['ignore',log,log]});
  }
  try{
    for(let i=0;i<150;i++){
      try{if((await fetch(base+'api/health')).ok)break;}catch{}
      if(server?.exitCode!==null&&server?.exitCode!==undefined)throw Error('Isolated visual server could not start');
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    browser=await chromium.launch({channel:'chrome'});
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    if(process.env.CORE_TEST_SOURCE==='true'){
      const raw=fs.readFileSync('index.html','utf8');
      const files=[...raw.matchAll(/<script src="([^"]+)"><\/script>/g)]
        .map(match=>match[1].split('?')[0]).filter(file=>!file.startsWith('app/main/error-monitoring.js'));
      const bundle=files.map(file=>fs.readFileSync(file,'utf8')).join('\n;\n');
      await page.route('**/assets/learning-runtime.js*',route=>route.fulfill({contentType:'text/javascript',body:bundle}));
    }
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    for(const [point,task] of Object.entries(contract.definitions)){
      await page.goto(base+'?study=B');
      await page.getByLabel('体验环节').selectOption(point);
      await page.getByRole('button',{name:'进入环节',exact:true}).click();
      await page.waitForFunction(id=>getUnit()?.id===id,point);
      if(process.env.CORE_TEST_SOURCE==='true')await page.addStyleTag({path:'app/main/core-learning-activity.css'});
      const next=page.locator('#learning-action-dock [data-learning-primary-action]:visible');
      await next.waitFor();
      await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
      for(let i=0;i<5&&(await next.innerText())==='继续本节讲解';i++){
        await next.click();await page.waitForFunction(()=>['lecture_next','enter_interaction'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
      }
      assert.equal(await next.innerText(),'开始核心互动');
      await next.click();
      const activity=page.locator('[data-core-learning-task]:visible');
      await activity.waitFor();
      assert.equal(await page.locator('.agentic-knowledge-choice:visible').count(),0);
      assert.equal(await activity.locator('[data-core-condition]:enabled').count(),0);
      assert.equal(await activity.locator('.core-task-chart').count(),0,'prediction is committed before visual evidence appears');
      assert.equal(await activity.locator('[data-core-step=verification] [data-choice]').count(),0,'evidence before conclusion choices');
      assert.equal(await next.isDisabled(),true);
      await activity.locator('.core-task-section').nth(0).locator('[data-choice="uncertain"]').click();
      assert.equal(await activity.locator('.core-task-chart').count(),1,'original courseware visual mechanism is integrated');
      assert.match(await activity.getAttribute('data-openmaic-source'),new RegExp(point+':simulation'));
      const chosen=task.groups.map(group=>task.conditions.find(c=>c.group===group).id);
      const graphTarget=activity.locator('[data-core-visual-condition="'+chosen[0]+'"]');
      if(await graphTarget.count()){
        await graphTarget.focus();await page.keyboard.press('Enter');
      }else await activity.locator('[data-core-condition="'+chosen[0]+'"]').click();
      await activity.locator('[data-core-condition="'+chosen[0]+'"]').click();
      assert.equal(await activity.locator('.core-task-records tbody tr').count(),1);
      assert.equal(await next.isDisabled(),true);
      assert.equal(await activity.locator('[data-core-submit]').isDisabled(),true);
      for(const id of chosen.slice(1)){
        if(task.focus==='continuity'&&id==='repair'){
          const dot=activity.locator('.core-draggable-point'),graph=activity.locator('.core-task-chart');await dot.scrollIntoViewIfNeeded();
          const bounds=await dot.boundingBox(),chart=await graph.boundingBox();
          await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);await page.mouse.down();
          await page.mouse.move(chart.x+chart.width*(42+420/2)/480,chart.y+chart.height*(215-(3/7)*201)/250,{steps:10});await page.mouse.up();
        }else if(task.focus==='rules'&&id==='zero'){
          await activity.locator('.core-chart-slider input').focus();await page.keyboard.press('ArrowRight');
        }else await activity.locator('[data-core-condition="'+id+'"]').click();
      }
      assert.equal(await activity.locator('.core-task-records tbody tr').count(),chosen.length);
      await page.screenshot({path:path.join(output,point+'-observations.png')});
      assert.equal(await next.isDisabled(),true,'comparison alone cannot complete lesson');
      // An incorrect conclusion is a completed learning attempt, with explanatory feedback.
      const wrong=task.answers.find(answer=>answer.id!==task.correct).id;
      await activity.locator('.core-task-section').nth(2).locator('[data-choice="'+wrong+'"]').click();
      await activity.locator('[data-core-submit]').click();
      await activity.locator('[data-core-result]').waitFor();
      await page.waitForFunction(id=>CoreLearningActivity.result(getUnit())?.completed===true
        &&CoreLearningActivity.result(getUnit())?.correct===false&&getUnit()?.id===id,point);
      await page.waitForFunction(()=>LearningWorkspace.knowledgePrimaryAction()?.kind==='complete');
      assert.equal(await next.isEnabled(),true);
      assert.match(await activity.locator('[data-core-result]').innerText(),/再核对/);
      await activity.getByRole('button',{name:'再判断一次',exact:true}).click();
      await activity.locator('.core-task-section').nth(2).locator('[data-choice="'+task.correct+'"]').click();
      await activity.locator('[data-core-submit]').click();
      await activity.locator('[data-core-result]').waitFor();
      await page.waitForFunction(()=>CoreLearningActivity.result(getUnit())?.correct===true);
      const original=await page.evaluate(()=>CoreLearningActivity.progress(getUnit()).comparison.length);
      // Revisiting a previously unseen parameter must not overwrite a scored attempt.
      const unseen=task.conditions.find(condition=>!chosen.includes(condition.id));
      if(unseen){
        await activity.locator('[data-core-condition="'+unseen.id+'"]').click();
        assert.equal(await page.evaluate(()=>CoreLearningActivity.progress(getUnit()).comparison.length),original);
        assert.equal(await page.evaluate(()=>CoreLearningActivity.result(getUnit())?.correct),true);
      }
      await activity.locator('.core-task-extension summary').click();
      const harder=activity.locator('.core-task-extension');
      assert.equal(await harder.evaluate(node=>node.open),true);
      await harder.locator('[data-choice="'+task.extension.correct+'"]').click();
      await harder.getByRole('button',{name:'提交挑战',exact:true}).click();
      await harder.locator('.core-extension-feedback').waitFor();
      console.log('PASS',point,'full comparison, wrong verified attempt, retry and optional challenge');
    }
    assert.deepEqual(errors,[]);
    console.log('Visual QA evidence:',output);
  }finally{
    await browser?.close();
    if(server?.exitCode===null){const finished=new Promise(resolve=>server.once('exit',resolve));server.kill('SIGTERM');await finished;}
    if(log!==undefined)fs.closeSync(log);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
