"use client";
// Kampanye forms (UX-19; T-100). Every write form posts its rendered context (HYG-009 B2-1) and a fresh idempotency key (remounted after
// every known answer: n). The database decides authority, lifecycle and the Q-15 gate (DEC-112).
import { Pencil, Plus } from "lucide-react";
import { useActionState, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ContextFields } from "../../../components/context-fields";
import { RowMenu, WorkRow } from "../../../components/templates/rows";
import { Button } from "../../../components/ui/button";
import { DropdownMenuItem } from "../../../components/ui/dropdown-menu";
import { Field } from "../../../components/ui/field";
import type { SegmentRules } from "../../../modules/crm/campaigns/campaigns";
import type { RenderedContext } from "../../../modules/org/context/context";
import { closeRowForm } from "../lead/forms";
import { inWords } from "../otomasi/labels";
import { archiveSegmentAction, type KampanyeState, saveSegmentAction, scheduleAction, sendAction, unscheduleAction } from "./actions";
import { day, MONTHS } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Key } from "../../../components/ui/form-key";

const input = FIELD_INPUT;

// The segment editor, in a sheet from "Segmen Baru" or the row's "Ubah": the closed rule set (no service, procedure or package — DEC-112); members always need marketing consent.
export function SegmentForm({ ctx, branches, segment }: { ctx: RenderedContext; branches: { id: string; name: string }[];
  segment?: { id: string; name: string; rules: SegmentRules } }) {
  const [s, act] = useActionState<KampanyeState, FormData>(saveSegmentAction, {});
  const r = segment?.rules ?? {};
  // a refusal gives back what was typed; otherwise the saved segment
  const v: Record<string, string> = s.values ?? {
    name: segment?.name ?? "", branch_id: r.branch_id ?? "", birthday_month: String(r.birthday_month ?? ""), visit_mode: r.visit_within_days ? "within" : r.no_visit_within_days ? "not_within" : "",
    visit_days: String(r.visit_within_days ?? r.no_visit_within_days ?? ""), age_min: String(r.age_min ?? ""), age_max: String(r.age_max ?? ""), sex: r.sex ?? "",
  };
  const id = segment?.id ?? "baru";
  return (
    <FormSheet label={segment ? "Ubah Segmen" : "Segmen Baru"} note="Hanya pasien dengan persetujuan promosi yang masuk segmen. Segmen tidak memakai riwayat tindakan." answer={s}
      button={segment ? "Ubah" : undefined} buttonLabel={segment ? `Ubah segmen ${segment.name}` : undefined} icon={segment ? <Pencil aria-hidden="true" /> : <Plus aria-hidden="true" />}>
      {(key, fresh) => (
        <form action={act} key={`g${id}${s.n ?? 0}`} aria-label={segment ? `Ubah segmen ${segment.name}` : "Segmen baru"} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />{key}{segment && <input type="hidden" name="id" value={segment.id} />}
          <Field label="Nama segmen">{(f) => <input {...f} name="name" required minLength={2} maxLength={120} defaultValue={v.name} placeholder="Contoh: Pasien Ulang Tahun Bulan Ini" className={input} />}</Field>
          <div className="@container min-w-0">
            <div className="grid min-w-0 items-start gap-4 @min-[36rem]:grid-cols-2">
              <Field label="Cabang terdaftar">{(f) => (
                <FormSelect {...f} name="branch_id" defaultValue={v.branch_id}>
                  <option value="">Semua cabang</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </FormSelect>
              )}</Field>
              <Field label="Bulan ulang tahun">{(f) => (
                <FormCombobox {...f} name="birthday_month" defaultValue={v.birthday_month} searchPlaceholder="Cari bulan…">
                  <option value="">Semua bulan</option>
                  {MONTHS.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
                </FormCombobox>
              )}</Field>
              <Field label="Kunjungan terakhir">{(f) => (
                <FormSelect {...f} name="visit_mode" defaultValue={v.visit_mode}>
                  <option value="">Semua</option>
                  <option value="within">Berkunjung dalam … hari terakhir</option>
                  <option value="not_within">Tidak berkunjung dalam … hari terakhir</option>
                </FormSelect>
              )}</Field>
              <Field label="Hari sejak kunjungan terakhir">{(f) => <FormInput {...f} lock="digits" name="visit_days" maxLength={3} defaultValue={v.visit_days} placeholder="Contoh: 30" />}</Field>
              <Field label="Usia minimal (tahun)">{(f) => <FormInput {...f} lock="digits" name="age_min" maxLength={3} defaultValue={v.age_min} placeholder="Contoh: 18" />}</Field>
              <Field label="Usia maksimal (tahun)">{(f) => <FormInput {...f} lock="digits" name="age_max" maxLength={3} defaultValue={v.age_max} placeholder="Contoh: 45" />}</Field>
              <Field label="Jenis kelamin">{(f) => (
                <FormSelect {...f} name="sex" defaultValue={v.sex}>
                  <option value="">Semua</option><option value="female">Perempuan</option><option value="male">Laki-laki</option>
                </FormSelect>
              )}</Field>
            </div>
          </div>
          {fresh && s.error && <FormNotice answer={s} />}
          <SheetButtons save="Simpan Segmen" />
        </form>
      )}
    </FormSheet>
  );
}

/** Puts a segment away, or takes it back. Reversible, so it asks nothing. */
export function ArchiveSegment({ ctx, segment, archive }: { ctx: RenderedContext; segment: { id: string; name: string }; archive: boolean }) {
  const [s, act, pending] = useActionState<KampanyeState, FormData>(archiveSegmentAction, {});
  return (
    <form action={act} key={`a${segment.id}${s.n ?? 0}`} aria-label={`${archive ? "Arsipkan" : "Pakai lagi"} segmen ${segment.name}`} className="grid min-w-0 justify-items-end gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="id" value={segment.id} /><input type="hidden" name="archive" value={archive ? "1" : "0"} />
      <SubmitButton size="sm" variant="outline" aria-disabled={pending}>{archive ? "Arsipkan" : "Pakai Lagi"}<span className="sr-only">{` ${segment.name}`}</span></SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}

export function TemplateMessagePreview({ body }: { body: string | null | undefined }) {
  const text = body && body.trim() ? inWords("rencana", body) : null;
  return (
    <div className="grid min-w-0 gap-1 rounded-md bg-muted/50 px-3 py-2.5">
      <p className="m-0 text-xs font-medium text-muted-foreground">Isi pesan</p>
      {text ? (
        <p className="m-0 whitespace-pre-wrap text-sm text-foreground [overflow-wrap:anywhere]">{text}</p>
      ) : (
        <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">Isi pesan tidak bisa ditampilkan. Periksa di Templat WhatsApp.</p>
      )}
    </div>
  );
}

// A campaign that is not sent yet. Its useful step is the button of the row (Jadwalkan, then Kirim); the rest is in the "..." menu. The date
// form keeps its place while it is hidden, so its key and what was typed stay. The send step queues the messages at once and they leave from the
// chosen date on (campaign_send), so before that date its button is "Masukkan Antrean" and on or after it "Kirim Sekarang". It and Batalkan reach a whole segment or end a campaign for
// good: each asks first ("… ke {n} pasien?" / "Batalkan kampanye …?") with Batal (10 State Copy Patterns, destructive confirm).
// Kembalikan ke Draf is reversible and posts at once.
export function CampaignRow({ ctx, campaign, name, badge, detail, state, locked, members, segments, templates, whatsapp, value, min }: {
  ctx: RenderedContext; campaign: string; name: string; badge: React.ReactNode; detail: string; state: string; locked: boolean; members: number | null;
  segments: { id: string; name: string }[]; templates: { id: string; name: string; body?: string | null }[]; whatsapp: boolean;
  value: { segment_id: string | null; template_id: string | null; scheduled_for: string | null }; min: string;
}) {
  const [j, actJ, pendingJ] = useActionState<KampanyeState, FormData>(scheduleAction, {});
  const [u, actU, pendingU] = useActionState<KampanyeState, FormData>(unscheduleAction, {});
  const [k, actK, pendingK] = useActionState<KampanyeState, FormData>(sendAction, {});
  const [open, setOpen] = useState<"" | "jadwal" | "kirim" | "batal">("");
  const [chosenTemplate, setChosenTemplate] = useState(j.values?.template ?? value.template_id ?? "");
  const [seenJ, setSeenJ] = useState(0);
  if ((j.n ?? 0) !== seenJ) {
    setSeenJ(j.n ?? 0);
    setChosenTemplate(j.values?.template ?? value.template_id ?? "");
  }
  const draft = useRef<HTMLFormElement>(null);
  const dates = useRef<HTMLFormElement>(null);
  // the pressed button makes room for the form's own Jadwalkan, so the first field takes the focus
  const plan = () => { flushSync(() => setOpen("jadwal")); dates.current?.querySelector<HTMLElement>("button:enabled")?.focus(); };
  const scheduled = state === "scheduled";
  const from = value.scheduled_for && value.scheduled_for > min ? value.scheduled_for : null; // still to come: the day the messages may leave
  const send = from ? "Masukkan Antrean" : "Kirim Sekarang";
  const who = members === null ? "segmen ini" : `${members} pasien`;
  const chosenBody = chosenTemplate ? templates.find((x) => x.id === chosenTemplate)?.body : undefined;
  const scheduledBody = value.template_id ? templates.find((x) => x.id === value.template_id)?.body : undefined;
  const box = "grid w-full min-w-0 gap-4 rounded-lg border border-border p-4";
  const hidden = <><ContextFields ctx={ctx} /><Key /><input type="hidden" name="campaign" value={campaign} /></>;
  const foot = (button: React.ReactNode) => (
    <div className="flex min-w-0 flex-wrap justify-end gap-2"><Button type="button" variant="outline" onClick={(e) => closeRowForm(e, () => setOpen(""))}>Batal</Button>{button}</div>
  );
  return (
    <WorkRow name={name} badge={badge} detail={detail}
      next={scheduled
        ? <Button type="button" variant="outline" size="sm" disabled={locked} aria-describedby={locked ? "terkunci" : undefined} aria-expanded={open === "kirim"} onClick={() => setOpen(open === "kirim" ? "" : "kirim")}>{send}<span className="sr-only">{` ${name}`}</span></Button>
        : whatsapp && open !== "jadwal" && <Button type="button" variant="outline" size="sm" aria-expanded={false} onClick={() => plan()}>Jadwalkan<span className="sr-only">{` ${name}`}</span></Button>}
      more={
        <RowMenu label={`Aksi lain untuk ${name}`}>
          {scheduled && <DropdownMenuItem onSelect={() => setOpen("jadwal")}>Ubah Jadwal</DropdownMenuItem>}
          {scheduled && <DropdownMenuItem onSelect={() => draft.current?.requestSubmit()}>Kembalikan ke Draf</DropdownMenuItem>}
          <DropdownMenuItem variant="destructive" onSelect={() => setOpen("batal")}>Batalkan</DropdownMenuItem>
        </RowMenu>
      }>
      {scheduled && (
        <form ref={draft} hidden action={actU} key={`u${campaign}${u.n ?? 0}`} aria-label="Kembalikan kampanye ke draf">{hidden}<input type="hidden" name="to" value="draft" /></form>
      )}
      <form ref={dates} hidden={open !== "jadwal"} action={actJ} key={`j${campaign}${j.n ?? 0}`} aria-label="Jadwalkan kampanye" className={open === "jadwal" ? `@container ${box}` : undefined}>
        {hidden}
        <div className="grid min-w-0 items-start gap-4 @min-[44rem]:grid-cols-3">
          <Field label="Segmen">{(f) => (
            <FormCombobox {...f} name="segment" required defaultValue={j.values?.segment ?? value.segment_id ?? ""} searchPlaceholder="Cari segmen…">
              <option value="" disabled>Pilih segmen</option>
              {segments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          )}</Field>
          <div className="grid min-w-0 gap-2">
            <Field label="Templat promosi" help={templates.length === 0 ? "Belum ada templat promosi yang disetujui. Ajukan di Templat WhatsApp." : undefined}>{(f) => (
              <FormCombobox {...f} name="template" required value={chosenTemplate} onValueChange={setChosenTemplate} searchPlaceholder="Cari templat promosi…">
                <option value="" disabled>Pilih templat</option>
                {templates.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </FormCombobox>
            )}</Field>
            {chosenTemplate && <TemplateMessagePreview body={chosenBody} />}
          </div>
          <Field label="Tanggal kirim">{(f) => <FormDatePicker {...f} name="date" required min={min} defaultValue={j.values?.date ?? value.scheduled_for ?? min} />}</Field>
        </div>
        <FormNotice answer={j} />
        {foot(<SubmitButton aria-disabled={pendingJ}>Jadwalkan</SubmitButton>)}
      </form>
      {open === "kirim" && scheduled && !locked && (
        <form action={actK} key={`k${campaign}${k.n ?? 0}`} aria-label="Kirim kampanye" className={box}>
          {hidden}
          <p className="m-0 text-sm">{from ? `Masukkan kampanye ${name} ke antrean untuk ${who}? Pesan mulai dikirim ${day(from)} dan tidak bisa ditarik lagi setelah masuk antrean.` : `Kirim kampanye ${name} ke ${who} sekarang? Pesan yang sudah masuk antrean tidak bisa ditarik.`}</p>
          <TemplateMessagePreview body={scheduledBody} />
          {foot(<SubmitButton pendingLabel={from ? "Memasukkan…" : "Mengirim…"} aria-disabled={pendingK}>{send}</SubmitButton>)}
        </form>
      )}
      {open === "batal" && (
        <form action={actU} key={`x${campaign}${u.n ?? 0}`} aria-label="Batalkan kampanye" className={box}>
          {hidden}<input type="hidden" name="to" value="cancelled" />
          <p className="m-0 text-sm">{`Batalkan kampanye ${name}? Kampanye yang dibatalkan tidak bisa dijadwalkan lagi.`}</p>
          {foot(<SubmitButton variant="destructive" aria-disabled={pendingU}>Batalkan Kampanye</SubmitButton>)}
        </form>
      )}
      <FormNotice answer={u} /><FormNotice answer={k} />
    </WorkRow>
  );
}
