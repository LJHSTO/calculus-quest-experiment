(function(){
  'use strict';
  const params=new URLSearchParams(location.search);
  const seed=params.get('cqOptions');
  const point=document.title;
  function order(options,question,key){
    return seed&&window.SeededOptionOrder?window.SeededOptionOrder.shuffle(options,[seed,point,question],key):options;
  }
  function shuffleNodes(group,question,selector=':scope > option[value]:not([value=""])'){
    if(!group)return;
    const nodes=[...group.querySelectorAll(selector)];
    const selected=group.value;
    const key=node=>node.getAttribute('value')||node.id||node.dataset.option||node.getAttribute('onclick')||node.textContent;
    order(nodes,question,key).forEach(node=>group.append(node));
    if(group.tagName==='SELECT')group.value=selected;
  }
  let stage='';
  function enter(stageId){
    if(!params.has('cqCoreScene')||window.__cqAuthoredPlayback)return;
    stage=stageId;
    if(window.__cqRestoringProgress)return;
    window.parent.postMessage({type:'cq:core-stage-enter',stageId},'*');
  }
  window.CQCoursewareOptions=Object.freeze({order,shuffleNodes,enter,get stage(){return stage;},active:params.get('cqCoreScene')==='openmaic-core-v2'&&params.has('cqOptions')});
  document.addEventListener('DOMContentLoaded',()=>{
    document.querySelectorAll('[data-seeded-options]').forEach(group=>{
      const selector=group.dataset.seededSelector;
      if(selector)group.querySelectorAll(selector).forEach(node=>{node.textContent=node.textContent.replace(/^[ABC]\.\s*/, '');});
      shuffleNodes(group,group.dataset.seededOptions,selector);
    });
  });
})();
