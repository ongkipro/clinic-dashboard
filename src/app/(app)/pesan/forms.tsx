"use client";
// Pesan forms (UX-17; T-090). Every write form posts its rendered context (HYG-009 B2-1) and, where the command is keyed, a fresh idempotency
// key (remounted when n moves on; kept after an unknown outcome). The database decides authority, the 24 h window and consent (DEC-102).
import { Plus, RefreshCw, RotateCw, Send, TriangleAlert, UserPlus } from "lucide-react";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { type TemplateDraft, templateTitle } from "../../../modules/messaging/template-drafts";
import type { RenderedContext } from "../../../modules/org/context/context";
import { conversationAction, type FindState, findPatientAction, type PesanState, replyAction, saveTemplateAction, syncTemplatesAction, templateSendAction } from "./actions";
import { DRAFT_ID, DraftField, useDraft } from "./answer";
import { CATEGORY, MATCH_REASON } from "./labels";
import type { PromoState } from "../../../modules/messaging/inbox/inbox";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { SubmitButton } from "../../../components/ui/submit-button";
import { PersonCell } from "../../../components/templates/person";
import { useAnswerCount } from "../../../components/ui/refusal-alert";
import { Key } from "../../../components/ui/form-key";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

// Runs `on` once for every new answer object, while rendering (React's "storing information from previous renders", as useAnswerCount).
function useOnAnswer(s: PesanState, on: () => void) {
  const [seen, setSeen] = useState(s);
  if (seen !== s) {
    setSeen(s);
    on();
  }
}

// The answer to a send. WhatsApp's missing answer is a warning, not a refusal: the message is already in the thread as "Belum pasti terkirim", and
// only a reload starts a new one (the kept key replays the stored message).
function SendAnswer({ answer }: { answer: PesanState }) {
  const n = useAnswerCount(answer);
  if (!answer.unanswered) return <FormNotice answer={answer} />;
  return (
    <div key={n} role="alert" className="grid min-w-0 justify-items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm font-medium text-warning">
      <p className="m-0 flex min-w-0 items-start gap-2"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{answer.error}</span></p>
      <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}><RotateCw aria-hidden="true" />Muat Ulang</Button>
    </div>
  );
}

// The composer: free-form inside the window; otherwise the template picker only (PR-28).
export type Tpl = { id: string; name: string; category: string; param_count: number; body: string };
// In-window shortcuts (DEC-102 (6): no table, no setting): they fill the reply; staff still read and send it.
export type Shortcut = { label: string; text: string };
// `picker`: the clinic's own quick replies. `copy`: nothing leaves from here yet, so the words can be copied into the clinic's WhatsApp.
const Shortcuts = ({ items, set }: { items: Shortcut[]; set: (s: string) => void }) => items.length > 0 && (
  <div role="group" aria-label="Balasan cepat" className="flex min-w-0 flex-wrap gap-2">
    {items.map((q) => <Button key={q.label} type="button" variant="outline" size="sm" onClick={() => set(q.text)}>{q.label}</Button>)}
  </div>
);
/** WhatsApp does not send from here: write, copy, open WhatsApp, and then say that it was answered there. `waiting`: the moment of the patient's last message while nobody
 *  answered it. */
export function AnswerOutside({ ctx, conversation, phone, waiting, shortcuts, picker }: { ctx: RenderedContext; conversation: string; phone: string | null; waiting: string | null; shortcuts: Shortcut[]; picker: React.ReactNode }) {
  const { set } = useDraft();
  const [s, act, pending] = useActionState<PesanState, FormData>(conversationAction, {});
  return (
    <section aria-label="Susun balasan" className="grid min-w-0 gap-3 p-4">
      <Shortcuts items={shortcuts} set={set} />
      {picker}
      <DraftField phone={phone} />
      {waiting && (
        <form action={act} key={s.n ?? 0} aria-label="Sudah dibalas di WhatsApp" className="grid min-w-0 justify-items-start gap-2 border-t border-border pt-3">
          <ContextFields ctx={ctx} /><input type="hidden" name="conversation" value={conversation} /><input type="hidden" name="action" value="answered" /><input type="hidden" name="seen" value={waiting} />
          <p className={hint}>Setelah membalas di WhatsApp klinik, catat di sini supaya pasien ini tidak lagi tertulis menunggu.</p>
          <FormNotice answer={s} />
          <SubmitButton variant="outline" aria-disabled={pending}>Sudah Dibalas di WhatsApp</SubmitButton>
        </form>
      )}
    </section>
  );
}

export function Composer({ ctx, conversation, windowOpen, windowText, templates, promo, shortcuts, picker }: {
  ctx: RenderedContext; conversation: string; windowOpen: boolean; windowText: string | null; templates: Tpl[]; promo: PromoState;
  shortcuts: Shortcut[]; picker?: React.ReactNode;
}) {
  const [s, act, pending] = useActionState<PesanState, FormData>(replyAction, {});
  const [ts, tact, tpending] = useActionState<PesanState, FormData>(templateSendAction, {});
  const [pick, setPick] = useState("");
  // the typed text and template fields live here, so an answer that keeps the form (or remounts it) shows them as typed; a sent message clears them
  const { body, set: setBody } = useDraft();
  const [params, setParams] = useState<string[]>([]);
  useOnAnswer(s, () => { if (s.ok) setBody(""); });
  useOnAnswer(ts, () => { if (ts.ok) setParams([]); });
  // P27: the reason is never told (a stranger's chat must not be linked to a patient who agreed); the gate is the clinic's own state
  const marketingBlocked = promo !== "open";
  const blocked = promo === "locked" ? "kirim promo masih dikunci" : "tidak dapat dikirim ke nomor ini";
  const id = useId();
  const chosen = templates.find((t) => t.id === pick);
  const template = (
    <form action={tact} key={`t${ts.n ?? 0}`} aria-label="Kirim templat" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="conversation" value={conversation} />
      <Field label="Pilih Templat">
        {(f) => (
          <FormCombobox {...f} name="template" value={pick} onChange={(e) => { setPick(e.target.value); setParams([]); }} searchPlaceholder="Cari templat WhatsApp…">
            <option value="">Pilih templat yang disetujui</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id} disabled={t.category === "marketing" && marketingBlocked}>
                {`${templateTitle(t.name)} · ${CATEGORY[t.category] ?? t.category}${t.category === "marketing" && marketingBlocked ? ` (${blocked})` : ""}`}
              </option>
            ))}
          </FormCombobox>
        )}
      </Field>
      {chosen && <p className="m-0 rounded-md bg-muted px-3 py-2 text-sm [overflow-wrap:anywhere]">{chosen.body}</p>}
      {chosen && Array.from({ length: chosen.param_count }, (_, i) => (
        <Field key={i} label={`Isian {{${i + 1}}}`}>
          {(f) => <input {...f} name="param" required maxLength={200} placeholder="Tulis isinya" value={params[i] ?? ""}
            onChange={(e) => { const v = e.target.value; setParams((x) => Array.from({ length: chosen.param_count }, (_, k) => (k === i ? v : x[k] ?? ""))); }} className={input} />}
        </Field>
      ))}
      <SendAnswer answer={ts} />
      <SubmitButton pendingLabel="Mengirim…" variant={windowOpen ? "outline" : "default"} aria-disabled={tpending || !pick} className="justify-self-end"><Send aria-hidden="true" />Kirim Templat</SubmitButton>
    </form>
  );
  return (
    <section aria-label="Balas" className="grid min-w-0 gap-3 p-4">
      {windowOpen ? (
        <>
          <form action={act} key={`r${s.n ?? 0}`} aria-label="Balas pesan" className="grid min-w-0 gap-3">
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="conversation" value={conversation} />
            <Shortcuts items={shortcuts} set={setBody} />
            {picker}
            <label htmlFor={DRAFT_ID} className="sr-only">Balasan</label>
            <textarea id={DRAFT_ID} name="body" rows={3} maxLength={4096} required value={body} onChange={(e) => setBody(e.target.value)} placeholder="Tulis balasan" aria-describedby={`${id}-w`} className={FIELD_TEXTAREA} />
            <SendAnswer answer={s} />
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <p id={`${id}-w`} className={`${hint} min-w-0 flex-[1_1_12rem]`}>{windowText ? `Masih bisa dibalas tanpa templat selama ${windowText}. Setelah itu hanya dengan templat.` : "Bisa dibalas tanpa templat sampai 24 jam setelah pesan terakhir pasien."}</p>
              <SubmitButton pendingLabel="Mengirim…" aria-disabled={pending} className="ml-auto"><Send aria-hidden="true" />Kirim</SubmitButton>
            </div>
          </form>
          <Disclosure summary="Kirim templat" open={!!(ts.error || ts.ok)}><div className="pt-2">{template}</div></Disclosure>
        </>
      ) : (
        <>
          <p role="status" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-sm font-medium text-warning">Pesan terakhir pasien sudah lewat 24 jam, jadi WhatsApp hanya menerima templat. Pilih templat.</p>
          {template}
        </>
      )}
    </section>
  );
}

// Tugaskan / Ambil / Lepas / Arahkan / Selesai / Buka Lagi. `staffOptions`: the inbox staff a manager may hand the conversation to (the
// database checks each is an active inbox member of the conversation's branch).
export function ConversationActions({ ctx, conversation, assigned, state, branchOptions, unrouted, staffOptions = [] }: {
  ctx: RenderedContext; conversation: string; assigned: boolean; state: string; branchOptions: { id: string; name: string }[]; unrouted: boolean;
  staffOptions?: { id: string; name: string }[];
}) {
  const [a, aact, apending] = useActionState<PesanState, FormData>(conversationAction, {});
  const [s, act, pending] = useActionState<PesanState, FormData>(conversationAction, {});
  return (
    <>
      {staffOptions.length > 0 && (
        <form action={aact} key={`g${a.n ?? 0}`} aria-label="Tugaskan percakapan" className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><input type="hidden" name="conversation" value={conversation} /><input type="hidden" name="action" value="assign" />
          <Field label="Tugaskan ke">
            {(f) => (
              <FormCombobox {...f} name="target" defaultValue="" searchPlaceholder="Cari staf…">
                <option value="" disabled>Pilih staf</option>
                {staffOptions.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </FormCombobox>
            )}
          </Field>
          <FormNotice answer={a} />
          <SubmitButton variant="outline" size="sm" aria-disabled={apending} className="justify-self-start">Tugaskan</SubmitButton>
        </form>
      )}
      <form action={act} key={`c${s.n ?? 0}`} aria-label="Kelola percakapan" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} /><input type="hidden" name="conversation" value={conversation} />
        {unrouted && branchOptions.length > 0 && (
          <Field label="Arahkan ke cabang">
            {(f) => (
              <FormSelect {...f} name="target" defaultValue="">
                <option value="" disabled>Pilih cabang</option>
                {branchOptions.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </FormSelect>
            )}
          </Field>
        )}
        <FormNotice answer={s} />
        <div className="flex min-w-0 flex-wrap gap-2">
          {unrouted && branchOptions.length > 0 && <SubmitButton name="action" value="route" variant="outline" size="sm" aria-disabled={pending}>Arahkan</SubmitButton>}
          {state === "open"
            ? <SubmitButton name="action" value="close" variant="outline" size="sm" aria-disabled={pending}>Tandai Selesai</SubmitButton>
            : <SubmitButton name="action" value="reopen" variant="outline" size="sm" aria-disabled={pending}>Buka Lagi</SubmitButton>}
          {assigned && <SubmitButton name="action" value="unassign" variant="ghost" size="sm" aria-disabled={pending}>Lepas</SubmitButton>}
        </div>
      </form>
    </>
  );
}

// Ambil: assign the conversation to oneself.
export function TakeForm({ ctx, conversation, me }: { ctx: RenderedContext; conversation: string; me: string }) {
  const [s, act, pending] = useActionState<PesanState, FormData>(conversationAction, {});
  return (
    <form action={act} key={`a${s.n ?? 0}`} aria-label="Ambil percakapan" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><input type="hidden" name="conversation" value={conversation} />
      <input type="hidden" name="action" value="assign" /><input type="hidden" name="target" value={me} />
      <FormNotice answer={s} />
      <SubmitButton variant="outline" size="sm" aria-disabled={pending} className="justify-self-start"><UserPlus aria-hidden="true" />Ambil</SubmitButton>
    </form>
  );
}

// Cocokkan Pasien for an unmatched conversation: POST search (PR-76), then Pilih (inbox_conversation_update match).
export function MatchPatient({ ctx, conversation }: { ctx: RenderedContext; conversation: string }) {
  const [f, find, finding] = useActionState<FindState, FormData>(findPatientAction, {});
  const [s, act, pending] = useActionState<PesanState, FormData>(conversationAction, {});
  const id = useId();
  return (
    <div className="grid min-w-0 gap-2">
      <form action={find} key={`q${f.n ?? 0}`} role="search" aria-label="Cari pasien untuk percakapan" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} />
        <label htmlFor={`${id}-q`} className={FIELD_LABEL}>Cocokkan dengan pasien</label>
        <div className="flex min-w-0 flex-wrap gap-2">
          <input id={`${id}-q`} name="q" type="search" defaultValue={f.q ?? ""} minLength={2} maxLength={80} autoComplete="off" placeholder="Nama, No. RM atau nomor HP" className={`${input} flex-[1_1_10rem]`} />
          <Button type="submit" variant="outline" aria-disabled={finding}>Cari</Button>
        </div>
      </form>
      {f.error && <p role="alert" className="m-0 text-sm text-destructive [overflow-wrap:anywhere]">{f.error}</p>}
      {f.rows && f.rows.length === 0 && <p role="status" className={hint}>Tidak ada pasien yang cocok. Daftarkan pasien di Pendaftaran Pasien lebih dulu.</p>}
      {f.rows && f.rows.length > 0 && (
        <ul aria-label="Hasil pencarian pasien" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {f.rows.map((r) => (
            <li key={r.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
              <PersonCell name={r.fullName} detail={[r.mrn, `lahir ${r.birthYear}`, r.maskedPhone].filter(Boolean).join(" · ")} />
              <form action={act} key={`m${s.n ?? 0}-${r.id}`} aria-label={`Cocokkan dengan ${r.fullName}`} className="ml-auto grid min-w-0 justify-items-end gap-2">
                <ContextFields ctx={ctx} /><input type="hidden" name="conversation" value={conversation} />
                <input type="hidden" name="action" value="match" /><input type="hidden" name="target" value={r.id} />
                {s.needsReason && s.values?.target === r.id && (
                  <Field label="Alasan memakai nomor ini">
                    {(c) => (
                      <FormSelect {...c} name="reason" required defaultValue={s.values?.reason ?? ""}>
                        <option value="" disabled>Pilih alasan</option>
                        {Object.entries(MATCH_REASON).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                      </FormSelect>
                    )}
                  </Field>
                )}
                <Button type="submit" variant="outline" size="sm" aria-disabled={pending}>Pilih</Button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <FormNotice answer={s} />
    </div>
  );
}

// Templat: the sync (shown only while a WABA is connected: without one nothing reaches Meta) and a neutral draft (W-05), saved in the clinic only.
export function SyncTemplates({ ctx }: { ctx: RenderedContext }) {
  const [ss, sact, spending] = useActionState<PesanState, FormData>(syncTemplatesAction, {});
  return (
    <form action={sact} key={`s${ss.n ?? 0}`} aria-label="Sinkronkan templat" className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} />
      <SubmitButton pendingLabel="Mengambil…" variant="outline" size="sm" aria-disabled={spending}><RefreshCw aria-hidden="true" />Sinkronkan dari Meta</SubmitButton>
      <FormNotice answer={ss} />
    </form>
  );
}
/** `start`: one of the ready drafts, filled in; without it an empty form from the page head. */
export function TemplateForm({ ctx, start }: { ctx: RenderedContext; start?: TemplateDraft }) {
  const [s, act] = useActionState<PesanState, FormData>(saveTemplateAction, {});
  const v: Partial<Record<string, string>> = s.values ?? start ?? {};
  return (
    <FormSheet label={start ? "Buat Draf Ini" : "Buat Draf Templat"} buttonLabel={start && `Buat draf ${start.label}`} note={start ? "Nama dan urutan isiannya sudah cocok untuk Otomasi. Kalimatnya boleh diubah, namanya jangan. Belum dikirim ke Meta." : "Tersimpan di klinik dulu. Belum dikirim ke Meta."} icon={<Plus aria-hidden="true" />} prominent={!start} answer={s}>
      {(key, fresh) => (
        <form action={act} key={`d${s.n ?? 0}`} aria-label="Draf templat" className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />{key}
          <Field label="Nama" help="Huruf kecil, angka dan garis bawah.">
            {(f) => <input {...f} name="name" required maxLength={128} defaultValue={v.name ?? ""} placeholder="Contoh: pengingat_janji" className={input} />}
          </Field>
          <Field label="Kategori">
            {(f) => (
              <FormSelect {...f} name="category" defaultValue={v.category ?? "utility"}>
                {Object.entries(CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
          <Field label="Isi" help={"Tanpa diagnosis, tindakan, obat atau foto. Bagian yang berubah ditulis {{1}}, {{2}}, dan seterusnya; contoh \"Halo {{1}}, jadwal Anda {{2}}\" terkirim sebagai \"Halo Rina, jadwal Anda 3 Des 2026 13.00 WIB\". Templat promosi mendapat baris \"Balas BERHENTI bila tidak ingin menerima pesan promo.\" di akhir."}>
            {(f) => <textarea {...f} name="body" rows={4} maxLength={1024} required defaultValue={v.body ?? ""} placeholder="Contoh: Halo {{1}}, janji Anda besok pukul {{2}}." className={FIELD_TEXTAREA} />}
          </Field>
          {fresh && <FormNotice answer={s.ok ? {} : s} />}
          <SheetButtons save="Simpan Draf" />
        </form>
      )}
    </FormSheet>
  );
}
