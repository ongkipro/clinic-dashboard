// Where a request from the Halaman Pasien (VF-3) is met in the day: a line on Hari Ini, and on the appointment it is about. Each reads on its own.
import Link from "next/link";
import { Notice } from "../../../../components/ui/notice";
import { pageRequests, requestBills } from "../../../../modules/crm/patient-page/links";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ownRead } from "../../pemeriksaan/own-read";
import { AnswerForm } from "./forms";
import { goods, KIND, READERS, when, wish } from "./labels";

export async function AskedToday({ role }: { role: string }) {
  if (!READERS.includes(role)) return null;
  const rows = await ownRead("patient-requests", (db) => pageRequests(db));
  if (!rows?.length) return null;
  return (
    <Notice tone="todo" role="region" aria-label="Permintaan pasien">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 font-normal text-foreground">
        <p className="m-0 min-w-0 font-medium">{`${rows.length} permintaan pasien menunggu jawaban`}</p>
        <Link href="/jadwal/permintaan-pasien" className="inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline">Buka Permintaan Pasien</Link>
      </div>
    </Notice>
  );
}

export async function AskedHere({ ctx, appointment }: { ctx: RenderedContext; appointment: string }) {
  if (!READERS.includes(ctx.r)) return null;
  const rows = await ownRead("patient-requests", (db) => pageRequests(db, { appointment }));
  if (!rows?.length) return null;
  return (
    <>
      {rows.map((r) => (
        <Notice key={r.id} tone="todo" role="region" aria-label="Permintaan pasien">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 font-normal text-foreground">
            <p className="m-0 min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]"><strong>{`${KIND[r.kind]} diminta pasien ${when(r.at, r.timezone)}.`}</strong>{` ${[wish(r), r.note && `"${r.note}"`].filter(Boolean).join(" · ")}`}</p>
            <AnswerForm ctx={ctx} id={r.id} name={r.patient_name} />
          </div>
        </Notice>
      ))}
    </>
  );
}

/** On the bill made for a request for products (0656): the patient still waits. Only the answer finishes the request (DEC-375), so it is offered here, never sent by itself. */
export async function AskedBill({ ctx, invoice }: { ctx: RenderedContext; invoice: string }) {
  if (!READERS.includes(ctx.r)) return null;
  const rows = await ownRead("patient-requests", async (db) => {
    const open = (await pageRequests(db)).filter((r) => r.kind === "produk");
    const of = new Set((await requestBills(db, open.map((r) => r.id))).filter((b) => b.live && b.id === invoice).map((b) => b.request_id));
    return open.filter((r) => of.has(r.id));
  });
  return rows?.map((r) => (
    <Notice key={r.id} tone="todo" role="region" aria-label="Permintaan pasien">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 font-normal text-foreground">
        <p className="m-0 min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]"><strong>Tagihan ini dari Permintaan Pasien. Pasien belum dijawab.</strong>{` ${[goods(r), wish(r)].filter(Boolean).join(" · ")}`}</p>
        <AnswerForm ctx={ctx} id={r.id} name={r.patient_name} products />
      </div>
    </Notice>
  )) ?? null;
}
