'use strict';
const prior = require('./functions-limits-delayed-r31');
const {revised} = require('./functions-limits-r34');
const version = 'functions-limits-delayed-r34-20261119';
function items(stage) {
  return prior[stage].map((item, i) => ({
    ...revised(stage,i+1,item),id:`fl-r34-${stage}-${i+1}`,instrumentVersion:version
  }));
}
module.exports = {version,retention:items('retention'),transfer:items('transfer')};
