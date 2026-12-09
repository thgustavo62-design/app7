'use strict';
const Core = (() => {
  const TZ='America/Sao_Paulo';
  const dateFmt=new Intl.DateTimeFormat('sv-SE',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'});
  const partsFmt=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
  const dateAt=ms=>dateFmt.format(new Date(ms));
  const parts=ms=>Object.fromEntries(partsFmt.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
  function local22(day){
    const want=Date.parse(day+'T22:00:00Z');
    let t=want;
    for(let i=0;i<4;i++){
      const p=parts(t), got=Date.parse(p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+':00Z');
      if(got===want)return t;
      t+=want-got;
    }
    throw new Error('Horário local não encontrado.');
  }
  function diaAgendado(now){
    const d=dateAt(now);
    if(now>=local22(d)) return d;
    return new Date(Date.parse(d+'T00:00:00Z')-86400000).toISOString().slice(0,10);
  }
  function cents(value){
    const str=String(value).trim().replace(/^R\$\s*/,'');
    if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{2}$/.test(str)) throw new Error('Total em reais ilegível.');
    const n=Number(str.replace(/[.,]/g,''));
    if(!Number.isSafeInteger(n)||n>1e12)throw new Error('Total fora dos limites.');
    return n;
  }
  function count(value){
    const str=String(value).trim();
    if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(str)) throw new Error('Número de compras ilegível.');
    const n=Number(str.replaceAll('.',''));
    if(!Number.isSafeInteger(n)||n>1e7)throw new Error('Número de compras fora dos limites.');
    return n;
  }
  function snapshot(loja,dia,m,now){
    if(![3,4].includes(loja)||m.loja!==String(loja))throw new Error('Loja não confirmada na tela.');
    if(m.de!==dia||m.ate!==dia||m.status!=='ATIVAS')throw new Error('Período ou situação não confirmados na tela.');
    const {totalCentavos,compras,unidades,linhas,categorias,produtos}=m;
    if(compras===0&&totalCentavos!==0) throw new Error('Total e compras inconsistentes.');
    return {loja,dia,totalCentavos,compras,unidades,linhas,categorias,produtos,capturadoEm:new Date(now).toISOString()};
  }
  return {dateAt,local22,diaAgendado,cents,count,snapshot};
})();
if(typeof module==='object')module.exports=Core;
