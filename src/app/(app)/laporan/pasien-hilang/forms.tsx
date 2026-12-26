"use client";
// The people of Pasien yang Hilang (PF-6): tick, choose who calls, one press. Nobody is ticked beforehand: it is somebody's work afterwards.
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { type DataColumn, DataTable, UntilTier } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { Field } from "../../../../components/ui/field";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type LostState, makeFollowups } from "./actions";

export type Person = {
  id: string; name: string; mrn: string; last: string; ago: string; branch: string | null; treatment: string; performer: string; spent: string | null; sessions: number; bc: string | null;
  state: { text: string; tone: "neutral" | "warning" | "success"; detail?: string; href?: string } | null;
};
const link = "font-medium text-primary underline underline-offset-2";

export function PeopleTable({ ctx, rows, tick, money, branches, caption, open }: { ctx: RenderedContext; rows: Person[]; tick: boolean; money: boolean; branches: boolean; caption: string; open: boolean }) {
  // DataTable draws every row twice (table and list): the choice is kept here and sent once.
  const [on, setOn] = useState<ReadonlySet<string>>(new Set());
  const [s, act] = useActionState<LostState, FormData>(async (p, f) => {
    const a = await makeFollowups(p, f);
    if (a.ok) setOn(new Set());
    return a;
  }, {});
  const picked = rows.filter((r) => on.has(r.id));
  const set = (id: string, yes: boolean) => setOn((x) => { const n = new Set(x); if (yes) n.add(id); else n.delete(id); return n; });
  const name = (r: Person) => <ItemCell name={r.name} code={r.mrn} />;
  const columns: [DataColumn<Person>, ...DataColumn<Person>[]] = [
    { id: "pasien", label: "Pasien", cell: (r) => (
      <span className="grid min-w-0 gap-0.5">
        {tick
          ? <label className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-3"><input type="checkbox" checked={on.has(r.id)} onChange={(e) => set(r.id, e.target.checked)} className="size-5 shrink-0 accent-primary" />{name(r)}</label>
          : name(r)}
        <UntilTier at="t4">{[r.treatment, r.performer].filter(Boolean).join(", ") || "Tidak ada tindakan"}</UntilTier>
        {branches && r.branch && <UntilTier at="t5">{r.branch}</UntilTier>}
      </span>
    ) },
    { id: "terakhir", label: "Terakhir datang", cell: (r) => <><span className="whitespace-nowrap">{r.last}</span><span className="block text-xs text-muted-foreground">{r.ago}</span></> },
    { id: "tindakan", label: "Tindakan terakhir", at: "t4", cell: (r) => <>{r.treatment || "Tidak ada tindakan"}{r.performer && <span className="block text-xs text-muted-foreground">{r.performer}</span>}</> },
    ...(branches ? [{ id: "cabang", label: "Cabang", at: "t5" as const, cell: (r: Person) => r.branch }] : []),
    ...(money ? [{ id: "total", label: "Total belanja", numeric: true, cell: (r: Person) => r.spent }] : []),
    { id: "sesi", label: "Sisa sesi paket", numeric: true, cell: (r) => (r.sessions > 0 ? `${r.sessions} sesi` : "-") },
    ...(tick
      ? [{ id: "bc", label: "BC pendamping", at: "t5" as const, cell: (r: Person) => r.bc ?? "Belum ada" }]
      : [{ id: "status", label: "Status", cell: (r: Person) => r.state && <><StatusBadge tone={r.state.tone}>{r.state.text}</StatusBadge>{r.state.detail && <span className="mt-0.5 block text-xs text-muted-foreground">{r.state.detail}</span>}</> }]),
    ...(open ? [{ id: "aksi", label: "", cell: (r: Person) => <Link prefetch={false} className={link} href={`/pasien/${r.id}`} aria-label={`Buka profil ${r.name}`}>Profil</Link> }] : []),
  ];
  const table = <DataTable caption={caption} rows={rows} rowKey={(r) => r.id} columns={columns} />;
  if (!tick) return table;
  return (
    <form action={act} onReset={(e) => e.preventDefault()} aria-label="Buat tindak lanjut" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      {picked.map((r) => <input key={r.id} type="hidden" name="patient" value={r.id} />)}
      <FormNotice answer={s} />
      <label className="flex min-h-[var(--target)] w-fit cursor-pointer items-center gap-3 text-sm">
        <input type="checkbox" checked={rows.length > 0 && picked.length === rows.length} onChange={(e) => setOn(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} className="size-5 shrink-0 accent-primary" />
        {`Centang semua di daftar ini (${rows.length})`}
      </label>
      {table}
      <div data-slot="pick-bar" className="sticky bottom-[calc(60px+0.5rem+env(safe-area-inset-bottom))] z-[4] flex min-w-0 flex-wrap items-end @t3/page:bottom-0 gap-x-4 gap-y-3 rounded-[var(--radius-group)] border border-border bg-card p-4">
        <p role="status" className="m-0 min-w-32 self-center text-sm font-medium">{picked.length > 0 ? `${picked.length} pasien dicentang` : "Belum ada yang dicentang"}</p>
        <div className="w-64 max-w-full"><Field label="Dihubungi oleh">{(c) => <FormSelect {...c} name="who" defaultValue="cs"><option value="cs">CS</option><option value="bc">BC pendamping pasien</option></FormSelect>}</Field></div>
        <SubmitButton aria-disabled={picked.length === 0} pendingLabel="Membuat…">Buat Tindak Lanjut</SubmitButton>
      </div>
    </form>
  );
}
