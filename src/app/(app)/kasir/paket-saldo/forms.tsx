"use client";
// Paket & Saldo forms (UX-13; T-076, T-082, T-083). Each write form posts its rendered context and a fresh idempotency key (remounted
// after every answer: n). Pesan Sesi says what is still needed when the paid value does not cover the next session.
import { CalendarPlus, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { MORE_PATIENTS } from "../../../../components/patients/label";
import { Button, buttonVariants } from "../../../../components/ui/button";
import { Notice } from "../../../../components/ui/notice";
import { typedAmount } from "../../../../lib/form";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type BundleProduct, contentsMark, heldBy } from "../../../../modules/packages/contents";
import type { OwedElsewhere, TopUp, UsableToday } from "../../../../modules/packages/packages";
import type { InstalmentSchedules } from "../../../../modules/packages/schedules/schedules";
import { findPatientAction, type FindState } from "../actions";
import { day, rp, thousands, time } from "../labels";
import {
  addBeneficiaryAction, cancelAction, cancelScheduleAction, contentsAction, elsewhereAction, interruptedAction, memberAction, type PaketState, releaseAction, removeBeneficiaryAction,
  reserveAction, scheduleAction, substitutionAction, substitutionBillAction, topUpAction, useTodayAction,
} from "./actions";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { PersonCell } from "../../../../components/templates/person";
import { CardFields, ReferenceFields } from "../card-fields";
import { ConfirmSubmit } from "../confirm";
import { enterMoves } from "../enter";
import type { Helping } from "../drawer";
import { DrawerQuestion, PaidInto, useDrawer } from "../drawer-question";
import { useKept, useKeptCard, useOpener } from "../kept";
import { PrintSlip } from "../print-slip";
import { FormCombobox } from "../../../../components/ui/form-select";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FIELD_INPUT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { Checkbox } from "../../../../components/ui/checkbox";
import { FormInput } from "../../../../components/ui/form-input";
import { SearchInput } from "../../../../components/ui/search-input";
import { RefusalAlert, useAnswerCount } from "../../../../components/ui/refusal-alert";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const field = "grid min-w-0 content-start gap-2";

// Pesan Sesi: a visit of today at this branch (the newest by default) and, for a mixed package, the service.
export function ReserveForm({ ctx, pkg, reserved, visits, services, blocked, prominent, tz }: {
  tz: string;
  ctx: RenderedContext; pkg: string; /** the package's sessions that are reserved now */ reserved: number; visits: { id: string; checked_in_at: string }[]; services: { id: string; name: string }[]; blocked: string | null; prominent: boolean;
}) {
  const [s, act, pending] = useActionState<PaketState, FormData>(reserveAction, {});
  const kept = useKept(s);
  const id = useId();
  if (blocked) return <p className={hint}>{blocked}</p>;
  if (visits.length === 0) return <p className={hint}>Pesan Sesi bisa dipakai setelah pasien dicatat datang hari ini, di Hari Ini atau Antrean.</p>;
  return (
    <form action={act} key={`r${s.n ?? 0}`} aria-label="Pesan sesi" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="package" value={pkg} /><input type="hidden" name="reserved" value={reserved} />
      {visits.length > 1 ? (
        <label htmlFor={`${id}-v`} className={field}><span className={FIELD_LABEL}>Kunjungan</span>
          <FormCombobox id={`${id}-v`} name="visit" {...kept("visit", visits[0].id, visits)} searchPlaceholder="Cari kunjungan…">{visits.map((v) => <option key={v.id} value={v.id}>{`Datang ${time(v.checked_in_at, tz)}`}</option>)}</FormCombobox>
        </label>
      ) : <input type="hidden" name="visit" value={visits[0].id} />}
      {services.length > 1 && (
        <label htmlFor={`${id}-s`} className={field}><span className={FIELD_LABEL}>Layanan</span>
          <FormCombobox id={`${id}-s`} name="service" {...kept("service", services[0].id, services)} searchPlaceholder="Cari layanan…">{services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FormCombobox>
        </label>
      )}
      {services.length === 1 && <input type="hidden" name="service" value={services[0].id} />}
      <FormNotice answer={s} />
      <Button type="submit" variant={prominent ? "default" : "outline"} aria-disabled={pending} className="justify-self-start">Pesan Sesi</Button>
    </form>
  );
}

// MF-8 Pakai Hari Ini: beside the paid package bill, for the visit that is open now. One session of each ticked treatment.
export function UseTodayForm({ ctx, use }: { ctx: RenderedContext; use: UsableToday }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(useTodayAction, {});
  // What was unticked stays so after a refusal. The boxes are drawn again with every answer, because the reset React does after one ticks them all.
  const [off, setOff] = useState<string[]>([]);
  const drawn = useAnswerCount(s);
  const id = useId();
  return (
    <form action={act} key={`u${s.n ?? 0}`} aria-label="Pakai hari ini" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="package" value={use.packageId} /><input type="hidden" name="visit" value={use.visitId} />
      {use.services.length === 1 ? <><input type="hidden" name="service" value={use.services[0].id} /><p className="m-0 text-sm [overflow-wrap:anywhere]">{`${use.services[0].name}: pesan 1 sesi untuk kunjungan ini.`}</p></> : (
        <fieldset key={drawn} className="m-0 grid min-w-0 gap-1 border-0 p-0"><legend className={`${FIELD_LABEL} mb-1 p-0`}>Dipakai hari ini</legend>
          {use.services.map((x) => (
            <label key={x.id} htmlFor={`${id}-${x.id}`} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm [overflow-wrap:anywhere]"><Checkbox id={`${id}-${x.id}`} name="service" value={x.id} defaultChecked={!off.includes(x.id)}
              onCheckedChange={(v) => setOff((o) => (v ? o.filter((y) => y !== x.id) : [...o, x.id]))} />{x.name}</label>
          ))}
        </fieldset>
      )}
      <FormNotice answer={s} />
      <Button type="submit" aria-disabled={pending} className="justify-self-start">Pakai Hari Ini</Button>
    </form>
  );
}
export function ReleaseForm({ ctx, session, label }: { ctx: RenderedContext; session: string; label: string }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(releaseAction, {});
  return (
    <form action={act} key={`x${s.n ?? 0}`} aria-label="Batal pesan sesi" className="grid min-w-0 content-start gap-1">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="session" value={session} />
      <FormNotice answer={s} />
      <Button type="submit" variant="outline" size="sm" aria-disabled={pending} aria-label={`Batal Pesan ${label}`}>Batal Pesan</Button>
    </form>
  );
}

export function CancelForm({ ctx, pkg, vatDrops = false }: { ctx: RenderedContext; pkg: string; vatDrops?: boolean }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(cancelAction, {});
  const kept = useKept(s);
  const { open, toggle, form, button } = useOpener();
  const id = useId();
  if (!open && !s.error && !pending) return <Button ref={button} type="button" variant="outline" className="ml-auto text-destructive" onClick={() => toggle(true)}>Batalkan Paket</Button>;
  return (
    <form ref={form} action={act} key={`c${s.n ?? 0}`} aria-label="Batalkan paket" className="grid min-w-0 basis-full gap-3 border-t border-border pt-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="package" value={pkg} />
      <p className={hint}>Nilai yang sudah dibayar dan belum terpakai masuk saldo pasien. Sisa yang belum dibayar dibatalkan, bukan utang.</p>
      {vatDrops && <Notice tone="todo" role="status">PPN paket ini ikut turun saat nilainya masuk saldo, padahal uangnya belum dikembalikan. Minta Keuangan mengaktifkan aturan PPN atas nilai yang pindah ke saldo di Kepatuhan lebih dulu.</Notice>}
      <label htmlFor={`${id}-r`} className={field}><span className={FIELD_LABEL}>Alasan</span><textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required {...kept("reason")} placeholder="Tulis alasan pembatalan paket" className={`${input} py-2`} /></label>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="destructive" aria-disabled={pending}>Batalkan Paket</Button>
        <Button type="button" variant="ghost" onClick={() => toggle(false)}>Kembali</Button>
      </div>
    </form>
  );
}

// Isi Saldo: tunai (with change), EDC, transfer, QRIS, or paylater where the clinic uses it (SET-14); a KW receipt.
// With `due` (MW-11) the money pays a package or a debt of another branch instead.
export function TopUpForm({ ctx, patient, branch, prominent, paylater = false, due, level, helping = null }: { helping?: Helping | null; /** MF-5: the deposit of a member level */ level?: { id: string; name: string; deposit: number }; ctx: RenderedContext; patient: string; branch: string | null; prominent: boolean; paylater?: boolean; due?: OwedElsewhere & { next: number } }) {
  const [s, act] = useActionState<PaketState, FormData>(level ? memberAction : due ? elsewhereAction : topUpAction, {});
  const kept = useKept(s);
  const [method, setMethod] = useState<TopUp["method"]>("cash");
  const [card, setCard] = useKeptCard(s);
  const drawer = useDrawer(s, helping);
  const id = useId();
  const amount = kept("amount", level ? thousands(level.deposit) : due ? thousands(due.next) : undefined);
  const sum = typedAmount(amount.value);
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label={level ? `Deposit member ${level.name}` : due ? `Terima pembayaran ${due.name} dari ${due.branch}` : "Isi saldo"} onKeyDown={enterMoves} className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="patient" value={patient} />
      {branch && <input type="hidden" name="branch" value={branch} />}
      {level && <input type="hidden" name="level" value={level.id} />}
      {due && <><input type="hidden" name="kind" value={due.kind} /><input type="hidden" name="target" value={due.id} /><input type="hidden" name="owed" value={due.owed} /></>}
      <div className="grid min-w-0 max-w-sm gap-2">
        <span id={`${id}-m`} className={FIELD_LABEL}>Metode</span>
        <FormSegmented name="method" value={method} onValueChange={(v) => setMethod(v as TopUp["method"])} aria-labelledby={`${id}-m`} className={paylater ? "[&>button]:basis-16 max-md:[&>button]:basis-1/4" : "[&>button]:basis-16"}
          options={[{ value: "cash", label: "Tunai" }, { value: "qris_manual", label: "QRIS" }, { value: "edc", label: "EDC" }, { value: "transfer", label: "Transfer" }, ...(paylater ? [{ value: "paylater", label: "Paylater" }] : [])]} />
      </div>
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] items-start gap-3">
        <Field label={level ? "Deposit" : "Jumlah"} help={level ? `Paling sedikit ${rp(level.deposit)}. Semuanya masuk Saldo pasien.` : due ? `Sisa ${rp(due.owed)}${due.least > 0 ? `, paling sedikit ${rp(due.least)}` : ""}.` : undefined}>{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="amount" value={amount.value} onChange={amount.onChange} required placeholder="Contoh: 50.000" className="tabular-nums" />}</Field>
        {method === "cash" && <Field label="Uang diterima dari pasien" help="Kosongkan jika uang pas.">{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="tendered" {...kept("tendered")} placeholder={level ? thousands(level.deposit) : "Contoh: 50.000"} className="tabular-nums" />}</Field>}
        {method === "edc" && <CardFields value={card} onChange={setCard} />}
        {(method === "edc" || method === "transfer") && <Field label="Bank" optional>{(c) => <FormInput {...c} lock="letters" name="bank" {...kept("bank")} maxLength={60} placeholder="Contoh: BCA" />}</Field>}
        {(method === "edc" || method === "transfer") && <Field label="Nomor referensi" optional help="Dari bukti bayar pasien.">{(c) => <FormInput {...c} name="reference" {...kept("reference")} maxLength={60} placeholder="Contoh: TRF-20270104-01" />}</Field>}
        <ReferenceFields method={method} kept={kept} errors={s.fields} />
      </div>
      {method === "paylater" && <p className={hint}>Bila dicairkan lagi, saldo dari paylater kembali lewat penyedianya, bukan tunai atau transfer.</p>}
      <DrawerQuestion d={drawer} cash={method === "cash"} />
      <FormNotice answer={s} />
      {s.drawer && !(method === "cash" && drawer.helping?.name === s.drawer) && <PaidInto name={s.drawer} />}
      {s.receipt && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <PrintSlip receipt={s.receipt} main />
          <Link href={`/kasir/struk/${s.receipt}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Lihat Struk</Link>
        </div>
      )}
      {level ? <FormFoot><Link href={`/kasir/paket-saldo/${patient}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Batal</Link><SubmitButton pendingLabel="Memproses…">{sum > 0 ? `Terima Deposit ${rp(sum)}` : "Terima Deposit"}</SubmitButton></FormFoot>
        : <SubmitButton variant={prominent ? "default" : "outline"} pendingLabel="Memproses…" className="justify-self-start">{due ? (sum > 0 ? `Terima ${rp(sum)} di Cabang Ini` : "Terima di Cabang Ini") : sum > 0 ? `Isi Saldo ${rp(sum)}` : "Isi Saldo"}</SubmitButton>}
    </form>
  );
}

// Isi Paket: rows of service × count, in order (owner, admin pusat; unsold versions only).
export function ContentsForm({ ctx, version, rows, products = [], services, choices = [] }: {
  ctx: RenderedContext; version: string; rows: { service_item_id: string; count: number }[]; services: { id: string; name: string }[];
  products?: BundleProduct[]; choices?: { id: string; name: string }[];
}) {
  const [s, act, pending] = useActionState<PaketState, FormData>(contentsAction, {});
  const [goods, setGoods] = useState(() => products.map((p, k) => ({ item: p.item_id, n: String(p.quantity), k })));
  const put = (k: number, p: Partial<(typeof goods)[number]>) => setGoods((x) => x.map((y) => (y.k === k ? { ...y, ...p } : y)));
  const [list, setList] = useState(() => (rows.length ? rows : [{ service_item_id: "", count: 1 }]).map((r, k) => ({ service_item_id: r.service_item_id, count: String(r.count), k })));
  const [opened] = useState(() => contentsMark(heldBy({ rows: rows.map((r) => ({ ...r, service: null })), products }))); // what the person saw first; the action's answer moves it on, a refreshed page does not
  const patch = (k: number, p: Partial<(typeof list)[number]>) => setList((x) => x.map((y) => (y.k === k ? { ...y, ...p } : y)));
  const id = useId();
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Isi paket" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="version" value={version} /><input type="hidden" name="seen" value={s.seen ?? opened} />
      <FormSection title="Layanan di paket ini" description="Isi berlaku untuk penjualan berikutnya. Setelah paket terjual, isinya terkunci." stacked
>
      <ol className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {list.map((r, i) => (
          // Compact: Sesi under the service, so the select gets the full width (long service names stay readable).
          <li key={r.k} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-3 py-4 first:pt-0 last:pb-0 min-[700px]:grid-cols-[minmax(0,1fr)_6rem_auto]">
            <label htmlFor={`${id}-s${r.k}`} className={`${field} max-[699px]:col-span-2`}><span className={FIELD_LABEL}>{`Layanan ${i + 1}`}</span>
              <FormCombobox id={`${id}-s${r.k}`} name={`svc:${i}`} value={r.service_item_id} onChange={(e) => patch(r.k, { service_item_id: e.target.value })} searchPlaceholder="Cari layanan…"><option value="" disabled>Pilih layanan</option>{services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FormCombobox>
            </label>
            <label htmlFor={`${id}-c${r.k}`} className={field}><span className={FIELD_LABEL}>Sesi</span><FormInput id={`${id}-c${r.k}`} lock="digits" maxLength={2} name={`cnt:${i}`} value={r.count} onChange={(e) => patch(r.k, { count: e.target.value })} placeholder="1" /></label>
            {list.length > 1 && <Button type="button" variant="ghost" size="icon" className="text-destructive" aria-label={`Hapus baris ${i + 1}`} onClick={() => setList((x) => x.filter((y) => y.k !== r.k))}><Trash2 aria-hidden="true" /></Button>}
          </li>
        ))}
      </ol>
      {list.length < 20 && <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setList((x) => [...x, { service_item_id: "", count: "1", k: Date.now() }])}><Plus aria-hidden="true" /> Tambah Layanan</Button>}
      </FormSection>
      <FormSection title="Produk di paket ini (opsional)" stacked
        description="Kosmetik yang dibawa pulang pasien. Harga paket dibagi ke layanan dan produk menurut harga normalnya, dan stok berkurang saat produk diserahkan. Obat tidak bisa masuk paket. Paket berisi produk tidak memakai diskon atau kode promo lagi."
        foot={<FormFoot><SubmitButton aria-disabled={pending}>Simpan Isi Paket</SubmitButton></FormFoot>}>
      {goods.length > 0 && <ol className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {goods.map((r, i) => (
          <li key={r.k} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-3 py-4 first:pt-0 last:pb-0 min-[700px]:grid-cols-[minmax(0,1fr)_6rem_auto]">
            <label htmlFor={`${id}-g${r.k}`} className={`${field} max-[699px]:col-span-2`}><span className={FIELD_LABEL}>{`Produk ${i + 1}`}</span>
              <FormCombobox id={`${id}-g${r.k}`} name={`prd:${i}`} value={r.item} onChange={(e) => put(r.k, { item: e.target.value })} searchPlaceholder="Cari produk…"><option value="" disabled>Pilih produk</option>{choices.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FormCombobox>
            </label>
            <label htmlFor={`${id}-q${r.k}`} className={field}><span className={FIELD_LABEL}>Jumlah</span><FormInput id={`${id}-q${r.k}`} lock="digits" maxLength={2} name={`pcs:${i}`} value={r.n} onChange={(e) => put(r.k, { n: e.target.value })} placeholder="1" /></label>
            <Button type="button" variant="ghost" size="icon" className="text-destructive" aria-label={`Hapus produk ${i + 1}`} onClick={() => setGoods((x) => x.filter((y) => y.k !== r.k))}><Trash2 aria-hidden="true" /></Button>
          </li>
        ))}
      </ol>}
      {choices.length === 0 ? <p className={hint}>Belum ada kosmetik yang punya data stok.</p>
        : goods.length < 10 && <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setGoods((x) => [...x, { item: "", n: "1", k: Date.now() }])}><Plus aria-hidden="true" /> Tambah Produk</Button>}
      <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}

// ── Penerima Manfaat (T-082, PR-93): add with a reason (patient found by the Kasir patient search), remove with a reason. ──
export function AddBeneficiaryForm({ ctx, pkg }: { ctx: RenderedContext; pkg: string }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(addBeneficiaryAction, {});
  const kept = useKept(s);
  const [fs, find, finding] = useActionState<FindState, FormData>(findPatientAction, {});
  const { open, toggle, form, button } = useOpener();
  const [picked, setPicked] = useState<{ id: string; name: string; mrn: string } | null>(null);
  const id = useId();
  if (!open) return <Button ref={button} type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => toggle(true)}><Plus aria-hidden="true" /> Tambah Penerima Manfaat</Button>;
  return (
    <div ref={form} className="grid min-w-0 gap-3 border-t border-border pt-3">
      {!picked ? (
        <form action={find} key={`q${fs.n ?? 0}`} role="search" aria-label="Cari pasien penerima manfaat" className="grid min-w-0 gap-1">
          <ContextFields ctx={ctx} />
          <label htmlFor={`${id}-q`} className={FIELD_LABEL}>Cari pasien</label>
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            <SearchInput id={`${id}-q`} name="q" defaultValue={fs.q ?? ""} placeholder="Nama atau No. RM" wrapperClassName="flex-[1_1_14rem]" />
            <Button type="submit" variant="outline" aria-disabled={finding}>Cari</Button>
          </div>
          <RefusalAlert state={fs} />
          {fs.hits && (fs.hits.length === 0 ? <p role="status" className={hint}>Tidak ada pasien yang cocok.</p> : (
            <ul aria-label="Pasien yang cocok" className="m-0 grid min-w-0 list-none gap-1 p-0">
              {fs.hits.map((h) => (
                <li key={h.id}>
                  <Button type="button" variant="outline" className="w-full justify-start py-1.5 text-left" onClick={() => setPicked({ id: h.id, name: h.name ?? "Pasien", mrn: h.mrn })}>
                    <PersonCell name={h.name ?? "Pasien"} detail={h.mrn} />
                  </Button>
                </li>
              ))}
            </ul>
          ))}
          {fs.more && <p className={hint}>{MORE_PATIENTS}</p>}
        </form>
      ) : (
        <form action={act} key={`b${s.n ?? 0}`} aria-label="Tambah penerima manfaat" className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="package" value={pkg} /><input type="hidden" name="patient" value={picked.id} />
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><PersonCell name={picked.name} detail={picked.mrn} />
            <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(null)}>Ganti</Button></div>
          <label htmlFor={`${id}-r`} className={field}><span className={FIELD_LABEL}>Alasan</span>
            <textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required {...kept("reason")} placeholder="Contoh: anak pemilik paket" className={`${input} py-2`} />
          </label>
          <p className={hint}>Penerima dapat memesan sesi paket ini di kunjungannya sendiri. Refund dan sisa nilai tetap milik pemilik paket.</p>
          <FormNotice answer={s} />
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="submit" variant="outline" aria-disabled={pending}>Tambah Penerima</Button>
            <Button type="button" variant="outline" onClick={() => { toggle(false); setPicked(null); }}>Batal</Button>
          </div>
        </form>
      )}
    </div>
  );
}
export function RemoveBeneficiaryForm({ ctx, beneficiary, name }: { ctx: RenderedContext; beneficiary: string; name: string }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(removeBeneficiaryAction, {});
  const kept = useKept(s);
  const { open, toggle, form, button } = useOpener();
  const id = useId();
  if (!open && !s.error && !pending) return <Button ref={button} type="button" variant="outline" size="sm" className="text-destructive" aria-label={`Hapus penerima ${name}`} onClick={() => toggle(true)}>Hapus</Button>;
  return (
    <form ref={form} action={act} key={`x${s.n ?? 0}`} aria-label={`Hapus penerima ${name}`} className="grid w-full min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="beneficiary" value={beneficiary} />
      <label htmlFor={`${id}-r`} className={field}><span className={FIELD_LABEL}>Alasan menghapus</span>
        <textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required {...kept("reason")} placeholder="Tulis alasan" className={`${input} py-2`} />
      </label>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="destructive" aria-disabled={pending}>Hapus Penerima</Button>
        <Button type="button" variant="ghost" onClick={() => toggle(false)}>Kembali</Button>
      </div>
    </form>
  );
}

// ── Jadwal Pengingat (T-083, PR-96, BILL-9): the active schedule and a form to set (replace) it. Reminder only: never opens a
// session, never creates a debt. Shared by Paket & Saldo (package) and Piutang (receivable).
const SCHEDULE_CANCEL: Record<string, string> = { replaced: "diganti", target_closed: "target ditutup", paid: "sudah lunas", manual: "dibatalkan" };
// prominent: Simpan Jadwal is the one prominent action on Piutang; on Paket & Saldo it sits beside another (secondary there).
export function ScheduleBlock({ ctx, target, data, prominent = true }: { ctx: RenderedContext; target: { packageId: string } | { receivableId: string }; data: InstalmentSchedules; prominent?: boolean }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(scheduleAction, {});
  const kept = useKept(s);
  const { open, toggle, form, button } = useOpener();
  const [rows, setRows] = useState(() => [{ k: 0 }]);
  const id = useId();
  const active = data.schedules.find((x) => x.state === "active") ?? null;
  return (
    <div className="grid min-w-0 gap-2">
      <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {"packageId" in target ? "Hanya pengingat, bukan utang. Sesi terbuka setelah pasien membayar." : "Pengingat saja. Jumlah piutang tidak berubah."}
      </p>
      {active ? (
        <ol aria-label="Jadwal pengingat" className="m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm">
          {active.rows.map((r) => (
            <li key={r.seq} className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 py-2">
              <span className="min-w-0">{day(`${r.due_on}T12:00:00+07:00`)}</span>
              <span className="flex items-baseline gap-2">
                <span className="font-medium tabular-nums">{rp(r.amount)}</span>
                <span className={hint}>{r.covered ? "terpenuhi" : r.overdue ? "lewat tanggal" : "menunggu"}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : <p className="m-0 text-sm text-muted-foreground">Belum ada jadwal pengingat.</p>}
      {active && data.can_set && <CancelScheduleForm ctx={ctx} schedule={active.id} />}
      {!active && data.schedules[0]?.cancel_reason && <p className={hint}>{`Jadwal terakhir ${SCHEDULE_CANCEL[data.schedules[0].cancel_reason] ?? "berakhir"}.`}</p>}
      {/* a save running or an error showing keeps the form and its key: Batal then leaves it mounted (HYG-AUDIT-96) */}
      {data.can_set && data.open > 0 && (!open && !pending && !s.error ? (
        <Button ref={button} type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => toggle(true)}><CalendarPlus aria-hidden="true" /> {active ? "Ganti Jadwal" : "Buat Jadwal Pengingat"}</Button>
      ) : (
        <form ref={form} action={act} key={`s${s.n ?? 0}`} aria-label="Jadwal pengingat" className="grid min-w-0 gap-4 border-t border-border pt-4">
          <ContextFields ctx={ctx} /><Key />
          {"packageId" in target ? <input type="hidden" name="package" value={target.packageId} /> : <input type="hidden" name="receivable" value={target.receivableId} />}
          <p className={`${hint} tabular-nums`}>{`Sisa yang belum dibayar ${rp(data.open)}. Jumlah semua baris paling banyak sebesar itu.`}</p>
          {rows.map((r, i) => (
            <div key={r.k} className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] items-start gap-3">
              <label htmlFor={`${id}-d${r.k}`} className={field}><span className={FIELD_LABEL}>{`Tanggal ${i + 1}`}</span>
                <FormDatePicker id={`${id}-d${r.k}`} name={`due:${i}`} {...kept(`due:${r.k}`)} min={data.today} required />
              </label>
              <Field label={`Jumlah ${i + 1}`}>
                {(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name={`amt:${i}`} {...kept(`amt:${r.k}`)} required placeholder="Contoh: Rp500.000" className="tabular-nums" />}
              </Field>
            </div>
          ))}
          <div className="flex min-w-0 flex-wrap gap-2">
            {rows.length < 24 && <Button type="button" variant="outline" size="sm" onClick={() => setRows((x) => [...x, { k: Date.now() }])}><Plus aria-hidden="true" /> Tambah Baris</Button>}
            {rows.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => setRows((x) => x.slice(0, -1))}>Hapus Baris Terakhir</Button>}
          </div>
          <FormNotice answer={s} />
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="submit" variant={prominent ? "default" : "outline"} aria-disabled={pending}>Simpan Jadwal</Button>
            <Button type="button" variant="outline" onClick={() => toggle(false)}>Batal</Button>
          </div>
        </form>
      ))}
    </div>
  );
}

// ── Tukar Sesi (HYG-AUDIT-22; 19 §2.7, BILL-11): ask a doctor to swap one session to another service at this branch's price. The price
// effect is said before sending: dearer → the patient pays the difference in Kasir; cheaper → the difference moves to the balance.
export function SubstitutionForm({ ctx, session, label, value, current, services }: {
  ctx: RenderedContext; session: string; label: string; value: number; current: string; services: { id: string; name: string; price: number }[];
}) {
  const [s, act, pending] = useActionState<PaketState, FormData>(substitutionAction, {});
  const kept = useKept(s);
  const options = services.filter((x) => x.id !== current);
  const { open, toggle, form, button } = useOpener();
  const [pick, setPick] = useState(options[0]?.id ?? "");
  const id = useId();
  if (options.length === 0) return null;
  if (!open && !s.error && !s.ok && !pending) return <Button ref={button} type="button" variant="outline" size="sm" aria-label={`Tukar sesi ${label}`} onClick={() => toggle(true)}>Tukar Sesi</Button>;
  if (s.ok) return <FormNotice answer={s} />;
  const price = options.find((x) => x.id === pick)?.price ?? 0;
  const diff = price - value;
  return (
    <form ref={form} action={act} key={`u${s.n ?? 0}`} aria-label={`Tukar sesi ${label}`} className="grid w-full min-w-0 gap-3 border-t border-border pt-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="session" value={session} />
      <label htmlFor={`${id}-s`} className={field}><span className={FIELD_LABEL}>Layanan pengganti</span>
        <FormCombobox id={`${id}-s`} name="service" value={pick} onChange={(e) => setPick(e.target.value)} searchPlaceholder="Cari layanan…">
          {options.map((x) => <option key={x.id} value={x.id}>{`${x.name} · ${rp(x.price)}`}</option>)}
        </FormCombobox>
      </label>
      <p className={`${hint} tabular-nums`}>{diff > 0 ? `Lebih mahal: pasien membayar selisih ${rp(diff)} di Kasir setelah dokter setuju, sebelum tindakan dimulai.`
        : diff < 0 ? `Lebih murah: selisih ${rp(-diff)} masuk saldo pasien setelah dokter setuju.` : "Nilai sama: tidak ada selisih."}</p>
      <label htmlFor={`${id}-r`} className={field}><span className={FIELD_LABEL}>Alasan</span>
        <textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required {...kept("reason")} placeholder="Contoh: kulit pasien lebih sensitif" className={`${input} py-2`} />
      </label>
      <p className={hint}>Dokter atau kepala fasilitas cabang ini memutuskan di Permintaan.</p>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="outline" aria-disabled={pending}>Ajukan Tukar Sesi</Button>
        <Button type="button" variant="outline" onClick={() => toggle(false)}>Batal</Button>
      </div>
    </form>
  );
}

// Tagih Selisih: an approved dearer swap becomes its own tagihan of the difference (paid like any tagihan before the treatment starts).
export function SubstitutionBillForm({ ctx, substitution, patient, service, branch, amount }: {
  ctx: RenderedContext; substitution: string; patient: string; service: string; branch: string | null; amount: number;
}) {
  const [s, act, pending] = useActionState<PaketState, FormData>(substitutionBillAction, {});
  if (s.invoice) return (
    <span className="grid min-w-0 gap-1"><FormNotice answer={s} />
      <Link href={`/kasir/${s.invoice}`} className="inline-flex min-h-[44px] items-center self-start text-sm font-medium text-primary no-underline hover:underline">Bayar Selisih</Link></span>
  );
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label="Tagih selisih tukar sesi" className="grid min-w-0 content-start gap-1">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="substitution" value={substitution} />
      <input type="hidden" name="patient" value={patient} /><input type="hidden" name="service" value={service} />
      {branch && <input type="hidden" name="branch" value={branch} />}
      <FormNotice answer={s} />
      <Button type="submit" variant="outline" aria-disabled={pending} className="justify-self-start tabular-nums">{`Tagih Selisih ${rp(amount)}`}</Button>
    </form>
  );
}

// ── HYG-AUDIT-39 W7 ──────────────────────────────────────────────────────────────────────────────────────────────────
// Batalkan Jadwal (PR-96): two steps beside the active schedule; reminders stop, payments and the debt stay.
function CancelScheduleForm({ ctx, schedule }: { ctx: RenderedContext; schedule: string }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(cancelScheduleAction, {});
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <form action={act} key={`j${s.n ?? 0}`} aria-label="Batalkan jadwal pengingat" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="schedule" value={schedule} />
      <FormNotice answer={s} />
      <ConfirmSubmit label="Batalkan Jadwal" variant="outline" pending={pending}
        ask="Batalkan jadwal pengingat ini? Pengingat berhenti. Pembayaran dan sisa tagihan tidak berubah." />
    </form>
  );
}
// Tindakan terhenti → Saldo (BILL-14, BILL-25): one interrupted treatment's paid value to the patient's balance, once, after a confirm.
export function InterruptedForm({ ctx, execution, service }: { ctx: RenderedContext; execution: string; service: string }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(interruptedAction, {});
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <form action={act} key={`i${s.n ?? 0}`} aria-label={`Pindahkan ${service} ke saldo`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="execution" value={execution} />
      <FormNotice answer={s} />
      <ConfirmSubmit label="Pindahkan ke Saldo" variant="outline" pending={pending}
        ask={`Pindahkan nilai ${service} yang sudah dibayar ke saldo pasien? Hanya sekali dan tidak dapat dibatalkan.`} />
    </form>
  );
}
