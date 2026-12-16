#!/bin/zsh
# Usage: ./make_collet.sh <d_lo> <d_hi>     e.g. ./make_collet.sh 3 6
# Builds a collet for any diameter range (keep d_hi - d_lo <= 3.5 for S / 2.5 for L).  Family L if d_hi > 11.5.
lo=$1; hi=$2; fam=S; (( hi > 11.5 )) && fam=L
${OPENSCAD:-openscad} -D 'part="collet_print"' -D "fam=\"$fam\"" -D col_lo=$lo -D col_hi=$hi \
  --export-format binstl -o stl/Custom_Collet_${lo}-${hi}.stl pen_holder.scad
