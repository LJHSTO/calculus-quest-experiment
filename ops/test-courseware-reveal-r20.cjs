'use strict';
// Exercise the real loading order: the lecture is visible while interactive
// courseware preloads in a hidden iframe, then the learner opens that tab.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const {spawn} = require('node:child_process');
const {chromium} = require('playwright-core');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'tmp/courseware-reveal-r20');
const points = require('../data/multi-scene-learning-route.json').chapters.find(c => c.id === 'V14-C1').modules.flatMap(m => m.knowledgePoints || []);

async function main() {
  fs.mkdirSync(out, {recursive:true});
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const server = spawn(process.execPath, ['server.js', String(port)], {cwd:root, stdio:'ignore', env:{...process.env,
    NODE_ENV:'test', HOST:'127.0.0.1', BASE_PATH:'', DB_PATH:path.join(out, `synthetic-${Date.now()}.db`),
    LLM_PROVIDER:'mock', GRADING_LLM_PROVIDER:'mock', PROACTIVE_POLICY_MODE:'off'}});
  const base = `http://127.0.0.1:${port}`, records = [], errors = [];
  let browser;
  try {
    let ready = false;
    for(let attempt=0; attempt<200; attempt++) {
      try { ready = (await fetch(base+'/api/health')).ok; } catch {}
      if(ready || server.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve,100));
    }
    assert(ready, '隔离服务未启动');
    browser = await chromium.launch({channel:'chrome', headless:true});
    const page = await browser.newPage({viewport:{width:1513,height:688}});
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.setContent('<style>html,body{margin:0;height:100%;overflow:hidden}iframe{width:100%;height:100%;border:0}</style><iframe sandbox="allow-scripts allow-forms allow-pointer-lock"></iframe>');
    for(const point of points) for(const resource of point.resourceCandidates.filter(c => ['simulation','mindMap'].includes(c.type))) {
      await page.setViewportSize({width:1513,height:688});
      const source = base+'/resources/'+resource.root+'/'+resource.file;
      await page.locator('iframe').evaluate((frame,url) => {frame.style.display='none';frame.src=url;},source);
      const frame = await (await page.locator('iframe').elementHandle()).contentFrame();
      await frame.waitForFunction(id => document.body?.dataset.activityPoint === id, point.id);
      await page.waitForTimeout(650);
      await page.locator('iframe').evaluate(frame => frame.style.display='block');
      for(const width of [1513,390,1000,1513]) {
        await page.setViewportSize({width,height:688});
        await page.waitForTimeout(900);
        const measure = await frame.evaluate(() => {
          const graphic = document.querySelector('.r8-graphic'), figure = graphic?.closest('.r8-figure');
          const bounds = node => {const r=node.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
          let visible = graphic?.getBoundingClientRect();
          if(!visible) return {missing:true};
          let top=visible.top, bottom=visible.bottom, left=visible.left, right=visible.right;
          for(let node=graphic.parentElement;node;node=node.parentElement) {
            const style=getComputedStyle(node), rect=node.getBoundingClientRect();
            if(/hidden|clip|auto|scroll/.test(style.overflowY)){top=Math.max(top,rect.top);bottom=Math.min(bottom,rect.bottom);}
            if(/hidden|clip|auto|scroll/.test(style.overflowX)){left=Math.max(left,rect.left);right=Math.min(right,rect.right);}
          }
          return {figure:bounds(figure),graphic:bounds(graphic),visibleWidth:right-left,visibleHeight:bottom-top,
            horizontalOverflow:document.documentElement.scrollWidth>innerWidth+2};
        });
        records.push({point:point.id,type:resource.type,width,...measure});
        assert(!measure.missing, `${point.id}/${resource.type}: 缺少图形`);
        assert(measure.visibleWidth >= 180 && measure.visibleHeight >= 200,
          `${point.id}/${resource.type}/${width}: 图形被祖先裁切 ${JSON.stringify(measure)}`);
        assert(!measure.horizontalOverflow, `${point.id}/${resource.type}/${width}: 横向溢出`);
        if(point.id==='GH-01-K01' && resource.type==='simulation') await page.screenshot({path:path.join(out,`输入输出-${width}.png`)});
      }
    }
    assert.deepEqual(errors,[]);
    console.log(`通过：${records.length} 个隐藏预加载、展开和跨尺寸场景，图形未裁切。`);
  } finally {
    fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({records,errors},null,2));
    await browser?.close();
    if(server.exitCode===null){const ended=new Promise(resolve=>server.once('exit',resolve));server.kill();await ended;}
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
