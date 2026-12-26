"use client";
// Cari refund (AU-money-14): the field above the list; what is found, in every state, stands in its place until the search is taken away.
import { cn } from "cn";
import { Search, X } from "lucide-react";
import { useActionState, useId } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { FormInput } from "../../../components/ui/form-input";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import { EmptyState } from "../../../components/ui/states";
import type { RenderedContext } from "../../../modules/org/context/context";
import { findRefundsAction, type RefundsFound } from "./actions";
import { RefundTable } from "./refund-table";

export function RefundSearch({ ctx, tz, now, branches, masked, tools, children }: { ctx: RenderedContext; tz: string; now: string; branches: boolean; /** the auditor finds by number only */ masked: boolean; /** the filters, in the row of the search */ tools?: React.ReactNode; children: React.ReactNode }) {
  const [s, act, pending] = useActionState<RefundsFound, FormData>(findRefundsAction, {});
  const id = useId();
  const by = masked ? "Nomor tagihan" : "Nama, No. RM, atau nomor tagihan";
  const found = s.found;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div data-slot="toolbar" className="flex min-w-0 flex-wrap items-center gap-2">
      <form action={act} role="search" aria-label="Cari refund" className={cn("flex min-w-0 flex-wrap items-center gap-2", found ? "w-full" : "max-[699px]:w-full min-[700px]:flex-[0_1_26rem]")}>
        <ContextFields ctx={ctx} />
        <label htmlFor={id} className="sr-only">{`Cari refund: ${by}`}</label>
        <span className="min-w-0 flex-[1_1_14rem] min-[700px]:max-w-96"><FormInput id={id} key={s.q ?? ""} type="search" name="q" defaultValue={s.q ?? ""} maxLength={80} autoComplete="off" placeholder={by} /></span>
        <Button type="submit" variant="outline" aria-disabled={pending}><Search aria-hidden="true" /> {pending ? "Mencari…" : "Cari"}</Button>
        {found && <Button type="submit" name="clear" value="1" variant="ghost"><X aria-hidden="true" />Hapus Pencarian</Button>}
      </form>
      {!found && tools}
      </div>
      <RefusalAlert state={s} />
      {!found ? children : found.total === 0 ? <EmptyState message={`Tidak ada refund yang cocok dengan "${s.q}".`} /> : (
        <>
          <p role="status" className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{found.total > found.rows.length ? `${found.rows.length} dari ${found.total} refund yang cocok dengan "${s.q}". Lengkapi kata pencariannya untuk yang lain.` : `${found.total} refund cocok dengan "${s.q}".`}</p>
          <RefundTable tz={tz} now={now} branches={branches} rows={found.rows} />
        </>
      )}
    </div>
  );
}
