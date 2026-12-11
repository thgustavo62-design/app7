/* Configurações > Notificações: liga, por aparelho, o aviso no celular quando o fechamento das vendas (22h) chega.
   O aparelho precisa do app instalado (no iPhone, só funciona assim) e da permissão do navegador. Cada pessoa mexe só nos próprios aparelhos.
   As funções puras (suporte, texto de estado, conversão da chave) são testadas em Node; o resto é a tela. */
(function (root) {
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  /* a chave pública do servidor vem em base64url; o navegador quer bytes */
  function urlBase64ToUint8Array(b64) {
    const s = (String(b64) + "=".repeat((4 - (String(b64).length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"), raw = atob(s), out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  /* este navegador consegue receber aviso? se não, por quê (texto para a pessoa) */
  function suporte(nav, win, standalone) {
    const ios = /iPad|iPhone|iPod/.test(nav.userAgent || "") || (/Macintosh/.test(nav.userAgent || "") && (nav.maxTouchPoints || 0) > 1);
    const ok = "serviceWorker" in nav && "PushManager" in win && "Notification" in win;
    if (ok) return { ok: true, ios, motivo: "" };
    if (ios && !standalone) return { ok: false, ios, motivo: "No iPhone e no iPad o aviso só funciona com o app instalado: toque em Compartilhar, depois em \"Adicionar à Tela de Início\", e abra o Nova7 pelo ícone que aparecer." };
    return { ok: false, ios, motivo: "Este navegador não oferece avisos. Use o Chrome (Android ou computador) ou instale o app no iPhone." };
  }
  /* o resumo que aparece no topo da tela */
  function resumo({ configurado, suportado, permissao, esteAparelho }) {
    if (!configurado) return { tom: "p1", texto: "Falta configurar as chaves de notificação no servidor" };
    if (!suportado) return { tom: "p1", texto: "Este aparelho não recebe avisos" };
    if (permissao === "denied") return { tom: "p0", texto: "Bloqueado: libere as notificações nas configurações do navegador" };
    return esteAparelho ? { tom: "st-pub", texto: "Ligado neste aparelho" } : { tom: "", texto: "Desligado neste aparelho" };
  }
  const nomeDoAparelho = ua => { const s = String(ua || ""); const so = /iPhone/.test(s) ? "iPhone" : /iPad/.test(s) ? "iPad" : /Android/.test(s) ? "Android" : /Windows/.test(s) ? "Windows" : /Mac/.test(s) ? "Mac" : "Aparelho"; const nav = /Edg\//.test(s) ? "Edge" : /Chrome\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : /Firefox\//.test(s) ? "Firefox" : ""; return nav ? so + " · " + nav : so; };

  const api = async (path, body) => {
    const r = await fetch(path, body === undefined ? { headers: { "X-N7": "1" } } : { method: "POST", headers: { "Content-Type": "application/json", "X-N7": "1" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Não foi possível concluir (" + r.status + ").");
    return j;
  };
  const pronto = (ms = 8000) => Promise.race([navigator.serviceWorker.ready, new Promise((_, rej) => setTimeout(() => rej(new Error("O app ainda não terminou de instalar. Recarregue a página e tente de novo.")), ms))]);

  async function montar(host, H) {
    const toast = (H && H.toast) || (() => {});
    host.innerHTML = `<p class="src">Consultando…</p>`;
    let est;
    try { est = await api("/api/coletavendas?acao=push-estado"); }
    catch (e) { host.innerHTML = `<p class="notice">${esc(e.message)}</p>`; return; }
    const standalone = root.matchMedia && root.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    const sup = suporte(navigator, root, standalone);
    let sub = null;
    if (sup.ok && est.configurado) { try { sub = await (await pronto(3000)).pushManager.getSubscription(); } catch (e) { /* sem service worker ainda */ } }
    const eu = sub ? est.aparelhos.find(a => a.endpoint === sub.endpoint) : null;
    const permissao = sup.ok ? Notification.permission : "default";
    const r = resumo({ configurado: est.configurado, suportado: sup.ok, permissao, esteAparelho: !!eu });
    const lojasSel = new Set(eu ? eu.lojas : est.lojas.map(l => l.id)), valores = eu ? eu.valores : true;
    const pode = est.configurado && sup.ok && permissao !== "denied";
    host.innerHTML = `<div class="panel">${H.banner("bell", "Aviso do fechamento das vendas", "chega no celular quando o coletor das 22h fecha as lojas")}<div class="panel-body">
      <div class="toolbar"><span class="badge ${r.tom}">${esc(r.texto)}</span></div>
      <p class="src">Depois que o coletor fecha as duas lojas, o aparelho recebe um aviso com as vendas do dia em mil, de cada loja e o total. Só chega o que você pode ver no sistema, uma vez por dia.</p>
      ${!est.configurado ? `<p class="notice">O servidor ainda não tem as chaves de notificação. Gere o par com <code>node scripts/gerar-vapid.js</code> e cadastre <code>VAPID_PUBLIC_KEY</code> e <code>VAPID_PRIVATE_KEY</code> na Vercel (veja o README, seção Notificações).</p>` : ""}
      ${est.configurado && !sup.ok ? `<p class="notice">${esc(sup.motivo)}</p>` : ""}
      ${permissao === "denied" ? `<p class="notice">As notificações deste navegador estão bloqueadas para o Nova7. Libere em Configurações do navegador (ou do celular) > Notificações e volte aqui.</p>` : ""}
      ${pode ? `<div class="fgrid one"><div><span class="lbl">Quais lojas avisar neste aparelho</span>${est.lojas.map(l => `<label class="check"><input type="checkbox" data-loja="${l.id}" ${lojasSel.has(l.id) ? "checked" : ""}> ${esc(l.nome)}</label>`).join(" ")}</div>
        <label class="check"><input type="checkbox" id="nt-valores" ${valores ? "checked" : ""}> Mostrar os valores na notificação <small class="src">(desmarque se não quiser números na tela bloqueada)</small></label></div>
      <div class="toolbar"><button type="button" class="btn primary" id="nt-ativar">${eu ? "Salvar neste aparelho" : "Ativar neste aparelho"}</button>${eu ? `<button type="button" class="btn" id="nt-testar">Enviar teste</button><button type="button" class="btn" id="nt-desativar">Desativar neste aparelho</button>` : ""}</div>` : ""}
    </div></div>
    <div class="panel">${H.banner("list", "Aparelhos com o aviso ligado", `${est.aparelhos.length} no seu usuário`)}<div class="panel-body">${est.aparelhos.length ? `<div class="table-wrap"><table><thead><tr><th>Aparelho</th><th>Lojas</th><th>Valores</th><th>Desde</th><th></th></tr></thead><tbody>${est.aparelhos.map(a => `<tr><td>${esc(a.aparelho || "Aparelho")}${eu && a.endpoint === eu.endpoint ? ' <span class="badge st-pub">este</span>' : ""}</td><td>${a.lojas.map(id => esc((est.lojas.find(l => l.id === id) || {}).nome || id)).join(", ")}</td><td>${a.valores ? "mostra" : "só o aviso"}</td><td>${esc(String(a.criadoEm).slice(0, 10).split("-").reverse().join("/"))}</td><td><button type="button" class="btn sm" data-rem="${esc(a.endpoint)}">Remover</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="src">Nenhum aparelho seu recebe o aviso ainda.</p>`}</div></div>`;
    const recarregar = () => montar(host, H);
    const marcadas = () => [...host.querySelectorAll("[data-loja]")].filter(c => c.checked).map(c => Number(c.dataset.loja));
    const ativar = host.querySelector("#nt-ativar");
    if (ativar) ativar.onclick = async () => {
      const lojas = marcadas(); if (!lojas.length) return toast("Escolha pelo menos uma loja.");
      ativar.disabled = true;
      try {
        if (Notification.permission !== "granted" && (await Notification.requestPermission()) !== "granted") { toast("Sem a permissão do navegador não dá para avisar."); return recarregar(); }
        const reg = await pronto(), s = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(est.chavePublica) }));
        await api("/api/coletavendas?acao=push-assinar", { subscription: s.toJSON(), lojas, valores: host.querySelector("#nt-valores").checked, aparelho: nomeDoAparelho(navigator.userAgent) });
        toast("Aviso ligado neste aparelho."); recarregar();
      } catch (e) { toast(e.message); ativar.disabled = false; }
    };
    const testar = host.querySelector("#nt-testar");
    if (testar) testar.onclick = async () => { testar.disabled = true; try { const t = await api("/api/coletavendas?acao=push-testar", {}); toast(t.enviadas ? "Teste enviado. Em instantes aparece no aparelho." : "Não foi possível enviar o teste: " + (t.removidas ? "o aparelho tinha sido desligado" : "tente de novo")); } catch (e) { toast(e.message); } testar.disabled = false; };
    const desativar = host.querySelector("#nt-desativar");
    if (desativar) desativar.onclick = async () => { try { if (sub) { await api("/api/coletavendas?acao=push-cancelar", { endpoint: sub.endpoint }); await sub.unsubscribe(); } toast("Aviso desligado neste aparelho."); recarregar(); } catch (e) { toast(e.message); } };
    host.querySelectorAll("[data-rem]").forEach(b => { b.onclick = async () => { try { await api("/api/coletavendas?acao=push-cancelar", { endpoint: b.dataset.rem }); if (sub && sub.endpoint === b.dataset.rem) await sub.unsubscribe(); recarregar(); } catch (e) { toast(e.message); } }; });
  }
  root.N7Notificacoes = { montar, suporte, resumo, urlBase64ToUint8Array, nomeDoAparelho };
})(typeof window !== "undefined" ? window : globalThis);
