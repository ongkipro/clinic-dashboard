// Pasien Menolak (/persetujuan-tindakan/[visitId]/menolak?rencana=<plan>; GAPS N05.1, Permenkes 290/2008 Pasal 16(2)): the patient refuses one or more
// treatments of a plan in writing. The text comes from the database (consent_refusal_parts, 0248); the refused items can no longer be started.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle, ListPage } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { returnTo } from "../../../../../lib/return-to";
import { refusalParts } from "../../../../../modules/clinical/consent/refusal";
import { ownRead } from "../../../pemeriksaan/own-read";
import { loadPage } from "../../data";
import { PatientHeader } from "../../patient-header";
import { RefuseForm } from "./form";

const TITLE = "Pasien Menolak Tindakan";
export const metadata: Metadata = { title: `${TITLE} — Clinic Dashboard` };
type Props = { params: Promise<{ visitId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { visitId } = await params;
  const q = await searchParams;
  const plan = q.rencana;
  const origin = returnTo(q.dari); // carried back, so the signature after a refusal still returns to the sheet or the room
  const d = await loadPage(visitId);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "penolakan tindakan", page: "/persetujuan-tindakan", role: d.role }} />;
  if (d.kind === "not-found") notFound();
  const { visit, patient, plans } = d.page;
  const p = plans.find((x) => x.plan_id === plan);
  if (!p) notFound();
  const back = { label: "Persetujuan Tindakan", href: `/persetujuan-tindakan/${visit.id}${origin ? `?dari=${origin.href}` : ""}` };
  if (visit.closed) return <ListPage as="section" title={TITLE} back={back} state={{ kind: "blocked", reason: "Kunjungan sudah selesai", unblock: "Penolakan dicatat saat pasien masih di klinik" }} />;
  const parts = await ownRead("refusal-text", (db) => refusalParts(db, visit.id, p.plan_id));
  return (
    <>
      <PageTitle avatar title={patient.name} subtitle={`${TITLE}: ${p.title}`} back={back} />
      <PatientHeader birthDate={d.birthDate} today={d.today} cautions={d.cautions} />
      {!parts ? <ListPage as="section" title="Teks penolakan" state={{ kind: "blocked", reason: "Teks penolakan belum dapat dibaca", unblock: "Muat ulang halaman. Tanpa persetujuan, tindakan tetap tidak dapat dimulai" }} />
        // Stays mounted when nothing is left to refuse, so the answer of the last refusal shows.
        : <RefuseForm ctx={d.ctx} visit={visit.id} plan={p.plan_id} parts={parts} names={Object.fromEntries(p.items.map((i) => [i.plan_item_id, i.name]))} guardianRequired={patient.guardian_required} back={back.href} />}
    </>
  );
}

export default function MenolakPage(p: Props) {
  return (
    <main className="@container grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Persetujuan Tindakan", href: "/persetujuan-tindakan" }} /><LoadingList rows={4} /></>}><Body {...p} /></Suspense>
    </main>
  );
}
