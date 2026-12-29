"use client";
// Forms of the appointment pages: Buat Janji (/jadwal/baru) and Konfirmasi, Ubah Jadwal, Batalkan, Tidak Datang (/jadwal/[id]).
// PLAN ranks 17 and 19; UX-5, PR-6, PR-22, PR-83, BILL-13.
// - Every form posts its rendered context (HYG-009 B2-1) and one idempotency key: a known answer gives a new key, an unknown outcome keeps
//   it, so pressing again replays. A saved command ends on the appointment's page (the action redirects), so a reload is only a read.
// - The forms are sent from onSubmit, so React does not reset them: a refusal leaves everything the user filled in place.
// - Ubah Jadwal and Batalkan show what happens to the DP first and post it (`shown`); the database refuses any other result.
// - Slots load when the service, the performer and the date are known; one whose performer's permit has run out or does not hold on that date is marked and,
//   when chosen, explained. It is a warning: booking stays possible, the treatment start stays blocked by its own gate.
import { CalendarCheck, CalendarClock, CalendarDays, CalendarX, Ellipsis, Plus, TriangleAlert, UserX, X } from "lucide-react";
import Link from "next/link";
import { Fragment, startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormColumns, FormFoot, FormRow, FormSection } from "../../../components/templates/form-page";
import { PersonCell } from "../../../components/templates/person";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "../../../components/ui/alert-dialog";
import { Button } from "../../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../components/ui/dropdown-menu";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { whole } from "../../../components/templates/whole";
import { FormCombobox, FormSelect } from "../../../components/ui/form-select";
import { FIELD_ERROR, FIELD_HINT, FIELD_INPUT, FIELD_LABEL, SURFACE_CARD } from "../../../components/ui/form-styles";
import { LoadingList } from "../../../components/ui/states";
import { Key } from "../../../components/ui/form-key";
import type { DepositResult } from "../../../modules/scheduling/appointments/appointments";
import type { RenderedContext } from "../../../modules/org/context/context";
import { ConfirmSubmit } from "../kasir/confirm";
import { dpBack, DP_NOT_IN_DRAWER } from "../kasir/labels";
import { FitSlots } from "./bersama/fit-slots";
import { LastWith } from "./bersama/last-with";
import { CallerForm, typedPatient } from "./baru/caller-form";
import { ControlChoices } from "./baru/control";
import { EarlyNotice } from "./baru/early";
import { cancelAction, confirmAction, createAction, type JadwalState, noShowAction, rescheduleAction, unansweredAction, slotsAction, type SlotState, waitlistAddAction } from "./actions";
import { FindPatient, type Patient, patientLine } from "./forms";
import { permitInvalidText, permitText } from "./janji-text";
import { CHANNEL, CHOICE, dateText, dayTitle, HOURS_BOX, rupiah } from "./labels";
import { Wishes } from "./tunggu/wishes";

type Performer = { id: string; name: string };
type Action = (prev: JadwalState, f: FormData) => Promise<JadwalState>;
const link = "inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]";

// The action's state and the form's props. `n` counts the known answers.
export function useSend(action: Action) {
  const [s, act, pending] = useActionState<JadwalState, FormData>(action, {});
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    startTransition(() => act(f));
  };
  return { s, pending, n: s.n ?? 0, act, onSubmit };
}

export function PermitWarning({ name, date, invalid = false }: { name: string; date: string; invalid?: boolean }) { // invalid: not past its end, yet not in force (question 33)
  return (
    <div role="status" data-slot="permit-warning" className="grid min-w-0 gap-1 rounded-lg border border-warning/30 bg-warning-soft/55 p-3 text-sm">
      <p className="m-0 font-medium [overflow-wrap:anywhere]">{invalid ? permitInvalidText(name) : permitText(name, dateText(date))}</p>
      <p className="m-0 text-[var(--label-2)]">{invalid ? "Pilih petugas lain, atau minta Owner atau Admin Pusat memeriksanya di menu Staf." : "Pilih petugas lain, atau minta Owner atau Admin Pusat mencatat izin barunya di menu Staf."}</p>
    </div>
  );
}

// The bookable slots of a service on a date; the radios belong to the form `form` and post its `start`. `asked` ties an answer to its question, so a late answer for another date is never shown.
// `answers`: the known answers of that form; after each one the slots are read again, so one that somebody else just took leaves the list.
// `wanted`: the hour that was pressed on Papan, or chosen here before the service, the person or the date changed: it is taken again when it is free.
export const PERMIT_MARK = { expired: " (izin sudah lewat)", not_valid: " (izin belum berlaku)" };
export { CHOICE };
export function Slots({ form, moving = "", ctx, branch, tz, version, staff, date, value, onPick, onDate, error, onFull, answers, from, wanted = "" }: {
  form: string; /** the appointment that is moved: its own time is free */ moving?: string; ctx: RenderedContext; branch: string; tz: string; version: string; staff: string; date: string; value: string; onPick: (v: string, hour?: string) => void;
  onDate: (d: string) => void; error?: string; onFull?: React.ReactNode; answers: number; from?: string; // the slots before this time wait behind a button
  wanted?: string; // "10.15"
}) {
  const [s, act, pending] = useActionState<SlotState, FormData>(slotsAction, {});
  const [again, setAgain] = useState(0);
  const [early, setEarly] = useState(false);
  const asked = version && date ? [version, staff, date].join("|") : "";
  const { t, r, b } = ctx;
  useEffect(() => {
    if (!asked) return;
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: t, ctx_r: r, ctx_b: b, branch, version, date, staff, tz, moving })) f.set(k, v);
    startTransition(() => act(f));
  }, [asked, again, answers, act, t, r, b, branch, version, date, staff, tz, moving]);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const same = !value && wanted && s.asked === asked ? s.slots?.find((x) => x.label === wanted) : undefined;
  useEffect(() => { if (same) onPick(`${same.start}|${same.free[0].id}`, same.label); }, [same]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new answer picks
  const chosen = value.split("|")[0];
  useEffect(() => { box.current?.querySelector("input:checked, [data-near]")?.closest("label")?.scrollIntoView({ block: "nearest" }); }, [chosen, s]);
  if (!asked) return <p className={FIELD_HINT}>{version ? "Pilih tanggal untuk melihat jam yang kosong." : wanted ? `Jam ${wanted} dipilih. Pilih layanan untuk memastikan jam ini bisa.` : date ? `Pilih layanan untuk melihat jam yang kosong pada ${dayTitle(date)}.` : "Pilih layanan dan tanggal untuk melihat jam yang kosong."}</p>;
  if (pending || (!s.error && s.asked !== asked)) return <LoadingList rows={2} label="Memuat jam kosong" />;
  const reload = <div><Button type="button" variant="outline" size="sm" onClick={() => { onPick(""); setAgain((x) => x + 1); }}>Muat Ulang Jam</Button></div>;
  if (s.error) return <div className="grid min-w-0 gap-2"><FormNotice answer={s} />{reload}</div>;
  const all = s.slots ?? [];
  const later = from && !early ? all.filter((x) => x.start >= from) : all;
  const slots = later.length > 0 ? later : all;
  if (slots.length === 0) {
    return (
      <div className="grid min-w-0 gap-2" data-slot="slots-full">
        <p role="status" className="m-0">{`Tidak ada jam kosong pada ${dayTitle(date)}.`}</p>
        {s.next && s.next.length > 0 && (
          <div className="grid min-w-0 gap-1">
            <p className={FIELD_HINT}>Tanggal terdekat yang masih ada jam kosong:</p>
            <div className="flex flex-wrap gap-2">
              {s.next.map((x) => <Button key={x.date} type="button" variant="outline" size="sm" onClick={() => onDate(x.date)}>{x.label}</Button>)}
            </div>
          </div>
        )}
        {onFull}
      </div>
    );
  }
  const [, who] = value.split("|");
  const picked = slots.find((x) => x.start === chosen && x.free.some((p) => p.id === who));
  const person = picked?.free.find((p) => p.id === who);
  const missed = Boolean(wanted) && !all.some((x) => x.label === wanted);
  const near = missed && !picked ? (slots.find((x) => x.label > wanted) ?? slots[slots.length - 1]).start : "";
  return (
    <div className="@container grid min-w-0 gap-3">
      {missed && !picked && <p role="status" className="m-0 text-sm">{`Jam ${wanted} tidak cukup untuk layanan ini, atau petugasnya sudah ada janji. Pilih jam lain.`}</p>}
      <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={error && !picked ? `${id}-e` : undefined}>
        <legend className={FIELD_LABEL}>{`Jam kosong ${dayTitle(date)}`}</legend>
        <div ref={box} className={`${HOURS_BOX} @min-[40em]:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]`}>
          {slots.map((x) => {
            const one = x.free.length === 1 ? x.free[0] : null;
            return (
              <label key={x.start} className={CHOICE}>
                <input type="radio" form={form} name="start" value={x === picked ? value : `${x.start}|${x.free[0].id}`} checked={x === picked} data-near={x.start === near || undefined} onChange={() => onPick(`${x.start}|${x.free[0].id}`, x.label)} className="shrink-0" />
                <span className="grid min-w-0">
                  <span className="font-semibold tabular-nums">{x.label}</span>
                  {/* the chosen performer is in the field above; a run-out permit is always said */}
                  {one ? one.name && (!staff || one.permit) && <span className={`text-xs [overflow-wrap:anywhere] ${one.permit ? "text-[var(--warning)]" : "text-muted-foreground"}`}>{`${one.name}${one.permit ? PERMIT_MARK[one.permit] : ""}`}</span>
                    : <span className="text-xs text-muted-foreground">{`${x.free.length} petugas kosong`}</span>}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {error && !picked && <p id={`${id}-e`} className={FIELD_ERROR}><TriangleAlert aria-hidden="true" className="absolute top-px left-0 size-3.5" />{error}</p>}
      {picked && picked.free.length > 1 && (
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className={FIELD_LABEL}>{`Siapa yang mengerjakan jam ${picked.label}?`}</legend>
          <div className="mt-1.5 flex min-w-0 flex-wrap gap-2">
            {picked.free.map((p) => (
              <label key={p.id} className={CHOICE}>
                <input type="radio" name={`${id}-who`} value={p.id} checked={p.id === who} onChange={() => onPick(`${picked.start}|${p.id}`, picked.label)} className="shrink-0" />
                <span className={`min-w-0 text-sm [overflow-wrap:anywhere] ${p.permit ? "text-[var(--warning)]" : ""}`}>{`${p.name || "Petugas"}${p.permit ? PERMIT_MARK[p.permit] : ""}`}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {person?.permit && <PermitWarning invalid={person.permit === "not_valid"} name={person.name || "petugas ini"} date={date} />}
      {slots.length < all.length && <div><Button type="button" variant="outline" size="sm" onClick={() => setEarly(true)}>Tampilkan Jam Sebelumnya</Button></div>}
      {reload}
    </div>
  );
}

// Masukkan ke Daftar Tunggu (PR-81): only the button adds the patient; nothing is sent.
export function WaitlistOffer({ ctx, branch, patient, item, performers = [] }: { ctx: RenderedContext; branch: string; patient: Patient; item: string; performers?: { id: string; name: string }[] }) {
  const { s, pending, n, act, onSubmit } = useSend(waitlistAddAction);
  return (
    <form action={act} onSubmit={onSubmit} aria-label={`Daftar tunggu ${patient.fullName}`} className="grid min-w-0 gap-1">
      <ContextFields ctx={ctx} /><Key key={n} />
      <input type="hidden" name="branch" value={branch} /><input type="hidden" name="patient" value={patient.id} /><input type="hidden" name="item" value={item} />
      {s.ok
        ? <p role="status" className="m-0">{s.ok} <Link href={`/jadwal/tunggu?cabang=${branch}`} className={link}>Buka Daftar Tunggu</Link></p>
        : <><Disclosure summary="Hari dan jam yang diinginkan"><Wishes performers={performers} /></Disclosure><FormNotice answer={s} /><div><Button type="submit" variant="outline" aria-disabled={pending}>Masukkan ke Daftar Tunggu</Button></div></>}
    </form>
  );
}

export function BookForm({ ctx, branch, tz, date, today, services, performers, performer = "", service = "", hour: asked = "", patient, canSearch, register, back, control, after }: {
  ctx: RenderedContext; branch: string; tz: string; date: string; today: string; services: { versionId: string; itemId: string; name: string; dp?: { amount: number; newOnly: boolean } | null }[]; performers: Performer[]; performer?: string; service?: string; hour?: string; // chosen on Jadwal Dokter or Papan
  patient: Patient | null; canSearch: boolean; register: boolean; back: string; after?: { day: string; from: string }; control?: string; // the request of Permintaan Kontrol this booking is for
}) {
  const [picked, setPicked] = useState<Patient | null>(patient);
  const [typed, setTyped] = useState(""); // the search, for a caller who is not found
  const [version, setVersion] = useState(service);
  const [hour, setHour] = useState(asked);
  const [staff, setStaff] = useState(performer);
  const [day, setDay] = useState(date);
  const [start, setStart] = useState("");
  const [fit, setFit] = useState(""); // the hour of several services at once, chosen in FitSlots
  const [channel, setChannel] = useState("");
  // "Facial dan laser sekali datang" (FF-3): up to three more services, each with its own person; the hour is then one where all fit.
  const [more, setMore] = useState<{ key: number; version: string; staff: string; asked: number }[]>([]); // asked: the answer that stood when it was added; its errors are not about this one
  const set = (key: number, x: Partial<{ version: string; staff: string }>) => setMore((all) => all.map((m) => (m.key === key ? { ...m, ...x } : m)));
  const nameOf = (v: string) => services.find((x) => x.versionId === v)?.name ?? "";
  const { s, pending, n, act, onSubmit } = useSend(createAction);
  const e = s.fields ?? {};
  const solved: Record<string, boolean> = { patient: Boolean(picked), version: Boolean(version) && more.every((m) => m.version), start: Boolean(start) };
  // What still has to be chosen, in the order of the page: until then Simpan Janji is off and says so (as on /lead/[id]/janji).
  const todo = [!picked && "pasien", !(version && more.every((m) => m.version)) && "layanan", !(more.length > 0 ? fit : start) && "jam", !channel && "lewat apa janji dibuat"].filter((x) => x !== false);
  const ready = todo.length === 0;
  // Patient, service and slot stand in their own cards above the form and join it by its id, so a refusal can take the user to them.
  const form = useId();
  const item = services.find((x) => x.versionId === version)?.itemId ?? "";
  const dp = more.length === 0 ? services.find((x) => x.versionId === version)?.dp : null; // lazy: several services at once are booked without waiting for a DP (bookTogether)
  // Another service, performer or date has other slots: the chosen one is let go.
  const change = (set: (v: string) => void) => (v: string) => { set(v); setStart(""); };
  const patientCard = (
    <FormSection title="Pasien" stacked>
      {picked ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <PersonCell name={picked.fullName} detail={patientLine(picked)} />
          <input type="hidden" form={form} name="patient" value={picked.id} />
          {canSearch && <Button type="button" variant="outline" size="sm" onClick={() => setPicked(null)}>Ganti Pasien</Button>}
        </div>
      ) : canSearch ? (
        <>
          <div data-slot="field"><input type="hidden" form={form} name="patient" value="" /><FindPatient ctx={ctx} onPick={setPicked} onQuery={setTyped} /></div>
          {register && <CallerForm ctx={ctx} branch={branch} preset={typedPatient(typed)} onPick={setPicked} />}
        </>
      ) : (
        <p className="m-0 text-sm">Buka <Link href="/pasien" className={link}>Daftar Pasien</Link>, pilih pasiennya, lalu tekan Buat Janji di profilnya.</p>
      )}
      {/* the same roles as Cari pasien: front office and Central CS */}
      {picked && canSearch && <ControlChoices key={picked.id} ctx={ctx} branch={branch} patient={picked.id} form={form} preset={picked.id === patient?.id ? control : undefined} answers={n} />}
      {e.patient && !picked && <p className="m-0 text-xs font-medium text-destructive">{e.patient}</p>}
    </FormSection>
  );
  if (services.length === 0) return <div className="grid min-w-0 gap-4">{patientCard}<section className={SURFACE_CARD}><p className="m-0 text-sm">Cabang ini belum menawarkan layanan. Minta Owner atau Admin Pusat mengaturnya di Pengaturan › Data Cabang.</p></section></div>;
  return (
    <FormColumns side={
      <form id={form} action={act} onSubmit={(ev) => (ready ? onSubmit(ev) : ev.preventDefault())} aria-label="Simpan janji" className="grid min-w-0">
        <FormSection title="Detail janji" stacked foot={
          <FormFoot noteId={`${form}-note`} note={ready ? undefined : `Pilih ${todo.length > 1 ? `${todo.slice(0, -1).join(", ")}${todo.length > 2 ? "," : ""} dan ${todo.at(-1)}` : todo[0]} lebih dulu.`}>
            <Button asChild variant="outline"><Link href={back} className="no-underline">Batal</Link></Button>
            <Button type="submit" aria-disabled={pending || !ready} aria-describedby={ready ? undefined : `${form}-note`}>{pending ? "Menyimpan…" : "Simpan Janji"}</Button>
          </FormFoot>
        }>
          <ContextFields ctx={ctx} /><Key key={n} />
          <input type="hidden" name="branch" value={branch} />
          <Field label="Janji dibuat lewat" error={e.channel}>
            {(c) => (
              <FormSelect {...c} name="channel" value={channel} onChange={(x) => setChannel(x.target.value)}>
                <option value="" disabled>Pilih salah satu</option>
                {Object.entries(CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
          {dp && (
            <label className="flex min-w-0 items-start gap-2 text-sm">
              <input key={`${version}|${day === today}`} type="checkbox" name="dp" value="1" defaultChecked={day !== today} className="mt-0.5 size-5 shrink-0" />
              <span className="grid min-w-0 gap-0.5">
                <span className="font-medium">{`Tahan jam sampai DP ${rupiah(dp.amount)} dibayar${dp.newOnly ? " (pasien baru)" : ""}`}</span>
                <span className={FIELD_HINT}>Paling lama 24 jam dan selesai 2 jam sebelum janji. Bila janjinya sebentar lagi, waktunya hanya beberapa menit.</span>
              </span>
            </label>
          )}
          <Field label="Catatan" optional help="Hanya untuk mengatur jadwal. Jangan tulis keluhan atau diagnosis.">{(c) => <input {...c} className={FIELD_INPUT} name="note" maxLength={500} placeholder="Contoh: minta ditelepon dulu" />}</Field>
          <FormNotice answer={s} solved={solved} />
        </FormSection>
      </form>
    }>
      {patientCard}
      <FormSection title="Layanan dan waktu">
        <Field label="Layanan" error={version ? undefined : e.version}>
          {(c) => (
            <div className="grid min-w-0">
              <input type="hidden" form={form} name="version" value={version} />
              <FormCombobox {...c} value={version} onChange={(x) => change(setVersion)(x.target.value)} placeholder="Pilih layanan" searchPlaceholder="Cari layanan…">
                <option value="" disabled>Pilih layanan</option>
                {services.map((x) => <option key={x.versionId} value={x.versionId}>{x.name}</option>)}
              </FormCombobox>
            </div>
          )}
        </Field>
        {performers.length > 0 && (
          <Field label="Petugas" help={picked && version ? <LastWith ctx={ctx} branch={branch} patient={picked.id} version={version} staff={staff} onPick={change(setStaff)} /> : undefined}>
            {(c) => (
              <FormSelect {...c} value={staff} onChange={(x) => change(setStaff)(x.target.value)}>
                <option value="">Siapa saja yang tersedia</option>
                {performers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </FormSelect>
            )}
          </Field>
        )}
        {more.map((m, i) => (
          <Fragment key={m.key}>
            <Field label={`Layanan ${i + 2}`} error={m.version || m.asked === n ? undefined : e.version}>
              {(c) => (
                <div className="flex min-w-0 items-start gap-1">
                  <div className="grid min-w-0 flex-1">
                    <FormCombobox {...c} value={m.version} onChange={(x) => set(m.key, { version: x.target.value })} placeholder="Pilih layanan" searchPlaceholder="Cari layanan…">
                      <option value="" disabled>Pilih layanan</option>
                      {services.map((x) => <option key={x.versionId} value={x.versionId}>{x.name}</option>)}
                    </FormCombobox>
                  </div>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Hapus layanan ${i + 2}`} onClick={() => setMore((all) => all.filter((x) => x.key !== m.key))}><X aria-hidden="true" /></Button>
                </div>
              )}
            </Field>
            {performers.length > 0 && <Field label={`Petugas layanan ${i + 2}`} help={picked && m.version ? <LastWith ctx={ctx} branch={branch} patient={picked.id} version={m.version} staff={m.staff} onPick={(id) => set(m.key, { staff: id })} /> : undefined}>
              {(c) => (
                <FormSelect {...c} value={m.staff} onChange={(x) => set(m.key, { staff: x.target.value })}>
                  <option value="">Siapa saja yang tersedia</option>
                  {performers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </FormSelect>
              )}
            </Field>}
          </Fragment>
        ))}
        {version && more.length < 3 && (
          <div><Button type="button" variant="outline" size="sm" onClick={() => { setMore((all) => [...all, { key: (all[all.length - 1]?.key ?? 0) + 1, version: "", staff: "", asked: n }]); setStart(""); }}><Plus aria-hidden="true" />Tambah Layanan di Kedatangan Ini</Button></div>
        )}
        {more.length > 0 && <input type="hidden" form={form} name="services" value={more.every((m) => m.version) && version ? "all" : "incomplete"} />}
        <Field label="Tanggal">{(c) => <FormDatePicker {...c} min={today} value={day} onChange={(x) => change(setDay)(x.target.value)} />}</Field>
        {picked && version && day && <EarlyNotice ctx={ctx} patient={picked.id} version={version} date={day} today={today} />}
        <FormRow label="Jam">
          {/* the id: "Pilih slot." in the refusal leads here while no slot is listed yet */}
          <div id="start" tabIndex={-1} className="min-w-0 scroll-mt-20 rounded-lg focus-visible:outline-2 focus-visible:outline-ring">
            {more.length > 0 ? (more.every((m) => m.version) && version
              ? <FitSlots onStart={setFit} form={form} ctx={ctx} branch={branch} tz={tz} date={day} onDate={change(setDay)} answers={n} error={e.start} wanted={hour}
                  wishes={[{ version, staff }, ...more].map((m) => ({ id: m.version, name: nameOf(m.version), versionId: m.version, staff: m.staff }))} />
              : <p className={FIELD_HINT}>Pilih layanan berikutnya untuk melihat jam yang cukup untuk semuanya.</p>) :
            <Slots form={form} ctx={ctx} branch={branch} tz={tz} version={version} staff={staff} date={day} value={start} wanted={hour} onPick={(v, h) => { setStart(v); if (h) setHour(h); }} onDate={change(setDay)}
              from={day === after?.day ? after.from : undefined} answers={n} error={e.start} onFull={picked && item ? <WaitlistOffer ctx={ctx} branch={branch} patient={picked} item={item} performers={performers} /> : undefined} />}
          </div>
        </FormRow>
      </FormSection>
    </FormColumns>
  );
}

export function ConfirmForm({ ctx, id }: { ctx: RenderedContext; id: string }) {
  const { s, pending, n, act, onSubmit } = useSend(confirmAction);
  return (
    <form action={act} onSubmit={onSubmit} aria-label="Konfirmasi kedatangan" className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="id" value={id} /><input type="hidden" name="page" value="1" />
      <Button type="submit" aria-disabled={pending}><CalendarCheck aria-hidden="true" />Konfirmasi Kedatangan</Button>
      <FormNotice answer={s} />
    </form>
  );
}

// Konfirmasi on a row of Booking Online Masuk: the row leaves the list, so the page says what happened.
// `day`: the list Besok of that day, to go back to; without it Booking Online Masuk.
export function RowConfirm({ ctx, id, branch, label, day }: { ctx: RenderedContext; id: string; branch: string; label: string; day?: string }) {
  const { s, pending, n, act, onSubmit } = useSend(confirmAction);
  return (
    <form action={act} onSubmit={onSubmit} aria-label={`Konfirmasi ${label}`} className="grid min-w-0 justify-items-end gap-1">
      <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="id" value={id} /><input type="hidden" name="cabang" value={branch} /><input type="hidden" name="page" value={day ? "besok" : "online"} />{day && <input type="hidden" name="dari" value={day} />}
      <Button type="submit" variant="outline" size="sm" aria-disabled={pending}>Konfirmasi<span className="sr-only">{` ${label}`}</span></Button>
      <FormNotice answer={s} />
    </form>
  );
}
// Tidak Diangkat: a call before the appointment that nobody answered. `seen`: the calls this row shows.
export function RowUnanswered({ ctx, id, label, seen }: { ctx: RenderedContext; id: string; label: string; seen: number }) {
  const { s, pending, n, act, onSubmit } = useSend(unansweredAction);
  return (
    <form action={act} onSubmit={onSubmit} aria-label={`Tidak diangkat ${label}`} className="grid min-w-0 justify-items-end gap-1">
      <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="id" value={id} /><input type="hidden" name="seen" value={seen} />
      <Button type="submit" variant="ghost" size="sm" aria-disabled={pending}>Tidak Diangkat<span className="sr-only">{` ${label}`}</span></Button>
      {s.error ? <FormNotice answer={s} /> : <span role="status" className="sr-only">{s.ok}</span>}
    </form>
  );
}

// The changes of an appointment on its calendar row: Konfirmasi is the row's button; the "..." menu holds the rest. Tandai Tidak Datang asks
// first and is made here; Ubah Jadwal and Batalkan open the appointment's page, which shows what happens to the DP first. `children`: the
// row's own button (Buka), for a row with nothing to confirm.
export function RowChanges({ ctx, id, state, label, noShowReady, noShowLabel, ask, children }: {
  ctx: RenderedContext; id: string; state: string; label: string; noShowReady: boolean; noShowLabel: string; ask: string; children: React.ReactNode;
}) {
  const c = useSend(confirmAction);
  const x = useSend(noShowAction);
  const [asking, setAsking] = useState(false);
  const more = useRef<HTMLButtonElement>(null); // a dialog opened from the menu gives the focus back to it
  if (state !== "booked" && state !== "confirmed") return children;
  const of = <span className="sr-only">{` ${label}`}</span>;
  return (
    <div className="grid min-w-0 justify-items-end gap-2">
      {/* its own width: in a table the column makes room for it, and it never lies over the state beside it */}
      <div className="flex w-max items-center justify-end gap-2">
        {state === "booked" ? (
          <form action={c.act} onSubmit={c.onSubmit} aria-label={`Konfirmasi ${label}`}>
            <ContextFields ctx={ctx} /><Key key={c.n} /><input type="hidden" name="id" value={id} />
            <Button type="submit" variant="outline" size="sm" aria-disabled={c.pending}>Konfirmasi</Button>
          </form>
        ) : children}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={more} variant="ghost" size="icon-sm" aria-label={`Aksi lain untuk ${label}`}><Ellipsis aria-hidden="true" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-48 max-w-[min(20rem,calc(100vw-2rem))]">
            {/* a confirmed row has Buka beside this menu */}
            {state === "booked" && <DropdownMenuItem asChild><Link href={`/jadwal/${id}`} className="no-underline"><CalendarDays aria-hidden="true" />Buka Janji{of}</Link></DropdownMenuItem>}
            <DropdownMenuItem asChild><Link href={`/jadwal/${id}?aksi=ubah`} className="no-underline"><CalendarClock aria-hidden="true" />Ubah Jadwal{of}</Link></DropdownMenuItem>
            <DropdownMenuItem disabled={!noShowReady} onSelect={() => setAsking(true)}><UserX aria-hidden="true" />Tandai Tidak Datang</DropdownMenuItem>
            {!noShowReady && <p className={`${FIELD_HINT} px-2 pb-1.5`}>{`Tidak Datang tersedia mulai ${noShowLabel}.`}</p>}
            <DropdownMenuItem asChild variant="destructive"><Link href={`/jadwal/${id}?aksi=batal`} className="no-underline"><CalendarX aria-hidden="true" />Batalkan{of}</Link></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <FormNotice answer={c.s} />
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent onCloseAutoFocus={() => more.current?.focus()}>
          <form action={x.act} onSubmit={x.onSubmit} aria-label={`Tidak datang ${label}`} className="grid min-w-0 gap-4">
            <ContextFields ctx={ctx} /><Key key={x.n} /><input type="hidden" name="id" value={id} />
            <AlertDialogHeader>
              <AlertDialogTitle>Tandai Tidak Datang</AlertDialogTitle>
              <AlertDialogDescription>{ask}</AlertDialogDescription>
            </AlertDialogHeader>
            <FormNotice answer={x.s} />
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <Button type="submit" variant="destructive" aria-disabled={x.pending}>{x.pending ? "Menyimpan…" : "Ya, Tandai Tidak Datang"}</Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function NoShowForm({ ctx, id, ask }: { ctx: RenderedContext; id: string; ask: string }) {
  const { s, pending, n, act, onSubmit } = useSend(noShowAction);
  return (
    <form action={act} onSubmit={onSubmit} aria-label="Tandai tidak datang" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="id" value={id} /><input type="hidden" name="page" value="1" />
      <ConfirmSubmit key={`q${n}`} label="Tandai Tidak Datang" variant="outline" pending={pending} ask={ask} />
      <FormNotice answer={s} />
    </form>
  );
}

// Ubah Jadwal: the new slot, then what the change does to the DP, then save.
export function MoveForm({ ctx, id, branch, tz, versionId, performerId, performers, date, today, shown: own, depositText: ownText, clinicNote, byClinic, price, back, asal, away }: {
  ctx: RenderedContext; id: string; branch: string; tz: string; versionId: string; performerId: string; performers: Performer[]; date: string; today: string;
  shown: DepositResult; depositText: string; clinicNote: string | null; byClinic: { shown: DepositResult; text: string } | null; price?: { patient: string | null; clinic: string | null }; back: string; asal?: string; away?: string;
}) {
  // The clinic asks for the move (owner and manager; rulebook 4): the DP is never forfeited, whatever the hour.
  const [cause, setCause] = useState(away && byClinic ? "klinik" : "pasien"); // `away`: opened from Janji Terdampak, so the clinic asks
  const clinic = cause === "klinik" && byClinic !== null;
  const shown = clinic ? byClinic.shown : own;
  const depositText = clinic ? byClinic.text : ownText;
  // A performer who left the branch has no slot there, one who is away should get none: start from anyone available.
  const [staff, setStaff] = useState(!asal?.startsWith("tenaga:") && performers.some((p) => p.id === performerId) ? performerId : "");
  const [day, setDay] = useState(date < today ? today : date);
  const [start, setStart] = useState("");
  const { s, pending, n, act, onSubmit } = useSend(rescheduleAction);
  const form = useId();
  const change = (set: (v: string) => void) => (v: string) => { set(v); setStart(""); };
  return (
    <FormSection id="ubah" title="Ubah Jadwal" description="Pilih tanggal dan jam yang baru.">
      <Field label="Petugas">
        {(c) => (
          <FormSelect {...c} value={staff} onChange={(x) => change(setStaff)(x.target.value)}>
            {performers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="">Siapa saja yang tersedia</option>
          </FormSelect>
        )}
      </Field>
      <Field label="Tanggal baru">{(c) => <FormDatePicker {...c} min={today} value={day} onChange={(x) => change(setDay)(x.target.value)} />}</Field>
      <FormRow label="Jam baru">
        <Slots form={form} moving={id} ctx={ctx} branch={branch} tz={tz} version={versionId} staff={staff} date={day} value={start} onPick={setStart} onDate={change(setDay)} answers={n} error={s.fields?.start} />
      </FormRow>
      <form id={form} action={act} onSubmit={onSubmit} aria-label="Ubah jadwal" className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="id" value={id} /><input type="hidden" name="page" value="1" />
        {asal && <input type="hidden" name="asal" value={asal} />}
        <input type="hidden" name="shown" value={shown} />
        {byClinic && (
          <FormRow label="Diubah karena">
            <FormSegmented name="cause" value={cause} onValueChange={setCause} aria-label="Diubah karena" options={[{ value: "pasien", label: "Permintaan pasien" }, { value: "klinik", label: "Kendala klinik" }]} />
          </FormRow>
        )}
        {clinic && <Field label="Alasan perubahan" error={s.fields?.reason}>{(c) => <input {...c} className={FIELD_INPUT} name="reason" defaultValue={away} required minLength={3} maxLength={500} placeholder="Contoh: dokter berhalangan" />}</Field>}
        {(clinic ? price?.clinic : price?.patient) && <p data-slot="price-effect" role="note" className="m-0 rounded-lg border border-border bg-muted/40 p-3 text-sm [overflow-wrap:anywhere]">{clinic ? price!.clinic : price!.patient}</p>}
        <DepositEffect shown={shown}>{depositText}</DepositEffect>
        {clinicNote && !clinic && <p className="m-0 text-sm">{clinicNote}</p>}
        <FormNotice answer={s} />
        <FormFoot>
          <Button asChild variant="outline"><Link href={back} className="no-underline">Batal</Link></Button>
          {shown === "forfeited"
            ? <ConfirmSubmit key={`q${n}`} label="Simpan Jadwal Baru" pending={pending} ask={`${depositText} Tetap ubah jadwal?`} />
            : <Button type="submit" aria-disabled={pending}>{pending ? "Menyimpan…" : "Simpan Jadwal Baru"}</Button>}
        </FormFoot>
      </form>
    </FormSection>
  );
}

function DepositEffect({ shown, children }: { shown: DepositResult; children: React.ReactNode }) {
  return (
    <div data-slot="deposit-effect" data-result={shown} className={`grid min-w-0 gap-0.5 rounded-lg border p-3 text-sm ${shown === "forfeited" ? "border-destructive/30 bg-danger-soft/55" : "border-border bg-muted/40"}`}>
      <span className="font-semibold">Yang terjadi pada DP</span>
      <span className="[overflow-wrap:anywhere]">{whole(children)}</span>
    </div>
  );
}

// Batalkan: who caused it decides the DP (BILL-13, PR-22). Clinic cause: owner and manager only (0159); the other roles cancel on the
// patient's request and are told to ask the manager when the clinic is the cause.
export function CancelForm({ ctx, id, clinic, shown, clinicShown, visited, depositText, held, amountText, back }: {
  ctx: RenderedContext; id: string; clinic: boolean; shown: DepositResult; clinicShown: DepositResult; visited: boolean; depositText: string; held: { id: string; paidBy: string; inDrawer: boolean } | null; amountText: string; back: string;
}) {
  const [cause, setCause] = useState(clinic ? "" : "pasien");
  const [way, setWay] = useState("tunggu");
  const { s, pending, n, act, onSubmit } = useSend(cancelAction);
  const byClinic = cause === "klinik" || cause === "dokter";
  const effect: DepositResult = byClinic ? clinicShown : shown; // the clinic's cause never forfeits: the patient chooses (0262)
  const ways = held ? dpBack(held.paidBy, held.inDrawer) : []; // none: paid from the balance, so it goes back there
  const refund = byClinic && way === "refund" && ways.length > 0;
  const result = !byClinic ? depositText : clinicShown === "none" ? "Tidak ada DP yang ditahan untuk janji ini."
    : refund ? `${amountText} dikembalikan ke pasien dan keluar dari kas cabang sekarang.`
    : clinicShown === "waiting" && way === "tunggu" ? `${amountText} ditahan dan tidak hangus. Tanyakan ke pasien: masuk saldo atau uang kembali, lalu catat di Kasir, DP Perlu Diputuskan.`
    : `${amountText} masuk saldo pasien. DP tidak hangus karena bukan pasien yang membatalkan.`;
  return (
    <form action={act} onSubmit={onSubmit} aria-label="Batalkan janji" className="grid min-w-0">
      <FormSection id="batal" title="Batalkan Janji" description={clinic ? undefined : shown === "waiting" ? "Petugasnya diganti atau tidak ada, jadi DP pasien tidak hangus." : "Pembatalan atas permintaan pasien. Bila klinik yang berhalangan, minta manajer cabang membatalkannya agar DP pasien tidak hangus."} foot={
        <FormFoot>
          <Button asChild variant="outline"><Link href={back} className="no-underline">Lihat Janji</Link></Button>
          <ConfirmSubmit key={`q${n}`} label={refund ? "Batalkan & Kembalikan DP" : "Batalkan Janji"} pending={pending}
            ask={(f) => (String(f.get("cause") ?? "") && String(f.get("reason") ?? "").trim().length >= 3 && (!refund || f.get("method")) ? `${result} Lanjut batalkan janji ini?` : null)} />
        </FormFoot>
      }>
        <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="id" value={id} /><input type="hidden" name="page" value="1" />
        {clinic ? (
          <FormRow label="Dibatalkan karena">
            <FormSegmented name="cause" value={cause} onValueChange={setCause} allowEmpty required aria-label="Dibatalkan karena"
              options={[...(visited ? [] : [{ value: "pasien", label: "Permintaan pasien" }]), { value: "klinik", label: "Kendala klinik" }, { value: "dokter", label: "Keputusan dokter" }]} />
          </FormRow>
        ) : <input type="hidden" name="cause" value="pasien" />}
        {byClinic && ways.length > 0 && (
          <FormRow label="DP pasien">
            <FormSegmented name="dp" value={way} onValueChange={setWay} aria-label="DP pasien"
              options={[{ value: "tunggu", label: "Pasien belum memilih" }, { value: "saldo", label: "Masuk saldo pasien" }, { value: "refund", label: "Dikembalikan (pasien minta)" }]} />
            {held && way === "saldo" && <input type="hidden" name="deposit" value={held.id} />}
          </FormRow>
        )}
        {refund && held && (
          <FormRow label="Cara pengembalian">
            <input type="hidden" name="deposit" value={held.id} />
            <FormSegmented name="method" allowEmpty required aria-label="Cara pengembalian" options={ways} />
            {held.paidBy === "cash" && !held.inDrawer && <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{DP_NOT_IN_DRAWER}</p>}
          </FormRow>
        )}
        <input type="hidden" name="shown" value={effect} />
        <Field label="Alasan pembatalan" error={s.fields?.reason}>{(c) => <input {...c} className={FIELD_INPUT} name="reason" maxLength={500} placeholder={cause === "klinik" ? "Contoh: dokter berhalangan" : cause === "dokter" ? "Contoh: jadwal digeser atas saran dokter" : "Contoh: pasien berhalangan"} />}</Field>
        {(cause || s.error) && <div className="grid min-w-0 gap-3">{cause && <DepositEffect shown={effect}>{result}</DepositEffect>}<FormNotice answer={s} /></div>}
      </FormSection>
    </form>
  );
}
