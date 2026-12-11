'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function main() {
  const root = path.resolve(__dirname, '..');
  const rehearsal = path.join(root, 'data', 'rehearsal');
  fs.mkdirSync(rehearsal, { recursive: true });
  const scratch = fs.mkdtempSync(path.join(rehearsal, 'temp-analytics-outbox-'));
  const adminToken = crypto.randomUUID();
  const port = await new Promise(resolve => {
    const socket = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = socket.address();
      socket.close(() => resolve(port));
    });
  });
  const base = `http://127.0.0.1:${port}/calculus_quest/`;
  const server = spawn(process.execPath, ['server.js', String(port)], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      BASE_PATH: '/calculus_quest',
      LOCAL_REVIEW_MODE: 'true',
      TEAM_TEST_CHANNEL: '',
      DB_PATH: path.join(scratch, 'test.db'),
      ADMIN_TOKEN: adminToken,
      LLM_PROVIDER: 'mock',
      MAIN_LEARNING_PROTOCOL_FILE: '',
      RATE_LIMIT_MAX: '5000'
    },
    stdio: 'ignore'
  });
  let browser;
  try {
    for (let index = 0; index < 80; index += 1) {
      if (await fetch(base + 'api/health').then(response => response.ok, () => false)) break;
      assert.equal(server.exitCode, null);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    browser = await chromium.launch({ channel: 'chrome' });
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(base + '?study=B');
    await page.waitForFunction(() => isSignedIn() && ThreeArmStudyUI.run?.id);
    const runId = await page.evaluate(() => ThreeArmStudyUI.run.id);
    const marker = `outbox-${crypto.randomUUID()}`;
    let offline = true;
    let droppedReceipt = false;
    const sent = [];
    await context.route('**/api/learning/events', async route => {
      const request = route.request();
      const events = request.postDataJSON()?.events?.filter(entry => (
        entry.payload?.data?.auditMarker === marker || entry.payload?.auditMarker === marker
      )) || [];
      if (!events.length) return route.continue();
      assert.equal(request.headers()['x-study-arm'], 'B');
      assert.equal(request.headers()['x-study-run'], runId);
      sent.push({ batchSize: request.postDataJSON().events.length, ids: events.map(event => event.eventId) });
      if (offline) return route.abort();
      if (!droppedReceipt) {
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        droppedReceipt = true;
        return route.abort();
      }
      return route.continue();
    });
    await page.evaluate(marker => {
      for (let index = 0; index < 125; index += 1) {
        trackInteraction('parameter_commit', {
          source: 'iframe',
          auditMarker: marker,
          index,
          unitId: 'GH-01-K01',
          sceneType: 'mindMap',
          resourceTitle: 'Synthetic task'
        });
      }
      void trackLearningEvent('study_review_episode_selected', { auditMarker: marker }, false);
      analyticsFlushBeforeUnload();
    }, marker);
    await page.waitForFunction(marker => Object.entries(localStorage).filter(([key, value]) => (
      key.startsWith('cq-analytics-outbox-v1:') && value.includes(marker)
    )).length === 126, marker);
    assert(sent.length > 0);
    assert.equal(await page.evaluate(marker => Object.entries(localStorage).some(([key, value]) => (
      key.startsWith('cq-analytics-outbox-v1:') && value.includes(marker) && value.includes(state.authToken)
    )), marker), false);

    // A different run in the same browser must never take ownership of B's pending rows.
    const other = await context.newPage();
    await other.goto(base + '?study=C');
    await other.waitForFunction(() => isSignedIn() && ThreeArmStudyUI.run?.id);
    assert.notEqual(await other.evaluate(() => ThreeArmStudyUI.run.id), runId);
    const beforeOtherFlush = sent.length;
    await other.evaluate(() => analyticsFlushUntilSettled(1500));
    assert.equal(sent.length, beforeOtherFlush);
    await other.close();

    offline = false;
    await page.reload();
    await page.waitForFunction(runId => ThreeArmStudyUI.run?.id === runId && analyticsParticipantSessionActive, runId);
    assert.equal(await page.evaluate(() => analyticsFlushUntilSettled(20000)), true);
    assert(droppedReceipt);
    assert(sent.every(batch => batch.batchSize <= 50));
    const remaining = await page.evaluate(marker => Object.entries(localStorage).filter(([key, value]) => (
      key.startsWith('cq-analytics-outbox-v1:') && value.includes(marker)
    )).map(([key]) => key), marker);
    assert.equal(remaining.length, 0, JSON.stringify({
      storageKey: remaining[0],
      scope: await page.evaluate(() => analyticsDeliveryScope()),
      batchSizes: sent.map(batch => batch.batchSize)
    }));

    const response = await fetch(base + 'api/admin/research/selected-participants', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ userIds: [runId] })
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    const rows = result.data.tables.events.filter(row => row.payload.includes(marker));
    assert.equal(rows.length, 126, 'all events arrive once after replay and a lost receipt');
    assert(rows.every(row => row.user_id === runId));
    const interactions = rows.filter(row => row.type === 'interaction').map(row => JSON.parse(row.payload));
    assert.equal(interactions.length, 125);
    assert.equal(new Set(interactions.map(event => event.data.index)).size, 125);
    assert(interactions.every(event => event.unitId === 'GH-01-K01' && event.sceneType === 'mindMap'
      && event.resourceTitle === 'Synthetic task'));
    assert(rows.some(row => row.type === 'study_review_episode_selected'));
    console.log('通过：126 条操作跨刷新恢复、退出请求保留轮次、丢回执幂等、其他轮次隔离、场景归属正确');
  } finally {
    await browser?.close();
    if (server.exitCode === null) {
      const stopped = new Promise(resolve => server.once('exit', resolve));
      server.kill();
      await stopped;
    }
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
