'use strict';
/* Aviso no celular quando o fechamento das vendas chega (Web Push, com a PWA instalada).
   Quem recebe: cada aparelho que ligou o aviso em Configurações > Notificações, só das lojas que a pessoa pode ver HOJE (o acesso é
   conferido de novo na hora do envio). A mensagem mostra as vendas em "mil", por loja, ou só o aviso se a pessoa escolheu não mostrar valores. */
const { cfg } = require('./config');
const S = require('./coleta-vendas');

const NOMES = { 3: 'Minas Farma', 4: 'Farma e Farma' };
const TTL_SEGUNDOS = 6 * 3600;

/* R$ 11.234,00 → "R$ 11,2 mil"; abaixo de mil reais mostra o valor inteiro */
function formatarMil(centavos) {
  const reais = Math.round(Number(centavos) || 0) / 100;
  if (Math.abs(reais) < 1000) return 'R$ ' + Math.round(reais).toLocaleString('pt-BR');
  return 'R$ ' + (reais / 1000).toFixed(1).replace('.', ',') + ' mil';
}
const diaCurto = dia => dia.slice(8, 10) + '/' + dia.slice(5, 7);

/* totais: { 3: centavos, 4: centavos }; lojas: as que ESTE aparelho recebe (já filtradas por acesso) */
function montarMensagem({ dia, totais, lojas, valores = true }) {
  const ids = lojas.filter(id => totais[id] != null);
  const base = { url: '/app#painel', tag: 'fechamento-' + dia };
  if (!ids.length) return null;
  if (!valores) return { ...base, titulo: 'Fechamento de ' + diaCurto(dia) + ' chegou', corpo: 'As vendas do dia foram recebidas. Toque para abrir o painel.' };
  const partes = ids.map(id => NOMES[id] + ' ' + formatarMil(totais[id]));
  if (ids.length > 1) partes.push('Total ' + formatarMil(ids.reduce((t, id) => t + totais[id], 0)));
  return { ...base, titulo: 'Vendas de ' + diaCurto(dia) + ' fechadas', corpo: partes.join(' · ') };
}

/* quem está autorizado a receber o quê: o cadastro de hoje, não o de quando ligou */
async function lojasDoAparelho(sub, usuarioDe) {
  const u = await usuarioDe(sub.email);
  if (!u || u.trocar) return [];
  const ok = new Set(S.lojasPermitidas(u));
  return sub.lojas.filter(id => ok.has(id));
}

/* envia a mensagem de um dia a todos os aparelhos; devolve contagens (nunca valores) */
async function enviarFechamento({ dia, totais, store, usuarioDe, enviar, vapid = vapidDe() }) {
  const r = { aparelhos: 0, enviadas: 0, falhas: 0, removidas: 0, semAcesso: 0 };
  if (!vapid) return { ...r, semChaves: true };
  for (const sub of await store.todas()) {
    r.aparelhos++;
    const lojas = await lojasDoAparelho(sub, usuarioDe), msg = lojas.length ? montarMensagem({ dia, totais, lojas, valores: sub.valores }) : null;
    if (!msg) { r.semAcesso++; continue; }
    const res = await uma({ sub, msg, enviar, vapid, store });
    if (res === 'ok') r.enviadas++; else if (res === 'removida') r.removidas++; else r.falhas++;
  }
  return r;
}
async function uma({ sub, msg, enviar, vapid, store }) {
  try {
    await enviar({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(msg), { TTL: TTL_SEGUNDOS, urgency: 'normal', vapidDetails: vapid });
    await store.marcarEnvio(sub.endpoint);
    return 'ok';
  } catch (e) {
    if (e && (e.statusCode === 404 || e.statusCode === 410)) { await store.remover(sub.endpoint); return 'removida'; }      /* aparelho que desinstalou ou revogou */
    return 'falha';
  }
}
/* teste a pedido da pessoa: só para os aparelhos dela, sem valor de venda */
async function enviarTeste({ email, store, enviar, vapid = vapidDe() }) {
  if (!vapid) return { enviadas: 0, falhas: 0, removidas: 0, semChaves: true };
  const r = { enviadas: 0, falhas: 0, removidas: 0 };
  for (const sub of await store.doUsuario(email)) {
    const res = await uma({ sub, msg: { titulo: 'Nova7: notificação de teste', corpo: 'O aviso do fechamento das vendas vai chegar neste aparelho.', url: '/app#config/notificacoes', tag: 'teste-notificacao' }, enviar, vapid, store });
    if (res === 'ok') r.enviadas++; else if (res === 'removida') r.removidas++; else r.falhas++;
  }
  return r;
}
function vapidDe(c = cfg()) {
  return c.vapidPublic && c.vapidPrivate ? { subject: c.vapidSubject, publicKey: c.vapidPublic, privateKey: c.vapidPrivate } : null;
}
/* envio real, pelo pacote web-push (carregado só quando precisa) */
const enviarReal = (assinatura, corpo, opcoes) => require('web-push').sendNotification(assinatura, corpo, opcoes);

/* Chamado depois de gravar um fechamento: se as duas lojas já têm o dia FECHADO e o aviso desse dia ainda não saiu, envia uma vez.
   Só avisa o dia de hoje ou o de ontem (a leitura de reserva da madrugada); recuperar um dia antigo não faz barulho. */
async function aposFechamento({ dia, backend, store, usuarioDe, enviar = enviarReal, now = new Date(), vapid = vapidDe() }) {
  if (!vapid) return { enviado: false, motivo: 'sem-chaves' };
  const hoje = S.dataLocal(now), ontem = S.dataLocal(new Date(now.getTime() - 86400000));
  if (dia !== hoje && dia !== ontem) return { enviado: false, motivo: 'dia-antigo' };
  const linhas = await Promise.all([3, 4].map(id => backend.listar({ loja: id, dia })));
  const pronto = linhas.map(l => l[0]).filter(x => x && S.ehFechamento(dia, x.capturadoEm));
  if (pronto.length !== 2) return { enviado: false, motivo: 'faltam-lojas' };
  if (!(await store.reservarEnvio(dia))) return { enviado: false, motivo: 'ja-avisado' };
  const totais = Object.fromEntries(pronto.map(x => [x.loja, x.totalCentavos]));
  const r = await enviarFechamento({ dia, totais, store, usuarioDe, enviar, vapid });
  await store.registrarEnvio(dia, r);
  return { enviado: true, ...r };
}
module.exports = { enviarReal, formatarMil, montarMensagem, enviarFechamento, enviarTeste, aposFechamento, vapidDe, lojasDoAparelho, NOMES };
