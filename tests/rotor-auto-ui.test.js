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
