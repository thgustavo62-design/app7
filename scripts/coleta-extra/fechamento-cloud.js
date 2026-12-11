'use strict';
const C=require('./extension/core');
const {cliente}=require('../../lib/coleta-identidade');
const {createPrivateKey}=require('node:crypto');
const {readFileSync,constants,openSync,closeSync,fstatSync}=require('node:fs');
const extraRead=require('./extension/source-dom');
const {lerRotor,enviarRotor}=require('./rotor-cloud');
const START='https://extra-farma-saas.vercel.app/vendas';
const EXTRA_ORIGIN=new URL(START).origin;
const APP_ORIGIN='https://app7-eight.vercel.app';
const keyOk=s=>/^[A-Za-z0-9_-]{43,128}$/.test(s||'');
const fallback=()=>{throw new Error('APP7_URL não corresponde ao domínio confirmado do App7.');};
function endpoint(base=APP_ORIGIN){
  try{const u=new URL(base);if(u.origin===APP_ORIGIN&&u.pathname==='/'&&!u.search&&!u.hash&&!u.username&&!u.password)return u.origin+'/api/coletavendas';}catch{}
  return fallback();
}
function diaDaExecucao(now,asked){
  const got=C.diaAgendado(now);
  if(!asked)return got;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(asked)||!Number.isFinite(Date.parse(asked))||
    new Date(asked).toISOString().slice(0,10)!==asked||asked>got)throw new Error('Escolha um dia com fechamento concluído às 22h.');
  return asked;
}
/* Execução automática (sem FECHAMENTO_DIA): só vale depois do corte das 22h de Brasília ou na janela da reserva logo após a meia-noite (até 06h),
   quando o dia que acabou de fechar ainda é "ontem". Entre 06h e 22h o relógio diria "ontem" e o script reenviaria um dia já gravado em vez do de hoje. */
const JANELA_RESERVA_ATE_HORA=6;
function horaDeBrasilia(now){return Number(new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hourCycle:'h23',hour:'2-digit'}).format(new Date(now)));}
function exigirHorarioAutomatico(now,asked){
  if(asked)return;
  const h=horaDeBrasilia(now);
  if(h>=22||h<JANELA_RESERVA_ATE_HORA)return;
  throw new Error('Execução automática antes das 22h de Brasília: nada coletado e nada enviado. Agende para 22h30 ou informe FECHAMENTO_DIA.');
}
function diasDaExecucao(now,asked) {
  if(!asked.includes('/')) return [diaDaExecucao(now,asked)];
  const [inicio,fim,...extra]=asked.split('/');
  if(!inicio||!fim||extra.length) throw new Error('Intervalo inválido.');
  diaDaExecucao(now,inicio); diaDaExecucao(now,fim);
  const start=Date.parse(inicio+'T00:00:00Z'), end=Date.parse(fim+'T00:00:00Z'), days=(end-start)/864e5;
  if(days<0||days>6)throw new Error('Informe até sete dias com fechamento concluído.');
  return Array.from({length:days+1},(_,i)=>new Date(start+i*864e5).toISOString().slice(0,10));
}
async function enviar({base,token,dia,snapshots,redeploy,request=fetch}){
  const u=endpoint(base);
  if(!keyOk(token)||snapshots.length!==2||snapshots[0].loja!==3||snapshots[1].loja!==4||
      snapshots.some(s=>s.dia!==dia))throw new Error('Falta chave válida ou fechamento completo das duas lojas.');
  const opts={method:'POST',redirect:'error',headers:{'content-type':'application/json',authorization:'Bearer '+token}};
  for(const s of snapshots){
    const r=await request(u,{...opts,body:JSON.stringify(s),signal:AbortSignal.timeout(25000)});
    if(!r.ok)throw new Error('O App7 não confirmou a loja '+s.loja+' (HTTP '+r.status+').');
    const j=await r.json();
    if(j.ok!==true||j.loja!==s.loja||j.dia!==dia||typeof j.gravado!=='boolean')throw new Error('Confirmação inválida do App7.');
  }
  if(!redeploy)return {enviado:true,redeploy:false};
  return {enviado:true,redeploy:await pedirRedeploy({base,token,dia,request})};
}
async function pedirRedeploy({base,token,dia,request=fetch}){
  if(!keyOk(token))throw new Error('Falta chave válida do App7.');
  const params=new URLSearchParams({acao:'redeploy',dia});
  const opts={method:'POST',redirect:'error',headers:{'content-type':'application/json',authorization:'Bearer '+token}};
  const r=await request(endpoint(base)+'?'+params,{...opts,body:'{}',signal:AbortSignal.timeout(30000)});
  if(!r.ok)throw new Error('Dados gravados. Redeploy não confirmado (HTTP '+r.status+').');
  const j=await r.json();
  if(j.ok!==true||j.dia!==dia||typeof j.novo!=='boolean')throw new Error('Dados gravados. O App7 não confirmou a solicitação de redeploy.');
  return j.novo?'solicitado':'já registrado';
}
async function ler({dias,login,senha,chromium,comRotor,apenasEstoque=false}){
  if(!login||!senha)throw new Error('Falta a conta de leitura para o Extra Farma.');
  const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_BROWSER_CHANNEL==='chrome'?{channel:'chrome'}:{})});
  try{
    const ctx=await browser.newContext({locale:'pt-BR',timezoneId:'America/Sao_Paulo',acceptDownloads:comRotor});
    const page=await ctx.newPage();
    await page.goto(START,{waitUntil:'domcontentloaded',timeout:40000});
    if(new URL(page.url()).origin!==EXTRA_ORIGIN)throw new Error('Login redirecionado para fora do Extra Farma.');
    const field=page.getByRole('textbox',{name:'Login — CPF, e-mail ou CNPJ',exact:true});
    try{await field.waitFor({timeout:12000});}catch{}
    if(await field.isVisible()){
      await field.fill(login);
      await page.locator('input[type=password]').fill(senha);
      await page.getByRole('button',{name:'Entrar',exact:true}).click();
    }
    try{await page.getByRole('button',{name:'Sair',exact:true}).waitFor({timeout:22000});}
    catch{throw new Error('Não foi possível confirmar login na origem; nada enviado.');}
    console.log('Sessão do Extra Farma confirmada.');
    const result=[];
    if(!apenasEstoque) for(const dia of dias) {
    const atual=[];
    for(const loja of [3,4]){
      await page.goto(START,{waitUntil:'domcontentloaded',timeout:40000});
      if(new URL(page.url()).origin!==EXTRA_ORIGIN)throw new Error('Origem de vendas inesperada.');
      try { await page.getByRole('button',{name:'Sair',exact:true}).waitFor({timeout:22000}); }
      catch { throw new Error('Sessão não confirmada após abrir as vendas.'); }
      // A rota pode abrir inicialmente em outro painel de vendas.
      const filtro=page.locator('#vendas-filtro-de');
      if(!await filtro.isVisible()){
        const gestao=page.getByRole('button',{name:'Gestão de Venda',exact:true});
        try { await gestao.click({timeout:16000}); }
        catch { console.error('A aba de consulta Gestão de Venda não ficou disponível.'); throw new Error('Sem consulta de vendas.'); }
      }
      try{
        await filtro.waitFor({state:'visible',timeout:16000});
        await page.locator('#vendas-filtro-ate').waitFor({state:'visible',timeout:16000});
        await page.locator('#vendas-filtro-status').waitFor({state:'visible',timeout:16000});
        await page.locator('main select:has(option[value="'+loja+'"])').waitFor({state:'attached',timeout:16000});
      }
      catch { console.error('Filtros de data, situação ou loja não carregaram na consulta.'); throw new Error('Sem filtros confirmados.'); }
      const m=await page.evaluate(extraRead,{id:String(loja),day:dia});
      if(m?.erro||!m){
        const codigos = [
          [/Sessão expirada/, 'sessão ainda não carregada'], [/Layout de vendas/, 'layout não reconhecido'],
          [/Resumo da origem| totais do dia inteiro/, 'resumo não confirmado'],
          [/extensão do relatório|Navegação do relatório|Uma página de vendas/, 'paginação não confirmada'],
          [/recorte mudou/, 'filtro variou'], [/Colunas de vendas/, 'colunas não reconhecidas'],
          [/Uma linha não pertence/, 'linha fora do recorte'], [/Totais das páginas/, 'totais divergentes']
        ];
        const motivo=codigos.find(([rx])=>rx.test(m?.erro||''))?.[1] || 'validação do relatório';
        console.error('Leitura interrompida para loja '+loja+': '+motivo+'.');
        throw new Error('Conciliação não fechou.');
      }
      atual.push(C.snapshot(loja,dia,m,Date.now()));
      console.log('Conciliação concluída para loja '+loja+'.');
    }
      result.push({dia,snapshots:atual});
    }
    let rotor = null;
    if(comRotor){
      try { rotor = await lerRotor(page,dias[0]); }
      catch (err) { console.error('Catálogo: '+(err?.rotorEtapa||'validação não identificada')+'; mantém o último estoque.'); if(apenasEstoque)throw err; }
      if(rotor)console.log('Catálogo conciliado nas duas lojas.');
    }
    return {result,rotor};
  }finally{await browser.close();}
}
async function publicar({result,rotor,comRotor,base,token,redeploy,request=fetch}){
  for(const {dia,snapshots} of result){
    await enviar({base,token,dia,snapshots,redeploy:false,request});
    console.log('App7 confirmou as vendas das duas lojas em '+dia+'.');
    if(comRotor&&!rotor)throw new Error('As vendas foram recebidas; estoque não atualizado. Redeploy não solicitado.');
    if(rotor){
      try { await enviarRotor({token,snapshot:rotor,request}); }
      catch { throw new Error('As vendas foram recebidas; o App7 não confirmou o estoque. Redeploy não solicitado.'); }
      console.log('App7 confirmou o estoque das duas lojas em '+dia+'.');
      if(redeploy){
        const res=await pedirRedeploy({base,token,dia,request});
        console.log('Redeploy: '+res+'.');
      }
    }
  }
}
/* Conferência no fim: pergunta ao App7 o que ficou gravado do dia (sem valores) e imprime uma linha por loja. Devolve as pendências. */
async function pedirRecibo({base,token,dia,request=fetch}){
  const params=new URLSearchParams({acao:'recibo',dia});
  const r=await request(endpoint(base)+'?'+params,{method:'POST',redirect:'error',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:'{}',signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw new Error('Recibo não obtido (HTTP '+r.status+').');
  const j=await r.json();
  if(j.ok!==true||j.dia!==dia||!j.lojas||!j.lojas[3]||!j.lojas[4])throw new Error('Recibo inválido do App7.');
  return j;
}
function linhasDoRecibo(j,{comEstoque=true,comVendas=true}={}){
  const falta=[], linhas=[[3,'Minas Farma'],[4,'Farma e Farma']].map(([id,nome])=>{
    const l=j.lojas[id], partes=[];
    if(comVendas)partes.push(l.fechamento?'vendas ok (capturado em '+l.capturadoEm+')':'vendas FALTANDO'+(l.capturadoEm?' (captura de '+l.capturadoEm+' é anterior ao fechamento das 22h)':''));
    if(comEstoque)partes.push(l.estoque?'estoque ok':'estoque FALTANDO');
    if(comVendas&&!l.fechamento)falta.push('vendas da loja '+id);
    if(comEstoque&&!l.estoque)falta.push('estoque da loja '+id);
    return 'Recibo '+j.dia+' · loja '+id+' ('+nome+'): '+partes.join(' · ');
  });
  return {linhas,falta};
}
async function conferir({base,token,dias,comEstoque,comVendas=true,request=fetch}){
  let pendencias=[];
  for(const dia of dias){
    let j;
    try{j=await pedirRecibo({base,token,dia,request});}
    catch(err){console.error('ATENÇÃO: não foi possível conferir o recibo de '+dia+': '+err.message);pendencias.push('recibo de '+dia+' não obtido');continue;}
    const {linhas,falta}=linhasDoRecibo(j,{comEstoque:comEstoque&&dia===dias[0],comVendas});
    linhas.forEach(l=>console.log(l));
    if(falta.length){console.error('ATENÇÃO: faltando em '+dia+': '+falta.join(', ')+'.');pendencias=pendencias.concat(falta.map(f=>f+' em '+dia));}
  }
  return pendencias;
}
function identidadeArquivo(arquivo){
  const fd=openSync(arquivo,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const st=fstatSync(fd);
    if(!st.isFile()||(st.mode&0o077)!==0||(process.getuid&&st.uid!==process.getuid())||st.size>4096)throw new Error('Proteja o arquivo de identidade do coletor.');
    return cliente(createPrivateKey(readFileSync(fd)));
  }finally{closeSync(fd);}
}
/* Chave privada em variável de ambiente secreta (APP7_COLETOR_IDENTIDADE_PEM): lida só em memória, nunca impressa nem gravada em disco.
   Aceita o PEM com quebras reais ou escritas como \n (alguns cofres de segredos guardam numa linha só). */
function identidadePem(pem){
  let chave;
  try{chave=createPrivateKey(String(pem).trim().replace(/\\n/g,'\n'));}
  catch{throw new Error('Configuração: APP7_COLETOR_IDENTIDADE_PEM não é uma chave privada válida.');}
  if(chave.asymmetricKeyType!=='ed25519')throw new Error('Configuração: APP7_COLETOR_IDENTIDADE_PEM precisa ser uma chave Ed25519.');
  return cliente(chave);
}
/* Qual credencial usar, em ordem: arquivo de identidade → variável secreta com a chave → chave antiga (VENDAS_COLETOR_TOKEN).
   Se o arquivo configurado não existe nesta máquina (ambiente recriado a cada execução) e há a variável, usa a variável.
   Sem nenhuma, falha dizendo qual está faltando; os valores nunca entram nas mensagens. */
function credenciais(env=process.env,{obrigatoria=true}={}){
  const arquivo=env.APP7_COLETOR_IDENTIDADE_ARQUIVO, pem=env.APP7_COLETOR_IDENTIDADE_PEM, antiga=env.VENDAS_COLETOR_TOKEN;
  const marca='_'.repeat(43);
  if(arquivo){
    try{return {request:identidadeArquivo(arquivo),token:marca,via:'arquivo',identidade:true};}
    catch(err){
      if(err&&err.code==='ENOENT'){
        if(pem)return {request:identidadePem(pem),token:marca,via:'variavel',identidade:true};
        throw new Error('Configuração: o arquivo de APP7_COLETOR_IDENTIDADE_ARQUIVO não existe nesta máquina (ambiente recriado?). Guarde a chave na variável secreta APP7_COLETOR_IDENTIDADE_PEM.');
      }
      throw err;
    }
  }
  if(pem)return {request:identidadePem(pem),token:marca,via:'variavel',identidade:true};
  if(keyOk(antiga))return {request:fetch,token:antiga,via:'chave-antiga',identidade:false};
  if(!obrigatoria)return {request:fetch,token:antiga,via:'nenhuma',identidade:false};
  throw new Error('Configuração: faltam as duas credenciais do App7. Falta a identidade do coletor (APP7_COLETOR_IDENTIDADE_ARQUIVO ou APP7_COLETOR_IDENTIDADE_PEM)'+(antiga?' e a chave antiga VENDAS_COLETOR_TOKEN está inválida.':' e falta a chave antiga (VENDAS_COLETOR_TOKEN).'));
}
async function main(){
  // Às 22h, publicação do dia corrente. Um backfill não dispara redeploy por padrão.
  const modo=process.env.FECHAMENTO_DIA||'', apenasEstoque=modo==='estoque';
  const asked=apenasEstoque?'':modo;
  if(process.argv[2]!=='--sonda')exigirHorarioAutomatico(Date.now(),apenasEstoque?'estoque':asked);
  const dias=diasDaExecucao(Date.now(),asked), preview=process.env.FECHAMENTO_SOMENTE_LEITURA==='true';
  console.log((apenasEstoque?'Estoque do dia ':'Dia a coletar: ')+dias.join(' a ')+(asked?' (informado)':' (automático)')+'.');
  const sonda=process.argv[2]==='--sonda', base=process.env.APP7_URL||APP_ORIGIN;
  const cred=credenciais(process.env,{obrigatoria:!preview||sonda}), {request,token}=cred;
  console.log('Credencial do App7: '+({arquivo:'identidade (arquivo)',variavel:'identidade (variável secreta)','chave-antiga':'chave antiga',nenhuma:'nenhuma (só leitura)'})[cred.via]+'.');
  if(sonda){
    if(!cred.identidade)throw new Error('Configuração: a sonda precisa da identidade do coletor (APP7_COLETOR_IDENTIDADE_ARQUIVO ou APP7_COLETOR_IDENTIDADE_PEM).');
    const r=await request(endpoint(base)+'?acao=sonda',{method:'POST',headers:{'content-type':'application/json'},body:'{}',signal:AbortSignal.timeout(14000)});
    const j=await r.json();
    if(!r.ok||j.identidade!=='coletor-nuvem'||j.alterou!==false)throw new Error('Identidade ainda não autorizada.');
    console.log('App7 confirmou a identidade do coletor; nenhum registro alterado.');
    return;
  }
  if(!preview){endpoint(base);if(!keyOk(token))throw new Error('Configuração: credencial do App7 inválida antes da coleta.');}
  const comRotor=!asked||process.env.FECHAMENTO_COM_ESTOQUE==='true'&&dias.length===1;
  const {result,rotor}=await ler({dias,login:process.env.EXTRA_FARMA_LOGIN,senha:process.env.EXTRA_FARMA_SENHA,chromium:require('playwright').chromium,comRotor,apenasEstoque});
  if(apenasEstoque){
    if(!rotor)throw new Error('Estoque não validado.');
    if(preview){console.log('Estoque conferido nas duas lojas; nenhum envio.');return;}
    await enviarRotor({token,snapshot:rotor,request});
    console.log('App7 confirmou o estoque das duas lojas em '+dias[0]+'.');
    if(process.env.APP7_REDEPLOY==='true')console.log('Redeploy: '+await pedirRedeploy({base,token,dia:dias[0],request})+'.');
    const falta=await conferir({base,token,dias:[dias[0]],comEstoque:true,comVendas:false,request});
    if(falta.length)throw new Error('Conferência: o App7 não tem tudo gravado: '+falta.join('; ')+'.');
    return;
  }
  if(preview){
    if(comRotor&&!rotor)throw new Error('Leitura das vendas conferida; leitura do Catálogo não confirmada. Nenhum envio.');
    console.log('Leitura verificada nas duas lojas em '+dias.join(', ')+(rotor?' com estoque do Catálogo':'')+'; nenhum envio.');
    return;
  }
  await publicar({result,rotor,comRotor,base,token,redeploy:comRotor&&process.env.APP7_REDEPLOY==='true',request});
  const pendencias=await conferir({base,token,dias,comEstoque:comRotor,request});
  if(pendencias.length)throw new Error('Conferência: o App7 não tem tudo gravado: '+pendencias.join('; ')+'.');
}
if(require.main===module)main().catch(err=>{
  if(/^As vendas foram recebidas;|^Leitura das vendas conferida;|^Configuração:|^Conferência:|^Execução automática antes das 22h/.test(err?.message||''))console.error(err.message);
  console.error('Falha no fechamento. Confira, no App7 ou na Vercel, se o dia foi recebido antes de repetir. Nenhum dado de venda é impresso no log.');process.exitCode=1;});
module.exports={pedirRecibo,linhasDoRecibo,conferir,endpoint,diaDaExecucao,diasDaExecucao,exigirHorarioAutomatico,horaDeBrasilia,credenciais,identidadePem,enviar,publicar};
