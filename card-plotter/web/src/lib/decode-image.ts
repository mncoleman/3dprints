import { MAX_IMAGE_UPLOAD_BYTES, MAX_RASTER_SIDE, sniffImageType, type GrayRaster } from "@/lib/cards";

/** A PNG, JPEG or WebP file -> the grayscale working copy (at most 512 px a side), decoded in the browser. */
export async function fileToGray(file: File): Promise<GrayRaster> {
  if (file.size > MAX_IMAGE_UPLOAD_BYTES) throw new Error("over 8 MB");
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (!sniffImageType(head)) throw new Error("not a PNG, JPEG or WebP picture");
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("could not be read");
  }
  const k = Math.min(1, MAX_RASTER_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k));
  const h = Math.max(1, Math.round(bmp.height * k));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff"; // transparent areas become white
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]);
  return { w, h, data };
}
