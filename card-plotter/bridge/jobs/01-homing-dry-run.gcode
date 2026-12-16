; cards-plotter first test: PEN REMOVED. Homes, probes Z on flat guard at X40 Y240,
; traces the card outline at Z12 (nozzle coords, pen offset 0), lowers to Z5 at the card centre, holds 10 s, parks.
M1002 gcode_claim_action : 2
G21
G90
M104 S0
M140 S0
M204 S2000
G91
G1 Z20 F600
G90
G28 X Y
G91
G1 Z5 F600
G90
G0 X40 Y240 F6000
G28 Z
G0 Z12 F600
M1002 gcode_claim_action : 0
M73 P0 R1
G0 X64.5 Y79.9 F3000
G0 X191.5 Y79.9
G0 X191.5 Y156.1
G0 X64.5 Y156.1
G0 X64.5 Y79.9
G0 X128 Y118
G1 Z5 F300
G4 S10
G0 Z12 F600
G0 X128 Y256 F6000
M400
M73 P100 R0
