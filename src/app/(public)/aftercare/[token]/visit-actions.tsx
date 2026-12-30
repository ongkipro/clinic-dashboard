"use client";
// Keep the calendar out of initial patient page load until a reschedule panel actually opens.
import dynamic from "next/dynamic";
import { useState, useTransition } from "react";
import { Button } from "../../../../components/ui/button";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { Textarea } from "../../../../components/ui/textarea";
import type { PageAppointment, PageSlot, RequestKind } from "../../../../modules/crm/patient-page/page";
import { area, command, useCommand } from "./forms";
import { PARTS } from "./labels";
import { button, label, Say } from "./otp-flow";

const FormDatePicker = dynamic(() => import("../../../../components/ui/form-date").then((m) => m.FormDatePicker), {
  loading: () => <div aria-busy="true" className="min-h-[var(--target)] rounded-[var(--radius-field)] border border-[var(--control-border)] bg-[var(--surface)]" />,
});

// two buttons side by side; with doubled text each takes its own line and no word is cut
const beside = "min-h-[var(--target)] grow basis-[min(100%,8rem)] text-[1rem] [overflow-wrap:normal]";

const slotDay = (iso: string, tz: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(new Date(iso));

const slotTime = (iso: string, tz: string) => new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: tz }).format(new Date(iso));

/** Saya Datang, Ubah Jadwal and Batalkan of one appointment; a request to the clinic where the page may not change it itself. */
export function VisitActions({ token, visit, today, last }: { token: string; visit: PageAppointment; today: string; last: string }) {
  const { busy, said, setSaid, run } = useCommand(token);
  const [open, setOpen] = useState<null | "move" | "cancel" | "ask">(null);
  const [date, setDate] = useState("");
  const [slots, setSlots] = useState<PageSlot[] | null>(null);
  const [pick, setPick] = useState<PageSlot | null>(null);
  const [reading, read] = useTransition();
  const show = (x: typeof open) => { setSaid({}); setPick(null); setOpen(open === x ? null : x); };
  const look = (day: string) => {
    setDate(day); setSlots(null); setPick(null);
    if (day) read(async () => {
      const r = await command({ token, action: "slots", appointment: visit.id, date: day });
      if (r.slots) setSlots(r.slots);
      else setSaid({ error: r.error ?? "Jam kosong belum bisa dibaca. Coba lagi." });
    });
  };
  const close = () => { setOpen(null); setDate(""); setSlots(null); setPick(null); };
  const self = visit.can === "self";
  return (
    <div className="grid gap-3">
      <Say {...said} />
      {visit.state === "booked" && <Button type="button" className={button} aria-disabled={busy} onClick={() => run({ action: "confirm", appointment: visit.id }, "Terima kasih. Klinik tahu Anda akan datang.")}>Saya Datang</Button>}
      {visit.asked ? (
        <p className="m-0 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3">{visit.asked === "batal" ? "Permintaan batal" : "Permintaan pindah jadwal"} sudah terkirim. Jadwal ini tetap berlaku sampai klinik menghubungi Anda.</p>
      ) : visit.can !== "held" && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className={beside} aria-expanded={open === (self ? "move" : "ask")} onClick={() => show(self ? "move" : "ask")}>{self ? "Ubah Jadwal" : "Minta Ubah atau Batal"}</Button>
          {self && <Button type="button" variant="outline" className={beside} aria-expanded={open === "cancel"} onClick={() => show("cancel")}>Batalkan</Button>}
        </div>
      )}
      {open === "move" && (
        <div className="grid gap-3 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3">
          <label htmlFor={`tgl-${visit.id}`} className={label}>Tanggal baru</label>
          <FormDatePicker id={`tgl-${visit.id}`} min={today} max={last} value={date} onValueChange={look} />
          {reading && <p role="status" className="m-0 text-[var(--label-2)]">Mencari jam kosong…</p>}
          {slots && slots.length === 0 && <p role="status" className="m-0">Tidak ada jam kosong di tanggal itu. Pilih tanggal lain.</p>}
          {slots && slots.length > 0 && (
            <div role="group" aria-label="Jam kosong" className="grid grid-cols-[repeat(auto-fill,minmax(5.25rem,1fr))] gap-2">
              {slots.map((s) => <Button key={s.starts_at} type="button" variant={pick?.starts_at === s.starts_at ? "default" : "outline"} aria-pressed={pick?.starts_at === s.starts_at} className="min-h-[var(--target)] px-1 text-[1rem] tabular-nums" onClick={() => setPick(s)}>{s.time}</Button>)}
            </div>
          )}
          {pick && (
            <>
              <p className="m-0">Pindah ke <strong>{slotDay(pick.starts_at, visit.timezone)}, {pick.time}</strong>.{!pick.same && " Di jam ini Anda dilayani petugas lain."}</p>
              <Button type="button" className={button} aria-disabled={busy} onClick={() => run({ action: "move", appointment: visit.id, start: pick.starts_at }, "Jadwal sudah dipindah.", close)}>{busy ? "Memindahkan…" : "Pindahkan Jadwal"}</Button>
            </>
          )}
          <Button type="button" variant="outline" className={button} onClick={close}>Kembali</Button>
        </div>
      )}
      {open === "cancel" && (
        <div className="grid gap-3 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3">
          <p className="m-0">Batalkan {visit.service}, {slotDay(visit.starts_at, visit.timezone)} jam {slotTime(visit.starts_at, visit.timezone)}? Jamnya langsung dibuka untuk pasien lain.</p>
          <Button type="button" variant="destructive" className={button} aria-disabled={busy} onClick={() => run({ action: "cancel", appointment: visit.id }, "Jadwal sudah dibatalkan.", close)}>{busy ? "Membatalkan…" : "Batalkan Jadwal"}</Button>
          <Button type="button" variant="outline" className={button} onClick={close}>Kembali</Button>
        </div>
      )}
      {open === "ask" && <AskChange busy={busy} id={visit.id} today={today} onSend={(x) => run({ action: "ask", appointment: visit.id, ...x }, "Permintaan terkirim. Klinik akan menghubungi Anda.", close)} />}
    </div>
  );
}

function AskChange({ id, today, busy, onSend }: { id: string; today: string; busy: boolean; onSend: (x: { kind: RequestKind; date?: string; part?: string; note?: string }) => void }) {
  const [kind, setKind] = useState<"pindah" | "batal">("pindah");
  return (
    <form method="post" className="grid gap-3 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget), of = (k: string) => String(f.get(k) ?? "").trim() || undefined;
      onSend({ kind, note: of("note"), ...(kind === "pindah" ? { date: of("date"), part: of("part") } : {}) });
    }}>
      <FormSegmented aria-label="Yang diminta" value={kind} onValueChange={(v) => setKind(v as "pindah")} options={[{ value: "pindah", label: "Pindah jadwal" }, { value: "batal", label: "Batal" }]} />
      {kind === "pindah" && (
        <>
          <label htmlFor={`mau-${id}`} className={label}>Tanggal yang diinginkan (boleh kosong)</label>
          <FormDatePicker id={`mau-${id}`} name="date" min={today} />
          <FormSegmented aria-label="Waktu yang diinginkan" name="part" allowEmpty options={PARTS} />
        </>
      )}
      <label htmlFor={`catatan-${id}`} className={label}>Pesan untuk klinik (boleh kosong)</label>
      <Textarea id={`catatan-${id}`} name="note" maxLength={500} minLength={3} className={area} />
      <Button type="submit" className={button} aria-disabled={busy}>{busy ? "Mengirim…" : "Kirim Permintaan"}</Button>
    </form>
  );
}
