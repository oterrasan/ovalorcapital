import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "fs";
import { join } from "path";

const SUPABASE_URL = "https://yntwvfcxjardzafdqanj.supabase.co";
// 08/12/2026 — fallback hardcoded restaurado (mesmo motivo de api/category.js):
// sem ele, se as env vars não estiverem configuradas na Vercel, createClient()
// quebra no carregamento do módulo — e este arquivo alimenta a home, toda
// listagem de categoria e os widgets de "mais lidas"/radar. Env var tem
// prioridade se existir, senão cai na mesma chave já em produção hoje.
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InludHd2ZmN4amFyZHphZmRxYW5qIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MDM1NTMwMywiZXhwIjoyMDk1OTMxMzAzfQ.BX1N_0wHoICwK5V8-96KXaMMbA8tQManVelxS1-pO40";
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const BASE = "https://www.ovalorcapital.com.br";
const OG_DEFAULT = `${BASE}/assets/og-default.jpg`;
const OLD_SUPABASE_REF = "bfsegqdgscudtdgwdyci";

const CAT_PATH = {
  // Categorias unificadas (display final)
  financas: "financas",
  "brasil-on": "brasil-on",
  // Categorias ativas do pipeline
  politica: "politica", economia: "economia", negocios: "negocios",
  industria: "industria", tecnologia: "tecnologia", esportes: "esportes",
  familia: "familia", internacional: "internacional",
  // Legado → novo (artigos antigos no banco com slugs antigos)
  investimentos: "financas", seguros: "financas", mercados: "financas",
  saude: "brasil-on", carreira: "brasil-on", imoveis: "brasil-on",
  cultura: "brasil-on", religiao: "brasil-on", educacao: "brasil-on",
  profissoes: "brasil-on", vagas: "brasil-on", concursos: "brasil-on",
  investigativo: "brasil-on", seguranca: "brasil-on", variedades: "brasil-on",
  defesa: "brasil-on", esg: "brasil-on",
  tributacao: "economia", tributos: "economia", regulacao: "economia",
  parcerias: "negocios",
  // Categoria própria (30/08/2026, PR #573) — faltava aqui. Sem ela,
  // VALID_CATS não reconhecia "giro" e handleList() (usado por /giro/ via
  // ?categoria=giro&limit=60, SEM recentes=true) descartava todo post giro
  // no filtro final (linha ~339), mesmo a query já tendo achado eles certo
  // no banco — página ficava sem nenhum card. handleRecentes() com
  // categoria explícita não sofria disso (filtro próprio, sem VALID_CATS),
  // por isso ?recentes=true&categoria=giro sempre funcionou nos testes.
  giro: "giro",
  // Sistema
  radar: "radar", vc: "colunistas", colunistas: "colunistas", geral: "politica"
};

const CATEGORY_ALIASES = {
  "brasil-on": ["brasil-on","seguranca","investigativo","variedades","defesa","esg","saude","carreira","imoveis","cultura","religiao","educacao","profissoes","vagas","concursos"],
  "financas":  ["financas","investimentos","mercados","seguros"],
  "economia":  ["economia","tributos","tributacao","regulacao"],
  "negocios":  ["negocios","parcerias"],
};

const VALID_CATS = new Set(Object.keys(CAT_PATH));
const HOME_CATS = [
  "politica", "economia", "financas", "negocios", "industria",
  "tecnologia", "esportes", "familia", "internacional", "colunistas",
  "brasil-on",
  // aliases legados (artigos antigos no banco com slugs antigos)
  "investimentos", "seguros", "mercados", "saude", "carreira", "imoveis",
  "cultura", "religiao", "educacao", "tributacao", "regulacao", "parcerias",
  "variedades", "investigativo", "seguranca", "profissoes", "vagas",
  "concursos", "esg", "defesa", "tributos"
];
const POST_COLUMNS = "id,titulo,comentario_fixado,conteudo,imagem,user_tags,subcategoria,subcategoria_slug,created_at,published_at,updated_at,metrics";
// 01/09/2026 — versão sem conteudo/metrics para as listagens (handleRecentes,
// handleList): formatPost() já descartava esses 2 campos da resposta JSON
// quando full=false (nunca usados em card/teaser), mas a query no Postgres
// continuava trazendo o corpo HTML inteiro de cada post (fácil 4.000+ chars
// por artigo, regra do MASTER_PROMPT) para até 300+ linhas por chamada, só
// pra ser descartado depois — puro desperdício de leitura no Supabase +
// memória/CPU da function. handleOne() continua usando POST_COLUMNS
// completo (é o único caminho com full=true, no artigo individual).
const POST_COLUMNS_LISTAGEM = "id,titulo,comentario_fixado,imagem,user_tags,subcategoria,subcategoria_slug,created_at,published_at,updated_at";

// SISTEMA DE CURTINHAS (pilula/micropilula/radar) DELETADO POR COMPLETO — 23/08/2026,
// Roberto: "TODAS AS CURTINHAS, PILULAS E O CARALHO A QUATRO... EU JA HAVIA MANDADO
// DELETAR ISSO HA SEMANAS" + "ESTAS MERDAS CONTINUAM DA HOME E NO PORTAL". Removidos
// handleCurtinhas(), handleCurtinhasRadar(), mapCurtinhaRow() e SEL_CURTINHAS — o
// endpoint ?curtinhas=true não existe mais. O Radar do Esporte (Futebol/Basquete/
// Motor/Tênis/MMA/Vôlei/NFL) agora grava tipo_conteudo="padrao" (ver
// salvarEsportesRadar() em api/run_portal.js) — aparece normalmente via
// ?recentes=true, igual qualquer outro artigo do portal. public/js/ovc-nichos.js
// (widget "Notas do Dia" da home) foi deletado inteiro — era o único consumidor da
// query balanceada genérica. Os widgets de radar esportivo (ovc-radar-esporte.js,
// ovc-radar-widget.js, ovc-radar-motor.js, ovc-radar-tenis.js, ovc-radar-mma.js,
// ovc-radar-volei.js, ovc-torneio-espn.js, ovc-futebol-europeu.js,
// ovc-mercado-da-bola.js, ovc-copa.js) foram atualizados para ler só de
// ?recentes=true e classificar por subcategoria/palavra-chave.

// ─── MAIS LIDOS — artigos mais acessados, sempre pelo menos 20 ───────────────
async function handleMaisLidos(req, res) {
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=3600");
  const limit = clampInt(req.query.limit, 20, 1, 50);

  // Busca ampla: 1000 artigos para ter volume suficiente para ranquear por views
  const { data, error } = await supabase
    .from("posts")
    .select("id,titulo,imagem,user_tags,published_at,metrics")
    .eq("status", "publicado")
    .order("created_at", { ascending: true })
    .limit(1000);

  if (error) return res.status(200).json({ posts: [], total: 0 });

  const toEntry = row => {
    const m = typeof row.metrics === "string" ? JSON.parse(row.metrics || "{}") : (row.metrics || {});
    return { row, views: parseInt(m.views || 0, 10) };
  };

  // Ordena por views DESC; empate: artigos mais antigos primeiro (diferentes dos cards recentes da home)
  const sorted = (data || [])
    .map(toEntry)
    .sort((a, b) => {
      if (b.views !== a.views) return b.views - a.views;
      return new Date(a.row.published_at) - new Date(b.row.published_at);
    })
    .slice(0, limit);

  const posts = sorted.map(({ row, views }) => {
    const tags = parseTags(row.user_tags);
    const cat = normalizeCat(tags[0] || "politica") || "politica";
    const catPath = CAT_PATH[cat] || cat;
    const sl = slugify(row.titulo || "").slice(0, 55);
    const id8 = String(row.id || "").slice(0, 8);
    return {
      id: row.id,
      titulo: clean(row.titulo || ""),
      imagem: row.imagem || null,
      categoria: cat,
      url: `/${catPath}/${sl}-${id8}/`,
      views,
      data: row.published_at
    };
  });

  return res.status(200).json({ posts, total: posts.length });
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=3600");

  if (req.query.format === "live-data") return handleLiveData(res, req.query.debug === "tv");

  try {
    if (req.query.id) return handleOne(req, res);
    if (req.query.recentes === "true") return handleRecentes(req, res);
    // ?curtinhas=true DELETADO — 23/08/2026, ver comentário logo após handleHome() acima.
    if (req.query.maisLidos === "true") return handleMaisLidos(req, res);
    return handleList(req, res);
  } catch (error) {
    return res.status(500).json({ posts: [], total: 0, error: "portal_posts_failed", detail: error?.message || String(error) });
  }
}

async function handleOne(req, res) {
  const id = String(req.query.id || "").trim();
  let row = null;

  if (id.length >= 36) {
    const result = await supabase.from("posts").select(POST_COLUMNS).eq("id", id).maybeSingle();
    if (result.error) throw result.error;
    row = result.data;
  } else if (/^[a-f0-9]{8}$/i.test(id.slice(0, 8))) {
    const id8 = id.slice(0, 8).toLowerCase();
    const lo = `${id8}-0000-0000-0000-000000000000`;
    const hi = `${id8}-ffff-ffff-ffff-ffffffffffff`;
    const result = await supabase.from("posts").select(POST_COLUMNS).gte("id", lo).lte("id", hi).limit(1);
    if (result.error) throw result.error;
    row = result.data?.[0] || null;
  }

  // 23/11/2026 — 🔴 BUG REAL: /og?id=XXXX (vercel.json rewrite "^/og/?$" →
  // este handler com format=og) nunca devolveu uma página de verdade, só
  // este JSON cru — exatamente o que acontecia quando Roberto compartilhava
  // uma matéria pelos botões de "Compartilhar esta matéria" (bug real e
  // separado, já corrigido em public/js/internal-page-v2.js, que gerava
  // esse link). Mas qualquer link já compartilhado antes do fix (WhatsApp,
  // Instagram, etc) continuava — e continuaria pra sempre — quebrado.
  // Redireciona pra URL real do artigo só quando vem explicitamente via
  // format=og; a chamada interna de JSON normal (fetch('/api/portal-
  // posts?id=...') em internal-page*.js/_materia/index.html, sem esse
  // parâmetro) continua devolvendo JSON, sem quebrar nada.
  if (req.query.format === "og") {
    if (!row) { res.setHeader("Location", "/"); return res.status(302).end(); }
    const url = formatPost(row, false).url;
    res.setHeader("Location", `https://www.ovalorcapital.com.br${url}`);
    return res.status(301).end();
  }

  if (!row) return res.status(404).json({ error: "not_found" });
  row.video_url = await findPostVideo(row.id);
  return res.status(200).json(formatPost(row, true));
}

// 01/09/2026 — coluna video_url é NOVA (Roberto ainda precisa rodar o
// ALTER TABLE no Supabase — ver seção 4 do CLAUDE.md). Consulta separada e
// silenciosa, mesmo padrão de api/article.js: NUNCA pode fazer a leitura
// do artigo em si falhar — sem essa coluna (ou qualquer outro erro),
// simplesmente não há vídeo.
// 20/09/2026 — metrics.instagram_reel_template.portal_hidden:true marca
// vídeo que existe SÓ pra alimentar o Reel do Instagram (ex: captura
// automática do Bacci) — não expor no site, ver mesmo comentário em
// api/article.js/findArticleVideo().
async function findPostVideo(id) {
  try {
    const { data, error } = await supabase.from("posts").select("video_url, metrics").eq("id", id).maybeSingle();
    if (error) return "";
    if (data?.metrics) {
      try {
        const m = typeof data.metrics === "string" ? JSON.parse(data.metrics) : data.metrics;
        if (m?.instagram_reel_template?.portal_hidden === true) return "";
      } catch (_) {}
    }
    return data?.video_url || "";
  } catch (_) {
    return "";
  }
}

async function handleRecentes(req, res) {
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=900");

  const limit = clampInt(req.query.limit, 80, 1, 300);

  // 23/08/2026 — Roberto: "tudo o que tinha de conteudo dentro do radar do esporte sumiu
  // basicamente". Causa raiz: após a deleção do endpoint dedicado ?curtinhas=true, os 9
  // widgets de esporte (home + páginas dedicadas de Futebol/Basquete/Motor/Tênis/MMA/Vôlei/
  // NFL) passaram a consumir ?recentes=true&limit=300 (pool GERAL do site) e filtrar
  // categoria==='esportes' no client — mas esportes é diluído pelo alto volume de outras
  // categorias (política/economia/internacional/brasil-on, count:3 cada, rodando 24h) e
  // raramente sobra espaço suficiente no top-300 sitewide. Fix: quando `categoria` é passado
  // explicitamente, consulta direto filtrada por ela (mesmo padrão já usado no bloco
  // "fillers" abaixo) — o limit passa a valer DENTRO da categoria, não do site inteiro.
  const categoriaFiltro = normalizeCat(req.query.categoria || "");
  if (categoriaFiltro) {
    const { data: rowsCat, error: errCat } = await supabase.from("posts")
      .select(POST_COLUMNS_LISTAGEM)
      .eq("status", "publicado")
      .or("tipo_conteudo.is.null,tipo_conteudo.eq.padrao")
      .like("user_tags", `%"${categoriaFiltro}"%`)
      .order("published_at", { ascending: false })
      .limit(limit);
    if (errCat) throw errCat;
    const postsCat = dedupe(rowsCat || [])
      .map(row => formatPost(row, false))
      .filter(p => p.categoria === categoriaFiltro || (p.tags || []).includes(categoriaFiltro));
    return res.status(200).json({ posts: postsCat, total: postsCat.length });
  }

  const { data, error } = await supabase.from("posts")
    .select(POST_COLUMNS_LISTAGEM)
    .eq("status", "publicado")
    .or("tipo_conteudo.is.null,tipo_conteudo.eq.padrao")
    .order("published_at", { ascending: false })
    .limit(limit);
  if (error) throw error;

  const seenIds = new Set();
  const seenCats = new Set();
  const posts = [];

  function addRow(row) {
    if (!row?.id || seenIds.has(row.id)) return;
    const post = formatPost(row, false);
    if (!VALID_CATS.has(post.categoria)) return;
    seenIds.add(row.id);
    posts.push(post);
    if (post.categoria) seenCats.add(post.categoria);
    (post.tags || []).forEach(tag => VALID_CATS.has(tag) && seenCats.add(tag));
  }

  dedupe(data || []).forEach(addRow);

  if (limit >= 120) {
    const missing = HOME_CATS.filter(cat => !seenCats.has(cat));
    const fillers = await Promise.all(missing.map(async cat => {
      try {
        const result = await supabase.from("posts")
          .select(POST_COLUMNS_LISTAGEM)
          .eq("status", "publicado")
          .or("tipo_conteudo.is.null,tipo_conteudo.eq.padrao")
          .like("user_tags", `%"${cat}"%`)
          .order("published_at", { ascending: false })
          .limit(4);
        return result.data || [];
      } catch (_) {
        return [];
      }
    }));
    fillers.flat().forEach(addRow);
  }

  const primaryCats = new Set(posts.map(post => post.categoria).filter(Boolean));
  HOME_CATS.forEach(cat => {
    if (primaryCats.has(cat)) return;
    const source = posts.find(post => (post.tags || []).includes(cat));
    if (!source) return;
    const id8 = String(source.id || "").slice(0, 8);
    posts.push({
      ...source,
      id: `${source.id}-${cat}`,
      categoria: cat,
      url: `/${CAT_PATH[cat] || "politica"}/${source.slug}-${id8}/`
    });
    primaryCats.add(cat);
  });

  return res.status(200).json({ posts, total: posts.length });
}

export async function publishedSubsectionPosts(category, subsection) {
  const { data, error } = await supabase.from("posts")
    .select(POST_COLUMNS_LISTAGEM)
    .eq("status", "publicado")
    .or("tipo_conteudo.is.null,tipo_conteudo.eq.padrao")
    .like("user_tags", `%"${category}"%`)
    .eq("subcategoria_slug", subsection)
    .order("published_at", { ascending: false, nullsFirst: false })
    .limit(40);
  if (error) throw error;
  return dedupe(data || []).map(row => formatPost(row, false))
    .filter(post => post.categoria === category && post.titulo.trim()).slice(0, 8);
}

async function handleList(req, res) {
  const limit = clampInt(req.query.limit, 40, 1, 80);
  const page = clampInt(req.query.page, 0, 0, 5000);
  const categoria = normalizeCat(req.query.categoria || req.query.cat || "");
  const searchTerm = String(req.query.q || "").trim();

  let q = supabase.from("posts")
    .select(POST_COLUMNS_LISTAGEM)
    .eq("status", "publicado")
    .or("tipo_conteudo.is.null,tipo_conteudo.eq.padrao")
    .order("published_at", { ascending: false })
    .range(page * limit, (page + 1) * limit - 1);

  if (categoria && categoria !== "all") {
    const aliases = CATEGORY_ALIASES[categoria];
    if (aliases) {
      q = q.or(aliases.map(c => `user_tags.like.%"${c}"%`).join(","));
    } else {
      q = q.like("user_tags", `%"${categoria}"%`);
    }
  }
  if (searchTerm) q = q.or(`titulo.ilike.%${escapeLike(searchTerm)}%,conteudo.ilike.%${escapeLike(searchTerm)}%`);

  const { data, error } = await q;
  if (error) throw error;

  const posts = dedupe(data || []).map(row => formatPost(row, false)).filter(p => VALID_CATS.has(p.categoria));

  if (req.query.resources) {
    return res.status(200).json({
      articles: posts.map(p => ({
        title: p.titulo,
        excerpt: p.resumo,
        image: p.imagem,
        url: p.url,
        category: p.categoria,
        source: "Redacao OVC",
        relativeDate: dataBr(p.data),
        readingTime: "3 min",
        slug: p.slug
      })),
      banners: []
    });
  }

  return res.status(200).json({ posts, total: posts.length });
}

async function handleLiveData(res, debugTv) {
  res.setHeader("Cache-Control", "public, s-maxage=120, stale-while-revalidate=300");

  // 29/09/2026 — brapi.dev passou a exigir token pra endpoint de índices
  // (^BVSP/^IXIC/^DJI), retornando 401 sem ele. Roberto criou conta grátis
  // e gerou o token; lido de config (nunca hardcoded), mesmo padrão das
  // demais chaves do projeto. Cache de 5min em memória de módulo (só ajuda
  // em warm start, sem custo de tentar de novo a cada cold start).
  // 29/09/2026 — testado ao vivo com fetch() nativo: pedir os 3 símbolos
  // numa única chamada (?quote/%5EBVSP,%5EIXIC,%5EDJI) dá HTTP 400
  // "QUOTES_PER_REQUEST_EXCEEDED" no plano gratuito (limite real: 1 ativo
  // por requisição). Corrigido para 3 chamadas separadas, 1 símbolo cada.
  // 25/11/2026 — checagem de liveness do YouTube (checarCanaisTvAoVivo)
  // mantida só pra diagnóstico via ?debug=tv — ver comentário completo
  // mais abaixo, perto de onde tv[] é montado. Só dispara aqui (em paralelo
  // com o bloco de cotações) quando debugTv=true, pra nunca gastar o
  // orçamento de 10s desta rota (sem maxDuration customizado) sem motivo.
  const canaisDebugPromise = debugTv ? checarCanaisTvAoVivo(true) : null;

  const brapiToken = await getBrapiToken();
  const brapiSymbolUrl = (symbol) =>
    brapiToken
      ? `https://brapi.dev/api/quote/${encodeURIComponent(symbol)}?token=${encodeURIComponent(brapiToken)}`
      : `https://brapi.dev/api/quote/${encodeURIComponent(symbol)}`;

  // 29/09/2026 — AwesomeAPI confirmada com cota mensal esgotada de verdade
  // ("QuotaExceeded", não é limite passageiro por minuto — testado ao vivo).
  // brapi.dev cobre câmbio/cripto só no plano pago (Startup, R$119,99/mês).
  // Trocado por PTAX do Banco Central (oficial, grátis, sem chave — mesma
  // família de fonte já usada com sucesso pra Selic/IPCA) para Dólar/Euro/
  // Libra, e CoinGecko (grátis, sem chave) para Bitcoin. Busca período de
  // 5 dias e usa sempre o boletim mais recente (cobre fim de semana/feriado
  // sem precisar calcular manualmente o último dia útil).
  const hoje = new Date();
  const inicio = new Date(hoje.getTime() - 5 * 24 * 3600 * 1000);
  const fmtBcb = (d) => `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}-${d.getFullYear()}`;
  const di = fmtBcb(inicio);
  const df = fmtBcb(hoje);
  const ptaxUrl = (moeda) =>
    `https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@moeda='${moeda}'&@dataInicial='${di}'&@dataFinalCotacao='${df}'&$format=json`;

  // Selic (meta) e IPCA acumulado 12m — Banco Central do Brasil, API SGS oficial,
  // pública, gratuita, sem chave. Séries: 432 = Selic meta, 13522 = IPCA acum. 12m.
  // 14/08/2026 — Roberto: "neste projeto quero tudo plugado. impostometro, indices,
  // ibovespa, toda economia.... bolsa, etc" — endpoint on-demand existente estendido,
  // sem novo cron/automação (mantém o congelamento de custo em vigor nesta sessão).
  const [usdResult, eurResult, gbpResult, btcResult, bvspResult, ixicResult, djiResult, selicResult, ipcaResult] = await Promise.allSettled([
    safeFetch(ptaxUrl("USD")),
    safeFetch(ptaxUrl("EUR")),
    safeFetch(ptaxUrl("GBP")),
    safeFetch("https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=brl&include_24hr_change=true"),
    safeFetch(brapiSymbolUrl("^BVSP")),
    safeFetch(brapiSymbolUrl("^IXIC")),
    safeFetch(brapiSymbolUrl("^DJI")),
    safeFetch("https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/2?formato=json"),
    safeFetch("https://api.bcb.gov.br/dados/serie/bcdata.sgs.13522/dados/ultimos/2?formato=json")
  ]);

  const brapiMap = {};
  for (const [result, symbol] of [[bvspResult, "^BVSP"], [ixicResult, "^IXIC"], [djiResult, "^DJI"]]) {
    const body = result.status === "fulfilled" ? result.value : null;
    const item = body?.results?.[0];
    if (item) brapiMap[symbol] = item;
  }
  const selic = bcbValue(selicResult.status === "fulfilled" ? selicResult.value : null);
  const ipca = bcbValue(ipcaResult.status === "fulfilled" ? ipcaResult.value : null);

  // 29/09/2026 — resposta real do PTAX é {"@odata.context":...,"value":[...]},
  // não um array puro — ptaxValue() espera o array em si. Extrai .value aqui
  // (nunca dentro de ptaxValue(), que fica reutilizável para qualquer array).
  const ptaxUsd = ptaxValue(usdResult.status === "fulfilled" ? usdResult.value?.value : null);
  const ptaxEur = ptaxValue(eurResult.status === "fulfilled" ? eurResult.value?.value : null);
  const ptaxGbp = ptaxValue(gbpResult.status === "fulfilled" ? gbpResult.value?.value : null);
  const cg = btcResult.status === "fulfilled" ? btcResult.value : null;
  const cgBtc = cg?.bitcoin?.brl != null
    ? { valor: Number(cg.bitcoin.brl), variacao: Number(cg.bitcoin.brl_24h_change) }
    : null;

  // 29/09/2026 — Roberto reportou Pulso BR travado em "aguardando" pra
  // Dólar/Ibovespa. Causa real confirmada (não suposição): AwesomeAPI
  // com cota mensal esgotada e brapi.dev devolvendo 401 (agora exige
  // token). safeFetch() engolia isso como null, sem nenhum fallback — o
  // widget nunca tinha um valor pra mostrar. Fix: guarda o último valor
  // REAL obtido com sucesso em config (nunca inventa número) e usa esse
  // cache só quando a fonte ao vivo falhar, em vez de expor null direto.
  let liveCache = null;
  try {
    const { data } = await supabase.from("config").select("value").eq("key", "LIVE_QUOTES_CACHE").limit(1);
    if (data && data[0]?.value) liveCache = JSON.parse(data[0].value);
  } catch (_) { /* sem cache ainda, segue com null */ }

  const usd = ptaxUsd || liveCache?.usd || null;
  const eur = ptaxEur || liveCache?.eur || null;
  const gbp = ptaxGbp || liveCache?.gbp || null;
  const btc = cgBtc || liveCache?.btc || null;
  const ibov = marketValue(brapiMap["^BVSP"]) || liveCache?.ibov || null;
  const nasdaq = marketValue(brapiMap["^IXIC"]) || liveCache?.nasdaq || null;
  const dow = marketValue(brapiMap["^DJI"]) || liveCache?.dow || null;

  // Salva de volta só quando pelo menos uma fonte ao vivo respondeu de
  // verdade (evita gravar o próprio cache velho por cima dele sem necessidade).
  const gotLiveData = !!(ptaxUsd || cgBtc || brapiMap["^BVSP"]);
  if (gotLiveData) {
    const freshCache = { usd, eur, gbp, btc, ibov, nasdaq, dow, updated_at: new Date().toISOString() };
    try {
      const { data: existing } = await supabase.from("config").select("key").eq("key", "LIVE_QUOTES_CACHE").limit(1);
      const value = JSON.stringify(freshCache);
      if (existing && existing.length) {
        await supabase.from("config").update({ value }).eq("key", "LIVE_QUOTES_CACHE");
      } else {
        await supabase.from("config").insert({ key: "LIVE_QUOTES_CACHE", value });
      }
    } catch (_) { /* falha ao salvar cache não deve derrubar a resposta */ }
  }

  // 25/11/2026 (2ª correção, evidência real) — a 1ª versão desta checagem
  // só mostrava canal do YouTube quando confirmado "ao vivo agora" via
  // scraping de watch-page. Testado com diagnóstico real (?debug=tv) em
  // produção: os fetches respondem em 61-103ms (nunca timeout) mas o
  // YouTube devolve playabilityStatus:"LOGIN_REQUIRED" pro IP da própria
  // Vercel — bloqueio de bot específico desse IP, não timing, não dá pra
  // contornar ajustando nada do nosso lado. Testado horas antes via
  // GitHub Actions (IP diferente): os mesmos canais apareciam genuinamente
  // ao vivo (isLiveNow:true) — confirma que a checagem É inerentemente
  // não-confiável a partir do nosso servidor, não que os canais nunca têm
  // programação. Por isso: tv[] agora SEMPRE lista todos os canais
  // configurados (Roberto pediu "todos tem transmissao 24horas, mesmo que
  // nao sejam conteudos ao vivo, sempre tem programacao rodando") — quem
  // decide o que está ao vivo de fato é o próprio YouTube, no navegador de
  // quem clica (ver ovc-tv-home.js: canal kind!=hls nunca mais tenta
  // embutir, só abre o link de verdade no YouTube). A checagem antiga
  // continua existindo só como diagnóstico via ?debug=tv (tvDebug),
  // nunca mais filtra o que é mostrado.
  const tvChannels = montarTvChannelsBrutos();
  const tvDebugResolvido = canaisDebugPromise ? await canaisDebugPromise : null;

  return res.status(200).json({
    usd,
    eur,
    gbp,
    btc,
    ibov,
    nasdaq,
    dow,
    selic,
    ipca,
    impostometro: impostometro(),
    ratePerSec: 114155,
    tv: tvChannels,
    ...(debugTv ? { tvDebug: tvDebugResolvido?.debug || [] } : {}),
    radio: loadLiveConfig()?.radio || null,
    ts: Date.now()
  });
}

let _liveConfigCache = null;
function loadLiveConfig() {
  if (_liveConfigCache) return _liveConfigCache;
  try {
    _liveConfigCache = JSON.parse(readFileSync(join(process.cwd(), "data", "live-config.json"), "utf8"));
  } catch (_) {
    _liveConfigCache = {};
  }
  return _liveConfigCache;
}

function removerCabecalhoColunaParaResumo(conteudo) {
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
  return t.trim();
}
function formatPost(row, full) {
  const tags = parseTags(row.user_tags);
  const isColunista = tags.includes("colunistas");
  const categoria = isColunista ? "colunistas" : (normalizeCat(tags[0] || row.categoria || "politica") || "politica");
  const catPath = CAT_PATH[categoria] || "politica";
  const titulo = clean(row.titulo || "");
  const id8 = String(row.id || "").slice(0, 8);
  const slug = slugify(titulo) || "materia";
  const conteudo = row.conteudo || "";
  // 27/12/2026 — mesma causa raiz do fix em api/article.js (PR #1107): sem
  // comentario_fixado próprio, o fallback de 220 chars crus do conteúdo
  // incluía o cabeçalho "COLUNA Nome/@handle/data" das colunas, grudado no
  // texto real. Com a geração automática de frase fixada (api/manage.js,
  // gerarResumoAutomatico) aplicada em toda coluna nova, este fallback só
  // deveria disparar pra posts antigos ainda não corrigidos — removido o
  // cabeçalho antes de cortar, por segurança (mesma lógica de
  // removerCabecalhoRodapeColunaAntigo em api/manage.js, duplicada aqui sem
  // import cruzado, mesmo padrão já usado no projeto).
  const conteudoParaResumo = isColunista ? removerCabecalhoColunaParaResumo(conteudo) : conteudo;
  const resumo = clean(row.comentario_fixado || stripHtml(conteudoParaResumo).slice(0, 220));
  const data = row.published_at || row.created_at || row.updated_at || new Date().toISOString();

  return {
    id: row.id,
    titulo,
    comentario_fixado: resumo,
    conteudo: full ? conteudo : undefined,
    imagem: safeImage(row.imagem),
    video: full ? (row.video_url || "") : undefined,
    categoria,
    subcategoria: row.subcategoria || "",
    subcategoria_slug: row.subcategoria_slug || "",
    tags,
    slug,
    url: `/${catPath}/${slug}-${id8}/`,
    data,
    metrics: full ? (row.metrics || {}) : undefined
  };
}

function parseTags(value) {
  if (Array.isArray(value)) return value.map(normalizeCat).filter(Boolean);
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(normalizeCat).filter(Boolean);
  } catch (_) {}
  return String(value).split(/[;,\s]+/).map(normalizeCat).filter(Boolean);
}

function normalizeCat(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const s = slugify(raw).replace(/-/g, "");
  if (!s) return "";
  const map = {
    politica: "politica", economica: "economia", economia: "economia",
    negocio: "negocios", negocios: "negocios",
    tributos: "economia", tributacao: "economia", regulacao: "economia",
    investimentos: "financas", seguros: "financas", mercados: "financas",
    saude: "brasil-on", carreira: "brasil-on", imoveis: "brasil-on",
    cultura: "brasil-on", religiao: "brasil-on", fe: "brasil-on",
    educacao: "brasil-on", profissoes: "brasil-on", vagas: "brasil-on",
    concursos: "brasil-on", investigativo: "brasil-on", seguranca: "brasil-on",
    segurancapublica: "brasil-on", variedades: "brasil-on", defesa: "brasil-on",
    esg: "brasil-on", familia: "familia",
    parcerias: "negocios",
    vc: "colunistas", coluna: "colunistas", colunista: "colunistas", colunistas: "colunistas",
    brasillon: "brasil-on", brasilon: "brasil-on", brasilieon: "brasil-on", brasilnews: "brasil-on",
  };
  if (raw === "brasil-on") return "brasil-on";
  if (raw === "financas") return "financas";
  return map[s] || s;
}

function safeImage(url) {
  const value = String(url || "").trim();
  if (!value || value.includes(OLD_SUPABASE_REF)) return OG_DEFAULT;
  return value;
}

function dedupe(rows) {
  const ids = new Set();
  const titles = new Set();
  const out = [];
  for (const row of rows) {
    if (!row?.id || !row?.titulo) continue;
    const t = slugify(row.titulo).slice(0, 45);
    if (ids.has(row.id) || titles.has(t)) continue;
    ids.add(row.id);
    titles.add(t);
    out.push(row);
  }
  return out;
}

async function safeFetch(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!response.ok) {
      // 29/09/2026 — antes engolia qualquer falha sem log nenhum (foi por
      // isso que o 429 da AwesomeAPI e o 401 do brapi.dev ficaram invisíveis
      // por semanas). Log discreto, não muda o comportamento (continua null).
      console.error(`[live-data] ${url} respondeu HTTP ${response.status}`);
      return null;
    }
    return response.json();
  } catch (e) {
    clearTimeout(timer);
    console.error(`[live-data] ${url} falhou: ${e?.message || e}`);
    return null;
  }
}

// 25/11/2026 — ver comentário em handleLiveData(). fetch de texto puro
// (não JSON) com timeout, pra checar status real de canal do YouTube sem
// travar a resposta do endpoint caso o YouTube demore/falhe. Essa checagem
// roda em paralelo com o resto do handler e o endpoint não tem maxDuration
// customizado (teto padrão de 10s do Vercel Hobby) — nunca pode ser o fator
// que faz a rota exceder isso.
// 25/11/2026 (2ª correção, evidência real) — confirmado com teste ao vivo
// via GitHub Actions (rede rápida, nunca travou nem em 1s) que o teto de
// 2,5s por fetch não era insuficiente POR SI SÓ ali — mas a rede real da
// Vercel até o youtube.com é outra história (sem acesso direto pra medir
// daqui). Subido pra 3,5s por fetch (7s total por canal nas 2 chamadas
// sequenciais, 4 canais em paralelo entre si) — ainda com margem segura
// sob o teto de 10s — e adicionado motivo exato de exclusão (timeout,
// sem videoId, status real da página) via debugTv, pra confirmar com dado
// real de produção, sem adivinhar, se o problema era mesmo timeout.
async function fetchTextWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36" }
    });
    clearTimeout(timer);
    const ms = Date.now() - startedAt;
    if (!response.ok) return { text: null, ms, reason: `http_${response.status}` };
    const text = await response.text();
    return { text, ms, reason: "ok" };
  } catch (e) {
    clearTimeout(timer);
    const ms = Date.now() - startedAt;
    const timedOut = e?.name === "AbortError";
    return { text: null, ms, reason: timedOut ? "timeout" : `erro:${e?.message || e}` };
  }
}

function extractYoutubeChannelId(url) {
  const m = /[?&]channel=([a-zA-Z0-9_-]+)/.exec(url || "");
  return m ? m[1] : null;
}

const YT_FETCH_TIMEOUT_MS = 3500;

// Confirma com dado real (não suposição) se um canal do YouTube tem um
// live event ativo agora: segue o redirect /live, extrai o vídeo real
// (canonical, com fallback pro primeiro videoId do JSON) e verifica
// isLiveNow na página do vídeo. Sempre devolve um objeto com o motivo
// exato (live, not_live, timeout, sem_video_id, erro), usado no campo
// tvDebug quando ?debug=tv é pedido — nunca "adivinha" se está ao vivo.
async function isYoutubeChannelLiveNow(channelId) {
  const liveFetch = await fetchTextWithTimeout(`https://www.youtube.com/channel/${channelId}/live`, YT_FETCH_TIMEOUT_MS);
  if (!liveFetch.text) {
    return { live: false, reason: liveFetch.reason === "timeout" ? "timeout_live_redirect" : `erro_live_redirect:${liveFetch.reason}`, msLiveRedirect: liveFetch.ms };
  }
  const canonicalMatch = /<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})"/.exec(liveFetch.text);
  const jsonMatch = /"videoId":"([a-zA-Z0-9_-]{11})"/.exec(liveFetch.text);
  const videoId = (canonicalMatch && canonicalMatch[1]) || (jsonMatch && jsonMatch[1]);
  if (!videoId) {
    return { live: false, reason: "sem_video_id", msLiveRedirect: liveFetch.ms };
  }
  const watchFetch = await fetchTextWithTimeout(`https://www.youtube.com/watch?v=${videoId}`, YT_FETCH_TIMEOUT_MS);
  if (!watchFetch.text) {
    return { live: false, reason: watchFetch.reason === "timeout" ? "timeout_watch_page" : `erro_watch_page:${watchFetch.reason}`, videoId, msLiveRedirect: liveFetch.ms, msWatchPage: watchFetch.ms };
  }
  const statusMatch = /"playabilityStatus":\{"status":"([A-Z_]+)"/.exec(watchFetch.text);
  const isLive = /"isLiveNow":true/.test(watchFetch.text);
  return {
    live: isLive,
    reason: isLive ? "live" : "not_live",
    videoId,
    playabilityStatus: statusMatch ? statusMatch[1] : null,
    msLiveRedirect: liveFetch.ms,
    msWatchPage: watchFetch.ms
  };
}

function montarTvChannelsBrutos() {
  const youtubeUrl = process.env.YOUTUBE_LIVE_URL || "";
  const liveConfig = loadLiveConfig();
  const configTv = (liveConfig?.tv || []).filter(item => item.active !== false);
  return [
    ...(youtubeUrl ? [{ label: "TV OVC", url: youtubeUrl, group: "ao vivo", kind: "embed" }] : []),
    ...(configTv.length ? configTv : [
      { label: "TV Câmara", url: "https://stream3.camara.gov.br/tv1/manifest.m3u8", group: "institucional — 24h", kind: "hls" },
      { label: "TV Senado", url: "https://www.youtube.com/embed/live_stream?channel=UCLgti7NuK0RuW9wty-fxPjQ", group: "institucional", kind: "youtube" },
      { label: "TV Brasil", url: "https://www.youtube.com/embed/live_stream?channel=UCSv9d0kQegylHWpP83jWSQg", group: "pública", kind: "youtube" },
    ])
  ];
}

let _youtubeLiveStatusCache = {};
// debug=true: devolve {list, debug} (debug com o motivo exato de cada
// canal do YouTube, só pra diagnóstico via ?debug=tv — nunca no tráfego
// normal). debug=false (padrão): devolve só a lista, como sempre foi.
async function checarCanaisTvAoVivo(debug) {
  const canais = montarTvChannelsBrutos();
  const agora = Date.now();
  const resultado = [];
  const debugPorCanal = [];
  const verificacoes = canais.map(async (canal) => {
    if (canal.kind !== "youtube") return { canal, incluido: canal, debugInfo: { label: canal.label, kind: canal.kind, reason: "nao_youtube_sempre_incluido" } };
    const channelId = extractYoutubeChannelId(canal.url);
    if (!channelId) return { canal, incluido: null, debugInfo: { label: canal.label, reason: "sem_channel_id" } }; // sem channel id reconhecível, nunca chuta — exclui
    const cached = _youtubeLiveStatusCache[channelId];
    if (cached && agora - cached.at < 90 * 1000) {
      return { canal, incluido: cached.live ? canal : null, debugInfo: { label: canal.label, channelId, ...cached.info, cache: true } };
    }
    try {
      const info = await isYoutubeChannelLiveNow(channelId);
      _youtubeLiveStatusCache[channelId] = { live: info.live, at: agora, info };
      return { canal, incluido: info.live ? canal : null, debugInfo: { label: canal.label, channelId, ...info, cache: false } };
    } catch (e) {
      console.error(`[live-data] falha ao checar canal ${channelId}: ${e?.message || e}`);
      return { canal, incluido: null, debugInfo: { label: canal.label, channelId, reason: `excecao:${e?.message || e}` } }; // falha na verificação: nunca inclui sem confirmação real
    }
  });
  const resolvidos = await Promise.allSettled(verificacoes);
  for (const r of resolvidos) {
    if (r.status === "fulfilled") {
      if (r.value.incluido) resultado.push(r.value.incluido);
      debugPorCanal.push(r.value.debugInfo);
    } else {
      debugPorCanal.push({ reason: `promise_rejeitada:${r.reason?.message || r.reason}` });
    }
  }
  return debug ? { list: resultado, debug: debugPorCanal } : resultado;
}

let _brapiTokenCache = null;
let _brapiTokenCacheAt = 0;
async function getBrapiToken() {
  const now = Date.now();
  if (_brapiTokenCache !== null && now - _brapiTokenCacheAt < 5 * 60 * 1000) return _brapiTokenCache;
  try {
    const { data } = await supabase.from("config").select("value").eq("key", "BRAPI_TOKEN").limit(1);
    _brapiTokenCache = data && data[0]?.value ? data[0].value : "";
  } catch (_) {
    _brapiTokenCache = "";
  }
  _brapiTokenCacheAt = now;
  return _brapiTokenCache;
}

function marketValue(item) {
  return item ? { valor: item.regularMarketPrice, variacao: item.regularMarketChangePercent } : null;
}

// bcbValue — parseia resposta da API SGS do Banco Central: array de
// {data:"dd/mm/aaaa", valor:"13.75"}. Pede os últimos 2 pontos para calcular
// variação (ponto atual vs. anterior); se só vier 1 ou a API falhar, retorna
// null (nunca inventa dado — mesma regra de sempre do projeto).
function bcbValue(arr) {
  if (!Array.isArray(arr) || !arr.length) return null;
  const last = arr[arr.length - 1];
  const prev = arr.length > 1 ? arr[arr.length - 2] : null;
  const valor = Number(String(last?.valor || "").replace(",", "."));
  if (!Number.isFinite(valor)) return null;
  const anterior = prev ? Number(String(prev.valor || "").replace(",", ".")) : null;
  return {
    valor,
    variacao: Number.isFinite(anterior) ? Number((valor - anterior).toFixed(2)) : null,
    data: last?.data || null
  };
}

// ptaxValue — parseia resposta do PTAX/BCB (CotacaoMoedaPeriodo): array de
// boletins intradiários {cotacaoCompra, cotacaoVenda, dataHoraCotacao,
// tipoBoletim}. Usa sempre o boletim mais recente do período pedido; calcula
// variação comparando com o primeiro boletim do MESMO dia (abertura), se
// existir mais de um ponto naquele dia — senão retorna variação null (nunca
// inventa dado). 29/09/2026 — substitui AwesomeAPI (cota mensal esgotada).
function ptaxValue(arr) {
  if (!Array.isArray(arr) || !arr.length) return null;
  const last = arr[arr.length - 1];
  const valor = Number(last?.cotacaoVenda);
  if (!Number.isFinite(valor)) return null;
  const diaDoUltimo = String(last?.dataHoraCotacao || "").slice(0, 10);
  const doMesmoDia = arr.filter((b) => String(b?.dataHoraCotacao || "").slice(0, 10) === diaDoUltimo);
  const primeiro = doMesmoDia.length > 1 ? doMesmoDia[0] : null;
  const anterior = primeiro ? Number(primeiro.cotacaoVenda) : null;
  const variacao = Number.isFinite(anterior) && anterior > 0
    ? Number((((valor - anterior) / anterior) * 100).toFixed(2))
    : null;
  return { valor: Number(valor.toFixed(4)), variacao };
}

function impostometro() {
  const start = new Date(`${new Date().getFullYear()}-01-01T03:00:00Z`).getTime();
  return Math.max(0, Math.floor((Date.now() - start) / 1000)) * 114155;
}

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(value ?? fallback, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

function escapeLike(value) {
  return String(value).replace(/[%,]/g, " ").slice(0, 80);
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function stripHtml(value) {
  return String(value || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function dataBr(dt) {
  try { return new Date(dt).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }); }
  catch (_) { return ""; }
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    // 55 chars -- igual a api/article.js (canonical real da pagina) e
    // api/sitemap.js. Este arquivo gera a URL que aparece em todo card
    // do site (formatPost().url); se divergir do canonical, o Google
    // rastreia um link com um slug e a pagina diz que a oficial e outro
    // -- isso e a causa raiz confirmada de "pagina alternativa com tag
    // canonica adequada" em massa no Search Console (03/11/2026).
    .slice(0, 55);
}