# Identidade da coleta no computador em nuvem

**Papéis:** principal = tarefa do ChatGPT às 22h30 (America/Sao_Paulo); reserva = GitHub Actions às 00h43; extensão do Chrome = desligada. A execução automática recusa rodar entre 06h e 22h de Brasília (para não reenviar o dia anterior); depois da meia-noite, até 06h, ela relê o dia que acabou de fechar.

A coleta mantém Extra Farma em modo somente consulta. A chave atual do GitHub continua protegida e não precisa ser transferida nem desativada na Vercel. A coleta do GitHub pode ficar desabilitada por `VENDAS_CLOUD_ATIVO=false`.

1. Crie um par Ed25519 no computador dedicado, em diretório 0700 e arquivo privado 0600, fora do checkout. A chave privada não sai desse computador.
2. Configure só a chave **pública** (DER SPKI em base64url) em `VENDAS_COLETOR_CHAVE_PUBLICA`, no ambiente Production do projeto App7. Uma publicação do App7 é necessária para habilitar a variável. Remova-a e publique novamente para revogar; use outro par na reinstalação do computador. Não altere a chave legada.
3. Aponte `APP7_COLETOR_IDENTIDADE_ARQUIVO` para o arquivo privado e execute `node scripts/coleta-extra/fechamento-cloud.js --sonda`. A sonda apenas verifica autorização e não escreve registros. Depois faça o teste com dados reais e confira os recibos nas duas lojas.
4. A coleta diária do ChatGPT é em America/Sao_Paulo. Para um atraso, informe a data de negócio fechada em `FECHAMENTO_DIA` e `FECHAMENTO_COM_ESTOQUE=true` para incluir ambos os catálogos no mesmo processo; não use a data atual em UTC.

A assinatura expira em dois minutos, é vinculada ao destino, à ação, à data (quando aplicável) e ao corpo da solicitação. Reenvio do mesmo dado não substitui uma captura de vendas mais nova; o deploy continua usando a reserva idempotente existente. A identidade não libera login, consultas de clientes, gravação de preços nem acesso direto ao banco.