# Font credits

The pen draws single-stroke (one line per letter) fonts. The editor shows the same glyphs as web fonts (`public/fonts/cards/*.woff`), generated from the stroke data.

## Hershey fonts

The Hershey-based pen fonts (Sans, Serif, Script, Bold) come from the Hershey vector fonts, created by Dr. A. V. Hershey at the US National Bureau of Standards (NBS) in the 1960s and 1970s. They are in the public domain. The glyph data (`src/lib/cards/hershey-futural.ts` and `src/lib/cards/fonts/hershey-*.ts`) was taken from the `hersheytext` JavaScript package and the Evil Mad Scientist Hershey Text set. That package is MIT licensed; its license is in [`src/lib/cards/fonts/LICENSE-hersheytextjs-MIT.txt`](src/lib/cards/fonts/LICENSE-hersheytextjs-MIT.txt). Comments in those files point at an upstream `scripts/font-sources/` path that is not part of this repository.

## EMS Readability

The "Clean" pen font is EMS Readability, from the Evil Mad Scientist Hershey Text font set. Its license and provenance are in
[`src/lib/cards/fonts/LICENSE-EMSReadability.txt`](src/lib/cards/fonts/LICENSE-EMSReadability.txt), which ships with the source and must stay with any copy of that font data.
