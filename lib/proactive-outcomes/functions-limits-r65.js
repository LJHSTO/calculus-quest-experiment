'use strict';

module.exports = require('./compact-outcome-adapter')(
  require('../assessments/functions-limits-delayed-r65'), require('./functions-limits-r52'),
  { allowBlank: true, retentionLabel: '延迟概念检测' }
);
