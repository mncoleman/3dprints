import "server-only";
import { db } from "@/lib/db";
import { AppError } from "@/lib/server/errors";
import { decodeToGray, ImageRejected } from "@/lib/server/cards-decode";
import { checkUploadLength, encodeRaster, MAX_IMAGE_UPLOAD_BYTES, type CardImage, type CardDoc, type GrayRaster } from "@/lib/cards";
import { isUuid } from "@/lib/server/ids";

// Pictures for the Cards app (owner-only). The upload is decoded and reduced to a small grayscale working
// copy; the original is never stored. Every query filters by user_id (no RLS in this app).

const MAX_PER_USER = 300;

/** Read, validate and store one uploaded picture. The body is the raw file. */
export async function storeUpload(userId: string, request: Request): Promise<{ id: string; w: number; h: number }> {
  // The proxy silently TRUNCATES bodies over 10 MB, so the declared length is checked before anything is read.
  const len = checkUploadLength(request.headers.get("content-length"));
  if (!len.ok) throw new AppError(len.error, len.status);
  const buf = Buffer.from(await request.arrayBuffer());
  if (buf.length !== len.length || buf.length > MAX_IMAGE_UPLOAD_BYTES) throw new AppError("The upload was cut short. Try again", 400);

  let raster: GrayRaster;
  try {
    raster = await decodeToGray(buf);
  } catch (e) {
    if (e instanceof ImageRejected) throw new AppError(e.message, 415);
    throw e;
  }

  const { rows: cnt } = await db.query(`select count(*)::int as n from card_images where user_id = $1`, [userId]);
  if (cnt[0].n >= MAX_PER_USER) {
    await pruneUnused(userId, "1 hour");
    const again = await db.query(`select count(*)::int as n from card_images where user_id = $1`, [userId]);
    if (again.rows[0].n >= MAX_PER_USER) throw new AppError("Too many pictures are stored. Delete some saved cards first", 409);
  } else if (cnt[0].n % 25 === 24) {
    await pruneUnused(userId, "7 days");
  }
  const { rows } = await db.query(
    `insert into card_images (user_id, width, height, gray) values ($1, $2, $3, $4) returning id`,
    [userId, raster.w, raster.h, Buffer.from(raster.data)]
  );
  return { id: rows[0].id as string, w: raster.w, h: raster.h };
}

/** Delete this user's pictures that no saved design uses and that are older than `age`. */
async function pruneUnused(userId: string, age: string) {
  await db.query(
    `delete from card_images i
      where i.user_id = $1 and i.created_at < now() - $2::interval
        and not exists (
          select 1 from card_designs d
           where d.user_id = $1
             and (position(i.id::text in d.doc::text) > 0 or position(i.id::text in coalesce(d.doc_back::text, '')) > 0))`,
    [userId, age]
  );
}

/** The wire bytes of one working copy (see encodeRaster), or a 404 for a missing or somebody else's id. */
export async function getImageBytes(userId: string, id: string): Promise<Uint8Array> {
  if (!isUuid(id)) throw new AppError("Picture not found", 404);
  const { rows } = await db.query(`select width, height, gray from card_images where id = $1 and user_id = $2`, [id, userId]);
  if (!rows[0]) throw new AppError("Picture not found", 404);
  return encodeRaster({ w: rows[0].width, h: rows[0].height, data: new Uint8Array(rows[0].gray) });
}

export function imageIds(docs: Pick<CardDoc, "images">[]): string[] {
  return [...new Set(docs.flatMap((d) => (d.images ?? []).map((i: CardImage) => i.id)))];
}

/** Working copies for these ids that belong to the user. Ids that are missing or not theirs are simply absent. */
export async function loadRasters(userId: string, ids: string[]): Promise<Record<string, GrayRaster>> {
  if (!ids.length) return {};
  const { rows } = await db.query(`select id, width, height, gray from card_images where user_id = $1 and id = any($2::uuid[])`, [userId, ids]);
  const out: Record<string, GrayRaster> = {};
  for (const r of rows) {
    if (r.gray.length === r.width * r.height) out[r.id as string] = { w: r.width, h: r.height, data: new Uint8Array(r.gray) };
  }
  return out;
}

/** A design may only reference the caller's own pictures. */
export async function assertOwnImages(userId: string, docs: Pick<CardDoc, "images">[]) {
  const ids = imageIds(docs);
  if (!ids.length) return;
  const found = await loadRasters(userId, ids);
  if (ids.some((id) => !found[id])) throw new AppError("A picture on this card was not found. Add it again", 422);
}
