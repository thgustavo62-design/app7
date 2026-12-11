# Identidade da coleta no computador em nuvem

**Papéis:** principal = tarefa do ChatGPT às 22h30 (America/Sao_Paulo); reserva = GitHub Actions às 00h43; extensão do Chrome = desligada. A execução automática recusa rodar entre 06h e 22h de Brasília (para não reenviar o dia anterior); depois da meia-noite, até 06h, ela relê o dia que acabou de fechar.

A coleta mantém Extra Farma em modo somente consulta. A chave atual do GitHub continua protegida e não precisa ser transferida nem desativada na Vercel. A coleta do GitHub pode ficar desabilitada por `VENDAS_CLOUD_ATIVO=false`.

1. Crie um par Ed25519 no computador dedicado, em diretório 0700 e arquivo privado 0600, fora do checkout. A chave privada não sai desse computador.
2. Configure só a chave **pública** (DER SPKI em base64url) em `VENDAS_COLETOR_CHAVE_PUBLICA`, no ambiente Production do projeto App7. Uma publicação do App7 é necessária para habilitar a variável. Remova-a e publique novamente para revogar; use outro par na reinstalação do computador. Não altere a chave legada.
**Onde a chave privada fica entre uma execução e outra.** O script procura, nesta ordem: (a) o arquivo de `APP7_COLETOR_IDENTIDADE_ARQUIVO` (0600, dono do processo), que só serve se o computador **mantém o disco** entre execuções; (b) a variável secreta `APP7_COLETOR_IDENTIDADE_PEM`, com o conteúdo PEM da chave (também vale em uma linha, com `\n`), lida só em memória, nunca impressa nem gravada em arquivo; (c) a chave antiga `VENDAS_COLETOR_TOKEN`. Se o ambiente da tarefa é recriado a cada execução, use a variável secreta (b): se o arquivo configurado sumir e a variável existir, o script usa a variável; sem nenhuma das duas, ele falha dizendo qual falta (sem mostrar valores). A primeira linha do log diz qual credencial foi usada.

3. Aponte `APP7_COLETOR_IDENTIDADE_ARQUIVO` para o arquivo privado e execute `node scripts/coleta-extra/fechamento-cloud.js --sonda`. A sonda apenas verifica autorização e não escreve registros. Depois faça o teste com dados reais e confira os recibos nas duas lojas.
4. A coleta diária do ChatGPT é em America/Sao_Paulo. Para um atraso, informe a data de negócio fechada em `FECHAMENTO_DIA` e `FECHAMENTO_COM_ESTOQUE=true` para incluir ambos os catálogos no mesmo processo; não use a data atual em UTC.

A assinatura expira em dois minutos, é vinculada ao destino, à ação, à data (quando aplicável) e ao corpo da solicitação. Reenvio do mesmo dado não substitui uma captura de vendas mais nova; o deploy continua usando a reserva idempotente existente. A identidade não libera login, consultas de clientes, gravação de preços nem acesso direto ao banco.

## Recibo (conferência no fim de cada rodada)
Depois de enviar, o script chama `POST /api/coletavendas?acao=recibo&dia=AAAA-MM-DD` (assinado, só leitura) e imprime uma linha por loja: `Recibo 2026-12-10 · loja 3 (Minas Farma): vendas ok (capturado em …) · estoque ok`, ou `FALTANDO`. A resposta só traz, por loja, se há fechamento gravado (captura depois das 22h), o `capturadoEm` e se o estoque (Rotor) do dia foi gravado; nenhum valor de venda. Se algo falta, o script escreve `ATENÇÃO: faltando…` no erro padrão e termina com erro. Em rodadas de recuperação de um dia antigo o estoque não é cobrado (o catálogo mostra o saldo atual).
