import { lazy, Suspense, useMemo, useState } from "react";
import { AlertTriangle, Download, Plus, Save, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { NativeSelect } from "@/components/ui/native-select";
import {
  buildCardGcode, buildTestPatternGcode, buildTestPattern, CARD_FONT_IDS, CARD_FONTS, DEFAULT_SETTINGS, MAX_IMAGES_PER_SIDE, previewCard, sanitizeImages, sanitizeSettings, strokesToPath,
  type CardImage, type CardSettings, type GrayRaster,
} from "@/lib/cards";
import { make3mf } from "@/lib/threemf";
import { cardThumbnail } from "@/lib/thumbnail";
import { fileToGray } from "@/lib/decode-image";
import { loadDesigns, loadRasters, loadSettings, pickLayout, saveDesigns, saveSettings, type Design } from "@/lib/storage";
import { MachineSettings } from "@/components/machine-settings";

// The rich-text editor (TipTap + ProseMirror) loads after the page is interactive.
const CardEditor = lazy(() => import("@/components/cards/card-editor").then((m) => ({ default: m.CardEditor })));

type Status = { kind: "ok" | "error"; text: string } | null;

const safeName = (t: string, fallback: string) =>
  t.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || fallback;

function saveFile(name: string, bytes: Uint8Array | string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function App() {
  const [tab, setTabState] = useState<"editor" | "calibration">(() =>
    typeof location !== "undefined" && location.hash === "#calibration" ? "calibration" : "editor");
  const setTab = (t: "editor" | "calibration") => {
    setTabState(t);
    history.replaceState(null, "", t === "calibration" ? "#calibration" : location.pathname + location.search);
  };
  const [status, setStatus] = useState<Status>(null);
  const [settingsIn, setSettingsIn] = useState<CardSettings>(loadSettings);
  const [designs, setDesigns] = useState<Design[]>(loadDesigns);
  const [rasters, setRasters] = useState<Record<string, GrayRaster>>({});
  const [designId, setDesignId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [frontImgs, setFrontImgs] = useState<CardImage[]>([]);
  const [backImgs, setBackImgs] = useState<CardImage[]>([]);
  const [twoSided, setTwoSided] = useState(false);
  const [side, setSide] = useState<"front" | "back">("front");
  const [version, setVersion] = useState(0);
  const [uploading, setUploading] = useState(false);

  const settings = useMemo(() => sanitizeSettings(settingsIn), [settingsIn]);
  const ok = (text: string) => setStatus({ kind: "ok", text });
  const fail = (text: string) => setStatus({ kind: "error", text });

  const changeSettings = (patch: Partial<CardSettings>) => {
    const next = sanitizeSettings({ ...settings, ...patch });
    setSettingsIn(next);
    if (!saveSettings(next)) fail("This browser would not store your settings (storage is full or blocked).");
  };

  const preview = useMemo(
    () => previewCard(twoSided ? [{ markdown: front, images: frontImgs }, { markdown: back, images: backImgs }] : [{ markdown: front, images: frontImgs }], settings, rasters),
    [front, back, frontImgs, backImgs, twoSided, settings, rasters]
  );
  const activeSide = twoSided && side === "back" ? 1 : 0;
  const empty = preview.sides.some((s) => s.strokes.length === 0);
  const overflow = preview.sides.some((s) => s.overflow);

  const addPictures = async (files: File[], at?: { x: number; y: number }) => {
    const setImgs = activeSide === 1 ? setBackImgs : setFrontImgs;
    let count = (activeSide === 1 ? backImgs : frontImgs).length;
    const page = preview.sides[activeSide].page;
    const m = settings.margin;
    setUploading(true);
    try {
      for (const file of files) {
        if (count >= MAX_IMAGES_PER_SIDE) {
          fail(`A side can hold ${MAX_IMAGES_PER_SIDE} pictures.`);
          break;
        }
        let raster: GrayRaster;
        try {
          raster = await fileToGray(file);
        } catch (e) {
          fail(`${file.name || "That file"} ${(e as Error).message}.`);
          continue;
        }
        const id = crypto.randomUUID();
        const winW = page.w - 2 * m, winH = page.h - 2 * m;
        const scale = Math.min((winW * 0.6) / raster.w, (winH * 0.9) / raster.h);
        const w = Math.round(raster.w * scale * 10) / 10, h = Math.round(raster.h * scale * 10) / 10;
        const cx = Math.min(page.w - m - w / 2, Math.max(m + w / 2, at?.x ?? page.w / 2));
        const cy = Math.min(page.h - m - h / 2, Math.max(m + h / 2, at?.y ?? page.h / 2));
        setRasters((cur) => ({ ...cur, [id]: raster }));
        setImgs((cur) => [...cur, { id, x: Math.round((cx - w / 2) * 10) / 10, y: Math.round((cy - h / 2) * 10) / 10, w, h, style: "outline", detail: 50 }]);
        count++;
      }
    } finally {
      setUploading(false);
    }
  };

  const reset = () => {
    setDesignId(null);
    setTitle("");
    setFront("");
    setBack("");
    setFrontImgs([]);
    setBackImgs([]);
    setTwoSided(false);
    setSide("front");
    setVersion((v) => v + 1);
  };

  const persist = (next: Design[], r: Record<string, GrayRaster>) => {
    setDesigns(next);
    if (!saveDesigns(next, r)) fail("This browser would not store the card (storage is full or blocked). Download it instead.");
    return true;
  };

  const save = () => {
    const id = designId ?? crypto.randomUUID();
    const d: Design = {
      id,
      title: title.trim() || "Untitled card",
      front,
      back: twoSided ? back : null,
      frontImages: sanitizeImages(frontImgs),
      backImages: twoSided ? sanitizeImages(backImgs) : [],
      layout: pickLayout(settings),
      updated: Date.now(),
    };
    persist([d, ...designs.filter((x) => x.id !== id)], rasters);
    setDesignId(id);
    if (!title.trim()) setTitle(d.title);
    ok(`Saved "${d.title}" in this browser.`);
  };

  const open = (d: Design) => {
    setDesignId(d.id);
    setTitle(d.title);
    setFront(d.front);
    setBack(d.back ?? "");
    setFrontImgs(d.frontImages);
    setBackImgs(d.backImages);
    setTwoSided(d.back !== null);
    setSide("front");
    setRasters((cur) => ({ ...cur, ...loadRasters([...d.frontImages, ...d.backImages].map((i) => i.id)) }));
    changeSettings(d.layout);
    setVersion((v) => v + 1);
    setTab("editor");
  };

  const remove = (d: Design) => {
    if (!window.confirm(`Delete "${d.title}"? This cannot be undone.`)) return;
    persist(designs.filter((x) => x.id !== d.id), rasters);
    if (designId === d.id) reset();
    ok(`Deleted "${d.title}".`);
  };

  /** Build the G-code, then hand it over as .gcode.3mf or .gcode. */
  const download = async (kind: "3mf" | "gcode", what: "card" | "calibration") => {
    try {
      let gcode: string, minutes: number, thumbStrokes;
      if (what === "calibration") {
        const b = buildTestPatternGcode(settings);
        gcode = b.gcode;
        minutes = b.estimatedMinutes;
        thumbStrokes = b.pattern.strokes;
      } else {
        const b = buildCardGcode(twoSided ? [{ markdown: front, images: frontImgs }, { markdown: back, images: backImgs }] : [{ markdown: front, images: frontImgs }], settings, { rasters });
        gcode = b.gcode;
        minutes = b.estimatedMinutes;
        thumbStrokes = b.previews[0].strokes;
      }
      const base = what === "calibration" ? "calibration-card" : safeName(title, "card");
      const bytes = new TextEncoder().encode(gcode);
      if (kind === "gcode") saveFile(`${base}.gcode`, bytes, "text/plain");
      else {
        const thumb = await cardThumbnail(thumbStrokes, what === "calibration" ? { ...settings, orientation: "landscape" } : settings).catch(() => undefined);
        saveFile(`${base}.gcode.3mf`, make3mf(bytes, minutes * 60, thumb), "application/octet-stream");
      }
      ok(`Downloaded ${base}.${kind === "3mf" ? "gcode.3mf" : "gcode"} (about ${minutes} min to draw).`);
    } catch (e) {
      fail((e as Error).message);
    }
  };

  const sideName = twoSided ? (side === "back" ? "back" : "front") : "card";
  const ap = preview.sides[activeSide];
  const pattern = useMemo(() => buildTestPattern(settings), [settings]);

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <header className="flex flex-wrap items-center gap-3">
        <a href="../" className="text-sm text-muted-foreground underline-offset-4 hover:underline">Back to project</a>
        <h1 className="text-lg font-semibold">Index card plotter</h1>
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList aria-label="Page">
            <TabsTrigger value="editor">Card editor</TabsTrigger>
            <TabsTrigger value="calibration">Calibration card</TabsTrigger>
          </TabsList>
        </Tabs>
        <p className="ml-auto text-xs text-muted-foreground">Everything stays in this browser. Nothing is uploaded.</p>
      </header>

      {status && (
        <p role="status" className={cn("rounded-md border px-3 py-2 text-sm", status.kind === "error" ? "border-destructive/50 bg-destructive/10" : "border-border bg-muted/50")}>
          {status.text}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-4">
          {tab === "editor" ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Card name" aria-label="Card name" className="min-w-0 flex-1" />
                <Button variant="outline" size="sm" onClick={reset}><Plus />New</Button>
                <Button variant="outline" size="sm" onClick={save} disabled={!front.trim() && frontImgs.length === 0}><Save />Save</Button>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={twoSided}
                  onClick={() => {
                    setTwoSided(!twoSided);
                    setSide("front");
                    setVersion((v) => v + 1);
                  }}
                  className="flex items-center gap-2 text-sm"
                >
                  <span className={cn("relative h-5 w-9 rounded-full border border-border transition-colors", twoSided ? "bg-primary" : "bg-muted")}>
                    <span className={cn("absolute top-0.5 size-3.5 rounded-full bg-white shadow transition-all", twoSided ? "left-[18px]" : "left-0.5")} />
                  </span>
                  Two-sided
                </button>
                {twoSided && <span className="text-xs text-muted-foreground">The printer pauses so you can flip the card.</span>}
              </div>

              <Suspense fallback={<div className="h-72 animate-pulse rounded-lg border border-border bg-muted/40" aria-hidden />}>
                <CardEditor
                  key={`${version}-${activeSide}`}
                  label={twoSided ? (side === "back" ? "Back of the card" : "Front of the card") : "Card text"}
                  value={activeSide === 1 ? back : front}
                  onChange={activeSide === 1 ? setBack : setFront}
                  settings={preview.settings}
                  side={ap}
                  images={activeSide === 1 ? backImgs : frontImgs}
                  rasters={rasters}
                  onImages={activeSide === 1 ? setBackImgs : setFrontImgs}
                  onAddFiles={addPictures}
                  uploading={uploading}
                  header={
                    <div className="flex flex-wrap items-center gap-3">
                      {twoSided && (
                        <Tabs value={side} onValueChange={(v) => { setSide(v as "front" | "back"); setVersion((x) => x + 1); }}>
                          <TabsList>
                            <TabsTrigger value="front">Front</TabsTrigger>
                            <TabsTrigger value="back">Back</TabsTrigger>
                          </TabsList>
                        </Tabs>
                      )}
                      <NativeSelect value={settings.font} onChange={(e) => changeSettings({ font: e.target.value as CardSettings["font"] })} aria-label="Pen font" className="w-40">
                        {CARD_FONT_IDS.map((id) => <option key={id} value={id}>{CARD_FONTS[id].label}</option>)}
                      </NativeSelect>
                      <Tabs value={settings.valign} onValueChange={(v) => changeSettings({ valign: v as CardSettings["valign"] })}>
                        <TabsList aria-label="Where the text sits on the card">
                          <TabsTrigger value="top">Top</TabsTrigger>
                          <TabsTrigger value="middle">Middle</TabsTrigger>
                          <TabsTrigger value="bottom">Bottom</TabsTrigger>
                        </TabsList>
                      </Tabs>
                      <Tabs value={settings.orientation} onValueChange={(v) => changeSettings({ orientation: v as CardSettings["orientation"] })}>
                        <TabsList aria-label="Card orientation">
                          <TabsTrigger value="landscape">Landscape</TabsTrigger>
                          <TabsTrigger value="portrait">Portrait</TabsTrigger>
                        </TabsList>
                      </Tabs>
                    </div>
                  }
                />
              </Suspense>
              {ap.overflow && (
                <p role="alert" className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
                  <span>
                    The {sideName} text does not fit on the card. {ap.droppedLines} line{ap.droppedLines === 1 ? "" : "s"} would be left off, starting at &ldquo;{ap.droppedPreview}&rdquo;. Shorten it or use a smaller size.
                  </span>
                </p>
              )}
              {ap.unsupported.length > 0 && (
                <p className="text-xs text-muted-foreground">The pen font cannot draw {ap.unsupported.map((c) => `"${c}"`).join(", ")}; it will print as a question mark.</p>
              )}
              {twoSided && preview.sides.some((sd, i) => sd.overflow && i !== activeSide) && (
                <p className="text-sm text-amber-600">The {activeSide === 0 ? "back" : "front"} text does not fit. Switch tabs to see it.</p>
              )}

              <section className="space-y-2">
                <h2 className="text-xs uppercase tracking-wide text-muted-foreground">Saved cards (in this browser)</h2>
                {designs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing saved yet. To rename a card, change its name above and press Save.</p>
                ) : (
                  <ul className="divide-y divide-border rounded-md border border-border">
                    {designs.map((d) => (
                      <li key={d.id} className={cn("flex items-center gap-3 px-3 py-2 text-sm", d.id === designId && "bg-muted/60")}>
                        <span className="min-w-0 flex-1 truncate">{d.title}{d.back !== null ? " (two-sided)" : ""}</span>
                        <Button variant="ghost" size="sm" onClick={() => open(d)}>Open</Button>
                        <Button variant="ghost" size="sm" onClick={() => remove(d)} aria-label={`Delete ${d.title}`}><Trash2 />Delete</Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : (
            <section className="space-y-4">
              <h2 className="text-base font-semibold">Calibration card</h2>
              <p className="text-sm text-muted-foreground">
                Prints a rectangle exactly 5 mm inside each card edge, a small cross at the card centre, and the word BACK near the edge toward the printer&rsquo;s rear.
                It uses the same homing, probe and pen pause as a normal card, with your machine settings.
              </p>
              <svg viewBox={`-3 -3 ${settings.card_w + 6} ${settings.card_h + 6}`} className="mx-auto w-full max-w-xl rounded-sm border border-border bg-[#faf7f0]" role="img" aria-label="Preview of the calibration card">
                <rect x={0} y={0} width={settings.card_w} height={settings.card_h} fill="#faf7f0" stroke="#b9b2a2" strokeWidth={0.3} />
                <path d={strokesToPath(pattern.strokes)} fill="none" stroke="#1d2433" strokeWidth={0.4} strokeLinecap="round" strokeLinejoin="round" />
                <text x={settings.card_w / 2} y={-0.8} fontSize={2.4} textAnchor="middle" fill="#6b7280">rear of the printer</text>
                <text x={settings.card_w / 2} y={settings.card_h + 2.4} fontSize={2.4} textAnchor="middle" fill="#6b7280">front, toward you</text>
              </svg>
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={() => download("3mf", "calibration")}><Download />Download .gcode.3mf (SD card / Bambu Studio)</Button>
                <Button variant="outline" onClick={() => download("gcode", "calibration")}><Download />.gcode</Button>
              </div>
              <div className="rounded-md border border-border p-3 text-sm">
                <p className="font-medium">Adjusting the card centre</p>
                <p className="mt-1 text-muted-foreground">
                  Measure the gap between the drawn rectangle and each card edge. If the left gap is L and the right gap is R, change card centre X by (R &minus; L) / 2.
                  If the front gap (toward you) is F and the back gap is B, change card centre Y by (B &minus; F) / 2.
                  Print again until all four gaps are 5 mm.
                </p>
                <p className="mt-2 text-xs text-muted-foreground">
                  Example: the left gap is 7 and the right gap is 3, so the drawing is shifted right. (3 &minus; 7) / 2 = &minus;2, so lower card centre X by 2.
                </p>
              </div>
            </section>
          )}
        </div>

        <aside className="space-y-4">
          {tab === "editor" && (
            <div className="space-y-2 rounded-md border border-border p-3">
              <Button className="w-full whitespace-normal" onClick={() => download("3mf", "card")} disabled={overflow || empty}>
                <Download />Download .gcode.3mf (SD card / Bambu Studio)
              </Button>
              <Button className="w-full" variant="outline" onClick={() => download("gcode", "card")} disabled={overflow || empty}>
                <Download />.gcode
              </Button>
              <p className="text-xs text-muted-foreground">
                The print pauses over the card so you can lower the pen by hand, then resume on the printer screen.
              </p>
            </div>
          )}
          <MachineSettings settings={settings} onChange={changeSettings} onReset={() => changeSettings({ ...DEFAULT_SETTINGS, font: settings.font, valign: settings.valign, orientation: settings.orientation })} />
        </aside>
      </div>
    </div>
  );
}
