"use client";
// The rows of a patient's choice (Diskusi Pilihan of the BC, Kirim ke Kasir of the examining doctor; CW-2). A treatment that is paid and still to be given
// is said first. An item is offered with what is left of it; one that is paid, given or billed is sold again only by ticking its own "Beli Lagi".
import { useId } from "react";
import { FormInput } from "../../../components/ui/form-input";
import { OFF_LABEL, offeredNow, paidBefore, restOf, sellable, stateText, takenBefore } from "../../../modules/clinical/exam/plan-state";
import type { Plan } from "../../../modules/clinical/exam/exam";
import { formatQtyId } from "../../../modules/import/sheet";

type Item = Plan["items"][number];
const hint = "m-0 text-xs text-muted-foreground";

/** What the patient has paid and still has to come: given today without a new bill. */
export function PaidBefore({ plans }: { plans: Plan[] }) {
  const paid = plans.flatMap((p) => paidBefore(p.items));
  if (paid.length === 0) return null;
  const groups = [["Sudah dibayar, bisa dikerjakan hari ini", paid.filter((i) => i.state!.ready)], ["Sudah dibayar, belum bisa dikerjakan hari ini", paid.filter((i) => !i.state!.ready)]] as const;
  return (
    <div className="grid min-w-0 gap-3 rounded-md border border-success/25 bg-success-soft p-3">
      {groups.filter(([, of]) => of.length > 0).map(([title, of]) => (
        <div key={title} className="grid min-w-0 gap-1">
          <h3 className="m-0 text-sm font-semibold text-foreground">{title}</h3>
          <ul aria-label={title} className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm">
            {of.map((i) => <li key={i.id} className="[overflow-wrap:anywhere]">{`${i.name}${i.state!.paid > 1 ? ` · ${i.state!.paid} kali` : ""}`}</li>)}
          </ul>
        </div>
      ))}
      <p className={hint}>Jangan dipilih lagi di bawah. Pasien tidak membayar dua kali.</p>
    </div>
  );
}

/** One item: the tick, what the patient has of it, and the quantity. `values`: what a refused press had typed. */
export function ChoiceRow({ item: i, plan, note, ticked, values, session = false }: { item: Item; plan: string; note: string; ticked: boolean; /** a package session pays it */ session?: boolean; values?: Record<string, string> }) {
  const id = useId();
  const can = sellable(i);
  const rest = restOf(i);
  const more = can && rest === 0; // nothing left of it: the tick itself is Beli Lagi
  const has = stateText(i);
  const onSession = i.kind === "service" && i.qty > 1 && (session || !!i.state?.sessions);
  const perVisit = onSession ? "Pilih 1 untuk memakai sesi paket. Lebih dari 1 dibayar penuh di Kasir." : i.once && rest > 1 ? "Dikerjakan 1 kali per kunjungan. Lebih dari 1 dibayar hari ini untuk kunjungan berikutnya." : null;
  return (
    <li className="grid min-w-0 gap-2 rounded-md border border-border p-3 sm:grid-cols-[minmax(0,1fr)_8rem] sm:items-center">
      <div className="grid min-w-0 gap-1">
        <label className="flex min-h-[44px] min-w-0 items-center gap-2">
          <input type="checkbox" name="item" value={i.id} defaultChecked={values ? values[`item_${i.id}`] === "1" : ticked} disabled={!can} className="size-5 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="font-semibold">{more ? `Beli Lagi: ${i.name}` : i.name}</span>
            {i.off && <span className="block text-xs font-medium text-warning">{OFF_LABEL[i.off]}</span>}
            <span className={`block ${hint}`}>{`${plan} · tahap ${i.stage}${note}`}</span>
            {has && <span className="block text-xs font-medium text-foreground first-letter:uppercase">{has}</span>}
          </span>
        </label>
        {more && <input type="hidden" name={`again_${i.id}`} value="1" />}
        {can && !more && takenBefore(i) && (
          <label className="flex min-h-[44px] min-w-0 items-center gap-2 text-sm">
            <input type="checkbox" name={`again_${i.id}`} value="1" defaultChecked={values?.[`again_${i.id}`] === "1"} className="size-5 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">Beli Lagi, lebih dari sisa rencana<span className="sr-only">{` ${i.name}`}</span></span>
          </label>
        )}
      </div>
      {can && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={id} className={hint}>Jumlah</label>
          <FormInput id={id} name={`qty_${i.id}`} lock="none" inputMode="decimal" maxLength={13} defaultValue={values?.[`qty_${i.id}`] ?? formatQtyId(offeredNow(i, session))} aria-describedby={perVisit ? `${id}-s` : undefined} className="tabular-nums" />
          {perVisit && <p id={`${id}-s`} className={hint}>{perVisit}</p>}
        </div>
      )}
    </li>
  );
}
