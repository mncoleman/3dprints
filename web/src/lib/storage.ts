import { decodeRaster, encodeRaster, sanitizeImages, sanitizeSettings, type CardImage, type CardSettings, type GrayRaster } from "@/lib/cards";

// Everything lives in this browser's localStorage. Nothing is sent anywhere.

const SETTINGS_KEY = "card-plotter:settings";
const DESIGNS_KEY = "card-plotter:designs";
const RASTERS_KEY = "card-plotter:rasters";

export interface Design {
  id: string;
  title: string;
  front: string;
  back: string | null;
  frontImages: CardImage[];
  backImages: CardImage[];
  layout: Pick<CardSettings, "font" | "valign" | "orientation">;
  updated: number;
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // storage full or blocked
  }
}

export const loadSettings = (): CardSettings => sanitizeSettings(read<Record<string, unknown>>(SETTINGS_KEY, {}));
export const saveSettings = (s: CardSettings) => write(SETTINGS_KEY, s);

export function loadDesigns(): Design[] {
  const list = read<Design[]>(DESIGNS_KEY, []);
  return Array.isArray(list)
    ? list.map((d) => ({ ...d, frontImages: sanitizeImages(d.frontImages), backImages: sanitizeImages(d.backImages), layout: pickLayout(sanitizeSettings(d.layout)) }))
    : [];
}

export const pickLayout = (s: CardSettings): Design["layout"] => ({ font: s.font, valign: s.valign, orientation: s.orientation });

function toB64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** The grayscale copies of the pictures in the given designs, by picture id. */
export function loadRasters(ids: string[]): Record<string, GrayRaster> {
  const stored = read<Record<string, string>>(RASTERS_KEY, {});
  const out: Record<string, GrayRaster> = {};
  for (const id of ids) {
    try {
      const r = stored[id] ? decodeRaster(fromB64(stored[id])) : null;
      if (r) out[id] = r;
    } catch {
      /* skip a damaged entry */
    }
  }
  return out;
}

/** Saves the design list and the pictures it uses (pictures no design uses are dropped). Returns false if the browser refused. */
export function saveDesigns(designs: Design[], rasters: Record<string, GrayRaster>): boolean {
  const used = new Set(designs.flatMap((d) => [...d.frontImages, ...d.backImages].map((i) => i.id)));
  const keep: Record<string, string> = {};
  for (const id of used) if (rasters[id]) keep[id] = toB64(encodeRaster(rasters[id]));
  return write(RASTERS_KEY, keep) && write(DESIGNS_KEY, designs);
}
