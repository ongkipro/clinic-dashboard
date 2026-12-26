"use client";
// Writing an answer (VF-1): the draft that Cek Jam Kosong and Balasan Cepat fill, beside a chat ([id]/thread.tsx) or without one (balasan/page.tsx).
// Staff read it and send it, or copy it where WhatsApp does not send from here.
import { CalendarSearch, Copy, MessageCircle, Search } from "lucide-react";
import Link from "next/link";
import { createContext, startTransition, useActionState, useContext, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { CopyText } from "../../../components/ui/copy-text";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { Key } from "../../../components/ui/form-key";
import { FormCombobox, FormSelect } from "../../../components/ui/form-select";
import { FIELD_HINT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";
import { bookedText, fillReply, MAX_OFFERS, offerText, type ReplyFacts } from "../../../lib/quick-reply";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type SlotState, slotsAction } from "../jadwal/actions";
import { CallerForm } from "../jadwal/baru/caller-form";
import { ZONE } from "../jadwal/labels";
import { chatBookAction, type ChatBookState, choicesAction, type ChoicesState } from "./answer-actions";

type Draft = { body: string; set: (s: string) => void; add: (s: string) => void };
const DraftContext = createContext<Draft | null>(null);
export const useDraft = () => useContext(DraftContext)!;
export const DRAFT_ID = "balasan-chat";
/** One draft for a page: what is put in goes under what was already typed, so nothing typed is lost. */
export function AnswerDraft({ children }: { children: React.ReactNode }) {
  const [body, set] = useState("");
  const add = (s: string) => {
    set((b) => (b.trim() ? `${b.trimEnd()}\n${s}` : s));
    requestAnimationFrame(() => document.getElementById(DRAFT_ID)?.focus());
  };
  return <DraftContext value={{ body, set, add }}>{children}</DraftContext>;
}

/** What goes out where nothing is sent from here: the words, to copy into the clinic's WhatsApp. */
function CopyDraft({ phone }: { phone?: string | null }) {
  const { body } = useDraft();
  if (!body.trim()) return <Button type="button" variant="outline" size="sm" disabled className="justify-self-start"><Copy aria-hidden="true" />Salin</Button>;
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-2">
      <CopyText text={body.trim()} name="balasan" label="Salin" size="sm" />
      {phone && <Button asChild size="sm"><a href={`https://wa.me/${phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" className="no-underline"><MessageCircle aria-hidden="true" />Buka WhatsApp</a></Button>}
    </div>
  );
}
export function DraftField({ phone }: { phone?: string | null }) {
  const { body, set } = useDraft();
  return (
    <div className="grid min-w-0 gap-3">
      <label htmlFor={DRAFT_ID} className={FIELD_LABEL}>Isi balasan</label>
      <textarea id={DRAFT_ID} rows={6} maxLength={4096} value={body} onChange={(e) => set(e.target.value)} placeholder="Tulis balasan, atau pilih balasan cepat dan jam kosong" className={FIELD_TEXTAREA} />
      <CopyDraft phone={phone} />
    </div>
  );
}

export type Reply = { id: string; title: string; body: string };
export function QuickReplyPick({ replies, facts, empty }: { replies: Reply[]; facts: ReplyFacts; empty?: React.ReactNode }) {
  const { add } = useDraft();
  if (replies.length === 0) return empty ?? null;
  return (
    <Field label="Balasan Cepat">
      {(c) => (
        <FormCombobox {...c} value="" onChange={(e) => { const r = replies.find((x) => x.id === e.target.value); if (r) add(fillReply(r.body, facts)); }} searchPlaceholder="Cari balasan…">
          <option value="">Pilih balasan</option>
          {replies.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
        </FormCombobox>
      )}
    </Field>
  );
}

type Who = { id: string; name: string };
/** `book`: the chat this answer belongs to. Without it the free times only go into the draft. `canBook`: the role makes appointments (Jadwal WRITERS). */
export function SlotFinder({ ctx, branches, book }: {
  ctx: RenderedContext; branches: Who[];
  book?: { conversation: string; patient: Who | null; contact: { name: string; phone: string }; lead: string | null; canBook: boolean; canRegister: boolean };
}) {
  const [ch, load, loading] = useActionState<ChoicesState, FormData>(choicesAction, {});
  const [slots, find, finding] = useActionState<SlotState, FormData>(slotsAction, {});
  const [s, act, pending] = useActionState<ChatBookState, FormData>(chatBookAction, {});
  const { add } = useDraft();
  const [branch, setBranch] = useState(branches.length === 1 ? branches[0].id : "");
  const [version, setVersion] = useState("");
  const [staff, setStaff] = useState("");
  const [day, setDay] = useState("");
  const [picked, setPicked] = useState<string[]>([]); // starts
  const [by, setBy] = useState("");
  const [registered, setRegistered] = useState<Who | null>(null);
  const [seen, setSeen] = useState(s);
  const d = ch.d?.branch.id === branch ? ch.d : undefined;
  const date = day || d?.today || "";
  const want = [version, staff, date].join("|");
  const shown = !finding && slots.asked === want ? slots : null;
  const zone = d ? (ZONE[d.branch.tz] ?? "") : "";
  if (seen !== s) {
    setSeen(s);
    if (s.done) setPicked([]);
  }
  const patient = book?.patient ?? registered;
  const change = (set: (v: string) => void) => (v: string) => { set(v); setPicked([]); };
  const toggle = (v: string) => setPicked((x) => (x.includes(v) ? x.filter((y) => y !== v) : x.length < MAX_OFFERS ? [...x, v] : x));
  if (!d) {
    return (
      <form action={load} aria-label="Cek jam kosong" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />
        {branches.length === 1 ? <input type="hidden" name="branch" value={branch} /> : (
          <Field label="Cabang">{(c) => (
            <FormSelect {...c} name="branch" value={branch} onChange={(e) => setBranch(e.target.value)}>
              <option value="" disabled>Pilih cabang</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </FormSelect>
          )}</Field>
        )}
        {ch.error && <FormNotice answer={ch} />}
        <SubmitButton variant="outline" size="sm" pendingLabel="Membuka…" aria-disabled={loading || !branch} className="justify-self-start"><CalendarSearch aria-hidden="true" />Cek Jam Kosong</SubmitButton>
      </form>
    );
  }
  const clock = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: d.branch.tz });
  const one = picked.length === 1 ? picked[0] : null;
  // Who does it: everybody who is free at that time, those with a valid permit first
  const free = shown?.slots?.find((x) => x.start === one)?.free ?? [];
  const person = free.find((p) => p.id === by) ?? free.find((p) => !p.permit) ?? free[0];
  return (
    <div className="grid min-w-0 gap-4">
      <form action={(f) => { setPicked([]); find(f); }} aria-label="Cari jam kosong" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />
        <input type="hidden" name="branch" value={branch} /><input type="hidden" name="version" value={version} /><input type="hidden" name="staff" value={staff} />
        <input type="hidden" name="date" value={date} /><input type="hidden" name="tz" value={d.branch.tz} />
        {branches.length > 1 && <p className={FIELD_HINT}>{d.branch.name} · <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => { setBranch(""); setVersion(""); setStaff(""); setDay(""); setPicked([]); }}>Ganti cabang</button></p>}
        <Field label="Layanan">{(c) => (
          <FormCombobox {...c} value={version} onChange={(e) => change(setVersion)(e.target.value)} searchPlaceholder="Cari layanan…">
            <option value="" disabled>Pilih layanan</option>
            {d.services.map((x) => <option key={x.versionId} value={x.versionId}>{x.name}</option>)}
          </FormCombobox>
        )}</Field>
        <Field label="Tanggal">{(c) => <FormDatePicker {...c} value={date} onChange={(e) => change(setDay)(e.target.value)} />}</Field>
        <Field label="Petugas">{(c) => (
          <FormSelect {...c} value={staff} onChange={(e) => change(setStaff)(e.target.value)}>
            <option value="">Siapa saja</option>
            {d.performers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormSelect>
        )}</Field>
        <SubmitButton variant="outline" size="sm" pendingLabel="Mencari…" aria-disabled={finding || !version} className="justify-self-start"><Search aria-hidden="true" />Lihat Jam</SubmitButton>
      </form>
      {shown?.error && <FormNotice answer={shown} />}
      {shown?.slots?.length === 0 && (
        <div className="grid min-w-0 gap-2">
          <p role="status" className="m-0 text-sm">Tidak ada jam kosong pada tanggal ini.</p>
          {!!shown.next?.length && <div className="flex min-w-0 flex-wrap gap-2">{shown.next.map((x) => (
            <Button key={x.date} type="button" variant="outline" size="sm" onClick={() => {
              change(setDay)(x.date);
              const f = new FormData();
              for (const [k, v] of Object.entries({ ctx_t: ctx.t, ctx_r: ctx.r, ctx_b: ctx.b, branch, version, staff, date: x.date, tz: d.branch.tz })) f.set(k, v);
              startTransition(() => find(f));
            }}>{x.label}</Button>))}</div>}
        </div>
      )}
      {!!shown?.slots?.length && (
        <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
          <legend className={`mb-1.5 ${FIELD_LABEL}`}>{`Jam kosong, pilih sampai ${MAX_OFFERS}`}</legend>
          <div className="flex max-h-56 min-w-0 flex-wrap gap-2 overflow-y-auto p-0.5">
            {shown.slots.map((x) => {
              const on = picked.includes(x.start);
              return (
                <label key={x.start} title={x.free.map((p) => p.name).filter(Boolean).join(", ") || undefined} className="inline-flex min-h-[var(--target)] min-w-0 items-center gap-2 rounded-lg border border-border px-2.5 text-sm tabular-nums has-[:checked]:border-primary has-[:checked]:bg-tint-select has-[:disabled]:text-muted-foreground">
                  <input type="checkbox" checked={on} disabled={!on && picked.length >= MAX_OFFERS} onChange={() => toggle(x.start)} className="size-4 accent-primary" />
                  <span>{x.label}</span>
                </label>
              );
            })}
          </div>
          {picked.length > 0 && <Button type="button" size="sm" className="justify-self-start" onClick={() => add(offerText(picked, d.branch.name, d.branch.tz, zone))}>{`Masukkan ke Balasan (${picked.length})`}</Button>}
          {picked.length > 0 && <p className={FIELD_HINT}>Jam ini belum dipesan. Orang lain masih bisa mengambilnya.</p>}
        </fieldset>
      )}
      {book && one && book.canBook && (
        <div className="grid min-w-0 gap-3 border-t border-border pt-4">
          {patient ? (
            <form action={act} key={s.n ?? 0} aria-label="Buat janji dari chat" className="grid min-w-0 gap-3">
              <ContextFields ctx={ctx} /><Key />
              <input type="hidden" name="conversation" value={book.conversation} /><input type="hidden" name="patient" value={patient.id} /><input type="hidden" name="branch" value={branch} />
              <input type="hidden" name="version" value={version} /><input type="hidden" name="start" value={`${one}|${person?.id ?? ""}`} /><input type="hidden" name="lead" value={book.lead ?? ""} />
              <input type="hidden" name="unmatched" value={book.patient ? "" : "1"} />
              <p className="m-0 text-sm [overflow-wrap:anywhere]">{`${d.services.find((x) => x.versionId === version)?.name} untuk ${patient.name}, ${clock.format(new Date(one))} ${zone}.`}</p>
              {free.length > 0 && <Field label="Dikerjakan oleh">{(c) => (
                <FormSelect {...c} value={person?.id ?? ""} onChange={(e) => setBy(e.target.value)}>
                  {free.map((p) => <option key={p.id} value={p.id}>{`${p.name || "Petugas"}${p.permit === "expired" ? " (izin sudah lewat)" : p.permit === "not_valid" ? " (izin belum berlaku)" : ""}`}</option>)}
                </FormSelect>
              )}</Field>}
              <FormNotice answer={s} />
              <SubmitButton size="sm" pendingLabel="Menyimpan…" aria-disabled={pending} className="justify-self-start">Buat Janji</SubmitButton>
            </form>
          ) : book.canRegister ? (
            <>
              <p className={FIELD_HINT}>Untuk membuat janji, cocokkan chat ini dengan pasien di kartu Kontak, atau daftarkan pasien baru.</p>
              <CallerForm ctx={ctx} branch={branch} preset={book.contact} onPick={(p) => setRegistered({ id: p.id, name: p.fullName })} />
            </>
          ) : <p className={FIELD_HINT}>Untuk membuat janji, cocokkan chat ini dengan pasien di kartu Kontak.</p>}
        </div>
      )}
      {book && !book.canBook && one && <p className={FIELD_HINT}>Janji dibuat oleh front office atau CS.</p>}
      {s.done && picked.length === 0 && (
        <div role="status" className="grid min-w-0 gap-2 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm text-success">
          <p className="m-0 font-medium">{`Janji tersimpan, ${clock.format(new Date(s.done.start))} ${zone}.`}</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => add(bookedText(s.done!.start, d.branch.name, d.branch.tz, zone))}>Masukkan Kabar ke Balasan</Button>
            <Button asChild size="sm" variant="outline"><Link href={`/jadwal/${s.done.appointment}`} className="no-underline">Buka Janji</Link></Button>
          </div>
        </div>
      )}
    </div>
  );
}
