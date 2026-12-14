(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NativeTaskObservation = api;
})(typeof window === 'undefined' ? null : window, function () {
  'use strict';
  const observation = (misconception, feedback, nextCue) => ({misconception, feedback, nextCue});
  function describe(point, p) {
    switch (point) {
      case 'GH-01-K01': {
        const second = p.round === 1;
        if (p.task === 'outputs') {
          const [x,a,b]=p.values;
          const left=second?3*x-1:2*x+1, right=second?x*x+1:x*x+x+1;
          if (a===left && b===right) return null;
          const labels=second?['丙','丁']:['甲','乙'];
          if (a===right && b===left) return observation('outputs_swapped','这两个读数分别和另一栏的规则相符。','先把两条规则的名字写在算式上方，再把一个输出放回对应的栏。');
          const wrong=[a!==left&&labels[0],b!==right&&labels[1]].filter(Boolean).join('、');
          const name=a!==left?labels[0]:labels[1];
          const rule=a!==left?(second?'3x−1':'2x+1'):(second?'x²+1':'x²+x+1');
          return observation('output_calculation','在你选的输入处，'+wrong+'栏的数和对应算式还没对上。',`把 ${x} 代入${name}的规则 ${rule}，先核对乘方或乘法。`);
        }
        if (p.values[0]===0) return null;
        if (second) return p.values[0]===1 ? observation('reconstructed_rule','你选的项能保留旧记录。新输入处还要与另一条已有规则比较。','把新增项与原规则相加，把新式子和丁的式子并排看。') : observation('old_sample_changed','这项在一个旧输入处仍有非零的值。','把两个旧输入分别代入你选的新增项条件，圈出会变成零的因子。');
        return p.values[0]===1 ? observation('same_rules','你选的理由要在每个输入处都成立。新的一行能支持它吗？','把你记录的新输入那一行和两行旧记录放在一起，逐行比较。') : observation('different_rules_as_error','两栏的计算都已核对。再想想，使用两条不同规则计算时，结果一定要相同吗？','把新输入的两次计算和各自的公式一一对照，再比较结果。');
      }
      case 'GH-01-K02': {
        const i=p.case_index??0;
        const expected=[5,4,1][i];
        if (i===0 && p.rule_outputs) {
          const [line,curve]=p.rule_outputs;
          if (line===6 && curve===5) return observation('rules_swapped','两个结果放反了。','第一格对应直线，第二格对应含平方的规则。把算式和格子逐一对照。');
          if (line===5 && curve!==6) return observation('second_rule','第一格算对了。再检查第二格的平方和加法。','第二格按 y = x² + 2 计算。先把同一个 x 相乘，再加 2。');
          if (line!==5 && curve===6) return observation('first_rule','第二格算对了。再检查第一格的乘法和加法。','第一格按 y = 2x + 1 计算。先把横坐标乘 2，再加 1。');
        }
        if (i===2 && Number.isFinite(p.nearby_height)) {
          if (p.nearby_height===1 && p.height===4) return observation('markers_swapped','两个高度填反了。','第一格读空心圈，第二格读实心点。分别沿水平网格线读纵轴。');
          if (p.nearby_height!==4 && p.height===1) return observation('hole_reading','实心点的高度读对了。第一格还要再看一次。','从空心圈的中心沿水平网格线向左，读出它在纵轴上对应的刻度。');
          if (p.nearby_height===4 && p.height!==1) return observation('solid_reading','空心圈的高度读对了。再检查第二格。','第二格填实心点的高度。从实心点向左平移到纵轴，读出刻度。');
        }
        if (p.height===expected || p.method==='drag'&&p.aligned===true&&Math.abs(p.height-expected)<=.5) return null;
        if (i===2 && p.height===4) return observation('hitHole','你对准了曲线上的空心圈。它标出了曲线在这里留空的位置。','沿同一条竖线找到实心点，从它水平移向纵轴读刻度。');
        if (i===2) return observation('offCurve','这个高度没有落在目标竖线上的实心点。','找到实心标记后，手指横着移到纵轴，看它和哪条刻度线齐平。');
        if (i===1 && p.height<0) return observation('square_sign','你填的高度在零线下方，横坐标带着负号参与了两次相乘。','把平方写成两个相同的带括号因子，先判断乘积的符号。');
        return observation('offCurve','你填的高度和图上这个点的高度不同。',i===0?'第一格把横坐标乘 2 再加 1。第二格先算平方再加 2。':'把同一个输入写两次，相乘后沿纵轴找对应刻度。');
      }
      case 'GH-01-K03': {
        if (p.task==='reason') return p.values[0]==='B'?null:p.values[0]==='A'?observation('sign_implies_direction','这句话只用端点在零线哪一侧来判断方向。','让两个端点留在零线同一侧，只移动右端，看能画出哪几种方向。'):observation('input_implies_direction','这句话比较的是横坐标的符号。回看折线两端的高度。','固定两个横坐标，交换两端的高度，再沿线从左往右走一次。');
        const below=p.round===0, segment=p.values.slice(0,p.round===3?4:3);
        const bad=segment.findIndex(y=>below?y>=0:y<=0);
        if(bad!==-1)return observation('sign_error',`第 ${bad+1} 个端点还没有落在横轴${below?'下':'上'}方。`,'先沿横轴逐个检查端点的位置，再看第一段的方向。');
        const incorrect=p.round===3?segment[2]!==segment[1]||segment[3]>=segment[2]:below?segment[1]<=segment[0]:segment[1]>=segment[0];
        return incorrect?observation('direction_error',p.round===3?'四点都在零线上方。再沿中间一段和最后一段依次检查方向。':`端点都在零线${below?'下':'上'}方。第一段从左到右的方向还没对上。`,'先固定这一段的左端，再向右端画箭头，对照两端的高度。'):null;
      }
      case 'GH-02-K01': {
        const target=[2,0,4][p.func_index], limit=[4,1,.25][p.func_index];
        if (p.point_change && (p.final_estimate===-1 || p.point_change==='new_point')) return observation('point_confused_with_trend','改点题里的新读数只放在正中央。看看你记录的四个邻近位置。','遮住正中央，分别从左、右两边读你取到的近处输出。');
        if (Math.abs(p.final_estimate-limit)>=1e-6) return p.final_estimate===target?observation('input_instead_of_output','你填的数和输入正在靠近的位置相同。表里还有一列输出。','指着输出列，先比较左侧两行，再比较右侧两行。'):observation('trend_estimate','你估的数和两侧较近的输出还没对上。','在数轴上标出左右两条近处读数，再把你的估计也标上去。');
        return p.point_change==='uncertain'?observation('point_change_unsure','你已经找到了附近的趋势，改点的判断还可以再核对。','只动中央那一个读数，逐个检查四个取样位置是否也被改动。'):null;
      }
      case 'GH-02-K02': {
        const validBasis=p.verification!=='limit_point_v1'||p.basis==='each';
        if (!p.judgment || validBasis&&p.judgment===(p.mode===1?'different':p.mode===2?'unbounded':'same')) return null;
        if (p.basis==='average') return observation('averaged_sides','你选了用左右读数的平均数来判断。平均后只剩一个数。','先各留一列原始读数，再看取样点靠近时两列各自走向哪里。');
        if (p.basis==='point') return observation('point_confused_with_trend','你选的依据是正中间那一点。蚂蚁停下的位置分别在它两边。','分别读出两只蚂蚁经过的高度，再看距离缩小时发生了什么。');
        if (p.mode===2) return observation('finite_vs_growing','两只蚂蚁最后一次读数很接近。再比较每只蚂蚁先后读到的高度。','把停止距离调小，沿同一侧比较前后两次的高度。');
        return observation('side_trends',p.judgment==='different'?'你选了两侧不同。最后两个取样点本来就还有一段距离。':'你选的情形需要同时符合左边和右边的变化。','左右各记两个距离不同的读数，看每一侧靠近时的变化。');
      }
      case 'GH-02-K03': {
        const [left,right,fix]=p.values, jump=p.task==='repair_decision';
        if (left!==(jump?-1:5)) return observation('left_reading','第一格填的是左侧读数，它和左边的规则还没对上。','在左边找两个靠近断口的输入，按左侧规则比较输出。');
        if (right!==(jump?4:5)) return observation('right_reading','左侧读数已经对上，右边要用另一条规则。','沿着断口右侧靠近，把右边式子的输出和第二格对照。');
        if (jump && fix==='can') return observation('single_point_repair','两侧读数都对上了。你选的修法只会移动中间一个点。','用手指同时指住两边的端点，想想只移动中间点需要对齐哪两处。');
        if (!jump && fix!==5) return observation('repair_mismatch','前两格的读数已经对齐，你补的点和两端还没接上。','用手指沿左侧曲线走到断口。要碰到你补的点，手指还需要往上或往下挪吗？');
        return null;
      }
      default: return null;
    }
  }
  return {describe};
});
