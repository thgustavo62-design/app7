'use strict';
/* Análise do estoque coletado (Extra Farma), no jeito de gestão de categoria das grandes redes, loja por loja.
   Entra o inventário compacto da última coleta; sai um diagnóstico (capital, curva ABC, cobertura, margem, alertas) e o "pool" de itens
   que o Agente de Promoções pode usar, já com o preço sugerido por regra.
   O que os dados permitem e o que não:
   - o giro de 90 dias vem da REDE (as duas lojas juntas), não de cada loja; o estoque é da loja. Por isso a cobertura é "mínima"
     (estoque da loja contra a venda inteira da rede): se ela já passa de 180 dias, é excesso certo na loja; ruptura é só um alerta a conferir;
   - não há venda por loja por item aqui, então não existe giro por loja nem GMROI por loja, e este módulo não os inventa;
   - cada loja é analisada sozinha: nada de uma loja entra na conta da outra (o giro da rede é o mesmo número usado pelo Rotor);
   - só itens elegíveis pela coleta (sem tarja, sem receita, beleza, higiene e conveniência) entram no pool de promoção. */
const I = require('./rotor-inventario');
const D = require('./rotor-rascunho');

const EXCESSO_DIAS = 180;        /* cobertura mínima acima disso = excesso certo */
const RUPTURA_DIAS = 15, RUPTURA_REDE_MIN = 12;
const MARGEM_BAIXA = 0.10;
const HORAS = 36;
const TOP = 15;
const r2 = x => Math.round(x * 100) / 100;
const pos = x => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null);

/* preço em vigor na loja: o menor entre venda e promoção do sistema */
function precoAtual(it) {
  const v = pos(it.precoVenda), p = pos(it.precoPromocao);
  return v && p ? Math.min(v, p) : p || v || null;
}

function preparar(rows, loja) {
  const itens = [];
  let negativos = 0;
  for (const row of rows) {
    const it = I.project(row, loja);
    if (!Number.isFinite(it.saldo)) continue;
    if (it.saldo < 0) { negativos++; continue; }
    if (it.saldo === 0) continue;
    const atual = precoAtual(it), custo = pos(it.custoUltimaEntrada), rede = Number.isFinite(it.rede90) && it.rede90 > 0 ? it.rede90 : 0;
    const giroDia = rede / 90;
    itens.push({
      ean: it.ean, nome: it.nome, categoria: it.categoria || 'Sem categoria', saldo: it.saldo, rede90: rede, atual, custo, custoOrigem: it.custoOrigem || null,
      precoVenda: pos(it.precoVenda), capital: custo ? r2(it.saldo * custo) : null, receita: rede > 0 && atual ? r2(rede * atual) : 0,
      cobMin: rede > 0 ? Math.round(it.saldo / giroDia) : null, margem: custo && atual ? (atual - custo) / atual : null, proj: it
    });
  }
  return { itens, negativos };
}

function classificar(itens) {
  const giro = itens.filter(i => i.receita > 0).sort((a, b) => b.receita - a.receita), total = giro.reduce((t, i) => t + i.receita, 0);
  let acum = 0;
  giro.forEach(i => { acum += i.receita; const antes = acum - i.receita; i.abc = total ? (antes / total < 0.80 ? 'A' : antes / total < 0.95 ? 'B' : 'C') : 'C'; });
  itens.forEach(i => {
    if (!i.abc) i.abc = i.rede90 > 0 ? 'C' : 'Z';         /* C sem preço medido; Z = sem nenhuma venda em 90 dias */
    i.status = i.rede90 === 0 ? 'parado' : i.cobMin > EXCESSO_DIAS ? 'excesso' : (i.rede90 >= RUPTURA_REDE_MIN && i.cobMin <= RUPTURA_DIAS && (i.abc === 'A' || i.abc === 'B')) ? 'ruptura' : 'ok';
  });
  return total;
}

const soma = (l, f) => r2(l.reduce((t, i) => t + (f(i) || 0), 0));
const pctDe = (a, b) => (b > 0 ? a / b : null);
const margemPond = l => { const w = l.filter(i => i.margem != null && i.receita > 0), t = w.reduce((s, i) => s + i.receita, 0); return t ? w.reduce((s, i) => s + i.margem * i.receita, 0) / t : null; };
const enxuto = i => ({ ean: i.ean, nome: i.nome, categoria: i.categoria, saldo: i.saldo, rede90: i.rede90, capital: i.capital, atual: i.atual, custo: i.custo, cobMin: i.cobMin, abc: i.abc, margem: i.margem });

function analisar(rows, loja) {
  const { itens, negativos } = preparar(rows, loja);
  const receitaTotal = classificar(itens);
  const capital = soma(itens, i => i.capital), parados = itens.filter(i => i.status === 'parado'), excesso = itens.filter(i => i.status === 'excesso'), ruptura = itens.filter(i => i.status === 'ruptura');
  const capParado = soma(parados, i => i.capital), capExcesso = soma(excesso, i => i.capital);
  const abaixoCusto = itens.filter(i => i.custo && i.atual && i.atual < i.custo - 0.005);
  const margemBaixa = itens.filter(i => i.margem != null && i.margem >= 0 && i.margem < MARGEM_BAIXA && (i.abc === 'A' || i.abc === 'B'));
  const totais = {
    itensComSaldo: itens.length, capitalCusto: capital, semCusto: itens.filter(i => !i.custo).length, negativos,
    parados: parados.length, capitalParado: capParado, capitalParadoPct: pctDe(capParado, capital),
    excesso: excesso.length, capitalExcesso: capExcesso, capitalExcessoPct: pctDe(capExcesso, capital),
    ruptura: ruptura.length, abaixoCusto: abaixoCusto.length, margemBaixaAB: margemBaixa.length,
    margemPond: margemPond(itens), receitaRede90: r2(receitaTotal)
  };
  const abc = Object.fromEntries(['A', 'B', 'C', 'Z'].map(k => {
    const l = itens.filter(i => i.abc === k), cap = soma(l, i => i.capital);
    return [k, { itens: l.length, itensPct: pctDe(l.length, itens.length), receitaPct: pctDe(soma(l, i => i.receita), receitaTotal), capital: cap, capitalPct: pctDe(cap, capital) }];
  }));
  const cats = new Map();
  itens.forEach(i => { if (!cats.has(i.categoria)) cats.set(i.categoria, []); cats.get(i.categoria).push(i); });
  const categorias = [...cats.entries()].map(([nome, l]) => {
    const cap = soma(l, i => i.capital), cp = soma(l.filter(i => i.status === 'parado'), i => i.capital), ce = soma(l.filter(i => i.status === 'excesso'), i => i.capital);
    return { nome, itens: l.length, capital: cap, capitalPct: pctDe(cap, capital), parado: cp, paradoPct: pctDe(cp, cap), excesso: ce, excessoPct: pctDe(ce, cap), margemPond: margemPond(l), itensA: l.filter(i => i.abc === 'A').length, ruptura: l.filter(i => i.status === 'ruptura').length };
  }).sort((a, b) => b.capital - a.capital).slice(0, 12);
  const porCapital = l => l.slice().sort((a, b) => (b.capital || 0) - (a.capital || 0)).slice(0, TOP).map(enxuto);
  const listas = {
    parados: porCapital(parados), excesso: porCapital(excesso),
    ruptura: ruptura.slice().sort((a, b) => b.receita - a.receita).slice(0, TOP).map(enxuto),
    abaixoCusto: abaixoCusto.slice().sort((a, b) => (b.rede90 * (b.custo - b.atual)) - (a.rede90 * (a.custo - a.atual))).slice(0, 10).map(enxuto),
    margemBaixa: margemBaixa.slice().sort((a, b) => b.receita - a.receita).slice(0, 10).map(enxuto)
  };
  const leituras = [];
  if (capital > 0) {
    if (totais.capitalParadoPct != null && totais.capitalParadoPct >= 0.05) leituras.push(`${Math.round(totais.capitalParadoPct * 100)}% do capital em estoque (${capParado.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} a custo) está em ${parados.length} itens sem nenhuma venda em 90 dias na rede.`);
    if (totais.capitalExcessoPct != null && totais.capitalExcessoPct >= 0.05) leituras.push(`Mais ${Math.round(totais.capitalExcessoPct * 100)}% do capital está em ${excesso.length} itens com mais de ${EXCESSO_DIAS} dias de cobertura mesmo se esta loja vendesse tudo o que a rede vende: excesso certo.`);
    if (abc.C.capitalPct != null && abc.C.capitalPct >= 0.30) leituras.push(`Os itens de curva C e sem giro seguram ${Math.round((abc.C.capitalPct + (abc.Z.capitalPct || 0)) * 100)}% do capital e geram ${Math.round((abc.C.receitaPct || 0) * 100)}% da receita estimada.`);
    if (abc.A.itens) leituras.push(`Os ${abc.A.itens} itens da curva A (${Math.round((abc.A.itensPct || 0) * 100)}% do sortimento) fazem ${Math.round((abc.A.receitaPct || 0) * 100)}% da receita estimada e têm ${Math.round((abc.A.capitalPct || 0) * 100)}% do capital.`);
  }
  if (ruptura.length) leituras.push(`${ruptura.length} item(ns) de curva A ou B com cobertura mínima de ${RUPTURA_DIAS} dias ou menos: confira a reposição antes de qualquer promoção.`);
  if (abaixoCusto.length) leituras.push(`${abaixoCusto.length} item(ns) com preço em vigor abaixo do último custo de entrada.`);
  return {
    loja, totais, abc, categorias, listas, leituras,
    base: { giro: 'rede, 90 dias', cobertura: 'mínima (estoque da loja contra a venda de toda a rede)', excessoDias: EXCESSO_DIAS, rupturaDias: RUPTURA_DIAS, itens: itens.length },
    _itens: itens
  };
}

/* itens que o Agente pode usar em campanha: só os elegíveis pela coleta (prior), nunca os em risco de ruptura, com o preço de cada regra */
function pool(a, relatorio) {
  const prior = new Set(((relatorio && relatorio.prior) || []).map(x => x.ean));
  const out = [];
  for (const i of a._itens) {
    if (!prior.has(i.ean)) continue;
    const linha = { ean: i.ean, categoria: i.categoria, saldo: i.saldo, rede90: i.rede90, custoUltimaEntrada: i.proj.custoUltimaEntrada, precoVenda: i.proj.precoVenda, precoPromocao: i.proj.precoPromocao };
    const sug = {};
    Object.entries(D.REGRAS).forEach(([id, r]) => {
      const s = D.sugerir(linha, r.margem);
      sug[id] = s.motivo ? { ok: false, motivo: s.motivo } : { ok: true, por: s.preco / 100, atual: s.atual / 100, piso: s.piso / 100, custo: s.custo / 100, margem: s.margemPct / 100, desconto: s.descontoPct / 100 };
    });
    out.push({ ean: i.ean, nome: i.nome, categoria: i.categoria, saldo: i.saldo, rede90: i.rede90, abc: i.abc, status: i.status, cobMin: i.cobMin, receita: i.receita, capital: i.capital, atual: i.atual, custo: i.custo, custoOrigem: i.custoOrigem, sug });
  }
  return out;
}

/* resposta da rota: sem a lista interna de itens */
function resposta(inv, loja, agora = Date.now()) {
  if (!inv || !inv.rows) return { loja, disponivel: false };
  const a = analisar(inv.rows, loja), t = Date.parse(inv.coletadoEm);
  const { _itens, ...analise } = a;
  return { loja, disponivel: true, coletadoEm: inv.coletadoEm, linhas: inv.linhas, desatualizada: !Number.isFinite(t) || agora - t > HORAS * 3600000, analise, pool: pool(a, inv.relatorio) };
}

module.exports = { analisar, pool, resposta, precoAtual, EXCESSO_DIAS, RUPTURA_DIAS, HORAS };
