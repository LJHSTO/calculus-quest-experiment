'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright-core');
const {withStudyServer}=require('./r47-browser-fixture.cjs');
const {items}=require('../lib/assessments/functions-limits-stage-checks');
const checks=require('../lib/proactive-policy/adapters/functions-limits-r52');
const stages=require('../lib/courseware/interactive-stage-guidance');
const classroom=require('../lib/proactive-policy/classroom-opportunities');
const core=require('../app/shared/core-learning-task');
const narration=require('../app/shared/classroom-narration');
const scope='GH-01-K02';
const observation=require('../resources/open-maic/主动探索证据/native-task-observation');

function checkContent(){
  assert.equal(items.length,76);
  assert.equal(new Set(items.map(item=>item.id)).size,items.length);
  const keys=new Set();
  for(const item of items){
    const {id,knowledgePointId:point,taskStage:stageId,options}=item;
    assert(core.validStage(point,stageId));
    const published=checks.publicVerificationCheck(point,'L2',id);
    assert(published&&!published.answer&&!published.analysis);
    assert.equal(new Set(options.map(option=>option.label)).size,4);
    const grades=options.map(option=>checks.gradeVerificationCheck({knowledgePointId:point,supportLevel:'L2',checkId:id,response:option.value}));
    assert.equal(grades.filter(grade=>grade.correct).length,1);
    assert.equal(grades.at(-1).correct,false);
    if(keys.has(stageId))continue;
    keys.add(stageId);
    const first=checks.nextVerificationCheck(point,'L2','',[],'',{stageId,correct:false});
    assert.equal(first.selection.difficulty,'practice');
    const next=checks.nextVerificationCheck(point,'L2',first.id,[first.id],'',{stageId,results:[{checkId:first.id,correct:true}]});
    assert.equal(next.selection.difficulty,'transfer');
    const retry=checks.nextVerificationCheck(point,'L2',first.id,[first.id],'',{stageId,results:[{checkId:first.id,correct:false}]});
    assert.equal(retry.selection.difficulty,'practice');assert.notEqual(retry.id,first.id);
    const move=stages.guidance({scope:point,stageId,observed:{}},{level:'L5'});
    assert.equal(move.message,require('../app/shared/stage-examples').example(stageId).text);
  }
  assert.equal(observation.describe(scope,{case_index:0,height:5,rule_outputs:[5,7]}).misconception,'second_rule');
  assert.equal(observation.describe(scope,{case_index:2,height:1,nearby_height:2}).misconception,'hole_reading');
  assert.equal(observation.describe(scope,{case_index:2,height:4,nearby_height:1}).misconception,'markers_swapped');
  const events=['height:0','height:1','height:2'].map(stageId=>({eventType:'courseware_stage_enter',data:{stageId}}));
  const state=classroom.interactiveTaskState(scope,'simulation',events);
  assert.equal(state.stageId,'height:2');assert.equal(state.completedStages.length,0);
  assert.match(stages.text(stages.guidance(state,{question:'第二个空填什么？'})),/第二格填实心点的纵坐标/);
  const issue=require('../lib/courseware/interactive-response-check').responseIssue;
  assert.equal(issue('另看一张路线图，输入 6 时按 y=3x 得到高度 18。',state),'stage_mismatch');
  assert.equal(issue('第二格填 6。',{...state,stageId:'height:0'}),'stage_answer');
  assert.equal(core.helpMatchesStage(scope,{stageId:'height:0'},'height:1'),false);
  assert.equal(core.helpMatchesStage(scope,{stageId:'height:2',status:'awaiting_check'},'height:1'),true);
  console.log('PASS',keys.size,'stages,',items.length,'independent practice items, wrong-field feedback and stale context protection');
}
async function audio(page){
  const files=Object.entries(narration.scripts).flatMap(([point,map])=>Object.keys(map).flatMap(scene=>narration.actions(point,scene)));
  const durations=await page.evaluate(async files=>{
    const context=new AudioContext();
    try{
      const lengths=[];
      for(const file of files){
        const response=await fetch(`resources/${ClassroomNarration.audioRoot}/${file.audioRef}`);
        if(!response.ok)throw Error(`${file.id} HTTP ${response.status}`);
        const buffer=await context.decodeAudioData(await response.arrayBuffer());
        if(!buffer.getChannelData(0).some(value=>Math.abs(value)>.01))throw Error('Silent track '+file.id);
        lengths.push(buffer.duration);
      }
      return lengths;
    }finally{await context.close();}
  },files);
  assert.equal(durations.length,60);assert(durations.every(duration=>duration>3));
  console.log('PASS 60 narration files over HTTP, decoded with audible samples');
}
async function exercise(browser,placement){
  const {learner}=require('./test-intervention-panel-replies.cjs');
  const page=await learner(browser,placement,'cue',scope,'followup','example');
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const capture=async name=>{if(process.env.ZHIDI_QA_OUTPUT)await page.screenshot({path:path.join(process.env.ZHIDI_QA_OUTPUT,`${placement}-${name}.png`)});};
  try{
    await page.setViewportSize({width:1470,height:835});
    if(placement==='sidebar')await audio(page);
    await page.evaluate(()=>LearningWorkspace.openCore());
    const frame=page.frameLocator('[data-original-core-task] iframe[data-interaction-ready=true]');
    const field=id=>frame.locator('#'+id);
    const submit=frame.locator('#height-task button[type=submit]');
    await field('height-answer').fill('5');await field('coordinate-rule-b').fill('7');await submit.click();
    await field('coordinate-rule-b').fill('8');await submit.click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().offer?.stageId==='height:0');
    const card=page.locator('.knowledge-proactive-inline-offer:visible').first();
    await card.waitFor();assert.match(await card.innerText(),/第二格|第二条规则/);
    assert.doesNotMatch(await card.innerText(),/路线图|候选点|空心圈/);
    await card.locator('.zhidi-example-diagram').waitFor();await capture('linear');
    await page.locator('.zhidi-panel-avatar:visible').first().click();
    assert.equal(await page.locator('.task-response-form textarea:focus').count(),1);
    const back=page.getByRole('button',{name:/回到题目自己试|回课件练习/}).filter({visible:true}).first();
    await back.click();
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.stageCount===0);
    const liveFrame=await (await page.locator('[data-original-core-task] iframe').elementHandle()).contentFrame();
    await liveFrame.waitForFunction(()=>[...document.querySelectorAll('#height-task input:enabled')].every(n=>n.value===''));
    assert.equal(await frame.locator('#height-task input:enabled').count(),2);
    await field('height-answer').fill('5');await field('coordinate-rule-b').fill('6');await submit.click();
    await field('height-next-case').click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().stageId==='height:1'&&!KnowledgeAssistant.designSpaceSnapshot().offer);
    await field('height-answer').fill('4');await submit.click();await field('height-next-case').click();
    await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().stageId==='height:2');
    await card.waitFor({state:'hidden'});
    assert.match(await field('height-label').innerText(),/实心点/);
    assert.match(await field('coordinate-nearby').innerText(),/空心圈/);
    await capture('markers');
    await field('coordinate-hole').fill('3');await field('height-answer').fill('1');await submit.click();
    assert.match(await field('height-feedback').innerText(),/实心点.*第一格/);
    assert.equal(await page.evaluate(()=>CoreLearningActivity.originalResult(getUnit()).stageCount),2);
    await field('coordinate-hole').fill('4');await submit.click();
    await page.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.correct===true);
    assert.deepEqual(errors,[]);
    console.log('PASS',placement,'live cross-step cue, diagram, reset, two-field verification and earned progression');
  }catch(e){await capture('error');throw e;}finally{await page.close();}
}
async function challengeInvite(browser){
  const {learner}=require('./test-intervention-panel-replies.cjs');
  const point='GH-01-K03';
  const page=await learner(browser,'sidebar','cue',point,'followup','example');
  try{
    await require('./test-three-arm-browser').nativeLesson(page,point,'',{openQuiz:false});
    const card=page.locator('.knowledge-proactive-inline-offer:visible');
    await card.waitFor();
    assert.match(await card.innerText(),/延伸挑战/);
    assert.doesNotMatch(await card.innerText(),/看个例子|按从小到大|关键线索|提示|倒数/);
    await card.getByRole('button',{name:'试试延伸挑战'}).click();
    const exercise=page.locator('[data-core-advanced-challenge]:visible');
    await exercise.waitFor();
    assert.equal(await card.count(),0);
    assert.equal(await page.locator('.support-goal-message:visible,.task-response-form:visible').count(),0);
    assert.equal(await exercise.locator('input:enabled').count(),4);
    for(const [i,value] of [-6,-3,3,3].entries())await exercise.locator(`[name=y${i}]`).fill(String(value));
    await exercise.locator('.core-advanced-submit').click();
    const response=page.waitForResponse(r=>r.url().endsWith('/api/learning/assistant/ask'));
    await page.evaluate(()=>KnowledgeAssistant.askInTask('这次提交错在哪儿？'));
    assert.match(await (await response).text(),/3 − \(−6\) = 9/);
    await page.reload();
    await exercise.waitFor();
    await page.setViewportSize({width:390,height:844});
    await page.getByRole('button',{name:/回到题目自己试/}).filter({visible:true}).first().click();
    await exercise.waitFor();
    assert.equal(await exercise.locator('[name=y0]').inputValue(),'-6');
    assert.match(await exercise.getByRole('status').innerText(),/3 − \(−6\) = 9/);
    assert(await exercise.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await page.setViewportSize({width:1470,height:835});
    await exercise.getByRole('button',{name:'收起挑战'}).click();
    await page.locator('[data-original-core-task] iframe:visible').waitFor();
    assert.equal(await card.count(),0);
    console.log('PASS completed construction opens a clean challenge and closes its invitation');
  }finally{await page.close();}
}
checkContent();
withStudyServer('jump',async ({base})=>{
  process.env.ZHIDI_LOCAL_URL=base+'/';
  const browser=await chromium.launch({channel:'chrome'});
  try{
    for(const placement of ['sidebar','inline'])await exercise(browser,placement);
    await challengeInvite(browser);
  }finally{await browser.close();}
}).catch(error=>{console.error(error);process.exitCode=1;});
