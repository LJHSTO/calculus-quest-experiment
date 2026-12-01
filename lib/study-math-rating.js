'use strict';
const {researchEligible}=require('./study-data-eligibility');
const crypto = require('node:crypto');
const registry = require('./assessments/functions-limits-registry');
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
function responseFingerprint(row) {
  return hash({ id: row.id, userId: row.user_id, questionId: row.question_id, phase: row.phase,
    generation: row.learning_generation, response: row.response, context: row.research_context_json });
}
function createStore({ db, study, clock = Date.now }) {
  let initialized = false;
  function sql() { const d = db.getDbSync(); if (!initialized) { d.run('CREATE TABLE IF NOT EXISTS three_arm_math_ratings(record_id TEXT NOT NULL,rater TEXT NOT NULL,document TEXT NOT NULL,PRIMARY KEY(record_id,rater)); CREATE TABLE IF NOT EXISTS three_arm_math_final_scores(record_id TEXT PRIMARY KEY,document TEXT NOT NULL)'); initialized = true; } return d; }
  function rows(query, parameters = []) { const s = sql().prepare(query); try { s.bind(parameters); const result = []; while (s.step()) result.push(s.getAsObject()); return result; } finally { s.free(); } }
  function packet(runId, recordId, { purpose = 'adjudicate', rater = '' } = {}) {
    const run = study.get(runId); if (!run) fail('学习轮次不存在', 404);
    if (!researchEligible(run)) fail('该参与者已退出研究，不进入评分', 409);
    const row = db.getQuizResultsByUser(runId).find(r => r.id === recordId);
    if (!row || !['pre', 'post'].includes(row.phase)) fail('没有找到本轮前后测作答', 404);
    const bank = registry.forVersion(run.assessmentVersion), form = (run.assessmentOrder || 'XY')[row.phase === 'pre' ? 0 : 1];
    const question = bank?.questions(row.phase, form).find(q => q.id === row.question_id);
    let context; try { context = JSON.parse(row.research_context_json || '{}'); } catch { context = {}; }
    if (!question || question.type !== 'short_answer' || !Array.isArray(question.rubric) || context.instrumentVersion !== question.instrumentVersion || context.questionDigest !== hash(question)) fail('作答与绑定题面版本不一致，先核对原始材料', 409);
    const allRatings = rows('SELECT document FROM three_arm_math_ratings WHERE record_id=?', [recordId]).map(r => JSON.parse(r.document));
    const storedFinal = rows('SELECT document FROM three_arm_math_final_scores WHERE record_id=?', [recordId]).map(r => JSON.parse(r.document))[0] || null;
    if (purpose === 'blind') {
      const own = rater ? allRatings.filter(r => r.rater === rater) : [];
      return { runId, recordId, blindId: hash({ recordId }).slice(0, 20), instrumentVersion: question.instrumentVersion,
        question, response: row.response ?? null, responseFingerprint: responseFingerprint(row),
        raterCount: new Set(allRatings.map(r => r.rater)).size,
        myRating: own[0] || null,
        ratings: own,
        final: storedFinal ? { status: storedFinal.status, score: storedFinal.score, maxScore: storedFinal.maxScore } : null };
    }
    return { runId, recordId, blindId: hash({ recordId }).slice(0, 20), instrumentVersion: question.instrumentVersion,
      question, response: row.response ?? null, responseFingerprint: responseFingerprint(row),
      raterCount: new Set(allRatings.map(r => r.rater)).size,
      ratings: allRatings,
      final: storedFinal };
  }
  function validate(p, input) {
    const scores = input.scores;
    if (!Array.isArray(scores) || scores.length !== p.question.rubric.length || scores.some((x, i) => x !== null && (!Number.isInteger(x) || x < 0 || x > Number(p.question.rubric[i].points)))) fail('请按每个评分点给分；缺失留空');
    if (input.responseFingerprint !== p.responseFingerprint) fail('作答内容已经变化，请重新打开后核对', 409);
    if ((!p.response || p.response === '__skip__') && scores.some(x => x !== null)) fail('未作答不能赋零分或其他分数');
    return { scores: [...scores], score: scores.every(x => x !== null) ? scores.reduce((a, b) => a + b, 0) : null,
      maxScore: p.question.points, responseFingerprint: p.responseFingerprint, questionDigest: hash(p.question), instrumentVersion: p.instrumentVersion,
      runId: p.runId, recordId: p.recordId, questionId: p.question.id };
  }
  function rate(input) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(input.rater || '')) fail('评分人编号仅使用字母、数字、下划线或短横线');
    const p = packet(input.runId, input.recordId), record = { ...validate(p, input), rater: input.rater,
      at: new Date(clock()).toISOString(), note: String(input.note || '').slice(0, 2000), status: 'independent_human_rating' };
    const prior = p.ratings.find(r => r.rater === input.rater);
    if (prior) { if (hash(prior.scores) !== hash(record.scores) || prior.responseFingerprint !== record.responseFingerprint) fail('独立评分不可覆盖，分歧请留待复核裁决', 409); return prior; }
    sql().run('INSERT INTO three_arm_math_ratings VALUES(?,?,?)', [input.recordId, input.rater, JSON.stringify(record)]); db.saveNow(); return record;
  }
  function finalize(input) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(input.reviewer || '') || input.confirmed !== true) fail('请填写复核人编号并确认');
    const p = packet(input.runId, input.recordId), current = p.ratings.filter(r => r.responseFingerprint === p.responseFingerprint);
    if (new Set(current.map(r => r.rater)).size < 2) fail('需要两份针对当前作答的独立盲评', 409);
    const record = { ...validate(p, input), reviewer: input.reviewer, at: new Date(clock()).toISOString(), note: String(input.note || '').slice(0, 2000),
      sourceRaters: current.map(r => r.rater), sourceRatingsDigest: hash(current), status: 'human_frozen' };
    if (p.final) { if (hash(p.final.scores) !== hash(record.scores) || p.final.responseFingerprint !== record.responseFingerprint) fail('终评分已冻结，不能覆盖', 409); return p.final; }
    sql().run('INSERT INTO three_arm_math_final_scores VALUES(?,?)', [input.recordId, JSON.stringify(record)]); db.saveNow(); return record;
  }
  function exportRecords() {
    const eligible=record=>researchEligible(study.get(record.runId));
    return { ratings: rows('SELECT document FROM three_arm_math_ratings').map(r => JSON.parse(r.document)).filter(eligible), finalScores: rows('SELECT document FROM three_arm_math_final_scores').map(r => JSON.parse(r.document)).filter(eligible) };
  }
  return { packet, rate, finalize, exportRecords };
}
module.exports = { createStore, responseFingerprint };
