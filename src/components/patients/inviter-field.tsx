"use client";
// "Diajak oleh" inside a larger form: search a patient (the shared search action, a POST), choose one, and the tick that they may be told. It posts `inviter`,
// `inviter_name` (only to show again after a refusal) and `inviter_may_know`.
import { useId, useState, useTransition } from "react";
import { X } from "lucide-react";
import { Button } from "../ui/button";
import { FIELD_HINT, FIELD_INPUT, FIELD_LABEL } from "../ui/form-styles";
import { patientLine } from "./label";
import { patientSearchAction, type PatientSearchState } from "./search-action";

export function InviterField({ value, name, mayKnow = false, label = "Diajak oleh (opsional)" }: { value?: string; name?: string; mayKnow?: boolean; label?: string }) {
  const id = useId();
  const [picked, setPicked] = useState(value ? { id: value, name: name || "Pasien terpilih" } : null);
  const [q, setQ] = useState("");
  const [s, setS] = useState<PatientSearchState>({});
  const [pending, start] = useTransition();
  const search = () => start(async () => {
    const f = new FormData();
    f.set("q", q);
    const r = await patientSearchAction({}, f);
    setS(r);
  });
  return (
    <div role="group" aria-labelledby={`${id}-l`} className="@container grid min-w-0 gap-2">
      {picked ? (
        <>
          <span id={`${id}-l`} className={FIELD_LABEL}>{label}</span>
          <input type="hidden" name="inviter" value={picked.id} /><input type="hidden" name="inviter_name" value={picked.name} />
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-1.5 text-sm">
            <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{picked.name}</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setPicked(null); setS({}); }}><X aria-hidden="true" />Hapus<span className="sr-only">{` ${picked.name}`}</span></Button>
          </div>
          <label className="flex min-h-[var(--target)] items-start gap-2 py-1.5 text-sm">
            <input type="checkbox" name="inviter_may_know" defaultChecked={mayKnow} className="mt-0.5 size-4 shrink-0 accent-primary" />
            <span>Pasien baru setuju pengajaknya diberi tahu.</span>
          </label>
          <p className={FIELD_HINT}>Tanyakan dulu ke pasien baru. Tindakan dan pembayarannya tidak pernah diceritakan ke pengajak.</p>
        </>
      ) : (
        <>
          <label id={`${id}-l`} htmlFor={id} className={FIELD_LABEL}>{label}</label>
          <div className="grid min-w-0 gap-2 @[24rem]:grid-cols-[minmax(0,1fr)_auto]">
            <input id={id} value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} autoComplete="off" placeholder="Nama, No. RM atau nomor HP" aria-describedby={`${id}-h`} className={FIELD_INPUT}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }} />
            <Button type="button" variant="secondary" aria-disabled={pending} onClick={() => { if (!pending) search(); }}>{pending ? "Mencari…" : "Cari Pasien"}</Button>
          </div>
          <p id={`${id}-h`} className={FIELD_HINT}>Pasien klinik ini yang mengajak. Kosongkan bila tidak ada.</p>
          <div role="status" className="grid min-w-0 gap-2 text-sm empty:hidden">
            {s.error ?? (s.rows && s.rows.length === 0 ? "Tidak ada pasien yang cocok." : null)}
          </div>
          {s.rows && s.rows.length > 0 && (
            <ul aria-label="Pilih pengajak" className="m-0 grid max-h-64 list-none divide-y divide-border overflow-y-auto rounded-[var(--radius-group)] border border-border p-0">
              {s.rows.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => setPicked({ id: p.id, name: p.fullName })} className="grid min-h-[var(--target)] w-full min-w-0 cursor-pointer content-center gap-0.5 bg-transparent px-4 py-2 text-left hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2">
                    <span className="text-sm font-semibold [overflow-wrap:anywhere]">{p.fullName}</span>
                    <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{patientLine(p)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {s.more && <p className={FIELD_HINT}>Masih ada hasil lain. Ketik lebih lengkap untuk mempersempit.</p>}
        </>
      )}
    </div>
  );
}
