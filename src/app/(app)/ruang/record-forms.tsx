"use client";
// Short forms of the treatment record (GAPS N04), each in the shared sheet; what was typed survives a refusal, the code never.
import { useId } from "react";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { RoomRecord } from "../../../modules/treatment/record";
import { PaperSheet } from "../pelimpahan/forms";
import { NoAuthenticator, TotpField } from "../pemeriksaan/forms";
import { controlAction, controlWithdrawAction, noteAction, visitRoomAction } from "./record-actions";
import { NEEDS_PRODUCT } from "../../../modules/treatment/note-fields";
import { SheetNoteFields, typedDetails } from "./note-fields";
import { currentNote, day } from "./record-text";

const CODE = "6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir.";
const PLACE = "Contoh: Pipi kanan dan kiri, dua lapis, kemerahan ringan";
type NoteOf = Pick<RoomRecord, "execution_id" | "name" | "may" | "notes" | "points" | "category" | "outcome" | "materials">;
// Who gave the care signs, or keeps the note without a signature for now (no authenticator at hand); the others only keep it.
// Without an authenticator nothing can be signed, so the page says so before anything is written and shows where it is set up.
export function NoteForm({ ctx, r, factor = true }: { ctx: RenderedContext; r: NoteOf; factor?: boolean }) {
  if (!r.may) return null;
  if (!factor && r.may !== "write") return (
    <div className="grid min-w-0 justify-items-start gap-2">
      {r.may === "sign" && <NoteSheet ctx={ctx} r={r} step="write" own />}
      <NoAuthenticator />
    </div>
  );
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-2">
      <NoteSheet ctx={ctx} r={r} step={r.may} />
      {r.may === "sign" && <NoteSheet ctx={ctx} r={r} step="write" own />}
    </div>
  );
}
function NoteSheet({ ctx, r, step, own = false }: { ctx: RenderedContext; r: NoteOf; step: NonNullable<RoomRecord["may"]>; own?: boolean }) {
  const id = useId();
  const now = currentNote(r.notes);
  const last = Math.max(0, ...r.notes.filter((n) => n.signed_at).map((n) => n.version));
  const t = {
    write: { label: now ? "Ubah Catatan" : own ? "Tulis Tanpa Tanda Tangan" : "Tulis Catatan", note: own ? "Catatan disimpan dulu. Anda menandatanganinya nanti di halaman ini." : "Pelaksana tindakan membaca dan menandatanganinya.", save: "Simpan Catatan", first: now?.body },
    sign: { label: now ? "Tanda Tangani Catatan" : "Tulis dan Tanda Tangani", note: "Setelah ditandatangani catatan terkunci. Perubahan ditulis sebagai koreksi.", save: "Tanda Tangani", first: now?.body },
    correct: { label: "Koreksi Catatan", note: "Koreksi disimpan sebagai versi baru. Catatan lama tetap terbaca.", save: "Tanda Tangani Koreksi", first: now?.body },
    add: { label: "Tambah Adendum", note: "Catatan ini sudah tidak bisa dikoreksi. Tulis tambahannya.", save: "Tanda Tangani Adendum", first: "" },
  }[step];
  const change = step === "correct" || step === "add";
  return (
    <PaperSheet ctx={ctx} action={noteAction} label={t.label} name={`${t.label} ${r.name}`} note={t.note} save={t.save}
      hidden={{ execution: r.execution_id, ...(step === "write" ? {} : { sign: "on", ...(r.points ? { points: String(r.points.version) } : {}) }), ...(now && !now.signed_at ? { seen: now.written_at } : {}), ...(change ? { kind: step === "correct" ? "correction" : "addendum", version: String(last) } : {}) }}>
      {(typed) => (
        <>
          <Field label="Catatan tindakan" help="Area, cara pengerjaan, dan reaksi pasien.">{(c) => <textarea {...c} name="body" required minLength={3} maxLength={4000} rows={5} defaultValue={typed("body", t.first)} placeholder={PLACE} className={FIELD_TEXTAREA} />}</Field>
          {step !== "add" && <SheetNoteFields typed={typed("details")} first={typedDetails(r.category, now?.details)} category={r.category} signing={step !== "write"}
            missing={NEEDS_PRODUCT.includes(r.category ?? "") && r.materials.length === 0 && (r.outcome === "completed" || r.outcome === "patient_stop")} />}
          {change && <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder="Contoh: Sisi yang ditulis salah" className={FIELD_INPUT} />}</Field>}
          {step !== "write" && <TotpField id={id} hint={CODE} />}
        </>
      )}
    </PaperSheet>
  );
}

type Choice = { id: string; name: string };
export function VisitRoomForm({ ctx, visit, rooms, people, now, seen }: { ctx: RenderedContext; visit: string; rooms: Choice[]; people: Choice[]; now: { room_id: string | null; staff_id: string | null } | null; /** who has the patient on this screen; "": nobody */ seen?: string }) {
  return (
    <PaperSheet ctx={ctx} action={visitRoomAction} label="Atur Ruang dan Petugas" note="Untuk pasien yang masih menunggu. Petugas melihatnya di Tugas saya." hidden={{ visit, ...(seen === undefined ? {} : { seen }) }}>{(typed) => (
      <>
        <Field label="Ruang">{(c) => (
          <FormSelect {...c} name="room" defaultValue={typed("room", now?.room_id ?? "")}>
            <option value="">Belum ditentukan</option>
            {rooms.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Petugas">{(c) => (
          <FormSelect {...c} name="staff" defaultValue={typed("staff", now?.staff_id ?? "")}>
            <option value="">Belum ditentukan</option>
            {people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormSelect>
        )}</Field>
      </>
    )}</PaperSheet>
  );
}

// `suggested`: the days the responsible doctor confirmed for this treatment. Shown beside the field, never filled in.
/** `again`: this treatment already has a control visit; the button then asks for one more. */
export function ControlForm({ ctx, execution, name, from, to, suggested = [], again = false }: { again?: boolean; suggested?: string[]; ctx: RenderedContext; execution: string; name: string; from: string; to: string }) {
  return (
    <PaperSheet ctx={ctx} action={controlAction} label={again ? "Minta Kontrol Berikutnya" : "Minta Jadwal Kontrol"} name={`${again ? "Minta kontrol berikutnya" : "Minta jadwal kontrol"} ${name}`} save="Kirim ke Resepsionis" note="Resepsionis menghubungi pasien dan membuat janjinya. Tulis tanggal yang Anda pilih." hidden={{ execution }}>{(typed) => (
      <Field label="Tanggal kontrol" help={suggested.length ? `Saran dokter penanggung jawab: ${suggested.map(day).join(" atau ")}.` : undefined}>{(c) => <FormDatePicker {...c} name="wanted_on" required min={from} max={to} defaultValue={typed("wanted_on")} />}</Field>
    )}</PaperSheet>
  );
}
export function ControlWithdrawForm({ ctx, id, name }: { ctx: RenderedContext; id: string; name: string }) {
  return <PaperSheet ctx={ctx} action={controlWithdrawAction} label="Batalkan Permintaan" name={`Batalkan permintaan kontrol ${name}`} save="Batalkan Permintaan" note="Resepsionis tidak lagi melihat permintaan ini." hidden={{ request: id }}>{() => null}</PaperSheet>;
}
