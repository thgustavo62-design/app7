/* Agente de Promoções: o assistente fixo da aba Promoções.
   Lê o que o site já tem (estoque e vendas da base, última coleta do Rotor, campanhas e a rotina semanal da loja) e faz duas coisas:
   ORGANIZAR (o que está parado, vencido, repetido ou sem fim) e MONTAR (rascunhos de campanha para os próximos dias, com preço sugerido).
   Regras fixas, iguais às do resto do site e escritas aqui em um só lugar:
   - nunca aprova nem publica: só deixa rascunho; a aprovação continua sendo de uma pessoa e registrada pelo servidor;
   - preço nunca abaixo do piso de margem da campanha, termina em ,90, e sem custo não existe preço (usa N7Promo.suggest);
   - medicamento e saúde ficam de fora das propostas (publicidade de farmácia é regulada); o Rotor já exclui tarja e receita;
   - cada loja é analisada sozinha; nada de dado de uma loja entra na outra;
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
    "Medicamentos e saúde ficam fora das propostas (publicidade de farmácia é regulada). Itens com tarja, controle ou receita também.",
    "Cada loja é analisada sozinha: estoque, preço e campanhas de uma nunca entram na outra.",
    "Não repete um item que já está em outra campanha do mesmo período.",
    "Estoque antigo demais não vira preço: o agente avisa e pede uma base nova antes de propor."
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

  /* ---------- 1. o que o agente tem na mão ---------- */
  function fontes({ estoqueEm, cobertura, rotor, hoje, now = new Date(), temRotor = false }) {
    const out = [];
    const e = dia10(estoqueEm);
    if (!e) out.push({ id: "estoque", nome: "Estoque da base", estado: "sem", texto: "Sem estoque importado. Importe o estoque para o agente poder propor preços." });
    else {
      const d = diff(e, hoje), estado = d <= LIMITES.estoqueOkDias ? "ok" : d <= LIMITES.estoqueMaxDias ? "velho" : "vencido";
      out.push({ id: "estoque", nome: "Estoque da base", em: e, idade: d, estado, texto: d <= 0 ? "Estoque de hoje." : `Estoque de ${dm(e)} (${d} dia${d === 1 ? "" : "s"}).` + (estado === "vencido" ? " Velho demais para propor preço." : estado === "velho" ? " Vale importar de novo antes de publicar." : "") });
    }
    if (cobertura && cobertura.fim) {
      const dias = diff(cobertura.inicio, cobertura.fim) + 1, atraso = diff(cobertura.fim, hoje);
      out.push({ id: "vendas", nome: "Vendas da base", em: cobertura.fim, idade: atraso, estado: dias >= 60 ? (atraso <= 10 ? "ok" : "velho") : "velho", texto: `Vendas de ${dm(cobertura.inicio)} a ${dm(cobertura.fim)} (${dias} dias)` + (dias < 60 ? ": o giro de 60 dias ainda não é confiável." : atraso > 10 ? `: sem vendas novas há ${atraso} dias.` : ".") });
    } else out.push({ id: "vendas", nome: "Vendas da base", estado: "sem", texto: "Sem vendas importadas: sem giro não há como separar o que sai do que encalha." });
    if (temRotor) {
      const c = rotor && rotor.coletadoEm, t = c ? Date.parse(c) : NaN;
      if (!Number.isFinite(t)) out.push({ id: "rotor", nome: "Coleta automática (Rotor)", estado: "sem", texto: "Ainda sem coleta automática desta loja." });
      else { const h = Math.round((+now - t) / 3600000); out.push({ id: "rotor", nome: "Coleta automática (Rotor)", em: dia10(c), idade: h, estado: h <= LIMITES.coletaHoras ? "ok" : "velho", texto: h <= LIMITES.coletaHoras ? `Coleta de ${h} hora${h === 1 ? "" : "s"} atrás.` : `Coleta desatualizada: ${Math.round(h / 24)} dia(s). O Rotor não propõe com coleta velha.` }); }
    }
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

  /* ---------- 3. montar: rascunhos para os próximos dias ---------- */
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
  const PAPEIS = {
    "Queima de estoque": ["parado", "queima"], "Corta Preço": ["isca", "giro"], "Encarte do Mês": ["isca", "giro", "margem"]
  };
  function escolher(a, def, regra, ocupados) {
    const pap = PAPEIS[def.tipo], cats = def.cats || [];
    let pool = a.items.filter(i => i.estoque > 0 && i.barras && !EXCLUIDAS.includes(i.cat) && !ocupados.has(i.barras) && i.papel !== "semcusto" && i.papel !== "semestoque" &&
      (cats.length ? cats.includes(i.cat) : true) && (pap ? pap.includes(i.papel) : true));
    pool = pool.map(i => ({ i, s: P().suggest(i, regra) })).filter(x => x.s.ok);
    const queima = def.tipo === "Queima de estoque";
    pool.sort((x, y) => queima ? (y.i.capitalCusto || 0) - (x.i.capitalCusto || 0) : (y.i.v60 || 0) - (x.i.v60 || 0));
    return pool.slice(0, LIMITES.itensPorCampanha);
  }
  function propor({ loja, a, campanhas = [], hoje, estoqueEm }) {
    const base = { propostas: [], semItens: [], jaCobertos: [], bloqueio: null };
    if (!a || !a.items || !a.items.length) return Object.assign(base, { bloqueio: "Sem base de vendas e estoque desta loja: importe os arquivos para o agente poder propor." });
    const e = dia10(estoqueEm);
    if (!e) return Object.assign(base, { bloqueio: "Sem estoque importado: sem estoque não há como propor preço." });
    if (diff(e, hoje) > LIMITES.estoqueMaxDias) return Object.assign(base, { bloqueio: `O estoque é de ${dm(e)} (${diff(e, hoje)} dias). Importe um estoque novo antes de propor preços.` });
    const defs = Object.fromEntries(P().CAMPANHAS.map(c => [c.tipo, c]));
    const vig = campanhas.filter(c => VIGENTES.includes(c.status));
    const planos = corridas(loja, hoje, LIMITES.horizonteDias);
    const parado = a.resumo ? (a.resumo.queima || 0) + (a.resumo.parados || 0) : 0, capitalParado = a.resumo ? (a.resumo.capitalQueima || 0) + (a.resumo.capitalParado || 0) : 0;
    if (parado > 0 && !vig.some(c => c.tipo === "Queima de estoque" && (!c.fim || c.fim >= hoje)) && !planos.some(p => p.tipo === "Queima de estoque")) planos.push({ tipo: "Queima de estoque", inicio: addDias(hoje, 1), fim: addDias(hoje, 7), extra: true });
    const novosOcupados = {};            /* itens já escolhidos por outras propostas deste mesmo plano, por período */
    planos.forEach(p => {
      const cobre = vig.find(c => c.tipo === p.tipo && sobrepoe(c, p));
      if (cobre) { base.jaCobertos.push({ tipo: p.tipo, inicio: p.inicio, fim: p.fim, id: cobre.id, nome: cobre.nome, status: cobre.status }); return; }
      const def = defs[p.tipo]; if (!def) return;
      const regra = P().REGRAS[def.regra] || P().REGRAS.padrao;
      const ocupados = new Set();
      vig.filter(c => sobrepoe(c, p)).forEach(c => (c.itens || []).forEach(x => ocupados.add(x.b)));
      base.propostas.filter(q => sobrepoe(q, p)).forEach(q => q.linhas.forEach(l => ocupados.add(l.b)));
      const esc = escolher(a, def, regra, ocupados);
      if (esc.length < LIMITES.minItens) { base.semItens.push({ tipo: p.tipo, inicio: p.inicio, fim: p.fim, motivo: esc.length ? `Só ${esc.length} item(ns) cumprem o piso de ${Math.round(regra.margemMin * 100)}% sem repetir outra campanha. Pouco para uma campanha.` : `Nenhum item de ${(def.cats || []).join(" e ") || "estoque"} cumpre o piso de ${Math.round(regra.margemMin * 100)}% sem repetir outra campanha.` }); return; }
      const dias = diff(p.inicio, p.fim) + 1, linhas = esc.map(({ i, s }) => ({ b: i.barras, por: s.por, desc: i.desc, cat: i.cat, de: i.preco, custo: i.custo, papel: i.papel, margem: s.margem, desconto: s.desconto }));
      const totais = P().campaignTotals(esc.map(({ i, s }) => ({ item: i, por: s.por })), regra, dias);
      const motivo = p.extra ? `Há ${parado} item(ns) de estoque parado ou encalhado${capitalParado ? " (R$ " + Math.round(capitalParado).toLocaleString("pt-BR") + " em custo)" : ""}. Nenhuma campanha de queima está planejada.` : `Faz parte da rotina da loja (${p.tipo}) e ainda não há campanha para ${dm(p.inicio)}${p.fim !== p.inicio ? "–" + dm(p.fim) : ""}.`;
      base.propostas.push({ id: p.tipo + "|" + p.inicio, nome: `${p.tipo} · ${dm(p.inicio)}${p.fim !== p.inicio ? "–" + dm(p.fim) : ""}`, tipo: p.tipo, regra: def.regra, inicio: p.inicio, fim: p.fim, linhas, totais, motivo,
        avisos: totais.semCusto ? [`${totais.semCusto} item(ns) sem custo.`] : [] });
    });
    return base;
  }

  /* ---------- plano completo de uma loja ---------- */
  function plano({ loja, data, a, rotor, temRotor, hoje, now = new Date() }) {
    hoje = hoje || hojeLocal(now);
    const campanhas = (data && data.campanhas) || [];
    const f = fontes({ estoqueEm: data && data.estoqueEm, cobertura: data && data.cobertura, rotor, hoje, now, temRotor: !!temRotor });
    const org = organizar({ campanhas, hoje });
    const agenda = propor({ loja, a, campanhas, hoje, estoqueEm: data && data.estoqueEm });
    const resumo = { alta: org.filter(x => x.nivel === "alta").length, propostas: agenda.propostas.length, cobertos: agenda.jaCobertos.length, semItens: agenda.semItens.length };
    return { loja, hoje, fontes: f, organizar: org, agenda, avisos: (a && a.avisos) || [], regras: REGRAS_FIXAS, resumo };
  }

  /* ---------- tela (só monta o texto; os botões são ligados em promocoes.js) ---------- */
  const NIVEL = { alta: ["precisa de você", "st-late"], media: ["atenção", "p1"], info: ["info", ""] };
  const ESTADO = { ok: ["em dia", "st-pub"], velho: ["atenção", "p1"], vencido: ["vencida", "st-late"], sem: ["sem dado", ""] };
  function html(pl, h) {
    const { banner, esc, brl } = h, r = pl.resumo;
    const resumo = `<div class="panel"><div class="panel-body"><p><b>${r.alta ? `${r.alta} coisa(s) precisam de você` : "Nada urgente na organização"}.</b> ${r.propostas ? `${r.propostas} rascunho(s) pronto(s) para montar` : "Nenhum rascunho novo a montar agora"}${r.cobertos ? ` · ${r.cobertos} campanha(s) da rotina já existem` : ""}.</p>
      <p class="src">O agente só propõe: nada é aprovado nem publicado sem você. Dados de ${esc(pl.hoje.split("-").reverse().join("/"))}.</p></div></div>`;
    const fon = `<div class="panel">${banner("list", "O que o agente tem na mão", "fontes e a idade de cada uma")}<div class="panel-body">${pl.fontes.map(f => `<div class="mrow"><span>${esc(f.nome)}<br><small class="src">${esc(f.texto)}</small></span><span class="badge ${ESTADO[f.estado][1]}">${ESTADO[f.estado][0]}</span></div>`).join("")}${pl.avisos.map(t => `<p class="notice info">${esc(t)}</p>`).join("")}</div></div>`;
    const org = `<div class="panel">${banner("bell", "Organização", pl.organizar.length ? `${pl.organizar.length} ponto(s)` : "tudo em ordem")}<div class="panel-body">${pl.organizar.length ? pl.organizar.map(o => `<div class="mrow"><span><b>${esc(o.titulo)}</b> <span class="badge ${NIVEL[o.nivel][1]}">${NIVEL[o.nivel][0]}</span><br><small class="src">${esc(o.texto)}</small></span>${o.id ? `<span><button type="button" class="btn sm" data-ag-abrir="${esc(o.id)}">Abrir</button></span>` : ""}</div>`).join("") : `<p class="src">Nenhuma campanha vencida, repetida, sem item ou esperando publicação.</p>`}</div></div>`;
    const ag = pl.agenda;
    const props = ag.bloqueio ? `<p class="notice">${esc(ag.bloqueio)}</p>` : ag.propostas.length ? ag.propostas.map((p, i) => `<div class="ag-prop"><div class="mrow"><span><b>${esc(p.nome)}</b><br><small class="src">${esc(p.motivo)}</small></span><span><button type="button" class="btn sm primary" data-ag-montar="${i}">Montar rascunho</button></span></div>
        <div class="table-wrap"><table><thead><tr><th>Produto</th><th class="num">De</th><th class="num">Por</th><th class="num">Margem</th></tr></thead><tbody>${p.linhas.slice(0, 5).map(l => `<tr><td>${esc(String(l.desc).slice(0, 48))}</td><td class="num">${brl(l.de)}</td><td class="num"><b>${brl(l.por)}</b></td><td class="num">${Math.round(l.margem * 100)}%</td></tr>`).join("")}</tbody></table></div>
        <p class="src">${p.linhas.length} item(ns) · margem base ${p.totais.margemBase == null ? "sem dado" : Math.round(p.totais.margemBase * 100) + "%"} · a base de unidades é o giro de 60 dias, não uma previsão de aumento de venda.${p.avisos.length ? " " + esc(p.avisos.join(" ")) : ""}</p></div>`).join("") : `<p class="src">Nenhuma campanha nova a montar para os próximos ${LIMITES.horizonteDias} dias.</p>`;
    const sem = ag.semItens.map(s => `<p class="notice info"><b>${esc(s.tipo)} · ${esc(dm(s.inicio))}</b>: ${esc(s.motivo)}</p>`).join("");
    const cob = ag.jaCobertos.length ? `<p class="lbl">Já na rotina</p><ul class="plain">${ag.jaCobertos.map(c => `<li>${esc(c.tipo)} · ${esc(dm(c.inicio))}${c.fim !== c.inicio ? "–" + esc(dm(c.fim)) : ""}: ${esc(c.nome || "campanha")} (${esc(c.status)})</li>`).join("")}</ul>` : "";
    const montar = `<div class="panel">${banner("tag", "Campanhas para os próximos dias", "rascunhos montados pelas regras da loja")}<div class="panel-body">${props}${sem}${cob}</div></div>`;
    const reg = `<div class="panel">${banner("shield", "Regras que o agente segue", "fixas, valem sempre")}<div class="panel-body"><ul class="plain">${pl.regras.map(t => `<li>${esc(t)}</li>`).join("")}</ul></div></div>`;
    return resumo + org + montar + fon + reg;
  }

  root.N7PromoAgente = { LIMITES, EXCLUIDAS, REGRAS_FIXAS, fontes, organizar, propor, plano, html, corridas, hojeLocal };
})(typeof window !== "undefined" ? window : globalThis);
