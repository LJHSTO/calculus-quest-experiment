"use strict";

const game = require("../resources/open-maic/函数极限混合探索/game-model");
const { practiceAnswerKey } = require("../app/main/proactive-learning");
const points = ["GH-01-K01", "GH-01-K02", "GH-01-K03", "GH-02-K01", "GH-02-K02", "GH-02-K03"];

// Recheck a recorded practice attempt against its task rules. This is process
// evidence for offering help, never an independent learning outcome.
function grade(data, point) {
  if (!data || data.counts_as_student_evidence === false || data.source === "authored_playback" || data.emission_source === "authored_playback") return null;
  if (data.evidence_scope === "continuity_point_practice") {
    const p = data.parameters;
    if (point !== "GH-02-K03" || data.knowledge_point_id !== point || data.scene_type !== "simulation"
      || data.independent !== false || data.task_version !== "continuity-point-check-v1"
      || data.challenge_id !== "GH-02-K03-place-point" || p?.x !== 2 || p.limit !== 4
      || !Number.isFinite(p.point_value) || p.point_value < 0 || p.point_value > 10) return null;
    return Math.abs(p.point_value - 4) <= 1e-9;
  }
  if (data.evidence_scope === "coordinate_height_practice") {
    const answer = data.parameters;
    if (point !== "GH-01-K02" || data.knowledge_point_id !== point || data.scene_type !== "simulation"
      || data.independent !== false || data.task_version !== "coordinate-height-v1"
      || data.challenge_id !== "GH-01-K02-height" || answer?.task_id !== "coordinate-height"
      || answer.x !== 2 || !Number.isFinite(answer.height)) return null;
    if (answer.method === "number") return answer.height === 5;
    if (answer.method === "drag" && answer.aligned === true && Math.abs(answer.height-5) <= 0.5) return true;
    return null;
  }
  if(data?.evidence_scope==='native_construction_r10')return require('./courseware/functions-limits-r10/native-model').grade(data,point);
  if(data?.evidence_scope==='native_construction_r9')return require('./courseware/functions-limits-r9/model').grade(data,point);
  if(data?.evidence_scope==='guided_courseware_r7')return require('./courseware/functions-limits-r7/evidence').grade(data,point);
  if(data?.evidence_scope==='openmaic_game_attempt')return require('./openmaic-game-evidence').grade(data,point);
  if(data?.evidence_scope==='concept_exploration_attempt')return require('../resources/open-maic/主动探索证据/exploration-model').grade(data,point);
  const kind = points.indexOf(point), s = data?.parameters;
  if (kind < 0 || data?.independent !== false || data?.evidence_scope !== "assisted_game_attempt"
    || !/^concept-games-20261027-v[23]$/.test(data.feedback_version || "")
    || !s || s.kind !== kind || !Number.isInteger(s.round) || s.round < 0 || s.round >= game.rounds(kind)
    || s.won !== false || !String(data.challenge_id || "").startsWith(point + "-game-r" + s.round)) return null;
  try {
    const state = structuredClone(s);
    if (kind === 0 && (!Array.isArray(s.links) || s.links.length !== 3 || s.links.some(a=>!Array.isArray(a)||a.some(v=>![0,1].includes(v))||new Set(a).size!==a.length))) return null;
    if (kind === 1 && (!Number.isInteger(s.parcel)||s.parcel<0||s.parcel>2||!Array.isArray(s.collected)||!Array.isArray(data.response)||data.response.length!==2||data.response.some(v=>!Number.isInteger(v)||v < -3||v>3))) return null;
    if (kind === 2 && (!Array.isArray(s.segments)||s.segments.length!==3||s.segments.some(v=>![null,-1,0,1].includes(v)))) return null;
    if (kind === 3 && (!Number.isFinite(s.distance)||s.distance<=0||s.distance>1)) return null;
    if (kind === 4 && (!Array.isArray(s.docks)||s.docks.length!==2||s.docks.some(v=>!Number.isInteger(v)||v<0||v>5))) return null;
    if (kind === 5 && (![s.right,s.point].every(v=>Number.isInteger(v)&&v>=0&&v<=5))) return null;
    return game.check(state, data.response).correct;
  } catch { return null; }
}

function collect(rows, point, now, sceneType) {
  const seen = new Set(), answers = new Set(), attempts = [];
  for (const row of [...rows].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at))) {
    const payload = row.payload || {}, data = payload.data || {}, at = Date.parse(row.created_at);
    if (!Number.isFinite(at) || at>now || now-at>300000) continue;
    if (['unit_exit','knowledge_scene_select'].includes(payload.eventType)) {
      answers.clear(); attempts.length=0;
      continue;
    }
    if (payload.eventType !== "courseware_challenge_result") continue;
    const recordedScene = data.scene_type || data.sceneType || payload.sceneType;
    if (sceneType && recordedScene && recordedScene !== sceneType) continue;
    const eventId=data.attempt_id || row.id, correct=grade(data,point);
    if (correct === null || seen.has(eventId)) continue;
    seen.add(eventId);
    if (correct) answers.clear();
    else {
      const key=practiceAnswerKey(data);
      if (answers.has(key)) continue;
      answers.add(key);
    }
    attempts.push({row, correct, at});
  }
  const lastSuccess = attempts.findLastIndex(a=>a.correct);
  return {attempts, failures:attempts.slice(lastSuccess+1).filter(a=>!a.correct), latest:attempts.at(-1)};
}
module.exports = {grade, collect};
