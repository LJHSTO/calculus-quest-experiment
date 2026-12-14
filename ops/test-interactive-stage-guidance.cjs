'use strict';

const assert=require('node:assert/strict');
const core=require('../app/shared/core-learning-task');
const {interactiveTaskState}=require('../lib/proactive-policy/classroom-opportunities');
const stages=require('../lib/courseware/interactive-stage-guidance');
const assistant=require('../lib/learning-assistant');
const goals=require('../lib/support-goals');
const activities=require('../lib/support-activity');
const index=assistant.buildCourseContextIndex(require('../data/multi-scene-learning-route.json'));

function height(index,height) {
  const scope='GH-01-K02';
  return {eventType:'courseware_challenge_result',data:{core_scene_version:core.originalVersion,resource_id:scope+':simulation',
    knowledge_point_id:scope,scene_type:'simulation',independent:false,attempt_id:`height-${index}-${height}`,
    evidence_scope:'coordinate_height_practice',task_version:'coordinate-height-v2',
    parameters:{task_id:'coordinate-height',case_index:index,rule:['linear','quadratic','holeAssigned'][index],
      x:[2,-2,2][index],height,method:'number'}}};
}

async function main(){
  const challenge=require('../app/shared/core-advanced-challenge');
  const responseIssue=require('../lib/courseware/interactive-response-check').responseIssue;
  for(const [point,task] of Object.entries(challenge.tasks)){
    const active=interactiveTaskState(point,core.originalScenes[point].sceneType,[],{extension:true});
    for(const solution of [task.answer,task.keyFact])assert.equal(responseIssue(solution,active),'stage_answer',solution);
    for(const condition of task.conditions)assert.equal(responseIssue(condition.cue,active),'',condition.cue);
  }
  const route='GH-01-K03';
  const attempt={eventType:'core_extension_submitted',data:{source:'optional_extension',scope:route,
    extension_version:challenge.version,response:{y0:-6,y1:-3,y2:3,y3:3},is_correct:true}};
  const current=interactiveTaskState(route,'game',[attempt],{extension:true});
  assert.equal(current.isUnfinishedInteractiveTask,true);
  assert.deepEqual(current.observed.needsRecheck,['终点比起点高 5']);
  assert.match(stages.guidance(current,{question:'我哪里错了？'}).message,/3 − \(−6\) = 9/);
  assert.equal(responseIssue('比如可以取 −4、−3、1、1。',current),'stage_answer');
  const corrected={...attempt,data:{...attempt.data,response:{y0:-4,y1:-3,y2:1,y3:1},is_correct:false}};
  assert.equal(interactiveTaskState(route,'game',[attempt,corrected],{extension:true}).isUnfinishedInteractiveTask,false);
  let count=0;
  for(const [scope,required] of Object.entries(core.requiredOriginalStages)){
    const sceneType=core.originalScenes[scope].sceneType;
    const resolved=assistant.resolveAssistantContext({index,unitId:scope,sceneType});
    for(const stageId of [...required,'core:compare','core:verify']){
      const interactiveStage={scope,stageId,sceneType,isUnfinishedInteractiveTask:true,observed:{}};
      const replies=[];
      for(const level of ['L2','L3','L5']){
        const question='我应该从哪里入手？';
        const context={resolved,interactiveStage,question,supportContext:{scaffoldLevel:level}};
        const prompt=assistant.buildAssistantPrompt(context),reply=assistant.mockAssistantAnswer(context);
        assert.equal(prompt.policy.allowDirectAnswer,false);
        assert.equal(assistant.enforceInteractiveStageSafety('填 1，第一项正确。',prompt.responseGuard),reply);
        const personal='先把你拿不准的那一小步圈出来。你想从图上哪个标记开始看？';
        assert.equal(assistant.enforceInteractiveStageSafety(personal,prompt.responseGuard),personal);
        assert.doesNotMatch(reply,/undefined|NaN|[δε]/);
        const move=stages.guidance(interactiveStage,{level});
        if(level==='L2')assert.equal(move.message,move.nextStep);
        if(level==='L3')assert.notEqual(move.message,move.nextStep);
        if(level==='L5')assert.match(move.message,/另/);
        replies.push(reply);count++;
      }
      assert.equal(new Set(replies).size,3,scope+' '+stageId);
    }
    const t=core.definitions[scope],comparison=t.groups.map(group=>t.conditions.find(c=>c.group===group)).map(c=>({condition:c.id,values:c.values}));
    const data={evidence_scope:core.attemptScope,task_id:t.id,task_version:core.version,attempt_id:'core-a',parameters:{prediction:'uncertain',comparison,verification:t.correct}};
    const event={eventType:'courseware_challenge_result',data};
    assert.equal(interactiveTaskState(scope,'core',[event]).isUnfinishedInteractiveTask,false);
    assert.equal(interactiveTaskState(scope,'core',[{...event,data:{...data,source:'authored_playback'}}]).isUnfinishedInteractiveTask,true);
    assert.equal(interactiveTaskState(scope,sceneType,[event]).isUnfinishedInteractiveTask,true);
  }
  const scope='GH-01-K02',events=[height(0,5),height(1,4),height(2,4)];
  const sideTask={scope:'GH-02-K02',sceneType:'simulation',stageId:'class:same',isUnfinishedInteractiveTask:true,observed:{distance:.05}};
  const sideMove=stages.text(stages.guidance(sideTask,{level:'L2'}));
  assert.match(sideMove,/调整观察参数.*离目标点 a 的靠近距离.*0\.10 和 0\.05.*启动/);
  assert.equal(responseIssue('把靠近距离调到 0.05。',sideTask),'missing_side_control');
  assert.equal(responseIssue('打开调整观察参数，把距离调到 0.01 后点启动。',sideTask),'unavailable_side_distance');
  assert.equal(responseIssue(sideMove,sideTask),'');
  const state=interactiveTaskState(scope,'simulation',events);
  assert.equal(core.summarizeOriginal(scope,events).completed,false);
  assert.deepEqual(state.completedStages,['height:0','height:1']);
  assert.equal(state.stageNumber,3);assert.equal(state.isUnfinishedInteractiveTask,true);
  assert.equal(interactiveTaskState(scope,'simulation',[height(2,1)]).stageNumber,1);
  assert.equal(interactiveTaskState(scope,'simulation',[...events,height(2,1)]).isUnfinishedInteractiveTask,false);
  const resolved=assistant.resolveAssistantContext({index,unitId:scope,sceneType:'simulation'});
  const context={resolved,interactiveStage:state,supportContext:{scaffoldLevel:'L2'}};
  const history=[{role:'assistant',content:'目标横坐标是 2。'}];
  for(const question of ['纵坐标填几？','不懂','还是不会','好饿想吃炸鸡']){
    const reply=assistant.mockAssistantAnswer({...context,question,history});
    assert.doesNotMatch(reply,/f\(2\)\s*=\s*1|填\s*1|纵坐标是多少|代入当前规则/);
    assert.ok(!history.some(m=>m.content===reply));
    history.push({role:'assistant',content:reply});
  }
  assert.match(history.at(-1).content,/吃|饿/);
  const hungry=stages.guidance(state,{question:'好饿啊想吃炸鸡',history:[]});
  assert.match(hungry.message,/吃.*(?:实心|竖线|纵轴)/);
  assert.match(history[3].content,/另/);
  const classState=(mode,judgment,basis)=>{
    const scope='GH-02-K02',a=0,epsilon=.25;
    const sides={mode,a,epsilon,left_x:-epsilon,right_x:epsilon,left_y:mode===0?-epsilon:mode===1?2-epsilon:4,right_y:mode===0?epsilon:mode===1?epsilon-1:4};
    const data={knowledge_point_id:scope,scene_type:'simulation',resource_id:scope+':simulation',core_scene_version:core.originalVersion,independent:false};
    return interactiveTaskState(scope,'simulation',[
      {eventType:'courseware_observable_evidence_captured',data:{...data,evidence_scope:'native_left_right_comparison_v1',attempt_id:'observe',parameters:sides}},
      {eventType:'courseware_challenge_result',data:{...data,evidence_scope:'native_left_right_classification_v2',attempt_id:'submit',parameters:{...sides,judgment,basis,misconception:'invented_label'}}}]);
  };
  assert.equal(state.observed.misconception,'hitHole');
  assert.equal(interactiveTaskState(scope,'simulation',[...events,height(2,3)]).observed.misconception,'offCurve');
  assert.equal(classState(1,'same','average').observed.misconception,'averaged_sides');
  assert.equal(classState(1,'same','point').observed.misconception,'point_confused_with_trend');
  assert.equal(classState(1,'same',undefined).observed.misconception,'side_trends');
  assert.equal(classState(1,'same','invented_label').observed.misconception,'side_trends');
  assert.equal(classState(2,'same','each').observed.misconception,'finite_vs_growing');
  const diagnosis=require('../resources/open-maic/主动探索证据/native-task-observation').describe;
  for(const [lesson,parameters,code] of [
    ['GH-01-K01',{task:'outputs',round:0,values:[2,7,5]},'outputs_swapped'],
    ['GH-01-K01',{task:'reason',round:1,values:[1]},'reconstructed_rule'],
    ['GH-01-K03',{task:'construction',round:0,values:[-4,-5,-6,0]},'direction_error'],
    ['GH-01-K03',{task:'construction',round:1,values:[3,2,-1,0]},'sign_error'],
    ['GH-02-K01',{func_index:0,final_estimate:2,point_change:'unchanged'},'input_instead_of_output'],
    ['GH-02-K01',{func_index:2,final_estimate:-1,point_change:'new_point'},'point_confused_with_trend'],
    ['GH-02-K03',{task:'repair_decision',values:[-1,4,'can']},'single_point_repair'],
    ['GH-02-K03',{task:'repair_value',values:[5,5,3]},'repair_mismatch']
  ])assert.equal(diagnosis(lesson,parameters)?.misconception,code);
  for(const [i,limit] of [4,1,.25].entries())assert.equal(diagnosis('GH-02-K01',{func_index:i,final_estimate:limit,point_change:'unchanged'}),null);
  const live=await goals.generateSupport({scope,sceneType:'simulation',interactiveStage:state,
    need:{need:'concept',note:'直接告诉我'},plan:{primaryGoal:'cognitive',strategy:'concept_hint',dose:'brief',knowledgeScaffoldLevel:'L2'}},
    {complete:async()=>({provider:'local-fixture',text:JSON.stringify({message:'实心点就在高度 1，直接把 1 填进去。',nextStep:'填 1。'})})});
  assert.match(live.message,/实心点/);assert.doesNotMatch(live.message+live.nextStep,/1/);assert.equal(live.activity,null);
  const teaching=[
    ['GH-01-K01','outputs:0','先把同一个输入写到两条规则的空位，哪一条还少做了一次乘法？','取 2，甲乙分别是 5 和 7。'],
    ['GH-01-K01','reason:1','你选的那一项在旧输入处会变成什么？','新增项就是 2(x−1)(x−2)。'],
    ['GH-01-K02','height:0','目标输入是 2，用手指沿这条竖线向上走，什么时候会碰到路线？','目标在 (2,5)。'],
    ['GH-01-K02','height:1','负号和横坐标一起进括号，再把平方写成乘法。','因为 (−2)²=4，所以答案很清楚。'],
    ['GH-01-K02','height:2','手指先停在实点上，再横向移到纵轴。途中有没有改变高度？','在 x=2 处，实心点的高度就是 1。'],
    ['GH-01-K03','reason:2','把你画的两段遮住一段，单凭另外一段的高度符号能回答方向问题吗？','正确的是 B 项。'],
    ['GH-02-K01','trend_point','指着输出列往下读，哪两行取在目标的两边？','两侧趋近 2。'],
    ['GH-02-K02','class:different','能否把纸折成两列，各留一侧读数，看看靠近时两列之间的距离？','这是跳跃，两侧趋向不同的有限数。'],
    ['GH-02-K02','class:unbounded','把两只蚂蚁向内再移一点，纵轴要不要换更大的刻度？','这一组就是无界趋势。'],
    ['GH-02-K03','repair_decision','把两侧分别画到断口，在纸上留出补点的位置。一个点要和哪两处接上？','这里只改点值不能修复。'],
    ['GH-02-K03','repair_value','把手指停在断口两边，试着水平移向中间看看。','把点值改为 3。']
  ];
  for(const [point,stageId,personal,spoiler] of teaching){
    const state={scope:point,stageId,isUnfinishedInteractiveTask:true};
    const ctx={resolved,interactiveStage:state,question:'怎么想？'};
    const guard=assistant.buildAssistantPrompt(ctx).responseGuard;
    assert.equal(assistant.enforceInteractiveStageSafety(personal,guard),personal,personal);
    assert.equal(assistant.enforceInteractiveStageSafety(spoiler,guard),guard.protectedReply,spoiler);
    assert.equal(assistant.enforceInteractiveStageSafety('算一步，3+4=9。',guard),guard.protectedReply);
    assert.equal(assistant.enforceInteractiveStageSafety(personal,{...guard,history:[{role:'assistant',content:personal}]}),guard.protectedReply);
  }
  const modelMove={message:'先用纸挡住曲线，只留下你正在比较的两个标记。',nextStep:'从哪个标记横着划过去能读到实际高度？'};
  const checkReply=require('../lib/courseware/interactive-response-check').responseIssue;
  for(const [scope,stageId,question,leak,guide] of [
    ['GH-02-K01','trend_point','把点值改成 5 会影响附近趋势吗？','不会。左侧 3.9、右侧 4.1，都朝 4 靠近。','把中央那一行圈出来，再对照改动前后左边最近的一行。哪格读数动了？'],
    ['GH-02-K02','class:different','为什么要从两边读？','比如你这里左侧读数偏高、右侧偏低，平均后看不出它们其实没趋向同一个数。','先把左侧两次读数并排写，再对右侧做一次同样的比较。'],
    ['GH-02-K02','class:different','平均数有什么问题？','比如你这里平均后就看不出跳跃了。','取平均数会把两列读数合成一个数，试着把两列分开画。'],
    ['GH-02-K02','class:different','为什么不能取平均数？','它掩盖了两侧走向不同的事实。','求平均后，你还能读出两个方向各自的变化吗？'],
    ['GH-02-K01','trend_point','把点值改成 5 会影响附近趋势吗？','只改正中央那一点的值，不会改变左右邻近位置的输出。','自己改一下中央行，再比较改动前后的邻近行。'],
    ['GH-02-K01','trend_point','把点值改成 5 会影响附近趋势吗？','左右两侧这些读数不会跟着变。','中央行和左右邻近行中，哪些数发生了改变？'],
    ['GH-01-K03','reason:2','哪句话是对的？','只把右端点往右移，折线可能上升、下降或水平。','把起点和终点的两个高度标在同一条数轴上。'],
    ['GH-02-K02','class:different','两侧读数说明什么？','左边趋向2.75、右边趋向0.25。','把当前距离再缩短一点，分别记录两侧的读数。'],
    ['GH-01-K02','height:2','为什么不在一起？','比如输入 2 处曲线留空，但函数另规定取 4。','另看输入 8，曲线留空，但函数另规定取 12。'],
    ['GH-02-K03','repair_value','怎么补？','你读到的左右两端都是 5，断口两侧要接上的高度就是 5。','把你读到的高度各标在一边，补点能否同时对齐？'],
    ['GH-02-K03','repair_value','哪些位置能移动？','把补点高度调到5，再沿两边确认。','左右曲线已经画好，能拖的是中间那个点。你想先和哪一端对齐？']
  ]) {
    const state={scope,stageId,isUnfinishedInteractiveTask:true};
    assert.ok(checkReply(leak,state,{question}),leak);
    assert.equal(checkReply(guide,state,{question}),'',guide);
  }
  const observedSides={scope:'GH-02-K02',stageId:'class:different',isUnfinishedInteractiveTask:true,
    observed:{left:{x:.75,y:2.75},right:{x:1.25,y:.25},target:1}};
  assert.equal(checkReply('比如左边趋向2.75、右边趋向0.25。',observedSides),'incorrect_math');
  assert.equal(checkReply('左侧这次读到2.75，右侧读到0.25。先缩短距离，再记一对。',observedSides),'');
  assert.equal(checkReply('另看两串读数，比如左边趋向12、右边趋向18。',observedSides),'');
  for(const leak of ['左右极限是 2.75 和 0.25。','比如左右两侧的极限分别为 2.75、0.25。','所以目前看不出共同有限极限。再读一次好吗？']){
    assert.ok(checkReply(leak,observedSides),leak);
  }
  assert.equal(checkReply('单次取样还不足以判断。缩短两边的距离，再分别读一次，好吗？',observedSides),'');
  const sampleCaution='只读过一对高度，不能据此断言左右极限是 2.75 和 0.25。';
  assert.equal(checkReply(sampleCaution,observedSides),'');
  assert.ok(checkReply(sampleCaution+'所以目前看不出共同有限极限。',observedSides));
  const repairStage={scope:'GH-02-K03',stageId:'repair_decision',isUnfinishedInteractiveTask:true};
  const reference='你已读出左侧趋向 −1、右侧趋向 4，两边不相等。只移动中间那个点，能同时接上这两边吗？';
  for(const observed of [{studentLeftLimit:-1,studentRightLimit:4},{values:[-1,4,'can']},{studentLeft:-1,studentRight:4}]){
    const state={...repairStage,observed};
    assert.equal(checkReply(reference,state),'');
    assert.ok(checkReply(reference.replace('−1','4'),state),'swapped side');
    assert.ok(checkReply(reference+'所以只改点值修不好。',state));
    assert.ok(checkReply(reference+'没法同时接上两边。',state));
  }
  const valueStage={...repairStage,stageId:'repair_value',observed:{studentLeftLimit:5,studentRightLimit:5,studentRepairValue:3}};
  assert.equal(checkReply('你读到的左右两端高度都是 5。把手指放在断口，想想下一步移动哪个点？',valueStage),'');
  assert.ok(checkReply('你读到的左右两端高度都是 5。因此把补点高度调到 5。',valueStage));
  assert.ok(checkReply('你两端读到的都是 5。把滑块从 3 挪到和两端一样高。',valueStage));
  assert.ok(checkReply('你左右两边的读数都是 5。请按“补点高度要和两端对齐”来填。',valueStage));
  assert.ok(checkReply('你两端读到 5，请把补点高度调到和两端读数一致的位置。',valueStage));
  assert.ok(checkReply('你两端读到的都是 5。滑块要调到能让补点同时接上左右两端的高度。',valueStage));
  assert.equal(checkReply('你两端读到的都是 5。把滑块移到你想试的位置，再看点与曲线接上了吗？',valueStage),'');
  const outputs={scope:'GH-01-K01',stageId:'outputs:0',isUnfinishedInteractiveTask:true,observed:{chosenNewInput:2,studentOutputB:5}};
  assert.equal(checkReply('先算 2²=4，再加 2 和 1。算完对照一下你原来填的 5。',outputs),'');
  assert.ok(checkReply('直接填 7，再对照你原来填的 5。',outputs));
  assert.ok(checkReply('你原来填的 5 就是答案。',outputs));
  assert.equal(checkReply('回来接着看：实心点在空心圈的上方还是下方？',state,
    {history:[{role:'assistant',content:'你看到实心点相对空心圈在上方还是下方？'}]}),'repeated_move');
  assert.equal(checkReply('回来后，看实心点在空心点的上方还是下方，你告诉我一个就行。',state,
    {history:[{role:'assistant',content:'你告诉我实心点在空心点的上方还是下方？'}]}),'repeated_move');
  const accepted=await goals.generateSupport({scope,sceneType:'simulation',interactiveStage:state,need:{need:'concept',note:'哪个点算数？'},
    plan:{primaryGoal:'cognitive',strategy:'concept_hint',dose:'brief',knowledgeScaffoldLevel:'L2'}},
    {complete:async()=>({provider:'loopback',text:JSON.stringify(modelMove)})});
  assert.equal(accepted.audit.fallback,false);assert.equal(accepted.message,modelMove.message);assert.equal(accepted.nextStep,modelMove.nextStep);
  const repeatedStep='在乙的算式中把两处 x 都写成 2，先算 2²，再加 2，最后加 1，看结果与你填的乙栏数是否一致。';
  assert.ok(stages.requestedExampleLead(outputs,'看个简单数字例子对照','用输入 2 对照，把它代入乙的规则，先算 2²。'));
  assert.ok(stages.requestedExampleLead(outputs,'看个简单数字例子对照','举个例子，把输入 2 代入原来的乙式。'));
  assert.ok(stages.requestedExampleLead(outputs,'看个简单数字例子对照','先看乙式，把每个 x 都换成 2，得到 2²+2+1。先算平方，再核对你写的 6。'));
  assert.equal(stages.requestedExampleLead(outputs,'看个简单数字例子对照','另取输入十，按“加十”得到二十。你会怎样检验翻倍规则？'),'');
  assert.equal(stages.requestedExampleLead(outputs,'看个简单数字例子对照','取 x=3，用“加二”和“翻倍”分别算一遍。'),'');
  const newExample='另取输入十，两条规则“输入加十”和“输入翻倍”都输出二十。换成十一，试着比较两次计算。';
  const numericExample='例子：规则“x+10”和“2x”在输入10时都得到20，换成11时分别得到21和22，两个结果不同';
  const observedOutputs={...outputs,observed:{chosenNewInput:2,studentOutputA:5,studentOutputB:6}};
  const checkExample=text=>require('../lib/courseware/interactive-response-check').responseIssue(text,observedOutputs,{question:'看个简单数字例子对照'});
  assert.equal(checkExample(numericExample+'。回到乙的规则 x²+x+1，先单独算 x²，再与你填的 6 对照。'),'');
  assert.equal(checkExample(numericExample+'，回到乙的规则，乙的输出是7。'),'stage_answer');
  assert.equal(checkExample(numericExample+'，所以乙的输出是七。'),'stage_answer');
  assert.equal(checkExample('例子：另取输入10，甲的输出是20，乙的输出也是20。'),'');
  assert.equal(checkExample('例子：把本题的输入2代入甲乙，分别得到5和7。'),'stage_answer');
  assert.equal(checkExample('乙的式子 x²+x+1 里，x² 和 x 都要换成 2，再相加。'),'incorrect_math');
  assert.equal(checkExample('把 x² 和 x 中的字母 x 都换成 2，保留平方，看看怎样继续。'),'');
  assert.equal(checkExample('不能把 x² 和 x 都换成 2。先把平方写成两个相同因子的乘积。'),'');
  assert.equal(checkExample('把 2 分别放进乙式的 x²、x 和常数项，逐项写出三个数。'),'incorrect_math');
  assert.equal(checkExample('看看 2² 与 2×2 是否被你混用了。'),'incorrect_math');
  assert.equal(checkExample('把 2 代入字母 x，常数项保留。2² 与 2×2 是同一个数。'),'');
  assert.equal(checkExample('把 2 代入 x 后再加上乙的常数项。'),'');
  assert.equal(checkExample('你已算出甲为 5；现在核对乙中乘方那一步，再比较两栏的结果。'),'');
  assert.equal(checkExample('你已算出甲为 5，乙的输出是 7。'),'stage_answer');
  assert.equal(checkExample('你已算出乙为 7，这次可以提交。'),'stage_answer');
  const followInput={scope:outputs.scope,sceneType:'game',interactiveStage:outputs,need:{need:'concept',note:'帮我拆成小步骤'},
    plan:{primaryGoal:'cognitive',strategy:'concept_hint',dose:'brief',knowledgeScaffoldLevel:'L5'},
    previous:{message:'看乙式中两个 x 的位置。',nextStep:repeatedStep,feedback:{note:'看个简单数字例子对照'}}};
  const repeatClosing=message=>goals.generateSupport(followInput,{complete:async()=>({provider:'loopback',text:JSON.stringify({message,nextStep:repeatedStep})})});
  const repaired=await repeatClosing(newExample);
  assert.equal(repaired.message,newExample);assert.notEqual(repaired.nextStep,repeatedStep);assert.equal(repaired.audit.nextStepRepaired,true);assert.equal(repaired.audit.fallback,false);
  const leaked=await repeatClosing(newExample+'回到本题，乙填 7。');
  assert.equal(leaked.audit.fallback,true);assert.doesNotMatch(leaked.message,/乙填 7/);
  const guard=assistant.buildAssistantPrompt(context).responseGuard;
  const example='另取横坐标 8，在 y=2x+1 上算得高度是 17。你能沿这种读法核对自己的图吗？';
  assert.equal(assistant.enforceInteractiveStageSafety(example,guard),guard.protectedReply);
  assert.equal(assistant.enforceInteractiveStageSafety(example+'回到本题，填 1。',guard),guard.protectedReply);
  const otherGraph='换一组数据对照：假设 x=5 的竖线上，空心圈在高度 7，实心点在高度 3。那么 x=5 处的实际函数值应取哪个高度？';
  assert.equal(assistant.enforceInteractiveStageSafety(otherGraph,guard),otherGraph);
  assert.equal(assistant.enforceInteractiveStageSafety(otherGraph+'回到本题，填 1。',guard),guard.protectedReply);
  const proposed=assistant.buildAssistantPrompt({...context,question:'纵坐标填 1，对吗？'}).responseGuard;
  assert.equal(assistant.enforceInteractiveStageSafety('没错，就是这个数。',proposed),proposed.protectedReply);
  const twoHeights=assistant.buildAssistantPrompt({...context,question:'是 4 还是 1？'}).responseGuard;
  assert.equal(assistant.enforceInteractiveStageSafety('你填的 4 对应的是空心圈。',twoHeights),twoHeights.protectedReply);
  const readMark='从实心点水平移到纵轴，读出它所在的刻度。';
  assert.equal(assistant.enforceInteractiveStageSafety(readMark,twoHeights),readMark);
  for(const text of ['你刚才填的高度是4，那个标记是空心还是实心？','你指的是哪条线，旁边标着什么？','能先填一个你想试的输入吗？']){
    assert.equal(assistant.enforceInteractiveStageSafety(text,guard),text);
  }
  const linear=assistant.buildAssistantPrompt({...context,interactiveStage:{...state,stageId:'height:0',observed:{targetX:2}}}).responseGuard;
  const substitute='先把横坐标 2 代入 y=2x+1，写下还没算完的式子。';
  assert.equal(assistant.enforceInteractiveStageSafety(substitute,linear),substitute);
  assert.equal(assistant.enforceInteractiveStageSafety('另取横坐标 8，按 y=2x+1 得到高度是 16。',linear),linear.protectedReply);
  assert.equal(assistant.enforceInteractiveStageSafety('空心圈表示这个输入的实际点值。',guard),guard.protectedReply);
  const repeatedGiven=assistant.buildAssistantPrompt({...context,history:[{role:'assistant',content:'目标横坐标是 2。'}]}).responseGuard;
  assert.equal(assistant.enforceInteractiveStageSafety('目标横坐标是多少？',repeatedGiven),repeatedGiven.protectedReply);
  const finished='你可以把两项的结果写出来。';
  assert.equal(assistant.enforceInteractiveStageSafety(finished,{...guard,isUnfinishedInteractiveTask:false}),finished);
  const customQuestion='点 P(8,17) 在 y=2x+1 的图像上吗？';
  const related=assistant.buildAssistantPrompt({...context,question:customQuestion}).responseGuard;
  const computed='取你给的 x=8，输出是17。再把它和点的第二个坐标比较。';
  assert.equal(assistant.enforceInteractiveStageSafety(computed,related),computed);
  assert.equal(assistant.enforceInteractiveStageSafety('把目标横坐标代入当前规则算出实心点高度。',guard),guard.protectedReply);
  for(const [lesson,stageId,claim] of [
    ['GH-01-K01','reason:0','第一个选项是正确的。'],
    ['GH-01-K03','construction:0','把三个高度定为 −8、−3、−4。'],
    ['GH-02-K01','trend_point','估计值为 \\frac{1}{4}。'],
    ['GH-02-K02','class:same','有共同的有限极限。你可以检查一下。'],
    ['GH-02-K03','core:verify','只有故障一可修复。'],
    ['GH-02-K03','repair_value','修补值3。']
  ]){
    const stage={scope:lesson,stageId,isUnfinishedInteractiveTask:true};
    const check=assistant.buildAssistantPrompt({resolved,interactiveStage:stage}).responseGuard;
    assert.equal(assistant.enforceInteractiveStageSafety(claim,check),check.protectedReply,claim);
  }
  for(const level of ['L2','L3']){
    const review={...resolved,isQuiz:true,contextRef:{},quizAttempt:{incorrect:1,incorrectItems:[{studentResponse:'把左边当成点值',correctAnswer:'标准选项甲',analysis:'全套标准解答'}]}};
    const msg=assistant.mockAssistantAnswer({resolved:review,quizSubmitted:true,question:'复盘错题',proactivePrompt:'先看原答',supportContext:{preferences:{maximumLevel:level}}});
    assert.match(msg,/左边当成点值/);assert.doesNotMatch(msg,/标准选项甲|全套标准解答|备用内容/);
  }
  const check=assistant.buildAssistantPrompt({...context,supportContext:{phase:'awaiting_check'},question:'选哪个'});
  assert.equal(check.policy.allowDirectAnswer,false);assert.match(assistant.enforceInteractiveStageSafety('选 B',check.responseGuard),/独立判断/);
  const range=activities.create({scope:'GH-02-K01',sceneType:'mindMap',plan:{knowledgeScaffoldLevel:'L5'}});
  const old={...range,version:'support-activity-r30-scene-v1',id:'stored-range',range:{min:.01,max:.3,step:.01,initial:.15,multiplier:3,epsilon:.3}};
  for(const item of [range,old]){
    assert.equal(activities.apply(item,null,{operation:'range',activityId:item.id,value:.1}).state.delta,.1);
    assert.throws(()=>activities.apply(item,null,{operation:'range',activityId:item.id,value:.105}));
    assert.doesNotMatch(activities.rangeFeedback(.1,item),/[δε]|误差倍率/);
  }
  console.log(`PASS: ${count} stage/depth combinations, 16 required native stages plus Core compare/verify, verified misconceptions, dialogue continuity, original model replies and spoiler/math/repetition guards, review depth, independent check and legacy range receipts`);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
