import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { detectPublicationLocation } from "../core/instagram_location.js";
import { rewritePortal, rewriteColuna, gerarCartaoIronicoInstagram, callIA } from "../core/ai_portal.js";
import { processAndSaveImage } from "../core/image_processor.js";
import { mirrorPostToBrasilOn, classificarParaBrasilOn } from "../core/brasilonMirror.js";
import { normalizeCollabPolicy, shouldAutoAcceptCollab, normalizeInstagramUsername } from "../core/instagram_collab_policy.js";
import { deleteVideoFromStorage } from "../core/storage.js";

// 🚨 REGRA PERMANENTE — INCIDENTE 31/08/2026 (FUNCTION_INVOCATION_FAILED em TODA
// ação de api/manage.js, admin em tela preta + Instagram automático parado):
// core/instagram.js e core/instagram_image.js eram importados de forma ESTÁTICA
// no topo do arquivo. core/instagram_image.js usa "sharp" — biblioteca nativa/
// binária conhecida por falhar ao carregar quando o binário compilado não bate
// com o container serverless (falha SEM nenhum commit novo, só recriando o
// container). Import estático = QUALQUER falha ao carregar QUALQUER um desses 2
// arquivos derruba TODO o módulo — ou seja, TODAS as ~40 ações de api/manage.js
// (vendor_js, colunistas, aprovação de posts, editor IA, etc.), mesmo as que nada
// têm a ver com Instagram.
// Fix: import() DINÂMICO, carregado sob demanda só dentro da função que usa, com
// try/catch — se esses 2 módulos falharem, SÓ a ação de publicar/pré-visualizar
// no Instagram retorna erro limpo em JSON; o resto do arquivo continua funcionando.
// (core/instagram_location.js e core/ai_portal.js NÃO usam bibliotecas nativas —
// só JS/dados puros — por isso continuam import estático, sem esse risco.)
// ❌ NUNCA voltar a transformar isto em `import { x } from "../core/instagram.js"`
// ou `"../core/instagram_image.js"` no topo do arquivo — usar sempre os helpers
// _loadInstagram()/_loadInstagramImage() abaixo.
let _modInstagram = null, _modInstagramImage = null;
async function _loadInstagram() { return _modInstagram || (_modInstagram = await import("../core/instagram.js")); }
async function _loadInstagramImage() { return _modInstagramImage || (_modInstagramImage = await import("../core/instagram_image.js")); }

const SUPABASE_URL = "https://yntwvfcxjardzafdqanj.supabase.co";
const SUPABASE_KEY = process.env.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InludHd2ZmN4amFyZHphZmRxYW5qIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MDM1NTMwMywiZXhwIjoyMDk1OTMxMzAzfQ.BX1N_0wHoICwK5V8-96KXaMMbA8tQManVelxS1-pO40";
const OLD_REF = "bfsegqdgscudtdgwdyci";
const ADMIN_PASS = process.env.ADMIN_TOKEN || process.env.ADMIN_PASSWORD || "ovc-admin-2026-secreto";
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

async function writeLog(level, message) {
  try { await supabase.from('logs').insert({ level, message }); } catch(_) {}
}

// 14/11/2026 — Interruptor Geral, a pedido explícito de Roberto: "um
// interruptor... capaz de parar TODO O SISTEMA e LIGAR todo o sistema...
// isso deve interromper e ligar a captura de videos para os reels
// tambem". Chave única em config (SISTEMA_LIGADO), lida pelos dois
// deploys (OVC e Brasil ON — mesmo Supabase, api/manage.js e
// brasilon/api/manage.js duplicam este mesmo helper, zero import cruzado,
// mesma convenção já usada no projeto pra core/brasilonMirror.js).
// Fail-closed em erro de leitura (mesmo padrão já estabelecido em
// automacaoAtiva(), api/run_portal.js) — nunca "falha aberta" num
// interruptor cuja única função é garantir que tudo parou de verdade.
// Cobre: geração de conteúdo (automacaoAtiva() em run_portal.js), feed e
// Reels automáticos do OVC (_igAutoConfig/_reelsAutoConfig) e, o ponto
// que faltava por completo antes deste pedido, a CAPTURA/RENDERIZAÇÃO de
// vídeo pra Reels (handleReelsRenderJob) — essa rodava 24h sem nenhum
// gate, nem de AUTOMATION nem de REELS_AUTOMATION_ENABLED (esse só
// controlava a PUBLICAÇÃO, nunca o preparo/download/ffmpeg/upload).
// NÃO bloqueia ações manuais que Roberto dispara ele mesmo no admin
// (link_manual, upload de vídeo, publicar agora) — só automação.
async function sistemaGeralLigado() {
  try {
    const { data } = await supabase.from("config").select("value").eq("key", "SISTEMA_LIGADO").limit(1);
    return !(data && data[0] && data[0].value === "off");
  } catch (_) { return false; }
}

// 18/11/2026 — Roberto, furioso, print real do admin mostrando Reels sendo
// montados às 03h-04h BRT: "a porra do sistema continua produzindo e
// gerando reelss!!! nao é pra acontecer isso". Causa raiz real confirmada
// (ver api/run_portal.js): o robô de captura de TikTok rodava 24h sem
// nenhum gate de horário, e handleReelsRenderJob (abaixo) só tinha o
// toggle MANUAL (SISTEMA_LIGADO) — nenhum gate automático pela janela
// 06h-00h BRT já usada pelos 8 canais de geração de conteúdo. Mesma lógica
// duplicada verbatim de pausaNoturnaAtiva() em api/run_portal.js — zero
// import cruzado, mesma convenção já usada no projeto.
function pausaNoturnaAtiva() {
  const br = new Date(Date.now() - 3 * 3600000);
  const minutos = br.getUTCHours() * 60 + br.getUTCMinutes();
  return minutos < 360; // true = dentro de 00h-06h BRT
}

// 19/11/2026 — Roberto: "preciso que voce crie um botao no admin que
// interrompa a captura de videos para reels. nao quero isso rodando o
// tempo todo. nao estou dando conta." Interruptor DEDICADO, distinto dos
// 2 que já existiam: o botão "🎞️ Reels" do admin (REELS_AUTOMATION_ENABLED)
// só controla a PUBLICAÇÃO de um Reel já pronto no Instagram, nunca o
// passo pesado e contínuo (download + montagem ffmpeg + upload de prévia
// pra Meta, handleReelsRenderJob) — e o Interruptor Geral (SISTEMA_LIGADO)
// para o sistema INTEIRO (geração de matérias em todos os canais, feed),
// amplo demais pro que Roberto pediu agora: só pausar a produção de Reels
// novos, sem derrubar o resto. Chave própria (REELS_CAPTURA_ENABLED),
// checada em AND com as outras duas — qualquer uma delas off já basta pra
// parar a captura. Fail-OPEN em erro de leitura (diferente de
// sistemaGeralLigado(), que é fail-closed de propósito): essa é uma
// chave nova e opcional — uma falha transitória de leitura no Supabase
// não deve silenciosamente travar a captura sem Roberto ter mexido em
// nada.
async function reelsCapturaLigada() {
  try {
    const { data } = await supabase.from("config").select("value").eq("key", "REELS_CAPTURA_ENABLED").limit(1);
    return !(data && data[0] && data[0].value === "off");
  } catch (_) { return true; }
}

// 10/12/2026 — Roberto: "o sistema está preparado para não publicar
// automaticamente. Justamente eu pedi para você fazer isso, travar a
// publicação automática, porque o layout não estava decente. E eu não
// posso confiar nisso. Por isso que existe essa trava... Eu quero uma
// chave visível para isso, para que eu possa liberar a publicação
// automática mediante a montagem automática e a publicação automática."
// Antes deste pedido, o bloqueio real da publicação automática dependia
// de combinar IG_AUTOMATION_ENABLED/REELS_AUTOMATION_ENABLED (controles
// POR CANAL, pensados pra pausar/retomar, não pra sinalizar "ainda não
// confio nisso") com o Interruptor Geral (que para o sistema INTEIRO —
// geração de conteúdo incluída — amplo demais só pra isto). Chave NOVA,
// única, fail-closed por padrão (linha ausente = bloqueado, igual
// sistemaGeralLigado() — nunca "falha aberta" num botão cuja função é
// justamente impedir publicação até Roberto confiar no resultado): some
// em AND com os dois toggles de publicação já existentes (Feed e Reels,
// ver _igAutoConfig/_reelsAutoConfig abaixo) — qualquer um dos dois
// continua funcionando como pausa/retomada normal POR CIMA desta chave,
// mas enquanto ela estiver fechada, NADA publica automaticamente, mesmo
// que os outros dois estejam "on". Botão visível correspondente: admin,
// topo da tela "Automação Instagram", "🔐 Chave Mestra de Publicação
// Automática" (ver public/admin/index.html).
async function publicacaoAutomaticaLiberada() {
  try {
    const { data } = await supabase.from("config").select("value").eq("key", "IG_PUBLICACAO_AUTOMATICA_LIBERADA").limit(1);
    return !!(data && data[0] && data[0].value === "on");
  } catch (_) { return false; }
}

const VENDOR_JS = {
  react: "https://unpkg.com/react@18/umd/react.production.min.js",
  "react-dom": "https://unpkg.com/react-dom@18/umd/react-dom.production.min.js",
  babel: "https://unpkg.com/@babel/standalone@7/babel.min.js",
  supabase: "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js",
  html2canvas: "https://html2canvas.hertzen.com/dist/html2canvas.min.js"
};


// Sessões do painel. Só o identificador aleatório permanece no navegador.
const panelMarker = "ovc-browser-v1";
async function panelSession(req, res) {
  const cmd = req.query.action;
  const endpoint = ["panel_login","panel_restore","panel_logout"].includes(cmd);
  const byHeader = req.headers["x-admin-password"] === panelMarker;
  const byQuery = req.query.pass === panelMarker && req.headers["x-ovc-panel"] === "1";
  if (!endpoint && !byHeader && !byQuery) return false;
  res.setHeader("Cache-Control","private, no-store");
  const reject = (status) => { res.status(status).json({ok:false}); return true; };
  const origin = req.headers.origin;
  const same = ["https://www.ovalorcapital.com.br","https://ovalorcapital.com.br"].includes(origin);
  if (origin ? !same : req.headers["sec-fetch-site"] !== "same-origin") return reject(403);
  if (endpoint && (req.method !== "POST" || !same || req.headers["x-ovc-panel"] !== "1")) return reject(403);
  const framed = req.headers["x-ovc-context"] === "frame";
  const name = framed ? "__Host-ovc_embed" : "__Host-ovc_session";
  const raw = (req.headers.cookie || "").split(/;\s*/).find(v=>v.startsWith(name+"="))?.slice(name.length+1);
  const id = t => "ovcsess:" + crypto.createHmac("sha256", ADMIN_PASS).update("panel-v1:"+t).digest("base64url");
  const key = raw && /^[a-f0-9]{64}$/.test(raw) ? id(raw) : null;
  const set = (t,ttl) => res.setHeader("Set-Cookie",name+"="+t+"; Path=/; Secure; HttpOnly; SameSite="+(framed?"None; Partitioned":"Strict")+"; Max-Age="+ttl);
  const end = async () => {
    if (key) {
      const {error} = await supabase.from("config").delete().eq("key",key);
      if (error) throw new Error("panel logout");
    }
  };
  if (cmd === "panel_logout") {
    await end();set("",0);res.status(200).json({ok:true});return true;
  }
  if (cmd === "panel_login") {
    const pass = req.body?.password;
    if (!pass || typeof pass !== "string" || pass !== ADMIN_PASS) return reject(401);
    const ttl = req.body.remember === true ? 2592000 : 28800;
    const t = crypto.randomBytes(32).toString("hex");
    await end();
    const {error} = await supabase.from("config").insert({key:id(t),value:String(Date.now()+ttl*1000)});
    if (error) return reject(503);
    set(t,ttl);res.status(200).json({ok:true});return true;
  }
  if (!key) return reject(401);
  const {data,error} = await supabase.from("config").select("value").eq("key",key).maybeSingle();
  if (error) return reject(503);
  if (!data || !(Number(data.value)>Date.now())) {
    if (data) await end();
    set("",0);return reject(401);
  }
  if (cmd === "panel_restore") {
    res.status(200).json({ok:true,key:SUPABASE_KEY});return true;
  }
  if (byHeader) req.headers["x-admin-password"]=ADMIN_PASS;
  if (byQuery) req.query.pass=ADMIN_PASS;
  return false;
}

export default async function handler(req, res) {
  try{if(await panelSession(req,res))return}catch{ return res.status(503).json({ok:false}) }
  res.setHeader("Access-Control-Allow-Origin", "*");

  try {
    if (req.method === "GET") {
      const action = String(req.query.action || "");
      if (action === "vendor_js") return handleVendorJs(req, res);
      if (action === "validate-token") return res.status(200).json({ valid: String(req.query.token || "") === ADMIN_PASS });
      // 07/12/2026 — Task #8 (auditoria): a JWT real de service_role estava
      // hardcoded direto em public/admin/index.html (2x) — qualquer um que
      // olhasse "ver código-fonte" tinha acesso total ao banco, sem precisar
      // nem tentar logar. Fix: o admin não carrega mais a chave real —
      // ensureSbClient() busca ela aqui, só depois de autenticar com o
      // mesmo token que já protege qualquer outra ação deste arquivo.
      // Nunca aceitar via body/POST — intencionalmente só GET, mesmo padrão
      // de validate-token acima, pra ficar simples de chamar antes de criar
      // o client do Supabase.
      if (action === "get_admin_key") {
        if (String(req.query.token || "") !== ADMIN_PASS) return res.status(401).json({ ok: false, error: "unauthorized" });
        return res.status(200).json({ ok: true, key: SUPABASE_KEY });
      }
      // 07/12/2026 — Task #9 (auditoria): public/admin/crm/data/merlin-
      // sample-500.b64 era servido como arquivo estático público — 500
      // empresas reais + contatos reais (nomes, cargos) baixáveis por
      // qualquer um, sem login nenhum, direto pela URL do arquivo. O
      // próprio código do protótipo (merlin-loader.js) já documentava que
      // "depois da validação visual, a carga completa deve ir para tabelas
      // privadas e API autenticada" — nunca foi feito. Fix mínimo: o
      // arquivo saiu de public/ (agora em data/, fora do alcance do
      // servidor de arquivos estáticos) e só é servido aqui, autenticado
      // pelo mesmo ADMIN_PASS do resto do admin.
      if (action === "crm_sample_data") {
        if (String(req.query.token || "") !== ADMIN_PASS) return res.status(401).json({ ok: false, error: "unauthorized" });
        try {
          const raw = readFileSync(join(process.cwd(), "data", "merlin-sample-500.b64"), "utf-8");
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          return res.status(200).send(raw);
        } catch (_) {
          return res.status(404).json({ ok: false, error: "not found" });
        }
      }
      if (action === "list_colunistas") return handleListColunistas(res);
      if (action === "setup_storage") return handleSetupStorage(res);
      if (action === "limpar_pendentes_antigos") return handleLimparPendentesAntigos(req, res);
      if (action === "categorizar_rss") return handleCategorizarRss(req, res);
      if (action === "archive_old_rss") return handleArchiveOldRss(req, res);
      if (action === "limpar_imagens_espurias") return handleLimparImagensEspurias(req, res);
      if (action === "nota_luto_status") return handleNotaLutoStatus(res);
      if (action === "nota_luto_toggle") return handleNotaLutoToggle(req, res);
      if (action === "interruptor_status") return handleInterruptorStatus(req, res);
      if (action === "interruptor_toggle") return handleInterruptorToggle(req, res);
      if (action === "ig_master_toggle") return handleIgMasterToggle(req, res);
      if (action === "ig_collab_master_toggle") return handleIgCollabMasterToggle(req, res);
      if (action === "banners") return handleBanners(req, res);
      if (action === "list_posts_colunista") return handleListPostsColunista(req, res);
      if (action === "get_colunista_upload_key") return handleGetColunistaUploadKey(req, res);
      // 11/09/2026 — BUG REAL corrigido: o cron nativo da Vercel (vercel.json)
      // SEMPRE dispara via GET (comportamento fixo da plataforma), mas esta
      // whitelist de GET nunca incluía ig_priority_publish — toda chamada do
      // cron caía silenciosamente no fallback handleStatus(res) sem publicar
      // nada. Fila de 8 matérias reais ficou travada >40min até esse bug ser
      // encontrado com evidência real (recheck via diag-once mostrando a
      // fila intocada mesmo após o deploy do cron). _igCronAuthorized já lê
      // req.query.pass via checkAdmin, então basta expor a action aqui.
      if (action === "ig_priority_publish") return handleIgPriorityPublish(req, res, undefined);
      if (action === "ig_collab_auto_process") return handleIgCollabAutoProcess(req, res, undefined);
      // 23/09/2026 — bridge Vercel→GitHub Actions pro problema documentado
      // acima (handleReelsRenderJob): o schedule: nativo do GitHub Actions
      // pra instagram-auto.yml dispara com atraso real de 2-5h+ (confirmado
      // com timestamps reais de runs consecutivos), enquanto o cron nativo
      // da Vercel é comprovadamente confiável neste projeto (usado por 9
      // outros crons em produção sem esse histórico de falha). Esta ação só
      // dispara o workflow via API REST do GitHub (workflow_dispatch) — o
      // processamento pesado (ffmpeg/yt-dlp) continua rodando só no runner
      // do Actions, nunca migra pra cá (binário nativo). Ver
      // handleDispatchReelsWorkflow — auth via checkAdmin (query.pass, mesmo
      // padrão de ig_priority_publish acima).
      if (action === "dispatch_reels_workflow") return handleDispatchReelsWorkflow(req, res, undefined);
      if (action === "relatorio_canais") return handleRelatorioCanais(req, res);
      if (action === "reels_erros") return handleReelsErros(req, res);
      if (action === "limpar_gemini_budget_antigo") return handleLimparGeminiBudgetAntigo(req, res);
      if (action === "link_jobs_limpar_falhas") return handleLinkJobsLimparFalhas(req, res);
      return handleStatus(res);
    }

    if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
    const body = req.body || {};
    const action = String(body.action || req.query.action || "");

    // 02/12/2026 — BUG REAL encontrado ao remover o fallback de senha hardcoded
    // do frontend: /api/auth/validate-token (rewrite pra ?action=validate-token)
    // é chamado via fetch(..., {method:'POST'}) por estudio.js/inteligencia.js/
    // admin/instagram.html — mas o único handler de "validate-token" só existia
    // dentro do bloco `if (req.method === "GET")` acima, então uma requisição
    // POST NUNCA batia nele (mesma classe de bug já documentada em 11/09/2026
    // pro cron nativo da Vercel). Na prática, a validação real sempre falhava
    // silenciosamente e todo login nessas 3 páginas já dependia só do fallback
    // local com a senha hardcoded — exatamente o vazamento que este commit
    // corrige. Handler real adicionado aqui, cobrindo body.token (o formato que
    // os 3 front-ends mandam).
    if (action === "validate-token") return res.status(200).json({ valid: String(body.token ?? req.query.token ?? "") === ADMIN_PASS });

    if (action === "create_colunista") return handleCreateColunista(req, res, body);
    if (action === "login_colunista") return handleLoginColunista(req, res, body);
    if (action === "update_colunista_photo") return handleUpdateColunistaPhoto(req, res, body);
    if (action === "upload_colunista_photo_b64") return handleUploadColunistaPhotoB64(req, res, body);
    if (action === "fetch_ig_profile_photo") return handleFetchIgProfilePhoto(req, res, body);
    if (action === "ig_reset_post") return handleIgResetPost(req, res, body);
    if (action === "toggle_colunista") return handleToggleColunista(req, res, body);
    if (action === "delete_colunista") return handleDeleteColunista(req, res, body);
    if (action === "submit_colunista_post") return handleSubmitColunistaPost(req, res, body);
    if (action === "admin_colunista_post") return handleAdminColunistaPost(req, res, body);
    if (action === "ig_publish") return handleIgPublish(req, res, body);
    if (action === "ig_preview") return handleIgPreview(req, res, body);
    if (action === "ig_auto_publish") return handleIgAutoPublish(req, res, body);
    if (action === "ig_collab_auto_process") return handleIgCollabAutoProcess(req, res, body);
    if (action === "ig_priority_publish") return handleIgPriorityPublish(req, res, body);
    if (action === "ig_priority_enqueue") return handleIgPriorityEnqueue(req, res, body);
    if (action === "reels_publish") return handleReelsPublish(req, res, body);
    if (action === "reels_aprovar") return handleReelsAprovar(req, res, body);
    if (action === "feed_aprovar") return handleFeedAprovar(req, res, body);
    if (action === "feed_rejeitar") return handleFeedRejeitar(req, res, body);
    if (action === "feed_remontar") return handleFeedRemontar(req, res, body);
    if (action === "feed_listar_pendentes") return handleFeedListarPendentes(req, res, body);
    if (action === "feed_set_adjustments") return handleFeedSetAdjustments(req, res, body);
    if (action === "feed_preview") return handleFeedPreview(req, res, body);
    if (action === "reels_regenerar_nao_publicados") return handleReelsRegenerarNaoPublicados(req, res, body);
    if (action === "reels_render_capa") return handleReelsRenderCapa(req, res, body);
    if (action === "reels_auto_publish") return handleReelsAutoPublish(req, res, body);
    if (action === "reels_set_source") return handleReelsSetSource(req, res, body);
    if (action === "reels_render_job") return handleReelsRenderJob(req, res, body);
    if (action === "reels_render_complete") return handleReelsRenderComplete(req, res, body);
    if (action === "reels_render_fail") return handleReelsRenderFail(req, res, body);
    if (action === "reels_set_final_file") return handleReelsSetFinalFile(req, res, body);
    if (action === "reels_set_layout") return handleReelsSetLayout(req, res, body);
    if (action === "reels_render_preview") return handleReelsRenderPreview(req, res, body);
    if (action === "reels_render_sem_audio") return handleReelsRenderSemAudio(req, res, body);
    if (action === "revisar_texto_ia") return handleRevisarTextoIA(req, res, body);
    if (action === "reels_gerar_materia") return handleReelsGerarMateria(req, res, body);
    if (action === "inteligencia") return handleInteligencia(req, res, body);
    if (action === "gerar_coluna") return handleGerarColuna(req, res, body);
    if (action === "aplicar_padrao_coluna") return handleAplicarPadraoColuna(req, res, body);
    if (action === "corrigir_comentario_fixado_colunas") return handleCorrigirComentarioFixadoColunas(req, res, body);
    if (action === "editar_conteudo") return handleEditarConteudo(req, res, body);
    if (action === "set_post_imagem") return handleSetPostImagem(req, res, body);
    if (action === "get_post") return handleGetPost(req, res, body);
    if (action === "listar_pendentes_colunista") return handleListarPendentesColunista(req, res, body);
    if (action === "reprocessar_imagem_coluna") return handleReprocessarImagemColuna(req, res, body);
    if (["aprovar", "rejeitar", "editar_aprovar", "aprovar_lote", "rejeitar_lote"].includes(action)) return handleApprovePortal(res, body);
    if (action === "track_view") return handleTrackView(res, body);
    if (action === "newsletter_subscribe") return handleNewsletterSubscribe(res, body);
    if (body.id && !action) return handleApprovePortal(res, { id: body.id, action: "aprovar" });

    return res.status(200).json({ ok: false, degraded: true, error: "acao_indisponivel_no_modo_emergencia" });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error?.message || String(error) });
  }
}

async function handleVendorJs(req, res) {
  const name = String(req.query.name || "");
  const url = VENDOR_JS[name];
  if (!url) return res.status(404).send("not found");

  const upstream = await fetch(url);
  if (!upstream.ok) return res.status(502).send("vendor unavailable");
  let code = await upstream.text();

  // 07/12/2026 — removido o bloco que, SEM NENHUMA autenticação, injetava a
  // JWT real de service_role (SUPABASE_KEY) nesta resposta como
  // window.SUPABASE_ANON_KEY toda vez que esta rota pública era chamada com
  // ?name=supabase. Era o vazamento mais severo achado em toda a auditoria:
  // GET /api/manage?action=vendor_js&name=supabase (rota sem auth por
  // desenho, usada pra servir React/Babel ANTES do login) devolvia a
  // credencial real de produção pra qualquer um, sem precisar nem ver
  // código-fonte de página nenhuma. O único consumidor real desse shim era
  // public/ovc-engine/app.js (ferramenta legada, já substituída por uma
  // página de aviso "mudou pra /admin/" há tempo, nunca mais carregada por
  // nenhum link do site) — deletado no mesmo commit. public/admin/index.html
  // (o admin real) já passa a JWT direto pra createClient(), nunca dependeu
  // deste shim.

  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  return res.status(200).send(code);
}

async function handleStatus(res) {
  // BUG REAL (30/08/2026, Roberto reportou "Posts Hoje: 0" às 21h07 BRT) — a versão
  // anterior usava o DIA UTC ATUAL (today.getUTCDate()) pra montar "hoje às 03:00 UTC".
  // Entre 21h00 e 00h00 BRT, o dia UTC já virou (BRT=UTC-3), então esse limite virava
  // um horário NO FUTURO em relação ao "agora" — a query `created_at >= start` nunca
  // batia, e o card sempre mostrava 0, todo dia, nessa janela de 3h — mesmo com posts
  // reais sendo gerados (confirmado comparando com "Categorias Hoje", calculado no
  // client com a lógica correta abaixo, que nunca teve esse bug).
  // Fix: mesma técnica já usada e comprovada certa em contarHoje() (api/run_portal.js)
  // — desloca "agora" 3h pra trás (BRT), aí sim extrai o dia/mês/ano, e remonta o
  // limite de 03:00 UTC a partir da data BRT real, nunca do dia UTC corrente.
  const nowBRT = new Date(Date.now() - 3 * 3600 * 1000);
  const start = new Date(Date.UTC(nowBRT.getUTCFullYear(), nowBRT.getUTCMonth(), nowBRT.getUTCDate(), 3, 0, 0));

  const [autoCfg, maxCfg, pendentes, erros, hoje, youtube] = await Promise.allSettled([
    supabase.from("config").select("value").eq("key", "AUTOMATION").maybeSingle(),
    supabase.from("config").select("value").eq("key", "MAX_POSTS_DIA").maybeSingle(),
    supabase.from("posts").select("id", { count: "exact", head: true }).eq("status", "pendente"),
    supabase.from("posts").select("id", { count: "exact", head: true }).eq("status", "error"),
    supabase.from("posts").select("id", { count: "exact", head: true }).gte("created_at", start.toISOString()),
    supabase.from("config").select("value").eq("key", "YOUTUBE_LIVE_URL").maybeSingle()
  ]);

  return res.status(200).json({
    running: autoCfg.value?.data?.value === "on",
    posts_hoje: hoje.value?.count || 0,
    max_posts: Number(maxCfg.value?.data?.value || 300),
    pendentes: pendentes.value?.count || 0,
    erros: erros.value?.count || 0,
    youtube_live_url: youtube.value?.data?.value || null,
    supabase_project: "yntwvfcxjardzafdqanj",
    emergency_manage: true
  });
}

// 03/11/2026 — Roberto: "tem muita coisa que o site gera e sequer tem
// cliques... o que nao tem cliques nem impressoes, ou algo irrelevante,
// iremos cortar". Não temos acesso direto ao Google Search Console (dado
// real de cliques/impressões), então esta ação mede o proxy que o próprio
// site já guarda: quantas vezes cada matéria publicada foi de fato ABERTA
// por um visitante (metrics.views, incrementado por track_view toda vez
// que alguém abre a página do artigo). Agrega por publish_method (o canal
// que gerou a matéria: portal/brasilon/jovempan_politica/internacional/
// esportes_radar/colunista/etc) e por categoria, só leitura, protegida por
// checkAdmin — nunca apaga/edita nada.
async function handleRelatorioCanais(req, res) {
  if (!checkAdmin(req, {})) return res.status(401).json({ ok: false, error: "unauthorized" });
  const dias = Math.max(1, Math.min(180, Number(req.query?.dias) || 30));
  const desde = new Date(Date.now() - dias * 86400000).toISOString();

  const rows = [];
  const PAGE = 1000;
  for (let from = 0; from < 50000; from += PAGE) {
    const { data, error } = await supabase
      .from("posts")
      .select("id,publish_method,user_tags,metrics,published_at")
      .eq("status", "publicado")
      .gte("published_at", desde)
      .range(from, from + PAGE - 1);
    if (error) return res.status(200).json({ ok: false, error: error.message });
    if (!data || !data.length) break;
    rows.push(...data);
    if (data.length < PAGE) break;
  }

  const porCanal = {};
  const porCategoria = {};
  for (const row of rows) {
    const canal = row.publish_method || "(sem publish_method)";
    let m = row.metrics;
    if (typeof m === "string") { try { m = JSON.parse(m); } catch (_) { m = {}; } }
    const views = parseInt(m?.views || 0, 10) || 0;
    let tags = row.user_tags;
    if (typeof tags === "string") { try { tags = JSON.parse(tags); } catch (_) { tags = []; } }
    const cat = Array.isArray(tags) && tags.length ? String(tags[0]) : "(sem categoria)";

    if (!porCanal[canal]) porCanal[canal] = { posts: 0, views_total: 0, zero_views: 0 };
    porCanal[canal].posts++;
    porCanal[canal].views_total += views;
    if (views === 0) porCanal[canal].zero_views++;

    if (!porCategoria[cat]) porCategoria[cat] = { posts: 0, views_total: 0, zero_views: 0 };
    porCategoria[cat].posts++;
    porCategoria[cat].views_total += views;
    if (views === 0) porCategoria[cat].zero_views++;
  }

  const resumir = obj => Object.entries(obj)
    .map(([nome, v]) => ({
      nome,
      posts: v.posts,
      views_total: v.views_total,
      views_media: v.posts ? Number((v.views_total / v.posts).toFixed(1)) : 0,
      zero_views: v.zero_views,
      pct_zero_views: v.posts ? Number((100 * v.zero_views / v.posts).toFixed(1)) : 0
    }))
    .sort((a, b) => a.views_media - b.views_media);

  return res.status(200).json({
    ok: true,
    periodo_dias: dias,
    total_posts_analisados: rows.length,
    por_canal: resumir(porCanal),
    por_categoria: resumir(porCategoria)
  });
}

// 03/11/2026 — Roberto: "estou aprovando reels, no pipe de videos dos reels,
// e eu aprovo, mas todos ficam com erros — PRECISA INVESTIGAR ISSO". Não
// existia nenhum jeito de ver, de fora do admin (e sem abrir cada post um
// por um), qual é o `last_error` real gravado em cada Reel que falhou — só
// leitura, protegida por checkAdmin.
async function handleReelsErros(req, res) {
  if (!checkAdmin(req, {})) return res.status(401).json({ ok: false, error: "unauthorized" });
  const { data, error } = await supabase
    .from("posts")
    .select("id,titulo,updated_at,metrics")
    .not("metrics", "is", null)
    .order("updated_at", { ascending: false })
    .limit(500);
  if (error) return res.status(200).json({ ok: false, error: error.message });

  const erros = [];
  const statusCount = {};
  for (const row of data || []) {
    let m = row.metrics;
    if (typeof m === "string") { try { m = JSON.parse(m); } catch (_) { m = {}; } }
    const tpl = m?.instagram_reel_template;
    if (!tpl) continue;
    statusCount[tpl.status || "(sem status)"] = (statusCount[tpl.status || "(sem status)"] || 0) + 1;
    if (tpl.status === "error") {
      erros.push({
        id: row.id,
        titulo: row.titulo,
        updated_at: row.updated_at,
        attempts: tpl.attempts || 0,
        exhausted: !!tpl.exhausted,
        failed_at: tpl.failed_at || null,
        last_error: tpl.last_error || "(sem mensagem)",
        conta_publicacao: tpl.conta_publicacao || null,
        aprovado: !!tpl.aprovado
      });
    }
  }

  return res.status(200).json({
    ok: true,
    total_posts_com_reel: Object.values(statusCount).reduce((a, b) => a + b, 0),
    distribuicao_status: statusCount,
    total_com_erro: erros.length,
    erros: erros.slice(0, 30)
  });
}

// 03/11/2026 — Roberto pediu pra limpar o "lixo" da tabela config
// (GEMINI_BUDGET_*, rastreador insert-only de tentativas de chamada do
// Gemini — uma linha nova a cada tentativa, nunca apagada sozinha). O badge
// "LIMPAR AGORA" do Dashboard sempre foi só um <span>, sem função real —
// toda limpeza até então foi feita manualmente via script. Esta ação torna
// isso real.
// 10/11/2026 — Roberto: "continua tudo lotado". Achado real
// (diag_config_breakdown, ação temporária removida depois de usar): dos
// 111.977 registros em config, GEMINI_BUDGET_* era só 65.666 — o MESMO
// padrão insert-only-por-dia (nunca limpo sozinho) existe em mais 4
// rastreadores que esta ação nunca cobria: GEMINI_SUCESSO_* (34.651!),
// BON_IG_AUTO_COUNT_* (2.022), IG_AUTO_* (1.534) e REELS_AUTO_COUNT_*
// (254) — juntos, mais de 104 mil das ~112 mil linhas totais. Generalizado
// pra limpar os 5 de uma vez (em paralelo, cada um com sua própria
// paginação/exclusão sequencial — maxDuration de api/manage.js é 120s,
// sequencial os 5 somados passaria perto disso). Cada um só apaga linhas
// de DIAS ANTERIORES a hoje (BRT) — nunca o contador do dia corrente, que
// o gate de orçamento/cota ainda está lendo.
// NUNCA inclua aqui nenhuma marca de dedup permanente (METROPOLES_TT_*,
// BON_IG_POSTED_*, TIKTOK_ROBO_TT_*) — essas precisam durar pra sempre
// (Roberto, mesma sessão: "não pode capturar nada repetido! a idade deve
// ser preservada como única regra intocável" — apagar essas marcas
// reabriria a porta pra recaptura/repostagem do que já foi processado).
const CONTADORES_DIARIOS_PREFIXOS = ["GEMINI_BUDGET", "GEMINI_SUCESSO", "IG_AUTO", "BON_IG_AUTO_COUNT", "REELS_AUTO_COUNT"];
// 11/11/2026 — BUG REAL CONFIRMADO (Roberto furioso, "3 dias seguidos" sem
// a limpeza funcionar de verdade): a versão antiga buscava TODAS as chaves
// em memória e apagava em lotes de 500 via .in("key",[...500 chaves...]).
// Com chaves de ~60-70 chars, um lote de 500 monta uma URL de 30KB+ no
// DELETE — estoura o limite de tamanho de URL do PostgREST/proxy, o erro
// era engolido silenciosamente (if(!error) apagadas+=...), e o contador
// de "apagadas" ficava zerado ou quase zero pra qualquer prefixo com mais
// de ~1 lote. Confirmado ao vivo: GEMINI_BUDGET tinha 67.370 linhas
// antigas e apagou 0; só REELS_AUTO_COUNT (254 linhas, cabe num lote só)
// funcionou 100%. Fix: 1 único DELETE por prefixo, filtrando direto no
// banco (key LIKE prefixo_% AND key NOT LIKE prefixoHoje%) — nunca traz
// as chaves pro código, nunca monta lista gigante, sempre 1 round-trip.
async function _limparContadorDiarioAntigo(prefixo, hojeBRT) {
  const prefixoHoje = `${prefixo}_${hojeBRT}`;
  try {
    const [{ count: totalAntes }, { count: deHoje }] = await Promise.all([
      supabase.from("config").select("key", { count: "exact", head: true }).like("key", `${prefixo}_%`),
      supabase.from("config").select("key", { count: "exact", head: true }).like("key", `${prefixoHoje}%`)
    ]);
    const { error, count: apagadas } = await supabase
      .from("config")
      .delete({ count: "exact" })
      .like("key", `${prefixo}_%`)
      .not("key", "like", `${prefixoHoje}%`);
    if (error) return { prefixo, erro: error.message, total_antes: totalAntes || 0, de_hoje_preservadas: deHoje || 0, apagadas: 0 };
    return { prefixo, total_antes: totalAntes || 0, de_hoje_preservadas: deHoje || 0, apagadas: apagadas ?? Math.max(0, (totalAntes || 0) - (deHoje || 0)) };
  } catch (e) {
    return { prefixo, erro: e?.message || String(e) };
  }
}
async function handleLimparGeminiBudgetAntigo(req, res) {
  if (!checkAdmin(req, {})) return res.status(401).json({ ok: false, error: "unauthorized" });
  const hojeBRT = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, "");
  const resultados = await Promise.all(CONTADORES_DIARIOS_PREFIXOS.map(p => _limparContadorDiarioAntigo(p, hojeBRT)));
  const comErro = resultados.filter(r => r.erro);
  const totais = resultados.reduce((acc, r) => ({
    total_antes: acc.total_antes + (r.total_antes || 0),
    de_hoje_preservadas: acc.de_hoje_preservadas + (r.de_hoje_preservadas || 0),
    apagadas: acc.apagadas + (r.apagadas || 0)
  }), { total_antes: 0, de_hoje_preservadas: 0, apagadas: 0 });
  return res.status(200).json({
    ok: comErro.length === 0,
    ...totais,
    por_prefixo: resultados,
    ...(comErro.length ? { erros: comErro } : {})
  });
}

// 09/11/2026 — "Pedidos de captura" (fila LINK_JOB__* do robô do TikTok do
// Metrópoles) acumulava dezenas de entradas permanentemente falhas (texto
// cita outro veículo, menos de 10 hashtags, Gemini sem cota) sem nenhum
// jeito de limpar em lote — só "Remover" um por um. Diferente de
// handleLinkJobsLimparTudo (run_portal.js, CRON_TOKEN, apaga a fila
// INTEIRA e ainda zera video_url de posts reais — ferramenta de reset
// pesado, não serve aqui): esta ação só apaga as entradas com
// status:"error", nunca mexe em posts. Auth normal de admin (pass=).
async function handleLinkJobsLimparFalhas(req, res) {
  if (!checkAdmin(req, {})) return res.status(401).json({ ok: false, error: "unauthorized" });
  const todasAsChaves = [];
  const PAGE = 1000;
  for (let from = 0; from < 500000; from += PAGE) {
    const { data, error } = await supabase
      .from("config")
      .select("key,value")
      .like("key", "LINK_JOB__%")
      .range(from, from + PAGE - 1);
    if (error) return res.status(200).json({ ok: false, error: error.message });
    if (!data || !data.length) break;
    todasAsChaves.push(...data);
    if (data.length < PAGE) break;
  }

  const falhas = todasAsChaves.filter(r => {
    try { return JSON.parse(r.value || "{}").status === "error"; } catch (_) { return false; }
  }).map(r => r.key);

  let apagadas = 0;
  const CHUNK = 500;
  for (let i = 0; i < falhas.length; i += CHUNK) {
    const chunk = falhas.slice(i, i + CHUNK);
    const { error } = await supabase.from("config").delete().in("key", chunk);
    if (!error) apagadas += chunk.length;
  }

  return res.status(200).json({
    ok: true,
    total_na_fila: todasAsChaves.length,
    falhas_encontradas: falhas.length,
    apagadas
  });
}

async function handleSetupStorage(res) {
  const { error } = await supabase.storage.createBucket("posts-images", { public: true });
  if (error && !String(error.message || "").toLowerCase().includes("already")) return res.status(200).json({ ok: false, error: error.message });
  // 01/09/2026 — bucket de vídeo das matérias. Best-effort e silencioso —
  // o admin também tenta criar sob demanda antes do primeiro upload (não
  // depende de alguém clicar neste botão), isto aqui é só redundância.
  try { await supabase.storage.createBucket("post-videos", { public: true }); } catch (_) {}
  return res.status(200).json({ ok: true });
}

// ─── GOOGLE INDEXING API — best-effort, silencioso se GOOGLE_INDEXING_SA_JSON
// ausente ─── Cópia intencional de api/run_portal.js (nunca import cruzado
// entre arquivos api/, convenção já estabelecida do projeto). Roberto precisa
// adicionar a env var GOOGLE_INDEXING_SA_JSON no Vercel pra isto ativar de fato.
function _indexingBase64url(buf) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function _getIndexingToken() {
  const raw = process.env.GOOGLE_INDEXING_SA_JSON;
  if (!raw) return null;
  let sa;
  try { sa = JSON.parse(raw); } catch (_) { return null; }
  if (!sa.client_email || !sa.private_key) return null;
  const now = Math.floor(Date.now() / 1000);
  const header = _indexingBase64url(Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = _indexingBase64url(Buffer.from(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/indexing",
    aud: "https://oauth2.googleapis.com/token",
    iat: now, exp: now + 3600
  })));
  const signingInput = `${header}.${claims}`;
  const signature = _indexingBase64url(crypto.createSign("RSA-SHA256").update(signingInput).sign(sa.private_key));
  const jwt = `${signingInput}.${signature}`;
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${jwt}`,
    signal: AbortSignal.timeout(4000)
  });
  if (!tokenRes.ok) return null;
  const tokenData = await tokenRes.json();
  return tokenData.access_token || null;
}
async function pingGoogleIndexing(url) {
  if (!url) return;
  try {
    const token = await _getIndexingToken();
    if (!token) return;
    await fetch("https://indexing.googleapis.com/v3/urlNotifications:publish", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({ url, type: "URL_UPDATED" }),
      signal: AbortSignal.timeout(4000)
    });
  } catch (_) { /* best-effort — nunca quebra a aprovação do post */ }
}

// 12/11/2026 — Roberto, urgente: posts de fonte "só vídeo" (robô de
// TikTok, ver video_only em handleLinkManual/api/run_portal.js) nunca
// podem virar matéria publicada, mesmo que alguém clique aprovar sem
// saber a origem — bloqueio incondicional aqui, não depende de ninguém
// ver/lembrar disso na fila do admin.
async function _idsVideoOnly(ids) {
  const { data } = await supabase.from("posts").select("id,metrics").in("id", ids);
  return new Set((data || []).filter(r => parseJsonMaybe(r.metrics, {})?.video_only).map(r => r.id));
}

async function handleApprovePortal(res, body) {
  const now = new Date().toISOString();
  const { id, ids, action, titulo, conteudo, imagem, comentario_fixado, video_url, subcategoria_slug } = body;

  // DE-PARA Brasil ON (Roberto, 04/09/2026) — sempre que um post do OVC vira
  // "publicado" nas categorias brasil-on/política/futebol, espelha na hora em
  // brasilon_posts (mirrorPostToBrasilOn descarta sozinho o que não classifica
  // — ver core/brasilonMirror.js). .select() extra pra pegar a linha completa
  // sem precisar de uma segunda query.
  const MIRROR_COLS = "id,titulo,conteudo,comentario_fixado,imagem,metrics,user_tags,subcategoria_slug,created_at,published_at,updated_at,ig_id,ig_account_id,publish_method";

  if (action === "aprovar" && id) {
    if ((await _idsVideoOnly([id])).has(id)) {
      return res.status(409).json({ ok: false, error: "post marcado como video_only (fonte só vídeo) — não pode virar matéria, só o Reel." });
    }
    const { data, error } = await supabase.from("posts").update({ status: "publicado", approved: true, published_at: now, updated_at: now }).eq("id", id).select(MIRROR_COLS).single();
    if (error) throw error;
    await mirrorPostToBrasilOn(data);
    await pingGoogleIndexing(buildArticleUrl(data));
    await _autoPublicarColunaNoInstagramSeAplicavel(data);
    return res.status(200).json({ ok: true, action: "aprovado", id });
  }

  if (action === "rejeitar" && id) {
    const { error } = await supabase.from("posts").update({ status: "rejeitado", approved: false, updated_at: now }).eq("id", id);
    if (error) throw error;
    return res.status(200).json({ ok: true, action: "rejeitado", id });
  }

  if (action === "editar_aprovar" && id) {
    if ((await _idsVideoOnly([id])).has(id)) {
      return res.status(409).json({ ok: false, error: "post marcado como video_only (fonte só vídeo) — não pode virar matéria, só o Reel." });
    }
    // 02/12/2026 — defensivo: action hoje orfã no frontend, mas se algum
    // chamador futuro passar subcategoria_slug ao editar uma coluna, o
    // padrão oficial continua intocável aqui também (ver aplicarPadrao
    // ColunaSeAplicavel — vira no-op se o slug não for de colunista).
    const conteudoFinal = aplicarPadraoColunaSeAplicavel(conteudo, subcategoria_slug);
    const patch = { titulo, conteudo: conteudoFinal, imagem, comentario_fixado, video_url, status: "publicado", approved: true, published_at: now, updated_at: now };
    const { data, error } = await supabase.from("posts").update(patch).eq("id", id).select(MIRROR_COLS).single();
    if (error) throw error;
    await mirrorPostToBrasilOn(data);
    await pingGoogleIndexing(buildArticleUrl(data));
    await _autoPublicarColunaNoInstagramSeAplicavel(data);
    return res.status(200).json({ ok: true, action: "editado_aprovado", id });
  }

  if (action === "aprovar_lote" && Array.isArray(ids)) {
    const bloqueados = await _idsVideoOnly(ids);
    const idsPermitidos = ids.filter(x => !bloqueados.has(x));
    const { data, error } = idsPermitidos.length
      ? await supabase.from("posts").update({ status: "publicado", approved: true, published_at: now, updated_at: now }).in("id", idsPermitidos).select(MIRROR_COLS)
      : { data: [], error: null };
    if (error) throw error;
    await Promise.all((data || []).map(row => mirrorPostToBrasilOn(row)));
    await Promise.all((data || []).map(row => pingGoogleIndexing(buildArticleUrl(row))));
    await Promise.all((data || []).map(row => _autoPublicarColunaNoInstagramSeAplicavel(row)));
    return res.status(200).json({ ok: true, action: "lote_aprovado", total: idsPermitidos.length, bloqueados_video_only: bloqueados.size });
  }

  if (action === "rejeitar_lote" && Array.isArray(ids)) {
    const { error } = await supabase.from("posts").update({ status: "rejeitado", approved: false, updated_at: now }).in("id", ids);
    if (error) throw error;
    return res.status(200).json({ ok: true, action: "lote_rejeitado", total: ids.length });
  }

  return res.status(400).json({ ok: false, error: "missing_params" });
}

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
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "");
  return clean ? "#" + clean : "";
}

function parseJsonMaybe(value, fallback) {
  if (value && typeof value === "object") return value;
  try { return JSON.parse(value || ""); } catch (_) { return fallback; }
}

function extractCaptionBodyAndHashtags(text) {
  if (!text) return { body: "", hashtags: [] };
  let blocks = String(text).split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  if (blocks.length && /^reda[çc][ãa]o\s+ovc\b/i.test(blocks[0])) blocks = blocks.slice(1);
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
    .replace(/[\u0300-\u036f]/g, "")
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
  const repeatsHeadline = normalizedFirstBlock === normalizedTitle ||
    (isHeadlineLength && similarity >= 0.8);

  return (repeatsHeadline ? blocks.slice(1) : blocks).join("\n\n").trim();
}

// 29/09/2026 — emoji de abertura por categoria, usado só no gancho da
// legenda (buildCaptionHook) — mesmas chaves de CAT_HASHTAG_LABEL logo
// abaixo, pra nunca ficarem dessincronizadas.
const CATEGORY_HOOK_EMOJI = {
  "brasil-on": "🇧🇷",
  politica: "🏛️",
  economia: "📊",
  financas: "💰",
  negocios: "🤝",
  tecnologia: "💻",
  internacional: "🌎",
  industria: "🏭",
  familia: "👨‍👩‍👧",
  esportes: "⚽",
  vc: "✍️",
  colunistas: "✍️",
  // categorias específicas do espelho @obrasilon (_brasilonLegenda)
  policia: "🚨",
  futebol: "⚽",
  giro: "🇧🇷"
};

// 29/09/2026 — Roberto: "nossas legendas estao muito fracas e nao estao
// sendo atraentes ao publico, isso vale tanto para o feed quanto para os
// reels, precisamos melhorar isso URGENTE". Achado real: a legenda sempre
// começava direto no corpo cru do texto jornalístico (estilo Reuters/Valor
// Econômico, seco e formal por desenho do MASTER_PROMPT) — removeRepeated
// Headline() inclusive APAGA o título quando ele bate com o 1º parágrafo,
// então nunca existia nenhuma linha de abertura pensada pra rede social.
// Fix: sem gastar chamada nenhuma de IA (a cota do Gemini já é apertada e
// dividida entre canais essenciais — ver reserva de cota implementada mais
// cedo hoje), monta um GANCHO mecânico e determinístico a partir do
// próprio título já aprovado pelo MASTER_PROMPT: emoji temático + título
// em CAIXA ALTA, como 1ª linha da legenda, sempre visível (nunca é cortado
// pelo truncamento de fitInstagramCaption — só o corpo é truncado).
function buildCaptionHook(title, category) {
  const clean = stripHtmlToText(title || "").trim();
  if (!clean) return "";
  const emoji = CATEGORY_HOOK_EMOJI[category] || "🚨";
  return `${emoji} ${clean.toLocaleUpperCase("pt-BR")}`;
}

const CAT_HASHTAG_LABEL = {
  "brasil-on": "BrasilOn",
  politica: "Politica",
  economia: "Economia",
  financas: "Financas",
  negocios: "Negocios",
  tecnologia: "Tecnologia",
  internacional: "Internacional",
  industria: "Industria",
  familia: "Familia",
  esportes: "Esportes",
  vc: "VC",
  colunistas: "Colunistas"
};

const FALLBACK_HASHTAGS = [
  "#Noticias",
  "#Brasil",
  "#Economia",
  "#Politica",
  "#Mercado",
  "#Financas",
  "#Atualidades",
  "#Jornalismo",
  "#LiberdadeEconomica"
];

const THEME_HASHTAGS = [
  [/eua|estados unidos|washington|nova york|california|florida/i, ["#EUA", "#EstadosUnidos", "#Internacional"]],
  [/internacional|mundo|exterior|global/i, ["#Internacional", "#Mundo"]],
  [/crime|assassin|homic[ií]dio|matar|facada|pris[aã]o|culpad|tribunal|justi[cç]a/i, ["#Crime", "#Justica", "#Tribunal"]],
  [/governo|congresso|senado|c[aâ]mara|stf|elei[cç][aã]o|pol[ií]tica/i, ["#Politica", "#Brasil"]],
  [/economia|mercado|juros|banco central|infla[cç][aã]o|d[oó]lar|bolsa/i, ["#Economia", "#Mercado", "#Financas"]],
  [/fam[ií]lia|educa[cç][aã]o|sa[uú]de|comportamento/i, ["#Familia", "#Sociedade"]],
  [/tecnologia|intelig[eê]ncia artificial|startup|inova[cç][aã]o/i, ["#Tecnologia", "#Inovacao"]],
  [/futebol|esporte|copa|campeonato|atleta/i, ["#Esportes", "#Futebol"]]
];

function uniqueHashtags(values) {
  const seen = new Set();
  const out = [];
  for (const value of values) {
    const tag = String(value || "").startsWith("#") ? toHashtag(value) : toHashtag(value);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

function buildInstagramHashtags(post, extracted, category) {
  const source = [post?.titulo, post?.subcategoria, stripHtmlToText(post?.conteudo || "")].filter(Boolean).join(" ");
  const hashtags = [];
  hashtags.push(...(extracted?.hashtags || []));
  if (category && CAT_HASHTAG_LABEL[category]) hashtags.push("#" + CAT_HASHTAG_LABEL[category]);
  hashtags.push(toHashtag(post?.subcategoria));
  for (const [pattern, tags] of THEME_HASHTAGS) {
    if (pattern.test(source)) hashtags.push(...tags);
  }
  hashtags.push(...FALLBACK_HASHTAGS);

  let unique = uniqueHashtags(hashtags).filter(h => h.toLowerCase() !== "#ovalorcapital");
  unique = unique.slice(0, 9);
  unique.push("#OValorCapital");
  return unique.slice(0, 10);
}

function fitInstagramCaption(body, signature, hashtags, ctaBlock, location, hook) {
  const hashtagBlock = hashtags.join(" ");
  const locationBlock = location ? `📍 ${location}` : "";
  // 29/09/2026 — Roberto: "nossas legendas estao muito fracas e nao estao
  // sendo atraentes ao publico". O hook (manchete formatada como gancho de
  // abertura, ver buildCaptionHook) nunca pode ser cortado — só o corpo
  // (bodyText) é truncado quando a legenda passa de 2200 chars.
  // 25/11/2026 — Roberto: o CTA ("acesse o portal") precisa vir
  // EXATAMENTE depois do ponto onde o corpo é cortado, nunca depois da
  // assinatura/hashtags — senão o leitor vê o texto parar no meio da
  // frase e só várias linhas depois (já passando por assinatura e
  // hashtags) descobre que tem mais no portal, o que não faz sentido.
  const compose = (bodyText) => [hook, locationBlock, bodyText, ctaBlock, signature, hashtagBlock].filter(Boolean).join("\n\n");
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

// URL real do portal para a matéria — mesmo esquema usado por api/portal-posts.js
// (formatPost) e public/js/ovc-cards.js (buildUrl): /{categoria}/{slug}-{id8}/.
// O lookup em api/article.js resolve o artigo só pelo id8, então o slug/categoria
// aqui não precisam bater 100% com o canonical — o link sempre abre a matéria certa.
const SITE_BASE = "https://www.ovalorcapital.com.br";
const IG_CAT_PATH = {
  "brasil-on": "brasil-on", politica: "politica", economia: "economia",
  financas: "financas", negocios: "negocios", tecnologia: "tecnologia",
  internacional: "internacional", industria: "industria", familia: "familia",
  esportes: "esportes", vc: "colunistas", colunistas: "colunistas"
};

function buildArticleUrl(post) {
  const tags = Array.isArray(post.user_tags) ? post.user_tags : parseJsonMaybe(post.user_tags, []);
  const categoria = tags[0] || "politica";
  const catPath = IG_CAT_PATH[categoria] || "politica";
  const slug = slugify(post.titulo || "") || "materia";
  const id8 = String(post.id || "").slice(0, 8);
  return `${SITE_BASE}/${catPath}/${slug}-${id8}/`;
}

// 22/12/2026 — mesma chave que api/run_portal.js grava em
// metrics.autor_slug (sortearAutorGeral()) e api/article.js resolve pra
// exibir na página — duplicada aqui sem import cruzado, convenção já
// usada no projeto inteiro. "redacao-ovc" sem entrada = cai no default
// "Redação OVC" de sempre.
const AUTOR_GERAL_NOME = { "roberto-terrasan": "Roberto Terrasan", "adriana-ferreira": "Adriana Ferreira" };

function buildInstagramCaption(post) {
  const date = new Date().toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "long",
    year: "numeric"
  });
  const tags = Array.isArray(post.user_tags) ? post.user_tags : parseJsonMaybe(post.user_tags, []);
  const category = tags[0] || "";
  // 02/12/2026 — Roberto, ordem explícita: "isso deve ir tambem para o
  // instagram" — toda legenda de coluna leva o mesmo padrão oficial (COLUNA
  // <Nome> / @handle / data no topo, aviso jurídico perto do fim). Detecção
  // pelo mesmo ALLOWED_COLUNISTAS_SLUGS usado em todo o resto do sistema —
  // nunca dois critérios diferentes pra "isso é coluna".
  const slugColunista = String(post.subcategoria_slug || "").toLowerCase();
  const souColuna = ALLOWED_COLUNISTAS_SLUGS.includes(slugColunista);
  const corpoBruto = souColuna ? removerCabecalhoRodapeColunaAntigo(post.conteudo) : post.conteudo;
  const extracted = extractCaptionBodyAndHashtags(stripHtmlToText(corpoBruto));
  const body = removeRepeatedHeadline(post.titulo, extracted.body);
  const location = detectPublicationLocation(post.titulo, body);
  const hashtags = buildInstagramHashtags(post, extracted, category);
  // Pedido explícito de Roberto (25/08/2026): toda publicação termina com CTA + link real da matéria.
  const ctaBlock = "📲 Acesse o portal e confira a matéria na íntegra:\n" + buildArticleUrl(post);
  if (souColuna) {
    const nome = COLUNISTA_NOME_COMPLETO[slugColunista] || COLUNISTA_LABEL[slugColunista] || "Redação OVC";
    const handle = COLUNISTA_INSTAGRAM_HANDLE[slugColunista];
    // hook nunca é cortado por fitInstagramCaption() — propriedade certa pro
    // cabeçalho oficial, que tem que aparecer sempre inteiro.
    const hookColuna = `COLUNA ${nome}\n@${handle || "ovalorcapital"}\n${date}`;
    const avisoJuridico = "A opinião dos colunistas não reflete necessariamente a opinião do portal O Valor Capital e do Grupo Terrasan.";
    return fitInstagramCaption(body, avisoJuridico, hashtags, ctaBlock, location, hookColuna);
  }
  const autorNome = AUTOR_GERAL_NOME[post.metrics?.autor_slug] || "Redação OVC";
  const signature = autorNome + " — " + date;
  const hook = buildCaptionHook(post.titulo, category);
  return fitInstagramCaption(body, signature, hashtags, ctaBlock, location, hook);
}

function buildInstagramFirstComment(post) {
  const configured = stripHtmlToText(post?.comentario_fixado || "").trim();
  const text = configured || "Leia a matéria completa no O Valor Capital.";
  return text.length > 2000 ? text.slice(0, 1997).replace(/\s+\S*$/, "") + "…" : text;
}

function redactSecrets(message) {
  return String(message || "")
    .replace(/access_token=([^&\s"]+)/gi, "access_token=[redacted]")
    .replace(/("access_token"\s*:\s*")[^"]+/gi, "$1[redacted]")
    .replace(/("token"\s*:\s*")[^"]+/gi, "$1[redacted]")
    // 23/09/2026 — defesa extra pro GH_DISPATCH_TOKEN (handleDispatchReelsWorkflow):
    // nunca esperado que a API do GitHub ecoe o token de volta, mas se acontecer
    // em algum caso de erro não previsto, isso garante que nunca vaza pro log.
    .replace(/github_pat_[A-Za-z0-9_]+/g, "[redacted]")
    .replace(/\bBearer\s+[^\s"]+/gi, "Bearer [redacted]");
}

// 30/10/2026 — cartão irônico: editor manual no admin (posição, largura,
// tamanho de fonte, cor). Nunca confia cegamente no body — só aceita os
// campos conhecidos, com faixas numéricas sãs pro canvas real do cartão
// (1440x1800), pra nunca produzir valor absurdo (fonte negativa, caixa
// fora da tela etc.) mesmo vindo de uma chamada malformada.
function sanitizeCardLayout(raw) {
  if (!raw || typeof raw !== "object") return null;
  const out = {};
  const num = (v, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : null;
  };
  const top = num(raw.top, 0, 1500);
  const width = num(raw.width, 300, 1340);
  const fontSize = num(raw.fontSize, 16, 90);
  const maxFontSize = num(raw.maxFontSize, 16, 90);
  const minFontSize = num(raw.minFontSize, 16, 90);
  if (top !== null) out.top = top;
  if (width !== null) out.width = width;
  if (fontSize !== null) out.fontSize = fontSize;
  if (maxFontSize !== null) out.maxFontSize = maxFontSize;
  if (minFontSize !== null) out.minFontSize = minFontSize;
  if (typeof raw.textColor === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.textColor)) out.textColor = raw.textColor;
  return Object.keys(out).length ? out : null;
}

// highlights aceita string solta (cor laranja padrão, retrocompat) OU
// {phrase, color} — Roberto: "eu quero poder escolher quais palavras
// exatamente ficam em outras cores e quais cores".
function sanitizeCardHighlights(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map(item => {
    if (typeof item === "string") {
      const phrase = item.trim();
      return phrase || null;
    }
    if (item && typeof item === "object") {
      const phrase = String(item.phrase || "").trim();
      if (!phrase) return null;
      const color = typeof item.color === "string" && /^#[0-9a-fA-F]{6}$/.test(item.color) ? item.color : undefined;
      return color ? { phrase, color } : phrase;
    }
    return null;
  }).filter(Boolean);
}

function sanitizeCardBackgroundImageUrl(raw) {
  const url = String(raw || "").trim();
  return /^https?:\/\//i.test(url) ? url : null;
}

async function handleIgPublish(req, res, body) {
  const postId = String(body?.post_id || body?.id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });

  const { data: post, error } = await supabase
    .from("posts")
    .select("*")
    .eq("id", postId)
    .single();
  if (error || !post) return res.status(404).json({ ok: false, error: "post_not_found" });

  // 30/10/2026 — cartão irônico. SEMPRE exige os blocos já aprovados no
  // preview (ig_preview) — nunca gera texto novo aqui, pra garantir que o
  // que Roberto viu e aprovou é exatamente o que vai publicado (WYSIWYG).
  const cartaoIronico = !!body?.cartao_ironico;
  let ironicParagraphs = null;
  let ironicHighlights = [];
  let ironicLayout = null;
  let ironicBackgroundImageUrl = null;
  if (cartaoIronico) {
    ironicParagraphs = Array.isArray(body?.paragraphs) ? body.paragraphs.filter(Boolean) : [];
    ironicHighlights = sanitizeCardHighlights(body?.highlights);
    ironicLayout = sanitizeCardLayout(body?.layout);
    ironicBackgroundImageUrl = sanitizeCardBackgroundImageUrl(body?.background_image_url);
    if (!ironicParagraphs.length) {
      return res.status(400).json({ ok: false, error: "cartao_ironico_sem_blocos", detalhe: "Gere e confirme o texto no preview (ig_preview) antes de publicar." });
    }
  }

  const imageUrl = String(post.imagem || "").trim();
  if (!cartaoIronico && !/^https?:\/\//i.test(imageUrl)) {
    return res.status(400).json({ ok: false, error: "post_sem_imagem_publica" });
  }

  const accountId = body?.account_id || body?.ig_account_id || post.ig_account_id || null;

  // 10/09/2026 — Roberto: "quando eu clico para postar no instagram do
  // brasil on manualmente, sai com o layout do OVC". Causa raiz real: o
  // dropdown de contas deste modal (Postagens, OVC) lista TODAS as contas
  // ativas de ig_accounts — incluindo @obrasilon, que vive na MESMA tabela
  // (mesmo Supabase). Mas este handler SEMPRE compõe a imagem com
  // core/instagram_image.js (o módulo visual do OVC) — nunca com o módulo
  // próprio do Brasil ON (brasilon/core/instagram_image.js, foto cheia +
  // caixa amarela + ícone). Publicar um post do OVC pra @obrasilon por
  // aqui sempre sai com o layout errado, não importa o que se faça na
  // composição — os dois pipelines são propositalmente isolados (ver
  // brasilon/CLAUDE.md, "zero import cruzado"). Fix real: recusar aqui,
  // de vez, e apontar pro caminho certo (aba Brasil ON no admin, que usa
  // o /api/manage do PRÓPRIO projeto Brasil ON — instagram_publish).
  if (accountId) {
    const { data: targetAccount } = await supabase.from("ig_accounts").select("username").eq("id", accountId).maybeSingle();
    if (String(targetAccount?.username || "").replace(/^@/, "").toLowerCase() === "obrasilon") {
      return res.status(400).json({
        ok: false,
        error: "conta_obrasilon_nao_publica_por_aqui",
        detalhe: "Matérias do Brasil ON têm layout e pipeline próprios — publique pela aba 🇧🇷 Brasil ON do admin, não daqui."
      });
    }
  }

  // 28/09/2026 — nunca repetir entre OVC e Brasil ON.
  if (await _jaPublicadoNoFeedDoBrasilOn(post.id) || String(parseJsonMaybe(post.metrics, {})?.instagram_reel?.username || "").toLowerCase() === "obrasilon") {
    return res.status(409).json({ ok: false, error: "ja_publicado_no_instagram_do_brasil_on", detalhe: "Esta matéria já saiu no Instagram do Brasil ON." });
  }

  const caption = buildInstagramCaption(post);
  const now = new Date().toISOString();

  try {
    const { prepareInstagramImage, prepareInstagramIronicCard } = await _loadInstagramImage();
    const { publish, collaboratorForFeedPost, collaboratorForColunista, collaboratorForSubject, getAccount, postComment, likeMedia } = await _loadInstagram();
    const instagramImage = cartaoIronico
      ? await prepareInstagramIronicCard({ postId: post.id, supabase, paragraphs: ironicParagraphs, highlights: ironicHighlights, layout: ironicLayout, backgroundImageUrl: ironicBackgroundImageUrl })
      : await prepareInstagramImage({ sourceUrl: imageUrl, postId: post.id, supabase, title: post.titulo, tags: post.user_tags, colunista: await resolveColunistaFeedSignature(post) });
    const colunistaHandles = collaboratorForColunista(post);
    const subjectHandle = colunistaHandles.length ? null : collaboratorForSubject(post);
    const ig = await publish(instagramImage.url, caption, accountId, { collaborators: colunistaHandles, collaborator: subjectHandle || await collaboratorForFeedPost(post), colunistaCollab: Boolean(colunistaHandles.length), subjectCollab: Boolean(subjectHandle) });
    const firstCommentText = buildInstagramFirstComment(post);
    let firstComment = null;
    let firstCommentError = null;
    let selfLike = null;
    let selfLikeError = null;
    if (firstCommentText) {
      try {
        const account = await getAccount(ig.account_id);
        firstComment = await postComment(ig.id, firstCommentText, account?.token);
      } catch (commentError) {
        firstCommentError = redactSecrets(commentError?.message || String(commentError));
      }
    }
    try {
      selfLike = await likeMedia(ig.id, ig.account_id);
    } catch (likeError) {
      selfLikeError = redactSecrets(likeError?.message || String(likeError));
    }
    const metrics = parseJsonMaybe(post.metrics, {});
    const nextStatus = post.status === "publicado" ? post.status : "success";
    const patch = {
      status: nextStatus,
      ig_id: ig.id,
      ig_account_id: ig.account_id,
      approved: true,
      updated_at: now,
      metrics: {
        ...metrics,
        instagram: {
          ig_id: ig.id,
          account_id: ig.account_id,
          username: ig.username,
          image_url: instagramImage.url,
          image_path: instagramImage.path,
          published_at: now,
          quota_before_publish: ig.quota_before || null,
          first_comment_text: firstCommentText,
          first_comment_id: firstComment?.id || null,
          first_comment_error: firstCommentError,
          self_like_success: selfLike?.success === true,
          self_like_error: selfLikeError
        }
      }
    };
    if (post.status !== "publicado") patch.published_at = now;

    const { error: updateError } = await supabase.from("posts").update(patch).eq("id", post.id);
    if (updateError) {
      const fallbackPatch = {
        status: nextStatus,
        ig_account_id: ig.account_id,
        approved: true,
        updated_at: now,
        metrics: patch.metrics
      };
      if (post.status !== "publicado") fallbackPatch.published_at = now;
      const { error: fallbackError } = await supabase.from("posts").update(fallbackPatch).eq("id", post.id);
      if (fallbackError) throw updateError;
    }

    return res.status(200).json({
      ok: true,
      ig_id: ig.id,
      account_id: ig.account_id,
      username: ig.username,
      first_comment_id: firstComment?.id || null,
      first_comment_error: firstCommentError,
      self_like_success: selfLike?.success === true,
      self_like_error: selfLikeError
    });
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    await writeLog("error", `[ig-auto] falha: ${safeError}`);
    try {
      await supabase.from("posts").update({ error_msg: safeError, updated_at: now }).eq("id", post.id);
    } catch (_) {}
    return res.status(200).json({ ok: false, error: safeError });
  }
}

// ══════════════════════════════════════════════════════
// PUBLICAÇÃO AUTOMÁTICA NO INSTAGRAM — 25/08/2026 (pedido de Roberto)
// Função NOVA e autocontida — NUNCA chama nem reaproveita a orquestração de
// handleIgPublish() acima, para blindar o botão manual (já confirmado
// funcionando em produção) contra qualquer bug introduzido aqui.
// Escopo: todas as matérias publicadas no portal. O limite diário é controlado
// pelo Admin; zero desativa apenas a trava interna (a cota oficial da Meta
// continua valendo). O intervalo é controlado pelo cron e pelo Admin.
// ══════════════════════════════════════════════════════
const IG_AUTO_LIMITE_DIARIO = 0;
const IG_AUTO_JANELA_HORAS = 12;
const IG_AUTO_IDADE_MAXIMA_MS = IG_AUTO_JANELA_HORAS * 60 * 60 * 1000;
// 08/09/2026 — Roberto: "OVC - posta TUDO - com prioridade para politica,
// mas POSTA TUDO". Antes era um Set restrito a 5 categorias (politica,
// economia, financas, brasil-on, colunistas) — depois ampliado pra todas
// as categorias reais do pipeline.
// 12/11/2026 — Roberto reverteu essa amplitude, mudança significativa:
// "nao quero conteudos indo para o feed do instagram que sejam sobre
// esporte, novelas, fofocas, nem nada que nao seja politica, economia,
// financas, negocios, empreendedorismo, internacional, etc". Restrito de
// volta pro conteúdo institucional/econômico — tirados esportes, familia
// (lifestyle), brasil-on (popular/geral — ver CLAUDE.md, é a divisão
// POPULAR do OVC, não o tom institucional que ele quer no feed) e
// colunistas (formato, não assunto — cobre qualquer tema). "giro" já
// nunca passava por aqui mesmo (é o canal de fofocas/celebridades,
// salvarFofocas, separado — ver comentário antigo abaixo, mantido fora
// por clareza mesmo sem efeito real). tecnologia/industria mantidos —
// são conteúdo de negócios/economia, não lifestyle/entretenimento.
// A PRIORIDADE de política é aplicada em _igAutoProcessAccount() (2
// passadas: primeiro tenta achar um elegível de categoria "politica", só
// cai pra qualquer categoria se não achar nenhum).
const IG_AUTO_CATEGORIAS = new Set(["politica", "economia", "financas", "negocios", "tecnologia", "internacional", "industria"]);
const IG_CRON_SECRET_HASH = "0a03ca4d9bda122e00ca8d5ebcd3f4798dfaabd66f5dbeba00c40a0c8ed16065";

// 02/09/2026 (2ª correção do dia) — Roberto reportou publicação real às
// 04h13 BRT, mesmo com a janela ativa configurada em
// .github/workflows/instagram-auto.yml. Investigado com evidência real
// (logs do próprio run no GitHub Actions): o cron do Actions de fato
// disparou fora do filtro de hora configurado (github's scheduled trigger
// não garante 100% que só dispara dentro do range de horas do cron —
// quirk real e observado, não suposição). Como o backend não tinha
// NENHUM gate próprio de horário, publicou.
// Fix: gate de segurança aqui, redundante ao cron — mesmo se o Actions
// disparar fora de hora de novo, o backend recusa. Janela precisa ficar
// EXATAMENTE em sincronia com o cron do workflow — se Roberto pedir pra
// mudar o horário de novo, atualizar os dois juntos.
//
// 04/09/2026 — Roberto pediu janela com pausa de almoço: ativo 9h-12h BRT,
// pausa 12h-13h BRT, ativo de novo 13h-22h BRT (corte seco às 22h).
// 04/09/2026 (mesmo dia, 3 ajustes seguidos) — 1º pedido: 13h30 só pro
// OVC. 2º pedido (correção): 14h00, nas duas automações (OVC e Brasil ON).
// 3º pedido: Roberto pediu pra POSTERGAR só o OVC, mantendo o Brasil ON
// liberado no horário que já estava (14h00 — ver brasilon/api/manage.js,
// INTOCADO nesta 3ª rodada). ESTADO daquele dia: retorno às 15h00 —
// as duas automações ficaram dessincronizadas de propósito.
// 08/09/2026 — Roberto pediu de novo, RESSINCRONIZANDO as duas automações
// (OVC e Brasil ON): ativo 07h-12h BRT, pausa 12h-14h BRT, ativo de novo
// 14h-22h BRT (corte seco às 22h).
// 10/09/2026 (manhã) — janela 08h-12h/14h30-19h BRT — SUBSTITUÍDA no mesmo dia.
// 10/09/2026 (tarde) — Roberto: "pause as automações dos Instagrams / retorne
// as 14hrs apenas". Janela única, sem bloco de manhã nem pausa de meio-dia:
// ativo 14h-19h BRT (corte seco às 19h). ver
// brasilon/api/manage.js e .github/workflows/instagram-auto.yml, atualizados
// junto no mesmo pedido.
// 01/10/2026 — Roberto ("reprogramar tudo", madrugada): "quero que saia uma
// publicacao a cada meia hora - das 08h até 17h sem pausas." Janela única,
// sem bloco de manhã/pausa de almoço (mesmo formato já usado em 10/09/2026
// tarde, agora cobrindo o dia inteiro). Só pro @ovalorcapital — Brasil ON
// (brasilon/api/manage.js) NÃO foi tocado ("o brasil oN por enquanto nao
// muda NADA"). O Reel mantém a janela própria dele (REELS_JANELA_*,
// 08h-22h) — Roberto marcou explicitamente "os reels vão trabalhar
// diferente, vamos falar deles já já", então a sequência estrita
// FEED,FEED,REEL por slot fica para quando ele confirmar os detalhes dos
// Reels; por ora o Reel continua na alternância dinâmica já existente
// (_igAutoFeedDeveCederParaReel/_reelsDeveEsperarFeed), só operando numa
// janela de feed mais larga e sem pausa.
// Cron em .github/workflows/instagram-auto.yml atualizado junto, no mesmo
// pedido — sempre manter os dois em sincronia exata.
// 24/12/2026 — Roberto: "Programe as automacoes para funcionarem em um
// novo horario de janelas, ambos, brasilon e ovalorcapital, ligando
// 08h00 - parando 18hrs, intervalo de publicacao de meia em meia hora."
// Só o fim da janela mudou (17h→18h) — início e ritmo de 30min já eram
// os vigentes. brasilon/api/manage.js atualizado junto (lá a janela
// tinha pausa de almoço 12h-14h, removida — virou única, igual aqui).
// Reels do OVC continuam na janela própria deles (REELS_JANELA_*,
// 08h-22h, nunca tocada neste pedido — Roberto não mencionou Reels).
const IG_AUTO_JANELA_ATIVA_INICIO_BRT_MIN = 8 * 60;   // 08:00 BRT
const IG_AUTO_JANELA_ATIVA_FIM_BRT_MIN = 18 * 60;     // corte seco às 18:00 BRT, sem pausa
function _igAutoDentroDaJanelaAtiva() {
  const nowBRT = new Date(Date.now() - 3 * 3600 * 1000);
  const minutosBRT = nowBRT.getUTCHours() * 60 + nowBRT.getUTCMinutes();
  return minutosBRT >= IG_AUTO_JANELA_ATIVA_INICIO_BRT_MIN && minutosBRT < IG_AUTO_JANELA_ATIVA_FIM_BRT_MIN;
}

function _igCronAuthorized(req, body) {
  if (checkAdmin(req, body)) return true;
  const supplied = String(req.headers["x-ovc-cron-secret"] || "");
  if (!supplied) return false;
  const digest = crypto.createHash("sha256").update(supplied).digest("hex");
  const expected = Buffer.from(IG_CRON_SECRET_HASH, "hex");
  const actual = Buffer.from(digest, "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
const IG_AUTO_CONFIG_KEYS = [
  "IG_AUTOMATION_ENABLED", "IG_AUTOMATION_INTERVAL",
  "IG_AUTOMATION_DAILY_LIMIT", "IG_AUTOMATION_CATEGORIES",
  "IG_AUTOMATION_LAST_RUN", "IG_PUBLICADOR_FEED",
  "IG_AUTOMATION_FEED_AUTO_APROVA"
];

async function _igAutoConfig() {
  const { data } = await supabase.from("config").select("key,value,updated_at").in("key", IG_AUTO_CONFIG_KEYS).order("updated_at", { ascending: false });
  const latest = {};
  for (const row of data || []) if (!(row.key in latest)) latest[row.key] = row.value;
  let categories = [...IG_AUTO_CATEGORIAS];
  try {
    const parsed = JSON.parse(latest.IG_AUTOMATION_CATEGORIES || "[]");
    if (Array.isArray(parsed) && parsed.length) categories = parsed.map(v => String(v).trim().toLowerCase()).filter(Boolean);
  } catch (_) {}
  // 13/11/2026 — Roberto: "esportes NUNCA no Instagram do OVC, feed ou Reel".
  // Trava absoluta, independente do que o checkbox de categorias do admin
  // (IG_AUTOMATION_CATEGORIES) tenha salvo — sem isso, marcar "esportes" no
  // painel reintroduziria o furo pela config, bypassando o Set hardcoded
  // acima. Ver bloqueio equivalente pros Reels em handleReelsAprovar().
  categories = categories.filter((c) => c !== "esportes");
  // 24/12/2026 — Roberto: "intervalo de publicacao de meia em meia hora".
  // Mínimo hardcoded subiu de 15→30 (e o default, pra quando a linha não
  // existir em config, também) — garante 30min reais mesmo se alguma
  // config antiga/menor ainda estiver salva, sem precisar reescrever a
  // tabela `config` diretamente.
  const interval = Number(latest.IG_AUTOMATION_INTERVAL || 30);
  const dailyLimit = Number(latest.IG_AUTOMATION_DAILY_LIMIT ?? IG_AUTO_LIMITE_DIARIO);
  return {
    // 10/12/2026 — + chave mestra visível (publicacaoAutomaticaLiberada,
    // ver comentário na definição acima) — Roberto precisa liberá-la
    // explicitamente no admin antes que o feed publique sozinho, mesmo
    // com este toggle "on".
    enabled: latest.IG_AUTOMATION_ENABLED !== "off" && (await sistemaGeralLigado()) && (await publicacaoAutomaticaLiberada()),
    interval: Number.isFinite(interval) ? Math.max(30, interval) : 30,
    dailyLimit: Number.isFinite(dailyLimit) ? Math.max(0, Math.floor(dailyLimit)) : IG_AUTO_LIMITE_DIARIO,
    categories: new Set(categories),
    lastRun: Number(latest.IG_AUTOMATION_LAST_RUN || 0),
    feedPublisher: _igNormalizarPublicador(latest.IG_PUBLICADOR_FEED),
    // 16/12/2026 — Roberto, depois de confirmar que o template novo (crop
    // via Gemini Vision + caixa branca) está correto: "AGORA O LAYOUT ETÁ
    // CORRETO ENTAO LIBERA!!!! NAO DA PRA EU FICAR APROVANDO UM A UM." —
    // reverte, só pro Feed, a exigência de aprovação manual criada em
    // 30/11/2026 (ver comentário em FEED_TEMPLATE_VERSION acima).
    // 24/12/2026 — BUG REAL, confirmado 2x em 2 dias: essa linha em
    // `config` (sem constraint unique real, gravada via delete+insert pelo
    // botão do admin) sumiu sozinha duas vezes — sem nenhum código que a
    // apague de propósito, sem explicação provável achada no código. Com
    // `=== "on"` (fail-CLOSED), a simples ausência da linha volta a travar
    // tudo em aprovação manual, silenciosamente, por até 2 dias sem
    // ninguém perceber. Roberto, furioso, com razão: "ESTOU CANSADO
    // DISSO... DEIXA ISSO FUNCIONANDO E BLINDADO." Fix definitivo: inverte
    // pra fail-OPEN (`!== "off"`), mesmo padrão já usado 2 linhas acima
    // pra IG_AUTOMATION_ENABLED — a AUSÊNCIA da linha (por qualquer razão
    // futura, inclusive uma ainda não descoberta) nunca mais trava a
    // publicação automática; só um "off" GRAVADO DE VERDADE (clique real
    // em "Exigir aprovação de novo" no admin) desliga. Nunca mais depende
    // de uma única linha frágil continuar existindo pra o sistema
    // funcionar — ela só precisa existir pra PARAR.
    autoAprova: latest.IG_AUTOMATION_FEED_AUTO_APROVA !== "off"
  };
}

// 28/09/2026 — Roberto (teste de alcance): a conta que publica pode ser o
// @ovalorcapital (padrão) ou o @oterrasan; quando é o @oterrasan, o único
// colaborador é o @ovalorcapital, que aceita e curte sozinho
// (collaboratorsFor/acceptCollabsForMedia em core/instagram.js).
//   - Feed: escolha geral no admin (Automação Instagram → Conta do feed).
//   - Reels: escolhida em cada Reel, na hora de aprovar
//     (template.conta_publicacao, ver handleReelsAprovar).
const IG_PUBLICADORES_VALIDOS = ["ovalorcapital", "oterrasan"];
function _igNormalizarPublicador(raw) {
  const nome = String(raw || "").replace(/^@/, "").trim().toLowerCase();
  return IG_PUBLICADORES_VALIDOS.includes(nome) ? nome : "ovalorcapital";
}

// 28/09/2026 — Roberto: Reels também no @obrasilon, com as mesmas regras
// (aprovação, fila, janela). O @obrasilon só entra nos Reels — o feed dele
// continua no projeto Brasil ON (brasilon/api/manage.js), com layout próprio.
const REELS_CONTAS_VALIDAS = [...IG_PUBLICADORES_VALIDOS, "obrasilon"];
function _reelsNormalizarConta(raw) {
  const nome = String(raw || "").replace(/^@/, "").trim().toLowerCase();
  return REELS_CONTAS_VALIDAS.includes(nome) ? nome : "ovalorcapital";
}

// Conta escolhida para o Reel (template.conta_publicacao) → id em ig_accounts.
// null = @ovalorcapital (padrão de getAccount em core/instagram.js).
async function _reelsContaIdDoTemplate(tpl) {
  const conta = _reelsNormalizarConta(tpl?.conta_publicacao);
  if (conta === "ovalorcapital") return null;
  const id = await _igContaIdPorUsername(conta);
  if (!id) throw new Error(`conta @${conta} inativa ou sem token`);
  return id;
}

// true quando o vídeo já foi entregue à Meta numa conta diferente da escolhida.
function _reelsContaDivergente(tpl) {
  if (!tpl?.ig_creation_id || !tpl?.ig_username) return false;
  const dona = String(tpl.ig_username).replace(/^@/, "").toLowerCase();
  return dona !== _reelsNormalizarConta(tpl.conta_publicacao);
}

// ── Reels no @obrasilon: legenda e comentário no padrão do Brasil ON ──
// (mesma regra do feed deles em brasilon/api/manage.js: assinatura
// "BRASIL ON", #BrasilOn e link para a matéria no obrasilon.com.br).
const BON_SITE_BASE = "https://www.obrasilon.com.br";
const BON_CAT_HASHTAG = { "brasil-on": "#BrasilOn", politica: "#Politica", policia: "#Policia", futebol: "#Futebol", giro: "#Giro" };

async function _brasilonEspelhoDe(ovcPostId) {
  if (!ovcPostId) return null;
  const { data } = await supabase.from("brasilon_posts")
    .select("id,titulo,conteudo,comentario_fixado,categoria")
    .eq("origem_post_id", ovcPostId).limit(1);
  return data?.[0] || null;
}

function _brasilonArticleUrl(bp) {
  const slug = String(bp.titulo || "").toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "")
    .replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-").replace(/-+/g, "-").slice(0, 80) || "materia";
  return `${BON_SITE_BASE}/${bp.categoria || "brasil-on"}/${slug}-${String(bp.id || "").slice(0, 8)}/`;
}

function _brasilonLegenda(bp) {
  const date = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "long", year: "numeric" });
  // Tira a linha de assinatura do corpo ("Redação OVC · data" ou "BRASIL ON ·
  // data", já trocada pelo espelho) — a assinatura certa vai no fim.
  const texto = stripHtmlToText(bp.conteudo || "").replace(/^\s*BRASIL ON\s*[·—-][^\n]*\n+/i, "");
  const extracted = extractCaptionBodyAndHashtags(texto);
  const body = removeRepeatedHeadline(bp.titulo, extracted.body);
  const tags = uniqueHashtags([...(extracted.hashtags || []), BON_CAT_HASHTAG[bp.categoria] || ""])
    .filter((h) => !["#ovalorcapital", "#brasilon"].includes(h.toLowerCase()))
    .slice(0, 9);
  tags.push("#BrasilOn");
  const cta = "📲 Acesse o portal e confira a matéria na íntegra:\n" + _brasilonArticleUrl(bp);
  const hook = buildCaptionHook(bp.titulo, bp.categoria); // 29/09/2026 — ver comentário em buildCaptionHook
  return fitInstagramCaption(body, "BRASIL ON — " + date, tags, cta, null, hook);
}

// Legenda do Reel conforme a conta escolhida. No @obrasilon a matéria
// precisa estar espelhada no Brasil ON (senão não há página para linkar).
async function _reelsLegenda(post, conta) {
  if (_reelsNormalizarConta(conta) !== "obrasilon") return buildInstagramCaption(post);
  const bp = await _brasilonEspelhoDe(post.id);
  if (!bp) throw new Error("materia_nao_esta_no_brasil_on");
  return _brasilonLegenda(bp);
}

async function _reelsPrimeiroComentario(post, conta) {
  if (_reelsNormalizarConta(conta) !== "obrasilon") return buildInstagramFirstComment(post);
  const bp = await _brasilonEspelhoDe(post.id);
  const configured = stripHtmlToText(bp?.comentario_fixado || post?.comentario_fixado || "").trim();
  const text = configured || "Leia a matéria completa no Brasil ON.";
  return text.length > 2000 ? text.slice(0, 1997).replace(/\s+\S*$/, "") + "…" : text;
}

// ── Nunca repetir conteúdo entre OVC e Brasil ON no Instagram ──
// 28/09/2026 — Roberto: "garanta que os conteúdos não irão se repetir no
// Brasil ON e no OVC". Cada matéria sai UMA vez no Instagram, em qualquer
// formato e qualquer conta: feed OVC, Reel (OVC/@oterrasan/@obrasilon) ou
// feed do Brasil ON. O feed do Brasil ON grava BON_IG_POSTED__{id do
// espelho} em config; aqui conferimos essa marca pelo espelho da matéria.
async function _jaPublicadoNoFeedDoBrasilOn(ovcPostId) {
  try {
    const bp = await _brasilonEspelhoDe(ovcPostId);
    if (!bp) return false;
    const { data } = await supabase.from("config").select("key")
      .in("key", [`BON_IG_POSTED__${bp.id}`, `BON_REEL_POSTED__${bp.id}`]).limit(1);
    return Boolean(data && data.length);
  } catch (_) {
    return false;
  }
}

async function _igContaIdPorUsername(username) {
  const { data } = await supabase
    .from("ig_accounts")
    .select("id")
    .eq("username", username)
    .eq("active", true)
    .not("token", "is", null)
    .limit(1);
  return data?.[0]?.id || null;
}

async function _igAutoSetConfig(key, value) {
  await supabase.from("config").delete().eq("key", key);
  await supabase.from("config").insert({ key, value: String(value), updated_at: new Date().toISOString() });
}

async function _igCollabConfig() {
  const keys = ["IG_COLLAB_AUTO_ACCEPT_ENABLED", "IG_COLLAB_AUTO_ACCEPT_POLICY"];
  const { data, error } = await supabase.from("config").select("key,value,updated_at").in("key", keys).order("updated_at", { ascending: false });
  if (error) throw error;
  const latest = {};
  for (const row of data || []) if (!(row.key in latest)) latest[row.key] = row.value;
  let rawPolicy = {};
  try { rawPolicy = JSON.parse(latest.IG_COLLAB_AUTO_ACCEPT_POLICY || "{}"); } catch (_) {}
  return { enabled: latest.IG_COLLAB_AUTO_ACCEPT_ENABLED === "on", policy: normalizeCollabPolicy(rawPolicy) };
}

// 17/09/2026 — SUBSTITUÍDO como caminho principal pelo aceite instantâneo:
// core/instagram.js's publish()/publishReel() (e o equivalente em
// brasilon/core/instagram.js) já aceitam+curtem os convites que ELES
// MESMOS acabaram de criar, direto por media_id, no mesmo instante da
// publicação — sem depender deste poll. Este handler agora é só REDE DE
// SEGURANÇA (convite manual feito fora da nossa automação, ou uma falha
// pontual no aceite instantâneo). Por isso o intervalo pode ser bem mais
// largo do que os 40min de antes: teto real confirmado da Meta é 50
// chamadas/dia/conta (error_subcode 2207079, "O limite de volume diário do
// ponto de extremidade é de 50 por usuário") — 180min = 8 chamadas/dia/
// conta, folga enorme, ainda cobre qualquer coisa que escape no mesmo dia.
const IG_COLLAB_MIN_INTERVAL_MIN = 180;

async function _igCollabLastRunPorConta(accountId) {
  const { data } = await supabase
    .from("config")
    .select("value")
    .eq("key", `IG_COLLAB_LAST_RUN__${accountId}`)
    .limit(1);
  return data && data[0] ? Number(data[0].value) || 0 : 0;
}

async function handleIgCollabAutoProcess(req, res, body) {
  if (!_igCronAuthorized(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });

  try {
    const settings = await _igCollabConfig();
    if (!settings.enabled) return res.status(200).json({ ok: true, skipped: true, reason: "aceite_automatico_pausado" });

    const { data: accounts, error } = await supabase
      .from("ig_accounts")
      .select("id,username,ig_user_id,token,active")
      .eq("active", true)
      .not("token", "is", null);
    if (error) throw error;

    const recipients = (accounts || []).filter(account => {
      const username = normalizeInstagramUsername(account.username);
      return username !== "oterrasan" && settings.policy.recipients.includes(username) && account.ig_user_id && account.token;
    });
    const results = [];
    const { getCollaborationInvites, acceptCollaborationInvite, likeMedia } = await _loadInstagram();

    for (const account of recipients) {
      const recipient = normalizeInstagramUsername(account.username);
      const lastRun = await _igCollabLastRunPorConta(account.id);
      const elapsedMinutes = lastRun ? (Date.now() - lastRun) / 60000 : Infinity;
      if (elapsedMinutes < IG_COLLAB_MIN_INTERVAL_MIN) {
        results.push({ recipient, checked: false, skipped: true, reason: "intervalo_de_cota_da_meta", proxima_em_minutos: Math.ceil(IG_COLLAB_MIN_INTERVAL_MIN - elapsedMinutes) });
        continue;
      }
      try {
        const invites = await getCollaborationInvites(account.id);
        // Registra o cooldown assim que a chamada retorna (sucesso OU
        // exceção — ver catch abaixo), nunca só em caso de sucesso: uma
        // cota já esgotada faria o cron tentar de novo a cada 1min e
        // queimar o resto do dia em retries fadados a falhar.
        await _igAutoSetConfig(`IG_COLLAB_LAST_RUN__${account.id}`, Date.now());
        for (const invite of invites) {
          const source = normalizeInstagramUsername(invite.media_owner_username);
          const mediaId = String(invite.media_id || "");
          if (!shouldAutoAcceptCollab({ recipient, source, policy: settings.policy })) {
            results.push({ recipient, source, media_id: mediaId || null, skipped: true, reason: "regra_nao_autoriza" });
            continue;
          }
          if (!mediaId) {
            results.push({ recipient, source, skipped: true, reason: "convite_sem_media_id" });
            continue;
          }

          await acceptCollaborationInvite(mediaId, account.id);
          let liked = false;
          let likeError = null;
          if (settings.policy.autoLike) {
            // 24/09/2026 — mesmo fix do aceite instantâneo (core/instagram.js):
            // curtir sem nenhum retry logo após aceitar batia em erro da Meta
            // (code=100 error_subcode=33, objeto ainda não propagado). Aqui o
            // risco é bem menor (esse poll só roda a cada 180min por conta,
            // então o convite já é "velho" quando chega aqui), mas mantendo a
            // mesma resiliência por consistência.
            for (const delay of [2000, 5000, 10000]) {
              await new Promise(resolve => setTimeout(resolve, delay));
              try { await likeMedia(mediaId, account.id); liked = true; break; }
              catch (likeFailure) { likeError = redactSecrets(likeFailure?.message || String(likeFailure)); }
            }
          }
          results.push({ recipient, source, media_id: mediaId, accepted: true, liked, like_error: likeError });
          await writeLog("info", `[ig-collab] @${recipient} aceitou collab de @${source}${liked ? " e curtiu" : likeError ? ` — like_erro=${likeError}` : ""}`);
        }
        if (!invites.length) results.push({ recipient, checked: true, pending: 0 });
      } catch (accountFailure) {
        // Cobre também a falha na própria chamada getCollaborationInvites
        // (ex: rate limit) — sem isso, essa conta nunca chegaria a gravar o
        // cooldown e o cron tentaria de novo em 1min, repetindo o erro.
        try { await _igAutoSetConfig(`IG_COLLAB_LAST_RUN__${account.id}`, Date.now()); } catch (_) {}
        const safeError = redactSecrets(accountFailure?.message || String(accountFailure));
        results.push({ recipient, ok: false, error: safeError });
        await writeLog("error", `[ig-collab] @${recipient}: ${safeError}`);
      }
    }

    return res.status(200).json({
      ok: results.every(item => item.ok !== false),
      accounts_configured: settings.policy.recipients.length,
      accounts_ready: recipients.length,
      accepted: results.filter(item => item.accepted).length,
      results
    });
  } catch (failure) {
    const safeError = redactSecrets(failure?.message || String(failure));
    await writeLog("error", "[ig-collab] falha geral: " + safeError);
    return res.status(200).json({ ok: false, error: safeError });
  }
}

function _igAutoPublishedAtMs(value) {
  const raw = String(value || "").trim();
  if (!raw) return NaN;
  const hasTimezone = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(raw);
  return Date.parse(hasTimezone ? raw : `${raw}Z`);
}

function _igAutoTitleKey(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function _igAutoDiaBRT() {
  // BRT = UTC-3. Usa o "dia de calendário" em BRT, não em UTC.
  const brt = new Date(Date.now() - 3 * 3600 * 1000);
  return brt.toISOString().slice(0, 10).replace(/-/g, "");
}

// Contador via tabela config, sem upsert (a coluna "key" não tem constraint
// unique real no banco — ver CLAUDE.md, bug já documentado e corrigido em
// 13/08 e 20/08/2026). Cada publicação grava 1 linha nova com chave única
// (timestamp+random) — nunca há corrida entre chamadas concorrentes, e a
// contagem real vem de um COUNT agregado, não de leitura+soma de 1 linha.
function _igAutoInicioDiaBRT() {
  const dia = _igAutoDiaBRT();
  const iso = `${dia.slice(0, 4)}-${dia.slice(4, 6)}-${dia.slice(6, 8)}`;
  return new Date(`${iso}T00:00:00-03:00`).toISOString();
}

async function _igAutoContarHoje(accountId) {
  const { count, error } = await supabase
    .from("posts")
    .select("id", { count: "exact", head: true })
    .eq("ig_account_id", accountId)
    .not("ig_id", "is", null)
    .gte("updated_at", _igAutoInicioDiaBRT());
  if (error) throw error;
  return count || 0;
}

// 21/09/2026 — mesma contagem de _igAutoContarHoje, sem o filtro de conta —
// total real de posts-de-imagem publicados hoje (Reels NUNCA tocam
// posts.ig_id, só metrics.instagram_reel.ig_id — ver _reelsPublicarPost/
// _reelsClaim — então esta contagem é 100% feed, nunca mistura os dois).
async function _igAutoContarHojeTotal() {
  const { count, error } = await supabase
    .from("posts")
    .select("id", { count: "exact", head: true })
    .not("ig_id", "is", null)
    .gte("updated_at", _igAutoInicioDiaBRT());
  if (error) throw error;
  return count || 0;
}

// Roberto: "nós temos que ter publicado no instagram uma divisao média de
// 60% reels e 40% materias sem videos". Meta sobre o que É PUBLICADO no
// Instagram (não sobre quanto conteúdo com vídeo é gerado — isso é outro
// assunto, upstream). Reels nunca têm teto aqui — publicam sempre que
// tiverem conteúdo pronto (o objetivo é MAIS Reels, não menos). Só o feed
// de imagem se autolimita: quando a fatia de feed do dia já bateu o teto
// de 40%, esta rodada de ig_auto_publish é pulada inteira, dando espaço
// pros Reels alcançarem a proporção — na próxima checagem (Reel novo
// publicado nesse meio tempo, ou não) decide de novo. MIN_SAMPLE evita
// instabilidade nos primeiros posts do dia (ex: 1 feed/0 reels = 100%
// feed, mas não há dado suficiente ainda pra decidir travar).
const IG_REELS_TARGET_SHARE = 0.60;
const IG_RATIO_MIN_SAMPLE = 3;
// 22/09/2026 — 🔴 bug real confirmado com dado de produção: REELS_AUTOMATION_ENABLED
// estava "off" (Roberto desligou em 07/09, por outro motivo qualquer) — sem
// nenhum Reel publicado, totalReels fica travado em 0 pra sempre. Assim que
// o feed batia os 3 primeiros posts do dia (IG_RATIO_MIN_SAMPLE), a conta
// virava 3 feed/0 reels = 100% >> teto de 40%, e _igAutoFeedDeveEsperarReels()
// passava a retornar true PRA SEMPRE — travando o feed inteiro esperando por
// Reels que nunca chegam, porque estão desligados no admin. Silencioso: o
// caminho que usa isso (handleIgAutoPublish) retorna sem logar nada quando
// isso acontece. Confirmado real: feed parou às 11:30 UTC, ficou 9h+ sem
// publicar nada, com 178 matérias elegíveis esperando e zero limite batido.
// Fix: a meta de proporção só faz sentido enquanto Reels PODE publicar — se
// REELS_AUTOMATION_ENABLED está off, esperar por ele é esperar pra sempre.
async function _igAutoFeedDeveEsperarReels() {
  try {
    const reelsSettings = await _reelsAutoConfig();
    if (!reelsSettings.enabled) return false;
    const [totalFeed, totalReels] = await Promise.all([_igAutoContarHojeTotal(), _reelsAutoContarHoje()]);
    const total = totalFeed + totalReels;
    if (total < IG_RATIO_MIN_SAMPLE) return false;
    const feedShare = totalFeed / total;
    return feedShare >= (1 - IG_REELS_TARGET_SHARE);
  } catch (_) {
    return false;
  }
}

async function _igAutoRegistrarPublicacao(accountId) {
  const dia = _igAutoDiaBRT();
  const rowKey = `IG_AUTO_${dia}__${accountId}__${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  await supabase.from("config").insert({ key: rowKey, value: "1" });
}

async function handleIgPreview(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body.post_id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });

  // 28/12/2026 — mesma classe de bug do PR #1088 (handlers de ajuste/
  // remontagem manual da imagem perdiam o selo COLUNISTA + foto + nome
  // porque o select() não trazia subcategoria_slug): este preview também
  // não trazia, então nunca mostrava o retrato de colunista — mesmo com
  // foto já cadastrada — enquanto a publicação de verdade (outro select,
  // já correto) saía certa. Roberto pediu pra ver o preview ANTES de
  // publicar depois do post da Simone ter saído sem o retrato por falta
  // de foto cadastrada (já corrigido) — sem subcategoria_slug aqui, o
  // preview mentiria mesmo já estando tudo certo.
  const { data: post, error } = await supabase
    .from("posts")
    .select("id,titulo,imagem,conteudo,status,approved,subcategoria_slug")
    .eq("id", postId)
    .single();
  if (error || !post) return res.status(404).json({ ok: false, error: "materia_nao_encontrada" });

  // 30/10/2026 — cartão irônico (fundo escuro + texto, sem foto). Pedido
  // explícito de Roberto: ele escreve/edita os blocos manualmente OU deixa
  // a IA gerar um rascunho a partir do fato real da matéria — sempre
  // revisando aqui no preview antes de publicar. Nunca automático (ver
  // handleIgPublish).
  if (body.cartao_ironico) {
    let paragraphs = Array.isArray(body.paragraphs) ? body.paragraphs.filter(Boolean) : null;
    let highlights = sanitizeCardHighlights(body.highlights);
    if (!paragraphs || !paragraphs.length) {
      const factText = stripHtmlToText(post.conteudo || "").slice(0, 3000);
      const gerado = await gerarCartaoIronicoInstagram(factText, post.titulo);
      paragraphs = gerado.paragraphs;
      highlights = sanitizeCardHighlights(gerado.highlights);
    }
    const layout = sanitizeCardLayout(body.layout);
    const backgroundImageUrl = sanitizeCardBackgroundImageUrl(body.background_image_url);
    const { prepareInstagramIronicCard } = await _loadInstagramImage();
    const preview = await prepareInstagramIronicCard({
      postId: `preview-ironic-${post.id}`,
      supabase,
      paragraphs,
      highlights,
      layout,
      backgroundImageUrl
    });
    return res.status(200).json({
      ok: true,
      preview_only: true,
      cartao_ironico: true,
      post_id: post.id,
      titulo: post.titulo,
      image_url: preview.url,
      image_path: preview.path,
      generator_version: preview.version || null,
      paragraphs,
      highlights,
      layout,
      background_image_url: backgroundImageUrl
    });
  }

  if (!/^https?:\/\//i.test(String(post.imagem || ""))) {
    return res.status(400).json({ ok: false, error: "imagem_publica_ausente" });
  }

  const { prepareInstagramImage } = await _loadInstagramImage();
  const preview = await prepareInstagramImage({
    sourceUrl: post.imagem,
    postId: `preview-${post.id}`,
    supabase,
    title: post.titulo,
    tags: post.user_tags,
    colunista: await resolveColunistaFeedSignature(post)
  });
  return res.status(200).json({
    ok: true,
    preview_only: true,
    post_id: post.id,
    titulo: post.titulo,
    image_url: preview.url,
    image_path: preview.path,
    generator_version: preview.version || null
  });
}

// 10/09/2026 — Roberto: "detecte o que eu já postei manualmente no
// instagram... para que o sistema automático não republique o que já
// fiz". Causa raiz real, confirmada por leitura de código: o feed-auto só
// checava ig_id/metrics.instagram.ig_id, o Reels-auto só checava
// metrics.instagram_reel.ig_id — cada automação só enxergava a PRÓPRIA
// marca, nunca a do outro formato. Publicar manualmente como Reel não
// impedia o feed-auto de repostar a MESMA matéria como imagem (e
// vice-versa). Esta função é o único lugar que decide "já foi pro
// Instagram" — usada pelos dois lados agora.
function _jaPublicadoOuReservadoNoInstagram(post, metrics) {
  if (post?.ig_id) return true;
  if (metrics?.instagram?.ig_id) return true;
  if (metrics?.instagram_reel?.ig_id) return true;
  return false;
}

// 30/11/2026 — Roberto, após o fix do template visual da manchete: "A
// partir de agora... não haverá publicação automática no feed do portal O
// Valor Capital [no Instagram]... Você vai criar um fluxo idêntico ao
// fluxo de aprovação e edição dos vídeos, dos Reels... para que eu tenha
// total autonomia de manipular e publicar ou recusar ou revisar as
// publicações que vão para o Instagram antes delas irem." Escopo
// confirmado por ele mesmo, explicitamente: só o FEED (imagem) de "O
// Valor Capital" no Instagram — não o portal na web, não o Brasil On.
//
// Mesma arquitetura já provada nos Reels (instagram_reel_template:
// pending/ready → aprovado por Roberto no admin → só aí publica), mas sem
// a complexidade de fila assíncrona/ffmpeg/workflow do GitHub Actions que
// os Reels precisam — a imagem do Feed já renderiza na hora, dentro da
// própria function (prepareInstagramImage), então "montar" e "publicar"
// cabem nos dois na mesma chamada, sem precisar de um cron/action novo.
const FEED_TEMPLATE_VERSION = "ovc-feed-aprovacao-2026-11-v1";
function _feedTemplate(metrics) {
  return parseJsonMaybe(metrics, {})?.instagram_feed_template || null;
}

// Núcleo real de "reservar (claim atômico) + publicar no feed + comentário
// fixado + like próprio + gravar o resultado" — SEM nenhuma checagem de
// aprovação (quem chama já decidiu publicar). Usado por 2 caminhos
// DIFERENTES: (a) _publicarPostFeedAutomatico, só depois de confirmar
// aprovado===true; (b) handleIgPriorityPublish (fila prioritária —
// 01/12/2026, corrigido: selecionar matérias em Postagens e mandar pra
// fila prioritária JÁ É a aprovação do Roberto pra aquele lote específico
// — não faz sentido o mesmo item precisar passar de novo pela Fila do
// Feed genérica). `templateAtual` (se tiver image_url/caption_preview —
// normalmente só quando o post também passou pela Fila do Feed) é reusado
// ao pé da letra; sem ele, renderiza na hora com buildInstagramCaption/
// prepareInstagramImage, igual sempre funcionou pra fila prioritária.
// NUNCA usado por handleIgPublish (o botão manual único, onde Roberto já
// está olhando e decidindo publicar UM post específico, ali mesmo na tela
// — continua com sua própria cópia isolada, por design, pra nunca
// arriscar o caminho já confirmado funcionando em produção).
async function _feedPublicarAgora(post, account, opts, templateAtual) {
  const username = String(account.username || "").replace(/^@/, "").toLowerCase();
  const logTag = opts?.logTag || "[ig-auto]";
  const publishedVia = opts?.publishedVia || "ig_auto_publish";

  // 10/09/2026 — defesa extra (a conta @obrasilon já é salva com
  // distribuicao_automatica:false, então normalmente nunca chega aqui —
  // ver guard equivalente e o comentário completo em handleIgPublish).
  // Mesmo assim, nunca compor um post do OVC com o layout do OVC pra essa
  // conta, por nenhum caminho automático.
  if (username === "obrasilon") {
    return { ok: false, error: "conta_obrasilon_nao_publica_por_aqui", post_id: post.id, account_id: account.id, username };
  }

  // 01/12/2026 — Roberto: a prévia que ele aprovou tem que ser EXATAMENTE
  // o que vai ao ar, "como se fosse montado". Reusa caption_preview e
  // image_url/image_path já gravados na aprovação (congelados no momento
  // em que ele viu e aprovou) em vez de regenerar — regenerar aqui corria
  // o risco real de sair diferente do que foi aprovado (ex.: a legenda
  // inclui a data de hoje; se publicar num dia depois de aprovar, a data
  // mudaria sem ele nunca ter visto essa versão). Sem template (fila
  // prioritária de um post que nunca passou pela Fila do Feed), renderiza
  // na hora, igual sempre funcionou.
  const caption = String(templateAtual?.caption_preview || "").trim() || buildInstagramCaption(post);
  const imagemAprovada = templateAtual?.image_url ? { url: templateAtual.image_url, path: templateAtual.image_path || null } : null;
  const now = new Date().toISOString();
  const claimId = `processing:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;

  const { data: claimedRows, error: claimError } = await supabase
    .from("posts")
    .update({ ig_id: claimId, updated_at: now })
    .eq("id", post.id)
    .is("ig_id", null)
    .select("id");
  if (claimError) {
    return { ok: false, error: "erro_reserva_publicacao", post_id: post.id, account_id: account.id, username };
  }
  if (!claimedRows?.length) {
    return { ok: true, skipped: true, reason: "materia_ja_reservada_ou_publicada", post_id: post.id, account_id: account.id, username };
  }

  try {
    const { prepareInstagramImage } = await _loadInstagramImage();
    const { publish, collaboratorForFeedPost, collaboratorForColunista, collaboratorForSubject, getAccount, postComment, likeMedia } = await _loadInstagram();
    const instagramImage = imagemAprovada || await prepareInstagramImage({ sourceUrl: post.imagem, postId: post.id, supabase, title: post.titulo, tags: post.user_tags, crop: templateAtual?.crop || null, colunista: await resolveColunistaFeedSignature(post) });
    const colunistaHandles = collaboratorForColunista(post);
    const subjectHandle = colunistaHandles.length ? null : collaboratorForSubject(post);
    const ig = await publish(instagramImage.url, caption, account.id, { collaborators: colunistaHandles, collaborator: subjectHandle || await collaboratorForFeedPost(post), colunistaCollab: Boolean(colunistaHandles.length), subjectCollab: Boolean(subjectHandle) });
    const firstCommentText = buildInstagramFirstComment(post);
    let firstComment = null;
    let firstCommentError = null;
    let selfLike = null;
    let selfLikeError = null;
    if (firstCommentText) {
      try {
        const acc = await getAccount(ig.account_id);
        firstComment = await postComment(ig.id, firstCommentText, acc?.token);
      } catch (commentError) {
        firstCommentError = redactSecrets(commentError?.message || String(commentError));
      }
    }
    try {
      selfLike = await likeMedia(ig.id, ig.account_id);
    } catch (likeError) {
      selfLikeError = redactSecrets(likeError?.message || String(likeError));
    }

    const metrics = parseJsonMaybe(post.metrics, {});
    const patch = {
      ig_id: ig.id,
      ig_account_id: ig.account_id,
      updated_at: now,
      metrics: {
        ...metrics,
        instagram: {
          ig_id: ig.id,
          account_id: ig.account_id,
          username: ig.username,
          image_url: instagramImage.url,
          image_path: instagramImage.path,
          published_at: now,
          published_via: publishedVia,
          quota_before_publish: ig.quota_before || null,
          first_comment_text: firstCommentText,
          first_comment_id: firstComment?.id || null,
          first_comment_error: firstCommentError,
          self_like_success: selfLike?.success === true,
          self_like_error: selfLikeError
        }
      }
    };

    const { error: updateError } = await supabase.from("posts").update(patch).eq("id", post.id);
    if (updateError) {
      const fallbackPatch = { ig_account_id: ig.account_id, updated_at: now, metrics: patch.metrics };
      const { error: fallbackError } = await supabase.from("posts").update(fallbackPatch).eq("id", post.id);
      if (fallbackError) throw updateError;
    }

    try { await _igAutoRegistrarPublicacao(account.id); } catch (_) {}
    await writeLog("info", `${logTag} @${username} publicado: ${post.titulo} | ig:${ig.id}`);

    return {
      ok: true,
      published: true,
      post_id: post.id,
      titulo: post.titulo,
      ig_id: ig.id,
      account_id: ig.account_id,
      username: ig.username,
      first_comment_id: firstComment?.id || null,
      first_comment_error: firstCommentError,
      self_like_success: selfLike?.success === true,
      self_like_error: selfLikeError
    };
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    try {
      await supabase
        .from("posts")
        .update({ ig_id: null, error_msg: safeError, updated_at: new Date().toISOString() })
        .eq("id", post.id)
        .eq("ig_id", claimId);
    } catch (_) {}
    await writeLog("error", `${logTag} @${username} falhou: ${safeError}`);
    return { ok: false, error: safeError, post_id: post.id, account_id: account.id, username };
  }
}

// 28/12/2026 — Roberto: "programe as colunas... para irem pro instagram,
// assim que publicadas no portal. todos os colunistas devem ter este
// comportamento... receberem colabs, teremo template correto de
// colunista e é isso." Chamada a partir de TODO caminho que publica uma
// coluna no portal (handleApprovePortal: aprovar/editar_aprovar/
// aprovar_lote; e handleAdminColunistaPost, que publica direto sem
// passar por aprovação) — publica no Feed do Instagram NA HORA, sem
// esperar o próximo ciclo do ig_auto_publish (cron de 30min, que escolhe
// candidatos por ordem própria e pode demorar bem mais que isso pra
// chegar numa coluna específica). Reusa 100% _feedPublicarAgora — o
// template oficial de colunista (selo, foto circular, nome) e a collab
// (collaboratorForColunista) já são resolvidos lá dentro, sem duplicar
// nada. Nunca publica 2x: _jaPublicadoOuReservadoNoInstagram já cobre
// esse caso. Sempre best-effort — uma falha aqui NUNCA pode derrubar a
// publicação da coluna no portal, por isso o try/catch externo.
async function _autoPublicarColunaNoInstagramSeAplicavel(post) {
  try {
    if (!post) return;
    const slug = String(post.subcategoria_slug || "").trim().toLowerCase();
    if (!ALLOWED_COLUNISTAS_SLUGS.includes(slug)) return;
    if (!/^https?:\/\//i.test(String(post.imagem || ""))) {
      await writeLog("info", `[colunista-auto] ${post.id} sem imagem pública — não publicado no Feed`);
      return;
    }
    const metrics = parseJsonMaybe(post.metrics, {});
    if (_jaPublicadoOuReservadoNoInstagram(post, metrics)) return;
    const reelTemplate = _reelsTemplate(post.metrics);
    if (reelTemplate && reelTemplate.status !== "embed_only" && !reelTemplate.exhausted) return;

    const settings = await _igAutoConfig();
    let account = null;
    if (post.ig_account_id) {
      const { data } = await supabase.from("ig_accounts").select("*").eq("id", String(post.ig_account_id)).eq("active", true).not("token", "is", null).maybeSingle();
      account = data || null;
    }
    if (!account) {
      const { data } = await supabase.from("ig_accounts").select("*").eq("username", settings.feedPublisher || "ovalorcapital").eq("active", true).not("token", "is", null).limit(1);
      account = data?.[0] || null;
    }
    if (!account) {
      await writeLog("error", `[colunista-auto] ${post.id} sem conta ativa pra publicar`);
      return;
    }

    const hasAccountLimit = account.limite_diario !== null && account.limite_diario !== undefined && String(account.limite_diario).trim() !== "";
    const accountLimitRaw = hasAccountLimit ? Number(account.limite_diario) : settings.dailyLimit;
    const accountLimit = Number.isFinite(accountLimitRaw) ? Math.max(0, Math.floor(accountLimitRaw)) : 0;
    if (accountLimit > 0 && (await _igAutoContarHoje(account.id)) >= accountLimit) {
      await writeLog("info", `[colunista-auto] ${post.id} adiado — limite diário da conta atingido`);
      return;
    }

    await _feedPublicarAgora(post, account, { logTag: "[colunista-auto]", publishedVia: "colunista_auto_publish" }, null);
  } catch (e) {
    await writeLog("error", "[colunista-auto] falha inesperada: " + redactSecrets(e?.message || String(e)));
  }
}

// Wrapper usado pelos caminhos que escolhem o post SOZINHOS, sem Roberto
// ter decidido aquele item específico: a descoberta automática
// (_igAutoProcessAccount) e handleFeedRemontar/handleFeedSetAdjustments
// indiretamente (via _prepararFeedParaAprovacao). Com aprovado!==true:
// SEM opts.autoAprova (default) — só prepara e espera clique no admin,
// mesmo comportamento criado em 30/11/2026 (ver FEED_TEMPLATE_VERSION
// acima). COM opts.autoAprova (toggle "Publicar sem aprovar" ligado,
// 16/12/2026 — Roberto, depois de confirmar o template novo: "o layout tá
// correto, libera, não dá pra eu ficar aprovando um a um") — publica na
// hora, reusando a imagem/legenda recém-renderizada, sem esperar clique
// nenhum. A fila prioritária (handleIgPriorityPublish) NÃO usa este
// wrapper — ela chama _feedPublicarAgora direto, porque selecionar um
// lote em Postagens já É a aprovação do Roberto pra aqueles itens (ver
// comentário em _feedPublicarAgora).
async function _publicarPostFeedAutomatico(post, account, opts) {
  const metricsAtual = parseJsonMaybe(post.metrics, {});
  const templateAtual = _feedTemplate(metricsAtual);
  if (!(templateAtual?.aprovado === true)) {
    const resultadoPreparo = await _prepararFeedParaAprovacao(post, account, metricsAtual, templateAtual, opts?.logTag || "[ig-auto]");
    // 16/12/2026 — com opts.autoAprova ligado (toggle "Publicar sem
    // aprovar", ver _igAutoConfig/settings.autoAprova), não para na
    // preparação: publica na hora, reusando a MESMA imagem/legenda que
    // acabou de ser renderizada/congelada acima — nunca regenera de novo,
    // mesma garantia de "o que foi montado é o que vai ao ar" que já
    // valia pro fluxo aprovado manualmente.
    if (!opts?.autoAprova || !resultadoPreparo.ok || !resultadoPreparo.template || resultadoPreparo.template.status !== "ready") {
      return resultadoPreparo;
    }
    const postComTemplateFresco = { ...post, metrics: resultadoPreparo.metrics || metricsAtual };
    return await _feedPublicarAgora(postComTemplateFresco, account, opts, resultadoPreparo.template);
  }
  return await _feedPublicarAgora(post, account, opts, templateAtual);
}

// 01/12/2026 — Roberto: "EDITOR IDENTICO AO EDITOR DOS REELS... IGUAL EM
// TODAS AS FUNCIONALIDADES" — o recorte-só (_feedSanitizarCrop, fração
// 0-0,6 por lado, sem posição/tamanho) foi substituído pelo mesmo
// `layout:{crop,rect}` dos Reels (ver _feedSanitizarLayout, logo depois de
// _reelsSanitizarBordaCor acima) — contrato idêntico, não mais dois
// formatos diferentes pros dois editores.

// Renderiza a imagem real do Feed (mesma prepareInstagramImage que o
// publish de verdade usa) + a legenda, e deixa pronto pra Roberto revisar
// e aprovar no admin — nunca publica. Idempotente: se já está "ready"
// esperando aprovação, não re-renderiza de novo a cada chamada. layout/
// headline/borda_cor/caption_override (se presentes em templateAtual) são
// sempre repassados pro resultado — remontar sem tocar neles preserva o
// que já estava ajustado; handleFeedAprovar/_publicarPostFeedAutomatico
// reusam image_url/caption_preview gravados aqui ao pé da letra na hora de
// publicar, nunca regeneram — garante que o que foi aprovado é
// exatamente, byte a byte, o que vai ao ar.
// 01/12/2026 — `layout` substitui o antigo `crop` solto (ver
// _feedSanitizarLayout em api/manage.js) — paridade de contrato com
// reels_set_layout. Templates antigos salvos só com `crop` (antes do
// editor completo existir) continuam funcionando: tratados como
// `{crop, rect:null}`, nunca perdem o recorte já feito.
async function _prepararFeedParaAprovacao(post, account, metricsAtual, templateAtual, logTag) {
  const username = String(account.username || "").replace(/^@/, "").toLowerCase();
  if (templateAtual?.status === "ready" && templateAtual?.version === FEED_TEMPLATE_VERSION) {
    return { ok: true, skipped: true, reason: "aguardando_aprovacao_no_admin", post_id: post.id, titulo: post.titulo, template: templateAtual, metrics: metricsAtual };
  }
  const layout = templateAtual?.layout || (templateAtual?.crop ? { crop: templateAtual.crop, rect: null } : null);
  const headline = templateAtual?.headline || null;
  const bordaCor = templateAtual?.borda_cor || null;
  const captionOverride = String(templateAtual?.caption_override || "").trim() || null;
  const now = new Date().toISOString();
  try {
    const { prepareInstagramImage } = await _loadInstagramImage();
    const instagramImage = await prepareInstagramImage({ sourceUrl: post.imagem, postId: post.id, supabase, title: post.titulo, tags: post.user_tags, layout, headline, bordaCor, colunista: await resolveColunistaFeedSignature(post) });
    const caption = captionOverride || buildInstagramCaption(post);
    const novoTemplate = {
      version: FEED_TEMPLATE_VERSION,
      status: "ready",
      aprovado: false,
      account_id: account.id,
      username,
      image_url: instagramImage.url,
      image_path: instagramImage.path,
      caption_preview: caption,
      layout,
      headline,
      borda_cor: bordaCor,
      caption_override: captionOverride,
      prepared_at: now
    };
    const { error } = await supabase.from("posts").update({ metrics: { ...metricsAtual, instagram_feed_template: novoTemplate }, updated_at: now }).eq("id", post.id);
    if (error) throw error;
    await writeLog("info", `${logTag} @${username} pronto pra aprovação: ${post.titulo}`);
    return { ok: true, prepared: true, aguardando_aprovacao: true, post_id: post.id, titulo: post.titulo, account_id: account.id, username, template: novoTemplate, metrics: { ...metricsAtual, instagram_feed_template: novoTemplate } };
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    try {
      await supabase.from("posts").update({
        metrics: { ...metricsAtual, instagram_feed_template: { version: FEED_TEMPLATE_VERSION, status: "error", aprovado: false, error: safeError, layout, headline, borda_cor: bordaCor, caption_override: captionOverride, updated_at: now } },
        updated_at: now
      }).eq("id", post.id);
    } catch (_) {}
    await writeLog("error", `${logTag} @${username} falhou ao montar: ${safeError}`);
    return { ok: false, error: safeError, post_id: post.id };
  }
}

async function _igAutoProcessAccount(account, candidatos, settings, agoraMs) {
  const username = String(account.username || "").replace(/^@/, "").toLowerCase();
  const isDefaultAccount = username === (settings.feedPublisher || "ovalorcapital");
  const hasAccountLimit = account.limite_diario !== null
    && account.limite_diario !== undefined
    && String(account.limite_diario).trim() !== "";
  const accountLimitRaw = hasAccountLimit ? Number(account.limite_diario) : settings.dailyLimit;
  const accountLimit = Number.isFinite(accountLimitRaw) ? Math.max(0, Math.floor(accountLimitRaw)) : 0;

  let publicadosHoje;
  try {
    publicadosHoje = await _igAutoContarHoje(account.id);
  } catch (e) {
    return { ok: false, account_id: account.id, username, error: "erro_contador: " + redactSecrets(e?.message || String(e)) };
  }
  if (accountLimit > 0 && publicadosHoje >= accountLimit) {
    return { ok: true, skipped: true, reason: "limite_diario_da_conta_atingido", account_id: account.id, username, publicados_hoje: publicadosHoje, limite: accountLimit };
  }

  // 30/11/2026 — FASE 1: existe algo que Roberto já APROVOU, pronto pra
  // publicar nesta conta? Publica esse primeiro, sem checar os filtros de
  // "candidato novo" abaixo (categoria/idade/etc já foram aplicados quando
  // esse post foi preparado — o tique dele agora vale mais, mesmo padrão já
  // usado pelos Reels em _reelsAutoContarHoje/handleReelsAutoPublish).
  const aprovadosProntos = candidatos
    .filter((p) => {
      const assignedAccountId = String(p.ig_account_id || "");
      const routedToAccount = assignedAccountId ? assignedAccountId === String(account.id) : isDefaultAccount;
      if (!routedToAccount) return false;
      const metrics = parseJsonMaybe(p.metrics, {});
      const tpl = _feedTemplate(metrics);
      if (!tpl || tpl.status !== "ready" || tpl.version !== FEED_TEMPLATE_VERSION || tpl.aprovado !== true) return false;
      if (_jaPublicadoOuReservadoNoInstagram(p, metrics)) return false;
      return true;
    })
    .sort((a, b) => (Date.parse(_feedTemplate(parseJsonMaybe(a.metrics, {}))?.aprovado_em || "") || 0) - (Date.parse(_feedTemplate(parseJsonMaybe(b.metrics, {}))?.aprovado_em || "") || 0));
  if (aprovadosProntos.length) {
    const resultado = await _publicarPostFeedAutomatico(aprovadosProntos[0], account, { logTag: "[ig-auto]", publishedVia: "ig_auto_publish", autoAprova: settings.autoAprova });
    if (resultado.ok && resultado.published) return { ...resultado, publicados_hoje: publicadosHoje + 1 };
    return resultado;
  }

  // FASE 2: nenhum aprovado esperando — prepara um candidato novo pra
  // Roberto revisar (nunca publica sozinho, ver _publicarPostFeedAutomatico).
  const titulosJaPublicados = new Set(
    candidatos
      .filter((p) => String(p.ig_account_id || "") === String(account.id) && _jaPublicadoOuReservadoNoInstagram(p, parseJsonMaybe(p.metrics, {})))
      .map((p) => _igAutoTitleKey(p.titulo))
      .filter(Boolean)
  );

  const elegivel = (p) => {
    const assignedAccountId = String(p.ig_account_id || "");
    const routedToAccount = assignedAccountId
      ? assignedAccountId === String(account.id)
      : isDefaultAccount;
    if (!routedToAccount) return false;

    const publishedAtMs = _igAutoPublishedAtMs(p.published_at);
    const idadeMs = agoraMs - publishedAtMs;
    if (!Number.isFinite(publishedAtMs) || idadeMs < 0 || idadeMs > IG_AUTO_IDADE_MAXIMA_MS) return false;
    if (!/^https?:\/\//i.test(String(p.imagem || ""))) return false;
    // 21/09/2026 — Roberto: "os vídeos devem ser prioridade de publicação
    // no instagram". Um post que TEM um template de Reel ATIVO (a captura
    // automática do Bacci sempre cria um — ver enfileirarReelBacciSeHouver
    // em api/run_portal.js; um upload/link colado manualmente no admin
    // também cria, via reels_set_source) e ainda não esgotou as tentativas
    // fica RESERVADO pro reels_auto_publish — nunca pode ser "gasto" aqui
    // como post de imagem comum antes de ter a chance de virar Reel.
    // 23/09/2026 — 🔴 bug real corrigido: antes checava video_url (regex +
    // não-YouTube) pra decidir se reservava — mas vídeo do Bacci vindo do
    // YouTube (o formato mais comum hoje) tem video_url DELIBERADAMENTE
    // null (só o template em metrics é gravado, ver comentário de
    // enfileirarReelBacciSeHouver: "posts.video_url... fica de fora nesse
    // caso"), então NUNCA era reservado — o feed de imagem podia publicar
    // a matéria antes do Reel ter qualquer chance, mesmo com um template
    // pending/ready esperando. A checagem certa é o STATUS do template,
    // não video_url: "embed_only" (Roberto colou um link do YouTube
    // manualmente no admin — nunca vira Reel, blindagem de direito
    // autoral) é o único status que de fato NUNCA vai virar Reel — esse
    // não reserva (bloquear esse caso deixaria a matéria presa pra
    // sempre, sem publicar de jeito nenhum). Qualquer outro status ativo
    // (pending/processing/error/ready) tem chance real e reserva.
    {
      const template = _reelsTemplate(p.metrics);
      if (template && template.status !== "embed_only" && !template.exhausted) return false;
    }
    const tags = Array.isArray(p.user_tags) ? p.user_tags : parseJsonMaybe(p.user_tags, []);
    const categoria = String(tags[0] || "").trim().toLowerCase();
    const metrics = parseJsonMaybe(p.metrics, {});
    // 25/12/2026 — Roberto: colunas do motor automático diário
    // (autoColunaDiaria, api/run_portal.js — metrics.coluna_auto:true) também
    // precisam ir pro Instagram ("linha de produção... portal e instagram").
    // Exceção estreita, SÓ pra essas: a fonte de cada persona já é restrita a
    // categorias institucionais/econômicas (nunca esporte/fofoca/novela), que
    // foi exatamente a preocupação de Roberto em 12/11/2026 ao tirar
    // "colunistas" do Set geral — coluna MANUAL continua de fora do feed
    // automático, só a automática entra.
    const colunaAutoElegivel = categoria === "colunistas" && metrics?.coluna_auto === true;
    if (!settings.categories.has(categoria) && !colunaAutoElegivel) return false;
    if (_jaPublicadoOuReservadoNoInstagram(p, metrics)) return false;
    if (titulosJaPublicados.has(_igAutoTitleKey(p.titulo))) return false;
    // 30/11/2026 — já tem item de aprovação do feed (pronto, aprovado ou com
    // erro) — nunca escolher de novo como "candidato novo", senão o mesmo
    // post seria re-renderizado a cada tick enquanto espera revisão, e a
    // fila de aprovação nunca cresceria além de 1 item.
    if (_feedTemplate(metrics)) return false;
    return true;
  };
  const categoriaDe = (p) => {
    const tags = Array.isArray(p.user_tags) ? p.user_tags : parseJsonMaybe(p.user_tags, []);
    return String(tags[0] || "").trim().toLowerCase();
  };
  // 01/10/2026 — Roberto ("reprogramar tudo", madrugada): "vamos concentrar
  // em politica e policia (crimes, conteudos mais pesados) 60% dos
  // conteudos, e o restante ocupa 40%." Substitui a prioridade fixa
  // "política sempre primeiro" de 08/09/2026 por um sorteio ponderado por
  // rodada — mesma estratégia já usada pra meta de proporção dos Reels
  // (21/09/2026): acerta a proporção em média ao longo do dia, sem travar
  // nenhuma rodada quando o grupo sorteado está vazio (cai pro outro grupo
  // em vez de pular a publicação).
  // "Polícia" = brasil-on vindo especificamente do canal Bacci
  // (publish_method==="brasilon", confirmado por Roberto: "politica vem
  // da jovem pan quase sempre... bacci e metropoles (reels) sao perfeitos
  // pra isso, crimes e coisas mais pesadas") E batendo alguma palavra da
  // mesma lista de crime/violência já usada pra escolher colaborador
  // (POLICIA_KW, core/instagram.js) — reaproveitada aqui, nunca duplicada
  // (import dinâmico de propósito, nunca estático — ver _loadInstagram()).
  const { POLICIA_KW } = await _loadInstagram();
  const ehPoliticaOuPolicia = (p) => {
    const categoria = categoriaDe(p);
    if (categoria === "politica") return true;
    if (categoria !== "brasil-on" || String(p.publish_method || "") !== "brasilon") return false;
    const texto = `${p.titulo || ""} ${p.comentario_fixado || ""}`.toLowerCase();
    return POLICIA_KW.some((kw) => texto.includes(kw));
  };
  const grupoPrioritario = candidatos.filter((p) => elegivel(p) && ehPoliticaOuPolicia(p));
  const grupoResto = candidatos.filter((p) => elegivel(p) && !ehPoliticaOuPolicia(p));
  // 28/09/2026 — nunca repetir entre OVC e Brasil ON: pula matéria que já
  // saiu no Instagram do Brasil ON (preservado, só reorganizado em torno
  // do sorteio ponderado acima).
  const ordem = (grupoPrioritario.length && grupoResto.length)
    ? (Math.random() < 0.6 ? [...grupoPrioritario, ...grupoResto] : [...grupoResto, ...grupoPrioritario])
    : [...grupoPrioritario, ...grupoResto];
  let post = null;
  for (const p of ordem) {
    if (await _jaPublicadoNoFeedDoBrasilOn(p.id)) continue;
    post = p;
    break;
  }

  if (!post) {
    await writeLog("info", `[ig-auto] @${username}: nenhuma matéria elegível`);
    return { ok: true, skipped: true, reason: "nenhum_candidato_recente_elegivel", account_id: account.id, username, janela_horas: IG_AUTO_JANELA_HORAS, publicados_hoje: publicadosHoje };
  }

  const resultado = await _publicarPostFeedAutomatico(post, account, { logTag: "[ig-auto]", publishedVia: "ig_auto_publish", autoAprova: settings.autoAprova });
  if (resultado.ok && resultado.published) {
    return { ...resultado, publicados_hoje: publicadosHoje + 1 };
  }
  return resultado;
}

// ══════════════════════════════════════════════════════
// APROVAÇÃO DO FEED DO OVC — 30/11/2026, a pedido de Roberto (ver comentário
// completo em _publicarPostFeedAutomatico/FEED_TEMPLATE_VERSION acima): tica
// "aprovado" no admin e só aí o sistema publica sozinho — mesmo espírito da
// fila de Reels logo abaixo, sem a complexidade de fila assíncrona (a
// imagem já vem pronta, renderizada na hora em que entrou na fila).
// ══════════════════════════════════════════════════════
async function handleFeedAprovar(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });
  const aprovar = body?.aprovado !== false;

  const { data: post, error } = await supabase.from("posts").select("id,titulo,metrics,ig_id").eq("id", postId).single();
  if (error || !post) return res.status(404).json({ ok: false, error: "post_not_found" });
  const metrics = parseJsonMaybe(post.metrics, {});
  const tpl = metrics.instagram_feed_template;
  if (!tpl || tpl.status !== "ready") return res.status(409).json({ ok: false, error: "materia_sem_imagem_pronta_para_aprovar" });
  if (_jaPublicadoOuReservadoNoInstagram(post, metrics)) {
    return res.status(409).json({ ok: false, error: "materia_ja_publicada_no_instagram" });
  }

  const now = new Date().toISOString();
  metrics.instagram_feed_template = aprovar
    ? { ...tpl, aprovado: true, aprovado_em: tpl.aprovado === true && tpl.aprovado_em ? tpl.aprovado_em : now }
    : { ...tpl, aprovado: false, aprovado_em: null, removido_da_fila_em: now };
  const { error: upErr } = await supabase.from("posts").update({ metrics, updated_at: now }).eq("id", postId);
  if (upErr) throw upErr;
  await writeLog("info", `[ig-feed] ${aprovar ? "aprovado pra publicar no feed" : "retirado da fila de aprovação"}: ${post.titulo || postId}`);
  return res.status(200).json({ ok: true, aprovado: aprovar });
}

// "Recusar" — Roberto nunca mais vê este post na fila de aprovação do feed
// (diferente de só desmarcar aprovado, que deixa continuar na fila pronto
// pra reconsiderar depois). Não apaga a legenda/imagem já renderizadas —
// só marca como descartado.
async function handleFeedRejeitar(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });

  const { data: post, error } = await supabase.from("posts").select("id,titulo,metrics").eq("id", postId).single();
  if (error || !post) return res.status(404).json({ ok: false, error: "post_not_found" });
  const metrics = parseJsonMaybe(post.metrics, {});
  const tpl = metrics.instagram_feed_template;
  if (!tpl) return res.status(409).json({ ok: false, error: "materia_sem_template_de_feed" });

  const now = new Date().toISOString();
  metrics.instagram_feed_template = { ...tpl, status: "rejeitado", aprovado: false, aprovado_em: null, rejeitado_em: now };
  const { error: upErr } = await supabase.from("posts").update({ metrics, updated_at: now }).eq("id", postId);
  if (upErr) throw upErr;
  await writeLog("info", `[ig-feed] recusado (nunca mais entra na fila): ${post.titulo || postId}`);
  return res.status(200).json({ ok: true, rejeitado: true });
}

// "Revisar" — remonta a imagem/legenda do zero agora, na hora (não espera o
// próximo tick do cron) — útil se Roberto editou a foto/título do post, ou
// se o render deu erro e ele quer tentar de novo. Reaproveita a mesma
// _prepararFeedParaAprovacao de sempre, nunca duplica a lógica de render.
// Mesma cadeia de fallback de conta usada por handleFeedRemontar e
// handleFeedSetAdjustments: a conta já atribuída ao post, senão a
// publicadora padrão configurada, senão qualquer conta ativa com token.
async function _feedResolveAccount(post, settings) {
  if (post.ig_account_id) {
    const { data } = await supabase.from("ig_accounts").select("*").eq("id", post.ig_account_id).limit(1);
    if (data?.[0]) return data[0];
  }
  {
    const { data } = await supabase.from("ig_accounts").select("*").eq("username", settings.feedPublisher).eq("active", true).not("token", "is", null).limit(1);
    if (data?.[0]) return data[0];
  }
  const { data } = await supabase.from("ig_accounts").select("*").eq("active", true).not("token", "is", null).limit(1);
  return data?.[0] || null;
}

// 09/12/2026 — Roberto pediu pra remontar em massa os posts da Fila do Feed
// (template antigo, com caixa amarela). Utilitário read-only de apoio: lista
// os ids dos posts com instagram_feed_template "ready" — mesmo filtro usado
// por FeedFilaAprovacao() no admin (sb client-side), só que aqui do lado do
// servidor, pra poder ser chamado em lote de fora.
//
// 09/12/2026 (correção, mesma sessão) — Roberto, após ver publicado de
// verdade com a manchete ilegível: "aplique as correções urgentemente em
// todos os posts que já estão aprovados na fila". Filtro original excluía
// quem já tinha aprovado===true (só pegava "aguardando aprovação"). Agora
// lista TODO post com template "ready" ainda não publicado no Instagram
// (aprovado ou não) — handleFeedRemontar já bloqueia sozinho quem já foi
// publicado/reservado (_jaPublicadoOuReservadoNoInstagram), então é seguro
// incluir os aprovados aqui: remontar não republica nada, só regenera a
// imagem e o template volta a "pending" até Roberto aprovar de novo.
async function handleFeedListarPendentes(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const { data, error } = await supabase
    .from("posts").select("id,titulo,metrics,ig_id")
    .not("metrics->instagram_feed_template", "is", null)
    .order("updated_at", { ascending: false })
    .limit(400);
  if (error) return res.status(200).json({ ok: false, error: error.message });
  const ids = (data || [])
    .map(p => ({ id: p.id, titulo: p.titulo, ig_id: p.ig_id, m: parseJsonMaybe(p.metrics, {}) }))
    .filter(p => p.m?.instagram_feed_template?.status === "ready" && !_jaPublicadoOuReservadoNoInstagram({ ig_id: p.ig_id }, p.m))
    .map(p => ({ id: p.id, titulo: p.titulo }));
  return res.status(200).json({ ok: true, count: ids.length, ids });
}

// 25/12/2026 — listagem de leitura pontual (autenticada igual a qualquer
// outra ação de admin), pra Roberto conseguir ver/aprovar em lote as
// matérias de coluna que ficaram pendentes antes do fix de
// autoColunaDiaria() (colunas automáticas agora publicam direto — essa
// ação cobre o estoque de pendentes manuais/antigas, inclusive as de
// colunista submetidas via admin/colunista).
async function handleListarPendentesColunista(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const { data, error } = await supabase
    .from("posts").select("id,titulo,subcategoria,subcategoria_slug,created_at")
    .eq("publish_method", "colunista").eq("status", "pendente")
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) return res.status(200).json({ ok: false, error: error.message });
  return res.status(200).json({ ok: true, count: (data || []).length, posts: data || [] });
}

async function handleFeedRemontar(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });

  const { data: post, error } = await supabase.from("posts").select("id,titulo,imagem,user_tags,subcategoria_slug,metrics,ig_id,ig_account_id").eq("id", postId).single();
  if (error || !post) return res.status(404).json({ ok: false, error: "post_not_found" });
  const metrics = parseJsonMaybe(post.metrics, {});
  if (_jaPublicadoOuReservadoNoInstagram(post, metrics)) {
    return res.status(409).json({ ok: false, error: "materia_ja_publicada_no_instagram" });
  }
  const tplAtual = metrics.instagram_feed_template;

  const settings = await _igAutoConfig();
  const account = await _feedResolveAccount(post, settings);
  if (!account) return res.status(409).json({ ok: false, error: "nenhuma_conta_ativa_disponivel" });

  const resultado = await _prepararFeedParaAprovacao(post, account, metrics, { ...tplAtual, status: "pending" }, "[ig-feed-remontar]");
  if (!resultado.ok) return res.status(200).json({ ok: false, error: resultado.error || "falha_ao_remontar" });
  const { data: fresh } = await supabase.from("posts").select("metrics").eq("id", postId).single();
  return res.status(200).json({ ok: true, metrics: fresh?.metrics || null });
}

// 01/12/2026 — Roberto: "EU QUERO ESSA BUCETA DE EDITOR IDENTICO AO EDITOR
// DOS REELS... IGUAL EM TODAS AS FUNCIONALIDADES" — mesmo contrato exato
// de handleReelsSetLayout (ver acima): campo ausente no corpo = mantém o
// que já tinha; null explícito = reseta pro automático; objeto inválido =
// 400. Sempre remonta na hora (síncrono, sem fila — Feed não depende de
// runner externo como o Reel) e devolve o metrics fresco pro admin já
// atualizar a prévia.
// 09/12/2026 — correção do comentário acima: "Reel não tem caption_override"
// deixou de ser verdade — Roberto reportou a legenda do Reel sempre
// voltando pro automático (porque, de fato, nunca existia a opção de
// editar). handleReelsSetLayout ganhou o mesmo campo, com o mesmo
// contrato (ver lá).
async function handleFeedSetAdjustments(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });

  const { data: post, error } = await supabase.from("posts").select("id,titulo,imagem,user_tags,subcategoria_slug,metrics,ig_id,ig_account_id").eq("id", postId).single();
  if (error || !post) return res.status(404).json({ ok: false, error: "post_not_found" });
  const metrics = parseJsonMaybe(post.metrics, {});
  if (_jaPublicadoOuReservadoNoInstagram(post, metrics)) {
    return res.status(409).json({ ok: false, error: "materia_ja_publicada_no_instagram" });
  }
  const previous = metrics.instagram_feed_template || {};

  let layout = previous.layout || (previous.crop ? { crop: previous.crop, rect: null } : null);
  if (body?.layout !== undefined) {
    if (body.layout === null) layout = null;
    else {
      const sanitized = _feedSanitizarLayout(body.layout);
      if (!sanitized) return res.status(400).json({ ok: false, error: "enquadramento_invalido" });
      layout = sanitized;
    }
  }
  let headline = previous.headline || null;
  if (body?.headline !== undefined) {
    headline = body.headline === null ? null : _feedSanitizarManchete(body.headline);
  }
  let bordaCor = previous.borda_cor || null;
  if (body?.borda_cor !== undefined) {
    bordaCor = _reelsSanitizarBordaCor(body.borda_cor);
  }
  let captionOverride = previous.caption_override || null;
  if (body?.caption_override !== undefined) {
    const txt = body.caption_override === null ? "" : String(body.caption_override).trim();
    captionOverride = txt ? txt.slice(0, 2200) : null;
  }

  const settings = await _igAutoConfig();
  const account = await _feedResolveAccount(post, settings);
  if (!account) return res.status(409).json({ ok: false, error: "nenhuma_conta_ativa_disponivel" });

  const resultado = await _prepararFeedParaAprovacao(post, account, metrics, { ...previous, status: "pending", layout, headline, borda_cor: bordaCor, caption_override: captionOverride }, "[ig-feed-ajustar]");
  if (!resultado.ok) return res.status(200).json({ ok: false, error: resultado.error || "falha_ao_montar" });
  const { data: fresh } = await supabase.from("posts").select("metrics").eq("id", postId).single();
  return res.status(200).json({ ok: true, metrics: fresh?.metrics || null });
}

// 24/12/2026 — Roberto, furioso, com razão: a tela "Ajustar foto, manchete
// e borda do Feed" sempre mostrou uma SIMULAÇÃO em CSS do resultado (texto
// na própria tela: "A prévia aqui é aproximada") — e comparando a imagem
// REAL já publicada de uma matéria real (Ministros de Lula 2027) contra
// essa simulação, a divergência era visível de verdade: falta o badge de
// categoria, falta o ícone da marca (só o texto), proporção da foto
// diferente. "EU QUERO QUE ESTA TELA MOSTRE EXATAMENTE O QUE VAI PRO AR...
// QUERO QUE SEJA O ESPELHO PERFEITO, IDENTICO."
// Esta action gera a imagem de VERDADE (mesma buildInstagramImageBuffer
// usada por _prepararFeedParaAprovacao/handleIgPublish — nunca uma
// reconstrução em CSS) com o layout/manchete/borda que o editor tem
// agora, SEM gravar nada no banco nem fazer upload pro Storage — devolve
// o buffer direto como data URL. O Feed é síncrono (ao contrário do Reel,
// que depende de um runner externo de ffmpeg) — dá pra gerar a prévia
// real a cada ajuste, com debounce no frontend, sem precisar de fila.
async function handleFeedPreview(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });

  const { data: post, error } = await supabase.from("posts").select("id,titulo,imagem,user_tags,subcategoria_slug").eq("id", postId).single();
  if (error || !post) return res.status(404).json({ ok: false, error: "post_not_found" });
  if (!post.imagem) return res.status(400).json({ ok: false, error: "sem_imagem" });

  let layout = null;
  if (body?.layout !== undefined && body.layout !== null) {
    layout = _feedSanitizarLayout(body.layout);
    if (!layout) return res.status(400).json({ ok: false, error: "enquadramento_invalido" });
  }
  const headline = (body?.headline !== undefined && body.headline !== null) ? _feedSanitizarManchete(body.headline) : null;
  const bordaCor = (body?.borda_cor !== undefined && body.borda_cor !== null) ? _reelsSanitizarBordaCor(body.borda_cor) : null;

  try {
    const { buildInstagramImageBuffer } = await _loadInstagramImage();
    const colunista = await resolveColunistaFeedSignature(post);
    const buffer = await buildInstagramImageBuffer(post.imagem, { title: post.titulo, tags: post.user_tags, layout, headline, bordaCor, colunista });
    return res.status(200).json({ ok: true, preview_url: "data:image/jpeg;base64," + buffer.toString("base64") });
  } catch (e) {
    return res.status(200).json({ ok: false, error: redactSecrets(e?.message || String(e)) });
  }
}

// ══════════════════════════════════════════════════════
// FILA DE REELS APROVADOS — 26/09/2026, a pedido de Roberto: "eu já olhei,
// eu já aprovei, tico lá aprovado para publicação, e aí entra numa fila de
// Reels que vai publicar automaticamente pela regra do sistema".
//   - Só Reel com template.aprovado === true publica sozinho.
//   - Janela própria dos Reels: 08h às 22h BRT, sem pausa (o feed continua
//     08h-12h / 14h-19h).
//   - Alternância: 1 feed, 1 Reel. Sem Reel aprovado, só feed.
//   - O tique de Roberto vale mais que a idade: aprovado sai mesmo com >12h.
//   - Ordem: quem foi aprovado primeiro sai primeiro.
// ══════════════════════════════════════════════════════
const REELS_JANELA_INICIO_BRT_MIN = 8 * 60;   // 08:00 BRT
const REELS_JANELA_FIM_BRT_MIN = 22 * 60;     // corte às 22:00 BRT
function _reelsDentroDaJanelaAtiva() {
  const nowBRT = new Date(Date.now() - 3 * 3600 * 1000);
  const minutosBRT = nowBRT.getUTCHours() * 60 + nowBRT.getUTCMinutes();
  return minutosBRT >= REELS_JANELA_INICIO_BRT_MIN && minutosBRT < REELS_JANELA_FIM_BRT_MIN;
}
// Se a última automática foi Reel, espera um feed entrar antes do próximo
// Reel — mas só por até REELS_ESPERA_FEED_MAX_MIN (se o feed não tiver nada
// pra publicar, ou estiver fora da janela dele, o Reel não fica travado).
const REELS_ESPERA_FEED_MAX_MIN = 45;
async function _igUltimoTipoPublicado() {
  const { data } = await supabase.from("config").select("value").eq("key", "IG_ULTIMO_TIPO_PUBLICADO").order("updated_at", { ascending: false }).limit(1);
  const [tipo, ts] = String(data?.[0]?.value || "").split(":");
  return { tipo: tipo || null, ts: Number(ts || 0) };
}
function _reelsTemplateAprovado(post) {
  return _reelsTemplate(post?.metrics)?.aprovado === true;
}
async function _reelsExisteAprovadoPronto() {
  const { data } = await supabase
    .from("posts")
    .select("id,ig_id,metrics")
    .eq("metrics->instagram_reel_template->>aprovado", "true")
    .eq("metrics->instagram_reel_template->>status", "ready")
    .limit(20);
  return (data || []).some((p) => !_jaPublicadoOuReservadoNoInstagram(p, parseJsonMaybe(p.metrics, {})) && _reelsTemplateReady(p));
}
async function _igAutoFeedDeveCederParaReel() {
  try {
    const reelsSettings = await _reelsAutoConfig();
    if (!reelsSettings.enabled) return false;
    const ultimo = await _igUltimoTipoPublicado();
    if (ultimo.tipo !== "feed") return false;
    return await _reelsExisteAprovadoPronto();
  } catch (_) {
    return false;
  }
}
async function _reelsDeveEsperarFeed() {
  try {
    if (!_igAutoDentroDaJanelaAtiva()) return false;
    const feedSettings = await _igAutoConfig();
    if (!feedSettings.enabled) return false;
    const ultimo = await _igUltimoTipoPublicado();
    if (ultimo.tipo !== "reel") return false;
    return (Date.now() - ultimo.ts) / 60000 < REELS_ESPERA_FEED_MAX_MIN;
  } catch (_) {
    return false;
  }
}

async function handleIgAutoPublish(req, res, body) {
  if (!_igCronAuthorized(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  if (!_igAutoDentroDaJanelaAtiva()) {
    return res.status(200).json({ ok: true, skipped: true, reason: "fora_da_janela_ativa_08_18_brt" });
  }

  const settings = await _igAutoConfig();
  if (!settings.enabled) return res.status(200).json({ ok: true, skipped: true, reason: "automacao_desligada_no_admin" });
  const elapsedMinutes = settings.lastRun ? (Date.now() - settings.lastRun) / 60000 : Infinity;
  if (elapsedMinutes < settings.interval - 1) {
    return res.status(200).json({ ok: true, skipped: true, reason: "intervalo_configurado", proxima_em_minutos: Math.ceil(settings.interval - elapsedMinutes) });
  }
  await _igAutoSetConfig("IG_AUTOMATION_LAST_RUN", Date.now());
  await writeLog("info", "[ig-auto] execução simultânea iniciada");

  try {
    const [{ data: accounts, error: accountsError }, { data: candidatos, error: candidatesError }] = await Promise.all([
      supabase
        .from("ig_accounts")
        .select("*")
        .eq("active", true)
        .eq("distribuicao_automatica", true)
        .not("token", "is", null),
      supabase
        .from("posts")
        .select("id, titulo, imagem, conteudo, comentario_fixado, user_tags, subcategoria, subcategoria_slug, status, metrics, ig_id, ig_account_id, published_at, publish_method")
        .eq("status", "publicado")
        .order("published_at", { ascending: false })
        .limit(500)
    ]);
    if (accountsError) throw accountsError;
    if (candidatesError) throw candidatesError;
    // 28/09/2026 — a conta escolhida em "Conta que publica" entra mesmo sem
    // a marcação distribuicao_automatica; se ela não estiver ativa/com token,
    // volta pro @ovalorcapital em vez de parar a automação.
    if (settings.feedPublisher !== "ovalorcapital" && !(accounts || []).some((a) => String(a.username || "").replace(/^@/, "").toLowerCase() === settings.feedPublisher)) {
      const { data: publicadora } = await supabase.from("ig_accounts").select("*").eq("username", settings.feedPublisher).eq("active", true).not("token", "is", null).limit(1);
      if (publicadora?.[0]) accounts.push(publicadora[0]);
      else {
        await writeLog("error", `[ig-auto] conta publicadora @${settings.feedPublisher} inativa ou sem token — publicando pelo @ovalorcapital`);
        settings.feedPublisher = "ovalorcapital";
      }
    }
    if (!accounts?.length) return res.status(200).json({ ok: true, skipped: true, reason: "nenhuma_conta_ativa_para_distribuicao" });

    // 21/09/2026 — meta real de proporção (ver _igAutoFeedDeveEsperarReels):
    // se o feed já bateu os 40% do dia, esta rodada inteira de publicação
    // por imagem é pulada — os Reels seguem publicando sem freio no
    // próprio schedule deles.
    // 26/09/2026 — Roberto: "1 feed, 1 vídeo, 1 feed, 1 vídeo... se não tiver
    // vídeo pendente pra postar, continua postando só foto". Substitui a meta
    // de 60/40 de 21/09: se a última publicação automática foi feed e existe
    // Reel aprovado e pronto esperando, esta rodada cede a vez pro Reel.
    if (await _igAutoFeedDeveCederParaReel()) {
      await writeLog("info", "[ig-auto] rodada pulada: vez_do_reel_aprovado (alternância feed/Reel)");
      return res.status(200).json({ ok: true, skipped: true, reason: "vez_do_reel_aprovado" });
    }

    const results = await Promise.all(accounts.map((account) => _igAutoProcessAccount(account, candidatos || [], settings, Date.now())));
    if (results.some((result) => result.published)) {
      try { await _igAutoSetConfig("IG_ULTIMO_TIPO_PUBLICADO", `feed:${Date.now()}`); } catch (_) {}
    }
    const failures = results.filter((result) => !result.ok);
    return res.status(200).json({
      ok: failures.length === 0,
      simultaneous: true,
      accounts_processed: results.length,
      published: results.filter((result) => result.published).length,
      results
    });
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    await writeLog("error", "[ig-auto] falha na execução simultânea: " + safeError);
    return res.status(200).json({ ok: false, error: safeError });
  }
}

// ══════════════════════════════════════════════════════
// FILA PRIORITÁRIA MANUAL — 10/09/2026, a pedido de Roberto: "selecionar
// varias materias e apertar publicar todos... o sistema entenda que se eu
// dei um comando de publicar 30 materias, ele irá priorizar estas matérias".
// O ENFILEIRAR em si acontece direto do admin (grava metrics.instagram_priority
// via o client Supabase que o admin já usa pra tudo — pubPortalBatch,
// deletarBatch etc. fazem exatamente o mesmo tipo de escrita direta, sem
// precisar de action nova aqui). Esta função só faz a PUBLICAÇÃO em si
// (precisa rodar no servidor — chama a API da Meta), 1 item por chamada,
// disparada a cada 5 minutos pelo cron (vercel.json) — mas, desde
// 14/11/2026 (Roberto: "muito perto de 5 em 5 minutos, publique com um
// tempo maior de distancia, como já é hoje as publicacoes da propria
// automacao"), só publica de verdade com o MESMO espaçamento mínimo da
// automação normal do feed (IG_AUTOMATION_INTERVAL, padrão 15min) — o
// cron continua disparando a cada 5min, mas a maioria das chamadas só
// confirma que ainda não passou o intervalo e sai sem fazer nada (ver
// gate logo abaixo).
// Reaproveita o mesmo núcleo de claim+publish de _igAutoProcessAccount
// (_publicarPostFeedAutomatico) — mesma proteção contra corrida/duplicação.
// NÃO respeita a janela horária do resto da automação
// (_igAutoDentroDaJanelaAtiva) de propósito: é um comando explícito e
// imediato de Roberto sobre matérias que ELE escolheu, não uma decisão
// autônoma do sistema — diferente em natureza do resto da automação, que
// decide sozinha o quê e quando publicar.
// ══════════════════════════════════════════════════════
async function handleIgPriorityPublish(req, res, body) {
  if (!_igCronAuthorized(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });

  // 14/11/2026 — Roberto: "quero que voce mude a regra das publicacoes de
  // cinco em cinco minutos... quando eu selecionar lotes de materias, o
  // sistema deve publicar em um tempo maior de distancia. como já é hoje
  // as publicacoes da propria automacao." Antes, cada chamada do cron
  // (a cada 5min, ver vercel.json) publicava 1 item da fila sem nenhum
  // espaçamento próprio — só a frequência do cron decidia o ritmo. Agora
  // respeita o MESMO intervalo configurado pra automação normal do feed
  // (IG_AUTOMATION_INTERVAL, admin → Automação Instagram, padrão/mínimo
  // 15min) — mesmo padrão já usado por handleIgAutoPublish, só com uma
  // chave de "última vez" própria (IG_PRIORITY_LAST_RUN) pra não disputar
  // o mesmo relógio da automação normal e os dois se atropelarem.
  const settings = await _igAutoConfig();
  const { data: lastPriorityRow } = await supabase.from("config").select("value").eq("key", "IG_PRIORITY_LAST_RUN").limit(1);
  const lastPriorityRun = Number(lastPriorityRow?.[0]?.value || 0);
  const elapsedPriorityMinutes = lastPriorityRun ? (Date.now() - lastPriorityRun) / 60000 : Infinity;
  if (elapsedPriorityMinutes < settings.interval - 1) {
    return res.status(200).json({ ok: true, skipped: true, reason: "intervalo_configurado", proxima_em_minutos: Math.ceil(settings.interval - elapsedPriorityMinutes) });
  }
  await _igAutoSetConfig("IG_PRIORITY_LAST_RUN", Date.now());

  const desenfileirar = async (postId, extraPatch) => {
    // Sempre relê o metrics mais fresco possível antes de escrever — nunca
    // confiar numa cópia capturada antes de _publicarPostFeedAutomatico
    // rodar, senão a escrita daqui apaga o metrics.instagram que ele
    // acabou de gravar.
    try {
      const { data: fresh } = await supabase.from("posts").select("metrics").eq("id", postId).single();
      const m = parseJsonMaybe(fresh?.metrics, {});
      if (extraPatch) Object.assign(m, extraPatch);
      delete m.instagram_priority;
      await supabase.from("posts").update({ metrics: m }).eq("id", postId);
    } catch (_) {}
  };

  try {
    // 11/09/2026 — BUG REAL corrigido: esta query faltava conteudo,
    // comentario_fixado e user_tags — exatamente os 3 campos que
    // buildInstagramCaption()/buildInstagramFirstComment()/buildArticleUrl()
    // (chamados dentro de _publicarPostFeedAutomatico) usam pra montar a
    // legenda real, o comentário fixado real e o link certo da matéria.
    // Sem eles, todo post da fila saía com legenda vazia (só assinatura +
    // hashtags genéricas + o bloco de CTA "Acesse o portal...") e o
    // comentário fixado caía sempre no fallback genérico "Leia a matéria
    // completa no O Valor Capital." — exatamente o sintoma relatado por
    // Roberto. handleIgAutoPublish (linha ~1079) já selecionava esses
    // campos corretamente; esta query nunca tinha sido alinhada com ela.
    const { data: candidatos, error: candidatesError } = await supabase
      .from("posts")
      .select("id, titulo, imagem, conteudo, comentario_fixado, user_tags, subcategoria_slug, ig_id, ig_account_id, metrics")
      .not("metrics->>instagram_priority", "is", null)
      .limit(500);
    if (candidatesError) throw candidatesError;

    const fila = (candidatos || [])
      .map((p) => ({ post: p, metrics: parseJsonMaybe(p.metrics, {}) }))
      .filter((x) => x.metrics && x.metrics.instagram_priority)
      .sort((a, b) => Number(a.metrics.instagram_priority.order ?? 0) - Number(b.metrics.instagram_priority.order ?? 0));

    if (!fila.length) return res.status(200).json({ ok: true, skipped: true, reason: "fila_vazia" });

    let alvo = null;
    for (const item of fila) {
      if (_jaPublicadoOuReservadoNoInstagram(item.post, item.metrics)) {
        await desenfileirar(item.post.id);
        continue;
      }
      if (await _jaPublicadoNoFeedDoBrasilOn(item.post.id)) {
        await desenfileirar(item.post.id, { instagram_priority_failed: { at: new Date().toISOString(), error: "ja_publicado_no_instagram_do_brasil_on" } });
        continue;
      }
      if (!/^https?:\/\//i.test(String(item.post.imagem || ""))) {
        await desenfileirar(item.post.id, { instagram_priority_failed: { at: new Date().toISOString(), error: "post_sem_imagem_publica" } });
        continue;
      }
      alvo = item;
      break;
    }
    if (!alvo) return res.status(200).json({ ok: true, skipped: true, reason: "nenhum_item_publicavel_na_fila", fila_total: fila.length });

    const { data: accounts, error: accountsError } = await supabase
      .from("ig_accounts").select("*").eq("active", true).eq("distribuicao_automatica", true).not("token", "is", null);
    if (accountsError) throw accountsError;
    if (!accounts?.length) return res.status(200).json({ ok: true, skipped: true, reason: "nenhuma_conta_ativa_para_distribuicao" });

    const publicadorFeed = (await _igAutoConfig()).feedPublisher;
    let account = accounts.find((a) => String(a.id) === String(alvo.post.ig_account_id))
      || accounts.find((a) => String(a.username || "").replace(/^@/, "").toLowerCase() === publicadorFeed);
    if (!account && publicadorFeed !== "ovalorcapital") {
      const { data: publicadora } = await supabase.from("ig_accounts").select("*").eq("username", publicadorFeed).eq("active", true).not("token", "is", null).limit(1);
      account = publicadora?.[0] || null;
    }
    account = account
      || accounts.find((a) => String(a.username || "").replace(/^@/, "").toLowerCase() === "ovalorcapital")
      || accounts[0];

    // 01/12/2026 — chama _feedPublicarAgora DIRETO (não o wrapper com
    // aprovado===true) — selecionar este lote em Postagens já é a decisão
    // de Roberto pra estes itens específicos, não precisa passar de novo
    // pela Fila do Feed genérica. Se por acaso o post já tiver um template
    // aprovado da Fila do Feed, reusa a imagem/legenda exatas de lá; senão
    // renderiza na hora, igual sempre funcionou.
    const tplAlvo = alvo.metrics?.instagram_feed_template || null;
    const resultado = await _feedPublicarAgora(alvo.post, account, { logTag: "[ig-priority]", publishedVia: "ig_priority_publish" }, tplAlvo);

    // Desenfileira sempre — sucesso ou falha — nunca deixa 1 item ruim
    // travar o resto da fila indefinidamente.
    await desenfileirar(alvo.post.id, resultado.ok ? undefined : { instagram_priority_failed: { at: new Date().toISOString(), error: resultado.error || resultado.reason || "falha_desconhecida" } });

    return res.status(200).json({ ok: true, ...resultado, restantes_na_fila: fila.length - 1 });
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    await writeLog("error", "[ig-priority] falha na execução: " + safeError);
    return res.status(200).json({ ok: false, error: safeError });
  }
}

// 28/12/2026 — contraparte server-side do "ENFILEIRAR" que
// handleIgPriorityPublish (acima) já documentava como feito "direto do
// admin (grava metrics.instagram_priority via o client Supabase que o
// admin já usa pra tudo)". Faltava uma forma de fazer isso fora do
// navegador do Roberto (ex: logo depois de publicar uma coluna nova por
// este mesmo caminho administrativo) — esta action só grava o mesmo
// campo, mesmo formato ({order}), sem duplicar nenhuma lógica de seleção
// ou publicação (isso continua 100% em handleIgPriorityPublish).
async function handleIgPriorityEnqueue(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const id = String(body?.id || req.query?.id || "");
  if (!id) return res.status(400).json({ ok: false, error: "missing_params" });
  const { data: post, error: findErr } = await supabase.from("posts").select("id,metrics,imagem").eq("id", id).maybeSingle();
  if (findErr) return res.status(500).json({ ok: false, error: findErr.message });
  if (!post) return res.status(404).json({ ok: false, error: "not_found" });
  if (!/^https?:\/\//i.test(String(post.imagem || ""))) return res.status(400).json({ ok: false, error: "post_sem_imagem_publica" });
  const metricsAtual = parseJsonMaybe(post.metrics, {});
  const novosMetrics = { ...metricsAtual, instagram_priority: { order: Date.now() } };
  const { error: upErr } = await supabase.from("posts").update({ metrics: novosMetrics }).eq("id", id);
  if (upErr) return res.status(500).json({ ok: false, error: upErr.message });
  return res.status(200).json({ ok: true, id, enfileirado: true });
}

// 28/12/2026 — Roberto deletou manualmente, pelo app do Instagram, uma
// publicação do Feed que saiu sem o template oficial de colunista (ver
// handleFetchIgProfilePhoto acima: Simone/Juliana sem foto cadastrada) —
// "EU JA DELETEI O POST DO INSTGRAM! FACA MANUALMENTE". Nosso banco
// continua achando que já foi publicado (post.ig_id/ig_account_id e
// metrics.instagram seguem setados), e _jaPublicadoOuReservadoNoInstagram
// bloquearia qualquer nova tentativa de publicar a mesma coluna — mesmo
// depois de corrigir a causa raiz (foto). Ação genérica e reutilizável
// (não é fix pontual — útil sempre que Roberto deletar um post do IG e
// quiser que o sistema publique de novo): zera só os campos de controle
// de publicação no Instagram, nunca mexe no conteúdo/imagem/status do
// post no portal.
async function handleIgResetPost(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const id = String(body?.id || req.query?.id || "");
  if (!id) return res.status(400).json({ ok: false, error: "missing_params" });
  const { data: post, error: findErr } = await supabase.from("posts").select("id,metrics").eq("id", id).maybeSingle();
  if (findErr) return res.status(500).json({ ok: false, error: findErr.message });
  if (!post) return res.status(404).json({ ok: false, error: "not_found" });
  const metricsAtual = parseJsonMaybe(post.metrics, {});
  delete metricsAtual.instagram;
  delete metricsAtual.instagram_reel;
  delete metricsAtual.instagram_priority;
  delete metricsAtual.instagram_feed_template;
  const { error: upErr } = await supabase.from("posts")
    .update({ ig_id: null, ig_account_id: null, metrics: metricsAtual })
    .eq("id", id);
  if (upErr) return res.status(500).json({ ok: false, error: upErr.message });
  return res.status(200).json({ ok: true, id, resetado: true });
}

// ══════════════════════════════════════════════════════
// REELS (VÍDEO) — AUTOMAÇÃO — 07/09/2026, a pedido de Roberto: "construa
// a automacao dos videos". Publica automaticamente por padrão (mesmo
// espírito do feed de imagem) — Roberto foi explícito: "construa para
// oublicar automaticamente, mas ele precisa ter um botao pra pausar a
// publicacao automatica e eu tenho que ter esse controle no admin".
// Reaproveita a MESMA janela de horário e o MESMO gate de autorização já
// usados pro feed de imagem (_igAutoDentroDaJanelaAtiva/_igCronAuthorized)
// — Instagram tem 1 conjunto de regras de horário, não 2 desencontrados.
//
// Sourcing (Roberto, mesma conversa): "todas as maneiras possiveis,
// raspagem de fontes seguras que vamos homologar... mesma regra das
// imagens" — qualquer post publicado que já tenha video_url (upload
// manual no admin, link colado e re-hospedado via action=video_de_url,
// ou — quando alguma fonte for homologada — raspagem futura) vira
// candidato automaticamente, sem distinção de origem.
//
// Guarda-corpo técnico E de direito: o Instagram só aceita um LINK DIRETO
// pro arquivo de vídeo — nunca uma página/embed do YouTube (a Meta não
// consegue baixar isso). Republicar vídeo de terceiro sem direito também
// era exatamente o risco que Roberto e a sessão anterior concordaram em
// nunca correr. Por isso um video_url do YouTube nunca vira Reel aqui —
// continua funcionando normalmente só como embed no site.
//
// Claim atômico sem nenhuma coluna nova em `posts`: usa o mesmo truque de
// UPDATE...WHERE do feed de imagem (lá é a coluna ig_id; aqui é o caminho
// JSON metrics->instagram_reel->>ig_id — PostgREST traduz isso pra um
// #>>'{...}' só, então a atomicidade de uma única UPDATE do Postgres vale
// igual). Se duas execuções tentarem reservar o mesmo vídeo ao mesmo
// tempo, só uma tem sucesso — a outra afeta 0 linhas e desiste.
// ══════════════════════════════════════════════════════
const REELS_AUTO_CONFIG_KEYS = ["REELS_AUTOMATION_ENABLED", "REELS_AUTOMATION_LAST_RUN"];
const REELS_AUTO_INTERVALO_MIN = 20;
const REELS_TEMPLATE_VERSION = "ovc-reels-2026-09-v2";
// 21/09/2026 — Roberto real: backlog de Reels enorme, só 2 "prontos" em 21
// matérias com vídeo, e um caso confirmado com 6 tentativas seguidas do
// MESMO erro não-retentável da Meta (ProcessingFailedError, "retriable":
// false). Depois de esgotar as tentativas, marca exhausted:true (ver
// handleReelsRenderFail) — o claim de handleReelsRenderJob para de
// escolher esse post pra sempre, em vez de continuar gastando capacidade
// de render nele.
const REELS_MAX_RETRY_ATTEMPTS = 3;

function _isYouTubeUrl(url) {
  return /youtube(?:-nocookie)?\.com|youtu\.be/i.test(String(url || ""));
}

function _reelsTemplate(metrics) {
  return parseJsonMaybe(metrics, {})?.instagram_reel_template || null;
}

function _reelsTemplateReady(post) {
  const template = _reelsTemplate(post?.metrics);
  return template?.status === "ready" && template?.version === REELS_TEMPLATE_VERSION && !!template?.ig_creation_id;
}

async function _reelsLoadPost(postId) {
  const { data, error } = await supabase.from("posts").select("*").eq("id", postId).single();
  if (error || !data) throw new Error("post_not_found");
  return data;
}

// O Admin registra aqui o arquivo bruto. O vídeo original é preservado em
// metrics; somente reels_render_complete troca video_url pela versão final.
async function handleReelsSetSource(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  const sourceUrl = String(body?.video_url || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });

  let post;
  try { post = await _reelsLoadPost(postId); }
  catch (_) { return res.status(404).json({ ok: false, error: "post_not_found" }); }

  const metrics = parseJsonMaybe(post.metrics, {});
  const previous = metrics.instagram_reel_template || {};
  if (!sourceUrl) {
    delete metrics.instagram_reel_template;
    delete metrics.instagram_reel;
    const { error } = await supabase.from("posts").update({ video_url: null, metrics, updated_at: new Date().toISOString() }).eq("id", postId);
    if (error) throw error;
    return res.status(200).json({ ok: true, removed: true, video_url: null, metrics });
  }

  if (!/^https?:\/\//i.test(sourceUrl)) return res.status(400).json({ ok: false, error: "video_url_invalida" });
  if (_isYouTubeUrl(sourceUrl)) {
    metrics.instagram_reel_template = {
      version: REELS_TEMPLATE_VERSION,
      status: "embed_only",
      source_url: sourceUrl,
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from("posts").update({ video_url: sourceUrl, metrics, updated_at: new Date().toISOString() }).eq("id", postId);
    if (error) throw error;
    return res.status(200).json({ ok: true, embed_only: true, video_url: sourceUrl, metrics });
  }

  const sourceChanged = previous.source_url !== sourceUrl || previous.version !== REELS_TEMPLATE_VERSION;
  // "captured" era um status gravado por esta função (10/11/2026→29/11/2026);
  // a partir de 30/11/2026 ela nunca mais escreve isso — mas uma linha antiga
  // do banco ainda pode trazer esse valor, então o early-return continua
  // reconhecendo os 4 estados "já em andamento" pra não resetar nada à toa.
  if (!sourceChanged && ["captured", "pending", "processing", "ready"].includes(previous.status)) {
    return res.status(200).json({ ok: true, queued: previous.status === "pending" || previous.status === "processing" || previous.status === "captured", unchanged: true, video_url: post.video_url, metrics });
  }
  // 30/11/2026 — Roberto reverteu explicitamente o pedido de 10/11/2026:
  // "eu quero que os videos ja venham montados no padrao default que mandei
  // voce gerar. ele precisa vir aqui ja montado!!!!!!!!!! quando eu clicar
  // pra editar, abre todo o editor com todas as funcionalidades." Volta a
  // entrar direto em status:"pending" (handleReelsRenderJob pega no próximo
  // disparo, monta sozinho com o template padrão — moldura dourada, header
  // maior, manchete default) + dispara o workflow na hora em vez de esperar.
  // O editor (handleReelsSetLayout) continua 100% funcional pra customizar.
  metrics.instagram_reel_template = {
    version: REELS_TEMPLATE_VERSION,
    status: "pending",
    source_url: sourceUrl,
    queued_at: new Date().toISOString(),
    attempts: sourceChanged ? 0 : Number(previous.attempts || 0)
  };
  if (sourceChanged) delete metrics.instagram_reel;
  const { error } = await supabase.from("posts").update({ video_url: sourceUrl, metrics, updated_at: new Date().toISOString() }).eq("id", postId);
  if (error) throw error;
  await _dispatchReelsWorkflowAgora().catch(() => {});
  await writeLog("info", `[reels-render] vídeo capturado, na fila pra montagem automática: ${post.titulo || postId}`);
  return res.status(200).json({ ok: true, queued: true, captured: true, video_url: sourceUrl, metrics });
}

async function handleReelsRenderJob(req, res, body) {
  if (!_igCronAuthorized(req, body) && !checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  // 14/11/2026 — Interruptor Geral: esta função roda a cada ~10min, 24h,
  // SEM NENHUM gate de automação até este pedido — REELS_AUTOMATION_ENABLED
  // só controlava a publicação, nunca a captura/download/ffmpeg/upload do
  // vídeo em si (exatamente o que Roberto apontou: "isso deve interromper
  // e ligar a captura de videos para os reels tambem"). Esta função é
  // sempre o worker genérico "pega o próximo item da fila" — nunca uma
  // ação específica de Roberto em um Reel (essas são reels_set_source/
  // reels_set_layout/reels_aprovar/reels_publish, ações próprias, não
  // tocadas por este gate) — então bloquear aqui sempre é seguro.
  // 19/11/2026 — Roberto, furioso, com evidência real (vídeos editados por ele
  // há 5h continuavam em "processing"/"pending" sem avançar): "A PAUSA DO
  // SISTEMA NAO DEVE INTERFERIR ACOES MANUAIS COMO ESTAS, EU AVISEI VOCE".
  // Causa raiz real confirmada (query direta em produção): 5 posts com
  // metrics.instagram_reel_template.priority_at setado por reels_set_layout
  // (edição manual dele) ficaram parados em status "pending" por horas,
  // atravessando a janela 00h-06h BRT inteira — pausaNoturnaAtiva() bloqueava
  // ESTE caso exatamente como bloqueia uma varredura automática de rotina,
  // sem nenhuma distinção. `soPrioridade` (lido aqui, ANTES dos 2 gates, não
  // só depois no filtro de elegibilidade) é o sinal real e já existente de
  // que esta chamada é a "rodada prioridade" disparada na hora por
  // handleReelsSetLayout (ver _dispatchReelsWorkflowAgora/instagram-auto.yml,
  // grupo "-prioridade") — nunca a varredura automática de 10 em 10 min.
  // Fix: só a pausa AUTOMÁTICA noturna abre exceção pra isso. O Interruptor
  // Geral (sistemaGeralLigado) continua absoluto, sem exceção nenhuma — foi
  // desenhado por Roberto, nas próprias palavras dele (14/11/2026), pra
  // parar "TODO O SISTEMA, TUDO!" quando ele mesmo decide desligar — isso
  // nunca foi o alvo da reclamação de agora, que é especificamente sobre "a
  // pausa" (o gate automático por horário), não sobre o botão manual.
  const soPrioridadeGate = body?.prioridade === true;
  if (!(await sistemaGeralLigado())) return res.status(200).json({ ok: true, job: null, reason: "sistema_geral_pausado" });
  // 19/11/2026 — interruptor dedicado de captura (ver reelsCapturaLigada()
  // acima). Decisão ORIGINAL (absoluta, sem bypass) estava ERRADA — Roberto
  // corrigiu em 20/11/2026, com a mesma frase que já tinha usado pra pausa
  // noturna poucas horas antes: "O SISTEMA DEVE TER A PAUSA PRA CAPTURAR
  // NOVOS CONTEUDOS MAS NAO DEVE TRAVAR MINHAS ACOES MANUAIS". A pausa é
  // pra parar a DESCOBERTA/varredura automática de vídeo novo (robô de
  // TikTok, Bacci, links) — nunca pra travar uma ação que ele mesmo tomou
  // (editar layout/enquadramento, aprovar), que já chega aqui com
  // soPrioridadeGate=true (reels_set_layout sempre seta priority_at +
  // dispara com prioridade:true). Mesmo bypass já usado abaixo pra
  // pausaNoturnaAtiva() — os dois pausam só a varredura de rotina.
  if (!soPrioridadeGate && !(await reelsCapturaLigada())) return res.status(200).json({ ok: true, job: null, reason: "captura_de_reels_pausada" });
  // 18/11/2026 — gate automático pela janela 06h-00h BRT (ver comentário em
  // pausaNoturnaAtiva() acima) — além do toggle manual, nunca inicia uma
  // nova captura/render de Reel durante a pausa noturna. EXCETO quando é a
  // rodada de prioridade de uma edição manual de Roberto (ver comentário
  // acima, 19/11/2026) — essa nunca pode ficar presa esperando até 06h.
  if (!soPrioridadeGate && pausaNoturnaAtiva()) return res.status(200).json({ ok: true, job: null, reason: "pausado_madrugada" });

  // 21/09/2026 — 🔴 causa raiz real confirmada com dado de produção (13.887
  // posts têm updated_at mais antigo que um vídeo pendente de 9h atrás, e
  // só 12 posts no total têm ALGUM instagram_reel_template) — o LIMIT 250
  // era aplicado na tabela posts INTEIRA (qualquer status publicado/
  // pendente, sem filtro nenhum de reel), ANTES do .filter() em JS que só
  // olha instagram_reel_template. Com >250 posts históricos (alguns de
  // meses atrás) sempre "mais antigos" que qualquer vídeo recém-enfileirado,
  // o post pendente NUNCA aparecia nem entre os 250 — a fila de Reels era
  // estruturalmente inalcançável, não importa quantas vezes o cron rodasse.
  // Fix: filtra por instagram_reel_template presente ANTES do limit — o
  // pool real de candidatos é pequeno (dezenas, não milhares), então um
  // limit generoso já cobre folga de sobra sem custo de performance.
  //
  // 29/11/2026 — 🔴 MESMO BUG, EM SENTIDO INVERTIDO, VOLTOU A ACONTECER —
  // Roberto: "Você fez alguma merda! Não funciona nem o que pedi pra você
  // fazer de novo, nem o que tinha de antigo!" Confirmado com dado real de
  // produção (REST direto no Supabase, não suposição): 584 posts tinham
  // ALGUM instagram_reel_template (publicado/pendente), mas só 4 estavam
  // de fato em status "pending" (elegíveis pro filtro de JS abaixo) — 483
  // em "captured" (vídeo baixado, aguardando reels_set_source escolher ele;
  // NUNCA elegível aqui) e 83 em "ready" (já renderizado, só falta
  // publicar; também nunca elegível aqui). A query SQL não filtrava por
  // status do template — só por "tem algum template" — então o
  // `.limit(500)` pegava os 500 mais ANTIGOS (ordenados por updated_at
  // ASC) sem distinguir "nunca vai ser escolhido" de "pode ser escolhido
  // agora". Com 483+83=566 > 500, pelo menos 66 "captured"/"ready" mais
  // antigos sempre enchiam o limit inteiro, empurrando os 4 "pending"
  // reais (sempre os mais RECENTES, por serem acabados de enfileirar/
  // editar) pra fora do corte — inclusive uma edição manual de Roberto no
  // admin, feita segundos antes do job rodar ("o que pedi de novo") e um
  // pending antigo que já estava esperando há horas ("o que tinha de
  // antigo"). Fix: filtra por status do template ANTES do limit — reduz
  // o pool pra só o que o filtro de JS abaixo pode de fato escolher
  // (pending/error/processing), testado contra produção real (584 -> 4).
  const staleBefore = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  const { data: candidates, error } = await supabase
    .from("posts")
    .select("id,titulo,imagem,conteudo,comentario_fixado,user_tags,subcategoria,video_url,metrics,status,ig_account_id,published_at,created_at,updated_at")
    .in("status", ["publicado", "pendente"])
    .not("metrics->instagram_reel_template", "is", null)
    .in("metrics->instagram_reel_template->>status", ["pending", "error", "processing"])
    .order("updated_at", { ascending: true })
    .limit(500);
  if (error) throw error;

  // 21/09/2026 — causa raiz real de um item travado furar a fila pra
  // sempre: cada falha atualiza updated_at do post pra "agora" — com a
  // ordenação antiga (updated_at DESC + primeiro match), um vídeo que
  // falha repetidas vezes vira sempre "o mais recente" e é escolhido de
  // novo antes de qualquer pending genuíno esperando atrás dele. Fix:
  // ordena por updated_at ASC (mais antigo primeiro) e prioriza
  // pending/processing-travado sobre error — só tenta de novo um item com
  // erro depois que a fila de pending esvaziar. exhausted:true (ver
  // handleReelsRenderFail) exclui de vez um item que já bateu o teto de
  // tentativas.
  const PRIORIDADE_STATUS_REEL = { pending: 0, processing: 1, error: 2 };
  // 22/09/2026 — 🔴 3 posts reais confirmados presos pra sempre com
  // source_url igual a este placeholder — descobrirPaginaVideoBacci() já
  // exclui "live_stream" desde 21/09/2026, mas esses 3 foram capturados
  // minutos ANTES desse fix chegar em produção e ficaram com o valor
  // quebrado permanentemente gravado em metrics. Sem essa segunda camada,
  // cada um queima as 3 tentativas reais (yt-dlp SEMPRE falha nesse valor,
  // confirmado real: "ERROR: [youtube] live_stream: This video is
  // unavailable") antes de virar exhausted — desperdiçando slots de
  // render que agora são escassos (ver comentário do workflow). Filtra
  // fora ANTES de gastar uma tentativa de verdade.
  const REEL_SOURCE_URL_QUEBRADO_RE = /[?&]v=live_stream(?:$|[&#])/i;
  // 25/09/2026 — Roberto: "editei esse video ja tem uns 20 minutos e ele nao
  // fica pronto... isso precisa acontecer em questao de 1 ou 2 minutos".
  // Causa real (log de produção): o ajuste dele entrava no FIM da fila
  // (updated_at mais novo), atrás de dezenas de remontagens automáticas.
  // Pedido feito por ele no admin (priority_at) passa na frente de tudo, e
  // a rodada "prioridade" (disparada na hora pelo reels_set_layout) só
  // pega esses pedidos.
  const soPrioridade = soPrioridadeGate; // mesmo valor já lido no topo da função (19/11/2026), reaproveitado aqui
  const elegiveis = (candidates || [])
    .map((post) => ({ post, template: _reelsTemplate(post.metrics) }))
    .filter(({ template }) => {
      if (!template || template.version !== REELS_TEMPLATE_VERSION || !/^https?:\/\//i.test(String(template.source_url || ""))) return false;
      if (REEL_SOURCE_URL_QUEBRADO_RE.test(String(template.source_url || ""))) return false;
      // 21/09/2026 — encontrado registro real com attempts:6 e SEM o campo
      // exhausted (ausente, não false — herança de um caminho de código
      // mais antigo, antes desse campo existir). Não depender só do campo
      // explícito: qualquer item que já bateu o teto de tentativas fica de
      // fora, mesmo que exhausted nunca tenha sido persistido.
      if (template.exhausted || Number(template.attempts || 0) >= REELS_MAX_RETRY_ATTEMPTS) return false;
      if (soPrioridade && !(template.priority_at && template.status === "pending")) return false;
      if (template.status === "pending" || template.status === "error") return true;
      return template.status === "processing" && String(template.processing_at || "") < staleBefore;
    })
    .sort((a, b) => {
      const pa = a.template.priority_at && a.template.status === "pending" ? 0 : 1;
      const pb = b.template.priority_at && b.template.status === "pending" ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return (PRIORIDADE_STATUS_REEL[a.template.status] ?? 9) - (PRIORIDADE_STATUS_REEL[b.template.status] ?? 9);
    });
  const chosen = elegiveis[0];
  if (!chosen) return res.status(200).json({ ok: true, job: null, reason: "nenhum_video_aguardando_template" });
  if (body?.peek === true) return res.status(200).json({ ok: true, job: { pending: true } });
  const candidate = chosen.post;

  const metrics = parseJsonMaybe(candidate.metrics, {});
  const current = metrics.instagram_reel_template;
  const claimId = crypto.randomUUID();
  const processing = {
    ...current,
    status: "processing",
    claim_id: claimId,
    processing_at: new Date().toISOString(),
    attempts: Number(current.attempts || 0) + 1,
    last_error: null,
    audio_removido: false
  };
  metrics.instagram_reel_template = processing;
  let claimQuery = supabase
    .from("posts")
    .update({ metrics, updated_at: new Date().toISOString() })
    .eq("id", candidate.id)
    .eq("metrics->instagram_reel_template->>version", REELS_TEMPLATE_VERSION)
    .eq("metrics->instagram_reel_template->>source_url", current.source_url)
    .eq("metrics->instagram_reel_template->>status", current.status);
  if (current.status === "processing" && current.processing_at) {
    claimQuery = claimQuery.eq("metrics->instagram_reel_template->>processing_at", current.processing_at);
  }
  const { data: claimed, error: claimError } = await claimQuery.select("id");
  if (claimError) throw claimError;
  if (!claimed?.length) return res.status(200).json({ ok: true, job: null, reason: "video_reservado_por_outra_execucao" });

  // 18/09/2026 — a pedido de Roberto: "isso não precisa ficar no supabase,
  // os reels podem ir só pro instagram". Em vez de subir o vídeo
  // renderizado pro nosso Storage (esbarrava no teto de 50MB do projeto)
  // só pra depois a Meta buscar via video_url hospedado, o container já
  // nasce como upload_type=resumable — devolvemos pro runner a URL/token
  // de upload direto pro rupload.facebook.com; os bytes nunca passam pelo
  // Supabase. A legenda precisa ir junto na criação do container (a Meta
  // não aceita definir/trocar caption depois, só no media_publish), por
  // isso é construída aqui e não mais em _reelsPublicarPost.
  //
  // 26/09/2026 — capa da grade (ver handleReelsRenderCapa).
  // 28/09/2026 — Roberto: "as capas dos reels tem que ficar identicas aos
  // posts de feed... nao é pra editar os reels, é somente a capa". A capa
  // era um recorte de um quadro do PRÓPRIO reel já renderizado (overlay do
  // reel, sem o rodapé de assinatura do feed) — nunca ficava igual. Fix:
  // pra Reel do OVC (@ovalorcapital/@oterrasan), a capa passa a ser gerada
  // pelo MESMO construtor de imagem do feed (core/instagram_image.js),
  // com a foto de capa e o título da própria matéria — pixel a pixel igual
  // a um post de imagem. Não depende do vídeo renderizado, é só sharp puro
  // aqui na function, sem esperar o runner. Reel do @obrasilon continua no
  // mecanismo antigo (recorte de quadro via ffmpeg, via runner) — fora do
  // que Roberto pediu, não tocado.
  //
  // 29/09/2026 — 🔴 bug real confirmado com dado de produção: a capa do OVC
  // era gerada AQUI mas só DEPOIS de o container já ter sido criado (logo
  // abaixo, sem cover_url nenhum) — e a Meta só aceita definir a capa NA
  // CRIAÇÃO do container (comprovado pelo próprio comentário de
  // handleReelsRenderCapa: "A Meta baixa a capa na criação do container").
  // O único código que promoveria a capa DEPOIS (cover_candidate_url →
  // cover_url) é handleReelsRenderCapa(), disparado pelo runner só quando
  // job.cover_upload_url vem preenchido — e isso só acontece pra marcaReel
  // === "brasilon". Pra Reel do OVC a promoção nunca acontecia: confirmado
  // em produção que 15 de 15 Reels recentes (inclusive um já publicado de
  // verdade) tinham a capa pronta salva mas nunca usada — a Meta sempre
  // usava a capa automática dela (frame do vídeo). Fix: pra OVC, gerar a
  // capa e criar o container JÁ com ela junto, na mesma chamada — nunca
  // depender de um passo de promoção posterior.
  const contaEscolhida = _reelsNormalizarConta(processing.conta_publicacao);
  const marcaReel = contaEscolhida === "obrasilon" ? "brasilon" : "ovc";
  // 10/11/2026 — Roberto: "chega de montagem de capa automático, paramos
  // com isso agora". A capa gerada sozinha (feed-style pro OVC, recorte de
  // quadro pro Brasil On) nunca mais roda aqui — o Reel sobe sem cover_url,
  // a Meta escolhe o quadro padrão dela, até existir a ferramenta de capa
  // MANUAL (prévia + edição) no editor do admin, que substitui isto.
  const coverPronta = null;

  let ig;
  try {
    const { createReelContainerResumable } = await _loadInstagram();
    // Conta escolhida por Roberto ao aprovar o Reel; sem escolha, @ovalorcapital.
    const contaReel = contaEscolhida === "ovalorcapital" ? null : await _igContaIdPorUsername(contaEscolhida);
    if (contaEscolhida !== "ovalorcapital" && !contaReel) throw new Error(`conta @${contaEscolhida} inativa ou sem token`);
    // 09/12/2026 — legenda editada manualmente (ver handleReelsSetLayout,
    // caption_override) usada ao pé da letra, sem regenerar — mesmo
    // princípio já usado pro Feed (caption_preview nunca é recalculado
    // depois de pronto). Sem override, continua a legenda automática de
    // sempre (_reelsLegenda).
    const legenda = String(processing.caption_override || "").trim() || await _reelsLegenda(candidate, contaEscolhida);
    ig = await createReelContainerResumable(legenda, contaReel, coverPronta ? { coverUrl: coverPronta } : {});
  } catch (igError) {
    processing.status = "error";
    processing.exhausted = processing.attempts >= REELS_MAX_RETRY_ATTEMPTS;
    processing.last_error = redactSecrets(igError?.message || String(igError)).slice(0, 500);
    metrics.instagram_reel_template = processing;
    await supabase.from("posts").update({ metrics, updated_at: new Date().toISOString() }).eq("id", candidate.id);
    throw igError;
  }

  processing.ig_creation_id = ig.creation_id;
  processing.ig_account_id = ig.account_id;
  processing.ig_username = ig.username;
  processing.quota_before = ig.quota_before || null;
  processing.cover_candidate_url = coverPronta;
  processing.cover_url = coverPronta; // já foi pra criação do container acima, quando presente
  // 25/09/2026 — Roberto: "preciso visualizar como ficou a montagem, só
  // assim posso aprovar". O vídeo final vai direto pra Meta (sem Supabase,
  // teto de 50MB do projeto) — então o runner gera uma CÓPIA DE
  // VISUALIZAÇÃO leve (540x960, bitrate baixo) e sobe só ela pro nosso
  // Storage via URL assinada. Best-effort: se não conseguir gerar a URL, o
  // Reel continua sendo montado e publicado normalmente, só sem prévia.
  const preview = await _reelsCriarUploadDePrevia(candidate.id, claimId);
  processing.preview_candidate_url = preview?.public_url || null;
  // 10/11/2026 — mecanismo antigo de capa do Brasil On (recorte de frame do
  // vídeo já montado, via handleReelsRenderCapa) desligado junto com o da
  // OVC acima — nenhuma capa é mais gerada sozinha, pra nenhuma conta.
  const capa = null;
  metrics.instagram_reel_template = processing;
  const { error: jobStateError } = await supabase.from("posts").update({ metrics, updated_at: new Date().toISOString() }).eq("id", candidate.id);
  if (jobStateError) throw jobStateError;
  // 22/09/2026 — 🔴 bug real confirmado: este job.body usava
  // stripHtmlToText(conteudo) cru, sem passar pela mesma limpeza já
  // aprovada e usada pra legenda do Instagram (extractCaptionBodyAndHashtags,
  // linha ~428) — o vídeo renderizado (scripts/render-instagram-reel.mjs)
  // só remove repetição de TÍTULO (removeRepeatedTitle), nunca a
  // assinatura. Resultado real, confirmado com dado de produção: os 3
  // posts brasilon mais recentes têm TODOS "Redação OVC · {data}" como
  // 1º parágrafo — isso sempre vazava pro texto queimado no vídeo,
  // ocupando espaço do excerto de 210 chars com uma linha de assinatura
  // inútil. Fix: reaproveita a mesma função já usada e comprovada pra
  // legenda (não duplica lógica nova).
  const reelBody = extractCaptionBodyAndHashtags(stripHtmlToText(candidate.conteudo || "")).body;
  return res.status(200).json({
    ok: true,
    job: {
      post_id: candidate.id,
      claim_id: claimId,
      title: stripHtmlToText(candidate.titulo || ""),
      body: reelBody,
      source_url: current.source_url,
      // 25/09/2026 — enquadramento livre escolhido no editor do admin
      // (handleReelsSetLayout). null = montagem automática de sempre.
      layout: current.layout || null,
      // 26/09/2026 — manchete editada no admin (texto, destaque, tamanho,
      // cores, posição ou oculta). null = manchete automática de sempre.
      headline: current.headline || null,
      // 12/11/2026 — cor da borda fininha ao redor do Reel (padrão era
      // laranja #f28c22; trocado pra dourado #D4AF37 em 17/11/2026, ver
      // REEL_BORDA_COR_PADRAO no render script). Até 17/11/2026 só tinha
      // efeito no Reel do OVC (buildOverlayBrasilOn, pro Brasil On, nunca
      // lia este campo) — mas o template virou único pros dois Instagrams
      // nesse dia (ver comentário de buildOverlay() no render script), e a
      // borda já sempre rodou incondicional na parte de ffmpeg, então agora
      // vale igual pros dois.
      borda_cor: current.borda_cor || null,
      // 26/09/2026 — sem ajuste manual, vídeo do TikTok do Metrópoles ganha
      // enquadramento automático (detecta a manchete deles; ver render script).
      // 27/09/2026 — desligado a pedido do Roberto: a manchete original do
      // Metrópoles (faixa branca) passa a ficar visível no Reel, em vez de
      // ser escondida atrás do nosso rodapé.
      auto_layout: null,
      // 28/09/2026 (revertido no mesmo dia) — chegou a existir aqui uma
      // isenção de recorte só pra fonte Metrópoles ("deixar a chamada
      // original que já vem no vídeo"). Roberto voltou atrás horas depois:
      // a marca do Metrópoles (e de qualquer outra fonte) NUNCA pode
      // aparecer num Reel nosso — "isso nao pode ser". Removida a isenção;
      // Metrópoles volta a usar o MESMO recorte de segurança que já se
      // aplica, sem exceção, a todo vídeo de terceiro (containCropRatios /
      // cropTop-Bottom-Side em scripts/render-instagram-reel.mjs) — não é
      // um caso especial, é o comportamento padrão que já identifica e
      // corta marca de qualquer fonte, Metrópoles incluído.
      // 28/09/2026 — campo ainda existe (usado em outras partes deste
      // arquivo, ver marcaReel acima) mas, desde 17/11/2026, o render
      // script (buildOverlay()) deixou de ler job.marca pra decidir o
      // visual — o template de vídeo (borda dourada, logo duplo OVC+Brasil
      // On em cima/embaixo, manchete em caixa amarela) é o MESMO pros dois
      // Instagrams agora, não mais um layout "feed do Brasil ON" separado.
      marca: marcaReel,
      template_version: REELS_TEMPLATE_VERSION,
      ig_creation_id: ig.creation_id,
      ig_upload_url: ig.upload_url,
      ig_upload_token: ig.upload_token,
      preview_upload_url: preview?.upload_url || null,
      // null pra Reel do OVC (capa já pronta acima, sem precisar do runner);
      // preenchido só pra @obrasilon (mecanismo antigo, inalterado).
      cover_upload_url: capa?.upload_url || null
    }
  });
}

async function handleReelsRenderComplete(req, res, body) {
  if (!_igCronAuthorized(req, body) && !checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  const claimId = String(body?.claim_id || "").trim();
  if (!postId || !claimId) return res.status(400).json({ ok: false, error: "render_complete_invalido" });
  const post = await _reelsLoadPost(postId);
  const metrics = parseJsonMaybe(post.metrics, {});
  const template = metrics.instagram_reel_template || {};
  if (template.claim_id !== claimId || template.status !== "processing") return res.status(409).json({ ok: false, error: "render_claim_invalido" });
  if (!template.ig_creation_id) return res.status(409).json({ ok: false, error: "container_do_reel_ausente" });

  // Os bytes já foram enviados direto pro rupload.facebook.com pelo runner
  // (nunca passam pelo nosso Storage) — aqui só confirmamos com a Meta que
  // o processamento do vídeo terminou antes de marcar como "ready". Sem
  // retry aqui de propósito: quem chama (instagram-auto.yml) já faz o
  // próprio loop de espera, com folga de tempo bem maior que a de uma
  // function serverless.
  const { checkReelStatus } = await _loadInstagram();
  const status = await checkReelStatus(template.ig_creation_id, template.ig_account_id);

  if (["ERROR", "EXPIRED"].includes(status?.status_code)) {
    metrics.instagram_reel_template = {
      ...template,
      status: "error",
      last_error: ("meta_reprovou_o_video: " + JSON.stringify(status)).slice(0, 500),
      failed_at: new Date().toISOString()
    };
    await supabase.from("posts").update({ metrics, updated_at: new Date().toISOString() }).eq("id", postId);
    return res.status(200).json({ ok: false, error: "video_reprovado_pela_meta", status });
  }
  if (status?.status_code !== "FINISHED") {
    return res.status(200).json({ ok: true, still_processing: true, post_id: postId, status_code: status?.status_code || null });
  }

  const previewUrl = body?.preview_uploaded === true && template.preview_candidate_url ? template.preview_candidate_url : null;
  if (previewUrl && template.preview_url && template.preview_url !== previewUrl) {
    try { await deleteVideoFromStorage(template.preview_url); } catch (_) {}
  }
  metrics.instagram_reel_template = {
    ...template,
    status: "ready",
    end_trim: body?.end_trim && typeof body.end_trim === "object" ? body.end_trim : null,
    // Proporção real do vídeo original (ffprobe no runner) — o editor de
    // enquadramento do admin usa isso quando não consegue ler o vídeo
    // direto (ex.: fonte do YouTube).
    source_dimensions: (Number(body?.source_dimensions?.width) > 0 && Number(body?.source_dimensions?.height) > 0)
      ? { width: Number(body.source_dimensions.width), height: Number(body.source_dimensions.height) }
      : (template.source_dimensions || null),
    ready_at: new Date().toISOString(),
    last_error: null,
    layout_auto: body?.layout_auto && typeof body.layout_auto === "object"
      ? { status: String(body.layout_auto.status || "").slice(0, 40), layout: body.layout_auto.layout || null }
      : null,
    preview_url: previewUrl || null,
    manual_final: false,
    final_url: null
  };
  const { error } = await supabase.from("posts").update({ metrics, error_msg: null, updated_at: new Date().toISOString() }).eq("id", postId);
  if (error) throw error;
  await writeLog("info", `[reels-render] template pronto (upload direto pro Instagram, sem Supabase): ${post.titulo || postId}`);

  // 24/09/2026 — Roberto: "demorou quase meia hora". Achado real: dentro do
  // MESMO run do GitHub Actions, o job "publicar" roda EM PARALELO com o
  // job "preparar_reels" (sem needs: um esperando o outro) — então quando
  // este render termina e marca "ready" aqui, o "publicar" daquele mesmo
  // run já tinha rodado minutos antes e não pegou nada. Sem este disparo,
  // o item só seria efetivamente publicado/visível como pronto no PRÓXIMO
  // tick periódico do cron (até 15min depois). Disparando de novo agora,
  // um run novo nasce na hora e o job "publicar" dele (rápido, ~1-3s por
  // medição real) já pega este item pronto. Bounded a 4s pra nunca atrasar
  // esta resposta de verdade — best-effort, nunca falha o render-complete.
  await Promise.race([
    _dispatchReelsWorkflowAgora().catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 4000))
  ]);

  return res.status(200).json({ ok: true, ready: true, post_id: postId, ig_creation_id: template.ig_creation_id });
}

// 26/09/2026 — causa real do ProcessingFailedError, testada no runner com o
// mesmo vídeo (clipe do Rick Astley): 30s com o áudio original passa; 60s e
// 88s com o áudio original são recusados (com 10 MB ou 38 MB, tanto faz);
// 60s SEM áudio ou com áudio mudo passam. A Meta recusa no envio quando
// reconhece música com direito autoral por tempo suficiente. Quando isso
// acontece, o runner tira o áudio e pede um container novo aqui (o
// anterior fica inutilizado pela recusa). O admin mostra "áudio removido".
async function handleReelsRenderSemAudio(req, res, body) {
  if (!_igCronAuthorized(req, body) && !checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  const claimId = String(body?.claim_id || "").trim();
  if (!postId || !claimId) return res.status(400).json({ ok: false, error: "parametros_invalidos" });
  const post = await _reelsLoadPost(postId);
  const metrics = parseJsonMaybe(post.metrics, {});
  const template = metrics.instagram_reel_template || {};
  if (template.claim_id !== claimId || template.status !== "processing") return res.status(409).json({ ok: false, error: "render_claim_invalido" });
  const { createReelContainerResumable } = await _loadInstagram();
  const ig = await createReelContainerResumable(await _reelsLegenda(post, template.conta_publicacao), template.ig_account_id || post.ig_account_id || null, template.cover_url ? { coverUrl: template.cover_url } : {});
  metrics.instagram_reel_template = {
    ...template,
    ig_creation_id: ig.creation_id,
    ig_account_id: ig.account_id,
    ig_username: ig.username,
    audio_removido: true,
    audio_removido_motivo: "A Meta recusou o vídeo com o áudio original (provável música com direito autoral)."
  };
  const { error } = await supabase.from("posts").update({ metrics, updated_at: new Date().toISOString() }).eq("id", postId);
  if (error) throw error;
  await writeLog("warn", `[reels-render] Meta recusou com áudio original — reenviando sem áudio: ${post.titulo || postId}`);
  return res.status(200).json({ ok: true, ig_creation_id: ig.creation_id, ig_upload_url: ig.upload_url, ig_upload_token: ig.upload_token });
}

async function _reelsCriarUploadDeArquivo(postId, claimId, pasta, ext) {
  try {
    const safeId = String(postId).replace(/[^a-zA-Z0-9_-]/g, "");
    const path = `${pasta}/${safeId}-${String(claimId).slice(0, 8)}.${ext}`;
    const { data: signed, error } = await supabase.storage.from("post-videos").createSignedUploadUrl(path, { upsert: true });
    if (error || !signed?.signedUrl) return null;
    const publicUrl = supabase.storage.from("post-videos").getPublicUrl(path).data.publicUrl;
    return { upload_url: signed.signedUrl, public_url: publicUrl };
  } catch (_) {
    return null;
  }
}

// 26/09/2026 — Roberto: na grade do perfil a miniatura do Reel tem que
// começar do TOPO (logo do VC em cima), não do meio. A API não tem opção de
// posição do recorte: o Instagram usa sempre o miolo da capa. O runner monta
// uma capa própria (topo do Reel, 1080x1440, centralizado numa capa
// 1080x1920), sobe e chama esta ação. Teste real (26/09): a Meta baixa a capa
// NA CRIAÇÃO do container — por isso cria-se um container novo, com capa,
// depois que a imagem já existe. Se falhar, o runner segue com o container
// original, sem capa (o Reel nunca trava por causa da capa).
async function handleReelsRenderCapa(req, res, body) {
  if (!_igCronAuthorized(req, body) && !checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  const claimId = String(body?.claim_id || "").trim();
  if (!postId || !claimId) return res.status(400).json({ ok: false, error: "parametros_invalidos" });
  const post = await _reelsLoadPost(postId);
  const metrics = parseJsonMaybe(post.metrics, {});
  const template = metrics.instagram_reel_template || {};
  if (template.claim_id !== claimId || template.status !== "processing") return res.status(409).json({ ok: false, error: "render_claim_invalido" });
  const coverUrl = template.cover_candidate_url;
  if (!coverUrl) return res.status(409).json({ ok: false, error: "sem_capa" });
  try {
    const { createReelContainerResumable } = await _loadInstagram();
    const ig = await createReelContainerResumable(await _reelsLegenda(post, template.conta_publicacao), template.ig_account_id || post.ig_account_id || null, { coverUrl });
    metrics.instagram_reel_template = {
      ...template,
      ig_creation_id: ig.creation_id,
      ig_account_id: ig.account_id,
      ig_username: ig.username,
      cover_url: coverUrl
    };
    const { error } = await supabase.from("posts").update({ metrics, updated_at: new Date().toISOString() }).eq("id", postId);
    if (error) throw error;
    return res.status(200).json({ ok: true, ig_creation_id: ig.creation_id, ig_upload_url: ig.upload_url, ig_upload_token: ig.upload_token });
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    await writeLog("warn", `[reels-render] capa da grade recusada, segue sem capa: ${safeError.slice(0, 300)}`);
    return res.status(200).json({ ok: false, error: safeError });
  }
}

async function _reelsCriarUploadDePrevia(postId, claimId) {
  try {
    const safeId = String(postId).replace(/[^a-zA-Z0-9_-]/g, "");
    const path = `reels-preview/${safeId}-${String(claimId).slice(0, 8)}.mp4`;
    const { data: signed, error } = await supabase.storage.from("post-videos").createSignedUploadUrl(path, { upsert: true });
    if (error || !signed?.signedUrl) return null;
    const publicUrl = supabase.storage.from("post-videos").getPublicUrl(path).data.publicUrl;
    return { upload_url: signed.signedUrl, public_url: publicUrl };
  } catch (_) {
    return null;
  }
}

// 25/09/2026 — Roberto: "preciso que nesta tela tenha a opcao de eu inserir
// ele pronto, ja montado e publicar o arquivo que eu subi sem que o sistema
// altere nada." O admin sobe o arquivo pronto direto pro Storage (navegador
// -> Supabase, mesmo caminho do upload de vídeo bruto) e chama esta ação,
// que cria o container do Reel pelo método hospedado (a Meta baixa o
// arquivo exatamente como está, sem render nem template nosso) e marca o
// Reel como pronto. post.video_url (vídeo do site) NÃO é alterado. O
// arquivo pronto é apagado do Storage depois que o Reel é publicado
// (_reelsDescartarVideoAposPublicar), igual ao vídeo bruto.
async function handleReelsSetFinalFile(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  const finalUrl = String(body?.final_url || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });
  if (!finalUrl.startsWith(`${SUPABASE_URL}/storage/v1/object/public/post-videos/`)) {
    return res.status(400).json({ ok: false, error: "arquivo_final_precisa_estar_no_nosso_storage" });
  }

  let post;
  try { post = await _reelsLoadPost(postId); }
  catch (_) { return res.status(404).json({ ok: false, error: "post_not_found" }); }
  const metrics = parseJsonMaybe(post.metrics, {});
  if (metrics?.instagram_reel?.ig_id) return res.status(409).json({ ok: false, error: "reel_ja_publicado" });
  const previous = metrics.instagram_reel_template || {};
  if (previous.status === "processing") return res.status(409).json({ ok: false, error: "montagem_automatica_em_andamento_tente_em_instantes" });

  let ig;
  try {
    const { createReelContainer } = await _loadInstagram();
    ig = await createReelContainer(finalUrl, await _reelsLegenda(post, previous.conta_publicacao), await _reelsContaIdDoTemplate(previous));
  } catch (e) {
    return res.status(200).json({ ok: false, error: redactSecrets(e?.message || String(e)).slice(0, 500) });
  }

  if (previous.manual_final && previous.final_url && previous.final_url !== finalUrl) {
    try { await deleteVideoFromStorage(previous.final_url); } catch (_) {}
  }
  if (previous.preview_url && !previous.manual_final) {
    try { await deleteVideoFromStorage(previous.preview_url); } catch (_) {}
  }
  metrics.instagram_reel_template = {
    version: REELS_TEMPLATE_VERSION,
    status: "ready",
    source_url: previous.source_url || post.video_url || finalUrl,
    source_kind: previous.source_kind || null,
    attempts: Number(previous.attempts || 0),
    exhausted: false,
    manual_final: true,
    final_url: finalUrl,
    preview_url: finalUrl,
    ig_creation_id: ig.creation_id,
    ig_account_id: ig.account_id,
    ig_username: ig.username,
    quota_before: ig.quota_before || null,
    ready_at: new Date().toISOString(),
    last_error: null
  };
  const { error } = await supabase.from("posts").update({ metrics, updated_at: new Date().toISOString() }).eq("id", postId);
  if (error) throw error;
  await writeLog("info", `[reels] vídeo PRONTO enviado pelo admin (sem montagem do sistema): ${post.titulo || postId}`);
  return res.status(200).json({ ok: true, ready: true, metrics });
}

// 25/09/2026 — Roberto: "preciso que eu possa manipular o video e arrastar
// ele pra deixar na proporcao e disposicao que eu quiser". O editor do
// admin manda só números (recorte por lado + posição/tamanho no quadro
// 1080x1920); aqui validamos, gravamos em template.layout e reenfileiramos
// a montagem — o runner (scripts/render-instagram-reel.mjs) aplica no
// ffmpeg e gera prévia nova. layout null = volta pra montagem automática.
// 26/09/2026 — corte de início/fim escolhido no editor (segundos do vídeo
// original; fim null = até o final). Mesma regra do render.
function _reelsSanitizarTrim(raw) {
  if (!raw || typeof raw !== "object") return null;
  const inicio = Math.round(Number(raw.inicio) * 10) / 10;
  const fim = raw.fim == null || raw.fim === "" ? null : Math.round(Number(raw.fim) * 10) / 10;
  if (!Number.isFinite(inicio) || inicio < 0 || inicio > 7200) return null;
  if (fim != null && (!Number.isFinite(fim) || fim <= inicio + 1 || fim > 7200)) return null;
  if (inicio === 0 && fim == null) return null;
  return { inicio, fim };
}

function _reelsSanitizarLayout(raw) {
  if (!raw || typeof raw !== "object") return null;
  const crop = raw.crop && typeof raw.crop === "object" ? raw.crop : {};
  const rect = raw.rect && typeof raw.rect === "object" ? raw.rect : null;
  if (!rect) return null;
  const frac = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(0.9, Math.round(n * 10000) / 10000)) : 0; };
  const c = { l: frac(crop.l), t: frac(crop.t), r: frac(crop.r), b: frac(crop.b) };
  if (c.l + c.r > 0.95 || c.t + c.b > 0.95) return null;
  const vals = [rect.x, rect.y, rect.w, rect.h].map(Number);
  if (!vals.every(Number.isFinite)) return null;
  const [x, y, w, h] = vals;
  if (w < 40 || h < 40 || w > 4320 || h > 4320) return null;
  if (x < -4320 || x > 1080 || y < -4320 || y > 1920) return null;
  const out = { crop: c, rect: { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) } };
  const trim = _reelsSanitizarTrim(raw.trim);
  if (trim) out.trim = trim;
  return out;
}

// 26/09/2026 — Roberto: "editar tambem a chamada, o titulo todo, parte
// dele, ou arrastar a posicao que ele está. ou até deletar e deixar sem...
// aumentar a fonte, cores". Mesma validação do render
// (sanitizeHeadline em scripts/render-instagram-reel.mjs).
// 10/11/2026 — Roberto: "nao quero limitacoes, quero fontes, tipologias,
// fundos, molduras, quero que seja um editor completo". Campos novos
// espelhados 1:1 com sanitizeHeadline()/sanitizeHighlights() do script —
// qualquer mudança nos dois lados tem que ficar igual, ou o que o admin
// grava diverge do que o runner valida/usa.
const REELS_HEADLINE_FONTS = new Set(["inter", "anton", "oswald", "montserrat", "poppins"]);
function _reelsSanitizarHighlights(raw) {
  if (!Array.isArray(raw)) return null;
  const hex = (v) => /^#[0-9a-f]{6}$/i.test(String(v || "")) ? String(v).toLowerCase() : "#f28c22";
  const out = raw
    .map((item) => ({
      phrase: typeof item?.phrase === "string" ? item.phrase.replace(/\s+/g, " ").trim().slice(0, 60) : "",
      color: hex(item?.color)
    }))
    .filter((item) => item.phrase)
    .slice(0, 8);
  return out.length ? out : null;
}
function _reelsSanitizarManchete(raw) {
  if (!raw || typeof raw !== "object") return null;
  const num = (v, min, max) => { if (v == null || v === "") return null; const n = Number(v); return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : null; };
  const hex = (v, def) => /^#[0-9a-f]{6}$/i.test(String(v || "")) ? String(v).toLowerCase() : def;
  const estilo = raw.estilo === "moldura" ? "moldura" : "texto";
  return {
    oculta: raw.oculta === true,
    texto: typeof raw.texto === "string" ? raw.texto.replace(/\s+/g, " ").trim().slice(0, 240) : "",
    maiusculas: raw.maiusculas !== false,
    tamanho: num(raw.tamanho, 20, 120),
    largura: num(raw.largura, 300, 1040),
    x: num(raw.x, 0, 1080),
    y: num(raw.y, 0, 1900),
    cor: hex(raw.cor, estilo === "moldura" ? "#000000" : "#ffffff"),
    cor_destaque: hex(raw.cor_destaque, "#f28c22"),
    fonte: typeof raw.fonte === "string" && REELS_HEADLINE_FONTS.has(raw.fonte) ? raw.fonte : "inter",
    estilo,
    cor_fundo: hex(raw.cor_fundo, "#f5c518"),
    highlights: _reelsSanitizarHighlights(raw.highlights)
  };
}

// 12/11/2026 — Roberto adorou a borda fininha laranja que já vem GRAVADA
// nos vídeos de @reinaldogottino (confirmado por leitura de código: nosso
// render nunca desenhava isso em nada) e pediu pra virar padrão em todo
// Reel do OVC, com a cor trocável no editor. "borda_cor", não "moldura" —
// "moldura" já é outro campo (caixa de fundo da manchete, ver
// _reelsSanitizarManchete/cor_fundo acima), nomes diferentes de propósito
// pra não confundir. null = usa a cor padrão (laranja) do render script.
function _reelsSanitizarBordaCor(raw) {
  return /^#[0-9a-f]{6}$/i.test(String(raw || "")) ? String(raw).toLowerCase() : null;
}

// 01/12/2026 — Roberto: "EU QUERO ESSA BUCETA DE EDITOR IDENTICO AO EDITOR
// DOS REELS... IGUAL EM TODAS AS FUNCIONALIDADES". Equivalentes 1:1 das
// sanitizações acima pro Feed — mesmas regras de posicionamento/tamanho/
// fonte/cor, só a referência de altura muda: o quadro de referência do
// Feed é 1080x1350 (proporção 4:5 real de 1440x1800, ver SCALE/px() em
// core/instagram_image.js), não 1080x1920 como o Reel. `_reelsSanitizarHighlights`/
// `_reelsSanitizarBordaCor` são genéricos (sem nenhuma dependência de
// dimensão de quadro) e reaproveitados diretamente, sem duplicar.
function _feedSanitizarLayout(raw) {
  if (!raw || typeof raw !== "object") return null;
  const crop = raw.crop && typeof raw.crop === "object" ? raw.crop : {};
  const rect = raw.rect && typeof raw.rect === "object" ? raw.rect : null;
  if (!rect) return null;
  const frac = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(0.9, Math.round(n * 10000) / 10000)) : 0; };
  const c = { l: frac(crop.l), t: frac(crop.t), r: frac(crop.r), b: frac(crop.b) };
  if (c.l + c.r > 0.95 || c.t + c.b > 0.95) return null;
  const vals = [rect.x, rect.y, rect.w, rect.h].map(Number);
  if (!vals.every(Number.isFinite)) return null;
  const [x, y, w, h] = vals;
  if (w < 40 || h < 40 || w > 4320 || h > 4320) return null;
  if (x < -4320 || x > 1080 || y < -4320 || y > 1350) return null;
  return { crop: c, rect: { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) } };
}
const FEED_HEADLINE_FONTS = new Set(["inter", "anton", "oswald", "montserrat", "poppins"]);
function _feedSanitizarManchete(raw) {
  if (!raw || typeof raw !== "object") return null;
  const num = (v, min, max) => { if (v == null || v === "") return null; const n = Number(v); return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : null; };
  const hex = (v, def) => /^#[0-9a-f]{6}$/i.test(String(v || "")) ? String(v).toLowerCase() : def;
  const estilo = raw.estilo === "moldura" ? "moldura" : "texto";
  return {
    oculta: raw.oculta === true,
    texto: typeof raw.texto === "string" ? raw.texto.replace(/\s+/g, " ").trim().slice(0, 240) : "",
    maiusculas: raw.maiusculas !== false,
    tamanho: num(raw.tamanho, 20, 120),
    largura: num(raw.largura, 300, 1040),
    x: num(raw.x, 0, 1080),
    y: num(raw.y, 0, 1330),
    cor: hex(raw.cor, estilo === "moldura" ? "#000000" : "#ffffff"),
    cor_destaque: hex(raw.cor_destaque, "#f28c22"),
    fonte: typeof raw.fonte === "string" && FEED_HEADLINE_FONTS.has(raw.fonte) ? raw.fonte : "inter",
    estilo,
    cor_fundo: hex(raw.cor_fundo, "#F7FA14"),
    highlights: _reelsSanitizarHighlights(raw.highlights)
  };
}

async function handleReelsSetLayout(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });
  const layout = body?.layout == null ? null : _reelsSanitizarLayout(body.layout);
  if (body?.layout != null && !layout) return res.status(400).json({ ok: false, error: "enquadramento_invalido" });

  let post;
  try { post = await _reelsLoadPost(postId); }
  catch (_) { return res.status(404).json({ ok: false, error: "post_not_found" }); }
  const metrics = parseJsonMaybe(post.metrics, {});
  if (metrics?.instagram_reel?.ig_id) return res.status(409).json({ ok: false, error: "reel_ja_publicado" });
  const previous = metrics.instagram_reel_template || {};
  const sourceUrl = String(previous.source_url || "");
  if (!/^https?:\/\//i.test(sourceUrl) || previous.status === "embed_only" || previous.version !== REELS_TEMPLATE_VERSION) {
    return res.status(409).json({ ok: false, error: "sem_video_original_para_montar" });
  }
  if (previous.status === "processing") return res.status(409).json({ ok: false, error: "montagem_em_andamento_tente_em_instantes" });

  if (previous.preview_url && !previous.manual_final) {
    try { await deleteVideoFromStorage(previous.preview_url); } catch (_) {}
  }
  if (previous.manual_final && previous.final_url) {
    try { await deleteVideoFromStorage(previous.final_url); } catch (_) {}
  }
  metrics.instagram_reel_template = {
    version: REELS_TEMPLATE_VERSION,
    status: "pending",
    source_url: sourceUrl,
    source_kind: previous.source_kind || null,
    layout,
    // Sem "headline" no pedido = mantém a manchete editada antes.
    headline: body?.headline === undefined ? (previous.headline || null) : _reelsSanitizarManchete(body.headline),
    // Sem "borda_cor" no pedido = mantém a cor já escolhida antes (ou null
    // = padrão laranja, ver REEL_BORDA_COR_PADRAO no render script).
    borda_cor: body?.borda_cor === undefined ? (previous.borda_cor || null) : _reelsSanitizarBordaCor(body.borda_cor),
    // 09/12/2026 — Roberto: "a legenda volta pro automatico". Paridade com
    // o caption_override do Feed (mesmo contrato: campo ausente no pedido =
    // mantém o que já tinha; string vazia/null = volta pra legenda
    // automática, gerada de _reelsLegenda() na hora de criar o container
    // — ver handleReelsRenderJob). Sanitização simples (string, até 2200
    // chars — mesmo teto já usado por sanitizeCardHighlights/afins neste
    // arquivo pra texto de legenda).
    caption_override: body?.caption_override === undefined
      ? (previous.caption_override || null)
      : (String(body.caption_override || "").trim().slice(0, 2200) || null),
    queued_at: new Date().toISOString(),
    priority_at: new Date().toISOString(),
    attempts: 0,
    exhausted: false
  };
  const { error } = await supabase.from("posts").update({ metrics, updated_at: new Date().toISOString() }).eq("id", postId);
  if (error) throw error;
  await writeLog("info", `[reels-render] enquadramento ${layout ? "manual" : "automático"} salvo, remontando: ${post.titulo || postId}`);
  await Promise.race([
    _dispatchReelsWorkflowAgora({ prioridade: "1" }).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 4000))
  ]);
  return res.status(200).json({ ok: true, queued: true, layout, metrics });
}

// 25/09/2026 — a prévia aparece no admin ASSIM que o vídeo é montado,
// antes do envio pra Meta (que pode levar minutos ou até recusar o vídeo).
// Antes a prévia só era registrada no render_complete — se a Meta
// recusasse, ela nunca aparecia.
async function handleReelsRenderPreview(req, res, body) {
  if (!_igCronAuthorized(req, body) && !checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  const claimId = String(body?.claim_id || "").trim();
  if (!postId || !claimId) return res.status(400).json({ ok: false, error: "render_preview_invalido" });
  const post = await _reelsLoadPost(postId);
  const metrics = parseJsonMaybe(post.metrics, {});
  const template = metrics.instagram_reel_template || {};
  if (template.claim_id !== claimId || template.status !== "processing" || !template.preview_candidate_url) {
    return res.status(409).json({ ok: false, error: "render_claim_invalido" });
  }
  if (template.preview_url && template.preview_url !== template.preview_candidate_url && !template.manual_final) {
    try { await deleteVideoFromStorage(template.preview_url); } catch (_) {}
  }
  metrics.instagram_reel_template = { ...template, preview_url: template.preview_candidate_url, preview_at: new Date().toISOString(), manual_final: false, final_url: null };
  const { error } = await supabase.from("posts").update({ metrics, updated_at: new Date().toISOString() }).eq("id", postId);
  if (error) throw error;
  return res.status(200).json({ ok: true, preview_url: template.preview_candidate_url });
}

async function handleReelsRenderFail(req, res, body) {
  if (!_igCronAuthorized(req, body) && !checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  const claimId = String(body?.claim_id || "").trim();
  if (!postId || !claimId) return res.status(400).json({ ok: false, error: "render_fail_invalido" });
  const post = await _reelsLoadPost(postId);
  const metrics = parseJsonMaybe(post.metrics, {});
  const template = metrics.instagram_reel_template || {};
  if (template.claim_id !== claimId) return res.status(409).json({ ok: false, error: "render_claim_invalido" });
  const exhausted = Number(template.attempts || 0) >= REELS_MAX_RETRY_ATTEMPTS;
  metrics.instagram_reel_template = {
    ...template,
    status: "error",
    exhausted,
    failed_at: new Date().toISOString(),
    last_error: redactSecrets(String(body?.error || "render_failed")).slice(0, 500)
  };
  await supabase.from("posts").update({ metrics, updated_at: new Date().toISOString() }).eq("id", postId);
  return res.status(200).json({ ok: true, retry_scheduled: !exhausted });
}

async function _reelsAutoConfig() {
  const { data } = await supabase.from("config").select("key,value,updated_at").in("key", REELS_AUTO_CONFIG_KEYS).order("updated_at", { ascending: false });
  const latest = {};
  for (const row of data || []) if (!(row.key in latest)) latest[row.key] = row.value;
  return {
    // Fail-closed: preparar o vídeo continua automático, mas publicar só
    // acontece depois de Roberto ligar explicitamente no Admin.
    // 14/11/2026 — + Interruptor Geral (sistemaGeralLigado()).
    // 10/12/2026 — + chave mestra visível (publicacaoAutomaticaLiberada,
    // ver comentário na definição). Mesma lógica do Feed acima.
    enabled: latest.REELS_AUTOMATION_ENABLED === "on" && (await sistemaGeralLigado()) && (await publicacaoAutomaticaLiberada()),
    lastRun: Number(latest.REELS_AUTOMATION_LAST_RUN || 0)
  };
}

async function _reelsAutoContarHoje() {
  const dia = _igAutoDiaBRT();
  const { count } = await supabase.from("config").select("key", { count: "exact", head: true }).ilike("key", `REELS_AUTO_COUNT_${dia}__%`);
  return count || 0;
}
async function _reelsAutoRegistrarPublicacao() {
  const dia = _igAutoDiaBRT();
  const rowKey = `REELS_AUTO_COUNT_${dia}__${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  await supabase.from("config").insert({ key: rowKey, value: "1" });
}

async function _reelsClaim(post, claimId) {
  const metrics = parseJsonMaybe(post.metrics, {});
  if (metrics?.instagram_reel?.ig_id) return false;
  const nextMetrics = { ...metrics, instagram_reel: { ...(metrics.instagram_reel || {}), ig_id: claimId, claimed_at: new Date().toISOString() } };
  const { data: rows, error } = await supabase
    .from("posts")
    .update({ metrics: nextMetrics, updated_at: new Date().toISOString() })
    .eq("id", post.id)
    .is("metrics->instagram_reel->>ig_id", null)
    .select("id");
  if (error) throw error;
  return !!(rows && rows.length);
}
async function _reelsClaimDesfazer(postId, errorMsg) {
  try {
    const { data: current } = await supabase.from("posts").select("metrics").eq("id", postId).single();
    const metrics = parseJsonMaybe(current?.metrics, {});
    delete metrics.instagram_reel;
    await supabase.from("posts").update({ metrics, error_msg: errorMsg, updated_at: new Date().toISOString() }).eq("id", postId);
  } catch (_) {}
}
async function _reelsClaimConfirmar(postId, resultado) {
  try {
    const { data: current } = await supabase.from("posts").select("metrics").eq("id", postId).single();
    const metrics = parseJsonMaybe(current?.metrics, {});
    metrics.instagram_reel = { ...(metrics.instagram_reel || {}), ...resultado };
    await supabase.from("posts").update({ metrics, updated_at: new Date().toISOString() }).eq("id", postId);
  } catch (_) {}
}

// 18/09/2026 — vídeo já foi enviado direto pra Meta em handleReelsRenderJob
// (upload resumível pro rupload.facebook.com — nunca passa pelo nosso
// Supabase Storage, a pedido de Roberto: "isso não precisa ficar no
// supabase, os reels podem ir só pro instagram"). Aqui só confirmamos que
// a Meta terminou de processar o container e publicamos — nunca criamos
// um container novo nem tocamos em post.video_url (que continua sendo o
// vídeo bruto original, exibido no site — nunca a versão com overlay do
// Instagram).
async function _reelsPublicarPost(post, accountId) {
  const template = _reelsTemplate(post.metrics) || {};
  const creationId = template.ig_creation_id;
  if (!creationId) throw new Error("reel_sem_creation_id_da_meta");
  // O container pertence à conta onde foi montado: publicar sempre por ela.
  const igAccountId = template.ig_account_id || accountId || null;

  const { getAccount, postComment, likeMedia, publishAlreadyUploadedReel } = await _loadInstagram();
  const ig = await publishAlreadyUploadedReel(creationId, igAccountId);
  const firstCommentText = await _reelsPrimeiroComentario(post, template.ig_username || template.conta_publicacao);
  let firstComment = null, firstCommentError = null, selfLike = null, selfLikeError = null;
  if (firstCommentText) {
    try {
      const account = await getAccount(ig.account_id);
      firstComment = await postComment(ig.id, firstCommentText, account?.token);
    } catch (e) { firstCommentError = redactSecrets(e?.message || String(e)); }
  }
  try { selfLike = await likeMedia(ig.id, ig.account_id); } catch (e) { selfLikeError = redactSecrets(e?.message || String(e)); }
  return {
    ig_id: ig.id, account_id: ig.account_id, username: ig.username,
    video_url: post.video_url,
    published_at: new Date().toISOString(), published_via: "reels_auto_publish",
    quota_before_publish: template.quota_before || null,
    first_comment_text: firstCommentText, first_comment_id: firstComment?.id || null, first_comment_error: firstCommentError,
    self_like_success: selfLike?.success === true, self_like_error: selfLikeError
  };
}

// 23/09/2026 — Roberto, direto: "independente do arquivo original, nosso
// sistema deve ser capaz de driblar qualquer erro, mesmo que seja fazendo
// um download temporario para gerar nosso template, e depois de publicar
// no instagram como reel, descartar o video do nosso banco." O download
// pro render já é sempre temporário (runner efêmero do GH Actions — ver
// core/storage.js e o comentário de _reelsPublicarPost acima, nunca
// persistimos a versão com overlay). Esta função cobre a segunda parte:
// depois que a Meta confirma a publicação de verdade, apaga o vídeo BRUTO
// do nosso Storage e zera post.video_url. Consequência real e assumida:
// o player de vídeo do próprio artigo no site (internal-page-v2.js, lê
// video_url) para de mostrar esse vídeo a partir daqui — a matéria em si
// (título/imagem/texto/SEO) continua 100% intacta, só o vídeo embutido
// some. Best-effort, nunca lança: uma falha aqui não pode reverter uma
// publicação que já aconteceu de verdade no Instagram.
async function _reelsDescartarVideoAposPublicar(post) {
  try {
    const videoUrl = post?.video_url;
    // 25/09/2026 — prévia da montagem e arquivo pronto enviado pelo admin
    // também são temporários: apagados depois de publicar, mesmo quando o
    // post não tem video_url (vídeo do Bacci via YouTube).
    const tplExtra = _reelsTemplate(post?.metrics) || {};
    for (const extra of new Set([tplExtra.preview_url, tplExtra.final_url, tplExtra.source_url, tplExtra.cover_url, tplExtra.cover_candidate_url].filter(Boolean))) {
      if (extra !== videoUrl) { try { await deleteVideoFromStorage(extra); } catch (_) {} }
    }
    if (!/^https?:\/\//i.test(String(videoUrl || ""))) return { discarded: false, reason: "sem_video_url" };
    const storageResult = await deleteVideoFromStorage(videoUrl);
    const { data: current } = await supabase.from("posts").select("metrics").eq("id", post.id).single();
    const metrics = parseJsonMaybe(current?.metrics, {});
    if (metrics.instagram_reel_template) {
      metrics.instagram_reel_template = {
        ...metrics.instagram_reel_template,
        status: "discarded",
        discarded_at: new Date().toISOString(),
        discarded_source_url: videoUrl
      };
    }
    const { error } = await supabase.from("posts").update({ video_url: null, metrics, updated_at: new Date().toISOString() }).eq("id", post.id);
    if (error) throw error;
    await writeLog("info", `[reels] vídeo descartado do nosso banco após publicar: ${post.titulo || post.id} | storage:${storageResult.deleted ? "removido" : "não removido (" + storageResult.reason + ")"}`);
    return { discarded: true, storage: storageResult };
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    await writeLog("error", `[reels] falha ao descartar vídeo pós-publicação (Reel já publicado, não afetado): ${safeError}`);
    return { discarded: false, reason: safeError };
  }
}

// Manual — Roberto escolhe uma matéria específica com vídeo no admin.
async function handleReelsPublish(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });

  const { data: post, error } = await supabase.from("posts").select("*").eq("id", postId).single();
  if (error || !post) return res.status(404).json({ ok: false, error: "post_not_found" });
  // 23/09/2026 — 🔴 bug real confirmado: essas duas linhas checavam
  // post.video_url — mas pra vídeo do Bacci vindo do YouTube (o formato
  // mais comum hoje, ver enfileirarReelBacciSeHouver em api/run_portal.js)
  // video_url fica DELIBERADAMENTE null (só o template em metrics é
  // gravado, "posts.video_url (o player do site) fica de fora nesse
  // caso... Roberto já pediu pra vídeo do Bacci ficar fora do site").
  // Essas duas linhas rejeitavam esse caso com post_sem_video mesmo com um
  // template PRONTO (renderizado, já confirmado pela Meta) — o Reel nunca
  // era publicado, o container simplesmente expirava sem uso. A checagem
  // real e suficiente já é _reelsTemplateReady() logo abaixo: um template
  // com status "ready" só existe depois que o vídeo terminou de subir e a
  // Meta confirmou — não importa se video_url está preenchido ou não. Um
  // template "embed_only" (Roberto colou um link do YouTube manualmente no
  // admin — nunca vira Reel, blindagem de direito autoral) nunca chega a
  // "ready" de qualquer forma, então continua bloqueado do mesmo jeito,
  // só que pela checagem certa.
  if (!_reelsTemplateReady(post)) {
    const template = _reelsTemplate(post.metrics);
    return res.status(409).json({
      ok: false,
      pending: ["pending", "processing", "error"].includes(template?.status),
      error: "template_do_reel_ainda_nao_esta_pronto",
      template_status: template?.status || "nao_enfileirado"
    });
  }

  if (_reelsContaDivergente(_reelsTemplate(post.metrics))) {
    try { await _reelsRemontarMantendoAprovacao(post.id); } catch (_) {}
    return res.status(409).json({ ok: false, pending: true, error: "reel_sendo_remontado_na_conta_escolhida" });
  }
  if (await _jaPublicadoNoFeedDoBrasilOn(post.id)) {
    return res.status(409).json({ ok: false, error: "ja_publicado_no_instagram_do_brasil_on" });
  }

  // 26/09/2026 — botão "Postar agora" da fila de aprovados: reserva o Reel
  // antes de publicar (mesma trava da automação), para o clique e a
  // automação nunca publicarem o mesmo vídeo duas vezes.
  const claimId = `processing:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
  const claimed = await _reelsClaim(post, claimId);
  if (!claimed) return res.status(409).json({ ok: false, error: "reel_ja_publicado_ou_em_publicacao" });

  try {
    const resultado = await _reelsPublicarPost(post, body?.account_id || body?.ig_account_id || post.ig_account_id || null);
    await _reelsClaimConfirmar(post.id, { ...resultado, published_via: "reels_publish" });
    // Conta na alternância 1 feed / 1 Reel: depois de um Reel manual, a
    // automação publica feed antes do próximo Reel.
    try { await _igAutoSetConfig("IG_ULTIMO_TIPO_PUBLICADO", `reel:${Date.now()}`); } catch (_) {}
    await writeLog("info", `[reels] publicado manualmente: ${post.titulo} | ig:${resultado.ig_id}`);
    const descarte = await _reelsDescartarVideoAposPublicar(post);
    return res.status(200).json({ ok: true, ...resultado, video_discarded: descarte.discarded });
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    await _reelsClaimDesfazer(post.id, safeError);
    await writeLog("error", `[reels] falha manual: ${safeError}`);
    return res.status(200).json({ ok: false, error: safeError, pending: e?.pending === true });
  }
}

// 28/09/2026 — Roberto: "os vídeos que temos no histórico, crie uma regra
// para regenerar todos eles no padrão que determinei agora (apenas os que
// não foram publicados ainda)". Volta para a fila de montagem todo Reel
// ainda não publicado que já tem montagem (ready) ou está esperando
// (pending/error), mantendo aprovação, enquadramento e manchete escolhidos.
// Fica de fora: publicado, em montagem agora, vídeo final enviado pronto
// pelo Roberto (manual_final), só-YouTube (embed_only) e os que já
// falharam 3 vezes (exhausted). Aprovados ganham priority_at para serem
// remontados primeiro. body.dry=true só conta, sem alterar nada.
async function handleReelsRegenerarNaoPublicados(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const dry = body?.dry === true;
  const { data: posts, error } = await supabase
    .from("posts")
    .select("id,titulo,metrics")
    .not("metrics->instagram_reel_template", "is", null)
    .order("updated_at", { ascending: false })
    .limit(1000);
  if (error) throw error;
  const agora = new Date().toISOString();
  const resumo = { total_com_reel: (posts || []).length, remontados: 0, aprovados: 0, ignorados: {} };
  const ignorar = (motivo) => { resumo.ignorados[motivo] = (resumo.ignorados[motivo] || 0) + 1; };
  for (const post of posts || []) {
    const metrics = parseJsonMaybe(post.metrics, {});
    const tpl = metrics.instagram_reel_template;
    if (!tpl) { ignorar("sem_template"); continue; }
    const igId = String(metrics?.instagram_reel?.ig_id || "");
    if (igId) { ignorar(igId.startsWith("processing:") ? "publicando_agora" : "ja_publicado"); continue; }
    if (tpl.manual_final) { ignorar("video_pronto_enviado_manual"); continue; }
    if (tpl.status === "embed_only") { ignorar("so_youtube"); continue; }
    if (tpl.status === "processing") { ignorar("montando_agora"); continue; }
    if (tpl.exhausted || Number(tpl.attempts || 0) >= REELS_MAX_RETRY_ATTEMPTS) { ignorar("falhou_3_vezes"); continue; }
    if (tpl.version !== REELS_TEMPLATE_VERSION || !/^https?:\/\//i.test(String(tpl.source_url || ""))) { ignorar("sem_video_original"); continue; }
    if (!["ready", "pending", "error"].includes(tpl.status)) { ignorar("status_" + tpl.status); continue; }
    const aprovado = tpl.aprovado === true;
    resumo.remontados += 1;
    if (aprovado) resumo.aprovados += 1;
    if (dry) continue;
    if (tpl.preview_url) { try { await deleteVideoFromStorage(tpl.preview_url); } catch (_) {} }
    metrics.instagram_reel_template = {
      ...tpl,
      status: "pending", attempts: 0, exhausted: false, last_error: null,
      ig_creation_id: null, preview_url: null, cover_url: null,
      queued_at: agora,
      ...(aprovado ? { priority_at: agora } : {})
    };
    const { error: upErr } = await supabase.from("posts").update({ metrics, updated_at: agora }).eq("id", post.id);
    if (upErr) { resumo.remontados -= 1; if (aprovado) resumo.aprovados -= 1; ignorar("erro_ao_gravar"); }
  }
  if (!dry && resumo.remontados > 0) {
    await writeLog("info", `[reels-render] regeneração em massa: ${resumo.remontados} Reels não publicados voltaram para a montagem (${resumo.aprovados} aprovados)`);
    try { await _dispatchReelsWorkflowAgora({ prioridade: "1" }); } catch (_) {}
  }
  return res.status(200).json({ ok: true, dry, ...resumo });
}

async function _reelsRemontarMantendoAprovacao(postId) {
  const { data: current } = await supabase.from("posts").select("metrics").eq("id", postId).single();
  const metrics = parseJsonMaybe(current?.metrics, {});
  const tpl = metrics.instagram_reel_template;
  if (!tpl) return;
  metrics.instagram_reel_template = {
    ...tpl, status: "pending", attempts: 0, exhausted: false,
    ig_creation_id: null, queued_at: new Date().toISOString(),
    ...(tpl.aprovado === true ? { priority_at: new Date().toISOString() } : {})
  };
  await supabase.from("posts").update({ metrics, updated_at: new Date().toISOString() }).eq("id", postId);
  try { await _dispatchReelsWorkflowAgora(); } catch (_) {}
}

// 26/09/2026 — Roberto aprova (ou tira da fila) um Reel no admin. Ao aprovar,
// a matéria também vai ao ar no portal ("tudo no ar no portal sempre"), mas
// sem o vídeo ("só que sem os vídeos") — o vídeo fica só pro Reel (a
// montagem usa template.source_url, não post.video_url).
async function handleReelsAprovar(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const postId = String(body?.post_id || "").trim();
  if (!postId) return res.status(400).json({ ok: false, error: "post_id_obrigatorio" });
  const aprovar = body?.aprovado !== false;

  const { data: post, error } = await supabase.from("posts").select("id,titulo,conteudo,comentario_fixado,user_tags,subcategoria_slug,status,published_at,video_url,ig_id,metrics").eq("id", postId).single();
  if (error || !post) return res.status(404).json({ ok: false, error: "post_not_found" });
  const metrics = parseJsonMaybe(post.metrics, {});
  const tpl = metrics.instagram_reel_template;
  if (!tpl || tpl.status === "embed_only") return res.status(409).json({ ok: false, error: "materia_sem_reel_para_aprovar" });
  if (metrics?.instagram_reel?.ig_id && !String(metrics.instagram_reel.ig_id).startsWith("processing:")) {
    return res.status(409).json({ ok: false, error: "reel_ja_publicado" });
  }

  const now = new Date().toISOString();
  // 28/09/2026 — conta escolhida por Roberto para este Reel
  // (@ovalorcapital ou @oterrasan + collab @ovalorcapital).
  const conta = body?.conta !== undefined ? _reelsNormalizarConta(body.conta) : _reelsNormalizarConta(tpl.conta_publicacao);
  if (aprovar && conta !== "ovalorcapital" && !(await _igContaIdPorUsername(conta))) {
    return res.status(409).json({ ok: false, error: `conta @${conta} inativa ou sem token em Contas` });
  }
  // Só categorias com página no obrasilon.com.br (giro não tem rota lá).
  if (aprovar && conta === "obrasilon" && !["brasil-on", "politica", "policia", "futebol"].includes(classificarParaBrasilOn(post))) {
    return res.status(409).json({ ok: false, error: "materia_fora_do_brasil_on (só Brasil ON, Política, Polícia e Futebol)" });
  }
  // 13/11/2026 — Roberto: "esportes NUNCA no Instagram do OVC, feed ou
  // Reel. Só no site e no Instagram do Brasil ON." Diferente do bloqueio
  // de categoria do feed (_igAutoConfig, hardcoded no Set), aqui não
  // havia NENHUMA trava — handleReelsAprovar sempre deixou aprovar
  // qualquer categoria pra @ovalorcapital/@oterrasan, contando só com a
  // disciplina manual de quem aprova. Trava real: esportes só pode ser
  // aprovado pra @obrasilon, nunca pras contas do OVC.
  {
    const tagsReel = Array.isArray(post.user_tags) ? post.user_tags : parseJsonMaybe(post.user_tags, []);
    const categoriaReel = String(tagsReel[0] || "").trim().toLowerCase();
    if (aprovar && categoriaReel === "esportes" && conta !== "obrasilon") {
      return res.status(409).json({ ok: false, error: "esportes_nao_pode_ir_pro_instagram_do_ovc (só site e @obrasilon)" });
    }
  }
  // Nunca repetir entre OVC e Brasil ON: matéria que já saiu no Instagram
  // (feed do OVC ou feed do Brasil ON) não entra na fila de Reels.
  if (aprovar && (_jaPublicadoOuReservadoNoInstagram({ ig_id: post.ig_id }, { instagram: metrics.instagram }) || await _jaPublicadoNoFeedDoBrasilOn(post.id))) {
    return res.status(409).json({ ok: false, error: "materia_ja_publicada_no_instagram (OVC ou Brasil ON)" });
  }
  let novo = aprovar
    ? { ...tpl, aprovado: true, aprovado_em: tpl.aprovado === true && tpl.aprovado_em ? tpl.aprovado_em : now, conta_publicacao: conta }
    : { ...tpl, aprovado: false, aprovado_em: null, removido_da_fila_em: now, conta_publicacao: conta };
  // Vídeo já entregue à Meta em outra conta: entrega de novo na conta escolhida.
  let remontar = false;
  if (aprovar && _reelsContaDivergente(novo) && novo.status !== "processing") {
    if (novo.manual_final && novo.final_url) {
      try {
        const { createReelContainer } = await _loadInstagram();
        const ig = await createReelContainer(novo.final_url, await _reelsLegenda(post, novo.conta_publicacao), await _reelsContaIdDoTemplate(novo));
        novo = { ...novo, ig_creation_id: ig.creation_id, ig_account_id: ig.account_id, ig_username: ig.username };
      } catch (e) {
        return res.status(200).json({ ok: false, error: "nao_consegui_trocar_a_conta: " + redactSecrets(e?.message || String(e)).slice(0, 300) });
      }
    } else {
      novo = { ...novo, status: "pending", attempts: 0, exhausted: false, ig_creation_id: null, queued_at: now, priority_at: now };
      remontar = true;
    }
  }
  metrics.instagram_reel_template = novo;
  const patch = { metrics, updated_at: now };
  if (aprovar) {
    patch.video_url = null;
    if (post.status !== "publicado") {
      patch.status = "publicado";
      patch.approved = true;
      patch.published_at = now;
    }
  }
  const { data: row, error: upErr } = await supabase.from("posts").update(patch).eq("id", postId)
    .select("id,titulo,conteudo,comentario_fixado,imagem,metrics,user_tags,subcategoria_slug,created_at,published_at,updated_at").single();
  if (upErr) throw upErr;
  if (aprovar && (patch.status === "publicado" || conta === "obrasilon")) {
    try { await mirrorPostToBrasilOn(row); } catch (_) {}
  }
  if (remontar) { try { await _dispatchReelsWorkflowAgora(); } catch (_) {} }
  await writeLog("info", `[reels] ${aprovar ? `aprovado para a fila (@${conta})` : "retirado da fila"}${remontar ? " — remontando na conta escolhida" : ""}: ${row?.titulo || postId}`);
  return res.status(200).json({ ok: true, aprovado: aprovar, conta, remontando: remontar, template_status: novo.status, publicado_no_portal: patch.status === "publicado" || post.status === "publicado" });
}

// Automático — só Reels aprovados por Roberto, janela 08h-22h BRT, alternando com o feed.
async function handleReelsAutoPublish(req, res, body) {
  if (!_igCronAuthorized(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  if (!_reelsDentroDaJanelaAtiva()) return res.status(200).json({ ok: true, skipped: true, reason: "fora_da_janela_dos_reels_08_22_brt" });

  const settings = await _reelsAutoConfig();
  if (!settings.enabled) return res.status(200).json({ ok: true, skipped: true, reason: "automacao_de_reels_pausada_no_admin" });
  const elapsedMinutes = settings.lastRun ? (Date.now() - settings.lastRun) / 60000 : Infinity;
  if (elapsedMinutes < REELS_AUTO_INTERVALO_MIN - 1) {
    return res.status(200).json({ ok: true, skipped: true, reason: "intervalo_configurado", proxima_em_minutos: Math.ceil(REELS_AUTO_INTERVALO_MIN - elapsedMinutes) });
  }
  if (await _reelsDeveEsperarFeed()) {
    return res.status(200).json({ ok: true, skipped: true, reason: "vez_do_feed (alternância feed/Reel)" });
  }
  await _igAutoSetConfig("REELS_AUTOMATION_LAST_RUN", Date.now());

  try {
    const { data: accounts, error: accountsError } = await supabase
      .from("ig_accounts").select("*").eq("active", true).eq("distribuicao_automatica", true).not("token", "is", null);
    if (accountsError) throw accountsError;
    if (!accounts?.length) return res.status(200).json({ ok: true, skipped: true, reason: "nenhuma_conta_ativa_para_distribuicao" });

    // 23/09/2026 — 🔴 bug real corrigido: o filtro `.not("video_url", "is",
    // null)` excluía da consulta INTEIRA qualquer post com video_url nulo
    // — mas vídeo do Bacci vindo do YouTube (o formato mais comum hoje)
    // tem video_url DELIBERADAMENTE null (ver enfileirarReelBacciSeHouver
    // em api/run_portal.js), mesmo com um template de Reel real, já
    // renderizado e confirmado pronto pela Meta (status:"ready",
    // ig_creation_id presente). Esses posts nunca eram nem candidatos —
    // o container ficava pronto do lado da Meta e simplesmente expirava
    // sem uso, nunca publicado. Fix: query e filtro passam a usar o
    // template em metrics (mesma fonte de verdade de handleReelsRenderJob
    // acima), não video_url.
    // 23/09/2026 — 🔴 bug real confirmado antes de qualquer publicação:
    // Roberto — "nao quero que publique porque ja tem 2, 3 dias da noticia
    // e nao faz sentido publicar coisa velha". A query buscava OLDEST-FIRST
    // (ascending:true) e o filtro de elegibilidade não tinha NENHUM corte de
    // idade — diferente do feed de imagem (_igAutoProcessAccount, que exige
    // idadeMs <= IG_AUTO_IDADE_MAXIMA_MS, 12h). Ligar a automação de Reels
    // do jeito que estava avançaria primeiro pelo backlog mais velho, sem
    // limite nenhum. Fix: mesmo corte de 12h já usado no feed (reaproveitado,
    // não duplicado — mesma semântica: "frescor pra publicação automática no
    // Instagram") + ordenação invertida pra newest-first, igual ao feed.
    const { data: candidatos, error: candidatesError } = await supabase
      .from("posts")
      .select("id, titulo, video_url, conteudo, comentario_fixado, user_tags, subcategoria, status, metrics, ig_id, ig_account_id, published_at")
      .eq("status", "publicado")
      .eq("metrics->instagram_reel_template->>aprovado", "true")
      .order("published_at", { ascending: false })
      .limit(200);
    if (candidatesError) throw candidatesError;

    const publicadosHoje = await _reelsAutoContarHoje();

    // 26/09/2026 — só Reel aprovado por Roberto, sem corte de idade (o tique
    // dele vale mais que a idade da matéria), na ordem de aprovação.
    const elegiveis = (candidatos || []).filter((p) => {
      const metrics = parseJsonMaybe(p.metrics, {});
      if (!_reelsTemplateAprovado(p)) return false;
      // 10/09/2026 — fix real: antes só checava metrics.instagram_reel.ig_id.
      // Se Roberto publica manualmente como IMAGEM no feed (ig_publish),
      // esse marcador nunca é setado — o Reels-auto republicava a MESMA
      // matéria como vídeo, achando que nunca tinha ido pro Instagram.
      if (_jaPublicadoOuReservadoNoInstagram(p, metrics)) return false;
      // _reelsTemplateReady já é a checagem correta e suficiente: só
      // "ready" com ig_creation_id presente — um template "embed_only"
      // (Roberto colando link do YouTube manualmente, blindagem de
      // direito autoral) nunca chega lá, então continua nunca virando
      // Reel, sem precisar checar video_url/YouTube aqui de novo.
      if (!_reelsTemplateReady(p)) return false;
      // 13/11/2026 — defesa em profundidade do bloqueio de esportes no
      // Instagram do OVC: handleReelsAprovar já recusa aprovar esportes
      // pra @ovalorcapital/@oterrasan, mas isso não limpa retroativamente
      // nenhum Reel que já tivesse sido aprovado ANTES desse fix — sem
      // esta checagem aqui também, um Reel assim ficaria pra sempre na
      // fila de aprovados e acabaria publicando de qualquer jeito.
      const tagsReel = Array.isArray(p.user_tags) ? p.user_tags : parseJsonMaybe(p.user_tags, []);
      const categoriaReel = String(tagsReel[0] || "").trim().toLowerCase();
      if (categoriaReel === "esportes" && _reelsNormalizarConta(_reelsTemplate(metrics)?.conta_publicacao) !== "obrasilon") return false;
      return true;
    });
    // 28/09/2026 — Reel entregue à Meta numa conta diferente da escolhida
    // na aprovação: volta pra montagem na conta certa em vez de publicar.
    const divergentes = elegiveis.filter((p) => _reelsContaDivergente(_reelsTemplate(p.metrics)));
    for (const p of divergentes) {
      try { await _reelsRemontarMantendoAprovacao(p.id); } catch (_) {}
    }
    for (const p of divergentes) elegiveis.splice(elegiveis.indexOf(p), 1);
    // Nunca repetir entre OVC e Brasil ON: já saiu no feed do Brasil ON → fora.
    for (const p of [...elegiveis]) {
      if (await _jaPublicadoNoFeedDoBrasilOn(p.id)) elegiveis.splice(elegiveis.indexOf(p), 1);
    }
    if (!elegiveis.length) {
      return res.status(200).json({ ok: true, skipped: true, reason: "nenhum_reel_aprovado_pronto", publicados_hoje: publicadosHoje });
    }
    const aprovadoEm = (p) => Date.parse(_reelsTemplate(p.metrics)?.aprovado_em || "") || 0;
    elegiveis.sort((a, b) => aprovadoEm(a) - aprovadoEm(b));

    // Cada Reel sai pela conta onde foi montado (a escolhida na aprovação).
    const post = elegiveis[0];
    const account = { id: _reelsTemplate(post.metrics)?.ig_account_id || null };

    const claimId = `processing:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
    const claimed = await _reelsClaim(post, claimId);
    if (!claimed) return res.status(200).json({ ok: true, skipped: true, reason: "video_ja_reservado_ou_publicado", post_id: post.id });

    try {
      const resultado = await _reelsPublicarPost(post, account.id);
      await _reelsClaimConfirmar(post.id, resultado);
      await _reelsAutoRegistrarPublicacao();
      try { await _igAutoSetConfig("IG_ULTIMO_TIPO_PUBLICADO", `reel:${Date.now()}`); } catch (_) {}
      await writeLog("info", `[reels] publicado: ${post.titulo} | ig:${resultado.ig_id}`);
      const descarte = await _reelsDescartarVideoAposPublicar(post);
      return res.status(200).json({ ok: true, published: true, post_id: post.id, titulo: post.titulo, publicados_hoje: publicadosHoje + 1, ...resultado, video_discarded: descarte.discarded });
    } catch (e) {
      const safeError = redactSecrets(e?.message || String(e));
      // Libera a reserva pra tentar de novo (container novo) na próxima
      // execução — vale tanto pra falha de verdade quanto pra "ainda
      // processando na Meta" (e.pending), já que não guardamos estado
      // pra retomar do mesmo creation_id entre execuções.
      await _reelsClaimDesfazer(post.id, safeError);
      // Container da Meta vence em 24h. Se venceu (Reel aprovado há muito
      // tempo), volta o template pra "pending": a máquina remonta o vídeo com
      // o mesmo enquadramento e ele continua aprovado na fila.
      if (/EXPIRED|expired|expirad/i.test(safeError)) {
        try { await _reelsRemontarMantendoAprovacao(post.id); } catch (_) {}
      }
      await writeLog("error", `[reels] falha: ${safeError}`);
      return res.status(200).json({ ok: false, error: safeError, post_id: post.id, pending: e?.pending === true });
    }
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    await writeLog("error", "[reels] falha na execução: " + safeError);
    return res.status(200).json({ ok: false, error: safeError });
  }
}

// 23/09/2026 — bridge real pro problema documentado em handleReelsRenderJob:
// o `schedule:` nativo do GitHub Actions pra instagram-auto.yml dispara com
// atraso real de 2-5h+ em vez do configurado (confirmado com timestamps
// reais, não suposição — um post real ficou `pending, attempts:0` por quase
// 1h sem nenhuma tentativa). Cron nativo da Vercel já é comprovadamente
// confiável neste projeto (9 outros crons em vercel.json, sem esse
// histórico de falha) — em vez de tentar consertar o scheduler do GitHub
// (fora do nosso controle), a Vercel chama esta ação, que dispara o
// workflow via API REST do GitHub (workflow_dispatch). O processamento
// pesado (ffmpeg/yt-dlp) continua só no runner do Actions — nunca migra
// pra cá, são binários nativos que não existem em nenhuma function
// serverless da Vercel (mesma cautela já documentada em core/storage.js).
// Dispara sempre, em qualquer horário — seguro porque cada job do workflow
// já se auto-gateia (preparar_reels não tem restrição de janela de
// propósito, desde 21/09/2026; publicar/processar_collabs checam sozinhos,
// server-side, se é hora de fazer algo real — um dispatch fora de hora só
// resulta em jobs que rodam rápido e não fazem nada, nunca em publicação
// indevida).
// 24/09/2026 — extraído de handleDispatchReelsWorkflow pra poder ser
// chamado internamente (best-effort, sem HTTP req/res) também de dentro de
// handleReelsRenderComplete — ver comentário lá embaixo pro motivo real.
//
// 23/10/2026 — 🔴 CAUSA RAIZ REAL do "nada captura, e quando captura é vídeo
// antigo" (confirmado com dado real de produção, não suposição): toda vez
// que um vídeo entra na fila (Bacci, link manual, Metrópoles TikTok) OU um
// Reel termina de renderizar, esta função dispara o workflow — SEM nenhum
// limite de frequência. Quando vários vídeos entram na fila em poucos
// minutos (comum: o Bacci processa várias matérias por rodada), isso gera
// uma RAJADA de disparos pro MESMO grupo de concorrência do GitHub Actions
// ("instagram-automatico-ovc"/"-prioridade" em instagram-auto.yml). O
// GitHub só mantém a execução já em andamento + a ÚLTIMA pendente na fila
// — qualquer disparo pendente anterior é cancelado automaticamente quando
// um novo chega pro mesmo grupo (vale mesmo com cancel-in-progress:false,
// que só protege a execução JÁ em andamento, nunca as que ainda esperam na
// fila). Confirmado real: 5 disparos em 35s, maioria cancelada em menos de
// 1min, zero jobs chegando a rodar — exatamente por isso `capturar_links`
// (link manual) quase nunca roda, e o que sobra são itens antigos que só
// conseguem a vez quando a rajada finalmente para.
// Fix: um cooldown real por grupo, gravado em `config` (sobrevive entre
// invocações da function serverless, diferente de uma variável em memória)
// — dentro da janela, não chama a API do GitHub de novo. A rede de
// segurança (cron da Vercel a cada 15min pro grupo normal + a própria
// execução que já está em andamento) continua garantindo que o trabalho
// acontece, só sem se autossabotar.
const REELS_DISPATCH_COOLDOWN_MS = { plain: 90000, prioridade: 20000 };
async function _reelsDispatchEmCooldown(groupKey) {
  const key = `REELS_DISPATCH_COOLDOWN__${groupKey}`;
  const cooldownMs = REELS_DISPATCH_COOLDOWN_MS[groupKey] || 60000;
  const now = Date.now();
  try {
    const { data } = await supabase.from("config").select("value").eq("key", key).limit(1);
    const last = data && data[0] ? Date.parse(data[0].value) : NaN;
    const emCooldown = Number.isFinite(last) && (now - last) < cooldownMs;
    if (!emCooldown) {
      const nowIso = new Date(now).toISOString();
      if (data && data.length) {
        await supabase.from("config").update({ value: nowIso, updated_at: nowIso }).eq("key", key);
      } else {
        await supabase.from("config").insert({ key, value: nowIso });
      }
    }
    return emCooldown;
  } catch (_) {
    return false; // checagem falhou — prefere disparar (comportamento antigo) a travar tudo
  }
}

async function _dispatchReelsWorkflowAgora(inputs) {
  const token = process.env.GH_DISPATCH_TOKEN;
  if (!token) {
    await writeLog("error", "[reels-dispatch] GH_DISPATCH_TOKEN ausente no ambiente da Vercel");
    return { ok: false, error: "gh_dispatch_token_ausente" };
  }

  const groupKey = inputs?.prioridade === "1" ? "prioridade" : "plain";
  if (await _reelsDispatchEmCooldown(groupKey)) {
    return { ok: true, dispatched: false, throttled: true };
  }

  try {
    const ghRes = await fetch(
      "https://api.github.com/repos/oterrasan/ovalorcapital/actions/workflows/instagram-auto.yml/dispatches",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Accept": "application/vnd.github+json",
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "ovalorcapital-reels-dispatch"
        },
        body: JSON.stringify(inputs ? { ref: "main", inputs } : { ref: "main" })
      }
    );

    // GitHub retorna 204 sem corpo em sucesso — nunca tentar ler json() aí,
    // fetch() lança em corpo vazio com alguns parsers.
    if (ghRes.status === 204) {
      return { ok: true, dispatched: true };
    }

    let detail = "";
    try { detail = redactSecrets(JSON.stringify(await ghRes.json())); } catch (_) {}
    await writeLog("error", `[reels-dispatch] GitHub retornou ${ghRes.status}: ${detail.slice(0, 300)}`);
    return { ok: false, error: `github_status_${ghRes.status}`, detail: detail.slice(0, 300) };
  } catch (e) {
    const safeError = redactSecrets(e?.message || String(e));
    await writeLog("error", "[reels-dispatch] falha: " + safeError);
    return { ok: false, error: safeError };
  }
}

async function handleDispatchReelsWorkflow(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  // 30/11/2026 — bridge também precisa repassar prioridade (ver enfileirarReelSeHouver,
  // api/run_portal.js): sem isso, um vídeo capturado via submissão manual de Roberto
  // (origem:"manual") disparava este endpoint mas sempre em modo "plain", batendo na
  // pausaNoturnaAtiva() de handleReelsRenderJob igual a uma varredura automática.
  const prioridade = String(body?.prioridade || req.query?.prioridade || "") === "1";
  const result = await _dispatchReelsWorkflowAgora(prioridade ? { prioridade: "1" } : undefined);
  return res.status(200).json(result);
}

async function handleTrackView(res, body) {
  const postId = String(body.post_id || "");
  if (!postId || postId.length < 8) return res.status(200).json({ ok: false });
  try {
    const { data } = await supabase
      .from("posts")
      .select("id,metrics")
      .eq("id", postId)
      .eq("status", "publicado")
      .single();
    if (!data) return res.status(200).json({ ok: false });
    const m = typeof data.metrics === "string" ? JSON.parse(data.metrics || "{}") : (data.metrics || {});
    m.views = (parseInt(m.views || 0, 10) + 1);
    await supabase.from("posts").update({ metrics: m }).eq("id", postId);
    return res.status(200).json({ ok: true, views: m.views });
  } catch (_) {
    return res.status(200).json({ ok: false });
  }
}

// Roberto (31/07/2026): apenas estes colunistas devem aparecer em qualquer lugar do portal.
// flavio-breghiroli adicionado em 16/11/2026 (colunista de Tecnologia, Ciência e Inovação).
// aline-penedo-garcia adicionada em 23/11/2026 (colunista de Política).
// simone-benvindo e juliana-simas adicionadas em 14/12/2026 (autocuidado feminino / RH-LinkedIn).
const ALLOWED_COLUNISTAS_SLUGS = ["roberto-terrasan", "beta-ferreira", "adriana-ferreira", "michele-froiz", "prof-marcos-pizzolatto", "taisa-da-fonseca", "flavio-breghiroli", "aline-penedo-garcia", "simone-benvindo", "juliana-simas"];

async function handleListColunistas(res) {
  let { data, error } = await supabase
    .from("colunistas")
    .select("id,nome,email,ativo,created_at,last_login,slug,bio")
    .order("nome");

  if (error) {
    const fallback = await getColunistasConfig();
    return res.status(200).json({ ok: true, fallback_config: true, colunistas: fallback });
  }

  const filtered = (data || []).filter(c => ALLOWED_COLUNISTAS_SLUGS.includes((c.slug || slugify(c.nome)).toLowerCase()));
  const photoMap = await getColunistaPhotoMap();
  const colunistas = filtered.map(c => attachFotoColunista(c, photoMap));
  return res.status(200).json({ ok: true, colunistas });
}

async function getColunistasConfig() {
  try {
    const { data } = await supabase.from("config").select("value").eq("key", "COLUNISTAS_ACCOUNTS").maybeSingle();
    const parsed = JSON.parse(data?.value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

async function getColunistaPhotoMap() {
  const map = {};

  try {
    // 20/08/2026 — .maybeSingle() trocado por .limit(1): mesma classe de bug
    // já corrigida em _salvarPesquisa() (PESQUISA_ELEITORAL, 13/08) — com
    // linhas duplicadas de key="COLUNISTAS_PHOTOS" (causadas pelo upsert
    // quebrado abaixo, agora também corrigido), .maybeSingle() lançava erro
    // e o catch(_){} engolia silenciosamente, sempre retornando mapa vazio.
    const { data } = await supabase.from("config").select("value").eq("key", "COLUNISTAS_PHOTOS").limit(1);
    const row = data && data[0];
    const parsed = JSON.parse(row?.value || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) Object.assign(map, parsed);
  } catch (_) {}

  try {
    const { data, error } = await supabase.storage.from("posts-images").list("colunistas", { limit: 100 });
    if (!error) {
      const base = `${SUPABASE_URL}/storage/v1/object/public/posts-images/colunistas/`;
      (data || []).forEach(file => {
        if (!file?.name || file.name.startsWith(".")) return;
        const slug = file.name.replace(/\.[^.]+$/, "");
        map[slug] = base + file.name;
      });
    }
  } catch (_) {}

  return map;
}

function attachFotoColunista(c, photoMap) {
  const safe = { ...c };
  const slug = safe.slug || slugify(safe.nome);
  if (!safe.slug) safe.slug = slug;
  const foto = safe.foto_url || photoMap[slug] || photoMap[safe.nome] || photoMap[slugify(safe.nome)];
  if (foto && !String(foto).includes(OLD_REF)) safe.foto_url = foto;
  return safe;
}

// 20/08/2026 — handler que faltava. As 3 frentes do site (footer sitewide via
// bindNewsletterForms() em site.js, a barra escura injetada por newsletter-bar.js,
// e a página dedicada /newsletter/) sempre chamaram uma action "newsletter_subscribe"
// (ou uma rota /api/newsletter/subscribe que nunca existiu) sem NENHUM handler real
// aqui — todo cadastro sempre caía no fallback "acao_indisponivel_no_modo_emergencia".
// Armazena em config.NEWSLETTER_SUBSCRIBERS (JSON array) — sem tabela nova, sem
// migração manual, funciona imediatamente. Usa o padrão seguro (select → update-se-
// existir-senão-insert) — NUNCA .upsert(...,{onConflict:"key"}), a tabela config não
// tem essa constraint (ver bugs GEMINI_BUDGET_*/COLUNISTAS_PHOTOS, mesma sessão).
async function handleNewsletterSubscribe(res, body) {
  const email = String(body?.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(200).json({ ok: false, error: "E-mail inválido." });
  }
  const topics = Array.isArray(body?.topics) ? body.topics.filter(t => typeof t === "string").slice(0, 20) : [];
  const categoria = typeof body?.categoria === "string" ? body.categoria.slice(0, 60) : null;
  const source = typeof body?.source === "string" ? body.source.slice(0, 60) : null;

  try {
    const { data } = await supabase.from("config").select("value").eq("key", "NEWSLETTER_SUBSCRIBERS").limit(1);
    const row = data && data[0];
    let list = [];
    if (row?.value) {
      try { const parsed = JSON.parse(row.value); if (Array.isArray(parsed)) list = parsed; } catch (_) {}
    }
    const already = list.some(s => s && s.email === email);
    if (!already) {
      list.push({ email, topics, categoria, source, created_at: new Date().toISOString() });
      const value = JSON.stringify(list);
      if (row) {
        await supabase.from("config").update({ value }).eq("key", "NEWSLETTER_SUBSCRIBERS");
      } else {
        await supabase.from("config").insert({ key: "NEWSLETTER_SUBSCRIBERS", value });
      }
    }
    return res.status(200).json({ ok: true, duplicate: already });
  } catch (error) {
    return res.status(200).json({ ok: false, error: "Erro ao cadastrar. Tente novamente." });
  }
}

// Mesmo padrão de hash usado na senha mestra do admin (public/admin/index.html,
// _sha256(pass + 'ovc_salt_2026')) — reaproveitado aqui pra senha de colunista.
function hashSenhaColunista(senha) {
  return crypto.createHash("sha256").update(String(senha || "") + "ovc_salt_2026").digest("hex");
}

async function handleCreateColunista(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ error: "Nao autorizado" });
  // 31/08/2026 — BUG CORRIGIDO: este handler lia body.senha_hash, mas o único
  // caller real (criarLogin() no admin) sempre mandou body.senha em texto puro
  // — senha_hash nunca era populada, todo colunista criado por este caminho
  // ficava com senha_hash:null e nunca conseguia logar. Agora hasheia
  // server-side a partir de body.senha (aceita senha_hash direto também, pra
  // não quebrar nenhum outro caller que já mande o hash pronto).
  const senhaHash = body.senha_hash || (body.senha ? hashSenhaColunista(body.senha) : null);
  // 31/08/2026 — BUG CORRIGIDO: "telefone" NÃO existe na tabela colunistas real
  // (schema confirmado via consulta direta: id,nome,slug,bio,email,rss_url,
  // ativo,created_at,updated_at,senha_hash,session_token,last_login) — incluir
  // esse campo no payload fazia o INSERT falhar com "column ... does not exist"
  // (Postgres 42703). Removido daqui e do SELECT/resposta de handleLoginColunista.
  const payload = {
    nome: body.nome,
    email: String(body.email || "").toLowerCase().trim(),
    slug: slugify(body.slug || body.nome),
    bio: body.bio || null,
    ativo: true,
    senha_hash: senhaHash
  };
  const { error } = await supabase.from("colunistas").insert(payload);
  if (error) return res.status(400).json({ ok: false, error: error.message });
  if (body.foto_url) await savePhoto(payload.slug, body.foto_url);
  return res.status(200).json({ ok: true });
}

// 31/08/2026 — NOVO. login_colunista e list_posts_colunista: até aqui,
// public/admin/colunista/index.html (o portal de autoatendimento do
// colunista — "entra no portal, tem login e senha") chamava as duas sem
// NENHUM handler existir no backend (confirmado via grep em todo o repo) —
// a página nunca funcionou pra ninguém, mesmo já sendo linkada de dentro do
// admin. Reaproveita o mesmo mecanismo de sessão que já é validado de
// verdade em handleSubmitColunistaPost() (col.session_token === token).
async function handleLoginColunista(req, res, body) {
  const email = String(body?.email || "").toLowerCase().trim();
  const senha = String(body?.senha || "");
  if (!email || !senha) return res.status(400).json({ ok: false, error: "email e senha obrigatorios" });
  const { data: col, error } = await supabase.from("colunistas")
    .select("id,nome,slug,email,bio,ativo,senha_hash").eq("email", email).maybeSingle();
  if (error || !col) return res.status(401).json({ ok: false, error: "email ou senha invalidos" });
  if (!col.ativo) return res.status(403).json({ ok: false, error: "conta desativada" });
  if (!col.senha_hash || col.senha_hash !== hashSenhaColunista(senha)) {
    return res.status(401).json({ ok: false, error: "email ou senha invalidos" });
  }
  const token = crypto.randomBytes(24).toString("hex");
  await supabase.from("colunistas").update({ session_token: token, last_login: new Date().toISOString() }).eq("id", col.id);
  let fotoUrl = null;
  try {
    const fotos = await getColunistaPhotoMap();
    fotoUrl = fotos?.[col.slug] || null;
  } catch (_) {}
  return res.status(200).json({
    ok: true, colunista_id: col.id, token, nome: col.nome,
    bio: col.bio || "", email: col.email, foto_url: fotoUrl
  });
}

async function handleListPostsColunista(req, res) {
  const colunista_id = req.query?.colunista_id;
  const token = req.query?.token;
  if (!colunista_id || !token) return res.status(401).json({ ok: false, error: "colunista_id e token obrigatorios" });
  const { data: col, error } = await supabase.from("colunistas")
    .select("id,nome,slug,ativo,session_token").eq("id", colunista_id).maybeSingle();
  if (error || !col) return res.status(401).json({ ok: false, error: "colunista nao encontrado" });
  if (!col.ativo) return res.status(403).json({ ok: false, error: "colunista inativo" });
  if (col.session_token !== token) return res.status(401).json({ ok: false, error: "token invalido" });
  const slug = col.slug || slugify(col.nome);
  // 31/08/2026 — REMOVIDO .eq("publish_method","colunista"): a posse real de um
  // post é subcategoria_slug (o dono da coluna), não o mecanismo que o publicou.
  // Colunas geradas pelo pipeline normal (publish_method:"portal") — comum quando
  // o colunista ainda não tinha login e a equipe publicava manualmente por ele —
  // ficavam invisíveis no próprio portal do colunista com o filtro antigo, mesmo
  // já estando ao vivo no site. Ver Taísa da Fonseca: 8 de 10 colunas reais dela
  // tinham publish_method:"portal" e nunca apareciam pra ela.
  const { data: posts, error: postsErr } = await supabase.from("posts")
    .select("id,titulo,status,created_at").eq("subcategoria_slug", slug)
    .order("created_at", { ascending: false }).limit(100);
  if (postsErr) return res.status(500).json({ ok: false, error: postsErr.message });
  return res.status(200).json({ ok: true, posts: posts || [] });
}

// 07/12/2026 — Task #8 (auditoria): public/admin/colunista/index.html
// (portal de autoatendimento do colunista) hardcodeava a JWT real de
// service_role em texto puro, só pra usar sb.storage.from('posts-images')
// (upload de imagem direto do navegador pro Storage — nunca pra consultar
// tabela nenhuma, isso já vai todo via fetch()/action autenticada). Mesma
// validação de sessão de handleListPostsColunista() acima — um colunista só
// consegue a chave DEPOIS de logar de verdade com o próprio token dele.
async function handleGetColunistaUploadKey(req, res) {
  const colunista_id = req.query?.colunista_id;
  const token = req.query?.token;
  if (!colunista_id || !token) return res.status(401).json({ ok: false, error: "colunista_id e token obrigatorios" });
  const { data: col, error } = await supabase.from("colunistas")
    .select("id,ativo,session_token").eq("id", colunista_id).maybeSingle();
  if (error || !col) return res.status(401).json({ ok: false, error: "colunista nao encontrado" });
  if (!col.ativo) return res.status(403).json({ ok: false, error: "colunista inativo" });
  if (col.session_token !== token) return res.status(401).json({ ok: false, error: "token invalido" });
  return res.status(200).json({ ok: true, key: SUPABASE_KEY });
}

// 31/08/2026 — NOVO. Suporta "Devolver para revisão" e "Revisar com IA" em
// Postagens() (public/admin/index.html) — antes as duas chamavam POST
// /api/editor_ia, uma action que nunca teve handler em lugar nenhum (mesma
// causa raiz do Editor IA, ver comentário no admin) e sempre caía no
// fallback genérico com status HTTP 200 — a chamada nunca lançava erro
// visível, então "Revisar com IA" abria o modal de edição com o post
// INALTERADO marcado como `_revisado:true`, dando a falsa impressão de que a
// IA tinha revisado o texto. Reaproveita rewritePortal() (MASTER_PROMPT,
// intocado — Regra Zero-B) já usado pelo pipeline principal, mas SEM
// inserir nada no banco — só devolve titulo/corpo pro caller decidir o que
// fazer (update no post existente, não um post novo).
async function handleRevisarTextoIA(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ error: "Nao autorizado" });
  const textoLimpo = String(body.texto || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (textoLimpo.length < 200) return res.status(400).json({ ok: false, error: "Texto curto demais para revisão editorial (minimo 200 caracteres de texto puro)." });
  try {
    const result = await rewritePortal(textoLimpo, body.titulo || "", "");
    return res.status(200).json({
      ok: true,
      titulo: result.titulo,
      corpo: result.corpo,
      subtitulo: result.subtitulo || result.meta_descricao || "",
      meta_descricao: result.meta_descricao || ""
    });
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message || "Falha na revisão editorial" });
  }
}

// 17/11/2026 — Roberto: "os textos dos reels estão vindo muito ruins,
// pequenos... quero poder apertar um comando ali no editor que o sistema
// gera com base em nosso prompt uma matéria sobre o vídeo em questão. Não
// quero que o sistema trave por isso." Causa raiz real: posts de Reel
// vindos de link_manual (Bacci/Instagram/TikTok) sempre passam por
// rewriteBrasilOn()/BRASILON_KERNEL, que por desenho mantém "a MESMA
// extensão aproximada do original" — legenda de 1-2 frases (comum em
// Reel) vira matéria de 1-2 frases, por regra, não por bug.
//
// Botão separado de "Revisar com IA" (revisar_texto_ia) de propósito:
// aquele exige 200+ chars de texto puro de entrada (handleRevisarTextoIA
// acima) — exatamente o piso que os textos curtos de Reel não alcançam,
// então reaproveitar aquela action sem mudar nada faria o botão falhar
// justo nos casos que Roberto quer resolver. Esta usa a MESMA engine
// (rewritePortal(), MASTER_PROMPT intocado — Regra Zero-B) mas sem esse
// piso — o texto-fonte pode ser bem pequeno, o contexto editorial avisa a
// IA disso. Nunca grava nada no banco (igual handleRevisarTextoIA) — só
// devolve titulo/corpo pro admin revisar e salvar manualmente, então uma
// falha aqui (fonte curta demais até pra elaborar, IA fora do ar, etc.)
// nunca trava nem afeta o resto do editor — só mostra um erro no botão.
async function handleReelsGerarMateria(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ error: "Nao autorizado" });
  const textoBase = String(body.texto || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const tituloBase = String(body.titulo || "").trim();
  if (!textoBase && !tituloBase) return res.status(400).json({ ok: false, error: "Sem título nem texto pra trabalhar." });
  const context = "O texto-fonte abaixo é a legenda/descrição de um vídeo (Reel) publicado nas redes sociais — pode ser bem curto, às vezes só uma frase. Escreva uma matéria jornalística completa, no padrão normal do OVC, sobre o fato relatado nele. Nunca invente nome, data, valor ou detalhe que não esteja no texto-fonte.";
  try {
    const result = await rewritePortal(textoBase || tituloBase, tituloBase, context);
    return res.status(200).json({
      ok: true,
      titulo: result.titulo,
      corpo: result.corpo,
      meta_descricao: result.meta_descricao || ""
    });
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message || "Não foi possível gerar a matéria a partir desse texto." });
  }
}

// 07/12/2026 — Task #15 (auditoria): /api/inteligencia (vercel.json linha
// 122, dest=/api/manage?action=inteligencia) nunca teve handler EM LUGAR
// NENHUM desde que a Suite OVC Inteligência foi criada (29/05/2026, "26
// ferramentas") — mesma causa raiz já documentada acima pro Editor IA
// (/api/editor_ia) e pro "Revisar com IA". Toda chamada real caía no
// fallback genérico do dispatcher ("acao_indisponivel_no_modo_emergencia")
// e a página inteira (public/inteligencia.html + public/inteligencia/,
// via public/js/inteligencia.js + inteligencia-suite.js) sempre devolveu
// só texto canned local — os 24 botões de ferramenta (reescrever,
// resumidor, corretor, tradutor, humanizar, detector-ia,
// email-profissional, whatsapp-pro, reformular-tom, resposta-critica,
// roteiro-conversa, reclamacao, recurso-multa, carta-apresentacao,
// peticao-simples, discurso, mensagem-especial, bio-perfil, ata-reuniao,
// descricao-produto, proposta-comercial, gerador-nome, roteiro-video,
// gerador-piada) e o assistente de chat/planejamento (dia, CRM, negócio,
// documentos, radar) nunca geraram resposta real de IA.
//
// Fix: handler real, único kernel genérico (não o MASTER_PROMPT — Regra
// Zero-B intacta, zero relação), que lê a instrução certa a partir do
// `tool` recebido. `inteligencia-suite.js`'s askAi() mandava sempre
// tool:'reescrever' hardcoded (achado literal da auditoria) — trocado
// pra 'assistente-livre', a única entrada do mapa pensada pra pedido em
// linguagem livre (plano do dia, follow-up de CRM, análise de documento
// etc.), em vez de forçar todo esse conteúdo variado pela instrução de
// "reescrever um texto".
//
// Sem checkAdmin() de propósito: a página não tem autenticação real ainda
// (o formulário de login em public/inteligencia.html nunca é ligado a
// nenhum fetch — achado separado, fora do escopo deste fix, reportado a
// Roberto) e o frontend nunca manda token nenhum nesta chamada — exigir
// auth aqui quebraria a ferramenta pra todo mundo, inclusive pro próprio
// Roberto, sem mudar nada na própria página.
const INTELIGENCIA_TOOL_INSTRUCOES = {
  "reescrever": "Reescreva o texto abaixo com outras palavras, mantendo o sentido original.",
  "resumidor": "Resuma o texto abaixo de forma clara e objetiva.",
  "corretor": "Corrija a ortografia e a gramática do texto abaixo, mantendo o estilo e o sentido original.",
  "tradutor": "Traduza o texto abaixo (para o idioma indicado nas preferências, ou para inglês se nenhum for indicado).",
  "humanizar": "Reescreva o texto abaixo de forma mais humana e natural, removendo qualquer tom robótico ou genérico de IA.",
  "detector-ia": "Analise se o texto abaixo parece ter sido escrito por uma IA generativa. Explique objetivamente os sinais encontrados (ou a ausência deles).",
  "email-profissional": "Transforme o texto abaixo em um e-mail profissional, bem estruturado, com saudação e assinatura.",
  "whatsapp-pro": "Transforme o texto abaixo em uma mensagem profissional para WhatsApp — direta, cordial, sem enrolação.",
  "reformular-tom": "Reformule o tom do texto abaixo conforme indicado nas preferências (ex: mais formal, mais informal, mais assertivo).",
  "resposta-critica": "Elabore uma resposta profissional e equilibrada à crítica descrita no texto abaixo.",
  "roteiro-conversa": "Crie um roteiro de conversa/atendimento a partir do contexto abaixo.",
  "reclamacao": "Redija uma reclamação formal a partir do contexto abaixo.",
  "recurso-multa": "Redija um recurso de multa a partir do contexto abaixo.",
  "carta-apresentacao": "Redija uma carta de apresentação profissional a partir do contexto abaixo.",
  "peticao-simples": "Redija uma petição simples a partir do contexto abaixo.",
  "discurso": "Redija um discurso a partir do contexto abaixo.",
  "mensagem-especial": "Redija uma mensagem especial (aniversário, agradecimento, felicitação etc.) a partir do contexto abaixo.",
  "bio-perfil": "Redija uma bio de perfil a partir do contexto abaixo.",
  "ata-reuniao": "Redija uma ata de reunião a partir do contexto abaixo.",
  "descricao-produto": "Redija uma descrição de produto, persuasiva e clara, a partir do contexto abaixo.",
  "proposta-comercial": "Redija uma proposta comercial a partir do contexto abaixo.",
  "gerador-nome": "Gere boas sugestões de nome a partir do contexto abaixo.",
  "roteiro-video": "Redija um roteiro de vídeo a partir do contexto abaixo.",
  "gerador-piada": "Crie uma piada curta e bem-humorada a partir do contexto abaixo.",
  "assistente-livre": "Responda de forma útil, prática e direta ao pedido abaixo — se for planejamento do dia, follow-up de CRM, análise de documento ou oportunidade de negócio, entregue algo pronto para uso imediato, sem rodeios."
};
async function handleInteligencia(req, res, body) {
  const tool = String(body?.tool || "").trim();
  const text = String(body?.text || "").trim();
  const options = body?.options && typeof body.options === "object" ? body.options : {};
  if (!text) return res.status(200).json({ ok: false, error: "Texto vazio." });
  const instrucao = INTELIGENCIA_TOOL_INSTRUCOES[tool] || INTELIGENCIA_TOOL_INSTRUCOES["assistente-livre"];
  const prefsTxt = Object.keys(options).length
    ? "\n\n(Preferências informadas: " + Object.entries(options).map(([k, v]) => `${k}=${v}`).join(", ") + ")"
    : "";
  const kernel = `Você é um assistente de redação do portal O Valor Capital, sempre em português do Brasil. ${instrucao} Responda só com o resultado final — sem comentar o que vai fazer, sem aspas envolvendo o texto todo, sem markdown.`;
  try {
    const raw = await callIA(kernel, text + prefsTxt, 1536);
    const resultado = String(raw || "").trim();
    if (!resultado) throw new Error("Resposta vazia");
    return res.status(200).json({ ok: true, result: resultado });
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message || "Falha ao gerar resposta." });
  }
}

// 31/08/2026 — NOVO. Espelha COLUNISTAS_COM_IA/COLUNISTAS_PERFIS do admin
// (public/admin/index.html) — só os 5 colunistas com IA habilitada (tag/bio
// copiados de lá, mantidos em sincronia manualmente já que o admin não
// consegue importar este arquivo do backend). Suporta "Editor de Colunas".
const COLUNA_PERSONAS = {
  "roberto-terrasan": { nome: "Roberto Terrasan", tag: "Fundador & Editor", bio: "Visceral, feroz, incorruptível. Patriota, família, conservador, direita." },
  "beta-ferreira":    { nome: "Beta Ferreira",     tag: "Colunista Internacional", bio: "Intelectual, elegante, provocativa. Nível dos maiores jornais globais." },
  "adriana-ferreira": { nome: "Adriana Ferreira",  tag: "Colunista Investigativa", bio: "Intelectual, elegante, investigativa. Conservadora de alto nível." },
  "michele-froiz":    { nome: "Michele Froiz",     tag: "Colunista Comportamento", bio: "Leve, sutil, fala a língua da galera sem perder substância." },
  "coluna-ovc":       { nome: "Coluna OVC",        tag: "Voz Institucional", bio: "Padrão editorial OVC estilo coluna. Conservador, analítico, factual." }
};

// ══════════════════════════════════════════════════════════════════════
// ESTRUTURA PADRÃO DE COLUNISTAS — 27/11/2026, REGRA INVIOLÁVEL (Roberto).
// Toda coluna, sem exceção, publicada por qualquer caminho (manual/
// emergência via admin_colunista_post, gerada por IA via gerar_coluna,
// submissão do próprio colunista via submit_colunista_post, OU criação/
// edição direta no admin via saveEdit()), SEMPRE leva "COLUNA <Nome
// completo>" + @handle do colunista + data por extenso (cada um em linha
// própria), e no fim o aviso jurídico de que a opinião do colunista não
// reflete necessariamente a do veículo. Nunca mais manual/opcional — é
// aplicado automaticamente em toda publicação, não importa a porta de
// entrada.
//
// 02/12/2026 — Roberto, ordem explícita e repetida: "isso precisa ser
// travado e padrao, nao importa a porta de entrada do conteudo, se for
// colunista, precisa ter o padrao intocavel". wrapColunaConteudo() só
// protege quem já passa por ela (os 3 chamadores de sempre); a falha real
// reportada foi saveEdit() (public/admin/index.html), que grava direto no
// Supabase do navegador sem nunca chamar nada daqui. Fix de verdade:
// aplicarPadraoColunaSeAplicavel() — idempotente (sempre remove qualquer
// cabeçalho/rodapé de coluna já presente, formato antigo OU novo, antes de
// reaplicar), exposta via nova action `aplicar_padrao_coluna` (ver
// handleAplicarPadraoColuna), chamada por saveEdit() antes de gravar, e
// também protegendo editar_aprovar (hoje orfã no frontend, mas defendida do
// mesmo jeito caso algum dia volte a ser usada).
const COLUNISTA_LABEL = {
  "roberto-terrasan":       "COLUNA DO TERRASAN",
  "beta-ferreira":          "COLUNA DA BETA FERREIRA",
  "adriana-ferreira":       "COLUNA DA ADRIANA FERREIRA",
  "michele-froiz":          "COLUNA DA MICHELE FROIZ",
  "flavio-breghiroli":      "COLUNA DO FLÁVIO BREGHIROLI",
  "aline-penedo-garcia":    "COLUNA DA ALINE PENEDO GARCIA",
  "taisa-da-fonseca":       "COLUNA DA TAÍSA DA FONSECA",
  "prof-marcos-pizzolatto": "COLUNA DO PROF. MARCOS PIZZOLATTO",
  "simone-benvindo":        "COLUNA DA SIMONE BENVINDO",
  "juliana-simas":          "COLUNA DA JULIANA SIMAS",
  "coluna-ovc":             "COLUNA OVC"
};
// Nome completo (sem "COLUNA DO/DA"), usado no cabeçalho oficial atual
// ("COLUNA <Nome>", formato pedido por Roberto em 02/12/2026) — mantido
// alinhado por olho com COLUNISTA_LABEL acima.
const COLUNISTA_NOME_COMPLETO = {
  "roberto-terrasan":       "Roberto Terrasan",
  "beta-ferreira":          "Beta Ferreira",
  "adriana-ferreira":       "Adriana Ferreira",
  "michele-froiz":          "Michele Froiz",
  "flavio-breghiroli":      "Flávio Breghiroli",
  "aline-penedo-garcia":    "Aline Penedo Garcia",
  "taisa-da-fonseca":       "Taísa da Fonseca",
  "prof-marcos-pizzolatto": "Prof. Marcos Pizzolatto",
  "simone-benvindo":        "Simone Benvindo",
  "juliana-simas":          "Juliana Simas",
  "coluna-ovc":             "Redação OVC"
};
// Mesmos handles de core/instagram.js (COLUNISTA_INSTAGRAM) — duplicado
// aqui de propósito, sem import cruzado, mesmo padrão já usado no projeto
// pra evitar qualquer risco de import estático de módulo pesado.
const COLUNISTA_INSTAGRAM_HANDLE = {
  "roberto-terrasan":    "oterrasan",
  "beta-ferreira":       "souabetaferreira",
  "adriana-ferreira":    "adriana.ferreirasp",
  "michele-froiz":       "amichelefroes",
  "flavio-breghiroli":   "com.flavio.breghiroli.garcia",
  "aline-penedo-garcia": "alinepenedogarcia",
  "taisa-da-fonseca":    "taisadafonseca",
  "simone-benvindo":     "simonebenvindo",
  "juliana-simas":       "soujulianasimas"
};
// 15/12/2026 — retrato circular + nome/cargo na própria arte do Feed (Canva
// de referência: "Roberto Terrasan, Fundador OVC" / "Aline Penedo, colunista
// OVC" / "Taisa da Fonseca, colunista OVC"). Cargo default "colunista OVC",
// só Roberto (dono/fundador) tem texto próprio.
const COLUNISTA_CARGO = { "roberto-terrasan": "Fundador OVC" };

// Resolve {nome, cargo, fotoUrl} pra desenhar o retrato+assinatura no Feed —
// null quando não é post de colunista OU quando não há foto cadastrada
// (institucional continua sem nenhum bloco, de propósito).
async function resolveColunistaFeedSignature(post) {
  const slug = String(post?.subcategoria_slug || "").toLowerCase();
  if (!ALLOWED_COLUNISTAS_SLUGS.includes(slug)) return null;
  const nome = COLUNISTA_NOME_COMPLETO[slug];
  if (!nome) return null;
  const photoMap = await getColunistaPhotoMap();
  const fotoUrl = photoMap?.[slug] || null;
  if (!fotoUrl) return null;
  return { nome, cargo: COLUNISTA_CARGO[slug] || "colunista OVC", fotoUrl };
}
// 02/12/2026 — BUG REAL (print real de Roberto: coluna da Taísa da Fonseca
// saiu publicada com o corpo inteiro num único bloco de texto corrido, sem
// nenhum parágrafo real). wrapColunaConteudo() sempre recebeu o `conteudo`
// cru e só envolveu cabeçalho/rodapé com <p> de verdade — o corpo em si
// nunca passava por nenhuma normalização. Isso quebra sempre que alguém
// (colunista via handleSubmitColunistaPost, ou Roberto via upload manual de
// emergência em handleAdminColunistaPost) cola texto de um documento/
// WhatsApp num textarea simples: o texto vem só com quebras de linha
// (\n\n entre parágrafos), que HTML ignora visualmente — só <p>/<br>
// quebram linha de verdade. Fix: normaliza o corpo ANTES de envolver — se
// já tiver alguma tag de bloco real (<p>/<div>/<br>/<li>/<h1-6>), assume
// que já veio formatado (ex: rewriteColuna(), a geração por IA, já devolve
// HTML com <p>) e não mexe; senão, trata como texto puro e quebra em
// parágrafos reais nas linhas em branco, preservando quebra simples dentro
// do mesmo parágrafo como espaço.
function normalizarParagrafosTextoPuro(texto) {
  const t = String(texto || "").trim();
  if (!t) return "";
  if (/<(p|div|br|li|h[1-6])\b/i.test(t)) return t;
  return t.split(/\n\s*\n+/)
    .map(bloco => bloco.replace(/\n+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map(bloco => `<p>${bloco}</p>`)
    .join("");
}
// Remove, de forma estrutural (nunca por string exata — sobrevive a
// qualquer ajuste futuro de texto do cabeçalho/rodapé), qualquer cabeçalho/
// rodapé de coluna já presente no conteúdo — formato antigo ("COLUNA DO X
// · data" numa linha + "@handle · @ovalorcapital" noutra) OU o novo
// ("COLUNA <Nome>" / "@handle" / "data", cada um em <p> próprio). Garante
// que aplicarPadraoColunaSeAplicavel() seja idempotente: reeditar uma
// coluna já formatada nunca duplica cabeçalho/rodapé.
function removerCabecalhoRodapeColunaAntigo(conteudo) {
  let t = String(conteudo || "").trim();
  const headerBlockRe = /^<p[^>]*>([\s\S]*?)<\/p>\s*/i;
  for (let i = 0; i < 4; i++) {
    const m = t.match(headerBlockRe);
    if (!m) break;
    const inner = m[1].replace(/<[^>]+>/g, "").trim();
    const pareceTitulo = /\bCOLUNA\b/i.test(inner);
    const pareceLinhaDeHandle = /^@[\w.]+(\s*·\s*@[\w.]+)?$/.test(inner);
    const pareceLinhaDeData = /^\d{1,2}\s+de\s+\p{L}+\s+de\s+\d{4}$/iu.test(inner);
    if (!pareceTitulo && !pareceLinhaDeHandle && !pareceLinhaDeData) break;
    t = t.slice(m[0].length);
  }
  const footerBlockRe = /<p[^>]*>(?:(?!<\/p>)[\s\S])*?opini[ãa]o dos colunistas(?:(?!<\/p>)[\s\S])*?<\/p>\s*$/i;
  while (footerBlockRe.test(t)) t = t.replace(footerBlockRe, "").trimEnd();
  return t.trim();
}
// 27/12/2026 — Roberto: "TODA PUBLICACAO DEVE TER FRASE FIXADA! E SE O
// COLUNISTA NAO COLOCOU, O SISTEMA DEVE COLOCAR... ISSO DEVE SER
// AUTOMATICO." Gera um resumo editorial (120-160 chars, Regra #1) a partir
// do PRÓPRIO texto real da coluna — nunca inventa fato, só extrai e corta
// com cuidado (nunca no meio de uma palavra, de preferência numa fronteira
// de frase). Chamada sempre com o corpo CRU, antes de wrapColunaConteudo()
// adicionar o cabeçalho "COLUNA Nome/@handle/data" — por isso nunca produz
// a contaminação do bug original (ver api/article.js, 27/12/2026).
function gerarResumoAutomatico(corpoHtml) {
  const texto = String(corpoHtml || "")
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|blockquote)>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!texto) return "";
  if (texto.length <= 160) return texto;
  const janela = texto.slice(0, 161);
  const fimFrase = Math.max(janela.lastIndexOf(". "), janela.lastIndexOf("! "), janela.lastIndexOf("? "));
  if (fimFrase >= 100) return janela.slice(0, fimFrase + 1).trim();
  const corteEspaco = janela.slice(0, 157).lastIndexOf(" ");
  return ((corteEspaco > 60 ? janela.slice(0, corteEspaco) : janela.slice(0, 157)).trim() + "…");
}
function wrapColunaConteudo(conteudo, slug) {
  const nome = COLUNISTA_NOME_COMPLETO[slug] || COLUNISTA_LABEL[slug] || "Redação OVC";
  const dataExtenso = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "long", year: "numeric" });
  const handle = COLUNISTA_INSTAGRAM_HANDLE[slug];
  const linhaHandle = `<p>@${handle || "ovalorcapital"}</p>`;
  const cabecalho = `<p><strong>COLUNA ${nome}</strong></p>${linhaHandle}<p>${dataExtenso}</p>`;
  const rodape = `<p><em>A opinião dos colunistas não reflete necessariamente a opinião do portal O Valor Capital e do Grupo Terrasan.</em></p>`;
  return cabecalho + normalizarParagrafosTextoPuro(conteudo) + rodape;
}
// Ponto único de enforcement, chamado em TODO caminho que grava
// posts.conteudo de um post de colunista — "intocável", não importa a
// porta de entrada (ver handleAplicarPadraoColuna, usado por saveEdit() no
// admin). Slug fora de ALLOWED_COLUNISTAS_SLUGS = no-op (devolve o
// conteúdo intocado — nunca força formato de coluna numa matéria comum).
function aplicarPadraoColunaSeAplicavel(conteudo, subcategoriaSlug) {
  const slug = String(subcategoriaSlug || "").toLowerCase();
  if (!ALLOWED_COLUNISTAS_SLUGS.includes(slug)) return conteudo;
  return wrapColunaConteudo(removerCabecalhoRodapeColunaAntigo(conteudo), slug);
}
// Action nova (02/12/2026) — saveEdit() no admin grava DIRETO no Supabase
// do navegador, sem passar por nenhum handler daqui; esta é a ponte que dá
// a ele (e a qualquer chamador futuro) o enforcement oficial antes de
// salvar. Só transforma texto, nunca toca no banco; autenticada como
// qualquer outra ação de escrita do admin.
async function handleAplicarPadraoColuna(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const conteudo = String(body?.conteudo || "");
  return res.status(200).json({ ok: true, conteudo: aplicarPadraoColunaSeAplicavel(conteudo, body?.subcategoria_slug) });
}
// 27/12/2026 — Roberto: "e se tiver erro, o sistema deve arrumar". Corrige em
// lote todo post de colunista (publicado ou pendente) sem frase fixada
// própria, ou com uma contaminada pelo bug original (começando com "COLUNA "
// — sinal de que algum caminho antigo gravou o cabeçalho junto). Filtra em
// JS (não via `.or("comentario_fixado.eq.")` do PostgREST — achado real:
// esse filtro NÃO casa valor vazio de forma confiável, 1ª rodada corrigiu
// 22 posts mas deixou passar pelo menos 1 que seguia com
// comentario_fixado="" na hora). Remove primeiro o cabeçalho/rodapé de
// coluna já gravado (removerCabecalhoRodapeColunaAntigo) antes de gerar o
// resumo, pra nunca repetir a contaminação. Nunca toca em
// conteudo/status/approved — só o campo comentario_fixado.
//
// 27/12/2026 (2ª correção, mesmo dia) — achado real nº 2: o post da Simone
// Benvindo (o reportado originalmente) tinha publish_method="portal", não
// "colunista" — foi publicado por um caminho diferente do
// handleSubmitColunistaPost/handleAdminColunistaPost, mas é visivelmente
// uma coluna (subcategoria_slug="simone-benvindo", conteúdo com o
// cabeçalho "COLUNA..."). Filtrar só por publish_method deixa escapar
// esses casos. Agora busca por publish_method='colunista' OU
// subcategoria_slug em ALLOWED_COLUNISTAS_SLUGS (o sinal real de "isto é
// uma coluna", usado em todo o resto do sistema) — 2 queries separadas,
// mescladas e sem duplicata, em vez de 1 só com `.or()`+`.in()` combinado
// (sintaxe de filtro combinado do PostgREST é frágil, ver achado nº 1).
async function handleCorrigirComentarioFixadoColunas(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const cols = "id,conteudo,comentario_fixado";
  const [porMetodo, porSlug] = await Promise.all([
    supabase.from("posts").select(cols).eq("publish_method", "colunista").limit(500),
    supabase.from("posts").select(cols).in("subcategoria_slug", ALLOWED_COLUNISTAS_SLUGS).limit(500),
  ]);
  if (porMetodo.error) return res.status(500).json({ ok: false, error: porMetodo.error.message });
  if (porSlug.error) return res.status(500).json({ ok: false, error: porSlug.error.message });
  const vistos = new Set();
  const todos = [];
  for (const post of [...(porMetodo.data || []), ...(porSlug.data || [])]) {
    if (vistos.has(post.id)) continue;
    vistos.add(post.id);
    todos.push(post);
  }
  const candidatos = todos.filter(post => {
    const cf = String(post.comentario_fixado || "").trim();
    return !cf || /^COLUNA\b/i.test(cf);
  });
  let corrigidos = 0;
  const falhas = [];
  for (const post of candidatos) {
    const limpo = removerCabecalhoRodapeColunaAntigo(post.conteudo);
    const resumo = gerarResumoAutomatico(limpo);
    if (!resumo) { falhas.push(post.id); continue; }
    const { error: upErr } = await supabase.from("posts")
      .update({ comentario_fixado: resumo, updated_at: new Date().toISOString() })
      .eq("id", post.id);
    if (upErr) { falhas.push(post.id); continue; }
    corrigidos++;
  }
  return res.status(200).json({ ok: true, total_colunas: todos.length, candidatos: candidatos.length, corrigidos, falhas: falhas.length, falha_ids: falhas });
}
// 06/12/2026 — correção em lote dos posts pendentes de colunista: nenhuma
// action existente atualiza só o `conteudo` sem também forçar status=
// publicado (editar_aprovar sempre publica). Essa aqui nunca toca em
// status/approved/published_at — só o texto, mantendo o post exatamente no
// estágio em que já estava (pendente ou publicado). Reaproveitável pra
// qualquer correção de conteúdo futura que não deva mudar o estágio do post.
async function handleEditarConteudo(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const id = String(body?.id || "");
  if (!id || typeof body?.conteudo !== "string") return res.status(400).json({ ok: false, error: "missing_params" });
  const { error } = await supabase.from("posts").update({ conteudo: body.conteudo, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return res.status(500).json({ ok: false, error: error.message });
  return res.status(200).json({ ok: true, id });
}

// 30/12/2026 — simétrica a handleEditarConteudo, mas pra imagem: publicar
// uma coluna SEM imagem faz _autoPublicarColunaNoInstagramSeAplicavel
// pular o Instagram sozinho (exige post.imagem público — ver comentário
// ali). Usado de propósito pra separar "publicar no portal" de "publicar
// no Instagram" quando Roberto quer validar a arte antes (coluna de
// estreia de um colunista, por ex.) — publica sem imagem, confirma o
// texto, só então seta a foto aqui, e o Instagram é disparado manualmente
// depois (ig_priority_enqueue+publish), nunca na mesma chamada.
async function handleSetPostImagem(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const id = String(body?.id || "");
  const imagem = String(body?.imagem || "").trim();
  if (!id || !/^https?:\/\//i.test(imagem)) return res.status(400).json({ ok: false, error: "id_e_imagem_publica_obrigatorios" });
  const { error } = await supabase.from("posts").update({ imagem, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return res.status(500).json({ ok: false, error: error.message });
  return res.status(200).json({ ok: true, id, imagem });
}
// 06/12/2026 — simétrica a handleEditarConteudo: ler 1 post por id, com
// autenticação de admin (não precisa de sessão/token de colunista como
// list_posts_colunista). Usada pra correções em lote fora do fluxo normal
// de edição no admin (ex: corrigir conteúdo de posts pendentes achados por
// diagnóstico, sem ter a senha de nenhum colunista em mãos).
async function handleGetPost(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const id = String(body?.id || req.query?.id || "");
  if (!id) return res.status(400).json({ ok: false, error: "missing_params" });
  const { data, error } = await supabase.from("posts").select("id,titulo,conteudo,subcategoria_slug,status,imagem,comentario_fixado,metrics,publish_method,ig_id,ig_account_id").eq("id", id).maybeSingle();
  if (error) return res.status(500).json({ ok: false, error: error.message });
  if (!data) return res.status(404).json({ ok: false, error: "not_found" });
  return res.status(200).json({ ok: true, post: data });
}

// 25/12/2026 — 🔴 erro real meu, corrigido: as 10 colunas aprovadas em
// lote (aprovar_lote) tinham sido GERADAS pelo motor ANTIGO de
// autoColunaDiaria() (antes do fix do mesmo dia), com imagem:null
// hardcoded — aprovar_lote só muda status/approved/published_at, nunca
// tocou no campo imagem, então foram ao ar sem foto real (o frontend caiu
// no logo genérico). Roberto: "REMOVA E DESPULIQUE TUDO QUE VOCE
// PUBLICOU DESSAS COLUNAS COM ESSA IMAGEM RIDICULA" — já despublicado
// (rejeitar_lote). Esta ação reprocessa de verdade, usando a MESMA lógica
// que o motor corrigido usa pra coluna NOVA: busca a matéria-fonte real
// via metrics.coluna_fonte_post_id, pega a imagem dela, reprocessa via
// processAndSaveImage — NUNCA muda status (continua como estava; revisar
// visualmente a URL devolvida antes de reaprovar via aprovar_lote).
async function handleReprocessarImagemColuna(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const ids = Array.isArray(body?.ids) ? body.ids : (body?.id ? [body.id] : []);
  if (!ids.length) return res.status(400).json({ ok: false, error: "missing_params" });
  const resultados = [];
  for (const id of ids) {
    try {
      const { data: post, error: errPost } = await supabase.from("posts")
        .select("id,titulo,publish_method,metrics").eq("id", id).maybeSingle();
      if (errPost || !post) { resultados.push({ id, ok: false, error: "post_not_found" }); continue; }
      if (post.publish_method !== "colunista") { resultados.push({ id, ok: false, error: "nao_e_coluna" }); continue; }
      const metrics = typeof post.metrics === "string" ? JSON.parse(post.metrics || "{}") : (post.metrics || {});
      const fonteId = metrics?.coluna_fonte_post_id;
      if (!fonteId) { resultados.push({ id, ok: false, error: "sem_coluna_fonte_post_id" }); continue; }
      const { data: fonte, error: errFonte } = await supabase.from("posts")
        .select("id,imagem").eq("id", fonteId).maybeSingle();
      if (errFonte || !fonte?.imagem) { resultados.push({ id, ok: false, error: "fonte_sem_imagem" }); continue; }
      const hash = crypto.createHash("md5").update(id + "_coluna_reproc").digest("hex").slice(0, 12);
      let imagemFinal = null;
      try {
        imagemFinal = await processAndSaveImage(fonte.imagem, hash, Date.now(), {}) || fonte.imagem;
      } catch (_) {
        imagemFinal = fonte.imagem;
      }
      const { error: errUpdate } = await supabase.from("posts").update({ imagem: imagemFinal, updated_at: new Date().toISOString() }).eq("id", id);
      if (errUpdate) { resultados.push({ id, ok: false, error: errUpdate.message }); continue; }
      resultados.push({ id, ok: true, titulo: post.titulo, imagem: imagemFinal });
    } catch (e) {
      resultados.push({ id, ok: false, error: e?.message || String(e) });
    }
  }
  return res.status(200).json({ ok: true, resultados });
}

// 31/08/2026 — NOVO. "Editor de Colunas" (aba EditorColunas do admin) chamava
// esta action sem NENHUM handler existir (grep confirmado) — sempre caía no
// fallback genérico. Gera via rewriteColuna() (core/ai_portal.js — kernel
// próprio, MASTER_PROMPT intocado, Regra Zero-B) e já salva como pendente
// (mesmo modelo de status/approved de handleAdminColunistaPost), pra bater
// com o que o frontend já espera de volta (id/preview/chars).
async function handleGerarColuna(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ error: "Nao autorizado" });
  const slug = slugify(body.colunista_nome || "");
  const persona = COLUNA_PERSONAS[slug];
  if (!persona) return res.status(400).json({ ok: false, error: "Colunista não habilitado para geração por IA." });
  const tema = String(body.tema || "").trim();
  if (!tema) return res.status(400).json({ ok: false, error: "Informe o tema da coluna." });
  try {
    const { titulo, corpo } = await rewriteColuna(persona.nome, persona.tag, persona.bio, tema, body.referencias || "", body.contexto || "");
    const hash = crypto.createHash("md5").update(slug + "_" + tema.slice(0, 100) + "_" + Date.now()).digest("hex");
    const post = {
      titulo, conteudo: wrapColunaConteudo(corpo, slug),
      comentario_fixado: gerarResumoAutomatico(corpo),
      imagem: null, hash,
      status: "pendente", approved: false,
      publish_method: "colunista",
      published_at: null,
      user_tags: JSON.stringify(["colunistas"]),
      subcategoria: persona.nome, subcategoria_slug: slug,
      collaborators: "[]", metrics: {},
      priority: 1, retry_count: 0, max_retries: 3
    };
    const { data: saved, error } = await supabase.from("posts").insert(post).select("id").maybeSingle();
    if (error) return res.status(500).json({ ok: false, error: error.message });
    const plain = corpo.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return res.status(200).json({
      ok: true, id: saved?.id, colunista: persona.nome, titulo,
      categoria: "colunistas", chars: plain.length,
      preview: plain.slice(0, 300) + (plain.length > 300 ? "…" : "")
    });
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message || "Falha ao gerar coluna" });
  }
}

async function handleUpdateColunistaPhoto(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ error: "Nao autorizado" });
  const slug = slugify(body.slug || body.nome || "");
  const foto = String(body.foto_url || "").trim();
  if (!slug || !foto) return res.status(400).json({ error: "slug/nome e foto_url obrigatorios" });
  await savePhoto(slug, foto);
  return res.status(200).json({ ok: true, slug, foto_url: foto });
}

// 28/12/2026 — Roberto mandou a foto real da Simone e da Juliana direto no
// chat (arquivo local, não URL pública) depois que fetch_ig_profile_photo
// foi bloqueado pela permissão da Meta (ver comentário ali). Faltava um
// jeito de subir bytes de imagem direto pro Storage dos colunistas sem
// depender de uma URL de origem já pública (processAndSaveImage exige
// isso) — ação reutilizável, não pontual: serve pra qualquer upload
// futuro de foto de colunista direto por aqui.
const COLUNISTA_PHOTO_MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
async function handleUploadColunistaPhotoB64(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const slug = slugify(body?.slug || body?.nome || "");
  const dataB64 = String(body?.data_base64 || "");
  const ext = String(body?.ext || "jpg").toLowerCase().replace(/[^a-z]/g, "");
  if (!slug || !dataB64) return res.status(400).json({ ok: false, error: "slug_e_data_base64_obrigatorios" });
  const mime = COLUNISTA_PHOTO_MIME[ext] || "image/jpeg";
  try {
    const buffer = Buffer.from(dataB64, "base64");
    const path = `colunistas/${slug}.${ext}`;
    const { error: upErr } = await supabase.storage.from("posts-images").upload(path, buffer, { contentType: mime, upsert: true });
    if (upErr) return res.status(500).json({ ok: false, error: upErr.message });
    const fotoUrl = `${SUPABASE_URL}/storage/v1/object/public/posts-images/${path}`;
    await savePhoto(slug, fotoUrl);
    return res.status(200).json({ ok: true, slug, foto_url: fotoUrl });
  } catch (e) {
    return res.status(500).json({ ok: false, error: redactSecrets(e?.message || String(e)) });
  }
}

// 28/12/2026 — Roberto, furioso: template oficial de colunista (retrato
// circular + nome/cargo) não saiu na publicação da Simone no Feed. Causa
// raiz real: resolveColunistaFeedSignature() exige foto cadastrada em
// COLUNISTAS_PHOTOS/storage (ver comentário ali — "institucional continua
// sem nenhum bloco, de propósito") e Simone (e Juliana) nunca tiveram foto
// cadastrada (confirmado via list_colunistas: foto_url null pras 2, vs as
// outras 8 com .webp no storage). Não é bug da feature de auto-publish —
// é dado faltante. Esta action busca a foto de perfil PÚBLICA e REAL do
// Instagram do colunista (nunca inventa/chuta imagem) via Business
// Discovery da Graph API, usando o token de qualquer conta ativa já
// conectada — e já salva em COLUNISTAS_PHOTOS quando `slug` é passado.
// BASE da Graph API duplicada aqui de propósito (mesmo valor de
// core/instagram.js) — ver nota na linha ~27: nunca importar aquele
// módulo aqui (import cruzado pesado).
async function handleFetchIgProfilePhoto(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const username = String(body?.username || req.query?.username || "").trim().replace(/^@/, "");
  if (!username) return res.status(400).json({ ok: false, error: "missing_username" });
  const { data: accounts, error: accErr } = await supabase
    .from("ig_accounts").select("ig_user_id,token").eq("active", true)
    .not("token", "is", null).not("ig_user_id", "is", null).limit(1);
  if (accErr) return res.status(500).json({ ok: false, error: accErr.message });
  const viewer = accounts?.[0];
  if (!viewer) return res.status(404).json({ ok: false, error: "nenhuma_conta_ig_ativa" });
  try {
    const fields = `business_discovery.username(${encodeURIComponent(username)}){profile_picture_url,username}`;
    const url = `https://graph.facebook.com/v25.0/${viewer.ig_user_id}?fields=${fields}&access_token=${encodeURIComponent(viewer.token)}`;
    const resp = await fetch(url);
    const json = await resp.json();
    const fotoUrl = json?.business_discovery?.profile_picture_url || null;
    if (!resp.ok || !fotoUrl) {
      return res.status(502).json({ ok: false, error: redactSecrets(JSON.stringify(json?.error || json || {})) });
    }
    const slug = slugify(body?.slug || body?.nome || "");
    if (slug) await savePhoto(slug, fotoUrl);
    return res.status(200).json({ ok: true, username, foto_url: fotoUrl, slug: slug || null, salvo: !!slug });
  } catch (e) {
    return res.status(500).json({ ok: false, error: redactSecrets(e?.message || String(e)) });
  }
}

async function savePhoto(slug, foto) {
  const current = await getColunistaPhotoMap();
  current[slug] = foto;
  const value = JSON.stringify(current);
  // 20/08/2026 — .upsert(...,{onConflict:"key"}) FALHA nesta tabela (config
  // não tem constraint unique na coluna key — causa raiz real confirmada em
  // 13/08/2026 pro card Internacional: "there is no unique or exclusion
  // constraint matching the ON CONFLICT specification"). Com `if (error)
  // throw error;`, isso derrubava toda tentativa de salvar foto de colunista.
  // Fix: mesmo padrão já corrigido e comprovado em _salvarPesquisa() —
  // checagem via .limit(1) (nunca ambígua) e update-se-existir-senão-insert.
  const { data: existing } = await supabase.from("config").select("key").eq("key", "COLUNISTAS_PHOTOS").limit(1);
  if (existing && existing.length) {
    const { error } = await supabase.from("config").update({ value }).eq("key", "COLUNISTAS_PHOTOS");
    if (error) throw error;
  } else {
    const { error } = await supabase.from("config").insert({ key: "COLUNISTAS_PHOTOS", value });
    if (error) throw error;
  }
}

async function handleToggleColunista(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ error: "Nao autorizado" });
  const { id, ativo } = body;
  const { error } = await supabase.from("colunistas").update({ ativo: !ativo }).eq("id", id);
  if (error) return res.status(400).json({ ok: false, error: error.message });
  return res.status(200).json({ ok: true });
}

async function handleDeleteColunista(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ error: "Nao autorizado" });
  const { error } = await supabase.from("colunistas").delete().eq("id", body.id);
  if (error) return res.status(400).json({ ok: false, error: error.message });
  return res.status(200).json({ ok: true });
}

async function handleSubmitColunistaPost(req, res, body) {
  const { colunista_id, token, titulo, conteudo, imagem } = body || {};
  if (!colunista_id || !token) return res.status(401).json({ ok: false, error: "colunista_id e token obrigatorios" });
  if (!titulo || !conteudo) return res.status(400).json({ ok: false, error: "titulo e conteudo obrigatorios" });

  // Validate token against colunistas table
  const { data: col, error: colErr } = await supabase
    .from("colunistas")
    .select("id,nome,slug,ativo,session_token")
    .eq("id", colunista_id)
    .maybeSingle();

  if (colErr || !col) return res.status(401).json({ ok: false, error: "colunista nao encontrado" });
  if (!col.ativo) return res.status(403).json({ ok: false, error: "colunista inativo" });
  if (col.session_token !== token) return res.status(401).json({ ok: false, error: "token invalido" });

  const slug = col.slug || slugify(col.nome);
  const tituloClean = String(titulo).trim();
  const hash = crypto.createHash("md5").update(tituloClean + "_colunista_" + colunista_id).digest("hex");

  const conteudoCru = String(conteudo).trim();
  const post = {
    titulo: tituloClean,
    conteudo: wrapColunaConteudo(conteudoCru, slug),
    comentario_fixado: gerarResumoAutomatico(conteudoCru),
    imagem: imagem || null,
    hash,
    status: "pendente",
    approved: false,
    publish_method: "colunista",
    user_tags: JSON.stringify(["colunistas"]),
    subcategoria: col.nome,
    subcategoria_slug: slug,
    published_at: null,
    metrics: JSON.stringify({ meta_title: tituloClean.slice(0, 55), meta_descricao: gerarResumoAutomatico(conteudoCru) })
  };

  const { data: saved, error: saveErr } = await supabase.from("posts").insert(post).select("id").maybeSingle();
  if (saveErr) return res.status(500).json({ ok: false, error: saveErr.message });
  return res.status(200).json({ ok: true, id: saved?.id });
}

async function handleAdminColunistaPost(req, res, body) {
  if (!checkAdmin(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  // comentario_fixado — 08/08/2026: opcional. Colunas costumam vir com uma "frase fixada"
  // (pull-quote/resumo editorial) que corresponde exatamente à coluna comentario_fixado
  // (= meta_descricao, ver seção 4 do CLAUDE.md). Antes este handler simplesmente ignorava
  // qualquer coisa nesse sentido — toda coluna saía sem meta description própria, violando
  // a Regra #1 (SEO 100% completo em toda página). Aceita agora e grava só se vier.
  const { nome_colunista, titulo, conteudo, imagem, comentario_fixado } = body || {};
  if (!nome_colunista || !titulo || !conteudo) return res.status(400).json({ ok: false, error: "nome_colunista, titulo e conteudo obrigatorios" });

  const tituloClean = String(titulo).trim();
  const subcSlug = String(nome_colunista).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
  const hash = crypto.createHash("md5").update(tituloClean + "_admin_col_" + nome_colunista).digest("hex");
  const conteudoCru = String(conteudo).trim();
  const comentarioFinal = (comentario_fixado ? String(comentario_fixado).trim() : "") || gerarResumoAutomatico(conteudoCru);

  const post = {
    titulo: tituloClean,
    conteudo: wrapColunaConteudo(conteudoCru, subcSlug),
    comentario_fixado: comentarioFinal,
    imagem: imagem || null,
    hash,
    status: "publicado",
    approved: true,
    publish_method: "colunista",
    user_tags: JSON.stringify(["colunistas"]),
    subcategoria: String(nome_colunista).trim(),
    subcategoria_slug: subcSlug,
    published_at: new Date().toISOString(),
    metrics: JSON.stringify({ meta_title: tituloClean.slice(0, 55), meta_descricao: comentarioFinal })
  };

  const { data: saved, error: saveErr } = await supabase.from("posts").insert(post).select("id").maybeSingle();
  if (saveErr) return res.status(500).json({ ok: false, error: saveErr.message });
  await _autoPublicarColunaNoInstagramSeAplicavel({ ...post, id: saved?.id, ig_id: null, ig_account_id: null });
  return res.status(200).json({ ok: true, id: saved?.id });
}

async function handleLimparPendentesAntigos(req, res) {
  const corte = req.query.antes || "2026-05-18T00:00:00";
  const { data, error } = await supabase.from("posts").update({ status: "arquivado" }).eq("status", "pendente").lt("created_at", corte).select("id");
  if (error) return res.status(500).json({ error: error.message });
  return res.status(200).json({ ok: true, arquivados: (data || []).length, corte });
}

function checkAdmin(req, body) {
  const auth = String(req.headers?.authorization || "").replace(/^Bearer\s+/i, "").trim();
  const supplied = auth || req.headers?.["x-admin-token"] || req.headers?.["x-admin-password"] || body?.token || body?.admin_token || req.query?.token || req.query?.pass || "";
  return String(supplied) === String(ADMIN_PASS);
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    // 55 chars -- igual a api/article.js (canonical real da pagina). Esta
    // funcao alimenta buildArticleUrl(), usada no link que vai na legenda
    // de TODO post do Instagram; em 80 chars ela divergia quase sempre do
    // canonical, reforcando o sinal de "pagina alternativa" pro Google
    // vindo do proprio link de fora (03/11/2026).
    .slice(0, 55);
}

function inferCategoriaRss(name, url) {
  const t = ((name || "") + " " + (url || "")).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/religi|biblia|gospel|evange|catolic|cristo|jesus|diocese|cnbb|vaticano|papa|episcopal|batist|presbiter|adventist|espirita|candombl|umbanda|terreiro/.test(t)) return "religiao";
  if (/esport|futebol|basquet|volei|olimp|atletis|corrida|ciclism|tenis|surf|mma|boxe|golfe|formula.?1|motorsport|nba|nfl|fifa|cbf|lance\b|placar|globoesporte/.test(t)) return "esportes";
  if (/imove|imobili|construtora|incorpor|loteament|vivareal|zapimoveis|imovelweb|habitac|sindicato.?constru/.test(t)) return "imoveis";
  if (/seguro|resseguro|seguradora|cnseg|susep|apolic|sindseg|fenacor|zurich|mapfre|porto.?seguro|tokio.?marine|allianz|icatu/.test(t)) return "seguros";
  if (/saude|medic|hospital|clinic|farmace|remedio|vacin|epidemi|doenc|cancer|oncolog|cardiolog|pediatr|cirurgi|diagnostic|ans\b|cfm\b|crm\b|sus\b|unimed|coren|dentist|odontolog|psicolog|enfermagem|nutric|fisioter|covid|amgen|astrazeneca|pfizer|bayer|roche|novartis|sanofi|merck|lilly|abbott|medtronic|johnson/.test(t)) return "saude";
  if (/tribut|imposto|fiscal|receita.?federal|sefaz|irpf|irpj|csll|pis\b|cofins|icms|iss\b|ipi\b|carf|pgfn|contabilidade|contabil|contador|cfc\b|crc\b/.test(t)) return "tributos";
  if (/vaga|emprego|carreira|recrutamento|recursos.?humano|conc[uo]rso.?(public|servidor)|catho|infojobs|sine\b|caged|abrh|educac|faculdade|universidade|escola|vestibular|enade|profiss/.test(t)) return "carreira";
  if (/famil|filho|filho|mae\b|bebe\b|infant|adolescent|maternidade|paternidade|gravidez|gestac|puericultura|pais.?e.?filhos|creche/.test(t)) return "familia";
  if (/cultur|arte\b|music|cinema|teatro|danc|literatur|livro|museu|galeri|design|fashion|moda|festival|show\b|podcast|entretenimento|celebrid|famoso|novela|serie|streaming|geek|gamer|games|anime|manga/.test(t)) return "cultura";
  if (/industr|agroneg|agricultur|pecuari|cooperativa|canal.?rural|embrapa|mapa\b|cna\b|soja|milho|cana\b|cafe\b|algodao|trigo|commodit|petroleo|mineracao|siderurgia|metalurgia|automobil|automotiv|montadora|ford\b|gm\b|volkswagen|toyota|honda.*auto|kia\b|bmw|mercedes|stellantis|energia|hidrel|eolica|solar|vale\b|usiminas|gerdau|braskem|embraer|boeing|airbus|defesa|militar|marinha|exercito|forca.?aerea/.test(t)) return "industria";
  if (/invest|b3\b|bolsa.?(valor|mercado)|fundo.?(imob|invest|renda)|cdb\b|lci\b|lca\b|debenture|fiagro|dividendo|tesouro.?direto|xp\b|btg|genial|empiricus|moneywise|toro\b|clear\b|avenue\b|easynvest|modal\b/.test(t)) return "investimentos";
  if (/econom|banco|bancari|financ|credit|cambio|dolar|euro|moeda|bacen|bcb\b|bndes|caixa.?econom|bradesco|itau|santander|sicredi|sicoob|nubank|neon\b|inter\b|pagbank|mercado.?pago|cielo|stone\b|mastercard|visa\b|macro|pib\b|deficit|superavit|arrecad|balanca.?comercial|cni\b|fiesp|ibge|abr.?fin/.test(t)) return "economia";
  if (/negoc|empresa|corporat|executiv|gestao|empreendedor|startup|scaleup|venture.?capital|fintech|insurtec|ecommerce|e.?commerce|varejo|logistic|supply.?chain|consumidor|abracom|abradi|abf\b|abcc\b|abcomm/.test(t)) return "negocios";
  if (/reuters|bloomberg|wsj|wall.?street|financial.?times|guardian|bbc|cnn\b|cnbc|time\b|economist|foreign.?affairs|geopolit|diplomac|onu\b|imf\b|fmi\b|world.?bank|bis\b|wto\b|nato\b|otan|g20|g7|mercosul|brics|multilateral|international|intl\b/.test(t)) return "internacional";
  if (/politic|governo|president|minister|congresso|senado|camara\b|stf\b|eleic|partido|legislat|judicial|justica|judici|pgr\b|mpu\b|senado\.leg/.test(t)) return "politica";
  if (/brasil|estadao|folha|globo|g1\b|r7\b|uol\b|terra\b|metropoles|correio|jconline|gazeta|jornal|agencia|policia|seguranca|crime|violencia|operacao\b|denuncia|investigat|report/.test(t)) return "brasil-on";
  // tecnologia: padrões específicos apenas — removidos "digital","google","meta","amazon","dell","ibm","oracle","apple","microsoft" (muitos falsos positivos)
  if (/tecnolog|\btech\b|software|hardware|inteligencia.?artif|machine.?learning|cyber|cibersegur|nuvem\b|cloud|blockchain|cripto|\bnft\b|metaverso|big.?data|programac|desenvolvim|linux|nvidia|qualcomm|samsung|motorola|xiaomi|huawei|asus|tiktok|canaltech|tecmundo|olhardigital|gizmodo|techcrunch|wired\.|arstechnica|theverge/.test(t)) return "tecnologia";
  return "geral";
}

async function handleCategorizarRss(req, res) {
  if (!checkAdmin(req, {})) return res.status(401).json({ error: "Nao autorizado" });
  const dryRun = req.query.dry === "1";
  const { data: sources, error } = await supabase.from("rss_sources").select("id,name,url,categoria").eq("active", true);
  if (error) return res.status(500).json({ error: error.message });
  const mapa = {};
  for (const s of (sources || [])) {
    const cat = inferCategoriaRss(s.name, s.url);
    if (!mapa[cat]) mapa[cat] = [];
    mapa[cat].push(s.id);
  }
  const resultado = {};
  if (!dryRun) {
    for (const [cat, ids] of Object.entries(mapa)) {
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        await supabase.from("rss_sources").update({ categoria: cat }).in("id", chunk);
      }
      resultado[cat] = ids.length;
    }
  } else {
    for (const [cat, ids] of Object.entries(mapa)) resultado[cat] = ids.length;
  }
  return res.status(200).json({ ok: true, dry_run: dryRun, total: (sources || []).length, distribuicao: resultado });
}

// ── Nota de Luto/Pesar — card grande na home, controlado por interruptor em config ──
// Pedido por Roberto Terrasan em 07/08/2026: card reutilizável, ligado/desligado a
// qualquer momento via URL (sem precisar de deploy). GET público (nota_luto_status)
// é lido por public/js/ovc-nota-luto.js. Toggle (nota_luto_toggle) exige &pass=.
const NOTA_LUTO_DEFAULT = {
  titulo: "Nota de pesar",
  texto: "O Valor Capital lamenta profundamente a morte do menino Gustavo Veloso Feitosa, de 3 anos, vítima de violência em Palmas (TO). Nossa solidariedade à família e a todos que lutam por justiça para as crianças vítimas de violência no Brasil.",
  imagem: "",
  link: ""
};
async function handleNotaLutoStatus(res) {
  res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
  try {
    const { data } = await supabase.from("config")
      .select("key,value")
      .in("key", ["NOTA_LUTO_ATIVA", "NOTA_LUTO_TITULO", "NOTA_LUTO_TEXTO", "NOTA_LUTO_IMAGEM", "NOTA_LUTO_LINK"]);
    const map = {};
    (data || []).forEach(r => { map[r.key] = r.value; });
    const ativa = map.NOTA_LUTO_ATIVA === "on";
    return res.status(200).json({
      ok: true,
      ativa,
      titulo: map.NOTA_LUTO_TITULO || NOTA_LUTO_DEFAULT.titulo,
      texto: map.NOTA_LUTO_TEXTO || NOTA_LUTO_DEFAULT.texto,
      imagem: map.NOTA_LUTO_IMAGEM || NOTA_LUTO_DEFAULT.imagem,
      link: map.NOTA_LUTO_LINK || NOTA_LUTO_DEFAULT.link
    });
  } catch (_) {
    return res.status(200).json({ ok: true, ativa: false, ...NOTA_LUTO_DEFAULT });
  }
}
// Padrão seguro reutilizável pra gravar várias linhas em config de uma vez —
// NUNCA usar .upsert(rows,{onConflict:"key"}): a coluna key não tem
// constraint unique real, então o Postgres sempre rejeita com 42P10 e o
// catch(e) devolvia 500 sem persistir nada (bug real confirmado em auditoria
// de 04/11/2026 — os dois únicos callers, handleNotaLutoToggle e
// handleInterruptorToggle, nunca conseguiam salvar nada). Faz
// select-then-update-or-insert por linha, mesmo padrão já comprovado em
// handleNewsletterSubscribe/_salvarPesquisa.
async function salvarConfigRowsSafe(rows) {
  for (const row of rows) {
    const { data } = await supabase.from("config").select("key").eq("key", row.key).limit(1);
    if (data && data.length) {
      await supabase.from("config").update({ value: row.value, updated_at: row.updated_at }).eq("key", row.key);
    } else {
      await supabase.from("config").insert(row);
    }
  }
}
async function handleNotaLutoToggle(req, res) {
  const pass = String(req.query.pass || "");
  if (pass !== ADMIN_PASS) return res.status(403).json({ error: "forbidden" });
  const on = String(req.query.on || "") === "1";
  const titulo = req.query.titulo != null ? String(req.query.titulo) : null;
  const texto = req.query.texto != null ? String(req.query.texto) : null;
  const imagem = req.query.imagem != null ? String(req.query.imagem) : null;
  const link = req.query.link != null ? String(req.query.link) : null;
  try {
    const rows = [{ key: "NOTA_LUTO_ATIVA", value: on ? "on" : "off", updated_at: new Date().toISOString() }];
    if (titulo) rows.push({ key: "NOTA_LUTO_TITULO", value: titulo, updated_at: new Date().toISOString() });
    if (texto) rows.push({ key: "NOTA_LUTO_TEXTO", value: texto, updated_at: new Date().toISOString() });
    if (imagem) rows.push({ key: "NOTA_LUTO_IMAGEM", value: imagem, updated_at: new Date().toISOString() });
    if (link) rows.push({ key: "NOTA_LUTO_LINK", value: link, updated_at: new Date().toISOString() });
    await salvarConfigRowsSafe(rows);
    return res.status(200).json({ ok: true, ativa: on });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
}

// ── Interruptores do Portal — família de cards liga/desliga, um POR CATEGORIA ──
// Pedido por Roberto Terrasan em 07/08/2026, refinado em 08/08/2026: "cada
// categoria deve ter estes cards interruptores independentes e eles nao devem
// aparecer em outras paginas" — ligar o card de Rail Lateral em Política NUNCA
// pode fazer esse mesmo card aparecer em Economia, Esportes etc. Por isso o
// slot é sempre {tipo}__{categoria} (ex: "rail_lateral__politica"), nunca só o
// tipo sozinho — cada combinação tipo×categoria tem seu próprio estado isolado
// em config (INTERRUPTOR_{TIPO}_{CATEGORIA}_*). Os widgets client-side leem a
// categoria da própria página (document.body.dataset.category ou
// window.__OVC_ARTICLE__.categoria) e montam o slot sozinhos — nenhum widget
// depende de outro (REGRA ZERO-I), só o transporte HTTP genérico é
// reaproveitado aqui.
function parseInterruptorSlot(slot) {
  const m = /^(rail_lateral|rodape|fim_artigo)__([a-z0-9-]{1,40})$/.exec(String(slot || ""));
  if (!m) return null;
  return { tipo: m[1], categoria: m[2] };
}
async function handleInterruptorStatus(req, res) {
  const parsed = parseInterruptorSlot(req.query.slot);
  if (!parsed) return res.status(400).json({ ok: false, error: "slot_invalido" });
  res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
  const prefix = "INTERRUPTOR_" + parsed.tipo.toUpperCase() + "_" + parsed.categoria.toUpperCase().replace(/-/g, "_") + "_";
  try {
    const { data } = await supabase.from("config")
      .select("key,value")
      .in("key", [prefix + "ATIVA", prefix + "TITULO", prefix + "TEXTO", prefix + "IMAGEM", prefix + "LINK"]);
    const map = {};
    (data || []).forEach(r => { map[r.key] = r.value; });
    return res.status(200).json({
      ok: true,
      slot: parsed.tipo + "__" + parsed.categoria,
      ativa: map[prefix + "ATIVA"] === "on",
      titulo: map[prefix + "TITULO"] || "",
      texto: map[prefix + "TEXTO"] || "",
      imagem: map[prefix + "IMAGEM"] || "",
      link: map[prefix + "LINK"] || ""
    });
  } catch (_) {
    return res.status(200).json({ ok: true, slot: parsed.tipo + "__" + parsed.categoria, ativa: false, titulo: "", texto: "", imagem: "", link: "" });
  }
}
async function handleInterruptorToggle(req, res) {
  const parsed = parseInterruptorSlot(req.query.slot);
  if (!parsed) return res.status(400).json({ ok: false, error: "slot_invalido" });
  const pass = String(req.query.pass || "");
  if (pass !== ADMIN_PASS) return res.status(403).json({ error: "forbidden" });
  const prefix = "INTERRUPTOR_" + parsed.tipo.toUpperCase() + "_" + parsed.categoria.toUpperCase().replace(/-/g, "_") + "_";
  const on = String(req.query.on || "") === "1";
  const titulo = req.query.titulo != null ? String(req.query.titulo) : null;
  const texto = req.query.texto != null ? String(req.query.texto) : null;
  const imagem = req.query.imagem != null ? String(req.query.imagem) : null;
  const link = req.query.link != null ? String(req.query.link) : null;
  try {
    const rows = [{ key: prefix + "ATIVA", value: on ? "on" : "off", updated_at: new Date().toISOString() }];
    if (titulo) rows.push({ key: prefix + "TITULO", value: titulo, updated_at: new Date().toISOString() });
    if (texto) rows.push({ key: prefix + "TEXTO", value: texto, updated_at: new Date().toISOString() });
    if (imagem) rows.push({ key: prefix + "IMAGEM", value: imagem, updated_at: new Date().toISOString() });
    if (link) rows.push({ key: prefix + "LINK", value: link, updated_at: new Date().toISOString() });
    await salvarConfigRowsSafe(rows);
    return res.status(200).json({ ok: true, slot: parsed.tipo + "__" + parsed.categoria, ativa: on });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
}

// 10/12/2026 — par de ações server-side pra flipar as duas chaves do
// pedido de Roberto sem depender só do painel do admin (ver
// publicacaoAutomaticaLiberada() e o comentário no topo deste arquivo).
// GET, protegido por ADMIN_PASS (mesmo padrão de handleInterruptorToggle
// acima) — permite confirmar/ajustar o estado real em produção.
async function handleIgMasterToggle(req, res) {
  const pass = String(req.query.pass || "");
  if (pass !== ADMIN_PASS) return res.status(403).json({ ok: false, error: "forbidden" });
  const on = String(req.query.on || "") === "1";
  try {
    await _igAutoSetConfig("IG_PUBLICACAO_AUTOMATICA_LIBERADA", on ? "on" : "off");
    return res.status(200).json({ ok: true, liberada: on });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
}

// 07/12/2026/10/12/2026 — Roberto: "eu não quero mais collab... tire a
// collab automática, tanto do Brasil On quanto do Valor Capital, do meu
// perfil... Eu não quero mais receber collab de nenhum perfil, a não ser
// quando for vídeos, reels, ou então quando eu for o colunista." O aceite
// AUTOMÁTICO de convite de collab recebido (polling, handleIgCollabAutoProcess,
// IG_COLLAB_AUTO_ACCEPT_ENABLED) é cego a feed/reel/colunista — a API de
// convites da Meta (getCollaborationInvites) não devolve isso (ver
// comentário em core/instagram.js) — então é a peça que sobrava fora do
// que ele já pediu e que FOI corrigido em código (feed: collaboratorForFeedPost/
// collaboratorForSubject já retornam null desde 01/10 e 07/12; Reels e
// coluna pessoal usam aceite em TEMPO REAL, hardcoded em
// NEVER_AUTO_ACCEPT/REEL_ONLY_AUTO_ACCEPT/collaboratorForColunista em
// core/instagram.js — nenhum dos dois depende desta chave e nenhum dos
// dois é afetado por desligá-la). Desligar esta chave para TUDO (Beta,
// Adriana, qualquer conta futura) fecha o único buraco que sobrava, sem
// tocar em Reels nem em colunista.
async function handleIgCollabMasterToggle(req, res) {
  const pass = String(req.query.pass || "");
  if (pass !== ADMIN_PASS) return res.status(403).json({ ok: false, error: "forbidden" });
  const on = String(req.query.on || "") === "1";
  try {
    await _igAutoSetConfig("IG_COLLAB_AUTO_ACCEPT_ENABLED", on ? "on" : "off");
    return res.status(200).json({ ok: true, enabled: on });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
}

// ── Banners Lions Corretora — GET: retorna banners ativos filtrados por categoria ──
// data/banners.json era lido por ninguém (public/js/banners.js chamava esta action,
// que não existia — banners nunca apareciam em produção). Ver CLAUDE.md, sessão 29/07/2026.
let _bannersCache = null;
function loadBannersFile() {
  if (_bannersCache) return _bannersCache;
  try {
    _bannersCache = JSON.parse(readFileSync(join(process.cwd(), "data", "banners.json"), "utf8"));
  } catch (_) {
    _bannersCache = [];
  }
  return _bannersCache;
}
async function handleBanners(req, res) {
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=3600");
  const cat = String(req.query.cat || "geral");
  const todos = loadBannersFile().filter(b => b.active !== false);
  let candidatos = todos.filter(b => Array.isArray(b.categories) && b.categories.includes(cat));
  if (!candidatos.length) candidatos = todos.filter(b => Array.isArray(b.categories) && b.categories.includes("geral"));
  candidatos.sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0));
  return res.status(200).json({ banners: candidatos });
}

// 70 fontes aprovadas por Roberto Terrasan em 18/06/2026
const FONTES_APROVADAS_70 = [
  { url: "https://feeds.folha.uol.com.br/emcimadahora/rss091.xml",             name: "Folha de S.Paulo",         categoria: "brasil-on" },
  { url: "https://www.estadao.com.br/arc/outbound/feed/rss/?outputType=xml",   name: "O Estado de S. Paulo",     categoria: "politica" },
  { url: "https://oglobo.globo.com/rss.xml",                                   name: "O Globo",                  categoria: "brasil-on" },
  { url: "https://g1.globo.com/rss/g1/",                                       name: "G1",                       categoria: "brasil-on" },
  { url: "https://noticias.uol.com.br/ultnot/rss/home.xml",                   name: "UOL Notícias",             categoria: "brasil-on" },
  { url: "https://www.cnnbrasil.com.br/feed/",                                 name: "CNN Brasil",               categoria: "brasil-on" },
  { url: "https://veja.abril.com.br/feed/",                                    name: "Veja",                     categoria: "politica" },
  { url: "https://istoe.com.br/feed/",                                         name: "IstoÉ",                    categoria: "brasil-on" },
  { url: "https://www.metropoles.com/feed",                                    name: "Metrópoles",               categoria: "brasil-on" },
  { url: "https://www.correiobraziliense.com.br/rss_feed/?tipo=1",             name: "Correio Braziliense",      categoria: "brasil-on" },
  { url: "https://agenciabrasil.ebc.com.br/feed.xml",                         name: "Agência Brasil",           categoria: "brasil-on" },
  { url: "https://noticias.r7.com/feed.xml",                                   name: "R7",                       categoria: "brasil-on" },
  { url: "https://www.valor.com.br/rss",                                       name: "Valor Econômico",          categoria: "economia" },
  { url: "https://exame.com/feed/",                                            name: "Exame",                    categoria: "negocios" },
  { url: "https://www.infomoney.com.br/feed/",                                 name: "InfoMoney",                categoria: "investimentos" },
  { url: "https://epocanegocios.globo.com/rss/",                               name: "Época Negócios",           categoria: "negocios" },
  { url: "https://forbes.com.br/feed/",                                        name: "Forbes Brasil",            categoria: "negocios" },
  { url: "https://istoedinheiro.com.br/feed/",                                 name: "IstoÉ Dinheiro",           categoria: "economia" },
  { url: "https://braziljournal.com/feed/",                                    name: "Brazil Journal",           categoria: "negocios" },
  { url: "https://neofeed.com.br/feed/",                                       name: "NeoFeed",                  categoria: "negocios" },
  { url: "https://www.moneytimes.com.br/feed/",                                name: "Money Times",              categoria: "investimentos" },
  { url: "https://www.bloomberglinea.com/rss/",                                name: "Bloomberg Línea",          categoria: "economia" },
  { url: "https://www.bbc.com/portuguese/index.xml",                           name: "BBC Brasil",               categoria: "internacional" },
  { url: "https://www.poder360.com.br/feed/",                                  name: "Poder360",                 categoria: "politica" },
  { url: "https://congressoemfoco.uol.com.br/feed/",                           name: "Congresso em Foco",        categoria: "politica" },
  { url: "https://www.jota.info/feed",                                         name: "JOTA",                     categoria: "tributos" },
  { url: "https://www.conjur.com.br/rss.xml",                                  name: "Conjur",                   categoria: "tributos" },
  { url: "https://www.migalhas.com.br/rss.aspx",                              name: "Migalhas",                 categoria: "tributos" },
  { url: "https://canaltech.com.br/rss/",                                      name: "Canaltech",                categoria: "tecnologia" },
  { url: "https://www.techtudo.com.br/rss.xml",                                name: "TechTudo",                 categoria: "tecnologia" },
  { url: "https://olhardigital.com.br/feed/",                                  name: "Olhar Digital",            categoria: "tecnologia" },
  { url: "https://tiinside.com.br/feed/",                                      name: "TI Inside",                categoria: "tecnologia" },
  { url: "https://ge.globo.com/rss/ge.xml",                                    name: "GE Globo",                 categoria: "esportes" },
  { url: "https://www.espn.com.br/rss/",                                       name: "ESPN Brasil",              categoria: "esportes" },
  { url: "https://www.lance.com.br/rss.xml",                                   name: "Lance!",                   categoria: "esportes" },
  { url: "https://saude.abril.com.br/feed/",                                   name: "Saúde (Abril)",            categoria: "saude" },
  { url: "https://vocesa.abril.com.br/feed/",                                  name: "Você S/A",                 categoria: "carreira" },
  { url: "https://crescer.globo.com/rss.xml",                                  name: "Crescer",                  categoria: "familia" },
  { url: "https://claudia.abril.com.br/feed/",                                 name: "Claudia",                  categoria: "familia" },
  { url: "https://www.zapimoveis.com.br/blog/feed/",                           name: "ZAP Imóveis",              categoria: "imoveis" },
  { url: "https://www.automotivebusiness.com.br/feed/",                        name: "Automotive Business",      categoria: "industria" },
  { url: "https://www.vaticannews.va/pt/rss.xml",                              name: "Vatican News Brasil",      categoria: "religiao" },
  { url: "https://www.gazetadopovo.com.br/feed/",                              name: "Gazeta do Povo",           categoria: "brasil-on" },
  { url: "https://gauchazh.clicrbs.com.br/rss.xml",                           name: "GaúchaZH",                 categoria: "brasil-on" },
  { url: "https://www.otempo.com.br/rss.xml",                                  name: "O Tempo",                  categoria: "brasil-on" },
  { url: "https://odia.ig.com.br/rss.xml",                                     name: "O Dia",                    categoria: "brasil-on" },
  { url: "https://diariodonordeste.verdesmares.com.br/rss.xml",                name: "Diário do Nordeste",       categoria: "brasil-on" },
  { url: "https://atarde.com.br/feed/",                                        name: "A Tarde",                  categoria: "brasil-on" },
  { url: "https://jc.ne10.uol.com.br/feed/",                                  name: "Jornal do Commercio",      categoria: "brasil-on" },
  { url: "https://feeds.reuters.com/reuters/topNews",                          name: "Reuters",                  categoria: "internacional" },
  { url: "https://feeds.bloomberg.com/markets/news.rss",                       name: "Bloomberg",                categoria: "economia" },
  { url: "https://www.ft.com/rss/home",                                        name: "Financial Times",          categoria: "economia" },
  { url: "https://feeds.wsj.com/xml/rss/3_7085.xml",                          name: "The Wall Street Journal",  categoria: "economia" },
  { url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",            name: "The New York Times",       categoria: "internacional" },
  { url: "https://feeds.washingtonpost.com/rss/world",                         name: "The Washington Post",      categoria: "internacional" },
  { url: "https://www.theguardian.com/world/rss",                              name: "The Guardian",             categoria: "internacional" },
  { url: "https://feeds.bbci.co.uk/news/rss.xml",                             name: "BBC News",                 categoria: "internacional" },
  { url: "http://rss.cnn.com/rss/edition.rss",                                name: "CNN International",        categoria: "internacional" },
  { url: "https://www.aljazeera.com/xml/rss/all.xml",                         name: "Al Jazeera",               categoria: "internacional" },
  { url: "https://www.scmp.com/rss/91/feed",                                  name: "South China Morning Post", categoria: "internacional" },
  { url: "https://asia.nikkei.com/rss/feed/nar",                              name: "Nikkei Asia",              categoria: "economia" },
  { url: "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada",  name: "El País",                  categoria: "internacional" },
  { url: "https://www.economist.com/rss.xml",                                  name: "The Economist",            categoria: "economia" },
  { url: "https://www.politico.com/rss/politicopicks.xml",                     name: "Politico",                 categoria: "internacional" },
  { url: "https://foreignpolicy.com/feed/",                                    name: "Foreign Policy",           categoria: "internacional" },
  { url: "https://api.axios.com/feed/",                                        name: "Axios",                    categoria: "internacional" },
  { url: "https://www.lemonde.fr/rss/une.xml",                                 name: "Le Monde",                 categoria: "internacional" },
];

// Limpeza retroativa de posts já publicados com tag <figure>/<img> espúria
// no meio do corpo — artefato de vazamento da IA (ver core/ai_portal.js,
// limparImagensEspurias(), criado 12/08/2026 após Roberto reportar print de
// matéria com <figure><img src="https://encrypted-tbn0.gstatic.com/..."></figure>
// aparecendo como texto visível no meio do artigo). Este endpoint só limpa
// o BANCO retroativamente; a correção que impede posts NOVOS de terem esse
// problema já está em core/ai_portal.js parse().
// Uso: GET /api/manage?action=limpar_imagens_espurias&pass=SENHA[&dry=1]
async function handleLimparImagensEspurias(req, res) {
  const pass = String(req.query.pass || "");
  if (pass !== ADMIN_PASS) return res.status(401).json({ error: "unauthorized" });
  const dry = String(req.query.dry || "") === "1";

  const limpar = (corpo) => {
    if (!corpo || typeof corpo !== "string") return corpo;
    return corpo
      .replace(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi, "")
      .replace(/<img\b[^>]*>/gi, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  };

  try {
    const { data, error } = await supabase
      .from("posts")
      .select("id,conteudo")
      .or("conteudo.ilike.%<figure%,conteudo.ilike.%<img%")
      .limit(500);
    if (error) return res.status(500).json({ ok: false, error: error.message });

    const afetados = [];
    for (const post of data || []) {
      const original = post.conteudo || "";
      const limpo = limpar(original);
      if (limpo !== original) {
        afetados.push({ id: post.id, antes_chars: original.length, depois_chars: limpo.length });
        if (!dry) {
          const { error: updErr } = await supabase.from("posts").update({ conteudo: limpo }).eq("id", post.id);
          if (updErr) await writeLog("error", `[limpar_imagens_espurias] falhou id=${post.id}: ${updErr.message}`);
        }
      }
    }
    if (!dry && afetados.length) await writeLog("info", `[limpar_imagens_espurias] ${afetados.length} posts corrigidos`);
    return res.status(200).json({
      ok: true, dry,
      total_verificados: (data || []).length,
      total_corrigidos: afetados.length,
      afetados: afetados.slice(0, 50)
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
}

async function handleArchiveOldRss(req, res) {
  const pass = String(req.query.pass || "");
  if (pass !== ADMIN_PASS) return res.status(401).json({ error: "unauthorized" });

  try {
    // 1. Arquivo todas as fontes existentes (active=false)
    const { error: archiveErr } = await supabase
      .from("rss_sources")
      .update({ active: false })
      .neq("active", false);

    if (archiveErr) return res.status(500).json({ ok: false, step: "archive", error: archiveErr.message });

    // 2. Verificar quais das 70 URLs já existem no banco
    const urls70 = FONTES_APROVADAS_70.map(f => f.url);
    const { data: existingRows } = await supabase
      .from("rss_sources")
      .select("url")
      .in("url", urls70);

    const existingUrls = new Set((existingRows || []).map(r => r.url));

    // 3. Reativar as que já existem
    if (existingUrls.size > 0) {
      const { error: updateErr } = await supabase
        .from("rss_sources")
        .update({ active: true })
        .in("url", [...existingUrls]);
      if (updateErr) return res.status(500).json({ ok: false, step: "update_existing", error: updateErr.message });
    }

    // 4. Inserir as que não existem ainda
    const toInsert = FONTES_APROVADAS_70
      .filter(f => !existingUrls.has(f.url))
      .map(f => ({ url: f.url, name: f.name, categoria: f.categoria, active: true }));

    if (toInsert.length > 0) {
      const { error: insertErr } = await supabase.from("rss_sources").insert(toInsert);
      if (insertErr) return res.status(500).json({ ok: false, step: "insert_new", error: insertErr.message });
    }

    return res.status(200).json({
      ok: true,
      arquivadas: "todas as fontes antigas marcadas como active=false",
      reativadas: existingUrls.size,
      inseridas: toInsert.length,
      total_aprovadas: FONTES_APROVADAS_70.length,
      fontes: FONTES_APROVADAS_70.map(f => f.name),
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
