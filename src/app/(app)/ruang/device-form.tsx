"use client";
// The device line of a treatment (0231; CLINICAL-22). Under the chosen device stands what was written at the last session of this patient with the same
// treatment and device: for reading, never filled in, because the doctor decides the settings of today.
import { useState } from "react";
import { Field } from "../../../components/ui/field";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { DeviceLine, RoomNotes } from "../../../modules/safety/delegation";
import { PaperSheet } from "../pelimpahan/forms";
import { date } from "../pelimpahan/labels";
import { deviceLineAction } from "./device-actions";

import { OUTCOME_LABEL } from "./labels";

// C12: the format of a line per device type, so that lines can be compared. Never a number: a number in a placeholder is a proposed setting.
const LASER = "Panjang gelombang ... nm, ... J/cm2, spot ... mm, pulsa ... ms, ... tembakan";
const FORMAT: Record<string, string> = {
  laser: LASER, laser_non_ablative: LASER, laser_ablative: LASER, ipl: "Filter ... nm, ... J/cm2, pulsa ... ms, ... tembakan", rf: "... watt, suhu ... °C, ... menit",
  hifu: "Kartrid ... mm, ... J, ... garis", microneedling_device: "Kedalaman ... mm, kecepatan ..., ... lintasan",
};
type Item = RoomNotes["items"][number];
type P = { devices: RoomNotes["devices"]; previous: Item["previous"]; fix?: DeviceLine };
export function DeviceForm({ ctx, execution, name, ...p }: P & { ctx: RenderedContext; execution: string; name: string }) {
  return (
    <PaperSheet ctx={ctx} action={deviceLineAction} label={p.fix ? "Koreksi" : "Catat Alat dan Setelan"} name={p.fix ? `Koreksi setelan ${p.fix.device}` : `Catat alat dan setelan ${name}`} hidden={{ execution, ...(p.fix ? { corrects: p.fix.id } : {}) }}
      note={p.fix ? "Koreksi disimpan sebagai catatan baru. Catatan lama tetap tersimpan." : "Tulis yang benar-benar dipakai hari ini."}>{(typed) => <DeviceFields {...p} typed={typed} />}</PaperSheet>
  );
}
function DeviceFields({ devices, previous, fix, typed }: P & { typed: (name: string, first?: string) => string }) {
  const choices = fix && !devices.some((d) => d.id === fix.device_id) ? [...devices, { id: fix.device_id, label: fix.device, overdue: false }] : devices;
  const [device, setDevice] = useState(typed("device", fix?.device_id ?? (choices.length === 1 ? choices[0].id : "")));
  const last = previous.find((x) => x.device_id === device);
  const format = FORMAT[devices.find((d) => d.id === device)?.type ?? ""] ?? "Program dan lama waktu";
  return (
    <>
      <Field label="Alat">{(c) => (
        <FormSelect {...c} name="device" required value={device} onValueChange={setDevice}>
          <option value="" disabled>Pilih alat</option>
          {choices.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
        </FormSelect>
      )}</Field>
      {devices.find((d) => d.id === device)?.down && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">Alat ini dilaporkan tidak bisa dipakai. Pastikan alat yang dipilih benar.</p>}
      {choices.find((d) => d.id === device)?.overdue && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">Kalibrasi atau perawatan alat ini sudah lewat jatuh tempo. Tanyakan manajer sebelum memakainya.</p>}
      {last && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Sesi lalu, bukan anjuran (${date(last.at)}): ${last.area}, ${last.settings}`}</p>}
      {last?.outcome && last.outcome !== "completed" && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{`Reaksi sesi lalu: ${OUTCOME_LABEL[last.outcome].toLowerCase()}${last.stop_reason ? `. ${last.stop_reason}` : ""}`}</p>}
      <Field label="Area">{(c) => <input {...c} name="area" required minLength={2} maxLength={120} defaultValue={typed("area", fix?.area)} placeholder="Contoh: Pipi kanan dan kiri" className={FIELD_INPUT} />}</Field>
      <Field label="Setelan alat" help={`Bentuk tulisannya: ${format}`}>{(c) => <input {...c} name="settings" required minLength={2} maxLength={300} defaultValue={typed("settings", fix?.settings)} placeholder="Angka dan satuan dari layar alat" className={FIELD_INPUT} />}</Field>
    </>
  );
}
