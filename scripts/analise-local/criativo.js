/* Agente Criativo (roda no computador da agência): produz RASCUNHOS de legenda, roteiro e arte para as pautas que ainda não têm material,
   seguindo as referências do cliente (perfis da V4, estilo), as legendas recentes que já funcionaram e o planejamento do calendário.
   ChatGPT (API da OpenAI) escreve o texto e, se ligado, gera a arte; o Canva recebe o design para a equipe finalizar.
   NUNCA publica: o rascunho entra no site como "Em produção" e passa pela aprovação interna e do cliente.
   As chaves ficam só em %USERPROFILE%\.nova7\agente.json (campos openai e canva), nunca no site nem no repositório. */
const fs = require('fs'), path = require('path'), os = require('os');
const MARCA = require('./marca'), ARTE = require('./arte'), IG = require('./instagram'), BIB = require('./biblioteca'), PADRAO = require('./padrao'), BANCO = require('./banco-produtos'), BASE = require('./base');

const OPENAI = () => String(process.env.N7_OPENAI_URL || 'https://api.openai.com').replace(/\/$/, '');
const CANVA = () => String(process.env.N7_CANVA_URL || 'https://api.canva.com').replace(/\/$/, '');
const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

/* ChatGPT pelo Chrome (sem API): em agente.json  "chatgpt": { "modo": "extensao" }.  O agente escreve o pedido na ponte local e a extensão
   "Nova7 ↔ ChatGPT" (no Chrome já logado) conversa no chatgpt.com e devolve a resposta. Sem chave, sem cobrança por uso. */
function config(cfgArq) {
  const o = (cfgArq && cfgArq.openai) || {}, c = (cfgArq && cfgArq.canva) || {}, w = (cfgArq && cfgArq.chatgpt) || {}, extensao = w.modo === 'extensao';
  return { ligado: extensao || !!o.apiKey, modo: extensao ? 'extensao' : 'api', apiKey: o.apiKey || '', modeloTexto: extensao ? 'ChatGPT (Chrome)' : (o.modeloTexto || 'gpt-4.1'), modeloImagem: o.modeloImagem || 'gpt-image-1', imagens: !extensao && o.imagens === true, canvaToken: c.accessToken || '', maxPorRodada: Number(o.maxPorRodada || w.maxPorRodada) || 3, maxPorDia: Number(o.maxPorDia || w.maxPorDia) || 12, maxImagensPorDia: Number(o.maxImagensPorDia) || 6, porta: Number(w.porta) || 0, abrirChrome: w.abrirChrome !== false, instagram: w.instagram !== false, artes: w.artes === 'modelo' ? 'modelo' : 'ia', artesPorDia: Number(w.artesPorDia) || 40 };
}

/* regras que nenhum rascunho pode furar: viram alerta para a revisão humana (a IA erra) */
const PROIBIDO = [[/garantid[oa]s?|garantimos/i, 'promete garantia'], [/100% de (?:resultado|efic[áa]cia|sucesso)/i, 'promete 100% de resultado'], [/sem risco|risco zero/i, 'diz que não há risco'], [/milagr/i, 'usa "milagre"'], [/\bcura\b|curamos|cura de/i, 'promete cura'], [/melhor (?:pre[çc]o|farm[áa]cia|contador) do (?:mundo|brasil|estado)/i, 'superlativo sem prova']];
function conformidade(r, item) {
  const texto = [r.legenda, ...(r.slides || []), ...(r.roteiro || [])].join('\n'), out = [];
  PROIBIDO.forEach(([re, msg]) => { if (re.test(texto)) out.push(`Revisar: o texto ${msg}.`); });
  if (/sa[úu]de|farm/i.test(item.setor || '') && /\bremedio|medicamento\b/i.test(texto) && /\b\d+\s*%\s*(?:off|de desconto)/i.test(texto)) out.push('Revisar: desconto em medicamento exige conferir o preço e a regra da farmácia antes de publicar.');
  if (/cont[aá]bil|contabilidade/i.test(item.setor || '') && /\beconomi[sz]e|reduza (?:seus )?impostos\b/i.test(texto)) out.push('Revisar: contabilidade não pode prometer economia de imposto (norma do CFC).');
  if (!r.legenda) out.push('O modelo não devolveu legenda.');
  return out;
}

async function chamarJson(url, token, corpo) {
  const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(120000) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* sem JSON */ }
  if (!r.ok) throw new Error(`${url.replace(/^https?:\/\/[^/]+/, '')} respondeu ${r.status}${j && j.error ? ': ' + String(j.error.message || j.error).slice(0, 140) : ''}`);
  return j;
}

function prompt(item) {
  const ref = item.referencias || {}, kit = MARCA.resumoParaIA(item.kit || {});
  const sistema = `Você é redator de uma agência de marketing brasileira. Escreva em português do Brasil, no tom da marca, sem inventar fatos, preços, prazos ou resultados. Nunca misture assuntos: post do clube de benefícios (Farma Club/Minas Club) fala só do clube; post normal da farmácia não fala do clube. Nunca prometa resultado, cura, economia ou garantia. Se faltar informação, escreva de forma genérica e diga isso em "alertas". A ARTE é montada por designer a partir do seu texto (logo, cores e fotos da empresa): por isso escreva títulos curtos e diretos, sem emojis no título, sem clichês de IA ("descubra", "mergulhe", "no mundo de hoje", "desbloqueie") e sem pedir imagem de robô, cérebro, neon, brilho ou pessoas perfeitas. Responda SOMENTE com um JSON: {"legenda": string (até 1800 caracteres, sem hashtags), "arte": {"tag": string (até 3 palavras, ex.: o tema), "titulo": string (até 60 caracteres, a ideia do post), "subtitulo": string (até 90 caracteres, opcional), "cta": string (até 40 caracteres, só se for carrossel), "slides": [{"titulo": string (até 50 caracteres), "texto": string (até 150 caracteres)}] (só se for carrossel, de 3 a 7 slides)}, "roteiro": string[] (se for Reels, cenas curtas), "briefArte": string (a CENA da arte: elementos, objetos e clima visual que combinam com o assunto; sem texto na imagem), "linha": "club" | "farmacia" ("club" SÓ quando o assunto do post É o clube de benefícios da empresa: cadastro, pontos, sorteios, vantagens do Farma Club/Minas Club; todo o resto é "farmacia"), "tipoPeca": "promocional" | "educativo" | "institucional" | "aviso" | "sorteio" | "produto" (o que melhor descreve este post), "produtos": string[] (até 3 nomes de produtos reais da categoria que combinam com o post, ex.: "protetor solar", "creatina"; vazio se não fizer sentido), "hashtags": string[] (até 8), "alertas": string[] (no máximo 3, curtos: só risco REAL de publicação, como promessa, dado a confirmar ou regra; NUNCA comente o processo, anexos, JSON, imagens ou ferramentas)}.`;
  const usuario = { cliente: item.cliente, setor: item.setor, perfil: item.perfil, identidade: kit, pauta: { codigo: item.codigo, titulo: item.titulo, formato: item.formato, data: item.data },
    referencias: { perfisV4: ref.v4 || [], estilo: ref.estilo || '', evitar: ref.evitar || '', exemplosDeLegenda: ref.exemplos || [] }, legendasRecentesDoCliente: item.legendasRecentes || [], instagramDoCliente: item.instagram || undefined, regrasDaAgencia: item.regras || undefined, sequenciaDaSemana: (item.sequencia || []).slice(0, 10) };
  const msgs = [{ role: 'system', content: sistema }, { role: 'user', content: 'Crie o rascunho desta pauta seguindo as referências (inspire-se no estilo, nunca copie textos de terceiros). Respeite a "sequenciaDaSemana" (pautas vizinhas, incluindo stories e Reels): dê continuidade à narrativa, não repita o assunto das vizinhas e escreva os slides como um roteiro com começo, meio e fim. Cumpra TODAS as "regrasDaAgencia" (são da equipe e valem mais que o seu gosto). Se houver "instagramDoCliente", mantenha o tom e o jeito do que o cliente já posta e não repita os assuntos das últimas legendas:\n' + JSON.stringify(usuario) }];
  if (item.ajuste && item.anterior) msgs.push({ role: 'assistant', content: JSON.stringify(item.anterior) }, { role: 'user', content: 'Ajuste o rascunho acima conforme este pedido da equipe e devolva o JSON completo de novo: ' + String(item.ajuste).slice(0, 600) });
  return msgs;
}

/* o mesmo pedido em uma mensagem só (o chat não tem papéis de sistema/assistente): vai colado no chatgpt.com */
function promptWeb(item) {
  const m = prompt(item); let t = m[0].content + '\n\n' + m[1].content;
  if (m[3]) t += '\n\nSeu rascunho anterior:\n' + m[2].content + '\n\n' + m[3].content;
  return t + '\n\nResponda SOMENTE com o JSON pedido: um único objeto, sem explicação antes ou depois.';
}

/* tira o JSON de uma resposta de chat: aceita bloco de código, texto em volta e quebra de linha dentro de texto */
function extrairJson(resposta) {
  const cands = [].concat(resposta && resposta.blocos || [], resposta && resposta.texto || (typeof resposta === 'string' ? resposta : ''));
  for (const bruto of cands) {
    const limpo = String(bruto).replace(/^\s*json\s*\n/i, '').replace(/```(?:json)?/gi, '').trim(), a = limpo.indexOf('{'), z = limpo.lastIndexOf('}');
    if (a < 0 || z <= a) continue; const corte = limpo.slice(a, z + 1);
    for (const t of [corte, corte.replace(/\r?\n/g, ' ')]) { try { const o = JSON.parse(t); if (o && typeof o === 'object') return o; } catch (e) { /* tenta o próximo */ } }
  }
  throw new Error('O ChatGPT não devolveu um JSON válido.');
}

async function gerarTexto(item, c) {
  let r;
  if (c.modo === 'extensao') {
    if (!c.ponte) throw new Error('A ponte com a extensão do Chrome não está ligada.');
    r = extrairJson(await c.ponte.pedir(promptWeb(item)));
  } else {
    const j = await chamarJson(OPENAI() + '/v1/chat/completions', c.apiKey, { model: c.modeloTexto, messages: prompt(item), response_format: { type: 'json_object' }, temperature: 0.7 });
    const bruto = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content; try { r = JSON.parse(bruto); } catch (e) { throw new Error('O modelo não devolveu um JSON válido.'); }
  }
  return normalizar(r);
}

/* alertas do ChatGPT de texto: no máximo 3, curtos, sem comentário sobre o processo (anexos, JSON, imagens, "não foram anexadas"...) */
const COMENTARIO_DE_PROCESSO = /anexad|json|briefing|imagens? final|ferrament|n[ãa]o foram (fornecid|anex)|dire[çc][ãa]o (de arte|visual)|refer[êe]ncias visuais/i;
function alertasUteis(l) { return [].concat(l || []).map(x => String(x).replace(/\s+/g, ' ').trim()).filter(x => x.length > 8 && !COMENTARIO_DE_PROCESSO.test(x)).map(x => x.slice(0, 160)).slice(0, 3); }
function normalizar(r) {
  const arte = r.arte && typeof r.arte === 'object' ? r.arte : {}, cut = (v, n) => String(v ?? '').trim().slice(0, n);
  const slidesArte = (Array.isArray(arte.slides) ? arte.slides : []).slice(0, 8).map(x => ({ titulo: cut(x && x.titulo, 60), texto: cut(x && x.texto, 180) })).filter(x => x.titulo);
  const slidesTxt = slidesArte.length ? slidesArte.map(x => (x.texto ? x.titulo + ': ' + x.texto : x.titulo)) : [].concat(r.slides || []).map(String);
  return { legenda: String(r.legenda || '').slice(0, 2200), arte: { tag: cut(arte.tag, 30), titulo: cut(arte.titulo, 70), subtitulo: cut(arte.subtitulo, 100), cta: cut(arte.cta, 45), slides: slidesArte }, slides: slidesTxt, roteiro: [].concat(r.roteiro || []).map(String), briefArte: String(r.briefArte || ''), linha: /club/i.test(String(r.linha || '')) ? 'club' : 'farmacia', tipoPeca: cut(r.tipoPeca, 20).toLowerCase(), produtos: [].concat(r.produtos || []).map(x => cut(x, 60)).filter(Boolean).slice(0, 3), hashtags: [].concat(r.hashtags || []).map(String), alertas: alertasUteis(r.alertas) };
}

/* foto de apoio por IA: só quando a empresa não tem fotos reais e o recurso está ligado. Pedido para parecer foto de verdade, sem rosto, mão, texto ou logo */
async function gerarFotoApoio(item, brief, c, pasta) {
  const prompt = `Fotografia documental real, luz natural, câmera 35mm, leve imperfeição de cena do dia a dia, sem retoque exagerado. Cena: ${brief}. Sem pessoas em primeiro plano, sem rostos, sem mãos, sem texto, sem logotipos, sem neon, sem brilho artificial, sem degradê, sem aspecto de ilustração ou render 3D.`.slice(0, 3000);
  const j = await chamarJson(OPENAI() + '/v1/images/generations', c.apiKey, { model: c.modeloImagem, prompt, size: '1536x1024', quality: 'high', n: 1 });
  const b64 = j && j.data && j.data[0] && j.data[0].b64_json; if (!b64) throw new Error('A OpenAI não devolveu imagem.');
  fs.mkdirSync(pasta, { recursive: true }); const arq = path.join(pasta, 'foto-apoio-ia.png'); fs.writeFileSync(arq, Buffer.from(b64, 'base64')); return arq;
}

async function criarNoCanva(item, c) {
  const j = await chamarJson(CANVA() + '/rest/v1/designs', c.canvaToken, { design_type: { type: 'preset', name: 'instagram_post' }, title: `${item.codigo} — ${item.titulo}`.slice(0, 250) });
  return (j && j.design && j.design.urls && j.design.urls.edit_url) || '';
}

/* LINHA da peça (não misturar assuntos): empresas com clube de benefícios separam "club" de "farmacia"; as demais ficam "geral".
   É clube quando o título da pauta ou da arte fala do clube, ou quando o texto do ChatGPT disse linha "club". */
function decidirLinha(item, r, kit) {
  if (!kit.clube) return 'geral';
  const nomeClube = new RegExp('club', 'i');
  if (nomeClube.test([item.titulo, r.arte && r.arte.titulo, r.arte && r.arte.tag].join(' ')) || r.linha === 'club') return 'club';
  return 'farmacia';
}

/* ---------- arte gerada pelo ChatGPT (imagem 3D profissional, no estilo das referências da empresa) ---------- */
const mimeDe = f => /\.png$/i.test(f) ? 'image/png' : /\.webp$/i.test(f) ? 'image/webp' : 'image/jpeg';
const anexoDe = f => ({ nome: path.basename(f).slice(0, 60), mime: mimeDe(f), b64: fs.readFileSync(f).toString('base64') });
const palavras = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]{4,}/g) || [];
const TAM_MAX_ANEXO = 4.5e6;

/* fotos de produtos reais cujo nome de arquivo combina com o assunto (ex.: creatina-max-titanium.png para um post de creatina) */
/* fotos reais do banco de produtos da agência (só para farmácias) para os produtos que o texto sugeriu */
function produtosDoBanco(kit, r, item) {
  if (!/farm|saude|saúde/i.test((item.setor || '') + ' ' + (kit.key || '')) || !(r.produtos || []).length) return [];
  return BANCO.buscar(r.produtos, { max: 3 });
}
function produtosParaArte(kit, r, item) {
  if (!kit.produtos || !kit.produtos.length) return [];
  const alvo = new Set(palavras([].concat(r.produtos || [], item.titulo, r.arte && r.arte.titulo, r.legenda).join(' ')));
  return kit.produtos.map(f => ({ f, nota: palavras(path.basename(f, path.extname(f))).filter(p => alvo.has(p)).length })).filter(x => x.nota > 0 && fs.statSync(x.f).size <= TAM_MAX_ANEXO).sort((a, b) => b.nota - a.nota).slice(0, 3).map(x => x.f);
}
/* referências de estilo: 2 por rascunho, variando entre as da empresa */
function referenciasParaArte(kit, hash) {
  const ok = (kit.referencias || []).filter(f => fs.statSync(f).size <= TAM_MAX_ANEXO); if (!ok.length) return [];
  const a = ok[hash % ok.length], b = ok.length > 1 ? ok[(hash + 1 + Math.floor(ok.length / 2)) % ok.length] : null; return [a, b && b !== a ? b : null].filter(Boolean);
}
const linhasDoSlide = s => {
  if (s.tipo === 'capa') return [s.tag && `Etiqueta pequena: "${s.tag}"`, `Título principal (o maior texto da arte): "${s.titulo}"`, s.subtitulo && `Subtítulo: "${s.subtitulo}"`].filter(Boolean);
  if (s.tipo === 'fechamento') return [`Chamada final (botão ou faixa de destaque): "${s.titulo}"`];
  return [`Título: "${s.titulo}"`, s.texto && `Texto de apoio: "${s.texto}"`].filter(Boolean);
};
/* 2026-11-28 (v2): a "conferência" que BLOQUEAVA e mandava refazer a arte saiu de vez (reprovava arte boa, gastava imagens e minutos).
   No lugar entra uma ANÁLISE só de aviso, feita UMA vez no fim, com todas as artes na mesma mensagem (1 pergunta, ~1 min). Ela nunca reprova nem refaz nada:
   o que achar vira alerta ("possível ajuste") e a equipe decide no site com "Pedir ajuste". Também avisa quando dois slides ficaram com layout parecido. */
const ANALISE_FINAL = true;
const ELOGIO = /\b(corret[oa]s?|leg[ií]ve(l|is)|reconhec[ií]ve(l|is)|sem distor[cç][õo]es?( graves?)?|sem erros?|adequad[oa]s?|nenhum (erro|problema)|est[aá] (ok|bom|boa|certo)|conforme (o )?esperado)\b/i;
const IGNORAR_ANALISE = [/margem de seguran/i, /r[óo]tulos?.*(diferen|tipogr|propor)/i, /embalagens?.*(diferen|original)/i, /diferen[çc]as?.*(tipogr|r[óo]tulo|propor|embalagem)/i, /brilho|acabamento|volum[ée]tric/i, /propor[çc][ãa]o.*(logo|arquivo|oficial)/i, /marcas?.*(embalagem|terceiros|leg[íi]ve)/i, /terceiros.*embalagem/i];
function pedidoDeAnalise(kit, plano, linha, formato, artes) {
  const regras = kit.dir ? BASE.regrasAtivas(kit.dir, linha) : [], logoDe = linha === 'club' ? `o logotipo do ${kit.clube}` : `o logotipo da ${kit.nome}`;
  const esperado = plano.map((s, i) => `Imagem ${i + 1}: ${linhasDoSlide(s).join(' | ')}`).join('\n');
  return `Estas são as ${artes} artes, NA ORDEM, de um carrossel de Instagram da ${kit.nome} (formato ${formato}). Faça uma ANÁLISE RÁPIDA, só para avisar a equipe: nada será refeito por causa dela.
Responda SOMENTE com um JSON: {"imagens":[{"n":1,"erros":[],"ressalvas":[]}],"repeticao":[]}, com um item por imagem.
"erros": APENAS estes casos, de forma curta e específica (ex.: 'a palavra "propaganda" está escrita "propagnda"'): (a) falta algum dos textos esperados, há letra trocada, palavra cortada ou escrita errada, ou texto extra inventado; (b) não aparece ${logoDe} ou aparece o de outra marca; (c) rosto ou mão deformado, objetos fundidos ou texto ilegível; ${regras.length ? '(d) descumpre uma regra da agência: ' + regras.join('; ') + '.' : '(d) não há regras extras.'}
NÃO é erro: margem de segurança, marca ou nome na embalagem de um produto, diferença de rótulo, brilho, proporção do logotipo, gosto de composição ou de cor. NÃO elogie nem confirme o que está certo: se não há erro, "erros": [].
"ressalvas": no máximo 1 por imagem, só se algo realmente atrapalha a leitura no celular; senão [].
"repeticao": lista com os números das imagens que ficaram com o LAYOUT praticamente igual (ex.: ["3 e 5"]); se todas são diferentes entre si, [].
TEXTOS ESPERADOS:
${esperado}`;
}

/* 2026-11-28: a capa não pode parecer com as outras capas da marca (é a que mais chama atenção) e os slides são mais LIMPOS, mas cada um diferente (outro tipo de letra, outra imagem).
   A capa sorteia (por código da pauta) um CONCEITO que não foi usado nas últimas capas da marca; cada slide sorteia um ESTILO diferente do slide anterior. Sempre dentro da paleta e do logotipo da marca. */
const CAPA_CONCEITOS = [
  { id: 'tipografica', texto: 'capa TIPOGRÁFICA: o título gigante em várias linhas ocupa quase toda a arte, com UMA palavra em destaque (outra fonte, outra cor ou em moldura); poucos elementos, contraste altíssimo' },
  { id: 'produto-heroi', texto: 'capa com o PRODUTO/OBJETO-HERÓI enorme no centro, quase saindo da arte, com sombra e luz dramáticas; título curto cruzando por trás ou por cima dele' },
  { id: 'numero-gigante', texto: 'capa com um NÚMERO ou símbolo GIGANTE (3D) como elemento principal e o título menor ao redor; ritmo de cartaz' },
  { id: 'dividida', texto: 'capa DIVIDIDA em duas metades de cores/ideias opostas (antes e depois, mito e verdade, certo e errado), com o título cruzando a divisão' },
  { id: 'cena-realista', texto: 'capa com CENA REALISTA em foto de estúdio (pessoa, mãos ou objeto do cotidiano) e o título em letras grandes sobre a imagem, com faixa de cor da marca' },
  { id: 'ilustracao', texto: 'capa ILUSTRADA: ilustração vetorial/3D lúdica e original ocupando a arte, com o título em letras arredondadas e divertidas' },
  { id: 'editorial', texto: 'capa EDITORIAL de revista: foto ou objeto recortado sobreposto a formas geométricas, título em fonte serifada elegante com subtítulo pequeno, grade assimétrica' },
  { id: 'pergunta', texto: 'capa em forma de PERGUNTA/PROVOCAÇÃO: balão ou etiqueta grande com a pergunta, elementos 3D flutuando ao redor e uma seta ou detalhe que convida a deslizar' },
  { id: 'cartaz', texto: 'capa em estilo CARTAZ ousado: tipografia condensada em caixa alta, faixas diagonais, formas fortes e um único elemento visual de impacto' },
  { id: 'close', texto: 'capa em CLOSE: um detalhe do produto ou do tema muito ampliado (textura, gota, embalagem em macro) como fundo, com o título limpo e grande por cima' },
];
/* v2 (2026-11-28): cada slide recebe uma FICHA com 4 escolhas independentes (layout, fundo, letra, imagem), sorteadas por código da pauta:
   o layout nunca repete no carrossel; fundo e imagem nunca repetem em seguida; a letra não repete nos dois slides anteriores. Antes era um estilo único por slide e o ChatGPT acabava voltando ao mesmo desenho. */
const SLIDE_LAYOUTS = [
  { id: 'centrado', texto: 'texto grande CENTRALIZADO com muito espaço em branco ao redor e um único ícone pequeno; logotipo discreto no rodapé' },
  { id: 'colunas', texto: 'imagem grande de um lado e o texto numa COLUNA estreita do outro (grade assimétrica); logotipo no canto superior' },
  { id: 'cartao', texto: 'texto dentro de um CARTÃO arredondado grande sobre fundo de cor chapada; logotipo centralizado no topo' },
  { id: 'numero', texto: 'um NÚMERO ou dado GIGANTE como protagonista e a explicação pequena logo abaixo; logotipo no canto inferior' },
  { id: 'pergunta-resposta', texto: 'PERGUNTA em letra fina no alto e RESPOSTA em negrito de outra cor embaixo, em duas camadas bem separadas; logotipo no rodapé' },
  { id: 'lista-icones', texto: 'lista curta de 3 itens, cada um com um ÍCONE simples alinhado à esquerda; logotipo no canto superior' },
  { id: 'faixa', texto: 'uma FAIXA diagonal ou horizontal de cor carregando o título, com um objeto saindo da faixa; logotipo no topo' },
  { id: 'tela-cheia', texto: 'foto ou cena em TELA CHEIA com o texto sobre uma faixa translúcida; logotipo em tamanho pequeno no canto' },
];
const SLIDE_FUNDOS = [
  { id: 'claro', texto: 'fundo claro liso (branco ou off-white)' },
  { id: 'cor-principal', texto: 'fundo chapado na cor principal da marca' },
  { id: 'degrade', texto: 'fundo em degradê suave com as cores da marca' },
  { id: 'escuro', texto: 'fundo escuro e profundo da paleta, com contraste alto' },
  { id: 'destaque-suave', texto: 'fundo na cor de destaque da marca, bem suave' },
  { id: 'padrao', texto: 'fundo claro com um padrão ou textura sutil da marca' },
];
const SLIDE_LETRAS = [
  { id: 'serifada', texto: 'fonte SERIFADA elegante' },
  { id: 'condensada', texto: 'letras CONDENSADAS em caixa alta' },
  { id: 'manuscrita', texto: 'palavra-chave em letra MANUSCRITA (script) e o resto sem serifa' },
  { id: 'arredondada', texto: 'sem serifa ARREDONDADA e amigável' },
  { id: 'pesada', texto: 'negrito extra pesado de impacto' },
  { id: 'fina', texto: 'fonte FINA e leve com UMA palavra em negrito' },
];
const SLIDE_IMAGENS = [
  { id: 'objeto-3d', texto: 'objeto ou produto 3D recortado' },
  { id: 'icone', texto: 'um ícone grande e simples' },
  { id: 'ilustracao', texto: 'ilustração vetorial lúdica' },
  { id: 'foto', texto: 'foto realista de pessoa ou de uma cena do cotidiano' },
  { id: 'geometrico', texto: 'formas geométricas abstratas nas cores da marca' },
  { id: 'infografico', texto: 'elemento de infográfico (seta, gráfico simples ou selo)' },
];
const hashDe = t => [...String(t || '')].reduce((a, ch) => a + ch.charCodeAt(0), 0);
/* primeiro item (a partir de uma posição sorteada) que passa no teste; se nenhum passa, o da posição sorteada */
const sortearDe = (lista, semente, serve) => { for (let k = 0; k < lista.length; k++) { const x = lista[(semente + k) % lista.length]; if (serve(x)) return x; } return lista[semente % lista.length]; };
function escolherVariacao(item, n, recentes = []) {
  const h = hashDe(item.codigo || item.titulo), livres = CAPA_CONCEITOS.filter(c => !recentes.includes(c.id)), pool = livres.length ? livres : CAPA_CONCEITOS, fichas = [];
  for (let k = 1; k < n; k++) {
    const a = fichas[fichas.length - 1], b = fichas[fichas.length - 2];
    const layout = sortearDe(SLIDE_LAYOUTS, h + k * 3, x => !fichas.some(f => f.layout.id === x.id)), fundo = sortearDe(SLIDE_FUNDOS, h + k * 5, x => !a || a.fundo.id !== x.id);
    const letra = sortearDe(SLIDE_LETRAS, h + k * 7, x => (!a || a.letra.id !== x.id) && (!b || b.letra.id !== x.id)), imagem = sortearDe(SLIDE_IMAGENS, h + k * 11, x => !a || a.imagem.id !== x.id);
    fichas.push({ layout, fundo, letra, imagem });
  }
  const slides = fichas.map(f => `LAYOUT: ${f.layout.texto}. FUNDO: ${f.fundo.texto}. LETRA: ${f.letra.texto}. IMAGEM DE APOIO: ${f.imagem.texto}`);
  return { capa: pool[h % pool.length], slides, fichas };
}

/* uma mensagem por imagem, todas na mesma conversa para manter o estilo. Só a primeira leva os anexos */
function mensagensDeArte(item, r, kit, plano, vertical, anexos, nomesAnexos, produtos, handle, linha = 'geral', variacao = null) {
  variacao = variacao || escolherVariacao(item, plano.length);
  const estiloLinha = linha === 'club' ? (kit.estiloArteClub || kit.estiloArte) : kit.estiloArte, receitaLinha = PADRAO.receitaDe(linha === 'club' ? kit.padraoClub : kit.padrao, r.tipoPeca);
  const regrasTxt = kit.dir ? BASE.blocoDeRegras(kit.dir, linha) : '';
  const regraLinha = linha === 'club' ? `LINHA: CLUBE DE BENEFÍCIOS (${kit.clube}). Esta peça é SÓ sobre o ${kit.clube}: use o logotipo e a identidade do ${kit.clube} (anexos) e o padrão visual do clube. NÃO misture com promoções, ofertas ou artes normais da farmácia.` : linha === 'farmacia' ? `LINHA: ARTE NORMAL DA FARMÁCIA. Use o logotipo da ${kit.nome} (primeiro anexo) e o padrão visual da farmácia. NÃO use logotipo, emblema, coroa, cores nem elementos do ${kit.clube || 'clube de benefícios'} nesta peça e não cite o clube.` : '';
  const formato = vertical ? '9:16 (vertical, Reels/Story)' : '4:5 (vertical, feed do Instagram)', n = plano.length;
  const cores = `${kit.cores.primaria} (principal), ${kit.cores.secundaria} (secundária), ${kit.cores.destaque} (destaque)`;
  const nome = n > 1 ? (/stor(y|ies)/i.test(item.formato || '') && !/reels/i.test(item.formato || '') ? 'sequência de stories' : 'carrossel') : (vertical ? 'capa de Reels' : 'post');
  const papel = t => t === 'capa' ? 'CAPA (gancho)' : t === 'fechamento' ? 'FECHAMENTO (chamada para ação)' : 'SLIDE';
  const roteiroTxt = plano.map((x, k) => `${k + 1}) ${papel(x.tipo)}: ${[x.titulo, x.texto || x.subtitulo].filter(Boolean).join(' — ')}`).join('\n');
  /* 2026-11-28: depois da capa, cada mensagem leva só o que FALTA fazer (o que já foi feito sai da lista), como a equipe faz à mão: prompt mais curto, ChatGPT mais rápido e sem repetir o que já está pronto */
  const roteiroRestante = i => `O QUE FALTA FAZER DO ${nome.toUpperCase()} (o que já está pronto saiu da lista; a imagem de agora é o primeiro item, e a ordem e a narrativa importam):\n${plano.slice(i).map((x, k) => `${i + k + 1}) ${papel(x.tipo)}: ${[x.titulo, x.texto || x.subtitulo].filter(Boolean).join(' — ')}`).join('\n')}\n`;
  const roteiroBloco = n > 1 ? `ROTEIRO COMPLETO DO ${nome.toUpperCase()} (a ordem e a narrativa importam; cada imagem é um passo e leva só o texto do seu passo):\n${roteiroTxt}\n` : '';
  const cenasVideo = (r.roteiro || []).length && /reels/i.test(item.formato || '') ? `ROTEIRO DO VÍDEO (a capa antecipa a primeira cena):\n${r.roteiro.slice(0, 6).map((x, k) => (k + 1) + ') ' + x).join('\n')}\n` : '';
  const sequenciaBloco = (item.sequencia || []).length ? `SEQUÊNCIA DA SEMANA (mantenha continuidade visual e narrativa com estas pautas, sem repetir o assunto nem a mesma cena):\n${item.sequencia.slice(0, 8).map(p => `- ${p.data.slice(5).split('-').reverse().join('/')} ${p.formato}: ${p.titulo}${p.antes ? ' (já foi)' : ''}`).join('\n')}\n` : '';
  const prod = produtos.length ? `Mostre os produtos das fotos anexadas (${produtos.map(f => path.basename(f, path.extname(f)).replace(/^\d{6,14}\s*-\s*/, '').replace(/[-_]+/g, ' ')).join(', ')}) FIÉIS ao original: mesma embalagem, rótulo, cores e formato; não invente nem altere o rótulo.`
    : ((r.produtos || []).length ? `Se mostrar produtos (${r.produtos.join(', ')}), use embalagens genéricas bonitas, SEM marca nem texto legível de terceiros.` : 'Não precisa mostrar produtos.');
  return plano.map((s, i) => {
    const textos = linhasDoSlide(s).concat(s.tipo === 'fechamento' && handle ? [`Perfil: "@${handle}"`] : []).join('\n');
    const cena = i === 0 || s.tipo === 'capa' ? (r.briefArte || '') : `variação coerente com o tema "${r.arte && r.arte.titulo || item.titulo}"`;
    if (i === 0) return { imagem: true, anexos, texto: `Você é diretor de arte sênior de uma agência de marketing brasileira. Gere AGORA a imagem 1 de ${n} de um ${nome} de Instagram da ${kit.nome}. Não faça perguntas e não explique: apenas gere a imagem.

${regraLinha ? regraLinha + '\n' : ''}${regrasTxt}${roteiroBloco}${cenasVideo}${sequenciaBloco}DIREÇÃO DE ARTE (trabalhe como um designer sênior, não como um gerador de imagens):
- UM ponto focal claro; o título é o maior elemento e ocupa de 35% a 45% da altura; hierarquia em 3 níveis (título, apoio, chamada).
- Escala tipográfica consistente (título muito maior que o apoio), alinhamento a uma grade única, margens e respiros iguais, espaçamento entre linhas apertado nos títulos e confortável no apoio; contraste de texto forte (legível no celular).
- Profundidade em camadas (fundo, meio, frente), luz principal vinda de um lado com luz de contorno, sombras suaves de contato, elementos flutuantes só para guiar o olhar; produto ou objeto-herói grande, nítido e bem recortado.
- Paleta limitada à da marca (até 4 cores + neutros), acabamento polido e consistente em todas as imagens; nada de excesso: se um elemento não ajuda a mensagem, tire.
- Em carrossel: mesma FAMÍLIA visual (paleta, logotipo e acabamento da marca), mas CADA imagem é diferente da outra. A CAPA é a que mais chama atenção (impactante, ousada, a mais forte de todas); os slides seguintes são mais LIMPOS e leves (poucos elementos, muito respiro, uma ideia por slide) e variam o tipo de letra e a imagem; o fechamento tem a chamada em destaque.
CONCEITO DESTA CAPA (ela precisa ser DIFERENTE de todas as outras capas da marca e ser a que mais chama atenção; mude a composição, o enquadramento e o tipo de letra, mantendo a paleta e o logotipo): ${variacao.capa.texto}.
ESTILO: arte publicitária 3D premium, rica e profissional, no mesmo nível das artes de referência anexadas, SEGUINDO O PADRÃO VISUAL DELAS (paleta, tipo de letra 3D, ícones, fundo, acabamento): título em letras 3D grossas com contorno e brilho, ícones 3D brilhantes, iluminação de estúdio, profundidade, elementos flutuantes, composição limpa e hierarquia clara. Use a linguagem visual das referências, mas NÃO copie o conteúdo, os textos nem os produtos delas.
${estiloLinha ? 'PADRÃO DA MARCA' + (linha === 'club' ? ' (CLUBE)' : '') + ': ' + estiloLinha + '\n' : ''}${receitaLinha ? 'RECEITA PARA PEÇA ' + String(r.tipoPeca || '').toUpperCase() + ' DESTA LINHA: ' + receitaLinha + '\n' : ''}IDENTIDADE: cores ${cores}. Use EXATAMENTE o logotipo anexado (não redesenhe, não altere letras nem cores), em tamanho discreto e legível.
FORMATO: ${formato}. Margem de segurança de 6% nas bordas (nada importante colado na borda).
TEXTOS (escreva EXATAMENTE assim, em português do Brasil, sem erro de ortografia e sem nenhum outro texto):
${textos}
PRODUTOS: ${prod}
CENA: ${cena}
ANEXOS NESTA MENSAGEM: ${nomesAnexos}.
NÃO FAÇA: promessa de cura ou de resultado, medicamento de tarja, pessoa famosa, logotipo de terceiros que não faça parte da embalagem dos produtos, texto extra, aparência de colagem barata. A marca que já está na embalagem de um produto real é permitida.${kit.evitar ? ' Evite também: ' + kit.evitar + '.' : ''}` };
    const anterior = plano[i - 1], proximo = plano[i + 1], elo = `Esta imagem vem depois de "${anterior.titulo || ''}"${proximo ? ` e antes de "${proximo.titulo || ''}"` : ' e encerra o carrossel'}. `;
    return { imagem: true, texto: `${n > 1 ? roteiroRestante(i) : ''}Agora gere a imagem ${i + 1} de ${n} do MESMO ${nome}. ${elo} Mantenha a mesma família visual (paleta, logotipo e acabamento da marca), mas esta imagem é mais LIMPA e LEVE que a capa e DIFERENTE da anterior: ${variacao.slides[i - 1]}. Não repita o layout, o tipo de letra nem a imagem do slide anterior. JÁ USADOS neste carrossel (não repita nenhum destes layouts): capa ${variacao.capa.id}${variacao.fichas.slice(0, i - 1).map((f, k) => `, slide ${k + 2} ${f.layout.id}/${f.letra.id}`).join('')}. Formato ${formato}, margem de segurança de 6%. Não faça perguntas: gere a imagem.
TEXTOS (EXATAMENTE assim, sem erro de ortografia e sem nenhum outro texto):
${textos}
CENA: ${cena}` };
  });
}

const RETOMADAS = 2;
/* retomada: só as imagens que faltam, numa conversa NOVA. A primeira leva logotipo + capa e a imagem anterior já prontas como referência de estilo; as demais seguem em sequência */
function mensagensDeContinuacao(msgs, faltam, prontas) {
  return faltam.map((i, k) => {
    const m = Object.assign({}, msgs[i]); if (k) { delete m.anexos; return m; }
    if (i === 0) { m.anexos = msgs[0].anexos; return m; }                       // a capa também faltou: pedido completo da capa, com todos os anexos
    const refs = [prontas[0], prontas[i - 1] && prontas[i - 1] !== prontas[0] ? prontas[i - 1] : null].filter(Boolean).map(a => anexoDe(a.arquivo));
    m.anexos = (msgs[0].anexos || []).slice(0, 2).concat(refs);
    m.texto = `Esta é a CONTINUAÇÃO de um carrossel que já está em andamento (a conversa recomeçou). Anexei o logotipo e as artes que já estão prontas (a capa${refs.length > 1 ? ' e a imagem anterior' : ''}): mantenha a mesma família visual delas (paleta, logotipo e acabamento), mas faça esta imagem DIFERENTE de todas as já feitas. ` + m.texto;
    return m;
  });
}

/* gera as artes no ChatGPT (pela extensão), enquadra no tamanho do post e devolve no mesmo formato do compositor de modelos */
async function gerarArtesChatGPT(item, r, kit, pasta, c, { log = () => {}, edge, estado } = {}) {
  const plano = ARTE.planoDeSlides(r, item).slice(0, 8), vertical = /reels|story|stories/i.test(item.formato || ''), W = 1080, H = vertical ? 1920 : 1350;
  const hash = [...item.codigo].reduce((a, ch) => a + ch.charCodeAt(0), 0), handle = (item.perfil && item.perfil.handle) || '';
  const lib = BIB.carregar(), linha = decidirLinha(item, r, kit);
  const logoProprio = kit.logoArquivo && !String(kit.logoArquivo).startsWith(path.join(__dirname, '..', '..', 'public')) && /\.(png|jpe?g|webp)$/i.test(kit.logoArquivo) && fs.statSync(kit.logoArquivo).size <= TAM_MAX_ANEXO ? kit.logoArquivo : '';
  /* logo da LINHA: clube → logo do clube; farmácia → logo da farmácia (o do kit.json/pasta de marcas só vale para a farmácia) */
  const logo = (linha === 'club' ? BIB.melhorLogo(lib, kit.key, 'club') : (logoProprio || BIB.melhorLogo(lib, kit.key, linha))) || (kit.logoArquivo && /\.(png|jpe?g|webp)$/i.test(kit.logoArquivo) && fs.statSync(kit.logoArquivo).size <= TAM_MAX_ANEXO ? kit.logoArquivo : '');
  const assunto = [item.titulo, r.arte && r.arte.titulo, (r.produtos || []).join(' ')].join(' ');
  const daBiblioteca = BIB.escolherReferencias(lib, kit.key, { formato: item.formato, assunto, n: 2, hash, linha }).filter(f => fs.statSync(f).size <= TAM_MAX_ANEXO), identidade = BIB.folhaDeIdentidade(lib, kit.key, linha);
  const refs = (daBiblioteca.length ? daBiblioteca : referenciasParaArte(kit, hash).slice(0, 2)).concat((item.instagramDados ? IG.imagensDe(item.instagramDados.d, item.instagramDados.dir, 1, { linha }) : []).filter(f => fs.statSync(f).size <= TAM_MAX_ANEXO)), bancoProd = produtosDoBanco(kit, r, item), prods = produtosParaArte(kit, r, item).concat(bancoProd.map(b => b.arquivo)).slice(0, 3), arquivos = [logo, identidade && fs.statSync(identidade).size <= TAM_MAX_ANEXO ? identidade : '', ...refs, ...prods].filter(Boolean);
  const nomes = [logo && 'logotipo da empresa (primeiro anexo)', arquivos.includes(identidade) && 'um elemento da identidade visual da marca (mesmo acabamento 3D)', refs.length && `${refs.length} arte(s) de referência de ESTILO (peças já aprovadas e publicadas da empresa)${(item.instagramDados && IG.imagensDe(item.instagramDados.d, item.instagramDados.dir, 1, { linha }).length) ? ' (a última é um post recente do Instagram do cliente: mantenha coerência com o feed dele)' : ''}`, prods.length && `${prods.length} foto(s) de produto real`].filter(Boolean).join('; ') || 'nenhum';
  /* conceitos de capa usados nas últimas capas desta marca (o estado do agente guarda): a nova capa nunca repete as recentes */
  const capasEstado = estado ? (estado.capas = estado.capas || {}) : {}, chaveCapas = kit.key + (linha === 'club' ? ':club' : ''), recentes = (capasEstado[chaveCapas] || []).slice(-5).map(x => x.id);
  const variacao = escolherVariacao(item, plano.length, recentes);
  if (estado) capasEstado[chaveCapas] = (capasEstado[chaveCapas] || []).filter(x => x.codigo !== item.codigo).concat({ codigo: item.codigo, id: variacao.capa.id }).slice(-12);
  const msgs = mensagensDeArte(item, r, kit, plano, vertical, arquivos.map(anexoDe), nomes, prods, handle, linha, variacao);
  const formatoTxt = vertical ? '9:16' : '4:5';
  /* v2 (2026-11-28): UMA IMAGEM POR VEZ, sem portão. Cada imagem que chega é gravada na hora (o Chrome pode cair depois sem perder as anteriores).
     Se alguma ficar para trás, o agente RETOMA só as que faltam numa conversa nova, anexando a capa e a imagem anterior como referência de estilo (como a equipe faz à mão).
     No fim, uma análise só de aviso (ver pedidoDeAnalise). Nada reprova e nada é refeito sem a equipe pedir. */
  fs.mkdirSync(path.join(pasta, 'originais'), { recursive: true });
  const nomeDe = i => `${String(i + 1).padStart(2, '0')}_${plano[i].tipo === 'conteudo' ? 'slide' : plano[i].tipo}.png`, prontas = new Array(plano.length).fill(null);
  let fila = Promise.resolve(), ultimoErro = '', ultimoCodigo = '', retomadas = 0;
  const guardar = async (i, im) => {
    if (prontas[i] || !im || !im.b64) return;
    const nome = nomeDe(i), bruto = path.join(pasta, 'originais', 'chatgpt_' + nome), arq = path.join(pasta, nome);
    fs.writeFileSync(bruto, Buffer.from(im.b64, 'base64')); await ARTE.enquadrar(bruto, arq, W, H, { edge });
    prontas[i] = { nome, arquivo: arq, tipo: plano[i].tipo, largura: W, altura: H }; log(`Arte ${item.codigo}: imagem ${i + 1} de ${plano.length} pronta.`);
  };
  const FATAIS = ['LOGIN', 'VERIFICACAO', 'CAMPO', 'LIMITE'];
  let faltam = plano.map((_, i) => i), rodada = 0;
  while (faltam.length && rodada <= RETOMADAS) {
    const mapa = faltam.slice(), job = rodada === 0 ? msgs : mensagensDeContinuacao(msgs, mapa, prontas);
    let resp = null, fatal = false;
    try {
      resp = await c.ponte.pedirConversa(job, { tempoMs: job.length * 12 * 60e3 + 120e3, aguardarConexaoMs: rodada ? 90e3 : 0, temporario: false, aoParcial: (k, res) => { if (res && res.imagens && res.imagens[0]) fila = fila.then(() => guardar(mapa[k], res.imagens[0])).catch(e => log('Arte ' + item.codigo + ': não gravei a imagem ' + (mapa[k] + 1) + ': ' + e.message)); } });
    } catch (e) { ultimoErro = e.message; ultimoCodigo = e.codigo || ''; fatal = ['SEM_EXTENSAO', 'EXTENSAO_ANTIGA'].includes(e.codigo); log(`Arte ${item.codigo}: ${e.message}`); }
    await fila;
    if (resp) {
      ultimoErro = resp.erro || ultimoErro; fatal = fatal || resp.resultados.some(x => x && FATAIS.includes(x.tipo));
      for (let k = 0; k < resp.resultados.length; k++) { const x = resp.resultados[k]; if (x && x.imagens && x.imagens[0] && !prontas[mapa[k]]) fila = fila.then(() => guardar(mapa[k], x.imagens[0])); }   // o que não chegou como parcial
      await fila;
    }
    faltam = plano.map((_, i) => i).filter(i => !prontas[i]);
    if (!faltam.length || fatal) break;
    if (rodada < RETOMADAS) { retomadas++; log(`Arte ${item.codigo}: faltam ${faltam.length} imagem(ns) (${String(ultimoErro).slice(0, 160)}); retomando só ${faltam.length === 1 ? 'ela' : 'elas'} (${rodada + 1}/${RETOMADAS}).`); }
    rodada++;
  }
  const artes = prontas.filter(Boolean);
  if (!artes.length) throw Object.assign(new Error(ultimoErro || 'o ChatGPT não devolveu nenhuma imagem'), { codigo: ['SEM_EXTENSAO', 'EXTENSAO_ANTIGA'].includes(ultimoCodigo) ? ultimoCodigo : undefined });
  /* análise final, só de aviso: UMA mensagem com todas as artes (miniaturas leves). Se falhar, segue sem ela */
  let analisada = false; const alertas = [], avisosPorImagem = new Set();
  if (ANALISE_FINAL && c.ponte && !faltam.length) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'n7-ana-'));
    try {
      const anexos = [], largura = 720, altura = Math.round(largura * H / W);
      for (let i = 0; i < prontas.length; i += 4) await Promise.all(prontas.slice(i, i + 4).map(async (a, k) => { const d = path.join(tmp, `imagem-${i + k + 1}.jpg`); await ARTE.miniatura(a.arquivo, d, largura, altura, { edge }); anexos[i + k] = { nome: `imagem-${i + k + 1}.jpg`, mime: 'image/jpeg', b64: fs.readFileSync(d).toString('base64') }; }));
      const ana = await c.ponte.pedirConversa([{ texto: pedidoDeAnalise(kit, plano, linha, formatoTxt, plano.length), anexos }], { tempoMs: 8 * 60e3, temporario: false });
      const j = extrairJson(ana.resultados[0] || {}); analisada = Array.isArray(j.imagens);
      (j.imagens || []).forEach(x => {
        const n = Number(x && x.n), erros = (Array.isArray(x && x.erros) ? x.erros : []).map(e => String(e).trim()).filter(e => e && !ELOGIO.test(e) && !IGNORAR_ANALISE.some(re => re.test(e)));
        if (n >= 1 && n <= plano.length && erros.length) { avisosPorImagem.add(n); alertas.push(`Possível ajuste na imagem ${n} (análise automática; nada foi refeito): ${erros.slice(0, 2).join('; ').slice(0, 200)}`); }
      });
      const rep = (Array.isArray(j.repeticao) ? j.repeticao : []).map(x => String(x).trim()).filter(Boolean); if (rep.length) alertas.push(`Layout parecido entre as imagens ${rep.slice(0, 3).join(', ')}: se quiser mais variação, use "Pedir ajuste".`);
      log(`Arte ${item.codigo}: análise final ${avisosPorImagem.size ? avisosPorImagem.size + ' imagem(ns) com possível ajuste' : 'sem erros de texto/logo'}.`);
    } catch (e) { log(`Arte ${item.codigo}: análise final não feita (${e.message}); as artes seguem normalmente.`); }
    finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* temporário */ } }
  }
  const completas = artes.length === plano.length;
  const qualidade = { passou: completas, linha, regras: kit.dir ? BASE.regrasAtivas(kit.dir, linha).length : 0, completas, analisada, avisos: avisosPorImagem.size, retomadas, slides: prontas.map((a, i) => a ? { n: i + 1, aprovada: true, tentativas: 0, problemas: [] } : null).filter(Boolean), motivo: completas ? '' : `só ${artes.length} de ${plano.length} imagens` };
  if (linha !== 'geral') alertas.push(linha === 'club' ? `Linha CLUBE (${kit.clube}): arte só com logo e padrão do clube.` : `Linha FARMÁCIA: arte normal com o logo da farmácia (sem elementos do ${kit.clube}).`);
  alertas.push('Arte gerada pelo ChatGPT: confira a ortografia dos textos, o logotipo e os produtos antes de aprovar (a IA pode errar letras).');
  if (!completas) alertas.push(`Só ${artes.length} de ${plano.length} imagens foram geradas (${String(ultimoErro || 'erro no ChatGPT').slice(0, 160)}). Use "Pedir ajuste" para refazer as que faltam.`);
  if (!logo) alertas.push('Sem logotipo em PNG/JPG para anexar: o ChatGPT pode ter desenhado a marca por conta própria. Ponha logo.png na pasta de marcas.');
  if (bancoProd.some(b => b.remedio)) alertas.push('Um dos produtos da arte parece medicamento (' + bancoProd.filter(b => b.remedio).map(b => b.nome).join(', ').slice(0, 120) + '): confira as regras de publicidade (ANVISA) antes de aprovar.');
  if (!(kit.referencias || []).length && !daBiblioteca.length) alertas.push('Sem artes de referência da empresa: o estilo da arte foi livre.');
  return { artes, n: artes.length, alertas, qualidade };
}

/* um rascunho completo para uma pauta: texto, conformidade, arte da marca (logo, cores e fotos da empresa) e design no Canva (se ligado) */
async function rascunhoDe(item, c, { pastaBase, estado, log = () => {}, edge } = {}) {
  const kit = MARCA.kit(item.slug || item.marca); item = Object.assign({}, item, { kit, regras: kit.dir ? BASE.regrasAtivas(kit.dir, '') : undefined });
  /* o que o cliente já posta no Instagram (tom, assuntos, padrão visual): lido pela extensão, guardado por 7 dias. Se falhar, segue sem */
  if (c.modo === 'extensao' && c.instagram && c.ponte && kit.existe && item.perfil && item.perfil.handle) {
    try { const dir = path.join(kit.dir, 'instagram'), d = await IG.dadosDoInstagram(c.ponte, item.perfil.handle, dir); if (d) item = Object.assign({}, item, { instagram: IG.resumoParaIA(d), instagramDados: { d, dir } }); }
    catch (e) { log('Instagram de ' + item.perfil.handle + ': ' + e.message); item.instagramAviso = e.message; }
  }
  const r = await gerarTexto(item, c); r.alertas.push(...conformidade(r, item));
  if (kit.clube) r.linha = decidirLinha(item, r, kit);
  if (item.instagramAviso) r.alertas.push('Não li o Instagram do cliente (' + item.instagramAviso + '): o rascunho não considerou o que ele já posta.');
  const hoje = new Date().toISOString().slice(0, 10), cota = (estado.criativo = estado.criativo && estado.criativo.dia === hoje ? estado.criativo : { dia: hoje, rascunhos: 0, imagens: 0 });
  const pasta = path.join(pastaBase, slug(item.marca), item.codigo); r.imagens = []; r.artes = [];
  if (!kit.existe) r.alertas.push(...kit.avisos); else {
    let artesIA = null;
    if (c.modo === 'extensao' && c.artes !== 'modelo' && c.ponte && cota.imagens < c.artesPorDia) {
      try { const g = await gerarArtesChatGPT(item, r, kit, pasta, c, { log, edge, estado }); artesIA = g.artes; r.qualidade = g.qualidade; cota.imagens += g.n; r.alertas.push(...g.alertas); log(`Arte: ${g.n} imagem(ns) geradas pelo ChatGPT para ${item.codigo}.`); }
      catch (e) {
        /* extensão desatualizada ou fora do ar: a pauta ESPERA (o agente pausa e tenta de novo) em vez de virar arte de modelo e sair da fila */
        if (e.codigo === 'EXTENSAO_ANTIGA' || e.codigo === 'SEM_EXTENSAO') throw e;
        r.alertas.push('A arte pelo ChatGPT não saiu (' + e.message + '): usei o modelo da marca.'); log('Arte ChatGPT, ' + item.codigo + ': ' + e.message);
      }
    }
    if (artesIA) { r.artes = artesIA; r.imagens = artesIA.map(a => a.nome); } else {
    r.qualidade = { passou: false, linha: r.linha || '', regras: kit.dir ? BASE.regrasAtivas(kit.dir, r.linha || '').length : 0, completas: true, slides: [], motivo: 'arte pelo modelo simples (o ChatGPT não gerou a imagem): não conferida' };
    let fotoIA = ''; if (c.imagens && item.refazerArte !== false && !kit.fotos.length && r.briefArte && cota.imagens < c.maxImagensPorDia) { try { fotoIA = await gerarFotoApoio(item, r.briefArte, c, pasta); cota.imagens++; r.alertas.push('A foto de apoio foi gerada por IA: confira se parece real e sem defeitos antes de aprovar.'); } catch (e) { r.alertas.push('Foto de apoio não gerada: ' + e.message); log('Foto: ' + e.message); } }
    try {
      const kitUsado = fotoIA ? Object.assign({}, kit, { fotos: [fotoIA] }) : kit, hash = [...item.codigo].reduce((a, ch) => a + ch.charCodeAt(0), 0);
      const artes = await ARTE.compor({ kit: kitUsado, item, r, pasta, handle: (item.perfil && item.perfil.handle) || '', fotoIdx: hash, edge }); r.artes = artes; r.imagens = artes.map(a => a.nome);
      if (!kit.fotos.length && !fotoIA) r.alertas.push('Arte só com tipografia: a empresa ainda não tem fotos reais na pasta de marcas.');
    } catch (e) { r.alertas.push('Arte não montada: ' + e.message); log('Arte: ' + e.message); }
    }
    kit.avisos.filter(a => /pequeno|logo/i.test(a)).slice(0, 1).forEach(a => r.alertas.push(a));
  }
  r.canvaUrl = ''; if (c.canvaToken) { try { r.canvaUrl = await criarNoCanva(item, c); } catch (e) { r.alertas.push('Design no Canva não criado: ' + e.message); log('Canva: ' + e.message); } }
  cota.rascunhos++;
  r.previews = r.imagens.length ? await ARTE.miniaturas(pasta, r.imagens, { edge }).catch(() => []) : [];
  return Object.assign({ codigo: item.codigo, marca: item.marca, modelo: c.modeloTexto, pasta }, r);
}

/* garante o padrão de criação (padrao.json) das empresas que têm peças na biblioteca: 1 por vez, só com a extensão conectada */
async function garantirPadroes(c, { log = () => {}, max = 2 } = {}) {
  if (!c.ponte || !c.ponte.conectada()) return 0; const lib = BIB.carregar(); let feitos = 0;
  for (const slug of Object.keys(BIB.PASTAS)) {
    if (feitos >= max) break; const kit = MARCA.kit(slug); if (!kit.existe || !lib.empresas[slug]) continue;
    /* o padrão antigo (feito antes da regra das linhas) misturava clube e farmácia: guarda de lado e refaz por linha */
    /* padrão de versão antiga (menos detalhado): guarda de lado e extrai de novo com o modelo mais rico */
    for (const [campo, arquivo] of [['padrao', 'padrao.json'], ['padraoClub', 'padrao-club.json']]) { if (kit[campo] && (kit[campo].versao || 1) < 2 && !kit[campo].editadoPelaEquipe) { try { fs.renameSync(path.join(kit.dir, arquivo), path.join(kit.dir, arquivo.replace('.json', '.v1.json'))); kit[campo] = null; } catch (e) { /* segue */ } } }
    if (kit.clube && kit.padrao && !kit.padrao.linha) { try { fs.renameSync(path.join(kit.dir, 'padrao.json'), path.join(kit.dir, 'padrao.antigo-misturado.json')); kit.padrao = null; } catch (e) { /* segue */ } }
    for (const linha of (kit.clube ? ['farmacia', 'club'] : [''])) {
      if (feitos >= max) break; if ((linha === 'club' ? kit.padraoClub : kit.padrao)) continue;
      try { if (await PADRAO.extrair(c.ponte, kit, lib, extrairJson, { log, linha })) feitos++; } catch (e) { log('Padrão de criação, ' + kit.nome + (linha ? ' (' + linha + ')' : '') + ': ' + e.message); return feitos; }
    }
  }
  return feitos;
}

/* 2026-11-28: artes de uma versão anterior (ex.: 7 slides velhos ao lado da capa nova) ficavam misturadas na pasta do Drive. Guarda em _versoes_anteriores/<data> (nunca apaga)
   tudo o que é NN_*.png/jpg e não pertence à versão atual. Sem imagens atuais não mexe em nada. Devolve quantas guardou. */
function guardarVersoesAnteriores(destino, imagens) {
  const atuais = new Set(imagens || []); if (!atuais.size || !fs.existsSync(destino)) return 0;
  const velhas = fs.readdirSync(destino).filter(x => /^\d{2}_.+\.(png|jpe?g)$/i.test(x) && !atuais.has(x)); if (!velhas.length) return 0;
  const guarda = path.join(destino, '_versoes_anteriores', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)); fs.mkdirSync(guarda, { recursive: true });
  for (const x of velhas) fs.renameSync(path.join(destino, x), path.join(guarda, x)); return velhas.length;
}

module.exports = { escolherVariacao, CAPA_CONCEITOS, SLIDE_LAYOUTS, SLIDE_FUNDOS, SLIDE_LETRAS, SLIDE_IMAGENS, pedidoDeAnalise, mensagensDeContinuacao, guardarVersoesAnteriores, decidirLinha, produtosDoBanco, garantirPadroes, slug, config, rascunhoDe, gerarArtesChatGPT, mensagensDeArte, produtosParaArte, conformidade, gerarTexto, normalizar, extrairJson, promptWeb, prompt, PROIBIDO };
