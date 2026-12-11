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
