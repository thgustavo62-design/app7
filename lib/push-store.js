'use strict';
/* Assinaturas de notificação (Web Push) dos aparelhos e o registro de qual dia já foi avisado.
   Uma assinatura = um aparelho de uma pessoa (endpoint + chaves que o navegador gera), com as lojas escolhidas e se mostra os valores.
   O dia avisado é gravado antes do envio: um fechamento reenviado ou a leitura de reserva da madrugada nunca avisa duas vezes. */
const V = require('./coleta-vendas');

const SQL = `
CREATE SCHEMA IF NOT EXISTS n7;
CREATE TABLE IF NOT EXISTS n7.push_assinaturas (
  endpoint text PRIMARY KEY, email text NOT NULL, p256dh text NOT NULL, auth text NOT NULL,
  lojas text NOT NULL DEFAULT '3,4', valores boolean NOT NULL DEFAULT true, aparelho text NOT NULL DEFAULT '',
  criado_em timestamptz NOT NULL DEFAULT now(), ultimo_envio timestamptz
);
ALTER TABLE n7.push_assinaturas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON n7.push_assinaturas FROM PUBLIC;
CREATE TABLE IF NOT EXISTS n7.push_envios (
  dia date PRIMARY KEY, reservado_em timestamptz NOT NULL DEFAULT now(), resultado jsonb
);
ALTER TABLE n7.push_envios ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON n7.push_envios FROM PUBLIC;
`;
const lojasDe = t => String(t || '').split(',').map(Number).filter(n => n === 3 || n === 4);
const paraLinha = r => ({ endpoint: r.endpoint, email: r.email, p256dh: r.p256dh, auth: r.auth, lojas: lojasDe(r.lojas), valores: r.valores !== false, aparelho: r.aparelho || '', criadoEm: new Date(r.criado_em || r.criadoEm).toISOString() });

class Mem {
  constructor() { this.subs = new Map(); this.envios = new Map(); }
  async salvar(s) { const antigo = this.subs.get(s.endpoint); this.subs.set(s.endpoint, { ...s, lojas: lojasDe(s.lojas.join ? s.lojas.join(',') : s.lojas), criadoEm: antigo ? antigo.criadoEm : new Date().toISOString() }); }
  async todas() { return [...this.subs.values()]; }
  async doUsuario(email) { return [...this.subs.values()].filter(s => s.email === email); }
  async remover(endpoint, email) { const s = this.subs.get(endpoint); if (!s || (email && s.email !== email)) return false; this.subs.delete(endpoint); return true; }
  async marcarEnvio() { /* sem coluna a atualizar na memória */ }
  async reservarEnvio(dia) { if (this.envios.has(dia)) return false; this.envios.set(dia, null); return true; }
  async registrarEnvio(dia, resultado) { if (this.envios.has(dia)) this.envios.set(dia, resultado); }
}
class Pg {
  constructor(driver) { this.driver = driver; }
  async ready() { if (!this.init) this.init = require("./pg-init").criar(this.driver.pool, SQL).catch(e => { this.init = null; throw e; }); await this.init; }
  async salvar(s) {
    await this.ready();
    await this.driver.pool.query(`INSERT INTO n7.push_assinaturas (endpoint,email,p256dh,auth,lojas,valores,aparelho) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (endpoint) DO UPDATE SET email=excluded.email,p256dh=excluded.p256dh,auth=excluded.auth,lojas=excluded.lojas,valores=excluded.valores,aparelho=excluded.aparelho`,
    [s.endpoint, s.email, s.p256dh, s.auth, lojasDe(s.lojas.join ? s.lojas.join(',') : s.lojas).join(','), s.valores !== false, String(s.aparelho || '').slice(0, 80)]);
  }
  async todas() { await this.ready(); return (await this.driver.pool.query('SELECT * FROM n7.push_assinaturas ORDER BY criado_em')).rows.map(paraLinha); }
  async doUsuario(email) { await this.ready(); return (await this.driver.pool.query('SELECT * FROM n7.push_assinaturas WHERE email=$1 ORDER BY criado_em', [email])).rows.map(paraLinha); }
  async remover(endpoint, email) {
    await this.ready();
    const r = await this.driver.pool.query('DELETE FROM n7.push_assinaturas WHERE endpoint=$1' + (email ? ' AND email=$2' : ''), email ? [endpoint, email] : [endpoint]);
    return r.rowCount === 1;
  }
  async marcarEnvio(endpoint) { await this.ready(); await this.driver.pool.query('UPDATE n7.push_assinaturas SET ultimo_envio=now() WHERE endpoint=$1', [endpoint]); }
  async reservarEnvio(dia) {
    await this.ready();
    return (await this.driver.pool.query('INSERT INTO n7.push_envios (dia) VALUES ($1) ON CONFLICT DO NOTHING RETURNING dia', [dia])).rowCount === 1;
  }
  async registrarEnvio(dia, resultado) { await this.ready(); await this.driver.pool.query('UPDATE n7.push_envios SET resultado=$2 WHERE dia=$1', [dia, JSON.stringify(resultado)]); }
}
/* mesma escolha de banco da coleta de vendas: Postgres quando existe, memória no desenvolvimento */
let mem, pg;
function backend() {
  const b = V.backend();
  if (b && b.driver) { if (!pg || pg.driver !== b.driver) pg = new Pg(b.driver); return pg; }
  return mem || (mem = new Mem());
}
module.exports = { backend, Mem, Pg, lojasDe };
