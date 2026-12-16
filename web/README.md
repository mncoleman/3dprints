# Card editor

A static web page for writing a 3x5 index card and printing it with a pen on a Bambu Lab A1. Type the card, download a file, print it from an SD card or Bambu Studio. There is no server, no login and no database: designs and settings are kept in your browser's localStorage and nothing is uploaded.

You need a Bambu Lab A1 with a pen holder (see the rest of this repository) and a card holder on the bed.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # type-checks, then writes dist/
npm test           # G-code, layout, calibration card and .gcode.3mf tests
```

## Deploy to GitHub Pages

The workflow at `.github/workflows/pages.yml` (repository root) builds `web/` and deploys it on every push to `main` that touches `web/`.

1. In the repository on GitHub: Settings, Pages, Build and deployment, Source: GitHub Actions.
2. Push to `main`.

This repository's copy is served at https://3dprints.mncoleman.com (`web/public/CNAME`, `VITE_BASE=/`). In your fork, either put your own domain in `web/public/CNAME` and point a CNAME DNS record at `<user>.github.io`, or delete `web/public/CNAME` and set `VITE_BASE` in the workflow to `/<repo>/` to use `https://<user>.github.io/<repo>/`.

## First time: calibrate

1. Open Machine settings and enter your pen offset (how far the pen tip is from the nozzle) and card centre.
2. Open the Calibration card tab and print it. It draws a rectangle 5 mm inside every card edge, a cross at the centre and the word BACK toward the rear of the printer.
3. Measure the gaps between the rectangle and each card edge. If the left gap is L and the right gap is R, change card centre X by (R - L) / 2. If the front gap (toward you) is F and the back gap is B, change card centre Y by (B - F) / 2.
4. Print again until all four gaps are 5 mm.

## How to print

SD card: download the `.gcode.3mf`, copy it to the printer's SD card, and start it from the printer screen.

Bambu Studio: open the downloaded `.gcode.3mf` and send it to the printer.

The print homes, touches the bare plate with the nozzle to find Z, then moves over the card and pauses. Lower the pen by hand until it just touches the card, tighten it, and resume on the printer screen. Two-sided cards pause again so you can flip the card.

**Status: printing the `.gcode.3mf` from an SD card or from Bambu Studio has not been tested on a printer yet.** The G-code itself is the same that the full (bridge-based) version of this project sends. Watch the first print with your hand near the stop button, and use plain `.gcode` if your setup prefers it.

## Safety

Every number you type goes through `sanitizeSettings` (`src/lib/cards/settings.ts`), which clamps it to a safe range. The G-code builder refuses any pen-down point outside the card and any move off the bed, never lowers Z below 3 mm, and only touches temperatures to switch the heaters off. In this version these checks are the only safety net, so keep them if you change the code.

## Notes

- Fonts and licenses: see [FONTS.md](FONTS.md).
- Pictures are supported: they are decoded in the browser to a small grayscale copy and turned into pen lines. They are stored in localStorage with the saved card, so a few pictures per card is fine, but the browser limit is about 5 MB in total.
