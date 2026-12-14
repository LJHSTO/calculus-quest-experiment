'use strict';

const fs = require('node:fs');
const path = require('node:path');
const narration = require('../../app/shared/classroom-narration');
const {publicActions} = require('../course-playback');

// Resolve the same tracks for the study fingerprint, Zhidi and media checks.
function catalog(root, route) {
  const chapter = route.chapters.find(entry => entry.id === 'V14-C1');
  const tracks = [];
  const files = new Set();
  for (const course of chapter?.modules || []) {
    const base = course.source.resourceRoot;
    const index = `resources/${base}/index.json`;
    files.add(index);
    const {scenes} = JSON.parse(fs.readFileSync(path.join(root, index), 'utf8'));
    const byOrder = new Map(scenes.map(scene => [scene.order, scene.actions]));
    for (const point of course.knowledgePoints) {
      function add(scene, audioRoot, actions) {
        const speech = publicActions(actions).filter(action => action.type === 'speech' && action.audioRef);
        for (const action of speech) files.add(`resources/${audioRoot}/${action.audioRef}`);
        tracks.push({point:point.id, scene, audioRoot, speech});
      }
      add('slide', base, byOrder.get(point.slide.sceneOrder));
      for (const page of point.slide.lecturePages || []) {
        const supplement = narration.lecture(point.id, page);
        add('supplement', supplement.audioRoot || base, supplement.teachingActions);
      }
      for (const resource of point.resourceCandidates) {
        const actions = narration.actions(point.id, resource, byOrder.get(resource.sceneOrder));
        add(resource.type, resource.audioRoot || base, actions);
      }
    }
  }
  return {tracks, files:[...files]};
}

module.exports = {catalog};
