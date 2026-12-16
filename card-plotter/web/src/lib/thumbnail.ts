import { strokesToCardFrame, type CardSettings, type Stroke } from "@/lib/cards";

/** A PNG picture of the card (pen strokes on a card) for the printer's screen, drawn on a 512 px square. */
export async function cardThumbnail(strokes: Stroke[], s: CardSettings): Promise<Uint8Array | undefined> {
  const size = 512;
  const k = (size - 32) / s.card_w;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return undefined;
  ctx.fillStyle = "#e5e7eb";
  ctx.fillRect(0, 0, size, size);
  const ox = 16;
  const oy = (size - s.card_h * k) / 2;
  ctx.fillStyle = "#faf7f0";
  ctx.fillRect(ox, oy, s.card_w * k, s.card_h * k);
  ctx.strokeStyle = "#1d2433";
  ctx.lineWidth = Math.max(1, 0.35 * k);
  ctx.lineCap = ctx.lineJoin = "round";
  for (const st of strokesToCardFrame(strokes, s)) {
    ctx.beginPath();
    st.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(ox + x * k, oy + y * k) : ctx.lineTo(ox + x * k, oy + y * k)));
    if (st.length === 1) ctx.lineTo(ox + st[0][0] * k + 0.1, oy + st[0][1] * k);
    ctx.stroke();
  }
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/png"));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
}
