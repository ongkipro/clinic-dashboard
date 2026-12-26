// The requests that wait for a doctor, met where the doctor and the facility head start their day (AU-clinical-4): one line above Antrean Dokter, as long as one waits. The
// same rows as Permintaan Klinis › Menunggu and the number beside it in the menu (shell/counts.ts).
import { ClipboardList } from "lucide-react";
import Link from "next/link";
import { listRequests } from "../../../modules/clinical/requests/requests";
import { requestContext } from "../../../modules/org/context/store";
import { ownRead } from "../pemeriksaan/own-read";
import { SUBSTITUTION_DECIDERS } from "./data";

export async function RequestsWaiting() {
  const rc = await requestContext();
  if (rc.kind !== "ok" || !rc.active.context.activeBranchId || !SUBSTITUTION_DECIDERS.has(rc.active.context.actingRole)) return null;
  const n = (await ownRead("clinical-requests", (db) => listRequests(db, "pending")))?.requests.length ?? 0;
  if (n === 0) return null;
  return (
    <section aria-label="Permintaan Klinis" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-warning/30 bg-warning-soft/55 px-3 py-2 text-sm">
      <p className="m-0 flex min-w-0 items-center gap-2 font-medium"><ClipboardList aria-hidden="true" className="size-4 shrink-0 text-warning" />{`${n} permintaan klinis menunggu keputusan`}</p>
      <Link href="/permintaan" className="inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline">Buka Permintaan Klinis</Link>
    </section>
  );
}
