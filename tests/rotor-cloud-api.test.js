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


test('estoque integral preserva linhas sem EAN, diferencia zero de ausente e só entrega o saldo da loja',async()=>{
  const {gzipSync}=require('node:zlib'), I=require('../lib/rotor-inventario');
  const rows=Array.from({length:100},(_,i)=>['','Produto '+i,'Higiene',i===0?0:10,i===0?null:2,0,14,12,7]);
  const raw={...data(),inventarioCompactado:gzipSync(JSON.stringify(rows)).toString('base64')};
  const rec=validar(raw,agora);
  assert.equal(rec.inventario.length,100);
  const back=new Mem();await back.salvar(rec);
  const f=await back.lerEstoque('F',I.options({saldo:'nao-informado'}));
  assert.equal(f.total,1);
  assert.deepEqual(f.itens[0],{ean:'',nome:'Produto 0',categoria:'Higiene',saldo:null,rede90:0,precoVenda:14,precoPromocao:12,custoUltimaEntrada:7});
  const m=await back.lerEstoque('M',I.options({saldo:'parado',pagina:2}));
  assert.equal(m.total,99);assert.equal(m.itens.length,49);assert.equal(m.itens[0].saldo,10);
  assert.equal(validar({...raw,linhas:101},agora),null);
  assert.equal(validar({...raw,inventarioCompactado:'bmFv'},agora),null);
  assert.equal((await back.ler('M')).dados.inventario,undefined);
});
test('Postgres pagina o inventário por loja e busca por nome sem expor a outra filial',{skip:!process.env.PG_TEST_URL},async t=>{
  const {Pg}=require('../lib/rotor-cloud'), {PgDriver}=require('../lib/pg-driver'), I=require('../lib/rotor-inventario');
  const driver=new PgDriver(process.env.PG_TEST_URL), back=new Pg(driver), dia='2098-09-28';
  t.after(async()=>{await driver.pool.query('DELETE FROM n7.rotor_estoque_dia WHERE dia=$1',[dia]);await driver.pool.end();});
  await back.salvar({dia,coletadoEm:'2098-09-29T01:00:00.000Z',linhas:3,lojas:{M:{},F:{}},inventario:[
    ['123','Loção de teste','Higiene',9,2,0,14,12,7],
    ['','Acessório de teste','Higiene',0,null,1,22,null,null],
    ['999','Item teste','Beleza',-2,4,15,23,null,9]]});
  const m=await back.lerEstoque('M',I.options({saldo:'parado',q:'locao'}));
  assert.equal(m.total,1);assert.equal(m.itens[0].saldo,9);
  const f=await back.lerEstoque('F',I.options({saldo:'nao-informado'}));
  assert.equal(f.total,1);assert.equal(f.itens[0].saldo,null);
  assert.equal((await back.lerEstoque('F',I.options({q:'locao'}))).itens[0].saldo,2);
  assert.equal((await back.ler('M')).dados.inventario,undefined);
});
