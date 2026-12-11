'use strict';
const crypto=require('node:crypto');
const http=require('node:http');
const access=require('./team-access');
const registrationLinkPolicy=require('./registration-link-policy');
const channel=process.env.TEAM_TEST_CHANNEL;
const path=access.root+'/sequence';
const bridgePath='/api/team-test/participant-invitation';
const cookie='cq_sequence_learner';
const week=7*24*3600;

function mac(value){return crypto.createHmac('sha256',process.env.TEAM_TEST_SESSION_KEY).update('learner:'+value).digest('hex');}
function matches(a,b){
  return Boolean(a&&b&&Buffer.byteLength(a)===Buffer.byteLength(b)&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b)));
}
function ticketFor(token){
  const value=(Math.floor(Date.now()/1000)+week)+'.'+token;
  return value+'.'+mac(value);
}
function ticketToken(ticket){
  const match=/^(\d{10})\.([A-Za-z0-9_-]{32})\.([a-f0-9]{64})$/.exec(ticket||'');
  if(!match||Number(match[1])<=Date.now()/1000||!matches(match[3],mac(match[1]+'.'+match[2])))return null;
  return match[2];
}
function learnerRequest(req,pathname){
  if(channel!=='sequence'||!access.origin||!req.headers.cookie)return false;
  if(/^\/(?:api\/(?:admin|teacher-review|team-test|course\/flow-test)|admin|three-arm-admin|flow-test|teacher-review|team-test)(?:\/|\.|-|$)/.test(pathname))return false;
  const item=req.headers.cookie.split(/;\s*/).find(v=>v.startsWith(cookie+'='));
  return Boolean(item&&ticketToken(item.slice(cookie.length+1)));
}
function resumeLogin(req,pathname){
  return channel==='sequence'&&Boolean(access.origin)&&pathname==='/join/login'&&req.method==='POST'&&
    req.headers.host===new URL(access.origin).host&&req.headers.origin===access.origin&&
    (!req.headers['sec-fetch-site']||req.headers['sec-fetch-site']==='same-origin');
}
function learnerCookie(res,ticket=ticketFor(crypto.randomBytes(24).toString('base64url'))){
  res.setHeader('Set-Cookie',cookie+'='+ticket+'; Path='+path+'/; HttpOnly; Secure; SameSite=Strict; Max-Age='+week);
}
function join(req,res,pathname,{db,send,readJsonBody}){
  if(!access.origin||channel!=='sequence'||pathname!=='/join'||req.headers.host!==new URL(access.origin).host)return false;
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
  if(req.method==='GET'){
    send(res,200,`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>知点 · 内部学习测试</title>
<style>body{font:17px/1.65 system-ui;color:#193c33;background:#f4f6f3;max-width:32rem;margin:8vh auto;padding:20px}button,input{font:inherit;padding:.45rem .7rem}button{cursor:pointer}label,input{display:block}label{margin:0 0 .8rem}input{width:100%;box-sizing:border-box;border:1px solid #74897f;border-radius:.35rem}section{padding-bottom:1rem;margin-bottom:1rem;border-bottom:1px solid #b8c9c1}h2{font-size:1.2rem}p[role=status]{color:#923c27}</style>
<main><h1>知点 · 内部学习测试</h1>
<section id="invitation" hidden><h2>第一次参加</h2><p>请在收到邀请后 7 天内注册，记下 CQ 编号和你设置的密码。</p><button id="registration" type="button">使用邀请注册</button></section>
<form id="login" method="post" action="join/login"><h2>已注册 · 继续学习或回访</h2><label>CQ 编号<input name="identifier" autocomplete="username" required maxlength="23" autocapitalize="characters"></label><label>密码<input name="password" type="password" autocomplete="current-password" required maxlength="144"></label><button>登录并继续</button></form>
<p role="status"></p></main>
<script>
const ticket=location.hash.slice(1),invitation=document.querySelector('#invitation'),registration=document.querySelector('#registration');
const login=document.querySelector('#login'),status=document.querySelector('[role=status]');
invitation.hidden=!ticket;
async function submit(route,body,button,onSuccess){
  button.disabled=true;status.textContent='';
  try{
    const response=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.message||'暂时无法进入，请重试。');
    onSuccess(data);
  }catch(error){status.textContent=error.message;button.disabled=false;}
}
registration.onclick=()=>submit(location.pathname,{ticket},registration,data=>location.replace(data.next));
login.onsubmit=event=>{
  event.preventDefault();
  submit(location.pathname+'/login',Object.fromEntries(new FormData(login)),login.querySelector('button'),data=>{
    sessionStorage.setItem('cq-team:sequence:calculus-quest-auth-token-v1',data.token);
    location.replace('${path}/?study=assigned');
  });
};
</script></html>`,'text/html; charset=utf-8');return true;
  }
  if(req.method!=='POST'||req.headers.origin!==access.origin){send(res,403,'请从学习链接进入。');return true;}
  (async()=>{
    const {ticket}=await readJsonBody(req),token=ticketToken(ticket);
    if(!token){send(res,403,JSON.stringify({message:'注册链接已过期。已注册的同学可用 CQ 编号和密码登录；首次参加请向组织者领取新邀请。'}),'application/json');return;}
    const link=db.getRegistrationLink(token);
    if(!link){send(res,403,JSON.stringify({message:'这条注册链接已使用或过期。已注册的同学请用 CQ 编号和密码登录。'}),'application/json');return;}
    learnerCookie(res,ticket);
    send(res,200,JSON.stringify({next:path+'/?study=assigned'+(link?'#registration='+encodeURIComponent(token):'')}),'application/json');
  })().catch(()=>send(res,400,JSON.stringify({message:'未能打开链接，请重试。'}),'application/json'));
  return true;
}
function bridgeAuthorized(req){
  const key=process.env.TEAM_INVITATION_BRIDGE_KEY;
  return channel==='sequence'&&req.method==='POST'&&key?.length===64&&
    ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)&&
    matches(String(req.headers['x-team-invite-key']||''),key);
}
function issue(store,db,input,basePath){
  const invitation=store.issueTeamParticipantInvite(input),expires=Date.now()+registrationLinkPolicy.ttlMs;
  const token=db.createRegistrationLink(invitation.code,expires);db.saveNow();
  const registrationUrl=access.origin?access.origin+path+'/join#'+ticketFor(token):basePath+'/?study=assigned#registration='+token;
  return {...invitation,registrationUrl,expiresAt:new Date(expires).toISOString()};
}
function batchCount(input={}){
  const count=Number(input.count??1);
  if(!Number.isInteger(count)||count<1||count>100)throw Object.assign(new Error('每批可生成 1–100 条内部测试链接。'),{status:400});
  return count;
}
function batchResult(invites){return invites.length===1?invites[0]:{invites};}
function issueBatch(store,db,input,basePath){
  const count=batchCount(input),invites=[];
  for(let i=0;i<count;i++){
    try{invites.push(issue(store,db,input,basePath));}
    catch(error){
      if(invites.length)throw Object.assign(new Error(`生成过程在 ${invites.length}/${count} 条后停止。请先使用已返回的邀请，再决定是否继续。`),{status:error.status||500,data:{invites}});
      throw error;
    }
  }
  return batchResult(invites);
}
function issueFromSchool(input){
  const key=process.env.TEAM_INVITATION_BRIDGE_KEY;
  if(key?.length!==64)throw Object.assign(new Error('团队测试发码服务尚未配置。'),{status:503});
  return new Promise((resolve,reject)=>{
    const body=JSON.stringify({sessionId:input.sessionId,arm:input.arm,allowedArms:input.allowedArms,...(input.count!==undefined?{count:input.count}:{})});
    const fail=(status,message,data)=>reject(Object.assign(new Error(message),{status,...(data!==undefined?{data}:{})}));
    const req=http.request({
      host:'127.0.0.1',
      port:8786,
      path:bridgePath,
      method:'POST',
      headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),'x-team-invite-key':key}
    },res=>{
      const status=res.statusCode;
      let result='';
      res.setEncoding('utf8');
      res.on('data',chunk=>{result+=chunk;});
      res.on('error',()=>fail(502,'读取发码结果时连接中断，请先核对本次发码记录。'));
      res.on('end',()=>{
        if(status===404)return fail(502,'找不到团队测试发码接口，请检查顺序测试服务是否已更新。');
        if(status===401||status===403)return fail(503,'团队测试发码服务鉴权失败，请检查服务配置。');
        let payload;
        try{payload=JSON.parse(result);}
        catch{return fail(502,'团队测试服务返回了无法读取的发码结果，请先核对本次发码记录。');}
        if(status>=400&&status<500&&payload?.ok===false&&typeof payload.message==='string'&&payload.message){
          return fail(status,payload.message,payload.data);
        }
        if(status<200||status>=300)return fail(502,payload?.message||'团队测试服务未能完成发码，请先核对本次发码记录。',payload?.data);
        const data=payload?.data;
        const validInvite=item=>[item?.code,item?.registrationUrl,item?.expiresAt].every(value=>typeof value==='string'&&value);
        const validBatch=Array.isArray(data?.invites)&&data.invites.length===Number(input.count||1)&&data.invites.every(validInvite);
        if(payload?.ok!==true||(!validInvite(data)&&!validBatch)){
          return fail(502,'团队测试服务返回的邀请不完整，请先核对本次发码记录。');
        }
        resolve(data);
      });
    });
    req.setTimeout(8000,()=>{
      fail(504,'团队测试发码服务响应超时，请先核对本次发码记录。');
      req.destroy();
    });
    req.on('error',error=>{
      if(error.code==='ECONNREFUSED')fail(503,'无法连接团队测试发码服务，请确认顺序测试服务已启动。');
      else fail(502,'团队测试发码服务连接中断，请先核对本次发码记录。');
    });
    req.end(body);
  });
}
async function issueFromSchoolBatch(input){
  const count=batchCount(input);
  if(count===1)return issueFromSchool(input);
  const first=await issueFromSchool({...input,count});
  if(Array.isArray(first?.invites)){
    if(first.invites.length!==count)throw Object.assign(new Error('团队测试发码服务返回的邀请数量不完整，请先核对发码记录。'),{status:502});
    return batchResult(first.invites);
  }
  const invites=[first];
  for(let i=1;i<count;i++){
    try{invites.push(await issueFromSchool(input));}
    catch(error){throw Object.assign(new Error(`团队测试服务在 ${invites.length}/${count} 条后停止。请先使用已返回的邀请，再决定是否继续。`),{status:error.status||502,data:{invites:[...invites,...(Array.isArray(error.data?.invites)?error.data.invites:[])]}});}
  }
  return batchResult(invites);
}
module.exports={learnerRequest,resumeLogin,learnerCookie,join,bridgePath,bridgeAuthorized,issue,issueBatch,issueFromSchool,issueFromSchoolBatch,batchCount};
