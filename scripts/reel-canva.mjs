import sharp from "sharp";
import { fileURLToPath } from "node:url";

export const art = name => fileURLToPath(new URL("../public/assets/reels-ovc/" + name, import.meta.url));

export function canvaLayout(dim) {
  const compact = dim && dim.width >= dim.height;
  // 15/12/2026 — REVERTIDO: cheguei a trocar isto pra full-bleed (x:0,y:0,
  // w:1080,h:1920) achando, por leitura rápida da referência 4.mp4, que o
  // vídeo ia de ponta a ponta. Reconferido com crop em alta resolução da
  // própria referência: existe sim moldura dourada fina + margem branca
  // (passe-partout) ao redor do vídeo, proporção bem próxima deste
  // retângulo original (108,108,864,1704 ≈ 10%/5,6% de inset). O
  // janelamento já estava correto — não era isso que o Roberto via de
  // errado. Mantido como estava.
  if (!compact) return { compact: false, x: 108, y: 108, w: 864, h: 1704, titleX: 146, titleY: 878, titleW: 788, pad: 22, size: 40, line: 67 };
  const scale = Math.min(864 / dim.width, 604 / dim.height);
  const even = n => Math.max(2, Math.round(n / 2) * 2);
  const w = even(dim.width * scale), h = even(dim.height * scale);
  return { compact: true, x: (1080 - w) / 2, y: 390, w, h, titleX: 108, titleY: 390 + h + 22, titleW: 864, pad: 2, size: 41, line: 64 };
}

// Per-word rasters give the justified lines of the Canva design while allowing
// individual accents. Only the automatic headline uses this typesetting.
export async function canvaTitle(title, layout, escapeXml) {
  const words = title.toLocaleUpperCase("pt-BR").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const { titleW, titleX, titleY, size, line, pad, compact } = layout;
  const available = titleW - 2 * pad;
  const rows = [[]];
  let used = 0;
  for (const [index, word] of words.entries()) {
    // 15/12/2026 — destaque agora em AMBAS orientações (referências reais 3 e 4
    // mostram vermelho deitado e em pé), cor igual ao Feed (#FF1A1A). Só OVC:
    // este caminho nunca roda pra Brasil ON (model=null quando marca==="brasilon").
    const highlight = index === words.length - 1;
    const input = await sharp({text:{text:'<span foreground="' + (highlight ? "#FF1A1A" : "#000000") + '">' + escapeXml(word) + '</span>', font:"Open Sans Bold " + size, fontfile:art("OpenSans-Bold.ttf"), rgba:true, dpi:72}}).png().toBuffer();
    let glyph = await sharp(input).metadata();
    const raster = glyph.width > available ? await sharp(input).resize({width:available}).png().toBuffer() : input;
    if (raster !== input) glyph = await sharp(raster).metadata();
    const gap = Math.round(size * 0.36);
    if (used && used + gap + glyph.width > available) { rows.push([]); used = 0; }
    rows.at(-1).push({input:raster, width:glyph.width, height:glyph.height, descent:/[,;ÇQ]/u.test(word) ? Math.round(size * 0.12) : 0});
    used += (used ? gap : 0) + glyph.width;
  }
  const height = rows.length * line + (compact ? -8 : 10);
  const top = Math.max(0, Math.min(titleY, 1500 - height));
  // 15/12/2026 — fundo branco (era "#ffed00", amarelo) pra bater com as
  // referências reais 3 e 4 (Roberto). Só OVC, mesmo motivo do destaque acima.
  const layers = [{input:await sharp({create:{width:titleW,height,channels:4,background:"#ffffff"}}).png().toBuffer(),left:titleX,top}];
  rows.forEach((row,i)=>{
    const width = row.reduce((sum,w)=>sum+w.width,0);
    const space = row.length === 1 || (i === rows.length - 1 && width < available * 0.75) ? Math.round(size*0.27) : (available-width)/(row.length-1);
    let x=titleX+pad;
    for(const word of row){
      const baseline=top+i*line+(compact ? 43 : 54);
      layers.push({input:word.input,left:Math.round(x),top:baseline-word.height+word.descent});
      x += word.width+space;
    }
  });
  return layers;
}
