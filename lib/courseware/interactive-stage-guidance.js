'use strict';

const core = require('../../app/shared/core-learning-task');
const sceneGuide = require('./scene-support-guidance');
const mathCheck = require('../assistant-math-check-r18');
const stageExamples = require('../../app/shared/stage-examples');

const version = 'interactive-stage-guidance-v3';
const asksForResult = /直接.{0,8}(答案|结果|告诉)|(?:填|选)哪|填几|填什么|选什么|正确选项|帮我算|答案|纵坐标.{0,4}(多少|几)|修补值.{0,4}(多少|几)/;
const normalize = text => String(text || '').normalize('NFKC').replace(/[\s，。！？、；：,.?!]/g, '');
const parts = text => String(text || '').match(/[^。！？\n]+[。！？]?/g) || [];
const examples = {
  'GH-01-K01':'另取两条规则 x+10 和 2x，输入 10 时都得到 20，换成 11 时只需比较两次代入的结果。',
  'GH-01-K02':'另看点 (3, 7)。用 3 代入 y = 2x + 1 得到 7，和点的纵坐标相同。',
  'GH-01-K03':'另看一段路，从左到右高度由 −18 变成 −12，终点更高，两端都在零线下。',
  'GH-02-K01':'另一张表中，左侧输出从 17.8 到 17.98，右侧从 18.2 到 18.02，正中央的读数可以单独记一栏。',
  'GH-02-K02':'另一个路口左侧高度从 11.8 到 11.98，右侧从 12.2 到 12.02，两串数都更接近 12。',
  'GH-02-K03':'另有两段轨道都接向高度 18，要放一块连接板，可以先用尺子比较板面和两端的高度。'
};

// Every move leaves the final entry or choice to the student. Only verified
// numeric conditions and authored rule labels are interpolated in these moves.
function moves(scope, stage, observed = {}) {
  const set = (hint,step,check,example=examples[scope]) => ({hint:observed.nextCue || hint,step,check,example:stageExamples.example(stage)?.text||example});
  if(stage==='extension'){
    const advanced=require('../../app/shared/core-advanced-challenge');
    if(observed.nextCue){
      return {hint:observed.feedback,step:observed.nextCue,check:'调整后再核验一次，看看其余条件是否仍然满足。',
        example:observed.feedback+advanced.guidance(scope,'L5')};
    }
    return set(advanced.guidance(scope,'L2'),advanced.guidance(scope,'L3'),advanced.guidance(scope,'L3',true),advanced.guidance(scope,'L5'));
  }
  if(stage?.startsWith('scene:')){
    const guide=sceneGuide(scope,stage.slice(6));
    if(guide)return set(guide.focus,...guide.steps);
  }
  if(stage?.startsWith('core:')){
    const task=core.definitions[scope];
    const cues={
      'GH-01-K01':['在同一行横着读两台机器的输出。','对照旧输入和新输入的记录，找一行能检验猜想的数据。'],
      'GH-01-K02':['在一行内比较候选高度和路线高度。','按同样的方法再核对另一种符号的横坐标。'],
      'GH-01-K03':['先沿同一段路从左到右比较两端的高度。','再单独看两个高度在零线的哪一侧。'],
      'GH-02-K01':['分别在左侧和右侧各找离目标更近的那一行。','比较这两行的输出，再单独圈出正好取在目标处的读数。'],
      'GH-02-K02':['在同一模式内分别读左近和右近两列。','换一个模式，用同样的两列检查原判断。'],
      'GH-02-K03':['先比较同一个故障的两侧高度。','再看更换中间点后，记录中哪些数发生了变化。']
    }[scope];
    return set(cues[0],cues[1],stage==='core:verify'?'你的选择能解释刚才记录的哪一行？':task.experiment);
  }
  switch(scope){
    case 'GH-01-K01': {
      if(stage==='reason:1')return set('把题面两个旧输入分别代入你选的新增项条件，核对原有输出能否保持。','先标出新增项在哪些输入下等于零。','再用一个新输入，检查整条规则是否与丙、丁都不同。','另一个例子里，新增项 x−8 在输入 8 时等于零，所以原规则在这个位置的输出得以保留。');
      if(stage==='reason:0')return set('把旧记录和新输入的两个输出放在一起，看哪条记录能检验“处处相同”。','先指出两条规则在哪些已试输入上吻合。','新输入的记录能支持你所选理由里的哪一句？');
      const second=stage==='outputs:1',a=second?'丙':'甲',b=second?'丁':'乙';
      const ruleA=second?'3x−1':'2x+1',ruleB=second?'x²+1':'x²+x+1';
      const x=Number.isFinite(observed.chosenNewInput)?observed.chosenNewInput:null;
      const first=!observed.needsRecheck?.[0]?.startsWith(b);
      const cue=x===null?'选一个旧记录以外的输入，用同一个数分别检验两条规则。':
        `把 ${x} 代入${first?a:b}的规则 ${first?ruleA:ruleB}，重新算一次这一项输出。`;
      const substitution=x===null?'同一个输入':x<0?`(${x})`:String(x);
      return set(cue,`先把${first?a:b}式中每个 x 都写成${substitution}，保留原式里的运算符号。`,'按运算顺序先算一项，再和你之前写的那一行对照。');
    }
    case 'GH-01-K02':
      if(stage==='height:2')return set('第一格填空心圈的高度，第二格填实心点的高度。实心点表示函数在这里的实际取值。','从空心圈和实心点分别沿水平网格线向左，在纵轴上读出两个数。','把橙色滑块移到和实心点一样高的位置，核对第二格。');
      if(stage==='height:1')return set('把带负号的横坐标整个放进括号，再按平方规则算高度。','先把平方写成两个相同因子的乘积。','核对乘积的符号，再用纵轴的刻度定位。','另取横坐标 −6，在平方规则里写成 (−6)×(−6)，两负数相乘得到正的高度。');
      return set('两个空用同一个横坐标。第一格按 2x + 1 算，第二格按 x² + 2 算。','第一格先乘 2，再加 1。图上直线的高度可以用来核对这一格。','第二格先把横坐标和它自己相乘，再加 2。');
    case 'GH-01-K03': {
      if(stage==='reason:2')return set('把折线在横轴哪一侧和从左到右高度怎样变化分开比较。','在刚才的路段标出起点和终点。','哪项理由同时解释了你画过的两段路？');
      const heights=observed.studentEndpointHeights;
      const below=stage==='construction:0',extra=stage==='construction:3';
      const sign=below?'下':'上';
      const signWrong=heights?.some(y=>below?y>=0:y<=0);
      const direction=extra?'比较中间两点是否等高，再看最后一段。':`第一段要向${below?'上':'下'}走，先比较左端和右端的高度。`;
      return set(signWrong?`逐个检查端点，哪一个还没有放在横轴${sign}方？`:direction,
        signWrong?direction:observed.misconception==='direction_error'?'把左端和右端的高度按行进顺序写下来，比较第二个数和第一个数。':`先把这一段的各端点放在横轴${sign}方。`,
        '保持左端不动，试着只移动右端，一边移动一边比较两端高度。',
        below?examples[scope]:'另看零线上方的一段路，从左到右由高度 18 走到 12，两点都在零线上方，终点却更低。');
    }
    case 'GH-02-K01': {
      if(stage==='point_change')return set('这一步只改目标点的读数。看看表里哪几行取的是目标点旁边的数。','把恰好取在目标点的一行盖住，比较原来的左右记录。','改完中间一个数，判断趋势时用到的那些读数有变化吗？');
      const left=observed.leftNear||observed.leftObservation;
      const step=left&&Number.isFinite(left.x)?`找到输入 ${left.x} 的左侧记录，对照同侧较远的一行，看输出往哪边走。`:'在目标数的左边和右边各取两个输入。较远的离目标 0.5 到 1，较近的距离大于 0 且不超过 0.25。';
      if(observed.recheckPoint&&!observed.recheckTrend)return set('只改正中央那一格，再看四个邻近位置的输入有没有被改动。','圈出题目让你改的那一个位置。','逐行核对靠近它时用来判断趋势的是哪些读数。');
      return set(step,'把右侧两行也按由远到近排列，对照两列输出靠近的方向。','看左、右两侧较近的输出，估计它们都在靠近哪个数。');
    }
    case 'GH-02-K02': {
      const tune='打开「调整观察参数（可选）」，找到「离目标点 a 的靠近距离」。用 0.10 和 0.05 各运行一次，改好距离后点「启动」。';
      const check='在取样读数表里，从 0.10 读到 0.05，左右两列分别怎么变？用两列各自的变化核对「趋势」和「判断依据」。';
      const hint=stage?.endsWith('unbounded')?'这组要看每一侧的高度会不会稳定在一个有限数附近。'
        :stage?.endsWith('different')?'把左右两列分开，沿各自的曲线读到分界线。'
        :'对照同一情形下的两次取样，再判断左右是否朝同一高度靠拢。';
      const example=stage?.endsWith('unbounded')?'另一个装置按距离的倒数显示高度，距离每减半一次，读数就从 12 翻到 24，再翻到 48。'
        :stage?.endsWith('different')?'另一组左侧读数是 11.8、11.98，右侧是 18.2、18.02，在纵轴上各标一处。'
        :examples[scope];
      return {hint:(observed.nextCue||hint)+' '+tune,step:check,check:'比较时固定情形和目标点，只切换靠近距离。读完表后，回到「选择你看到的情形」核对选项。',example:stageExamples.example(stage)?.text||example};
    }
    case 'GH-02-K03': {
      const side=['左','右'].includes(observed.recheckSide)?observed.recheckSide:'';
      const hint=side?`沿${side}侧曲线向断口移动，先重新读这一侧靠近的高度。`:'把断口左端和右端靠近的高度并排写下。';
      const move='拖动图下的「预览点值」，沿竖直虚线比较实心点和两条曲线的端点。';
      if(stage==='repair_value')return set(hint,move,'把预览点从低处移到两条线的交接后，核对右边表单里的「修复后的 f(1)」。');
      return set(hint,move,'移动实心点后，左右两个空心端点的位置变了吗？再核对「只改 f(2) 能连续吗」。','另一个断口两端分别朝高度 12 和 18 延伸，把连接点放在 12 时，可以先检查哪一端已经接上。');
    }
  }
  return null;
}

function fromOpportunity(scope,sceneType,opportunity) {
  if(!opportunity?.observed)return null;
  const o=opportunity.observed;
  let stageId=o.stageId||opportunity.stageId||opportunity.stage?.stageId;
  if(!stageId&&o.comparison)stageId='core:verify';
  if(!stageId)return null;
  return {scope,sceneType,stageId,observed:o,isUnfinishedInteractiveTask:true,
    invitation:opportunity.invitation||core.perspectiveCollision(scope,opportunity.errorFocus,{...o,stageId})};
}

function nextExample(state,seen) {
  for(let i=0;;i++){
    const matching=stageExamples.example(state.stageId,i+1);
    if(matching){
      if(!seen.some(s=>s.includes(normalize(matching.text))))return matching.text;
      continue;
    }
    const n=21+3*i;
    const examples={
      'GH-01-K01':`另取输入 ${n}，按“加一”得到 ${n+1}。换成“翻倍”，先写 ${n}×2，再比较两条规则。`,
      'GH-01-K02':state.stageId==='height:2'?`另看横坐标 ${n} 的竖线，空圈画在高度 ${n+4}，实点画在高度 ${n+8}，用手指沿实点横移读纵轴。`:`另看平方规则，输入 −${n} 时先写成 (−${n})×(−${n})，再对照符号和纵轴的方向。`,
      'GH-01-K03':`另一段路从 −${n} 走到 −${n-2}，试着分别画出它与零线的位置和向前走时的方向。`,
      'GH-02-K01':`另一张表的两侧读数分别是 ${n-.1} 和 ${n+.1}，中央单独记为 ${n+3}，先标出哪些读数来自附近。`,
      'GH-02-K02':`另取两串读数，左侧越来越接近 ${n}，右侧越来越接近 ${n+2}，试着在纵轴上分别标出目标。`,
      'GH-02-K03':`另一个断口的两端分别朝高度 ${n} 和 ${n+3} 延伸，试着用同一个高度标记对齐两端。`
    };
    const example=examples[state.scope];
    if(!seen.some(s=>s.includes(normalize(example))))return example;
  }
}

// A learner can ask for a different form for one turn without changing D3.
function requestedLevel(question='',need='') {
  if (/例子对照|数字例子|(?:举|看|给|换|用).{0,12}(?:例子|举例)|举个.{0,6}例|举例/.test(question)) return 'L5';
  if (need==='clarify_concept'||/拆.{0,8}(?:步骤|细|一步)|分[成两]?步|分成.{0,4}步/.test(question)) return 'L3';
  return null;
}

function requestedExampleLead(state, question, reply, history = [], authoredExample = '') {
  if (requestedLevel(question) !== 'L5' || !examples[state?.scope]) return '';

  const exampleText = String(reply).split(/回到(?:你|本|这|原|当前|课件)/)[0];
  const introducesExample = /比如|例如|例子|举例|另[一取看设换]|假设|假如|换[个一]|不妨/.test(exampleText);
  const hasNumbers = /\d|[零二三四五六七八九十百]/.test(exampleText);
  const target = state.observed?.chosenNewInput ?? state.observed?.targetX;
  const inputPattern = /(?:输入|横坐标|x\s*=|(?:换成|替换为|改写成))\s*(?:为|是|取)?\s*([−-]?\d+(?:\.\d+)?|负?[零一二三四五六七八九十]+)/gi;
  const inputs = Array.from(exampleText.matchAll(inputPattern), match => match[1].replace('−', '-'));
  const digit = '零一二三四五六七八九'[Math.abs(target)];
  const chineseTarget = digit && (target < 0 ? '负' : '') + digit;
  const onlyCurrentInput = Number.isFinite(target) && inputs.length > 0
    && inputs.every(value => value === chineseTarget || Number(value) === target);
  if (hasNumbers && !onlyCurrentInput && (introducesExample || (Number.isFinite(target) && inputs.length > 0))) return '';

  const seen = history.map(m => normalize(typeof m === 'string' ? m : m?.role === 'assistant' ? m.content : '')).filter(Boolean);
  const example = authoredExample || moves(state.scope, state.stageId || 'core:verify', state.observed)?.example || examples[state.scope];
  return seen.some(line => line.includes(normalize(example))) ? nextExample(state, seen) : example;
}

function guidance(state,{level='L2',question='',history=[],alternative=false}={}) {
  const m=state&&moves(state.scope,state.stageId,state.observed);
  if(!m)return null;
  const seen=history.filter(Boolean).map(normalize);
  const unused=t=>!seen.some(s=>s.includes(normalize(t)));
  if(/(?:出|做|来|给).{0,6}(?:小题|练习题|一道题|类似题)/.test(question)){
    const n=12+seen.length;
    const practice=({
      'height:0':`同样取 x = ${n-9}，按 2x + 1 和 x² + 2 分别计算，哪个输出更大？`,
      'height:1':`把 x = −${n-8} 代入 y = x²。点在横轴的哪一边？纵坐标是多少？`,
      'height:2':`在 x = ${n} 处，空心圈在高度 ${n-4}，实心点在高度 ${n-2}。函数在这里取哪个值？`,
      'reason:1':`给一条规则加上 (x − ${n})(x − ${n+1})。哪些输入的输出会保持原样？`,
      'construction:1':`起点高 ${n}，终点高 ${n-3}。这段线在横轴哪边？从左向右怎样变化？`,
      'class:same':`左边的数从 ${n-1}.9 变到 ${n-1}.99，右边从 ${n}.1 变到 ${n}.01。两边看起来都在接近哪个数？`,
      'class:unbounded':`距离每减半一次，两边的高度都翻倍，从 ${n} 到 ${n*2} 再到 ${n*4}。一直这样下去，会靠近一个有限数吗？`,
      'repair_decision':`断口左侧靠近 ${n}，右侧靠近 ${n+2}。只移动中间的点，能接上两边吗？为什么？`
    })[state.stageId]||{
      'GH-01-K01':`有两条规则，一条把输入加 ${n}，另一条把输入翻倍。输入 ${n+1} 时，两条规则的输出一样吗？`,
      'GH-01-K02':`另一张图的规则是把输入加 ${n}。输入为 8，该怎样写出这个点的两个坐标？`,
      'GH-01-K03':`一段路的起点高度是 −${n}，终点高度是 −${n-3}。从起点走到终点，高度怎样变化？`,
      'GH-02-K01':`另一张表中，两侧的输出都越来越接近 ${n}，中间一行单独写着 ${n+4}。如果只擦掉中间这一行，哪些读数还可以用来判断附近的趋势？`,
      'GH-02-K02':`一幅新图在路口左侧越来越接近高度 ${n}，右侧越来越接近高度 ${n+2}。该怎样判断两侧有没有共同的趋近值？`,
      'GH-02-K03':`另一条轨道两侧都朝高度 ${n} 靠近，中间的连接点却在高度 ${n+3}。如果只能移动连接点，该怎样让轨道接上？`
    }[state.scope];
    if(practice)return {message:'试一道小题。'+practice,nextStep:''};
  }
  const usedMoves=[m.hint,m.step,m.check,m.example].filter(t=>!unused(t)).length;
  const stuck=/不懂|不明白|不会|为什么|不太懂|拆|算不出|接下来|然后/.test(question);
  const exampleRequest=/例子|举例|对照一个|打个比方/.test(question);
  if(/(?:第二|第2|后面|右边|下面|最后)(?:个|一)?(?:空|格|栏|框)|(?:两个|这两)(?:空|格|栏)/.test(question)){
    if(state.stageId==='height:0')return {message:'第二格填 y = x² + 2 的输出。横坐标和第一格相同，先把它平方，再加 2。',nextStep:''};
    if(state.stageId==='height:2')return {message:'第二格填实心点的纵坐标，也就是 f(2)。从实心点沿网格线向左读纵轴。第一格才是空心圈的高度。',nextStep:''};
    if(state.stageId==='height:1')return {message:'这一组只有一格，填的是 y = x² 的纵坐标。把负号和数字一起放进括号再平方。',nextStep:''};
  }
  let pool=[m.hint,m.step,m.check];
  if(level==='L3' && state.scope==='GH-01-K01' && state.stageId?.startsWith('outputs:'))pool=[m.step,m.check,m.hint];
  if(level==='L3'&&state.stageId==='height:2'&&!state.observed?.nextCue)pool=[m.step,m.hint,m.check];
  if(level==='L1')pool=[m.check,m.step,m.hint];
  if(level==='L5'||level!=='L1'&&((exampleRequest&&seen.length)||stuck&&usedMoves>=2))pool=[m.example,...pool];
  else if(stuck&&usedMoves)pool=[m.step,m.check,m.hint,m.example];
  const concepts=[
    [/纵轴|纵坐标.*(?:意思|怎么读)|刻度.*(?:看|读)/,'纵轴是一条竖直的数轴，从图上的点水平移到纵轴，就能找到它的高度。'],
    [/横坐标.*(?:意思|怎么读)|横轴.*(?:读|看)/,'横坐标写在有序对的第一位，沿水平方向从原点数格，每格的大小看轴上的标数。'],
    [/空心|实心|空点/,'空心圈标出曲线在这里留出的位置，实心点标出这个输入真正取到的位置。'],
    [/负数.*平方|平方.*负|负负/,'平方是把这个数和它自己相乘，负号也要一起放进括号。'],
    [/什么是函数|为什么.*一个输出/,'固定一个允许的输入，按同一条规则应得到一个确定的输出。'],
    [/什么是极限|趋近.*什么意思/,'把输入一步步移近目标，观察附近的输出逐渐靠近什么数，这个数就是我们要找的趋近值。'],
    [/点值.*(?:影响|改变).*(?:附近|趋势|趋近值)/,'在纸上圈出改动的中央行，然后逐行对照左右两侧原来的读数。哪些行跟着变了？'],
    [/平均.*(?:问题|为什么)|为什么.*平均/,'求平均会把两列读数合成一个数。先把左右两列分别画成箭头，看每支箭头朝哪里走。'],
    [/哪些位置能移|只改.*哪些.*动/,'可以拖动的是正中间的补点。把它上下移动一点，留意左右曲线的端点各停在哪里。'],
    [/点值.*(?:意思|哪里)|f\\?\(a\\?\).*什么意思/,'点值是输入恰好等于目标时的输出，在数表里单独看这一行。']
  ];
  const concept=concepts.find(([pattern])=>pattern.test(question))?.[1];
  const facts=mathCheck.questionFacts(question);
  if(facts?.kind==='explicit_polynomial_point'&&!asksForResult.test(question)){
    // Substitution is useful even when the learner asks about the very point
    // they are placing. Leave the computed height and verdict to the learner.
    const taskX=state.observed?.targetX??({'height:0':2,'height:1':-2,'height:2':2})[state.stageId];
    const separate=state.scope==='GH-01-K02'&&Number.isFinite(taskX)&&facts.x!==taskX;
    pool.unshift(separate?mathCheck.explanation(facts):`把你给的横坐标 ${facts.x} 代入式子，先写出还没算完的那一行，再和候选点的纵坐标比。`);
  }else if(facts?.kind==='common_finite_limit_point_value'){
    pool.unshift('把你给出的共同趋近值和单独的点值并排，对照连续需要满足的两个条件。');
  }else if(facts?.kind==='finite_samples_counterexample'){
    pool.unshift('把你给的观测点依次标出来，在两个观测点之间试着多画一个折点。');
  }else if(concept&&!asksForResult.test(question)){
    pool.unshift(concept);
  }else if(state.displayScene==='slide'&&!usedMoves&&!asksForResult.test(question)&&!exampleRequest){
    const c=require('./functions-limits-r10/supports')[state.scope];
    if(c)pool=[level==='L5'?m.example:c.conceptHint,c.selfExplanationPrompt,m.hint,m.step];
  }
  const social=/炸鸡|好饿|食堂|吃饭|想睡|好累|休息|天气|你好|谢谢|无聊/.test(question);
  if(social){
    if(/饿|鸡|饭|食堂/.test(question)){
      const cue=[m.step,m.hint,m.check].flatMap(parts).find(unused);
      if(cue)return {message:'饿了可以先吃点东西。回来后，'+cue,nextStep:''};
    }
    const greeting=/饿|鸡|饭|食堂/.test(question)?'先吃点东西吧。':/谢/.test(question)?'不客气。':'可以先歇一会儿。';
    const invitation='回来时，我们从你刚才停下的这一步继续。';
    return {message:greeting+(unused(invitation)?invitation:'想继续时，把卡住的那一步发给我就好。'),nextStep:''};
  }
  let available=pool.filter(unused);
  if(level==='L5'&&exampleRequest&&!unused(m.example))available=[nextExample(state,seen),...available];
  if(!available.length)available=[m.example,...[m.step,m.check].flatMap(parts)].filter(unused);
  if(!available.length){
    const target=state.stageId?.startsWith('height:')?'读点、列式或找刻度':state.scope.startsWith('GH-02')?'读左侧、读右侧或比较点值':'选条件、列式或核对记录';
    const questions=[`在${target}这几步中，你停在哪里？`,'把你刚写的一行或图上拿不准的位置发来，我们从那里接下去。'];
    available=questions.filter(unused);
    if(!available.length)available=[nextExample(state,seen)];
  }
  if(alternative&&available.length>1&&!concept&&!facts&&!social&&!exampleRequest&&level!=='L5'&&!stuck){
    // Both choices have the configured depth and keep the same unsolved task.
    [available[0],available[1]]=[available[1],available[0]];
  }
  const first=available[0];
  const second=available[1]||'';
  if(level==='L3'||first===m.example)return {message:first,nextStep:second};
  return {message:first,nextStep:first};
}

function text(move) {
  if(!move)return '';
  return move.nextStep&&!move.message.includes(move.nextStep)?move.message+' '+move.nextStep:move.message;
}

module.exports={version,asksForResult,fromOpportunity,guidance,text,requestedLevel,requestedExampleLead};
