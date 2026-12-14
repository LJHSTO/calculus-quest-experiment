(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.CoreAdvancedChallengeContent = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const version = 'extension-challenges-v3';
  const number = (id, label, min = -100, max = 100) => ({id, label, type:'number', min, max});
  const choice = (id, label, options) => ({id, label, type:'choice', options});
  const condition = (id, label, test, cue) => ({id, label, test, cue});
  const transformedRules = {
    b:{label:'y = −2(x + 3) − 1',slope:-2,intercept:-7},
    c:{label:'y = 2(x − 3) + 1',slope:2,intercept:-5},
    a:{label:'y = −2(x − 3) − 1',slope:-2,intercept:5}
  };
  const display = value => String(value).replace('-', '−');
  // Remove the binary subtraction residue from ordinary decimal heights.
  const rise = a => Number((a.y3 - a.y0).toPrecision(15));
  function riseCalculation(a) {
    const start = a.y0 < 0 ? `(${display(a.y0)})` : display(a.y0);
    return `${display(a.y3)} − ${start} = ${display(rise(a))}`;
  }
  const tasks = {
    'GH-01-K01': {
      title:'保留两个点，改变一个输出',
      keyFact:'新增项在 −2 和 3 处为零，在 0 处等于 −6k。',
      prompt:'从 g(x)=x²+1 出发，构造 h(x)=g(x)+k(x−r)(x−s)。保留 x=−2 和 3 的原输出，在 x=0 产生一个不同输出。填出 r、s、k 与 h(0)。',
      fields:[number('r','因子 x−r 中的 r'),number('s','因子 x−s 中的 s'),choice('k','选择一个 k',[['-3','−3'],['-2','−2'],['-1','−1'],['0','0'],['1','1'],['2','2'],['3','3']]),number('value','h(0) 的输出')],
      conditions:[
        condition('keep_negative','保留 x = −2 时的输出',a=>a.k===0||a.r===-2||a.s===-2,'把 −2 代入两个因子，检查新增项是否为零。'),
        condition('keep_positive','保留 x = 3 时的输出',a=>a.k===0||a.r===3||a.s===3,'把 3 代入两个因子，检查新增项是否为零。'),
        condition('change_zero','改变 x = 0 时的输出',a=>a.k!==0&&a.r!==0&&a.s!==0,'在 x = 0 时，检查 k 和两个因子中是否有一个为零。'),
        condition('computed_output','h(0) 与所填公式一致',a=>a.value===1+a.k*a.r*a.s,'把 0 代入你填的公式，分别算出原函数和新增项，再相加。')
      ],
      feedback:'输入 −2 或 3 时，新增积为 0。输入 0 时，新增积为 −6k。只要 k 不为 0，有限样本就可以保持一致，同时出现新的反例。',
      answer:'r、s 分别取 −2 和 3，次序不限。k 取非零整数，h(0)=1−6k。',
      invitation:'能不能让一条新规则在两个已知输入处保持原样，却在另一个输入处给出不同输出？',
      followup:'分别核对两个旧输入和新输入。新旧输出的差，就是你加上的那一项。',
      hints:{
        L2:'想一想：新增项什么时候会改变原来的输出？',
        L3:'先检查两个旧输入会让哪个因子变成零，再把新输入代入两部分，比较新旧输出。',
        L5:'例如，要保留输入 4 时的输出，可以加上含有 (x − 4) 的项。把这个思路用到题目的两个旧输入上。'
      }
    },
    'GH-01-K02': {
      title:'翻转再平移，空心圈和实心点去了哪里？',
      prompt:'原图中，直线 y = 2x + 1 在 x = −2 处留空，另设 f(−2) = 2。把整张图先沿横轴翻转，再向右平移 3 个单位。填出两个标记的新位置，并选出变换后的直线规则。',
      graph:'transform',
      original:{x:-2,hole:-3,point:2,rule:{label:'y = 2x + 1',slope:2,intercept:1}},
      rules:transformedRules,
      fields:[number('x','两个标记的新横坐标'),number('hole','新空心圈的高度'),number('point','新实心点的高度'),choice('rule','变换后的直线规则',Object.entries(transformedRules).map(([id,rule])=>[id,rule.label]))],
      conditions:[
        condition('shift','右移后的横坐标',a=>a.x===1,'从原来的横坐标开始，向右数移动的格数。'),
        condition('hole','翻转后的空心圈高度',a=>a.hole===3,'先用原直线算出挖去的点有多高，再沿横轴翻转。'),
        condition('solid','翻转后的实心点高度',a=>a.point===-2,'实心点从题目另行规定的高度出发，沿横轴翻转。'),
        condition('rule','变换后的附近规则',a=>a.rule==='a','从新位置向左找原来的输入，再把原来的输出变号。')
      ],
      keyFact:'两个标记都移到 x=1。空心圈在 3，实心点在 −2。',
      feedback:'沿横轴翻转后，两个高度都变号。再右移 3 个单位，空心圈落在 (1, 3)，实心点落在 (1, −2)。除 x = 1 外，新规则是 y = −2(x − 3) − 1。',
      answer:'空心圈 (1,3)，实心点 (1,−2)，附近按 y=−2(x−3)−1。',
      invitation:'如果一张图先翻转、再向右平移，原来的点会到哪里？',
      hints:{L2:'把横坐标和纵坐标的变化分开。', L3:'先追踪翻转怎样改变点的纵坐标，再追踪向右移动怎样改变横坐标。最后用新点核对规则。', L5:'例如，点 (4, 2) 沿横轴翻转后变成 (4, −2)。再向右移动两格时，只有横坐标变化。'}
    },
    'GH-01-K03': {
      title:'一条路线，四项约束',
      keyFact:'−3、−1、2、2 同时满足负值上升、跨轴、正值水平和总高度差 5。',
      instruction:'从左到右调整四个点的高度，让折线同时满足四个条件。每个高度可填 −8 到 8 之间的数。',
      fields:[number('y0','起点',-8,8),number('y1','第二点',-8,8),number('y2','第三点',-8,8),number('y3','终点',-8,8)],
      graph:'route', initial:{y0:'-3',y1:'-3',y2:'1',y3:'1'},
      conditions:[
        condition('negative_rise','第一段在横轴下方上升',a=>a.y0<a.y1&&a.y1<0,'比较前两点的高度，右端要更高，同时两点都要低于 0。'),
        condition('cross_axis','第二段从负值跨到正值',a=>a.y1<0&&a.y2>0,'检查第二点和第三点是否分处横轴两侧，且第三点在上方。'),
        condition('level','第三段保持水平',a=>a.y3===a.y2,'比较第三点和终点的高度，看它们是否相同。'),
        condition('total_rise','终点比起点高 5',a=>rise(a)===5,'用终点高度减去起点高度。起点是负数时，记得给它加上括号。')
      ],
      feedback:'三段的方向和位置都符合要求，整条路线的净升高为 5。',
      answer:'例如 −3、−1、2、2；所有满足四项条件的构造均可。',
      invitation:'能不能画一条在零线下上升、再越过横轴、最后保持水平的路线？',
      hints:{L2:'先考虑哪些点必须在横轴上方，哪些点必须在下方。', L3:'先选一个负的起点，再根据总高度差定终点，最后补出中间两个点。', L5:'例如，起点高 −2、终点高 4，总高度差是 4 − (−2) = 6。中间怎样走，由各段的条件决定。'}
    },
    'GH-02-K01': {
      title:'从两次记录反推校准规则',
      keyFact:'标定得到 m = 2、b = −1。附近趋向 9，点值为 −5。',
      prompt:'新设备按 z = m × y + b 把原读数 y 换成新读数 z。根据表中两次标定求 m 和 b。原设备在 x 接近 2 时读数趋近 5，恰好 x = 2 时读数为 −2。分别求新设备的趋势和点值。',
      table:[['标定','原读数 y','新读数 z'],['第一次','1','1'],['第二次','3','5']],
      fields:[number('scale','倍数 m'),number('offset','偏移量 b'),number('limit','校准后的附近趋势'),number('point','校准后的点值')],
      conditions:[
        condition('scale','两次标定的变化量相符',a=>a.scale===2,'分别算出新、旧读数的差，再比较两个差的倍数。'),
        condition('offset','代回第一次标定能得到原结果',a=>a.scale+a.offset===1,'把第一行的 y 和 z 代回你填的式子。'),
        condition('trend','校准后的附近趋势',a=>a.limit===9,'用两行记录核对校准公式，再代入附近读数所趋近的数。'),
        condition('point','校准后的点值',a=>a.point===-5,'用校准公式单独换算恰好 x = 2 时的读数，注意负号。')
      ],
      feedback:'原读数增加 2，新读数增加 4，所以 m = 2。代入第一行得到 b = −1。用 z = 2y − 1 分别换算，附近趋近 9，点值为 −5。',
      answer:'m = 2，b = −1，附近趋近 9，点值为 −5。',
      invitation:'只知道两次标定的记录，你能还原设备规则，再判断它在目标位置和附近的读数吗？',
      hints:{L2:'比较两行记录中两列读数各变化了多少。',L3:'先用变化量求倍数，再代回任一行求偏移量。最后区分附近趋势和目标点的读数。',L5:'例如，原读数从 2 变成 3，新读数从 8 变成 11，倍数是 (11 − 8) ÷ (3 − 2)。再用第一组数找偏移量。'}
    },
    'GH-02-K02': {
      title:'相同的平均读数，能推出相同的极限吗？',
      graph:'sides',figure:{practice:'sides',left:2,right:4},
      keyFact:'平均趋向 3，只有乙的左右极限相等。',
      prompt:'甲、乙两台设备都在目标位置左右两侧等距取样，再算两个读数的平均值。图中是甲的读数变化。乙的左侧读数趋近 3，右侧读数趋近某个有限数。取样位置越来越靠近目标时，两台设备的平均读数趋近同一个数。反推乙的右侧趋势，再判断两个原信号的双侧极限。',
      fields:[number('mean','两台设备的平均读数都趋近多少'),number('right','乙的右侧趋近多少'),
        choice('exists','哪个原信号有双侧有限极限？',[['a','只有甲'],['b','只有乙'],['both','甲和乙都有'],['neither','甲和乙都没有']]),
        choice('basis','判断所用的依据',[['mean','比较甲、乙平均值的趋势'],['pair','分别比较每个信号自身的左右趋势'],['left','比较两个信号的左侧趋势'],['point','核对目标位置的实际取值']])],
      conditions:[
        condition('mean','从甲求平均读数的趋势',a=>a.mean===3,'先把图中的两个趋近值作为一对读数求平均。'),
        condition('right','乙的两侧读数符合平均条件',a=>a.right===3,'用两倍的共同平均值减去乙已知的一侧。'),
        condition('exists','两个原信号的双侧极限判断',a=>a.exists==='b','分别写下甲、乙各自的两个单侧极限。'),
        condition('basis','判断依据与双侧极限的定义相符',a=>a.basis==='pair','想一想一个信号有双侧有限极限需要满足什么条件。')
      ],
      feedback:'甲的平均趋近 (2 + 4) ÷ 2 = 3，但两侧不同。乙右侧趋近 2 × 3 − 3 = 3，与左侧一致。只有乙的双侧极限存在。',
      answer:'平均趋近 3，乙右侧趋近 3。逐个比较左右趋势，只有乙存在双侧有限极限。',
      invitation:'两台设备给出相同的平均趋势，你能还原缺失的读数并判断各自的极限吗？',
      hints:{L2:'先从信息完整的设备入手。',L3:'先求甲的平均趋势，再把乙缺少的一侧设为未知数。最后分别核对两个原信号。',L5:'例如，两个读数的平均趋近 8，已知一侧趋近 6，可以用 2 × 8 − 6 求另一侧。'}
    },
    'GH-02-K03': {
      title:'用一个旋钮同时修复两侧',
      keyFact:'t = 2 时两侧都趋近 3，输入 p = 5 后显示值与两侧一致。',
      prompt:'原信号左侧趋近 1，右侧趋近 7。旋钮调到 t 后，左侧所有读数加 t，右侧所有读数减去 2t。目标点单独输入 p，仪器实际显示 p − t。怎样设置才能让信号连续？请同时写出接合后的高度。',
      fields:[number('offset','旋钮 t（−3 到 3）',-3,3),number('point','目标点输入 p（−5 到 8）',-5,8),number('height','接合后的高度',-8,14)],
      graph:'repair',initial:{offset:'0',point:'1'},
      conditions:[
        condition('offset','两侧调整后趋近相同高度',a=>a.offset===2,'用同一个 t 分别写出左、右两侧调整后的趋近值，再令它们相等。'),
        condition('point','目标点显示值与接合高度一致',a=>a.point-a.offset===a.height,'区分输入的 p 和实际显示的数，再核对接合高度。'),
        condition('height','接合高度与两侧趋势一致',a=>a.height===3,'把旋钮值代回两侧的规则，核对你填写的接合高度。')
      ],
      feedback:'令 1 + t = 7 − 2t，得到 t = 2，两侧都趋近 3。要让 p − 2 = 3，应输入 p = 5。',
      answer:'旋钮 t = 2，输入 p = 5，接合高度为 3。',
      invitation:'一个旋钮同时改变两段曲线和点值，你能把三处调到同一高度吗？',
      hints:{L2:'先找出哪些量由同一个旋钮控制。',L3:'先列出左右趋近值相等的条件，求出旋钮值。再用实际显示规则反推目标点的输入。',L5:'例如，某设备实际显示 p − 1，要显示 6，输入就要比 6 多 1。把输入和显示分开看。'}
    }
  };
  for (const task of Object.values(tasks)) {
    if (task.instruction) task.prompt = task.instruction + task.conditions.map(condition => condition.label).join('，') + '。';
    task.correct = answer => task.conditions.every(condition => condition.test(answer));
  }
  function checks(point, answer) {
    return tasks[point].conditions.map(({id,label,test,cue}) => ({
      id, label, passed:test(answer), cue,
      calculation:id==='total_rise' ? riseCalculation(answer) : ''
    }));
  }
  function numericValue(field, value) {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const text = String(value).trim().replace(/^−/, '-');
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return null;
    const numeric = Number(text);
    if (!Number.isFinite(numeric) || numeric < field.min || numeric > field.max) return null;
    return numeric;
  }
  // Preserve the original scoring keys for exported v2 attempts.
  const previousTasks={
    'GH-02-K01':{fields:[number('limit'),number('point')],correct:a=>a.limit===9&&a.point===-5},
    'GH-02-K02':{fields:[number('mean'),choice('exists','',[['yes'],['no']])],correct:a=>a.mean===3&&a.exists==='no'},
    'GH-02-K03':{fields:[number('offset','',-8,8),number('point','',-8,8)],correct:a=>a.offset===-2&&a.point===3}
  };
  function grade(point, raw, edition=version) {
    if(!Object.hasOwn(tasks,point)||!raw||typeof raw!=='object'||Array.isArray(raw))return null;
    if(edition!==version&&edition!=='extension-challenges-v2')return null;
    const task=edition===version?tasks[point]:previousTasks[point]||tasks[point];
    const answer={};
    for(const field of task.fields){
      const value=raw[field.id];
      if(typeof value!=='string'&&typeof value!=='number')return null;
      if(field.type==='number'){
        const numeric=numericValue(field,value);
        if(numeric===null)return null;
        answer[field.id]=numeric;
      }else{
        if(!field.options.some(o=>o[0]===String(value)))return null;
        answer[field.id]=field.id==='k'?Number(value):String(value);
      }
    }
    return {correct:task.correct(answer),answer};
  }
  function guidance(point, level, followup=false) {
    const task=tasks[point];
    if(!task)return null;
    if(followup)return task.followup||'挑一个还没核对的条件，写下代入前后的两个结果，再比较它们。';
    return task.hints?.[level]||'试着把刚学的关系用到一道新题里。';
  }
  return Object.freeze({version,tasks,grade,checks,numericValue,guidance});
});
