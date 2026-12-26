// Rutinitas di Rumah on the profile, on the examination sheet and at the intake (CF-7, 0512): what the patient uses morning and evening, in order; what must
// not be used any more, with the reason; what she said at the last intake; the versions. For doctor and BC; one audited read per page.
import "server-only";
import { Printer } from "lucide-react";
import Link from "next/link";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { patientRoutine } from "../../../../modules/clinical/routine/routine";
import { changes, lineNotes, linesOf, outLines, outText, PARTS, type PatientRoutine, STILL } from "../../../../modules/clinical/routine/words";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ownRead } from "../../pemeriksaan/own-read";
import { when } from "../../templat/labels";
import { RoutineCheckForm, RoutineForm } from "./rutinitas-form";

const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
export const loadRoutine = (patient: string) => ownRead("patient-routine", (db) => patientRoutine(db, patient));

export async function RoutinePart({ ctx, patient, from }: { ctx: RenderedContext; patient: string; from?: "exam" }) {
  const r = await loadRoutine(patient);
  if (!r) return <p className={muted}>Belum bisa dimuat. Rutinitas dibaca di cabang tempat pasien pernah datang atau punya janji.</p>;
  return (
    <div className="grid min-w-0 gap-4">
      {r.lines.length === 0 ? <p className={muted}>{r.version ? "Rutinitas dikosongkan." : "Belum ditulis. Isi dari resep dan produk yang sudah diserahkan."}</p> : <RoutineLists r={r} />}
      <div className="flex min-w-0 flex-wrap gap-2">
        <RoutineForm ctx={ctx} patient={patient} r={{ version: r.version, lines: r.lines, sources: r.sources, role: r.role }} from={from} />
        {r.lines.some((l) => !l.stopped) && <Button asChild variant="outline"><Link href={`/pasien/${patient}/rutinitas`} prefetch={false} className="no-underline"><Printer aria-hidden="true" />Lembar Rutinitas</Link></Button>}
      </div>
      {r.versions.length > 0 && (
        <Disclosure summary={`Versi rutinitas (${r.versions.length})`}>
          <ol aria-label="Versi rutinitas" className="m-0 grid min-w-0 list-none gap-2 p-0 pt-1">
            {r.versions.map((v, i) => (
              <li key={v.version} className="text-sm [overflow-wrap:anywhere]"><span className="font-medium">{`Versi ${v.version}, ${when(v.at, r.timezone)}, ${v.by}`}</span>
                <span className="block text-muted-foreground">{`${changes(v.lines, r.versions[i + 1]?.lines)}${v.note ? `. Catatan: ${v.note}` : ""}`}</span></li>
            ))}
          </ol>
        </Disclosure>
      )}
    </div>
  );
}

function RoutineLists({ r }: { r: PatientRoutine }) {
  const said = r.checked?.version === r.version ? r.checked : null;
  return (
    <>
      {outLines(r.lines).map((l) => <p key={l.id} role="note" className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{outText(l)}</p>)}
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] items-start gap-4">
        {PARTS.map(({ key, label }) => {
          const rows = linesOf(r.lines, key);
          return (
            <section key={key} aria-label={label} className="grid min-w-0 content-start gap-2">
              <h3 className="m-0 text-sm font-semibold">{label}</h3>
              {rows.length === 0 ? <p className={muted}>Tidak ada.</p> : (
                <ol className="m-0 grid min-w-0 list-decimal gap-2 pl-5 text-sm">
                  {rows.map((l) => (
                    <li key={l.id} className="[overflow-wrap:anywhere]"><span className="font-medium">{l.name}</span>{`: ${l.use}`}
                      <span className="block text-muted-foreground">{lineNotes(l, r.today, r.next?.on).join(". ")}</span>
                      {said?.answers[l.id] && <span className={said.answers[l.id] === "yes" ? "block text-muted-foreground" : "block text-warning"}>{`Masih dipakai: ${STILL[said.answers[l.id]].toLowerCase()}`}</span>}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          );
        })}
      </div>
      {said && <p className={muted}>{`Ditanyakan ${said.by}, ${when(said.at, r.timezone)}.`}</p>}
    </>
  );
}

/** Pendampingan: "Masih dipakai?" for a patient with a routine, and the routine itself to change. */
export async function RoutineAtIntake({ ctx, patient, visit, open }: { ctx: RenderedContext; patient: string; visit: string; open: boolean }) {
  const r = await loadRoutine(patient);
  if (!r) return <p className={muted}>Rutinitas belum dapat ditampilkan. Muat ulang halaman.</p>;
  const lines = r.lines.filter((l) => !l.stopped);
  const asked = r.checked?.visit_id === visit && r.checked.version === r.version;
  return (
    <div className="@container grid min-w-0 gap-4">
      {lines.length === 0 ? <p className={muted}>Belum ada rutinitas yang tertulis.</p>
        : asked || !open ? <RoutineLists r={r} />
        : <RoutineCheckForm ctx={ctx} visit={visit} r={{ version: r.version, lines }} />}
      {open && <RoutineForm ctx={ctx} patient={patient} r={{ version: r.version, lines: r.lines, sources: r.sources, role: r.role }} />}
    </div>
  );
}
