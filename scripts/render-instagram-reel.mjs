import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import sharp from "sharp";
import { art, canvaLayout, canvaTitle } from "./reel-canva.mjs";

const WIDTH = 1080;
const HEIGHT = 1920;
const END_SCAN_SECONDS = 8;
const END_SCAN_FPS = 4;
const END_SCAN_WIDTH = 96;
const END_SCAN_HEIGHT = 170;
// 20/09/2026 — causa raiz real confirmada via teste de produção: o Graph
// API do Instagram só aceita Reels de até 90s (o app nativo aceita mais,
// a API não — https://developers.facebook.com/docs/instagram-platform/
// content-publishing/resumable-uploads/). Sem esse teto, um vídeo-fonte
// mais longo (ex: 9min, caso real testado) renderizava inteiro — 11min
// de ffmpeg — e só falhava no upload final pra Meta com HTTP 400,
// desperdiçando o ciclo inteiro do job (20min de timeout). 2s de margem
// de segurança sobre o teto documentado de 90s.
const REELS_MAX_DURATION_SECONDS = 88;
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

function cleanText(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeXml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// 25/09/2026 — Roberto: "tem duas frases indo em todos eles no template e
// elas param com '...' isso nao faz o menor sentido... a chamada deve
// seguir o padrao das materias, o sistema deve criar uma chamada real,
// chamativa, que chame atencao, mas que seja real a manchete original que
// raspamos em fontes branca e uma ou duas palavras de outra cor. igual aos
// posts do feed". Causa raiz real: título E corpo eram truncados de forma
// INDEPENDENTE (excerpt() por caractere + wrapText() por contagem de
// linha) — mesmo sendo texto real (job.title/job.body vêm do título/corpo
// real da matéria, api/manage.js ~linha 1625), praticamente todo reel
// acabava com os DOIS blocos terminando em "...", o que lia como template
// fixo. Fix: um ÚNICO bloco — a manchete real, sem resumo separado —
// quebra de linha por LARGURA estimada (só trunca de verdade como último
// recurso, nunca por contagem fixa de caracteres) + 1 palavra de destaque
// em cor diferente sobre fundo branco, mesma lógica de
// core/instagram_image.js (chooseHighlightWord/IMPACT_WORDS/STOPWORDS) —
// duplicada aqui de propósito: script standalone do GitHub Actions, sem
// import de core/ pra não acoplar os dois pipelines de render (mesmo
// padrão de duplicação deliberada já usado em core/brasilonMirror.js).
const HIGHLIGHT_COLOR = "#f28c22"; // 15/12/2026 — revertido: essa constante só é usada pra Brasil ON (model=null) e pro headline MANUAL do OVC — o automático do OVC usa reel-canva.mjs ("#ff0000", já correto), arquivo não tocado.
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

function normalizeWord(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/[^A-Z0-9]/gi, "")
    .toUpperCase();
}

function chooseHighlightWord(title) {
  const words = String(title || "").match(/[\p{L}\p{N}]+/gu) || [];
  let best = null;
  words.forEach((word, index) => {
    const normalized = normalizeWord(word);
    if (!normalized || STOPWORDS.has(normalized) || normalized.length < 4) return;
    const score = (IMPACT_WORDS.get(normalized) || 0) + Math.min(normalized.length, 14) - index * 0.35;
    if (!best || score > best.score) best = { normalized, score };
  });
  return best?.normalized || null;
}

// 25/09/2026 — Roberto: "TODA A FORMATACAO DE FONTES, CORES, PADRAO DE
// ESCRITA TEM QUE SER FIEL E IDENTICO... OS REELS DEVEM RESPEITAR O QUE
// EXISTE DE PADRAO NAS CHAMADAS DOS POSTS DE FEED". Bug real confirmado
// antes desta troca: a versão anterior montava a manchete em SVG com cada
// palavra e cada ESPAÇO num <tspan> separado — o librsvg (sharp) descarta
// o <tspan> que só tem espaço, então TODA manchete saía com as palavras
// coladas ("POLÍCIAPRENDESUSPEITO..."). Agora a manchete é renderizada
// EXATAMENTE como core/instagram_image.js (buildHeadlineLayers) faz no
// feed: Pango markup do sharp, fonte Inter empacotada no repo (peso 800),
// centralizada, mesma largura/tamanhos/nº de linhas (na escala de 1080px
// de largura, que é a largura do Reel), mesma cor de destaque. Funções
// duplicadas de propósito (script standalone do GitHub Actions, sem import
// de core/). Se o feed mudar, atualizar aqui junto.
const HEADLINE_FONT_PATH = resolve(root, "public", "assets", "fonts", "Inter-Variable.ttf");
// 10/11/2026 — Roberto: "o editor de manchete já existe, mas é limitado...
// quero fontes, tipologias, fundos, molduras, quero que seja um editor
// completo". Catálogo de fontes extra (Google Fonts, SIL OFL — ver
// public/assets/fonts/LICENCA-FONTES-ADICIONAIS.txt), empacotadas do mesmo
// jeito que a Inter (arquivo .ttf no repo, nunca depende de fonte do SO).
// `widthFactor` é empírico, não chutado: medido de verdade com sharp
// (mesmo motor de render daqui), comparando a largura REAL de 3 frases de
// manchete típicas em cada fonte contra o que estimateTextWidth() prevê —
// normalizado pra a Inter continuar com factor 1 (comportamento inalterado
// pra quem não mexer no editor). Só as fontes em weighted:true (hoje só a
// Inter, variável) usam <span weight="800"> — as outras são .ttf estáticas
// de peso único, weight ali não faria nada além de ser ignorado.
const HEADLINE_FONTS = {
  inter: { label: "Inter", file: "Inter-Variable.ttf", pangoFamily: "Inter", weighted: true, widthFactor: 1 },
  anton: { label: "Anton", file: "Anton.ttf", pangoFamily: "Anton", weighted: false, widthFactor: 0.692 },
  oswald: { label: "Oswald Bold", file: "OswaldBold.ttf", pangoFamily: "OswaldBold", weighted: false, widthFactor: 0.802 },
  montserrat: { label: "Montserrat ExtraBold", file: "MontserratExtraBold.ttf", pangoFamily: "MontserratExtraBold", weighted: false, widthFactor: 1.081 },
  poppins: { label: "Poppins ExtraBold", file: "PoppinsExtraBold.ttf", pangoFamily: "PoppinsExtraBold", weighted: false, widthFactor: 0.991 }
};
const DEFAULT_HEADLINE_FONT = "inter";
function headlineFontFor(key) {
  return HEADLINE_FONTS[key] || HEADLINE_FONTS[DEFAULT_HEADLINE_FONT];
}
const HEADLINE_BOX = {
  width: 780,
  maxLines: 4,
  maxFontSize: 42,
  minFontSize: 30
};
// Faixa vertical onde a manchete fica no Reel (entre o vídeo e o rodapé
// da marca, que começa em y=1490). O bloco é ancorado pelo fim.
const HEADLINE_BOTTOM_Y = 1300;
const HEADLINE_MIN_TOP_Y = 1000;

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

// 10/11/2026 — unificado: a única fonte de cor por palavra agora é
// state.colorByIndex (Map índice-global-da-palavra -> cor hex), construído
// em buildHeadlineLayer() tanto a partir de highlights:[{phrase,color}] do
// editor (múltiplas cores) quanto do antigo *asterisco* (convertido pra
// colorByIndex também, uma cor só) — sem isso, cada palavra nunca tinha
// cor própria, só UMA cor de destaque valia pro texto inteiro.
function renderLineMarkup(line, highlightWord, state) {
  const parts = String(line || "").split(/(\s+)/);
  return parts.map(part => {
    if (!part) return "";
    // Espaço fica FORA de qualquer <span> — garante que nunca some.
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

// 26/09/2026 — Roberto: "que eu possa editar tambem a chamada, o titulo
// todo, parte dele, ou arrastar a posicao que ele está. ou até deletar e
// deixar sem... aumentar a fonte, cores". O editor do admin grava
// template.headline (handleReelsSetLayout em api/manage.js). Sem headline
// (ou inválida) => manchete automática de sempre, idêntica ao feed.
// 10/11/2026 — Roberto: "nao quero limitacoes, quero fontes, tipologias,
// fundos, molduras, quero que seja um editor completo". Campos novos:
// fonte (chave de HEADLINE_FONTS), estilo ("texto" = como sempre foi, só
// o texto sobre o vídeo; "moldura" = caixa colorida atrás, igual ao
// Brasil On mas com qualquer cor), cor_fundo (cor da moldura) e
// highlights (frases com cor própria cada, não só uma cor de destaque).
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
// 12/11/2026 — Roberto adorou a borda fininha laranja que aparece nos
// vídeos de @reinaldogottino e pediu pra virar padrão em TODO Reel do OVC
// (naquele momento "não do Brasil On" — mas não havia gate nenhum no
// código pra isso: o drawbox já roda incondicional, pra qualquer job,
// depois de buildOverlay(), então já valia pros dois na prática).
// Investigado antes de implementar (12/11/2026): essa borda não é algo
// que o nosso sistema já aplicava em nenhum vídeo — ela já vem GRAVADA no
// arquivo original (é o estilo de edição dele no TikTok), confirmado
// lendo o compositor inteiro (nenhum drawbox/outline em lugar nenhum).
// Pedido dele: automático em todos, mesma largura/posição sempre, mas com
// a COR trocável no editor.
// Nome do campo "borda_cor" (não "moldura") de propósito: "moldura" já
// significa outra coisa neste arquivo — a caixa colorida atrás do texto
// da manchete (ver sanitizeHeadline/estilo==="moldura" logo abaixo).
//
// 17/11/2026 — Roberto mandou um vídeo de referência e pediu "exatamente
// este padrão, com a moldura dourada" como o NOVO template único pros
// Reels dos dois Instagrams (OVC e Brasil On) a partir de agora — ver
// buildOverlay() abaixo, que deixou de ter um branch separado pro Brasil
// On. Cor medida pixel a pixel no vídeo real dele (560 amostras limpas
// nos 4 segmentos da borda, RGB médio 204,173,56) e arredondada pro
// dourado já usado em outras peças do projeto (selo do banner da ROHE) —
// mesmo valor, sem inventar um hex novo: #D4AF37.
//
// 30/11/2026 — Roberto: "o video nao esta ocupando todo o espaco da
// moldura, voce nao viu DIREITO! Tem, claramente, um espaco entre os
// videos para o inicio das molduras." Confirmado remedindo os 2 vídeos
// reais que ele subiu manual (variância temporal entre frames, não cor —
// o fundo do próprio vídeo tem tons parecidos com o passe-partout em
// alguns pontos, então cor sozinha engana): margem/espessura/espaço
// batem IDÊNTICOS nos dois vídeos e simétricos nos 4 lados — não é
// acaso, é um template fixo. Valores medidos (de 1080 de largura):
//   54-56px  fundo (gradiente, ver FRAME_BG_STOPS) antes do traço dourado
//   18px     o próprio traço dourado
//   34-35px  fundo de novo (passe-partout), ANTES do vídeo começar
//   = 108px no total, a mesma distância nos 4 lados (não é % da altura,
//     é um valor FIXO em px, aplicado igual em x e em y)
const REEL_BORDA_COR_PADRAO = "#D4AF37";
const REEL_BORDA_MARGEM = 55; // px de distância das 4 bordas do Reel até o início do traço dourado
const REEL_BORDA_ESPESSURA = 18; // px de espessura do traço dourado
// Passe-partout — fundo (mesmo gradiente de FRAME_BG_STOPS) entre o fim
// do traço dourado e o início real do vídeo/foto.
const FRAME_INNER_PADDING = 35;
// Margem total (moldura + passe-partout) até o conteúdo real — aplicada
// igual nos 4 lados do quadro 1080x1920.
const FRAME_CONTENT_INSET = REEL_BORDA_MARGEM + REEL_BORDA_ESPESSURA + FRAME_INNER_PADDING; // 108
// Fundo "moldura de quadro" — gradiente metálico vertical, branco no topo
// até quase-preto na base, estabilizando ali (nunca preto absoluto,
// 20,18,19). Stops reais, medidos pixel a pixel na borda externa dos 2
// vídeos de referência (coluna fora do vídeo, longe de qualquer logo/
// texto) — não é uma curva matemática chutada, é a curva real.
const FRAME_BG_STOPS = [
  [0, "#ffffff"], [12.5, "#f4f4f4"], [25, "#cccccc"], [37.5, "#7b7979"],
  [46.9, "#433e40"], [56.25, "#272224"], [65.6, "#1d181a"], [75, "#181617"],
  [81.25, "#141213"], [100, "#141213"]
];
function sanitizeBordaCor(raw) {
  return HEX_COLOR.test(String(raw || "")) ? raw : REEL_BORDA_COR_PADRAO;
}
function sanitizeHighlights(raw) {
  if (!Array.isArray(raw)) return null;
  const out = raw
    .map(item => ({
      phrase: typeof item?.phrase === "string" ? item.phrase.replace(/\s+/g, " ").trim().slice(0, 60) : "",
      color: HEX_COLOR.test(String(item?.color || "")) ? item.color : HIGHLIGHT_COLOR
    }))
    .filter(item => item.phrase)
    .slice(0, 8);
  return out.length ? out : null;
}
function sanitizeHeadline(raw) {
  if (!raw || typeof raw !== "object") return null;
  const num = (v, min, max) => { if (v == null || v === "") return null; const n = Number(v); return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : null; };
  const estilo = raw.estilo === "moldura" ? "moldura" : "texto";
  return {
    oculta: raw.oculta === true,
    texto: typeof raw.texto === "string" ? raw.texto.replace(/\s+/g, " ").trim().slice(0, 240) : "",
    maiusculas: raw.maiusculas !== false,
    tamanho: num(raw.tamanho, 20, 120),
    largura: num(raw.largura, 300, 1040),
    x: num(raw.x, 0, WIDTH),
    y: num(raw.y, 0, HEIGHT - 20),
    // default de cor de texto muda com o estilo: branco sobre vídeo,
    // preto sobre moldura (igual ao Brasil On) — só se Roberto não
    // escolher uma cor própria.
    cor: HEX_COLOR.test(String(raw.cor || "")) ? raw.cor : (estilo === "moldura" ? "#000000" : "#ffffff"),
    cor_destaque: HEX_COLOR.test(String(raw.cor_destaque || "")) ? raw.cor_destaque : HIGHLIGHT_COLOR,
    fonte: typeof raw.fonte === "string" && HEADLINE_FONTS[raw.fonte] ? raw.fonte : DEFAULT_HEADLINE_FONT,
    estilo,
    // 17/11/2026 — era #f5c518 (dourado/âmbar); trocado pro amarelo
    // "marca-texto" medido pixel a pixel no vídeo de referência de
    // Roberto (3330 amostras limpas, RGB médio 246,252,17) — ele apontou
    // "essa cor de amarelo marca texto ao fundo" como o padrão oficial.
    cor_fundo: HEX_COLOR.test(String(raw.cor_fundo || "")) ? raw.cor_fundo : "#F7FA14",
    highlights: sanitizeHighlights(raw.highlights)
  };
}

// "*PALAVRA* DE *DESTAQUE*" => texto sem asteriscos + quais palavras (por
// posição) são destaque. Sem nenhum asterisco => null (destaque automático).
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

// Porta de core/instagram_image.js (mesma função, mesmo nome) — frases do
// editor (highlights:[{phrase,color}]) casadas contra a lista de palavras
// do título já quebrado em linhas, cada ocorrência virando índice global
// -> cor própria. Primeira correspondência de cada frase só, pra não
// marcar a mesma palavra 2x se o título repetir um termo.
function markHighlightColors(words, highlights) {
  const normWords = words.map(normalizeWord);
  const colorByIndex = new Map();
  for (const item of highlights || []) {
    const phraseWords = String(item?.phrase || "").trim().split(/\s+/).map(normalizeWord).filter(Boolean);
    if (!phraseWords.length) continue;
    for (let i = 0; i <= normWords.length - phraseWords.length; i++) {
      let match = true;
      for (let j = 0; j < phraseWords.length; j++) { if (normWords[i + j] !== phraseWords[j]) { match = false; break; } }
      if (match) { for (let j = 0; j < phraseWords.length; j++) colorByIndex.set(i + j, item.color); break; }
    }
  }
  return colorByIndex;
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

// Caixa colorida atrás da manchete, qualquer cor, pra qualquer Reel (OVC
// ou Brasil On — o template é único desde 17/11/2026), via h.cor_fundo.
// Devolve [caixa, texto] como 2 camadas.
async function buildMolduraLayers(lines, fontSize, font, fontFile, boxWidth, bgColor, highlightWord, highlightState, centerX, bottomY) {
  const paddingX = 36, paddingY = 28, radius = 20, lineGap = 1.18;
  const lineHeightPx = Math.round(fontSize * lineGap);
  const boxHeight = paddingY * 2 + lineHeightPx * lines.length;
  const box = await sharp(Buffer.from(
    `<svg width="${boxWidth}" height="${boxHeight}" xmlns="http://www.w3.org/2000/svg">` +
    `<rect x="0" y="0" width="${boxWidth}" height="${boxHeight}" rx="${radius}" ry="${radius}" fill="${bgColor}"/></svg>`
  )).png().toBuffer();
  const markup = lines.map(line => renderLineMarkup(line, highlightWord, highlightState)).join("\n");
  const text = await sharp({
    text: {
      text: font.weighted ? `<span weight="800">${markup}</span>` : markup,
      font: `${font.pangoFamily} ${fontSize}`,
      fontfile: fontFile,
      align: "center", rgba: true, dpi: 72, wrap: "none"
    }
  }).png().toBuffer();
  const meta = await sharp(text).metadata();
  const boxTop = Math.max(0, Math.min(HEIGHT - boxHeight, bottomY - boxHeight));
  const boxLeft = Math.max(0, Math.min(WIDTH - boxWidth, Math.round(centerX - boxWidth / 2)));
  const textLeft = boxLeft + Math.round((boxWidth - (meta.width || 0)) / 2);
  const textTop = boxTop + Math.round((boxHeight - (meta.height || 0)) / 2);
  return [
    { input: box, left: boxLeft, top: boxTop },
    { input: text, left: textLeft, top: textTop }
  ];
}

// Devolve SEMPRE um array de camadas (0, 2 em modo moldura, 1 em modo
// texto) — nunca mais um objeto único, pra caber tanto o modo antigo
// (só texto) quanto o novo (caixa + texto).
async function buildHeadlineLayer(title, rawHeadline) {
  const h = sanitizeHeadline(rawHeadline);
  if (h?.oculta) return null;
  let base = cleanText(h?.texto || title).replace(/\s+/g, " ").trim();
  const parsed = h ? parseHighlightMarks(base) : null;
  if (parsed) base = parsed.text;
  const normalized = h && !h.maiusculas ? base : base.toUpperCase();
  if (!normalized) return null;

  const font = headlineFontFor(h?.fonte);
  const factor = font.widthFactor;
  const fontFile = resolve(root, "public", "assets", "fonts", font.file);
  const moldura = h?.estilo === "moldura";
  const boxWidth = h?.largura || (moldura ? Math.round(WIDTH * 0.88) : HEADLINE_BOX.width);
  const fitWidth = moldura ? boxWidth - 72 : boxWidth; // 72 = paddingX*2 da moldura

  let selected = null;
  if (h?.tamanho) {
    // Tamanho escolhido no admin: fixo, até 8 linhas.
    selected = { fontSize: h.tamanho, lines: wrapHeadline(normalized, h.tamanho, fitWidth, 8, factor) };
  }
  for (let fontSize = HEADLINE_BOX.maxFontSize; !selected && fontSize >= HEADLINE_BOX.minFontSize; fontSize -= 2) {
    const lines = wrapHeadline(normalized, fontSize, fitWidth, HEADLINE_BOX.maxLines, factor);
    const fits = lines.length <= HEADLINE_BOX.maxLines && lines.every(line => estimateTextWidth(line, fontSize, factor) <= fitWidth);
    if (fits) {
      selected = { fontSize, lines };
      break;
    }
  }
  if (!selected) {
    selected = {
      fontSize: HEADLINE_BOX.minFontSize,
      lines: wrapHeadline(normalized, HEADLINE_BOX.minFontSize, fitWidth, HEADLINE_BOX.maxLines, factor)
    };
  }

  // Cor por palavra: highlights do editor (múltiplas cores) tem
  // prioridade; senão, *asteriscos* convertidos pra uma cor só; senão,
  // destaque automático de 1 palavra de impacto (comportamento de sempre).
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
    color: h?.cor || "#ffffff",
    highlightColor: h?.cor_destaque || HIGHLIGHT_COLOR
  };

  const centerX = h?.x != null ? h.x : WIDTH / 2;
  if (moldura) {
    const bottomY = h?.y != null ? h.y : HEADLINE_BOTTOM_Y;
    return buildMolduraLayers(selected.lines, selected.fontSize, font, fontFile, boxWidth, h.cor_fundo, highlightWord, highlightState, centerX, bottomY);
  }

  const markup = selected.lines
    .map(line => renderLineMarkup(line, highlightWord, highlightState))
    .join("\n");
  const buffer = await sharp({
    text: {
      text: font.weighted ? `<span weight="800">${markup}</span>` : markup,
      font: `${font.pangoFamily} ${selected.fontSize}`,
      fontfile: fontFile,
      align: "center",
      rgba: true,
      dpi: 72,
      wrap: "none"
    }
  }).png().toBuffer();
  const { width = boxWidth, height = 0 } = await sharp(buffer).metadata();
  if (width > WIDTH || height > HEIGHT) {
    // Texto maior que o quadro (tamanho exagerado): encolhe pra caber.
    const fitted = await sharp(buffer).resize({ width: Math.min(width, WIDTH), height: Math.min(height, HEIGHT), fit: "inside" }).png().toBuffer();
    const meta = await sharp(fitted).metadata();
    return [{ input: fitted, left: Math.max(0, Math.round((WIDTH - meta.width) / 2)), top: Math.max(0, Math.round((HEIGHT - meta.height) / 2)) }];
  }
  const left = Math.max(0, Math.min(WIDTH - width, Math.round(centerX - width / 2)));
  const top = h?.y != null
    ? Math.max(0, Math.min(HEIGHT - height, h.y))
    : Math.max(HEADLINE_MIN_TOP_Y, HEADLINE_BOTTOM_Y - height);
  return [{ input: buffer, left, top }];
}

// Cor da sombra em função da opacidade — mantém a mesma progressão visual
// (navy escuro -> preto puro) usada desde a versão original do template,
// tanto pra vídeo vertical (cover, faixas fixas) quanto horizontal
// (contain, faixas calculadas dinamicamente a partir de onde o vídeo termina).
function colorForOpacity(opacity) {
  if (opacity <= 0) return "#071929";
  if (opacity < 0.3) return "#061725";
  if (opacity < 0.8) return "#041522";
  if (opacity < 0.99) return "#020b13";
  return "#000000";
}

// Vídeo VERTICAL (fitMode "cover", o caso original e mais comum): sombra
// em faixas fixas, idênticas à versão anterior do template — o vídeo
// sempre preenche o quadro 1080x1920 inteiro, então a posição da sombra
// nunca varia.
// 26/09/2026 — Roberto: "a sombra precisa ser corrigida, está avançando
// muito além do que deveria". Antes: começava em 34%, 70% escura em 54% e
// 100% preta de 67% até o fim (metade do vídeo sumia). Agora só escurece a
// faixa da manchete (52%–68%); fica escuro total só a partir de 78%, onde
// o rodapé tem fundo preto próprio (sem isso ele vira um quadrado solto).
// 27/09/2026 — Roberto: "a máscara de sombra escura está acabando com a
// atratividade dos reels... deixe no rodapé apenas, subindo até a altura
// do logo do OVC, um pouco acima apenas, mas sutil" (referência: Reel
// montado por ele no Canva). Agora o vídeo fica limpo até ~72% da altura
// e só o rodapé ganha uma sombra suave, nunca preto total.
const COVER_FADE_STOPS = [[0, 0], [72, 0], [78, 0.25], [84, 0.5], [90, 0.62], [100, 0.72]];

// Curva "smootherstep" (Ken Perlin) — ainda mais suave nas duas pontas que
// um ease-in-out comum. Importante aqui: perto do vídeo (o ponto mais
// sensível, onde um começo abrupto lê como "corte") a subida é quase
// imperceptível no início, só ganhando força no meio do trecho.
function smootherstep(t) {
  const c = Math.min(1, Math.max(0, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

// Vídeo HORIZONTAL/QUADRADO (fitMode "contain", encaixado no topo sem
// recorte — Roberto, 18/09/2026): a sombra precisa subir até onde o
// vídeo de fato termina, não ficar presa nos 34% fixos pensados pra
// vídeo vertical. boundaryPct = % da altura total onde o vídeo acaba.
//
// CORRIGIDO 18/09/2026 (Roberto: "a passagem do sombreado para o vídeo
// não existe e fica horrível") — 2 rodadas:
// 1ª: a versão original começava a escurecer em boundaryPct-6 (ANTES do
//     fim real do vídeo) numa rampa de só 11% de altura — corrigido pra
//     começar exatamente na borda real, span de 14%. Verificado pixel a
//     pixel (sem JPEG) que a rampa de alpha É matematicamente suave.
// 2ª: mesmo assim, no vídeo real (comprimido em H.264, footage já escura
//     em vários pontos) a transição de 14% ainda lia como corte a olho nu
//     — perto do preto, o olho humano precisa de uma faixa bem mais larga
//     e de uma curva ainda mais gradual nas pontas pra perceber degradê
//     em vez de corte. Span subiu pra 20% (mais amostras, 12 em vez de 8)
//     e a curva trocou de smoothstep pra smootherstep.
function buildContainFadeStops(videoOutHeightPx) {
  const boundaryPct = Math.min(66, Math.max(8, (videoOutHeightPx / HEIGHT) * 100));
  const spanPct = 20;
  const samples = 12;
  const stops = [[0, 0], [boundaryPct, 0]];
  for (let i = 1; i <= samples; i += 1) {
    const t = i / samples;
    stops.push([boundaryPct + spanPct * t, smootherstep(t)]);
  }
  stops.push([Math.min(97, boundaryPct + spanPct + 12), 1]);
  stops.push([100, 1]);
  for (let i = 1; i < stops.length; i += 1) {
    if (stops[i][0] <= stops[i - 1][0]) stops[i][0] = stops[i - 1][0] + 0.2;
  }
  return stops;
}

function buildGradientSvg(stops) {
  const stopEls = stops
    .map(([offset, opacity]) => `<stop offset="${offset}%" stop-color="${colorForOpacity(opacity)}" stop-opacity="${opacity}"/>`)
    .join("\n          ");
  return Buffer.from(`
    <svg width="${WIDTH}" height="${HEIGHT}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
          ${stopEls}
        </linearGradient>
      </defs>
      <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#fade)"/>
    </svg>`);
}

// 17/11/2026 — Roberto pediu o par OVC+Brasil On lado a lado (ver histórico
// git), depois voltou atrás: "mantém exatamente o que era antes com relação
// aos logos, aos ícones... [topo e rodapé] ... a única coisa que eu quero é
// que você garanta que eles estejam no mesmo tamanho, pequenininho igual."
// Restaurado o padrão de antes do dia 17/11 (commit c5534ae): topo = recorte
// do overlay oficial do feed (ícone+wordmark "O VALOR CAPITAL"); rodapé =
// asset próprio com ícone + "O VALOR CAPITAL" + "Siga @.../tagline/site"
// (igual era, nenhum texto removido — Roberto confirmou querer manter
// tudo). SEM o ícone do Brasil On em lugar nenhum — nunca é dual-logo de
// novo.
//
// Medido com PIL de verdade, banda por banda de tinta (não a 1ª tentativa,
// que misturou ícone+wordmark num intervalo só e deu 137px — errado): o
// ÍCONE sozinho mede 76px de altura no recorte do topo e 80px no asset do
// rodapé, sem NENHUMA escala — já eram praticamente do mesmo tamanho no
// padrão antigo. Por isso nenhum dos dois é redimensionado: os dois ficam
// unscaled, exatamente como eram.
//
// 29/11/2026 — DESATIVADO (não apagado — Roberto, mensagem anterior:
// "guarde os formatos que temos, não jogue fora, mas desative-os"). Roberto
// mandou 2 capturas de referência novas pedindo um template diferente de
// novo: "VOCÊ VAI CRIAR O NOVO TEMPLATE TUDO DO ZERO, SEM REAPROVEITAR NADA
// NESSA PORRA" — inclusive o rodapé, que ele editou pra tirar o nome "O
// VALOR CAPITAL" escrito (fica só ícone + "Siga @.../tagline/site"). As
// constantes/funções abaixo (TOP_OVC_*, FOOTER_OVC_*, footerTransparente,
// buildOvcLogoLayers) continuam aqui, intactas, só não são mais chamadas —
// ver buildHeaderLayers()/buildFooterLayers() logo abaixo, que são o
// caminho novo e ativo.
const TOP_OVC_ASSET = resolve(root, "public", "assets", "ig-overlay-ovc-canva.png");
const FOOTER_OVC_ASSET = resolve(root, "public", "assets", "ig-footer-ovc-reels-canva.png");
const TOP_OVC_CROP = { left: 350, top: 25, width: 380, height: 205 };
const TOP_OVC_LEFT = 350;
const TOP_OVC_TOP = 25;
const FOOTER_OVC_LEFT = 350;
const FOOTER_OVC_TOP = 1490;

// O rodapé oficial (ig-footer-ovc-reels-canva.png) vem com fundo preto
// opaco. Com a sombra suave do vídeo, ele viraria um quadrado preto solto
// sobre a imagem — aqui o fundo preto vira transparência (alfa pela
// luminância, cor desmultiplicada), ficando só ícone e textos.
async function footerTransparente(path) {
  const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const a = Math.max(0, Math.min(1, (Math.max(r, g, b) - 10) / 50));
    out[j] = a > 0 ? Math.min(255, Math.round(r / a)) : 0;
    out[j + 1] = a > 0 ? Math.min(255, Math.round(g / a)) : 0;
    out[j + 2] = a > 0 ? Math.min(255, Math.round(b / a)) : 0;
    out[j + 3] = Math.round(a * 255);
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

async function buildOvcLogoLayersLegacyDesativado() {
  const topBrand = await sharp(TOP_OVC_ASSET).extract(TOP_OVC_CROP).png().toBuffer();
  const footer = await footerTransparente(FOOTER_OVC_ASSET);
  return [
    { input: topBrand, left: TOP_OVC_LEFT, top: TOP_OVC_TOP },
    { input: footer, left: FOOTER_OVC_LEFT, top: FOOTER_OVC_TOP }
  ];
}

// DESATIVADA (29/11/2026) — era a função chamada por padrão antes da
// reconstrução do template. Mantida intacta, não apagada, nunca mais
// chamada (ver buildOverlay() novo, logo abaixo das funções de
// header/footer/manchete do template atual).
async function buildOverlayLegacyDesativado(job, outputPath, fitMode = "cover", videoOutHeightPx = HEIGHT) {
  const gradient = buildGradientSvg(fitMode === "contain" ? buildContainFadeStops(videoOutHeightPx) : COVER_FADE_STOPS);
  const headlineSource = job.headline?.oculta === true ? null : (job.headline || { estilo: "moldura" });
  const headlineLayers = headlineSource ? (await buildHeadlineLayer(job.title, headlineSource)) || [] : [];
  const logoLayers = await buildOvcLogoLayersLegacyDesativado();

  await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([
      { input: gradient, left: 0, top: 0 },
      ...headlineLayers,
      ...logoLayers
    ])
    .png({ compressionLevel: 9 })
    .toFile(outputPath);
}

// ============================================================================
// TEMPLATE ATUAL (30/11/2026 em diante) — Roberto rejeitou o template de
// 29/11 ("faixa branca sólida + janela de vídeo pequena e fixa") e corrigiu
// com precisão: "o video nao esta ocupando todo o espaco da moldura, voce
// nao viu DIREITO! Tem, claramente, um espaco entre os videos para o
// inicio das molduras" + "os logos do OVC maiores que anteriormente" +
// "isso deve ser aplicado para REELS e FEED". Remedido com variância
// TEMPORAL entre frames (não cor — o fundo do vídeo tem tons parecidos
// com o passe-partout em alguns pontos, cor sozinha engana) nos 2 vídeos
// reais que ele subiu manual — bateu idêntico e simétrico nos 4 lados:
//
//   fundo "moldura de quadro" (FRAME_BG_STOPS) cobre TODA a imagem
//   moldura dourada em REEL_BORDA_MARGEM, espessura REEL_BORDA_ESPESSURA
//   passe-partout (mesmo fundo) até FRAME_CONTENT_INSET (108px, 4 lados)
//   DENTRO desse retângulo reduzido (864x1704): o vídeo real, full — e
//     SOBRE ele, sem faixa separada:
//     - header: ícone "VC" + "O VALOR CAPITAL" (branco), colado no topo
//       do vídeo, bem maior que o template de 29/11 (bloco medido ~14%
//       da altura do vídeo, era ~10%)
//     - manchete: caixa de fundo amarelo "marca-texto" (mesmo
//       sanitizeHeadline/buildHeadlineLayer de sempre, estilo "moldura"
//       como DEFAULT — não mais "marca-texto por linha" do dia 29/11),
//       ancorada a ~57,5% da altura do vídeo
//     - rodapé: igual ao que já existia (SEM "O VALOR CAPITAL" escrito —
//       isso Roberto não pediu de volta), colado na base do vídeo
//   sombra leve (reaproveitando COVER_FADE_STOPS/buildContainFadeStops,
//     que já existiam desativados) atrás do header e do rodapé, só pra
//     garantir contraste do texto branco sobre vídeo claro — nunca cobre
//     o vídeo inteiro
//
// O ícone usado é extraído do mesmo asset de sempre (TOP_OVC_ASSET).
const VIDEO_LEFT = FRAME_CONTENT_INSET;
const VIDEO_TOP = FRAME_CONTENT_INSET;
const VIDEO_WIDTH = WIDTH - FRAME_CONTENT_INSET * 2; // 864
const VIDEO_HEIGHT = HEIGHT - FRAME_CONTENT_INSET * 2; // 1704
const VIDEO_RIGHT = VIDEO_LEFT + VIDEO_WIDTH;
const VIDEO_BOTTOM = VIDEO_TOP + VIDEO_HEIGHT;
const MARCA_TEXTO_COR_TEXTO = "#15181c";

const BRAND_ICON_SOURCE = TOP_OVC_ASSET; // mesmo arquivo de sempre, só o recorte muda
// Bounding box real da tinta medida com precisão (sharp, alpha>30), sem
// nenhum pixel do texto "O VALOR CAPITAL" (que só começa bem mais abaixo
// no asset fonte) — testado visualmente antes de aplicar aqui.
const BRAND_ICON_CROP = { left: 391, top: 0, width: 298, height: 136 };
let _brandIconCache = null;
async function loadBrandIcon() {
  if (_brandIconCache) return _brandIconCache;
  _brandIconCache = await sharp(BRAND_ICON_SOURCE).extract(BRAND_ICON_CROP).png().toBuffer();
  return _brandIconCache;
}

async function pangoTextBuffer(text, fontSizePx, colorHex, weight = 800, align = "left") {
  const buf = await sharp({
    text: {
      text: `<span foreground="${colorHex}" weight="${weight}">${escapeXml(text)}</span>`,
      font: `Inter ${fontSizePx}`, fontfile: HEADLINE_FONT_PATH, align, rgba: true, dpi: 72, wrap: "none"
    }
  }).png().toBuffer();
  const meta = await sharp(buf).metadata();
  return { buf, width: meta.width || 0, height: meta.height || 0 };
}

// 30/11/2026 — ícone/texto ~16-20% maiores que o template de 29/11 (era
// icon=118/fonte=46) — Roberto: "os logos do OVC maiores que anteriormente".
// Sobreposto DIRETO no vídeo (sem faixa branca atrás), cor branca + leve
// sombra (text com stroke sutil via 2ª cópia desfocada) pra legibilidade
// sobre qualquer fundo de vídeo.
//
// 30/11/2026 (correção) — wordmark "O VALOR CAPITAL" em 56px era quase o
// triplo do real: medido com PIL nos 2 vídeos de referência que Roberto
// mandou (frames reais, ink-height do texto / ink-height do ícone, método
// de scan de coluna estreita pra evitar contaminação por fundo/confete) —
// os dois deram ~12% (19/157 e 19/159), não os ~30% que o fontSize=56
// produzia (43/145). fontSize=22 foi testado de verdade (render real,
// ink-height medido) e reproduz esse ~12% com precisão.
const WORDMARK_FONT_SIZE = 22;
async function buildHeaderLayers() {
  const iconRaw = await loadBrandIcon();
  const iconResized = await sharp(iconRaw).resize({ height: 145 }).png().toBuffer();
  const iconMeta = await sharp(iconResized).metadata();
  const wordmark = await pangoTextBuffer("O VALOR CAPITAL", WORDMARK_FONT_SIZE, "#ffffff", 800, "center");

  const iconTop = VIDEO_TOP + 26;
  const iconLeft = Math.round(VIDEO_LEFT + (VIDEO_WIDTH - (iconMeta.width || 0)) / 2);
  const wordmarkTop = iconTop + (iconMeta.height || 0) + 28;
  const wordmarkLeft = Math.round(VIDEO_LEFT + (VIDEO_WIDTH - wordmark.width) / 2);

  return {
    layers: [
      { input: iconResized, left: iconLeft, top: iconTop },
      { input: wordmark.buf, left: wordmarkLeft, top: wordmarkTop }
    ],
    // altura real do bloco (ícone+gap+texto), usada pra calibrar a sombra
    blockBottom: wordmarkTop + wordmark.height
  };
}

// SEM "O VALOR CAPITAL" escrito — Roberto removeu esse texto do rodapé nas
// referências ("EU MUDEI O RODAPÉ! TIREI O NOME"). Reposicionado pra dentro
// do retângulo reduzido do vídeo (antes era relativo à tela 1920 inteira).
async function buildFooterLayers() {
  const iconRaw = await loadBrandIcon();
  const iconResized = await sharp(iconRaw).resize({ height: 84 }).png().toBuffer();
  const iconMeta = await sharp(iconResized).metadata();

  const l1 = await pangoTextBuffer("Siga @ovalorcapital", 34, "#ffffff", 700, "center");
  const l2 = await pangoTextBuffer("Liberdade econômica, família & patrimônio", 26, "#f2f2f2", 500, "center");
  const l3 = await pangoTextBuffer("www.ovalorcapital.com.br", 26, "#f2f2f2", 500, "center");

  const gapIconToText = 24;
  const gapLines = 12;
  const bottomMargin = 46; // distância da última linha até a base do vídeo real
  const blockHeight = (iconMeta.height || 0) + gapIconToText + l1.height + gapLines + l2.height + gapLines + l3.height;
  let y = VIDEO_BOTTOM - bottomMargin - blockHeight;

  const layers = [];
  layers.push({ input: iconResized, left: Math.round(VIDEO_LEFT + (VIDEO_WIDTH - (iconMeta.width || 0)) / 2), top: y });
  y += (iconMeta.height || 0) + gapIconToText;
  layers.push({ input: l1.buf, left: Math.round(VIDEO_LEFT + (VIDEO_WIDTH - l1.width) / 2), top: y });
  y += l1.height + gapLines;
  layers.push({ input: l2.buf, left: Math.round(VIDEO_LEFT + (VIDEO_WIDTH - l2.width) / 2), top: y });
  y += l2.height + gapLines;
  layers.push({ input: l3.buf, left: Math.round(VIDEO_LEFT + (VIDEO_WIDTH - l3.width) / 2), top: y });
  return { layers, blockTop: VIDEO_BOTTOM - bottomMargin - blockHeight };
}

// Sombra leve, só nas faixas do header/rodapé, DENTRO do retângulo do
// vídeo — garante legibilidade do texto branco mesmo sobre vídeo claro,
// sem cobrir o vídeo inteiro (a referência não tem sombra visível no
// miolo, só uma leve profundidade perto do texto).
async function buildVideoShadowLayers(headerBottom, footerTop) {
  const topFadeH = Math.max(40, headerBottom - VIDEO_TOP + 36);
  const bottomFadeH = Math.max(40, VIDEO_BOTTOM - footerTop + 40);
  const topSvg = Buffer.from(`
    <svg width="${VIDEO_WIDTH}" height="${topFadeH}" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#000000" stop-opacity="0.38"/>
        <stop offset="70%" stop-color="#000000" stop-opacity="0.12"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
      </linearGradient></defs>
      <rect width="${VIDEO_WIDTH}" height="${topFadeH}" fill="url(#g)"/>
    </svg>`);
  const bottomSvg = Buffer.from(`
    <svg width="${VIDEO_WIDTH}" height="${bottomFadeH}" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#000000" stop-opacity="0"/>
        <stop offset="35%" stop-color="#000000" stop-opacity="0.18"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0.55"/>
      </linearGradient></defs>
      <rect width="${VIDEO_WIDTH}" height="${bottomFadeH}" fill="url(#g)"/>
    </svg>`);
  return [
    { input: topSvg, left: VIDEO_LEFT, top: VIDEO_TOP },
    { input: bottomSvg, left: VIDEO_LEFT, top: VIDEO_BOTTOM - bottomFadeH }
  ];
}

// Posição vertical da manchete DEFAULT (estilo "moldura", mesma função
// completa buildHeadlineLayer de sempre) — medida real: caixa termina a
// ~57,5% da altura do vídeo (era um valor absoluto de tela, HEADLINE_BOTTOM_Y
// = 1300, pensado pro template antigo de 17/11; agora relativo ao retângulo
// reduzido do vídeo).
const HEADLINE_MOLDURA_BOTTOM_FRAC = 0.575;

// 29/11/2026 — Roberto: "O EDITOR E TODO O EDITOR DEVE PERMANECER ME DANDO
// AUTONOMIA TOTAL PARA MANIPULAR MANCHETES, TITULOS, FONTES, CORES,
// MARCACOES, EDICOES, E TUDO OQUE EU QUISER. COMO É ATUALMENTE. MAS O
// DEFAULT DO SISTEMA DEVE VIR COMO TE MANDEI."
// 30/11/2026 — o DEFAULT voltou a ser o estilo "moldura" de sempre
// (buildHeadlineLayer com {estilo:"moldura"} — mesmo padrão do template
// legacy antes de 17/11, só com boxWidth/posição recalibrados pro novo
// retângulo de vídeo), não mais "marca-texto por linha" (que era exclusivo
// do template de 29/11, já substituído). Autonomia do editor inalterada:
// assim que job.headline vira um objeto (mesmo só {oculta:true}), usa
// exatamente o mesmo objeto, sem diferença de caminho nenhuma — é SEMPRE
// buildHeadlineLayer(), só muda o headline default passado quando null.
async function buildOverlay(job, outputPath, model) {
  if (model) {
    const title = cleanText(job.title);
    const layers = job.headline
      ? await buildHeadlineLayer(title, job.headline)
      : await canvaTitle(title, model, escapeXml);
    await sharp(art(model.compact ? "brand-black.png" : "brand-white.png"))
      .composite(layers || []).png().toFile(outputPath);
    return;
  }
  const customHeadline = job.headline && typeof job.headline === "object" ? job.headline : null;
  const defaultHeadline = {
    estilo: "moldura",
    largura: Math.round(VIDEO_WIDTH * 0.91),
    x: VIDEO_LEFT + VIDEO_WIDTH / 2,
    y: VIDEO_TOP + Math.round(VIDEO_HEIGHT * HEADLINE_MOLDURA_BOTTOM_FRAC)
  };
  const [header, footer, headlineLayers] = await Promise.all([
    buildHeaderLayers(),
    buildFooterLayers(),
    buildHeadlineLayer(job.title, customHeadline || defaultHeadline)
  ]);
  const shadowLayers = await buildVideoShadowLayers(header.blockBottom, footer.blockTop);

  await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([...shadowLayers, ...header.layers, ...(headlineLayers || []), ...footer.layers])
    .png({ compressionLevel: 9 })
    .toFile(outputPath);
}

function clampCrop(value, fallback, max) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(max, parsed)) : fallback;
}

// Recorte de segurança pra marca d'água/logo de outras emissoras — usado
// tanto no vídeo vertical (cover) quanto no horizontal/quadrado (contain).
// 20/09/2026 — Roberto: "o Recorte de outras marcas e propagandas precisa
// estar perfeito", e o vídeo horizontal (fitMode "contain", adicionado em
// 18/09/2026) NUNCA tinha recorte nenhum — só o vertical tinha. Bugs de
// canal em vídeo horizontal costumam ficar num canto (topo/base) ou numa
// tarja inferior (legenda/rodapé da fonte) — defaults mais moderados que
// os do vertical (lá o corte grande no topo existe pra remover overlay de
// usuário do Instagram, que não existe em fonte horizontal comum).
function containCropRatios(job) {
  return {
    cropTop: clampCrop(job.watermark_crop_top, 0.05, 0.2),
    cropBottom: clampCrop(job.watermark_crop_bottom, 0.08, 0.2),
    cropSide: clampCrop(job.watermark_crop_side, 0.04, 0.15)
  };
}

// 25/09/2026 — Roberto: "preciso que eu possa manipular o video e arrastar
// ele pra deixar na proporcao e disposicao que eu quiser. puxar pra baixo e
// aumentar a altura e manter ele comecando do topo, ou recortar so uma das
// laterais, ou o que quiser, literalmente." O editor do admin grava em
// template.layout: crop = fração cortada de cada lado do vídeo ORIGINAL
// (esquerda/cima/direita/baixo) e rect = onde o pedaço recortado fica no
// quadro 1080x1920 (x/y podem ser negativos ou passar da borda — o que sai
// do quadro é cortado). Qualquer valor inválido => null => comportamento
// automático de sempre (cover/contain), nunca quebra o render.
function sanitizeLayout(raw) {
  if (!raw || typeof raw !== "object") return null;
  const crop = raw.crop && typeof raw.crop === "object" ? raw.crop : {};
  const rect = raw.rect && typeof raw.rect === "object" ? raw.rect : null;
  if (!rect) return null;
  const frac = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(0.9, n)) : 0; };
  const c = { l: frac(crop.l), t: frac(crop.t), r: frac(crop.r), b: frac(crop.b) };
  if (c.l + c.r > 0.95 || c.t + c.b > 0.95) return null;
  const num = (v) => Number(v);
  const x = num(rect.x), y = num(rect.y), w = num(rect.w), h = num(rect.h);
  if (![x, y, w, h].every(Number.isFinite)) return null;
  const even = (v) => Math.max(2, Math.round(v / 2) * 2);
  const out = {
    crop: c,
    rect: {
      x: Math.round(Math.max(-4320, Math.min(WIDTH, x))),
      y: Math.round(Math.max(-4320, Math.min(HEIGHT, y))),
      w: even(Math.min(4320, w)),
      h: even(Math.min(4320, h))
    }
  };
  if (out.rect.w < 40 || out.rect.h < 40) return null;
  return out;
}

// 26/09/2026 — Roberto: "acrescente no editor do video, recortar no inicio
// ou no fim. caso eu precise encurtar". O editor grava layout.trim =
// { inicio, fim } em segundos do vídeo ORIGINAL (fim null = até o final).
// Inválido => null => vídeo inteiro, como sempre.
function sanitizeTrim(raw) {
  if (!raw || typeof raw !== "object") return null;
  const inicio = Number(raw.inicio);
  const fim = raw.fim == null || raw.fim === "" ? null : Number(raw.fim);
  if (!Number.isFinite(inicio) || inicio < 0 || inicio > 7200) return null;
  if (fim != null && (!Number.isFinite(fim) || fim <= inicio + 1 || fim > 7200)) return null;
  if (inicio === 0 && fim == null) return null;
  return { inicio, fim };
}

function runCapture(command, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) return resolvePromise({ stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString("utf8") });
      reject(new Error(`${command}_exit_${code}: ${Buffer.concat(stderr).toString("utf8").slice(-500)}`));
    });
  });
}

// Detecta a proporção real do vídeo fonte pra decidir como encaixar no
// template (Roberto, 18/09/2026): vídeo horizontal/quadrado (largura >=
// altura) entra no template SEM RECORTE, encaixado no topo, com a sombra
// subindo dinamicamente até onde ele termina (ver buildContainFadeStops).
// Vídeo vertical continua no comportamento original (cover, recorte
// central pra preencher o quadro 1080x1920 por completo). Falha na
// leitura (arquivo ausente/corrompido) sempre cai no comportamento
// original — nunca quebra o render por causa desta detecção.
async function probeDimensions(inputPath) {
  try {
    const ffprobe = process.env.FFPROBE_PATH || "ffprobe";
    const probe = await runCapture(ffprobe, [
      "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,sample_aspect_ratio:stream_side_data=rotation", "-of", "json", inputPath
    ]);
    const stream = JSON.parse(probe.stdout.toString("utf8")).streams?.[0];
    if (!stream?.width || !stream.height) return null;
    const [num, den] = String(stream.sample_aspect_ratio || "").split(":").map(Number);
    const width = stream.width * (num > 0 && den > 0 ? num / den : 1);
    const rotated = stream.side_data_list?.some(side => Math.abs(side.rotation || 0) % 180 === 90);
    return rotated ? { width: stream.height, height: width } : { width, height: stream.height };
  } catch (_) {
    // ignorado de propósito — fallback pro comportamento original (cover)
  }
  return null;
}

function meanAbsoluteDifference(current, previous) {
  let sum = 0;
  for (let i = 0; i < current.length; i += 1) sum += Math.abs(current[i] - previous[i]);
  return sum / current.length;
}

function frameStats(frame) {
  let black = 0;
  let sum = 0;
  let sumSquares = 0;
  for (const value of frame) {
    if (value < 30) black += 1;
    sum += value;
    sumSquares += value * value;
  }
  const mean = sum / frame.length;
  return {
    blackRatio: black / frame.length,
    mean,
    deviation: Math.sqrt(Math.max(0, (sumSquares / frame.length) - (mean * mean)))
  };
}

async function detectEndTrim(job, inputPath) {
  const explicitTrim = Number(job.trim_end_seconds);
  if (Number.isFinite(explicitTrim) && explicitTrim >= 0) {
    return { trimSeconds: Math.min(explicitTrim, 10), reason: explicitTrim ? "manual" : "manual_disabled" };
  }
  if (job.auto_trim_end === false) return { trimSeconds: 0, reason: "automatic_disabled" };

  const ffprobe = process.env.FFPROBE_PATH || "ffprobe";
  const probe = await runCapture(ffprobe, [
    "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", inputPath
  ]);
  const duration = Number(probe.stdout.toString("utf8").trim());
  if (!Number.isFinite(duration) || duration < 5) return { trimSeconds: 0, duration, reason: "video_too_short" };

  const scanDuration = Math.min(END_SCAN_SECONDS, duration);
  const scanStart = Math.max(0, duration - scanDuration);
  const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
  const sampled = await runCapture(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-ss", scanStart.toFixed(3), "-i", inputPath,
    "-an", "-vf", `fps=${END_SCAN_FPS},scale=${END_SCAN_WIDTH}:${END_SCAN_HEIGHT}:force_original_aspect_ratio=decrease,pad=${END_SCAN_WIDTH}:${END_SCAN_HEIGHT}:(ow-iw)/2:(oh-ih)/2:black,format=gray`,
    "-f", "rawvideo", "pipe:1"
  ]);
  const frameSize = END_SCAN_WIDTH * END_SCAN_HEIGHT;
  const frameCount = Math.floor(sampled.stdout.length / frameSize);
  if (frameCount < END_SCAN_FPS) return { trimSeconds: 0, duration, reason: "insufficient_samples" };

  const frames = [];
  for (let index = 0; index < frameCount; index += 1) {
    const frame = sampled.stdout.subarray(index * frameSize, (index + 1) * frameSize);
    frames.push({ ...frameStats(frame), motion: index ? meanAbsoluteDifference(frame, sampled.stdout.subarray((index - 1) * frameSize, index * frameSize)) : 0 });
  }

  const minimumStableFrames = Math.max(3, Math.round(END_SCAN_FPS * 0.75));
  let detectedIndex = -1;
  for (let index = 1; index <= frames.length - minimumStableFrames; index += 1) {
    const suffix = frames.slice(index, index + minimumStableFrames);
    const averageMotion = suffix.slice(1).reduce((sum, frame) => sum + frame.motion, 0) / Math.max(1, suffix.length - 1);
    const averageBlack = suffix.reduce((sum, frame) => sum + frame.blackRatio, 0) / suffix.length;
    const abruptTransition = frames[index].motion >= 10;
    const looksLikeEndCard = averageBlack >= 0.58 || averageMotion <= 1.8;
    if (abruptTransition && looksLikeEndCard) {
      detectedIndex = index;
      break;
    }
  }

  if (detectedIndex < 0) return { trimSeconds: 0, duration, reason: "no_promotional_end_card" };
  const detectedAt = scanStart + (detectedIndex / END_SCAN_FPS);
  // End cards costumam ser precedidos por 3-4 s de chamada/contagem da
  // própria fonte. O avanço cobre também essa abertura promocional.
  const leadSeconds = clampCrop(job.auto_trim_lead_seconds, 4.25, 5);
  const cutAt = Math.max(2, detectedAt - leadSeconds);
  const trimSeconds = Math.min(10, Math.max(0, duration - cutAt));
  return { trimSeconds, duration, detectedAt, cutAt, reason: "promotional_end_card" };
}

// 27/09/2026 — Roberto: "quero qualidade de alta definição, não quero mais
// nada opaco". O vídeo da fonte quase sempre é ampliado (720p -> 1080x1920,
// ainda mais depois do recorte de marca d'água): ampliação lanczos + nitidez
// leve compensam o amolecimento da ampliação padrão (bicúbica).
const NITIDEZ = "unsharp=5:5:0.55:3:3:0.0";

// Fundo "moldura de quadro" (FRAME_BG_STOPS, medido pixel a pixel nos 2
// vídeos de referência — ver comentário de REEL_BORDA_MARGEM acima).
// ffmpeg "-loop 1 -i" precisa de um ARQUIVO real no disco (não um buffer),
// por isso salva num temp ao lado do overlay — gerado 1x, cacheado.
let _frameBgPngPath = null;
async function buildFrameBackgroundPng() {
  if (_frameBgPngPath) return _frameBgPngPath;
  const stops = FRAME_BG_STOPS
    .map(([offset, color]) => `<stop offset="${offset}%" stop-color="${color}"/>`)
    .join("\n          ");
  const svg = Buffer.from(`
    <svg width="${WIDTH}" height="${HEIGHT}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="frame" x1="0" y1="0" x2="0" y2="1">
          ${stops}
        </linearGradient>
      </defs>
      <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#frame)"/>
    </svg>`);
  const path = resolve(tmpdir(), `ovc-reel-framebg-${process.pid}.png`);
  await sharp(svg).png().toFile(path);
  _frameBgPngPath = path;
  return path;
}

// 30/11/2026 — Roberto: "o sistema deveria reconhecer quando o video
// capturado tem formato que fica de pé, ou deitado. isso muda completamente
// o layout do template". Detecção de orientação RECONECTADA (probeDimensions,
// já existia, só estava desligada da composição desde 29/11): vídeo
// vertical/quadrado entra em "cover" (recorte central, preenche o
// retângulo 864x1704 por completo — igual aos 2 exemplos reais que ele
// mandou, ambos verticais); vídeo horizontal entra em "contain" (sem
// cortar NADA, encaixado centralizado no topo do retângulo do vídeo —
// nunca testado com exemplo real dele; se não bater com o que ele espera
// pro caso deitado, ajustar quando ele mandar um exemplo).
// fitMode "custom" (reposicionamento livre do rect) e o enquadramento
// automático do Metrópoles continuam DESATIVADOS por ora — eram pensados
// pro frame INTEIRO 1920 de altura e pro fundo preto sólido de antes de
// 17/11/2026, não pra este retângulo reduzido com passe-partout. Nada foi
// apagado, só não são chamados daqui ainda.
//
// 30/11/2026 — Roberto: "se eu estou montando o video assim, é isso
// exatamente que deve entrar na moldura, o sistema ainda está recortanto
// mais, sem eu mandar". Causa raiz real confirmada: sanitizeLayout() nunca
// era chamada aqui dentro — o recorte real SEMPRE usava os defaults fixos
// de watermark_crop_top/bottom/side, que nunca são escritos em lugar
// nenhum do sistema (confirmado via grep no repo inteiro) e por isso
// sempre caem no fallback 16%/2%/4% — ignorando por completo o que o
// editor do admin salva em layout.crop via reels_set_layout. RECONECTADO
// abaixo: quando existe layout manual válido, o recorte real usa EXATAMENTE
// as 4 fraçoes dele (esquerda/topo/direita/baixo, cada lado independente —
// os sliders do editor já permitem cortar só um lado), sem nenhum corte
// extra por cima. Só cai nos defaults de sempre (por orientação) quando
// não existe layout manual válido.
async function runFfmpeg(job, inputPath, overlayPath, outputPath, sourceDims, model) {
  const manualTrim = sanitizeTrim(job.layout?.trim);
  // Com fim escolhido no editor, a detecção automática de encerramento
  // promocional não roda — vale exatamente o trecho que Roberto marcou.
  const endTrim = manualTrim?.fim != null
    ? { trimSeconds: 0, reason: "manual_range" }
    : await detectEndTrim(job, inputPath);
  const inicio = manualTrim?.inicio || 0;
  const fimFonte = manualTrim?.fim != null
    ? manualTrim.fim
    : (endTrim.duration && endTrim.trimSeconds > 0
      ? Math.max(2, endTrim.duration - endTrim.trimSeconds)
      : (endTrim.duration || null));
  const trimmedDuration = fimFonte != null ? Math.max(1, fimFonte - inicio) : null;
  // SEMPRE aplica o teto de 88s (REELS_MAX_DURATION_SECONDS), mesmo sem
  // nenhum end-trim detectado — antes disso, um vídeo-fonte sem end-card
  // promocional (a maioria) nunca tinha nenhum "-t" no ffmpeg e renderizava
  // inteiro, não importa o tamanho.
  const cappedByReelsLimit = trimmedDuration != null && trimmedDuration > REELS_MAX_DURATION_SECONDS;
  const outputDuration = trimmedDuration != null
    ? Math.min(trimmedDuration, REELS_MAX_DURATION_SECONDS)
    : REELS_MAX_DURATION_SECONDS;

  const horizontal = Boolean(sourceDims && sourceDims.width >= sourceDims.height);
  const manualLayout = sanitizeLayout(job.layout);

  // Recorte real do vídeo: layout manual do editor do admin (quando
  // válido) sempre vence, lado a lado, sem nenhum corte extra por cima do
  // que Roberto configurou. Sem layout manual, cai no default de sempre
  // por orientação (vertical: recorte de segurança contra marca d'água/
  // logo de terceiro; horizontal: recorte mais moderado já existente).
  let cropTop, cropBottom, cropLeft, cropRight;
  if (manualLayout) {
    cropTop = manualLayout.crop.t;
    cropBottom = manualLayout.crop.b;
    cropLeft = manualLayout.crop.l;
    cropRight = manualLayout.crop.r;
  } else if (horizontal) {
    const def = containCropRatios(job);
    cropTop = def.cropTop;
    cropBottom = def.cropBottom;
    cropLeft = def.cropSide;
    cropRight = def.cropSide;
  } else {
    cropTop = clampCrop(job.watermark_crop_top, 0.16, 0.25);
    cropBottom = clampCrop(job.watermark_crop_bottom, 0.02, 0.15);
    cropLeft = clampCrop(job.watermark_crop_side, 0.04, 0.15);
    cropRight = cropLeft;
  }
  const cropWidth = 1 - cropLeft - cropRight;
  const cropHeight = 1 - cropTop - cropBottom;
  const cropFilter = `crop=trunc(iw*${cropWidth}/2)*2:trunc(ih*${cropHeight}/2)*2:trunc(iw*${cropLeft}/2)*2:trunc(ih*${cropTop}/2)*2`;

  // "cover": recorte central, preenche VIDEO_WIDTH x VIDEO_HEIGHT por
  // completo (vertical/quadrado — os 2 exemplos reais de Roberto).
  // "contain": sem cortar nada além do recorte de segurança/manual acima,
  // encaixado no topo do retângulo do vídeo, centralizado horizontalmente
  // (vídeo deitado — sem exemplo real ainda).
  let videoFilter = horizontal
    ? `${cropFilter},scale=${VIDEO_WIDTH}:${VIDEO_HEIGHT}:force_original_aspect_ratio=decrease:flags=lanczos,${NITIDEZ},setsar=1,fps=30`
    : `${cropFilter},scale=${VIDEO_WIDTH}:${VIDEO_HEIGHT}:force_original_aspect_ratio=increase:flags=lanczos,crop=${VIDEO_WIDTH}:${VIDEO_HEIGHT},${NITIDEZ},setsar=1,fps=30`;
  let videoOverlayXY = horizontal
    ? `x=${VIDEO_LEFT}+(${VIDEO_WIDTH}-w)/2:y=${VIDEO_TOP}`
    : `x=${VIDEO_LEFT}:y=${VIDEO_TOP}`;

  // 12/11/2026 — borda fininha, parte do layout padrão do OVC (ver
  // REEL_BORDA_COR_PADRAO acima). Sempre a mesma margem/espessura, por
  // cima de TUDO (vídeo + manchete + logo/rodapé) — é a última camada do
  // composite.
  if (model) {
    const rect = manualLayout?.rect || model;
    // 15/12/2026 — 🔴 bug real confirmado: sem edição manual, o recorte de
    // segurança contra marca d'água de terceiro (cropTop/Bottom/Left/Right,
    // já calculado acima por orientação) era completamente IGNORADO —
    // "manualLayout ? cropFilter+"," : """ só incluía o corte quando
    // Roberto editava. Resultado: todo Reel vertical automático (a imensa
    // maioria) saía sem nenhum recorte de segurança. Pra vertical
    // (!model.compact), aplicar sempre é seguro: o scale final
    // (increase+crop pro tamanho exato do rect) nunca distorce, não importa
    // o AR de entrada. Horizontal fica de fora por ora — lá o scale final é
    // um stretch sem crop (rect.w/h já calculado pro AR original sem
    // corte); aplicar o corte aqui mudaria o AR efetivo e distorceria a
    // imagem — corrigir isso exige recalcular rect.w/h a partir das
    // dimensões JÁ cortadas, fora do escopo desta correção.
    const crop = (manualLayout || !model.compact) ? cropFilter + "," : "";
    const scale = manualLayout || !model.compact
      ? `scale=${rect.w}:${rect.h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${rect.w}:${rect.h}`
      : `scale=${rect.w}:${rect.h}:flags=lanczos`;
    videoFilter = `${crop}${scale},${NITIDEZ},setsar=1,fps=30`;
    videoOverlayXY = `x=${rect.x}:y=${rect.y}`;
  }
  const bordaCor = sanitizeBordaCor(job.borda_cor);
  const bordaFilter = `drawbox=x=${REEL_BORDA_MARGEM}:y=${REEL_BORDA_MARGEM}:w=${WIDTH - 2 * REEL_BORDA_MARGEM}:h=${HEIGHT - 2 * REEL_BORDA_MARGEM}:color=${bordaCor}:t=${REEL_BORDA_ESPESSURA}:replace=1`;
  const frameBgPath = model ? art("frame.png") : await buildFrameBackgroundPng();
  const finalBorder = model && !HEX_COLOR.test(job.borda_cor || "") ? "null" : bordaFilter;
  const args = [
    "-hide_banner", "-loglevel", "warning", "-y",
    ...(inicio > 0 ? ["-ss", inicio.toFixed(3)] : []),
    "-i", inputPath,
    "-loop", "1", "-i", overlayPath,
    "-loop", "1", "-i", frameBgPath,
    "-filter_complex",
    // Fundo "moldura de quadro" (gradiente metálico, 3º input) + vídeo
    // cropado/escalado dentro do retângulo reduzido (começa em VIDEO_LEFT/
    // VIDEO_TOP, nunca em 0,0 — é aí que mora a moldura+passe-partout) +
    // template (header/manchete/rodapé/sombra, já transparente fora
    // dessas áreas) por cima + moldura dourada desenhada por último. SEM
    // "shortest=1" nos overlays — já existe "-t" explícito mais abaixo pra
    // truncar a duração; "shortest" com um source "color=" (gerador
    // infinito) nessa combinação específica já se mostrou instável em
    // teste isolado antes desta mudança (vídeo sumindo da composição final
    // sem erro nenhum) — mesmo cuidado agora com o 3º input (loop=1,
    // também infinito).
    `[2:v]scale=${WIDTH}:${HEIGHT}[bg];[0:v]${videoFilter}[video];[bg][video]overlay=${videoOverlayXY}[base];[base][1:v]overlay=0:0:format=auto[comp];[comp]${finalBorder}[out]`,
    "-map", "[out]", "-map", "0:a?",
    ...(outputDuration ? ["-t", outputDuration.toFixed(3)] : []),
    "-c:v", "libx264", "-preset", "medium", "-crf", "16",
    "-maxrate", "12M", "-bufsize", "24M",
    // 20/09/2026 — tentativa anterior (GOP fechado): não resolveu — 2
    // ProcessingFailedError reais foram REPRODUZIDOS de novo em 21/09/2026,
    // ao vivo, com este exato código (já com o GOP fechado abaixo), via
    // teste real (download+render+upload resumível pra Meta, sem publicar).
    // O GOP fechado permanece (é boa prática e não é a causa, mas também
    // não faz mal manter).
    "-x264-params", "scenecut=0:open_gop=0:keyint=60:min-keyint=60",
    // 21/09/2026 — causa real encontrada, com matemática concreta, não
    // suposição: em -level 4.1, 1080x1920@30fps usa 8160 de 8192 MBs/frame
    // (99,6% do teto) e 244.800 de 245.760 MBs/s (99,6% do teto) — margem
    // de só 0,4%. Level 4.1 é tecnicamente compatível (8160<=8192), mas
    // essa margem quase zero é um candidato real e concreto pra rejeição
    // marginal do validador da Meta. Level 5.1 dá folga enorme (28.704
    // MBs/frame e 738.240 MBs/s de margem) sem nenhuma desvantagem —
    // suportado universalmente, inclusive pela própria Meta.
    "-profile:v", "high", "-level", "5.1", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
    "-movflags", "+faststart", "-shortest", outputPath
  ];
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.env.FFMPEG_PATH || "ffmpeg", args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => code === 0
      ? resolvePromise({ ...endTrim, manual_trim: manualTrim, output_duration_seconds: outputDuration, capped_by_reels_limit: cappedByReelsLimit })
      : reject(new Error(`ffmpeg_exit_${code}`)));
  });
}

// 26/09/2026 — enquadramento automático dos vídeos do Metrópoles (Roberto:
// "as manchetes do metropoles ficam na parte inferior e sao bem grandes, o
// template nao está cobrindo tudo"). Quadros reais mostraram que a manchete
// deles é sempre faixa branca com letras pretas, mas a POSIÇÃO varia (em
// uns embaixo, em outros logo abaixo do logo). Detecta essas faixas em
// amostras do vídeo:
//   - faixa embaixo: amplia o vídeo até ela ficar atrás do nosso rodapé
//     preto (y >= 1500) — mesma conta que bate com o ajuste manual que
//     Roberto fez (1,47x no vídeo dos porquinhos);
//   - faixa em cima: corta o topo logo abaixo dela;
//   - faixa no meio, nada achado ou zoom exagerado: não mexe (Roberto ajusta).
// Roberto revisa todo Reel antes de aprovar; isto só poupa o ajuste manual.
const AUTO_RODAPE_Y = 1500;
function detectarFaixasManchete(frames, width, height) {
  const rowsHit = new Float64Array(height);
  const x0 = Math.floor(width * 0.05), x1 = Math.ceil(width * 0.95), span = x1 - x0;
  for (const f of frames) {
    for (let y = 0; y < height; y++) {
      let w = 0, k = 0, runs = 0, prevWhite = false;
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 3, r = f[i], g = f[i + 1], b = f[i + 2];
        const mn = Math.min(r, g, b), mx = Math.max(r, g, b);
        const white = mn >= 225 && mx - mn <= 25;
        if (white) w++;
        else if (mx <= 60) k++;
        if (white && !prevWhite) runs++;
        prevWhite = white;
      }
      if (w / span >= 0.10 && k / span >= 0.01 && runs >= 3) rowsHit[y]++;
    }
  }
  const n = frames.length || 1;
  const on = Array.from(rowsHit, v => v / n >= 0.15);
  const bands = [];
  let s = -1, gap = 0;
  const maxGap = Math.round(height * 0.02);
  for (let y = 0; y <= height; y++) {
    if (y < height && on[y]) { if (s < 0) s = y; gap = 0; continue; }
    if (s < 0) continue;
    gap++;
    if (gap > maxGap || y === height) {
      const e = y - gap;
      if (e - s >= height * 0.03) bands.push({ top: s / height, bottom: (e + 1) / height });
      s = -1; gap = 0;
    }
  }
  return bands.filter(b => b.top >= 0.09);
}

async function amostrarQuadros(inputPath, w, h, max = 24) {
  const { stdout } = await runCapture(process.env.FFMPEG_PATH || "ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-i", inputPath,
    "-vf", `fps=1/2,scale=${w}:${h}`, "-frames:v", String(max),
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
  ]);
  const size = w * h * 3, frames = [];
  for (let o = 0; o + size <= stdout.length; o += size) frames.push(stdout.subarray(o, o + size));
  return frames;
}

async function layoutAutomaticoMetropoles(inputPath, dims) {
  if (!dims || dims.width >= dims.height) return { status: "nao_vertical" };
  const frames = await amostrarQuadros(inputPath, 270, 480);
  if (frames.length < 3) return { status: "sem_quadros" };
  const bands = detectarFaixasManchete(frames, 270, 480);
  if (!bands.length) return { status: "sem_faixa", bands };
  const W = dims.width, H = dims.height;
  const l = 0.04, r = 0.04, b = 0.02;
  let t = 0.16;
  const topo = bands.filter(x => x.bottom <= 0.45);
  const baixo = bands.filter(x => x.top >= 0.5);
  if (bands.some(x => !topo.includes(x) && !baixo.includes(x))) return { status: "faixa_no_meio", bands };
  if (topo.length) t = Math.min(0.45, Math.max(t, ...topo.map(x => x.bottom + 0.01)));
  const cropW = W * (1 - l - r), cropH = H * (1 - t - b);
  let s = Math.max(WIDTH / cropW, HEIGHT / cropH);
  const s0 = s;
  if (baixo.length) {
    const bt = Math.min(...baixo.map(x => x.top));
    s = Math.max(s, AUTO_RODAPE_Y / ((bt - t) * H));
  }
  if (s / s0 > 1.7) return { status: "zoom_exagerado", bands };
  const w = Math.round(cropW * s), h = Math.round(cropH * s);
  let y = 0;
  if (baixo.length) {
    const bt = Math.min(...baixo.map(x => x.top));
    y = Math.round(Math.min(0, AUTO_RODAPE_Y - (bt - t) * H * s));
  }
  if (y + h < HEIGHT) return { status: "nao_cobre_o_quadro", bands };
  const layout = { crop: { l, t: Number(t.toFixed(4)), r, b }, rect: { x: Math.round((WIDTH - w) / 2), y, w, h } };
  return { status: "aplicado", bands, layout };
}

const [jobPath, inputPath, outputPath, overlayPathArg] = process.argv.slice(2);
if (!jobPath || !inputPath || !outputPath) {
  throw new Error("uso: node scripts/render-instagram-reel.mjs job.json input-video output.mp4 [overlay.png]");
}
const payload = JSON.parse(await readFile(jobPath, "utf8"));
const job = payload.job || payload;
if (!job?.title || !job?.source_url) throw new Error("job_invalido");
const overlayPath = overlayPathArg || `${outputPath}.overlay.png`;

// 30/11/2026 — detecção de orientação RECONECTADA (ver comentário de
// runFfmpeg acima): sourceDims agora decide fitMode cover/contain, não é
// mais só diagnóstico.
const sourceDims = await probeDimensions(inputPath);
const model = job.marca === "brasilon" ? null : canvaLayout(sourceDims);
await buildOverlay(job, overlayPath, model);
let endTrim = null;
if (process.env.REEL_OVERLAY_ONLY !== "1") {
  endTrim = await runFfmpeg(job, inputPath, overlayPath, outputPath, sourceDims, model);
}
console.log(JSON.stringify({
  ok: true,
  output: process.env.REEL_OVERLAY_ONLY === "1" ? null : outputPath,
  overlay: overlayPath,
  template_version: job.template_version,
  end_trim: endTrim,
  source_dimensions: sourceDims
}));
