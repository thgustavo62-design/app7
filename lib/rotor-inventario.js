'use strict';
const {gunzipSync}=require('node:zlib');
const MAX_EXPAND=18_000_000, MAX_BASE64=1_880_000, PAGE_SIZE=50;
const number=(x,min,max)=>x===null||(typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max);
const txt=(x,n)=>typeof x==='string'&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
function unpack(comprimido,linhas){
  if(typeof comprimido!=='string'||comprimido.length>MAX_BASE64||comprimido.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(comprimido))return null;
  try{
    const rows=JSON.parse(gunzipSync(Buffer.from(comprimido,'base64'),{maxOutputLength:MAX_EXPAND}).toString('utf8'));
    if(!Array.isArray(rows)||rows.length!==linhas)return null;
    if(!rows.every(r=>Array.isArray(r)&&r.length===9&&txt(r[0],40)&&txt(r[1],320)&&txt(r[2],120)&&
      number(r[3],-1e7,1e7)&&number(r[4],-1e7,1e7)&&number(r[5],0,1e7)&&r.slice(6).every(v=>number(v,0,1e7))))return null;
    return rows;
  }catch{return null;}
}
const norm=s=>String(s??'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
function options(query={}){
  const page=Number(query.pagina??1);
  if(!Number.isSafeInteger(page)||page<1||page>2000)throw Object.assign(new Error('Página inválida.'),{status:400,expose:true});
  const saldo=query.saldo??'com';
  if(!['todos','com','sem','negativo','nao-informado','parado'].includes(saldo))throw Object.assign(new Error('Filtro de estoque inválido.'),{status:400,expose:true});
  return {page,offset:(page-1)*PAGE_SIZE,saldo,busca:norm(String(query.q??'').slice(0,100)),limit:PAGE_SIZE};
}
const idx=loja=>loja==='M'?3:4;
const usaveis=new Set(['M','F']);
function project(row,loja){
  return {ean:row[0],nome:row[1],categoria:row[2],saldo:row[idx(loja)],rede90:row[5],
    precoVenda:row[6],precoPromocao:row[7],custoUltimaEntrada:row[8]};
}
function resposta(row,loja,f,items=[],total=0){
  if(!row)return {loja,disponivel:false,itens:[],total:null,pagina:f.page,porPagina:f.limit};
  return {loja,disponivel:true,coletadoEm:new Date(row.coletado_em??row.coletadoEm).toISOString(),
    linhas:row.linhas,itens:items,total:Number(total),pagina:f.page,porPagina:f.limit};
}
function filtrar(rows,loja,f){
  if(!usaveis.has(loja))throw new Error('Loja inválida.');
  const matched=rows.filter(r=>{
    const n=r[idx(loja)];
    return (f.saldo==='todos'||(f.saldo==='com'&&n>0)||(f.saldo==='sem'&&n===0)||(f.saldo==='negativo'&&n<0)||
      (f.saldo==='nao-informado'&&n===null)||(f.saldo==='parado'&&n>0&&r[5]===0)) &&
      (!f.busca || norm(r[0]+' '+r[1]+' '+r[2]).includes(f.busca));
  });
  return {itens:matched.slice(f.offset,f.offset+f.limit).map(r=>project(r,loja)),total:matched.length};
}
module.exports={unpack,options,project,filtrar,resposta,idx};
