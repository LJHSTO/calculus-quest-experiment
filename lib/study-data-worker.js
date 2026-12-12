'use strict';
const { parentPort,workerData }=require('node:worker_threads');
const { catalogue,archive }=require('./study-data-reader');
try {
  const {sources,operation,cohort,key}=workerData;
  if(operation==='selection'||operation==='team-frequency'){
    for(const source of sources)source.snapshot=true;
  }
  if(operation==='team-frequency'){parentPort.postMessage({result:require('./team-invite-frequency').frequencies(workerData)});parentPort.close();}
  else if(operation==='selection'){parentPort.postMessage({result:require('./study-data-selection').selection(workerData)});parentPort.close();}
  else if(operation==='roster'){parentPort.postMessage({result:catalogue(sources)});parentPort.close();}
  else {
    const parts=archive(sources,cohort,key);
    function next(){
      try{
        const {done,value}=parts.next();
        if(done){parentPort.postMessage({end:true});parentPort.close();}
        else parentPort.postMessage({chunk:value});
      }catch(e){fail(e);}
    }
    parentPort.on('message',next);next();
  }
}catch(e){fail(e);}
function fail(e){parentPort.postMessage({error:e.status?e.message:'读取实验数据失败，请刷新后重试。',status:e.status||503});parentPort.close();}
