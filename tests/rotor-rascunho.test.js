'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const {montar,sugerir}=require('../lib/rotor-rascunho');
const item={ean:'7890000000000',nome:'Sabonete de teste',categoria:'Higiene',saldo:8,rede90:0,precoVenda:40,precoPromocao:30,custoUltimaEntrada:16};
const data='2026-12-10T01:00:00.000Z', agora=Date.parse('2026-12-10T12:00:00Z');
test('sugere desconto real em relação à promoção vigente, preço ,90 e respeita margem',()=>{
  const r=montar('M',{disponivel:true,coletadoEm:data,itens:[item]},'padrao',agora);
  assert.equal(r.estado,'pronto'); const x=r.itens[0];
  assert.equal(x.atual,3000);assert.equal(x.precoVenda,4000);assert.equal(x.precoPromo,3000);
  assert.equal(x.preco%100,90);assert.ok(x.preco<x.atual);assert.ok(x.margemPct>=20);assert.ok(x.preco-x.custo>=300);
});
test('preserva piso de 10% na queima, custos fracionários e descarta preços inseguros',()=>{
  assert.equal(sugerir({...item,categoria:'Medicamentos'},20).motivo,'inconsistente');
  assert.equal(sugerir({...item,custoUltimaEntrada:null},10).motivo,'semCusto');
  assert.equal(sugerir({...item,precoVenda:null,precoPromocao:null},10).motivo,'semPreco');
  assert.equal(sugerir({...item,custoUltimaEntrada:28.005},10).motivo,'semDesconto');
  const r=montar('M',{disponivel:true,coletadoEm:data,itens:[item]},'queima',agora);
  assert.equal(r.margemMin,10);
  assert.equal(sugerir({...item,precoVenda:25,custoUltimaEntrada:15.001},10).custo,1501);
  assert.equal(sugerir({...item,precoVenda:25,custoUltimaEntrada:15.001},10).atual,2500);
});
test('não calcula rascunho sem coleta ou com coleta desatualizada',()=>{
  assert.equal(montar('M',null,'__proto__',agora).estado,'semColeta');
  assert.equal(montar('M',{disponivel:true,coletadoEm:data,itens:[item]},'corta',agora+48*3600000).estado,'desatualizado');
});
test('cruza somente EANs elegíveis no Postgres e projeta estoque por filial',{skip:!process.env.PG_TEST_URL},async t=>{
  const {Pg}=require('../lib/rotor-cloud'), {PgDriver}=require('../lib/pg-driver');
  const driver=new PgDriver(process.env.PG_TEST_URL), back=new Pg(driver), dia='2098-10-22';
  t.after(async()=>{await driver.pool.query('DELETE FROM n7.rotor_estoque_dia WHERE dia=$1',[dia]);await driver.pool.end();});
  await back.salvar({dia,coletadoEm:'2098-10-23T01:00:00.000Z',linhas:2,
    lojas:{M:{prior:[{ean:item.ean}]},F:{prior:[]}},inventario:[
      [item.ean,item.nome,item.categoria,8,4,0,40,30,16],
      ['7890000000001','Medicamento','Medicamentos',20,0,0,100,80,4]
    ]});
  const m=await back.baseRascunho('M');assert.equal(m.itens.length,1);assert.equal(m.itens[0].saldo,8);
  assert.equal(m.itens[0].precoPromocao,30);assert.equal(m.itens[0].saldoF,undefined);
  assert.deepEqual((await back.baseRascunho('F')).itens,[]);
});
