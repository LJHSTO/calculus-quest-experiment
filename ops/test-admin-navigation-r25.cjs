'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
(async () => {
  const base = process.env.STUDENT_UX_BASE_URL;
  if (!base || !process.env.SYNTHETIC_STUDY_DIR) throw Error('Use ops/run-isolated-study-test.cjs');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage(), errors = [], requests = [];
    let explicitExport = false, exportRequests = 0;
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (request.url().includes('/api/admin/three-arm')) requests.push(new URL(request.url()).pathname); });
    await page.route('**/api/admin/three-arm/export', async route => {
      exportRequests++;
      if (!explicitExport) return route.abort(); // Simulate an unavailable huge download.
      return route.fulfill({ json: { ok: true, data: { synthetic: true } } });
    });
    await page.goto(base + '/three-arm-admin.html');
    for (const [button, title] of [
      ['研究指标与缺失分析', '研究指标与缺失分析'],
      ['数学简答盲评与终评分', '数学简答盲评与终评分'],
      ['当天情境题盲评与终评分', '当天情境题盲评与终评分'],
      ['学生交互证据回放', '学生交互证据回放'],
      ['查看介入与静默回放', '介入与静默回放'],
      ['打开匿名调节迁移评分', '调节迁移盲法评分'],
      ['复核并冻结调节终评分', '复核并冻结调节终评分'],
      ['数据核查与逐表导出', '数据核查与逐表导出']
    ]) {
      await page.getByRole('button', { name: button, exact: true }).click();
      await page.getByRole('heading', { name: title, exact: true }).waitFor();
      if (button === '研究指标与缺失分析') await page.getByText('当前筛选：0 位分配参与者', { exact: false }).waitFor();
      assert.equal(exportRequests, 0, button + ' must not depend on full export');
      await page.getByRole('button', { name: '返回管理', exact: true }).click();
    }
    assert(requests.some(path => path.endsWith('/catalog')));
    assert(requests.some(path => path.endsWith('/analysis')));
    assert(requests.some(path => path.endsWith('/regulation-export')));
    assert(requests.some(path => path.endsWith('/data-summary')));
    explicitExport = true;
    await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '导出三组完整研究记录', exact: true }).click()]);
    assert.equal(exportRequests, 1, 'full export remains an explicit download');
    const catalog = await (await fetch(base + '/api/admin/three-arm/catalog')).json();
    assert.deepEqual(Object.keys(catalog.data.protocol), ['id', 'fingerprint']);
    const table = await fetch(base + '/api/admin/three-arm/data-table?mode=formal&fingerprint=' + encodeURIComponent(catalog.data.protocol.fingerprint) + '&table=events');
    assert.equal(table.status, 200); assert.deepEqual((await table.json()).data, []);
    assert.equal((await fetch(base + '/api/admin/three-arm/catalog', { headers: { Origin: 'https://other.example' } })).status, 403);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ passed: true, navigationScreens: 8, automaticFullExports: 0, explicitFullExports: 1, pageErrors: errors.length }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
