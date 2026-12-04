"use client";
// Jadwal forms (UX-5, PR-83, T-045). Every write form posts its rendered context (HYG-009 B2-1) and a
// per-mount idempotency key (a retry of the same submit replays; a remount gets a new key). Only
// Buat Janji is prominent (UI-13); Batalkan is destructive with a reason and the DP rule of SET-10 (17:291).
// A slot carries its performer ("start|staff"): Buat Janji books who the slot offered and Ubah Jadwal keeps
// the appointment's performer unless another is chosen (C-26). A full day offers the next free dates and,
// with a patient picked, Masukkan ke Daftar Tunggu (PR-81).
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  cancelAction, confirmAction, createAction, type FindState, findPatientAction, type JadwalState, noShowAction, rescheduleAction, type SlotState, slotsAction,
  waitlistAddAction, waitlistOutcomeAction, waitlistRemoveAction,
} from "./actions";
import { CHANNEL, noShowQuestion } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { ConfirmSubmit } from "../kasir/confirm";

type Performer = { id: string; name: string };
export type DpRule = { dp_booking: boolean; batas_ubah: number };

const input = FIELD_INPUT;
const hintCls = "text-xs text-muted-foreground";
const rupiah = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;

function Notice({ s }: { s: { error?: string; ok?: string } }) {
  return (
    <>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
      {s.ok && <p role="status" className="m-0 text-[var(--success)]">{s.ok}</p>}
    </>
  );
}
function Field({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="grid min-w-0 content-start gap-1">
      <label htmlFor={id} className="font-semibold">{label}</label>
      {children(id)}
    </div>
  );
}
// One idempotency key per mounted form (the form remounts after each answer via key={state.n}).
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

export type Patient = { id: string; mrn: string; fullName: string; birthYear: number; maskedPhone: string | null };

// Cari pasien (FO, Central CS): on demand, POST only; at most 20 rows in the minimal projection.
export function FindPatient({ ctx, onPick }: { ctx: RenderedContext; onPick: (p: Patient) => void }) {
  const [s, act, pending] = useActionState<FindState, FormData>(findPatientAction, {});
  return (
    <div className="grid min-w-0 gap-2">
      <form action={act} aria-label="Cari pasien" className="@container grid min-w-0 gap-2" key={s.n ?? 0}>
        <ContextFields ctx={ctx} />
        <Field label="Cari pasien">{(id) => <input id={id} className={input} name="q" autoComplete="off" placeholder="Nama, No. RM, atau HP" />}</Field>
        <div><Button type="submit" variant="secondary" aria-disabled={pending}>Cari</Button></div>
        <Notice s={s} />
      </form>
      {s.matches && (s.matches.length === 0
        ? <p className="m-0">Tidak ada pasien yang cocok.</p>
        : (
          <ul aria-label="Hasil pencarian pasien" className="m-0 grid list-none gap-1 p-0">
            {s.matches.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => onPick(m)} className="min-h-[var(--target)] w-full rounded-[var(--radius-field)] px-3 text-left hover:bg-[var(--accent)]">
                  <span className="font-semibold">{m.fullName}</span> <span className={hintCls}>· {m.mrn} · {m.birthYear}{m.maskedPhone ? ` · ${m.maskedPhone}` : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

// Slot picking for a service on a date (optionally one performer); each slot names its performer and posts "start|staff".
// The radios belong to the form with id `target` (unique per sheet: "baru" or the appointment id). `onFull` renders under a full day.
function SlotPicker({ ctx, branch, tz, version, staff, date, target, onFull }: {
  ctx: RenderedContext; branch: string; tz: string; version: string; staff?: string; date: string; target: string; onFull?: React.ReactNode;
}) {
  const [s, act, pending] = useActionState<SlotState, FormData>(slotsAction, {});
  const [day, setDay] = useState(date);
  return (
    <div className="grid min-w-0 gap-2">
      <form action={act} aria-label="Cari slot" className="grid min-w-0 gap-2 @[30rem]:grid-cols-[minmax(0,1fr)_auto] @[30rem]:items-end" key={s.n ?? 0}>
        <ContextFields ctx={ctx} />
        <input type="hidden" name="branch" value={branch} />
        <input type="hidden" name="version" value={version} />
        <input type="hidden" name="tz" value={tz} />
        {staff && <input type="hidden" name="staff" value={staff} />}
        <Field label="Tanggal">{(id) => <FormDatePicker id={id} name="date" value={day} onChange={(e) => setDay(e.target.value)} />}</Field>
        <div><Button type="submit" variant="secondary" aria-disabled={pending || !version}>Lihat slot</Button></div>
      </form>
      <Notice s={s} />
      {s.slots && (s.slots.length === 0
        ? (
          <div className="grid min-w-0 gap-2">
            <p className="m-0">Tidak ada slot kosong pada tanggal ini.</p>
            {s.next && s.next.length > 0 && (
              <div className="grid min-w-0 gap-1">
                <p className={hintCls}>Tanggal terdekat yang masih ada slot (pilih, lalu Lihat slot):</p>
                <div className="flex flex-wrap gap-2">
                  {s.next.map((n) => <Button key={n.date} type="button" variant="outline" size="sm" onClick={() => setDay(n.date)}>{n.label}</Button>)}
                </div>
              </div>
            )}
            {onFull}
          </div>
        )
        : (
          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className="font-semibold">Slot tersedia</legend>
            <div className="flex flex-wrap gap-2">
              {s.slots.map((x) => (
                <label key={x.value} className="inline-flex min-h-[var(--target)] items-center gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] px-3">
                  <input type="radio" name="start" value={x.value} form={target} required />
                  <span>{x.label}{x.staff && <span className={hintCls}>{` · ${x.staff}`}</span>}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
    </div>
  );
}

// Masukkan ke Daftar Tunggu (PR-81): the picked patient waits for this service at this branch; offered when a slot opens.
function WaitlistOffer({ ctx, branch, patient, item }: { ctx: RenderedContext; branch: string; patient: Patient; item: string }) {
  const [s, act, pending] = useActionState<JadwalState, FormData>(waitlistAddAction, {});
  return (
    <form action={act} key={`w${s.n ?? 0}`} aria-label={`Daftar tunggu ${patient.fullName}`} className="grid min-w-0 gap-1">
      <ContextFields ctx={ctx} /><Key />
      <input type="hidden" name="branch" value={branch} /><input type="hidden" name="patient" value={patient.id} /><input type="hidden" name="item" value={item} />
      <div><Button type="submit" variant="outline" aria-disabled={pending}>Masukkan ke Daftar Tunggu</Button></div>
      <Notice s={s} />
      {s.ok && <Link href={`/jadwal/tunggu?cabang=${branch}`} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Buka Daftar Tunggu</Link>}
    </form>
  );
}

export function NewAppointment({ ctx, branch, tz, date, services, performers, patient, search }: {
  ctx: RenderedContext; branch: string; tz: string; date: string; services: { versionId: string; itemId: string; name: string }[]; performers: Performer[];
  patient: Patient | null; search: boolean;
}) {
  const [picked, setPicked] = useState<Patient | null>(patient);
  const [version, setVersion] = useState(services[0]?.versionId ?? "");
  const [staff, setStaff] = useState("");
  const [s, act, pending] = useActionState<JadwalState, FormData>(createAction, {});
  const target = "jadwal-baru";
  const item = services.find((x) => x.versionId === version)?.itemId ?? "";
  return (
    <section aria-labelledby="buat-janji" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <h2 id="buat-janji" className="m-0 text-base font-semibold text-foreground">Buat Janji</h2>
      {picked
        ? <p className="m-0">Pasien: <strong>{picked.fullName}</strong> <span className={hintCls}>· {picked.mrn} · {picked.birthYear}</span></p>
        : search ? <FindPatient ctx={ctx} onPick={setPicked} />
        : <p className="m-0">Pilih pasien dulu: buka <Link href="/pasien" className="font-semibold text-[var(--tint)]">Daftar Pasien</Link>, cari pasiennya, lalu tekan Buat Janji di profilnya.</p>}
      {services.length === 0
        ? <p className="m-0">Cabang ini belum menawarkan layanan. Atur di Pengaturan › Cabang.</p>
        : (
          <>
            <div className="grid min-w-0 gap-3 @[40rem]:grid-cols-2 items-start">
              <Field label="Layanan">
                {(id) => (
                  <FormCombobox id={id} value={version} onChange={(e) => setVersion(e.target.value)} searchPlaceholder="Cari layanan…">
                    {services.map((x) => <option key={x.versionId} value={x.versionId}>{x.name}</option>)}
                  </FormCombobox>
                )}
              </Field>
              {performers.length > 0 && (
                <Field label="Tenaga">
                  {(id) => (
                    <FormSelect id={id} value={staff} onChange={(e) => setStaff(e.target.value)}>
                      <option value="">Siapa saja</option>
                      {performers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </FormSelect>
                  )}
                </Field>
              )}
            </div>
            <SlotPicker key={`${version}|${staff}`} ctx={ctx} branch={branch} tz={tz} version={version} staff={staff || undefined} date={date} target={target}
              onFull={picked && item ? <WaitlistOffer ctx={ctx} branch={branch} patient={picked} item={item} /> : undefined} />
            <form id={target} action={act} aria-label="Simpan janji" className="grid min-w-0 gap-3" key={s.n ?? 0}>
              <ContextFields ctx={ctx} />
              <Key />
              <input type="hidden" name="branch" value={branch} />
              <input type="hidden" name="version" value={version} />
              <input type="hidden" name="patient" value={picked?.id ?? ""} />
              <Field label="Saluran">
                {(id) => (
                  <FormSelect id={id} name="channel" defaultValue={s.values?.channel ?? "walk_in"}>
                    {Object.entries(CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </FormSelect>
                )}
              </Field>
              <Field label="Catatan (opsional)">{(id) => <input id={id} className={input} name="note" defaultValue={s.values?.note ?? ""} placeholder="Tambahkan catatan (opsional)" />}</Field>
              <Notice s={s} />
              <div><Button type="submit" aria-disabled={pending || !picked}>Simpan Janji</Button></div>
            </form>
          </>
        )}
    </section>
  );
}

// Row actions of one appointment (writers only). Tandai Tidak Datang is disabled until noShowFrom.
// noShowReady is decided on the server at render time (the database re-checks it on submit).
export function RowActions({ ctx, branch, tz, id, versionId, performerId, performers, dp, held, clinic, state, label, noShowReady, noShowLabel, date }: {
  ctx: RenderedContext; branch: string; tz: string; id: string; versionId: string; performerId: string; performers: Performer[]; dp: DpRule | null;
  held: { id: string; amount: number } | null; clinic: boolean; state: string; label: string; noShowReady: boolean; noShowLabel: string; date: string;
}) {
  const [open, setOpen] = useState<"" | "batal" | "ubah">("");
  // Without the clinic-cause right (owner, manager: review M1) the cancel is on the patient's request.
  const [cause, setCause] = useState(clinic ? "" : "pasien");
  const [dpWay, setDpWay] = useState("saldo");
  const [staff, setStaff] = useState(performerId);
  const [c, actC, pC] = useActionState<JadwalState, FormData>(confirmAction, {});
  const [n, actN, pN] = useActionState<JadwalState, FormData>(noShowAction, {});
  const [x, actX, pX] = useActionState<JadwalState, FormData>(cancelAction, {});
  const [r, actR, pR] = useActionState<JadwalState, FormData>(rescheduleAction, {});
  const live = state === "booked" || state === "confirmed";
  if (!live) return null;
  const target = `ubah-${id}`;
  // Inline text actions sit flush with the card text (no button padding); Batalkan in the destructive text colour, apart from Ubah Jadwal.
  const inline = "px-0";
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {state === "booked" && (
          <form action={actC} key={`c${c.n ?? 0}`} aria-label={`Konfirmasi ${label}`}>
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="id" value={id} />
            <Button type="submit" variant="plain" className={inline} aria-disabled={pC}>Konfirmasi</Button>
          </form>
        )}
        <Button type="button" variant="plain" className={inline} aria-expanded={open === "ubah"} onClick={() => setOpen(open === "ubah" ? "" : "ubah")}>Ubah Jadwal</Button>
        <form action={actN} key={`n${n.n ?? 0}`} aria-label={`Tidak datang ${label}`}>
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="id" value={id} />
          {/* HYG-AUDIT-48: no-show forfeits a held DP whatever the cutoff (deposit_on_patient_change p_no_show) and cannot be undone, so the
              press first asks, naming the DP effect. */}
          {noShowReady && pN
            ? <Button type="button" variant="plain" className={inline} disabled>Menyimpan…</Button>
            : noShowReady
            ? <ConfirmSubmit label="Tandai Tidak Datang" variant="plain" pending={pN} ask={noShowQuestion(label, held, dp?.dp_booking === true)} />
            : <Button type="submit" variant="plain" className={inline} disabled aria-disabled>Tandai Tidak Datang</Button>}
        </form>
        <Button type="button" variant="plain" className={`${inline} text-[var(--danger)] hover:bg-danger-soft`} aria-expanded={open === "batal"} onClick={() => setOpen(open === "batal" ? "" : "batal")}>Batalkan</Button>
      </div>
      {!noShowReady && <p className={hintCls}>Tidak Datang tersedia mulai {noShowLabel}.</p>}
      <Notice s={c} /><Notice s={n} />
      {open === "batal" && (
        <form action={actX} key={`x${x.n ?? 0}`} aria-label={`Batalkan ${label}`} className="grid min-w-0 gap-3 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="id" value={id} />
          {/* HYG-AUDIT-22 (BILL-13, PR-22): who caused the cancel decides the DP; both choices and their DP effect are shown before confirming. */}
          {clinic ? (
            <div className="grid min-w-0 gap-1">
              <span id={`${id}-cause`} className="font-semibold">Dibatalkan karena</span>
              <FormSegmented name="cause" value={cause} onValueChange={setCause} allowEmpty required aria-labelledby={`${id}-cause`}
                options={[{ value: "pasien", label: "Permintaan pasien" }, { value: "klinik", label: "Kendala klinik" }]} />
            </div>
          ) : (
            <>
              <input type="hidden" name="cause" value="pasien" />
              <p className="m-0 text-sm">Dibatalkan atas permintaan pasien. Bila klinik yang berhalangan, minta manajer cabang membatalkannya agar DP pasien tidak hangus.</p>
            </>
          )}
          {held && <p className="m-0 text-sm tabular-nums">{`DP ditahan: ${rupiah(held.amount)}.`}</p>}
          {cause === "pasien" && (dp?.dp_booking || held) && (
            <p className="m-0 text-sm">{`Aturan DP: pembatalan oleh pasien paling lambat ${dp?.batas_ubah ?? 24} jam sebelum jadwal membuat DP menjadi saldo pasien; kurang dari itu DP hangus.`}</p>
          )}
          {cause === "klinik" && (
            <>
              <p className="m-0 text-sm">Kendala klinik (dokter berhalangan, alat rusak, klinik tutup): DP tidak pernah hangus.</p>
              {held ? (
                <div className="grid min-w-0 gap-1">
                  <span id={`${id}-dp`} className="font-semibold">DP pasien</span>
                  <FormSegmented name="dp" value={dpWay} onValueChange={setDpWay} aria-labelledby={`${id}-dp`}
                    options={[{ value: "saldo", label: "Masuk saldo pasien" }, { value: "refund", label: "Dikembalikan (pasien minta)" }]} />
                  {dpWay === "refund" && (
                    <>
                      <input type="hidden" name="deposit" value={held.id} />
                      <span id={`${id}-m`} className="mt-2">Cara pengembalian</span>
                      <FormSegmented name="method" defaultValue="cash" aria-labelledby={`${id}-m`}
                        options={[{ value: "cash", label: "Tunai" }, { value: "transfer", label: "Transfer" }, { value: "edc", label: "EDC" }]} />
                      <p className={`m-0 ${hintCls}`}>{`Uang ${rupiah(held.amount)} keluar dari kas cabang sekarang.`}</p>
                    </>
                  )}
                </div>
              ) : <p className="m-0 text-sm">DP yang ditahan (bila ada) masuk saldo pasien.</p>}
            </>
          )}
          <Field label={cause === "klinik" ? "Alasan (kendala klinik, tercatat)" : "Alasan pembatalan"}>{(fid) => <input id={fid} className={input} name="reason" maxLength={500} defaultValue={x.values?.reason ?? ""} placeholder={cause === "klinik" ? "Contoh: dokter berhalangan" : "Tulis alasan pembatalan"} />}</Field>
          <Notice s={x} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" aria-disabled={pX || !cause}>{cause === "klinik" && dpWay === "refund" && held ? "Batalkan & Kembalikan DP" : "Batalkan Janji"}</Button>
            <Button type="button" variant="secondary" onClick={() => setOpen("")}>Batal</Button>
          </div>
        </form>
      )}
      {open === "ubah" && (
        <div className="@container grid min-w-0 gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
          {/* The appointment keeps its performer unless another is chosen here (appointment_reschedule re-picks only when none is sent). */}
          {performers.length > 0 && (
            <Field label="Tenaga">
              {(fid) => (
                <FormSelect id={fid} value={staff} onChange={(e) => setStaff(e.target.value)}>
                  {!performers.some((p) => p.id === performerId) && <option value={performerId}>Tenaga saat ini</option>}
                  {performers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  <option value="">Siapa saja</option>
                </FormSelect>
              )}
            </Field>
          )}
          <SlotPicker key={staff} ctx={ctx} branch={branch} tz={tz} version={versionId} staff={staff || undefined} date={date} target={target} />
          <form id={target} action={actR} key={`r${r.n ?? 0}`} aria-label={`Ubah jadwal ${label}`} className="grid min-w-0 gap-2">
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="id" value={id} />
            <Notice s={r} />
            <div><Button type="submit" variant="secondary" aria-disabled={pR}>Simpan Jadwal Baru</Button></div>
          </form>
        </div>
      )}
    </div>
  );
}

// ── Daftar Tunggu (PR-81, T-099) ────────────────────────────────────────────────────────────────────────────────────────
// Tambah ke Daftar Tunggu: a patient (the FO/CS search, or the patient's profile → Buat Janji for the other writers) and a service of this branch.
export function WaitlistAdd({ ctx, branch, services, search }: { ctx: RenderedContext; branch: string; services: { itemId: string; name: string }[]; search: boolean }) {
  const [picked, setPicked] = useState<Patient | null>(null);
  const [item, setItem] = useState(services[0]?.itemId ?? "");
  const [s, act, pending] = useActionState<JadwalState, FormData>(waitlistAddAction, {});
  return (
    <section aria-labelledby="tunggu-baru" className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <h2 id="tunggu-baru" className="m-0 text-base font-semibold text-foreground">Tambah ke Daftar Tunggu</h2>
      {picked
        ? <p className="m-0">Pasien: <strong>{picked.fullName}</strong> <span className={hintCls}>· {picked.mrn} · {picked.birthYear}</span>{" "}
            <Button type="button" variant="plain" size="sm" className="px-1" onClick={() => setPicked(null)}>Ganti</Button></p>
        : search ? <FindPatient ctx={ctx} onPick={setPicked} />
        : <p className="m-0">Pasien yang tidak mendapat slot dimasukkan dari Buat Janji di Kalender (tombol Masukkan ke Daftar Tunggu saat slot penuh).</p>}
      {services.length === 0 ? <p className="m-0">Cabang ini belum menawarkan layanan. Atur di Pengaturan › Cabang.</p> : picked && (
        <form action={act} key={`a${s.n ?? 0}`} aria-label="Tambah ke daftar tunggu" className="grid min-w-0 gap-3">
          <ContextFields ctx={ctx} /><Key />
          <input type="hidden" name="branch" value={branch} /><input type="hidden" name="patient" value={picked.id} />
          <Field label="Layanan">
            {(id) => (
              <FormCombobox id={id} name="item" value={item} onChange={(e) => setItem(e.target.value)} searchPlaceholder="Cari layanan…">
                {services.map((x) => <option key={x.itemId} value={x.itemId}>{x.name}</option>)}
              </FormCombobox>
            )}
          </Field>
          <Notice s={s} />
          <div><Button type="submit" aria-disabled={pending}>Masukkan ke Daftar Tunggu</Button></div>
        </form>
      )}
    </section>
  );
}

// One entry's actions: Keluarkan (confirm first); for an offered slot, Pasien setuju (with the patient's own booking of that service) or
// Pasien menolak (the entry waits again).
export function WaitlistRowActions({ ctx, entry, label, offered, bookings, bookHref }: {
  ctx: RenderedContext; entry: string; label: string; offered: string | null; bookings: { id: string; label: string }[]; bookHref: string;
}) {
  const [o, actO, pO] = useActionState<JadwalState, FormData>(waitlistOutcomeAction, {});
  const [x, actX, pX] = useActionState<JadwalState, FormData>(waitlistRemoveAction, {});
  const [ask, setAsk] = useState<"" | "keluar" | "setuju">("");
  const id = useId();
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4">
        <Link href={bookHref} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Buat Janji<span className="sr-only">{` ${label}`}</span></Link>
        {offered && <Button type="button" variant="plain" className="px-0" aria-expanded={ask === "setuju"} onClick={() => setAsk(ask === "setuju" ? "" : "setuju")}>Pasien setuju</Button>}
        {offered && (
          <form action={actO} key={`d${o.n ?? 0}`} aria-label={`Pasien menolak ${label}`}>
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="entry" value={entry} /><input type="hidden" name="offered" value={offered} />
            <Button type="submit" variant="plain" className="px-0" aria-disabled={pO}>Pasien menolak</Button>
          </form>
        )}
        <Button type="button" variant="plain" className="px-0 text-[var(--danger)] hover:bg-danger-soft" aria-expanded={ask === "keluar"} onClick={() => setAsk(ask === "keluar" ? "" : "keluar")}>Keluarkan</Button>
      </div>
      {ask === "setuju" && offered && (
        <form action={actO} key={`s${o.n ?? 0}`} aria-label={`Pasien setuju ${label}`} className="grid w-full max-w-md min-w-0 gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="entry" value={entry} /><input type="hidden" name="offered" value={offered} />
          {bookings.length === 0 ? (
            <p className="m-0 text-sm">Buat janji untuk pasien ini di slot yang ditawarkan (Buat Janji), lalu kembali ke sini untuk mencatat setuju.</p>
          ) : (
            <>
              <Field label="Janji pasien untuk layanan ini">
                {(fid) => (
                  <FormSelect id={fid} name="booked" defaultValue={bookings[0].id}>
                    {bookings.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                  </FormSelect>
                )}
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="secondary" aria-disabled={pO}>Catat Setuju</Button>
                <Button type="button" variant="plain" onClick={() => setAsk("")}>Batal</Button>
              </div>
            </>
          )}
        </form>
      )}
      {ask === "keluar" && (
        <form action={actX} key={`x${x.n ?? 0}`} aria-label={`Keluarkan ${label}`} className="grid w-full max-w-md min-w-0 gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="entry" value={entry} />
          <p id={`${id}-q`} className="m-0 text-sm">{`Keluarkan ${label} dari daftar tunggu? Pasien tidak akan ditawari slot lagi.`}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" aria-describedby={`${id}-q`} aria-disabled={pX}>Keluarkan</Button>
            <Button type="button" variant="plain" onClick={() => setAsk("")}>Batal</Button>
          </div>
        </form>
      )}
      <Notice s={o} /><Notice s={x} />
    </div>
  );
}
