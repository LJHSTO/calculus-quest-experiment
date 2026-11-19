'use strict';
const prior=require('./functions-limits-delayed-r29');
const version='functions-limits-delayed-r31-20261117';
const copy=(q,stage,n)=>({...structuredClone(q),id:`fl-r31-${stage}-${n}`,instrumentVersion:version});
const retention=[0,2,3,5,6,7].map((i,n)=>copy(prior.retention[i],'retention',n+1));
const transfer=[0,2,4].map((i,n)=>({...copy(prior.transfer[i],'transfer',n+1),measurementStatus:'exploratory_three_contexts'}));
Object.assign(transfer[2],{knowledgePointId:'GH-02-K03',knowledgePointIds:['GH-02-K02','GH-02-K03'],question:'一段动画切换前的位置越来越靠近8，切换后也越来越靠近8，切换那一帧却放在11。编辑只能改这一帧。怎样消除切换处的位置不连续？',options:[{value:'A',label:'把这一帧放在9.5，取8与11的平均值'},{value:'B',label:'把这一帧放在8，使当时位置与两侧趋近位置一致'},{value:'C',label:'删去这一帧，因为没有位置就不会跳变'},{value:'D',label:'保持11，只要两侧都靠近8就已经连续'},{value:'__unknown__',label:'我不会'}],answer:['B'],analysis:'两侧已经有共同趋近位置8；还需切换帧有位置且等于8。改这一帧为8满足三项条件。'});
module.exports={version,retention,transfer};
