"use client";
// The patient of a request, picked by search inside the form (same search as the shell, POST only, PR-76): nobody types an internal id,
// and nothing already filled in is lost by leaving the page. The choice is posted as patient_id. It lives in the caller's state, so it
// survives a refusal and React's form reset. Once saved, a request shows the No. RM only.
import { startTransition, useActionState, useId, useRef } from "react";
import { patientLine } from "../../../../components/patients/label";
import { patientSearchAction, type PatientSearchState } from "../../../../components/patients/search-action";
import { PersonCell } from "../../../../components/templates/person";
import { Button } from "../../../../components/ui/button";
import { FIELD_HINT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { SearchInput } from "../../../../components/ui/search-input";
import { RefusalAlert } from "../../../../components/ui/refusal-alert";

export type Picked = { id: string; name: string; line: string };

export function PatientField({ picked, onPick, help }: { picked: Picked | null; onPick: (p: Picked | null) => void; help?: string }) {
  const [s, find, pending] = useActionState<PatientSearchState, FormData>(patientSearchAction, {});
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const pressed = useRef(false); // the pressed control goes away, so the one that replaces it takes the focus
  const focus = (el: HTMLElement | null) => {
    if (el && pressed.current) el.focus();
    if (el) pressed.current = false;
  };
  const search = () => {
    if (pending) return;
    const f = new FormData();
    f.set("q", box.current?.value ?? "");
    startTransition(() => find(f));
  };
  const hidden = <input type="hidden" name="patient_id" value={picked?.id ?? ""} />;
  if (picked) {
    return (
      <div data-slot="field" className="grid min-w-0 gap-2">
        {hidden}
        <p className={`m-0 ${FIELD_LABEL}`}>Pasien</p>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
          <PersonCell name={picked.name} detail={picked.line || undefined} />
          <Button ref={focus} type="button" variant="outline" size="sm" onClick={() => { pressed.current = true; onPick(null); }}>Ganti Pasien</Button>
        </div>
      </div>
    );
  }
  return (
    <div data-slot="field" className="@container grid min-w-0 gap-2">
      {hidden}
      <label htmlFor={id} className={FIELD_LABEL}>Cari pasien</label>
      <div className="grid min-w-0 gap-2 @[30rem]:grid-cols-[minmax(0,1fr)_auto]">
        {/* No name: the search text is never part of the form. Enter searches instead of sending the form. */}
        <SearchInput ref={(el) => { box.current = el; focus(el); }} id={id} aria-describedby={help && `${id}-h`} defaultValue={s.q ?? ""} maxLength={80} autoComplete="off"
          placeholder="Nama, No. RM, atau nomor HP"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); search(); } }} />
        <Button type="button" variant="outline" aria-disabled={pending || undefined} onClick={search}>{pending ? "Mencari…" : "Cari Pasien"}</Button>
      </div>
      {help && <p id={`${id}-h`} className={FIELD_HINT}>{help}</p>}
      <RefusalAlert state={s} />
      {s.rows?.length === 0 && <p role="status" className="m-0 text-sm text-muted-foreground">Tidak ada pasien yang cocok.</p>}
      {s.rows && s.rows.length > 0 && (
        <ul aria-label="Hasil pencarian pasien" className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border p-0">
          {s.rows.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => { pressed.current = true; onPick({ id: p.id, name: p.fullName, line: patientLine(p) }); }}
                className="grid min-h-[var(--target)] w-full min-w-0 cursor-pointer content-center bg-transparent px-4 py-2.5 text-left text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring">
                <PersonCell name={p.fullName} detail={patientLine(p)} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {s.more && <p className={FIELD_HINT}>Masih ada hasil lain. Ketik lebih lengkap untuk mempersempit.</p>}
    </div>
  );
}
