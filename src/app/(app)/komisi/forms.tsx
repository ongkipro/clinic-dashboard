"use client";
// Komisi forms (UX-16; T-087). Every write form posts its rendered context (HYG-009 B2-1) and, where the command is keyed, a fresh
// idempotency key (remounted after every answer: n). The database decides authority and money (DEC-099).
import { cn } from "cn";
import { Calculator, Plus } from "lucide-react";
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormColumns, FormFoot, FormSection } from "../../../components/templates/form-page";
import { Button, buttonVariants } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import type { ContributionType, RuleCautions } from "../../../modules/commission/commission";
import { FIRST_KIND, FIXED_ONLY, type Kind, kindHelp, rolePays } from "../../../modules/commission/kinds";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  createRuleAction, decideVersionAction, type KomisiState, markPaidAction, newVersionAction, openBatchAction, simulateAction, submitBatchAction,
} from "./actions";
import { CautionList } from "./caution-list";
import { day, ROLE, rp, TYPE } from "./labels";
import { CATEGORY_LABEL } from "../../../modules/catalog/service/labels";
import { CATEGORIES } from "../../../modules/catalog/service/floor";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_LABEL } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormMonthPicker } from "../../../components/ui/form-month";
import { FormInput } from "../../../components/ui/form-input";
import { ConfirmSubmit } from "../kasir/confirm";
import { FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Key } from "../../../components/ui/form-key";
import { FormSheet, SheetButtons } from "./form-sheet";

const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";
type Opt = { id: string; name: string };

const PAGE_FORM = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4";

// ── Rekap Komisi & Batch ──
export function OpenBatchForm({ ctx, period, max }: { ctx: RenderedContext; period: string; max: string }) {
  const [s, act] = useActionState<KomisiState, FormData>(openBatchAction, {});
  // "Buat Batch": the command creates the month's batch (openBatch → a new batch id); "Buka" elsewhere means "open/view".
  return (
    <FormSheet label="Buat Batch" note="Batch berisi komisi satu bulan sampai tanggal tutupnya. Batch yang sudah ada untuk bulan itu dibuka kembali." icon={<Plus aria-hidden="true" />} prominent answer={s}>{(key) => (
      <form action={act} key={`o${s.n ?? 0}`} aria-label="Buat batch komisi" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <Field label="Bulan" help="Tanggal tutup diatur di Pengaturan › Komisi.">{(c) => (
          <FormMonthPicker {...c} name="period" defaultValue={s.values?.period ?? period} max={max} required  />
        )}</Field>
        <FormNotice answer={s} />
        <SheetButtons save="Buat Batch" />
      </form>
    )}</FormSheet>
  );
}
// seen: the amounts this page shows; the submit is refused when they changed. payOn: the days that may be picked, or null when nothing is paid out (0278).
export function SubmitBatchForm({ ctx, batch, seen, payOn }: { ctx: RenderedContext; batch: string; seen: string; payOn: { first: string; last: string; suggested: string; late: boolean } | null }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(submitBatchAction, {});
  return (
    <form action={act} key={`s${s.n ?? 0}`} aria-label="Ajukan batch" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="batch" value={batch} /><input type="hidden" name="seen" value={seen} />
      {payOn && (
        <div className="min-w-0 max-w-xs">
          <Field label="Tanggal bayar" help={payOn.late ? `Batas satu bulan sudah lewat. Pilih secepatnya, paling lambat ${day(payOn.last)}.` : `Paling lambat ${day(payOn.last)}, satu bulan setelah bulan komisi ditutup.`}>{(c) => (
            <FormDatePicker {...c} name="pay_on" defaultValue={s.values?.pay_on ?? payOn.suggested} min={payOn.first} max={payOn.last} />
          )}</Field>
        </div>
      )}
      <FormNotice answer={s} />
      <FormFoot note="Setelah diajukan, isi batch dan tanggal bayar dikunci dan Owner menyetujuinya di Persetujuan. Penyesuaian yang datang kemudian masuk batch berikutnya.">
        <SubmitButton aria-disabled={pending} pendingLabel="Mengajukan…">Ajukan Persetujuan</SubmitButton>
      </FormFoot>
    </form>
  );
}
export function MarkPaidForm({ ctx, batch, total }: { ctx: RenderedContext; batch: string; total: number }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(markPaidAction, {});
  const id = useId();
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Tandai dibayar" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="batch" value={batch} />
      <div className="grid min-w-0 max-w-xs content-start gap-2">
        <span id={`${id}-m`} className={FIELD_LABEL}>Cara bayar</span>
        <FormSegmented
          name="method"
          defaultValue={s.values?.method ?? "transfer"}
          aria-labelledby={`${id}-m`}
          options={[
            { value: "transfer", label: "Transfer" },
            { value: "cash", label: "Tunai dari Kas Kecil" },
          ]}
        />
      </div>
      <FormNotice answer={s} />
      <ConfirmSubmit label={`Tandai Dibayar ${rp(total)}`} variant="default" pending={pending}
        ask={(f) => `Tandai batch ini dibayar ${rp(total)} lewat ${f.get("method") === "cash" ? "tunai dari kas kecil" : "transfer"}? Status dibayar tidak dapat dibatalkan.`} />
    </form>
  );
}
// ── Aturan Komisi ──
// Percent or amount, both pay for every type (0255). first: the form of the value in force, else the usual one of the type.
// rows: as the rows of a FormSection (the form page); without it, stacked for the sheet. children: warnings about what is chosen.
function ValueFields({ v, type, first, rows = false, children }: { v: Record<string, string>; type: string; first?: Kind; rows?: boolean; children?: (kind: Kind) => React.ReactNode }) {
  const [picked, setPicked] = useState<Kind | null>(v.kind === "percent" || v.kind === "fixed" ? v.kind : first ?? null);
  const kind = FIXED_ONLY(type) ? "fixed" : picked ?? FIRST_KIND[type as ContributionType] ?? "percent";
  const fields = (
    <>
      <Field label="Bentuk nilai" help={kindHelp(type, kind)}>{(c) => (
        <FormSegmented {...c} name="kind" value={kind} onValueChange={(x) => setPicked(x as Kind)} options={FIXED_ONLY(type) ? [{ value: "fixed", label: "Nominal" }] : [{ value: "percent", label: "Persen" }, { value: "fixed", label: "Nominal" }]} />
      )}</Field>
      {kind === "percent"
        ? <Field key="percent" label="Persen">{(c) => <FormInput {...c} lock="decimal" name="percent" defaultValue={v.percent ?? ""} placeholder="Contoh: 5" required />}</Field>
        : <Field key="fixed" label="Nominal (Rp)">{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="amount" defaultValue={v.amount ?? ""} placeholder="Contoh: 50.000" required className="tabular-nums" />}</Field>}
      <Field label="Berlaku mulai (opsional)" help="Kosong: sejak diberlakukan. Penjualan sebelumnya tetap memakai nilai lama.">{(c) => (
        <FormDatePicker {...c} name="effective_from" defaultValue={v.effective_from ?? ""} min={new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })} />
      )}</Field>
    </>
  );
  return <>{rows ? fields : <div className={grid2}>{fields}</div>}{children?.(kind)}</>;
}
// The purpose of /komisi/aturan/baru, so it is always open; a saved draft goes back to the list, which says so. side: the rules in force.
export function CreateRuleForm({ ctx, staff, items, lists, side }: { ctx: RenderedContext; staff: Opt[]; items: Opt[]; lists: RuleCautions; side: React.ReactNode }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(createRuleAction, {});
  const v = s.values ?? {};
  // A rule scopes one item or one category (never both: the SQL check); choosing an item disables the category.
  const [item, setItem] = useState(v.item ?? "");
  const [type, setType] = useState(v.contribution_type ?? "closing_bc");
  const [role, setRole] = useState(v.role ?? "");
  const [who, setWho] = useState(v.staff ?? "");
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Siapkan aturan komisi" className={PAGE_FORM}>
      <ContextFields ctx={ctx} /><Key />
      <FormColumns side={side}>
      <FormSection title="Aturan" description="Nama untuk daftar aturan dan untuk apa komisinya.">
        <Field label="Nama aturan">{(c) => <FormInput {...c} name="name" maxLength={80} defaultValue={v.name ?? ""} placeholder="Contoh: Komisi BC Closing 5%" required />}</Field>
        <Field label="Jenis kontribusi">{(c) => (
          <FormSelect {...c} name="contribution_type" value={type} onChange={(e) => { setType(e.target.value); if (!rolePays(e.target.value, role)) setRole(""); }}>
            {Object.entries(TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        )}</Field>
      </FormSection>
      <FormSection title="Berlaku untuk" description="Biarkan seperti ini bila aturan berlaku untuk semua staf dan semua item.">
        <Field label="Untuk peran (opsional)">{(c) => (
          <FormSelect {...c} name="role" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">Semua peran</option>
            {Object.entries(ROLE).filter(([k]) => rolePays(type, k)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Khusus staf (opsional)" help="Aturan khusus staf menggantikan aturan peran.">{(c) => (
          <FormCombobox {...c} name="staff" value={who} onChange={(e) => setWho(e.target.value)} searchPlaceholder="Cari staf…">
            <option value="">Tidak</option>
            {staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormCombobox>
        )}</Field>
        <Field label="Khusus item (opsional)">{(c) => (
          <FormCombobox {...c} name="item" value={item} onChange={(e) => setItem(e.target.value)} searchPlaceholder="Cari item…">
            <option value="">Semua item</option>
            {items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormCombobox>
        )}</Field>
        <Field label="Khusus kategori (opsional)" help={item ? "Aturan item lebih kuat dari aturan kategori; kosongkan item untuk memilih kategori." : "Aturan item lebih kuat dari aturan kategori."}>{(fc) => (
          <FormSelect {...fc} name="category" defaultValue={v.category ?? ""} disabled={!!item}>
            <option value="">Semua kategori</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c] ?? c}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Prioritas (opsional)" help="−100 sampai 100; makin besar makin didahulukan.">{(c) => (
          <FormInput {...c} lock="signedDigits" name="priority" maxLength={4} defaultValue={v.priority ?? ""} placeholder="Contoh: 10" />
        )}</Field>
      </FormSection>
      <FormSection title="Nilai komisi" description="Berapa yang didapat staf dan sejak kapan.">
        <ValueFields v={v} type={type} rows>{(kind) => <CautionList rule={{ type, kind, role, staffId: who, itemId: item }} lists={lists} />}</ValueFields>
      </FormSection>
      </FormColumns>
      <FormNotice answer={s} />
      <FormFoot note="Draf belum mengubah perhitungan komisi.">
        <Link href="/komisi/aturan" className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>Batal</Link>
        <SubmitButton aria-disabled={pending}>Simpan Draf</SubmitButton>
      </FormFoot>
    </form>
  );
}
export function NewVersionForm({ ctx, rule, name, type, first }: { ctx: RenderedContext; rule: string; name: string; type: string; first?: Kind }) {
  const [s, act] = useActionState<KomisiState, FormData>(newVersionAction, {});
  return (
    <FormSheet label={`Ubah Nilai · ${name}`} button="Ubah Nilai" buttonLabel={`Ubah nilai ${name}`} answer={s}
      note="Nilai baru disimpan sebagai draf dan berlaku setelah Owner memberlakukannya.">{(key) => (
      <form action={act} key={`v${s.n ?? 0}`} aria-label={`Ubah nilai ${name}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="rule" value={rule} />
        <ValueFields v={s.values ?? {}} type={type} first={first} />
        <FormNotice answer={s} />
        <SheetButtons save="Simpan Draf" />
      </form>
    )}</FormSheet>
  );
}
export function DecideVersionForm({ ctx, version, label }: { ctx: RenderedContext; version: string; label: string }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(decideVersionAction, {});
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label={`Putuskan draf ${label}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="version" value={version} />
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" name="action" value="activate" variant="outline" aria-disabled={pending}>Berlakukan</Button>
        <Button type="submit" name="action" value="cancel" variant="outline" aria-disabled={pending}>Batalkan Draf</Button>
      </div>
    </form>
  );
}
// Akhiri Aturan (owner): a value in force stops now, a scheduled one never starts. What was earned keeps its value.
export function EndRuleForm({ ctx, version, name, scheduled }: { ctx: RenderedContext; version: string; name: string; scheduled: string | null }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(decideVersionAction, {});
  return (
    <form action={act} key={`e${s.n ?? 0}`} aria-label={`Akhiri ${name}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="version" value={version} /><input type="hidden" name="action" value="end" />
      <FormNotice answer={s} />
      <ConfirmSubmit label={scheduled ? "Batalkan Jadwal" : "Akhiri Aturan"} variant="outline" pending={pending} ariaLabel={`${scheduled ? "Batalkan Jadwal" : "Akhiri Aturan"} ${name}`}
        ask={scheduled ? `Batalkan nilai yang dijadwalkan mulai ${scheduled}? Nilai sebelumnya, bila ada, tetap berhenti pada tanggal itu. Buat nilai baru lewat Ubah Nilai bila aturan ini harus lanjut.`
          : `Akhiri aturan ${name} sekarang? Penjualan sesudah ini tidak mendapat komisi dari aturan ini. Komisi yang sudah tercatat tidak berubah.`} />
    </form>
  );
}
export function SimulatorForm({ ctx, items, staff }: { ctx: RenderedContext; items: Opt[]; staff: Opt[] }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(simulateAction, {});
  const v = s.values ?? {};
  const pick = (k: string, label: string) => (
    <Field label={label}>{(c) => (
      <FormCombobox {...c} name={k} defaultValue={v[k] ?? ""} searchPlaceholder="Cari staf…">
        <option value="">Tidak ada</option>
        {staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </FormCombobox>
    )}</Field>
  );
  return (
    <form action={act} key={`m${s.n ?? 0}`} aria-label="Simulasi komisi" className={PAGE_FORM}>
      <ContextFields ctx={ctx} />
      <FormColumns side={
        <FormSection stacked title="Hasil" description="Harga tanpa PPN, dibayar lunas. Pelaksana dan asisten dihitung untuk satu tindakan.">
          {s.sim ? (
            <div role="status" className="grid min-w-0 content-start gap-3 text-sm">
              <p className="m-0 tabular-nums text-muted-foreground">{`Dasar tanpa PPN ${rp(s.sim.basis)}`}</p>
              {s.sim.over && <p className="m-0 font-medium text-warning">Semua komisi bersama-sama melebihi harga item. Yang dibayar dibatasi sampai harga itu.</p>}
              {s.sim.contributions.length === 0
                ? <p className={hint}>Pilih minimal satu orang yang terlibat.</p>
                : <ul className="m-0 grid min-w-0 list-none divide-y divide-border border-t border-border p-0">
                    {s.sim.contributions.map((c) => (
                      <li key={c.type} className="py-3 font-medium tabular-nums [overflow-wrap:anywhere]">
                        {`${TYPE[c.type]}: ${c.rule_version_id ? rp(c.amount) : "tidak ada aturan yang berlaku"}`}
                      </li>
                    ))}
                  </ul>}
            </div>
          ) : <p className={`${hint} text-sm`}>Isi penjualan dan siapa yang terlibat, lalu tekan Hitung.</p>}
        </FormSection>
      }>
        <FormSection title="Penjualan" stacked>
          <Field label="Item">{(c) => (
            <FormCombobox {...c} name="item" defaultValue={v.item ?? items[0]?.id ?? ""} required searchPlaceholder="Cari item…">
              {items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Harga per unit (Rp)">{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="price" defaultValue={v.price ?? ""} placeholder="Contoh: 500.000" required className="tabular-nums" />}</Field>
          <Field label="Jumlah unit">{(c) => <FormInput {...c} lock="digits" name="quantity" maxLength={5} defaultValue={v.quantity ?? "1"} placeholder="1" className="tabular-nums" />}</Field>
          <Field label="Tanggal penjualan (opsional)">{(c) => <FormDatePicker {...c} name="at" defaultValue={v.at ?? ""}  />}</Field>
        </FormSection>
        <FormSection title="Siapa yang terlibat" stacked>
          {pick("closing", "BC Closing")}
          {pick("guiding", "BC Pembimbing")}
          {pick("registrar", "Pendaftar pasien baru")}
          {pick("performer", "Pelaksana")}
          {pick("assistant", "Asisten")}
        </FormSection>
        <FormNotice answer={s} />
        <FormFoot>
          <SubmitButton aria-disabled={pending} pendingLabel="Menghitung…"><Calculator aria-hidden="true" />Hitung</SubmitButton>
        </FormFoot>
      </FormColumns>
    </form>
  );
}
