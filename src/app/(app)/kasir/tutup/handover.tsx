"use client";
// "Untuk shift berikutnya" (MF-3): what the system itself knows is still open, and short notes that stay until someone marks them done.
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import { Key } from "../../../../components/ui/form-key";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { mayOpen } from "../../../../lib/may-open";
import type { Handover, ShiftNote } from "../../../../modules/cashier/shifts/recap";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { doneNoteAction, noteAction, readNotesAction, type ShiftState } from "./actions";
import { nameParts, when } from "./labels";

const row = "flex min-h-[var(--target)] min-w-0 items-center justify-between gap-3 py-1.5 text-sm text-foreground no-underline hover:underline [overflow-wrap:anywhere]";
const first = (n: string) => nameParts(n)[0];

function Note({ ctx, n, writes, tz }: { ctx: RenderedContext; n: ShiftNote; writes: boolean; tz: string }) {
  const [s, act] = useActionState<ShiftState, FormData>(doneNoteAction, {});
  return (
    <li className="grid min-w-0 gap-1.5 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <p className={`m-0 min-w-0 flex-[1_1_14rem] whitespace-pre-line text-sm [overflow-wrap:anywhere] ${n.state === "done" ? "text-muted-foreground line-through" : "font-medium"}`}>{n.body}</p>
        {n.state === "done" ? <StatusBadge tone="success">Selesai</StatusBadge> : writes && (
          <form action={act} className="print:hidden"><ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="note" value={n.id} />
            <SubmitButton size="sm" variant="outline" aria-label={`Tandai selesai: ${n.body.slice(0, 60)}`}>Selesai</SubmitButton></form>
        )}
      </div>
      <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
        {[`${first(n.by)}, ${when(n.created_at, tz)}`, n.for ? `untuk ${n.for_me ? "Anda" : first(n.for)}` : "", n.state === "done" ? `selesai oleh ${first(n.done_by ?? "")}` : n.readers.length > 0 ? `dibaca ${n.readers.map(first).join(", ")}` : "belum dibaca shift berikutnya"].filter(Boolean).join(" · ")}
      </p>
      {s.error && <FormNotice answer={s} />}
    </li>
  );
}

export function HandoverCard({ ctx, h, branch, tz }: { ctx: RenderedContext; h: Handover; /** named by a role that sees every branch */ branch: string | null; tz: string }) {
  const [s, act] = useActionState<ShiftState, FormData>(noteAction, {});
  const [r, read] = useActionState<ShiftState, FormData>(readNotesAction, {});
  const q = branch ? `?cabang=${branch}` : "";
  const m = h.matters;
  const matters: [number, string, string][] = ([
    [m.open_bills, "tagihan belum lunas", `/kasir/terbuka${q}`], [m.unbilled, "kunjungan selesai belum ditagih", `/kasir${q}`], [m.to_hand, "produk atau obat belum diserahkan (obat lewat apoteker)", ctx.r === "fo_cashier" ? "/apotek/produk" : ""],
    [m.corrections, "koreksi pembayaran menunggu keputusan", "/persetujuan"], [m.recount, "shift perlu dihitung ulang", "/kasir/tutup?status=recount"], [m.unconfirmed_tomorrow, "janji besok belum dikonfirmasi", "/jadwal/daftar"],
  ] as [number, string, string][]).filter(([n]) => n > 0).map(([n, text, href]) => [n, text, href && mayOpen(ctx.r, href) ? href : ""]);
  const unread = h.notes.filter((n) => n.state === "open" && !n.read);
  return (
    <FormSection id="operan" title="Untuk shift berikutnya" description="Yang masih terbuka di cabang ini, dan pesan untuk rekan yang melanjutkan." stacked>
      {matters.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Tidak ada pekerjaan yang tertinggal menurut sistem.</p> : (
        <ul aria-label="Masih terbuka" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {matters.map(([n, text, href]) => <li key={text}>{href ? <Link href={href} className={row}><span className="min-w-0">{`${n} ${text}`}</span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /></Link>
            : <p className="m-0 flex min-h-[var(--target)] items-center py-1.5 text-sm">{`${n} ${text}`}</p>}</li>)}
        </ul>
      )}
      <div className="grid min-w-0 gap-3 border-t border-border pt-4">
        <h3 className="m-0 text-sm font-semibold">Catatan</h3>
        {h.notes.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum ada catatan.</p> : (
          <ul aria-label="Catatan shift" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">{h.notes.map((n) => <Note key={n.id} ctx={ctx} n={n} writes={h.can_write} tz={tz} />)}</ul>
        )}
        {h.can_write && unread.length > 0 && (
          <form action={read} className="grid justify-items-start gap-2 print:hidden"><ContextFields ctx={ctx} /><Key key={r.n ?? 0} /><input type="hidden" name="branch" value={h.branch_id} />
            {unread.map((n) => <input key={n.id} type="hidden" name="ids" value={n.id} />)}
            <SubmitButton size="sm">{unread.length === 1 ? "Sudah Dibaca" : `Sudah Dibaca (${unread.length})`}</SubmitButton>{r.error && <FormNotice answer={r} />}</form>
        )}
      </div>
      {h.can_write && (
        <form action={act} key={`c${s.n ?? 0}`} aria-label="Tulis catatan untuk shift berikutnya" className="@container grid min-w-0 gap-3 border-t border-border pt-4 print:hidden">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="branch" value={h.branch_id} />
          <div className="grid min-w-0 items-start gap-3 @min-[40em]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Field label="Tulis catatan" help="Jangan tulis nama pasien atau kondisi kesehatannya. Sebut nomor tagihannya saja.">
            {(c) => <FormInput {...c} name="body" minLength={3} maxLength={300} required defaultValue={s.values?.body ?? ""} placeholder="Contoh: uang Rp20.000 habis" />}
          </Field>
          <Field label="Untuk siapa" optional>
            {(c) => (
              <FormSelect {...c} name="for" defaultValue={s.values?.for ?? ""}>
                <option value="">Siapa saja yang melanjutkan</option>
                {h.people.filter((p) => p.id !== h.staff_id).map((p) => <option key={p.id} value={p.id}>{first(p.name)}</option>)}
              </FormSelect>
            )}
          </Field>
          </div>
          <FormNotice answer={s} />
          <FormFoot><SubmitButton variant="outline">Simpan Catatan</SubmitButton></FormFoot>
        </form>
      )}
    </FormSection>
  );
}
