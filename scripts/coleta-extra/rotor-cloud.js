'use strict';
/* Catálogo oficial em modo consulta: uma exportação para o estoque e os recortes de promoção. */
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const path=require('node:path');
const {gzipSync}=require('node:zlib');
const {catalogo,rotor}=require('../../public/assets/js/rotor-promocoes');
const CATALOGO='https://extra-farma-saas.vercel.app/app-web/catalogo?aba=catalogo&marca=';
const DESTINO='https://app7-eight.vercel.app/api/coletavendas?acao=rotor';
const MIN_ROWS=1000, MAX_ROWS=100000, MAX_PRIOR=1000, MAX_BODY=1900000;
const PAGE_COUNT=/^\s*([0-9.]+)\s+produtos\s*·\s*página\s+1\s+de\s+\d+\s*(?:·|$)/i;
const keyOk=s=>/^[A-Za-z0-9_-]{43,128}$/.test(s||'');
const countText=s=>{
  const n=Number((PAGE_COUNT.exec(s||'')?.[1]||'').replace(/\./g,''));
  if(!Number.isSafeInteger(n)||n<MIN_ROWS||n>MAX_ROWS)throw new Error('Contagem integral do Catálogo não confirmada.');
  return n;
};
function preparar(grid,contagem,dia,coletadoEm,outra){
  if(!Number.isSafeInteger(contagem)||contagem<MIN_ROWS||contagem>MAX_ROWS||grid.length!==contagem+1)
    throw new Error('Quantidade de linhas exportadas diverge do Catálogo.');
  const todos=catalogo(grid,true);
  const eanOk=x=>/^\d{8,14}$/.test(x.ean);
  const rows=todos.filter(eanOk);
  if(rows.length < Math.floor(contagem*.85))throw new Error('Cobertura de EAN insuficiente.');
  let minas=null;
  const norm=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/\s+/g,' ');
  if(outra){
    if(!Number.isSafeInteger(outra.contagem)||outra.contagem<MIN_ROWS||outra.contagem>MAX_ROWS||outra.grid.length!==outra.contagem+1)
      throw new Error('Quantidade de linhas da Minas não confere.');
    minas=catalogo(outra.grid,true);
    if(minas.filter(eanOk).length<Math.floor(outra.contagem*.85))throw new Error('Cobertura de EAN da Minas insuficiente.');
  }
  const agrupar=(lista,chave)=>{const m=new Map();for(const x of lista){const k=chave(x), a=m.get(k)||[];a.push(x);m.set(k,a);}return m;};
  const chave=x=>x.ean+'|'+norm(x.nome);
  const gm=minas?agrupar(minas,chave):new Map(), ef=agrupar(todos,x=>x.ean), em=minas?agrupar(minas,x=>x.ean):new Map();
  const usados=new Set(), pos=new Map();
  const pares=todos.map(f=>{
    const k=chave(f), i=pos.get(k)||0, ms=gm.get(k);
    const m=ms?.[i]||null;
    pos.set(k,i+1);
    if(m)usados.add(m);
    const pode=!!m&&eanOk(f)&&ef.get(f.ean)?.length===1&&em.get(f.ean)?.length===1;
    return {f,m,pode};
  });
  if(minas)for(const m of minas)if(!usados.has(m))pares.push({f:null,m,pode:false});
  if(pares.length>MAX_ROWS)throw new Error('Inventário combinado excede o limite.');
  const farmaEan=pares.flatMap(({f,m,pode})=>f&&eanOk(f)?[{...f,custo:f.custo>0?f.custo:(pode&&m.custo>0?m.custo:null)}]:[]);
  const loja=key=>{
    // The inactive store rollup can present blank balances as no stock, but must also contain many positive balances.
    const base=minas?(key==='M'?minas.filter(eanOk):farmaEan):rows;
    if(base.filter(x=>x[key]>0).length<100)throw new Error('Cobertura de estoque insuficiente.');
    const all=rotor(base,key);
    const prior=all.prior.slice(0,MAX_PRIOR).map(({ean,nome,categoria,saldo,rede,atual,piso,capital,margem,recomendacao})=>({
      ean,nome,categoria,saldo,rede,atual,piso,capital,margem,recomendacao,
    }));
    return {...all,prior,totalCandidatos:all.prior.length};
  };
  const limpo=(x,n)=>x.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,n);
  const mov=(n,min=0)=>Number.isFinite(n)&&n>=min&&n<=1e7?n:null;
  const inventario=pares.map(({f,m,pode})=>{
    const x=f||m;
    const comum=[limpo(x.ean,40),limpo(x.nome,320),limpo(x.categoria,120),
      mov(m?m.M:x.M,-1e7),mov(f?f.F:x.F,-1e7),mov(x.rede),mov(f?.preco),mov(f?.promo),mov(f?.custo)];
    return minas?[...comum,mov(m?.preco),mov(m?.promo),mov(m?.custo),pode,mov(f?.custoMedio),mov(m?.custoMedio)]:comum;
  });
  const inventarioCompactado=gzipSync(JSON.stringify(inventario),{level:6}).toString('base64');
  return {dia,coletadoEm,linhas:inventario.length,lojas:{M:loja('M'),F:loja('F')},inventarioCompactado};
}
async function lerXlsx(file){
  try {
    const {stdout}=await promisify(execFile)('python3',[path.join(__dirname,'rotor-xlsx.py'),file],{
      encoding:'utf8',maxBuffer:72_000_000,timeout:50000,windowsHide:true,
    });
    return JSON.parse(stdout);
  }catch{throw new Error('Não foi possível validar o formato ou o tamanho da exportação XLSX.');}
}
function emCatalogo(page,marca){
  const u=new URL(page.url()), c=new URL(CATALOGO);
  return u.origin===c.origin&&u.pathname===c.pathname&&u.searchParams.get('aba')==='catalogo'&&u.searchParams.get('marca')===marca;
}
async function exportar(page,marca,lerPlanilha){
  let etapa='abrir o Catálogo';
  try{
  await page.goto(CATALOGO+marca,{waitUntil:'domcontentloaded',timeout:40000});
  if(!emCatalogo(page,marca))throw new Error('Origem do Catálogo inesperada.');
  const seletor=page.getByRole('button',{name:marca==='minas'?/Loja 3.*Minas Club/:/Loja 4.*Farma Club/});
  await seletor.waitFor({state:'visible',timeout:12000});
  if(await seletor.getAttribute('aria-pressed')!=='true')throw new Error('Loja selecionada não foi confirmada.');
  // Nenhum filtro aplicado; deve ser a lista integral na primeira página.
  etapa='localizar a contagem integral';
  const count=page.getByText(PAGE_COUNT);
  await count.waitFor({state:'visible',timeout:25000});
  const esperado=countText(await count.textContent());
  etapa='localizar a exportação oficial';
  const downloadButton=page.getByRole('button',{name:/Exportar planilha/i});
  await downloadButton.waitFor({state:'visible',timeout:10000});
  if(!emCatalogo(page,marca))throw new Error('Sessão ou rota do Catálogo mudou.');
  etapa='aguardar a exportação oficial';
  const [download]=await Promise.all([page.waitForEvent('download',{timeout:50000}),downloadButton.click({timeout:10000})]);
  try{
    etapa='validar a origem e o tipo de XLSX';
    const url=download.url(), u=new URL(url);
    const dataXlsx=/^data:application\/(?:vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|octet-stream);base64,/i.test(url);
    if((u.origin!==new URL(CATALOGO).origin&&!dataXlsx)||!(/\.xlsx$/i).test(download.suggestedFilename()))
      throw new Error('Origem ou tipo da exportação inesperado.');
    etapa='reconferir o catálogo após a exportação';
    if(!emCatalogo(page,marca)||countText(await count.textContent({timeout:5000}))!==esperado)
      throw new Error('A contagem do Catálogo mudou durante a exportação.');
    etapa='ler o arquivo XLSX';
    const linhas=await lerPlanilha(await download.path());
    etapa='conciliar as linhas, EANs e estoques ('+(linhas.length-1)+' exportadas / '+esperado+' esperadas)';
    if(linhas.length!==esperado+1)throw new Error('Quantidade exportada não confere.');
    return {grid:linhas,contagem:esperado};
  }finally{await download.delete().catch(()=>{});}
  }catch(err){throw Object.assign(new Error('Etapa de estoque não confirmada.'),{rotorEtapa:etapa});}
}
async function lerRotor(page,dia,{lerPlanilha=lerXlsx,now=()=>new Date()}={}){
  const coletadoEm=now().toISOString();
  const farma=await exportar(page,'farma',lerPlanilha);
  const minas=await exportar(page,'minas',lerPlanilha);
  return preparar(farma.grid,farma.contagem,dia,coletadoEm,minas);
}
async function enviarRotor({token,snapshot,request=fetch}){
  if(!keyOk(token))throw new Error('Configure a chave dedicada do App7 para o Rotor.');
  const body=JSON.stringify(snapshot);
  if(Buffer.byteLength(body,'utf8')>MAX_BODY)throw new Error('Resumo do Rotor excedeu o tamanho seguro.');
  const r=await request(DESTINO,{method:'POST',redirect:'error',headers:{'content-type':'application/json',authorization:'Bearer '+token},body,signal:AbortSignal.timeout(25000)});
  if(!r.ok)throw new Error('O App7 não confirmou o Rotor (HTTP '+r.status+').');
  const j=await r.json();
  if(j.ok!==true||j.dia!==snapshot.dia||j.coletadoEm!==snapshot.coletadoEm||typeof j.gravado!=='boolean')throw new Error('Confirmação inválida do Rotor.');
  return j;
}
module.exports={countText,preparar,lerRotor,enviarRotor};
