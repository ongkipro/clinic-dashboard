"use client";
// Pesan forms (UX-17; T-090). Every write form posts its rendered context (HYG-009 B2-1) and, where the command is keyed, a fresh idempotency
// key (remounted after every answer: n). The database decides authority, the 24 h window and consent (DEC-102).
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { conversationAction, type FindState, findPatientAction, flagAction, type PesanState, replyAction, saveTemplateAction, syncTemplatesAction, templateSendAction } from "./actions";
import { CATEGORY } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_INPUT } from "../../../components/ui/form-styles";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

function Notice({ s }: { s: PesanState }) {
  return (
    <>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)] [overflow-wrap:anywhere]">{s.error}</p>}
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success [overflow-wrap:anywhere]">{s.ok}</p>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// The composer: free-form inside the window; otherwise the template picker only (PR-28).
export type Tpl = { id: string; name: string; category: string; param_count: number; body: string };
// In-window shortcuts (DEC-102 (6): no table, no setting): they fill the reply; staff still read and send it.
export type Shortcut = { label: string; text: string };
export function Composer({ ctx, conversation, windowOpen, windowText, templates, marketingBlocked, shortcuts }: {
  ctx: RenderedContext; conversation: string; windowOpen: boolean; windowText: string | null; templates: Tpl[]; marketingBlocked: boolean; shortcuts: Shortcut[];
}) {
  const [s, act, pending] = useActionState<PesanState, FormData>(replyAction, {});
  const [ts, tact, tpending] = useActionState<PesanState, FormData>(templateSendAction, {});
  const [pick, setPick] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const id = useId();
  const chosen = templates.find((t) => t.id === pick);
  return (
    <section aria-label="Balas" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      {windowOpen ? (
        <form action={act} key={`r${s.n ?? 0}`} aria-label="Balas pesan" className="grid min-w-0 gap-2.5">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="conversation" value={conversation} />
          {shortcuts.length > 0 && (
            <div role="group" aria-label="Balasan cepat" className="flex min-w-0 flex-wrap gap-2">
              {shortcuts.map((q) => <Button key={q.label} type="button" variant="outline" size="sm" onClick={() => setDraft(q.text)}>{q.label}</Button>)}
            </div>
          )}
          <label htmlFor={`${id}-b`} className="text-sm font-medium text-foreground">Balasan</label>
          <textarea id={`${id}-b`} key={draft ?? "none"} name="body" rows={3} maxLength={4096} required defaultValue={draft ?? s.values?.body ?? ""} placeholder="Tulis balasan pesan" aria-describedby={`${id}-w`} className={`${input} py-2`} />
          <p id={`${id}-w`} className={hint}>{windowText ? `Jendela layanan 24 jam: sisa ${windowText}.` : "Jendela layanan 24 jam terbuka."}</p>
          <Notice s={s} />
          <Button type="submit" aria-disabled={pending} className="justify-self-start">Kirim</Button>
        </form>
      ) : (
        <p role="status" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-sm font-medium text-warning">Jendela 24 jam habis — pilih templat.</p>
      )}
      <form action={tact} key={`t${ts.n ?? 0}`} aria-label="Kirim templat" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="conversation" value={conversation} />
        <label htmlFor={`${id}-t`}>Pilih Templat</label>
        <FormCombobox id={`${id}-t`} name="template" value={pick} onChange={(e) => setPick(e.target.value)} searchPlaceholder="Cari templat WhatsApp…">
          <option value="">Pilih templat yang disetujui</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id} disabled={t.category === "marketing" && marketingBlocked}>
              {`${t.name} · ${CATEGORY[t.category] ?? t.category}${t.category === "marketing" && marketingBlocked ? " (pasien tidak setuju promosi)" : ""}`}
            </option>
          ))}
        </FormCombobox>
        {chosen && <p className={hint}>{chosen.body}</p>}
        {chosen && Array.from({ length: chosen.param_count }, (_, i) => (
          <div key={i} className="grid min-w-0 content-start gap-1">
            <label htmlFor={`${id}-p${i}`}>{`Isian {{${i + 1}}}`}</label>
            <input id={`${id}-p${i}`} name="param" required maxLength={200} placeholder={`Isi parameter {{${i + 1}}}`} className={input} />
          </div>
        ))}
        <Notice s={ts} />
        <Button type="submit" variant={windowOpen ? "secondary" : "default"} aria-disabled={tpending || !pick} className="justify-self-start">Kirim Templat</Button>
      </form>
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
  const id = useId();
  return (
    <div className="grid min-w-0 gap-3">
    {staffOptions.length > 0 && (
      <form action={aact} key={`g${a.n ?? 0}`} aria-label="Tugaskan percakapan" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} /><input type="hidden" name="conversation" value={conversation} /><input type="hidden" name="action" value="assign" />
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-s`}>Tugaskan ke</label>
          <FormCombobox id={`${id}-s`} name="target" defaultValue="" searchPlaceholder="Cari staf…">
            <option value="" disabled>Pilih staf</option>
            {staffOptions.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormCombobox>
        </div>
        <Notice s={a} />
        <Button type="submit" variant="secondary" aria-disabled={apending} className="justify-self-start">Tugaskan</Button>
      </form>
    )}
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Kelola percakapan" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><input type="hidden" name="conversation" value={conversation} />
      {unrouted && branchOptions.length > 0 && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-b`}>Arahkan ke cabang</label>
          <FormSelect id={`${id}-b`} name="target" defaultValue="">
            <option value="">Pilih cabang</option>
            {branchOptions.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </FormSelect>
        </div>
      )}
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        {unrouted && branchOptions.length > 0 && <Button type="submit" name="action" value="route" variant="secondary" aria-disabled={pending}>Arahkan</Button>}
        {assigned && <Button type="submit" name="action" value="unassign" variant="secondary" aria-disabled={pending}>Lepas</Button>}
        {state === "open"
          ? <Button type="submit" name="action" value="close" variant="secondary" aria-disabled={pending}>Tandai Selesai</Button>
          : <Button type="submit" name="action" value="reopen" variant="secondary" aria-disabled={pending}>Buka Lagi</Button>}
      </div>
    </form>
    </div>
  );
}

// Ambil: assign the conversation to oneself.
export function TakeForm({ ctx, conversation, me }: { ctx: RenderedContext; conversation: string; me: string }) {
  const [s, act, pending] = useActionState<PesanState, FormData>(conversationAction, {});
  return (
    <form action={act} key={`a${s.n ?? 0}`} aria-label="Ambil percakapan" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><input type="hidden" name="conversation" value={conversation} />
      <input type="hidden" name="action" value="assign" /><input type="hidden" name="target" value={me} />
      <Notice s={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">Ambil</Button>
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
        <label htmlFor={`${id}-q`}>Cari pasien</label>
        <div className="flex min-w-0 flex-wrap gap-2">
          <input id={`${id}-q`} name="q" type="search" defaultValue={f.q ?? ""} minLength={2} maxLength={80} autoComplete="off" placeholder="Nama, No. RM atau nomor HP" className={`${input} flex-[1_1_12rem]`} />
          <Button type="submit" variant="secondary" aria-disabled={finding}>Cari</Button>
        </div>
      </form>
      {f.error && <p role="alert" className="m-0 text-[var(--danger)] [overflow-wrap:anywhere]">{f.error}</p>}
      {f.rows && f.rows.length === 0 && <p role="status" className={hint}>Tidak ada pasien yang cocok. Daftarkan pasien di Pendaftaran Pasien lebih dulu.</p>}
      {f.rows && f.rows.length > 0 && (
        <ul aria-label="Hasil pencarian pasien" className="m-0 grid min-w-0 list-none gap-2 p-0">
          {f.rows.map((r) => (
            <li key={r.id} className="grid min-w-0 gap-1">
              <span className="font-semibold [overflow-wrap:anywhere]">{r.fullName}</span>
              <span className={hint}>{[r.mrn, `lahir ${r.birthYear}`, r.maskedPhone].filter(Boolean).join(" · ")}</span>
              <form action={act} key={`m${s.n ?? 0}-${r.id}`} aria-label={`Cocokkan dengan ${r.fullName}`}>
                <ContextFields ctx={ctx} /><input type="hidden" name="conversation" value={conversation} />
                <input type="hidden" name="action" value="match" /><input type="hidden" name="target" value={r.id} />
                <Button type="submit" variant="secondary" size="sm" aria-disabled={pending}>Pilih</Button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <Notice s={s} />
    </div>
  );
}

// Tandai Keluhan on one inbound message (PR-43; T-091): Klinis (clinicians on duty) or Layanan (the branch manager); the staff write their own
// short summary — the message body is never copied. A manager flags Layanan only (the database refuses Klinis for it).
export function FlagForm({ ctx, conversation, message, layananOnly }: { ctx: RenderedContext; conversation: string; message: string; layananOnly: boolean }) {
  const [s, act, pending] = useActionState<PesanState, FormData>(flagAction, {});
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState(layananOnly ? "layanan" : "klinis");
  const id = useId();
  if (!open) {
    return (
      <div className="grid min-w-0 gap-1">
        <Button type="button" variant="plain" size="sm" className="justify-self-start px-0" aria-expanded={false} onClick={() => setOpen(true)}>Tandai Keluhan</Button>
        <Notice s={s} />
      </div>
    );
  }
  return (
    <form action={act} key={`f${s.n ?? 0}`} aria-label="Tandai keluhan" className="grid min-w-0 gap-2 rounded-[var(--radius-field)] border border-border bg-card p-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="conversation" value={conversation} /><input type="hidden" name="message" value={message} />
      {layananOnly ? <input type="hidden" name="kind" value="layanan" /> : (
        <div className="grid min-w-0 content-start gap-1">
          <span id={`${id}-k`} className="text-sm font-medium text-foreground">Jenis keluhan</span>
          <FormSegmented name="kind" value={kind} onValueChange={setKind} aria-labelledby={`${id}-k`}
            options={[{ value: "klinis", label: "Klinis" }, { value: "layanan", label: "Layanan" }]} />
        </div>
      )}
      {kind === "layanan" && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-c`}>Kategori</label>
          <FormSelect id={`${id}-c`} name="category" defaultValue={s.values?.category ?? "waktu_tunggu"}>
            <option value="waktu_tunggu">Waktu tunggu</option><option value="tagihan">Tagihan</option>
            <option value="sikap_staf">Sikap staf</option><option value="lainnya">Lainnya</option>
          </FormSelect>
        </div>
      )}
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-s`}>Ringkasan keluhan</label>
        <textarea id={`${id}-s`} name="summary" rows={2} required minLength={3} maxLength={1000} defaultValue={s.values?.summary ?? ""}
          placeholder="Tulis ringkasan dengan kata-kata Anda sendiri" className={`${input} py-2`} aria-describedby={`${id}-h`} />
        <p id={`${id}-h`} className={hint}>{kind === "klinis" ? "Diteruskan ke tenaga klinis yang bertugas. Isi pesan pasien tidak disalin." : "Diteruskan ke manajer cabang. Isi pesan pasien tidak disalin."}</p>
      </div>
      <Notice s={s} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" aria-disabled={pending}>Tandai Keluhan</Button>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Batal</Button>
      </div>
    </form>
  );
}

// Templat: the sync (a header action) and a neutral draft (W-05). `connected`: a WABA exists; without one nothing reaches Meta, so the sync is
// disabled with the reason and the draft is saved locally only.
export function SyncTemplates({ ctx, connected }: { ctx: RenderedContext; connected: boolean }) {
  const [ss, sact, spending] = useActionState<PesanState, FormData>(syncTemplatesAction, {});
  return (
    <form action={sact} key={`s${ss.n ?? 0}`} aria-label="Sinkronkan templat" className="grid min-w-0 justify-items-start gap-1">
      <ContextFields ctx={ctx} />
      <Button type="submit" variant="outline" size="sm" disabled={!connected} aria-disabled={spending || !connected}>Sinkronkan dari Meta</Button>
      <Notice s={ss} />
    </form>
  );
}
export function TemplateForms({ ctx }: { ctx: RenderedContext }) {
  const [s, act, pending] = useActionState<PesanState, FormData>(saveTemplateAction, {});
  const id = useId();
  const v = s.values ?? {};
  // W20 rounds 3-4: every answer (refusal or success) opens the sheet over its message. `open` alone only changes on a transition
  // (`open={!!s.error}` folded the sheet over "Draf templat disimpan."; a folded sheet stayed folded on a second answer), so the
  // sheet is keyed by the answer count and mounts afresh, open, on each one.
  return (
    <details key={`t${s.n ?? 0}`} className="w-full max-w-3xl min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs" open={!!(s.error || s.ok)}>
      <summary className="flex min-h-[var(--target)] cursor-pointer items-center text-base font-semibold text-foreground">Buat Draf Templat</summary>
      <form action={act} key={`d${s.n ?? 0}`} aria-label="Draf templat" className="mt-3 grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key />
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-n`}>Nama</label>
          <input id={`${id}-n`} name="name" required maxLength={128} defaultValue={v.name ?? ""} placeholder="Contoh: pengingat_janji" aria-describedby={`${id}-n-h`} className={input} />
          <p id={`${id}-n-h`} className={hint}>Huruf kecil, angka dan garis bawah, contoh pengingat_janji.</p>
        </div>
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-c`}>Kategori</label>
          <FormSelect id={`${id}-c`} name="category" defaultValue={v.category ?? "utility"}>
            {Object.entries(CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        </div>
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-b`}>Isi</label>
          <textarea id={`${id}-b`} name="body" rows={3} maxLength={1024} required defaultValue={v.body ?? ""} placeholder="Tulis isi templat pesan (tanpa data klinis)" aria-describedby={`${id}-b-h`} className={`${input} py-2`} />
          <p id={`${id}-b-h`} className={hint}>{"Tanpa diagnosis, tindakan, obat atau foto. Bagian yang berubah ditulis {{1}}, {{2}}, dan seterusnya; contoh \"Halo {{1}}, jadwal Anda {{2}}\" terkirim sebagai \"Halo Rina, jadwal Anda 3 Des 2026 13.00 WIB\"."}</p>
        </div>
        <Notice s={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan Draf</Button>
      </form>
    </details>
  );
}
