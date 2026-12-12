(function(root,factory){
  const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(root)root.ModelDeliveryMetrics=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const fields=Object.freeze(['liveCompleted','courseGuard','ruleOnly','mock','fallback','failed','cancelled','unknown']);
  const labels=Object.freeze({liveCompleted:'真实模型回复',courseGuard:'课程校验后改写',ruleOnly:'课件或规则回复',mock:'模拟回复',fallback:'备用课程提示',failed:'未完成响应',cancelled:'学生取消',unknown:'来源无法核对'});
  function modelIdentity(record,audit={}){
    const requested=String(record.requestedModel||audit.requestedModel||'').trim();
    const reported=String(record.reportedModel||audit.reportedModel||'').trim();
    if(!requested||!reported)return false;
    if(requested===reported)return true;
    const match=record.identityMatch||audit.identityMatch;
    if(match==='ecnu_gateway_alias')return requested==='ecnu-max'&&reported==='deepseek-flash';
    return match==='dated_snapshot'&&reported.startsWith(requested+'-')&&/^\d{4}-\d{2}-\d{2}$/.test(reported.slice(requested.length+1));
  }
  function classify(record={},attached={}){
    const audit=attached.modelAudit||record.modelAudit||{};
    const provider=String(record.responseProvider||record.provider||attached.provider||audit.provider||'').trim().toLowerCase();
    const status=String(record.status||'').toLowerCase();
    if(status==='cancelled'||status==='canceled')return 'cancelled';
    if(provider==='mock')return 'mock';
    if(provider==='course-math-guard'||record.responseValidationValid===false||audit.responseValidation?.valid===false)return 'courseGuard';
    if(['grounding-guard','conversation-control'].includes(provider))return 'ruleOnly';
    if(status==='fallback'||record.fallback===true||provider==='fallback')return 'fallback';
    if(status==='failed'||status==='error'||status==='timeout')return 'failed';
    if(status==='completed'&&provider==='courseware')return 'ruleOnly';
    if(status==='completed'&&modelIdentity(record,audit))return 'liveCompleted';
    return 'unknown';
  }
  function fromSupportAudit(audit={}){
    const m=audit.model||{},transport=m.transport||audit.transport||{};
    return {status:audit.fallback?'fallback':'completed',responseProvider:audit.provider||'',fallback:Boolean(audit.fallback),
      requestedModel:m.requestedModel||audit.requestedModel||'',reportedModel:m.reportedModel||audit.reportedModel||'',identityMatch:m.identityMatch||audit.identityMatch||'',
      totalMs:audit.latencyMs,queueMs:m.queueMs??audit.queueMs,attempts:transport.attempts,networkFailureCode:transport.networkFailureCode,
      connectionRetryCode:transport.connectionRetryCode,failureCode:audit.failureCode,httpStatus:audit.httpStatus};
  }
  return Object.freeze({fields,labels,classify,fromSupportAudit});
});
