"use client";
// The one form this person still has to send for a wrongly counted session (P18): the request, the room's answer, or the owner's decision.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../../components/templates/form-page";
import { Field } from "../../../../../components/ui/field";
import { FormInput } from "../../../../../components/ui/form-input";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../../components/ui/form-segmented";
import { FIELD_INPUT } from "../../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import type { SessionReversalPage } from "../../../../../modules/packages/reversal";
import { useKept } from "../../kept";
import { rp } from "../../labels";
import type { PaketState } from "../actions";
import { answerReversalAction, decideReversalAction, requestReversalAction } from "./actions";

type Props = { ctx: RenderedContext; x: SessionReversalPage };
type Kept = ReturnType<typeof useKept>;
const notice = "mx-[16px] mb-4 min-[700px]:mx-[24px]";
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
const Reason = ({ kept, label, help, placeholder, optional }: { kept: Kept; label: string; help?: string; placeholder: string; optional?: boolean }) => (
  <Field label={label} help={help} optional={optional}>
    {(c) => <textarea {...c} name="reason" rows={3} minLength={3} maxLength={500} required={!optional} {...kept("reason")} placeholder={placeholder} className={`${FIELD_INPUT} py-2`} />}
  </Field>
);

function RequestForm({ ctx, x }: Props) {
  const [s, act] = useActionState<PaketState, FormData>(requestReversalAction, {});
  const kept = useKept(s);
  if (!x.can_request) return s.ok ? <FormNotice answer={s} /> : null;
  return (
    <form action={act} key={`q${s.n ?? 0}`} aria-label="Minta koreksi sesi" className="min-w-0">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="session" value={x.session_id} />
      <FormSection title="Minta koreksi" description="Untuk sesi yang terpotong dari paket pasien yang salah. Yang mengerjakan menjawab dulu, lalu owner memutuskan."
        foot={<FormFoot note="Paket belum berubah sampai owner menyetujui."><SubmitButton pendingLabel="Mengirim…">Kirim Permintaan</SubmitButton></FormFoot>}>
        <Reason kept={kept} label="Apa yang salah" help="Tulis nomor RM pasien yang sebenarnya datang. Jangan tulis keluhan atau diagnosis." placeholder="Contoh: yang datang RM 000123, namanya sama" />
        <FormNotice answer={s} className={notice} />
      </FormSection>
    </form>
  );
}

function AnswerForm({ ctx, x }: Props) {
  const [s, act] = useActionState<PaketState, FormData>(answerReversalAction, {});
  const kept = useKept(s);
  const [answer, setAnswer] = useState("");
  if (!x.can_answer || !x.request) return s.ok ? <FormNotice answer={s} /> : null;
  return (
    <form action={act} key={`a${s.n ?? 0}`} aria-label="Jawab permintaan koreksi" className="min-w-0">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="reversal" value={x.request.id} /><input type="hidden" name="answer" value={answer} />
      <FormSection title="Jawaban Anda" description={`Apakah ${x.patient?.name ?? "pasien ini"} benar menerima ${x.service ?? "layanan ini"} pada waktu itu?`}
        foot={<FormFoot note="Jawaban tidak dapat diubah setelah dikirim."><SubmitButton pendingLabel="Mengirim…">Kirim Jawaban</SubmitButton></FormFoot>}>
        <FormRow label="Jawaban"><FormSegmented aria-label="Jawaban" value={answer} onValueChange={setAnswer} options={[{ value: "yes", label: "Bukan pasien ini" }, { value: "no", label: "Benar pasien ini" }]} /></FormRow>
        {answer === "yes" && x.materials.map((m) => (
          <Field key={m.line_id} label={`${m.name}, belum dibuka`} help={`Tercatat dipakai ${m.quantity} ${m.unit}, batch ${m.batch_no}. Isi hanya kemasan yang masih utuh. Kosongkan jika tidak ada.`}>
            {(c) => <FormInput {...c} name={`un:${m.line_id}`} lock="digits" maxLength={9} {...kept(`un:${m.line_id}`)} placeholder="0" className="tabular-nums" />}
          </Field>
        ))}
        <Reason kept={kept} label="Keterangan" help="Dibaca kasir dan owner. Jangan tulis keluhan atau diagnosis." placeholder="Contoh: saya merawat pasien lain pada jam itu" />
        <FormNotice answer={s} className={notice} />
      </FormSection>
    </form>
  );
}

function DecideForm({ ctx, x }: Props) {
  const [s, act] = useActionState<PaketState, FormData>(decideReversalAction, {});
  const kept = useKept(s);
  if (!x.can_decide || !x.request) return s.ok ? <FormNotice answer={s} /> : null;
  const list = (counted: boolean) => x.materials.filter((m) => m.unopened > 0 && m.recounted === counted).map((m) => `${m.name} ${m.unopened} ${m.unit}`).join(", ");
  const back = list(false); const counted = list(true);
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label="Putuskan koreksi sesi" className="min-w-0">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="reversal" value={x.request.id} />
      <FormSection title="Keputusan owner" description="Jika disetujui, semua ini dikoreksi bersama dengan tanggal hari ini. Catatan lama tetap ada."
        foot={<FormFoot note="Bulan yang sudah dikunci tidak berubah."><SubmitButton name="decision" value="reject" variant="outline" pendingLabel="Menolak…">Tolak</SubmitButton><SubmitButton name="decision" value="approve" pendingLabel="Menyetujui…">Setujui Koreksi</SubmitButton></FormFoot>}>
        <FormRow label="Yang berubah">
          <ul className="m-0 grid min-w-0 list-disc gap-1 pl-5 text-sm [overflow-wrap:anywhere]">
            <li>{x.package.state === "active" ? "Satu sesi pengganti kembali ke paket pasien." : `${rp(x.value)} masuk saldo pasien, karena paketnya sudah selesai.`}</li>
            <li>{`Pendapatan ${x.branch ?? "cabang"} berkurang ${rp(x.value)}.`}</li>
            <li>Komisi dari sesi ini dibatalkan. Jika sudah dibayar, dipotong dari pembayaran berikutnya.</li>
            <li>{back ? `Bahan yang kembali ke stok: ${back}.` : "Tidak ada bahan yang ditambahkan ke stok."}</li>
            {counted && <li>{`${counted} sudah ikut terhitung saat opname, jadi stoknya tidak ditambah lagi.`}</li>}
          </ul>
        </FormRow>
        <Reason kept={kept} label="Alasan" optional help="Wajib jika ditolak." placeholder="Contoh: sudah dicocokkan dengan daftar kunjungan" />
        <FormNotice answer={s} className={notice} />
      </FormSection>
    </form>
  );
}

export const ReversalForms = (p: Props) => <><RequestForm {...p} /><AnswerForm {...p} /><DecideForm {...p} /></>;
