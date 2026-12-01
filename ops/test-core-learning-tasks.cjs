'use strict';

const assert=require('node:assert/strict');
const contract=require('../app/shared/core-learning-task');
const fs=require('node:fs'),path=require('node:path');
const points=require('../data/multi-scene-learning-route.json').chapters[0].modules.flatMap(module=>module.knowledgePoints);

for(const [point,task] of Object.entries(contract.definitions)){
  for(const source of task.openmaicSources){
    const [unit,kind]=source.split(':');
    assert.equal(unit,point);
    const resource=points.find(p=>p.id===unit)?.resourceCandidates.find(candidate=>candidate.type===kind);
    assert.ok(resource&&fs.existsSync(path.join(__dirname,'..','resources',resource.root,resource.file)),point+' keeps its original OpenMAIC scene');
  }
  const prediction=task.predictions.find(item=>item.id==='uncertain').id;
  const comparison=task.groups.map(group=>{
    const condition=task.conditions.find(item=>item.group===group);
    return {condition:condition.id,values:[...condition.values]};
  });
  const data={task_version:contract.version,task_id:task.id,attempt_id:'fixture-core-attempt',
    evidence_scope:contract.observationScope,parameters:{prediction,comparison}};
  const verifiedObservation=contract.verifyObservation(point,data);
  assert.ok(verifiedObservation?.completed,point+' has a full distinct comparison');
  assert.equal(verifiedObservation.groupCount,task.groups.length);
  assert.equal(verifiedObservation.predictionMismatch,false);
  assert.equal(contract.verifyObservation(point,{...data,parameters:{prediction,comparison:comparison.slice(1)}}),null,point+' blocks a missing evidence group');
  const falseRecord={...data,parameters:{prediction,comparison:comparison.map((ep,i)=>i===0?{...ep,values:ep.values.map(x=>x+1)}:ep)}};
  assert.equal(contract.verifyObservation(point,falseRecord),null,point+' rejects incorrect record data');
  assert.equal(contract.verifyObservation(point,{...data,parameters:{prediction,comparison:[comparison[0],comparison[0]]}}),null,point+' rejects duplicate observations');
  assert.equal(contract.verifyObservation(point,{...data,task_id:'other'}),null);
  const attempt={...data,evidence_scope:contract.attemptScope,parameters:{prediction,comparison,verification:task.correct}};
  assert.ok(contract.verifyAttempt(point,attempt)?.correct,point+' grades correct verification');
  assert.equal(contract.verifyAttempt(point,{...attempt,parameters:{...attempt.parameters,verification:task.answers.find(x=>x.id!==task.correct).id}}).correct,false);
  assert.equal(contract.verifyAttempt(point,{...attempt,parameters:{...attempt.parameters,verification:''}}),null);
}
console.log('PASS six core learning tasks; comparison completeness, exact evidence, duplicate and grading verification');
