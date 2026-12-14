'use strict';

// Local practice after help. None of these items belong to the shared assessments.
const version = 'functions-limits-stage-checks-20261213-v1';
const items = [];
function add(point, stage, variant, prompt, choices, analysis, figure) {
  const options = choices.map((label, index) => ({value:String(index), label:String(label)}));
  if (new Set(options.map(option => option.label)).size !== options.length) throw new Error(`Duplicate choice for ${stage}`);
  options.push({value:'__unknown__', label:'我不会'});
  items.push({id:`${point}-local-${stage.replace(':','-')}-${variant}-v1`, knowledgePointId:point,
    stage:'after_support', taskStage:stage, difficulty:variant<2?'practice':'transfer', subSkill:stage,
    instrumentVersion:version, prompt, options, answer:'0', analysis, ...(figure?{figure}:{})});
}
for (const [index,n] of [3,5,6,8].entries()) {
  const transfer = index>=2;
  const x = transfer ? -n : n;
  const pair = (a,b) => `${a}、${b}`;
  const first = 2*x+3, second = x*x+2;
  const outputs = [pair(first,second),pair(second,first),pair(first,x*x)];
  for (const stage of ['outputs:0','outputs:1']) {
    const input = stage==='outputs:0'?x:x+1;
    const a = 3*input-2, b = input*input+1;
    add('GH-01-K01',stage,index,`输入 ${input}，先按 3x − 2 算一次，再按 x² + 1 算一次。两个输出依次是多少？`,
      [pair(a,b),pair(b,a),pair(a,b-1)],`两次用的都是 ${input}。乘 3 再减 2 得 ${a}，平方后加 1 得 ${b}。`);
  }
  add('GH-01-K01','reason:0',index,`规则 x + ${n} 和 2x 在输入 ${n} 时都得到 ${2*n}。哪条记录能说明它们并非处处相同？`,
    [`输入 ${n+1}，得到 ${pair(2*n+1,2*n+2)}`,`输入 ${n}，得到 ${pair(2*n,2*n)}`,`输入 ${n+1}，都得到 ${2*n+1}`],
    `把 ${n+1} 代入两条规则，得到 ${2*n+1} 和 ${2*n+2}。只要有一次输出不同，就能区分这两条规则。`);
  add('GH-01-K01','reason:1',index,`给一条规则加上一项，要求输入 ${n} 和 ${n+2} 时输出保持原样，其他输入处输出改变。可以加哪一项？`,
    [`(x − ${n})(x − ${n+2})`,`(x + ${n})(x − ${n+2})`,`(x − ${n})(x + ${n+2})`],
    `在这两个输入处，新增项都应等于零。分别用 x − ${n} 和 x − ${n+2} 作因子就能做到。`);
  add('GH-01-K02','height:0',index,`当横坐标是 ${x} 时，图像 y = 2x + 3 和 y = x² + 2 的高度依次是多少？`,outputs,
    `第一条先乘 2 再加 3，第二条先平方再加 2。两个高度依次是 ${pair(first,second)}。`);
  const offset=transfer?2:0;
  add('GH-01-K02','height:1',index,`在 y = x²${offset?' − 2':''} 的图像上，横坐标是 −${n} 的点有多高？`,
    [n*n-offset,-n*n-offset,2*n-offset],`(−${n}) × (−${n}) = ${n*n}。${offset?`再减 2，得到 ${n*n-2}。`:'两个负数相乘，积为正数。'}`);
  const hollow=transfer?n-2:n+2, solid=transfer?n+2:n-2;
  add('GH-01-K02','height:2',index,`在 x = ${n} 处，图上高度 ${hollow} 的位置画了空心圈，高度 ${solid} 的位置画了实心点。f(${n}) 等于多少？`,
    [solid,hollow,n],`实心点表示实际取到的值，所以 f(${n}) = ${solid}。空心圈只标出留空的位置。`,
    {practice:'readings',x:n,hole:hollow,point:solid});
  for (const stage of ['construction:0','construction:1','reason:2','construction:3']) {
    const below=stage==='construction:0'||stage==='reason:2'&&!transfer;
    const a=below?-n:n, b=below?a+2:a-2;
    const position=below?'下':'上', opposite=below?'上':'下', direction=below?'上升':'下降';
    if(stage==='construction:3'){
      add('GH-01-K03',stage,index,`四个点从左到右的高度依次为 ${n+1}、${n}、${n}、${n-1}。中间一段和最后一段各怎样变化？`,
        ['先水平，再下降','先下降，再水平','先水平，再上升'],`中间两点的高度同为 ${n}，最后一点比它们低 1 格。`,
        {practice:'heights',values:[n+1,n,n,n-1]});
    }else{
      add('GH-01-K03',stage,index,`从左到右，线段的起点高度是 ${a}，终点高度是 ${b}。怎样描述这段线？`,
        [`横轴${position}方，${direction}`,`横轴${opposite}方，${direction}`,`横轴${position}方，${below?'下降':'上升'}`],
        `两个高度都在横轴${position}方。右端比左端${below?'高':'低'} 2 格，所以从左向右${direction}。`,
        {practice:'heights',values:[a,b]});
    }
  }
  for(const stage of ['trend','trend_point','point_change']){
    const change=stage==='point_change';
    add('GH-02-K01',stage,index,`在 x = ${n} 附近，除了目标点本身，都按 y = x + 2 计算。${change?`把 f(${n}) 改成 ${n-1}。`:`已知 f(${n}) = ${n-1}。`}从两边靠近 ${n} 时，输出趋近多少？`,
      [n+2,n,n-1],`在目标点两边，x 越接近 ${n}，x + 2 就越接近 ${n+2}。点上单独规定的数只在 x = ${n} 时取到。`);
  }
  for(const stage of ['class:same','class:different','class:unbounded']){
    const growing=stage==='class:unbounded', same=stage==='class:same';
    const left=n, right=same?n:n+2;
    const rules=growing?`离目标的距离为 d 时，两侧的读数都是 ${n} ÷ d。距离 d 从正数不断减小到接近 0。`:
      `x < 0 时按 x + ${left} 计算，x > 0 时按 ${right} − x 计算。让 x 从左右两侧靠近 0。`;
    const labels=['两侧靠近同一个有限数','两侧靠近不同的有限数','两侧都增大且没有上限'];
    const key=growing?2:same?0:1;
    add('GH-02-K02',stage,index,rules+'两侧各有什么趋势？',[labels[key],...labels.filter((_,i)=>i!==key)],
      growing?'距离每减半一次，读数就翻倍。两边虽然相等，但都不会稳定在有限数附近。':`左侧的 x + ${left} 靠近 ${left}，右侧的 ${right} − x 靠近 ${right}。比较这两个数就能判断。`);
  }
  add('GH-02-K03','repair_decision',index,`一个断口的左侧靠近 ${n}，右侧靠近 ${n+2}。现在只允许移动中间的实心点，能把两边接起来吗？`,
    ['不能，两端高度不同',`能，移到中间的 ${n+1}`,`能，对准左端的 ${n}`],`要接上两侧，中间点得同时在 ${n} 和 ${n+2}。这两个高度不同，只移一个点做不到。`,
    {practice:'sides',left:n,right:n+2});
  add('GH-02-K03','repair_value',index,`x 从两侧靠近 ${n} 时，输出都靠近 ${n+2}。现有 f(${n}) = ${n-1}。要使图像在这里连续，点的高度应改成多少？`,
    [n+2,n-1,n],`连续要求点的高度和两侧共同靠近的数一致，因此要把点移到 ${n+2}。`,
    {practice:'sides',left:n+2,right:n+2,point:n-1});
}
module.exports={version,items};
