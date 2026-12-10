'use strict';
const REGRAS=Object.freeze({
  padrao:{nome:'Campanha padrão',margem:20}, limpeza:{nome:'Limpeza',margem:12},
  corta:{nome:'Corta Preço',margem:10}, queima:{nome:'Queima de estoque',margem:10}
});
const LIMIT=12, HORAS=36, LUCRO_MIN=300, DESC_MAX=30, DESC_MIN=5, DESC_ALVO=12;
const CAT=new Set(['beleza','higiene','conveniencia']);
const norm=x=>String(x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
function regra(k){return Object.hasOwn(REGRAS,k)?REGRAS[k]:REGRAS.padrao;}
const cent=(x,custo=false)=>typeof x==='number'&&Number.isFinite(x)&&x>0&&x<=1e7 ?
  (custo?Math.ceil(x*100-1e-7):Math.round(x*100)):null;
const subir90=x=>Math.ceil((x-90)/100)*100+90;
const descer90=x=>Math.floor((x-90)/100)*100+90;
function sugerir(linha, margem) {
  if (!linha || !/^\d{8,14}$/.test(linha.ean) || !CAT.has(norm(linha.categoria)) ||
      !Number.isSafeInteger(linha.saldo) || linha.saldo<1 || !Number.isSafeInteger(linha.rede90) || linha.rede90<0)
    return {motivo:'inconsistente'};
  const custo=cent(linha.custoUltimaEntrada,true), precoVenda=cent(linha.precoVenda), precoPromo=cent(linha.precoPromocao);
  if(!custo)return {motivo:'semCusto'};
  // Compare com o preço efetivamente vigente; quando os dois existem, nunca compare acima do menor.
  const atual=precoPromo&&precoVenda?Math.min(precoPromo,precoVenda):precoPromo||precoVenda;
  if(!atual)return {motivo:'semPreco'};
  const piso=Math.max(Math.ceil(custo*100/(100-margem)),custo+LUCRO_MIN);
  const minimo=subir90(Math.max(piso,Math.ceil(atual*(100-DESC_MAX)/100)));
  const maximo=descer90(Math.floor(atual*(100-DESC_MIN)/100));
  if(minimo>maximo)return {motivo:'semDesconto'};
  const preco=Math.min(maximo,Math.max(minimo,descer90(Math.floor(atual*(100-DESC_ALVO)/100))));
  return {precoVenda,precoPromo,atual,custo,piso,preco,margemPct:(100*(preco-custo))/preco,descontoPct:(100*(atual-preco))/atual};
}
function montar(loja, base, k, agora=Date.now()){
  const r=regra(k), coletadoEm=base?.coletadoEm??null;
  const counters={semCusto:0,semPreco:0,semDesconto:0,inconsistente:0};
  const vazio={loja,coletadoEm,regra:r.nome,margemMin:r.margem,limite:LIMIT,total:0,revisados:0,estoque:base?.estoque??null,foraCadastro:base?.foraCadastro??null,itens:[],counters};
  if(!base?.disponivel)return {...vazio,estado:'semColeta'};
  const stamp=Date.parse(coletadoEm);
  if(!Number.isFinite(stamp)||agora-stamp>HORAS*3600000||stamp>agora+300000)return {...vazio,estado:'desatualizado'};
  const itens=[];
  for(const linha of base.itens){
    const {motivo,...calc}=sugerir(linha,r.margem);
    if(motivo){counters[motivo]++;continue;}
    const {ean,nome,categoria,saldo,rede90,custoOrigem}=linha;
    itens.push({ean,nome,categoria,saldo,rede90,custoOrigem,...calc});
  }
  itens.sort((a,b)=>Number(a.rede90!==0)-Number(b.rede90!==0)||b.saldo-a.saldo||b.descontoPct-a.descontoPct||a.ean.localeCompare(b.ean));
  return {...vazio,estado:itens.length?'pronto':'semOportunidades',revisados:base.itens.length,total:itens.length,
    titulo:'Giro de estoque · revisão de ofertas',itens:itens.slice(0,LIMIT)};
}
module.exports={REGRAS,montar,sugerir};
