(function (root) {
  'use strict';
  const ink='#344763', grid='#dbe3ef', lineColor='#5548bb', hollow='#ad6100', solid='#007968';
  const number=value=>String(value).replace('-', '−');
  function element(tag, attributes) {
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [name,value] of Object.entries(attributes)) node.setAttribute(name,value);
    return node;
  }
  function plot(height, description) {
    const chart=element('svg',{viewBox:`0 0 320 ${height}`,role:'img','aria-label':description});
    chart.style.display='block';
    chart.style.width='100%';
    const line=(x1,y1,x2,y2,stroke=grid,width=1,dash='')=>chart.append(element('line',{
      x1,y1,x2,y2,stroke,'stroke-width':width,'stroke-dasharray':dash
    }));
    function text(x,y,label,anchor='middle',fill=ink) {
      const node=element('text',{x,y,'text-anchor':anchor,fill,'font-size':13});
      node.textContent=label;
      chart.append(node);
    }
    function marker(cx,cy,open,color=open?hollow:solid) {
      chart.append(element('circle',{cx,cy,r:open?6:5,fill:open?'#fff':color,
        stroke:open?color:'#fff','stroke-width':open?2.6:1.4,'data-marker':open?'hole':'point'}));
    }
    return {chart,line,text,marker};
  }

  // Both panes use one coordinate system. Everything in the second pane comes
  // from the learner's draft, including the line chosen in the dropdown.
  function coordinates({x,hole,point,rule},step=1) {
    const marks=[];
    if (x!=null && hole!=null) marks.push(`空心圈 (${number(x)}, ${number(hole)})`);
    if (x!=null && point!=null) marks.push(`实心点 (${number(x)}, ${number(point)})`);
    if (rule) marks.push(rule.label);
    const {chart,line,text,marker}=plot(236,marks.join('，') || '待填写的坐标图');
    const px=v=>160+20*v/step, py=v=>116-20*v/step;
    for (let i=-7;i<=7;i++) {
      if (i===0) continue;
      const v=i*step;
      line(px(v),16,px(v),216);
      if (i%2===0) text(px(v),232,number(v));
      if (Math.abs(i)<=5) {
        line(20,py(v),300,py(v));
        text(16,py(v)+4,number(v),'end');
      }
    }
    line(12,py(0),305,py(0),ink,1.5);
    line(px(0),9,px(0),223,ink,1.5);
    text(310,110,'x');text(172,13,'y');text(160,232,'0');
    if (x!=null) line(px(x),16,px(x),216,'#9085c9',1.4,'4 4');
    if (rule) {
      const left=Math.max(-7*step,Math.min((-5*step-rule.intercept)/rule.slope,(5*step-rule.intercept)/rule.slope));
      const right=Math.min(7*step,Math.max((-5*step-rule.intercept)/rule.slope,(5*step-rule.intercept)/rule.slope));
      if(left<right)line(px(left),py(rule.slope*left+rule.intercept),px(right),py(rule.slope*right+rule.intercept),lineColor,2.6);
    }
    if (x!=null && hole!=null) marker(px(x),py(hole),true);
    if (x!=null && point!=null) marker(px(x),py(point),false);
    return chart;
  }

  function readings({x,hole,point}) {
    const {chart,line,text,marker}=plot(150,`x = ${x}，空心圈高度 ${hole}，实心点高度 ${point}`);
    const y=v=>126-104*v/(Math.max(hole,point)+1);
    line(46,12,46,126,ink,1.6);line(46,126,302,126,ink,1.6);
    line(186,18,186,126,'#9085c9',1.3,'4 4');
    text(34,130,'0');text(186,144,`x = ${x}`);text(35,15,'y');
    for(const [v,open] of [[hole,true],[point,false]]) {
      line(46,y(v),186,y(v),'#8091a6',1,'4 3');text(35,y(v)+4,number(v));
      marker(186,y(v),open);text(202,y(v)+4,open?'空心圈':'实心点','start',open?hollow:solid);
    }
    return chart;
  }

  function heights({values}) {
    const {chart,line,text,marker}=plot(150,`从左到右的高度为 ${values.map(number).join('、')}`);
    const low=Math.min(0,...values),high=Math.max(0,...values);
    const x=i=>48+224*i/(values.length-1), y=v=>117-86*(v-low)/(high-low);
    line(18,y(0),302,y(0),ink,1.5);text(11,y(0)+4,'0');
    for(let i=1;i<values.length;i++)line(x(i-1),y(values[i-1]),x(i),y(values[i]),lineColor,3);
    values.forEach((v,i)=>{
      marker(x(i),y(v),false,lineColor);
      text(x(i),y(v)+(v<0?19:-12),number(v));
    });
    return chart;
  }

  function sides({left,right,point}) {
    const description=`从左侧趋近 ${left}，从右侧趋近 ${right}`+(point==null?'':`，点值 ${point}`);
    const {chart,line,text,marker}=plot(164,description);
    const low=Math.min(left,right,point??left)-1, high=Math.max(left,right,point??right)+1;
    const y=v=>134-102*(v-low)/(high-low);
    line(160,17,160,141,'#8091a6',1.3,'4 4');
    line(32,y(left-1),160,y(left),lineColor,3);
    line(160,y(right),288,y(right+1),'#087a75',3);
    marker(160,y(left),true,lineColor);
    if(right!==left)marker(160,y(right),true,'#087a75');
    text(146,y(left)-10,`左侧趋近 ${left}`,'end',lineColor);
    text(174,y(right)+20,`右侧趋近 ${right}`,'start','#087a75');
    if(point!=null){marker(160,y(point),false);text(174,y(point)+5,`点值 ${point}`,'start');}
    text(160,156,'目标位置 · 趋势示意');
    return chart;
  }

  function samples({rows}) {
    const table=document.createElement('table');
    table.className='practice-samples';
    for(const [index,values] of rows.entries()){
      const row=table.insertRow();
      for(const [column,value] of values.entries()){
        const cell=document.createElement(index&&column?'td':'th');
        if(!index||!column)cell.scope=index?'row':'col';
        cell.textContent=value;
        row.append(cell);
      }
    }
    return table;
  }

  function maskedLine() {
    const {chart,line,text}=plot(192,'直线经过 (0, 1) 和 (2, 3)，x = 1 附近被遮住。');
    const x=v=>94+62*v, y=v=>158-34*v;
    for(let v=0;v<=4;v++){
      line(x(-1),y(v),x(3),y(v),v===0?ink:grid);
      text(80,y(v)+4,v,'end');
    }
    for(let v=-1;v<=3;v++){
      line(x(v),y(4),x(v),y(0),v===0?ink:grid);
      text(x(v),177,number(v));
    }
    text(295,162,'x');text(94,13,'y');
    line(x(-1),y(0),x(3),y(4),lineColor,3);
    line(x(1)+17,y(2)+17,x(1)+36,y(2)+36,ink,5);
    chart.append(element('circle',{cx:x(1),cy:y(2),r:24,fill:'#edf1f8',stroke:ink,'stroke-width':2}));
    text(x(1),y(2)+5,'?');
    return chart;
  }

  function elevator({points}) {
    const {chart,line,text,marker}=plot(206,'电梯采样记录，'+points.map(([t,h])=>`${t} 秒 ${h} 米`).join('，'));
    const x=t=>31+20*t, y=h=>166-15*h;
    for(const h of [0,3,6,9]){
      line(x(0),y(h),x(12),y(h),h===0?ink:grid);
      text(21,y(h)+4,h,'end');
    }
    line(x(0),23,x(0),y(0),ink);
    text(10,14,'高度（米）','start');text(312,201,'时间（秒）','end');
    for(const [t,h] of points){
      if(t)line(x(t),y(h),x(t),y(0),'#93a1bb',1,'3 3');
      text(x(t),183,t);
      marker(x(t),y(h),false,lineColor);
      if(t)text(x(t),y(h)-10,h,t===8?'end':t===9?'start':'middle',lineColor);
    }
    return chart;
  }

  function practice(figure) {
    if(figure?.practice==='coordinates')return coordinates(figure);
    if(figure?.practice==='readings')return readings(figure);
    if(figure?.practice==='heights')return heights(figure);
    if(figure?.practice==='sides')return sides(figure);
    if(figure?.practice==='samples')return samples(figure);
    if(figure?.practice==='maskedLine')return maskedLine();
    if(figure?.practice==='elevator')return elevator(figure);
    return null;
  }
  root.PracticeGraphs=Object.freeze({coordinates,practice});
})(window);
