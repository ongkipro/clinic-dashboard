"use client";
// Privasi forms (UX-30 ▸ Privasi, PR-92, T-039). Every write form posts its rendered context (HYG-009 B2-1)
// and an idempotency key (a retry replays; a known answer draws a new key). Values are kept after a refusal. Terbitkan Versi Baru,
// Tambah Pemroses and Catat Kebocoran are the section actions (17:191): one button in the page header each, the form in a sheet.
import { FilePlus2, FileText, Plus } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormFoot } from "../../../components/templates/form-page";
import { RowMenu } from "../../../components/templates/rows";
import { Button } from "../../../components/ui/button";
import { DropdownMenuItem } from "../../../components/ui/dropdown-menu";
import { FileInput } from "../../../components/ui/file-input";
import { Field } from "../../../components/ui/field";
import type { RenderedContext } from "../../../modules/org/context/context";
import { blanksIn, clearDraftMark, isDraftText } from "../../../lib/draft-text";
import { consentTextStarter, type TextFacts } from "../../../modules/privacy/consent-text-starters";
import type { Processor } from "../../../modules/privacy/privacy";
import {
  assessAction, closeAction, concludeAction, noticeAction, type PrivState, processorAction, processorActiveAction, publishTextAction, recordBreachAction,
} from "./actions";
import { useFocusBack } from "../pasien/_components/focus";
import { PURPOSE, RECIPIENT } from "./labels";
import { FormDateTimePicker } from "../../../components/ui/form-time";
import { FormSelect } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { SubmitButton } from "../../../components/ui/submit-button";
import { ConfirmSubmit } from "../kasir/confirm";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { FormNotice } from "../../../components/ui/form-notice";
import { Notice } from "../../../components/ui/notice";
import { Key } from "../../../components/ui/form-key";

const input = FIELD_INPUT;
const area = `${FIELD_TEXTAREA} min-h-24`;
const box = "grid min-w-0 gap-4 rounded-[var(--radius-group)] border border-border p-4";
const two = "grid min-w-0 items-start gap-4 @[36rem]:grid-cols-2";

function Hidden({ ctx, id }: { ctx: RenderedContext; id?: string }) {
  return <><ContextFields ctx={ctx} /><Key />{id && <input type="hidden" name="id" value={id} />}</>;
}

// The three registers open their forms in a sheet (FormSheet holds the idempotency key and closes on a saved answer).
type Sheet = { ctx: RenderedContext; s: PrivState; act: (f: FormData) => void; hidden: React.ReactNode };

export function PublishText({ ctx, latest, facts }: { ctx: RenderedContext; latest: Record<string, number>; facts?: TextFacts }) {
  const [s, act, pending] = useActionState<PrivState, FormData>(publishTextAction, {});
  return (
    <FormSheet label="Terbitkan Versi Baru" note="Teks yang dibaca dan disetujui pasien." icon={<FilePlus2 aria-hidden="true" />} prominent answer={s}>
      {(key) => <PublishTextForm key={s.n ?? 0} ctx={ctx} latest={latest} facts={facts} s={s} act={act} pending={pending} hidden={key} />}
    </FormSheet>
  );
}

// The starting text of a purpose, offered while the field is empty; as a draft it cannot be published (draftRefusal in actions.ts).
function TextStarter({ purpose, value, onChange, facts }: { facts?: TextFacts; purpose: string; value: string; onChange: (text: string) => void }) {
  const starter = consentTextStarter(purpose, facts);
  if (!value.trim()) return starter && (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <Button type="button" variant="outline" size="sm" onClick={() => onChange(starter)}>Pakai Teks Awal</Button>
      <span className="text-xs text-muted-foreground">Hasil riset penyusun aplikasi, belum diperiksa advokat. Petugas data klinik membaca, melengkapi, lalu menerbitkannya.</span>
    </div>
  );
  const blanks = [...new Set(blanksIn(value))];
  if (!blanks.length && !isDraftText(value)) return null;
  return (
    <Notice tone="todo">
      <div className="grid min-w-0 justify-items-start gap-2 font-normal text-foreground">
        <p className="m-0">Teks ini masih draf dan belum bisa diterbitkan. Pasien membaca dan menyetujui tulisan ini apa adanya.</p>
        {blanks.length > 0 && <p className="m-0 [overflow-wrap:anywhere]">Belum ditulis: {blanks.join(", ")}.</p>}
        {isDraftText(value) && <Button type="button" variant="outline" size="sm" onClick={() => onChange(clearDraftMark(value))}>Sudah Diperiksa, Hapus Tanda Draf</Button>}
      </div>
    </Notice>
  );
}

// HYG-AUDIT-49 (2): a published version is permanent and in force at once, so the first press asks, naming the purpose and the version
// it becomes (latest: the newest version per purpose on the page; the database assigns the number).
export function PublishTextForm({ ctx, latest, facts, s, act, pending, hidden }: Sheet & { facts?: TextFacts; latest: Record<string, number>; pending: boolean }) {
  const [purpose, setPurpose] = useState(s.values?.purpose ?? "care_notice");
  const [body, setBody] = useState(s.values?.body ?? "");
  return (
    <form action={act} onReset={(e) => e.preventDefault()} aria-label="Terbitkan versi baru" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} />{hidden}
      <Field label="Jenis persetujuan">{(c) => (
        <FormSelect {...c} name="purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
          {Object.entries(PURPOSE).filter(([k]) => k !== "procedure").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </FormSelect>
      )}</Field>
      <Field label="Teks persetujuan" help="Versi lama tetap tersimpan. Persetujuan yang sudah dicatat tetap merujuk teks yang ditunjukkan saat itu.">
        {(c) => <textarea {...c} name="body" className={area} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Tulis teks persetujuan untuk pasien" />}
      </Field>
      <TextStarter facts={facts} purpose={purpose} value={body} onChange={setBody} />
      <input type="hidden" name="latest" value={latest[purpose] ?? 0} />
      <FormNotice answer={body === (s.values?.body ?? "") ? s : {}} /> {/* what was refused is no longer what stands in the field */}
      <SheetButtons>
        <ConfirmSubmit label="Terbitkan Versi Baru" variant="default" pending={pending} ask={(f) => {
          const purpose = String(f.get("purpose") ?? "");
          if (isDraftText(body) || blanksIn(body).length) return null; // refused by the action: no question about something that cannot be published
          return `Terbitkan ${PURPOSE[purpose] ?? "teks persetujuan"} versi ${(latest[purpose] ?? 0) + 1}? Teks ini langsung berlaku untuk persetujuan berikutnya dan tidak dapat ditarik; versi lama tetap tersimpan.`;
        }} />
      </SheetButtons>
    </form>
  );
}

export function ProcessorForm({ ctx, p }: { ctx: RenderedContext; p?: Processor }) {
  const [s, act] = useActionState<PrivState, FormData>(processorAction, {});
  return (
    <FormSheet label={p ? "Ubah Pemroses" : "Tambah Pemroses"} button={p ? "Ubah" : undefined} buttonLabel={p ? `Ubah ${p.name}` : undefined}
      note="Pihak luar yang mengolah data pasien untuk klinik." icon={p ? undefined : <Plus aria-hidden="true" />} prominent={!p} answer={s}>
      {(key) => <ProcessorFields key={s.n ?? 0} ctx={ctx} p={p} s={s} act={act} hidden={key} />}
    </FormSheet>
  );
}

function ProcessorFields({ ctx, p, s, act, hidden }: Sheet & { p?: Processor }) {
  const v = s.values;
  // defaultChecked, not checked (HYG-AUDIT-96): React resets a form after every action, and an unknown outcome keeps this one mounted.
  const [cross, setCross] = useState(v ? v.cross_border === "on" : p?.crossBorder ?? false);
  const val = (k: string, d: string | null | undefined) => v?.[k] ?? d ?? "";
  return (
    <form action={act} aria-label={p ? `Ubah pemroses ${p.name}` : "Tambah pemroses"} className="@container grid min-w-0 gap-4">
      <ContextFields ctx={ctx} />{hidden}{p && <input type="hidden" name="id" value={p.id} />}
      <div className={two}>
        <Field label="Nama">{(c) => <input {...c} name="name" className={input} defaultValue={val("name", p?.name)} placeholder="Contoh: PT Penyedia Cloud Indonesia" />}</Field>
        <div className="grid min-w-0 content-start gap-2">
          <span className="text-sm font-medium">Peran</span>
          <FormSegmented
            name="role"
            defaultValue={val("role", p?.role ?? "processor")}
            aria-label="Peran"
            options={[
              { value: "processor", label: "Pemroses" },
              { value: "sub_processor", label: "Sub-pemroses" },
            ]}
          />
        </div>
        <Field label="Layanan">{(c) => <input {...c} name="service" className={input} defaultValue={val("service", p?.service)} placeholder="Contoh: Hosting aplikasi & basis data" />}</Field>
        <Field label="Data yang diolah">{(c) => <input {...c} name="data_categories" className={input} defaultValue={val("data_categories", p?.dataCategories)} placeholder="Contoh: Data identitas & kunjungan pasien" />}</Field>
        <Field label="Lokasi pengolahan">{(c) => <input {...c} name="location" className={input} defaultValue={val("location", p?.location)} placeholder="Contoh: Jakarta, Indonesia" />}</Field>
        <Field label="Nomor perjanjian" optional>{(c) => <input {...c} name="agreement_ref" className={input} defaultValue={val("agreement_ref", p?.agreementRef)} placeholder="Contoh: DPA-2026-001" />}</Field>
      </div>
      <label className="flex min-h-[var(--target)] items-center gap-2 text-sm">
        <input type="checkbox" name="cross_border" defaultChecked={cross} onChange={(e) => setCross(e.target.checked)} className="size-4 shrink-0 accent-primary" /> Data dikirim ke luar negeri
      </label>
      {cross && <Field label="Dasar transfer data ke luar negeri">{(c) => <input {...c} name="transfer_basis" className={input} defaultValue={val("transfer_basis", p?.transferBasis)} placeholder="Contoh: Persetujuan eksplisit / klausul standar" />}</Field>}
      <FormNotice answer={s} />
      <SheetButtons><SubmitButton size="lg">{p ? "Simpan" : "Tambah Pemroses"}</SubmitButton></SheetButtons>
    </form>
  );
}

export function ProcessorActive({ ctx, id, active, label }: { ctx: RenderedContext; id: string; active: boolean; label: string }) {
  const [s, act] = useActionState<PrivState, FormData>(processorActiveAction, {});
  const at = useFocusBack(s.n ?? 0);
  return (
    <form ref={at} tabIndex={-1} action={act} key={`a${s.n ?? 0}`} aria-label={`${active ? "Nonaktifkan" : "Aktifkan"} ${label}`} className="grid min-w-0 content-start gap-1">
      <Hidden ctx={ctx} id={id} /><input type="hidden" name="active" value={active ? "false" : "true"} />
      <SubmitButton data-focus variant="ghost" aria-label={`${active ? "Nonaktifkan" : "Aktifkan"} ${label}`}>{active ? "Nonaktifkan" : "Aktifkan"}</SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}

export function RecordBreach({ ctx }: { ctx: RenderedContext }) {
  const [s, act] = useActionState<PrivState, FormData>(recordBreachAction, {});
  const v = s.values ?? {};
  return (
    <FormSheet label="Catat Kebocoran" note="Data pasien hilang, terkirim ke orang lain, atau dibuka oleh yang tidak berhak." icon={<Plus aria-hidden="true" />} prominent answer={s}>{(key) => (
      <form action={act} key={`b${s.n ?? 0}`} aria-label="Catat kebocoran" className="@container grid min-w-0 gap-4">
        <ContextFields ctx={ctx} />{key}
        <div className={two}>
          <Field label="Waktu diketahui (WIB)" help="Batas 3×24 jam dihitung dari waktu ini.">{(c) => <FormDateTimePicker {...c} name="aware_at" defaultValue={v.aware_at ?? ""} />}</Field>
          <Field label="Perkiraan jumlah pasien terdampak" optional>{(c) => <FormInput {...c} lock="digits" name="affected_count" defaultValue={v.affected_count ?? ""} placeholder="Contoh: 10" />}</Field>
        </div>
        <Field label="Data yang bocor">{(c) => <input {...c} name="data_categories" className={input} defaultValue={v.data_categories ?? ""} placeholder="Contoh: Nama, nomor HP, jadwal kunjungan" />}</Field>
        <Field label="Uraian kejadian">{(c) => <textarea {...c} name="description" className={area} defaultValue={v.description ?? ""} placeholder="Apa yang terjadi, kapan, dan bagaimana diketahui" />}</Field>
        <FormNotice answer={s} />
        <SheetButtons><SubmitButton size="lg">Catat Kebocoran</SubmitButton></SheetButtons>
      </form>
    )}</FormSheet>
  );
}

// The next step of a breach is one button, filled on the most urgent one; what else can be done stands behind "...". Tandai Diberitahukan comes
// only once a notice is on record, as the database asks.
export function BreachStep({ ctx, id, state, label, notices = 0, urgent = false }: { ctx: RenderedContext; id: string; state: string; label: string; notices?: number; urgent?: boolean }) {
  const [a, assess, pa] = useActionState<PrivState, FormData>(assessAction, {});
  const [c, conclude, pc] = useActionState<PrivState, FormData>(concludeAction, {});
  const [x, close, px] = useActionState<PrivState, FormData>(closeAction, {});
  const [no, setNo] = useState(false);
  const at = useFocusBack(`${state}-${a.n ?? 0}-${c.n ?? 0}-${x.n ?? 0}`);
  const step = urgent ? "default" : "outline";
  const letter = { label: "Buat Surat", href: `/privasi/kebocoran/${id}/surat`, icon: <FileText aria-hidden="true" />, record: true };
  if (state === "open") {
    return (
      <form ref={at} tabIndex={-1} action={assess} key={`s${a.n ?? 0}`} aria-label={`Nilai ${label}`} className="grid min-w-0 basis-full content-start gap-2">
        <Hidden ctx={ctx} id={id} />
        <Field label="Hasil penilaian" optional help="Seberapa parah, siapa yang terdampak, dan apa yang sudah dilakukan. Jangan tulis nama pasien.">{(fc) => <textarea {...fc} name="result" maxLength={500} placeholder="Tulis hasil penilaian" className={area} defaultValue={a.values?.result ?? ""} />}</Field>
        <div className="flex min-w-0 items-center gap-2"><Button type="submit" variant={step} aria-disabled={pa}>Tandai Sudah Dinilai</Button><RowMenu label={`Pilihan lain untuk ${label}`} links={[letter]} /></div><FormNotice answer={a} />
      </form>
    );
  }
  if (state === "assessed") {
    return (
      <div ref={at} className="grid min-w-0 gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {notices > 0 ? (
            <form action={conclude} key={`y${c.n ?? 0}`} aria-label={`Diberitahukan ${label}`}>
              <Hidden ctx={ctx} id={id} /><input type="hidden" name="notifiable" value="yes" />
              <Button type="submit" variant={step} aria-disabled={pc}>Tandai Diberitahukan</Button>
            </form>
          ) : <Button asChild variant={step}><Link prefetch={false} href={letter.href} className="no-underline">{letter.icon}{letter.label}</Link></Button>}
          <AddNotice ctx={ctx} id={id} label={label} />
          <RowMenu label={`Pilihan lain untuk ${label}`} links={notices > 0 ? [letter] : []}>
            <DropdownMenuItem onSelect={() => setNo(true)}>Tidak Wajib Diberitahukan</DropdownMenuItem>
          </RowMenu>
        </div>
        {no && (
          <form tabIndex={-1} action={conclude} key={`n${c.n ?? 0}`} aria-label={`Tidak wajib diberitahukan ${label}`} className={box}>
            <Hidden ctx={ctx} id={id} /><input type="hidden" name="notifiable" value="no" />
            <Field label="Alasan tidak wajib diberitahukan">{(fc) => <textarea {...fc} name="reason" className={area} defaultValue={c.values?.reason ?? ""} placeholder="Tulis alasannya" />}</Field>
            <FormFoot><Button type="button" variant="outline" onClick={() => setNo(false)}>Batal</Button><Button type="submit" variant="outline" aria-disabled={pc}>Simpan Alasan</Button></FormFoot>
          </form>
        )}
        <FormNotice answer={c} />
      </div>
    );
  }
  if (state === "notified" || state === "not_notifiable") {
    return (
      <>
        <form ref={at} tabIndex={-1} action={close} key={`c${x.n ?? 0}`} aria-label={`Tutup ${label}`} className="grid min-w-0 content-start gap-1">
          <Hidden ctx={ctx} id={id} />
          <ConfirmSubmit label="Tutup Kebocoran" variant="outline" pending={px} ask={`Tutup ${label}? Catatan yang ditutup tidak dapat dibuka lagi.`} />
          <FormNotice answer={x} />
        </form>
        {state === "notified" && <><AddNotice ctx={ctx} id={id} label={label} /><RowMenu label={`Pilihan lain untuk ${label}`} links={[letter]} /></>}
      </>
    );
  }
  return state === "closed" ? <RowMenu label={`Pilihan lain untuk ${label}`} links={[letter]} /> : null;
}

function AddNotice({ ctx, id, label }: { ctx: RenderedContext; id: string; label: string }) {
  const [s, act] = useActionState<PrivState, FormData>(noticeAction, {});
  const v = s.values ?? {};
  return (
    <FormSheet label="Tambah Pemberitahuan" buttonLabel={`Tambah Pemberitahuan untuk ${label}`} note="Bukti bahwa pasien atau otoritas sudah diberi tahu." answer={s}>{(key) => (
      <form action={act} key={`m${s.n ?? 0}`} aria-label={`Tambah pemberitahuan ${label}`} className="@container grid min-w-0 gap-4">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="id" value={id} />
        <div className={two}>
          <Field label="Penerima">{(c) => (
            <FormSelect {...c} name="recipient_kind" defaultValue={v.recipient_kind ?? "data_subjects"}>
              {Object.entries(RECIPIENT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Nama penerima">{(c) => <input {...c} name="recipient" className={input} defaultValue={v.recipient ?? ""} placeholder="Contoh: 12 pasien Cabang Kemang" />}</Field>
          <Field label="Waktu kirim (WIB)">{(c) => <FormDateTimePicker {...c} name="sent_at" defaultValue={v.sent_at ?? ""} />}</Field>
          <Field label="Dikirim lewat">{(c) => <input {...c} name="channel" className={input} defaultValue={v.channel ?? ""} placeholder="Contoh: Surat tertulis" />}</Field>
        </div>
        <Field label="Ringkasan isi">{(c) => <textarea {...c} name="content_summary" className={area} defaultValue={v.content_summary ?? ""} placeholder="Tulis ringkasan isi pemberitahuan" />}</Field>
        <Field label="Bukti" help="PDF, PNG, atau JPEG, maksimal 5 MB. Setelah ditolak, pilih lagi berkasnya.">{(c) => <FileInput {...c} name="file" accept="application/pdf,image/png,image/jpeg" />}</Field>
        <FormNotice answer={s} />
        <SheetButtons><SubmitButton size="lg">Simpan Pemberitahuan</SubmitButton></SheetButtons>
      </form>
    )}</FormSheet>
  );
}
