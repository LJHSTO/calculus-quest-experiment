'use strict';
const VERSION = 'whole-session-90min-r31', previousVersion='common-activity-90min-r26', legacyVersion = 'first-session-90min-r11', configurationLeaseMs = 15000;
const legacyPlan = Object.freeze({ version: legacyVersion, targetSeconds: 4800, maximumSeconds: 5400, posttestReserveFromSeconds: 3840, delayedFollowupIncluded: false });
const previousPlan=Object.freeze({...legacyPlan,version:previousVersion,excludesConfiguration:true,configurationLeaseMs});
const plan = Object.freeze({ version:VERSION,targetSeconds:4980,maximumSeconds:5040,totalSessionSeconds:5400,preparationReserveSeconds:360,posttestReserveFromSeconds:3840,delayedFollowupIncluded:false,excludesConfiguration:false,configurationLeaseMs,enforcement:'advisory',timingMeaning:'当天总预算90分钟，含入组前签到说明与同意6分钟；入组后建议84分钟，配置计入且单列。超时保留作答并记录。' });
function project(run, now = Date.now()) {
  const version=run?.firstSessionBudget?.version;
  if (![VERSION,previousVersion,legacyVersion].includes(version)) return null;
  const policy=version===VERSION?plan:version===previousVersion?previousPlan:legacyPlan;
  const started = Date.parse(run.firstSessionBudget.startedAt), finished = Date.parse(run.finalSurveyAt || '');
  if (!Number.isFinite(started)) return null;
  const end=Number.isFinite(finished)?finished:now,timing=run.configurationTiming,active=policy.excludesConfiguration?timing?.active:null;
  const tail=active?Math.max(0,Math.min(configurationLeaseMs,end-Date.parse(active.lastAt))):0;
  const excludedMs=policy.excludesConfiguration?Math.min(Math.max(0,end-started),Math.max(0,(timing?.creditedMs||0)+tail)):0;
  const observedSeconds = Math.max(0, Math.floor((end-started-excludedMs)/1000));
  const elapsedSeconds = run.mode === 'formal'&&policy.enforcement!=='advisory' ? Math.min(policy.maximumSeconds, observedSeconds) : observedSeconds;
  const pausedForConfiguration=Boolean(active&&!Number.isFinite(finished)&&now-Date.parse(active.lastAt)<configurationLeaseMs);
  return { ...policy, startedAt: run.firstSessionBudget.startedAt, deadlineAt: policy.excludesConfiguration?null:new Date(started + policy.maximumSeconds * 1000).toISOString(), serverNow: new Date(now).toISOString(), elapsedSeconds, excludedConfigurationSeconds:Math.floor(excludedMs/1000), pausedForConfiguration, configurationPauseRemainingSeconds:pausedForConfiguration?Math.max(0,(configurationLeaseMs-(now-Date.parse(active.lastAt)))/1000):0, remainingSeconds: Math.max(0, policy.maximumSeconds - elapsedSeconds), completed: Number.isFinite(finished), expired: !Number.isFinite(finished) && elapsedSeconds >= policy.maximumSeconds, enforce: run.mode === 'formal'&&policy.enforcement!=='advisory', reservePosttest: !Number.isFinite(finished) && elapsedSeconds >= policy.posttestReserveFromSeconds };
}
function start(at,version=VERSION) { if (!Number.isFinite(Date.parse(at))||![VERSION,previousVersion,legacyVersion].includes(version)) throw Error('首次学习开始时间或计时版本无效'); return { ...(version===VERSION?plan:version===previousVersion?previousPlan:legacyPlan), startedAt: at }; }
function assertOpen(run, now = Date.now()) {
  const state = project(run, now);
  if (state?.enforce && state.expired) throw Object.assign(new Error(state.excludesConfiguration?'本次共同活动的90分钟预算已结束（配置用时另计），已有作答和草稿保留；未完成部分记录为未完成。延迟随访另行开放。':'本次现场学习的90分钟已结束，已有作答和草稿保留；未完成部分记录为未完成。延迟随访另行开放。'), { status: 409, code: 'FIRST_SESSION_TIME_LIMIT' });
}
module.exports = { version: VERSION, legacyVersion, plan, start, project, assertOpen, configurationLeaseMs };
