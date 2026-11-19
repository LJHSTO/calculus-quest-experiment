'use strict';
// Keep the inlined runtime in the shipped lessons aligned with its source.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const points=require('../data/multi-scene-learning-route.json').chapters.find(c=>c.id==='V14-C1').modules.flatMap(m=>m.knowledgePoints||[]);
const source=fs.readFileSync(path.join(root,'lib/courseware/functions-limits-r10/lecture-runtime.js'),'utf8').trim();
const pattern=/\(function\(\)\{\s*'use strict';\s*function init\(\)\{\s*const id=window\.R10_LESSON_ID[\s\S]*?\n\}\)\(\);/g;
let changed=0,scripts=0;
for(const point of points)for(const resource of point.resourceCandidates){
  const file=path.join(root,'resources',resource.root,resource.file),before=fs.readFileSync(file,'utf8');
  assert.equal([...before.matchAll(pattern)].length,1,`${point.id}/${resource.type}: expected one lecture runtime`);
  let after=before.replace(pattern,()=>source).replaceAll('Math.max(420, window.innerHeight - top)','Math.max(260, window.innerHeight - top)');
  if(resource.type==='visualization3d'){
    after=after.replace(/\n?<style data-space-layout-r30>[\s\S]*?<\/style>\n?/g,'');
    after=after.replace('</head>','<style data-space-layout-r30>\n'+fs.readFileSync(path.join(root,'lib/courseware/space-layout-r30.css'),'utf8')+'\n</style>\n</head>');
  }
  if(resource.type==='simulation'&&['GH-01-K01','GH-02-K01'].includes(point.id)){
    after=after.replace(/\n?<style data-simulation-layout-r30>[\s\S]*?<\/style>\n?/g,'');
    after=after.replace('</head>','<style data-simulation-layout-r30>\n'+fs.readFileSync(path.join(root,'lib/courseware/simulation-layout-r30.css'),'utf8')+'\n</style>\n</head>');
  }
  if(resource.type==='mindMap'&&point.id==='GH-02-K03'){
    after=after.replaceAll('连续判定：三层漏斗结构','连续判定：依次核对三个条件');
    after=after.replace(/(<script[^>]*id="widget-config"[^>]*>)([\s\S]*?)(<\/script>)/,(_,a,json,b)=>{
      const config=JSON.parse(json),positions={n1:[100,45],n2:[100,145],n3:[350,145],n4:[600,145],n5:[850,145],n6:[350,285],n7:[600,285],n8:[100,285]};
      for(const n of config.nodes)[n.x,n.y]=positions[n.id];
      return a+JSON.stringify(config)+b;
    });
    after=after.replace(/(<svg id="diagramSvg")[^>]*>/,'$1 width="960" height="340" viewBox="0 0 960 340">');
    after=after.replace('const isRevealed = revealedEdges.has(edgeKey);','const isRevealed = revealedNodes.has(edge.from) && revealedNodes.has(edge.to);');
    after=after.replace(/\n?<style data-continuity-map-layout-r30>[\s\S]*?<\/style>\n?/g,'').replace(/\n?<script data-continuity-map-layout-r30>[\s\S]*?<\/script>\n?/g,'');
    after=after.replace('</head>','<style data-continuity-map-layout-r30>\n'+fs.readFileSync(path.join(root,'lib/courseware/continuity-map-layout-r30.css'),'utf8')+'\n</style>\n</head>');
    after=after.replace('</body>','<script data-continuity-map-layout-r30>\n'+fs.readFileSync(path.join(root,'lib/courseware/continuity-map-layout-r30.js'),'utf8')+'\n</script>\n</body>');
  }
  for(const match of after.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
    if(/\btype\s*=\s*["'](?:application\/ld\+json|application\/json|importmap)["']/i.test(match[1])||!match[2].trim())continue;
    if(/\btype\s*=\s*["']module["']/i.test(match[1]))require('node:child_process').execFileSync(process.execPath,['--input-type=module','--check'],{input:match[2]});
    else new vm.Script(match[2],{filename:resource.file});
    scripts++;
  }
  if(after!==before){fs.writeFileSync(file,after);changed++;}
}
console.log(`24 个实际课件已核对，更新 ${changed} 个；${scripts} 段嵌入脚本语法通过。`);
