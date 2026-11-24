'use strict';

const crypto = require('node:crypto');
const root = '/calculus_quest/team-test';
const origin = process.env.TEAM_TEST_PUBLIC_ORIGIN || '';
const digest = process.env.TEAM_TEST_ACCESS_DIGEST || '';
const signingKey = process.env.TEAM_TEST_SESSION_KEY || '';
const cookieName = 'cq_team_access';
const lifetime = 12 * 60 * 60;

if (origin && (!/^https:\/\/[a-z0-9.-]+$/i.test(origin) || !/^[0-9a-f]{64}$/.test(digest)
    || !/^[0-9a-f]{64}$/.test(signingKey) || !['sequence','jump'].includes(process.env.TEAM_TEST_CHANNEL)
    || process.env.HOST !== '127.0.0.1' || process.env.LOCAL_ADMIN_AUTH_BYPASS !== 'false')) {
  throw new Error('学校内测须配置独立访问凭据、HTTPS 地址和本机监听。');
}

function signature(value) {
  return crypto.createHmac('sha256', signingKey).update(value).digest('hex');
}
function equalDigest(actual, expected) {
  return /^[0-9a-f]{64}$/.test(actual) && /^[0-9a-f]{64}$/.test(expected)
    && crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}
function authorized(req) {
  if (!origin || req.headers.host !== new URL(origin).host) return false;
  const cookie = (req.headers.cookie || '').split(/;\s*/).find(value => value.startsWith(cookieName+'='));
  const match = cookie?.slice(cookieName.length + 1).match(/^(\d{10})\.([a-f0-9]{32})\.([a-f0-9]{64})$/);
  const now = Math.floor(Date.now() / 1000);
  return Boolean(match && Number(match[1]) > now && Number(match[1]) <= now + lifetime
    && equalDigest(match[3], signature(match[1]+'.'+match[2])));
}
function loginPage(error='') {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>知点 · 团队内测</title>
<style>body{font:17px/1.65 system-ui,sans-serif;background:#f4f6f3;color:#193c33;max-width:32rem;margin:12vh auto;padding:1.5rem}label,input{display:block}input,button{font:inherit;padding:.55rem;border-radius:.4rem}input{box-sizing:border-box;width:100%;border:1px solid #74897f}button{margin-top:1rem;background:#165446;color:white;border:0;padding:.55rem 1.2rem}p[role=alert]{color:#973e31}</style>
<main><h1>知点 · 团队内测</h1><p>输入团队入场码，即可选择完整流程，或直接体验指定组别和环节。</p><form action="${origin}${root}/enter" method="post"><label>团队入场码<input type="password" name="code" required maxlength="120" autocomplete="off"></label><button>进入团队内测</button></form>${error?'<p role="alert">'+error+'</p>':''}</main>
<script>const code=new URLSearchParams(location.hash.slice(1)).get('code');if(code){document.querySelector('[name=code]').value=code;history.replaceState(null,'',location.pathname);document.querySelector('button').focus();}</script></html>`;
}
function guard(req,res,pathname,send,learnerRequest) {
  if (!origin) return false;
  res.setHeader('Cache-Control','private, no-store');
  // A form POST needs its origin so the next request can validate the team gate.
  // Sending the origin alone keeps individual registration URLs out of referrers.
  res.setHeader('Referrer-Policy','strict-origin');
  if (req.headers.host !== new URL(origin).host) {send(res,404,'Not found');return true;}
  const posted=req.method!=='GET'&&req.method!=='HEAD';
  if(posted && (req.headers.origin&&req.headers.origin!==origin || req.headers['sec-fetch-site']==='cross-site')){
    send(res,403,'请从团队测试页继续。');return true;
  }
  if (pathname===root+'/enter' && req.method==='POST') {
    accept(req,res,send).catch(()=>{if(!res.headersSent)send(res,400,'请重新输入入场码。');});
    return true;
  }
  if (authorized(req) || learnerRequest?.(req,pathname)) return false;
  if (pathname.includes('/api/') || posted) {
    send(res,401,JSON.stringify({ok:false,message:'请先从团队内测入口进入。'}),'application/json; charset=utf-8');
  } else if(pathname===root+'/'||pathname===root) send(res,200,loginPage(),'text/html; charset=utf-8');
  else {res.writeHead(303,{Location:root+'/'});res.end();}
  return true;
}
async function accept(req,res,send) {
  if(!String(req.headers['content-type']||'').startsWith('application/x-www-form-urlencoded')){
    send(res,415,'请使用入场码表单。');return;
  }
  const parts=[];let length=0;
  for await(const part of req){length+=part.length;if(length>2048){send(res,413,'表单过长。');return;}parts.push(part);}
  const code=new URLSearchParams(Buffer.concat(parts).toString()).get('code')||'';
  if(!equalDigest(crypto.createHash('sha256').update(code.trim()).digest('hex'),digest)){
    send(res,403,loginPage('入场码不正确，请核对团队发给你的那一份。'),'text/html; charset=utf-8');return;
  }
  const value=(Math.floor(Date.now()/1000)+lifetime)+'.'+crypto.randomBytes(16).toString('hex');
  res.writeHead(303,{Location:root+'/','Set-Cookie':cookieName+'='+value+'.'+signature(value)+'; Path='+root+'/; Max-Age='+lifetime+'; HttpOnly; Secure; SameSite=Strict'});res.end();
}
module.exports={origin,root,authorized,guard};
