#!/bin/zsh
# Builds every STL (binary).  Run from this folder.
set -e
OS=${OPENSCAD:-openscad}
mkdir -p stl preview
build() { n=$1; p=$2; shift 2; $OS -D "part=\"$p\"" "$@" --export-format binstl -o stl/$n.stl pen_holder.scad; }
# --- carriers, tube, nuts
build S_Carrier carrier -D 'fam="S"' -D keyed=false
build S_Sq_Carrier carrier -D 'fam="S"'
build S_Sq_Tube tube_s -D 'fam="S"'
build L_Carrier carrier -D 'fam="L"'
build L_Tube tube_l -D 'fam="L"'
build S_Nut nut -D 'fam="S"'
build L_Nut nut -D 'fam="L"'
# --- couplers: bore chosen for the collet it is paired with; _Stop = closed back (pen end rests on it)
for b in 5.3 8.8 11.8; do
  build S_Coupler_B$b coupler -D 'fam="S"' -D cp_bore=$b -D keyed=false
  build S_Coupler_B${b}_Stop coupler -D 'fam="S"' -D cp_bore=$b -D cp_closed=true -D keyed=false
  build S_Sq_Coupler_B$b coupler -D 'fam="S"' -D cp_bore=$b
  build S_Sq_Coupler_B${b}_Stop coupler -D 'fam="S"' -D cp_bore=$b -D cp_closed=true
  build S_Spacers_B$b spacers -D 'fam="S"' -D cp_bore=$b
done
build L_Coupler_B16.3 coupler -D 'fam="L"' -D cp_bore=16.3
build L_Coupler_B16.3_Stop coupler -D 'fam="L"' -D cp_bore=16.3 -D cp_closed=true
build L_Spacers_B16.3 spacers -D 'fam="L"' -D cp_bore=16.3
# --- collets: one per diameter range
build S_Collet_2-5     collet_print -D 'fam="S"' -D col_lo=2    -D col_hi=5
build S_Collet_5-8.5   collet_print -D 'fam="S"' -D col_lo=5    -D col_hi=8.5
build S_Collet_8-11.5  collet_print -D 'fam="S"' -D col_lo=8    -D col_hi=11.5
build L_Collet_11.5-14 collet_print -D 'fam="L"' -D col_lo=11.5 -D col_hi=14
build L_Collet_13.5-16 collet_print -D 'fam="L"' -D col_lo=13.5 -D col_hi=16
