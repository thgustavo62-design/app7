'use strict';
const S = require('./coleta-vendas');
const I = require('./rotor-inventario');
const KEYS = ['M','F'];
const CAT = new Set(['beleza','higiene','conveniencia']);
const norm = v => v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
const goodTxt = (v,n) => typeof v === 'string' && v.length > 0 && v.length <= n && v === v.trim() && !/[\x00-\x1f\x7f]/.test(v);
const nint = (v,m=100000) => Number.isSafeInteger(v) && v >= 0 && v <= m;
const amount = (v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e12);
function cleanReport(r, linhas, key) {
  if(!r || !Array.isArray(r.prior) || r.prior.length > Math.min(linhas,1000) ||
     !Array.isArray(r.categorias) || r.categorias.length > 3 ||
     ![r.faltaCadastro,r.semVendaMedida,r.ambiguos].every(n => nint(n,linhas))) return null;
  const prior = [], seen=new Set(), cats=new Set(), categorias=[];
  for(const item of r.prior) {
    if(!item || typeof item.ean !== 'string' || !/^\d{8,14}$/.test(item.ean) || seen.has(item.ean) ||
      !goodTxt(item.nome,180) || !goodTxt(item.categoria,40) || !CAT.has(norm(item.categoria)) ||
      !nint(item.saldo,1e7) || item.saldo===0 || !nint(item.rede,1e7) || ![item.atual,item.piso,item.capital].every(amount) ||
      ![true,false,null].includes(item.margem) || !goodTxt(item.recomendacao,240)) return null;
    if(Object.hasOwn(item,key) && item[key] !== item.saldo) return null;
    seen.add(item.ean);
    const {ean,nome,categoria,saldo,rede,atual,piso,capital,margem,recomendacao}=item;
    prior.push({ean,nome,categoria,saldo,rede,atual,piso,capital,margem,recomendacao});
  }
  for(const item of r.categorias) {
    if(!item || !goodTxt(item.nome,40) || !CAT.has(norm(item.nome)) || cats.has(norm(item.nome)) ||
      !nint(item.itens,linhas) || !nint(item.unidades,1e9) || !nint(item.comCusto,item.itens) || !amount(item.capital))return null;
    cats.add(norm(item.nome));
    const {nome,itens,unidades,capital,comCusto}=item;
    categorias.push({nome,itens,unidades,capital,comCusto});
  }
  const totalCandidatos=r.totalCandidatos ?? categorias.reduce((t,c)=>t+c.itens,0);
  if (!nint(totalCandidatos,linhas)||totalCandidatos<prior.length) return null;
  const extras={};
  if(r.comSaldo!==undefined){if(!nint(r.comSaldo,linhas))return null;extras.comSaldo=r.comSaldo;}
  if(r.revisao!==undefined){
    if(!Array.isArray(r.revisao) || r.revisao.length>60 || !nint(r.totalRevisao,r.faltaCadastro) || r.totalRevisao<r.revisao.length)return null;
    const revisao=[];
    for(const x of r.revisao){
      if(!x || typeof x.ean!=='string' || !/^\d{8,14}$/.test(x.ean) || seen.has(x.ean) || !goodTxt(x.nome,180) ||
         !['Higiene','Beleza'].includes(x.categoria) || !nint(x.saldo,1e7) || x.saldo===0 || !nint(x.rede,1e7))return null;
      seen.add(x.ean);
      const {ean,nome,categoria,saldo,rede}=x;
      revisao.push({ean,nome,categoria,saldo,rede});
    }
    Object.assign(extras,{revisao,totalRevisao:r.totalRevisao});
  }
  if(r.sinais!==undefined){
    extras.sinais={};
    for(const k of ['atrair','ruptura']){
      const s=r.sinais?.[k];
      if(!s || !nint(s.total,linhas) || !Array.isArray(s.itens) || s.itens.length>80 || s.total<s.itens.length)return null;
      const itens=[], codigos=new Set();
      for(const x of s.itens){
        if(!x || typeof x.ean!=='string' || !/^\d{8,14}$/.test(x.ean) || codigos.has(x.ean) ||
          !goodTxt(x.nome,180) || !goodTxt(x.categoria,40) || !CAT.has(norm(x.categoria)) ||
          !nint(x.saldo,1e7) || x.saldo===0 || (k==='atrair'?x.saldo<4:x.saldo>3) ||
          !nint(x.rede,1e7) || x.rede<12 || typeof x.conferir!=='boolean')return null;
        codigos.add(x.ean);
        const {ean,nome,categoria,saldo,rede,conferir}=x;
        itens.push({ean,nome,categoria,saldo,rede,conferir});
      }
      extras.sinais[k]={total:s.total,itens};
    }
  }
  return {prior,categorias,totalCandidatos,faltaCadastro:r.faltaCadastro,semVendaMedida:r.semVendaMedida,ambiguos:r.ambiguos,...extras};
}
function validar(body, now=new Date()) {
  if(!body || !S.dataValida(body.dia) || !nint(body.linhas,100000) || body.linhas===0 || !body.lojas ||
     !KEYS.every(k=>Object.hasOwn(body.lojas,k))) return null;
  const {dia,coletadoEm,linhas}=body;
  const t=new Date(coletadoEm);
  if(!Number.isFinite(+t)||t.toISOString()!==coletadoEm||+t>+now+300000||+now-+t>86400000||
     !S.ehFechamento(dia,t)||+now-Date.parse(dia+'T00:00:00Z')>172800000) return null;
  const lojas=Object.fromEntries(KEYS.map(k=>[k,cleanReport(body.lojas[k],linhas,k)]));
  if(!KEYS.every(k=>lojas[k]))return null;
  const inventario=body.inventarioCompactado===undefined?null:I.unpack(body.inventarioCompactado,linhas);
  if(body.inventarioCompactado!==undefined&&!inventario)return null;
  return {dia,coletadoEm,linhas,lojas,inventario};
}
class Mem {
  constructor(){this.rows=new Map();}
  async salvar(s){const antigo=this.rows.get(s.dia);if(antigo && antigo.coletadoEm>=s.coletadoEm)return false;this.rows.set(s.dia,s);return true;}
  async baseRascunho(loja){
    const s=[...this.rows.values()].sort((a,b)=>b.dia.localeCompare(a.dia))[0];
    if(!KEYS.includes(loja)||!s?.inventario||!s.lojas[loja])return null;
    const prior=new Set(s.lojas[loja].prior?.map(x=>x.ean)||[]);
    return {disponivel:true,coletadoEm:s.coletadoEm,estoque:s.lojas[loja].comSaldo??null,foraCadastro:s.lojas[loja].faltaCadastro??null,itens:s.inventario.filter(x=>prior.has(x[0])).map(x=>I.project(x,loja))};
  }
  async inventarioCompleto(loja){
    const s=[...this.rows.values()].sort((a,b)=>b.dia.localeCompare(a.dia))[0];
    if(!KEYS.includes(loja)||!s?.inventario||!s.lojas[loja])return null;
    return {coletadoEm:s.coletadoEm,linhas:s.linhas,rows:s.inventario,relatorio:s.lojas[loja]};
  }
  async lerEstoque(loja,f){
    const s=[...this.rows.values()].sort((a,b)=>b.dia.localeCompare(a.dia))[0];
    if(!s?.inventario)return I.resposta(null,loja,f);
    const v=I.filtrar(s.inventario,loja,f);
    return I.resposta(s,loja,f,v.itens,v.total);
  }
  async recibo(dia){const s=this.rows.get(dia);return s?{coletadoEm:s.coletadoEm,lojas:Object.keys(s.lojas||{})}:null;}
  async ler(loja){if(!KEYS.includes(loja))return null;const s=[...this.rows.values()].sort((a,b)=>b.dia.localeCompare(a.dia))[0];return s?{dia:s.dia,coletadoEm:s.coletadoEm,linhas:s.linhas,origem:'Extra Farma',dados:s.lojas[loja]}:null;}
}
const SQL=`
CREATE SCHEMA IF NOT EXISTS n7;
CREATE TABLE IF NOT EXISTS n7.rotor_estoque_dia (
 dia date PRIMARY KEY, coletado_em timestamptz NOT NULL,
 linhas integer NOT NULL CHECK(linhas BETWEEN 1 AND 100000),
 lojas jsonb NOT NULL CHECK(jsonb_typeof(lojas)='object')
);
ALTER TABLE n7.rotor_estoque_dia ADD COLUMN IF NOT EXISTS inventario jsonb;
ALTER TABLE n7.rotor_estoque_dia ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON n7.rotor_estoque_dia FROM PUBLIC;
`;
class Pg {
  constructor(driver){this.driver=driver;}
  async ready(){if(!this.init)this.init=require("./pg-init").criar(this.driver.pool,SQL).catch(e=>{this.init=null;throw e;});await this.init;}
  async recibo(dia){
    await this.ready();
    const q=await this.driver.pool.query('SELECT coletado_em, ARRAY(SELECT jsonb_object_keys(lojas)) AS lojas FROM n7.rotor_estoque_dia WHERE dia=$1',[dia]);
    return q.rows[0]?{coletadoEm:new Date(q.rows[0].coletado_em).toISOString(),lojas:q.rows[0].lojas}:null;
  }
  async salvar(s){
    await this.ready();
    const q=await this.driver.pool.query(`INSERT INTO n7.rotor_estoque_dia(dia,coletado_em,linhas,lojas,inventario)
       VALUES($1,$2,$3,$4,$5) ON CONFLICT(dia) DO UPDATE
       SET coletado_em=excluded.coletado_em, linhas=excluded.linhas, lojas=excluded.lojas, inventario=excluded.inventario
       WHERE rotor_estoque_dia.coletado_em < excluded.coletado_em`,[s.dia,s.coletadoEm,s.linhas,JSON.stringify(s.lojas),s.inventario===null||s.inventario===undefined?null:JSON.stringify(s.inventario)]);
    return q.rowCount===1;
  }
  async baseRascunho(loja){
    if(!KEYS.includes(loja))return null;
    await this.ready();
    const q=await this.driver.pool.query(`
      WITH ultimo AS (
        SELECT coletado_em,inventario,lojas->($1::text) AS relatorio
        FROM n7.rotor_estoque_dia WHERE lojas ? ($1::text) ORDER BY dia DESC LIMIT 1
      )
      SELECT coletado_em,inventario IS NOT NULL AS disponivel,relatorio->'comSaldo' AS estoque,relatorio->'faltaCadastro' AS fora_cadastro,
        (SELECT jsonb_agg(v)
           FROM jsonb_array_elements(inventario) AS source(v)
           JOIN jsonb_array_elements(relatorio->'prior') AS candidate(c) ON v->>0=c->>'ean') AS itens
      FROM ultimo`,[loja]);
    const s=q.rows[0];
    if(!s?.disponivel)return null;
    return {disponivel:true,coletadoEm:new Date(s.coletado_em).toISOString(),estoque:s.estoque??null,foraCadastro:s.fora_cadastro??null,
      itens:(s.itens||[]).map(x=>I.project(x,loja))};
  }
  async inventarioCompleto(loja){
    if(!KEYS.includes(loja))return null;
    await this.ready();
    const q=await this.driver.pool.query(`SELECT coletado_em,linhas,inventario,lojas->($1::text) AS relatorio
      FROM n7.rotor_estoque_dia WHERE lojas ? ($1::text) AND inventario IS NOT NULL ORDER BY dia DESC LIMIT 1`,[loja]);
    const s=q.rows[0];
    return s?{coletadoEm:new Date(s.coletado_em).toISOString(),linhas:s.linhas,rows:s.inventario,relatorio:s.relatorio}:null;
  }
  async lerEstoque(loja,f){
    if(!KEYS.includes(loja))return I.resposta(null,loja,f);
    await this.ready();
    const q=await this.driver.pool.query(`
      WITH ultimo AS (SELECT linhas,coletado_em,inventario FROM n7.rotor_estoque_dia ORDER BY dia DESC LIMIT 1),
      base AS (SELECT a.v,a.ord,(a.v->>($1::integer))::numeric AS saldo,(a.v->>5)::numeric AS rede
               FROM ultimo u CROSS JOIN LATERAL jsonb_array_elements(u.inventario) WITH ORDINALITY AS a(v,ord)),
      filtrado AS (SELECT v,ord FROM base WHERE CASE $2::text
         WHEN 'com' THEN saldo>0 WHEN 'sem' THEN saldo=0 WHEN 'negativo' THEN saldo<0
         WHEN 'nao-informado' THEN saldo IS NULL WHEN 'parado' THEN saldo>0 AND rede=0 ELSE true END
         AND strpos(translate(lower(concat_ws(' ',v->>0,v->>1,v->>2)),
           'áàãâäéèêëíìîïóòôõöúùûüç','aaaaaeeeeiiiiooooouuuuc'),$3::text)>0),
      pagina AS (SELECT ord,v
                 FROM filtrado ORDER BY ord LIMIT $4 OFFSET $5)
      SELECT linhas,coletado_em,inventario IS NOT NULL AS disponivel,(SELECT count(*) FROM filtrado) AS total,
        (SELECT jsonb_agg(v ORDER BY ord) FROM pagina) AS itens FROM ultimo
    `,[I.idx(loja),f.saldo,f.busca,f.limit,f.offset]);
    const row=q.rows[0];
    const itens=(row?.itens||[]).map(x=>I.project(x,loja));
    return I.resposta(row?.disponivel?row:null,loja,f,itens,row?.total);
  }
  async ler(loja){
    if(!KEYS.includes(loja))return null;
    await this.ready();
    const q=await this.driver.pool.query(`SELECT to_char(dia,'YYYY-MM-DD') AS dia, coletado_em,linhas,lojas->($1::text) AS dados
       FROM n7.rotor_estoque_dia WHERE lojas ? ($1::text) ORDER BY dia DESC LIMIT 1`,[loja]);
    const s=q.rows[0];
    return s?{dia:s.dia,coletadoEm:new Date(s.coletado_em).toISOString(),linhas:s.linhas,origem:'Extra Farma',dados:s.dados}:null;
  }
}
let db;
function backend(){
  const c=require('./config').cfg();
  const url=process.env.VENDAS_DATABASE_URL||(c.driver==='pg'?c.databaseUrl:'');
  if(url){if(!(db instanceof Pg)||db.driver.url!==url)db=new Pg(new (require('./pg-driver').PgDriver)(url));return db;}
  if(c.hosted)throw Object.assign(new Error('Configure o banco do App7 para o Rotor.'),{status:503,expose:true});
  if(!(db instanceof Mem))db=new Mem();
  return db;
}
module.exports={validar,backend,Mem,Pg};
