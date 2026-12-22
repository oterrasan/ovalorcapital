const DEFAULT_SOURCES = ["ovalorcapital", "obrasilon"];
const DEFAULT_RECIPIENTS = ["souabetaferreira", "adriana.ferreirasp", "amichelefroes", "obrasilon"];
// 22/12/2026 — Roberto: "O meu perfil pessoal, o Oterrasan, não tem aceite
// automático. Ele não recebe e não aceita nada automático. São apenas os
// demais que fazem isso." Exclusão incondicional, sem exceção de tag (nem
// feed_coluna, nem reel) — @oterrasan sempre aceita manualmente, no app.
// @amichelefroes não precisa de exclusão própria aqui: sem conta real
// configurada em ig_accounts (sem ig_user_id/token), o lookup em
// acceptCollabsForMedia() já pula ela sozinho ("conta_nao_encontrada_ou_sem_token").
const NEVER_AUTO_ACCEPT = new Set(["oterrasan"]);

export function normalizeInstagramUsername(value) {
  return String(value || "").trim().replace(/^@+/, "").toLowerCase();
}

function uniqueUsernames(values) {
  return [...new Set((Array.isArray(values) ? values : []).map(normalizeInstagramUsername).filter(Boolean))];
}

export function normalizeCollabPolicy(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  const sources = Array.isArray(value.sources) ? value.sources : DEFAULT_SOURCES;
  const recipients = Array.isArray(value.recipients) ? value.recipients : DEFAULT_RECIPIENTS;
  return {
    sources: uniqueUsernames(sources).filter(username => DEFAULT_SOURCES.includes(username)),
    recipients: uniqueUsernames(recipients)
      .filter(username => !NEVER_AUTO_ACCEPT.has(username)),
    autoLike: value.autoLike !== false
  };
}

// 22/12/2026 — restaurado por pedido explícito de Roberto ("as colabs devem
// voltar a aceitarem e curtirem automaticamente"), com @oterrasan sempre
// excluído (ver NEVER_AUTO_ACCEPT acima). Este é o mecanismo de rede de
// segurança por polling (handleIgCollabAutoProcess em api/manage.js) — o
// caminho principal, quase instantâneo, é acceptCollabsForMedia() em
// core/instagram.js, chamado na hora da publicação.
export function shouldAutoAcceptCollab({ recipient, source, policy } = {}) {
  const normalized = normalizeCollabPolicy(policy);
  const recipientUsername = normalizeInstagramUsername(recipient);
  const sourceUsername = normalizeInstagramUsername(source);
  if (!recipientUsername || !sourceUsername || NEVER_AUTO_ACCEPT.has(recipientUsername)) return false;
  return normalized.recipients.includes(recipientUsername) && normalized.sources.includes(sourceUsername);
}

export const COLLAB_POLICY_DEFAULTS = Object.freeze({
  sources: DEFAULT_SOURCES,
  recipients: DEFAULT_RECIPIENTS,
  autoLike: true
});
