'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {serve} = require('../lib/study-data-http');
const {archive, catalogue} = require('../lib/study-data-reader');
const mathVersion = require('../lib/assessments/functions-limits-registry').version;

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'cq-data-center-'));
  const school = path.join(dir,'school.db');
  const sources = [{id:'school',file:school},...['sequence','jump'].map(id=>({id,team:true,file:path.join(dir,id+'-r38.db')}))];
  process.env.STUDY_ADMIN_TEAM_DIR=dir;
  const data = (cohort,key) => JSON.parse([...archive(sources,cohort,key)].join(''));
  const server = http.createServer((req,res)=>serve(req,res,new URL(req.url,'http://localhost'),{
    channel:'',db:{databaseSafetyInfo:()=>({path:school})},checkAdmin:r=>r.headers.authorization==='Bearer synthetic',
    sendJson:(response,status,value)=>{response.writeHead(status,{'Content-Type':'application/json'});response.end(JSON.stringify(value));}
  }));
  try {
    for(const source of sources) {
      const db = new DatabaseSync(source.file);
      db.exec(`CREATE TABLE three_arm_runs(id TEXT,owner_id TEXT,mode TEXT,arm TEXT,study_id TEXT,document TEXT);
        CREATE TABLE three_arm_wjx_codes(receipt_ref TEXT,code TEXT,owner_id TEXT,verified_at TEXT,session_id TEXT,consent_version TEXT,data_use TEXT);
        CREATE TABLE three_arm_records(run_id TEXT,kind TEXT,slot TEXT,document TEXT);
        CREATE TABLE three_arm_protocols(id TEXT, document TEXT);
        CREATE TABLE quiz_results(id TEXT,user_id TEXT,phase TEXT);
        CREATE TABLE three_arm_math_final_scores(record_id TEXT,document TEXT);
        CREATE TABLE learning_assistant_messages(user_id TEXT,message TEXT,created_at TEXT);
        CREATE TABLE pilot_versions(id TEXT,document TEXT);
        CREATE TABLE pilot_enrollments(id TEXT,user_id TEXT,version_id TEXT,status TEXT,generation INTEGER,document TEXT);
        CREATE TABLE sessions(token TEXT);`);
      db.prepare('INSERT INTO sessions VALUES(?)').run('SENSITIVE-DO-NOT-EXPORT');
      db.prepare('INSERT INTO three_arm_protocols VALUES(?,?)').run('v1',JSON.stringify({id:'v1',assessmentVersion:mathVersion}));
      const add=(id,mode,dataUse,status='active')=>{
        const row={id,mode,dataUse,status,createdAt:'2026-11-01T00:00:00Z'};
        db.prepare('INSERT INTO three_arm_runs VALUES(?,?,?,?,?,?)').run(id,'owner-'+id,mode,'A','v1',JSON.stringify(row));
        db.prepare('INSERT INTO quiz_results VALUES(?,?,?)').run('quiz-'+id,id,'pre');
        db.prepare('INSERT INTO three_arm_math_final_scores VALUES(?,?)').run('quiz-'+id,source.id+id);
        db.prepare('INSERT INTO learning_assistant_messages VALUES(?,?,?)').run(id,source.id+':'+id,row.createdAt);
      };
      add('same-id',source.id==='jump'?'preview':'formal',undefined);
      if(!source.team) {
        add('pilot-only','formal','human_pilot');
        add('withdrawn','formal','human_pilot','withdrawn');
        add('older-preview','preview',undefined);
        db.prepare('INSERT INTO three_arm_wjx_codes VALUES(?,?,?,?,?,?,?)').run('ref-1','UNUSED-ACCESS-CODE',null,'2026-11-01','','1','human_pilot');
        for(const mode of ['internal_rehearsal','human_pilot']){
          const doc={id:mode,project:'test',useMode:mode,generation:1,consentAt:'2026-10-01',endedAt:'2026-10-10',status:'finished'};
          db.prepare('INSERT INTO pilot_versions VALUES(?,?)').run(mode,JSON.stringify(doc));
          db.prepare('INSERT INTO pilot_enrollments VALUES(?,?,?,?,?,?)').run(mode,mode,mode,'finished',1,JSON.stringify(doc));
          for(const at of ['2026-09-01','2026-10-02','2026-11-01'])db.prepare('INSERT INTO learning_assistant_messages VALUES(?,?,?)').run(mode,at,at);
        }
      }
      db.close();
    }
    const roster=catalogue(sources);
    assert(roster.sources.every(s=>s.ok));
    const formal=data('formal'),pilot=data('human_pilot'),team=data('team_test');
    assert.deepEqual(formal.participants.map(p=>p.member.key),['school/study/same-id']);
    assert.equal(formal.participants[0].tables.three_arm_math_final_scores[0].document,'schoolsame-id');
    assert.equal(pilot.participants.filter(p=>p.member.type==='study').length,1);
    assert.equal(pilot.excludedWithdrawn.length,1);
    assert.equal(pilot.participants.find(p=>p.member.type==='pilot').tables.learning_assistant_messages.length,1);
    assert(pilot.participants.some(p=>p.registrationOnly));
    assert.equal(team.participants.length,4);
    assert.equal(team.participants.filter(p=>p.member.id==='same-id').length,2);
    assert(!JSON.stringify([formal,pilot,team]).includes('SENSITIVE-DO-NOT-EXPORT'));
    assert(!JSON.stringify(pilot).includes('UNUSED-ACCESS-CODE'));
    assert.throws(()=>data('formal','school/study/pilot-only'),e=>e.status===404);
    assert.throws(()=>data('human_pilot','school/study/withdrawn'),e=>e.status===409);
    assert.deepEqual(data('team_test','sequence/study/same-id').includedSources,['sequence']);

    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/api/admin/study-data/';
    const headers={Authorization:'Bearer synthetic'};
    assert.equal((await fetch(url+'roster')).status,403);
    assert.equal((await (await fetch(url+'roster',{headers})).json()).data.participants.length,roster.participants.length);
    const download=await fetch(url+'export?cohort=team_test',{headers});
    assert.equal((await download.json()).participants.length,4);
    assert.match(download.headers.get('Content-Disposition'),/attachment/);
    fs.renameSync(sources[2].file,sources[2].file+'.offline');
    assert.equal(catalogue(sources).sources.find(s=>s.id==='jump').ok,false);
    assert.throws(()=>data('team_test'),e=>e.status===503);
    assert.equal(data('formal').participants.length,1);
    assert.equal(data('team_test','sequence/study/same-id').participants.length,1);
    console.log('通过：三类名单、两条内测入口、待入组与退出、历史预试同意窗口、逐人评分、授权下载及数据源断开。');
  } finally {
    if(server.listening)await new Promise(resolve=>server.close(resolve));
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
