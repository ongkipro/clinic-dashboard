"use client";
// Paying suppliers (GF-9, 0536): several invoices of one supplier and branch in one transfer, money paid before the goods come, and the account it goes to.
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormGuide, FormSection } from "../../../../components/templates/form-page";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { accountAction, accountDecideAction, advanceAction, type BuyFormState, payManyAction } from "../actions";
import { BranchField, FORM, FormEnd, GRID, stay } from "../form-parts";
import { accountText, rp } from "../labels";
import { typedAmount } from "../../../../lib/form";

export type Account = { bank: string; number: string; holder: string };

function How({ today, account }: { today: string; account: Account | null }) {
  const id = useId();
  const [method, setMethod] = useState("bank_transfer");
  const [date, setDate] = useState(today);
  return (
    <>
      <div className="grid min-w-0 content-start gap-2">
        <span id={`${id}-m`} className={FIELD_LABEL}>Cara bayar</span>
        <FormSegmented name="method" value={method} onValueChange={setMethod} aria-labelledby={`${id}-m`} options={[{ value: "bank_transfer", label: "Transfer bank" }, { value: "cash", label: "Tunai dari Kas Kecil" }]} />
        {method === "bank_transfer" && <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{account ? `Ke ${accountText(account)}` : <>Rekening pemasok ini belum dicatat. <Link href="/pembelian/utang/rekening" className="font-medium text-primary underline underline-offset-2">Catat Rekening</Link></>}</p>}
      </div>
      <Field label="Tanggal bayar">{(c) => <FormDatePicker {...c} name="date" required value={date} onValueChange={setDate} />}</Field>
      <Field label="Referensi" optional help="Satu nomor untuk seluruh pembayaran ini.">{(c) => <input {...c} name="reference" maxLength={40} placeholder="Contoh: TRF-20261225" className={FIELD_INPUT} />}</Field>
    </>
  );
}

export type DueLine = { id: string; label: string; due: string; left: number; overdue: boolean };
export function PayManyForm({ ctx, branch, supplier, name, lines, today, account, days, all }: { ctx: RenderedContext; branch: string; supplier: string; name: string; lines: DueLine[]; today: string; account: Account | null; days: string; all: boolean }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(payManyAction, {});
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const on = lines.filter((l) => !off.has(l.id)), total = on.reduce((n, l) => n + l.left, 0);
  return (
    <form action={act} onReset={stay} aria-label={`Bayar ${name}`} className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><BranchField branch={branch} />
      <input type="hidden" name="supplier" value={supplier} /><input type="hidden" name="dalam" value={days} />{all && <input type="hidden" name="all" value="1" />}
      <fieldset className="m-0 grid min-w-0 border-0 p-0">
        <legend className="sr-only">{`Faktur ${name} yang dibayar`}</legend>
        {lines.map((l) => (
          <div key={l.id} className="flex min-w-0 items-center gap-3 border-t border-border first-of-type:border-t-0">
          <label className="flex min-h-[var(--target)] min-w-0 flex-1 items-center gap-3 py-2 text-sm">
            <input type="checkbox" name="invoice" value={`${l.id}:${l.left}`} defaultChecked className="size-5 shrink-0"
              onChange={() => setOff((x) => { const y = new Set(x); if (!y.delete(l.id)) y.add(l.id); return y; })} />
            <span className="grid min-w-0 flex-1 gap-0.5"><span className="font-medium [overflow-wrap:anywhere]">{l.label}</span><span className={l.overdue ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{l.due}</span></span>
            <span className="tabular-nums">{rp(l.left)}</span>
          </label>
          <Link href={`/pembelian/utang/${l.id}`} className="inline-flex min-h-[var(--target)] shrink-0 items-center text-sm font-medium text-primary underline-offset-2 hover:underline">Buka<span className="sr-only">{` faktur ${l.label}`}</span></Link>
          </div>
        ))}
      </fieldset>
      <p aria-live="polite" className="m-0 flex flex-wrap justify-between gap-x-4 border-t border-border pt-3 text-sm font-semibold"><span>{`Dibayar sekarang, ${on.length} faktur`}</span><span className="tabular-nums">{rp(total)}</span></p>
      <div className={`${GRID} @min-[64em]:grid-cols-3`}><How today={today} account={account} /></div>
      <FormNotice answer={s} />
      <FormFoot><ConfirmSubmit label="Catat Pembayaran" ariaLabel={`Catat pembayaran ke ${name}`} variant="default" pending={pending} ask={(f) => (on.length === 0 ? null : `Catat ${rp(total)} ke ${name} untuk ${on.length} faktur? ${f.get("method") === "cash" ? "Uangnya diambil dari Kas Kecil." : "Uangnya ditransfer sendiri lewat bank."}`)} /></FormFoot>
    </form>
  );
}

export function AdvanceForm({ ctx, branch, orders, today, back }: { ctx: RenderedContext; branch: string; orders: { id: string; supplier: string; label: string; left: number; account: Account | null }[]; today: string; back: string }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(advanceAction, {});
  const [po, setPo] = useState("");
  const at = orders.find((o) => `${o.id}:${o.supplier}` === po);
  return (
    <form action={act} onReset={stay} aria-label="Bayar di muka" className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><BranchField branch={branch} />
      <FormSection title="Uang muka" description="Untuk pemasok yang minta dibayar sebelum mengirim barang.">
        <Field label="PO" error={s.fields?.po}>{(c) => (
          <FormCombobox {...c} name="po" required value={po} onChange={(e) => setPo(e.target.value)} searchPlaceholder="Cari nomor PO atau pemasok…">
            <option value="" disabled>Pilih PO yang sudah dikirim</option>
            {orders.map((o) => <option key={o.id} value={`${o.id}:${o.supplier}`}>{o.label}</option>)}
          </FormCombobox>
        )}</Field>
        <Field label="Jumlah (Rp)" error={s.fields?.amount} help={at ? `Paling banyak ${rp(at.left)}, nilai barang yang belum datang.` : "Paling banyak nilai barang PO yang belum datang."}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" required placeholder="Masukkan jumlah uang muka" />}</Field>
        <How today={today} account={at?.account ?? null} />
      </FormSection>
      <FormGuide title="Setelah dibayar" items={["Uangnya tercatat sebagai uang muka ke pemasok, belum sebagai biaya.", "Saat fakturnya dicatat, buka faktur itu dan pakai uang mukanya. Sisanya baru dibayar.", "Bila PO batal dan uangnya kembali, batalkan pembayarannya di Utang Pemasok dengan alasan."]} />
      <FormEnd answer={s} back={back}><ConfirmSubmit label="Catat Uang Muka" variant="default" pending={pending} ask={(f) => (at && typedAmount(String(f.get("amount") ?? "")) > 0 ? `Catat uang muka ${rp(typedAmount(String(f.get("amount"))))} untuk ${at.label}?` : null)} /></FormEnd>
    </form>
  );
}

// ── Rekening ───────────────────────────────────────────────────────────────────────────────────────────
export type AccountRow = Account & { id: string; state: "waiting" | "active" | "rejected" | "withdrawn" | "replaced"; note: string | null; own: boolean; may_decide: boolean; asked: string; decided: string | null };
const STATE = { waiting: ["Menunggu diperiksa", "warning"], active: ["Dipakai", "success"], rejected: ["Ditolak", "danger"], withdrawn: ["Ditarik", "locked"], replaced: ["Diganti", "locked"] } as const;

function Decide({ ctx, a }: { ctx: RenderedContext; a: AccountRow }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(accountDecideAction, {});
  const parts = <><ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="account" value={a.id} /></>;
  if (a.own) return <form action={act} className="grid min-w-0 gap-2">{parts}<input type="hidden" name="act" value="withdraw" /><FormNotice answer={s} /><SubmitButton variant="outline" pendingLabel="Menarik…" className="justify-self-start">Tarik Pengajuan</SubmitButton></form>;
  if (!a.may_decide) return null;
  return (
    <div className="grid min-w-0 gap-2">
      <p className="m-0 max-w-[70ch] text-sm text-muted-foreground">Telepon pemasok lewat nomor yang sudah Anda kenal, lalu cocokkan nomor dan nama pemilik rekeningnya. Jangan percaya permintaan ganti rekening yang hanya datang lewat pesan.</p>
      <form action={act} onReset={stay} className="grid min-w-0 gap-2">{parts}<input type="hidden" name="act" value="approve" /><FormNotice answer={s} />
        <ConfirmSubmit label="Setujui Rekening" variant="default" pending={pending} ask={`Pakai ${accountText(a)} untuk pembayaran berikutnya?`} /></form>
      <Disclosure tone="danger" summary="Tolak Rekening">
        <form action={act} onReset={stay} className="grid min-w-0 gap-2 pb-2">{parts}<input type="hidden" name="act" value="reject" />
          <Field label="Alasan menolak" className="max-w-xl" error={s.fields?.note}>{(c) => <input {...c} name="note" required minLength={3} maxLength={300} placeholder="Contoh: nama pemilik tidak sama" className={FIELD_INPUT} />}</Field>
          <SubmitButton variant="destructive" pendingLabel="Menolak…" className="justify-self-start">Tolak Rekening</SubmitButton></form>
      </Disclosure>
    </div>
  );
}

/** Where one supplier is paid: the account in force, the one that waits, and every number before. */
export function SupplierAccounts({ ctx, supplier, name, rows, may }: { ctx: RenderedContext; supplier: string; name: string; rows: AccountRow[]; may: boolean }) {
  const [s, act] = useActionState<BuyFormState, FormData>(accountAction, {});
  const now = rows.filter((r) => r.state === "active" || r.state === "waiting"), before = rows.filter((r) => r.state !== "active" && r.state !== "waiting");
  const err = s.fields ?? {};
  const line = (r: AccountRow) => (
    <span className="grid min-w-0 gap-1 text-sm">
      <span className="flex min-w-0 flex-wrap items-center gap-2"><span className="font-medium [overflow-wrap:anywhere]">{accountText(r)}</span><StatusBadge tone={STATE[r.state][1]}>{STATE[r.state][0]}</StatusBadge></span>
      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[r.asked, r.decided, r.note].filter(Boolean).join(" · ")}</span>
    </span>
  );
  return (
    <div className="grid min-w-0 content-start gap-2">
      {now.length === 0 && <p className="m-0 text-sm text-muted-foreground">Rekening belum dicatat.</p>}
      {now.map((r) => <div key={r.id} className="grid min-w-0 gap-2">{line(r)}{r.state === "waiting" && <Decide ctx={ctx} a={r} />}</div>)}
      {!now.some((r) => r.state === "waiting") && may && (
        <Disclosure summary={<>{now.length ? "Ganti Rekening" : "Catat Rekening"}<span className="sr-only">{` ${name}`}</span></>}>
          <form action={act} onReset={stay} aria-label={`Rekening ${name}`} className="grid min-w-0 gap-3 pb-2">
            <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="supplier" value={supplier} />
            <div className={GRID}>
              <Field label="Bank" error={err.bank}>{(c) => <input {...c} name="bank" required maxLength={40} placeholder="Contoh: BCA" className={FIELD_INPUT} />}</Field>
              <Field label="Nomor rekening" error={err.number}>{(c) => <input {...c} name="number" required inputMode="numeric" maxLength={40} placeholder="Contoh: 1234567890" className={FIELD_INPUT} />}</Field>
              <Field label="Nama pemilik rekening" error={err.holder}>{(c) => <input {...c} name="holder" required maxLength={80} placeholder="Contoh: PT Sumber Medika" className={FIELD_INPUT} />}</Field>
              <Field label="Catatan" optional error={err.note}>{(c) => <input {...c} name="note" maxLength={300} placeholder="Contoh: dari surat pemasok 20 Desember" className={FIELD_INPUT} />}</Field>
            </div>
            <FormNotice answer={s} />
            <SubmitButton variant="outline" pendingLabel="Menyimpan…" className="justify-self-start">Ajukan Rekening</SubmitButton>
          </form>
        </Disclosure>
      )}
      {before.length > 0 && <Disclosure summary="Rekening sebelumnya" count={before.length}><div className="grid min-w-0 gap-3 pb-2">{before.map((r) => <div key={r.id}>{line(r)}</div>)}</div></Disclosure>}
    </div>
  );
}
