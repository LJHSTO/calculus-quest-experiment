(function(){
 'use strict';
 function arrange(){
  const guide=document.querySelector('.r8-figure>.r8-guidance'),sidebar=document.getElementById('sidebar');
  if(guide&&sidebar)sidebar.append(guide);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',arrange);else arrange();
})();
