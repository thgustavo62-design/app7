'use strict';
const {createHash,createPublicKey,sign,verify}=require('node:crypto');
const LIMITE=120000;
const B64='base64url';
function mensagem({acao='',dia='',instante,body}){
  const hash=createHash('sha256').update(JSON.stringify(body)).digest('hex');
  return Buffer.from(['app7-coleta-v1','app7-eight.vercel.app','POST','/api/coletavendas',acao,dia,instante,hash].join('\n'));
}
function alvo(q={}){
  const {acao='',dia=''}=q;
  if(Object.keys(q).some(k=>k!=='acao'&&k!=='dia'))return null;
  if(acao==='redeploy'||acao==='recibo')return /^\d{4}-\d{2}-\d{2}$/.test(dia)?{acao,dia}:null;
  return ['', 'rotor','sonda'].includes(acao)&&!dia?{acao,dia}:null;
}
function autorizado({publica,cabecalho,body,q,now=Date.now()}){
  if(typeof publica!=='string'||!/^[A-Za-z0-9_-]{59}$/.test(publica)||typeof cabecalho!=='string')return false;
  const m=/^v1\.(\d{13})\.([A-Za-z0-9_-]{86})$/.exec(cabecalho), a=alvo(q);
  if(!m||!a||!Number.isFinite(Number(now))||Math.abs(Number(now)-Number(m[1]))>LIMITE)return false;
  try {
    const key=createPublicKey({key:Buffer.from(publica,B64),type:'spki',format:'der'});
    return key.asymmetricKeyType==='ed25519'&&verify(null,mensagem({...a,body,instante:m[1]}),key,Buffer.from(m[2],B64));
  }catch{return false;}
}
function cliente(privada,fetcher=fetch,now=Date.now){
  if(privada.asymmetricKeyType!=='ed25519')throw new TypeError('Use chave Ed25519.');
  return (url,options)=>{
    const u=new URL(url), q=Object.fromEntries(u.searchParams), a=alvo(q);
    if(u.origin!=='https://app7-eight.vercel.app'||u.pathname!=='/api/coletavendas'||u.username||u.password||u.hash||
       u.searchParams.size!==Object.keys(q).length||options.method!=='POST'||!a)throw new Error('Destino não autorizado.');
    const instante=String(now()), body=JSON.parse(options.body??'{}');
    const headers=new Headers(options.headers); headers.delete('authorization');
    headers.set('x-app7-coleta-assinatura','v1.'+instante+'.'+sign(null,mensagem({...a,body,instante}),privada).toString(B64));
    return fetcher(u.href,{...options,headers,redirect:'error'});
  };
}
module.exports={autorizado,cliente};
