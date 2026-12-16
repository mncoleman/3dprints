# Server reference (Maximum setup)

The server side of the full card plotter: a phone-friendly web UI to write and send cards, a job queue in Postgres, live calibration, and the two endpoints the Python bridge polls. It was taken from a working Next.js (App Router) + Postgres app. It is **reference code, not a drop-in app**: copy it into your own Next.js project and wire in login and a database.

## What is here

| Path | What |
|---|---|
| `db/migrations/052..054-*.sql` | Tables: card designs, print jobs, pictures, calibration sessions. They reference a `users(id uuid)` table you provide. Apply in order with `psql "$DATABASE_URL" -f ...`. |
| `src/lib/server/cards.ts` | Designs, the job queue, and the bridge poll/status logic. |
| `src/lib/server/cards-calibration.ts` | Live jog-to-calibrate sessions (the phone queues moves, the bridge runs them). |
| `src/lib/server/cards-images.ts`, `cards-decode.ts` | Picture uploads (decoded with `sharp`). |
| `src/lib/server/cards-bridge.ts` | Bearer-token check for the bridge (`CARDS_BRIDGE_TOKEN`, timing-safe, fails closed). |
| `src/app/api/cards/**` | API routes. `bridge/*` are called by the bridge; everything else by the UI. |
| `src/app/cards/**`, `src/components/cards/*` | The pages: editor + queue (`cards-app.tsx`) and live calibration (`calibrate-app.tsx`). |
| `src/lib/admin.ts` | **Auth stub: replace it.** `requireOwner()` / `getOwnerOr403()` must return `{ actorId }`, the `users.id` of the plotter's owner. |
| `src/lib/db.ts`, `api.ts`, `server/errors.ts`, `server/ids.ts` | Small helpers (a `pg` pool, a fetch wrapper, an error type, UUID checks). |

Also copy from this repository's `web/`:

- `web/src/lib/cards/` to `src/lib/cards/` (G-code, layout, fonts; identical code).
- `web/src/components/cards/card-editor.tsx` and `picture-layer.tsx` to `src/components/cards/`.
- `web/public/fonts/cards/` to `public/fonts/cards/`.
- shadcn/ui `button`, `input`, `label`, `select`, `tabs`, and `cn` in `src/lib/utils.ts`.

npm packages: `next`, `react`, `pg`, `sharp`, `@tanstack/react-query`, `sonner`, `lucide-react`, and the `@tiptap/*` packages listed in `web/package.json`.

## Environment

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | Postgres connection string. |
| `CARDS_BRIDGE_TOKEN` | Shared secret. The bridge sends it as `Authorization: Bearer ...` (its `BRIDGE_TOKEN`). Use 32+ random bytes. |
| `CARDS_OWNER_ID` | The `users.id` the bridge acts for (whose jobs and calibration it serves). |

## The bridge contract

The bridge (`bridge/cardbridge/__main__.py`, `cardbridge run`) only makes outbound HTTPS POSTs to `PORTAL_URL`. Both endpoints need the bearer token.

**`POST /api/cards/bridge/poll`**, every 3 to 5 seconds (faster during calibration):

```jsonc
// request
{ "printer_status": { "state": "...", "connected": true, ... },
  "calibration": { ... },   // only while a calibration session runs: the bridge's report plus seen_seq
  "wait_ms": 1200 }         // optional: hold this poll open up to this long if nothing is new

// response
{ "job": { "id": "uuid", "gcode": "..." },          // the next queued job, if any
  "commands": [ { "action": "pause" | "resume" | "stop" } ],
  "card_position": { "card_cx": 128, "card_cy": 128, "pen_dx": 0, "pen_dy": -32 },  // saved calibration
  "calibration": { ... },                              // the open session's commands, or null
  "long_poll": true }                                   // this server can hold polls open
```

The bridge validates every job itself (`bridge/cardbridge/validate.py`): no heating, no extrusion, the pen down only inside the card window built from `card_position`, Z never below `MIN_Z`. A job that fails is reported back as failed and never reaches the printer.

**`POST /api/cards/bridge/jobs/{id}/status`**, as a job moves along:

```json
{ "state": "uploading" | "printing" | "paused" | "done" | "failed", "progress": 42, "message": "..." }
```

## Security notes

- Every UI route is owner-only through `src/lib/admin.ts`. Keep it that way: these routes start a machine.
- The server pins the machine-safety settings (homing mode, probe point, pen pause) itself and never takes them from the client. See `machineSafe` and `withSavedCalibration` in `cards-calibration.ts`.
- The bridge is the last line of defence: it refuses anything that heats, extrudes or goes below `MIN_Z`, whatever the server sends. It does trust the server's saved card position (`card_position` in the poll reply overrides `CARD_CX`/`CARD_CY`), so a compromised server could still put the pen down elsewhere on the bed. Protect the server and the bridge token accordingly.
