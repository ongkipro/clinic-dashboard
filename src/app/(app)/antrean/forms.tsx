"use client";
// Antrean forms (UX-6 ▸ Antrean, PR-71, T-048). Every write form posts its rendered context (HYG-009 B2-1)
// and a per-mount idempotency key (a retry replays; a remount after an answer gets a new key). The search
// is a POST (the query never goes into a URL); the pairing link is shown once in this answer only.
import { cn } from "cn";
import { DoorOpen, MonitorPlay, Search, SkipForward, UserRound } from "lucide-react";
import Link from "next/link";
import { useActionState, useId, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { useAnnounce } from "../../../components/ui/announcer";
import { PersonCell } from "../../../components/templates/person";
import { RowMenu } from "../../../components/templates/rows";
import { useWorked, WorkedStep } from "../../../components/templates/worked-row";
import { Button, buttonVariants } from "../../../components/ui/button";
import { DropdownMenuItem } from "../../../components/ui/dropdown-menu";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type Booking, callAction, type FindState, findPatientAction, pairAction, type QueueState, revokeAction, skipAction, walkInAction } from "./actions";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { ConfirmSubmit } from "../kasir/confirm";
import { FormNotice } from "../../../components/ui/form-notice";
import type { Patient } from "../jadwal/forms";
import { CallerForm, typedPatient } from "../jadwal/baru/caller-form";
import { ArrivalBadges } from "./badges";
import { PURPOSE, purposeNow } from "./labels";

const input = FIELD_INPUT;
const small = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");
const hintCls = "m-0 text-xs text-muted-foreground";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
function Branch({ branch }: { branch: string | null }) {
  return branch ? <input type="hidden" name="branch" value={branch} /> : null;
}

// Pasien Datang tanpa janji: search an existing patient, then open a walk-in visit with the next number. `focus`: the quick action
// (/antrean?aksi=datang) lands with the search field focused. `register`: the branch, for the roles that register somebody new here with four
// data (jadwal/baru/caller-form.tsx); the rest is asked while the patient waits (Lengkapi Data, from the badge under the number).
export function WalkIn({ ctx, branch, focus = false, register = null }: { ctx: RenderedContext; branch: string | null; focus?: boolean; register?: string | null }) {
  const [f, find, finding] = useActionState<FindState, FormData>(findPatientAction, {});
  const [s, act, pending] = useActionState<QueueState, FormData>(walkInAction, {});
  const [picked, setPicked] = useState({ value: "", at: 0 });
  const purpose = purposeNow(picked, s.given);
  const [fresh, setFresh] = useState<{ patient: Patient; after: FindState } | null>(null); // until the next search
  const added = fresh && fresh.after === f ? fresh.patient : null;
  const matches = added ? [added] : f.matches;
  // whose number this is: the list of matches may show the next patient already
  const arrived = matches?.find((m) => m.id === s.arrived?.patient)?.fullName ?? `Nomor ${s.number}`;
  const id = useId();
  return (
    <div className="grid min-w-0 gap-3">
      <form action={find} aria-label="Cari pasien" className="grid w-full min-w-0 gap-2">
        <ContextFields ctx={ctx} />
        <label htmlFor={id} className={FIELD_LABEL}>Cari pasien (nama, No. RM atau nomor HP)</label>
        <div className="flex min-w-0 flex-wrap gap-2">
          <input id={id} name="q" className={`${input} flex-1 basis-56`} defaultValue={f.q ?? ""} placeholder="Nama, No. RM, atau HP" autoComplete="off" autoFocus={focus} />
          <Button type="submit" variant="outline" aria-disabled={finding}><Search aria-hidden="true" />Cari</Button>
        </div>
        <FormNotice answer={f} />
      </form>
      {matches && matches.length > 0 && (
        <div className="grid w-full max-w-xs min-w-0 gap-1">
          <label htmlFor={`${id}-p`} className={FIELD_LABEL}>Keperluan (boleh dikosongkan)</label>
          <FormSelect id={`${id}-p`} value={purpose} onValueChange={(value) => setPicked({ value, at: s.n ?? 0 })}>
            <option value="">Tidak diisi</option>
            {Object.entries(PURPOSE).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </FormSelect>
        </div>
      )}
      {matches && (matches.length === 0
        ? <p className={hintCls}>Tidak ada pasien yang cocok.</p>
        : (
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0" aria-label="Hasil pencarian">
            {matches.map((m) => (
              <li key={m.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3">
                <PersonCell name={m.fullName} detail={`${m.mrn} · lahir ${m.birthYear}${m.maskedPhone ? ` · ${m.maskedPhone}` : ""}`} />
                {m.id === s.booking?.patient && <BookedToday b={s.booking} branch={branch} />}
                <form action={act} key={`w${s.n ?? 0}-${m.id}`} aria-label={`Daftarkan kunjungan ${m.fullName}`} className="flex min-w-0 flex-wrap gap-2">
                  <ContextFields ctx={ctx} /><Key /><Branch branch={branch} /><input type="hidden" name="patient" value={m.id} /><input type="hidden" name="purpose" value={purpose} />
                  <Button type="submit" variant="outline" aria-disabled={pending}>Daftarkan Kunjungan</Button>
                  {/* separate=1 travels with the confirmed "Ya" press only, never with Daftarkan Kunjungan. */}
                  {m.id === s.booking?.patient && (
                    <ConfirmSubmit label="Buka kunjungan terpisah" variant="outline" pending={pending} name="separate" value="1"
                      ask={`Pasien ini punya janji jam ${s.booking.time}. Kunjungan terpisah tidak memakai janji atau DP itu, dan janjinya tetap terbuka. Lanjutkan?`} />
                  )}
                </form>
              </li>
            ))}
          </ul>
        ))}
      {s.number && <p role="status" className="m-0 text-2xl font-bold text-[var(--success)]">Nomor antrean {s.number}</p>}
      {s.number && s.arrived && (
        <div className="grid min-w-0 gap-1">
          {s.arrived.missing.length > 0 && <p className="m-0 text-sm">{`${arrived} · Belum diisi: ${s.arrived.missing.join(", ")}. Tanyakan sekarang.`}</p>}
          <ArrivalBadges patientId={s.arrived.patient} name={arrived} missing={s.arrived.missing} pack={s.arrived.pack} openPack={s.arrived.openPack} />
        </div>
      )}
      {s.error && <FormNotice answer={s} />}
      {register && (!added || s.arrived?.patient === added.id) && <CallerForm key={added?.id} ctx={ctx} branch={register} here preset={typedPatient(f.q)} onPick={(patient) => setFresh({ patient, after: f })} />}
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
export function TicketActions({ ctx, ticket, patient, label, rooms, room, state }: {
  ctx: RenderedContext; ticket: string; patient: string; label: string; rooms: { id: string; name: string }[]; room: string | null; state: string;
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
  const skipping = useRef<HTMLFormElement>(null);
  const [moving, setMoving] = useState(false);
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
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="ticket" value={ticket} />
            <div className="flex min-w-0 flex-[1_1_9rem] items-center gap-2 @min-[58em]:w-[16em]">
              <label htmlFor={id} className={`${hintCls} @max-[58em]:sr-only`}>Ruang</label>
              <div className="grid min-w-0 flex-1"><FormSelect id={id} name="room" defaultValue={room ?? undefined}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</FormSelect></div>
            </div>
            {/* one width for Panggil, its result and Panggil Ulang, so nothing beside it moves */}
            <WorkedStep><Button type="submit" variant={again ? "outline" : "secondary"} className="min-w-[8.5rem]" aria-disabled={pc}>{pc ? "Memanggil…" : again ? "Panggil Ulang" : "Panggil"}</Button></WorkedStep>
          </form>
        ) : <p className={hintCls}>Tambahkan ruang di Pengaturan › Cabang untuk memanggil.</p>}
        <RowMenu label={`Tindakan lain untuk ${label}`} links={[{ label: "Buka Data Pasien", href: `/pasien/${patient}`, icon: <UserRound />, record: true }]}>
          {state !== "skipped" && state !== "serving" && <DropdownMenuItem disabled={pk} onSelect={() => skipping.current?.requestSubmit()}><SkipForward aria-hidden="true" />Lewati</DropdownMenuItem>}
          {!step && rooms.length > 0 && <DropdownMenuItem onSelect={() => setMoving(true)}><DoorOpen aria-hidden="true" />Panggil ke Ruang Lain</DropdownMenuItem>}
        </RowMenu>
        <form ref={skipping} action={skip} key={`s${k.n ?? 0}`} aria-label={`Lewati ${label}`} hidden>
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="ticket" value={ticket} />
        </form>
      </div>
      {/* Refusals stay on the row; a success is said once, in the board's live region. */}
      {c.error && <FormNotice answer={c} />}{k.error && <FormNotice answer={k} />}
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
      {s.link && <p className="m-0 break-all rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3 font-mono text-sm">{s.link}</p>}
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
