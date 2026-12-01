'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');
const catalog = require('../lib/agent-assistance-actions');

async function main() {
  const point = 'GH-01-K01';
  const descriptors = catalog.list(point);
  assert.equal(descriptors.length, 2);
  assert(!JSON.stringify(descriptors).includes('result'));
  assert.deepEqual(catalog.list('V14-C1-pre'), []);
  assert.throws(() => catalog.execute('GH-01-K01', 'not-a-tool'));
  const result = catalog.execute(point, 'calculate-example');
  assert.deepEqual(result.table.rows, [['−4', '16'], ['4', '16']]);

  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const p=await browser.newPage({viewport:{width:1440,height:900}});
    await p.route('http://agent-authorization.test/**',route=>route.fulfill({
      contentType:'text/html',
      body:'<!doctype html><html lang="zh-CN"><body><div id="learn-view"><main id="task-container" class="task-support-panel"><div class="task-support-content"></div></main><aside id="sidebar-container" class="learning-support-surface" hidden></aside></div></body></html>'
    }));
    await p.goto('http://agent-authorization.test/');
    await p.addStyleTag({path:path.resolve('app/main/proactive-hud.css')});
    await p.addScriptTag({path:path.resolve('app/main/support-cycle.js')});
    await p.evaluate(({point,descriptors,result})=>{
      const c={id:'cycle-test',scope:point,status:'offered',rounds:1,content:{message:'比较两个输入的输出。',nextStep:'先选择一个输入。'},assistanceActions:descriptors,toolActions:[],profile:{supportFollowups:0}};
      window.receipts=[];
      window.knowledgeSceneDisplayLabel=t=>t;
      window.cycleFixture={ownerKey:'synthetic',signedIn:true,active:true,scopeKey:point,unitId:point,unitType:'knowledge',sceneType:'core',taskReady:true,locked:false,view:{placement:'inline',format:'plain'},researchControls:{enabled:true},supportCycle:c};
      window.mount=()=>{
        const inline=cycleFixture.view.placement==='inline';
        document.querySelector('#task-container').hidden=!inline;
        document.querySelector('#sidebar-container').hidden=inline;
        const container=document.querySelector(inline?'#task-container .task-support-content':'#sidebar-container');
        container.replaceChildren(SupportCycleUI.render(cycleFixture));
      };
      window.KnowledgeAssistant={
        refreshSupportSurface:()=>mount(),
        supportCycleRequest:async command=>{
          receipts.push(command);
          assertTool(command);
          const status={authorize:'authorized',decline:'declined',undo:'undone'}[command.operation];
          const receipt={toolId:command.toolId,round:c.rounds,status};
          if(status==='authorized')receipt.result=result;
          c.toolActions=[...c.toolActions.filter(r=>r.toolId!==receipt.toolId),receipt];
          return {cycles:[c]};
        }
      };
      function assertTool(command) {
        if(command.action!=='tool'||command.id!==c.id||command.round!==c.rounds)throw Error('Wrong authorization context');
      }
      mount();
    },{point,descriptors,result});
    let tool=p.locator('.support-assistance-tool').first();
    assert.equal(await p.locator('.support-assistance-result').count(),0);
    await tool.getByText('帮我计算一个例子',{exact:true}).click();
    assert.equal(await p.locator('.support-assistance-result').count(),0);
    assert.deepEqual(await p.evaluate(()=>receipts),[]);
    await tool.getByRole('button',{name:'先自己试',exact:true}).click();
    assert.equal(await p.locator('.support-assistance-result').count(),0);
    assert.equal(await p.evaluate(()=>receipts.at(-1).operation),'decline');
    await tool.getByRole('button',{name:'允许这一次',exact:true}).click();
    await p.locator('.support-assistance-result table').waitFor();
    assert.equal(await p.evaluate(()=>receipts.at(-1).operation),'authorize');
    assert.equal(await p.locator('.support-assistance-result tbody tr').count(),2);
    await tool.getByRole('button',{name:'收起本次演示结果'}).click();
    assert.equal(await p.locator('.support-assistance-result').count(),0);
    assert.equal(await p.evaluate(()=>receipts.at(-1).operation),'undo');

    await p.evaluate(()=>{cycleFixture.view.placement='sidebar';mount();});
    tool=p.locator('#sidebar-container .support-assistance-tool').first();
    if(!await tool.evaluate(n=>n.open))await tool.locator('summary').click();
    await tool.getByRole('button',{name:'允许这一次',exact:true}).click();
    assert(await p.locator('#sidebar-container .support-assistance-result').first().isVisible());
    await p.setViewportSize({width:390,height:840});
    const layout=await p.locator('#sidebar-container').evaluate(n=>({width:n.clientWidth,scroll:n.scrollWidth}));
    assert(layout.scroll<=layout.width+1,'Narrow sidebar must not overflow horizontally');
    await p.evaluate(()=>{cycleFixture.check={id:'measure'};mount();});
    assert.equal(await p.locator('#sidebar-container .support-assistance-result').count(),0);
    assert.equal(await p.locator('#sidebar-container .support-assistance-actions').count(),0);
    console.log('PASS explicit per-round authorization, decline, undo, inline/sidebar placement, narrow screen and independent check guard.');
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
