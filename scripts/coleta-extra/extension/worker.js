'use strict';
importScripts('core.js');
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
  const [v]=await chrome.scripting.executeScript({target:{tabId},args:[String(loja),dia],func:async(id,day)=>{
    const sleep=ms=>new Promise(r=>setTimeout(r,ms)), norm=x=>String(x||'').trim().replace(/\s+/g,' ').toLowerCase();
    const main=()=>document.querySelector('main');
    const one=(sel)=>{const ns=main()?.querySelectorAll(sel);return ns?.length===1?ns[0]:null;};
    const store=()=>{const nodes=[...(main()?.querySelectorAll('select')||[])].filter(el=>[...el.options].some(o=>o.value===id&&o.textContent.trim()==='Loja '+id));return nodes.length===1?nodes[0]:null;};
    const from=()=>one('#vendas-filtro-de'), to=()=>one('#vendas-filtro-ate'), status=()=>one('#vendas-filtro-status');
    const heading=()=>[...(main()?.querySelectorAll('h2')||[])].find(x=>norm(x.textContent)==='gestão de venda');
    const buttons=()=>[...(main()?.querySelectorAll('button')||[])];
    const summary=()=>[...(main()?.querySelectorAll('p')||[])].find(x=>norm(x.textContent)==='total do período filtrado · todas as páginas')?.parentElement;
    const loading=()=>main()?.innerText.includes('Carregando vendas...');
    function setField(el,value){
      if(!el||el.disabled)throw new Error('Filtro indisponível.');
      const proto=el instanceof HTMLInputElement?HTMLInputElement.prototype:HTMLSelectElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
      el.dispatchEvent(new Event('input',{bubbles:true}));
      el.dispatchEvent(new Event('change',{bubbles:true}));
    }
    for(let i=0;i<30&&!from();i++){
      if(document.querySelector('input[type=password]'))return {erro:'Sessão expirada. Entre no Extra Farma neste Chrome.'};
      if(i===3&&!heading()){
        const b=buttons().filter(x=>norm(x.innerText)==='gestão de venda');
        if(b.length===1)b[0].click(); // aba de consulta, nunca “Lançamento manual”
      }
      await sleep(200);
    }
    if(!heading()||!from()||!to()||!status()||!store())return {erro:'Layout de vendas não reconhecido. Nada enviado.'};
    const old=summary(), previous=old?.innerText, inputChange=from().value!==day||to().value!==day||store().value!==id||status().value!=='ATIVAS';
    let sawLoading=false, observer=new MutationObserver(()=>{if(loading())sawLoading=true;});
    observer.observe(main(),{subtree:true,childList:true,characterData:true});
    try{
      // Muda somente filtros de consulta da aba temporária. Nenhum formulário é enviado.
      if(to().value<day) {if(to().value!==day)setField(to(),day);if(from().value!==day)setField(from(),day);}
      else {if(from().value!==day)setField(from(),day);if(to().value!==day)setField(to(),day);}
      if(store().value!==id)setField(store(),id);
      if(status().value!=='ATIVAS')setField(status(),'ATIVAS');
      let seen='', repeated=0;
      for(let i=0;i<55;i++){
        await sleep(180);
        if(loading()){sawLoading=true;seen='';continue;}
        if(from()?.value!==day||to()?.value!==day||store()?.value!==id||status()?.value!=='ATIVAS')continue;
        const row=summary(), value=row?.innerText||'';
        if(!row||(!sawLoading&&inputChange&&row===old&&value===previous))continue;
        if(value!==seen){seen=value;repeated=0;continue;}
        if(++repeated<3)continue;
        const labels=[...row.querySelectorAll('p')].map(p=>p.textContent.trim());
        const val=(rx)=>{const xs=labels.filter(s=>rx.test(s));if(xs.length!==1)throw new Error('Resumo da origem incompleto.');return xs[0].replace(rx,'').trim();};
        const amount=s=>{s=s.trim().replace(/^R\$\s*/,'');if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{2}$/.test(s))throw new Error('Valor líquido inválido.');return Number(s.replace(/[.,]/g,''));};
        const count=s=>{if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(s.trim()))throw new Error('Contagem inválida.');return Number(s.replaceAll('.',''));};
        const totalCentavos=amount(val(/\s+líquido$/i)), compras=count(val(/\s+cupons?$/i)), unidades=count(val(/\s+unidades?$/i));
        function pag(){
          const el=[...main().querySelectorAll('p')].find(x=>/^Página \d+ de /.test(x.textContent));
          const m=el?.textContent.match(/^Página (\d+) de (\d+) · ([\d.]+) itens?$/);
          return m?{num:+m[1],last:+m[2],count:count(m[3]),control:el.parentElement}:null;
        }
        const p=pag();
        if(!p||p.num!==1||p.last<1||p.last>120||p.count>6000)throw new Error('Não foi possível confirmar a extensão do relatório.');
        const cats=new Map(), items=new Map(), coupons=new Set(), br=day.split('-').reverse().join('/');
        let sum=0, units=0, lines=0;
        const add=(map,key,info,q,v)=>{const x=map.get(key)||{...info,unidades:0,centavos:0};x.unidades+=q;x.centavos+=v;map.set(key,x);};
        for(let page=1;page<=p.last;page++){
          if(page>1){
            const btns=[...(pag()?.control?.querySelectorAll('button')||[])].filter(b=>b.textContent.trim()===String(page)&&!b.disabled);
            if(btns.length!==1)throw new Error('Navegação do relatório não reconhecida.');
            btns[0].click();
            let match=false;
            for(let j=0;j<17;j++){await sleep(100);if(pag()?.num===page&&!loading()){match=true;break;}}
            if(!match)throw new Error('Uma página de vendas não carregou.');
          }
          const info=pag(), summaryNow=summary();
          if(!info||info.num!==page||info.count!==p.count||info.last!==p.last||summaryNow?.innerText!==value||
             from()?.value!==day||to()?.value!==day||store()?.value!==id||status()?.value!=='ATIVAS')
            throw new Error('O recorte mudou durante a leitura. Tente nova coleta.');
          const table=one('table');
          const columns=[...(table?.tHead?.rows[0]?.cells||[])].map(c=>norm(c.textContent).replace(/\s*[▼▲]$/,''));
          const idx=['data','cupom','cód. produto','categoria','qtd.','r$ líquido'].map(x=>columns.indexOf(x));
          if(idx.some(j=>j<0)||table.tBodies.length!==1)throw new Error('Colunas de vendas não reconhecidas.');
          const rows=[...table.tBodies[0].rows];
          if(!rows.length)throw new Error('Página sem linhas confirmadas.');
          for(const tr of rows){
            const [date,cup,product,cat,q,v]=idx.map(j=>tr.cells[j]?.innerText.trim()||'');
            const receipt=cup.split('\n')[0], [codigo,...desc]=product.split('\n').map(s=>s.trim()).filter(Boolean);
            if(date!==br||!new RegExp('^'+id+'-\\d+$').test(receipt)||!/^\d{1,24}$/.test(codigo||''))
              throw new Error('Uma linha não pertence à loja ou à data confirmada.');
            const nome=desc.join(' ').trim(), categoria=cat.replace(/\s+/g,' ').slice(0,180)||'Sem categoria';
            if(!nome||nome.length>180)throw new Error('Produto sem descrição válida.');
            const tipo=/^taxa de entrega\b/i.test(nome)?'taxa':/^diversos(?:\s+\d+)?$/i.test(nome)?'avulso':'produto';
            const quantity=count(q), cents=amount(v);
            if(!quantity)throw new Error('Quantidade inválida no relatório.');
            coupons.add(receipt);sum+=cents;units+=quantity;lines++;
            add(cats,categoria,{nome:categoria},quantity,cents);add(items,codigo,{codigo,nome,tipo},quantity,cents);
          }
        }
        if(lines!==p.count||sum!==totalCentavos||units!==unidades||coupons.size!==compras)
          throw new Error('Totais das páginas não conferem com o rodapé. Nada enviado.');
        return {loja:store().value,de:from().value,ate:to().value,status:status().value,totalCentavos,compras,unidades,linhas:lines,categorias:[...cats.values()],produtos:[...items.values()]};
      }
      return {erro:'O Extra Farma não confirmou os totais do dia inteiro. Nada enviado.'};
    }catch(e){return {erro:e.message};}finally{observer.disconnect();}
  }});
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
