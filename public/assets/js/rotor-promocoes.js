/* Rotor: consulta a última coleta automática. Não grava produtos ou preços. */
(function (root) {
  'use strict';
  const norm = x => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const escap = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const numero = x => {
    if (typeof x === 'number') return Number.isFinite(x) ? x : null;
    const v = String(x ?? '').trim().replace(/^R\$\s*/, '');
    if (!/^-?\d+(?:[.,]\d+)*$/.test(v)) return null;
    const n = Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v);
    return Number.isFinite(n) ? n : null;
  };
  const headers = ['ean','descricao big','categoria','registro ms','tarja','controle','retem receita','estoque matriz','estoque filial 04','vendidos 90 d','preco','promocao','ultima entrada'];
  const permitidas = new Set(['beleza','higiene','conveniencia']);
  const strategies = {
    beleza:'Conjunto de rotina ou demonstração no balcão com um item de giro conhecido.',
    higiene:'Teste destaque na gôndola ou kit com um complemento de uso diário.',
    conveniencia:'Teste exposição no caixa com poucas unidades, antes de mexer no preço.'
  };
  function catalogo(rows, incluirSemEan=false) {
    const h = (rows[0] || []).map(norm);
    if (!headers.every(k => h.filter(x => x === k).length === 1)) throw Error('Use a planilha de Exportar planilha do Catálogo de produtos do Extra Farma.');
    const ci = Object.fromEntries([...headers,'custo medio'].map(k => [k,h.indexOf(k)]));
    return rows.slice(1).filter(r => incluirSemEan || /^\d{8,14}$/.test(String(r[ci.ean] ?? '').trim())).map(r => {
      const g = k => r[ci[k]], str = k => String(g(k) ?? '').trim();
      return {ean:str('ean'),nome:str('descricao big'),categoria:str('categoria'),ms:str('registro ms'),
        tarja:norm(g('tarja')),controle:norm(g('controle')),receita:norm(g('retem receita')),
        M:numero(g('estoque matriz')),F:numero(g('estoque filial 04')),
        rede:numero(g('vendidos 90 d')),preco:numero(g('preco')),promo:numero(g('promocao')),custo:numero(g('ultima entrada')),custoMedio:numero(g('custo medio'))};
    });
  }
  // Triagem para conferir o cadastro, nunca uma recomendação de oferta.
  function categoriaRevisao(x) {
    if(x.ms || (x.tarja && x.tarja!=='sem tarja') || (x.controle && x.controle!=='sem controle') || (x.receita && x.receita!=='nao')) return '';
    const nome=norm(x.nome);
    if (/\b(?:medicamento|pomada|solucao|comprimidos?|capsulas?|xarope|mg|mcg|antisseptico|terapeutic[oa])\b/.test(nome)) return '';
    if (/\b(?:fraldas? descartav(?:el|eis)|lencos umedecidos?|sabonete liquido|sabonete em barra|creme dental|escova dental|desodorante (?:roll on|aerosol|stick)|papel higienico)\b/.test(nome)) return 'Higiene';
    if (/\b(?:condicionador capilar|mascara capilar|tintura capilar|esmalte de unhas|hidratante corporal|creme para pentear|sabonete facial|shampoo (?:infantil|vegetal|hidratante))\b/.test(nome)) return 'Beleza';
    return '';
  }
  const ordemEstoque = (a,b) => Number(a.rede!==0)-Number(b.rede!==0) || b.saldo-a.saldo || a.ean.localeCompare(b.ean);
  function rotor(rows, loja) {
    if (!['M','F'].includes(loja)) throw Error('Selecione Minas Farma ou Farma e Farma.');
    const counts = new Map();
    rows.forEach(x => counts.set(x.ean, (counts.get(x.ean) || 0) + 1));
    const prior = [], revisao = [], atrair = [], ruptura = [], categorias = new Map();
    let faltaCadastro=0, semVendaMedida=0, ambiguos=0, comSaldo=0;
    for (const x of rows) {
      const saldo = x[loja], cat = norm(x.categoria);
      if (!Number.isSafeInteger(saldo) || saldo <= 0 || !x.nome) continue;
      comSaldo++;
      if (counts.get(x.ean) !== 1) { ambiguos++; continue; }
      if (!Number.isSafeInteger(x.rede) || x.rede < 0) { semVendaMedida++; continue; }
      const fiscalOk=permitidas.has(cat) && !x.ms && x.tarja==='sem tarja' && x.controle==='sem controle' && x.receita==='nao';
      const categoria=fiscalOk?x.categoria:categoriaRevisao(x);
      if(categoria && x.rede>=12 && x.nome.length<=180 && !/[\x00-\x1f\x7f]/.test(x.nome)){
        const item={ean:x.ean,nome:x.nome,categoria,saldo,rede:x.rede,conferir:!fiscalOk};
        if(saldo>=4) atrair.push(item);
        if(saldo<=3) ruptura.push(item);
      }
      if (x.rede > 0 && saldo < Math.max(6, x.rede * 3)) continue;
      if (!fiscalOk) {
        faltaCadastro++;
        const categoria = categoriaRevisao(x);
        if(categoria && x.nome.length<=180 && !/[\x00-\x1f\x7f]/.test(x.nome)) revisao.push({ean:x.ean,nome:x.nome,categoria,saldo,rede:x.rede});
        continue;
      }
      const atual = x.promo > 0 ? x.promo : (x.preco > 0 ? x.preco : null);
      const piso = x.custo > 0 && x.custo < 1e6 ? Math.ceil(Math.round(x.custo * 10000) / 90) / 100 : null;
      const capital = x.custo > 0 ? saldo * x.custo : null;
      const margem = piso != null && atual > 0 ? atual >= piso : null;
      const recomendacao = x.promo > 0 ? 'Já está em promoção. Teste a exposição antes de baixar de novo.' : strategies[cat];
      prior.push({...x,saldo,atual,piso,capital,margem,recomendacao});
      const b = categorias.get(cat) || {nome:x.categoria,itens:0,unidades:0,capital:0,comCusto:0};
      b.itens++; b.unidades+=saldo;
      if(capital!=null){b.capital+=capital;b.comCusto++;}
      categorias.set(cat,b);
    }
    prior.sort(ordemEstoque);
    revisao.sort(ordemEstoque);
    atrair.sort((a,b)=>b.rede-a.rede || b.saldo-a.saldo || a.ean.localeCompare(b.ean));
    ruptura.sort((a,b)=>a.saldo-b.saldo || b.rede-a.rede || a.ean.localeCompare(b.ean));
    const sinais=Object.fromEntries(Object.entries({atrair,ruptura}).map(([k,lista])=>[k,{total:lista.length,itens:lista.slice(0,80)}]));
    return {prior,sinais,comSaldo,revisao:revisao.slice(0,60),totalRevisao:revisao.length,categorias:[...categorias.values()].sort((a,b)=>b.unidades-a.unidades),faltaCadastro,semVendaMedida,ambiguos};
  }
  const brl = n => n == null ? '—' : n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const inteiro = n => n.toLocaleString('pt-BR');
  const LIMITE_HORAS = 36;
  const dataColeta = new Intl.DateTimeFormat('pt-BR', {dateStyle:'short', timeStyle:'short', timeZone:'America/Sao_Paulo'});
  const inteiroValido = n => Number.isSafeInteger(n) && n >= 0;
  function vencida(coletadoEm, agora = Date.now()) {
    return agora - Date.parse(coletadoEm) > LIMITE_HORAS * 3600000;
  }
  async function consultar(loja) {
    if (!['M','F'].includes(loja)) throw Error('Loja inválida.');
    const res = await root.fetch('/api/promo?acao=rotor&loja=' + loja,
      {headers:{'X-N7':'1'}, credentials:'same-origin', cache:'no-store'});
    if (!res.ok) throw Error('Não consegui consultar o Rotor (' + res.status + ').');
    const reg = await res.json();
    if (reg?.loja !== loja) throw Error('Resposta de outra loja.');
    const s = reg.snapshot;
    if (s === null) return null;
    const d = s?.dados, t = typeof s?.coletadoEm === 'string' && Date.parse(s.coletadoEm);
    if (!Number.isFinite(t) || t > Date.now() + 5 * 60000 || s.origem !== 'Extra Farma' || !inteiroValido(s.linhas) ||
        !Array.isArray(d?.prior) || !Array.isArray(d?.categorias) ||
        ![d.faltaCadastro,d.semVendaMedida,d.ambiguos].every(inteiroValido)) throw Error('Coleta em formato indisponível.');
    return s;
  }
  const modos = [
    ['estoque','Estoque por loja','Inventário completo da última exportação.'],
    ['queima','Queima','Saldo parado ou excedente: inclua na revisão, não na campanha, quando o cadastro não estiver conferido.'],
    ['atrair','Atrair','Itens com 12 ou mais unidades vendidas na rede em 90 dias e pelo menos 4 em estoque nesta loja. O giro não é da filial.'],
    ['margem','Margem','Dentro dos candidatos de Queima, mostra os que têm preço atual acima do piso de 10%, calculado pelo último custo.'],
    ['ruptura','Ruptura','Até 3 unidades nesta loja e 12 ou mais vendidas na rede em 90 dias. É um alerta de saldo baixo, não uma previsão de ruptura.'],
    ['semCusto','Sem custo','Candidatos de Queima sem custo de última entrada. Não há preço sugerido.'],
    ['semDesconto','Sem desconto real','Candidatos de Queima com preço atual igual ou abaixo do piso de margem.'],
    ['revisao','Estoque para revisar','Estoque com cadastro a conferir. A categoria pode ser provável; não há sugestão de preço nem inclusão em campanha.']
  ];
  function modoDados(data,modo) {
    const revisao=Array.isArray(data.revisao)?data.revisao.map(x=>({...x,conferir:true})):[];
    if(modo==='atrair'||modo==='ruptura') {
      const s=data.sinais?.[modo];
      return s&&Array.isArray(s.itens)?{linhas:s.itens,total:s.total}:{linhas:[],total:null};
    }
    if(modo==='revisao')return {linhas:revisao,total:data.totalRevisao??null};
    const prior=data.prior||[];
    if(modo==='queima')return {linhas:[...prior,...revisao],total:(data.totalCandidatos??prior.length)+(data.totalRevisao??0)};
    const filtro={margem:x=>x.piso!=null&&x.atual>x.piso,semCusto:x=>x.piso==null,semDesconto:x=>x.piso!=null&&x.atual!=null&&x.atual<=x.piso}[modo];
    const linhas=filtro?prior.filter(filtro):[];
    return {linhas,total:linhas.length};
  }
  function resultados(host,data,modo,cat,termo) {
    const {linhas,total}=modoDados(data,modo);
    const desc=modos.find(x=>x[0]===modo)?.[2]||'';
    const h='<p class="src">'+escap(desc)+'</p>';
    if(total===null){host.innerHTML=h+'<p class="notice info">Este filtro precisa de uma nova coleta. O estoque já salvo continua disponível em Queima e Estoque para revisar.</p>';return;}
    const itens=linhas.filter(x=>(!cat||norm(x.categoria)===cat)&&(!termo||norm(x.nome+' '+x.ean).includes(termo)));
    if(!itens.length){host.innerHTML=h+'<p class="notice info">'+(cat||termo?'Nenhum item do recorte retornado combina com a busca.':'Nenhum item atende aos critérios deste filtro na coleta.')+'</p>';return;}
    const cols=['Produto / EAN','Categoria','Saldo nesta loja','Rede em 90 dias','Preço atual','Piso de 10%','Leitura'];
    const rows=itens.slice(0,60).map(x=>[x.nome+' · '+x.ean,x.categoria,inteiro(x.saldo),inteiro(x.rede),brl(x.atual),brl(x.piso),
      x.conferir?'Conferir cadastro; sem sugestão de oferta':(x.recomendacao||'Sinal de estoque; não é oferta')]
      .map(v=>'<td>'+escap(v)+'</td>').join('')).map(tr=>'<tr>'+tr+'</tr>').join('');
    host.innerHTML=h+'<div class="table-wrap"><table><thead><tr>'+cols.map(x=>'<th>'+escap(x)+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table></div>'+
      '<p class="src">'+inteiro(Math.min(60,itens.length))+' exibidos'+(total>linhas.length?' · '+inteiro(total)+' na coleta; a busca se aplica ao recorte carregado.':'.')+'</p>';
  }
  function mount(host,loja,helpers) {
    if (!host) return;
    const storeName = loja==='M'?'Minas Farma':'Farma e Farma';
    host.innerHTML = helpers.banner('tag','Rotor de Promoções',storeName+' · coleta automática em modo consulta')+
      '<div class="panel-body"><p>Consulta às 22h de Brasília, na mesma rotina de vendas. Atualizar painel só relê o App7. O Rotor não altera estoque, preços ou campanhas.</p>'+
      '<button class="btn" type="button" data-rotor-refresh>Atualizar painel</button><p class="src" role="status" data-rotor-status></p><div data-rotor-body></div></div>';
    const status=host.querySelector('[data-rotor-status]'), body=host.querySelector('[data-rotor-body]');
    const atualizar=host.querySelector('[data-rotor-refresh]');
    const ativo=()=>host.isConnected && host.querySelector('[data-rotor-status]')===status;
    function pintar(reg) {
      const r=reg.dados;
      const total=r.totalCandidatos ?? r.prior.length;
      status.textContent=reg.origem+' · '+dataColeta.format(new Date(reg.coletadoEm))+' (Brasília) · '+inteiro(reg.linhas)+' produtos no catálogo · '+inteiro(total)+(total===1?' candidato com cadastro conferido.':' candidatos com cadastro conferido.')+' Não é estoque ao vivo.';
      const cats = new Map(modos.flatMap(([m])=>modoDados(r,m).linhas).map(x=>[norm(x.categoria),x.categoria]));
      const defaultModo='estoque';
      body.innerHTML=(vencida(reg.coletadoEm) ? '<p class="notice info"><b>Coleta desatualizada:</b> mais de '+LIMITE_HORAS+' horas. Confirme o saldo e os preços no Extra Farma antes de agir.</p>' : '')+
        (Number.isSafeInteger(r.comSaldo)?'<p><b>'+inteiro(r.comSaldo)+'</b> produtos com saldo positivo nesta loja.</p>':'')+
        '<p class="src">Saldo da loja selecionada. Vendas dos últimos 90 dias são da rede inteira. O piso usa o custo da última entrada; os sinais não aprovam nem publicam ofertas.</p>'+
        '<div class="toolbar"><label>Filtro <select data-rotor-modo>'+modos.map(([key,label])=>{const m=modoDados(r,key);return '<option value="'+key+'" '+(key===defaultModo?'selected':'')+'>'+escap(label)+(key==='estoque'?'':m.total===null?' · aguardando coleta':' · '+inteiro(m.total))+'</option>';}).join('')+'</select></label> '+
        
        '<label data-rotor-categoria>Categoria <select data-rotor-cat><option value="">Todas as categorias</option>'+[...cats].sort().map(([key,nome])=>'<option value="'+escap(key)+'">'+escap(nome)+'</option>').join('')+'</select></label> '+
        '<label data-rotor-tipo-saldo>Saldo <select data-rotor-saldo><option value="com">Com estoque</option><option value="todos">Catálogo completo</option><option value="sem">Estoque zerado</option><option value="negativo">Saldo negativo</option><option value="nao-informado">Saldo não informado</option><option value="parado">Com estoque e nenhuma venda na rede</option></select></label> '+
        '<label>Buscar <input data-rotor-q type="search" placeholder="Produto ou EAN"></label></div><div data-rotor-result></div>';
      const m=body.querySelector('[data-rotor-modo]'), cat=body.querySelector('[data-rotor-cat]'), q=body.querySelector('[data-rotor-q]'), out=body.querySelector('[data-rotor-result]');

      const saldo=body.querySelector('[data-rotor-saldo]'), catLabel=body.querySelector('[data-rotor-categoria]'), saldoLabel=body.querySelector('[data-rotor-tipo-saldo]');
      let seq=0, timer, pagina=1;
      const atual=()=>ativo()&&body.querySelector('[data-rotor-result]')===out;
      async function atualizarLista(){
        const id=++seq, modo=m.value||defaultModo;
        catLabel.hidden=modo==='estoque';saldoLabel.hidden=modo!=='estoque';
        if(modo!=='estoque'){resultados(out,r,modo,cat.value,norm(q.value));return;}
        out.innerHTML='<p class="src" role="status">Consultando o estoque desta loja…</p>';
        try{
          const query=new URLSearchParams({acao:'estoque-rotor',loja,pagina:String(pagina),saldo:saldo.value||'com',q:q.value||''});
          const resp=await root.fetch('/api/promo?'+query,{headers:{'X-N7':'1'},credentials:'same-origin',cache:'no-store'});
          if(!resp.ok)throw Error('estoque');
          const j=await resp.json();
          if(j?.loja!==loja||!Array.isArray(j?.itens))throw Error('loja');
          if(!atual()||id!==seq)return;
          if(!j.disponivel){
            out.innerHTML='<p class="notice info">A última coleta trouxe a lista de oportunidades, mas não armazenou o catálogo integral. O inventário completo entra na próxima coleta com a correção. Os outros filtros continuam disponíveis.</p>';
            return;
          }
          const cols=['Descrição do Extra / EAN','Categoria do Extra','Saldo da loja','Vendidos na rede em 90 dias','Preço de venda','Preço de promoção','Custo da última entrada'];
          const qty=n=>n==null?'Não informado':inteiro(n);
          const tr=cols=>cols.map(v=>'<td>'+escap(v)+'</td>').join('');
          const totalPag=Math.max(1,Math.ceil(j.total/j.porPagina));
          const rows=j.itens.map(x=>'<tr>'+tr([x.nome+(x.ean?' · '+x.ean:''),x.categoria||'Sem categoria',qty(x.saldo),qty(x.rede90),brl(x.precoVenda),brl(x.precoPromocao),brl(x.custoUltimaEntrada)+(x.custoOrigem==='minas-referencia'?' · Minas Farma (referência)':'')])+'</tr>').join('');
          out.innerHTML='<p role="status"><b>'+inteiro(j.total)+'</b> produtos neste filtro · catálogo com '+inteiro(j.linhas)+' linhas · '+dataColeta.format(new Date(j.coletadoEm))+' (Brasília).</p>'+
            (rows?'<div class="table-wrap"><table><thead><tr>'+cols.map(v=>'<th>'+escap(v)+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table></div>':'<p class="notice info">Nenhum produto encontrado neste filtro.</p>')+
            '<div class="toolbar"><button data-estoque-prev class="btn sm" '+(j.pagina<=1?'disabled':'')+'>Anterior</button><span>Página '+inteiro(j.pagina)+' de '+inteiro(totalPag)+'</span><button data-estoque-next class="btn sm" '+(j.pagina>=totalPag?'disabled':'')+'>Próxima</button></div>';
          out.querySelector('[data-estoque-prev]').onclick=()=>{if(pagina>1){pagina--;atualizarLista();}};
          out.querySelector('[data-estoque-next]').onclick=()=>{if(pagina<totalPag){pagina++;atualizarLista();}};
        }catch{
          if(atual()&&id===seq)out.innerHTML='<p class="notice info">Não foi possível carregar o estoque. Use Atualizar painel para tentar novamente.</p>';
        }
      }
      const trocar=()=>{clearTimeout(timer);pagina=1;atualizarLista();};
      m.onchange=cat.onchange=saldo.onchange=trocar;
      q.oninput=()=>{seq++;clearTimeout(timer);pagina=1;timer=setTimeout(atualizarLista,250);};
      atualizarLista();
    }
    async function carregar() {
      atualizar.disabled=true;
      status.textContent='Buscando a coleta automática…';
      body.innerHTML='';
      try {
        const reg=await consultar(loja);
        if(!ativo())return;
        if(reg)pintar(reg);
        else {
          status.textContent='Ainda não há coleta automática disponível para esta loja.';
          body.innerHTML='<p class="notice info">Os candidatos aparecem após a primeira coleta do Extra Farma. Ausência de coleta não significa estoque zerado.</p>';
        }
      } catch {
        if (!ativo()) return;
        status.textContent='Não consegui ler a coleta automática.';
        body.innerHTML='<p class="notice info">Nenhum resultado foi exibido. Use “Atualizar painel” para tentar novamente.</p>';
      } finally {
        if(ativo())atualizar.disabled=false;
      }
    }
    atualizar.onclick=carregar;
    carregar();
  }
  root.N7Rotor = {catalogo,rotor,mount};
  if(typeof module==='object') module.exports={catalogo,rotor,mount,consultar,vencida,modoDados};
})(typeof window === 'undefined' ? globalThis : window);
