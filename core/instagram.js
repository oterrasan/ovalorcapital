import { createClient } from "@supabase/supabase-js";

const supabase = createClient("https://yntwvfcxjardzafdqanj.supabase.co", process.env.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InludHd2ZmN4amFyZHphZmRxYW5qIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MDM1NTMwMywiZXhwIjoyMDk1OTMxMzAzfQ.BX1N_0wHoICwK5V8-96KXaMMbA8tQManVelxS1-pO40");
const BASE = "https://graph.facebook.com/v25.0";
// 26/09/2026 — Roberto: "não quero mais todo mundo colaborando nos mesmos
// posts, isso está estragando o alcance". Regra nova (substitui a lista fixa
// de 4 perfis em todo post, de 03/09/2026): cada post sai com o
// @ovalorcapital + UM colaborador só.
//   - Reels: sempre @oterrasan, qualquer assunto.
//   - Feed: o dono do assunto (ver COLLAB_POR_ASSUNTO / collaboratorForFeedPost).
// Se Roberto quiser mais alguém num post, ele adiciona manualmente no app.
// 12/11/2026 — Roberto reverteu esse teste pra Reels: "coloque os reels
// para serem enviados em colab para todos os perfis, inclusive o brasil
// ON - coloque aceite automatico pra todos".
// Eu tinha assumido um teto de 3 colaboradores por mídia, baseado só em
// relatos de terceiros (sem doc oficial da Meta) — Roberto contestou,
// correto: ele mesmo já rodou 4 colaboradores fixos em TODO post do OVC
// por quase 3 semanas (03→26/09/2026, ver histórico). Testei contra a
// API real pra confirmar com fato, não suposição: criei um container de
// teste (nunca publicado) com os 5 nomes — resposta real da Meta:
// HTTP 200, {"id":"18609624772065987"}. Sem rejeição nenhuma. O teto de
// 3 não existe de verdade, pelo menos pra esta conta/config.
// 15/12/2026 — Roberto: "REMOVA TODO TIPO DE COLABS DO OVC. Vídeo de reels,
// OVC manda só manda colab pra MIM, @OTERRASAN." Substitui a lista de 4
// perfis de 07/12/2026 — todo Reel do OVC convida SÓ o @oterrasan, mais
// ninguém (nem Brasil ON, nem os outros 3 perfis).
const REEL_COLLABORATORS = ["oterrasan"];
const COLLAB_POR_ASSUNTO = {
  politica: "oterrasan",
  economia: "adriana.ferreirasp",
  financas: "adriana.ferreirasp",
  negocios: "adriana.ferreirasp",
  tecnologia: "adriana.ferreirasp",
  industria: "adriana.ferreirasp",
  "brasil-on": "souabetaferreira",
  familia: "amichelefroes",
  giro: "amichelefroes"
  // esportes, internacional, colunistas, vc e o resto: só o @ovalorcapital.
};
// Crime/polícia vai sempre pro @oterrasan, em qualquer categoria. Mesma lista
// usada pra separar a categoria Polícia no espelho do Brasil ON
// (core/brasilonMirror.js) — manter as duas em sincronia.
// 01/10/2026 — exportada: api/manage.js reaproveita pra classificar
// "polícia" na seleção 60/40 política+polícia vs. resto (ver
// _igAutoProcessAccount). Mesma lista, nenhuma mudança no conteúdo.
export const POLICIA_KW = [
  "polícia", "policial", "delegacia", "delegado", "preso em", "prisão de",
  "foi preso", "detido", "suspeito de", "flagrante", "assalto", "assaltou",
  "roubo", "roubou", "furto", "furtou", "homicídio", "assassinato",
  "assassinado", "tráfico de drogas", "operação policial",
  "investigação criminal", "sequestro", "chacina", "crime organizado",
  "facção", "tiroteio", "baleado", "esfaqueado", "estupro", "feminicídio",
  "corpo encontrado", "mandado de prisão"
];

// 21/12/2026 — Roberto: "QUERO QUE VOCE VOLTE A COLOCAR COLABS NOS POSTS DO
// OVC. MAS EM ORDEM ALEATORIA: ADRIANA, BETA, MICHELE, BRASIL ON,
// ADRIANA, BETA, MICHELE, BRASIL ON... NAO QUERO MAIS PUBLICACOES COM
// VARIOS, APENAS COM 1. POR ENQUANTO EU FICO FORA. SÓ ENTRO EM COLABS QUE
// FOREM REELS." Substitui a trava "return null" de 01/10/2026 (preservada
// em comentário logo abaixo, caso ele peça de volta algum dia). Rotação
// SEQUENCIAL fixa (não sorteio de verdade — ele escreveu a mesma sequência
// de 4 nomes duas vezes seguidas, igual, o que descreve um ciclo
// determinístico de 4, não um shuffle aleatório), persistida em
// config.IG_FEED_COLLAB_NEXT_INDEX (padrão delete+insert já usado em todo
// o projeto — config.key nunca teve constraint unique confirmada em
// produção, nunca usar .upsert(...,{onConflict:"key"}) aqui). oterrasan
// NÃO entra nesta lista de propósito — ele mesmo pediu pra ficar fora do
// feed por enquanto; continua só nos Reels (REEL_COLLABORATORS acima,
// intocado por esta mudança).
const FEED_COLLAB_ROTATION = ["adriana.ferreirasp", "souabetaferreira", "amichelefroes", "obrasilon"];
async function _nextFeedCollabRotation() {
  const KEY = "IG_FEED_COLLAB_NEXT_INDEX";
  let idx = 0;
  try {
    const { data } = await supabase.from("config").select("value").eq("key", KEY).limit(1);
    const parsed = Number.parseInt(data?.[0]?.value, 10);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed < FEED_COLLAB_ROTATION.length) idx = parsed;
  } catch (_) {}
  const nome = FEED_COLLAB_ROTATION[idx];
  const nextIdx = (idx + 1) % FEED_COLLAB_ROTATION.length;
  try {
    await supabase.from("config").delete().eq("key", KEY);
    await supabase.from("config").insert({ key: KEY, value: String(nextIdx), updated_at: new Date().toISOString() });
  } catch (_) {}
  return nome;
}
export async function collaboratorForFeedPost(post) {
  if (!post) return null;
  return await _nextFeedCollabRotation();
  /* histórico — Roberto desligou em 01/10/2026 ("chega de colabs por
  enquanto, no feed... isso está afetando a capacidade de alcance, muitas
  colabs"), atribuição por assunto de 26/09/2026:
  let tags = [];
  if (Array.isArray(post.user_tags)) tags = post.user_tags;
  else { try { tags = JSON.parse(post.user_tags || "[]"); } catch (_) {} }
  tags = (tags || []).map(t => String(t || "").toLowerCase());
  if (!tags.includes("esportes")) {
    const texto = `${post.titulo || ""} ${post.comentario_fixado || ""}`.toLowerCase();
    if (POLICIA_KW.some(kw => texto.includes(kw))) return "oterrasan";
  }
  for (const tag of tags) {
    if (COLLAB_POR_ASSUNTO[tag]) return COLLAB_POR_ASSUNTO[tag];
  }
  return null;
  */
}
// 18/11/2026 — Roberto: "receba collab automática tanto do Brasil On
// quanto do Valor Capital quando o assunto for política, economia,
// finanças ou polícia?" (pro próprio perfil pessoal dele, @oterrasan).
// Diferente de COLLAB_POR_ASSUNTO (26/09/2026, que dividia economia/
// finanças pra @adriana.ferreirasp) — aqui as 4 vão SEMPRE pro
// @oterrasan. Roda independente de collaboratorForFeedPost (ainda
// travada em null desde 01/10/2026) e tem prioridade MENOR que
// collaboratorForColunista (nome do autor de uma coluna pessoal sempre
// ganha de uma regra genérica por assunto) — ver os 2 pontos que
// chamam as duas em api/manage.js.
export function collaboratorForSubject(post) {
  // 07/12/2026 — Roberto: "remova as colabs automáticas com aceite do meu
  // perfil, o @oterrasan, tanto do brasilon quanto do ovalorcapital. Deixe
  // eles produzirem os conteúdos sem as colabs por enquanto, SOMENTE
  // MANTENHA AS COLABS para COLUNISTAS." Zero colaborador por assunto
  // (política/economia/finanças/polícia) — mesmo padrão já usado em
  // collaboratorForFeedPost (01/10/2026, ver acima). collaboratorForColunista
  // (crédito ao autor de uma coluna pessoal) continua intocada — é a única
  // exceção que ele pediu pra manter. É só remover o "return null" abaixo
  // pra reativar esta regra, se ele pedir de volta.
  return null;
  /*
  if (!post) return null;
  let tags = [];
  if (Array.isArray(post.user_tags)) tags = post.user_tags;
  else { try { tags = JSON.parse(post.user_tags || "[]"); } catch (_) {} }
  tags = (tags || []).map(t => String(t || "").toLowerCase());
  if (tags.includes("politica") || tags.includes("economia") || tags.includes("financas")) return "oterrasan";
  if (!tags.includes("esportes")) {
    const texto = `${post.titulo || ""} ${post.comentario_fixado || ""}`.toLowerCase();
    if (POLICIA_KW.some(kw => texto.includes(kw))) return "oterrasan";
  }
  return null;
  */
}

// 16/11/2026 — Roberto: "coloque COLABS automáticas quando conteúdos forem
// de colunistas [...] ele deve receber colab no Instagram quando
// publicarmos a coluna no Instagram." Mapa slug do colunista (mesmo
// subcategoria_slug usado pelo sistema de colunistas — ver
// ALLOWED_COLUNISTAS_SLUGS em api/manage.js, "a posse real de um post é
// subcategoria_slug, não o publish_method") → Instagram REAL da pessoa.
// Só handles que Roberto confirmou de verdade — nunca adivinhado.
// flavio-breghiroli: confirmado por print do perfil real (verificado) em
// 16/11/2026 — @com.flavio.breghiroli.garcia.
// aline-penedo-garcia: confirmado por print do perfil real (verificado,
// 122 mil seguidores) em 23/11/2026 — @alinepenedogarcia.
// roberto-terrasan/beta-ferreira/adriana-ferreira/michele-froiz: mesma
// pessoa dos handles já usados em COLLAB_POR_ASSUNTO/REEL_COLLABORATORS
// acima.
// prof-marcos-pizzolatto: SEM handle confirmado ainda — fica de fora até
// Roberto informar.
// 24/11/2026 — taisa-da-fonseca: @taisadafonseca — não precisou perguntar
// de novo, já estava na própria assinatura de toda coluna dela publicada
// ("Sociedade Fashionista por @taisadafonseca"), confirmado também por link
// clicável real (href="https://www.instagram.com/taisadafonseca") num dos
// posts. Sem conta conectada em ig_accounts — igual Flávio, só recebe a
// marcação de colaborador e aceita manualmente no próprio Instagram dela,
// nunca aceite automático (Roberto foi explícito: "O INSTAGRAM DELA SÓ
// RECEBE COLAB... NAO TEM ACEITE AUTOMATICO").
const COLUNISTA_INSTAGRAM = {
  "roberto-terrasan": "oterrasan",
  "beta-ferreira": "souabetaferreira",
  "adriana-ferreira": "adriana.ferreirasp",
  "michele-froiz": "amichelefroes",
  "flavio-breghiroli": "com.flavio.breghiroli.garcia",
  "aline-penedo-garcia": "alinepenedogarcia",
  "taisa-da-fonseca": "taisadafonseca",
  "simone-benvindo": "simonebenvindo",
  "juliana-simas": "soujulianasimas"
};

// Independente de collaboratorForFeedPost (travada em null desde
// 01/10/2026, ver comentário acima dela) — crédito ao autor de uma coluna
// pessoal é uma regra à parte, roda mesmo com o feed-por-assunto desligado.
// 15/12/2026 — Roberto: "REMOVA TODO TIPO DE COLABS... quando for de algum
// colunista, o colunista recebe a colab, e só ele!!!" Substitui a lista de
// até 3 nomes (colunista+oterrasan+obrasilon, 24/11/2026) — toda coluna
// convida SÓ o colunista dono dela, mais ninguém.
export function collaboratorForColunista(post) {
  if (!post) return [];
  const slug = String(post.subcategoria_slug || "").trim().toLowerCase();
  if (!slug) return [];
  const autor = COLUNISTA_INSTAGRAM[slug];
  return autor ? [String(autor).replace(/^@/, "").toLowerCase()] : [];
}

const DEFAULT_ACCOUNT_USERNAME = "ovalorcapital";
// 22/12/2026 — Roberto: "O meu perfil pessoal, o Oterrasan, não tem aceite
// automático. Ele não recebe e não aceita nada automático. São apenas os
// demais que fazem isso." Bloqueio incondicional, sem brecha nenhuma (nem
// feed_coluna, nem reel) — substitui a trava geral de 15/12/2026 (ver
// histórico de acceptCollabsForMedia logo abaixo) e também a antiga exceção
// REEL_ONLY_AUTO_ACCEPT (12/11/2026, que deixava ele auto-aceitar só em
// Reel) — removida de vez, não existe mais nenhum caso em que @oterrasan
// aceita/curte sozinho. @amichelefroes não precisa de exclusão própria
// aqui: sem conta real em ig_accounts (sem ig_user_id/token, confirmado em
// produção), o lookup abaixo já pula ela sozinho.
const NEVER_AUTO_ACCEPT = new Set(["oterrasan"]);

async function writeLog(level, message) {
  try { await supabase.from("logs").insert({ level, message }); } catch (_) {}
}

// kind: "reel" → sempre @oterrasan. "feed" → opts.collaborators (array —
// usado pelas colunas, ver collaboratorForColunista) tem prioridade; sem
// array, cai pro opts.collaborator único de sempre (assunto/feedPost).
function collaboratorsFor(publisherUsername, kind, opts = {}) {
  const publisher = String(publisherUsername || "").replace(/^@/, "").toLowerCase();
  // 28/09/2026 — Roberto (teste de alcance): quando a conta que posta NÃO é
  // o @ovalorcapital (ex.: @oterrasan, escolhido no admin em "Conta que
  // publica"), o único colaborador é o @ovalorcapital, no feed e nos Reels.
  if (publisher && publisher !== DEFAULT_ACCOUNT_USERNAME && publisher !== "obrasilon") {
    return [DEFAULT_ACCOUNT_USERNAME];
  }
  if (kind === "reel") return REEL_COLLABORATORS.filter(nome => nome !== publisher);
  // 24/11/2026 — opts.collaborators (array, coluna) vence; opts.collaborator
  // (string única, assunto/feedPost) é o fallback de sempre.
  const lista = Array.isArray(opts.collaborators) && opts.collaborators.length
    ? opts.collaborators
    : (opts.collaborator ? [opts.collaborator] : []);
  const nomes = lista
    .map(n => String(n || "").replace(/^@/, "").toLowerCase())
    .filter(n => n && n !== publisher);
  return [...new Set(nomes)];
}

// 28/09/2026 — 🔴 causa real confirmada com dado de produção: publicar do
// @oterrasan (feed ou Reel) falhava 100% das vezes com "User not visible /
// Não é possível marcar o usuário ovalorcapital nesta mídia" (code 210,
// subcode 2207066) — a Meta rejeita a marcação de @ovalorcapital como
// colaborador nessa combinação de contas (falta de relação/permissão de tag
// entre as duas Páginas do lado da Meta; token/escopos do @oterrasan estão
// corretos, testado isolado). Isso não é algo que o código resolve — mas
// travar o post/Reel inteiro por causa só da marcação era o bug real.
// createMediaContainerWithFallback: tenta criar COM o colaborador; se a Meta
// rejeitar especificamente por esse subcode, tenta de novo SEM collaborators
// — o post/Reel sai igual, só sem a marcação. Qualquer outro erro (conta
// sem token, vídeo inválido, cota etc.) propaga normalmente, sem retry.
const COLLAB_TAG_REJECTED_SUBCODE = 2207066;
async function createMediaContainerWithFallback(igUserId, payload, token) {
  const attempt = async (body) => {
    const res = await fetch(`${BASE}/${igUserId}/media`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    return res.json();
  };
  let data = await attempt(payload);
  if (!data.id && payload.collaborators?.length && data?.error?.error_subcode === COLLAB_TAG_REJECTED_SUBCODE) {
    const { collaborators, ...withoutCollab } = payload;
    data = await attempt(withoutCollab);
    if (data.id) {
      data.__collaboratorsSkipped = true;
      try { await writeLog("warn", `[instagram] colaborador @${collaborators.join(",@")} rejeitado pela Meta (subcode ${COLLAB_TAG_REJECTED_SUBCODE}) — publicado sem marcação, conta ${igUserId}`); } catch (_) {}
    }
  }
  return data;
}

function normalizePublishingLimit(raw) {
  const item = Array.isArray(raw?.data) ? raw.data[0] : raw;
  const config = item?.config || {};
  const quotaUsage = Number(item?.quota_usage);
  const quotaTotal = Number(config?.quota_total);
  const quotaDuration = Number(config?.quota_duration);
  return {
    quota_usage: Number.isFinite(quotaUsage) ? quotaUsage : null,
    quota_total: Number.isFinite(quotaTotal) ? quotaTotal : null,
    quota_duration: Number.isFinite(quotaDuration) ? quotaDuration : null,
    quota_remaining: Number.isFinite(quotaUsage) && Number.isFinite(quotaTotal) ? Math.max(0, quotaTotal - quotaUsage) : null
  };
}

async function getAccount(accountId) {
  if (accountId) {
    const { data } = await supabase.from("ig_accounts").select("*").eq("id", accountId).single();
    if (data?.active && data?.token) return data;
  }
  const { data: preferred } = await supabase
    .from("ig_accounts")
    .select("*")
    .eq("active", true)
    .eq("username", DEFAULT_ACCOUNT_USERNAME)
    .not("token", "is", null)
    .limit(1);
  if (preferred?.[0]) return preferred[0];

  const { data } = await supabase
    .from("ig_accounts")
    .select("*")
    .eq("active", true)
    .not("token", "is", null)
    .order("posts_hoje", { ascending: true })
    .limit(1);
  return data?.[0] || null;
}

async function getPublishingLimitForAccount(account) {
  const params = new URLSearchParams({
    fields: "quota_usage,config",
    access_token: account.token
  });
  const res = await fetch(`${BASE}/${account.ig_user_id}/content_publishing_limit?${params}`);
  const data = await res.json();
  if (!res.ok) throw new Error("Erro ao consultar limite de publicação: " + JSON.stringify(data));
  return normalizePublishingLimit(data);
}

export async function getContentPublishingLimit(accountId) {
  const account = await getAccount(accountId);
  if (!account?.ig_user_id || !account?.token) throw new Error("Conta sem ig_user_id ou token para consultar limite");
  return {
    account_id: account.id,
    username: account.username,
    ...(await getPublishingLimitForAccount(account))
  };
}

export async function publish(imageUrl, caption, accountId, opts = {}) {
  const account = await getAccount(accountId);
  if (!account) throw new Error("Nenhuma conta Instagram ativa com token disponível");

  const { ig_user_id, token } = account;
  if (!ig_user_id || !token) throw new Error("Conta sem ig_user_id ou token: " + account.username);

  const limit = await getPublishingLimitForAccount(account);
  if (limit.quota_total !== null && limit.quota_usage !== null && limit.quota_usage >= limit.quota_total) {
    throw new Error(`Limite de publicação do Instagram atingido (${limit.quota_usage}/${limit.quota_total} em ${limit.quota_duration || 86400}s)`);
  }

  // 1. Criar container
  const createPayload = { image_url: imageUrl, caption, access_token: token };
  const collaborators = collaboratorsFor(account.username, "feed", opts);
  if (collaborators.length) {
    createPayload.collaborators = collaborators;
  }
  const createData = await createMediaContainerWithFallback(ig_user_id, createPayload, token);
  if (!createData.id) throw new Error("Erro ao criar container: " + JSON.stringify(createData));

  // 2. Aguardar o processamento da imagem pela Meta
  let containerStatus = null;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 2000));

    const statusRes = await fetch(
      `${BASE}/${createData.id}?fields=status_code,status&access_token=${encodeURIComponent(token)}`
    );
    containerStatus = await statusRes.json();

    if (containerStatus?.status_code === "FINISHED") break;
    if (["ERROR", "EXPIRED"].includes(containerStatus?.status_code)) {
      throw new Error("Erro ao processar container: " + JSON.stringify(containerStatus));
    }
  }

  if (containerStatus?.status_code !== "FINISHED") {
    throw new Error("Tempo esgotado ao processar container: " + JSON.stringify(containerStatus));
  }

  // 3. Publicar
  let pubData = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 3000));

    const pubRes = await fetch(`${BASE}/${ig_user_id}/media_publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ creation_id: createData.id, access_token: token })
    });
    pubData = await pubRes.json();

    if (pubData?.id) break;
    if (pubData?.error?.code !== 9007) break;
  }

  if (!pubData?.id) throw new Error("Erro ao publicar: " + JSON.stringify(pubData));

  // 4. Atualizar contador
  await supabase.from("ig_accounts").update({
    posts_hoje: (account.posts_hoje || 0) + 1,
    ultima_atividade: new Date().toISOString()
  }).eq("id", account.id);

  // 15/12/2026 — acceptCollabsForMedia não aceita/curte mais nada sozinha
  // (ver comentário na própria function) — só registra que o(s) convite(s)
  // já foi(ram) enviado(s). tagConvite fica só pra identificar no log.
  const tagConvite = opts.colunistaCollab ? "feed_coluna" : (opts.subjectCollab ? "feed_subject" : "feed");
  if (collaborators.length && !createData.__collaboratorsSkipped) {
    try { await acceptCollabsForMedia(pubData.id, collaborators, tagConvite); } catch (_) {}
  }

  return { id: pubData.id, account_id: account.id, username: account.username, quota_before: limit };
}

// ══════════════════════════════════════════════════════
// REELS (vídeo) — 07/09/2026, a pedido de Roberto: "construa a automacao
// dos videos". Mesmo client/conta/collaborators/quota de sempre — só o
// media_type e o payload mudam (video_url em vez de image_url). O
// Instagram exige um link DIRETO pro arquivo de vídeo (mp4/mov real,
// hospedado por nós) — nunca uma página/embed do YouTube, que a Meta não
// consegue baixar. Isso é filtrado do lado de quem chama (api/manage.js),
// não aqui — este módulo só publica o que já chegou como video_url direto.
// ══════════════════════════════════════════════════════
export async function createReelContainer(videoUrl, caption, accountId, opts = {}) {
  const account = await getAccount(accountId);
  if (!account) throw new Error("Nenhuma conta Instagram ativa com token disponível");
  const { ig_user_id, token } = account;
  if (!ig_user_id || !token) throw new Error("Conta sem ig_user_id ou token: " + account.username);

  const limit = await getPublishingLimitForAccount(account);
  if (limit.quota_total !== null && limit.quota_usage !== null && limit.quota_usage >= limit.quota_total) {
    throw new Error(`Limite de publicação do Instagram atingido (${limit.quota_usage}/${limit.quota_total} em ${limit.quota_duration || 86400}s)`);
  }

  const createPayload = {
    media_type: "REELS",
    video_url: videoUrl,
    caption,
    access_token: token,
    share_to_feed: opts.shareToFeed !== false
  };
  const collaborators = collaboratorsFor(account.username, "reel");
  if (collaborators.length) createPayload.collaborators = collaborators;
  if (opts.coverUrl) createPayload.cover_url = opts.coverUrl;

  const createData = await createMediaContainerWithFallback(ig_user_id, createPayload, token);
  if (!createData.id) throw new Error("Erro ao criar container de Reel: " + JSON.stringify(createData));

  return { creation_id: createData.id, account_id: account.id, username: account.username, collaboratorsSkipped: Boolean(createData.__collaboratorsSkipped), quota_before: limit };
}

// 18/09/2026 — a pedido de Roberto: "isso não precisa ficar no supabase,
// os reels podem ir só pro instagram". Em vez do método hospedado
// (video_url — a Meta busca o arquivo numa URL pública nossa, hoje
// Supabase Storage, que tem teto de 50MB no projeto), cria o container já
// como upload_type=resumable — a Meta devolve uma URL de rupload própria
// pra receber os bytes DIRETO de quem está rodando o render (o runner do
// GitHub Actions), sem nenhum storage nosso no meio. Documentado como o
// caminho oficial da Meta pra Reels sem hospedagem pública:
// https://developers.facebook.com/docs/instagram-platform/content-publishing/
export async function createReelContainerResumable(caption, accountId, opts = {}) {
  const account = await getAccount(accountId);
  if (!account) throw new Error("Nenhuma conta Instagram ativa com token disponível");
  const { ig_user_id, token } = account;
  if (!ig_user_id || !token) throw new Error("Conta sem ig_user_id ou token: " + account.username);

  const limit = await getPublishingLimitForAccount(account);
  if (limit.quota_total !== null && limit.quota_usage !== null && limit.quota_usage >= limit.quota_total) {
    throw new Error(`Limite de publicação do Instagram atingido (${limit.quota_usage}/${limit.quota_total} em ${limit.quota_duration || 86400}s)`);
  }

  const createPayload = {
    media_type: "REELS",
    upload_type: "resumable",
    caption,
    access_token: token,
    share_to_feed: opts.shareToFeed !== false
  };
  const collaborators = collaboratorsFor(account.username, "reel");
  if (collaborators.length) createPayload.collaborators = collaborators;
  if (opts.coverUrl) createPayload.cover_url = opts.coverUrl;

  const createData = await createMediaContainerWithFallback(ig_user_id, createPayload, token);
  if (!createData.id) throw new Error("Erro ao criar container resumível de Reel: " + JSON.stringify(createData));

  return {
    creation_id: createData.id,
    account_id: account.id,
    username: account.username,
    collaboratorsSkipped: Boolean(createData.__collaboratorsSkipped),
    upload_url: createData.uri || `https://rupload.facebook.com/ig-api-upload/v25.0/${createData.id}`,
    upload_token: token,
    quota_before: limit
  };
}

// Publica um Reel cujo vídeo JÁ foi enviado direto pra Meta (via
// createReelContainerResumable + upload de bytes pro rupload) — nunca cria
// um segundo container, só confirma o processamento e publica.
export async function publishAlreadyUploadedReel(creationId, accountId, opts = {}) {
  let status = null;
  const maxAttempts = opts.maxPollAttempts ?? 5;
  const pollDelayMs = opts.pollDelayMs ?? 3000;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, pollDelayMs));
    status = await checkReelStatus(creationId, accountId);
    if (status?.status_code === "FINISHED") break;
    if (["ERROR", "EXPIRED"].includes(status?.status_code)) {
      throw new Error("Erro ao processar vídeo do Reel: " + JSON.stringify(status));
    }
  }

  if (status?.status_code !== "FINISHED") {
    const err = new Error("Vídeo do Reel ainda em processamento pela Meta — tentar de novo depois: " + JSON.stringify(status));
    err.pending = true;
    err.creation_id = creationId;
    err.account_id = accountId;
    throw err;
  }

  const published = await publishReelContainer(creationId, accountId);
  const collaborators = collaboratorsFor(published.username, "reel");
  if (collaborators.length) {
    try { await acceptCollabsForMedia(published.id, collaborators, "reel"); } catch (_) {}
  }
  return published;
}

export async function checkReelStatus(creationId, accountId) {
  const account = await getAccount(accountId);
  if (!account?.token) throw new Error("Conta sem token para checar status do Reel");
  const statusRes = await fetch(`${BASE}/${creationId}?fields=status_code,status&access_token=${encodeURIComponent(account.token)}`);
  return statusRes.json();
}

export async function publishReelContainer(creationId, accountId) {
  const account = await getAccount(accountId);
  if (!account?.ig_user_id || !account?.token) throw new Error("Conta sem ig_user_id ou token para publicar");

  let pubData = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 3000));
    const pubRes = await fetch(`${BASE}/${account.ig_user_id}/media_publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ creation_id: creationId, access_token: account.token })
    });
    pubData = await pubRes.json();
    if (pubData?.id) break;
    if (pubData?.error?.code !== 9007) break;
  }
  if (!pubData?.id) throw new Error("Erro ao publicar Reel: " + JSON.stringify(pubData));

  await supabase.from("ig_accounts").update({
    posts_hoje: (account.posts_hoje || 0) + 1,
    ultima_atividade: new Date().toISOString()
  }).eq("id", account.id);

  return { id: pubData.id, account_id: account.id, username: account.username };
}

// Cria + aguarda o processamento do vídeo pela Meta (pode levar bem mais
// tempo que uma imagem) + publica, tudo numa chamada só. Se o vídeo ainda
// não tiver terminado de processar dentro do orçamento de polling, lança
// um erro com `.pending=true` — quem chamou decide se tenta de novo depois
// (nunca deixamos a function serverless travada esperando indefinidamente).
export async function publishReel(videoUrl, caption, accountId, opts = {}) {
  const { creation_id, account_id, quota_before } = await createReelContainer(videoUrl, caption, accountId, opts);

  let status = null;
  const maxAttempts = opts.maxPollAttempts ?? 15;
  const pollDelayMs = opts.pollDelayMs ?? 3000;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, pollDelayMs));
    status = await checkReelStatus(creation_id, account_id);
    if (status?.status_code === "FINISHED") break;
    if (["ERROR", "EXPIRED"].includes(status?.status_code)) {
      throw new Error("Erro ao processar vídeo do Reel: " + JSON.stringify(status));
    }
  }

  if (status?.status_code !== "FINISHED") {
    const err = new Error("Vídeo do Reel ainda em processamento pela Meta — tentar de novo depois: " + JSON.stringify(status));
    err.pending = true;
    err.creation_id = creation_id;
    err.account_id = account_id;
    throw err;
  }

  const published = await publishReelContainer(creation_id, account_id);

  // Mesmo aceite instantâneo do feed — ver publish() acima.
  const collaborators = collaboratorsFor(published.username, "reel");
  if (collaborators.length) {
    try { await acceptCollabsForMedia(published.id, collaborators, "reel"); } catch (_) {}
  }

  return { ...published, quota_before };
}

export async function postComment(mediaId, text, token) {
  if (!token) throw new Error("Token ausente para comentar no Instagram");
  const res = await fetch(`${BASE}/${mediaId}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: text, access_token: token })
  });
  const data = await res.json();
  if (!res.ok || !data?.id) throw new Error("Erro ao postar comentário: " + JSON.stringify(data));
  return data;
}

export async function likeMedia(mediaId, accountId) {
  const account = await getAccount(accountId);
  if (!account?.ig_user_id || !account?.token) throw new Error("Conta sem ig_user_id ou token para curtir");

  const res = await fetch(`${BASE}/${account.ig_user_id}/likes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_id: mediaId, access_token: account.token })
  });
  const data = await res.json();
  if (!res.ok || data?.success !== true) throw new Error("Erro ao curtir publicação: " + JSON.stringify(data));
  return data;
}

export async function getCollaborationInvites(accountId) {
  const account = await getAccount(accountId);
  if (!account?.ig_user_id || !account?.token) throw new Error("Conta sem ig_user_id ou token para consultar collabs");

  const params = new URLSearchParams({
    fields: "media_id,media_owner_username,caption,media_url",
    limit: "50",
    access_token: account.token
  });
  const res = await fetch(`${BASE}/${account.ig_user_id}/collaboration_invites?${params}`);
  const data = await res.json();
  if (!res.ok) throw new Error("Erro ao consultar convites de collab: " + JSON.stringify(data));
  return Array.isArray(data?.data) ? data.data : [];
}

export async function acceptCollaborationInvite(mediaId, accountId) {
  const account = await getAccount(accountId);
  if (!account?.ig_user_id || !account?.token) throw new Error("Conta sem ig_user_id ou token para aceitar collab");
  if (!mediaId) throw new Error("Convite de collab sem media_id");

  const res = await fetch(`${BASE}/${account.ig_user_id}/collaboration_invites`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_id: String(mediaId), accept: true, access_token: account.token })
  });
  const data = await res.json();
  if (!res.ok || data?.error) throw new Error("Erro ao aceitar convite de collab: " + JSON.stringify(data));
  return data;
}

// 22/12/2026 — restaurado por pedido explícito de Roberto ("as colabs devem
// voltar a aceitarem e curtirem automaticamente"), com @oterrasan sempre
// excluído (ver NEVER_AUTO_ACCEPT acima) — substitui a trava geral de
// 15/12/2026 ("REMOVA TODO TIPO DE COLABS... sem aceite automático"), que
// fica preservada aqui só como histórico:
//   async function acceptCollabsForMedia(mediaId, invitedUsernames, tag) {
//     const usernames = (invitedUsernames || [])
//       .map(raw => String(raw || "").replace(/^@/, "").toLowerCase())
//       .filter(Boolean);
//     ... writeLog(...); return usernames.map(u => ({username:u, accepted:false, liked:false, pending_manual:true}));
//   }
// Retry de accept (0/5s/15s/30s) e de like (2s/5s/10s, só depois de aceitar
// — a Meta rejeita like imediato após accept, erro code=100/subcode=33,
// confirmado contra produção em 24/09/2026) herdados do mecanismo que já
// rodou de verdade entre 17/09 e 15/12/2026.
async function acceptCollabsForMedia(mediaId, invitedUsernames, tag) {
  const attempts = [0, 5000, 15000, 30000];
  const likeAttempts = [2000, 5000, 10000];
  const jobs = (invitedUsernames || []).map(async (raw) => {
    const username = String(raw || "").replace(/^@/, "").toLowerCase();
    // 28/09/2026 — convite pro próprio @ovalorcapital (post/Reel publicado
    // por outra conta, ex.: @oterrasan): sempre aceita sozinho e curte, no
    // feed e nos Reels.
    const conviteParaOvc = username === DEFAULT_ACCOUNT_USERNAME;
    if (!conviteParaOvc && NEVER_AUTO_ACCEPT.has(username)) {
      return { username, skipped: true, reason: "perfil_com_aceite_manual" };
    }
    try {
      const { data: acc } = await supabase
        .from("ig_accounts")
        .select("id")
        .eq("username", username)
        .eq("active", true)
        .not("token", "is", null)
        .limit(1)
        .maybeSingle();
      if (!acc?.id) return { username, skipped: true, reason: "conta_nao_encontrada_ou_sem_token" };

      let accepted = false, lastError = null;
      for (const delay of attempts) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        try { await acceptCollaborationInvite(mediaId, acc.id); accepted = true; break; }
        catch (e) { lastError = e?.message || String(e); }
      }

      let liked = false, likeError = null;
      if (accepted) {
        for (const delay of likeAttempts) {
          await new Promise(resolve => setTimeout(resolve, delay));
          try { await likeMedia(mediaId, acc.id); liked = true; break; }
          catch (e) { likeError = e?.message || String(e); }
        }
      }

      await writeLog(
        accepted && (liked || !likeError) ? "info" : "error",
        `[ig-collab-instant] @${username} media=${mediaId} (${tag}) accepted=${accepted}${liked ? " liked" : ""}${accepted ? "" : ` erro=${lastError}`}${accepted && !liked && likeError ? ` like_erro=${likeError}` : ""}`
      );
      return { username, accepted, liked, error: accepted ? null : lastError, like_error: likeError };
    } catch (e) {
      return { username, ok: false, error: e?.message || String(e) };
    }
  });
  return Promise.all(jobs);
}

export { getAccount };
