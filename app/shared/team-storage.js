(function (global) {
  'use strict';
  if (!['sequence','jump'].includes(global.CQ_TEAM_CHANNEL)) return;
  const prefix = 'cq-team:' + global.CQ_TEAM_CHANNEL + ':';
  for (const name of ['localStorage','sessionStorage']) {
    const original = global[name];
    const keys = () => Array.from({length: original.length}, (_,i) => original.key(i)).filter(k => k?.startsWith(prefix));
    const scoped = {
      getItem(key) { return original.getItem(prefix + key); },
      setItem(key,value) { original.setItem(prefix + key,value); },
      removeItem(key) { original.removeItem(prefix + key); },
      key(index) { return keys()[index]?.slice(prefix.length) ?? null; },
      clear() { for (const key of keys()) original.removeItem(key); },
      get length() { return keys().length; }
    };
    Object.defineProperty(global,name,{value:Object.freeze(scoped),configurable:true});
  }
})(window);
