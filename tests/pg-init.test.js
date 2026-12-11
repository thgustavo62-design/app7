// Criação de tabelas no primeiro acesso: serializada por uma trava do Postgres e repetida se houver deadlock.
const test = require('node:test');
const assert = require('node:assert/strict');
const { criar, LOCK } = require('../lib/pg-init');

function pool(falhas = []) {
  const log = []; let tentativa = 0, soltas = 0;
  return {
    log, get soltas() { return soltas; },
    async connect() {
      const n = ++tentativa;
      return {
        async query(sql, p) {
          log.push([n, String(sql).trim().split(/\s+/).slice(0, 2).join(' '), p]);
          const f = falhas[n - 1];
          if (f && /CREATE/.test(sql)) throw Object.assign(new Error(f.msg || 'falhou'), { code: f.code });
        },
        release() { soltas++; }
      };
    }
  };
}
const semEspera = { espera: async () => {} };

test('cria as tabelas dentro de uma transação, depois de pegar a trava única', async () => {
  const p = pool();
  await criar(p, 'CREATE SCHEMA IF NOT EXISTS n7;', semEspera);
  assert.deepEqual(p.log.map(x => x[1]), ['BEGIN', 'SELECT pg_advisory_xact_lock($1)', 'CREATE SCHEMA', 'COMMIT']);
  assert.deepEqual(p.log[1][2], [LOCK]);
  assert.equal(p.soltas, 1, 'a conexão volta para o pool');
});

test('deadlock (40P01) e falha de serialização (40001) são repetidos até passar, com ROLLBACK a cada falha', async () => {
  const p = pool([{ code: '40P01', msg: 'deadlock detected' }, { code: '40001' }]);
  await criar(p, 'CREATE TABLE x();', semEspera);
  const passos = p.log.map(x => x[0] + ':' + x[1]);
  assert.deepEqual(passos.filter(s => /ROLLBACK/.test(s)), ['1:ROLLBACK', '2:ROLLBACK']);
  assert.ok(passos.includes('3:COMMIT'), 'a terceira tentativa conclui');
  assert.equal(p.soltas, 3, 'toda conexão usada é devolvida, inclusive nas falhas');
});

test('desiste depois do limite de tentativas e devolve o erro original', async () => {
  const p = pool([1, 2, 3, 4, 5].map(() => ({ code: '40P01', msg: 'deadlock detected' })));
  await assert.rejects(criar(p, 'CREATE TABLE x();', { tentativas: 3, espera: async () => {} }), /deadlock detected/);
  assert.equal(p.log.filter(x => x[1] === 'BEGIN').length, 3, 'exatamente 3 tentativas');
});

test('outro erro (permissão, SQL inválido) não é repetido', async () => {
  const p = pool([{ code: '42501', msg: 'permission denied' }]);
  await assert.rejects(criar(p, 'CREATE TABLE x();', semEspera), /permission denied/);
  assert.equal(p.log.filter(x => x[1] === 'BEGIN').length, 1);
  assert.equal(p.soltas, 1);
});

test('os cinco módulos criam suas tabelas pelo ajudante (nenhum volta a rodar o SQL direto no pool)', () => {
  const fs = require('fs'), path = require('path');
  for (const f of ['pg-driver', 'fila', 'coleta-vendas', 'rotor-cloud', 'push-store']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', f + '.js'), 'utf8');
    assert.match(src, /pg-init"\)\.criar\(/, `${f} usa pg-init`);
    assert.ok(!/pool\.query\((SCHEMA_)?SQL\)/.test(src), `${f} não executa o SQL de criação direto no pool`);
  }
});
