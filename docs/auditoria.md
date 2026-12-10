# Auditoria: tudo está interligado?

Como conferir, em minutos, se as peças do site se enxergam entre si. Última rodada completa: **23/11/2026**.

## O que roda sozinho (a cada alteração)

`node --test tests/interligacao.test.js` (já faz parte de `npm test` e do CI). Confere, sem navegador:

- todo script e estilo do `app.html` existe e está no cache do app (`SHELL` do `sw.js`), sem item repetido;
- todo ícone de empresa mapeado em `assets/js/logos.js` existe, todo PNG de `assets/clientes/` está mapeado e guardado no cache;
- ícones e atalhos do manifesto e links da página inicial apontam para arquivos e rotas que existem;
- toda operação que o navegador envia (`sync.js`) tem tratamento no servidor (`model.js`) e vice-versa; toda chave sincronizada volta no estado;
- toda aba do banco tem chave, está documentada em `docs/banco-de-dados.md` e as colunas novas do Comercial estão no esquema;
- toda variável de ambiente que o código lê está explicada nos documentos;
- as listas do Comercial (etapas, objetivos, portes, tipos de negócio, tipos de contato, respostas da conversa) são iguais no navegador e no servidor;
- toda operação de Comercial, cliente e usuário exige administrador;
- o cron e a reescrita do `vercel.json` apontam para arquivos que existem, e a política de segurança libera só o necessário (mapa e busca de endereço).

## O que precisa de navegador (antes de publicar mudanças grandes)

Requisitos: `npm i --no-save playwright-core` e o Microsoft Edge (ou `NAVEGADOR=chrome`). Roda no servidor local, sem tocar na produção.

- `node scripts/auditoria/paginas.js light 1440` (e `dark 1440`, `light 390`): abre as 54 páginas e subpáginas e procura erro de script, requisição falhando, imagem quebrada, texto `undefined`/`NaN`, rolagem lateral e botão sem nome.
- `node scripts/auditoria/fluxos.js`: confere que os mesmos números batem em telas diferentes (pautas atrasadas no Painel, no Assistente, no menu, no Kanban e na Central de Inteligência; total de pautas) e que uma ficha atravessa o sistema (fechamento, cadastro de cliente, menu, carteira, mapa, contrato, ícones).

## O que só dá para ver na produção (manual)

- Variáveis na Vercel contra `lib/config.js`: hoje faltam só `WINDSOR_API_KEY` (a sincronização diária com o Windsor.ai fica sem efeito até existir) e sobra `BANCO_TOKEN` (chave da migração, já invalidada: pode apagar).
- Cabeçalhos da planilha de backup contra `lib/schema.js` (`COLS`): conferido em 23/11, iguais (22 abas).
- Erros em produção (Vercel > Logs): últimos 7 dias, só os de 18/11 (variáveis ainda por configurar naquele dia).
- Proteção de deploy da Vercel, repositório público ou privado, segredos legíveis (`GOOGLE_SERVICE_ACCOUNT_JSON` aparece como "readable-secret").

## Resultado de 23/11/2026

| Verificação | Resultado |
| --- | --- |
| Suíte de testes | 198 passam, 0 falham (6 do Postgres dependem de `PG_TEST_URL`) |
| Interligação (14 verificações estáticas) | passam; achou o cache do app com `autoridade.mjs` repetido (corrigido) |
| Páginas (54, claro, escuro e celular) | sem erro de script, requisição, imagem, texto estranho ou rolagem lateral; achou erro em Promoções > Candidatos quando a loja não tem dados (corrigido) |
| Fluxos e números cruzados (26 verificações) | passam |
| Planilha de backup | cabeçalhos iguais ao esquema |
| Segredos no código e no histórico (62 commits) | nenhum segredo real |

## Mapa de dados: quem alimenta quem (rodada de 10/12/2026)

| Fonte | Chega por | Quem lê |
| --- | --- | --- |
| Estoque coletado (Extra Farma) | coletor da nuvem → `/api/coletavendas?acao=rotor` | Promoções: Agente, Visão geral e Candidatos; **Central de Inteligência** (agentes de Promoções: estoque parado, ruptura, margem, campanha e dados); página da farmácia > Varejo |
| Venda diária fechada por produto | coletor → `/api/coletavendas` (depois das 22h) | Painel, Semana, Relatórios e Insights (totais por semana); **Agente** (giro, cobertura, curva e ruptura da loja, margem real, GMROI); **Resultado das campanhas** (mesmo método da base manual, com os dias fechados) |
| Base manual (estoque .xlsx e vendas PDF) | Promoções > Importar | Promoções (Visão geral, Candidatos, Resultado, Análise completa); cérebro, quando é mais nova que a coleta |
| Análise profunda (PowerShell) | `/api/leitura?acao=analise` | Inteligência de vendas, Análise completa e agentes de Mercado (categorias, horários, cesta, fidelização, foco) |
| Campanhas salvas (Promoções) | Montar campanha | Cérebro (agente Campanha), página da farmácia, **fechamento da Semana** (sugere o que rodou na semana) |

Ligações feitas nesta rodada (todas com teste): o cérebro passou a ler o estoque coletado (antes acusava "ainda não tem estoque e vendas" mesmo com a coleta chegando); a Visão geral de Promoções deixou de pedir importação quando há coleta; o Resultado das campanhas passou a medir pela venda diária da coleta; a página da farmácia ganhou estoque parado, ruptura e capital; o fechamento da Semana sugere as campanhas da semana; a página da farmácia agora redesenha quando o resumo do cérebro chega (antes ficava sem o painel Campanhas até recarregar).

Guardas novas em `tests/interligacao.test.js`: tudo o que os agentes leem de `ctx` tem quem entregue; cada ponte do cérebro está carregada e é chamada; toda rota `?acao=` pedida pelo navegador existe no servidor.

### Segunda rodada (10/12/2026): o que estava pendente e foi ligado

- **Agentes de Mercado** (Categorias e Foco) agora leem a venda diária da coleta quando a análise profunda do PowerShell não foi publicada (`lib/coleta-mercado.js`, entregue em `/api/leitura?acao=analise` no campo `coleta`). Usam o mesmo cálculo de momento e foco; a análise publicada, quando existe, manda. Precisam de semanas completas de venda fechada (menos de 2: "sem base", nenhum achado; 8: confiança alta). Horário, cesta e fidelização continuam só com a análise profunda, porque a coleta não traz cupom a cupom.
- **Campanha → Calendário:** campanha aprovada ou publicada ganha o botão "Criar pauta" (Promoções > Campanhas): uma pauta `P-<loja><nn>` por campanha, com as etapas da arte contadas para trás do início, sem cair no passado. O cérebro avisa quando uma campanha aprovada começa em até 3 dias sem pauta ligada.
- **PowerPoint da Semana:** novo slide "Resultado das promoções", medido pela venda diária fechada (campanhas que rodaram na semana), com o que não deu para medir dito como falta de dado; a lacuna "margem e lift exigem o PDF analítico" passa a dizer o que foi medido.
- **Relatório mensal do cliente (Relatórios e PowerPoint):** farmácia com o serviço Promoções ganha a seção "Promoções e preços" (campanhas do mês, quantas foram medidas pela venda diária fechada, unidades e variação sobre o esperado, lista com a leitura de cada uma); a campanha sem dia fechado suficiente é dita como não medida e não entra nas contas; se a busca falhar, o relatório avisa em vez de dizer que não houve campanha.
- **Configurações > Fontes de dados:** ganhou o painel "Coleta automática · Extra Farma" (estoque coletado com a idade, dias de venda fechados e a taxa de casamento da venda com o estoque, por loja, com a leitura de cada uma); saiu a linha antiga "Vendas das farmácias: em breve", que já não era verdade.
- **Insights:** o gráfico "Vendas por semana · ao vivo" (semanas informadas e fechamentos da coleta) foi para o topo; o resto da página continua sendo o histórico fixo de 14/08 a 14/11, agora dito na própria tela.
- **Conferidos e já ligados:** Comercial (retornos na "Minha fila" do Painel e conversão de ficha em cliente) e Autoridade (números lidos pelo cérebro).
- **Painel:** o bloco fixo "Prioridade imediata" (alertas P0 de 10/11, embutidos no código) saiu do Painel de quem tem a Central de Inteligência, que já mostra "O que resolver hoje" ao vivo; no lugar entrou "Farmácias · estoque e campanhas" (capital parado, ruptura e campanhas de hoje, da coleta). A lista fixa continua na página Alertas; quem não tem acesso ao cérebro ainda vê o bloco antigo.


### O que continua sem ligação

- **Briefing de arte:** a pauta criada pela campanha aponta para o briefing de Promoções > Montar campanha, mas o briefing (itens e preços) não é anexado à pauta sozinho.
- **Horário, cesta e fidelização** só existem com a análise profunda do PowerShell (cupom a cupom).

## Pendências conhecidas

- Repositório **público**: guarda o código e o plano de pautas embutido (`private/data.js`); só o nome de um cliente aparece em texto (README, documentos, Playbook e testes). Torná-lo privado resolve.
- `GOOGLE_SERVICE_ACCOUNT_JSON` deveria ser recriada como Sensitive, com a chave antiga revogada.
- `WINDSOR_API_KEY` não existe: o cron diário de `/api/windsor` roda sem efeito.
- Os testes do Postgres (`tests/pg.test.js`) só rodam com um Postgres local; o CI os roda.
