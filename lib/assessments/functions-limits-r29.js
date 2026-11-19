'use strict';
const prior=require('./functions-limits-r28');
const version='functions-limits-blueprint-r29-20261117';
function choices(q,question,labels,key,analysis,keepFigure=false){Object.assign(q,{question,options:[...labels.map((label,i)=>({value:'ABCD'[i],label})),{value:'__unknown__',label:'我不会'}],answer:['ABCD'[key]],analysis});if(!keepFigure)delete q.figure;return q;}
function short(q,question,referenceAnswer,criteria){Object.assign(q,{question,referenceAnswer,analysis:referenceAnswer,rubric:criteria.map(criterion=>({criterion,points:1}))});delete q.figure;return q;}
function forms(form='X'){
 if(!['X','Y','Z'].includes(form))throw Error('未知试卷');
 const rows=prior.forms(form).map(q=>({...structuredClone(q),id:q.id.replace('fl-r28-','fl-r29-'),pairId:q.pairId.replace('FLR28','FLR29'),instrumentVersion:version,equivalence:{blueprint:'same_construct_response_type_points_different_surface_and_demand',validationStatus:'not_equated_pending_counterbalanced_pilot'}}));
 if(form==='X'){
  short(rows[3],'函数f允许除2以外的所有实数作为输入，按f(x)=x+2计算；函数g允许所有实数，按g(x)=x+2计算。\n①它们是不是同一个函数？②指出一个能区分二者的输入，并分别说明该输入的情况。③提出一种修改，让两个函数相同。④说明修改后为什么相同。','不是。输入2时f没有定义，g(2)=4。可把g的输入范围也去掉2，或给f补定义f(2)=4；修改后二者的输入范围及每个输入的输出都相同。',['判断不是同一个函数','用输入2说明f无定义而g取4','提出有效修改：删去g的输入2或补f(2)=4','说明修改后允许输入及所有对应输出一致']);
  choices(rows[4],'某函数的完整规则是：0≤x≤1时f(x)=x；1<x≤2时f(x)=1。要给[0,2]整段贴标签，哪项合适？',['严格上升，因为后面的值没有变小','不能说整段严格上升，因为1.2与1.8的输出相同','严格下降，因为后半段水平','无法判断，因为没有逐个列出所有输入'],1,'严格上升要求每个较大输入都给出更大输出；后半段有不同输入共享输出，不能把不下降等同严格上升。');
 }
 if(form==='Y'){
  choices(rows[0],'某关系允许输入1、2、3，记录为：1对应4；2对应4；3同时对应5和6。怎样只删除一条对应关系，就能使每个允许输入恰好有一个输出？',['删去1对应4','删去2对应4','删去3对应5或3对应6中的一条','删去任意一条都可以'],2,'不同输入可以同输出；冲突在输入3有两个输出，删除其中一个即可。');
  choices(rows[1],'只知道某函数在输入0、1时的输出。小周想据此算出输入2的输出。补充哪一条信息后，这个值才能确定？',['明确函数在全部输入上的计算规则是f(x)=3x+1','输出值都是正数','曲线没有断开','这两个记录已经复核无误'],0,'完整规则可直接确定所问输出；正值、连续或记录正确均不唯一决定未观测输入的值。');
  choices(rows[2],'紫线表示函数的完整图像。乙的横坐标保持4不变，要把乙移到函数图像上，应把它的纵坐标改成多少？',['4','7','8','9'],3,'在横坐标4处紫线高度为9；只改纵坐标至9。',true);
  short(rows[3],'函数h只允许输入0、1、2，对应输出依次为1、3、5。函数k也允许输入0、1、2，对应输出依次为1、3、8。\n①二者是不是同一个函数？②找出造成差异的输入及两个输出。③只改k的一条对应关系，使两个函数相同。④说明修改后为什么相同。','不是。输入2时h(2)=5，k(2)=8；把k(2)改成5即可。二者允许输入相同，修改后每个输入的输出也相同。',['判断不是同一个函数','指出输入2及输出5、8的差异','把k(2)改成5','说明允许输入范围与每个对应输出都相同']);
  choices(rows[4],'某连续函数已知f(0)=1、f(1)=3、f(2)=5。要证明它在[0,2]严格上升，下面哪种说明足够？',['再查一个中间位置，输出也比前一个大','说明任意u<v都满足f(u)<f(v)','说明三个已知点可以连成一条直线','说明函数在整段都有定义'],1,'严格上升必须适用于整个区间的任意有序输入对，有限采样不够。');
  choices(rows[5],'一条曲线在区间内某两点满足：较小输入的输出为7，较大输入的输出为4。以下两种判断分别怎样？甲：整段严格上升；乙：整段严格下降。',['甲已被反驳；乙仍需其他证据','甲乙都已被证明','甲乙都不可能成立','甲仍可能成立；乙已被证明'],0,'一个逆序对可否定整段严格上升，但不能证明所有输入对都下降。');
  choices(rows[6],'图中的完整规则保持不变，只把恰好x=4时的实心点从2移到12。当x从两侧越来越靠近4但不取4时，输出的趋近目标会怎样？',['变成12','变成2','两侧不再有共同目标','仍是9'],3,'附近线段没改，趋近目标仍是9。',true);
  short(rows[7],'某计算器按y=2x+1计算。目标输出为5，要求输出与5的距离严格小于0.2。小周把允许输入设为1.9≤x≤2.1。\n①这个范围内的每个输入都合格吗？②找一个不合格的允许输入，算出输出。③修改允许输入范围，使其中每个输入都合格。④说明你的范围为什么能保证要求。','不全合格。x=2.1时y=5.2，与5的距离等于0.2，不是小于0.2（1.9同样可用）。改为1.9<x<2.1或更小的非空邻域；输出偏差是输入相对2偏差的2倍。',['指出原范围不能保证全部合格','以1.9或2.1说明输出为4.8或5.2且偏差等于上限','给出不含端点的有效输入邻域，接受更小范围','解释输出偏差为2倍输入偏差，整个所给范围满足严格小于']);
  choices(rows[8],'小周把图中实心点9当作左右两侧的趋近值。哪句修改说明正确？',['左右两侧都趋近4，实心点9另记为这一点的值','左侧趋近4，右侧必须趋近9','先把点值改成4，才能讨论附近趋势','图中两条线斜率不同，所以无法有共同趋近值'],0,'左右规则都趋近4；实心点的单点值为9。',true);
  short(rows[9],'输入从左侧靠近2时，按f(x)=x+4计算；从右侧靠近2时，按f(x)=2x+c计算；恰好x=2的输出为10。\n①分别写出两侧的趋近值（可含c）。②求使两侧趋近同一个数的c。③有同学提出只把点值10改成6、保留c=1，也能让两侧趋近一致。判断并说明理由。','左侧趋近6；右侧趋近4+c；需c=2。只改点值不改变右侧趋近5的事实，因此保留c=1不行。',['左侧趋近6','右侧趋近4+c','求出c=2','否定只改点值而保留c=1，并说明单点不改变两侧附近规则']);
  choices(rows[10],'有人说：“这幅图在x=3处有尖角，所以一定不连续。”哪项证据足以判断这句话不成立？',['图上只要有实心点就连续','左右线段斜率不同','左右都趋近0，且这一点的实际值为0','这里的输入是整数'],2,'共同趋近值和点值相等，满足连续；尖角不影响此判断。',true);
  short(rows[11],'一段函数在输入4附近的完整规则为：左侧f(x)=x+2；右侧f(x)=2x−2；点值f(4)=9。甲建议删去f(4)，乙建议把f(4)改成6。\n①分别求两侧的趋近值。②只考虑在输入4处连续，选择可行的建议。③说明另一建议为什么不能达到要求。','两侧都趋近6。乙可行，把f(4)设为6。甲删去点值会使函数在该点无定义，仍不能在这里连续。',['左侧趋近6','右侧趋近6','选择乙并说明点值与共同趋近值相等','指出甲删去点值后该点无定义，不能连续']);
 }
 return rows;
}
function questions(phase,form){if(!['pre','post','retention'].includes(phase))throw Error('无效测量阶段');return forms(form||({pre:'X',post:'Y',retention:'Z'}[phase])).map(q=>({...q,id:q.id.replace('fl-r29-','fl-r29-'+phase+'-')}));}
function publicForm(phase,form){const selected=form||({pre:'X',post:'Y',retention:'Z'}[phase]);return {...prior.publicForm(phase,selected),instrumentVersion:version,items:questions(phase,selected).map(({answer,analysis,rubric,referenceAnswer,commentPrompt,hasAnswer,...q})=>q)};}
module.exports={...prior,version,forms,questions,publicForm};
