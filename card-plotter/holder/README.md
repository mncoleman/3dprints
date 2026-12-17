# Card holder

**Built for the Bambu Lab A1 (not the A1 mini) with the Bambu Lab Textured PEI Plate** (257 mm square, 10 mm front lip, rear handle tab at X94 to X165). The arms and clips are sized to that plate's edges. Print files are sliced for the A1, 0.4 mm nozzle, Textured PEI Plate.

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

## Spring-arm version (new, not printed yet)

`card_holder_spring.scad`: instead of the fence clips, four spring arms clip into the holder (two T-heads each) and hook over the plate edges. Each arm is 4 mm shorter than the gap it spans, so you stretch it about 4 mm to hook it on; all four pull outward and hold the holder centred under tension.

![Spring arms](preview_spring_top.png)

- Spring: 3 flat rings (1.2 mm bars, 3 mm tall) per arm, about 1 N/mm: roughly 4 N per arm hooked on (3 to 5 N for a plate that is 1 mm off). Bending strain about 1.3% in use and 2.5% if over-stretched to 8 mm while fitting; PETG yields at about 3.5 to 4%. The links between rings are 3 to 4 mm wide with rounded inside corners.
- The holder centres itself (opposite arms balance) and resists about 2 N per mm of push. Run the calibration card once after fitting it.
- Hook legs drop 12 mm below the plate. The front arm hooks over the plate's front lip, the back arm over the rear handle tab.
- Holder and arms are 3.0 mm thick, so every magnet pocket has a 1.0 mm roof. Magnets: 6 in the holder, 2 in each side arm, 3 in the front and back arms (16 total).

| File | Parts | Material |
|---|---|---|
| `print/spring-holder-PLA.gcode.3mf` | Holder | PLA, about 1 h 55 m |
| `print/spring-arms-PETG.gcode.3mf` | 2 side arms, front arm, back arm (printed upside down) | PETG, about 2 h 25 m |

STLs: `stl/spring_holder.stl`, `stl/arm_side.stl` (x2), `stl/arm_front.stl`, `stl/arm_back.stl`.

Designs licensed CC BY-NC-SA 4.0 (see `LICENSE-designs.md` at the repository root).
