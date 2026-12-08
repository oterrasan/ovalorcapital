# LinkedIn editorial do O Valor Capital

O módulo fica em `/admin/linkedin/`. A rota usa uma chave própria e a página de destino é O Valor Capital. A versão inicial prepara e envia manualmente uma matéria por vez, no formato artigo com título, descrição e link com UTM. Agenda, capa de artigo e vínculo com a fila de aprovação do portal ficam para etapas futuras.

## Validação isolada

Configure `OVC_LINKEDIN_ADMIN_KEY` com um segredo aleatório de ao menos 32 caracteres no ambiente separado. O modo de prévia monta o conteúdo localmente. Preserve a desativação de publicação durante a validação e use um ambiente sem os agendamentos da produção.

## Ativação

- Registre o aplicativo no LinkedIn Developers, verifique o vínculo com a página O Valor Capital e solicite acesso à Community Management API.
- Após a aprovação do LinkedIn, obtenha por OAuth um token autorizado por um administrador da página com `w_organization_social`. Configure `OVC_LINKEDIN_ACCESS_TOKEN` somente no servidor. A renovação de token fica fora desta versão.
- Defina `OVC_LINKEDIN_API_VERSION` com uma versão ativa no padrão AAAAMM. A versão fica configurável por causa do ciclo de migração do LinkedIn.
- Aplique `publications.sql` apenas no banco do ambiente isolado. Configure `OVC_LINKEDIN_DB_URL` e `OVC_LINKEDIN_DB_KEY` com as credenciais de servidor desse banco.
- Para permitir envios, configure `OVC_LINKEDIN_LIVE=true` após validar as etapas anteriores e obter acesso adequado para produção.

O registro usa a organização e o endereço canônico da matéria como chave única. Resultados incertos e rejeições continuam registrados. Antes de liberar nova tentativa, confirme a ausência do post e analise a causa no registro do ambiente isolado.
