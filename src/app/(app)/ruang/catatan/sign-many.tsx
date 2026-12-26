"use client";
// The notes with a tick each and one code at the foot. After an answer the ticks of what was signed go with their notes; what was left out stays on the page.
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { NoAuthenticator, TotpField } from "../../pemeriksaan/forms";
import { CLINICAL_CARD } from "../../pemeriksaan/section";
import type { PaperState } from "../../pelimpahan/run";
import { CLINICAL_CONTROL } from "../labels";
import { signManyAction } from "../room-time-actions";

export type NoteRow = { execution: string; visit: string; name: string; mrn: string; seen: string | null; points: number; missing: boolean; view: React.ReactNode };
export function SignMany({ ctx, notes, factor }: { ctx: RenderedContext; notes: NoteRow[]; factor: boolean }) {
  const id = useId();
  const [s, act] = useActionState<PaperState, FormData>(signManyAction, {});
  // By the version read: a note that changed since comes back without its tick.
  const [on, setOn] = useState<string[]>([]);
  const tag = (n: NoteRow) => `${n.execution}|${n.seen}|${n.points}`;
  const chosen = notes.filter((n) => on.includes(tag(n)));
  return (
    <form action={act} aria-label="Tanda tangani catatan" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      {/* Without an authenticator nothing here can be ticked: said before the notes, not under the last of them. */}
      {!factor && <section aria-label="Tanda tangan" className={`${CLINICAL_CARD} gap-3`}><p className="m-0 text-sm font-semibold">{`${notes.length} catatan menunggu tanda tangan Anda`}</p><NoAuthenticator /></section>}
      <ul aria-label="Catatan yang menunggu tanda tangan" className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] items-start gap-4 p-0 @t4/page:grid-cols-2">
        {notes.map((n) => (
          <li key={n.execution} className={CLINICAL_CARD}>
            <div className="grid min-w-0 gap-0.5"><h2 className="m-0 text-base font-semibold [overflow-wrap:anywhere]">{n.name}</h2><p className="m-0 text-sm text-muted-foreground">{n.mrn}</p></div>
            {n.view}
            {n.seen && !n.missing ? factor && (
              <label className="flex min-h-[var(--target-clinical)] min-w-0 cursor-pointer items-center gap-3 rounded-lg border border-border px-3 text-sm font-medium">
                {/* keyed by the version read: a tick lives in the box itself, so another version needs a new box */}
                <input key={tag(n)} type="checkbox" name="note" value={`${tag(n)}|${n.name}`} defaultChecked={on.includes(tag(n))} onChange={(e) => setOn((v) => (e.target.checked ? [...v, tag(n)] : v.filter((x) => x !== tag(n))))} className="size-5 shrink-0 accent-primary" />
                <span className="min-w-0">Sudah saya baca dan benar<span className="sr-only">{`: ${n.name}`}</span></span>
              </label>
            ) : (
              <div className="grid min-w-0 justify-items-start gap-2">
                <p className="m-0 text-sm text-warning">{n.missing ? "Produk belum dicatat. Lengkapi dulu di halaman tindakannya." : "Catatannya belum ditulis."}</p>
                <Button asChild variant="outline" className={CLINICAL_CONTROL}><Link href={`/ruang/${n.visit}`} prefetch={false} className="no-underline">{n.missing ? "Buka Tindakan" : "Tulis Catatan"}<span className="sr-only">{` ${n.name}`}</span></Link></Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {factor && (
        <section aria-label="Tanda tangan" className={`${CLINICAL_CARD} gap-3`}>
            <p aria-live="polite" className="m-0 text-sm font-semibold">{chosen.length ? `${chosen.length} catatan dicentang` : "Belum ada catatan yang dicentang"}</p>
            <TotpField id={id} hint="6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir." />
            <FormNotice answer={s} />
            <SubmitButton disabled={chosen.length === 0} className={`${CLINICAL_CONTROL} justify-self-start`}>{chosen.length ? `Tanda Tangani ${chosen.length} Catatan` : "Tanda Tangani"}</SubmitButton>
        </section>
      )}
    </form>
  );
}
