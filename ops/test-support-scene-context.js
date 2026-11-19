'use strict';
const assert=require('node:assert/strict'),goals=require('../lib/support-goals');
const route=require('../data/multi-scene-learning-route.json').chapters.find(c=>c.id==='V14-C1');
let count=0;
for(const p of route.modules.flatMap(m=>m.knowledgePoints))for(const resource of p.resourceCandidates){
 const input={scope:p.id,sceneType:resource.type,need:{need:'concept',note:''},plan:{primaryGoal:'cognitive',strategy:'concept_hint',dose:'brief',knowledgeScaffoldLevel:'L2'}};
 const prompt=goals.promptFor(input),data=JSON.parse(prompt.user);
 assert.equal(data.scene.activity.title,resource.title);assert.equal(data.scene.activity.description,resource.description);
 assert.equal(Object.hasOwn(data.lesson,'context'),false,'概念帮助不混入其他生活背景');
 assert.equal(data.scene.type,resource.type);assert.match(prompt.system,/必须使用这个活动的目标、控件与对象/);
 assert.equal(data.scene.activity.lesson,undefined,'场景提示不夹入其他活动的完整例题');
 assert.equal(data.lesson.nextStepPrompt,undefined,'活动不继承通用边界提示');
 const guide=require('../lib/courseware/scene-support-guidance')(p.id,resource.type);
 assert.equal(guide.steps.length,2);assert.ok(guide.focus.length>12);
 for(const level of ['L3','L4']){
  const result=goals.fallbackFor({...input,plan:{...input.plan,knowledgeScaffoldLevel:level}});
  assert.equal(result.nextStep,guide.focus);
  assert.equal(result.message,level==='L3'?guide.steps.map((s,i)=>`${i+1}. ${s}`).join(' '):guide.focus);
  const activity=require('../lib/support-activity').create({...input,plan:{...input.plan,knowledgeScaffoldLevel:level}});
  assert.deepEqual(activity.items.map(i=>i.body),guide.steps,'直接提示与接受邀请后的操作内容都绑定当前场景');
  assert.ok(activity.id.endsWith(':'+resource.type),'操作状态不能跨课件场景复用');
 }
 if(resource.type==='game'){
  assert.equal(data.lesson.fact,resource.teachingContext.fact);assert.equal(data.scene.activity.controls,resource.teachingContext.controls);
  const fallback=goals.fallbackFor(input);assert.equal(fallback.nextStep,guide.focus);if(p.id==='GH-01-K01')assert.match(fallback.message,/旧样本/);else assert.ok(fallback.message.includes(resource.teachingContext.fact));
  const example=goals.fallbackFor({...input,plan:{...input.plan,knowledgeScaffoldLevel:'L5'}});assert.equal(example.message,resource.teachingContext.example);
  if(['GH-01-K01','GH-02-K01'].includes(p.id))assert.doesNotMatch(fallback.message+fallback.nextStep,/沿每条线|连出了几个/);
 }count++;
}
const motivation=JSON.parse(goals.promptFor({scope:'GH-01-K01',sceneType:'game',need:{need:'value'},plan:{primaryGoal:'motivational',strategy:'value_connection',dose:'brief'}}).user);
assert.ok(motivation.lesson.context,'价值联系仍可使用生活背景');
console.log(`通过：${count}个当前活动准确进入提示词，概念帮助与生活价值联系分开。`);
const assistant=require('../lib/learning-assistant'),index=assistant.buildCourseContextIndex(require('../data/multi-scene-learning-route.json'));
let scaffoldCases=0;
for(const p of route.modules.flatMap(m=>m.knowledgePoints))for(const level of ['L1','L2','L3','L4','L5']){
 const resolved=assistant.resolveAssistantContext({index,chapterId:route.id,unitId:p.id+'-formative',quizSubmitted:true,contextRef:{kind:'quiz',scope:'quiz'}});
 const supportContext={phase:'accepted_pending_response',scaffoldLevel:level,preferences:{maximumLevel:'L5',dose:'brief',format:'steps'},confirmedNeed:null,availableActions:['return_to_courseware','continue_conversation']};
 const prompt=assistant.buildAssistantPrompt({resolved,question:'请核对我的理解',quizSubmitted:true,supportContext,learningMemory:{source:'synthetic',records:[]}});
 const data=JSON.parse(prompt.user.slice(prompt.user.indexOf('{')));
 assert.deepEqual(data.supportContext,supportContext);assert.match(prompt.system,/不是能力或人格诊断/);assert.match(prompt.system,/不虚构按钮/);assert.match(prompt.system,/L5 用不同数值演示一个局部例子/);
 const protectedPrompt=assistant.buildAssistantPrompt({resolved:{...resolved,quizSubmitted:false},question:'告诉我答案',quizSubmitted:false,supportContext});
 assert.equal(JSON.parse(protectedPrompt.user.slice(protectedPrompt.user.indexOf('{'))).supportContext,null,'未提交检测不携带支架内容');
 scaffoldCases++;
}
console.log(`通过：${scaffoldCases}个知识点×层级提示词包含流程、偏好与证据边界，独立作答时清除帮助上下文。`);
(async()=>{
 const input={scope:'GH-01-K01',sceneType:'game',need:{need:'concept',note:''},plan:{primaryGoal:'cognitive',strategy:'concept_hint',dose:'guided',knowledgeScaffoldLevel:'L3'},previous:{message:'两条独立规则通过相同的旧记录。',nextStep:'找一个新输入比较两个输出。'}};
 const wrong=await goals.generateSupport(input,{complete:async()=>({text:JSON.stringify({message:'先盯住一个分段边界输入，两条规则都适用于它。',nextStep:'选择边界输入再计算。'}),provider:'mock-test'})});
 assert.equal(wrong.audit.failureCode,'scene_rule_mismatch');assert.doesNotMatch(wrong.message+wrong.nextStep,/边界|分段/);
 const valid=await goals.generateSupport(input,{complete:async()=>({text:JSON.stringify({message:'先用同一个新输入分别计算甲、乙两个输出，再比较它们是否相同。',nextStep:'点击一个不存在的按钮。'}),provider:'mock-test'})});
 assert.equal(valid.audit.nextStepSource,'authored_activity_guard');assert.equal(valid.nextStep,require('../lib/courseware/scene-support-guidance')(input.scope,input.sceneType).focus);
 console.log('通过：跨场景的分段边界讲解被拦截，操作指引回到当前课件。');
})().catch(e=>{console.error(e);process.exitCode=1;});
