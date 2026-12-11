const { createHash, timingSafeEqual } = require('node:crypto');
const LOJAS = Object.freeze({ 3: 'Minas Farma', 4: 'Farma e Farma' });
const MARCAS = Object.freeze({ 3: 'M', 4: 'F' });
const semZeros = s => String(s || '').replace(/^0+(?=\d)/, '');
const segundaDe = dia => { const d = new Date(Date.parse(dia + 'T12:00:00Z')); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
function lojasPermitidas(u){
  if(!u||u.trocar)return [];
  const m=require('./scope').scopeOf(u);
  return [3,4].filter(id=>m?m.has(MARCAS[id]):u.tipo!=='cliente'&&u.papel==='admin');
}
const dataLocal = (now = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const dataValida = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
function validar(body, now = new Date()) {
  const fields = ['loja','dia','totalCentavos','compras','capturadoEm','linhas','unidades','categorias','produtos'];
  if (!body || Array.isArray(body) || typeof body !== 'object' || Object.keys(body).length !== fields.length || !fields.every(k => Object.hasOwn(body,k))) return null;
  const { loja,dia,totalCentavos,compras,capturadoEm,linhas,unidades,categorias,produtos } = body;
  if (![3,4].includes(loja) || !dataValida(dia) || dia > dataLocal(now) || !Number.isSafeInteger(totalCentavos) || totalCentavos < 0 || totalCentavos > 1e12 ||
      !Number.isSafeInteger(compras) || compras < 0 || compras > 1e7 || (compras === 0 && totalCentavos !== 0)) return null;
  const t = typeof capturadoEm === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(capturadoEm) ? Date.parse(capturadoEm) : NaN;
  if (!Number.isFinite(t) || new Date(t).toISOString() !== capturadoEm || t > +now + 300000 || dia > dataLocal(new Date(t))) return null;
  const int=(x,max)=>Number.isSafeInteger(x)&&x>=0&&x<=max;
  if(!int(linhas,10000)||!int(unidades,1e7)||compras>linhas||unidades<linhas||
      (linhas===0&&(compras!==0||unidades!==0||totalCentavos!==0))||(linhas>0&&compras===0))return null;
  function grupos(lista,isProduct){
    if(!Array.isArray(lista)||lista.length>Math.min(linhas,isProduct?3500:500))return null;
    const keys=new Set(),clean=[];let n=0,m=0;
    for(const a of lista){
      if(!a||typeof a!=='object'||Object.keys(a).length!==(isProduct?5:3)||
        typeof a.nome!=='string'||a.nome!==a.nome.trim()||!a.nome||a.nome.length>180||/[\u0000-\u001f]/.test(a.nome)||
        !int(a.unidades,1e7)||a.unidades===0||(!Number.isSafeInteger(a.centavos)||Math.abs(a.centavos)>1e12))return null;
      if(isProduct&&(!/^\d{1,24}$/.test(a.codigo||'')||typeof a.codigo!=='string'||!['produto','taxa','avulso'].includes(a.tipo)))return null;
      const key=isProduct?a.codigo:a.nome;
      if(keys.has(key))return null;keys.add(key);n+=a.unidades;m+=a.centavos;
      clean.push(isProduct?{codigo:a.codigo,nome:a.nome,tipo:a.tipo,unidades:a.unidades,centavos:a.centavos}:{nome:a.nome,unidades:a.unidades,centavos:a.centavos});
    }
    return n===unidades&&m===totalCentavos?clean:null;
  }
  const cats=grupos(categorias,false), prods=grupos(produtos,true);
  if(!cats||!prods)return null;
  return {loja,dia,totalCentavos,compras,capturadoEm,linhas,unidades,categorias:cats,produtos:prods};
}
const hash = x => createHash('sha256').update(x).digest();
function autorizado(header, token) {
  const m = /^Bearer ([a-zA-Z0-9_-]{43,128})$/.exec(String(header || ''));
  return typeof token === 'string' && token.length >= 43 && !!m && timingSafeEqual(hash(m[1]), hash(token));
}
const newer = (old, snapshot) => !old || snapshot.capturadoEm > old.capturadoEm;
const SQL = `
CREATE SCHEMA IF NOT EXISTS n7;
CREATE TABLE IF NOT EXISTS n7.coleta_vendas_dia (
  loja smallint NOT NULL CHECK (loja IN (3,4)), dia date NOT NULL,
  total_centavos bigint NOT NULL CHECK (total_centavos >= 0), compras integer NOT NULL CHECK (compras >= 0),
  detalhe jsonb NOT NULL, capturado_em timestamptz NOT NULL, recebido_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (loja, dia)
);
ALTER TABLE n7.coleta_vendas_dia ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON n7.coleta_vendas_dia FROM PUBLIC;
CREATE TABLE IF NOT EXISTS n7.coleta_vendas_redeploy (
  dia date PRIMARY KEY, status text NOT NULL CHECK(status IN ('reservado','solicitado','indefinido')),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE n7.coleta_vendas_redeploy ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON n7.coleta_vendas_redeploy FROM PUBLIC;
`;
class Mem {
  constructor(){ this.rows = new Map(); this.deploys=new Map(); }
  async reservarDeploy(dia){if(this.deploys.has(dia))return 'existente';const ready=[3,4].every(id=>{const r=this.rows.get(id+':'+dia);return r&&ehFechamento(r.dia,r.capturadoEm);});if(!ready)return 'incompleto';this.deploys.set(dia,'reservado');return 'reservado';}
  async registrarDeploy(dia,status){if(this.deploys.has(dia))this.deploys.set(dia,status);}
  /* vendas por produto de uma loja, só dos dias já fechados (depois das 22h), somadas no período */
  async produtosAgregados(loja, { desde = '' } = {}) {
    const rows = [...this.rows.values()].filter(r => r.loja === loja && ehFechamento(r.dia, r.capturadoEm) && (!desde || r.dia >= desde)), mapa = new Map();
    rows.forEach(r => r.produtos.forEach(p => { if (p.tipo !== 'produto') return; const x = mapa.get(p.codigo) || { codigo: p.codigo, nome: p.nome, unidades: 0, centavos: 0, dias: 0 }; x.unidades += p.unidades; x.centavos += p.centavos; x.dias++; mapa.set(p.codigo, x); }));
    return { dias: rows.map(r => r.dia).sort(), totalCentavos: rows.reduce((t, r) => t + r.totalCentavos, 0), produtos: [...mapa.values()] };
  }
  /* recibo do dia: só QUANDO cada loja foi capturada; nenhum valor de venda sai daqui */
  async recibo(dia) { return Object.fromEntries([3, 4].map(id => { const r = this.rows.get(id + ':' + dia); return [id, r ? { capturadoEm: r.capturadoEm } : null]; })); }
  /* vendas por produto somadas por semana (segunda a domingo), só de dias fechados: a base do momento das categorias */
  async produtosPorSemana(loja, { desde = '' } = {}) {
    const rows = [...this.rows.values()].filter(r => r.loja === loja && ehFechamento(r.dia, r.capturadoEm) && (!desde || r.dia >= desde)), mapa = new Map();
    rows.forEach(r => r.produtos.forEach(p => { if (p.tipo !== 'produto') return; const k = segundaDe(r.dia) + '|' + p.codigo, x = mapa.get(k) || { semana: segundaDe(r.dia), codigo: p.codigo, nome: p.nome, unidades: 0, centavos: 0 }; x.unidades += p.unidades; x.centavos += p.centavos; mapa.set(k, x); }));
    return { dias: rows.map(r => r.dia).sort(), linhas: [...mapa.values()] };
  }
  /* linhas de produto por dia (só dias fechados), só dos códigos e nomes pedidos: o que mede o resultado de campanha */
  async produtosPorDia(loja, { desde = '', codigos = [], nomes = [] } = {}) {
    const cod = new Set(codigos.map(semZeros)), nom = new Set(nomes.map(n => String(n).trim().toUpperCase()));
    const rows = [...this.rows.values()].filter(r => r.loja === loja && ehFechamento(r.dia, r.capturadoEm) && (!desde || r.dia >= desde)), linhas = [];
    rows.forEach(r => r.produtos.forEach(p => { if (p.tipo === 'produto' && (cod.has(semZeros(p.codigo)) || nom.has(String(p.nome).trim().toUpperCase()))) linhas.push({ dia: r.dia, codigo: p.codigo, nome: p.nome, unidades: p.unidades, centavos: p.centavos }); }));
    return { dias: rows.map(r => r.dia).sort(), linhas };
  }
  async salvar(s){ const key = s.loja + ':' + s.dia; if(!newer(this.rows.get(key),s)) return false; this.rows.set(key,s); return true; }
  async listar({loja,dia}={}){ const all=[...this.rows.values()].sort((a,b)=>b.dia.localeCompare(a.dia)||a.loja-b.loja);return loja&&dia?all.filter(x=>x.loja===loja&&x.dia===dia):all.slice(0,120).map(({categorias,produtos,...x})=>x); }
}
class Pg {
  constructor(driver){ this.driver=driver; }
  async ready(){ if(!this.init) this.init=require("./pg-init").criar(this.driver.pool,SQL).catch(e=>{this.init=null;throw e;}); await this.init; }
  async salvar(s){
    await this.ready();
    const r=await this.driver.pool.query(`INSERT INTO n7.coleta_vendas_dia (loja,dia,total_centavos,compras,capturado_em,detalhe)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (loja,dia) DO UPDATE SET total_centavos=excluded.total_centavos,
    compras=excluded.compras,capturado_em=excluded.capturado_em,detalhe=excluded.detalhe,recebido_em=now()
    WHERE coleta_vendas_dia.capturado_em < excluded.capturado_em`, [s.loja,s.dia,s.totalCentavos,s.compras,s.capturadoEm,JSON.stringify({linhas:s.linhas,unidades:s.unidades,categorias:s.categorias,produtos:s.produtos})]);
    return r.rowCount===1;
  }
  async reservarDeploy(dia){
    await this.ready();
    const r=await this.driver.pool.query(`INSERT INTO n7.coleta_vendas_redeploy (dia,status)
      SELECT $1,'reservado' WHERE (SELECT count(*) FROM n7.coleta_vendas_dia
      WHERE dia=$1 AND loja IN(3,4) AND (capturado_em AT TIME ZONE 'America/Sao_Paulo') >= $1::date + time '22:00')=2
      ON CONFLICT DO NOTHING RETURNING dia`,[dia]);
    if(r.rowCount===1)return 'reservado';
    return (await this.driver.pool.query('SELECT 1 FROM n7.coleta_vendas_redeploy WHERE dia=$1',[dia])).rowCount?'existente':'incompleto';
  }
  async registrarDeploy(dia,status){
    await this.ready();
    await this.driver.pool.query('UPDATE n7.coleta_vendas_redeploy SET status=$2,atualizado_em=now() WHERE dia=$1 AND status=\'reservado\'',[dia,status]);
  }
  async produtosAgregados(loja,{desde=''}={}){
    await this.ready();
    const fech="(capturado_em AT TIME ZONE 'America/Sao_Paulo') >= dia + time '22:00'", filtro=`loja=$1 AND ($2::text='' OR dia >= $2::date) AND ${fech}`;
    const d=await this.driver.pool.query(`SELECT to_char(dia,'YYYY-MM-DD') AS dia,total_centavos FROM n7.coleta_vendas_dia WHERE ${filtro} ORDER BY dia`,[loja,desde]);
    const p=await this.driver.pool.query(`SELECT x->>'codigo' AS codigo, max(x->>'nome') AS nome, sum((x->>'unidades')::bigint) AS unidades, sum((x->>'centavos')::bigint) AS centavos, count(*) AS dias
      FROM n7.coleta_vendas_dia, jsonb_array_elements(detalhe->'produtos') AS x WHERE ${filtro} AND x->>'tipo'='produto' GROUP BY 1`,[loja,desde]);
    return {dias:d.rows.map(r=>r.dia),totalCentavos:d.rows.reduce((t,r)=>t+Number(r.total_centavos),0),produtos:p.rows.map(r=>({codigo:r.codigo,nome:r.nome,unidades:Number(r.unidades),centavos:Number(r.centavos),dias:Number(r.dias)}))};
  }
  async recibo(dia){
    await this.ready();
    const r=await this.driver.pool.query('SELECT loja, capturado_em FROM n7.coleta_vendas_dia WHERE dia=$1 AND loja IN (3,4)',[dia]);
    return Object.fromEntries([3,4].map(id=>{const x=r.rows.find(y=>Number(y.loja)===id);return [id,x?{capturadoEm:new Date(x.capturado_em).toISOString()}:null];}));
  }
  async produtosPorSemana(loja,{desde=''}={}){
    await this.ready();
    const fech="(capturado_em AT TIME ZONE 'America/Sao_Paulo') >= dia + time '22:00'", filtro=`loja=$1 AND ($2::text='' OR dia >= $2::date) AND ${fech}`;
    const d=await this.driver.pool.query(`SELECT to_char(dia,'YYYY-MM-DD') AS dia FROM n7.coleta_vendas_dia WHERE ${filtro} ORDER BY dia`,[loja,desde]);
    const p=await this.driver.pool.query(`SELECT to_char(date_trunc('week', dia),'YYYY-MM-DD') AS semana, x->>'codigo' AS codigo, max(x->>'nome') AS nome, sum((x->>'unidades')::bigint) AS unidades, sum((x->>'centavos')::bigint) AS centavos
      FROM n7.coleta_vendas_dia, jsonb_array_elements(detalhe->'produtos') AS x WHERE ${filtro} AND x->>'tipo'='produto' GROUP BY 1,2`,[loja,desde]);
    return {dias:d.rows.map(r=>r.dia),linhas:p.rows.map(r=>({semana:r.semana,codigo:r.codigo,nome:r.nome,unidades:Number(r.unidades),centavos:Number(r.centavos)}))};
  }
  async produtosPorDia(loja,{desde='',codigos=[],nomes=[]}={}){
    await this.ready();
    const fech="(capturado_em AT TIME ZONE 'America/Sao_Paulo') >= dia + time '22:00'", filtro=`loja=$1 AND ($2::text='' OR dia >= $2::date) AND ${fech}`;
    const d=await this.driver.pool.query(`SELECT to_char(dia,'YYYY-MM-DD') AS dia FROM n7.coleta_vendas_dia WHERE ${filtro} ORDER BY dia`,[loja,desde]);
    const p=await this.driver.pool.query(`SELECT to_char(dia,'YYYY-MM-DD') AS dia, x->>'codigo' AS codigo, x->>'nome' AS nome, (x->>'unidades')::bigint AS unidades, (x->>'centavos')::bigint AS centavos
      FROM n7.coleta_vendas_dia, jsonb_array_elements(detalhe->'produtos') AS x WHERE ${filtro} AND x->>'tipo'='produto'
      AND (regexp_replace(x->>'codigo','^0+(?=[0-9])','') = ANY($3::text[]) OR upper(btrim(x->>'nome')) = ANY($4::text[])) ORDER BY 1`,[loja,desde,codigos.map(semZeros),nomes.map(n=>String(n).trim().toUpperCase())]);
    return {dias:d.rows.map(r=>r.dia),linhas:p.rows.map(r=>({dia:r.dia,codigo:r.codigo,nome:r.nome,unidades:Number(r.unidades),centavos:Number(r.centavos)}))};
  }
  async listar({loja,dia}={}){
    await this.ready();
    const fields="loja, to_char(dia,'YYYY-MM-DD') AS dia,total_centavos,compras,capturado_em";
    const dados=loja&&dia?await this.driver.pool.query(`SELECT ${fields}, detalhe FROM n7.coleta_vendas_dia WHERE loja=$1 AND dia=$2`,[loja,dia]):
      await this.driver.pool.query(`SELECT ${fields}, jsonb_build_object('linhas',detalhe->'linhas','unidades',detalhe->'unidades') AS detalhe FROM n7.coleta_vendas_dia ORDER BY dia DESC, loja LIMIT 120`);
    return dados.rows.map(x=>({loja:x.loja,dia:x.dia,totalCentavos:Number(x.total_centavos),compras:x.compras,capturadoEm:new Date(x.capturado_em).toISOString(),...x.detalhe}));
  }
}
let db;
function backend(){
  const c=require('./config').cfg();
  const databaseUrl=process.env.VENDAS_DATABASE_URL||(c.driver==='pg'?c.databaseUrl:'');
  if(databaseUrl){
    if(!(db instanceof Pg)||db.driver.url!==databaseUrl) db=new Pg(new (require('./pg-driver').PgDriver)(databaseUrl));
    return db;
  }
  if(c.hosted) throw Object.assign(new Error('Configure Postgres para habilitar a coleta de vendas.'),{status:503,expose:true});
  if(!(db instanceof Mem)) db=new Mem();
  return db;
}
function ehFechamento(dia,iso){
  const t=new Date(iso), d=dataLocal(t);
  const h=+new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'}).format(t);
  return d>dia || (d===dia&&h>=22);
}
function urlHook(raw,projectId){
  if(!raw||!/^prj_[A-Za-z0-9]+$/.test(projectId||''))return null;
  try{
    const u=new URL(raw), p=u.pathname.split('/');
    return u.origin==='https://api.vercel.com'&&!u.username&&!u.password&&!u.search&&!u.hash&&
      p.length===6&&p.slice(1,4).join('/')==='v1/integrations/deploy'&&p[4]===projectId&&/^[A-Za-z0-9_-]+$/.test(p[5])?u.href:null;
  }catch{return null;}
}
module.exports = { LOJAS,MARCAS,lojasPermitidas,dataLocal,dataValida,validar,autorizado,backend,Mem,ehFechamento,urlHook };
