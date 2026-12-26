"use client";
// "Dokter terlambat 30 menit", entered once: the estimates of Antrean and Hari Ini move with it. 0 takes it back. Tells nobody by itself.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Person } from "../../../modules/visits/waiting/estimate";
import { delayAction, type QueueState } from "./actions";

export function LateForm({ ctx, branch, people }: { ctx: RenderedContext; branch: string; people: Person[] }) {
  const [s, act, pending] = useActionState<QueueState, FormData>(delayAction, {});
  const [who, setWho] = useState("");
  const [minutes, setMinutes] = useState("30");
  if (people.length === 0) return <p className="m-0 text-sm text-muted-foreground">Belum ada dokter, perawat, atau terapis yang terjadwal hari ini.</p>;
  const now = people.find((p) => p.id === who)?.late ?? 0;
  return (
    <form action={act} aria-label="Petugas terlambat" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="at" value={branch} /><input type="hidden" name="staff" value={who} /><input type="hidden" name="minutes" value={minutes} />
      <div className="grid min-w-0 gap-3 @t3/page:grid-cols-2">
        <Field label="Siapa">{(c) => <FormSelect {...c} value={who} onValueChange={setWho} placeholder="Pilih petugas">{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</FormSelect>}</Field>
        <Field label="Terlambat berapa lama">{(c) => <FormSelect {...c} value={minutes} onValueChange={setMinutes}>
          {[10, 15, 20, 30, 45, 60, 90, 120, 180].map((m) => <option key={m} value={m}>{m < 60 ? `${m} menit` : m === 90 ? "1 jam 30 menit" : `${m / 60} jam`}</option>)}
          <option value="0">Sudah datang, tidak terlambat</option>
        </FormSelect>}</Field>
      </div>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap items-center gap-3"><Button type="submit" variant="outline" aria-disabled={pending}>{pending ? "Menyimpan…" : "Simpan Keterlambatan"}</Button>
        {now > 0 && <span className="text-sm text-muted-foreground">{`Tercatat ${now} menit.`}</span>}</div>
    </form>
  );
}
