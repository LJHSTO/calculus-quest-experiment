'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),http=require('node:http'),{spawn}=require('node:child_process');
async function main(){
  const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cq-admin-open-'));
  try{for(const mode of ['protected','open']){
    const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});let log='';
    const child=spawn(process.execPath,['server.js',String(port)],{cwd:root,env:{...process.env,NODE_ENV:'test',HOST:'0.0.0.0',BASE_PATH:'',DB_PATH:path.join(dir,mode+'.db'),ADMIN_AUTH_MODE:mode,ADMIN_TOKEN:'fixture-secret',TEACHER_REVIEW_TOKEN:'fixture-review',LOCAL_ADMIN_AUTH_BYPASS:'false',LLM_PROVIDER:'mock',GRADING_LLM_PROVIDER:'mock'},stdio:['ignore','pipe','pipe']});child.stdout.on('data',v=>log+=v);child.stderr.on('data',v=>log+=v);
    const request=(url,headers={},body)=>new Promise((resolve,reject)=>{const r=http.request({hostname:'127.0.0.1',port,path:url,method:body?'POST':'GET',headers:{Host:'school.example','X-Forwarded-For':'198.51.100.7',...(body?{'Content-Type':'application/json'}:{}),...headers}},res=>{let text='';res.on('data',v=>text+=v);res.on('end',()=>{let payload={};try{payload=JSON.parse(text);}catch{}resolve({status:res.statusCode,payload});});});r.on('error',reject);r.end(body?JSON.stringify(body):undefined);});
    try{
      let ready=false;for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error(log);try{if((await request('/api/health')).status===200){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert(ready,log);
      const same={Origin:'https://school.example','Sec-Fetch-Site':'same-origin'};
      const state=(await request('/api/admin/auth/status',same)).payload.data;
      assert.equal(state.localBypass,false);assert.equal(state.openAccess,false);assert.equal(state.authenticated,false);assert.equal(state.tokenRequired,true);
      const reviewer={...same,Authorization:'Bearer fixture-review'};
      const admin={...same,Authorization:'Bearer fixture-secret'};
      for(const path of ['/api/course/flow-test-materials','/api/teacher-review','/api/teacher-review/signature']){
        assert.equal((await request(path,same)).status,403);
      }
      assert.equal((await request('/api/course/flow-test-materials',reviewer)).status,200);
      assert.equal((await request('/api/admin/stats/overview',reviewer)).status,403);
      assert.equal((await request('/api/admin/registration-invites',reviewer,{count:1})).status,403);
      assert.equal((await request('/api/admin/stats/overview',same)).status,403);
      assert.equal((await request('/api/admin/stats/overview',admin)).status,200);
      assert.equal((await request('/api/teacher-review',same,{action:'read_history'})).status,403);
      assert.equal((await request('/api/admin/learning/reset',same,{})).status,403);
      assert.equal((await request('/api/admin/stats/overview',{...admin,Origin:'https://outside.example'})).status,403);
    }finally{if(child.exitCode===null){const closed=new Promise(r=>child.once('exit',r));child.kill();await closed;}}
  }}finally{fs.rmSync(dir,{recursive:true,force:true});}
  console.log('远程管理、教师审阅权限与旧部署配置回归通过');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
