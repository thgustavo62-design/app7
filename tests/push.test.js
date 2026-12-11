// Aviso no celular quando o fechamento chega: mensagem em "mil" por loja, uma vez por dia, só para quem tem acesso, rotas de cada pessoa.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const S = require('../lib/coleta-vendas'), P = require('../lib/push'), PS = require('../lib/push-store');
const { handler } = require('../api/coletavendas');

const VAPID = { subject: 'https://app7-eight.vercel.app', publicKey: 'BPublica'.padEnd(87, 'x'), privateKey: 'privada' };
const B64 = 'A'.repeat(22), ENDPOINT = n => 'https://push.exemplo.test/envio/' + n;
const admin = { email: 'dono@nova7.test', nome: 'Dono', papel: 'admin', tipo: 'equipe', empresas: [] };
const soMinas = { email: 'gerente@nova7.test', nome: 'Gerente', papel: 'leitura', tipo: 'equipe', empresas: ['M'] };
const usuarios = { [admin.email]: admin, [soMinas.email]: soMinas };
const usuarioDe = async e => usuarios[e] || null;
const snap = (loja, dia, centavos, capturadoEm) => ({ loja, dia, totalCentavos: centavos, compras: 1, linhas: 1, unidades: 5, categorias: [{ nome: 'X', unidades: 5, centavos }], produtos: [{ codigo: '1', nome: 'P', tipo: 'produto', unidades: 5, centavos }], capturadoEm });
const agora = new Date('2026-12-11T01:35:00.000Z');                            /* 22h35 de 10/12 em Brasília */

test('formato em mil: R$ 11,2 mil; abaixo de mil mostra o valor; mensagem por loja, com total só quando há mais de uma', () => {
  assert.equal(P.formatarMil(1123400), 'R$ 11,2 mil'); assert.equal(P.formatarMil(100000), 'R$ 1,0 mil'); assert.equal(P.formatarMil(84200), 'R$ 842'); assert.equal(P.formatarMil(0), 'R$ 0'); assert.equal(P.formatarMil(null), 'R$ 0');
  const totais = { 3: 1123400, 4: 720000 };
  assert.deepEqual(P.montarMensagem({ dia: '2026-12-10', totais, lojas: [3, 4] }), { url: '/app#painel', tag: 'fechamento-2026-12-10', titulo: 'Vendas de 10/12 fechadas', corpo: 'Minas Farma R$ 11,2 mil · Farma e Farma R$ 7,2 mil · Total R$ 18,4 mil' });
  assert.equal(P.montarMensagem({ dia: '2026-12-10', totais, lojas: [4] }).corpo, 'Farma e Farma R$ 7,2 mil', 'uma loja só: sem total');
  const sem = P.montarMensagem({ dia: '2026-12-10', totais, lojas: [3, 4], valores: false });
  assert.ok(!/R\$|mil/.test(sem.corpo + sem.titulo), 'sem valores: nenhum número de venda'); assert.match(sem.titulo, /Fechamento de 10\/12 chegou/);
  assert.equal(P.montarMensagem({ dia: '2026-12-10', totais: {}, lojas: [3] }), null);
});

test('envio: respeita lojas escolhidas, valores e o acesso de hoje; remove aparelho que o navegador revogou; conta sem expor valor', async () => {
  const store = new PS.Mem(), enviados = [];
  const sub = (n, email, lojas, valores = true) => store.salvar({ endpoint: ENDPOINT(n), email, p256dh: B64, auth: B64, lojas, valores, aparelho: 'cel ' + n });
  await sub(1, admin.email, [3, 4]); await sub(2, admin.email, [3], false); await sub(3, soMinas.email, [3, 4]); await sub(4, 'saiu@nova7.test', [3, 4]); await sub(5, admin.email, [4]);
  const enviar = async (a, corpo, op) => { if (a.endpoint === ENDPOINT(5)) throw Object.assign(new Error('gone'), { statusCode: 410 }); enviados.push({ a, msg: JSON.parse(corpo), op }); };
  const r = await P.enviarFechamento({ dia: '2026-12-10', totais: { 3: 1123400, 4: 720000 }, store, usuarioDe, enviar, vapid: VAPID });
  assert.deepEqual(r, { aparelhos: 5, enviadas: 3, falhas: 0, removidas: 1, semAcesso: 1 });
  const por = n => enviados.find(x => x.a.endpoint === ENDPOINT(n)).msg;
  assert.match(por(1).corpo, /Minas Farma R\$ 11,2 mil · Farma e Farma R\$ 7,2 mil · Total R\$ 18,4 mil/);
  assert.equal(por(2).corpo, 'As vendas do dia foram recebidas. Toque para abrir o painel.', 'valores desligados');
  assert.equal(por(3).corpo, 'Minas Farma R$ 11,2 mil', 'quem só vê a Minas Farma não recebe a outra loja nem o total');
  assert.ok(!enviados.some(x => x.a.endpoint === ENDPOINT(4)), 'usuário removido do cadastro não recebe');
  assert.equal((await store.todas()).some(s => s.endpoint === ENDPOINT(5)), false, 'aparelho revogado (410) sai da lista');
  assert.deepEqual([enviados[0].op.TTL, enviados[0].op.urgency], [21600, 'normal']); assert.equal(enviados[0].op.vapidDetails, VAPID);
  assert.ok(!JSON.stringify(r).match(/1123400|720000|11,2/), 'a contagem não carrega valor');
  const falha = await P.enviarFechamento({ dia: '2026-12-10', totais: { 3: 1, 4: 2 }, store, usuarioDe, enviar: async () => { throw new Error('rede'); }, vapid: VAPID });
  assert.equal(falha.falhas, 3); assert.equal((await store.todas()).length, 4, 'falha comum não apaga o aparelho');
  assert.deepEqual(await P.enviarFechamento({ dia: '2026-12-10', totais: {}, store, usuarioDe, enviar, vapid: null }), { aparelhos: 0, enviadas: 0, falhas: 0, removidas: 0, semAcesso: 0, semChaves: true });
});

test('depois do fechamento: avisa uma vez por dia, só com as duas lojas fechadas, só hoje ou ontem, e nunca sem as chaves', async () => {
  const backend = new S.Mem(), store = new PS.Mem(), enviados = []; const enviar = async (a, c) => { enviados.push(JSON.parse(c)); };
  await store.salvar({ endpoint: ENDPOINT(1), email: admin.email, p256dh: B64, auth: B64, lojas: [3, 4], valores: true, aparelho: 'a' });
  const rodar = (dia, extra = {}) => P.aposFechamento({ dia, backend, store, usuarioDe, enviar, now: agora, vapid: VAPID, ...extra });
  await backend.salvar(snap(3, '2026-12-10', 1123400, '2026-12-11T01:30:00.000Z'));
  assert.deepEqual(await rodar('2026-12-10'), { enviado: false, motivo: 'faltam-lojas' });
  await backend.salvar(snap(4, '2026-12-10', 720000, '2026-12-10T20:00:00.000Z'));                  /* capturada às 17h: ainda não é o fechamento */
  assert.equal((await rodar('2026-12-10')).motivo, 'faltam-lojas');
  await backend.salvar(snap(4, '2026-12-10', 720000, '2026-12-11T01:31:00.000Z'));
  assert.equal((await rodar('2026-12-10', { vapid: null })).motivo, 'sem-chaves'); assert.equal(enviados.length, 0);
  const r = await rodar('2026-12-10'); assert.equal(r.enviado, true); assert.equal(r.enviadas, 1); assert.equal(enviados.length, 1); assert.match(enviados[0].corpo, /Total R\$ 18,4 mil/);
  assert.deepEqual(await rodar('2026-12-10'), { enviado: false, motivo: 'ja-avisado' }); assert.equal(enviados.length, 1, 'fechamento reenviado ou reserva da madrugada não avisa de novo');
  for (const id of [3, 4]) await backend.salvar(snap(id, '2026-12-05', 500000, '2026-12-06T01:30:00.000Z'));
  assert.deepEqual(await rodar('2026-12-05'), { enviado: false, motivo: 'dia-antigo' }, 'recuperar um dia antigo não faz barulho');
});

test('rotas de cada pessoa: assinar, ver, testar e cancelar só os próprios aparelhos; exige login, origem do site e loja que a pessoa vê', async t => {
  const store = new PS.Mem(), enviados = []; let chaves = VAPID;
  const srv = http.createServer(handler({ backend: () => new S.Mem(), pushStore: () => store, usuarioDe, vapid: () => chaves, enviarPush: async (a, c) => { enviados.push({ a, c }); },
    auth: async req => usuarios[req.headers['x-quem']] || null, token: () => 't'.repeat(43), now: () => agora }));
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const base = 'http://127.0.0.1:' + srv.address().port + '/api/coletavendas';
  const chamar = (acao, quem, corpo, { n7 = '1' } = {}) => fetch(base + '?acao=' + acao, { method: corpo === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', 'x-n7': n7, ...(quem ? { 'x-quem': quem } : {}) }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  const assinatura = n => ({ subscription: { endpoint: ENDPOINT(n), keys: { p256dh: B64, auth: B64 } }, lojas: [3, 4], valores: true, aparelho: 'Meu celular' });
  assert.equal((await chamar('push-assinar', null, assinatura(1))).status, 401, 'sem login');
  assert.equal((await chamar('push-assinar', admin.email, assinatura(1), { n7: '' })).status, 403, 'sem o cabeçalho do site');
  assert.equal((await chamar('push-assinar', admin.email, { ...assinatura(1), subscription: { endpoint: 'http://inseguro', keys: {} } })).status, 400);
  assert.equal((await (await chamar('push-assinar', admin.email, assinatura(1))).json()).ok, true);
  const m = await (await chamar('push-assinar', soMinas.email, assinatura(2))).json(); assert.deepEqual(m.lojas, [3], 'quem só vê a Minas Farma não assina a outra loja');
  assert.equal((await chamar('push-assinar', soMinas.email, { ...assinatura(2), lojas: [4] })).status, 400, 'só loja que não pode ver: recusa');
  const est = await (await chamar('push-estado', admin.email)).json();
  assert.deepEqual([est.configurado, est.chavePublica, est.lojas.map(l => l.id), est.aparelhos.length], [true, VAPID.publicKey, [3, 4], 1]);
  assert.deepEqual(est.aparelhos[0], { endpoint: ENDPOINT(1), aparelho: 'Meu celular', lojas: [3, 4], valores: true, criadoEm: est.aparelhos[0].criadoEm });
  assert.equal((await (await chamar('push-estado', soMinas.email)).json()).aparelhos[0].endpoint, ENDPOINT(2), 'cada pessoa vê só os seus aparelhos');
  const teste = await (await chamar('push-testar', admin.email, {})).json(); assert.equal(teste.enviadas, 1); assert.equal(enviados.length, 1); assert.equal(enviados[0].a.endpoint, ENDPOINT(1)); assert.match(JSON.parse(enviados[0].c).titulo, /teste/);
  assert.ok(!/R\$/.test(enviados[0].c), 'o teste não leva valor de venda');
  assert.equal((await (await chamar('push-cancelar', admin.email, { endpoint: ENDPOINT(2) })).json()).removida, false, 'não cancela aparelho de outra pessoa');
  assert.equal((await (await chamar('push-cancelar', admin.email, { endpoint: ENDPOINT(1) })).json()).removida, true);
  chaves = null; assert.equal((await chamar('push-testar', admin.email, {})).status, 409, 'sem chaves no servidor o teste explica');
  assert.equal((await (await chamar('push-estado', admin.email)).json()).configurado, false);
  assert.equal((await chamar('push-estado', null)).status, 401);
});

test('gatilho de ponta a ponta: o coletor grava as duas lojas e o celular recebe um aviso só', async t => {
  const backend = new S.Mem(), store = new PS.Mem(), enviados = []; await store.salvar({ endpoint: ENDPOINT(9), email: admin.email, p256dh: B64, auth: B64, lojas: [3, 4], valores: true, aparelho: 'a' });
  const key = 'c'.repeat(43), srv = http.createServer(handler({ backend: () => backend, pushStore: () => store, usuarioDe, vapid: () => VAPID, enviarPush: async (a, c) => { enviados.push(JSON.parse(c)); }, token: () => key, now: () => agora }));
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const url = 'http://127.0.0.1:' + srv.address().port + '/api/coletavendas', enviar = s => fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: JSON.stringify(s) });
  const grava = (loja, c) => { const { loja: l, dia, totalCentavos, compras, capturadoEm, linhas, unidades, categorias, produtos } = snap(loja, '2026-12-10', c, '2026-12-11T01:30:00.000Z'); return enviar({ loja: l, dia, totalCentavos, compras, capturadoEm, linhas, unidades, categorias, produtos }); };
  assert.equal((await grava(3, 1123400)).status, 200); assert.equal(enviados.length, 0, 'com uma loja só, nada');
  assert.equal((await grava(4, 720000)).status, 200); assert.equal(enviados.length, 1); assert.match(enviados[0].corpo, /Minas Farma R\$ 11,2 mil · Farma e Farma R\$ 7,2 mil/);
  assert.equal((await grava(4, 720000)).status, 200); assert.equal(enviados.length, 1, 'reenvio não avisa de novo');
});
