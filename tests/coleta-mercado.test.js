// Mercado com a venda diária da coleta: categorias que sobem e caem (relativo à loja) e o foco, sem cupom a cupom; os agentes leem isso quando não há análise profunda.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../lib/coleta-vendas'), CM = require('../lib/coleta-mercado');
require('../public/assets/js/analysis.js'); require('../public/assets/js/promo.js');
const B = require('../public/assets/js/brain/index.mjs').default;
const { juntar } = (() => { globalThis.window = globalThis; require('../public/assets/js/vendas-ponte.js'); return globalThis.N7VendasBrain; })();

const soma = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
/* 8 semanas completas (segunda 05/10 a domingo 29/11): shampoo e fraldas estáveis, limpeza cai nas 4 últimas, cosmético sobe */
async function loja(opts = {}) {
  const m = new S.Mem(), semanas = opts.semanas || 8;
  for (let w = 0; w < semanas; w++) for (let d = 0; d < 7; d++) {
    const dia = soma('2026-10-05', w * 7 + d), rec = w >= semanas / 2;
    const P = (c, nome, u, ct) => ({ codigo: c, nome, tipo: 'produto', unidades: u, centavos: ct });
    const produtos = [P('1001', 'FRALDA PAMPERS M', 5, 20000), P('1002', 'DETERGENTE YPE 500ML', rec ? 2 : 10, rec ? 800 : 4000), P('1003', 'SHAMPOO ELSEVE 400ML', rec ? 12 : 6, rec ? 24000 : 12000), P('1004', 'DIPIRONA 500MG CPR', 8, 12000)];
    const total = produtos.reduce((t, p) => t + p.centavos, 0), un = produtos.reduce((t, p) => t + p.unidades, 0);
    await m.salvar({ loja: 3, dia, capturadoEm: soma(dia, 1) + 'T01:30:00.000Z', totalCentavos: total, compras: 4, linhas: 4, unidades: un, categorias: [], produtos });
  }
  return m;
}

test('produtosPorSemana soma por segunda-feira só dias fechados e só produto', async () => {
  const m = await loja({ semanas: 2 });
  await m.salvar({ loja: 3, dia: '2026-10-19', capturadoEm: '2026-10-19T18:00:00.000Z', totalCentavos: 100, compras: 1, linhas: 1, unidades: 1, categorias: [], produtos: [{ codigo: '1001', nome: 'FRALDA PAMPERS M', tipo: 'produto', unidades: 1, centavos: 100 }] });   /* parcial: fora */
  const r = await m.produtosPorSemana(3), fralda = r.linhas.filter(l => l.codigo === '1001');
  assert.deepEqual(fralda.map(l => [l.semana, l.unidades, l.centavos]).sort(), [['2026-10-05', 35, 140000], ['2026-10-12', 35, 140000]]);
  assert.equal(r.dias.length, 14); assert.equal((await m.produtosPorSemana(4)).linhas.length, 0, 'outra loja não entra');
});

test('análise da coleta: categoria que cai mais que a loja vira "defender" ou "reanimar"; a que sobe, "acelerar"; confiança e cobertura vêm dos dias fechados', async () => {
  const a = CM.analiseDaColeta(await (await loja()).produtosPorSemana(3));
  assert.equal(a.origem, 'coleta'); assert.equal(a.momento.semanasCompletas, 8); assert.equal(a.momento.confianca, 'alta'); assert.deepEqual([a.cobertura.inicio, a.cobertura.fim, a.cobertura.dias], ['2026-10-05', '2026-11-29', 56]);
  assert.ok(a.foco.reanimar.some(x => x.categoria === 'Limpeza e casa'), 'limpeza caiu 80% e pesa pouco: reanimar'); assert.ok(a.foco.defender.some(x => /fraldas/.test(x.categoria)), 'fralda ficou parada enquanto a loja cresceu: defender'); assert.ok(a.foco.acelerar.some(x => /Cabelo/.test(x.categoria)), 'shampoo dobrou');
  const curta = CM.analiseDaColeta(await (await loja({ semanas: 1 })).produtosPorSemana(3));
  assert.equal(curta.momento.confianca, 'sem base'); assert.deepEqual([curta.foco.defender, curta.foco.acelerar, curta.foco.reanimar], [[], [], []], 'poucas semanas: não conclui nada');
  assert.equal(CM.analiseDaColeta({ dias: [], linhas: [] }), null); assert.equal(CM.analiseDaColeta(null), null);
});

test('os agentes de Mercado leem a análise da coleta e o link leva ao Agente; a análise profunda publicada tem prioridade', async () => {
  const a = CM.analiseDaColeta(await (await loja()).produtosPorSemana(3));
  const clients = [{ key: 'M', name: 'Minas Farma', services: ['varejo', 'promocoes'] }];
  const run = vendas => B.run({ today: '2026-12-01', clients, posts: [], weeks: [], gens: [], vendas, planSource: { source: 'central' } });
  const r = run({ M: a }), cat = (r.byAgent.categorias || []).filter(f => f.marca === 'M'), foco = (r.byAgent.foco || []).filter(f => f.marca === 'M');
  assert.ok(cat.some(f => /Limpeza e casa/.test(f.titulo)), 'achado de categoria da loja'); assert.ok(foco.length === 1 && /Defender Bebê: fraldas/.test(foco[0].detalhe));
  assert.equal(cat[0].link.route, 'promocoes/agente'); assert.equal(foco[0].link.route, 'promocoes/agente');
  assert.equal((r.byAgent.horarios || []).length + (r.byAgent.cesta || []).length + (r.byAgent.fidelizacao || []).length, 0, 'sem cupom a cupom, nada de horário, cesta ou fidelização');
  const prof = { geral: { total: 1 }, foco: { defender: [], acelerar: [], reanimar: [], nota: '' } };
  assert.equal(juntar({ M: prof }, { M: a }).M, prof, 'análise profunda publicada manda'); assert.equal(juntar({}, { M: a }).M, a, 'sem ela, vale a da coleta');
  assert.equal(juntar({ M: { publicadoEm: 'x' } }, { M: a }).M, a, 'publicação sem "geral" não conta como análise');
});
