/* Agente de Promoções: o assistente fixo da aba Promoções.
   Lê o que o site já tem: o ESTOQUE COLETADO automaticamente (Extra Farma, com preço, custo e venda de 90 dias da rede), a base manual de estoque
   e vendas (quando existir), as campanhas salvas e a rotina semanal da loja. Faz três coisas:
   DIAGNOSTICAR (capital parado e em excesso, curva ABC, margem e alertas por categoria, no jeito de gestão de categoria das grandes redes),
   ORGANIZAR (o que está parado, vencido, repetido ou sem fim) e MONTAR (rascunhos de campanha para os próximos dias, com preço sugerido).
   Regras fixas, iguais às do resto do site e escritas aqui em um só lugar:
   - nunca aprova nem publica: só deixa rascunho; a aprovação continua sendo de uma pessoa e registrada pelo servidor;
   - preço nunca abaixo do piso de margem da campanha, termina em ,90, e sem custo não existe preço;
   - só entra em campanha item elegível: o que a coleta já separou (sem tarja, sem receita) ou, na base manual, tudo menos medicamento e saúde;
   - item com risco de ruptura nunca é promovido (reponha antes);
   - cada loja é analisada sozinha; o giro de 90 dias da coleta é da rede e é rotulado assim; não há giro por loja nem lucro por loja inventado;
   - não repete item que já está em outra campanha do mesmo período;
   - base velha não vira preço: sem estoque recente, o agente avisa e não propõe.
   Sem IA e sem chute: tudo vem de funções puras e testadas. */
(function (root) {
  "use strict";
  const DIA = 86400000;
  const LIMITES = { estoqueOkDias: 3, estoqueMaxDias: 10, coletaHoras: 36, rascunhoParadoDias: 14, itensPorCampanha: 12, horizonteDias: 7, minItens: 3 };
  const EXCLUIDAS = ["Medicamentos e saúde"];
  const VIGENTES = ["rascunho", "aprovada", "publicada"];
  const REGRAS_FIXAS = [
    "Nunca aprova nem publica. Deixa o rascunho pronto; quem aprova é uma pessoa, e o servidor registra quem e quando.",
    "Preço nunca abaixo do piso de margem da campanha, sempre terminando em ,90. Item sem custo não recebe preço.",
    "Só entram em campanha itens elegíveis: os que a coleta separou (sem tarja, sem receita) ou, na base manual, tudo menos medicamentos e saúde.",
    "Item com risco de ruptura nunca é promovido: reponha antes de anunciar.",
    "Cada loja é analisada sozinha. O giro de 90 dias da coleta é da rede inteira, e o agente diz isso: não existe giro nem lucro por loja inventado.",
    "Não repete um item que já está em outra campanha do mesmo período.",
    "Estoque antigo demais não vira preço: o agente avisa e pede uma coleta nova antes de propor."
  ];

  const P = () => root.N7Promo;
  const dia10 = v => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : "");
  const ms = iso => Date.parse(iso + "T00:00:00Z");
  const addDias = (iso, n) => new Date(ms(iso) + n * DIA).toISOString().slice(0, 10);
  const diff = (a, b) => Math.round((ms(b) - ms(a)) / DIA);
  const dow = iso => new Date(ms(iso)).getUTCDay();
  const sobrepoe = (a, b) => !!(a.inicio && a.fim && b.inicio && b.fim && a.inicio <= b.fim && b.inicio <= a.fim);
  const dm = iso => (iso ? iso.split("-").reverse().slice(0, 2).join("/") : "");
  const hojeLocal = (now = new Date()) => { const d = new Date(+now - now.getTimezoneOffset() * 60000); return d.toISOString().slice(0, 10); };
  const diaLocalDe = iso => { const t = Date.parse(iso); return Number.isFinite(t) ? hojeLocal(new Date(t)) : ""; };

  /* ---------- 1. o que o agente tem na mão ---------- */
  function fontes({ estoqueEm, cobertura, rotor, hoje, now = new Date(), temRotor = false, usaColeta = false }) {
    const out = [];
    if (temRotor) {
      const c = rotor && rotor.coletadoEm, t = c ? Date.parse(c) : NaN;
      if (!Number.isFinite(t)) out.push({ id: "rotor", nome: "Estoque coletado (Extra Farma)", estado: "sem", texto: "Ainda sem estoque coletado desta loja. A coleta automática roda depois das 22h." });
      else { const h = Math.round((+now - t) / 3600000); out.push({ id: "rotor", nome: "Estoque coletado (Extra Farma)", em: diaLocalDe(c), idade: h, estado: h <= LIMITES.coletaHoras ? "ok" : "velho", texto: (h <= LIMITES.coletaHoras ? `Coleta de ${h} hora${h === 1 ? "" : "s"} atrás` : `Coleta desatualizada: ${Math.round(h / 24)} dia(s). O agente não propõe preço com coleta velha`) + (rotor.linhas ? ` · ${rotor.linhas.toLocaleString("pt-BR")} produtos no catálogo.` : ".") }); }
    }
    const e = dia10(estoqueEm), manual = usaColeta ? "Base manual de estoque (opcional)" : "Estoque da base";
    if (!e) out.push({ id: "estoque", nome: manual, estado: usaColeta ? "ok" : "sem", texto: usaColeta ? "Sem importação manual. Não é necessária: o estoque vem da coleta automática." : "Sem estoque importado. Importe o estoque ou aguarde a coleta automática para o agente poder propor preços." });
    else {
      const d = diff(e, hoje), estado = d <= LIMITES.estoqueOkDias ? "ok" : d <= LIMITES.estoqueMaxDias ? "velho" : "vencido";
      out.push({ id: "estoque", nome: manual, em: e, idade: d, estado: usaColeta && estado === "vencido" ? "velho" : estado, texto: d <= 0 ? "Estoque de hoje." : `Estoque de ${dm(e)} (${d} dia${d === 1 ? "" : "s"}).` + (estado === "vencido" ? (usaColeta ? " Antigo: o agente usa a coleta automática." : " Velho demais para propor preço.") : estado === "velho" ? " Vale importar de novo antes de publicar." : "") });
    }
    if (cobertura && cobertura.fim) {
      const dias = diff(cobertura.inicio, cobertura.fim) + 1, atraso = diff(cobertura.fim, hoje);
      out.push({ id: "vendas", nome: usaColeta ? "Vendas da base manual (opcional)" : "Vendas da base", em: cobertura.fim, idade: atraso, estado: dias >= 60 ? (atraso <= 10 ? "ok" : "velho") : "velho", texto: `Vendas de ${dm(cobertura.inicio)} a ${dm(cobertura.fim)} (${dias} dias)` + (dias < 60 ? ": o giro de 60 dias ainda não é confiável." : atraso > 10 ? `: sem vendas novas há ${atraso} dias.` : ".") });
    } else out.push({ id: "vendas", nome: usaColeta ? "Vendas da base manual (opcional)" : "Vendas da base", estado: usaColeta ? "ok" : "sem", texto: usaColeta ? "Sem importação manual. O giro vem da coleta: vendas de 90 dias da rede." : "Sem vendas importadas: sem giro não há como separar o que sai do que encalha." });
    return out;
  }

  /* ---------- 2. organizar: o que precisa de uma decisão ---------- */
  function organizar({ campanhas = [], hoje }) {
    const L = [];
    const add = (nivel, c, titulo, texto, acao) => L.push({ nivel, id: c && c.id, nome: c && c.nome, titulo, texto, acao });
    const vig = campanhas.filter(c => VIGENTES.includes(c.status));
    campanhas.forEach(c => {
      const n = (c.itens || []).length, nome = c.nome || "Campanha sem nome";
      if (c.status === "encerrada") return;
      if (c.status === "publicada" && c.fim && c.fim < hoje) return add("alta", c, "Encerrar", `${nome} acabou em ${dm(c.fim)} e continua publicada.`, "encerrar");
      if (c.status === "aprovada" && c.inicio && c.inicio <= addDias(hoje, 1)) return add("alta", c, "Publicar", `${nome} está aprovada e começa ${c.inicio <= hoje ? "hoje ou já começou" : "amanhã"} (${dm(c.inicio)}). Falta publicar.`, "publicar");
      if (c.fim && c.inicio && c.fim < c.inicio) add("alta", c, "Datas invertidas", `${nome}: o fim (${dm(c.fim)}) vem antes do início (${dm(c.inicio)}).`, "abrir");
      else if (c.status === "rascunho" && c.fim && c.fim < hoje) add("media", c, "Rascunho vencido", `${nome} era para ${dm(c.inicio)}–${dm(c.fim)} e já passou. Ajuste as datas ou apague.`, "abrir");
      else if (c.status === "rascunho" && c.inicio && c.inicio < hoje) add("media", c, "Já deveria ter começado", `${nome} está em rascunho e o início (${dm(c.inicio)}) já passou.`, "abrir");
      if (c.status !== "publicada" && !n) add("media", c, "Sem itens", `${nome} não tem nenhum item.`, "abrir");
      if (c.status === "rascunho" && (!c.inicio || !c.fim)) add("info", c, "Sem datas", `${nome} está sem início ou fim.`, "abrir");
      const criada = dia10(c.criadoEm);
      if (c.status === "rascunho" && criada && diff(criada, hoje) >= LIMITES.rascunhoParadoDias) add("info", c, "Rascunho parado", `${nome} está em rascunho há ${diff(criada, hoje)} dias. Aprove, ajuste ou apague.`, "abrir");
    });
    /* o mesmo item em duas campanhas do mesmo período (pelo menos uma já aprovada ou publicada) */
    const vistos = new Set();
    for (let i = 0; i < vig.length; i++) for (let j = i + 1; j < vig.length; j++) {
      const a = vig[i], b = vig[j];
      if (!sobrepoe(a, b) || (a.status === "rascunho" && b.status === "rascunho")) continue;
      const ba = new Set((a.itens || []).map(x => x.b)), comuns = (b.itens || []).filter(x => ba.has(x.b));
      if (!comuns.length || vistos.has(a.id + "|" + b.id)) continue;
      vistos.add(a.id + "|" + b.id);
      add("alta", a, "Item repetido", `${comuns.length} item(ns) estão em ${a.nome || "uma campanha"} e em ${b.nome || "outra"} no mesmo período (ex.: ${String(comuns[0].d || comuns[0].b).slice(0, 40)}). Dois preços para o mesmo produto.`, "abrir");
    }
    const ordem = { alta: 0, media: 1, info: 2 };
    return L.sort((x, y) => ordem[x.nivel] - ordem[y.nivel]);
  }

  /* ---------- 3. de onde vêm os itens: um "universo" de itens normalizado ---------- */
  /* Item normalizado: { b, desc, cat, estoque, papel, capital, v60, rate60, custo, preco, origem, sug(regraId) -> { ok, por, de, piso, margem, desconto, custo } } */
  function universoDaBase(a, estoqueEm) {
    const regraDe = id => P().REGRAS[id] || P().REGRAS.padrao;
    const itens = a.items.filter(i => i.estoque > 0 && i.barras).map(i => ({
      b: i.barras, desc: i.desc, cat: i.cat, estoque: i.estoque, papel: i.papel, capital: i.capitalCusto || 0, v60: i.v60 || 0, rate60: i.rate60 || 0, custo: i.custo, preco: i.preco, origem: "base",
      sug: id => { const s = P().suggest(i, regraDe(id)); return s.ok ? { ok: true, por: s.por, de: i.preco, piso: s.piso, margem: s.margem, desconto: s.desconto, custo: i.custo } : { ok: false }; }
    }));
    const r = a.resumo || {};
    return { origem: "base", em: dia10(estoqueEm), itens, encalhados: (r.queima || 0) + (r.parados || 0), capitalEncalhado: (r.capitalQueima || 0) + (r.capitalParado || 0) };
  }
  const PAPEL_COLETA = { parado: "parado", excesso: "queima", ruptura: "ruptura" };
  function universoDaColeta(ro) {
    const lr = (ro.analise && ro.analise.lojaReal) || {}, dl = lr.usaLoja ? Math.max(lr.dias || 0, 1) : 0;
    const itens = (ro.pool || []).map(i => {
      const loja = dl && i.giroLoja != null;     /* só usa o giro da loja onde a venda dela casou com o item; no resto fica a venda da rede */
      const abc = loja ? i.abcLoja : i.abc;
      return {
      b: i.ean, desc: i.nome, cat: P().categoria(i.nome), estoque: i.saldo, papel: PAPEL_COLETA[i.status] || (abc === "A" ? "isca" : abc === "B" ? "giro" : "cauda"),
      capital: i.capital || 0, v60: loja ? (i.receitaLoja || 0) * 60 / dl : (i.receita || 0) * 60 / 90, rate60: loja ? i.giroLoja : (i.rede90 || 0) / 90, giroDaLoja: !!loja, custo: i.custo, preco: i.atual, origem: "coleta", abc, cobMin: i.cobMin,
      sug: id => { const s = i.sug && i.sug[id]; return s && s.ok ? { ok: true, por: s.por, de: s.atual, piso: s.piso, margem: s.margem, desconto: s.desconto, custo: s.custo } : { ok: false }; }
      };
    });
    const t = (ro.analise && ro.analise.totais) || {};
    return { origem: "coleta", em: diaLocalDe(ro.coletadoEm), itens, encalhados: (t.parados || 0) + (t.excesso || 0), capitalEncalhado: (t.capitalParado || 0) + (t.capitalExcesso || 0) };
  }
  /* o resumo que a Central de Inteligência lê (mesma forma do N7Promo.brainSummary), feito a partir do estoque coletado: o cérebro deixa de depender da base manual */
  function resumoCerebro(ro, base) {
    const an = ro.analise, t = an.totais, lr = an.lojaReal || {}, L = an.listas, em = diaLocalDe(ro.coletadoEm), usaLoja = !!lr.usaLoja;
    const pool = ro.pool || [], cat = nome => P().categoria(nome);
    const queima = pool.filter(i => (i.status === "parado" || i.status === "excesso") && i.sug && i.sug.queima && i.sug.queima.ok).sort((x, y) => (y.capital || 0) - (x.capital || 0));
    const atrair = pool.filter(i => i.status === "ok" && (i.abcLoja || i.abc) !== "C" && (i.abcLoja || i.abc) !== "Z" && i.sug && i.sug.padrao && i.sug.padrao.ok);
    const porCat = {}; queima.concat(atrair).forEach(i => { const k = cat(i.nome); porCat[k] = (porCat[k] || 0) + 1; });
    const margemI = i => (i.margem != null ? i.margem : i.atual > 0 && i.custo > 0 ? (i.atual - i.custo) / i.atual : 0);
    const itensMargem = (L.abaixoCusto || []).concat(L.margemBaixa || []).filter((i, k, a) => a.findIndex(x => x.ean === i.ean) === k).slice(0, 3).map(i => ({ desc: i.nome, margem: margemI(i), v90: Math.round((i.rede90 || 0) * (i.atual || 0)) }));
    const fonteTxt = `Fonte: estoque coletado em ${dm(em)}; ${usaLoja ? `giro e curva desta loja, em ${lr.dias} dia(s) de venda fechada` : "giro de 90 dias da rede (as duas lojas), pois esta loja ainda não tem venda diária suficiente"}.`;
    return Object.assign({}, base, {
      origem: "coleta", fonteTxt, vazio: false, estoqueEm: em, cobertura: { inicio: diaLocalDe(new Date(Date.parse(ro.coletadoEm) - 89 * DIA).toISOString()), fim: em, dias: 90 },
      comEstoque: t.itensComSaldo, semCusto: t.semCusto, capitalCusto: t.capitalCusto, capitalParado: t.capitalParado, capitalQueima: t.capitalExcesso, parados: t.parados, queima: t.excesso, ruptura: t.ruptura, margemMedia: t.margemPond,
      topQueima: queima.slice(0, 3).map(i => ({ desc: i.nome, estoque: i.saldo, capital: i.capital, por: i.sug.queima.por, desconto: i.sug.queima.desconto })),
      topRuptura: (L.ruptura || []).slice(0, 5).map(i => ({ desc: i.nome, estoque: i.saldo, dias: i.cobLoja != null && usaLoja ? i.cobLoja : i.cobMin, abc: i.abcLoja && usaLoja ? i.abcLoja : i.abc })),
      margemBaixa: { n: (t.abaixoCusto || 0) + (t.margemBaixaAB || 0), abaixoCusto: t.abaixoCusto || 0, itens: itensMargem },
      candidatosPorCat: porCat, nQueima: queima.length, nAtrair: atrair.length
    });
  }
  /* a fonte do resumo do cérebro: a coleta, se existe e não é mais velha que a base manual (empate: a coleta); senão a base manual */
  function resumoDaFonte(manual, ro) {
    if (!(ro && ro.disponivel && ro.analise && ro.analise.totais)) return manual;
    const em = diaLocalDe(ro.coletadoEm);
    if (manual && !manual.vazio && manual.estoqueEm && em && em < dia10(manual.estoqueEm)) return manual;
    return resumoCerebro(ro, { key: manual.key, name: manual.name, importacoes: manual.importacoes, campanhas: manual.campanhas });
  }
  /* escolhe a fonte: a coleta (se recente) e a base manual (se tiver), a que tiver o estoque mais novo; a coleta ganha o empate */
  function escolherUniverso({ a, ro, estoqueEm, hoje }) {
    const cand = [];
    if (ro && ro.disponivel && !ro.desatualizada && (ro.pool || []).length) cand.push(universoDaColeta(ro));
    if (a && a.items && a.items.length && dia10(estoqueEm)) cand.push(universoDaBase(a, estoqueEm));
    const ok = cand.filter(u => u.em && diff(u.em, hoje) <= LIMITES.estoqueMaxDias).sort((x, y) => y.em.localeCompare(x.em) || (x.origem === "coleta" ? -1 : 1));
    if (ok.length) return { universo: ok[0], bloqueio: null };
    if (ro && ro.disponivel && ro.desatualizada) return { universo: null, bloqueio: `O estoque coletado é de ${dm(diaLocalDe(ro.coletadoEm))}, de mais de ${LIMITES.coletaHoras} horas. Aguarde a próxima coleta (depois das 22h) ou importe o estoque antes de propor preços.` };
    if (ro && ro.disponivel && !(ro.pool || []).length) return { universo: null, bloqueio: "A coleta chegou, mas nenhum item elegível para promoção (sem tarja e sem receita) apareceu nela." };
    if (cand.length) { const u = cand[0]; return { universo: null, bloqueio: `O estoque é de ${dm(u.em)} (${diff(u.em, hoje)} dias). Aguarde a coleta ou importe um estoque novo antes de propor preços.` }; }
    return { universo: null, bloqueio: "Sem estoque coletado nem importado desta loja: sem estoque não há como propor preço." };
  }

  /* ---------- 4. montar: rascunhos para os próximos dias ---------- */
  function corridas(loja, hoje, horizonte) {
    const cad = (P().CADENCIA || {})[loja] || {}, por = {};
    for (let i = 1; i <= horizonte; i++) {
      const d = addDias(hoje, i);
      (cad[dow(d)] || []).forEach(tipo => { (por[tipo] = por[tipo] || []).push(d); });
    }
    const out = [];
    Object.entries(por).forEach(([tipo, ds]) => {
      let ini = ds[0], ant = ds[0];
      for (const d of ds.slice(1).concat([null])) {
        if (d && diff(ant, d) === 1) { ant = d; continue; }
        out.push({ tipo, inicio: ini, fim: ant }); ini = d; ant = d;
      }
    });
    return out.sort((a, b) => a.inicio.localeCompare(b.inicio) || a.tipo.localeCompare(b.tipo));
  }
  const PAPEIS = { "Queima de estoque": ["parado", "queima"], "Corta Preço": ["isca", "giro"], "Encarte do Mês": ["isca", "giro", "margem"] };
  function escolher(universo, def, regraId, ocupados) {
    const pap = PAPEIS[def.tipo], cats = def.cats || [];
    let pool = universo.itens.filter(i => i.estoque > 0 && i.b && !EXCLUIDAS.includes(i.cat) && !ocupados.has(i.b) && !["semcusto", "semestoque", "ruptura"].includes(i.papel) &&
      (cats.length ? cats.includes(i.cat) : true) && (pap ? pap.includes(i.papel) : true));
    pool = pool.map(i => ({ i, s: i.sug(regraId) })).filter(x => x.s.ok);
    const queima = def.tipo === "Queima de estoque";
    pool.sort((x, y) => queima ? (y.i.capital || 0) - (x.i.capital || 0) : (y.i.v60 || 0) - (x.i.v60 || 0));
    return pool.slice(0, LIMITES.itensPorCampanha);
  }
  function propor({ loja, a, ro, campanhas = [], hoje, estoqueEm }) {
    const base = { propostas: [], semItens: [], jaCobertos: [], bloqueio: null, origem: null, em: null };
    const { universo, bloqueio } = escolherUniverso({ a, ro, estoqueEm, hoje });
    if (!universo) return Object.assign(base, { bloqueio });
    base.origem = universo.origem; base.em = universo.em;
    const defs = Object.fromEntries(P().CAMPANHAS.map(c => [c.tipo, c]));
    const vig = campanhas.filter(c => VIGENTES.includes(c.status));
    const planos = corridas(loja, hoje, LIMITES.horizonteDias);
    if (universo.encalhados > 0 && !vig.some(c => c.tipo === "Queima de estoque" && (!c.fim || c.fim >= hoje)) && !planos.some(p => p.tipo === "Queima de estoque")) planos.push({ tipo: "Queima de estoque", inicio: addDias(hoje, 1), fim: addDias(hoje, 7), extra: true });
    /* a queima escolhe primeiro: liberar capital parado é o objetivo dela, e as campanhas de categoria não podem levar os itens antes */
    planos.sort((a, b) => (b.tipo === "Queima de estoque") - (a.tipo === "Queima de estoque") || a.inicio.localeCompare(b.inicio) || a.tipo.localeCompare(b.tipo));
    planos.forEach(p => {
      const cobre = vig.find(c => c.tipo === p.tipo && sobrepoe(c, p));
      if (cobre) { base.jaCobertos.push({ tipo: p.tipo, inicio: p.inicio, fim: p.fim, id: cobre.id, nome: cobre.nome, status: cobre.status }); return; }
      const def = defs[p.tipo]; if (!def) return;
      const regra = P().REGRAS[def.regra] || P().REGRAS.padrao;
      const ocupados = new Set();
      vig.filter(c => sobrepoe(c, p)).forEach(c => (c.itens || []).forEach(x => ocupados.add(x.b)));
      base.propostas.filter(q => sobrepoe(q, p)).forEach(q => q.linhas.forEach(l => ocupados.add(l.b)));
      const esc = escolher(universo, def, def.regra, ocupados);
      if (esc.length < LIMITES.minItens) { base.semItens.push({ tipo: p.tipo, inicio: p.inicio, fim: p.fim, motivo: esc.length ? `Só ${esc.length} item(ns) cumprem o piso de ${Math.round(regra.margemMin * 100)}% sem repetir outra campanha. Pouco para uma campanha.` : `Nenhum item de ${(def.cats || []).join(" e ") || "estoque"} elegível cumpre o piso de ${Math.round(regra.margemMin * 100)}% sem repetir outra campanha.` }); return; }
      const dias = diff(p.inicio, p.fim) + 1;
      const linhas = esc.map(({ i, s }) => ({ b: i.b, por: s.por, desc: i.desc, cat: i.cat, de: s.de, custo: s.custo, papel: i.papel, margem: s.margem, desconto: s.desconto, estoque: i.estoque, rate60: i.rate60, origem: i.origem, giroDaLoja: !!i.giroDaLoja }));
      const totais = P().campaignTotals(esc.map(({ i, s }) => ({ item: { custo: s.custo, rate60: i.rate60 }, por: s.por })), regra, dias);
      const motivo = p.extra ? `Há ${universo.encalhados} item(ns) de estoque parado ou encalhado${universo.capitalEncalhado ? " (R$ " + Math.round(universo.capitalEncalhado).toLocaleString("pt-BR") + " em custo)" : ""}. Nenhuma campanha de queima está planejada.` : `Faz parte da rotina da loja (${p.tipo}) e ainda não há campanha para ${dm(p.inicio)}${p.fim !== p.inicio ? "–" + dm(p.fim) : ""}.`;
      base.propostas.push({ id: p.tipo + "|" + p.inicio, nome: `${p.tipo} · ${dm(p.inicio)}${p.fim !== p.inicio ? "–" + dm(p.fim) : ""}`, tipo: p.tipo, regra: def.regra, inicio: p.inicio, fim: p.fim, linhas, totais, motivo,
        avisos: totais.semCusto ? [`${totais.semCusto} item(ns) sem custo.`] : [] });
    });
    base.propostas.sort((a, b) => a.inicio.localeCompare(b.inicio) || a.tipo.localeCompare(b.tipo));
    return base;
  }

  /* ---------- plano completo de uma loja ---------- */
  function plano({ loja, data, a, ro, rotor, temRotor, hoje, now = new Date() }) {
    hoje = hoje || hojeLocal(now);
    const campanhas = (data && data.campanhas) || [];
    const estoqueEm = data && data.estoqueEm;
    const coleta = ro && ro.disponivel ? { coletadoEm: ro.coletadoEm, linhas: ro.linhas } : rotor;
    const f = fontes({ estoqueEm, cobertura: data && data.cobertura, rotor: coleta, hoje, now, temRotor: !!(temRotor || ro), usaColeta: !!(ro && ro.disponivel && !ro.desatualizada) });
    const org = organizar({ campanhas, hoje });
    const agenda = propor({ loja, a, ro, campanhas, hoje, estoqueEm });
    const resumo = { alta: org.filter(x => x.nivel === "alta").length, propostas: agenda.propostas.length, cobertos: agenda.jaCobertos.length, semItens: agenda.semItens.length };
    return { loja, hoje, fontes: f, organizar: org, agenda, diagnostico: ro && ro.disponivel ? ro.analise : null, avisos: (a && a.avisos && !(ro && ro.disponivel) ? a.avisos : []), regras: REGRAS_FIXAS, resumo };
  }

  /* ---------- tela (só monta o texto; os botões são ligados em promocoes.js) ---------- */
  const NIVEL = { alta: ["precisa de você", "st-late"], media: ["atenção", "p1"], info: ["info", ""] };
  const ESTADO = { ok: ["em dia", "st-pub"], velho: ["atenção", "p1"], vencido: ["vencida", "st-late"], sem: ["sem dado", ""] };
  const pct = (v, d = 0) => (v == null ? "—" : (v * 100).toFixed(d).replace(".", ",") + "%");
  /* venda real da loja (fechamentos diários da coleta), com a taxa de casamento à vista para o dono conferir se o código vendido é o do estoque */
  function vendaLojaHtml(lr, h) {
    const { banner, esc, brl } = h, n = x => (x == null ? "—" : Number(x).toLocaleString("pt-BR"));
    if (!lr || lr.motivo === "sem-fechamentos") return `<div class="panel">${banner("chart", "Venda real desta loja", "fechamentos diários da coleta")}<div class="panel-body"><p class="src">Ainda não há venda diária fechada desta loja na coleta (conta o fechamento das 22h). Enquanto isso o giro usado é o da rede, de 90 dias.</p></div></div>`;
    const c = lr.casamento || {}, cp = c.valorCasadoPct, por = (a, b) => (a || 0) + " por código · " + (b || 0) + " por descrição";
    const cab = `<p class="src"><b>${lr.dias} dia(s) fechado(s)</b> (${esc(dm(lr.desde))} a ${esc(dm(lr.ate))}) · venda média de ${brl(lr.receitaDia)} por dia · casamento com o estoque: <b>${pct(cp)}</b> do valor vendido (${por(c.porCodigo, c.porDescricao)}${c.naoCasou ? `, ${c.naoCasou} sem par` : ""}).</p>`;
    const nc = (lr.naoCasados || []).length ? `<p class="lbl">Vendidos sem par no estoque (maior valor)</p><div class="table-wrap"><table><thead><tr><th>Produto</th><th>Código vendido</th><th class="num">Vendido</th></tr></thead><tbody>${lr.naoCasados.map(x => `<tr><td>${esc(String(x.nome).slice(0, 48))}</td><td>${esc(x.codigo)}</td><td class="num">${brl(x.reais)}</td></tr>`).join("")}</tbody></table></div>` : "";
    if (!lr.ativo) return `<div class="panel">${banner("chart", "Venda real desta loja", "ainda não vale para a análise")}<div class="panel-body">${cab}<p class="notice">Só ${pct(cp)} do valor vendido casou com um item do estoque, abaixo dos 60% necessários. A análise segue com o giro da rede, e não mistura meia venda da loja. Se o código vendido (coluna "Código vendido") não é o código de barras do estoque, a coleta precisa trazer o código de barras junto.</p>${nc}</div></div>`;
    const aviso = !lr.usaLoja ? `<p class="notice info">Menos de 7 dias fechados: a venda aparece aqui, mas o diagnóstico ainda usa o giro da rede.</p>` : lr.confianca === "media" ? `<p class="src">Base de ${lr.dias} dias: confiança média. Passa a boa com 21 dias.</p>` : "";
    const k = `<div class="mrow"><span>Margem bruta real</span><b>${lr.margemReal == null ? "—" : pct(lr.margemReal, 1)}</b></div><div class="mrow"><span>GMROI estimado (anualizado)</span><b>${lr.gmroi == null ? "precisa de 14 dias" : lr.gmroi.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}</b></div>`;
    const tab = (t, l, col) => l && l.length ? `<p class="lbl">${esc(t)}</p><div class="table-wrap"><table><thead><tr><th>Produto</th><th class="num">Unid.</th><th class="num">Vendido</th><th class="num">Saldo</th><th class="num">Cobertura</th></tr></thead><tbody>${l.map(i => `<tr><td>${esc(String(i.nome).slice(0, 48))}<div class="src">curva ${esc(i.abc)} da loja</div></td><td class="num">${n(i.un)}</td><td class="num">${brl(i.reais)}</td><td class="num">${n(i.saldo)}</td><td class="num">${i.cob == null ? (i.saldo > 0 ? "—" : "zerado") : i.cob + " d"}</td></tr>`).join("")}</tbody></table></div>` : "";
    return `<div class="panel">${banner("chart", "Venda real desta loja", "só desta loja, dos fechamentos diários")}<div class="panel-body">${cab}${aviso}${k}${tab("Ruptura real: A ou B com saldo para 7 dias ou menos", lr.rupturaReal)}${tab("Mais vendidos", lr.topVendidos)}${nc}</div></div>`;
  }
  function diagnosticoHtml(d, h) {
    const { banner, esc, brl, kpi } = h, t = d.totais, k = kpi || ((a, b, c) => `<div class="mrow"><span>${a}</span><b>${b}</b></div>`);
    const kp = `<div class="kpis">${k("Capital em estoque", brl(t.capitalCusto), `a custo · ${t.itensComSaldo.toLocaleString("pt-BR")} itens com saldo${t.semCusto ? ` · ${t.semCusto} sem custo` : ""}`, "money")}
      ${k("Parado (sem venda em 90 dias)", brl(t.capitalParado), `${pct(t.capitalParadoPct)} do capital · ${t.parados} itens`, "bell", t.capitalParadoPct >= 0.1 ? "red" : "")}
      ${k("Excesso certo", brl(t.capitalExcesso), `${pct(t.capitalExcessoPct)} do capital · ${t.excesso} itens com mais de ${d.base.excessoDias} dias de cobertura`, "target", t.capitalExcessoPct >= 0.1 ? "red" : "")}
      ${k("Margem do sortimento", pct(t.margemPond, 1), `ponderada pela receita estimada · ${t.abaixoCusto} com preço abaixo do custo`, "chart", t.margemPond != null && t.margemPond < 0.2 ? "red" : "green")}</div>`;
    const leit = d.leituras.length ? `<ul class="plain">${d.leituras.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : `<p class="src">Sem alertas relevantes nesta coleta.</p>`;
    const abc = `<div class="table-wrap"><table><thead><tr><th>Curva</th><th class="num">Itens</th><th class="num">Receita estimada</th><th class="num">Capital</th><th class="num">% do capital</th></tr></thead><tbody>${["A", "B", "C", "Z"].map(c => { const x = d.abc[c]; return `<tr><td><b>${c === "Z" ? "Sem giro" : c}</b></td><td class="num">${x.itens.toLocaleString("pt-BR")} (${pct(x.itensPct)})</td><td class="num">${c === "Z" ? "—" : pct(x.receitaPct)}</td><td class="num">${brl(x.capital)}</td><td class="num">${pct(x.capitalPct)}</td></tr>`; }).join("")}</tbody></table></div>
      <p class="src">Curva pela receita estimada (venda da rede em 90 dias × preço em vigor): A até 80%, B até 95%, C o resto. Sem giro = nenhuma venda em 90 dias.</p>`;
    const cats = `<div class="table-wrap"><table><thead><tr><th>Categoria</th><th class="num">Capital</th><th class="num">Parado</th><th class="num">Excesso</th><th class="num">Margem</th><th class="num">Itens A</th><th class="num">Ruptura</th></tr></thead><tbody>${d.categorias.map(c => `<tr><td><b>${esc(c.nome)}</b><div class="src">${pct(c.capitalPct)} do capital · ${c.itens.toLocaleString("pt-BR")} itens</div></td><td class="num">${brl(c.capital)}</td><td class="num">${pct(c.paradoPct)}</td><td class="num">${pct(c.excessoPct)}</td><td class="num">${pct(c.margemPond, 1)}</td><td class="num">${c.itensA}</td><td class="num">${c.ruptura || "—"}</td></tr>`).join("")}</tbody></table></div>`;
    const lista = (titulo, itens, col) => itens.length ? `<p class="lbl">${esc(titulo)} (${itens.length})</p><div class="table-wrap"><table><thead><tr><th>Produto</th><th class="num">Saldo</th>${col.map(c => `<th class="num">${esc(c[0])}</th>`).join("")}</tr></thead><tbody>${itens.slice(0, 8).map(i => `<tr><td>${esc(String(i.nome).slice(0, 52))}<div class="src">${esc(i.categoria)} · curva ${esc(i.abc)}</div></td><td class="num">${i.saldo.toLocaleString("pt-BR")}</td>${col.map(c => `<td class="num">${c[1](i)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : "";
    const L = d.listas;
    const listas = lista("Capital parado", L.parados, [["Capital", i => brl(i.capital)], ["Preço", i => (i.atual ? brl(i.atual) : "—")]]) +
      lista("Excesso certo", L.excesso, [["Cobertura mín.", i => i.cobMin.toLocaleString("pt-BR") + " d"], ["Capital", i => brl(i.capital)]]) +
      lista("Risco de ruptura em item A ou B: reponha antes de promover", L.ruptura, [["Cobertura mín.", i => i.cobMin + " d"], ["Venda 90d (rede)", i => i.rede90.toLocaleString("pt-BR")]]) +
      lista("Preço em vigor abaixo do último custo", L.abaixoCusto, [["Preço", i => brl(i.atual)], ["Custo", i => brl(i.custo)]]) +
      lista("Margem abaixo de 10% em item A ou B", L.margemBaixa, [["Preço", i => brl(i.atual)], ["Margem", i => pct(i.margem, 1)]]);
    return vendaLojaHtml(d.lojaReal, h) + `<div class="panel">${banner("chart", "Diagnóstico do estoque", "gestão de categoria, só desta loja")}<div class="panel-body">${kp}<p class="lbl">O que a análise diz</p>${leit}</div></div>
      <div class="grid g2"><div class="panel">${banner("list", "Curva ABC", "onde está a receita e onde está o capital")}<div class="panel-body">${abc}</div></div>
        <div class="panel">${banner("tag", "Categorias", "as 12 com mais capital")}<div class="panel-body">${cats}</div></div></div>
      <div class="panel">${banner("alert", "Listas de trabalho", "o que conferir primeiro")}<div class="panel-body">${listas || `<p class="src">Nenhuma lista com itens nesta coleta.</p>`}</div></div>
      <p class="src">Método: o giro de 90 dias vem da rede inteira (as duas lojas), enquanto o estoque é desta loja. Por isso a cobertura é "mínima" (estoque da loja contra a venda de toda a rede): se já passa de ${d.base.excessoDias} dias, o excesso é certo; ruptura é um alerta para conferir. Quando há venda diária fechada da loja com casamento suficiente (painel acima), giro, cobertura, curva e ruptura passam a ser os da loja; sem isso a análise não inventa giro nem lucro por loja.</p>`;
  }
  function html(pl, h) {
    const { banner, esc, brl } = h, r = pl.resumo, ag = pl.agenda;
    const origem = ag.origem === "coleta" ? "estoque coletado automaticamente" : ag.origem === "base" ? "base manual de estoque" : "";
    const resumo = `<div class="panel"><div class="panel-body"><p><b>${r.alta ? `${r.alta} coisa(s) precisam de você` : "Nada urgente na organização"}.</b> ${r.propostas ? `${r.propostas} rascunho(s) pronto(s) para montar` : "Nenhum rascunho novo a montar agora"}${r.cobertos ? ` · ${r.cobertos} campanha(s) da rotina já existem` : ""}.</p>
      <p class="src">O agente só propõe: nada é aprovado nem publicado sem você. ${origem ? `Propostas feitas com o ${esc(origem)} de ${esc(dm(ag.em))}. ` : ""}Dados de ${esc(pl.hoje.split("-").reverse().join("/"))}.</p></div></div>`;
    const fon = `<div class="panel">${banner("list", "O que o agente tem na mão", "fontes e a idade de cada uma")}<div class="panel-body">${pl.fontes.map(f => `<div class="mrow"><span>${esc(f.nome)}<br><small class="src">${esc(f.texto)}</small></span><span class="badge ${ESTADO[f.estado][1]}">${ESTADO[f.estado][0]}</span></div>`).join("")}${pl.avisos.map(t => `<p class="notice info">${esc(t)}</p>`).join("")}</div></div>`;
    const org = `<div class="panel">${banner("bell", "Organização", pl.organizar.length ? `${pl.organizar.length} ponto(s)` : "tudo em ordem")}<div class="panel-body">${pl.organizar.length ? pl.organizar.map(o => `<div class="mrow"><span><b>${esc(o.titulo)}</b> <span class="badge ${NIVEL[o.nivel][1]}">${NIVEL[o.nivel][0]}</span><br><small class="src">${esc(o.texto)}</small></span>${o.id ? `<span><button type="button" class="btn sm" data-ag-abrir="${esc(o.id)}">Abrir</button></span>` : ""}</div>`).join("") : `<p class="src">Nenhuma campanha vencida, repetida, sem item ou esperando publicação.</p>`}</div></div>`;
    const props = ag.bloqueio ? `<p class="notice">${esc(ag.bloqueio)}</p>` : ag.propostas.length ? ag.propostas.map((p, i) => `<div class="ag-prop"><div class="mrow"><span><b>${esc(p.nome)}</b><br><small class="src">${esc(p.motivo)}</small></span><span><button type="button" class="btn sm primary" data-ag-montar="${i}">Montar rascunho</button></span></div>
        <div class="table-wrap"><table><thead><tr><th>Produto</th><th class="num">De</th><th class="num">Por</th><th class="num">Margem</th></tr></thead><tbody>${p.linhas.slice(0, 5).map(l => `<tr><td>${esc(String(l.desc).slice(0, 48))}</td><td class="num">${brl(l.de)}</td><td class="num"><b>${brl(l.por)}</b></td><td class="num">${Math.round(l.margem * 100)}%</td></tr>`).join("")}</tbody></table></div>
        <p class="src">${p.linhas.length} item(ns) · margem base ${p.totais.margemBase == null ? "sem dado" : Math.round(p.totais.margemBase * 100) + "%"} · a base de unidades é ${p.linhas.every(l => l.giroDaLoja) ? "o giro desta loja nos dias fechados" : p.linhas.some(l => l.giroDaLoja) ? "o giro desta loja onde a venda casou com o estoque e o da rede (90 dias) no resto" : "o giro de 90 dias da rede"}, não uma previsão de aumento de venda.${p.avisos.length ? " " + esc(p.avisos.join(" ")) : ""}</p></div>`).join("") : `<p class="src">Nenhuma campanha nova a montar para os próximos ${LIMITES.horizonteDias} dias.</p>`;
    const sem = ag.semItens.map(s => `<p class="notice info"><b>${esc(s.tipo)} · ${esc(dm(s.inicio))}</b>: ${esc(s.motivo)}</p>`).join("");
    const cob = ag.jaCobertos.length ? `<p class="lbl">Já na rotina</p><ul class="plain">${ag.jaCobertos.map(c => `<li>${esc(c.tipo)} · ${esc(dm(c.inicio))}${c.fim !== c.inicio ? "–" + esc(dm(c.fim)) : ""}: ${esc(c.nome || "campanha")} (${esc(c.status)})</li>`).join("")}</ul>` : "";
    const montar = `<div class="panel">${banner("tag", "Campanhas para os próximos dias", "rascunhos montados pelas regras da loja")}<div class="panel-body">${props}${sem}${cob}</div></div>`;
    const reg = `<div class="panel">${banner("shield", "Regras que o agente segue", "fixas, valem sempre")}<div class="panel-body"><ul class="plain">${pl.regras.map(t => `<li>${esc(t)}</li>`).join("")}</ul></div></div>`;
    return resumo + org + montar + (pl.diagnostico ? diagnosticoHtml(pl.diagnostico, h) : "") + fon + reg;
  }

  root.N7PromoAgente = { LIMITES, EXCLUIDAS, REGRAS_FIXAS, fontes, organizar, propor, plano, html, corridas, hojeLocal, escolherUniverso, universoDaColeta, universoDaBase, diagnosticoHtml, vendaLojaHtml, resumoCerebro, resumoDaFonte };
})(typeof window !== "undefined" ? window : globalThis);
