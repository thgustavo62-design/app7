'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {catalogo,rotor}=require('../public/assets/js/rotor-promocoes');
const h=['EAN','Descrição BIG','Nome no app','Categoria','Subcategoria','Laboratório','Princípio ativo','Registro MS','Tarja','Controle','Retém receita','Venda no app','Visível no app','Estoque Matriz','Estoque Filial 04','Vendidos 90 d','Preço','Promoção','Custo médio','Última entrada','Margem custo médio','Foto'];
const row=(o={})=>h.map(k=>o[k]??({'EAN':'0000000123456','Descrição BIG':'Sabonete','Categoria':'Higiene','Tarja':'Sem tarja','Controle':'Sem controle','Retém receita':'Não','Estoque Matriz':12,'Estoque Filial 04':0,'Vendidos 90 d':0,'Preço':15.90,'Última entrada':9,'Custo médio':7})[k]);
test('exportação preserva EAN e separa saldos por loja',()=>{
  const rows=catalogo([h,row()]);
  assert.equal(rows[0].ean,'0000000123456');
  assert.equal(rotor(rows,'M').prior[0].piso,10);
  assert.equal(rotor(rows,'F').prior.length,0);
  assert.throws(()=>catalogo([['EAN']]),/Exportar planilha/);
});
test('giro sem dado não vira zero; não usa custo médio para sugerir piso',()=>{
  const rows=catalogo([h,row({'Vendidos 90 d':'','Última entrada':''}),row({'EAN':'1234567890128','Última entrada':'','Promoção':11.90})]);
  const r=rotor(rows,'M');
  assert.equal(r.semVendaMedida,1);
  assert.equal(r.prior[0].piso,null);
  assert.equal(r.prior[0].atual,11.90);
  assert.match(r.prior[0].recomendacao,/Já está em promoção/);
});
test('descarta ambiguidade de EAN e não recomenda itens de cadastro restrito ou indeterminado',()=>{
  const a=catalogo([h,row(),row(),row({'EAN':'1234567890128','Tarja':'Vermelha'}),row({'EAN':'1234567890135','Categoria':''}),row({'EAN':'1234567890142','Registro MS':'1234'})]);
  const r=rotor(a,'M');
  assert.equal(r.prior.length,0);
  assert.equal(r.ambiguos,2);
  assert.equal(r.faltaCadastro,3);
});
test('saldo sem giro e excesso conservador são separados de itens com giro',()=>{
  const rows=catalogo([h,row({'Vendidos 90 d':10}),row({'EAN':'1234567890128','Vendidos 90 d':2,'Promoção':8.99})]);
  const r=rotor(rows,'M');
  assert.equal(r.prior.length,1);
  assert.equal(r.prior[0].margem,false);
  assert.equal(r.categorias[0].unidades,12);
});
