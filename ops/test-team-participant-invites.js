'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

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
  for (const arm of ['pending', ['A'], 'toString']) assert.throws(() => invite(arm));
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
  for (const group of [random,directed]) {
    for (let i=0;i<group.length;i+=2) assert.notEqual(group[i].assessmentOrder,group[i+1].assessmentOrder);
  }
  const bundle = study.exportData();
  assert.equal(bundle.runs.length,12);
  assert.equal(bundle.runs.filter(r=>r.teamAllocationMode==='directed').length,6);
  assert.ok(bundle.runs.every(r=>r.dataUse==='team_test'&&r.testChannel==='sequence'));
  assert.equal(new Set(study.consentRecords().map(r=>r.externalReference)).size,12);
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
    console.log('PASS team-only invitations, allocation after the pretest, balanced random blocks and X/Y, isolated exports, legacy registrations and enrollment gates');
  } finally {fs.rmSync(tmp,{recursive:true,force:true});}
}
