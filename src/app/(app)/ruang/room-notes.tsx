// What the checklist shows beside each treatment (0231): the written delegation and the supervising doctors on leave before the start (CLINICAL-31), and the
// device lines after it (CLINICAL-22). Read apart from the treatment itself: when it cannot be read the checklist still works, and says so.
import "server-only";
import Link from "next/link";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import type { RenderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { roomNotes, type RoomNotes } from "../../../modules/safety/delegation";
import type { Execution } from "../../../modules/treatment/treatment";
import { when } from "../pelimpahan/labels";
import { date } from "../pelimpahan/labels";
import { DeviceForm } from "./device-form";

export async function loadNotes(visit: string): Promise<RoomNotes | null> {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  return withTenantContext(await appPool(), rc.active.context, (db) => roomNotes(db, visit)).catch((e) => {
    if (!(e instanceof CommandError)) console.error("ruang: reader failed", { reader: "notes", error: e instanceof Error ? e.name : "unknown" });
    return null;
  });
}

const CHECK = { calibration: "Kalibrasi", maintenance: "Perawatan" } as const;
// Before the start (GAPS N04 (4)): a device past its check, with the date. Only the kinds the service names, else every device when the treatment uses
// one. It warns and never holds the start.
export function DeviceDue({ notes, item }: { notes: RoomNotes | null; item: string }) {
  const i = notes?.items.find((x) => x.plan_item_id === item);
  const types = i?.device_types ?? [];
  const due = !notes || !i?.uses_device ? [] : notes.devices.filter((d) => d.due?.length && (types.length === 0 || types.includes(d.type ?? "")));
  if (due.length === 0) return null;
  return (
    <section aria-label="Alat lewat jatuh tempo" className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-warning/40 bg-warning-soft px-4 py-3 text-sm [overflow-wrap:anywhere]">
      {due.map((d) => <p key={d.id} className="m-0">{`${d.label}: ${d.due!.map((x) => `${CHECK[x.kind]} seharusnya ${date(x.on)}`).join(", ")}.`}</p>)}
      <p className="m-0">Tindakan tetap bisa dimulai. Tanyakan manajer sebelum memakai alat ini.</p>
    </section>
  );
}

export function StartNotes({ notes, item, role }: { notes: RoomNotes | null; item: string; role: string }) {
  const open = notes?.items.find((x) => x.plan_item_id === item)?.delegations.filter((d) => d.state !== "valid") ?? [];
  const supervised = (notes?.items.find((x) => x.plan_item_id === item)?.delegations.length ?? 0) > 0;
  if (!notes || (open.length === 0 && !(supervised && notes.away.length > 0))) return null;
  return (
    <section aria-label="Pelimpahan tindakan" className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-warning/40 bg-warning-soft px-4 py-3 text-sm [overflow-wrap:anywhere]">
      {open.map((d) => <p key={d.staff_id} className="m-0">{`Bila dikerjakan ${d.name}: surat pelimpahannya ${d.state === "expired" ? "sudah tidak berlaku" : "belum dicatat"}.`}</p>)}
      {supervised && notes.away.length > 0 && <p className="m-0">{`Dokter yang tidak masuk hari ini: ${notes.away.join(", ")}.`}</p>}
      {open.length === 0 ? <p className="m-0">Pilih dokter supervisi yang masuk.</p> : <p className="m-0">{notes.hold ? "Tindakan oleh staf ini menunggu sampai dokter mencatat suratnya. Dokter dapat melakukannya sendiri." : "Tindakan tetap bisa dimulai. Minta dokter mencatat suratnya."}</p>}
      {role === "doctor" && open.length > 0 && <Link href="/pelimpahan" className="justify-self-start">Buka Pelimpahan Tindakan</Link>}
    </section>
  );
}

// The doctor's confirmation of a treatment done under supervision, read back where the treatment stands.
export function Confirmed({ notes, item }: { notes: RoomNotes | null; item: string }) {
  const c = notes?.items.find((x) => x.plan_item_id === item)?.confirmed;
  return c ? <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Dikonfirmasi ${c.by}, ${when(c.at)}.${c.note ? ` Catatan: ${c.note}` : ""}`}</p> : null;
}

const WEEK = 7 * 86_400_000;
export function DeviceLines({ notes, item, execution, name, ctx, now }: { notes: RoomNotes | null; item: string; execution: Execution; name: string; ctx: RenderedContext; now: string }) {
  if (!notes) return <p className="m-0 text-sm text-muted-foreground">Catatan alat belum dapat ditampilkan. Muat ulang halaman.</p>;
  const i = notes.items.find((x) => x.plan_item_id === item);
  if (!i || (i.lines.length === 0 && !(i.uses_device && notes.devices.length > 0))) return null;
  const open = Date.parse(now) - Date.parse(execution.started_at) < WEEK;
  const p = { ctx, execution: execution.id, name, devices: notes.devices, previous: i.previous };
  return (
    <section aria-label="Alat dan setelan" className="grid min-w-0 justify-items-start gap-2 [--target:var(--target-clinical)]">
      <h3 className="m-0 text-sm font-semibold">Alat dan setelan</h3>
      {i.lines.length > 0 && (
        <ul className="m-0 grid w-full min-w-0 list-none gap-2 p-0">
          {i.lines.map((l) => (
            <li key={l.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0 [overflow-wrap:anywhere]">{`${l.device}, ${l.area}: ${l.settings}`} <span className="text-muted-foreground">{`(dicatat ${l.by})`}</span></span>
              {open && <DeviceForm {...p} fix={l} />}
            </li>
          ))}
        </ul>
      )}
      {open && notes.devices.length > 0 && <DeviceForm {...p} />}
    </section>
  );
}
