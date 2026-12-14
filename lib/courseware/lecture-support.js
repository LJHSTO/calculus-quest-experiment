'use strict';

const version = 'functions-limits-lecture-support-v1';
const route = require('../../data/multi-scene-learning-route.json');
const points = new Map(route.chapters
  .find(chapter => chapter.id === 'V14-C1').modules.flatMap(module => module.knowledgePoints)
  .map(point => [point.id, point.slide]));
let transcripts;

function lectureTranscript(scope, page) {
  if (!transcripts) {
    const pagesByPoint = new Map();
    const {tracks} = require('./classroom-audio').catalog(require('node:path').resolve(__dirname, '../..'), route);
    for (const track of tracks) {
      if (track.scene !== 'slide' && track.scene !== 'supplement') continue;
      const pages = pagesByPoint.get(track.point) || [];
      pages.push(track.speech.map(action => action.text));
      pagesByPoint.set(track.point, pages);
    }
    transcripts = pagesByPoint;
  }
  return transcripts.get(scope)?.[page - 1];
}

// Each entry is tied to the canvas visible in the corresponding lecture page.
// A different worked example is introduced explicitly and the final step returns to that page.
const pageMoves = {
  'GH-01-K01': [
    ['先沿图中的箭头，看一个输入经过规则后得到几个输出。', '先找左边的一个输入，再顺着箭头找它的输出。', '另举一例：一台机器把每个输入都变成 5。输入 1 和 2 都得到 5，但每个输入仍只有一个输出。', '在图中任选一个输入，说出它对应的输出。'],
    ['比较上下两幅图，留意每个输入连出去几条线。', '先看上图哪些输入到达同一个输出，再看下图同一个输入去了哪里。', '另举一例：平方规则把 −3 和 3 都送到 9。两次输入各自只得到一个结果。', '找出图里哪个输入连到了两个不同的输出。']
  ],
  'GH-01-K02': [
    ['左图的四个点用来练习读坐标。括号里的第一个数是横坐标，第二个数是纵坐标。', '先沿横轴找到一个彩色点的虚线，再沿纵轴读出它的高度。', '另举一例：横坐标是 −2，纵坐标是 4，就把点写成 (−2, 4)。', '选图上的 C 或 D，按横、纵的顺序读出两个数。'],
    ['判断候选点是否在图像上，要比较同一横坐标处的纵坐标。', '本页给出的规则是 y = 2x + 1。把两个候选点的横坐标代入，再比较计算结果和各自的纵坐标。', '另举一例：按 y = x + 4，输入 1 得到 5，所以 (1, 5) 在这个例子的图像上。', '核对本页两个候选点的横坐标是否相同，再指出该比较哪个数。']
  ],
  'GH-01-K03': [
    ['上升和下降都按从左往右的顺序判断。', '先选一小段图线，比较左端和右端的高度，再说这一段的方向。', '另举一例：温度从 −6 度升到 −3 度。两个读数都低于零，后一个读数更高。', '从图中找一段向右走时高度降低的图线。'],
    ['采样点只告诉你那些位置的高度。两点之间仍可能有转弯。', '先比较图上三个采样点的高度，再看曲线在相邻采样点之间怎样走。', '另举一例：三次水位读数依次为 1、3、5 米。两次读数之间，水位可以先降再升。', '在曲线上指出一小段从左往右下降的位置。']
  ],
  'GH-02-K01': [
    ['表中左右两列记录的是靠近 1 时的输出。恰好取 1 的记录要单独看。', '左右各找最靠近 1 的一行，再比较这两行的输出朝哪个数靠近。', '另举一例：目标输入是 0，附近四个输出依次是 4.9、4.99、5.01、5.1。读趋势时，先找离 0 最近的左右两条记录。', '用本页数表指出目标左侧或右侧离 1 最近的一行。'],
    ['只改正中央一格，靠近它的左右两列仍按原规则计算。', '先比较改点值前后的正中央，再核对左右四行的读数是否变化。', '另举一例：附近读数都靠近 7，正中央这一次填 4。两种记录可以分别写下来。', '说出本页改变的是哪一格，再指一格保持原样的读数。']
  ],
  'GH-02-K02': [
    ['两边都要往图中标出的同一个横坐标靠近。', '沿左边的曲线走到标线附近，再沿右边走一次，比较两边接近的高度。', '另举一例：一条路从左边靠近 3 米高，另一条从右边靠近 6 米高。把两条路的高度分开记录。', '在本页分别指出左边和右边要靠近的位置。'],
    ['本页的空心点标出附近曲线靠近的位置，实心点记录恰好在这个输入时的高度。', '分别读出空心和实心标记的高度，再看哪一个来自左右两侧。', '另举一例：路的两侧都接近 8 米高，标记牌单独放在 6 米高的位置。两种高度要分别记。', '用本页两个标记说明哪个是附近趋势、哪个是该点实际的值。']
  ],
  'GH-02-K03': [
    ['判断这里是否连得上，分别看左边、右边和这个点本身的高度。', '先比较左右两边接近的高度。若相同，再拿这个共同高度与实心点比较。', '另举一例：两端轨道都接近 8 米高，中间的板却在 6 米高。先找出没对齐的地方。', '在左图或右图指出实心点，再与附近曲线的高度比较。'],
    ['比较左右两幅图，看看挪动实心点之后哪一项变了。', '先读原来的实心点，再读改动后的实心点，最后核对附近曲线是不是原样。', '另举一例：两头都接向 7 米，中间的板在 4 米。若只能移动中间的板，先比较板和两端的高度。', '指出移动的是哪个点，说出图上哪些曲线保持原样。']
  ]
};

function lecturePage(scope, page) {
  const slide = points.get(scope);
  if (!Number.isInteger(page) || page < 1 || !slide?.pages?.[page - 1]) return null;
  const canvas = slide.pages[page - 1];
  const narration = lectureTranscript(scope, page);
  return { page, canvas, narration, title: slide.lecturePages?.[page - 2]?.title || slide.title };
}

function guidance(scope, page, level, followup = false) {
  if (!lecturePage(scope, page)) return null;
  const [hint, steps, example, nextStep] = pageMoves[scope]?.[page - 1] || [];
  if (!hint) return null;
  const message = level === 'L5' ? example : followup || ['L3', 'L4'].includes(level) ? steps : hint;
  return { message, nextStep, lecturePage: page };
}

module.exports = { version, lecturePage, guidance };
