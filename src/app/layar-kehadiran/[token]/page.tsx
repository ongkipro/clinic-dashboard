// Layar Kehadiran (PF-1, 0480): the code that proves somebody stands in this branch, on a tablet, a TV or the front office computer. A paired device, not a
// staff session: the token in the path is its credential (only the hash is stored) and it carries the branch, its clock and the code, nothing about a person.
// The code is new every minute; the one before it still counts, so nobody is caught by the change. A revoked or unknown link shows one neutral text.
import { MonitorSmartphone } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CLINIC_ICONS } from "../../../lib/icons";
import { screenFeed } from "../../../modules/attendance/attendance";
import { appPool } from "../../../modules/org/context/store";
import { qrToSvgPath } from "../../(auth)/aktifkan-2fa/qr";
import { ScreenCode } from "./code";

export const instant = false;
export const metadata: Metadata = { title: "Layar Kehadiran", robots: { index: false, follow: false }, referrer: "no-referrer", icons: CLINIC_ICONS };
const TEXT = "text-[clamp(1.25rem,2.5vmin,2.5rem)] leading-snug";

async function Screen({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const feed = await screenFeed(await appPool(), (await params).token);
  if (!feed) {
    return (
      <main className={`grid min-h-dvh place-content-center gap-3 bg-[var(--bg-grouped)] p-8 text-center ${TEXT}`}>
        <MonitorSmartphone aria-hidden="true" strokeWidth={1.25} className="mx-auto size-[4em] text-[var(--tint)]" />
        <p className="m-0 font-semibold">Layar ini belum dipasangkan atau sudah dicabut.</p>
        <p className="m-0 text-[var(--label-2)]">Buka Kehadiran › Layar kode di komputer staf, lalu pasangkan layar ini lagi.</p>
      </main>
    );
  }
  const qr = qrToSvgPath(`${process.env.APP_URL ?? ""}/saya/kehadiran?kode=${feed.code}`);
  return (
    <main aria-label={`Kode kehadiran ${feed.branch}`} className="grid min-h-dvh grid-cols-[minmax(0,1fr)] content-center justify-items-center gap-[clamp(1rem,3vmin,2.5rem)] bg-[var(--bg-grouped)] p-[clamp(1rem,3vmin,3rem)] text-center">
      <ScreenCode key={feed.until} branch={feed.branch} code={feed.code} now={feed.now} until={feed.until} tz={feed.timezone}>
        <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label="Kode QR untuk membuka Kehadiran Saya" shapeRendering="crispEdges" className="block size-[clamp(11rem,38vmin,26rem)] rounded-[var(--radius-group)] bg-white">
          <path d={qr.path} fill="#000" />
        </svg>
      </ScreenCode>
    </main>
  );
}

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  return (
    <Suspense fallback={<main className="grid min-h-dvh place-items-center bg-[var(--bg-grouped)]"><p className={`m-0 ${TEXT}`}>Memuat kode…</p></main>}>
      <Screen params={params} />
    </Suspense>
  );
}
