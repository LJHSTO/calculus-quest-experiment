'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const vm = require('node:vm');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');
const prefs = require('../app/shared/learner-preferences');
const core = require('../app/shared/core-learning-task');
const challenge = require('../app/shared/core-advanced-challenge');
const timing = require('../app/shared/proactive-timing');
const order = require('../lib/assessment-option-order');
const rules = require('../lib/proactive-policy/classroom-opportunity-rules');
const checks = require('../lib/proactive-policy/adapters/functions-limits-r37');
const stages = require('../app/shared/study-stages');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const button = (page, name) => page.getByRole('button', { name, exact:true });

function configuration() {
  const expected = {
    D1:['遇到困难时，你希望知点什么时候提醒你？','较早提醒','先留一次自查','多条线索后提醒'],
    D6:['看完讲解后，你想怎么继续？','先自己试','需要时再问','选择下一步']
  };
  for(const [id,copy] of Object.entries(expected)) {
    const dimension=prefs.dimensions.find(d=>d.id===id);
    assert.deepEqual([dimension.title,...dimension.options.map(o=>o[1])],copy);
    assert.doesNotMatch(JSON.stringify(dimension),/温和/);
    for(const option of dimension.options) {
      assert.ok(option[2],`${id}/${option[0]} needs a student-facing behavior description`);
      assert.doesNotMatch(option[2],/好处是|代价是|优点是|缺点是/);
    }
  }
  for(const dimension of prefs.dimensions){
    for(const [value,,detail] of prefs.optionsFor(dimension.id,true)){
      const summary=Object.fromEntries(prefs.behaviorSummary({[dimension.id]:{value}}))[dimension.id];
      assert.doesNotMatch(detail+summary,/秒|分钟|答错一次|只错一题|两题都错|两类线索/);
      if(dimension.id!=='D5')assert.equal(summary,detail);
    }
  }
  for(const [value,label] of prefs.optionsFor('D3',true)){
    for(const mode of ['ask','cue'])assert(prefs.reminderPreview(mode,{D3:{value}}).includes(label));
  }
  const css=read('app/main/learner-setup.css'),ui=read('app/main/learner-setup.js');
  assert.match(css,/@media\(min-width:761px\)[\s\S]*D1.*D3.*D6.*repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css,/D2.*D4.*D5.*repeat\(2,minmax\(0,1fr\)\)/);
  assert.doesNotMatch(ui,/learner-preview|统一帮助设置|只读说明/);
  assert.match(prefs.adjustmentWindows,/第 1 课.*回顾.*调整/);
  assert.match(prefs.fixedTitle,/知点会怎样帮你/);
  assert.match(prefs.fixedBody,/接受帮助.*稍后再看.*自己试/);
  assert.deepEqual(prefs.validatePriorities(['less_interrupt','try_default']),['less_interrupt','try_default']);
  for(const input of [[],['try_default','try_default'],['unknown'],['less_interrupt','try_default','side_by_side']])assert.throws(()=>prefs.validatePriorities(input));
  const answers=prefs.defaults();for(const answer of Object.values(answers))answer.reason='reviewed_choice';
  answers.D4={value:'sidebar_compact',reason:'other',note:'历史记录'};
  assert.deepEqual(prefs.validate(answers),answers);
  answers.D1.value='selective';answers.D6.value='adaptive';
  const profile=prefs.profile(answers,{});
  for(const stageId of ['outputs:0','reason:0']){
    const attempt={verified:true,originalVersion:core.originalVersion,verifiedAttempt:true,latestCorrect:false,stageId,distinctFailures:1};
    assert.equal(rules.verifiedTaskError(attempt,profile),false);
    assert.equal(rules.verifiedTaskError({...attempt,distinctFailures:2},profile),true);
  }
  assert.equal(profile.followupPolicy,'on_request');
  assert.equal(timing.readingThresholdMs(timing.thresholds(),{charCount:160,formulaCount:1}),120000);
  assert.equal(timing.readingThresholdMs(timing.thresholds(),{charCount:8,formulaCount:0}),45000);
  assert.equal(timing.readingThresholdMs(timing.thresholds(),{charCount:1000,formulaCount:8}),150000);
  assert.equal(timing.readingThresholdMs(timing.thresholds()),75000);
  assert.equal(timing.readingThresholdMs(timing.thresholds({minimumEvidenceFamilies:2})),120000);
  const clock=timing.start(1000);
  timing.activity(clock,'courseware_stage_enter',2000,{stageId:'height:0'});
  timing.activity(clock,'courseware_stage_enter',3000,{stageId:'height:0'});
  assert.equal(clock.stageReadingUntil,27000);
  assert.equal(timing.dwell(clock,71999,false,timing.thresholds()),null);
  assert.equal(timing.dwell(clock,72000,false,timing.thresholds()).dwellSeconds,45);
}

function optionOrders() {
  const point='GH-01-K01';
  const permutations=new Set(),slots=[];
  for(let attempt=0;attempt<5;attempt++) {
    const level='L'+(attempt+1), check=checks.nextVerificationCheck(point,level);
    const grade=response=>checks.gradeVerificationCheck({knowledgePointId:point,supportLevel:level,checkId:check.id,response});
    const correct=check.options.find(o=>grade(o.value)?.correct).value;
    const settings={learner:'learner-a',point,level,itemId:check.id,attempt,correctValue:correct};
    const ordered=order.verification(check.options,settings);
    assert.deepEqual(ordered,order.verification(check.options,settings));
    const slot=ordered.findIndex(o=>o.value===correct);
    if(slots.length)assert.notEqual(slot,slots.at(-1));
    slots.push(slot);
    for(let learner=0;learner<8;learner++)permutations.add(order.verification(check.options,{...settings,learner:'p'+learner}).map(o=>o.value).join('|'));
  }
  assert(permutations.size>2);
  const selections=order.shuffle(core.definitions[point].answers,['fixture',point]);
  assert.deepEqual(selections.map(o=>o.id).sort(),core.definitions[point].answers.map(o=>o.id).sort());
}

function nativeEvents() {
  function event(point,parameters,scope,extra={}){
    const scene=core.originalScenes[point].sceneType;
    return {eventType:'courseware_challenge_result',data:{core_scene_version:core.originalVersion,resource_id:point+':'+scene,
      knowledge_point_id:point,scene_type:scene,independent:false,attempt_id:randomUUID(),evidence_scope:scope,parameters,...extra}};
  }
  const game={feedback_version:'openmaic-games-20261102-v1'};
  const classify=entry=>core.verifyOriginalEvent(entry.data.knowledge_point_id,entry.data,entry.eventType);
  const rule=(round,choice)=>event('GH-01-K01',{task:'reason',round,values:[choice]},'openmaic_game_attempt',game);
  assert.equal(classify(rule(0,'counterexample')).correct,true);
  assert.equal(classify(rule(1,'wrong_root')).correct,false);
  assert.equal(classify(rule(0,0)).correct,true);
  const height=(height,nearby)=>event('GH-01-K02',{task_id:'coordinate-height',case_index:2,x:2,rule:'holeAssigned',height,method:'number',
    ...(nearby==null?{}:{nearby_height:nearby,verification:'rule_point_v1'})},'coordinate_height_practice',{task_version:'coordinate-height-v2'});
  assert.equal(classify(height(4,4)).misconceptionCode,'hollow_circle_as_value');
  assert.equal(classify(height(1,4)).correct,true);
  assert.equal(classify(height(1)).correct,true);
  for(const [mode,group,left_y,right_y] of [[0,'same',-.1,.1],[1,'different',1.9,-.9],[2,'unbounded',10,10]]){
    for(const [basis,code] of [['point','point_equals_limit_trap'],['average','average_equals_limit_trap'],['each',undefined]]){
      const entry=event('GH-02-K02',{mode,a:0,epsilon:.1,left_x:-.1,right_x:.1,left_y,right_y,judgment:group,basis,verification:'limit_point_v1'},'native_left_right_classification_v2');
      const value=classify(entry);
      assert.equal(value.correct,basis==='each');assert.equal(value.misconceptionCode,code);
    }
  }
  const outputs=event('GH-01-K01',{task:'outputs',round:0,values:[2,5,7]},'openmaic_game_attempt',game);
  const reason=rule(0,'counterexample');
  const summarize=entries=>core.summarizeOriginal('GH-01-K01',entries).independentMastery;
  assert.equal(summarize([{...outputs,independent:true},{...reason,independent:true}]),true);
  assert.equal(summarize([{...outputs,independent:false},{...reason,independent:true}]),false);
  assert.equal(summarize([{...outputs,independent:true},{...outputs,independent:true}]),false);
  const failed={...outputs,data:{...outputs.data,attempt_id:randomUUID(),parameters:{task:'outputs',round:0,values:[2,5,6]}}};
  assert.equal(summarize([{...failed,independent:true},{...outputs,independent:true},{...reason,independent:true}]),false);
  const construction = (round,values) => event('GH-01-K03',{task:'construction',round,values},'openmaic_game_attempt',game);
  const justify = event('GH-01-K03',{task:'reason',round:2,values:['B']},'openmaic_game_attempt',game);
  const failedLine = construction(0,[-1,0,-1,0]);
  const below = construction(0,[-3,-1,-2,0]);
  const above = construction(1,[3,1,2,0]);
  const graph = events => core.summarizeOriginal('GH-01-K03',events);
  assert.equal(graph([failedLine,above,justify]).stageCount,0);
  assert.equal(graph([failedLine,above,justify]).completed,false);
  assert.equal(graph([failedLine,below,above,justify]).completed,true);
  const exampleAnswers=[{r:-2,s:3,k:'1',value:'-5'},{x:1,hole:3,point:-2,rule:'a'},{y0:-3,y1:-1,y2:2,y3:2},{scale:2,offset:-1,limit:9,point:-5},{mean:3,right:3,exists:'b',basis:'pair'},{offset:2,point:5,height:3}];
  stages.order.forEach((id,i)=>assert.equal(challenge.grade(id,exampleAnswers[i]).correct,true,id));
  const checkRoute=(y0,y1,y2,y3)=>challenge.grade('GH-01-K03',{y0,y1,y2,y3});
  let solutions=0;
  for(let y0=-8;y0<=8;y0++)for(let y1=-8;y1<=8;y1++){
    for(let y2=-8;y2<=8;y2++)for(let y3=-8;y3<=8;y3++){
      const expected=y0<y1&&y1<0&&y2>0&&y2===y3&&Math.abs(y0)+y3===5;
      assert.equal(checkRoute(y0,y1,y2,y3).correct,expected);
      if(expected)solutions++;
    }
  }
  assert.equal(solutions,6);
  assert.equal(checkRoute('−4.2',-3,'.8','0.80').correct,true);
  assert.equal(checkRoute(-4.2,-3,.8,.80001).correct,false);
  assert.equal(checkRoute(-4.2,-3,.80001,.80001).correct,false);
  for(const invalid of [null,false,'',[],['-4'],'0x4',NaN,Infinity,9])assert.equal(checkRoute(invalid,-3,1,1),null);
  for(const k of [-3,-2,-1,0,1,2,3]){
    for(const [r,s] of [[-2,3],[3,-2]]){
      const value=1+k*(-r)*(-s);
      assert.equal(challenge.grade('GH-01-K01',{r,s,k,value}).correct,k!==0);
      assert.equal(challenge.grade('GH-01-K01',{r,s,k,value:value+1}).correct,false);
    }
  }
}

async function formativeNavigation() {
  const [point,next]=stages.order,formative={id:point+'-formative'};
  const state={submittedQuizzes:[],completed:[point]};
  const context=vm.createContext({window:{},StudyStages:stages,state,agenticKnowledgeCheckUnit:()=>formative,
    agenticLinearUnitsForUnit:()=>[{id:point},{id:next}],agenticIsSkipped:()=>false});
  const pathCode=read('app/main/agentic-path.js');
  vm.runInContext(pathCode.slice(pathCode.indexOf('function requiredFormativeAfter'),pathCode.indexOf('  const parsed = agenticParseUnitId(unitId);',pathCode.indexOf('function requiredFormativeAfter')))+'}',context);
  assert.equal(vm.runInContext(`agenticNextMainUnitAfter('${point}').id`,context),formative.id);
  state.submittedQuizzes.push(formative.id);
  assert.equal(vm.runInContext(`agenticNextMainUnitAfter('${point}').id`,context),next);
  state.submittedQuizzes=[];
  const nav=read('app/main/navigation.js');
  const opened=[];
  Object.assign(context,{getUnit:()=>({id:point,type:'knowledge'}),completionNavigationInFlight:'',completeCurrentUnit:()=>true,
    selectedKnowledgeSceneType:()=> 'core',ensureAgenticPath:()=>({}),agenticUnlockUnit:()=>{},agenticOpenUnit:async id=>{opened.push(id);return true;}});
  const start=nav.indexOf('async function completeAndAdvanceCurrentUnit');
  vm.runInContext(nav.slice(start,nav.indexOf('function addLog',start)),context);
  assert.equal(await vm.runInContext('completeAndAdvanceCurrentUnit()',context),true);
  assert.deepEqual(opened,[formative.id]);
}

async function browserJourney() {
  const probe=net.createServer().listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const folder=fs.mkdtempSync(path.join(root,'data/rehearsal/temp-batch3-'));
  const base=`http://127.0.0.1:${port}/`;
  const env={...process.env,HOST:'127.0.0.1',BASE_PATH:'',NODE_ENV:'development',LOCAL_REVIEW_MODE:'true',TEAM_TEST_CHANNEL:'',TEAM_TEST_PUBLIC_ORIGIN:'',
    DB_PATH:path.join(folder,'batch3.db'),ADMIN_TOKEN:randomUUID(),MAIN_LEARNING_PROTOCOL_FILE:'',LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock',
    ASSESSMENT_LLM_ENABLED:'false',PROACTIVE_POLICY_MODE:'active',PROACTIVE_EXPERIMENT_ID:'batch3-test',PROACTIVE_EXPERIMENT_CHAPTER_ID:'V14-C1',
    PROACTIVE_PARTICIPATION_MODE:'implicit-pilot',PROACTIVE_ASSIGNMENT_SALT:'batch3',PROACTIVE_EXPERIMENT_ARMS:'treatment_full',
    PROACTIVE_DISPLAY_ARMS:'treatment_full',PROACTIVE_ADAPTER_VERSION:'functions-limits-adapter-r37',RESEARCH_CONTROLS_ENABLED:'true',RESEARCH_CONTROLS_DEMO:'true'};
  const child=spawn(process.execPath,['server.js',String(port)],{cwd:root,stdio:['ignore','ignore','pipe'],env});
  let errors='',browser;child.stderr.on('data',chunk=>errors+=chunk);
  const api=async(route,body,token)=>{
    const response=await fetch(base+'api/'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Study-Arm':'B',...(token?{Authorization:'Bearer '+token}:{})},body:body&&JSON.stringify(body)});
    const json=await response.json();assert.equal(response.status,200,JSON.stringify(json));return json;
  };
  try {
    for(let i=0;i<150;i++){
      if(await fetch(base+'api/health').then(r=>r.ok).catch(()=>false))break;
      assert.equal(child.exitCode,null,errors);await new Promise(resolve=>setTimeout(resolve,100));
    }
    browser=await chromium.launch({channel:'chrome'});
    const actor=await api('rehearsal/start',{arm:'B',round:randomUUID()});
    const orientation=(await api('study/state',null,actor.token)).data.orientation;
    const page=await browser.newPage({viewport:{width:1200,height:900}});
    await page.goto(base+'?study=B');
    await page.evaluate(({items,ruleItem})=>{
      const panel=OperationGuide.sandbox({items,ruleItem,onComplete:values=>window.batch3Orientation=values});
      panel.id='batch3-sandbox';document.body.prepend(panel);
    },orientation);
    const sandbox=page.locator('#batch3-sandbox');
    await button(sandbox,'我先自己试').click();
    assert.equal(await sandbox.getAttribute('data-sandbox-stage'),'0');
    await button(sandbox,'现在打开帮助').click();
    assert.equal(await sandbox.getAttribute('data-sandbox-stage'),'1');
    await button(sandbox,'先不演示，我自己算').click();
    await button(sandbox,'← 回到题目自己试').click();
    await button(sandbox,'用一道题独立检验').click();
    await button(sandbox,'换一个相同的输入分别计算').click();
    assert.match(await sandbox.innerText(),/练习完成/);
    await sandbox.locator('.guide-rule-question input').nth(1).check();
    const answers=await page.evaluate(()=>window.batch3Orientation);
    assert.equal(answers.baseline_rule_boundary,2);
    const completed=(await api('study/orientation',{answers},actor.token)).data.orientation;
    assert.equal(completed.status,'complete');
    await page.close();

    process.env.ZHIDI_LOCAL_URL=base;
    const {learner}=require('./test-intervention-panel-replies.cjs');
    const setupPage=await learner(browser,'inline','ask','GH-01-K01','adaptive');
    await setupPage.evaluate(()=>LearnerSetup.open());
    const setup=setupPage.locator('#learner-setup[open]');
    await setup.waitFor();
    const layout=()=>setup.locator('.learner-options[data-group]').evaluate(node=>[...node.children].map(card=>{const {x,height}=card.getBoundingClientRect();return {x,height};}));
    const columns=async()=>new Set((await layout()).map(card=>card.x)).size;
    for(let i=0;i<6;i++){
      await setup.locator(`.learner-options[data-group=D${i+1}]`).waitFor({timeout:5000});
      assert.equal(await columns(),[3,2,3,2,2,3][i],'D'+(i+1));
      assert.equal(new Set((await layout()).map(card=>card.height)).size,1);
      assert.equal(await setup.locator('[name=preference-reason]:visible').count(),1);
      assert.doesNotMatch(await setup.innerText(),/好处是|代价是|优点是|缺点是/);
      if(i===0){
        const modal=await setup.evaluate(node=>({height:node.getBoundingClientRect().height,style:getComputedStyle(node).height,maxHeight:getComputedStyle(node).maxHeight,
          children:[...node.children].map(child=>[child.className,Math.round(child.getBoundingClientRect().height),getComputedStyle(child).flex])}));
        assert.ok(modal.height<760,`configuration dialog should fit its content instead of stretching: ${JSON.stringify(modal)}`);
        if(process.env.CQ_SETUP_SCREENSHOT)await setup.screenshot({path:process.env.CQ_SETUP_SCREENSHOT});
        const gap=await setup.evaluate(node=>{
          const cards=node.querySelector('.learner-options').getBoundingClientRect();
          const footer=node.querySelector('.learner-setup-footer').getBoundingClientRect();
          return footer.top-cards.bottom;
        });
        assert.ok(gap<235,`configuration dialog should not leave a large blank area: ${gap}px`);
        await setupPage.setViewportSize({width:390,height:844});
        const mobileHeight=await setup.evaluate(node=>node.getBoundingClientRect().height);
        assert.ok(mobileHeight<=828,`mobile configuration dialog should stay within the screen: ${mobileHeight}px`);
        const bodyScroll=await setup.locator('.learner-setup-body').evaluate(node=>({scrollHeight:node.scrollHeight,clientHeight:node.clientHeight,overflow:getComputedStyle(node).overflowY}));
        if(bodyScroll.scrollHeight>bodyScroll.clientHeight)assert.match(bodyScroll.overflow,/auto|scroll/);
        assert.equal(await setup.locator('.learner-setup-footer').isVisible(),true);
        await setupPage.setViewportSize({width:1200,height:900});
      }
      if(i===0){await setupPage.setViewportSize({width:760,height:900});assert.equal(await columns(),1);await setupPage.setViewportSize({width:1200,height:900});}
      await setup.locator('[name=preference-reason]').selectOption('try');
      await button(setup,i===5?'核对选择':'下一项').click();
    }
    const chips=setup.locator('.learner-priorities input');assert.equal(await chips.count(),6);
    for(const item of await setup.locator('.learner-priorities input:checked').all())await item.uncheck();
    const save=button(setup,'保存修改并返回学习');assert.equal(await save.isDisabled(),true);
    await chips.nth(0).check();await chips.nth(2).check();assert.equal(await chips.nth(1).isDisabled(),true);
    const saved=setupPage.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/learning/learner-preferences'));
    await save.click();const payload=await (await saved).json();
    assert.deepEqual(payload.data.record.priorities,['less_interrupt','independent_space']);
    await setupPage.close();

    const fixedPage=await browser.newPage();await fixedPage.goto(base+'?study=A');
    await fixedPage.getByLabel('体验环节').selectOption('settings');await button(fixedPage,'进入环节').click();
    const fixed=fixedPage.locator('#learner-setup[open]');await fixed.waitFor();
    assert.match(await fixed.innerText(),new RegExp(prefs.fixedTitle));
    assert.match(await fixed.innerText(),new RegExp(prefs.fixedBody));
    await fixedPage.close();

    const directPage=await browser.newPage();
    await directPage.goto(base+'?study=C');
    await directPage.getByLabel('体验环节').selectOption('settings');
    await button(directPage,'进入环节').click();
    const direct=directPage.locator('#learner-setup[open]');
    await direct.locator('[name=preference-reason]').waitFor();
    assert.equal(await direct.locator('[name=preference-reason]').inputValue(),'');
    assert(await button(direct,'下一项').isDisabled());
    await button(direct,'先使用全部默认设置').click();
    await direct.locator('.learner-priorities [value=other]').check();
    const start=button(direct,'保存并开始学习');
    assert(await start.isDisabled());
    await direct.locator('[name=priority-note]').fill('方便对照刚才的作答。');
    const directSaved=directPage.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/learning/learner-preferences'));
    await start.click();
    assert.equal((await directSaved).status(),200);
    await direct.waitFor({state:'hidden'});
    await directPage.close();

    const lesson=await learner(browser,'inline','ask','GH-01-K01','adaptive');
    await lesson.evaluate(()=>LearningWorkspace.openCore());
    const frame=lesson.frameLocator('[data-original-core-task] iframe');
    await frame.locator('#input-grid button').filter({hasText:/^2$/}).click();
    await frame.locator('#out-a').fill('5');await frame.locator('#out-b').fill('7');
    await frame.locator('button[onclick="submitComparison()"]').click();
    await button(frame,'同一个新输入得到不同输出，所以两条规则不同。').click();
    const advanced=lesson.locator('[data-core-advanced-challenge][data-challenge-mode=mastery_no_hint]');
    assert.equal(await advanced.count(),0);
    assert.equal(await lesson.evaluate(()=>LearningWorkspace.openCoreExtension()),false);
    await frame.locator('.r7-continue:visible').click();
    await frame.locator('#input-grid button').filter({hasText:/^0$/}).click();
    await frame.locator('#out-a').fill('-1');await frame.locator('#out-b').fill('1');
    await frame.locator('button[onclick="submitComparison()"]').click();
    await button(frame,'2(x − 1)(x − 2)').click();
    await button(lesson,'想挑战一下').click();
    await advanced.waitFor({timeout:8000}).catch(async error=>{throw Error(error.message+' ' + JSON.stringify(await lesson.evaluate(()=>({summary:CoreLearningActivity.originalResult(getUnit()),mastery:state.analytics.interactionEvidence[getUnit().id]?.coreStageMastery}))))});
    assert.match(await advanced.innerText(),/保留两个点，改变一个输出/);
    await advanced.locator('[name=r]').fill('-2');await advanced.locator('[name=s]').fill('3');
    await advanced.locator('[name=k]').selectOption('1');await advanced.locator('[name=value]').fill('-5');
    await button(advanced,'核验我的挑战').click();
    assert.match(await advanced.locator('[role=status]').innerText(),/^挑战完成。/);
    const summary=await lesson.evaluate(()=>CoreLearningActivity.originalResult(getUnit()));
    assert.equal(summary.independentMastery,true);
    assert.equal(summary.stageCount,4);
    await lesson.close();

    const coordinate=await learner(browser,'inline','ask','GH-01-K02','adaptive');
    await coordinate.evaluate(()=>LearningWorkspace.openCore());
    const exercise=coordinate.frameLocator('[data-original-core-task] iframe');
    const submit=exercise.locator('#height-task button[type=submit]');
    await exercise.locator('#coordinate-rule-b').fill('6');
    await exercise.locator('#height-answer').fill('5');await submit.click();
    await exercise.locator('#height-next-case').click();await exercise.locator('#height-answer').fill('4');await submit.click();
    await coordinate.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.independentMastery);
    await exercise.locator('#height-next-case').click();
    await exercise.locator('#coordinate-hole').fill('4');await exercise.locator('#height-answer').fill('4');await submit.click();
    await coordinate.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.misconceptionCode==='hollow_circle_as_value');
    const signal=await coordinate.evaluate(()=>CoreLearningActivity.originalResult(getUnit()).records.at(-1).entry.data);
    assert.equal(signal.error_focus,'concept');assert.equal(signal.misconception_code,'hollow_circle_as_value');
    await coordinate.close();

    const table=await learner(browser,'inline','ask','GH-02-K01','adaptive');
    await table.evaluate(()=>LearningWorkspace.openCore());
    const reading=table.frameLocator('[data-original-core-task] iframe');
    const slider=reading.locator('#x-position-slider');
    for(const x of ['1.9','1.2','2.8','2.1'])await slider.fill(x);
    await reading.locator('#prediction-input').fill('4');
    await reading.locator('#prediction-panel button[type=submit]').click();
    const pointChange=reading.locator('#table-point-options button[value=unchanged]');
    await pointChange.waitFor({timeout:3000}).catch(async error=>{throw Error(error.message+' '+await reading.locator('#prediction-panel').innerText());});
    await pointChange.click();
    await table.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.independentMastery,null,{timeout:5000}).catch(async error=>{throw Error(error.message+' '+JSON.stringify(await table.evaluate(()=>({summary:CoreLearningActivity.originalResult(getUnit()),mastery:state.analytics.interactionEvidence[getUnit().id]?.coreStageMastery})))+' '+await reading.locator('#prediction-panel').innerText());});
    await table.close();

    const sides=await learner(browser,'inline','ask','GH-02-K02','adaptive');
    await sides.evaluate(()=>LearningWorkspace.openCore());
    const comparison=sides.frameLocator('[data-original-core-task] iframe');
    await comparison.locator('#core-side-options summary').click();
    await comparison.locator('#approach_speed-slider').fill('3');
    await comparison.locator('#core-side-options summary').click();
    await comparison.locator('#mainBtn').click();
    const sideForm=comparison.locator('#core-side-classification');await sideForm.waitFor();
    await sideForm.locator('#core-side-judgment').selectOption('same');
    await sideForm.locator('#side-basis').selectOption('point');await button(sideForm,'提交本组判断').click();
    await sides.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.misconceptionCode==='point_equals_limit_trap');
    await sideForm.locator('#side-basis').selectOption('average');await button(sideForm,'提交本组判断').click();
    await sides.waitForFunction(()=>CoreLearningActivity.originalResult(getUnit())?.misconceptionCode==='average_equals_limit_trap');
    await sides.close();


  } finally {
    await browser?.close();
    if(child.exitCode===null){const stopped=once(child,'exit');child.kill();await stopped;}
    fs.rmSync(folder,{recursive:true,force:true});
  }
}

(async()=>{
  configuration();optionOrders();nativeEvents();await formativeNavigation();await browserJourney();
  console.log('PASS Batch 3 settings, sandbox API, seeded grades, formative navigation, misconceptions and mastery challenge');
})().catch(error=>{console.error(error);process.exitCode=1;});
