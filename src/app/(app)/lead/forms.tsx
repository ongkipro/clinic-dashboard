"use client";
// Lead forms (UX-18; T-092). Every write form posts its rendered context (HYG-009 B2-1) and, where the command is keyed, a fresh idempotency
// key (remounted after every answer: n). The database decides authority and the facts behind each step (DEC-104).
import { Check, MessageCircle, Phone, Plus, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useActionState, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ContextFields } from "../../../components/context-fields";
import { PersonCell } from "../../../components/templates/person";
import { RowMenu, WorkRow } from "../../../components/templates/rows";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle, DrawerTrigger } from "../../../components/ui/drawer";
import { DropdownMenuItem } from "../../../components/ui/dropdown-menu";
import { ReadyText } from "../../../components/ui/ready-text";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Field } from "../../../components/ui/field";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Contact } from "../jadwal/janji";
import { ThankFriend } from "../pasien/[id]/thank-friend";
import { complaintWay, type LowSurvey } from "./complaint-link";
import { InviterField } from "../../../components/patients/inviter-field";
import { campaignAction, createLeadAction, followupAction, followupPhoneAction, leadContactAction, leadCorrectAction, leadReferralAction, type LeadState, leadUpdateAction, type MatchFindState, matchSearchAction, type PhoneState, stageAction, surveyAction } from "./actions";
import { searchSurveyVisitsAction } from "./survei/search-action";
import { surveyVisitLine } from "./survei/model";
import { CHANNEL, CONTACT_RESULT, DONE_OUTCOME, LOST, SOURCE } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormNotice } from "../../../components/ui/form-notice";
import { Key } from "../../../components/ui/form-key";
import { formatPhone } from "../../../lib/phone";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
type Opt = { id: string; name: string };
// Batal of a form under a row: the form is gone, so the row's own button gets the focus back.
export function closeRowForm(e: React.MouseEvent<HTMLElement>, close: () => void) {
  const row = e.currentTarget.closest("li");
  flushSync(close);
  row?.querySelector<HTMLElement>("button:enabled")?.focus();
}

// The key of a form that unmounts when its sheet closes: held by the form's component, a new one after every answer that moved n, so a sheet
// opened again after a lost answer sends the same key.
function useKey(n = 0) {
  const [k, setK] = useState(() => ({ n, id: crypto.randomUUID() }));
  if (k.n !== n) setK({ n, id: crypto.randomUUID() });
  return k.id;
}
// A page's header action whose form opens in a sheet: the fields scroll, Simpan stays in view, and a wide screen keeps a form's width.
function HeaderSheet({ label, about, submit, formLabel, action, children }: {
  label: string; about: string; submit?: string; formLabel: string; action: (f: FormData) => void; children: React.ReactNode;
}) {
  // The list stays beside the lead that was just saved (list-record.tsx), so the sheet closes when the address changes.
  const path = usePathname();
  const [at, setAt] = useState<string | null>(null);
  return (
    <Drawer open={at === path} onOpenChange={(o) => setAt(o ? path : null)}>
      <DrawerTrigger asChild><Button><Plus aria-hidden="true" />{label}</Button></DrawerTrigger>
      <DrawerContent className="mx-auto max-w-xl">
        <DrawerHeader><DrawerTitle className="font-semibold">{label}</DrawerTitle><DrawerDescription>{about}</DrawerDescription></DrawerHeader>
        <form action={action} aria-label={formLabel} className="flex min-h-0 flex-col text-sm">
          <div className="grid min-h-0 min-w-0 gap-3 overflow-y-auto px-4 py-1">{children}</div>
          <DrawerFooter>
            {submit && <SubmitButton>{submit}</SubmitButton>}
            <DrawerClose asChild><Button type="button" variant="outline">Tutup</Button></DrawerClose>
          </DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>
  );
}

// Rujukan also asks which patient it was (q-market-7).
function LeadSourceFields({ v }: { v: Record<string, string> }) {
  const [source, setSource] = useState(v.source ?? "");
  return (
    <>
      <Field label="Sumber">{(c) => (
        <FormSelect {...c} name="source" required value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="" disabled>Pilih sumber…</option>
          {Object.entries(SOURCE).filter(([k]) => k !== "whatsapp").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </FormSelect>
      )}</Field>
      {source === "referral" && <InviterField value={v.inviter} name={v.inviter_name} mayKnow={v.inviter_may_know === "on"} />}
    </>
  );
}
export function LeadReferral({ ctx, lead, current }: { ctx: RenderedContext; lead: string; current: { inviter_id: string; name: string; mrn: string; may_know: boolean } | null }) {
  const [s, act] = useActionState<LeadState, FormData>(leadReferralAction, {});
  const v = s.error ? s.values : undefined;
  return (
    <form action={act} key={`a${s.n ?? 0}${current?.inviter_id ?? ""}`} aria-label="Diajak oleh" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="lead" value={lead} />
      <InviterField label="Pasien yang mengajak" value={v ? v.inviter : current?.inviter_id} name={v ? v.inviter_name : current ? `${current.name} (${current.mrn})` : undefined} mayKnow={v ? v.inviter_may_know === "on" : current?.may_know} />
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className="justify-self-start">Simpan Pengajak</SubmitButton>
    </form>
  );
}
// The treatment the person asks for (0577): a name of the price list, so nobody writes a complaint here.
const WantedField = ({ services, value }: { services: Opt[]; value?: string | null }) => (
  <Field label="Perawatan yang diminati (opsional)">{(fc) => (
    <FormCombobox {...fc} name="wanted" defaultValue={value ?? ""} searchPlaceholder="Cari layanan…">
      <option value="">Belum disebut</option>
      {services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
    </FormCombobox>
  )}</Field>
);
const OtherPerson = ({ on }: { on: boolean }) => (
  <label className="flex min-h-[var(--target)] items-start gap-2 py-1.5 text-sm">
    <input type="checkbox" name="other_person" defaultChecked={on} className="mt-0.5 size-4 shrink-0 accent-primary" />
    <span>Ini orang lain yang memakai nomor yang sama</span>
  </label>
);
// Ubah: a name or a number that was heard or typed wrongly. The number of a chat is the chat's own.
export function CorrectLead({ ctx, lead, name, phone, chat }: { ctx: RenderedContext; lead: string; name: string; phone: string; chat: boolean }) {
  const [s, act] = useActionState<LeadState, FormData>(leadCorrectAction, {});
  const v = s.error ? s.values : undefined;
  return (
    <Disclosure summary="Ubah nama atau nomor" open={!!s.error}>
      <form action={act} key={s.n ?? 0} aria-label="Ubah nama atau nomor" className="grid w-full max-w-md min-w-0 gap-3 pt-2">
        <ContextFields ctx={ctx} /><input type="hidden" name="lead" value={lead} />
        <Field label="Nama kontak">{(c) => <FormInput {...c} lock="letters" name="contact_name" required maxLength={120} defaultValue={v?.contact_name ?? name} placeholder="Masukkan nama kontak" />}</Field>
        {!chat && <Field label="Telepon (opsional)">{(c) => <FormInput {...c} lock="phone" name="contact_phone" defaultValue={v?.contact_phone ?? phone} placeholder="Contoh: 081234567890" />}</Field>}
        {chat && <p className={hint}>Nomornya ikut dari chat WhatsApp, jadi tidak diubah di sini.</p>}
        {(v?.twin || v?.other_person) && <OtherPerson on={v.other_person === "on"} />}
        <FormNotice answer={s} />
        <SubmitButton variant="outline" className="justify-self-start">Simpan Perubahan</SubmitButton>
      </form>
    </Disclosure>
  );
}
export function CreateLeadForm({ ctx, campaigns, services }: { ctx: RenderedContext; campaigns: Opt[]; services: Opt[] }) {
  const [s, act] = useActionState<LeadState, FormData>(createLeadAction, {});
  const key = useKey(s.n);
  const v = s.values ?? {};
  return (
    <HeaderSheet label="Tambah Lead" formLabel="Tambah lead" about="Lead dari WhatsApp dibuat dari percakapan di Pesan." submit="Simpan Lead" action={act}>
      <Fragment key={s.n ?? 0}>
        <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key} />
        <Field label="Nama kontak">{(c) => <FormInput {...c} lock="letters" name="contact_name" required maxLength={120} defaultValue={v.contact_name ?? ""} placeholder="Masukkan nama kontak" />}</Field>
        <Field label="Telepon (opsional)">{(c) => (
          <FormInput {...c} lock="phone" name="contact_phone" defaultValue={v.contact_phone ?? ""} placeholder="Contoh: 081234567890" />
        )}</Field>
        {(v.removed || v.came_back) && (
          <label className="flex min-h-[var(--target)] items-start gap-2 py-1.5 text-sm">
            <input type="checkbox" name="came_back" defaultChecked={v.came_back === "on"} className="mt-0.5 size-4 shrink-0 accent-primary" />
            <span>Orangnya sendiri yang menghubungi klinik lagi</span>
          </label>
        )}
        {(v.twin || v.other_person) && <OtherPerson on={v.other_person === "on"} />}
        <LeadSourceFields v={v} />
        {services.length > 0 && <WantedField services={services} value={v.wanted} />}
        {campaigns.length > 0 && (
          <Field label="Kampanye (opsional)">{(fc) => (
            <FormCombobox {...fc} name="campaign" defaultValue={v.campaign ?? ""} searchPlaceholder="Cari kampanye…">
              <option value="">Tanpa kampanye</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </FormCombobox>
          )}</Field>
        )}
      </Fragment>
      <FormNotice answer={s} />
    </HeaderSheet>
  );
}

// Ubah Status: the next step (the database checks its fact), Tandai Hilang, Buka Kembali. `held`: the step cannot be taken yet from this page
// (an unmatched lead must be matched first). Until the step is ready the button stays in reach, sends nothing and is described by the blocker (the
// database checks the same fact, 0577).
// after: another step of the page comes first (the first answer), so this button is quiet.
export function StageForms({ ctx, lead, stage, next, ready, blocker, held, after }: {
  ctx: RenderedContext; lead: string; stage: string; next?: { to: string; label: string }; ready: boolean; blocker: React.ReactNode; held?: boolean; after?: boolean;
}) {
  const [s, act, pending] = useActionState<LeadState, FormData>(stageAction, {});
  const [ls, lact, lpending] = useActionState<LeadState, FormData>(stageAction, {});
  const [reason, setReason] = useState("");
  const id = useId();
  if (stage === "lost") {
    return (
      <form action={act} key={`r${s.n ?? 0}`} aria-label="Buka kembali lead" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="to" value="new" />
        <FormNotice answer={s} />
        <SubmitButton variant="outline" aria-disabled={pending} className="justify-self-start">Buka Kembali</SubmitButton>
      </form>
    );
  }
  if (stage === "converted") return null;
  return (
    <div className="grid min-w-0 gap-3">
      {next && (
        <form action={act} key={`n${s.n ?? 0}`} aria-label="Tahap berikutnya" className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="to" value={next.to} />
          {(!ready || held) && blocker && <p id={`${id}-blk`} role="status" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm">{blocker}</p>}
          <FormNotice answer={s} />
          <SubmitButton variant={after ? "outline" : "default"} aria-disabled={pending || held || !ready} aria-describedby={(!ready || held) && blocker ? `${id}-blk` : undefined} className="justify-self-start">{next.label}</SubmitButton>
        </form>
      )}
      {/* The negative outcome stays behind its own control (one tinted action per view; the reason list opens on demand). */}
      <Disclosure summary="Tandai Hilang…" tone="danger" open={!!ls.error} className="border-t border-border pt-2">
        <form action={lact} key={`l${ls.n ?? 0}`} aria-label="Tandai hilang" className="grid w-full max-w-sm min-w-0 gap-2 pt-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="to" value="lost" />
          <Field label="Alasan hilang">{(c) => (
            <FormSelect {...c} name="reason" required requiredMessage="Pilih alasan hilang." value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Pilih alasan</option>
              {/* "Minta datanya dihapus" is set by the clearing of Permintaan Calon Pasien only (0228). */}
              {Object.entries(LOST).filter(([k]) => k !== "minta_dihapus").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}</Field>
          {reason === "lainnya" && (
            <Field label="Catatan">{(c) => <textarea {...c} name="note" rows={2} maxLength={500} required minLength={3} defaultValue={ls.values?.note ?? ""} placeholder="Tulis alasan lainnya" className={FIELD_TEXTAREA} />}</Field>
          )}
          <FormNotice answer={ls} />
          <Button type="submit" variant="destructive" aria-disabled={lpending} className="justify-self-start">Tandai Hilang</Button>
        </form>
      </Disclosure>
    </div>
  );
}

// Catat Kontak (0366): what came of it; the day is asked when somebody has to reach the person again. An answer without a day needs nothing more.
export function ContactForm({ ctx, lead, today, tomorrow, max }: { ctx: RenderedContext; lead: string; today: string; tomorrow: string; max: string }) {
  const [s, act] = useActionState<LeadState, FormData>(leadContactAction, {});
  const v = s.error ? s.values : undefined;
  const [result, setResult] = useState("tidak_merespons");
  return (
    <form action={act} key={s.n ?? 0} aria-label="Catat kontak" className="grid w-full max-w-md min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="lead" value={lead} />
      <Field label="Hasil">{(c) => (
        <FormSelect {...c} name="result" required value={result} onChange={(e) => setResult(e.target.value)}>
          {Object.entries(CONTACT_RESULT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </FormSelect>
      )}</Field>
      <Field key={result === "dijawab" ? "a" : "b"} label={result === "minta_dihubungi_lagi" ? "Hubungi lagi tanggal" : "Hubungi lagi tanggal (opsional)"}>{(c) => (
        <FormDatePicker {...c} name="next_on" required={result === "minta_dihubungi_lagi"} min={today} max={max} defaultValue={v?.next_on ?? (result === "dijawab" ? "" : tomorrow)} />
      )}</Field>
      <Field label="Catatan (opsional)" help="Jangan tulis keluhan atau diagnosis.">{(c) => (
        <input {...c} name="note" maxLength={200} defaultValue={v?.note ?? ""} placeholder="Contoh: hubungi setelah jam 5 sore" className={input} />
      )}</Field>
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className="justify-self-start">Simpan Kontak</SubmitButton>
    </form>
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
        <label htmlFor={`${id}-q`} className={FIELD_LABEL}>Cari pasien</label>
        <div className="flex min-w-0 flex-wrap gap-2">
          <input id={`${id}-q`} name="q" type="search" defaultValue={s.q ?? ""} minLength={2} maxLength={80} autoComplete="off"
            placeholder="Nama, No. RM atau nomor HP" className={`${input} flex-[1_1_14rem]`} />
          <Button type="submit" variant="outline" aria-disabled={pending}><Search aria-hidden="true" />Cari</Button>
        </div>
      </form>
      {s.error && <p role="alert" className="m-0 text-sm text-destructive [overflow-wrap:anywhere]">{s.error}</p>}
      {s.rows && s.rows.length === 0 && <p role="status" className={hint}>Tidak ada pasien yang cocok. Daftarkan pasien di Pendaftaran Pasien lebih dulu.</p>}
      {s.rows && s.rows.length > 0 && (
        <ul aria-label="Hasil pencarian pasien" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {s.rows.map((r) => (
            <li key={r.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-3">
              <PersonCell name={r.fullName} detail={[r.mrn, `lahir ${r.birthYear}`, r.maskedPhone, r.branch].filter(Boolean).join(" · ")} />
              <MatchForm ctx={ctx} lead={lead} patient={r.id} name={r.fullName} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// One task of Tindak Lanjut (T-093): Selesai with an outcome is the button of the row; Tunda to a later date, Lewati with a reason and
// Ambil / Lepas are in its "..." menu. One form open at a time, under the row; each carries its own idempotency key (remounted after every
// answer: n). The database decides the queue, the bounds and the dates.
export function FollowupItem({ ctx, id, name, href, badge, detail, cells, complaint, contact, me, assignee, snoozeMin, snoozeMax, view, scope, branch, reason, others = [], canPhone = false, text, thanks, here }: {
  here?: boolean; ctx: RenderedContext; id: string; name: string; href?: string; badge?: React.ReactNode; detail: React.ReactNode; cells: React.ReactNode[]; complaint?: LowSurvey; contact?: Contact;
  me: string; assignee: string | null; snoozeMin: string; snoozeMax: string; view: string; scope: string; branch?: string; reason?: string;
  /** the other open tasks of the same person: closed with this one when ticked */ others?: { id: string; label: string }[]; canPhone?: boolean; text?: string;
  /** the thank-you for a friend brought (0528): the voucher closes the task, so there is no Selesai; without `referral` the reader may not give it */
  thanks?: { referral?: string; value: string };
}) {
  const [s, act, pending] = useActionState<LeadState, FormData>(followupAction, {});
  const [open, setOpen] = useState<"" | "done" | "snooze" | "dismiss" | "text">("");
  const [outcome, setOutcome] = useState("dihubungi");
  const take = useRef<HTMLFormElement>(null);
  const mine = !assignee || assignee === me;
  const reach = contact?.conversation ? { href: `/pesan/${contact.conversation}`, by: "WhatsApp", icon: <MessageCircle aria-hidden="true" /> }
    : contact?.phone ? { href: `tel:${contact.phone}`, by: "telepon", icon: <Phone aria-hidden="true" /> } : null;
  // The number is masked for this role and there is no chat: it can show the number of a task it holds, or may take (N1).
  const [tel, ask, asking] = useActionState<PhoneState, FormData>(followupPhoneAction, {});
  const hiddenNumber = !reach && !!contact?.masked && canPhone;
  // a plain function (not a nested component), so each form's Key keeps its state across renders
  const hidden = (action: string) => (
    <><ContextFields ctx={ctx} /><Key /><input type="hidden" name="followup" value={id} /><input type="hidden" name="action" value={action} />
      <input type="hidden" name="tampilan" value={view} /><input type="hidden" name="lingkup" value={scope} />
      {reason && <input type="hidden" name="alasan" value={reason} />}{branch && <input type="hidden" name="cabang" value={branch} />}</>
  );
  const sheet = "grid w-full max-w-md min-w-0 gap-3 rounded-lg border border-border p-4";
  const foot = (button: React.ReactNode) => (
    <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" onClick={(e) => closeRowForm(e, () => setOpen(""))}>Batal</Button>{button}</div>
  );
  return (
    <WorkRow id={`tl-${id}`} here={here} person name={name} href={href} badge={badge} detail={detail} cells={cells}
      next={<>
        {reach && <Button asChild variant="outline" size="icon-sm"><a href={reach.href} title={`Hubungi lewat ${reach.by}`} aria-label={`Hubungi ${name} lewat ${reach.by}`}>{reach.icon}</a></Button>}
        {hiddenNumber && (tel.phone
          ? <a href={`tel:${tel.phone}`} className="inline-flex min-h-[var(--target)] items-center gap-1.5 text-sm font-medium tabular-nums text-foreground"><Phone aria-hidden="true" className="size-4" /><span className="sr-only">{`Telepon ${name} `}</span>{formatPhone(tel.phone)}</a>
          : <form action={ask} aria-label={`Tampilkan nomor ${name}`}><ContextFields ctx={ctx} /><input type="hidden" name="followup" value={id} /><Button type="submit" variant="outline" size="sm" aria-disabled={asking}>Tampilkan Nomor<span className="sr-only">{` ${name}`}</span></Button></form>)}
        {!thanks && <Button type="button" variant="outline" size="sm" aria-expanded={open === "done"} onClick={() => setOpen(open === "done" ? "" : "done")}><Check aria-hidden="true" />Selesai<span className="sr-only">{` ${name}`}</span></Button>}
      </>}
      more={
        <RowMenu label={`Aksi lain untuk ${name}`} links={href ? [{ label: "Buka Pasien", href }] : []}>
          {mine && <DropdownMenuItem onSelect={() => take.current?.requestSubmit()}>{assignee ? "Lepas" : "Ambil"}</DropdownMenuItem>}
          {text && <DropdownMenuItem onSelect={() => setOpen("text")}>Siapkan Pesan</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => setOpen("snooze")}>Tunda</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setOpen("dismiss")}>Lewati</DropdownMenuItem>
          {complaint && <DropdownMenuItem asChild><Link href={complaintWay(complaint).href} className="no-underline">{complaintWay(complaint).label}</Link></DropdownMenuItem>}
        </RowMenu>
      }>
      {mine && (
        <form ref={take} hidden action={act} key={`a${s.n ?? 0}`} aria-label={`${assignee ? "Lepas" : "Ambil"} ${name}`}>
          {hidden(assignee ? "unassign" : "assign")}{!assignee && <input type="hidden" name="target" value={me} />}
        </form>
      )}
      {open === "text" && text && (
        <div className="grid w-full max-w-xl min-w-0 gap-2">
          <ReadyText name={`Pesan untuk ${name}`} text={text} phone={contact?.phone ?? tel.phone} note={hiddenNumber && !tel.phone ? "Nomor pasien disamarkan. Tekan Tampilkan Nomor untuk membuka WhatsApp." : undefined} />
          <Button type="button" variant="ghost" size="sm" className="justify-self-end" onClick={(e) => closeRowForm(e, () => setOpen(""))}>Tutup</Button>
        </div>
      )}
      {open === "done" && (
        <form action={act} onReset={(e) => e.preventDefault()} key={`d${s.n ?? 0}`} aria-label={`Selesai ${name}`} className={sheet}>
          {hidden("done")}
          <Field label="Hasil">{(c) => (
            <FormSelect {...c} name="outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
              {Object.entries(DONE_OUTCOME).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}</Field>
          {outcome === "tidak_merespons" && (
            <Field label="Hubungi lagi tanggal (opsional)" help="Tugas muncul lagi pada tanggal ini. Kosongkan untuk menutup tugas.">{(c) => (
              <FormDatePicker {...c} name="next_on" min={snoozeMin} max={snoozeMax} defaultValue={s.values?.next_on ?? snoozeMin} />
            )}</Field>
          )}
          {outcome !== "tidak_merespons" && others.length > 0 && (
            <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0">
              <legend className={`mb-1 ${FIELD_LABEL}`}>{others.length > 20 ? "Tugas lain pasien ini, maksimal 20 ditutup sekalian" : "Tugas lain pasien ini, ditutup sekalian"}</legend>
              {others.map((o) => <label key={o.id} className="flex min-h-[var(--target)] min-w-0 items-center gap-2 text-sm"><input type="checkbox" name="also" value={o.id} className="size-4 shrink-0 accent-primary" /><span className="min-w-0 [overflow-wrap:anywhere]">{o.label}</span></label>)}
            </fieldset>
          )}
          <Field label={outcome === "lainnya" ? "Catatan" : "Catatan (opsional)"}>{(c) => (
            <input {...c} name="note" maxLength={500} required={outcome === "lainnya"} defaultValue={s.values?.note ?? ""} placeholder="Tulis catatan singkat" className={input} />
          )}</Field>
          <FormNotice answer={s} />
          {foot(<SubmitButton aria-disabled={pending}>{outcome === "tidak_merespons" ? "Simpan" : "Tandai Selesai"}</SubmitButton>)}
        </form>
      )}
      {open === "snooze" && (
        <form action={act} key={`s${s.n ?? 0}`} aria-label={`Tunda ${name}`} className={sheet}>
          {hidden("snooze")}
          <Field label="Tunda sampai">{(c) => (
            <FormDatePicker {...c} name="due_on" required min={snoozeMin} max={snoozeMax} defaultValue={s.values?.due_on ?? snoozeMin} />
          )}</Field>
          <FormNotice answer={s} />
          {foot(<SubmitButton aria-disabled={pending}>Tunda</SubmitButton>)}
        </form>
      )}
      {open === "dismiss" && (
        <form action={act} key={`x${s.n ?? 0}`} aria-label={`Lewati ${name}`} className={sheet}>
          {hidden("dismiss")}
          <p className={hint}>Lewati tindak lanjut ini? Tugas ditutup tanpa menghubungi pasien.</p>
          <Field label="Alasan">{(c) => (
            <input {...c} name="note" required minLength={3} maxLength={500} defaultValue={s.values?.note ?? ""} placeholder="Tulis alasan dilewati" className={input} />
          )}</Field>
          <FormNotice answer={s} />
          {foot(<SubmitButton variant="destructive" aria-disabled={pending}>Lewati</SubmitButton>)}
        </form>
      )}
      {thanks?.referral && <ThankFriend ctx={ctx} referral={thanks.referral} inviter={name} value={thanks.value} phone={contact?.phone ?? tel.phone} />}
      {!open && <FormNotice answer={s} />}
      {hiddenNumber && !tel.phone && <FormNotice answer={tel} />}
    </WorkRow>
  );
}

// Penanganan: Ambil / Ambil Alih / Lepas, Berikan ke (a manager, `staff`), Perawatan yang diminati, Arahkan ke Cabang, Pilih Kampanye.
export function HandlingForms({ ctx, lead, me, assignee, holder, branchId, branches, campaigns, campaignId, staff, services, wanted }: {
  ctx: RenderedContext; lead: string; me: string; assignee: string | null; holder: string | null; branchId: string | null; branches: Opt[]; campaigns: Opt[]; campaignId: string | null;
  staff: Opt[]; services: Opt[]; wanted: string | null;
}) {
  const others = staff.filter((x) => x.id !== assignee && x.id !== me);
  const [s, act, pending] = useActionState<LeadState, FormData>(leadUpdateAction, {});
  return (
    <div className="grid min-w-0 gap-3">
      <form action={act} key={`a${s.n ?? 0}`} aria-label="Penanganan lead" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} /><input type="hidden" name="lead" value={lead} />
        <input type="hidden" name="action" value={assignee === me ? "unassign" : "assign"} /><input type="hidden" name="target" value={me} />
        <FormNotice answer={s} />
        {assignee && assignee !== me && <p className={hint}>{`Kalau ${holder ?? "rekan ini"} sedang tidak bekerja, Anda dapat melanjutkan lead ini.`}</p>}
        <SubmitButton variant="outline" aria-disabled={pending} className="justify-self-start">{assignee === me ? "Lepas" : assignee ? "Ambil Alih" : "Ambil"}</SubmitButton>
      </form>
      {others.length > 0 && (
        <form action={act} key={`g${s.n ?? 0}`} aria-label="Berikan lead" className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="action" value="assign" /><input type="hidden" name="given" value="1" />
          <Field label="Berikan ke">{(c) => (
            <FormCombobox {...c} name="target" defaultValue="" searchPlaceholder="Cari staf…">
              <option value="" disabled>Pilih staf</option>
              {others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          )}</Field>
          <SubmitButton variant="outline" aria-disabled={pending} className="justify-self-start">Berikan</SubmitButton>
        </form>
      )}
      {services.length > 0 && (
        <form action={act} key={`w${s.n ?? 0}${wanted ?? ""}`} aria-label="Perawatan yang diminati" className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="action" value="wanted" />
          <WantedField services={services} value={wanted} />
          <SubmitButton variant="outline" aria-disabled={pending} className="justify-self-start">Simpan Perawatan</SubmitButton>
        </form>
      )}
      {!branchId && branches.length > 0 && (
        <form action={act} key={`b${s.n ?? 0}`} aria-label="Arahkan ke cabang" className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="action" value="route" />
          <Field label="Arahkan ke cabang">{(c) => (
            <FormSelect {...c} name="target" defaultValue="">
              <option value="">Pilih cabang</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </FormSelect>
          )}</Field>
          <SubmitButton variant="outline" aria-disabled={pending} className="justify-self-start">Arahkan</SubmitButton>
        </form>
      )}
      {campaigns.length > 0 && (
        <form action={act} key={`k${s.n ?? 0}`} aria-label="Pilih kampanye" className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="action" value="campaign" />
          <Field label="Kampanye">{(fc) => (
            <FormCombobox {...fc} name="target" defaultValue={campaignId ?? ""} searchPlaceholder="Cari kampanye…">
              <option value="">Tanpa kampanye</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </FormCombobox>
          )}</Field>
          <SubmitButton variant="outline" aria-disabled={pending} className="justify-self-start">Simpan Kampanye</SubmitButton>
        </form>
      )}
    </div>
  );
}

// Cocokkan Pasien: Pilih on one search result (lead_update match; the database refuses a cluster that already has an open lead).
export function MatchForm({ ctx, lead, patient, name }: { ctx: RenderedContext; lead: string; patient: string; name: string }) {
  const [s, act, pending] = useActionState<LeadState, FormData>(leadUpdateAction, {});
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label={`Cocokkan dengan ${name}`} className="ml-auto grid min-w-0 content-start gap-1">
      <ContextFields ctx={ctx} /><input type="hidden" name="lead" value={lead} /><input type="hidden" name="action" value="match" />
      <input type="hidden" name="target" value={patient} />
      <FormNotice answer={s} />
      <SubmitButton variant="outline" aria-disabled={pending} className="justify-self-start">Pilih</SubmitButton>
    </form>
  );
}

// Also the header action of Kampanye & Segmen, where the new campaign is then scheduled.
export function CampaignForm({ ctx }: { ctx: RenderedContext }) {
  const [s, act] = useActionState<LeadState, FormData>(campaignAction, {});
  const key = useKey(s.n);
  const v = s.values ?? {};
  return (
    <HeaderSheet label="Tambah Kampanye" formLabel="Tambah kampanye" about="Kampanye menandai dari mana lead datang, dan bisa dijadwalkan ke segmen pasien." submit="Simpan" action={act}>
      <Fragment key={s.n ?? 0}>
        <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key} />
        <Field label="Nama">{(c) => <input {...c} name="name" required maxLength={120} defaultValue={v.name ?? ""} placeholder="Contoh: Promo Akhir Tahun" className={input} />}</Field>
        <Field label="Kode" help="Huruf kecil, angka, garis bawah atau tanda hubung, contoh promo-akhir-tahun.">{(fc) => (
          <FormInput {...fc} lock="code" name="code" required maxLength={41} defaultValue={v.code ?? ""} placeholder="Contoh: promo-akhir-tahun" />
        )}</Field>
        <Field label="Kanal">{(c) => (
          <FormSelect {...c} name="channel" defaultValue={v.channel ?? "whatsapp"}>
            {Object.entries(CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        )}</Field>
      </Fragment>
      <FormNotice answer={s} />
    </HeaderSheet>
  );
}

// Survei Kepuasan › Catat Survei (19:170; HYG-AUDIT-22): a closed visit without a survey and its score 1–5. The key moves with n (every
// known answer); an unknown outcome keeps it so the retry replays.
export type SurveyVisit = { id: string; label: string };
const SURVEY_NOT_READ = "Data belum bisa dibaca. Coba lagi.";
export function RecordSurveyForm({ ctx, visits, total = visits.length }: { ctx: RenderedContext; visits: SurveyVisit[]; total?: number }) {
  const [s, act] = useActionState<LeadState, FormData>(surveyAction, {});
  const key = useKey(s.n);
  const id = useId();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ visits: SurveyVisit[]; total: number; searched: boolean; gen: number; fresh: boolean } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [last, setLast] = useState(s);
  if (s !== last) {
    setLast(s);
    if (s.ok) {
      setQ("");
      setFound(null);
      setSearchErr(null);
    } else setFound((f) => f && { ...f, fresh: false }); // a refusal: the found visit that was chosen stays chosen
  }
  async function search(form: HTMLFormElement | null) {
    if (searching || !form) return;
    setSearching(true);
    setSearchErr(null);
    try {
      const fd = new FormData(form);
      fd.set("q", q);
      const r = await searchSurveyVisitsAction(fd);
      if (r.error) {
        setSearchErr(r.error);
      } else if (r.visits !== undefined) {
        setFound((prev) => ({ visits: r.visits!, total: r.total ?? r.visits!.length, searched: Boolean(r.searched), gen: (prev?.gen ?? 0) + 1, fresh: true }));
      }
    } catch {
      setSearchErr(SURVEY_NOT_READ);
    } finally {
      setSearching(false);
    }
  }
  const none = total === 0 && visits.length === 0;
  const shown = found ? found.visits : visits;
  const shownTotal = found ? found.total : total;
  const searched = found ? found.searched : false;
  return (
    <HeaderSheet label="Catat Survei" formLabel="Catat survei" about="Kunjungan selesai 14 hari terakhir yang belum punya survei." submit={none ? undefined : "Simpan Survei"} action={act}>
      {none ? <p className={hint}>Tidak ada kunjungan selesai 14 hari terakhir yang belum disurvei di cabang Anda.</p> : (
        <Fragment key={s.n ?? 0}>
          <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key} />
          {total > 50 && (
            <div className="grid min-w-0 gap-2">
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
                <Field label="Cari pasien atau No. RM">{(c) => (
                  <input {...c} className={input} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" placeholder="Nama pasien atau No. RM"
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(e.currentTarget.form); } }} />
                )}</Field>
                <Button type="button" variant="outline" aria-disabled={searching} onClick={(e) => void search(e.currentTarget.form)}>
                  <Search aria-hidden="true" />{searching ? "Mencari…" : "Cari"}
                </Button>
              </div>
              {searchErr && <p role="alert" className="m-0 text-xs text-destructive [overflow-wrap:anywhere]">{searchErr}</p>}
            </div>
          )}
          <div className="grid min-w-0 gap-1.5">
            <Field label="Kunjungan">{(c) => (
              <FormCombobox {...c} key={found ? `sv-${found.gen}` : "sv-init"} name="visit" defaultValue={found?.fresh ? "" : (s.values?.visit ?? "")} required searchPlaceholder="Cari pasien atau No. RM…"
                // the empty option, not the placeholder prop: only that keeps the first patient's visit from being chosen unseen
                options={[{ value: "", label: "Pilih kunjungan", disabled: true }, ...shown.map((v) => ({ value: v.id, label: v.label }))]} />
            )}</Field>
            <p role="status" className={hint}>{surveyVisitLine(shownTotal, searched)}</p>
          </div>
          <div className="grid min-w-0 gap-1">
            <span id={`${id}-s`} className={FIELD_LABEL}>Skor kepuasan</span>
            <FormSegmented name="score" defaultValue={s.values?.score} allowEmpty required className="grid grid-cols-5" aria-labelledby={`${id}-s`} aria-describedby={`${id}-sh`}
              options={["1", "2", "3", "4", "5"].map((v) => ({ value: v, label: v }))} />
            <p id={`${id}-sh`} className={hint}>1 sangat tidak puas, 5 sangat puas. Skor 2 atau kurang membuat tindak lanjut untuk manajer cabang.</p>
          </div>
        </Fragment>
      )}
      <FormNotice answer={s} />
    </HeaderSheet>
  );
}
