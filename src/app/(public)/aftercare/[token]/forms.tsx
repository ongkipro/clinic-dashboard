"use client";
// What the patient does on the Halaman Pasien (PR-70, VF-3) once it is open; the code that opens it is otp-flow.tsx. After an accepted answer the page reloads
// from the server. A press whose outcome is not known keeps its key, so the next press never writes twice.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "../../../../components/ui/button";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { Textarea } from "../../../../components/ui/textarea";
import type { AnswerKind, Answers, PagePayment } from "../../../../modules/crm/patient-page/page";
import { QUESTIONS, rp, UNKNOWN, type PageAnswer } from "./labels";
import { button, label, post, Say } from "./otp-flow";

export const command = async (payload: Record<string, unknown>): Promise<PageAnswer> => (await post<PageAnswer>(payload)) ?? { ok: false, unsure: true, error: "Koneksi terputus. Coba lagi." };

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
