# card-plotter

Write on 3x5 index cards with a pen on a Bambu Lab A1. Type a card in the browser, and the printer draws it with a real pen in single-stroke fonts, on one or both sides.

**Project page:** https://3dprints.mncoleman.com/card-plotter/ · **Card editor:** https://3dprints.mncoleman.com/card-plotter/editor/ (runs entirely in your browser; nothing is uploaded)

## What you need

- A **Bambu Lab A1** (the full-size A1, not the A1 mini; 256 x 256 mm print area) with the **Bambu Lab Textured PEI Plate**: the 257 mm square steel plate with a front lip and a rear handle tab. The card holder's arms are sized to hook over that plate's edges, and every print file is sliced for the A1 with a 0.4 mm nozzle on that plate. Other plates with the same outline should fit but have not been tried.
- The **Cap** from the [A1 Plotter Module](https://makerworld.com/en/models/2433877) on MakerWorld (by its original creator; download it there). It clips onto the print head. Everything else is in this repository.
- The pen holder in [`pen-holder/`](pen-holder/): tube, spring carrier, coupler, a collet for your pen size and the nut.
- The card holder and its four spring arms in [`holder/`](holder/), plus 16 magnets (6 x 2 mm).
- Pens: most ballpoint, gel and fine felt-tip pens from 2 to 11.5 mm work with the small collets.

## Pick your setup

Each level builds on the one before it. Start with Simple; you can stop there.

| | Simple | Advanced | Maximum |
|---|---|---|---|
| What you run | The card editor in a browser | + a small Python bridge on a Raspberry Pi (or any computer on your network) | + your own web server with a job queue |
| How a card gets to the printer | Download a `.gcode.3mf`, print it from the SD card or Bambu Studio | `cardbridge send card.gcode`: checked and sent over your network | Press Send on your phone; the bridge picks the job up |
| Printer settings | None | LAN Only Mode + Developer Mode | LAN Only Mode + Developer Mode |
| Calibration | Print a calibration card and measure it with a ruler | Same | Jog the pen to the card corners from your phone |
| Pen height | Set by hand at a pause in every print | Same | Saved once during calibration |
| Code | [`web/`](web/) | [`bridge/`](bridge/) | [`reference/server/`](reference/server/) |

### Simple: browser and SD card

1. Print and assemble the holders (see [`pen-holder/`](pen-holder/) and [`holder/`](holder/)).
2. Open the [card editor](https://3dprints.mncoleman.com/card-plotter/editor/), or run it yourself: `cd web && npm install && npm run dev`.
3. Calibrate once: [docs/calibration.md](docs/calibration.md).
4. Write a card, press **Download .gcode.3mf**, copy it to the printer's SD card and start it from the printer's screen (or open it in Bambu Studio and send it).
5. The printer homes, touches the bare plate with the nozzle to find Z, moves over the card and **pauses**. Push the pen down until it just touches the card, tighten the nut, and press Resume on the printer screen.

Status: the G-code has been checked in tests and against the bridge's safety rules, but printing a downloaded file from the SD card or Bambu Studio has not been tested on a printer yet. Watch the first card with your hand near the stop button.

### Advanced: a Raspberry Pi bridge on your network

The bridge talks to the A1 directly over your local network (MQTT + FTPS, the same protocol Bambu Studio uses in LAN mode). Before it sends anything it re-checks the file: no heating, no extrusion, the pen only goes down inside the card, Z never below 3 mm.

1. On the printer: Settings, turn on **LAN Only Mode** and **Developer Mode**. Note the printer's IP address, serial number and LAN access code.
2. On the Pi (Raspberry Pi OS; a Pi 3B+ is plenty):

   ```sh
   git clone https://github.com/mncoleman/3dprints && cd 3dprints/card-plotter/bridge
   python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
   cp card-plotter.env.example ../card-plotter.env    # fill in PRINTER_IP, PRINTER_SERIAL, PRINTER_ACCESS_CODE
   set -a; . ../card-plotter.env; set +a
   .venv/bin/python -m cardbridge status              # connects read-only and prints the printer's state
   ```

3. Set `CARD_CX`, `CARD_CY`, `PEN_DX`, `PEN_DY` in the env file to the same numbers as the editor's Machine settings. The bridge uses them to check that the pen stays on the card.
4. Download a card from the editor (the `.gcode` download), then:

   ```sh
   .venv/bin/python -m cardbridge validate card.gcode     # safety checks only
   .venv/bin/python -m cardbridge send card.gcode --yes   # checks, uploads and starts it
   ```

Tests: `python3 -m unittest discover -s tests` from `bridge/`.

### Print monitor (optional, for any Bambu A1 print)

The bridge can also watch your normal plastic prints and message you on Telegram. It only reads from the printer and never sends it a command. It works without the card plotter: `python -m cardbridge watch` connects and runs just the monitor.

What it does:

- Messages (with a camera photo) when a print finishes, fails or pauses, and about new printer error codes.
- Every 5 minutes during a print, takes a camera frame and asks Claude Haiku whether it looks like spaghetti, a detached part, a blob on the nozzle or a layer shift. If Haiku suspects a problem, Claude Sonnet looks at a fresh frame, and you are only alerted if Sonnet agrees.
- Every 30 minutes, and whenever the printer reports an error, a pause or a stall, Sonnet double-checks.
- Pen-plotter card jobs (names starting with `card`) get no camera checks, because they are drawings, not plastic.
- With `TELEGRAM_POLL=1` it also listens to the bot: `/snap` sends a camera photo with the printer state, `/check` sends one checked by Sonnet, `/status` and `/help` reply as text. Every problem alert is a photo with **Real problem** and **False alarm** buttons; reply to the photo with a note to say why. It writes what it learns from your answers to a short notes file and uses it in later checks.

Setup:

1. The printer needs **LAN Only Mode** and **Developer Mode** on, as above. The camera uses the same LAN access code.
2. Run `claude setup-token` once and put the long-lived token in `CLAUDE_CODE_OAUTH_TOKEN` in `card-plotter.env`.
3. Create a Telegram bot with @BotFather, then set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. By default the monitor only sends messages. To use the buttons and commands set `TELEGRAM_POLL=1`; only one process may poll a bot, so use a bot nothing else listens to.
4. Test the pieces: `python -m cardbridge snap frame.jpg`, then `python -m cardbridge check-frame frame.jpg`.
5. Start it with `python -m cardbridge watch`, or set `MONITOR=1` so `run` does it too.

Cost: the checks use your Claude subscription, about 12 fast checks an hour while something is printing, plus 2 Sonnet checks an hour and any follow-ups. Nothing runs while the printer is idle. Behaviour and all settings are in [`bridge/MONITOR.md`](bridge/MONITOR.md).

### Maximum: your own server, phone UI and live calibration

This is the full version: a web app where you write cards on your phone and press Send. Jobs go into a queue on your server. The bridge, running as a service on the Pi, polls the server, checks each job, sends it to the printer and reports progress. You can pause or cancel from the phone. Calibration is live: the bridge moves the head while you jog the pen onto the card corners from the phone, and the pen height is saved, so prints no longer pause.

[`reference/server/`](reference/server/) has the server side, taken from a working Next.js + Postgres app: database migrations, API routes, the job queue and calibration services, and the React UI. It is reference code. Wire in your own login and database (see its README), then run the bridge as a service:

```sh
# in card-plotter.env also set PORTAL_URL (your server) and BRIDGE_TOKEN (shared secret, same as the server's CARDS_BRIDGE_TOKEN)
sudo cp bridge/card-bridge.service /etc/systemd/system/   # edit User and paths first
sudo systemctl enable --now card-bridge
```

The bridge only makes outbound HTTPS requests, so the Pi needs no open ports.

## Repository

| Folder | What |
|---|---|
| [`web/`](web/) | The card editor (Vite + React + TypeScript). G-code, layout, fonts and the calibration card live in `web/src/lib/cards/`. |
| [`bridge/`](bridge/) | Python bridge: printer connection, safety validator, job loop and live calibration. |
| [`reference/server/`](reference/server/) | Server side of the Maximum setup (reference code). |
| [`pen-holder/`](pen-holder/) | Pen holder: OpenSCAD source, STLs and sliced print files. |
| [`holder/`](holder/) | Magnetic card holder with spring arms (and the older fence clips): OpenSCAD source, STLs and sliced print files. |
| [`guard/`](guard/) | An older full-bed guard, replaced by `holder/`. |
| [`docs/`](docs/) | Calibration guide. |

## License

- Code (`web/`, `bridge/`, `reference/`): [MIT](../LICENSE). Font data in `web/` keeps its own licenses (Hershey: public domain; EMS Readability: SIL Open Font License), see [web/FONTS.md](web/FONTS.md).
- Printable designs (`pen-holder/`, `holder/`, `guard/`): [CC BY-NC-SA 4.0](../LICENSE-designs.md).
- `bridge/cardbridge/printer.py` is ported from [BambuDraw](https://github.com/Samy-O/BambuDraw) (MIT, see `bridge/cardbridge/LICENSE.BambuDraw`).
- The A1 Plotter Module Cap is not included. It belongs to its creator and is licensed on MakerWorld.

Not affiliated with Bambu Lab.
