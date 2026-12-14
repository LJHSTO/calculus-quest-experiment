'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const goals = require('../lib/support-goals');
const lecture = require('../lib/courseware/lecture-support');
const assistant = require('../lib/learning-assistant');
const route = require('../data/multi-scene-learning-route.json');
const preferences = require('../app/shared/learner-preferences');
const { withStudyServer, openRehearsal, button } = require('./r47-browser-fixture.cjs');

const scope = 'GH-01-K02';
const chapterId = 'V14-C1';
const offPage = '看本页 g(x)=(x²−9)/(x−3)，把 3 代入原分母。';
const verifyNoOtherExample = text => assert.doesNotMatch(text, /x²\s*[-−]\s*9|原分母|x\s*≠\s*3/);
const input = { scope, sceneType:'slide', lecturePage:1, need:{need:'concept',note:''},
  plan:{primaryGoal:'cognitive',strategy:'concept_hint',knowledgeScaffoldLevel:'L3'} };

async function verifyMaterials() {
  const chapter = route.chapters.find(chapter => chapter.id === chapterId);
  let pages = 0;
  for (const unit of chapter.modules.flatMap(module => module.knowledgePoints)) {
    for (const [index, canvas] of unit.slide.pages.entries()) {
      const page = index + 1;
      assert.equal(lecture.lecturePage(unit.id,page).canvas.id,canvas.id);
      for (const level of ['L1','L2','L3','L4','L5']) {
        const reply = await goals.generateSupport({...input,scope:unit.id,lecturePage:page,plan:{...input.plan,knowledgeScaffoldLevel:level}},
          {complete:()=>assert.fail('Lecture support sent a model request')});
        assert.equal(reply.lecturePage,page);
        assert.equal(reply.audit.provider,'courseware');
        if (level === 'L5') assert.match(reply.message,/^另举一例/);
        assert.equal(goals.pageContentMismatch(reply.message+' '+reply.nextStep,unit.id,page),false);
      }
      pages++;
    }
  }
  const supportPrompt = JSON.parse(goals.promptFor(input).user);
  assert.equal(supportPrompt.currentLesson.page,1);
  verifyNoOtherExample(JSON.stringify(supportPrompt));
  const index = assistant.buildCourseContextIndex(route);
  for (const page of [1,2]) {
    const resolved = assistant.resolveAssistantContext({index,chapterId,unitId:scope,sceneType:'slide'});
    resolved.visibleLecture = lecture.lecturePage(scope,page);
    const prompt = assistant.buildAssistantPrompt({resolved,question:'看这页的图，该怎么读？'});
    const payload = JSON.parse(prompt.user.slice(prompt.user.indexOf('{')));
    assert.equal(payload.currentLesson.page,page);
    assert.equal(payload.courseFacts,null);
    verifyNoOtherExample(prompt.user);
  }
  assert.equal(goals.pageContentMismatch(offPage,scope,1),true);
  assert.equal(goals.pageContentMismatch(offPage,scope,2),true);
  assert.equal(goals.pageContentMismatch('本页规则是 y = 2x + 1。',scope,2),false);
  assert.equal(goals.pageContentMismatch('另举一例：g(x)=(x²−9)/(x−3)。',scope,1),false);
  console.log(`PASS ${pages} lecture pages × 5 support levels, live prompt isolation and screenshot formula mismatch`);
}

async function visit(page,base,api,authority) {
  const actor = await openRehearsal(page,base,'C');
  const session = { arm:'C', token:actor.token };
  await page.getByLabel('体验环节').selectOption(scope);
  await button(page,'进入环节').click();
  await page.waitForFunction(id=>getUnit()?.id===id&&KnowledgeAssistant.designSpaceSnapshot().lecturePage===1,scope);
  await page.evaluate(()=>analyticsFlushUntilSettled());
  const prior = await api('learning/learner-preferences',session);
  const answers = Object.fromEntries(Object.entries(preferences.defaults()).map(([key,value]) => [
    key,{ ...value,reason:'try',value:key==='D5'?authority:key==='D4'?'sidebar':value.value }
  ]));
  await api('learning/learner-preferences',{...session,body:{answers,priorities:['independent_space'],expectedRevision:prior.record.revision}});
  await page.evaluate(()=>KnowledgeAssistant.reloadLearnerPolicy());
  await page.evaluate(()=>analyticsFlushUntilSettled());
  return session;
}

async function verifyDeferredLecture(page,base,api) {
  await visit(page,base,api,'ask');
  const notice=page.locator('#workspace-support-notice:visible');
  const host=page.locator('.support-inquiry:visible');
  await notice.or(host).first().waitFor({timeout:190000});
  if(!await host.isVisible())await notice.click();
  const receipt=page.waitForResponse(response=>response.url().endsWith('/api/learning/support-cycle')
    &&response.request().postDataJSON()?.action==='postpone');
  await button(host,'加入待复盘').click();
  await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().deferredReviews.length===1);
  const saved=(await (await receipt).json()).data.deferredReviews[0];
  assert.equal(saved.lecturePage,1);
  await page.locator('.openmaic-page-nav button').last().click();
  await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().lecturePage===2);
  const entry=page.locator('#workspace-deferred-review');
  if(!await entry.isVisible())await page.locator('#lesson-rail-toggle').click();
  await entry.click();
  const queue=page.locator('#deferred-review-dialog');
  await queue.getByText(/第 1 页/).waitFor();
  await button(queue,'回到课件').click();
  await page.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().lecturePage===1);
}

async function verifyBrowser() {
  await withStudyServer('jump',async ({base,api}) => {
    const browser = await chromium.launch({channel:'chrome',headless:true});
    const ask = await browser.newPage({viewport:{width:1440,height:900}});
    const errors = [];
    ask.on('pageerror',error=>errors.push(error.message));
    try {
      const session = await visit(ask,base,api,'ask');
      const postponed = await browser.newPage({viewport:{width:1440,height:900}});
      postponed.on('pageerror',error=>errors.push(error.message));
      const deferredCheck = verifyDeferredLecture(postponed,base,api);
      deferredCheck.catch(()=>{});
      const cue = await browser.newPage({viewport:{width:390,height:844}});
      cue.on('pageerror',error=>errors.push(error.message));
      await visit(cue,base,api,'cue');
      const directReceipt = cue.waitForResponse(async response => {
        if (!response.url().endsWith('/api/learning/assistant/intervention') || !response.ok()) return false;
        return (await response.json()).decision?.lecturePage === 1;
      },{timeout:190000});
      directReceipt.catch(()=>{});
      const notice = ask.locator('#workspace-support-notice:visible');
      const host = ask.locator('.support-inquiry:visible');
      await notice.or(host).first().waitFor({timeout:190000});
      assert.equal(await ask.evaluate(()=>KnowledgeAssistant.designSpaceSnapshot().supportCycle.inquiry.observed.slidePage),1);
      if (!await host.isVisible()) await notice.click();
      await button(host,'请知点点拨一下').click();
      const readHelp = async number => {
        const cycle = await ask.waitForFunction(page => {
          const current = KnowledgeAssistant.designSpaceSnapshot().supportCycle;
          return current?.status==='offered'&&current.content?.lecturePage===page ? current : false;
        },number).then(handle=>handle.jsonValue());
        verifyNoOtherExample(cycle.content.message+' '+cycle.content.nextStep);
        return cycle;
      };
      const first = await readHelp(1);
      assert.match(first.content.nextStep,/C 或 D/);
      await ask.locator('.openmaic-page-nav button').last().click();
      await ask.waitForFunction(()=>KnowledgeAssistant.designSpaceSnapshot().lecturePage===2&&!KnowledgeAssistant.designSpaceSnapshot().supportCycle);
      await ask.evaluate(()=>analyticsFlushUntilSettled());
      const closed = (await api('learning/support-cycle',session)).cycles.find(cycle=>cycle.id===first.id);
      assert.equal(closed.closeReason,'lecture_page_changed');
      const followup = await api('learning/support-cycle',{...session,body:{action:'report',unitId:scope,scope,sceneType:'slide',need:'concept',confirmed:true}});
      assert.equal(followup.cycle.content.lecturePage,2);
      assert.match(followup.cycle.content.nextStep,/两个候选点/);

      const direct = await (await directReceipt).json();
      assert.equal(direct.decision.intervene,true);
      assert.equal(direct.decision.lecturePage,1);
      assert.match(direct.decision.body,/横坐标/);
      verifyNoOtherExample(direct.decision.body);
      assert.equal(direct.decision.activity,null);
      await deferredCheck;
      assert.deepEqual(errors,[]);
      await cue.close();
    } finally {
      await browser.close();
    }
  });
  console.log('PASS confirmed guidance, mobile direct cue, page-specific follow-up and reopening the saved lecture page');
}

verifyMaterials().then(verifyBrowser).catch(error=>{console.error(error);process.exitCode=1;});
