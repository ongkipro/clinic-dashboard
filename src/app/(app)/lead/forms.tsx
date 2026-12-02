"use client";
// Lead forms (UX-18; T-092). Every write form posts its rendered context (HYG-009 B2-1) and, where the command is keyed, a fresh idempotency
// key (remounted after every answer: n). The database decides authority and the facts behind each step (DEC-104).
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { campaignAction, createLeadAction, followupAction, type LeadState, leadUpdateAction, type MatchFindState, matchSearchAction, stageAction, surveyAction } from "./actions";
import { CHANNEL, DONE_OUTCOME, LOST, SOURCE } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormSegmented } from "../../../components/ui/form-segmented";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
type Opt = { id: string; name: string };

function Notice({ s }: { s: LeadState }) {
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
function F({ id, label, children, help }: { id: string; label: string; children: React.ReactNode; help?: string }) {
  return (
    <div className="grid min-w-0 content-start gap-1">
      <label htmlFor={id}>{label}</label>
      {children}
      {help && <p id={`${id}-h`} className={hint}>{help}</p>}
    </div>
  );
}
function Sheet({ label, open: initial, children }: { label: string; open?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(!!initial);
  if (!open) return <Button type="button" onClick={() => setOpen(true)} className="justify-self-start">{label}</Button>;
  return (
    <section aria-label={label} className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 min-w-0 text-base font-semibold text-foreground">{label}</h2>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Tutup</Button>
      </div>
      {children}
    </section>
  );
}

export function CreateLeadForm({ ctx, campaigns }: { ctx: RenderedContext; campaigns: Opt[] }) {
  const [s, act, pending] = useActionState<LeadState, FormData>(createLeadAction, {});
  const v = s.values ?? {};
  const id = useId();
  return (
    <Sheet label="Tambah Lead" open={!!s.error}>
      <form action={act} key={`c${s.n ?? 0}`} aria-label="Tambah lead" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key />
        <F id={`${id}-n`} label="Nama kontak"><FormInput id={`${id}-n`} lock="letters" name="contact_name" required maxLength={120} defaultValue={v.contact_name ?? ""} placeholder="Masukkan nama kontak" /></F>
        <F id={`${id}-p`} label="Telepon (opsional)" help="Diawali +62, contoh +6281234567890.">
          <FormInput id={`${id}-p`} lock="phone" name="contact_phone" defaultValue={v.contact_phone ?? ""} placeholder="Contoh: +6281234567890" aria-describedby={`${id}-p-h`} />
        </F>
        <F id={`${id}-s`} label="Sumber">
          <FormSelect id={`${id}-s`} name="source" defaultValue={v.source ?? "walk_in"}>
            {Object.entries(SOURCE).filter(([k]) => k !== "whatsapp").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        </F>
        {campaigns.length > 0 && (
          <F id={`${id}-k`} label="Kampanye (opsional)">
            <FormCombobox id={`${id}-k`} name="campaign" defaultValue={v.campaign ?? ""} searchPlaceholder="Cari kampanye…">
              <option value="">Tanpa kampanye</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </FormCombobox>
          </F>
        )}
        <p className={hint}>Lead dari WhatsApp dibuat dari percakapan di Pesan.</p>
        <Notice s={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan Lead</Button>
      </form>
    </Sheet>
  );
}

// Ubah Status: the next step (the database checks its fact), Tandai Hilang, Buka Kembali. `held`: the step cannot be taken yet from this page
// (an unmatched lead must be matched first), so the button is disabled with the blocker as its description instead of offered and refused.
export function StageForms({ ctx, lead, stage, next, ready, blocker, held }: {
  ctx: RenderedContext; lead: string; stage: string; next?: { to: string; label: string }; ready: boolean; blocker: React.ReactNode; held?: boolean;
}) {
  const [s, act, pending] = useActionState<LeadState, FormData>(stageAction, {});
  const [ls, lact, lpending] = useActionState<LeadState, FormData>(stageAction, {});
  const [reason, setReason] = useState("");
  const id = useId();
  if (stage === "lost") {
    return (
      <form action={act} key={`r${s.n ?? 0}`} aria-label="Buka kembali lead" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="to" value="new" />
        <Notice s={s} />
        <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">Buka Kembali</Button>
      </form>
    );
  }
  if (stage === "converted") return null;
  return (
    <div className="grid min-w-0 gap-3">
      {next && (
        <form action={act} key={`n${s.n ?? 0}`} aria-label="Tahap berikutnya" className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="to" value={next.to} />
          {!ready && blocker && <p id={`${id}-blk`} role="status" className="m-0 rounded-[var(--radius-field)] bg-[var(--warning-soft)] px-3 py-2">{blocker}</p>}
          <Notice s={s} />
          <Button type="submit" disabled={held} aria-disabled={pending || held} aria-describedby={held && blocker ? `${id}-blk` : undefined} className="justify-self-start">{next.label}</Button>
        </form>
      )}
      {/* The negative outcome stays behind its own control (one tinted action per view; the reason list opens on demand). */}
      <details className="min-w-0 border-t border-[var(--separator)] pt-3 [border-top-width:0.5px]" open={!!ls.error}>
        <summary className="inline-flex min-h-[var(--target)] cursor-pointer items-center font-semibold text-[var(--danger)]">Tandai Hilang…</summary>
        <form action={lact} key={`l${ls.n ?? 0}`} aria-label="Tandai hilang" className="grid w-full max-w-sm min-w-0 gap-2 pt-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="to" value="lost" />
          <F id={`${id}-r`} label="Alasan hilang">
            <FormSelect id={`${id}-r`} name="reason" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Pilih alasan</option>
              {Object.entries(LOST).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          </F>
          {reason === "lainnya" && (
            <F id={`${id}-t`} label="Catatan"><textarea id={`${id}-t`} name="note" rows={2} maxLength={500} required placeholder="Tulis alasan lainnya" className={`${input} py-2`} /></F>
          )}
          <Notice s={ls} />
          <Button type="submit" variant="destructive" aria-disabled={lpending || !reason} className="justify-self-start">Tandai Hilang</Button>
        </form>
      </details>
    </div>
  );
}

// Cocokkan Pasien: the search is a POST action (the query never enters a URL, history or access log: PR-76); Pilih on one result matches.
export function MatchSearch({ ctx, lead }: { ctx: RenderedContext; lead: string }) {
  const [s, act, pending] = useActionState<MatchFindState, FormData>(matchSearchAction, {});
  const id = useId();
  return (
    <div className="grid min-w-0 gap-2">
      <form action={act} key={`q${s.n ?? 0}`} role="search" aria-label="Cari pasien untuk lead" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} />
        <label htmlFor={`${id}-q`}>Cari pasien</label>
        <div className="flex min-w-0 flex-wrap gap-2">
          <input id={`${id}-q`} name="q" type="search" defaultValue={s.q ?? ""} minLength={2} maxLength={80} autoComplete="off"
            placeholder="Nama, No. RM atau nomor HP" className={`${input} max-w-md flex-[1_1_14rem]`} />
          <Button type="submit" variant="secondary" aria-disabled={pending}>Cari</Button>
        </div>
      </form>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)] [overflow-wrap:anywhere]">{s.error}</p>}
      {s.rows && s.rows.length === 0 && <p role="status" className={hint}>Tidak ada pasien yang cocok. Daftarkan pasien di Pendaftaran Pasien lebih dulu.</p>}
      {s.rows && s.rows.length > 0 && (
        <ul aria-label="Hasil pencarian pasien" className="m-0 grid min-w-0 list-none gap-2 p-0">
          {s.rows.map((r) => (
            <li key={r.id} className="grid min-w-0 content-start gap-1">
              <p className="m-0 font-semibold [overflow-wrap:anywhere]">{r.fullName}</p>
              <p className={hint}>{[r.mrn, `lahir ${r.birthYear}`, r.maskedPhone, r.branch].filter(Boolean).join(" · ")}</p>
              <MatchForm ctx={ctx} lead={lead} patient={r.id} name={r.fullName} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Tindak Lanjut row actions (T-093): Selesai with an outcome, Tunda to a later date, Lewati with a reason, Ambil / Lepas. One sheet open at a
// time; each form carries its own idempotency key (remounted after every answer: n). The database decides the queue, the bounds and the dates.
export function FollowupActions({ ctx, id, label, me, assignee, snoozeMin, snoozeMax, view, scope }: {
  ctx: RenderedContext; id: string; label: string; me: string; assignee: string | null; snoozeMin: string; snoozeMax: string; view: string; scope: string;
}) {
  const [s, act, pending] = useActionState<LeadState, FormData>(followupAction, {});
  const [open, setOpen] = useState<"" | "done" | "snooze" | "dismiss">("");
  const [outcome, setOutcome] = useState("dihubungi");
  const fid = useId();
  // a plain function (not a nested component), so each form's Key keeps its state across renders
  const hidden = (action: string) => (
    <><ContextFields ctx={ctx} /><Key /><input type="hidden" name="followup" value={id} /><input type="hidden" name="action" value={action} />
      <input type="hidden" name="tampilan" value={view} /><input type="hidden" name="lingkup" value={scope} /></>
  );
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap gap-x-1 gap-y-1">
        {(["done", "snooze", "dismiss"] as const).map((k) => (
          <Button key={k} type="button" variant="plain" size="sm" className="px-2 first:pl-0" aria-expanded={open === k} onClick={() => setOpen(open === k ? "" : k)}>
            {k === "done" ? "Selesai" : k === "snooze" ? "Tunda" : "Lewati"}<span className="sr-only">{` ${label}`}</span>
          </Button>
        ))}
        {(!assignee || assignee === me) && (
          <form action={act} key={`a${s.n ?? 0}`} aria-label={`${assignee ? "Lepas" : "Ambil"} ${label}`}>
            {hidden(assignee ? "unassign" : "assign")}{!assignee && <input type="hidden" name="target" value={me} />}
            <Button type="submit" variant="plain" size="sm" className="px-2" aria-disabled={pending}>{assignee ? "Lepas" : "Ambil"}<span className="sr-only">{` ${label}`}</span></Button>
          </form>
        )}
      </div>
      {open === "done" && (
        <form action={act} key={`d${s.n ?? 0}`} aria-label={`Selesai ${label}`} className="grid w-full max-w-md min-w-0 gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
          {hidden("done")}
          <F id={`${fid}-o`} label="Hasil">
            <FormSelect id={`${fid}-o`} name="outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
              {Object.entries(DONE_OUTCOME).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          </F>
          <F id={`${fid}-n`} label={outcome === "lainnya" ? "Catatan" : "Catatan (opsional)"}>
            <input id={`${fid}-n`} name="note" maxLength={500} required={outcome === "lainnya"} defaultValue={s.values?.note ?? ""} placeholder="Tulis catatan singkat" className={input} />
          </F>
          <Notice s={s} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" aria-disabled={pending}>Tandai Selesai</Button>
            <Button type="button" variant="plain" onClick={() => setOpen("")}>Batal</Button>
          </div>
        </form>
      )}
      {open === "snooze" && (
        <form action={act} key={`s${s.n ?? 0}`} aria-label={`Tunda ${label}`} className="grid w-full max-w-md min-w-0 gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
          {hidden("snooze")}
          <F id={`${fid}-t`} label="Tunda sampai">
            <FormDatePicker id={`${fid}-t`} name="due_on" required min={snoozeMin} max={snoozeMax} defaultValue={s.values?.due_on ?? snoozeMin} />
          </F>
          <Notice s={s} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" aria-disabled={pending}>Tunda</Button>
            <Button type="button" variant="plain" onClick={() => setOpen("")}>Batal</Button>
          </div>
        </form>
      )}
      {open === "dismiss" && (
        <form action={act} key={`x${s.n ?? 0}`} aria-label={`Lewati ${label}`} className="grid w-full max-w-md min-w-0 gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
          {hidden("dismiss")}
          <p className={hint}>Lewati tindak lanjut ini? Tugas ditutup tanpa menghubungi pasien.</p>
          <F id={`${fid}-x`} label="Alasan">
            <input id={`${fid}-x`} name="note" required minLength={3} maxLength={500} defaultValue={s.values?.note ?? ""} placeholder="Tulis alasan dilewati" className={input} />
          </F>
          <Notice s={s} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" aria-disabled={pending}>Lewati</Button>
            <Button type="button" variant="plain" onClick={() => setOpen("")}>Batal</Button>
          </div>
        </form>
      )}
      {!open && <Notice s={s} />}
    </div>
  );
}

// Penanganan: Ambil / Lepas, Arahkan ke Cabang, Pilih Kampanye.
export function HandlingForms({ ctx, lead, me, assignee, branchId, branches, campaigns, campaignId }: {
  ctx: RenderedContext; lead: string; me: string; assignee: string | null; branchId: string | null; branches: Opt[]; campaigns: Opt[]; campaignId: string | null;
}) {
  const [s, act, pending] = useActionState<LeadState, FormData>(leadUpdateAction, {});
  const id = useId();
  return (
    <div className="grid min-w-0 gap-3">
      <form action={act} key={`a${s.n ?? 0}`} aria-label="Penanganan lead" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} /><input type="hidden" name="lead" value={lead} />
        <input type="hidden" name="action" value={assignee ? "unassign" : "assign"} /><input type="hidden" name="target" value={me} />
        <Notice s={s} />
        {(!assignee || assignee === me) && (
          <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">{assignee ? "Lepas" : "Ambil"}</Button>
        )}
      </form>
      {!branchId && branches.length > 0 && (
        <form action={act} key={`b${s.n ?? 0}`} aria-label="Arahkan ke cabang" className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="action" value="route" />
          <F id={`${id}-b`} label="Arahkan ke cabang">
            <FormSelect id={`${id}-b`} name="target" defaultValue="">
              <option value="">Pilih cabang</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </FormSelect>
          </F>
          <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">Arahkan</Button>
        </form>
      )}
      {campaigns.length > 0 && (
        <form action={act} key={`k${s.n ?? 0}`} aria-label="Pilih kampanye" className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="action" value="campaign" />
          <F id={`${id}-k`} label="Kampanye">
            <FormCombobox id={`${id}-k`} name="target" defaultValue={campaignId ?? ""} searchPlaceholder="Cari kampanye…">
              <option value="">Tanpa kampanye</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </FormCombobox>
          </F>
          <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">Simpan Kampanye</Button>
        </form>
      )}
    </div>
  );
}

// Cocokkan Pasien: Pilih on one search result (lead_update match; the database refuses a cluster that already has an open lead).
export function MatchForm({ ctx, lead, patient, name }: { ctx: RenderedContext; lead: string; patient: string; name: string }) {
  const [s, act, pending] = useActionState<LeadState, FormData>(leadUpdateAction, {});
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label={`Cocokkan dengan ${name}`} className="grid min-w-0 content-start gap-1">
      <ContextFields ctx={ctx} /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="action" value="match" />
      <input type="hidden" name="target" value={patient} />
      <Notice s={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">Pilih</Button>
    </form>
  );
}

export function CampaignForm({ ctx }: { ctx: RenderedContext }) {
  const [s, act, pending] = useActionState<LeadState, FormData>(campaignAction, {});
  const v = s.values ?? {};
  const id = useId();
  return (
    <Sheet label="Tambah Kampanye" open={!!s.error}>
      <form action={act} key={`m${s.n ?? 0}`} aria-label="Tambah kampanye" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key />
        <F id={`${id}-n`} label="Nama"><input id={`${id}-n`} name="name" required maxLength={120} defaultValue={v.name ?? ""} placeholder="Contoh: Promo Akhir Tahun" className={input} /></F>
        <F id={`${id}-c`} label="Kode" help="Huruf kecil, angka, garis bawah atau tanda hubung, contoh promo-akhir-tahun.">
          <FormInput id={`${id}-c`} lock="code" name="code" required maxLength={41} defaultValue={v.code ?? ""} placeholder="Contoh: promo-akhir-tahun" aria-describedby={`${id}-c-h`} />
        </F>
        <F id={`${id}-h`} label="Kanal">
          <FormSelect id={`${id}-h`} name="channel" defaultValue={v.channel ?? "instagram"}>
            {Object.entries(CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        </F>
        <Notice s={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan</Button>
      </form>
    </Sheet>
  );
}

// Survei Kepuasan › Catat Survei (19:170; HYG-AUDIT-22): a closed visit without a survey and its score 1–5. Keyed per mount and
// remounted when n moves (every known answer); an unknown outcome keeps the key so the retry replays.
export type SurveyVisit = { id: string; label: string };
export function RecordSurveyForm({ ctx, visits }: { ctx: RenderedContext; visits: SurveyVisit[] }) {
  const [s, act, pending] = useActionState<LeadState, FormData>(surveyAction, {});
  const id = useId();
  return (
    <Sheet label="Catat Survei">
      {visits.length === 0 ? (
        <p className={hint}>Tidak ada kunjungan selesai 14 hari terakhir yang belum disurvei di cabang Anda.</p>
      ) : (
        <form action={act} key={`v${s.n ?? 0}`} aria-label="Catat survei" className="grid min-w-0 gap-3">
          <ContextFields ctx={ctx} /><Key />
          <F id={`${id}-v`} label="Kunjungan" help="Kunjungan selesai 14 hari terakhir yang belum punya survei.">
            <FormCombobox id={`${id}-v`} name="visit" defaultValue={s.values?.visit ?? ""} required placeholder="Pilih kunjungan" searchPlaceholder="Cari pasien atau No. RM…"
              options={visits.map((v) => ({ value: v.id, label: v.label }))} />
          </F>
          <div className="grid min-w-0 gap-1">
            <span id={`${id}-s`}>Skor kepuasan</span>
            <FormSegmented name="score" defaultValue={s.values?.score} allowEmpty required aria-labelledby={`${id}-s`} aria-describedby={`${id}-sh`}
              options={["1", "2", "3", "4", "5"].map((v) => ({ value: v, label: v }))} />
            <p id={`${id}-sh`} className={hint}>1 sangat tidak puas, 5 sangat puas. Skor 2 atau kurang membuat tindak lanjut untuk manajer cabang.</p>
          </div>
          <Notice s={s} />
          <Button type="submit" aria-disabled={pending} className="justify-self-start">{pending ? "Menyimpan…" : "Catat Survei"}</Button>
        </form>
      )}
      {visits.length === 0 && <Notice s={s} />}
    </Sheet>
  );
}
