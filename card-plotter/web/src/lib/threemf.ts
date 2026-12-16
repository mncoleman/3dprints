import { strToU8, zipSync, type Zippable } from "fflate";
import { md5Hex } from "./md5";

// A minimal .gcode.3mf: the G-code is plate 1 of a project with no models. Same file list and XML as the
// bridge's make_3mf (bridge/cardbridge/printer.py).

function sliceInfo(seconds: number): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n' +
    '  <header>\n    <header_item key="X-BBL-Client-Type" value="slicer"/>\n' +
    '    <header_item key="X-BBL-Client-Version" value="01.10.00.00"/>\n  </header>\n' +
    '  <plate>\n    <metadata key="index" value="1"/>\n' +
    `    <metadata key="prediction" value="${Math.round(seconds || 0)}"/>\n` +
    '    <metadata key="weight" value="0.00"/>\n    <metadata key="outside" value="false"/>\n' +
    '    <metadata key="support_used" value="false"/>\n    <metadata key="label_object_enabled" value="false"/>\n' +
    "  </plate>\n</config>\n"
  );
}

/** thumbnail: PNG bytes shown on the printer's screen; seconds: the time estimate shown with it. */
export function make3mf(gcode: Uint8Array, seconds: number, thumbnail?: Uint8Array): Uint8Array {
  const files: Zippable = {
    "[Content_Types].xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
        '<Default Extension="gcode" ContentType="text/x.gcode"/></Types>'
    ),
    "_rels/.rels": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Target="/3D/3dmodel.model" Id="rel-1" ' +
        'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'
    ),
    "3D/3dmodel.model": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<model unit="millimeter" xml:lang="en-US" ' +
        'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">' +
        "<resources/><build/></model>"
    ),
    "Metadata/plate_1.gcode": gcode,
    "Metadata/plate_1.gcode.md5": strToU8(md5Hex(gcode)),
    "Metadata/slice_info.config": strToU8(sliceInfo(seconds)),
  };
  if (thumbnail) for (const n of ["plate_1.png", "plate_1_small.png", "top_1.png"]) files["Metadata/" + n] = thumbnail;
  return zipSync(files, { level: 6 });
}
