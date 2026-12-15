"use client";
// Paket & Saldo forms (UX-13; T-076, T-082, T-083). Each write form posts its rendered context and a fresh idempotency key (remounted
// after every answer: n). Pesan Sesi says what is still needed when the paid value does not cover the next session.
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { InstalmentSchedules } from "../../../../modules/packages/schedules/schedules";
import { findPatientAction, type FindState } from "../actions";
import { day, rp } from "../labels";
import {
  addBeneficiaryAction, cancelAction, cancelScheduleAction, contentsAction, interruptedAction, type PaketState, releaseAction, removeBeneficiaryAction,
  reserveAction, scheduleAction, substitutionAction, substitutionBillAction, topUpAction,
} from "./actions";
import { ConfirmSubmit } from "../confirm";
import { FormCombobox } from "../../../../components/ui/form-select";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { FormInput } from "../../../../components/ui/form-input";
import { RefusalAlert } from "../../../../components/ui/refusal-alert";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const field = "grid min-w-0 content-start gap-1";
const box = "grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";

function Notice({ s }: { s: PaketState }) {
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
const time = (iso: string) => new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso));

// Pesan Sesi: a visit of today at this branch (the newest by default) and, for a mixed package, the service.
export function ReserveForm({ ctx, pkg, visits, services, blocked, prominent }: {
  ctx: RenderedContext; pkg: string; visits: { id: string; checked_in_at: string }[]; services: { id: string; name: string }[]; blocked: string | null; prominent: boolean;
}) {
  const [s, act, pending] = useActionState<PaketState, FormData>(reserveAction, {});
  const id = useId();
  if (blocked) return <p className={hint}>{blocked}</p>;
  if (visits.length === 0) return <p className={hint}>Pesan Sesi tersedia setelah pasien datang hari ini (Check-in / Check-out › Pasien Datang).</p>;
  return (
    <form action={act} key={`r${s.n ?? 0}`} aria-label="Pesan sesi" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="package" value={pkg} />
      {visits.length > 1 ? (
        <label htmlFor={`${id}-v`} className={field}><span>Kunjungan</span>
          <FormCombobox id={`${id}-v`} name="visit" searchPlaceholder="Cari kunjungan…">{visits.map((v) => <option key={v.id} value={v.id}>{`Datang ${time(v.checked_in_at)}`}</option>)}</FormCombobox>
        </label>
      ) : <input type="hidden" name="visit" value={visits[0].id} />}
      {services.length > 1 && (
        <label htmlFor={`${id}-s`} className={field}><span>Layanan</span>
          <FormCombobox id={`${id}-s`} name="service" searchPlaceholder="Cari layanan…">{services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FormCombobox>
        </label>
      )}
      <Notice s={s} />
      <Button type="submit" variant={prominent ? "default" : "secondary"} aria-disabled={pending} className="justify-self-start">Pesan Sesi</Button>
    </form>
  );
}

export function ReleaseForm({ ctx, session }: { ctx: RenderedContext; session: string }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(releaseAction, {});
  return (
    <form action={act} key={`x${s.n ?? 0}`} aria-label="Batal pesan sesi" className="grid min-w-0 content-start gap-1">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="session" value={session} />
      <Notice s={s} />
      <Button type="submit" variant="plain" aria-disabled={pending} className="justify-self-start">Batal Pesan</Button>
    </form>
  );
}

export function CancelForm({ ctx, pkg }: { ctx: RenderedContext; pkg: string }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(cancelAction, {});
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!open && !s.error && !pending) return <Button type="button" variant="plain" className="justify-self-start text-[var(--danger)]" onClick={() => setOpen(true)}>Batalkan Paket</Button>;
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Batalkan paket" className="grid min-w-0 gap-2 border-t border-[var(--separator)] pt-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="package" value={pkg} />
      <p className={hint}>Nilai yang sudah dibayar dan belum terpakai masuk saldo pasien. Sisa yang belum dibayar dibatalkan, bukan utang.</p>
      <label htmlFor={`${id}-r`} className={field}><span>Alasan</span><textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required placeholder="Tulis alasan pembatalan paket" className={`${input} py-2`} /></label>
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="destructive" aria-disabled={pending}>Batalkan Paket</Button>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Kembali</Button>
      </div>
    </form>
  );
}

// Isi Saldo: tunai (with change), EDC or transfer (SET-14); a KW receipt. A plain block under a separator (one card per section).
export function TopUpForm({ ctx, patient, branch, prominent }: { ctx: RenderedContext; patient: string; branch: string | null; prominent: boolean }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(topUpAction, {});
  const [method, setMethod] = useState<"cash" | "edc" | "transfer">("cash");
  const id = useId();
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Isi saldo" className="grid min-w-0 gap-3 border-t border-[var(--separator)] pt-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="patient" value={patient} />
      {branch && <input type="hidden" name="branch" value={branch} />}
      <h3 className="m-0 text-base font-semibold">Isi Saldo</h3>
      <div className="grid min-w-0 max-w-sm gap-1">
        <span id={`${id}-m`}>Metode</span>
        <FormSegmented name="method" value={method} onValueChange={(v) => setMethod(v as "cash" | "edc" | "transfer")} aria-labelledby={`${id}-m`}
          options={[{ value: "cash", label: "Tunai" }, { value: "edc", label: "EDC" }, { value: "transfer", label: "Transfer" }]} />
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 min-[700px]:grid-cols-2 items-start">
        <label htmlFor={`${id}-a`} className={field}><span>Jumlah</span><FormInput id={`${id}-a`} lock="rupiah" name="amount" required placeholder="Contoh: Rp1.000.000" className="tabular-nums" /></label>
        {method === "cash" && <label htmlFor={`${id}-t`} className={field}><span>Uang diterima</span><FormInput id={`${id}-t`} lock="rupiah" name="tendered" placeholder="Kosongkan jika uang pas" className="tabular-nums" /></label>}
      </div>
      <Notice s={s} />
      {s.receipt && <Link href={`/kasir/struk/${s.receipt}`} className="inline-flex min-h-[44px] items-center self-start font-semibold text-[var(--tint)]">Lihat Struk</Link>}
      <Button type="submit" variant={prominent ? "default" : "secondary"} aria-disabled={pending} className="justify-self-start">Isi Saldo</Button>
    </form>
  );
}

// Isi Paket: rows of service × count, in order (owner, admin pusat; unsold versions only).
export function ContentsForm({ ctx, version, rows, services }: {
  ctx: RenderedContext; version: string; rows: { service_item_id: string; count: number }[]; services: { id: string; name: string }[];
}) {
  const [s, act, pending] = useActionState<PaketState, FormData>(contentsAction, {});
  const [list, setList] = useState(() => (rows.length ? rows : [{ service_item_id: services[0]?.id ?? "", count: 1 }]).map((r, k) => ({ ...r, k })));
  const id = useId();
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Isi paket" className={`${box} w-full max-w-3xl`}>
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="version" value={version} />
      <ol className="m-0 grid min-w-0 list-none gap-2 p-0">
        {list.map((r, i) => (
          // Compact: Sesi under the service, so the select gets the full width (long service names stay readable).
          <li key={r.k} className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-end gap-2 border-b border-[var(--separator)] pb-2 min-[700px]:grid-cols-[minmax(0,1fr)_6rem]">
            <label htmlFor={`${id}-s${r.k}`} className={field}><span>{`Layanan ${i + 1}`}</span>
              <FormCombobox id={`${id}-s${r.k}`} name={`svc:${i}`} defaultValue={r.service_item_id} searchPlaceholder="Cari layanan…">{services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FormCombobox>
            </label>
            <label htmlFor={`${id}-c${r.k}`} className={field}><span>Sesi</span><FormInput id={`${id}-c${r.k}`} lock="digits" maxLength={2} name={`cnt:${i}`} defaultValue={r.count} placeholder="1" /></label>
            {list.length > 1 && <Button type="button" variant="plain" className="justify-self-start min-[700px]:col-span-2" onClick={() => setList((x) => x.filter((y) => y.k !== r.k))}>Hapus baris</Button>}
          </li>
        ))}
      </ol>
      {list.length < 20 && <Button type="button" variant="secondary" className="justify-self-start" onClick={() => setList((x) => [...x, { service_item_id: services[0]?.id ?? "", count: 1, k: Date.now() }])}>Tambah Layanan</Button>}
      <Notice s={s} />
      <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan Isi Paket</Button>
    </form>
  );
}

// ── Penerima Manfaat (T-082, PR-93): add with a reason (patient found by the Kasir patient search), remove with a reason. ──
export function AddBeneficiaryForm({ ctx, pkg }: { ctx: RenderedContext; pkg: string }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(addBeneficiaryAction, {});
  const [fs, find, finding] = useActionState<FindState, FormData>(findPatientAction, {});
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<{ id: string; label: string } | null>(null);
  const id = useId();
  if (!open) return <Button type="button" variant="secondary" className="justify-self-start" onClick={() => setOpen(true)}>Tambah Penerima Manfaat</Button>;
  return (
    <div className="grid min-w-0 gap-3 border-t border-[var(--separator)] pt-3">
      {!picked ? (
        <form action={find} key={`q${fs.n ?? 0}`} role="search" aria-label="Cari pasien penerima manfaat" className="grid min-w-0 gap-1">
          <ContextFields ctx={ctx} />
          <label htmlFor={`${id}-q`}>Cari pasien</label>
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            <FormInput id={`${id}-q`} name="q" defaultValue={fs.q ?? ""} placeholder="Nama atau No. RM" className="min-w-0 flex-[1_1_14rem]" />
            <Button type="submit" variant="secondary" aria-disabled={finding}>Cari</Button>
          </div>
          <RefusalAlert state={fs} />
          {fs.hits && (fs.hits.length === 0 ? <p role="status" className={hint}>Tidak ada pasien yang cocok.</p> : (
            <ul aria-label="Pasien yang cocok" className="m-0 grid min-w-0 list-none gap-1 p-0">
              {fs.hits.map((h) => (
                <li key={h.id}>
                  <Button type="button" variant="outline" className="h-auto min-h-[var(--target)] w-full justify-start py-1.5 text-left" onClick={() => setPicked({ id: h.id, label: `${h.name ?? "Pasien"} · ${h.mrn}` })}>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{`${h.name ?? "Pasien"} · ${h.mrn}`}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ))}
        </form>
      ) : (
        <form action={act} key={`b${s.n ?? 0}`} aria-label="Tambah penerima manfaat" className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="package" value={pkg} /><input type="hidden" name="patient" value={picked.id} />
          <p className="m-0 flex min-w-0 flex-wrap items-center gap-2"><span className="font-semibold [overflow-wrap:anywhere]">{picked.label}</span>
            <Button type="button" variant="plain" onClick={() => setPicked(null)}>Ganti</Button></p>
          <label htmlFor={`${id}-r`} className={field}><span>Alasan</span>
            <textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required placeholder="Contoh: anak pemilik paket" className={`${input} py-2`} />
          </label>
          <p className={hint}>Penerima dapat memesan sesi paket ini di kunjungannya sendiri. Refund dan sisa nilai tetap milik pemilik paket.</p>
          <Notice s={s} />
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="submit" variant="secondary" aria-disabled={pending}>Tambah Penerima</Button>
            <Button type="button" variant="plain" onClick={() => { setOpen(false); setPicked(null); }}>Batal</Button>
          </div>
        </form>
      )}
    </div>
  );
}
export function RemoveBeneficiaryForm({ ctx, beneficiary, name }: { ctx: RenderedContext; beneficiary: string; name: string }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(removeBeneficiaryAction, {});
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!open && !s.error && !pending) return <Button type="button" variant="plain" className="text-[var(--danger)]" aria-label={`Hapus penerima ${name}`} onClick={() => setOpen(true)}>Hapus</Button>;
  return (
    <form action={act} key={`x${s.n ?? 0}`} aria-label={`Hapus penerima ${name}`} className="grid w-full min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="beneficiary" value={beneficiary} />
      <label htmlFor={`${id}-r`} className={field}><span>Alasan menghapus</span>
        <textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required placeholder="Tulis alasan" className={`${input} py-2`} />
      </label>
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="destructive" aria-disabled={pending}>Hapus Penerima</Button>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Kembali</Button>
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
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(() => [{ k: 0 }]);
  const id = useId();
  const active = data.schedules.find((x) => x.state === "active") ?? null;
  return (
    <div className="grid min-w-0 gap-2">
      <p className={hint}>Pengingat saja — tidak membuka sesi dan tidak menjadi utang.</p>
      {active ? (
        <ol aria-label="Jadwal pengingat" className="m-0 grid min-w-0 list-none gap-1 p-0">
          {active.rows.map((r) => (
            <li key={r.seq} className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 border-b border-[var(--separator)] py-1">
              <span className="min-w-0">{day(`${r.due_on}T12:00:00+07:00`)}</span>
              <span className="flex items-baseline gap-2">
                <span className="font-semibold tabular-nums">{rp(r.amount)}</span>
                <span className={hint}>{r.covered ? "terpenuhi" : r.overdue ? "lewat tanggal" : "menunggu"}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : <p className={hint}>Belum ada jadwal pengingat.</p>}
      {active && data.can_set && <CancelScheduleForm ctx={ctx} schedule={active.id} />}
      {!active && data.schedules[0]?.cancel_reason && <p className={hint}>{`Jadwal terakhir ${SCHEDULE_CANCEL[data.schedules[0].cancel_reason] ?? "berakhir"}.`}</p>}
      {/* a save running or an error showing keeps the form and its key: Batal then leaves it mounted (HYG-AUDIT-96) */}
      {data.can_set && data.open > 0 && (!open && !pending && !s.error ? (
        <Button type="button" variant="secondary" className="justify-self-start" onClick={() => setOpen(true)}>{active ? "Ganti Jadwal" : "Buat Jadwal Pengingat"}</Button>
      ) : (
        <form action={act} key={`s${s.n ?? 0}`} aria-label="Jadwal pengingat" className="grid min-w-0 gap-2 border-t border-[var(--separator)] pt-3">
          <ContextFields ctx={ctx} /><Key />
          {"packageId" in target ? <input type="hidden" name="package" value={target.packageId} /> : <input type="hidden" name="receivable" value={target.receivableId} />}
          <p className={`${hint} tabular-nums`}>{`Sisa yang belum dibayar ${rp(data.open)}. Jumlah semua baris paling banyak sebesar itu.`}</p>
          {rows.map((r, i) => (
            <div key={r.k} className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-end gap-2 min-[700px]:grid-cols-2">
              <label htmlFor={`${id}-d${r.k}`} className={field}><span>{`Tanggal ${i + 1}`}</span>
                <FormDatePicker id={`${id}-d${r.k}`} name={`due:${i}`} min={data.today} required />
              </label>
              <label htmlFor={`${id}-a${r.k}`} className={field}><span>{`Jumlah ${i + 1}`}</span>
                <FormInput id={`${id}-a${r.k}`} lock="rupiah" name={`amt:${i}`} required placeholder="Contoh: Rp500.000" className="tabular-nums" />
              </label>
            </div>
          ))}
          <div className="flex min-w-0 flex-wrap gap-2">
            {rows.length < 24 && <Button type="button" variant="secondary" onClick={() => setRows((x) => [...x, { k: Date.now() }])}>Tambah Baris</Button>}
            {rows.length > 1 && <Button type="button" variant="plain" onClick={() => setRows((x) => x.slice(0, -1))}>Hapus Baris Terakhir</Button>}
          </div>
          <Notice s={s} />
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="submit" variant={prominent ? "default" : "secondary"} aria-disabled={pending}>Simpan Jadwal</Button>
            <Button type="button" variant="plain" onClick={() => setOpen(false)}>Batal</Button>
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
  const options = services.filter((x) => x.id !== current);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(options[0]?.id ?? "");
  const id = useId();
  if (options.length === 0) return null;
  if (!open && !s.error && !s.ok && !pending) return <Button type="button" variant="plain" aria-label={`Tukar sesi ${label}`} onClick={() => setOpen(true)}>Tukar Sesi</Button>;
  if (s.ok) return <Notice s={s} />;
  const price = options.find((x) => x.id === pick)?.price ?? 0;
  const diff = price - value;
  return (
    <form action={act} key={`u${s.n ?? 0}`} aria-label={`Tukar sesi ${label}`} className="grid w-full min-w-0 gap-2 border-t border-[var(--separator)] pt-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="session" value={session} />
      <label htmlFor={`${id}-s`} className={field}><span>Layanan pengganti</span>
        <FormCombobox id={`${id}-s`} name="service" value={pick} onChange={(e) => setPick(e.target.value)} searchPlaceholder="Cari layanan…">
          {options.map((x) => <option key={x.id} value={x.id}>{`${x.name} · ${rp(x.price)}`}</option>)}
        </FormCombobox>
      </label>
      <p className={`${hint} tabular-nums`}>{diff > 0 ? `Lebih mahal: pasien membayar selisih ${rp(diff)} di Kasir setelah dokter setuju, sebelum tindakan dimulai.`
        : diff < 0 ? `Lebih murah: selisih ${rp(-diff)} masuk saldo pasien setelah dokter setuju.` : "Nilai sama: tidak ada selisih."}</p>
      <label htmlFor={`${id}-r`} className={field}><span>Alasan</span>
        <textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required placeholder="Contoh: kulit pasien lebih sensitif" className={`${input} py-2`} />
      </label>
      <p className={hint}>Dokter atau kepala fasilitas cabang ini memutuskan di Permintaan.</p>
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="secondary" aria-disabled={pending}>Ajukan Tukar Sesi</Button>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Batal</Button>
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
    <span className="grid min-w-0 gap-1"><Notice s={s} />
      <Link href={`/kasir/${s.invoice}`} className="inline-flex min-h-[44px] items-center self-start font-semibold text-[var(--tint)]">Bayar Selisih</Link></span>
  );
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label="Tagih selisih tukar sesi" className="grid min-w-0 content-start gap-1">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="substitution" value={substitution} />
      <input type="hidden" name="patient" value={patient} /><input type="hidden" name="service" value={service} />
      {branch && <input type="hidden" name="branch" value={branch} />}
      <Notice s={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start tabular-nums">{`Tagih Selisih ${rp(amount)}`}</Button>
    </form>
  );
}

// ── HYG-AUDIT-39 W7 ──────────────────────────────────────────────────────────────────────────────────────────────────
// Batalkan Jadwal (PR-96): two steps beside the active schedule; reminders stop, payments and the debt stay.
function CancelScheduleForm({ ctx, schedule }: { ctx: RenderedContext; schedule: string }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(cancelScheduleAction, {});
  if (s.ok) return <Notice s={s} />;
  return (
    <form action={act} key={`j${s.n ?? 0}`} aria-label="Batalkan jadwal pengingat" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="schedule" value={schedule} />
      <Notice s={s} />
      <ConfirmSubmit label="Batalkan Jadwal" variant="plain" pending={pending}
        ask="Batalkan jadwal pengingat ini? Pengingat berhenti; pembayaran dan sisa tagihan tidak berubah." />
    </form>
  );
}
// Tindakan terhenti → Saldo (BILL-14, BILL-25): one interrupted treatment's paid value to the patient's balance, once, after a confirm.
export function InterruptedForm({ ctx, execution, service }: { ctx: RenderedContext; execution: string; service: string }) {
  const [s, act, pending] = useActionState<PaketState, FormData>(interruptedAction, {});
  if (s.ok) return <Notice s={s} />;
  return (
    <form action={act} key={`i${s.n ?? 0}`} aria-label={`Pindahkan ${service} ke saldo`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="execution" value={execution} />
      <Notice s={s} />
      <ConfirmSubmit label="Pindahkan ke Saldo" variant="secondary" pending={pending}
        ask={`Pindahkan nilai ${service} yang sudah dibayar ke saldo pasien? Hanya sekali dan tidak dapat dibatalkan.`} />
    </form>
  );
}
