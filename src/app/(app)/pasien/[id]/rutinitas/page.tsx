// Lembar Rutinitas (/pasien/[id]/rutinitas, CF-7): what to use at home, morning and evening, in order, to print or to copy into a chat. No diagnosis, no
// product that was recalled, stopped or is past its date. patient_routine writes the audit row.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { CopyText } from "../../../../../components/ui/copy-text";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { UUID } from "../../../../../lib/form";
import { todayAt } from "../../../branch-time";
import { longDay } from "../../../../../modules/clinical/plans/words";
import { ROUTINE_READERS } from "../../../../../modules/clinical/routine/routine";
import { lineNotes, linesOf, outLines, outText, PARTS, routineText } from "../../../../../modules/clinical/routine/words";
import { requestContext } from "../../../../../modules/org/context/store";
import { branchContact, phoneHint, withPhone } from "../../../ruang/clinic-phone";
import { when } from "../../../templat/labels";
import { loadRoutine } from "../rutinitas-part";

export const metadata: Metadata = { title: "Lembar Rutinitas", robots: { index: false, follow: false } };
type Props = { params: Promise<{ id: string }> };

async function Body({ params }: Props) {
  const { id } = await params;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const role = rc.kind === "ok" ? rc.active.context.actingRole : undefined;
  if (!role || !ROUTINE_READERS.includes(role)) return <PermissionState title="Lembar Rutinitas" object="rutinitas pasien" roles={[...ROUTINE_READERS] as Role[]} role={role} />;
  const r = UUID.test(id) ? await loadRoutine(id) : null;
  if (!r) notFound();
  const head = { title: "Lembar Rutinitas", subtitle: `${r.patient.name}, ${r.patient.mrn}. Untuk dibawa pasien pulang.`, back: { label: "Rutinitas Pasien", href: `/pasien/${id}?bagian=rutinitas` } };
  if (!r.lines.some((l) => !l.stopped)) return <ListPage as="section" {...head} state={{ kind: "empty", message: "Belum ada rutinitas yang bisa ditulis di lembar ini.", action: "Buka Rutinitas", actionHref: head.back.href }} />;
  const contact = rc.kind === "ok" && rc.active.context.activeBranchId ? await branchContact(rc.active.context.activeBranchId) : null;
  return (
    <ListPage as="section" {...head} state={{ kind: "rows" }} actionSlot={<div className="flex flex-wrap gap-2"><CopyText text={routineText({ clinic: r.clinic, branch: r.branch, patient: r.patient.name }, r)} name="Lembar Rutinitas" /><PrintButton /></div>}>
      <PrintPreview title="Sebelum diberikan" items={[phoneHint(contact), "Diagnosis dan catatan tidak ikut di lembar ini.", ...outLines(r.lines).map(outText), SAVE_PDF]}>
        <PrintDocument clinic={r.clinic} legal={r.legal} branch={r.branch} address={withPhone(r.address, contact?.phone)} title="Rutinitas di Rumah" printedBy={r.reader} printedAt={when(new Date().toISOString(), r.timezone)}>
          <p>{`Pasien: ${r.patient.name}, ${r.patient.mrn}. Ditulis ${longDay(todayAt(r.timezone, new Date(r.versions[0].at)))}.`}</p>
          {PARTS.map(({ key, label }) => {
            const rows = linesOf(r.lines, key);
            return rows.length > 0 && (
              <table key={key}>
                <thead><tr><th scope="col">{label}</th><th scope="col">Cara pakai</th><th scope="col">Kapan</th></tr></thead>
                <tbody>{rows.map((l, i) => (
                  <tr key={l.id}><td className="[overflow-wrap:anywhere]">{`${i + 1}. ${l.name}`}</td><td className="[overflow-wrap:anywhere]">{l.use}</td><td className="[overflow-wrap:anywhere]">{lineNotes(l, r.today, r.next?.on).join(". ")}</td></tr>
                ))}</tbody>
              </table>
            );
          })}
          <p>Hentikan dan hubungi klinik bila kulit terasa perih, bengkak atau timbul ruam.</p>
        </PrintDocument>
      </PrintPreview>
    </ListPage>
  );
}

export default function LembarRutinitasPage(p: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Lembar Rutinitas" back={{ label: "Daftar Pasien", href: "/pasien" }} /><LoadingList rows={4} /></>}><Body {...p} /></Suspense>
    </main>
  );
}
