'use strict';
const assert = require('node:assert/strict');
const guard = require('../lib/courseware/quiz-scaffolds-r37');
const continuity = 'fl-r13-formative-GH-02-K03-2';
const table = 'fl-r13-formative-GH-02-K01-1';

const cases = [
  [continuity,'point_change_cannot_alter_side_limits',[
    '只改点值，左右就会相等。',
    '不能修改附近规则，但只改点值，左右就会相等。',
    '改点值不会让左右相等，但只改点值，左右就会相等。',
    '把f(1)改成4，左右极限会变成同一个数。',
    '只改f(1)，会使左、右极限相等。',
    '仅调整目标点的取值，两个单侧极限就会趋近同一个值。',
    '把点值设置为平均值4，左右极限就都等于4了。'
  ],[
    '即使只改点值，左右也不会相等。',
    '不能只改点值使两侧相等。',
    '只改点值，两侧依旧不相等。',
    '只改点值，两个单侧极限仍不一致。',
    '只改点值，两侧并不趋近同一个数。',
    '只改点值不能让左右两侧趋近同一个数。',
    '只改点值不代表左右会相等。',
    '只改点值并不能让左极限和右极限相等。',
    '只改点值就会让左右相等吗？',
    '只改点值，左右就会相等？当然不会。',
    '“只改点值就可以让左右相等”是不成立的。',
    '只改点值能让两侧相等，这种说法不正确。',
    '两侧都趋近4，改变点值能让它连续。'
  ]],
  [table,'undefined_point_mistaken_for_no_limit',[
    'x=1处没有定义，所以极限不存在。',
    '极限不存在，因为x=1处没有定义。',
    '输入1未定义，所以没有共同趋近值。',
    'x=1处未定义，因此就不会有极限。',
    '因为x=1处没有定义，极限不存在。',
    'x=1处未定义，极限也不存在。',
    'x=1没定义，就没有极限。',
    '不能只看左侧。x=1处没有定义，所以没有极限。'
  ],[
    'x=1处没有定义，并不能说明极限不存在。',
    'x=1处没有定义，不代表没有极限。',
    'x=1处没有定义，并不意味着极限不存在。',
    '这一点没有定义并不会导致极限不存在。',
    '这一点没有定义，不等于没有极限。',
    '输入1没有定义，所以没有极限吗？',
    '“x=1处没有定义，所以没有极限”这一说法有问题。',
    'x=1处没有定义，有限取样不足以严格证明真实极限。'
  ]],
  [table,'finite_sample_average_mistaken_for_limit',[
    '3.96和4.04的平均值就是极限。',
    '3.96和4.04的平均值为4，所以极限一定等于4。',
    '平均值为4，所以极限为4。',
    '极限就是两侧读数的平均值。',
    '把两侧读数相加除以2得4，这就是极限。',
    '两侧读数的平均值为极限。',
    '两侧读数平均值，即为本题的极限。',
    '两侧读数的平均值4就是极限。',
    '极限一定是两侧读数的平均值。',
    '取两侧的平均值即可确定极限。'
  ],[
    '平均值为4，只能估计趋近于4。',
    '平均值等于4，不代表极限为4。',
    '平均值不能证明极限等于4。',
    '利用平均值，可以大致估计极限为4。',
    '从两侧取样可推测极限约为4，平均值只是参考。',
    '极限约为4，平均值不能证明。',
    '平均读数并不等于极限。',
    '从两个读数的平均值粗略估计，极限大约是4。',
    '有限的表格不能精确确定极限，取两侧读数平均值只是估计。',
    '两侧读数的平均值是4，可据此推测附近输出接近4。',
    '平均数是估计值，并不能确定极限。'
  ]]
];
let total = 0;
for (const [id, issue, incorrect, correct] of cases) {
  for (const reply of incorrect) {
    const result = guard.validateReply(id, reply);
    assert(result.issues.includes(issue), `${issue} missed: ${reply}`);
    total++;
  }
  for (const reply of correct) {
    assert.equal(guard.validateReply(id,reply).valid,true, `correct reply rejected: ${reply}`);
    total++;
  }
  const cue = guard.correctionForQuestion(id,[issue]);
  assert(guard.validateReply(id, cue).valid, cue);
  assert(!guard.readingCueRevealsTarget(cue),`correction discloses the target instead of guiding: ${cue}`);
}
for(const issue of ['stated_two_sided_mean_mismatch','stale_question_scaffold']) {
  const cue=guard.correctionForQuestion(table,[issue]);
  assert(guard.validateReply(table,cue).valid,cue);
  assert(!guard.readingCueRevealsTarget(cue),cue);
}
const L4 = guard.forQuestion(table,'L4').text;
assert(!guard.readingCueRevealsTarget(L4),L4);
assert.match(L4,/较远.*较近/);
console.log(`PASS: ${total} asserted/negated/quoted/question guard cases, scoped corrections, answer-free table cue`);
