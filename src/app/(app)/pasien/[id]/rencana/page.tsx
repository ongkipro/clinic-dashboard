// Lembar Rencana (/pasien/[id]/rencana, CF-4): the stages, sessions and today's branch prices of the running plans on one sheet for the patient, to print or
// to copy into a chat. No condition, note, dose or diagnosis. "Berlaku sampai" stands only when somebody sets it. patient_plans writes the audit row.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { Button } from "../../../../../components/ui/button";
import { CopyText } from "../../../../../components/ui/copy-text";
import { Field } from "../../../../../components/ui/field";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { UUID } from "../../../../../lib/form";
import { restOf } from "../../../../../modules/clinical/exam/plan-state";
import { PLAN_READERS, patientPlans } from "../../../../../modules/clinical/plans/plans";
import { longDay, planText, planTotal, plusDays, rupiah, sheetItems, stageDay, stagesOf, unitWord, validity } from "../../../../../modules/clinical/plans/words";
import { requestContext } from "../../../../../modules/org/context/store";
import { ownRead } from "../../../pemeriksaan/own-read";
import { branchContact, phoneHint, withPhone } from "../../../ruang/clinic-phone";
import { when } from "../../../templat/labels";
import { SheetDate } from "./sheet-date";

export const metadata: Metadata = { title: "Lembar Rencana", robots: { index: false, follow: false } };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ sampai?: string | string[] }> };

async function Body({ params, searchParams }: Props) {
  const [{ id }, { sampai }] = await Promise.all([params, searchParams]);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const role = rc.kind === "ok" ? rc.active.context.actingRole : undefined;
  if (!role || !PLAN_READERS.includes(role)) return <PermissionState title="Lembar Rencana" object="lembar rencana pasien" roles={[...PLAN_READERS] as Role[]} role={role} />;
  const d = UUID.test(id) ? await ownRead("plan-sheet", (db) => patientPlans(db, id)) : null;
  if (!d) notFound();
  const plans = d.plans.filter((p) => sheetItems(p).length > 0);
  const last = plusDays(d.today, 90);
  const until = typeof sampai === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sampai) && sampai >= d.today && sampai <= last ? sampai : null;
  const head = { title: "Lembar Rencana", subtitle: `${d.patient.name}, ${d.patient.mrn}. Untuk dibawa pasien pulang.`, back: { label: "Rencana Pasien", href: `/pasien/${id}?bagian=rencana` } };
  if (plans.length === 0) return <ListPage as="section" {...head} state={{ kind: "empty", message: "Belum ada item rencana yang bisa ditulis di lembar ini. Dokter menulis rencananya di Lembar Pemeriksaan.", action: "Buka Rencana", actionHref: head.back.href }} />;
  const contact = rc.kind === "ok" && rc.active.context.activeBranchId ? await branchContact(rc.active.context.activeBranchId) : null;
  return (
    <ListPage as="section" {...head} state={{ kind: "rows" }} actionSlot={<div className="flex flex-wrap gap-2"><CopyText text={planText({ clinic: d.clinic, branch: d.branch, patient: d.patient.name }, plans, until)} name="Lembar Rencana" /><PrintButton /></div>}>
      <PrintPreview title="Sebelum diberikan" items={[phoneHint(contact), "Diagnosis, catatan dan dosis tidak ikut di lembar ini.", "Harga diambil dari harga cabang hari ini.", SAVE_PDF]}
        side={<form method="get" aria-label="Masa berlaku harga" className="grid min-w-0 gap-3">
          <Field label="Harga berlaku sampai" optional help="Isi hanya bila klinik memang menjaga harga ini sampai tanggal itu.">{(c) => <SheetDate {...c} min={d.today} max={last} value={until ?? undefined} />}</Field>
          <Button type="submit" variant="outline" className="justify-self-start">Tulis di Lembar</Button>
        </form>}>
        <PrintDocument clinic={d.clinic} legal={d.legal} branch={d.branch} address={withPhone(d.address, contact?.phone)} title="Rencana Perawatan" printedBy={d.reader} printedAt={when(new Date().toISOString(), d.timezone)}>
          <p>{`Pasien: ${d.patient.name}, ${d.patient.mrn}`}</p>
          {plans.map((p) => {
            const total = planTotal(p);
            return (
              <table key={p.id}>
                <thead><tr><th scope="col">{p.title}</th><th scope="col">Jumlah</th><th scope="col" className="text-right">Belum dibayar</th></tr></thead>
                <tbody>
                  {stagesOf({ items: sheetItems(p) }).flatMap((s) => {
                    const day = stageDay(p.extra, s);
                    return [
                      <tr key={`s${s}`}><th scope="rowgroup" colSpan={3}>{`Tahap ${s}${day ? `, mulai ${longDay(day)}` : ""}`}</th></tr>,
                      ...sheetItems(p).filter((i) => i.stage === s).map((i) => (
                        <tr key={i.id}><td className="[overflow-wrap:anywhere]">{i.name}</td><td>{`${i.qty} ${unitWord(i.kind)}`}</td>
                          <td className="text-right tabular-nums">{restOf(i) === 0 ? "Sudah dibayar" : i.unit_price == null ? "Tanyakan harganya" : rupiah(restOf(i) * i.unit_price)}</td></tr>
                      )),
                    ];
                  })}
                  <tr><th scope="row" colSpan={2}>Total yang belum dibayar</th><td className="text-right font-semibold tabular-nums">{total === null ? "Belum lengkap" : rupiah(total)}</td></tr>
                </tbody>
              </table>
            );
          })}
          <p>{`${validity(until)} Boleh dipikir dulu, tidak harus diputuskan hari ini.`}</p>
        </PrintDocument>
      </PrintPreview>
    </ListPage>
  );
}

export default function LembarRencanaPage(p: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Lembar Rencana" back={{ label: "Daftar Pasien", href: "/pasien" }} /><LoadingList rows={4} /></>}><Body {...p} /></Suspense>
    </main>
  );
}
