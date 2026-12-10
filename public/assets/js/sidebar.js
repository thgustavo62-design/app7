/* Preferência local, sem gravar no servidor nem alterar o menu móvel. */
(function(root) {
  'use strict';
  const KEY='n7:menu-lateral-recolhido';
  function init(doc, storage, Observer) {
    const shell=doc.querySelector('.shell'), button=doc.querySelector('#sidebar-collapse'), nav=doc.querySelector('#nav');
    if(!shell || !button || !nav) return;
    let compact=false;
    try{compact=storage?.getItem(KEY)==='1';}catch{}
    function labels() {
      nav.querySelectorAll('.nav-item').forEach(a=>{
        const label=[...a.children].reverse().find(el=>el.tagName==='SPAN'&&!el.classList.contains('nav-count')&&el.textContent.trim());
        if(!label)return;
        label.setAttribute('data-sidebar-label','');
        if(compact){
          const name=label.textContent.trim();
          a.setAttribute('title',name);
          a.setAttribute('aria-label',name);
        }else{
          a.removeAttribute('title');
          a.removeAttribute('aria-label');
        }
      });
    }
    function paint() {
      // Prepare os nomes antes de ocultar os textos visualmente.
      labels();
      shell.classList.toggle('sidebar-compact',compact);
      button.setAttribute('aria-expanded',String(!compact));
      const action=compact?'Expandir menu lateral':'Recolher menu lateral';
      button.setAttribute('aria-label',action);
      button.setAttribute('title',action);
    }
    button.addEventListener('click',()=>{
      compact=!compact;
      paint();
      try{storage?.setItem(KEY,compact?'1':'0');}catch{}
    });
    if(Observer)new Observer(labels).observe(nav,{childList:true});
    paint();
  }
  if(typeof module==='object')module.exports={init,KEY};
  else {
    let storage;try{storage=root.localStorage;}catch{}
    init(root.document,storage,root.MutationObserver);
  }
})(typeof window==='undefined'?globalThis:window);
