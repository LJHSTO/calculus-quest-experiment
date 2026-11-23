'use strict';

const prior = require('./quiz-scaffolds-r16');
const updated = {
  'fl-r13-formative-GH-02-K01-1': {
    facts:'输入 1 处没有定义。左侧记录 3.6、3.96，右侧记录 4.4、4.04，两侧向 4 靠近。不要只根据一侧或输入值判断。',
    levels:[
      '先找到输入 1 左右两侧的记录。越靠近 1，两侧的输出分别靠近哪里？',
      '从左侧依次比较 3.6、3.96，从右侧依次比较 4.4、4.04。看看两侧最近的读数夹着哪个整数。',
      '换一张表：输入 4 的左侧输出依次是 19.5、19.95，右侧是 20.5、20.05。这些读数接向 20。回到原表，沿两侧用同样的办法看。'
    ]
  },
  'fl-r13-formative-GH-02-K03-2': {
    facts:'左极限为 1，右极限为 7。改点值不能改变左右附近的输出。有两个不同的单侧有限极限就没有共同极限。',
    levels:[
      '两侧接向同一个数，才能让点值和两侧都接上。先分别看这里的左极限和右极限。',
      '把左极限 1 和右极限 7 分开写。试着选一个点值，看看它能否和两个数同时相等。',
      '例如左极限 2、右极限 6，改点值后两侧还是接向 2 和 6。再看题里的 1 和 7，想想改变一个点能改动哪一部分。'
    ]
  }
};

module.exports = {
  ...prior,
  forQuestion(id,level) {
    const item=updated[id];
    if(!item)return prior.forQuestion(id,level);
    return {version:'formative-scaffolds-r37-20261119',
      facts:item.facts,text:item.levels[level==='L5'?2:['L3','L4'].includes(level)?1:0]};
  },
  validateReply(id,text){
    if(updated[id])return {valid:true,issues:[]};
    return prior.validateReply(id,text);
  },
  correctionForQuestion(id,issues){
    if(updated[id])return null;
    return prior.correctionForQuestion(id,issues);
  },
  guidedCheckStep(check){
    return prior.guidedCheckStep(check?.checkId?.endsWith('-r37') ?
      {...check,checkId:check.checkId.slice(0,-4)} : check);
  }
};
