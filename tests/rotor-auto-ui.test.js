'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {mount,consultar,vencida} = require('../public/assets/js/rotor-promocoes');
const exemplo = {
  coletadoEm:'2026-01-01T03:00:00.000Z', origem:'Extra Farma', linhas:2,
  dados:{prior:[],categorias:[],faltaCadastro:1,semVendaMedida:1,ambiguos:0}
};
const resp = x => ({ok:true,json:async()=>x});

test('somente consulta a loja ativa e falha se o backend responder com outra loja',async t => {
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'/api/promo?acao=rotor&loja=M');
    assert.deepEqual(options,{headers:{'X-N7':'1'},credentials:'same-origin',cache:'no-store'});
    return resp({loja:'F',snapshot:exemplo});
  });
  await assert.rejects(consultar('M'),/outra loja/);
  await assert.rejects(consultar('Campo Forte'),/Loja inválida/);
});

test('validade de 36 horas e distinção entre sem coleta e erro de leitura',async t => {
  const timestamp = Date.parse(exemplo.coletadoEm);
  assert.equal(vencida(exemplo.coletadoEm,timestamp+36*3600000),false);
  assert.equal(vencida(exemplo.coletadoEm,timestamp+36*3600000+1),true);
  let result=resp({loja:'F',snapshot:exemplo});
  t.mock.method(globalThis,'fetch',async()=>result);
  assert.deepEqual(await consultar('F'),exemplo);
  result=resp({loja:'F',snapshot:null});
  assert.equal(await consultar('F'),null);
  result={ok:false,status:503};
  await assert.rejects(consultar('F'),/503/);
});

test('montagem automática sem planilha, com estados vazios, antigos e erro',async t=>{
  const elementos={
    '[data-rotor-status]':{},
    '[data-rotor-refresh]':{},
    '[data-rotor-body]':{querySelector:()=>({})}
  };
  const host={isConnected:true,querySelector:s=>elementos[s]};
  let snapshot=null, falha=false;
  t.mock.method(globalThis,'fetch',async()=>falha ? {ok:false,status:500} : resp({loja:'M',snapshot}));
  mount(host,'M',{banner:()=>''});
  await new Promise(resolve=>setImmediate(resolve));
  assert.doesNotMatch(host.innerHTML,/type="file"|Exportar planilha/);
  assert.match(elementos['[data-rotor-status]'].textContent,/Ainda não há coleta/);
  snapshot=exemplo;
  await elementos['[data-rotor-refresh]'].onclick();
  assert.match(elementos['[data-rotor-body]'].innerHTML,/Coleta desatualizada/);
  falha=true;
  await elementos['[data-rotor-refresh]'].onclick();
  assert.match(elementos['[data-rotor-status]'].textContent,/Não consegui ler/);
  assert.doesNotMatch(elementos['[data-rotor-body]'].innerHTML,/Coleta desatualizada/);
});


test('separa estoque a revisar, sem recomendar medicamento ou preço',()=>{
  const {rotor}=require('../public/assets/js/rotor-promocoes');
  const item={ean:'1234567890123',nome:'Fralda descartável infantil',categoria:'',ms:'',tarja:'',controle:'',receita:'',rede:0,M:8,F:0,preco:10};
  const med={...item,ean:'1234567890124',nome:'Shampoo infantil 20 mg',M:5};
  const registrado={...item,ean:'1234567890125',ms:'12345678',M:4};
  const r=rotor([item,med,registrado],'M');
  assert.equal(r.comSaldo,3);
  assert.deepEqual(r.prior,[]);
  assert.deepEqual(r.revisao,[{ean:item.ean,nome:item.nome,categoria:'Higiene',saldo:8,rede:0}]);
  assert.equal(rotor([item,med,registrado],'F').revisao.length,0);
});

test('liga os filtros ao saldo por loja sem estimar vendas da filial',()=>{
  const {rotor,modoDados}=require('../public/assets/js/rotor-promocoes');
  const item={ean:'1234567890123',nome:'Fralda descartável infantil',categoria:'',ms:'',tarja:'',controle:'',receita:'',rede:24,M:8,F:2};
  const m=rotor([item],'M'), f=rotor([item],'F');
  assert.equal(modoDados(m,'atrair').linhas[0].saldo,8);
  assert.equal(modoDados(m,'atrair').linhas[0].rede,24);
  assert.equal(modoDados(m,'atrair').linhas[0].conferir,true);
  assert.equal(modoDados(f,'ruptura').linhas[0].saldo,2);
  assert.equal(modoDados(f,'atrair').total,0);
  assert.equal(modoDados({prior:[]},'atrair').total,null);
  assert.equal(modoDados({prior:[],revisao:[item],totalRevisao:1},'queima').linhas[0].conferir,true);
});
