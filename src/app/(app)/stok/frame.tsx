// Shared page frame of Stok: the not-ok states, the segment/branch chips (UX-11) and the recall trace of a batch.
import Link from "next/link";
import { redirect } from "next/navigation";
import { ListPage, PageTitle } from "../../../components/templates/templates";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { PermissionState } from "../../../components/ui/states";
import type { RecallTrace } from "../../../modules/pharmacy/pharmacy";
import { BATCH_STATE, qty, SEGMENTS, when } from "./labels";

type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden" } | { kind: "no-branch" } | { kind: "not-found" };
export function NotOkState({ d, title }: { d: NotOk; title: string }) {
  if (d.kind === "redirect") redirect(d.to);
  // H-04: the refused page keeps its title above the permission state.
  if (d.kind === "forbidden") return <><PageTitle title={title} /><PermissionState object="stok" /></>;
  if (d.kind === "not-found") return <ListPage as="section" title={title} state={{ kind: "empty", message: "Data tidak ditemukan di cabang ini." }} />;
  return <ListPage as="section" title={title} state={{ kind: "empty", message: "Pilih cabang aktif di Saya › Ganti Cabang." }} />;
}

export function BranchChips({ path, branches, active, extra = "" }: { path: string; branches: { id: string; name: string }[]; active: string; extra?: string }) {
  if (branches.length < 2) return null;
  return (
    <LinkTabs
      label="Cabang"
      ariaCurrent="true"
      items={branches.map((b) => ({
        label: b.name,
        href: `${path}?cabang=${b.id}${extra}`,
        active: b.id === active,
      }))}
    />
  );
}

export const segments = (active: string, branch: string, tenantWide: boolean) => SEGMENTS(active, tenantWide ? `?cabang=${branch}` : "");

const ROOM_BASIS = { consumed: "dipakai", estimated: "dipakai (perkiraan, tanpa batch)", issued: "dikeluarkan ke ruang, belum dicatat dipakai" } as const;

// PR-18 recall trace (audit E2-03; GAP-11): the handed dispensings of a recalled batch, the patients it reached in a treatment
// room (used, or issued to the room and not yet recorded as used) and its hold history. Raised above a
// row's link overlay (relative z-[1]) so it opens inside a linked row. Only the pharmacist opens a dispensing.
export function RecallRecipients({ trace, linkDispensing }: { trace: RecallTrace; linkDispensing: boolean }) {
  const unit = trace.item.unit;
  const total = trace.dispensed.length + trace.room.length;
  return (
    <details open className="relative z-[1] grid min-w-0 gap-2 rounded-[var(--radius-field)] border border-destructive/25 bg-card px-3 py-1">
      <summary className="flex min-h-[var(--target)] cursor-pointer items-center font-semibold text-[var(--tint)]">
        {`Penerima batch ini (${total})`}
      </summary>
      <div className="grid min-w-0 gap-3 pb-2">
        {total === 0 && <p className="m-0 text-sm text-muted-foreground">Batch ini belum pernah diserahkan ke pasien atau dipakai di ruang tindakan.</p>}
        {trace.dispensed.length > 0 && (
          <ul aria-label={`Penerima batch ${trace.batch_no}`} className="m-0 grid min-w-0 list-none gap-1 p-0">
            {trace.dispensed.map((x) => {
              const text = `${x.patient.name}${x.patient.mrn ? ` · ${x.patient.mrn}` : ""} · ${qty(x.quantity, unit)} · diserahkan ${when(x.handed_at)}`;
              return (
                <li key={x.dispensing_id} className="min-w-0 text-sm [overflow-wrap:anywhere]">
                  {linkDispensing ? <Link href={`/apotek/serahkan/${x.dispensing_id}`} className="font-medium text-[var(--tint)]">{text}</Link> : text}
                </li>
              );
            })}
          </ul>
        )}
        {trace.room.length > 0 && (
          <div className="grid min-w-0 gap-1">
            <p className="m-0 text-xs font-semibold text-muted-foreground">Ruang tindakan</p>
            <ul aria-label={`Pasien ruang tindakan batch ${trace.batch_no}`} className="m-0 grid min-w-0 list-none gap-1 p-0">
              {trace.room.map((x) => (
                <li key={`${x.request_id}-${x.basis}`} className="min-w-0 text-sm [overflow-wrap:anywhere]">
                  {`${x.patient.name}${x.patient.mrn ? ` · ${x.patient.mrn}` : ""} · ${qty(x.quantity, unit)} · ${ROOM_BASIS[x.basis]} ${when(x.at)}${Number(x.returned) > 0 ? ` · ${qty(x.returned, unit)} dikembalikan` : ""}`}
                </li>
              ))}
            </ul>
          </div>
        )}
        {trace.holds.length > 0 && (
          <div className="grid min-w-0 gap-1">
            <p className="m-0 text-xs font-semibold text-muted-foreground">Riwayat status batch</p>
            <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
              {trace.holds.map((h, i) => (
                <li key={`${h.at}-${i}`} className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {`${BATCH_STATE[h.to]?.label ?? h.to} · ${h.reason} · ${when(h.at)}`}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}
