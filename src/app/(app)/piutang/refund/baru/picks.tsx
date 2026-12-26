"use client";
// The bill to refund: the newest ones, or what a search by name, No. RM or bill number finds. A Server Action form, so no name enters the address (HYG-AUDIT-106).
import { Search } from "lucide-react";
import Link from "next/link";
import { useActionState, useId } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { DataTable } from "../../../../../components/templates/data-table";
import { PersonCell } from "../../../../../components/templates/person";
import { Button, buttonVariants } from "../../../../../components/ui/button";
import { FIELD_INPUT } from "../../../../../components/ui/form-styles";
import { RefusalAlert } from "../../../../../components/ui/refusal-alert";
import { EmptyState } from "../../../../../components/ui/states";
import type { RefundPick } from "../../../../../modules/cashier/receivables/receivables";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { day, rp } from "../../../kasir/labels";
import { findRefundAction, type RefundFindState } from "../../actions";

const SHOWN = 30; // the reader gives one more, to know that there are others
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const href = (x: RefundPick) => `/piutang/refund/baru?tagihan=${x.id}`;

export function RefundPicks({ ctx, newest, tz }: { tz: string; ctx: RenderedContext; newest: RefundPick[] }) {
  const [s, act, pending] = useActionState<RefundFindState, FormData>(findRefundAction, {});
  const id = useId();
  const all = s.hits ?? newest;
  const rows = all.slice(0, SHOWN);
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <form action={act} role="search" aria-label="Cari tagihan" className="flex min-w-0 flex-wrap items-center gap-2">
        <ContextFields ctx={ctx} />
        <label htmlFor={id} className="sr-only">Cari nama, No. RM, atau nomor tagihan</label>
        <input id={id} type="search" name="q" defaultValue={s.q ?? ""} maxLength={80} autoComplete="off" placeholder="Nama, No. RM, atau nomor tagihan" className={`${FIELD_INPUT} min-w-0 flex-[1_1_14rem] min-[700px]:max-w-80`} />
        <Button type="submit" variant="outline" aria-disabled={pending}><Search aria-hidden="true" /> {pending ? "Mencari…" : "Cari"}</Button>
      </form>
      <RefusalAlert state={s} />
      {rows.length === 0 ? <EmptyState message={s.hits ? `Tidak ada tagihan yang dapat direfund untuk "${s.q}".` : "Tidak ada tagihan lunas yang dapat direfund di cabang ini."} /> : (
        <DataTable caption="Tagihan yang dapat direfund" from="32em" rows={rows} rowKey={(x) => x.id} columns={[
          { id: "pasien", label: "Pasien", cell: (x) => <PersonCell name={x.patient?.name ?? "Pasien"} detail={x.patient?.mrn} href={href(x)} /> },
          { id: "nomor", label: "Nomor", cell: (x) => <span className="whitespace-nowrap">{x.number}</span> },
          { id: "tanggal", label: "Tanggal", cell: (x) => <span className="whitespace-nowrap">{day(x.issued_at, tz)}</span> },
          { id: "cabang", label: "Cabang", cell: (x) => x.branch },
          { id: "total", label: "Total", numeric: true, cell: (x) => <span className="whitespace-nowrap font-medium">{rp(x.total)}</span> },
          { id: "aksi", label: "Aksi", numeric: true, cell: (x) => <Link href={href(x)} aria-label={`Pilih ${x.number} ${x.patient?.name ?? "Pasien"}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Pilih</Link> },
        ]} />
      )}
      {all.length > SHOWN && <p className={muted}>{s.hits ? "Masih ada tagihan lain yang cocok. Lengkapi kata pencariannya." : "Ini 30 tagihan terbaru. Yang lebih lama dapat dicari di atas."}</p>}
    </div>
  );
}
