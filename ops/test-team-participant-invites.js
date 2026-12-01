'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {mock} = require('node:test');
const {execFileSync} = require('node:child_process');

async function checkSchoolBridge() {
  const bridge = require('../lib/team-participant-invitations');
  const key = 'a'.repeat(64);
  const input = {sessionId:'internal-study-1',arm:'B',allowedArms:'B'};
  const invitation = {code:'CQ-QA',registrationUrl:'/calculus_quest/team-test/sequence/join#qa',expiresAt:'2030-01-01T00:00:00Z'};
  let response = {status:200,body:JSON.stringify({ok:true,data:invitation})};
  const received = [];
  const upstream = http.createServer(async (req,res)=>{
    let body = '';
    for await (const chunk of req) body += chunk;
    received.push({path:req.url,method:req.method,key:req.headers['x-team-invite-key'],body:JSON.parse(body)});
    if(req.url!=='/api/team-test/participant-invitation'){
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(response.status).end(response.body);
  });
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const request = http.request;
  const replacement = mock.method(http,'request',(options,handler)=>request({...options,port:upstream.address().port},handler));
  const previousKey = process.env.TEAM_INVITATION_BRIDGE_KEY;
  process.env.TEAM_INVITATION_BRIDGE_KEY = key;
  try {
    assert.deepEqual(await bridge.issueFromSchool(input),invitation);
    assert.deepEqual(received,[{path:'/api/team-test/participant-invitation',method:'POST',key,body:input}]);
    response = {status:404,body:'Not found'};
    await assert.rejects(bridge.issueFromSchool(input),e=>e.status===502&&e.message.includes('找不到团队测试发码接口'));
    response = {status:400,body:JSON.stringify({ok:false,message:'请填写简短的首日场次编号。'})};
    await assert.rejects(bridge.issueFromSchool(input),e=>e.status===400&&e.message==='请填写简短的首日场次编号。');
    response = {status:200,body:JSON.stringify({ok:true,data:{code:'CQ-QA'}})};
    await assert.rejects(bridge.issueFromSchool(input),e=>e.status===502&&e.message.includes('邀请不完整'));
    assert.equal(received.length,4,'each attempt sends exactly one POST');
  } finally {
    replacement.mock.restore();
    if(previousKey===undefined)delete process.env.TEAM_INVITATION_BRIDGE_KEY;
    else process.env.TEAM_INVITATION_BRIDGE_KEY=previousKey;
    await new Promise(resolve=>upstream.close(resolve));
  }
}

async function check(channel) {
  const db = require('../db');
  await db.getDb();
  const preferences = require('../lib/learner-preferences').createStore({db});
  const study = require('../lib/three-arm-study').createStore({db, preferences});
  const sessionId = 'internal-study-1';
  const invite = arm => study.issueTeamParticipantInvite({sessionId, arm});
  if (channel !== 'sequence') {
    assert.throws(() => invite('B'), e => e.status === 403);
    if (!channel) {
      await checkSchoolBridge();
      assert.throws(() => study.issueConsentCode({verified:true,receiptRef:'offline',version:'1',dataUse:'human_pilot'}), e => e.status === 503);
      study.protocol();
      const columns=db.getDbSync().exec('PRAGMA table_info(three_arm_wjx_codes)')[0].values.map(row=>row[1]);
      assert.ok(!columns.includes('team_invitation_arm'));
      process.env.STUDY_NEW_ENROLLMENTS_PAUSED='false';
      const existingPath=study.issueConsentCode({verified:true,receiptRef:'ordinary-formal',sessionId,version:'synthetic'});
      assert.match(existingPath.code,/^CQ-/);
      assert.throws(()=>study.enroll({id:'no-baseline-approval'},{code:existingPath.code}),e=>e.status===409);
    }
    return;
  }
  for (const arm of ['pending', ['A','invalid'], 'toString']) assert.throws(() => invite(arm));
  assert.throws(() => study.issueTeamParticipantInvite({sessionId:'INVALID!',arm:'A'}));
  assert.equal(study.protocol().teacherReview.status,'pending');
  const owners = [], random = [], directed = [];
  function enroll(invitation) {
    const owner = {id:'owner-'+owners.length};
    owners.push(owner);
    study.claimRegistrationCode(owner.id, invitation.code);
    const run = study.enroll(owner,{});
    assert.equal(run.arm, 'pending');
    assert.equal(study.publicRun(run).arm, 'pending');
    assert.equal(run.dataUse, 'team_test');
    const receipt = study.consentStatus(run.id).receipt;
    assert.equal(receipt.signatureMethod, 'synthetic_team_receipt');
    assert.equal(receipt.document.title, '团队内部体验登记');
    assert.throws(() => study.claimRegistrationCode('another-'+owner.id, invitation.code), e => e.status === 403);
    assert.equal(study.enroll(owner,{}).id,run.id);
    assert.throws(() => study.assignAfterPretest(run.id, null), e => e.status === 409);
    const assigned = study.assignAfterPretest(run.id, 4);
    assert.deepEqual(study.assignAfterPretest(run.id, 3), assigned);
    return assigned;
  }
  for (let i=0; i<6; i++) {
    const arm = ['A','B','C'][i%3];
    const target = invite(arm);
    assert.equal(target.arm,arm);
    assert.match(target.code,/^CQ-[0-9A-F]{20}$/);
    const explicit = enroll(target);
    assert.equal(explicit.arm,arm);
    assert.equal(explicit.teamAllocationMode,'directed');
    directed.push(explicit);
    // Existing internal registrations and new random invitations share one random block.
    const ordinary = i%2 ? invite('random') : study.issueConsentCode({verified:true,sessionId,receiptRef:'legacy-'+i,version:'team-test-synthetic'});
    random.push(enroll(ordinary));
  }
  assert.deepEqual(random.map(r=>r.arm).sort(),['A','A','B','B','C','C']);
  for (const group of [random,...['A','B','C'].map(arm=>directed.filter(run=>run.arm===arm))]) {
    for (let i=0;i<group.length;i+=2) assert.notEqual(group[i].assessmentOrder,group[i+1].assessmentOrder);
  }
  const subset=Array.from({length:4},()=>enroll(invite(['B','C'])));
  assert.deepEqual(subset.map(r=>r.arm).sort(),['B','B','C','C']);
  assert.ok(subset.every(r=>r.allocationMode==='subset_random'&&r.allowedArms.join(',')==='B,C'));
  for(let i=0;i<subset.length;i+=2)assert.notEqual(subset[i].assessmentOrder,subset[i+1].assessmentOrder);
  const bundle = study.exportData();
  assert.equal(bundle.runs.length,16);
  assert.equal(bundle.runs.filter(r=>r.teamAllocationMode==='directed').length,6);
  assert.ok(bundle.runs.every(r=>r.dataUse==='team_test'&&r.testChannel==='sequence'));
  assert.equal(new Set(study.consentRecords().map(r=>r.externalReference)).size,16);
  assert.equal(study.protocol().teacherReview.status,'pending');
}

if (process.argv[2]==='child') {
  check(process.env.TEAM_TEST_CHANNEL).catch(e=>{console.error(e);process.exitCode=1;});
} else {
  const tmp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cq-team-invites-')));
  try {
    for (const channel of ['sequence','jump','']) {
      const env={...process.env, NODE_ENV:'test', HOST:'127.0.0.1', TEAM_TEST_CHANNEL:channel, TEAM_TEST_PUBLIC_ORIGIN:'',
        LOCAL_REVIEW_MODE:String(channel==='jump'), STUDY_NEW_ENROLLMENTS_PAUSED:'true',
        DB_PATH:channel?path.join(tmp,'data/rehearsal/team-test',channel+'-r38.db'):path.join(tmp,'formal.db')};
      execFileSync(process.execPath,[__filename,'child'],{cwd:tmp,env,stdio:'inherit'});
    }
    console.log('PASS school invitation bridge, team-only invitations, allocation after the pretest, balanced random blocks and X/Y, isolated exports, legacy registrations and enrollment gates');
  } finally {fs.rmSync(tmp,{recursive:true,force:true});}
}
