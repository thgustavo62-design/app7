'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {selecionar, agrupar} = require('../public/assets/js/painel-vendas');
const {fechamento} = require('../public/assets/js/inteligencia-ui');
const snap = (dia, loja, totalCentavos, compras, capturadoEm) => ({dia, loja, totalCentavos, compras, capturadoEm});
const segunda = snap('2026-12-07',3,1001,2,'2026-12-08T01:00:00.000Z');
const domingo = snap('2026-12-13',3,205,1,'2026-12-14T01:59:59.000Z');

test('semana começa na segunda e termina no domingo; 22h São Paulo e loja corretas', () => {
  const outro = {...segunda, loja:4, totalCentavos:40000};
  const cedo = snap('2026-12-08',3,79,1,'2026-12-09T00:59:59.000Z');
  const semana = selecionar([outro, segunda, cedo, domingo], 'M', 'semana', '2026-12-13');
  assert.equal(semana.length,7);
  assert.deepEqual(semana[0], {dia:segunda.dia, resumo:segunda});
  assert.deepEqual(semana[1], {dia:cedo.dia, resumo:null});
  assert.deepEqual(semana[6], {dia:domingo.dia, resumo:domingo});
  assert.deepEqual(selecionar([outro, segunda], 'F', 'dia', segunda.dia)[0].resumo,outro);
  assert.deepEqual(selecionar([], 'M', 'dia', '2026-02-30'),[]);
});

test('agrega centavos até o ticket, agrupa códigos e mantém taxa e avulso fora dos produtos', () => {
  const p = (codigo, tipo, centavos, unidades = 1) => ({codigo,tipo,nome:'Nome igual',centavos,unidades});
  const c = (centavos, unidades) => ({nome:'Sem categoria',centavos,unidades});
  const dias = [
    {dia:segunda.dia,resumo:segunda,detalhe:{produtos:[p('123','produto',701),p('00123','produto',100),p('50','taxa',200)],categorias:[c(1001,3)]}},
    {dia:domingo.dia,resumo:domingo,detalhe:{produtos:[p('123','produto',102),p('60','avulso',103)],categorias:[c(205,2)]}},
  ];
  const d = agrupar(dias);
  assert.equal(d.confirmados,2);
  assert.equal(d.totalCentavos,1206);
  assert.equal(d.ticketCentavos,402);
  assert.deepEqual(d.produtos.map(({codigo,centavos,unidades}) => [codigo,centavos,unidades]), [['123',803,2],['00123',100,1]]);
  assert.deepEqual(d.categorias,[c(1206,5)]);
});

test('interface não converte falta de coleta em zero e distingue detalhe indisponível', () => {
  const c = {name:'Minas Farma'};
  const vazio = agrupar(selecionar([], 'M','semana',segunda.dia));
  assert.match(fechamento(c,vazio),/Falta de coleta não significa venda zero/);
  assert.doesNotMatch(fechamento(c,vazio),/kpis/);
  const parcial = agrupar(selecionar([segunda,domingo], 'M','semana',segunda.dia));
  assert.match(fechamento(c,parcial),/Semana parcial.*2 de 7 dias confirmados/);
  assert.match(fechamento(c,parcial),/Detalhes disponíveis para 0 de 2 dias confirmados/);
  const diaZero = agrupar(selecionar([{...segunda, totalCentavos:0, compras:0}], 'M','dia',segunda.dia));
  assert.match(fechamento(c,diaZero),/kpis/);
  assert.equal(diaZero.ticketCentavos,null);
});

test('consulta detalhes autenticados da loja e período sem aproveitar retorno de outra loja', async t => {
  const {periodos, periodo} = require('../public/assets/js/painel-vendas');
  t.mock.method(globalThis,'fetch',async (url, opts) => {
    assert.equal(opts.credentials,'same-origin');
    let dados;
    if (url === '/api/coletavendas') dados = [segunda, domingo, {...segunda,loja:4}];
    else {
      assert.equal(new URL(url,'https://app.invalid').searchParams.get('loja'),'3');
      dados = url.includes(segunda.dia) ? [{...segunda,produtos:[],categorias:[]}] : [{...domingo,loja:4,produtos:[],categorias:[]}];
    }
    return {ok:true,json:async()=>({hoje:'2026-12-14',lojas:{3:'Minas Farma'},dados})};
  });
  assert.equal((await periodos('M')).permitida,true);
  assert.equal((await periodos('F')).permitida,false);
  const d = await periodo('M','semana','2026-12-07');
  assert.equal(d.confirmados,2);
  assert.equal(d.detalhados,1);
  assert.equal(d.totalCentavos,1206);
});
