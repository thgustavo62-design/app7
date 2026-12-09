'use strict';
importScripts('core.js','source-dom.js');
const endpoint='https://app7-eight.vercel.app/api/coletavendas';
let pending;
const state=()=>chrome.storage.local.get(['token','enabled','startedAt','sent','status','attempts']);
const status=x=>chrome.storage.local.set({status:x});
async function configurarAlarmes(){
  if(!(await chrome.alarms.get('verificar'))) await chrome.alarms.create('verificar',{periodInMinutes:5});
  const now=Date.now(), d=Core.dateAt(now), next=Core.local22(d);
  if(next>now) await chrome.alarms.create('fechamento',{when:next});
  else {const tomorrow=new Date(Date.parse(d+'T00:00:00Z')+86400000).toISOString().slice(0,10);await chrome.alarms.create('fechamento',{when:Core.local22(tomorrow)});}
}
const source='https://extra-farma-saas.vercel.app/vendas';
async function readTab(tabId, loja, dia){
  for(let i=0;i<16;i++){
    const t=await chrome.tabs.get(tabId);
    if(t.status==='complete' && t.url===source) break;
    if(i===15) throw new Error('Não chegou à tela de vendas autorizada.');
    await new Promise(r=>setTimeout(r,500));
  }
  const [v]=await chrome.scripting.executeScript({target:{tabId},args:[{id:String(loja),day:dia}],func:extrairVendas});
  if(!v?.result||v.result.erro)throw new Error(v?.result?.erro||'Leitura incompleta.');
  return v.result;
}
async function executar(manual){
  let {token,enabled,startedAt,sent={},attempts={}}=await state();
  if(!manual&&!enabled)return;
  if(!/^[A-Za-z0-9_-]{43,128}$/.test(token||'')){if(manual)await status({erro:'Configure a chave do coletor.'});return;}
  const now=Date.now(), dia=manual?Core.dateAt(now):Core.diaAgendado(now);
  if(!manual && (dia<Core.dateAt(startedAt||now)||[3,4].every(id=>sent[id+':'+dia])))return;
  if(!manual && attempts.dia===dia && (attempts.n>=5 || now<attempts.next))return;
  const out={};
  for(const loja of [3,4]){
    const key=loja+':'+dia;
    // Um teste antes das 22h não quita o fechamento automático.
    if(!manual&&sent[key]){out[loja]='Já confirmado pelo App7';continue;}
    let tabId;
    try{
      const t=await chrome.tabs.create({url:source,active:false});
      tabId=t.id;
      const data=Core.snapshot(loja,dia,await readTab(tabId,loja,dia),Date.now());
      const r=await fetch(endpoint,{method:'POST',redirect:'error',cache:'no-store',credentials:'omit',
        headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(data),signal:AbortSignal.timeout(12000)});
      if(!r.ok)throw new Error('App7 recusou o envio ('+r.status+').');
      const ack=await r.json();
      if(ack.ok!==true||ack.loja!==loja||ack.dia!==dia||typeof ack.gravado!=='boolean')throw new Error('App7 não confirmou a gravação.');
      if(!manual || Date.now()>=Core.local22(dia)){sent[key]=true;await chrome.storage.local.set({sent:Object.fromEntries(Object.entries(sent).filter(([k])=>k.slice(2)>=new Date(Date.parse(dia+'T00:00:00Z')-7*86400000).toISOString().slice(0,10)))});}
      out[loja]=ack.gravado?'Registrado no App7':'App7 já tem uma coleta igual ou mais recente';
    }catch(e){out[loja]=e.message||'Falha na coleta.';}
    finally{if(tabId!=null)await chrome.tabs.remove(tabId).catch(()=>{});}
  }
  if(!manual){const n=attempts.dia===dia?attempts.n+1:1;await chrome.storage.local.set({attempts:{dia,n,next:now+[5,15,30,60,90][Math.min(n-1,4)]*60000}});}
  await status({dia,lojas:out,em:new Date().toISOString()});
}
function rodar(manual=false){if(!pending)pending=executar(manual).catch(()=>status({erro:'Falha interna do coletor.'})).finally(()=>{pending=null;});return pending;}
chrome.runtime.onInstalled.addListener(()=>void configurarAlarmes());
chrome.runtime.onStartup.addListener(()=>{void configurarAlarmes();void rodar();});
chrome.alarms.onAlarm.addListener(a=>{if(a.name==='fechamento'){void rodar();void configurarAlarmes();}else if(a.name==='verificar')void rodar();});
chrome.action.onClicked.addListener(()=>void chrome.runtime.openOptionsPage());
chrome.runtime.onMessage.addListener((m,s,send)=>{if(s.id!==chrome.runtime.id||m?.action!=='run')return;rodar(true).then(()=>send({ok:true}));return true;});
void chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
