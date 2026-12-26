"use client";
// Which EDC machine or QRIS sticker took the money (MF-7). Asked only where the clinic has entered some; the only one is chosen by itself. It never stops a payment: "Belum tahu" is an answer, and Tutup Kas asks again.
import { createContext, use } from "react";
import { Field } from "../../../components/ui/field";
import { FormSelect } from "../../../components/ui/form-select";
import type { Machine } from "../../../modules/cashier/machines/model";

const Machines = createContext<Promise<Machine[]> | null>(null);
export function MachinesProvider({ list, children }: { list: Promise<Machine[]>; children: React.ReactNode }) {
  return <Machines value={list}>{children}</Machines>;
}
const UNKNOWN = "-";
/** value: "" until somebody chooses. `onChange` also gets the machine, so the form can fill in its bank. */
export function MachineField({ kind, name = "machine", value, onChange }: { kind: "edc" | "qris"; name?: string; value: string; onChange: (id: string, m?: Machine) => void }) {
  const given = use(Machines);
  const list = (given ? use(given) : []).filter((m) => m.kind === kind);
  if (list.length === 0) return null;
  const many = new Set(list.map((m) => m.branch_id)).size > 1; // the owner without a chosen branch
  return (
    <Field label={kind === "edc" ? "Mesin EDC" : "QRIS yang dipindai"}>
      {(c) => (
        <FormSelect {...c} name={name} value={value || (list.length === 1 ? list[0].id : "")} onChange={(e) => onChange(e.target.value, list.find((m) => m.id === e.target.value))}>
          {list.length > 1 && <option value="">{kind === "edc" ? "Pilih mesin" : "Pilih QRIS"}</option>}
          {list.map((m) => <option key={m.id} value={m.id}>{[m.name, m.bank && !m.name.toUpperCase().includes(m.bank.toUpperCase()) ? m.bank : "", many ? m.branch ?? "" : ""].filter(Boolean).join(" · ")}</option>)}
          <option value={UNKNOWN}>Belum tahu</option>
        </FormSelect>
      )}
    </Field>
  );
}
