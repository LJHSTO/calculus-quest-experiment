'use strict';
const path=require('node:path');
const enabled=process.env.LOCAL_REVIEW_MODE==='true';
if(enabled){
  const team=require('./team-test');
  const dir=team.channel?team.directory:path.resolve(process.cwd(),'data/rehearsal');
  const relative=path.relative(dir,path.resolve(process.env.DB_PATH||''));
  if(!relative||relative.startsWith('..')||path.isAbsolute(relative)||process.env.HOST!=='127.0.0.1')
    throw new Error('本地审核需要独立审核数据库和本机访问地址。');
}
const is=run=>enabled&&run?.mode==='preview'&&run.rehearsal===true;
const local=req=>enabled&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
module.exports={enabled,is,local};
