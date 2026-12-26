// Where a request from the Halaman Pasien (VF-3) is met in the day: a line on Hari Ini, and on the appointment it is about. Each reads on its own.
import { MessageSquareText } from "lucide-react";
import Link from "next/link";
import { pageRequests } from "../../../../modules/crm/patient-page/links";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ownRead } from "../../pemeriksaan/own-read";
import { AnswerForm } from "./forms";
import { KIND, READERS, when, wish } from "./labels";

const box = "flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-warning/30 bg-warning-soft/55 px-3 py-2 text-sm";
const icon = <MessageSquareText aria-hidden="true" className="size-4 shrink-0 text-warning" />;

export async function AskedToday({ role }: { role: string }) {
  if (!READERS.includes(role)) return null;
  const rows = await ownRead("patient-requests", (db) => pageRequests(db));
  if (!rows?.length) return null;
  return (
    <section aria-label="Permintaan pasien" className={box}>
      <p className="m-0 flex min-w-0 items-center gap-2 font-medium">{icon}{`${rows.length} permintaan pasien menunggu jawaban`}</p>
      <Link href="/jadwal/permintaan-pasien" className="inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline">Buka Permintaan Pasien</Link>
    </section>
  );
}

export async function AskedHere({ ctx, appointment }: { ctx: RenderedContext; appointment: string }) {
  if (!READERS.includes(ctx.r)) return null;
  const rows = await ownRead("patient-requests", (db) => pageRequests(db, { appointment }));
  if (!rows?.length) return null;
  return (
    <>
      {rows.map((r) => (
        <section key={r.id} aria-label="Permintaan pasien" className={box}>
          <p className="m-0 flex min-w-0 flex-1 basis-60 items-start gap-2">{icon}<span className="min-w-0 [overflow-wrap:anywhere]"><strong>{`${KIND[r.kind]} diminta pasien ${when(r.at, r.timezone)}.`}</strong>{` ${[wish(r), r.note && `"${r.note}"`].filter(Boolean).join(" · ")}`}</span></p>
          <AnswerForm ctx={ctx} id={r.id} name={r.patient_name} />
        </section>
      ))}
    </>
  );
}
