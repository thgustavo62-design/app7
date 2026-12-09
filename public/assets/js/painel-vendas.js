'use strict';
/* Carrega apenas os dois tipos de leitura que a conta já pode fazer no App7. */
(function (root) {
  const IDS = Object.freeze({M: 3, F: 4});
  let dados = [], pendente = null, renovarEm = 0;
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
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data.dados) ? data.dados.filter(fechado) : [];
  }
  function ensure(onReady) {
    if (pendente || Date.now() < renovarEm) return pendente;
    const antes = JSON.stringify(dados);
    pendente = buscar().then(rows => { dados = rows; })
      .catch(() => {}).finally(() => {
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
    return r ? (await buscar('?' + new URLSearchParams({loja: r.loja, dia: r.dia})))[0] : null;
  }
  const iso = d => d.toISOString().slice(0, 10);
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
  root.N7PainelVendas = { ensure, latest, detalhe, semanas: rows => conciliarSemanas(rows, dados), conciliarSemanas };
  if (typeof module !== 'undefined' && module.exports) module.exports = {conciliarSemanas};
})(typeof window === 'undefined' ? globalThis : window);
