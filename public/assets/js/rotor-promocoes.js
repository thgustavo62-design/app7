/* Rotor: consulta a última coleta automática. Não grava produtos ou preços. */
(function (root) {
  'use strict';
  const norm = x => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const escap = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const numero = x => {
    if (typeof x === 'number') return Number.isFinite(x) ? x : null;
    const v = String(x ?? '').trim().replace(/^R\$\s*/, '');
    if (!/^\d+(?:[.,]\d+)*$/.test(v)) return null;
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
  function catalogo(rows) {
    const h = (rows[0] || []).map(norm);
    if (!headers.every(k => h.filter(x => x === k).length === 1)) throw Error('Use a planilha de Exportar planilha do Catálogo de produtos do Extra Farma.');
    const ci = Object.fromEntries(headers.map(k => [k,h.indexOf(k)]));
    return rows.slice(1).filter(r => /^\d{8,14}$/.test(String(r[ci.ean] ?? '').trim())).map(r => {
      const g = k => r[ci[k]], str = k => String(g(k) ?? '').trim();
      return {ean:str('ean'),nome:str('descricao big'),categoria:str('categoria'),ms:str('registro ms'),
        tarja:norm(g('tarja')),controle:norm(g('controle')),receita:norm(g('retem receita')),
        M:numero(g('estoque matriz')),F:numero(g('estoque filial 04')),
        rede:numero(g('vendidos 90 d')),preco:numero(g('preco')),promo:numero(g('promocao')),custo:numero(g('ultima entrada'))};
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
    const prior = [], revisao = [], categorias = new Map();
    let faltaCadastro=0, semVendaMedida=0, ambiguos=0, comSaldo=0;
    for (const x of rows) {
      const saldo = x[loja], cat = norm(x.categoria);
      if (!Number.isSafeInteger(saldo) || saldo <= 0 || !x.nome) continue;
      comSaldo++;
      if (counts.get(x.ean) !== 1) { ambiguos++; continue; }
      if (!Number.isSafeInteger(x.rede) || x.rede < 0) { semVendaMedida++; continue; }
      if (x.rede > 0 && saldo < Math.max(6, x.rede * 3)) continue;
      if (!permitidas.has(cat) || x.ms || x.tarja !== 'sem tarja' || x.controle !== 'sem controle' || x.receita !== 'nao') {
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
    return {prior,comSaldo,revisao:revisao.slice(0,60),totalRevisao:revisao.length,categorias:[...categorias.values()].sort((a,b)=>b.unidades-a.unidades),faltaCadastro,semVendaMedida,ambiguos};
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
  function resultados(host,data,cat) {
    const p = data.prior.filter(x => !cat || x.categoria === cat);
    const table = (cols,lines) => '<div class="table-wrap"><table><thead><tr>'+cols.map(x=>'<th>'+escap(x)+'</th>').join('')+'</tr></thead><tbody>'+lines.join('')+'</tbody></table></div>';
    const tr = vals => '<tr>'+vals.map(x=>'<td>'+escap(x)+'</td>').join('')+'</tr>';
    host.innerHTML = (p.length ? table(['Produto / EAN','Saldo nesta loja','Rede em 90 dias','Preço atual','Piso de 10%*','Próximo teste'],p.slice(0,60).map(x=>tr([
      x.nome+' · '+x.ean,inteiro(x.saldo),inteiro(x.rede),brl(x.atual),x.piso==null?'Sem custo de última entrada':brl(x.piso)+(x.margem===false?' · preço atual abaixo do piso':''),x.recomendacao
    ]))) : '<p class="notice info">Nenhum candidato elegível neste recorte da coleta.</p>')+
    (p.length > 60 ? '<p class="src">Mostrando 60 dos '+inteiro(p.length)+' candidatos. Selecione uma categoria para focar.</p>' : '');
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
      status.textContent=reg.origem+' · '+dataColeta.format(new Date(reg.coletadoEm))+' (Brasília) · '+inteiro(reg.linhas)+' produtos no catálogo · '+inteiro(total)+(total===1?' candidato.':' candidatos.')+' Não é estoque ao vivo.';
      const revisao=Array.isArray(r.revisao)?r.revisao:[];
      const revisaoHtml=revisao.length ? '<details open><summary>Estoque para revisar · '+inteiro(r.totalRevisao)+' itens</summary><p class="src">Categoria provável pelo nome. Confira o cadastro e a elegibilidade antes de considerar promoção. Esta lista não sugere preço nem adiciona à campanha.</p><div class="table-wrap"><table><thead><tr><th>Produto / EAN</th><th>Categoria provável</th><th>Saldo nesta loja</th><th>Rede em 90 dias</th></tr></thead><tbody>'+revisao.map(x=>'<tr>'+[x.nome+' · '+x.ean,x.categoria,inteiro(x.saldo),inteiro(x.rede)].map(y=>'<td>'+escap(y)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'+(r.totalRevisao>revisao.length?'<p class="src">Mostrando os '+inteiro(revisao.length)+' itens prioritários.</p>':'')+'</details>' : '';
      body.innerHTML=(vencida(reg.coletadoEm) ? '<p class="notice info"><b>Coleta desatualizada:</b> mais de '+LIMITE_HORAS+' horas. Confirme o saldo e os preços no Extra Farma antes de agir.</p>' : '')+
        '<p class="src">O contador de 90 dias é da <b>rede</b>, não da loja. O saldo é da loja selecionada. Comece por itens com zero venda na rede; não trate os demais como zero na filial.</p>'+
        '<p class="src">* Piso bruto = custo da última entrada ÷ 0,90, arredondado para cima. Não é oferta: confira custo, validade e saldo antes de aprovar. Estoque sem custo ou cadastro incompleto não autoriza preço.</p>'+
        (Number.isSafeInteger(r.comSaldo)?'<p class="src">'+inteiro(r.comSaldo)+' produtos com saldo positivo nesta loja.</p>':'')+
        '<p class="src">Fora da sugestão: '+inteiro(r.faltaCadastro)+' itens de categoria/cadastro não elegível; '+inteiro(r.semVendaMedida)+' sem giro medido; '+inteiro(r.ambiguos)+' com EAN repetido.</p>'+
        (r.categorias.length ? '<p class="src">Categorias: '+r.categorias.map(x=>escap(x.nome)+': '+inteiro(x.itens)+' itens · '+inteiro(x.unidades)+' un.').join(' | ')+'</p>' : '')+
        '<label>Categoria <select data-rotor-cat><option value="">Todas as elegíveis</option>'+r.categorias.map(x=>'<option>'+escap(x.nome)+'</option>').join('')+'</select></label><div data-rotor-result></div>'+revisaoHtml;
      const cat=body.querySelector('[data-rotor-cat]'), out=body.querySelector('[data-rotor-result]');
      cat.onchange=()=>resultados(out,r,cat.value);resultados(out,r,'');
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
  if(typeof module==='object') module.exports={catalogo,rotor,mount,consultar,vencida};
})(typeof window === 'undefined' ? globalThis : window);
