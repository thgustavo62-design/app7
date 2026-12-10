/* Central de Promoções: o que fica guardado na planilha-banco.
   PromoBase: uma linha por produto e loja (estoque, preço, custo e as vendas dia a dia numa só célula).
   PromoImportacoes: o que foi importado, de quando a quando. PromoCampanhas: campanhas montadas (itens e totais em JSON).
   Cada importação reescreve a aba de uma vez (poucas chamadas ao Google). As vendas são mescladas por DIA: um relatório novo
   substitui os dias que cobre e mantém os demais, então a mesma venda nunca é contada duas vezes. */
const crypto = require('crypto');
const { BadRequest, Forbidden, activeClients } = require('./model');
const { can, isClient } = require('./scope');
const SV = require('../public/assets/js/services.js') && globalThis.N7Services;
require('../public/assets/js/promo.js');                                   /* regras de piso e margem: as mesmas da tela */
const PR = globalThis.N7Promo;

const KEEP_DAYS = 200;                         /* quanto histórico de vendas diárias fica guardado */
const MAX_ITEMS = 20000, MAX_CAMP_ITEMS = 400;
const REGRAS = ['padrao', 'limpeza', 'corta', 'queima'];
const STATUS = ['rascunho', 'aprovada', 'publicada', 'encerrada'];
const MIN_LEITURA = 0.999;
const day = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;
const isoOf = n => new Date(n * 86400000).toISOString().slice(0, 10);
const okDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && isoOf(day(String(s))) === String(s);
const num = (v, what, { min = 0, max = 1e9, nullable = true } = {}) => {
  if (v === '' || v == null) { if (nullable) return null; throw new BadRequest(`${what} é obrigatório`); }
  const n = Number(v); if (!isFinite(n) || n < min || n > max) throw new BadRequest(`${what} inválido`);
  return Math.round(n * 10000) / 10000;
};
const txt = (v, max, what) => { const s = String(v ?? '').trim(); if (s.length > max) throw new BadRequest(`${what} passa de ${max} caracteres`); return s; };
const barrasOk = v => { const s = String(v ?? ''); if (!/^\d{6,14}$/.test(s)) throw new BadRequest(`Código de barras inválido: ${s.slice(0, 20)}`); return s; };

/* vendas de um produto: "AAMMDD:qtd:valor;AAMMDD:qtd:valor" */
const encDay = iso => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10);
const decDay = s => `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)}`;
function decodeVendas(str) {
  const out = {}; String(str || '').split(';').forEach(p => { const [d, q, v] = p.split(':'); if (/^\d{6}$/.test(d) && q !== undefined) out[decDay(d)] = [Number(q), Number(v || 0)]; });
  return out;
}
function encodeVendas(dias, minDay) {
  return Object.keys(dias || {}).filter(d => !minDay || d >= minDay).sort().map(d => `${encDay(d)}:${dias[d][0]}:${Math.round(dias[d][1] * 100) / 100}`).join(';');
}
const numOrNull = s => (s === '' || s == null ? null : (isFinite(Number(s)) ? Number(s) : null));
const rowToItem = r => ({ barras: r.barras, desc: r.descricao, estoque: numOrNull(r.estoque) ?? 0, estoqueConhecido: r.estoque !== '', preco: numOrNull(r.preco), custo: numOrNull(r.custo) || null, promoSistema: numOrNull(r.promo_sistema), aprox: numOrNull(r.aprox), ultEntrada: r.ult_entrada, fiscal: r.fiscal, dias: decodeVendas(r.vendas) });

/* lojas que o usuário pode abrir: empresas ativas com o serviço "promocoes" */
async function lojasDo(repo, user) {
  const clients = await activeClients(repo);
  return clients.filter(c => (c.services || []).includes('promocoes') && can(user, c.key));
}
async function needLoja(repo, user, loja) {
  if (!user || isClient(user)) throw new Forbidden('Usuários cliente não acessam a Central de Promoções');
  const ok = (await lojasDo(repo, user)).find(c => c.key === loja);
  if (!ok) throw new Forbidden('Esta empresa não tem o serviço Promoções e preços, ou você não tem acesso a ela.');
  return ok;
}
const canWrite = u => u && !isClient(u) && (u.papel === 'admin' || u.papel === 'editor');

async function load(repo, loja) {
  await repo.load(['PromoBase', 'PromoImportacoes', 'PromoCampanhas']);
  const items = repo.cache.PromoBase.rows.filter(r => r.loja === loja).map(rowToItem);
  const importacoes = repo.cache.PromoImportacoes.rows.filter(r => r.loja === loja).map(r => ({ id: r.id, tipo: r.tipo, inicio: r.inicio, fim: r.fim, linhas: Number(r.linhas) || 0, arquivo: r.arquivo, diaDescartado: r.dia_descartado, por: r.por, em: r.em })).sort((a, b) => b.em.localeCompare(a.em));
  const campanhas = repo.cache.PromoCampanhas.rows.filter(r => r.loja === loja).map(campFromRow).sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
  const ds = items.flatMap(i => Object.keys(i.dias)).sort();
  /* intervalos que os relatórios de vendas realmente cobriram (menos o dia cortado): a cobertura não presume que o meio do período está completo */
  const intervalos = importacoes.filter(i => i.tipo === 'vendas' && i.inicio && i.fim).map(i => [i.inicio, i.fim, i.diaDescartado || '']);
  return { items, importacoes, campanhas, intervalos, cobertura: ds.length ? { inicio: ds[0], fim: ds[ds.length - 1] } : null, estoqueEm: (repo.cache.PromoBase.rows.find(r => r.loja === loja && r.estoque_em) || {}).estoque_em || '' };
}
const parseJson = (s, fb) => { try { const v = JSON.parse(s); return v && typeof v === 'object' ? v : fb; } catch (e) { return fb; } };
const campFromRow = r => ({ id: r.id, nome: r.nome, tipo: r.tipo, regra: r.regra, inicio: r.inicio, fim: r.fim, status: r.status, itens: parseJson(r.itens_json, []), totais: parseJson(r.totais_json, {}), v: r.versao, criadoPor: r.criado_por, criadoEm: r.criado_em, atualizadoEm: r.atualizado_em });

async function log(repo, user, o) {
  await repo.append('PromoImportacoes', { id: 'imp-' + crypto.randomBytes(5).toString('hex'), loja: o.loja, tipo: o.tipo, inicio: o.inicio || '', fim: o.fim || '', linhas: String(o.linhas), arquivo: txt(o.arquivo, 120, 'Arquivo'), dia_descartado: o.dia || '', por: (user && user.email) || '', em: new Date().toISOString() }, { user });
}


/* Proteção contra duas importações da mesma loja ao mesmo tempo: a base é regravada de uma vez, então a segunda apagaria o que a primeira acabou
   de gravar. Cada loja tem uma "revisão" na aba Config. Antes de regravar, lê a revisão de novo direto da planilha: se mudou desde o início desta
   importação, recusa (409); se não, troca a revisão (reserva a vez) e só então regrava. Não é uma transação (sobra uma janela de décimos de
   segundo entre ler e reservar), mas troca "apagar dados de outra pessoa" por "tentar de novo". */
/* a aba PromoBase é regravada inteira (todas as lojas), então a revisão é uma só para a aba: duas importações de lojas diferentes ao mesmo tempo
   também não se sobrescrevem (a segunda recebe 409 e tenta de novo) */
const revKey = () => 'promo_rev:PromoBase';
const revOf = rows => { const r = rows.find(x => x.chave === revKey()); return r ? String(r.valor || '') : ''; };

/* exportação de estoque: traz a lista completa de produtos da loja; o que não está nela passa a ter estoque 0 */
async function importEstoque(repo, user, loja, body, now = new Date()) {
  const itens = Array.isArray(body.items) ? body.items : null;
  if (!itens || !itens.length) throw new BadRequest('Nenhum produto no arquivo de estoque');
  if (itens.length > MAX_ITEMS) throw new BadRequest(`Produtos demais (${MAX_ITEMS} no máximo)`);
  await repo.load(['PromoBase', 'Config']);
  const rev0 = revOf(repo.cache.Config.rows);
  const at = now.toISOString(), hoje = at.slice(0, 10);
  const rows = repo.cache.PromoBase.rows.map(r => Object.assign({}, r)), mine = new Map(); rows.forEach(r => { if (r.loja === loja) mine.set(r.barras, r); });
  const seen = new Set();
  itens.forEach(it => {
    const b = barrasOk(it.barras); if (seen.has(b)) return; seen.add(b);
    const f = { loja, barras: b, descricao: txt(it.desc, 120, 'Descrição'), estoque: String(num(it.estoque, 'Estoque', { min: -1e6 }) ?? 0), preco: String(num(it.preco, 'Preço') ?? ''), custo: it.custo ? String(num(it.custo, 'Custo')) : '',
      promo_sistema: it.promoSistema ? String(num(it.promoSistema, 'Preço de promoção')) : '', aprox: it.aprox ? String(num(it.aprox, 'Valor aproximado')) : '', ult_entrada: okDate(it.ultEntrada) ? it.ultEntrada : '', fiscal: txt(it.fiscal, 6, 'Fiscal'), estoque_em: hoje, atualizado_em: at };
    const old = mine.get(b);
    if (old) Object.assign(old, f); else { const n = Object.assign({ vendas: '' }, f); rows.push(n); mine.set(b, n); }
  });
  let tirados = 0;
  mine.forEach((r, b) => { if (!seen.has(b) && r.estoque !== '0') { r.estoque = '0'; r.estoque_em = hoje; r.atualizado_em = at; tirados++; } });
  await repo.replaceAll('PromoBase', rows, { guard: { key: revKey(), expect: rev0, set: crypto.randomBytes(6).toString('hex') } });
  await log(repo, user, { loja, tipo: 'estoque', linhas: seen.size, arquivo: body.arquivo });
  return { produtos: seen.size, foraDaLista: tirados };
}

/* vendas: { produtos: { barras: { desc, dias: { "AAAA-MM-DD": [qtd, valor] } } }, inicio, fim, diaDescartado } */
/* CNPJ -> lojas: o que já foi importado (o nome do arquivo guarda "CNPJ nnn") e o que foi associado à mão (Config cnpj:nnn) */
const CNPJ_NO_ARQUIVO = /CNPJ (\d{14})/;
async function mapaCnpj(repo) {
  await repo.load(['PromoImportacoes', 'Config']);
  const m = new Map(), add = (c, l) => { if (!m.has(c)) m.set(c, new Set()); m.get(c).add(l); };
  repo.cache.PromoImportacoes.rows.filter(r => r.tipo === 'vendas').forEach(r => { const c = (String(r.arquivo || '').match(CNPJ_NO_ARQUIVO) || [])[1]; if (c) add(c, r.loja); });
  repo.cache.Config.rows.filter(r => /^cnpj:\d{14}$/.test(String(r.chave))).forEach(r => add(String(r.chave).slice(5), String(r.valor)));
  return m;
}
/* ok = pode gravar nesta loja. Bloqueia: CNPJ que é de outra loja; CNPJ novo numa loja que já tem outro CNPJ (a pessoa pode associar de propósito) */
async function checarLoja(repo, loja, cnpj) {
  if (!/^\d{14}$/.test(String(cnpj || ''))) return { ok: true, sem: true };
  const m = await mapaCnpj(repo), donos = [...(m.get(cnpj) || [])];
  if (donos.length && !donos.includes(loja)) return { ok: false, dono: donos[0], motivo: `Este relatório é da loja ${donos[0]} (CNPJ ${cnpj}), não de ${loja}. Troque a loja e envie de novo: nada foi gravado.` };
  if (!donos.length) { const conhecidos = [...m.entries()].filter(([, ls]) => ls.has(loja)).map(([c]) => c); if (conhecidos.length) return { ok: false, associavel: true, motivo: `O CNPJ deste relatório (${cnpj}) não é nenhum dos conhecidos de ${loja} (${conhecidos.join(', ')}). Se for outra filial da mesma loja, associe o CNPJ à loja; se for outra loja, troque a loja: nada foi gravado.` }; }
  return { ok: true };
}
async function associarCnpj(repo, user, loja, cnpj) {
  if (!/^\d{14}$/.test(String(cnpj || ''))) throw new BadRequest('CNPJ inválido');
  const m = await mapaCnpj(repo), donos = [...(m.get(cnpj) || [])]; if (donos.length && !donos.includes(loja)) throw new BadRequest(`Este CNPJ já pertence à loja ${donos[0]}.`);
  await repo.upsert('Config', { chave: 'cnpj:' + cnpj, valor: loja }); return { ok: true };
}

async function importVendas(repo, user, loja, body, now = new Date()) {
  { const cnpj = body.cnpj || (String(body.arquivo || '').match(CNPJ_NO_ARQUIVO) || [])[1]; if (cnpj) { const c = await checarLoja(repo, loja, String(cnpj)); if (!c.ok) throw new BadRequest(c.motivo); } }
  const prod = body.produtos && typeof body.produtos === 'object' ? body.produtos : null, keys = prod ? Object.keys(prod) : [];
  if (!keys.length) throw new BadRequest('Nenhuma venda no relatório');
  if (keys.length > MAX_ITEMS) throw new BadRequest(`Produtos demais (${MAX_ITEMS} no máximo)`);
  if (!okDate(body.inicio) || !okDate(body.fim) || body.fim < body.inicio) throw new BadRequest('Período do relatório inválido');
  if (day(body.fim) - day(body.inicio) > 400) throw new BadRequest('Período grande demais (400 dias no máximo)');
  /* leitura incompleta não substitui vendas: a conferência (linhas lidas contra linhas do relatório) vem junto e precisa ser de 99,9% ou mais */
  const cand = Number(body.candidatas), lidas = Number(body.linhas);
  if (!(cand > 0) || !(lidas >= 0)) throw new BadRequest('Relatório sem a conferência de leitura (linhas lidas e linhas do relatório). Recarregue a página e importe de novo.');
  if (lidas / cand < MIN_LEITURA) throw new BadRequest(`Leitura incompleta: ${lidas} de ${cand} linhas (${(lidas / cand * 100).toFixed(2).replace('.', ',')}%). O mínimo é 99,9%: nada foi gravado. Emita o relatório de novo (se passou de 1 MB, dia a dia).`);
  /* conferência feita no computador da equipe (agente local): a soma de tudo o que foi lido, em centavos, tem de ser igual ao "Total:" impresso no relatório */
  if (body.conferencia != null) { const c = body.conferencia; if (!c || !Number.isInteger(c.totalCentavos) || !Number.isInteger(c.somaCentavos) || c.totalCentavos !== c.somaCentavos) throw new BadRequest('A conferência do relatório não fecha (a soma lida é diferente do Total do rodapé): nada foi gravado.'); }
  await repo.load(['PromoBase', 'Config']);
  const rev0 = revOf(repo.cache.Config.rows);
  const at = now.toISOString(), rows = repo.cache.PromoBase.rows.map(r => Object.assign({}, r)), mine = new Map(); rows.forEach(r => { if (r.loja === loja) mine.set(r.barras, r); });
  const maxFim = (() => { const ds = rows.filter(r => r.loja === loja).flatMap(r => Object.keys(decodeVendas(r.vendas))); return ds.length ? ds.sort().pop() : ''; })();
  const topo = maxFim > body.fim ? maxFim : body.fim, corte = isoOf(day(topo) - KEEP_DAYS);
  const incoming = new Map();
  keys.forEach(k => {
    const b = barrasOk(k), p = prod[k], dias = {};
    Object.entries(p.dias || {}).forEach(([d, qv]) => {
      if (!okDate(d)) throw new BadRequest(`Data inválida em ${b}`);
      if (d < body.inicio || d > body.fim) return;                     /* só os dias que o relatório cobre */
      dias[d] = [num(qv[0], 'Quantidade', { min: -1e6 }) ?? 0, num(qv[1], 'Valor', { min: -1e9 }) ?? 0];
    });
    incoming.set(b, { desc: txt(p.desc, 120, 'Descrição'), dias });
  });
  const ini = body.inicio, fim = body.fim;
  mine.forEach((r, b) => {                                              /* limpa os dias cobertos pelo relatório novo */
    const dias = decodeVendas(r.vendas); let mudou = false;
    Object.keys(dias).forEach(d => { if (d >= ini && d <= fim) { delete dias[d]; mudou = true; } });
    if (incoming.has(b)) { Object.assign(dias, incoming.get(b).dias); mudou = true; }
    if (mudou) { r.vendas = encodeVendas(dias, corte); r.atualizado_em = at; }
  });
  incoming.forEach((p, b) => {
    if (mine.has(b)) return;
    const n = { loja, barras: b, descricao: p.desc, estoque: '', preco: '', custo: '', promo_sistema: '', aprox: '', ult_entrada: '', fiscal: '', vendas: encodeVendas(p.dias, corte), estoque_em: '', atualizado_em: at };
    rows.push(n); mine.set(b, n);
  });
  mine.forEach(r => { if (r.vendas) { const d = decodeVendas(r.vendas); if (!Object.keys(d).length) r.vendas = ''; } });
  await repo.replaceAll('PromoBase', rows, { guard: { key: revKey(), expect: rev0, set: crypto.randomBytes(6).toString('hex') } });
  await log(repo, user, { loja, tipo: 'vendas', inicio: ini, fim, linhas: Number(body.linhas) || keys.length, arquivo: body.arquivo, dia: okDate(body.diaDescartado) ? body.diaDescartado : '' });
  return { produtos: incoming.size, inicio: ini, fim };
}

/* campanhas */
function campaignFromBody(body) {
  const itens = Array.isArray(body.itens) ? body.itens : [];
  if (itens.length > MAX_CAMP_ITEMS) throw new BadRequest(`Itens demais na campanha (${MAX_CAMP_ITEMS} no máximo)`);
  if (body.inicio && !okDate(body.inicio)) throw new BadRequest('Data de início inválida');
  if (body.fim && !okDate(body.fim)) throw new BadRequest('Data de fim inválida');
  if (body.inicio && body.fim && body.fim < body.inicio) throw new BadRequest('O fim da campanha vem antes do início');
  const clean = itens.map(i => ({ b: barrasOk(i.b), d: txt(i.d, 120, 'Descrição'), cat: txt(i.cat, 40, 'Categoria'), de: num(i.de, 'Preço DE'), por: num(i.por, 'Preço POR', { nullable: false }), c: num(i.c, 'Custo'), papel: txt(i.papel, 20, 'Papel'), ...(i.e != null ? { e: num(i.e, 'Estoque', { min: -1e6 }) } : {}), ...(i.r != null ? { r: num(i.r, 'Giro') } : {}) }));
  const obj = { nome: txt(body.nome, 80, 'Nome'), tipo: txt(body.tipo, 60, 'Tipo'), regra: REGRAS.includes(body.regra) ? body.regra : 'padrao', inicio: body.inicio || '', fim: body.fim || '', status: STATUS.includes(body.status) ? body.status : 'rascunho', itens_json: JSON.stringify(clean), totais_json: JSON.stringify(body.totais && typeof body.totais === 'object' ? body.totais : {}) };
  if (!obj.nome) throw new BadRequest('Dê um nome à campanha');
  if (obj.itens_json.length > 45000) throw new BadRequest('Campanha grande demais');
  return obj;
}
/* Conferência no servidor: campanha aprovada ou publicada precisa passar pelas mesmas regras da tela, com o estoque e o custo
   de agora (a tela pode estar com uma base velha). Nenhum preço fura o piso, tem custo conhecido, estoque e termina em ,90. */
/* coleta: o estoque coletado da loja (Extra Farma), usado só para o item que não está na base manual. Mesmas regras, mas a coleta precisa ser recente. */
const COLETA_HORAS = 36;
function checkApproval(rows, loja, obj, itens, regraId, coleta = null, agora = Date.now()) {
  const regra = PR.REGRAS[regraId] || PR.REGRAS.padrao, base = new Map(rows.filter(r => r.loja === loja).map(r => [r.barras, r])), erros = [];
  if (!itens.length) erros.push('a campanha não tem itens');
  let coletaVelha = false;
  itens.forEach(i => {
    let r = base.get(i.b); const nome = `${i.d || i.b}`;
    if (!r && coleta && coleta.itens.has(i.b)) {
      const x = coleta.itens.get(i.b), t = Date.parse(coleta.coletadoEm);
      r = { custo: x.custo, estoque: x.saldo, preco: x.precoVenda };
      if ((!Number.isFinite(t) || agora - t > COLETA_HORAS * 3600000) && !coletaVelha) { coletaVelha = true; erros.push(`${nome}: o estoque coletado é de mais de ${COLETA_HORAS} horas (a campanha usa o estoque coletado porque o item não está na base manual)`); }
    }
    if (!r) { erros.push(`${nome}: produto não está na base desta loja nem no estoque coletado`); return; }
    const custo = numOrNull(r.custo), estoque = numOrNull(r.estoque);
    if (!(estoque > 0)) erros.push(`${nome}: sem estoque na base atual`);
    if (!(custo > 0)) { erros.push(`${nome}: sem custo (sem custo não existe piso)`); return; }
    if (i.c != null && Math.abs(i.c - custo) > 0.005) erros.push(`${nome}: o custo mudou (campanha ${i.c}, base ${custo}): reabra a campanha`);
    const piso = custo / (1 - regra.margemMin);
    if (!(i.por > 0)) erros.push(`${nome}: sem preço POR`);
    else {
      if (i.por < piso - 0.005) erros.push(`${nome}: POR ${i.por.toFixed(2)} abaixo do piso ${piso.toFixed(2)}`);
      if (Math.round(i.por * 100) % 100 !== 90) erros.push(`${nome}: o preço POR não termina em ,90`);
      const lista = numOrNull(r.preco); if (lista > 0 && i.por >= lista - 0.005) erros.push(`${nome}: POR não é menor que o preço de venda atual`);
    }
  });
  if (erros.length) throw new BadRequest(`Campanha não pode ser ${obj.status === 'publicada' ? 'publicada' : 'aprovada'}: ${erros.slice(0, 5).join('; ')}${erros.length > 5 ? ` (e mais ${erros.length - 5})` : ''}.`);
}
/* itens da campanha que não estão na base manual, lidos do estoque coletado da loja (null se não houver coleta) */
async function coletaDosItens(loja, eans) {
  if (!['M', 'F'].includes(loja)) return null;
  const inv = await require('./rotor-cloud').backend().inventarioCompleto(loja);
  if (!inv || !Array.isArray(inv.rows)) return null;
  const I = require('./rotor-inventario'), itens = new Map();
  for (const row of inv.rows) { if (!eans.has(row[0])) continue; const p = I.project(row, loja); itens.set(p.ean, { saldo: p.saldo, custo: p.custoUltimaEntrada, precoVenda: p.precoVenda }); }
  return { itens, coletadoEm: inv.coletadoEm };
}
async function saveCampaign(repo, user, loja, body, now = new Date()) {
  const obj = Object.assign(campaignFromBody(body), { loja });
  await repo.load(['PromoCampanhas', 'PromoBase']);
  const totais = parseJson(obj.totais_json, {}); delete totais.aprovacao;           /* o registro de aprovação é do servidor, nunca vem do navegador */
  const passos = { rascunho: 0, aprovada: 1, publicada: 2, encerrada: 3 };
  let coleta = null;
  if (obj.status === 'aprovada' || obj.status === 'publicada') {
    const itens = JSON.parse(obj.itens_json), naBase = new Set(repo.cache.PromoBase.rows.filter(r => r.loja === loja).map(r => r.barras)), faltam = new Set(itens.map(i => i.b).filter(b => !naBase.has(b)));
    if (faltam.size) coleta = await coletaDosItens(loja, faltam);
    checkApproval(repo.cache.PromoBase.rows, loja, obj, itens, obj.regra, coleta, now.getTime());
  }
  const reg = body.id ? repo.cache.PromoCampanhas.rows.find(r => r.id === String(body.id)) : null;
  if (obj.status === 'publicada' && !(reg && (reg.status === 'aprovada' || reg.status === 'publicada'))) throw new BadRequest('Só uma campanha já aprovada pode ser publicada: aprove primeiro.');
  if (obj.status === 'aprovada' || obj.status === 'publicada') {
    const ant = reg ? parseJson(reg.totais_json, {}).aprovacao : null, estoqueEm = (repo.cache.PromoBase.rows.find(r => r.loja === loja && r.estoque_em) || {}).estoque_em || '';
    totais.aprovacao = ant && reg.status !== 'rascunho' && reg.itens_json === obj.itens_json ? ant : { por: user.email, em: now.toISOString(), estoqueEm: coleta && coleta.itens.size && !estoqueEm ? String(coleta.coletadoEm).slice(0, 10) : estoqueEm, itens: JSON.parse(obj.itens_json).length, ...(coleta && coleta.itens.size ? { coletaItens: coleta.itens.size } : {}) };
  }
  obj.totais_json = JSON.stringify(totais);
  if (body.id) {
    const id = String(body.id); if (!/^cp-[a-z0-9]{6,20}$/.test(id)) throw new BadRequest('Campanha inválida');
    const hit = repo.cache.PromoCampanhas.rows.find(r => r.id === id);
    if (hit && hit.loja !== loja) throw new Forbidden('Esta campanha é de outra loja');
    const full = await repo.upsert('PromoCampanhas', Object.assign({ id }, obj), { baseV: body.v, user });
    return { id, v: full.versao };
  }
  if (obj.status === 'publicada') throw new BadRequest('Só uma campanha já aprovada pode ser publicada: aprove primeiro.');
  const id = 'cp-' + crypto.randomBytes(5).toString('hex');
  const full = await repo.upsert('PromoCampanhas', Object.assign({ id }, obj), { user });
  return { id, v: full.versao };
}
async function deleteCampaign(repo, user, loja, id) {
  await repo.load(['PromoCampanhas']);
  const hit = repo.cache.PromoCampanhas.rows.find(r => r.id === String(id));
  if (!hit) return { ok: true };
  if (hit.loja !== loja) throw new Forbidden('Esta campanha é de outra loja');
  await repo.remove('PromoCampanhas', { id: hit.id });
  return { ok: true };
}

module.exports = { mapaCnpj, checarLoja, associarCnpj, lojasDo, needLoja, canWrite, load, importEstoque, importVendas, saveCampaign, deleteCampaign, encodeVendas, decodeVendas, KEEP_DAYS, REGRAS, STATUS };
