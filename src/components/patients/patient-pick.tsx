"use client";
// The patient step of a page: search (POST only, PR-76), then each result is a link back to the page with the patient's id.
// `suggest` searches a text the page already shows (the phone of a lead) with one press.
import { useActionState, useId } from "react";
import Link from "next/link";
import { Button } from "../ui/button";
import { FIELD_HINT, FIELD_INPUT, FIELD_LABEL } from "../ui/form-styles";
import { RefusalAlert } from "../ui/refusal-alert";
import { phoneHint } from "../../modules/patients/normalise";
import { patientLine } from "./label";
import { patientSearchAction, type PatientSearchState } from "./search-action";

export function PatientPick({ href, suggest }: { href: string; suggest?: { label: string; q: string } }) {
  const [s, act, pending] = useActionState<PatientSearchState, FormData>(patientSearchAction, {});
  const id = useId();
  const sep = href.includes("?") ? "&" : "?";
  return (
    <div className="@container grid min-w-0 gap-3">
      <form action={act} aria-label="Cari pasien" className="grid min-w-0 gap-2">
        <label htmlFor={id} className={FIELD_LABEL}>Nama, No. RM, nomor HP atau nomor tagihan</label>
        <div className="grid min-w-0 gap-2 @[30rem]:grid-cols-[minmax(0,1fr)_auto]">
          <input id={id} name="q" defaultValue={s.q ?? ""} required minLength={2} maxLength={80} autoComplete="off" placeholder="Tulis minimal 2 huruf" className={FIELD_INPUT} />
          <Button type="submit" variant="outline" aria-disabled={pending}>{pending ? "Mencari…" : "Cari Pasien"}</Button>
        </div>
      </form>
      {suggest && (
        <form action={act} aria-label={suggest.label}>
          <input type="hidden" name="q" value={suggest.q} />
          <Button type="submit" variant="outline" aria-disabled={pending}>{suggest.label}</Button>
        </form>
      )}
      <RefusalAlert state={s} />
      {s.rows && s.rows.length === 0 && <p role="status" className="m-0 text-sm text-muted-foreground">{`Tidak ada pasien yang cocok.${phoneHint(s.q ?? "")}`}</p>}
      {s.rows && s.rows.length > 0 && (
        <ul aria-label="Hasil pencarian pasien" className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border p-0">
          {s.rows.map((p) => (
            <li key={p.id}>
              <Link href={`${href}${sep}pasien=${p.id}`} className="grid min-h-[var(--target)] min-w-0 content-center gap-0.5 px-4 py-2.5 text-foreground no-underline hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring">
                <span className="text-sm font-semibold [overflow-wrap:anywhere]">{p.fullName}</span>
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{patientLine(p)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {s.more && <p className={FIELD_HINT}>Masih ada hasil lain. Ketik lebih lengkap untuk mempersempit.</p>}
    </div>
  );
}
