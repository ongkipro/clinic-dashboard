"use client";
// What the patient does on the Halaman Pasien (PR-70, VF-3) once it is open; the code that opens it is otp-flow.tsx. After an accepted answer the page reloads
// from the server. A press whose outcome is not known keeps its key, so the next press never writes twice.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "../../../../components/ui/button";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { Textarea } from "../../../../components/ui/textarea";
import type { AnswerKind, Answers, PageAppointment, PagePayment, PageSlot, RequestKind } from "../../../../modules/crm/patient-page/page";
import { PARTS, QUESTIONS, rp, UNKNOWN, type PageAnswer } from "./labels";
import { button, label, post, Say } from "./otp-flow";

const command = async (payload: Record<string, unknown>): Promise<PageAnswer> => (await post<PageAnswer>(payload)) ?? { ok: false, unsure: true, error: "Koneksi terputus. Coba lagi." };

// two buttons side by side; with doubled text each takes its own line and no word is cut
const beside = "min-h-[var(--target)] grow basis-[min(100%,8rem)] text-[1rem] [overflow-wrap:normal]";
export const area = "min-h-24 text-[1rem] leading-normal";

/** Runs one command at a time; `done` is said after a success, then the page is read again. The key stays until the answer is known. */
export function useCommand(token: string) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [said, setSaid] = useState<{ error?: string; message?: string }>({});
  const key = useRef<string>(undefined);
  const run = (payload: Record<string, unknown>, done: string, after?: () => void) => {
    if (busy) return;
    key.current ??= crypto.randomUUID();
    start(async () => {
      const r = await command({ token, key: key.current, ...payload });
      if (!r.unsure) key.current = undefined;
      setSaid(r.ok ? { message: done } : { error: r.error });
      if (r.ok) after?.();
      if (r.ok || r.again) router.refresh();
    });
  };
  return { busy, said, setSaid, run };
}

const slotDay = (iso: string, tz: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(new Date(iso));

const slotTime = (iso: string, tz: string) => new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: tz }).format(new Date(iso));

/** The DP of a held booking: Bayar DP opens the payment, which stays open until the hold ends (0650). Simulated for now, and it says so. */
export function PayDeposit({ token, p, until }: { token: string; p: PagePayment; until: string }) {
  const { busy, said, run } = useCommand(token);
  const c = p.charge;
  return (
    <div className="grid gap-3 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3">
      <Say {...said} />
      {c?.state === "pending" ? (
        <>
          <p className="m-0 font-semibold">Bayar <span className="tabular-nums">{rp(c.amount)}</span> dengan QRIS</p>
          <p className="m-0">Bayar sebelum {until}. Setelah itu jamnya dilepas.</p>
          <p className="m-0 text-[var(--label-2)]">Ini latihan. Kode QRIS asli belum ada dan tidak ada uang yang berpindah.</p>
          <Button type="button" className={button} aria-disabled={busy} onClick={() => run({ action: "practice_paid", charge: c.id }, "Pembayaran latihan diterima.")}>{busy ? "Memeriksa…" : "Anggap Sudah Dibayar"}</Button>
        </>
      ) : (
        <>
          <p className="m-0">DP <strong className="tabular-nums">{rp(p.due ?? 0)}</strong> membuat jam ini pasti untuk Anda. DP dipotong dari tagihan saat Anda datang.</p>
          <Button type="button" className={button} aria-disabled={busy} onClick={() => run({ action: "pay", appointment: p.appointment_id }, "")}>{busy ? "Membuka…" : "Bayar DP"}</Button>
        </>
      )}
    </div>
  );
}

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

/** The health questions. "Ya" asks what; every answer can be sent again until the visit. */
export function PrevisitForm({ token, female, before }: { token: string; female: boolean; before: Answers | null }) {
  const { busy, said, run } = useCommand(token);
  const asked = QUESTIONS.filter((q) => female || !q.female);
  const first = (q: (typeof asked)[number]) => { const v = before?.[q.kind]; return !v ? "" : v === q.no ? "no" : v === UNKNOWN ? "unknown" : "yes"; };
  const [picked, setPicked] = useState<Partial<Record<AnswerKind, string>>>(() => Object.fromEntries(asked.map((q) => [q.kind, first(q)])));
  return (
    <form method="post" className="grid gap-5" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget), answers: Answers = {};
      for (const q of asked) answers[q.kind] = picked[q.kind] === "yes" ? String(f.get(q.kind) ?? "").trim() : picked[q.kind] === "no" ? q.no : UNKNOWN;
      const note = String(f.get("note") ?? "").trim();
      if (note) answers.note = note;
      run({ action: "answers", answers }, "Jawaban terkirim. Tim klinik memeriksanya lagi bersama Anda saat datang.");
    }}>
      {asked.map((q) => (
        <div key={q.kind} role="group" aria-labelledby={`t-${q.kind}`} className="grid gap-2">
          <p id={`t-${q.kind}`} className={`m-0 ${label}`}>{q.ask}</p>
          <FormSegmented aria-labelledby={`t-${q.kind}`} name={`pilih-${q.kind}`} required allowEmpty value={picked[q.kind] ?? ""} onValueChange={(v) => setPicked((p) => ({ ...p, [q.kind]: v }))}
            options={[{ value: "no", label: "Tidak" }, { value: "yes", label: "Ya" }, { value: "unknown", label: UNKNOWN }]} />
          {picked[q.kind] === "yes" && (
            <>
              <label htmlFor={`isi-${q.kind}`} className="text-[0.94rem] text-[var(--label-2)]">{q.detail}</label>
              <Textarea id={`isi-${q.kind}`} name={q.kind} required maxLength={500} defaultValue={first(q) === "yes" ? before?.[q.kind] : ""} className="min-h-16 text-[1rem] leading-normal" />
            </>
          )}
        </div>
      ))}
      <div className="grid gap-2">
        <label htmlFor="isi-note" className={label}>Ada hal lain yang perlu kami tahu? (boleh kosong)</label>
        <Textarea id="isi-note" name="note" maxLength={500} defaultValue={before?.note ?? ""} className="min-h-16 text-[1rem] leading-normal" />
      </div>
      <Say {...said} />
      <Button type="submit" variant="secondary" className={button} aria-disabled={busy}>{busy ? "Mengirim…" : before ? "Kirim Jawaban Baru" : "Kirim Jawaban"}</Button>
    </form>
  );
}

/** A question or a complaint. An urgent one goes to the phone, not here. */
export function AskForm({ token }: { token: string }) {
  const { busy, said, run } = useCommand(token);
  const [kind, setKind] = useState<"tanya" | "keluhan">("tanya");
  const [note, setNote] = useState("");
  return (
    <form method="post" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); run({ action: "ask", kind, note }, kind === "keluhan" ? "Keluhan terkirim. Klinik akan menghubungi Anda." : "Pesan terkirim. Klinik akan menjawab.", () => setNote("")); }}>
      <FormSegmented aria-label="Jenis pesan" value={kind} onValueChange={(v) => setKind(v as "tanya")} options={[{ value: "tanya", label: "Pertanyaan" }, { value: "keluhan", label: "Keluhan" }]} />
      {kind === "keluhan" && <p className="m-0 rounded-[var(--radius-field)] bg-[var(--warning-soft)] p-3 text-[var(--warning)]">Sesak napas, bengkak di wajah atau bibir, nyeri hebat, atau penglihatan terganggu: jangan menunggu balasan. Telepon klinik atau pergi ke IGD terdekat sekarang.</p>}
      <label htmlFor="pesan" className={label}>{kind === "keluhan" ? "Apa yang Anda rasakan, dan sejak kapan?" : "Pesan Anda"}</label>
      <Textarea id="pesan" name="note" required minLength={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={area} />
      <Say {...said} />
      <Button type="submit" variant="secondary" className={button} aria-disabled={busy}>{busy ? "Mengirim…" : "Kirim ke Klinik"}</Button>
    </form>
  );
}

export function LeavePage({ token }: { token: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <div className="grid justify-items-start gap-2">
      <Say error={error} />
      <Button type="button" variant="outline" className="min-h-[var(--target)] text-[1rem]" aria-disabled={busy} onClick={() => start(async () => { const r = await command({ token, action: "leave" }); if (r.ok) router.refresh(); else setError(r.error); })}>Tutup Halaman di Perangkat Ini</Button>
      <p className="m-0 text-[0.94rem] text-[var(--label-2)]">Tekan ini bila perangkatnya bukan milik Anda. Untuk membukanya lagi perlu kode baru.</p>
    </div>
  );
}

// The unlocked instructions. A filter (UI-5 filtered-empty) only above five: a shorter list is read faster than searched.
export function Instructions({ items }: { items: { name: string; aftercare: string; on?: string }[] }) {
  const [q, setQ] = useState("");
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (box.current?.value) setQ(box.current.value); }, []); // typed before the script was there
  const shown = items.filter((i) => (i.name + " " + i.aftercare).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="grid gap-4">
      {items.length > 5 && (
        <div className="grid gap-2">
          <label htmlFor="cari" className="text-[0.94rem] font-semibold">Cari panduan</label>
          <input ref={box} id="cari" type="search" placeholder="Contoh: facial" value={q} onChange={(e) => setQ(e.target.value)}
            className="min-h-[var(--target)] w-full rounded-[var(--radius-field)] border border-[var(--control-border)] bg-[var(--surface)] px-3 [&::-webkit-search-cancel-button]:ml-2" />
        </div>
      )}
      {shown.length === 0 ? (
        <div className="grid gap-3">
          <p className="m-0">Tidak ada panduan perawatan untuk filter ini.</p>
          <Button type="button" variant="secondary" className={button} onClick={() => setQ("")}>Hapus Filter</Button>
        </div>
      ) : (
        <ol className="m-0 grid list-none grid-cols-[minmax(0,1fr)] divide-y divide-[var(--separator)] p-0 [overflow-wrap:anywhere]">
          {shown.map((i, k) => (
            <li key={`${i.name}-${k}`} className="grid gap-1 py-3 first:pt-0 last:pb-0">
              <h3 className="m-0 text-[1rem] font-semibold">{i.name}</h3>
              {i.on && <p className="m-0 text-[0.94rem] text-[var(--label-2)]">{i.on}</p>}
              <p className="m-0 whitespace-pre-line leading-relaxed">{i.aftercare}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
