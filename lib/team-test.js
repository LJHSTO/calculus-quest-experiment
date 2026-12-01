'use strict';
const fs = require('node:fs');
const path = require('node:path');

const access = require('./team-access');
const channel = process.env.TEAM_TEST_CHANNEL || '';
const localVersion = access.origin ? 'r38' : (process.env.TEAM_TEST_LOCAL_VERSION || 'r38');
if (!/^r[0-9]{2,4}$/.test(localVersion)) throw new Error('内测版本编号无效。');
const localRoot = path.resolve('data/rehearsal/team-test');
const directory = access.origin ? '/var/lib/calculus-quest-team/r38' : localVersion==='r38' ? localRoot : path.join(localRoot,localVersion);
const database = path.resolve(process.env.DB_PATH || '.');
const expectedName = { sequence: `sequence-${localVersion}.db`, jump: `jump-${localVersion}.db` };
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
} else if (database.startsWith(directory + path.sep) || database.startsWith(localRoot + path.sep)) {
  throw new Error('内测数据库只能通过内测入口打开。');
}
const ports = { sequence: 8786, jump: 8787 };
function portal(base) { return access.origin ? access.root+'/' : 'http://127.0.0.1:'+ports.sequence+base+'/team-test'; }
function page(base) {
  const alternate = (access.origin ? access.root+'/jump' : 'http://127.0.0.1:'+ports.jump+base) + '/?study=';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>知点 · 团队内测</title>
  <style>body{font:17px/1.7 system-ui,sans-serif;color:#192e32;background:#f3f6f3;margin:0}main{max-width:43rem;margin:6vh auto;padding:1.5rem}section{border-top:1px solid #a3b6ac;padding:1rem 0}h1{font-size:2.1rem}h2{font-size:1.3rem;margin-bottom:.4rem}a{color:#075146}nav{display:flex;flex-wrap:wrap;gap:1rem}button{background:#11564a;color:white;border:0;border-radius:.45rem;padding:.65rem 1rem;font:inherit;cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid #b47708;outline-offset:3px}</style></head>
  <body><main><h1>知点 · 团队内测</h1><p>在这里选择测试方式。完整流程和自由审阅的学习记录分别保存，均归入内部测试。</p>
  <section><h2>完整实验顺序 · 学生视角</h2><p>领取测试链接，设置密码并记下 CQ 编号。按学生实际顺序完成问卷、前测、分组学习、后测及随访。再次测试时可用原编号和密码继续。</p>
  <form method="post" action="${base}/api/team-test/start"><button type="submit">领取测试注册链接</button></form><p><a href="${base}/?study=assigned">用已有测试账号继续</a></p></section>
  <section><h2>自由跳转 · 教师与团队审阅</h2><p>选组后，可直接进入操作指引、六维设置、各节课、回顾、测验及随访，快速检查指定环节。</p>
  <nav><a href="${alternate}A">A · 固定配置</a><a href="${alternate}B">B · 自主配置与关联回顾</a><a href="${alternate}C">C · 自主配置与自行回顾</a></nav></section>
  <section><a href="${base}/flow-test">查看课件、题目与问卷</a></section></main></body></html>`;
}
module.exports = { channel, ports, page, directory, localVersion, portal, access };
