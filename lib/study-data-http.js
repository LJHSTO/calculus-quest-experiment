'use strict';
const path=require('node:path');
const {Worker}=require('node:worker_threads');
const {kinds}=require('./study-data-reader');
let active=0,exporting=false;

function sources(mainFile,channel) {
  if(channel)return [{id:channel,file:mainFile,team:true}];
  const localVersion=process.env.NODE_ENV!=='production' ? (process.env.TEAM_TEST_LOCAL_VERSION||'r38') : 'r38';
  if(!/^r[0-9]{2,4}$/.test(localVersion))throw new Error('内测版本编号无效。');
  const dir=process.env.STUDY_ADMIN_TEAM_DIR||(process.env.NODE_ENV!=='production'?path.resolve('data/rehearsal/team-test',...(localVersion==='r38'?[]:[localVersion])):'');
  return [{id:'school',file:mainFile,team:false},...['sequence','jump'].map(id=>({id,team:true,file:dir?path.join(dir,id+'-'+localVersion+'.db'):''}))];
}
function readSelection(req) {
  const limit=40*1024;
  if(Number(req.headers['content-length'])>limit)return Promise.reject(Object.assign(new Error('选择的数据过多。'),{status:413}));
  return new Promise((resolve,reject)=>{
    let size=0;const chunks=[];
    req.on('data',chunk=>{
      size+=chunk.length;
      if(size<=limit)chunks.push(chunk);
      else reject(Object.assign(new Error('选择的数据过多。'),{status:413}));
    });
    req.on('error',reject);
    req.on('end',()=>{
      if(size>limit)return;
      try{const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(!value||typeof value!=='object'||Array.isArray(value))throw new Error();
        resolve(value);
      }catch{reject(Object.assign(new Error('请提交有效的人员选择。'),{status:400}));}
    });
  });
}
async function serve(req,res,url,{db,checkAdmin,sendJson,channel}) {
  res.setHeader('Cache-Control','private, no-store');
  if(!checkAdmin(req)){sendJson(res,403,{ok:false,message:'请先登录管理员账号。'});return;}
  const operation=url.pathname.split('/').at(-1),key=url.searchParams.get('participant')||'';
  let cohort=url.searchParams.get('cohort'),keys=[];
  if(operation==='selection'&&req.method==='POST'){
    try{
      const input=await readSelection(req);
      if(!kinds.includes(input.cohort)||!Array.isArray(input.keys)||input.keys.length<1||input.keys.length>150)throw Object.assign(new Error('请选择同一类别的 1–150 条记录。'),{status:400});
      cohort=input.cohort;keys=input.keys;
    }
    catch(e){if(!res.destroyed)sendJson(res,e.status||400,{ok:false,message:e.status?e.message:'请求已中断。'});return;}
  }
  else if(req.method!=='GET'||!['roster','export','team-frequency'].includes(operation)){sendJson(res,404,{ok:false});return;}
  if(operation==='export'&&(!kinds.includes(cohort)||key.length>230)){sendJson(res,400,{ok:false,message:'请选择要导出的人员类别。'});return;}
  const download=operation==='export';
  if(active>=4||(download&&exporting)){sendJson(res,429,{ok:false,message:'后台正在读取数据，请稍后再试。'});return;}
  const available=sources(db.databaseSafetyInfo().path,channel);
  const worker=new Worker(require.resolve('./study-data-worker'),{workerData:{operation,cohort,key,keys,sources:available,code:url.searchParams.get('code')||'',session:url.searchParams.get('session')||'',page:Number(url.searchParams.get('page')||0)},env:{}});
  active++;if(download)exporting=true;
  let closed=false;
  function finish(){if(closed)return;closed=true;active--;if(download)exporting=false;worker.terminate().catch(()=>{});}
  res.once('close',finish);
  function failure(message,status){
    if(closed)return;if(res.headersSent)res.destroy();else sendJson(res,status,{ok:false,message});finish();
  }
  worker.on('message',m=>{
    if(closed)return;
    if(m.error){failure(m.error,m.status);return;}
    if(m.result){sendJson(res,200,{ok:true,data:m.result});finish();return;}
    if(m.end){res.end();finish();return;}
    if(!res.headersSent){
      res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="'+cohort+'-'+new Date().toISOString().slice(0,10)+'.json"','Cache-Control':'private, no-store'});
    }
    const next=()=>{if(!closed)worker.postMessage('next');};
    if(res.write(m.chunk))next();else res.once('drain',next);
  });
  worker.on('error',()=>failure('暂时无法读取数据，请重试。',503));
  worker.on('exit',()=>{if(!closed)failure('导出中断，请重新下载。',503);});
}
module.exports={serve,sources};
