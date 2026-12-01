'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const protocolDeps = require('../lib/protocol-dependencies');

const root = path.resolve(__dirname, '..');
// Load the shared .env parser and effective environment once before starting either child.
// Shell overrides win; both channels receive the same model/proxy settings.
const fileEnv = protocolDeps.parseEnvFile(root);
const effectiveEnv = { ...fileEnv, ...process.env,
  PROACTIVE_ADAPTER_VERSION: 'functions-limits-adapter-r37',
  PROACTIVE_OUTCOME_INSTRUMENT_VERSION: 'functions-limits-retention-r4'
};
const buildDigest = protocolDeps.computeTeamTestBuildDigest(root, effectiveEnv);

const localVersion=process.env.TEAM_TEST_LOCAL_VERSION||'r43';
if(!/^r[0-9]{2,4}$/.test(localVersion))throw new Error('Invalid local team-test version');
const release = process.env.TEAM_TEST_RELEASE || localVersion+'-' + buildDigest.slice(0,10);
const databaseDirectory=path.join(root,'data/rehearsal/team-test',...(localVersion==='r38'?[]:[localVersion]));
const ports = { sequence: 8786, jump: 8787 };
const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
for (const [channel, port] of Object.entries(ports)) {
  const env = { ...effectiveEnv, NODE_ENV:'development', HOST:'127.0.0.1', PORT:String(port),
    BASE_PATH:'/calculus_quest', TEAM_TEST_CHANNEL:channel, LOCAL_REVIEW_MODE:String(channel==='jump'),
    TEAM_TEST_LOCAL_VERSION:localVersion,DB_PATH:path.join(databaseDirectory,channel+'-'+localVersion+'.db'),
    PROACTIVE_EXPERIMENT_ID:'team-test-'+release+'-'+channel, APP_VERSION:'team-test-'+release,
    PROACTIVE_ADAPTER_VERSION:'functions-limits-adapter-r37',
    PROACTIVE_OUTCOME_INSTRUMENT_VERSION:'functions-limits-retention-r4',
    LOCAL_ADMIN_AUTH_BYPASS:'true', SENTRY_DSN:'', SERVER_SENTRY_DSN:'', BROWSER_SENTRY_DSN:'' };
  fs.mkdirSync(path.dirname(env.DB_PATH), {recursive:true,mode:0o700});
  const child=spawn(process.execPath,['server.js',String(port)],{cwd:root,env,stdio:['ignore','inherit','inherit']});
  children.push(child);
  child.on('error',error=>{console.error(error.message);stop(1);});
  child.on('exit',(code)=>{if(!stopping)stop(code||1);});
}
process.on('SIGTERM',()=>stop(0));
process.on('SIGINT',()=>stop(0));
console.log('内测入口 http://127.0.0.1:8786/calculus_quest/team-test');
