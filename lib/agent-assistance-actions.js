"use strict";

// The examples are separate from the learner's current task. These bounded
// mathematical actions have no access to an assessment response, and the
// preview deliberately contains neither the result nor an answer.
const examples = {
  "GH-01-K01": {
    topic: "两个输入能否有相同输出",
    rule: "h(x) = x²",
    calculation: {
      title: "计算两次函数输出",
      summary: "h(−4) 与 h(4) 都等于 16。两个不同输入可以对应同一个输出。",
      steps: ["把 −4 代入 h(x)，得到 (−4)² = 16。", "把 4 代入 h(x)，也得到 4² = 16。"],
      table: { columns: ["输入 x", "输出 h(x)"], rows: [["−4", "16"], ["4", "16"]] }
    },
    demonstration: {
      title: "对照不同的对应规则",
      summary: "第一组每个输入有唯一输出；第二组 x = 5 有两个输出，不是函数。",
      steps: ["先按输入把记录分组。", "逐组检查一个输入的输出是否唯一。"],
      table: { columns: ["对应记录", "输出"], rows: [["第一组 x = 5", "2"], ["第一组 x = 6", "2"], ["第二组 x = 5", "2 和 8"]] }
    }
  },
  "GH-01-K02": {
    topic: "用输入核验点是否在图像上",
    rule: "h(x) = 3x + 2",
    calculation: {
      title: "计算一个点的纵坐标",
      summary: "当 x = −1 时，h(x) = −1，所以 (−1, −1) 在图像上。",
      steps: ["将横坐标 −1 代入 3x + 2。", "3 × (−1) + 2 = −1，与纵坐标核对。"]
    },
    demonstration: {
      title: "对照计算值与点的纵坐标",
      summary: "将计算得到的纵坐标与候选点的纵坐标分别核对。",
      steps: ["两个候选点的横坐标相同，计算值只有一个。", "相等的那一个点才在函数图像上。"],
      table: { columns: ["候选点", "h(−1)", "是否在图像上"], rows: [["(−1, −1)", "−1", "是"], ["(−1, 2)", "−1", "否"]] }
    }
  },
  "GH-01-K03": {
    topic: "分开看函数值的正负与变化方向",
    rule: "观察三点 (0, −5)、(2, −1)、(5, −4)",
    calculation: {
      title: "计算两段输出的变化量",
      summary: "第一段输出增加了 4，第二段输出减少了 3。",
      steps: ["从 x = 0 到 x = 2，输出变化为 −1 − (−5) = 4。", "从 x = 2 到 x = 5，输出变化为 −4 − (−1) = −3。"]
    },
    demonstration: {
      title: "并排比较两段变化",
      summary: "输出全为负值，仍可以先上升再下降。",
      steps: ["把输入按从小到大的顺序排好。", "比较相邻两点的输出，判断走势。"],
      table: { columns: ["输入区间", "输出变化", "方向"], rows: [["0 到 2", "−5 → −1", "上升"], ["2 到 5", "−1 → −4", "下降"]] }
    }
  },
  "GH-02-K01": {
    topic: "输入接近一个位置时输出的趋势",
    rule: "h(x) = 2x + 1，观察 x 接近 3",
    calculation: {
      title: "计算两侧附近的数值",
      summary: "越靠近 3，h(x) 越靠近 7。",
      steps: ["代入略小于 3 的数，计算相应输出。", "再代入略大于 3 的数，观察两侧输出。"],
      table: { columns: ["x", "h(x)"], rows: [["2.9", "6.8"], ["2.99", "6.98"], ["3.01", "7.02"], ["3.1", "7.2"]] }
    },
    demonstration: {
      title: "演示距离缩小后的变化",
      summary: "输入距 3 缩小十倍时，输出距 7 也缩小十倍。",
      steps: ["先比较离目标较远的一对输入。", "再把距离缩小，比较两侧输出的接近程度。"],
      table: { columns: ["距 3 的距离", "左侧输出", "右侧输出"], rows: [["0.1", "6.8", "7.2"], ["0.01", "6.98", "7.02"]] }
    }
  },
  "GH-02-K02": {
    topic: "左右两边是否趋近同一个值",
    rule: "x < 4 时 h(x) = x − 1；x > 4 时 h(x) = x + 3",
    calculation: {
      title: "计算左右附近的数值",
      summary: "左边输出接近 3，右边输出接近 7。",
      steps: ["从小于 4 的一侧代入第一条规则。", "从大于 4 的一侧代入第二条规则。"],
      table: { columns: ["x", "h(x)"], rows: [["3.9", "2.9"], ["3.99", "2.99"], ["4.01", "7.01"], ["4.1", "7.1"]] }
    },
    demonstration: {
      title: "对照左右共同趋势的条件",
      summary: "左右两侧接近不同的值时，双侧极限不存在。",
      steps: ["分别在左侧和右侧缩小距离。", "只比较这两个趋近值，判断是否一致。"],
      table: { columns: ["距离", "左侧 h(x)", "右侧 h(x)"], rows: [["0.1", "2.9", "7.1"], ["0.01", "2.99", "7.01"]] }
    }
  },
  "GH-02-K03": {
    topic: "调整单点函数值能否修复连续性",
    rule: "x ≠ 5 时 h(x) = x − 2",
    calculation: {
      title: "计算左右靠近时的共同值",
      summary: "两侧的输出都接近 3，因此 h(5) = 3 时满足连续条件。",
      steps: ["代入 4.99，得到 2.99。", "代入 5.01，得到 3.01。", "左右两侧都趋近 3。"]
    },
    demonstration: {
      title: "演示改变点值前后的连续条件",
      summary: "修改单点的值可以改变该点连续性，两侧靠近时的趋势保持相同。",
      steps: ["保留 x ≠ 5 时的原规则。", "将单点的值从 8 改为 3，重新核对连续条件。"],
      table: { columns: ["阶段", "两侧趋近值", "h(5)", "是否连续"], rows: [["原来", "3", "8", "否"], ["修改后", "3", "3", "是"]] }
    }
  }
};

const tools = [
  { id: "calculate-example", kind: "calculation", label: "帮我计算一个例子" },
  { id: "show-comparison", kind: "demonstration", label: "帮我演示一次对照" }
];

// The actual calculations are evaluated here after the student authorizes
// the action. Each sample is fixed independently of the live task, so the
// result is reproducible without asking a model to grade or solve it.
const number = value => String(Number(value.toFixed(4))).replace(/^-/,"−");
const calculations = {
  "GH-01-K01": () => ({
    columns:["输入 x","输出 h(x)"],
    rows:[-4,4].map(x=>[number(x),number(x*x)])
  }),
  "GH-01-K02": () => ({
    columns:["输入 x","3x + 2"],
    rows:[-1].map(x=>[number(x),number(3*x+2)])
  }),
  "GH-01-K03": () => ({
    columns:["起点输出","终点输出","输出变化量"],
    rows:[[-5,-1],[-1,-4]].map(([from,to])=>[number(from),number(to),number(to-from)])
  }),
  "GH-02-K01": () => ({
    columns:["x","h(x)"],
    rows:[2.9,2.99,3.01,3.1].map(x=>[number(x),number(2*x+1)])
  }),
  "GH-02-K02": () => ({
    columns:["x","h(x)"],
    rows:[3.9,3.99,4.01,4.1].map(x=>[number(x),number(x<4?x-1:x+3)])
  }),
  "GH-02-K03": () => ({
    columns:["x","h(x)"],
    rows:[4.99,5.01].map(x=>[number(x),number(x-2)])
  })
};

function exampleForStage(scope,stageId,index){
  if(!require('../app/shared/core-learning-task').validStage(scope,stageId))return null;
  return require('../app/shared/stage-examples').example(stageId,index);
}
function list(scope,stageId) {
  if(exampleForStage(scope,stageId,0)){
    const numeric=/^(?:outputs:|height:[01]|reason:1)/.test(stageId);
    return tools.filter(tool=>numeric||tool.kind==='demonstration').map(tool=>({
      ...tool,preview:tool.kind==='calculation'?'换一个输入，把计算过程写给你看。':'换一组数，按这一步的要求逐项对照。'
    }));
  }
  const example = examples[scope];
  if (!example) return [];
  return tools.map(tool => ({
    ...tool,
    preview: tool.kind==="calculation"
      ? `用独立的例子计算一组数值。示例：${example.rule}。确认后显示过程，原来的作答会保留。`
      : `用另一组数据演示${example.topic}。确认后显示对照步骤，原来的作答会保留。`
  }));
}

function execute(scope, id, stageId) {
  const example = examples[scope];
  const tool = tools.find(entry => entry.id === id);
  if (!example || !tool) throw new Error("该辅助操作不适用于这里的学习内容。");
  const stage=exampleForStage(scope,stageId,tool.kind==='calculation'?1:2);
  if(stage){
    const title=tool.kind==='calculation'?'换一个数算一遍':'换一组数据对照';
    return {title,summary:stage.text,steps:[],table:{columns:['观察位置或规则','读数或计算过程'],rows:stage.rows}};
  }
  const result = example[tool.kind];
  const table = tool.kind==="calculation" ? calculations[scope]() : result.table;
  return { ...result, steps: [...result.steps], table: table ? {
    columns: [...table.columns], rows: table.rows.map(row => [...row])
  } : null };
}

module.exports = { list, execute };
