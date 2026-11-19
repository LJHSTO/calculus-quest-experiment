'use strict';
// Browser regression for the real task surface; all participants/data are fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'tmp/help-continuity-r22');
fs.mkdirSync(output, { recursive: true });

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route('http://help-fixture.test/**', route => route.fulfill({ contentType: 'text/html', body: '<html lang="zh-CN"><meta charset="utf-8"><body><main id="learn-view"><article class="question-card" data-question="q1"><h3>第1题</h3></article><article class="question-card" data-question="q2"><h3>第2题</h3></article></main></body></html>' }));
    await page.goto('http://help-fixture.test/');
    for (const file of ['learning-workspace.css', 'knowledge-assistant.css']) await page.addStyleTag({ path: path.join(root, 'app/main', file) });
    await page.evaluate(() => {
      window.quizRecordsForUnit = () => [{ questionId: 'q1', isCorrect: false }, { questionId: 'q2', isCorrect: false }];
      window.SupportCycleUI = { active: () => false, deferInquiry: () => false, manualOpen: () => false };
      window.LearningWorkspace = { showTask() {} };
      window.actions = [];
      window.fixture = { ownerKey: 'synthetic-r22', generation: 1, runId: 'run-1', scopeKey: 'GH-01-K01', unitId: 'quiz', sceneType: 'quiz', unitType: 'quiz', signedIn: true, active: true, locked: false, taskReady: true, quizSubmitted: true, view: { placement: 'inline', modality: 'tip' }, busy: false, replyQuestionId: 'q1', taskMessages: [{ id: 'u1', role: 'user', content: '这题怎样想？', contextRef: { questionId: 'q1' } }, { id: 'a1', role: 'assistant', content: '先检查同一个输入得到几个结果。', contextRef: { questionId: 'q1' } }] };
      window.KnowledgeAssistant = {
        createSupportContent: () => document.createDocumentFragment(),
        createQuestionContext(id) { const node = document.createElement('p'); node.className = 'support-question-context'; node.textContent = '正在看：' + id; return node; },
        createTaskMessage(message) { const node = document.createElement('article'); node.className = 'knowledge-message assistant'; node.textContent = message.content; return node; },
        refreshSupportSurface() { TaskSupport.sync(fixture); },
        observeSupportOffer() {}, trackSupportSurface() {},
        trackStudentAction(type, value) { actions.push({ type, value }); },
        async askInTask(text, questionId) { if (!TaskSupport.canSwitchQuestion(questionId)) return false; fixture.replyQuestionId = questionId; TaskSupport.openConversation(questionId); return true; },
        cancelResponse() {}, finishTaskDiscussion() {},
        designSpaceSnapshot: () => fixture
      };
    });
    await page.addScriptTag({ path: path.join(root, 'app/main/task-support.js') });
    await page.evaluate(() => { TaskSupport.sync(fixture); TaskSupport.openConversation('q1'); });
    const next = page.getByRole('button', { name: '下一题：讲解第 2 题', exact: true });
    assert.equal(await next.isEnabled(), false, '看到一条解释并不代表当前帮助已经结束');
    await page.locator('[data-question="q2"]').getByRole('button', { name: '请知点讲这道题', exact: true }).click();
    assert.equal(await page.evaluate(() => TaskSupport.selectedQuestion), 'q1', '另一题的入口不能绕过收尾');
    await page.getByRole('textbox', { name: '继续交流（选填）', exact: true }).fill('还没发送的疑问');
    await page.getByRole('button', { name: '这题先告一段落', exact: true }).click();
    assert.equal(await next.isEnabled(), false, '保留未发送的草稿');
    await page.getByRole('textbox', { name: '继续交流（选填）', exact: true }).fill('');
    await page.getByRole('button', { name: '这题先告一段落', exact: true }).click();
    assert.equal(await next.isEnabled(), true);
    assert.equal(await page.evaluate(() => actions.at(-1).value.masteryClaim), false, '结束帮助不计为掌握');
    await next.click();
    assert.equal(await page.evaluate(() => TaskSupport.selectedQuestion), 'q2');
    await page.screenshot({ path: path.join(output, '逐题帮助收尾.png') });

    // Exercise the production independent-check renderer without recreating its
    // surrounding panel when an option is selected.
    const source = fs.readFileSync(path.join(root, 'app/main/knowledge-assistant.js'), 'utf8');
    const start = source.indexOf('  function proactiveVerificationNode(check) {');
    const end = source.indexOf('  function setMessageQuizReviewProgress(', start);
    assert(start >= 0 && end > start);
    await page.setContent('<html><body><div style="height:350px"></div><section id="check"></section><div style="height:1000px"></div></body></html>');
    await page.addScriptTag({ content: `
      const state={authToken:'fixture'},courseMeta=()=>({unitId:'quiz'}),learnerDraftKey=()=>'r22-check',proactiveScopeKey=()=>'GH-01-K01';
      let proactiveCheckSelection='',proactiveCheckSubmitting=false,proactiveCheckFeedback=null;
      const setQuestionMathContent=(node,text)=>node.textContent=text;
      const submitProactiveVerification=()=>{};
      const renderMessages=()=>{throw Error('选择选项不应重建面板');};
      ${source.slice(start,end)}
      document.getElementById('check').append(proactiveVerificationNode({id:'check-1',prompt:'选择一个回答',options:[{value:'A',label:'第一个回答'},{value:'B',label:'第二个回答'}]}));
    ` });
    const first = page.getByRole('radio', { name: 'A. 第一个回答', exact: true });
    await first.scrollIntoViewIfNeeded();
    const before = await first.boundingBox();
    await first.click();
    const after = await first.boundingBox();
    assert.equal(await first.getAttribute('aria-checked'), 'true');
    assert.equal(await page.getByRole('button', { name: '提交检查', exact: true }).isEnabled(), true);
    assert(Math.abs(before.y - after.y) < 1, '选择答案不使控件上下抖动');
    assert.deepEqual(errors, []);
    console.log('r22 浏览器回归通过：逐题收尾、草稿保护、显式结束不冒充掌握、独立检查原位选择。');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
