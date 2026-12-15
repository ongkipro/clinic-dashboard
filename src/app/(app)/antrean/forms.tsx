"use client";
// Antrean forms (UX-6 ▸ Antrean, PR-71, T-048). Every write form posts its rendered context (HYG-009 B2-1)
// and a per-mount idempotency key (a retry replays; a remount after an answer gets a new key). The search
// is a POST (the query never goes into a URL); the pairing link is shown once in this answer only.
import Link from "next/link";
import { createContext, useActionState, useContext, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { callAction, type FindState, findPatientAction, pairAction, type QueueState, revokeAction, skipAction, walkInAction } from "./actions";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { ConfirmSubmit } from "../kasir/confirm";

const input = FIELD_INPUT;
const hintCls = "m-0 text-xs text-muted-foreground";

function Notice({ s }: { s: { error?: string; ok?: string } }) {
  return (
    <>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
      {s.ok && <p role="status" className="m-0 text-[var(--success)]">{s.ok}</p>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
function Branch({ branch }: { branch: string | null }) {
  return branch ? <input type="hidden" name="branch" value={branch} /> : null;
}

// Pasien Datang tanpa janji: search an existing patient, then open a walk-in visit with the next number. `focus`: the quick action
// (/antrean?aksi=datang) lands with the search field focused.
export function WalkIn({ ctx, branch, focus = false, register = false }: { ctx: RenderedContext; branch: string | null; focus?: boolean; register?: boolean }) {
  const [f, find, finding] = useActionState<FindState, FormData>(findPatientAction, {});
  const [s, act, pending] = useActionState<QueueState, FormData>(walkInAction, {});
  const id = useId();
  return (
    <div className="grid min-w-0 gap-3">
      <form action={find} aria-label="Cari pasien" className="grid w-full max-w-3xl min-w-0 gap-2">
        <ContextFields ctx={ctx} />
        <label htmlFor={id} className="font-semibold">Cari pasien (nama, No. RM atau nomor HP)</label>
        <div className="flex min-w-0 flex-wrap gap-2">
          <input id={id} name="q" className={`${input} flex-1 basis-56`} defaultValue={f.q ?? ""} placeholder="Nama, No. RM, atau HP" autoComplete="off" autoFocus={focus} />
          <Button type="submit" variant="secondary" aria-disabled={finding}>Cari</Button>
        </div>
        <Notice s={f} />
      </form>
      {f.matches && (f.matches.length === 0
        ? (
          <div className="grid min-w-0 content-start gap-1">
            <p className={hintCls}>Tidak ada pasien yang cocok.</p>
            {register && <Link className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]" href="/pasien/baru">Daftarkan pasien baru</Link>}
          </div>
        )
        : (
          <ul className="m-0 grid min-w-0 list-none gap-2 p-0" aria-label="Hasil pencarian">
            {f.matches.map((m) => (
              <li key={m.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
                <span className="min-w-0 [overflow-wrap:anywhere]"><strong>{m.fullName}</strong> <span className={hintCls}>· {m.mrn} · lahir {m.birthYear}{m.maskedPhone ? ` · ${m.maskedPhone}` : ""}</span></span>
                <form action={act} key={`w${s.n ?? 0}-${m.id}`} aria-label={`Daftarkan kunjungan ${m.fullName}`}>
                  <ContextFields ctx={ctx} /><Key /><Branch branch={branch} /><input type="hidden" name="patient" value={m.id} />
                  <Button type="submit" variant="secondary" aria-disabled={pending}>Daftarkan Kunjungan</Button>
                </form>
              </li>
            ))}
          </ul>
        ))}
      {s.number && <p role="status" className="m-0 text-2xl font-bold text-[var(--success)]">Nomor antrean {s.number}</p>}
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
    </div>
  );
}

// GAP-14: Panggil and Lewati move the ticket to another list, so the row (and its own role=status answer) remounts with the
// refreshed board and the answer is lost. The board keeps one live region mounted above the lists (QueueAnnouncer around the
// page, Announcement under the title); a ticket's successful call or skip is written there from the action's own answer, so
// it outlives the row. The wrapper makes the action a client function: a submit before hydration waits for React's replay
// instead of a native server-action POST (acceptable on a signed-in staff board).
const Announce = createContext<(m: string) => void>(() => {});
const AnnouncementText = createContext({ text: "", n: 0 });
export function QueueAnnouncer({ children }: { children: React.ReactNode }) {
  const [say, setSay] = useState({ text: "", n: 0 });
  return (
    <Announce.Provider value={(text) => setSay((s) => ({ text, n: s.n + 1 }))}>
      <AnnouncementText.Provider value={say}>{children}</AnnouncementText.Provider>
    </Announce.Provider>
  );
}
// Always mounted (a live region must exist before its text changes); empty it is sr-only, so it takes no grid row. The text is
// keyed by a counter, so the same answer twice is read twice.
export function Announcement() {
  const { text, n } = useContext(AnnouncementText);
  return <p role="status" aria-live="polite" className={text ? "m-0 font-semibold text-[var(--success)]" : "sr-only"}><span key={n}>{text}</span></p>;
}

// `room`: where the ticket was last called; Panggil Ulang starts there, not on the first room (HYG-AUDIT-88, UIA-03).
export function TicketActions({ ctx, ticket, label, rooms, room, state }: { ctx: RenderedContext; ticket: string; label: string; rooms: { id: string; name: string }[]; room: string | null; state: string }) {
  const announce = useContext(Announce);
  const [c, call, pc] = useActionState<QueueState, FormData>(async (prev, f) => {
    const r = await callAction(prev, f);
    if (r.ok) announce(`Nomor ${label} dipanggil ke ${rooms.find((x) => x.id === f.get("room"))?.name ?? "ruang"}.`);
    return r;
  }, {});
  const [k, skip, pk] = useActionState<QueueState, FormData>(async (prev, f) => {
    const r = await skipAction(prev, f);
    if (r.ok) announce(`Nomor ${label} dilewati.`);
    return r;
  }, {});
  const id = useId();
  if (state === "done") return null;
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-end gap-x-3 gap-y-2">
        {rooms.length > 0 ? (
          <form action={call} key={`c${c.n ?? 0}`} aria-label={`Panggil ${label}`} className="flex min-w-0 flex-wrap items-end gap-2">
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="ticket" value={ticket} />
            <div className="grid min-w-0 content-start gap-1">
              <label htmlFor={id} className={hintCls}>Ruang</label>
              <FormSelect id={id} name="room" defaultValue={room ?? undefined}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</FormSelect>
            </div>
            <Button type="submit" variant="secondary" aria-disabled={pc}>{state === "called" ? "Panggil Ulang" : "Panggil"}</Button>
          </form>
        ) : <p className={hintCls}>Tambahkan ruang di Pengaturan › Cabang untuk memanggil.</p>}
        {state !== "skipped" && (
          <form action={skip} key={`s${k.n ?? 0}`} aria-label={`Lewati ${label}`}>
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="ticket" value={ticket} />
            <Button type="submit" variant="plain" className="px-0" aria-disabled={pk}>Lewati</Button>
          </form>
        )}
      </div>
      {/* Refusals stay on the row; a success is said once, in the board's live region (a Panggil Ulang row does not move). */}
      <Notice s={{ error: c.error }} /><Notice s={{ error: k.error }} />
    </div>
  );
}

export function PairDisplay({ ctx, branch }: { ctx: RenderedContext; branch: string | null }) {
  const [s, act, pending] = useActionState<QueueState, FormData>(pairAction, {});
  const id = useId();
  return (
    <div className="grid min-w-0 gap-2">
      <form action={act} key={`p${s.n ?? 0}`} aria-label="Pasangkan layar TV" className="flex w-full max-w-3xl min-w-0 flex-wrap items-end gap-2">
        <ContextFields ctx={ctx} /><Key /><Branch branch={branch} />
        <div className="grid min-w-0 flex-1 basis-56 gap-1">
          <label htmlFor={id} className="font-semibold">Nama layar</label>
          <input id={id} name="label" className={input} placeholder="TV Lobi" />
        </div>
        <Button type="submit" variant="secondary" aria-disabled={pending}>Pasangkan Layar TV</Button>
      </form>
      <Notice s={s} />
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
      <Notice s={s} />
    </div>
  );
}
