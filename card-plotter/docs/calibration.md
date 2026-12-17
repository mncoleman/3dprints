# Calibration

Calibration answers two questions: **where is the card** (so the writing is centred on it) and **how high is the pen** (so it touches the card with light, even pressure). You do the position once, and again whenever you move the card holder or change the pen holder. The pen height is set by hand at the start of every print in the Simple and Advanced setups.

## How the numbers fit together

All positions are in Bambu A1 bed millimetres: X goes left to right, Y goes from the front (toward you) to the back, and (0, 0) is the front-left corner of the plate.

| Setting | Default | Meaning |
|---|---|---|
| Card centre X / Y | 128 / 128 | Where the **pen tip** should be at the centre of the card. 128, 128 is the middle of the bed, where the spring arms hold the card holder. |
| Pen offset X / Y | 0 / -32 | Where the pen tip is relative to the nozzle. The pen hangs about 32 mm in front of the nozzle on the A1 Plotter Module Cap, so Y is negative. |
| Pen height at the pause | 4.0 mm | Where the nozzle stops above the plate while you set the pen. |
| Pen press | 0.2 mm | How much further the pen goes down while drawing, after it first touches the card. |

The printer moves the **nozzle**, so the G-code aims the nozzle at "card position minus pen offset". An error in the pen offset therefore shows up exactly like an error in the card centre. **You only need to tune the card centre**: leave the pen offset at its default unless you built a different pen mount.

## Simple and Advanced: the calibration card

1. Hook the card holder's spring arms over the plate edges and put a blank card in the holder. If you use a smooth plate, make sure the holder sits flat.
2. In the card editor, open **Calibration card** and download it. With the bridge, use `cardbridge send` on the `.gcode` download instead.
3. Start the print. The printer homes, touches the bare plate at the front-left (X40, Y18) to find Z, then moves the pen over the centre of the card and pauses.
4. **Set the pen**: loosen the nut, slide the pen down until its tip just touches the card, then tighten the nut. Press Resume.
5. It draws a rectangle 5 mm inside each edge of the card, a cross at the centre, and the word BACK on the side toward the back of the printer.
6. Take the card out and measure the four gaps between the rectangle and the card edges with a ruler. Keep the card the way it was printed: BACK is the back gap.
7. Change the settings:
   - **Card centre X** changes by **(R - L) / 2**, where L is the left gap and R is the right gap.
   - **Card centre Y** changes by **(B - F) / 2**, where F is the front gap (toward you) and B is the back gap.
   - Example: left gap 7 mm, right gap 3 mm. The drawing is 2 mm too far right, and (3 - 7) / 2 = -2, so lower card centre X by 2.
8. Print another calibration card. When all four gaps are 5 mm (within about 0.5 mm), you are done.

If the rectangle is bigger or smaller than the card by more than a millimetre or two, check that the card really is 3 x 5 in (76.2 x 127 mm).

With the bridge, copy the final card centre and pen offset into `CARD_CX`, `CARD_CY`, `PEN_DX` and `PEN_DY` in `card-plotter.env`. The bridge refuses any file that puts the pen down outside the card it expects.

## Maximum: live calibration from your phone

With the full setup (`reference/server/` and `cardbridge run`), calibration is interactive and also saves the pen height:

1. Open the calibration page and press Start. The bridge homes the printer, touches the plate, moves the pen over the centre of the card and waits while you mount and set the pen. Press Continue, and it moves the pen tip over where it expects the card's front-left corner to be.
2. Use the arrow buttons (10, 1 and 0.1 mm steps) to move the pen tip exactly onto the front-left corner of the card pocket, and press Record. Do the same for the back-right corner.
3. The server works out the card centre from the two corners, warns you if the measured size is more than 2 mm off a 3 x 5 card, and saves it together with the pen height. From then on cards print without the pen-setting pause.

## Tips

- **Pen pressure**: lines that skip or fade usually mean too little pressure. Raise **Pen press** in 0.1 mm steps, up to about 0.5 mm. Too much pressure makes ballpoints blob and bends felt tips.
- **Pens**: gel and fine felt-tip pens give the cleanest lines. Ballpoints need a little more pressure and can skip at the start of a stroke. Choose the collet whose range includes your pen's diameter where it passes through the collet, near the tip.
- **Speed**: 30 mm/s drawing speed is a good start. Slow down for gel pens that skip on fast strokes.
- **Before the first print**: check that nothing sits under the probe point at the front-left of the plate (X40, Y18; the front arm sits in the middle of the front edge, well clear of it). Move the head by hand to check that the pen clears the arms and the card holder.
- **Two-sided cards** pause halfway. Turn the card over about its long edge, like turning a calendar page, so the left and right ends stay where they were, then press Resume.
- **Keep the plate clean**: the nozzle touches the bare plate to find Z, so debris there changes the pen height.
- **Stop button**: keep a hand near it on the first few prints. If anything looks wrong, stop the print and raise the pen in the holder.
