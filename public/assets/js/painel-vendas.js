'use strict';
window.N7PainelVendas = (() => {
  const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const fmt=v=>money.format(v/100);
  const inteiro=new Intl.NumberFormat('pt-BR');
  const day=s=>s.split('-').reverse().join('/');
  const local=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
  const node=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt)n.textContent=txt;if(cls)n.className=cls;return n;};
  async function mount(view,loja){
    const section=node('section','', 'panel');section.setAttribute('aria-label','Fechamento e inteligência de vendas');
    const header=node('div','', 'panel-body'), desc=node('p','Buscando fechamentos confirmados…','src'), grid=node('div','','grid g2');
    header.append(node('h2','Gestão de Vendas'),desc,grid);section.append(header);
    const at=view.querySelector('.page-head');if(at)at.after(section);else view.prepend(section);
    try{
      const res=await fetch('/api/coletavendas',{cache:'no-store'});
      if(!section.isConnected)return;
      if(res.status===401||res.status===403){section.remove();return;}
      if(!res.ok)throw Error('Fechamentos indisponíveis agora.');
      const data=await res.json();
      const entries=Object.entries(data.lojas).filter(([id])=>!loja||Number(id)===loja);
      if(!entries.length){section.remove();return;}
      desc.textContent='Última coleta por loja · vendas ativas do Extra Farma. Não soma lojas nem atribui vendas a campanhas.';
      for(const [id,nome] of entries){
        const now=data.dados.find(x=>x.loja===Number(id));
        const card=node('article','','panel');const box=node('div','','panel-body');
        box.append(node('h3',nome));
        if(now){
          box.append(node('strong',fmt(now.totalCentavos),'tnum'),node('p',inteiro.format(now.compras)+' cupons · ticket '+(now.compras?fmt(now.totalCentavos/now.compras):'—'),'src'));
          box.append(node('p','Referência '+day(now.dia)+' · coleta '+local.format(new Date(now.capturadoEm)),'src'));
        } else box.append(node('p','Nenhuma coleta registrada.','src'));
        const link=node('a','Ver categorias e produtos','btn sm');
        link.href='/coleta-vendas.html?'+new URLSearchParams({loja:id,...(now?{dia:now.dia}:{})});
        box.append(link);card.append(box);grid.append(card);
      }
    }catch{if(section.isConnected)desc.textContent='Fechamentos indisponíveis agora.';}
  }
  return {mount};
})();
