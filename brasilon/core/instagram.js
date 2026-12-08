// Brasil ON — client da Graph API do Instagram.
// Adaptado de core/instagram.js (raiz, OVC) pro caso mais simples do
// Brasil ON: uma única conta (@obrasilon, tabela ig_accounts do MESMO
// Supabase, discriminada por username — ver brasilon/api/manage.js
// getInstagramAccount()), sem lógica de escolha entre várias contas.
//
// Collab: Roberto, 03/09/2026, direto no chat, assim que a imagem foi
// aprovada: "os posts do brasil on, TODOS em collabs com o @oterrasan".
// 08/09/2026 — Roberto pediu explicitamente: "Brasilon - deve enviar
// convite para colaboracao para as mesmas contas qiue o OVC envia quando
// posta. todas elas" — mesma lista de 4 do OVC (core/instagram.js, raiz),
// duplicada aqui de propósito (zero import cruzado entre OVC e Brasil ON,
// mesma regra de sempre).
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://yntwvfcxjardzafdqanj.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InludHd2ZmN4amFyZHphZmRxYW5qIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MDM1NTMwMywiZXhwIjoyMDk1OTMxMzAzfQ.BX1N_0wHoICwK5V8-96KXaMMbA8tQManVelxS1-pO40";
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
const BASE = "https://graph.facebook.com/v25.0";
const USERNAME = "obrasilon";
// 12/11/2026 — reduzido pra 3 mais cedo hoje por engano (eu tinha assumido
// um teto de 3 colaboradores por mídia, baseado só em pesquisa de
// terceiros). Roberto contestou e testei contra a API real: container de
// teste com 5 nomes (ver core/instagram.js, raiz, mesmo dia) voltou
// HTTP 200 sem nenhuma rejeição — não existe esse teto. Revertido pros 4
// nomes originais (os mesmos que já rodaram em produção, 03→26/09/2026,
// sem nenhum problema).
// 07/12/2026 — Roberto: "remova as colabs automáticas com aceite do meu
// perfil, o @oterrasan, tanto do brasilon quanto do ovalorcapital. Deixe
// eles produzirem os conteúdos sem as colabs por enquanto, SOMENTE
// MANTENHA AS COLABS para COLUNISTAS." @oterrasan removido desta lista —
// nenhum post do Brasil ON (feed ou Reel) convida/marca ele mais. Brasil
// ON não tem categoria de colunista própria, então não há exceção a
// preservar aqui (diferente do OVC, que mantém collaboratorForColunista
// intocada em core/instagram.js, raiz).
const DEFAULT_COLLABORATORS = ["souabetaferreira", "adriana.ferreirasp", "amichelefroes"];
// 12/11/2026 (1ª rodada, ERRADA — corrigida no mesmo dia) — tirei o
// oterrasan desta lista achando que devia auto-aceitar SEMPRE (feed e
// reel). Roberto corrigiu com força: feed do Brasil ON (e do OVC) NUNCA
// pode auto-aceitar pro perfil pessoal dele, só Reel. Michele é a única
// exceção incondicional (sempre manual, feed e reel).
const NEVER_AUTO_ACCEPT = new Set(["amichelefroes"]);
// 12/11/2026 (correção, mesmo dia) — mesmo ajuste feito em core/instagram.js
// (raiz, OVC), duplicado aqui de propósito. Roberto: "a bosta do meu
// perfil pessoal não deve aceitar colabs automaticamente do Brasil ON e
// nem do OVC, só quando for vídeo". oterrasan auto-aceita+curte SÓ em
// Reel — em feed o convite fica pra aceite manual no app.
const REEL_ONLY_AUTO_ACCEPT = new Set(["oterrasan"]);

async function writeLog(level, message) {
  try { await supabase.from("logs").insert({ level, message }); } catch (_) {}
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

export async function getAccount() {
  const { data, error } = await supabase.from("ig_accounts")
    .select("*")
    .eq("username", USERNAME)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

async function getPublishingLimitForAccount(account) {
  const params = new URLSearchParams({ fields: "quota_usage,config", access_token: account.token });
  const res = await fetch(`${BASE}/${account.ig_user_id}/content_publishing_limit?${params}`);
  const data = await res.json();
  if (!res.ok) throw new Error("Erro ao consultar limite de publicação: " + JSON.stringify(data));
  return normalizePublishingLimit(data);
}

export async function getContentPublishingLimit() {
  const account = await getAccount();
  if (!account?.ig_user_id || !account?.token) throw new Error("Conta @obrasilon sem ig_user_id ou token para consultar limite");
  return { username: account.username, ...(await getPublishingLimitForAccount(account)) };
}

// 18/11/2026 — Roberto: "receba collab automática tanto do Brasil On
// quanto do Valor Capital quando o assunto for política, economia,
// finanças ou polícia?" (pro @oterrasan). O Brasil On já taggeava
// oterrasan em TODO post (DEFAULT_COLLABORATORS acima) — faltava só o
// aceite automático nessas 2 categorias reais do Brasil On (economia e
// finanças nunca existem aqui, ver classificar() em brasilon/api/
// manage.js — a regra já cobre as 4 sem precisar de caso especial).
// opts.subjectCollab é calculado por quem chama (_igPublicarPost, que
// tem post.categoria à mão) e vira a tag "feed_subject" — mesmo padrão
// já usado pra feed_coluna no OVC (core/instagram.js, raiz).
export async function publish(imageUrl, caption, opts = {}) {
  const account = await getAccount();
  if (!account) throw new Error("Conta @obrasilon não cadastrada em ig_accounts");
  const { ig_user_id, token } = account;
  if (!ig_user_id || !token) throw new Error("Conta @obrasilon sem ig_user_id ou token");

  const limit = await getPublishingLimitForAccount(account);
  if (limit.quota_total !== null && limit.quota_usage !== null && limit.quota_usage >= limit.quota_total) {
    throw new Error(`Limite de publicação do Instagram atingido (${limit.quota_usage}/${limit.quota_total} em ${limit.quota_duration || 86400}s)`);
  }

  // 1. Criar container
  const createRes = await fetch(`${BASE}/${ig_user_id}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_url: imageUrl, caption, access_token: token, collaborators: DEFAULT_COLLABORATORS })
  });
  const createData = await createRes.json();
  if (!createData.id) throw new Error("Erro ao criar container: " + JSON.stringify(createData));

  // 2. Aguardar processamento da Meta
  let containerStatus = null;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 2000));
    const statusRes = await fetch(`${BASE}/${createData.id}?fields=status_code,status&access_token=${encodeURIComponent(token)}`);
    containerStatus = await statusRes.json();
    if (containerStatus?.status_code === "FINISHED") break;
    if (["ERROR", "EXPIRED"].includes(containerStatus?.status_code)) {
      throw new Error("Erro ao processar container: " + JSON.stringify(containerStatus));
    }
  }
  if (containerStatus?.status_code !== "FINISHED") {
    throw new Error("Tempo esgotado ao processar container: " + JSON.stringify(containerStatus));
  }

  // 3. Publicar (retry em 9007 — Meta ainda processando, mesmo padrão do OVC)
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

  await supabase.from("ig_accounts").update({
    posts_hoje: (account.posts_hoje || 0) + 1,
    ultima_atividade: new Date().toISOString()
  }).eq("id", account.id);

  // Aceitar na hora os convites de collab que ACABAMOS de enviar —
  // 17/09/2026, mesmo mecanismo do OVC (ver core/instagram.js, raiz).
  const tagConvite = opts.subjectCollab ? "feed_subject" : "feed";
  try { await acceptCollabsForMedia(pubData.id, DEFAULT_COLLABORATORS, tagConvite); } catch (_) {}

  return { id: pubData.id, username: account.username, quota_before: limit };
}

// REELS (vídeo) — 07/09/2026, mesmo mecanismo do OVC (core/instagram.js,
// raiz), adaptado ao estilo de conta única já usado neste arquivo. O
// Instagram exige video_url DIRETO pro arquivo (nunca link/embed do
// YouTube) — o filtro disso fica em quem chama (brasilon/api/manage.js),
// não aqui.
export async function publishReel(videoUrl, caption) {
  const account = await getAccount();
  if (!account) throw new Error("Conta @obrasilon não cadastrada em ig_accounts");
  const { ig_user_id, token } = account;
  if (!ig_user_id || !token) throw new Error("Conta @obrasilon sem ig_user_id ou token");

  const limit = await getPublishingLimitForAccount(account);
  if (limit.quota_total !== null && limit.quota_usage !== null && limit.quota_usage >= limit.quota_total) {
    throw new Error(`Limite de publicação do Instagram atingido (${limit.quota_usage}/${limit.quota_total} em ${limit.quota_duration || 86400}s)`);
  }

  // 1. Criar container de Reel
  const createRes = await fetch(`${BASE}/${ig_user_id}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_type: "REELS", video_url: videoUrl, caption, share_to_feed: true, access_token: token, collaborators: DEFAULT_COLLABORATORS })
  });
  const createData = await createRes.json();
  if (!createData.id) throw new Error("Erro ao criar container de Reel: " + JSON.stringify(createData));

  // 2. Aguardar processamento do vídeo pela Meta (mais lento que imagem)
  let containerStatus = null;
  for (let attempt = 0; attempt < 15; attempt += 1) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 3000));
    const statusRes = await fetch(`${BASE}/${createData.id}?fields=status_code,status&access_token=${encodeURIComponent(token)}`);
    containerStatus = await statusRes.json();
    if (containerStatus?.status_code === "FINISHED") break;
    if (["ERROR", "EXPIRED"].includes(containerStatus?.status_code)) {
      throw new Error("Erro ao processar vídeo do Reel: " + JSON.stringify(containerStatus));
    }
  }
  if (containerStatus?.status_code !== "FINISHED") {
    const err = new Error("Vídeo do Reel ainda em processamento pela Meta — tentar de novo depois: " + JSON.stringify(containerStatus));
    err.pending = true;
    throw err;
  }

  // 3. Publicar (retry em 9007 — Meta ainda processando, mesmo padrão do OVC)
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
  if (!pubData?.id) throw new Error("Erro ao publicar Reel: " + JSON.stringify(pubData));

  await supabase.from("ig_accounts").update({
    posts_hoje: (account.posts_hoje || 0) + 1,
    ultima_atividade: new Date().toISOString()
  }).eq("id", account.id);

  // Mesmo aceite instantâneo do feed — ver publish() acima.
  try { await acceptCollabsForMedia(pubData.id, DEFAULT_COLLABORATORS, "reel"); } catch (_) {}

  return { id: pubData.id, username: account.username, quota_before: limit };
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

// 08/09/2026 — Roberto: "precisa que tenha a curtida automatica, igual o
// ovc". Réplica exata de likeMedia() em core/instagram.js (raiz), adaptada
// pra conta única (@obrasilon) — mesmo endpoint, mesmo formato de payload.
export async function likeMedia(mediaId) {
  const account = await getAccount();
  if (!account?.ig_user_id || !account?.token) throw new Error("Conta @obrasilon sem ig_user_id ou token para curtir");

  const res = await fetch(`${BASE}/${account.ig_user_id}/likes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_id: mediaId, access_token: account.token })
  });
  const data = await res.json();
  if (!res.ok || data?.success !== true) throw new Error("Erro ao curtir publicação: " + JSON.stringify(data));
  return data;
}

// 17/09/2026 — mesma dupla de funções de core/instagram.js (raiz, OVC),
// duplicada aqui de propósito (zero import cruzado entre os portais).
async function acceptCollaborationInvite(mediaId, accountId) {
  const { data: acc } = await supabase.from("ig_accounts").select("ig_user_id,token").eq("id", accountId).limit(1).maybeSingle();
  if (!acc?.ig_user_id || !acc?.token) throw new Error("Conta sem ig_user_id ou token para aceitar collab");
  if (!mediaId) throw new Error("Convite de collab sem media_id");

  const res = await fetch(`${BASE}/${acc.ig_user_id}/collaboration_invites`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_id: String(mediaId), accept: true, access_token: acc.token })
  });
  const data = await res.json();
  if (!res.ok || data?.error) throw new Error("Erro ao aceitar convite de collab: " + JSON.stringify(data));
  return data;
}

async function likeMediaByAccountId(mediaId, accountId) {
  const { data: acc } = await supabase.from("ig_accounts").select("ig_user_id,token").eq("id", accountId).limit(1).maybeSingle();
  if (!acc?.ig_user_id || !acc?.token) throw new Error("Conta sem ig_user_id ou token para curtir");
  const res = await fetch(`${BASE}/${acc.ig_user_id}/likes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_id: mediaId, access_token: acc.token })
  });
  const data = await res.json();
  if (!res.ok || data?.success !== true) throw new Error("Erro ao curtir publicação: " + JSON.stringify(data));
  return data;
}

// Aceite instantâneo pra invite que NÓS MESMOS acabamos de criar (via
// `collaborators` em publish/publishReel acima). Vai direto no accept por
// media_id — sem listar convites primeiro, já sabemos quem foi convidado.
// Contas em PARALELO. Best-effort completo — nenhum erro aqui escapa pra
// quem chamou.
// 24/09/2026 — mesmo fix do OVC (core/instagram.js, raiz), duplicado aqui
// de propósito: a curtida disparava sem nenhum retry logo após o accept,
// e a Meta rejeitava (code=100 error_subcode=33, "objeto ainda não
// propagado") quando o accept acertava de primeira — confirmado com dado
// real contra @adriana.ferreirasp. Fix: mesma lógica de retry-com-espera
// que o accept já tinha, aplicada também na curtida.
async function acceptCollabsForMedia(mediaId, invitedUsernames, tag) {
  const attempts = [0, 5000, 15000, 30000];
  const likeAttempts = [2000, 5000, 10000];
  const jobs = (invitedUsernames || []).map(async (raw) => {
    const username = String(raw || "").replace(/^@/, "").toLowerCase();
    // 12/11/2026 — bloqueio da Michele incondicional agora (sem o "só fora
    // de reels" de antes) — ela continua TAGGED (DEFAULT_COLLABORATORS
    // acima), mas nunca aceita/curte sozinha, em feed nem em reel.
    if (NEVER_AUTO_ACCEPT.has(username)) {
      return { username, skipped: true, reason: "nunca_aceita_automatico" };
    }
    // 12/11/2026 — oterrasan só auto-aceita em Reel. Em post de FEED do
    // Brasil ON o convite fica pra aceite manual no app.
    // 18/11/2026 — exceto quando a categoria é política/polícia
    // (tag==="feed_subject", mesma regra do OVC — ver publish() acima).
    if (tag !== "reel" && tag !== "feed_subject" && REEL_ONLY_AUTO_ACCEPT.has(username)) {
      return { username, skipped: true, reason: "feed_aceite_manual" };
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
          try { await likeMediaByAccountId(mediaId, acc.id); liked = true; break; }
          catch (e) { likeError = e?.message || String(e); }
        }
      }

      await writeLog(
        accepted && (liked || !likeError) ? "info" : "error",
        `[bon-ig-collab-instant] @${username} media=${mediaId} (${tag}) accepted=${accepted}${liked ? " liked" : ""}${accepted ? "" : ` erro=${lastError}`}${accepted && !liked && likeError ? ` like_erro=${likeError}` : ""}`
      );
      return { username, accepted, liked, error: accepted ? null : lastError, like_error: likeError };
    } catch (e) {
      return { username, ok: false, error: e?.message || String(e) };
    }
  });
  return Promise.all(jobs);
}
