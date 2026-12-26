"use client";
import { Field } from "../../../../components/ui/field";
import { Textarea } from "../../../../components/ui/textarea";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { PaperSheet } from "../../pelimpahan/forms";
import { answerRequestAction } from "./actions";

export function AnswerForm({ ctx, id, name }: { ctx: RenderedContext; id: string; name: string }) {
  return (
    <PaperSheet ctx={ctx} action={answerRequestAction} label="Tandai Selesai" name={`Tandai selesai permintaan ${name}`} note="Ubah jadwalnya dulu bila perlu. Setelah ditandai, permintaan pindah ke Selesai." hidden={{ request: id }}>{(typed) =>
      <Field label="Jawaban untuk pasien" optional help="Tampil di Halaman Pasien. Jangan tulis hasil pemeriksaan.">{(c) => (
        <Textarea {...c} name="answer" rows={3} maxLength={500} defaultValue={typed("answer")} placeholder="Contoh: Jadwal sudah kami pindah ke Sabtu 10.00." />
      )}</Field>
    }</PaperSheet>
  );
}
