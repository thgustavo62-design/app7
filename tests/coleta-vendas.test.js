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

test('perfis da Minas e da Farma não cruzam lojas',async t=>{
 const repo=new S.Mem();
 await repo.salvar(snap(3));await repo.salvar(snap(4));
 const srv=http.createServer(handler({backend:()=>repo,auth:async req=>({papel:'leitura',tipo:'cliente',empresas:[req.headers['x-test-brand']]}),token:()=>key,now:()=>now}));
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));t.after(()=>srv.close());
 const base='http://127.0.0.1:'+srv.address().port;
 for(const [brand,yes,no] of [['M',3,4],['F',4,3]]){
  const get=p=>fetch(base+p,{headers:{'x-test-brand':brand}});
  const j=await (await get('/api/coletavendas')).json();
  assert.deepEqual(Object.keys(j.lojas),[String(yes)]);assert.equal(j.dados[0].loja,yes);
  assert.equal((await get('/api/coletavendas?loja='+no+'&dia=2026-12-09')).status,403);
 }
 assert.equal(S.lojasPermitidas({papel:'admin',tipo:'equipe',empresas:['F']})[0],4);
 assert.deepEqual(S.lojasPermitidas({papel:'admin',tipo:'cliente',empresas:[]}),[]);
});

test('redeploy só depois de 22h e após as duas lojas; uma solicitação por data',async t=>{
 const repo=new S.Mem();let calls=0;
 const target='https://api.vercel.com/v1/integrations/deploy/prj_Fixture/fake-123';
 const srv=http.createServer(handler({backend:()=>repo,token:()=>key,now:()=>now,hook:()=>target,request:async(url,o)=>{calls++;assert.equal(url,target);assert.equal(o.headers,undefined);return {ok:true};}}));
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));t.after(()=>srv.close());
 const invoke=(d='2026-12-09')=>fetch('http://127.0.0.1:'+srv.address().port+'/api/coletavendas?acao=redeploy&dia='+d,{method:'POST',headers:{authorization:'Bearer '+key}});
 assert.equal((await invoke('2026-12-10')).status,400);
 assert.equal((await invoke()).status,409);
 await repo.salvar(snap(3));await repo.salvar(snap(4,'2026-12-10T00:59:59.000Z'));
 assert.equal((await invoke()).status,409);
 await repo.salvar(snap(4));
 const r=await Promise.all([invoke(),invoke()]);
 assert.deepEqual(r.map(r=>r.status).sort(),[200,202]);assert.equal(calls,1);
 assert.equal(S.urlHook(target,'prj_Different'),null);
 assert.equal(S.urlHook(target.replace('api.vercel.com','example.com'),'prj_Fixture'),null);
 assert.equal(S.urlHook(target,'prj_Fixture'),target);
});
test('cloud runner só aciona redeploy após as confirmações das duas lojas',async()=>{
 const cloud=require('../scripts/coleta-extra/fechamento-cloud');
 const params={token:key,dia:'2026-12-09',snapshots:[snap(3),snap(4)],redeploy:true};
 assert.equal(cloud.diaDaExecucao(+now),'2026-12-09');
 assert.throws(()=>cloud.diaDaExecucao(+now,'2026-12-10'));
 assert.throws(()=>cloud.endpoint('https://example.com'));
 let calls=[];
 const request=async (url,{body})=>{calls.push(url);if(calls.length===2)return new Response('erro',{status:503});const x=JSON.parse(body);return Response.json({ok:true,gravado:true,loja:x.loja,dia:x.dia});};
 await assert.rejects(cloud.enviar({...params,request}),/loja 4/);assert.equal(calls.length,2);
 calls=[];
 const ok=await cloud.enviar({...params,request:async(url,{body})=>{calls.push(url);const s=JSON.parse(body);return Response.json(url.includes('redeploy')?{ok:true,novo:true,dia:params.dia}:{ok:true,gravado:true,loja:s.loja,dia:s.dia});}});
 assert.equal(ok.redeploy,'solicitado');assert.equal(calls.length,3);
});

test('produtosAgregados: soma só os dias já fechados (depois das 22h) e só linhas de produto, por loja e desde a data',async()=>{
  const m=new S.Mem(), dia=(d,cap,p,loja=3)=>({loja,dia:d,capturadoEm:cap,totalCentavos:p.reduce((t,x)=>t+x.centavos,0),compras:1,linhas:p.length,unidades:p.reduce((t,x)=>t+x.unidades,0),categorias:[],produtos:p});
  const A=(u,c)=>({codigo:'001',nome:'Item A',tipo:'produto',unidades:u,centavos:c}), taxa={codigo:'T',nome:'Taxa',tipo:'taxa',unidades:1,centavos:500};
  await m.salvar(dia('2026-12-07','2026-12-08T01:10:00.000Z',[A(2,2000),taxa]));        /* 22h10 de Brasília: fechado */
  await m.salvar(dia('2026-12-08','2026-12-08T18:00:00.000Z',[A(9,9000)]));             /* 15h: parcial, não conta */
  await m.salvar(dia('2026-12-09','2026-12-10T01:30:00.000Z',[A(3,3000)]));
  await m.salvar(dia('2026-12-09','2026-12-10T01:30:00.000Z',[A(50,50000)],4));         /* outra loja */
  const r=await m.produtosAgregados(3);
  assert.deepEqual(r.dias,['2026-12-07','2026-12-09']); assert.equal(r.produtos.length,1); assert.deepEqual([r.produtos[0].unidades,r.produtos[0].centavos],[5,5000]);
  assert.equal(r.totalCentavos,2500+3000,'o total do fechamento inclui a taxa; a lista de produtos não');
  const d=await m.produtosAgregados(3,{desde:'2026-12-08'}); assert.deepEqual(d.dias,['2026-12-09']); assert.equal(d.produtos[0].unidades,3);
  assert.equal((await m.produtosAgregados(4)).produtos[0].unidades,50);
});

test('produtosPorDia: só dias fechados, só os códigos e nomes pedidos (zeros à esquerda não importam), por loja',async()=>{
  const m=new S.Mem(), P=(c,n,u,ct)=>({codigo:c,nome:n,tipo:'produto',unidades:u,centavos:ct}), dia=(d,cap,p,loja=3)=>({loja,dia:d,capturadoEm:cap,totalCentavos:p.reduce((t,x)=>t+x.centavos,0),compras:1,linhas:p.length,unidades:p.reduce((t,x)=>t+x.unidades,0),categorias:[],produtos:p});
  await m.salvar(dia('2026-12-07','2026-12-08T01:10:00.000Z',[P('0007','Fralda M',2,2000),P('8','Outro',1,500),P('9','Esmalte Rosa',1,300)]));
  await m.salvar(dia('2026-12-08','2026-12-08T18:00:00.000Z',[P('7','Fralda M',9,9000)]));       /* parcial */
  await m.salvar(dia('2026-12-09','2026-12-10T01:30:00.000Z',[P('7','Fralda M',3,3000)]));
  await m.salvar(dia('2026-12-09','2026-12-10T01:30:00.000Z',[P('7','Fralda M',50,50000)],4));
  const r=await m.produtosPorDia(3,{codigos:['7'],nomes:['ESMALTE ROSA']});
  assert.deepEqual(r.dias,['2026-12-07','2026-12-09']); assert.deepEqual(r.linhas.map(l=>[l.dia,l.codigo,l.unidades]).sort(),[['2026-12-07','0007',2],['2026-12-07','9',1],['2026-12-09','7',3]]);
  assert.equal((await m.produtosPorDia(3,{desde:'2026-12-08',codigos:['7']})).linhas.length,1);
});

test('execução automática: só depois das 22h de Brasília (ou na janela da reserva depois da meia-noite); antes disso para com erro claro e não manda o dia anterior',()=>{
  const {exigirHorarioAutomatico:ok,horaDeBrasilia,diaDaExecucao}=require('../scripts/coleta-extra/fechamento-cloud');
  const br=(dia,hm)=>Date.parse(dia+'T'+hm+':00-03:00');
  assert.equal(horaDeBrasilia(br('2026-12-10','21:59')),21);
  assert.throws(()=>ok(br('2026-12-10','21:59')),/antes das 22h de Brasília: nada coletado e nada enviado/);
  assert.throws(()=>ok(br('2026-12-10','12:00')),/Agende para 22h30/);
  assert.throws(()=>ok(br('2026-12-11','06:00')),/antes das 22h/,'a reserva só vale até as 06h');
  assert.doesNotThrow(()=>ok(br('2026-12-10','22:00')));
  assert.doesNotThrow(()=>ok(br('2026-12-10','22:30')));
  assert.doesNotThrow(()=>ok(br('2026-12-11','00:43')),'a reserva do GitHub (00h43) relê o dia já fechado');
  assert.doesNotThrow(()=>ok(br('2026-12-11','05:59')));
  assert.doesNotThrow(()=>ok(br('2026-12-10','12:00'),'2026-12-09'),'dia informado à mão não depende do relógio');
  assert.equal(diaDaExecucao(br('2026-12-10','22:30')),'2026-12-10','às 22h30 o dia coletado é o de hoje');
  assert.equal(diaDaExecucao(br('2026-12-11','00:43')),'2026-12-10','na reserva, o dia que acabou de fechar');
});
