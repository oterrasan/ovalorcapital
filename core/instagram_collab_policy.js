const DEFAULT_SOURCES = ["ovalorcapital", "obrasilon"];
// 26/09/2026 — @amichelefroes passa a aceitar manualmente (perfil ainda não
// configurado), igual ao @oterrasan.
const DEFAULT_RECIPIENTS = ["souabetaferreira", "adriana.ferreirasp"];
const NEVER_AUTO_ACCEPT = new Set(["oterrasan", "amichelefroes"]);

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

// 15/12/2026 — Roberto: "REMOVA TODO TIPO DE COLABS DO OVC [...] E sem
// aceite automático. Eu aceito quando quiser." Este era o OUTRO mecanismo de
// aceite automático (rede de segurança por polling, ver
// handleIgCollabAutoProcess em api/manage.js) — sem desligar ele também,
// a automação continuaria aceitando convite sozinha por aqui mesmo depois
// de zerar o aceite instantâneo em core/instagram.js. Sempre false agora,
// não importa o que a config (IG_COLLAB_AUTO_ACCEPT_ENABLED/_POLICY) tenha
// guardado — nenhum convite é mais aceito automaticamente por nenhum
// caminho. Aceite sempre manual, no app.
export function shouldAutoAcceptCollab() {
  return false;
}

export const COLLAB_POLICY_DEFAULTS = Object.freeze({
  sources: DEFAULT_SOURCES,
  recipients: DEFAULT_RECIPIENTS,
  autoLike: true
});
