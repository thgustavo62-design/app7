'use strict';
document.getElementById('baixar').addEventListener('click',()=>{
 const dados=document.getElementById('dados'), estado=document.getElementById('estado');
 try {
  const s=JSON.parse(dados.value), k=Object.keys(s).sort().join(',');
  if(k!=='capturadoEm,dia,vendas'||!/^\d{4}-\d{2}-\d{2}$/.test(s.dia)||!Number.isFinite(Date.parse(s.capturadoEm))||Object.keys(s.vendas).sort().join(',')!=='3,4')throw 0;
  const fields='ate,categorias,compras,de,linhas,loja,produtos,status,totalCentavos,unidades';
  if(!['3','4'].every(n=>{const x=s.vendas[n];return Object.keys(x).sort().join(',')===fields&&x.loja===n&&x.de===s.dia&&x.ate===s.dia&&x.status==='ATIVAS'&&
   Array.isArray(x.categorias)&&x.categorias.every(r=>Object.keys(r).sort().join(',')==='centavos,nome,unidades')&&
   Array.isArray(x.produtos)&&x.produtos.every(r=>Object.keys(r).sort().join(',')==='centavos,codigo,nome,tipo,unidades');}))throw 0;
  const url=URL.createObjectURL(new Blob([JSON.stringify(s)],{type:'application/json'})), a=document.createElement('a');
  a.href=url;a.download='app7-vendas-'+s.dia+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  dados.value=''; estado.textContent='Arquivo criado no navegador.';
 }catch{estado.textContent='Formato inesperado; nenhum arquivo criado.';}
});
