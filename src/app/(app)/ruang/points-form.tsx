"use client";
// Catat Titik yang Dikerjakan: the list starts from the plan (or the version saved last); who gave the care changes a dose, adds or drops a point and
// confirms it once. The editor itself is shared with the plan of the doctor (pemeriksaan/points-editor.tsx).
import { useId } from "react";
import { Field } from "../../../components/ui/field";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Point } from "../../../modules/treatment/point-sums";
import { PaperSheet } from "../pelimpahan/forms";
import { NoAuthenticator, TotpField } from "../pemeriksaan/forms";
import { PointsEditor, type Products } from "../pemeriksaan/points-editor";
import { pointsAction } from "./points-actions";

type P = { products: Products; first: Point[] };
export function PointsForm({ ctx, execution, name, may, factor, seen, planned, ...p }: P & {
  ctx: RenderedContext; execution: string; name: string; may: "write" | "correct"; factor: boolean; seen: number; planned: boolean;
}) {
  const id = useId();
  const correct = may === "correct";
  if (correct && !factor) return <NoAuthenticator />;
  const label = correct ? "Koreksi Titik" : seen ? "Ubah Titik yang Dikerjakan" : "Catat Titik yang Dikerjakan";
  return (
    <PaperSheet ctx={ctx} action={pointsAction} label={label} name={`${label} ${name}`} save={correct ? "Tanda Tangani Koreksi" : "Simpan Titik"}
      note={correct ? "Koreksi disimpan sebagai versi baru dan ditandatangani. Versi lama tetap tersimpan." : planned ? "Daftar ini diisi dari rencana dokter. Ubah menjadi yang benar-benar dikerjakan." : "Tulis titik dan dosis yang benar-benar dikerjakan."}
      hidden={{ execution, seen: String(seen), ...(correct ? { sign: "on" } : {}) }}>
      {(typed) => (
        <>
          <PointsEditor {...p} noProducts=" Nama produk bisa dipilih setelah bahannya diminta untuk tindakan ini." />
          {correct && <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder="Contoh: Dosis dahi kiri salah tulis" className={FIELD_INPUT} />}</Field>}
          <label className="flex min-h-[var(--target-clinical)] min-w-0 cursor-pointer items-center gap-3 text-sm">
            <input type="checkbox" name="confirm" required className="size-5 shrink-0 accent-primary" />
            <span className="min-w-0">Titik dan dosis ini sesuai dengan yang dikerjakan</span>
          </label>
          {correct && <TotpField id={id} hint="6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir." />}
        </>
      )}
    </PaperSheet>
  );
}
