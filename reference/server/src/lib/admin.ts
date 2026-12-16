import "server-only";
import { NextResponse } from "next/server";

/**
 * AUTH STUB: replace with your own login. Every cards page and owner API route calls one of these.
 * The cards app is single-user: `actorId` is the users.id that owns designs, jobs and calibration.
 */
export interface Owner { actorId: string }

async function currentOwner(): Promise<Owner | null> {
  // e.g. read your session cookie here and return { actorId: user.id } for the plotter's owner, else null.
  throw new Error("Wire up your own auth in src/lib/admin.ts");
}

/** Page guard. */
export async function requireOwner(): Promise<Owner> {
  const o = await currentOwner();
  if (!o) throw new Error("Not signed in");
  return o;
}

/** API guard: the owner, or a 401 NextResponse to return directly. */
export async function getOwnerOr403(): Promise<Owner | NextResponse> {
  const o = await currentOwner();
  return o ?? NextResponse.json({ error: "unauthenticated" }, { status: 401 });
}
