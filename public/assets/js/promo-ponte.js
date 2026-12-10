/* Ponte entre a Central de Promoções e o cérebro: busca a base de cada farmácia uma vez (e de tempos em tempos), faz o resumo
   (promo.js) e guarda só números e poucos itens. O cérebro lê isso de forma síncrona; quando a carga termina, a tela se atualiza.
   Cada loja é resumida à parte e nunca se mistura com a outra. */
(function (root) {
  const TTL = 5 * 60e3;
  const st = { at: 0, data: {}, loading: false };
  const get = path => fetch(path, { headers: { "X-N7": "1" } }).then(r => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))));
  function ensure(onReady) {
    if (st.loading || Date.now() - st.at < TTL || !root.N7Promo) return;
    st.loading = true;
    get("/api/promo").then(async r => {
      const out = {};
      for (const l of r.lojas) {
        try {
          const d = await get("/api/promo?loja=" + encodeURIComponent(l.key));
          const manual = root.N7Promo.brainSummary(l.key, l.name, d, root.N7Promo.analyze({ items: d.items, params: { coberturaInicio: d.cobertura && d.cobertura.inicio, coberturaIntervalos: d.intervalos } }));
          out[l.key] = manual;
          /* farmácias com coleta automática: o estoque coletado (e a venda real da loja) alimenta o cérebro, sem depender da importação manual */
          if (["M", "F"].includes(l.key) && root.N7PromoAgente) {
            try { out[l.key] = root.N7PromoAgente.resumoDaFonte(manual, await get("/api/promo?acao=agente&loja=" + encodeURIComponent(l.key))); } catch (e) { /* sem coleta: fica a base manual */ }
          }
        } catch (e) { /* esta loja fica sem resumo; as outras seguem */ }
      }
      st.data = out; st.at = Date.now(); st.loading = false;
      if (onReady) onReady();
    }).catch(() => { st.loading = false; st.at = Date.now() - TTL + 60e3; });         /* sem acesso ou sem rede: tenta de novo em 1 minuto */
  }
  /* resultado das campanhas de uma semana, farmácia por farmácia, pela venda diária da coleta (para o PowerPoint); falha em uma loja não derruba as outras */
  async function resultadosDaSemana(per, opts = {}) {
    const out = [];
    for (const [k, s] of Object.entries(st.data)) {
      if (!["M", "F"].includes(k) || (opts.key && opts.key !== k)) continue;
      try {
        const d = await get("/api/promo?loja=" + encodeURIComponent(k)), col = await get("/api/promo?acao=resultado-coleta&loja=" + encodeURIComponent(k));
        out.push(...root.N7Promo.resultadosDaSemana(d.campanhas, col, per, s.name, k));
      } catch (e) { if (opts.key) throw e; /* sem acesso ou sem coleta: esta loja fica fora */ }
    }
    return out;
  }
  root.N7PromoBrain = { resultadosDaSemana, ensure, summaries: () => st.data, invalidate: () => { st.at = 0; }, _state: st };
})(window);
