"use client";
// Cocokkan Mesin (MF-7): one row per EDC machine and QRIS sticker of the branch: what the system has, what the slip says, why it differs. A difference is
// noted, never corrected here, and nothing here keeps the drawer from closing. Payments taken without naming the machine are named first.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormSection } from "../../../../components/templates/form-page";
import { ItemCell } from "../../../../components/templates/person";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { typedAmount } from "../../../../lib/form";
import type { ShiftMachine, ShiftMachines } from "../../../../modules/cashier/machines/machines";
import { slipDue as due } from "../../../../modules/cashier/machines/model";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { rp, thousands } from "../labels";
import { nameMachinesAction, saveSlipsAction, type ShiftState } from "./actions";
import { nameParts, when } from "./labels";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const signed = (n: number) => `${n < 0 ? "−" : "+"}${rp(Math.abs(n))}`;

function Badge({ m }: { m: ShiftMachine }) {
  if (m.slip === null) return Number(m.amount) === 0 ? <StatusBadge tone="neutral">Tidak dipakai</StatusBadge> : <StatusBadge tone="warning">Slip belum diisi</StatusBadge>;
  if (due(m)) return <StatusBadge tone="warning">Ada pembayaran baru</StatusBadge>;
  const off = Number(m.slip.total) - Number(m.slip.expected);
  return off === 0 ? <StatusBadge tone="success">Cocok</StatusBadge> : <StatusBadge tone="warning">{`Selisih ${signed(off)}`}</StatusBadge>;
}

function Row({ m, edit, tz, typed, onType }: { m: ShiftMachine; edit: boolean; tz: string; typed: { slip?: string; why?: string }; onType: (p: { slip?: string; why?: string }) => void }) {
  const slip = typed.slip ?? "";
  const differs = slip !== "" && typedAmount(slip) !== Number(m.amount);
  return (
    <li className="grid min-w-0 gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <ItemCell name={m.name} code={[m.kind === "edc" ? "Mesin EDC" : "QRIS", m.bank, `${m.payments} pembayaran`].filter(Boolean).join(" · ")} badge={<Badge m={m} />} />
        <span className="grid min-w-0 justify-items-end text-right tabular-nums">
          <span className="text-sm font-semibold">{rp(m.amount)}</span><span className="text-xs text-muted-foreground">menurut sistem</span>
        </span>
      </div>
      {m.slip && <p className={`${muted} tabular-nums`}>{`Slip ${rp(m.slip.total)}, dicatat ${nameParts(m.slip.by)[0]} ${when(m.slip.at, tz)}.${m.slip.reason ? ` ${m.slip.reason}` : ""}`}</p>}
      {Number(m.others) !== 0 && <p className={`${muted} tabular-nums`}>{`Shift lain hari ini di mesin yang sama: ${rp(m.others)}. Bila slipnya untuk satu hari penuh, kurangi dengan jumlah itu.`}</p>}
      {edit && (
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-start gap-3 print:hidden">
          <Field label={m.slip ? `Total slip baru ${m.name}` : `Total slip ${m.name}`}>{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name={`slip:${m.id}`} value={slip} onChange={(e) => onType({ ...typed, slip: e.target.value })} placeholder={`Contoh: ${thousands(Math.max(Number(m.amount), 0) || 1250000)}`} className="tabular-nums" />}</Field>
          {differs && <Field label="Alasan berbeda" help={<span className="tabular-nums">{`Selisih ${signed(typedAmount(slip) - Number(m.amount))}`}</span>}>{(c) => <FormInput {...c} name={`why:${m.id}`} value={typed.why ?? ""} onChange={(e) => onType({ ...typed, why: e.target.value })} required minLength={3} maxLength={300} placeholder="Contoh: satu transaksi digesek dua kali" />}</Field>}
        </div>
      )}
    </li>
  );
}

function Unnamed({ ctx, d, tz }: { ctx: RenderedContext; d: ShiftMachines; tz: string }) {
  const [s, act] = useActionState<ShiftState, FormData>(nameMachinesAction, {});
  const [pick, setPick] = useState<Record<string, string>>({});
  if (d.unnamed.length === 0) return <FormNotice answer={s.ok ? s : {}} />;
  return (
    <form action={act} aria-label="Pilih mesin pembayaran" className="grid min-w-0 gap-3 rounded-lg border border-border bg-muted/40 p-3 print:hidden">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <p className="m-0 text-sm font-medium">{`${d.unnamed.length} pembayaran belum disebut mesinnya`}</p>
      {d.unnamed.map((u) => {
        const name = `m:${u.receipt_id}:${u.seq}`, list = d.machines.filter((m) => m.active && m.kind === (u.method === "edc" ? "edc" : "qris"));
        return (
          <Field key={name} label={`${u.number} · ${rp(u.amount)} · ${when(u.at, tz)}${u.bank ? ` · ${u.bank}` : ""}`}>{(c) => (
            <FormSelect {...c} name={name} value={pick[name] ?? ""} onChange={(e) => setPick((x) => ({ ...x, [name]: e.target.value }))}>
              <option value="">{u.method === "edc" ? "Pilih mesin" : "Pilih QRIS"}</option>
              {list.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </FormSelect>
          )}</Field>
        );
      })}
      <FormNotice answer={s} />
      <SubmitButton variant="outline" pendingLabel="Menyimpan…" className="justify-self-start">Simpan Mesin</SubmitButton>
    </form>
  );
}

export function MachineSection({ ctx, shift, d, tz }: { ctx: RenderedContext; shift: string; d: ShiftMachines; tz: string }) {
  const [s, act] = useActionState<ShiftState, FormData>(saveSlipsAction, {});
  const [typed, setTyped] = useState<Record<string, { slip?: string; why?: string }>>({});
  const [again, setAgain] = useState(false);
  const [seen, setSeen] = useState(s);
  if (seen !== s) { setSeen(s); if (s.ok) { setTyped({}); setAgain(false); } }
  if (d.machines.length === 0) return null;
  const open = d.can_note && (again || d.machines.some(due)); // a machine without payments can hold one that was forgotten here
  return (
    <FormSection id="mesin" title="Cocokkan Mesin" description="Cetak total dari tiap mesin, lalu isi jumlahnya. Selisih dicatat dengan alasannya." stacked>
      {d.can_choose && <Unnamed ctx={ctx} d={d} tz={tz} />}
      <form action={act} aria-label="Total slip mesin" className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="shift" value={shift} />
        <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {d.machines.map((m) => <Row key={m.id} m={m} tz={tz} edit={open && (again || due(m))} typed={typed[m.id] ?? {}} onType={(p) => setTyped((x) => ({ ...x, [m.id]: p }))} />)}
        </ul>
        <FormNotice answer={s} />
        {open && <SubmitButton pendingLabel="Menyimpan…" variant="outline" className="justify-self-start print:hidden">Simpan Total Slip</SubmitButton>}
        {d.can_note && !again && d.machines.some((m) => !(open && due(m))) && <Button type="button" variant="ghost" size="sm" className="-ml-2.5 justify-self-start print:hidden" onClick={() => setAgain(true)}>{open ? "Isi juga mesin lain" : "Isi ulang total slip"}</Button>}
      </form>
    </FormSection>
  );
}
