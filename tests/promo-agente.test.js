// Agente de Promoções: organiza o que está parado ou repetido e monta rascunhos para os próximos dias, sem nunca aprovar nem publicar.
const test = require('node:test');
const assert = require('node:assert/strict');
require('../public/assets/js/promo-ingest.js'); require('../public/assets/js/promo.js'); require('../public/assets/js/promo-agente.js');
const P = globalThis.N7Promo, G = globalThis.N7PromoAgente;

const HOJE = '2026-12-13';                       /* domingo: os próximos 7 dias são segunda 14 a domingo 20 */
const dias = (q, v) => ({ '2026-10-20': [q, v], '2026-11-05': [q, v], '2026-11-20': [q, v], '2026-12-02': [q, v], '2026-12-10': [q, v] });
let n = 0;
const it = (desc, o = {}) => Object.assign({ barras: String(7890000000000 + ++n), desc, estoque: 30, preco: 40, custo: 22, dias: dias(3, 120) }, o);
const itens = () => [
  ...['FRALDA PAMPERS M', 'FRALDA HUGGIES G', 'FRALDA BABYSEC P', 'LENCO UMEDECIDO BABY', 'MAMADEIRA BEBE 240ML', 'POMADA ASSADURA BEBE'].map((d, i) => it(d, { preco: 40 + i, custo: 22 + i, dias: dias(2 + i, 90 + 10 * i) })),
  ...['LEITE NINHO FORMULA 400G', 'FORMULA NAN 800G', 'MUCILON CEREAL 400G', 'LEITE NESTOGENO 400G'].map((d, i) => it(d, { preco: 30 + i, custo: 17 + i })),
  ...['SHAMPOO SEDA 325ML', 'CONDICIONADOR SEDA 325ML', 'DESODORANTE REXONA', 'SABONETE DOVE', 'CREME DENTAL COLGATE', 'HIDRATANTE NIVEA'].map((d, i) => it(d, { preco: 15 + i, custo: 7 + i * 0.5 })),
  ...['SABAO OMO 1KG', 'AMACIANTE COMFORT 2L', 'DETERGENTE YPE', 'DESINFETANTE PINHO SOL', 'ALVEJANTE QBOA'].map((d, i) => it(d, { preco: 12 + i, custo: 7 + i * 0.4 })),
  it('WHEY PROTEINA 900G', { preco: 150, custo: 90 }), it('CREATINA 300G', { preco: 80, custo: 48 }), it('VITAMINA C 60 CAPS', { preco: 30, custo: 17 }),
  it('PARACETAMOL 750MG 20 CPS', { preco: 9, custo: 3 }), it('DIPIRONA 500MG 10 CPS', { preco: 8, custo: 3 }),
  it('PRODUTO SEM CUSTO FRALDA', { custo: 0 }),
  it('ENCALHADO XAROPE ANTIGO', { dias: {}, estoque: 80, preco: 25, custo: 10 }), it('ENCALHADO CAIXA PRESENTE', { dias: {}, estoque: 60, preco: 50, custo: 20 }),
  it('ENCALHADO KIT VIAGEM', { dias: {}, estoque: 70, preco: 35, custo: 14 }), it('ENCALHADO ESTOJO', { dias: {}, estoque: 40, preco: 45, custo: 18 })
];
const analise = () => P.analyze({ items: itens(), ref: '2026-12-12' });
const camp = (o = {}) => Object.assign({ id: 'c-' + (++n), nome: 'Camp', tipo: 'Corta Preço', regra: 'corta', inicio: '2026-12-14', fim: '2026-12-14', status: 'rascunho', itens: [{ b: '1', d: 'X' }], criadoEm: '2026-12-12T10:00:00Z' }, o);

test('fontes: dá a idade do estoque, das vendas e da coleta, e diz quando não tem', () => {
  const f = o => Object.fromEntries(G.fontes(Object.assign({ hoje: HOJE, now: new Date('2026-12-13T12:00:00Z') }, o)).map(x => [x.id, x]));
  assert.equal(f({ estoqueEm: '2026-12-13' }).estoque.estado, 'ok');
  assert.equal(f({ estoqueEm: '2026-12-09T08:00:00Z' }).estoque.estado, 'velho'); assert.match(f({ estoqueEm: '2026-12-09' }).estoque.texto, /4 dias/);
  assert.equal(f({ estoqueEm: '2026-11-20' }).estoque.estado, 'vencido'); assert.equal(f({ estoqueEm: '' }).estoque.estado, 'sem');
  assert.equal(f({ cobertura: { inicio: '2026-09-01', fim: '2026-12-12' } }).vendas.estado, 'ok');
  assert.equal(f({ cobertura: { inicio: '2026-12-01', fim: '2026-12-12' } }).vendas.estado, 'velho', 'menos de 60 dias de vendas não é confiável');
  assert.equal(f({}).vendas.estado, 'sem'); assert.ok(!f({}).rotor, 'loja sem Rotor não mostra a coleta');
  assert.equal(f({ temRotor: true, rotor: { coletadoEm: '2026-12-13T08:00:00Z' } }).rotor.estado, 'ok');
  assert.equal(f({ temRotor: true, rotor: { coletadoEm: '2026-12-10T08:00:00Z' } }).rotor.estado, 'velho');
  assert.equal(f({ temRotor: true, rotor: null }).rotor.estado, 'sem');
});

test('organizar: encerrar, publicar, vencido, sem itens, datas invertidas, parado e item repetido; nada de ruído em campanha encerrada', () => {
  const t = (cs) => G.organizar({ campanhas: cs, hoje: HOJE }).map(x => x.titulo);
  assert.deepEqual(t([camp({ status: 'publicada', inicio: '2026-12-01', fim: '2026-12-10' })]), ['Encerrar']);
  assert.deepEqual(t([camp({ status: 'aprovada', inicio: '2026-12-14', fim: '2026-12-15' })]), ['Publicar'], 'aprovada que começa amanhã e não foi publicada');
  assert.deepEqual(t([camp({ status: 'aprovada', inicio: '2026-12-20', fim: '2026-12-21' })]), [], 'aprovada com início distante não incomoda');
  assert.ok(t([camp({ status: 'rascunho', inicio: '2026-12-01', fim: '2026-12-05' })]).includes('Rascunho vencido'));
  assert.ok(t([camp({ status: 'rascunho', inicio: '2026-12-10', fim: '2026-12-20' })]).includes('Já deveria ter começado'));
  assert.ok(t([camp({ itens: [] })]).includes('Sem itens')); assert.ok(t([camp({ inicio: '2026-12-20', fim: '2026-12-18' })]).includes('Datas invertidas'));
  assert.ok(t([camp({ inicio: '', fim: '' })]).includes('Sem datas'));
  assert.ok(t([camp({ criadoEm: '2026-11-20T10:00:00Z', inicio: '2026-12-20', fim: '2026-12-21' })]).includes('Rascunho parado'));
  assert.deepEqual(t([camp({ status: 'encerrada', inicio: '2026-12-01', fim: '2026-12-02', itens: [] })]), [], 'encerrada não gera alerta');
  const a = camp({ id: 'a', nome: 'A', status: 'publicada', inicio: '2026-12-14', fim: '2026-12-20', itens: [{ b: '1', d: 'FRALDA' }, { b: '2', d: 'LEITE' }] });
  const rep = G.organizar({ campanhas: [a, camp({ id: 'b', nome: 'B', status: 'rascunho', inicio: '2026-12-16', fim: '2026-12-17', itens: [{ b: '2', d: 'LEITE' }] })], hoje: HOJE });
  assert.equal(rep[0].titulo, 'Item repetido'); assert.equal(rep[0].nivel, 'alta'); assert.match(rep[0].texto, /1 item\(ns\)/);
  const dois = G.organizar({ campanhas: [camp({ id: 'a', inicio: '2026-12-16', fim: '2026-12-17', itens: [{ b: '2' }] }), camp({ id: 'b', inicio: '2026-12-16', fim: '2026-12-17', itens: [{ b: '2' }] })], hoje: HOJE });
  assert.ok(!dois.some(x => x.titulo === 'Item repetido'), 'dois rascunhos juntos ainda não são conflito');
  assert.ok(!G.organizar({ campanhas: [a, camp({ id: 'c', status: 'publicada', inicio: '2026-12-25', fim: '2026-12-26', itens: [{ b: '2' }] })], hoje: HOJE }).some(x => x.titulo === 'Item repetido'), 'períodos que não se cruzam não repetem');
  assert.equal(rep[0].id, 'a');
});

test('propor: monta a rotina da semana, só com preço acima do piso, terminando em ,90, sem medicamento e sem item sem custo', () => {
  const a = analise(), r = G.propor({ loja: 'M', a, campanhas: [], hoje: HOJE, estoqueEm: '2026-12-13' });
  assert.equal(r.bloqueio, null);
  const tipos = r.propostas.map(p => p.tipo + ' ' + p.inicio + '/' + p.fim);
  assert.ok(tipos.includes('Segunda do Bebê 2026-12-14/2026-12-14'), tipos.join('; '));
  assert.ok(tipos.includes('Dias do Leite 2026-12-15/2026-12-16'), 'terça e quarta viram uma campanha só');
  assert.ok(r.propostas.every(p => p.inicio >= '2026-12-14' && p.fim <= '2026-12-20'), 'só os próximos 7 dias, sem repetir a segunda seguinte');
  const todos = r.propostas.flatMap(p => p.linhas);
  assert.ok(todos.length > 10);
  todos.forEach(l => {
    const regra = P.REGRAS[r.propostas.find(p => p.linhas.includes(l)).regra];
    assert.ok(l.por >= l.custo / (1 - regra.margemMin) - 0.005, `${l.desc}: ${l.por} não fura o piso`); assert.ok(Math.abs((l.por * 100) % 100 - 90) < 0.01, `${l.desc}: ${l.por} termina em ,90`);
    assert.ok(l.por < l.de, 'é desconto de verdade'); assert.ok(l.custo > 0, 'sem custo não entra');
  });
  assert.ok(!todos.some(l => /PARACETAMOL|DIPIRONA|XAROPE/.test(l.desc)), 'medicamento e saúde não entram');
  assert.ok(!todos.some(l => /SEM CUSTO/.test(l.desc)));
  const bebe = r.propostas.find(p => p.tipo === 'Segunda do Bebê');
  assert.ok(bebe.linhas.every(l => ['Bebê', 'Leite e fórmulas'].includes(l.cat)), 'só as categorias da campanha');
  assert.ok(bebe.linhas.length <= 12 && bebe.totais.itens === bebe.linhas.length && bebe.totais.abaixoDoPiso === 0);
  assert.ok(r.propostas.every(p => !('status' in p) && !('id' in p && /publicada|aprovada/.test(p.id))), 'o agente não define status: o rascunho é montado pela tela');
  r.propostas.forEach((x, i) => r.propostas.slice(i + 1).forEach(y => { if (x.inicio <= y.fim && y.inicio <= x.fim) { const bx = new Set(x.linhas.map(l => l.b)); assert.ok(!y.linhas.some(l => bx.has(l.b)), `${x.nome} e ${y.nome} caem no mesmo dia e não podem repetir item`); } }));
  assert.ok(r.propostas.filter(p => p.tipo === 'Perfumaria & Cuidado Barato' || p.tipo === 'Fim de Semana da Limpeza').length === 2, 'sábado tem duas campanhas, cada uma com os seus itens');
});

test('propor: não repete campanha da rotina que já existe, nem item de campanha aprovada ou publicada no período', () => {
  const a = analise(), ja = camp({ id: 'ja', nome: 'Bebê da semana', tipo: 'Segunda do Bebê', inicio: '2026-12-14', fim: '2026-12-14', status: 'rascunho' });
  let r = G.propor({ loja: 'M', a, campanhas: [ja], hoje: HOJE, estoqueEm: '2026-12-13' });
  assert.ok(!r.propostas.some(p => p.tipo === 'Segunda do Bebê'), 'já existe um rascunho para a segunda'); assert.deepEqual(r.jaCobertos.map(c => c.tipo), ['Segunda do Bebê']);
  assert.equal(r.jaCobertos[0].nome, 'Bebê da semana');
  const usados = a.items.filter(i => /BABYSEC|HUGGIES/.test(i.desc)).map(i => ({ b: i.barras, d: i.desc }));
  r = G.propor({ loja: 'M', a, campanhas: [camp({ tipo: 'Corta Preço', status: 'publicada', inicio: '2026-12-13', fim: '2026-12-20', itens: usados })], hoje: HOJE, estoqueEm: '2026-12-13' });
  const bebe = r.propostas.find(p => p.tipo === 'Segunda do Bebê');
  assert.ok(bebe && !bebe.linhas.some(l => /BABYSEC|HUGGIES/.test(l.desc)), 'itens de campanha publicada no mesmo período ficam de fora');
  r = G.propor({ loja: 'M', a, campanhas: [camp({ tipo: 'Corta Preço', status: 'encerrada', inicio: '2026-12-13', fim: '2026-12-20', itens: usados })], hoje: HOJE, estoqueEm: '2026-12-13' });
  assert.ok(r.propostas.find(p => p.tipo === 'Segunda do Bebê').linhas.some(l => /BABYSEC|HUGGIES/.test(l.desc)), 'campanha encerrada não ocupa item');
});

test('propor: bloqueia sem base, sem estoque ou com estoque velho; avisa quando poucos itens cumprem o piso', () => {
  const a = analise(), p = o => G.propor(Object.assign({ loja: 'M', a, campanhas: [], hoje: HOJE, estoqueEm: '2026-12-13' }, o));
  assert.match(p({ a: null }).bloqueio, /Sem estoque coletado nem importado/); assert.match(p({ estoqueEm: '' }).bloqueio, /Sem estoque coletado nem importado/);
  assert.match(p({ estoqueEm: '2026-11-20' }).bloqueio, /23 dias/); assert.deepEqual(p({ estoqueEm: '2026-11-20' }).propostas, []);
  assert.equal(p({ estoqueEm: '2026-12-08' }).bloqueio, null, '5 dias ainda propõe (com aviso nas fontes)');
  const poucas = P.analyze({ items: itens().filter(i => !/FRALDA|LENCO|MAMADEIRA|POMADA|LEITE|FORMULA|MUCILON/.test(i.desc)), ref: '2026-12-12' });
  const r = G.propor({ loja: 'M', a: poucas, campanhas: [], hoje: HOJE, estoqueEm: '2026-12-13' });
  assert.ok(r.semItens.some(s => s.tipo === 'Segunda do Bebê' && /Nenhum item/.test(s.motivo)), JSON.stringify(r.semItens));
});

test('propor: loja sem rotina própria só ganha a queima de estoque, e só quando há estoque encalhado', () => {
  const a = analise(), r = G.propor({ loja: 'X', a, campanhas: [], hoje: HOJE, estoqueEm: '2026-12-13' });
  assert.deepEqual(r.propostas.map(p => p.tipo), ['Queima de estoque']);
  const q = r.propostas[0]; assert.equal(q.inicio, '2026-12-14'); assert.equal(q.fim, '2026-12-20'); assert.match(q.motivo, /encalhado/);
  assert.ok(q.linhas.every(l => ['parado', 'queima'].includes(l.papel)) && q.linhas.length >= 3);
  assert.ok(q.linhas.every(l => l.por >= l.custo / (1 - P.REGRAS.queima.margemMin) - 0.005), 'a queima também respeita o piso da regra dela');
  const ja = G.propor({ loja: 'X', a, campanhas: [camp({ tipo: 'Queima de estoque', inicio: '2026-12-10', fim: '2026-12-30' })], hoje: HOJE, estoqueEm: '2026-12-13' });
  assert.deepEqual(ja.propostas, [], 'já existe uma queima vigente');
});

test('plano e tela: junta fontes, organização e propostas; a tela escapa o que vem da base e liga os botões certos', () => {
  const a = analise(), data = { estoqueEm: '2026-12-13', cobertura: { inicio: '2026-09-01', fim: '2026-12-12' }, campanhas: [camp({ nome: '<img src=x onerror=alert(1)>', status: 'publicada', inicio: '2026-12-01', fim: '2026-12-10', id: 'c-x' })] };
  const pl = G.plano({ loja: 'M', data, a, hoje: HOJE, now: new Date('2026-12-13T12:00:00Z') });
  assert.equal(pl.resumo.alta, 1); assert.ok(pl.resumo.propostas >= 4); assert.equal(pl.regras.length, G.REGRAS_FIXAS.length); assert.ok(pl.regras.some(r => /Nunca aprova nem publica/.test(r)));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const html = G.html(pl, { banner: (i, t, s) => `<h3>${esc(t)}</h3>`, esc, brl: v => 'R$ ' + v.toFixed(2).replace('.', ',') });
  assert.ok(!html.includes('<img src=x'), 'nome de campanha malicioso é escapado'); assert.ok(html.includes('&lt;img src=x'));
  assert.match(html, /data-ag-abrir="c-x"/); assert.match(html, /data-ag-montar="0"/); assert.match(html, /Regras que o agente segue/);
  assert.match(html, /não uma previsão|não é uma previsão/, 'a tela diz que a base de unidades não é previsão de venda');
  const vazio = G.plano({ loja: 'M', data: { estoqueEm: '', cobertura: null, campanhas: [] }, a: null, hoje: HOJE });
  const h2 = G.html(vazio, { banner: (i, t) => t, esc, brl: v => v }); assert.match(h2, /Sem estoque coletado nem importado/); assert.ok(!/data-ag-montar/.test(h2), 'sem base não há botão de montar');
});

/* ---------- fonte principal: o estoque coletado automaticamente (Extra Farma) ---------- */
const { resposta } = require('../lib/rotor-analise');
/* linha compacta: ean, nome, categoria, estoque M, estoque F, vendidos 90d (rede), F preço, F promo, F custo, M preço, M promo, M custo, reserva, F custo médio, M custo médio */
const LC = (ean, nome, cat, eM, rede, mp, mc) => [ean, nome, cat, eM, 0, rede, mp, 0, mc, mp, 0, mc, false, mc, mc];
const coletaRows = () => [
  LC('2000000000001', 'FRALDA PAMPERS M', 'Higiene', 60, 90, 40, 22), LC('2000000000002', 'FRALDA HUGGIES G', 'Higiene', 55, 80, 44, 25), LC('2000000000003', 'FRALDA BABYSEC P', 'Higiene', 70, 70, 39, 21),
  LC('2000000000004', 'LENCO UMEDECIDO BABY', 'Higiene', 40, 60, 18, 9), LC('2000000000005', 'MAMADEIRA BEBE 240ML', 'Higiene', 35, 50, 30, 15),
  LC('2000000000006', 'SHAMPOO SEDA 325ML', 'Higiene', 50, 70, 16, 8), LC('2000000000007', 'CONDICIONADOR SEDA 325ML', 'Higiene', 45, 65, 17, 8.5), LC('2000000000008', 'DESODORANTE REXONA', 'Higiene', 44, 60, 15, 7),
  LC('2000000000009', 'SABONETE DOVE', 'Higiene', 60, 40, 5, 2.4), LC('2000000000010', 'HIDRATANTE NIVEA', 'Beleza', 30, 30, 28, 15),
  LC('2000000000011', 'ESMALTE ENCALHADO A', 'Beleza', 50, 0, 35, 14), LC('2000000000012', 'ESMALTE ENCALHADO B', 'Beleza', 45, 0, 45, 18), LC('2000000000013', 'MASCARA EXCESSO C', 'Beleza', 100, 10, 30, 10), LC('2000000000014', 'ESTOJO ENCALHADO D', 'Beleza', 60, 0, 50, 20),
  LC('2000000000015', 'SHAMPOO EM RUPTURA', 'Higiene', 2, 200, 20, 9),          /* curva A com 2 unidades: nunca entra em promoção */
  LC('2000000000016', 'XAROPE DA TOSSE 120ML', 'Medicamentos', 30, 100, 20, 8)    /* fora do pool da coleta: não é elegível */
];
const elegiveis = ['2000000000001', '2000000000002', '2000000000003', '2000000000004', '2000000000005', '2000000000006', '2000000000007', '2000000000008', '2000000000009', '2000000000010', '2000000000011', '2000000000012', '2000000000013', '2000000000014', '2000000000015'];
const agoraC = Date.parse('2026-12-13T15:00:00Z');                       /* domingo; meio-dia em Brasília, sem virar o dia em nenhum fuso */
const roDe = (coletadoEm = '2026-12-13T12:00:00Z', rows = coletaRows()) => resposta({ coletadoEm, linhas: rows.length, rows, relatorio: { prior: elegiveis.map(ean => ({ ean })) } }, 'M', agoraC);

test('coleta: sem base manual nenhuma, o agente propõe com o estoque coletado e só com itens elegíveis, acima do piso, em ,90 e fora de ruptura', () => {
  const ro = roDe(), r = G.propor({ loja: 'M', a: null, ro, campanhas: [], hoje: HOJE, estoqueEm: '' });
  assert.equal(r.bloqueio, null); assert.equal(r.origem, 'coleta'); assert.equal(r.em, HOJE);
  assert.ok(r.propostas.length >= 3, r.propostas.map(p => p.nome).join('; ') + ' | ' + JSON.stringify(r.semItens));
  const linhas = r.propostas.flatMap(p => p.linhas);
  assert.ok(linhas.length > 8 && linhas.every(l => l.origem === 'coleta' && l.custo > 0 && l.por < l.de));
  assert.ok(!linhas.some(l => /XAROPE/.test(l.desc)), 'item que a coleta não marcou como elegível não entra');
  assert.ok(!linhas.some(l => /EM RUPTURA/.test(l.desc)), 'item de curva A com 2 unidades não é promovido: repor antes');
  r.propostas.forEach(p => p.linhas.forEach(l => { assert.equal(Math.round(l.por * 100) % 100, 90); assert.ok(l.por >= l.custo / (1 - P.REGRAS[p.regra].margemMin) - 0.005, `${l.desc} acima do piso`); }));
  const queima = r.propostas.find(p => p.tipo === 'Queima de estoque');
  assert.ok(queima, 'estoque parado ou em excesso vira proposta de queima, que escolhe os itens antes das campanhas de categoria');
  assert.ok(queima.linhas.length === 4 && queima.linhas.every(l => ['parado', 'queima'].includes(l.papel)) && queima.linhas.every(l => /ENCALHADO|EXCESSO/.test(l.desc)), 'os quatro itens sem giro ou em excesso, nenhum a mais');
  assert.ok(r.propostas.every((p, i, a) => !i || a[i - 1].inicio <= p.inicio), 'a tela lista as propostas em ordem de data');
  const outros = r.propostas.filter(p => p !== queima).flatMap(p => p.linhas); assert.ok(!outros.some(l => /ENCALHADO|EXCESSO/.test(l.desc)), 'campanhas de categoria da mesma semana não repetem o que a queima levou');
  assert.ok(linhas.every(l => l.estoque > 0 && l.rate60 >= 0), 'a linha leva estoque e giro por dia para a cesta');
});

test('coleta velha não propõe preço sozinha; com base manual mais nova, a base assume; com empate, a coleta ganha', () => {
  const velha = roDe('2026-12-10T12:00:00Z'); assert.equal(velha.desatualizada, true);
  const so = G.propor({ loja: 'M', a: null, ro: velha, campanhas: [], hoje: HOJE, estoqueEm: '' });
  assert.match(so.bloqueio, /mais de 36 horas/); assert.deepEqual(so.propostas, []);
  const a = analise(), comBase = G.propor({ loja: 'M', a, ro: velha, campanhas: [], hoje: HOJE, estoqueEm: '2026-12-13' });
  assert.equal(comBase.origem, 'base', 'a coleta de 3 dias atrás perde para o estoque importado hoje');
  const empate = G.propor({ loja: 'M', a, ro: roDe(), campanhas: [], hoje: HOJE, estoqueEm: '2026-12-13' }); assert.equal(empate.origem, 'coleta');
  const baseNova = G.propor({ loja: 'M', a, ro: roDe('2026-12-12T12:00:00Z'), campanhas: [], hoje: HOJE, estoqueEm: '2026-12-13' }); assert.equal(baseNova.origem, 'base', 'estoque importado mais novo que a coleta vale mais');
  const semPool = G.propor({ loja: 'M', a: null, ro: resposta({ coletadoEm: '2026-12-13T12:00:00Z', linhas: 2, rows: coletaRows(), relatorio: { prior: [] } }, 'M', agoraC), campanhas: [], hoje: HOJE, estoqueEm: '' });
  assert.match(semPool.bloqueio, /nenhum item elegível/);
});

test('coleta: a rotina da semana e o que já existe valem igual; itens de campanha vigente não se repetem', () => {
  const ro = roDe(), sem = G.propor({ loja: 'M', a: null, ro, campanhas: [], hoje: HOJE, estoqueEm: '' });
  const bebe = sem.propostas.find(p => p.tipo === 'Segunda do Bebê'); assert.ok(bebe && bebe.linhas.length >= 3, 'fraldas e lenços entram na Segunda do Bebê');
  const usados = bebe.linhas.slice(0, 2).map(l => ({ b: l.b, d: l.desc }));
  const r = G.propor({ loja: 'M', a: null, ro, hoje: HOJE, estoqueEm: '', campanhas: [camp({ tipo: 'Corta Preço', status: 'publicada', inicio: '2026-12-13', fim: '2026-12-20', itens: usados })] });
  const b2 = r.propostas.find(p => p.tipo === 'Segunda do Bebê');
  assert.ok(!b2 || !b2.linhas.some(l => usados.some(u => u.b === l.b)), 'item já numa campanha publicada do período fica de fora');
});

test('plano com coleta: fontes sem alarme falso para a base manual, diagnóstico completo na tela e método honesto', () => {
  const ro = roDe(), pl = G.plano({ loja: 'M', data: { estoqueEm: '', cobertura: null, campanhas: [] }, a: null, ro, hoje: HOJE, now: new Date(agoraC) });
  const f = Object.fromEntries(pl.fontes.map(x => [x.id, x]));
  assert.equal(f.rotor.estado, 'ok'); assert.match(f.rotor.texto, /Coleta de 3 horas atrás/); assert.equal(f.estoque.estado, 'ok'); assert.match(f.estoque.texto, /Não é necessária/); assert.match(f.estoque.nome, /opcional/);
  assert.ok(pl.diagnostico && pl.diagnostico.totais.itensComSaldo === 16 && pl.diagnostico.abc.A.itens >= 1);
  const esc = s => String(s).replace(/[&<>"\x27]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "\x27": '&#39;' }[c]));
  const h = { banner: (i, t) => `<h3>${esc(t)}</h3>`, esc, brl: v => 'R$ ' + Number(v).toFixed(2).replace('.', ','), kpi: (t, v, s) => `<div class="kpi">${esc(t)}|${esc(v)}|${esc(s)}</div>` };
  const html = G.html(pl, h);
  ['Diagnóstico do estoque', 'Curva ABC', 'Categorias', 'Listas de trabalho', 'Capital em estoque', 'Excesso certo', 'Margem do sortimento', 'reponha antes de promover', 'Risco de ruptura'].forEach(t => assert.ok(html.includes(t), `a tela mostra: ${t}`));
  assert.match(html, /Propostas feitas com o estoque coletado automaticamente/); assert.match(html, /giro de 90 dias vem da rede inteira/); assert.match(html, /não inventa giro nem lucro por loja/);
  assert.ok(html.includes('SHAMPOO EM RUPTURA'), 'a ruptura aparece como alerta de reposição, não como promoção');
  const prop = pl.agenda.propostas.flatMap(p => p.linhas); assert.ok(!prop.some(l => /EM RUPTURA/.test(l.desc)));
  const semColeta = G.plano({ loja: 'M', data: { estoqueEm: '', cobertura: null, campanhas: [] }, a: null, ro: { loja: 'M', disponivel: false }, hoje: HOJE, now: new Date(agoraC) });
  assert.equal(semColeta.diagnostico, null); assert.equal(semColeta.fontes.find(x => x.id === 'rotor').estado, 'sem'); assert.ok(G.html(semColeta, h).includes('Sem estoque coletado nem importado'));
});

/* ---------- venda real da loja no agente ---------- */
const diasV = n => Array.from({ length: n }, (_, i) => '2026-12-' + String(i + 1).padStart(2, '0'));
const roVenda = (n, produtos) => resposta({ coletadoEm: '2026-12-13T12:00:00Z', linhas: 16, rows: coletaRows(), relatorio: { prior: elegiveis.map(ean => ({ ean })) } }, 'M', agoraC,
  { dias: diasV(n), totalCentavos: produtos.reduce((t, p) => t + p.centavos, 0), produtos });
const vp = (codigo, nome, unidades, centavos) => ({ codigo, nome, unidades, centavos, dias: 1 });
const hh = (() => { const esc = s => String(s).replace(/[&<>"\x27]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "\x27": '&#39;' }[c])); return { banner: (i, t) => `<h3>${esc(t)}</h3>`, esc, brl: v => 'R$ ' + Number(v).toFixed(2).replace('.', ','), kpi: (t, v, s) => `<div class="kpi">${esc(t)}|${esc(v)}|${esc(s)}</div>` }; })();

test('venda real da loja vira o giro do agente: rate60 e receita 60d da loja, só onde a venda casou; o resto fica com a rede', () => {
  const ro = roVenda(10, [vp('2000000000001', 'FRALDA PAMPERS M', 30, 120000), vp('2000000000011', 'ESMALTE ENCALHADO A', 3, 10500), vp('X1', 'PRODUTO SEM PAR', 2, 1000)]);
  assert.equal(ro.analise.lojaReal.usaLoja, true);
  const u = G.universoDaColeta(ro), por = Object.fromEntries(u.itens.map(i => [i.b, i]));
  assert.equal(por['2000000000001'].giroDaLoja, true); assert.equal(por['2000000000001'].rate60, 3, '30 unidades em 10 dias = 3 por dia nesta loja, e não 90 da rede ÷ 90');
  assert.equal(por['2000000000001'].v60, 1200 * 60 / 10);
  assert.equal(por['2000000000011'].papel === 'parado', false, 'o esmalte vendeu nesta loja: deixou de ser parado');
  assert.equal(por['2000000000002'].giroDaLoja, false); assert.equal(por['2000000000002'].rate60, 80 / 90, 'sem venda casada, mantém o giro da rede');
  const base = G.universoDaColeta(roDe());
  assert.equal(base.itens.find(i => i.b === '2000000000001').rate60, 1, 'sem venda da loja nada muda: 90 ÷ 90');
  const curto = G.universoDaColeta(roVenda(3, [vp('2000000000001', 'FRALDA PAMPERS M', 30, 120000)]));
  assert.equal(curto.itens.find(i => i.b === '2000000000001').giroDaLoja, false, 'com 3 dias fechados o agente não troca o giro da rede');
});

test('tela: o painel de venda real mostra dias, casamento e o que ficou sem par; avisa quando não vale e quando não há fechamento', () => {
  const plano = ro => G.plano({ loja: 'M', data: { estoqueEm: '', cobertura: null, campanhas: [] }, a: null, ro, hoje: HOJE, now: new Date(agoraC) });
  const ok = G.html(plano(roVenda(10, [vp('2000000000001', 'FRALDA PAMPERS M', 30, 120000), vp('9999', 'PRODUTO <FANTASMA>', 4, 8000)])), hh);
  ['Venda real desta loja', '10 dia(s) fechado(s)', 'casamento com o estoque', 'Margem bruta real', 'GMROI estimado', 'Mais vendidos', 'Vendidos sem par no estoque', 'PRODUTO &lt;FANTASMA&gt;'].forEach(t => assert.ok(ok.includes(t), 'mostra: ' + t));
  assert.ok(!ok.includes('PRODUTO <FANTASMA>'), 'o nome vindo da coleta é escapado');
  assert.match(ok, /Base de 10 dias: confiança média/); assert.match(ok, /o giro desta loja (nos dias fechados|onde a venda casou)/, 'a base das unidades diz que o giro é da loja');
  const baixo = G.html(plano(roVenda(10, [vp('9999', 'FANTASMA', 10, 90000), vp('2000000000001', 'FRALDA PAMPERS M', 1, 2000)])), hh);
  assert.match(baixo, /abaixo dos 60% necessários/); assert.match(baixo, /não mistura meia venda da loja/); assert.ok(baixo.includes('Código vendido'));
  const sem = G.html(plano(roDe()), hh); assert.match(sem, /Ainda não há venda diária fechada/); assert.match(sem, /o giro de 90 dias da rede/);
  const poucos = G.html(plano(roVenda(3, [vp('2000000000001', 'FRALDA PAMPERS M', 30, 120000)])), hh); assert.match(poucos, /Menos de 7 dias fechados/);
});
