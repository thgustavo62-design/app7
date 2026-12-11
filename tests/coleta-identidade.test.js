'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {generateKeyPairSync}=require('node:crypto');
const {autorizado,cliente}=require('../lib/coleta-identidade');
const instante=1796995800000;
test('identidade da nuvem assina destino e corpo, não encaminha a chave antiga',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const publica=publicKey.export({type:'spki',format:'der'}).toString('base64url');
 const body={loja:3,dia:'2026-12-10'}, opts={method:'POST',headers:{authorization:'Bearer ignorar'},body:JSON.stringify(body)};
 const url='https://app7-eight.vercel.app/api/coletavendas';
 const enviar=cliente(privateKey,(target,req)=>({target,req}),()=>instante);
 const req=(await enviar(url,opts)).req;
 const cabecalho=req.headers.get('x-app7-coleta-assinatura');
 assert.equal(req.headers.get('authorization'),null);
 assert.equal(req.redirect,'error');
 const p={publica,cabecalho,body,q:{},now:new Date(instante)};
 assert.equal(autorizado(p),true);
 assert.equal(autorizado({...p,body:{...body,loja:4}}),false);
 assert.equal(autorizado({...p,q:{acao:'redeploy',dia:body.dia}}),false);
 assert.equal(autorizado({...p,now:instante+120001}),false);
 assert.equal(autorizado({...p,now:instante-120001}),false);
 assert.equal(autorizado({...p,publica:''}),false);
 assert.equal(autorizado({...p,cabecalho:'v1.invalido'}),false);
 assert.throws(()=>enviar('https://example.com/api/coletavendas',opts),/Destino não autorizado/);
 assert.throws(()=>enviar(url+'?acao=sonda&acao=sonda',opts),/Destino não autorizado/);
});
test('credenciais do coletor: arquivo, variável secreta com a chave ou chave antiga; sem nenhuma diz qual falta e nunca mostra valor',()=>{
 const {credenciais,identidadePem}=require('../scripts/coleta-extra/fechamento-cloud');
 const {privateKey}=generateKeyPairSync('ed25519'), pem=privateKey.export({type:'pkcs8',format:'pem'}).toString(), antiga='a'.repeat(43);
 const v=credenciais({APP7_COLETOR_IDENTIDADE_PEM:pem});
 assert.deepEqual([v.via,v.identidade,typeof v.request],['variavel',true,'function']);
 assert.throws(()=>v.request('https://example.com/api/coletavendas',{method:'POST',body:'{}'}),/Destino não autorizado/,'a variável vira o cliente assinado, que só fala com o App7');
 assert.equal(credenciais({APP7_COLETOR_IDENTIDADE_PEM:pem.trim().replace(/\n/g,'\\n')}).via,'variavel','PEM em uma linha, com \\n escrito');
 assert.equal(credenciais({VENDAS_COLETOR_TOKEN:antiga}).via,'chave-antiga');
 assert.equal(credenciais({VENDAS_COLETOR_TOKEN:antiga,APP7_COLETOR_IDENTIDADE_PEM:pem}).via,'variavel','a identidade tem prioridade sobre a chave antiga');
 assert.equal(credenciais({},{obrigatoria:false}).via,'nenhuma');
 /* sem nenhuma: a mensagem diz as duas que faltam, sem valor */
 const e1=(()=>{try{credenciais({});}catch(e){return e.message;}})();
 assert.match(e1,/^Configuração: faltam as duas credenciais/); assert.match(e1,/APP7_COLETOR_IDENTIDADE_ARQUIVO ou APP7_COLETOR_IDENTIDADE_PEM/); assert.match(e1,/falta a chave antiga \(VENDAS_COLETOR_TOKEN\)/);
 const e2=(()=>{try{credenciais({VENDAS_COLETOR_TOKEN:'segredo-curto'});}catch(e){return e.message;}})();
 assert.match(e2,/chave antiga VENDAS_COLETOR_TOKEN está inválida/); assert.ok(!e2.includes('segredo-curto'),'o valor nunca aparece');
 /* chave inválida: erro claro, sem o conteúdo */
 const e3=(()=>{try{identidadePem('-----BEGIN PRIVATE KEY-----\nlixo\n-----END PRIVATE KEY-----');}catch(e){return e.message;}})();
 assert.match(e3,/não é uma chave privada válida/); assert.ok(!e3.includes('lixo'));
 const rsa=require('node:crypto').generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'}).toString();
 assert.throws(()=>identidadePem(rsa),/precisa ser uma chave Ed25519/);
 /* arquivo que não existe (ambiente recriado): usa a variável se houver; senão explica */
 const inexistente=require('node:path').join(require('node:os').tmpdir(),'n7-sem-identidade-'+Date.now());
 assert.equal(credenciais({APP7_COLETOR_IDENTIDADE_ARQUIVO:inexistente,APP7_COLETOR_IDENTIDADE_PEM:pem}).via,'variavel');
 assert.throws(()=>credenciais({APP7_COLETOR_IDENTIDADE_ARQUIVO:inexistente}),/não existe nesta máquina \(ambiente recriado\?\).*APP7_COLETOR_IDENTIDADE_PEM/);
});
test('credenciais do coletor: arquivo de identidade com permissão 0600',{skip:process.platform==='win32'},()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{credenciais}=require('../scripts/coleta-extra/fechamento-cloud');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'n7-id-')), f=path.join(dir,'identidade.pem');
 fs.writeFileSync(f,generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 assert.equal(credenciais({APP7_COLETOR_IDENTIDADE_ARQUIVO:f}).via,'arquivo');
 fs.chmodSync(f,0o644); assert.throws(()=>credenciais({APP7_COLETOR_IDENTIDADE_ARQUIVO:f}),/Proteja o arquivo de identidade/);
 fs.rmSync(dir,{recursive:true,force:true});
});

test('recibo: ação assinada de leitura devolve só o que ficou gravado (fechamento, quando, estoque), nunca valores; exige dia e assinatura',async t=>{
 const http=require('node:http'), S=require('../lib/coleta-vendas'), R=require('../lib/rotor-cloud'), {handler}=require('../api/coletavendas');
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'), publica=publicKey.export({type:'spki',format:'der'}).toString('base64url');
 const agora=new Date('2026-12-11T01:35:00.000Z'), vendas=new S.Mem(), rotor=new R.Mem();
 /* loja 3 fechada às 22h30 de 10/12; loja 4 capturada às 20h (antes do fechamento); estoque gravado só com a loja M */
 await vendas.salvar({loja:3,dia:'2026-12-10',capturadoEm:'2026-12-11T01:30:00.000Z',totalCentavos:123456,compras:9,linhas:1,unidades:3,categorias:[{nome:'X',unidades:3,centavos:123456}],produtos:[{codigo:'1',nome:'P',tipo:'produto',unidades:3,centavos:123456}]});
 await vendas.salvar({loja:4,dia:'2026-12-10',capturadoEm:'2026-12-10T23:00:00.000Z',totalCentavos:777,compras:1,linhas:1,unidades:1,categorias:[{nome:'Y',unidades:1,centavos:777}],produtos:[{codigo:'2',nome:'Q',tipo:'produto',unidades:1,centavos:777}]});
 rotor.rows.set('2026-12-10',{dia:'2026-12-10',coletadoEm:'2026-12-11T01:31:00.000Z',linhas:5,lojas:{M:{}},inventario:null});
 const server=http.createServer(handler({backend:()=>vendas,rotorBackend:()=>rotor,publicaCloud:()=>publica,token:()=>'t'.repeat(43),now:()=>agora}));
 await new Promise(r=>server.listen(0,'127.0.0.1',r)); t.after(()=>server.close());
 const base='http://127.0.0.1:'+server.address().port, enviar=cliente(privateKey,(url,o)=>fetch(base+new URL(url).pathname+new URL(url).search,o),()=>agora.getTime());
 const pedir=dia=>enviar('https://app7-eight.vercel.app/api/coletavendas?acao=recibo&dia='+dia,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
 const r=await pedir('2026-12-10'), j=await r.json();
 assert.equal(r.status,200);
 assert.deepEqual(j,{ok:true,dia:'2026-12-10',lojas:{3:{fechamento:true,capturadoEm:'2026-12-11T01:30:00.000Z',estoque:true},4:{fechamento:false,capturadoEm:'2026-12-10T23:00:00.000Z',estoque:false}},estoqueColetadoEm:'2026-12-11T01:31:00.000Z'});
 assert.ok(!/123456|777|totalCentavos|compras|produtos/.test(JSON.stringify(j)),'nenhum valor de venda no recibo');
 const vazio=await (await pedir('2026-12-09')).json();
 assert.deepEqual(vazio.lojas,{3:{fechamento:false,capturadoEm:null,estoque:false},4:{fechamento:false,capturadoEm:null,estoque:false}}); assert.equal(vazio.estoqueColetadoEm,null);
 assert.equal((await pedir('2026-13-45')).status,400,'dia impossível: autenticado, mas recusado');
 assert.throws(()=>pedir('amanha'),/Destino não autorizado/,'a assinatura nem sai sem um dia no formato AAAA-MM-DD');
 const semAssinatura=await fetch(base+'/api/coletavendas?acao=recibo&dia=2026-12-10',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
 assert.equal(semAssinatura.status,401);
 assert.equal(vendas.rows.size,2,'o recibo não alterou nada'); assert.equal(rotor.rows.size,1);
});
test('recibo: linhas por loja dizem ok ou FALTANDO, e destacam o que falta',()=>{
 const {linhasDoRecibo}=require('../scripts/coleta-extra/fechamento-cloud');
 const j={dia:'2026-12-10',lojas:{3:{fechamento:true,capturadoEm:'2026-12-11T01:30:00.000Z',estoque:true},4:{fechamento:false,capturadoEm:null,estoque:false}}};
 const r=linhasDoRecibo(j);
 assert.equal(r.linhas.length,2); assert.match(r.linhas[0],/loja 3 \(Minas Farma\): vendas ok .* · estoque ok/); assert.match(r.linhas[1],/loja 4 \(Farma e Farma\): vendas FALTANDO · estoque FALTANDO/);
 assert.deepEqual(r.falta,['vendas da loja 4','estoque da loja 4']);
 assert.deepEqual(linhasDoRecibo(j,{comEstoque:false}).falta,['vendas da loja 4'],'backfill de dia antigo não cobra estoque');
 assert.deepEqual(linhasDoRecibo(j,{comVendas:false}).falta,['estoque da loja 4'],'rodada só de estoque não cobra vendas');
 assert.match(linhasDoRecibo({...j,lojas:{3:j.lojas[3],4:{fechamento:false,capturadoEm:'2026-12-10T23:00:00.000Z',estoque:true}}}).linhas[1],/anterior ao fechamento das 22h/);
});
test('recibo: o script confere pela mesma assinatura e falha quando falta loja ou estoque',async()=>{
 const {conferir,pedirRecibo}=require('../scripts/coleta-extra/fechamento-cloud'), token='k'.repeat(43);
 const resp=lojas=>async(url,o)=>{assert.match(String(url),/\?acao=recibo&dia=2026-12-10$/);assert.equal(o.method,'POST');return {ok:true,json:async()=>({ok:true,dia:'2026-12-10',lojas,estoqueColetadoEm:null})};};
 const ok={3:{fechamento:true,capturadoEm:'x',estoque:true},4:{fechamento:true,capturadoEm:'y',estoque:true}};
 const log=console.log, err=console.error, saidas=[]; console.log=l=>saidas.push(l); console.error=l=>saidas.push('ERRO '+l);
 try{
  assert.deepEqual(await conferir({base:undefined,token,dias:['2026-12-10'],comEstoque:true,request:resp(ok)}),[]);
  const falta=await conferir({base:undefined,token,dias:['2026-12-10'],comEstoque:true,request:resp({...ok,4:{fechamento:true,capturadoEm:'y',estoque:false}})});
  assert.deepEqual(falta,['estoque da loja 4 em 2026-12-10']);
  const semRecibo=await conferir({base:undefined,token,dias:['2026-12-10'],comEstoque:false,request:async()=>({ok:false,status:400})});
  assert.deepEqual(semRecibo,['recibo de 2026-12-10 não obtido']);
 }finally{console.log=log;console.error=err;}
 assert.ok(saidas.some(l=>/Recibo 2026-12-10 · loja 3 \(Minas Farma\): vendas ok/.test(l))&&saidas.some(l=>/^ERRO ATENÇÃO: faltando em 2026-12-10: estoque da loja 4/.test(l)));
 await assert.rejects(pedirRecibo({token,dia:'2026-12-10',request:async()=>({ok:true,json:async()=>({ok:true,dia:'2026-12-09',lojas:{}})})}),/Recibo inválido/);
});
