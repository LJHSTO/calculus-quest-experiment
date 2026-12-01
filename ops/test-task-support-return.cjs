'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');

async function main(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  page.setDefaultTimeout(8000);
  try{
    await page.setContent('<main id="learn-view"><article class="question-card" data-question="q2"><h2>第二题</h2></article></main>');
    await page.evaluate(()=>{
      window.currentView='learn';
      window.state={returnToQuiz:null};
      window.quizUnit={id:'GH-02-K01-formative',type:'quiz'};
      window.lessonUnit={id:'GH-02-K01',type:'knowledge'};
      window.currentUnit=quizUnit;
      window.getUnit=id=>id?(id===lessonUnit.id?lessonUnit:id===quizUnit.id?quizUnit:null):currentUnit;
      window.selectUnit=id=>{if(id!==lessonUnit.id)return false;currentUnit=lessonUnit;return true;};
      window.coreLearningTaskEnabled=()=>true;
      window.quizResourceTargetAccessible=()=>true;
      window.setKnowledgeSceneType=(id,type)=>{window.selectedScene=[id,type];return true;};
      window.saveState=()=>{};
      window.CoreLearningTask={definitions:{'GH-02-K01':{}},originalScenes:{}};
      window.LearningWorkspace={openCore(){window.opened='core';window.surface='interactive';return true;},showInteractive(){window.surface='interactive';return true;},showLecture(){window.surface='slide';return true;},showTask(){window.taskShown=true;}};
      window.KnowledgeAssistant={
        designSpaceSnapshot:()=>window.snap,
        createSupportContent(){const section=document.createElement('section');const button=document.createElement('button');button.type='button';button.textContent='回课件试一试';button.onclick=()=>TaskSupport.returnToTask();section.append(button);return section;},
        observeSupportOffer(){},refreshSupportSurface(){},trackSupportSurface(){}
      };
      window.snap={ownerKey:'pilot',runId:'run-1',learningGeneration:1,generation:1,scopeKey:quizUnit.id,unitId:quizUnit.id,unitType:'quiz',quizSubmitted:true,quizResourceUnitId:lessonUnit.id,sceneType:'slide',learningSurface:'lesson',signedIn:true,active:true,locked:false,taskReady:true,view:{placement:'inline',modality:'tip',format:'plain'},offer:{id:'offer-1',decisionId:'decision-1',questionId:'q2',sceneType:'slide'}};
    });
    await page.addScriptTag({path:path.join(root,'app/main/task-support.js')});
    await page.evaluate(()=>TaskSupport.sync(snap));
    const button=page.getByRole('button',{name:'回课件试一试',exact:true});
    await button.click();
    assert.equal(await page.evaluate(()=>currentUnit.id),'GH-02-K01');
    assert.equal(await page.evaluate(()=>window.opened),'core');
    assert.equal(await page.evaluate(()=>window.surface),'interactive');
    assert.equal(await page.evaluate(()=>state.returnToQuiz.questionId),'q2');
    assert.equal(await page.evaluate(()=>state.returnToQuiz.targetUnitId),'GH-02-K01');
    await page.evaluate(()=>{
      currentUnit=quizUnit;
      window.snap={...window.snap,unitId:quizUnit.id,scopeKey:lessonUnit.id,quizResourceUnitId:''};
      window.opened='';window.surface='';window.state.returnToQuiz=null;
      TaskSupport.sync(window.snap);
    });
    assert.equal(await page.evaluate(()=>TaskSupport.returnToTask()),true);
    assert.equal(await page.evaluate(()=>currentUnit.id),'GH-02-K01');
    assert.equal(await page.evaluate(()=>window.opened),'core');
    assert.equal(await page.evaluate(()=>state.returnToQuiz.targetUnitId),'GH-02-K01');
    console.log('PASS quiz review return opens linked core courseware, normalizes quiz scene, and preserves question context');
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
