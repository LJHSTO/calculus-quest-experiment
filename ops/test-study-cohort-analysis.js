'use strict';
const assert = require('node:assert/strict');
const {createStore} = require('../lib/three-arm-study');
const analysis = require('../lib/three-arm-analysis');
const timeline = require('../lib/study-interaction-timeline');
const replay = require('../lib/three-arm-replay');
const catalog = require('../lib/admin-study-catalog');

(async () => {
  const SQL = await require('sql.js')();
  const database = new SQL.Database();
  try {
    const study = createStore({db:{getDbSync:()=>database,saveNow(){}},preferences:{}});
    const protocol = study.protocol();
    const at = new Date().toISOString();
    const rows = [
      ['study-legacy', 'formal', undefined], ['study-current', 'formal', 'formal'],
      ['pilot', 'formal', 'human_pilot'], ['staff-sequence', 'formal', 'team_test'],
      ['staff-preview', 'preview', 'preview'], ['old-preview', 'preview', undefined],
      ['bad-label', 'formal', 'unrecognized']
    ];
    for (const [id,mode,dataUse] of rows) {
      const row={id,ownerId:id,studyId:protocol.id,arm:'A',mode,dataUse,protocolFingerprint:protocol.fingerprint,createdAt:at,consentedAt:at,status:'active',assessmentOrder:'XY',reviewedStages:[]};
      database.run('INSERT INTO three_arm_runs VALUES(?,?,?,?,?,?)',[id,id,protocol.id,mode,'A',JSON.stringify(row)]);
    }
    const bundle = study.exportData();
    const expected = {formal:['study-current','study-legacy'], human_pilot:['pilot'], preview:['old-preview','staff-preview','staff-sequence']};
    for (const [mode,ids] of Object.entries(expected)) {
      const options = {mode,protocolFingerprint:protocol.fingerprint,splitSalt:'test-cohort-isolation-salt'};
      const results = analysis.build(bundle,options);
      const times = timeline.build(bundle,options);
      assert.deepEqual(results.participants.map(r=>r.runId).sort(),ids);
      assert.deepEqual(times.summaries.map(r=>r.runId).sort(),ids);
      const choice = mode==='preview'?'team_test':mode;
      assert.deepEqual(results.participants.map(r=>r.dataUse),ids.map(()=>choice));
      const cases = replay.buildReplay(bundle,options);
      assert.equal(cases.participantCount,ids.length);
      if(mode==='human_pilot')assert.equal(cases.dataClass,'human_pilot_consented_records_for_review');
      assert.deepEqual(timeline.build(bundle,{...options,runId:'bad-label'}).summaries,[]);
    }
    const catalogRows=catalog.build(database,protocol).runs;
    assert.deepEqual(catalogRows.filter(r=>r.dataUse==='human_pilot').map(r=>r.id),['pilot']);
    for(const mode of ['formal','human_pilot']){
      const teamBundle={...bundle,dataUse:'team_test'};
      const options={mode,protocolFingerprint:protocol.fingerprint,splitSalt:'test-cohort-isolation-salt'};
      assert.equal(analysis.build(teamBundle,options).counts.assigned,0);
      assert.equal(timeline.build(teamBundle,options).summaries.length,0);
      assert.equal(replay.buildReplay(teamBundle,options).participantCount,0);
    }
    assert(catalog.build(database,protocol,true).runs.every(r=>r.dataUse==='team_test'));
    console.log('PASS: seven synthetic runs, three source filters, legacy formal, wrong label, team database isolation, and matching analysis/timeline/replay/catalog.');
  } finally {database.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
