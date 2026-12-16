import type { Metadata } from "next";
import { requireOwner } from "@/lib/admin";
import { CalibrateApp } from "@/components/cards/calibrate-app";

export const metadata: Metadata = { title: "Calibrate cards" };
export const dynamic = "force-dynamic";

export default async function CalibratePage() {
  await requireOwner(); // the owner only
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header><h1 className="text-2xl font-semibold">Calibrate</h1><p className="text-muted-foreground">Move the pen over each corner of the card from your phone, then save where the card sits.</p></header>
      <CalibrateApp />
    </div>
  );
}
