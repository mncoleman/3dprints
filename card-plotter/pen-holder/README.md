# Pen holder

A stiff, modular pen holder for writing with a Bambu Lab A1. It mounts on the **Cap** of the [A1 Plotter Module](https://makerworld.com/en/models/2433877) on MakerWorld; download the Cap there. Everything else is here.

How it works, top to bottom:

1. **Tube**: slides into the Cap's dovetail groove. Square bore.
2. **Carrier**: a leaf-spring block. Its stub presses into the top of the Tube. The spring lets the pen give about 1 mm when it presses on the card (about 2 N/mm, 1.5 mm hard stop).
3. **Coupler**: a long square tube. Feed it up through the Tube until it clicks into the carrier. Being square, it cannot turn, so you can tighten the nut without holding anything. It has a threaded collar and a socket at the bottom.
4. **Collet**: plugs into the coupler's socket. Its fingers close evenly around the pen right at the tip, so the pen stays centred.
5. **Nut**: screws onto the collar. Its internal cone closes the collet fingers.

To swap pens: loosen the nut, pull the pen out, change the collet if the new pen is a different size, push the pen in and tighten the nut.

## Collets

| Pen diameter at the tip | Collet | Coupler |
|---|---|---|
| 2 to 5 mm (bare refills) | `S_Collet_2-5` | `S_Sq_Coupler_B5.3` or `B11.8` |
| 5 to 8.5 mm (thin pens) | `S_Collet_5-8.5` | `S_Sq_Coupler_B8.8` or `B11.8` |
| 8 to 11.5 mm (most ballpoint and gel pens) | `S_Collet_8-11.5` | `S_Sq_Coupler_B11.8` |

The 11.5 mm coupler (`S_Sq_Coupler_B11.8`) takes every collet. The smaller bores only guide thin refills along their length. For another range, run `./make_collet.sh 3 6` (keep the span under 3.5 mm). Measure the pen within the last 15 mm of its tip.

`_Stop` couplers have a closed top: the back of the pen rests on it, so the same pen always sits at the same depth. Spacer discs (`S_Spacers_*`) under the lid lower the tip in 1 and 2 mm steps. This suits short pens and refills (about 100 to 110 mm).

## Print

Ready-sliced for the Bambu Lab A1 with a 0.4 mm nozzle and the Bambu Lab Textured PEI Plate, in `print/`. The pen holder mounts on the A1's print head (through the Cap), so it is for the full-size A1 only:

| File | Parts | Material | Time |
|---|---|---|---|
| `pen-holder-square-core-PLA.gcode.3mf` | Tube, carrier, 11.5 mm coupler, nut | PLA, 0.16 mm, 4 walls, 40% infill, brim | about 5 h 25 m |
| `pen-holder-square-PLA.gcode.3mf` | Same, plus the 5.3 and 8.8 mm couplers | PLA | about 8 h 40 m |
| `pen-holder-collets-TPU.gcode.3mf` | The three collets | **TPU** (95A), 100% infill, brim | about 1 h 15 m |

Print the collets in TPU. Rigid collets (PLA, PETG) snapped at the base of the fingers. The TPU fingers are wide and thicken toward their root.

All STLs are in `stl/`, already in print orientation, and print without supports. Check in the slice preview that the carrier's 0.9 mm leaf gaps stay open.

## Status

The round-bore version of the carrier, coupler and nut has been printed and fitted. The square Tube, square carrier and square coupler, and the TPU collets, are new and have not been printed yet. Check that the coupler slides through the Tube and clicks into the carrier without forcing.

## Source

`pen_holder.scad` is the single parametric source; `./render_all.sh` rebuilds every STL. Parts: `tube_s`, `carrier`, `coupler`, `collet`/`collet_print`, `nut`, `spacers`. The square interface is on by default (`keyed`).

Other files in `stl/`:

- `S_Carrier` and `S_Coupler_B*` (no `Sq`): the round version, for the A1 Plotter Module's own Tube. The coupler can spin while you tighten the nut, so hold its collar.
- `L_*`: a large family for 11.5 to 16 mm markers, with its own `L_Tube`. Round, not tested.

The Tube was modelled from scratch. Only its dovetail is shaped to fit the Cap's groove: 7.3 mm wide at the mouth, 10.0 mm at 2.5 mm deep, 3.0 mm deep and 25 mm long, with a 0.10 mm clearance per side. The pen axis is 12 mm in front of the plate the Cap mounts on.

Designs licensed CC BY-NC-SA 4.0 (see `LICENSE-designs.md` at the repository root).
