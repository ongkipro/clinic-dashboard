"use client";
// Kasir forms (UX-12; T-072). Every write form posts its rendered context (HYG-009 B2-1) and a fresh idempotency key
// (remounted after every answer: n). The tender sheet: method chips (unavailable ones say why), the amount, cash
// tendered and change, EDC/transfer details, the manual QRIS reference (HYG-AUDIT-35), the remaining amount in Title 1, one prominent "Terima Rp…".
import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { useActionState, useId, useMemo, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button, buttonVariants } from "../../../components/ui/button";
import type { CounterItem, TenderMethod, TenderOption } from "../../../modules/cashier/kasir/kasir";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  attributeAction, billAction, cancelChargeAction, chargeAction, chargeConsultationAction, exemptConsultationAction, findPatientAction, type FindState, issueAction,
  type KasirFormState, pollAction, receiveAction, receiveDepositAction, refundDepositAction, releaseAdditionAction, voidAction,
} from "./actions";
import { rp, thousands, TENDER, TENDER_BLOCKED, when } from "./labels";
import { FormCombobox } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { ConfirmSubmit } from "./confirm";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const field = "grid min-w-0 content-start gap-1";
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";
const digits = (s: string) => Number(s.replace(/\D/g, "") || "0");

function Notice({ s }: { s: KasirFormState }) {
  return (
    <>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)] [overflow-wrap:anywhere]">{s.error}</p>}
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success [overflow-wrap:anywhere]">{s.ok}</p>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// ── Jual Cepat: the optional patient (PR-19 "patient optional"; T-072 plan "optional patient search") ────────────
// The search is a POST action (no patient names in the URL); without a pick the sale stays anonymous ("Tanpa pasien").
function CounterPatient({ ctx, picked, onPick }: { ctx: RenderedContext; picked: { id: string; label: string } | null; onPick: (p: { id: string; label: string } | null) => void }) {
  const [s, act, pending] = useActionState<FindState, FormData>(findPatientAction, {});
  const id = useId();
  if (picked) {
    return (
      <div className="grid min-w-0 gap-1">
        <span>Pasien (opsional)</span>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{picked.label}</span>
          <Button type="button" variant="plain" onClick={() => onPick(null)}>Ganti</Button>
        </div>
        <p className={hint}>Tagihan dicatat atas nama pasien ini: bisa dibayar dengan saldo dan direfund.</p>
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-2">
      <form action={act} key={`f${s.n ?? 0}`} role="search" aria-label="Cari pasien untuk jual cepat" className="grid min-w-0 gap-1">
        <ContextFields ctx={ctx} />
        <label htmlFor={`${id}-q`}>Pasien (opsional)</label>
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          <FormInput id={`${id}-q`} name="q" defaultValue={s.q ?? ""} placeholder="Nama atau No. RM" className="min-w-0 flex-[1_1_14rem]" aria-describedby={`${id}-h`} />
          <Button type="submit" variant="secondary" aria-disabled={pending}>Cari</Button>
        </div>
        <p id={`${id}-h`} className={hint}>Kosongkan untuk penjualan tanpa pasien (tidak bisa dibayar dengan saldo atau direfund).</p>
        {s.error && <p role="alert" className="m-0 text-[var(--danger)] [overflow-wrap:anywhere]">{s.error}</p>}
      </form>
      {s.hits && (s.hits.length === 0 ? <p role="status" className={hint}>Tidak ada pasien yang cocok.</p> : (
        <ul aria-label="Pasien yang cocok" className="m-0 grid min-w-0 list-none gap-1 p-0">
          {s.hits.map((h) => (
            <li key={h.id}>
              <Button type="button" variant="outline" className="h-auto min-h-[var(--target)] w-full justify-start py-1.5 text-left" onClick={() => onPick({ id: h.id, label: `${h.name ?? "Pasien"} · ${h.mrn}` })}>
                <span className="min-w-0 [overflow-wrap:anywhere]">{`${h.name ?? "Pasien"} · ${h.mrn}`}</span>
              </Button>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

// ── Buat Tagihan / Jual Cepat: lines (item, quantity), removable; issue in one step ──────────────────────────────
// plan_item_id: an approved addition (E1-05), billed at its approved quantity on its own tagihan.
type LineOpt = { item_id: string; name: string; price: number | null; selection_item_id?: string | null; plan_item_id?: string | null };
export function IssueForm({ ctx, branch, visit, patient, initial, options, label }: {
  ctx: RenderedContext; branch: string | null; visit?: string; patient?: string | null; initial: (LineOpt & { quantity: number })[]; options?: CounterItem[]; label: string;
}) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(issueAction, {});
  // a selection row keeps its link only at its selected quantity (T-105 G-Q4 S1); an edited quantity bills the row unlinked
  const [rows, setRows] = useState(() => initial.map((l, i) => ({ ...l, k: i, sq: l.quantity })));
  const [pickId, setPick] = useState("");
  // Jual Cepat only: the optional patient picked by the search above the lines (a visit bill names its patient itself).
  const [buyer, setBuyer] = useState<{ id: string; label: string } | null>(null);
  const id = useId();
  const total = rows.reduce((t, r) => t + (r.price ?? 0) * r.quantity, 0);
  if (s.id) {
    return (
      <section aria-label="Tagihan diterbitkan" className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
        <Notice s={s} />
        <Link href={`/kasir/${s.id}`} className={`${buttonVariants({ variant: "default" })} justify-self-start no-underline`}>Lanjut ke Pembayaran</Link>
      </section>
    );
  }
  const counter = !visit;
  return (
    <div className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
    {counter && <CounterPatient ctx={ctx} picked={buyer} onPick={setBuyer} />}
    <form action={act} key={`i${s.n ?? 0}`} aria-label={label} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key />
      {branch && <input type="hidden" name="branch" value={branch} />}
      {visit && <input type="hidden" name="visit" value={visit} />}
      {(patient || buyer) && <input type="hidden" name="patient" value={patient ?? buyer!.id} />}
      {rows.length === 0 ? <p className="m-0 rounded-lg border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">{counter ? "Belum ada produk dipilih." : "Tidak ada item untuk ditagih."}</p> : (
        <ul aria-label="Item" className="m-0 grid min-w-0 list-none gap-2 p-0">
          {rows.map((r, i) => (
            <li key={r.k} className="flex min-w-0 flex-wrap items-end gap-2 border-b border-[var(--separator)] pb-2">
              <input type="hidden" name={`item:${i}`} value={r.item_id} />
              {r.selection_item_id && r.quantity === r.sq && <input type="hidden" name={`sel:${i}`} value={r.selection_item_id} />}
              {r.plan_item_id && <input type="hidden" name={`plan:${i}`} value={r.plan_item_id} />}
              {/* wraps the quantity below the name when the name needs the width (390 px, 200 % text) */}
              <div className="grid min-w-[min(100%,14rem)] flex-1 gap-1">
                <span className="font-semibold [overflow-wrap:anywhere]">{r.name}</span>
                <span className={`${hint} tabular-nums`}>{r.price == null ? "Harga belum ada" : `${rp(r.price)} × ${r.quantity} = ${rp(r.price * r.quantity)}`}</span>
              </div>
              <div className="flex min-w-0 items-end gap-2">
                {/* A visible label; the accessible name "Jumlah <item>" contains it (WCAG 2.5.3). */}
                <label className={field}>
                  <span className="text-xs text-muted-foreground" aria-hidden="true">Jumlah</span>
                  <FormInput name={`qty:${i}`} lock="digits" aria-label={`Jumlah ${r.name}`} value={r.quantity} placeholder="1" readOnly={!!r.plan_item_id}
                    onChange={(e) => setRows((x) => x.map((y) => (y.k === r.k ? { ...y, quantity: Math.max(1, Math.min(99999, digits(e.target.value) || 1)) } : y)))}
                    className="w-[5.5rem] text-right tabular-nums" />
                </label>
                <Button type="button" variant="destructive" aria-label={`Hapus ${r.name}`} onClick={() => setRows((x) => x.filter((y) => y.k !== r.k))}>Hapus</Button>
              </div>
              {/* E1-02: a manual discount (SET-12 limit of the role; over it waits in Persetujuan) or a promo code — one of the two per row. */}
              <div className="flex w-full min-w-0 flex-wrap items-end gap-2">
                <label className={field}>
                  <span className="text-xs text-muted-foreground" aria-hidden="true">Diskon (Rp)</span>
                  <FormInput name={`disc:${i}`} lock="rupiah" aria-label={`Diskon ${r.name}`} placeholder="0" className="w-[9rem] text-right tabular-nums" />
                </label>
                <label className={field}>
                  <span className="text-xs text-muted-foreground" aria-hidden="true">Kode promo</span>
                  <FormInput name={`promo:${i}`} lock="uppercaseCode" maxLength={32} aria-label={`Kode promo ${r.name}`} placeholder="Contoh: MEMBER10" className="w-[10rem]" />
                </label>
              </div>
            </li>
          ))}
        </ul>
      )}
      {options && (
        // "Tambah" stays beside the picker at every width (not a full-width bar under it on phones).
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
          <label htmlFor={`${id}-p`} className={field}>
            <span>Tambah produk</span>
            <FormCombobox id={`${id}-p`} value={pickId} onChange={(e) => setPick(e.target.value)} searchPlaceholder="Cari produk…">
              <option value="">Pilih produk…</option>
              {options.map((o) => <option key={o.item_id} value={o.item_id}>{`${o.name} · ${rp(o.price)}`}</option>)}
            </FormCombobox>
          </label>
          <Button type="button" variant="secondary" onClick={() => {
            const o = options.find((x) => x.item_id === pickId);
            if (!o) return;
            setRows((x) => (x.some((y) => y.item_id === o.item_id) ? x.map((y) => (y.item_id === o.item_id ? { ...y, quantity: y.quantity + 1 } : y))
              : [...x, { item_id: o.item_id, name: o.name, price: o.price, quantity: 1, k: Date.now(), sq: 1 }]));
            setPick("");
          }}>Tambah</Button>
        </div>
      )}
      <p className={`m-0 text-base font-semibold tabular-nums ${rows.length === 0 ? "text-muted-foreground" : ""}`}>{`Total ${rp(total)}`}</p>
      <p className={hint}>Harga dikunci saat tagihan diterbitkan. Isi diskon atau kode promo per baris, tidak keduanya. Diskon di atas batas peran Anda menunggu persetujuan dan baris itu belum bisa dibayar.</p>
      <Notice s={s} />
      <Button type="submit" aria-disabled={pending || rows.length === 0} className="w-full min-[700px]:w-auto min-[700px]:justify-self-start">Terbitkan Tagihan</Button>
    </form>
    </div>
  );
}

// ── Terima: the tender sheet ───────────────────────────────────────────────────────────────────────────────────
type Row = { k: number; method: TenderMethod; amount: string; tendered: string };
export function TenderSheet({ ctx, invoice, outstanding, tenders: given, patient }: {
  ctx: RenderedContext; invoice: string; outstanding: number; tenders: TenderOption[]; patient: string | null;
}) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(receiveAction, {});
  // QRIS, VA and link are charges through the port (PortPanel), never a Terima row; the sheet shows them as not here.
  const PORT = ["qris", "va", "payment_link"];
  const tenders = given.map((t) => (PORT.includes(t.method) && t.available ? { ...t, available: false, blocked: "port_panel" as never } : t));
  const avail = tenders.filter((t) => t.available).map((t) => t.method);
  const [rows, setRows] = useState<Row[]>(() => [{ k: 0, method: avail[0] ?? "cash", amount: thousands(outstanding), tendered: "" }]);
  const id = useId();
  const sum = useMemo(() => rows.reduce((t, r) => t + digits(r.amount), 0), [rows]);
  const remaining = Math.max(0, outstanding - sum);
  // Stays mounted after the page revalidates (fully paid): the receipt panel of this Terima, else nothing.
  if (!s.receipt && outstanding === 0) return null;
  if (s.receipt) {
    return (
      <section aria-label="Pembayaran diterima" className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
        <Notice s={s} />
        {s.change ? <p className="m-0 text-2xl font-bold tabular-nums">{`Kembalian ${rp(s.change)}`}</p> : null}
        <div className="flex min-w-0 flex-wrap gap-2">
          <a href={`/kasir/struk/${s.receipt}/pdf`} className={`${buttonVariants({ variant: "default" })} no-underline`}>Cetak Struk</a>
          <Link href={`/kasir/struk/${s.receipt}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Lihat Struk</Link>
          {/* 19:111 "setelah bayar: struk, saran janji berikutnya" — the Jadwal sheet opens with this patient prefilled. */}
          {patient && <Link href={`/jadwal?${new URLSearchParams({ aksi: "baru", pasien: patient })}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Buat Janji Berikutnya</Link>}
        </div>
        <p className={hint}>Kirim struk lewat WhatsApp belum tersedia di Kasir.</p>
      </section>
    );
  }
  const set = (k: number, p: Partial<Row>) => setRows((x) => x.map((r) => (r.k === k ? { ...r, ...p } : r)));
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Terima pembayaran" className="grid w-full max-w-3xl min-w-0 gap-4 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="invoice" value={invoice} />
      <div className="grid min-w-0 content-start gap-1">
        <span className={hint}>Sisa setelah isian ini</span>
        <p className="m-0 text-2xl font-bold leading-tight tabular-nums" aria-live="polite">{rp(remaining)}</p>
      </div>
      {rows.map((r, i) => (
        <fieldset key={r.k} className="m-0 grid min-w-0 gap-3 border-0 border-t border-border p-0 pt-3">
          <legend className="sr-only">{`Metode ${i + 1}`}</legend>
          <input type="hidden" name={`m:${i}`} value={r.method} />
          <div role="group" aria-label={`Metode bayar ${i + 1}`} className="flex min-w-0 flex-wrap gap-2">
            {tenders.map((t) => (
              <button key={t.method} type="button" disabled={!t.available} aria-pressed={r.method === t.method}
                onClick={() => set(r.k, { method: t.method })}
                className={`min-h-[var(--target)] cursor-pointer rounded-lg border px-3.5 text-sm font-medium transition-colors ${
                  r.method === t.method
                    ? "border-primary bg-primary text-primary-foreground shadow-xs"
                    : "border-border bg-background text-foreground shadow-xs hover:bg-muted"
                } disabled:cursor-not-allowed disabled:border-border disabled:bg-muted disabled:text-[var(--label-3)]`}>
                {TENDER[t.method]}
              </button>
            ))}
          </div>
          <div className={grid2}>
            <label htmlFor={`${id}-a${r.k}`} className={field}>
              <span>{`Jumlah ${TENDER[r.method]}`}</span>
              <FormInput id={`${id}-a${r.k}`} lock="rupiah" name={`a:${i}`} value={r.amount} placeholder="Contoh: 250.000" className="tabular-nums" onChange={(e) => set(r.k, { amount: e.target.value.replace(/[^\d.]/g, "") })} />
            </label>
            {r.method === "cash" && (
              <label htmlFor={`${id}-t${r.k}`} className={field}>
                <span>Uang diterima</span>
                <FormInput id={`${id}-t${r.k}`} lock="rupiah" name={`t:${i}`} value={r.tendered} placeholder={r.amount} className="tabular-nums" onChange={(e) => set(r.k, { tendered: e.target.value.replace(/[^\d.]/g, "") })} />
                {digits(r.tendered) > digits(r.amount) && <span className={`${hint} tabular-nums`}>{`Kembalian ${rp(digits(r.tendered) - digits(r.amount))}`}</span>}
              </label>
            )}
            {r.method === "edc" && (
              <>
                {/* Two values only (DEC-135: 2–3 inline choices → segmented); none preselected, so nothing is recorded unless chosen. */}
                <div className={field}>
                  <span id={`${id}-ct${r.k}`}>Jenis kartu</span>
                  <FormSegmented name={`d:${i}:card_type`} allowEmpty aria-labelledby={`${id}-ct${r.k}`}
                    options={[{ value: "Debit", label: "Debit" }, { value: "Kredit", label: "Kredit" }]} />
                </div>
                <label className={field}><span>Bank</span><FormInput lock="letters" name={`d:${i}:bank`} placeholder="Contoh: BCA" /></label>
                <label className={field}><span>Nomor trace</span><FormInput lock="digits" name={`d:${i}:trace`} placeholder="Contoh: 000123" /></label>
                <label className={field}><span>Kode approval</span><FormInput lock="uppercaseCode" name={`d:${i}:approval_code`} placeholder="Contoh: 123456" /></label>
              </>
            )}
            {r.method === "transfer" && (
              <>
                <label className={field}><span>Bank</span><FormInput lock="letters" name={`d:${i}:bank`} placeholder="Contoh: BCA" /></label>
                <label className={field}><span>Referensi</span><FormInput name={`d:${i}:reference`} maxLength={60} placeholder="Masukkan nomor referensi transfer" /></label>
              </>
            )}
            {r.method === "qris_manual" && (
              // HYG-AUDIT-35: static QRIS confirmed in the merchant app; the reference is required and pays once.
              <label htmlFor={`${id}-q${r.k}`} className={field}>
                <span>Nomor referensi QRIS</span>
                <FormInput id={`${id}-q${r.k}`} lock="uppercaseCode" name={`d:${i}:reference`} required minLength={6} maxLength={60} placeholder="Contoh: 412345678901" />
                <span className={hint}>RRN atau ID transaksi dari aplikasi bank/e-wallet, setelah dana masuk.</span>
              </label>
            )}
          </div>
          {rows.length > 1 && <Button type="button" variant="plain" className="justify-self-start" onClick={() => setRows((x) => x.filter((y) => y.k !== r.k))}>Hapus metode ini</Button>}
        </fieldset>
      ))}
      {tenders.filter((t) => !t.available && (t.blocked as string) !== "port_panel").map((t) => (
        <p key={t.method} className={hint}>{`${TENDER[t.method]}: ${TENDER_BLOCKED[t.blocked ?? "payment_port"].reason}.`}</p>
      ))}
      {tenders.some((t) => (t.blocked as string) === "port_panel") && <p className={hint}>QRIS, VA, dan Link: gunakan Pembayaran Online di bawah.</p>}
      {rows.length < 6 && remaining > 0 && (
        <Button type="button" variant="secondary" className="justify-self-start"
          onClick={() => setRows((x) => [...x, { k: Date.now(), method: avail.find((m) => !x.some((y) => y.method === m && m === "cash")) ?? "edc", amount: thousands(remaining), tendered: "" }])}>
          Bagi Pembayaran
        </Button>
      )}
      <Notice s={s} />
      <Button type="submit" aria-disabled={pending || sum < 1 || sum > outstanding} className="justify-self-stretch min-[700px]:justify-self-start">{`Terima ${rp(sum)}`}</Button>
      {sum > outstanding && <p role="alert" className="m-0 text-[var(--danger)]">Jumlah melebihi sisa tagihan.</p>}
    </form>
  );
}

// ── Ajukan Void (secondary; reason) ───────────────────────────────────────────────────────────────────────────
export function VoidForm({ ctx, invoice, ownerOnly }: { ctx: RenderedContext; invoice: string; ownerOnly: boolean }) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(voidAction, {});
  const [open, setOpen] = useState(false);
  const id = useId();
  if (s.ok) return <Notice s={s} />;
  if (!open) return <Button type="button" variant="destructive" className="justify-self-start" onClick={() => setOpen(true)}>Ajukan Void</Button>;
  return (
    <form action={act} key={`v${s.n ?? 0}`} aria-label="Ajukan void" className="grid w-full max-w-2xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="invoice" value={invoice} />
      <label htmlFor={`${id}-r`} className={field}>
        <span className="text-sm font-medium text-foreground">Alasan void</span>
        <textarea id={`${id}-r`} name="reason" required minLength={3} maxLength={500} rows={3} placeholder="Tulis alasan pengajuan void" className={`${input} py-2`} />
        <span className={hint}>{`${ownerOnly ? "Owner menyetujui." : "Manajer menyetujui di hari yang sama; setelahnya owner."} Anda tidak dapat menyetujui pengajuan sendiri.`}</span>
      </label>
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="destructive" aria-disabled={pending}>Kirim Pengajuan Void</Button>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
      </div>
    </form>
  );
}

// ── Pembayaran Online (T-073, PR-68): a QRIS/VA/link charge for the remaining amount; Cek Status; Batalkan ─────────
// Beside the tender sheet by design: a charge is not a Terima row (T-073 plan, docs/tasks/T-073.md:94).
type PortChargeView = { id: string; channel: "qris" | "va" | "payment_link"; amount: number; state: string; order_ref: string; expires_at: string; is_simulated: boolean;
  review_flag: string | null; balance_pending: number };
const PORT_LABEL = { qris: "QRIS", va: "VA", payment_link: "Link Bayar" } as const;
export function PortPanel({ ctx, invoice, outstanding, channels, pending, simulated }: {
  ctx: RenderedContext; invoice: string; outstanding: number; channels: ("qris" | "va" | "payment_link")[]; pending: PortChargeView | null; simulated: boolean;
}) {
  const [s, act, busy] = useActionState<KasirFormState, FormData>(chargeAction, {});
  const [ps, pact, pbusy] = useActionState<KasirFormState, FormData>(pollAction, {});
  const [cs, cact, cbusy] = useActionState<KasirFormState, FormData>(cancelChargeAction, {});
  const [channel, setChannel] = useState(channels[0]);
  return (
    <section aria-label="Pembayaran online" className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <h2 className="m-0 text-base font-semibold text-foreground">Pembayaran Online</h2>
      {simulated && (
        <p className="m-0 flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm font-semibold text-warning">
          <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
          <span>SIMULASI — tidak ada uang sungguhan</span>
        </p>
      )}
      {pending ? (
        <>
          <p className="m-0 text-base font-semibold tabular-nums">{`${PORT_LABEL[pending.channel]} ${rp(pending.amount)} · menunggu pembayaran`}</p>
          <p className={hint}>{`Nomor referensi ${pending.order_ref} · berlaku sampai ${when(pending.expires_at)}`}</p>
          {!simulated && <p className={hint}>{`Untuk bayar dengan cara lain, batalkan dulu tagihan ${PORT_LABEL[pending.channel]} ini.`}</p>}
          {simulated && (
            <>
              <p className={hint}>Tandai lunas, kedaluwarsa, atau gagal di halaman Simulasi Pembayaran. Untuk bayar dengan cara lain, batalkan dulu.</p>
              <Link href="/simulasi" className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">Buka Simulasi Pembayaran</Link>
            </>
          )}
          <div className="flex min-w-0 flex-wrap gap-2">
            <form action={pact} key={`p${ps.n ?? 0}`} aria-label="Cek status pembayaran">
              <ContextFields ctx={ctx} /><Key /><input type="hidden" name="charge" value={pending.id} />
              <Button type="submit" aria-disabled={pbusy}>Cek Status</Button>
            </form>
            <form action={cact} key={`c${cs.n ?? 0}`} aria-label="Batalkan tagihan pembayaran online">
              <ContextFields ctx={ctx} /><Key /><input type="hidden" name="charge" value={pending.id} />
              {/* A mis-tap while the patient is paying would force a new charge: ask first (HYG-AUDIT-39 W7). */}
              <ConfirmSubmit label="Batalkan" variant="outline" pending={cbusy}
                ask={`Batalkan tagihan ${PORT_LABEL[pending.channel]} ${rp(pending.amount)}? Pastikan pasien belum membayar; pembayaran berikutnya perlu tagihan baru.`} />
            </form>
          </div>
          <Notice s={ps} /><Notice s={cs} />
        </>
      ) : (
        <form action={act} key={`k${s.n ?? 0}`} aria-label="Buat tagihan pembayaran online" className="grid min-w-0 gap-3">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="invoice" value={invoice} /><input type="hidden" name="channel" value={channel} />
          <div role="group" aria-label="Kanal pembayaran online" className="flex min-w-0 flex-wrap gap-2">
            {channels.map((c) => (
              <button key={c} type="button" aria-pressed={channel === c} onClick={() => setChannel(c)}
                className={`min-h-[var(--target)] cursor-pointer rounded-lg border px-3.5 text-sm font-medium transition-colors ${
                  channel === c
                    ? "border-primary bg-primary text-primary-foreground shadow-xs"
                    : "border-border bg-background text-foreground shadow-xs hover:bg-muted"
                }`}>{PORT_LABEL[c]}</button>
            ))}
          </div>
          <Notice s={s} />
          <Button type="submit" aria-disabled={busy} className="justify-self-start">{`Buat ${PORT_LABEL[channel]} ${rp(outstanding)}`}</Button>
        </form>
      )}
    </section>
  );
}


// ── HYG-AUDIT-2 R3 cashier ─────────────────────────────────────────────────────────────────────────────────────────

// E1-05 Izinkan Mulai Sebelum Bayar: the staff accountable for collecting (FO/cashier or manager of the branch).
export function ReleaseAdditionForm({ ctx, plan, name, collectors }: { ctx: RenderedContext; plan: string; name: string; collectors: { id: string; name: string }[] }) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(releaseAdditionAction, {});
  const [open, setOpen] = useState(false);
  const id = useId();
  if (s.ok) return <Notice s={s} />;
  if (!open) return <Button type="button" variant="secondary" className="justify-self-start" onClick={() => setOpen(true)}>Izinkan Mulai Sebelum Bayar</Button>;
  return (
    <form action={act} key={`a${s.n ?? 0}`} aria-label={`Izinkan mulai ${name}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="plan" value={plan} />
      <label htmlFor={`${id}-c`} className={field}>
        <span>Penanggung jawab penagihan</span>
        <FormCombobox id={`${id}-c`} name="collector" searchPlaceholder="Cari staf…" aria-describedby={`${id}-h`}>
          <option value="">Pilih FO/kasir atau manajer…</option>
          {collectors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </FormCombobox>
      </label>
      <p id={`${id}-h`} className={hint}>Tindakan boleh dimulai sebelum dibayar. Staf ini bertanggung jawab menagihnya; izin dicatat atas nama Anda.</p>
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" aria-disabled={pending || collectors.length === 0}>Izinkan Mulai</Button>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
      </div>
    </form>
  );
}

// E1-08 Biaya Konsultasi: Tagih Konsultasi (then the ordinary Terima on the returned tagihan) or Bebaskan with a valid free control or an
// unused kontrol_gratis complaint (PR-43, B-02; waiver=complaint with the complaint id — HYG-AUDIT-39 W7).
const dateOnly = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso));
export function ConsultationForms({ ctx, visit, controls, complaints = [] }: {
  ctx: RenderedContext; visit: string; controls: { id: string; item: string; control_date: string }[]; complaints?: { id: string; resolved_at: string }[];
}) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(chargeConsultationAction, {});
  const [es, eact, epending] = useActionState<KasirFormState, FormData>(exemptConsultationAction, {});
  const options = [
    ...controls.map((c) => ({ value: `control:${c.id}`, label: `Kontrol gratis · ${c.item} · ${c.control_date}` })),
    ...complaints.map((c) => ({ value: `complaint:${c.id}`, label: `Keluhan kontrol gratis · selesai ${dateOnly(c.resolved_at)}` })),
  ];
  const [basis, setBasis] = useState(options[0]?.value ?? "");
  const [waiver, ref] = basis.split(":");
  const id = useId();
  if (s.id) {
    return (
      <div className="grid min-w-0 gap-2">
        <Notice s={s} />
        <Link href={`/kasir/${s.id}`} className={`${buttonVariants({ variant: "default" })} justify-self-start no-underline`}>Lanjut ke Pembayaran</Link>
      </div>
    );
  }
  if (es.ok) return <Notice s={es} />;
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <form action={act} key={`q${s.n ?? 0}`} aria-label="Tagih biaya konsultasi">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
          <Button type="submit" aria-disabled={pending}>Tagih Konsultasi</Button>
        </form>
        {options.length > 0 && (
          <form action={eact} key={`e${es.n ?? 0}`} aria-label="Bebaskan biaya konsultasi" className="flex min-w-0 flex-wrap items-end gap-2">
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
            <input type="hidden" name="waiver" value={waiver ?? ""} /><input type="hidden" name="ref" value={ref ?? ""} />
            <label htmlFor={`${id}-k`} className={field}>
              <span className="text-xs text-muted-foreground">Dasar pembebasan</span>
              <FormCombobox id={`${id}-k`} value={basis} onChange={(e) => setBasis(e.target.value)} searchPlaceholder="Cari kontrol atau keluhan…">
                {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </FormCombobox>
            </label>
            <Button type="submit" variant="outline" aria-disabled={epending}>Bebaskan</Button>
          </form>
        )}
      </div>
      {options.length === 0 && <p className={hint}>Tidak ada kontrol gratis atau keluhan kontrol gratis yang berlaku untuk pasien ini.</p>}
      <Notice s={s} /><Notice s={es} />
    </div>
  );
}

// E1-10 Terima DP: the service's DP amount (fixed by the catalogue), Tunai/EDC/Transfer; a KW receipt.
export function DepositReceiveForm({ ctx, appointment, amount }: { ctx: RenderedContext; appointment: string; amount: number }) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(receiveDepositAction, {});
  const [method, setMethod] = useState<"cash" | "edc" | "transfer">("cash");
  const id = useId();
  if (s.receipt) {
    return (
      <div className="grid min-w-0 gap-2">
        <Notice s={s} />
        <Link href={`/kasir/struk/${s.receipt}`} className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">Lihat Struk</Link>
      </div>
    );
  }
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label="Terima DP booking" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="appointment" value={appointment} /><input type="hidden" name="amount" value={amount} />
      <div className="grid min-w-0 max-w-sm gap-1">
        <span id={`${id}-m`}>Metode</span>
        <FormSegmented name="method" value={method} onValueChange={(v) => setMethod(v as "cash" | "edc" | "transfer")} aria-labelledby={`${id}-m`}
          options={[{ value: "cash", label: "Tunai" }, { value: "edc", label: "EDC" }, { value: "transfer", label: "Transfer" }]} />
      </div>
      {method === "cash" && (
        <label htmlFor={`${id}-t`} className={`${field} max-w-xs`}><span>Uang diterima</span>
          <FormInput id={`${id}-t`} lock="rupiah" name="tendered" placeholder={thousands(amount)} className="tabular-nums" />
        </label>
      )}
      {method !== "cash" && (
        <div className={grid2}>
          <label className={field}><span>Bank</span><FormInput lock="letters" name="bank" placeholder="Contoh: BCA" /></label>
          <label className={field}><span>Referensi</span><FormInput name="reference" maxLength={60} placeholder="Nomor referensi atau trace" /></label>
        </div>
      )}
      <Notice s={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">{`Terima DP ${rp(amount)}`}</Button>
    </form>
  );
}

// E1-10 Refund DP (klinik): a clinic cause; cancels the appointment when it is still scheduled.
export function DepositRefundForm({ ctx, deposit, amount }: { ctx: RenderedContext; deposit: string; amount: number }) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(refundDepositAction, {});
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<"cash" | "edc" | "transfer">("cash");
  const id = useId();
  if (s.ok) return <Notice s={s} />;
  if (!open) return <Button type="button" variant="plain" className="justify-self-start" onClick={() => setOpen(true)}>Refund DP (klinik)</Button>;
  return (
    <form action={act} key={`r${s.n ?? 0}`} aria-label="Refund DP karena klinik" className="grid w-full min-w-0 gap-2 border-t border-[var(--separator)] pt-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="deposit" value={deposit} />
      <p className={hint}>{`${rp(amount)} dikembalikan karena sebab dari klinik. Janji yang masih terjadwal ikut dibatalkan.`}</p>
      <div className="grid min-w-0 max-w-sm gap-1">
        <span id={`${id}-m`}>Metode refund</span>
        <FormSegmented name="method" value={method} onValueChange={(v) => setMethod(v as "cash" | "edc" | "transfer")} aria-labelledby={`${id}-m`}
          options={[{ value: "cash", label: "Tunai" }, { value: "edc", label: "EDC" }, { value: "transfer", label: "Transfer" }]} />
      </div>
      {method !== "cash" && (
        <div className={grid2}>
          <label className={field}><span>Bank</span><FormInput lock="letters" name="bank" placeholder="Contoh: BCA" /></label>
          <label className={field}><span>Referensi</span><FormInput name="reference" maxLength={60} placeholder="Nomor referensi" /></label>
        </div>
      )}
      <label htmlFor={`${id}-r`} className={field}><span>Alasan</span>
        <textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required placeholder="Contoh: dokter berhalangan" className={`${input} py-2`} />
      </label>
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="destructive" aria-disabled={pending}>Refund DP</Button>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
      </div>
    </form>
  );
}

// E1-17 Atribusi BC: closing/guiding BC of the branch; replacing a set BC asks for a reason and waits in Persetujuan.
export function AttributionForm({ ctx, invoice, bcs, closing, guiding }: {
  ctx: RenderedContext; invoice: string; bcs: { id: string; name: string }[]; closing: string | null; guiding: string | null;
}) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(attributeAction, {});
  const [c, setC] = useState(closing ?? "");
  const [g, setG] = useState(guiding ?? "");
  const id = useId();
  const replacing = (!!closing && c !== "" && c !== closing) || (!!guiding && g !== "" && g !== guiding);
  return (
    <form action={act} key={`b${s.n ?? 0}`} aria-label="Atribusi BC" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="invoice" value={invoice} />
      <div className={grid2}>
        <label htmlFor={`${id}-c`} className={field}><span>BC penutup</span>
          <FormCombobox id={`${id}-c`} name="closing_bc" value={c} onChange={(e) => setC(e.target.value)} searchPlaceholder="Cari BC…">
            <option value="">Tidak diubah</option>
            {bcs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </FormCombobox>
        </label>
        <label htmlFor={`${id}-g`} className={field}><span>BC pendamping</span>
          <FormCombobox id={`${id}-g`} name="guiding_bc" value={g} onChange={(e) => setG(e.target.value)} searchPlaceholder="Cari BC…">
            <option value="">Tidak diubah</option>
            {bcs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </FormCombobox>
        </label>
      </div>
      {replacing && (
        <label htmlFor={`${id}-r`} className={field}><span>Alasan koreksi</span>
          <textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required placeholder="Tulis alasan mengganti BC" className={`${input} py-2`} />
          <span className={hint}>Mengganti BC yang sudah tercatat menunggu persetujuan di Persetujuan.</span>
        </label>
      )}
      <Notice s={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending || bcs.length === 0} className="justify-self-start">Simpan Atribusi</Button>
    </form>
  );
}

// E1-04 Kirim Tagihan WhatsApp: queues the visit's unpaid bill (no treatment names; consent applied at dispatch).
export function BillForm({ ctx, visit }: { ctx: RenderedContext; visit: string }) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(billAction, {});
  return (
    <form action={act} key={`w${s.n ?? 0}`} aria-label="Kirim tagihan WhatsApp" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
      <Button type="submit" variant="outline" aria-disabled={pending} className="justify-self-start">Kirim Tagihan WhatsApp</Button>
      <Notice s={s} />
    </form>
  );
}

// E1-01 Jual Paket: one package (quantity 1) for the patient, no visit; optional closing BC at sale (E1-17). Then Terima the DP.
export function PackageSaleForm({ ctx, patient, branch, packages, bcs }: {
  ctx: RenderedContext; patient: string; branch: string | null; packages: { item_id: string; name: string; price: number | null }[];
  bcs: { id: string; name: string }[];
}) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(issueAction, {});
  const [pick, setPick] = useState("");
  const id = useId();
  const chosen = packages.find((x) => x.item_id === pick);
  if (s.id) {
    return (
      <div className="grid min-w-0 gap-2">
        <Notice s={s} />
        <Link href={`/kasir/${s.id}`} className={`${buttonVariants({ variant: "default" })} justify-self-start no-underline`}>Lanjut ke Pembayaran</Link>
      </div>
    );
  }
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Jual paket" className="grid min-w-0 gap-3 border-t border-[var(--separator)] pt-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="sale" value="package" /><input type="hidden" name="patient" value={patient} />
      {branch && <input type="hidden" name="branch" value={branch} />}
      {pick && <><input type="hidden" name="item:0" value={pick} /><input type="hidden" name="qty:0" value="1" /></>}
      <h3 className="m-0 text-base font-semibold">Jual Paket</h3>
      <div className={grid2}>
        <label htmlFor={`${id}-p`} className={field}><span>Paket</span>
          <FormCombobox id={`${id}-p`} value={pick} onChange={(e) => setPick(e.target.value)} searchPlaceholder="Cari paket…">
            <option value="">Pilih paket…</option>
            {packages.map((x) => <option key={x.item_id} value={x.item_id} disabled={x.price == null}>{`${x.name} · ${x.price == null ? "harga belum ada" : rp(x.price)}`}</option>)}
          </FormCombobox>
        </label>
        <label htmlFor={`${id}-b`} className={field}><span>BC penutup (opsional)</span>
          <FormCombobox id={`${id}-b`} name="closing_bc" searchPlaceholder="Cari BC…">
            <option value="">Belum ditentukan</option>
            {bcs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </FormCombobox>
        </label>
      </div>
      {chosen?.price != null && (
        <p className={`${hint} tabular-nums`}>{`Harga ${rp(chosen.price)}. Bayar penuh atau minimal DP paket di halaman pembayaran; sesi terbuka sesuai nilai yang dibayar.`}</p>
      )}
      <Notice s={s} />
      <Button type="submit" aria-disabled={pending || !pick} className="justify-self-start">Terbitkan Tagihan Paket</Button>
    </form>
  );
}
