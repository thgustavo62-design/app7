'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {countText,preparar,lerRotor,enviarRotor}=require('../scripts/coleta-extra/rotor-cloud');
const headers=['EAN','Descrição BIG','Categoria','Registro MS','Tarja','Controle','Retém receita','Estoque Matriz','Estoque Filial 04','Vendidos 90 d','Preço','Promoção','Última entrada'];
const n=1250, dia='2026-12-09', instant='2026-12-10T01:10:00.000Z';
const row=i=>[String(1000000000000+i),'Item de teste '+i,'Higiene','','Sem tarja','Sem controle','Não',i,1,0,5,4,3];
const fixture=()=>[headers,...Array.from({length:n},(_,i)=>row(i+1))];

test('catalogue visible total, XLSX total and both separate store stock columns must reconcile',()=>{
  assert.equal(countText('28.772 produtos · página 1 de 339 · exportação'),28772);
  assert.throws(()=>countText('28.772 produtos · página 2 de 339'));
  assert.throws(()=>preparar(fixture(),n+1,dia,instant),/diverge/);
  const bad=fixture().map((r,i)=>i?[...r.slice(0,8),0,...r.slice(9)]:r);
  assert.throws(()=>preparar(bad,n,dia,instant),/estoque insuficiente/);
});

test('store ranking has bounded suggestions, independent quantity and full aggregate totals',()=>{
  const data=fixture(); data[1][4]='Tarja vermelha'; data[2][9]=null;
  const d=preparar(data,n,dia,instant);
  assert.equal(d.dia,dia);
  assert.equal(d.linhas,n);
  assert.equal(d.lojas.M.prior.length,1000);
  assert.equal(d.lojas.M.totalCandidatos,n-2);
  assert.equal(d.lojas.M.categorias[0].itens,n-2);
  assert.equal(d.lojas.M.faltaCadastro,1);
  assert.equal(d.lojas.M.semVendaMedida,1);
  assert.equal(d.lojas.M.prior[0].saldo,n);
  assert.equal(d.lojas.F.prior[0].saldo,1);
  assert.equal(d.lojas.F.prior[0].ean,'1000000000003');
  assert.equal(d.lojas.M.prior[0].F,undefined);
  assert.equal(d.lojas.M.prior[0].custo,undefined);
});

test('opens an authenticated page in place, downloads only the official export and deletes it',async()=>{
  const events=[];
  const dl={url:()=> 'blob:https://extra-farma-saas.vercel.app/synthetic',suggestedFilename:()=> 'catalogo.xlsx',path:async()=>'/tmp/fixture-xlsx',delete:async()=>events.push('delete')};
  let url;
  const page={
    goto:async u=>{url=u;events.push('goto');},url:()=>url,
    getByText:()=>({waitFor:async()=>{},textContent:async()=>n+' produtos · página 1 de 2 ·'}),
    getByRole:(_,q)=>({waitFor:async()=>{},getAttribute:async()=> 'true',click:async()=>events.push('export')}),
    waitForEvent:async()=>dl,
  };
  const snapshot=await lerRotor(page,dia,{now:()=>new Date(instant),lerPlanilha:async()=>fixture()});
  assert.equal(snapshot.coletadoEm,instant);
  assert.deepEqual(events,['goto','export','delete','goto','export','delete']);
  dl.url=()=> 'https://different.example/export.xlsx';
  let workbookRead=false;
  await assert.rejects(lerRotor(page,dia,{lerPlanilha:async()=>{workbookRead=true;return fixture();}}),
    {message:'Etapa de estoque não confirmada.',rotorEtapa:'validar a origem e o tipo de XLSX'});
  assert.equal(workbookRead,false);
  assert.equal(events.at(-1),'delete');
});

test('sends only to the hard-coded App7 Rotor API and checks the sales date/snapshot receipt',async()=>{
  const snapshot=preparar(fixture(),n,dia,instant), token='a'.repeat(43);
  const request=async(u,opts)=>{
    assert.equal(u,'https://app7-eight.vercel.app/api/coletavendas?acao=rotor');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers.authorization,'Bearer '+token);
    assert.deepEqual(JSON.parse(opts.body),snapshot);
    return new Response(JSON.stringify({ok:true,gravado:true,dia,coletadoEm:instant}));
  };
  assert.equal((await enviarRotor({snapshot,token,request})).gravado,true);
  await assert.rejects(enviarRotor({snapshot,token,request:async()=>new Response('{"ok":true,"gravado":true}')}),/Confirmação inválida/);
  await assert.rejects(enviarRotor({snapshot,token:'bad',request}),/chave/);
});

test('failed catalogue does not block the two verified sales writes or cause a redeploy',async()=>{
  const {publicar}=require('../scripts/coleta-extra/fechamento-cloud');
  const result=[{dia,snapshots:[{dia,loja:3},{dia,loja:4}]}], token='a'.repeat(43), called=[];
  const request=async(u,opts)=>{
    called.push(u);
    return new Response(JSON.stringify({ok:true,gravado:true,...JSON.parse(opts.body)}));
  };
  await assert.rejects(publicar({result,rotor:null,comRotor:true,token,redeploy:true,request}),/vendas foram recebidas; estoque não atualizado/);
  assert.deepEqual(called,Array(2).fill('https://app7-eight.vercel.app/api/coletavendas'));
  called.length=0;
  const rotor=preparar(fixture(),n,dia,instant);
  await publicar({result,rotor,comRotor:true,token,redeploy:true,request:async(u,opts)=>{
    if(u.includes('acao=redeploy')){called.push(u);return new Response(JSON.stringify({ok:true,dia,novo:true}));}
    return request(u,opts);
  }});
  assert.deepEqual(called,[
    'https://app7-eight.vercel.app/api/coletavendas',
    'https://app7-eight.vercel.app/api/coletavendas',
    'https://app7-eight.vercel.app/api/coletavendas?acao=rotor',
    'https://app7-eight.vercel.app/api/coletavendas?acao=redeploy&dia='+dia,
  ]);
});

test('custos e preços vêm da exportação local; Minas só é referência em EAN único',()=>{
  const {unpack,project}=require('../lib/rotor-inventario');
  const farma=fixture(), minas=fixture();
  farma[1][12]=null; minas[1][12]=7.12; minas[1][10]=23;
  farma[2][12]=14.06;minas[2][12]=86.50;
  farma[3][12]=null;minas[3][1]='Outra apresentação';minas[3][12]=7;
  const snap=preparar(farma,n,dia,instant,{grid:minas,contagem:n});
  const inv=unpack(snap.inventarioCompactado,snap.linhas);
  assert.equal(project(inv[0],'M').precoVenda,23);
  assert.equal(project(inv[0],'F').custoUltimaEntrada,7.12);
  assert.equal(project(inv[0],'F').custoOrigem,'minas-referencia');
  assert.equal(project(inv[1],'F').custoUltimaEntrada,14.06);
  assert.equal(project(inv[1],'M').custoUltimaEntrada,86.5);
  assert.equal(project(inv[2],'F').custoUltimaEntrada,null);
});
