'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const r1=require('./functions-limits-r1'),r2=require('./functions-limits-r2'),r7=require('./functions-limits-r7'),r10=require('./functions-limits-r10'),r11=require('./functions-limits-r11'),r12=require('./functions-limits-r12'),r13=require('./functions-limits-r13'),r14=require('./functions-limits-r14'),r28=require('./functions-limits-r28'),r29=require('./functions-limits-r29'),r31=require('./functions-limits-r31'),r32=require('./functions-limits-r32');
const figures=require('./assessment-figures-r11'),figuresR13=require('./assessment-figures-r13'),probes=require('./functions-limits-probes-r10');
const probesR12=require('./functions-limits-probes-r12'),currentProbes=require('./functions-limits-probes-r13');
const r34=require('./functions-limits-r34'),r35=require('./functions-limits-r35'),r37=require('./functions-limits-r37'),latest=require('./functions-limits-r52'),figuresR37=require('./assessment-figures-r37'),figuresR34=require('./assessment-figures-r34.json');
function withLegacyForms(bank){
  if(typeof bank.forms==='function')return bank;
  return {...bank,forms(form='X'){
    if(form==='Z')return bank.retention||[];
    return bank.questions(form==='Y'?'post':'pre');
  }};
}
const registeredBanks=[r1,r2,r7,r10,r11,r12,r13,r14,r28,r29,r31,r32,r34,r35,r37,latest].map(withLegacyForms);
const banks=new Map(registeredBanks.map(bank=>[bank.version,bank]));
const versionNumbers=new Map([[1,r1],[2,r2],[7,r7],[10,r10],[11,r11],[12,r12],[13,r13],[14,r14],[28,r28],[29,r29],[31,r31],[32,r32],[34,r34],[35,r35],[37,r37],[52,latest]]);
const versionedFormative=new Map([r37,latest].map(bank=>[bank.version,bank]));
const revisedFormativeVersions=[r34.version,r35.version,r37.version,latest.version];
const currentFormativeVersions=[r13.version,r14.version,r28.version,r29.version,r31.version,r32.version,...revisedFormativeVersions];
const oldFormativeVersion='functions-limits-formative-r11-20261107',formativeVersion=currentProbes.formativeVersion;
const formativeVersionFor = version => versionedFormative.get(version)?.formativeVersion ?? (
  currentFormativeVersions.includes(version) ? formativeVersion : version === r12.version ? probesR12.formativeVersion : oldFormativeVersion);
const selections=[[8,10],[9,10],[9,10],[8,9],[8,10],[9,10]];
function questionIdentityFingerprint(route){
  const identity=(route.chapters||[]).flatMap(chapter=>[
    ...['preQuiz','postQuiz'].flatMap(phase=>(chapter.flow?.[phase]?.questions||[]).map(q=>({chapterId:chapter.id,unitId:`${chapter.id}-${phase==='preQuiz'?'pre':'post'}`,id:q.id,sourceId:q.sourceId,type:q.type,knowledgePointIds:q.knowledgePointIds,points:q.points}))),
    ...(chapter.modules||[]).flatMap(m=>(m.knowledgePoints||[]).flatMap(p=>(p.formativeQuiz?.questions||[]).map(q=>({chapterId:chapter.id,unitId:`${p.id}-formative`,id:q.id,sourceId:q.sourceId,type:q.type,knowledgePointIds:q.knowledgePointIds,adaptiveRole:q.adaptiveRole,points:q.points}))))
  ]);return crypto.createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}
function forVersion(version=latest.version){return banks.get(version)||null;}
function versionForQuestionId(questionId){
  const value=String(questionId||'');
  const match=value.match(/(?:^|-)fl-r(\d+)(?:-|$)/i);
  if(!match)return null;
  return versionNumbers.get(Number(match[1]))?.version||null;
}
function versionForQuestionIds(questionIds=[]){
  for(const id of questionIds){const version=versionForQuestionId(id);if(version)return version;}
  return null;
}
function versionForRun(run){
  if(!run)return r12.version;
  const frozen=run.assessmentVersion||run.runtimeManifest?.proactiveDefinition?.courseAssessmentVersion;
  if(frozen && banks.has(frozen))return frozen;
  if(run.assessmentVersion)return null;
  return /(?:^|-)r13(?:-|$)/.test(run.studyVersion||'')?r13.version:/(?:^|-)r12(?:-|$)/.test(run.studyVersion||'')?r12.version:/(?:^|-)r11(?:-|$)/.test(run.studyVersion||'')?r11.version:r10.version;
}
function formative(pointIndex,version=latest.version){if(revisedFormativeVersions.includes(version))return currentProbes.formative(pointIndex).map((q,i)=>{
  const number=2*pointIndex+i+1,bank=versionedFormative.get(version);
  return bank?bank.reviseFormative(number,q):r34.revised('formative',number,q);
});if(currentFormativeVersions.includes(version))return currentProbes.formative(pointIndex);if(version===r12.version)return probesR12.formative(pointIndex);return selections[pointIndex].map((variant,i)=>{
  const q=probes.raw(pointIndex,variant),scope=r11.ids[pointIndex];
  return {...q,id:`fl-r11-formative-${scope}-${i+1}`,type:'single',question:q.prompt,points:1,answer:[q.answer],
    knowledgePointId:scope,knowledgePointIds:[scope],instrumentVersion:oldFormativeVersion,assessmentRole:'common_formative',
    sourceProbeId:q.id,options:[...q.options,{value:'__unknown__',label:'我不会'},{value:'__skip__',label:'暂不作答'}]};
});}
function routeFor(route,version=latest.version){
  const bank=forVersion(version);if(!bank)throw new Error('数学测量版本不可用，原记录未改动。');
  const copy=structuredClone(route);
  if(version===r10.version)return copy;
  const chapter=copy.chapters.find(c=>c.id==='V14-C1');if(!chapter)return copy;
  copy.versionId=version;chapter.assessmentVersion=version;
  chapter.assessmentRevision={...chapter.assessmentRevision,version};
  for(const phase of ['pre','post']){
    const quiz=chapter.flow[phase+'Quiz'],form=phase==='pre'?'X':'Y',alternate=phase==='pre'?'Y':'X';
    Object.assign(quiz,{instrumentVersion:version,questionCount:bank.questions(phase,form).length,questions:bank.questions(phase,form),alternateFormQuestions:bank.questions(phase,alternate)});
  }
  for(const point of chapter.modules.flatMap(m=>m.knowledgePoints||[])){
    const index=bank.ids.indexOf(point.id);if(index<0)continue;
    point.formativeQuiz={...point.formativeQuiz,questionCount:2,instrumentVersion:formativeVersionFor(version),questions:formative(index,version)};
  }
  copy.quizKnowledgePointCuration={...copy.quizKnowledgePointCuration,questionSetPreserved:false,questionSetFingerprint:questionIdentityFingerprint(copy)};
  return copy;
}
const figureRecords=new Map([...figures.assets(),...figuresR13.assets(),...Object.values(figuresR34),...figuresR37.assets()].map(f=>[f.src,f]));
function publicFigure(value){
  const known=figureRecords.get(value?.src);if(!known)return null;
  if(known.version===figuresR37.version)return figuresR37.publicFigure(known.id);
  if(known.version==='functions-limits-figures-r34')return structuredClone(known);
  return known.src.startsWith(figuresR13.prefix)?figuresR13.publicFigure(known.id):figures.publicFigure(known.id);
}
function verifyFigureAssets(root){
  const digests={};for(const item of figureRecords.values()){
    const digest=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,item.src))).digest('hex');
    if(digest!==item.sha256)throw new Error(`测量图形完整性校验失败：${item.src}`);
    digests[item.src]=digest;
  }return digests;
}
function exportInstruments(){return Object.fromEntries([...banks].map(([version,bank])=>[version,{
  version,forms:Object.fromEntries(['X','Y','Z'].map(form=>[form,bank.forms(form)])),
  delayed:require(version===latest.version?'./functions-limits-delayed-r52':revisedFormativeVersions.includes(version)?'./functions-limits-delayed-r34':[r31.version,r32.version].includes(version)?'./functions-limits-delayed-r31':version===r29.version?'./functions-limits-delayed-r29':version===r28.version?'./functions-limits-delayed-r28':[r12.version,...currentFormativeVersions].includes(version)?'./functions-limits-delayed-r12':version===r11.version?'./functions-limits-delayed-r11':'./functions-limits-delayed-r10'),
  ...(version!==r10.version?{formativeVersion:formativeVersionFor(version),formative:bank.ids.map((id,i)=>({knowledgePointId:id,items:formative(i,version)})),figures:[...figureRecords.values()].map(({svg,...record})=>record)}:
    {formative:require('../../data/multi-scene-learning-route.json').chapters.find(c=>c.id==='V14-C1').modules.flatMap(m=>m.knowledgePoints||[]).map(p=>({knowledgePointId:p.id,items:p.formativeQuiz?.questions||[]}))})
}]));}
function exportDelayed(mathBanks){
  const instruments=[...Object.values(mathBanks).map(bank=>bank.delayed),require('./functions-limits-delayed-r65')];
  return Object.fromEntries(instruments.map(instrument=>[instrument.version,instrument]));
}
module.exports={exportDelayed,version:latest.version,legacyVersion:r10.version,formativeVersion,forVersion,versionForRun,versionForQuestionId,versionForQuestionIds,routeFor,questionIdentityFingerprint,formative,publicFigure,verifyFigureAssets,exportInstruments,
  versions:[...banks.keys()],figurePaths:[...figureRecords.keys()],delayedVersion:version=>version===latest.version?require('./functions-limits-delayed-r52').version:revisedFormativeVersions.includes(version)?'functions-limits-delayed-r34-20261119':[r31.version,r32.version].includes(version)?'functions-limits-delayed-r31-20261117':version===r29.version?'functions-limits-delayed-r29-20261117':version===r28.version?'functions-limits-delayed-r28-20261117':[r12.version,...currentFormativeVersions].includes(version)?'functions-limits-delayed-r12-20261108':version===r11.version?'functions-limits-delayed-r11-20261107':'functions-limits-delayed-r10',formativeCount:version=>[r11.version,r12.version,...currentFormativeVersions].includes(version)?2:3};
