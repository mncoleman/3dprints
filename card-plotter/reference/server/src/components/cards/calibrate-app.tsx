"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Crosshair, Loader2, LocateFixed } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { JOG_STEPS, sanitizeSettings, type Corner, type Dir, type MeasuredCard, type Pt2 } from "@/lib/cards";

interface Session {
  id: string;
  state: string;
  message: string | null;
  pen_tip: Pt2 | null;
  pending: number;
  corner_fl: Pt2 | null;
  corner_br: Pt2 | null;
  measured: MeasuredCard | null;
  measure_error: string | null;
  expected: { fl: Pt2; br: Pt2 };
  card_w: number;
  card_h: number;
}
interface CalState {
  saved: { card_cx: number; card_cy: number; measured_w: number | null; measured_h: number | null } | null;
  session: Session | null;
  bridge_online: boolean;
  last_failure: string | null;
}

const SETTINGS_KEY = "cards-settings";
const mm = (n: number) => n.toFixed(2);
const pt = (p: Pt2) => `${mm(p.x)}, ${mm(p.y)}`;

function editorSettings(): Record<string, unknown> {
  try {
    return JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function CalibrateApp() {
  const qc = useQueryClient();
  const [step, setStep] = useState<number>(1);
  // Taps sent whose reply has not come back yet. Drives the instant "moving" feedback and the fast refetch.
  const [inflight, setInflight] = useState(0);

  const state = useQuery<CalState>({
    queryKey: ["cards-calibration"],
    queryFn: () => api("/api/cards/calibration"),
    // Quick while a session is open so the readout follows the head; quicker still while moves are queued.
    refetchInterval: (q) => {
      const sess = q.state.data?.session;
      return !sess ? 5000 : sess.pending > 0 || inflight > 0 ? 250 : 800;
    },
  });
  const s = state.data?.session ?? null;
  const set = (d: CalState) => {
    qc.setQueryData(["cards-calibration"], d);
    qc.invalidateQueries({ queryKey: ["cards-calibration-saved"] });
  };

  const start = useMutation({
    mutationFn: () => {
      // The editor's pen settings (this device) decide the pen offset and heights for the session.
      const e = sanitizeSettings(editorSettings());
      const settings = { pen_dx: e.pen_dx, pen_dy: e.pen_dy, pen_set_z: e.pen_set_z, probe_x: e.probe_x, probe_y: e.probe_y, z_travel: e.z_travel };
      return api("/api/cards/calibration", { method: "POST", body: JSON.stringify({ settings }) });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cards-calibration"] }),
    onError: (e: Error) => toast.error(e.message),
  });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: object }) =>
      api<CalState>(`/api/cards/calibration/${action}`, { method: "POST", body: JSON.stringify(body ?? {}) }),
    onSuccess: (d, v) => {
      set(d);
      if (v.action === "save") toast.success("Calibration saved. New cards use it");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const run = (action: string, body?: object) => act.mutate({ action, body });
  const jog = (dir: Dir) => {
    // Not routed through `act`: taps must never be dropped while an earlier one is still in flight.
    // The reply is not applied (replies can land out of order); the next refetch carries the true state.
    setInflight((n) => n + 1);
    api(`/api/cards/calibration/jog`, { method: "POST", body: JSON.stringify({ dir, step }) })
      .catch((e: Error) => toast.error(e.message))
      .finally(async () => {
        // Refetch first, then release: otherwise Record could flash enabled between the reply and the fresh state.
        await qc.invalidateQueries({ queryKey: ["cards-calibration"] }).catch(() => {});
        setInflight((n) => n - 1);
      });
  };

  if (state.isLoading) return <p className="text-sm text-muted-foreground">Loading...</p>;
  const saved = state.data?.saved;

  if (!s) {
    return (
      <div className="max-w-xl space-y-4">
        {saved ? (
          <p className="text-sm text-muted-foreground">
            Saved card position: {saved.card_cx} across, {saved.card_cy} deep
            {saved.measured_w && saved.measured_h ? ` (measured ${saved.measured_w} x ${saved.measured_h} mm)` : ""}.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Not calibrated yet. Cards use the default card position.</p>
        )}
        {state.data?.last_failure && (
          <p className="rounded-md border border-amber-500/50 p-3 text-sm text-amber-500">
            The last calibration stopped: {state.data.last_failure}
          </p>
        )}
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>The pen can stay in its holder: the nozzle touches down at the front left while the pen hangs past the front of the plate.</li>
          <li>Put a card in the pocket.</li>
          <li>Start. The printer homes and touches down on the bed at the front left, then asks you to set the pen.</li>
        </ol>
        <div className="flex items-center gap-3">
          <Button onClick={() => start.mutate()} disabled={start.isPending || !state.data?.bridge_online}>
            {start.isPending ? <Loader2 className="animate-spin" /> : <Crosshair />}Start calibration
          </Button>
          {!state.data?.bridge_online && <span className="text-sm text-amber-500">The printer is offline.</span>}
        </div>
      </div>
    );
  }

  const ready = s.state === "ready";
  const settled = s.pending === 0 && inflight === 0;
  const dirButton = (dir: Dir, Icon: typeof ArrowUp, label: string, cls: string) => (
    <Button
      variant="outline"
      aria-label={label}
      className={cn("h-16 min-w-0 touch-manipulation select-none text-base", cls)}
      disabled={!ready}
      onClick={() => jog(dir)}
    >
      <Icon className="size-6" />
    </Button>
  );
  const cornerRow = (corner: Corner, name: string, rec: Pt2 | null) => (
    <div className="space-y-3 rounded-md border border-border p-3">
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-medium">{name}</p>
        <p className="text-xs tabular-nums text-muted-foreground">
          {rec ? "Recorded" : "Expected near"} <span className="font-mono">{pt(rec ?? s.expected[corner])}</span>
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button className="h-12 min-w-0 touch-manipulation whitespace-nowrap" disabled={!ready || !settled || act.isPending} onClick={() => run("record", { corner })}>
          <LocateFixed className="shrink-0" />Record
        </Button>
        <Button variant="outline" className="h-12 min-w-0 touch-manipulation whitespace-nowrap" disabled={!ready || !rec} onClick={() => run("goto", { corner })}>
          Go here
        </Button>
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-md space-y-5 sm:mx-0">
      <div className="rounded-md border border-border p-3 text-sm" role="status">
        {s.state === "queued" && <p>Waiting for the printer to pick this up...</p>}
        {(s.state === "homing") && (
          <p className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" />Homing and touching the bed at the front left.</p>
        )}
        {s.state === "awaiting_pen" && (
          <div className="space-y-3">
            <p>
              The pen tip is over the middle of the card with a card in the pocket. Mount the pen and slide it down until it
              just touches the card, then tighten it.
            </p>
            <Button className="h-12 w-full touch-manipulation" onClick={() => run("continue")} disabled={act.isPending}>
              <Check />Continue
            </Button>
          </div>
        )}
        {s.state === "moving" && (
          <p className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" />Moving to the front-left corner...</p>
        )}
        {s.state === "ready" && (
          <p>
            Pen tip{" "}
            <span className="font-mono text-base tabular-nums">{s.pen_tip ? pt(s.pen_tip) : "..."}</span>
            {" "}mm
            {!settled && <span className="ml-2 text-muted-foreground">moving...</span>}
          </p>
        )}
        {s.state === "parking" && <p>Parking the head...</p>}
        {s.message && !["awaiting_pen", "homing", "moving"].includes(s.state) && s.state !== "ready" && (
          <p className="mt-1 text-xs text-muted-foreground">{s.message}</p>
        )}
      </div>

      {(ready || s.state === "moving") && (
        <>
          <div role="radiogroup" aria-label="How far each tap moves" className="grid grid-cols-3 gap-2">
            {JOG_STEPS.map((v) => (
              <Button
                key={v}
                role="radio"
                aria-checked={step === v}
                variant={step === v ? "default" : "outline"}
                className="h-12 min-w-0 touch-manipulation whitespace-nowrap px-2"
                onClick={() => setStep(v)}
              >
                {v} mm
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <span />
            {dirButton("back", ArrowUp, "Move toward the back of the printer", "")}
            <span />
            {dirButton("left", ArrowLeft, "Move left", "")}
            <span />
            {dirButton("right", ArrowRight, "Move right", "")}
            <span />
            {dirButton("front", ArrowDown, "Move toward the front of the printer", "")}
            <span />
          </div>
          <p className="text-center text-xs text-muted-foreground">Up is toward the back of the printer.</p>

          <div className="space-y-3">
            {cornerRow("fl", "Front-left corner", s.corner_fl)}
            {cornerRow("br", "Back-right corner", s.corner_br)}
          </div>

          {s.measured && (
            <div className="space-y-1 rounded-md border border-border p-3 text-sm">
              <p>
                Measured card: {s.measured.width} x {s.measured.height} mm (a 3x5 card is {s.card_w} x {s.card_h})
              </p>
              <p className="text-muted-foreground">Centre: {s.measured.card_cx} across, {s.measured.card_cy} deep</p>
              {s.measured.warn && (
                <p className="text-amber-500">
                  That is more than 2 mm off the card size. Check both corners before you save.
                </p>
              )}
            </div>
          )}
          {s.measure_error && <p className="text-sm text-amber-500">{s.measure_error}</p>}
        </>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Button className="h-12 min-w-0 touch-manipulation whitespace-nowrap" disabled={!s.measured || act.isPending} onClick={() => run("save")}>
          Save calibration
        </Button>
        <Button variant="outline" className="h-12 min-w-0 touch-manipulation whitespace-nowrap" disabled={act.isPending || s.state === "parking"} onClick={() => run("finish")}>
          Finish
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Finish parks the head and ends the session. After that, send a test card from the editor.
      </p>
    </div>
  );
}
