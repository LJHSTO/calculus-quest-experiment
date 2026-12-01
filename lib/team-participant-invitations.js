'use strict';
const crypto=require('node:crypto');
const http=require('node:http');
const access=require('./team-access');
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
function join(req,res,pathname,{db,send,readJsonBody}){
  if(!access.origin||channel!=='sequence'||pathname!=='/join'||req.headers.host!==new URL(access.origin).host)return false;
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
  if(req.method==='GET'){
    send(res,200,`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>知点 · 内部学习测试</title><style>body{font:18px/1.7 system-ui;color:#193c33;max-width:32rem;margin:12vh auto;padding:20px}button{font:inherit;padding:.45rem 1.2rem}</style><h1>知点 · 内部学习测试</h1><p>第一次进入时，设置自己的密码，记下页面显示的 CQ 编号。下次可以用同一条链接继续学习。</p><button type="button">进入学习</button><p role="status"></p><script>const t=location.hash.slice(1),b=document.querySelector('button'),s=document.querySelector('[role=status]');b.onclick=async()=>{b.disabled=true;try{const r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket:t})});const j=await r.json();if(!r.ok)throw Error(j.message);location.replace(j.next)}catch(e){s.textContent=e.message;b.disabled=false}}</script></html>`,'text/html; charset=utf-8');return true;
  }
  if(req.method!=='POST'||req.headers.origin!==access.origin){send(res,403,'请从学习链接进入。');return true;}
  (async()=>{
    const {ticket}=await readJsonBody(req),token=ticketToken(ticket);
    if(!token){send(res,403,JSON.stringify({message:'链接已失效，请向测试组织者领取新链接。'}),'application/json');return;}
    const link=db.getRegistrationLink(token);
    res.setHeader('Set-Cookie',cookie+'='+ticket+'; Path='+path+'/; HttpOnly; Secure; SameSite=Strict; Max-Age='+week);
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
  const invitation=store.issueTeamParticipantInvite(input),expires=Date.now()+24*3600000;
  const token=db.createRegistrationLink(invitation.code,expires);db.saveNow();
  const registrationUrl=access.origin?access.origin+path+'/join#'+ticketFor(token):basePath+'/?study=assigned#registration='+token;
  return {...invitation,registrationUrl,expiresAt:new Date(expires).toISOString()};
}
function issueFromSchool(input){
  const key=process.env.TEAM_INVITATION_BRIDGE_KEY;
  if(key?.length!==64)throw Object.assign(new Error('团队测试发码服务尚未配置。'),{status:503});
  return new Promise((resolve,reject)=>{
    const body=JSON.stringify({sessionId:input.sessionId,arm:input.arm,allowedArms:input.allowedArms});
    const fail=(status,message)=>reject(Object.assign(new Error(message),{status}));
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
          return fail(status,payload.message);
        }
        if(status<200||status>=300)return fail(502,'团队测试服务未能完成发码，请先核对本次发码记录。');
        const data=payload?.data;
        if(payload?.ok!==true||![data?.code,data?.registrationUrl,data?.expiresAt].every(value=>typeof value==='string'&&value)){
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
module.exports={learnerRequest,join,bridgePath,bridgeAuthorized,issue,issueFromSchool};
