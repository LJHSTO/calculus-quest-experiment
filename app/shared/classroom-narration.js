(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ClassroomNarration = api;
})(globalThis, function () {
  'use strict';

  // These activities have changed since the original package was recorded.
  // Keep complete matching takes, excluding obsolete controls, worked solutions
  // and automatic widget actions that would change a learner's own attempt.
  const takes = {
    'GH-01-K01': {
      mindMap: ['action_HeWb2rZX']
    },
    'GH-01-K02': {
      simulation: ['action_ls_sQ4R0'],
      mindMap: ['action_5hbAhtXQ']
    },
    'GH-01-K03': {
      game: ['action_Jn0Jw4wR', 'action_2bw1tQl-'],
      visualization3d: ['action_ZrIgoIYQ', 'action_zsmMYK72']
    },
    'GH-02-K01': {
      simulation: ['action_vWUWlG2-'],
      mindMap: ['action_HqpPhKGr', 'action_I6ikxb0r', 'action_x0Nomm68', 'action_iO1XebsV'],
      visualization3d: ['action_bRArVMW_', 'action_S9GOrj0s', 'action_DFFzvMUg'],
      game: ['action_mspFSApg', 'action_nt2Q_gkC']
    },
    'GH-02-K02': {
      simulation: ['action_k6VU89Wo'],
      game: ['action_jDFEx4nN', 'action_31_9_hNA', 'action_SCn-tRxC']
    },
    'GH-02-K03': {
      game: ['action_chAbOoYe'],
      visualization3d: ['action_Uhx0m7-C', 'action_swKcqgqU', 'action_0YQl_UGN']
    }
  };

  function actions(pointId, resource, imported = []) {
    const own = resource?.teachingActions;
    const selected = takes[pointId]?.[resource?.type];
    if (!selected) return own || imported;
    // Revised games have a separate audio directory. The two revised 3D
    // activities have text-only notes in the route and audio in the MAIC index.
    const source = own?.some(action => action.audioRef) ? own : imported;
    return source.filter(action => selected.includes(action.id) && action.type === 'speech' && action.audioRef);
  }

  function lecture(pointId, page) {
    if (!page || page.audioRoot !== 'open-maic/pro-supplements-r11') return page;
    // Original Pro transcripts. The last two recordings for page 4 covered
    // error bounds, which have since been replaced by a point-value example.
    if (pointId === 'GH-02-K01' && page.teachingActions?.[0]?.id === 'p4-s1') {
      return { ...page, teachingActions: [{
        id: 'p4-s1', type: 'speech', audioRef: 'audio/audio-10.mp3',
        text: '先看数表。x 从左侧取零点九、零点九九、零点九九九，输出是一点九、一点九九、一点九九九；从右侧取一点一、一点零一，输出二点一、二点零一。两侧都靠近二，而 x 等于一这一处没有定义。'
      }] };
    }
    if (pointId === 'GH-02-K03' && page.teachingActions) {
      const teachingActions = page.teachingActions.map(action => action.audioRef === 'audio/audio-18.mp3'
        ? { ...action, text: '两条边界：如果两侧趋向不同的数，极限不存在，改点值也补不上；另外，一张截图只显示这一处，不能据此说函数在其他位置也连续。' }
        : action);
      return { ...page, teachingActions };
    }
    return page;
  }

  return Object.freeze({actions, lecture});
});
