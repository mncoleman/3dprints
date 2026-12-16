import { useEffect, useRef } from "react";
import { Move } from "lucide-react";
import { cn } from "@/lib/utils";
import type { CardImage, GrayRaster } from "@/lib/cards";

// Pictures on the card, in two layers that sit either side of the text: the faint original under the pen lines
// ("below"), and the move/resize frame above the text ("frame") so a picture can be dragged even where it lies
// over the writing. Positions are millimetres in the page frame; the frame is placed in percent so it scales
// with the card.

const MIN_MM = 6;

function Faint({ raster }: { raster: GrayRaster }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const out = ctx.createImageData(raster.w, raster.h);
    for (let i = 0; i < raster.data.length; i++) {
      const v = raster.data[i];
      out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = v;
      out.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
  }, [raster]);
  return <canvas ref={ref} width={raster.w} height={raster.h} className="size-full" />;
}

const pct = (v: number, of: number) => `${(v / of) * 100}%`;

export function PictureLayer({
  part,
  images,
  rasters,
  page,
  selectedId,
  onSelect,
  onChange,
}: {
  part: "below" | "frame";
  images: CardImage[];
  rasters: Record<string, GrayRaster | undefined>;
  page: { w: number; h: number };
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChange: (id: string, patch: Partial<CardImage>) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: "move" | "size"; id: string; px: number; py: number; img: CardImage; ratio: number } | null>(null);
  const frame = useRef(0);

  const mmPerPx = () => page.w / Math.max(1, wrap.current?.getBoundingClientRect().width ?? 1);

  const start = (e: React.PointerEvent, kind: "move" | "size", img: CardImage) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const r = rasters[img.id];
    drag.current = { kind, id: img.id, px: e.clientX, py: e.clientY, img, ratio: r ? r.h / r.w : img.h / img.w };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const k = mmPerPx();
    const dx = (e.clientX - d.px) * k;
    const dy = (e.clientY - d.py) * k;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      if (d.kind === "move") onChange(d.id, { x: Math.round((d.img.x + dx) * 10) / 10, y: Math.round((d.img.y + dy) * 10) / 10 });
      else {
        // Aspect locked: the width follows the pointer, the height follows the picture's own shape.
        const w = Math.min(400, Math.max(MIN_MM, d.img.w + dx));
        onChange(d.id, { w: Math.round(w * 10) / 10, h: Math.round(w * d.ratio * 10) / 10 });
      }
    });
  };
  const end = () => {
    drag.current = null;
  };
  const nudge = (e: React.KeyboardEvent, img: CardImage) => {
    const step = e.shiftKey ? 2 : 0.5;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (d[e.key]) {
      e.preventDefault();
      onChange(img.id, { x: img.x + d[e.key][0], y: img.y + d[e.key][1] });
    } else if (e.key === "Escape") onSelect(null);
  };

  return (
    <div ref={wrap} className="pointer-events-none absolute inset-0 overflow-hidden" data-picture-layer={part}>
      {images.map((img, i) => {
        const raster = rasters[img.id];
        const box = { left: pct(img.x, page.w), top: pct(img.y, page.h), width: pct(img.w, page.w), height: pct(img.h, page.h) };
        if (part === "below") {
          return (
            <div key={img.id} className="absolute opacity-25 mix-blend-multiply" style={box} aria-hidden>
              {raster && <Faint raster={raster} />}
            </div>
          );
        }
        const on = img.id === selectedId;
        return (
          <div
            key={img.id}
            className={cn("absolute", on && "pointer-events-auto cursor-move touch-none border border-dashed border-primary bg-primary/5")}
            style={box}
            role={on ? "group" : undefined}
            aria-label={on ? `Picture ${i + 1}: drag to move, arrow keys nudge` : undefined}
            tabIndex={on ? 0 : undefined}
            onPointerDown={on ? (e) => start(e, "move", img) : undefined}
            onPointerMove={on ? move : undefined}
            onPointerUp={on ? end : undefined}
            onPointerCancel={on ? end : undefined}
            onKeyDown={on ? (e) => nudge(e, img) : undefined}
          >
            {!on && (
              <button
                type="button"
                aria-label={`Select picture ${i + 1}`}
                onClick={() => onSelect(img.id)}
                className="pointer-events-auto absolute left-0.5 top-0.5 flex size-7 items-center justify-center rounded-full border border-border bg-background/90 text-muted-foreground shadow-sm hover:text-foreground"
              >
                <Move className="size-3.5" />
              </button>
            )}
            {on && (
              <div
                role="presentation"
                aria-label="Resize"
                title="Drag to resize"
                className="absolute bottom-0 right-0 flex size-8 cursor-nwse-resize touch-none items-end justify-end"
                onPointerDown={(e) => start(e, "size", img)}
                onPointerMove={move}
                onPointerUp={end}
                onPointerCancel={end}
              >
                <span className="m-0.5 size-4 rounded-sm border border-primary bg-background shadow-sm" />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
