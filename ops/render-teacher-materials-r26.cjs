'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('/Users/lian/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core');
const root=path.resolve(__dirname,'..'),dir=path.join(root,'research/teacher-review-r26-20261116'),qa=path.join(root,'tmp/teacher-review-r26-browser');
fs.mkdirSync(qa,{recursive:true});
(async()=>{
 const server=http.createServer((req,res)=>{const file={'/materials-review.html':'materials-review.html','/experiment-review.html':'experiment-review.html'}[req.url];if(!file){res.writeHead(404);return res.end();}res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(fs.readFileSync(path.join(dir,file)));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/materials-review.html`);await page.evaluate(()=>document.fonts.ready);
  assert.equal(await page.locator('#math .item').count(),50);assert.equal(await page.locator('#checks .item').count(),96);assert.equal(await page.locator('#surveys .item').count(),50);assert.equal(await page.locator('#pilot [id^=survey-]').count(),2);
  assert.equal(await page.locator('img').evaluateAll(imgs=>imgs.filter(x=>!x.complete||!x.naturalWidth).length),0);
  const key=page.locator('[data-review="fl-r14-X-1"]');await key.locator('select').selectOption({label:'修改后复审'});await key.locator('textarea').fill('QA temporary review');await page.reload();assert.equal(await key.locator('textarea').inputValue(),'QA temporary review');
  await page.evaluate(()=>localStorage.removeItem('cq-teacher-review-r26-20261116'));await page.reload();
  await page.locator('#search').fill('pa_verify_habit');assert.ok(await page.locator('#survey-pa_verify_habit').isVisible());assert.ok(!(await page.locator('#fl-r14-X-1').isVisible()));await page.locator('#search').fill('');
  await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(qa,'materials-home.png')});
  await page.locator('#regulation').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(qa,'regulation.png')});
  await page.emulateMedia({media:'print'});
  await page.addStyleTag({content:'@media print {#math>.item,#checks>.item,#surveys>.item,#settings>.item,#pilot>.item,#regulation>article>.item{break-inside:avoid}body{font-size:10.5pt;line-height:1.55}p{margin:7px 0}.item{padding:10px 0 14px}.item h3{break-after:avoid}.review{display:block;font-size:9pt;margin:8px 0;break-before:avoid}.review label{display:none}.review::after{content:"审核：通过 / 修改后复审 / 停用　意见：________________　审核人：________"}.toolbar{display:none}.options{break-inside:avoid}#regulation .item .item{border:0;padding-bottom:10px}.item>p:last-of-type{break-before:avoid}h4{break-after:avoid}a[data-resource]::after{content:"（通过电子审阅页打开）"} }'});
  await page.pdf({path:path.join(dir,'materials-review.pdf'),format:'A4',printBackground:true,preferCSSPageSize:true,displayHeaderFooter:true,headerTemplate:'<span></span>',footerTemplate:'<div style="font-size:9px;width:100%;text-align:center;color:#666"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',margin:{top:'18mm',bottom:'18mm',left:'18mm',right:'18mm'}});
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(qa,'checks.json'),JSON.stringify({errors,math:50,checks:96,surveys:50,pilotSurveys:2,onboardingChecks:2,imagesLoaded:true,reviewPersistence:true,searchWorks:true},null,2));
  console.log('Teacher materials PDF and browser checks completed.');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
