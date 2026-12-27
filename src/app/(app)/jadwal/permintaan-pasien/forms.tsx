"use client";
import { Field } from "../../../../components/ui/field";
import { Textarea } from "../../../../components/ui/textarea";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { PaperSheet } from "../../pelimpahan/forms";
import { answerRequestAction } from "./actions";

export function AnswerForm({ ctx, id, name, products = false }: { ctx: RenderedContext; id: string; name: string; /** products to pick up: the answer is what she waits for */ products?: boolean }) {
  return (
    <PaperSheet ctx={ctx} action={answerRequestAction} label={products ? "Jawab" : "Tandai Selesai"} name={`${products ? "Jawab" : "Tandai selesai"} permintaan ${name}`} note={products ? "Periksa dan sisihkan dulu barangnya. Setelah dijawab, permintaan pindah ke Selesai dan tetap bisa dijual dari sana." : "Ubah jadwalnya dulu bila perlu. Setelah ditandai, permintaan pindah ke Selesai."} hidden={{ request: id }}>{(typed) =>
      <Field label="Jawaban untuk pasien" optional={!products} help="Tampil di Halaman Pasien. Jangan tulis hasil pemeriksaan.">{(c) => (
        <Textarea {...c} name="answer" rows={3} required={products} minLength={3} maxLength={500} defaultValue={typed("answer")} placeholder={products ? "Contoh: Sudah kami siapkan. Silakan diambil sampai Sabtu 18.00." : "Contoh: Jadwal sudah kami pindah ke Sabtu 10.00."} />
      )}</Field>
    }</PaperSheet>
  );
}
