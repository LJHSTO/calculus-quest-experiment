'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
// Node reads its proxy settings at startup. The two local servers also use
// the proxy selected in the private project environment after a restart.
const envPath = path.join(root, '.env');
const fileEnv = fs.existsSync(envPath) ? require('node:util').parseEnv(fs.readFileSync(envPath,'utf8')) : {};
const proxyEnv = Object.fromEntries(['HTTP_PROXY','HTTPS_PROXY','NO_PROXY','NODE_USE_ENV_PROXY']
  .filter(key=>fileEnv[key]!==undefined).map(key=>[key,fileEnv[key]]));
const build = crypto.createHash('sha256');
for (const file of ['server.js','db.js','lib/three-arm-study.js','lib/llm.js','lib/agents/grading.js','lib/support-goals.js','assets/learning-runtime.js']) {
  build.update(fs.readFileSync(path.join(root,file)));
}
for (const key of ['LLM_PROVIDER','OPENAI_COMPATIBLE_MODEL','OPENAI_COMPATIBLE_WIRE_API','LEARNING_ASSISTANT_MODEL','ASSESSMENT_MODEL','COACH_NARRATION_MODEL','GRADING_MODEL','GRADING_CONCURRENCY','LLM_MAX_CONCURRENT','LLM_MAX_PENDING','LLM_QUEUE_TIMEOUT_MS']) {
  build.update(JSON.stringify([key, process.env[key] ?? fileEnv[key] ?? '']));
}
const release = process.env.TEAM_TEST_RELEASE || 'r38-' + build.digest('hex').slice(0,10);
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
  const env = { ...proxyEnv, ...process.env, NODE_ENV:'development', HOST:'127.0.0.1', PORT:String(port),
    BASE_PATH:'/calculus_quest', TEAM_TEST_CHANNEL:channel, LOCAL_REVIEW_MODE:String(channel==='jump'),
    DB_PATH:path.join(root,'data/rehearsal/team-test',channel+'-r38.db'),
    PROACTIVE_EXPERIMENT_ID:'team-test-'+release+'-'+channel, APP_VERSION:'team-test-'+release,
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
