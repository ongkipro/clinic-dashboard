"use client";
// Cari tagihan on Kasir (AU-money-2): the field above the finished bills; what is found stands in their place until the search is taken away.
import { Search, X } from "lucide-react";
import { useActionState, useEffect, useId } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { FormInput } from "../../../components/ui/form-input";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import { EmptyState } from "../../../components/ui/states";
import { FOUND_SHOWN } from "../../../modules/cashier/kasir/found";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type BillFindState, findBillAction } from "./bill-search-action";
import { InvoiceTable } from "./invoice-table";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
export function BillSearch({ ctx, tz, wide, masked, children }: { ctx: RenderedContext; tz: string; /** reads every branch */ wide: boolean; /** the auditor finds by number only */ masked: boolean; children: React.ReactNode }) {
  const [s, act, pending] = useActionState<BillFindState, FormData>(findBillAction, {});
  const id = useId();
  // Reached by a link to #cari-tagihan (Tagihan Terbuka): the field is ready to type in; HashTarget of the shell brings the card into view.
  useEffect(() => { if (window.location.hash === "#cari-tagihan") document.getElementById(id)?.focus({ preventScroll: true }); }, [id]);
  const by = masked ? "Nomor tagihan atau struk" : "Nama, No. RM, nomor tagihan atau struk";
  const rows = s.hits?.slice(0, FOUND_SHOWN);
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <form action={act} role="search" aria-label="Cari tagihan" className="flex min-w-0 flex-wrap items-center gap-2">
        <ContextFields ctx={ctx} />
        <label htmlFor={id} className="sr-only">{`Cari tagihan: ${by}`}</label>
        <span className="min-w-0 flex-[1_1_14rem]"><FormInput id={id} key={s.q ?? ""} type="search" name="q" defaultValue={s.q ?? ""} maxLength={80} autoComplete="off" placeholder={masked ? "Nomor tagihan" : "Nama atau nomor tagihan"} /></span>
        <Button type="submit" variant="outline" aria-disabled={pending}><Search aria-hidden="true" /> {pending ? "Mencari…" : "Cari"}</Button>
        {rows && <Button type="submit" name="clear" value="1" variant="ghost"><X aria-hidden="true" />Hapus Pencarian</Button>}
      </form>
      <RefusalAlert state={s} />
      {!rows ? children : rows.length === 0 ? <EmptyState message={`Tidak ada tagihan yang cocok dengan "${s.q}"${wide ? "" : " di cabang ini"}.`} /> : (
        <>
          <p role="status" className={muted}>{s.hits!.length > FOUND_SHOWN ? `${FOUND_SHOWN} tagihan terbaru yang cocok dengan "${s.q}". Lengkapi kata pencariannya untuk yang lebih lama.` : `${rows.length} tagihan cocok dengan "${s.q}".`}</p>
          <InvoiceTable tz={tz} caption="Hasil cari tagihan" rows={rows} branches={wide} />
        </>
      )}
    </div>
  );
}
