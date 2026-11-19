'use strict';

const previous = require('./functions-limits-r32');
const edits = require('./functions-limits-r34-edits.json');
const figures = require('./assessment-figures-r34.json');
const version = 'functions-limits-blueprint-r34-20261119';

function revised(group, number, original) {
  const item = structuredClone(original);
  const patch = edits[group]?.[number];
  if (!patch) return item;
  const { newFigure, table, ...fields } = structuredClone(patch);
  Object.assign(item, fields);
  if (newFigure === null) delete item.figure;
  if (newFigure) item.figure = structuredClone(figures[newFigure]);
  if (table) item.table = table;
  return item;
}
function forms(form = 'X') {
  return previous.forms(form).map((item, index) => ({
    ...revised('form-' + form.toLowerCase(), index + 1, item),
    allowBlankOnSubmit: true, instrumentVersion: version, id: `fl-r34-${form}-${index + 1}`, pairId: 'FLR34-P' + (index + 1)
  }));
}
function questions(phase, form) {
  const defaultForm = {pre:'X', post:'Y', retention:'Z'}[phase];
  if (!defaultForm) throw Error('无效测量阶段');
  return forms(form || defaultForm).map(q => ({...q,id:q.id.replace('fl-r34-',`fl-r34-${phase}-`)}));
}
function publicForm(phase, form) {
  return {...previous.publicForm(phase, form),instrumentVersion:version,
    items:questions(phase, form).map(({answer,analysis,rubric,referenceAnswer,commentPrompt,hasAnswer,...q}) => q)};
}
module.exports = {...previous,version,forms,questions,publicForm,revised};
