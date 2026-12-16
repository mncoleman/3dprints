import type { Metadata } from "next";
import { requireOwner } from "@/lib/admin";
import { CardsApp } from "@/components/cards/cards-app";

export const metadata: Metadata = { title: "Cards" };
export const dynamic = "force-dynamic";

export default async function CardsPage() {
  await requireOwner(); // the owner only
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header><h1 className="text-2xl font-semibold">Index cards</h1><p className="text-muted-foreground">Write a 3x5 card and send it to the pen on the printer.</p></header>
      <CardsApp />
    </div>
  );
}
