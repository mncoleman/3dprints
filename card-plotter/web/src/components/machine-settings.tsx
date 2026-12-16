import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import type { CardSettings } from "@/lib/cards";

function NumField({ label, hint, value, step = 0.5, unit = "mm", onChange }: { label: string; hint: string; value: number; step?: number; unit?: string; onChange: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label} ({unit})</Label>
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
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

/** Values pass through sanitizeSettings in the parent, so out-of-range numbers are clamped, never trusted. */
export function MachineSettings({ settings: s, onChange, onReset }: { settings: CardSettings; onChange: (p: Partial<CardSettings>) => void; onReset: () => void }) {
  return (
    <details open className="rounded-md border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium">Machine settings</summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-muted-foreground">
          Saved in this browser. Positions are measured on the printer bed from the front-left corner: X to the right, Y toward the rear.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <NumField label="Card centre X" hint="Where the middle of the card sits, left to right." value={s.card_cx} onChange={(n) => onChange({ card_cx: n })} />
          <NumField label="Card centre Y" hint="Where the middle of the card sits, front to back." value={s.card_cy} onChange={(n) => onChange({ card_cy: n })} />
          <NumField label="Pen offset X" hint="How far right of the nozzle the pen tip is." value={s.pen_dx} onChange={(n) => onChange({ pen_dx: n })} />
          <NumField label="Pen offset Y" hint="How far toward the rear the pen tip is. Negative = in front of the nozzle." value={s.pen_dy} onChange={(n) => onChange({ pen_dy: n })} />
          <NumField label="Pen height at the pause" hint="Nozzle height when the print stops for you to set the pen." value={s.pen_set_z} step={0.25} onChange={(n) => onChange({ pen_set_z: n })} />
          <NumField label="Pen press" hint="How far the pen is pushed past touching the card." value={s.pen_press} step={0.1} onChange={(n) => onChange({ pen_press: n })} />
          <NumField label="Draw speed" hint="Speed while the pen is on the card." value={s.draw_speed} step={5} unit="mm/s" onChange={(n) => onChange({ draw_speed: n })} />
          <NumField label="Travel speed" hint="Speed while the pen is lifted." value={s.travel_speed} step={10} unit="mm/s" onChange={(n) => onChange({ travel_speed: n })} />
          <NumField label="Margin" hint="Blank border kept around the text." value={s.margin} onChange={(n) => onChange({ margin: n })} />
          <NumField label="Text height" hint="Height of capital letters in body text." value={s.cap_body} step={0.25} onChange={(n) => onChange({ cap_body: n })} />
        </div>
        <p className="text-xs text-muted-foreground">
          The print always pauses over the card so you can lower the pen by hand, then you resume on the printer screen. Z heights are limited so the pen can never be sent below 3 mm.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onReset}>Reset to defaults</Button>
      </div>
    </details>
  );
}
