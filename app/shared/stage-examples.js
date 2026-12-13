(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StageExamples = api;
})(typeof globalThis === 'undefined' ? null : globalThis, function () {
  'use strict';
  // The explanation and its diagram share the same numbers. All examples use
  // inputs distinct from the unfinished exercise.
  function example(stage, index = 0) {
    const n = 4 + index;
    const make = (text, rows, kind = 'comparison') => ({text, rows, kind});
    switch (stage) {
      case 'outputs:0': case 'outputs:1': case 'reason:0':
        return make(`另看两条规则 x + ${n} 和 2x。输入 ${n} 时都得到 ${2*n}，换成 ${n+1} 时分别得到 ${2*n+1} 和 ${2*n+2}。`,
          [[`输入 ${n}`,`${2*n} 和 ${2*n}`],[`输入 ${n+1}`,`${2*n+1} 和 ${2*n+2}`]]);
      case 'reason:1':
        return make(`另取一项 (x − ${n})(x − ${n+1})。代入 ${n} 或 ${n+1} 时，总有一个因子是零，所以加上这项后原来的两个输出都保留了。`,
          [[`x = ${n}`,'0 × (−1) = 0'],[`x = ${n+1}`,'1 × 0 = 0']]);
      case 'height:0':
        return make(`另取 x = ${n}。第一条规则先乘 2 再加 1，得到 ${2*n+1}。第二条规则先算平方再加 2，得到 ${n*n+2}。`,
          [['2x + 1',`2 × ${n} + 1 = ${2*n+1}`],['x² + 2',`${n} × ${n} + 2 = ${n*n+2}`]]);
      case 'height:1':
        return make(`另取横坐标 −${n}。把整个负数平方，(−${n}) × (−${n}) = ${n*n}，所以这个点在横轴上方。`,
          [['横坐标',`−${n}`],['纵坐标',`(−${n})² = ${n*n}`]]);
      case 'height:2':
        return make(`另看 x = ${n+4} 的竖线。空心圈在高度 ${n+3}，实心点在高度 ${n-1}。这个输入的函数值是 ${n-1}。`,
          [['空心圈',n+3],['实心点',n-1]],'markers');
      case 'construction:0': case 'reason:2':
        return make(`另画一段从 −${n} 到 −${n-2} 的线。两点都在横轴下方，右端仍比左端高 2 格。`,[['左端',`−${n}`],['右端',`−${n-2}`]],'rising');
      case 'construction:1': case 'construction:3':
        return make(`另画一段从 ${n+2} 到 ${n} 的线。两点都在横轴上方，右端比左端低 2 格。`,[['左端',n+2],['右端',n]],'falling');
      case 'trend': case 'trend_point': case 'point_change':
        return make(`另一张表里，左边和右边的输出都越来越接近 ${n+2}，目标点本身的读数是 ${n+5}。把中间一行遮住，再读两侧。`,
          [['从左靠近',`${n+1}.9 → ${n+1}.99`],['正好在目标点',n+5],['从右靠近',`${n+2}.1 → ${n+2}.01`]]);
      case 'class:same': case 'class:different': case 'class:unbounded': {
        if (stage==='class:unbounded')return make(`另看一组按距离的倒数变化的读数。距离每减半一次，两侧读数都翻倍，从 ${n} 到 ${2*n}，再到 ${4*n}。`,[['左侧',`${n} → ${2*n} → ${4*n}`],['右侧',`${n} → ${2*n} → ${4*n}`]]);
        const right=stage==='class:same'?n:n+2;
        return make(`另一组记录中，左侧从 ${n-1}.9 变到 ${n-1}.99，右侧从 ${right}.1 变到 ${right}.01。分别看这两串数更靠近哪个整数。`,[['左侧',`${n-1}.9 → ${n-1}.99`],['右侧',`${right}.1 → ${right}.01`]]);
      }
      case 'repair_decision': case 'repair_value': {
        const left=n+3, right=stage==='repair_decision'?n+5:left;
        return make(`另一个断口，左边靠近 ${left}，右边靠近 ${right}，中间的点在高度 ${n+2}。试着上下移动中间的点，看能否同时接上两边。`,[['左侧靠近',left],['点的高度',n+2],['右侧靠近',right]]);
      }
      default:return null;
    }
  }
  return {example};
});
