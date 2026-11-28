/* Conversa com o ChatGPT dentro da página (como uma pessoa): escreve a mensagem, anexa imagens (logo, referências, produtos), envia, espera terminar
   e lê a resposta, inclusive as IMAGENS geradas. Só lógica de página, sem chrome.*: assim dá para testar numa página falsa.
   Os "achadores" ficam juntos no topo: se o ChatGPT mudar o visual, é aqui (e só aqui) que se ajusta. */
(function (raiz) {
  const dormir = ms => new Promise(r => setTimeout(r, ms));
  const visivel = el => !!el && (el.offsetParent !== null || el.getClientRects().length > 0);

  const ACHA = {
    /* depois da primeira resposta o ChatGPT deixa DOIS campos na página (um escondido, da tela inicial): vale sempre o visível */
    compositor: () => { const vis = sel => [...document.querySelectorAll(sel)].find(visivel); return vis('#prompt-textarea') || vis('div.ProseMirror[contenteditable="true"]') || vis('textarea[name="prompt-textarea"]') || vis('form textarea') || null; },
    enviar: () => { const b = [...document.querySelectorAll('button[data-testid="send-button"]')].find(visivel) || [...document.querySelectorAll('form button')].find(x => visivel(x) && /send prompt|enviar/i.test(x.getAttribute('aria-label') || '')); return b && !b.disabled ? b : null; },
    parar: () => { const b = document.querySelector('button[data-testid="stop-button"]') || [...document.querySelectorAll('button[aria-label]')].find(x => /^(stop streaming|stop generating|parar|interromper)/i.test(x.getAttribute('aria-label') || '')); return b && visivel(b) ? b : null; },
    /* visual antigo: data-message-author-role; visual atual (conferido em 2026-11-27): cada resposta é uma "unidade" com um título h4[data-conversation-role="assistant"] ("ChatGPT disse:") */
    respostas: () => { const antigo = [...document.querySelectorAll('[data-message-author-role="assistant"]')]; if (antigo.length) return antigo; return [...document.querySelectorAll('h4[data-conversation-role="assistant"]')].map(h => h.closest('[data-chatgpt-search-unit-key]') || h.parentElement).filter((e, i, a) => e && a.indexOf(e) === i); },
    /* o botão de enviar vira "Parar" enquanto o ChatGPT escreve; a vez da resposta também fica "in_progress" */
    escrevendo: () => !!document.querySelector('[data-talvt-turn-state="in_progress"]'),
    /* mensagens da pessoa na página (o ChatGPT descarrega turnos antigos: só vale comparar antes x depois) */
    suas: () => document.querySelectorAll('[data-conversation-role="user"], [data-message-author-role="user"]').length,
    /* anexos prontos no campo de mensagem: cada um tem um botão "Remover <arquivo>" */
    anexos: () => [...document.querySelectorAll('form button[aria-label^="Remover"], form button[aria-label^="Remove"]')].filter(visivel).length,
    login: () => !!document.querySelector('[data-testid="login-button"], [data-testid="welcome-login-button"]') || /\/auth\/login|\/log-in/.test(location.pathname),
    verificacao: () => /Verify you are human|Verifique se você é humano|Just a moment/i.test(document.title + ' ' + (document.body ? document.body.innerText.slice(0, 400) : '')),
    /* só avisos e janelas da página (nunca o menu lateral com os títulos dos chats, nem as mensagens) */
    limite: () => /(reached|hit) (our|the|your) (current )?(usage |message |image )?limit|atingiu o limite|limite de (uso|mensagens|imagens)|too many requests|muitas solicita/i.test([...document.querySelectorAll('[role="alert"], [role="dialog"], [role="status"]')].map(x => x.innerText).join(' ')),
  };

  async function esperar(fn, ms, passo = 250) { const t = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t > ms) return null; await dormir(passo); } }

  /* escreve no campo de mensagem. O campo é um editor (ProseMirror): colar é o jeito que ele aceita bem, com várias linhas */
  function preencher(el, texto) {
    el.focus();
    if (el.tagName === 'TEXTAREA') { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, texto); el.dispatchEvent(new Event('input', { bubbles: true })); return; }
    try { document.execCommand('selectAll', false); document.execCommand('delete', false); } catch (e) { /* campo vazio */ }
    try { const dt = new DataTransfer(); dt.setData('text/plain', texto); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); } catch (e) { /* tenta o plano B */ }
    if (!(el.innerText || '').trim()) { try { document.execCommand('insertText', false, texto); } catch (e) { /* sem plano C */ } }
  }
  const textoDoCampo = el => String(el.tagName === 'TEXTAREA' ? el.value : el.innerText || '').trim();

  const paraBase64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(new Error('leitura da imagem')); r.readAsDataURL(blob); });
  const paraArquivo = a => { const bin = atob(a.b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new File([u], a.nome || 'anexo.png', { type: a.mime || 'image/png' }); };

  /* anexa imagens colando-as no campo (o ChatGPT trata como arquivo anexado) */
  async function anexar(campo, anexos, pulso) {
    const antes = ACHA.anexos(); let bytes = 0;
    for (const a of anexos) { campo.focus(); const f = paraArquivo(a); bytes += f.size; const dt = new DataTransfer(); dt.items.add(f); campo.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); await dormir(1200); pulso(); }
    if (!(await esperar(() => ACHA.anexos() >= antes + anexos.length, 30000))) throw new Error('Não consegui anexar as imagens (logo/referências) no ChatGPT.');
    await dormir(2500 + Math.round(bytes / 1e6 * 1500));   // o envio dos arquivos termina
  }

  /* imagens GERADAS (nunca as anexadas pela pessoa: o alt delas é "Anexo do usuário"). Procura na página toda: a estrutura do bloco da resposta muda (conferido em 2026-11-27,
     o título "ChatGPT disse:" pode ficar fora do bloco que tem a imagem) */
  const geradasNaPagina = () => [...document.querySelectorAll('main img, [data-turn-key] img, [data-chatgpt-search-unit-key] img')].filter((i, k, a) => a.indexOf(i) === k && i.complete && i.naturalWidth >= 300 && i.naturalHeight >= 300 && !/anexo do usu|user attach|uploaded/i.test(i.alt || '') && !i.closest('[data-conversation-role="user"], [data-message-author-role="user"], form'));
  const imagensProntas = el => [...el.querySelectorAll('img')].filter(i => i.complete && i.naturalWidth >= 300 && i.naturalHeight >= 300);
  async function lerImagens(lista) {
    const out = [], vistas = new Set();
    for (const i of lista) {
      if (vistas.has(i.src)) continue; vistas.add(i.src); try { const b = await (await fetch(i.src)).blob(); out.push({ mime: b.type || 'image/png', b64: await paraBase64(b), w: i.naturalWidth, h: i.naturalHeight }); } catch (e) { /* imagem que não deu para ler */ } }
    return out;
  }

  const limpo = t => String(t || '').replace(/^\s*(ChatGPT disse:|ChatGPT said:)\s*/i, '').trim();
  async function lerResposta(el, novasImagens) {
    const blocos = [...el.querySelectorAll('pre code')].map(c => c.innerText.trim()).filter(Boolean);
    return { texto: limpo(el.innerText), blocos, imagens: novasImagens ? await lerImagens(novasImagens) : [] };
  }

  /* 2026-11-28: a 2ª mensagem de um carrossel falhava ("não começou a responder") porque o ChatGPT ainda estava terminando a resposta anterior (botão "Parar"): o Enter era ignorado.
     Antes de escrever, espera a página ficar ociosa (sem "Parar" e sem turno em andamento) por 2 s seguidos, até maxMs. */
  async function aguardarOciosa(pulso, maxMs = 6 * 60e3) {
    const t0 = Date.now(); let desde = 0;
    for (;;) {
      pulso(); if (!(ACHA.parar() || ACHA.escrevendo())) { if (!desde) desde = Date.now(); if (Date.now() - desde >= 2000) return true; } else desde = 0;
      if (Date.now() - t0 > maxMs) return false; await dormir(500);
    }
  }
  /* retrato curto da página para as mensagens de erro (o que o ChatGPT estava mostrando) */
  function retratoDaPagina() {
    try {
      const av = [...document.querySelectorAll('[role="alert"], [role="dialog"], [role="status"]')].map(x => limpo(x.innerText)).filter(Boolean).join(' / ').slice(0, 70), rs = ACHA.respostas(), ult = rs.length ? limpo(rs[rs.length - 1].innerText).slice(0, 50) : '';
      const c = ACHA.compositor(), env = [...document.querySelectorAll('button[data-testid="send-button"], form button[aria-label]')].filter(visivel).map(x => (x.getAttribute('aria-label') || x.getAttribute('data-testid')) + (x.disabled ? '(desab.)' : '')).join('/').slice(0, 60), suas = ACHA.suas();
      /* os dados mais úteis vêm primeiro: a mensagem de erro é cortada em ~300 caracteres */
      return ' [campo ' + (c ? textoDoCampo(c).length + ' car.' : 'não achado') + '; botões ' + (env || 'nenhum') + '; suas ' + suas + '; respostas ' + rs.length + '; anexos ' + ACHA.anexos() + (ACHA.parar() ? '; Parar' : '') + (ACHA.escrevendo() ? '; turno em andamento' : '') + (av ? '; aviso "' + av + '"' : '') + (ult ? '; resposta: "' + ult + '"' : '') + ']';
    } catch (e) { return ''; }
  }

  /* uma mensagem: devolve { texto, blocos, imagens } ou lança Error com mensagem para a agência (login, limite, tempo...) */
  async function conversar(prompt, { pulso = () => {}, anexos = [], esperaImagem = false, tempoCampoMs = 40000, tempoEnvioMs = 45000, folgaEnvioMs = 45000, tempoRespostaMs = esperaImagem ? 8 * 60e3 : 6 * 60e3, estavelMs = esperaImagem ? 4000 : 2500 } = {}) {
    let campo = await esperar(() => { const c = ACHA.compositor(); return c && visivel(c) ? c : null; }, tempoCampoMs);
    if (!campo) {
      if (ACHA.verificacao()) throw new Error('O ChatGPT pediu a verificação "sou humano": abra o chatgpt.com no Chrome e conclua uma vez.');
      if (ACHA.login()) throw new Error('O ChatGPT não está logado neste Chrome: entre na conta da agência em chatgpt.com.');
      throw new Error('Não achei o campo de mensagem do ChatGPT (o visual mudou?). Ajuste "compositor" em conversa.js.');
    }
    await aguardarOciosa(pulso);
    const respostasAntes = ACHA.respostas(), antes = respostasAntes.length, elementosAntes = new Set(respostasAntes), textosAntes = new Set(respostasAntes.map(e => e.innerText)), textoAntes = respostasAntes.length ? respostasAntes[respostasAntes.length - 1].innerText : '', suasAntes = ACHA.suas();
    const imagensAntes = new Set(geradasNaPagina().map(i => i.src)), novasImagens = () => geradasNaPagina().filter(i => !imagensAntes.has(i.src));
    if (anexos.length) await anexar(campo, anexos, pulso);
    /* 2026-11-28 (C-F09, mensagem 1): depois de anexar as imagens o campo foi trocado/perdeu o foco e o texto NÃO entrou (campo 0 car., 5 anexos): a mensagem nunca saiu.
       Pega o campo de novo depois dos anexos e só segue com o texto de verdade dentro; tenta até 3 vezes. */
    for (let k = 0; k < 3; k++) { campo = ACHA.compositor() || campo; preencher(campo, prompt); await dormir(300); if (textoDoCampo(campo)) break; await dormir(700); pulso(); }
    if (!textoDoCampo(campo)) throw new Error('Não consegui escrever a mensagem no campo do ChatGPT.' + retratoDaPagina());
    const escreveu = true;
    const enviar = await esperar(() => ACHA.enviar(), 15000, 200);
    if (!enviar) {
      if (!textoDoCampo(campo)) throw new Error('Não consegui escrever a mensagem no campo do ChatGPT.');
      campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    } else enviar.click();
    /* a resposta nova aparece. 2026-11-28: contar respostas não basta (o ChatGPT descarrega turnos antigos da página e, na imagem, o bloco da resposta só aparece no fim, ~4 min):
       "começou" = apareceu bloco novo (ou o último bloco virou outro, com texto diferente) / imagem nova. Se a mensagem foi ENVIADA (campo vazio ou mensagem sua nova) e a página mostra atividade, ou só demora, espera até tempoRespostaMs;
       só desiste cedo quando a mensagem NÃO saiu (texto ainda no campo). */
    const t0 = Date.now(); let ultimo = null, reenviou = false;
    /* enviada = apareceu mensagem sua nova, ou o texto que estava no campo sumiu junto com os anexos (o ChatGPT limpa o campo ao enviar) */
    const novoBloco = el => !!el && (esperaImagem ? !textosAntes.has(el.innerText) : (!elementosAntes.has(el) && el.innerText !== textoAntes));
    const enviada = () => { if (ACHA.suas() > suasAntes) return true; const c = ACHA.compositor(); return escreveu && (!c || !textoDoCampo(c)) && ACHA.anexos() === 0; };
    for (;;) {
      pulso(); const rs = ACHA.respostas(), fim = rs[rs.length - 1], foi = enviada();
      /* 2026-11-28 (C-F09, mensagem 6): ao descarregar/recarregar turnos antigos a CONTAGEM de blocos subia sem haver resposta nova e a extensão leu a conferência anterior como se fosse a resposta ("respondeu sem gerar a imagem: {aprovada...}").
         Para imagem, só vale como início: imagem nova, ou bloco cujo texto nunca apareceu antes nesta conversa. Para texto: bloco a mais, ou bloco novo de texto diferente. */
      if (esperaImagem ? ((foi && novoBloco(fim)) || novasImagens().length) : (rs.length > antes || (foi && novoBloco(fim)))) { ultimo = fim || document.body; break; }
      if (ACHA.limite()) throw new Error('O ChatGPT está com limite de uso no momento: tente de novo mais tarde.');
      if (!foi && !reenviou && Date.now() - t0 > tempoEnvioMs) { reenviou = true; const b = ACHA.enviar(); if (b) b.click(); else campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true })); }
      if (!foi && Date.now() - t0 > tempoEnvioMs + folgaEnvioMs) throw new Error('A mensagem não foi enviada ao ChatGPT.' + retratoDaPagina());
      if (foi && Date.now() - t0 > tempoRespostaMs) throw new Error('O ChatGPT recebeu a mensagem mas não começou a responder em ' + Math.round(tempoRespostaMs / 60e3) + ' min.' + retratoDaPagina());
      await dormir(500);
    }
    /* só dá por terminada quando (1) já vimos o ChatGPT escrevendo ou passaram 25 s, (2) não está mais escrevendo e (3) há texto de verdade
       (ou, para imagem, a imagem pronta), sem contar o título "ChatGPT disse:" (o modelo pode "pensar" vários segundos antes da primeira palavra) */
    let anterior = '', desde = Date.now(), viuEscrever = false; const inicio = Date.now();
    for (;;) {
      pulso(); const rs = ACHA.respostas(); ultimo = rs[rs.length - 1] || ultimo; const t = limpo(ultimo.innerText) + '|' + (esperaImagem ? novasImagens().length : 0);
      if (t !== anterior) { anterior = t; desde = Date.now(); }
      const agora = !!(ACHA.parar() || ACHA.escrevendo()); if (agora) { viuEscrever = true; desde = Date.now(); }
      const temConteudo = esperaImagem ? novasImagens().length > 0 : !!limpo(ultimo.innerText);
      if (!agora && temConteudo && (viuEscrever || Date.now() - inicio > 25000) && Date.now() - desde >= estavelMs) break;
      if (!agora && esperaImagem && !temConteudo && novoBloco(ultimo) && limpo(ultimo.innerText) && (viuEscrever || Date.now() - inicio > 25000) && Date.now() - desde >= 8000) throw new Error('O ChatGPT respondeu sem gerar a imagem: ' + limpo(ultimo.innerText).slice(0, 200));
      if (ACHA.limite()) throw new Error('O ChatGPT está com limite de uso no momento: tente de novo mais tarde.');
      if (Date.now() - inicio > tempoRespostaMs) throw new Error('O ChatGPT demorou demais para terminar a resposta.');
      await dormir(500);
    }
    const r = await lerResposta(ultimo, esperaImagem ? novasImagens() : null); if (!r.texto && !r.imagens.length) throw new Error('A resposta do ChatGPT veio vazia.');
    return r;
  }

  /* o JSON da conferência: aceita bloco de código, texto em volta e quebra de linha solta */
  function extrairObjeto(r) {
    for (const bruto of [].concat((r && r.blocos) || [], (r && r.texto) || '')) {
      const t = String(bruto).replace(/```(?:json)?/gi, ''), a = t.indexOf('{'), z = t.lastIndexOf('}'); if (a < 0 || z <= a) continue;
      for (const c of [t.slice(a, z + 1), t.slice(a, z + 1).replace(/\r?\n/g, ' ')]) { try { const o = JSON.parse(c); if (o && typeof o === 'object') return o; } catch (e) { /* tenta o próximo */ } }
    }
    return null;
  }
  /* PORTÃO DE QUALIDADE de uma imagem: o ChatGPT confere a arte (com a imagem anexada) contra a lista de regras; se falhar, refaz corrigindo os problemas e confere de novo (até "max" vezes) */
  async function conferirECorrigir(m, r, pulso) {
    const v = m.verificar, max = Number.isFinite(v.max) ? v.max : 2; let tentativas = 0, ultima = null;
    for (;;) {
      const img = r.imagens && r.imagens[0]; if (!img) return { r, verificacao: { aprovada: false, problemas: ['Não há imagem para conferir.'], tentativas } };
      const resp = await conversar(v.texto, { pulso, anexos: [{ nome: 'arte-para-conferir.png', mime: img.mime, b64: img.b64 }], esperaImagem: false });
      const j = extrairObjeto(resp); ultima = j;
      const obs = j && Array.isArray(j.observacoes) ? j.observacoes.map(x => String(x).slice(0, 200)).slice(0, 4) : [];
      if (j && j.aprovada === true) return { r, verificacao: { aprovada: true, problemas: [], observacoes: obs, tentativas, textoLido: String(j.textoLido || '').slice(0, 300) } };
      let problemas = (j && Array.isArray(j.problemas) && j.problemas.length ? j.problemas : ['A conferência não aprovou a arte.']).map(x => String(x).slice(0, 200)).slice(0, 6);
      /* 2026-11-28: o ChatGPT reprovava arte boa por "problema" que a própria lista manda ignorar (margem de 6%, rótulo da embalagem, brilho...). O agente manda "ignorar" (expressões);
         se TODOS os problemas apontados são desse tipo, a arte passa e eles viram observações (a equipe vê e pede ajuste no site). Não gasta imagem nem tempo. */
      const ign = (v.ignorar || []).map(x => { try { return new RegExp(x, 'i'); } catch (e) { return null; } }).filter(Boolean);
      if (j && ign.length) { const graves = problemas.filter(p => !ign.some(re => re.test(p))); if (!graves.length) return { r, verificacao: { aprovada: true, problemas: [], observacoes: obs.concat(problemas).slice(0, 6), tentativas, textoLido: String(j.textoLido || '').slice(0, 300) } }; problemas = graves; }
      if (tentativas >= max) return { r, verificacao: { aprovada: false, problemas, tentativas, textoLido: String(j && j.textoLido || '').slice(0, 300) } };
      tentativas++; await dormir(1200);
      r = await conversar(String(v.corrigir || '').replace('{{problemas}}', problemas.join('; ')), { pulso, anexos: [], esperaImagem: true });
    }
  }

  /* várias mensagens na MESMA conversa (ex.: os slides de um carrossel, mantendo o estilo). Se uma falha, devolve o que já saiu + o erro */
  async function conversarVarias(mensagens, { pulso = () => {} } = {}) {
    const resultados = [];
    for (let i = 0; i < mensagens.length; i++) {
      const m = mensagens[i];
      try {
        let r = await conversar(m.texto, { pulso, anexos: m.anexos || [], esperaImagem: !!m.imagem });
        if (m.imagem && m.verificar) { const c = await conferirECorrigir(m, r, pulso); r = Object.assign(c.r, { verificacao: c.verificacao }); }
        resultados.push(r);
      }
      catch (e) { return { resultados, erro: `Mensagem ${i + 1} de ${mensagens.length}: ${e.message}` }; }
      await dormir(1500);
    }
    return { resultados };
  }

  raiz.N7Conversa = { conversar, conversarVarias, conferirECorrigir, extrairObjeto, ACHA, preencher };
})(typeof window !== 'undefined' ? window : globalThis);
