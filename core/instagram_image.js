import crypto from "crypto";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import sharp from "sharp";
import { createClient } from "@supabase/supabase-js";

const W = 1440;
const H = 1800;
const SCALE = W / 1080;
const px = value => Math.round(value * SCALE);
const PHOTO_HEIGHT = px(960);
// 30/11/2026 — Roberto: "precisa sim ver e rever tudo... isso deve ser
// aplicado para REELS e FEED. Ou seja, TUDO - A unica diferenca e que nos
// posts de FEED, nao teremos os dados e informacoes do ovc no rodape.
// somente no topo - mas seguirá o modelo dos reels, com moldura e a porra
// toda." Mesmos valores REAIS medidos nos 2 vídeos de referência dele (ver
// scripts/render-instagram-reel.mjs, REEL_BORDA_MARGEM/FRAME_CONTENT_INSET/
// FRAME_BG_STOPS), escalados pela mesma fração SCALE/px() já usada pra
// manter paridade de proporção entre Reel e Feed.
const FRAME_BORDA_COR = "#D4AF37"; // mesma cor dourada de sempre (REEL_BORDA_COR_PADRAO)
// 09/12/2026 — Roberto: "a imagem deve ser alocada dentro da moldura dourada
// e preencher 95% de todo o espaço disponível dentro do quadrado da
// moldura... dourada e mais fina". Antes havia um "passe-partout" (fundo
// gradiente) de 35 unidades de referência entre a borda e a foto real,
// fazendo a foto ocupar só ~92% da área e parecendo uma moldura dupla.
// Borda mais fina (18→10) e inset reduzido (108→65) para a foto encostar
// quase direto na borda, preenchendo ~95% do espaço interno real.
const FRAME_BORDA_MARGEM = px(32);
const FRAME_BORDA_ESPESSURA = px(10);
const FRAME_CONTENT_INSET = px(65); // moldura + respiro mínimo até a foto real, nos 4 lados
const PHOTO_LEFT = FRAME_CONTENT_INSET;
const PHOTO_TOP = FRAME_CONTENT_INSET;
const PHOTO_WIDTH = W - FRAME_CONTENT_INSET * 2;
const PHOTO_HEIGHT_FRAMED = H - FRAME_CONTENT_INSET * 2;
const PHOTO_RIGHT = PHOTO_LEFT + PHOTO_WIDTH;
const PHOTO_BOTTOM = PHOTO_TOP + PHOTO_HEIGHT_FRAMED;
// Mesmos stops reais medidos (FRAME_BG_STOPS no Reel) — duplicados aqui de
// propósito, mesmo padrão de duplicação já usado no projeto (zero import
// cruzado entre o pipeline de Reel standalone do GitHub Actions e este
// módulo, que roda dentro da function serverless).
const FRAME_BG_STOPS = [
  [0, "#ffffff"], [12.5, "#f4f4f4"], [25, "#cccccc"], [37.5, "#7b7979"],
  [46.9, "#433e40"], [56.25, "#272224"], [65.6, "#1d181a"], [75, "#181617"],
  [81.25, "#141213"], [100, "#141213"]
];
async function buildFrameBackground() {
  const stops = FRAME_BG_STOPS.map(([offset, color]) => `<stop offset="${offset}%" stop-color="${color}"/>`).join("\n          ");
  return sharp(Buffer.from(`
    <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="frame" x1="0" y1="0" x2="0" y2="1">
        ${stops}
      </linearGradient></defs>
      <rect width="${W}" height="${H}" fill="url(#frame)"/>
    </svg>`)).png().toBuffer();
}
// 01/12/2026 — Roberto: "EDITOR IDENTICO AO EDITOR DOS REELS... IGUAL EM
// TODAS AS FUNCIONALIDADES" — cor da borda agora um parâmetro, mesmo
// vocabulário/validação de sanitizeBordaCor() em
// scripts/render-instagram-reel.mjs (duplicado aqui de propósito, mesmo
// padrão de zero-import-cruzado já usado no projeto). undefined/inválido
// = cor padrão dourada de sempre (FRAME_BORDA_COR), sem mudança nenhuma
// pro caso automático.
function sanitizeFeedBordaCor(raw) {
  return /^#[0-9a-fA-F]{6}$/.test(String(raw || "")) ? String(raw).toLowerCase() : null;
}
async function buildFrameBorderLayer(bordaCor) {
  const cor = sanitizeFeedBordaCor(bordaCor) || FRAME_BORDA_COR;
  return sharp(Buffer.from(
    `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="${FRAME_BORDA_MARGEM + FRAME_BORDA_ESPESSURA / 2}" y="${FRAME_BORDA_MARGEM + FRAME_BORDA_ESPESSURA / 2}" ` +
    `width="${W - 2 * FRAME_BORDA_MARGEM - FRAME_BORDA_ESPESSURA}" height="${H - 2 * FRAME_BORDA_MARGEM - FRAME_BORDA_ESPESSURA}" ` +
    `fill="none" stroke="${cor}" stroke-width="${FRAME_BORDA_ESPESSURA}"/></svg>`
  )).png().toBuffer();
}
const BUCKET = "post-images";
const PREFIX = "instagram";
const OVERLAY_PATH = new URL("../public/assets/ig-overlay-ovc-canva.png", import.meta.url);
const HEADLINE_FONT_PATH = fileURLToPath(new URL("../public/assets/fonts/Inter-Variable.ttf", import.meta.url));
const HEADLINE_VERSION = "canva-headline-v14-caixa-branca-texto-preto";
const HEADLINE_BOX = {
  y: px(705),
  width: px(780),
  maxLines: 4,
  maxFontSize: px(42),
  minFontSize: px(30)
};
// 28/09/2026 — Roberto: "o alcance é ridículo... talvez a capa decente, bem
// enquadrada, com título forte e atraente com letras maiores e destacadas
// possam melhorar". Variante mais agressiva usada SÓ na capa do Reel (grade
// do perfil, vista pequena) — fonte bem maior (peso 900, o mais pesado do
// Inter Variable), menos linhas (força frases mais curtas e grossas em vez
// de 4 linhas pequenas) e caixa mais larga pra caber a letra maior. O post
// de feed (foto grande, vista em tela cheia) continua com HEADLINE_BOX,
// sem mudança nenhuma.
const HEADLINE_BOX_BOLD = {
  y: px(660),
  width: px(920),
  maxLines: 3,
  maxFontSize: px(62),
  minFontSize: px(44)
};
// 09/12/2026 — Roberto: "cor branca em tudo e a palavra de destaque vermelha
// bem forte". Era laranja (#f28c22); agora vermelho forte, usado tanto na
// manchete automática (moldura) quanto no destaque padrão do editor manual.
const HIGHLIGHT_COLOR = "#FF1A1A";
const STOPWORDS = new Set([
  "A", "O", "AS", "OS", "UM", "UMA", "UNS", "UMAS",
  "DE", "DA", "DO", "DAS", "DOS", "E", "EM", "NO", "NA", "NOS", "NAS",
  "POR", "PARA", "COM", "SEM", "SOB", "SOBRE", "ENTRE", "APOS", "ATE",
  "AO", "AOS", "QUE", "SE", "SUA", "SEU", "SUAS", "SEUS", "PROPRIA",
  "PROPRIO", "EX", "EUA"
]);
const IMPACT_WORDS = new Map([
  ["MORTE", 80], ["MORTA", 80], ["MORTO", 80], ["MORRE", 80], ["ASSASSINATO", 78],
  ["CULPADA", 76], ["CULPADO", 76], ["CONDENADO", 74], ["CONDENADA", 74],
  ["CRIME", 72], ["FACADAS", 70], ["MATAR", 68], ["PRESO", 68], ["PRESA", 68],
  ["BILIONARIO", 66], ["MILIONARIO", 64], ["ALTA", 62], ["QUEDA", 62],
  ["RECUA", 62], ["AVANCA", 62], ["DOLAR", 62], ["JUROS", 62], ["LULA", 70],
  ["BOLSONARO", 70], ["TRUMP", 70], ["STF", 70], ["GOVERNO", 58]
]);

// 18/11/2026 — Roberto: "capture a categoria... mediante as categorias do
// nosso portal... e coloque uma flagzinha na arte... da cor que é
// política no portal... bem discreto, bem profissional". Cores e labels
// copiados verbatim de CORES_CAT/CATS em public/js/ovc-cards.js (as
// cores REAIS já usadas nos cards/menu do portal — nunca inventadas),
// duplicados aqui de propósito (mesmo padrão já usado no projeto: zero
// import cruzado entre o client-side e o pipeline server-side).
const BADGE_LABELS = {
  "brasil-on": "Brasil On", politica: "Política", economia: "Economia",
  financas: "Finanças", negocios: "Negócios", tecnologia: "Tecnologia",
  internacional: "Internacional", industria: "Indústria", familia: "Família",
  esportes: "Esportes", colunistas: "Colunistas"
};
const BADGE_COLORS = {
  "brasil-on": "#0f172a", politica: "#dc2626", economia: "#2563eb",
  financas: "#059669", negocios: "#7c3aed", tecnologia: "#6366f1",
  internacional: "#dc2626", industria: "#ea580c", familia: "#db2777",
  esportes: "#16a34a", colunistas: "#b8860b"
};
// Aliases de categorias legadas/absorvidas → categoria real atual (mesmo
// mapeamento de normalizeCat()/CAT_PATH em api/portal-posts.js).
const BADGE_ALIASES = {
  tributos: "economia", tributacao: "economia", regulacao: "economia",
  investimentos: "financas", seguros: "financas", mercados: "financas",
  parcerias: "negocios", vc: "colunistas",
  saude: "brasil-on", carreira: "brasil-on", imoveis: "brasil-on",
  cultura: "brasil-on", religiao: "brasil-on", educacao: "brasil-on",
  profissoes: "brasil-on", vagas: "brasil-on", concursos: "brasil-on",
  investigativo: "brasil-on", seguranca: "brasil-on", variedades: "brasil-on",
  defesa: "brasil-on", esg: "brasil-on"
};
function resolveBadgeCategory(tags) {
  let list = [];
  if (Array.isArray(tags)) list = tags;
  else { try { list = JSON.parse(tags || "[]"); } catch (_) { list = []; } }
  list = list.map(t => String(t || "").trim().toLowerCase()).filter(Boolean);
  if (list.includes("colunistas") || list.includes("vc")) return "colunistas";
  const first = list[0] || "";
  const canon = BADGE_LABELS[first] ? first : (BADGE_ALIASES[first] || first);
  return BADGE_LABELS[canon] ? canon : null; // null = assunto sem categoria reconhecida, não desenha nada
}
const BADGE_MARGIN_LEFT = PHOTO_LEFT + px(46);
const BADGE_FONT_SIZE = px(24);
const BADGE_PAD_X = px(24);
const BADGE_PAD_Y = px(12);
// Sombra discreta atrás da pílula — garante contraste mesmo sobre foto
// de tom parecido com a cor da categoria (ex.: "Família"/rosa claro ou
// uma categoria clara sobre céu/concreto claro). Mesmo rect com blur
// (feGaussianBlur), nunca feDropShadow — mais universalmente suportado
// pelo librsvg usado por sharp.
const BADGE_SHADOW_BLUR = px(4);
const BADGE_SHADOW_OFFSET = px(2);
// 30/11/2026 — badgeTop agora é um parâmetro (posição real calculada em
// buildInstagramImageBuffer, logo abaixo de onde o logo do topo REALMENTE
// termina — o logo cresceu, ver TOP_BRAND_ICON_HEIGHT acima), não mais uma
// constante fixa que ficaria desalinhada com o novo tamanho do header.
async function buildCategoryBadgeLayers(tags, badgeTop) {
  const cat = resolveBadgeCategory(tags);
  if (!cat) return [];
  const label = BADGE_LABELS[cat].toUpperCase();
  const color = BADGE_COLORS[cat];
  const textBuf = await sharp({
    text: {
      text: `<span foreground="#ffffff" weight="700">${escapeXml(label)}</span>`,
      font: `Inter ${BADGE_FONT_SIZE}`,
      fontfile: HEADLINE_FONT_PATH,
      align: "center", rgba: true, dpi: 72, wrap: "none"
    }
  }).png().toBuffer();
  const meta = await sharp(textBuf).metadata();
  const textW = meta.width || 0;
  const textH = meta.height || 0;
  const pillW = textW + BADGE_PAD_X * 2;
  const pillH = textH + BADGE_PAD_Y * 2;
  const radius = Math.round(pillH / 2);
  const pad = BADGE_SHADOW_BLUR * 3;
  const canvasW = pillW + pad * 2;
  const canvasH = pillH + pad * 2;
  const pillWithShadow = await sharp(Buffer.from(
    `<svg width="${canvasW}" height="${canvasH}" xmlns="http://www.w3.org/2000/svg">` +
    `<defs><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${BADGE_SHADOW_BLUR}"/></filter></defs>` +
    `<rect x="${pad + BADGE_SHADOW_OFFSET}" y="${pad + BADGE_SHADOW_OFFSET}" width="${pillW}" height="${pillH}" rx="${radius}" ry="${radius}" fill="#000000" opacity="0.38" filter="url(#b)"/>` +
    `<rect x="${pad}" y="${pad}" width="${pillW}" height="${pillH}" rx="${radius}" ry="${radius}" fill="${color}"/></svg>`
  )).png().toBuffer();
  return [
    { input: pillWithShadow, top: badgeTop - pad, left: BADGE_MARGIN_LEFT - pad },
    { input: textBuf, top: badgeTop + Math.round((pillH - textH) / 2), left: BADGE_MARGIN_LEFT + BADGE_PAD_X }
  ];
}

function escapeXml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// `factor` (default 1, retrocompatível com todo chamador existente) —
// calibração de largura por fonte, mesmo parâmetro de
// scripts/render-instagram-reel.mjs, usado pelo editor de manchete do
// Feed (buildFeedHeadlineLayer abaixo) quando Roberto escolhe uma fonte
// diferente da Inter.
function estimateTextWidth(text, fontSize, factor = 1) {
  let units = 0;
  for (const ch of String(text || "")) {
    if (ch === " ") units += 0.28;
    else if ("IÍÌÎÏ!.,:;|".includes(ch)) units += 0.34;
    else if ("MWÁÀÂÃÄÓÒÔÕÖÚÙÛÜÇQ".includes(ch)) units += 0.88;
    else units += 0.64;
  }
  return units * fontSize * factor;
}

function normalizeWord(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z0-9]/gi, "")
    .toUpperCase();
}

function chooseHighlightWord(title) {
  const words = String(title || "").match(/[\p{L}\p{N}]+/gu) || [];
  let best = null;
  words.forEach((word, index) => {
    const normalized = normalizeWord(word);
    if (!normalized || STOPWORDS.has(normalized) || normalized.length < 4) return;
    const score = (IMPACT_WORDS.get(normalized) || 0)
      + Math.min(normalized.length, 14)
      - index * 0.35;
    if (!best || score > best.score) best = { normalized, score };
  });
  return best?.normalized || null;
}

function renderLineMarkup(line, highlightWord, state, color = true) {
  const parts = String(line || "").split(/(\s+)/);
  return parts.map(part => {
    if (!part) return "";
    const token = normalizeWord(part);
    const highlight = !state.used && highlightWord && token === highlightWord;
    if (highlight) state.used = true;
    const foreground = color && highlight ? HIGHLIGHT_COLOR : color ? "#ffffff" : "#050505";
    return `<span foreground="${foreground}">${escapeXml(part)}</span>`;
  }).join("");
}

function truncateLine(line, fontSize, maxWidth, factor = 1) {
  let value = String(line || "").trim();
  while (value.length > 1 && estimateTextWidth(value + "…", fontSize, factor) > maxWidth) {
    value = value.replace(/\s+\S*$/, "").trim() || value.slice(0, -1).trim();
  }
  return value ? value + "…" : "";
}

function wrapHeadline(text, fontSize, maxWidth, maxLines, factor = 1) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || estimateTextWidth(candidate, fontSize, factor) <= maxWidth) {
      current = candidate;
      continue;
    }
    lines.push(current);
    current = word;
  }
  if (current) lines.push(current);

  if (lines.length <= maxLines) return lines;
  const clipped = lines.slice(0, maxLines);
  clipped[maxLines - 1] = truncateLine(
    [clipped[maxLines - 1], ...lines.slice(maxLines)].join(" "),
    fontSize,
    maxWidth,
    factor
  );
  return clipped;
}

// 17/11/2026 — Roberto: "vamos remover aquela mascara escura dos posts do
// feed do OVC e deixar a imagem ocupando todo o espaco, como já fazemos
// no BRASILON ... nos posts do feed, tambem nao precisa manter os dados
// de site, etc, apenas o logo e o nome do ovc - e a manchete, dentro do
// quadro amarelo marca texto como nos reels". Suavizado no mesmo pedido:
// "voce pode ate deixar um degrade escuro ou azul petroleo marinho nos
// posts de feed do ovc, mas bem menor e mais pra baixo do que temos hoje".
//
// MOLDURA_YELLOW é a mesma cor medida pixel a pixel no vídeo de
// referência dele e já usada no template novo dos Reels (ver
// scripts/render-instagram-reel.mjs, sanitizeHeadline()) — feed e Reels
// ficam com a mesma identidade de manchete. Base do texto preta + palavra
// de impacto em HIGHLIGHT_COLOR (mesmo padrão já usado nos Reels pra
// moldura), função própria (renderMolduraLineMarkup) em vez de reusar
// renderLineMarkup() porque essa função só suporta "branco + destaque" ou
// "preto sem destaque" — nunca "preto + destaque colorido" — e não quero
// arriscar mudar o comportamento do caminho bold/capa de Reel (ainda sem
// nenhum chamador real, mas intocado de propósito, fora do escopo pedido).
const MOLDURA_YELLOW = "#F7FA14"; // mantida só pro estilo "moldura" opcional do editor manual
// 09/12/2026 — Roberto: "o título da manchete deve vir menor e em posição
// mais baixo e FORA de caixa amarela. Cor branca em tudo e a palavra de
// destaque vermelha bem forte." Manchete automática (usada em todo post
// sem customização manual — a imensa maioria da fila) não desenha mais
// nenhuma caixa: texto solto sobre a foto, menor, ancorado perto do fim do
// quadro em vez do meio (onde cobria rosto).
//
// 14/12/2026 — Roberto, com 2 prints comparando o feed real publicado
// (halo escuro só, texto branco/vermelho quase ilegível sobre fundo claro)
// contra a referência que ele quer ("ninguem consegue ler isso... É ASSIM
// QUE O SISTEMA DEVE MONTAR TUDO NO FEED DO OVC"): referência mostra caixa
// BRANCA sólida, cantos arredondados, texto preto em negrito com UMA
// palavra em destaque vermelho — não mais halo. Revertido o espírito do
// pedido de 09/12 (que tirou a caixa) porque o halo nunca deu contraste
// suficiente sobre fotos claras, mesmo depois do reforço de blur daquele
// dia — a própria foto de referência de Roberto é um caso assim. `bottomAnchor`
// agora é o fundo da CAIXA (antes era o fundo do bloco de texto solto).
const MOLDURA_BOX = {
  width: Math.round(PHOTO_WIDTH * 0.84),
  maxLines: 4,
  maxFontSize: px(32),
  minFontSize: px(22),
  lineGap: 1.22,
  bottomAnchor: PHOTO_TOP + Math.round(PHOTO_HEIGHT_FRAMED * 0.93),
  padX: px(26),
  padY: px(20),
  radius: px(14)
};
const TOP_BRAND_PATH = new URL("../public/assets/ig-top-brand-ovc.png", import.meta.url);
// 17/11/2026 — Roberto: "a posição do ícone do cabeçalho... deve ser
// exatamente na mesma proporção para Reels e para Feed... estão bem
// diferentes". Medido com PIL (não suposição): o ícone do topo do feed
// renderizava a só ~5,7% da altura do quadro, contra ~8,85% nos Reels —
// quase 1,6x menor. Causa: o asset antigo (1080x210) tinha margem
// transparente solta em volta do ícone+wordmark, e era esticado pra uma
// altura de banda fixa (280px) sem relação nenhuma com o tamanho real do
// ícone nos Reels.
// Fix: asset recortado justo (ver ig-top-brand-ovc.png, só 2px de
// margem em volta de ícone+wordmark), escalado pro tamanho real do ícone.
//
// 30/11/2026 — Roberto: "os logos do OVC maiores que anteriormente...
// isso deve ser aplicado para REELS e FEED". 🔴 BUG REAL confirmado por
// render de teste de verdade (não só leitura de código — ver
// render-test.mjs no histórico desta sessão): a 1ª versão deste fix copiou
// os valores ABSOLUTOS do Reel (26px de gap, 145px de altura, ambos em
// referência 1080 de largura) e só reescalou por px() (fator de LARGURA,
// W/1080), ignorando que o retângulo da foto no Feed (864x1134 em
// referência 1080, proporção 4:5) é proporcionalmente bem mais BAIXO que
// o do Reel (864x1704, quase 9:16/1:2) pra mesma largura. Resultado: o
// mesmo ícone de 145px, que ocupa só 8,5% da altura do vídeo no Reel,
// ocupava 12,8% da altura da foto no Feed — 50% maior proporcionalmente —
// e, somado à manchete logo abaixo sem nenhuma folga extra, sobrava menos
// de 1/3 da foto real visível. Reproduzido com photo+título reais: o
// assunto da foto virou uma tira quase invisível atrás do logo+manchete.
// Fix real: deriva TOP_BRAND_ICON_HEIGHT/TOP_BRAND_ICON_TOP como FRAÇÃO da
// altura do retângulo da própria foto (PHOTO_HEIGHT_FRAMED), usando a
// MESMA fração que o Reel usa sobre VIDEO_HEIGHT (145/1704, 26/1704) — não
// mais o valor absoluto do Reel width-escalado. Isso é exatamente o
// princípio que o comentário de 17/11/2026 logo acima já cravava ("deve
// ser exatamente na mesma proporção... independente da proporção W:H") —
// a correção de 30/11 tinha violado ele sem querer.
const REEL_ICON_HEIGHT_FRAC_OF_VIDEO_HEIGHT = 145 / 1704;
const REEL_ICON_TOP_GAP_FRAC_OF_VIDEO_HEIGHT = 26 / 1704;
const TOP_BRAND_ICON_TOP = PHOTO_TOP + Math.round(PHOTO_HEIGHT_FRAMED * REEL_ICON_TOP_GAP_FRAC_OF_VIDEO_HEIGHT);
const TOP_BRAND_ICON_HEIGHT = Math.round(PHOTO_HEIGHT_FRAMED * REEL_ICON_HEIGHT_FRAC_OF_VIDEO_HEIGHT);
// Posição do ícone DENTRO do asset ig-top-brand-ovc.png (301x140, medido
// uma vez com PIL — ink começa a 2px de toda borda, ícone só vai até y=79):
const TOP_BRAND_NATIVE_W = 301;
const TOP_BRAND_ICON_TOP_IN_ASSET = 2;
// Altura usada pra RECORTAR só o ícone do asset (sem o wordmark baked nele
// — ver bug abaixo), com uma margem pequena acima do fim real da tinta (79).
const TOP_BRAND_ICON_CROP_HEIGHT_IN_ASSET = 82;
const TOP_BRAND_ICON_HEIGHT_IN_ASSET = 78;
// 30/11/2026 (correção) — o wordmark "O VALOR CAPITAL" vinha GRAVADO dentro
// do mesmo PNG do ícone (ig-top-brand-ovc.png), escalado em bloco junto com
// ele — por isso o fix de tamanho do ícone acima nunca conseguia corrigir
// o wordmark: ele é parte da mesma imagem estática, preso na proporção
// INTERNA do asset (23px de texto pra 78px de ícone = ~30%). Medido nos 2
// vídeos de referência reais (ink-height do texto / ink-height do ícone,
// scan de coluna estreita pra não pegar fundo/confete): a proporção real é
// ~12% (19/157 e 19/159), batendo com o valor já corrigido do Reel
// (WORDMARK_FONT_SIZE=22 em scripts/render-instagram-reel.mjs, mesmo ink-
// height/icon-height ratio ~12,4%, testado com render real). Fix: recorta
// só o ÍCONE do asset (sem o texto gravado) e desenha o wordmark AO VIVO
// via Pango, igual o Reel já faz — nunca mais preso numa imagem estática.
const WORDMARK_FONT_SIZE_FRAC_OF_ICON_HEIGHT = 22 / 145;

function renderMolduraLineMarkup(line, highlightWord, state) {
  const parts = String(line || "").split(/(\s+)/);
  return parts.map(part => {
    if (!part) return "";
    const token = normalizeWord(part);
    const highlight = !state.used && highlightWord && token === highlightWord;
    if (highlight) state.used = true;
    return `<span foreground="${highlight ? HIGHLIGHT_COLOR : "#050505"}">${escapeXml(part)}</span>`;
  }).join("");
}

// 14/12/2026 — reescrita completa: caixa branca sólida (cantos
// arredondados, sombra discreta) com texto preto em negrito + 1 palavra
// de destaque em vermelho, substituindo o efeito de halo (ver comentário
// em MOLDURA_BOX acima — pedido explícito de Roberto com 2 prints
// comparando o resultado real vs. a referência desejada).
async function buildMolduraHeadlineLayers(title, bottomAnchorOverride) {
  const normalized = String(title || "").replace(/\s+/g, " ").trim().toUpperCase();
  if (!normalized) return [];
  const box = MOLDURA_BOX;
  const inner = box.width;
  let fontSize = box.minFontSize;
  let lines = wrapHeadline(normalized, fontSize, inner, box.maxLines);
  for (let size = box.maxFontSize; size >= box.minFontSize; size -= 2) {
    const tentativa = wrapHeadline(normalized, size, inner, box.maxLines);
    if (tentativa.every(line => estimateTextWidth(line, size) <= inner)) {
      fontSize = size;
      lines = tentativa;
      break;
    }
  }
  const highlightWord = chooseHighlightWord(normalized);
  const highlightState = { used: false };
  const markup = lines.map(line => renderMolduraLineMarkup(line, highlightWord, highlightState)).join("\n");
  const text = await sharp({
    text: {
      text: `<span weight="800">${markup}</span>`,
      font: `Inter ${fontSize}`,
      fontfile: HEADLINE_FONT_PATH,
      align: "center", rgba: true, dpi: 72, wrap: "none"
    }
  }).png().toBuffer();
  const meta = await sharp(text).metadata();
  const textW = meta.width || 0;
  const textH = meta.height || 0;
  const pillW = Math.min(PHOTO_WIDTH, textW + box.padX * 2);
  const pillH = textH + box.padY * 2;
  const pillLeft = Math.max(0, Math.round((W - pillW) / 2));
  const bottomAnchor = bottomAnchorOverride || box.bottomAnchor;
  const pillTop = Math.max(PHOTO_TOP, bottomAnchor - pillH);
  const textLeft = Math.max(0, Math.round((W - textW) / 2));
  const textTop = pillTop + box.padY;
  const shadowBlur = px(6);
  const shadowOffset = px(3);
  const pad = shadowBlur * 3;
  const canvasW = pillW + pad * 2;
  const canvasH = pillH + pad * 2;
  const boxWithShadow = await sharp(Buffer.from(
    `<svg width="${canvasW}" height="${canvasH}" xmlns="http://www.w3.org/2000/svg">` +
    `<defs><filter id="s" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${shadowBlur}"/></filter></defs>` +
    `<rect x="${pad + shadowOffset}" y="${pad + shadowOffset}" width="${pillW}" height="${pillH}" rx="${box.radius}" ry="${box.radius}" fill="#000000" opacity="0.32" filter="url(#s)"/>` +
    `<rect x="${pad}" y="${pad}" width="${pillW}" height="${pillH}" rx="${box.radius}" ry="${box.radius}" fill="#ffffff"/></svg>`
  )).png().toBuffer();
  return [
    { input: boxWithShadow, left: pillLeft - pad, top: pillTop - pad },
    { input: text, left: textLeft, top: textTop }
  ];
}

// ══════════════════════════════════════════════════════════════════════
// MANCHETE CUSTOMIZÁVEL — 01/12/2026, Roberto: "EU QUERO ESSA BUCETA DE
// EDITOR IDENTICO AO EDITOR DOS REELS... IGUAL EM TODAS AS
// FUNCIONALIDADES". Porta 1:1 de HEADLINE_FONTS/parseHighlightMarks/
// buildHeadlineLayer em scripts/render-instagram-reel.mjs — duplicado de
// propósito aqui (mesmo padrão de zero-import-cruzado já usado em todo o
// projeto entre o pipeline standalone de Reels e este módulo, que roda
// dentro da function serverless). NÃO toca em buildHeadlineLayers()/
// HEADLINE_BOX*/renderLineMarkup() acima (caminho da capa de Reel, bold,
// sem chamador real, intocado de propósito desde 17/11/2026) nem em
// buildMolduraHeadlineLayers() (a manchete AUTOMÁTICA de sempre — segue
// sendo o default quando Roberto não customiza nada, ver
// buildInstagramImageBuffer abaixo).
const FEED_HEADLINE_FONTS = {
  inter: { label: "Inter", file: "Inter-Variable.ttf", pangoFamily: "Inter", weighted: true, widthFactor: 1 },
  anton: { label: "Anton", file: "Anton.ttf", pangoFamily: "Anton", weighted: false, widthFactor: 0.692 },
  oswald: { label: "Oswald Bold", file: "OswaldBold.ttf", pangoFamily: "OswaldBold", weighted: false, widthFactor: 0.802 },
  montserrat: { label: "Montserrat ExtraBold", file: "MontserratExtraBold.ttf", pangoFamily: "MontserratExtraBold", weighted: false, widthFactor: 1.081 },
  poppins: { label: "Poppins ExtraBold", file: "PoppinsExtraBold.ttf", pangoFamily: "PoppinsExtraBold", weighted: false, widthFactor: 0.991 }
};
const FEED_DEFAULT_HEADLINE_FONT = "inter";
function feedHeadlineFontFor(key) {
  return FEED_HEADLINE_FONTS[key] || FEED_HEADLINE_FONTS[FEED_DEFAULT_HEADLINE_FONT];
}
function feedHeadlineFontPath(font) {
  return fileURLToPath(new URL(`../public/assets/fonts/${font.file}`, import.meta.url));
}

// "*PALAVRA* DE *DESTAQUE*" => texto sem asteriscos + quais palavras (por
// posição) são destaque. Sem nenhum asterisco => null (destaque
// automático). Porta exata de scripts/render-instagram-reel.mjs.
function parseHighlightMarks(text) {
  if (!/\*/.test(text)) return null;
  const words = [];
  const marks = [];
  let on = false;
  for (const raw of text.split(/\s+/).filter(Boolean)) {
    let w = raw;
    const opens = w.startsWith("*");
    if (opens) { on = true; w = w.replace(/^\*+/, ""); }
    const closes = /\*+$/.test(w);
    w = w.replace(/\*+/g, "");
    if (w) { words.push(w); marks.push(on); }
    if (closes) on = false;
  }
  return { text: words.join(" "), marks };
}

// Unificado (10/11/2026 no Reel, portado aqui): a única fonte de cor por
// palavra é state.colorByIndex (Map índice-global -> cor hex), construído
// a partir de highlights:[{phrase,color}] (múltiplas cores) OU do antigo
// *asterisco* (uma cor só) — sem isso, cada palavra nunca teria cor
// própria. Espaço fica FORA de qualquer <span>, nunca some no render.
function renderHeadlineMarkup(line, highlightWord, state) {
  const parts = String(line || "").split(/(\s+)/);
  return parts.map(part => {
    if (!part) return "";
    if (/^\s+$/.test(part)) return " ";
    let color = state.color;
    if (state.colorByIndex) {
      const c = state.colorByIndex.get(state.index);
      if (c) color = c;
      state.index += 1;
    } else {
      const token = normalizeWord(part);
      if (!state.used && highlightWord && token === highlightWord) {
        color = state.highlightColor;
        state.used = true;
      }
    }
    return `<span foreground="${color}">${escapeXml(part)}</span>`;
  }).join("");
}

// Caixa colorida atrás da manchete (estilo "moldura"), qualquer cor —
// mesma mecânica visual de buildMolduraHeadlineLayers() acima, mas com
// fonte/cor/posição/tamanho livres (editor). Porta de buildMolduraLayers()
// no render script de Reel.
async function buildFeedMolduraLayers(lines, fontSize, font, fontFile, boxWidth, bgColor, highlightWord, highlightState, centerX, bottomY) {
  const paddingX = px(36);
  const paddingY = px(28);
  const radius = px(20);
  const lineGap = 1.18;
  const lineHeightPx = Math.round(fontSize * lineGap);
  const boxHeight = paddingY * 2 + lineHeightPx * lines.length;
  const box = await sharp(Buffer.from(
    `<svg width="${boxWidth}" height="${boxHeight}" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="0" y="0" width="${boxWidth}" height="${boxHeight}" rx="${radius}" ry="${radius}" fill="${bgColor}"/></svg>`
  )).png().toBuffer();
  const markup = lines.map(line => renderHeadlineMarkup(line, highlightWord, highlightState)).join("\n");
  const text = await sharp({
    text: {
      text: font.weighted ? `<span weight="800">${markup}</span>` : markup,
      font: `${font.pangoFamily} ${fontSize}`,
      fontfile: fontFile,
      align: "center", rgba: true, dpi: 72, wrap: "none"
    }
  }).png().toBuffer();
  const meta = await sharp(text).metadata();
  const boxTop = Math.max(0, Math.min(H - boxHeight, bottomY - boxHeight));
  const boxLeft = Math.max(0, Math.min(W - boxWidth, Math.round(centerX - boxWidth / 2)));
  const textLeft = boxLeft + Math.round((boxWidth - (meta.width || 0)) / 2);
  const textTop = boxTop + Math.round((boxHeight - (meta.height || 0)) / 2);
  return [
    { input: box, left: boxLeft, top: boxTop },
    { input: text, left: textLeft, top: textTop }
  ];
}

// Manchete completa customizável — porta 1:1 de buildHeadlineLayer() em
// scripts/render-instagram-reel.mjs, adaptada à escala px()/1080-
// referência já usada em todo este arquivo (coordenadas x/y/tamanho/
// largura chegam aqui em unidades de referência 1080, iguais ao que o
// editor do admin grava e ao que o Reel usa — só a ESCALA final em pixels
// reais muda entre os dois templates). `headline` já vem sanitizado por
// _feedSanitizarManchete/handleFeedSetAdjustments (api/manage.js) — este
// módulo só é chamado quando headline é um objeto real (nunca null); o
// caso automático de sempre continua em buildMolduraHeadlineLayers(),
// jamais aqui.
async function buildFeedHeadlineLayer(title, h) {
  if (h?.oculta) return [];
  let base = String(h?.texto || title || "").replace(/\s+/g, " ").trim();
  const parsed = parseHighlightMarks(base);
  if (parsed) base = parsed.text;
  const normalized = h?.maiusculas === false ? base : base.toUpperCase();
  if (!normalized) return [];

  const font = feedHeadlineFontFor(h?.fonte);
  const factor = font.widthFactor;
  const fontFile = feedHeadlineFontPath(font);
  const moldura = h?.estilo === "moldura";
  const boxWidthRef = h?.largura || (moldura ? Math.round(1080 * 0.88) : 780);
  const boxWidth = px(boxWidthRef);
  const fitWidth = moldura ? boxWidth - px(72) : boxWidth; // 72 = paddingX*2 da moldura

  let selected = null;
  if (h?.tamanho) {
    const size = px(h.tamanho);
    selected = { fontSize: size, lines: wrapHeadline(normalized, size, fitWidth, 8, factor) };
  }
  const maxFontSize = px(42);
  const minFontSize = px(30);
  for (let fontSize = maxFontSize; !selected && fontSize >= minFontSize; fontSize -= 2) {
    const lines = wrapHeadline(normalized, fontSize, fitWidth, 4, factor);
    const fits = lines.length <= 4 && lines.every(line => estimateTextWidth(line, fontSize, factor) <= fitWidth);
    if (fits) { selected = { fontSize, lines }; break; }
  }
  if (!selected) {
    selected = { fontSize: minFontSize, lines: wrapHeadline(normalized, minFontSize, fitWidth, 4, factor) };
  }

  // Cor por palavra: highlights do editor (múltiplas cores) tem
  // prioridade; senão, *asteriscos* convertidos pra uma cor só; senão,
  // destaque automático de 1 palavra de impacto (mesmo comportamento de
  // sempre).
  const allWords = normalized.split(/\s+/).filter(Boolean);
  let colorByIndex = null;
  if (h?.highlights?.length) {
    colorByIndex = markHighlightColors(allWords, h.highlights);
  } else if (parsed) {
    colorByIndex = new Map();
    parsed.marks.forEach((on, i) => { if (on) colorByIndex.set(i, h?.cor_destaque || HIGHLIGHT_COLOR); });
  }
  const highlightWord = colorByIndex ? null : chooseHighlightWord(normalized);
  const highlightState = {
    used: false,
    colorByIndex,
    index: 0,
    color: h?.cor || (moldura ? "#000000" : "#ffffff"),
    highlightColor: h?.cor_destaque || HIGHLIGHT_COLOR
  };

  const centerX = h?.x != null ? px(h.x) : W / 2;
  if (moldura) {
    const bgColor = h?.cor_fundo || MOLDURA_YELLOW;
    const bottomY = h?.y != null ? px(h.y) : MOLDURA_BOX.bottomAnchor;
    return buildFeedMolduraLayers(selected.lines, selected.fontSize, font, fontFile, boxWidth, bgColor, highlightWord, highlightState, centerX, bottomY);
  }

  const markup = selected.lines.map(line => renderHeadlineMarkup(line, highlightWord, highlightState)).join("\n");
  const buffer = await sharp({
    text: {
      text: font.weighted ? `<span weight="800">${markup}</span>` : markup,
      font: `${font.pangoFamily} ${selected.fontSize}`,
      fontfile: fontFile,
      align: "center", rgba: true, dpi: 72, wrap: "none"
    }
  }).png().toBuffer();
  const { width: textW = boxWidth, height: textH = 0 } = await sharp(buffer).metadata();
  if (textW > W || textH > H) {
    // Texto maior que o quadro (tamanho exagerado): encolhe pra caber,
    // mesma rede de segurança do Reel.
    const fitted = await sharp(buffer).resize({ width: Math.min(textW, W), height: Math.min(textH, H), fit: "inside" }).png().toBuffer();
    const meta = await sharp(fitted).metadata();
    return [{ input: fitted, left: Math.max(0, Math.round((W - meta.width) / 2)), top: Math.max(0, Math.round((H - meta.height) / 2)) }];
  }
  const left = Math.max(0, Math.min(W - textW, Math.round(centerX - textW / 2)));
  // Sem y explícito: mesma zona vertical da manchete automática (ancorada
  // ao mesmo bottomAnchor relativo à foto, ver MOLDURA_BOX acima) —
  // "mesma proporção", não um pixel absoluto do Reel (frames de tamanho
  // diferente).
  const top = h?.y != null
    ? Math.max(0, Math.min(H - textH, px(h.y)))
    : Math.max(PHOTO_TOP, MOLDURA_BOX.bottomAnchor - textH);
  return [{ input: buffer, left, top }];
}

// 01/12/2026 — editor de posição/tamanho livre da foto (mesmo princípio
// do rect:{x,y,w,h} de Reels — sanitizeLayout em
// scripts/render-instagram-reel.mjs/_feedSanitizarLayout em
// api/manage.js). Sem rect (null/undefined, inclusive templates antigos
// salvos só com `crop`) = janela fixa de sempre
// (PHOTO_LEFT/TOP/WIDTH/HEIGHT_FRAMED), zero mudança de comportamento.
// Coordenadas chegam em referência 1080 (mesma unidade do editor/Reel) —
// px() escala pro pixel real do Feed (1440x1800).
function resolveFeedPhotoRect(rect) {
  if (!rect) return { left: PHOTO_LEFT, top: PHOTO_TOP, width: PHOTO_WIDTH, height: PHOTO_HEIGHT_FRAMED };
  return {
    left: px(rect.x),
    top: px(rect.y),
    width: Math.max(2, px(rect.w)),
    height: Math.max(2, px(rect.h))
  };
}

// 01/12/2026 — o rect livre (zoom/posição extrema, igual ao dos Reels)
// pode sair maior que o próprio quadro (ex.: Roberto aumenta a foto além
// da moldura) — o sharp, diferente do overlay do ffmpeg usado nos Reels,
// EXIGE que toda camada composta tenha largura/altura <= a do canvas,
// mesmo com left/top negativo (testado de verdade, não suposição: offset
// negativo sozinho é aceito, só o tamanho em si nunca pode exceder).
// Recorta pro retângulo real visível, emulando o mesmo clipping que o
// overlay de vídeo já faz sozinho — nunca lança erro, só desenha o que
// de fato cabe no quadro.
async function clipLayerToCanvas(buffer, left, top, canvasW, canvasH) {
  const meta = await sharp(buffer).metadata();
  const w = meta.width || 0;
  const h = meta.height || 0;
  if (w <= canvasW && h <= canvasH) return { input: buffer, left, top };
  const visLeft = Math.max(0, left);
  const visTop = Math.max(0, top);
  const visRight = Math.min(canvasW, left + w);
  const visBottom = Math.min(canvasH, top + h);
  const srcX = Math.min(Math.max(0, w - 1), Math.max(0, Math.round(visLeft - left)));
  const srcY = Math.min(Math.max(0, h - 1), Math.max(0, Math.round(visTop - top)));
  const visW = Math.max(1, Math.min(w - srcX, Math.round(visRight - visLeft)));
  const visH = Math.max(1, Math.min(h - srcY, Math.round(visBottom - visTop)));
  const clipped = await sharp(buffer).extract({ left: srcX, top: srcY, width: visW, height: visH }).toBuffer();
  return { input: clipped, left: Math.round(visLeft), top: Math.round(visTop) };
}

// DESATIVADA (30/11/2026) — substituída pelo fundo "moldura de quadro"
// real (buildFrameBackground()) + sombra calibrada só atrás do header
// (headerShadow, dentro de buildInstagramImageBuffer) do template novo.
// Mantida intacta, não apagada, nenhum chamador real hoje.
async function buildFeedGradient() {
  const topPct = 74;
  return Buffer.from(`
    <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="${topPct}%" stop-color="#0a1830" stop-opacity="0"/>
          <stop offset="100%" stop-color="#0a1830" stop-opacity="0.5"/>
        </linearGradient>
      </defs>
      <rect width="${W}" height="${H}" fill="url(#fade)"/>
    </svg>`);
}

async function buildHeadlineLayers(title, { bold = false } = {}) {
  const box = bold ? HEADLINE_BOX_BOLD : HEADLINE_BOX;
  const normalized = String(title || "").replace(/\s+/g, " ").trim().toUpperCase();
  if (!normalized) return null;

  let selected = null;
  for (let fontSize = box.maxFontSize; fontSize >= box.minFontSize; fontSize -= 2) {
    const lines = wrapHeadline(normalized, fontSize, box.width, box.maxLines);
    const fits = lines.length <= box.maxLines && lines.every(line => estimateTextWidth(line, fontSize) <= box.width);
    if (fits) {
      selected = { fontSize, lines };
      break;
    }
  }

  if (!selected) {
    selected = {
      fontSize: box.minFontSize,
      lines: wrapHeadline(normalized, box.minFontSize, box.width, box.maxLines)
    };
  }

  const highlightWord = chooseHighlightWord(normalized);
  const highlightState = { used: false };
  const markup = selected.lines
    .map(line => renderLineMarkup(line, highlightWord, highlightState, true))
    .join("\n");
  const textOptions = text => ({
    text: `<span weight="${bold ? 900 : 800}">${text}</span>`,
    font: `Inter ${selected.fontSize}`,
    fontfile: HEADLINE_FONT_PATH,
    align: "center",
    rgba: true,
    dpi: 72,
    wrap: "none"
  });
  const foreground = await sharp({ text: textOptions(markup) }).png().toBuffer();
  const { width = box.width } = await sharp(foreground).metadata();
  const left = Math.max(0, Math.round((W - width) / 2));
  return [
    { input: foreground, top: box.y, left, blend: "over" }
  ];
}

// 15/12/2026 — Roberto, com prints reais: foto original mostra a ministra
// Carmen Lúcia bem enquadrada, bem no centro; a foto automática do Feed
// (sem nenhum crop manual — confirmado, layout:null no banco) cortou ela
// quase inteira pra fora, sobrando só cadeira e livros. Causa raiz real
// (não suposição — testado com a MESMA foto real que ele mostrou, via
// chamada de verdade na API do Gemini): sharp.strategy.attention (a
// heurística de saliência embutida no sharp, usada até aqui pra todo crop
// automático) não entende rosto — ela pondera contraste/saturação/bordas
// geométricas, e a cadeira amarela de couro + as lombadas coloridas dos
// livros pesam mais nessa conta do que o rosto dela, com tons suaves de
// pele/cabelo grisalho. Isso fica MUITO mais grave desde que a foto passou
// a ocupar 95% do quadro (09/12/2026) — uma foto de origem 16:9 landscape
// cortada pra caber num quadro quase quadrado/retrato do Feed já precisa
// descartar boa parte da largura; se a heurística escolhe o lado errado,
// o assunto da matéria some da imagem por completo.
// Fix: antes de cair na heurística cega, pergunta pro Gemini Vision (mesma
// chave/modelo já usados em todo o projeto, core/image_processor.js) ONDE
// está o rosto/assunto principal — com as dimensões reais da foto
// explícitas no prompt e pedindo pixel inteiro (não fração 0-1: testado
// ao vivo, o modelo é inconsistente nisso — ora devolve fração, ora pixel,
// às vezes os dois misturados no mesmo JSON; com a dimensão real dita no
// prompt e pixel pedido explicitamente, as respostas ficaram consistentes
// em 2 chamadas reais seguidas). Se achar, centra o recorte automático
// nesse ponto; se falhar/der timeout/vier algo que não faz sentido, cai de
// volta exatamente no sharp.strategy.attention de sempre — nunca quebra,
// só melhora o caso comum.
const supabasePhoto = createClient("https://yntwvfcxjardzafdqanj.supabase.co", process.env.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InludHd2ZmN4amFyZHphZmRxYW5qIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MDM1NTMwMywiZXhwIjoyMDk1OTMxMzAzfQ.BX1N_0wHoICwK5V8-96KXaMMbA8tQManVelxS1-pO40");
let _geminiKeysPhotoCache = null;
let _geminiKeysPhotoCacheTs = 0;
async function _getGeminiKeysPhoto() {
  const now = Date.now();
  if (_geminiKeysPhotoCache && now - _geminiKeysPhotoCacheTs < 300000) return _geminiKeysPhotoCache;
  try {
    const { data } = await supabasePhoto.from("config").select("key,value").in("key", ["GEMINI_API_KEY", "GEMINI_API_KEY_2"]);
    const keys = {};
    (data || []).forEach(r => { keys[r.key] = r.value; });
    const list = [keys.GEMINI_API_KEY, keys.GEMINI_API_KEY_2].filter(Boolean);
    if (list.length) { _geminiKeysPhotoCache = list; _geminiKeysPhotoCacheTs = now; return list; }
  } catch (_) {}
  return [];
}
// 22/12/2026 — BUG RAIZ REAL ENCONTRADO E CORRIGIDO (Roberto reclamava disso
// há muito tempo, confirmado com teste real contra a API do Gemini, não
// suposição): o Gemini (gemini-flash-lite-latest) NUNCA de fato recalcula
// coordenadas pra um sistema de pixel arbitrário que você descreve só em
// texto — ele sempre raciocina e responde na escala normalizada 0-1000 que
// é nativa/documentada do modelo (box_2d:[ymin,xmin,ymax,xmax]), e quando o
// prompt antigo pedia "pixels reais num sistema WxH", ele simplesmente
// devolvia os MESMOS números da escala 0-1000, só re-rotulados como se
// fossem pixel — nunca reescalou de verdade. Pra foto com W/H bem diferente
// de ~1000 (ex.: 1600x800, a mais comum do pipeline), isso produz uma caixa
// completamente deslocada: testado ao vivo, o prompt antigo devolveu
// x=441 pra uma foto real de 1600px de largura (Dilma Rousseff, rosto
// centrado em ~x:780-1080) — o MESMO número bruto que o formato nativo
// 0-1000 devolveu como xmin=442 (ou seja, 44,2% da largura, não o pixel
// 441 literal). O recorte saía todo deslocado pra esquerda, cortando o
// rosto de verdade. Fix: pedir SEMPRE no formato nativo normalizado
// 0-1000 (sem tentar convencer o modelo a pensar em pixel arbitrário) e
// fazer a conversão pra pixel real NÓS MESMOS, com o width/height que já
// temos de verdade — testado de novo com a mesma foto da Dilma e a
// conversão bateu certinho com o rosto real (confirmado visualmente).
async function findSubjectBoxGemini(buffer, width, height) {
  try {
    const keys = await _getGeminiKeysPhoto();
    if (!keys.length || !width || !height) return null;
    let mimeType = "image/jpeg";
    try {
      const meta = await sharp(buffer).metadata();
      if (meta.format) mimeType = `image/${meta.format === "jpg" ? "jpeg" : meta.format}`;
    } catch (_) {}
    const base64 = buffer.toString("base64");
    const prompt = `Find the main newsworthy subject's HEAD AND FACE (not the whole body — just head/face, a bit of neck is fine) in this photo. Output a bounding box as JSON: {"found":true,"box_2d":[ymin,xmin,ymax,xmax]} where each value is normalized to a 0-1000 scale relative to the image (0=top/left edge, 1000=bottom/right edge). If there is no clear single subject, respond {"found":false}. Respond ONLY with the JSON object, no markdown, no code fences, no explanation.`;
    const body = {
      contents: [{ role: "user", parts: [
        { text: prompt },
        { inline_data: { mime_type: mimeType, data: base64 } }
      ] }],
      generationConfig: { temperature: 0, maxOutputTokens: 300 }
    };
    for (const key of keys) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key=${key}`, {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });
        clearTimeout(timer);
        if (!res.ok) { if ([429, 503, 401, 403].includes(res.status)) continue; return null; }
        const d = await res.json();
        const text = d.candidates?.[0]?.content?.parts?.[0]?.text || "";
        // O modelo às vezes embrulha em ```json ... ``` mesmo pedindo pra não —
        // tira qualquer code fence antes de procurar o array/objeto real.
        const clean = text.replace(/```json|```/g, "").trim();
        const m = clean.match(/\{[\s\S]*\}/);
        if (!m) return null;
        const j = JSON.parse(m[0]);
        if (!j?.found || !Array.isArray(j.box_2d) || j.box_2d.length !== 4) return null;
        const [ymin, xmin, ymax, xmax] = j.box_2d.map(Number);
        if (![ymin, xmin, ymax, xmax].every(Number.isFinite)) return null;
        // Sanidade na própria escala normalizada (0-1000), antes de converter —
        // pega resposta degenerada/invertida sem depender do width/height real.
        if (xmin < 0 || ymin < 0 || xmax > 1000 || ymax > 1000 || xmax <= xmin || ymax <= ymin) return null;
        const x = Math.round((xmin / 1000) * width);
        const y = Math.round((ymin / 1000) * height);
        const w = Math.round(((xmax - xmin) / 1000) * width);
        const h = Math.round(((ymax - ymin) / 1000) * height);
        if (w <= 0 || h <= 0) return null;
        return { x: Math.max(0, x), y: Math.max(0, y), w, h };
      } catch (_) { continue; }
    }
    return null;
  } catch (_) {
    return null;
  }
}
// Rect (em pixel, espaço da foto já rotacionada) que mantém o sujeito
// inteiro dentro de um recorte com a proporção alvo, centrado nele —
// nunca distorce (sempre usa a mesma proporção width/height pedida).
function _computeSubjectCropRect(w, h, width, height, box) {
  const targetAspect = width / height;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  let cw, ch;
  if (w / h > targetAspect) { ch = h; cw = Math.round(h * targetAspect); }
  else { cw = w; ch = Math.round(w / targetAspect); }
  cw = Math.max(1, Math.min(cw, w));
  ch = Math.max(1, Math.min(ch, h));
  let left = Math.round(cx - cw / 2);
  let top = Math.round(cy - ch / 2);
  left = Math.max(0, Math.min(w - cw, left));
  top = Math.max(0, Math.min(h - ch, top));
  return { left, top, width: cw, height: ch };
}

// 01/12/2026 — Roberto: "faço recorte, reseto o original, mudo a legenda,
// faço o que eu quiser" — editor manual de recorte do Feed, mesmo
// vocabulário de fração (0 a 0.6 por lado) já usado pelo editor de Reels
// (reelLayoutAuto/_reelsSanitizarLayout em api/manage.js), aplicado à foto
// ANTES do cover-resize automático. Sem crop (null/undefined/tudo zero) =
// agora tenta achar o sujeito de verdade antes de qualquer coisa (ver
// findSubjectBoxGemini acima, 15/12/2026); só cai na heurística cega
// (cover + attention) se isso falhar. Orientação (.rotate()) é resolvida
// primeiro, pra as frações do crop valerem sobre a imagem já na orientação
// visual real.
async function buildCroppedPhoto(source, width, height, crop) {
  const temCrop = crop && (crop.l || crop.t || crop.r || crop.b);
  const { data: rotated, info } = await sharp(source).rotate().toBuffer({ resolveWithObject: true });
  let pipeline = sharp(rotated);
  let usouSujeito = false;
  // 21/12/2026 — bug real confirmado (coluna da Aline/Lula): um crop manual
  // que inclui o sujeito certo podia sair sem ele mesmo assim, porque o
  // .resize(cover,"centre") logo abaixo faz um SEGUNDO corte automático
  // sempre centralizado quando o aspect do recorte manual não bate com o
  // aspect do quadro final (880x1158) — se o sujeito estava perto da borda
  // do recorte manual (não no centro dele), esse 2º corte cega o esquece.
  // Fix: só forçar "centre" quando o recorte manual já bate (quase) certo
  // com o aspect do alvo — nesse caso não sobra nada pra cortar de novo, e
  // "centre" é só formalidade. Quando sobra corte de verdade, usar
  // sharp.strategy.attention (detecção de rosto/sujeito saliente) em vez de
  // "centre" cego — mesma heurística já usada no caminho sem crop manual.
  let cropAspectOk = true;
  if (temCrop) {
    const w = info.width || 1;
    const h = info.height || 1;
    const left = Math.min(w - 1, Math.round(w * (crop.l || 0)));
    const top = Math.min(h - 1, Math.round(h * (crop.t || 0)));
    const cw = Math.max(1, w - left - Math.round(w * (crop.r || 0)));
    const ch = Math.max(1, h - top - Math.round(h * (crop.b || 0)));
    pipeline = pipeline.extract({ left, top, width: cw, height: ch });
    const aspectCrop = cw / ch;
    const aspectAlvo = width / (height || 1);
    cropAspectOk = Math.abs(aspectCrop - aspectAlvo) / aspectAlvo <= 0.08;
  } else {
    const box = await findSubjectBoxGemini(rotated, info.width || 0, info.height || 0);
    if (box) {
      const rect = _computeSubjectCropRect(info.width || 1, info.height || 1, width, height, box);
      pipeline = pipeline.extract(rect);
      usouSujeito = true;
    }
  }
  // 09/12/2026 — Roberto, após o fix da moldura (foto a 95% do quadro):
  // "Não é só isso. Está ruim de definição!!!!". Causa real: a foto agora
  // ocupa uma área bem maior que antes (FRAME_CONTENT_INSET 108→65px),
  // então qualquer foto de origem com resolução modesta precisa ser
  // ampliada mais que antes pra cobrir o quadro — e o resize sozinho
  // (mesmo com o kernel lanczos3 padrão do sharp, que já é o melhor pra
  // upscale) sempre amolece um pouco a imagem numa ampliação. Os Reels já
  // tratam exatamente esse mesmo problema há tempos (ver NITIDEZ/unsharp
  // em scripts/render-instagram-reel.mjs, ffmpeg unsharp depois do scale
  // lanczos) — aqui é o equivalente em sharp: unsharp mask leve logo após
  // o resize, nunca antes (nitidez em cima de pixel já esticado, não do
  // original, senão reforça ruído da imagem pequena em vez da definição
  // real).
  const posicaoFinal = (usouSujeito || (temCrop && cropAspectOk)) ? "centre" : sharp.strategy.attention;
  return pipeline
    .resize(width, height, { fit: "cover", position: posicaoFinal })
    .sharpen({ sigma: 1.1, m1: 0.5, m2: 1.4 })
    .png()
    .toBuffer();
}

async function downloadImage(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    let referer;
    try { referer = new URL(url).origin + "/"; } catch (_) {}
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "image/avif,image/webp,image/jpeg,image/png,image/*",
        ...(referer ? { "Referer": referer } : {})
      }
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`download_image_http_${res.status}`);
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("image")) throw new Error("download_not_image");
    return Buffer.from(await res.arrayBuffer());
  } catch (e) {
    clearTimeout(timer);
    throw e;
  }
}

// ══════════════════════════════════════════════════════════════════════
// RETRATO CIRCULAR + NOME/CARGO DO COLUNISTA — 15/12/2026, medido por
// pixel em 13 PNGs reais do Canva (Roberto): badge "COLUNISTA" a ~73,3% da
// altura do quadro de foto, círculo (anel dourado) centrado a ~84,3%,
// diâmetro ~12,3% da largura, nome+cargo logo abaixo. Institucional (sem
// colunista) nunca chama isto — zero diferença pra esse caso.
const SIGNATURE_BADGE_TOP_FRAC = 0.733;
const SIGNATURE_CIRCLE_CENTER_FRAC = 0.843;
const SIGNATURE_CIRCLE_DIAM_FRAC = 0.123;
async function buildColunistaSignatureLayers(colunista) {
  if (!colunista?.fotoUrl || !colunista?.nome) return { layers: [], shadowTop: null };
  const centerX = PHOTO_LEFT + Math.round(PHOTO_WIDTH / 2);
  const diam = Math.round(PHOTO_WIDTH * SIGNATURE_CIRCLE_DIAM_FRAC);
  const radius = Math.round(diam / 2);
  const circleCenterY = PHOTO_TOP + Math.round(PHOTO_HEIGHT_FRAMED * SIGNATURE_CIRCLE_CENTER_FRAC);
  const badgeTop = PHOTO_TOP + Math.round(PHOTO_HEIGHT_FRAMED * SIGNATURE_BADGE_TOP_FRAC);

  // badge "COLUNISTA" — retângulo fino com borda branca, mesmo estilo medido
  const badgeText = await sharp({
    text: { text: `<span foreground="#ffffff" weight="700">COLUNISTA</span>`, font: `Inter ${px(17)}`, fontfile: HEADLINE_FONT_PATH, align: "center", rgba: true, dpi: 72, wrap: "none" }
  }).png().toBuffer();
  const badgeTextMeta = await sharp(badgeText).metadata();
  const padX = px(16), padY = px(10);
  const badgeW = (badgeTextMeta.width || 0) + padX * 2;
  const badgeH = (badgeTextMeta.height || 0) + padY * 2;
  const badgeBox = await sharp(Buffer.from(
    `<svg width="${badgeW}" height="${badgeH}" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="1" y="1" width="${badgeW - 2}" height="${badgeH - 2}" fill="none" stroke="#ffffff" stroke-width="${px(1.5)}"/></svg>`
  )).png().toBuffer();
  const badgeLeft = centerX - Math.round(badgeW / 2);

  // retrato circular com anel dourado fino, igual moldura externa
  let circleLayer = null;
  try {
    const authorPhoto = await downloadImage(colunista.fotoUrl);
    const circleMask = Buffer.from(`<svg width="${diam}" height="${diam}"><circle cx="${radius}" cy="${radius}" r="${radius}" fill="#fff"/></svg>`);
    const circlePhoto = await sharp(authorPhoto).rotate().resize(diam, diam, { fit: "cover" })
      .composite([{ input: circleMask, blend: "dest-in" }]).png().toBuffer();
    const ringW = px(3);
    const ring = Buffer.from(`<svg width="${diam + ringW * 2}" height="${diam + ringW * 2}"><circle cx="${radius + ringW}" cy="${radius + ringW}" r="${radius + ringW / 2}" fill="none" stroke="${FRAME_BORDA_COR}" stroke-width="${ringW}"/></svg>`);
    circleLayer = [
      { input: ring, left: centerX - radius - ringW, top: circleCenterY - radius - ringW },
      { input: circlePhoto, left: centerX - radius, top: circleCenterY - radius }
    ];
  } catch (_) {
    // sem foto acessível — segue só com badge+nome, nunca quebra a arte inteira
  }

  // nome + cargo numa única linha centrada ("Nome, cargo"), igual Canva
  const assinaturaMarkup = colunista.cargo
    ? `<span foreground="#ffffff" weight="700">${escapeXml(colunista.nome)}</span><span foreground="#ffffff" weight="500">, ${escapeXml(colunista.cargo)}</span>`
    : `<span foreground="#ffffff" weight="700">${escapeXml(colunista.nome)}</span>`;
  const nomeBuf = await sharp({
    text: { text: assinaturaMarkup, font: `Inter ${px(20)}`, fontfile: HEADLINE_FONT_PATH, align: "center", rgba: true, dpi: 72, wrap: "none" }
  }).png().toBuffer();
  const nomeMeta = await sharp(nomeBuf).metadata();
  const nomeTop = circleCenterY + radius + px(28);

  const layers = [
    { input: badgeBox, left: badgeLeft, top: badgeTop },
    { input: badgeText, left: centerX - Math.round((badgeTextMeta.width || 0) / 2), top: badgeTop + padY },
    ...(circleLayer || []),
    { input: nomeBuf, left: centerX - Math.round((nomeMeta.width || 0) / 2), top: nomeTop }
  ];
  return { layers, shadowTop: badgeTop - px(90) };
}

export async function buildInstagramImageBuffer(sourceUrl, { title, bold, tags, crop, layout, headline, bordaCor, colunista } = {}) {
  const source = await downloadImage(sourceUrl);

  if (bold) {
    // Caminho da capa de Reel (HEADLINE_BOX_BOLD) — sem chamador real
    // hoje (confirmado via busca em todo o repo), mantido exatamente como
    // era antes de 17/11/2026. Fora do escopo do pedido do Roberto, que
    // falou especificamente de "posts do feed" — nunca mencionou a capa
    // do Reel.
    const photo = await sharp(source)
      .rotate()
      .resize(W, PHOTO_HEIGHT, { fit: "cover", position: sharp.strategy.attention })
      .png()
      .toBuffer();
    const base = await sharp({
      create: { width: W, height: H, channels: 3, background: "#000000" }
    })
      .composite([{ input: photo, top: 0, left: 0 }])
      .png()
      .toBuffer();
    const overlay = await sharp(readFileSync(OVERLAY_PATH))
      .resize(W, H, { fit: "fill" })
      .png()
      .toBuffer();
    const layers = [{ input: overlay, top: 0, left: 0 }];
    const headlineLayers = await buildHeadlineLayers(title, { bold: true });
    if (headlineLayers) layers.push(...headlineLayers);
    return sharp(base)
      .composite(layers)
      .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
      .toBuffer();
  }

  // 30/11/2026 — Roberto: "precisa sim ver e rever tudo... isso deve ser
  // aplicado para REELS e FEED. Ou seja, TUDO - A unica diferenca e que nos
  // posts de FEED, nao teremos os dados e informacoes do ovc no rodape.
  // somente no topo - mas seguirá o modelo dos reels, com moldura e a
  // porra toda." + "o video nao esta ocupando todo o espaco da moldura" +
  // "os logos do OVC maiores que anteriormente" — mesmo template dos
  // Reels (ver scripts/render-instagram-reel.mjs): fundo "moldura de
  // quadro" (gradiente metálico real) cobrindo toda a imagem, moldura
  // dourada numa margem fixa, passe-partout até a foto REAL (que não
  // ocupa mais o quadro inteiro), header maior sobreposto na foto, sombra
  // leve só atrás do header (a foto não tem rodapé, então não precisa de
  // sombra na base), manchete na mesma posição relativa dos Reels.
  // 01/12/2026 — `layout.rect` (editor de posição/tamanho livre, paridade
  // com o rect:{x,y,w,h} dos Reels) tem prioridade; `crop` solto continua
  // funcionando pra templates antigos (salvos antes do editor completo
  // existir) e pra o recorte dentro da janela quando não há reposição.
  const frameRect = resolveFeedPhotoRect(layout?.rect);
  const effectiveCrop = layout?.crop || crop || null;
  const photo = await buildCroppedPhoto(source, frameRect.width, frameRect.height, effectiveCrop);
  // Recorta só o ÍCONE do asset (sem o wordmark gravado nele — ver bug
  // documentado acima) e escala pelo tamanho real do ícone, igual o Reel
  // (ver TOP_BRAND_ICON_TOP/HEIGHT acima).
  const topBrand = await sharp(readFileSync(TOP_BRAND_PATH))
    .extract({ left: 0, top: 0, width: TOP_BRAND_NATIVE_W, height: TOP_BRAND_ICON_CROP_HEIGHT_IN_ASSET })
    .resize({ height: TOP_BRAND_ICON_HEIGHT })
    .png()
    .toBuffer();
  const topBrandMeta = await sharp(topBrand).metadata();
  const topBrandW = topBrandMeta.width || 0;
  const topBrandScale = TOP_BRAND_ICON_HEIGHT / TOP_BRAND_ICON_HEIGHT_IN_ASSET;
  const topBrandLeft = Math.round(PHOTO_LEFT + (PHOTO_WIDTH - topBrandW) / 2);
  const topBrandTop = Math.round(TOP_BRAND_ICON_TOP - TOP_BRAND_ICON_TOP_IN_ASSET * topBrandScale);
  // Wordmark "O VALOR CAPITAL" ao vivo (Pango), não mais gravado no asset —
  // fontSize calibrado como fração do ícone JÁ escalado (TOP_BRAND_ICON_HEIGHT
  // já está em pixels reais do Feed, então multiplicar pela razão pura dá o
  // fontSize certo direto, sem precisar escalar de novo por px()).
  const wordmarkFontSize = Math.max(1, Math.round(TOP_BRAND_ICON_HEIGHT * WORDMARK_FONT_SIZE_FRAC_OF_ICON_HEIGHT));
  const wordmarkBuf = await sharp({
    text: {
      text: `<span foreground="#ffffff" weight="800">${escapeXml("O VALOR CAPITAL")}</span>`,
      font: `Inter ${wordmarkFontSize}`,
      fontfile: HEADLINE_FONT_PATH,
      align: "center", rgba: true, dpi: 72, wrap: "none"
    }
  }).png().toBuffer();
  const wordmarkMeta = await sharp(wordmarkBuf).metadata();
  const wordmarkLeft = Math.round(PHOTO_LEFT + (PHOTO_WIDTH - (wordmarkMeta.width || 0)) / 2);
  // Gap ícone->wordmark como fração do ícone, mesma proporção do Reel (28/145).
  const wordmarkGap = Math.round(TOP_BRAND_ICON_HEIGHT * (28 / 145));
  const wordmarkTop = topBrandTop + topBrandMeta.height + wordmarkGap;
  const badgeTop = wordmarkTop + (wordmarkMeta.height || 0) + px(50); // folga clara, "distante do logo" (Roberto)

  // 01/12/2026 — sem `headline` (caso de sempre) continua indo pra
  // buildMolduraHeadlineLayers() automática, intocada; headline
  // customizado (editor, paridade com Reels) vai pro builder novo.
  const [frameBg, frameBorder, headlineLayers, badgeLayers, signature] = await Promise.all([
    buildFrameBackground(),
    buildFrameBorderLayer(bordaCor),
    headline ? buildFeedHeadlineLayer(title, headline) : buildMolduraHeadlineLayers(title, colunista?.fotoUrl ? (PHOTO_TOP + Math.round(PHOTO_HEIGHT_FRAMED * SIGNATURE_BADGE_TOP_FRAC) - px(28)) : null),
    buildCategoryBadgeLayers(tags, badgeTop),
    buildColunistaSignatureLayers(colunista)
  ]);
  // Sombra leve só atrás do header (foto sem rodapé — nada pra escurecer
  // na base), mesmo espírito da sombra dos Reels, calibrada pro bloco
  // real do header (ícone+wordmark, agora os dois reais, não mais a altura
  // fixa do asset inteiro) deste template.
  const headerShadowH = Math.min(PHOTO_HEIGHT_FRAMED, (wordmarkTop - PHOTO_TOP) + (wordmarkMeta.height || 0) + px(70));
  const headerShadow = await sharp(Buffer.from(`
    <svg width="${PHOTO_WIDTH}" height="${headerShadowH}" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#000000" stop-opacity="0.36"/>
        <stop offset="75%" stop-color="#000000" stop-opacity="0.10"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
      </linearGradient></defs>
      <rect width="${PHOTO_WIDTH}" height="${headerShadowH}" fill="url(#g)"/>
    </svg>`)).png().toBuffer();

  // Sombra inferior — só quando há colunista (retrato+nome precisam de
  // contraste sobre a foto), mesma lógica do headerShadow, invertida.
  let bottomShadowLayer = null;
  if (signature.shadowTop != null) {
    const bottomShadowH = PHOTO_TOP + PHOTO_HEIGHT_FRAMED - signature.shadowTop;
    const bottomShadow = await sharp(Buffer.from(`
      <svg width="${PHOTO_WIDTH}" height="${bottomShadowH}" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#000000" stop-opacity="0"/>
          <stop offset="35%" stop-color="#000000" stop-opacity="0.25"/>
          <stop offset="100%" stop-color="#000000" stop-opacity="0.62"/>
        </linearGradient></defs>
        <rect width="${PHOTO_WIDTH}" height="${bottomShadowH}" fill="url(#g)"/>
      </svg>`)).png().toBuffer();
    bottomShadowLayer = { input: bottomShadow, left: PHOTO_LEFT, top: signature.shadowTop };
  }

  const photoLayer = await clipLayerToCanvas(photo, frameRect.left, frameRect.top, W, H);
  return sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } })
    .composite([
      { input: frameBg, left: 0, top: 0 },
      photoLayer,
      { input: headerShadow, left: PHOTO_LEFT, top: PHOTO_TOP },
      ...(bottomShadowLayer ? [bottomShadowLayer] : []),
      { input: topBrand, top: topBrandTop, left: topBrandLeft },
      { input: wordmarkBuf, top: wordmarkTop, left: wordmarkLeft },
      ...badgeLayers,
      ...headlineLayers,
      ...signature.layers,
      { input: frameBorder, left: 0, top: 0 }
    ])
    .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

export async function prepareInstagramImage({ sourceUrl, postId, supabase, title, bold, tags, crop, layout, headline, bordaCor, colunista }) {
  if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) throw new Error("instagram_source_image_invalid");
  if (!postId) throw new Error("instagram_post_id_missing");

  const buffer = await buildInstagramImageBuffer(sourceUrl, { title, bold, tags, crop, layout, headline, bordaCor, colunista });
  // inclui a categoria resolvida da flag, o recorte/posição manual, a
  // manchete customizada e a cor da borda (se houver) no hash — se o post
  // trocar de categoria, ou Roberto ajustar/resetar qualquer um desses,
  // depois de já ter gerado uma imagem, o cache não fica preso na versão
  // antiga.
  const hash = crypto.createHash("sha1")
    .update([
      HEADLINE_VERSION, bold ? "bold" : "normal", sourceUrl, title || "",
      resolveBadgeCategory(tags) || "",
      JSON.stringify(crop || null),
      JSON.stringify(layout || null),
      JSON.stringify(headline || null),
      bordaCor || "",
      colunista?.nome || "", colunista?.fotoUrl || ""
    ].join("\n"))
    .digest("hex")
    .slice(0, 10);
  const path = `${PREFIX}/${postId}-${hash}.jpg`;

  const { error } = await supabase.storage.from(BUCKET).upload(path, buffer, {
    contentType: "image/jpeg",
    cacheControl: "31536000",
    upsert: true
  });
  if (error) throw new Error("instagram_image_upload_failed: " + error.message);

  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  const url = data?.publicUrl;
  if (!url) throw new Error("instagram_image_public_url_missing");
  return { url, path, version: HEADLINE_VERSION };
}

// ══════════════════════════════════════════════════════════════════════
// CARTÃO IRÔNICO DO INSTAGRAM — 30/10/2026, pedido explícito de Roberto:
// "quero que voce construa esse mecanismo e coloque no admin pra eu
// testar. vou escrever conteudos la e publicar no instagram sem
// automacao de gerar conteudo, eu mesmo vou adicionar, textos, legendas,
// e o texto dos cards" — fundo escuro + texto, SEM foto. Automação de
// feed gerava ~200 views/post; 3 posts manuais dele (fundo sólido + logo
// + chamada irônica multi-parágrafo, sem foto) passaram de 2 mil views
// cada. Reusa o MESMO overlay (logo+rodapé já embutidos) por cima de um
// fundo sólido escuro em vez de foto real — zero asset novo.
// ══════════════════════════════════════════════════════════════════════
const CARD_BG = { r: 11, g: 18, b: 32 }; // navy bem escuro, mesma família do logo
// top: margem real abaixo do wordmark "O VALOR CAPITAL" do overlay.
// bottom: medido o overlay de verdade (perfil de alpha por linha) — o
// bloco de assinatura do rodapé ("O VALOR CAPITAL / @ovalorcapital/...")
// começa em y≈1188 de 1350 (88%) na resolução nativa do overlay
// (1080x1350). bottom=1100 deixa ~88px de folga real acima dele. NUNCA
// usar um valor de referência acima de 1350 aqui — o overlay nativo só
// tem essa altura, e px() escala por W/1080, então qualquer valor de
// referência > 1350 já ultrapassa a própria altura do canvas (H=1800) e
// invade o rodapé (bug real encontrado e corrigido em 28/10/2026).
const CARD_BOX = {
  top: px(360),
  bottom: px(1100),
  width: px(900),
  maxFontSize: px(36),
  minFontSize: px(22),
  lineHeight: 1.4,
  paragraphGap: 0.9 // em múltiplos da altura de linha
};

// mesma lógica de wrapHeadline() acima, mas preserva o índice global da
// palavra (pra casar com o mapa de cores de destaque DEPOIS da quebra de
// linha — sem isso, uma frase destacada podia ficar cortada ao meio numa
// quebra de linha).
function wrapParagraphIndexed(words, startIndex, fontSize, maxWidth) {
  const lines = [];
  let current = [];
  let currentText = "";
  words.forEach((word, i) => {
    const candidate = currentText ? `${currentText} ${word}` : word;
    if (!currentText || estimateTextWidth(candidate, fontSize) <= maxWidth) {
      currentText = candidate;
      current.push({ word, idx: startIndex + i });
      return;
    }
    lines.push(current);
    currentText = word;
    current = [{ word, idx: startIndex + i }];
  });
  if (current.length) lines.push(current);
  return lines;
}

// Roberto: "eu quero poder escolher quais palavras exatamente ficam em
// outras cores e quais cores". highlights aceita {phrase, color} (cor
// própria por frase) além do formato antigo (string solta = usa
// HIGHLIGHT_COLOR, retrocompat). Retorna Map<índice da palavra, cor hex>.
function markHighlightColors(words, highlights) {
  const normWords = words.map(normalizeWord);
  const colorByIndex = new Map();
  for (const item of highlights || []) {
    const phrase = typeof item === "string" ? item : item?.phrase;
    const color = (typeof item === "object" && item?.color) ? item.color : HIGHLIGHT_COLOR;
    const phraseWords = String(phrase || "").trim().split(/\s+/).map(normalizeWord).filter(Boolean);
    if (!phraseWords.length) continue;
    for (let i = 0; i <= normWords.length - phraseWords.length; i++) {
      let match = true;
      for (let j = 0; j < phraseWords.length; j++) {
        if (normWords[i + j] !== phraseWords[j]) { match = false; break; }
      }
      if (match) {
        for (let j = 0; j < phraseWords.length; j++) colorByIndex.set(i + j, color);
        break;
      }
    }
  }
  return colorByIndex;
}

// 30/10/2026 — editor manual no admin (posição, largura, tamanho de
// fonte, cor). layout (opcional) sobrescreve qualquer campo de CARD_BOX
// — null/ausente = comportamento automático de sempre. fontSize fixo
// desliga o auto-fit (Roberto escolheu o tamanho, não tenta mais
// encolher sozinho). Mesmo com tamanho fixo ou no mínimo automático,
// nunca deixa o texto avançar na borda de baixo (rede de segurança:
// corta linha por linha de trás pra frente até caber).
async function buildCardBodyLayers(paragraphs, highlights, layout) {
  const box = { ...CARD_BOX, ...(layout || {}) };
  const list = (paragraphs || []).map(p => String(p || "").replace(/\s+/g, " ").trim().toUpperCase()).filter(Boolean);
  if (!list.length) return null;

  const textColor = layout?.textColor || "#ffffff";
  const maxHeight = box.bottom - box.top;

  const medir = (fontSize) => {
    const lineHeightPx = Math.round(fontSize * box.lineHeight);
    const gapPx = Math.round(lineHeightPx * box.paragraphGap);
    let totalHeight = 0;
    const paraLines = [];
    let globalWordIdx = 0;
    for (const para of list) {
      const words = para.split(/\s+/).filter(Boolean);
      const lines = wrapParagraphIndexed(words, globalWordIdx, fontSize, box.width);
      globalWordIdx += words.length;
      paraLines.push(lines);
      totalHeight += lines.length * lineHeightPx;
    }
    totalHeight += gapPx * Math.max(0, list.length - 1);
    return { fontSize, lineHeightPx, gapPx, paraLines, totalHeight };
  };

  let chosen;
  if (layout?.fontSize) {
    // tamanho fixo escolhido manualmente — nunca encolhe sozinho.
    chosen = medir(layout.fontSize);
  } else {
    chosen = medir(box.maxFontSize);
    for (let fontSize = box.maxFontSize - 2; fontSize >= box.minFontSize; fontSize -= 2) {
      const tentativa = medir(fontSize);
      chosen = tentativa;
      if (tentativa.totalHeight <= maxHeight) break;
    }
  }

  // Rede de segurança: mesmo no tamanho mínimo (ou no tamanho fixo que
  // Roberto escolheu), se ainda estourar a borda de baixo, corta linhas
  // de trás pra frente até caber — "nao avancar nas bordas" nunca falha.
  while (chosen.totalHeight > maxHeight && chosen.paraLines.some(p => p.length)) {
    let removido = false;
    for (let p = chosen.paraLines.length - 1; p >= 0 && !removido; p--) {
      if (chosen.paraLines[p].length > 1) {
        chosen.paraLines[p] = chosen.paraLines[p].slice(0, -1);
        chosen.totalHeight -= chosen.lineHeightPx;
        removido = true;
      } else if (chosen.paraLines[p].length === 1 && chosen.paraLines.filter(x => x.length).length > 1) {
        chosen.paraLines[p] = [];
        chosen.totalHeight -= chosen.lineHeightPx;
        if (p < chosen.paraLines.length - 1) chosen.totalHeight -= chosen.gapPx;
        removido = true;
      }
    }
    if (!removido) break; // sobrou só 1 linha de 1 parágrafo — não dá mais pra cortar
  }

  // palavras de TODOS os parágrafos numa lista só, pra casar índice global
  const allWords = list.flatMap(p => p.split(/\s+/).filter(Boolean));
  const colorByIndex = markHighlightColors(allWords, highlights);

  const markupLines = [];
  chosen.paraLines.forEach((lines, pIdx) => {
    if (!lines.length) return;
    lines.forEach(lineWords => {
      const markup = lineWords.map(({ word, idx }) => {
        const color = colorByIndex.get(idx) || textColor;
        return `<span foreground="${color}">${escapeXml(word)}</span>`;
      }).join(" ");
      markupLines.push(markup);
    });
    if (pIdx < chosen.paraLines.length - 1 && chosen.paraLines.slice(pIdx + 1).some(p => p.length)) markupLines.push("");
  });
  if (!markupLines.length) return null;

  const textOptions = {
    text: `<span weight="700">${markupLines.join("\n")}</span>`,
    font: `Inter ${chosen.fontSize}`,
    fontfile: HEADLINE_FONT_PATH,
    align: "left",
    rgba: true,
    dpi: 72,
    wrap: "none",
    spacing: Math.round(chosen.lineHeightPx - chosen.fontSize)
  };
  const foreground = await sharp({ text: textOptions }).png().toBuffer();
  const left = Math.max(0, Math.round((W - box.width) / 2));
  return [{ input: foreground, top: box.top, left, blend: "over" }];
}

// cartão irônico (sem foto, por padrão). Mesmo overlay (logo+rodapé já
// embutidos, transparente em cima); fundo sólido escuro OU, se Roberto
// escolher ("colocar imagens, se eu quiser"), uma foto real (mesmo
// tratamento de download/recorte do template com foto normal).
export async function buildInstagramIronicCardBuffer({ paragraphs, highlights, layout, backgroundImageUrl } = {}) {
  let backgroundLayer;
  if (backgroundImageUrl) {
    const source = await downloadImage(backgroundImageUrl);
    backgroundLayer = await sharp(source)
      .rotate()
      .resize(W, PHOTO_HEIGHT, { fit: "cover", position: sharp.strategy.attention })
      .png()
      .toBuffer();
  } else {
    backgroundLayer = await sharp({
      create: { width: W, height: PHOTO_HEIGHT, channels: 3, background: CARD_BG }
    }).png().toBuffer();
  }
  const base = await sharp({
    create: { width: W, height: H, channels: 3, background: "#000000" }
  })
    .composite([{ input: backgroundLayer, top: 0, left: 0 }])
    .png()
    .toBuffer();
  const overlay = await sharp(readFileSync(OVERLAY_PATH))
    .resize(W, H, { fit: "fill" })
    .png()
    .toBuffer();

  const layers = [{ input: overlay, top: 0, left: 0 }];
  const bodyLayers = await buildCardBodyLayers(paragraphs, highlights, layout);
  if (bodyLayers) layers.push(...bodyLayers);

  return sharp(base)
    .composite(layers)
    .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

export async function prepareInstagramIronicCard({ postId, supabase, paragraphs, highlights, layout, backgroundImageUrl }) {
  if (!postId) throw new Error("instagram_post_id_missing");
  if (!Array.isArray(paragraphs) || !paragraphs.length) throw new Error("instagram_card_paragraphs_missing");

  const buffer = await buildInstagramIronicCardBuffer({ paragraphs, highlights, layout, backgroundImageUrl });
  const hlKey = (highlights || []).map(h => typeof h === "string" ? h : `${h?.phrase || ""}:${h?.color || ""}`).join("|");
  const hash = crypto.createHash("sha1")
    .update(["ironic-card-v2", paragraphs.join("\n"), hlKey, JSON.stringify(layout || {}), backgroundImageUrl || ""].join("\n"))
    .digest("hex")
    .slice(0, 10);
  const path = `${PREFIX}/${postId}-ironic-${hash}.jpg`;

  const { error } = await supabase.storage.from(BUCKET).upload(path, buffer, {
    contentType: "image/jpeg",
    cacheControl: "31536000",
    upsert: true
  });
  if (error) throw new Error("instagram_ironic_card_upload_failed: " + error.message);

  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  const url = data?.publicUrl;
  if (!url) throw new Error("instagram_ironic_card_public_url_missing");
  return { url, path, version: "ironic-card-v2" };
}
