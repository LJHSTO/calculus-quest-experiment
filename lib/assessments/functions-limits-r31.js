'use strict';
// A new instrument: historical attempts continue to use their frozen bank.
const prior=require('./functions-limits-r29');
const version='functions-limits-blueprint-r31-20261117';
const selected=[0,2,5,6,8,10,3,11];
const blueprint=[['函数唯一输出','single',1],['坐标与图像','single',1],['变化方向与反例','single',1],['附近趋势与点值','single',1],['左右极限','single',1],['连续','single',1],['函数是否相同及修复','short_answer',2],['连续条件及点值修复','short_answer',2]];
function forms(form='X'){
 const rows=selected.map((sourceIndex,index)=>({...structuredClone(prior.forms(form)[sourceIndex]),id:`fl-r31-${form}-${index+1}`,pairId:`FLR31-P${index+1}`,instrumentVersion:version,points:index<6?1:2,sourceAlignment:{construct:blueprint[index][0]},equivalence:{blueprint:'six_concepts_two_reasoned_repairs',validationStatus:'pending_counterbalanced_pilot'}}));
 const domain=form==='X'?{a:2,b:2,name:'f',other:'g'}:form==='Y'?{a:3,b:1,name:'h',other:'k'}:{a:4,b:3,name:'p',other:'q'};
 const {a,b,name,other}=domain;
 Object.assign(rows[6],{question:`函数${name}允许除${a}以外的所有实数作为输入，按${name}(x)=x+${b}计算。函数${other}允许所有实数，按${other}(x)=x+${b}计算。\n①它们是同一个函数吗？用一个具体输入说明依据。②提出一种修改，使两个函数相同。可用短句或数式回答。`,referenceAnswer:`不是。输入${a}时${name}没有定义，而${other}(${a})=${a+b}。可删去${other}的输入${a}，或补定义${name}(${a})=${a+b}。`,rubric:[{criterion:`判断不同，并指出输入${a}时一方无定义而另一方有值；只写“不同”不得此分`,points:1},{criterion:`提出一种有效修改：删去${other}的输入${a}或补定义${name}(${a})=${a+b}；接受等价处理`,points:1}]});
 if(form==='Y')Object.assign(rows[6],{question:'函数h的完整对应记录为：输入−1、0、1，输出依次为0、1、2。函数k还允许输入2，输出为3，其余记录与h相同。\n①它们是同一个函数吗？用一个具体输入说明依据。②只增删一条记录，怎样使两个函数相同？可用短句或数式回答。',referenceAnswer:'不是。输入2时h没有定义，k(2)=3。可删去k中输入2的记录，或给h增加输入2对应3的记录。',rubric:[{criterion:'判断不同，并指出输入2时h无定义而k有值',points:1},{criterion:'删去k的输入2记录或补h(2)=3，提出一种有效处理',points:1}]});
 const repair=form==='X'?{a:2,left:'x+1',right:'3x−3',target:3,point:8}:form==='Y'?{a:4,left:'x+2',right:'2x−2',target:6,point:9}:{a:3,left:'x+4',right:'2x+1',target:7,point:2};
 Object.assign(rows[7],{question:`输入${repair.a}附近的完整规则为：x<${repair.a}时，f(x)=${repair.left}；x>${repair.a}时，f(x)=${repair.right}；f(${repair.a})=${repair.point}。\n①它在输入${repair.a}处连续吗？结合两侧趋势和点值说明。②只改变f(${repair.a})，怎样使它连续？可用短句或数式回答。`,referenceAnswer:`不连续。两侧都趋近${repair.target}，点值${repair.point}与它不同。把f(${repair.a})改成${repair.target}，点值就与共同趋近值相等。`,rubric:[{criterion:`判断不连续，并说明左右均趋近${repair.target}但点值${repair.point}不同`,points:1},{criterion:`把f(${repair.a})改成${repair.target}，使点值等于共同趋近值；接受等价说明`,points:1}]});
 for(const q of rows){if(q.type==='short_answer'){q.analysis=q.referenceAnswer;q.commentPrompt='两项各1分；允许短句与数式。空白或明确跳过保留缺失。';}delete q.readabilityRevision;}
 return rows;
}
function questions(phase,form){if(!['pre','post','retention'].includes(phase))throw Error('无效测量阶段');return forms(form||({pre:'X',post:'Y',retention:'Z'}[phase])).map(q=>({...q,id:q.id.replace('fl-r31-','fl-r31-'+phase+'-')}));}
function publicForm(phase,form){const selectedForm=form||({pre:'X',post:'Y',retention:'Z'}[phase]);return {...prior.publicForm(phase,selectedForm),instrumentVersion:version,maxScore:10,questionCount:8,instructions:'共8题，建议约10分钟。前6题单选，后2题用短句或数式说明依据和处理办法。图中空心点表示未取值，实心点表示实际取值。不会可选“我不会”，未完成内容可保存。',items:questions(phase,selectedForm).map(({answer,analysis,rubric,referenceAnswer,commentPrompt,hasAnswer,...q})=>q)};}
module.exports={...prior,version,blueprint,forms,questions,publicForm};
