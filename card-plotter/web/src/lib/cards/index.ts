import { buildGcode } from "./gcode";
import { imageToStrokes, sanitizeImages, SIDE_IMAGE_BUDGET_S, type GrayRaster } from "./image";
import { layoutCard, type LayoutResult } from "./layout";
import { parseMarkdown } from "./markdown";
import { strokesToCardFrame } from "./orientation";
import { sanitizeSettings, type CardSettings } from "./settings";
import type { CardDoc, Stroke } from "./types";

export * from "./types";
export * from "./settings";
export { parseMarkdown, splitAlignment, joinAlignment } from "./markdown";
export { cardSurfaceCss } from "./screen-css";
export { CARD_FONTS, CARD_FONT_IDS, getCardFont, type CardFont, type CardFontId } from "./font";
export { layoutCard, type LayoutResult } from "./layout";
export { buildGcode, type BuiltGcode } from "./gcode";
export * from "./calibration";
export * from "./test-pattern";
export * from "./image";
export * from "./wake";
export { pageToCard, strokesToCardFrame } from "./orientation";

export interface ImageInfo {
  id: string;
  /** The working copy was not found (deleted or not yours), so nothing is drawn for it. */
  missing: boolean;
  strokes: number;
  lengthMm: number;
  seconds: number;
  /** Simplified to fit the time budget. */
  capped: boolean;
}

export interface SidePreview extends LayoutResult {
  markdown: string;
  /** One entry per placed picture. */
  images: ImageInfo[];
  /** Pen strokes of the pictures only (the text strokes are in `strokes` before these). */
  pictureStrokes: Stroke[];
}

export type RasterLookup = Record<string, GrayRaster | undefined>;

/**
 * Lay out each side from its markdown, then add the pen strokes of its pictures (page frame, clipped to the
 * margin window). This is exactly what buildGcode will draw. `rasters` holds the grayscale working copies by id.
 */
export function previewCard(docs: CardDoc[], input?: Partial<CardSettings>, rasters: RasterLookup = {}): { sides: SidePreview[]; settings: CardSettings } {
  const settings = sanitizeSettings(input);
  return {
    settings,
    sides: docs.map((d) => {
      const lay = layoutCard(parseMarkdown(d.markdown), settings);
      const images = sanitizeImages(d.images);
      const m = settings.margin + 0.001; // keeps rounding inside the card even with a 0 margin
      const window = { x0: m, y0: m, x1: lay.page.w - m, y1: lay.page.h - m };
      const infos: ImageInfo[] = [];
      const strokes = lay.strokes.slice();
      for (const img of images) {
        const raster = rasters[img.id];
        if (!raster) {
          infos.push({ id: img.id, missing: true, strokes: 0, lengthMm: 0, seconds: 0, capped: false });
          continue;
        }
        const last = strokes.length ? strokes[strokes.length - 1] : null;
        const res = imageToStrokes(raster, img, settings, window, SIDE_IMAGE_BUDGET_S / images.length, last ? last[last.length - 1] : [window.x0, window.y0]);
        strokes.push(...res.strokes);
        infos.push({ id: img.id, missing: false, strokes: res.strokes.length, lengthMm: res.lengthMm, seconds: res.seconds, capped: res.capped });
      }
      return { markdown: d.markdown, ...lay, strokes, images: infos, pictureStrokes: strokes.slice(lay.strokes.length) };
    }),
  };
}

/** Markdown (and pictures) for one or two sides to G-code. Throws if any side overflows unless allowOverflow. */
export function buildCardGcode(docs: CardDoc[], input?: Partial<CardSettings>, opts: { allowOverflow?: boolean; rasters?: RasterLookup } = {}) {
  const { sides, settings } = previewCard(docs, input, opts.rasters);
  sides.forEach((sd, i) => {
    const name = i === 0 ? "front" : "back";
    if (sd.images.some((im) => im.missing)) throw new Error(`A picture on the ${name} is no longer available. Remove it and add it again`);
    if (!opts.allowOverflow) {
      if (sd.overflow) throw new Error(`The ${name} text does not fit on the card (starting at "${sd.droppedPreview}")`);
      if (sd.strokes.length === 0) throw new Error(`The ${name} is empty`);
    }
  });
  const strokes: Stroke[][] = sides.map((sd) => strokesToCardFrame(sd.strokes, settings));
  return { ...buildGcode(strokes, settings), previews: sides };
}

/** SVG path data for strokes, in card mm. */
export function strokesToPath(strokes: Stroke[]): string {
  return strokes
    .map((st) => st.map((p, i) => `${i === 0 ? "M" : "L"}${p[0]} ${p[1]}`).join(" ") + (st.length === 1 ? ` L${st[0][0]} ${st[0][1]}` : ""))
    .join(" ");
}
