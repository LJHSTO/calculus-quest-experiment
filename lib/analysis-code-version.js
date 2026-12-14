'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ANALYSIS_CODE_FILES = [
  'app/shared/model-delivery-metrics.js',
  'lib/study-data-eligibility.js',
  'lib/study-data-selection.js',
  'lib/study-evidence.js',
  'lib/study-data-reader.js',
  'lib/three-arm-analysis.js',
  'lib/research/process-metrics.js',
  'resources/open-maic/主动探索证据/exploration-model.js',
  'lib/assessments/regulation-transfer-r38.js',
  'lib/assessments/regulation-transfer-r48.js',
  'lib/assessments/regulation-transfer-r49.js',
  'lib/assessments/regulation-transfer-r50.js',
  'lib/assessments/regulation-transfer-r51.js',
  'lib/assessments/regulation-transfer-r52.js',
  'lib/assessments/regulation-transfer-r53.js',
  'lib/assessments/regulation-transfer-r54.js',
  'lib/assessments/regulation-transfer-r55.js',
  'lib/assessments/regulation-transfer-r65.js',
  'lib/assessments/functions-limits-r52.js',
  'lib/assessments/functions-limits-delayed-r52.js',
  'lib/assessments/functions-limits-delayed-r65.js',
  'lib/three-arm-rater-access.js',
  'lib/study-math-rating.js',
  'lib/study-scenario-rating.js',
  'lib/regulation-transfer-session.js',
  'lib/study-interaction-timeline.js',
  'lib/admin-study-catalog.js'
];

function digestNormalizedFile(root, relPath) {
  const fullPath = path.join(root, relPath);
  if (!fs.existsSync(fullPath)) return 'missing';
  const text = fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Returns version digests for post-hoc analysis, eligibility, export, and
 * rating provenance code separately from student intervention protocols.
 */
function current(root = path.resolve(__dirname, '..')) {
  const resolvedRoot = path.resolve(root);
  const files = Object.fromEntries(
    ANALYSIS_CODE_FILES.map((file) => [file, digestNormalizedFile(resolvedRoot, file)])
  );
  const fingerprint = crypto
    .createHash('sha256')
    .update(JSON.stringify(files))
    .digest('hex');
  return {
    schemaVersion: 1,
    fingerprint,
    files
  };
}

module.exports = {
  ANALYSIS_CODE_FILES,
  current
};
