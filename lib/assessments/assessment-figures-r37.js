'use strict';

const { createHash } = require('node:crypto');
const earlier = require('./assessment-figures-r11');
const support = require('./assessment-figures-r13');
const prefix = 'assets/assessment/functions-limits-r37/';
const version = 'functions-limits-figures-r37';
const pointCaption = '空心圈：该处不取值；实心点：该处的取值。';
const escape = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const tables = {
  x04: [['输入', '2.9', '2.99', '3', '3.01', '3.1'], ['输出', '4.8', '4.98', '1', '5.02', '5.2']],
  y04: [['输入', '5.9', '5.99', '6', '6.01', '6.1'], ['输出', '7.8', '7.98', '1', '8.02', '8.2']]
};
const graphs = {};
function add(id, graph) {
  graphs[id] = graph;
}
function membership(id, end, intercept, firstX, secondX) {
  const height = firstX + intercept;
  add(id, {
    xRange: [0, end], yRange: [0, end + intercept],
    segments: [[[0, intercept], [end, end + intercept]]],
    markers: [{ x: firstX, y: height, label: '甲' }, { x: secondX, y: height, label: '乙' }],
    representation: 'complete_rule_with_candidate_markers'
  });
}
function corner(id, left, center, right, rising, falling) {
  const peak = rising(center);
  if (falling(center) !== peak) throw Error(id + ' 的两段规则没有在尖角接合');
  add(id, {
    xRange: [left, right], yRange: [0, peak + 1],
    segments: [[[left, rising(left)], [center, peak], [right, falling(right)]]],
    points: [{ x: center, y: peak, filled: true }]
  });
}
function joined(id, x, left, right, actual, yMin, yMax, ends, xLabel, span = 1, yLabel) {
  add(id, {
    xRange: [x - span, x + span], yRange: [yMin, yMax], xLabel, yLabel,
    segments: [[[x - span, ends[0]], [x, left]], [[x, right], [x + span, ends[1]]]],
    points: [
      { x, y: left, filled: false },
      ...(left === right ? [] : [{ x, y: right, filled: false }]),
      { x, y: actual, filled: true }
    ]
  });
}
membership('x02', 4, 4, 2, 3);
membership('y02', 5, 5, 1, 4);
corner('x06', 0, 2, 4, x => x + 2, x => 8 - 2 * x);
corner('y06', 1, 3, 5, x => 2 * x - 2, x => 10 - 2 * x);
joined('x05', 1, 3, 5, 4, 0, 7, [2, 6]);
joined('y05', 2, 6, 3, 5, 0, 7, [5, 4]);
joined('sensor', 7, 5, 5, 9, 2, 10, [7, 3], '分钟', 2, '读数');
add('formative05', { ...earlier.byId['x-finite-samples'], xRange: [-0.2, 2.2], yRange: [0, 3] });
add('formative11', { ...earlier.byId['z-corner'], xRange: [0, 6], yRange: [0, 3] });
const supportVariants = ['t0', 't1', 'outcome', 'return-probe'];
for (const [i, tag] of supportVariants.entries()) {
  const membershipGraph = support.byId['point-membership-' + tag];
  add('support-' + [9, 10, 11, 16][i], membershipGraph);
  const sideGraph = support.byId['one-sided-' + tag];
  add('support-' + [33, 34, 35, 40][i], sideGraph);
  const continuityNumber = [41, 42, 43, 48][i];
  const height = [6, 7, 8, 13][i];
  joined('support-' + continuityNumber, 5, height, height, height + 2, height - 2, height + 3, [height - 1, height + 1]);
}

function registerTable(id, cells) {
  tables[id] = cells;
}
function wrap(width, height, content) {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '" width="' + width + '" height="' + height + '">' +
    '<rect width="100%" height="100%" rx="10" fill="#fff"/><g font-family="PingFang SC,Microsoft YaHei,sans-serif" fill="#233150">' + content + '</g></svg>';
}
function label(x, y, text, attributes = '') {
  return '<text x="' + x + '" y="' + y + '" ' + attributes + '>' + escape(text) + '</text>';
}
function line(x1, y1, x2, y2, color, width = 1) {
  return '<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+color+'" stroke-width="'+width+'"/>';
}
function ticks([low, high]) {
  const step = high - low <= 12 ? 1 : high - low <= 24 ? 2 : 5;
  const first = Math.ceil(low / step) * step;
  return Array.from({ length: Math.floor((high - first) / step) + 1 }, (_, i) => first + step * i);
}
function renderGraph(g) {
  const [xmin, xmax] = g.xRange, [ymin, ymax] = g.yRange;
  const plot = { left: 77, top: 33, right: 666, bottom: 303 };
  const px = x => plot.left + (x - xmin) / (xmax - xmin) * (plot.right - plot.left);
  const py = y => plot.bottom - (y - ymin) / (ymax - ymin) * (plot.bottom - plot.top);
  const parts = [];
  for (const x of ticks(g.xRange)) {
    parts.push(line(px(x), plot.top, px(x), plot.bottom, '#e4e8f0'), label(px(x), 327, x, 'text-anchor="middle" font-size="15"'));
  }
  for (const y of ticks(g.yRange)) {
    parts.push(line(plot.left, py(y), plot.right, py(y), '#e4e8f0'), label(59, py(y) + 5, y, 'text-anchor="end" font-size="15"'));
  }
  parts.push(line(plot.left, plot.top, plot.left, plot.bottom, '#344568', 1.6),
    line(plot.left, plot.bottom, plot.right, plot.bottom, '#344568', 1.6),
    label(15, 21, g.yLabel === '读数' ? g.yLabel : '输出 y', 'font-size="17" font-weight="600"'),
    label(680, 355, g.xLabel === '分钟' ? g.xLabel : '输入 x', 'text-anchor="end" font-size="17" font-weight="600"'));
  if (ymin > 0) parts.push('<path d="M70 291l14 -9 M70 298l14 -9" stroke="#344568" stroke-width="2.5" fill="none"/>');
  for (const segment of g.segments || []) {
    for (const [x, y] of segment) if (!(x >= xmin && x <= xmax && y >= ymin && y <= ymax)) throw Error('折线点超出图形范围');
    parts.push('<polyline points="' + segment.map(([x, y]) => px(x) + ',' + py(y)).join(' ') + '" fill="none" stroke="#5943a9" stroke-width="3.5" stroke-linejoin="round"/>');
  }
  const marks = [...(g.points || []), ...(g.samples || []).map(([x, y]) => ({ x, y, filled: true }))];
  for (const p of marks) parts.push('<circle cx="' + px(p.x) + '" cy="' + py(p.y) + '" r="' + (p.filled ? 6 : 7) + '" fill="' + (p.filled ? '#293659' : '#fff') + '" stroke="#293659" stroke-width="2.5"/>');
  for (const p of g.markers || []) {
    const x = px(p.x), y = py(p.y);
    parts.push('<path d="M' + x + ' ' + (y - 7) + 'l7 7-7 7-7-7z" fill="#963a14" stroke="white" stroke-width="1.5"/>',
      label(x + 12, y + 5, p.label, 'font-size="17" font-weight="700" paint-order="stroke" stroke="#fff" stroke-width="4"'));
  }
  return wrap(704, 370, parts.join(''));
}
function renderTable(rows) {
  const width = 704, height = 112, cellWidth = (width - 16) / rows[0].length;
  return wrap(width, height, rows.flatMap((row, i) => row.map((value, j) => {
    const x = 8 + j * cellWidth, y = 8 + i * 44;
    const fill = j === 0 ? '#eeebf7' : '#fbfaff';
    return '<rect x="' + x + '" y="' + y + '" width="' + cellWidth + '" height="44" fill="' + fill + '" stroke="#c8cce0"/>' +
      label(x + cellWidth / 2, y + 28, value, 'text-anchor="middle" font-size="17"');
  })).join(''));
}
function publicFigure(id) {
  const g = graphs[id], table = tables[id];
  if (!g && !table) throw Error('测量图编号不存在 ' + id);
  const svg = g ? renderGraph(g) : renderTable(table);
  const coordinates = g && [
    ...(g.segments || []).map(segment => '折线依次经过' + segment.map(([x,y])=>'('+x+','+y+')').join('、')),
    ...(g.points || []).map(p => (p.filled ? '实心点' : '空心圈') + '('+p.x+','+p.y+')'),
    ...(g.samples || []).map(([x,y]) => '观测点('+x+','+y+')'),
    ...(g.markers || []).map(p => p.label + '在('+p.x+','+p.y+')')
  ];
  return {
    id, version, src: prefix + id + '.svg', width: 704, height: g ? 370 : 112,
    alt: g ? coordinates.join('。') : table.map(row => row.join('、')).join('。'),
    caption: g?.points?.length ? pointCaption : g?.markers?.length ? '紫线表示函数图像。菱形标出要核对的位置。' : '',
    representation: g?.representation || (g ? 'complete_rule' : 'sampled_values'),
    sha256: createHash('sha256').update(svg).digest('hex')
  };
}
function assets() {
  return [...Object.keys(graphs), ...Object.keys(tables)].map(id => ({
    ...publicFigure(id), svg: graphs[id] ? renderGraph(graphs[id]) : renderTable(tables[id])
  }));
}
module.exports = { version, prefix, tables, registerTable, publicFigure, assets,
  candidateMarkers: id => graphs[id]?.markers };
