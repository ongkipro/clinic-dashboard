"use client";
// Komisi forms (UX-16; T-087). Every write form posts its rendered context (HYG-009 B2-1) and, where the command is keyed, a fresh
// idempotency key (remounted after every answer: n). The database decides authority and money (DEC-099).
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  createRuleAction, decideReceivableAction, decideVersionAction, type KomisiState, markPaidAction, newVersionAction, openBatchAction, simulateAction, submitBatchAction,
} from "./actions";
import { ROLE, rp, TYPE } from "./labels";
import { CATEGORY_LABEL } from "../../../modules/catalog/service/labels";
import { CATEGORIES } from "../../../modules/catalog/service/floor";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormDatePicker, FormMonthPicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import { ConfirmSubmit } from "../kasir/confirm";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";
type Opt = { id: string; name: string };

function Notice({ s }: { s: KomisiState }) {
  return (
    <>
      <RefusalAlert state={s} />
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success [overflow-wrap:anywhere]">{s.ok}</p>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
// `keep`: a save is running or an error shows, so Tutup leaves the form mounted (HYG-AUDIT-96, as Catat Biaya in HYG-AUDIT-95): reopening
// would draw a fresh idempotency key, and after an unknown outcome a second press could post again.
function Sheet({ label, button, buttonLabel, prominent, open: initial, keep, children }: {
  label: string; button?: string; buttonLabel?: string; prominent?: boolean; open?: boolean; keep?: boolean; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(!!initial);
  // button: a shorter visible text than the sheet title (the full name stays in the accessible name, buttonLabel).
  if (!open && !keep) return <Button type="button" variant={prominent ? "default" : "secondary"} aria-label={buttonLabel} onClick={() => setOpen(true)} className="justify-self-start">{button ?? label}</Button>;
  return (
    <section aria-label={label} className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 min-w-0 text-base font-semibold text-foreground [overflow-wrap:anywhere]">{label}</h2>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Tutup</Button>
      </div>
      {children}
    </section>
  );
}
function F({ id, label, children, help }: { id: string; label: string; children: React.ReactNode; help?: string }) {
  return (
    <div className="grid min-w-0 content-start gap-1">
      <label htmlFor={id}>{label}</label>
      {children}
      {help && <p id={`${id}-h`} className={hint}>{help}</p>}
    </div>
  );
}

// ── Rekap Komisi & Batch ──
export function OpenBatchForm({ ctx, period, max }: { ctx: RenderedContext; period: string; max: string }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(openBatchAction, {});
  const id = useId();
  // "Buat Batch": the command creates the month's batch (openBatch → a new batch id); "Buka" elsewhere means "open/view".
  return (
    <Sheet label="Buat Batch" prominent open={!!s.error} keep={pending || !!s.error}>
      <form action={act} key={`o${s.n ?? 0}`} aria-label="Buat batch komisi" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key />
        <F id={`${id}-p`} label="Bulan" help="Batch berisi komisi sampai tanggal tutup bulan itu (Pengaturan › Komisi). Batch yang sudah ada untuk bulan itu dibuka kembali.">
          <FormMonthPicker id={`${id}-p`} name="period" defaultValue={s.values?.period ?? period} max={max} required aria-describedby={`${id}-p-h`}  />
        </F>
        <Notice s={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Buat Batch</Button>
      </form>
    </Sheet>
  );
}
export function SubmitBatchForm({ ctx, batch }: { ctx: RenderedContext; batch: string }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(submitBatchAction, {});
  return (
    <form action={act} key={`s${s.n ?? 0}`} aria-label="Ajukan batch" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="batch" value={batch} />
      <p className={hint}>Setelah diajukan, isi batch dikunci dan Owner menyetujuinya di Persetujuan. Penyesuaian yang datang kemudian masuk batch berikutnya.</p>
      <Notice s={s} />
      <Button type="submit" aria-disabled={pending} className="justify-self-start">Ajukan Persetujuan</Button>
    </form>
  );
}
export function MarkPaidForm({ ctx, batch, total }: { ctx: RenderedContext; batch: string; total: number }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(markPaidAction, {});
  const id = useId();
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Tandai dibayar" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="batch" value={batch} />
      <div className="grid min-w-0 max-w-xs content-start gap-1">
        <span id={`${id}-m`}>Cara bayar</span>
        <FormSegmented
          name="method"
          defaultValue="transfer"
          aria-labelledby={`${id}-m`}
          options={[
            { value: "transfer", label: "Transfer" },
            { value: "cash", label: "Tunai" },
          ]}
        />
      </div>
      <Notice s={s} />
      <ConfirmSubmit label={`Tandai Dibayar ${rp(total)}`} variant="default" pending={pending}
        ask={(f) => `Tandai batch ini dibayar ${rp(total)} lewat ${f.get("method") === "cash" ? "tunai" : "transfer"}? Status dibayar tidak dapat dibatalkan.`} />
    </form>
  );
}
export function ReceivableForm({ ctx, id: rid, staff, amount }: { ctx: RenderedContext; id: string; staff: string; amount: number }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(decideReceivableAction, {});
  const id = useId();
  return (
    <form action={act} key={`r${s.n ?? 0}`} aria-label={`Putuskan piutang ${staff}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="receivable" value={rid} />
      <F id={`${id}-r`} label="Alasan"><textarea id={`${id}-r`} name="reason" rows={2} maxLength={500} defaultValue={s.values?.reason ?? ""} placeholder="Tulis alasan keputusan piutang" className={`${input} py-2`} /></F>
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" name="state" value="settled" aria-disabled={pending}>{`Tandai Lunas ${rp(amount)}`}</Button>
        <ConfirmSubmit label="Hapuskan" variant="secondary" name="state" value="waived" pending={pending}
          ask={`Hapuskan piutang ${staff} ${rp(amount)}? Piutang staf ini tidak ditagih lagi dan keputusan ini final.`} />
      </div>
    </form>
  );
}

// ── Aturan Komisi ──
function ValueFields({ v, id }: { v: Record<string, string>; id: string }) {
  // defaultChecked, not checked (HYG-AUDIT-96): React resets a form after every action, and a refusal now keeps it mounted;
  // React keeps defaultChecked in step with the state, so that reset restores the choice instead of the mount-time one.
  const [kind, setKind] = useState(v.kind ?? "percent");
  return (
    <>
      <fieldset className="grid min-w-0 gap-1 border-0 p-0">
        <legend className="mb-1">Bentuk nilai</legend>
        <div className="flex min-w-0 flex-wrap gap-4">
          <label className="flex min-h-[44px] items-center gap-2"><input type="radio" name="kind" value="percent" defaultChecked={kind === "percent"} onChange={() => setKind("percent")} />Persen dari dasar (tanpa PPN)</label>
          <label className="flex min-h-[44px] items-center gap-2"><input type="radio" name="kind" value="fixed" defaultChecked={kind === "fixed"} onChange={() => setKind("fixed")} />Nominal per tindakan</label>
        </div>
      </fieldset>
      <div className={grid2}>
        {kind === "percent"
          ? <F id={`${id}-pc`} label="Persen"><FormInput id={`${id}-pc`} lock="decimal" name="percent" defaultValue={v.percent ?? ""} placeholder="Contoh: 5" required /></F>
          : <F id={`${id}-am`} label="Nominal (Rp)"><FormInput id={`${id}-am`} lock="rupiah" name="amount" defaultValue={v.amount ?? ""} placeholder="Contoh: 50.000" required className="tabular-nums" /></F>}
        <F id={`${id}-ef`} label="Berlaku mulai (opsional)" help="Kosong: sejak diberlakukan. Penjualan sebelumnya tetap memakai versi lama.">
          <FormDatePicker id={`${id}-ef`} name="effective_from" defaultValue={v.effective_from ?? ""} aria-describedby={`${id}-ef-h`}  />
        </F>
      </div>
    </>
  );
}
export function CreateRuleForm({ ctx, staff, items, open }: { ctx: RenderedContext; staff: Opt[]; items: Opt[]; open?: boolean }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(createRuleAction, {});
  const v = s.values ?? {};
  const id = useId();
  // A rule scopes one item or one category (never both: the SQL check); choosing an item disables the category.
  const [item, setItem] = useState(v.item ?? "");
  return (
    <Sheet label="Siapkan Aturan" prominent open={open || !!s.error} keep={pending || !!s.error}>
      <form action={act} key={`c${s.n ?? 0}`} aria-label="Siapkan aturan komisi" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key />
        <div className={grid2}>
          <F id={`${id}-n`} label="Nama aturan"><FormInput id={`${id}-n`} name="name" maxLength={80} defaultValue={v.name ?? ""} placeholder="Contoh: Komisi BC Closing 5%" required /></F>
          <F id={`${id}-t`} label="Jenis kontribusi">
            <FormSelect id={`${id}-t`} name="contribution_type" defaultValue={v.contribution_type ?? "closing_bc"}>
              {Object.entries(TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          </F>
          <F id={`${id}-r`} label="Untuk peran (opsional)">
            <FormSelect id={`${id}-r`} name="role" defaultValue={v.role ?? ""}>
              <option value="">Semua peran</option>
              {Object.entries(ROLE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          </F>
          <F id={`${id}-s`} label="Khusus staf (opsional)" help="Aturan khusus staf menggantikan aturan peran.">
            <FormCombobox id={`${id}-s`} name="staff" defaultValue={v.staff ?? ""} aria-describedby={`${id}-s-h`} searchPlaceholder="Cari staf…">
              <option value="">Tidak</option>
              {staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          </F>
          <F id={`${id}-i`} label="Khusus item (opsional)">
            <FormCombobox id={`${id}-i`} name="item" value={item} onChange={(e) => setItem(e.target.value)} searchPlaceholder="Cari item…">
              <option value="">Semua item</option>
              {items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          </F>
          <F id={`${id}-k`} label="Khusus kategori (opsional)" help={item ? "Aturan item lebih kuat dari aturan kategori; kosongkan item untuk memilih kategori." : "Aturan item lebih kuat dari aturan kategori."}>
            <FormSelect id={`${id}-k`} name="category" defaultValue={v.category ?? ""} disabled={!!item} aria-describedby={`${id}-k-h`}>
              <option value="">Semua kategori</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c] ?? c}</option>)}
            </FormSelect>
          </F>
          <F id={`${id}-p`} label="Prioritas (opsional)" help="−100 sampai 100; makin besar makin didahulukan.">
            <FormInput id={`${id}-p`} lock="signedDigits" name="priority" maxLength={4} defaultValue={v.priority ?? ""} placeholder="Contoh: 10" aria-describedby={`${id}-p-h`} />
          </F>
        </div>
        <ValueFields v={v} id={id} />
        <Notice s={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan Draf</Button>
      </form>
    </Sheet>
  );
}
export function NewVersionForm({ ctx, rule, name }: { ctx: RenderedContext; rule: string; name: string }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(newVersionAction, {});
  const id = useId();
  return (
    <Sheet label={`Versi Baru · ${name}`} button="Versi Baru" buttonLabel={`Versi baru ${name}`} open={!!s.error} keep={pending || !!s.error}>
      <form action={act} key={`v${s.n ?? 0}`} aria-label={`Versi baru ${name}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="rule" value={rule} />
        <ValueFields v={s.values ?? {}} id={id} />
        <Notice s={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan Draf</Button>
      </form>
    </Sheet>
  );
}
export function DecideVersionForm({ ctx, version, label }: { ctx: RenderedContext; version: string; label: string }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(decideVersionAction, {});
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label={`Putuskan draf ${label}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="version" value={version} />
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" name="action" value="activate" aria-disabled={pending}>Berlakukan</Button>
        <Button type="submit" name="action" value="cancel" variant="secondary" aria-disabled={pending}>Batalkan Draf</Button>
      </div>
    </form>
  );
}
export function SimulatorForm({ ctx, items, staff }: { ctx: RenderedContext; items: Opt[]; staff: Opt[] }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(simulateAction, {});
  const v = s.values ?? {};
  const id = useId();
  const pick = (k: string, label: string) => (
    <F id={`${id}-${k}`} label={label}>
      <FormCombobox id={`${id}-${k}`} name={k} defaultValue={v[k] ?? ""} searchPlaceholder="Cari staf…">
        <option value="">Tidak ada</option>
        {staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </FormCombobox>
    </F>
  );
  return (
    <Sheet label="Simulasi" open={!!s.sim || !!s.error}>
      <form action={act} key={`m${s.n ?? 0}`} aria-label="Simulasi komisi" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />
        <p className={hint}>Hanya hitungan: tidak ada yang tersimpan. Dasar persen adalah harga tanpa PPN, dibayar penuh.</p>
        <div className={grid2}>
          <F id={`${id}-i`} label="Item">
            <FormCombobox id={`${id}-i`} name="item" defaultValue={v.item ?? items[0]?.id ?? ""} required searchPlaceholder="Cari item…">
              {items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          </F>
          <F id={`${id}-pr`} label="Harga (Rp)"><FormInput id={`${id}-pr`} lock="rupiah" name="price" defaultValue={v.price ?? ""} placeholder="Contoh: 500.000" required className="tabular-nums" /></F>
          <F id={`${id}-at`} label="Tanggal penjualan (opsional)"><FormDatePicker id={`${id}-at`} name="at" defaultValue={v.at ?? ""}  /></F>
          {staff.length > 0 && pick("closing", "BC Closing")}
          {staff.length > 0 && pick("guiding", "BC Pembimbing")}
          {staff.length > 0 && pick("registrar", "Pendaftar pasien baru")}
          {staff.length > 0 && pick("performer", "Pelaksana")}
        </div>
        <Notice s={s} />
        <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">Hitung</Button>
        {s.sim && (
          <div role="status" className="grid min-w-0 content-start gap-1">
            <p className="m-0 tabular-nums">{`Dasar tanpa PPN ${rp(s.sim.basis)}`}</p>
            {s.sim.contributions.length === 0
              ? <p className={hint}>Pilih minimal satu kontributor.</p>
              : <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
                  {s.sim.contributions.map((c) => (
                    <li key={c.type} className="tabular-nums [overflow-wrap:anywhere]">
                      {`${TYPE[c.type]}: ${c.rule_version_id ? rp(c.amount) : "tidak ada aturan yang berlaku"}`}
                    </li>
                  ))}
                </ul>}
          </div>
        )}
      </form>
    </Sheet>
  );
}
