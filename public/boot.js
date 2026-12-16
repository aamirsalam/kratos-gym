// Shown if the app has not started after 10 seconds (kept in its own file so the page needs no inline scripts).
setTimeout(function(){
  if(window.__booted)return;
  document.body.classList.remove('splashing');
  var main=document.getElementById('main');
  main.innerHTML='<div class="gate"><h2>Couldn\'t start</h2><p>Connect to the internet and reload. After the first successful load, the app also works offline.</p><button class="btn primary" id="boot-reload">Reload</button></div>';
  document.getElementById('boot-reload').addEventListener('click',function(){location.reload()});
},10000);
