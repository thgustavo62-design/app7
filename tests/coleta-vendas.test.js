const {test}=require('node:test'), assert=require('node:assert/strict'), http=require('node:http');
const S=require('../lib/coleta-vendas'), {handler}=require('../api/coletavendas'), C=require('../scripts/coleta-extra/extension/core');
const key='z'.repeat(43), now=new Date('2026-12-10T01:05:00Z');
const snap=(loja=3,capturadoEm='2026-12-10T01:01:00.000Z')=>({loja,dia:'2026-12-09',capturadoEm,totalCentavos:2599,compras:2,linhas:2,unidades:3,
  categorias:[{nome:'Higiene',unidades:3,centavos:2599}],produtos:[
    {codigo:'001',nome:'Item teste',tipo:'produto',unidades:2,centavos:2399},{codigo:'002',nome:'Taxa de entrega',tipo:'taxa',unidades:1,centavos:200}
  ]});
test('22h no horário de Brasília, inclusive virada de ano',()=>{
  assert.equal(new Date(C.local22('2026-12-31')).toISOString(),'2027-01-01T01:00:00.000Z');
  assert.equal(C.diaAgendado(Date.parse('2027-01-01T01:00:00Z')),'2026-12-31');
  assert.equal(C.diaAgendado(Date.parse('2027-01-01T00:59:59Z')),'2026-12-30');
  assert.equal(S.dataLocal(now),'2026-12-09');
});
test('dados agregados batem e não aceitam dados adicionais',()=>{
  const x=snap();
  assert.deepEqual(S.validar(x,now),x);
  for(const body of [{...x,cpf:'fictício'},{...x,loja:5},{...x,dia:'2026-11-31'},{...x,dia:'2026-12-10'},{...x,compras:3},{...x,capturadoEm:'2026-12-09T26:00:00.000Z'},{...x,totalCentavos:3199},
   {...x,produtos:[{...x.produtos[0],nome:x.produtos[0].nome+'\nX'},x.produtos[1]]},
   {...x,produtos:[x.produtos[0],{...x.produtos[1],codigo:'001'}]}])assert.equal(S.validar(body,now),null,JSON.stringify(body));
});
test('a extensão rejeita loja, data e situação sem confirmação',()=>{
 const x=snap();const m={...x,loja:'3',de:x.dia,ate:x.dia,status:'ATIVAS'};
 assert.deepEqual(C.snapshot(3,x.dia,m,Date.parse(x.capturadoEm)),x);
 assert.throws(()=>C.snapshot(4,x.dia,m,+now),/Loja/);
 assert.throws(()=>C.snapshot(3,x.dia,{...m,ate:'2026-12-08'},+now),/Período/);
 assert.throws(()=>C.snapshot(3,x.dia,{...m,status:'TODAS'},+now),/situação/);
 assert.equal(C.cents('R$ 6.212,03'),621203);
 assert.throws(()=>C.cents('1,2'),/ilegível/);
});
test('recebimento e painel HTTP: autenticação, privacidade, reenvio e isolamento por loja',async t=>{
 const backend=new S.Mem(), srv=http.createServer(handler({backend:()=>backend,auth:async req=>req.headers['x-fixture']?{papel:req.headers['x-fixture'],tipo:'equipe'}:null,token:()=>key,now:()=>now}));
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));t.after(()=>srv.close());
 const url='http://127.0.0.1:'+srv.address().port+'/api/coletavendas';
 const post=(body,bearer=key)=>fetch(url,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+bearer},body:JSON.stringify(body)});
 assert.equal((await post(snap(),'incorrect')).status,401);
 assert.equal((await post({...snap(),totalCentavos:2222})).status,400);
 assert.equal((await (await post(snap())).json()).gravado,true);
 assert.equal((await (await post(snap())).json()).gravado,false);
 assert.equal((await (await post(snap(3,'2026-12-10T01:00:00.000Z'))).json()).gravado,false);
 assert.equal((await (await post(snap(4))).json()).gravado,true);
 assert.equal((await fetch(url)).status,401);
 assert.equal((await fetch(url,{headers:{'x-fixture':'leitura'}})).status,403);
 const req=p=>fetch(url+p,{headers:{'x-fixture':'admin'}});
 const overview=(await (await req('')).json()).dados;
 assert.equal(overview.length,2);assert.equal(overview[0].loja,3);assert.equal(overview[1].loja,4);
 assert.equal(overview[0].produtos,undefined);
 const report=(await (await req('?loja=4&dia=2026-12-09')).json()).dados;
 assert.deepEqual(report,[snap(4)]);
 assert.equal((await req('?loja=2&dia=2026-12-09')).status,400);
});
