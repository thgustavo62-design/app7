'use strict';
const $=id=>document.getElementById(id);
const brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const dateTime=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
const date=s=>s.split('-').reverse().join('/');
let dados=[], viewSeq=0, catalogo=[];
const hour=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'});
const localDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
const etapa=x=>localDay.format(new Date(x.capturadoEm))===x.dia&&Number(hour.format(new Date(x.capturadoEm)))<22?'Parcial':'Após fechamento';
const inteiro=new Intl.NumberFormat('pt-BR');
const dinheiro=n=>brl.format(n/100);
function el(tag,value){const n=document.createElement(tag);n.textContent=value;return n;}
function render(){
  const list=dados.filter(x=>x.loja===Number($('loja').value));
  $('historico').replaceChildren(...list.map(x=>{const tr=el('tr',''), cell=el('td',''),btn=el('button',date(x.dia));btn.type='button';btn.addEventListener('click',()=>detalhe(x.loja,x.dia));cell.append(btn);tr.append(cell,...[dinheiro(x.totalCentavos),inteiro.format(x.compras),dateTime.format(new Date(x.capturadoEm))+' · '+etapa(x)].map(v=>el('td',v)));return tr;}));
  if(!list.length){const tr=el('tr',''),td=el('td','Nenhuma coleta registrada para esta loja.');td.colSpan=4;tr.append(td);$('historico').append(tr);}
}
function ranking(title,list,metric){
  const box=el('article','');box.append(el('h3',title));
  const sorted=[...list].sort((a,b)=>b[metric]-a[metric]||a.nome.localeCompare(b.nome,'pt-BR')).slice(0,5);
  if(!sorted.length){box.append(el('p','Sem itens neste recorte.'));return box;}
  const ol=el('ol','');
  sorted.forEach(x=>{const li=el('li',x.nome);li.append(el('span',metric==='centavos'?dinheiro(x.centavos):inteiro.format(x.unidades)+' un.'));ol.append(li);});
  box.append(ol);return box;
}
async function detalhe(loja,dia){
  const seq=++viewSeq;
  $('detalhe-aviso').textContent='Carregando…';$('indicadores').replaceChildren();$('rankings').replaceChildren();$('catalogo').hidden=true;catalogo=[];
  if(!dia){$('detalhe-aviso').textContent='Sem coleta registrada para esta loja.';return;}
  try{
    const q=new URLSearchParams({loja,dia}), r=await fetch('/api/coletavendas?'+q,{cache:'no-store'});
    if(!r.ok)throw Error('Não foi possível abrir o relatório.');
    const x=(await r.json()).dados[0];
    if(seq!==viewSeq)return;
    if(!x)throw Error('Não há coleta nesta data.');
    $('detalhe-aviso').textContent='Loja '+loja+' · '+date(x.dia)+' · '+etapa(x)+' · vendas ativas.';
    const cells=[['Faturamento líquido',dinheiro(x.totalCentavos)],['Cupons',inteiro.format(x.compras)],['Ticket médio',x.compras?dinheiro(x.totalCentavos/x.compras):'—'],['Unidades lançadas',inteiro.format(x.unidades)]];
    $('indicadores').replaceChildren(...cells.map(([k,v])=>{const a=el('article','');a.append(el('h3',k),el('strong',v));return a;}));
    const produtos=x.produtos.filter(p=>p.tipo==='produto');
    const outros=x.produtos.filter(p=>p.tipo!=='produto');
    catalogo=[...produtos].sort((a,b)=>b.unidades-a.unidades||a.nome.localeCompare(b.nome,'pt-BR'));
    $('catalogo').hidden=false;$('busca-produto').value='';renderCatalogo();
    const anterior=dados.find(y=>y.loja===loja&&y.dia===new Date(Date.parse(dia+'T00:00:00Z')-86400000).toISOString().slice(0,10));
    if(anterior && anterior.totalCentavos>0 && etapa(anterior)==='Após fechamento' && etapa(x)==='Após fechamento'){
      const pct=new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1,signDisplay:'exceptZero'}).format(x.totalCentavos/anterior.totalCentavos-1);
      $('detalhe-aviso').textContent+=' Faturamento '+pct+' vs. dia anterior (não atribuído a campanhas).';
    }
    $('rankings').replaceChildren(ranking('Categorias por unidades',x.categorias,'unidades'),ranking('Categorias por faturamento',x.categorias,'centavos'),ranking('Produtos por unidades',produtos,'unidades'),ranking('Produtos por faturamento',produtos,'centavos'));
    if(outros.length){const note=el('p','Taxas e itens avulsos ficam no total de vendas, mas não concorrem no ranking de produtos: '+dinheiro(outros.reduce((s,p)=>s+p.centavos,0))+'.'); note.className='nota';$('rankings').append(note);}
  }catch(e){if(seq===viewSeq)$('detalhe-aviso').textContent=e.message;}
}
function renderCatalogo(){
  const q=$('busca-produto').value.trim().toLocaleLowerCase('pt-BR');
  const visible=catalogo.filter(x=>!q||x.nome.toLocaleLowerCase('pt-BR').includes(q)||x.codigo.includes(q));
  $('produtos').replaceChildren(...visible.map(x=>{const row=el('tr','');row.append(...[x.codigo,x.nome,inteiro.format(x.unidades),dinheiro(x.centavos)].map(v=>el('td',v)));return row;}));
  if(!visible.length){const row=el('tr',''),td=el('td','Nenhum produto encontrado.');td.colSpan=4;row.append(td);$('produtos').append(row);}
}
$('busca-produto').addEventListener('input',renderCatalogo);
function abrirUltimo(){render();const loja=Number($('loja').value);void detalhe(loja,dados.find(x=>x.loja===loja)?.dia);}
$('loja').addEventListener('change',abrirUltimo);
(async()=>{
  try{
    const r=await fetch('/api/coletavendas',{cache:'no-store'});
    if(r.status===401) throw new Error('Entre no App7 e volte a esta tela.');
    if(r.status===403) throw new Error('Seu perfil não tem uma loja habilitada para a Gestão de Vendas.');
    if(!r.ok) throw new Error('O histórico está indisponível.');
    const j=await r.json(); dados=j.dados;
    $('loja').replaceChildren(...Object.entries(j.lojas).map(([id,nome])=>{const op=el('option',nome+' · Loja '+id);op.value=id;return op;}));
    const pedida=new URLSearchParams(location.search).get('loja'); if(pedida&&Object.hasOwn(j.lojas,pedida))$('loja').value=pedida;
    $('cards').replaceChildren(...Object.entries(j.lojas).map(([id,nome])=>{
      const a=el('article',''), last=dados.find(x=>x.loja===Number(id));a.append(el('h2',nome+' · Loja '+id),el('p',last?'Última coleta: '+date(last.dia)+' · '+brl.format(last.totalCentavos/100):'Sem coleta registrada'));return a;
    }));
    $('aviso').textContent=dados.length?'A ausência de registro não significa venda zero.':'Aguardando a primeira coleta.';
  }catch(e){$('aviso').textContent=e.message;}
  if($('loja').options.length){
    const q=new URLSearchParams(location.search), dia=q.get('dia'), loja=Number($('loja').value);
    if(dia&&dados.some(x=>x.dia===dia&&x.loja===loja)){render();void detalhe(loja,dia);}else abrirUltimo();
  }else render();
})();
