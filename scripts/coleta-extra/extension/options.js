'use strict';
const get=s=>document.getElementById(s);
const paint=s=>{get('status').textContent=s?JSON.stringify(s,null,2):'Nenhuma execução.';};
(async()=>{const s=await chrome.storage.local.get(['enabled','status']);get('enabled').checked=!!s.enabled;paint(s.status);})();
document.querySelector('form').addEventListener('submit',async e=>{
  e.preventDefault();
  try{
    const s=await chrome.storage.local.get(['token','startedAt','enabled']);
    const token=get('token').value.trim()||s.token;
    if(!/^[A-Za-z0-9_-]{43,128}$/.test(token||''))throw new Error('A chave dedicada do coletor é obrigatória.');
    const enabled=get('enabled').checked;
    await chrome.storage.local.set({token,enabled,startedAt:enabled&&!s.enabled?Date.now():s.startedAt||Date.now()});
    get('token').value='';
    paint('Configuração salva.');
  }catch(e){paint(e.message);}
});
get('run').addEventListener('click',async()=>{
  get('run').disabled=true;paint('Solicitando leitura e gravação das lojas…');
  try{await chrome.runtime.sendMessage({action:'run'});paint((await chrome.storage.local.get('status')).status);}
  catch(e){paint(e.message);}
  finally{get('run').disabled=false;}
});
chrome.storage.onChanged.addListener(ch=>{if(ch.status)paint(ch.status.newValue);});
