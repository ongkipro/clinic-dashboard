"use client";
// Pantauan of a treatment (CF-3): when the infusion began and ended, and rows of blood pressure, pulse, complaint and drip speed. No chart and no score.
// And what follows a heavy reaction: the doctor, an incident, a call to the patient the next day.
import Link from "next/link";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FIELD_INPUT_CLINICAL } from "../../../components/ui/form-styles";
import { Notice } from "../../../components/ui/notice";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Observation } from "../../../modules/treatment/record";
import { PaperSheet } from "../pelimpahan/forms";
import { CLINICAL_CONTROL, ROOM_BUTTONS } from "./labels";
import { ObservationList } from "./observation-list";
import { observationAction, reactionAction } from "./record-actions";

const LABEL = { start: "Mulai Infus", reading: "Catat Pantauan", end: "Selesai Infus" } as const;
function ObservationForm({ ctx, execution, name, kind, infusion, fix }: { ctx: RenderedContext; execution: string; name: string; kind: Observation["kind"]; infusion: boolean; fix?: Observation }) {
  const n = (k: "systolic" | "diastolic" | "pulse" | "drip") => (fix?.[k] === undefined ? "" : String(fix[k]));
  const one = (k: "systolic" | "diastolic" | "pulse" | "drip", label: string, typed: (n: string, f?: string) => string) => (
    <Field key={k} label={label} optional>{(c) => <FormInput {...c} lock="digits" maxLength={3} name={k} defaultValue={typed(k, n(k))} className={FIELD_INPUT_CLINICAL} />}</Field>
  );
  return (
    <PaperSheet ctx={ctx} action={observationAction} label={fix ? "Koreksi" : LABEL[kind]} name={fix ? `Koreksi pantauan ${name}` : `${LABEL[kind]} ${name}`} hidden={{ execution, kind, ...(fix ? { corrects: fix.id } : {}) }}
      note={fix ? "Koreksi disimpan sebagai baris baru dengan jam yang sama. Baris lama tetap tersimpan." : "Jamnya dicatat saat Anda menyimpan."}>{(typed) => (
      <div className="@container grid min-w-0 gap-3">
        <div className="grid min-w-0 grid-cols-2 items-start gap-3">
          {one("systolic", "Tekanan darah atas", typed)}{one("diastolic", "Tekanan darah bawah", typed)}
          {one("pulse", "Nadi per menit", typed)}{infusion && one("drip", "Tetes per menit", typed)}
        </div>
        <Field label="Keluhan" optional>{(c) => <input {...c} name="complaint" minLength={2} maxLength={300} defaultValue={typed("complaint", fix?.complaint)} placeholder="Contoh: Tidak ada keluhan" className={FIELD_INPUT_CLINICAL} />}</Field>
      </div>
    )}</PaperSheet>
  );
}

/** `open`: rows may still be written (running, or finished less than a day ago, and not signed). */
export function Observations({ ctx, execution, name, rows, category, heavy, open, tz }: { ctx: RenderedContext; execution: string; name: string; rows: Observation[]; category?: string | null; heavy: boolean; open: boolean; tz: string }) {
  const infusion = category === "infusion";
  if (rows.length === 0 && !(open && (infusion || heavy))) return null;
  const started = rows.some((x) => x.kind === "start"), ended = rows.some((x) => x.kind === "end");
  const p = { ctx, execution, name, infusion };
  return (
    <section aria-label={`Pantauan ${name}`} className={`grid min-w-0 justify-items-start gap-2 ${ROOM_BUTTONS}`}>
      <h3 className="m-0 text-sm font-semibold">Pantauan</h3>
      {rows.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum ada pantauan.</p> : <ObservationList rows={rows} tz={tz} fix={open ? (r) => <ObservationForm {...p} kind={r.kind} fix={r} /> : undefined} />}
      {open && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {infusion && !started && <ObservationForm {...p} kind="start" />}
          <ObservationForm {...p} kind="reading" />
          {infusion && started && !ended && <ObservationForm {...p} kind="end" />}
        </div>
      )}
    </section>
  );
}

export function HeavyReaction({ ctx, execution, name, role, finished, reaction }: { ctx: RenderedContext; execution: string; name: string; role: string; finished: boolean; reaction: string }) {
  const p = { ctx, action: reactionAction };
  return (
    <Notice tone="safety" role="region" aria-label={`Reaksi berat ${name}`}>
      <div className={`grid min-w-0 gap-2 font-normal text-foreground ${ROOM_BUTTONS}`}>
        <p className="m-0 font-medium">{`Reaksi kulit: ${reaction}`}</p>
        <div className="flex min-w-0 flex-wrap gap-2">
          {role !== "doctor" && <PaperSheet {...p} label="Panggil Dokter" name={`Panggil dokter ${name}`} save="Panggil Dokter" note="Dokter supervisi tindakan ini mendapat notifikasi. Tanpa dokter supervisi, semua dokter cabang ini. Untuk keadaan gawat, panggil langsung." hidden={{ execution, what: "doctor" }}>{() => null}</PaperSheet>}
          <Button asChild variant="outline" className={CLINICAL_CONTROL}><Link href={`/keluhan/insiden/baru?tindakan=${execution}`} className="no-underline">Catat Insiden</Link></Button>
          {finished && <PaperSheet {...p} label="Telepon Besok" name={`Telepon besok ${name}`} save="Masukkan ke Telepon Pasien" note="Pasien masuk daftar Telepon Pasien untuk besok, di samping jadwal telepon yang biasa." hidden={{ execution, what: "call" }}>{() => null}</PaperSheet>}
        </div>
      </div>
    </Notice>
  );
}
