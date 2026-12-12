'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');
const { gunzipSync } = require('node:zlib');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const scripts = dir => fs.readdirSync(path.join(root, dir)).filter(name => name.endsWith('.js')).map(name => `${dir}/${name}`);
const source = [...scripts('app/main'), ...scripts('app/shared'), 'index.html', 'lib/team-test.js',
  ...scripts('lib/assessments').filter(file => /regulation-transfer-r5[1-5]\.js$/.test(file))];
const bundle = 'assets/learning-runtime.js';
const forbidden = /三组都完成|三题检测|三道共同检测|第四课的读表检测|直接弹出提示|知点 · 主动弹窗|当前 AI 模式|小步后主动询问|弹窗提示|主动弹出面板|AI 伴学助手/;
const decoded = text => text.replace(/\\u([\da-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));

for (const file of [...source, bundle]) {
  const text = read(file);
  assert.doesNotMatch(decoded(text), forbidden, file);
  if (file.endsWith('.js')) new Script(text, { filename: file });
}
assert.equal(gunzipSync(fs.readFileSync(path.join(root, bundle + '.gz'))).toString('utf8'), read(bundle));
for (const file of ['server.js', 'lib/three-arm-study.js', 'lib/team-test.js',
  ...fs.readdirSync(path.join(root, 'ops')).filter(name => /^(?:test-|r47-).*\.(?:js|cjs)$/.test(name)).map(name => `ops/${name}`)]) {
  new Script(read(file), { filename: file });
}
console.log('PASS forbidden copy count is zero in student sources and runtime builds. JavaScript syntax checks passed.');
