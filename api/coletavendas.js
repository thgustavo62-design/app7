const S=require('../lib/coleta-vendas');
const Cloud=require('../lib/coleta-identidade');
const R=require('../lib/rotor-cloud');
const { handle,send,readJson,query }=require('../lib/http');
const { authUser }=require('../lib/guard');

function handler({ backend=S.backend, rotorBackend=R.backend, auth=authUser, token=()=>process.env.VENDAS_COLETOR_TOKEN, publicaCloud=()=>process.env.VENDAS_COLETOR_CHAVE_PUBLICA, now=()=>new Date(), hook=()=>S.urlHook(process.env.VENDAS_VERCEL_DEPLOY_HOOK,process.env.VENDAS_VERCEL_PROJECT_ID), request=fetch }={}){
  return handle(async(req,res)=>{
    if(req.method==='POST'){
      const q=query(req), legada=S.autorizado(req.headers.authorization,token());
      let bodyCloud;
      if(!legada){
        const negado=()=>send(res,401,{error:'Identidade do coletor inválida ou não configurada.'});
        const assinatura=req.headers['x-app7-coleta-assinatura'], publica=assinatura?publicaCloud():null;
        if(!publica||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return negado();
        const limite=q.acao==='rotor'?2000000:q.acao?4096:1200000;
        if(Number(req.headers['content-length'])>limite)return send(res,413,{error:'Pedido grande demais.'});
        if(new URL(req.url,'http://x').searchParams.size!==Object.keys(q).length)return negado();
        bodyCloud=await readJson(req,limite);
        if(!Cloud.autorizado({publica,cabecalho:assinatura,body:bodyCloud,q,now:now()}))return negado();
        if(q.acao==='sonda')return send(res,200,{ok:true,identidade:'coletor-nuvem',alterou:false});
      }
      const ler=legada?limite=>readJson(req,limite):()=>bodyCloud;
      if(q.acao==='recibo'){                                   /* só leitura: o que ficou gravado para o dia, sem nenhum valor de venda */
        if(!S.dataValida(q.dia))return send(res,400,{error:'Informe o dia no formato AAAA-MM-DD.'});
        const [v,e]=await Promise.all([backend().recibo(q.dia),rotorBackend().recibo(q.dia)]);
        const lojas=Object.fromEntries([[3,'M'],[4,'F']].map(([id,k])=>[id,{fechamento:!!v[id]&&S.ehFechamento(q.dia,v[id].capturadoEm),capturadoEm:v[id]?v[id].capturadoEm:null,estoque:!!e&&e.lojas.includes(k)}]));
        return send(res,200,{ok:true,dia:q.dia,lojas,estoqueColetadoEm:e?e.coletadoEm:null},{'Cache-Control':'no-store'});
      }
      if(q.acao==='rotor'){
        if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return send(res,415,{error:'Use application/json.'});
        const limite=2000000;
        if(Number(req.headers['content-length'])>limite)return send(res,413,{error:'Pedido grande demais.'});
        const d=R.validar(await ler(limite),now());
        if(!d)return send(res,400,{error:'O Rotor exige o catálogo conferido e fechado para as duas lojas.'});
        const gravado=await rotorBackend().salvar(d);
        return send(res,200,{ok:true,dia:d.dia,coletadoEm:d.coletadoEm,gravado});
      }
      if(q.acao==='redeploy'){
        if(!S.dataValida(q.dia)||!S.ehFechamento(q.dia,now()))return send(res,400,{error:'Informe um dia cujo fechamento já passou das 22h.'});
        const target=hook();
        if(!target)return send(res,503,{error:'Redeploy do App7 ainda não configurado.'});
        const b=backend(), reserva=await b.reservarDeploy(q.dia);
        if(reserva==='incompleto')return send(res,409,{error:'As duas lojas precisam ter fechamento gravado.'});
        if(reserva==='existente')return send(res,200,{ok:true,novo:false,dia:q.dia});
        let accepted=false;
        try{const r=await request(target,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000)});accepted=r.ok;}catch{/* não repete um disparo de resultado desconhecido */}
        await b.registrarDeploy(q.dia,accepted?'solicitado':'indefinido');
        return send(res,accepted?202:502,accepted?{ok:true,novo:true,dia:q.dia}:{error:'Redeploy não confirmado. Consulte o painel da Vercel antes de repetir.'});
      }
      if(q.acao)return send(res,400,{error:'Ação desconhecida.'});
      if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return send(res,415,{error:'Use application/json.'});
      if(Number(req.headers['content-length'])>1200000) return send(res,413,{error:'Pedido grande demais.'});
      const snapshot=S.validar(await ler(1200000),now());
      if(!snapshot) return send(res,400,{error:'Envie somente loja, dia e totais validados.'});
      const gravado=await backend().salvar(snapshot);
      return send(res,200,{ok:true,gravado,loja:snapshot.loja,dia:snapshot.dia});
    }
    if(req.method!=='GET') return send(res,405,{error:'Método não permitido.'},{Allow:'GET, POST'});
    const u=await auth(req);
    if(!u) return send(res,401,{error:'Entre no App7.'});
    const permitidas=S.lojasPermitidas(u);
    if(!permitidas.length)return send(res,403,{error:'Nenhuma loja autorizada neste perfil.'});
    const q=query(req);
    if((q.loja||q.dia)&&(!['3','4'].includes(q.loja)||!S.dataValida(q.dia)))return send(res,400,{error:'Loja ou dia inválido.'});
    if(q.loja&&!permitidas.includes(Number(q.loja)))return send(res,403,{error:'Loja não autorizada neste perfil.'});
    const dados=(await backend().listar({loja:Number(q.loja),dia:q.dia})).filter(x=>permitidas.includes(x.loja));
    return send(res,200,{lojas:Object.fromEntries(permitidas.map(id=>[id,S.LOJAS[id]])),hoje:S.dataLocal(now()),dados});
  });
}
module.exports=handler();
module.exports.handler=handler;
