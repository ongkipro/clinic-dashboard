// Penarikan Tertulis (/persetujuan-tindakan/[visitId]/penarikan?versi=<consent>; 0271, Permenkes 290/2008 Pasal 5): the paper of a consent that was already
// withdrawn, signed by who consented, or the note that they will not sign. Only where the facility head has started the new text.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { withdrawalText } from "../../../../../modules/clinical/consent/rules";
import { ownRead } from "../../../pemeriksaan/own-read";
import { loadPage } from "../../data";
import { WithdrawalForm } from "./form";

const TITLE = "Penarikan Tertulis";
export const metadata: Metadata = { title: `${TITLE} — Clinic Dashboard` };
type Props = { params: Promise<{ visitId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function Body({ params, searchParams }: Props) {
  const { visitId } = await params;
  const consent = (await searchParams).versi;
  const d = await loadPage(visitId);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "penarikan persetujuan", page: "/persetujuan-tindakan", role: d.role }} />;
  if (d.kind === "not-found" || typeof consent !== "string" || !UUID.test(consent) || !d.page.plans.some((p) => p.history.some((h) => h.consent_id === consent))) notFound();
  const back = { label: "Persetujuan Tindakan", href: `/persetujuan-tindakan/${visitId}` };
  const t = await ownRead("withdrawal-text", (db) => withdrawalText(db, consent));
  if (!t) return <ListPage as="section" title={TITLE} back={back} state={{ kind: "blocked", reason: "Teks penarikan belum dapat dibuka", unblock: "Pastikan persetujuannya sudah ditarik dan penarikan tertulis sudah dipakai di cabang ini" }} />;
  return (
    <>
      <PageTitle avatar title={d.page.patient.name} subtitle={TITLE} back={back} />
      <WithdrawalForm ctx={d.ctx} consent={consent} text={t} back={back.href} />
    </>
  );
}

export default function PenarikanPage(p: Props) {
  return (
    <main className="@container grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Persetujuan Tindakan", href: "/persetujuan-tindakan" }} /><LoadingList rows={4} /></>}><Body {...p} /></Suspense>
    </main>
  );
}
