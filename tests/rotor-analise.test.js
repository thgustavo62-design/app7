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

/* ---------- venda real da loja (fechamentos diários) ---------- */
const { vincular } = require('../lib/rotor-analise');
const dias = n => Array.from({ length: n }, (_, i) => '2026-12-' + String(i + 1).padStart(2, '0'));
const vendasDe = (n, produtos) => ({ dias: dias(n), totalCentavos: produtos.reduce((t, p) => t + p.centavos, 0), produtos });
const venda = (codigo, nome, unidades, centavos) => ({ codigo, nome, unidades, centavos, dias: 1 });
const prods = () => [
  venda('1000000000001', 'SHAMPOO CAMPEAO 400ML', 50, 100000),            /* casa pelo código de barras */
  venda('01000000000002', 'SABONETE LIDER', 30, 15000),                   /* código com zero à esquerda: casa igual */
  venda('ZZ-77', 'esmalte  encalhado', 2, 2400),                           /* código desconhecido, mas a descrição bate (sem acento e com espaços) */
  venda('9999', 'PRODUTO FANTASMA', 10, 5000)                              /* não existe no estoque */
];

test('casamento: por código de barras (sem zeros à esquerda), depois por descrição única; o que não casa é listado', () => {
  const todos = [{ ean: '1000000000001', nome: 'SHAMPOO CAMPEAO 400ML' }, { ean: '1000000000002', nome: 'SABONETE LIDER 90G' }, { ean: '1000000000004', nome: 'ESMALTE ENCALHADO' }];
  const m = vincular(todos, { produtos: prods() });
  assert.deepEqual([m.porCodigo, m.porDescricao, m.nao.length], [2, 1, 1]); assert.equal(m.nao[0].codigo, '9999');
  assert.equal(m.centCasado, 117400); assert.equal(m.centTotal, 122400);
  const dup = vincular([{ ean: '1', nome: 'IGUAL' }, { ean: '2', nome: 'IGUAL' }], { produtos: [venda('X', 'IGUAL', 1, 100)] });
  assert.equal(dup.casados.size, 0, 'descrição repetida no estoque é ambígua: não casa por chute');
  const eanDup = vincular([{ ean: '0007', nome: 'A' }, { ean: '7', nome: 'B' }], { produtos: [venda('7', 'C', 1, 100)] });
  assert.equal(eanDup.casados.size, 0, 'dois itens com o mesmo código (sem zeros): ambíguo');
});

test('venda da loja com base (10 dias): giro e cobertura reais, curva da loja, ruptura real e o parado que vendeu deixa de ser parado', () => {
  const a = analisar(rows(), 'M', vendasDe(10, prods())), lr = a.lojaReal, por = Object.fromEntries(a._itens.map(i => [i.ean, i]));
  assert.equal(lr.ativo, true); assert.equal(lr.usaLoja, true); assert.equal(lr.dias, 10); assert.equal(lr.confianca, 'media');
  assert.ok(Math.abs(lr.casamento.valorCasadoPct - 117400 / 122400) < 1e-9); assert.equal(lr.casamento.naoCasou, 1);
  assert.equal(por['1000000000001'].giroLoja, 5); assert.equal(por['1000000000001'].cobLoja, 4, 'saldo 20 contra 5 por dia nesta loja = 4 dias'); assert.equal(por['1000000000001'].abcLoja, 'A');
  assert.equal(por['1000000000002'].giroLoja, 3); assert.equal(por['1000000000002'].cobLoja, 1); assert.equal(por['1000000000002'].abcLoja, 'B');
  assert.equal(por['1000000000004'].status, 'ok', 'o esmalte tinha 0 venda de rede, mas vendeu nesta loja: não é parado');
  assert.equal(a.totais.parados, 0); assert.equal(a.totais.capitalParado, 0, 'o capital parado é recalculado com a venda da loja');
  assert.equal(por['1000000000002'].status, 'ruptura'); assert.ok(lr.rupturaReal.some(x => x.nome.includes('SABONETE')) && lr.rupturaReal.every(x => ['A', 'B'].includes(x.abc)));
  assert.equal(lr.topVendidos[0].nome, 'SHAMPOO CAMPEAO 400ML'); assert.equal(lr.topVendidos[0].reais, 1000);
  assert.deepEqual(lr.naoCasados, [{ codigo: '9999', nome: 'PRODUTO FANTASMA', reais: 50 }]);
  assert.ok(Math.abs(lr.margemReal - 591 / 1174) < 1e-9, 'margem real = (receita − unidades × último custo) ÷ receita, só do que tem custo'); assert.equal(lr.gmroi, null, 'GMROI só com 14 dias ou mais');
  assert.ok(a.leituras.some(l => /Margem bruta real/.test(l)));
  const p = pool(a, prior).find(x => x.ean === '1000000000001'); assert.deepEqual([p.giroLoja, p.cobLoja, p.abcLoja], [5, 4, 'A']);
});

test('GMROI estimado só com 14 dias ou mais; poucos dias mostram a venda mas não mudam status; casamento baixo desliga tudo', () => {
  const g = analisar(rows(), 'M', vendasDe(24, prods())).lojaReal;
  assert.ok(Math.abs(g.gmroi - (591 * 365 / 24) / 407.5) < 1e-6, 'margem anualizada ÷ capital do que vendeu e tem saldo'); assert.equal(g.confianca, 'boa');
  const curto = analisar(rows(), 'M', vendasDe(3, prods())), por = Object.fromEntries(curto._itens.map(i => [i.ean, i]));
  assert.equal(curto.lojaReal.ativo, true); assert.equal(curto.lojaReal.usaLoja, false); assert.equal(curto.lojaReal.confianca, 'baixa');
  assert.equal(por['1000000000004'].status, 'parado', 'com 3 dias de venda, o parado da rede não é desfeito'); assert.equal(por['1000000000001'].giroLoja, 50 / 3);
  const baixo = analisar(rows(), 'M', vendasDe(10, [venda('9999', 'FANTASMA', 10, 90000), venda('1000000000001', 'SHAMPOO CAMPEAO 400ML', 1, 2000)]));
  assert.equal(baixo.lojaReal.ativo, false); assert.equal(baixo.lojaReal.motivo, 'casamento-baixo'); assert.equal(baixo.lojaReal.naoCasados[0].codigo, '9999');
  assert.ok(baixo._itens.every(i => i.giroLoja === undefined), 'sem casamento suficiente nenhum item recebe giro da loja');
  assert.deepEqual(analisar(rows(), 'M', { dias: [], produtos: [] }).lojaReal, { ativo: false, usaLoja: false, dias: 0, motivo: 'sem-fechamentos' });
  assert.equal(analisar(rows(), 'M').lojaReal.motivo, 'sem-fechamentos', 'sem vendas coletadas a análise é a de antes');
});

test('cada loja casa com a própria venda: a venda da Minas nunca vira giro da Farma e Farma', () => {
  const m = analisar(rows(), 'M', vendasDe(10, prods())), f = analisar(rows(), 'F', vendasDe(10, [venda('1000000000010', 'SO NA OUTRA LOJA', 20, 18000)]));
  assert.equal(f._itens.find(i => i.ean === '1000000000010').giroLoja, 2);
  assert.ok(f._itens.filter(i => i.ean !== '1000000000010').every(i => i.giroLoja === undefined));
  assert.equal(m._itens.find(i => i.ean === '1000000000010'), undefined, 'o item sem saldo na Minas não existe na análise dela');
});

test('vendasDosItens: venda diária de cada item de campanha, por código ou descrição única; ambíguo e sem par ficam de fora', () => {
  const { vendasDosItens } = require('../lib/rotor-analise');
  const res = { dias: ['2026-12-01', '2026-12-02'], linhas: [
    { dia: '2026-12-01', codigo: '0123', nome: 'FRALDA PAMPERS M', unidades: 2, centavos: 8000 }, { dia: '2026-12-02', codigo: '123', nome: 'FRALDA PAMPERS M', unidades: 1, centavos: 4000 },
    { dia: '2026-12-01', codigo: '55', nome: 'Sabonete Líder', unidades: 3, centavos: 900 },
    { dia: '2026-12-01', codigo: '70', nome: 'IGUAL', unidades: 1, centavos: 100 }, { dia: '2026-12-01', codigo: '71', nome: 'IGUAL', unidades: 1, centavos: 100 }] };
  const r = vendasDosItens(res, [{ b: '123', d: 'x' }, { b: '9999', d: 'SABONETE LIDER' }, { b: '8888', d: 'IGUAL' }, { b: '7777', d: 'NÃO EXISTE' }]);
  assert.deepEqual(r.dias, res.dias); assert.deepEqual(r.itens['123'].d, { '2026-12-01': [2, 80], '2026-12-02': [1, 40] }); assert.equal(r.itens['123'].via, 'codigo');
  assert.equal(r.itens['9999'].via, 'descricao'); assert.deepEqual(r.itens['9999'].d, { '2026-12-01': [3, 9] });
  assert.deepEqual(r.semPar.sort(), ['7777', '8888'], 'descrição repetida é ambígua; o que não existe fica sem par');
  assert.deepEqual(vendasDosItens(null, [{ b: '1', d: 'a' }]), { dias: [], itens: {}, semPar: ['1'] });
});
