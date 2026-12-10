/* Análise de Mercado feita com a VENDA DIÁRIA FECHADA da coleta (sem cupom): o momento de cada categoria (últimas semanas completas contra as anteriores,
   sempre RELATIVO ao total da loja) e o foco de marketing (defender, acelerar, reanimar). É o que os agentes Categorias e Foco leem quando a análise
   profunda do computador da agência (PowerShell) não foi publicada. Usa o mesmo cálculo da análise profunda; horário, cesta e fidelização não saem
   daqui porque a coleta não traz cupom a cupom. Cada loja é calculada à parte. */
const prof = require('../scripts/analise-local/profunda');
const V = require('./coleta-vendas');

const SEMANAS = 12, TTL = 5 * 60e3;
const memo = new Map();

/* res = { dias: [YYYY-MM-DD fechados], linhas: [{ semana (segunda), codigo, nome, unidades, centavos }] } */
function analiseDaColeta(res) {
  const dias = ((res && res.dias) || []).slice().sort();
  if (!dias.length) return null;
  const rows = (res.linhas || []).map(l => ({ data: l.semana, barras: String(l.codigo), desc: l.nome, valor: l.centavos / 100, qtd: l.unidades }));
  const mom = prof.momentoCategorias(rows, prof.categoriaFina, dias), foco = prof.focoMarketing(mom, null);
  return {
    origem: 'coleta', geral: { fonte: 'coleta' }, foco,
    momento: { confianca: mom.confianca, semanasCompletas: mom.semanasCompletas, variacaoTotal: mom.variacaoTotal },
    cobertura: { inicio: dias[0], fim: dias[dias.length - 1], dias: dias.length }
  };
}

/* a análise de uma loja ('M' ou 'F'), guardada por 5 minutos: a leitura soma 12 semanas de produtos */
async function daLoja(loja, agora = Date.now()) {
  const m = memo.get(loja);
  if (m && agora - m.em < TTL) return m.valor;
  const id = Number(Object.keys(V.MARCAS).find(k => V.MARCAS[k] === loja));
  if (!id) return null;
  const desde = new Date(agora - SEMANAS * 7 * 86400000).toISOString().slice(0, 10);
  const valor = analiseDaColeta(await V.backend().produtosPorSemana(id, { desde }));
  memo.set(loja, { em: agora, valor });
  return valor;
}

module.exports = { analiseDaColeta, daLoja, _memo: memo };
