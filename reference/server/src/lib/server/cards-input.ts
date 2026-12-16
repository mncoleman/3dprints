import "server-only";
import { AppError } from "@/lib/server/errors";
import type { DesignInput, JobInput } from "@/lib/server/cards";

// Shape checks for request bodies. Anything unknown is ignored, never passed on.

const str = (v: unknown, name: string): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new AppError(`${name} must be text`, 400);
  return v;
};
const obj = (v: unknown, name: string): Record<string, unknown> | undefined => {
  if (v === undefined) return undefined;
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new AppError(`${name} must be an object`, 400);
  return v as Record<string, unknown>;
};
const list = (v: unknown, name: string): unknown[] | undefined => {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > 20) throw new AppError(`${name} must be a short list`, 400);
  return v;
};
const back = (v: unknown): string | null | undefined => {
  if (v === undefined || v === null) return v as undefined | null;
  return str(v, "back");
};

export function designInput(b: Record<string, unknown>): DesignInput {
  return {
    title: str(b.title, "title"),
    front: str(b.front, "front"),
    back: back(b.back),
    front_images: list(b.front_images, "front_images"),
    back_images: list(b.back_images, "back_images"),
    settings: obj(b.settings, "settings"),
  };
}

export function jobInput(b: Record<string, unknown>): JobInput {
  const id = str(b.design_id, "design_id");
  if (id !== undefined && !/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("design_id is not valid", 400);
  return { design_id: id, ...designInput(b) };
}
