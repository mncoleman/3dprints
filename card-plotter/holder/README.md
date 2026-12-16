# Card holder and clips

A magnetic holder for one 3x5 index card, held in the middle of the A1's bed by L-shaped fence clips that hook over the edges of the build plate. No measuring: a small spring at the tip of each clip takes up about +/- 1 mm of plate size.

![Layout](preview_layout.png)

- **Holder** (`stl/holder.stl`): 147.9 x 97.1 x 2.4 mm. The card sits in a 0.8 mm pocket with finger notches at the ends. Six 6 x 2 mm magnet pockets on the underside.
- **Side clips** (`stl/clip_side.stl`, print 4): two on the left edge, two on the right.
- **Back clips** (`stl/clip_end.stl`, print 2): two on the back edge, 50 mm either side of the centre. They straddle the plate's rear handle.
- **Front clip** (`stl/clip_front.stl`, print 1): one, centred on the front edge. Its arm is 10 mm longer to hook over the plate's front lip.
- Each clip has two 6 x 2 mm magnet pockets under its arm: 22 magnets in total. Glue them in flush.

The clips only fence the holder in; the magnets keep it flat. The holder centres the card at bed X128, Y128, which is the card editor's default card centre.

## Print

Ready-sliced in `print/` for the A1, textured PEI plate:

| File | Material |
|---|---|
| `card-holder-PLA.gcode.3mf` | PLA, about 1 h 40 m |
| `card-clips-PETG.gcode.3mf` | PETG: all 7 clips (4 side, 2 back, 1 front), about 2 h 5 m |

Print the clips in PETG so the springs flex. The clips print upside down (arm on the bed, leg up).

`card_holder.scad` is the parametric source (`part` = holder | clip_side | clip_end | clip_front | test | layout). The plate's front lip and rear handle were measured from a render of the Bambu PEI plate (257 mm square, 10 mm front lip). Print the `test` part first if your plate differs.

Designs licensed CC BY-NC-SA 4.0 (see `LICENSE-designs.md` at the repository root).
