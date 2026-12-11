/* Configurações (só administradores): cadastro de clientes com os serviços que a Nova7 presta a cada um
   e cadastro de usuários (equipe da Nova7 e usuários dos clientes) com as empresas que cada um pode ver.
   Grava direto em /api/mutate (cada salvamento é explícito) e recarrega o cadastro. */
(function (root) {
  const SVC = root.N7Services;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const ROLE_TXT = { admin: "Administrador: tudo, inclusive configurações", editor: "Editor: cria e edita, não muda configurações", leitura: "Leitura: só acompanha" };
  const ui = { edit: null, filter: "all" };          /* edit: null | { kind: "client"|"user", key } */
  let C = null;                                      /* contexto vindo do app.js */

  async function mutate(op) {
    const r = await fetch("/api/mutate", { method: "POST", headers: { "Content-Type": "application/json", "X-N7": "1" }, body: JSON.stringify({ ops: [op] }) });
    const b = await r.json().catch(() => ({}));
    if (r.status === 409) { await C.reload(); throw new Error("Outra pessoa mudou isto ao mesmo tempo. Recarreguei o cadastro; tente de novo."); }
    if (r.status === 401) { location.reload(); throw new Error("Sua sessão terminou."); }
    if (!r.ok) throw new Error(b.error || "Não foi possível salvar.");
    return b;
  }
  const strip = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
  const slug = s => strip(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  function newKey(name, taken) {
    const words = strip(name).toUpperCase().split(/[^A-Z0-9]+/).filter(w => w && !["E", "DE", "DA", "DO", "DAS", "DOS"].includes(w));
    let base = words.map(w => w[0]).join("").slice(0, 3);
    if (base.length < 2) base = (words[0] || "CLI").slice(0, 3);
    if (!/^[A-Z]/.test(base)) base = "C" + base;
    let k = base, n = 2;
    while (taken.includes(k)) k = base.slice(0, 3) + n++;
    return k.slice(0, 4);
  }
  const svcChip = s => `<span class="svc-chip" style="--svc:var(${SVC.SERVICES[s].color})">${SVC.SERVICES[s].short}</span>`;
  const nameOfKey = k => { const c = C.REG.clients.find(x => x.key === k); return c ? c.name : k; };

  /* ---------- clientes ---------- */
  function clientsTab(v) {
    if (window.N7ComercialMapa) window.N7ComercialMapa.destruirTodos();
    const list = C.REG.clients.slice().sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
    const ed = ui.edit && ui.edit.kind === "client" ? ui.edit : null;
    const cur = ed && ed.key ? list.find(c => c.key === ed.key) : null;
    const f = cur || { name: "", short: "", handle: "", segment: "", setor: "outro", color: SVC.COLORS[list.length % SVC.COLORS.length], services: ["redes"], active: true, id: "", meta: {} };
    v.querySelector("#cfg-body").innerHTML = `
      <div class="panel">${C.banner("list", "Clientes e serviços", `${list.filter(c => c.active).length} ativos · o painel de cada cliente segue os serviços marcados`, ed ? "" : `<button type="button" class="btn sm primary" id="c-new">Novo cliente</button>`)}
        <div class="table-wrap"><table><thead><tr><th>Cliente</th><th>Serviços</th><th>Setor</th><th>Situação</th><th></th></tr></thead><tbody>
        ${list.map(c => `<tr class="${c.active ? "" : "inactive"}"><td>${window.N7Logos.avatar(c, "width:26px;height:26px;font-size:12px;display:inline-grid;vertical-align:middle;margin-right:8px")}<b>${C.esc(c.name)}</b><div class="src">${C.esc(c.handle || c.segment)} · #${C.esc(c.id)} · chave ${C.esc(c.key)}</div></td>
          <td><span class="svc-chips" style="margin:0">${SVC.ORDER.filter(s => (c.services || []).includes(s)).map(svcChip).join("")}</span></td><td>${C.esc(SVC.SECTORS[c.setor] || c.setor)}</td><td>${c.active ? `<span class="badge st-pub">ativo</span>` : `<span class="badge">desativado</span>`}</td>
          <td style="text-align:right"><button type="button" class="btn sm" data-edit-client="${C.esc(c.key)}">Editar</button></td></tr>`).join("") || `<tr><td colspan="5"><div class="empty">Nenhum cliente cadastrado.</div></td></tr>`}
        </tbody></table></div></div>
      ${ed ? `<div class="panel">${C.banner("file", cur ? `Editar ${C.esc(cur.name)}` : "Novo cliente", "o painel muda conforme os serviços")}
        <form class="panel-body cfg-form" id="c-form" autocomplete="off" novalidate>
          <div class="form-row"><div><label class="lbl" for="cf-name">Nome da empresa</label><input type="text" id="cf-name" maxlength="80" value="${C.esc(f.name)}" required></div>
            <div><label class="lbl" for="cf-short">Nome curto</label><input type="text" id="cf-short" maxlength="20" value="${C.esc(f.short)}" required></div></div>
          <div class="form-row"><div><label class="lbl" for="cf-handle">Perfil no Instagram</label><input type="text" id="cf-handle" maxlength="60" placeholder="@empresa" value="${C.esc(f.handle)}"></div>
            <div><label class="lbl" for="cf-segment">Segmento e cidade</label><input type="text" id="cf-segment" maxlength="80" placeholder="Ex.: Padaria · Baixo Guandu-ES" value="${C.esc(f.segment)}"></div></div>
          <div class="form-row"><div><label class="lbl" for="cf-setor">Setor</label><select id="cf-setor">${Object.entries(SVC.SECTORS).map(([k, n]) => `<option value="${k}" ${k === f.setor ? "selected" : ""}>${n}</option>`).join("")}</select><small class="src">Saúde e agro usam checklist de conformidade nas peças.</small></div>
            <div><label class="lbl" for="cf-id">Endereço no site</label><input type="text" id="cf-id" maxlength="40" value="${C.esc(f.id)}" ${cur ? "readonly" : ""} placeholder="gerado a partir do nome"></div></div>
          <div><span class="lbl">Serviços prestados</span><div class="svc-pick">${SVC.ORDER.map(s => `<label style="--svc:var(${SVC.SERVICES[s].color})"><input type="checkbox" name="svc" value="${s}" ${(f.services || []).includes(s) ? "checked" : ""}><span><b>${SVC.SERVICES[s].name}</b><small>${SVC.SERVICES[s].desc}</small></span></label>`).join("")}</div></div>
          <div><span class="lbl">Resultados da Meta (via Windsor.ai)</span><p class="src">IDs das contas deste cliente no Windsor. Em Fontes de dados, o botão "Descobrir contas" lista todos. Mais de um ID? Separe por vírgula.</p>
            <div class="form-row"><div><label class="lbl" for="cf-mads">Conta de anúncios</label><input type="text" id="cf-mads" maxlength="80" placeholder="ex.: 1234567890" value="${C.esc((f.meta || {}).ads || "")}"></div>
              <div><label class="lbl" for="cf-mig">Instagram</label><input type="text" id="cf-mig" maxlength="80" placeholder="ID da conta do Instagram" value="${C.esc((f.meta || {}).ig || "")}"></div></div>
            <div style="margin-top:10px"><label class="lbl" for="cf-mfb">Página do Facebook</label><input type="text" id="cf-mfb" maxlength="80" placeholder="ID da página" value="${C.esc((f.meta || {}).fb || "")}"></div></div>
          <div><span class="lbl">Onde fica (ponto no mapa)</span>${window.N7ComercialMapa ? window.N7ComercialMapa.campos({ endereco: (f.local || {}).endereco, bairro: (f.local || {}).bairro, lat: (f.local || {}).lat, lng: (f.local || {}).lng, raio_km: (f.local || {}).raio }, false) : ""}</div>
          <div><span class="lbl">Cor</span><div class="color-pick" role="radiogroup" aria-label="Cor">${SVC.COLORS.map((k, i) => `<label><input type="radio" name="cor" value="${k}" ${k === f.color ? "checked" : ""} aria-label="Cor ${i + 1}"><span style="background:var(${k})"></span></label>`).join("")}</div></div>
          ${cur ? `<label class="check"><input type="checkbox" id="cf-active" ${f.active ? "checked" : ""}> Cliente ativo (desmarque para tirá-lo do site, sem apagar o histórico)</label>` : ""}
          <p class="login-err" id="c-err" role="alert" style="display:none"></p>
          <div class="cfg-actions"><button type="submit" class="btn primary">Salvar cliente</button><button type="button" class="btn" id="c-cancel">Cancelar</button></div>
        </form></div>` : ""}`;
    const go = (kind, key) => { ui.edit = { kind, key }; render(v, v.dataset.sub, C); };
    const nb = $("#c-new", v); if (nb) nb.onclick = () => go("client", null);
    $$("[data-edit-client]", v).forEach(b => { b.onclick = () => go("client", b.dataset.editClient); });
    if (!ed) return;
    $("#c-cancel", v).onclick = () => { ui.edit = null; render(v, v.dataset.sub, C); };
    if (window.N7ComercialMapa) window.N7ComercialMapa.ligar(v, $("#c-form", v), {});
    const nm = $("#cf-name", v), idEl = $("#cf-id", v);
    if (!cur) nm.addEventListener("input", () => { if (!idEl.dataset.touched) idEl.value = slug(nm.value); if (!$("#cf-short", v).dataset.touched) $("#cf-short", v).value = nm.value.split(/\s+/)[0] || ""; });
    idEl.addEventListener("input", () => { idEl.dataset.touched = "1"; }); $("#cf-short", v).addEventListener("input", e => { e.target.dataset.touched = "1"; });
    $("#c-form", v).onsubmit = async e => {
      e.preventDefault();
      const err = $("#c-err", v), btn = e.target.querySelector("button[type=submit]");
      const op = {
        t: "client", chave: cur ? cur.key : newKey(nm.value, C.REG.clients.map(c => c.key)), id: (idEl.value || slug(nm.value)).trim(), nome: nm.value.trim(), curto: $("#cf-short", v).value.trim(),
        perfil: $("#cf-handle", v).value.trim(), segmento: $("#cf-segment", v).value.trim(), setor: $("#cf-setor", v).value, servicos: $$('input[name="svc"]:checked', v).map(i => i.value),
        meta_ads: $("#cf-mads", v).value.trim(), meta_ig: $("#cf-mig", v).value.trim(), meta_fb: $("#cf-mfb", v).value.trim(),
        ...(e.target.elements.endereco ? { endereco: e.target.elements.endereco.value.trim(), bairro: e.target.elements.bairro.value.trim(), lat: e.target.elements.lat.value, lng: e.target.elements.lng.value, raio_km: e.target.elements.raio_km.value.trim().replace(",", ".") } : {}),
        cor: ($('input[name="cor"]:checked', v) || {}).value, ativo: cur ? ($("#cf-active", v).checked ? "sim" : "nao") : "sim", v: cur ? cur.v : undefined
      };
      err.style.display = "none"; btn.disabled = true;
      try { await mutate(op); ui.edit = null; await C.reload(); C.toast(cur ? "Cliente salvo" : `Cliente criado: ${op.nome}`); }
      catch (x) { err.textContent = x.message; err.style.display = "block"; btn.disabled = false; }
    };
  }

  /* ---------- usuários ---------- */
  function usersTab(v) {
    const all = C.REG.users || [], clients = C.REG.clients.filter(c => c.active);
    const list = all.filter(u => ui.filter === "all" || (ui.filter === "equipe" ? u.tipo === "equipe" : u.tipo === "cliente" ? u.empresas.includes(ui.filter) : !u.empresas.length || u.empresas.includes(ui.filter))).sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.tipo.localeCompare(b.tipo) || a.nome.localeCompare(b.nome));
    const ed = ui.edit && ui.edit.kind === "user" ? ui.edit : null;
    const cur = ed && ed.key ? all.find(u => u.email === ed.key) : null;
    const f = cur || { nome: "", email: "", tipo: "equipe", papel: "editor", empresas: [], ativo: true };
    const empresasTxt = u => u.tipo === "equipe" && !u.empresas.length ? `<span class="badge">todas as empresas</span>` : u.empresas.map(k => `<span class="badge brand" style="--dot:var(${(C.REG.clients.find(c => c.key === k) || { color: "--c8" }).color})">${C.esc(nameOfKey(k))}</span>`).join(" ");
    v.querySelector("#cfg-body").innerHTML = `
      <div class="panel">${C.banner("list", "Usuários", `${all.filter(u => u.ativo).length} ativos · quem entra no site e o que vê`, ed ? "" : `<button type="button" class="btn sm primary" id="u-new">Novo usuário</button>`)}
        <div class="panel-body" style="padding-bottom:0"><div class="toolbar"><label class="lbl" for="u-filter" style="margin:0">Mostrar</label><select id="u-filter"><option value="all">Todos os usuários</option><option value="equipe" ${ui.filter === "equipe" ? "selected" : ""}>Só equipe da Nova7</option>${clients.map(c => `<option value="${C.esc(c.key)}" ${ui.filter === c.key ? "selected" : ""}>Quem acessa ${C.esc(c.name)}</option>`).join("")}</select></div></div>
        <div class="table-wrap"><table><thead><tr><th>Usuário</th><th>Tipo</th><th>Acesso</th><th>Empresas</th><th>Situação</th><th></th></tr></thead><tbody>
        ${list.map(u => `<tr class="${u.ativo ? "" : "inactive"}"><td><b>${C.esc(u.nome)}</b><div class="src">${C.esc(u.email)}</div></td><td>${u.tipo === "cliente" ? "Cliente" : "Equipe Nova7"}</td>
          <td>${u.tipo === "cliente" ? "Aprova e acompanha" : C.esc({ admin: "Administrador", editor: "Editor", leitura: "Leitura" }[u.papel] || u.papel)}</td><td>${empresasTxt(u)}</td><td>${u.ativo ? `<span class="badge st-pub">ativo</span>` : `<span class="badge">desativado</span>`}${u.ativo && u.senhaPadrao ? ` <span class="badge p1" title="Ainda não criou a própria senha">senha padrão</span>` : ""}</td>
          <td style="text-align:right"><button type="button" class="btn sm" data-edit-user="${C.esc(u.email)}">Editar</button></td></tr>`).join("") || `<tr><td colspan="6"><div class="empty">Nenhum usuário neste filtro.</div></td></tr>`}
        </tbody></table></div></div>
      ${ed ? `<div class="panel">${C.banner("file", cur ? `Editar ${C.esc(cur.nome)}` : "Novo usuário", "o acesso vale no próximo login ou ao recarregar a página")}
        <form class="panel-body cfg-form" id="u-form" autocomplete="off" novalidate>
          <div class="form-row"><div><label class="lbl" for="uf-name">Nome</label><input type="text" id="uf-name" maxlength="80" value="${C.esc(f.nome)}" required></div>
            <div><label class="lbl" for="uf-email">E-mail (usado para entrar)</label><input type="email" id="uf-email" maxlength="120" value="${C.esc(f.email)}" ${cur ? "readonly" : ""} required></div></div>
          <div><span class="lbl">Tipo de usuário</span><div class="svc-pick" role="radiogroup" aria-label="Tipo">
            <label style="--svc:var(--c1)"><input type="radio" name="tipo" value="equipe" ${f.tipo === "equipe" ? "checked" : ""}><span><b>Equipe da Nova7</b><small>Trabalha no sistema. Vê todas as empresas ou só as marcadas.</small></span></label>
            <label style="--svc:var(--c3)"><input type="radio" name="tipo" value="cliente" ${f.tipo === "cliente" ? "checked" : ""}><span><b>Usuário do cliente</b><small>Vê só a própria empresa: o que está sendo feito, e aprova ou pede ajustes nas pautas.</small></span></label></div></div>
          <div id="uf-papel-box"><label class="lbl" for="uf-papel">Nível de acesso (equipe)</label><select id="uf-papel">${Object.entries(ROLE_TXT).map(([k, n]) => `<option value="${k}" ${k === f.papel ? "selected" : ""}>${n}</option>`).join("")}</select></div>
          <div><span class="lbl" id="uf-emp-label">Empresas</span><div class="check-grid">${clients.map(c => `<label class="check"><input type="checkbox" name="emp" value="${C.esc(c.key)}" ${f.empresas.includes(c.key) ? "checked" : ""}> ${C.esc(c.name)}</label>`).join("")}</div>
            <p class="src" id="uf-emp-hint"></p></div>
          ${cur ? `<label class="check"><input type="checkbox" id="uf-active" ${f.ativo ? "checked" : ""}> Usuário ativo (desmarque para bloquear o acesso)</label>` : ""}
          <p class="login-err" id="u-err" role="alert" style="display:none"></p>
          <div class="cfg-actions"><button type="submit" class="btn primary">Salvar usuário</button><button type="button" class="btn" id="u-cancel">Cancelar</button>${cur ? `<button type="button" class="btn" id="u-reset" title="A pessoa volta a entrar com a senha padrão e cria uma nova">Redefinir senha</button>` : ""}${cur ? `<button type="button" class="btn" id="u-del" style="margin-left:auto">Remover usuário</button>` : ""}</div>
        </form></div>` : ""}`;
    const go = key => { ui.edit = { kind: "user", key }; render(v, v.dataset.sub, C); };
    $("#u-filter", v).onchange = e => { ui.filter = e.target.value; render(v, v.dataset.sub, C); };
    const nb = $("#u-new", v); if (nb) nb.onclick = () => go(null);
    $$("[data-edit-user]", v).forEach(b => { b.onclick = () => go(b.dataset.editUser); });
    if (!ed) return;
    $("#u-cancel", v).onclick = () => { ui.edit = null; render(v, v.dataset.sub, C); };
    const tipoNow = () => ($('input[name="tipo"]:checked', v) || {}).value;
    const sync = () => {
      const cli = tipoNow() === "cliente";
      $("#uf-papel-box", v).hidden = cli;
      $("#uf-emp-label", v).textContent = cli ? "Empresas deste usuário (obrigatório)" : "Empresas que a pessoa vê";
      $("#uf-emp-hint", v).textContent = cli ? "O usuário cliente só enxerga as empresas marcadas." : "Deixe todas desmarcadas para acesso a todas as empresas.";
    };
    $$('input[name="tipo"]', v).forEach(r => r.addEventListener("change", sync)); sync();
    const base = () => ({ t: "user", email: ($("#uf-email", v).value || "").trim().toLowerCase(), nome: $("#uf-name", v).value.trim(), tipo: tipoNow(), papel: $("#uf-papel", v).value, empresas: $$('input[name="emp"]:checked', v).map(i => i.value) });
    const fail = x => { const err = $("#u-err", v); err.textContent = x.message; err.style.display = "block"; $$("button", $("#u-form", v)).forEach(b => { b.disabled = false; }); };
    $("#u-form", v).onsubmit = async e => {
      e.preventDefault(); $("#u-err", v).style.display = "none"; $$("button", e.target).forEach(b => { b.disabled = true; });
      try { await mutate(Object.assign(base(), { op: "upsert", ativo: cur ? ($("#uf-active", v).checked ? "sim" : "nao") : "sim" })); ui.edit = null; await C.reload(); C.toast(cur ? "Usuário salvo" : "Usuário cadastrado"); }
      catch (x) { fail(x); }
    };
    const rs = $("#u-reset", v);
    if (rs) { let armed = false; rs.onclick = async () => {
      if (!armed) { armed = true; rs.textContent = "Confirmar: redefinir"; setTimeout(() => { armed = false; rs.textContent = "Redefinir senha"; }, 4000); return; }
      try { await mutate(Object.assign(base(), { op: "upsert", resetSenha: true, ativo: $("#uf-active", v).checked ? "sim" : "nao" })); ui.edit = null; await C.reload(); C.toast("Senha redefinida: a pessoa entra com a senha padrão e cria uma nova"); } catch (x) { fail(x); }
    }; }
    const del = $("#u-del", v);
    if (del) { let armed = false; del.onclick = async () => {
      if (!armed) { armed = true; del.textContent = "Confirmar: remover"; setTimeout(() => { armed = false; del.textContent = "Remover usuário"; }, 4000); return; }
      try { await mutate({ t: "user", op: "delete", email: cur.email }); ui.edit = null; await C.reload(); C.toast("Usuário removido"); } catch (x) { fail(x); }
    }; }
  }

  /* ---------- fontes de dados (o que alimenta o sistema sozinho) ---------- */
  const fmtAt = iso => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
  /* ---------- Meta via Windsor.ai ---------- */
  function windsorPanel(v) {
    const host = v.querySelector("#src-windsor");
    const post = (action, extra) => fetch("/api/windsor", { method: "POST", headers: { "Content-Type": "application/json", "X-N7": "1" }, body: JSON.stringify(Object.assign({ action }, extra)) }).then(async r => ({ ok: r.ok, body: await r.json().catch(() => ({})) })).catch(() => ({ ok: false, body: { error: "Sem conexão." } }));
    const fmt = n => (n == null ? '<span class="na">sem dado</span>' : Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 2 }));
    const weekTable = w => `<div class="table-wrap"><table><thead><tr><th>Cliente · canal</th><th class="num">Views</th><th class="num">Alcance</th><th class="num">Interações</th><th class="num">Cliques</th><th class="num">Visitas</th><th class="num">Seguidores</th><th class="num">Gasto</th><th class="num">Resultados</th></tr></thead><tbody>
      ${w.itens.map(i => { const x = i.valores; return `<tr><td><b>${C.esc(i.nome)}</b> · ${C.esc(i.label)}${i.semDado.length ? `<div class="src">sem dado: ${C.esc(i.semDado.join(", "))}</div>` : ""}</td>${i.canal === "ads" ? `<td class="num">—</td><td class="num">${fmt(x.alcance)}</td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num">${fmt(x.gasto)}</td><td class="num">${fmt(x.resultados)}</td>` : `<td class="num">${fmt(x.views)}</td><td class="num">${fmt(x.alcance)}</td><td class="num">${fmt(x.interacoes)}</td><td class="num">${fmt(x.cliques)}</td><td class="num">${fmt(x.visitas)}</td><td class="num">${fmt(x.seguidores)}</td><td class="num">—</td><td class="num">—</td>`}</tr>`; }).join("") || `<tr><td colspan="9"><div class="empty">Nada retornado.</div></td></tr>`}
      </tbody></table></div>`;
    const show = (title, r) => {
      const out = host.querySelector("#wd-out");
      if (!r.ok) return void (out.innerHTML = `<p class="notice"><b>${C.esc(title)} falhou:</b> ${C.esc(r.body.error || "erro")}</p>`);
      const rep = r.body.report || {};
      out.innerHTML = (rep.aviso ? `<p class="notice">${C.esc(rep.aviso)}</p>` : "") + (rep.weeks || []).map(w => `<h3 class="sub">Semana ${C.esc(w.from)} a ${C.esc(w.to)}${w.gravadas.length ? ` · <span class="badge st-pub">${w.gravadas.length} gravada(s) na planilha</span>` : ""}</h3>${weekTable(w)}${(w.itens[0] && w.itens[0].falhas || []).length ? `<p class="src">Campos que o Windsor recusou: ${C.esc(w.itens.flatMap(i => i.falhas).map(f => f.campo).filter((x, n, a) => a.indexOf(x) === n).join(", "))}.</p>` : ""}`).join("");
    };
    const busy = (b, on, txt) => { b.disabled = on; if (txt) b.textContent = txt; };
    fetch("/api/windsor", { headers: { "X-N7": "1" } }).then(r => r.ok ? r.json() : null).catch(() => null).then(st => {
      host.innerHTML = `${st ? `<div class="toolbar"><span class="badge ${st.configured ? "st-pub" : "p1"}">${st.configured ? "chave configurada" : "falta WINDSOR_API_KEY"}</span><span class="badge ${st.mapped ? "st-pub" : "p1"}">${st.mapped} de ${st.clients} clientes com conta Meta</span><span class="badge ${st.cron ? "st-pub" : ""}">${st.cron ? "sincroniza todo dia" : "agendamento diário: falta CRON_SECRET"}</span></div>` : `<p class="login-err">Não foi possível consultar.</p>`}
        <p class="src">O Windsor traz Instagram, Facebook e anúncios de cada cliente. Informe o ID da conta de cada cliente em <a href="#config/clientes">Clientes e serviços</a> (o botão abaixo lista os IDs). Alcance é a conferência mais importante: compare com o Meta na primeira vez.</p>
        <div class="toolbar"><button type="button" class="btn sm" id="wd-acc">Descobrir contas</button><button type="button" class="btn sm" id="wd-prev">Testar a última semana (sem gravar)</button><button type="button" class="btn sm primary" id="wd-sync">Sincronizar agora (2 semanas)</button></div>
        <div id="wd-out"></div>`;
      host.querySelector("#wd-acc").onclick = async e => {
        const b = e.target; busy(b, true, "Buscando…");
        const r = await fetch("/api/windsor?accounts=1", { headers: { "X-N7": "1" } }).then(async x => ({ ok: x.ok, body: await x.json().catch(() => ({})) })).catch(() => ({ ok: false, body: {} }));
        busy(b, false, "Descobrir contas");
        const out = host.querySelector("#wd-out");
        if (!r.ok) return void (out.innerHTML = `<p class="notice"><b>Falhou:</b> ${C.esc(r.body.error || "erro")}</p>`);
        out.innerHTML = Object.values(r.body.accounts).map(a => `<h3 class="sub">${C.esc(a.label)}</h3>${a.ok ? `<div class="table-wrap"><table><thead><tr><th>ID da conta (copie)</th><th>Nome</th></tr></thead><tbody>${a.list.map(x => `<tr><td><code>${C.esc(x.id)}</code></td><td>${C.esc(x.name)}</td></tr>`).join("") || `<tr><td colspan="2"><div class="empty">Nenhuma conta conectada neste canal no Windsor.</div></td></tr>`}</tbody></table></div>` : `<p class="notice">${C.esc(a.error)}</p>`}`).join("");
      };
      host.querySelector("#wd-prev").onclick = async e => { const b = e.target; busy(b, true, "Buscando…"); const r = await post("preview", { semanas: 1 }); busy(b, false, "Testar a última semana (sem gravar)"); show("A busca", r); };
      host.querySelector("#wd-sync").onclick = async e => { const b = e.target; busy(b, true, "Sincronizando…"); const r = await post("sync", { semanas: 2 }); busy(b, false, "Sincronizar agora (2 semanas)"); show("A sincronização", r); if (r.ok) C.toast("Semanas atualizadas na planilha. Abra a tela Semana para conferir."); };
    });
  }

  /* ---------- banco de dados: conferir e copiar entre a planilha e o Postgres ---------- */
  function dbPanel(v) {
    const host = v.querySelector("#src-db");
    const call = (path, body) => fetch("/api/banco" + path, Object.assign({ headers: { "Content-Type": "application/json", "X-N7": "1" } }, body ? { method: "POST", body: JSON.stringify(body) } : {})).then(async r => ({ ok: r.ok, body: await r.json().catch(() => ({})) })).catch(() => ({ ok: false, body: { error: "Sem conexão." } }));
    call("").then(st => {
      if (!st.ok) return void (host.innerHTML = `<p class="notice">${C.esc(st.body.error || "Não foi possível consultar o banco.")}</p>`);
      const s = st.body, both = s.sheets && s.pg;
      host.innerHTML = `<div class="toolbar"><span class="badge ${s.backend === "pg" ? "st-pub" : ""}">Em uso agora: ${s.backend === "pg" ? "Postgres" : s.backend === "sheets" ? "Planilha do Google" : "memória (desenvolvimento)"}</span><span class="badge ${s.sheets ? "st-pub" : "p1"}">planilha ${s.sheets ? "conectada" : "não conectada"}</span><span class="badge ${s.pg ? "st-pub" : "p1"}">${s.pg ? "Postgres conectado" : "falta DATABASE_URL"}</span></div>
        <p class="src">Para trocar a planilha pelo Postgres: 1) crie um banco Postgres (o mais simples é o Neon, em Storage na Vercel, que liga <code>DATABASE_URL</code> sozinho) ou cole a conexão de outro provedor como <code>DATABASE_URL</code> (Sensitive); 2) clique em <b>Copiar planilha para o Postgres</b> e depois em <b>Conferir</b> até todas as abas aparecerem iguais; 3) mude <code>DB_BACKEND</code> para <code>pg</code> na Vercel e faça um novo deploy. Para voltar, o inverso: <b>Copiar Postgres para a planilha</b> e <code>DB_BACKEND</code> de volta para <code>sheets</code>.</p>
        <div class="toolbar"><button type="button" class="btn sm" id="db-check"${both ? "" : " disabled"}>Conferir</button><button type="button" class="btn sm primary" id="db-up"${both ? "" : " disabled"}>Copiar planilha para o Postgres</button><button type="button" class="btn sm" id="db-down"${both ? "" : " disabled"}>Copiar Postgres para a planilha</button></div><div id="db-out"></div>`;
      const out = host.querySelector("#db-out"), rows = {};
      const draw = () => { out.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Aba</th><th class="num">Planilha</th><th class="num">Postgres</th><th></th></tr></thead><tbody>${s.tabs.map(t => { const r = rows[t]; return `<tr><td>${C.esc(t)}</td><td class="num">${r && r.sheets ? r.sheets.n : "—"}</td><td class="num">${r && r.pg ? r.pg.n : "—"}</td><td>${!r ? "" : r.erro ? `<span class="badge p0" title="${C.esc(r.erro)}">erro</span> <small class="src">${C.esc(r.erro).slice(0, 80)}</small>` : r.igual ? `<span class="badge st-pub">igual</span>` : `<span class="badge p1">diferente</span>`}</td></tr>`; }).join("")}</tbody></table></div>`; };
      const run = async (btn, label, fn) => { const t0 = btn.textContent; host.querySelectorAll("button").forEach(b => { b.disabled = true; }); for (const t of s.tabs) { btn.textContent = `${label} ${t}…`; rows[t] = await fn(t); draw(); } host.querySelectorAll("button").forEach(b => { b.disabled = !both; }); btn.textContent = t0; };
      host.querySelector("#db-check").onclick = e => run(e.target, "Conferindo", async t => { const r = await call("?tab=" + encodeURIComponent(t)); return r.ok ? r.body : { erro: r.body.error || "erro" }; });
      const copy = (de, msg) => e => { if (!confirm(msg)) return; run(e.target, "Copiando", async t => { const r = await call("", { action: "copiar", tab: t, de, confirmo: true }); if (!r.ok) return { erro: r.body.error || "erro" }; const k = r.body.conferencia; return { sheets: de === "sheets" ? { n: r.body.linhas } : k, pg: de === "pg" ? { n: r.body.linhas } : k, igual: r.body.igual }; }); };
      host.querySelector("#db-up").onclick = copy("sheets", "Copiar todas as abas da planilha para o Postgres? O que já estiver no Postgres será substituído.");
      host.querySelector("#db-down").onclick = copy("pg", "Copiar todas as abas do Postgres para a planilha? O que está na planilha será substituído.");
      draw();
    });
  }

  /* ---------- coleta automática (Extra Farma): o que chegou, quando, e se a venda da loja casa com o estoque ---------- */
  const dmx = iso => (iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) : "");
  const idadeTxt = iso => { const h = Math.round((Date.now() - Date.parse(iso)) / 3600000); return h < 1 ? "agora há pouco" : h < 48 ? `há ${h} hora${h === 1 ? "" : "s"}` : `há ${Math.round(h / 24)} dias`; };
  const pctTxt = p => (p == null ? "—" : Math.round(p * 100) + "%");
  /* r = resposta de /api/promo?acao=agente (ou null se não deu para ler); devolve texto e situação de cada fonte, sem HTML (testável) */
  function coletaLinhas(r) {
    if (!r) return { estoque: { txt: "não foi possível ler (sem acesso a esta loja ou sem rede)", st: "p1" }, venda: null, casamento: null };
    const est = !r.disponivel ? { txt: "nenhuma coleta recebida ainda", st: "p1" }
      : { txt: `${new Date(r.coletadoEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} (${idadeTxt(r.coletadoEm)}) · ${Number(r.linhas || 0).toLocaleString("pt-BR")} produtos${r.desatualizada ? " · mais velha que 36 horas: o Agente não propõe preço" : ""}`, st: r.desatualizada ? "p1" : "st-pub" };
    const lr = r.analise && r.analise.lojaReal;
    if (!r.disponivel || !lr || !lr.dias) return { estoque: est, venda: { txt: "nenhum dia fechado ainda (conta o fechamento das 22h)", st: "p1" }, casamento: null };
    const venda = { txt: `${lr.dias} dia(s) fechado(s), de ${dmx(lr.desde)} a ${dmx(lr.ate)} · confiança ${lr.confianca}`, st: lr.dias >= 7 ? "st-pub" : "p1" };
    const c = lr.casamento || {};
    const casamento = { txt: `${pctTxt(c.valorCasadoPct)} do valor vendido casou com o estoque (${c.porCodigo || 0} por código, ${c.porDescricao || 0} por descrição, ${c.naoCasou || 0} sem par)`,
      leitura: lr.usaLoja ? "vale: giro, cobertura, curva e ruptura já são os desta loja" : lr.ativo ? "casou, mas faltam dias: precisa de 7 dias fechados" : "abaixo de 60%: a análise segue com o giro da rede (veja Promoções > Agente, tabela \"Vendidos sem par\")", st: lr.usaLoja ? "st-pub" : "p1" };
    return { estoque: est, venda, casamento };
  }
  function coletaPanel(v) {
    const host = v.querySelector("#src-coleta"); if (!host) return;
    const lojas = ["M", "F"].map(k => ({ k, nome: ((C.clients ? C.clients() : []).find(c => c.key === k) || {}).name || k }));
    const badge = x => (x ? `<span class="badge ${x.st}">${C.esc(x.txt)}</span>` : "");
    const draw = rs => {
      host.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Loja</th><th>Estoque coletado</th><th>Venda diária fechada</th><th>Venda × estoque</th></tr></thead><tbody>${lojas.map((l, i) => { const x = coletaLinhas(rs[i]); return `<tr><td><b>${C.esc(l.nome)}</b></td><td>${badge(x.estoque)}</td><td>${x.venda ? badge(x.venda) : "—"}</td><td>${x.casamento ? `${C.esc(x.casamento.txt)}<div class="src">${C.esc(x.casamento.leitura)}</div>` : "—"}</td></tr>`; }).join("")}</tbody></table></div>
        <p class="src">Quem lê estas fontes: o Agente, a Visão geral, os Candidatos e o Resultado de Promoções; a Central de Inteligência (estoque parado, ruptura, margem, categorias); a página de cada farmácia; Semana, Relatórios e Painel (vendas por semana).</p>`;
    };
    host.innerHTML = '<p class="src">Consultando a coleta…</p>';
    Promise.all(lojas.map(l => fetch("/api/promo?acao=agente&loja=" + encodeURIComponent(l.k), { headers: { "X-N7": "1" } }).then(r => (r.ok ? r.json() : null)).catch(() => null))).then(draw);
    const b = v.querySelector("#src-coleta-rd"); if (b) b.onclick = () => coletaPanel(v);
  }
  function sourcesTab(v) {
    const body = v.querySelector("#cfg-body");
    const later = (name, what, need) => `<tr><td><b>${name}</b><div class="src">${what}</div></td><td><span class="badge">em breve</span></td><td>${need}</td></tr>`;
    body.innerHTML = `
      <div class="panel">${C.banner("cal", "Calendário · Central editorial", "lido direto da planilha, com cache de 5 minutos", `<button type="button" class="btn sm primary" id="src-read">Ler agora</button>`)}
        <div class="panel-body" id="src-cal"><p class="src">Lendo a planilha…</p></div></div>
      <div class="panel">${C.banner("layers", "Coleta automática · Extra Farma", "estoque e venda diária de cada farmácia, chegando sozinhos", `<button type="button" class="btn sm" id="src-coleta-rd">Atualizar</button>`)}
        <div class="panel-body" id="src-coleta"><p class="src">Consultando…</p></div></div>
      <div class="panel">${C.banner("chart", "Meta · Windsor.ai", "Instagram, Facebook e anúncios de todos os clientes")}
        <div class="panel-body" id="src-windsor"><p class="src">Consultando…</p></div></div>
      <div class="panel">${C.banner("shield", "Banco de dados", "planilha do Google ou Postgres")}
        <div class="panel-body" id="src-db"><p class="src">Consultando…</p></div></div>
      <div class="panel">${C.banner("list", "Outras fontes", "o que ainda será ligado")}
        <div class="table-wrap"><table><thead><tr><th>Fonte</th><th>Situação</th><th>O que precisa</th></tr></thead><tbody>
          ${later("Segunda-feira automática", "monta a semana, avisa o que falta e gera o PowerPoint", "as duas fontes acima")}
        </tbody></table></div></div>`;
    coletaPanel(v);
    windsorPanel(v);
    dbPanel(v);
    const draw = (r, plan) => {
      const el = $("#src-cal", v); if (!el) return;
      if (!r) return void (el.innerHTML = `<p class="login-err">Não foi possível consultar. Tente de novo.</p>`);
      const live = r.source === "central";
      el.innerHTML = `<div class="toolbar"><span class="badge ${live ? "st-pub" : "p1"}">${live ? "ao vivo" : "usando a cópia de 18/11"}</span><span class="src">${r.at ? "consultado em " + C.esc(fmtAt(r.at)) : ""}</span></div>
        ${live ? `<div class="kpis k3"><div class="kpi"><small>Pautas lidas da Central</small><strong>${r.rows}</strong><em>${plan} no calendário do site</em></div><div class="kpi"><small>Novas em relação à cópia</small><strong>${r.added}</strong><em>${r.removed ? r.removed + " saíram da planilha" : "nenhuma saiu"}</em></div><div class="kpi"><small>Linhas puladas</small><strong>${r.skipped}</strong><em>${r.skipped ? "veja abaixo" : "tudo importado"}</em></div></div>` : `<p class="notice">${r.error ? "<b>A Central não pôde ser lida:</b> " + C.esc(r.error) : "<b>Leitura ao vivo desligada:</b> " + C.esc(r.reason || "sem motivo informado")}. O calendário continua funcionando com a cópia embutida.</p>`}
        ${live && r.kept ? `<p class="notice">A planilha trouxe poucas pautas (${r.rows}); por segurança o site manteve ${r.kept} da cópia antiga.</p>` : ""}
        ${r.skippedList && r.skippedList.length ? `<table><thead><tr><th>Linha</th><th>Código</th><th>Motivo</th></tr></thead><tbody>${r.skippedList.map(s => `<tr><td class="num">${s.line}</td><td>${C.esc(s.code || "—")}</td><td>${C.esc(s.why)}</td></tr>`).join("")}</tbody></table>` : ""}
        <p class="src">Aba lida: PRODUÇÃO CENTRAL. Quem mexe no status ou na data aqui no site continua valendo por cima do que está na planilha.</p>`;
    };
    const load = async fresh => {
      const b = $("#src-read", v); if (b) { b.disabled = true; b.textContent = "Lendo…"; }
      const r = await fetch("/api/central" + (fresh ? "?refresh=1" : ""), { headers: { "X-N7": "1" } }).then(x => x.ok ? x.json() : null).catch(() => null);
      draw(r && r.report, r && r.plan); if (b) { b.disabled = false; b.textContent = "Ler agora"; }
    };
    $("#src-read", v).onclick = () => load(true);
    load(false);
  }

  function render(view, sub, ctx) {
    C = ctx;
    const tab = ["clientes", "fontes", "notificacoes"].includes(sub) ? sub : "usuarios";
    view.dataset.sub = tab;
    if (ui.edit && ((ui.edit.kind === "client") !== (tab === "clientes"))) ui.edit = null;
    view.innerHTML = `
      <div class="page-head"><div><div class="eyebrow">Sistema · só administradores</div><h1>Configurações</h1>
        <p>Cadastre os clientes com os serviços que a Nova7 presta a cada um (o painel muda conforme o serviço) e dê acesso à equipe e aos usuários dos clientes.</p></div></div>
      <nav class="subtabs in-side" aria-label="Configurações"><a href="#config/usuarios" ${tab === "usuarios" ? 'aria-current="page"' : ""}>Usuários</a><a href="#config/clientes" ${tab === "clientes" ? 'aria-current="page"' : ""}>Clientes e serviços</a><a href="#config/fontes" ${tab === "fontes" ? 'aria-current="page"' : ""}>Fontes de dados</a><a href="#config/notificacoes" ${tab === "notificacoes" ? 'aria-current="page"' : ""}>Notificações</a></nav>
      <div id="cfg-body" class="view" style="gap:16px"></div>`;
    if (tab === "clientes") clientsTab(view); else if (tab === "fontes") sourcesTab(view); else if (tab === "notificacoes") { const host = view.querySelector("#cfg-body"); if (root.N7Notificacoes) root.N7Notificacoes.montar(host, C); else host.innerHTML = '<p class="notice">A tela de notificações não carregou. Recarregue a página.</p>'; } else usersTab(view);
  }

  root.N7Settings = { render, _slug: slug, _newKey: newKey, _coletaLinhas: coletaLinhas };
})(typeof window !== "undefined" ? window : globalThis);
