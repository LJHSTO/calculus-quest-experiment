'use strict';
const {researchEligible}=require('./study-data-eligibility');
const crypto = require('node:crypto');
const itemIds = ['scenario_timing', 'scenario_initiative'];
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
function sourcePacket(run, protocol, survey, itemId) {
  if (!itemIds.includes(itemId)) fail('请选择当天两道情境题之一');
  if (!protocol || protocol.fingerprint !== run.protocolFingerprint || !survey || survey.instrumentVersion !== protocol.measuresVersion) fail('问卷或冻结协议版本不一致，请先核对原始材料', 409);
  const question = protocol.instruments?.surveys?.find(q => q.id === itemId);
  const rubric = protocol.instruments?.configurationRubric;
  if (!question || !Array.isArray(rubric) || rubric.length !== 3) fail('冻结协议缺少题面或三项评分量规', 409);
  const response = survey.answers?.[itemId] ?? null;
  return { runId: run.id, itemId, blindId: hash({ runId: run.id, itemId }).slice(0, 20),
    question, rubric, response, instrumentVersion: survey.instrumentVersion,
    protocolFingerprint: run.protocolFingerprint, questionDigest: hash({ question, rubric }),
    responseFingerprint: hash({ runId: run.id, itemId, protocolFingerprint: run.protocolFingerprint,
      instrumentVersion: survey.instrumentVersion, surveyAt: survey.at ?? null, question, rubric, response }) };
}
function createStore({ db, study, clock = Date.now }) {
  let initialized = false;
  function sql() { const d = db.getDbSync(); if (!initialized) { d.run('CREATE TABLE IF NOT EXISTS three_arm_scenario_ratings(run_id TEXT NOT NULL,item_id TEXT NOT NULL,rater TEXT NOT NULL,document TEXT NOT NULL,PRIMARY KEY(run_id,item_id,rater)); CREATE TABLE IF NOT EXISTS three_arm_scenario_final_scores(run_id TEXT NOT NULL,item_id TEXT NOT NULL,document TEXT NOT NULL,PRIMARY KEY(run_id,item_id))'); initialized = true; } return d; }
  function rows(query, parameters = []) { const s = sql().prepare(query); try { s.bind(parameters); const result = []; while (s.step()) result.push(s.getAsObject()); return result; } finally { s.free(); } }
  function packet(runId, itemId, { purpose = 'adjudicate', rater = '' } = {}) {
    const run = study.get(runId); if (!run) fail('学习轮次不存在', 404);
    if (!researchEligible(run)) fail('该参与者已退出研究，不进入评分', 409);
    const stored = rows('SELECT document FROM three_arm_protocols WHERE id=?', [run.studyId])[0];
    const p = sourcePacket(run, stored ? JSON.parse(stored.document) : null, study.readRecord(runId, 'survey', 'final'), itemId);
    const allRatings = rows('SELECT document FROM three_arm_scenario_ratings WHERE run_id=? AND item_id=?', [runId, itemId]).map(r => JSON.parse(r.document));
    const storedFinal = rows('SELECT document FROM three_arm_scenario_final_scores WHERE run_id=? AND item_id=?', [runId, itemId]).map(r => JSON.parse(r.document))[0] || null;
    if (purpose === 'blind') {
      const own = rater ? allRatings.filter(r => r.rater === rater) : [];
      return { ...p, raterCount: new Set(allRatings.map(r => r.rater)).size, myRating: own[0] || null, ratings: own,
        final: storedFinal ? { status: storedFinal.status, score: storedFinal.score, maxScore: storedFinal.maxScore } : null };
    }
    return { ...p, raterCount: new Set(allRatings.map(r => r.rater)).size, ratings: allRatings, final: storedFinal };
  }
  function validate(p, input) {
    const scores = input.scores;
    if (!Array.isArray(scores) || scores.length !== 3 || scores.some(x => x !== null && (!Number.isInteger(x) || x < 0 || x > 2))) fail('每项为0、1、2分；未作答保留缺失');
    if (input.responseFingerprint !== p.responseFingerprint) fail('原回答或题面版本已变化，请重新打开核对', 409);
    if ((typeof p.response !== 'string' || !p.response.trim() || ['__skip__', 'na'].includes(p.response)) && scores.some(x => x !== null)) fail('未作答不能赋零分或其他分数');
    return { runId: p.runId, itemId: p.itemId, scores: [...scores], score: scores.every(x => x !== null) ? scores.reduce((a, b) => a + b, 0) : null,
      maxScore: 6, responseFingerprint: p.responseFingerprint, questionDigest: p.questionDigest,
      instrumentVersion: p.instrumentVersion, protocolFingerprint: p.protocolFingerprint };
  }
  function rate(input) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(input.rater || '')) fail('评分人编号仅使用字母、数字、下划线或短横线');
    const p = packet(input.runId, input.itemId), record = { ...validate(p, input), rater: input.rater, at: new Date(clock()).toISOString(),
      note: String(input.note || '').slice(0, 2000), status: 'independent_human_rating' };
    const prior = p.ratings.find(r => r.rater === input.rater);
    if (prior) { if (hash(prior.scores) !== hash(record.scores) || prior.responseFingerprint !== record.responseFingerprint) fail('独立评分不可覆盖，分歧留待复核裁决', 409); return prior; }
    sql().run('INSERT INTO three_arm_scenario_ratings VALUES(?,?,?,?)', [input.runId, input.itemId, input.rater, JSON.stringify(record)]); db.saveNow(); return record;
  }
  function finalize(input) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(input.reviewer || '') || input.confirmed !== true) fail('请填写复核人编号并确认');
    const p = packet(input.runId, input.itemId), current = p.ratings.filter(r => r.responseFingerprint === p.responseFingerprint);
    if (new Set(current.map(r => r.rater)).size < 2) fail('需要两份针对当前原回答的独立盲评', 409);
    const record = { ...validate(p, input), reviewer: input.reviewer, at: new Date(clock()).toISOString(), note: String(input.note || '').slice(0, 2000),
      sourceRaters: current.map(r => r.rater), sourceRatingsDigest: hash(current), status: 'human_frozen' };
    if (p.final) { if (hash(p.final.scores) !== hash(record.scores) || p.final.responseFingerprint !== record.responseFingerprint) fail('终评分已冻结，不能覆盖', 409); return p.final; }
    sql().run('INSERT INTO three_arm_scenario_final_scores VALUES(?,?,?)', [input.runId, input.itemId, JSON.stringify(record)]); db.saveNow(); return record;
  }
  function exportRecords() {
    const eligible=record=>researchEligible(study.get(record.runId));
    return { ratings: rows('SELECT document FROM three_arm_scenario_ratings').map(r => JSON.parse(r.document)).filter(eligible), finalScores: rows('SELECT document FROM three_arm_scenario_final_scores').map(r => JSON.parse(r.document)).filter(eligible) };
  }
  return { packet, rate, finalize, exportRecords };
}
module.exports = { createStore, sourcePacket, itemIds };
