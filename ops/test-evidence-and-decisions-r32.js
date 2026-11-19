'use strict';
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const instrument = require('../lib/assessments/regulation-transfer-r32');
const {createStore} = require('../lib/regulation-transfer-session');
const evidence = require('../app/shared/review-evidence');

async function run() {
  const SQL = await require('sql.js')();
  const database = new SQL.Database();
  const db = {getDbSync:()=>database,saveNow(){}};
  const study = {get:id=>({id,arm:id,mode:'preview',regulationVersion:instrument.version})};
  const settings = {db,study,eligibility:()=>({eligible:true})};
  const paths = [['A','hint','self_check','continue'],['B','decline','more_help','hint'],['C','hint','finish_help','decline']];
  for(const [id,plan,actual,outcome] of paths){
    let store = createStore(settings),s = store.state(id);
    function send(action,answers){
      s=store.action(id,{runId:id,revision:s.revision||0,taskId:s.taskId??null,phase:s.phase,requestId:randomUUID(),action,answers});
    }
    send('start');send('begin');
    for(const taskId of ['sensor','rule_evidence']){
      assert.equal(s.taskId,taskId);
      send('next',{initialAnswer:taskId==='sensor'?'C':'B',initialReason:'我核对了题目给的信息。',confidence:'unsure'});
      assert.throws(()=>send('execute',{helpChoice:plan,decisionReason:'我还想核对。',actionChoice:actual}),/先保存/);
      send('commit_decision',{helpChoice:plan,decisionReason:'我还想核对。'});
      store=createStore(settings);s=store.state(id);
      assert.equal(s.decisionCommitted,true);
      assert.throws(()=>send('draft',{decisionReason:'改写原先的理由'}),/打算已保存/);
      assert.throws(()=>send('draft',{selfCheckAnswer:'A'}),/打开原题/);
      send('execute',{actionChoice:actual,actionNote:'我重新看了题意，改变了打算。'});
      assert.equal(s.executedAction,outcome);assert.equal(s.draft.helpChoice,plan);
      if(outcome==='hint'){assert.equal(s.task.help.level,1);send('help');}
      send('next',outcome==='continue'?{selfCheckAnswer:'C',selfCheckReason:'我对照过原题的信息。'}:{});
      send('next',{checkAnswer:taskId==='sensor'?'A':'C',checkReason:'我比较了新题的数据。'});
      send('next',{reflectionDecision:'stop',reflectionReason:'这次我能够解释依据，先独立继续。'});
    }
    assert.throws(()=>send('next',{choice:'keep',configPlan:{D4:'sidebar'},reason:'图被挡住',verification:'用新图检验'}),/清空/);
    send('next',{choice:'keep',configPlan:{},reason:'先用原设置再做一次',verification:'观察能否完整看清另一张图'});send('finish');
    const session = store.exportRecords().sessions.find(x=>x.runId===id);
    for(const task of ['sensor','rule_evidence']){
      const events=session.events.filter(x=>x.taskId===task);
      const committed=events.find(x=>x.type==='decision_committed'), selected=events.find(x=>x.type==='action_selected');
      assert.equal(committed.choice,plan);assert.equal(selected.actual,outcome);assert(committed.sequence<selected.sequence);
      assert.equal(session.responses[task].helpChoice,plan);assert.equal(session.responses[task].actionChoice,actual);
    }
  }
  const at = minute => new Date(Date.UTC(2026,0,1,0,minute)).toISOString();
  const source={phases:[{rounds:[{id:'a',at:at(2),scope:'k',initiator:'agent_ask',seen:true,response:'declined'},{id:'b',at:at(4),scope:'k',initiator:'agent_ask',seen:false,response:'accepted'}]}],
    results:[{questionId:'q2',unitId:'k-formative',at:at(3),correct:false},{questionId:'q2',unitId:'k-formative',at:at(5),correct:true}]};
  const [row]=evidence.pointResults(source,['k'],{k:['q1','q2']});
  assert.equal(row.slots[0],null);assert.equal(row.slots[1].correct,false);assert.equal(row.answered,1);
  assert.equal(evidence.nextFormative(source.phases[0].rounds[0],source,row.first),row.slots[1]);
  assert.equal(evidence.nextFormative(source.phases[0].rounds[1],source,row.first),null);
  assert.equal(evidence.summary(source).accepted,0);assert.equal(evidence.summary(source).declined,1);
  const survey=require('../lib/assessments/three-arm-measures-r32');
  for(const key of ['rule','nearby','evidence']){
    const pre=survey.surveys.find(q=>q.id==='baseline_efficacy_'+key),post=survey.surveys.find(q=>q.id==='efficacy_'+key);
    assert.equal(pre.text,post.text);assert.deepEqual(pre.responseLabels,post.responseLabels);
  }
  assert.equal(survey.onboardingChecks.length,4);
  console.log('PASS: actual decision and action can diverge across all arms; refresh preserves intentions; scores, pending items, review chronology, invitation exposure, and paired items checked.');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
