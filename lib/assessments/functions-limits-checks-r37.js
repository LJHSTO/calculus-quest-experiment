'use strict';

const prior = require('./functions-limits-checks-r34');
const figures = require('./assessment-figures-r37');
const reading = require('./functions-limits-reading-r37');
const version = 'functions-limits-checks-r37-20261119';
const redrawn = new Set([9,10,11,16,33,34,35,40,41,42,43,48]);

function revise(item, index, targeted) {
  const number = index + 1;
  const next = { ...item, id: item.id + '-r37', previousId: item.id, instrumentVersion: version,
    options: item.options.map(option=>option.value==='__unknown__'?{...option,label:'我不会'}:option) };
  if(!next.options.some(option=>option.value==='__unknown__'))next.options.push({value:'__unknown__',label:'我不会'});
  if (targeted && number >= 25 && number <= 28) return reading.revise('targeted-'+number, next);
  if (!targeted && number >= 25 && number <= 32) return reading.revise('support-'+number, next);
  if (!targeted && redrawn.has(number)) next.figure = figures.publicFigure('support-'+number);
  return next;
}

const common = prior.common.map((item,index)=>revise(item,index,false));
const specific = prior.specific.map((item,index)=>revise(item,index,true));
module.exports = { version, common, specific };
