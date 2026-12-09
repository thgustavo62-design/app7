const S=require('../lib/coleta-vendas');
const { handle,send,readJson,query }=require('../lib/http');
const { authUser }=require('../lib/guard');

function handler({ backend=S.backend, auth=authUser, token=()=>process.env.VENDAS_COLETOR_TOKEN, now=()=>new Date() }={}){
  return handle(async(req,res)=>{
    if(req.method==='POST'){
      if(!S.autorizado(req.headers.authorization,token())) return send(res,401,{error:'Chave do coletor inválida ou não configurada.'});
      if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return send(res,415,{error:'Use application/json.'});
      if(Number(req.headers['content-length'])>1200000) return send(res,413,{error:'Pedido grande demais.'});
      const snapshot=S.validar(await readJson(req,1200000),now());
      if(!snapshot) return send(res,400,{error:'Envie somente loja, dia e totais validados.'});
      const gravado=await backend().salvar(snapshot);
      return send(res,200,{ok:true,gravado,loja:snapshot.loja,dia:snapshot.dia});
    }
    if(req.method!=='GET') return send(res,405,{error:'Método não permitido.'},{Allow:'GET, POST'});
    const u=await auth(req);
    if(!u) return send(res,401,{error:'Entre no App7.'});
    if(u.trocar||u.papel!=='admin'||u.tipo==='cliente') return send(res,403,{error:'Histórico reservado à administração do App7.'});
    const q=query(req);
    if((q.loja||q.dia)&&(!['3','4'].includes(q.loja)||!S.dataValida(q.dia)))return send(res,400,{error:'Loja ou dia inválido.'});
    const dados=await backend().listar({loja:Number(q.loja),dia:q.dia});
    return send(res,200,{lojas:S.LOJAS,hoje:S.dataLocal(now()),dados});
  });
}
module.exports=handler();
module.exports.handler=handler;
