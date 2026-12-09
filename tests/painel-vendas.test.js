'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {conciliarSemanas}=require('../public/assets/js/painel-vendas');
const d=(i,loja=3,locked=true)=>({dia:'2026-12-'+String(i).padStart(2,'0'),loja,
  capturadoEm:'2026-12-'+String(i+(locked?1:0)).padStart(2,'0')+'T01:00:00Z',totalCentavos:101,compras:1});
test('semana só entra com sete dias fechados para a mesma loja; vendas zero não são ausência',()=>{
  const week=Array.from({length:7},(_,i)=>d(i+7));
  week[2].totalCentavos=0;
  assert.deepEqual(conciliarSemanas([], [...week.slice(0,6), d(13,4), d(13,3,false)]),[]);
  assert.deepEqual(conciliarSemanas([], [...week,d(7,4)]),[
    {inicio:'2026-12-07',marca:'M',tipo:'semana',coletaExtra:true,fonte:'Extra Farma',vendas:6.06,compras:7,dias:[1.01,1.01,0,1.01,1.01,1.01,1.01]}]);
});
test('semana importada preserva Meta e nunca pisa em vendas existentes',()=>{
  const week=Array.from({length:7},(_,i)=>d(i+7,4));
  const row={inicio:'2026-12-07',marca:'F',tipo:'semana',ig:{views:12}};
  assert.equal(conciliarSemanas([row],week)[0].ig,row.ig);
  assert.equal(row.vendas,undefined);
  assert.equal(conciliarSemanas([{...row,vendas:0}],week)[0].vendas,0);
});
