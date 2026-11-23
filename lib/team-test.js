'use strict';
const fs = require('node:fs');
const path = require('node:path');

const access = require('./team-access');
const channel = process.env.TEAM_TEST_CHANNEL || '';
const directory = access.origin ? '/var/lib/calculus-quest-team/r38' : path.resolve('data/rehearsal/team-test');
const database = path.resolve(process.env.DB_PATH || '.');
const expectedName = { sequence: 'sequence-r38.db', jump: 'jump-r38.db' };
if (channel) {
  if (!Object.hasOwn(expectedName, channel) || process.env.HOST !== '127.0.0.1'
      || !(access.origin ? process.env.NODE_ENV==='production' : ['test','development'].includes(process.env.NODE_ENV))
      || database !== path.join(directory, expectedName[channel])
      || (channel === 'jump') !== (process.env.LOCAL_REVIEW_MODE === 'true')) {
    throw new Error('内测服务须使用本机回环地址和本渠道的专用数据库。');
  }
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (fs.realpathSync(directory) !== directory || (fs.existsSync(database) && fs.realpathSync(database) !== database)) {
    throw new Error('内测数据库须直接保存在本机内测目录。');
  }
} else if (database.startsWith(directory + path.sep)) {
  throw new Error('内测数据库只能通过内测入口打开。');
}
const ports = { sequence: 8786, jump: 8787 };
function portal(base) { return access.origin ? access.root+'/' : 'http://127.0.0.1:'+ports.sequence+base+'/team-test'; }
function page(base) {
  const alternate = (access.origin ? access.root+'/jump' : 'http://127.0.0.1:'+ports.jump+base) + '/?study=';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>知点 · 团队内测</title>
  <style>body{font:17px/1.7 system-ui,sans-serif;color:#192e32;background:#f3f6f3;margin:0}main{max-width:43rem;margin:6vh auto;padding:1.5rem}section{border-top:1px solid #a3b6ac;padding:1rem 0}h1{font-size:2.1rem}h2{font-size:1.3rem;margin-bottom:.4rem}a{color:#075146}nav{display:flex;flex-wrap:wrap;gap:1rem}button{background:#11564a;color:white;border:0;border-radius:.45rem;padding:.65rem 1rem;font:inherit;cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid #b47708;outline-offset:3px}</style></head>
  <body><main><h1>知点 · 团队内测</h1><p>这里的账号、作答与回顾单独保存。测试时请使用虚构的身份和题目示例。</p>
  <section><h2>按学生顺序走一遍</h2><p>先设置测试密码，记下页面显示的 CQ 编号。接下来依次完成前测、分组学习和后测，按实验时程进入随访。下次用编号和密码继续。</p>
  <form method="post" action="${base}/api/team-test/start"><button type="submit">领取测试注册链接</button></form><p><a href="${base}/?study=assigned">用已有测试账号继续</a></p></section>
  <section><h2>直接体验某个环节</h2><p>选组后，可在学习页顶部直接进入六维设置、中段回顾、后测或三天后的任务。</p>
  <nav><a href="${alternate}A">A · 固定配置</a><a href="${alternate}B">B · 自主配置与关联回顾</a><a href="${alternate}C">C · 自主配置与自行回顾</a></nav></section>
  <section><a href="${base}/flow-test">查看课件、题目与问卷</a></section></main></body></html>`;
}
module.exports = { channel, ports, page, directory, portal, access };
