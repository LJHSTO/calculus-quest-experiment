'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright-core'),model=require('../lib/courseware/functions-limits-r10/native-model');
const root=path.resolve(__dirname,'..'),out=path.resolve(process.env.COURSEWARE_OUTPUT||path.join(root,'output/playwright/r16-courseware'));fs.mkdirSync(out,{recursive:true});
const {grade}=require('../lib/assisted-game-evidence');
const coursePoints=require('../data/multi-scene-learning-route.json').chapters.find(c=>c.id==='V14-C1').modules.flatMap(m=>m.knowledgePoints);
const sceneBase=(process.argv.slice(2).find(arg=>/^https?:\/\//.test(arg))||process.env.STUDENT_UX_BASE_URL||'http://127.0.0.1:59526').replace(/\/$/,'');
async function main(){const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,channel:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?undefined:(process.env.PLAYWRIGHT_CHROMIUM_CHANNEL||'chrome'),headless:true});const page=await browser.newPage();const errors=[],layouts=[],actions=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{window.__events=[];window.addEventListener('openmaic:learning-evidence',e=>window.__events.push(e.detail));});
 const load=async id=>{const point=coursePoints.find(p=>id.startsWith(p.id+'-')),type=id.slice(point.id.length+1),resource=point.resourceCandidates.find(r=>r.type===type);await page.goto(sceneBase+'/resources/'+encodeURI(resource.root+'/'+resource.file));await page.locator('.r9-concept').waitFor();await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(400);if(id.endsWith('visualization3d'))await page.waitForTimeout(500);};
 const range=async(label,keys)=>{const el=page.getByRole('slider',{name:label,exact:true});await el.focus();for(const key of keys)await el.press(key);};
 try{
  for(const size of [{width:1440,height:900},{width:1366,height:768}]){await page.setViewportSize(size);for(const point of model.points)for(const type of ['simulation','mindMap','game','visualization3d']){const id=point+'-'+type;await load(id);const row=await page.evaluate(type=>{const selectors=type==='simulation'?'[data-primary-control]':type==='mindMap'?'#btn-next,#nextBtn':type==='visualization3d'?'#controls button:not([onclick])':'.screen.active button,button[onclick="checkConstruction()"]';const buttons=[...document.querySelectorAll(selectors+",.r9-actions button,.r9-actions input")].filter(n=>n.getBoundingClientRect().width>0&&!n.disabled).map(n=>{const r=n.getBoundingClientRect(),el=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {text:n.getAttribute("aria-label")||n.textContent.trim(),visible:r.top>=0&&r.bottom<=innerHeight+1&&r.left>=0&&r.right<=innerWidth+1,clear:!!el&&(el===n||n.contains(el)),rect:r.toJSON()};});return {width:innerWidth,scroll:document.documentElement.scrollWidth,buttons,concept:!!document.querySelector('.r9-concept')};},type);layouts.push({id,size,...row});if(size.width===1366&&model.tasks[id])await page.screenshot({path:path.join(out,id+'.png')});}}
  await page.setViewportSize({width:1366,height:768});await load('GH-01-K01-mindMap');await page.getByRole('button',{name:'采用这组连线',exact:true}).click();assert.match(await page.locator('.r9-feedback').innerText(),/没有输出/);for(const x of [-1,0,1])await page.getByRole('button',{name:'连接输入'+x+'与输出0',exact:true}).click();await page.getByRole('button',{name:'采用这组连线',exact:true}).click();assert.match(await page.locator('.r9-feedback').innerText(),/定义了一个函数/);actions.push('连线构造错误与共享输出修正');
  await load('GH-01-K02-mindMap');await page.getByRole('button',{name:'按草稿画实际点值',exact:true}).click();assert.match(await page.locator('.r9-feedback').innerText(),/不能/);await page.getByRole('button',{name:'保留未定义，不补点',exact:true}).click();assert.match(await page.locator('.r9-feedback').innerText(),/保留空点/);await page.getByRole('button',{name:'切换：是否另给点值',exact:true}).click();await page.getByRole('button',{name:'按草稿画实际点值',exact:true}).click();assert.match(await page.locator('.r9-feedback').innerText(),/实心点/);actions.push('定义域不扩张、空点与另行赋值');
  await load('GH-01-K03-mindMap');await page.getByRole('button',{name:'保留这个反例'}).click();assert.match(await page.locator('.r9-feedback').innerText(),/否定了/);actions.push('负数区间反例');
  const checkNearby=async type=>{await load('GH-02-K01-'+type);await range('取样离 8 的距离',['Home']);await page.getByRole('button',{name:'只改中央的读数',exact:true}).click();await page.getByRole('button',{name:'左右两侧的读数变了',exact:true}).click();assert.match(await page.locator('.r9-feedback').innerText(),/再对照/);await page.getByRole('button',{name:'中央的读数变了',exact:true}).click();assert.match(await page.locator('.r9-feedback').innerText(),/相邻输入仍按原来的规则/);actions.push(type+' 对照中央与相邻读数');};
  await checkNearby('mindMap');
  await load('GH-02-K02-mindMap');await page.locator('.sim-btn').click();await page.locator('#sim-right').fill('3');await page.locator('.sim-btn').click();assert.equal(await page.locator('.r9-records li').count(),2);actions.push('左右极限不同与相同只记观察');
  await load('GH-02-K03-mindMap');await page.getByRole('button',{name:'两侧跳跃',exact:true}).click();await page.getByRole('button',{name:'应用点值修复',exact:true}).click();assert.match(await page.locator('.r9-feedback').innerText(),/共同极限/);await page.getByRole('button',{name:'只改点值无法修复',exact:true}).click();assert.match(await page.locator('.r9-feedback').innerText(),/任何单点值/);await page.getByRole('button',{name:'连续的尖角',exact:true}).click();await page.getByRole('button',{name:'保留原函数',exact:true}).click();assert.match(await page.locator('.r9-feedback').innerText(),/无需修复/);actions.push('条件漏斗与尖角');
  await load('GH-01-K01-visualization3d');await page.waitForFunction(()=>window.R9Scene);await page.locator('#func-select').selectOption('quadratic');await range('固定输入x',['Home']);await page.getByRole('button',{name:'保留这条映射'}).click();await range('固定输入x',['End']);await page.getByRole('button',{name:'保留这条映射'}).click();assert.equal(await page.locator('.r9-records li').count(),2);assert.match(await page.locator('.r9-records').innerText(),/输出9/);await page.locator('#func-select').selectOption('sqrt');await range('固定输入x',['Home']);await page.getByRole('button',{name:'保留这条映射'}).click();assert.match(await page.locator('.r9-feedback').innerText(),/定义域/);actions.push('映射同值对照与定义域边界');
  await load('GH-01-K02-visualization3d');await page.waitForFunction(()=>window.R9Scene);await page.locator('#func-select').selectOption('linear');await page.locator('#r7-input-x').fill('3');await page.locator('#r7-create-pillar').click();await page.getByRole('button',{name:'收集刚生成的立柱'}).click();assert.match(await page.locator('.r9-feedback').innerText(),/不在目标/);await page.locator('#r7-input-x').fill('-3');await page.locator('#r7-create-pillar').click();await page.getByRole('button',{name:'收集刚生成的立柱'}).click();assert.match(await page.locator('.r9-feedback').innerText(),/下方/);actions.push('原生立柱正负坐标');
  await load('GH-01-K03-visualization3d');await page.waitForFunction(()=>window.R7SceneContext);await range('截面第一个输入',['Home',...Array(10).fill('ArrowRight')]);await range('截面第二个输入',['Home',...Array(40).fill('ArrowRight')]);await page.getByRole('button',{name:'保留这对截面证据'}).click();assert.match(await page.locator('.r9-feedback').innerText(),/反驳/);actions.push('可读截面反例');
  await checkNearby('visualization3d');
  await load('GH-02-K02-visualization3d');await page.locator('#preset-top').click();await page.getByRole('button',{name:'保留当前投影观察'}).click();await page.locator('#preset-side').click();await page.getByRole('button',{name:'保留当前投影观察'}).click();assert.equal(await page.locator('.r9-records li').count(),2);actions.push('俯视侧视有意义对照');
  await load('GH-02-K03-visualization3d');await page.waitForFunction(()=>window.R9Scene);await page.getByRole('button',{name:'保留点值与附近趋势'}).click();await page.locator('#toggle-gap').click();await page.getByRole('button',{name:'保留点值与附近趋势'}).click();assert.equal(await page.locator('.r9-records li').count(),2);assert.match(await page.locator('.r9-records').innerText(),/点值3/);actions.push('改变点值保留附近轨道');
  async function gradedGame(point){
   const results=await page.evaluate(()=>__events.filter(event=>event.event_type==='challenge_result'));
   assert.deepEqual(results.map(result=>grade(result,point)),[false,true],point+' server recheck');
   assert(results.every(result=>result.scene_type==='game'&&result.event_id&&result.attempt_id&&result.independent===false));
   actions.push(point+' 游戏错答与正确提交均可服务端复核');
  }
  async function openGame(point,start){
   await load(point+'-game');
   const begin=page.getByRole('button',{name:start,exact:true});
   if(await begin.isVisible())await begin.click();
  }
  await openGame('GH-01-K02','开始审核');
  for(const [i,value] of [4,5,-1,-3].entries()){
   await page.locator(`#calc-${i}`).fill(String(value));
   await page.locator([0,2,3].includes(i)?`#on-${i}`:`#on-${i} + button`).click();
  }
  await page.getByRole('button',{name:'提交审核'}).click();await page.locator('#calc-0').fill('3');
  await page.getByRole('button',{name:'提交审核'}).click();await gradedGame('GH-01-K02');
  await openGame('GH-02-K01','开始挑战');
  await page.locator('.candidate-btn').getByText('0.1',{exact:true}).click();await page.locator('#pred-yes').click();await page.locator('#submit-point-btn').click();
  await page.locator('.candidate-btn').getByText('0.001',{exact:true}).click();await page.locator('#pred-yes').click();await page.locator('#submit-point-btn').click();
  await gradedGame('GH-02-K01');
  await openGame('GH-02-K02','开始诊断');
  await page.locator('#pred-left').fill('2');await page.locator('#pred-right').fill('3');await page.getByRole('button',{name:'提交预测'}).click();
  await page.getByRole('button',{name:'进入诊断'}).click();await page.locator('#step3 .option').first().click();
  await gradedGame('GH-02-K02');
  const bad=layouts.filter(r=>r.scroll>r.width+1||!r.concept||!r.buttons.length||r.buttons.some(b=>!b.visible||!b.clear));fs.writeFileSync(path.join(out,'浏览器验收.json'),JSON.stringify({at:new Date().toISOString(),version:model.courseVersion,layouts,actions,errors,bad},null,2));console.log(JSON.stringify({scenesAndSizes:layouts.length,actions,bad:bad.map(r=>({id:r.id,size:r.size,overflow:r.scroll>r.width,buttons:r.buttons.filter(b=>!b.visible||!b.clear).map(b=>b.text)})),errors}));assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
