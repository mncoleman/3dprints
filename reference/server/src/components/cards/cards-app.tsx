"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Plus, Printer, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
// The rich-text editor (TipTap + ProseMirror, ~570 KB of JS) loads after the page is
// interactive: the status, saved cards and settings render and respond without waiting for it.
const CardEditor = dynamic(
  () => import("@/components/cards/card-editor").then((m) => m.CardEditor),
  {
    ssr: false,
    loading: () => <div className="h-72 animate-pulse rounded-lg border border-border bg-muted/40" aria-hidden />,
  }
);
import {
  CARD_FONT_IDS, CARD_FONTS, DEFAULT_SETTINGS, decodeRaster, MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGES_PER_SIDE, previewCard, sanitizeImages, sanitizeSettings,
  type CardImage, type CardSettings, type GrayRaster,
} from "@/lib/cards";

interface Design {
  id: string;
  title: string;
  doc: { markdown: string; images?: CardImage[] };
  doc_back: { markdown: string; images?: CardImage[] } | null;
  settings: Partial<CardSettings>;
  updated_at: string;
}
interface Job {
  id: string;
  title: string;
  sides: number;
  state: string;
  message: string | null;
  progress: number;
  created_at: string;
  /** Only on the response to sending a card. */
  estimated_minutes?: number;
}
interface Bridge {
  online: boolean;
  last_seen_at: string | null;
  printer_status: Record<string, unknown> | null;
}

const STATE_LABEL: Record<string, string> = {
  queued: "Waiting",
  claimed: "Picked up",
  uploading: "Sending",
  printing: "Writing",
  paused: "Paused",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};
const STATE_DOT: Record<string, string> = {
  queued: "bg-muted-foreground",
  claimed: "bg-sky-400",
  uploading: "bg-sky-400",
  printing: "bg-amber-400",
  paused: "bg-amber-400",
  done: "bg-emerald-500",
  failed: "bg-red-500",
  cancelled: "bg-muted-foreground/50",
};
const FINISHED = ["done", "failed", "cancelled"];
const SETTINGS_KEY = "cards-settings";

function loadSettings(): Partial<CardSettings> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function NumField({ label, value, step = 0.5, onChange }: { label: string; value: number; step?: number; onChange: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Input
        type="number"
        inputMode="decimal"
        step={step}
        value={text ?? String(value)}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value !== "" && Number.isFinite(n)) onChange(n);
        }}
        onBlur={() => setText(null)}
      />
    </div>
  );
}

export function CardsApp() {
  const qc = useQueryClient();
  const [designId, setDesignId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [frontImgs, setFrontImgs] = useState<CardImage[]>([]);
  const [backImgs, setBackImgs] = useState<CardImage[]>([]);
  const [uploading, setUploading] = useState(false);
  const [twoSided, setTwoSided] = useState(false);
  const [side, setSide] = useState<"front" | "back">("front");
  const [settingsIn, setSettingsIn] = useState<Partial<CardSettings>>(loadSettings);
  const [version, setVersion] = useState(0);
  const [showSetup, setShowSetup] = useState(false);

  const settings = useMemo(() => sanitizeSettings(settingsIn), [settingsIn]);
  const setSetting = <K extends keyof CardSettings>(k: K, v: CardSettings[K]) => {
    // Changing the homing mode resets the probe point to that mode's default.
    const next: Partial<CardSettings> = { ...settings, [k]: v };
    if (k === "homing_mode") {
      delete next.probe_x;
      delete next.probe_y;
    }
    const clean = sanitizeSettings(next);
    setSettingsIn(clean);
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(clean));
  };

  const sides = twoSided ? 2 : 1;
  // The grayscale working copy of every picture on the card, fetched once and kept (the server never sends it twice).
  const imageIds = useMemo(() => [...new Set([...frontImgs, ...(twoSided ? backImgs : [])].map((i) => i.id))], [frontImgs, backImgs, twoSided]);
  const rasters = useQueries({
    queries: imageIds.map((id) => ({
      queryKey: ["cards-image", id],
      queryFn: async (): Promise<GrayRaster> => {
        const res = await fetch(`/api/cards/images/${id}`);
        const raster = res.ok ? decodeRaster(new Uint8Array(await res.arrayBuffer())) : null;
        if (!raster) throw new Error("Picture not available");
        return raster;
      },
      staleTime: Infinity,
      retry: false,
    })),
    combine: (results) => Object.fromEntries(results.map((r, i) => [imageIds[i], r.data])) as Record<string, GrayRaster | undefined>,
  });
  const loadingPictures = imageIds.some((id) => !rasters[id]);
  const preview = useMemo(
    () => previewCard(twoSided ? [{ markdown: front, images: frontImgs }, { markdown: back, images: backImgs }] : [{ markdown: front, images: frontImgs }], settings, rasters),
    [front, back, frontImgs, backImgs, twoSided, settings, rasters]
  );
  const activeSide = twoSided && side === "back" ? 1 : 0;
  const empty = preview.sides.some((s) => s.strokes.length === 0) || loadingPictures;
  const overflow = preview.sides.some((s) => s.overflow);

  /** Upload dropped or chosen files and place each on the active side, centred where it was dropped. */
  const addPictures = async (files: File[], at?: { x: number; y: number }) => {
    const setImgs = activeSide === 1 ? setBackImgs : setFrontImgs;
    let count = (activeSide === 1 ? backImgs : frontImgs).length;
    const page = preview.sides[activeSide].page;
    const m = settings.margin;
    setUploading(true);
    try {
      for (const file of files) {
        if (count >= MAX_IMAGES_PER_SIDE) {
          toast.error(`A side can hold ${MAX_IMAGES_PER_SIDE} pictures`);
          break;
        }
        if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
          toast.error(`${file.name || "That file"} is not a PNG, JPEG or WebP picture`);
          continue;
        }
        if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
          toast.error(`${file.name || "That picture"} is over 8 MB`);
          continue;
        }
        const res = await fetch("/api/cards/images", { method: "POST", headers: { "Content-Type": file.type }, body: file });
        const json = (await res.json().catch(() => null)) as { id?: string; w?: number; h?: number; error?: string } | null;
        if (!res.ok || !json?.id || !json.w || !json.h) {
          toast.error(json?.error ?? `Could not add ${file.name || "that picture"}`);
          continue;
        }
        // Fit inside the margins, then centre on the drop point (or the card) and keep it inside.
        const winW = page.w - 2 * m, winH = page.h - 2 * m;
        const scale = Math.min((winW * 0.6) / json.w, (winH * 0.9) / json.h);
        const w = Math.round(json.w * scale * 10) / 10, h = Math.round(json.h * scale * 10) / 10;
        const cx = Math.min(page.w - m - w / 2, Math.max(m + w / 2, at?.x ?? page.w / 2));
        const cy = Math.min(page.h - m - h / 2, Math.max(m + h / 2, at?.y ?? page.h / 2));
        const img: CardImage = { id: json.id, x: Math.round((cx - w / 2) * 10) / 10, y: Math.round((cy - h / 2) * 10) / 10, w, h, style: "outline", detail: 50 };
        setImgs((cur) => [...cur, img]);
        count++;
      }
    } catch {
      toast.error("Could not add the picture. Check the connection and try again");
    } finally {
      setUploading(false);
    }
  };

  const bridge = useQuery<Bridge>({ queryKey: ["cards-status"], queryFn: () => api("/api/cards/status"), refetchInterval: 5000 });
  const jobs = useQuery<Job[]>({ queryKey: ["cards-jobs"], queryFn: () => api("/api/cards/jobs"), refetchInterval: 4000 });
  const calibration = useQuery<{ saved: { card_cx: number; card_cy: number } | null }>({
    queryKey: ["cards-calibration-saved"],
    queryFn: () => api("/api/cards/calibration"),
  });
  const designs = useQuery<Design[]>({ queryKey: ["cards-designs"], queryFn: () => api("/api/cards/designs") });

  const body = () => ({
    title: title.trim() || undefined,
    front,
    back: twoSided ? back : null,
    front_images: sanitizeImages(frontImgs),
    back_images: twoSided ? sanitizeImages(backImgs) : [],
    settings,
  });

  const save = useMutation({
    mutationFn: () =>
      designId
        ? api<Design>(`/api/cards/designs/${designId}`, { method: "PATCH", body: JSON.stringify(body()) })
        : api<Design>("/api/cards/designs", { method: "POST", body: JSON.stringify(body()) }),
    onSuccess: (d) => {
      setDesignId(d.id);
      if (!title.trim()) setTitle(d.title);
      toast.success("Card saved");
      qc.invalidateQueries({ queryKey: ["cards-designs"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const send = useMutation({
    mutationFn: () => api<Job>("/api/cards/jobs", { method: "POST", body: JSON.stringify({ ...body(), design_id: undefined }) }),
    onSuccess: (job) => {
      const about = job.estimated_minutes ? ` (about ${job.estimated_minutes} min)` : "";
      toast.success(bridge.data?.online ? `Sent to the printer${about}` : `Queued${about}. It will start when the printer comes online`);
      qc.invalidateQueries({ queryKey: ["cards-jobs"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => api(`/api/cards/jobs/${id}/cancel`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cards-jobs"] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/cards/designs/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Card deleted");
      qc.invalidateQueries({ queryKey: ["cards-designs"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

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
  const open = (d: Design) => {
    setDesignId(d.id);
    setTitle(d.title);
    setFront(d.doc.markdown);
    setBack(d.doc_back?.markdown ?? "");
    setFrontImgs(sanitizeImages(d.doc.images));
    setBackImgs(sanitizeImages(d.doc_back?.images));
    setTwoSided(d.doc_back !== null);
    setSide("front");
    setSettingsIn(sanitizeSettings(d.settings));
    setVersion((v) => v + 1);
  };

  const online = bridge.data?.online ?? false;
  const ps = bridge.data?.printer_status;
  const printerLine = online
    ? typeof ps?.state === "string" ? `Printer online, ${ps.state.toLowerCase()}` : "Printer online"
    : "Printer offline";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Card name (optional)"
            aria-label="Card name"
            className="min-w-0 flex-1"
          />
          <Select
            value={designId ?? "none"}
            onValueChange={(v) => {
              const d = designs.data?.find((x) => x.id === v);
              if (d) open(d);
            }}
          >
            <SelectTrigger className="w-44" aria-label="Open a saved card">
              <SelectValue placeholder="Saved cards" />
            </SelectTrigger>
            <SelectContent>
              {designId === null && <SelectItem value="none" disabled>Saved cards</SelectItem>}
              {(designs.data ?? []).map((d) => (
                <SelectItem key={d.id} value={d.id}>{d.title}</SelectItem>
              ))}
              {designs.data?.length === 0 && <SelectItem value="empty" disabled>No saved cards yet</SelectItem>}
            </SelectContent>
          </Select>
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
              <span className={cn("absolute top-0.5 size-3.5 rounded-full bg-white transition-all", twoSided ? "left-[18px]" : "left-0.5")} />
            </span>
            Two-sided
          </button>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={reset}><Plus />New</Button>
            {designId && (
              <Button variant="outline" size="sm" onClick={() => { remove.mutate(designId); reset(); }} aria-label="Delete this saved card">
                <Trash2 />Delete
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => save.mutate()} disabled={save.isPending || (!front.trim() && frontImgs.length === 0)}>
              {save.isPending ? <Loader2 className="animate-spin" /> : <Save />}Save
            </Button>
          </div>
        </div>

        <CardEditor
          key={`${version}-${activeSide}`}
          label={twoSided ? (side === "back" ? "Back of the card" : "Front of the card") : "Card text"}
          value={activeSide === 1 ? back : front}
          onChange={activeSide === 1 ? setBack : setFront}
          settings={preview.settings}
          side={preview.sides[activeSide]}
          images={activeSide === 1 ? backImgs : frontImgs}
          rasters={rasters}
          onImages={activeSide === 1 ? setBackImgs : setFrontImgs}
          onAddFiles={addPictures}
          uploading={uploading}
          header={
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-3">
                {twoSided && (
                  <Tabs value={side} onValueChange={(v) => { setSide(v as "front" | "back"); setVersion((x) => x + 1); }}>
                    <TabsList>
                      <TabsTrigger value="front">Front</TabsTrigger>
                      <TabsTrigger value="back">Back</TabsTrigger>
                    </TabsList>
                  </Tabs>
                )}
                <Select value={settings.font} onValueChange={(v) => setSetting("font", v as CardSettings["font"])}>
                  <SelectTrigger className="w-40" aria-label="Pen font">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CARD_FONT_IDS.map((id) => (
                      <SelectItem key={id} value={id}>{CARD_FONTS[id].label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Tabs value={settings.valign} onValueChange={(v) => setSetting("valign", v as CardSettings["valign"])}>
                  <TabsList aria-label="Where the text sits on the card">
                    <TabsTrigger value="top">Top</TabsTrigger>
                    <TabsTrigger value="middle">Middle</TabsTrigger>
                    <TabsTrigger value="bottom">Bottom</TabsTrigger>
                  </TabsList>
                </Tabs>
                <Tabs value={settings.orientation} onValueChange={(v) => setSetting("orientation", v as CardSettings["orientation"])}>
                  <TabsList aria-label="Card orientation">
                    <TabsTrigger value="landscape">Landscape</TabsTrigger>
                    <TabsTrigger value="portrait">Portrait</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
            </div>
          }
        />
        {preview.sides[activeSide].overflow && (
          <p role="alert" className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
            <span>
              The {twoSided ? (side === "back" ? "back" : "front") : "card"} text does not fit on the card. {preview.sides[activeSide].droppedLines} line{preview.sides[activeSide].droppedLines === 1 ? "" : "s"} would be left off,
              starting at &ldquo;{preview.sides[activeSide].droppedPreview}&rdquo;. Shorten it or use a smaller size.
            </span>
          </p>
        )}
        {preview.sides[activeSide].unsupported.length > 0 && (
          <p className="text-xs text-muted-foreground">
            The pen font cannot draw {preview.sides[activeSide].unsupported.map((c) => `"${c}"`).join(", ")}; it will print as a question mark.
          </p>
        )}
        {twoSided && preview.sides.some((sd, i) => sd.overflow && i !== activeSide) && (
          <p className="text-sm text-amber-500">The {activeSide === 0 ? "back" : "front"} text does not fit. Switch tabs to see it.</p>
        )}

        <div>
          <button type="button" className="text-xs uppercase tracking-wide text-muted-foreground hover:text-foreground" onClick={() => setShowSetup(!showSetup)}>
            {showSetup ? "Hide printer setup" : "Printer setup"}
          </button>
          {showSetup && (
            <div className="mt-3 grid grid-cols-2 gap-3 rounded-md border border-border p-3 sm:grid-cols-3">
              <NumField label="Margin (mm)" value={settings.margin} onChange={(n) => setSetting("margin", n)} />
              <NumField label="Text height (mm)" value={settings.cap_body} step={0.25} onChange={(n) => setSetting("cap_body", n)} />
              <NumField label="Pen height at the pause (mm)" value={settings.pen_set_z} step={0.25} onChange={(n) => setSetting("pen_set_z", n)} />
              <NumField label="Press into the card (mm)" value={settings.pen_press} step={0.1} onChange={(n) => setSetting("pen_press", n)} />
              <p className="col-span-2 text-xs text-muted-foreground sm:col-span-3">
                {calibration.data?.saved
                  ? `Card position: ${calibration.data.saved.card_cx} across, ${calibration.data.saved.card_cy} deep (from calibration). `
                  : "Card position: not calibrated yet, using the default. "}
                <Link href="/cards/calibrate" className="underline underline-offset-2 hover:text-foreground">Calibrate</Link>. Once calibrated, the saved pen offset is used for cards; the fields above apply to the next calibration.
              </p>
              <NumField label="Pen offset across (mm)" value={settings.pen_dx} onChange={(n) => setSetting("pen_dx", n)} />
              <NumField label="Pen offset depth (mm)" value={settings.pen_dy} onChange={(n) => setSetting("pen_dy", n)} />
              <p className="col-span-2 text-xs text-muted-foreground sm:col-span-3">
                Defaults: text {DEFAULT_SETTINGS.cap_body} mm tall, margin {DEFAULT_SETTINGS.margin} mm. These are kept on this device and saved with each card. The card position comes from calibration.
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => send.mutate()} disabled={send.isPending || overflow || empty}>
            {send.isPending ? <Loader2 className="animate-spin" /> : <Printer />}Send to printer
          </Button>
          <span className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <span aria-hidden className={cn("inline-block size-2 rounded-full", online ? "bg-emerald-500" : "bg-muted-foreground/50")} />
            {printerLine}
          </span>
          {sides === 2 && <span className="text-xs text-muted-foreground">The printer will pause so you can flip the card.</span>}
        </div>

        <div className="space-y-2">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Print queue</p>
          {(jobs.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing sent yet.</p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {jobs.data!.map((j) => (
                <li key={j.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span aria-hidden className={cn("inline-block size-2 shrink-0 rounded-full", STATE_DOT[j.state])} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{j.title}{j.sides === 2 ? " (two-sided)" : ""}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {STATE_LABEL[j.state] ?? j.state}
                      {j.state === "printing" ? ` ${j.progress}%` : ""}
                      {j.message ? `. ${j.message}` : ""}
                    </p>
                  </div>
                  {!FINISHED.includes(j.state) && (
                    <Button variant="ghost" size="sm" onClick={() => cancel.mutate(j.id)} disabled={cancel.isPending} aria-label={`Cancel ${j.title}`}>
                      <X />Cancel
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
