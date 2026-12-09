'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validar,Mem}=require('../lib/rotor-cloud');
const data = (t='2026-12-10T01:03:00.000Z')=>{
  const row={ean:'0011223344556',nome:'Sabonete de teste',categoria:'Higiene',M:15,F:3,saldo:15,rede:0,atual:10,piso:8,capital:70,margem:true,recomendacao:'Teste de gôndola.'};
  const report=(r)=>({prior:[r],categorias:[{nome:'Higiene',itens:1,unidades:r.saldo,capital:r.capital,comCusto:1}],faltaCadastro:1,semVendaMedida:1,ambiguos:0});
  return {dia:'2026-12-09',coletadoEm:t,linhas:100,lojas:{M:report(row),F:report({...row,saldo:3})}};
};
const agora=new Date('2026-12-10T01:05:00.000Z');
test('duas lojas, somente após 22h de Brasília e sem aceitar identificadores de cliente',()=>{
  const raw=data();
  let d=validar(raw,agora);
  assert.equal(d.lojas.M.prior[0].saldo,15);
  assert.equal(d.lojas.F.prior[0].saldo,3);
  assert.equal(d.lojas.M.prior[0].F,undefined);
  assert.equal(d.lojas.F.prior[0].M,undefined);
  assert.equal(validar(data('2026-12-10T00:59:00.000Z'),agora),null);
  assert.equal(validar({...raw,lojas:{M:raw.lojas.M}},agora),null);
  raw.lojas.F.prior[0].saldo=15;
  assert.equal(validar(raw,agora),null);
});
test('protege a data no armazenamento; a leitura é por filial',async ()=>{
  const mem=new Mem();
  const a=validar(data(),agora);
  assert.equal(await mem.salvar(a),true);
  assert.equal(await mem.salvar(a),false);
  assert.equal((await mem.ler('F')).dados.prior[0].saldo,3);
  assert.equal((await mem.ler('M')).dados.prior[0].saldo,15);
  assert.equal(await mem.ler('X'),null);
});
test('POST Rotor pede a chave e retorna recibo idempotente sem estoque', async t=>{
  const {handler}=require('../api/coletavendas'), http=require('node:http'), key='r'.repeat(48);
  const mem = new Mem(), server=http.createServer(handler({rotorBackend:()=>mem,token:()=>key,now:()=>agora}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port+'/api/coletavendas?acao=rotor';
  const post=(body,token)=>fetch(url,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post(data(),'invalid')).status,401);
  assert.equal((await post({...data(),lojas:{}},key)).status,400);
  const ok=await (await post(data(),key)).json();
  assert.deepEqual(ok,{ok:true,dia:'2026-12-09',coletadoEm:'2026-12-10T01:03:00.000Z',gravado:true});
  assert.equal((await (await post(data(),key)).json()).gravado,false);
});
