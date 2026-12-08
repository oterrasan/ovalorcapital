# LinkedIn editorial do O Valor Capital

O módulo fica em `/admin/linkedin/`. A rota usa uma chave própria e a página de destino é O Valor Capital. A versão inicial prepara e envia manualmente uma matéria por vez, no formato artigo com título, descrição e link com UTM. A capa opcional aceita JPEG ou PNG de até 2 MB. A prévia exibe o arquivo selecionado e o envio autorizado usa a Images API do LinkedIn. Agenda e vínculo com a fila de aprovação do portal ficam para etapas futuras.

## Validação isolada

Para abrir a tela no próprio computador, execute `node docs/linkedin/run-preview.mjs` e use o endereço e a chave exibidos pelo comando. Essa chave só vale para o servidor local. O servidor escuta em `127.0.0.1` e sempre desativa a publicação real.

Execute `node docs/linkedin/prepare-preview.mjs` da raiz do repositório. O comando monta um diretório temporário com a tela, a API e a dependência do módulo. Para um deploy de prévia, use esse diretório em um projeto Vercel separado e configure apenas `OVC_LINKEDIN_ADMIN_KEY` com um segredo próprio de pelo menos 32 caracteres. O pacote vem sem agendamentos, workflows, vínculo de projeto ou dependências do Instagram. A prévia funciona sem banco e sem autorização do LinkedIn.

Em 08/12/2026, o aplicativo mostrou **Review in progress** para Community Management API (Development). A autorização real e o envio dependem da aprovação.

## Ativação

- Após a aprovação do LinkedIn, obtenha por OAuth um token autorizado por um administrador da página com `w_organization_social`. Configure `OVC_LINKEDIN_ACCESS_TOKEN` somente no servidor. A renovação de token fica fora desta versão.
- Defina `OVC_LINKEDIN_API_VERSION` com uma versão ativa no padrão AAAAMM. A versão fica configurável por causa do ciclo de migração do LinkedIn.
- Aplique `publications.sql` apenas no banco do ambiente isolado. Configure `OVC_LINKEDIN_DB_URL` e `OVC_LINKEDIN_DB_KEY` com as credenciais de servidor desse banco.
- O código bloqueia envios quando `VERCEL_ENV=production`. Para um teste real autorizado em prévia, use `OVC_LINKEDIN_ISOLATED=true` e `OVC_LINKEDIN_LIVE=true` exclusivamente no projeto isolado. Mantenha o envio desativado enquanto a exigência de credenciais sem vencimento estiver em vigor. A API oficial usa credenciais com prazo de validade.

O registro usa a organização e o endereço canônico da matéria como chave única. Resultados incertos e rejeições continuam registrados. Antes de liberar nova tentativa, confirme a ausência do post e analise a causa no registro do ambiente isolado.
