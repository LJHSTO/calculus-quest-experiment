'use strict';

const { createHash } = require('node:crypto');

function enabled(run) {
  return Boolean(run?.optionOrderRandomized || ['learner-design-feedback-functions-r37', 'learner-design-feedback-functions-r38'].includes(run?.studyVersion));
}

function orderedOptions(run, itemId, options) {
  if (!enabled(run) || !Array.isArray(options) || !options.length) return options;
  const choices = options.filter(option => option.value !== '__unknown__');
  const ranked = choices.map(option => ({
    option,
    rank: createHash('sha256').update(JSON.stringify([run.id, itemId, option.value])).digest('hex')
  }));
  ranked.sort((left, right) => left.rank.localeCompare(right.rank));
  return [...ranked.map(row => row.option), ...options.filter(option => option.value === '__unknown__')];
}

function project(run, item) {
  if (!enabled(run) || !item?.options?.length) return item;
  const options = orderedOptions(run, item.id, item.options);
  return { ...item, options, presentedOptionOrder: options.map(option => option.value) };
}

function recordedOrder(row) {
  let context = row.research_context ?? row.research_context_json;
  if (typeof context === 'string') {
    try { context = JSON.parse(context); } catch { context = null; }
  }
  const order = row.presentedOptionOrder ?? context?.presentedOptionOrder;
  return Array.isArray(order) ? order.filter(value => !['__unknown__', '__skip__'].includes(value)).map(String) : null;
}

module.exports = { enabled, orderedOptions, project, recordedOrder };
