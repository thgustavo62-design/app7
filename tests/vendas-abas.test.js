const test = require('node:test');
const assert = require('node:assert/strict');
const { conciliarSemanas } = require('../public/assets/js/painel-vendas');
const state = {
  semana: { tipo: 'semana', inicio: '2026-12-14', marca: 'M' },
  relatorios: { inicio: '2026-12-01', marca: 'M' },
  weeks: [{ tipo: 'semana', inicio: '2026-12-07', marca: 'M', vendas: 10 }],
};
globalThis.N7Store = { get: (key, fallback) => state[key] ?? fallback };
['services', 'analysis', 'ingest', 'relatorio', 'semana', 'relatorios'].forEach(f => require(`../public/assets/js/${f}`));
const A = globalThis.N7Analysis;
const daily = Array.from({ length: 7 }, (_, i) => ({
  loja: 3, dia: `2026-12-${14 + i}`, capturadoEm: `2026-12-${15 + i}T02:00:00Z`,
  totalCentavos: 1764, compras: 2,
}));
const readWeeks = () => conciliarSemanas(state.weeks, daily);
const helpers = {
  clients: () => [{ key: 'M', name: 'Loja de teste', color: '--c1', services: ['varejo'] }],
  readWeeks, posts: () => [], kpi: (_, v) => v, banner: () => '', delta: String, toast: () => {},
};
const view = selectors => ({
  innerHTML: '',
  querySelectorAll: () => [],
  querySelector: s => selectors[s] || null,
});
const sales = A.fmt.brl(123.48);

test('Semana shows collected values only in analysis, charts and export, not its form or storage', async () => {
  const pane = view(Object.fromEntries(['#sem-prev', '#sem-next', '#sem-last'].map(s => [s, {}])));
  N7Semana.render(pane, helpers, 'entrada');
  assert.ok(!pane.innerHTML.includes(sales));
  assert.doesNotMatch(pane.innerHTML, /value="123,48"/);
  pane.querySelector = s => nodes[s] || null;
  const nodes = { '#sem-prev': {}, '#sem-next': {}, '#sem-last': {}, '#sem-pptx': {}, '#sem-daily': {}, '#sem-evo': {} };
  let dailyValues, evolution, exported;
  globalThis.Charts = { bars: (_, o) => { dailyValues = o.series[0].values; }, lines: (_, o) => { evolution = o.series[0].values; } };
  globalThis.N7Lazy = { pptx: async () => {} };
  globalThis.N7Report = { download: async a => { exported = a.clients[0].row.vendas; } };
  N7Semana.render(pane, helpers, 'analise');
  assert.ok(pane.innerHTML.includes(sales));
  assert.deepEqual(dailyValues, Array(7).fill(17.64));
  assert.deepEqual(evolution.slice(-2), [10, 123.48]);
  nodes['#sem-pptx'].onclick();
  await new Promise(setImmediate);
  assert.equal(exported, 123.48);
  assert.equal(state.weeks.length, 1);
  assert.equal(state.weeks[0].vendas, 10);
});

test('Relatórios uses the reconciled week but does not label a partial sum as the entire month', () => {
  const pane = view(Object.fromEntries(['#rel-cli', '#rel-prev', '#rel-next', '#rel-last', '#rel-obs', '#rel-pptx'].map(s => [s, { addEventListener() {} }])));
  N7Relatorios.render(pane, helpers);
  assert.ok(pane.innerHTML.includes(A.fmt.brl(133.48)));
  assert.match(pane.innerHTML, /Vendas: só parte das semanas/);
  assert.equal(state.weeks.length, 1);
});

test('Semana sugere no fechamento as campanhas da Central de Promoções que rodaram na semana (por farmácia, sem rascunho)', () => {
  globalThis.N7PromoBrain = { summaries: () => ({
    M: { name: 'Minas Farma', campanhas: [
      { nome: 'Segunda do Bebê', tipo: 'Corta Preço', inicio: '2026-12-14', fim: '2026-12-14', status: 'publicada' },
      { nome: 'Só rascunho', tipo: 'Corta Preço', inicio: '2026-12-15', fim: '2026-12-15', status: 'rascunho' },
      { nome: 'Outra semana', tipo: 'Corta Preço', inicio: '2026-12-21', fim: '2026-12-22', status: 'aprovada' }] },
    F: { name: 'Farma e Farma', campanhas: [{ nome: 'Limpeza', tipo: 'Limpeza', inicio: '2026-12-10', fim: '2026-12-15', status: 'encerrada' }] } }) };
  const pane = view(Object.fromEntries(['#sem-prev', '#sem-next', '#sem-last'].map(s => [s, {}])));
  N7Semana.render(pane, helpers, 'entrada');
  assert.match(pane.innerHTML, /Na Central de Promoções, nesta semana: Minas Farma: Segunda do Bebê \(14\/12\) · Farma e Farma: Limpeza \(10\/12–15\/12\)/);
  assert.ok(!/Só rascunho|Outra semana/.test(pane.innerHTML.split('Na Central de Promoções, nesta semana')[1].split('</p>')[0]), 'rascunho e campanha de outra semana ficam de fora');
  assert.match(pane.innerHTML, /id="gen-promo-use"/);
  delete globalThis.N7PromoBrain;
  const sem = view(Object.fromEntries(['#sem-prev', '#sem-next', '#sem-last'].map(s => [s, {}]))); N7Semana.render(sem, helpers, 'entrada');
  assert.ok(!sem.innerHTML.includes('Na Central de Promoções, nesta semana'), 'sem campanhas, nenhuma sugestão');
});
