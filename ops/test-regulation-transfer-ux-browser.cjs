'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const legacy = require('../lib/assessments/regulation-transfer-r50');
const prior = require('../lib/assessments/regulation-transfer-r51');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright-core');
const { withStudyServer, button, openRehearsal } = require('./r47-browser-fixture.cjs');
const { version, mathSummary, publicTask } = require('../lib/assessments/regulation-transfer-r65');
const { behaviorSummary } = require('../app/shared/learner-preferences');

async function journey(browser, { base, api }, viewport, arm='B') {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const pageErrors = [], consoleErrors = [], failedRequests = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', event => { if (event.type() === 'error') consoleErrors.push(event.text()); });
  page.on('requestfailed', request => {
    const error = request.failure()?.errorText;
    if (error === 'net::ERR_ABORTED' && request.url().endsWith('/api/announcements/stream')) return;
    failedRequests.push([request.method(), request.url(), error]);
  });
  page.on('response', response => {
    if (response.status() < 400) return;
    const route = new URL(response.url()).pathname;
    const action = route.endsWith('/api/study/regulation') ? response.request().postDataJSON()?.action : undefined;
    failedRequests.push([response.status(), route, action]);
  });
  try {
    const actor = await openRehearsal(page, base, arm);
    const runId = actor.participant.participantId;
    assert.equal(version, 'regulation-transfer-r65-20261214');
    assert.equal(actor.participant.study.regulationVersion, version);
    const identity = { arm, token: actor.token };
    const state = () => api('study/regulation', identity);
    await page.getByLabel('体验环节').selectOption('regulation');
    await button(page, '进入环节').click();
    const dialog = page.locator('#regulation-transfer-dialog[open]');
    const missionBar = dialog.locator('.reg-mission-bar');
    const choice = (field, value) => dialog.locator(`input[name="reg-${field}"][value="${value}"]`);
    const choose = (field, value) => choice(field, value).click();
    const screenshot = name => process.env.CQ_R52_SCREENSHOTS && page.screenshot({
      path: path.join(process.env.CQ_R52_SCREENSHOTS, `${viewport.width}x${viewport.height}-${name}.png`)
    });
    const noSvgOverlap = async () => {
      const overlaps = await dialog.locator('svg.reg-svg-chart text').evaluateAll(nodes => {
        const texts = nodes.map(node => ({ label: node.textContent, box: node.getBoundingClientRect() }));
        return texts.flatMap(({ label, box }, i) => texts.slice(i + 1)
          .filter(({ box: other }) => box.left < other.right && other.left < box.right && box.top < other.bottom && other.top < box.bottom)
          .map(other => [label, other.label]));
      });
      assert.deepEqual(overlaps, [], `SVG text overlap at ${viewport.width}px`);
    };
    const overflow = async () => {
      assert.doesNotMatch(await dialog.innerText(), /直接弹出提示|主动弹窗|小步后主动询问|弹窗/);
      const overflowing = await dialog.evaluate(node => [document.documentElement, node, node.querySelector('.reg-body'),
        ...node.querySelectorAll('.reg-workbench-split, .reg-visual-pane, .reg-action-pane, .reg-measurements, .reg-quota-pill, .reg-causal-strip, .reg-setting, .reg-preview-card, .reg-mission-bar, .reg-ai-intervention, .reg-ai-followup, .reg-behavior-preview, .reg-behavior-row')]
        .filter(el => el.scrollWidth > (el === document.documentElement ? innerWidth : el.clientWidth))
        .map(el => el.className || el.tagName));
      assert.deepEqual(overflowing, [], `horizontal overflow at ${viewport.width}px`);
      const undersized = await dialog.locator('button, .reg-choice, .reg-setting-pill').evaluateAll(nodes => nodes.filter(node => {
        const box = node.getBoundingClientRect();
        return box.height > 0 && (box.height < 40 || box.width < 40);
      }).map(node => node.textContent));
      assert.deepEqual(undersized, [], 'regulation control targets have at least 40px on each axis');
    };
    const go = async (control, action) => {
      const [response] = await Promise.all([
        page.waitForResponse(response => response.url().endsWith('/api/study/regulation') && response.request().method() === 'POST'
          && response.request().postDataJSON().action === action), control.click()
      ]);
      assert.equal(response.status(), 200, response.status() === 200 ? undefined : await response.text());
      await page.waitForFunction(() => !document.querySelector('#regulation-transfer-dialog')?.hasAttribute('aria-busy'));
      await overflow();
      await noSvgOverlap();
    };
    const next = label => go(button(dialog, label), 'next');
    const savedDraft = () => page.waitForFunction(() => document.querySelector('#regulation-transfer-dialog .reg-status')?.textContent === '草稿已保存');
    const inspect = key => go(dialog.locator(`[data-inspection=${key}]`), 'inspect');
    const step = async (number, stage) => {
      assert.equal(await dialog.locator('.reg-stepper li').count(), 4);
      assert.match(await dialog.locator('.reg-stepper [aria-current=step]').innerText(), new RegExp(`^${number}\\.`));
      assert.match(await dialog.locator('.reg-visual-pane > .reg-stage-label').innerText(), stage);
    };
    const independentCheck = async answer => {
      const { task } = await state();
      assert.equal(task.previousCheck, undefined);
      assert.equal(task.checkFeedback, undefined);
      assert.match(await dialog.locator('.reg-independent-banner').innerText(), /已自动安静收起，请独立看图判断/);
      assert.equal(await dialog.locator('.reg-ai-intervention, .reg-ai-followup').count(), 0);
      await choose('checkAnswer', answer);
      return { answer, label: task.question.options.find(option => option.value === answer).label };
    };
    const recap = async previousCheck => {
      const { task } = await state();
      assert.deepEqual(task.previousCheck, previousCheck);
      assert.equal(task.checkFeedback, undefined);
      assert.match(await dialog.locator('.reg-previous-check').innerText(), /你在第 3 步独立检验的判断/);
      assert.equal(await dialog.locator('.reg-previous-check span').innerText(), previousCheck.label);
      assert.match(await dialog.locator('.reg-ai-followup').innerText(), /下次怎样和我一起核查/);
      assert.doesNotMatch(await dialog.locator('.reg-rationale').innerText(), /趋近 7|与丁的预测相同|与丙的 14 不同/);
      assert.equal(await dialog.locator('input[name=reg-reflect-decision]').count(), task.decisions.length);
    };
    const mission = async index => {
      assert.equal(await missionBar.locator('.is-done').count(), index);
      assert.equal(await missionBar.locator('.is-pending').count(), 3 - index);
      assert.match(await missionBar.locator('[aria-current=step]').innerText(), new RegExp(`^${index + 1}\\.`));
      assert.equal(await missionBar.locator('.is-done .reg-mission-number').allTextContents().then(values => values.every(value => value === '✓')), true);
    };
    await dialog.getByRole('heading', { name: '怎样使用知点的帮助' }).waitFor();
    assert.deepEqual(await missionBar.locator('li > span:last-child').allTextContents(), ['读图核验提示', '选点辨识曲线', '帮小林调设置', '帮小周调设置']);
    assert.equal(await missionBar.locator('.is-pending').count(), 4);
    assert.deepEqual(await dialog.locator('.reg-preview-card h3').allTextContents(), ['任务 1–2 · 核查知点的建议', '任务 3–4 · 帮同学设置知点']);
    await overflow();
    if (viewport.width === 1440) {
      // Read the persisted orientation while the learner's begin request is in flight.
      const endpoint = '**/api/study/regulation';
      let releaseBegin;
      const waitToBegin = new Promise(resolve => { releaseBegin = resolve; });
      const intercept = route => route.request().postDataJSON()?.action === 'begin'
        ? waitToBegin.then(() => route.continue()) : route.continue();
      await page.route(endpoint, intercept);
      const beginning = go(button(dialog, '开始任务 1 →'), 'begin');
      try {
        await page.waitForRequest(request => request.url().endsWith('/api/study/regulation') && request.method() === 'POST'
          && request.postDataJSON().action === 'begin');
        assert.equal((await state()).phase, 'orientation');
        assert.equal(await dialog.locator('.reg-preview-card').count(), 2);
        await overflow();
      } finally {
        releaseBegin();
        await beginning;
        await page.unroute(endpoint, intercept);
      }
    } else await go(button(dialog, '开始任务 1 →'), 'begin');

    const chart = dialog.locator('.reg-visual-pane svg');
    const quota = dialog.locator('.reg-quota-pill');
    const continued = '继续做一道新题', plan = '保存计划，开始核查', save = '保存，继续下一步', advance = '保存，进入下一任务';
    const reject = async (action, answers, expectedStatus = 400) => {
      const before = await state();
      const result = await api('study/regulation', { ...identity, status: expectedStatus, body: {
        action, runId, revision: before.revision, requestId: randomUUID(),
        taskId: before.taskId, phase: before.phase, ...(answers && { answers })
      } });
      assert.equal((await state()).revision, before.revision);
      return result;
    };
    const verifyQuota = async (opened, unopened) => {
      const before = await state();
      assert.equal(before.task.maxInspections, 2);
      assert.match(await quota.innerText(), /已打开 2 \/ 2 项.*两次机会已用完/);
      for (const key of opened) {
        const probe = dialog.locator(`[data-inspection=${key}]`);
        assert.equal(await probe.isEnabled(), true);
        assert.equal(await probe.locator('.reg-inspected').innerText(), '✓ 已打开');
        assert.equal(await probe.locator('.reg-planned').count(), 0);
      }
      for (const key of unopened) assert.equal(await dialog.locator(`[data-inspection=${key}]`).isDisabled(), true);
      const rejected = await api('study/regulation', { ...identity, status: 400, body: {
        action: 'inspect', runId, revision: before.revision, requestId: randomUUID(),
        taskId: before.taskId, phase: before.phase, answers: { inspection: unopened[0] }
      } });
      assert.equal(rejected.message, '本步最多只能调取 2 项核验记录。');
      assert.equal((await state()).revision, before.revision);
      await dialog.locator(`[data-inspection=${opened[0]}]`).click();
      assert.equal(await page.evaluate(() => document.activeElement.dataset.inspectionResult), opened[0]);
      assert.deepEqual((await state()).draft.inspections, opened);
      assert.equal((await state()).revision, before.revision);
    };
    const closure = dialog.locator('.reg-closure');
    const preset = async (field, code) => {
      assert.equal(await dialog.locator('textarea').count(), 0);
      assert.equal(await dialog.locator('.reg-rationale input[type=radio]').count(), 4);
      await choose(field, code);
      const note = dialog.getByPlaceholder('补充说明（选填）');
      assert.equal(await note.inputValue(), '');
      assert.equal(await note.getAttribute('required'), null);
    };
    const pills = () => dialog.locator('.reg-ai-intervention .reg-setting-pills > span').allTextContents();
    const chartLayout = async kind => {
      assert.equal(await chart.getAttribute('data-visual'), kind);
      const visible = await chart.evaluate(node => {
        const chart = node.getBoundingClientRect(), body = node.closest('.reg-body').getBoundingClientRect();
        return chart.top >= body.top && chart.bottom <= body.bottom;
      });
      assert.equal(visible, true, `${kind} is visible before scrolling at ${viewport.width}×${viewport.height}`);
      const sideBySide = await dialog.locator('.reg-workbench-split').evaluate(node => {
        const [visual, actions] = [...node.children].map(child => child.getBoundingClientRect());
        return visual.right < actions.left && Math.abs(visual.top - actions.top) < 1;
      });
      assert.equal(sideBySide, viewport.width >= 860);
    };
    await mission(0);
    await step(1, /判断简短提示/);
    assert.deepEqual(await pills(), ['较早提醒', '课件或题目旁', '直接展示所选讲解']);
    await chartLayout('zoom_track_1');
    assert.equal(await chart.locator('[data-mask]').count(), 2);
    assert.equal(await chart.locator('[data-curve]').count(), 0);
    await screenshot('task1-attempt');
    if (viewport.width === 1440) {
      const other = await page.context().newPage();
      const authorization = `Bearer ${actor.token}`;
      try {
        const initial = await state();
        const requestId = randomUUID(), payload = { requestId, action:'draft', runId, revision:initial.revision,
          taskId:initial.taskId, phase:initial.phase, answers:{ initialAnswer:'A', initialReason:['left'] } };
        const send = (tab, body) => tab.request.post(`${base}/api/study/regulation`, {
          headers: { authorization, 'X-Study-Arm':arm }, data:body
        });
        const simultaneous = await Promise.all([send(other,payload), send(page,{ ...payload, requestId:randomUUID() })]);
        assert.deepEqual(simultaneous.map(response => response.status()).sort(), [200,409]);
        assert.deepEqual((await state()).draft.initialReason, ['left']);
        const endpoint = '**/api/study/regulation';
        const conflicts = [];
        const observe = response => {
          if (response.status() === 409 && response.url().endsWith('/api/study/regulation')) conflicts.push(response);
        };
        page.on('response', observe);
        await choose('initialAnswer', 'B');
        await button(dialog, '重新同步已保存记录').waitFor();
        page.off('response', observe);
        assert.equal(conflicts.length, 1);
        await button(dialog, '重新同步已保存记录').click();
        await dialog.locator('input[name=reg-initialAnswer][value=A]:checked').waitFor({ state:'attached' });
        assert.equal(await choice('initialAnswer', 'A').isChecked(), true);
        assert.equal(await choice('initialReason', 'left').isChecked(), true);
        const reportedConflict = failedRequests.findIndex(row => row[0]===409 && row[2]==='draft');
        const consoleConflict = consoleErrors.findIndex(line => line.includes('409 (Conflict)'));
        if (reportedConflict >= 0) failedRequests.splice(reportedConflict,1);
        if (consoleConflict >= 0) consoleErrors.splice(consoleConflict,1);
        const retried = [];
        const loseAcknowledgement = async route => {
          const body = route.request().postDataJSON();
          if (body?.action !== 'draft') return route.continue();
          retried.push(body);
          const result = await route.fetch();
          if (retried.length === 1) return route.fulfill({ status:200, contentType:'application/json', body:'' });
          return route.fulfill({ response:result });
        };
        await page.route(endpoint, loseAcknowledgement);
        await choose('initialReason','left');
        await savedDraft();
        await page.unroute(endpoint, loseAcknowledgement);
        assert.equal(retried.length,2);
        assert.deepEqual(retried[0],retried[1]);
        assert.equal((await state()).revision, initial.revision+2);
        assert.deepEqual((await state()).draft.initialReason,[]);
      } finally { await other.close(); }
    }
    await choose('initialAnswer', 'B');
    assert.equal(await button(dialog, plan).isDisabled(), true);
    await reject('next', { initialAnswer: 'B', initialReason: [] });
    await reject('draft', { initialReason: ['left', 'right', 'outer'] });
    await reject('draft', { initialReason: ['left', 'left'] });
    const plans = dialog.locator('input[name=reg-initialReason]');
    assert.deepEqual(await plans.evaluateAll(inputs => inputs.map(({ type, value }) => [type, value])),
      ['left', 'right', 'outer', 'hint'].map(value => ['checkbox', value]));
    await choose('initialReason', 'left');
    assert.equal(await button(dialog, plan).isEnabled(), true);
    await savedDraft();
    assert.deepEqual((await state()).draft.initialReason, ['left']);
    await choose('initialReason', 'right');
    assert.equal(await dialog.locator('.reg-selection-count').innerText(), '已选 2 / 2 项');
    assert.equal(await choice('initialReason', 'outer').isDisabled(), true);
    await next(plan);
    await step(2, /打开记录核查/);
    assert.equal(await chart.locator('[data-mask]').count(), 2);
    assert.match(await quota.innerText(), /已打开 0 \/ 2 项/);
    assert.match(await dialog.locator('.reg-plan-recap').innerText(), /你的核查计划.*左侧近处.*右侧近处.*先打开计划中的一项.*初步判断/s);
    assert.equal(await dialog.locator('.reg-inspection-conclusion').count(), 0);
    assert.equal(await button(dialog, continued).isDisabled(), true);
    assert.equal(await button(dialog, '不打开记录，去做新题').count(),0);
    await reject('skip_inspections');
    await reject('inspect',{inspection:'outer'});
    await reject('next');
    await reject('draft', {inspectionConclusion:'same'});
    await reject('draft', {initialReason:['outer','hint']}, 409);
    assert.deepEqual(await dialog.locator('[data-inspection]:has(.reg-planned)').evaluateAll(items => items.map(item => item.dataset.inspection)), ['left', 'right']);
    await screenshot('task1-plan');
    const changedPlan = viewport.width === 1440;
    const opened = changedPlan ? ['left', 'hint'] : ['left', 'right'];
    await inspect(opened[0]);
    assert.equal(await chart.locator('[data-mask=left]').count(), 0);
    assert.equal(await chart.locator('[data-mask=right]').count(), 1);
    assert.equal(await button(dialog, continued).isDisabled(), true);
    await reject('next');
    await reject('next',{inspectionConclusion:'two'});
    await reject('inspect',{inspection:'right'});
    await choose('inspectionConclusion','insufficient');
    await savedDraft();
    await page.reload();
    await dialog.waitFor();
    assert.deepEqual((await state()).draft.inspections, opened.slice(0,1));
    assert.equal(await choice('inspectionConclusion','insufficient').isChecked(),true);
    assert.equal(await dialog.locator('.reg-inspected').count(), 1);
    assert.match(await quota.innerText(), /已打开 1 \/ 2 项/);
    await inspect(opened[1]);
    assert.equal(await button(dialog, continued).isDisabled(), true);
    assert.equal((await state()).draft.inspectionConclusion,undefined);
    assert.equal(await chart.locator('[data-curve=right]').count(), changedPlan ? 0 : 1);
    assert.equal(await chart.locator('[data-mask]').count(), changedPlan ? 1 : 0);
    assert.equal(await closure.count(), 0);
    assert.equal(await dialog.locator('.reg-planned').count(),changedPlan?1:0);
    if(changedPlan)assert.deepEqual(await dialog.locator('.reg-planned').allTextContents(),['原计划 · 未打开']);
    await choose('inspectionConclusion',changedPlan?'insufficient':'different');
    await screenshot('task1-inspected');
    await verifyQuota(opened, changedPlan ? ['outer', 'right'] : ['outer', 'hint']);
    await next(continued);
    await step(3, /独立看图检验/);
    await chartLayout('zoom_track_2');
    assert.equal(await chart.locator('[data-curve=right]').count(), 0);
    assert.equal((await state()).task.visual.rightLoaded, false);
    const sensorCheck = await independentCheck('C');
    await next(save);
    await step(4, /局部图像到齐/);
    await recap(sensorCheck);
    assert.match(await chart.textContent(), /左侧趋近 5.*右侧趋近 7/s);
    assert.equal(await chart.locator('[data-curve=right].is-warm').count(), 1);
    await choose('reflectionConclusion', 'continuous');
    await choose('reflect-decision', 'A');
    await page.waitForFunction(() => document.querySelector('#regulation-transfer-dialog .reg-status')?.textContent === '草稿已保存');
    assert.equal((await state()).draft.reflectionDecision, 'A');
    await choose('reflect-decision', 'B');
    assert.equal(await choice('reflect-decision', 'A').isChecked(), false);
    const sensorText = '左边靠近 5，右边靠近 7，应比对两侧的近处图像。';
    if (viewport.width === 390) {
      await choose('reflectionReasonChoice', 'custom');
      const input = dialog.getByPlaceholder('用一句话写下你的依据');
      assert.equal(await input.getAttribute('type'), 'text');
      assert.equal(await input.getAttribute('required'), '');
      await reject('next', { reflectionConclusion: 'continuous', reflectionDecision: 'B', reflectionReasonChoice: 'custom', reflectionReasonCustom: '   ' });
      assert.equal(await button(dialog, advance).isDisabled(),true);
      assert.match(await dialog.locator('.reg-required-hint').innerText(),/请写下你的依据/);
      assert.equal((await state()).phase, 'reflect');
      await input.fill(sensorText);
      await page.waitForFunction(() => document.querySelector('#regulation-transfer-dialog .reg-status')?.textContent === '草稿已保存');
      assert.equal((await state()).draft.reflectionReasonCustom, sensorText);
    } else await preset('reflectionReasonChoice', 'two_sided_mismatch');
    await screenshot('task1-rationale');
    await next(advance);

    await mission(1);
    await step(1, /回应知点询问/);
    assert.deepEqual(await pills(), ['较短等待', '先问我要不要帮助', '看一个局部例子']);
    await chartLayout('curves_abc');
    assert.deepEqual(await chart.locator('[data-model]').evaluateAll(nodes => nodes.map(node => node.dataset.model)), ['模型甲', '模型乙', '模型丙']);
    const measurement = input => dialog.locator(`.reg-measurements [data-input="${input}"]`);
    assert.equal(await measurement(1).innerText(), '(1, 3)');
    assert.equal(await measurement(2).innerText(), '(2, 5)');
    assert.deepEqual(await dialog.locator('.reg-candidate-inputs span').allTextContents(), ['x = 2', 'x = 3', 'x = 4', 'x = 5']);
    for (const x of [3, 4, 5]) assert.equal(await measurement(x).count(), 0);
    await screenshot('task2-attempt');
    await choose('initialAnswer', 'B');
    await choose('initialReason', changedPlan ? 'three' : 'five');
    await choose('initialReason', 'four');
    await next(plan);
    await step(2, /实际选点测量/);
    assert.match(await quota.innerText(), /已打开 0 \/ 2 项/);
    await inspect('four');
    assert.equal(await measurement(4).innerText(), '(4, 9)');
    assert.equal(await chart.locator('polygon[data-measured="4"]').count(), 1);
    assert.equal(await measurement(5).count(), 0);
    assert.equal(await closure.count(), 0);
    await choose('inspectionConclusion','two');
    await inspect('five');
    assert.equal(await measurement(5).innerText(), '(5, 13)');
    assert.equal(await chart.locator('polygon[data-measured="5"]').count(), 1);
    assert.equal(await closure.count(), 0);
    assert.doesNotMatch(await dialog.locator('.reg-observations').innerText(), /锁定|排除/);
    await choose('inspectionConclusion','one');
    await screenshot('task2-inspected');
    await verifyQuota(['four', 'five'], ['retest_two', 'three']);
    await next(continued);
    await step(3, /独立看图检验/);
    await chartLayout('curves_cd');
    assert.equal(await measurement(6).innerText(), '(6, 10)');
    assert.match(await measurement(8).innerText(), /测量中/);
    assert.equal((await state()).task.visual.eightLoaded, false);
    const ruleCheck = await independentCheck('D');
    await next(save);
    await step(4, /分叉点数据到齐/);
    await recap(ruleCheck);
    assert.equal(await measurement(8).innerText(), '(8, 10)');
    assert.equal(await chart.locator('polygon[data-measured="8"]').count(), 1);
    await choose('reflect-decision', 'B');
    await choose('reflect-decision', 'A');
    assert.equal(await choice('reflect-decision', 'B').isChecked(), false);
    await choose('reflectionConclusion', 'model_d');
    await preset('reflectionReasonChoice', 'divergence_match');
    const note = dialog.getByPlaceholder('补充说明（选填）');
    const ruleNote = '补充实测与预测的对照。';
    await note.fill(ruleNote);
    await savedDraft();
    await choose('reflectionReasonChoice', 'x6_matched');
    assert.equal(await note.inputValue(), ruleNote);
    await savedDraft();
    await page.reload();
    await dialog.waitFor();
    assert.equal(await choice('reflectionReasonChoice', 'x6_matched').isChecked(), true);
    assert.equal(await choice('reflectionConclusion', 'model_d').isChecked(), true);
    assert.equal(await note.inputValue(), ruleNote);
    await choose('reflectionReasonChoice', 'divergence_match');
    await next(advance);

    for (const [index, taskId, evidence, verification, settings, reason] of [
      [2, 'pause_case', 'independent_and_crowded', 'independent_and_visible', { D4: 'sidebar', D1: 'selective' }, 'self_check_and_view'],
      [3, 'impasse_case', 'repeated_after_hint', 'independent_and_unstuck', { D3: 'guided', D1: 'standard' }, 'repeated_needs_steps']
    ]) {
      const scenario = await state();
      assert.equal(scenario.taskId, taskId);
      await mission(index);
      const causal = dialog.locator('.reg-causal-strip');
      assert.deepEqual(await causal.locator('.reg-causal-card h3').allTextContents(), ['1. 当时的设置', taskId==='pause_case'?'2. 三道题的过程':'2. 学习过程', '3. 独立检查与感受']);
      assert.equal(await causal.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length), viewport.width < 760 ? 1 : 3);
      assert.match(await causal.innerText(), taskId === 'pause_case' ? /首次提示.*原图变窄.*6 秒后自行改对.*独立检查.*一次答对/s : /两题错一题.*首次帮助.*结果页等了一会儿.*独立检查.*同类错误/s);
      assert.deepEqual(await dialog.locator('.reg-scenario-step h3').allTextContents(), ['第 1 步 · 找出关键记录', '第 2 步 · 决定怎样设置知点', '第 3 步 · 选择检验方式']);
      const pickers = dialog.locator('.reg-setting-pills-control:visible');
      const count = dialog.locator('.reg-setting-meter .reg-setting-caption');
      const picker = dimension => dialog.locator(`.reg-setting-pills-control[data-dimension=${dimension}]`);
      const currentValue = dimension => picker(dimension).locator('input:checked').inputValue();
      const select = async (dimension, value) => {
        await picker(dimension).locator(`label:has(input[value="${value}"])`).click();
      };
      assert.equal(await pickers.count(), 6);
      assert.equal(await causal.locator('.reg-episode-settings li').count(), 6);
      assert.equal(await causal.locator('.is-highlighted').count(), 0);
      assert.equal(await causal.locator('.reg-episode-timeline li').count(), 3);
      assert.equal(await causal.locator('.reg-episode-metrics > div').count(), 2);
      assert.equal(await button(dialog, advance).isDisabled(), true);
      await screenshot(`task${index + 1}-cards`);
      const preview = dialog.locator('.reg-scenario-grid + .reg-behavior-preview');
      const verifyPreview = async changes => {
        const effective = { ...scenario.task.currentSettings, ...changes };
        const descriptions = behaviorSummary(Object.fromEntries(Object.entries(effective).map(([key, value]) => [key, { value }])));
        const total = Object.keys(changes).length;
        assert.equal(await preview.isVisible(),total>0);
        if(total)assert.equal(await preview.locator('.reg-behavior-counter').innerText(), `已改 ${total} 项。下方按平台规则预览。`);
        const shown = scenario.task.dimensions.filter(d => changes[d.id] || (d.id === 'D5' && changes.D3));
        assert.deepEqual(await preview.locator('.reg-behavior-label strong').allTextContents(),
          shown.map(d=>d.label));
        assert.equal(await preview.locator('.is-changed').count(), total);
        assert.deepEqual(await preview.locator('.reg-behavior-tag').allTextContents(), shown.map(d=>changes[d.id]?'本次调整':'随讲解方式更新'));
        for (const [dimension, text] of descriptions) {
          const row = preview.locator(`[data-dimension=${dimension}]`);
          if (Object.hasOwn(changes, dimension)) {
            assert.match(await row.locator('.reg-behavior-before').innerText(), /^原：/);
            const option = scenario.task.dimensions.find(({ id }) => id === dimension).options.find(([value]) => value === changes[dimension]);
            assert.equal(await row.locator('.reg-behavior-after').innerText(), `→ ${option[1]} · ${text}`);
          } else if (dimension==='D5' && changes.D3) assert.equal(await row.locator('p').innerText(),text);
          else assert.equal(await row.count(),0);
        }
        await overflow();
      };
      await verifyPreview({});
      await choose('evidenceChoice', evidence);
      const edit = async () => {
        const changes = {};
        for (const [dimension, value] of Object.entries(settings)) {
          await select(dimension, value);
          changes[dimension] = value;
          await verifyPreview(changes);
        }
        assert.equal(await count.textContent(), '已修改 2 / 2 项');
      };
      await edit();
      const [dimA, dimB] = Object.keys(settings);
      await select(dimA, '');
      assert.equal(await currentValue(dimA), '');
      await verifyPreview({ [dimB]: settings[dimB] });
      await select(dimA, settings[dimA]);
      await verifyPreview(settings);
      await select('D2', scenario.task.currentSettings.D2 === 'boundary' ? 'quiet' : 'boundary');
      assert.equal(await currentValue('D2'), '');
      assert.match(await dialog.locator('.reg-setting-limit').innerText(), /最多修改两项/);
      await verifyPreview(settings);
      await page.waitForFunction(() => document.querySelector('#regulation-transfer-dialog .reg-status')?.textContent === '草稿已保存');
      assert.equal((await state()).draft.choice, 'change');
      assert.deepEqual((await state()).draft.configPlan, settings);
      for (const label of ['保持原设置不变', '先了解更多情况']) {
        const alternative = button(dialog, label);
        await alternative.click();
        assert.equal(await alternative.getAttribute('aria-pressed'), 'true');
        assert.equal(await count.textContent(), '已修改 0 / 2 项');
        assert.equal(await pickers.count(), 0);
        await verifyPreview({});
        const adjust = button(dialog, '调整 1–2 项最关键设置');
        await adjust.click();
        assert.equal(await adjust.getAttribute('aria-pressed'), 'true');
        assert.equal(await alternative.getAttribute('aria-pressed'), 'false');
        await verifyPreview({});
        await edit();
      }
      if (viewport.width === 390 && taskId === 'impasse_case') {
        await page.evaluate(() => {
          window.__testLearnerPreferences = window.LearnerPreferences;
          delete window.LearnerPreferences;
        });
        try {
          await select('D3', 'example');
          await verifyPreview({ ...settings, D3: 'example' });
        } finally {
          await page.evaluate(() => {
            window.LearnerPreferences = window.__testLearnerPreferences;
            delete window.__testLearnerPreferences;
          });
        }
        await select('D3', settings.D3);
      }
      await choose('verificationChoice', verification);
      assert.equal(await button(dialog, advance).isDisabled(), true);
      await preset('reasonChoice', reason);
      assert.equal(await button(dialog, advance).isEnabled(), true);
      await next(advance);
    }
    assert.equal(await missionBar.locator('.is-done').count(), 4);
    await go(button(dialog, '提交本次任务'), 'finish');
    assert.equal((await state()).status, 'submitted');
    const packet = await api(`admin/three-arm/regulation-rating?runId=${encodeURIComponent(runId)}`);
    assert.equal(packet.instrumentVersion, version);
    assert.ok(packet.blindId);
    for (const [taskId, code] of [['sensor', viewport.width === 390 ? 'custom' : 'two_sided_mismatch'], ['rule_evidence', 'divergence_match'],
      ['pause_case', 'self_check_and_view'], ['impasse_case', 'repeated_needs_steps']]) {
      const scenario = taskId.endsWith('_case');
      const key = scenario ? 'reason' : 'reflectionReason';
      const task = publicTask(taskId, scenario ? 'attempt' : 'reflect');
      const expected = code === 'custom' ? sensorText : task.reasonOptions.find(o => o.value === code).label;
      assert.equal(packet.responses[taskId][`${key}Choice`], code);
      const response = packet.responses[taskId];
      assert.equal(response[key], taskId === 'rule_evidence' ? `${expected}\n${ruleNote}` : expected);
      assert.equal(response[`${key}Preset`], code === 'custom' ? undefined : expected);
      assert.equal(response[`${key}Custom`], code === 'custom' ? sensorText : undefined);
      assert.equal(response[`${key}Note`], taskId === 'rule_evidence' ? ruleNote : undefined);
    }
    assert.equal(Object.hasOwn(packet, 'arm'), false);
    assert.equal(packet.rubric.length, 4);
    const earlierJudgment = packet.events.find(event => event.type === 'inspection_judgment_before_open');
    assert.deepEqual(earlierJudgment.inspections, opened.slice(0,1));
    assert.equal(earlierJudgment.choice, 'insufficient');
    for (const [taskId, finalChoice] of [['sensor', 'B'], ['rule_evidence', 'A']]) {
      const automatic = packet.automaticEvidence.behavior[taskId];
      assert.deepEqual(automatic.scores, changedPlan ? taskId==='sensor' ? [2,1] : [1,2] : [2,2]);
      assert.equal(automatic.inspectionJudgment.correct,true);
      assert.equal(automatic.inspectionSequence.firstCorrect,true);
      assert.equal(automatic.inspectionSequence.revised,taskId!=='sensor'||!changedPlan);
      assert.equal(automatic.inspectionSequence.secondRecord,packet.responses[taskId].inspections[1]);
      assert.equal(automatic.planExecution.relation,changedPlan?'replaced':'as_planned');
      assert.deepEqual(automatic.planExecution.opened,packet.responses[taskId].inspections);
      assert.deepEqual(automatic.planExecution.planned,packet.responses[taskId].initialReason);
      assert.deepEqual(packet.events.filter(event => event.taskId === taskId && event.type === 'update_executed').map(event => event.choice), [finalChoice]);
      assert.equal(packet.events.filter(event => event.taskId === taskId && event.type === 'observation_opened').length, 2);
    }
    assert.equal(packet.automaticEvidence.scenarioAutoScore, 12);
    assert.deepEqual(packet.automaticEvidence.scenarioBreakdown, { pause_case: [2, 2, 2], impasse_case: [2, 2, 2] });
    assert.deepEqual(packet.automaticEvidence.behavior.sensor.finalMath, { choice:'continuous', correct:false });
    assert.deepEqual(packet.automaticEvidence.behavior.rule_evidence.finalMath, { choice:'model_d', correct:true });
    const math = mathSummary(packet.responses);
    assert.equal(math.score, 4);
    assert.equal(math.maxScore, 4);
    assert.equal(math.separateFromRegulationScore, true);
    const scores = { sensor: [0, 0, 2], rule_evidence: [0, 0, 2], pause_case: [2, 2, 2], impasse_case: [2, 2, 2] };
    for (const rater of ['independent_one', 'independent_two']) {
      await api('admin/three-arm/regulation-rating', { body: { runId, rater, scores } });
    }
    const final = await api('admin/three-arm/regulation-finalize', { body: { runId, reviewer: 'adjudicator', confirmed: true, scores } });
    assert.equal(final.behaviorScore, changedPlan?10:12);
    assert.equal(final.scenarioScore, 12);
    assert.equal(final.status, 'human_frozen');
    assert.equal(final.scoringPolicy, 'planned_first_inspection_conditional_revision_human_update_r65');
    assert.deepEqual(final.sourceRaters.sort(), ['independent_one', 'independent_two']);
    // Replay both prior renderers using the frozen item content.
    const endpoint = '**/api/study/regulation';
    const saved = await state();
    for (const [phase, inspections] of [['attempt', []], ['support', ['left', 'right']], ['check', []], ['reflect', []]]) {
      const task = legacy.publicTask('sensor', phase, { inspections });
      const projection = { ...saved, status: 'active', phase, taskId: 'sensor', taskIndex: 0, task,
        instrumentVersion: legacy.version, instrument: legacy.publicInstrument(), draft: { inspections } };
      const loadLegacy = route => route.fulfill({ json: { ok: true, data: projection } });
      await page.route(endpoint, loadLegacy);
      await page.evaluate(() => window.RegulationTransferUI.open());
      assert.equal(await dialog.locator('.reg-composite-chart svg').count(), 2);
      await noSvgOverlap();
      await page.unroute(endpoint, loadLegacy);
    }
    if (viewport.width === 1440) {
      const older = require('../lib/assessments/regulation-transfer-r38');
      const phase = 'support';
      const loadSupport = route => route.fulfill({ json: { ok: true, data: {
        ...saved, status: 'active', phase, taskId: 'sensor', taskIndex: 0,
        task: { ...older.publicTask('sensor', phase), reviewQuestion: older.publicTask('sensor', 'attempt').question },
        instrument: older.publicInstrument(),
        instrumentVersion: older.version, draft: { inspections: ['left'] },
        observations: [older.facts('sensor').left],
        receipt: { id: randomUUID(), kind: 'observation', visible: false }
      } } });
      await page.route(endpoint, loadSupport);
      await page.evaluate(async () => {
        const ui = window.RegulationTransferUI;
        await ui.open();
        ui.reset();
        await new Promise(requestAnimationFrame);
      });
      await dialog.waitFor({ state: 'hidden' });
      await page.unroute(endpoint, loadSupport);
    }
    const oldTask = prior.publicTask('sensor');
    const loadPrior = route => route.fulfill({ json: { ok: true, data: { ...saved, status: 'active', phase: 'attempt',
      taskId: 'sensor', taskIndex: 0, task: oldTask, instrumentVersion: prior.version, instrument: prior.publicInstrument(), draft: { initialReason: 'A' } } } });
    await page.route(endpoint, loadPrior);
    await page.evaluate(() => window.RegulationTransferUI.open());
    assert.equal(await dialog.locator('input[type=radio][name=reg-initialReason]').count(), 3);
    assert.equal(await choice('initialReason', 'A').isChecked(), true);
    await page.unroute(endpoint, loadPrior);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
    assert.deepEqual(consoleErrors, []);
    console.log(`PASS ${arm} r65 ${viewport.width}×${viewport.height}: quotas, plan revisions, reload, evidence judgments, live previews, scoring, and geometry`);
  } finally { await context.close(); }
}

withStudyServer('jump', async server => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const arm of ['A','B','C']) await journey(browser, server, {width:1440,height:900}, arm);
    await journey(browser,server,{width:390,height:844});
  } finally { await browser.close(); }
}).catch(error => { console.error(error); process.exitCode = 1; });
