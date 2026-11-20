'use strict';

const prior = require('./functions-limits-r34');
const version = 'functions-limits-blueprint-r35-20261119';

function update(item) {
  const options = item.form === 'X' && item.id.endsWith('X-5')
    ? item.options.map(option => option.value === 'D'
      ? { ...option, label: '左侧趋近 3、右侧趋近 5，两侧的共同趋近值是它们的平均值 4' }
      : option)
    : item.options;
  return {
    ...item,
    id: item.id.replace('fl-r34-', 'fl-r35-'),
    pairId: item.pairId.replace('FLR34-', 'FLR35-'),
    instrumentVersion: version,
    ...(options ? { options } : {})
  };
}

const forms = form => prior.forms(form).map(update);
const questions = (phase, form) => prior.questions(phase, form).map(update);

function publicForm(phase, form) {
  const result = prior.publicForm(phase, form);
  return { ...result, instrumentVersion: version, items: result.items.map(update) };
}

module.exports = { ...prior, version, forms, questions, publicForm };
