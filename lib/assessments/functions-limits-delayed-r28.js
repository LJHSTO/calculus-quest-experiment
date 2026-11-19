'use strict';
const prior=require('./functions-limits-delayed-r12'),bank=require('./functions-limits-r28');
const version='functions-limits-delayed-r28-20261117';
const retention=prior.retention.map((old,i)=>{
  const position=/retention-Z-(\d+)$/.exec(old.id)?.[1];
  const revised=position?bank.forms('Z')[Number(position)-1]:null;
  const q={...structuredClone(revised||old),id:old.id.replace('fl-r12-','fl-r28-'),points:1,instrumentVersion:version};
  if(!position&&i===1)q.question='原程序的计算式是 (x²−36)/(x−6)，允许输入除6以外的所有实数。现在屏幕把计算式简写成 x+6，但程序没有改变允许输入的范围。下面哪个判断正确？';
  return revised?bank.reorderChoices(q,[3,1,0,2,1,3,2,0][i]):q;
});
const transfer=prior.transfer.map(q=>({...structuredClone(q),id:q.id.replace('fl-r12-','fl-r28-'),instrumentVersion:version}));
module.exports={version,retention,transfer};
