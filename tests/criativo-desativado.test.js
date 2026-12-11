// Agente criativo desativado (padrão): o servidor não gera fila, não aceita rascunho novo nem pedido de ajuste, a tela esconde os pedidos e o cérebro não reclama.
// Só liga com CRIATIVO_ATIVO=true. Rascunhos que já existem continuam legíveis.
const test = require('node:test');
const assert = require('node:assert/strict');
require('../public/assets/js/analysis.js');
const db = require('../lib/db');

async function subir() {
  const TOKEN = 'teste-token-criativo-desativado-0123456789abc'; process.env.LEITURA_TOKEN = TOKEN; db._resetMemory(); require('../lib/fila').reset();
  const session = require('../lib/session'), { cfg } = require('../lib/config'), { createServer } = require('../dev-server');
  const srv = createServer(); await new Promise(r => srv.listen(0, r)); const base = 'http://localhost:' + srv.address().port;
  const adm = 'n7_session=' + encodeURIComponent(session.create({ email: 'dev@local', nome: 'Dev', papel: 'admin', tipo: 'equipe', empresas: [] }, cfg().sessionSecret, 600));
  const J = (u, o = {}) => fetch(base + u, Object.assign({ headers: { cookie: adm, 'x-n7': '1', 'content-type': 'application/json' } }, o));
  const agente = (acao, corpo, metodo = 'POST') => fetch(base + '/api/leitura?acao=' + acao, { method: metodo, headers: { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' }, body: metodo === 'POST' ? JSON.stringify(corpo || {}) : undefined });
  return { srv, J, agente };
}

test('desativado (padrão): fila vazia, sem rascunho novo nem refazer arte, sem pedido de ajuste; o estado e as listas dizem isso', async () => {
  const antes = process.env.CRIATIVO_ATIVO; delete process.env.CRIATIVO_ATIVO;
  const { srv, J, agente } = await subir();
  try {
    await db.getRepo().upsert('Config', { chave: 'rascunho:CF-08', valor: JSON.stringify({ codigo: 'CF-08', marca: 'C', titulo: 'Antigo', legenda: 'L', imagens: [], status: 'novo', geradoEm: new Date().toISOString() }) });
    for (const acao of ['criativo-fila', 'criativo-ajustes']) {
      const r = await agente(acao, null, 'GET'), j = await r.json();
      assert.equal(r.status, 200, acao); assert.deepEqual([j.itens, j.exportar, j.desativado], [[], [], true], acao + ' vem vazia e marcada como desativada');
    }
    assert.equal((await agente('rascunho', { codigo: 'X-1', marca: 'C' })).status, 409, 'rascunho novo é recusado');
    assert.match((await (await agente('refazer-artes', { codigos: ['CF-08'] })).json()).error, /desativado.*CRIATIVO_ATIVO=true/);
    const aj = await J('/api/drive', { method: 'POST', body: JSON.stringify({ acao: 'ajustar', codigo: 'CF-08', instrucao: 'mais curto, por favor' }) });
    assert.equal(aj.status, 409); assert.match((await aj.json()).error, /desativado/);
    const est = await (await J('/api/leitura?acao=estado')).json(); assert.deepEqual([est.criativo, est.criativoDesativado], [false, true]);
    const lista = await (await J('/api/drive?marca=C&acao=rascunhos')).json();
    assert.equal(lista.agenteAtivo, false); assert.equal(lista.rascunhos.length, 1, 'o rascunho que já existia continua legível'); assert.equal(lista.rascunhos[0].status, 'novo', 'e não foi alterado');
  } finally { srv.close(); if (antes === undefined) delete process.env.CRIATIVO_ATIVO; else process.env.CRIATIVO_ATIVO = antes; }
});

test('ligado de propósito (CRIATIVO_ATIVO=true): a fila volta a existir e o estado diz que não está desativado', async () => {
  const antes = process.env.CRIATIVO_ATIVO; process.env.CRIATIVO_ATIVO = 'true';
  const { srv, J, agente } = await subir();
  try {
    const j = await (await agente('criativo-ajustes', null, 'GET')).json(); assert.ok(!j.desativado && Array.isArray(j.itens));
    assert.equal((await (await J('/api/leitura?acao=estado')).json()).criativoDesativado, false);
    assert.equal((await (await J('/api/drive?marca=C&acao=rascunhos')).json()).agenteAtivo, true);
  } finally { srv.close(); if (antes === undefined) delete process.env.CRIATIVO_ATIVO; else process.env.CRIATIVO_ATIVO = antes; }
});

test('cérebro: o aviso "agente criativo desligado" só aparece quando ele caiu sem querer; desativado de propósito, nada a avisar', () => {
  const B = require('../public/assets/js/brain/index.mjs').default;
  const clients = [{ key: 'M', name: 'Minas Farma', services: ['redes'] }];
  const posts = [{ code: 'C-M10', b: 'M', title: 'Fraldas', date: '2026-11-28', status: 'plan', format: 'Carrossel', steps: {} }];
  const rodar = extra => B.run({ today: '2026-11-27', clients, posts, weeks: [], gens: [], needsClient: () => false, planSource: { source: 'central' }, criacao: { criativoLigado: false, rascunhos: [], drive: { M: { ligado: true, posts: [] } }, ...extra } });
  const achou = r => [r.decision, ...r.also, ...r.radar, ...r.wins].filter(Boolean).some(f => f.chave === 'cria-desligado');
  assert.equal(achou(rodar({})), true, 'ligado no servidor mas parado no computador: avisa');
  assert.equal(achou(rodar({ criativoDesativado: true })), false, 'desativado de propósito: não avisa');
});
