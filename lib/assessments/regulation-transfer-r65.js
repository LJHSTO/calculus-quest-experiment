'use strict';

const prior = require('./regulation-transfer-r55');
const version = 'regulation-transfer-r65-20261214';
const scoringPolicy = 'planned_first_inspection_conditional_revision_human_update_r65';

function publicInstrument() {
  return {
    ...prior.publicInstrument(), version, stagedInspection: true, explicitInspectionSkip: false,
    introduction: [
      '任务 1–2 · 核查知点的建议\n先判断知点的建议是否有依据，再选一两项你打算核查的记录。先打开计划中的一项，作出初步判断。你可以就此提交，也可以再查一项，按新证据重新判断。最后换一道题独立试试。',
      '任务 3–4 · 帮同学设置知点\n对照两位同学的学习记录，判断该保留设置还是调整一两项。说明依据，再选一种办法检验效果。'
    ].join('\n\n')
  };
}

function publicTask(id, phase = 'attempt', context) {
  const task = prior.publicTask(id, phase, context);
  task.instrumentVersion = version;
  if (task.kind === 'scenario') {
    task.evidencePrompt = '如果只能选一条记录作为决定的依据，哪条最有用？';
    task.settingsHint = '最多改两项。先看当时遇到了什么，再决定要不要改。';
    if (id === 'impasse_case') {
      const process = task.causalEpisode[1];
      process.timeline[2].detail = '在结果页等了一会儿才收到首次邀请。看完线索，仍不知道从哪一步开始。';
      process.text = process.timeline.map(({ label, detail }) => `${label}：${detail}`).join('\n');
      task.context = task.causalEpisode.map(card => card.text).join('\n');
    }
    return task;
  }
  if (phase === 'attempt') {
    task.evidencePrompt = id === 'sensor'
      ? '要核对两侧的趋势，你计划查哪一两项？'
      : '要区分三个模型，你计划测哪一两个位置？';
    if (id === 'rule_evidence') {
      // The second suggestion is warranted for one prediction, not for selecting a model.
      task.aiIntervention.text = '如果只想估计 x = 3 的输出，可以先用模型甲来算。';
      task.question.prompt = '结合图中三条预测曲线和已有实测，怎样评价这条建议？';
      const labels = {
        A: '可以用甲，因为甲已经是唯一符合两次实测的模型',
        B: '可以用甲估计这个点，三种模型在这里的预测相同',
        C: '应改用丙，丙在后面的预测更高，估计这个点更可靠',
        D: '暂时不能用甲估计这个点，要先确定哪种模型符合全部实测'
      };
      task.question.options = task.question.options.map(option => ({ ...option, label: labels[option.value] }));
    }
  }
  if (phase === 'support') {
    task.invitation = id === 'sensor' ? '核查两侧靠近 x = 4 时的走势。' : '继续核查哪些模型与实测相符。';
    task.inspectionPrompt = (context?.inspections?.length === 1 ? '初步判断 · ' : '根据全部记录判断 · ') +
      (id === 'sensor' ? '靠近 x = 4 时，两侧趋近的高度相同吗？' : '还有几种模型符合已看到的实测？');
  }
  return task;
}

function automaticEvidence(input = {}) {
  const result = prior.automaticEvidence(input);
  for (const [id, evidence] of Object.entries(result.behavior)) {
    const events = (input.events || []).filter(event => event.taskId === id);
    const first = events.find(event => event.type === 'inspection_judgment_before_open');
    const last = events.find(event => event.type === 'support_action_saved');
    const single = last?.inspections?.length === 1;
    const firstChoice = first?.choice ?? (single ? last.inspectionConclusion : null);
    const firstKey = first?.inspections?.[0] ?? last?.inspections?.[0];
    const expected = id === 'sensor' ? 'insufficient' : ['four','five'].includes(firstKey) ? 'two' : 'three';
    evidence.inspectionSequence = {
      firstRecord: firstKey ?? null, firstChoice, firstCorrect: firstChoice ? firstChoice === expected : null,
      secondRecord: last?.inspections?.[1] ?? null,
      revised: first && last ? first.choice !== last.inspectionConclusion : null,
      finalChoice: last?.inspectionConclusion ?? null
    };
  }
  return result;
}

function ratingCards() {
  return prior.ratingCards().map(card => {
    if (card.kind === 'scenario') {
      if (card.id === 'impasse_case') card.guide = '小周等了较久才收到首次邀请。看过线索后仍混淆点值和极限。可以调整首次提醒时机和讲解方式，再换新题独立检查。';
      return { ...card, dimensionEvidence: { ...card.dimensionEvidence,
        ...Object.fromEntries(publicTask(card.id).causalEpisode.map(({step,badge,text}) => [`${step}. ${badge}`,text])) } };
    }
    const task = publicTask(card.id);
    const rules = [...card.scoringRules];
    if (card.id === 'sensor') rules[1] = '实际查看左右近处得 2 分，查看其中一侧得 1 分，只查看外侧或采样记录得 0 分。';
    return {
      ...card, scoringRules: rules,
      scoringAnchors: card.scoringAnchors.map((anchor, index) => ({ ...anchor, rule: rules[Math.floor(index / 3)] })),
      supportSnapshot: publicTask(card.id, 'support'), dimensionEvidence: { ...card.dimensionEvidence, aiIntervention: task.aiIntervention.text },
      scoringProcedure: '计划与实际核查分别按关键证据覆盖数计分。首次核查须来自计划。初判后可停下或增查一项。改选、改判本身不加减分。按下一次使用知点的策略和依据评定更新分。数学判断另列。'
    };
  });
}

function mathSummary(responses) {
  const summary = prior.mathSummary(responses);
  return { ...summary, instrumentVersion: version, items: summary.items.map(item =>
    item.instrumentVersion ? { ...item, instrumentVersion: version } : item) };
}

module.exports = {
  ...prior, version, publicInstrument, publicTask, automaticEvidence, ratingCards, mathSummary,
  gradeMath: (...args) => ({ ...prior.gradeMath(...args), instrumentVersion: version }),
  summarizeRatings: input => ({ ...prior.summarizeRatings(input), instrumentVersion: version, scoringPolicy })
};
