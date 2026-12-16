// Decoding for Cards pictures. Deliberately free of "server-only" and of "@/" imports so the node test runner
// can load it; nothing in the browser bundle imports it (sharp is native).
import { MAX_RASTER_SIDE, sniffImageType, type GrayRaster } from "../cards/image";

/** Refuse anything that would decode to more than this many pixels (a decompression bomb guard). */
const MAX_PIXELS = 40_000_000;

export class ImageRejected extends Error {}

/**
 * Bytes of an uploaded PNG, JPEG or WebP -> the grayscale working copy (at most 512 px on a side). The type is
 * taken from the magic bytes; the original is never kept. Transparent areas become white, and a phone photo's
 * EXIF rotation is applied.
 */
export async function decodeToGray(buf: Buffer): Promise<GrayRaster> {
  if (!sniffImageType(buf)) throw new ImageRejected("Use a PNG, JPEG or WebP picture");
  const sharp = (await import("sharp")).default;
  try {
    const { data, info } = await sharp(buf, { limitInputPixels: MAX_PIXELS, failOn: "error" })
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize(MAX_RASTER_SIDE, MAX_RASTER_SIDE, { fit: "inside", withoutEnlargement: true })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 1) throw new ImageRejected("That picture could not be read");
    return { w: info.width, h: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.length).slice() };
  } catch (e) {
    if (e instanceof ImageRejected) throw e;
    throw new ImageRejected("That picture could not be read");
  }
}
