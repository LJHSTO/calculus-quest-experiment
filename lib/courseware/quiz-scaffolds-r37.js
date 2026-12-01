'use strict';

const prior = require('./quiz-scaffolds-r16');
const updated = {
  'fl-r13-formative-GH-02-K01-1': {
    facts:'输入 1 处没有定义。左侧记录 3.6、3.96，右侧记录 4.4、4.04。这些有限取样支持输出看起来共同接近 4 的判断；平均读数不能替代极限的定义。',
    levels:[
      '先从左边读表。输入从 0.9 变到 0.99 时，输出从 3.6 变到 3.96。再从右边往 1 靠近，输出怎样变化？',
      '先把左侧 3.6、3.96 的变化方向单独写出，再看右侧 4.4、4.04 的变化方向，把“两侧附近输出”与“x=1 点上是否取到”分成两步检查。',
      '按输入距 1 的远近配对：较远时读数为 3.6 和 4.4，较近时为 3.96 和 4.04。这两组读数是越来越接近，还是越来越远？单独一项读数能代表共同的趋势吗？',
      '换一张表：输入 4 的左侧输出依次是 19.5、19.95，右侧是 20.5、20.05。这些读数看起来都在接近 20。回到原表，沿两侧用同样的办法看。'
    ]
  },
  'fl-r13-formative-GH-02-K03-2': {
    facts:'左极限为 1，右极限为 7。改点值不能改变左右附近的输出。有两个不同的单侧有限极限就没有共同极限。',
    levels:[
      '两侧接向同一个数，才能让点值和两侧都接上。先分别看这里的左极限和右极限。',
      '先只检查 x 靠近目标点时左、右两侧各自趋近哪里，暂时先不看点值，判断这两个单侧趋势是否已经相等。',
      '把左极限 1 和右极限 7 分开写。若只把目标点的点值改掉，左侧原本趋近的 1 和右侧原本趋近的 7 能因此变成同一个数吗？',
      '例如左极限 2、右极限 6，改点值后两侧还是接向 2 和 6。再看题里的 1 和 7，想想改变一个点能改动哪一部分。'
    ]
  }
};

// A denial applies to its own proposition, not a whole paragraph. In particular,
// “只改点值” specifies the allowed action; it does not negate a claimed effect.
const denial = /不(?:可能|可以|会|能|必然|一定|意味着|代表|等于|足以|是|相等|相同|一样|一致|趋近)|无法|并非|未必|未(?:能|变成)|不能|否认|误(?:以为|认为|把)|别(?:以为|认为)/;
function normalizedClauses(text) {
  const plain=String(text||'').normalize('NFKC').replace(/\\(?:leq|le)(?![a-z])/g,'≤')
    .replace(/\\[()[\]]/g,'').replace(/[ \t*$]/g,'');
  // Retain question and clause boundaries; an unrelated “不能” in the previous
  // sentence must not suppress the next claim.
  return (plain.match(/[^。！？?!；;\n]+[。！？?!；;]?/g)||[])
    .flatMap(sentence=>sentence.split(/[,，]?(?:但是|但|然而|不过|相反)(?=只|仅|改|修|设|把|将|x=1|输入1|目标点|点值|极限|平均|两侧|左右|还|其|事实上)/));
}
function assertedClaim(sentence, match) {
  const claim=match[0], start=match.index, end=start+claim.length;
  const before=sentence.slice(0,start).split(/[，,:：]/).pop();
  const after=sentence.slice(end);
  if(denial.test(claim)||denial.test(before.slice(-20)))return false;
  if(/(?:错误说法(?:是|为)|错误地(?:说|认为)|误写|有人误以为|学生误以为)[“「"']?$/.test(before))return false;
  if(/^[”」"']?[,，:：]?(?:这(?:种|一|句)?|该|此)?(?:说法|判断|结论|理解|话)?(?:是|为)?(?:错误|不正确|不成立|不对|有误|有问题|不准确|不严谨|值得商榷)/.test(after))return false;
  if(/^[^，,。！？?!]{0,12}(?:吗|么|对不对|是否正确)[？?]?$/.test(after))return false;
  if(/[？?]$/.test(sentence)&&!/[，,]/.test(after))return false;
  return true;
}
function hasAsserted(text,patterns) {
  return normalizedClauses(text).some(sentence=>patterns.some(pattern=>{
    const re=new RegExp(pattern,'g');
    return [...sentence.matchAll(re)].some(match=>assertedClaim(sentence,match));
  }));
}

const pointModification='(?:(?:只|仅)(?:需|需要|要)?)?(?:(?:改(?:变|掉|动|成)?|修改|设置|设定?|调整|换(?:掉|成)?)(?:目标点的|这个点的|该点的|单个点的)?(?:点值|取值|输出|f\\([^)]+\\))|(?:把|将)(?:目标点的|这个点的|该点的)?(?:点值|取值|输出|f\\([^)]+\\))[^。！？；;]{0,12}(?:改(?:成|为)?|设置?为|设成|调成))';
const bothSides='(?:左(?:侧|边|极限)?[、,，和与及或]?右(?:侧|边|极限)?|左右(?:两侧|极限|趋势|输出)?|两侧(?:的(?:极限|趋势|输出))?|两个单侧(?:极限|趋势))';
const shared='(?:相等|一样|一致|变成同一个(?:数|值)|趋近(?:于)?同一个(?:有限)?(?:数|值)|共同趋近(?:于)?同一个(?:有限)?(?:数|值)|趋近相同(?:的)?(?:数|值)|都(?:等于|趋近(?:于)?)4)';
const pointNoDefinition='(?:输入1|x=1|目标点|该点|这一点|点值|f\\(1\\))?(?:处|时|上)?(?:没有定义|未定义|没定义|无定义|点值不存在|取值不存在)';
const noLimit='(?:没有(?:共同的?|有限的?)?极限|没有(?:共同的?)?趋近值|不存在(?:共同的?|有限的?|双侧的?)?极限|不存在(?:共同的?)?趋近值|(?:极限|共同趋近值)(?:也|就|自然)?不存在)';
function pointChangeClaim(text) {
  return hasAsserted(text,[pointModification+'[^。！？；;]{0,30}'+bothSides+'[^。！？；;]{0,14}'+shared]);
}
function undefinedPointClaim(text) {
  // “不会有极限” is an affirmative claim of nonexistence. Normalize it so
  // that it is not mistaken for the denial of the entire causal proposition.
  const normalized=String(text).replace(/不会(?:再)?(?:有|存在)(?=(?:共同的?|有限的?|双侧的?)?极限)/g,'没有').replace(/不(?:可能|会)(?:再)?存在(?=(?:共同的?|有限的?|双侧的?)?极限)/g,'不存在');
  return hasAsserted(normalized,[
    pointNoDefinition+'[^。！？；;]{0,20}(?:所以|因此|故|说明|意味着|代表|导致|就|从而)[^。！？；;]{0,15}'+noLimit,
    noLimit+'[^。！？；;]{0,10}(?:因为|原因是|由于)'+pointNoDefinition,
    '(?:因为|由于)[^。！？；;]{0,10}'+pointNoDefinition+'[^。！？；;,，]{0,6}[,，]'+noLimit,
    '(?:输入1|x=1|目标点|该点|这一点|f\\(1\\))(?:处|时|上)?(?:没有定义|未定义|没定义|无定义)[,，](?:那么|就|也|自然)?'+noLimit
  ]);
}
function averageAsExactLimit(text) {
  const average='(?:平均(?:值|数)|均值|(?:取|算)(?:两侧|左右|两个)?(?:读数|数值)?的?平均|相加(?:后|再)?除以2)';
  const limit='(?:极限(?:值)?|共同趋近值|趋近值)';
  const direct='(?:(?:就|正|正好|恰好|即|必然|一定)?(?:是|为|等于)|作为|视为|当作)';
  return hasAsserted(text,[
    average+'(?:[=:：]?(?:4(?:\\.0+)?|四))?[,，]?'+direct+'(?:本题的?|共同的?|附近的?)?'+limit,
    average+'[^。！？；;]{0,12}(?:必(?:然|定)|证明|确定|精确|准确)(?:[^。！？；;]{0,8})'+limit,
    average+'[^。！？；;]{0,20}(?:因此|所以|故|说明|可知)[^。！？；;]{0,8}'+limit+'[^。！？；;]{0,8}(?:必然|一定|精确|准确|严格|就是|等于|为|是)(?:4|四)(?![\\d.])',
    average+'[^。！？；;]{0,20}(?:这(?:个数|一结果)?|该数|所得结果)(?:就|正|即)?(?:是|为|等于)'+limit,
    limit+direct+'(?:这(?:两个|两项|些)|两侧|左右|较近处|所观察的|读数|数值|输出|的){0,5}'+average
  ]);
}

module.exports = {
  ...prior,
  forQuestion(id,level) {
    const item=updated[id];
    if(!item)return prior.forQuestion(id,level);
    return {version:'formative-scaffolds-r37-20261119',
      facts:item.facts,text:item.levels[level==='L5'?3:level==='L4'?2:level==='L3'?1:0]};
  },
  firstReadingCue(id, request) {
    const asks = String(request).replace(/(?:不要|先不|别)(?:直接)?(?:告诉我|给我|给出|说出|公布|说)?(?:完整)?(?:答案|解析)/g, '');
    if (id !== 'fl-r13-formative-GH-02-K01-1' || !/(?:提示|线索|第一步|分步|一步一步)/.test(asks)
        || /解析|答案|完整|换个|别的例|另一|是不是|是否|对不对|检验我/.test(asks) || this.readingCueRevealsTarget(asks)) return null;
    return updated[id].levels[0];
  },
  readingCueRevealsTarget(text) {
    const normalized = String(text).normalize('NFKC');
    const numbers = normalized.match(/(?:\d+\.\d+|\d+|\.\d+)/g) || [];
    return numbers.some(value => Number(value) === 4) || /(?<!第)四(?!点[零一二三四五六七八九]*[一二三四五六七八九])/.test(normalized);
  },
  validateReply(id,text){
    const plain = String(text || '').replace(/\\(?:leq|le)(?![a-z])/g, '≤').replace(/\\[()[\]]/g, '').replace(/\s/g, '');
    const issues = [];
    if (id === 'fl-r13-formative-GH-02-K03-2') {
      issues.push(...prior.meanClaimIssues(text, 1, 7));
      if (pointChangeClaim(text)) {
        issues.push('point_change_cannot_alter_side_limits');
      }
      const unique = [...new Set(issues)];
      return { version: 'course-math-guard-r37', issues: unique, valid: unique.length === 0 };
    }
    if (id === 'fl-r13-formative-GH-02-K01-1') {
      issues.push(...prior.meanClaimIssues(text, 3.6, 4.4), ...prior.meanClaimIssues(text, 3.96, 4.04));
      if (/(?:4d<3\.6|r≤0\.9|r<0\.9)/.test(plain)) issues.push('stale_question_scaffold');
      if (undefinedPointClaim(text)) {
        issues.push('undefined_point_mistaken_for_no_limit');
      }
      if (averageAsExactLimit(text)) issues.push('finite_sample_average_mistaken_for_limit');
      const unique = [...new Set(issues)];
      return { version: 'course-math-guard-r37', issues: unique, valid: unique.length === 0 };
    }
    return prior.validateReply(id,text);
  },
  correctionForQuestion(id,issues=[]){
    if (id === 'fl-r13-formative-GH-02-K03-2') {
      if (issues.includes('stated_two_sided_mean_mismatch')) {
        return '先核对平均值：把两侧的数值相加，再除以 2。连续还要求左右两侧各自趋近同一个值。只改目标点的输出时，附近的规则会变化吗？';
      }
      if (issues.includes('point_change_cannot_alter_side_limits')) {
        return '只修改目标点的取值时，左右附近的规则保持不变。分别比较题目中的左、右趋近值，再想一个点值能否同时与这两个值接上。';
      }
      return null;
    }
    if (id === 'fl-r13-formative-GH-02-K01-1') {
      if (issues.includes('undefined_point_mistaken_for_no_limit')) {
        return '点上是否有定义和附近的趋势是两个问题。先略过输入 1 本身，比较输入从左、右靠近时，输出是否在向同一个数靠近。';
      }
      if (issues.includes('stale_question_scaffold')) {
        return '这一题是根据数表中 x 从两侧靠近 1 时的读数（左侧 3.6、3.96，右侧 4.4、4.04）判断趋近值，请核对当前题目给出的数表。';
      }
      if (issues.includes('stated_two_sided_mean_mismatch') || issues.includes('finite_sample_average_mistaken_for_limit')) {
        return '平均数可以辅助估计，但单独一对读数不能确定极限。比较输入距 1 较远和较近时的两组输出，判断它们是否在向同一个数靠近。';
      }
      return null;
    }
    return prior.correctionForQuestion(id,issues);
  },
  guidedCheckStep(check){
    return prior.guidedCheckStep(check?.checkId?.endsWith('-r37') ?
      {...check,checkId:check.checkId.slice(0,-4)} : check);
  }
};
