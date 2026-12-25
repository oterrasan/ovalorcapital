import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
import { getNews, getNewsByCategoria, buscarFeedsEspecificos, FONTES_APROVADAS_URLS } from "../core/rss.js";
import { scrape } from "../core/scraper.js";
import { findImage } from "../core/image_finder.js";
import { processAndSaveImage } from "../core/image_processor.js";
import { rewritePortal, rewriteEsportes, rewriteEsportesCurtinha, auditarArtigo, rewriteBrasilOn, rewriteJovempanPolitica, rewriteInternacional, rewriteEconomia, rewriteFofocas, rewriteColuna } from "../core/ai_portal.js";
import { downloadAndUploadVideo } from "../core/storage.js";
import { buscarCandidatosBrasilOn, pareceAnuncioDePrograma, descobrirPaginaVideoBacci } from "../core/brasilon.js";
import { ehInstagram, ehYoutube, ehGlobo, precisaDoRunner, descobrirVideoGenerico, descobrirVideoGlobo } from "../core/linkCapture.js";
import { buscarCandidatosJovempanPolitica, pareceConteudoPromocional } from "../core/jovempanpolitica.js";
import { buscarCandidatosInternacional, pareceConteudoPromocional as pareceConteudoPromocionalIntl } from "../core/internacional.js";
import { buscarCandidatosEconomia, pareceConteudoPromocional as pareceConteudoPromocionalEconomia } from "../core/economia.js";
import { buscarCandidatosFofocas, pareceConteudoPromocional as pareceConteudoPromocionalFofocas } from "../core/fofocas.js";
import { mirrorPostToBrasilOn } from "../core/brasilonMirror.js";

const supabase = createClient("https://yntwvfcxjardzafdqanj.supabase.co", "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InludHd2ZmN4amFyZHphZmRxYW5qIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MDM1NTMwMywiZXhwIjoyMDk1OTMxMzAzfQ.BX1N_0wHoICwK5V8-96KXaMMbA8tQManVelxS1-pO40");

async function log(level, message) {
  try {
    await supabase.from("logs").insert({ level, message });
  } catch (_) {}
}


const CATS = new Set(["brasil-on","politica","economia","financas","negocios","tecnologia","internacional","industria","familia","esportes","colunistas","vc"]);
const PRIORIDADE_PESOS = {
  "politica":15,"economia":12,"brasil-on":10,
  "financas":10,"negocios":8,"internacional":7,"tecnologia":7,
  "esportes":6,"industria":5,"familia":5
};
const PRIORIDADE = Object.entries(PRIORIDADE_PESOS).flatMap(([cat,n]) => Array(n).fill(cat));
const SUBCAT = { "brasil-on":"Notícias do Brasil", politica:"Governo Federal", economia:"Política Econômica", financas:"Renda Fixa", negocios:"Empresas & Corporações", tecnologia:"Inteligência Artificial", internacional:"Relações Exteriores", industria:"Agronegócio", familia:"Educação dos Filhos", esportes:"Futebol", colunistas:"Opinião", vc:"Institucional" };
const RECORRENTES = new Set(["lula","bolsonaro","moraes","alexandre","dino","trump","putin","haddad","stf","congresso","senado","camara","governo","presidente","ministro","deputado","senador","pcc","policia","federal","dolar","selic","ipca","copom","ibovespa","brasil","eua","china","russia"]);
const STOP = new Set(["para","pelo","pela","pelos","pelas","como","mais","sobre","apos","entre","nova","novo","novas","novos","com","sem","que","uma","uns","umas","dos","das","nos","nas","aos","seu","sua","seus","suas","sera","antes","nao","nem","mas","ate","alem","desde","isso","esta","este","esse","essa","onde","quando","qual","quais","fica","faz","fez","foi","sao","tem","ter","pode","deve","diz","disse","afirma","anuncia","revela","aponta","destaca","alerta"]);
const EVENTO = new Set(["aprova","aprovacao","vota","votacao","sanciona","veto","decide","decisao","prende","prisao","operacao","bloqueia","bloqueio","investiga","denuncia","condena","absolve","autoriza","suspende","aumenta","reduz","corta","eleva","queda","alta","lanca","anuncia","acordo","cobra","multa","reforma","projeto","relatorio","pesquisa","levantamento","resultado","balanco"]);
const VICIO_IA = ["vale destacar","cabe ressaltar","nesse contexto","diante desse cenário","diante desse cenario","sob essa ótica","sob essa otica","nesse sentido","em suma","por fim","considerações finais","consideracoes finais","reflexões finais","reflexoes finais","perspectiva estratégica","perspectiva estrategica","leitura de segunda ordem","impactos não óbvios","impactos nao obvios","ecossistema","disruptivo","sinergia","catalisador","robusto","robusta","robustos","robustas","nova era"];
const STOCK_IMAGE_CATS = new Set(["economia","negocios","financas","industria","tecnologia","familia"]);
const SENSITIVE_IMAGE_RE = /(agress|acus|crime|prisao|morte|morre|ferid|violencia|guerra|ataque|terror|homicidio|assassin|queda|aviao|acidente|sequest|abuso|denuncia|corrup|operacao|policia|policial|manifest|protest|pcc|comando vermelho|comando-vermelho|faccao|fac-cao)/i;

// 14/11/2026 — Interruptor Geral, a pedido explícito de Roberto: "um
// interruptor... capaz de parar TODO O SISTEMA e LIGAR todo o sistema".
// Mesma chave/helper duplicado em api/manage.js e brasilon/api/manage.js
// (zero import cruzado, convenção já usada no projeto). Fail-closed em
// erro de leitura, mesmo padrão de automacaoAtiva() abaixo.
async function sistemaGeralLigado() { try { const { data } = await supabase.from("config").select("value").eq("key", "SISTEMA_LIGADO").limit(1); return !(data && data[0] && data[0].value === "off"); } catch (_) { return false; } }
async function automacaoAtiva() { try { const { data } = await supabase.from("config").select("value").eq("key", "AUTOMATION").single(); if (data?.value !== "on") return false; return await sistemaGeralLigado(); } catch (_) { return false; } }
// 09/12/2026 — Roberto, furioso, com dado real confirmado: "mesmo eu
// pausando, o sistema continua capturando videos... ele nao acata meus
// comandos". Causa raiz real: este helper (REELS_CAPTURA_ENABLED, botão
// dedicado "🎬 Captura de Reels" do admin — ver reelsCapturaLigada() em
// api/manage.js, onde já existia) NUNCA tinha sido duplicado aqui em
// run_portal.js (mesma convenção do projeto pra sistemaGeralLigado/
// automacaoAtiva acima: zero import cruzado entre os dois arquivos
// serverless). Resultado: handleLinkJobsPendentes (abaixo) só respeitava
// a pausa noturna 00h-06h — nenhum dos botões de pausa do admin (Interruptor
// Geral, Captura de Reels, Automação) parava a ENTREGA de jobs já na fila
// pro runner baixar/montar. Fail-OPEN em erro de leitura, mesmo padrão já
// usado pelo gêmeo em api/manage.js — chave opcional, uma falha
// transitória de leitura não deve travar a captura sozinha.
async function reelsCapturaLigada() { try { const { data } = await supabase.from("config").select("value").eq("key", "REELS_CAPTURA_ENABLED").limit(1); return !(data && data[0] && data[0].value === "off"); } catch (_) { return true; } }
// 29/09/2026 — generalizado pra aceitar publish_method (era fixo em "portal",
// só servia pra autoMaterias). Reaproveitado agora pelo teto diário do Radar
// do Esporte — ver comentário em cima de ESPORTES_LIMITE_DIARIO_PADRAO.
async function contarHoje(publishMethod = "portal") {
  try {
    // Meia-noite BRT = 03:00 UTC
    const agora = new Date();
    const inicioHoje = new Date(agora);
    inicioHoje.setUTCHours(3, 0, 0, 0);
    if (agora.getUTCHours() < 3) inicioHoje.setUTCDate(inicioHoje.getUTCDate() - 1);
    const { count } = await supabase.from("posts").select("id", { count: "exact", head: true })
      .eq("publish_method", publishMethod).gte("created_at", inicioHoje.toISOString());
    return count || 0;
  } catch (_) { return 0; }
}

// 29/09/2026 — Roberto: "o esporte nao pode publicar tanto a mais do que os
// demais canais". Dado real do dia anterior: publish_method='esportes_radar'
// (futebol + outros_esportes somados, ambos gravam sob o mesmo método via
// salvarEsportesRadar) publicou 150 matérias num dia em que o 2º maior canal
// (Brasil ON) publicou 72 — quase o dobro de qualquer outro canal sozinho.
// Teto diário compartilhado entre os dois jobs (futebol + outros_esportes),
// configurável em config.ESPORTES_LIMITE_DIARIO pra Roberto ajustar sem
// precisar de deploy novo (mesmo padrão já usado pro limite diário do
// Instagram) — 100/dia por padrão: dá folga real sobre o 2º maior canal
// (72/dia) sem crimpar a produção do Radar do Esporte, que Roberto já
// definiu como prioridade #2/#3 do OVC (21/08/2026) — não mexe em NADA da
// ordem/prioridade de execução, só limita o total publicado no dia.
const ESPORTES_LIMITE_DIARIO_PADRAO = 100;
async function limiteEsportesDiario() {
  try {
    const { data } = await supabase.from("config").select("value").eq("key", "ESPORTES_LIMITE_DIARIO").limit(1);
    const raw = Number(data?.[0]?.value);
    return Number.isFinite(raw) && raw > 0 ? raw : ESPORTES_LIMITE_DIARIO_PADRAO;
  } catch (_) {
    return ESPORTES_LIMITE_DIARIO_PADRAO;
  }
}

// 14/11/2026 — Roberto, ordem direta (não só conversa): "isso ja era pra
// voce ter feito! nao foi só uma conversa, foi uma ordem. pode gerar até
// 70-80 por dia, mas é o máximo. e quero que 75% seja as pautas que
// determinei, o restante voce divide." Teto geral do OVC somando os 7
// publish_method de geração automática ("link_manual" é ação manual do
// próprio Roberto, nunca conta aqui) + reserva de 75% da cota pras 4
// pautas que ele mandou priorizar/enfatizar explicitamente em sessões
// anteriores (Brasil ON/Bacci, Jovem Pan Política, Internacional,
// Economia/Mercado/Finanças) — o resto (materias geral/"portal",
// esportes_radar, fofocas/giro) divide os 25% restantes entre si (decisão
// minha, já que ele disse "o restante voce divide": metade pra matérias
// gerais, 30% esportes, 20% giro). Configurável sem deploy via
// config.OVC_LIMITE_DIARIO_TOTAL. Isso é ADICIONAL aos tetos específicos
// já existentes (MAX_DIA de autoMaterias, ESPORTES_LIMITE_DIARIO) — não
// substitui nenhum deles, só é, na prática, mais restritivo que todos.
const OVC_LIMITE_DIARIO_TOTAL_PADRAO = 80;
const OVC_PAUTAS_DETERMINADAS = ["brasilon", "jovempan_politica", "internacional", "economia_mercado"];
const OVC_FRACAO_PAUTAS_DETERMINADAS = 0.75;
const OVC_PAUTAS_RESTANTES_PESOS = { portal: 0.5, esportes_radar: 0.3, fofocas: 0.2 };
async function limiteDiarioTotalOvc() {
  try {
    const { data } = await supabase.from("config").select("value").eq("key", "OVC_LIMITE_DIARIO_TOTAL").limit(1);
    const raw = Number(data?.[0]?.value);
    return Number.isFinite(raw) && raw > 0 ? raw : OVC_LIMITE_DIARIO_TOTAL_PADRAO;
  } catch (_) {
    return OVC_LIMITE_DIARIO_TOTAL_PADRAO;
  }
}
async function contarHojeMetodos(methods) {
  try {
    const agora = new Date();
    const inicioHoje = new Date(agora);
    inicioHoje.setUTCHours(3, 0, 0, 0);
    if (agora.getUTCHours() < 3) inicioHoje.setUTCDate(inicioHoje.getUTCDate() - 1);
    const { count } = await supabase.from("posts").select("id", { count: "exact", head: true })
      .in("publish_method", methods).gte("created_at", inicioHoje.toISOString());
    return count || 0;
  } catch (_) { return 0; }
}
// Checa, ANTES de gastar scrape/IA, se o canal `publishMethod` ainda tem
// cota pra publicar hoje — 3 níveis: teto geral do OVC, teto do grupo
// (pautas determinadas 75% / resto 25%), e, só pro grupo "resto", teto
// individual do canal dentro da fração que ele recebeu.
async function cotaOvcDisponivel(publishMethod) {
  const total = await limiteDiarioTotalOvc();
  const todosMetodos = Object.keys(OVC_PAUTAS_RESTANTES_PESOS).concat(OVC_PAUTAS_DETERMINADAS);
  const hojeTotal = await contarHojeMetodos(todosMetodos);
  if (hojeTotal >= total) return { ok: false, motivo: "limite_total_ovc", limite: total, hoje: hojeTotal };
  const limitePrioridade = Math.floor(total * OVC_FRACAO_PAUTAS_DETERMINADAS);
  const limiteResto = total - limitePrioridade;
  if (OVC_PAUTAS_DETERMINADAS.includes(publishMethod)) {
    const hojePrioridade = await contarHojeMetodos(OVC_PAUTAS_DETERMINADAS);
    if (hojePrioridade >= limitePrioridade) return { ok: false, motivo: "limite_pautas_determinadas", limite: limitePrioridade, hoje: hojePrioridade };
    return { ok: true };
  }
  const outrosMetodos = Object.keys(OVC_PAUTAS_RESTANTES_PESOS);
  const hojeResto = await contarHojeMetodos(outrosMetodos);
  if (hojeResto >= limiteResto) return { ok: false, motivo: "limite_outras_pautas", limite: limiteResto, hoje: hojeResto };
  const fracaoCanal = OVC_PAUTAS_RESTANTES_PESOS[publishMethod] ?? (1 / outrosMetodos.length);
  const limiteCanal = Math.max(1, Math.round(limiteResto * fracaoCanal));
  const hojeCanal = await contarHojeMetodos([publishMethod]);
  if (hojeCanal >= limiteCanal) return { ok: false, motivo: "limite_canal_resto", limite: limiteCanal, hoje: hojeCanal };
  return { ok: true };
}

function slugify(t) { return (t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-").replace(/-+/g, "-"); }
function stripTitle(t) { return (t || "").replace(/<[^>]+>/g, "").replace(/\*\*/g, "").replace(/^#+\s*/, "").trim(); }
function plain(html = "") { return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); }
function field(raw, name) { const rx = new RegExp(`^${name}:\\s*([\\s\\S]*?)(?=\\n[A-Z_]+:|\\nCORPO:|$)`, "mi"); return (raw.match(rx)?.[1] || "").trim(); }
function normalizeGeminiXml(s) {
  if (!/<T[IÍ]TULO\b/i.test(s) && !/<CORPO\b/i.test(s)) return s;
  return s
    .replace(/<T[IÍ]TULO[^>]*>([\s\S]*?)<\/T[IÍ]TULO>/gi, (_, v) => `TITULO: ${v.trim()}`)
    .replace(/<META[\s_]TITLE[^>]*>([\s\S]*?)<\/META[\s_]TITLE>/gi, (_, v) => `META_TITLE: ${v.trim()}`)
    .replace(/<FOCO[\s_]KEYWORD[^>]*>([\s\S]*?)<\/FOCO[\s_]KEYWORD>/gi, (_, v) => `FOCO_KEYWORD: ${v.trim()}`)
    .replace(/<SLUG[^>]*>([\s\S]*?)<\/SLUG>/gi, (_, v) => `SLUG: ${v.trim()}`)
    .replace(/<META[\s_]DESCRI[CÇ][AÃ]O[^>]*>([\s\S]*?)<\/META[\s_]DESCRI[CÇ][AÃ]O>/gi, (_, v) => `META_DESCRICAO: ${v.trim()}`)
    .replace(/<CATEGORIA[^>]*>([\s\S]*?)<\/CATEGORIA>/gi, (_, v) => `CATEGORIA: ${v.trim()}`)
    .replace(/<SUBCATEGORIA[^>]*>([\s\S]*?)<\/SUBCATEGORIA>/gi, (_, v) => `SUBCATEGORIA: ${v.trim()}`)
    .replace(/<CORPO\b[^>]*>([\s\S]*?)<\/CORPO[^>]*>/gi, (_, v) => `CORPO:\n${v.trim()}`);
}
function parseOVC(raw) { const txt = normalizeGeminiXml(String(raw || "").replace(/```(?:html|json)?/gi, "").replace(/```/g, "").trim()); return { titulo: field(txt, "TITULO"), meta_title: field(txt, "META_TITLE"), foco_keyword: field(txt, "FOCO_KEYWORD"), slug: field(txt, "SLUG"), meta_descricao: field(txt, "META_DESCRICAO"), categoria: field(txt, "CATEGORIA").toLowerCase(), subcategoria: field(txt, "SUBCATEGORIA"), corpo: (txt.match(/CORPO:\s*([\s\S]*)$/i)?.[1] || "").trim() }; }
function palavras(titulo = "") { return titulo.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(w => w.length >= 5 && !STOP.has(w) && !RECORRENTES.has(w)).slice(0, 10); }
function pautaParecida(titulo, recentes) {
  const novo = new Set(palavras(titulo));
  if (novo.size < 3) return false;
  return (recentes || []).some(t => {
    const antigo = new Set(palavras(t));
    if (antigo.size < 3) return false;
    const inter = [...novo].filter(w => antigo.has(w));
    if (inter.length < 3) return false;
    const jaccard = inter.length / Math.min(novo.size, antigo.size);
    // Dedup com palavra de ação (política/economia): threshold menor
    if (inter.some(w => EVENTO.has(w)) && jaccard >= 0.62) return true;
    // Dedup geral: 3+ palavras comuns com alta sobreposição (inter.length >= 3 cobre artigos curtos)
    // 08/09/2026 — 0.75 → 0.70: confirmado com dado real de produção que 0.75
    // era rígido demais pra paráfrase de IA sobre o MESMO evento. Ex. real:
    // "Alexander Zverev vence Luciano Darderi e avança às quartas do US Open"
    // vs "Zverev vence Darderi, avança às quartas do US Open e fecha quarteto
    // de Majors" (mesmo resultado de partida, ~3h20 de intervalo — não é
    // problema de janela/cap) deu jaccard=0.714, abaixo do corte antigo de
    // 0.75, então NUNCA foi bloqueado — 2 posts publicados sobre o mesmo jogo.
    // NÃO baixado mais que isso: Roberto já vetou explicitamente ir abaixo de
    // 0.55 num threshold Jaccard parecido (Regra #27, core/rss.js) por medo
    // de bloquear cobertura legítima e distinta do mesmo ator recorrente
    // (ex: Lula/Bolsonaro aparecendo várias vezes ao dia em fatos diferentes)
    // — 0.70 mantém margem real dessa linha, só fecha o caso confirmado.
    if (inter.length >= 3 && jaccard >= 0.70) return true;
    return false;
  });
}
function janelaOk() { const br = new Date(Date.now() - 3 * 3600000); const minutos = br.getUTCHours() * 60 + br.getUTCMinutes(); return minutos >= 420 || minutos <= 30; }
// 18/11/2026 — Roberto: "nao é pra gerar conteudo de madrugada em NADA, SO NOS
// HORARIOS QUE MANDEI". O cron do vercel.json tinha 0-2,9-23 (UTC) = 06h-00h BRT
// ativo, mas usa force=true hardcoded na URL, que bypassa janelaOk() por completo —
// e um disparo fora de hora (atraso do agendador da Vercel, chamada manual, etc)
// gerava conteúdo real mesmo durante a pausa. Este é o gate redundante no CÓDIGO,
// independente de force, mesmo padrão já usado pro Instagram (_igAutoDentroDaJanelaAtiva).
// 22/11/2026 — 🔴 Roberto, furioso, com o sistema publicando às 18h51 BRT:
// "o sistema só opera e só gera conteúdo agora... das 6 da manhã às 17 da
// tarde. E acabou. Fora isso, só se eu fizer manualmente." Janela estreitada
// de 06h-00h BRT pra 06h-17h BRT — confirmado com dado real (hora do
// servidor + cron ainda rodando às 18h51 BRT) que a janela antiga nunca
// tinha sido de fato apertada pra isso, só pra 00h-06h. Cron do vercel.json
// (commit isolado, Regra Zero-F) atualizado junto, de 0-2,9-23 pra 9-19 UTC
// = 06h-17h BRT — os dois precisam ficar sempre em sincronia.
function pausaNoturnaAtiva() {
  const br = new Date(Date.now() - 3 * 3600000);
  const minutos = br.getUTCHours() * 60 + br.getUTCMinutes();
  return minutos < 360 || minutos >= 1020; // ativo só 06h-17h BRT (360-1020 min); fora disso, bloqueado
}
function badSourceImageUrl(url) {
  if (!url || url.length < 12) return true;
  const u = url.toLowerCase();
  if (/autor|author|avatar|perfil|profile|headshot|logo|favicon|sprite|icon|placeholder|watermark/.test(u)) return true;
  if (/vector|illustration|ilustra|diagram|infograph|cartoon|drawing|clipart|sketch|template/.test(u)) return true;
  if (/\.(svg|gif|ico|bmp|tiff)(\?|$)/i.test(u)) return true;
  if (/\b(16|32|48|64)x(16|32|48|64)\b/.test(u)) return true;
  return false;
}
function canUseStockImageSearch(titulo, categoria) {
  const cat = slugify(categoria || "");
  const tituloSeguro = slugify(titulo || "").replace(/-/g, " ");
  return STOCK_IMAGE_CATS.has(cat) && !SENSITIVE_IMAGE_RE.test(tituloSeguro);
}
function sourceImageHostSeguro(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    const allowed = [
      'supabase.co',
      'wikimedia.org',
      'wikipedia.org',
      'agenciabrasil.ebc.com.br',
      'imagens.ebc.com.br',
      'gov.br',
      'camara.leg.br',
      'senado.leg.br',
      'bcb.gov.br',
      'stf.jus.br',
      'tse.jus.br',
      'whitehouse.gov',
      'pexels.com',
      'pixabay.com',
      'staticflickr.com',
      'flickr.com'
    ];
    return allowed.some(d => host === d || host.endsWith('.' + d));
  } catch (_) {
    return false;
  }
}
function absolutizeImageUrl(src, base) {
  if (!src) return "";
  try {
    if (src.startsWith("http")) return src;
    const u = new URL(base);
    if (src.startsWith("//")) return u.protocol + src;
    if (src.startsWith("/")) return u.origin + src;
    return new URL(src, u.origin + "/").toString();
  } catch (_) {
    return src || "";
  }
}
async function extractSourceImage(url) {
  if (!url) return "";
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "text/html,application/xhtml+xml"
      }
    });
    clearTimeout(timer);
    if (!res.ok) return "";
    const html = await res.text();
    const candidates = [
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
      /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i,
      /<meta[^>]+property=["']og:image:url["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+itemprop=["']image["'][^>]+content=["']([^"']+)["']/i
    ].map(rx => absolutizeImageUrl(html.match(rx)?.[1] || "", url));
    return candidates.find(img => img && !badSourceImageUrl(img)) || "";
  } catch (_) {
    return "";
  }
}

function validar(content) {
  const erros = [];
  if (!content?.titulo || !content?.corpo) return ["estrutura ausente"];
  if (content?.auditoria_ovc?.startsWith('INCONSISTENCIA')) return ['auditoria reprovada: ' + content.auditoria_ovc];
  content.titulo = stripTitle(content.titulo);
  const corpo = String(content.corpo || "").trim();
  const texto = plain(corpo);
  if (content.titulo.length < 35 || content.titulo.length > 115) erros.push("titulo fora da faixa");
  if (/nova era|desafio[s]? de|impactos de|futuro de/i.test(content.titulo)) erros.push("titulo generico");
  const tcat = `${content.titulo} ${texto}`.toLowerCase();
  if (content.categoria !== "esportes" && /roland garros|futebol|tenis|tênis|campeonato|copa do mundo|libertadores|formula 1|fórmula 1/.test(tcat)) erros.push("categoria incoerente");
  if (texto.length < 2000) erros.push("texto curto");
  if (/\*\*|^##|\n##|TITULO:|META_TITLE:|FOCO_KEYWORD:|META_DESCRICAO:/m.test(corpo)) erros.push("markdown/metadados no corpo");
  const ps = [...corpo.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => plain(m[1]));
  if (ps.length < 5) erros.push("poucos paragrafos");
  if (ps.some(p => p.length > 700)) erros.push("paragrafo longo");
  const baixa = texto.toLowerCase();
  if (VICIO_IA.filter(t => baixa.includes(t)).length > 2) erros.push("cadencia de ia");
  if (/não foi possível|conteúdo insuficiente|não há informações suficientes/i.test(texto)) erros.push("recusa vazou");
  return erros;
}

async function recentes() {
  try {
    // 08/09/2026 — Roberto: "os conteudos estao saindo muito duplicados". Causa
    // raiz real confirmada com dado de produção (não suposição — script de
    // diagnóstico rodou contra as últimas 30h): volume atual é ~16 posts/hora
    // (~480/dia), ou seja ~770 posts numa janela de 48h. O .limit(250) antigo
    // (calibrado numa época de volume bem menor) cobria só ~1/3 da janela —
    // um post publicado há mais de ~15h já tinha sido empurrado pra fora do
    // corte, ficando invisível pro pautaParecida() de qualquer post gerado
    // depois. Casos reais confirmados: "Bernie Ecclestone detido" (19h de
    // intervalo, ~304 posts entre as duas publicações — bem acima do cap
    // antigo) e "Kimi Antonelli vence GP da Itália" (21h39 de intervalo, ~346
    // posts entre elas) nunca chegaram a se comparar. Elevado para 1000 —
    // mesmo teto de página única já usado em outras queries do projeto,
    // margem real sobre o volume atual, sem paginação adicional.
    const { data } = await supabase.from("posts").select("titulo,metrics,user_tags").gte("created_at", new Date(Date.now() - 48 * 3600000).toISOString()).order("created_at", { ascending: false }).limit(1000);
    const titulos = (data || []).map(p => p.titulo).filter(Boolean);
    const sourceTitulos = (data || []).map(p => p.metrics?.source_title).filter(Boolean);
    const kws = (data || []).map(p => p.metrics?.foco_keyword).filter(Boolean).slice(0, 20);
    return { titulos, sourceTitulos, contexto: `Títulos recentes a evitar: ${titulos.slice(0, 25).join(" | ")}\nKeywords recentes: ${kws.join(", ")}` };
  } catch (_) { return { titulos: [], sourceTitulos: [], contexto: "" }; }
}

const CAT_REMAP = {
  tributacao:"economia", tributos:"economia", regulacao:"economia",
  variedades:"brasil-on", seguranca:"brasil-on", defesa:"brasil-on",
  educacao:"brasil-on", investigativo:"brasil-on",
  mercados:"financas", investimentos:"financas", seguros:"financas",
  saude:"brasil-on", carreira:"brasil-on", imoveis:"brasil-on",
  cultura:"brasil-on", religiao:"brasil-on",
  parcerias:"negocios"
};
function remapCat(content) { if (content?.categoria && CAT_REMAP[content.categoria]) content.categoria = CAT_REMAP[content.categoria]; return content; }

// 16/08/2026 — Roberto: matéria "Casas Bahia adia..." foi ao ar (aprovada no
// admin) com a imagem ERRADA — gráfico de ação da Pão de Açúcar (GPA3) em vez
// da foto real da Casas Bahia. Causa raiz: sourceImageHostSeguro() rejeitou a
// imagem real da fonte (infomoney.com.br não está na allowlist), e o código
// caía na busca genérica findImage() — que não garante que a imagem encontrada
// seja da empresa/assunto certo, podendo devolver qualquer coisa remotamente
// relacionada à categoria. Removido esse fallback arriscado por completo: sem
// imagem real e seguem da própria fonte, o artigo segue SEM imagem (nunca com
// imagem possivelmente errada) — mesmo padrão já usado em Brasil ON/Jovem Pan
// Política/Internacional/Outros Esportes (Regra: nunca publicar imagem errada,
// melhor nenhuma).
async function resolverImagem(content, articleImage, hash, start) {
  const sourceImage = !badSourceImageUrl(articleImage) && sourceImageHostSeguro(articleImage) ? articleImage : "";
  if (sourceImage) {
    try {
      const saved = await processAndSaveImage(sourceImage, hash.slice(0, 12), start);
      if (saved) return { url: saved, source: "source_article", original: sourceImage };
    } catch (_) {}
  }
  return { url: null, source: "none", original: "" };
}

async function cleanupTitles(res, body) {
  if (!body.force) return res.status(403).json({ error: "requires force:true" });
  const { data } = await supabase.from("posts").select("id,titulo").like("titulo", "%**%").limit(500);
  let fixedTitles = 0;
  for (const p of data || []) { const clean = stripTitle(p.titulo); if (clean !== p.titulo) { await supabase.from("posts").update({ titulo: clean }).eq("id", p.id); fixedTitles++; } }
  return res.status(200).json({ status: "ok", fixedTitles, fixedContent: 0 });
}

// SISTEMA DE CURTINHAS/PÍLULAS DELETADO POR COMPLETO — 23/08/2026, Roberto:
// "TODAS AS CURTINHAS, PILULAS E O CARALHO A QUATRO... EU JA HAVIA MANDADO
// DELETAR ISSO HA SEMANAS" + "O RADAR DOS ESPORTES DEVERIAM SER MATERIAS
// COMPLETAS E COM IMAGENS, RASPADAS DE FONTES CONFIAVEIS". A antiga
// saveCurtinha() gravava tipo_conteudo="radar"/"pilula" — um formato de post
// paralelo, invisível nas categorias normais e na home, só exibido por
// widgets dedicados (ovc-nichos.js "Notas do Dia", ovc-radar-esporte.js,
// ovc-radar-widget.js). Removida por completo, junto com buildCurtinhaUrl()
// (nunca chamada em lugar nenhum) e o endpoint handleCurtinhas()/
// handleCurtinhasRadar() em api/portal-posts.js e o widget ovc-nichos.js.
//
// Substituída por salvarEsportesRadar() abaixo — mesmo padrão de
// salvarBrasilOn() (matéria PADRÃO completa, tipo_conteudo="padrao",
// publicada direto, aparece normalmente em /esportes/ e na home, igual
// qualquer outro artigo do portal). autoFutebolCurtinhas()/
// autoOutrosEsportesCurtinhas() já raspavam fonte confiável dedicada por
// esporte e já exigiam imagem real da própria matéria antes de publicar
// (ver FONTE_FUTEBOL/FONTE_PARA_ESPORTE abaixo) — só a gravação no banco
// mudou, a raspagem e a exigência de imagem real já eram assim.
//
// 16/08/2026 — Roberto: "NADA PUBLICA AUTOMATICAMENTE, SO BRASIL ON,
// INTERNACIONAIS E POLITICA (...) ALEM DISSO, SO OS RADARES TAMBEM PUBLICAM
// AUTOMATICAMENTE" — regra ainda válida: Radar do Esporte publica direto,
// sem fila de aprovação, igual Brasil ON/Jovem Pan/Internacional.
async function salvarEsportesRadar(content, hash, img, sportLabel) {
  const titulo = stripTitle(content.titulo);
  const comentario_fixado = (content.meta_descricao || "").trim();
  const subSlug = slugify(sportLabel || SUBCAT.esportes);
  const metaTitle = stripTitle(content.meta_title || content.titulo);
  const publishedAt = new Date().toISOString();
  const { data, error } = await supabase.from("posts").insert({
    titulo, conteudo: content.corpo,
    comentario_fixado, imagem: img || null, hash,
    status: "publicado", approved: true, publish_method: "esportes_radar",
    published_at: publishedAt,
    user_tags: JSON.stringify(["esportes"]), subcategoria: sportLabel || SUBCAT.esportes,
    subcategoria_slug: subSlug, collaborators: "[]",
    tipo_conteudo: "padrao",
    metrics: { foco_keyword: content.foco_keyword || "", meta_title: metaTitle, autor_slug: sortearAutorGeral() },
    priority: 0, retry_count: 0, max_retries: 3
  }).select("id").single();
  if (error) return null;
  // DE-PARA Brasil ON — só futebol entra lá (ver core/brasilonMirror.js).
  if (subSlug === "futebol") {
    await mirrorPostToBrasilOn({
      id: data.id, titulo, conteudo: content.corpo, comentario_fixado, imagem: img || null,
      metrics: { meta_title: metaTitle }, user_tags: ["esportes"], subcategoria_slug: subSlug,
      published_at: publishedAt
    });
  }
  await pingIndexingForPost(data.id, titulo, "esportes");
  return { id: data.id, categoria: "esportes", titulo };
}

// ─── GOOGLE INDEXING API — best-effort, silencioso se GOOGLE_INDEXING_SA_JSON ausente ───
// Nunca lança exceção, nunca bloqueia o pipeline. Roberto precisa adicionar a env var
// GOOGLE_INDEXING_SA_JSON no Vercel (JSON da service account) para isto ativar de fato.
function base64url(buf) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function _getIndexingToken() {
  const raw = process.env.GOOGLE_INDEXING_SA_JSON;
  if (!raw) return null;
  let sa;
  try { sa = JSON.parse(raw); } catch (_) { return null; }
  if (!sa.client_email || !sa.private_key) return null;
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = base64url(Buffer.from(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/indexing",
    aud: "https://oauth2.googleapis.com/token",
    iat: now, exp: now + 3600
  })));
  const signingInput = `${header}.${claims}`;
  const signature = base64url(crypto.createSign("RSA-SHA256").update(signingInput).sign(sa.private_key));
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
  } catch (_) { /* best-effort — nunca quebra o pipeline */ }
}
// Mapa simplificado — só as categorias que os 5 canais abaixo publicam direto
// (sem fila de aprovação). Cópia intencional de CAT_PATH (api/article.js) —
// nunca import cruzado entre arquivos api/, convenção já estabelecida do projeto.
const INDEXING_CAT_PATH = { esportes: "esportes", "brasil-on": "brasil-on", politica: "politica", internacional: "internacional", giro: "giro" };
async function pingIndexingForPost(id, titulo, categoria) {
  const catPath = INDEXING_CAT_PATH[categoria] || categoria || "politica";
  const slug = slugify(titulo || "") || "materia";
  const id8 = String(id || "").slice(0, 8);
  const url = `https://www.ovalorcapital.com.br/${catPath}/${slug}-${id8}/`;
  await pingGoogleIndexing(url);
}

// 22/12/2026 — Roberto: "tem que ter assinatura em todas, divida
// percentualmente, entre adriana, eu e a redacao ovc, e claro, os
// colunistas cada um assina a sua...". Colunistas (rewriteColuna()/
// wrapColunaConteudoAuto()) já assinam com o próprio nome DENTRO do
// corpo — intocado, fora do escopo disto aqui.
//
// Pra matéria COMUM (não-coluna), achado real lendo api/article.js e
// public/js/internal-page-v2.js ANTES de mexer: toda página de artigo já
// mostra uma linha de autor fixa ("Redação OVC · {data}") tanto na
// metaLine quanto no JSON-LD — só que hardcoded, nunca variava. A
// assinatura certa é VARIAR ESSA LINHA JÁ EXISTENTE, nunca injetar um
// parágrafo novo dentro de content.corpo: (1) TRAVA #5 do MASTER_PROMPT
// proíbe autorreferência no corpo gerado; (2) a extração de legenda do
// Instagram (extractCaptionBodyAndHashtags, api/manage.js) já tem um
// guard pra ignorar um 1º bloco "Redação OVC" no corpo — ou seja, esse
// padrão já existiu um dia dentro do corpo e foi varrido de lá de
// propósito; reintroduzir geraria duplicação visível (metaLine + corpo +
// assinatura fixa do Instagram, todos dizendo a mesma coisa de 3 jeitos
// diferentes). Fix real: sorteia por peso QUEM assina, grava só o slug em
// metrics.autor_slug — api/article.js e internal-page-v2.js leem esse
// campo pra trocar "Redação OVC" pelo nome sorteado na metaLine/JSON-LD;
// buildInstagramCaption() (api/manage.js) faz o mesmo na assinatura do
// Instagram. Pesos default — ajustar se Roberto pedir outro split:
const ASSINATURA_GERAL_PESOS = [
  { slug: "redacao-ovc", peso: 50 },
  { slug: "roberto-terrasan", peso: 30 },
  { slug: "adriana-ferreira", peso: 20 }
];
function sortearAutorGeral() {
  const total = ASSINATURA_GERAL_PESOS.reduce((s, o) => s + o.peso, 0);
  let r = Math.random() * total;
  for (const o of ASSINATURA_GERAL_PESOS) { if (r < o.peso) return o.slug; r -= o.peso; }
  return "redacao-ovc";
}

async function inserir(content, hash, img, tipo = "padrao", extraMetrics = {}) {
  const metaDesc = (content.meta_descricao || "").replace(/\*\*/g, "").trim();
  const cat = CATS.has(content.categoria) ? content.categoria : "economia";
  const sub = content.subcategoria || SUBCAT[cat] || "Geral";
  const { data, error } = await supabase.from("posts").insert({
    titulo: stripTitle(content.titulo), conteudo: content.corpo, comentario_fixado: metaDesc, imagem: img, hash,
    status: "pendente", approved: false, publish_method: "portal", published_at: null,
    user_tags: JSON.stringify([cat]), subcategoria: sub, subcategoria_slug: slugify(sub), collaborators: "[]",
    metrics: { foco_keyword: content.foco_keyword || "", seo_slug: content.slug || "", meta_descricao: metaDesc, meta_title: stripTitle(content.meta_title || content.titulo), tipo_conteudo: tipo, autor_slug: sortearAutorGeral(), ...extraMetrics },
    priority: tipo === "manual" ? 1 : 0, retry_count: 0, max_retries: 3
  }).select().single();
  if (error) throw error;
  return data;
}

// ═══════════════════════════════════════════════════════════════════════════
// ENGRENAGEM DE REESCRITA POR LINK — 24/09/2026, Roberto Terrasan: "Quero que
// voce construa uma engrenagem para que eu insira um link de instagram ou de
// site, a engrenagem deve ser capaz de capturar imagem e o video e fazer o
// processo que ja temos para os reels de instagram. esta engrenagem deve nao
// apenas fazer isso, mas ler e reescrever a materia, nao importa o tipo ou o
// tamanho." + "nesta nova ferramenta quem determina o que vai, é apenas EU,
// nao havera automacao de sistema buscando nada. só ira confeccionar o que
// eu mandar e inserir de link".
//
// 100% sob demanda — SEM cron, SEM candidato descoberto sozinho (ver
// handleLinkManual abaixo, chamado direto pelo dispatcher antes até do gate
// de automacaoAtiva()/janelaOk(), mesmo padrão já usado por action=
// buscar_imagem/cleanup_titles/video_de_url logo acima em handler()) — só
// processa o link exato que vier no corpo da requisição, nunca busca nada
// por conta própria.
//
// TEXTO/IMAGEM: scrape() (core/scraper.js) já cobre Instagram de graça — a
// "Tentativa 3" dele (og:title+og:description quando o texto extraído por
// seletor de artigo é curto demais) é exatamente o caminho que toda página
// pública do Instagram cai, sem precisar de nenhum scraper dedicado.
// REESCRITA: rewritePortal()/validarBrasilOn() — 18/12/2026, Roberto, de
// forma explícita e repetida: "Esse prompt vai rodar em 100% do portal" —
// o MASTER_PROMPT passou a ser usado também aqui (era rewriteBrasilOn,
// kernel próprio, antes dessa data). validarBrasilOn() continua sendo o
// validador (lenient, sem exigir 2000+ chars como validar()), só sem mais
// exigir a assinatura "Redação OVC"/hashtags que o MASTER_PROMPT proíbe.
// VÍDEO: mesmo mecanismo de fila que o Brasil ON já usa (ver
// enfileirarReelSeHouver acima) — link direto de Instagram/YouTube vira
// source_kind correspondente (baixado só pelo runner via yt-dlp); qualquer
// outro site tem a própria página verificada por vídeo embutido
// (descobrirVideoGenerico, core/linkCapture.js).
// PUBLICAÇÃO: sempre cai como pendente (status:"pendente", approved:false)
// — mesma Regra Zero-D de sempre, Roberto revisa/aprova no admin antes de
// ir ao ar, exatamente como manual() (a ferramenta de URL genérica já
// existente) já faz.
// 25/09/2026 — Roberto: "só tem do bacci porque nao funcionou captura de
// instagram nem youtube" + "vamos criar ambas as opcoes". Teste real (runner
// do GitHub, sem login): Instagram devolve página vazia e o yt-dlp recebe
// "empty media response"; YouTube devolve só o texto genérico do site e o
// yt-dlp recebe "Sign in to confirm you're not a bot". Duas saídas:
// (1) MANUAL — o admin manda body.texto (legenda/texto colado) e,
//     opcionalmente, body.video_hospedado (arquivo que ele subiu pro nosso
//     Storage). Processa na hora.
// (2) AUTOMÁTICA — link de Instagram/YouTube SEM texto vira um pedido
//     (config LINK_JOB__*). O runner (instagram-auto.yml, job
//     capturar_links) usa os cookies da conta de apoio (secret
//     YTDLP_COOKIES), lê legenda/título/capa, baixa o vídeo, sobe pro
//     Storage e chama link_manual de novo com job_key + texto + vídeo.
// Link de Instagram/YouTube nunca é mais raspado direto (o texto genérico
// do YouTube passava no piso de 60 chars e arriscava a IA inventar matéria).
const LINK_JOB_PREFIX = "LINK_JOB__";
const VIDEO_STORAGE_PREFIX = "https://yntwvfcxjardzafdqanj.supabase.co/storage/v1/object/public/post-videos/";
function _linkTokenOk(req, body) {
  const auth = String(req.headers?.authorization || "").replace(/^Bearer\s+/i, "").trim();
  const supplied = auth || body?.token || "";
  return !!supplied && String(supplied) === String(CRON_TOKEN);
}
async function _lerLinkJob(key) {
  const { data } = await supabase.from("config").select("key,value").eq("key", key).limit(1);
  const row = data && data[0];
  if (!row) return null;
  try { return JSON.parse(row.value || "{}"); } catch (_) { return null; }
}
async function _gravarLinkJob(key, job) {
  await supabase.from("config").update({ value: JSON.stringify(job), updated_at: new Date().toISOString() }).eq("key", key);
}
// 12/11/2026 — extra.video_only: fonte marcada como "só vídeo" (robô de
// TikTok, TIKTOK_ROBO_CONTAS) — ver handleLinkManual abaixo, nunca cria
// matéria de portal sem vídeo real, e o post criado com vídeo nunca pode
// ser aprovado como artigo (ver handleApprovePortal, api/manage.js).
async function _criarLinkJob(link, categoria, extra = {}) {
  const key = `${LINK_JOB_PREFIX}${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const job = { link, categoria, status: "pending", attempts: 0, created_at: new Date().toISOString(), ...extra };
  const { error } = await supabase.from("config").insert({ key, value: JSON.stringify(job) });
  if (error) throw error;
  return key;
}
async function _finalizarLinkJob(key, ok, info) {
  try {
    if (ok) { await supabase.from("config").delete().eq("key", key); return; }
    const job = (await _lerLinkJob(key)) || {};
    await _gravarLinkJob(key, { ...job, status: "error", error: String(info || "falha").slice(0, 400), failed_at: new Date().toISOString() });
  } catch (_) {}
}

// Runner pede os pedidos pendentes. peek:true só conta, sem reservar.
async function handleLinkJobsPendentes(req, res, body) {
  if (!_linkTokenOk(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  // 18/11/2026 — gate original (ver histórico): durante a pausa, nunca marca
  // nada como "processing" nem entrega trabalho de DESCOBERTA AUTOMÁTICA
  // (robô de TikTok/Instagram) ao runner — "sistema todo deve ser travado...
  // em NADA" (Roberto). peek:true também respeita pra não acender badge de
  // pendência sugerindo que algo vai rodar sozinho à noite.
  // 20/11/2026 — 🔴 CORRIGIDO: essa regra bloqueava também o job que o
  // próprio Roberto criou colando um link manualmente no admin ("Novo
  // link"/"Em lote") — confirmado com caso real: 2 links de TikTok colados
  // por ele às 04h50 BRT (fora da automação) ficaram presos em "Na fila"
  // até 06h00, mesmo handleLinkManual já documentando desde 23/10/2026 que
  // a submissão manual "funciona mesmo com AUTOMATION desligado ou fora da
  // janela... de propósito". O próprio comentário de 18/11 já previa essa
  // distinção ("o sistema so deve produzir conteudos se forem MANUAIS e se
  // eu FIZER MANUALMENTE") — só nunca foi aplicada aqui. Fix: durante a
  // pausa, filtra por job — descoberta automática (sem origem:"manual",
  // robô de TikTok/Instagram) continua bloqueada; link colado por Roberto
  // (_filaAutomaticaSocial, origem:"manual") passa direto, a qualquer hora.
  //
  // 09/12/2026 — 🔴 BUG REAL CONFIRMADO: Roberto, furioso, "mesmo eu
  // pausando, o sistema continua capturando videos... ele nao acata meus
  // comandos". `pausado` aqui SÓ considerava a pausa noturna automática
  // (00h-06h) — nenhum dos botões manuais de pausa do admin (Interruptor
  // Geral/SISTEMA_LIGADO, Captura de Reels/REELS_CAPTURA_ENABLED,
  // Automação/AUTOMATION) era checado. Resultado real: jobs de descoberta
  // automática (robô TikTok/Instagram) já na fila continuavam sendo
  // entregues ao runner e capturados/montados DURANTE O DIA, mesmo com
  // qualquer um desses botões desligado — exatamente o oposto do que os
  // comentários de 18/11 e 19/11 acima já diziam ser a intenção ("sistema
  // todo deve ser travado... em NADA" / "nao quero isso rodando o tempo
  // todo"). Fix: pausado agora soma os 3 botões manuais aos da automação
  // (automacaoAtiva() já embute o Interruptor Geral/SISTEMA_LIGADO),
  // mantendo intacta a exceção pra link colado manualmente (origem:"manual"
  // continua passando a qualquer hora, com qualquer botão desligado).
  const pausado = pausaNoturnaAtiva() || !(await automacaoAtiva()) || !(await reelsCapturaLigada());
  // 20/11/2026 — 🔴 causa raiz real de "nada sai da fila, fica tudo 'Na
  // fila' pra sempre" (confirmado com dado real: 1.712 pedidos acumulados,
  // alguns com 10 dias, todos status:pending/attempts:0 — nunca sequer
  // tentados uma vez). Dois problemas reais juntos:
  // 1) .limit(50) SEM .order() — Postgres não garante nenhuma ordem
  //    estável sem ORDER BY explícito; com o backlog bem maior que 50,
  //    um pedido antigo podia nunca cair dentro da janela de 50 que o
  //    banco decide devolver. Fix: .order("key") — a chave começa com o
  //    timestamp em ms (LINK_JOB__<ms>_<rand>), então ordenar por chave
  //    = ordenar por idade real, sempre processando o mais antigo primeiro.
  // 2) só 3 por rodada — rendia perto de nada contra um backlog de milhares
  //    (robô de TikTok + robô de Instagram, 16 contas no total, + Roberto
  //    colando link manualmente). Subido pra 10 (mesmo teto já usado em
  //    "Em lote" no admin) — ainda cabe tranquilo nos 20min de timeout do
  //    job (cada vídeo real leva segundos, não minutos).
  const { data, error } = await supabase.from("config").select("key,value").like("key", `${LINK_JOB_PREFIX}%`).order("key", { ascending: true }).limit(400);
  if (error) return res.status(500).json({ ok: false, error: error.message });
  const staleBefore = Date.now() - 30 * 60 * 1000;
  const jobs = [];
  for (const row of data || []) {
    let job; try { job = JSON.parse(row.value || "{}"); } catch (_) { continue; }
    const stale = job.status === "processing" && Date.parse(job.processing_at || 0) < staleBefore;
    if (job.status !== "pending" && !stale) continue;
    if (pausado && job.origem !== "manual") continue;
    jobs.push({ key: row.key, job });
  }
  if (body?.peek === true) return res.status(200).json({ ok: true, count: jobs.length, pausado_madrugada: pausado });
  const out = [];
  for (const { key, job } of jobs.slice(0, 10)) {
    const path = `link-capture/${key.replace(/[^a-zA-Z0-9_-]/g, "")}.mp4`;
    let upload = null;
    try {
      const { data: signed } = await supabase.storage.from("post-videos").createSignedUploadUrl(path, { upsert: true });
      if (signed?.signedUrl) upload = { upload_url: signed.signedUrl, public_url: supabase.storage.from("post-videos").getPublicUrl(path).data.publicUrl };
    } catch (_) {}
    await _gravarLinkJob(key, { ...job, status: "processing", processing_at: new Date().toISOString(), attempts: Number(job.attempts || 0) + 1 });
    out.push({ key, link: job.link, categoria: job.categoria, ...(upload || {}) });
  }
  return res.status(200).json({ ok: true, jobs: out });
}

// 26/09/2026 — robô do TikTok do Metrópoles (Roberto: "o ideal seria que o
// nosso sistema capturasse 100% de todos os Reels que o Metrópoles postar...
// postou lá, já captura"). O runner lista os vídeos recentes do perfil e,
// para cada
// vídeo novo, cria o MESMO pedido de captura de quando Roberto cola o link
// na Reescrita por Link: o runner baixa o vídeo + legenda, a IA reescreve e
// a matéria cai como PENDENTE, com o Reel montado (enquadramento automático
// do Metrópoles). Nada é publicado sem Roberto aprovar.
// 10/11/2026 — Roberto: "habilite estas fontes para captura de videos" + 7
// perfis novos. Generalizado de 1 conta fixa pra uma lista — categoria é um
// palpite meu por conta (contexto público de cada perfil), não confirmado
// por Roberto; ele corrige trocando o valor aqui se alguma estiver errada.
const TIKTOK_ROBO_CONTAS = {
  metropolesoficial: "brasil-on",
  g1: "brasil-on",
  reinaldogottino: "esportes",
  sbtnews: "brasil-on",
  revista_veja: "politica",
  plenonews: "politica",
  cnnbrasil: "brasil-on",
  profdanuzioneto: "brasil-on"
};
const TIKTOK_ROBO_MARCA = "TIKTOK_ROBO_TT__";
// 20/11/2026 — Roberto: "Encontre uma forma do nosso sistema conseguir
// capturar videos do instagram. isso agora passa a ser a sua prioridade."
// Mesmos veículos/categorias do robô de TikTok acima — é o mesmo motivo:
// perfis que publicam alto volume de vídeo curto diariamente. A conta de
// captura (instagram-private-api, config IG_CAPTURA_CONTA — já cadastrada
// e logada pra Reescrita por Link de um link avulso, ver
// scripts/instagram-login.mjs) também sabe LISTAR o feed recente de um
// perfil (ig.feed.user) — não só buscar 1 post por código. Quem lista é o
// runner (instagram-auto.yml, job capturar_links,
// scripts/instagram-robo-descobrir.mjs), que manda a lista aqui, uma conta
// por chamada — mesmo padrão do robô de TikTok, nunca a Vercel (login
// automatizado numa function serverless sem estado persistente reloga a
// cada chamada, aumentando ainda mais o risco já real de bloqueio/desafio
// da conta — ver aviso no topo do script do runner).
const INSTAGRAM_ROBO_MARCA = "INSTAGRAM_ROBO_IG__";
// Mesma idade máxima e mesmo espírito da regra intocável do TikTok acima
// ("nao pode capturar nada repetido") — aplicado aqui por consistência de
// design, não por ordem explícita de Roberto sobre o Instagram especificamente.
// 🔒 10/11/2026 — Roberto: "nao pode capturar nada repetido! entao, a
// idade deve ser preservada como unica regra intocavel." — NUNCA remover
// este filtro, mesmo que outra regra de exclusão de captura seja pedida
// pra sair no futuro. É a única das 4 regras originais que ele mandou
// manter (as outras 3 — pausa noturna, teto por rodada, corte de 45MB —
// foram removidas no mesmo dia, ver histórico git).
const TIKTOK_ROBO_IDADE_MAX_MS = 3 * 3600 * 1000;
// Teste real (26/09): a listagem de perfil do tikwm cai numa verificação
// anti-robô (Cloudflare) tanto da Vercel quanto do runner; o yt-dlp com
// "--impersonate chrome" lista o perfil a partir do runner. Então quem lista
// é o runner (instagram-auto.yml, job capturar_links) e manda a lista aqui,
// uma conta por chamada (body.user identifica qual).
// 10/11/2026 — Roberto: "tire as regras que excluem a captura de videos",
// depois corrigido na mesma sessão: idade volta (ver comentário acima).
// Continuam removidos: pausa noturna 00h-06h BRT (esta função só LISTA e
// enfileira, não gera conteúdo com IA — a janela não protegia cota
// nenhuma, só deixava passar vídeo sem necessidade) e o teto de 4
// capturas novas por conta por rodada (o yt-dlp já limita a listagem a 15
// vídeos/conta — sem o teto, tudo que for novo E recente entra de uma
// vez; a marcação "já visto" segue garantindo que nada é capturado 2x).
async function handleMetropolesTiktokRegistrar(req, res, body) {
  if (!_linkTokenOk(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  if (!(await automacaoAtiva())) return res.status(200).json({ ok: true, generated: 0, info: "automacao_geral_desligada" });
  // 09/12/2026 — botão dedicado "🎬 Captura de Reels" (REELS_CAPTURA_ENABLED)
  // nunca parava a DESCOBERTA de vídeo novo aqui, só a renderização em
  // handleReelsRenderJob — robô continuava marcando/enfileirando vídeos
  // novos com o botão desligado. Ver reelsCapturaLigada() acima.
  if (!(await reelsCapturaLigada())) return res.status(200).json({ ok: true, generated: 0, info: "captura_de_reels_pausada" });
  // 18/11/2026 — Roberto, furioso, com print real do admin mostrando posts
  // criados às 03h36-04h11 BRT: "nao é pra gerar conteudo de madrugada em
  // NADA... o sistema so deve produzir conteudos se forem manuais e se eu
  // FIZER MANUALMENTE". Reverte a decisão de 10/11/2026 ("tire a pausa
  // noturna daqui, não protege cota nenhuma") — confirmado com dado real
  // (TIKTOK_ROBO_TT__* marcando descoberta a cada ~15min a noite toda, posts
  // reais batendo exatamente com os horários do print) que este robô é a
  // causa raiz: discovery+enqueue 24h sem nenhum gate de horário. Agora
  // bloqueado igual aos outros 8 canais automáticos (pausaNoturnaAtiva()).
  if (pausaNoturnaAtiva()) return res.status(200).json({ ok: true, generated: 0, info: "pausado_madrugada" });
  const user = String(body.user || "metropolesoficial").toLowerCase().replace(/[^a-z0-9._]/g, "");
  const categoria = TIKTOK_ROBO_CONTAS[user] || "brasil-on";
  const videos = Array.isArray(body.videos) ? body.videos.slice(0, 40) : [];
  return autoMetropolesTiktok(req, res, { ...body, user, categoria, videos });
}
async function autoMetropolesTiktok(req, res, body) {
  const user = body.user || "metropolesoficial";
  const categoria = body.categoria || "brasil-on";
  const videos = body.videos || [];
  const agora = Date.now();
  const recentes = videos
    .map(v => ({ id: String(v.id || ""), criado: Number(v.timestamp || 0) * 1000, titulo: String(v.title || "").slice(0, 80) }))
    .filter(v => /^\d{10,25}$/.test(v.id) && v.criado > 0 && agora - v.criado <= TIKTOK_ROBO_IDADE_MAX_MS)
    .sort((a, b) => b.criado - a.criado);
  if (!recentes.length) return res.status(200).json({ ok: true, generated: 0, info: "nenhum_video_recente", user, listados: videos.length });

  // Já visto pelo robô, já colado por Roberto, ou já na fila de captura?
  const ids = recentes.map(v => v.id);
  const vistos = new Set();
  const { data: marcas } = await supabase.from("config").select("key").in("key", ids.map(id => TIKTOK_ROBO_MARCA + id));
  (marcas || []).forEach(m => vistos.add(m.key.slice(TIKTOK_ROBO_MARCA.length)));
  // 02/12/2026 — também consulta os arquivos mensais (ver
  // _comprimirMarcasRoboAntigas): ID comprimido 7+ dias atrás nunca pode
  // parecer "novo" de novo.
  (await _marcasArquivadasRobo(TIKTOK_ROBO_MARCA)).forEach(id => vistos.add(id));
  const { data: jaPosts } = await supabase.from("posts").select("metrics").or(ids.map(id => `metrics->>fonte_link_manual.ilike.*${id}*`).join(",")).limit(50);
  (jaPosts || []).forEach(p => { const l = String(p?.metrics?.fonte_link_manual || ""); ids.forEach(id => { if (l.includes(id)) vistos.add(id); }); });
  const { data: jobs } = await supabase.from("config").select("value").like("key", `${LINK_JOB_PREFIX}%`).limit(200);
  (jobs || []).forEach(j => { ids.forEach(id => { if (String(j.value || "").includes(id)) vistos.add(id); }); });

  const novos = recentes.filter(v => !vistos.has(v.id));
  if (body.dry === "1" || body.dry === true) return res.status(200).json({ ok: true, dry: true, user, listados: videos.length, recentes: recentes.length, novos });
  const criados = [];
  for (const v of novos) {
    const link = `https://www.tiktok.com/@${user}/video/${v.id}`;
    try {
      await supabase.from("config").insert({ key: TIKTOK_ROBO_MARCA + v.id, value: new Date().toISOString() });
      criados.push({ id: v.id, job_key: await _criarLinkJob(link, categoria, { video_only: true }), titulo: v.titulo });
    } catch (_) {}
  }
  if (criados.length) {
    await dispararReelsWorkflowAgora();
    await log("info", `[tiktok-robo] @${user}: ${criados.length} vídeo(s) novo(s) enviados pra captura (categoria: ${categoria})`);
  }
  return res.status(200).json({ ok: true, generated: criados.length, user, listados: videos.length, recentes: recentes.length, criados });
}

// 20/11/2026 — robô de descoberta automática de vídeo novo no Instagram
// (ver comentário em INSTAGRAM_ROBO_MARCA acima). Mesma estrutura de
// handleMetropolesTiktokRegistrar/autoMetropolesTiktok, só troca o id
// numérico do TikTok pelo código (shortcode) do post/reel do Instagram.
async function handleInstagramRoboRegistrar(req, res, body) {
  if (!_linkTokenOk(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  if (!(await automacaoAtiva())) return res.status(200).json({ ok: true, generated: 0, info: "automacao_geral_desligada" });
  // 09/12/2026 — mesmo fix do robô de TikTok acima (ver comentário lá) —
  // botão dedicado "🎬 Captura de Reels" também precisa parar a descoberta.
  if (!(await reelsCapturaLigada())) return res.status(200).json({ ok: true, generated: 0, info: "captura_de_reels_pausada" });
  // Mesma regra de 18/11/2026 já aplicada ao robô de TikTok (nunca gerar
  // conteúdo de madrugada sem ação manual de Roberto) — esta função só
  // lista e enfileira, mas o pedido dele foi "sistema todo", sem exceção.
  if (pausaNoturnaAtiva()) return res.status(200).json({ ok: true, generated: 0, info: "pausado_madrugada" });
  const user = String(body.user || "").toLowerCase().replace(/[^a-z0-9._]/g, "");
  const categoria = TIKTOK_ROBO_CONTAS[user] || "brasil-on";
  const videos = Array.isArray(body.videos) ? body.videos.slice(0, 40) : [];
  return autoInstagramRobo(req, res, { ...body, user, categoria, videos });
}
async function autoInstagramRobo(req, res, body) {
  const user = body.user || "";
  const categoria = body.categoria || "brasil-on";
  const videos = body.videos || [];
  const agora = Date.now();
  const recentes = videos
    .map(v => ({ id: String(v.code || "").trim(), criado: Number(v.timestamp || 0) * 1000, titulo: String(v.title || "").slice(0, 80) }))
    .filter(v => /^[A-Za-z0-9_-]{5,15}$/.test(v.id) && v.criado > 0 && agora - v.criado <= TIKTOK_ROBO_IDADE_MAX_MS)
    .sort((a, b) => b.criado - a.criado);
  if (!recentes.length) return res.status(200).json({ ok: true, generated: 0, info: "nenhum_video_recente", user, listados: videos.length });

  // Já visto pelo robô, já colado por Roberto, ou já na fila de captura?
  const ids = recentes.map(v => v.id);
  const vistos = new Set();
  const { data: marcas } = await supabase.from("config").select("key").in("key", ids.map(id => INSTAGRAM_ROBO_MARCA + id));
  (marcas || []).forEach(m => vistos.add(m.key.slice(INSTAGRAM_ROBO_MARCA.length)));
  // 02/12/2026 — também consulta os arquivos mensais (ver
  // _comprimirMarcasRoboAntigas): ID comprimido 7+ dias atrás nunca pode
  // parecer "novo" de novo.
  (await _marcasArquivadasRobo(INSTAGRAM_ROBO_MARCA)).forEach(id => vistos.add(id));
  const { data: jaPosts } = await supabase.from("posts").select("metrics").or(ids.map(id => `metrics->>fonte_link_manual.ilike.*${id}*`).join(",")).limit(50);
  (jaPosts || []).forEach(p => { const l = String(p?.metrics?.fonte_link_manual || ""); ids.forEach(id => { if (l.includes(id)) vistos.add(id); }); });
  const { data: jobs } = await supabase.from("config").select("value").like("key", `${LINK_JOB_PREFIX}%`).limit(200);
  (jobs || []).forEach(j => { ids.forEach(id => { if (String(j.value || "").includes(id)) vistos.add(id); }); });

  const novos = recentes.filter(v => !vistos.has(v.id));
  if (body.dry === "1" || body.dry === true) return res.status(200).json({ ok: true, dry: true, user, listados: videos.length, recentes: recentes.length, novos });
  const criados = [];
  for (const v of novos) {
    const link = `https://www.instagram.com/p/${v.id}/`;
    try {
      await supabase.from("config").insert({ key: INSTAGRAM_ROBO_MARCA + v.id, value: new Date().toISOString() });
      criados.push({ id: v.id, job_key: await _criarLinkJob(link, categoria, { video_only: true }), titulo: v.titulo });
    } catch (_) {}
  }
  if (criados.length) {
    await dispararReelsWorkflowAgora();
    await log("info", `[instagram-robo] @${user}: ${criados.length} vídeo(s) novo(s) enviados pra captura (categoria: ${categoria})`);
  }
  return res.status(200).json({ ok: true, generated: criados.length, user, listados: videos.length, recentes: recentes.length, criados });
}

// 02/12/2026 — compressão periódica, sem perda de informação, das marcas
// de dedup dos robôs de TikTok/Instagram (TIKTOK_ROBO_TT__*/
// INSTAGRAM_ROBO_IG__*). Pedido explícito de Roberto, após o incidente
// real de 01/12/2026 (Supabase Nano saturado — a tabela `config` chegou a
// 14.845 linhas, boa parte marcas permanentes acumulando 1 linha por
// vídeo descoberto, pra sempre, sem nenhuma limpeza): "Tem de haver uma
// maneira de a cada periodo de X DIAS o sistema comprimir isso... voce
// que é o responsável técnico por garantir minhas necessidades." E,
// repetido mid-turn no mesmo incidente, como prioridade absoluta: "nao
// posso perder informacoes, nem perder materias publicadas no portal,
// isso é sua prioridade."
//
// Por isso NUNCA deleta uma marca sem antes escrever (e CONFIRMAR, com
// uma releitura real) o mesmo ID num arquivo mensal — e só comprime, não
// deleta, quem já tem 7+ dias (margem de segurança enorme: a única janela
// em que uma marca precisa mesmo ser consultada de novo é de até 3h,
// TIKTOK_ROBO_IDADE_MAX_MS, porque só vídeo com <3h de idade entra no
// filtro `recentes` dos dois robôs acima — depois disso o ID nunca mais
// aparece numa lista pra ser comparado contra `vistos`). Confirmado por
// leitura de código que o campo `value` (timestamp ISO) destas marcas
// NUNCA é lido por nenhuma checagem de dedup — só a KEY importa
// (`.select("key")` nos dois robôs) — logo comprimir sem preservar o
// timestamp exato de cada ID não perde nenhuma funcionalidade real, só
// a granularidade (que nunca foi usada).
//
// ❌ NUNCA trocar isto por um .upsert(...,{onConflict:"key"}) no arquivo
//    mensal — a coluna `key` de `config` não tem constraint unique real
//    (bug já documentado dezenas de vezes neste projeto). Sempre
//    select-then-update-or-insert.
const ROBO_ARQUIVO_SUFIXO = "_ARQUIVO__"; // TIKTOK_ROBO_TT__ -> TIKTOK_ROBO_TT_ARQUIVO__2026-12
const ROBO_COMPRESSAO_IDADE_MIN_MS = 7 * 24 * 3600 * 1000; // só comprime marca com 7+ dias

function _roboPrefixoArquivo(prefixoMarca) {
  return prefixoMarca.replace(/__$/, ROBO_ARQUIVO_SUFIXO);
}

// Lida pelos dois robôs ANTES de decidir "já visto" — soma ao Set os IDs
// já arquivados (compactados), além dos que ainda estão como marca
// individual. Sem isto, comprimir uma marca abriria uma janela real de
// recaptura — o que violaria a regra intocável de Roberto ("nao pode
// capturar nada repetido").
async function _marcasArquivadasRobo(prefixoMarca) {
  const prefixoArquivo = _roboPrefixoArquivo(prefixoMarca);
  const vistos = new Set();
  try {
    const { data } = await supabase.from("config").select("value").like("key", `${prefixoArquivo}%`).limit(500);
    (data || []).forEach(row => {
      try {
        const arr = JSON.parse(row.value || "[]");
        if (Array.isArray(arr)) arr.forEach(id => vistos.add(String(id)));
      } catch (_) {}
    });
  } catch (_) {}
  return vistos;
}

async function _comprimirMarcasRoboAntigas(prefixoMarca) {
  const prefixoArquivo = _roboPrefixoArquivo(prefixoMarca);
  const agora = Date.now();
  const limite = agora - ROBO_COMPRESSAO_IDADE_MIN_MS;

  // 1) Lê TODAS as marcas individuais deste robô, paginando — nunca
  // confiar num único .select sem .range(), o PostgREST trunca em 1000
  // silenciosamente sem isso (bug já documentado neste projeto).
  const todas = [];
  const PAGE = 1000;
  for (let from = 0; from < 2000000; from += PAGE) {
    const { data, error } = await supabase
      .from("config")
      .select("key,value")
      .like("key", `${prefixoMarca}%`)
      .not("key", "like", `${prefixoArquivo}%`)
      .range(from, from + PAGE - 1);
    if (error) return { prefixo: prefixoMarca, erro: error.message };
    if (!data || !data.length) break;
    todas.push(...data);
    if (data.length < PAGE) break;
  }

  // 2) Separa só as "velhas o suficiente pra comprimir" — valor
  // corrompido/ausente trata como "agora" (não comprime ainda, fica pra
  // a próxima rodada automaticamente, nunca perde o ID por isso).
  const candidatas = [];
  for (const row of todas) {
    const ts = Date.parse(row.value || "");
    const quando = Number.isFinite(ts) ? ts : agora;
    if (quando <= limite) candidatas.push({ key: row.key, id: row.key.slice(prefixoMarca.length), quando });
  }
  if (!candidatas.length) return { prefixo: prefixoMarca, total: todas.length, candidatas: 0, comprimidas: 0, meses: [] };

  // 3) Agrupa por mês (YYYY-MM, UTC) pra virar 1 linha de arquivo por mês.
  const porMes = new Map();
  for (const c of candidatas) {
    const mes = new Date(c.quando).toISOString().slice(0, 7);
    if (!porMes.has(mes)) porMes.set(mes, []);
    porMes.get(mes).push(c);
  }

  const relatorioMeses = [];
  const chavesParaApagar = [];
  for (const [mes, itens] of porMes) {
    const chaveArquivo = `${prefixoArquivo}${mes}`;
    const { data: existenteRows, error: errLer } = await supabase
      .from("config").select("value").eq("key", chaveArquivo).limit(1);
    if (errLer) { relatorioMeses.push({ mes, erro: errLer.message, comprimidos: 0 }); continue; }
    const existente = existenteRows && existenteRows[0];

    let idsExistentes = [];
    let parseFalhou = false;
    if (existente && existente.value) {
      try {
        const parsed = JSON.parse(existente.value);
        if (Array.isArray(parsed)) idsExistentes = parsed;
        else parseFalhou = true;
      } catch (_) { parseFalhou = true; }
    }
    if (parseFalhou) {
      // Nunca arrisca sobrescrever um arquivo existente que não conseguimos
      // interpretar — melhor deixar este mês de fora da compressão agora
      // (marcas individuais continuam intactas, nada se perde) do que
      // arriscar substituir dado real por engano.
      relatorioMeses.push({ mes, erro: "arquivo_existente_ilegivel_preservado", comprimidos: 0 });
      continue;
    }

    const idsNovos = itens.map(i => i.id);
    const idsFinal = Array.from(new Set([...idsExistentes, ...idsNovos]));
    const valorFinal = JSON.stringify(idsFinal);

    let errEscrita;
    if (existente) ({ error: errEscrita } = await supabase.from("config").update({ value: valorFinal }).eq("key", chaveArquivo));
    else ({ error: errEscrita } = await supabase.from("config").insert({ key: chaveArquivo, value: valorFinal }));
    if (errEscrita) { relatorioMeses.push({ mes, erro: errEscrita.message, comprimidos: 0 }); continue; }

    // 4) CONFIRMA de verdade (releitura real) que a escrita pegou e contém
    // todos os IDs novos antes de apagar qualquer marca individual — a
    // ordem escrever+confirmar→apagar nunca pode se inverter.
    const { data: confirma } = await supabase.from("config").select("value").eq("key", chaveArquivo).limit(1);
    let idsConfirmados = [];
    try { idsConfirmados = JSON.parse((confirma && confirma[0] && confirma[0].value) || "[]"); } catch (_) {}
    const todosConfirmados = idsNovos.every(id => idsConfirmados.includes(id));
    if (!todosConfirmados) {
      relatorioMeses.push({ mes, erro: "confirmacao_pos_escrita_falhou_nada_apagado", comprimidos: 0 });
      continue; // marcas individuais deste mês continuam intactas, nada apagado
    }

    relatorioMeses.push({ mes, comprimidos: itens.length });
    chavesParaApagar.push(...itens.map(i => i.key));
  }

  // 5) Só agora apaga as marcas individuais já confirmadas arquivadas, em
  // lotes pequenos (CHUNK=200 — bem abaixo do limite de URL já documentado
  // neste projeto pra DELETE .in() com muitas chaves).
  let apagadas = 0;
  const CHUNK = 200;
  for (let i = 0; i < chavesParaApagar.length; i += CHUNK) {
    const chunk = chavesParaApagar.slice(i, i + CHUNK);
    const { error } = await supabase.from("config").delete().in("key", chunk);
    if (!error) apagadas += chunk.length;
  }

  return { prefixo: prefixoMarca, total: todas.length, candidatas: candidatas.length, comprimidas: apagadas, meses: relatorioMeses };
}

async function handleComprimirRobosAntigo(req, res) {
  const [tiktok, instagram] = await Promise.all([
    _comprimirMarcasRoboAntigas(TIKTOK_ROBO_MARCA),
    _comprimirMarcasRoboAntigas(INSTAGRAM_ROBO_MARCA)
  ]);
  const erro = [tiktok, instagram].some(r => r.erro || (r.meses || []).some(m => m.erro));
  await log("info", `[compressao-robos] TikTok: ${tiktok.comprimidas || 0} marcas comprimidas (de ${tiktok.total || 0}). Instagram: ${instagram.comprimidas || 0} (de ${instagram.total || 0}).`);
  return res.status(200).json({ ok: !erro, tiktok, instagram });
}

async function handleLinkJobFalhou(req, res, body) {
  if (!_linkTokenOk(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const key = String(body.job_key || "");
  if (!key.startsWith(LINK_JOB_PREFIX)) return res.status(400).json({ ok: false, error: "job_key invalido" });
  await _finalizarLinkJob(key, false, body.error);
  return res.status(200).json({ ok: true });
}

// 23/10/2026 — Roberto: "tem uma fila enorme de links la parados, nao faco
// ideia do que tem ali..... deeta tudo, deixa os videos apenas do que ja
// foi publicado". Limpeza da fila que ficou acumulada (provável efeito
// colateral da rajada de disparos já corrigida acima). Apaga TODOS os
// pedidos de captura pendentes (LINK_JOB__*) e remove vídeo/template de
// Reel de qualquer post que ainda não publicou o Reel de verdade no
// Instagram. Reel já publicado já zera video_url sozinho (ver
// handleIgAutoPublish/handleReelsAutoPublish em api/manage.js) — então
// qualquer post ainda com vídeo/template aqui é, por definição, algo que
// nunca chegou a publicar. Idempotente: pode rodar de novo sem efeito
// colateral se a fila já estiver limpa.
function _parseMetricsMaybe(value) {
  if (value && typeof value === "object") return value;
  try { return JSON.parse(value || "{}"); } catch (_) { return {}; }
}
async function handleLinkJobsLimparTudo(req, res, body) {
  if (!_linkTokenOk(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });

  const { count: jobCount, error: jobsErr } = await supabase.from("config").select("key", { count: "exact", head: true }).like("key", `${LINK_JOB_PREFIX}%`);
  if (jobsErr) return res.status(500).json({ ok: false, error: "falha ao contar pedidos: " + jobsErr.message });
  // 23/10/2026 — BUG REAL: a fila tinha centenas de pedidos; apagar via
  // .in("key", jobKeys) com a lista inteira virou um DELETE com query
  // string gigante — Postgres/PostgREST recusou com 400 Bad Request. Fix:
  // apaga direto pelo mesmo filtro LIKE já usado pra contar, nunca pela
  // lista de chaves — query de tamanho fixo, não importa quantas linhas
  // batem.
  if (jobCount) {
    const { error: delErr } = await supabase.from("config").delete().like("key", `${LINK_JOB_PREFIX}%`);
    if (delErr) return res.status(500).json({ ok: false, error: "falha ao apagar pedidos: " + delErr.message });
  }

  const [{ data: comVideo, error: e1 }, { data: comTemplate, error: e2 }] = await Promise.all([
    supabase.from("posts").select("id,titulo,metrics").not("video_url", "is", null).limit(2000),
    supabase.from("posts").select("id,titulo,metrics").not("metrics->instagram_reel_template", "is", null).limit(2000)
  ]);
  if (e1 || e2) return res.status(500).json({ ok: false, error: "falha ao listar posts com video: " + (e1 || e2).message });

  const candidatos = new Map();
  for (const p of [...(comVideo || []), ...(comTemplate || [])]) candidatos.set(p.id, p);

  const limpos = [];
  for (const p of candidatos.values()) {
    const metrics = _parseMetricsMaybe(p.metrics);
    const tpl = metrics.instagram_reel_template;
    if (tpl?.status === "discarded" && !metrics.instagram_reel) continue; // já limpo pelo próprio sistema (Reel já publicado)
    delete metrics.instagram_reel_template;
    delete metrics.instagram_reel;
    const { error } = await supabase.from("posts").update({ video_url: null, metrics, updated_at: new Date().toISOString() }).eq("id", p.id);
    if (!error) limpos.push({ id: p.id, titulo: p.titulo });
  }

  await log("info", `[link-jobs] limpeza manual: ${jobCount || 0} pedido(s) apagado(s), ${limpos.length} video(s) removido(s)`);
  return res.status(200).json({ ok: true, pedidos_removidos: jobCount || 0, videos_removidos: limpos.length, titulos: limpos.map((l) => l.titulo).slice(0, 80) });
}

// 26/09/2026 — conta de captura do Instagram (usuário/senha digitados por
// Roberto no admin → config IG_CAPTURA_CONTA). Só o runner (token de cron)
// lê; a sessão de login fica em IG_CAPTURA_SESSAO pra não logar toda vez
// (login repetido faz o Instagram pedir verificação).
async function _lerConfigJson(key) {
  const { data } = await supabase.from("config").select("value").eq("key", key).limit(1);
  try { return data && data[0] ? JSON.parse(data[0].value || "null") : null; } catch (_) { return null; }
}
async function handleLinkCapturaConta(req, res, body) {
  if (!_linkTokenOk(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const conta = (await _lerConfigJson("IG_CAPTURA_CONTA")) || {};
  const session = await _lerConfigJson("IG_CAPTURA_SESSAO");
  if (!conta.username || !conta.password) return res.status(200).json({ ok: false, error: "sem_conta" });
  return res.status(200).json({ ok: true, username: conta.username, password: conta.password, session: session || null });
}
async function handleLinkCapturaSessao(req, res, body) {
  if (!_linkTokenOk(req, body)) return res.status(401).json({ ok: false, error: "unauthorized" });
  const value = JSON.stringify(body.session || null);
  const { data } = await supabase.from("config").select("key").eq("key", "IG_CAPTURA_SESSAO").limit(1);
  if (data && data.length) await supabase.from("config").update({ value, updated_at: new Date().toISOString() }).eq("key", "IG_CAPTURA_SESSAO");
  else await supabase.from("config").insert({ key: "IG_CAPTURA_SESSAO", value });
  return res.status(200).json({ ok: true });
}

async function handleLinkManual(req, res, body) {
  const jobKey = String(body.job_key || "");
  if (jobKey) {
    if (!_linkTokenOk(req, body) || !jobKey.startsWith(LINK_JOB_PREFIX)) return res.status(401).json({ ok: false, error: "unauthorized" });
    // Envolve a resposta pra fechar o pedido (sucesso apaga, erro grava o motivo).
    const origJson = res.json.bind(res);
    res.json = (payload) => {
      _finalizarLinkJob(jobKey, payload?.ok === true, payload?.error).finally(() => origJson(payload));
      return res;
    };
  }
  const link = String(body.link || "").trim();
  if (!link) return res.status(400).json({ ok: false, error: "link obrigatorio" });
  try { new URL(link); } catch (_) { return res.status(400).json({ ok: false, error: "link invalido" }); }
  const categoria = CATS.has(String(body.categoria || "").toLowerCase()) ? String(body.categoria).toLowerCase() : "brasil-on";
  // Instagram/YouTube/TikTok: só o runner consegue baixar (ver core/linkCapture.js).
  const social = precisaDoRunner(link);
  const textoManual = String(body.texto || "").trim();
  const videoHospedado = String(body.video_hospedado || "").trim();
  // 12/11/2026 — Roberto, urgente: "aquelas novas fontes é só para videos".
  // O robô de TikTok (TIKTOK_ROBO_CONTAS/autoMetropolesTiktok) marca o job
  // com video_only:true na criação (ver _criarLinkJob). Lido aqui do
  // próprio registro do job (nunca do que o runner ecoa de volta no body
  // — a fonte da verdade é o que o SERVIDOR gravou, não o que o cliente
  // manda) pra decidir: sem vídeo nenhum capturado, nada é criado no
  // portal (nem pendente); com vídeo, o post é marcado video_only em
  // metrics (ver abaixo) e handleApprovePortal (api/manage.js) bloqueia
  // ele de virar matéria publicada pra sempre, mesmo que alguém aprove
  // por engano na fila normal.
  // 30/11/2026 — distingue submissão manual de Roberto (prioridade real na
  // montagem do Reel, bypassa a pausa noturna) de descoberta automática dos
  // robôs (TikTok/Instagram — nunca prioridade, respeita a pausa). SEM
  // jobKey, esta é sempre uma chamada síncrona e direta do admin (Roberto
  // usando "Reescrita por Link" agora, com ou sem jobKey nenhum criado antes
  // — nunca o robô, que sempre passa por um LINK_JOB). COM jobKey, só é
  // manual se o próprio job foi criado com origem:"manual" (ver
  // _filaAutomaticaSocial acima — nunca setado pelos robôs em _criarLinkJob).
  let jobVideoOnly = false;
  let jobOrigemManual = !jobKey;
  if (jobKey) {
    try {
      const jobData = await _lerLinkJob(jobKey);
      jobVideoOnly = !!jobData?.video_only;
      jobOrigemManual = jobData?.origem === "manual";
    } catch (_) {}
  }
  if (jobVideoOnly && !videoHospedado) {
    return res.status(422).json({ ok: false, error: "video_only: nenhum video capturado para esta fonte — nada foi criado no portal." });
  }
  if (videoHospedado && !videoHospedado.startsWith(VIDEO_STORAGE_PREFIX)) {
    return res.status(400).json({ ok: false, error: "video_hospedado precisa estar no nosso Storage" });
  }

  // 23/10/2026 — Roberto: "LINK QUE EU ENVIO MANUALMENTE NAO PODE DAR
  // ERRO!". Pra link social (Instagram/YouTube/TikTok) submetido direto por
  // ele (nunca quando já veio de um job do runner, jobKey presente — aí é
  // falha do próprio pedido, tratada em _finalizarLinkJob/handleLinkJobFalhou,
  // não rejeição da submissão dele), QUALQUER falha depois deste ponto (texto
  // curto, reescrita da IA fora do ar, reprovado na validação, erro ao
  // salvar) cai no mesmo caminho robusto de fila automática em vez de
  // mostrar erro — o runner loga na conta de apoio e pega legenda/vídeo
  // reais de verdade (mesmo mecanismo que já existe pro caso "sem texto"
  // logo abaixo). Nunca estende pra link genérico (site qualquer, não
  // social) — o runner (scripts/capture-link-jobs.mjs) só sabe baixar
  // Instagram/YouTube/TikTok; enfileirar um link de site comum lá cairia no
  // branch do YouTube por engano e falharia de outro jeito, sem ganho real.
  async function _filaAutomaticaSocial(infoExtra) {
    // 20/11/2026 — origem:"manual" é o que faz handleLinkJobsPendentes
    // entregar este pedido ao runner mesmo durante a pausa 00h-06h BRT —
    // nunca setado pelo robô de TikTok/Instagram (autoMetropolesTiktok/
    // autoInstagramRobo chamam _criarLinkJob direto, sem essa flag).
    const key = await _criarLinkJob(link, categoria, { origem: "manual" });
    await dispararReelsWorkflowAgora();
    return res.status(200).json({ ok: true, queued: true, job_key: key, info: infoExtra });
  }

  // Opção automática: Instagram/YouTube sem texto vira pedido pro runner.
  if (social && !textoManual && !jobKey) {
    try { return await _filaAutomaticaSocial(); }
    catch (e) { return res.status(500).json({ ok: false, error: "falha ao criar pedido de captura: " + (e?.message || e) }); }
  }

  const a = social ? { title: "", text: "", image: "" } : await scrape(link, { allowCompetitorImage: true, timeout: 10000 });
  const tituloFonte = String(body.titulo_fonte || "").trim() || a.title || "";
  const sourceText = textoManual
    ? [tituloFonte, textoManual].filter(Boolean).join("\n\n").trim()
    : [a.title, a.text].filter(Boolean).join("\n\n").trim();
  // 24/09/2026 — BUG REAL CONFIRMADO por Roberto: 2 links de Instagram
  // diferentes deram o MESMO resultado fabricado ("Instagram passa por
  // instabilidade nesta data"). Causa raiz, confirmada com teste real
  // (fetch cru do HTML): esse Reel específico devolveu HTTP 200 mas SEM
  // nenhuma tag og:title/og:description/og:image — só a casca genérica do
  // app React do Instagram, <title>Instagram</title>. scrape() então
  // retornava a.title="Instagram" e a.text="" — sourceText virava só a
  // palavra "Instagram" (9 chars, NÃO vazio — passava no guard antigo
  // `if (!sourceText)`), e a IA, com praticamente nenhuma informação real,
  // INVENTAVA uma matéria plausível a partir disso. Mesma entrada quase-
  // vazia em ambos os testes → mesma fabricação nos dois. Fix: exige um
  // mínimo real de conteúdo (60 chars — mesmo piso já usado por
  // validarBrasilOn nos outros canais) antes de sequer chamar a IA; abaixo
  // disso, falha honesto em vez de fabricar. Instagram não expor
  // og:tags/texto pra Reels acessados sem sessão logada é um padrão real
  // e conhecido — não é bug pontual desse link.
  // 23/10/2026 — Roberto: "nao precisa travar isso para reels, essa regra é
  // so pra feed" (sobre o mínimo de 60 chars). O piso de 60 chars acima foi
  // criado pro caso de link SEM vídeo (vira matéria de feed/artigo — aí sim
  // precisa de conteúdo real pra IA não fabricar do zero). Reel é
  // diferente: o vídeo é o conteúdo de verdade, a legenda é só
  // complemento — TikTok em particular costuma vir com legenda curtíssima
  // (às vezes só um emoji), e isso é normal, não sinal de fabricação. Pra
  // link social (Instagram/YouTube/TikTok, sempre destinado a Reel nesta
  // ferramenta) com vídeo já hospedado OU com qualquer texto real (não
  // vazio), segue direto pra reescrita — só bloqueia aqui no caso
  // degenerado de ficar sem absolutamente nada (nem texto, nem vídeo).
  const temVideoOuTextoReal = social && (videoHospedado || sourceText);
  if (!temVideoOuTextoReal && (!sourceText || sourceText.length < 60)) {
    if (social && !jobKey) {
      try { return await _filaAutomaticaSocial("sem conteudo capturado ainda — enfileirado para captura automatica"); }
      catch (e) { return res.status(500).json({ ok: false, error: "falha ao criar pedido de captura: " + (e?.message || e) }); }
    }
    if (!social) {
      return res.status(422).json({
        ok: false,
        error: textoManual ? "texto colado curto demais (minimo 60 caracteres) — cole a legenda/texto completo da noticia. Nada foi salvo." : "nao foi possivel extrair conteudo real desse link — nada foi salvo, pra nao inventar noticia a partir de quase nada. Cole a legenda/texto no campo de texto e tente de novo."
      });
    }
    return res.status(422).json({ ok: false, error: "nenhum texto ou video capturado desse link — nada foi salvo." });
  }

  let content;
  try {
    content = await rewritePortal(sourceText, tituloFonte, "");
  } catch (e) {
    if (social && !jobKey) {
      try { return await _filaAutomaticaSocial("reescrita indisponivel agora — enfileirado para nova tentativa automatica"); }
      catch (_) {}
    }
    return res.status(502).json({ ok: false, error: "falha na reescrita: " + (e?.message || e) });
  }
  // 19/11/2026 — Roberto, furioso, com prints reais do admin: conteúdo
  // descoberto pelo robô de TikTok saía SEMPRE com a categoria da conta de
  // origem (TIKTOK_ROBO_CONTAS — ex: @reinaldogottino sempre "esportes"),
  // mesmo quando o vídeo não tinha nada a ver com esporte. Confirmado real
  // no banco: "Criança de 7 anos é esquecida dentro de avião" e "Capivara
  // é resgatada..." (os dois com fonte_link_manual batendo com o perfil
  // @reinaldogottino) foram publicados como esportes/Futebol — `categoria`
  // aqui era sempre o palpite por conta, nunca o assunto real do vídeo.
  // Fix: BRASILON_KERNEL agora pede CATEGORIA real (ver core/ai_portal.js)
  // — pro conteúdo descoberto pelo robô (jobVideoOnly — nenhuma escolha
  // humana envolvida), usa a classificação real da IA, que já leu o texto/
  // legenda de verdade; só cai pro palpite da conta se a IA não devolver
  // nada válido. Submissão MANUAL de Roberto (sem jobVideoOnly — ele
  // escolheu a categoria de propósito no admin) continua respeitando a
  // escolha dele sem exceção — nunca "corrigida" por baixo dele.
  const categoriaIa = remapCat(content).categoria;
  content.categoria = (jobVideoOnly && CATS.has(categoriaIa)) ? categoriaIa : categoria;
  content.subcategoria = SUBCAT[content.categoria] || "Geral";
  const erros = validarBrasilOn(content);
  if (erros.length) {
    if (social && !jobKey) {
      try { return await _filaAutomaticaSocial("reprovado na 1a tentativa — enfileirado para nova tentativa automatica"); }
      catch (_) {}
    }
    return res.status(422).json({ ok: false, error: "reprovado na validacao: " + erros.join(", ") });
  }

  const titulo = stripTitle(content.titulo);
  const comentario_fixado = (content.meta_descricao || "").trim();
  const metaTitle = stripTitle(content.meta_title || content.titulo);
  const hash = crypto.createHash("md5").update(link + "_link_manual_" + Date.now()).digest("hex");
  const imagemFonte = a.image || String(body.imagem_url || "").trim();
  // 08/12/2026 — mesmo fix de autoEconomia(): skipVision:true era no-op.
  // Reescrita por Link também usa allowCompetitorImage:true (ver scrape()
  // acima) e salva como pendente, mas o preview no admin já expõe a imagem
  // antes de Roberto revisar — geminiVision:true evita a surpresa.
  const img = /^https?:\/\//i.test(imagemFonte)
    ? await processAndSaveImage(imagemFonte, hash.slice(0, 12), Date.now(), { watermarkLabel: "", geminiVision: true })
    : null;

  const { data, error } = await supabase.from("posts").insert({
    titulo, conteudo: content.corpo,
    comentario_fixado, imagem: img || null, hash,
    status: "pendente", approved: false, publish_method: "link_manual",
    // 19/11/2026 — mesmo fix de categoria acima: user_tags precisa refletir
    // content.categoria (o valor FINAL já resolvido, possivelmente corrigido
    // pela IA), nunca a variável `categoria` original (palpite por conta) —
    // sem isso, o post ficava arquivado sob a categoria errada mesmo com
    // subcategoria/content.categoria já certos, já que user_tags é o campo
    // real que decide onde a matéria aparece no site (ver histórico do
    // projeto: "a posse real de um post é user_tags, não publish_method").
    user_tags: JSON.stringify([content.categoria]), subcategoria: content.subcategoria,
    subcategoria_slug: slugify(content.subcategoria), collaborators: "[]",
    tipo_conteudo: "padrao",
    metrics: { foco_keyword: content.foco_keyword || "", meta_title: metaTitle, fonte_link_manual: link, autor_slug: sortearAutorGeral(), ...(jobVideoOnly ? { video_only: true } : {}) },
    priority: 1, retry_count: 0, max_retries: 3
  }).select("id").single();
  if (error) {
    if (social && !jobKey) {
      try { return await _filaAutomaticaSocial("falha ao salvar na 1a tentativa — enfileirado para nova tentativa automatica"); }
      catch (_) {}
    }
    return res.status(500).json({ ok: false, error: "falha ao salvar: " + error.message });
  }

  let videoDetectado = null;
  try {
    let video = null;
    if (videoHospedado) video = { kind: "hosted", url: videoHospedado };
    else if (!social) {
      if (/(^|\.)baccinoticias\.com\.br$/i.test(new URL(link).hostname)) video = await descobrirPaginaVideoBacci(link).catch(() => null);
      // Globo (g1, ge, globoplay): o vídeo fica protegido; o runner baixa
      // com yt-dlp a partir do código achado na página.
      if (!video && ehGlobo(link)) video = await descobrirVideoGlobo(link);
      if (!video) video = await descobrirVideoGenerico(link);
    }
    const enfileirado = await enfileirarReelSeHouver(data.id, video, "link_manual", { prioridade: jobOrigemManual });
    if (enfileirado) videoDetectado = video.kind;
  } catch (_) {}

  return res.status(200).json({
    ok: true, id: data.id, titulo, imagem_capturada: !!img, video_detectado: videoDetectado, status: "pendente"
  });
}

async function manual(req, res, rec) {
  const { url, texto, categoria = "economia", subcategoria = "", image_url, image_query } = req.body || {};
  let sourceText = texto || "", sourceTitle = "", articleImage = "";
  if (url) { const a = await scrape(url); sourceText = a.text || ""; sourceTitle = a.title || ""; articleImage = a.image || await extractSourceImage(url); }
  if (!sourceText || sourceText.length < 300) return res.status(400).json({ error: "Fonte curta demais para reescrita editorial segura" });
  const cat = CATS.has(categoria) ? categoria : "economia";
  const content = remapCat(await rewritePortal(sourceText, sourceTitle, rec.contexto));
  content.categoria = cat;
  content.subcategoria = subcategoria || SUBCAT[cat] || "Geral";
  const erros = validar(content);
  if (erros.length) return res.status(422).json({ status: "reprovado", generated: 0, erros });
  const hash = crypto.createHash("md5").update((url || texto).slice(0, 300) + "_manual").digest("hex");
  const resolvedImage = image_url
    ? { url: image_url, source: "manual_url", original: image_url }
    : await resolverImagem(content, articleImage, hash, Date.now());
  let img = resolvedImage.url;
  if (!img && image_query && canUseStockImageSearch(image_query, cat)) img = await findImage(image_query, cat);
  const post = await inserir(content, hash, img, "manual", {
    source_url: url || "",
    source_title: sourceTitle || "",
    source_image_url: articleImage || "",
    image_strategy: img ? (resolvedImage.source || "query_fallback") : "none",
    image_original_url: resolvedImage.original || ""
  });
  return res.status(200).json({ status: "ok", generated: 1, id: post.id, titulo: post.titulo, modo: "manual_pendente" });
}

async function autoMaterias(req, res, rec) {
  const start = Date.now();
  const body = req.body || {};
  // Limite diário de 80 conteúdos (excluindo curtinhas/copa que têm fluxo próprio)
  const MAX_DIA = 80;
  const hoje = await contarHoje();
  if (hoje >= MAX_DIA) return res.status(200).json({ status: "limite_diario_atingido", limite: MAX_DIA, hoje, generated: 0 });
  if (pausaNoturnaAtiva()) return res.status(200).json({ status: "pausado_madrugada", janela: "06h-17h BRT", tipo: "materias", generated: 0 });
  const cotaOvc = await cotaOvcDisponivel("portal");
  if (!cotaOvc.ok) return res.status(200).json({ status: "limite_diario_atingido", tipo: "materias", ...cotaOvc, generated: 0 });
  const cat = CATS.has(String(body.categoria || "").toLowerCase()) ? String(body.categoria).toLowerCase() : PRIORIDADE[Math.floor(Math.random() * PRIORIDADE.length)];
  const [prio, geral] = await Promise.all([getNewsByCategoria(cat), getNews()]);
  const seen = new Set();
  // 21/08/2026 — Roberto: "ESPORTES É SÓ DENTRO DE ESPORTES. VOCE PRECISA GARANTIR ISSO"
  // (conteúdo de esportes vazando pra economia/financas/brasil-on). Causa real: quando
  // cat==="esportes" mas o pool específico (prio) vinha vazio, o fallback abaixo usava o
  // pool GERAL do portal inteiro (geral) mesmo assim — misturando notícia de qualquer
  // assunto com o kernel de reescrita de esportes (rewriteEsportes). NUNCA usar o pool
  // geral pra esportes — sem candidato específico, esta rodada simplesmente não gera nada
  // em vez de arriscar contaminação de categoria.
  const baseNews = prio.length ? prio : (cat === "esportes" ? [] : geral);
  const news = baseNews.filter(i => i?.link && !seen.has(i.link) && seen.add(i.link)).slice(0, 40);
  // Batch hash check (Bug #51 fix) — 1 query for all news instead of 1 per article
  const allHashes = news.map(i => crypto.createHash("md5").update(i.link + "_portal").digest("hex"));
  const existingHashes = new Set();
  for (let i = 0; i < allHashes.length; i += 100) {
    const chunk = allHashes.slice(i, i + 100);
    const { data: batchDup } = await supabase.from("posts").select("hash").in("hash", chunk);
    (batchDup || []).forEach(p => existingHashes.add(p.hash));
  }
  const debug = { sem_fonte: 0, duplicado: 0, reprovado: 0, erro: 0, erros: [] };
  for (let ni = 0; ni < news.length; ni++) {
    const item = news[ni];
    if (Date.now() - start > 8500) break;
    const hash = allHashes[ni];
    if (existingHashes.has(hash)) { debug.duplicado++; continue; }
    // Dedup de fonte: bloqueia mesmo evento de fontes diferentes antes de scrape+IA
    if (pautaParecida(item.title || "", rec.sourceTitulos)) { debug.duplicado++; continue; }
    try {
      const a = await scrape(item.link);
      const sourceText = [a.text, item.description, item.title].filter(Boolean).join("\n\n").trim();
      if (sourceText.length < 400) { debug.sem_fonte++; continue; }
      const gerador = cat === "esportes" ? rewriteEsportes : rewritePortal;
      const content = remapCat(await gerador(sourceText, item.title || a.title || "", rec.contexto));
      // GARANTIA (21/08/2026, Roberto): a notícia-fonte veio exclusivamente do pool
      // específico de esportes (getNewsByCategoria("esportes"), nunca do pool geral —
      // ver fix acima em baseNews) e foi reescrita com o kernel de esportes
      // (rewriteEsportes). Categoria nunca pode vazar pra outra, mesmo que a IA
      // classifique diferente por causa de viés econômico do texto (ex: transferência,
      // salário, patrocínio) — esportes é sempre esportes.
      if (cat === "esportes") content.categoria = "esportes";
      // 08/12/2026 — Roberto, com dado real: "isso está acontecendo em
      // praticamente TODAS as categorias, não era apenas em negócios".
      // Confirmado: artigo de psicologia/sorteio tagueado "negocios",
      // mercado financeiro tagueado "tecnologia", julgamento criminal
      // tagueado "familia" — tudo vindo deste pipeline geral, sem nenhuma
      // trava além da de esportes acima. Autorizado por Roberto, nesta
      // conversa, acrescentar CATEGORIA_CONFIRMADA ao MASTER_PROMPT (ver
      // comentário completo em core/ai_portal.js) — a própria IA, já com o
      // corpo pronto, se autoverifica se a categoria escolhida é mesmo a
      // do assunto real, não de uma palavra isolada ou menção de passagem.
      if (content.relevante === false) {
        debug.reprovado++;
        if (debug.erros.length < 5) debug.erros.push(`categoria_nao_confirmada: ${content.categoria}`);
        continue;
      }
      const erros = validar(content);
      if (erros.length) { debug.reprovado++; if (debug.erros.length < 5) debug.erros.push(erros.join(", ")); continue; }
      if (pautaParecida(content.titulo, rec.titulos)) { debug.duplicado++; continue; }
      // Anti-race: verifica títulos salvos nos últimos 10min (race condition entre Rodada 1 e Rodada 2)
      try {
        const { data: freshTits } = await supabase.from("posts").select("titulo").gte("created_at", new Date(Date.now() - 10 * 60000).toISOString());
        if (freshTits?.length && pautaParecida(content.titulo, freshTits.map(p => p.titulo))) { debug.duplicado++; continue; }
      } catch (_) {}
      const auditResult = auditarArtigo(content.titulo, content.corpo, content.categoria);
      if (!auditResult.aprovado) { debug.reprovado++; if (debug.erros.length < 5) debug.erros.push(`auditoria(${auditResult.nota}): ${auditResult.violacoes.join("; ")}`); continue; }
      const sourceImage = a.image || await extractSourceImage(item.link);
      const resolvedImage = await resolverImagem(content, sourceImage, hash, start);
      const img = resolvedImage.url;
      const post = await inserir(content, hash, img, "padrao", {
        source_url: item.link || "",
        source_title: item.title || a.title || "",
        source_image_url: sourceImage || "",
        image_strategy: img ? resolvedImage.source : "none",
        image_original_url: resolvedImage.original || ""
      });
      await log("info", `[materias] gerado: ${content.titulo?.slice(0,60)} | cat:${content.categoria} | img:${!!img}`);
      return res.status(200).json({ status: "ok", generated: 1, id: post.id, titulo: post.titulo, categoria: content.categoria, subcategoria: content.subcategoria, imagem: !!img });
    } catch (e) { debug.erro++; if (debug.erros.length < 5) debug.erros.push(e.message); }
  }
  return res.status(200).json({ status: "no_valid_news", generated: 0, categoria: cat, debug });
}

// HISTÓRICO — Pílula genérica (autoCurtinhas), Radar da Copa (autoCopaCurtinhas) e o
// classificador pareceFutebol()/RADAR_ESPORTES_FUTEBOL_KW (que só servia pra decidir
// "radar" vs "pilula" dentro do sistema de curtinhas) foram TODOS deletados por completo
// em 23/08/2026 — Roberto: "TODAS AS CURTINHAS, PILULAS E O CARALHO A QUATRO... EU JA
// HAVIA MANDADO DELETAR ISSO HA SEMANAS". Já estavam inalcançáveis pelo dispatcher desde
// 21/08 e 28/07 respectivamente, mas o código continuava no arquivo. Ver comentário acima
// de salvarEsportesRadar() para o que substituiu o sistema de curtinhas do Radar do Esporte.

// MINUTO OVC — DELETADO em 21/08/2026 — Roberto: "DELETA TUDO ISSO IMEDIATAMENTE... nao
// quero resquicio de codigo no sistema do ovc". Toda a lógica (MINUTO_FONTES_CONFIAVEIS,
// MINUTO_ASSUNTO_KW, assuntoFinanceiro(), MINUTO_MAX_IDADE_MS, isUltimaHora(),
// autoMinutoOVC()) foi removida junto com o dispatcher, o endpoint de leitura
// (handleCurtinhasMinuto() em api/portal-posts.js) e as 4 páginas de destino
// (/minuto/, /dolar-hoje/, /selic-hoje/, /ibovespa-hoje/) — ver CLAUDE.md para o
// histórico completo. Roberto pediu manter e priorizar o Radar do Esporte/Futebol
// (ver comentários em pipeline-cron.yml), NÃO confundir os dois sistemas.

// ATIVADO — 28/07/2026 — Roberto: Radar do Futebol (Brasileirão A/B, Libertadores, Sul-Americana)
// Substitui o Radar da Copa, mesmo padrão automático de geração.
// FONTE_FUTEBOL — 08/08/2026 — Roberto: "EU NAO QUERO FONTES MISTURADAS, PARA NAO HAVER
// DUPLICACOES. QUIERO FONTE ESPECIFICA DAQUELE ESPORTE PLUIGADA EM CADA UM". Antes deste fix
// o pool de candidatos era [esportes (34 fontes, incluindo as 30 dedicadas aos OUTROS 6
// esportes) + geral (getNews(), TODO o portal — Folha, G1, Estadão, sites de tecnologia etc.)]
// filtrado só por keyword. Ou seja: qualquer fonte do portal inteiro podia virar "notícia de
// futebol" bastasse mencionar "Brasileirão" de passagem, e as fontes dedicadas de outros
// esportes (NBA.com, Motorsport.com F1...) entravam no mesmo pool. Fix: restringe o pool de
// futebol às 4 fontes historicamente dominadas por futebol na prática (ver comentário em
// core/rss.js linha ~115) — nenhuma fonte de fora dessa lista específica de futebol entra.
//
// 🔴 INCIDENTE 12/08/2026 — Radar do Esporte (aba Futebol) travado desde 07/08/2026 22:08.
// Causa raiz confirmada com evidência real (curl direto nas 4 URLs, não suposição):
// as 4 URLs de FONTE_FUTEBOL em core/rss.js estavam TODAS mortas ao mesmo tempo —
// GE Globo (https://ge.globo.com/rss/ge.xml) HTTP 404, ESPN Brasil
// (https://www.espn.com.br/rss/) HTTP 202 com 0 bytes, Lance!
// (https://www.lance.com.br/rss.xml) HTTP 410 Gone, GaúchaZH
// (https://gauchazh.clicrbs.com.br/rss.xml) HTTP 404. `fetchFeed()` engole o erro/HTML de
// erro silenciosamente (retorna [] sem lançar), então `autoFutebolCurtinhas()` sempre via
// candidates:0 sem nenhum log de falha visível — só sintoma era o widget parado no ar.
// Fix: GE Globo tem um endpoint alternativo VIVO e testado (200 OK, 92 itens, conteúdo do
// dia) — https://ge.globo.com/rss/ge/futebol/ — trocado em core/rss.js. ESPN Brasil, Lance!
// e GaúchaZH continuam sem substituto funcional encontrado (RSS descontinuado nesses 3
// sites); mantidos no Set por ora — se algum dia voltarem a existir, plugam automaticamente
// sem precisar mexer aqui de novo. Com só a GE Globo já viva, o Radar do Futebol volta a gerar.
const FONTE_FUTEBOL = new Set(["GE Globo", "ESPN Brasil", "Lance!", "GaúchaZH"]);
async function autoFutebolCurtinhas(req, res, rec) {
  const start = Date.now();
  const body = req.body || {};
  const count = Math.min(parseInt(body.count) || 2, 4);
  // 29/09/2026 — teto diário compartilhado com outros_esportes (mesmo
  // publish_method="esportes_radar") — ver comentário em limiteEsportesDiario().
  const limiteEsportes = await limiteEsportesDiario();
  const hojeEsportes = await contarHoje("esportes_radar");
  if (hojeEsportes >= limiteEsportes) {
    return res.status(200).json({ status: "limite_diario_atingido", tipo: "futebol_jornal", limite: limiteEsportes, hoje: hojeEsportes, generated: 0 });
  }
  if (pausaNoturnaAtiva()) return res.status(200).json({ status: "pausado_madrugada", janela: "06h-17h BRT", tipo: "esportes_radar", generated: 0 });
  const cotaOvc = await cotaOvcDisponivel("esportes_radar");
  if (!cotaOvc.ok) return res.status(200).json({ status: "limite_diario_atingido", tipo: "futebol_jornal", ...cotaOvc, generated: 0 });
  const FUTEBOL_KW = [
    'campeonato brasileiro', 'brasileirão', 'brasileirao', 'série a', 'serie a',
    'série b', 'serie b', 'libertadores', 'sul-americana', 'sulamericana',
    'copa sul-americana', 'copa libertadores', 'rodada do brasileirão',
    'tabela do brasileirão', 'artilheiro do brasileirão', 'copa libertadores da américa'
  ];
  // Bug real confirmado 08/08/2026 (Roberto flagrou 3 posts "Flamengo Conquista Hexacampeonato..."):
  // o post nem era de futebol, era de GINÁSTICA ARTÍSTICA ("...no Brasileiro de Ginástica
  // Artística Feminina") — mas "campeonato brasileiro"/"brasileiro" são termos genéricos que
  // QUALQUER modalidade usa para nomear seu campeonato nacional, não são exclusivos de futebol.
  // Fix: exclui explicitamente qualquer item que mencione outra modalidade, mesmo que também
  // bata uma keyword de futebol — sem isso, "Campeonato Brasileiro de X" pra qualquer X vazava
  // pro Radar do Futebol (que por design — Regra Zero-I — é EXCLUSIVO de futebol).
  const NAO_FUTEBOL_KW = [
    'ginástica', 'ginastica', 'atletismo', 'natação', 'natacao', 'judô', 'judo',
    'basquete', 'basketball', 'nba', 'vôlei', 'volei', 'tênis', 'tenis', 'mma', 'ufc',
    'nfl', 'fórmula 1', 'formula 1', 'automobilismo', 'handebol', 'ciclismo',
    'boxe', 'xadrez', 'surfe', 'skate', 'ginastas'
  ];
  const esportes = await getNewsByCategoria("esportes");
  const seen = new Set();
  const allNews = esportes.filter(i => i?.link && FONTE_FUTEBOL.has(i.source) && !seen.has(i.link) && seen.add(i.link));
  const futebolItems = allNews.filter(i => {
    const t = ((i.title || "") + " " + (i.description || "")).toLowerCase();
    if (NAO_FUTEBOL_KW.some(kw => t.includes(kw))) return false;
    return FUTEBOL_KW.some(kw => t.includes(kw));
  }).slice(0, 20);
  // 23/08/2026 — instrumentação de diagnóstico (Roberto: "cade o motivo do erro e da
  // trava e cade a solucao"). candidates ficava estável em ~5 por várias rodadas
  // seguidas com generated:0, sem nenhum sinal de qual etapa rejeitava — mesmo padrão
  // "falhas"/"distribuicaoBruta" já usado em autoOutrosEsportesCurtinhas() desde 07/08.
  const falhas = {};
  const _f = (k) => { falhas[k] = (falhas[k] || 0) + 1; };
  if (!futebolItems.length) {
    return res.status(200).json({ status: "ok", generated: 0, tipo: "futebol_jornal", candidates: 0, info: "no_futebol_news", allNewsLen: allNews.length });
  }
  let generated = 0;
  // Bug #confirmado 08/08/2026 (Roberto flagrou 3 posts idênticos "Flamengo Conquista
  // Hexacampeonato..." seguidos no Radar do Esporte): o dedup abaixo só comparava o
  // título BRUTO da fonte (item.title) contra sourceTitulos — nunca o título FINAL
  // gerado pela IA contra os títulos já publicados. Para um evento grande e óbvio,
  // fontes diferentes com títulos brutos diferentes o bastante para passar no primeiro
  // filtro convergiam pra manchetes finais quase idênticas depois da reescrita, e nada
  // barrava isso. geradosAgora cobre ainda o caso de duas fontes do MESMO evento serem
  // processadas na MESMA chamada (rec.titulos só reflete o banco no início da chamada).
  const geradosAgora = [];
  for (const item of futebolItems) {
    if (Date.now() - start > 50000 || generated >= count) break;
    if (pautaParecida(item.title || "", rec.sourceTitulos)) { _f("pautaFonte"); continue; }
    let a, sourceText;
    try {
      // 23/08/2026 — CAUSA RAIZ REAL de generated:0 persistente confirmada com evidência
      // (falhas:{"semImagem":5} em 2 amostras ao vivo): a única fonte viva de futebol
      // (GE Globo) está em COMPETITOR_IMG_HOSTS (glbimg.com/ge.globo.com — core/scraper.js),
      // correto pro pipeline geral, mas este canal é dedicado (mesma regra já aplicada a
      // Jovem Pan Política em 12/08/2026): a imagem DEVE ser sempre a da própria fonte.
      // Sem allowCompetitorImage:true, isValidImage() rejeitava 100% das imagens do GE
      // Globo, e o guard "if (!a.image) continue" (linha abaixo) matava todo candidato.
      a = await scrape(item.link, { allowCompetitorImage: true, timeout: 3500 });
      sourceText = [a.text, item.description, item.title].filter(Boolean).join("\n\n").trim();
      if (sourceText.length < 300) { _f("textoCurto"); continue; }
    } catch(e) { _f("scrapeErro:" + (e?.message || e)); continue; }
    const hash = crypto.createHash("md5").update(item.link + "_futebol_jornal").digest("hex");
    const { data: dup } = await supabase.from("posts").select("id").eq("hash", hash).maybeSingle();
    if (dup) { _f("hashDup"); continue; }
    try {
      // 19/08/2026 — rewriteEsportes (MASTER_PROMPT, 2.500+ chars) trocado por
      // rewriteEsportesCurtinha (kernel próprio, fiel ao tamanho da fonte curta
      // de RSS) — ver comentário completo em core/ai_portal.js. Causa raiz real
      // do "Radar do Esporte parado": quase todo candidato virava INCONSISTENCIA.
      const content = remapCat(await rewritePortal(sourceText, item.title || a.title || "", rec.contexto));
      // 20/08/2026 — validar() é o validador do MASTER_PROMPT (2000+ chars,
      // categoria==="esportes" obrigatório) — incompatível com o kernel curto
      // ESPORTES_CURTINHA_KERNEL. validarBrasilOn() já é o validador correto
      // pra esse formato (mesmo usado por Brasil ON/Jovem Pan/Internacional).
      const erros = validarBrasilOn(content);
      if (erros.length) { _f("validar:" + erros[0]); continue; }
      if (pautaParecida(content.titulo, rec.titulos.concat(geradosAgora))) { _f("pautaTitulo"); continue; }
      // 14/08/2026 — Roberto: "precisamos raspar imagens, igual fizemos com o
      // bacci, jovem pan e demais". findImageFutebol() (busca genérica de
      // escudo/Wikipedia, até 10s) trocado pela imagem da PRÓPRIA matéria
      // (a.image, já raspada pelo scrape() acima, mesmo padrão dos outros
      // canais) — mais rápido e muito mais confiável. Sem imagem própria,
      // não publica (nunca reintroduz a busca genérica lenta).
      if (!a.image) { _f("semImagem"); continue; }
      // 08/12/2026 — mesmo fix de autoEconomia(): canal usa allowCompetitorImage:true
      // (GE Globo, ver scrape() acima), sem nenhum vision-check — mesmo risco
      // estrutural de banner/ad do veículo. geminiVision:true adicionado.
      const img = await processAndSaveImage(a.image, hash.slice(0, 12), start, { geminiVision: true });
      if (!img) { _f("imgProcessoFalhou"); continue; }
      await salvarEsportesRadar(content, hash, img, "Futebol");
      await log("info", `[futebol-jornal] ${content.titulo?.slice(0,50)} | img:${!!img}`);
      geradosAgora.push(content.titulo);
      generated++;
    } catch(e) { _f("excecao:" + (e?.message || e)); continue; }
  }
  return res.status(200).json({ status: "ok", generated, tipo: "futebol_jornal", candidates: futebolItems.length, falhas });
}

// ATIVADO — 04/08/2026 — Roberto: "quero o radar do esporte 24horas operando e com conteudo
// em todos os esportes". autoFutebolCurtinhas() só cobre futebol; autoCurtinhas() genérica está
// pausada desde 14/06/2026. Sem nenhum job 24h dedicado, Basquete/Motor/Tênis/MMA/Vôlei/NFL só
// podiam nascer via autoMaterias() (janela 07:00-00:30 BRT, categoria "esportes" sorteada por
// peso entre outras 9 categorias — frequência baixíssima). Mesmo padrão de autoFutebolCurtinhas,
// mas para os OUTROS 6 esportes oficiais (SUBCATS.esportes no admin / SPORTS em
// ovc-radar-esporte.js — precisam ficar em sincronia com esse arquivo).
// tipo_conteudo="pilula" (nunca "radar" — Radar OVC é exclusividade de futebol, ver comentário
// acima de autoCurtinhas). subcategoria gravada explicitamente por esporte (em vez do default
// "Futebol" de SUBCAT.esportes) para que ovc-radar-esporte.js classifique certo de cara.
const OUTROS_ESPORTES = [
  { key: "basquete", label: "Basquete", keywords: ["nba","nbb","basquete","basketball"] },
  { key: "motor",    label: "Motor",    keywords: ["fórmula 1","formula 1","f1","grande prêmio","grande premio","gp de","stock car","motogp","indycar","automobilismo"] },
  { key: "tenis",    label: "Tênis",    keywords: ["tênis","tenis","atp","wta","wimbledon","roland garros","australian open","us open de tênis","grand slam"] },
  { key: "mma",      label: "MMA",      keywords: ["mma","ufc","octógono","octogono","artes marciais mistas"] },
  { key: "volei",    label: "Vôlei",    keywords: ["vôlei","volei","superliga","fivb","vôlei de praia","volei de praia"] },
  { key: "nfl",      label: "NFL",      keywords: ["nfl","super bowl","futebol americano"] }
];
// Bug real encontrado 08/08/2026, revisão pedida por Roberto após o fix de round-robin:
// classificarOutroEsporte() só olhava palavra-chave no TÍTULO/descrição — mas fontes
// dedicadas de um único esporte (ex: NBA.com) raramente repetem "NBA" em toda manchete
// ("Doncic marca 40 pontos" não tem nenhuma keyword da lista acima). Resultado: itens de
// fontes 100% corretas para aquele esporte eram descartados silenciosamente por não
// baterem keyword nenhuma. Fix: mapear a FONTE (item.source, já vem de core/rss.js) direto
// pro esporte — é um sinal muito mais confiável que keyword-no-título pra essas fontes
// dedicadas. Precisa ficar em sincronia com core/rss.js sempre que uma fonte for
// adicionada/removida/renomeada.
const FONTE_PARA_ESPORTE = {
  "NBA.com": "basquete", "ESPN NBA": "basquete", "Basquete Brasil (GN)": "basquete",
  "HoopsHype": "basquete", "Eurohoops": "basquete",
  "Motorsport.com F1": "motor", "Autosport F1": "motor", "Grande Prêmio (UOL)": "motor",
  "Formula1.com": "motor", "RaceFans.net": "motor",
  "BBC Sport Tênis": "tenis", "ESPN Tênis": "tenis", "Tennis.com": "tenis",
  "Tennis Majors": "tenis", "UBITENNIS": "tenis",
  "Sherdog": "mma", "MMA Fighting": "mma", "MMA Junkie (USA Today)": "mma",
  "MMA Mania": "mma", "Bloody Elbow": "mma",
  "Vôlei Brasil (GN)": "volei", "FIVB Volleyball (GN)": "volei", "Vôlei de Praia (GN)": "volei",
  "VolleyMob": "volei", "Volleyballmag": "volei",
  "NFL.com": "nfl", "ESPN NFL": "nfl", "Pro Football Talk (NBC)": "nfl",
  "CBS Sports NFL": "nfl", "Yahoo Sports NFL": "nfl"
};
const OUTROS_ESPORTES_POR_KEY = Object.fromEntries(OUTROS_ESPORTES.map(s => [s.key, s]));
// Fallback por keyword REMOVIDO — 08/08/2026, Roberto: "EU NAO QUERO FONTES MISTURADAS,
// PARA NAO HAVER DUPLICACOES. QUIERO FONTE ESPECIFICA DAQUELE ESPORTE PLUIGADA EM CADA UM".
// O fallback por keyword no título/descrição (removido abaixo) podia classificar itens das
// 4 fontes GERAIS de esportes (GE Globo/ESPN Brasil/Lance!/GaúchaZH — cobrem todo tipo de
// esporte misturado) para dentro de um esporte específico só por bater uma palavra-chave —
// exatamente a "mistura de fontes" que Roberto vetou. Agora classificarOutroEsporte() só
// aceita item cuja FONTE está exatamente mapeada em FONTE_PARA_ESPORTE (as 30 fontes
// dedicadas). Qualquer outra fonte (inclusive as 4 gerais) é ignorada para estes 6 esportes —
// elas continuam alimentando exclusivamente o Radar do Futebol (ver FONTE_FUTEBOL acima).
function classificarOutroEsporte(fonte) {
  const porFonte = FONTE_PARA_ESPORTE[fonte];
  return porFonte ? OUTROS_ESPORTES_POR_KEY[porFonte] : null;
}

// Distribui os candidatos em round-robin por esporte antes de cortar em N —
// sem isso, um esporte com fontes mais prolíficas (ex: NBA) preenchia sozinho
// os primeiros 25 candidatos e os outros nunca chegavam a ser tentados na
// rodada. Fix 08/08/2026 — Roberto: "tem esportes la que nunca tiveram
// nenhum conteudo e os radares estao construidos ha mais de uma semana".
function distribuirRoundRobin(candidatos) {
  const porEsporte = {};
  for (const c of candidatos) {
    (porEsporte[c.sport.key] = porEsporte[c.sport.key] || []).push(c);
  }
  const filas = Object.values(porEsporte);
  const resultado = [];
  let i = 0;
  while (resultado.length < candidatos.length) {
    let algumaFilaTemItem = false;
    for (const fila of filas) {
      if (fila[i]) { resultado.push(fila[i]); algumaFilaTemItem = true; }
    }
    if (!algumaFilaTemItem) break;
    i++;
  }
  return resultado;
}

async function autoOutrosEsportesCurtinhas(req, res, rec) {
  const start = Date.now();
  const body = req.body || {};
  const count = Math.min(parseInt(body.count) || 3, 6);
  // 29/09/2026 — teto diário compartilhado com futebol (mesmo
  // publish_method="esportes_radar") — ver comentário em limiteEsportesDiario().
  const limiteEsportes = await limiteEsportesDiario();
  const hojeEsportes = await contarHoje("esportes_radar");
  if (hojeEsportes >= limiteEsportes) {
    return res.status(200).json({ status: "limite_diario_atingido", tipo: "outros_esportes_jornal", limite: limiteEsportes, hoje: hojeEsportes, generated: 0 });
  }
  if (pausaNoturnaAtiva()) return res.status(200).json({ status: "pausado_madrugada", janela: "06h-17h BRT", tipo: "esportes_radar", generated: 0 });
  const cotaOvc = await cotaOvcDisponivel("esportes_radar");
  if (!cotaOvc.ok) return res.status(200).json({ status: "limite_diario_atingido", tipo: "outros_esportes_jornal", ...cotaOvc, generated: 0 });
  const esportes = await getNewsByCategoria("esportes");
  const seen = new Set();
  const candidatosBrutos = [];
  for (const item of esportes) {
    if (!item?.link || seen.has(item.link)) continue;
    seen.add(item.link);
    const sport = classificarOutroEsporte(item.source);
    if (sport) candidatosBrutos.push({ item, sport });
  }
  if (!candidatosBrutos.length) {
    await log("warn", "[outros-esportes-jornal] 0 candidatos após classificação — nenhuma das 30 fontes dedicadas (FONTE_PARA_ESPORTE) retornou item novo nesta rodada");
    return res.status(200).json({ status: "ok", generated: 0, tipo: "outros_esportes_jornal", candidates: 0, info: "no_outros_esportes_news" });
  }
  const candidatos = distribuirRoundRobin(candidatosBrutos);
  const distribuicaoBruta = {};
  candidatosBrutos.forEach(c => { distribuicaoBruta[c.sport.key] = (distribuicaoBruta[c.sport.key] || 0) + 1; });
  let generated = 0;
  const porEsporte = {};
  const falhas = {}; // motivo -> contagem, para diagnóstico no log final
  const registrarFalha = (motivo) => { falhas[motivo] = (falhas[motivo] || 0) + 1; };
  // Mesmo fix do Bug de duplicidade encontrado em autoFutebolCurtinhas (08/08/2026) —
  // dedup também precisa comparar o título FINAL gerado pela IA, não só o título bruto
  // da fonte antes da reescrita.
  const geradosAgora = [];
  for (const { item, sport } of candidatos.slice(0, 25)) {
    if (Date.now() - start > 50000 || generated >= count) break;
    if (pautaParecida(item.title || "", rec.sourceTitulos)) { registrarFalha("dedup_titulo_fonte"); continue; }
    let a, sourceText;
    try {
      a = await scrape(item.link, { timeout: 3500 });
      sourceText = [a.text, item.description, item.title].filter(Boolean).join("\n\n").trim();
      if (sourceText.length < 300) { registrarFalha("scrape_curto"); continue; }
    } catch (_) { registrarFalha("scrape_erro"); continue; }
    const hash = crypto.createHash("md5").update(item.link + "_outros_esportes_jornal").digest("hex");
    const { data: dup } = await supabase.from("posts").select("id").eq("hash", hash).maybeSingle();
    if (dup) { registrarFalha("hash_duplicado"); continue; }
    try {
      // 19/08/2026 — mesmo fix de autoFutebolCurtinhas: rewriteEsportesCurtinha
      // em vez de rewriteEsportes (MASTER_PROMPT) — ver core/ai_portal.js.
      const content = remapCat(await rewritePortal(sourceText, item.title || a.title || "", rec.contexto));
      // 20/08/2026 — validar() é o validador do MASTER_PROMPT (2000+ chars,
      // categoria==="esportes" obrigatório) — incompatível com o kernel curto
      // ESPORTES_CURTINHA_KERNEL. validarBrasilOn() é o validador correto pra
      // esse formato (mesmo usado por Brasil ON/Jovem Pan/Internacional).
      const erros = validarBrasilOn(content);
      if (erros.length) { registrarFalha("validar:" + erros[0]); continue; }
      if (pautaParecida(content.titulo, rec.titulos.concat(geradosAgora))) { registrarFalha("dedup_titulo_final"); continue; }
      // 14/08/2026 — Roberto: "precisamos raspar imagens, igual fizemos com o
      // bacci, jovem pan e demais". findImage(content.titulo,"esportes") era
      // busca genérica por palavra-chave (até 10s, baixíssima taxa de acerto
      // pra nome de atleta específico) — trocado pela imagem da PRÓPRIA
      // matéria (a.image, já raspada pelo scrape() acima). Sem imagem própria,
      // não publica — mesma regra do Bacci/Jovem Pan/Internacional.
      if (!a.image) { registrarFalha("semImagemFonte"); continue; }
      // 08/12/2026 — mesmo fix de autoFutebolCurtinhas(): geminiVision:true
      // por consistência/defesa em profundidade.
      const img = await processAndSaveImage(a.image, hash.slice(0, 12), start, { geminiVision: true });
      if (!img) { registrarFalha("imagemFalhouProcessar"); continue; }
      await salvarEsportesRadar(content, hash, img, sport.label);
      await log("info", `[outros-esportes-jornal] ${sport.label}: ${content.titulo?.slice(0,50)}`);
      porEsporte[sport.key] = (porEsporte[sport.key] || 0) + 1;
      geradosAgora.push(content.titulo);
      generated++;
    } catch (e) { registrarFalha("excecao:" + String(e?.message || e).slice(0, 60)); continue; }
  }
  if (Object.keys(falhas).length) {
    await log("info", `[outros-esportes-jornal] resumo da rodada — gerados:${generated} distribuicao_bruta:${JSON.stringify(distribuicaoBruta)} falhas:${JSON.stringify(falhas)}`);
  }
  return res.status(200).json({ status: "ok", generated, tipo: "outros_esportes_jornal", candidates: candidatos.length, porEsporte, distribuicaoBruta, falhas });
}

// ═══════════════════════════════════════════════════════════════════════════
// BRASIL ON — 11/08/2026, Roberto Terrasan: divisão popular do OVC. Reescrita
// 100% de um número pequeno de perfis/sites monitorados, quase instantânea,
// publicação 24h sem aprovação no admin (mesma lógica de salvarEsportesRadar —
// sem fila, sem janela de horário). Categoria "brasil-on", publish_method="brasilon"
// para rastreabilidade/futuro domínio próprio. Fontes em core/brasilon.js —
// NUNCA adicionar fonte sem aprovação explícita de Roberto.
//
// Reescrita: rewritePortal() (MASTER_PROMPT) — até 17/12/2026 era
// rewriteBrasilOn() (kernel próprio), trocado porque o MASTER_PROMPT exigia
// mínimo 2.500-4.000 chars e devolveria INCONSISTENCIA pra fonte curta/
// tabloide (ex real: matéria de 2 frases sobre uma babá presa). Em
// 18/12/2026 Roberto mandou isso rodar em 100% do portal e tirar a trava de
// tamanho mínimo (ver rewritePortal()/auditOptions em core/ai_portal.js) —
// a mesma razão de ser deste kernel próprio deixou de existir.
//
// Imagem: SEMPRE a da própria matéria (og:image via scrape()), via
// processAndSaveImage() SEM marca d'água OVC (watermarkLabel: '') e SEM o filtro
// Vision (skipVision: true) — Roberto confirmou 11/08/2026 que Bacci/Revista
// Oeste não têm marca d'água nem nada que impeça reaproveitamento direto, então
// o filtro anti-logo/gráfico/ilustração do OVC (pensado pro pool de 1000+ fontes
// RSS) é desnecessário aqui. Proporção de recorte (1200x675, 16:9) segue sendo
// o padrão OVC — ainda não trocado por falta de recorte customizado de Roberto.
//
// Dedup: 4 camadas, todas herdadas do resto do pipeline (nada exclusivo daqui) —
// (1) Set de link único dentro do próprio lote de candidatos, (2) pautaParecida()
// do título-fonte contra rec.sourceTitulos, (3) hash exato de link+"_brasilon"
// contra o banco (nunca republica a mesma URL), (4) pautaParecida() do título
// FINAL (já reescrito) contra rec.titulos (últimas 48h, banco inteiro) + títulos
// já gerados nesta mesma chamada. rec vem de recentes() — ver essa função acima.
// Mesma versão de template usada em api/manage.js (REELS_TEMPLATE_VERSION)
// — precisa bater exatamente, senão handleReelsSetSource/renderJob tratam
// o registro como desatualizado e reenfileiram do zero. run_portal.js nunca
// importa de api/manage.js (padrão do projeto — só importa de core/*), daí
// a constante duplicada aqui em vez de compartilhada.
const REELS_TEMPLATE_VERSION_BRASILON = "ovc-reels-2026-09-v2";

// 21/09/2026 — Roberto, direto: "o bacci posta reel todo santo dia o dia
// todo.... é impossivel nao ter video. eu quero todos os videos do bacci
// postados". Removido o freio de 50/50 (deveAnexarVideoBrasilOn(), criado
// mais cedo no mesmo dia) — passava por cima de matérias que tinham vídeo
// de verdade só porque a cota do dia já tinha batido metade. Agora toda
// matéria do Bacci tenta buscar o vídeo, sempre — sem teto nenhum.

// Enfileira automaticamente o vídeo do Bacci pro pipeline de Reels que já
// existe — mesmo formato de dado que handleReelsSetSource (api/manage.js)
// grava quando Roberto faz isso manualmente no admin. NUNCA lança: falha
// em qualquer etapa (sem vídeo na matéria, download falhou, etc) só
// significa que este post fica sem Reel, a matéria de texto+foto já
// publicada não é afetada.
//
// portal_hidden:true — Roberto, 20/09/2026: "no portal pode ficar publicado
// apenas a materia com a foto... o video nao precisa ficar no portal a
// principio". api/article.js e api/portal-posts.js (findArticleVideo/
// findPostVideo) checam esse campo e não expõem o vídeo no site quando
// ele está true — só existe pra alimentar o Reel. A publicação em si no
// Instagram continua exigindo o toggle "REELS_AUTOMATION_ENABLED" ligado
// no admin (fail-closed, já era assim antes desta mudança) — preparar o
// vídeo é automático, publicar continua exigindo Roberto ligar isso.
//
// 21/09/2026 — descobrirPaginaVideoBacci() agora retorna {kind,url}: Bunny
// Stream (kind:"bunny", o caso original, link .mp4 direto — continua
// baixado aqui via downloadAndUploadVideo) ou YouTube (kind:"youtube",
// virou o caso mais comum na Bacci). YouTube NUNCA é baixado aqui — não
// tem link de arquivo direto (é DASH), extrair isso exige yt-dlp, um
// binário pesado que só roda no runner do GitHub Actions (mesma cautela
// documentada em core/storage.js contra dependência nativa em function
// serverless). Pra YouTube, só a URL crua é gravada como source_url do
// template — o runner (instagram-auto.yml, job preparar_reels) detecta e
// baixa com yt-dlp na hora de renderizar. posts.video_url (o player do
// site) fica de fora nesse caso — não existe arquivo baixado ainda, e
// Roberto já pediu pra vídeo do Bacci ficar fora do site mesmo (só
// alimenta o Reel).
// 24/09/2026 — extraído de dentro de enfileirarReelBacciSeHouver pra virar
// compartilhado: a "engrenagem de link manual" (handleLinkManual, mais
// abaixo) descobre vídeo de um jeito diferente (link direto do
// Instagram/YouTube que Roberto colou, ou um achado genérico numa página
// qualquer — ver core/linkCapture.js) mas precisa gravar exatamente o mesmo
// formato de metrics.instagram_reel_template que api/manage.js espera — só
// duplicar essa lógica em dois lugares seria um risco real de os dois
// formatos divergirem com o tempo. "instagram" entra aqui no mesmo grupo de
// "youtube" (nunca baixa aqui, só grava a URL crua — precisa de yt-dlp, que
// só roda no runner, mesmo motivo já documentado abaixo pro YouTube).
// 24/09/2026 — Roberto: "demorou quase meia hora, é inaceitavel". A maior
// parte disso era só esperar o próximo tick do cron da Vercel
// (dispatch_reels_workflow, a cada 15min — vercel.json) antes mesmo do
// runner do GitHub Actions começar. Em vez de só esperar o cron, dispara o
// MESMO workflow agora, na hora que o vídeo é enfileirado — o cron continua
// existindo como rede de segurança (se este disparo falhar, o próximo tick
// ainda cobre). Isso não elimina o tempo real de download+ffmpeg+upload pro
// Meta (física real, não dá pra ser instantâneo), mas corta fora a espera
// de até 15min que era pura fila, não processamento.
async function dispararReelsWorkflowAgora(opts) {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    // 30/11/2026 — opts.prioridade repassado até aqui (ver enfileirarReelSeHouver):
    // dispara o workflow já no grupo "-prioridade", que bypassa a pausa noturna
    // 00h-06h BRT pra captura/render genuinamente manual de Roberto.
    const qs = opts?.prioridade ? "&prioridade=1" : "";
    await fetch(
      `https://www.ovalorcapital.com.br/api/manage?action=dispatch_reels_workflow&pass=ovc-admin-2026-secreto${qs}`,
      { signal: controller.signal }
    );
    clearTimeout(timeoutId);
  } catch (_) {
    // best-effort — o cron da Vercel a cada 15min continua como fallback
  }
}

async function enfileirarReelSeHouver(postId, video, logLabel, opts = {}) {
  if (!video) return false;
  try {
    let sourceUrl = null;
    let videoUrlPortal = null;
    if (video.kind === "youtube" || video.kind === "instagram" || video.kind === "globo" || video.kind === "tiktok") {
      sourceUrl = video.url;
    } else if (video.kind === "hosted") {
      // 25/09/2026 — vídeo já está no nosso Storage (upload do admin na
      // Reescrita por Link, ou capturado pelo runner com a conta de apoio).
      // Não baixa de novo: usa direto como fonte do Reel e player do site.
      sourceUrl = video.url;
      videoUrlPortal = video.url;
    } else {
      sourceUrl = await downloadAndUploadVideo(video.url);
      if (!sourceUrl) return false;
      videoUrlPortal = sourceUrl;
    }
    const { data: postAtual } = await supabase.from("posts").select("metrics").eq("id", postId).maybeSingle();
    const metricsAtual = (postAtual && typeof postAtual.metrics === "object" && postAtual.metrics) || {};
    // 30/11/2026 — Roberto reverteu explicitamente o pedido de 10/11/2026
    // (ver histórico git — "não quero mais nada montado automaticamente"):
    // "eu quero que os videos ja venham montados no padrao default que
    // mandei voce gerar. ele precisa vir aqui ja montado!!!!!!!!!! quando eu
    // clicar pra editar, abre todo o editor com todas as funcionalidades."
    // Volta a entrar direto em status:"pending" (escolhido por
    // handleReelsRenderJob no próximo disparo do workflow, já montado com o
    // template padrão de verdade — moldura dourada, header maior, manchete
    // default, rodapé) + dispara o workflow na hora, em vez de esperar
    // Roberto abrir o editor e clicar em "Aplicar e remontar". O editor
    // continua 100% funcional pra quem quiser customizar depois
    // (handleReelsSetLayout, chamado por reels_set_layout, inalterado).
    // 30/11/2026 — 🔴 causa raiz real confirmada com dado de produção: 5 posts
    // reais (link_manual, origem:"manual" — handleLinkJobsPendentes só deixa
    // passar job manual durante a pausa, então o fato de terem sido
    // processados ÀS 01h40-01h55 BRT já confirma que vieram de submissão
    // direta de Roberto) ficaram status:"pending" sem avançar — porque o
    // dispatch acima sempre ia em modo "plain", e handleReelsRenderJob só
    // abre exceção à pausaNoturnaAtiva() quando a requisição chega com
    // prioridade:true (soPrioridadeGate), nunca checando origem do job.
    // Roberto, 19/11 e 20/11/2026, duas vezes: "A PAUSA DO SISTEMA NAO DEVE
    // INTERFERIR ACOES MANUAIS COMO ESTAS". opts.prioridade (setado pelo
    // caller só quando é genuinamente submissão direta dele, nunca pro robô
    // de TikTok/Instagram/Bacci) grava priority_at — exigido por
    // handleReelsRenderJob (`soPrioridade && !(template.priority_at...)`) —
    // e dispara já em modo prioridade.
    const metrics = {
      ...metricsAtual,
      instagram_reel_template: {
        version: REELS_TEMPLATE_VERSION_BRASILON,
        status: "pending",
        source_url: sourceUrl,
        source_kind: video.kind,
        queued_at: new Date().toISOString(),
        attempts: 0,
        portal_hidden: true,
        ...(opts.prioridade ? { priority_at: new Date().toISOString() } : {})
      }
    };
    const patch = { metrics, updated_at: new Date().toISOString() };
    if (videoUrlPortal) patch.video_url = videoUrlPortal;
    await supabase.from("posts").update(patch).eq("id", postId);
    await dispararReelsWorkflowAgora(opts.prioridade ? { prioridade: "1" } : undefined);
    await log("info", `[${logLabel}] vídeo (${video.kind}) capturado, na fila pra montagem automática${opts.prioridade ? " (prioridade)" : ""} — post ${postId}`);
    return true;
  } catch (_) {
    // best-effort — nunca afeta a matéria já publicada
    return false;
  }
}

async function enfileirarReelBacciSeHouver(postId, urlMateria) {
  const video = await descobrirPaginaVideoBacci(urlMateria).catch(() => null);
  await enfileirarReelSeHouver(postId, video, "brasilon");
}

// 19/11/2026 — Terrasan determinou execução (a pedido do Work): classificação
// REAL de subcategoria nos 5 canais automáticos abaixo (Brasil ON, Jovem Pan
// Política, Internacional, Economia/Mercado/Finanças), usando a MESMA
// taxonomia real das 122 subseções do menu que api/category.js (handleEditorial,
// SUBSECTIONS) já serve nas páginas — cópia intencional, zero import cruzado
// (mesma convenção já usada neste arquivo pra core/brasilonMirror.js duplicar
// classificar()). Work está com a parte de api/category.js; este arquivo NÃO
// foi tocado.
//
// Causa real que isto corrige (confirmado em produção, 19/11/2026 — ver PR
// #903): estes 5 canais sempre hardcodavam subcategoria_slug igual à própria
// categoria-mãe (ex: financas→"financas", internacional→"internacional"), ou
// um valor fixo sem relação com o menu (giro→"geral", EXCLUÍDO desta correção
// de propósito, ver abaixo). Resultado: 0 de 40 posts recentes em cada uma
// dessas 5 categorias batiam com qualquer subseção real — toda subseção
// (ex: /financas/renda-fixa/) sempre cai no fallback de lista geral do
// api/category.js, inclusive com matéria fora de tema (ex: perfil de chef,
// cobertura de ciclismo, ambos vindos do canal economia_mercado/financas).
//
// REGRA (Work: "sem forçar enquadramentos"): casa por palavra-chave real
// contra o título+corpo JÁ REESCRITO pela IA — zero chamada de IA nova, zero
// mudança de prompt/kernel (Regra Zero-B respeitada), zero mudança de
// volume/cron. Se nenhuma subseção bater com confiança, cai em "geral" —
// slug real e válido em TODAS as 122 subseções do menu (confirmado), nunca
// um valor inventado.
//
// ESPORTES (esportes_radar/salvarEsportesRadar) e GIRO (salvarFofocas) foram
// DELIBERADAMENTE EXCLUÍDOS desta correção:
// - esportes_radar usa a taxonomia PRÓPRIA e anterior do Radar do Esporte
//   (futebol/nfl/tenis/basquete/mma/...), consumida por 2 integrações reais
//   já funcionando: páginas dedicadas (/motor/, /tenis/, /mma/, etc.) e o
//   DE-PARA Brasil ON (core/brasilonMirror.js, linha ~89,
//   `post.subcategoria_slug === "futebol"`) — mudar isso quebraria as duas.
// - giro (3 subseções: bastidores/famosos/geral) já tinha "geral" como
//   único valor usado, que É um slug real e válido — não foi reportado como
//   quebrado (diferente dos 5 acima, que usavam valor sem relação com o
//   menu) — fora do escopo de "canais identificados" desta execução.
function _normKw(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "");
}

const SUBSECOES_REAIS = {
  politica: [
    ["corrupcao-e-investigacao", "Corrupção e Investigação", ["corrupção", "operação da polícia federal", "lava jato", "propina", "desvio de recursos públicos", "delação premiada", "inquérito policial"]],
    ["judiciario", "Judiciário", ["supremo tribunal federal", "stf", "superior tribunal de justiça", "stj", "ministro do supremo", "julgamento no supremo", "habeas corpus", "tribunal de justiça"]],
    ["legislativo", "Legislativo", ["câmara dos deputados", "senado federal", "projeto de lei", "deputado federal", "senador", "medida provisória", "plenário do senado", "comissão da câmara"]],
    ["eleicoes-2026", "Eleições 2026", ["eleições 2026", "eleição 2026", "candidatura à presidência", "pesquisa eleitoral", "segundo turno", "primeiro turno", "campanha eleitoral", "tse"]],
    ["politica-internacional", "Política Internacional", ["política externa brasileira", "relações exteriores", "itamaraty", "diplomacia brasileira", "chanceler brasileiro"]],
    ["poder-executivo", "Poder Executivo", ["presidente da república", "palácio do planalto", "ministério da", "governo federal", "decreto presidencial", "casa civil"]],
    ["bastidores-de-brasilia", "Bastidores de Brasília", ["bastidores de brasília", "nos bastidores do governo", "bastidores do congresso", "bastidores do planalto"]],
  ],
  economia: [
    ["politica-monetaria", "Política Monetária", ["taxa selic", "copom", "taxa de juros", "banco central do brasil", "política monetária"]],
    ["inflacao", "Inflação", ["inflação", "ipca", "igp-m", "índice de preços", "alta de preços", "custo de vida"]],
    ["pib-e-indicadores", "PIB e Indicadores", ["pib", "produto interno bruto", "crescimento econômico", "indicadores econômicos", "ibge"]],
    ["politica-economica", "Política Econômica", ["política econômica", "ministério da fazenda", "ajuste fiscal", "arcabouço fiscal", "meta fiscal", "déficit público", "superávit"]],
    ["reforma-tributaria", "Reforma Tributária", ["reforma tributária", "imposto sobre valor agregado", "ibs", "cbs"]],
    ["tributos", "Tributos", ["imposto de renda", "irpf", "irpj", "carga tributária", "sonegação fiscal"]],
    ["mercado-de-trabalho", "Mercado de Trabalho", ["desemprego", "mercado de trabalho", "taxa de desocupação", "caged", "carteira assinada", "geração de empregos"]],
    ["cambio-e-mercados", "Câmbio e Mercados", ["dólar", "câmbio", "ibovespa", "bolsa de valores", "mercado financeiro", "b3"]],
    ["commodities", "Commodities", ["commodities", "preço do barril de petróleo", "minério de ferro", "preço da soja", "preço do milho"]],
    ["consumo-e-varejo", "Consumo e Varejo", ["varejo", "consumo das famílias", "vendas no varejo", "comércio varejista"]],
    ["infraestrutura", "Infraestrutura", ["infraestrutura", "obras públicas", "concessão de infraestrutura", "saneamento básico"]],
  ],
  financas: [
    ["renda-fixa", "Renda Fixa", ["renda fixa", "tesouro direto", "cdb", "lci", "lca", "caderneta de poupança"]],
    ["bolsa-e-acoes", "Bolsa e Ações", ["bolsa de valores", "ibovespa", "ações da", "b3", "ipo"]],
    ["criptomoedas", "Criptomoedas", ["bitcoin", "criptomoeda", "ethereum", "blockchain", "cripto"]],
    ["dividendos", "Dividendos", ["dividendos", "proventos", "jcp", "juros sobre capital próprio", "dividend yield"]],
    ["fundos-e-fiis", "Fundos e FIIs", ["fundo imobiliário", "fii", "fundos de investimento", "cota do fundo"]],
    ["previdencia", "Previdência", ["previdência privada", "previdência complementar", "aposentadoria", "inss", "plano de previdência"]],
    ["seguros-e-protecao", "Seguros e Proteção", ["seguro de vida", "seguro residencial", "seguro auto", "apólice de seguro", "seguradora"]],
    ["planejamento-patrimonial", "Planejamento Patrimonial", ["planejamento patrimonial", "sucessão patrimonial", "holding familiar", "testamento"]],
    ["investimentos-internacionais", "Investimentos Internacionais", ["investir no exterior", "ações americanas", "etf internacional", "investimento offshore"]],
    ["imoveis-como-investimento", "Imóveis como Investimento", ["investir em imóveis", "fundo imobiliário", "aluguel como renda", "valorização imobiliária"]],
    ["educacao-financeira", "Educação Financeira", ["educação financeira", "finanças pessoais", "como investir", "orçamento doméstico"]],
  ],
  internacional: [
    ["russia-e-conflitos", "Rússia e Conflitos", ["rússia", "guerra na ucrânia", "putin", "kremlin"]],
    ["oriente-medio", "Oriente Médio", ["israel", "irã", "arábia saudita", "oriente médio", "faixa de gaza", "palestina"]],
    ["china", "China", ["china", "pequim", "partido comunista chinês"]],
    ["estados-unidos", "Estados Unidos", ["estados unidos", "eua", "washington", "casa branca", "congresso americano"]],
    ["europa", "Europa", ["união europeia", "ue", "alemanha", "frança", "reino unido", "itália"]],
    ["america-latina", "América Latina", ["argentina", "chile", "colômbia", "venezuela", "uruguai", "américa latina", "mercosul"]],
    ["asia-pacifico", "Ásia-Pacífico", ["japão", "coreia do sul", "austrália", "índia", "sudeste asiático"]],
    ["africa", "África", ["áfrica do sul", "nigéria", "egito", "continente africano", "união africana"]],
    ["comercio-global", "Comércio Global", ["comércio internacional", "tarifas de importação", "guerra comercial", "organização mundial do comércio"]],
    ["organismos-internacionais", "Organismos Internacionais", ["nações unidas", "onu", "fundo monetário internacional", "fmi", "banco mundial"]],
    ["geopolitica", "Geopolítica", ["geopolítica", "tensão geopolítica", "otan"]],
  ],
  "brasil-on": [
    ["seguranca-publica", "Segurança Pública", ["segurança pública", "violência urbana", "polícia militar", "criminalidade"]],
    ["saude-e-qualidade-de-vida", "Saúde e Qualidade de Vida", ["saúde pública", "sus", "hospital", "vacina", "tratamento médico"]],
    ["previdencia-social", "Previdência Social", ["inss", "aposentadoria pelo inss", "benefício previdenciário", "auxílio-doença"]],
    ["habitacao-e-imoveis", "Habitação e Imóveis", ["minha casa minha vida", "financiamento imobiliário", "aluguel residencial"]],
    ["concursos-e-educacao", "Concursos e Educação", ["concurso público", "edital de concurso", "enem", "vestibular"]],
    ["carreira-e-trabalho", "Carreira e Trabalho", ["mercado de trabalho", "carreira profissional", "vaga de emprego", "home office"]],
    ["consumidor", "Consumidor", ["direitos do consumidor", "procon", "reclamação de consumidor", "golpe ao consumidor"]],
    ["meio-ambiente", "Meio Ambiente", ["meio ambiente", "desmatamento", "mudança climática", "poluição"]],
    ["energia-e-sustentabilidade", "Energia e Sustentabilidade", ["energia solar", "energia renovável", "sustentabilidade", "transição energética"]],
    ["transporte-e-mobilidade", "Transporte e Mobilidade", ["transporte público", "mobilidade urbana", "trânsito", "metrô", "ônibus"]],
    ["tecnologia-e-sociedade", "Tecnologia e Sociedade", ["inteligência artificial", "redes sociais", "tecnologia no cotidiano"]],
    ["ciencia-e-inovacao", "Ciência e Inovação", ["pesquisa científica", "descoberta científica", "inovação tecnológica"]],
    ["direitos-e-cidadania", "Direitos e Cidadania", ["direitos humanos", "cidadania", "direitos civis", "discriminação"]],
    ["fe-e-espiritualidade", "Fé e Espiritualidade", ["igreja", "religião", "espiritualidade", "templo religioso", "pastor", "padre"]],
    ["cultura-e-lazer", "Cultura e Lazer", ["show de música", "exposição de arte", "evento cultural", "festival", "cinema nacional", "turismo"]],
    ["bem-estar", "Bem-estar", ["bem-estar", "qualidade de vida", "saúde mental", "autocuidado"]],
  ],
};

// Nunca força: sem match de palavra-chave real, cai em "geral" (slug válido
// em todas as 122 subseções). titulo/corpoHtml = texto JÁ reescrito pela IA
// (zero chamada nova). Retorna {slug, label} — label pra popular a coluna
// subcategoria (texto humano), igual ao resto deste arquivo já faz.
//
// 2 camadas (título primeiro, corpo só em 2º lugar) — achado real testando
// com matéria publicada de verdade (19/11/2026): checar só o texto inteiro
// de uma vez deixava uma menção LATERAL no meio do corpo (ex: "Estados
// Unidos e Reino Unido já tentaram acordos semelhantes" dentro de matéria
// sobre a UE/Ruanda; "a diferença da poupança" dentro de matéria sobre
// Ibovespa/dólar) vencer só por aparecer antes na ordem do array, mesmo sem
// ser o tema real. O título é o sinal forte e confiável (os 5 kernels
// exigem "TITULO: [direto, sem clickbait]" — reflete o assunto real, quase
// nunca menção de passagem) — casa primeiro só nele; se nada bater,
// só então cai pro corpo inteiro como segundo recurso.
function _casaSubsecao(lista, texto) {
  for (const [slug, label, palavras] of lista) {
    if (palavras.some(p => texto.includes(" " + _normKw(p) + " "))) return { slug, label };
  }
  return null;
}
function classificarSubsecaoReal(categoria, titulo, corpoHtml) {
  const lista = SUBSECOES_REAIS[categoria];
  if (!lista) return { slug: "geral", label: "Geral" };
  const textoTitulo = " " + _normKw(String(titulo || "")) + " ";
  const porTitulo = _casaSubsecao(lista, textoTitulo);
  if (porTitulo) return porTitulo;
  const textoCompleto = " " + _normKw(String(titulo || "") + " " + plain(corpoHtml)) + " ";
  return _casaSubsecao(lista, textoCompleto) || { slug: "geral", label: "Geral" };
}

async function salvarBrasilOn(content, hash, img, fonte) {
  const titulo = stripTitle(content.titulo);
  const comentario_fixado = (content.meta_descricao || "").trim();
  const metaTitle = stripTitle(content.meta_title || content.titulo);
  const publishedAt = new Date().toISOString();
  const classif = classificarSubsecaoReal("brasil-on", titulo, content.corpo);
  const { data, error } = await supabase.from("posts").insert({
    titulo, conteudo: content.corpo,
    comentario_fixado, imagem: img || null, hash,
    status: "publicado", approved: true, publish_method: "brasilon",
    published_at: publishedAt,
    user_tags: JSON.stringify(["brasil-on"]), subcategoria: classif.label,
    subcategoria_slug: classif.slug, collaborators: "[]",
    tipo_conteudo: "padrao",
    metrics: { foco_keyword: content.foco_keyword || "", meta_title: metaTitle, fonte_brasilon: fonte || "", autor_slug: sortearAutorGeral() },
    priority: 0, retry_count: 0, max_retries: 3
  }).select("id").single();
  if (error) return null;
  // DE-PARA Brasil ON — categoria brasil-on já cai direto no OVC-BrasilOn
  // (Roberto, 04/09/2026): mesma matéria, sem esperar o cron de sync.
  await mirrorPostToBrasilOn({
    id: data.id, titulo, conteudo: content.corpo, comentario_fixado, imagem: img || null,
    metrics: { meta_title: metaTitle }, user_tags: ["brasil-on"], subcategoria_slug: "brasil-on",
    published_at: publishedAt
  });
  await pingIndexingForPost(data.id, titulo, "brasil-on");
  return { id: data.id, titulo };
}

// Nomes de veículos/agências que NUNCA podem aparecer no corpo reescrito —
// Roberto, 13/08/2026: "nao pode entrar materias ou se entrar, nao podemos
// citar outros jornais ou jornalistas". Detecção por nome (não por domínio,
// diferente de COMPETITOR_IMG_HOSTS em core/scraper.js, que é sobre imagem)
// — pega tanto o veículo-fonte quanto agências de notícia que ele mesmo
// costuma citar dentro da matéria (ex: artigo da BBC citando a Reuters).
// Ofuxico incluído aqui (canal Fofocas, 30/08/2026) — mesmo padrão dos
// outros canais, nunca citar o próprio veículo-fonte no corpo. \bTerra\b já
// existia nesta lista antes deste canal (cobre o portal Terra em geral) —
// mantido como está, risco de falso positivo com a palavra comum "terra" já
// era aceito historicamente, não introduzido agora.
const VEICULO_CITADO_RE = /\bBacci(?:\s+Not[ií]cias)?\b|\bRevista\s+Oeste\b|\bJovem\s+Pan\b|\bBBC(?:\s+News)?\b|\bCNN\b|\bReuters\b|\bAFP\b|\bAssociated\s+Press\b|\bAP\s+News\b|\bAl\s+Jazeera\b|\bBloomberg\b|\bDeutsche\s+Welle\b|\bNew\s+York\s+Post\b|\bFolha\s+de\s+S[ãa]o\s+Paulo\b|\bO\s+Globo\b|\bG1\b|\bUOL\b|\bEstad[ãa]o\b|\bTerra\b|\bR7\b|\bSBT\b|\bBand\s+News\b|\bVeja\b|\bExame\b|\bCartaCapital\b|\bPoder360\b|\bGazeta\s+do\s+Povo\b|\bMetr[óo]poles\b|\bInfoMoney\b|\bOfuxico\b/i;

// Validação leve para Brasil ON — NÃO reusa validar() (mínimo 2000 chars, 5
// parágrafos, etc — pensado pra matéria longa padrão OVC). Conteúdo-fonte aqui
// é tabloide/curto, frequentemente 2-3 frases (ex real de Roberto, 11/08/2026).
// Checa só o essencial: estrutura presente, título numa faixa sadia, corpo em
// HTML de verdade, sem markdown/metadados vazando, sem recusa da IA vazando.
// 13/08/2026 — Roberto pediu 3 acréscimos, aplicados aos 3 canais que usam
// esta função (Brasil ON, Jovem Pan Política, Internacional): cabeçalho com
// assinatura "Redação OVC" + data, 10 hashtags ao final, e proibição total
// de citar outro veículo/agência de imprensa no corpo (ver VEICULO_CITADO_RE).
function validarBrasilOn(content) {
  const erros = [];
  if (!content?.titulo || !content?.corpo) return ["estrutura ausente"];
  content.titulo = stripTitle(content.titulo);
  const corpo = String(content.corpo || "").trim();
  const texto = plain(corpo);
  if (content.titulo.length < 20 || content.titulo.length > 120) erros.push("titulo fora da faixa");
  if (texto.length < 60) erros.push("texto curto demais");
  if (/\*\*|^##|\n##|TITULO:|META_TITLE:|META_DESCRICAO:/m.test(corpo)) erros.push("markdown/metadados no corpo");
  if (!/<p\b/i.test(corpo)) erros.push("sem paragrafo html");
  if (/não foi possível|conteúdo insuficiente|não há informações suficientes|inconsistencia/i.test(texto)) erros.push("recusa vazou");
  // 18/12/2026 — removidas as 2 checagens abaixo (cabeçalho "Redação OVC" e
  // 8+ hashtags): eram exigidas pelos kernels próprios de cada canal
  // (BRASILON_KERNEL etc.), agora substituídos pelo MASTER_PROMPT em 100%
  // do pipeline (pedido explícito de Roberto) — e o MASTER_PROMPT PROÍBE
  // exatamente essa assinatura (TRAVA ABSOLUTA #5, "o portal não fala de
  // si mesmo") e nunca gera hashtag no corpo. Mantidas sem alteração: nada
  // dessas 2 era sobre "quantidade mínima de caracteres" — eram sobre
  // formato, que mudou de propósito com a troca de prompt.
  if (VEICULO_CITADO_RE.test(texto)) erros.push("cita outro veiculo/jornalista no corpo");
  return erros;
}

// Grace period entre "primeira vez que a matéria aparece na listagem da fonte" e
// "scrape+publicação" — 13/08/2026, Roberto: "a reescrita deve ser da materia
// completa, COMPLETA e sempre COMPLETA". Root cause real de matérias raspadas
// incompletas (ex: Flávio Bolsonaro/Missão em 13/08, Jovem Pan Política): notícia
// em desenvolvimento é raspada no exato instante em que aparece na seção da fonte,
// antes dela terminar de atualizar com apuração/declarações/resposta oficial.
// Como Brasil ON/Jovem Pan Política/Internacional rodam a cada ~15min (ver
// pipeline-cron.yml), a solução mais simples e robusta é: só publicar um link na
// SEGUNDA vez que ele aparecer entre os candidatos (ou seja, pelo menos ~15min já
// se passaram desde a 1ª vez que foi visto) — dá tempo real da fonte terminar a
// matéria antes da gente raspar. Guarda o "primeiro visto" na tabela config
// (JSON {link: timestampMs}), uma chave por canal — nunca compartilhada entre eles.
// Entradas com mais de 24h são podadas a cada chamada (nunca crescem sem limite).
async function filtrarCandidatosProntos(canalKey, links) {
  const cfgKey = `SEEN_LINKS_${canalKey}`;
  let mapa = {};
  let selectErr = null;
  try {
    const { data, error } = await supabase.from("config").select("value").eq("key", cfgKey).maybeSingle();
    if (error) selectErr = error.message || String(error);
    if (data?.value) mapa = JSON.parse(data.value) || {};
  } catch (e) { mapa = {}; selectErr = e?.message || String(e); }

  const agora = Date.now();
  const UM_DIA = 24 * 60 * 60 * 1000;
  const prontos = new Set();
  let mudou = false;

  for (const link of links) {
    if (!link) continue;
    if (!mapa[link]) {
      mapa[link] = agora;
      mudou = true;
    } else {
      prontos.add(link);
    }
  }

  for (const link of Object.keys(mapa)) {
    if (agora - mapa[link] > UM_DIA) { delete mapa[link]; mudou = true; }
  }

  let upsertErr = null;
  if (mudou) {
    // 13/08/2026 — CAUSA RAIZ REAL confirmada em produção: .upsert(...,{onConflict:"key"})
    // falhava SEMPRE com "there is no unique or exclusion constraint matching the ON
    // CONFLICT specification" — a coluna `key` da tabela config NÃO TEM constraint
    // unique/PK no banco, apesar de todo o resto do código assumir que tem. O catch(_){}
    // original engolia esse erro silenciosamente, então SEEN_LINKS_* nunca persistia
    // nada, para sempre, sem nenhuma pista. Fix: update-se-existir, senão insert — não
    // depende de nenhum ON CONFLICT/constraint, funciona com o schema real da tabela.
    try {
      const payload = { value: JSON.stringify(mapa), updated_at: new Date().toISOString() };
      const { data: updated, error: updErr } = await supabase.from("config").update(payload).eq("key", cfgKey).select("key");
      if (updErr) { upsertErr = updErr.message || String(updErr); }
      else if (!updated || !updated.length) {
        const { error: insErr } = await supabase.from("config").insert({ key: cfgKey, ...payload });
        if (insErr) upsertErr = insErr.message || String(insErr);
      }
    } catch (e) { upsertErr = e?.message || String(e); }
  }

  // 13/08/2026 — diagnóstico temporário: mantido para confirmar em produção que o
  // fix (update-ou-insert) realmente persiste agora, sem mais upsertErr.
  prontos.__debug = { selectErr, upsertErr, mudou };
  return prontos;
}

async function autoBrasilOn(req, res, rec) {
  const start = Date.now();
  // 20/09/2026 — bug real pré-existente (não introduzido agora): esta
  // função reconstruía `body` a partir de req.body puro, ignorando que o
  // handler principal já monta `body` a partir de req.query em chamadas
  // GET (é assim que o cron nativo da Vercel chama, ver vercel.json —
  // sempre GET, nunca manda corpo). Resultado: dentro desta função,
  // body.count/body.brasilon_url etc sempre vinham vazios em produção,
  // mesmo quando a URL chamada tinha esses parâmetros — confirmado ao
  // vivo (candidates:15 idêntico com e sem &brasilon_url= na query).
  // Mesma lógica do handler principal (linha ~1395), replicada aqui.
  const isCronTrigger = req.method === "GET" && req.query?.pass === CRON_TOKEN;
  const body = isCronTrigger ? { ...req.query } : (req.body || {});
  const count = Math.min(parseInt(body.count) || 2, 4);
  if (pausaNoturnaAtiva()) return res.status(200).json({ status: "pausado_madrugada", janela: "06h-17h BRT", tipo: "brasilon", generated: 0 });
  const cotaOvc = await cotaOvcDisponivel("brasilon");
  if (!cotaOvc.ok) return res.status(200).json({ status: "limite_diario_atingido", tipo: "brasilon", ...cotaOvc, generated: 0 });
  // 20/09/2026 — Roberto: "a essa hora da madrugada não vai ter nada
  // novo. Pega uma matéria e um vídeo aleatório do site dele do dia de
  // ontem e faz" — teste pontual com URL específica, contorna a busca
  // automática de candidatos E o grace-period gate (filtrarCandidatosProntos,
  // pensado pra matéria fresca ainda em atualização — não faz sentido pra
  // uma matéria de ontem já estável). NUNCA usado pelo cron automático.
  // NUNCA usar body.url aqui — esse nome já é interceptado por
  // `if (body.url || body.texto) return manual(...)` no dispatcher
  // (linha ~1444), ANTES de body.tipo==="brasilon" ser sequer checado —
  // bug real confirmado ao vivo (HTTP 400 "Fonte curta demais", vindo
  // de manual(), nunca chegava aqui). Nome próprio evita a colisão.
  const urlManual = String(body.brasilon_url || "").trim();
  let items;
  if (urlManual) {
    items = [{ link: urlManual, source: "Bacci Notícias", title: "", description: "", pubDate: new Date().toISOString() }];
  } else {
    const candidatos = await buscarCandidatosBrasilOn();
    const seen = new Set();
    const brutos = candidatos.filter(i => i?.link && !seen.has(i.link) && seen.add(i.link)).slice(0, 20);
    const prontos = await filtrarCandidatosProntos("BRASILON", brutos.map(i => i.link));
    items = brutos.filter(i => prontos.has(i.link));
    if (!items.length) {
      return res.status(200).json({ status: "ok", generated: 0, tipo: "brasilon", candidates: 0, info: "no_brasilon_news", brutosLen: brutos.length, prontosLen: prontos.size, debug: prontos.__debug });
    }
  }
  let generated = 0;
  const geradosAgora = [];
  for (const item of items) {
    if (Date.now() - start > 50000 || generated >= count) break;
    if (pautaParecida(item.title || "", rec.sourceTitulos)) continue;
    let a, sourceText;
    try {
      a = await scrape(item.link, { timeout: 3500 });
      sourceText = [a.text, item.description, item.title].filter(Boolean).join("\n\n").trim();
      // 20/09/2026 — Roberto, direto: "isso deve funcionar assim na
      // raspagem do bacci - nao importa se o texto é curto". Removido o
      // piso de tamanho (era 100 chars, antes disso 300) — boa parte dos
      // posts do Bacci é repost de Instagram com legenda mínima e vídeo
      // anexado; barrar por tamanho de texto descartava justo o candidato
      // com vídeo, só por causa do texto curto. Só descarta texto
      // genuinamente vazio (falha total de scrape/sem legenda nenhuma).
      if (!sourceText) continue;
      // Autopromoção de programa de TV/rádio do próprio site fonte — não é
      // notícia. Caso real reportado por Roberto 11/08/2026 ("Programa
      // Esporte sem Firula é exibido diariamente ao meio-dia"). Ver
      // core/brasilon.js.
      if (pareceAnuncioDePrograma(item.title || a.title || "", sourceText)) continue;
    } catch (_) { continue; }
    const hash = crypto.createHash("md5").update(item.link + "_brasilon").digest("hex");
    const { data: dup } = await supabase.from("posts").select("id").eq("hash", hash).maybeSingle();
    if (dup) continue;
    try {
      const content = await rewritePortal(sourceText, item.title || a.title || "", rec.contexto);
      content.categoria = "brasil-on";
      content.subcategoria = "Brasil ON";
      const erros = validarBrasilOn(content);
      if (erros.length) continue;
      if (pautaParecida(content.titulo, rec.titulos.concat(geradosAgora))) continue;
      const sourceImage = a.image || "";
      // 08/12/2026 — mesmo fix de autoEconomia()/autoJovempanPolitica():
      // skipVision:true era no-op, sem autorização de Roberto pra manter
      // marca visível. Trocado por geminiVision:true por consistência —
      // mesma regra geral ("não pode ter NADA que mostre vier de outro
      // veículo") vale pro Bacci também, mesmo sem allowCompetitorImage.
      const img = sourceImage
        ? await processAndSaveImage(sourceImage, hash.slice(0, 12), start, { watermarkLabel: "", geminiVision: true })
        : null;
      // NUNCA publicar Brasil ON sem imagem — Roberto, 11/08/2026: "e est é a
      // imagem que iremos usar. da pripria materia, sempre." A extração de
      // og:image (scrape()) falha de forma intermitente pra Revista Oeste
      // (Cloudflare bloqueia parte dos requests) sem dar pra confirmar 100%
      // a causa exata daqui. Em vez de publicar sem foto, pula o candidato —
      // ele volta a aparecer em rodadas futuras do RSS/homepage até um
      // scrape bem-sucedido conseguir a imagem.
      if (!img) {
        await log("info", `[brasilon] SKIP sem imagem — ${item.source}: ${content.titulo?.slice(0, 50)} | sourceImage:${sourceImage || "(vazio)"}`);
        continue;
      }
      const post = await salvarBrasilOn(content, hash, img, item.source);
      if (!post) continue;
      await log("info", `[brasilon] ${item.source}: ${content.titulo?.slice(0, 50)} | img:ok`);
      geradosAgora.push(content.titulo);
      generated++;
      // 21/09/2026 — sempre tenta, sem teto (ver comentário acima de
      // enfileirarReelBacciSeHouver). Não bloqueia a rodada nem conta como
      // falha da matéria — melhor esforço.
      await enfileirarReelBacciSeHouver(post.id, item.link);
    } catch (_) { continue; }
  }
  return res.status(200).json({ status: "ok", generated, tipo: "brasilon", candidates: items.length });
}

// ═══════════════════════════════════════════════════════════════════════════
// JOVEM PAN POLÍTICA — 12/08/2026, Roberto Terrasan: "vamos usar algumas das
// fontes que ja temos no pipe... fazer a reescrita com publicacao automatica,
// se consefuirmos raspar imagens e elas estiverem limpas sem logo, sem marca,
// sem nada. assim como no bacci." + "tem que ser na jovem pan politica, o
// link certo é o que te mandei aqui agora" (https://jovempan.com.br/politica/).
//
// MESMA ESTRUTURA do Brasil ON/Bacci acima — publica direto (status:publicado,
// approved:true), sem fila de aprovação, mesma lógica de dedup (4 camadas),
// mesma regra de imagem (SEMPRE da própria matéria, SEM marca d'água OVC,
// SEM filtro Vision — confirmado 12/08/2026 que a Jovem Pan não usa logo nem
// marca d'água nas próprias fotos, testado com 4 amostras reais + confirmação
// visual do Roberto). Categoria SEMPRE "politica" (forçada — content.categoria
// nunca decide sozinho aqui, diferente do pipeline geral).
async function salvarJovempanPolitica(content, hash, img, fonte) {
  const titulo = stripTitle(content.titulo);
  const comentario_fixado = (content.meta_descricao || "").trim();
  const metaTitle = stripTitle(content.meta_title || content.titulo);
  const publishedAt = new Date().toISOString();
  const classif = classificarSubsecaoReal("politica", titulo, content.corpo);
  const { data, error } = await supabase.from("posts").insert({
    titulo, conteudo: content.corpo,
    comentario_fixado, imagem: img || null, hash,
    status: "publicado", approved: true, publish_method: "jovempan_politica",
    published_at: publishedAt,
    user_tags: JSON.stringify(["politica"]), subcategoria: classif.label,
    subcategoria_slug: classif.slug, collaborators: "[]",
    tipo_conteudo: "padrao",
    metrics: { foco_keyword: content.foco_keyword || "", meta_title: metaTitle, fonte_brasilon: fonte || "", autor_slug: sortearAutorGeral() },
    priority: 0, retry_count: 0, max_retries: 3
  }).select("id").single();
  if (error) return null;
  // DE-PARA Brasil ON — categoria politica sempre entra lá (Roberto, 04/09/2026).
  await mirrorPostToBrasilOn({
    id: data.id, titulo, conteudo: content.corpo, comentario_fixado, imagem: img || null,
    metrics: { meta_title: metaTitle }, user_tags: ["politica"], subcategoria_slug: "politica",
    published_at: publishedAt
  });
  await pingIndexingForPost(data.id, titulo, "politica");
  return { id: data.id, titulo };
}

async function autoJovempanPolitica(req, res, rec) {
  const start = Date.now();
  const body = req.body || {};
  const count = Math.min(parseInt(body.count) || 2, 4);
  if (pausaNoturnaAtiva()) return res.status(200).json({ status: "pausado_madrugada", janela: "06h-17h BRT", tipo: "jovempan_politica", generated: 0 });
  const cotaOvc = await cotaOvcDisponivel("jovempan_politica");
  if (!cotaOvc.ok) return res.status(200).json({ status: "limite_diario_atingido", tipo: "jovempan_politica", ...cotaOvc, generated: 0 });
  const candidatos = await buscarCandidatosJovempanPolitica();
  const seen = new Set();
  const brutos = candidatos.filter(i => i?.link && !seen.has(i.link) && seen.add(i.link)).slice(0, 20);
  const prontos = await filtrarCandidatosProntos("JOVEMPAN_POLITICA", brutos.map(i => i.link));
  const items = brutos.filter(i => prontos.has(i.link));
  if (!items.length) {
    return res.status(200).json({ status: "ok", generated: 0, tipo: "jovempan_politica", candidates: 0, info: "no_jovempan_politica_news", brutosLen: brutos.length, prontosLen: prontos.size, debug: prontos.__debug });
  }
  let generated = 0;
  const geradosAgora = [];
  // Debug de descarte — 12/08/2026: 1ª rodada real deu candidates:15,
  // generated:0, sem nenhum log visível de qual barreira derrubou tudo.
  // Mesmo padrão de diagnóstico já usado em autoOutrosEsportesCurtinhas()
  // (campo "falhas") — ajuda a próxima sessão a não ter que adivinhar de novo.
  const falhas = { pautaFonte: 0, scrapeErro: 0, textoCurto: 0, promo: 0, anuncioPrograma: 0, hashDup: 0, rewriteErro: 0, validacao: 0, pautaTitulo: 0, semImagem: 0 };
  for (const item of items) {
    if (Date.now() - start > 50000 || generated >= count) break;
    if (pautaParecida(item.title || "", rec.sourceTitulos)) { falhas.pautaFonte++; continue; }
    let a, sourceText;
    try {
      // allowCompetitorImage:true — 13/08/2026: causa raiz real de
      // generated:0 com candidates:15 (falhas.semImagem:7 confirmado ao
      // vivo). core/scraper.js bloqueia jovempan.com.br por padrão como
      // domínio concorrente (correto na pipeline geral), mas aqui a
      // imagem DEVE ser sempre a da própria Jovem Pan — mesma estrutura
      // do Bacci/Brasil ON. Ver comentário completo em core/scraper.js.
      a = await scrape(item.link, { allowCompetitorImage: true, timeout: 3500 });
      sourceText = [a.text, item.description, item.title].filter(Boolean).join("\n\n").trim();
      if (sourceText.length < 100) { falhas.textoCurto++; continue; }
      // Roberto, 12/08/2026: "ATENCAO PARA PROMOCOES, PROPAGANDAS, ANUNCIOS,
      // ETC" — segunda barreira contra publieditorial disfarçado de matéria
      // (a primeira é o filtro de URL em core/jovempanpolitica.js).
      if (pareceConteudoPromocional(item.title || a.title || "", sourceText)) { falhas.promo++; continue; }
      // Jovem Pan é emissora de rádio/TV — mesmo risco de autopromoção de
      // programa já achado e corrigido na Bacci (Bug real 08/08/2026, ver
      // core/brasilon.js). Reaproveita o mesmo filtro por segurança.
      if (pareceAnuncioDePrograma(item.title || a.title || "", sourceText)) { falhas.anuncioPrograma++; continue; }
    } catch (_) { falhas.scrapeErro++; continue; }
    const hash = crypto.createHash("md5").update(item.link + "_jovempan_politica").digest("hex");
    const { data: dup } = await supabase.from("posts").select("id").eq("hash", hash).maybeSingle();
    if (dup) { falhas.hashDup++; continue; }
    try {
      const content = await rewritePortal(sourceText, item.title || a.title || "", rec.contexto);
      content.categoria = "politica";
      content.subcategoria = "Política";
      const erros = validarBrasilOn(content);
      if (erros.length) { falhas.validacao++; continue; }
      if (pautaParecida(content.titulo, rec.titulos.concat(geradosAgora))) { falhas.pautaTitulo++; continue; }
      const sourceImage = a.image || "";
      // 08/12/2026 — mesmo fix de autoEconomia(): skipVision:true era no-op
      // (sem nenhuma autorização explícita de Roberto pra manter marca
      // visível, diferente de autoInternacional() com BBC). Mesmo risco
      // estrutural de banner/ad do veículo em allowCompetitorImage:true —
      // trocado por geminiVision:true.
      const img = sourceImage
        ? await processAndSaveImage(sourceImage, hash.slice(0, 12), start, { watermarkLabel: "", geminiVision: true })
        : null;
      if (!img) {
        falhas.semImagem++;
        await log("info", `[jovempan_politica] SKIP sem imagem — ${item.source}: ${content.titulo?.slice(0, 50)} | sourceImage:${sourceImage || "(vazio)"}`);
        continue;
      }
      const post = await salvarJovempanPolitica(content, hash, img, item.source);
      if (!post) continue;
      await log("info", `[jovempan_politica] ${item.source}: ${content.titulo?.slice(0, 50)} | img:ok`);
      geradosAgora.push(content.titulo);
      generated++;
    } catch (_) { falhas.rewriteErro++; continue; }
  }
  return res.status(200).json({ status: "ok", generated, tipo: "jovempan_politica", candidates: items.length, falhas });
}

// INTERNACIONAL — 13/08/2026, Roberto Terrasan: mesma estrutura do Brasil
// ON/Bacci e Jovem Pan Política. Fontes: BBC News + CNN International (ver
// core/internacional.js). "internacional cobre tudo o que for
// internacional, sem restrição de temas" — nunca restringe QUAL FONTE/TEMA
// é aceito, mas a partir de 19/11/2026 (Terrasan, ver classificarSubsecaoReal)
// classifica de verdade em qual das 12 subseções reais do menu a matéria já
// reescrita se encaixa, sem forçar: sem keyword batendo, cai em "Geral".
async function salvarInternacional(content, hash, img, fonte) {
  const titulo = stripTitle(content.titulo);
  const classif = classificarSubsecaoReal("internacional", titulo, content.corpo);
  const { data, error } = await supabase.from("posts").insert({
    titulo, conteudo: content.corpo,
    comentario_fixado: (content.meta_descricao || "").trim(), imagem: img || null, hash,
    status: "publicado", approved: true, publish_method: "internacional",
    published_at: new Date().toISOString(),
    user_tags: JSON.stringify(["internacional"]), subcategoria: classif.label,
    subcategoria_slug: classif.slug, collaborators: "[]",
    tipo_conteudo: "padrao",
    metrics: { foco_keyword: content.foco_keyword || "", meta_title: stripTitle(content.meta_title || content.titulo), fonte_brasilon: fonte || "", autor_slug: sortearAutorGeral() },
    priority: 0, retry_count: 0, max_retries: 3
  }).select("id").single();
  if (error) return null;
  await pingIndexingForPost(data.id, titulo, "internacional");
  return { id: data.id, titulo };
}

async function autoInternacional(req, res, rec) {
  const start = Date.now();
  const body = req.body || {};
  const count = Math.min(parseInt(body.count) || 2, 4);
  if (pausaNoturnaAtiva()) return res.status(200).json({ status: "pausado_madrugada", janela: "06h-17h BRT", tipo: "internacional", generated: 0 });
  const cotaOvc = await cotaOvcDisponivel("internacional");
  if (!cotaOvc.ok) return res.status(200).json({ status: "limite_diario_atingido", tipo: "internacional", ...cotaOvc, generated: 0 });
  const candidatos = await buscarCandidatosInternacional();
  const seen = new Set();
  const brutos = candidatos.filter(i => i?.link && !seen.has(i.link) && seen.add(i.link)).slice(0, 25);
  const prontos = await filtrarCandidatosProntos("INTERNACIONAL", brutos.map(i => i.link));
  const items = brutos.filter(i => prontos.has(i.link));
  if (!items.length) {
    // 13/08/2026 — diagnóstico temporário: brutosLen distingue "scraping BBC/CNN
    // não achou nada a partir do IP da Vercel" (brutosLen:0) de "grace-period
    // gate nunca marca nada como pronto" (brutosLen>0, prontosLen:0) — candidates:0
    // sozinho não permitia diferenciar essas duas causas radicalmente diferentes.
    return res.status(200).json({ status: "ok", generated: 0, tipo: "internacional", candidates: 0, info: "no_internacional_news", brutosLen: brutos.length, prontosLen: prontos.size, debug: prontos.__debug });
  }
  let generated = 0;
  const geradosAgora = [];
  // Mesmo contador de diagnóstico usado em jovempan_politica — evita
  // repetir a investigação às cegas de generated:0/candidates:N.
  const falhas = { pautaFonte: 0, scrapeErro: 0, textoCurto: 0, promo: 0, hashDup: 0, rewriteErro: 0, validacao: 0, pautaTitulo: 0, semImagem: 0 };
  for (const item of items) {
    if (Date.now() - start > 50000 || generated >= count) break;
    if (pautaParecida(item.title || "", rec.sourceTitulos)) { falhas.pautaFonte++; continue; }
    let a, sourceText;
    try {
      // Nem bbc.com nem cnn.com estão em COMPETITOR_IMG_HOSTS
      // (core/scraper.js) — não precisa de allowCompetitorImage aqui.
      // timeout:3500 — 14/08/2026: scrape() padrão (7000ms) sozinho já
      // consumia quase todo o budget ~10s do Vercel Hobby; confirmado ao
      // vivo que até count:1 estourava sem resposta (curl --max-time 10
      // → HTTP:000). Ver comentário completo em core/scraper.js.
      a = await scrape(item.link, { timeout: 3500 });
      sourceText = [a.text, item.description, item.title].filter(Boolean).join("\n\n").trim();
      if (sourceText.length < 100) { falhas.textoCurto++; continue; }
      if (pareceConteudoPromocionalIntl(item.title || a.title || "", sourceText)) { falhas.promo++; continue; }
    } catch (_) { falhas.scrapeErro++; continue; }
    const hash = crypto.createHash("md5").update(item.link + "_internacional").digest("hex");
    const { data: dup } = await supabase.from("posts").select("id").eq("hash", hash).maybeSingle();
    if (dup) { falhas.hashDup++; continue; }
    try {
      const content = await rewritePortal(sourceText, item.title || a.title || "", rec.contexto);
      content.categoria = "internacional";
      content.subcategoria = "Internacional";
      const erros = validarBrasilOn(content);
      if (erros.length) { falhas.validacao++; continue; }
      if (pautaParecida(content.titulo, rec.titulos.concat(geradosAgora))) { falhas.pautaTitulo++; continue; }
      const sourceImage = a.image || "";
      // skipVision:true — 13/08/2026: Roberto autorizou expressamente usar
      // imagem com marca d'água do veículo de origem aqui ("nao tem
      // problema... podem usar estas... que usem marca dagua"). Sem
      // skipVision, o filtro de Vision (is_illustration/marca) rejeitaria
      // exatamente as imagens que ele quer manter — ver core/internacional.js.
      const img = sourceImage
        ? await processAndSaveImage(sourceImage, hash.slice(0, 12), start, { watermarkLabel: "", skipVision: true })
        : null;
      if (!img) {
        falhas.semImagem++;
        await log("info", `[internacional] SKIP sem imagem — ${item.source}: ${content.titulo?.slice(0, 50)} | sourceImage:${sourceImage || "(vazio)"}`);
        continue;
      }
      const post = await salvarInternacional(content, hash, img, item.source);
      if (!post) continue;
      await log("info", `[internacional] ${item.source}: ${content.titulo?.slice(0, 50)} | img:ok`);
      geradosAgora.push(content.titulo);
      generated++;
    } catch (_) { falhas.rewriteErro++; continue; }
  }
  return res.status(200).json({ status: "ok", generated, tipo: "internacional", candidates: items.length, falhas });
}

// ECONOMIA/MERCADO/FINANÇAS — 13/11/2026, Roberto Terrasan: "quero que
// aumente os conteudos de economia, mercado, financas, etc" — mesma
// estrutura de Brasil ON/Jovem Pan Política/Internacional. Fontes: Valor
// Econômico, Money Times e Seu Dinheiro (ver core/economia.js). Categoria
// decidida por fonte: Valor → "economia", Money Times/Seu Dinheiro →
// "financas" (ver item.categoria em core/economia.js).
async function salvarEconomia(content, hash, img, fonte, categoria) {
  const cat = categoria === "financas" ? "financas" : "economia";
  const titulo = stripTitle(content.titulo);
  const classif = classificarSubsecaoReal(cat, titulo, content.corpo);
  const { data, error } = await supabase.from("posts").insert({
    titulo, conteudo: content.corpo,
    comentario_fixado: (content.meta_descricao || "").trim(), imagem: img || null, hash,
    status: "publicado", approved: true, publish_method: "economia_mercado",
    published_at: new Date().toISOString(),
    user_tags: JSON.stringify([cat]), subcategoria: classif.label,
    subcategoria_slug: classif.slug, collaborators: "[]",
    tipo_conteudo: "padrao",
    metrics: { foco_keyword: content.foco_keyword || "", meta_title: stripTitle(content.meta_title || content.titulo), fonte_brasilon: fonte || "", autor_slug: sortearAutorGeral() },
    priority: 0, retry_count: 0, max_retries: 3
  }).select("id").single();
  if (error) return null;
  await pingIndexingForPost(data.id, titulo, cat);
  return { id: data.id, titulo };
}

async function autoEconomia(req, res, rec) {
  const start = Date.now();
  const body = req.body || {};
  const count = Math.min(parseInt(body.count) || 2, 4);
  if (pausaNoturnaAtiva()) return res.status(200).json({ status: "pausado_madrugada", janela: "06h-17h BRT", tipo: "economia_mercado", generated: 0 });
  const cotaOvc = await cotaOvcDisponivel("economia_mercado");
  if (!cotaOvc.ok) return res.status(200).json({ status: "limite_diario_atingido", tipo: "economia_mercado", ...cotaOvc, generated: 0 });
  const candidatos = await buscarCandidatosEconomia();
  const seen = new Set();
  const brutos = candidatos.filter(i => i?.link && !seen.has(i.link) && seen.add(i.link)).slice(0, 25);
  const prontos = await filtrarCandidatosProntos("ECONOMIA", brutos.map(i => i.link));
  const items = brutos.filter(i => prontos.has(i.link));
  if (!items.length) {
    return res.status(200).json({ status: "ok", generated: 0, tipo: "economia_mercado", candidates: 0, info: "no_economia_news", brutosLen: brutos.length, prontosLen: prontos.size, debug: prontos.__debug });
  }
  let generated = 0;
  const geradosAgora = [];
  const falhas = { pautaFonte: 0, scrapeErro: 0, textoCurto: 0, promo: 0, hashDup: 0, rewriteErro: 0, validacao: 0, pautaTitulo: 0, semImagem: 0, foraDeTema: 0 };
  for (const item of items) {
    if (Date.now() - start > 50000 || generated >= count) break;
    if (pautaParecida(item.title || "", rec.sourceTitulos)) { falhas.pautaFonte++; continue; }
    let a, sourceText;
    try {
      // valor.com.br e seudinheiro.com já estão em COMPETITOR_IMG_HOSTS
      // (core/scraper.js) — allowCompetitorImage obrigatório aqui, mesmo
      // motivo já usado em Jovem Pan Política/jovempan.com.br e
      // Futebol/GE Globo: fonte single-purpose aprovada por Roberto,
      // imagem sempre da própria fonte.
      a = await scrape(item.link, { timeout: 3500, allowCompetitorImage: true });
      sourceText = [a.text, item.description, item.title].filter(Boolean).join("\n\n").trim();
      if (sourceText.length < 100) { falhas.textoCurto++; continue; }
      if (pareceConteudoPromocionalEconomia(item.title || a.title || "", sourceText)) { falhas.promo++; continue; }
    } catch (_) { falhas.scrapeErro++; continue; }
    const hash = crypto.createHash("md5").update(item.link + "_economia").digest("hex");
    const { data: dup } = await supabase.from("posts").select("id").eq("hash", hash).maybeSingle();
    if (dup) { falhas.hashDup++; continue; }
    try {
      const content = await rewritePortal(sourceText, item.title || a.title || "", rec.contexto);
      // 08/12/2026 — ver comentário completo em ECONOMIA_KERNEL (core/
      // ai_portal.js): o feed de Valor Econômico às vezes mistura
      // cultura/entretenimento junto com economia real (ex: crítica de
      // "Blade Runner 2099" publicada como matéria de economia). A IA já
      // lê o texto-fonte inteiro e se autoavalia via RELEVANTE: sim/não —
      // rejeitamos aqui, antes de forçar categoria/publicar, em vez de
      // confiar cegamente na fonte RSS pra decidir o tema.
      if (content.relevante === false) {
        falhas.foraDeTema++;
        await log("info", `[economia] SKIP fora de tema — ${item.source}: ${content.titulo?.slice(0, 60)}`);
        continue;
      }
      content.categoria = item.categoria === "financas" ? "financas" : "economia";
      content.subcategoria = content.categoria === "financas" ? "Finanças" : "Economia";
      const erros = validarBrasilOn(content);
      if (erros.length) { falhas.validacao++; continue; }
      if (pautaParecida(content.titulo, rec.titulos.concat(geradosAgora))) { falhas.pautaTitulo++; continue; }
      const sourceImage = a.image || "";
      // 08/12/2026 — BUG REAL CONFIRMADO por Roberto, com print real: posts
      // deste canal saíram com banner de ASSINATURA do próprio Valor
      // Econômico ("Green November", "R$ 14,90/mês", "EU QUERO") como foto
      // de capa — a Valor serve esse og:image em artigos paywalled (e um
      // fb_marca.png igualmente auto-promocional em todo link /patrocinado/
      // — ver filtro de URL em core/economia.js). skipVision:true aqui era
      // um no-op herdado (ver nota em core/image_processor.js) — NENHUM
      // vision-check rodava, e o bloqueio por regex de URL
      // (BLOCKED_IMG/core/scraper.js) não pega uma arte gráfica com o
      // logo "Valor" desenhado nos próprios pixels. Trocado por
      // geminiVision:true — mesmo mecanismo já em produção desde 25/08/2026
      // em Fofocas/Giro (rejeita has_logo_or_watermark/is_illustration via
      // Gemini Vision, fail-closed). 12 posts com o banner "Green November"
      // e 9 com "a decisão importa" já publicados foram removidos/corrigidos
      // separadamente (ver CLAUDE.md).
      const img = sourceImage
        ? await processAndSaveImage(sourceImage, hash.slice(0, 12), start, { watermarkLabel: "", geminiVision: true })
        : null;
      if (!img) {
        falhas.semImagem++;
        await log("info", `[economia] SKIP sem imagem — ${item.source}: ${content.titulo?.slice(0, 50)} | sourceImage:${sourceImage || "(vazio)"}`);
        continue;
      }
      const post = await salvarEconomia(content, hash, img, item.source, item.categoria);
      if (!post) continue;
      await log("info", `[economia] ${item.source}: ${content.titulo?.slice(0, 50)} | img:ok`);
      geradosAgora.push(content.titulo);
      generated++;
    } catch (_) { falhas.rewriteErro++; continue; }
  }
  return res.status(200).json({ status: "ok", generated, tipo: "economia_mercado", candidates: items.length, falhas });
}

// GIRO — 30/08/2026, Roberto Terrasan: mesma estrutura de Brasil ON/Bacci,
// Jovem Pan Política e Internacional. Fontes: Ofuxico + Terra Diversão &
// Gente (ver core/fofocas.js). Categoria própria "giro" — categoria NOVA e
// dedicada, criada 30/08/2026 a pedido explícito de Roberto ("EU QUERO UMA
// NOVA CATEGORIA PRA ISSO / MAS NAO COM ESSES NOMES DE BAIXO VALOR / [...]
// É UMA CATEGORIA DO ZERO EM? NAO MISTURA NADA DISSO COM OUTRAS"). Antes
// desta data o conteúdo caía em brasil-on/subcategoria "Famosos" — migrado
// pra categoria própria, sem mistura com brasil-on.
async function salvarFofocas(content, hash, img, fonte) {
  const titulo = stripTitle(content.titulo);
  const comentario_fixado = (content.meta_descricao || "").trim();
  const metaTitle = stripTitle(content.meta_title || content.titulo);
  const publishedAt = new Date().toISOString();
  const { data, error } = await supabase.from("posts").insert({
    titulo, conteudo: content.corpo,
    comentario_fixado, imagem: img || null, hash,
    status: "publicado", approved: true, publish_method: "fofocas",
    published_at: publishedAt,
    user_tags: JSON.stringify(["giro"]), subcategoria: "Giro",
    subcategoria_slug: "geral", collaborators: "[]",
    tipo_conteudo: "padrao",
    metrics: { foco_keyword: content.foco_keyword || "", meta_title: metaTitle, fonte_brasilon: fonte || "", autor_slug: sortearAutorGeral() },
    priority: 0, retry_count: 0, max_retries: 3
  }).select("id").single();
  if (error) return null;
  // 08/09/2026 — DE-PARA Giro → Brasil ON, a pedido explícito de Roberto:
  // "GIRO É UMA CATEGORIA DO OVC QUE DEVERIA ESTAR INTEGRADA COM O
  // INSTAGRAM DO BRASIL ON, VINCULE ELA". Mesmo padrão de salvarBrasilOn()/
  // salvarJovempanPolitica() — 100% best-effort, nunca lança exceção, nunca
  // pode quebrar a publicação real no OVC.
  await mirrorPostToBrasilOn({
    id: data.id, titulo, conteudo: content.corpo, comentario_fixado, imagem: img || null,
    metrics: { meta_title: metaTitle }, user_tags: ["giro"], subcategoria_slug: "geral",
    published_at: publishedAt
  });
  await pingIndexingForPost(data.id, titulo, "giro");
  return { id: data.id, titulo };
}

async function autoFofocas(req, res, rec) {
  const start = Date.now();
  const body = req.body || {};
  const count = Math.min(parseInt(body.count) || 2, 4);
  if (pausaNoturnaAtiva()) return res.status(200).json({ status: "pausado_madrugada", janela: "06h-17h BRT", tipo: "fofocas", generated: 0 });
  const cotaOvc = await cotaOvcDisponivel("fofocas");
  if (!cotaOvc.ok) return res.status(200).json({ status: "limite_diario_atingido", tipo: "fofocas", ...cotaOvc, generated: 0 });
  const candidatos = await buscarCandidatosFofocas();
  const seen = new Set();
  const brutos = candidatos.filter(i => i?.link && !seen.has(i.link) && seen.add(i.link)).slice(0, 20);
  const prontos = await filtrarCandidatosProntos("FOFOCAS", brutos.map(i => i.link));
  const items = brutos.filter(i => prontos.has(i.link));
  if (!items.length) {
    return res.status(200).json({ status: "ok", generated: 0, tipo: "fofocas", candidates: 0, info: "no_fofocas_news", brutosLen: brutos.length, prontosLen: prontos.size, debug: prontos.__debug });
  }
  let generated = 0;
  const geradosAgora = [];
  const falhas = { pautaFonte: 0, scrapeErro: 0, textoCurto: 0, promo: 0, anuncioPrograma: 0, hashDup: 0, rewriteErro: 0, validacao: 0, pautaTitulo: 0, semImagem: 0 };
  for (const item of items) {
    if (Date.now() - start > 50000 || generated >= count) break;
    if (pautaParecida(item.title || "", rec.sourceTitulos)) { falhas.pautaFonte++; continue; }
    let a, sourceText;
    try {
      // Nem ofuxico.com.br nem assets.portalleodias.com (CDN de imagem da
      // Leo Dias) estão em COMPETITOR_IMG_HOSTS — não precisa de
      // allowCompetitorImage.
      a = await scrape(item.link, { timeout: 3500 });
      sourceText = [a.text, item.description, item.title].filter(Boolean).join("\n\n").trim();
      if (sourceText.length < 100) { falhas.textoCurto++; continue; }
      if (pareceConteudoPromocionalFofocas(item.title || a.title || "", sourceText)) { falhas.promo++; continue; }
      if (pareceAnuncioDePrograma(item.title || a.title || "", sourceText)) { falhas.anuncioPrograma++; continue; }
    } catch (_) { falhas.scrapeErro++; continue; }
    const hash = crypto.createHash("md5").update(item.link + "_fofocas").digest("hex");
    const { data: dup } = await supabase.from("posts").select("id").eq("hash", hash).maybeSingle();
    if (dup) { falhas.hashDup++; continue; }
    try {
      const content = await rewritePortal(sourceText, item.title || a.title || "", rec.contexto);
      // Vestigial (validarBrasilOn() não lê estes campos e salvarFofocas()
      // grava os próprios valores fixos "giro"/"Giro" no banco) — mantido só
      // por clareza de leitura, já refletindo a categoria real desde a
      // criação do Giro (30/08/2026).
      content.categoria = "giro";
      content.subcategoria = "Giro";
      const erros = validarBrasilOn(content);
      if (erros.length) { falhas.validacao++; continue; }
      if (pautaParecida(content.titulo, rec.titulos.concat(geradosAgora))) { falhas.pautaTitulo++; continue; }
      const sourceImage = a.image || "";
      // geminiVision:true — 25/08/2026: achado real de logo "LEO DIAS"
      // visível numa imagem de amostra (flâmula de microfone, cobertura ao
      // vivo). Ver core/image_processor.js e core/fofocas.js pro detalhe.
      const img = sourceImage
        ? await processAndSaveImage(sourceImage, hash.slice(0, 12), start, { watermarkLabel: "", geminiVision: true })
        : null;
      if (!img) {
        falhas.semImagem++;
        await log("info", `[fofocas] SKIP sem imagem — ${item.source}: ${content.titulo?.slice(0, 50)} | sourceImage:${sourceImage || "(vazio)"}`);
        continue;
      }
      const post = await salvarFofocas(content, hash, img, item.source);
      if (!post) continue;
      await log("info", `[fofocas] ${item.source}: ${content.titulo?.slice(0, 50)} | img:ok`);
      geradosAgora.push(content.titulo);
      generated++;
    } catch (_) { falhas.rewriteErro++; continue; }
  }
  return res.status(200).json({ status: "ok", generated, tipo: "fofocas", candidates: items.length, falhas });
}

// ══════════════════════════════════════════════════════════════════════
// MOTOR DE COLUNAS DIÁRIAS — 22/12/2026, Roberto, ordem explícita: "quero
// que voce construa um motor de alimentacao que gere colunas
// automaticamente e diariamente para cada um dos seguintes colunistas:
// michele / adriana / beta / ovc". Roberto Terrasan fica de fora de
// propósito — ele escreve a própria coluna manualmente.
//
// Cada coluna é SEMPRE lastreada num artigo real já publicado pelo
// próprio OVC, na área de cobertura típica daquela persona (nunca inventa
// tema do zero — mesma garantia "nunca chutar fato" de todo o resto do
// pipeline) e reaproveita o MESMO motor de IA já existente e aprovado do
// "Editor de Colunas" manual (rewriteColuna(), core/ai_portal.js — kernel
// próprio, MASTER_PROMPT intocado, Regra Zero-B).
//
// Salva SEMPRE como pendente (status:"pendente", approved:false) — mesmo
// padrão de handleGerarColuna (api/manage.js) — nunca publica sozinho;
// Roberto revisa/aprova cada uma no admin, igual já faz hoje com toda
// coluna gerada por IA.
//
// `publish_method:"colunista"` fica FORA do teto diário geral do OVC
// (cotaOvcDisponivel) de propósito — esse teto é sobre volume de
// matéria/notícia (14/11/2026), nunca cobriu coluna de opinião, e
// handleGerarColuna (o caminho manual já existente) já roda assim há
// meses sem problema. Volume aqui é sempre baixo (no máx. 1 coluna/dia
// por persona, 4 personas = 4/dia).
//
// Cabeçalho/rodapé de coluna é formato INVIOLÁVEL (Roberto, 02/12/2026,
// ver COLUNISTA_LABEL/wrapColunaConteudo em api/manage.js) — duplicado
// aqui sem import cruzado (mesmo padrão já usado no projeto inteiro pra
// nunca importar um api/*.js de dentro do outro).
const COLUNA_AUTO_PERSONAS = {
  "michele-froiz":    { nome: "Michele Froiz",    tag: "Colunista Comportamento", bio: "Leve, sutil, fala a língua da galera sem perder substância.", categorias: ["familia", "giro"] },
  "adriana-ferreira": { nome: "Adriana Ferreira",  tag: "Colunista Investigativa", bio: "Intelectual, elegante, investigativa. Conservadora de alto nível.", categorias: ["politica", "brasil-on"] },
  "beta-ferreira":    { nome: "Beta Ferreira",     tag: "Colunista Internacional", bio: "Intelectual, elegante, provocativa. Nível dos maiores jornais globais.", categorias: ["internacional"] },
  "coluna-ovc":       { nome: "Coluna OVC",        tag: "Voz Institucional",       bio: "Padrão editorial OVC estilo coluna. Conservador, analítico, factual.", categorias: ["politica", "economia", "brasil-on"] }
};
const COLUNA_AUTO_NOME_COMPLETO = {
  "michele-froiz":    "Michele Froiz",
  "adriana-ferreira": "Adriana Ferreira",
  "beta-ferreira":    "Beta Ferreira",
  "coluna-ovc":       "Redação OVC"
};
// "coluna-ovc" sem handle próprio de propósito — mesmo comportamento real
// de wrapColunaConteudo()/COLUNISTA_INSTAGRAM_HANDLE em api/manage.js
// (fallback pro handle genérico @ovalorcapital).
const COLUNA_AUTO_INSTAGRAM_HANDLE = {
  "michele-froiz":    "amichelefroes",
  "adriana-ferreira": "adriana.ferreirasp",
  "beta-ferreira":    "souabetaferreira"
};
function wrapColunaConteudoAuto(conteudo, slug) {
  const nome = COLUNA_AUTO_NOME_COMPLETO[slug] || "Redação OVC";
  const dataExtenso = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "long", year: "numeric" });
  const handle = COLUNA_AUTO_INSTAGRAM_HANDLE[slug];
  const linhaHandle = `<p>@${handle || "ovalorcapital"}</p>`;
  const cabecalho = `<p><strong>COLUNA ${nome}</strong></p>${linhaHandle}<p>${dataExtenso}</p>`;
  const rodape = `<p><em>A opinião dos colunistas não reflete necessariamente a opinião do portal O Valor Capital e do Grupo Terrasan.</em></p>`;
  // rewriteColuna() já devolve HTML real (markdownToHtml + normalizarParagrafos
  // dentro de core/ai_portal.js) — nunca precisa do wrap de texto puro que
  // normalizarParagrafosTextoPuro() faz pra submissão manual (texto cru,
  // sem <p>) em handleAdminColunistaPost.
  return cabecalho + conteudo + rodape;
}
// Busca o artigo real mais recente do próprio OVC numa das categorias da
// persona, pra servir de lastro factual da coluna — nunca repete a MESMA
// fonte usada pelas últimas colunas dessa persona (se não houver nada
// novo, cai na mais recente mesmo assim; nunca trava o motor por isso).
async function buscarFonteColunaAuto(categorias, excluirIds) {
  let q = supabase.from("posts").select("id,titulo,conteudo")
    .eq("status", "publicado")
    .order("published_at", { ascending: false })
    .limit(10);
  q = categorias.length === 1
    ? q.like("user_tags", `%"${categorias[0]}"%`)
    : q.or(categorias.map(c => `user_tags.like.%"${c}"%`).join(","));
  const { data } = await q;
  const lista = data || [];
  return lista.find(p => !excluirIds.has(p.id)) || lista[0] || null;
}
async function autoColunaDiaria(req, res) {
  if (pausaNoturnaAtiva()) return res.status(200).json({ status: "pausado_madrugada", janela: "06h-17h BRT", tipo: "coluna_auto", generated: 0 });
  const resultados = [];
  for (const slug of Object.keys(COLUNA_AUTO_PERSONAS)) {
    const persona = COLUNA_AUTO_PERSONAS[slug];
    try {
      const inicioHoje = new Date();
      inicioHoje.setUTCHours(3, 0, 0, 0);
      if (new Date().getUTCHours() < 3) inicioHoje.setUTCDate(inicioHoje.getUTCDate() - 1);
      const { count: jaHoje } = await supabase.from("posts").select("id", { count: "exact", head: true })
        .eq("publish_method", "colunista").eq("subcategoria_slug", slug)
        .gte("created_at", inicioHoje.toISOString());
      if (jaHoje > 0) { resultados.push({ slug, status: "ja_gerada_hoje" }); continue; }

      const { data: ultimas } = await supabase.from("posts").select("metrics")
        .eq("publish_method", "colunista").eq("subcategoria_slug", slug)
        .order("created_at", { ascending: false }).limit(5);
      const idsUsados = new Set((ultimas || []).map(p => p?.metrics?.coluna_fonte_post_id).filter(Boolean));

      const fonte = await buscarFonteColunaAuto(persona.categorias, idsUsados);
      if (!fonte) { resultados.push({ slug, status: "sem_fonte" }); continue; }

      const tema = plain(fonte.titulo || "");
      const contexto = plain(fonte.conteudo || "").slice(0, 3000);
      // 22/12/2026 — Roberto: "coluna é coluna, nao da pra ter conteudo e
      // chamar de coluna com 500 caracteres!" O piso real agora é
      // enforced dentro do próprio rewriteColuna() (core/ai_portal.js,
      // rejeita abaixo de 1800 chars de texto puro) — mas a IA às vezes
      // entrega texto curto numa chamada e substancial na próxima (testado
      // ao vivo: mesma fonte/persona, 1ª chamada gerou 175 chars, rejeitada
      // de propósito). Em vez de perder o dia inteiro dessa persona por
      // causa de 1 chamada ruim, tenta de novo 1x antes de desistir.
      let titulo, corpo, erroColuna;
      for (let tentativa = 0; tentativa < 2; tentativa++) {
        try {
          ({ titulo, corpo } = await rewriteColuna(persona.nome, persona.tag, persona.bio, tema, "", contexto));
          erroColuna = null;
          break;
        } catch (e) {
          erroColuna = e;
        }
      }
      if (erroColuna) throw erroColuna;
      const hash = crypto.createHash("md5").update(slug + "_" + fonte.id + "_" + Date.now()).digest("hex");
      const post = {
        titulo: stripTitle(titulo), conteudo: wrapColunaConteudoAuto(corpo, slug),
        comentario_fixado: "", imagem: null, hash,
        status: "pendente", approved: false, publish_method: "colunista",
        published_at: null, user_tags: JSON.stringify(["colunistas"]),
        subcategoria: persona.nome, subcategoria_slug: slug,
        collaborators: "[]", metrics: { coluna_fonte_post_id: fonte.id, coluna_auto: true },
        priority: 1, retry_count: 0, max_retries: 3
      };
      const { data: saved, error } = await supabase.from("posts").insert(post).select("id").maybeSingle();
      if (error) { resultados.push({ slug, status: "erro_db", error: error.message }); continue; }
      await log("info", `[coluna-auto] ${persona.nome}: ${titulo?.slice(0, 60)} (fonte: ${(fonte.titulo || "").slice(0, 40)})`);
      resultados.push({ slug, status: "gerada", id: saved?.id, titulo });
    } catch (e) {
      resultados.push({ slug, status: "erro", error: e.message });
    }
  }
  return res.status(200).json({ status: "ok", tipo: "coluna_auto", resultados });
}

// 30/08/2026 — cron nativo da Vercel (Pro, ativado hoje) dispara via GET,
// com os parâmetros direto na URL configurada em vercel.json — nunca tem
// corpo (body). Autenticado pelo MESMO token admin já usado em todo o
// resto do projeto (api/manage.js) — nunca o CRON_SECRET que a Vercel
// injeta sozinha, porque esse eu não consigo ler nem testar daqui, e este
// projeto sempre confirma com evidência real antes de depender de algo.
// Sem o token certo, GET continua caindo no "ready" de sempre — zero
// mudança de comportamento pra quem já chama via POST (GH Actions, admin).
const CRON_TOKEN = process.env.ADMIN_TOKEN || process.env.ADMIN_PASSWORD || "ovc-admin-2026-secreto";

export default async function handler(req, res) {
  const isCronTrigger = req.method === "GET" && req.query?.pass === CRON_TOKEN;
  const body = isCronTrigger ? { ...req.query } : (req.body || {});
  const meta = req.query || {};
  if (meta.action === "buscar_imagem") {
    const q = String(meta.q || "").trim();
    const cat = String(meta.categoria || meta.cat || "").trim();
    if (!q) return res.status(400).json({ error: "q obrigatorio" });
    if (!canUseStockImageSearch(q, cat)) return res.status(200).json({ url: null, categoria: cat || null });
    const url = await findImage(q, cat, "", "");
    if (!url) return res.status(200).json({ url: null, categoria: cat || null });
    // 01/09/2026 — achado real via Lighthouse contra produção (Roberto reportou
    // PageSpeed mobile 49, LCP 6,6-11s): a imagem escolhida por ESTE buscador
    // (usado pelo campo de capa de artigo, foto de perfil de colunista, banner
    // de interruptor, imagem inserida no meio do texto — todos os "🔍 Descreva
    // aqui..." do admin) NUNCA passava por processAndSaveImage() — ia pro post
    // como o link externo cru, no tamanho/formato original da fonte. Achado
    // concreto no mesmo relatório: 1 imagem de bonsfluidos.com.br pesando
    // 1.028 KB carregando direto no navegador de cada visitante. Fix:
    // reprocessa igual ao resto do pipeline (WebP, hospedado no Supabase)
    // antes de devolver pro admin — sem marca d'água aqui, de propósito: este
    // endpoint atende tanto capa de artigo quanto foto de perfil, um selo
    // "ovalorcapital.com.br" ficaria errado estampado num rosto. Se o
    // reprocessamento falhar por qualquer motivo (fonte bloqueando bot,
    // timeout, imagem pequena demais), cai pro link original — mesmo
    // comportamento de sempre, a busca nunca "some" um resultado por causa
    // disso, só deixa de ganhar a otimização daquela vez.
    const optimized = await processAndSaveImage(url, null, null, { watermarkLabel: "" });
    return res.status(200).json({ url: optimized || url, categoria: cat || null });
  }
  if (body.action === "cleanup_titles") return cleanupTitles(res, body);

  // 01/09/2026 — Vídeo nas matérias. Upload manual (arquivo escolhido no
  // admin) NÃO passa por aqui — vai direto do navegador pro Supabase
  // Storage (o admin já tem um client com acesso total, ver public/admin/
  // index.html). Esta ação cobre só o caso que TEM que rodar no servidor:
  // baixar um vídeo já hospedado numa URL externa (link colado no admin,
  // ou futuramente uma fonte de raspagem) e reenviar os bytes crus pro
  // nosso Storage, sem decodificar/reencodar nada — sem ffmpeg, mesma
  // classe de risco do incidente real do `sharp` em 31/08/2026 (binário
  // nativo derrubando toda uma function sem nenhum deploy novo).
  if (body.action === "video_de_url") {
    const url = String(body.url || "").trim();
    if (!url) return res.status(400).json({ ok: false, error: "url obrigatoria" });
    const publicUrl = await downloadAndUploadVideo(url);
    if (!publicUrl) return res.status(200).json({ ok: false, error: "nao foi possivel baixar/hospedar este video" });
    return res.status(200).json({ ok: true, url: publicUrl });
  }
  // 24/09/2026 — Engrenagem de Reescrita por Link (ver comentário completo
  // em cima de handleLinkManual). Pré-gate igual às 3 actions acima —
  // NUNCA pode ficar atrás de automacaoAtiva()/janelaOk(): esta ferramenta
  // é inteiramente independente de qualquer automação (Roberto: "nao havera
  // automacao de sistema buscando nada"), então ela não pode ficar bloqueada
  // quando ele desliga o AUTOMATION geral, nem restrita à janela 07h-00h30.
  if (body.action === "link_manual") return handleLinkManual(req, res, body);
  if (body.action === "link_jobs_pendentes") return handleLinkJobsPendentes(req, res, body);
  if (body.action === "link_job_falhou") return handleLinkJobFalhou(req, res, body);
  if (body.action === "link_jobs_limpar_tudo") return handleLinkJobsLimparTudo(req, res, body);
  if (body.action === "link_captura_conta") return handleLinkCapturaConta(req, res, body);
  if (body.action === "link_captura_sessao") return handleLinkCapturaSessao(req, res, body);
  if (body.action === "metropoles_tiktok_registrar") return handleMetropolesTiktokRegistrar(req, res, body);
  if (body.action === "instagram_robo_registrar") return handleInstagramRoboRegistrar(req, res, body);
  // 02/12/2026 — ver comentário completo em cima de
  // _comprimirMarcasRoboAntigas. Só acessível via cron da Vercel
  // (isCronTrigger já exige req.query.pass === CRON_TOKEN pra body.action
  // chegar aqui vindo de GET) ou POST com o mesmo pass — maintenance job,
  // nunca gerado por usuário/automação externa.
  if (body.action === "comprimir_robos_antigo") {
    if (String(req.query?.pass || body?.pass || "") !== CRON_TOKEN) return res.status(401).json({ ok: false, error: "unauthorized" });
    return handleComprimirRobosAntigo(req, res);
  }
  // 25/12/2026 — TEMPORÁRIO, só pra diagnóstico real antes de integrar
  // geração de imagem via Gemini na coluna diária. Testa modelos
  // candidatos de verdade, contra generativelanguage.googleapis.com, com
  // as chaves reais do projeto — nunca devolve a chave nem a imagem em
  // si (só sucesso/modelo/bytes). Remover depois de confirmado qual
  // modelo funciona.
  if (body.action === "diag_testar_modelos_imagem") {
    if (String(req.query?.pass || body?.pass || "") !== CRON_TOKEN) return res.status(401).json({ ok: false, error: "unauthorized" });
    const { data: cfgRows } = await supabase.from("config").select("key,value").in("key", ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3"]);
    const cfg = {}; (cfgRows || []).forEach(r => { cfg[r.key] = r.value; });
    const keys = [cfg.GEMINI_API_KEY, cfg.GEMINI_API_KEY_2, cfg.GEMINI_API_KEY_3].filter(Boolean);
    const modelos = [
      "gemini-3-pro-image-preview",
      "gemini-2.5-flash-image",
      "gemini-2.5-flash-image-preview",
      "gemini-2.0-flash-preview-image-generation",
      "gemini-flash-latest"
    ];
    const resultados = [];
    for (const modelo of modelos) {
      let resultado = { modelo, ok: false };
      for (const key of keys) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 25000);
          const res2 = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${key}`, {
            method: "POST", signal: controller.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: "A photorealistic editorial-style image of a modern newsroom desk with a laptop, coffee cup, and newspaper, warm lighting, no text or logos visible." }] }],
              generationConfig: { responseModalities: ["IMAGE"] }
            })
          });
          clearTimeout(timer);
          const status = res2.status;
          let bodyJson = null;
          try { bodyJson = await res2.json(); } catch (_) {}
          if (!res2.ok) { resultado = { modelo, ok: false, http_status: status, erro: bodyJson?.error?.message || bodyJson?.error?.status || "sem_detalhe" }; continue; }
          const parts = bodyJson?.candidates?.[0]?.content?.parts || [];
          const imgPart = parts.find(p => p.inlineData?.data || p.inline_data?.data);
          const b64 = imgPart?.inlineData?.data || imgPart?.inline_data?.data;
          if (b64) { resultado = { modelo, ok: true, http_status: status, bytes_base64: b64.length }; break; }
          const textPart = parts.find(p => p.text)?.text || null;
          resultado = { modelo, ok: false, http_status: status, sem_imagem: true, texto_recebido: textPart ? textPart.slice(0, 200) : null, finish_reason: bodyJson?.candidates?.[0]?.finishReason || null };
        } catch (e) {
          resultado = { modelo, ok: false, erro: String(e?.message || e) };
        }
      }
      resultados.push(resultado);
    }
    return res.status(200).json({ ok: true, chaves_testadas: keys.length, resultados });
  }
  if (req.method !== "POST" && !isCronTrigger) return res.status(200).json({ status: "ready", message: "Funil editorial OVC ativo, aguardando POST controlado." });
  const override = body.override_pause === "OVC_TESTE_EDITORIAL";
  if (!(await automacaoAtiva())) return res.status(200).json({ status: "pipeline_pausado", message: "AUTOMATION=off. Nenhum conteudo foi gerado.", generated: 0 });
  if (!body.force && !janelaOk()) return res.status(200).json({ status: "fora_horario", janela: "07:00-00:30 BRT", generated: 0 });
  const rec = await recentes();
  try {
    if (body.url || body.texto) return manual(req, res, rec);
    // Pílula genérica e Radar da Copa — DELETADOS por completo em 23/08 e 28/07/2026
    // respectivamente, ver comentário "HISTÓRICO" acima de FONTE_FUTEBOL.
    if (body.tipo === "copa") return res.status(200).json({ status: "ok", generated: 0, tipo: "copa_desativado", info: "Radar da Copa desativado — torneio encerrado" });
    if (body.tipo === "futebol") return autoFutebolCurtinhas(req, res, rec);
    if (body.tipo === "outros_esportes") return autoOutrosEsportesCurtinhas(req, res, rec);
    // Minuto OVC DELETADO em 21/08/2026 — ver comentário acima de FONTE_FUTEBOL.
    if (body.tipo === "brasilon") return autoBrasilOn(req, res, rec);
    if (body.tipo === "jovempan_politica") return autoJovempanPolitica(req, res, rec);
    if (body.tipo === "internacional") return autoInternacional(req, res, rec);
    if (body.tipo === "economia_mercado") return autoEconomia(req, res, rec);
    if (body.tipo === "fofocas") return autoFofocas(req, res, rec);
    if (body.tipo === "coluna_auto") return autoColunaDiaria(req, res);
    return autoMaterias(req, res, rec);
  }
  catch (e) { await log("error", `[pipeline] erro crítico: ${e.message?.slice(0,200)}`);
  return res.status(500).json({ status: "error", error: e.message, generated: 0 }); }
}
