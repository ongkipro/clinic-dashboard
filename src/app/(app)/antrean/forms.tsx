"use client";
// Antrean forms (UX-6 ▸ Antrean, PR-71, T-048). Every write form posts its rendered context (HYG-009 B2-1)
// and a per-mount idempotency key (a retry replays; a remount after an answer gets a new key). The search
// is a POST (the query never goes into a URL); the pairing link is shown once in this answer only.
import { cn } from "cn";
import { ClipboardList, DoorOpen, ExternalLink, MonitorPlay, SkipForward, Stethoscope, Undo2, UserRound } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { useAnnounce } from "../../../components/ui/announcer";
import { PersonCell } from "../../../components/templates/person";
import type { HeaderLink } from "../../../components/templates/header-menu";
import { RowMenu } from "../../../components/templates/rows";
import { useWorked, WorkedStep } from "../../../components/templates/worked-row";
import { Button, buttonVariants } from "../../../components/ui/button";
import { CopyText } from "../../../components/ui/copy-text";
import { DropdownMenuItem } from "../../../components/ui/dropdown-menu";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type Booking, callAction, type FindState, findPatientAction, pairAction, purposeAction, type QueueState, revokeAction, skipAction, walkInAction } from "./actions";
import { FormCombobox, FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { ConfirmSubmit } from "../kasir/confirm";
import { useCancelArrival } from "../hari-ini/cancel-arrival";
import { useDoctorSheet } from "../pemeriksaan/doctor-forms";
import type { DoctorChoice } from "../../../modules/visits/doctor";
import { CallAgain } from "./call-again";
import { FormNotice } from "../../../components/ui/form-notice";
import { SearchInput } from "../../../components/ui/search-input";
import { Key } from "../../../components/ui/form-key";
import type { Patient } from "../jadwal/forms";
import { CallerForm, typedPatient } from "../jadwal/baru/caller-form";
import { WaitlistOffer } from "../jadwal/waitlist-offer";
import { MORE_PATIENTS } from "../../../components/patients/label";
import { phoneHint } from "../../../modules/patients/normalise";
import { ArrivalBadges } from "./badges";
import type { Service } from "./data";
import { placeText, usePlaces, WalkInPlaces } from "./places";
import { PURPOSE, purposeNow, time, roomShort } from "./labels";

const input = FIELD_INPUT;
const small = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");
const hintCls = "m-0 text-xs text-muted-foreground";

function Branch({ branch }: { branch: string | null }) {
  return branch ? <input type="hidden" name="branch" value={branch} /> : null;
}

// Pasien Datang tanpa janji: search an existing patient, then open a walk-in visit with the next number. `focus`: the quick action
// (/antrean?aksi=datang) lands with the search field focused. `register`: the branch, for the roles that register somebody new here with four
// data (jadwal/baru/caller-form.tsx) and gives the number in the same press; the rest is asked while the patient waits (Lengkapi Data, from the badge under the number).
export function WalkIn({ ctx, branch, focus = false, register = null, services = [], place, tz }: { ctx: RenderedContext; branch: string | null; focus?: boolean; register?: string | null; services?: Service[]; place: string; tz: string }) {
  const [f, find, finding] = useActionState<FindState, FormData>(findPatientAction, {});
  const [s, act, pending] = useActionState<QueueState, FormData>(walkInAction, {});
  const [picked, setPicked] = useState({ value: "", at: 0 });
  const purpose = purposeNow(picked, s.given);
  // FF-4: a service chosen for this patient gets a real time, person and room; the choice goes with the number, as Keperluan does.
  const [wish, setWish] = useState({ value: "", at: 0 });
  const service = services.find((x) => x.versionId === purposeNow(wish, s.given));
  const found = usePlaces(ctx, place, tz, service?.versionId ?? "", s.n ?? 0);
  const [slot, setSlot] = useState("");
  const offer = service && found.places ? found.places.offers.find((o) => `${o.startsAt.toISOString()}|${o.staffId}` === slot) ?? found.places.offers[0] : undefined;
  const full = service && found.places && found.places.offers.length === 0 ? found.places : null;
  const [fresh, setFresh] = useState<{ patient: Patient; after: FindState; now: boolean } | null>(null); // until the next search; now: saved a moment ago, so the number follows by itself
  const [registering, setRegistering] = useState(false);
  const added = fresh && fresh.after === f ? fresh.patient : null;
  const matches = added ? [added] : f.matches;
  // whose number this is: the list of matches may show the next patient already
  const arrived = matches?.find((m) => m.id === s.arrived?.patient)?.fullName ?? `Nomor ${s.number}`;
  const id = useId();
  // Simpan dan Beri Nomor: the form of the new patient's row is sent once, with its own key, so whatever goes wrong leaves the usual row and button. A service without
  // a free place, or whose places cannot be read, waits for the desk's choice.
  const row = useRef<HTMLFormElement>(null);
  const numbered = useRef<string | null>(null);
  const waiting = Boolean(service && !found.places && !found.error), decide = Boolean(full || (service && found.error));
  const auto = added && fresh?.now ? added.id : null;
  useEffect(() => {
    if (!auto || waiting || numbered.current === auto) return;
    numbered.current = auto;
    if (!decide) row.current?.requestSubmit();
  }, [auto, waiting, decide]);
  return (
    <div className="grid min-w-0 gap-3">
      <form action={find} aria-label="Cari pasien" className="grid w-full min-w-0 gap-2">
        <ContextFields ctx={ctx} />
        <label htmlFor={id} className={FIELD_LABEL}>Cari pasien (nama, No. RM atau nomor HP)</label>
        <div className="flex min-w-0 flex-wrap gap-2">
          <SearchInput id={id} name="q" wrapperClassName="flex-1 basis-56" defaultValue={f.q ?? ""} placeholder="Nama, No. RM, atau HP" autoComplete="off" autoFocus={focus} />
          <Button type="submit" variant="outline" aria-disabled={finding}>Cari</Button>
        </div>
        <FormNotice answer={f} />
      </form>
      {((matches && matches.length > 0) || registering) && (
        <div className="grid w-full min-w-0 gap-3 @t3/page:grid-cols-2">
        {services.length > 0 && <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-v`} className={FIELD_LABEL}>Layanan (boleh dikosongkan)</label>
          <FormCombobox id={`${id}-v`} value={service?.versionId ?? ""} onChange={(e) => setWish({ value: e.target.value, at: s.n ?? 0 })} searchPlaceholder="Cari layanan…">
            <option value="">Belum tahu</option>
            {services.map((x) => <option key={x.versionId} value={x.versionId}>{x.name}</option>)}
          </FormCombobox>
        </div>}
        {!service && <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-p`} className={FIELD_LABEL}>Keperluan (boleh dikosongkan)</label>
          <FormSelect id={`${id}-p`} value={purpose} onValueChange={(value) => setPicked({ value, at: s.n ?? 0 })}>
            <option value="">Tidak diisi</option>
            {Object.entries(PURPOSE).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </FormSelect>
        </div>}
        {service && <div className="min-w-0 @t3/page:col-span-2"><WalkInPlaces state={found} tz={tz} picked={offer} onPick={setSlot} /></div>}
        </div>
      )}
      {matches && (matches.length === 0
        ? <p role="status" className={hintCls}>{`Tidak ada pasien yang cocok.${phoneHint(f.q ?? "")}`}</p>
        : (
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0" aria-label="Hasil pencarian">
            {matches.map((m) => (
              <li key={m.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3">
                <PersonCell name={m.fullName} detail={`${m.mrn} · lahir ${m.birthYear}${m.maskedPhone ? ` · ${m.maskedPhone}` : ""}`} />
                {m.id === s.booking?.patient && <BookedToday b={s.booking} branch={branch} />}
                {/* once she has her number there is nothing left to register */}
                {!(s.number && s.arrived?.patient === m.id) && <form ref={m.id === added?.id ? row : undefined} action={act} key={`w${s.n ?? 0}-${m.id}`} aria-label={`Daftarkan kunjungan ${m.fullName}`} className="flex min-w-0 flex-wrap gap-2">
                  <ContextFields ctx={ctx} /><Key /><Branch branch={branch} /><input type="hidden" name="patient" value={m.id} /><input type="hidden" name="purpose" value={service ? "" : purpose} />
                  {service && offer && <><input type="hidden" name="version" value={service.versionId} /><input type="hidden" name="at" value={place} /><input type="hidden" name="place" value={`${offer.startsAt.toISOString()}|${offer.staffId}`} /><input type="hidden" name="tz" value={tz} /><input type="hidden" name="with" value={placeText(offer)} /></>}
                  {full && <Link className={small} href={`/jadwal/baru?cabang=${place}&pasien=${m.id}&layanan=${service!.versionId}${full.later[0] ? `&tanggal=${new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(full.later[0])}` : ""}`}>Buat Janji</Link>}
                  {service && !offer && !full
                    ? <Button type="button" variant="outline" aria-disabled>{found.error ? "Waktu belum bisa dimuat" : "Mencari waktu…"}</Button>
                    : <Button type="submit" variant="outline" aria-disabled={pending}>{offer ? `Catat Datang, Mulai ${time(offer.startsAt, tz)}` : full ? "Daftarkan Tanpa Waktu" : "Daftarkan Kunjungan"}</Button>}
                  {/* separate=1 travels with the confirmed "Ya" press only, never with Daftarkan Kunjungan. */}
                  {m.id === s.booking?.patient && (
                    <ConfirmSubmit label="Buka kunjungan terpisah" variant="outline" pending={pending} name="separate" value="1"
                      ask={`Pasien ini punya janji jam ${s.booking.time}. Kunjungan terpisah tidak memakai janji atau DP itu, dan janjinya tetap terbuka. Lanjutkan?`} />
                  )}
                </form>}
                {full && !(s.number && s.arrived?.patient === m.id) && <WaitlistOffer ctx={ctx} branch={place} patient={m} item={service!.itemId} />}
              </li>
            ))}
          </ul>
        ))}
      {!added && f.more && <p className={hintCls}>{MORE_PATIENTS}</p>}
      {s.number && <p role="status" className="m-0 text-2xl font-bold text-[var(--success)]">{`Nomor antrean ${s.number}`}{s.starts && <span className="block text-sm font-medium text-foreground">{s.starts}</span>}</p>}
      {s.number && s.arrived && (
        <div className="grid min-w-0 gap-1">
          {s.arrived.missing.length > 0 && <p className="m-0 text-sm">{`${arrived} · Belum diisi: ${s.arrived.missing.join(", ")}. Tanyakan sekarang.`}</p>}
          <ArrivalBadges patientId={s.arrived.patient} name={arrived} missing={s.arrived.missing} complaint={s.arrived.complaint} pack={s.arrived.pack} openPack={s.arrived.openPack} />
        </div>
      )}
      {s.error && <FormNotice answer={s} />}
      {register && (!added || s.arrived?.patient === added.id) && <CallerForm key={added?.id} ctx={ctx} branch={register} here preset={typedPatient(f.q)} onOpen={setRegistering} onPick={(patient, now) => { setRegistering(false); setFresh({ patient, after: f, now }); }} />}
    </div>
  );
}

// HYG-AUDIT-117: the refused walk-in's booking of today, in the patient's row: check it in on Hari Ini, or from when that opens.
function BookedToday({ b, branch }: { b: Booking; branch: string | null }) {
  return (
    <div className="grid w-full min-w-0 content-start justify-items-start gap-2 text-sm">
      <p className="m-0 [overflow-wrap:anywhere]">{`Punya janji hari ini jam ${b.time} (${b.service}).`}</p>
      {b.open
        ? <Link className={small} href={branch ? `/hari-ini?cabang=${branch}` : "/hari-ini"}>Pasien Datang untuk janji ini</Link>
        : <p className="m-0">{`Pasien Datang untuk janji ini baru bisa mulai jam ${b.from}.`}</p>}
    </div>
  );
}

// `room`: where the ticket was last called; Panggil Ulang starts there, not on the first room (HYG-AUDIT-88, UIA-03). The step of the row is
// Panggil; Lewati stands behind "...". Who is being served needs no call: the room and Panggil Ulang come from "..." when she moves to another
// room. The row keeps its place with the answer (templates/worked-row.tsx), so a success is only read aloud.
// `seen`: the call this row shows; one made since by somebody else is asked first (0673). `doctor`: she still goes to one, and there are several to choose from.
// `ask`: a walk-in nobody serves yet, whose Keperluan can still be set or changed.
export function TicketActions({ ctx, ticket, visit, patient, label, rooms, room, state, branch = null, seen, doctor, ask, links = [] }: {
  ctx: RenderedContext; ticket: string; visit: string; patient: string; label: string; rooms: { id: string; name: string; booked?: boolean }[]; room: string | null; state: string; branch?: string | null; seen?: { at: string | null; room: string | null };
  doctor?: { now: { id: string; name: string } | null; doctors: DoctorChoice[] }; ask?: { visit: string; purpose: string | null }; links?: HeaderLink[];
}) {
  const announce = useAnnounce();
  const worked = useWorked();
  const [c, call, pc] = useActionState<QueueState, FormData>(async (prev, f) => {
    const r = await callAction(prev, f);
    if (r.ok) {
      worked("Dipanggil");
      announce(`Nomor ${label} dipanggil ke ${rooms.find((x) => x.id === f.get("room"))?.name ?? "ruang"}.`);
    }
    return r;
  }, {});
  const [k, skip, pk] = useActionState<QueueState, FormData>(async (prev, f) => {
    const r = await skipAction(prev, f);
    if (r.ok) {
      worked("Dilewati");
      announce(`Nomor ${label} dilewati.`);
    }
    return r;
  }, {});
  const [asking, setAsking] = useState(false);
  const [w, purpose, pw] = useActionState<QueueState, FormData>(async (prev, f) => {
    const r = await purposeAction(prev, f);
    if (r.ok) {
      setAsking(false);
      announce(`Keperluan ${label}: ${PURPOSE[String(f.get("purpose"))] ?? "tidak diisi"}.`);
    }
    return r;
  }, {});
  const skipping = useRef<HTMLFormElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [moving, setMoving] = useState(false);
  const canUndo = state === "waiting" || state === "called" || state === "skipped";
  const back = () => menu.current?.querySelector<HTMLElement>("[aria-haspopup=menu]") ?? null;
  const cancel = useCancelArrival({ ctx, id: visit, label, back });
  const whose = useDoctorSheet({ ctx, visit, name: label, doctor: doctor?.now ?? null, doctors: doctor?.doctors ?? [], back });
  const shown = { ticket, seen_at: seen?.at ?? "", seen_room: seen?.room ?? "", ...(branch && { branch }) };
  const step = state !== "serving" || moving;
  const id = useId();
  if (state === "done") return null;
  const again = state === "called" || state === "serving";
  return (
    <div className={cn("grid max-w-full min-w-0 gap-2", step && "w-[27rem] @min-[58em]:w-auto")}>
      {/* one row: the room, the button, "..."; with large text the room takes a line of its own */}
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        {!step ? null : rooms.length > 0 ? (
          <form action={call} key={`c${c.n ?? 0}`} aria-label={`Panggil ${label}`} className="flex min-w-0 flex-[1_1_16rem] flex-wrap items-center justify-end gap-2">
            <ContextFields ctx={ctx} /><Key />{Object.entries(shown).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <div className="flex min-w-0 flex-[1_1_9rem] items-center gap-2 @min-[58em]:w-[16em]">
              <label htmlFor={id} className={`${hintCls} @max-[58em]:sr-only`}>Ruang</label>
              <div className="grid min-w-0 flex-1"><FormSelect id={id} name="room" defaultValue={room ?? undefined}>{rooms.map((r) => <option key={r.id} value={r.id}>{`${roomShort(r.name)}${r.booked ? " · Dipesan untuk janji ini" : ""}`}</option>)}</FormSelect></div>
            </div>
            {/* one width for Panggil, its result and Panggil Ulang, so nothing beside it moves */}
            <WorkedStep><Button type="submit" variant="outline" className="min-w-[8.5rem]" aria-disabled={pc}>{pc ? "Memanggil…" : again ? "Panggil Ulang" : "Panggil"}</Button></WorkedStep>
          </form>
        ) : <p className={hintCls}>Belum ada ruang untuk memanggil. Minta Owner atau Admin Pusat menambahkannya di Pengaturan › Data Cabang.</p>}
        <div ref={menu} className="contents">
          <RowMenu label={`Aksi lain untuk ${label}`} links={[{ label: "Buka Data Pasien", href: `/pasien/${patient}`, icon: <UserRound />, record: true }, ...links]}>
            {state !== "skipped" && state !== "serving" && <DropdownMenuItem disabled={pk} onSelect={() => skipping.current?.requestSubmit()}><SkipForward aria-hidden="true" />Lewati</DropdownMenuItem>}
            {!step && rooms.length > 0 && <DropdownMenuItem onSelect={() => setMoving(true)}><DoorOpen aria-hidden="true" />Panggil ke Ruang Lain</DropdownMenuItem>}
            {doctor && <DropdownMenuItem onSelect={whose.open}><Stethoscope aria-hidden="true" />Atur Dokter</DropdownMenuItem>}
            {ask && <DropdownMenuItem onSelect={() => setAsking(true)}><ClipboardList aria-hidden="true" />{ask.purpose ? "Ubah Keperluan" : "Isi Keperluan"}</DropdownMenuItem>}
            {canUndo && <DropdownMenuItem onSelect={cancel.open}><Undo2 aria-hidden="true" />Batalkan Kedatangan</DropdownMenuItem>}
          </RowMenu>
        </div>
        {canUndo && cancel.question}
        {doctor && whose.sheet}
        <form ref={skipping} action={skip} key={`s${k.n ?? 0}`} aria-label={`Lewati ${label}`} hidden>
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="ticket" value={ticket} />
        </form>
      </div>
      {ask && asking && (
        <form action={purpose} aria-label={`Keperluan ${label}`} className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <ContextFields ctx={ctx} /><Key key={w.n ?? 0} /><input type="hidden" name="visit" value={ask.visit} />
          <label htmlFor={`${id}-k`} className={hintCls}>Keperluan</label>
          <div className="grid min-w-0 flex-[1_1_9rem]"><FormSelect id={`${id}-k`} name="purpose" defaultValue={ask.purpose ?? ""}>
            <option value="">Tidak diisi</option>
            {Object.entries(PURPOSE).map(([v, text]) => <option key={v} value={v}>{text}</option>)}
          </FormSelect></div>
          <Button type="submit" variant="outline" aria-disabled={pw}>{pw ? "Menyimpan…" : "Simpan"}</Button>
          <Button type="button" variant="outline" onClick={() => setAsking(false)}>Batal</Button>
          <FormNotice answer={w} className="w-full" />
        </form>
      )}
      {/* Refusals stay on the row; a success is said once, in the board's live region. */}
      {c.again ? <CallAgain ctx={ctx} action={call} answer={c} pending={pc} label={label} fields={shown} /> : c.error && <FormNotice answer={c} />}{k.error && <FormNotice answer={k} />}
    </div>
  );
}

export function PairDisplay({ ctx, branch }: { ctx: RenderedContext; branch: string | null }) {
  const [label, setLabel] = useState(""); // stays after a refusal
  const [s, act, pending] = useActionState<QueueState, FormData>(async (prev, f) => {
    const r = await pairAction(prev, f);
    if (r.ok) setLabel("");
    return r;
  }, {});
  const id = useId();
  return (
    <div className="grid min-w-0 gap-2">
      <form action={act} aria-label="Pasangkan layar TV" className="flex w-full min-w-0 flex-wrap items-end gap-2">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><Branch branch={branch} />
        <div className="grid min-w-0 flex-1 basis-56 gap-1">
          <label htmlFor={id} className={FIELD_LABEL}>Nama layar</label>
          <input id={id} name="label" value={label} onChange={(e) => setLabel(e.target.value)} className={input} placeholder="TV Lobi" />
        </div>
        <Button type="submit" variant="outline" aria-disabled={pending}><MonitorPlay aria-hidden="true" />Pasangkan Layar TV</Button>
      </form>
      <FormNotice answer={s} />
      {s.link && (
        <div className="grid min-w-0 gap-2 rounded-md bg-muted/60 p-3">
          <p className="m-0 font-mono text-xs break-all">{s.link}</p>
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            <CopyText text={s.link} name="tautan layar" label="Salin Tautan" size="sm" />
            <Button asChild variant="outline" size="sm"><a href={s.link} target="_blank" rel="noreferrer" className="no-underline"><ExternalLink aria-hidden="true" />Buka di Sini</a></Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function RevokeDisplay({ ctx, display, label }: { ctx: RenderedContext; display: string; label: string }) {
  const [s, act, pending] = useActionState<QueueState, FormData>(revokeAction, {});
  return (
    <div className="grid min-w-0 content-start gap-1">
      <form action={act} key={`r${s.n ?? 0}`} aria-label={`Cabut ${label}`} className="grid min-w-0">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="display" value={display} />
        {/* HYG-AUDIT-48: revoking blanks the TV at once until it is paired again, so the press first asks. */}
        {pending
          ? <Button type="button" variant="destructive" disabled className="justify-self-start">Mencabut…</Button>
          : <ConfirmSubmit label="Cabut" pending={pending} ask={`Cabut ${label}? Layar langsung kosong sampai dipasangkan lagi.`} />}
      </form>
      <FormNotice answer={s} />
    </div>
  );
}
