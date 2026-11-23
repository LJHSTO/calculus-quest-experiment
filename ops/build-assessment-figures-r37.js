'use strict';

const fs = require('node:fs');
const path = require('node:path');
const figures = require('../lib/assessments/assessment-figures-r37');
require('../lib/assessments/functions-limits-reading-r37');
const root = path.resolve(__dirname, '..');

fs.mkdirSync(path.resolve(root, figures.prefix), { recursive: true });
for (const asset of figures.assets()) {
  fs.writeFileSync(path.resolve(root, asset.src), asset.svg, 'utf8');
}
