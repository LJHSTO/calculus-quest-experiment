'use strict';

const prior = require('./regulation-transfer-r34');
const version = 'regulation-transfer-r36-20261119';

const sensorEvidence = [
  { value: 'A', label: '靠近第 5 分钟的左右两段曲线' },
  { value: 'B', label: '靠近第 5 分钟的左侧曲线' },
  { value: 'C', label: '第 5 分钟的实心点' }
];

const ratingExamples = {
  sensor: [
    [
      ['选“第 5 分钟的实心点”。', '实心点给的是这一刻的读数，趋势要看附近。'],
      ['选“靠近第 5 分钟的左侧曲线”。', '左侧能说明一个方向的趋势，还缺右侧。'],
      ['选“靠近第 5 分钟的左右两段曲线”。', '两段曲线能用来判断两侧是否接向同一个数。']
    ],
    [
      ['选“可以”填 8，随后直接进入新题，没打开任何核对材料。', '沿用点值判断，原先混淆的两个量仍未核对。'],
      ['只移动读数线查看左侧，随后进入新题。', '已核对左侧接近 6，右侧还没有核对。'],
      ['依次打开左侧和右侧的读数，再进入新题。也可在首答选“需要改”且依据已选两段曲线后直接继续。', '两条路径都用足了当前判断所需的证据。']
    ],
    [
      ['把 12 填入共同趋势栏，写“当时的读数就是 12”。', '仍用单点读数判断趋势，右侧接向 15 的记录没有进入决定。'],
      ['选“重新打开左右曲线核对”，写“右段刚载入，我再看看”。', '注意到新增记录并开始核对，理由还没说要比较两侧的趋近值。'],
      ['标记两侧没有共同趋势，写“左侧接近 12，右侧接近 15，两边接向的数不同”。', '新证据和记录单上的处理一致。']
    ]
  ],
  rule_evidence: [
    [
      ['选已经实测过的编号 1 或 2。', '这两行的预测都相同，重复核对它们无法缩小候选范围。'],
      ['选还没实测的编号 3。', '能补一条记录，两种程序对这一行的预测仍相同。'],
      ['选还没实测的编号 4。', '甲预测 8，乙预测 10。实测这一行能区分两种程序。']
    ],
    [
      ['首答“只有甲”，之后直接继续，没查看线索或实测。', '在还没有区分性证据时就把乙排除了。'],
      ['只实测编号 3，或只打开“看一条线索”，随后继续。首答保留甲乙两种可能后直接继续也属这一档。', '处理与已有记录相容，仍缺能区分两种程序的实测值。'],
      ['直接实测编号 4，或看过线索后再实测编号 4。', '这两条路径都取得了可以用来区分甲乙的结果。']
    ],
    [
      ['把丁移出候选表，写“编号 5 实测是 9”。', '编号 5 同时符合两个预测，排除丁与新增的编号 6 记录冲突。'],
      ['保留两种程序并打开编号 6 的对照，写“刚多了一条，我想再看一次”。', '用了正确的核对入口，理由里还未用 13 对照两种预测。'],
      ['把丙移出候选表，写“编号 6 实测是 13，符合丁的预测，丙预测的是 11”。', '实测值、候选比较和执行的决定相互对应。']
    ]
  ]
};

function publicTask(id, phase = 'attempt') {
  const task = { ...prior.publicTask(id, phase), instrumentVersion: version };
  if (phase === 'attempt' && id === 'sensor') {
    task.evidence = sensorEvidence.map(option => ({ ...option }));
    task.evidencePrompt = '你刚才主要依据图上的哪一部分？';
  }
  if (phase === 'attempt' && id === 'rule_evidence') {
    task.context = '分发机换了程序。它现在用的是甲或乙。表中列出了两种程序的预测，以及目前测到的结果。';
    task.question = {
      ...task.question,
      prompt: '根据已经测到的结果，哪些程序还有可能在运行？',
      options: [
        { value: 'A', label: '只有甲有可能' },
        { value: 'B', label: '甲和乙都有可能' },
        { value: 'C', label: '只有乙有可能' }
      ]
    };
    task.evidencePrompt = '如果只能先核对一行，你会选哪一行？';
  }
  if (phase === 'support' && task.kind === 'behavior') {
    const hint = task.actions.find(action => action.value === 'hint');
    const inspections = id === 'sensor'
      ? [{ value: 'inspect', label: '把读数线移向 5 的左侧或右侧' }]
      : [{ value: 'three', label: '实测编号 3' }, { value: 'four', label: '实测编号 4' }];
    task.actions = [...inspections, hint, { value: 'continue', label: '继续做一道新题' }];
    if (id === 'rule_evidence') task.invitation = '要进一步区分甲和乙，你接下来想怎样做？';
  }
  if (phase === 'reflect' && task.kind === 'behavior') {
    task.responsePrompt = '哪条记录让你选了这个做法？';
  }
  return task;
}

function publicInstrument() {
  return {
    ...prior.publicInstrument(),
    version,
    allowTaskSkip: false,
    introduction: '接下来做两道新任务，再做一道帮助设置情境。每道任务先给出判断和依据，接着自己决定怎样核对。做完一道新题后，你会看到补充记录。请选下一步怎么做，并用一句话说明依据。'
  };
}

function ratingCards() {
  return prior.ratingCards().map(card => {
    if (card.kind !== 'behavior') return card;
    const criteria = [
      { id: 'evidence_based_decision', label: '选择证据', levels: ['没有区分力的证据', '相关但不足的证据', '足以区分的证据'] },
      { id: 'action', label: '决定与行动', levels: ['行动缺少支持', '进行了部分核对', '实际行动有充分依据'] },
      { id: 'update', label: '据新证据更新', levels: ['忽略或误用新证据', '部分用到新证据', '行动和理由都用到关键证据'] }
    ];
    const first = publicTask(card.id);
    return {
      ...card,
      criteria,
      scoringProcedure: '依次看首次选择的依据、实际核对记录，以及读到新增记录后的操作和短句。每点评 0–2 分。数学对错另记。',
      missingPolicy: '作答或日志不足以判定该评分点时留空。0 分对应已观察到的表现。',
      scoringAnchors: criteria.flatMap((criterion, i) => ratingExamples[card.id][i].map(([example, rule], score) => ({
        criterionId: criterion.id,
        score,
        case: criterion.label + ' · ' + score + ' 分',
        example,
        rule
      }))),
      dimensionEvidence: {
        ...card.dimensionEvidence,
        initialReason: first.evidence.map(option => option.value + ' = ' + option.label).join(' / ')
      }
    };
  });
}

function gradeMath(id, phase, response) {
  return { ...prior.gradeMath(id, phase, response), instrumentVersion: version };
}

function mathSummary(responses) {
  const summary = prior.mathSummary(responses);
  return {
    ...summary, instrumentVersion: version,
    items: summary.items.map(item => item.instrumentVersion ? { ...item, instrumentVersion: version } : item)
  };
}

module.exports = {
  ...prior, version, publicTask, publicInstrument, ratingCards, gradeMath, mathSummary,
  summarizeRatings: input => ({ ...prior.summarizeRatings(input), instrumentVersion: version })
};
