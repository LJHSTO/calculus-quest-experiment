'use strict';
// Exercise both production surfaces; no real learner records or server writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route('http://help-boundaries.test/**', route => route.fulfill({ contentType: 'text/html', body: '<html lang="zh-CN"><meta charset="utf-8"><body><main id="learn-view"><div class="workspace-canvas-toolbar"></div><article class="question-card" data-question="q1">第1题</article><article class="question-card" data-question="q2">第2题</article><aside class="workspace-chat-pane"></aside><div style="height:2000px"></div></main></body></html>' }));
    await page.goto('http://help-boundaries.test/');
    await page.evaluate(() => {
      window.quizRecords = [{ questionId: 'q1', isCorrect: false }, { questionId: 'q2', isCorrect: false }];
      window.quizRecordsForUnit = () => quizRecords;
      window.SupportCycleUI = { sync() {}, active: () => false, deferInquiry: () => false, manualOpen: () => false };
      window.LearningWorkspace = { showTask() {} };
      window.fixture = {
        ownerKey: 'synthetic-r23', generation: 1, runId: 'run-1', scopeKey: 'GH-01-K01', unitId: 'quiz', sceneType: 'quiz', unitType: 'quiz',
        signedIn: true, active: true, locked: false, taskReady: true, quizSubmitted: true, view: { placement: 'sidebar', modality: 'tip' },
        researchControls: { enabled: true }, busy: false, replyQuestionId: 'q1', checkHistory: [],
        taskMessages: [{ id: 'u1', role: 'user', content: '这题怎样想？', createdAt: '2026-01-01T10:00:00Z', contextRef: { questionId: 'q1' } },
          { id: 'a1', role: 'assistant', content: '先检查同一个输入得到几个结果。', createdAt: '2026-01-01T10:00:01Z', contextRef: { questionId: 'q1' } }]
      };
      window.scrollCalls = [];
      Element.prototype.scrollIntoView = function () { scrollCalls.push(this.className); };
      window.KnowledgeAssistant = {
        createSupportContent: () => document.createDocumentFragment(),
        createQuestionContext(id) { const p = document.createElement('p'); p.className = 'support-question-context'; p.textContent = id; return p; },
        createTaskMessage(message) { const p = document.createElement('article'); p.className = 'knowledge-message assistant'; p.textContent = message.content; return p; },
        refreshSupportSurface() { ProactiveSurface.sync(fixture); },
        observeSupportOffer() {}, unobserveSupportOffer() {}, trackSupportSurface() {}, trackStudentAction() {},
        async askInTask(text, questionId) {
          if (!TaskSupport.canSwitchQuestion(questionId)) return false;
          fixture.replyQuestionId = questionId; TaskSupport.openConversation(questionId); return true;
        },
        cancelResponse() {}, finishTaskDiscussion() {}, designSpaceSnapshot: () => fixture
      };
    });
    for (const file of ['task-support.js', 'proactive-surface.js']) await page.addScriptTag({ path: path.join(root, 'app/main', file) });
    await page.evaluate(() => { ProactiveSurface.sync(fixture); TaskSupport.openConversation('q1'); });
    const next = page.getByRole('button', { name: '下一题：讲解第 2 题', exact: true });
    const finish = page.getByRole('button', { name: '这题先告一段落', exact: true });
    const draft = page.getByRole('textbox', { name: '继续交流（选填）', exact: true });
    assert.equal(await next.isEnabled(), false);
    await draft.fill('侧栏中还没发送的疑问');
    await finish.click();
    assert.equal(await next.isEnabled(), false, '侧栏草稿不能被内嵌source为空绕过');
    assert.match(await page.locator('.task-response-status').innerText(), /未发送/);
    await draft.fill('');
    await finish.click();
    assert.equal(await next.isEnabled(), true, '侧栏收尾要立即刷新操作状态');

    // A new answer invalidates the earlier explicit close and the older probe.
    await page.evaluate(() => {
      fixture.checkHistory = [{ checkId: 'check-old', questionId: 'q1', status: 'correct', at: '2026-01-01T10:01:00Z' }];
      fixture.taskMessages.push({ id: 'u2', role: 'user', content: '还是不明白', contextRef: { questionId: 'q1' } },
        { id: 'a2', role: 'assistant', content: '我们再看一步。', createdAt: '2026-01-01T10:02:00Z', contextRef: { questionId: 'q1' } });
      fixture.reply = { id: 'a2', text: '我们再看一步。' };
      scrollCalls.length = 0; ProactiveSurface.sync(fixture);
    });
    await page.waitForTimeout(40);
    assert.equal(await next.isEnabled(), false, '历史检查不能替新一轮追问收尾');
    assert.equal(await page.evaluate(() => TaskSupport.canSwitchQuestion('q2')), false);
    assert.equal(await page.evaluate(() => scrollCalls.includes('task-conversation-scroll')), false, '新回复只滚动聊天内部');
    await page.evaluate(() => {
      fixture.checkHistory.unshift({ checkId: 'check-new', questionId: 'q1', status: 'incorrect', at: '2026-01-01T10:03:00Z' });
      fixture.feedback = { id: 'check-new' }; ProactiveSurface.sync(fixture);
    });
    assert.equal(await next.isEnabled(), true, '本轮独立作答即可继续，不强制答对');
    await draft.fill('检查之后又想到一个问题');
    assert.equal(await page.evaluate(() => TaskSupport.canSwitchQuestion('q2')), false, '做过检查也要保护未发送草稿');
    await page.getByRole('button', { name: '结束本次讨论', exact: true }).click();
    assert.equal(await page.evaluate(() => TaskSupport.canSwitchQuestion('q2')), true, '显式结束有出口');
    await page.evaluate(() => TaskSupport.openConversation('q1'));
    assert.equal(await draft.inputValue(), '检查之后又想到一个问题', '重新打开同题草稿仍保留');

    // Even when every scored answer is correct, an open discussion needs an exit.
    await page.evaluate(() => {
      fixture.ownerKey = 'synthetic-r23-all-correct'; fixture.checkHistory = []; fixture.feedback = null;
      quizRecords = [{ questionId: 'q1', isCorrect: true }, { questionId: 'q2', isCorrect: true }];
      document.querySelectorAll('.question-task-review').forEach(n => n.remove());
      ProactiveSurface.sync(fixture); TaskSupport.openConversation('q1');
    });
    assert.equal(await finish.count(), 1, '全答对时仍保留当前题收尾');
    assert.equal(await page.getByRole('button', { name: '结束本次讨论', exact: true }).count(), 1);
    await finish.click();
    await page.locator('[data-question="q2"]').getByRole('button', { name: '和知点讨论这道题', exact: true }).click();
    assert.equal(await page.evaluate(() => TaskSupport.selectedQuestion), 'q2');
    assert.equal(await page.locator('.support-question-context').innerText(), 'q2');
    assert.equal(await finish.count(), 1, '未生成回复的新讨论也能主动收尾');

    // Legacy next action must not bypass the active task surface's boundary.
    const source = fs.readFileSync(path.join(root, 'app/main/knowledge-assistant.js'), 'utf8');
    const start = source.indexOf('  async function requestQuizReviewAction(');
    const end = source.indexOf('  function quizReviewFollowUpNode(', start);
    await page.addScriptTag({ content: `
      const courseMeta=()=>({unitId:'quiz'}),activeConversationId='fixture';
      const supportSurfaceOwnsContent=()=>true;let legacyStatus='';
      const setStatus=text=>legacyStatus=text;const global=window;
      ${source.slice(start,end)}
      window.testLegacyNext=async()=>({result:await requestQuizReviewAction({id:'a2'},'next'),status:legacyStatus});
    ` });
    assert.deepEqual(await page.evaluate(() => testLegacyNext()), { result: false, status: '请先把当前题的帮助告一段落，再看下一题。' });
    assert.deepEqual(errors, []);
    console.log('r23帮助边界回归通过：侧栏收尾与草稿、旧检查后重新追问、答错可继续、全对题退出、旧导航无绕过、回复不滚动整页。');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
