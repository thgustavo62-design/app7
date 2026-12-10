/* Ponte entre a análise profunda de vendas (publicada pelo computador da agência) e o cérebro: busca de tempos em tempos e entrega de forma síncrona
   aos agentes de Mercado (ctx.vendas[loja]). Cada loja é uma análise à parte. Sem análise publicada, os agentes de Mercado simplesmente não têm o que dizer. */
(function (root) {
  const TTL = 5 * 60e3, st = { at: 0, data: {}, loading: false };
  /* a análise profunda (PowerShell) manda; onde ela não existe, vale a feita com a venda diária da coleta */
  function juntar(lojas, coleta) { const out = Object.assign({}, lojas); Object.keys(coleta).forEach(k => { if (!(lojas[k] && lojas[k].geral)) out[k] = coleta[k]; }); return out; }
  function ensure(onReady) {
    if (st.loading || Date.now() - st.at < TTL) return;
    st.loading = true;
    fetch("/api/leitura?acao=analise", { headers: { "X-N7": "1" } }).then(r => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status)))).then(j => { st.data = juntar(j.lojas || {}, j.coleta || {}); st.at = Date.now(); st.loading = false; if (onReady) onReady(); })
      .catch(() => { st.loading = false; st.at = Date.now() - TTL + 60e3; });
  }
  root.N7VendasBrain = { juntar, ensure, summaries: () => st.data, invalidate: () => { st.at = 0; }, _state: st };
})(window);
