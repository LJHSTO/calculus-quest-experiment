(function(root,factory){
  const api=factory();
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(root)root.CoreLearningTask=api;
})(typeof window!=='undefined'?window:null,function(){
  'use strict';
  const version='core-learning-task-v1';
  const observationScope='core_comparison_v1';
  const attemptScope='core_task_v1';
  const choices=(items)=>items.map(([id,label])=>({id,label}));
  const condition=(id,label,group,values)=>({id,label,group,values});
  const definitions={
    'GH-01-K01':{
      title:'规则相同吗？',topic:'函数的对应与唯一性',
      premise:'两台机器接受相同的输入。甲按 x² 计算；乙按 3x+4 计算。有人试了 −1 和 4，认为它们完全一样。',
      prediction:'现在你怎样预测？',
      predictions:choices([['yes','任何输入的结果都相同'],['no','换一个输入可能不同'],['uncertain','还需要收集证据']]),
      experiment:'先重现一个已有结果，再换一个没核对过的输入。观察两台机器的输出。',
      headers:['输入 x','甲的输出','乙的输出'],
      groups:['old','new'],
      conditions:[
        condition('neg1','输入 −1','old',[-1,1,1]),
        condition('pos4','输入 4','old',[4,16,16]),
        condition('zero','输入 0','new',[0,0,4]),
        condition('pos2','输入 2','new',[2,4,10])
      ],
      verification:'根据实际观察，你怎样回应刚才的说法？',
      answers:choices([['same','两次输出相同足以说明两条规则永远相同'],['counterexample','找到一个输入的输出不同，就能判断两条规则不同'],['not-function','一台机器有两个不同输入得到同一输出，它就不是函数']]),
      correct:'counterexample',predictionForCorrect:'no',
      feedback:'判断两条规则是否相同，要核对整个输入范围。只要一个输入对应的结果不同，就找到反例。不同输入可以产生相同输出。',
      curiosity:'如果再设计一条第三种规则，也能在这两个原有输入上给出相同结果吗？',
      extension:{prompt:'在甲的规则 x² 上再加一项，怎样既保留输入 −1 与 4 的原有结果，又让其他输入可能改变？',
        choices:choices([['factor','加 (x+1)(x−4)'],['linear','加 x−4'],['constant','加 1']]),correct:'factor',
        feedback:'在 −1 或 4 时，(x+1)(x−4) 中有一个因子为零；在其他输入处，新增项可以改变输出。这说明有限样本一致不能唯一确定规则。'},
      focus:'rules'
    },
    'GH-01-K02':{
      title:'把巡检点放到路线图上',topic:'坐标与函数图像',
      premise:'一台机器人遵循路线 y=2x−1。路线图上的候选点 A(3,5)、B(3,3)、C(−1,−1)、D(−1,−3)。',
      prediction:'先判断哪些点可能位于路线图上。',
      predictions:choices([['ad','A 和 D'],['bc','B 和 C'],['uncertain','先核对实际位置']]),
      experiment:'选一个正横坐标和一个负横坐标的候选点，观察路线在该位置的真实高度，再比较候选点。',
      headers:['横坐标 x','候选纵坐标','路线纵坐标'],
      groups:['positive','negative'],
      conditions:[
        condition('a','点 A','positive',[3,5,5]),
        condition('b','点 B','positive',[3,3,5]),
        condition('c','点 C','negative',[-1,-1,-3]),
        condition('d','点 D','negative',[-1,-3,-3])
      ],
      verification:'哪些候选点在路线图上？',
      answers:choices([['ad','A、D；横纵坐标都符合规则'],['bc','B、C；两个坐标的数值相同即可'],['all','A、B、C、D；横坐标符合范围即可']]),
      correct:'ad',predictionForCorrect:'ad',
      feedback:'先把横坐标代入规则，得到对应的纵坐标。候选点的纵坐标必须与该结果一致。',
      curiosity:'如果把机器人路线平移到上方两格，哪些条件会变化？',
      extension:{prompt:'将机器人的整条路线 y=2x−1 向上平移两格。每个输入 x 对应的新输出应该按哪条规则计算？',
        choices:choices([['plus','y=2x+1'],['shiftx','y=2(x+2)−1'],['minus','y=2x−3']]),correct:'plus',
        feedback:'固定同一个输入，原输出增加 2，即 2x−1+2=2x+1。改输入与改输出有不同的图像效果。'},
      focus:'coordinate'
    },
    'GH-01-K03':{
      title:'地势低也能向上走吗？',topic:'图像的增减与正负',
      premise:'四段折线表示小车高度。从左向右行进时，正值和负值只表示小车相对零线的位置。',
      prediction:'低于零线的小车能一直向上运动吗？',
      predictions:choices([['yes','能'],['no','不能'],['uncertain','先对照两段路线']]),
      experiment:'在零线下方选一段、零线上方选一段，记录每段的起点与终点，再比较。',
      headers:['起点 x','终点 x','起点高度','终点高度'],
      groups:['negative','positive'],
      conditions:[
        condition('belowUp','下方第 1 段','negative',[0,1,-5,-2]),
        condition('belowDown','下方第 2 段','negative',[1,2,-2,-4]),
        condition('aboveDown','上方第 1 段','positive',[3,4,5,1]),
        condition('aboveUp','上方第 2 段','positive',[4,5,1,4])
      ],
      verification:'选择能够解释位置与变化方向的判断。',
      answers:choices([['height','所有正高度的路段都在上升'],['sign','所有负高度的路段都在下降'],['change','在选定路段从左向右比较前后高度，才能判断方向']]),
      correct:'change',predictionForCorrect:'yes',
      feedback:'位置的正负取决于零线。增减方向取决于横坐标增加时的高度变化。例如 −5 到 −2 的输出增加了。',
      curiosity:'如果把整条路线沿零线翻转，哪些性质会变？',
      extension:{prompt:'把原来每个高度 y 都改成 −y，横坐标保持不变。一段原来从 −5 升至 −2 的路线会发生什么？',
        choices:choices([['reverse','位置变成正值，方向变成下降'],['same','位置变成正值，方向保持上升'],['zero','整段高度都变成 0']]),correct:'reverse',
        feedback:'−5 翻转为 5，−2 翻转为 2。输出的正负和增减方向都发生改变，输入的顺序没有改变。'},
      focus:'segments'
    },
    'GH-02-K01':{
      title:'看清越来越靠近的数',topic:'有限趋近与点值',
      premise:'一位同学在 x=2 读到输出 −1，于是猜附近输出也一定接近 −1。让我们从两侧取数验证。',
      prediction:'输入从两侧越来越靠近 2，输出会怎样？',
      predictions:choices([['point','可能接近 −1'],['trend','附近趋势可能与点值不同'],['uncertain','收集数据后再判断']]),
      experiment:'从左边和右边各取近、远两条记录（四条），读出变化方向。',
      headers:['输入 x','输出 y'],
      groups:['leftFar','leftNear','rightFar','rightNear'],
      conditions:[
        condition('lf','左边：x=1.5','leftFar',[1.5,4]),
        condition('ln','左边：x=1.9','leftNear',[1.9,4.8]),
        condition('rf','右边：x=2.5','rightFar',[2.5,6]),
        condition('rn','右边：x=2.1','rightNear',[2.1,5.2])
      ],
      verification:'这些记录支持下面哪种判断？',
      answers:choices([['point','两侧趋近 −1，因为点值是 −1'],['input','两侧趋近 2，因为输入接近 2'],['trend','两侧更接近 5，点值 −1 是另一项信息']]),
      correct:'trend',predictionForCorrect:'trend',
      feedback:'对比两侧越来越近的记录：左侧输出从 4 向 4.8，右侧从 6 向 5.2，都朝 5 接近。这与恰好取 2 时的点值可以不同。',
      curiosity:'如果显示器把每个读数都放大再校准，附近的输出趋势会怎样？',
      extension:{prompt:'另一台显示器把每个观测输出 y 改为 2y−1。原理上的两侧趋势是 5。新显示器的两侧读数趋向什么？',
        choices:choices([['nine','9'],['four','4'],['ten','10']]),correct:'nine',
        feedback:'以左右的接近值 4.8、5.2 为例，变换后为 8.6、9.4，都朝 9 接近。读数的线性变换也改变它们的趋近值。'},
      focus:'limit'
    },
    'GH-02-K02':{
      title:'两条路走向一个数吗？',topic:'左右极限的共同趋近',
      premise:'装置有模式甲、乙。两种模式在 x=0 的点值都是 2，但你还没有看两侧的输出趋势。',
      prediction:'两种模式都一定有共同的趋近值吗？',
      predictions:choices([['both','一定都有'],['maybe','需要分别比较左右'],['uncertain','想先看两组记录']]),
      experiment:'依次运行两种模式，观察由左到右靠近 0 时的两侧数据。',
      headers:['左远','左近','右远','右近'],
      groups:['a','b'],
      conditions:[
        condition('a','模式甲','a',[1.5,1.9,2.5,2.1]),
        condition('b','模式乙','b',[1.5,1.9,4.5,4.1])
      ],
      verification:'哪种模式支持左右输出有共同的趋近值？',
      answers:choices([['both','两种；因为点值都是 2'],['a','只有甲；两侧都朝 2 接近'],['b','只有乙；两侧变化更明显']]),
      correct:'a',predictionForCorrect:'maybe',
      feedback:'甲的左右两侧都越来越接近 2。乙的左侧接近 2，右侧接近 4，因此乙没有共同趋近值。',
      curiosity:'如果把对称位置的两次读数合并成一个新读数，结果会怎样？',
      extension:{prompt:'模式乙的左右两侧分别朝 2 和 4 靠近。现在每次在对称位置各取一个读数，然后求平均。距离不断缩小时，这个平均读数会接近多少？',
        choices:choices([['two','2'],['four','4'],['three','3']]),correct:'three',
        feedback:'对称取样的两次读数分别接近 2 与 4，其平均值接近 (2+4)/2=3。这里观察的是两次读数合成的新量。'},
      focus:'paired'
    },
    'GH-02-K03':{
      title:'怎样修复断开的图像？',topic:'连续的条件',
      premise:'一条曲线在目标位置附近有两种故障。只能修改目标位置的输出，无法改变左右两边的曲线。',
      prediction:'只要能给目标位置填一个值，任何故障都可以修好吗？',
      predictions:choices([['both','所有故障都能修好'],['some','有些可以，有些不能'],['uncertain','需要实际试验']]),
      experiment:'改变点值，先比较故障一的两个设置，再切到故障二并尝试修补。',
      headers:['左侧趋近','右侧趋近','目标点值'],
      groups:['before','repair','jump'],
      conditions:[
        condition('before','故障一 · 点值 6','before',[3,3,6]),
        condition('repair','故障一 · 点值 3','repair',[3,3,3]),
        condition('jump3','故障二 · 点值 3','jump',[3,5,3]),
        condition('jump5','故障二 · 点值 5','jump',[3,5,5])
      ],
      verification:'根据试验，只改目标点值时能修复哪种故障？',
      answers:choices([['some','故障一可修复；故障二两侧趋近值不同'],['all','两个都可修复；点值改成任一个侧值即可'],['none','两种都不能修复；图像一旦断开就无法修改']]),
      correct:'some',predictionForCorrect:'some',
      feedback:'连续需要两个条件共同成立：左右两侧趋向同一数值，点值也等于这个数值。故障一只差点值，故障二的两侧已不一致。',
      curiosity:'如果设备的输出由两个传感器相加得到，能否预测总输出在目标位置的行为？',
      extension:{prompt:'两个传感器在目标位置各自连续，读数分别为 3 和 2。校准后的总输出等于两者之和再乘 2。它在这个位置是否连续，输出多少？',
        choices:choices([['ten','连续，输出为 10'],['five','连续，输出为 5'],['break','两个传感器的读数不同，所以总输出不连续']]),correct:'ten',
        feedback:'两侧的分别读数都朝各自的点值靠近。总和朝 5 接近，再乘 2 朝 10 接近，目标位置的实际总输出也是 10。'},
      focus:'continuity'
    }
  };
  for(const [point,task] of Object.entries(definitions)){
    task.id=point+'-core-v1';
    // Route resource identifiers for the original OpenMAIC simulation and
    // authored construction game used by the unified visual workbench.
    task.openmaicSources=[point+':simulation',point+':game'];
  }
  const originalVersion='openmaic-core-v2',legacyOriginalVersion='openmaic-core-v1';
  const requiredOriginalStages=Object.freeze({
    'GH-01-K01':['outputs:0','reason:0','outputs:1','reason:1'],
    'GH-01-K02':['height:0','height:1','height:2'],
    'GH-01-K03':['construction:0','construction:1','reason:2'],
    'GH-02-K01':['trend_point'],
    'GH-02-K02':['class:same','class:different','class:unbounded'],
    'GH-02-K03':['repair_decision','repair_value']
  });
  const splitTableStages=['trend','point_change'];
  const validStage=(point,stage)=>requiredOriginalStages[point]?.includes(stage)
    ||point==='GH-02-K01'&&splitTableStages.includes(stage)
    ||point==='GH-01-K03'&&stage==='construction:3';
  function helpMatchesStage(point,help,stage,passed=false){
    if(!help||help.status==='awaiting_check'||!validStage(point,stage))return true;
    if(help.kind==='mastery_enrichment'||help.inquiry?.purpose==='enrichment_opportunity'||help.need?.need==='enrichment')return true;
    const source=help.inquiry?.stage?.stageId||help.inquiry?.observed?.stageId||help.stageId;
    if(!validStage(point,source))return true;
    return source===stage&&(!passed||help.inquiry?.purpose==='reflection_opportunity'||help.kind==='exploration_reflection');
  }
  const ruleReasons=[['counterexample','same_rule','more_samples'],['double_product','single_product','wrong_root']];
  function reasonIndex(round,value){return Number.isInteger(value)?value:ruleReasons[round]?.indexOf(value);}
  function independentMastery(records){
    const seen=new Set(),attemptIds=new Set();let streak=0;
    for(const {value,entry} of records){
      if(value.kind!=='attempt'||attemptIds.has(value.attemptId))continue;
      attemptIds.add(value.attemptId);
      const first=!seen.has(value.completionStage);seen.add(value.completionStage);
      if(!first||value.correct!==true||entry.independent!==true){streak=0;continue;}
      if(++streak===2)return true;
    }
    return false;
  }
  const originalScenes=Object.freeze({
    'GH-01-K01':{sceneType:'game',title:'反例挑战：两个点能定出一条规则吗',instruction:'在两组已有数据中分别找一个新输入，计算两个输出，并判断这些证据说明了什么。',completion:'完成两组反例比较与推理。',curiosity:'怎样用同一个式子构造更多与两个已知样本吻合的新规则？'},
    'GH-01-K02':{sceneType:'simulation',title:'坐标点与函数图像：拖动实验',instruction:'检验候选规则，定位图像上的点，再分别读出空心圈高度和实际点值。',completion:'完成三个案例的目标点定位，比较附近图像与实际点值。',curiosity:'同一个横坐标下，为什么附近图像的空心点和另设的实心点可以不同？'},
    'GH-01-K03':{sceneType:'game',title:'构造挑战：负值也上升，正值也下降',instruction:'先在横轴下方构造上升路段，再在横轴上方构造下降路段，并比较两种情形。',completion:'完成两次折线构造，并选出判断变化方向的理由。',curiosity:'能否让一条折线在横轴上方同时包含水平段和下降段？'},
    'GH-02-K01':{sceneType:'simulation',title:'从数表观察趋近：拖动实验',instruction:'从左右两侧分别选远、近两个位置，再提交输出的趋近值和单点取值改变后的判断。',completion:'比较四组真实取样，并判断趋近值与实际点值的关系。',curiosity:'若所有读数经过同样的放大和校准，趋近值会如何改变？'},
    'GH-02-K02':{sceneType:'simulation',title:'图像上的左右极限：拖动实验',instruction:'运行共同趋近、两侧不同和无界三种情形，读出左右趋势并作判断。',completion:'完成三种不同趋势的真实观测与分类。',curiosity:'两侧都越来越大时，为什么不能说存在共同有限极限？'},
    'GH-02-K03':{sceneType:'game',title:'判断挑战：只改点值能补上断口吗',instruction:'先诊断两侧不相同的断口，再尝试为两侧共同趋近的图像补上合适的点值。',completion:'提交断口诊断和单点修复两组方案。',curiosity:'如果允许修改一侧的规则，而不仅是目标点，会出现哪些新的修复机会？'}
  });
  const numbers=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e6);
  const close=(a,b)=>typeof a==='number'&&Number.isFinite(a)&&Math.abs(a-b)<1e-6;
  // These checks use the original widget's submitted values, never its
  // completion flag or mouse movement counts. Legacy v1 remains unchanged.
  function verifyOriginalEvent(point,d,type){
    const scene=originalScenes[point],p=d?.parameters;
    if(!scene||![originalVersion,legacyOriginalVersion].includes(d?.core_scene_version)||d.resource_id!==point+':'+scene.sceneType
      ||d.knowledge_point_id!==point||d.scene_type!==scene.sceneType||d.independent!==false||d.counts_as_student_evidence===false
      ||d.source==='authored_playback'||d.emission_source==='authored_playback'||!p||typeof p!=='object')return null;
    const attemptId=String(d.attempt_id||d.event_id||'');
    if(!attemptId||attemptId.length>160)return null;
    const v2=d.core_scene_version===originalVersion;
    const value={attemptId,taskId:point+(v2?'-original-v2':'-original-v1'),sceneVersion:d.core_scene_version,topic:definitions[point].topic,sceneType:scene.sceneType,
      completed:true,correct:null,kind:'attempt',observed:p};
    if(point==='GH-01-K01'){
      if(type!=='courseware_challenge_result'||d.evidence_scope!=='openmaic_game_attempt'||d.feedback_version!=='openmaic-games-20261102-v1'
        ||![0,1].includes(p.round))return null;
      if(v2&&p.task==='reason'){
        const choice=reasonIndex(p.round,p.values?.[0]);
        if(p.values?.length!==1||![0,1,2].includes(choice))return null;
        value.correct=choice===0;value.completionStage='reason:'+p.round;
        return value;
      }
      if(p.task!=='outputs'||!numbers(p.values,3))return null;
      const [x,a,b]=p.values;
      if(!(p.round?[-1,0,3]:[-2,-1,2,3]).includes(x))return null;
      const actualA=p.round?3*x-1:2*x+1,actualB=p.round?x*x+1:x*x+x+1;
      if(actualA===actualB)return null;
      value.correct=a===actualA&&b===actualB;
      value.completionStage='outputs:'+p.round;
    }else if(point==='GH-01-K02'){
      const index=v2?p.case_index:0,expected=index===0?5:index===1?4:1,x=index===0?2:index===1?-2:2;
      if(type!=='courseware_challenge_result'||d.evidence_scope!=='coordinate_height_practice'||d.task_version!==(v2?'coordinate-height-v2':'coordinate-height-v1')
        ||p.task_id!=='coordinate-height'||![0,1,2].includes(index)||p.x!==x
        ||v2&&p.rule!==(index===0?'linear':index===1?'quadratic':'holeAssigned')||!Number.isFinite(p.height)||Math.abs(p.height)>1e6)return null;
      if(p.method==='number')value.correct=p.height===expected;
      else if(p.method==='drag'&&p.aligned===true&&Math.abs(p.height-expected)<=.5)value.correct=true;
      else return null;
      if(v2&&p.verification==='rule_point_v1'){
        if(index===0){
          if(!numbers(p.rule_outputs,2))return null;
          value.correct=value.correct&&p.rule_outputs[0]===5&&p.rule_outputs[1]===6;
        }
        if(index===2){
          if(!Number.isFinite(p.nearby_height)||Math.abs(p.nearby_height)>1e6)return null;
          value.correct=value.correct&&p.nearby_height===4;
          if(p.height===4)value.misconceptionCode='hollow_circle_as_value';
        }
      }
      value.completionStage='height:'+index;
    }else if(point==='GH-01-K03'){
      if(type!=='courseware_challenge_result'||d.evidence_scope!=='openmaic_game_attempt'||d.feedback_version!=='openmaic-games-20261102-v1'
        ||!Number.isInteger(p.round))return null;
      if(v2&&p.task==='reason'&&p.round===2&&p.values?.length===1&&['A','B','C'].includes(p.values[0])){
        value.correct=p.values[0]==='B';value.completionStage='reason:2';return value;
      }
      // Older three-point submissions had a fourth, unused canvas slot.
      const validHeights=numbers(p.values,4)||v2&&p.round<2&&numbers(p.values,3);
      if(p.task!=='construction'||!validHeights||![0,1,3].includes(p.round)||p.values.some(x=>Math.abs(x)>9))return null;
      const v=p.values;
      value.correct=p.round===0?v.slice(0,3).every(x=>x<0)&&v[1]>v[0]:
        p.round===1?v.slice(0,3).every(x=>x>0)&&v[1]<v[0]:v.every(x=>x>0)&&v[2]===v[1]&&v[3]<v[2];
      value.completionStage='construction:'+p.round;
    }else if(point==='GH-02-K01'){
      if(type!=='courseware_attempt_submitted'||d.evidence_scope!=='table_prediction_practice'||p.task_id!=='predict-limit'
        ||p.stage!=='after_table_observations'||![0,1,2].includes(p.func_index)||!Number.isFinite(p.final_estimate)
        ||!Array.isArray(p.observations)||p.observations.length!==(v2?4:2))return null;
      const a=[2,0,4][p.func_index],limit=[4,1,.25][p.func_index];
      const fn=x=>p.func_index===0?x+2:p.func_index===1?Math.sin(x)/x:1/(Math.sqrt(x)+2);
      if(v2){
        const [leftFar,leftNear,rightFar,rightNear]=p.observations;
        if(![leftFar,leftNear,rightFar,rightNear].every((r,i)=>r&&Number.isFinite(r.x)&&i<2?r.x<a:r&&Number.isFinite(r.x)&&r.x>a)
          ||![leftFar,rightFar].every(r=>Math.abs(r.x-a)>=.5&&Math.abs(r.x-a)<=1)
          ||![leftNear,rightNear].every(r=>Math.abs(r.x-a)>0&&Math.abs(r.x-a)<=.25)
          ||!p.observations.every(r=>close(r.fx,fn(r.x))))return null;
        if(p.check_part!==undefined&&!splitTableStages.includes(p.check_part))return null;
        if(p.check_part!=='trend'&&!['unchanged','new_point','uncertain'].includes(p.point_change))return null;
        value.correct=p.check_part==='trend'?close(p.final_estimate,limit):p.check_part==='point_change'?p.point_change==='unchanged':close(p.final_estimate,limit)&&p.point_change==='unchanged';
      }else{
        const [left,right]=p.observations;
        if(!left||!right||!Number.isFinite(left.x)||!Number.isFinite(right.x)||left.x>=a||right.x<=a
          ||a-left.x>1||right.x-a>1||!close(left.fx,fn(left.x))||!close(right.fx,fn(right.x)))return null;
        value.correct=close(p.final_estimate,limit);
      }
      value.comparisonCount=v2?4:2;value.completionStage=p.check_part||'trend_point';
      value.predictionMismatch=Number.isFinite(p.initial_estimate)&&!close(p.initial_estimate,limit);
    }else if(point==='GH-02-K02'){
      const observation=type==='courseware_observable_evidence_captured'&&d.evidence_scope==='native_left_right_comparison_v1';
      const classification=v2&&type==='courseware_challenge_result'&&d.evidence_scope==='native_left_right_classification_v2';
      if((!observation&&!classification)
        ||!numbers([p.a,p.epsilon,p.left_x,p.right_x,p.left_y,p.right_y],6)
        ||![0,1,2,3].includes(p.mode)||Math.abs(p.a)>3||p.epsilon<.05||p.epsilon>.5
        ||!close(p.left_x,p.a-p.epsilon)||!close(p.right_x,p.a+p.epsilon))return null;
      const fn=x=>p.mode===0?x+p.a:p.mode===1?x+(x<p.a?2:-1):p.mode===2?1/Math.abs(x-p.a):x+1;
      if(!close(p.left_y,fn(p.left_x))||!close(p.right_y,fn(p.right_x)))return null;
      value.kind='observation';value.completed=false;
      value.comparisonGroup=[0,3].includes(p.mode)?'same':p.mode===1?'different':'unbounded';
      value.completionStage='observe:'+value.comparisonGroup;
      if(classification){
        if(!['same','different','unbounded'].includes(p.judgment))return null;
        // An optional, learner-selected basis describes this submission only.
        // Older receipts carry just the judgment. Grading uses the samples.
        const {mode,a,epsilon,left_x,right_x,left_y,right_y,judgment,basis}=p;
        value.observed={mode,a,epsilon,left_x,right_x,left_y,right_y,judgment};
        if(['each','average','point'].includes(basis))value.observed.basis=basis;
        value.kind='attempt';value.correct=p.judgment===value.comparisonGroup;
        if(p.verification==='limit_point_v1'){
          if(!['each','average','point'].includes(basis))return null;
          value.observed.verification=p.verification;
          value.correct=value.correct&&basis==='each';
          if(basis!=='each')value.misconceptionCode=basis==='point'?'point_equals_limit_trap':'average_equals_limit_trap';
        }
        value.completionStage='class:'+value.comparisonGroup;
      }
    }else if(point==='GH-02-K03'){
      if(type!=='courseware_challenge_result'||d.evidence_scope!=='openmaic_game_attempt'
        ||d.feedback_version!=='openmaic-continuity-repair-r40'||!Array.isArray(p.values)||p.values.length!==3
        ||!numbers(p.values.slice(0,2),2))return null;
      if(p.round===0&&p.task==='repair_decision'&&['can','cannot'].includes(p.values[2]))value.correct=p.values[0]===-1&&p.values[1]===4&&p.values[2]==='cannot';
      else if(p.round===1&&p.task==='repair_value'&&numbers(p.values,3))value.correct=p.values.every(x=>x===5);
      else return null;
      value.completionStage=p.task;
    }
    return value;
  }
  function summarizeOriginal(point,events){
    const records=events.map(entry=>({entry,value:verifyOriginalEvent(point,entry.data||{},entry.eventType)})).filter(item=>item.value);
    if(!records.length)return null;
    const latest=records.at(-1),v=latest.value;
    const scoped=records.filter(r=>r.value.sceneVersion===v.sceneVersion);
    if(v.sceneVersion===originalVersion){
      const required=point==='GH-02-K01'&&scoped.some(r=>splitTableStages.includes(r.value.completionStage))?splitTableStages:requiredOriginalStages[point],stages=new Map(),admitted=[];
      const finishedStages=new Set();
      const observedModes=new Map();
      const readingKey=p=>JSON.stringify([p.mode,p.a,p.epsilon,p.left_x,p.right_x,p.left_y,p.right_y]);
      for(const item of scoped){
        const x=item.value;
        if(point==='GH-02-K02'&&x.kind==='observation'){observedModes.set(readingKey(x.observed),item.entry);continue;}
        if(!required.includes(x.completionStage))continue;
        // A simulation classification must follow a real observation of this
        // mode on the same parameter values; a standalone judgment cannot pass.
        if(point==='GH-02-K02'){
          item.observation=observedModes.get(readingKey(x.observed));
          if(!item.observation)continue;
        }
        const previousStage=required[required.indexOf(x.completionStage)-1];
        if(point!=='GH-02-K02'&&previousStage&&!finishedStages.has(previousStage))continue;
        item.admitted=true;
        stages.set(x.completionStage,x);admitted.push(item);
        // A wrong attempt is evidence for help and retries, never a pass.
        if(x.correct===true)finishedStages.add(x.completionStage);
      }
      const completed=required.every(stage=>finishedStages.has(stage)),correct=completed?true:null;
      const groups=new Set(scoped.filter(r=>r.value.kind==='observation').map(r=>r.value.comparisonGroup));
      const verifiedAttempt=v.kind==='attempt'&&stages.get(v.completionStage)===v;
      return {...v,completed,correct,latestCorrect:verifiedAttempt?v.correct:null,verifiedAttempt,stageCount:finishedStages.size,requiredCount:required.length,requiredStages:required,
        comparisonCount:point==='GH-02-K02'?groups.size:Math.max(stages.size,v.comparisonCount||1),
        comparisonVerified:point==='GH-02-K02'?groups.size>=2:stages.size>=2||v.comparisonCount>=2,
        reflectionEligible:point==='GH-02-K02'&&groups.size>=2&&!completed,records:scoped,completedStages:[...finishedStages],
        stageAttempts:[...stages.values()],independentMastery:independentMastery(admitted)};
    }
    if(point==='GH-02-K02'){
      const groups=new Set(scoped.map(r=>r.value.comparisonGroup));
      const completed=groups.has('same')&&groups.has('different');
      return {...v,completed,latestCorrect:null,verifiedAttempt:false,comparisonCount:groups.size,comparisonVerified:completed,reflectionEligible:completed,records:scoped};
    }
    return {...v,comparisonCount:v.comparisonCount||1,comparisonVerified:v.comparisonCount>1,
      latestCorrect:v.correct,verifiedAttempt:true,reflectionEligible:false,records:scoped};
  }
  // The full stream lives in the event log. A resumable draft also needs
  // the first attempt, the first verified pass and the exact matching reads.
  function boundedOriginalDraft(point,events){
    if(events.length<=160)return events;
    const summary=summarizeOriginal(point,events);
    if(summary?.sceneVersion!==originalVersion)return events.slice(-160);
    const keep=new Set(events.slice(-135)),first=new Set(),passed=new Set(),latestReadings=new Map();
    for(const {entry,value,admitted,observation} of summary.records){
      if(value.kind==='observation')latestReadings.set(value.comparisonGroup,entry);
      if(!admitted)continue;
      const stage=value.completionStage;
      if(first.has(stage)&&(!value.correct||passed.has(stage)))continue;
      first.add(stage);
      if(value.correct)passed.add(stage);
      if(observation)keep.add(observation);
      keep.add(entry);
    }
    for(const reading of latestReadings.values())keep.add(reading);
    return events.filter(entry=>keep.has(entry));
  }
  function firstPassMastery(summary){
    if(!summary?.completed||summary.correct!==true||summary.sceneVersion!==originalVersion)return false;
    return summary.requiredStages.every(stage=>
      summary.records.find(record=>record.value.kind==='attempt'&&record.value.completionStage===stage)?.value.correct===true);
  }
  function evidence(point,payload,scope){
    const task=definitions[point];
    if(!task||!payload||payload.evidence_scope!==scope||payload.task_version!==version||payload.task_id!==task.id
      ||typeof payload.attempt_id!=='string'||!payload.attempt_id||payload.attempt_id.length>100)return null;
    const p=payload.parameters;
    if(!p||!task.predictions.some(x=>x.id===p.prediction)||!Array.isArray(p.comparison)||p.comparison.length>task.conditions.length)return null;
    const selected=new Set();
    const valid=p.comparison.every(entry=>{
      const match=task.conditions.find(c=>c.id===entry?.condition);
      if(!match||selected.has(match.id)||!Array.isArray(entry.values)||entry.values.length!==match.values.length
        ||!match.values.every((value,index)=>value===entry.values[index]))return false;
      selected.add(match.id);
      return true;
    });
    if(!valid)return null;
    const conditions=task.conditions.filter(c=>selected.has(c.id));
    const groupCount=new Set(conditions.map(c=>c.group)).size;
    const completed=task.groups.every(group=>conditions.some(c=>c.group===group));
    const predictionMismatch=p.prediction!=='uncertain'&&p.prediction!==task.predictionForCorrect;
    return {observation:conditions.length>=2,comparisonCount:conditions.length,groupCount,completed,predictionMismatch,topic:task.topic,taskId:task.id,attemptId:payload.attempt_id};
  }
  function verifyObservation(point,payload){
    const result=evidence(point,payload,observationScope);
    return result?.completed?result:null;
  }
  function verifyAttempt(point,payload){
    const result=evidence(point,payload,attemptScope);
    const task=definitions[point],verification=payload?.parameters?.verification;
    if(!result?.completed||!task.answers.some(a=>a.id===verification))return null;
    return {...result,correct:verification===task.correct,verification};
  }
  const perspectiveCollisions = {
    'GH-01-K01': '试了两个数，结果刚好一样。换一个还没试过的输入，两条规则还会撞上同一个数吗？',
    'GH-01-K02': '同一条竖线上有空心圈和实心点。你刚才选的高度对应哪个标记？一起看看哪个点记录了这个输入的实际读数。',
    'GH-01-K03': '小车在零线下方也能爬坡。把刚才这段路的两个端点连起来，从左往右看，车往哪边走？',
    'GH-02-K01': '目标点上的读数很醒目。把它单独圈出来，再从两侧各找更近的一行，两列读数各往哪里走？',
    'GH-02-K02': '左边和右边各走各的台阶。只移动中间那个点，两边靠近的高度会跟着变吗？',
    'GH-02-K03': '要把断口接成一笔画，左侧、右侧和点上的读数得对齐。刚才这处断口，你会先比较哪两个读数？'
  };
  const substitutionCollisions = {
    'GH-01-K01': '刚才代入{input}时，两条规则的运算顺序值得对一对。要一起看看各自先算哪一步吗？',
    'GH-01-K02': '刚才标出的点偏离了路线。把横坐标放回规则里，要一起核对是哪一步改变了高度吗？',
    'GH-01-K03': '刚才调整了几处高度。把第一段的起点和终点并排，哪一个更高？',
    'GH-02-K01': '刚才的估计可以用两行读数来核对。左右各挑离目标更近的一行，看看它们是不是朝同一个数靠近。',
    'GH-02-K02': '把刚才选的左右两个位置都往目标挪一格。两侧的读数各朝哪里变了？',
    'GH-02-K03': '拿刚才填的两个侧向读数，从左和从右各沿一次曲线。哪一侧需要再核对？'
  };
  function originalErrorFocus(point, stage, observed = {}) {
    if (stage?.startsWith('reason:') || stage?.startsWith('class:') || point === 'GH-01-K02' && (stage === 'height:2' || observed.rule === 'holeAssigned')) return 'concept';
    if (point === 'GH-02-K01' && observed.point_change && observed.point_change !== 'unchanged') return 'concept';
    if (point === 'GH-02-K03' && (stage === 'repair_decision' || stage === 'repair_value' && observed.values?.[0] === 5 && observed.values?.[1] === 5)) return 'concept';
    return 'slip';
  }
  function perspectiveCollision(point, errorFocus, observed = {}) {
    if(point==='GH-01-K02'&&observed.stageId?.startsWith('height:')&&observed.nextCue)return observed.nextCue;
    if(observed.misconceptionCode==='hollow_circle_as_value')return '沿 x=2 的竖线比较两个标记。哪个标记属于函数在这个输入处的定义？';
    if(observed.misconceptionCode==='point_equals_limit_trap')return '先遮住实心点。从两侧各选两个越来越近的位置，它们的读数各朝哪里走？';
    if(observed.misconceptionCode==='average_equals_limit_trap')return '分别追踪左右两列读数。如果每次平均都相同，能据此说明两列各自趋向同一个数吗？';
    if(point==='GH-01-K01'&&observed.stageId==='reason:1')return '刚才选了一个新添的项。把两个旧输入放回去，这一项会保住原来的输出吗？';
    if(point==='GH-01-K02'&&observed.stageId==='core:verify')return '刚才选了几个巡检点。把同一横坐标的候选高度和路线高度并排，哪些点经得起核对？';
    if(point==='GH-01-K03'){
      if(observed.stageId==='reason:2')return '从左到右看一段折线，你会比较哪两个位置的高度？';
      if(observed.stageId?.startsWith('construction:')&&observed.studentEndpointHeights?.length){
        const below=observed.stageId==='construction:0';
        const firstMismatch=observed.studentEndpointHeights.findIndex(height=>below?height>=0:height<=0);
        if(firstMismatch>=0)return `看第 ${firstMismatch+1} 个端点。它的高度符合折线在横轴${below?'下':'上'}方的要求吗？`;
      }
    }
    if(point==='GH-02-K02'&&errorFocus==='concept'&&observed.mode!==1&&observed.mode!=='跳跃间断'&&observed.stageId!=='class:1')return '刚才给两列读数配了一个判断。分别沿着两列读到最后，它们是朝同一个数靠近、朝不同的数靠近，还是仍在往外走？';
    const input = observed.chosenNewInput ?? observed.values?.[0];
    const line = errorFocus === 'slip' ? substitutionCollisions[point] : perspectiveCollisions[point];
    return line?.replace('{input}', Number.isFinite(input) ? ' x = ' + input + ' ' : '同一个输入')
      || '把刚才的操作和提交结果并排看。你想先核对哪一步？';
  }
  return Object.freeze({validStage,helpMatchesStage,reasonIndex,independentMastery,firstPassMastery,perspectiveCollision,originalErrorFocus,version,observationScope,attemptScope,definitions,verifyObservation,verifyAttempt,originalVersion,legacyOriginalVersion,originalScenes,requiredOriginalStages,verifyOriginalEvent,summarizeOriginal,boundedOriginalDraft});
});
