// Análise do estoque coletado: capital, curva ABC, cobertura mínima, margem e alertas, loja por loja, sem inventar giro por loja.
const test = require('node:test');
const assert = require('node:assert/strict');
const { analisar, pool, resposta } = require('../lib/rotor-analise');

/* linha compacta de 15 colunas: ean, nome, categoria, estoque M, estoque F, vendidos 90d (rede), F preço, F promo, F custo, M preço, M promo, M custo, reserva, F custo médio, M custo médio */
const L = (ean, nome, cat, eM, eF, rede, o = {}) => [ean, nome, cat, eM, eF, rede, o.fp ?? 10, o.fpr ?? 0, o.fc ?? 6, o.mp ?? 10, o.mpr ?? 0, o.mc ?? 6, false, o.fcm ?? 6, o.mcm ?? 6];
const rows = () => [
  L('1000000000001', 'SHAMPOO CAMPEAO 400ML', 'Higiene', 20, 5, 900, { mp: 20, mc: 10 }),          /* A: receita 18000 */
  L('1000000000002', 'SABONETE LIDER 90G', 'Higiene', 3, 40, 450, { mp: 5, mc: 2.5 }),              /* A/B, M com 3 un: cobertura mínima 0,6 dia → ruptura */
  L('1000000000003', 'CREME DE PENTEAR MEDIO', 'Beleza', 50, 10, 60, { mp: 15, mc: 8 }),            /* giro médio */
  L('1000000000004', 'ESMALTE ENCALHADO', 'Beleza', 50, 0, 0, { mp: 12, mc: 4 }),                   /* parado: 50 un × R$ 4 = R$ 200 */
  L('1000000000005', 'MASCARA EXCESSO', 'Beleza', 100, 0, 10, { mp: 30, mc: 10 }),                  /* excesso: 100 un, rede 10/90d = 900 dias */
  L('1000000000006', 'PRODUTO ABAIXO DO CUSTO', 'Conveniência', 10, 0, 30, { mp: 8, mc: 12 }),       /* preço R$ 8 < custo R$ 12 */
  L('1000000000007', 'PRODUTO SEM CUSTO', 'Conveniência', 10, 0, 30, { mp: 8, mc: 0 }),
  L('1000000000008', 'PROMO DO SISTEMA', 'Higiene', 10, 0, 100, { mp: 20, mpr: 15, mc: 9 }),         /* preço em vigor = promoção 15 */
  L('1000000000009', 'SALDO NEGATIVO', 'Higiene', -4, 0, 20),
  L('1000000000010', 'SO NA OUTRA LOJA', 'Higiene', 0, 25, 70, { fp: 9, fc: 5 })                    /* M sem saldo: fora da análise de M */
];
const prior = { prior: [{ ean: '1000000000001' }, { ean: '1000000000003' }, { ean: '1000000000004' }, { ean: '1000000000005' }, { ean: '1000000000002' }] };

test('minas: capital, parado, excesso e o que fica de fora da análise da loja', () => {
  const a = analisar(rows(), 'M'), t = a.totais;
  assert.equal(t.itensComSaldo, 8, 'só itens com saldo positivo na loja: o saldo negativo e o que só existe na outra loja não contam');
  assert.equal(t.negativos, 1);
  assert.equal(t.parados, 1); assert.equal(t.capitalParado, 200);
  assert.equal(t.excesso, 1, 'rede 10 em 90 dias contra 100 un na loja = 900 dias'); assert.equal(t.capitalExcesso, 1000);
  assert.equal(t.semCusto, 1);
  const capital = 20 * 10 + 3 * 2.5 + 50 * 8 + 50 * 4 + 100 * 10 + 10 * 12 + 10 * 9;
  assert.equal(t.capitalCusto, capital);
  assert.equal(t.capitalParadoPct, 200 / capital);
  assert.equal(t.abaixoCusto, 1); assert.equal(a.listas.abaixoCusto[0].ean, '1000000000006');
  assert.ok(!('_itens' in resposta({ coletadoEm: new Date().toISOString(), linhas: 10, rows: rows(), relatorio: prior }, 'M').analise), 'a resposta não leva a lista interna');
});

test('farma e farma usa as próprias colunas de saldo, preço e custo, e nunca as da Minas', () => {
  const f = analisar(rows(), 'F');
  assert.equal(f.totais.itensComSaldo, 4, 'F tem saldo em shampoo, sabonete, creme e no item que só existe nela');
  const so = f.listas.parados; assert.deepEqual(so, [], 'o esmalte encalhado tem saldo zero na F: não é parado dela');
  const m = analisar(rows(), 'M');
  assert.notEqual(f.totais.capitalCusto, m.totais.capitalCusto);
  const item = pool(f, { prior: [{ ean: '1000000000010' }] })[0];
  assert.equal(item.saldo, 25); assert.equal(item.atual, 9); assert.equal(item.custo, 5, 'custo e preço da F, não os da M');
});

test('curva ABC pela receita estimada (venda da rede × preço em vigor), cobertura mínima e ruptura de item A ou B', () => {
  const a = analisar(rows(), 'M'), por = Object.fromEntries(a._itens.map(i => [i.ean, i]));
  assert.equal(por['1000000000001'].abc, 'A'); assert.equal(por['1000000000001'].receita, 18000);
  assert.equal(por['1000000000004'].abc, 'Z', 'sem nenhuma venda em 90 dias: Z');
  assert.equal(por['1000000000002'].cobMin, 1, 'estoque 3 contra 450 em 90 dias = 0,6 dia, arredondado'); assert.equal(por['1000000000002'].status, 'ruptura');
  assert.equal(por['1000000000008'].atual, 15, 'a promoção do sistema é o preço em vigor');
  assert.equal(por['1000000000005'].cobMin, 900);
  const abc = a.abc; assert.equal(abc.A.itens + abc.B.itens + abc.C.itens + abc.Z.itens, 8);
  assert.ok(abc.A.receitaPct > 0.5 && Math.abs(['A', 'B', 'C'].reduce((t, k) => t + (abc[k].receitaPct || 0), 0) - 1) < 1e-9, 'as três classes somam 100% da receita');
  assert.deepEqual(a.listas.ruptura.map(x => x.ean), ['1000000000001', '1000000000002', '1000000000008'], 'ruptura em ordem de receita: o campeão (2 dias), o sabonete e o item em promoção do sistema (9 dias)');
  assert.ok(a.leituras.some(l => /cobertura mínima de 15 dias/.test(l)) && a.leituras.some(l => /abaixo do último custo/.test(l)));
});

test('categorias: capital, parado e margem ponderada por categoria, ordenadas pelo capital', () => {
  const c = analisar(rows(), 'M').categorias;
  assert.deepEqual(c.map(x => x.nome), c.slice().sort((a, b) => b.capital - a.capital).map(x => x.nome));
  const beleza = c.find(x => x.nome === 'Beleza'); assert.equal(beleza.itens, 3); assert.equal(beleza.parado, 200);
  assert.ok(beleza.paradoPct > 0 && beleza.margemPond != null);
});

test('pool: só itens elegíveis pela coleta, com o preço de cada regra acima do piso e terminando em ,90; sem custo não recebe preço', () => {
  const a = analisar(rows(), 'M'), p = pool(a, prior);
  assert.deepEqual(p.map(x => x.ean).sort(), ['1000000000001', '1000000000002', '1000000000003', '1000000000004', '1000000000005'], 'só os que a coleta marcou como elegíveis');
  p.forEach(x => Object.entries(x.sug).forEach(([regra, s]) => {
    if (!s.ok) return;
    assert.ok(s.por >= s.piso - 0.005, `${x.nome}/${regra}: ${s.por} não fura o piso ${s.piso}`); assert.equal(Math.round(s.por * 100) % 100, 90);
    assert.ok(s.por < s.atual && s.desconto >= 0.05 - 1e-9 && s.desconto <= 0.30 + 1e-9);
  }));
  const parado = p.find(x => x.ean === '1000000000004'); assert.equal(parado.status, 'parado'); assert.equal(parado.sug.queima.ok, true);
  assert.equal(pool(a, { prior: [{ ean: '1000000000007' }] })[0].sug.padrao.motivo, 'semCusto');
  assert.deepEqual(pool(a, null), [], 'sem relatório da coleta não há pool');
});

test('resposta: sem coleta fica indisponível; coleta com mais de 36 horas é marcada como desatualizada', () => {
  assert.deepEqual(resposta(null, 'M'), { loja: 'M', disponivel: false });
  const agora = Date.parse('2026-12-10T12:00:00Z');
  assert.equal(resposta({ coletadoEm: '2026-12-10T01:00:00Z', linhas: 10, rows: rows(), relatorio: prior }, 'M', agora).desatualizada, false);
  assert.equal(resposta({ coletadoEm: '2026-12-08T22:00:00Z', linhas: 10, rows: rows(), relatorio: prior }, 'M', agora).desatualizada, true);
  assert.equal(resposta({ coletadoEm: '2026-12-10T01:00:00Z', linhas: 10, rows: [], relatorio: prior }, 'M', agora).analise.totais.itensComSaldo, 0, 'estoque vazio não quebra');
});
