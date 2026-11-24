'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {frequencies}=require('../lib/team-invite-frequency');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cq-frequency-test-'));
const file=path.join(dir,'test.db'),sources=[{team:false,id:'school',file:path.join(dir,'never-read')},{team:true,id:'sequence',file}];
const db=new DatabaseSync(file);
try{
 db.exec(`CREATE TABLE three_arm_wjx_codes(code,owner_id,session_id,data_use,verified_at,team_invitation_arm);
 CREATE TABLE three_arm_runs(id,owner_id,mode,arm,document);
 CREATE TABLE learning_state_versions(user_id,generation);
 CREATE TABLE learner_support_cycles(user_id,id,generation,scope,payload_json);
 CREATE TABLE proactive_decisions(id,user_id,scope_key,learning_generation,action,candidate_kind);
 CREATE TABLE proactive_interventions(user_id,decision_id,presentation);
 CREATE TABLE events(user_id,learning_generation,payload);
 CREATE TABLE learning_assistant_messages(id,user_id,learning_generation,unit_id,role,context_json,conversation_id,created_at);`);
 const insert=(table,args)=>db.prepare('INSERT INTO '+table+' VALUES('+args.map(()=>'?').join(',')+')').run(...args);
 const unit='GH-01-K01',run='active';
 for(const [code,owner,arm,dataUse,session] of [
  ['CQ-USE','owner','A','team_test','试一'],['CQ-UNCLAIMED',null,'B','team_test','试一'],['CQ-REGISTERED','wait','C','team_test','试一'],
  ['CQ-EMPTY','before','random','team_test','试二'],['CQ-OLD','past',null,'team_test','试二'],['CQ-FORMAL','forbid','A','formal','试一'],
  ['CQ-0','zero','A','team_test','试三'],['CQ-WITHDRAWN','gone','A','team_test','试三']])insert('three_arm_wjx_codes',[code,owner,session,dataUse,'2026-11-24',arm]);
 for(const [id,owner,configured,status] of [[run,'owner','yes','active'],['old','past','yes','active'],['empty','before',null,'active'],['zero','zero','yes','active'],['gone','gone','yes','withdrawn']]){
  insert('three_arm_runs',[id,owner,'formal','A',JSON.stringify({configuredAt:configured,status})]);insert('learning_state_versions',[id,2]);
 }
 const event=(id,gen,type,data={})=>insert('events',[id,gen,JSON.stringify({unitId:unit,eventType:type,data})]);
 for(const id of [run,'old','zero'])event(id,2,'unit_enter');
 const cycle=(id,origin,decisionId,seen)=>insert('learner_support_cycles',[run,id,2,unit,JSON.stringify({initiation:origin,inquiry:{decisionId,exposure:seen?{at:'today'}:null}})]);
 cycle('linked','agent_initiated_confirmation','ask',true);cycle('self','student_confirmed_need',null,false);
 for(const [id,action,authority,kind] of [['ask','review_mistake','A1','task_difficulty'],['shown','show_hint','A2','task_difficulty'],['unseen','show_hint','A2','task_difficulty'],['manual','show_hint','A2','student_requested_alternative'],['silent','stay_silent','','task_difficulty']]){
  insert('proactive_decisions',[id,run,unit,2,action,kind]);
  if(id!=='silent')insert('proactive_interventions',[run,id,JSON.stringify({authority:{level:authority}})]);
 }
 const receipt=(decisionId,exposureKind,qualifiedVisible=true,gen=2)=>event(run,gen,'proactive_surface_visible',{decisionId,exposureKind,qualifiedVisible});
 receipt('ask','offer');receipt('ask','support_content');receipt('ask','offer');receipt('shown','offer');receipt('shown','support_content');receipt('shown','support_content');
 receipt('unseen','support_content',false);receipt('unseen','support_content',true,1);receipt('manual','support_content');
 const msg=(id,question,origin,intervention,gen=2)=>insert('learning_assistant_messages',[id,run,gen,unit,'user',JSON.stringify({questionId:question,inputOrigin:origin,proactiveInterventionId:intervention}),'thread',id]);
 msg('1','q1','action_button','ask');msg('2','q1','manual_submit','');msg('3','q2','manual_submit','');msg('4','q2','manual_submit','');
 msg('5','q3','programmatic','');msg('6','q4','action_button','',1);
 const got=frequencies({sources,session:'试一'}).participants;
 assert.equal(got.length,3);const get=(code)=>frequencies({sources,code}).participants[0];
 assert.equal(get('cq-use').stage,'已有课内记录');assert.deepEqual(get('CQ-USE').counts,{lessonCount:1,opportunities:3,visibleInvites:1,directHints:1,ownChats:1,ownNeeds:1});
 assert.equal(get('CQ-REGISTERED').stage,'已注册，未进入');assert.equal(get('CQ-UNCLAIMED').stage,'未注册');assert.equal(get('CQ-EMPTY').counts,null);
 assert.equal(get('CQ-WITHDRAWN').counts,null);assert.equal(get('CQ-FORMAL'),undefined);
 assert.equal(get('CQ-OLD').counts.visibleInvites,null);assert.equal(get('CQ-0').counts.visibleInvites,0);
 assert.throws(()=>frequencies({sources,page:-1}),e=>e.status===400);
 // A stored cycle receipt remains valid when the event stream cannot support exact totals.
 db.exec('DROP TABLE events');assert.equal(get('CQ-USE').counts.visibleInvites,1);
 assert.deepEqual(get('CQ-USE').visibility,{status:'at_least',count:1,seen:true});
 assert.deepEqual(get('CQ-0').visibility,{status:'unknown',count:null,seen:null});
 console.log('PASS team invitation frequency: course evidence, exclusions, distinct receipts, generations, missing instrumentation, entry states, and cohort isolation');
}finally{db.close();fs.rmSync(dir,{recursive:true,force:true});}
