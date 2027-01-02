"use client";
// The row above the week grid: its title, the print link, "Salin dari Minggu" (GAPS N06, JDW-02: last week, two weeks ago for early and late in turn, or a week chosen in the
// calendar), "Ulangi Sampai" and the search for a name. Copying fills the form, saves nothing, and says what it did under the row.
import { Copy, Repeat2 } from "lucide-react";
import { useLayoutEffect, useRef, useState, useTransition } from "react";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import type { ShiftRow } from "../../../modules/scheduling/rosters/rosters";
import { readWeekAction } from "./actions";
import { weekLabel } from "./labels";
import { addDays, mondayOf } from "./week-copy";

export function CopyWeek({ week, previous, copy, repeat, title, print, search }: {
  week: string; previous: ShiftRow[]; copy?: (rows: ShiftRow[], from: string) => string; repeat?: () => string | null; title: React.ReactNode; print: React.ReactNode; search?: React.ReactNode;
}) {
  const [said, setSaid] = useState("");
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState("");
  const [loading, start] = useTransition();
  const button = useRef<HTMLButtonElement>(null);
  // A week is read from the server while the grid stays open: fill what is empty then, not what was empty at the press.
  const latest = useRef(copy);
  useLayoutEffect(() => { latest.current = copy; });
  const from = other && mondayOf(other);
  const last = addDays(week, -7);
  const take = (monday: string) => {
    if (loading || !copy) return;
    const name = `minggu ${weekLabel(monday)}`;
    const fill = (rows: ShiftRow[]) => { setSaid(latest.current?.(rows, monday) ?? ""); setOpen(false); };
    if (monday === last) return fill(previous);
    const f = new FormData(button.current!.form!);
    f.set("dari", monday);
    start(async () => {
      const r = await readWeekAction(f).catch(() => ({ error: `Jadwal ${name} belum bisa dibaca. Coba lagi.` }));
      if ("rows" in r) fill(r.rows);
      else { setSaid(r.error); setOpen(false); }
    });
  };
  const option = (label: string, monday: string) => (
    <Button type="button" variant="outline" aria-disabled={loading} className="h-auto min-h-[var(--target)] justify-between gap-3 py-2 text-left whitespace-normal" onClick={() => take(monday)}>
      <span>{label}</span><span className="font-normal text-muted-foreground tabular-nums">{weekLabel(monday)}</span>
    </Button>
  );
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div className="min-w-0 flex-1 basis-32">{title}</div>
      {print}
      {copy && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild><Button ref={button} type="button" variant="outline" size="sm" className="@max-[30rem]:flex-auto"><Copy aria-hidden="true" />Salin dari Minggu…</Button></PopoverTrigger>
          <PopoverContent align="end" collisionPadding={8} aria-label="Salin jam kerja dari minggu lain" className="grid max-h-(--radix-popover-content-available-height) w-[min(20rem,calc(100vw-2rem))] gap-3 overflow-y-auto p-4">
            <p className="m-0 text-sm text-muted-foreground">Mengisi kotak yang masih kosong. Belum disimpan.</p>
            <div className="grid gap-2">{option("Minggu lalu", last)}{option("Dua minggu lalu", addDays(week, -14))}</div>
            <Field label="Minggu lain" help="Pilih satu hari di minggu itu.">{(c) => <FormDatePicker {...c} value={other} onValueChange={setOther} sheetTitle="Salin dari minggu lain" />}</Field>
            {from && from !== week && <Button type="button" aria-disabled={loading} className="h-auto min-h-[var(--target)] py-2 whitespace-normal" onClick={() => take(from)}>{loading ? "Membaca…" : `Salin ${weekLabel(from)}`}</Button>}
            {from === week && <p role="status" className="m-0 text-sm">Itu minggu yang sedang dibuka. Pilih minggu lain.</p>}
          </PopoverContent>
        </Popover>
      )}
      {repeat && <Button type="button" variant="outline" size="sm" className="@max-[30rem]:flex-auto" onClick={() => setSaid(repeat() ?? "")}><Repeat2 aria-hidden="true" />Ulangi Sampai…</Button>}
      {search}
      <p role="status" data-slot="copy-week" className="m-0 min-w-0 basis-full text-sm empty:hidden [overflow-wrap:anywhere]">{said}</p>
    </div>
  );
}
