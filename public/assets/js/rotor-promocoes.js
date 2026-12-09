/* Rotor: lê a exportação oficial do Catálogo. Não grava produtos ou preços. */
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
  function rotor(rows, loja) {
    if (!['M','F'].includes(loja)) throw Error('Selecione Minas Farma ou Farma e Farma.');
    const counts = new Map();
    rows.forEach(x => counts.set(x.ean, (counts.get(x.ean) || 0) + 1));
    const prior = [], categorias = new Map();
    let faltaCadastro=0, semVendaMedida=0, ambiguos=0;
    for (const x of rows) {
      const saldo = x[loja], cat = norm(x.categoria);
      if (!(saldo > 0) || !x.nome) continue;
      if (counts.get(x.ean) !== 1) { ambiguos++; continue; }
      if (x.rede == null) { semVendaMedida++; continue; }
      if (x.rede > 0 && saldo < Math.max(6, x.rede * 3)) continue;
      if (!permitidas.has(cat) || x.ms || x.tarja !== 'sem tarja' || x.controle !== 'sem controle' || x.receita !== 'nao') { faltaCadastro++; continue; }
      const atual = x.promo > 0 ? x.promo : x.preco;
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
    prior.sort((a,b) => Number(a.rede!==0)-Number(b.rede!==0) || b.saldo-a.saldo || a.ean.localeCompare(b.ean));
    return {prior,categorias:[...categorias.values()].sort((a,b)=>b.unidades-a.unidades),faltaCadastro,semVendaMedida,ambiguos};
  }
  const brl = n => n == null ? '—' : n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const inteiro = n => n.toLocaleString('pt-BR');
  const arquivos = new Map();
  function resultados(host,data,cat) {
    const p = data.prior.filter(x => !cat || x.categoria === cat);
    const table = (cols,lines) => '<div class="table-wrap"><table><thead><tr>'+cols.map(x=>'<th>'+escap(x)+'</th>').join('')+'</tr></thead><tbody>'+lines.join('')+'</tbody></table></div>';
    const tr = vals => '<tr>'+vals.map(x=>'<td>'+escap(x)+'</td>').join('')+'</tr>';
    host.innerHTML = (p.length ? table(['Produto / EAN','Saldo nesta loja','Rede em 90 dias','Preço atual','Piso de 10%*','Próximo teste'],p.slice(0,60).map(x=>tr([
      x.nome+' · '+x.ean,inteiro(x.saldo),inteiro(x.rede),brl(x.atual),x.piso==null?'Sem custo de última entrada':brl(x.piso)+(x.margem===false?' · preço atual abaixo do piso':''),x.recomendacao
    ]))) : '<p class="notice info">Nenhum candidato elegível neste recorte. Confira se a planilha foi exportada com filtros.</p>')+
    (p.length > 60 ? '<p class="src">Mostrando 60 dos '+inteiro(p.length)+' candidatos. Selecione uma categoria para focar.</p>' : '');
  }
  function mount(host,loja,helpers) {
    if (!host) return;
    const storeName = loja==='M'?'Minas Farma':'Farma e Farma';
    host.innerHTML = helpers.banner('tag','Rotor de Promoções',storeName+' · piloto em modo consulta')+
      '<div class="panel-body"><p>Abra o Catálogo do Extra Farma e use <b>Exportar planilha</b>. O arquivo é lido aqui, sem alterar o Catálogo, o estoque, preços ou campanhas.</p>'+
      '<label class="lbl">Planilha do Catálogo <input data-rotor-file type="file" accept=".xlsx"></label><p class="src" role="status" data-rotor-status></p><div data-rotor-body></div></div>';
    const status=host.querySelector('[data-rotor-status]'), body=host.querySelector('[data-rotor-body]');
    function pintar(reg) {
      const r=rotor(reg.rows,loja);
      status.textContent=reg.nome+' · '+inteiro(reg.rows.length)+' linhas com EAN. O relatório pode estar filtrado e não é estoque ao vivo.';
      body.innerHTML='<p class="src">O contador de 90 dias é da <b>rede</b>, não da loja. O saldo é da loja selecionada. Comece por itens com zero venda na rede; não trate os demais como zero na filial.</p>'+
        '<p class="src">* Piso bruto = custo da última entrada ÷ 0,90, arredondado para cima. Não é oferta: confira custo, validade e saldo antes de aprovar. Estoque sem custo ou cadastro incompleto não autoriza preço.</p>'+
        '<p class="src">Fora da sugestão: '+inteiro(r.faltaCadastro)+' itens de categoria/cadastro não elegível; '+inteiro(r.semVendaMedida)+' sem giro medido; '+inteiro(r.ambiguos)+' com EAN repetido.</p>'+
        (r.categorias.length ? '<p class="src">Categorias: '+r.categorias.map(x=>escap(x.nome)+': '+inteiro(x.itens)+' itens · '+inteiro(x.unidades)+' un.').join(' | ')+'</p>' : '')+
        '<label>Categoria <select data-rotor-cat><option value="">Todas as elegíveis</option>'+r.categorias.map(x=>'<option>'+escap(x.nome)+'</option>').join('')+'</select></label><div data-rotor-result></div>';
      const cat=body.querySelector('[data-rotor-cat]'), out=body.querySelector('[data-rotor-result]');
      cat.onchange=()=>resultados(out,r,cat.value);resultados(out,r,'');
    }
    if (arquivos.has(loja)) pintar(arquivos.get(loja));
    host.querySelector('[data-rotor-file]').onchange=async e=>{
      const file=e.target.files[0];if(!file)return;
      status.textContent='Lendo a exportação…';body.innerHTML='';
      try {
        if(file.size>8000000)throw Error('O arquivo é grande demais. Exporte só itens com estoque.');
        const rows=catalogo(await root.N7PromoFiles.readStockFile(file));
        if(!rows.length)throw Error('Não encontrei produtos com EAN na exportação.');
        const reg={nome:file.name,rows};arquivos.set(loja,reg);
        if(host.isConnected)pintar(reg);
      } catch(err){if(host.isConnected)status.textContent=err.message;}
    };
  }
  root.N7Rotor = {catalogo,rotor,mount};
  if(typeof module==='object') module.exports={catalogo,rotor};
})(typeof window === 'undefined' ? globalThis : window);
