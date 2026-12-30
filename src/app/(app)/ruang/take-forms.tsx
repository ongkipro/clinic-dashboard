"use client";
// The buttons of who has the patient (0674): Ambil, Ambil Alih and Lepas in a row, Pindah Ruang and Serahkan ke Rekan in the shared sheet.
import { useActionState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Field } from "../../../components/ui/field";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Take } from "../../../modules/treatment/record";
import { ConfirmSubmit } from "../kasir/confirm";
import { useSaid } from "../keluhan/typed";
import { PaperSheet } from "../pelimpahan/forms";
import type { PaperState } from "../pelimpahan/run";
import { CLINICAL_CONTROL, ROOM_BUTTONS } from "./labels";
import { handAction, moveAction, takeAction } from "./take-actions";

type Choice = { id: string; name: string };
const WORD: Record<Take, string> = { take: "Ambil", over: "Ambil Alih", release: "Lepas" };

/** `seen`: who has her on this screen; `ask`: the question before a colleague's patient is taken over. One form for the three words, so a refusal stays readable when
 *  the row changes under it. */
export function TakeForm({ ctx, visit, name, what, seen = "", ask = "" }: { ctx: RenderedContext; visit: string; name: string; what: Take; seen?: string; ask?: string }) {
  const [s, act, pending] = useActionState<PaperState, FormData>(useSaid(takeAction), {});
  const label = `${WORD[what]}: ${name}`;
  return (
    <form action={act} aria-label={label} className={`grid min-w-0 justify-items-end gap-1 ${ROOM_BUTTONS}`}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="do" value={what} /><input type="hidden" name="seen" value={seen} />
      {what === "over" ? <ConfirmSubmit label={WORD.over} ask={ask} pending={pending} variant="outline" ariaLabel={label} />
        : <SubmitButton variant="outline" aria-label={label} className={CLINICAL_CONTROL}>{WORD[what]}</SubmitButton>}
      {/* the open question already names who has her: the refusal before it steps back */}
      {s.error && <FormNotice answer={s} className="[[role=group]~&]:hidden" />}
    </form>
  );
}

/** `rooms`: the active treatment rooms, the present one left out here. `warn`: which of them are in use (RoomSoon), where the page has it at hand. */
export function MoveForm({ ctx, visit, name, rooms, now, holder, warn }: { ctx: RenderedContext; visit: string; name: string; rooms: Choice[]; now: string | null; holder: string | null; warn?: React.ReactNode }) {
  const others = rooms.filter((r) => r.id !== now);
  if (others.length === 0) return null;
  return (
    <PaperSheet ctx={ctx} action={moveAction} label="Pindah Ruang" name={`Pindah ruang ${name}`} save="Pindahkan" note="Semua tindakan pasien ini ikut pindah. Pelaksana, waktu, dan komisi tidak berubah." hidden={{ visit, seen: holder ?? "" }}>{(typed) => (
      <>
        <Field label="Ruang tujuan">{(c) => (
          <FormSelect {...c} name="room" required defaultValue={typed("room")}>
            <option value="" disabled>Pilih ruang</option>
            {others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormSelect>
        )}</Field>
        {warn}
      </>
    )}</PaperSheet>
  );
}

/** Only for who has the patient. `people`: doctors, nurses and therapists of the branch without this person. */
export function HandForm({ ctx, visit, name, people, me }: { ctx: RenderedContext; visit: string; name: string; people: Choice[]; me: string }) {
  return (
    <PaperSheet ctx={ctx} action={handAction} label="Serahkan ke Rekan" name={`Serahkan ${name} ke rekan`} save="Serahkan" note="Rekan mendapat pemberitahuan. Pelaksana dan komisi tidak berubah." hidden={{ visit, seen: me }}>{(typed) => (
      <>
        <Field label="Rekan">{(c) => (
          <FormSelect {...c} name="staff" required defaultValue={typed("staff")}>
            <option value="" disabled>Pilih rekan</option>
            {people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Pesan untuk rekan" optional help="Hanya terlihat di Ruang Tindakan. Paling banyak 200 huruf.">{(c) => <textarea {...c} name="note" maxLength={200} rows={3} placeholder="Contoh: masker dibuka pukul 14.30" defaultValue={typed("note")} className={FIELD_TEXTAREA} />}</Field>
      </>
    )}</PaperSheet>
  );
}
