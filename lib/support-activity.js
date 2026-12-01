"use strict";

const VERSION = "support-activity-r30-scene-v1";
const lessons = {
  "GH-01-K01": { title:"输入同一个数，会得到什么结果？", kind:"compare", items:[
    ["same", "为什么一个输入只能有一个结果？", "把函数想成一台规则不变的计算器：输入一个允许使用的数，必须得到一个确定结果。如果同一个输入按规则同时得到两个不同结果，就不符合函数的要求。"],
    ["different", "不同输入能得到一样的结果吗？", "不同输入可以得到相同输出。例如平方规则把−3和3都对应到9，这不违反函数要求。"]], steps:["先指出规则允许哪些输入。", "选定同一个输入，检查它有几个输出。", "把不同输入同值与同一个输入多值分开。"] },
  "GH-01-K02": { title:"把一个点读完整", kind:"steps", items:[
    ["x", "横坐标", "有序对的第一个数是输入。读坐标前先看横轴一格表示多少。"],
    ["y", "纵坐标", "第二个数是这个点标出的输出。它不一定等于横坐标。"],
    ["domain", "空点与实点", "空心点表示这个位置没有取该值；实心点才记录实际点值。约分只在原式有定义的输入上成立。"]], steps:["读出横坐标及横轴刻度。", "把横坐标代入规则，并保留定义域限制。", "比较计算输出与点的纵坐标；空点与实际点值分开。"] },
  "GH-01-K03": { title:"这份证据能说明多大范围", kind:"cases", items:[
    ["rise", "两个样本上升", "只知道一对x₁<x₂且f(x₁)<f(x₂)，还没有检查区间里其他输入对。它不能证明全程上升。"],
    ["counter", "找到一对反例", "若x₁<x₂却有f(x₁)≥f(x₂)，这一对就足以否定整个区间严格上升。"],
    ["negative", "输出都是负数", "负数也可以增大。例如从−8到−3，仍然在增大。位置正负与变化方向是两个问题。"]], steps:["先按输入从小到大排列两点。", "比较对应输出的大小。", "说明证据仅针对两点，还是能够支持整个区间的结论。"] },
  "GH-02-K01": { title:"同样的输入变化，输出会怎样", kind:"compare", items:[
    ["twice", "输出误差是输入的2倍", "输入误差为0.1时，输出误差为0.2。要保证一个范围内全部输入合格，需要依据这种关系，不能只测几个点。"],
    ["four", "输出误差是输入的4倍", "同样输入误差0.1，现在输出误差为0.4。输出允许误差不变时，放大倍率越大，输入范围就需要越窄。"]], steps:["先分清输入靠近的位置、输出趋近值与点值。", "写出输出误差和输入误差的关系。", "选择能让整个邻近范围满足要求的正半径，而不只检查一个样本。"] },
  "GH-02-K02": { title:"把两侧和单点分开看", kind:"cases", items:[
    ["equal", "两侧趋近同一个有限数", "两侧分别存在有限极限，并且相等，才有双侧有限极限。单点可以另外取值。"],
    ["jump", "两侧趋近两个不同数", "这是有限跳跃。左右的平均值不是共同极限，只修改单点也不会改变两侧。"],
    ["unbounded", "靠近时输出趋于正无穷", "如果越靠近所考察的位置，输出最终可以超过任意给定的数，就不是趋近一个有限数。先分别判断左右两侧，再谈两侧是否有相同的有限极限。"],
    ["oscillating", "越来越近，输出仍在振荡", "如果两列输入都趋近同一位置，但一列的输出始终为1，另一列始终为−1，就不可能有共同有限极限。这种问题不需要出现很大的函数值。"]], steps:["分别找到左侧、右侧适用的规则。", "分别判断它们是否趋近有限数。", "比较这两个数；点上的值另作记录。"] },
  "GH-02-K03": { title:"逐项检查连续条件", kind:"checklist", items:[
    ["value", "我已查清点值", "先确认f(a)有没有定义，以及实际取什么值。"],
    ["limit", "我已查清趋近趋势", "在定义域内点，左右都要有有限极限，而且相等；端点只看定义域允许的一侧。仅画出两条曲线还不足以判断。"],
    ["equal", "我已比较点值与共同极限", "共同极限还要等于f(a)。有尖角并不自动破坏连续性。"]], steps:["查点值是否存在。", "查左右是否存在同一个有限极限。", "比较点值与极限，再决定只改点值能否修复。"] }
};

function create({ scope, sceneType, plan = {} }) {
  const lesson = lessons[scope];
  if (!lesson) return null;
  const goal=plan.primaryGoal||"cognitive";
  const level = /^L[1-5]$/.test(plan.knowledgeScaffoldLevel || "") ? plan.knowledgeScaffoldLevel : "L2";
  let kind = lesson.kind, title = lesson.title, intro = "点一个你想弄懂的问题，看完后回到课件试一试。", items = lesson.items;
  if (goal !== "cognitive") {
    kind = "plan"; title = "你打算先怎么做？";
    intro = "选一个打算，看看相应的建议。";
    items = [["try", "先自己试一小步", lesson.steps[0]], ["explain", "先说清自己的疑问", "用一句话记下：我已知道什么，还缺哪一步依据。也可以直接在对话中告诉知点。"], ["pause", "先休息一下", "准备好后再继续学习，需要时可以结束本轮帮助。"]];
  } else if (level === "L1" || level === "L3") {
    kind = "steps"; title = level === "L1" ? "先整理自己的判断" : "按步骤推进，不必一次做完";
    intro = level === "L1" ? "用自己的话说说你会怎样判断。" : "按眼前的任务逐步核对。";
    const stepLabels={
      'GH-01-K01':['看允许哪些输入','查同一输入的输出','分清两种对应情况'],
      'GH-01-K02':['读横坐标和刻度','代入规则，看输入范围','核对纵坐标和空实点'],
      'GH-01-K03':['按输入大小排顺序','比较两个输出','判断证据能说明什么'],
      'GH-02-K01':['区分附近趋势和点值','找输入、输出误差关系','确定整个有效范围'],
      'GH-02-K02':['分别找左右规则','求两侧的趋近值','比较两侧，再看点值'],
      'GH-02-K03':['查点值','查共同极限','比较点值与极限']
    };
    items = lesson.steps.map((text, i) => ["step" + i, `${i + 1}. ${stepLabels[scope]?.[i]||text}`, text]);
  } else if (level === "L4") {
    kind = "steps"; title = "先做下一小步"; intro = "先定位一个条件，后面的判断留给你完成。";
    items = lesson.steps.slice(0, 2).map((text, i) => ["step" + i, i ? "接下来检查" : "先处理这里", text]);
  } else if (level === "L5" && scope === "GH-02-K01") {
    if (sceneType === 'simulation' || sceneType === 'core' || sceneType === 'slide') return null;
    kind = "range"; title = "用另一个例子试误差范围";
    intro = "一起试这个例子：g(x)=3x+1，x靠近2时趋近7。输出误差=3|x−2|。要让输出误差小于0.3，输入范围可以多大？拖动滑块试一试。";
    items = [];
  }
  const guide=require('./courseware/scene-support-guidance')(scope,sceneType);
  if(guide&&goal==='cognitive'&&level!=='L5'){
    kind='steps';title='对照课件';intro='按当前课件的操作核对。';
    // These are instructions, not selectable cases. Keep the identifiers for
    // historical interaction receipts; new clients render the body directly.
    items=guide.steps.map((text,i)=>['step'+i,`步骤 ${i+1}`,text]);
  }
  return { version: VERSION, id: `${VERSION}:${scope}:${plan.primaryGoal || "cognitive"}:${level}${guide?':'+sceneType:''}`, scope, level, kind, title, intro,
    items: items.map(([id, label, body]) => ({ id, label, body })), evidenceScope: "assisted_support_interaction", independent: false,
    ...(kind === "steps" ? { presentation: "read_only" } : {}),
    ...(kind === "range" ? { range: { min: .01, max: .3, step: .01, initial: .15, multiplier: 3, epsilon: .3 } } : {}) };
}

function apply(activity, previous, input) {
  if (!activity || activity.version !== VERSION || input.activityId !== activity.id) throw new Error("本轮操作内容已更新，请重新打开帮助");
  const old = previous?.activityId === activity.id ? previous : { activityId: activity.id, viewed: [], checked: [], selected: null, delta: null, skipped: false };
  const state = structuredClone(old);
  if (input.operation === "skip") state.skipped = true;
  else if (input.operation === "range" && activity.kind === "range") {
    const n = input.value, r = activity.range;
    if (typeof n !== "number" || !Number.isFinite(n) || n < r.min || n > r.max || Math.abs(n * 100 - Math.round(n * 100)) > 1e-8) throw new Error("请选择范围内的有效半径");
    state.delta = n; state.skipped = false;
  } else if (["select", "toggle"].includes(input.operation)) {
    if (!activity.items.some(i => i.id === input.itemId) || (input.operation === "toggle") !== (activity.kind === "checklist")) throw new Error("当前帮助没有这个操作选项");
    state.viewed = [...new Set([...state.viewed, input.itemId])]; state.selected = input.itemId; state.skipped = false;
    if (input.operation === "toggle") state.checked = state.checked.includes(input.itemId) ? state.checked.filter(i => i !== input.itemId) : [...state.checked, input.itemId];
  } else throw new Error("当前帮助不支持这个操作");
  return { state, changed: JSON.stringify(state) !== JSON.stringify(old), evidenceScope: "assisted_support_interaction", independent: false };
}

function rangeFeedback(delta) {
  return delta <= .1 + 1e-12
    ? "对所有0<|x−2|<δ，都有3|x−2|<3δ≤0.3，因此这个正范围能保证要求。更小的正范围也可以。"
    : "这个范围仍太宽：在0.1与δ之间选一个输入距离，输出误差就会超过0.3。请缩小范围，再用3|x−2|说明理由。";
}

module.exports = { VERSION, create, apply, rangeFeedback };
