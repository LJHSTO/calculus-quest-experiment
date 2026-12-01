'use strict';
// Real native-courseware interactions on a temporary local database.
// Intercept the compiled runtime with the source files so this test does not
// require rebuilding or restarting either of the user's running sites.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net'),crypto=require('node:crypto');
const {spawn}=require('node:child_process'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
async function main(){
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'cq-resolution-browser-'));
  const dbPath=path.join(fs.mkdtempSync(path.join(root,'data/rehearsal/resolution-browser-')),'isolated.db');
  const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  const base=`http://127.0.0.1:${port}/calculus_quest/`;
  const log=fs.openSync(path.join(output,'server.log'),'w');
  const server=spawn(process.execPath,['server.js',String(port)],{cwd:root,env:{...process.env,NODE_ENV:'development',HOST:'127.0.0.1',BASE_PATH:'/calculus_quest',
    LOCAL_REVIEW_MODE:'true',TEAM_TEST_CHANNEL:'',TEAM_TEST_PUBLIC_ORIGIN:'',DB_PATH:dbPath,ADMIN_TOKEN:crypto.randomBytes(32).toString('hex'),
    LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',ASSESSMENT_LLM_ENABLED:'false',COACH_NARRATION_LLM_ENABLED:'false',MAIN_LEARNING_PROTOCOL_FILE:'',
    PROACTIVE_EXPERIMENT_ID:path.basename(output),APP_VERSION:'isolated-intervention-resolution',RATE_LIMIT_MAX:'5000'},stdio:['ignore',log,log]});
  let browser, page;
  const diagnostics=[];
  try{
    for(let i=0;i<150;i++){try{if((await fetch(base+'api/health')).ok)break;}catch{}if(server.exitCode!==null)throw Error('Isolated service failed');await new Promise(r=>setTimeout(r,100));}
    browser=await chromium.launch({channel:'chrome',headless:true});
    const raw=fs.readFileSync(path.join(root,'index.html'),'utf8');
    const files=[...raw.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m=>m[1].split('?')[0]).filter(x=>!x.startsWith('app/main/error-monitoring'));
    const sourceBundle=files.map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n;\n');
    async function newPage(){
      const context=await browser.newContext({viewport:{width:1440,height:900}}),p=await context.newPage();
      p.setDefaultTimeout(25000);
      p.on('response',async response=>{if(response.url().includes('/api/learning/assistant/intervention')||response.url().includes('/api/learning/proactive/')&&response.url().endsWith('/resolution')){
        try{const data=await response.json();diagnostics.push({endpoint:new URL(response.url()).pathname,request:response.request().postDataJSON()?.signal?.kind||response.request().postDataJSON()?.resolution,status:response.status(),reason:data.study?.observation?.d2?.reasons||data.code||'',policyState:data.data?.policyState});}catch{}}
      });
      await p.route('**/assets/learning-runtime.js*',route=>route.fulfill({contentType:'text/javascript',body:sourceBundle}));
      return p;
    }
    async function selectPoint(p,point){
      await p.goto(base+'?study=B');
      const select=p.getByLabel('体验环节');await select.selectOption(point);
      await p.getByRole('button',{name:'进入环节',exact:true}).click();
      await p.waitForFunction(id=>getUnit()?.id===id,point);
    }
    async function setCue(p){
      const profile=await p.evaluate(async()=>{
        await syncLearningSnapshot('qa-cue-configuration');
        const route='api/learning/learner-preferences',headers={'Content-Type':'application/json',Authorization:`Bearer ${state.authToken}`};
        const existing=(await(await fetch(route,{headers})).json()).data.record;
        const answers=structuredClone(existing.answers);answers.D5={value:'cue',reason:'effort_to_open',note:''};
        const response=await fetch(route,{method:'POST',headers,body:JSON.stringify({answers,expectedRevision:existing.revision})});
        const payload=await response.json();if(!response.ok)throw Error(payload.message);await KnowledgeAssistant.reloadLearnerPolicy();return payload.data.record.profile;
      });
      assert.equal(profile.authorityLevel,'A2');
    }
    async function frameFor(p){
      const next=p.locator('#learning-action-dock [data-learning-primary-action]:visible');await next.waitFor();
      for(let i=0;i<4;i++){
        await p.waitForFunction(()=>['lecture_next','enter_interaction','attempt_interaction','complete'].includes(LearningWorkspace.knowledgePrimaryAction()?.kind));
        const action=await p.evaluate(()=>LearningWorkspace.knowledgePrimaryAction().kind);
        if(action==='lecture_next'){await next.click();continue;}
        if(action==='enter_interaction')await next.click();break;
      }
      const iframe=p.locator('[data-original-core-task]:visible iframe[data-core-scene=true]');await iframe.waitFor({state:'visible'});
      const frame=await(await iframe.elementHandle()).contentFrame();await frame.waitForFunction(()=>Boolean(window.OpenMaicLearningEvidence&&window.__calculusQuestContextBridge));
      return frame;
    }
    async function solveK02(p){
      const f=await frameFor(p);
      await f.locator('#height-answer').fill('5');await f.locator('#height-task button[type=submit]').click();
      await p.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===1);
      await f.locator('#height-next-case').click();await f.locator('#height-answer').fill('4');await f.locator('#height-task button[type=submit]').click();
      await p.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.completed===true);
      assert.equal(await p.evaluate(()=>CoreLearningActivity.originalResult(getUnit()).correct),true);
    }
    async function waitCue(p){
      await p.waitForFunction(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return s.offer?.authority?.level==='A2'&&['mastery_enrichment','exploration_reflection'].includes(s.offer.kind)},null,{timeout:30000});
      return p.evaluate(()=>{const s=KnowledgeAssistant.designSpaceSnapshot();return {decisionId:s.offer.decisionId,kind:s.offer.kind,cycle:s.supportCycle?.status||null}});
    }
    async function closeCue(p,cue){
      const close=p.getByRole('button',{name:'收起这条提示',exact:true}).filter({visible:true}).first();
      if(!await close.count()){const floating=p.locator('#zhidi-floating-companion:visible');if(await floating.count())await floating.click();}
      await close.waitFor({state:'visible'});
      const closeResponse=p.waitForResponse(r=>r.url().endsWith(`/api/learning/proactive/${cue.decisionId}/resolution`)&&r.request().postDataJSON()?.resolution==='cue_closed');
      await close.click();const result=await closeResponse;const payload=await result.json();assert.equal(result.status(),200,JSON.stringify(payload));
      assert.equal(payload.data.policyState.dismissStreak,0);
      await p.waitForFunction(()=>!KnowledgeAssistant.designSpaceSnapshot().offer);
    }
    page=await newPage();await selectPoint(page,'GH-01-K02');await solveK02(page);
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.inquiry?.purpose==='enrichment_opportunity',null,{timeout:30000});
    const invite=page.locator('.support-inquiry:visible').first();await invite.waitFor();
    await invite.scrollIntoViewIfNeeded();
    const askUser=await page.evaluate(()=>state.participant.participantId);
    await invite.getByRole('button',{name:'继续当前学习',exact:true}).click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle?.status!=='awaiting_confirmation');
    await page.screenshot({path:path.join(output,'ask-declined.png')});
    console.log('PASS actual strong learner D5 ask received and declined optional enrichment');
    await page.context().close();

    page=await newPage();await selectPoint(page,'GH-01-K02');await setCue(page);await solveK02(page);
    const cue=await waitCue(page);assert.equal(cue.cycle,null);
    const cueUser=await page.evaluate(()=>state.participant.participantId);
    await page.screenshot({path:path.join(output,'direct-optional.png')});
    await closeCue(page,cue);
    await page.screenshot({path:path.join(output,'direct-closed.png')});
    console.log('PASS D5 cue direct optional prompt, close acknowledged and zero dismiss streak');

    // Jump within the same isolated learner (not a new account): the next
    // knowledge point should still obtain a fresh optional opportunity.
    await selectPoint(page,'GH-01-K03');assert.equal(await page.evaluate(()=>state.participant.participantId),cueUser);
    const f=await frameFor(page);
    for(let i=0;i<3;i++)await f.locator('#input-controls input').nth(i).fill(String([-4,-2,-3][i]));
    await f.locator('button[onclick="checkConstruction()"]').click();
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===1);
    await f.locator('.r7-continue').click();await f.waitForFunction(()=>document.getElementById('level-info').textContent==='关卡 2');
    for(let i=0;i<3;i++)await f.locator('#input-controls input').nth(i).fill(String([4,2,3][i]));
    await f.locator('button[onclick="checkConstruction()"]').click();
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===2);
    await f.locator('.r7-continue').click();await f.locator('button[onclick*="checkExplanation(\'B\')"]').click();
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.completed===true);
    const next=await waitCue(page);assert.notEqual(next.decisionId,cue.decisionId);
    console.log('PASS another knowledge point in the same learner remains eligible');
    await page.screenshot({path:path.join(output,'next-point-cue.png')});

    await closeCue(page,next);await selectPoint(page,'GH-02-K02');
    assert.equal(await page.evaluate(()=>state.participant.participantId),cueUser);
    const side=await frameFor(page);
    async function observe(mode){
      if(mode)await side.locator('.preset-btn').nth(mode).click();
      await side.locator('#mainBtn').click();
      await side.waitForFunction(()=>document.getElementById('statusBadge').textContent==='观察完成');
    }
    async function classify(mode){
      await side.locator('#core-side-judgment').selectOption(['same','different','unbounded'][mode]);
      await side.locator('#core-side-classification button').click();
      await page.waitForFunction(n=>CoreLearningActivity.originalResult(getUnit())?.stageCount===n,mode+1);
    }
    await observe(0);await classify(0);await observe(1);
    const reflection=await waitCue(page);assert.equal(reflection.kind,'exploration_reflection');assert.equal(reflection.cycle,null);
    await page.screenshot({path:path.join(output,'direct-reflection.png')});
    await closeCue(page,reflection);await classify(1);await observe(2);await classify(2);
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.completed===true);
    await page.waitForTimeout(1500);
    assert.equal(await page.evaluate(()=>['exploration_reflection','mastery_enrichment'].includes(KnowledgeAssistant.designSpaceSnapshot().offer?.kind)),false);
    console.log('PASS D5 cue direct reflection, one optional dispatch across later stages on same point');

    await browser.close();browser=null;
    // Confirm persisted dispositions in the temporary database independently.
    if(server.exitCode===null){const closed=new Promise(resolve=>server.once('exit',resolve));server.kill('SIGTERM');await closed;}
    const SQL=await require('sql.js')(),db=new SQL.Database(fs.readFileSync(dbPath));
    const rows=(sql,args)=>{const s=db.prepare(sql),a=[];try{s.bind(args);while(s.step())a.push(s.getAsObject());return a;}finally{s.free();}};
    const decline=rows("SELECT payload_json FROM learner_support_cycles WHERE user_id=? AND scope='GH-01-K02' AND status='closed'",[askUser]).map(r=>JSON.parse(r.payload_json)).find(c=>c.closeReason==='student_declined');
    assert.ok(decline);assert.ok(Date.parse(decline.blockedUntil)-Date.parse(decline.updatedAt)>=119000);
    assert.equal(rows('SELECT resolution FROM proactive_interventions WHERE decision_id=?',[cue.decisionId])[0].resolution,'cue_closed');
    const optional=rows("SELECT d.candidate_kind,i.resolution FROM proactive_decisions d JOIN proactive_interventions i ON i.decision_id=d.id WHERE d.user_id=? AND d.scope_key='GH-02-K02' AND d.candidate_kind IN ('exploration_reflection','mastery_enrichment')",[cueUser]);
    assert.deepEqual(optional,[{candidate_kind:'exploration_reflection',resolution:'cue_closed'}]);
    db.close();console.log('PASS persisted decline/cue closure separately, evidence at',output);
  }catch(error){if(page&&!page.isClosed()){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});console.error(await page.evaluate(()=>({unit:getUnit()?.id,scene:KnowledgeAssistant.designSpaceSnapshot()?.sceneType,offer:KnowledgeAssistant.designSpaceSnapshot()?.offer?.kind,cycle:KnowledgeAssistant.designSpaceSnapshot()?.supportCycle?.status,result:CoreLearningActivity.originalResult(getUnit())})).catch(()=>null));}console.error('diagnostics',JSON.stringify(diagnostics),'evidence',output);throw error;}
  finally{await browser?.close();if(server.exitCode===null){const closed=new Promise(resolve=>server.once('exit',resolve));server.kill('SIGTERM');await closed;}fs.closeSync(log);}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
