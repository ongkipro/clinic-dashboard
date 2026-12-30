"use client";
// One person whose keeping period is over (ACCESS-12, -13; 0334), in two steps at least 3x24 hours apart (PP 33/2026 Pasal 87): tell the person, then
// clear. And the clinic's own period, set by its data officer with name and date.
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormTimePicker } from "../../../../components/ui/form-time";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { ReadyText } from "../../../../components/ui/ready-text";
import { BlockedState, SuccessNotice } from "../../../../components/ui/states";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import { formatPhone } from "../../../../lib/phone";
import { clearingAfter, clearingBefore, KEEP_HOURS } from "../../../../lib/ready-messages";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { type ExpireState, expireAction, noticeAction, ruleAction } from "./actions";
import { EXPIRED, NOTICE, NOTICE_CHANNEL } from "./labels";

const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[34em]:grid-cols-2";
const wib = (t: number) => new Date(t + 7 * 3_600_000).toISOString();
const Check = ({ on }: { on: boolean }) => (
  <label className="flex min-h-[var(--target)] items-start gap-2 py-1.5 text-sm">
    <input type="checkbox" name="nothing_open" required defaultChecked={on} className="mt-0.5 size-4 shrink-0 accent-primary" />
    <span>Sudah saya periksa: tidak ada pembayaran, keluhan, atau sengketa yang belum selesai.</span>
  </label>
);

export type Picked = {
  lead?: string; conversation?: string; what: string; last: string; files: number; phone: string | null; owner: boolean;
  told: string | null; opens: string | null; open: boolean; // told: "Sudah dikabari lewat WhatsApp, ..."; opens: when step 2 opens
};
type Facts = { clinic: string; contact: string };

// Always on the page while ?pilih= is set (key = pilih): after the clearing the row is gone, but the number is still needed for the last message.
export function ClearFlow({ ctx, picked, facts, months, now }: { ctx: RenderedContext; picked: Picked | null; facts: Facts; months: number; now: number }) {
  const [s, act, pending] = useActionState<ExpireState, FormData>(expireAction, {});
  if (s.done) {
    return (
      <div className="grid min-w-0 gap-3" data-slot="sudah-dihapus">
        <SuccessNotice message="Data orang itu sudah dihapus. Laporannya ada di Permintaan Data, bagian Ditutup." />
        {s.done.phone
          ? <ReadyText name="Kabari bahwa datanya sudah dihapus" text={clearingAfter(facts, new Date(s.done.at))} phone={s.done.phone} note={`Nomor ${formatPhone(s.done.phone)} hanya tampil sekali ini. Kirim pesannya sebelum menutup halaman, dari ponsel klinik, lalu hapus nomornya dari ponsel itu.`} />
          : <p className="m-0 text-sm text-muted-foreground">Nomornya sudah tidak tersimpan, jadi orangnya tidak bisa dikabari lagi.</p>}
        <Button variant="outline" size="sm" asChild className="justify-self-start"><Link href={EXPIRED.href} className="no-underline">Lihat Data Lewat Masa Simpan</Link></Button>
      </div>
    );
  }
  if (!picked) return <BlockedState reason="Data yang dipilih tidak bisa dihapus sekarang" unblock="Mungkin orangnya baru menghubungi klinik lagi, atau datanya sudah dihapus. Pilih lagi dari daftar" />;
  const { lead, conversation, what, last, files, phone, owner } = picked;
  const subject = <input type="hidden" name={lead ? "lead" : "conversation"} value={lead ?? conversation} />;
  const about = (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      {/* whom to tell, and where to look: the chat and the lead open for the owner only (pesan, lead READERS) */}
      <span>Nomor: {phone ? <a href={`tel:${phone}`} className="-my-3 inline-block py-3 font-medium text-primary tabular-nums underline-offset-2 hover:underline">{formatPhone(phone)}</a> : "Tidak tercatat"}</span>
      {owner && <Button variant="outline" size="sm" asChild><Link href={lead ? `/lead/${lead}` : `/pesan/${conversation}`} className="no-underline">{lead ? "Buka Lead" : "Buka Chat"}</Link></Button>}
    </div>
  );
  const kept = `Nama, nomor, catatan, dan isi chat dari ${what}. Kontak terakhir ${last}.`;
  if (!picked.told) return <NoticeForm ctx={ctx} subject={subject} about={about} kept={kept} facts={facts} months={months} phone={phone} now={now} />;
  if (!picked.open) {
    return (
      <FormSection title="Menunggu 3 x 24 jam" stacked description={kept}>
        {about}
        <p role="status" className="m-0 text-sm">{`${picked.told}. Datanya bisa dihapus mulai ${picked.opens}.`}</p>
        <NoticeForm ctx={ctx} subject={subject} facts={facts} months={months} phone={phone} now={now} only="keep" />
      </FormSection>
    );
  }
  return (
    <div className="grid min-w-0 gap-4">
    <form action={act} aria-label="Hapus data yang lewat masa simpan" className="min-w-0">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />{subject}
      <FormSection title="Hapus data orang ini" stacked
        description={`${kept}${files > 0 ? ` Ada ${files} foto atau berkas di chatnya: periksa dulu, siapa tahu bukti pembayaran.${owner ? "" : " Chat hanya bisa dibuka Owner, jadi minta Owner memeriksanya."}` : ""}`}
        foot={(
          <FormFoot>
            <Button variant="outline" asChild><Link href={EXPIRED.href}>Batal</Link></Button>
            <ConfirmSubmit label="Hapus Data" pending={pending} ask={(f) => (f.get("nothing_open") ? `Hapus nama, nomor, catatan, dan isi chat orang ini (${what})? Ini tidak dapat dibatalkan.` : null)} />
          </FormFoot>
        )}>
        {about}
        <p className="m-0 text-sm">{`${picked.told}. Setelah dihapus, nomornya tampil sekali lagi untuk mengabari orangnya.`}</p>
        <Check on={s.values?.nothing_open === "on"} />
        <FormNotice answer={s} />
      </FormSection>
    </form>
    {s.unrecorded && <NoticeForm ctx={ctx} subject={subject} kept={kept} facts={facts} months={months} phone={phone} now={now} />}
    </div>
  );
}

function NoticeForm({ ctx, subject, about, kept, facts, months, phone, now, only }: {
  ctx: RenderedContext; subject: React.ReactNode; about?: React.ReactNode; kept?: string; facts: Facts; months: number; phone: string | null; now: number; only?: "keep";
}) {
  const [s, act] = useActionState<ExpireState, FormData>(noticeAction, {});
  const v = s.values ?? {};
  const fields = (
    <>
      {only ? <input type="hidden" name="outcome" value="keep" /> : (
        <Field label="Hasilnya">{(c) => (
          <FormSelect {...c} name="outcome" defaultValue={v.outcome ?? ""} required requiredMessage="Pilih hasilnya.">
            <option value="" disabled>Pilih</option>
            {Object.entries(NOTICE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        )}</Field>
      )}
      <div className={grid2}>
        <Field label="Lewat">{(c) => (
          <FormSelect {...c} name="channel" defaultValue={v.channel ?? "whatsapp"} required requiredMessage="Pilih lewat apa.">
            {Object.entries(NOTICE_CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Tanggal">{(c) => <FormDatePicker {...c} name="told_on" required max={wib(now).slice(0, 10)} defaultValue={v.told_on || wib(now).slice(0, 10)} />}</Field>
        <Field label="Jam (WIB)">{(c) => <FormTimePicker {...c} name="told_time" required defaultValue={v.told_time || wib(now).slice(11, 16)} />}</Field>
      </div>
      <FormNotice answer={s} />
    </>
  );
  if (only) {
    return (
      <form action={act} aria-label="Orangnya ingin data tetap disimpan" className="@container grid min-w-0 gap-4">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />{subject}
        <p className="m-0 text-sm font-medium">Orangnya membalas dan ingin data tetap disimpan?</p>
        {fields}
        <FormFoot><Button variant="ghost" asChild><Link href={EXPIRED.href}>Kembali</Link></Button><SubmitButton variant="outline">Tetap Simpan Datanya</SubmitButton></FormFoot>
      </form>
    );
  }
  return (
    <form action={act} aria-label="Kabari orangnya" className="@container min-w-0">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />{subject}
      <FormSection title="Kabari orangnya dulu" stacked description={`${kept} Datanya baru bisa dihapus 3 x 24 jam setelah orangnya dikabari.`}
        foot={<FormFoot><Button variant="outline" asChild><Link href={EXPIRED.href}>Batal</Link></Button><SubmitButton>Catat</SubmitButton></FormFoot>}>
        {about}
        <ReadyText name="Pesan untuk orangnya" text={clearingBefore(facts, months, new Date(now + (KEEP_HOURS + 24) * 3_600_000))} phone={phone} />
        <p className="m-0 text-sm text-muted-foreground">Tidak ada nomor, atau pesan dan teleponnya tidak sampai? Pilih Tidak bisa dihubungi, lalu datanya bisa langsung dihapus.</p>
        {fields}
      </FormSection>
    </form>
  );
}

export function RuleForm({ ctx, months, today, proposal }: { ctx: RenderedContext; months: number | null; today: string; proposal: number }) {
  const [s, act] = useActionState<ExpireState, FormData>(ruleAction, {});
  const v = s.values ?? {};
  const [mode, setMode] = useState(v.mode ?? (months ? "on" : ""));
  return (
    <form action={act} aria-label="Lama simpan data calon pasien" className="@container grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <div className={grid2}>
        <Field label="Penghapusan berkala">{(c) => (
          <FormSelect {...c} name="mode" value={mode} onChange={(e) => setMode(e.target.value)} required requiredMessage="Pilih Aktif atau Tidak aktif.">
            <option value="" disabled>Belum dipilih</option><option value="on">Aktif</option><option value="off">Tidak aktif</option>
          </FormSelect>
        )}</Field>
        {mode !== "off" && <Field label="Lama simpan (bulan)" help={`Usulan ${proposal} bulan sejak kontak terakhir.`}>{(c) => <input {...c} type="number" inputMode="numeric" name="months" min={1} max={120} step={1} placeholder="Contoh: 24" required defaultValue={v.months || String(months ?? proposal)} className={FIELD_INPUT} />}</Field>}
        <Field label="Mulai berlaku">{(c) => <FormDatePicker {...c} name="from" required min={today} defaultValue={v.from || today} />}</Field>
        <Field label="Diputuskan oleh">{(c) => <input {...c} name="responsible" required minLength={3} maxLength={120} autoComplete="off" placeholder="Nama petugas pelindungan data klinik" defaultValue={v.responsible ?? ""} className={FIELD_INPUT} />}</Field>
        <Field label="Tanggal keputusan">{(c) => <FormDatePicker {...c} name="responsible_on" required max={today} defaultValue={v.responsible_on || today} />}</Field>
      </div>
      <FormNotice answer={s} />
      <FormFoot><SubmitButton>Simpan Lama Simpan</SubmitButton></FormFoot>
    </form>
  );
}
