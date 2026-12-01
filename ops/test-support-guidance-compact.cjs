'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright-core');
const activities=require('../lib/support-activity');
const tools=require('../lib/agent-assistance-actions');
const scope='GH-01-K01',sceneType='game';
const descriptor=level=>activities.create({scope,sceneType,plan:{primaryGoal:'cognitive',knowledgeScaffoldLevel:level}});

(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,channel:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?undefined:(process.env.PLAYWRIGHT_CHROMIUM_CHANNEL||'chrome')});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.setContent('<html lang="zh-CN"><meta charset="utf-8"><div id="learn-view"><div id="support" style="margin:12px;max-width:460px"></div></div></html>');
    await page.addScriptTag({path:path.resolve(__dirname,'../app/main/support-cycle.js')});
    await page.addStyleTag({path:path.resolve(__dirname,'../app/main/learning-workspace.css')});
    await page.evaluate(()=>{
      window.commands=[];
      window.KnowledgeAssistant={refreshSupportSurface(){if(window.fixture)document.querySelector('#support').replaceChildren(SupportCycleUI.render(window.fixture));},supportCycleRequest(command){commands.push(command);return Promise.resolve();}};
      window.drawCycle=next=>{window.fixture=next;KnowledgeAssistant.refreshSupportSurface();};
      window.drawDirect=(a,state)=>{const node=SupportCycleUI.renderActivity(a,state,command=>commands.push(command));document.querySelector('#support').replaceChildren(...(node?[node]:[]));};
    });
    const step=descriptor('L3');assert.equal(step.presentation,'read_only');assert.ok(step.items.every(i=>i.label!==i.body));
    const cycle=(activity,message,nextStep,format='plain')=>({ownerKey:'synthetic',generation:1,scopeKey:scope,sceneType,unitType:'knowledge',signedIn:true,active:true,locked:false,taskReady:true,researchControls:{enabled:true},view:{format},supportCycle:{id:'cycle-'+format,scope,sceneType,status:'offered',rounds:1,profile:{supportFollowups:1},plan:{primaryGoal:'cognitive',knowledgeScaffoldLevel:activity.level},content:{message,nextStep,activity},assistanceActions:tools.list(scope)}});
    const duplicateMessage=step.items.map(i=>i.body).join(' ');
    await page.evaluate(next=>drawCycle(next),cycle(step,duplicateMessage,step.items[1].body));
    assert.equal(await page.locator('.support-activity').count(),0,'steps already present in the main message do not render again');
    assert.equal(await page.locator('.support-concrete-next-step').count(),0,'next step already present in main message is not repeated');
    await page.evaluate(next=>drawCycle(next),cycle(step,'先观察甲和乙。','比较两个输出。'));
    assert.equal(await page.locator('.support-activity[data-presentation=read_only] li').count(),2);
    assert.equal(await page.locator('.support-activity button').count(),0);
    assert.equal(await page.locator('details:has(> .support-activity)').count(),0,'read-only steps visible directly in help');
    assert.equal(await page.getByRole('button',{name:'先看文字说明',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'还没弄懂，再讲一步',exact:true}).count(),1,'D6 remains available');
    assert.equal(await page.getByRole('button',{name:'独立检验',exact:true}).count(),1);
    assert.equal(await page.evaluate(()=>commands.length),0,'rendering/reading instructions does not synthesize activity events');

    await page.evaluate(next=>drawCycle(next),cycle(step,'先看甲。再看乙。','比较输出。','steps'));
    assert.equal(await page.locator('.support-activity').count(),0);
    await page.getByRole('button',{name:'继续阅读',exact:true}).click();
    assert.equal(await page.locator('.support-activity li').count(),2,'D4 step-by-step content preserved');
    await page.evaluate(next=>drawCycle(next),cycle(step,'先读题目。','比较输出。','disclosure'));
    assert.equal(await page.locator('.support-activity').isVisible(),false);
    await page.getByText('查看这条帮助',{exact:true}).click();
    assert.equal(await page.locator('.support-activity').isVisible(),true,'D4 disclosure preserved');

    for(const level of ['L1','L2','L4']){
      await page.evaluate(next=>drawCycle(next),cycle(descriptor(level),'当前层级中的文字提示。','接着核对这一处。'));
      assert.equal(await page.locator('.support-activity').count(),0,`${level}: do not add duplicate generic procedural depth`);
    }
    const coreHint=activities.create({scope,sceneType:'core',plan:{primaryGoal:'cognitive',knowledgeScaffoldLevel:'L2'}});
    await page.evaluate(next=>drawCycle(next),cycle(coreHint,'用同一个输入核对两条规则。',''));
    assert.equal(await page.locator('.support-activity').count(),0,'a short hint beside the core task omits the generic question menu');
    const legacy={...step,version:'support-activity-r10-v1',items:step.items.map(i=>({...i,label:'1. '+i.body}))};
    await page.evaluate(a=>drawDirect(a,{activityId:a.id,viewed:['step0'],selected:'step0',skipped:true}),legacy);
    assert.equal(await page.locator('.support-activity li').count(),2,'legacy step descriptors remain readable');
    assert.equal(await page.locator('.support-activity button').count(),0);

    const range=activities.create({scope:'GH-02-K01',plan:{primaryGoal:'cognitive',knowledgeScaffoldLevel:'L5'}});
    await page.evaluate(a=>drawDirect(a,{activityId:a.id,delta:.2,viewed:[],checked:[],skipped:true}),range);
    const slider=page.getByRole('slider',{name:'帮助例子的输入范围半径'});
    assert.equal(await slider.inputValue(),'0.2');
    await slider.press('Home');
    const rangeCommand=await page.evaluate(()=>commands.at(-1));
    assert.deepEqual(rangeCommand,{activityId:range.id,operation:'range',value:.01});
    assert.equal(activities.apply(range,{activityId:range.id,delta:.2,viewed:[],checked:[],skipped:true},rangeCommand).state.skipped,false);
    const cases=activities.create({scope:'GH-01-K03',plan:{primaryGoal:'cognitive',knowledgeScaffoldLevel:'L5'}});
    await page.evaluate(a=>drawDirect(a,null),cases);await page.locator('.support-activity-options button').first().click();
    assert.equal((await page.evaluate(()=>commands.at(-1))).operation,'select');
    const checklist=activities.create({scope:'GH-02-K03',plan:{primaryGoal:'cognitive',knowledgeScaffoldLevel:'L5'}});
    await page.evaluate(a=>drawDirect(a,null),checklist);await page.locator('.support-activity-options button').first().click();
    assert.equal((await page.evaluate(()=>commands.at(-1))).operation,'toggle');
    await page.evaluate(next=>drawCycle(next),cycle(step,'先读题目。','比较输出。'));
    if(await page.locator('.support-optional-tools').count()){
      await page.getByText('更多学习辅助',{exact:true}).click();
      await page.locator('.support-assistance-tool summary').first().click();
      const count=await page.evaluate(()=>commands.length);
      await page.getByRole('button',{name:'允许这一次',exact:true}).first().click();
      assert.equal((await page.evaluate(()=>commands.at(-1))).action,'tool');
      assert.equal((await page.evaluate(()=>commands.at(-1))).operation,'authorize');
      assert.equal(await page.evaluate(()=>commands.length),count+1,'D5 needs explicit authorization');
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.deepEqual(errors,[]);
    console.log('Compact support guidance: static deduplication, all D3 depths, D4 reading, legacy data, L5 range/cases/checklist, D5 authorization, D6/check and 390px viewport passed');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
