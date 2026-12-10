// Cérebro sobre as promoções: um achado por farmácia, sem misturar lojas, com confiança, cadência e sinapses.
const test = require('node:test');
const assert = require('node:assert/strict');
require('../public/assets/js/analysis.js'); require('../public/assets/js/promo.js');
const B = require('../public/assets/js/brain/index.mjs').default;

const TODAY = '2026-11-18';                                   /* quarta-feira */
const clients = [
  { key: 'M', name: 'Minas Farma', services: ['redes', 'trafego', 'varejo', 'promocoes'] }, { key: 'F', name: 'Farma e Farma', services: ['redes', 'trafego', 'varejo', 'promocoes'] },
  { key: 'C', name: 'Campo Forte', services: ['redes'] }];
const summary = (key, name, o = {}) => Object.assign({ key, name, vazio: false, estoqueEm: '2026-11-16', importacoes: 2, campanhas: [], cobertura: { inicio: '2026-08-20', fim: '2026-11-16', dias: 89 + 8 }, comEstoque: 1000, semCusto: 100, capitalCusto: 100000, capitalParado: 0, capitalQueima: 0, parados: 0, queima: 0, ruptura: 0, margemMedia: 0.27,
  topQueima: [], topRuptura: [], margemBaixa: { n: 0, abaixoCusto: 0, itens: [] }, candidatosPorCat: {}, nQueima: 0, nAtrair: 0 }, o);
const run = promo => B.run({ today: TODAY, clients, posts: [], weeks: [], gens: [], promo, planSource: { source: 'central' } });
const ofAgent = (r, a, marca) => (r.byAgent[a] || []).filter(f => !marca || f.marca === marca);

test('sem dados de promoção, o cérebro não inventa nada; só vê lojas com o serviço', () => {
  const r = run(undefined); ['estoque', 'ruptura', 'margem', 'campanha'].forEach(a => assert.equal(ofAgent(r, a).length, 0));
  const c = run({ C: summary('C', 'Campo Forte', { capitalParado: 90000 }) }); assert.equal(ofAgent(c, 'estoque').length, 0, 'Campo Forte não tem o serviço Promoções e preços');
});
test('estoque parado: um achado por farmácia, com os números da própria loja', () => {
  const r = run({ M: summary('M', 'Minas Farma', { capitalParado: 30000, capitalQueima: 20000, parados: 80, queima: 40, nQueima: 25, topQueima: [{ desc: 'FRALDA X', estoque: 90, capital: 4200, por: 58.9, desconto: .16 }] }), F: summary('F', 'Farma e Farma', { capitalParado: 2000, capitalQueima: 1000 }) });
  const m = ofAgent(r, 'estoque', 'M'); assert.equal(m.length, 1); assert.match(m[0].titulo, /Minas Farma: R\$\s50\.000 parados/); assert.match(m[0].evidencia[0], /FRALDA X: 90 un\./); assert.equal(m[0].link.route, 'promocoes/candidatos'); assert.equal(m[0].link.brand, 'M'); assert.equal(m[0].link.lista, 'queima');
  assert.equal(ofAgent(r, 'estoque', 'F').length, 0, 'a outra loja está abaixo do limite e não herda o número da primeira');
  assert.ok(m[0].detalhe.includes('80 item(ns) sem nenhuma venda'));
});
test('confiança: histórico curto de vendas baixa a nota do achado', () => {
  const nota = dias => ofAgent(run({ M: summary('M', 'Minas Farma', { capitalParado: 40000, capitalQueima: 0, nQueima: 5, cobertura: { inicio: '2026-11-01', fim: '2026-11-08', dias } }) }), 'estoque', 'M')[0];
  assert.ok(nota(95).score > nota(70).score && nota(70).score > nota(8).score, 'completo > 60 a 89 dias > menos de 60');
  assert.ok(nota(8).evidencia.some(e => /Histórico de vendas de 8 dias/.test(e)));
});
test('ruptura e margem: itens de cada loja e alerta de preço no custo', () => {
  const r = run({ F: summary('F', 'Farma e Farma', { ruptura: 6, topRuptura: [{ desc: 'LEITE NINHO', estoque: 4, dias: 5, abc: 'A', q60: 50 }], margemBaixa: { n: 9, abaixoCusto: 2, itens: [{ desc: 'DIPIRONA', margem: -0.02, v90: 3000 }] } }) });
  const rup = ofAgent(r, 'ruptura', 'F')[0], mar = ofAgent(r, 'margem', 'F')[0];
  assert.match(rup.titulo, /Farma e Farma: 6 item/); assert.match(rup.evidencia[0], /LEITE NINHO: 4 un\. para ~5 dia/); assert.equal(ofAgent(r, 'ruptura', 'M').length, 0);
  assert.equal(mar.score, 80); assert.match(mar.titulo, /2 item\(ns\) com preço de venda no custo ou abaixo/);
});
test('campanha da semana: cada loja tem a sua cadência (Minas: Dias do Leite na quarta; Farma: Atacadão do Bebê)', () => {
  const p = { M: summary('M', 'Minas Farma'), F: summary('F', 'Farma e Farma') };
  const r = run(p), m = ofAgent(r, 'campanha', 'M'), f = ofAgent(r, 'campanha', 'F');
  assert.ok(m.some(x => /Dias do Leite hoje/.test(x.titulo)) && m.every(x => x.marca === 'M')); assert.ok(f.some(x => /Atacadão do Bebê hoje/.test(x.titulo)) && f.every(x => x.marca === 'F'));
  assert.ok(m.some(x => /Quinta dos Suplementos amanhã/.test(x.titulo)), 'a campanha de amanhã também aparece'); assert.equal(m.find(x => /hoje/.test(x.titulo)).link.tipo, 'Dias do Leite'); assert.equal(m.find(x => /hoje/.test(x.titulo)).link.dia, TODAY);
  const aprov = [{ id: 'cp-1', nome: 'X', tipo: 'Atacadão do Bebê', inicio: '2026-11-18', fim: '2026-11-19', status: 'aprovada', itens: 12 }];
  assert.ok(!ofAgent(run({ ...p, F: summary('F', 'Farma e Farma', { campanhas: aprov }) }), 'campanha', 'F').some(x => /Atacadão do Bebê/.test(x.titulo)), 'aprovada cobre o dia');
  const rasc = ofAgent(run({ ...p, F: summary('F', 'Farma e Farma', { campanhas: [Object.assign({}, aprov[0], { status: 'rascunho' })] }) }), 'campanha', 'F');
  assert.ok(rasc.some(x => /ainda é rascunho/.test(x.titulo)) && rasc[0].score < f[0].score, 'rascunho pede aprovação, com nota menor que a falta total');
});
test('dados de preço: base velha, histórico curto e sem custo; sinapse baixa a confiança dos achados da mesma loja', () => {
  const base = { capitalParado: 40000, nQueima: 5 };
  const fresco = run({ M: summary('M', 'Minas Farma', base) }), velho = run({ M: summary('M', 'Minas Farma', Object.assign({ estoqueEm: '2026-11-01', semCusto: 600 }, base)) });
  const n = r => ofAgent(r, 'estoque', 'M')[0].score;
  assert.ok(ofAgent(velho, 'dados', 'M').some(f => /estoque importado tem 17 dias/.test(f.titulo)), 'estoque de 01/11 está com 17 dias'); assert.ok(ofAgent(velho, 'dados', 'M').some(f => /sem custo/.test(f.titulo)));
  assert.ok(n(velho) < n(fresco)); assert.ok(velho.sinapses.some(s => s.id === 'promo-dados-confianca' && s.casos.some(c => c.marca === 'M')));
  const vazio = run({ F: { key: 'F', name: 'Farma e Farma', vazio: true, estoqueEm: '', importacoes: 0, campanhas: [] } });
  assert.ok(ofAgent(vazio, 'dados', 'F').some(f => /ainda não tem estoque e vendas/.test(f.titulo) && f.link.route === 'promocoes/importar'));
});
test('sinapses: estoque parado + falta de campanha, e ruptura com anúncio no ar', () => {
  const comEst = run({ M: summary('M', 'Minas Farma', { capitalParado: 40000, nQueima: 12, candidatosPorCat: { 'Leite e fórmulas': 7 } }) });
  assert.ok(comEst.sinapses.some(s => s.id === 'estoque-campanha')); assert.match(ofAgent(comEst, 'campanha', 'M').find(f => /hoje/.test(f.titulo)).acao, /itens de queima/);
  const WEEK = { tipo: 'semana', inicio: '2026-11-09', fim: '2026-11-15', marca: 'M', vendas: 1000, compras: 20, dias: Array(7).fill(null), c100n: null, c100rs: null, ig: {}, fb: {}, ads: { gasto: 150, alcance: 8000, impressoes: 9000, resultados: 12 }, janela: '', fonte: '', obs: '' };
  const r = B.run({ today: TODAY, clients, posts: [], weeks: [WEEK], gens: [], promo: { M: summary('M', 'Minas Farma', { ruptura: 4, topRuptura: [{ desc: 'X', estoque: 2, dias: 3, abc: 'B', q60: 20 }] }) }, planSource: { source: 'central' } });
  assert.ok(r.sinapses.some(s => s.id === 'ruptura-midia')); assert.ok(ofAgent(r, 'ruptura', 'M')[0].evidencia.some(e => /Anúncio no ar na semana/.test(e)));
});
test('a saúde de cada farmácia considera os achados de promoção só dela', () => {
  const r = run({ M: summary('M', 'Minas Farma', { capitalParado: 60000, nQueima: 30, ruptura: 10, topRuptura: [{ desc: 'A', estoque: 1, dias: 2, abc: 'A', q60: 30 }], margemBaixa: { n: 4, abaixoCusto: 3, itens: [{ desc: 'B', margem: -.1, v90: 900 }] } }), F: summary('F', 'Farma e Farma') });
  const hm = r.clientes.find(h => h.key === 'M'), hf = r.clientes.find(h => h.key === 'F');
  assert.ok(hm.saude < hf.saude, 'a Minas Farma com problema de estoque e margem fica pior que a Farma sem problema'); assert.ok(hm.agentes.includes('estoque') && !hf.agentes.includes('estoque'));
});

/* ---------- estoque coletado alimenta o cérebro (sem importação manual) ---------- */
const { resposta } = require('../lib/rotor-analise');
require('../public/assets/js/promo-agente.js');
const GA = globalThis.N7PromoAgente;
const LC = (ean, nome, cat, eM, rede, mp, mc) => [ean, nome, cat, eM, 0, rede, mp, 0, mc, mp, 0, mc, false, mc, mc];
const rowsC = () => [LC('2000000000001', 'FRALDA PAMPERS M', 'Higiene', 60, 90, 40, 22), LC('2000000000002', 'SHAMPOO SEDA 325ML', 'Higiene', 50, 70, 16, 8), LC('2000000000003', 'ESMALTE ENCALHADO A', 'Beleza', 50, 0, 35, 14),
  LC('2000000000004', 'ESMALTE ENCALHADO B', 'Beleza', 45, 0, 45, 18), LC('2000000000005', 'MASCARA EXCESSO C', 'Beleza', 400, 10, 30, 10), LC('2000000000006', 'SHAMPOO EM RUPTURA', 'Higiene', 2, 200, 20, 9), LC('2000000000007', 'SABONETE ABAIXO DO CUSTO', 'Higiene', 40, 60, 4, 6)];
const roC = (coletadoEm = '2026-11-17T12:00:00Z', vendas = null) => resposta({ coletadoEm, linhas: 7, rows: rowsC(), relatorio: { prior: rowsC().map(r => ({ ean: r[0] })) } }, 'M', Date.parse('2026-11-18T15:00:00Z'), vendas);
const manualVazio = { key: 'M', name: 'Minas Farma', estoqueEm: '', importacoes: 0, campanhas: [{ id: 'c1', nome: 'Camp', tipo: 'Corta Preço', inicio: '2026-11-18', fim: '2026-11-18', status: 'rascunho', itens: 3 }], vazio: true };

test('estoque coletado vira o resumo do cérebro: a loja sem base manual deixa de ser "sem estoque" e as campanhas salvas continuam', () => {
  const s = GA.resumoDaFonte(manualVazio, roC());
  assert.equal(s.vazio, false); assert.equal(s.origem, 'coleta'); assert.equal(s.estoqueEm, '2026-11-17'); assert.equal(s.campanhas.length, 1, 'as campanhas vêm da própria loja');
  assert.ok(s.capitalCusto > 0 && s.capitalParado > 0 && s.parados === 2 && s.queima >= 1, 'parado e encalhado do estoque coletado');
  assert.ok(s.topQueima.length && s.topQueima[0].por > 0 && /ESMALTE|MASCARA/.test(s.topQueima[0].desc)); assert.ok(s.topRuptura.some(i => /RUPTURA/.test(i.desc)));
  assert.ok(s.margemBaixa.abaixoCusto === 1 && /ABAIXO DO CUSTO/.test(s.margemBaixa.itens[0].desc) && s.margemBaixa.itens[0].margem < 0);
  assert.ok(Object.keys(s.candidatosPorCat).length && s.nQueima >= 1); assert.match(s.fonteTxt, /estoque coletado em 17\/11/); assert.match(s.fonteTxt, /rede/);
  const r = run({ M: s }), dados = ofAgent(r, 'dados', 'M');
  assert.ok(!dados.some(f => /ainda não tem estoque e vendas/.test(f.titulo)), 'sem o falso alarme de base vazia');
  const est = ofAgent(r, 'estoque', 'M')[0]; assert.ok(est && est.evidencia.some(e => /Fonte: estoque coletado/.test(e)), 'o achado diz de onde vieram os números');
  assert.ok(ofAgent(r, 'ruptura', 'M').length === 1 && ofAgent(r, 'margem', 'M').length === 1);
});

test('fonte do resumo: a base manual mais nova vence a coleta velha; coleta nova ou do mesmo dia vence; sem coleta, a base manual', () => {
  const manual = { ...summary('M', 'Minas Farma', { estoqueEm: '2026-11-17', capitalParado: 1 }), vazio: false };
  assert.equal(GA.resumoDaFonte(manual, roC('2026-11-10T12:00:00Z')), manual, 'coleta de 10/11 contra base de 17/11');
  assert.equal(GA.resumoDaFonte(manual, roC('2026-11-17T12:00:00Z')).origem, 'coleta', 'empate: a coleta');
  assert.equal(GA.resumoDaFonte(manual, { loja: 'M', disponivel: false }), manual); assert.equal(GA.resumoDaFonte(manualVazio, undefined), manualVazio);
  const velha = GA.resumoDaFonte(manualVazio, roC('2026-11-01T12:00:00Z')); assert.ok(ofAgent(run({ M: velha }), 'dados', 'M').some(f => /estoque coletado tem 17 dias/.test(f.titulo)), 'coleta velha é avisada como velha, com o nome certo da fonte');
});

test('com venda real da loja, o resumo do cérebro usa o giro e a curva da loja e diz isso', () => {
  const dias = Array.from({ length: 10 }, (_, i) => '2026-11-' + String(i + 1).padStart(2, '0'));
  const v = (c, n, u, ct) => ({ codigo: c, nome: n, unidades: u, centavos: ct, dias: 10 });
  const s = GA.resumoDaFonte(manualVazio, roC('2026-11-17T12:00:00Z', { dias, totalCentavos: 100000, produtos: [v('2000000000001', 'FRALDA PAMPERS M', 40, 160000), v('2000000000006', 'SHAMPOO EM RUPTURA', 30, 60000), v('2000000000003', 'ESMALTE ENCALHADO A', 5, 17500)] }));
  assert.match(s.fonteTxt, /desta loja, em 10 dia/); assert.ok(s.parados === 1, 'o esmalte vendeu na loja: deixa de ser parado');
  assert.ok(s.topRuptura.find(i => /RUPTURA/.test(i.desc)).dias <= 7, 'cobertura pela venda da própria loja');
});

test('campanha aprovada que começa em até 3 dias sem pauta da arte no Calendário vira achado; com pauta (ou rascunho, ou longe) não', () => {
  const camp = (o = {}) => Object.assign({ id: 'cp-1', nome: 'Segunda do Bebê', tipo: 'Corta Preço', inicio: '2026-11-20', fim: '2026-11-20', status: 'aprovada', itens: 5 }, o);
  const por = (campanhas, posts = []) => B.run({ today: TODAY, clients, posts, weeks: [], gens: [], promo: { M: summary('M', 'Minas Farma', { campanhas }) }, planSource: { source: 'central' } });
  const sem = ofAgent(por([camp()]), 'campanha', 'M').filter(f => /não tem pauta da arte/.test(f.titulo));
  assert.equal(sem.length, 1); assert.match(sem[0].titulo, /Minas Farma: a campanha Segunda do Bebê começa em 20\/11 e não tem pauta da arte/); assert.equal(sem[0].link.route, 'promocoes/campanhas');
  const post = { code: 'P-M01', b: 'M', title: 'Arte', format: 'Carrossel', date: '2026-11-20', status: 'plan', steps: {}, fromCampanha: 'cp-1' };
  assert.equal(ofAgent(por([camp()], [post]), 'campanha', 'M').filter(f => /não tem pauta da arte/.test(f.titulo)).length, 0, 'com pauta ligada não alerta');
  assert.equal(ofAgent(por([camp({ status: 'rascunho' })]), 'campanha', 'M').filter(f => /não tem pauta da arte/.test(f.titulo)).length, 0, 'rascunho não alerta');
  assert.equal(ofAgent(por([camp({ inicio: '2026-12-10', fim: '2026-12-10' })]), 'campanha', 'M').filter(f => /não tem pauta da arte/.test(f.titulo)).length, 0, 'ainda longe');
});
