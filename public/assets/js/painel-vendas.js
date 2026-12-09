'use strict';
/* Carrega apenas os dois tipos de leitura que a conta já pode fazer no App7. */
(function (root) {
  const IDS = Object.freeze({M: 3, F: 4});
  let dados = [], lojas = {}, hoje = null, falha = false, pendente = null, renovarEm = 0;
  const fmtHora = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23'
  });
  function fechado(r) {
    if (!r || ![3, 4].includes(r.loja) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(r.dia) || !Number.isFinite(Date.parse(r.capturadoEm))) return false;
    const p = Object.fromEntries(fmtHora.formatToParts(new Date(r.capturadoEm)).map(x => [x.type, x.value]));
    const local = p.year + '-' + p.month + '-' + p.day;
    return local > r.dia || (local === r.dia && Number(p.hour) >= 22);
  }
  async function buscar(q = '') {
    const r = await fetch('/api/coletavendas' + q, {cache: 'no-store', credentials: 'same-origin'});
    if (!r.ok) throw new Error("Coleta de vendas indisponível (" + r.status + ").");
    const data = await r.json();
    if (!Array.isArray(data.dados)) throw new Error("Resposta inválida da coleta de vendas.");
    return {hoje: data.hoje, lojas: data.lojas || {}, dados: data.dados.filter(fechado)};
  }
  function ensure(onReady) {
    if (pendente || Date.now() < renovarEm) return pendente;
    const antes = JSON.stringify(dados);
    pendente = buscar().then(r => { dados = r.dados; hoje = r.hoje; lojas = r.lojas; falha = false; })
      .catch(() => { falha = true; }).finally(() => {
        pendente = null;
        renovarEm = Date.now() + 30000;
        if (onReady && antes !== JSON.stringify(dados)) onReady();
      });
    return pendente;
  }
  const latest = key => IDS[key] ? dados.find(r => r.loja === IDS[key]) : undefined;
  async function detalhe(key) {
    await ensure();
    const r = latest(key);
    return r ? detalheDoDia(r) : null;
  }
  const iso = d => d.toISOString().slice(0, 10);
  const dataValida = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    Number.isFinite(Date.parse(d)) && iso(new Date(d)) === d;
  const localHoje = () => {
    const p = Object.fromEntries(fmtHora.formatToParts(new Date()).map(x => [x.type, x.value]));
    return p.year + '-' + p.month + '-' + p.day;
  };
  function diaMais(d, n) {
    const t = new Date(d + 'T00:00:00Z');
    t.setUTCDate(t.getUTCDate() + n);
    return iso(t);
  }
  function segunda(d) {
    return diaMais(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7));
  }
  function selecionar(rows, key, modo, dia) {
    if (!IDS[key] || !dataValida(dia) || !['dia', 'semana'].includes(modo)) return [];
    const inicio = modo === 'semana' ? segunda(dia) : dia;
    const byDay = new Map();
    for (const r of rows) {
      if (r.loja !== IDS[key] || !dataValida(r.dia) || !fechado(r) ||
          !Number.isSafeInteger(r.totalCentavos) || !Number.isSafeInteger(r.compras)) continue;
      const anterior = byDay.get(r.dia);
      if (!anterior || Date.parse(r.capturadoEm) > Date.parse(anterior.capturadoEm)) byDay.set(r.dia, r);
    }
    return Array.from({length: modo === 'semana' ? 7 : 1}, (_, i) => {
      const dia = diaMais(inicio, i);
      return {dia, resumo: byDay.get(dia) || null};
    });
  }
  const detalhes = new Map();
  function detalheDoDia(r) {
    const cacheKey = [r.loja, r.dia, r.capturadoEm].join(':');
    if (!detalhes.has(cacheKey)) {
      if (detalhes.size >= 120) detalhes.delete(detalhes.keys().next().value);
      detalhes.set(cacheKey, buscar('?' + new URLSearchParams({loja:r.loja, dia:r.dia})).then(x => {
        const d = x.dados.find(d => d.loja === r.loja && d.dia === r.dia && d.capturadoEm === r.capturadoEm);
        if (!d || !Array.isArray(d.produtos) || !Array.isArray(d.categorias)) throw new Error("Detalhe do fechamento indisponível.");
        return d;
      }).catch(err => { detalhes.delete(cacheKey); throw err; }));
    }
    return detalhes.get(cacheKey);
  }
  function agrupar(dias) {
    const produtos = new Map(), categorias = new Map();
    const somar = (map, id, item) => {
      const anterior = map.get(id);
      map.set(id, {...item, centavos:(anterior?.centavos || 0) + item.centavos, unidades:(anterior?.unidades || 0) + item.unidades});
    };
    let totalCentavos = 0, compras = 0, confirmados = 0, detalhados = 0;
    for (const {resumo, detalhe} of dias) {
      if (!resumo) continue;
      confirmados++;
      totalCentavos += resumo.totalCentavos;
      compras += resumo.compras;
      if (!detalhe) continue;
      detalhados++;
      for (const p of detalhe.produtos) if (p.tipo === 'produto') somar(produtos, p.codigo, p);
      for (const c of detalhe.categorias) somar(categorias, c.nome, c);
    }
    return {dias, confirmados, detalhados, totalCentavos, compras,
      ticketCentavos: compras ? Math.round(totalCentavos / compras) : null,
      produtos: [...produtos.values()], categorias: [...categorias.values()]};
  }
  async function periodos(key) {
    await ensure();
    const dias = [...new Set(dados.filter(r => r.loja === IDS[key]).map(r => r.dia))].sort().reverse();
    const atual = dataValida(hoje) ? hoje : localHoje();
    const datas = new Set(dias);
    const semanaCompleta = [...new Set(dias.map(segunda))].find(inicio => Array.from({length: 7}, (_, i) => diaMais(inicio,i)).every(x => datas.has(x)));
    return {atual, dias, semanaCompleta, falha, permitida: !!IDS[key] && Object.hasOwn(lojas, IDS[key])};
  }
  async function periodo(key, modo, dia) {
    const dias = selecionar(dados, key, modo, dia);
    return agrupar(await Promise.all(dias.map(async d => {
      if (!d.resumo) return d;
      try { return {...d, detalhe: await detalheDoDia(d.resumo)}; }
      catch { return d; }
    })));
  }
  function conciliarSemanas(origem, fechamentos) {
    const semanas = new Map(), out = [...origem];
    const keys = {3:'M', 4:'F'};
    for (const r of fechamentos.filter(fechado)) {
      const dia = new Date(r.dia + 'T00:00:00Z');
      const idx = (dia.getUTCDay() + 6) % 7;
      dia.setUTCDate(dia.getUTCDate() - idx);
      const inicio = iso(dia), marca = keys[r.loja], k = marca + ':' + inicio;
      if (!semanas.has(k)) semanas.set(k, {inicio, marca, dias: new Map()});
      semanas.get(k).dias.set(idx, r);
    }
    for (const {inicio, marca, dias} of semanas.values()) {
      if (dias.size !== 7) continue;
      const ordered = Array.from({length:7}, (_,i) => dias.get(i));
      if (ordered.some(r => !Number.isSafeInteger(r.totalCentavos) || !Number.isSafeInteger(r.compras))) continue;
      const idx = out.findIndex(r => r.tipo === 'semana' && r.inicio === inicio && r.marca === marca);
      const previo = out[idx];
      // Mantém o registro manual quando já tem o total; não altera nem grava semanas existentes.
      if (previo && previo.vendas != null && previo.vendas !== '') continue;
      const row = {...previo, inicio, marca, tipo: 'semana', coletaExtra: true, fonte:'Extra Farma',
        vendas: ordered.reduce((n,r) => n + r.totalCentavos, 0) / 100,
        compras: ordered.reduce((n,r) => n + r.compras, 0),
        dias: ordered.map(r => r.totalCentavos / 100)};
      if (idx < 0) out.push(row); else out[idx] = row;
    }
    return out;
  }
  root.N7PainelVendas = { ensure, latest, detalhe, periodos, periodo, semanas: rows => conciliarSemanas(rows, dados), conciliarSemanas };
  if (typeof module !== 'undefined' && module.exports) module.exports = {conciliarSemanas, selecionar, agrupar, segunda, diaMais, periodos, periodo};
})(typeof window === 'undefined' ? globalThis : window);
