'use strict';
/* Catálogo oficial em modo consulta. Só as sugestões e os agregados seguem para o App7. */
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const path=require('node:path');
const {catalogo,rotor}=require('../../public/assets/js/rotor-promocoes');
const CATALOGO='https://extra-farma-saas.vercel.app/app-web/catalogo?aba=catalogo&marca=farma';
const DESTINO='https://app7-eight.vercel.app/api/coletavendas?acao=rotor';
const MIN_ROWS=1000, MAX_ROWS=100000, MAX_PRIOR=1000, MAX_BODY=1900000;
const PAGE_COUNT=/^\s*([0-9.]+)\s+produtos\s*·\s*página\s+1\s+de\s+\d+\s*(?:·|$)/i;
const keyOk=s=>/^[A-Za-z0-9_-]{43,128}$/.test(s||'');
const countText=s=>{
  const n=Number((PAGE_COUNT.exec(s||'')?.[1]||'').replace(/\./g,''));
  if(!Number.isSafeInteger(n)||n<MIN_ROWS||n>MAX_ROWS)throw new Error('Contagem integral do Catálogo não confirmada.');
  return n;
};
function preparar(grid,contagem,dia,coletadoEm){
  if(!Number.isSafeInteger(contagem)||contagem<MIN_ROWS||contagem>MAX_ROWS||grid.length!==contagem+1)
    throw new Error('Quantidade de linhas exportadas diverge do Catálogo.');
  const rows=catalogo(grid);
  if(rows.length < Math.floor(contagem*.85))throw new Error('Cobertura de EAN insuficiente.');
  const loja=key=>{
    // The inactive store rollup can present blank balances as no stock, but must also contain many positive balances.
    if(rows.filter(x=>x[key]>0).length<100)throw new Error('Cobertura de estoque insuficiente.');
    const all=rotor(rows,key);
    const prior=all.prior.slice(0,MAX_PRIOR).map(({ean,nome,categoria,saldo,rede,atual,piso,capital,margem,recomendacao})=>({
      ean,nome,categoria,saldo,rede,atual,piso,capital,margem,recomendacao,
    }));
    return {...all,prior,totalCandidatos:all.prior.length};
  };
  return {dia,coletadoEm,linhas:contagem,lojas:{M:loja('M'),F:loja('F')}};
}
async function lerXlsx(file){
  try {
    const {stdout}=await promisify(execFile)('python3',[path.join(__dirname,'rotor-xlsx.py'),file],{
      encoding:'utf8',maxBuffer:72_000_000,timeout:50000,windowsHide:true,
    });
    return JSON.parse(stdout);
  }catch{throw new Error('Não foi possível validar o formato ou o tamanho da exportação XLSX.');}
}
function emCatalogo(page){
  const u=new URL(page.url()), c=new URL(CATALOGO);
  return u.origin===c.origin&&u.pathname===c.pathname&&u.searchParams.get('aba')==='catalogo'&&u.searchParams.get('marca')==='farma';
}
async function lerRotor(page,dia,{lerPlanilha=lerXlsx,now=()=>new Date()}={}){
  let etapa='abrir o Catálogo';
  try{
  await page.goto(CATALOGO,{waitUntil:'domcontentloaded',timeout:40000});
  if(!emCatalogo(page))throw new Error('Origem do Catálogo inesperada.');
  // Nenhum filtro aplicado; deve ser a lista integral na primeira página.
  etapa='localizar a contagem integral';
  const count=page.getByText(PAGE_COUNT);
  await count.waitFor({state:'visible',timeout:25000});
  const esperado=countText(await count.textContent());
  etapa='localizar a exportação oficial';
  const downloadButton=page.getByRole('button',{name:/Exportar planilha/i});
  await downloadButton.waitFor({state:'visible',timeout:10000});
  if(!emCatalogo(page))throw new Error('Sessão ou rota do Catálogo mudou.');
  const coletadoEm=now().toISOString();
  etapa='aguardar a exportação oficial';
  const [download]=await Promise.all([page.waitForEvent('download',{timeout:50000}),downloadButton.click({timeout:10000})]);
  try{
    etapa='validar a origem e o tipo de XLSX';
    const url=download.url(), u=new URL(url);
    const dataXlsx=/^data:application\/(?:vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|octet-stream);base64,/i.test(url);
    if((u.origin!==new URL(CATALOGO).origin&&!dataXlsx)||!(/\.xlsx$/i).test(download.suggestedFilename()))
      throw new Error('Origem ou tipo da exportação inesperado.');
    etapa='reconferir o catálogo após a exportação';
    if(!emCatalogo(page)||countText(await count.textContent({timeout:5000}))!==esperado)
      throw new Error('A contagem do Catálogo mudou durante a exportação.');
    etapa='ler o arquivo XLSX';
    const linhas=await lerPlanilha(await download.path());
    etapa='conciliar as linhas, EANs e estoques ('+(linhas.length-1)+' exportadas / '+esperado+' esperadas)';
    return preparar(linhas,esperado,dia,coletadoEm);
  }finally{await download.delete().catch(()=>{});}
  }catch(err){throw Object.assign(new Error('Etapa de estoque não confirmada.'),{rotorEtapa:etapa});}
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
