(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.CoreAdvancedChallengeContent = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const version = 'extension-challenges-v1';
  const number = (id, label, min = -100, max = 100) => ({id, label, type:'number', min, max});
  const choice = (id, label, options) => ({id, label, type:'choice', options});
  const tasks = {
    'GH-01-K01': {
      title:'设计第三条规则',
      prompt:'已知规则 g(x)=x²+1。设计 h(x)=g(x)+k(x+2)(x−3)，让输入 −2 和 3 的结果保持原样，而输入 0 的结果发生改变。',
      fields:[choice('k','选择一个 k',[['-3','−3'],['-2','−2'],['-1','−1'],['1','1'],['2','2'],['3','3']]),number('value','h(0) 的输出')],
      correct:a=>a.value===1-6*a.k,
      feedback:'输入 −2 或 3 时，新增积为 0。输入 0 时，新增积为 −6k。只要 k 不为 0，有限样本就可以保持一致，同时出现新的反例。',
      answer:'任取非零整数 k，h(0)=1−6k，例如 k=1 时 h(0)=−5。'
    },
    'GH-01-K02': {
      title:'改变整张图像',
      prompt:'点 P(−2,−3) 在 y=2x+1 上。先将整个图像沿横轴翻转，再整体向右平移 3 格。原点 P 会移动到哪里？新图像对应哪条规则？',
      fields:[number('x','新点的横坐标'),number('y','新点的纵坐标'),choice('rule','新规则',[['a','y=−2(x−3)−1'],['b','y=−2(x+3)−1'],['c','y=2(x−3)+1']])],
      correct:a=>a.x===1&&a.y===3&&a.rule==='a',
      feedback:'沿横轴翻转使纵坐标变号，右移 3 格使横坐标增加 3。新规则为 −f(x−3)。',
      answer:'P′(1,3)，y=−2(x−3)−1。'
    },
    'GH-01-K03': {
      title:'一条路线，四项约束',
      prompt:'从负值出发构造四个连续端点。第一段下降并保持负值，第二段越过横轴到正值，第三段水平。终点比起点高 5。调整四个高度，看能否同时满足要求。',
      fields:[number('y0','起点',-8,8),number('y1','第二点',-8,8),number('y2','第三点',-8,8),number('y3','终点',-8,8)],
      graph:'route', initial:{y0:'-3',y1:'-3',y2:'1',y3:'1'},
      correct:a=>a.y0<0&&a.y1<a.y0&&a.y2>0&&a.y3===a.y2&&a.y3-a.y0===5,
      feedback:'四个要求要同时成立。把正负位置与相邻两点的增减分开，再计算终点与起点的高度差。',
      answer:'例如 −3、−5、2、2；所有满足四项条件的构造均可。'
    },
    'GH-02-K01': {
      title:'显示器重新校准',
      prompt:'原设备在 x=2 附近的输出趋向 5，恰好 x=2 时读数为 −2。新设备将每个输出 y 转换为 2y−1。判断新设备的附近趋势和这一刻的真实读数。',
      table:[['位置','左侧接近','恰好在点上','右侧接近'],['原读数','4.8','−2','5.2']],
      fields:[number('limit','附近趋势'),number('point','这一刻的读数')],
      correct:a=>a.limit===9&&a.point===-5,
      feedback:'附近的输出分别转换为 8.6 和 9.4，继续靠近 9。点上的 −2 单独转换为 −5。',
      answer:'趋向 9，点值为 −5。'
    },
    'GH-02-K02': {
      title:'两侧读数的平均会怎样',
      prompt:'原信号在同一个目标位置的左侧趋向 2、右侧趋向 4。新设备每次在左右对称位置各取一个读数，再求平均。距离不断缩小时，平均读数趋向多少？这能说明原信号的双侧极限存在吗？',
      fields:[number('mean','平均读数的趋势'),choice('exists','原信号的双侧极限',[['yes','存在，两次读数的平均有固定趋势'],['no','不存在，两侧原读数趋向不同的数']])],
      correct:a=>a.mean===3&&a.exists==='no',
      feedback:'新设备平均的是两个不同位置的值，平均值趋向 3。原信号自身的左右极限仍分别为 2 和 4。',
      answer:'平均趋向 3；原信号双侧极限不存在。'
    },
    'GH-02-K03': {
      title:'从单点修复到规则修复',
      prompt:'一个信号左侧趋向 3、右侧趋向 5，目标点实测值为 1。现在你可以给右侧所有读数统一加一个数，也可以替换目标点的值。怎样让三项一致？',
      fields:[number('offset','右侧统一加上的数',-8,8),number('point','替换后的目标点值',-8,8)],
      graph:'repair', initial:{offset:'0',point:'1'},
      correct:a=>a.offset===-2&&a.point===3,
      feedback:'左侧保持 3。让右侧的 5 加上 −2 后也趋向 3，再让目标点取值 3，三项就一致了。',
      answer:'右侧加 −2，点值改为 3。'
    }
  };
  function grade(point, raw) {
    const task=tasks[point];
    if(!task||!raw||typeof raw!=='object')return null;
    const answer={};
    for(const field of task.fields){
      const value=raw[field.id];
      if(value==null||String(value).trim()==='')return null;
      if(field.type==='number'||field.id==='k'){
        const numeric=Number(value);
        if(!Number.isFinite(numeric)||(field.min!=null&&numeric<field.min)||(field.max!=null&&numeric>field.max))return null;
        if(field.type==='choice'&&!field.options.some(o=>o[0]===String(value)))return null;
        answer[field.id]=numeric;
      }else{
        if(!field.options.some(o=>o[0]===String(value)))return null;
        answer[field.id]=String(value);
      }
    }
    return {correct:task.correct(answer),answer};
  }
  return Object.freeze({version,tasks,grade});
});
