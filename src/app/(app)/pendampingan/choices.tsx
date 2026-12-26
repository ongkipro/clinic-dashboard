"use client";
// Diskusi Pilihan besides the item list (N01; 17:120, 17:341): packages of the plan (the cashier sells them), Minta Dokter Ubah Rencana, and Pasien Tidak
// Membeli with a reason. The answers are said in the page's live region, because most of them replace the form that gave them.
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { useAnnounce } from "../../../components/ui/announcer";
import { buttonVariants } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { StatusBadge } from "../../../components/ui/status-badge";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Key } from "../../../components/ui/form-key";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { NoPurchaseReason, VisitChoices } from "../../../modules/pharmacy/choices";
import { ConfirmSubmit } from "../kasir/confirm";
import { type ChoiceState, noPurchaseAction, packageAction, withdrawNoPurchaseAction } from "./choices-actions";
import { NO_PURCHASE_LABEL, NO_PURCHASE_ORDER } from "./choices-labels";

const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const money = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
function useSaid(action: (p: ChoiceState, f: FormData) => Promise<ChoiceState>) {
  const announce = useAnnounce();
  return useActionState<ChoiceState, FormData>(async (p, f) => {
    const r = await action(p, f);
    if (r.ok) announce(r.ok);
    return r;
  }, {});
}

export type PackageRow = { id: string; name: string; plan: string; price: number | null; state: "open" | "chosen" | "sold"; bought?: boolean };
export function PackageChoices({ ctx, visit, rows, locked }: { ctx: RenderedContext; visit: string; rows: PackageRow[]; locked: string | null }) {
  return (
    <div className="grid min-w-0 gap-2">
      <h3 className="m-0 text-sm font-semibold">Paket dalam rencana</h3>
      <p className={hint}>Tandai paket yang diambil pasien. Kasir membuat tagihannya sendiri.</p>
      <ul aria-label="Paket dalam rencana" className="m-0 grid min-w-0 list-none gap-2 p-0">
        {rows.map((r) => <PackageItem key={r.id} ctx={ctx} visit={visit} row={r} locked={locked} />)}
      </ul>
    </div>
  );
}
function PackageItem({ ctx, visit, row, locked }: { ctx: RenderedContext; visit: string; row: PackageRow; locked: string | null }) {
  const [s, act] = useSaid(packageAction);
  return (
    <li className="grid min-w-0 gap-2 rounded-md border border-border p-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="grid min-w-0 flex-[1_1_12rem] gap-0.5">
          <span className="text-sm font-semibold [overflow-wrap:anywhere]">{row.name}</span>
          <span className={`${hint} tabular-nums`}>{`${row.plan}${row.price != null ? ` · ${money(row.price)}` : " · harga belum ada"}${row.bought && row.state === "open" ? " · sudah dibeli sebelumnya" : ""}`}</span>
        </span>
        {row.state === "sold" ? <StatusBadge tone="success">Sudah dijual</StatusBadge> : (
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            {row.state === "chosen" && <StatusBadge tone="warning">Dipilih, menunggu Kasir</StatusBadge>}
            {(row.state === "chosen" || !locked) && (
              <form action={act} key={`p${s.n ?? 0}`} aria-label={`Pilihan ${row.name}`}>
                <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="item" value={row.id} />
                <input type="hidden" name="choose" value={row.state === "chosen" ? "0" : "1"} />
                <SubmitButton variant={row.state === "chosen" ? "ghost" : "outline"} size="sm" pendingLabel="Mengirim…">
                  {row.state === "chosen" ? "Batalkan Pilihan" : row.bought ? "Beli Lagi" : "Pasien Ambil Paket Ini"}<span className="sr-only">{` ${row.name}`}</span>
                </SubmitButton>
              </form>
            )}
          </span>
        )}
      </div>
      {row.state === "open" && locked && <p className={hint}>{locked}</p>}
      {s.error && <FormNotice answer={s} />}
    </li>
  );
}

/** The other two ways out of the discussion: another plan from the doctor, or no purchase today. */
export function OtherWays({ ctx, visit, noPurchase }: { ctx: RenderedContext; visit: string; noPurchase: boolean }) {
  const [s, act, pending] = useSaid(noPurchaseAction);
  const [reason, setReason] = useState("");
  return (
    <div className="grid min-w-0 gap-4 border-t border-border pt-4">
      <div className="grid min-w-0 justify-items-start gap-2">
        <Link href={`/permintaan/baru?${new URLSearchParams({ visit, jenis: "ubah" })}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Minta Dokter Ubah Rencana</Link>
        <p className={hint}>Bila pasien ingin rencana lain. Dokter yang memutuskan perubahannya.</p>
      </div>
      {noPurchase && (
        <form action={act} key={`t${s.n ?? 0}`} aria-label="Pasien tidak membeli" className="grid min-w-0 gap-3 border-t border-border pt-4">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
          <Field label="Alasan pasien tidak membeli" help="Untuk bahan evaluasi klinik. Tidak terlihat oleh pasien." error={s.error && !reason ? s.error : undefined}>
            {(c) => (
              <FormSelect {...c} name="reason" value={reason} onChange={(e) => setReason(e.target.value)} className="min-[700px]:max-w-sm">
                <option value="">Pilih alasan</option>
                {NO_PURCHASE_ORDER.map((r) => <option key={r} value={r}>{NO_PURCHASE_LABEL[r]}</option>)}
              </FormSelect>
            )}
          </Field>
          {s.error && reason !== "" && <FormNotice answer={s} />}
          <ConfirmSubmit label="Pasien Tidak Membeli" variant="outline" pending={pending}
            ask={(f) => (f.get("reason") ? "Catat pasien tidak membeli hari ini? Bisa dibatalkan selama kunjungan belum ditutup." : null)} />
        </form>
      )}
    </div>
  );
}

export function NoPurchaseRecord({ ctx, visit, record, at, open }: { ctx: RenderedContext; visit: string; record: NonNullable<VisitChoices["no_purchase"]>; at: string; open: boolean }) {
  const [s, act] = useSaid(withdrawNoPurchaseAction);
  return (
    <div className="grid min-w-0 gap-3">
      <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{`Pasien tidak membeli hari ini: ${NO_PURCHASE_LABEL[record.reason as NoPurchaseReason] ?? "Alasan lain"}.`}</p>
      <p className={hint}>{`Dicatat ${record.recorded_by ?? "BC"}, ${at}. Biaya konsultasi, bila ada, ditagih di Kasir.`}</p>
      {s.error && <FormNotice answer={s} />}
      {open && (
        <form action={act} key={`w${s.n ?? 0}`} aria-label="Pasien jadi membeli">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
          <SubmitButton variant="outline" pendingLabel="Mengirim…">Pasien Jadi Membeli</SubmitButton>
        </form>
      )}
    </div>
  );
}
