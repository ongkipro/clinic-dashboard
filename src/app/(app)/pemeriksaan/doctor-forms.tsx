"use client";
// Whose patient (0673, PR-10): Mulai Pemeriksaan / Ambil Alih on the sheet, Serahkan ke Dokter Lain, Lepas Pasien and Atur Dokter behind "..." of a row, and
// the doctor's own call to the consultation room. A clinic with one doctor sees none of the questions.
import { Megaphone, Stethoscope, UserMinus, UserRoundPen } from "lucide-react";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { RowMenu } from "../../../components/templates/rows";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "../../../components/ui/alert-dialog";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button } from "../../../components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "../../../components/ui/drawer";
import { DropdownMenuItem } from "../../../components/ui/dropdown-menu";
import { Key, useKey } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { SheetButtons } from "../../../components/ui/form-sheet";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { DoctorChoice } from "../../../modules/visits/doctor";
import { CallAgain } from "../antrean/call-again";
import type { CallAnswer } from "../antrean/call-again-text";
import { roomShort } from "../antrean/labels";
import { ConfirmSubmit } from "../kasir/confirm";
import type { Answer } from "./action-context";
import { roomCallAction, setDoctorAction, startAction } from "./doctor-actions";

type Who = { id: string; name: string } | null;

/** The press that begins the examination. A free or own patient: at once. A colleague's: asked first, on the name this page shows. */
export function StartExam({ ctx, visit, label, doctor, me }: { ctx: RenderedContext; visit: string; label: string; doctor: Who; me: string }) {
  const [s, act, pending] = useActionState<Answer, FormData>(startAction, {});
  const other = doctor && doctor.id !== me ? doctor : null;
  return (
    <form action={act} key={`o${s.n ?? 0}`} aria-label={`Mulai pemeriksaan ${label}`} className="grid gap-1">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="seen" value={doctor?.id ?? ""} />
      {other ? (
        <>
          <input type="hidden" name="take" value="on" />
          <ConfirmSubmit label="Ambil Alih" variant="default" pending={pending} ask={`Pasien ini untuk ${other.name}. Ambil alih dan mulai pemeriksaan?`} />
        </>
      ) : <SubmitButton className="max-md:w-full" pendingLabel="Membuka…"><Stethoscope aria-hidden="true" />Mulai Pemeriksaan</SubmitButton>}
      <FormNotice answer={s} />
    </form>
  );
}

const byDuty = (doctors: readonly DoctorChoice[]) => {
  const roster = doctors.some((d) => d.on_duty); // nobody has a shift today: the clinic keeps no roster, so nobody is marked
  return [...doctors].sort((a, b) => Number(b.on_duty) - Number(a.on_duty)).map((d) => ({ id: d.id, label: roster && !d.on_duty ? `${d.name} (tidak bertugas hari ini)` : d.name }));
};
/** The sheet with the doctors of the branch. `give`: a doctor hands an own patient on; else the desk or the facility head sets who it is.
 *  `open` comes from a menu item, `back` is where the focus returns. */
export function useDoctorSheet({ ctx, visit, name, doctor, doctors, give = false, back }: {
  ctx: RenderedContext; visit: string; name: string; doctor: Who; doctors: readonly DoctorChoice[]; give?: boolean; back: () => HTMLElement | null;
}) {
  const announce = useAnnounce();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [s, act, pending] = useActionState<Answer, FormData>(async (prev, f) => {
    const r = await setDoctorAction(prev, f);
    if (r.ok) {
      setOpen(false);
      const to = doctors.find((d) => d.id === f.get("doctor"));
      announce(to ? `${name} sekarang pasien ${to.name}.` : `${name} kembali ke Belum Ada Dokter.`);
    }
    return r;
  }, {});
  const key = useKey(s.n ?? 0);
  const title = give ? "Serahkan ke Dokter Lain" : "Atur Dokter";
  const sheet = (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerContent onCloseAutoFocus={(e) => { e.preventDefault(); back()?.focus(); }}>
        <DrawerHeader className="mx-auto w-full max-w-3xl">
          <DrawerTitle>{title}</DrawerTitle>
          <DrawerDescription>{give ? `${name} pindah ke daftar dokter yang Anda pilih. Dokter itu langsung diberi tahu.` : `Siapa yang memeriksa ${name}. Boleh dikosongkan: dokter mana pun tetap bisa mulai memeriksa.`}</DrawerDescription>
        </DrawerHeader>
        <div data-slot="sheet-body" className="mx-auto grid min-h-0 w-full max-w-3xl min-w-0 overflow-y-auto px-4 pb-0">
          {/* sent from onSubmit: a form action would clear what was chosen after a refusal */}
          <form method="post" onSubmit={(e) => { e.preventDefault(); if (pending) return; const f = new FormData(e.currentTarget); startTransition(() => act(f)); }} aria-label={`${title} ${name}`} className="grid min-w-0 gap-3">
            <ContextFields ctx={ctx} /><Key value={key} /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="seen" value={doctor?.id ?? ""} />
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor={`${id}-d`} className={FIELD_LABEL}>Dokter</label>
              <FormSelect id={`${id}-d`} name="doctor" required defaultValue={give ? "" : doctor && doctors.some((d) => d.id === doctor.id) ? doctor.id : ""}>
                <option value="">Pilih dokter</option>
                {byDuty(doctors).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                {!give && <option value="lepas">Belum ditentukan</option>}
              </FormSelect>
            </div>
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor={`${id}-r`} className={FIELD_LABEL}>Alasan (opsional)</label>
              <input id={`${id}-r`} name="reason" minLength={3} maxLength={200} autoComplete="off" placeholder="Contoh: jadwal bentrok" className={FIELD_INPUT} />
            </div>
            {s.error && <FormNotice answer={s} />}
            <SheetButtons save={give ? "Serahkan" : "Simpan"} />
          </form>
        </div>
      </DrawerContent>
    </Drawer>
  );
  return { open: () => setOpen(true), sheet };
}

/** "..." of a row without an examination: an own patient handed on or given back (`give`), or the facility head's Atur Dokter. */
export function DoctorMenu({ ctx, visit, name, doctor, doctors, give }: { ctx: RenderedContext; visit: string; name: string; doctor: Who; doctors: readonly DoctorChoice[]; give: boolean }) {
  const announce = useAnnounce();
  const box = useRef<HTMLDivElement>(null);
  const back = () => box.current?.querySelector<HTMLElement>("[aria-haspopup=menu]") ?? null;
  const set = useDoctorSheet({ ctx, visit, name, doctor, doctors, give, back });
  const [asking, setAsking] = useState(false);
  const [s, act, pending] = useActionState<Answer, FormData>(async (prev, f) => {
    const r = await setDoctorAction(prev, f);
    if (r.ok) {
      setAsking(false);
      announce(`${name} kembali ke Belum Ada Dokter.`);
    }
    return r;
  }, {});
  return (
    <div ref={box} className="contents">
      <RowMenu label={`Aksi lain untuk ${name}`}>
        <DropdownMenuItem onSelect={set.open}><UserRoundPen aria-hidden="true" />{give ? "Serahkan ke Dokter Lain" : "Atur Dokter"}</DropdownMenuItem>
        {give && <DropdownMenuItem onSelect={() => setAsking(true)}><UserMinus aria-hidden="true" />Lepas Pasien</DropdownMenuItem>}
      </RowMenu>
      {set.sheet}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent onCloseAutoFocus={() => back()?.focus()}>
          <form action={act} aria-label={`Lepas pasien ${name}`} className="grid min-w-0 gap-4">
            <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="seen" value={doctor?.id ?? ""} /><input type="hidden" name="doctor" value="lepas" />
            <AlertDialogHeader>
              <AlertDialogTitle>{`Lepas ${name}?`}</AlertDialogTitle>
              <AlertDialogDescription>Pasien kembali ke Belum Ada Dokter. Lanjutkan?</AlertDialogDescription>
            </AlertDialogHeader>
            <FormNotice answer={s} />
            <AlertDialogFooter>
              <AlertDialogCancel>Kembali</AlertDialogCancel>
              <Button type="submit" aria-disabled={pending}>{pending ? "Melepas…" : "Lepas Pasien"}</Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const roomKey = (branch: string) => `klinikmu.ruang-periksa.${branch}`;
/** Panggil ke Ruang Periksa. One consultation room: one press. More: the last one chosen on this device is proposed (the room's id only). */
export function CallRoom({ ctx, visit, name, number, seen, rooms }: {
  ctx: RenderedContext; visit: string; name: string; number: string; seen: { at: string | null; room: string | null }; rooms: readonly { id: string; name: string }[];
}) {
  const id = useId();
  const store = roomKey(ctx.b);
  const [room, setRoom] = useState(rooms[0]?.id ?? "");
  // after mount: the server does not know this device
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const last = localStorage.getItem(store);
        if (last && rooms.some((r) => r.id === last)) setRoom(last);
      } catch { /* no storage: the first room stays */ }
    });
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount: a refresh must not undo what was just chosen
  }, [store]);
  const [s, call, pending] = useActionState<CallAnswer, FormData>(async (prev, f) => {
    const r = await roomCallAction(prev, f);
    return r.ok ? { ...r, ok: `${number} dipanggil ke ${rooms.find((x) => x.id === f.get("room"))?.name ?? "ruang periksa"}.` } : r;
  }, {});
  const fields = { visit, seen_at: seen.at ?? "", seen_room: seen.room ?? "" };
  const choose = (value: string) => {
    setRoom(value);
    try { localStorage.setItem(store, value); } catch { /* only the proposal of next time is lost */ }
  };
  return (
    // in a table below 1280 px the button says Panggil, as at the desk, and keeps its full name: the long label was cut off there, and a wider column hides under Aksi
    <div className="grid min-w-0 gap-2 [td_&]:min-w-[6.75rem]">
      <form action={call} key={`p${s.n ?? 0}`} aria-label={`Panggil ${number} ${name}`} className="flex min-w-0 flex-wrap items-center gap-2">
        <ContextFields ctx={ctx} /><Key />
        {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        {rooms.length === 1 ? <input type="hidden" name="room" value={rooms[0].id} /> : (
          <div className="grid min-w-0 flex-[1_1_9rem]">
            <label htmlFor={id} className="sr-only">Ruang periksa</label>
            <FormSelect id={id} name="room" value={room} onChange={(e) => choose(e.target.value)}>{rooms.map((r) => <option key={r.id} value={r.id}>{roomShort(r.name)}</option>)}</FormSelect>
          </div>
        )}
        <Button type="submit" size="sm" variant="outline" aria-disabled={pending}><Megaphone aria-hidden="true" />{pending ? "Memanggil…" : <span>Panggil<span className="max-xl:[td_&]:sr-only"> ke Ruang Periksa</span></span>}</Button>
      </form>
      {s.again ? <CallAgain ctx={ctx} action={call} answer={s} pending={pending} label={`${number} ${name}`} fields={fields} /> : <FormNotice answer={s} />}
    </div>
  );
}
