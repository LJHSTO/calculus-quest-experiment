'use strict';

const previous = require('./functions-limits-delayed-r52');
const version = 'functions-limits-delayed-r65-20261214';
const revisions = {
  'retention-2': {
    question: '图中的问号遮住了 x = 1 附近的一小段。已知 f(x) = (x² − 1)/(x − 1)，定义域取原式允许的实数。移开问号后，点 (1, 2) 和图像有什么关系？',
    figure: { practice: 'maskedLine' }
  },
  'retention-3': {
    question: '已知 f 在 [0, 3] 上连续，且 f(0) < f(3)。再补充哪一条信息，就足以断定 f 在整个区间严格上升？'
  },
  'retention-4': {
    question: '下表是同一台仪器在 x = 2 和它附近的五次读数。哪种解释最符合这些记录？',
    figure: { practice: 'samples', rows: [['x','1.9','1.99','2','2.01','2.1'],['f(x)','4.8','4.98','7','5.03','5.3']] }
  },
  'transfer-1': {
    question: '某打印店想用“纸张尺寸、单双面模式”确定每张纸的费用。下面是四次真实收费。要检验这两个条件是否足够，应该先查哪件事？',
    figure: { practice: 'samples', rows: [['记录','甲','乙','丙','丁'],['尺寸','A4','A5','A4','A4'],['模式','单面','单面','双面','单面'],['费用 / 元','0.2','0.2','0.3','0.3']] },
    labels: [
      '查甲和丁的收费差别是否还受纸张材质等条件影响',
      '查甲和乙的纸张尺寸不同，收费为什么相同',
      '查丙和丁的收费相同，能否合并单双面两种模式',
      '查甲和丙的费用相差多少，用差额确定双面加价'
    ]
  },
  'transfer-2': {
    question: '电梯高度随时间连续变化。控制台每 6 秒采样一次，检修时又找回了两条记录。综合图中的五个采样点，能判断这 12 秒内的运动情况吗？',
    figure: { practice: 'elevator', points: [[0,0],[6,6],[8,7.5],[9,7.2],[12,9]] },
    labels: [
      '能否定全程严格上升，第 9 秒的高度低于第 8 秒',
      '能确认全程严格上升，三次等间隔采样的高度依次增加',
      '能确认第 6 到第 12 秒一直下降，其中有一次高度回落',
      '还不能否定全程严格上升，因为任意两次采样之间都缺少记录'
    ]
  },
  'transfer-3': {
    question: '两台装置在切换前后的功率趋势见表。维修时只能重设切换瞬间的功率，怎样才能让切换点连续？',
    figure: { practice: 'samples', rows: [['功率 / 千瓦','切换前趋近','切换时','切换后趋近'],['甲','8','11','8'],['乙','8','8','11']] }
  }
};

function revise(item) {
  const key = item.id.slice('fl-r52-'.length);
  const { labels, ...fields } = revisions[key] || {};
  const copy = structuredClone(item);
  if (labels) {
    for (const option of copy.options) option.label = labels['ABCD'.indexOf(option.value)] ?? option.label;
  }
  return { ...copy, ...fields, id: 'fl-r65-' + key, instrumentVersion: version };
}

module.exports = { version, retention: previous.retention.map(revise), transfer: previous.transfer.map(revise) };
