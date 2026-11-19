'use strict';
const previous = require('./regulation-transfer-r31');
const version = 'regulation-transfer-r32-20261117';
const stamp = result => ({ ...result, instrumentVersion: version });
const publicInstrument = () => ({
  ...previous.publicInstrument(), version, separateDecisionAndAction: true
});
function ratingCards() {
  const cards = previous.ratingCards();
  for (const card of cards) {
    if (card.kind !== 'behavior') continue;
    card.scoringProcedure += ' 先读看材料前保存的打算，再核对本人实际点开的材料、可见回执、独立核对或结束记录。系统自动打开的页面不构成第二次决定。改变打算时结合本人留下的原因评一致性。';
    card.scoringAnchors = card.scoringAnchors.filter(a => a.case !== '短句可以充分表达');
    card.scoringAnchors.push({case:'有依据地改变原计划', example:card.id==='sensor'?'先打算看线索，随后想起应先沿两侧看线段，于是改为自己核对并实际提交。':'先打算自己核对，发现自己分不清实测与预测，改看线索，随后用新观测重新比较两个候选。',rule:'核对先前理由、实际选择与操作记录。能说明改变原因且完成相应行动，仍可得行动匹配2分。'});
  }
  return cards;
}
module.exports = {
  ...previous, version, publicInstrument, ratingCards,
  publicTask: (...args) => stamp(previous.publicTask(...args)),
  gradeMath: (...args) => stamp(previous.gradeMath(...args)),
  mathSummary: (...args) => stamp(previous.mathSummary(...args)),
  summarizeRatings: (...args) => stamp(previous.summarizeRatings(...args))
};
