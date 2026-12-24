// Brasil ON — administração mínima.
// action=sync: copia pra brasilon_posts os posts do OVC (mesmo Supabase)
// que são brasil-on/política/futebol e publicado, sempre automático (Roberto,
// 25/08/2026: "MESMA LOGICA, AUTOMATICO"), sem fila de aprovação própria.
//
// Motor de publicação no Instagram (03/09/2026) — core/instagram.js e
// core/instagram_image.js (ambos dentro de brasilon/, zero import cruzado
// com o OVC) são importados de forma DINÂMICA aqui, nunca estática — mesmo
// padrão obrigatório já estabelecido no incidente de 31/08/2026 (sharp,
// dependência nativa, derrubou TODO api/manage.js do OVC quando importado
// no topo do arquivo). Se esses 2 módulos falharem ao carregar, só a ação
// de publicar no Instagram quebra — o resto do arquivo (sync/status/config)
// continua funcionando.
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://yntwvfcxjardzafdqanj.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InludHd2ZmN4amFyZHphZmRxYW5qIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MDM1NTMwMywiZXhwIjoyMDk1OTMxMzAzfQ.BX1N_0wHoICwK5V8-96KXaMMbA8tQManVelxS1-pO40";
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// 14/11/2026 — Interruptor Geral, a pedido explícito de Roberto: "um
// interruptor... capaz de parar TODO O SISTEMA e LIGAR todo o sistema".
// Mesma chave/helper duplicado em api/manage.js e api/run_portal.js do
// OVC (zero import cruzado — mesmo Supabase, convenção já usada no
// projeto). Fail-closed em erro de leitura. Cobre: feed automático
// (readInstagramConfig) e o sync (mirror dos posts do OVC). Reels do
// Brasil ON são renderizados/publicados pelo pipeline do OVC (ver
// handleReelsRenderJob/handleReelsAutoPublish em api/manage.js da raiz
// — já cobertos lá por este mesmo interruptor), nunca por este arquivo
// (reels_publish/reels_auto_publish aqui são stub morto de propósito).
async function sistemaGeralLigado() {
  try {
    const { data } = await supabase.from("config").select("value").eq("key", "SISTEMA_LIGADO").limit(1);
    return !(data && data[0] && data[0].value === "off");
  } catch (_) { return false; }
}

let _modInstagram = null;
let _modInstagramImage = null;
async function _loadInstagram() { return _modInstagram || (_modInstagram = await import("../core/instagram.js")); }
async function _loadInstagramImage() { return _modInstagramImage || (_modInstagramImage = await import("../core/instagram_image.js")); }

const PASS = "ovc-admin-2026-secreto";
const SYNC_LOOKBACK_HORAS = 72;
const SYNC_LIMIT = 200;
const INSTAGRAM_USERNAME = "obrasilon";
// 08/09/2026 — Roberto: "brasilON - SO POSTA MATERIA DAS CATEGORIAS GIRO,
// BRASILON, ESPORTES" (Instagram do Brasil ON). "giro" adicionada como
// categoria válida aqui (é a categoria "Giro" do OVC — famosos/bastidores/
// entretenimento, ver api/run_portal.js salvarFofocas() na raiz — agora
// espelhada pro Brasil ON via classificar() e core/brasilonMirror.js).
// O default de categorias do Instagram (ver readInstagramConfig()) e o
// valor já salvo em config.BON_IG_CATEGORIES foram atualizados pra
// ["giro","brasil-on","futebol"] — política e polícia saem do Instagram
// do Brasil ON (continuam normalmente no site, isso é só sobre o que a
// automação de Instagram publica). INSTAGRAM_CATEGORIES continua listando
// TODAS as categorias válidas do Brasil ON (é usada como allowlist pra
// validar o que o admin pode salvar em BON_IG_CATEGORIES) — "politica" e
// "policia" continuam aqui por esse motivo, só não fazem mais parte do
// default habilitado.
const INSTAGRAM_CATEGORIES = ["politica", "policia", "brasil-on", "futebol", "giro"];
const INSTAGRAM_DEFAULT_CATEGORIES = ["giro", "brasil-on", "futebol"];
const INSTAGRAM_CONFIG_KEYS = [
  "BON_IG_ENABLED", "BON_IG_INTERVAL", "BON_IG_DAILY_LIMIT",
  "BON_IG_CATEGORIES", "BON_IG_LAYOUT_READY", "BON_IG_LAYOUT_VERSION"
];
const SITE_BASE = "https://www.obrasilon.com.br";
// Janela ativa de publicação — mesmo padrão já usado pro OVC, mantido em
// sincronia com api/manage.js (raiz). Sem cron nativo com opção de timezone
// (Vercel não tem — confirmado 30/08/2026), então o cálculo é sempre em
// UTC-3 manual.
// 04/09/2026 — Roberto pediu pausa de almoço: ativo 9h-12h BRT, pausa
// 12h-13h BRT, ativo de novo 13h-22h BRT (corte seco às 22h).
// 04/09/2026 (mesmo dia, correção) — Roberto errou o horário na primeira
// vez: o retorno correto é 14h00, não 13h00, e vale pras DUAS automações
// (OVC e Brasil ON — ver api/manage.js na raiz, atualizado junto).
// 04/09/2026 (mesmo dia, 3º ajuste) — Roberto postergou só o OVC (15h00
// lá); Brasil ON continuou aqui, sem mudança (14h00).
// 08/09/2026 — Roberto pediu de novo, RESSINCRONIZANDO as duas automações
// (OVC e Brasil ON): ativo 07h-12h BRT, pausa 12h-14h BRT, ativo de novo
// 14h-22h BRT (corte seco às 22h). Só o início da manhã mudou (9→7);
// pausa/retorno/corte já eram 12/14/22 aqui.
// 10/09/2026 (manhã) — janela 08h-12h/14h30-19h BRT — SUBSTITUÍDA no mesmo dia.
// 10/09/2026 (tarde) — Roberto: "pause as automações dos Instagrams /
// retorne as 14hrs apenas". Janela única, sem bloco de manhã nem pausa de
// meio-dia: ativo 14h-19h BRT (corte seco às 19h). ver api/manage.js
// (raiz, OVC), atualizado junto no mesmo pedido.
// 11/09/2026 — Roberto: "voce só ligou as janelas da tarde. e esqueceu as
// da manha. comecam as 08hrs e param meio dia. retornam as 14h00" — o
// bloco da manhã (removido por engano em 10/09/2026 tarde) volta a
// existir. ESTADO ATUAL, vigente: ativo 08h-12h BRT, pausa 12h-14h BRT,
// ativo de novo 14h-19h BRT (corte seco às 19h). Ver api/manage.js (raiz,
// OVC), atualizado junto no mesmo pedido.
// 24/12/2026 — Roberto: "Programe as automacoes para funcionarem em um
// novo horario de janelas, ambos, brasilon e ovalorcapital, ligando
// 08h00 - parando 18hrs, intervalo de publicacao de meia em meia hora."
// SUBSTITUI a janela anterior (08h-12h/pausa 12h-14h/14h-19h): vira
// janela ÚNICA, sem pausa de almoço — mesmo formato já usado no OVC
// desde 01/10/2026 (api/manage.js, raiz). Cobre feed E Reels: esta
// mesma função é usada pelos dois (ver handleInstagramAutoPublish e o
// handler de Reels, linha ~1123).
const IG_AUTO_JANELA_ATIVA_INICIO_BRT_MIN = 8 * 60;   // 08:00 BRT
const IG_AUTO_JANELA_ATIVA_FIM_BRT_MIN = 18 * 60;     // corte seco às 18:00 BRT, sem pausa
function _igAutoDentroDaJanelaAtiva() {
  const nowBRT = new Date(Date.now() - 3 * 3600 * 1000);
  const minutosBRT = nowBRT.getUTCHours() * 60 + nowBRT.getUTCMinutes();
  return minutosBRT >= IG_AUTO_JANELA_ATIVA_INICIO_BRT_MIN && minutosBRT < IG_AUTO_JANELA_ATIVA_FIM_BRT_MIN;
}
function _igAutoDiaBRT() {
  const brt = new Date(Date.now() - 3 * 3600 * 1000);
  return brt.toISOString().slice(0, 10).replace(/-/g, "");
}
// 04/09/2026 — Roberto foi explícito: "SÓ PODE PUBLICAR O QUE FOR NOTICIA
// DO DIA". Mesma função acima, mas pra uma data qualquer (published_at de
// um post) — usada pra travar a automação em só publicar conteúdo cujo
// published_at cai no MESMO dia calendário BRT de hoje. Sem isso, o fix da
// janela de 500 recentes (ver handleInstagramAutoPublish) resolvia o
// travamento eterno, mas ainda deixava aberto postar backlog de dias
// anteriores se o topo da janela estivesse todo carimbado.
function _igAutoDiaBRTDe(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const brt = new Date(ms - 3 * 3600 * 1000);
  return brt.toISOString().slice(0, 10).replace(/-/g, "");
}

export default async function handler(req, res) {
  // CORS liberado — o admin único do OVC (ovalorcapital.com.br) chama esta
  // rota de outro domínio pra mostrar status/disparar sync do Brasil ON.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const action = String(req.query.action || req.body?.action || "");

  if (action === "sync") {
    if (req.query.pass !== PASS && req.body?.pass !== PASS) return res.status(403).json({ error: "acesso negado" });
    return handleSync(req, res);
  }

  if (action === "status") {
    if (req.query.pass !== PASS) return res.status(403).json({ error: "acesso negado" });
    return handleStatus(req, res);
  }

  // 02/12/2026 — ver comentário completo em cima de
  // _comprimirBonIgPostedAntigas. Maintenance job, disparado por cron
  // nativo da Vercel (GET) — nunca gerado por usuário/automação externa.
  if (action === "comprimir_bon_ig_posted_antigo") {
    if (req.query.pass !== PASS && req.body?.pass !== PASS) return res.status(403).json({ error: "acesso negado" });
    return handleComprimirBonIgPostedAntigo(req, res);
  }

  if (action === "instagram_status") {
    if (req.query.pass !== PASS) return res.status(403).json({ error: "acesso negado" });
    return handleInstagramStatus(req, res);
  }

  if (action === "instagram_config") {
    if (req.method !== "POST" || req.body?.pass !== PASS) return res.status(403).json({ error: "acesso negado" });
    return handleInstagramConfig(req, res);
  }

  if (action === "instagram_account") {
    if (req.method !== "POST" || req.body?.pass !== PASS) return res.status(403).json({ error: "acesso negado" });
    return handleInstagramAccount(req, res);
  }

  if (action === "instagram_publish") {
    if (req.method !== "POST" || req.body?.pass !== PASS) return res.status(403).json({ error: "acesso negado" });
    return handleInstagramPublish(req, res, req.body);
  }

  if (action === "instagram_auto_publish") {
    if (req.query.pass !== PASS && req.body?.pass !== PASS) return res.status(403).json({ error: "acesso negado" });
    return handleInstagramAutoPublish(req, res);
  }

  if (action === "reels_config") {
    if (req.method === "POST") {
      if (req.body?.pass !== PASS) return res.status(403).json({ error: "acesso negado" });
      return handleReelsConfigSet(req, res);
    }
    if (req.query.pass !== PASS) return res.status(403).json({ error: "acesso negado" });
    return handleReelsConfigGet(req, res);
  }

  // 28/09/2026 — Reels do @obrasilon passaram para a fila de aprovação do
  // admin do OVC (api/manage.js da raiz): mesmo render, mesma janela, com o
  // layout do feed do Brasil ON. Este esboço antigo (publicava o vídeo cru,
  // sem aprovação) fica desligado para nunca publicar em paralelo.
  if (action === "reels_publish" || action === "reels_auto_publish") {
    return res.status(200).json({ ok: false, skipped: true, reason: "reels_do_brasil_on_saem_pela_fila_de_aprovacao_do_admin_do_ovc" });
  }

  return res.status(400).json({ error: "action inválida" });
}

async function readInstagramConfig() {
  const { data, error } = await supabase.from("config")
    .select("key,value,updated_at")
    .in("key", INSTAGRAM_CONFIG_KEYS)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  const latest = {};
  for (const row of data || []) if (!(row.key in latest)) latest[row.key] = row.value;
  let categories = [...INSTAGRAM_DEFAULT_CATEGORIES];
  try {
    const parsed = JSON.parse(latest.BON_IG_CATEGORIES || "[]");
    if (Array.isArray(parsed) && parsed.length) categories = parsed.filter(v => INSTAGRAM_CATEGORIES.includes(v));
  } catch (_) {}
  return {
    // 14/11/2026 — + Interruptor Geral (sistemaGeralLigado()).
    enabled: latest.BON_IG_ENABLED === "on" && (await sistemaGeralLigado()),
    // 24/12/2026 — mínimo/default subiram de 15→30 (Roberto: "intervalo de
    // publicacao de meia em meia hora"). Só exibido no admin — o ritmo real
    // é ditado pelo cron da Vercel (brasilon/vercel.json), não por throttle
    // de código aqui (diferente do OVC).
    interval: Math.max(30, Number(latest.BON_IG_INTERVAL || 30)),
    dailyLimit: Math.min(100, Math.max(1, Number(latest.BON_IG_DAILY_LIMIT || 60))),
    categories,
    layoutReady: latest.BON_IG_LAYOUT_READY === "yes",
    layoutVersion: latest.BON_IG_LAYOUT_VERSION || null
  };
}

async function setInstagramConfig(key, value) {
  await supabase.from("config").delete().eq("key", key);
  const { error } = await supabase.from("config").insert({ key, value: String(value), updated_at: new Date().toISOString() });
  if (error) throw error;
}

async function getInstagramAccount() {
  const { data, error } = await supabase.from("ig_accounts")
    .select("id,username,ig_user_id,token,active,distribuicao_automatica,limite_diario")
    .eq("username", INSTAGRAM_USERNAME)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

function instagramReadiness(config, account) {
  // 03/09/2026 — Roberto: "esquece layout" — a imagem (foto crua+caixa
  // amarela+ícone) não depende de nenhuma aprovação separada, já é o
  // comportamento padrão de core/instagram_image.js. blocker removido.
  const blockers = [];
  if (!account?.ig_user_id || !account?.token) blockers.push("credenciais_da_conta_pendentes");
  return blockers;
}

async function handleInstagramStatus(req, res) {
  try {
    const [config, account] = await Promise.all([readInstagramConfig(), getInstagramAccount()]);
    const blockers = instagramReadiness(config, account);
    return res.status(200).json({
      ok: true,
      portal: "brasilon",
      source: "brasilon_posts",
      username: INSTAGRAM_USERNAME,
      config,
      account: account ? {
        id: account.id,
        username: account.username,
        ig_user_id: account.ig_user_id || "",
        token_configured: Boolean(account.token)
      } : null,
      ready: blockers.length === 0,
      blockers,
      automation_active: config.enabled && blockers.length === 0
    });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error?.message || String(error) });
  }
}

async function handleInstagramConfig(req, res) {
  try {
    const current = await readInstagramConfig();
    const categories = Array.isArray(req.body?.categories)
      ? req.body.categories.filter(v => INSTAGRAM_CATEGORIES.includes(v))
      : current.categories;
    if (!categories.length) return res.status(400).json({ ok: false, error: "selecione_uma_categoria" });

    const interval = Math.max(15, Number(req.body?.interval || current.interval));
    const dailyLimit = Math.min(100, Math.max(1, Number(req.body?.dailyLimit || current.dailyLimit)));
    const wantsEnabled = req.body?.enabled === true;
    const account = await getInstagramAccount();
    const blockers = instagramReadiness(current, account);
    if (wantsEnabled && blockers.length) {
      return res.status(409).json({ ok: false, error: "automacao_nao_pronta", blockers });
    }

    await Promise.all([
      setInstagramConfig("BON_IG_ENABLED", wantsEnabled ? "on" : "off"),
      setInstagramConfig("BON_IG_INTERVAL", interval),
      setInstagramConfig("BON_IG_DAILY_LIMIT", dailyLimit),
      setInstagramConfig("BON_IG_CATEGORIES", JSON.stringify(categories))
    ]);
    return res.status(200).json({ ok: true, enabled: wantsEnabled, interval, dailyLimit, categories });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error?.message || String(error) });
  }
}

async function handleInstagramAccount(req, res) {
  try {
    const igUserId = String(req.body?.ig_user_id || "").trim();
    const token = String(req.body?.token || "").trim();
    const existing = await getInstagramAccount();
    const patch = {
      username: INSTAGRAM_USERNAME,
      ig_user_id: igUserId || existing?.ig_user_id || "",
      active: false,
      distribuicao_automatica: false,
      limite_diario: Number(existing?.limite_diario || 60)
    };
    if (token) patch.token = token;
    let error;
    if (existing) {
      ({ error } = await supabase.from("ig_accounts").update(patch).eq("id", existing.id));
    } else {
      ({ error } = await supabase.from("ig_accounts").insert({ ...patch, token: token || "", posts_hoje: 0 }));
    }
    if (error) throw error;
    return res.status(200).json({ ok: true, username: INSTAGRAM_USERNAME, token_configured: Boolean(token || existing?.token) });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error?.message || String(error) });
  }
}

// Busca no OVC (posts) os candidatos brasil-on/política/futebol publicados
// recentes, e insere no brasilon_posts os que ainda não foram copiados
// (dedup por origem_post_id, que TEM constraint unique real criada no
// schema — upsert com onConflict é seguro aqui, diferente do bug já
// documentado na tabela config do OVC, que não tem constraint).
async function handleSync(req, res) {
  try {
    // 14/11/2026 — Interruptor Geral: o DE-PARA direto (core/brasilonMirror.js,
    // chamado do lado do OVC) já é o caminho principal e também respeita o
    // interruptor (via automacaoAtiva() em api/run_portal.js — nada novo
    // chega lá pra espelhar); este sync é só a rede de segurança por cron,
    // mas como ele lê posts JÁ publicados, sem o gate ele continuaria
    // copiando coisa antiga durante a pausa. Parado por completo também.
    if (!(await sistemaGeralLigado())) {
      return res.status(200).json({ ok: true, skipped: true, reason: "sistema_geral_pausado" });
    }
    const cutoff = new Date(Date.now() - SYNC_LOOKBACK_HORAS * 3600000).toISOString();

    const { data: candidatos, error } = await supabase.from("posts")
      .select("id,titulo,conteudo,comentario_fixado,imagem,video_url,metrics,user_tags,subcategoria_slug,created_at,published_at,updated_at,status")
      .eq("status", "publicado")
      .gte("published_at", cutoff)
      .order("published_at", { ascending: false })
      .limit(SYNC_LIMIT);
    if (error) throw error;

    const alvos = (candidatos || [])
      .map(p => ({ post: p, categoria: classificar(p) }))
      .filter(x => x.categoria);

    const porCategoria = {};
    alvos.forEach(a => { porCategoria[a.categoria] = (porCategoria[a.categoria] || 0) + 1; });

    if (!alvos.length) return res.status(200).json({ ok: true, candidatos: (candidatos || []).length, sincronizados: 0, porCategoria });

    const ids = alvos.map(a => a.post.id);
    const { data: existentes } = await supabase.from("brasilon_posts").select("origem_post_id").in("origem_post_id", ids);
    const jaExiste = new Set((existentes || []).map(r => r.origem_post_id));

    const novos = alvos.filter(a => !jaExiste.has(a.post.id));
    if (!novos.length) return res.status(200).json({ ok: true, candidatos: candidatos.length, sincronizados: 0, porCategoria });

    const rows = novos.map(({ post, categoria }) => {
      const row = {
        origem_post_id: post.id,
        categoria,
        titulo: post.titulo,
        conteudo: assinarBrasilOn(post.conteudo),
        comentario_fixado: post.comentario_fixado || "",
        meta_title: (post.metrics && post.metrics.meta_title) || post.titulo,
        imagem: post.imagem || "",
        status: "publicado",
        created_at: post.created_at,
        published_at: post.published_at || post.created_at,
        updated_at: post.updated_at || post.published_at || post.created_at
      };
      if (post.video_url) row.video_url = post.video_url;
      return row;
    });

    // 07/09/2026 — video_url é campo NOVO (mesma migração pendente de
    // posts.video_url, agora em brasilon_posts). Se a coluna ainda não
    // existir, o Postgres rejeita o INSERT inteiro com 42703 — nesse caso
    // refaz sem o campo, nunca deixando o sync inteiro quebrado por causa
    // disso. Assim que a coluna existir, passa a funcionar sozinho.
    let { error: insertErr } = await supabase.from("brasilon_posts").insert(rows);
    if (insertErr && insertErr.code === "42703") {
      const semVideo = rows.map(({ video_url, ...r }) => r);
      ({ error: insertErr } = await supabase.from("brasilon_posts").insert(semVideo));
    }
    if (insertErr) throw insertErr;

    return res.status(200).json({ ok: true, candidatos: candidatos.length, sincronizados: rows.length, porCategoria });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error?.message || String(error) });
  }
}

// Palavras que indicam matéria de polícia/crime — usadas só para separar
// esse recorte de dentro do que seria brasil-on genérico. Não existe
// subcategoria estruturada de "polícia" no OVC (cai em Cotidiano/Geral),
// então a única forma barata (sem gastar cota de IA) de identificar é
// por palavra-chave no título/meta descrição — mesmo padrão já usado
// pros widgets de Eleições/Fofoca em public/js/widgets.js.
const POLICIA_KW = [
  "polícia", "policial", "delegacia", "delegado", "preso em", "prisão de",
  "foi preso", "detido", "suspeito de", "flagrante", "assalto", "assaltou",
  "roubo", "roubou", "furto", "furtou", "homicídio", "assassinato",
  "assassinado", "tráfico de drogas", "operação policial",
  "investigação criminal", "sequestro", "chacina", "crime organizado",
  "facção", "tiroteio", "baleado", "esfaqueado", "estupro", "feminicídio",
  "corpo encontrado", "mandado de prisão"
];
function pareceCrimePolicial(titulo, resumo) {
  const texto = ((titulo || "") + " " + (resumo || "")).toLowerCase();
  return POLICIA_KW.some(kw => texto.includes(kw));
}

// Roberto, 26/08/2026: "as materias nao devem ser assinadas como redacao
// ovc, assine como BRASIL On e a data apenas." Os kernels de IA do OVC
// sempre abrem o corpo com "<p><strong>Redação OVC</strong> · {data}</p>"
// — troca a assinatura pro nome do Brasil ON, sem a palavra "Redação".
function assinarBrasilOn(conteudo) {
  return String(conteudo || "").replace(/Reda[çc][ãa]o\s+OVC/gi, "BRASIL ON");
}

// Classifica um post do OVC como 'brasil-on', 'politica', 'policia',
// 'futebol', 'giro' ou null (fora do escopo do Brasil ON). Roberto, 27/08/2026:
// "o brasil on nao pode ter duas categorias apenas... precisa de uma
// inteligencia organizando melhor politica, noticias, policia, esportes".
// Tudo aqui é regra fixa em cima de metadado que o OVC já gerou (tag +
// palavra-chave) — zero chamada de IA nova, continua sendo um DE-PARA.
// user_tags é TEXT (JSON array) — nunca .contains(), sempre parse manual
// (mesma regra do resto do OVC).
// 08/09/2026 — "giro" adicionada: Roberto pediu explicitamente que a
// categoria Giro do OVC (famosos/bastidores/entretenimento, ver
// api/run_portal.js salvarFofocas() na raiz) fosse integrada ao Brasil ON.
function classificar(post) {
  let tags = [];
  try { tags = JSON.parse(post.user_tags || "[]"); } catch (_) {}
  if (tags.includes("esportes") && post.subcategoria_slug === "futebol") return "futebol";
  if (tags.includes("giro")) return "giro";
  if (tags.includes("politica")) return "politica";
  if (tags.includes("brasil-on")) {
    return pareceCrimePolicial(post.titulo, post.comentario_fixado) ? "policia" : "brasil-on";
  }
  return null;
}

// ══════════════════════════════════════════════════════
// PUBLICAÇÃO NO INSTAGRAM — 03/09/2026, pedido explícito de Roberto.
// Adaptado do motor real do OVC (api/manage.js raiz), simplificado pro
// caso do Brasil ON: 1 conta só (@obrasilon), conteúdo vem de
// brasilon_posts (não de posts), sem coluna metrics/ig_id nessa tabela
// — anti-duplicata e contador diário vivem 100% na tabela config, padrão
// insert-only (nunca .upsert com onConflict — a coluna key não tem
// constraint unique real, bug já documentado extensamente no OVC).
// ══════════════════════════════════════════════════════
function stripHtmlToText(html) {
  if (!html) return "";
  let s = String(html);
  s = s.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "");
  s = s.replace(/<\/(p|div|h[1-6]|li|blockquote|figure|figcaption)>/gi, "\n\n");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<li[^>]*>/gi, "- ");
  s = s.replace(/<[^>]+>/g, "");
  s = s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
  return s.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function toHashtag(value) {
  const clean = String(value || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "");
  return clean ? "#" + clean : "";
}

// assinarBrasilOn() já troca "Redação OVC" por "BRASIL ON" no corpo — o
// bloco de assinatura aqui começa com "BRASIL ON", não "Redação OVC".
function extractCaptionBodyAndHashtags(text) {
  if (!text) return { body: "", hashtags: [] };
  let blocks = String(text).split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  if (blocks.length && /^brasil\s+on\b/i.test(blocks[0])) blocks = blocks.slice(1);
  let hashtags = [];
  if (blocks.length) {
    const words = blocks[blocks.length - 1].split(/\s+/).filter(Boolean);
    const hashWords = words.filter(w => w.startsWith("#"));
    if (words.length && hashWords.length / words.length >= 0.7) {
      hashtags = hashWords;
      blocks = blocks.slice(0, -1);
    }
  }
  return { body: blocks.join("\n\n").trim(), hashtags };
}

function normalizeCaptionText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function removeRepeatedHeadline(title, body) {
  const blocks = String(body || "").split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  if (!blocks.length) return "";
  const normalizedTitle = normalizeCaptionText(title);
  const normalizedFirstBlock = normalizeCaptionText(blocks[0]);
  if (!normalizedTitle || !normalizedFirstBlock) return blocks.join("\n\n");
  const firstWords = new Set(normalizedFirstBlock.split(" "));
  const titleWords = normalizedTitle.split(" ");
  const sharedWords = titleWords.filter(word => firstWords.has(word)).length;
  const similarity = titleWords.length ? sharedWords / titleWords.length : 0;
  const isHeadlineLength = normalizedFirstBlock.length <= normalizedTitle.length + 30;
  const repeatsHeadline = normalizedFirstBlock === normalizedTitle || (isHeadlineLength && similarity >= 0.8);
  return (repeatsHeadline ? blocks.slice(1) : blocks).join("\n\n").trim();
}

// 29/09/2026 — Roberto: "nossas legendas estao muito fracas e nao estao
// sendo atraentes ao publico, isso vale tanto para o feed quanto para os
// reels, precisamos melhorar isso URGENTE". Mesmo fix aplicado do lado do
// OVC (api/manage.js, raiz) — duplicado aqui de propósito, sem import
// cruzado (regra permanente deste projeto, ver CLAUDE.md seção 2). Gancho
// mecânico a partir do título já aprovado, sem gastar cota de IA.
const CATEGORY_HOOK_EMOJI = { "brasil-on": "🇧🇷", politica: "🏛️", policia: "🚨", futebol: "⚽" };
function buildCaptionHook(title, category) {
  const clean = stripHtmlToText(title || "").trim();
  if (!clean) return "";
  const emoji = CATEGORY_HOOK_EMOJI[category] || "🚨";
  return `${emoji} ${clean.toLocaleUpperCase("pt-BR")}`;
}

const CAT_HASHTAG_LABEL = { "brasil-on": "BrasilOn", politica: "Politica", policia: "Policia", futebol: "Futebol" };
const FALLBACK_HASHTAGS = ["#Noticias", "#Brasil", "#Atualidades", "#Jornalismo", "#BrasilOn"];
const THEME_HASHTAGS = [
  [/futebol|esporte|copa|campeonato|atleta|flamengo|palmeiras|corinthians|santos|gremio|internacional/i, ["#Esportes", "#Futebol"]],
  [/pol[ií]cia|policial|preso|prisao|flagrante|assalto|roubo|homicidio|crime/i, ["#Policia", "#Seguranca"]],
  [/governo|congresso|senado|c[aâ]mara|stf|elei[cç][aã]o|pol[ií]tica/i, ["#Politica", "#Brasil"]],
  [/internacional|mundo|exterior|global|eua|estados unidos/i, ["#Internacional", "#Mundo"]]
];

function uniqueHashtags(values) {
  const seen = new Set();
  const out = [];
  for (const value of values) {
    const tag = toHashtag(value);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

function buildInstagramHashtags(post, extracted, category) {
  const source = [post?.titulo, stripHtmlToText(post?.conteudo || "")].filter(Boolean).join(" ");
  const hashtags = [...(extracted?.hashtags || [])];
  if (category && CAT_HASHTAG_LABEL[category]) hashtags.push("#" + CAT_HASHTAG_LABEL[category]);
  for (const [pattern, tags] of THEME_HASHTAGS) if (pattern.test(source)) hashtags.push(...tags);
  hashtags.push(...FALLBACK_HASHTAGS);
  let unique = uniqueHashtags(hashtags).filter(h => h.toLowerCase() !== "#brasilon");
  unique = unique.slice(0, 9);
  unique.push("#BrasilOn");
  return unique.slice(0, 10);
}

function fitInstagramCaption(body, signature, hashtags, ctaBlock, hook) {
  const hashtagBlock = hashtags.join(" ");
  // hook nunca é cortado — só bodyText é truncado quando passa de 2200 chars.
  // 25/11/2026 — Roberto: o CTA precisa vir EXATAMENTE depois do ponto
  // onde o corpo é cortado, nunca depois da assinatura/hashtags (mesmo
  // fix aplicado em api/manage.js, raiz — ver comentário lá).
  const compose = (bodyText) => [hook, bodyText, ctaBlock, signature, hashtagBlock].filter(Boolean).join("\n\n");
  let bodyText = body.length > 1500 ? body.slice(0, 1500).replace(/\s+\S*$/, "") + "…" : body;
  let caption = compose(bodyText);
  if (caption.length <= 2200) return caption;
  const excess = caption.length - 2200;
  const nextLength = Math.max(0, bodyText.length - excess - 3);
  bodyText = bodyText.slice(0, nextLength).replace(/\s+\S*$/, "");
  if (bodyText && bodyText.length < body.length) bodyText += "…";
  caption = compose(bodyText);
  while (caption.length > 2200 && bodyText.length > 0) {
    bodyText = bodyText.slice(0, Math.max(0, bodyText.length - 40)).replace(/\s+\S*$/, "");
    if (bodyText) bodyText += "…";
    caption = compose(bodyText);
  }
  return caption;
}

function buildArticleUrl(post) {
  const slug = String(post.titulo || "")
    .toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-").replace(/-+/g, "-").slice(0, 80) || "materia";
  const id8 = String(post.id || "").slice(0, 8);
  return `${SITE_BASE}/${post.categoria || "brasil-on"}/${slug}-${id8}/`;
}

function buildInstagramCaption(post) {
  const date = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "long", year: "numeric" });
  // 03/09/2026 — reaplica assinarBrasilOn() aqui (defesa extra, não só no
  // sync). Confirmado com evidência real: posts sincronizados ANTES de
  // 26/08/2026 (quando assinarBrasilOn() foi criada) ficaram com "Redação
  // OVC" gravado permanentemente em brasilon_posts.conteudo — handleSync()
  // nunca re-processa linha já copiada. Sem isso aqui, a legenda sai com
  // "Redação OVC · {data velha}" solto no primeiro parágrafo.
  const extracted = extractCaptionBodyAndHashtags(stripHtmlToText(assinarBrasilOn(post.conteudo)));
  const body = removeRepeatedHeadline(post.titulo, extracted.body);
  const signature = "BRASIL ON — " + date;
  const hashtags = buildInstagramHashtags(post, extracted, post.categoria);
  const ctaBlock = "📲 Acesse o portal e confira a matéria na íntegra:\n" + buildArticleUrl(post);
  const hook = buildCaptionHook(post.titulo, post.categoria);
  return fitInstagramCaption(body, signature, hashtags, ctaBlock, hook);
}

function buildInstagramFirstComment(post) {
  const configured = stripHtmlToText(post?.comentario_fixado || "").trim();
  const text = configured || "Leia a matéria completa no Brasil ON.";
  return text.length > 2000 ? text.slice(0, 1997).replace(/\s+\S*$/, "") + "…" : text;
}

function redactSecrets(message) {
  return String(message || "")
    .replace(/access_token=([^&\s"]+)/gi, "access_token=[redacted]")
    .replace(/("access_token"\s*:\s*")[^"]+/gi, "$1[redacted]")
    .replace(/("token"\s*:\s*")[^"]+/gi, "$1[redacted]");
}

// 28/09/2026 — Roberto: "garanta que os conteúdos não irão se repetir no
// Brasil ON e no OVC". Confere a matéria de origem no OVC (posts): se já saiu
// no Instagram do OVC (feed ou Reel, em qualquer conta) ela não sai aqui. Se
// ela tem um Reel ainda em andamento no OVC, fica reservada para o Reel.
function _parseJson(value) {
  if (value && typeof value === "object") return value;
  try { return JSON.parse(value || "{}"); } catch (_) { return {}; }
}
async function _usoNoOvc(origemPostId) {
  if (!origemPostId) return { publicado: false, reservadoReel: false };
  const { data } = await supabase.from("posts").select("ig_id,metrics").eq("id", origemPostId).limit(1);
  const row = data?.[0];
  if (!row) return { publicado: false, reservadoReel: false };
  const m = _parseJson(row.metrics);
  const publicado = Boolean(row.ig_id || m?.instagram?.ig_id || m?.instagram_reel?.ig_id);
  const tpl = m?.instagram_reel_template;
  const reservadoReel = Boolean(tpl && !["embed_only", "discarded"].includes(tpl.status) && !tpl.exhausted);
  return { publicado, reservadoReel, reelAprovado: tpl?.aprovado === true };
}

async function _igPostagemJaFeita(postId) {
  const { data } = await supabase.from("config").select("key").eq("key", `BON_IG_POSTED__${postId}`).limit(1);
  if (data && data.length) return true;
  // 02/12/2026 — também consulta os arquivos mensais comprimidos (ver
  // _comprimirBonIgPostedAntigas abaixo): um post cujo marcador foi
  // arquivado 7+ dias atrás nunca pode parecer "nunca publicado" de novo.
  const arquivadas = await _bonIgPostedArquivadas();
  return arquivadas.has(String(postId));
}

async function _igClaim(postId) {
  await supabase.from("config").insert({ key: `BON_IG_POSTED__${postId}`, value: "claiming" });
}
async function _igClaimConfirmar(postId, detalhe) {
  await supabase.from("config").update({ value: JSON.stringify(detalhe) }).eq("key", `BON_IG_POSTED__${postId}`);
}
async function _igClaimDesfazer(postId) {
  await supabase.from("config").delete().eq("key", `BON_IG_POSTED__${postId}`);
}

// 02/12/2026 — compressão periódica, sem perda de informação, das marcas
// BON_IG_POSTED__* (anti-duplicata de publicação no Instagram do Brasil
// ON). Pedido explícito de Roberto, após o incidente real de 01/12/2026
// (Supabase Nano saturado — `config` chegou a 14.845 linhas): "Tem de
// haver uma maneira de a cada periodo de X DIAS o sistema comprimir
// isso... voce que é o responsável técnico". E, mid-turn, repetido como
// prioridade absoluta: "nao posso perder informacoes, nem perder
// materias publicadas no portal, isso é sua prioridade."
//
// Diferente do robô de TikTok/Instagram do OVC (api/run_portal.js, raiz
// — comprime pra um array de IDs, porque o `value` lá é só um timestamp
// sem significado próprio): aqui o `value` de BON_IG_POSTED__* é um
// OBJETO JSON real e diagnóstico (ig_id, caption, first_comment_id,
// self_like_success, published_at...) — compactar sem preservar esse
// conteúdo seria perda real de informação, mesmo que nenhum código hoje
// o releia (confirmado por grep em todo brasilon/: só a EXISTÊNCIA da
// key é checada, em _igPostagemJaFeita). Por isso o arquivo mensal aqui
// guarda um MAPA {postId: valorOriginalCompleto}, nunca um array raso.
//
// ❌ NUNCA comprime/apaga uma marca com value === "claiming" — é um lock
//    TRANSIENTE (antes de publicar, ver _igClaim/_igClaimConfirmar/
//    _igClaimDesfazer acima). Mesmo se antiga, pode ser um claim travado
//    por falha real — decidir o que fazer com isso é um problema
//    DIFERENTE (limpar lock travado), fora do escopo desta compressão;
//    nunca tocar pra não arriscar interferir numa publicação em curso.
// ❌ Idade usa config.updated_at (coluna real do banco), nunca tenta
//    extrair data de dentro do `value` — ele pode ser "claiming" (sem
//    data nenhuma) ou o objeto de resultado (tem published_at, mas de
//    formato/semântica diferente do momento em que a MARCA foi escrita).
// ❌ NUNCA .upsert(...,{onConflict:"key"}) no arquivo mensal — a coluna
//    `key` de `config` não tem constraint unique real (bug já
//    documentado dezenas de vezes neste projeto). Sempre
//    select-then-update-or-insert, com confirmação real antes de apagar.
const BON_IG_POSTED_PREFIXO = "BON_IG_POSTED__";
const BON_IG_POSTED_ARQUIVO_PREFIXO = "BON_IG_POSTED_ARQUIVO__";
const BON_COMPRESSAO_IDADE_MIN_MS = 7 * 24 * 3600 * 1000; // só comprime marca com 7+ dias

async function _bonIgPostedArquivadas() {
  const vistos = new Set();
  try {
    const { data } = await supabase.from("config").select("value").like("key", `${BON_IG_POSTED_ARQUIVO_PREFIXO}%`).limit(500);
    (data || []).forEach(row => {
      try {
        const mapa = JSON.parse(row.value || "{}");
        if (mapa && typeof mapa === "object" && !Array.isArray(mapa)) Object.keys(mapa).forEach(id => vistos.add(id));
      } catch (_) {}
    });
  } catch (_) {}
  return vistos;
}

async function _comprimirBonIgPostedAntigas() {
  const agora = Date.now();
  const limiteIso = new Date(agora - BON_COMPRESSAO_IDADE_MIN_MS).toISOString();

  const todas = [];
  const PAGE = 1000;
  for (let from = 0; from < 2000000; from += PAGE) {
    const { data, error } = await supabase
      .from("config")
      .select("key,value,updated_at")
      .like("key", `${BON_IG_POSTED_PREFIXO}%`)
      .not("key", "like", `${BON_IG_POSTED_ARQUIVO_PREFIXO}%`)
      .range(from, from + PAGE - 1);
    if (error) return { erro: error.message };
    if (!data || !data.length) break;
    todas.push(...data);
    if (data.length < PAGE) break;
  }

  // Candidatas: 7+ dias E nunca "claiming" (lock transiente — nunca tocar).
  const candidatas = todas.filter(r => r.value !== "claiming" && r.updated_at && r.updated_at <= limiteIso);
  if (!candidatas.length) return { total: todas.length, candidatas: 0, comprimidas: 0, meses: [] };

  const porMes = new Map();
  for (const row of candidatas) {
    const mes = String(row.updated_at).slice(0, 7); // "2026-11"
    if (!porMes.has(mes)) porMes.set(mes, []);
    porMes.get(mes).push(row);
  }

  const relatorioMeses = [];
  const chavesParaApagar = [];
  for (const [mes, itens] of porMes) {
    const chaveArquivo = `${BON_IG_POSTED_ARQUIVO_PREFIXO}${mes}`;
    const { data: existenteRows, error: errLer } = await supabase
      .from("config").select("value").eq("key", chaveArquivo).limit(1);
    if (errLer) { relatorioMeses.push({ mes, erro: errLer.message, comprimidos: 0 }); continue; }
    const existente = existenteRows && existenteRows[0];

    let mapaExistente = {};
    let parseFalhou = false;
    if (existente && existente.value) {
      try {
        const parsed = JSON.parse(existente.value);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) mapaExistente = parsed;
        else parseFalhou = true;
      } catch (_) { parseFalhou = true; }
    }
    if (parseFalhou) {
      // Nunca arrisca sobrescrever um arquivo existente que não
      // conseguimos interpretar — marcas individuais deste mês continuam
      // intactas, nada se perde.
      relatorioMeses.push({ mes, erro: "arquivo_existente_ilegivel_preservado", comprimidos: 0 });
      continue;
    }

    const mapaNovo = { ...mapaExistente };
    const idsNovos = [];
    for (const row of itens) {
      const postId = row.key.slice(BON_IG_POSTED_PREFIXO.length);
      // Preserva o valor original fielmente — se já era JSON (sempre é,
      // fora de "claiming", já filtrado acima), guarda o objeto completo.
      let valorPreservado = row.value;
      try { valorPreservado = JSON.parse(row.value); } catch (_) {}
      mapaNovo[postId] = valorPreservado;
      idsNovos.push(postId);
    }
    const valorFinal = JSON.stringify(mapaNovo);

    let errEscrita;
    if (existente) ({ error: errEscrita } = await supabase.from("config").update({ value: valorFinal }).eq("key", chaveArquivo));
    else ({ error: errEscrita } = await supabase.from("config").insert({ key: chaveArquivo, value: valorFinal }));
    if (errEscrita) { relatorioMeses.push({ mes, erro: errEscrita.message, comprimidos: 0 }); continue; }

    // CONFIRMA de verdade (releitura real) que a escrita pegou e contém
    // todos os IDs novos antes de apagar qualquer marca individual.
    const { data: confirma } = await supabase.from("config").select("value").eq("key", chaveArquivo).limit(1);
    let mapaConfirmado = {};
    try { mapaConfirmado = JSON.parse((confirma && confirma[0] && confirma[0].value) || "{}"); } catch (_) {}
    const todosConfirmados = idsNovos.every(id => Object.prototype.hasOwnProperty.call(mapaConfirmado, id));
    if (!todosConfirmados) {
      relatorioMeses.push({ mes, erro: "confirmacao_pos_escrita_falhou_nada_apagado", comprimidos: 0 });
      continue; // marcas individuais deste mês continuam intactas, nada apagado
    }

    relatorioMeses.push({ mes, comprimidos: itens.length });
    chavesParaApagar.push(...itens.map(r => r.key));
  }

  // Só agora apaga as marcas individuais já confirmadas arquivadas, em
  // lotes pequenos (CHUNK=200 — bem abaixo do limite de URL já
  // documentado neste projeto pra DELETE .in() com muitas chaves).
  let apagadas = 0;
  const CHUNK = 200;
  for (let i = 0; i < chavesParaApagar.length; i += CHUNK) {
    const chunk = chavesParaApagar.slice(i, i + CHUNK);
    const { error } = await supabase.from("config").delete().in("key", chunk);
    if (!error) apagadas += chunk.length;
  }

  return { total: todas.length, candidatas: candidatas.length, comprimidas: apagadas, meses: relatorioMeses };
}

async function handleComprimirBonIgPostedAntigo(req, res) {
  const resultado = await _comprimirBonIgPostedAntigas();
  try {
    await supabase.from("logs").insert({ level: "info", message: `[compressao-bon-ig] ${resultado.comprimidas || 0} marcas comprimidas (de ${resultado.total || 0}).` });
  } catch (_) {}
  return res.status(200).json({ ok: !resultado.erro, ...resultado });
}
async function _igContarHojeAuto() {
  const dia = _igAutoDiaBRT();
  const { count } = await supabase.from("config").select("key", { count: "exact", head: true }).ilike("key", `BON_IG_AUTO_COUNT_${dia}__%`);
  return count || 0;
}
async function _igRegistrarContadorDiario() {
  const dia = _igAutoDiaBRT();
  const rowKey = `BON_IG_AUTO_COUNT_${dia}__${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  await supabase.from("config").insert({ key: rowKey, value: "1" });
}

async function _igPublicarPost(post) {
  const imageUrl = String(post.imagem || "").trim();
  if (!/^https?:\/\//i.test(imageUrl)) throw new Error("post_sem_imagem_publica");

  const caption = buildInstagramCaption(post);
  const { prepareInstagramImage } = await _loadInstagramImage();
  const { publish, postComment, likeMedia, getAccount } = await _loadInstagram();
  const instagramImage = await prepareInstagramImage({ sourceUrl: imageUrl, postId: post.id, supabase, title: post.titulo, categoria: post.categoria });
  // 18/11/2026 — Roberto: collab automática pro @oterrasan quando o
  // assunto é política ou polícia (economia/finanças nunca existem como
  // categoria aqui — ver classificar()). Mesma lógica de tag usada pelo
  // OVC pra coluna pessoal, só que por categoria real do Brasil On.
  const subjectCollab = post.categoria === "politica" || post.categoria === "policia";
  const ig = await publish(instagramImage.url, caption, { subjectCollab });

  const firstCommentText = buildInstagramFirstComment(post);
  let firstComment = null;
  let firstCommentError = null;
  if (firstCommentText) {
    try {
      const account = await getAccount();
      firstComment = await postComment(ig.id, firstCommentText, account?.token);
    } catch (commentError) {
      firstCommentError = redactSecrets(commentError?.message || String(commentError));
    }
  }

  // 08/09/2026 — Roberto: "precisa que tenha a curtida automatica, igual
  // o ovc". Mesmo padrão do OVC (api/manage.js raiz) — nunca lança, só
  // registra o erro real da Meta se houver.
  let selfLike = null;
  let selfLikeError = null;
  try {
    selfLike = await likeMedia(ig.id);
  } catch (likeError) {
    selfLikeError = redactSecrets(likeError?.message || String(likeError));
  }

  return {
    ig_id: ig.id,
    username: ig.username,
    image_url: instagramImage.url,
    published_at: new Date().toISOString(),
    caption,
    first_comment_text: firstCommentText,
    first_comment_id: firstComment?.id || null,
    first_comment_error: firstCommentError,
    self_like_success: selfLike?.success === true,
    self_like_error: selfLikeError
  };
}

// Manual — Roberto escolhe uma matéria específica no admin.
async function handleInstagramPublish(req, res, body) {
  const postId = String(body?.post_id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });

  const { data: post, error } = await supabase.from("brasilon_posts").select("*").eq("id", postId).single();
  if (error || !post) return res.status(404).json({ ok: false, error: "post_not_found" });

  const uso = await _usoNoOvc(post.origem_post_id);
  if (uso.publicado || uso.reelAprovado) {
    return res.status(200).json({ ok: false, error: uso.publicado ? "ja_publicado_no_instagram_do_ovc" : "materia_na_fila_de_reels" });
  }

  try {
    const resultado = await _igPublicarPost(post);
    await supabase.from("config").delete().eq("key", `BON_IG_POSTED__${postId}`);
    await supabase.from("config").insert({ key: `BON_IG_POSTED__${postId}`, value: JSON.stringify(resultado) });
    return res.status(200).json({ ok: true, ...resultado });
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    return res.status(200).json({ ok: false, error: safeError });
  }
}

// Automático — disparado pelo cron nativo da Vercel (brasilon/vercel.json).
async function handleInstagramAutoPublish(req, res) {
  if (!_igAutoDentroDaJanelaAtiva()) {
    return res.status(200).json({ ok: true, skipped: true, reason: "fora_da_janela_ativa_08_18_brt" });
  }

  try {
    const [config, account] = await Promise.all([readInstagramConfig(), getInstagramAccount()]);
    if (!config.enabled) return res.status(200).json({ ok: true, skipped: true, reason: "automacao_desligada_no_admin" });
    const blockers = instagramReadiness(config, account);
    if (blockers.length) return res.status(200).json({ ok: true, skipped: true, reason: "automacao_nao_pronta", blockers });

    const publicadosHoje = await _igContarHojeAuto();
    if (publicadosHoje >= config.dailyLimit) {
      return res.status(200).json({ ok: true, skipped: true, reason: "limite_diario_atingido", publicados_hoje: publicadosHoje, limite: config.dailyLimit });
    }

    // 04/09/2026 — BUG REAL corrigido: a query antes buscava os 50 posts
    // MAIS ANTIGOS (ascending). Com a automação rodando desde 03/09, os 50
    // mais antigos (todos de 25/08) já ficaram 100% carimbados como
    // postados — e como a query nunca olhava além desse lote fixo, a
    // automação ficava presa respondendo "nenhum candidato elegível" pra
    // sempre, mesmo com conteúdo fresco chegando o tempo todo via sync.
    // Fix: mesmo padrão já em produção no OVC (api/manage.js raiz,
    // handleIgAutoPublish) — janela dos 500 posts MAIS RECENTES (desc),
    // não um lote fixo antigo. Isso garante que a automação sempre
    // enxerga o conteúdo novo, e só desce pro backlog quando o topo da
    // janela já está todo carimbado.
    const { data: candidatos, error } = await supabase.from("brasilon_posts")
      .select("id,origem_post_id,titulo,conteudo,comentario_fixado,imagem,categoria,status,published_at")
      .eq("status", "publicado")
      .in("categoria", config.categories)
      .order("published_at", { ascending: false })
      .limit(500);
    if (error) throw error;

    // 04/09/2026 — trava adicional explícita de Roberto: só publica se o
    // published_at do post cair no MESMO dia calendário BRT de hoje.
    // Nunca posta backlog de dias anteriores, mesmo que o topo da janela
    // de 500 mais recentes já esteja todo carimbado.
    const hojeBRT = _igAutoDiaBRT();
    let post = null;
    let candidatosDeHoje = 0;
    for (const candidato of candidatos || []) {
      if (_igAutoDiaBRTDe(candidato.published_at) !== hojeBRT) continue;
      candidatosDeHoje++;
      if (await _igPostagemJaFeita(candidato.id)) continue;
      const uso = await _usoNoOvc(candidato.origem_post_id);
      if (uso.publicado || uso.reservadoReel) continue;
      post = candidato;
      break;
    }
    if (!post) return res.status(200).json({ ok: true, skipped: true, reason: "nenhum_candidato_elegivel", dia_brt: hojeBRT, candidatos_de_hoje: candidatosDeHoje, publicados_hoje: publicadosHoje });

    await _igClaim(post.id);
    try {
      const resultado = await _igPublicarPost(post);
      await _igClaimConfirmar(post.id, resultado);
      await _igRegistrarContadorDiario();
      return res.status(200).json({ ok: true, published: true, post_id: post.id, titulo: post.titulo, publicados_hoje: publicadosHoje + 1, ...resultado });
    } catch (e) {
      await _igClaimDesfazer(post.id);
      const safeError = redactSecrets(e?.message || String(e));
      return res.status(200).json({ ok: false, error: safeError, post_id: post.id });
    }
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    return res.status(200).json({ ok: false, error: safeError });
  }
}

// ══════════════════════════════════════════════════════
// REELS (VÍDEO) — 07/09/2026, mesmo pedido/mecanismo do OVC (ver
// api/manage.js na raiz) — publica automaticamente por padrão, com um
// toggle de pausa no Admin (BON_REEL_ENABLED). Fonte: qualquer post de
// brasilon_posts com video_url herdado do OVC (core/brasilonMirror.js e
// handleSync acima já espelham esse campo). Mesmo guarda-corpo do OVC:
// nunca publica vídeo do YouTube como Reel (a Meta exige link direto pro
// arquivo, e republicar vídeo de terceiro sem direito é o risco que
// Roberto e a sessão concordaram em nunca correr).
// Claim/anti-duplicata: mesmo estilo já usado pro feed de imagem deste
// arquivo (BON_IG_POSTED__{id}, insert-only em config) — sem migração
// de schema em brasilon_posts.
// ══════════════════════════════════════════════════════
function _isYouTubeUrl(url) {
  return /youtube(?:-nocookie)?\.com|youtu\.be/i.test(String(url || ""));
}

async function readReelsConfig() {
  const { data } = await supabase.from("config").select("key,value").in("key", ["BON_REEL_ENABLED"]);
  const latest = {};
  for (const row of data || []) latest[row.key] = row.value;
  return { enabled: latest.BON_REEL_ENABLED === "on" };
}

async function handleReelsConfigGet(req, res) {
  try {
    const config = await readReelsConfig();
    return res.status(200).json({ ok: true, config });
  } catch (e) {
    return res.status(200).json({ ok: false, error: redactSecrets(e?.message || String(e)) });
  }
}

async function handleReelsConfigSet(req, res) {
  try {
    const wantsEnabled = req.body?.enabled === true;
    await setInstagramConfig("BON_REEL_ENABLED", wantsEnabled ? "on" : "off");
    return res.status(200).json({ ok: true, config: { enabled: wantsEnabled } });
  } catch (e) {
    return res.status(200).json({ ok: false, error: redactSecrets(e?.message || String(e)) });
  }
}

async function _reelPostagemJaFeita(postId) {
  const { data } = await supabase.from("config").select("key").eq("key", `BON_REEL_POSTED__${postId}`).limit(1);
  return Boolean(data && data.length);
}
async function _reelClaim(postId) {
  await supabase.from("config").insert({ key: `BON_REEL_POSTED__${postId}`, value: "claiming" });
}
async function _reelClaimConfirmar(postId, detalhe) {
  await supabase.from("config").update({ value: JSON.stringify(detalhe) }).eq("key", `BON_REEL_POSTED__${postId}`);
}
async function _reelClaimDesfazer(postId) {
  await supabase.from("config").delete().eq("key", `BON_REEL_POSTED__${postId}`);
}

async function _reelPublicarPost(post) {
  const videoUrl = String(post.video_url || "").trim();
  if (!/^https?:\/\//i.test(videoUrl)) throw new Error("post_sem_video");
  if (_isYouTubeUrl(videoUrl)) throw new Error("video_do_youtube_nao_pode_virar_reel");

  const caption = buildInstagramCaption(post);
  const { publishReel, postComment, likeMedia, getAccount } = await _loadInstagram();
  const ig = await publishReel(videoUrl, caption);

  const firstCommentText = buildInstagramFirstComment(post);
  let firstComment = null;
  let firstCommentError = null;
  if (firstCommentText) {
    try {
      const account = await getAccount();
      firstComment = await postComment(ig.id, firstCommentText, account?.token);
    } catch (commentError) {
      firstCommentError = redactSecrets(commentError?.message || String(commentError));
    }
  }

  // 08/09/2026 — mesma curtida automática do feed de imagem, igual o OVC.
  let selfLike = null;
  let selfLikeError = null;
  try {
    selfLike = await likeMedia(ig.id);
  } catch (likeError) {
    selfLikeError = redactSecrets(likeError?.message || String(likeError));
  }

  return {
    ig_id: ig.id,
    username: ig.username,
    video_url: videoUrl,
    published_at: new Date().toISOString(),
    caption,
    first_comment_text: firstCommentText,
    first_comment_id: firstComment?.id || null,
    first_comment_error: firstCommentError,
    self_like_success: selfLike?.success === true,
    self_like_error: selfLikeError
  };
}

// Manual — Roberto escolhe um post específico com vídeo no admin.
async function handleReelsPublish(req, res, body) {
  const postId = String(body?.post_id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });

  const { data: post, error } = await supabase.from("brasilon_posts").select("*").eq("id", postId).single();
  if (error || !post) return res.status(404).json({ ok: false, error: "post_not_found" });

  try {
    const resultado = await _reelPublicarPost(post);
    await supabase.from("config").delete().eq("key", `BON_REEL_POSTED__${postId}`);
    await supabase.from("config").insert({ key: `BON_REEL_POSTED__${postId}`, value: JSON.stringify(resultado) });
    return res.status(200).json({ ok: true, ...resultado });
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    return res.status(200).json({ ok: false, error: safeError });
  }
}

// Automático — cron nativo da Vercel (brasilon/vercel.json), mesma janela
// ativa da automação de imagem já em produção.
async function handleReelsAutoPublish(req, res) {
  if (!_igAutoDentroDaJanelaAtiva()) {
    return res.status(200).json({ ok: true, skipped: true, reason: "fora_da_janela_ativa" });
  }
  try {
    const reelsConfig = await readReelsConfig();
    if (!reelsConfig.enabled) return res.status(200).json({ ok: true, skipped: true, reason: "automacao_de_reels_pausada_no_admin" });

    const account = await getInstagramAccount();
    if (!account?.ig_user_id || !account?.token) {
      return res.status(200).json({ ok: true, skipped: true, reason: "credenciais_da_conta_pendentes" });
    }

    const { data: candidatos, error } = await supabase.from("brasilon_posts")
      .select("id,titulo,conteudo,comentario_fixado,video_url,categoria,status,published_at")
      .eq("status", "publicado")
      .not("video_url", "is", null)
      .order("published_at", { ascending: true })
      .limit(200);
    if (error) throw error;

    let post = null;
    for (const candidato of candidatos || []) {
      const url = String(candidato.video_url || "");
      if (!/^https?:\/\//i.test(url) || _isYouTubeUrl(url)) continue;
      if (await _reelPostagemJaFeita(candidato.id)) continue;
      post = candidato;
      break;
    }
    if (!post) return res.status(200).json({ ok: true, skipped: true, reason: "nenhum_video_elegivel" });

    await _reelClaim(post.id);
    try {
      const resultado = await _reelPublicarPost(post);
      await _reelClaimConfirmar(post.id, resultado);
      return res.status(200).json({ ok: true, published: true, post_id: post.id, titulo: post.titulo, ...resultado });
    } catch (e) {
      await _reelClaimDesfazer(post.id);
      const safeError = redactSecrets(e?.message || String(e));
      return res.status(200).json({ ok: false, error: safeError, post_id: post.id });
    }
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    return res.status(200).json({ ok: false, error: safeError });
  }
}

async function handleStatus(req, res) {
  const { count: total } = await supabase.from("brasilon_posts").select("*", { count: "exact", head: true });
  const { count: brasilOn } = await supabase.from("brasilon_posts").select("*", { count: "exact", head: true }).eq("categoria", "brasil-on");
  const { count: politica } = await supabase.from("brasilon_posts").select("*", { count: "exact", head: true }).eq("categoria", "politica");
  const { count: policia } = await supabase.from("brasilon_posts").select("*", { count: "exact", head: true }).eq("categoria", "policia");
  const { count: futebol } = await supabase.from("brasilon_posts").select("*", { count: "exact", head: true }).eq("categoria", "futebol");
  // 10/09/2026 — id+imagem adicionados (antes só título/categoria/data) pra
  // alimentar o botão "Publicar manualmente" no admin, sem endpoint novo.
  const { data: ultimos } = await supabase.from("brasilon_posts").select("id,titulo,categoria,imagem,published_at").order("published_at", { ascending: false }).limit(20);
  return res.status(200).json({ total: total || 0, "brasil-on": brasilOn || 0, politica: politica || 0, policia: policia || 0, futebol: futebol || 0, ultimos: ultimos || [] });
}

