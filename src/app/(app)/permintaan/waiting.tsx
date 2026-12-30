// The requests that wait for a doctor, met where the doctor and the facility head start their day (AU-clinical-4): one line above Antrean Dokter, as long as one waits. The
// same rows as Permintaan Klinis › Menunggu and the number beside it in the menu (shell/counts.ts).
import Link from "next/link";
import { Notice } from "../../../components/ui/notice";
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
    <Notice tone="todo" role="region" aria-label="Permintaan Klinis">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 font-normal text-foreground">
        <p className="m-0 min-w-0 font-medium">{`${n} permintaan klinis menunggu keputusan`}</p>
        <Link href="/permintaan" className="inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline">Buka Permintaan Klinis</Link>
      </div>
    </Notice>
  );
}
