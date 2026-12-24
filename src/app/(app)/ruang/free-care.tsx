// Tanpa Tagihan on a treatment that has not started (P06, rulebook 23): the doctor or the nurse marks it as care for a clinical complaint or an incident of the
// patient. Read apart from the checklist: when it cannot be read, or the reader may not mark, only the state shows.
import "server-only";
import Link from "next/link";
import { cache } from "react";
import { StatusBadge } from "../../../components/ui/status-badge";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import type { RenderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type FreeCare, freeCare } from "../../../modules/treatment/free-care";
import { FreeCareForm, FreeCareUndo } from "./free-care-form";
import { ROOM_BUTTONS } from "./labels";

const read = cache(async (visit: string): Promise<FreeCare | null> => {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  return withTenantContext(await appPool(), rc.active.context, (db) => freeCare(db, visit)).catch((e) => {
    if (!(e instanceof CommandError)) console.error("ruang: reader failed", { reader: "free_care", error: e instanceof Error ? e.name : "unknown" });
    return null;
  });
});
const day = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso));

export async function FreeCareMark({ ctx, visit, item, name, started, unpaid }: { ctx: RenderedContext; visit: string; item: string; name: string; started: boolean; unpaid?: boolean }) {
  const f = await read(visit);
  if (!f) return null;
  const mark = f.items.find((x) => x.plan_item_id === item);
  const causes = [...f.complaints.map((c) => ({ id: `complaint:${c.id}`, label: `Keluhan ${day(c.at)}${c.open ? "" : " (selesai)"}` })), ...f.incidents.map((c) => ({ id: `incident:${c.id}`, label: `Insiden ${day(c.at)}` }))];
  if (!mark && (!f.can_mark || started)) return null;
  // Care for a problem of an earlier treatment never waits for money, but it needs the complaint first: say so where it is stopped.
  if (!mark && causes.length === 0) return unpaid ? (
    <p className="m-0 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
      {"Menangani keluhan dari perawatan sebelumnya? Laporkan dulu keluhannya, lalu tandai Tanpa Tagihan di sini. "}
      <Link href={`/keluhan/baru?visit=${visit}`} className="font-medium text-primary no-underline hover:underline">Laporkan Keluhan</Link>
    </p>
  ) : null;
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 ${ROOM_BUTTONS}`}>
      {mark ? (
        <>
          <StatusBadge tone="success">Tanpa tagihan</StatusBadge>
          <span className="min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`${mark.cause === "complaint" ? "Perawatan untuk keluhan" : "Perawatan untuk insiden"}, ditandai ${mark.marked_by}`}</span>
          {f.can_mark && !started && <FreeCareUndo ctx={ctx} visit={visit} item={item} name={name} />}
        </>
      ) : <FreeCareForm ctx={ctx} visit={visit} item={item} name={name} causes={causes} />}
    </div>
  );
}
