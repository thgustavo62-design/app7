/* Dentro do chatgpt.com: recebe o pedido do background, conversa (conversa.js) e devolve a resposta (texto e imagens).
   v2 (2026-11-28): cada mensagem que fica pronta é enviada NA HORA ('parcial'): se o Chrome cair ou a extensão for recarregada no meio de um carrossel, o que já saiu não se perde. */
(function () {
  if (window.__n7Content) return; window.__n7Content = true;
  let ocupado = false;
  chrome.runtime.onMessage.addListener((msg, remetente, responder) => {
    if (!msg || msg.tipo !== 'executar') return false;
    if (ocupado) { responder({ ok: false, motivo: 'ocupado' }); return false; }
    ocupado = true; responder({ ok: true });
    const pulso = () => { try { chrome.runtime.sendMessage({ tipo: 'pulso', id: msg.id }); } catch (e) { /* extensão recarregada */ } };
    const batida = setInterval(pulso, 8000);
    const aoPronto = (indice, resultado) => { try { chrome.runtime.sendMessage({ tipo: 'parcial', id: msg.id, indice, resultado }); } catch (e) { /* extensão recarregada: o resultado final ainda tenta */ } };
    /* pedido de texto ({prompt}) ou de conversa com várias mensagens ({mensagens}) */
    const mensagens = Array.isArray(msg.mensagens) && msg.mensagens.length ? msg.mensagens : [{ texto: msg.prompt }];
    window.N7Conversa.conversarVarias(mensagens, { pulso: () => {}, aoPronto: mensagens.length > 1 || mensagens[0].imagem ? aoPronto : () => {} }).then(
      r => chrome.runtime.sendMessage({ tipo: 'resultado', id: msg.id, resultados: r.resultados, erro: r.erro || '' }),
      e => chrome.runtime.sendMessage({ tipo: 'resultado', id: msg.id, resultados: [], erro: String(e && e.message || e) })
    ).catch(() => {}).finally(() => { clearInterval(batida); ocupado = false; });
    return false;
  });
  try { chrome.runtime.sendMessage({ tipo: 'pronto' }); } catch (e) { /* nada */ }
})();
