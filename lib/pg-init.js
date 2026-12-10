'use strict';
/* Criação das tabelas no primeiro acesso, uma de cada vez em todo o banco.
   Antes, cada módulo (banco principal, fila de leitura, coleta de vendas, Rotor) rodava o seu CREATE ... IF NOT EXISTS sem trava;
   duas funções da Vercel iniciando juntas se travavam uma na outra ("deadlock detected"). Aqui todas esperam na mesma trava do
   Postgres, dentro de uma transação, e repetem se mesmo assim o banco derrubar uma delas (40P01 deadlock, 40001 serialização). */
const LOCK = 7370001;           /* chave própria; os bloqueios por aba do pg-driver usam hashtext e não colidem */
const RETRY = new Set(['40P01', '40001']);
const pause = ms => new Promise(r => setTimeout(r, ms));

async function criar(pool, sql, { tentativas = 4, espera = pause } = {}) {
  for (let i = 1; ; i++) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
      await c.query(sql);
      await c.query('COMMIT');
      return;
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch (x) { /* conexão já perdida */ }
      if (!RETRY.has(e && e.code) || i >= tentativas) throw e;
      await espera(80 * i + Math.floor(Math.random() * 80));
    } finally { c.release(); }
  }
}

module.exports = { criar, LOCK };
