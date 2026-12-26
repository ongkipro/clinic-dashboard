"use client";
// The hand-over of an unsigned examination, its close as unfinished (rule 110; P20). Every form keeps what was
// typed after a refusal and says the outcome in place, also when the outcome takes the form away.
import { useActionState, useId } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Disclosure } from "../../../../components/ui/disclosure";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { useUnsaved } from "../../../../components/ui/unsaved";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import type { Answer } from "../action-context";
import { TotpField } from "../forms";
import { soapFormId } from "../part-ids";
import { moveAction } from "./actions";

type Ids = { ctx: RenderedContext; visit: string; exam: string };
const hint = "m-0 text-sm text-muted-foreground";
const keepTyped = (e: React.FormEvent) => e.preventDefault(); // React resets a form after every answer
function Hidden({ ctx, visit, exam }: Ids) {
  return (<><ContextFields ctx={ctx} /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="exam" value={exam} /></>);
}

export type Move = "give" | "take" | "end";
const COPY: Record<Move, { title: string; about: string; reason: string }> = {
  give: { title: "Pindahkan ke dokter lain", reason: "Alasan dipindahkan",
    about: "Isi yang sudah tersimpan tetap atas nama dokter pertama dan terkunci. Dokter pengganti memeriksa pasien kembali dari lembar kosong." },
  take: { title: "Ambil alih pemeriksaan", reason: "Alasan diambil alih",
    about: "Hanya bila dokter pertama dan penanggung jawab klinik tidak bisa dihubungi. Keduanya langsung diberi tahu. Anda memeriksa pasien kembali dan menulis temuan sendiri." },
  end: { title: "Tutup sebagai tidak diselesaikan", reason: "Catatan penanggung jawab",
    about: "Untuk pasien yang sudah pulang, dan dokternya tidak bisa lagi menandatangani. Isinya tetap terbaca, tanpa tanda tangan, dan tidak bisa diubah lagi." },
};
// `move` null: nothing to do for this reader now; the last answer still shows. `doctors`: who may receive it.
export function MoveExam({ from, fromName, patient, move, doctors, ...ids }: Ids & { from: string; fromName: string; patient: string; move: Move | null; doctors: { id: string; name: string }[] }) {
  const [s, act, pending] = useActionState<Answer, FormData>(moveAction, {});
  const id = useId();
  const c = move && COPY[move];
  // What was typed but not saved is in no copy: said before the examination goes.
  const typing = useUnsaved(soapFormId(ids.exam));
  return (
    <div className="grid min-w-0 gap-2">
      {c && (
        <Disclosure summary={c.title}>
          <form key={`${move}${from}`} action={act} onReset={keepTyped} aria-label={c.title} className="grid min-w-0 gap-3 pb-2 pt-1">
            <Hidden {...ids} /><Key key={s.n ?? 0} /><input type="hidden" name="from" value={from} /><input type="hidden" name="move" value={move} />
            <p className={hint}>{c.about}</p>
            {move === "give" && (
              <div className="grid min-w-0 gap-1.5">
                <label htmlFor={`${id}-to`} className={FIELD_LABEL}>Dokter pengganti</label>
                <FormSelect id={`${id}-to`} name="to" required defaultValue="">
                  <option value="">Pilih dokter</option>
                  {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </FormSelect>
                <p className={hint}>Hanya dokter cabang ini dengan STR dan SIP yang masih berlaku.</p>
              </div>
            )}
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor={`${id}-r`} className={FIELD_LABEL}>{c.reason}</label>
              <textarea id={`${id}-r`} name="reason" rows={2} required minLength={3} maxLength={move === "end" ? 1000 : 300} placeholder={move === "end" ? "Contoh: dokter sudah tidak bekerja di klinik" : "Contoh: dokter pertama dipanggil darurat"} className={FIELD_TEXTAREA} />
            </div>
            {move === "take" && (
              <div className="grid min-w-0 gap-1.5">
                <label htmlFor={`${id}-k`} className={FIELD_LABEL}>Usaha menghubungi dokter pertama</label>
                <input id={`${id}-k`} name="contact_note" required minLength={3} maxLength={300} placeholder="Contoh: ditelepon 2 kali, tidak diangkat" className={FIELD_INPUT} />
              </div>
            )}
            {move === "end" && <TotpField id={id} hint="6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir." />}
            <ConfirmSubmit label={move === "give" ? "Pindahkan" : move === "take" ? "Ambil Alih" : "Tutup Pemeriksaan"} variant={move === "end" ? "destructive" : "default"} pending={pending}
              ask={(f) => {
                if (move === "end") return `Tutup pemeriksaan ${patient} oleh ${fromName} sebagai tidak diselesaikan? Ini tidak bisa dibatalkan.`;
                if (move === "take") return `Ambil alih pemeriksaan ${patient} dari ${fromName}?`;
                const to = doctors.find((d) => d.id === f.get("to"));
                return to ? `${typing ? "Ada isian yang belum disimpan dan akan hilang. " : ""}Pindahkan pemeriksaan ${patient} dari ${fromName} ke ${to.name}?` : null;
              }} />
          </form>
        </Disclosure>
      )}
      <FormNotice answer={s} />
    </div>
  );
}
