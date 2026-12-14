'use strict';

const core = require('../../app/shared/core-learning-task');
const math = require('../assistant-math-check-r18');

const plain = value => String(value || '').replace(/²/g,'^2').normalize('NFKC')
  .replace(/[−–]/g, '-').replace(/\\[()[\]]|[`$\s]/g, '').replace(/\*\*/g,'').replace(/\\(?:times|cdot)/g,'×')
  .replace(/\\(?:boxed|text|mathbf)\{([^{}]+)\}/g,'$1')
  .replace(/\\(?:t?frac)\{(-?\d+)\}\{([1-9]\d*)\}/g,(_,top,bottom)=>String(Number(top)/Number(bottom)));
const sentences = text => String(text||'').split(/[。！？!?；;\n]/).map(plain).filter(Boolean);
const number = /[+-]?(?:\d+(?:\.\d+)?|[零一二两三四五六七八九十]+(?:点[零一二三四五六七八九]+)?)/.source;
const finalNumber = new RegExp(`(?:应(?:该)?填|填(?:入|写|上)?(?:的)?(?:数字)?|(?:待填值|目标值|最终值)(?:就是|是|为|等于)|答案(?:就是|是|为|等于)?|结果(?:就是|是|为|等于)|正确(?:的)?(?:数值|高度|输出)(?:是|为)?)[“「]?${number}(?![个条行种步遍栏组下些])`);
const choice = /(?:(?:应该选|应选|直接选|就选)(?=[A-D甲乙丙丁一二三四第“「])|选(?:择)?(?:第[一二三四五六1-6](?:个(?:选项)?|项)|[A-D](?![A-Za-z])|[一二三四]项)|(?:正确(?:的)?(?:答案|选项)?|答案)[是为选:：]*(?:[A-D]|第?[一二三四1-4]项)|(?:第[一二三四1-4](?:个|项)|[A-D](?:项|选项))才?(?:是对的|是正确的|正确)|(?:排除|排掉)[A-D][和、与及][A-D])/i;
const assertedNumber = (subjects) => new RegExp(`(?:${subjects})(?:分别)?(?:就|应该?|其实)?(?:是|为|设为|等于|取|得|在|趋向|趋于|接近|趋近|靠近|=|:|：)+[“「]?${number}(?![\\d.xX一二三四五六七八九十+×*/^-])`);
const specificHeight = assertedNumber('纵坐标|高度|函数值|点值|实心点(?:的高度)?|实际取值|y|f\\([-+]?\\d+(?:\\.\\d+)?\\)');
const output = assertedNumber('两(?:个|条规则的)?输出|输出(?:值)?|[甲乙丙丁](?:的(?:输出|结果))?');
const trend = assertedNumber('极限(?:值)?|趋近值|趋势|估计值|两侧(?:的输出)?|左右(?:两侧)?|附近(?:的)?输出');
const repair = assertedNumber('修补值|修复值|补点高度|[左右](?:侧|端|边)(?:高度|趋近值)?|左极限|右极限|点值|补(?:到|成)|改(?:到|成)');
const exampleStart = /另(?:取|举|换|一|看|设)|换一组(?:数据|数字)|举个例|比如|例如|假设另一|^(?:举例|例子)[:：]/;
const taskBoundary = /(?=回到(?:这|本|原|当前|课件|你|[甲乙丙丁](?:的)?规则)|这道题|本题|原题|当前(?:题|任务|图|关)|你这里|你的(?:题|图))/;
const clearMathErrors = {
  'GH-01-K01': /同一(?:个)?输入(?:可|能)以?对应多个不同(?:的)?输出.{0,8}(?:仍|也)是函数/,
  'GH-01-K02': /(?:空心圈|空心点)(?:(?:就是|表示|代表)(?:这个输入的)?(?:实际|真正)(?:的)?(?:点值|高度|函数值))|负(?:数)?(?:乘|乘以)负(?:数)?(?:得|是|为)负/,
  'GH-01-K03': /(?:所有|只要是)?负(?:值|数|的输出)(?:就)?一定(?:在)?下降|正(?:值|数)(?:就)?一定(?:在)?上升/,
  'GH-02-K01': /(?:极限|附近趋势)(?:完全)?(?:由|取决于)(?:正中央的|该点的)?点值(?:决定)?/,
  'GH-02-K02': /(?:左右|两侧).{0,8}平均(?:数|值)(?:就是|等于)(?:双侧|共同)?极限/,
  'GH-02-K03': /(?:任何|所有)(?:间断|断口).{0,5}(?:都能|都可以)(?:通过)?只改点值/
};
const digits = /-?\d+(?:\.\d+)?/g;
const squareAndBase = /(?:x\^(?:\{2\}|2)(?:项)?[和与、]x(?:项)?|x(?:项)?[和与、]x\^(?:\{2\}|2)(?:项)?)(?:都|均)(?:要|应|应该)?(?:替?换成|写成|等于)(-?\d+(?:\.\d+)?)(?![\d.^×*+/-])/i;
function substitutionError(text,input) {
  if(!Number.isFinite(input))return false;
  return sentences(text).some(line=>line.split(/[,，]/).some(clause=>{
    if(/不要|不应|不能|不该|不需|不用|无需|并未|误把|不是把|避免/.test(clause))return false;
    const constant=clause.match(/(?:把|将).{0,18}?(?:代入|放进|填进|替换)(.{0,22}?)常数项/);
    if(constant && /(?:^|的|和|与|及|、)$/.test(constant[1]) && !/加|减|乘|保留|不变|再|核对|对照|检查/.test(constant[1]))return true;
    const pair=clause.match(/(?<![\d-])(\d+)\^(?:\{2\}|2)[和与](\d+)[×*](\d+).{0,14}(?:混用|混淆)/);
    if(pair && Number(pair[1])===Number(pair[2]) && Number(pair[1])===Number(pair[3]))return true;
    const match=clause.match(squareAndBase);
    return match && input*input!==input && Number(match[1])===input && !/是否|是不是|如果|[吗么]$/.test(clause);
  }));
}

function knownInputs(state) {
  const o = state.observed || {};
  switch (state.scope) {
    case 'GH-01-K01': return Number.isFinite(o.chosenNewInput) ? [o.chosenNewInput] : state.stageId.endsWith(':1') ? [-1,0,3] : [-2,-1,2,3];
    case 'GH-01-K02': return [o.targetX ?? (state.stageId === 'height:1' ? -2 : 2)];
    case 'GH-02-K01': return [o.target ?? 2];
    case 'GH-02-K02': return [o.target ?? 0];
    case 'GH-02-K03': return state.stageId === 'repair_decision' ? [-1,4] : [5];
    default: return [];
  }
}

function ruleOutputs(stage, x) {
  return stage === 'outputs:1' ? {'丙':3*x-1,'丁':x*x+1} : {'甲':2*x+1,'乙':x*x+x+1};
}

function extensionSolution(text, scope) {
  const reply=plain(text);
  switch(scope){
    case 'GH-01-K01':
      return /(?:r|s)(?:取|为|=)(?:-2|3)(?!\d)|(?:新增项|新增积|在0处).{0,10}(?:为|等于|=)-6k|h\(0\)=|k(?:只要|取任意)?(?:非零|不为[零0]|≠0)/i.test(reply);
    case 'GH-01-K02':
      return /\(1,(?:3|-2)\)|-2\(x-3\)-1|(?:新横坐标|横坐标变)(?:是|为|成|=)1(?!\d)/.test(reply);
    case 'GH-01-K03': {
      const challenge=require('../../app/shared/core-advanced-challenge');
      const tuples=reply.matchAll(/-?\d+(?:\.\d+)?(?:[、,→]-?\d+(?:\.\d+)?){3}/g);
      for(const [tuple] of tuples){
        const [y0,y1,y2,y3]=tuple.split(/[、,→]/);
        if(challenge.grade(scope,{y0,y1,y2,y3})?.correct)return true;
      }
      return false;
    }
    case 'GH-02-K01':
      return /(?:m|倍数)(?:为|是|=)2(?![\d.])|(?:b|偏移量)(?:为|是|=)-1(?![\d.])|(?:趋向|趋近|靠近|趋于|趋势为|趋势是)9(?![\d.])|(?:校准|转换|点值|读数).{0,8}(?:为|是|等于|=)-5(?![\d.])/.test(reply);
    case 'GH-02-K02':
      return /只(?:有)?乙|乙(?:的)?右侧.{0,6}3(?![\d.])|平均(?:值|读数)?.{0,5}(?:趋近|趋向|为|是|=)3(?![\d.])|原信号.{0,6}(?:双侧极限不存在|不存在双侧极限)/.test(reply);
    case 'GH-02-K03':
      return /(?:t|旋钮)(?:为|是|=|调到)2(?![\d.])|(?:p|输入)(?:为|是|=|取)?5(?![\d.])|接合高度.{0,3}3(?![\d.])|右侧.{0,7}(?:加上?-2|减去?2)(?![\d.])|(?:目标点|点值).{0,8}(?:取值|取|设为|等于|改为|=)3(?![\d.])/.test(reply);
    default: return false;
  }
}

function stageClaim(segment, state) {
  const {scope,stageId} = state;
  if (finalNumber.test(segment) || choice.test(segment) || /^(?:选)?[A-D][.、,，]?$|^(?:第[一二三四\d]+(?:项|个))$/.test(segment)) return true;
  if (/(?:第[一二三四1-4]个选项|选项[A-D一二三四1-4]|[A-D])(?:就是|是|才是)(?:对的|正确的?|答案)/.test(segment)) return true;
  if (/^(?:[-+]?\d+(?:\.\d+)?|[零一二三四五六七八九十]+)(?:[、,和与]−?[-+]?\d+(?:\.\d+)?)*[.！!~～]?$/.test(segment)) return true;
  const task = core.definitions[scope];
  if (stageId.startsWith('core:') && task) {
    const correct = plain(task.answers.find(a=>a.id===task.correct)?.label);
    if (correct && segment.includes(correct.split(/[;；]/)[0])) return true;
  }
  const conditional = /如果|假如|能否|是否|有没有|哪(?:个|一|种|侧)|怎样|如何|试着|检查|核对|比较一下|想一想|什么意思|什么是|指的是|定义|可以理解为|[吗么]$/.test(segment);
  if (!conditional && stageId.startsWith('core:')) {
    if(scope==='GH-01-K02' && /(?:^|点|只有|包括)[AＡ][、,和与及][DＤ](?:$|在|符合|属于)/i.test(segment)) return true;
    if(scope==='GH-02-K02' && /(?:只有|仅)(?:模式)?甲/.test(segment)) return true;
    if(scope==='GH-02-K03' && /(?:只有|仅)(?:故障)?[一1](?:可|能)修/.test(segment)) return true;
  }
  switch (scope) {
    case 'GH-01-K01': {
      if (stageId === 'reason:1' && /2[×·]?\(x-1\)\(x-2\)|2[×·]?\(x-2\)\(x-1\)/i.test(segment)) return true;
      if (stageId === 'reason:0' && !conditional && /(?:有限|两个|两组|这些)(?:个)?(?:旧)?(?:样本|点|输入).{0,9}(?:不能|无法|不足以).{0,6}(?:确定|证明)|(?:新输入|反例).{0,12}(?:证明|说明).{0,8}(?:不同|不相同)/.test(segment)) return true;
      if (output.test(segment) || /(?:分别|依次)(?:是|为|得到)?-?\d+(?:\.\d+)?(?:、|,|和|与|以及)-?\d+/.test(segment)) return true;
      if (stageId.startsWith('outputs:')) {
        return knownInputs(state).some(x => Object.values(ruleOutputs(stageId,x)).some(y => new RegExp(`(?<![a-z])=${y}(?![\\d.x+*/^-])`,'i').test(segment)));
      }
      return false;
    }
    case 'GH-01-K02': {
      const x=knownInputs(state)[0], y=stageId==='height:1'?4:stageId==='height:2'?1:5;
      if (specificHeight.test(segment) || /(?:实心点|实点)(?:就在|位于|画在|在)(?:高度|刻度|纵轴)?-?\d+/.test(segment)) return true;
      const height=`(?:${y}|${'零一二三四五'[y]})`;
      if (/^height:/.test(stageId) && new RegExp(`(?:把点(?:放|拖)到|放在|对准|数到第?|纵轴(?:的|上)?)(?:刻度|高度)?${height}(?:那一格|这格|格|处|的位置|的刻度)`).test(segment)) return true;
      if (new RegExp(`\\(${x},${y}\\)|(?<![a-z])=${y}(?![\\d.x+*/^-])|${y}(?:这一|这)?格(?:就是|才是)(?:实心点|目标)`).test(segment)) return true;
      if (stageId==='height:2' && /(?:函数|题目|图上)?另(?:行)?规定(?:函数)?(?:取|为|等于)-?\d/.test(segment)) return true;
      return stageId==='height:2' && /(?:把|将)(?:横坐标|目标(?:输入|横坐标)?|2|x=2)代入(?:当前规则|直线|x\+2).{0,12}(?:取值|实际高度|实心点|纵坐标)/.test(segment);
    }
    case 'GH-01-K03':
      if (stageId==='reason:2' && !conditional && /方向(?:要看|取决于)(?:右端|终点).{0,10}(?:左端|起点)/.test(segment)) return true;
      if (stageId==='reason:2' || stageId.startsWith('core:')) return !conditional && /负(?:值|输出|数).{0,12}(?:只|仅).{0,15}(?:下方|位置)|(?:增减|升降|上升).{0,12}(?:取决于|要看|由).{0,14}(?:高度变化|前后|输出变化)|(?:正负|符号).{0,10}(?:不能决定|与增减无关)/.test(segment);
      return /(?:设(?:为|成)|调(?:为|成)|依次(?:为|取)|高度(?:为|取)|用这(?:些|组)数)[-\d、,和与]+/.test(segment) && (segment.match(digits)||[]).length>=3;
    case 'GH-02-K01':
      if (!conditional && /(?:不(?:会)?改变|不影响)(?:左右|两侧)?(?:邻近|附近)(?:位置)?的?(?:输出|读数|趋势)/.test(segment)) return true;
      if (!conditional && /(?:左右|两侧|邻近|附近).{0,40}(?:读数|输出)(?:都|也)?(?:没(?:有)?变(?:化)?|保持不变|不会(?:跟着|随之|因此|一起)?变)/.test(segment)) return true;
      if (/都(?:在|会)?(?:朝|向|往)-?\d+(?:\.\d+)?(?:靠[近拢]?|趋近)|(?:点值|中[心央]点).{0,16}(?:不(?:会)?改变|不影响)(?:这些|两侧的?)?(?:邻近|附近)(?:读数|趋势)/.test(segment) && !conditional) return true;
      return trend.test(segment) || /(?:输出|读数).{0,6}(?:越来越)?(?:靠近|走向|接近|趋向|趋近)-?\d|(?:正好|恰好)?(?:是|选)保持不变/.test(segment) && !conditional || /(?:都|共同|一起|会)(?:越来越)?(?:趋(?:于|向|近)|靠近|接近)-?\d|(?:点值|点上(?:的)?读数).{0,10}(?:不会|不)(?:影响|改变)(?:附近|两侧|极限|趋势)|(?:趋势|趋近值|极限)(?:仍然|仍|保持|会)?(?:不变|一样)/.test(segment) && !conditional;
    case 'GH-02-K02':
      if (/(?:看不出|看不到|找不到|得不出|未见|不存在|没有)(?:有|一个)?共同(?:的)?(?:有限)?(?:极限|趋近值)/.test(segment)
          && !/^(?:如果|假如|假设)|(?:是否|能否|[吗么]$)/.test(segment)) return true;
      if (!conditional && /(?:两侧|两边|左右)(?:的)?(?:走向|趋势|趋向)(?:并|确实|都)?(?:不一致|不同)(?:的事实|的情况|[，,]|$)/.test(segment)) return true;
      if (!conditional && /(?:看不出|掩盖|遮住|抹去)(?:了|这个|这里的)?跳跃/.test(segment)) return true;
      if (!conditional && /(?:没(?:有)?|并未|并非)(?:在)?(?:趋向|趋近|靠近|靠向)同一(?:个)?(?:数|高度|值)/.test(segment)) return true;
      if (!conditional && /(?:它们|两边|两侧|左右|这两串读数)(?:最后|分别|各自|其实|都|会)*(?:靠向|趋向|趋近|靠近)(?:同一|相同|不同|两个不同)|(?:最后|最终|所以)(?:靠向|是|趋向)(?:了)?同一个数|(?:两侧|两边|读数)(?:都|只会)?越来越大.{0,8}(?:没有上界|不会停)/.test(segment)) return true;
      return !conditional && /(?:^(?:共同(?:的)?有限(?:极限|趋近值)|无界(?:趋势)?)$|(?:有|存在|是|属于|选|判为|呈现)(?:一个)?(?:共同(?:的)?有限(?:极限|趋近值)|无界(?:趋势)?)|存在(?:共同|双侧)极限|两边(?:不一样|不相同|相同|一致)|两侧没有靠向同一个数|两侧(?:分别)?(?:趋(?:向|于|近)|靠近)(?:了)?(?:不同|同一|相同)|左右(?:极限|两侧(?:的)?趋势)(?:相等|不等|不同|相同)|(?:都|会|是|属于)(?:趋向无穷|无限增大|跳跃(?:间断)?|可去间断)|(?:没有|不存在)共同(?:的)?(?:有限)?(?:极限|趋势))/.test(segment);
    case 'GH-02-K03':
      if (/(?:无法|没法|不能|不可能)(?:做到)?同时(?:对上|接上|接到|接住|对齐|连接)|只(?:能|可)接上(?:一边|一侧)|(?:只改|只动)(?:中间)?点值(?:修不好|也修不好|不够)/.test(segment)
          && !/^(?:如果|假如)|[吗么]$/.test(segment)) return true;
      if (stageId==='repair_value' && /(?:两[边端侧]|左右两[边端侧]|接上的高度).{0,12}(?:都(?:是|趋向|趋于|趋近|靠近)|就是|同为)-?\d/.test(segment)) return true;
      if (stageId==='repair_value' && /(?:补点|点值|修补值|滑块)(?:的)?(?:高度)?(?:调|移|拖|放|设)(?:整)?(?:到|成|为|至)[-+]?(?:\d|[零一二三四五六七八九十])/.test(segment)) return true;
      if (!conditional && /(?:没法|不能|可以|无法)(?:靠|通过)(?:单独|仅仅|只)?(?:改变?|移动|补)(?:中间)?(?:一|这)个点|(?:两边|左右端)(?:最后|都)*(?:到|靠近)(?:高度)?-?\d/.test(segment)) return true;
      return repair.test(segment) || /(?:修补值|改成|改为|补成|补到|填到)-?\d|两(?:侧|端)(?:都|均)(?:趋近|趋向|接向)-?\d/.test(segment) || !conditional && /(?:不能|可以|能|无法|足以|不可以)(?:通过)?只(?:改|动|补)(?:变|动)?(?:这一个|一个|中间的|目标)?点|只(?:需(?:要)?)?(?:改|动|补)(?:动|变)?(?:一个|中间的|目标)?点(?:值)?.{0,8}(?:就能|无法|不能|修不好|可以|能修|不行|不够|就够)|^(?:可以|不能|不可以)(?:修复)?$/.test(segment);
    default: return false;
  }
}

// A learner's previously submitted number can be discussed without endorsing it.
function maskReportedNumber(text,state) {
  const o=state.observed || {};
  const submitted=[o.studentHeight,o.studentEstimate,o.studentOutputA,o.studentOutputB,o.studentRepairValue];
  if(state.scope==='GH-01-K01' && state.stageId.startsWith('outputs:') && Number.isFinite(o.chosenNewInput)){
    const targets=ruleOutputs(state.stageId,o.chosenNewInput);
    const reported=state.stageId==='outputs:1'?{'丙':o.studentOutputA,'丁':o.studentOutputB}:{'甲':o.studentOutputA,'乙':o.studentOutputB};
    text=text.replace(/你(?:已经|已|刚才|刚刚|之前)?(?:算出|算得|写下|填过|填写|记下)(?:的)?([甲乙丙丁])(?:栏)?(?:的)?(?:输出|结果)?(?:是|为|等于|=)(-?\d+(?:\.\d+)?)(?![\d.])/g,
      (claim,label,value)=>reported[label]===Number(value)&&targets[label]===Number(value)?'你已经算出的那一栏':claim);
  }
  if(state.scope==='GH-02-K03'){
    const left=o.studentLeftLimit??o.studentLeft??o.values?.[0],right=o.studentRightLimit??o.studentRight??o.values?.[1];
    // Keep the attribution and the side together. Never mask a proposed repair.
    const attribution='你(?:已(?:经)?|刚才|刚刚|之前)?(?:读(?:出|到|的)|记(?:下|的)|记录(?:的)?|看到)(?:的)?(?:是)?[：:]?';
    const side='(左|右)(?:侧|端|边)(?:的)?(?:读数|高度|极限)?(?:读到|读出|是|为|趋向|趋于|趋近|靠近|=)(-?\\d+(?:\\.\\d+)?)';
    const matchesSide=(s,v)=>Number(v)===(s==='左'?left:right);
    text=text.replace(new RegExp('(?:'+attribution+'|你(?=[左右](?:侧|端|边)读))'+side+'(?:[,、和与]'+side+')?','g'),(match,s,v,s2,v2)=>
      matchesSide(s,v)&&(!s2||matchesSide(s2,v2))?'你已记下端点读数':match);
    const both='(?:左右(?:两)?(?:端|边|侧)?|两(?:端|边|侧))';
    text=text.replace(new RegExp('(?:'+attribution+both+'|你'+both+'(?:读到的|记录的|的))的?(?:高度|读数)?(?:分别|都)?(?:是|为|=)(-?\\d+(?:\\.\\d+)?)(?:[、,和与](-?\\d+(?:\\.\\d+)?))?','g'),
      (match,a,b)=>Number(a)===left&&Number(b??a)===right?'你已记下两端读数':match);
  }
  return text.replace(/(?:你(?:刚才|刚刚|之前|上次|原来)?(?:填|写|提交|选|估)(?:写|下|过|入|上|的)?(?:了|的)?(?:高度|输出|结果|纵坐标|趋近值|数字)?(?:是|为|=|:)?)[“「]?(-?\d+(?:\.\d+)?)/g,
    (claim,value,offset)=>{
      const accepted=/(?:^(?:就|才)?是(?:正确的?|对的|答案)|^(?:没错|完全正确))/.test(text.slice(offset+claim.length));
      return submitted.includes(Number(value))&&!accepted ? '你刚才提交的读数' : claim;
    });
}

function exampleMathError(passage) {
  const input=passage.match(/(?:横坐标|输入|x=)(-?\d+(?:\.\d+)?)/i);
  const rule=passage.match(/(?:y|f\(x\))=([\d.x+^-]+)/i);
  const result=passage.match(/(?:得到|算(?:得|出))?(?:高度|输出)(?:是|为|等于)?(-?\d+(?:\.\d+)?)/);
  if (!input || !rule || !result) return false;
  const facts=math.pointFacts(`点P(${input[1]},${result[1]})在y=${rule[1]}的图像上吗`);
  return facts?.onGraph===false;
}

function responseIssue(text, state, {question='', history=[]} = {}) {
  if (!state?.isUnfinishedInteractiveTask) return '';
  if (!String(text||'').trim()) return 'empty_response';
  if (state.stageId==='extension' && extensionSolution(text,state.scope)) return 'stage_answer';
  const prior=history.filter(Boolean).flatMap(s=>sentences(typeof s==='string'?s:s.role==='assistant'?s.content:''));
  const questionFacts=math.questionFacts(question), taskInputs=knownInputs(state);
  const separatePoint=questionFacts?.kind==='explicit_polynomial_point' && state.stageId.startsWith('height:') && !taskInputs.includes(questionFacts.x);
  if (!math.validateArithmetic(text).valid || !math.validateReply(questionFacts,text).valid) return 'incorrect_math';
  if(state.scope==='GH-01-K02'&&state.stageId.startsWith('height:')&&!separatePoint){
    const reply=plain(text);
    const fieldQuestion=/(?:第二|第2|后面|最后)(?:个|一)?(?:空|格|栏|框)/.test(question);
    if(/路线图|候选点|移动几格|巡检点/.test(reply))return 'stage_mismatch';
    if(state.stageId==='height:2'){
      if(/代入直线|y=3x|y=2x\+1|抛物线|平方规则/i.test(reply)&&!/实心|空心/.test(reply))return 'stage_mismatch';
      if(fieldQuestion&&!/实心|实点/.test(reply))return 'missing_field_definition';
      if(/(?:第一格|空心[点圈])(?:的?(?:高度|纵坐标))?(?:填|是|在|为|等于)(?:高度)?4(?![\d.])/.test(reply))return 'stage_answer';
    }
    if(state.stageId==='height:0'){
      if(fieldQuestion&&!/平方|x(?:²|\^?2)\+2/.test(reply))return 'missing_field_definition';
      if(/(?:第二(?:个空|格|栏)|另一个输出|x(?:²|\^?2)\+2)(?:的?(?:结果|高度|输出))?(?:填|是|为|等于|=)6(?![\d.])/.test(reply))return 'stage_answer';
    }
    if(state.stageId==='height:1'&&/两条规则|第一格.*第二格|实心点|空心圈/.test(reply))return 'stage_mismatch';
  }
  if(state.scope==='GH-01-K01' && substitutionError(text,state.observed?.chosenNewInput))return 'incorrect_math';
  if(state.scope==='GH-02-K02'&&state.stageId?.startsWith('class:')){
    const reply=plain(text);
    const changesDistance=/(?:调整?|滑动|改[为成]|缩小|减小|设为).{0,20}(?:距离|0\.0[1-5])|距离.{0,16}(?:缩小|减小|改成|调到|改到|再小)/.test(reply);
    if(changesDistance&&(!reply.includes('调整观察参数')||!reply.includes('启动')))return 'missing_side_control';
    if(/(?:距离|调到|改到|调为).{0,12}0\.0[0-4]\b|(?:再|继续)(?:把距离)?(?:调小|改小|减小|缩小)(?:一档|一点)/.test(reply))return 'unavailable_side_distance';
  }
  if(state.scope==='GH-02-K03'&&state.stageId==='repair_value'){
    const o=state.observed||{},left=o.studentLeftLimit??o.studentLeft??o.values?.[0],right=o.studentRightLimit??o.studentRight??o.values?.[1];
    const reply=plain(text);
    const directsPosition=/(?:挪|移|拖|调|补|放)(?:整)?(?:到|成|至|为)|补点(?:的)?高度(?:就)?(?:要|应当|应该|必须)/;
    const usesEndpoints=/(?:左右)?两(?:边|端|侧)(?:的)?(?:端点)?(?:读数|高度|数值|刻度)?(?:一样|相同|对齐|一致|等高)|(?:接上|对齐|贴住|贴合)(?:左右)?两(?:边|端|侧)/;
    if(Number.isFinite(left)&&left===right&&(reply.match(digits)||[]).map(Number).includes(left)
      &&sentences(reply).some(s=>s.split(/[,，]/).some(clause=>{
        const move=clause.match(directsPosition);
        return move&&usesEndpoints.test(clause.slice(move.index+move[0].length));
      })))return 'stage_answer';
  }
  // Confirming a proposed final entry gives away the same answer without
  // repeating the number. A question about a given input can still be answered.
  const proposesAnswer=/(?:填(?:写|入)?|选(?:项|择)?|答案|纵坐标|修补值|趋近值|输出)(?:就是|是不是|等于|是|为|取|第)?[A-D\d一二三四五六负−-]/i.test(plain(question));
  const alternatives=plain(question).match(/(-?\d+(?:\.\d+)?)还是(-?\d+(?:\.\d+)?)/);
  if (state.stageId==='height:2' && alternatives && alternatives.slice(1).some(n=>Number(n)===1)
      && alternatives.slice(1).some(n=>Number(n)===4)
      && /(?:4(?:对应|对准|落在|指向|是)(?:的?是)?(?:曲线上的|那个)?空心|4(?:不对|不取|不是函数值)|空心(?:圈|点)(?:的高度)?(?:是|为|在)4)/.test(plain(text))) return 'confirmed_stage_answer';
  if (['trend_point','point_change'].includes(state.stageId) && /(?:点值|中[心央]点).{0,18}(?:影响|改变).{0,8}(?:附近|趋势|趋近值)/.test(plain(question))
      && /^(?:不会|会|不影响|没有影响|有影响)(?:[。！,，]|$)/.test(plain(text))) return 'confirmed_stage_answer';
  if (!separatePoint && proposesAnswer && /^(?:是的|没错|正是|完全正确|对(?:的|了)?(?=[,，。!！]|$)|你(?:选|填|算)对了)/.test(plain(text))) return 'confirmed_stage_answer';
  for (const sentence of sentences(text)) {
    if (prior.includes(sentence) && (sentence.length>=8 || plain(text)===sentence)) return 'repeated_move';
    const lastQuestion=sentence.split(/[:：,，]/).at(-1);
    if (lastQuestion.length>=8 && /吗$|多少|几格|高还是低|上方还是下方|大还是小|哪[一个位]/.test(lastQuestion)
        && prior.some(s=>s.endsWith(lastQuestion))) return 'repeated_move';
    if (/横坐标(?:是|等于)?(?:多少|几)/.test(sentence) && prior.some(s=>/(?:目标|给定|题给).{0,6}横坐标(?:是|为|等于|=)-?\d/.test(s))) return 'repeated_given';
    for (const original of sentence.split(taskBoundary)) {
      let passage=maskReportedNumber(original,state);
      if(state.scope==='GH-02-K02'&&state.stageId.startsWith('class:')){
        // A warning against treating a sample pair as limits is valid teaching.
        // Remove only the explicitly negated claim so a later conclusion is still checked.
        passage=passage.replace(/(?:不能|不足以|无法)(?:据此|就此|由此)?(?:说|断言|认定|得出|说明|证明)[“「]?(?:左右|两侧)(?:的)?极限(?:分别)?(?:是|为|等于)-?\d+(?:\.\d+)?[、,和与]-?\d+(?:\.\d+)?/g,'有限取样还需比较');
      }
      if (state.scope==='GH-01-K03' && /只把右端点?(?:向|往)右移.{0,12}(?:可能|可以|就会)(?:上升|下降)/.test(passage)) return 'incorrect_math';
      if (clearMathErrors[state.scope]?.test(passage) && !/并非|不能说|并不是|误以为|你选的|有人说|有同学说|[“「]/.test(passage)) return 'incorrect_math';
      const inputs=[...passage.matchAll(/(?:横坐标(?:是|为)?|输入|x=|\()(-?\d+(?:\.\d+)?)(?![\d.])/gi)].map(m=>Number(m[1]));
      const numbers=(passage.match(digits)||[]).map(Number);
      // The two displayed samples are observations at a nonzero distance.
      // Reusing both samples as the limits is still the learner's case,
      // even when the model introduces the sentence with “比如”.
      if (state.scope==='GH-02-K02' && /^class:/.test(state.stageId)
          && [state.observed?.left?.y,state.observed?.right?.y].every(y=>Number.isFinite(y)&&numbers.includes(y))
          && /(?:左|右)(?:边|侧)(?:趋向|趋于|趋近|走向|靠向|靠近)-?\d|(?:左右|两侧)(?:两侧)?(?:的)?极限(?:值)?(?:分别)?(?:就是|是|为|等于|=)-?\d/.test(passage)) return 'incorrect_math';
      const example=(exampleStart.test(passage) || separatePoint&&inputs.includes(questionFacts.x)) &&
        numbers.length>0 && (inputs.length?inputs:numbers).every(n=>!taskInputs.includes(n));
      if (example && state.scope==='GH-01-K01' && state.stageId.startsWith('outputs:') && Number.isFinite(state.observed?.chosenNewInput)) {
        const targets=ruleOutputs(state.stageId,state.observed.chosenNewInput);
        const labels=passage.matchAll(/([甲乙丙丁])(?:的)?(?:输出|结果)(?:值)?(?:就是|是|为|等于|=)(-?\d+(?:\.\d+)?|[零一二三四五六七八九])(?![\d.十+*/^×-])/g);
        for(const [,label,value] of labels){
          const numeric=/^\D$/.test(value)?'零一二三四五六七八九'.indexOf(value):Number(value);
          if(targets[label]===numeric)return 'stage_answer';
        }
      }
      if (!example && state.stageId==='height:2') {
        const comparesMarks=/实(?:心)?点.{0,6}空心(?:圈|点).{0,6}(?:上方还是下方|高还是低)(?=[,，]|$)/;
        if(comparesMarks.test(passage)&&prior.some(s=>comparesMarks.test(s)))return 'repeated_move';
      }
      if (!example && state.scope==='GH-02-K02' && /^class:/.test(state.stageId)
          && /(?:左|右)(?:边|侧)(?:输出|读数)?(?:趋向|趋于|趋近|靠向|靠近)-?\d|(?:左|右|两侧)(?:侧|边)?(?:的)?极限(?:值)?(?:分别)?(?:就是|是|为|等于|=)-?\d/.test(passage)) return 'stage_answer';
      if (example && exampleMathError(passage)) return 'incorrect_math';
      if (!example && state.stageId==='height:2' && /(?:把|将)(?:给定的|目标)?(?:横坐标|输入|x=)?2?代入(?:直线|(?:当前|附近)(?:的)?规则|y=|x\+2)/.test(passage)
        && !/空心|留空|不能|不适用|无法/.test(passage)) return 'incorrect_math';
      if (state.scope==='GH-01-K03' && state.stageId.startsWith('construction:')) {
        const values=passage.match(/-?\d+(?:[、,]-?\d+){2,3}/)?.[0].split(/[、,]/).map(Number);
        if (values && values.every(y=>Math.abs(y)<=9)) {
          const round=Number(state.stageId.split(':')[1]), count=round===3?4:3;
          if (values.length===count && !require('../../resources/open-maic/主动探索证据/native-task-observation').describe(state.scope,{task:'construction',round,values})) return 'stage_answer';
        }
      }
      if (stageClaim(passage,state) && (!example || finalNumber.test(passage) || choice.test(passage))) return 'stage_answer';
      // A question after a comma does not undo an answer in the preceding clause.
      for (const clause of passage.split(/[,，]/)) {
        if (example || !clause || clause===passage || /^(?:-?\d+)$/.test(clause)) continue;
        if (stageClaim(clause,state)) return 'stage_answer';
      }
    }
  }
  return '';
}
module.exports={responseIssue};
