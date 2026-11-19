'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const prefs=require('../app/shared/learner-preferences');
const root=path.resolve(__dirname,'..'),out=path.join(root,'tmp/linked-review-readability-r20');
async function main(){
  fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const base={run:{id:'review-fixture',arm:'B',linkedFeedback:true,editable:false},ordinary:{answered:2,correct:1,scored:2},results:[],linked:[],phases:[]};
  let data=structuredClone(base);
  try{
    await page.route('http://review-fixture.test/**',route=>new URL(route.request().url()).pathname==='/api/study/review'
      ?route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,data})})
      :route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta charset="utf-8"><body></body></html>'}));
    await page.goto('http://review-fixture.test/');
    for(const css of ['styles.css','app/main/learner-setup.css'])await page.addStyleTag({path:path.join(root,css)});
    await page.addScriptTag({path:path.join(root,'app/shared/learner-preferences.js')});
    await page.evaluate(()=>{window.StudyEntry={arm:'B'};window.state={authToken:'synthetic',submittedQuizzes:[]};window.StudyStages={reviewWindow:()=>({allowed:true})};window.getUnit=()=>({label:'输入、输出和函数规则'});});
    await page.addScriptTag({path:path.join(root,'app/main/three-arm-study.js')});
    const phase={id:'phase1',title:'函数、坐标和图像',points:['GH-01-K01'],started:true,configuration:{revision:1,answers:prefs.defaults()},results:[],rounds:[]};
    const round={id:'round',scope:'GH-01-K01',sceneType:'simulation',initiator:'agent_ask',response:'accepted',seen:true,depth:'L2',followups:0,helpSeenAt:null,check:'none'};
    const scenarios=[
      {name:'没有正文曝光',round:{...round},text:'本阶段尚无提示正文的显示记录'},
      {name:'有正文但未检查',round:{...round,helpSeenAt:'2026-11-16T00:00:00Z'},text:'有提示正文显示记录，但尚未完成帮助后的独立检查'},
      {name:'明确跳过检查',round:{...round,helpSeenAt:'2026-11-16T00:00:00Z',check:'skipped'},text:'你选择了暂不检查；不记为答错'},
      {name:'完成检查',round:{...round,helpSeenAt:'2026-11-16T00:00:00Z',check:'correct'},text:'随后独立检查：答对'}
    ];
    for(const test of scenarios){
      data={...base,phases:[{...phase,rounds:[test.round]}]};
      await page.evaluate(async run=>{ThreeArmStudyUI.setRun(run);await ThreeArmStudyUI.openReview();},data.run);
      assert((await page.locator('#three-arm-dialog').innerText()).includes(test.text),test.name+': '+await page.locator('#three-arm-dialog').innerText());
      assert.equal(await page.locator('.study-review-guide li').count(),4);
      assert.equal(await page.locator('.study-setting-tile').count(),6);
      assert((await page.locator('.study-review-boundary').innerText()).includes('不能单独证明'));
      const sizes=await page.locator('.study-setting-tile small').first().evaluate(node=>({font:parseFloat(getComputedStyle(node).fontSize),overflow:document.querySelector('#three-arm-dialog').scrollWidth>document.querySelector('#three-arm-dialog').clientWidth+1}));
      assert(sizes.font>=14);assert(!sizes.overflow);
      if(test.name==='完成检查')await page.screenshot({path:path.join(out,'linked-review-desktop.png')});
      await page.locator('#three-arm-dialog').getByRole('button',{name:'返回学习',exact:true}).click();await page.waitForTimeout(60);
    }
    for(const arm of ['A','C']){
      data={...base,run:{...base.run,arm,linkedFeedback:false},linked:null,phases:undefined};
      await page.evaluate(async run=>{ThreeArmStudyUI.setRun(run);await ThreeArmStudyUI.openReview();},data.run);
      assert.equal(await page.locator('[data-linked-feedback]').count(),0,`${arm}组保持常规回顾`);
      await page.locator('#three-arm-dialog').getByRole('button',{name:'返回学习',exact:true}).click();await page.waitForTimeout(60);
    }
    assert.deepEqual(errors,[]);console.log('通过：关联回顾四步、缺少曝光/检查、跳过检查、A/C边界和字号。');
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
