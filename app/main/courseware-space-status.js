// Runs in a sandboxed courseware frame before its ES module is fetched.
(() => {
  const settings = document.currentScript.dataset;
  const loading = document.getElementById('loading');
  const container = document.getElementById('canvas-container');
  let timer;
  let state = 'loading';
  function displayAlternative() {
    if (state === 'fallback') return;
    state = 'fallback';
    clearTimeout(timer);
    const panel = document.createElement('section');
    panel.setAttribute('aria-label', '选择活动视图');
    panel.style.cssText = 'max-width:36em;padding:22px;background:#182b42;color:white;border-radius:12px;line-height:1.6';
    const title = document.createElement('h2');
    title.textContent = '当前设备未能显示三维场景';
    const description = document.createElement('p');
    description.textContent = settings.task;
    const alternative = document.createElement('button');
    alternative.type = 'button';
    alternative.textContent = '进入本节二维活动';
    alternative.addEventListener('click', () => {
      if (parent === window) location.assign(settings.simulation);
      else parent.postMessage({ type: 'cq:space-alternative', unitId: settings.point }, '*');
    });
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = '重试三维场景';
    retry.addEventListener('click', () => location.reload());
    for (const button of [alternative, retry]) {
      button.style.cssText = 'padding:8px 12px;margin:4px 10px 4px 0;border:1px solid #87accc;background:#f3f8fd;color:#193650;font:inherit;border-radius:6px;cursor:pointer';
    }
    panel.append(title, description, alternative, retry);
    loading.replaceChildren(panel);
    loading.style.cssText = 'display:flex!important;position:fixed!important;inset:0!important;z-index:2147483646;align-items:center;justify-content:center;background:#101d30;padding:12px;overflow:auto';
    for (const sibling of document.body.children) {
      if (sibling !== loading && !sibling.contains(loading) && !['SCRIPT', 'STYLE'].includes(sibling.tagName)) sibling.inert = true;
    }
    document.documentElement.dataset.spaceStatus = state;
  }
  function rendered() {
    if (state !== 'loading') return;
    state = 'ready';
    document.documentElement.dataset.spaceStatus = state;
    clearTimeout(timer);
  }
  function syncDeadline() {
    clearTimeout(timer);
    if (state === 'loading' && !document.hidden && container.clientWidth && container.clientHeight) {
      timer = setTimeout(displayAlternative, 20000);
    }
  }
  document.documentElement.dataset.spaceStatus = state;
  window.CoursewareSpaceStatus = { rendered, displayAlternative };
  document.addEventListener('error', (event) => {
    if (event.target?.id === 'course-space-module') displayAlternative();
  }, true);
  container.addEventListener('webglcontextlost', displayAlternative, true);
  new ResizeObserver(syncDeadline).observe(container);
  document.addEventListener('visibilitychange', syncDeadline);
  syncDeadline();
})();
